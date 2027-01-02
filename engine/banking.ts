import { computeTileBookValue, isTileOwned, recomputeAllAttractions } from './map.ts';
import {
  addRational,
  ceilRational,
  floorRatio,
  floorRational,
  maxRational,
  minRational,
  mulRational,
  rational,
  subRational,
  toSafeNumber,
} from './math.ts';
import { getOwnValue, getPlayerShares, getPledgedSharesOnTile } from './shares.ts';
import {
  appendLedger,
  computePlayerNetWorth,
  getFreeCash,
  resolveBoundConfig,
  updatePlayer,
} from './state.ts';
import type {
  CommandResult,
  GameConfig,
  GameState,
  InsurancePolicy,
  LedgerEntry,
  MacroState,
  PlayerId,
  Rational,
} from './types.ts';

const ZERO = rational(0n, 1n);

export const BANKING_CONSTANTS = Object.freeze({
  tier1BookCap: 5000,
  tier2WeightNum: 60,
  tier2WeightDen: 100,
  creditLimitDivisor: 1000,
  creditSpreadDivisor: 50,
  bankerDiscountPctPoints: 2,
  creditRewardDebtThreshold: 400,
  creditRewardPoints: 15,
  liquidationCreditPenalty: 50,
});

export const WEALTH_TAX_CONSTANTS = Object.freeze({
  tier1Start: 4000,
  tier1Span: 4000,
  tier1RateNum: 4,
  tier2Start: 8000,
  tier2RateNum: 8,
  rateDen: 100,
});

export const INSURANCE_CONSTANTS = Object.freeze({
  maxPolicies: 3,
  capacityDivisor: 1000,
  closeHeatThreshold: 85,
  payoutPerPolicy: 500,
  cancelRefundNum: 80,
  cancelRefundDen: 100,
});

export interface InterestRateOptions {
  readonly rateAdjustmentPct?: number;
  readonly applyBankerDiscount?: boolean;
}

/**
 * Exact annual bank interest rate as a reduced Rational fraction of principal (GDD Section 6):
 * ratePct = baseRatePct + rateAdjustmentPct + (maxCreditScore - creditScore) / 50 (- 2pp for Banker).
 * Floored at 0%.
 */
export function computeAnnualInterestRate(
  creditScore: number,
  macroState: MacroState,
  config: GameConfig,
  options?: InterestRateOptions,
): Rational {
  const baseRatePct =
    config.macro[macroState].baseRatePct + (options?.rateAdjustmentPct ?? 0);
  const spread = config.players.maxCreditScore - creditScore;
  const discountUnits = options?.applyBankerDiscount
    ? BigInt(BANKING_CONSTANTS.bankerDiscountPctPoints) *
      BigInt(BANKING_CONSTANTS.creditSpreadDivisor)
    : 0n;
  const rawNum =
    BigInt(baseRatePct) * BigInt(BANKING_CONSTANTS.creditSpreadDivisor) +
    BigInt(spread) -
    discountUnits;
  if (rawNum <= 0n) {
    return ZERO;
  }
  const den = BigInt(BANKING_CONSTANTS.creditSpreadDivisor) * 100n;
  return rational(rawNum, den);
}

/**
 * Exact ceiling bank interest payable on lockedDebt (GDD Section 1 & Section 6).
 */
export function computeBankInterestDue(
  lockedDebt: number,
  creditScore: number,
  macroState: MacroState,
  config: GameConfig,
  options?: InterestRateOptions,
): number {
  if (lockedDebt <= 0) {
    return 0;
  }
  const rate = computeAnnualInterestRate(creditScore, macroState, config, options);
  return toSafeNumber(
    ceilRational(mulRational(rational(lockedDebt, 1), rate)),
    'bankInterestDue',
  );
}

/**
 * Exact unpledged share Book value E for a player across all owned non-corner tiles (GDD Section 6).
 * Subtracts shares currently pledged as collateral on active P2P loans.
 */
export function computeUnpledgedEquityE(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): Rational {
  const tiles = recomputeAllAttractions(state.tiles, config);
  let total = ZERO;
  for (const tile of tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const owned = getPlayerShares(tile, playerId);
    const pledged = getPledgedSharesOnTile(state, tile.index, playerId);
    const unpledged = Math.max(0, owned - pledged);
    if (unpledged <= 0) continue;
    const book = computeTileBookValue(tile, config);
    total = addRational(
      total,
      rational(BigInt(book) * BigInt(unpledged), BigInt(tile.totalShares)),
    );
  }
  return total;
}

/**
 * Maximum bank borrowing ceiling per GDD Section 6:
 * MaxDebt = floor((min(E, 5000) + 0.60 * max(0, E - 5000)) * creditScore / 1000)
 */
export function computePlayerMaxDebt(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): number {
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  const equityE = computeUnpledgedEquityE(state, playerId, config);
  const cap = rational(BANKING_CONSTANTS.tier1BookCap, 1);
  const tier1 = minRational(equityE, cap);
  const tier2 = maxRational(ZERO, subRational(equityE, cap));
  const weightedE = addRational(
    tier1,
    mulRational(
      rational(BANKING_CONSTANTS.tier2WeightNum, BANKING_CONSTANTS.tier2WeightDen),
      tier2,
    ),
  );
  const limitRatio = mulRational(
    weightedE,
    rational(player.creditScore, BANKING_CONSTANTS.creditLimitDivisor),
  );
  return toSafeNumber(floorRational(limitRatio), `maxDebt(${playerId})`);
}

export function computeRemainingBorrowingRoom(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): number {
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  const maxDebt = computePlayerMaxDebt(state, playerId, config);
  return Math.max(0, maxDebt - player.bankDebt);
}

/**
 * Exact progressive wealth tax on NetWorth W immediately before Step 9 (GDD Section 6):
 * ceil(0.04 * min(4000, max(0, W - 4000)) + 0.08 * max(0, W - 8000))
 */
export function computePlayerWealthTax(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): { readonly netWorth: Rational; readonly taxDue: number } {
  const nw = computePlayerNetWorth(state, playerId, config).exact;
  const t1Start = rational(WEALTH_TAX_CONSTANTS.tier1Start, 1);
  const t1Span = rational(WEALTH_TAX_CONSTANTS.tier1Span, 1);
  const t2Start = rational(WEALTH_TAX_CONSTANTS.tier2Start, 1);

  const tier1Base = minRational(t1Span, maxRational(ZERO, subRational(nw, t1Start)));
  const tier2Base = maxRational(ZERO, subRational(nw, t2Start));

  const rawTax = addRational(
    mulRational(
      rational(WEALTH_TAX_CONSTANTS.tier1RateNum, WEALTH_TAX_CONSTANTS.rateDen),
      tier1Base,
    ),
    mulRational(
      rational(WEALTH_TAX_CONSTANTS.tier2RateNum, WEALTH_TAX_CONSTANTS.rateDen),
      tier2Base,
    ),
  );

  return {
    netWorth: nw,
    taxDue: toSafeNumber(ceilRational(rawTax), `wealthTax(${playerId})`),
  };
}

/**
 * Recession insurance premium per GDD Section 6. Returns null if sales are closed (H >= 85 or recession).
 */
export function getInsurancePremium(openingHeat: number, isRecession: boolean): number | null {
  if (isRecession || openingHeat >= INSURANCE_CONSTANTS.closeHeatThreshold) {
    return null;
  }
  if (openingHeat < 50) return 100;
  if (openingHeat < 65) return 160;
  if (openingHeat < 75) return 240;
  return 340;
}

/**
 * Maximum active recession insurance policies per GDD Section 6:
/**
 * Computes exact insurance exposure = bankDebt + sum of share-weighted Book value
 * across owned Commercial (C) and Industrial (I) tiles.
 */
export function computePlayerInsuranceExposure(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): Rational {
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  const tiles = recomputeAllAttractions(state.tiles, config);
  let exposure = rational(player.bankDebt, 1);
  for (const tile of tiles) {
    if (tile.kind !== 'buildable' || tile.building === null || tile.totalShares <= 0) continue;
    if (tile.building.type !== 'C' && tile.building.type !== 'I') continue;
    const shares = getPlayerShares(tile, playerId);
    if (shares <= 0) continue;
    const book = computeTileBookValue(tile, config);
    exposure = addRational(
      exposure,
      rational(BigInt(book) * BigInt(shares), BigInt(tile.totalShares)),
    );
  }
  return exposure;
}

/**
 * min(3, floor((bankDebt + Book value of owned C and I holdings) / 1000))
 */
export function computePlayerInsuranceLimit(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): number {
  const exposure = computePlayerInsuranceExposure(state, playerId, config);
  const rawLimit = toSafeNumber(
    floorRational(mulRational(exposure, rational(1, INSURANCE_CONSTANTS.capacityDivisor))),
    `insuranceLimit(${playerId})`,
  );
  return Math.min(INSURANCE_CONSTANTS.maxPolicies, Math.max(0, rawLimit));
}

export function getActiveInsurancePoliciesForPlayer(
  state: GameState,
  playerId: PlayerId,
  year: number = state.year,
): readonly InsurancePolicy[] {
  return state.insurancePolicies.filter(
    (p) =>
      p.playerId === playerId &&
      p.status === 'active' &&
      p.purchasedYear <= year &&
      p.expiresYear >= year,
  );
}

export function bankBorrow(
  state: GameState,
  playerId: PlayerId,
  amount: number,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Bank borrowing is only allowed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 bank borrowing',
      },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_LOAN_AMOUNT',
        message: 'Borrow amount must be a positive safe integer',
      },
      state,
    };
  }
  if (state.isRecession) {
    return {
      ok: false,
      error: {
        code: 'RECESSION_BLOCKS_BORROWING',
        message: 'New bank loans are blocked during recession',
      },
      state,
    };
  }
  if (player.loanBanYears > 0) {
    return {
      ok: false,
      error: {
        code: 'LOAN_BAN_ACTIVE',
        message: `Player "${playerId}" is under a borrowing ban for ${player.loanBanYears} more year(s)`,
      },
      state,
    };
  }

  const maxDebt = computePlayerMaxDebt(state, playerId, config);
  const room = Math.max(0, maxDebt - player.bankDebt);
  if (amount > room) {
    return {
      ok: false,
      error: {
        code: 'EXCEEDS_CREDIT_LIMIT',
        message: `Requested loan $${amount} exceeds remaining borrowing room $${room} (MaxDebt $${maxDebt})`,
      },
      state,
    };
  }

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: p.cash + amount,
    bankDebt: p.bankDebt + amount,
  }));
  next = {
    ...next,
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === playerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_bank_borrow',
    kind: 'bank_borrowed',
    playerId,
    cashDelta: amount,
    detail: {
      amount,
      debtAfter: player.bankDebt + amount,
      maxDebt,
    },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function bankRepay(
  state: GameState,
  playerId: PlayerId,
  amount: number,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Voluntary principal repayment is only allowed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 bank repayment',
      },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_REPAY_AMOUNT',
        message: 'Repayment amount must be a positive safe integer',
      },
      state,
    };
  }
  if (amount > player.bankDebt) {
    return {
      ok: false,
      error: {
        code: 'EXCEEDS_BANK_DEBT',
        message: `Repayment $${amount} exceeds current bank debt $${player.bankDebt}`,
      },
      state,
    };
  }
  if (amount > getFreeCash(player)) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${playerId}" needs $${amount} free cash to repay (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: p.cash - amount,
    bankDebt: p.bankDebt - amount,
  }));
  next = {
    ...next,
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === playerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_bank_repay',
    kind: 'bank_repaid',
    playerId,
    cashDelta: -amount,
    detail: {
      amount,
      debtAfter: player.bankDebt - amount,
    },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function buyInsurance(
  state: GameState,
  playerId: PlayerId,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (!config.modules.insuranceEnabled) {
    return {
      ok: false,
      error: {
        code: 'INSURANCE_DISABLED',
        message: 'Recession insurance module is disabled in this game configuration',
      },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Recession insurance can only be purchased during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 insurance purchases',
      },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  const premium = getInsurancePremium(state.heat, state.isRecession);
  if (premium === null) {
    return {
      ok: false,
      error: {
        code: 'INSURANCE_SALES_CLOSED',
        message: `Insurance sales are closed when H >= ${INSURANCE_CONSTANTS.closeHeatThreshold} or during recession`,
      },
      state,
    };
  }

  const limit = computePlayerInsuranceLimit(state, playerId, config);
  const activeCount = getActiveInsurancePoliciesForPlayer(state, playerId, state.year).length;
  if (activeCount + 1 > limit) {
    return {
      ok: false,
      error: {
        code: 'INSURANCE_LIMIT_EXCEEDED',
        message: `Player "${playerId}" already has ${activeCount} active policy/policies (limit ${limit})`,
      },
      state,
    };
  }
  if (getFreeCash(player) < premium) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${playerId}" needs $${premium} free cash to buy insurance (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  const pIdx = state.playerOrder.indexOf(playerId);
  const seq = state.insurancePolicies.filter((pol) => pol.playerId === playerId).length + 1;
  const policyId = `ins-y${state.year}-p${pIdx}-${seq}`;
  const expiresYear = Math.min(config.years.totalYears, state.year + 1);
  const policy: InsurancePolicy = {
    id: policyId,
    seq,
    playerId,
    purchasedYear: state.year,
    expiresYear,
    premiumPaid: premium,
    status: 'active',
  };

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: p.cash - premium,
  }));
  next = {
    ...next,
    insurancePolicies: [...next.insurancePolicies, policy],
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === playerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_buy_insurance',
    kind: 'insurance_purchased',
    playerId,
    cashDelta: -premium,
    detail: {
      policyId,
      premiumPaid: premium,
      purchasedYear: state.year,
      expiresYear,
      openingHeat: state.heat,
      limit,
    },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

/**
 * Phase 2 lock per GDD Section 6 & Section 9:
 * - Captures endOfPhase2BankDebt for every player before Step 1 matching.
 * - When insurance is enabled, rechecks each player's policy limit and cancels newest
 *   policies first with an 80% premium refund until within limit.
 */
export function lockPhase2BankingAndInsurance(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const lockedDebt: Record<PlayerId, number> = {};
  for (const pid of state.playerOrder) {
    lockedDebt[pid] = getOwnValue(state.players, pid)!.bankDebt;
  }

  let next: GameState = {
    ...state,
    phase2LockedBankDebt: lockedDebt,
  };
  const entries: LedgerEntry[] = [];

  if (!config.modules.insuranceEnabled || next.insurancePolicies.length === 0) {
    return { state: next, entries };
  }

  const cancelledIds = new Set<string>();
  for (const pid of next.playerOrder) {
    const limit = computePlayerInsuranceLimit(next, pid, config);
    const active = [...getActiveInsurancePoliciesForPlayer(next, pid, next.year)];
    if (active.length <= limit) continue;

    // Cancel newest policies first (highest purchasedYear, then highest seq).
    active.sort((a, b) => {
      if (b.purchasedYear !== a.purchasedYear) return b.purchasedYear - a.purchasedYear;
      return b.seq - a.seq;
    });

    const excessCount = active.length - limit;
    for (let i = 0; i < excessCount; i++) {
      const policy = active[i]!;
      cancelledIds.add(policy.id);
      const refund = floorRatio(
        policy.premiumPaid * INSURANCE_CONSTANTS.cancelRefundNum,
        INSURANCE_CONSTANTS.cancelRefundDen,
      );
      next = updatePlayer(next, pid, (p) => ({
        ...p,
        cash: p.cash + refund,
      }));
      const entry = appendLedger(next, {
        step: 'phase2_lock_insurance_recheck',
        kind: 'insurance_cancelled_refund',
        playerId: pid,
        cashDelta: refund,
        detail: {
          policyId: policy.id,
          premiumPaid: policy.premiumPaid,
          refund,
          limit,
        },
      });
      next = entry.state;
      entries.push(entry.entry);
    }
  }

  if (cancelledIds.size > 0) {
    next = {
      ...next,
      insurancePolicies: next.insurancePolicies.map((p) =>
        cancelledIds.has(p.id) ? { ...p, status: 'cancelled_limit' } : p,
      ),
    };
  }

  return { state: next, entries };
}

export interface BankLiquidationLot {
  readonly lotId: string;
  readonly tileIndex: number;
  readonly bankShares: number;
  readonly totalShares: number;
  readonly tileBookValue: number;
  readonly auctionFloor: number;
}

/**
 * Lists Bank-owned stakes eligible for public liquidation auction (GDD Section 9.10b.3),
 * priced at a floor of floor(50% * Book * bankShares / totalShares).
 * Returns an empty list once no future auction exists (game_over or after Year 12's auction phase).
 */
export function getBankLiquidationLots(
  state: GameState,
  providedConfig?: GameConfig,
): readonly BankLiquidationLot[] {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    throw new Error(`[${bound.code}] ${bound.message}`);
  }
  const config = bound.config;
  if (
    state.phase === 'game_over' ||
    (state.year >= config.years.totalYears &&
      (state.phase !== 'phase2_negotiation' || state.liquidationAuctionsClosed))
  ) {
    return [];
  }
  const tiles = recomputeAllAttractions(state.tiles, config);
  const lots: BankLiquidationLot[] = [];
  for (const tile of tiles) {
    if (tile.kind === 'corner' || !isTileOwned(tile) || tile.bankShares <= 0) continue;
    const book = computeTileBookValue(tile, config);
    const floor = toSafeNumber(
      floorRational(
        rational(50n * BigInt(book) * BigInt(tile.bankShares), 100n * BigInt(tile.totalShares)),
      ),
      `bankAuctionFloor(${tile.index})`,
    );
    lots.push({
      lotId: `bank-lot-t${tile.index}`,
      tileIndex: tile.index,
      bankShares: tile.bankShares,
      totalShares: tile.totalShares,
      tileBookValue: book,
      auctionFloor: floor,
    });
  }
  return lots;
}
