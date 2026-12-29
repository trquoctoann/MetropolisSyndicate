import { shouldAutoTerminateCeoDelegation } from './config.ts';
import { applyConstructionCostModifiers } from './events.ts';
import { computeTileBookValue, isTileOwned, recomputeAllAttractions } from './map.ts';
import { allocateHamilton } from './math.ts';
import {
  computeInvitedContributions,
  computeNewSharesToIssue,
  distributeMintedShares,
  getOwnValue,
  getPlayerShares,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  BuildContractAuthorization,
  BuildingState,
  BuildingType,
  CoInvestorApproval,
  CoInvestorCommitment,
  CoInvestorInput,
  CommandResult,
  ConstructionActionKind,
  ConstructionOrder,
  GameConfig,
  GameState,
  LedgerEntry,
  OwnerCeoChangeCause,
  PlayerId,
  TileState,
} from './types.ts';

const VALID_BUILDING_TYPES: readonly BuildingType[] = ['R', 'I', 'C', 'P'];

export interface SubmitConstructionInput {
  readonly playerId: PlayerId;
  readonly tileIndex: number;
  readonly action: ConstructionActionKind;
  readonly buildingType?: BuildingType;
  readonly coInvestors?: readonly CoInvestorInput[];
  readonly isContractLocked?: boolean;
}

export interface ApproveCoInvestmentInput {
  readonly playerId: PlayerId;
  readonly tileIndex: number;
  readonly orderingPlayerId: PlayerId;
  readonly action: 'build' | 'upgrade';
  readonly buildingType?: BuildingType;
  readonly maxContribution: number;
}

/**
 * Records an explicit, payer-originated co-investment commitment for a specific construction project.
 * A CEO cannot draw on another player's funds in submit_construction without a matching approval.
 */
export function approveCoInvestment(
  state: GameState,
  input: ApproveCoInvestmentInput,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Co-investment approvals can only be submitted during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 co-investment approvals',
      },
      state,
    };
  }

  const investor = Object.hasOwn(state.players, input.playerId)
    ? state.players[input.playerId]
    : undefined;
  if (!investor) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  if (!Object.hasOwn(state.players, input.orderingPlayerId)) {
    return {
      ok: false,
      error: {
        code: 'UNKNOWN_ORDERING_PLAYER',
        message: `Unknown ordering player "${input.orderingPlayerId}"`,
      },
      state,
    };
  }

  if (input.playerId === input.orderingPlayerId) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COINVESTOR',
        message: 'A player cannot approve a co-investment commitment to themselves',
      },
      state,
    };
  }

  if (typeof input.tileIndex !== 'number' || !Number.isSafeInteger(input.tileIndex)) {
    return {
      ok: false,
      error: { code: 'INVALID_TILE', message: 'Tile index must be a safe integer' },
      state,
    };
  }

  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind !== 'buildable') {
    return {
      ok: false,
      error: {
        code: 'TILE_NOT_BUILDABLE',
        message: `Tile ${input.tileIndex} is not a buildable tile`,
      },
      state,
    };
  }

  if (!isTileOwned(tile) || tile.ownerCEO === null || tile.actingCEO === null) {
    return {
      ok: false,
      error: {
        code: 'TILE_UNOWNED',
        message: `Tile ${input.tileIndex} cannot receive construction commitments`,
      },
      state,
    };
  }

  if (tile.acquiredYear === null || tile.acquiredYear >= state.year) {
    return {
      ok: false,
      error: {
        code: 'TILE_ACQUIRED_THIS_YEAR',
        message: `Tile ${input.tileIndex} cannot be constructed on in the year it was acquired`,
      },
      state,
    };
  }

  if (input.action !== 'build' && input.action !== 'upgrade') {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONSTRUCTION_ACTION',
        message: 'Co-investment approval action must be "build" or "upgrade"',
      },
      state,
    };
  }

  const costInfo = getEffectiveConstructionCost(
    state,
    tile,
    input.action,
    input.buildingType,
    input.orderingPlayerId,
    config,
  );
  if (!costInfo.ok) {
    return {
      ok: false,
      error: { code: costInfo.code, message: costInfo.message },
      state,
    };
  }

  if (typeof input.maxContribution !== 'number' || !Number.isSafeInteger(input.maxContribution) || input.maxContribution <= 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COINVESTOR_AMOUNT',
        message: 'maxContribution must be a positive safe integer',
      },
      state,
    };
  }

  if (getFreeCash(investor) < input.maxContribution) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${input.maxContribution} free cash to approve commitment (available $${getFreeCash(investor)})`,
      },
      state,
    };
  }

  const invIdx = state.playerOrder.indexOf(input.playerId);
  const ordIdx = state.playerOrder.indexOf(input.orderingPlayerId);
  const pairSeq =
    state.coInvestorApprovals.filter(
      (a) =>
        a.year === state.year &&
        a.investorId === input.playerId &&
        a.orderingPlayerId === input.orderingPlayerId,
    ).length + 1;
  const approvalId = `coapprove-y${state.year}-p${invIdx}-p${ordIdx}-${pairSeq}`;
  const approval: CoInvestorApproval = {
    id: approvalId,
    year: state.year,
    tileIndex: input.tileIndex,
    action: input.action,
    buildingType: costInfo.resolvedType,
    orderingPlayerId: input.orderingPlayerId,
    investorId: input.playerId,
    maxContribution: input.maxContribution,
    consumedByOrderId: null,
  };

  let next: GameState = {
    ...state,
    coInvestorApprovals: [...state.coInvestorApprovals, approval],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_approve_coinvest',
    kind: 'co_investment_approved',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    detail: {
      approvalId,
      orderingPlayerId: input.orderingPlayerId,
      action: input.action,
      buildingType: costInfo.resolvedType,
      maxContribution: input.maxContribution,
    },
  });
  next = entry.state;

  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

export function getConstructionCost(
  tile: TileState,
  action: ConstructionActionKind,
  buildingType: BuildingType | undefined,
  config: GameConfig,
): { readonly ok: true; readonly cost: number; readonly resolvedType: BuildingType | null } | { readonly ok: false; readonly code: string; readonly message: string } {
  if (action === 'build') {
    if (tile.building !== null) {
      return {
        ok: false,
        code: 'TILE_ALREADY_BUILT',
        message: `Tile ${tile.index} already has ${tile.building.type}${tile.building.level}`,
      };
    }
    if (!buildingType || !VALID_BUILDING_TYPES.includes(buildingType)) {
      return {
        ok: false,
        code: 'INVALID_BUILDING_TYPE',
        message: 'Build action requires a valid buildingType (R, I, C, or P)',
      };
    }
    return {
      ok: true,
      cost: config.buildings[buildingType].listPrices[0]!,
      resolvedType: buildingType,
    };
  }

  if (action === 'upgrade') {
    if (tile.building === null) {
      return {
        ok: false,
        code: 'TILE_EMPTY',
        message: `Tile ${tile.index} has no building to upgrade`,
      };
    }
    if (buildingType !== undefined && buildingType !== tile.building.type) {
      return {
        ok: false,
        code: 'UPGRADE_TYPE_MISMATCH',
        message: `Cannot upgrade ${tile.building.type} as ${buildingType}`,
      };
    }
    const bCfg = config.buildings[tile.building.type];
    if (tile.building.level >= bCfg.maxLevel) {
      return {
        ok: false,
        code: 'MAX_LEVEL_REACHED',
        message: `${tile.building.type} on tile ${tile.index} is already at max level ${bCfg.maxLevel}`,
      };
    }
    const oldPrice = bCfg.listPrices[tile.building.level - 1]!;
    const newPrice = bCfg.listPrices[tile.building.level]!;
    return {
      ok: true,
      cost: newPrice - oldPrice,
      resolvedType: tile.building.type,
    };
  }

  if (action === 'demolish') {
    if (tile.building === null) {
      return {
        ok: false,
        code: 'TILE_EMPTY',
        message: `Tile ${tile.index} has no building to demolish`,
      };
    }
    return { ok: true, cost: 0, resolvedType: null };
  }

  return {
    ok: false,
    code: 'INVALID_CONSTRUCTION_ACTION',
    message: `Unsupported construction action "${String(action)}"`,
  };
}

/**
 * Computes effective construction/upgrade cash cost and unmodified list-price delta,
 * composing Construction Tycoon (-20%), Materials Price Spike (+20%), and
 * Green Construction Subsidy (-30% on P and R).
 */
export function getEffectiveConstructionCost(
  state: GameState,
  tile: TileState,
  action: ConstructionActionKind,
  buildingType: BuildingType | undefined,
  actingPlayerId: PlayerId,
  config: GameConfig,
):
  | {
      readonly ok: true;
      readonly cost: number;
      readonly listCostDelta: number;
      readonly resolvedType: BuildingType | null;
    }
  | { readonly ok: false; readonly code: string; readonly message: string } {
  const base = getConstructionCost(tile, action, buildingType, config);
  if (!base.ok) return base;
  const actingPlayer = getOwnValue(state.players, actingPlayerId);
  const adjusted = applyConstructionCostModifiers(
    base.cost,
    base.resolvedType,
    actingPlayer,
    state,
    config,
  );
  return {
    ok: true,
    cost: adjusted.actualCost,
    listCostDelta: adjusted.listCostDelta,
    resolvedType: base.resolvedType,
  };
}

export function submitConstructionOrder(
  state: GameState,
  input: SubmitConstructionInput,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Construction orders can only be submitted during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 construction orders',
      },
      state,
    };
  }

  const player = Object.hasOwn(state.players, input.playerId)
    ? state.players[input.playerId]
    : undefined;
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  if (player.apRemaining < 1) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_AP',
        message: `Player "${input.playerId}" has 0 AP remaining`,
      },
      state,
    };
  }

  if (typeof input.tileIndex !== 'number' || !Number.isSafeInteger(input.tileIndex)) {
    return {
      ok: false,
      error: {
        code: 'TILE_NOT_BUILDABLE',
        message: `Tile index must be a safe integer`,
      },
      state,
    };
  }

  if (
    input.action !== 'build' &&
    input.action !== 'upgrade' &&
    input.action !== 'demolish'
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONSTRUCTION_ACTION',
        message: `Unsupported construction action "${String(input.action)}"`,
      },
      state,
    };
  }

  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind !== 'buildable') {
    return {
      ok: false,
      error: {
        code: 'TILE_NOT_BUILDABLE',
        message: `Tile ${input.tileIndex} is not a buildable tile`,
      },
      state,
    };
  }

  if (!isTileOwned(tile)) {
    return {
      ok: false,
      error: {
        code: 'TILE_UNOWNED',
        message: `Tile ${input.tileIndex} has no owner`,
      },
      state,
    };
  }

  if (tile.ownerCEO === null || tile.actingCEO === null) {
    return {
      ok: false,
      error: {
        code: 'BANK_OWNED_NO_CONSTRUCTION',
        message: `Tile ${input.tileIndex} is 100% Bank-owned and cannot be built or upgraded`,
      },
      state,
    };
  }

  // GDD 3.1: Land just won at settlement can only be built starting the next year.
  if (tile.acquiredYear === null || tile.acquiredYear >= state.year) {
    return {
      ok: false,
      error: {
        code: 'TILE_ACQUIRED_THIS_YEAR',
        message: `Tile ${input.tileIndex} was acquired in year ${String(tile.acquiredYear)} and cannot be constructed on until the next year`,
      },
      state,
    };
  }

  if (tile.actingCEO !== input.playerId) {
    return {
      ok: false,
      error: {
        code: 'NOT_ACTING_CEO',
        message: `Player "${input.playerId}" is not actingCEO (${tile.actingCEO}) of tile ${input.tileIndex}`,
      },
      state,
    };
  }

  const isHiredCeo =
    tile.ceoDelegation !== null &&
    tile.actingCEO === tile.ceoDelegation.hiredCeo &&
    tile.actingCEO !== tile.ownerCEO;

  if (isHiredCeo && input.action === 'demolish') {
    return {
      ok: false,
      error: {
        code: 'HIRED_CEO_CANNOT_DEMOLISH',
        message: 'Hired actingCEO is not allowed to demolish buildings',
      },
      state,
    };
  }

  // GDD 3.2: Max one of build/upgrade/demolish per tile per year.
  const hasPendingForTile = state.constructionOrders.some(
    (o) => o.year === state.year && o.tileIndex === input.tileIndex && o.status === 'pending',
  );
  if (hasPendingForTile || tile.constructionActionYear === state.year) {
    return {
      ok: false,
      error: {
        code: 'TILE_ACTION_ALREADY_USED',
        message: `Tile ${input.tileIndex} already has a construction action scheduled or completed in year ${state.year}`,
      },
      state,
    };
  }

  const costInfo = getEffectiveConstructionCost(
    state,
    tile,
    input.action,
    input.buildingType,
    input.playerId,
    config,
  );
  if (!costInfo.ok) {
    return {
      ok: false,
      error: { code: costInfo.code, message: costInfo.message },
      state,
    };
  }

  const totalCost = costInfo.cost;
  const listCostDelta = costInfo.listCostDelta;

  if (
    isHiredCeo &&
    tile.ceoDelegation?.spendLimit !== null &&
    tile.ceoDelegation?.spendLimit !== undefined &&
    totalCost > tile.ceoDelegation.spendLimit
  ) {
    return {
      ok: false,
      error: {
        code: 'HIRED_CEO_LIMIT_EXCEEDED',
        message: `Construction cost $${totalCost} exceeds hired CEO spend limit $${tile.ceoDelegation.spendLimit}`,
      },
      state,
    };
  }

  const rawCoInvestors = input.coInvestors ?? [];
  if (input.action === 'demolish' && rawCoInvestors.length > 0) {
    return {
      ok: false,
      error: {
        code: 'DEMOLISH_NO_COINVESTORS',
        message: 'Demolish action cannot include co-investors',
      },
      state,
    };
  }

  const seenCoInvestors = new Set<PlayerId>();
  const matchedApprovalIds = new Set<string>();
  const matchedContractIdsForCoInvest = new Set<string>();
  let totalCoInvestorCommit = 0;

  for (const ci of rawCoInvestors) {
    if (ci.playerId === input.playerId) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COINVESTOR',
          message: 'Ordering player cannot also be listed as a co-investor',
        },
        state,
      };
    }
    if (seenCoInvestors.has(ci.playerId)) {
      return {
        ok: false,
        error: {
          code: 'DUPLICATE_COINVESTOR',
          message: `Duplicate co-investor "${ci.playerId}"`,
        },
        state,
      };
    }
    seenCoInvestors.add(ci.playerId);
    const coPlayer = Object.hasOwn(state.players, ci.playerId)
      ? state.players[ci.playerId]
      : undefined;
    if (!coPlayer) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_COINVESTOR',
          message: `Unknown co-investor "${ci.playerId}"`,
        },
        state,
      };
    }
    if (
      typeof ci.maxContribution !== 'number' ||
      !Number.isSafeInteger(ci.maxContribution) ||
      ci.maxContribution <= 0
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COINVESTOR_AMOUNT',
          message: `Co-investor "${ci.playerId}" maxContribution must be a positive safe integer`,
        },
        state,
      };
    }

    // Require an explicit payer-approved co-investment commitment or matching build contract
    // tied to this exact year, tile, action, building type, ordering player, investor, and amount.
    const matchingApproval = state.coInvestorApprovals.find(
      (a) =>
        a.consumedByOrderId === null &&
        !matchedApprovalIds.has(a.id) &&
        a.year === state.year &&
        a.tileIndex === input.tileIndex &&
        a.action === input.action &&
        a.buildingType === costInfo.resolvedType &&
        a.orderingPlayerId === input.playerId &&
        a.investorId === ci.playerId &&
        a.maxContribution >= ci.maxContribution,
    );

    const matchingContract =
      matchingApproval === undefined && input.isContractLocked === true
        ? state.buildContractAuthorizations.find(
            (c) =>
              c.consumedByOrderId === null &&
              c.year === state.year &&
              c.tileIndex === input.tileIndex &&
              c.action === input.action &&
              c.buildingType === costInfo.resolvedType &&
              c.builderPlayerId === input.playerId &&
              c.funderPlayerId === ci.playerId &&
              c.escrowAmount >= ci.maxContribution,
          )
        : undefined;

    if (matchingApproval === undefined && matchingContract === undefined) {
      return {
        ok: false,
        error: {
          code: 'UNAPPROVED_COINVESTOR',
          message: `Co-investor "${ci.playerId}" has not approved a $${ci.maxContribution} commitment for ${input.action} on tile ${input.tileIndex} in year ${state.year}`,
        },
        state,
      };
    }

    if (matchingApproval !== undefined) {
      matchedApprovalIds.add(matchingApproval.id);
    } else if (matchingContract !== undefined) {
      matchedContractIdsForCoInvest.add(matchingContract.id);
    }

    if (getFreeCash(coPlayer) < ci.maxContribution) {
      return {
        ok: false,
        error: {
          code: 'COINVESTOR_INSUFFICIENT_FREE_CASH',
          message: `Co-investor "${ci.playerId}" cannot cover the $${ci.maxContribution} free-cash commitment`,
        },
        state,
      };
    }
    totalCoInvestorCommit += ci.maxContribution;
  }

  if (totalCoInvestorCommit > totalCost) {
    return {
      ok: false,
      error: {
        code: 'COINVEST_EXCEEDS_COST',
        message: `Total co-investor commitment $${totalCoInvestorCommit} exceeds construction cost $${totalCost}`,
      },
      state,
    };
  }

  const orderingPlayerLocked = totalCost - totalCoInvestorCommit;
  if (orderingPlayerLocked > 0 && getFreeCash(player) < orderingPlayerLocked) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${orderingPlayerLocked} free cash to guarantee construction cost $${totalCost} (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  // Contract lock requires a verified BuildContractAuthorization tied to this exact project and escrow.
  let matchedContractAuth: BuildContractAuthorization | null = null;
  if (input.isContractLocked === true) {
    if (input.action !== 'build' && input.action !== 'upgrade') {
      return {
        ok: false,
        error: {
          code: 'UNAPPROVED_CONTRACT_LOCK',
          message: 'Contract lock is only valid for build or upgrade orders backed by a contract authorization',
        },
        state,
      };
    }
    const found = state.buildContractAuthorizations.find((c) => {
      if (
        c.consumedByOrderId !== null ||
        c.year !== state.year ||
        c.tileIndex !== input.tileIndex ||
        c.action !== input.action ||
        c.buildingType !== costInfo.resolvedType ||
        c.builderPlayerId !== input.playerId
      ) {
        return false;
      }
      if (c.funderPlayerId === input.playerId) {
        return orderingPlayerLocked >= c.escrowAmount;
      }
      const backing = rawCoInvestors.find((ci) => ci.playerId === c.funderPlayerId);
      return backing !== undefined && backing.maxContribution >= c.escrowAmount;
    });

    if (!found) {
      return {
        ok: false,
        error: {
          code: 'UNAPPROVED_CONTRACT_LOCK',
          message: `No matching escrow-backed build contract authorizes locking control on tile ${input.tileIndex} in year ${state.year}`,
        },
        state,
      };
    }
    matchedContractAuth = found;
  }

  // Commit order cleanly: deduct 1 AP, lock escrow holds, record order.
  // Contract-locked orders derive their orderId and pair-local seq strictly from the bilateral
  // contract authorization so unrelated private ordinary orders by the builder never leak into
  // the counterparty's visible order/hold identifiers (W6-R6b / AC16).
  const pIdx = state.playerOrder.indexOf(input.playerId);
  let seq: number;
  let orderId: string;
  if (matchedContractAuth !== null) {
    seq =
      state.constructionOrders.filter(
        (o) =>
          o.year === state.year &&
          o.isContractLocked &&
          o.playerId === input.playerId &&
          (matchedContractAuth.funderPlayerId === input.playerId
            ? o.coInvestors.length === 0
            : o.coInvestors.some((c) => c.playerId === matchedContractAuth.funderPlayerId)),
      ).length + 1;
    orderId = `const-${matchedContractAuth.id}`;
  } else {
    seq =
      state.constructionOrders.filter(
        (o) => o.year === state.year && !o.isContractLocked && o.playerId === input.playerId,
      ).length + 1;
    orderId = `const-y${state.year}-p${pIdx}-${seq}`;
  }
  const entries: LedgerEntry[] = [];

  let next = updatePlayer(state, input.playerId, (p) => ({
    ...p,
    apRemaining: p.apRemaining - 1,
  }));

  const apEntry = appendLedger(next, {
    step: 'phase2_submit_construction',
    kind: 'ap_spent',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    apDelta: -1,
    detail: { orderId, action: input.action },
  });
  next = apEntry.state;
  entries.push(apEntry.entry);

  let orderingPlayerHoldId: string | null = null;
  if (orderingPlayerLocked > 0) {
    const locked = lockEscrow(next, {
      playerId: input.playerId,
      amount: orderingPlayerLocked,
      purpose: 'construction_order',
      orderId,
      step: 'phase2_submit_construction',
    });
    next = locked.state;
    orderingPlayerHoldId = locked.holdId;
    entries.push(locked.entry);
  }

  const coInvestorCommitments: CoInvestorCommitment[] = [];
  for (const ci of rawCoInvestors) {
    const locked = lockEscrow(next, {
      playerId: ci.playerId,
      amount: ci.maxContribution,
      purpose: 'construction_coinvest',
      orderId,
      step: 'phase2_submit_construction',
    });
    next = locked.state;
    entries.push(locked.entry);
    coInvestorCommitments.push({
      playerId: ci.playerId,
      maxContribution: ci.maxContribution,
      holdId: locked.holdId,
    });
  }

  const isContractLocked = matchedContractAuth !== null;
  if (isContractLocked) {
    next = updateTile(next, input.tileIndex, (t) => ({
      ...t,
      buildContractLockedUntilStep2: true,
    }));
  }

  const consumedContractIds = new Set<string>(matchedContractIdsForCoInvest);
  if (matchedContractAuth !== null) {
    consumedContractIds.add(matchedContractAuth.id);
  }

  if (matchedApprovalIds.size > 0) {
    next = {
      ...next,
      coInvestorApprovals: next.coInvestorApprovals.map((a) =>
        matchedApprovalIds.has(a.id) ? { ...a, consumedByOrderId: orderId } : a,
      ),
    };
  }
  if (consumedContractIds.size > 0) {
    next = {
      ...next,
      buildContractAuthorizations: next.buildContractAuthorizations.map((c) =>
        consumedContractIds.has(c.id) ? { ...c, consumedByOrderId: orderId } : c,
      ),
    };
  }

  const demolishVotes: Record<PlayerId, boolean> = {};
  if (input.action === 'demolish' && getPlayerShares(tile, input.playerId) > 0) {
    demolishVotes[input.playerId] = true;
  }

  const order: ConstructionOrder = {
    id: orderId,
    seq,
    year: state.year,
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    action: input.action,
    buildingType: costInfo.resolvedType,
    totalCost,
    ...(listCostDelta !== totalCost ? { listCostDelta } : {}),
    orderingPlayerLocked,
    orderingPlayerHoldId,
    coInvestors: coInvestorCommitments,
    demolishVotes,
    isContractLocked,
    status: 'pending',
  };

  next = {
    ...next,
    constructionOrders: [...next.constructionOrders, order],
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === input.playerId,
  };

  const submitEntry = appendLedger(next, {
    step: 'phase2_submit_construction',
    kind: 'construction_order_submitted',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    detail: {
      orderId,
      action: input.action,
      buildingType: costInfo.resolvedType,
      totalCost,
      orderingPlayerLocked,
      coInvestors: coInvestorCommitments.map((c) => ({
        playerId: c.playerId,
        maxContribution: c.maxContribution,
      })),
      isContractLocked,
    },
  });
  next = submitEntry.state;
  entries.push(submitEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function recordDemolishVote(
  state: GameState,
  playerId: PlayerId,
  tileIndex: number,
  approve: boolean,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Demolish votes can only be cast during Phase 2',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 demolish votes',
      },
      state,
    };
  }
  if (typeof tileIndex !== 'number' || !Number.isSafeInteger(tileIndex)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TILE',
        message: 'Tile index must be a safe integer',
      },
      state,
    };
  }
  if (typeof approve !== 'boolean') {
    return {
      ok: false,
      error: {
        code: 'INVALID_VOTE',
        message: 'Demolish vote approve flag must be a boolean',
      },
      state,
    };
  }
  const tile = state.tiles[tileIndex];
  const voterShares =
    tile && Object.hasOwn(tile.shares, playerId) ? (tile.shares[playerId] ?? 0) : 0;
  if (!tile || voterShares <= 0) {
    return {
      ok: false,
      error: {
        code: 'NOT_A_SHAREHOLDER',
        message: `Player "${playerId}" holds no shares on tile ${tileIndex}`,
      },
      state,
    };
  }
  const targetOrder = state.constructionOrders.find(
    (o) =>
      o.year === state.year &&
      o.tileIndex === tileIndex &&
      o.action === 'demolish' &&
      o.status === 'pending',
  );
  if (!targetOrder) {
    return {
      ok: false,
      error: {
        code: 'NO_PENDING_DEMOLISH',
        message: `Tile ${tileIndex} has no pending demolish order`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    constructionOrders: state.constructionOrders.map((o) =>
      o.id === targetOrder.id
        ? { ...o, demolishVotes: { ...o.demolishVotes, [playerId]: approve } }
        : o,
    ),
  };

  const entry = appendLedger(next, {
    step: 'phase2_demolish_vote',
    kind: 'demolish_vote_recorded',
    playerId,
    tileIndex,
    detail: { orderId: targetOrder.id, approve, votingShares: getPlayerShares(tile, playerId) },
  });
  next = entry.state;

  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

/**
 * Cancels pending ordinary construction and covert internal security orders submitted by
 * a displaced actingCEO on `tileIndex`, refunding AP and releasing escrow immediately.
 */
function cancelDisplacedPendingOrders(
  state: GameState,
  tileIndex: number,
  previousActingCeo: PlayerId,
  step: string,
  options?: { readonly excludeConstructionOrderId?: string },
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  let next = state;
  const entries: LedgerEntry[] = [];

  const updatedOrders: ConstructionOrder[] = [];
  for (const order of next.constructionOrders) {
    if (
      order.id !== options?.excludeConstructionOrderId &&
      order.year === next.year &&
      order.tileIndex === tileIndex &&
      order.status === 'pending' &&
      order.playerId === previousActingCeo &&
      !order.isContractLocked
    ) {
      next = updatePlayer(next, order.playerId, (p) => ({
        ...p,
        apRemaining: p.apRemaining + 1,
      }));
      const apRefund = appendLedger(next, {
        step,
        kind: 'ap_refunded',
        playerId: order.playerId,
        tileIndex,
        apDelta: 1,
        detail: { orderId: order.id, reason: 'acting_ceo_changed' },
      });
      next = apRefund.state;
      entries.push(apRefund.entry);

      if (order.orderingPlayerHoldId !== null) {
        const rel = releaseEscrow(next, order.orderingPlayerHoldId, step, 'acting_ceo_changed');
        next = rel.state;
        entries.push(rel.entry);
      }
      for (const ci of order.coInvestors) {
        const rel = releaseEscrow(next, ci.holdId, step, 'acting_ceo_changed');
        next = rel.state;
        entries.push(rel.entry);
      }

      const cancelEntry = appendLedger(next, {
        step,
        kind: 'construction_order_cancelled',
        playerId: order.playerId,
        tileIndex,
        detail: { orderId: order.id, reason: 'acting_ceo_changed' },
      });
      next = cancelEntry.state;
      entries.push(cancelEntry.entry);

      updatedOrders.push({ ...order, status: 'cancelled_ceo_change' });
    } else {
      updatedOrders.push(order);
    }
  }
  next = { ...next, constructionOrders: updatedOrders };

  // GDD Section 3.2 & W4-R9: Immediately cancel the displaced actingCEO's pending ordinary
  // internal security order(s) for this tile and return AP and escrow.
  const updatedCovertOrders = [];
  for (const cOrder of next.covertOrders) {
    if (
      cOrder.year === next.year &&
      cOrder.status === 'pending' &&
      cOrder.playerId === previousActingCeo &&
      cOrder.action.kind === 'security' &&
      cOrder.action.tileIndex === tileIndex
    ) {
      if (cOrder.holdId !== null) {
        const rel = releaseEscrow(next, cOrder.holdId, step, 'acting_ceo_changed');
        next = rel.state;
        entries.push(rel.entry);
      }
      next = updatePlayer(next, cOrder.playerId, (p) => ({
        ...p,
        apRemaining: p.apRemaining + 1,
      }));
      const apRef = appendLedger(next, {
        step,
        kind: 'ap_refunded',
        playerId: cOrder.playerId,
        tileIndex,
        apDelta: 1,
        detail: { orderId: cOrder.id, reason: 'acting_ceo_changed' },
      });
      next = apRef.state;
      entries.push(apRef.entry);

      const cancelSec = appendLedger(next, {
        step,
        kind: 'covert_order_cancelled',
        playerId: cOrder.playerId,
        tileIndex,
        detail: { orderId: cOrder.id, kind: 'security', reason: 'acting_ceo_changed' },
      });
      next = cancelSec.state;
      entries.push(cancelSec.entry);

      updatedCovertOrders.push({ ...cOrder, status: 'cancelled_ceo_change' as const });
    } else {
      updatedCovertOrders.push(cOrder);
    }
  }
  next = { ...next, covertOrders: updatedCovertOrders };

  return { state: next, entries };
}

/**
 * Project-owner-approved Wave 08 Option A rule clarification:
 * Whenever `ownerCEO` actually changes on a tile with an active CEO delegation, and the
 * active config uses `auto_terminate`, terminate the active delegation, record a sanitized
 * ledger entry (omitting private bilateral pay terms), and return `nextOwnerCEO` as the
 * restored `actingCEO` candidate (subject to `buildContractLockedUntilStep2` locks).
 * When `ownerCEO` is unchanged, the active delegation is preserved untouched.
 * When `nextOwnerCEO === null` (100% Bank-owned), clear any delegation even under legacy
 * `preserve` mode so no Bank-owned tile retains an active hired CEO.
 */
export function resolveOwnerCeoDelegationTransition(
  state: GameState,
  tileIndex: number,
  previousOwnerCEO: PlayerId | null,
  nextOwnerCEO: PlayerId | null,
  step: string,
  cause: OwnerCeoChangeCause,
  config: GameConfig,
): {
  readonly state: GameState;
  readonly entries: readonly LedgerEntry[];
  readonly targetActingCeo: PlayerId | null;
  readonly delegationAutoTerminated: boolean;
} {
  const tile = state.tiles[tileIndex];
  if (!tile) {
    throw new RangeError(`Invalid tileIndex: ${tileIndex}`);
  }
  const activeDel = tile.ceoDelegation;
  if (activeDel === null) {
    return {
      state,
      entries: [],
      targetActingCeo: nextOwnerCEO,
      delegationAutoTerminated: false,
    };
  }

  const ownerChanged = nextOwnerCEO !== previousOwnerCEO;
  const optionAEnabled = shouldAutoTerminateCeoDelegation(config);

  if (!ownerChanged) {
    return {
      state,
      entries: [],
      targetActingCeo: activeDel.hiredCeo,
      delegationAutoTerminated: false,
    };
  }

  if (!optionAEnabled) {
    if (nextOwnerCEO === null) {
      // Legacy 1.0.0–1.2.0 compatibility: clear delegation silently on 100% Bank takeover.
      const cleared = updateTile(state, tileIndex, (t) => ({
        ...t,
        ceoDelegation: null,
      }));
      return {
        state: cleared,
        entries: [],
        targetActingCeo: null,
        delegationAutoTerminated: false,
      };
    }
    return {
      state,
      entries: [],
      targetActingCeo: activeDel.hiredCeo,
      delegationAutoTerminated: false,
    };
  }

  const prevHiredCeo = activeDel.hiredCeo;
  const lockPreserved = tile.buildContractLockedUntilStep2;
  const restoredActingCeo = lockPreserved ? tile.actingCEO : nextOwnerCEO;

  let next = updateTile(state, tileIndex, (t) => ({
    ...t,
    ceoDelegation: null,
  }));

  const termEntry = appendLedger(next, {
    step,
    kind: 'ceo_delegation_terminated',
    playerId: nextOwnerCEO,
    tileIndex,
    detail: {
      reason: 'owner_ceo_changed',
      cause,
      previousOwnerCEO,
      nextOwnerCEO,
      previousHiredCeo: prevHiredCeo,
      restoredOwnerCeo: nextOwnerCEO,
      restoredActingCeo,
      buildContractLockPreserved: lockPreserved,
    },
  });
  next = termEntry.state;

  return {
    state: next,
    entries: [termEntry.entry],
    targetActingCeo: nextOwnerCEO,
    delegationAutoTerminated: true,
  };
}

/**
 * Per GDD Section 3.2:
 * A change of actingCEO cancels the prior manager's ordinary builds, upgrades and security orders.
 * Refund AP and escrow. An escrow-backed contract locks control through step 2 even if ownerCEO changes.
 */
export function applyActingCeoChange(
  state: GameState,
  tileIndex: number,
  newActingCeo: PlayerId | null,
  step: string,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (typeof tileIndex !== 'number' || !Number.isSafeInteger(tileIndex)) {
    throw new RangeError(`Invalid tileIndex: ${String(tileIndex)}`);
  }
  const tile = state.tiles[tileIndex];
  if (!tile) {
    throw new RangeError(`Invalid tileIndex: ${tileIndex}`);
  }
  if (tile.buildContractLockedUntilStep2) {
    return { state, entries: [] };
  }
  if (tile.actingCEO === newActingCeo) {
    return { state, entries: [] };
  }

  const previousActingCeo = tile.actingCEO;
  let next = updateTile(state, tileIndex, (t) => ({
    ...t,
    actingCEO: newActingCeo,
  }));
  const entries: LedgerEntry[] = [];

  const ceoEntry = appendLedger(next, {
    step,
    kind: 'ceo_changed',
    playerId: newActingCeo,
    tileIndex,
    detail: {
      field: 'actingCEO',
      previous: previousActingCeo,
      next: newActingCeo,
    },
  });
  next = ceoEntry.state;
  entries.push(ceoEntry.entry);

  if (previousActingCeo !== null) {
    const cancelled = cancelDisplacedPendingOrders(next, tileIndex, previousActingCeo, step);
    next = cancelled.state;
    entries.push(...cancelled.entries);
  }

  return { state: next, entries };
}

interface PassiveInvite {
  readonly orderId: string;
  readonly tileIndex: number;
  readonly playerId: PlayerId;
  readonly shares: number;
  readonly totalShares: number;
  readonly invitedAmount: number;
}

/**
 * Step 2 of Settlement per GDD Section 3.2:
 * - Evaluate demolish approval (> 50% total shares; refund AP if insufficient).
 * - Snapshot pre-Step-2 tiles (with post-Step-1 attractions) for Book before construction.
 * - Freeze passive shareholder autoFundLimit allocations across all build/upgrade orders
 *   ordered by higher ownership % first, then lower tile index; never reuse locked cash.
 * - Settle shortfalls from ordering player and explicit co-investors' locked commitments,
 *   releasing any unused escrow holds back to freeCash.
 * - Mint round(S * 0.70 * C / max(BookBefore, 100)) shares distributed via Hamilton
 *   by actual contribution (tie-break: tieOrder). Never reset totalShares to 10,000.
 * - Update buildings, recompute ownerCEO/actingCEO, and refresh tile attractions.
 */
export function resolveConstruction(
  state: GameState,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase3_after_auction') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Construction resolution requires phase3_after_auction in Year 1+',
      },
      state,
    };
  }

  let next = state;
  const entries: LedgerEntry[] = [];
  const preStep2Tiles = recomputeAllAttractions(state.tiles, config);
  next = { ...next, tiles: preStep2Tiles };

  const orderMap = new Map<string, ConstructionOrder>(
    state.constructionOrders.map((o) => [o.id, o]),
  );

  const pendingOrders = state.constructionOrders
    .filter((o) => o.year === state.year && o.status === 'pending')
    .sort((a, b) => a.tileIndex - b.tileIndex);

  const approvedDemolishes: ConstructionOrder[] = [];
  const fundingOrders: ConstructionOrder[] = [];

  // Substep A: Validate demolish votes and verify no tile acquired this year slipped through.
  for (const order of pendingOrders) {
    const tile = preStep2Tiles[order.tileIndex]!;
    if (tile.acquiredYear === null || tile.acquiredYear >= state.year) {
      return {
        ok: false,
        error: {
          code: 'TILE_ACQUIRED_THIS_YEAR',
          message: `Tile ${order.tileIndex} was acquired in year ${state.year} and cannot be built on`,
        },
        state,
      };
    }

    if (order.action === 'demolish') {
      let yesShares = 0;
      for (const [pid, approved] of Object.entries(order.demolishVotes)) {
        if (approved) {
          yesShares += getPlayerShares(tile, pid);
        }
      }
      const num = BigInt(config.construction.demolishApprovalThresholdNumerator);
      const den = BigInt(config.construction.demolishApprovalThresholdDenominator);
      // Strictly greater than 50% of totalShares (including Bank shares).
      const passed = BigInt(yesShares) * den > BigInt(tile.totalShares) * num;
      if (!passed) {
        next = updatePlayer(next, order.playerId, (p) => ({
          ...p,
          apRemaining: p.apRemaining + 1,
        }));
        const apRefund = appendLedger(next, {
          step: 'step2_construction',
          kind: 'ap_refunded',
          playerId: order.playerId,
          tileIndex: order.tileIndex,
          apDelta: 1,
          detail: {
            orderId: order.id,
            reason: 'insufficient_demolish_votes',
            yesShares,
            totalShares: tile.totalShares,
          },
        });
        next = apRefund.state;
        entries.push(apRefund.entry);

        const cancelEntry = appendLedger(next, {
          step: 'step2_construction',
          kind: 'construction_order_cancelled',
          playerId: order.playerId,
          tileIndex: order.tileIndex,
          detail: {
            orderId: order.id,
            reason: 'insufficient_demolish_votes',
            yesShares,
            totalShares: tile.totalShares,
          },
        });
        next = cancelEntry.state;
        entries.push(cancelEntry.entry);

        orderMap.set(order.id, { ...order, status: 'cancelled_insufficient_votes' });
      } else {
        approvedDemolishes.push(order);
      }
    } else if (order.action === 'build' || order.action === 'upgrade') {
      fundingOrders.push(order);
    } else {
      return {
        ok: false,
        error: {
          code: 'INVALID_CONSTRUCTION_ACTION',
          message: `Unsupported construction action "${String(order.action)}" on order ${order.id}`,
        },
        state,
      };
    }
  }

  // Substep B: Compute Hamilton invitations and freeze passive autoFundLimit commitments
  // across ALL build/upgrade orders BEFORE deducting cash or releasing construction escrows.
  const invitedByOrder = new Map<string, Readonly<Record<PlayerId, number>>>();
  const passiveInvitesByPlayer = new Map<PlayerId, PassiveInvite[]>();

  for (const order of fundingOrders) {
    const tile = preStep2Tiles[order.tileIndex]!;
    const { playerInvites } = computeInvitedContributions(tile, order.totalCost, state.tieOrder);
    invitedByOrder.set(order.id, playerInvites);

    const backers = new Set<PlayerId>([
      order.playerId,
      ...order.coInvestors.map((c) => c.playerId),
    ]);

    for (const [playerId, invitedAmount] of Object.entries(playerInvites)) {
      if (invitedAmount <= 0 || backers.has(playerId)) continue;
      const list = passiveInvitesByPlayer.get(playerId) ?? [];
      list.push({
        orderId: order.id,
        tileIndex: order.tileIndex,
        playerId,
        shares: getPlayerShares(tile, playerId),
        totalShares: tile.totalShares,
        invitedAmount,
      });
      passiveInvitesByPlayer.set(playerId, list);
    }
  }

  // passiveCommitted[orderId][playerId] = amount auto-funded
  const passiveCommitted = new Map<string, Record<PlayerId, number>>();
  for (const order of fundingOrders) {
    passiveCommitted.set(order.id, {});
  }

  for (const [playerId, invites] of passiveInvitesByPlayer.entries()) {
    const player = next.players[playerId]!;
    // Per GDD 3.2: higher ownership % first (exact cross-multiplication), then lower tile index.
    const sortedInvites = [...invites].sort((a, b) => {
      const lhs = BigInt(a.shares) * BigInt(b.totalShares);
      const rhs = BigInt(b.shares) * BigInt(a.totalShares);
      if (rhs > lhs) return 1;
      if (rhs < lhs) return -1;
      return a.tileIndex - b.tileIndex;
    });

    let remainingLimit = player.autoFundLimit;
    let remainingFreeCash = Math.max(0, getFreeCash(player));

    for (const inv of sortedInvites) {
      if (
        inv.invitedAmount > 0 &&
        inv.invitedAmount <= remainingLimit &&
        inv.invitedAmount <= remainingFreeCash
      ) {
        passiveCommitted.get(inv.orderId)![playerId] = inv.invitedAmount;
        remainingLimit -= inv.invitedAmount;
        remainingFreeCash -= inv.invitedAmount;
      }
    }
  }

  // Substep C1: Execute approved demolishes.
  for (const order of approvedDemolishes) {
    const oldBuilding = next.tiles[order.tileIndex]!.building;
    next = updateTile(next, order.tileIndex, (t) => ({
      ...t,
      building: null,
      constructionActionYear: next.year,
      buildContractLockedUntilStep2: false,
    }));

    const changeEntry = appendLedger(next, {
      step: 'step2_construction',
      kind: 'building_changed',
      playerId: order.playerId,
      tileIndex: order.tileIndex,
      detail: {
        orderId: order.id,
        action: 'demolish',
        previousBuilding: oldBuilding,
        newBuilding: null,
      },
    });
    next = changeEntry.state;
    entries.push(changeEntry.entry);
    orderMap.set(order.id, { ...order, status: 'executed' });
  }

  // Substep C2: Execute build & upgrade orders.
  for (const order of fundingOrders) {
    const preTile = preStep2Tiles[order.tileIndex]!;
    const playerInvites = invitedByOrder.get(order.id)!;
    const passives = passiveCommitted.get(order.id)!;

    // Build list of committed backers (ordering player + explicit co-investors).
    interface BackerSlot {
      readonly playerId: PlayerId;
      readonly lockedAmount: number;
      readonly holdId: string | null;
      readonly ownInvite: number;
      readonly basePay: number;
      readonly remainingCommit: number;
    }

    const backerSlots: BackerSlot[] = [];
    const orderingOwnInvite = getOwnValue(playerInvites, order.playerId) ?? 0;
    const orderingBasePay = Math.min(orderingOwnInvite, order.orderingPlayerLocked);
    backerSlots.push({
      playerId: order.playerId,
      lockedAmount: order.orderingPlayerLocked,
      holdId: order.orderingPlayerHoldId,
      ownInvite: orderingOwnInvite,
      basePay: orderingBasePay,
      remainingCommit: order.orderingPlayerLocked - orderingBasePay,
    });

    for (const ci of order.coInvestors) {
      const ciOwnInvite = getOwnValue(playerInvites, ci.playerId) ?? 0;
      const ciBasePay = Math.min(ciOwnInvite, ci.maxContribution);
      backerSlots.push({
        playerId: ci.playerId,
        lockedAmount: ci.maxContribution,
        holdId: ci.holdId,
        ownInvite: ciOwnInvite,
        basePay: ciBasePay,
        remainingCommit: ci.maxContribution - ciBasePay,
      });
    }

    const passiveTotal = Object.values(passives).reduce((acc, v) => acc + v, 0);
    const baseBackerTotal = backerSlots.reduce((acc, b) => acc + b.basePay, 0);
    const shortfall = order.totalCost - passiveTotal - baseBackerTotal;

    if (shortfall < 0) {
      throw new Error(`Internal invariant error: negative shortfall ${shortfall} on order ${order.id}`);
    }

    const shortfallAlloc =
      shortfall > 0
        ? allocateHamilton(
            shortfall,
            backerSlots
              .filter((b) => b.remainingCommit > 0)
              .map((b) => ({
                key: b.playerId,
                weight: b.remainingCommit,
                priorityRank: next.tieOrder.indexOf(b.playerId),
              })),
          )
        : new Map<PlayerId, number>();

    const actualContributions: Record<PlayerId, number> = {};

    // Deduct passive auto-funded contributions.
    for (const [pid, amount] of Object.entries(passives)) {
      if (amount <= 0) continue;
      actualContributions[pid] = amount;
      next = updatePlayer(next, pid, (p) => ({
        ...p,
        cash: p.cash - amount,
      }));
      const contribEntry = appendLedger(next, {
        step: 'step2_construction',
        kind: 'construction_contribution',
        playerId: pid,
        tileIndex: order.tileIndex,
        cashDelta: -amount,
        detail: {
          orderId: order.id,
          role: 'passive_autofund',
          invitedAmount: getOwnValue(playerInvites, pid) ?? 0,
          paidAmount: amount,
        },
      });
      next = contribEntry.state;
      entries.push(contribEntry.entry);
    }

    // Release backer escrow holds and deduct actual backer payments.
    for (const slot of backerSlots) {
      const shortfallPart = shortfallAlloc.get(slot.playerId) ?? 0;
      const actualPay = slot.basePay + shortfallPart;
      if (actualPay > slot.lockedAmount) {
        throw new Error(
          `Internal invariant error: backer ${slot.playerId} pay ${actualPay} > locked ${slot.lockedAmount}`,
        );
      }

      if (slot.holdId !== null) {
        const rel = releaseEscrow(next, slot.holdId, 'step2_construction', 'construction_settled');
        next = rel.state;
        entries.push(rel.entry);
      }

      if (actualPay > 0) {
        actualContributions[slot.playerId] = actualPay;
        next = updatePlayer(next, slot.playerId, (p) => ({
          ...p,
          cash: p.cash - actualPay,
        }));
      }

      const contribEntry = appendLedger(next, {
        step: 'step2_construction',
        kind: 'construction_contribution',
        playerId: slot.playerId,
        tileIndex: order.tileIndex,
        cashDelta: actualPay === 0 ? 0 : -actualPay,
        detail: {
          orderId: order.id,
          role: slot.playerId === order.playerId ? 'ordering_player' : 'co_investor',
          invitedAmount: slot.ownInvite,
          shortfallCovered: shortfallPart,
          lockedAmount: slot.lockedAmount,
          paidAmount: actualPay,
          unusedEscrowReturned: slot.lockedAmount - actualPay,
        },
      });
      next = contribEntry.state;
      entries.push(contribEntry.entry);
    }

    const totalCollected = Object.values(actualContributions).reduce((acc, v) => acc + v, 0);
    if (totalCollected !== order.totalCost) {
      throw new Error(
        `Internal invariant error: collected $${totalCollected} != cost $${order.totalCost} on order ${order.id}`,
      );
    }

    // Compute Book before build from pre-Step-2 snapshot, mint & distribute new shares via Hamilton.
    // Per GDD Section 3.2 Proposal & Section 12, use listCostDelta (construction-related Book increase)
    // when discounts or surcharges apply (identical to order.totalCost when no discount/event is active).
    const bookBefore = computeTileBookValue(preTile, config);
    const totalSharesBefore = preTile.totalShares;
    const shareIssuanceBasisCost = order.listCostDelta ?? order.totalCost;
    const newShares = computeNewSharesToIssue(
      totalSharesBefore,
      shareIssuanceBasisCost,
      bookBefore,
      config,
    );
    const mintedMap = distributeMintedShares(newShares, actualContributions, next.tieOrder);

    const currentTile = next.tiles[order.tileIndex]!;
    const nextSharesRecord: Record<PlayerId, number> = { ...currentTile.shares };
    for (const [pid, minted] of Object.entries(mintedMap)) {
      if (minted <= 0) continue;
      nextSharesRecord[pid] = (getOwnValue(nextSharesRecord, pid) ?? 0) + minted;
    }

    let newBuilding: BuildingState;
    if (order.action === 'build') {
      const bCfg = config.buildings[order.buildingType!];
      newBuilding = {
        type: order.buildingType!,
        level: 1,
        cumulativeListCost: bCfg.listPrices[0]!,
        profitHistory: [],
      };
    } else if (order.action === 'upgrade') {
      const old = currentTile.building!;
      const bCfg = config.buildings[old.type];
      const nextLevel = old.level + 1;
      newBuilding = {
        type: old.type,
        level: nextLevel,
        cumulativeListCost: bCfg.listPrices[nextLevel - 1]!,
        profitHistory: [...old.profitHistory],
      };
    } else {
      throw new Error(
        `Internal invariant error: unsupported funding action "${String(order.action)}" on order ${order.id}`,
      );
    }

    const updatedTileCandidate: TileState = {
      ...currentTile,
      shares: normalizeSharesRecord(nextSharesRecord),
      totalShares: currentTile.totalShares + newShares,
      building: newBuilding,
      constructionActionYear: next.year,
      buildContractLockedUntilStep2: false,
    };

    const nextOwnerCEO = resolveOwnerCEO(
      updatedTileCandidate,
      next.yearStartSnapshot,
      next.tieOrder,
    );

    next = updateTile(next, order.tileIndex, () => ({
      ...updatedTileCandidate,
      ownerCEO: nextOwnerCEO,
    }));

    const delRes = resolveOwnerCeoDelegationTransition(
      next,
      order.tileIndex,
      currentTile.ownerCEO,
      nextOwnerCEO,
      'step2_construction',
      'construction_dilution',
      config,
    );
    next = delRes.state;
    const nextActingCEO = delRes.targetActingCeo;

    const ownerChanged = nextOwnerCEO !== currentTile.ownerCEO;
    const actingChanged = nextActingCEO !== currentTile.actingCEO;

    next = updateTile(next, order.tileIndex, (t) => ({
      ...t,
      actingCEO: nextActingCEO,
    }));

    for (const [pid, minted] of Object.entries(mintedMap)) {
      if (minted <= 0) continue;
      const mintEntry = appendLedger(next, {
        step: 'step2_construction',
        kind: 'shares_minted',
        playerId: pid,
        tileIndex: order.tileIndex,
        sharesDelta: minted,
        detail: {
          orderId: order.id,
          bookBefore,
          totalSharesBefore,
          totalNewShares: newShares,
          totalSharesAfter: currentTile.totalShares + newShares,
          playerSharesAfter: getOwnValue(nextSharesRecord, pid),
        },
      });
      next = mintEntry.state;
      entries.push(mintEntry.entry);
    }

    const buildEntry = appendLedger(next, {
      step: 'step2_construction',
      kind: 'building_changed',
      playerId: order.playerId,
      tileIndex: order.tileIndex,
      detail: {
        orderId: order.id,
        action: order.action,
        previousBuilding: currentTile.building,
        newBuilding,
        costPaid: order.totalCost,
        bookBefore,
        newSharesIssued: newShares,
      },
    });
    next = buildEntry.state;
    entries.push(buildEntry.entry);

    entries.push(...delRes.entries);

    if (ownerChanged || actingChanged) {
      const ceoEntry = appendLedger(next, {
        step: 'step2_construction',
        kind: 'ceo_changed',
        playerId: nextOwnerCEO,
        tileIndex: order.tileIndex,
        detail: {
          previousOwnerCEO: currentTile.ownerCEO,
          nextOwnerCEO,
          previousActingCEO: currentTile.actingCEO,
          nextActingCEO,
        },
      });
      next = ceoEntry.state;
      entries.push(ceoEntry.entry);
    }

    // Rule 6 (Option A): When Step 2 changes actingCEO (either via dilution auto-termination or
    // post-Step-2 release of a Phase 2 build-contract lock), immediately cancel any pending
    // covert security orders of the displaced manager and refund AP and escrow.
    if (shouldAutoTerminateCeoDelegation(config) && actingChanged && currentTile.actingCEO !== null) {
      const cancelled = cancelDisplacedPendingOrders(
        next,
        order.tileIndex,
        currentTile.actingCEO,
        'step2_construction',
        { excludeConstructionOrderId: order.id },
      );
      next = cancelled.state;
      entries.push(...cancelled.entries);
    }

    orderMap.set(order.id, { ...order, status: 'executed' });
  }

  // Substep D: Recompute attractions after all Step 2 building changes.
  next = {
    ...next,
    phase: 'phase3_after_construction',
    tiles: recomputeAllAttractions(next.tiles, config),
    constructionOrders: state.constructionOrders.map((o) => orderMap.get(o.id) ?? o),
  };

  return { ok: true, state: next, ledgerEntries: entries };
}
