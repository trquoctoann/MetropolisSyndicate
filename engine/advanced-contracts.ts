import { applyActingCeoChange } from './construction.ts';
import { isTileOwned } from './map.ts';
import { floorRatio } from './math.ts';
import { getOwnValue, getPlayerShares } from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  BuildingType,
  CeoDelegation,
  CeoDelegationOffer,
  CommandResult,
  DisclosedBreachedPledge,
  DistrictId,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerId,
  PoliticalPledge,
  PoliticalPledgeCommitment,
  PoliticalPledgeOffer,
  RevenueSharingContract,
  RevenueSharingOffer,
  SupplyContract,
  SupplyContractOffer,
  WagerCondition,
  WagerContract,
  WagerOffer,
} from './types.ts';

export const POLITICAL_PLEDGE_BREACH_CREDIT_PENALTY = 50;

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

function checkPhase2NegotiationOpen(state: GameState, actionLabel: string): CommandResult | null {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: `${actionLabel} is only allowed during Phase 2 of Year 1+`,
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: `Phase 1 election must resolve before ${actionLabel}`,
      },
      state,
    };
  }
  return null;
}

// ============================================================================
// 1. CEO DELEGATION CONTRACTS (GDD Section 3.2 & Section 6)
// ============================================================================

export interface ProposeCeoDelegationInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly ownerId: PlayerId;
  readonly hiredCeo: PlayerId;
  readonly tileIndex: number;
  readonly expiresYear: number;
  readonly fixedSalary: number;
  readonly profitSharePct: number;
  readonly bonusThresholdP?: number | null;
  readonly bonusAmount?: number;
  readonly spendLimit?: number | null;
  readonly salaryPaidOnLoss?: boolean;
}

export function proposeCeoDelegation(
  state: GameState,
  input: ProposeCeoDelegationInput,
  config: GameConfig,
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'CEO delegation proposal');
  if (phaseErr) return phaseErr;

  if (!getOwnValue(state.players, input.proposerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown proposer "${input.proposerId}"` }, state };
  }
  if (!getOwnValue(state.players, input.counterpartyId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown counterparty "${input.counterpartyId}"` }, state };
  }
  if (input.proposerId === input.counterpartyId) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'CEO delegation requires two distinct players' }, state };
  }
  const bilateralValid =
    (input.ownerId === input.proposerId && input.hiredCeo === input.counterpartyId) ||
    (input.ownerId === input.counterpartyId && input.hiredCeo === input.proposerId);
  if (!bilateralValid) {
    return {
      ok: false,
      error: { code: 'INVALID_CONTRACT_PARTIES', message: 'ownerId and hiredCeo must be proposer and counterparty' },
      state,
    };
  }

  if (!Number.isSafeInteger(input.tileIndex)) {
    return { ok: false, error: { code: 'INVALID_TILE', message: 'tileIndex must be a safe integer' }, state };
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind === 'corner' || !isTileOwned(tile)) {
    return { ok: false, error: { code: 'TILE_NOT_DELEGATABLE', message: `Tile ${input.tileIndex} cannot be delegated` }, state };
  }
  if (tile.ownerCEO !== input.ownerId) {
    return {
      ok: false,
      error: { code: 'NOT_OWNER_CEO', message: `Player "${input.ownerId}" is not ownerCEO of tile ${input.tileIndex}` },
      state,
    };
  }
  if (tile.buildContractLockedUntilStep2) {
    return {
      ok: false,
      error: { code: 'TILE_BUILD_CONTRACT_LOCKED', message: `Tile ${input.tileIndex} has a construction contract lock this year` },
      state,
    };
  }
  if (
    !Number.isSafeInteger(input.expiresYear) ||
    input.expiresYear < state.year ||
    input.expiresYear > config.years.totalYears
  ) {
    return {
      ok: false,
      error: { code: 'INVALID_TERM_YEAR', message: `expiresYear must be in [${state.year}, ${config.years.totalYears}]` },
      state,
    };
  }
  if (!Number.isSafeInteger(input.fixedSalary) || input.fixedSalary < 0) {
    return { ok: false, error: { code: 'INVALID_SALARY', message: 'fixedSalary must be a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.profitSharePct) || input.profitSharePct < 0 || input.profitSharePct > 100) {
    return { ok: false, error: { code: 'INVALID_PROFIT_SHARE', message: 'profitSharePct must be an integer in [0, 100]' }, state };
  }
  const bonusThresholdP = input.bonusThresholdP ?? null;
  const bonusAmount = input.bonusAmount ?? 0;
  if (bonusThresholdP !== null && (!Number.isSafeInteger(bonusThresholdP) || bonusThresholdP < 0)) {
    return { ok: false, error: { code: 'INVALID_BONUS_THRESHOLD', message: 'bonusThresholdP must be null or a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(bonusAmount) || bonusAmount < 0) {
    return { ok: false, error: { code: 'INVALID_BONUS_AMOUNT', message: 'bonusAmount must be a non-negative safe integer' }, state };
  }
  if (bonusAmount > 0 && bonusThresholdP === null) {
    return { ok: false, error: { code: 'INVALID_BONUS_THRESHOLD', message: 'bonusAmount > 0 requires a bonusThresholdP' }, state };
  }
  const spendLimit = input.spendLimit ?? null;
  if (spendLimit !== null && (!Number.isSafeInteger(spendLimit) || spendLimit < 0)) {
    return { ok: false, error: { code: 'INVALID_SPEND_LIMIT', message: 'spendLimit must be null or a non-negative safe integer' }, state };
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.ceoDelegationOffers.filter(
      (o) => o.year === state.year && o.proposerId === input.proposerId && o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `ceodel-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: CeoDelegationOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    ownerId: input.ownerId,
    hiredCeo: input.hiredCeo,
    tileIndex: input.tileIndex,
    startYear: state.year,
    expiresYear: input.expiresYear,
    fixedSalary: normZero(input.fixedSalary),
    profitShareNumerator: normZero(input.profitSharePct),
    profitShareDenominator: 100,
    bonusThresholdP,
    bonusAmount: normZero(bonusAmount),
    spendLimit,
    salaryPaidOnLoss: input.salaryPaidOnLoss === true,
    status: 'open',
  };

  let next: GameState = {
    ...state,
    ceoDelegationOffers: [...state.ceoDelegationOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_ceo_delegation',
    kind: 'ceo_delegation_proposed',
    playerId: input.proposerId,
    tileIndex: input.tileIndex,
    detail: { offerId, ownerId: offer.ownerId, hiredCeo: offer.hiredCeo, expiresYear: offer.expiresYear },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function acceptCeoDelegation(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'CEO delegation signing');
  if (phaseErr) return phaseErr;

  const offer = state.ceoDelegationOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return {
      ok: false,
      error: { code: 'CEO_DELEGATION_OFFER_NOT_FOUND', message: `CEO delegation offer "${input.offerId}" not found for year ${state.year}` },
      state,
    };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'CEO_DELEGATION_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_ACCEPT', message: `Only counterparty "${offer.counterpartyId}" may sign` }, state };
  }

  const tile = state.tiles[offer.tileIndex];
  if (!tile || tile.kind === 'corner' || tile.ownerCEO !== offer.ownerId) {
    return { ok: false, error: { code: 'NOT_OWNER_CEO', message: `Tile ${offer.tileIndex} is no longer controlled by "${offer.ownerId}"` }, state };
  }
  if (tile.buildContractLockedUntilStep2) {
    return { ok: false, error: { code: 'TILE_BUILD_CONTRACT_LOCKED', message: `Tile ${offer.tileIndex} is locked by a construction contract` }, state };
  }

  const delegation: CeoDelegation = {
    contractId: `ceo-${offer.id}`,
    ownerId: offer.ownerId,
    hiredCeo: offer.hiredCeo,
    spendLimit: offer.spendLimit,
    startYear: state.year,
    expiresYear: offer.expiresYear,
    fixedSalary: offer.fixedSalary,
    profitShareNumerator: offer.profitShareNumerator,
    profitShareDenominator: offer.profitShareDenominator,
    bonusThresholdP: offer.bonusThresholdP,
    bonusAmount: offer.bonusAmount,
    salaryPaidOnLoss: offer.salaryPaidOnLoss,
  };

  let next = updateTile(state, offer.tileIndex, (t) => ({
    ...t,
    ceoDelegation: delegation,
  }));
  next = {
    ...next,
    ceoDelegationOffers: next.ceoDelegationOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.ownerId ||
      next.activeTerm?.mayorId === offer.hiredCeo,
  };

  const entries: LedgerEntry[] = [];
  const signEntry = appendLedger(next, {
    step: 'phase2_ceo_delegation',
    kind: 'ceo_delegation_signed',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: {
      offerId: offer.id,
      ownerId: offer.ownerId,
      hiredCeo: offer.hiredCeo,
      expiresYear: offer.expiresYear,
      fixedSalary: offer.fixedSalary,
      profitSharePct: offer.profitShareNumerator,
      bonusThresholdP: offer.bonusThresholdP,
      bonusAmount: offer.bonusAmount,
      spendLimit: offer.spendLimit,
      salaryPaidOnLoss: offer.salaryPaidOnLoss,
    },
  });
  next = signEntry.state;
  entries.push(signEntry.entry);

  const ceoRes = applyActingCeoChange(next, offer.tileIndex, offer.hiredCeo, 'phase2_ceo_delegation');
  next = ceoRes.state;
  entries.push(...ceoRes.entries);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function rejectCeoDelegation(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'CEO delegation rejection');
  if (phaseErr) return phaseErr;
  const offer = state.ceoDelegationOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'CEO_DELEGATION_OFFER_NOT_FOUND', message: `CEO delegation offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'CEO_DELEGATION_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  const next: GameState = {
    ...state,
    ceoDelegationOffers: state.ceoDelegationOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_ceo_delegation',
    kind: 'ceo_delegation_rejected',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelCeoDelegation(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'CEO delegation cancellation');
  if (phaseErr) return phaseErr;
  const offer = state.ceoDelegationOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'CEO_DELEGATION_OFFER_NOT_FOUND', message: `CEO delegation offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'CEO_DELEGATION_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  const next: GameState = {
    ...state,
    ceoDelegationOffers: state.ceoDelegationOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_ceo_delegation',
    kind: 'ceo_delegation_cancelled',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function terminateCeoDelegation(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly tileIndex: number },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'CEO delegation termination');
  if (phaseErr) return phaseErr;
  if (!Number.isSafeInteger(input.tileIndex)) {
    return { ok: false, error: { code: 'INVALID_TILE', message: 'tileIndex must be a safe integer' }, state };
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.ceoDelegation === null) {
    return { ok: false, error: { code: 'NO_ACTIVE_CEO_DELEGATION', message: `Tile ${input.tileIndex} has no active CEO delegation` }, state };
  }
  if (input.playerId !== tile.ownerCEO && input.playerId !== tile.ceoDelegation.hiredCeo) {
    return { ok: false, error: { code: 'UNAUTHORIZED_DELEGATION_TERMINATE', message: 'Only ownerCEO or hiredCeo may terminate delegation' }, state };
  }
  if (tile.buildContractLockedUntilStep2) {
    return { ok: false, error: { code: 'TILE_BUILD_CONTRACT_LOCKED', message: `Tile ${input.tileIndex} is locked by a construction contract this year` }, state };
  }

  const prevHired = tile.ceoDelegation.hiredCeo;
  let next = updateTile(state, input.tileIndex, (t) => ({
    ...t,
    ceoDelegation: null,
  }));
  const entries: LedgerEntry[] = [];
  const termEntry = appendLedger(next, {
    step: 'phase2_ceo_delegation',
    kind: 'ceo_delegation_terminated',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    detail: {
      reason: 'voluntary',
      cause: 'voluntary',
      previousHiredCeo: prevHired,
      restoredOwnerCeo: tile.ownerCEO,
      restoredActingCeo: tile.ownerCEO,
      buildContractLockPreserved: false,
    },
  });
  next = termEntry.state;
  entries.push(termEntry.entry);

  const ceoRes = applyActingCeoChange(next, input.tileIndex, tile.ownerCEO, 'phase2_ceo_delegation');
  next = ceoRes.state;
  entries.push(...ceoRes.entries);
  return { ok: true, state: next, ledgerEntries: entries };
}

// ============================================================================
// 2. REVENUE SHARING CONTRACTS (GDD Section 6 & Section 9.8)
// ============================================================================

export interface ProposeRevenueSharingInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly payerId: PlayerId;
  readonly recipientId: PlayerId;
  readonly tileIndex: number;
  readonly sharePct: number;
  readonly upfrontPayment?: number;
  readonly endYear: number;
}

export function proposeRevenueSharing(
  state: GameState,
  input: ProposeRevenueSharingInput,
  config: GameConfig,
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Revenue sharing proposal');
  if (phaseErr) return phaseErr;

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer || !getOwnValue(state.players, input.counterpartyId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: 'Unknown contract party' }, state };
  }
  if (input.proposerId === input.counterpartyId) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'Parties must be distinct' }, state };
  }
  const bilateralValid =
    (input.payerId === input.proposerId && input.recipientId === input.counterpartyId) ||
    (input.payerId === input.counterpartyId && input.recipientId === input.proposerId);
  if (!bilateralValid) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'payerId and recipientId must be proposer and counterparty' }, state };
  }
  if (!Number.isSafeInteger(input.tileIndex)) {
    return { ok: false, error: { code: 'INVALID_TILE', message: 'tileIndex must be a safe integer' }, state };
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind === 'corner' || !isTileOwned(tile) || getPlayerShares(tile, input.payerId) <= 0) {
    return {
      ok: false,
      error: { code: 'INVALID_REVENUE_SHARING_TILE', message: `Payer "${input.payerId}" must hold shares on owned tile ${input.tileIndex}` },
      state,
    };
  }
  if (!Number.isSafeInteger(input.sharePct) || input.sharePct < 1 || input.sharePct > 100) {
    return { ok: false, error: { code: 'INVALID_SHARE_PCT', message: 'sharePct must be an integer in [1, 100]' }, state };
  }
  const upfront = input.upfrontPayment ?? 0;
  if (!Number.isSafeInteger(upfront) || upfront < 0) {
    return { ok: false, error: { code: 'INVALID_UPFRONT_PAYMENT', message: 'upfrontPayment must be a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.endYear) || input.endYear < state.year || input.endYear > config.years.totalYears) {
    return { ok: false, error: { code: 'INVALID_TERM_YEAR', message: `endYear must be in [${state.year}, ${config.years.totalYears}]` }, state };
  }
  if (input.proposerId === input.recipientId && upfront > 0 && getFreeCash(proposer) < upfront) {
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: `Recipient needs $${upfront} free cash` }, state };
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.revenueSharingOffers.filter(
      (o) => o.year === state.year && o.proposerId === input.proposerId && o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `revshare-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: RevenueSharingOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    payerId: input.payerId,
    recipientId: input.recipientId,
    tileIndex: input.tileIndex,
    sharePct: input.sharePct,
    upfrontPayment: normZero(upfront),
    startYear: state.year,
    endYear: input.endYear,
    status: 'open',
  };

  const next: GameState = {
    ...state,
    revenueSharingOffers: [...state.revenueSharingOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_revenue_sharing',
    kind: 'revenue_sharing_proposed',
    playerId: input.proposerId,
    tileIndex: input.tileIndex,
    detail: { offerId, payerId: offer.payerId, recipientId: offer.recipientId, sharePct: offer.sharePct, endYear: offer.endYear },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function acceptRevenueSharing(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Revenue sharing signing');
  if (phaseErr) return phaseErr;

  const offer = state.revenueSharingOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_ACCEPT', message: `Only counterparty "${offer.counterpartyId}" may sign` }, state };
  }

  const recipient = getOwnValue(state.players, offer.recipientId)!;
  if (offer.upfrontPayment > 0 && getFreeCash(recipient) < offer.upfrontPayment) {
    const msg =
      offer.recipientId === input.playerId
        ? `Recipient "${offer.recipientId}" needs $${offer.upfrontPayment} free cash (available $${getFreeCash(recipient)})`
        : `Counterparty "${offer.recipientId}" cannot fund upfront payment $${offer.upfrontPayment} for "${offer.id}"`;
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: msg }, state };
  }

  const contractId = `rev-${offer.id}`;
  const contract: RevenueSharingContract = {
    id: contractId,
    offerId: offer.id,
    payerId: offer.payerId,
    recipientId: offer.recipientId,
    tileIndex: offer.tileIndex,
    sharePct: offer.sharePct,
    upfrontPayment: offer.upfrontPayment,
    startYear: state.year,
    endYear: offer.endYear,
    totalPaid: 0,
    status: 'active',
  };

  let next = state;
  const entries: LedgerEntry[] = [];
  if (offer.upfrontPayment > 0) {
    next = updatePlayer(next, offer.recipientId, (p) => ({ ...p, cash: p.cash - offer.upfrontPayment }));
    next = updatePlayer(next, offer.payerId, (p) => ({ ...p, cash: p.cash + offer.upfrontPayment }));
    const payE = appendLedger(next, {
      step: 'phase2_revenue_sharing',
      kind: 'revenue_sharing_paid',
      playerId: offer.recipientId,
      tileIndex: offer.tileIndex,
      cashDelta: -offer.upfrontPayment,
      detail: { contractId, upfront: true, to: offer.payerId },
    });
    next = payE.state;
    entries.push(payE.entry);
    const recE = appendLedger(next, {
      step: 'phase2_revenue_sharing',
      kind: 'revenue_sharing_received',
      playerId: offer.payerId,
      tileIndex: offer.tileIndex,
      cashDelta: offer.upfrontPayment,
      detail: { contractId, upfront: true, from: offer.recipientId },
    });
    next = recE.state;
    entries.push(recE.entry);
  }

  next = {
    ...next,
    revenueSharingOffers: next.revenueSharingOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    revenueSharingContracts: [...next.revenueSharingContracts, contract],
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.payerId ||
      next.activeTerm?.mayorId === offer.recipientId,
  };
  const signE = appendLedger(next, {
    step: 'phase2_revenue_sharing',
    kind: 'revenue_sharing_signed',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { contractId, offerId: offer.id, sharePct: offer.sharePct, endYear: offer.endYear },
  });
  next = signE.state;
  entries.push(signE.entry);
  return { ok: true, state: next, ledgerEntries: entries };
}

export function rejectRevenueSharing(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Revenue sharing rejection');
  if (phaseErr) return phaseErr;
  const offer = state.revenueSharingOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  const next: GameState = {
    ...state,
    revenueSharingOffers: state.revenueSharingOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_revenue_sharing',
    kind: 'revenue_sharing_rejected',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelRevenueSharing(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Revenue sharing cancellation');
  if (phaseErr) return phaseErr;
  const offer = state.revenueSharingOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'REVENUE_SHARING_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  const next: GameState = {
    ...state,
    revenueSharingOffers: state.revenueSharingOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_revenue_sharing',
    kind: 'revenue_sharing_cancelled',
    playerId: input.playerId,
    tileIndex: offer.tileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function settleStep8RevenueSharing(
  state: GameState,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const active = state.revenueSharingContracts.filter(
    (c) => c.status === 'active' && c.startYear <= state.year && c.endYear >= state.year,
  );
  if (active.length === 0 || !state.lastMarketReport) {
    return { state, entries: [] };
  }

  let next = state;
  const entries: LedgerEntry[] = [];
  const updated = new Map<string, RevenueSharingContract>(
    next.revenueSharingContracts.map((c) => [c.id, c]),
  );

  for (const c of active) {
    const tr = next.lastMarketReport!.tiles[c.tileIndex];
    const payerCeo = tr && tr.ceoFeeRecipient === c.payerId ? tr.ceoFee : 0;
    const payerDiv = tr ? Math.max(0, getOwnValue(tr.shareholderCashDeltas, c.payerId) ?? 0) : 0;
    const baseNet = payerCeo + payerDiv;
    const due = baseNet > 0 ? floorRatio(baseNet * c.sharePct, 100) : 0;

    if (due > 0) {
      next = updatePlayer(next, c.payerId, (p) => ({ ...p, cash: p.cash - due }));
      next = updatePlayer(next, c.recipientId, (p) => ({ ...p, cash: p.cash + due }));
      const payE = appendLedger(next, {
        step: 'step8_revenue_sharing',
        kind: 'revenue_sharing_paid',
        playerId: c.payerId,
        tileIndex: c.tileIndex,
        cashDelta: -due,
        detail: { contractId: c.id, recipientId: c.recipientId, baseNet, sharePct: c.sharePct, amount: due },
      });
      next = payE.state;
      entries.push(payE.entry);
      const recE = appendLedger(next, {
        step: 'step8_revenue_sharing',
        kind: 'revenue_sharing_received',
        playerId: c.recipientId,
        tileIndex: c.tileIndex,
        cashDelta: due,
        detail: { contractId: c.id, payerId: c.payerId, baseNet, sharePct: c.sharePct, amount: due },
      });
      next = recE.state;
      entries.push(recE.entry);
    }

    const done = next.year >= c.endYear;
    updated.set(c.id, {
      ...c,
      totalPaid: c.totalPaid + due,
      status: done ? 'expired' : 'active',
    });
  }

  next = {
    ...next,
    revenueSharingContracts: next.revenueSharingContracts.map((c) => updated.get(c.id) ?? c),
  };
  return { state: next, entries };
}

// ============================================================================
// 3. WAGERS (GDD Section 6)
// ============================================================================

export interface ProposeWagerInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly stake: number;
  readonly targetYear: number;
  readonly condition: WagerCondition;
  readonly proposerWinsIfTrue: boolean;
}

export function proposeWager(
  state: GameState,
  input: ProposeWagerInput,
  config: GameConfig,
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Wager proposal');
  if (phaseErr) return phaseErr;

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer || !getOwnValue(state.players, input.counterpartyId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: 'Unknown wager party' }, state };
  }
  if (input.proposerId === input.counterpartyId) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'Wager requires two distinct players' }, state };
  }
  if (!Number.isSafeInteger(input.stake) || input.stake <= 0) {
    return { ok: false, error: { code: 'INVALID_WAGER_STAKE', message: 'Wager stake must be a positive safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.targetYear) || input.targetYear < state.year || input.targetYear > config.years.totalYears) {
    return { ok: false, error: { code: 'INVALID_TERM_YEAR', message: `targetYear must be in [${state.year}, ${config.years.totalYears}]` }, state };
  }
  if (input.condition.kind === 'tile_profit_gte') {
    const tile = state.tiles[input.condition.tileIndex];
    if (!tile || tile.kind === 'corner') {
      return { ok: false, error: { code: 'INVALID_TILE', message: `Tile ${input.condition.tileIndex} is invalid for wager` }, state };
    }
  }
  if (input.condition.kind === 'mayor_is' && !getOwnValue(state.players, input.condition.playerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown mayor candidate "${input.condition.playerId}"` }, state };
  }
  if (getFreeCash(proposer) < input.stake) {
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: `Proposer needs $${input.stake} free cash` }, state };
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.wagerOffers.filter(
      (o) => o.year === state.year && o.proposerId === input.proposerId && o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `wager-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: WagerOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    stake: input.stake,
    targetYear: input.targetYear,
    condition: { ...input.condition },
    proposerWinsIfTrue: input.proposerWinsIfTrue,
    status: 'open',
  };

  const next: GameState = {
    ...state,
    wagerOffers: [...state.wagerOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_wager',
    kind: 'wager_proposed',
    playerId: input.proposerId,
    detail: { offerId, counterpartyId: offer.counterpartyId, stake: offer.stake, targetYear: offer.targetYear, condition: offer.condition },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function acceptWager(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Wager signing');
  if (phaseErr) return phaseErr;

  const offer = state.wagerOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_FOUND', message: `Wager offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_ACCEPT', message: `Only counterparty "${offer.counterpartyId}" may sign` }, state };
  }

  const proposer = getOwnValue(state.players, offer.proposerId)!;
  const counterparty = getOwnValue(state.players, offer.counterpartyId)!;
  if (getFreeCash(counterparty) < offer.stake) {
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: `You need $${offer.stake} free cash to accept wager "${offer.id}"` }, state };
  }
  if (getFreeCash(proposer) < offer.stake) {
    return {
      ok: false,
      error: { code: 'INSUFFICIENT_FREE_CASH', message: `Counterparty "${offer.proposerId}" cannot cover stake $${offer.stake} for wager "${offer.id}"` },
      state,
    };
  }

  const wagerId = `wag-${offer.id}`;
  const entries: LedgerEntry[] = [];

  // Lock both parties' stakes in escrow on signing so committed wager funds cannot be spent
  // or committed again before targetYear settlement (W7-R3).
  const propLock = lockEscrow(state, {
    playerId: offer.proposerId,
    amount: offer.stake,
    purpose: 'wager_stake',
    orderId: wagerId,
    step: 'phase2_wager',
  });
  let next = propLock.state;
  entries.push(propLock.entry);

  const cpLock = lockEscrow(next, {
    playerId: offer.counterpartyId,
    amount: offer.stake,
    purpose: 'wager_stake',
    orderId: wagerId,
    step: 'phase2_wager',
  });
  next = cpLock.state;
  entries.push(cpLock.entry);

  const wager: WagerContract = {
    id: wagerId,
    offerId: offer.id,
    proposerId: offer.proposerId,
    counterpartyId: offer.counterpartyId,
    stake: offer.stake,
    targetYear: offer.targetYear,
    condition: { ...offer.condition },
    proposerWinsIfTrue: offer.proposerWinsIfTrue,
    proposerHoldId: propLock.holdId,
    counterpartyHoldId: cpLock.holdId,
    status: 'active',
    winnerId: null,
    conditionResult: null,
  };

  next = {
    ...next,
    wagerOffers: next.wagerOffers.map((o) => (o.id === offer.id ? { ...o, status: 'accepted' as const } : o)),
    wagers: [...next.wagers, wager],
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.proposerId ||
      next.activeTerm?.mayorId === offer.counterpartyId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_wager',
    kind: 'wager_signed',
    playerId: input.playerId,
    detail: {
      wagerId,
      offerId: offer.id,
      stake: offer.stake,
      targetYear: offer.targetYear,
      condition: offer.condition,
      proposerHoldId: propLock.holdId,
      counterpartyHoldId: cpLock.holdId,
    },
  });
  entries.push(entry.entry);
  return { ok: true, state: entry.state, ledgerEntries: entries };
}

export function rejectWager(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Wager rejection');
  if (phaseErr) return phaseErr;
  const offer = state.wagerOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_FOUND', message: `Wager offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  const next: GameState = {
    ...state,
    wagerOffers: state.wagerOffers.map((o) => (o.id === offer.id ? { ...o, status: 'rejected' as const } : o)),
  };
  const entry = appendLedger(next, {
    step: 'phase2_wager',
    kind: 'wager_rejected',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelWager(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Wager cancellation');
  if (phaseErr) return phaseErr;
  const offer = state.wagerOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_FOUND', message: `Wager offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'WAGER_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  const next: GameState = {
    ...state,
    wagerOffers: state.wagerOffers.map((o) => (o.id === offer.id ? { ...o, status: 'cancelled' as const } : o)),
  };
  const entry = appendLedger(next, {
    step: 'phase2_wager',
    kind: 'wager_cancelled',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

function settleWagerList(
  state: GameState,
  wagersToSettle: readonly WagerContract[],
  evaluateCond: (w: WagerContract) => boolean,
  step: string,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (wagersToSettle.length === 0) return { state, entries: [] };
  let next = state;
  const entries: LedgerEntry[] = [];
  const updated = new Map<string, WagerContract>(next.wagers.map((w) => [w.id, w]));

  for (const w of wagersToSettle) {
    // Release both parties' wager escrow holds before transferring the stake exactly once (W7-R3).
    if (w.proposerHoldId && next.escrowHolds.some((h) => h.id === w.proposerHoldId)) {
      const relProp = releaseEscrow(next, w.proposerHoldId, step, 'wager_settled');
      next = relProp.state;
      entries.push(relProp.entry);
    }
    if (w.counterpartyHoldId && next.escrowHolds.some((h) => h.id === w.counterpartyHoldId)) {
      const relCp = releaseEscrow(next, w.counterpartyHoldId, step, 'wager_settled');
      next = relCp.state;
      entries.push(relCp.entry);
    }

    const condResult = evaluateCond(w);
    const proposerWins = condResult === w.proposerWinsIfTrue;
    const winnerId = proposerWins ? w.proposerId : w.counterpartyId;
    const loserId = proposerWins ? w.counterpartyId : w.proposerId;

    next = updatePlayer(next, loserId, (p) => ({ ...p, cash: p.cash - w.stake }));
    next = updatePlayer(next, winnerId, (p) => ({ ...p, cash: p.cash + w.stake }));

    const payE = appendLedger(next, {
      step,
      kind: 'wager_settled_paid',
      playerId: loserId,
      cashDelta: -w.stake,
      detail: { wagerId: w.id, winnerId, stake: w.stake, conditionResult: condResult },
    });
    next = payE.state;
    entries.push(payE.entry);

    const recE = appendLedger(next, {
      step,
      kind: 'wager_settled_received',
      playerId: winnerId,
      cashDelta: w.stake,
      detail: { wagerId: w.id, loserId, stake: w.stake, conditionResult: condResult },
    });
    next = recE.state;
    entries.push(recE.entry);

    updated.set(w.id, {
      ...w,
      proposerHoldId: null,
      counterpartyHoldId: null,
      status: 'settled',
      winnerId,
      conditionResult: condResult,
    });
  }

  next = {
    ...next,
    wagers: next.wagers.map((w) => updated.get(w.id) ?? w),
  };
  return { state: next, entries };
}

export function settleStep8Wagers(
  state: GameState,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const due = state.wagers.filter(
    (w) => w.status === 'active' && w.targetYear === state.year && w.condition.kind !== 'recession_occurs',
  );
  return settleWagerList(
    state,
    due,
    (w) => {
      switch (w.condition.kind) {
        case 'macro_state':
          return state.macroState === w.condition.targetMacro;
        case 'city_revenue_gte':
          return (state.lastMarketReport?.cityEconomicRevenue ?? 0) >= w.condition.threshold;
        case 'tile_profit_gte':
          return (state.lastMarketReport?.tiles[w.condition.tileIndex]?.profitP ?? 0) >= w.condition.threshold;
        case 'mayor_is':
          return state.activeTerm?.mayorId === w.condition.playerId;
        case 'event_is':
          return state.config.modules.eventsEnabled && state.activeEvent === w.condition.eventId;
        default:
          return false;
      }
    },
    'step8_wagers',
  );
}

export function settlePost10aWagers(
  state: GameState,
  recessionOccurred: boolean,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const due = state.wagers.filter(
    (w) => w.status === 'active' && w.targetYear === state.year && w.condition.kind === 'recession_occurs',
  );
  return settleWagerList(state, due, () => recessionOccurred, 'step10a_recession_wagers');
}

// ============================================================================
// 4. POLITICAL PLEDGES (GDD Section 6 & Section 7)
// ============================================================================

export interface ProposePoliticalPledgeInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly promisorId: PlayerId;
  readonly beneficiaryId: PlayerId;
  readonly consideration?: number;
  readonly breachPenaltyCash?: number;
  readonly targetYear: number;
  readonly commitment: PoliticalPledgeCommitment;
}

export function proposePoliticalPledge(
  state: GameState,
  input: ProposePoliticalPledgeInput,
  config: GameConfig,
): CommandResult {
  if (!config.modules.politicsEnabled) {
    return { ok: false, error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled' }, state };
  }
  const phaseErr = checkPhase2NegotiationOpen(state, 'Political pledge proposal');
  if (phaseErr) return phaseErr;

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer || !getOwnValue(state.players, input.counterpartyId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: 'Unknown pledge party' }, state };
  }
  if (input.proposerId === input.counterpartyId) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'Pledge requires two distinct players' }, state };
  }
  const bilateralValid =
    (input.promisorId === input.proposerId && input.beneficiaryId === input.counterpartyId) ||
    (input.promisorId === input.counterpartyId && input.beneficiaryId === input.proposerId);
  if (!bilateralValid) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'promisorId and beneficiaryId must be proposer and counterparty' }, state };
  }
  const consideration = input.consideration ?? 0;
  const breachPenaltyCash = input.breachPenaltyCash ?? 0;
  if (!Number.isSafeInteger(consideration) || consideration < 0) {
    return { ok: false, error: { code: 'INVALID_CONSIDERATION', message: 'consideration must be a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(breachPenaltyCash) || breachPenaltyCash < 0) {
    return { ok: false, error: { code: 'INVALID_PENALTY', message: 'breachPenaltyCash must be a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.targetYear) || input.targetYear < state.year || input.targetYear > config.years.totalYears) {
    return { ok: false, error: { code: 'INVALID_TERM_YEAR', message: `targetYear must be in [${state.year}, ${config.years.totalYears}]` }, state };
  }
  if (
    input.proposerId === input.beneficiaryId &&
    consideration > 0 &&
    getFreeCash(proposer) < consideration
  ) {
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: `Beneficiary needs $${consideration} free cash` }, state };
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.politicalPledgeOffers.filter(
      (o) => o.year === state.year && o.proposerId === input.proposerId && o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `pledge-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: PoliticalPledgeOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    promisorId: input.promisorId,
    beneficiaryId: input.beneficiaryId,
    consideration: normZero(consideration),
    breachPenaltyCash: normZero(breachPenaltyCash),
    targetYear: input.targetYear,
    commitment: { ...input.commitment },
    status: 'open',
  };

  const next: GameState = {
    ...state,
    politicalPledgeOffers: [...state.politicalPledgeOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_political_pledge',
    kind: 'political_pledge_proposed',
    playerId: input.proposerId,
    detail: { offerId, promisorId: offer.promisorId, beneficiaryId: offer.beneficiaryId, targetYear: offer.targetYear, commitment: offer.commitment },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function acceptPoliticalPledge(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
  config: GameConfig,
): CommandResult {
  if (!config.modules.politicsEnabled) {
    return { ok: false, error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled' }, state };
  }
  const phaseErr = checkPhase2NegotiationOpen(state, 'Political pledge signing');
  if (phaseErr) return phaseErr;

  const offer = state.politicalPledgeOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_ACCEPT', message: `Only counterparty "${offer.counterpartyId}" may sign` }, state };
  }

  const beneficiary = getOwnValue(state.players, offer.beneficiaryId)!;
  if (offer.consideration > 0 && getFreeCash(beneficiary) < offer.consideration) {
    const msg =
      offer.beneficiaryId === input.playerId
        ? `Beneficiary "${offer.beneficiaryId}" needs $${offer.consideration} free cash`
        : `Counterparty "${offer.beneficiaryId}" cannot cover consideration $${offer.consideration} for pledge "${offer.id}"`;
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: msg }, state };
  }

  const pledgeId = `plg-${offer.id}`;
  const pledge: PoliticalPledge = {
    id: pledgeId,
    offerId: offer.id,
    promisorId: offer.promisorId,
    beneficiaryId: offer.beneficiaryId,
    consideration: offer.consideration,
    breachPenaltyCash: offer.breachPenaltyCash,
    targetYear: offer.targetYear,
    commitment: { ...offer.commitment },
    status: 'active',
  };

  let next = state;
  const entries: LedgerEntry[] = [];
  if (offer.consideration > 0) {
    next = updatePlayer(next, offer.beneficiaryId, (p) => ({ ...p, cash: p.cash - offer.consideration }));
    next = updatePlayer(next, offer.promisorId, (p) => ({ ...p, cash: p.cash + offer.consideration }));
    const payE = appendLedger(next, {
      step: 'phase2_political_pledge',
      kind: 'political_pledge_penalty_paid',
      playerId: offer.beneficiaryId,
      cashDelta: -offer.consideration,
      detail: { pledgeId, consideration: true, to: offer.promisorId },
    });
    next = payE.state;
    entries.push(payE.entry);
    const recE = appendLedger(next, {
      step: 'phase2_political_pledge',
      kind: 'political_pledge_penalty_received',
      playerId: offer.promisorId,
      cashDelta: offer.consideration,
      detail: { pledgeId, consideration: true, from: offer.beneficiaryId },
    });
    next = recE.state;
    entries.push(recE.entry);
  }

  next = {
    ...next,
    politicalPledgeOffers: next.politicalPledgeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    politicalPledges: [...next.politicalPledges, pledge],
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.promisorId ||
      next.activeTerm?.mayorId === offer.beneficiaryId,
  };
  const signE = appendLedger(next, {
    step: 'phase2_political_pledge',
    kind: 'political_pledge_signed',
    playerId: input.playerId,
    detail: { pledgeId, offerId: offer.id, targetYear: offer.targetYear, commitment: offer.commitment },
  });
  next = signE.state;
  entries.push(signE.entry);
  return { ok: true, state: next, ledgerEntries: entries };
}

export function rejectPoliticalPledge(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Political pledge rejection');
  if (phaseErr) return phaseErr;
  const offer = state.politicalPledgeOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  const next: GameState = {
    ...state,
    politicalPledgeOffers: state.politicalPledgeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_political_pledge',
    kind: 'political_pledge_rejected',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelPoliticalPledge(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Political pledge cancellation');
  if (phaseErr) return phaseErr;
  const offer = state.politicalPledgeOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'POLITICAL_PLEDGE_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  const next: GameState = {
    ...state,
    politicalPledgeOffers: state.politicalPledgeOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_political_pledge',
    kind: 'political_pledge_cancelled',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

function isPoliticalPledgeFulfilled(state: GameState, pledge: PoliticalPledge): boolean {
  const y = pledge.targetYear;
  const c = pledge.commitment;
  switch (c.kind) {
    case 'vote_election_for':
      return state.electionBallots.some(
        (b) => b.year === y && b.voterId === pledge.promisorId && b.candidateId === c.candidateId,
      );
    case 'issue_decree':
      return state.mayorDecrees.some((d) => {
        if (d.year !== y || d.mayorId !== pledge.promisorId || d.decree.kind !== c.decreeKind) {
          return false;
        }
        if (c.targetType !== undefined && (d.decree.kind === 'subsidy' || d.decree.kind === 'inspection')) {
          if (d.decree.targetType !== c.targetType) return false;
          if (c.target !== undefined && d.decree.target !== c.target) return false;
        }
        return true;
      });
    case 'vote_veto':
      return state.mayorDecrees.some(
        (d) =>
          d.year === y &&
          d.vetoable &&
          Object.hasOwn(d.vetoVotes, pledge.promisorId) &&
          d.vetoVotes[pledge.promisorId] === c.approve,
      );
    case 'vote_no_confidence':
      return (
        Object.hasOwn(state.noConfidenceVotes, pledge.promisorId) &&
        state.noConfidenceVotes[pledge.promisorId] === c.approve
      );
    case 'vote_antitrust': {
      const defVotes = getOwnValue(state.antitrustVotes, c.defendantId);
      return Boolean(
        defVotes &&
          Object.hasOwn(defVotes, pledge.promisorId) &&
          defVotes[pledge.promisorId] === c.approve,
      );
    }
    case 'not_file_covert_against': {
      const violated = state.covertOrders.some((o) => {
        if (o.year !== y || o.playerId !== pledge.promisorId) return false;
        if (o.action.kind === 'security') return false;
        // Prefer the authoritative target captured when the covert order was filed (W7-R4)
        // so successful mayor removal or tile ownership changes before Step 8 cannot erase a breach.
        if (o.targetPlayerId !== undefined) {
          return o.targetPlayerId === c.targetPlayerId;
        }
        if (o.action.kind === 'antitrust') return o.action.defendantId === c.targetPlayerId;
        if (o.action.kind === 'strike') {
          const tile = state.tiles[o.action.tileIndex];
          return tile?.ownerCEO === c.targetPlayerId;
        }
        if (o.action.kind === 'audit' || o.action.kind === 'no_confidence') {
          return state.activeTerm?.mayorId === c.targetPlayerId;
        }
        return false;
      });
      return !violated;
    }
  }
}

/**
 * Evaluates due political pledges in Step 8 of targetYear.
 * Broken pledges are publicly disclosed, deduct 50 credit from the promisor (GDD Section 6),
 * and enforce any signed breachPenaltyCash transfer.
 */
export function settleStep8PoliticalPledges(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const due = state.politicalPledges.filter(
    (p) => p.status === 'active' && p.targetYear === state.year,
  );
  if (due.length === 0) return { state, entries: [] };

  let next = state;
  const entries: LedgerEntry[] = [];
  const updated = new Map<string, PoliticalPledge>(next.politicalPledges.map((p) => [p.id, p]));
  const newlyDisclosed: DisclosedBreachedPledge[] = [];

  for (const pledge of due) {
    const fulfilled = isPoliticalPledgeFulfilled(next, pledge);
    if (fulfilled) {
      updated.set(pledge.id, { ...pledge, status: 'fulfilled' });
      const okE = appendLedger(next, {
        step: 'step8_political_pledges',
        kind: 'political_pledge_fulfilled',
        playerId: pledge.promisorId,
        detail: { pledgeId: pledge.id, beneficiaryId: pledge.beneficiaryId, commitment: pledge.commitment },
      });
      next = okE.state;
      entries.push(okE.entry);
    } else {
      updated.set(pledge.id, { ...pledge, status: 'broken' });
      const promisor = getOwnValue(next.players, pledge.promisorId)!;
      const nextCredit = Math.max(
        config.players.minCreditScore,
        promisor.creditScore - POLITICAL_PLEDGE_BREACH_CREDIT_PENALTY,
      );
      const creditPenalty = promisor.creditScore - nextCredit;
      if (creditPenalty > 0) {
        next = updatePlayer(next, pledge.promisorId, (p) => ({ ...p, creditScore: nextCredit }));
        const credE = appendLedger(next, {
          step: 'step8_political_pledges',
          kind: 'credit_score_changed',
          playerId: pledge.promisorId,
          detail: {
            reason: 'broken_political_pledge',
            pledgeId: pledge.id,
            delta: -creditPenalty,
            creditScoreAfter: nextCredit,
          },
        });
        next = credE.state;
        entries.push(credE.entry);
      }

      if (pledge.breachPenaltyCash > 0) {
        next = updatePlayer(next, pledge.promisorId, (p) => ({ ...p, cash: p.cash - pledge.breachPenaltyCash }));
        next = updatePlayer(next, pledge.beneficiaryId, (p) => ({ ...p, cash: p.cash + pledge.breachPenaltyCash }));
        const payE = appendLedger(next, {
          step: 'step8_political_pledges',
          kind: 'political_pledge_penalty_paid',
          playerId: pledge.promisorId,
          cashDelta: -pledge.breachPenaltyCash,
          detail: { pledgeId: pledge.id, beneficiaryId: pledge.beneficiaryId, amount: pledge.breachPenaltyCash },
        });
        next = payE.state;
        entries.push(payE.entry);
        const recE = appendLedger(next, {
          step: 'step8_political_pledges',
          kind: 'political_pledge_penalty_received',
          playerId: pledge.beneficiaryId,
          cashDelta: pledge.breachPenaltyCash,
          detail: { pledgeId: pledge.id, promisorId: pledge.promisorId, amount: pledge.breachPenaltyCash },
        });
        next = recE.state;
        entries.push(recE.entry);
      }

      const disclosed: DisclosedBreachedPledge = {
        pledgeId: pledge.id,
        year: next.year,
        promisorId: pledge.promisorId,
        beneficiaryId: pledge.beneficiaryId,
        commitment: pledge.commitment,
        creditPenalty,
        cashPenalty: pledge.breachPenaltyCash,
      };
      newlyDisclosed.push(disclosed);

      // Public disclosure per GDD Section 6: "Disclose a broken political pledge and deduct 50 credit."
      const pubE = appendLedger(next, {
        step: 'step8_political_pledges',
        kind: 'political_pledge_broken',
        playerId: pledge.promisorId,
        detail: {
          pledgeId: pledge.id,
          promisorId: pledge.promisorId,
          beneficiaryId: pledge.beneficiaryId,
          commitment: pledge.commitment,
          creditPenalty,
          cashPenalty: pledge.breachPenaltyCash,
        },
      });
      next = pubE.state;
      entries.push(pubE.entry);
    }
  }

  next = {
    ...next,
    politicalPledges: next.politicalPledges.map((p) => updated.get(p.id) ?? p),
    disclosedBreachedPledges: [...next.disclosedBreachedPledges, ...newlyDisclosed],
  };
  return { state: next, entries };
}

// ============================================================================
// 5. PRIORITY SUPPLY CONTRACTS (GDD Section 4.1, 4.2, 6, 12)
// ============================================================================

export interface ProposeSupplyContractInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly supplierTileIndex: number;
  readonly recipientTileIndex: number;
  readonly quantity: number;
  readonly annualPrice: number;
  readonly shortfallPenaltyPerUnit?: number;
  readonly endYear: number;
}

export function areDistrictHubsConnected(
  state: GameState,
  districtA: DistrictId,
  districtB: DistrictId,
  config: GameConfig,
): boolean {
  if (districtA === districtB) return true;
  const hubAIdx = config.map.districts.find((d) => d.id === districtA)?.hubTile;
  const hubBIdx = config.map.districts.find((d) => d.id === districtB)?.hubTile;
  if (hubAIdx === undefined || hubBIdx === undefined) return false;
  return isTileOwned(state.tiles[hubAIdx]!) && isTileOwned(state.tiles[hubBIdx]!);
}

export function proposeSupplyContract(
  state: GameState,
  input: ProposeSupplyContractInput,
  config: GameConfig,
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Priority supply contract proposal');
  if (phaseErr) return phaseErr;

  if (!getOwnValue(state.players, input.proposerId) || !getOwnValue(state.players, input.counterpartyId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: 'Unknown supply contract party' }, state };
  }
  if (input.proposerId === input.counterpartyId) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PARTIES', message: 'Supply contract requires two distinct players' }, state };
  }
  if (!Number.isSafeInteger(input.supplierTileIndex) || !Number.isSafeInteger(input.recipientTileIndex)) {
    return { ok: false, error: { code: 'INVALID_TILE', message: 'Tile indices must be safe integers' }, state };
  }
  const supTile = state.tiles[input.supplierTileIndex];
  const recTile = state.tiles[input.recipientTileIndex];
  if (!supTile || supTile.kind !== 'buildable' || supTile.building?.type !== 'I' || supTile.ownerCEO === null) {
    return {
      ok: false,
      error: { code: 'INVALID_SUPPLIER_TILE', message: `Tile ${input.supplierTileIndex} must be an owned Industrial (I) factory` },
      state,
    };
  }
  if (!recTile || recTile.kind !== 'buildable' || recTile.building?.type !== 'C' || recTile.ownerCEO === null) {
    return {
      ok: false,
      error: { code: 'INVALID_RECIPIENT_TILE', message: `Tile ${input.recipientTileIndex} must be an owned Commercial (C) store` },
      state,
    };
  }

  const supplierPartyId = supTile.ownerCEO;
  const recipientPartyId = recTile.ownerCEO;
  const bilateralValid =
    (supplierPartyId === input.proposerId && recipientPartyId === input.counterpartyId) ||
    (supplierPartyId === input.counterpartyId && recipientPartyId === input.proposerId);
  if (!bilateralValid) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONTRACT_PARTIES',
        message: 'Supplier and recipient tile ownerCEOs must match proposer and counterparty',
      },
      state,
    };
  }

  if (!areDistrictHubsConnected(state, supTile.district!, recTile.district!, config)) {
    return {
      ok: false,
      error: {
        code: 'CROSS_DISTRICT_HUB_REQUIRED',
        message: `Cross-district supply contract (${supTile.district} -> ${recTile.district}) requires both district hubs to be active`,
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
    return { ok: false, error: { code: 'INVALID_QUANTITY', message: 'quantity must be a positive safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.annualPrice) || input.annualPrice < 0) {
    return { ok: false, error: { code: 'INVALID_CONTRACT_PRICE', message: 'annualPrice must be a non-negative safe integer' }, state };
  }
  const penaltyPerUnit = input.shortfallPenaltyPerUnit ?? 0;
  if (!Number.isSafeInteger(penaltyPerUnit) || penaltyPerUnit < 0) {
    return { ok: false, error: { code: 'INVALID_PENALTY', message: 'shortfallPenaltyPerUnit must be a non-negative safe integer' }, state };
  }
  if (!Number.isSafeInteger(input.endYear) || input.endYear < state.year || input.endYear > config.years.totalYears) {
    return { ok: false, error: { code: 'INVALID_TERM_YEAR', message: `endYear must be in [${state.year}, ${config.years.totalYears}]` }, state };
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.supplyContractOffers.filter(
      (o) => o.year === state.year && o.proposerId === input.proposerId && o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `supply-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: SupplyContractOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    supplierPartyId,
    recipientPartyId,
    supplierTileIndex: input.supplierTileIndex,
    recipientTileIndex: input.recipientTileIndex,
    quantity: input.quantity,
    annualPrice: normZero(input.annualPrice),
    shortfallPenaltyPerUnit: normZero(penaltyPerUnit),
    startYear: state.year,
    endYear: input.endYear,
    status: 'open',
  };

  const next: GameState = {
    ...state,
    supplyContractOffers: [...state.supplyContractOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_supply_contract',
    kind: 'supply_contract_proposed',
    playerId: input.proposerId,
    tileIndex: input.supplierTileIndex,
    detail: {
      offerId,
      supplierTileIndex: offer.supplierTileIndex,
      recipientTileIndex: offer.recipientTileIndex,
      quantity: offer.quantity,
      annualPrice: offer.annualPrice,
      shortfallPenaltyPerUnit: offer.shortfallPenaltyPerUnit,
      endYear: offer.endYear,
    },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function acceptSupplyContract(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
  config: GameConfig,
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Priority supply contract signing');
  if (phaseErr) return phaseErr;

  const offer = state.supplyContractOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_ACCEPT', message: `Only counterparty "${offer.counterpartyId}" may sign` }, state };
  }

  const supTile = state.tiles[offer.supplierTileIndex];
  const recTile = state.tiles[offer.recipientTileIndex];
  if (!supTile || supTile.building?.type !== 'I' || supTile.ownerCEO !== offer.supplierPartyId) {
    return { ok: false, error: { code: 'INVALID_SUPPLIER_TILE', message: `Supplier tile ${offer.supplierTileIndex} eligibility changed` }, state };
  }
  if (!recTile || recTile.building?.type !== 'C' || recTile.ownerCEO !== offer.recipientPartyId) {
    return { ok: false, error: { code: 'INVALID_RECIPIENT_TILE', message: `Recipient tile ${offer.recipientTileIndex} eligibility changed` }, state };
  }
  if (!areDistrictHubsConnected(state, supTile.district!, recTile.district!, config)) {
    return {
      ok: false,
      error: { code: 'CROSS_DISTRICT_HUB_REQUIRED', message: 'Cross-district supply contract requires both hubs active' },
      state,
    };
  }

  const contractId = `sup-${offer.id}`;
  const contract: SupplyContract = {
    id: contractId,
    offerId: offer.id,
    supplierPartyId: offer.supplierPartyId,
    recipientPartyId: offer.recipientPartyId,
    supplierTileIndex: offer.supplierTileIndex,
    recipientTileIndex: offer.recipientTileIndex,
    quantity: offer.quantity,
    annualPrice: offer.annualPrice,
    shortfallPenaltyPerUnit: offer.shortfallPenaltyPerUnit,
    startYear: state.year,
    endYear: offer.endYear,
    signedOrder: state.supplyContracts.length + 1,
    status: 'active',
  };

  const next: GameState = {
    ...state,
    supplyContractOffers: state.supplyContractOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    supplyContracts: [...state.supplyContracts, contract],
    financialCycleActive: true,
    mayorNegotiationStarted:
      state.mayorNegotiationStarted ||
      state.activeTerm?.mayorId === offer.supplierPartyId ||
      state.activeTerm?.mayorId === offer.recipientPartyId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_supply_contract',
    kind: 'supply_contract_signed',
    playerId: input.playerId,
    tileIndex: offer.supplierTileIndex,
    detail: {
      contractId,
      offerId: offer.id,
      supplierTileIndex: offer.supplierTileIndex,
      recipientTileIndex: offer.recipientTileIndex,
      quantity: offer.quantity,
      annualPrice: offer.annualPrice,
      shortfallPenaltyPerUnit: offer.shortfallPenaltyPerUnit,
      endYear: offer.endYear,
      signedOrder: contract.signedOrder,
    },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function rejectSupplyContract(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Priority supply contract rejection');
  if (phaseErr) return phaseErr;
  const offer = state.supplyContractOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  const next: GameState = {
    ...state,
    supplyContractOffers: state.supplyContractOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_supply_contract',
    kind: 'supply_contract_rejected',
    playerId: input.playerId,
    tileIndex: offer.supplierTileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelSupplyContract(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  const phaseErr = checkPhase2NegotiationOpen(state, 'Priority supply contract cancellation');
  if (phaseErr) return phaseErr;
  const offer = state.supplyContractOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_FOUND', message: `Offer "${input.offerId}" not found` }, state };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'SUPPLY_CONTRACT_OFFER_NOT_OPEN', message: `Offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_CONTRACT_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  const next: GameState = {
    ...state,
    supplyContractOffers: state.supplyContractOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
  };
  const entry = appendLedger(next, {
    step: 'phase2_supply_contract',
    kind: 'supply_contract_cancelled',
    playerId: input.playerId,
    tileIndex: offer.supplierTileIndex,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export type { BuildingType, DistrictId };
