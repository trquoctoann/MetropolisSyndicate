import { isMunicipalTendersEnabled } from './config.ts';
import { getOwnValue } from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  resolveBoundConfig,
  updatePlayer,
} from './state.ts';
import type {
  CommandResult,
  DistrictId,
  GameConfig,
  GameState,
  LedgerEntry,
  MunicipalTenderBid,
  MunicipalTenderPackage,
  MunicipalTenderPackageKey,
  MunicipalTenderState,
  PlayerId,
} from './types.ts';

/**
 * Wave 10 experimental municipal service tenders constants.
 * These rules are isolated behind `modules.municipalTendersEnabled` (off by default)
 * and documented separately from GDD v2.2.1.
 */
export const MUNICIPAL_TENDER_CONSTANTS = Object.freeze({
  minBudgetForOnePackage: 900,
  minBudgetForTwoPackages: 1800,
  maxCeiling: 250,
  serviceCost: 100,
  minQuote: 100,
  apCost: 1,
  programYears: 3,
});

export interface MunicipalTenderFundingPlan {
  readonly packagesPerYear: 0 | 1 | 2;
  readonly ceiling: number;
  readonly initialReserve: number;
}

export interface MunicipalTenderPackageDefinition {
  readonly key: MunicipalTenderPackageKey;
  readonly districts: readonly DistrictId[];
}

export function getTenderFundingYear(config: GameConfig): number {
  return config.years.totalYears - MUNICIPAL_TENDER_CONSTANTS.programYears;
}

export function isTenderProgramYear(year: number, config: GameConfig): boolean {
  const fundingYear = getTenderFundingYear(config);
  return year >= fundingYear + 1 && year <= config.years.totalYears;
}

/**
 * Exact Wave 10 Year 9 close funding formula from reconciled public budget B:
 * - B <= 899: k = 0, ceiling = 0, reserve = 0
 * - 900 <= B <= 1,799: k = 1, C = min(250, floor(B / 6)), reserve = 3 * C
 * - B >= 1,800: k = 2, C = min(250, floor(B / 12)), reserve = 6 * C
 * Reserves at most half of B (3 * k * floor(B / (6 * k)) <= floor(B / 2)).
 */
export function computeMunicipalTenderFunding(
  reconciledBudgetB: number,
): MunicipalTenderFundingPlan {
  if (
    !Number.isSafeInteger(reconciledBudgetB) ||
    reconciledBudgetB < MUNICIPAL_TENDER_CONSTANTS.minBudgetForOnePackage
  ) {
    return { packagesPerYear: 0, ceiling: 0, initialReserve: 0 };
  }
  const packagesPerYear: 1 | 2 =
    reconciledBudgetB >= MUNICIPAL_TENDER_CONSTANTS.minBudgetForTwoPackages ? 2 : 1;
  const ceiling = Math.min(
    MUNICIPAL_TENDER_CONSTANTS.maxCeiling,
    Math.floor(reconciledBudgetB / (6 * packagesPerYear)),
  );
  const initialReserve =
    MUNICIPAL_TENDER_CONSTANTS.programYears * packagesPerYear * ceiling;
  return { packagesPerYear, ceiling, initialReserve };
}

/**
 * Deterministic district package layout for Years 10–12 (fixed resolution order).
 * Single-package covers the entire city. Two-package rotates district pairs:
 * - Year 10 (offset 1): A = Q1 + Q2, B = Q3 + Q4
 * - Year 11 (offset 2): A = Q1 + Q3, B = Q2 + Q4
 * - Year 12 (offset 3): A = Q1 + Q4, B = Q2 + Q3
 */
export function getTenderPackageDefinitions(
  year: number,
  packagesPerYear: 1 | 2,
  config: GameConfig,
): readonly MunicipalTenderPackageDefinition[] {
  if (packagesPerYear === 1) {
    return [{ key: 'city', districts: ['Q1', 'Q2', 'Q3', 'Q4'] }];
  }
  const offset = year - getTenderFundingYear(config);
  if (offset === 1) {
    return [
      { key: 'A', districts: ['Q1', 'Q2'] },
      { key: 'B', districts: ['Q3', 'Q4'] },
    ];
  }
  if (offset === 2) {
    return [
      { key: 'A', districts: ['Q1', 'Q3'] },
      { key: 'B', districts: ['Q2', 'Q4'] },
    ];
  }
  return [
    { key: 'A', districts: ['Q1', 'Q4'] },
    { key: 'B', districts: ['Q2', 'Q3'] },
  ];
}

export function createInitialMunicipalTenderState(): MunicipalTenderState {
  return {
    status: 'pending_funding',
    fundedYear: null,
    reconciledBudgetBase: null,
    packagesPerYear: 0,
    ceiling: 0,
    initialReserve: 0,
    remainingReserve: 0,
    packages: [],
    bids: [],
    resolvedYears: [],
  };
}

/**
 * Captures frozen contractor eligibility for `targetYear` from the previous year's
 * closing ownership snapshot (`state.tiles`).
 * Eligible contractor: closing `ownerCEO` of at least one developed buildable plot
 * (R, I, C, or P) in the package area. Excludes hubs, corners, vacant plots, minority
 * holdings, and delegated management alone.
 */
export function snapshotMunicipalTenderPackagesForYear(
  state: GameState,
  targetYear: number,
  ceiling: number,
  packagesPerYear: 1 | 2,
  config: GameConfig,
): readonly MunicipalTenderPackage[] {
  const defs = getTenderPackageDefinitions(targetYear, packagesPerYear, config);
  return defs.map((def) => {
    const eligibleTilesByPlayer: Record<PlayerId, readonly number[]> = {};
    const eligiblePlayerIds: PlayerId[] = [];
    for (const pid of state.playerOrder) {
      const qualifyingTiles: number[] = [];
      for (const tile of state.tiles) {
        if (
          tile.kind === 'buildable' &&
          tile.district !== null &&
          def.districts.includes(tile.district) &&
          tile.ownerCEO === pid &&
          tile.building !== null
        ) {
          qualifyingTiles.push(tile.index);
        }
      }
      if (qualifyingTiles.length > 0) {
        eligibleTilesByPlayer[pid] = qualifyingTiles;
        eligiblePlayerIds.push(pid);
      }
    }
    return {
      year: targetYear,
      key: def.key,
      districts: [...def.districts],
      ceiling,
      eligiblePlayerIds,
      eligibleTilesByPlayer,
      status: 'open',
      winnerId: null,
      winningQuote: null,
      validBidCount: 0,
      unusedReleased: 0,
    };
  });
}

/**
 * Runs once at end of Year 9 immediately after the scheduled Step 11 budget
 * reconciliation (`closeActiveTerm`). Reads ONLY the reconciled public budget B;
 * if reconciliation is unavailable (e.g. politics disabled or no Year 9 reconciliation),
 * leaves the pilot inactive without probing `actualCityBudget`.
 */
export function initializeMunicipalTendersAtFundingClose(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (!isMunicipalTendersEnabled(config)) {
    return { state, entries: [] };
  }
  const fundingYear = getTenderFundingYear(config);
  if (state.year !== fundingYear) {
    return { state, entries: [] };
  }
  const current = state.municipalTenders ?? createInitialMunicipalTenderState();
  if (current.status !== 'pending_funding') {
    return { state, entries: [] };
  }

  const entries: LedgerEntry[] = [];
  let next = state;

  // Reconciliation is available only when Year 9 closed with an explicit public reconciliation
  // and no open un-reconciled mayoral term remains. Never probe actualCityBudget directly.
  const yearReconciled =
    next.activeTerm === null &&
    next.ledger.some((e) => e.year === next.year && e.kind === 'budget_reconciled');

  if (!yearReconciled) {
    const inactiveState: MunicipalTenderState = {
      status: 'inactive_no_reconciliation',
      fundedYear: next.year,
      reconciledBudgetBase: null,
      packagesPerYear: 0,
      ceiling: 0,
      initialReserve: 0,
      remainingReserve: 0,
      packages: [],
      bids: [],
      resolvedYears: [],
    };
    next = { ...next, municipalTenders: inactiveState };
    const initEntry = appendLedger(next, {
      step: 'step11_municipal_tender_funding',
      kind: 'municipal_tender_program_initialized',
      playerId: null,
      detail: {
        status: inactiveState.status,
        reason: 'reconciliation_unavailable',
        reconciledBudgetB: null,
        packagesPerYear: 0,
        ceiling: 0,
        initialReserve: 0,
      },
    });
    next = initEntry.state;
    entries.push(initEntry.entry);
    return { state: next, entries };
  }

  const reconciledPublicB = next.publishedCityBudget;
  const plan = computeMunicipalTenderFunding(reconciledPublicB);

  if (plan.packagesPerYear === 0) {
    const underfundedState: MunicipalTenderState = {
      status: 'inactive_insufficient_budget',
      fundedYear: next.year,
      reconciledBudgetBase: reconciledPublicB,
      packagesPerYear: 0,
      ceiling: 0,
      initialReserve: 0,
      remainingReserve: 0,
      packages: [],
      bids: [],
      resolvedYears: [],
    };
    next = { ...next, municipalTenders: underfundedState };
    const initEntry = appendLedger(next, {
      step: 'step11_municipal_tender_funding',
      kind: 'municipal_tender_program_initialized',
      playerId: null,
      detail: {
        status: underfundedState.status,
        reason: 'below_minimum_budget',
        reconciledBudgetB: reconciledPublicB,
        packagesPerYear: 0,
        ceiling: 0,
        initialReserve: 0,
      },
    });
    next = initEntry.state;
    entries.push(initEntry.entry);
    return { state: next, entries };
  }

  const firstProgramYear = fundingYear + 1;
  const year10Packages = snapshotMunicipalTenderPackagesForYear(
    next,
    firstProgramYear,
    plan.ceiling,
    plan.packagesPerYear,
    config,
  );

  // Transfer initialReserve from spendable city budget to the ring-fenced tender reserve.
  // Internal reserve transfer gives ZERO term operating budget delta credit.
  const activeState: MunicipalTenderState = {
    status: 'active',
    fundedYear: next.year,
    reconciledBudgetBase: reconciledPublicB,
    packagesPerYear: plan.packagesPerYear,
    ceiling: plan.ceiling,
    initialReserve: plan.initialReserve,
    remainingReserve: plan.initialReserve,
    packages: year10Packages,
    bids: [],
    resolvedYears: [],
  };

  next = {
    ...next,
    actualCityBudget: next.actualCityBudget - plan.initialReserve,
    publishedCityBudget: next.publishedCityBudget - plan.initialReserve,
    municipalTenders: activeState,
  };

  const fundedEntry = appendLedger(next, {
    step: 'step11_municipal_tender_funding',
    kind: 'municipal_tender_reserve_funded',
    playerId: null,
    detail: {
      status: 'active',
      reconciledBudgetB: reconciledPublicB,
      packagesPerYear: plan.packagesPerYear,
      ceiling: plan.ceiling,
      initialReserve: plan.initialReserve,
      discretionaryAfter: next.publishedCityBudget,
      reserveAfter: plan.initialReserve,
    },
  });
  next = fundedEntry.state;
  entries.push(fundedEntry.entry);

  const openEntry = appendLedger(next, {
    step: 'step11_municipal_tender_funding',
    kind: 'municipal_tender_packages_opened',
    playerId: null,
    detail: {
      year: firstProgramYear,
      packages: year10Packages.map((p) => ({
        key: p.key,
        districts: p.districts,
        ceiling: p.ceiling,
        eligiblePlayerIds: p.eligiblePlayerIds,
      })),
    },
  });
  next = openEntry.state;
  entries.push(openEntry.entry);

  return { state: next, entries };
}

/**
 * Freezes next year's tender package eligibility from the just-completed year's
 * closing ownership snapshot (Year 10 close -> Year 11 packages; Year 11 close -> Year 12 packages).
 */
export function openNextYearMunicipalTenderPackages(
  state: GameState,
  targetYear: number,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (!isMunicipalTendersEnabled(config)) {
    return { state, entries: [] };
  }
  const tenders = state.municipalTenders;
  if (!tenders || tenders.status !== 'active' || tenders.packagesPerYear === 0) {
    return { state, entries: [] };
  }
  if (!isTenderProgramYear(targetYear, config)) {
    return { state, entries: [] };
  }
  if (tenders.packages.some((p) => p.year === targetYear)) {
    return { state, entries: [] };
  }

  const nextPackages = snapshotMunicipalTenderPackagesForYear(
    state,
    targetYear,
    tenders.ceiling,
    tenders.packagesPerYear,
    config,
  );
  let next: GameState = {
    ...state,
    municipalTenders: {
      ...tenders,
      packages: [...tenders.packages, ...nextPackages],
    },
  };
  const openEntry = appendLedger(next, {
    step: 'step12_municipal_tender_snapshot',
    kind: 'municipal_tender_packages_opened',
    playerId: null,
    detail: {
      year: targetYear,
      packages: nextPackages.map((p) => ({
        key: p.key,
        districts: p.districts,
        ceiling: p.ceiling,
        eligiblePlayerIds: p.eligiblePlayerIds,
      })),
    },
  });
  next = openEntry.state;
  return { state: next, entries: [openEntry.entry] };
}

/**
 * Submits one optional sealed municipal service tender quote during Phase 2 of Years 10–12.
 * Atomically locks $100 free cash and spends 1 AP. Never borrows, replaces, or auto-funds.
 */
export function submitMunicipalTender(
  state: GameState,
  input: {
    readonly playerId: PlayerId;
    readonly packageKey: MunicipalTenderPackageKey;
    readonly quote: number;
  },
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (!isMunicipalTendersEnabled(config)) {
    return {
      ok: false,
      error: {
        code: 'MUNICIPAL_TENDERS_DISABLED',
        message: 'Municipal service tenders pilot is disabled in this game configuration',
      },
      state,
    };
  }
  if (state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Municipal service tenders can only be submitted during Phase 2 negotiation',
      },
      state,
    };
  }
  if (!isTenderProgramYear(state.year, config)) {
    return {
      ok: false,
      error: {
        code: 'TENDER_WRONG_YEAR',
        message: `Municipal service tenders are only open during Years ${getTenderFundingYear(config) + 1}–${config.years.totalYears} (current year ${state.year})`,
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before submitting Phase 2 municipal tenders',
      },
      state,
    };
  }
  const tenders = state.municipalTenders;
  if (!tenders || tenders.status !== 'active' || tenders.packagesPerYear === 0) {
    return {
      ok: false,
      error: {
        code: 'MUNICIPAL_TENDERS_INACTIVE',
        message: 'Municipal service tenders are not funded or active for this game',
      },
      state,
    };
  }
  if (tenders.resolvedYears.includes(state.year)) {
    return {
      ok: false,
      error: {
        code: 'TENDER_ALREADY_RESOLVED',
        message: `Municipal service tenders for year ${state.year} have already been resolved`,
      },
      state,
    };
  }

  const player = getOwnValue(state.players, input.playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  const alreadySubmitted = tenders.bids.some(
    (b) => b.year === state.year && b.playerId === input.playerId,
  );
  if (alreadySubmitted) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_TENDER_SUBMISSION',
        message: `Player "${input.playerId}" has already submitted a municipal tender quote in year ${state.year}`,
      },
      state,
    };
  }

  const pkg = tenders.packages.find(
    (p) => p.year === state.year && p.key === input.packageKey && p.status === 'open',
  );
  if (!pkg) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TENDER_PACKAGE',
        message: `No open municipal tender package "${input.packageKey}" exists for year ${state.year}`,
      },
      state,
    };
  }

  if (!pkg.eligiblePlayerIds.includes(input.playerId)) {
    return {
      ok: false,
      error: {
        code: 'INELIGIBLE_FOR_TENDER_PACKAGE',
        message: `Player "${input.playerId}" did not close year ${state.year - 1} as owner-CEO of a developed R/I/C/P plot in package ${pkg.key} (${pkg.districts.join('+')})`,
      },
      state,
    };
  }

  if (
    typeof input.quote !== 'number' ||
    !Number.isSafeInteger(input.quote) ||
    input.quote < MUNICIPAL_TENDER_CONSTANTS.minQuote ||
    input.quote > pkg.ceiling
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TENDER_QUOTE',
        message: `Tender quote must be a safe integer between ${MUNICIPAL_TENDER_CONSTANTS.minQuote} and ${pkg.ceiling}`,
      },
      state,
    };
  }

  if (player.apRemaining < MUNICIPAL_TENDER_CONSTANTS.apCost) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_AP',
        message: `Player "${input.playerId}" requires ${MUNICIPAL_TENDER_CONSTANTS.apCost} AP to submit a municipal tender`,
      },
      state,
    };
  }

  const freeCash = getFreeCash(player);
  if (freeCash < MUNICIPAL_TENDER_CONSTANTS.serviceCost) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${MUNICIPAL_TENDER_CONSTANTS.serviceCost} free cash to lock a municipal tender deposit (available $${freeCash})`,
      },
      state,
    };
  }

  const pIdx = state.playerOrder.indexOf(input.playerId);
  // Dedicated per-player-year ID so hidden tender orders never shift shared order sequences (AC16).
  const orderId = `tender-y${state.year}-p${pIdx}-1`;
  const entries: LedgerEntry[] = [];
  let next = updatePlayer(state, input.playerId, (p) => ({
    ...p,
    apRemaining: p.apRemaining - MUNICIPAL_TENDER_CONSTANTS.apCost,
  }));

  const apEntry = appendLedger(next, {
    step: 'phase2_submit_tender',
    kind: 'ap_spent',
    playerId: input.playerId,
    apDelta: -MUNICIPAL_TENDER_CONSTANTS.apCost,
    detail: { orderId, kind: 'municipal_tender', packageKey: pkg.key },
  });
  next = apEntry.state;
  entries.push(apEntry.entry);

  const locked = lockEscrow(next, {
    playerId: input.playerId,
    amount: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
    purpose: 'municipal_tender',
    orderId,
    step: 'phase2_submit_tender',
  });
  next = locked.state;
  entries.push(locked.entry);

  const bid: MunicipalTenderBid = {
    id: orderId,
    year: state.year,
    playerId: input.playerId,
    packageKey: pkg.key,
    quote: input.quote,
    depositLocked: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
    holdId: locked.holdId,
    status: 'pending',
    payoutReceived: 0,
    netProfit: 0,
  };

  next = {
    ...next,
    municipalTenders: {
      ...tenders,
      bids: [...tenders.bids, bid],
    },
    financialCycleActive: true,
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };

  const subEntry = appendLedger(next, {
    step: 'phase2_submit_tender',
    kind: 'municipal_tender_submitted',
    playerId: input.playerId,
    detail: {
      orderId,
      year: state.year,
      packageKey: pkg.key,
      districts: pkg.districts,
      quote: input.quote,
      depositLocked: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
    },
  });
  next = subEntry.state;
  entries.push(subEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

/**
 * Resolves all open municipal service tender packages for the current year once at
 * Phase 2 lock before the market (invoked inside resolveSealedAuction after political
 * closure, liquidation auctions, debt capture, and insurance checks).
 */
export function resolveMunicipalTendersAtLock(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (!isMunicipalTendersEnabled(config)) {
    return { state, entries: [] };
  }
  const tenders = state.municipalTenders;
  if (!tenders || tenders.status !== 'active' || tenders.packagesPerYear === 0) {
    return { state, entries: [] };
  }
  if (!isTenderProgramYear(state.year, config)) {
    return { state, entries: [] };
  }
  if (tenders.resolvedYears.includes(state.year)) {
    return { state, entries: [] };
  }

  const orderedDefs = getTenderPackageDefinitions(
    state.year,
    tenders.packagesPerYear,
    config,
  );
  let next = state;
  const entries: LedgerEntry[] = [];
  let remainingReserve = tenders.remainingReserve;

  const updatedPackages = new Map<string, MunicipalTenderPackage>();
  const updatedBids = new Map<string, MunicipalTenderBid>();

  const annualEnvelope = tenders.packagesPerYear * tenders.ceiling;
  let totalPaidForYear = 0;
  let totalUnusedForYear = 0;

  for (const def of orderedDefs) {
    const pkg = tenders.packages.find(
      (p) => p.year === next.year && p.key === def.key,
    );
    if (!pkg || pkg.status !== 'open') continue;

    const group = tenders.bids.filter(
      (b) => b.year === next.year && b.packageKey === pkg.key && b.status === 'pending',
    );

    if (group.length === 0) {
      totalUnusedForYear += pkg.ceiling;
      updatedPackages.set(`${pkg.year}:${pkg.key}`, {
        ...pkg,
        status: 'unfilled',
        winnerId: null,
        winningQuote: null,
        validBidCount: 0,
        unusedReleased: pkg.ceiling,
      });
      const unfilledEntry = appendLedger(next, {
        step: 'phase2_lock_tenders',
        kind: 'municipal_tender_unfilled',
        playerId: null,
        detail: {
          year: next.year,
          packageKey: pkg.key,
          districts: pkg.districts,
          ceiling: pkg.ceiling,
          unusedReleased: pkg.ceiling,
        },
      });
      next = unfilledEntry.state;
      entries.push(unfilledEntry.entry);
      continue;
    }

    // Lowest valid quote wins; ties broken strictly by existing annual public tieOrder.
    const sorted = [...group].sort((a, b) => {
      if (a.quote !== b.quote) return a.quote - b.quote;
      return next.tieOrder.indexOf(a.playerId) - next.tieOrder.indexOf(b.playerId);
    });

    const winner = sorted[0]!;
    const relWin = releaseEscrow(next, winner.holdId, 'phase2_lock_tenders', 'tender_won');
    next = relWin.state;
    entries.push(relWin.entry);

    const netProfit = winner.quote - MUNICIPAL_TENDER_CONSTANTS.serviceCost;
    remainingReserve -= winner.quote;
    totalPaidForYear += winner.quote;
    const pkgUnused = pkg.ceiling - winner.quote;
    totalUnusedForYear += pkgUnused;

    next = updatePlayer(next, winner.playerId, (p) => ({
      ...p,
      cash: p.cash + netProfit,
    }));

    // Account for each real invoice outflow once in term operating budget performance.
    const nextTermDelta = next.termOperatingBudgetDelta - winner.quote;
    next = {
      ...next,
      termOperatingBudgetDelta: nextTermDelta,
      activeTerm: next.activeTerm
        ? { ...next.activeTerm, operatingBudgetDelta: nextTermDelta }
        : null,
    };

    const awardEntry = appendLedger(next, {
      step: 'phase2_lock_tenders',
      kind: 'municipal_tender_awarded',
      playerId: winner.playerId,
      cashDelta: netProfit,
      detail: {
        year: next.year,
        packageKey: pkg.key,
        districts: pkg.districts,
        ceiling: pkg.ceiling,
        serviceCost: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
        invoicePaid: winner.quote,
        netProfit,
        validBidCount: sorted.length,
        unusedReleased: pkgUnused,
        reserveAfter: remainingReserve,
      },
    });
    next = awardEntry.state;
    entries.push(awardEntry.entry);

    updatedBids.set(winner.id, {
      ...winner,
      status: 'won',
      payoutReceived: winner.quote,
      netProfit,
    });

    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i]!;
      const relLose = releaseEscrow(next, loser.holdId, 'phase2_lock_tenders', 'tender_lost');
      next = relLose.state;
      entries.push(relLose.entry);

      const loseEntry = appendLedger(next, {
        step: 'phase2_lock_tenders',
        kind: 'municipal_tender_lost',
        playerId: loser.playerId,
        detail: {
          orderId: loser.id,
          year: next.year,
          packageKey: pkg.key,
          quote: loser.quote,
          winningQuote: winner.quote,
          depositReturned: loser.depositLocked,
        },
      });
      next = loseEntry.state;
      entries.push(loseEntry.entry);

      updatedBids.set(loser.id, {
        ...loser,
        status: 'lost',
        payoutReceived: 0,
        netProfit: 0,
      });
    }

    updatedPackages.set(`${pkg.year}:${pkg.key}`, {
      ...pkg,
      status: 'awarded',
      winnerId: winner.playerId,
      winningQuote: winner.quote,
      validBidCount: sorted.length,
      unusedReleased: pkgUnused,
    });
  }

  if (totalPaidForYear + totalUnusedForYear !== annualEnvelope) {
    throw new Error(
      `Municipal tender reconciliation error in year ${next.year}: paid(${totalPaidForYear}) + unused(${totalUnusedForYear}) !== envelope(${annualEnvelope})`,
    );
  }

  // Release unused annual allocation back to discretionary city funds while protecting later years.
  // Internal reserve movement gives ZERO term operating performance credit.
  if (totalUnusedForYear > 0) {
    remainingReserve -= totalUnusedForYear;
    next = {
      ...next,
      actualCityBudget: next.actualCityBudget + totalUnusedForYear,
      publishedCityBudget: next.publishedCityBudget + totalUnusedForYear,
    };
    const relEntry = appendLedger(next, {
      step: 'phase2_lock_tenders',
      kind: 'municipal_tender_reserve_released',
      playerId: null,
      detail: {
        year: next.year,
        amount: totalUnusedForYear,
        annualEnvelope,
        totalPaid: totalPaidForYear,
        reserveAfter: remainingReserve,
        publishedCityBudgetAfter: next.publishedCityBudget,
      },
    });
    next = relEntry.state;
    entries.push(relEntry.entry);
  }

  next = {
    ...next,
    municipalTenders: {
      ...tenders,
      remainingReserve,
      packages: tenders.packages.map(
        (p) => updatedPackages.get(`${p.year}:${p.key}`) ?? p,
      ),
      bids: tenders.bids.map((b) => updatedBids.get(b.id) ?? b),
      resolvedYears: [...tenders.resolvedYears, next.year],
    },
  };

  return { state: next, entries };
}
