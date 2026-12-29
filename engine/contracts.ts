import { computePlayerMaxDebt } from './banking.ts';
import {
  applyActingCeoChange,
  getEffectiveConstructionCost,
  resolveOwnerCeoDelegationTransition,
  submitConstructionOrder,
} from './construction.ts';
import { isTileOwned } from './map.ts';
import {
  getAvailableUnpledgedShares,
  getLockedAntitrustSharesOnTile,
  getOwnValue,
  getPlayerShares,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  BuildContractAuthorization,
  BuildingType,
  CommandResult,
  ConditionalConstructionOffer,
  DirectTradeOffer,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerId,
  TileState,
} from './types.ts';

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Total shares locked by pending antitrust forced-sale lots for a player on a tile.
 * Locked shares cannot be voluntarily sold in direct trades (GDD Sections 6 & 8).
 */
export function getLockedAntitrustShares(
  state: GameState,
  tileIndex: number,
  playerId: PlayerId,
): number {
  return getLockedAntitrustSharesOnTile(state, tileIndex, playerId);
}

/**
 * Unrestricted shares available for voluntary direct transfer by a player on a tile
 * (free of both pending antitrust locks and active P2P collateral pledges).
 */
export function getUnrestrictedPlayerShares(
  state: GameState,
  tileIndex: number,
  playerId: PlayerId,
): number {
  return getAvailableUnpledgedShares(state, tileIndex, playerId);
}

function buildPostTradeTile(
  tile: TileState,
  sellerId: PlayerId,
  buyerId: PlayerId,
  shareAmount: number,
): TileState {
  const nextShares: Record<PlayerId, number> = { ...tile.shares };
  const sellerAfter = getPlayerShares(tile, sellerId) - shareAmount;
  if (sellerAfter > 0) {
    nextShares[sellerId] = sellerAfter;
  } else {
    delete nextShares[sellerId];
  }
  nextShares[buyerId] = getPlayerShares(tile, buyerId) + shareAmount;
  return {
    ...tile,
    shares: normalizeSharesRecord(nextShares),
  };
}

function checkSellerPostSaleDebtLimit(
  state: GameState,
  tileIndex: number,
  sellerId: PlayerId,
  buyerId: PlayerId,
  shareAmount: number,
  config: GameConfig,
): { readonly ok: true; readonly postSaleMaxDebt: number } | { readonly ok: false; readonly postSaleMaxDebt: number; readonly sellerDebt: number } {
  const seller = getOwnValue(state.players, sellerId)!;
  const tile = state.tiles[tileIndex]!;
  const postTile = buildPostTradeTile(tile, sellerId, buyerId, shareAmount);
  const candidateState: GameState = {
    ...state,
    tiles: state.tiles.map((t, i) => (i === tileIndex ? postTile : t)),
  };
  const postSaleMaxDebt = computePlayerMaxDebt(candidateState, sellerId, config);
  if (seller.bankDebt > postSaleMaxDebt) {
    return { ok: false, postSaleMaxDebt, sellerDebt: seller.bankDebt };
  }
  return { ok: true, postSaleMaxDebt };
}

export interface ProposeDirectTradeInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly sellerId: PlayerId;
  readonly buyerId: PlayerId;
  readonly tileIndex: number;
  readonly shareAmount: number;
  readonly cashPrice: number;
}

/**
 * Proposes a private bilateral direct share trade during Phase 2 negotiation (GDD Section 6).
 * Validates public share availability and ONLY the proposer's own private constraints so the
 * proposer cannot probe a counterparty's hidden cash or bank debt balances (AC16).
 */
export function proposeDirectTrade(
  state: GameState,
  input: ProposeDirectTradeInput,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Direct trade offers can only be proposed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 direct trade negotiations',
      },
      state,
    };
  }

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown proposer "${input.proposerId}"` },
      state,
    };
  }
  if (!getOwnValue(state.players, input.counterpartyId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown counterparty "${input.counterpartyId}"` },
      state,
    };
  }
  if (input.proposerId === input.counterpartyId) {
    return {
      ok: false,
      error: { code: 'INVALID_TRADE_PARTIES', message: 'Cannot propose a direct trade with yourself' },
      state,
    };
  }
  const bilateralValid =
    (input.sellerId === input.proposerId && input.buyerId === input.counterpartyId) ||
    (input.sellerId === input.counterpartyId && input.buyerId === input.proposerId);
  if (!bilateralValid) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TRADE_PARTIES',
        message: 'Direct trade sellerId and buyerId must be the proposer and counterparty',
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.tileIndex)) {
    return {
      ok: false,
      error: { code: 'INVALID_TILE', message: 'Tile index must be a safe integer' },
      state,
    };
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind === 'corner' || !isTileOwned(tile)) {
    return {
      ok: false,
      error: {
        code: 'TILE_NOT_TRADEABLE',
        message: `Tile ${input.tileIndex} is not an owned tradeable tile`,
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.shareAmount) || input.shareAmount <= 0) {
    return {
      ok: false,
      error: { code: 'INVALID_SHARE_AMOUNT', message: 'shareAmount must be a positive safe integer' },
      state,
    };
  }
  if (!Number.isSafeInteger(input.cashPrice) || input.cashPrice < 0) {
    return {
      ok: false,
      error: { code: 'INVALID_CASH_PRICE', message: 'cashPrice must be a non-negative safe integer' },
      state,
    };
  }

  // Validate public antitrust share lock for either proposer, and private P2P pledge locks
  // ONLY when the seller is the proposer so a buyer cannot probe the seller's private P2P loans (AC16).
  const publicUnrestricted = Math.max(
    0,
    getPlayerShares(tile, input.sellerId) - getLockedAntitrustShares(state, input.tileIndex, input.sellerId),
  );
  const checkedAvailable =
    input.proposerId === input.sellerId
      ? getUnrestrictedPlayerShares(state, input.tileIndex, input.sellerId)
      : publicUnrestricted;
  if (checkedAvailable < input.shareAmount) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_UNRESTRICTED_SHARES',
        message: `Seller "${input.sellerId}" has ${checkedAvailable} unrestricted shares on tile ${input.tileIndex} (requested ${input.shareAmount})`,
      },
      state,
    };
  }

  // Validate only the proposer's own private constraints to prevent counterparty balance probing.
  if (
    input.proposerId === input.buyerId &&
    input.cashPrice > 0 &&
    getFreeCash(proposer) < input.cashPrice
  ) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Buyer "${input.buyerId}" needs $${input.cashPrice} free cash to propose trade (available $${getFreeCash(proposer)})`,
      },
      state,
    };
  }
  if (input.proposerId === input.sellerId) {
    const debtCheck = checkSellerPostSaleDebtLimit(
      state,
      input.tileIndex,
      input.sellerId,
      input.buyerId,
      input.shareAmount,
      config,
    );
    if (!debtCheck.ok) {
      return {
        ok: false,
        error: {
          code: 'EXCEEDS_POST_SALE_DEBT_LIMIT',
          message: `Post-sale debt $${debtCheck.sellerDebt} would exceed seller "${input.sellerId}" new MaxDebt $${debtCheck.postSaleMaxDebt}`,
        },
        state,
      };
    }
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.directTradeOffers.filter(
      (o) =>
        o.year === state.year &&
        o.proposerId === input.proposerId &&
        o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `trade-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;
  const cashPrice = normZero(input.cashPrice);

  const offer: DirectTradeOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    sellerId: input.sellerId,
    buyerId: input.buyerId,
    tileIndex: input.tileIndex,
    shareAmount: input.shareAmount,
    cashPrice,
    status: 'open',
  };

  let next: GameState = {
    ...state,
    directTradeOffers: [...state.directTradeOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_proposed',
    playerId: input.proposerId,
    tileIndex: input.tileIndex,
    detail: {
      offerId,
      counterpartyId: input.counterpartyId,
      sellerId: input.sellerId,
      buyerId: input.buyerId,
      shareAmount: input.shareAmount,
      cashPrice,
    },
  });
  next = entry.state;

  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

/**
 * Accepts an open bilateral direct trade offer during Phase 2, re-checking unrestricted shares,
 * buyer free cash, and seller post-sale MaxDebt atomically before transferring cash and shares
 * and updating tile CEO control (GDD Sections 3.2 & 6).
 */
export function acceptDirectTrade(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Direct trade offers can only be accepted during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 direct trade execution',
      },
      state,
    };
  }

  if (!getOwnValue(state.players, input.playerId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  const offer = state.directTradeOffers.find(
    (o) => o.id === input.offerId && o.year === state.year,
  );
  // Check participation BEFORE status so nonparties receive an identical error whether the
  // offer is absent, open, or completed (W6-R5 / AC16).
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'TRADE_OFFER_NOT_FOUND',
        message: `Direct trade offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: { code: 'TRADE_OFFER_NOT_OPEN', message: `Direct trade offer "${input.offerId}" is ${offer.status}` },
      state,
    };
  }
  if (input.playerId !== offer.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_TRADE_ACCEPT',
        message: `Only counterparty "${offer.counterpartyId}" may accept direct trade offer "${input.offerId}"`,
      },
      state,
    };
  }

  const tile = state.tiles[offer.tileIndex];
  if (!tile || tile.kind === 'corner' || !isTileOwned(tile)) {
    return {
      ok: false,
      error: { code: 'TILE_NOT_TRADEABLE', message: `Tile ${offer.tileIndex} is not tradeable` },
      state,
    };
  }

  const unrestricted = getUnrestrictedPlayerShares(state, offer.tileIndex, offer.sellerId);
  if (unrestricted < offer.shareAmount) {
    const shareMsg =
      offer.sellerId === input.playerId
        ? `Seller "${offer.sellerId}" has ${unrestricted} unrestricted shares on tile ${offer.tileIndex} (required ${offer.shareAmount})`
        : `Counterparty "${offer.sellerId}" does not have ${offer.shareAmount} unencumbered shares available on tile ${offer.tileIndex} for trade "${offer.id}"`;
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_UNRESTRICTED_SHARES',
        message: shareMsg,
      },
      state,
    };
  }

  const buyer = getOwnValue(state.players, offer.buyerId)!;
  if (offer.cashPrice > 0 && getFreeCash(buyer) < offer.cashPrice) {
    // Only disclose exact available cash to the buyer themselves; withhold counterparty wallet balance (W6-R5).
    const buyerMsg =
      offer.buyerId === input.playerId
        ? `Buyer "${offer.buyerId}" needs $${offer.cashPrice} free cash (available $${getFreeCash(buyer)})`
        : `Counterparty "${offer.buyerId}" cannot cover the $${offer.cashPrice} cash commitment for trade "${offer.id}"`;
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: buyerMsg,
      },
      state,
    };
  }

  const debtCheck = checkSellerPostSaleDebtLimit(
    state,
    offer.tileIndex,
    offer.sellerId,
    offer.buyerId,
    offer.shareAmount,
    config,
  );
  if (!debtCheck.ok) {
    // Only disclose exact debt balance to the seller themselves; withhold counterparty debt balance (W6-R5).
    const sellerMsg =
      offer.sellerId === input.playerId
        ? `Post-sale debt $${debtCheck.sellerDebt} exceeds seller "${offer.sellerId}" new MaxDebt $${debtCheck.postSaleMaxDebt}`
        : `Counterparty "${offer.sellerId}" cannot satisfy post-sale bank debt limits for trade "${offer.id}"`;
    return {
      ok: false,
      error: {
        code: 'EXCEEDS_POST_SALE_DEBT_LIMIT',
        message: sellerMsg,
      },
      state,
    };
  }

  const entries: LedgerEntry[] = [];
  let next = state;

  // Transfer cash atomically.
  if (offer.cashPrice > 0) {
    next = updatePlayer(next, offer.buyerId, (p) => ({
      ...p,
      cash: p.cash - offer.cashPrice,
    }));
    next = updatePlayer(next, offer.sellerId, (p) => ({
      ...p,
      cash: p.cash + offer.cashPrice,
    }));
  }

  // Transfer shares and recompute ownerCEO.
  const previousOwnerCEO = tile.ownerCEO;
  const postSharesTile = buildPostTradeTile(tile, offer.sellerId, offer.buyerId, offer.shareAmount);
  const nextOwnerCEO = resolveOwnerCEO(postSharesTile, next.yearStartSnapshot, next.tieOrder);

  next = updateTile(next, offer.tileIndex, () => ({
    ...postSharesTile,
    ownerCEO: nextOwnerCEO,
  }));

  next = {
    ...next,
    directTradeOffers: next.directTradeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.buyerId ||
      next.activeTerm?.mayorId === offer.sellerId,
  };

  // Private double-entry cash/share ledger records for buyer and seller (hidden from publicLedger).
  const payEntry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_payment',
    playerId: offer.buyerId,
    tileIndex: offer.tileIndex,
    cashDelta: normZero(-offer.cashPrice),
    sharesDelta: offer.shareAmount,
    detail: {
      offerId: offer.id,
      counterpartyId: offer.sellerId,
      shareAmount: offer.shareAmount,
      cashPrice: offer.cashPrice,
    },
  });
  next = payEntry.state;
  entries.push(payEntry.entry);

  const recvEntry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_receipt',
    playerId: offer.sellerId,
    tileIndex: offer.tileIndex,
    cashDelta: normZero(offer.cashPrice),
    sharesDelta: -offer.shareAmount,
    detail: {
      offerId: offer.id,
      counterpartyId: offer.buyerId,
      shareAmount: offer.shareAmount,
      cashPrice: offer.cashPrice,
    },
  });
  next = recvEntry.state;
  entries.push(recvEntry.entry);

  // Public ownership transfer event (omits cashPrice and offerId to preserve private wallet secrecy).
  const pubEntry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_executed',
    playerId: null,
    tileIndex: offer.tileIndex,
    detail: {
      sellerId: offer.sellerId,
      buyerId: offer.buyerId,
      shareAmount: offer.shareAmount,
    },
  });
  next = pubEntry.state;
  entries.push(pubEntry.entry);

  if (nextOwnerCEO !== previousOwnerCEO) {
    const ownerCeoEntry = appendLedger(next, {
      step: 'phase2_direct_trade',
      kind: 'ceo_changed',
      playerId: nextOwnerCEO,
      tileIndex: offer.tileIndex,
      detail: {
        field: 'ownerCEO',
        previous: previousOwnerCEO,
        next: nextOwnerCEO,
      },
    });
    next = ownerCeoEntry.state;
    entries.push(ownerCeoEntry.entry);
  }

  // Option A (Wave 08): Auto-terminate active CEO delegation if ownerCEO actually changed.
  const delRes = resolveOwnerCeoDelegationTransition(
    next,
    offer.tileIndex,
    previousOwnerCEO,
    nextOwnerCEO,
    'phase2_direct_trade',
    'direct_trade',
    config,
  );
  next = delRes.state;
  entries.push(...delRes.entries);

  // Update actingCEO (respecting buildContractLockedUntilStep2; cancels displaced ordinary orders).
  const actingRes = applyActingCeoChange(
    next,
    offer.tileIndex,
    delRes.targetActingCeo,
    'phase2_direct_trade',
  );
  next = actingRes.state;
  entries.push(...actingRes.entries);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function rejectDirectTrade(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Direct trades can only be rejected in Phase 2 of Year 1+' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 actions' },
      state,
    };
  }
  const offer = state.directTradeOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'TRADE_OFFER_NOT_FOUND',
        message: `Direct trade offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: { code: 'TRADE_OFFER_NOT_OPEN', message: `Direct trade offer "${input.offerId}" is ${offer.status}` },
      state,
    };
  }
  if (input.playerId !== offer.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_TRADE_REJECT',
        message: `Only counterparty "${offer.counterpartyId}" may reject direct trade offer "${input.offerId}"`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    directTradeOffers: state.directTradeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_rejected',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

export function cancelDirectTrade(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Direct trades can only be cancelled in Phase 2 of Year 1+' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 actions' },
      state,
    };
  }
  const offer = state.directTradeOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'TRADE_OFFER_NOT_FOUND',
        message: `Direct trade offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: { code: 'TRADE_OFFER_NOT_OPEN', message: `Direct trade offer "${input.offerId}" is ${offer.status}` },
      state,
    };
  }
  if (input.playerId !== offer.proposerId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_TRADE_CANCEL',
        message: `Only proposer "${offer.proposerId}" may cancel direct trade offer "${input.offerId}"`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    directTradeOffers: state.directTradeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_direct_trade',
    kind: 'direct_trade_cancelled',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

export interface ProposeConditionalConstructionInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly builderPlayerId: PlayerId;
  readonly funderPlayerId: PlayerId;
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType?: BuildingType;
  readonly funderContribution: number;
}

/**
 * Proposes a private bilateral conditional construction contract during Phase 2 (GDD Section 6).
 * Validates public tile/builder constraints and ONLY the proposer's own cash/AP constraints so
 * counterparties' hidden balances cannot be probed (AC16).
 */
export function proposeConditionalConstruction(
  state: GameState,
  input: ProposeConditionalConstructionInput,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Conditional construction contracts can only be proposed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 contract negotiations',
      },
      state,
    };
  }

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown proposer "${input.proposerId}"` },
      state,
    };
  }
  if (!getOwnValue(state.players, input.counterpartyId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown counterparty "${input.counterpartyId}"` },
      state,
    };
  }
  if (input.proposerId === input.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONTRACT_PARTIES',
        message: 'Conditional construction contract requires two distinct players',
      },
      state,
    };
  }
  const bilateralValid =
    (input.builderPlayerId === input.proposerId && input.funderPlayerId === input.counterpartyId) ||
    (input.builderPlayerId === input.counterpartyId && input.funderPlayerId === input.proposerId);
  if (!bilateralValid) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONTRACT_PARTIES',
        message: 'builderPlayerId and funderPlayerId must be the proposer and counterparty',
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.tileIndex)) {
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
      error: { code: 'TILE_NOT_BUILDABLE', message: `Tile ${input.tileIndex} is not buildable` },
      state,
    };
  }
  if (!isTileOwned(tile) || tile.ownerCEO === null || tile.actingCEO === null) {
    return {
      ok: false,
      error: { code: 'TILE_UNOWNED', message: `Tile ${input.tileIndex} is unowned` },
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
  if (tile.actingCEO !== input.builderPlayerId) {
    return {
      ok: false,
      error: {
        code: 'NOT_ACTING_CEO',
        message: `Player "${input.builderPlayerId}" is not the actingCEO of tile ${input.tileIndex}`,
      },
      state,
    };
  }

  if (tile.constructionActionYear === state.year) {
    return {
      ok: false,
      error: {
        code: 'TILE_ACTION_ALREADY_USED',
        message: `Tile ${input.tileIndex} already used its construction action in year ${state.year}`,
      },
      state,
    };
  }

  if (input.action !== 'build' && input.action !== 'upgrade') {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONSTRUCTION_ACTION',
        message: 'Conditional construction action must be "build" or "upgrade"',
      },
      state,
    };
  }

  const costInfo = getEffectiveConstructionCost(
    state,
    tile,
    input.action,
    input.buildingType,
    input.builderPlayerId,
    config,
  );
  if (!costInfo.ok || costInfo.resolvedType === null) {
    return {
      ok: false,
      error: {
        code: costInfo.ok ? 'INVALID_BUILDING_TYPE' : costInfo.code,
        message: costInfo.ok ? 'Missing building type' : costInfo.message,
      },
      state,
    };
  }
  const totalCost = costInfo.cost;

  const isHiredCeo =
    tile.ceoDelegation !== null && tile.ceoDelegation.hiredCeo === input.builderPlayerId;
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

  if (
    !Number.isSafeInteger(input.funderContribution) ||
    input.funderContribution <= 0 ||
    input.funderContribution > totalCost
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONTRACT_AMOUNT',
        message: `funderContribution must be a safe integer in [1, ${totalCost}]`,
      },
      state,
    };
  }

  // Validate only the proposer's own private cash/AP constraints (avoid probing counterparty).
  if (input.proposerId === input.funderPlayerId) {
    if (getFreeCash(proposer) < input.funderContribution) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_FREE_CASH',
          message: `Funder "${input.funderPlayerId}" needs $${input.funderContribution} free cash (available $${getFreeCash(proposer)})`,
        },
        state,
      };
    }
  } else {
    // Proposer is the builder.
    if (proposer.apRemaining < 1) {
      return {
        ok: false,
        error: { code: 'INSUFFICIENT_AP', message: `Builder "${input.builderPlayerId}" has 0 AP remaining` },
        state,
      };
    }
    const builderShortfall = totalCost - input.funderContribution;
    // Only require free cash when the builder actually owes a positive shortfall (W7-R3a).
    if (builderShortfall > 0 && getFreeCash(proposer) < builderShortfall) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_FREE_CASH',
          message: `Builder "${input.builderPlayerId}" needs $${builderShortfall} free cash (available $${getFreeCash(proposer)})`,
        },
        state,
      };
    }
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.conditionalConstructionOffers.filter(
      (o) =>
        o.year === state.year &&
        o.proposerId === input.proposerId &&
        o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `buildcontract-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: ConditionalConstructionOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    builderPlayerId: input.builderPlayerId,
    funderPlayerId: input.funderPlayerId,
    tileIndex: input.tileIndex,
    action: input.action,
    buildingType: costInfo.resolvedType,
    totalCost,
    funderContribution: input.funderContribution,
    status: 'open',
    constructionOrderId: null,
    contractAuthId: null,
  };

  let next: GameState = {
    ...state,
    conditionalConstructionOffers: [...state.conditionalConstructionOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_conditional_construction',
    kind: 'conditional_construction_proposed',
    playerId: input.proposerId,
    tileIndex: input.tileIndex,
    detail: {
      offerId,
      counterpartyId: input.counterpartyId,
      builderPlayerId: input.builderPlayerId,
      funderPlayerId: input.funderPlayerId,
      action: input.action,
      buildingType: costInfo.resolvedType,
      totalCost,
      funderContribution: input.funderContribution,
    },
  });
  next = entry.state;

  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

/**
 * Signs a bilateral conditional construction contract during Phase 2 (GDD Sections 3.2 & 6):
 * atomically locks funder escrow, builder 1 AP (plus any remaining builder escrow), creates the
 * locked ConstructionOrder (`isContractLocked: true`), and sets `tile.buildContractLockedUntilStep2`
 * so neither party can cancel unilaterally and control remains locked through Step 2 even if
 * `ownerCEO` changes.
 */
export function acceptConditionalConstruction(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Conditional construction contracts can only be signed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 contract signing',
      },
      state,
    };
  }
  if (!getOwnValue(state.players, input.playerId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  const offer = state.conditionalConstructionOffers.find(
    (o) => o.id === input.offerId && o.year === state.year,
  );
  // Check participation BEFORE status so nonparties receive an identical error whether the
  // contract offer is absent, open, or signed (W6-R5 / AC16).
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_FOUND',
        message: `Conditional construction offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status === 'signed') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_ALREADY_SIGNED',
        message: `Conditional construction contract "${input.offerId}" is already signed`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_OPEN',
        message: `Conditional construction offer "${input.offerId}" is ${offer.status}`,
      },
      state,
    };
  }
  if (input.playerId !== offer.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_CONTRACT_ACCEPT',
        message: `Only counterparty "${offer.counterpartyId}" may sign conditional construction offer "${input.offerId}"`,
      },
      state,
    };
  }

  const authId = `buildauth-${offer.id}`;
  const auth: BuildContractAuthorization = {
    id: authId,
    year: state.year,
    tileIndex: offer.tileIndex,
    action: offer.action,
    buildingType: offer.buildingType,
    builderPlayerId: offer.builderPlayerId,
    funderPlayerId: offer.funderPlayerId,
    escrowAmount: offer.funderContribution,
    consumedByOrderId: null,
  };

  const withAuth: GameState = {
    ...state,
    buildContractAuthorizations: [...state.buildContractAuthorizations, auth],
  };

  // Delegate atomic AP deduction, escrow locking, buildContractLockedUntilStep2, and order creation
  // to submitConstructionOrder so all Step 2 construction invariants are shared identically.
  const orderRes = submitConstructionOrder(
    withAuth,
    {
      playerId: offer.builderPlayerId,
      tileIndex: offer.tileIndex,
      action: offer.action,
      buildingType: offer.buildingType,
      coInvestors: [
        {
          playerId: offer.funderPlayerId,
          maxContribution: offer.funderContribution,
        },
      ],
      isContractLocked: true,
    },
    config,
  );
  if (!orderRes.ok) {
    // Sanitize counterparty balance/AP failure messages so the accepting player never learns
    // the proposer's exact remaining free cash or hidden actions (W6-R5 / AC16).
    let sanitizedError = orderRes.error;
    if (
      orderRes.error.code === 'COINVESTOR_INSUFFICIENT_FREE_CASH' &&
      offer.funderPlayerId !== input.playerId
    ) {
      sanitizedError = {
        code: orderRes.error.code,
        message: `Counterparty "${offer.funderPlayerId}" cannot cover the $${offer.funderContribution} funding commitment for contract "${offer.id}"`,
      };
    } else if (
      orderRes.error.code === 'INSUFFICIENT_FREE_CASH' &&
      offer.builderPlayerId !== input.playerId
    ) {
      sanitizedError = {
        code: orderRes.error.code,
        message: `Counterparty "${offer.builderPlayerId}" cannot cover the remaining construction commitment for contract "${offer.id}"`,
      };
    } else if (
      orderRes.error.code === 'INSUFFICIENT_AP' &&
      offer.builderPlayerId !== input.playerId
    ) {
      sanitizedError = {
        code: orderRes.error.code,
        message: `Counterparty "${offer.builderPlayerId}" cannot commit 1 AP for contract "${offer.id}"`,
      };
    }
    return { ok: false, error: sanitizedError, state };
  }

  const createdOrder = orderRes.state.constructionOrders[orderRes.state.constructionOrders.length - 1]!;
  let next: GameState = {
    ...orderRes.state,
    conditionalConstructionOffers: orderRes.state.conditionalConstructionOffers.map((o) =>
      o.id === offer.id
        ? {
            ...o,
            status: 'signed' as const,
            constructionOrderId: createdOrder.id,
            contractAuthId: authId,
          }
        : o,
    ),
    financialCycleActive: true,
    mayorNegotiationStarted:
      orderRes.state.mayorNegotiationStarted ||
      orderRes.state.activeTerm?.mayorId === offer.builderPlayerId ||
      orderRes.state.activeTerm?.mayorId === offer.funderPlayerId,
  };

  const signedEntry = appendLedger(next, {
    step: 'phase2_conditional_construction',
    kind: 'conditional_construction_signed',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: {
      offerId: offer.id,
      contractAuthId: authId,
      constructionOrderId: createdOrder.id,
      builderPlayerId: offer.builderPlayerId,
      funderPlayerId: offer.funderPlayerId,
      action: offer.action,
      buildingType: offer.buildingType,
      totalCost: offer.totalCost,
      funderContribution: offer.funderContribution,
    },
  });
  next = signedEntry.state;

  return {
    ok: true,
    state: next,
    ledgerEntries: [...orderRes.ledgerEntries, signedEntry.entry],
  };
}

export function rejectConditionalConstruction(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Conditional construction offers can only be rejected in Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 actions' },
      state,
    };
  }
  const offer = state.conditionalConstructionOffers.find(
    (o) => o.id === input.offerId && o.year === state.year,
  );
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_FOUND',
        message: `Conditional construction offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status === 'signed') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_ALREADY_SIGNED',
        message: `Signed conditional construction contract "${input.offerId}" cannot be rejected or cancelled`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_OPEN',
        message: `Conditional construction offer "${input.offerId}" is ${offer.status}`,
      },
      state,
    };
  }
  if (input.playerId !== offer.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_CONTRACT_REJECT',
        message: `Only counterparty "${offer.counterpartyId}" may reject conditional construction offer "${input.offerId}"`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    conditionalConstructionOffers: state.conditionalConstructionOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_conditional_construction',
    kind: 'conditional_construction_rejected',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

export function cancelConditionalConstruction(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Conditional construction offers can only be cancelled in Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 actions' },
      state,
    };
  }
  const offer = state.conditionalConstructionOffers.find(
    (o) => o.id === input.offerId && o.year === state.year,
  );
  if (
    !offer ||
    (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)
  ) {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_FOUND',
        message: `Conditional construction offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status === 'signed') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_ALREADY_SIGNED',
        message: `Signed conditional construction contract "${input.offerId}" cannot be cancelled unilaterally`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: {
        code: 'CONTRACT_OFFER_NOT_OPEN',
        message: `Conditional construction offer "${input.offerId}" is ${offer.status}`,
      },
      state,
    };
  }
  if (input.playerId !== offer.proposerId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_CONTRACT_CANCEL',
        message: `Only proposer "${offer.proposerId}" may cancel conditional construction offer "${input.offerId}"`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    conditionalConstructionOffers: state.conditionalConstructionOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_conditional_construction',
    kind: 'conditional_construction_cancelled',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}
