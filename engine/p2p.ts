import { computePlayerMaxDebt } from './banking.ts';
import {
  applyActingCeoChange,
  resolveOwnerCeoDelegationTransition,
} from './construction.ts';
import { getEffectiveBaseRatePct } from './events.ts';
import { computeTileBookValue, isTileOwned } from './map.ts';
import {
  ceilRatio,
  floorRational,
  minRational,
  mulRational,
  rational,
  toSafeNumber,
} from './math.ts';
import {
  getAvailableUnpledgedShares,
  getOwnValue,
  getPlayerShares,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import { appendLedger, getFreeCash, updatePlayer, updateTile } from './state.ts';
import type {
  CommandResult,
  GameConfig,
  GameState,
  LedgerEntry,
  P2PLoan,
  P2PLoanOffer,
  PlayerId,
  PledgedShareLot,
} from './types.ts';

export const P2P_CONSTANTS = Object.freeze({
  bankerMinPrincipal: 200,
  bankerBonusNum: 10,
  bankerBonusDen: 100,
  bankerAnnualBonusCap: 200,
  eligibleRateCapSpreadPct: 4,
  cityCreditorMinInterest: 250,
  cityCreditorMinOpponents: 2,
  cityCreditorMinLoanPrincipal: 300,
});

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

function checkBorrowerPostPledgeDebtLimit(
  state: GameState,
  borrowerId: PlayerId,
  pledgedCollateral: readonly PledgedShareLot[],
  config: GameConfig,
):
  | { readonly ok: true; readonly postPledgeMaxDebt: number }
  | { readonly ok: false; readonly postPledgeMaxDebt: number; readonly borrowerDebt: number } {
  const borrower = getOwnValue(state.players, borrowerId)!;
  if (pledgedCollateral.length === 0 || borrower.bankDebt === 0) {
    return { ok: true, postPledgeMaxDebt: computePlayerMaxDebt(state, borrowerId, config) };
  }
  const syntheticLoan: P2PLoan = {
    id: '__pledge_check__',
    offerId: '__pledge_check__',
    lenderId: borrowerId,
    borrowerId,
    principal: 1,
    remainingPrincipal: 1,
    annualInterestRatePct: 0,
    originYear: state.year,
    maturityYear: state.year,
    pledgedCollateral,
    status: 'active',
    interestPaidTotal: 0,
    collateralSeized: false,
    residualUnpaidDebt: 0,
  };
  const candidateState: GameState = {
    ...state,
    p2pLoans: [...state.p2pLoans, syntheticLoan],
  };
  const postPledgeMaxDebt = computePlayerMaxDebt(candidateState, borrowerId, config);
  if (borrower.bankDebt > postPledgeMaxDebt) {
    return { ok: false, postPledgeMaxDebt, borrowerDebt: borrower.bankDebt };
  }
  return { ok: true, postPledgeMaxDebt };
}

export interface ProposeP2PLoanInput {
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly lenderId: PlayerId;
  readonly borrowerId: PlayerId;
  readonly principal: number;
  readonly annualInterestRatePct: number;
  readonly maturityYear: number;
  readonly pledgedCollateral?: readonly PledgedShareLot[];
}

/**
 * Proposes a private bilateral P2P loan during Phase 2 negotiation (GDD Section 6).
 * Validates ONLY the proposer's own private wallet/debt/pledge constraints so counterparties'
 * hidden cash, debt, or existing private pledges cannot be probed (AC16).
 */
export function proposeP2PLoan(
  state: GameState,
  input: ProposeP2PLoanInput,
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'P2P loan offers can only be proposed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 P2P loan negotiations',
      },
      state,
    };
  }

  const proposer = getOwnValue(state.players, input.proposerId);
  if (!proposer) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown proposer "${input.proposerId}"` }, state };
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
      error: { code: 'INVALID_LOAN_PARTIES', message: 'Cannot propose a P2P loan with yourself' },
      state,
    };
  }
  const bilateralValid =
    (input.lenderId === input.proposerId && input.borrowerId === input.counterpartyId) ||
    (input.lenderId === input.counterpartyId && input.borrowerId === input.proposerId);
  if (!bilateralValid) {
    return {
      ok: false,
      error: {
        code: 'INVALID_LOAN_PARTIES',
        message: 'lenderId and borrowerId must be the proposer and counterparty',
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.principal) || input.principal <= 0) {
    return {
      ok: false,
      error: { code: 'INVALID_LOAN_PRINCIPAL', message: 'principal must be a positive safe integer' },
      state,
    };
  }
  if (
    !Number.isSafeInteger(input.annualInterestRatePct) ||
    input.annualInterestRatePct < 0 ||
    input.annualInterestRatePct > 100
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INTEREST_RATE',
        message: 'annualInterestRatePct must be an integer in [0, 100]',
      },
      state,
    };
  }
  if (
    !Number.isSafeInteger(input.maturityYear) ||
    input.maturityYear < state.year ||
    input.maturityYear > config.years.totalYears
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_MATURITY_YEAR',
        message: `maturityYear must be within [${state.year}, ${config.years.totalYears}]`,
      },
      state,
    };
  }

  const rawCollateral = input.pledgedCollateral ?? [];
  const seenTiles = new Set<number>();
  const normalizedCollateral: PledgedShareLot[] = [];
  for (const lot of rawCollateral) {
    if (!Number.isSafeInteger(lot.tileIndex)) {
      return { ok: false, error: { code: 'INVALID_TILE', message: 'Collateral tileIndex must be a safe integer' }, state };
    }
    if (seenTiles.has(lot.tileIndex)) {
      return {
        ok: false,
        error: { code: 'DUPLICATE_COLLATERAL_TILE', message: `Duplicate collateral tile ${lot.tileIndex}` },
        state,
      };
    }
    seenTiles.add(lot.tileIndex);
    const tile = state.tiles[lot.tileIndex];
    if (!tile || tile.kind === 'corner' || !isTileOwned(tile)) {
      return {
        ok: false,
        error: { code: 'INVALID_COLLATERAL_TILE', message: `Tile ${lot.tileIndex} cannot be pledged as collateral` },
        state,
      };
    }
    if (!Number.isSafeInteger(lot.shareAmount) || lot.shareAmount <= 0) {
      return {
        ok: false,
        error: { code: 'INVALID_SHARE_AMOUNT', message: 'Collateral shareAmount must be a positive safe integer' },
        state,
      };
    }
    const owned = getPlayerShares(tile, input.borrowerId);
    if (owned < lot.shareAmount) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_COLLATERAL_SHARES',
          message: `Borrower "${input.borrowerId}" owns ${owned} shares on tile ${lot.tileIndex} (requested ${lot.shareAmount})`,
        },
        state,
      };
    }
    // Check borrower's private pledge availability ONLY when borrower is proposing (AC16).
    if (input.proposerId === input.borrowerId) {
      const avail = getAvailableUnpledgedShares(state, lot.tileIndex, input.borrowerId);
      if (avail < lot.shareAmount) {
        return {
          ok: false,
          error: {
            code: 'SHARES_ALREADY_ENCUMBERED',
            message: `Borrower "${input.borrowerId}" has only ${avail} unpledged unrestricted shares on tile ${lot.tileIndex}`,
          },
          state,
        };
      }
    }
    normalizedCollateral.push({ tileIndex: lot.tileIndex, shareAmount: lot.shareAmount });
  }
  normalizedCollateral.sort((a, b) => a.tileIndex - b.tileIndex);

  // Proposer-only private capacity checks (AC16).
  if (input.proposerId === input.lenderId && getFreeCash(proposer) < input.principal) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Lender "${input.lenderId}" needs $${input.principal} free cash (available $${getFreeCash(proposer)})`,
      },
      state,
    };
  }
  if (input.proposerId === input.borrowerId && normalizedCollateral.length > 0) {
    const debtCheck = checkBorrowerPostPledgeDebtLimit(
      state,
      input.borrowerId,
      normalizedCollateral,
      config,
    );
    if (!debtCheck.ok) {
      return {
        ok: false,
        error: {
          code: 'EXCEEDS_POST_PLEDGE_DEBT_LIMIT',
          message: `Bank debt $${debtCheck.borrowerDebt} would exceed post-pledge MaxDebt $${debtCheck.postPledgeMaxDebt}`,
        },
        state,
      };
    }
  }

  const propIdx = state.playerOrder.indexOf(input.proposerId);
  const cpIdx = state.playerOrder.indexOf(input.counterpartyId);
  const pairSeq =
    state.p2pLoanOffers.filter(
      (o) =>
        o.year === state.year &&
        o.proposerId === input.proposerId &&
        o.counterpartyId === input.counterpartyId,
    ).length + 1;
  const offerId = `p2ploan-y${state.year}-p${propIdx}-p${cpIdx}-${pairSeq}`;

  const offer: P2PLoanOffer = {
    id: offerId,
    year: state.year,
    proposerId: input.proposerId,
    counterpartyId: input.counterpartyId,
    lenderId: input.lenderId,
    borrowerId: input.borrowerId,
    principal: input.principal,
    annualInterestRatePct: normZero(input.annualInterestRatePct),
    maturityYear: input.maturityYear,
    pledgedCollateral: normalizedCollateral,
    status: 'open',
  };

  let next: GameState = {
    ...state,
    p2pLoanOffers: [...state.p2pLoanOffers, offer],
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.proposerId,
  };

  const entry = appendLedger(next, {
    step: 'phase2_p2p_loan',
    kind: 'p2p_loan_proposed',
    playerId: input.proposerId,
    detail: {
      offerId,
      counterpartyId: input.counterpartyId,
      lenderId: input.lenderId,
      borrowerId: input.borrowerId,
      principal: input.principal,
      annualInterestRatePct: offer.annualInterestRatePct,
      maturityYear: input.maturityYear,
      pledgedCollateral: normalizedCollateral,
    },
  });
  next = entry.state;

  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

/**
 * Accepts an open P2P loan offer atomically, re-checking lender cash, borrower unpledged shares
 * (preventing double-pledging), and borrower post-pledge bank MaxDebt (GDD Section 6).
 */
export function acceptP2PLoan(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
  config: GameConfig,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'P2P loans can only be accepted during Phase 2 of Year 1+' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before Phase 2 P2P loans' },
      state,
    };
  }
  if (!getOwnValue(state.players, input.playerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` }, state };
  }

  const offer = state.p2pLoanOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return {
      ok: false,
      error: {
        code: 'P2P_LOAN_OFFER_NOT_FOUND',
        message: `P2P loan offer "${input.offerId}" not found for year ${state.year}`,
      },
      state,
    };
  }
  if (offer.status !== 'open') {
    return {
      ok: false,
      error: { code: 'P2P_LOAN_OFFER_NOT_OPEN', message: `P2P loan offer "${input.offerId}" is ${offer.status}` },
      state,
    };
  }
  if (input.playerId !== offer.counterpartyId) {
    return {
      ok: false,
      error: {
        code: 'UNAUTHORIZED_LOAN_ACCEPT',
        message: `Only counterparty "${offer.counterpartyId}" may accept P2P loan offer "${offer.id}"`,
      },
      state,
    };
  }

  const lender = getOwnValue(state.players, offer.lenderId)!;
  if (getFreeCash(lender) < offer.principal) {
    const msg =
      offer.lenderId === input.playerId
        ? `Lender "${offer.lenderId}" needs $${offer.principal} free cash (available $${getFreeCash(lender)})`
        : `Counterparty "${offer.lenderId}" cannot fund the $${offer.principal} P2P loan "${offer.id}"`;
    return { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: msg }, state };
  }

  for (const lot of offer.pledgedCollateral) {
    const avail = getAvailableUnpledgedShares(state, lot.tileIndex, offer.borrowerId);
    if (avail < lot.shareAmount) {
      const msg =
        offer.borrowerId === input.playerId
          ? `Borrower "${offer.borrowerId}" has only ${avail} unpledged unrestricted shares on tile ${lot.tileIndex}`
          : `Counterparty "${offer.borrowerId}" cannot pledge the required shares on tile ${lot.tileIndex} for loan "${offer.id}"`;
      return { ok: false, error: { code: 'SHARES_ALREADY_ENCUMBERED', message: msg }, state };
    }
  }

  if (offer.pledgedCollateral.length > 0) {
    const debtCheck = checkBorrowerPostPledgeDebtLimit(
      state,
      offer.borrowerId,
      offer.pledgedCollateral,
      config,
    );
    if (!debtCheck.ok) {
      const msg =
        offer.borrowerId === input.playerId
          ? `Bank debt $${debtCheck.borrowerDebt} exceeds post-pledge MaxDebt $${debtCheck.postPledgeMaxDebt}`
          : `Counterparty "${offer.borrowerId}" cannot satisfy post-pledge bank debt limits for loan "${offer.id}"`;
      return { ok: false, error: { code: 'EXCEEDS_POST_PLEDGE_DEBT_LIMIT', message: msg }, state };
    }
  }

  const loanId = `loan-${offer.id}`;
  const loan: P2PLoan = {
    id: loanId,
    offerId: offer.id,
    lenderId: offer.lenderId,
    borrowerId: offer.borrowerId,
    principal: offer.principal,
    remainingPrincipal: offer.principal,
    annualInterestRatePct: offer.annualInterestRatePct,
    originYear: state.year,
    maturityYear: offer.maturityYear,
    pledgedCollateral: offer.pledgedCollateral.map((c) => ({ ...c })),
    status: 'active',
    interestPaidTotal: 0,
    collateralSeized: false,
    residualUnpaidDebt: 0,
  };

  let next = updatePlayer(state, offer.lenderId, (p) => ({
    ...p,
    cash: p.cash - offer.principal,
  }));
  next = updatePlayer(next, offer.borrowerId, (p) => ({
    ...p,
    cash: p.cash + offer.principal,
  }));
  next = {
    ...next,
    p2pLoanOffers: next.p2pLoanOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'accepted' as const } : o,
    ),
    p2pLoans: [...next.p2pLoans, loan],
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted ||
      next.activeTerm?.mayorId === offer.lenderId ||
      next.activeTerm?.mayorId === offer.borrowerId,
  };

  const entries: LedgerEntry[] = [];
  const disb = appendLedger(next, {
    step: 'phase2_p2p_loan',
    kind: 'p2p_loan_disbursed',
    playerId: offer.lenderId,
    cashDelta: -offer.principal,
    detail: {
      loanId,
      offerId: offer.id,
      borrowerId: offer.borrowerId,
      principal: offer.principal,
      annualInterestRatePct: offer.annualInterestRatePct,
      maturityYear: offer.maturityYear,
      pledgedCollateral: offer.pledgedCollateral,
    },
  });
  next = disb.state;
  entries.push(disb.entry);

  const recv = appendLedger(next, {
    step: 'phase2_p2p_loan',
    kind: 'p2p_loan_received',
    playerId: offer.borrowerId,
    cashDelta: offer.principal,
    detail: {
      loanId,
      offerId: offer.id,
      lenderId: offer.lenderId,
      principal: offer.principal,
      annualInterestRatePct: offer.annualInterestRatePct,
      maturityYear: offer.maturityYear,
      pledgedCollateral: offer.pledgedCollateral,
    },
  });
  next = recv.state;
  entries.push(recv.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function rejectP2PLoan(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return { ok: false, error: { code: 'INVALID_PHASE', message: 'P2P loans can only be rejected in Phase 2' }, state };
  }
  if (state.electionPending && !state.electionResolved) {
    return { ok: false, error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve first' }, state };
  }
  const offer = state.p2pLoanOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return {
      ok: false,
      error: { code: 'P2P_LOAN_OFFER_NOT_FOUND', message: `P2P loan offer "${input.offerId}" not found for year ${state.year}` },
      state,
    };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'P2P_LOAN_OFFER_NOT_OPEN', message: `P2P loan offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.counterpartyId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_LOAN_REJECT', message: `Only counterparty "${offer.counterpartyId}" may reject` }, state };
  }
  let next: GameState = {
    ...state,
    p2pLoanOffers: state.p2pLoanOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'rejected' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_p2p_loan',
    kind: 'p2p_loan_rejected',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

export function cancelP2PLoan(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly offerId: string },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return { ok: false, error: { code: 'INVALID_PHASE', message: 'P2P loans can only be cancelled in Phase 2' }, state };
  }
  if (state.electionPending && !state.electionResolved) {
    return { ok: false, error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve first' }, state };
  }
  const offer = state.p2pLoanOffers.find((o) => o.id === input.offerId && o.year === state.year);
  if (!offer || (input.playerId !== offer.proposerId && input.playerId !== offer.counterpartyId)) {
    return {
      ok: false,
      error: { code: 'P2P_LOAN_OFFER_NOT_FOUND', message: `P2P loan offer "${input.offerId}" not found for year ${state.year}` },
      state,
    };
  }
  if (offer.status !== 'open') {
    return { ok: false, error: { code: 'P2P_LOAN_OFFER_NOT_OPEN', message: `P2P loan offer "${offer.id}" is ${offer.status}` }, state };
  }
  if (input.playerId !== offer.proposerId) {
    return { ok: false, error: { code: 'UNAUTHORIZED_LOAN_CANCEL', message: `Only proposer "${offer.proposerId}" may cancel` }, state };
  }
  let next: GameState = {
    ...state,
    p2pLoanOffers: state.p2pLoanOffers.map((o) =>
      o.id === offer.id ? { ...o, status: 'cancelled' as const } : o,
    ),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === input.playerId,
  };
  const entry = appendLedger(next, {
    step: 'phase2_p2p_loan',
    kind: 'p2p_loan_cancelled',
    playerId: input.playerId,
    detail: { offerId: offer.id },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

/**
 * Voluntary Phase 2 principal repayment (partial or full) on an active P2P loan at 0 AP.
 * Paying remainingPrincipal down to 0 immediately marks the loan repaid and releases pledged collateral.
 */
export function repayP2PLoan(
  state: GameState,
  input: { readonly playerId: PlayerId; readonly loanId: string; readonly amount: number },
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Voluntary P2P repayments require Phase 2 of Year 1+' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return { ok: false, error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve first' }, state };
  }
  const borrower = getOwnValue(state.players, input.playerId);
  if (!borrower) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` }, state };
  }
  const loan = state.p2pLoans.find((l) => l.id === input.loanId);
  if (!loan || (loan.borrowerId !== input.playerId && loan.lenderId !== input.playerId)) {
    return { ok: false, error: { code: 'P2P_LOAN_NOT_FOUND', message: `P2P loan "${input.loanId}" not found` }, state };
  }
  if (loan.borrowerId !== input.playerId) {
    return {
      ok: false,
      error: { code: 'UNAUTHORIZED_LOAN_REPAY', message: `Only borrower "${loan.borrowerId}" may repay loan "${loan.id}"` },
      state,
    };
  }
  if (loan.status !== 'active' || loan.remainingPrincipal <= 0) {
    return {
      ok: false,
      error: { code: 'P2P_LOAN_NOT_ACTIVE', message: `P2P loan "${loan.id}" is ${loan.status}` },
      state,
    };
  }
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    return { ok: false, error: { code: 'INVALID_REPAY_AMOUNT', message: 'Repayment amount must be a positive safe integer' }, state };
  }
  if (input.amount > loan.remainingPrincipal) {
    return {
      ok: false,
      error: {
        code: 'EXCEEDS_P2P_PRINCIPAL',
        message: `Repayment $${input.amount} exceeds remaining P2P principal $${loan.remainingPrincipal}`,
      },
      state,
    };
  }
  if (getFreeCash(borrower) < input.amount) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Borrower "${input.playerId}" needs $${input.amount} free cash (available $${getFreeCash(borrower)})`,
      },
      state,
    };
  }

  const remainingAfter = loan.remainingPrincipal - input.amount;
  const nextStatus: P2PLoan['status'] = remainingAfter === 0 ? 'repaid' : 'active';

  let next = updatePlayer(state, loan.borrowerId, (p) => ({
    ...p,
    cash: p.cash - input.amount,
  }));
  next = updatePlayer(next, loan.lenderId, (p) => ({
    ...p,
    cash: p.cash + input.amount,
  }));
  next = {
    ...next,
    p2pLoans: next.p2pLoans.map((l) =>
      l.id === loan.id
        ? { ...l, remainingPrincipal: remainingAfter, status: nextStatus }
        : l,
    ),
    financialCycleActive: true,
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === loan.borrowerId,
  };

  const entries: LedgerEntry[] = [];
  const payEntry = appendLedger(next, {
    step: 'phase2_p2p_repay',
    kind: 'p2p_loan_repaid_voluntary',
    playerId: loan.borrowerId,
    cashDelta: -input.amount,
    detail: { loanId: loan.id, lenderId: loan.lenderId, amount: input.amount, remainingAfter, status: nextStatus },
  });
  next = payEntry.state;
  entries.push(payEntry.entry);

  const recvEntry = appendLedger(next, {
    step: 'phase2_p2p_repay',
    kind: 'p2p_loan_repayment_received',
    playerId: loan.lenderId,
    cashDelta: input.amount,
    detail: { loanId: loan.id, borrowerId: loan.borrowerId, amount: input.amount, remainingAfter, status: nextStatus },
  });
  next = recvEntry.state;
  entries.push(recvEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

/**
 * Step 8b settlement of active P2P loans (strictly AFTER Step 8a bank interest & credit rewards
 * so P2P receipts never retroactively affect bank credit eligibility — GDD Sections 6 & 9.8).
 * Handles timely interest & maturity principal, Banker 10% P2P bonus (<= $200/yr, principal >= $200),
 * City Creditor capped interest tracking (principal >= $300), and single non-duplicated collateral
 * enforcement on default.
 */
export function settleStep8P2PLoans(
  state: GameState,
  config: GameConfig,
  extraRateAdj = 0,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const activeLoans = state.p2pLoans
    .filter((l) => l.status === 'active' && l.remainingPrincipal > 0)
    .sort((a, b) =>
      a.originYear !== b.originYear
        ? a.originYear - b.originYear
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
    );

  if (activeLoans.length === 0) {
    return { state, entries: [] };
  }

  let next = state;
  const entries: LedgerEntry[] = [];
  const updatedLoanMap = new Map<string, P2PLoan>(next.p2pLoans.map((l) => [l.id, l]));

  const effectiveBaseRatePct = getEffectiveBaseRatePct(next, config, extraRateAdj);
  const eligibleCapRate = rational(
    effectiveBaseRatePct + P2P_CONSTANTS.eligibleRateCapSpreadPct,
    100,
  );

  for (const loan of activeLoans) {
    const borrower = getOwnValue(next.players, loan.borrowerId)!;
    const lender = getOwnValue(next.players, loan.lenderId)!;

    const principalBefore = loan.remainingPrincipal;
    const interestDue =
      loan.annualInterestRatePct > 0
        ? ceilRatio(principalBefore * loan.annualInterestRatePct, 100)
        : 0;
    const isMaturity =
      next.year >= loan.maturityYear || next.year >= config.years.totalYears;
    const principalDue = isMaturity ? principalBefore : 0;
    const totalDue = interestDue + principalDue;

    // Only treat a loan as defaulted when a positive scheduled payment is actually due (W7-R1).
    if (totalDue === 0 || borrower.cash >= totalDue) {
      // Timely full payment of due interest and maturity principal (or zero currently due).
      if (totalDue > 0) {
        next = updatePlayer(next, loan.borrowerId, (p) => ({
          ...p,
          cash: p.cash - totalDue,
        }));
        next = updatePlayer(next, loan.lenderId, (p) => ({
          ...p,
          cash: p.cash + totalDue,
        }));
        const paidEntry = appendLedger(next, {
          step: 'step8_p2p_settlement',
          kind: 'p2p_loan_step8_paid',
          playerId: loan.borrowerId,
          cashDelta: -totalDue,
          detail: {
            loanId: loan.id,
            lenderId: loan.lenderId,
            interestPaid: interestDue,
            principalPaid: principalDue,
            remainingPrincipalAfter: principalBefore - principalDue,
          },
        });
        next = paidEntry.state;
        entries.push(paidEntry.entry);

        const recvEntry = appendLedger(next, {
          step: 'step8_p2p_settlement',
          kind: 'p2p_loan_step8_received',
          playerId: loan.lenderId,
          cashDelta: totalDue,
          detail: {
            loanId: loan.id,
            borrowerId: loan.borrowerId,
            interestReceived: interestDue,
            principalReceived: principalDue,
            remainingPrincipalAfter: principalBefore - principalDue,
          },
        });
        next = recvEntry.state;
        entries.push(recvEntry.entry);
      }

      if (interestDue > 0) {
        const cappedInterestExact = minRational(
          rational(interestDue, 1),
          mulRational(rational(principalBefore, 1), eligibleCapRate),
        );
        const cappedInterestInt = toSafeNumber(
          floorRational(cappedInterestExact),
          `cappedP2PInterest(${loan.id})`,
        );

        // City Creditor objective tracking (GDD Section 10): principal >= $300 per qualifying loan.
        if (loan.principal >= P2P_CONSTANTS.cityCreditorMinLoanPrincipal) {
          next = updatePlayer(next, loan.lenderId, (p) => ({
            ...p,
            qualifyingP2PInterestCollected: p.qualifyingP2PInterestCollected + cappedInterestInt,
            qualifyingP2PBorrowers: p.qualifyingP2PBorrowers.includes(loan.borrowerId)
              ? p.qualifyingP2PBorrowers
              : [...p.qualifyingP2PBorrowers, loan.borrowerId],
          }));
        }

        // Banker role perk (GDD Section 10): 10% bonus on timely P2P interest (principal >= $200,
        // interest capped at base rate + 4pp, max $200/yr).
        const currentLender = getOwnValue(next.players, loan.lenderId)!;
        if (
          config.modules.rolesEnabled &&
          currentLender.role === 'banker' &&
          loan.principal >= P2P_CONSTANTS.bankerMinPrincipal
        ) {
          const rawBonus = toSafeNumber(
            floorRational(
              mulRational(
                rational(P2P_CONSTANTS.bankerBonusNum, P2P_CONSTANTS.bankerBonusDen),
                cappedInterestExact,
              ),
            ),
            `bankerP2PBonus(${loan.id})`,
          );
          const remainingCap = Math.max(
            0,
            P2P_CONSTANTS.bankerAnnualBonusCap - currentLender.bankerP2PBonusThisYear,
          );
          const bonus = Math.min(rawBonus, remainingCap);
          if (bonus > 0) {
            next = updatePlayer(next, loan.lenderId, (p) => ({
              ...p,
              cash: p.cash + bonus,
              bankerP2PBonusThisYear: p.bankerP2PBonusThisYear + bonus,
            }));
            const bonusEntry = appendLedger(next, {
              step: 'step8_p2p_settlement',
              kind: 'banker_p2p_bonus_paid',
              playerId: loan.lenderId,
              cashDelta: bonus,
              detail: {
                loanId: loan.id,
                borrowerId: loan.borrowerId,
                interestPaid: interestDue,
                cappedInterest: cappedInterestInt,
                bonusPaid: bonus,
                annualBonusTotalAfter: currentLender.bankerP2PBonusThisYear + bonus,
              },
            });
            next = bonusEntry.state;
            entries.push(bonusEntry.entry);
          }
        }
      }

      const remainingAfter = principalBefore - principalDue;
      updatedLoanMap.set(loan.id, {
        ...loan,
        remainingPrincipal: remainingAfter,
        interestPaidTotal: loan.interestPaidTotal + interestDue,
        status: remainingAfter === 0 ? 'repaid' : 'active',
      });
      void lender;
    } else {
      // Default: borrower lacks cash to cover scheduled P2P payment.
      // Pay available positive cash first, then enforce pledged collateral ONCE (never twice in Step 10b).
      const cashPaid = Math.max(0, Math.min(borrower.cash, totalDue));
      const interestPaid = Math.min(cashPaid, interestDue);
      const principalPaid = cashPaid - interestPaid;

      if (cashPaid > 0) {
        next = updatePlayer(next, loan.borrowerId, (p) => ({
          ...p,
          cash: p.cash - cashPaid,
        }));
        next = updatePlayer(next, loan.lenderId, (p) => ({
          ...p,
          cash: p.cash + cashPaid,
        }));
        const paidEntry = appendLedger(next, {
          step: 'step8_p2p_default',
          kind: 'p2p_loan_step8_paid',
          playerId: loan.borrowerId,
          cashDelta: -cashPaid,
          detail: {
            loanId: loan.id,
            lenderId: loan.lenderId,
            partialDefaultPayment: true,
            interestPaid,
            principalPaid,
          },
        });
        next = paidEntry.state;
        entries.push(paidEntry.entry);

        const recvEntry = appendLedger(next, {
          step: 'step8_p2p_default',
          kind: 'p2p_loan_step8_received',
          playerId: loan.lenderId,
          cashDelta: cashPaid,
          detail: {
            loanId: loan.id,
            borrowerId: loan.borrowerId,
            partialDefaultPayment: true,
            interestPaid,
            principalPaid,
          },
        });
        next = recvEntry.state;
        entries.push(recvEntry.entry);
      }

      // Entire unpaid principal + unpaid interest accelerates into default.
      const totalDefaultedClaim =
        interestDue - interestPaid + (principalBefore - principalPaid);

      let collateralBookTotal = 0;
      let seizedAny = false;

      if (!loan.collateralSeized && loan.pledgedCollateral.length > 0) {
        for (const lot of loan.pledgedCollateral) {
          const curTile = next.tiles[lot.tileIndex];
          if (!curTile || curTile.kind === 'corner' || curTile.totalShares <= 0) continue;
          const borrowerShares = getPlayerShares(curTile, loan.borrowerId);
          const transferShares = Math.min(lot.shareAmount, borrowerShares);
          if (transferShares <= 0) continue;

          seizedAny = true;
          const tileBook = computeTileBookValue(curTile, config);
          collateralBookTotal += toSafeNumber(
            floorRational(
              rational(BigInt(tileBook) * BigInt(transferShares), BigInt(curTile.totalShares)),
            ),
            `collateralBook(${loan.id},${lot.tileIndex})`,
          );

          const prevOwnerCEO = curTile.ownerCEO;
          const prevActingCEO = curTile.actingCEO;
          let nextOwnerCEO: PlayerId | null = prevOwnerCEO;

          next = updateTile(next, lot.tileIndex, (t) => {
            const merged: Record<PlayerId, number> = { ...t.shares };
            const rem = (getOwnValue(merged, loan.borrowerId) ?? 0) - transferShares;
            if (rem <= 0) delete merged[loan.borrowerId];
            else merged[loan.borrowerId] = rem;
            merged[loan.lenderId] = (getOwnValue(merged, loan.lenderId) ?? 0) + transferShares;
            const tentative = { ...t, shares: normalizeSharesRecord(merged) };
            nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
            return { ...tentative, ownerCEO: nextOwnerCEO };
          });

          const seizeEntry = appendLedger(next, {
            step: 'step8_p2p_default',
            kind: 'p2p_collateral_seized',
            playerId: loan.lenderId,
            tileIndex: lot.tileIndex,
            sharesDelta: transferShares,
            detail: {
              loanId: loan.id,
              borrowerId: loan.borrowerId,
              lenderId: loan.lenderId,
              sharesTransferred: transferShares,
              tileBookValue: tileBook,
            },
          });
          next = seizeEntry.state;
          entries.push(seizeEntry.entry);

          const p2pDelRes = resolveOwnerCeoDelegationTransition(
            next,
            lot.tileIndex,
            prevOwnerCEO,
            nextOwnerCEO,
            'step8_p2p_default',
            'p2p_foreclosure',
            config,
          );
          next = p2pDelRes.state;
          entries.push(...p2pDelRes.entries);
          const targetActingCEO = p2pDelRes.targetActingCeo;

          if (targetActingCEO !== prevActingCEO) {
            const actRes = applyActingCeoChange(
              next,
              lot.tileIndex,
              targetActingCEO,
              'step8_p2p_default',
            );
            next = actRes.state;
            entries.push(...actRes.entries);
          } else if (nextOwnerCEO !== prevOwnerCEO) {
            const ceoEntry = appendLedger(next, {
              step: 'step8_p2p_default',
              kind: 'ceo_changed',
              playerId: nextOwnerCEO,
              tileIndex: lot.tileIndex,
              detail: {
                previousOwnerCEO: prevOwnerCEO,
                nextOwnerCEO,
                previousActingCEO: prevActingCEO,
                nextActingCEO: prevActingCEO,
              },
            });
            next = ceoEntry.state;
            entries.push(ceoEntry.entry);
          }
        }
      }

      const residualUnpaid = Math.max(0, totalDefaultedClaim - collateralBookTotal);
      const nextStatus: P2PLoan['status'] = seizedAny
        ? 'defaulted_collateral_seized'
        : 'defaulted_written_off';

      const defEntry = appendLedger(next, {
        step: 'step8_p2p_default',
        kind: 'p2p_loan_defaulted',
        playerId: loan.borrowerId,
        detail: {
          loanId: loan.id,
          lenderId: loan.lenderId,
          cashPaid,
          totalDefaultedClaim,
          collateralBookTotal,
          residualUnpaidWrittenOff: residualUnpaid,
          status: nextStatus,
        },
      });
      next = defEntry.state;
      entries.push(defEntry.entry);

      updatedLoanMap.set(loan.id, {
        ...loan,
        remainingPrincipal: 0,
        interestPaidTotal: loan.interestPaidTotal + interestPaid,
        collateralSeized: true,
        residualUnpaidDebt: residualUnpaid,
        status: nextStatus,
      });
    }
  }

  next = {
    ...next,
    p2pLoans: next.p2pLoans.map((l) => updatedLoanMap.get(l.id) ?? l),
  };

  return { state: next, entries };
}
