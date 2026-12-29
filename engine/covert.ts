import { isTileOwned } from './map.ts';
import { allocateHamilton, ceilRatio } from './math.ts';
import { closeActiveTerm, getMajorityVoteThreshold } from './politics.ts';
import { getAvailableUnpledgedShares, getOwnValue } from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  resolveBoundConfig,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  AntitrustForcedLot,
  CommandResult,
  CovertActionInput,
  CovertOrder,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerId,
  PlayerState,
} from './types.ts';

export const COVERT_CONSTANTS = Object.freeze({
  securityFee: 150,
  auditFee: 250,
  noConfidenceFee: 300,
  antitrustFee: 300,
  strikeBaseFixed: 100,
  strikeRefRevNum: 35,
  strikeRefRevDen: 100,
  strikeCapFloorNum: 75,
  strikeCapFloorDen: 100,
  strikeYear12MultNum: 3,
  strikeYear12MultDen: 2,
  politicianDiscountNum: 70,
  politicianDiscountDen: 100,
  auditCleanCreditPenalty: 30,
  auditSuccessMayorCreditPenalty: 150,
  auditFineMultiplier: 2,
});

export function applyPoliticianCovertDiscount(
  baseFee: number,
  player: PlayerState,
  config: GameConfig,
): number {
  if (config.modules.rolesEnabled && player.role === 'politician') {
    return ceilRatio(
      baseFee * COVERT_CONSTANTS.politicianDiscountNum,
      COVERT_CONSTANTS.politicianDiscountDen,
    );
  }
  return baseFee;
}

export function computeStrikeBaseFee(
  state: GameState,
  tileIndex: number,
  config: GameConfig,
): number {
  const tile = state.tiles[tileIndex];
  if (!tile || tile.kind !== 'buildable' || tile.building === null) {
    throw new RangeError(`Tile ${tileIndex} is not a valid strike target`);
  }
  const prevGross = state.lastMarketReport?.tiles[tileIndex]?.preFeeRevenue ?? 0;
  const baseCap = config.buildings[tile.building.type].baseCap[tile.building.level - 1] ?? 0;
  const refRev = Math.max(
    prevGross,
    ceilRatio(baseCap * COVERT_CONSTANTS.strikeCapFloorNum, COVERT_CONSTANTS.strikeCapFloorDen),
  );
  const regular =
    COVERT_CONSTANTS.strikeBaseFixed +
    ceilRatio(refRev * COVERT_CONSTANTS.strikeRefRevNum, COVERT_CONSTANTS.strikeRefRevDen);
  if (state.year === config.years.totalYears) {
    return ceilRatio(
      regular * COVERT_CONSTANTS.strikeYear12MultNum,
      COVERT_CONSTANTS.strikeYear12MultDen,
    );
  }
  return regular;
}

export function submitCovertAction(
  state: GameState,
  playerId: PlayerId,
  action: CovertActionInput,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (!config.modules.politicsEnabled) {
    return {
      ok: false,
      error: { code: 'POLITICS_DISABLED', message: 'Politics and covert actions are disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Covert actions can only be submitted during Phase 2 of Year 1+' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 covert actions' },
      state,
    };
  }

  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` }, state };
  }
  if (player.apRemaining < 1) {
    return { ok: false, error: { code: 'INSUFFICIENT_AP', message: `Player "${playerId}" has 0 AP remaining` }, state };
  }

  let baseFee = 0;
  let useEscrow = false;
  let targetTileIndex: number | null = null;
  let targetPlayerId: PlayerId | null = null;

  switch (action.kind) {
    case 'security': {
      const tile = state.tiles[action.tileIndex];
      if (!tile || tile.kind !== 'buildable' || tile.building === null) {
        return {
          ok: false,
          error: { code: 'INVALID_SECURITY_TARGET', message: `Tile ${action.tileIndex} has no standing building` },
          state,
        };
      }
      if (tile.actingCEO !== playerId) {
        return {
          ok: false,
          error: { code: 'NOT_ACTING_CEO', message: `Player "${playerId}" is not actingCEO of tile ${action.tileIndex}` },
          state,
        };
      }
      baseFee = COVERT_CONSTANTS.securityFee;
      const isHiredCeo =
        tile.ceoDelegation !== null &&
        tile.actingCEO === tile.ceoDelegation.hiredCeo &&
        tile.actingCEO !== tile.ownerCEO;
      const effSecFee = applyPoliticianCovertDiscount(baseFee, player, config);
      if (
        isHiredCeo &&
        tile.ceoDelegation?.spendLimit !== null &&
        tile.ceoDelegation?.spendLimit !== undefined &&
        effSecFee > tile.ceoDelegation.spendLimit
      ) {
        return {
          ok: false,
          error: {
            code: 'HIRED_CEO_LIMIT_EXCEEDED',
            message: `Security fee $${effSecFee} exceeds hired CEO spend limit $${tile.ceoDelegation.spendLimit}`,
          },
          state,
        };
      }
      useEscrow = true;
      targetTileIndex = action.tileIndex;
      break;
    }

    case 'strike': {
      const alreadyStruck = state.covertOrders.some(
        (o) => o.year === state.year && o.playerId === playerId && o.action.kind === 'strike',
      );
      if (alreadyStruck) {
        return {
          ok: false,
          error: { code: 'DUPLICATE_STRIKE_ORDER', message: `Player "${playerId}" already submitted a strike order this year` },
          state,
        };
      }
      const tile = state.tiles[action.tileIndex];
      if (
        !tile ||
        tile.kind !== 'buildable' ||
        !isTileOwned(tile) ||
        tile.building === null ||
        tile.building.type === 'P'
      ) {
        return {
          ok: false,
          error: { code: 'INVALID_STRIKE_TARGET', message: `Tile ${action.tileIndex} is not a valid revenue-generating strike target` },
          state,
        };
      }
      if (tile.strikeImmuneUntilYear !== null && tile.strikeImmuneUntilYear >= state.year) {
        return {
          ok: false,
          error: { code: 'TILE_STRIKE_IMMUNE', message: `Tile ${action.tileIndex} is immune to strikes through year ${tile.strikeImmuneUntilYear}` },
          state,
        };
      }
      baseFee = computeStrikeBaseFee(state, action.tileIndex, config);
      targetTileIndex = action.tileIndex;
      targetPlayerId = tile.ownerCEO;
      break;
    }

    case 'audit': {
      if (state.activeTerm === null) {
        return {
          ok: false,
          error: { code: 'NO_ACTIVE_MAYOR', message: 'Cannot file an audit when there is no active mayor term' },
          state,
        };
      }
      const duplicateAudit = state.covertOrders.some(
        (o) => o.year === state.year && o.playerId === playerId && o.action.kind === 'audit',
      );
      if (duplicateAudit) {
        return {
          ok: false,
          error: { code: 'DUPLICATE_AUDIT_ORDER', message: `Player "${playerId}" already filed an audit in year ${state.year}` },
          state,
        };
      }
      baseFee = COVERT_CONSTANTS.auditFee;
      targetPlayerId = state.activeTerm.mayorId;
      break;
    }

    case 'no_confidence': {
      if (state.year >= config.years.totalYears) {
        return {
          ok: false,
          error: { code: 'NO_CONFIDENCE_BLOCKED_YEAR12', message: 'No-confidence motions are unavailable in Year 12' },
          state,
        };
      }
      if (state.activeTerm === null) {
        return {
          ok: false,
          error: { code: 'NO_ACTIVE_MAYOR', message: 'No active mayor to remove' },
          state,
        };
      }
      if (state.activeTerm.mayorId === playerId) {
        return {
          ok: false,
          error: { code: 'MAYOR_CANNOT_FILE_NO_CONFIDENCE', message: 'The sitting mayor cannot file a no-confidence motion' },
          state,
        };
      }
      const duplicateNoConf = state.covertOrders.some(
        (o) => o.year === state.year && o.playerId === playerId && o.action.kind === 'no_confidence',
      );
      if (duplicateNoConf) {
        return {
          ok: false,
          error: {
            code: 'DUPLICATE_NO_CONFIDENCE_ORDER',
            message: `Player "${playerId}" already filed a no-confidence motion in year ${state.year}`,
          },
          state,
        };
      }
      baseFee = COVERT_CONSTANTS.noConfidenceFee;
      targetPlayerId = state.activeTerm.mayorId;
      break;
    }

    case 'antitrust': {
      if (state.year >= config.years.totalYears) {
        return {
          ok: false,
          error: { code: 'ANTITRUST_BLOCKED_YEAR12', message: 'Antitrust filings are unavailable in Year 12' },
          state,
        };
      }
      if (!getOwnValue(state.players, action.defendantId)) {
        return {
          ok: false,
          error: { code: 'UNKNOWN_PLAYER', message: `Unknown defendant "${action.defendantId}"` },
          state,
        };
      }
      if (action.defendantId === playerId) {
        return {
          ok: false,
          error: { code: 'CANNOT_SUE_SELF', message: 'A player cannot file an antitrust lawsuit against themselves' },
          state,
        };
      }
      // Use completed prior year-end antitrust snapshot (post-Step-10b) with fallback to lastMarketReport (W4-R3).
      const antiSnapshot = state.lastYearEndAntitrust ?? state.lastMarketReport?.antitrust;
      const antiStatus = antiSnapshot?.players[action.defendantId];
      if (!antiStatus || !antiStatus.qualifies) {
        return {
          ok: false,
          error: {
            code: 'DEFENDANT_NOT_ANTITRUST_ELIGIBLE',
            message: `Player "${action.defendantId}" does not qualify for antitrust under last year's completed year-end snapshot`,
          },
          state,
        };
      }
      baseFee = COVERT_CONSTANTS.antitrustFee;
      useEscrow = true;
      targetPlayerId = action.defendantId;
      break;
    }
  }

  const fee = applyPoliticianCovertDiscount(baseFee, player, config);
  if (getFreeCash(player) < fee) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${playerId}" needs $${fee} free cash for ${action.kind} (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  const pIdx = state.playerOrder.indexOf(playerId);
  const seq =
    state.covertOrders.filter((o) => o.year === state.year && o.playerId === playerId).length + 1;
  const orderId = `covert-y${state.year}-p${pIdx}-${seq}`;
  const entries: LedgerEntry[] = [];

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    apRemaining: p.apRemaining - 1,
    ...(useEscrow ? {} : { cash: p.cash - fee }),
  }));

  const apEntry = appendLedger(next, {
    step: 'phase2_covert_action',
    kind: 'ap_spent',
    playerId,
    tileIndex: targetTileIndex,
    apDelta: -1,
    detail: { orderId, kind: action.kind },
  });
  next = apEntry.state;
  entries.push(apEntry.entry);

  let holdId: string | null = null;
  if (useEscrow) {
    const locked = lockEscrow(next, {
      playerId,
      amount: fee,
      purpose: 'covert_action',
      orderId,
      step: 'phase2_covert_action',
    });
    next = locked.state;
    holdId = locked.holdId;
    entries.push(locked.entry);
  }

  const order: CovertOrder = {
    id: orderId,
    seq,
    year: state.year,
    playerId,
    action,
    targetPlayerId,
    feePaid: fee,
    holdId,
    votes: {},
    status: 'pending',
  };

  const opensPublicMotionWindow =
    action.kind === 'no_confidence' || action.kind === 'antitrust';
  next = {
    ...next,
    covertOrders: [...next.covertOrders, order],
    financialCycleActive: true,
    // Opening a publicly visible Phase 2 motion closes the Phase 1 decree window immediately (W4-R5a/b).
    publicDecreeWindowClosed: next.publicDecreeWindowClosed || opensPublicMotionWindow,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === playerId,
  };

  const subEntry = appendLedger(next, {
    step: 'phase2_covert_action',
    kind: 'covert_order_submitted',
    playerId,
    tileIndex: targetTileIndex,
    cashDelta: useEscrow ? 0 : -fee,
    detail: {
      orderId,
      kind: action.kind,
      fee,
      escrowed: useEscrow,
    },
  });
  next = subEntry.state;
  entries.push(subEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function voteNoConfidence(
  state: GameState,
  playerId: PlayerId,
  approve: boolean,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  if (!bound.config.modules.politicsEnabled) {
    return { ok: false, error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled' }, state };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return { ok: false, error: { code: 'INVALID_PHASE', message: 'No-confidence votes require Phase 2' }, state };
  }
  if (state.electionPending && !state.electionResolved) {
    return { ok: false, error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before no-confidence voting' }, state };
  }
  if (!getOwnValue(state.players, playerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` }, state };
  }
  if (state.activeTerm === null) {
    return { ok: false, error: { code: 'NO_ACTIVE_MAYOR', message: 'No active mayor for no-confidence vote' }, state };
  }
  if (playerId === state.activeTerm.mayorId) {
    return { ok: false, error: { code: 'MAYOR_CANNOT_VOTE', message: 'The sitting mayor cannot vote on no-confidence' }, state };
  }
  const hasMotion = state.covertOrders.some(
    (o) => o.year === state.year && o.status === 'pending' && o.action.kind === 'no_confidence',
  );
  if (!hasMotion) {
    return { ok: false, error: { code: 'NO_PENDING_MOTION', message: 'No pending no-confidence motion this year' }, state };
  }

  const next: GameState = {
    ...state,
    publicDecreeWindowClosed: true,
    noConfidenceVotes: { ...state.noConfidenceVotes, [playerId]: approve },
    covertOrders: state.covertOrders.map((o) =>
      o.year === state.year && o.status === 'pending' && o.action.kind === 'no_confidence'
        ? { ...o, votes: { ...o.votes, [playerId]: approve } }
        : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_no_confidence_vote',
    kind: 'no_confidence_vote_recorded',
    playerId,
    detail: { approve },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function voteAntitrust(
  state: GameState,
  playerId: PlayerId,
  defendantId: PlayerId,
  approve: boolean,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  if (!bound.config.modules.politicsEnabled) {
    return { ok: false, error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled' }, state };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return { ok: false, error: { code: 'INVALID_PHASE', message: 'Antitrust votes require Phase 2' }, state };
  }
  if (state.electionPending && !state.electionResolved) {
    return { ok: false, error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before antitrust voting' }, state };
  }
  if (!getOwnValue(state.players, playerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` }, state };
  }
  if (playerId === defendantId) {
    return { ok: false, error: { code: 'DEFENDANT_CANNOT_VOTE', message: 'Antitrust defendant cannot vote on their own case' }, state };
  }
  const hasCase = state.covertOrders.some(
    (o) =>
      o.year === state.year &&
      o.status === 'pending' &&
      o.action.kind === 'antitrust' &&
      o.action.defendantId === defendantId,
  );
  if (!hasCase) {
    return {
      ok: false,
      error: { code: 'NO_PENDING_ANTITRUST', message: `No pending antitrust case against "${defendantId}" this year` },
      state,
    };
  }

  const prevDefendantVotes = getOwnValue(state.antitrustVotes, defendantId) ?? {};
  const next: GameState = {
    ...state,
    publicDecreeWindowClosed: true,
    antitrustVotes: {
      ...state.antitrustVotes,
      [defendantId]: { ...prevDefendantVotes, [playerId]: approve },
    },
    covertOrders: state.covertOrders.map((o) =>
      o.year === state.year &&
      o.status === 'pending' &&
      o.action.kind === 'antitrust' &&
      o.action.defendantId === defendantId
        ? { ...o, votes: { ...o.votes, [playerId]: approve } }
        : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_antitrust_vote',
    kind: 'antitrust_vote_recorded',
    playerId,
    detail: { defendantId, approve },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

function selectAntitrustForcedSaleTile(
  state: GameState,
  defendantId: PlayerId,
  config: GameConfig,
): number | null {
  const anti = state.lastYearEndAntitrust ?? state.lastMarketReport?.antitrust;
  const pAnti = anti?.players[defendantId];
  const districtRestricted =
    pAnti && pAnti.qualifiesByDistrictControl && !pAnti.qualifiesByRevenue
      ? new Set(pAnti.controlledDistricts)
      : null;

  interface CandidateTile {
    readonly tileIndex: number;
    readonly ownedRevenueNum: bigint;
    readonly ownedRevenueDen: bigint;
    readonly isProfitable: boolean;
    readonly isVacantOrPark: boolean;
  }

  const candidates: CandidateTile[] = [];
  for (const tile of state.tiles) {
    if (tile.kind === 'corner' || !isTileOwned(tile) || tile.totalShares <= 0) continue;
    // Never lock or sell shares already pledged to an active P2P loan or prior antitrust lot (GDD Section 12).
    const shares = getAvailableUnpledgedShares(state, tile.index, defendantId);
    if (shares <= 0) continue;
    if (districtRestricted !== null) {
      if (tile.kind !== 'buildable' || tile.district === null || !districtRestricted.has(tile.district)) {
        continue;
      }
    }
    const isVacantOrPark = tile.kind === 'buildable' && (tile.building === null || tile.building.type === 'P');
    const tr = state.lastMarketReport?.tiles[tile.index];
    const profitP = tr?.profitP ?? 0;
    let rev = 0;
    if (tr) {
      if (tile.kind === 'hub') {
        rev = config.rules.antitrustIncludeHubs ? tr.postFeeRevenue : 0;
      } else if (tile.building !== null && tile.building.type !== 'P') {
        rev =
          tile.building.type === 'R'
            ? tr.preFeeRevenue
            : config.rules.antitrustRevenueBasis === 'post_fee'
              ? tr.postFeeRevenue
              : tr.preFeeRevenue;
      }
    }
    if (!isVacantOrPark) {
      // Include all non-vacant, non-park tiles (both profitable and loss-making revenue contributors)
      // so the GDD Section 8 fallback selects the largest contributor when no profitable tile suffices (W4-R13).
      candidates.push({
        tileIndex: tile.index,
        ownedRevenueNum: BigInt(rev) * BigInt(shares),
        ownedRevenueDen: BigInt(tile.totalShares),
        isProfitable: profitP > 0,
        isVacantOrPark: false,
      });
    } else if (districtRestricted !== null && 2n * BigInt(shares) > BigInt(tile.totalShares)) {
      // Section 12 fallback for a district case without any developed R/I/C tile in that district.
      candidates.push({
        tileIndex: tile.index,
        ownedRevenueNum: BigInt(rev) * BigInt(shares),
        ownedRevenueDen: BigInt(tile.totalShares),
        isProfitable: false,
        isVacantOrPark: true,
      });
    }
  }

  const byGreatestContribution = (a: CandidateTile, b: CandidateTile): number => {
    const cmp = b.ownedRevenueNum * a.ownedRevenueDen - a.ownedRevenueNum * b.ownedRevenueDen;
    if (cmp !== 0n) return cmp > 0n ? 1 : -1;
    return a.tileIndex - b.tileIndex;
  };

  const nonVacant = candidates.filter((c) => !c.isVacantOrPark);
  const profitable = nonVacant.filter((c) => c.isProfitable);

  // Rule 1 (GDD Section 8): On revenue cases, prefer one profitable non-vacant/non-park tile
  // sufficient to lower owned revenue share strictly below 35% (greatest contribution, then lowest index).
  if (anti && pAnti && anti.totalCityRevenue > 0 && pAnti.qualifiesByRevenue && profitable.length > 0) {
    const totalRevBig = BigInt(anti.totalCityRevenue);
    const threshNum = BigInt(config.market.antitrustRevenueThresholdNumerator);
    const threshDen = BigInt(config.market.antitrustRevenueThresholdDenominator);

    const sufficient = profitable.filter((c) => {
      const remN = pAnti.ownedRevenue.n * c.ownedRevenueDen - c.ownedRevenueNum * pAnti.ownedRevenue.d;
      const remD = pAnti.ownedRevenue.d * c.ownedRevenueDen;
      return threshDen * remN < threshNum * totalRevBig * remD;
    });

    if (sufficient.length > 0) {
      sufficient.sort(byGreatestContribution);
      return sufficient[0]!.tileIndex;
    }
  }

  // Rule 2 (GDD Section 8 & W4-R13): If no profitable tile suffices (or on a revenue case with
  // only loss-making revenue-generating tiles), pick the non-vacant, non-park tile contributing the
  // most owned revenue (breaking ties by ascending tile index).
  if (districtRestricted === null) {
    const revenueContributors = nonVacant.filter((c) => c.ownedRevenueNum > 0n);
    const revPool = revenueContributors.length > 0 ? revenueContributors : nonVacant;
    if (revPool.length === 0) return null;
    revPool.sort(byGreatestContribution);
    return revPool[0]!.tileIndex;
  }

  // Rule 3 (District-only case): Prefer profitable R/I/C in district, then any R/I/C in district,
  // then Section 12 fallback controlled vacant/park plot in district.
  const districtPool =
    profitable.length > 0 ? profitable : nonVacant.length > 0 ? nonVacant : candidates;
  if (districtPool.length === 0) return null;
  districtPool.sort(byGreatestContribution);
  return districtPool[0]!.tileIndex;
}

/**
 * Step 3 of Settlement per GDD Section 9:
 * Resolves security -> strikes -> audits (with single budget reconciliation & term close)
 * -> antitrust outcomes -> no-confidence motions.
 * Emits zero ledger entries when no covert orders are pending for the year.
 */
export function resolveCovertStep3(
  state: GameState,
  providedConfig?: GameConfig,
  transitionPhase = true,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase3_after_construction') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Step 3 covert resolution requires phase3_after_construction in Year 1+',
      },
      state,
    };
  }

  const pending = state.covertOrders.filter(
    (o) => o.year === state.year && o.status === 'pending',
  );
  if (pending.length === 0) {
    return {
      ok: true,
      state: transitionPhase ? { ...state, phase: 'phase3_after_covert' } : state,
      ledgerEntries: [],
    };
  }

  let next = state;
  const entries: LedgerEntry[] = [];
  const orderMap = new Map<string, CovertOrder>(next.covertOrders.map((o) => [o.id, o]));

  // 3.1 Security
  for (const order of pending) {
    if (order.action.kind !== 'security') continue;
    const tile = next.tiles[order.action.tileIndex]!;
    if (tile.actingCEO !== order.playerId || tile.building === null) {
      // Acting CEO changed or demolished: refund AP & escrow.
      if (order.holdId !== null) {
        const rel = releaseEscrow(next, order.holdId, 'step3_security', 'acting_ceo_changed');
        next = rel.state;
        entries.push(rel.entry);
      }
      next = updatePlayer(next, order.playerId, (p) => ({
        ...p,
        apRemaining: p.apRemaining + 1,
      }));
      const apRef = appendLedger(next, {
        step: 'step3_security',
        kind: 'ap_refunded',
        playerId: order.playerId,
        tileIndex: order.action.tileIndex,
        apDelta: 1,
        detail: { orderId: order.id, reason: 'acting_ceo_changed' },
      });
      next = apRef.state;
      entries.push(apRef.entry);
      const cancelEntry = appendLedger(next, {
        step: 'step3_security',
        kind: 'covert_order_cancelled',
        playerId: order.playerId,
        tileIndex: order.action.tileIndex,
        detail: { orderId: order.id, kind: 'security' },
      });
      next = cancelEntry.state;
      entries.push(cancelEntry.entry);
      orderMap.set(order.id, { ...order, status: 'cancelled_ceo_change' });
      continue;
    }

    if (order.holdId !== null) {
      const rel = releaseEscrow(next, order.holdId, 'step3_security', 'security_activated');
      next = rel.state;
      entries.push(rel.entry);
    }
    next = updatePlayer(next, order.playerId, (p) => ({
      ...p,
      cash: p.cash - order.feePaid,
    }));
    next = updateTile(next, order.action.tileIndex, (t) => ({
      ...t,
      securityUntilYear: next.year + 1,
    }));
    const secEntry = appendLedger(next, {
      step: 'step3_security',
      kind: 'security_activated',
      playerId: order.playerId,
      tileIndex: order.action.tileIndex,
      cashDelta: -order.feePaid,
      detail: { orderId: order.id, securityUntilYear: next.year + 1 },
    });
    next = secEntry.state;
    entries.push(secEntry.entry);
    orderMap.set(order.id, { ...order, status: 'executed' });
  }

  // 3.2 Strikes
  const strikesByTile = new Map<number, CovertOrder[]>();
  for (const order of pending) {
    if (order.action.kind !== 'strike') continue;
    const list = strikesByTile.get(order.action.tileIndex) ?? [];
    list.push(order);
    strikesByTile.set(order.action.tileIndex, list);
  }
  const struckTiles: number[] = [...next.struckTilesThisYear];
  for (const tileIdx of [...strikesByTile.keys()].sort((a, b) => a - b)) {
    const group = strikesByTile.get(tileIdx)!;
    const tile = next.tiles[tileIdx]!;
    if (tile.securityUntilYear !== null && tile.securityUntilYear >= next.year) {
      next = updateTile(next, tileIdx, (t) => ({ ...t, securityUntilYear: null }));
      for (const sOrder of group) {
        orderMap.set(sOrder.id, { ...sOrder, status: 'blocked_by_security' });
      }
      const blkEntry = appendLedger(next, {
        step: 'step3_strikes',
        kind: 'security_blocked_strike',
        playerId: tile.actingCEO,
        tileIndex: tileIdx,
        detail: { blockedOrderIds: group.map((g) => g.id) },
      });
      next = blkEntry.state;
      entries.push(blkEntry.entry);
    } else {
      if (!struckTiles.includes(tileIdx)) {
        struckTiles.push(tileIdx);
      }
      next = updateTile(next, tileIdx, (t) => ({
        ...t,
        strikeImmuneUntilYear: next.year + 2,
      }));
      for (const sOrder of group) {
        orderMap.set(sOrder.id, { ...sOrder, status: 'executed' });
      }
      const hitEntry = appendLedger(next, {
        step: 'step3_strikes',
        kind: 'strike_executed',
        playerId: tile.ownerCEO,
        tileIndex: tileIdx,
        detail: {
          orderIds: group.map((g) => g.id),
          strikeImmuneUntilYear: next.year + 2,
        },
      });
      next = hitEntry.state;
      entries.push(hitEntry.entry);
    }
  }
  next = { ...next, struckTilesThisYear: struckTiles };

  // 3.3 Audits (resolved ONCE for all simultaneous auditors of the current term!)
  const auditOrders = pending.filter((o) => o.action.kind === 'audit');
  if (auditOrders.length > 0) {
    if (next.activeTerm === null) {
      for (const ao of auditOrders) {
        orderMap.set(ao.id, { ...ao, status: 'skipped_no_mayor' });
      }
    } else {
      const termId = next.activeTerm.termId;
      const mayorId = next.activeTerm.mayorId;
      const unaudited = next.embezzlementLog.filter(
        (rec) => rec.termId === termId && !rec.audited,
      );
      const totalStolen = unaudited.reduce((acc, rec) => acc + rec.amount, 0);

      if (totalStolen > 0) {
        const fineTotal = COVERT_CONSTANTS.auditFineMultiplier * totalStolen;
        const cityShare = totalStolen;
        const auditorPool = fineTotal - cityShare;

        // Mark term embezzlements audited.
        next = {
          ...next,
          embezzlementLog: next.embezzlementLog.map((rec) =>
            rec.termId === termId ? { ...rec, audited: true } : rec,
          ),
          activeTerm: {
            ...next.activeTerm,
            auditedEmbezzlementTotal: next.activeTerm.auditedEmbezzlementTotal + totalStolen,
          },
        };

        // Remove mayor credit (-150) and impose 2x fine.
        const prevCredit = getOwnValue(next.players, mayorId)!.creditScore;
        const nextCredit = Math.max(
          config.players.minCreditScore,
          prevCredit - COVERT_CONSTANTS.auditSuccessMayorCreditPenalty,
        );
        next = updatePlayer(next, mayorId, (p) => ({
          ...p,
          cash: p.cash - fineTotal,
          creditScore: nextCredit,
        }));
        const fineEntry = appendLedger(next, {
          step: 'step3_audit',
          kind: 'audit_mayor_removed',
          playerId: mayorId,
          cashDelta: -fineTotal,
          detail: {
            termId,
            totalStolen,
            fineTotal,
            creditBefore: prevCredit,
            creditAfter: nextCredit,
          },
        });
        next = fineEntry.state;
        entries.push(fineEntry.entry);

        // Divide auditor half equally via Hamilton (tie-break: tieOrder).
        const uniqueAuditors = [...new Set(auditOrders.map((a) => a.playerId))];
        const auditorSplit = allocateHamilton(
          auditorPool,
          uniqueAuditors.map((pid) => ({
            key: pid,
            weight: 1,
            priorityRank: next.tieOrder.indexOf(pid),
          })),
        );
        for (const pid of uniqueAuditors) {
          const reward = auditorSplit.get(pid) ?? 0;
          next = updatePlayer(next, pid, (p) => ({
            ...p,
            cash: p.cash + reward,
            successfulAudits: p.successfulAudits + 1,
          }));
          const rewEntry = appendLedger(next, {
            step: 'step3_audit',
            kind: 'audit_reward_paid',
            playerId: pid,
            cashDelta: reward,
            detail: { termId, reward, totalStolen },
          });
          next = rewEntry.state;
          entries.push(rewEntry.entry);
        }

        // Credit city share (+totalStolen) to actual, published, AND termOperatingBudgetDelta!
        const nextTermDelta = next.termOperatingBudgetDelta + cityShare;
        next = {
          ...next,
          actualCityBudget: next.actualCityBudget + cityShare,
          publishedCityBudget: next.publishedCityBudget + cityShare,
          termOperatingBudgetDelta: nextTermDelta,
          activeTerm: {
            ...next.activeTerm!,
            operatingBudgetDelta: nextTermDelta,
          },
        };
        const cityEntry = appendLedger(next, {
          step: 'step3_audit',
          kind: 'audit_city_penalty_paid',
          playerId: null,
          detail: {
            termId,
            amount: cityShare,
            actualCityBudgetAfter: next.actualCityBudget,
            publishedCityBudgetAfter: next.publishedCityBudget,
            termOperatingBudgetDeltaBeforeClose: nextTermDelta,
          },
        });
        next = cityEntry.state;
        entries.push(cityEntry.entry);

        // Reconcile once and close outgoing term once (NEVER add the fine again after reconciliation!).
        const closed = closeActiveTerm(next, config, {
          removedMidterm: true,
          step: 'step3_audit',
          reason: 'successful_audit',
        });
        next = closed.state;
        entries.push(...closed.entries);

        for (const ao of auditOrders) {
          orderMap.set(ao.id, { ...ao, status: 'executed' });
        }
      } else {
        // Clean audit: each auditor already paid fee and now loses 30 credit.
        for (const ao of auditOrders) {
          const prevCredit = getOwnValue(next.players, ao.playerId)!.creditScore;
          const nextCredit = Math.max(
            config.players.minCreditScore,
            prevCredit - COVERT_CONSTANTS.auditCleanCreditPenalty,
          );
          next = updatePlayer(next, ao.playerId, (p) => ({
            ...p,
            creditScore: nextCredit,
          }));
          const cleanEntry = appendLedger(next, {
            step: 'step3_audit',
            kind: 'audit_clean',
            playerId: ao.playerId,
            detail: {
              orderId: ao.id,
              termId,
              creditBefore: prevCredit,
              creditAfter: nextCredit,
            },
          });
          next = cleanEntry.state;
          entries.push(cleanEntry.entry);
          orderMap.set(ao.id, { ...ao, status: 'clean_audit' });
        }
      }
    }
  }

  // 3.4 Antitrust outcomes
  const threshold = getMajorityVoteThreshold(next.playerOrder.length);
  const antiByDefendant = new Map<PlayerId, CovertOrder[]>();
  for (const order of pending) {
    if (order.action.kind !== 'antitrust') continue;
    const list = antiByDefendant.get(order.action.defendantId) ?? [];
    list.push(order);
    antiByDefendant.set(order.action.defendantId, list);
  }
  for (const defendantId of next.playerOrder) {
    const group = antiByDefendant.get(defendantId);
    if (!group || group.length === 0) continue;
    // Keep earliest submitter in tieOrder; refund duplicates in reverse tieOrder.
    const sorted = [...group].sort(
      (a, b) => next.tieOrder.indexOf(a.playerId) - next.tieOrder.indexOf(b.playerId),
    );
    const primary = sorted[0]!;
    for (let i = sorted.length - 1; i >= 1; i--) {
      const dup = sorted[i]!;
      if (dup.holdId !== null) {
        const rel = releaseEscrow(next, dup.holdId, 'step3_antitrust', 'duplicate_antitrust_refund');
        next = rel.state;
        entries.push(rel.entry);
      }
      next = updatePlayer(next, dup.playerId, (p) => ({
        ...p,
        apRemaining: p.apRemaining + 1,
      }));
      const apRef = appendLedger(next, {
        step: 'step3_antitrust',
        kind: 'ap_refunded',
        playerId: dup.playerId,
        apDelta: 1,
        detail: { orderId: dup.id, reason: 'duplicate_antitrust_refund' },
      });
      next = apRef.state;
      entries.push(apRef.entry);
      const refEntry = appendLedger(next, {
        step: 'step3_antitrust',
        kind: 'covert_order_refunded',
        playerId: dup.playerId,
        detail: { orderId: dup.id, defendantId, feeRefunded: dup.feePaid },
      });
      next = refEntry.state;
      entries.push(refEntry.entry);
      orderMap.set(dup.id, { ...dup, status: 'refunded_duplicate' });
    }

    // Charge fee on primary filing.
    if (primary.holdId !== null) {
      const rel = releaseEscrow(next, primary.holdId, 'step3_antitrust', 'antitrust_resolved');
      next = rel.state;
      entries.push(rel.entry);
    }
    next = updatePlayer(next, primary.playerId, (p) => ({
      ...p,
      cash: p.cash - primary.feePaid,
    }));

    // Tally one vote per eligible voter for this defendant and year, independent of filing order (W4-R2).
    const defendantVotes = getOwnValue(next.antitrustVotes, defendantId) ?? {};
    const yesVotes = Object.values(defendantVotes).filter(Boolean).length;
    if (yesVotes >= threshold) {
      const selectedTile = selectAntitrustForcedSaleTile(next, defendantId, config);
      if (selectedTile !== null) {
        const sharesLocked = getAvailableUnpledgedShares(next, selectedTile, defendantId);
        const lot: AntitrustForcedLot = {
          id: `anti-lot-y${next.year}-${next.antitrustForcedLots.length + 1}`,
          filedYear: next.year,
          auctionYear: next.year + 1,
          defendantId,
          tileIndex: selectedTile,
          sharesLocked,
          status: 'pending_auction',
        };
        next = {
          ...next,
          antitrustForcedLots: [...next.antitrustForcedLots, lot],
        };
        const antiEntry = appendLedger(next, {
          step: 'step3_antitrust',
          kind: 'antitrust_forced_sale_ordered',
          playerId: primary.playerId,
          tileIndex: selectedTile,
          cashDelta: -primary.feePaid,
          detail: {
            orderId: primary.id,
            defendantId,
            lotId: lot.id,
            sharesLocked,
            yesVotes,
            threshold,
          },
        });
        next = antiEntry.state;
        entries.push(antiEntry.entry);
        orderMap.set(primary.id, { ...primary, status: 'executed' });
      } else {
        const failEntry = appendLedger(next, {
          step: 'step3_antitrust',
          kind: 'covert_order_cancelled',
          playerId: primary.playerId,
          cashDelta: -primary.feePaid,
          detail: { orderId: primary.id, defendantId, reason: 'no_eligible_tile' },
        });
        next = failEntry.state;
        entries.push(failEntry.entry);
        orderMap.set(primary.id, { ...primary, status: 'failed_vote' });
      }
    } else {
      const failEntry = appendLedger(next, {
        step: 'step3_antitrust',
        kind: 'covert_order_cancelled',
        playerId: primary.playerId,
        cashDelta: -primary.feePaid,
        detail: { orderId: primary.id, defendantId, reason: 'insufficient_votes', yesVotes, threshold },
      });
      next = failEntry.state;
      entries.push(failEntry.entry);
      orderMap.set(primary.id, { ...primary, status: 'failed_vote' });
    }
  }

  // 3.5 No-confidence motions (after audits so an audited mayor is not removed twice!)
  const noConfOrders = pending.filter((o) => o.action.kind === 'no_confidence');
  if (noConfOrders.length > 0) {
    if (next.activeTerm === null) {
      for (const nc of noConfOrders) {
        orderMap.set(nc.id, { ...nc, status: 'skipped_no_mayor' });
      }
    } else {
      const yesVotes = Object.values(next.noConfidenceVotes).filter(Boolean).length;
      if (yesVotes >= threshold) {
        const mayorId = next.activeTerm.mayorId;
        const passEntry = appendLedger(next, {
          step: 'step3_no_confidence',
          kind: 'no_confidence_passed',
          playerId: mayorId,
          detail: { termId: next.activeTerm.termId, yesVotes, threshold },
        });
        next = passEntry.state;
        entries.push(passEntry.entry);

        const closed = closeActiveTerm(next, config, {
          removedMidterm: true,
          step: 'step3_no_confidence',
          reason: 'no_confidence_removal',
        });
        next = closed.state;
        entries.push(...closed.entries);

        for (const nc of noConfOrders) {
          orderMap.set(nc.id, { ...nc, status: 'executed' });
        }
      } else {
        for (const nc of noConfOrders) {
          orderMap.set(nc.id, { ...nc, status: 'failed_vote' });
        }
      }
    }
  }

  next = {
    ...next,
    ...(transitionPhase ? { phase: 'phase3_after_covert' as const } : {}),
    covertOrders: next.covertOrders.map((o) => orderMap.get(o.id) ?? o),
  };

  return { ok: true, state: next, ledgerEntries: entries };
}
