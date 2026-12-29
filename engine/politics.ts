import { compareStandardTieBreak, getOwnValue } from './shares.ts';
import {
  EMPTY_POLICY_EFFECTS,
  appendLedger,
  getFreeCash,
  isRegularElectionYear,
  lockEscrow,
  releaseEscrow,
  resolveBoundConfig,
  updatePlayer,
} from './state.ts';
import type {
  CommandResult,
  ElectionBallotOrder,
  EmbezzlementRecord,
  GameConfig,
  GameState,
  LedgerEntry,
  MayorDecreeInput,
  MayorDecreeOrder,
  PlayerId,
  PolicyTarget,
  PoliticalTermState,
} from './types.ts';

export const POLITICS_CONSTANTS = Object.freeze({
  subsidyCost: 200,
  stimulusMaxBudgetNum: 40,
  stimulusMaxBudgetDen: 100,
  stimulusRecessionHeatThreshold: 500,
  embezzlementCapNum: 25,
  embezzlementCapDen: 100,
  embezzlementCapMax: 400,
  maxConsecutiveTerms: 2,
  supremeLeaderBudgetThreshold: 400,
  campaignSpendVoteUnit: 100,
});

/**
 * Exact integer square root floor(sqrt(n)) for non-negative safe integers using BigInt.
 */
export function integerSqrt(n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`integerSqrt requires a non-negative safe integer, got ${String(n)}`);
  }
  if (n < 2) return n;
  const target = BigInt(n);
  let x0 = target;
  let x1 = (x0 + 1n) >> 1n;
  while (x1 < x0) {
    x0 = x1;
    x1 = (x1 + target / x1) >> 1n;
  }
  return Number(x0);
}

export function getScheduledTermEndYear(year: number): number {
  if (year <= 6) return 6;
  if (year <= 9) return 9;
  return 12;
}

/**
 * Approval threshold > (N - 1) / 2 votes (2, 3, 3 for 4, 5, 6 players).
 */
export function getMajorityVoteThreshold(playerCount: number): number {
  return Math.floor((playerCount - 1) / 2) + 1;
}

function samePolicyTarget(a: PolicyTarget | null, b: PolicyTarget | null): boolean {
  if (a === null || b === null) return false;
  return a.targetType === b.targetType && a.target === b.target;
}

/**
 * Computes the set of floor(N / 2) lowest opening net-worth players from yearStartSnapshot
 * who receive +1 underdog vote in an election (GDD Section 7).
 */
export function getUnderdogVoterSet(state: GameState): ReadonlySet<PlayerId> {
  const count = Math.floor(state.playerOrder.length / 2);
  if (count <= 0) return new Set();
  const ordered = [...state.playerOrder].sort((a, b) =>
    compareStandardTieBreak(a, b, state.yearStartSnapshot, state.tieOrder),
  );
  return new Set(ordered.slice(0, count));
}

/**
 * Computes a single voter's exact total election votes per GDD Section 7:
 * 1 basic + park votes (ownerCEO) + underdog (+1 for lowest floor(N/2) opening net worth)
 * + floor(sqrt(campaignSpend / 100)) + Politician (+1) + restructuring extraVotes.
 */
export function computeVoterElectionWeight(
  state: GameState,
  voterId: PlayerId,
  campaignSpend: number,
  config: GameConfig,
  underdogSet?: ReadonlySet<PlayerId>,
): number {
  const player = getOwnValue(state.players, voterId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${voterId}`);
  }
  let votes = 1;

  for (const tile of state.tiles) {
    if (tile.ownerCEO === voterId && tile.building?.type === 'P') {
      votes += config.buildings.P.votes[tile.building.level - 1] ?? 0;
    }
  }

  const underdogs = underdogSet ?? getUnderdogVoterSet(state);
  if (underdogs.has(voterId)) {
    votes += 1;
  }

  if (campaignSpend > 0) {
    votes += integerSqrt(Math.floor(campaignSpend / POLITICS_CONSTANTS.campaignSpendVoteUnit));
  }

  if (config.modules.rolesEnabled && player.role === 'politician') {
    votes += 1;
  }

  votes += player.extraVotes;
  return votes;
}

/**
 * Reconciles publishedCityBudget to actualCityBudget once, leaving termOperatingBudgetDelta unchanged.
 */
export function reconcileCityBudgetOnce(
  state: GameState,
  step: string,
  reason: string,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const previousPublished = state.publishedCityBudget;
  const actual = state.actualCityBudget;
  const next: GameState = {
    ...state,
    publishedCityBudget: actual,
  };
  const appended = appendLedger(next, {
    step,
    kind: 'budget_reconciled',
    playerId: null,
    detail: {
      reason,
      publishedBefore: previousPublished,
      actualBudget: actual,
      publishedAfter: actual,
    },
  });
  return { state: appended.state, entries: [appended.entry] };
}

/**
 * Closes the currently active political term once, reconciles the city budget once,
 * evaluates Supreme Leader on a completed full term, archives the term, and resets
 * termOperatingBudgetDelta to 0 (GDD Section 7 & Section 10).
 */
export function closeActiveTerm(
  state: GameState,
  config: GameConfig,
  params: {
    readonly removedMidterm: boolean;
    readonly cityEconomicRevenue?: number;
    readonly step: string;
    readonly reason: string;
  },
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const term = state.activeTerm;
  if (term === null) {
    return { state, entries: [] };
  }

  const entries: LedgerEntry[] = [];
  let next = state;

  // Reconcile budget once before closing the books.
  const rec = reconcileCityBudgetOnce(next, params.step, params.reason);
  next = rec.state;
  entries.push(...rec.entries);

  const finalOperatingDelta = next.termOperatingBudgetDelta;
  const isFullTerm =
    !params.removedMidterm &&
    !term.isSpecialTerm &&
    term.startYear === term.scheduledEndYear - 2 &&
    next.year === term.scheduledEndYear;

  const revGrowth =
    params.cityEconomicRevenue !== undefined &&
    params.cityEconomicRevenue > term.baselineCityRevenue;
  const budgetGrowth = finalOperatingDelta >= POLITICS_CONSTANTS.supremeLeaderBudgetThreshold;
  const qualifiedForSupremeLeader = isFullTerm && !next.isRecession && (revGrowth || budgetGrowth);

  if (qualifiedForSupremeLeader) {
    next = updatePlayer(next, term.mayorId, (p) => ({
      ...p,
      supremeLeaderQualified: true,
    }));
  }

  const closedTerm: PoliticalTermState = {
    ...term,
    operatingBudgetDelta: finalOperatingDelta,
    closed: true,
    closedYear: next.year,
    removedMidterm: params.removedMidterm,
    qualifiedForSupremeLeader,
  };

  // Trigger a special election early next year on midterm removal, unless next year already has a regular election
  // or this is Year 12 (GDD Section 7 & Section 12).
  const scheduleSpecial =
    params.removedMidterm &&
    next.year < config.years.totalYears &&
    !isRegularElectionYear(next.year + 1);

  next = {
    ...next,
    activeTerm: null,
    completedTerms: [...next.completedTerms, closedTerm],
    termOperatingBudgetDelta: 0,
    pendingSpecialElection: next.pendingSpecialElection || scheduleSpecial,
  };

  const closeEntry = appendLedger(next, {
    step: params.step,
    kind: 'term_closed',
    playerId: term.mayorId,
    detail: {
      termId: term.termId,
      mayorId: term.mayorId,
      removedMidterm: params.removedMidterm,
      finalOperatingBudgetDelta: finalOperatingDelta,
      baselineCityRevenue: term.baselineCityRevenue,
      closingCityRevenue: params.cityEconomicRevenue ?? null,
      qualifiedForSupremeLeader,
      pendingSpecialElection: next.pendingSpecialElection,
    },
  });
  next = closeEntry.state;
  entries.push(closeEntry.entry);

  return { state: next, entries };
}

export function submitElectionBid(
  state: GameState,
  input: {
    readonly playerId: PlayerId;
    readonly candidateId: PlayerId;
    readonly campaignSpend: number;
  },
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
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Election ballots can only be submitted in Phase 2 of an election year' },
      state,
    };
  }
  if (!state.electionPending || state.electionResolved) {
    return {
      ok: false,
      error: { code: 'NO_ELECTION_PENDING', message: `No open election in year ${state.year}` },
      state,
    };
  }

  const voter = getOwnValue(state.players, input.playerId);
  if (!voter) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown voter "${input.playerId}"` }, state };
  }
  const candidate = getOwnValue(state.players, input.candidateId);
  if (!candidate) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown candidate "${input.candidateId}"` }, state };
  }
  if (candidate.consecutiveMayorTerms >= POLITICS_CONSTANTS.maxConsecutiveTerms) {
    return {
      ok: false,
      error: {
        code: 'MAYOR_TERM_LIMIT_REACHED',
        message: `Candidate "${input.candidateId}" has already served ${candidate.consecutiveMayorTerms} consecutive terms`,
      },
      state,
    };
  }

  const alreadyVoted = state.electionBallots.some(
    (b) => b.year === state.year && b.voterId === input.playerId,
  );
  if (alreadyVoted) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_ELECTION_BALLOT',
        message: `Player "${input.playerId}" has already submitted an election ballot in year ${state.year}`,
      },
      state,
    };
  }

  if (!Number.isSafeInteger(input.campaignSpend) || input.campaignSpend < 0) {
    return {
      ok: false,
      error: { code: 'INVALID_CAMPAIGN_SPEND', message: 'campaignSpend must be a non-negative safe integer' },
      state,
    };
  }
  if (input.campaignSpend > 0 && getFreeCash(voter) < input.campaignSpend) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${input.campaignSpend} free cash for campaign spending (available $${getFreeCash(voter)})`,
      },
      state,
    };
  }

  let next = state;
  const entries: LedgerEntry[] = [];
  const pIdx = state.playerOrder.indexOf(input.playerId);
  const seq =
    state.electionBallots.filter((b) => b.year === state.year && b.voterId === input.playerId)
      .length + 1;
  const ballotId = `ballot-y${state.year}-p${pIdx}-${seq}`;
  let holdId: string | null = null;

  if (input.campaignSpend > 0) {
    // Keep election ballots secret until resolve_election by locking campaignSpend in escrow.
    const locked = lockEscrow(next, {
      playerId: input.playerId,
      amount: input.campaignSpend,
      purpose: 'election_campaign',
      orderId: ballotId,
      step: 'phase1_election',
    });
    next = locked.state;
    holdId = locked.holdId;
    entries.push(locked.entry);
  }

  const ballot: ElectionBallotOrder = {
    year: state.year,
    voterId: input.playerId,
    candidateId: input.candidateId,
    campaignSpend: input.campaignSpend,
    holdId,
  };

  next = {
    ...next,
    electionBallots: [...next.electionBallots, ballot],
    financialCycleActive: true,
  };

  const ballotEntry = appendLedger(next, {
    step: 'phase1_election',
    kind: 'election_ballot_submitted',
    playerId: input.playerId,
    detail: {
      ballotId,
      candidateId: input.candidateId,
      campaignSpend: input.campaignSpend,
    },
  });
  next = ballotEntry.state;
  entries.push(ballotEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function resolveElection(
  state: GameState,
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
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Elections can only be resolved during Phase 2' },
      state,
    };
  }
  if (!state.electionPending || state.electionResolved) {
    return {
      ok: false,
      error: { code: 'NO_ELECTION_PENDING', message: `No open election in year ${state.year}` },
      state,
    };
  }

  const underdogSet = getUnderdogVoterSet(state);
  const ballotByVoter = new Map<PlayerId, ElectionBallotOrder>();
  for (const b of state.electionBallots) {
    if (b.year === state.year) {
      ballotByVoter.set(b.voterId, b);
    }
  }

  const eligibleCandidates = state.playerOrder.filter(
    (pid) => getOwnValue(state.players, pid)!.consecutiveMayorTerms < POLITICS_CONSTANTS.maxConsecutiveTerms,
  );
  if (eligibleCandidates.length === 0) {
    return {
      ok: false,
      error: { code: 'NO_ELIGIBLE_CANDIDATE', message: 'No eligible mayor candidate found' },
      state,
    };
  }

  const tallies = new Map<PlayerId, number>();
  for (const cand of eligibleCandidates) {
    tallies.set(cand, 0);
  }

  for (const voterId of state.playerOrder) {
    const ballot = ballotByVoter.get(voterId);
    const voterState = getOwnValue(state.players, voterId)!;
    // GDD Section 1: Disconnected players preserve any ballot submitted prior to disconnect,
    // and skip unsubmitted votes while absent (until Adaptive takes over).
    if (!ballot && voterState.connectionStatus === 'disconnected') continue;
    const spend = ballot ? ballot.campaignSpend : 0;
    const targetCandidate = ballot
      ? ballot.candidateId
      : eligibleCandidates.includes(voterId)
        ? voterId
        : null;
    if (targetCandidate === null || !tallies.has(targetCandidate)) continue;
    const weight = computeVoterElectionWeight(state, voterId, spend, config, underdogSet);
    tallies.set(targetCandidate, (tallies.get(targetCandidate) ?? 0) + weight);
  }

  const ranked = [...eligibleCandidates].sort((a, b) => {
    const diff = (tallies.get(b) ?? 0) - (tallies.get(a) ?? 0);
    if (diff !== 0) return diff;
    return compareStandardTieBreak(a, b, state.yearStartSnapshot, state.tieOrder);
  });

  const winnerId = ranked[0]!;
  let next = state;
  const entries: LedgerEntry[] = [];

  // Settle all escrowed campaign funds now that secret voting closes.
  // Campaign receipts add to actual & published city budgets, IGNORED by termOperatingBudgetDelta (AC14).
  let totalCampaignReceipts = 0;
  for (const voterId of state.playerOrder) {
    const ballot = ballotByVoter.get(voterId);
    if (!ballot || ballot.campaignSpend <= 0) continue;
    totalCampaignReceipts += ballot.campaignSpend;
    if (ballot.holdId !== null) {
      const rel = releaseEscrow(next, ballot.holdId, 'phase1_election', 'campaign_funds_settled');
      next = rel.state;
      entries.push(rel.entry);
    }
    next = updatePlayer(next, voterId, (p) => ({
      ...p,
      cash: p.cash - ballot.campaignSpend,
    }));
    next = {
      ...next,
      actualCityBudget: next.actualCityBudget + ballot.campaignSpend,
      publishedCityBudget: next.publishedCityBudget + ballot.campaignSpend,
    };
    const campEntry = appendLedger(next, {
      step: 'phase1_election',
      kind: 'campaign_funds_paid',
      playerId: voterId,
      cashDelta: -ballot.campaignSpend,
      detail: {
        amount: ballot.campaignSpend,
        candidateId: ballot.candidateId,
        actualCityBudgetAfter: next.actualCityBudget,
        publishedCityBudgetAfter: next.publishedCityBudget,
      },
    });
    next = campEntry.state;
    entries.push(campEntry.entry);
  }

  for (const pid of next.playerOrder) {
    next = updatePlayer(next, pid, (p) => ({
      ...p,
      extraVotes: 0,
      consecutiveMayorTerms: pid === winnerId ? p.consecutiveMayorTerms + 1 : 0,
    }));
  }

  const tallyRecord: Record<PlayerId, number> = {};
  for (const [k, v] of tallies.entries()) {
    tallyRecord[k] = v;
  }

  const termId = next.nextTermId;
  const isSpecialTerm = !isRegularElectionYear(next.year);
  const scheduledEndYear = getScheduledTermEndYear(next.year);
  const newTerm: PoliticalTermState = {
    termId,
    mayorId: winnerId,
    startYear: next.year,
    scheduledEndYear,
    isSpecialTerm,
    baselineCityRevenue: next.previousYearCityRevenue,
    operatingBudgetDelta: 0,
    embezzlementTotal: 0,
    auditedEmbezzlementTotal: 0,
    closed: false,
    closedYear: null,
    removedMidterm: false,
    qualifiedForSupremeLeader: false,
    mediaMogulInspected: false,
    mediaMogulSnapshot: null,
  };

  next = {
    ...next,
    electionPending: false,
    electionResolved: true,
    nextTermId: termId + 1,
    activeTerm: newTerm,
    termOperatingBudgetDelta: 0,
    financialCycleActive: true,
  };

  const elecEntry = appendLedger(next, {
    step: 'phase1_election',
    kind: 'election_resolved',
    playerId: winnerId,
    detail: {
      termId,
      winnerId,
      isSpecialTerm,
      scheduledEndYear,
      tallies: tallyRecord,
      totalCampaignReceipts,
    },
  });
  next = elecEntry.state;
  entries.push(elecEntry.entry);

  const openEntry = appendLedger(next, {
    step: 'phase1_election',
    kind: 'term_opened',
    playerId: winnerId,
    detail: {
      termId,
      mayorId: winnerId,
      startYear: next.year,
      scheduledEndYear,
      isSpecialTerm,
      baselineCityRevenue: newTerm.baselineCityRevenue,
    },
  });
  next = openEntry.state;
  entries.push(openEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export function issueMayorDecree(
  state: GameState,
  playerId: PlayerId,
  decree: MayorDecreeInput,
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
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Mayor decrees can only be issued in Phase 2' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before mayor decrees' },
      state,
    };
  }
  // Authorize sitting mayor BEFORE checking private timing flags such as mayorNegotiationStarted (W4-R6c).
  if (state.activeTerm === null || state.activeTerm.mayorId !== playerId) {
    return {
      ok: false,
      error: { code: 'NOT_SITTING_MAYOR', message: `Player "${playerId}" is not the sitting mayor` },
      state,
    };
  }
  if (state.vetoWindowClosed) {
    return {
      ok: false,
      error: { code: 'VETO_WINDOW_CLOSED', message: `Decree and veto window already closed for year ${state.year}` },
      state,
    };
  }
  if (state.publicDecreeWindowClosed || state.mayorNegotiationStarted) {
    return {
      ok: false,
      error: {
        code: 'DECREE_WINDOW_CLOSED',
        message: `Phase 1 decree window has already closed for year ${state.year}`,
      },
      state,
    };
  }

  const category: 'major' | 'minor' =
    decree.kind === 'subsidy' || decree.kind === 'inspection' || decree.kind === 'stimulus'
      ? 'major'
      : 'minor';

  const alreadyIssued = state.mayorDecrees.some(
    (d) => d.year === state.year && d.category === category,
  );
  if (alreadyIssued) {
    return {
      ok: false,
      error: {
        code: 'DECREE_CATEGORY_ALREADY_ISSUED',
        message: `Mayor already issued a ${category} decree in year ${state.year}`,
      },
      state,
    };
  }

  const activeTermId = state.activeTerm.termId;
  const reservedPublicSpend = state.mayorDecrees
    .filter((d) => d.year === state.year && d.status === 'pending_veto')
    .reduce((acc, d) => acc + d.reservedBudget, 0);
  const existingEmbThisYear = state.embezzlementLog
    .filter((r) => r.year === state.year && r.termId === activeTermId)
    .reduce((acc, r) => acc + r.amount, 0);
  // Available balance after already-enacted current-year embezzlement and pending public reserves.
  const availableBudget = Math.max(0, state.actualCityBudget - reservedPublicSpend);
  // Public spending priority base (GDD Section 7 & W4-R4): public spending reserves against actual
  // budget BEFORE current-year embezzlement (prior-year theft already reduced opening actual budget).
  const publicBudgetBase = Math.max(
    0,
    state.actualCityBudget + existingEmbThisYear - reservedPublicSpend,
  );

  if (decree.kind === 'embezzlement') {
    if (state.year >= config.years.totalYears) {
      return {
        ok: false,
        error: { code: 'EMBEZZLEMENT_BLOCKED_YEAR12', message: 'Embezzlement is unavailable in Year 12' },
        state,
      };
    }
    const cap = Math.min(
      Math.floor((availableBudget * POLITICS_CONSTANTS.embezzlementCapNum) / POLITICS_CONSTANTS.embezzlementCapDen),
      POLITICS_CONSTANTS.embezzlementCapMax,
    );
    if (!Number.isSafeInteger(decree.amount) || decree.amount <= 0 || decree.amount > cap) {
      return {
        ok: false,
        error: {
          code: 'EXCEEDS_EMBEZZLEMENT_CAP',
          message: `Embezzlement $${decree.amount} exceeds cap $${cap} (available actual budget $${availableBudget})`,
        },
        state,
      };
    }

    // Separate secret embezzlement sequence from public decrees so hidden theft never shifts
    // visible public decree IDs or sequence numbers (W4-R6b).
    const embSeq = state.embezzlementLog.filter((r) => r.year === state.year).length + 1;
    const decreeId = `emb-decree-y${state.year}-${embSeq}`;
    const embRecord: EmbezzlementRecord = {
      id: `emb-y${state.year}-${embSeq}`,
      termId: state.activeTerm.termId,
      year: state.year,
      mayorId: playerId,
      amount: decree.amount,
      audited: false,
    };
    const decreeOrder: MayorDecreeOrder = {
      id: decreeId,
      seq: embSeq,
      year: state.year,
      termId: state.activeTerm.termId,
      mayorId: playerId,
      category: 'minor',
      decree,
      reservedBudget: 0,
      vetoable: false,
      vetoVotes: {},
      status: 'enacted',
      actualSpend: decree.amount,
    };

    let next = updatePlayer(state, playerId, (p) => ({
      ...p,
      cash: p.cash + decree.amount,
    }));
    const nextTermDelta = next.termOperatingBudgetDelta - decree.amount;
    next = {
      ...next,
      actualCityBudget: next.actualCityBudget - decree.amount,
      // publishedCityBudget intentionally UNCHANGED until reconciliation!
      termOperatingBudgetDelta: nextTermDelta,
      activeTerm: {
        ...next.activeTerm!,
        operatingBudgetDelta: nextTermDelta,
        embezzlementTotal: next.activeTerm!.embezzlementTotal + decree.amount,
      },
      mayorDecrees: [...next.mayorDecrees, decreeOrder],
      embezzlementLog: [...next.embezzlementLog, embRecord],
      financialCycleActive: true,
    };

    const embEntry = appendLedger(next, {
      step: 'phase1_mayor_decree',
      kind: 'mayor_embezzled',
      playerId,
      cashDelta: decree.amount,
      detail: {
        decreeId,
        termId: state.activeTerm.termId,
        amount: decree.amount,
        actualCityBudgetAfter: next.actualCityBudget,
      },
    });
    return { ok: true, state: embEntry.state, ledgerEntries: [embEntry.entry] };
  }

  let reserved = 0;
  let normalizedDecree: MayorDecreeInput = decree;

  if (decree.kind === 'subsidy') {
    if (publicBudgetBase < POLITICS_CONSTANTS.subsidyCost) {
      return {
        ok: false,
        error: {
          code: 'INSUFFICIENT_CITY_BUDGET',
          message: `Subsidy requires $${POLITICS_CONSTANTS.subsidyCost} actual budget (available $${publicBudgetBase})`,
        },
        state,
      };
    }
    reserved = POLITICS_CONSTANTS.subsidyCost;
  } else if (decree.kind === 'inspection') {
    const target: PolicyTarget = { targetType: decree.targetType, target: decree.target };
    if (samePolicyTarget(state.lastInspectionTarget, target)) {
      return {
        ok: false,
        error: {
          code: 'CONSECUTIVE_INSPECTION_TARGET',
          message: `Inspection cannot target ${target.targetType}:${target.target} in consecutive years`,
        },
        state,
      };
    }
  } else if (decree.kind === 'stimulus') {
    const n = state.playerOrder.length;
    const maxBudget = Math.floor(
      (publicBudgetBase * POLITICS_CONSTANTS.stimulusMaxBudgetNum) /
        POLITICS_CONSTANTS.stimulusMaxBudgetDen,
    );
    if (!Number.isSafeInteger(decree.amount) || decree.amount <= 0) {
      return {
        ok: false,
        error: { code: 'INVALID_STIMULUS_AMOUNT', message: 'Stimulus amount must be a positive safe integer' },
        state,
      };
    }
    const perPlayer = Math.floor(decree.amount / n);
    const actualPayout = perPlayer * n;
    if (actualPayout <= 0) {
      return {
        ok: false,
        error: {
          code: 'INVALID_STIMULUS_AMOUNT',
          message: `Stimulus amount $${decree.amount} must provide at least $1 per player (${n} players)`,
        },
        state,
      };
    }
    if (actualPayout > maxBudget) {
      return {
        ok: false,
        error: {
          code: 'EXCEEDS_STIMULUS_LIMIT',
          message: `Stimulus payout $${actualPayout} exceeds 40% actual budget limit $${maxBudget}`,
        },
        state,
      };
    }
    reserved = actualPayout;
    normalizedDecree = { kind: 'stimulus', amount: actualPayout };
  } else if (decree.kind === 'rate_adjustment') {
    if (decree.deltaPct !== 2 && decree.deltaPct !== -2) {
      return {
        ok: false,
        error: { code: 'INVALID_RATE_ADJUSTMENT', message: 'Rate adjustment deltaPct must be +2 or -2' },
        state,
      };
    }
  }

  // Enforce simultaneous spending priority regardless of decree submission order (GDD Section 7 & W4-R4):
  // if the mayor already embezzled this year, verify that embezzlement still fits within the 25% cap
  // computed on actual budget AFTER reserving this public spending decree.
  if (reserved > 0 && existingEmbThisYear > 0) {
    const postReserveRemainder = Math.max(0, publicBudgetBase - reserved);
    const simultaneousEmbCap = Math.min(
      Math.floor(
        (postReserveRemainder * POLITICS_CONSTANTS.embezzlementCapNum) /
          POLITICS_CONSTANTS.embezzlementCapDen,
      ),
      POLITICS_CONSTANTS.embezzlementCapMax,
    );
    if (existingEmbThisYear > simultaneousEmbCap) {
      return {
        ok: false,
        error: {
          code: 'EXCEEDS_EMBEZZLEMENT_CAP',
          message: `Public spending reservation $${reserved} would leave embezzlement cap $${simultaneousEmbCap} below already-embezzled $${existingEmbThisYear}`,
        },
        state,
      };
    }
  }

  // Dedicated public decree sequence independent of secret embezzlement or ballots (W4-R6b).
  const pubSeq =
    state.mayorDecrees.filter(
      (d) => d.year === state.year && d.decree.kind !== 'embezzlement',
    ).length + 1;
  const decreeId = `decree-y${state.year}-${pubSeq}`;

  const order: MayorDecreeOrder = {
    id: decreeId,
    seq: pubSeq,
    year: state.year,
    termId: state.activeTerm.termId,
    mayorId: playerId,
    category,
    decree: normalizedDecree,
    reservedBudget: reserved,
    vetoable: true,
    vetoVotes: {},
    status: 'pending_veto',
    actualSpend: 0,
  };

  const next: GameState = {
    ...state,
    mayorDecrees: [...state.mayorDecrees, order],
    financialCycleActive: true,
  };

  const issuedEntry = appendLedger(next, {
    step: 'phase1_mayor_decree',
    kind: 'mayor_decree_issued',
    playerId,
    detail: {
      decreeId,
      termId: state.activeTerm.termId,
      category,
      kind: decree.kind,
      reservedBudget: reserved,
    },
  });
  return { ok: true, state: issuedEntry.state, ledgerEntries: [issuedEntry.entry] };
}

export function voteVeto(
  state: GameState,
  playerId: PlayerId,
  decreeId: string,
  approve: boolean,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  if (!bound.config.modules.politicsEnabled) {
    return {
      ok: false,
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Veto votes can only be cast in Phase 2' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before veto voting' },
      state,
    };
  }
  if (state.vetoWindowClosed) {
    return {
      ok: false,
      error: { code: 'VETO_WINDOW_CLOSED', message: `Veto window already closed for year ${state.year}` },
      state,
    };
  }
  if (!getOwnValue(state.players, playerId)) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` }, state };
  }
  const target = state.mayorDecrees.find(
    (d) => d.id === decreeId && d.year === state.year && d.status === 'pending_veto' && d.vetoable,
  );
  if (!target) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_DECREE', message: `No vetoable pending decree "${decreeId}" in year ${state.year}` },
      state,
    };
  }
  if (playerId === target.mayorId) {
    return {
      ok: false,
      error: { code: 'MAYOR_CANNOT_VETO', message: 'The sitting mayor cannot vote on a veto' },
      state,
    };
  }

  const next: GameState = {
    ...state,
    publicDecreeWindowClosed: true,
    mayorDecrees: state.mayorDecrees.map((d) =>
      d.id === decreeId ? { ...d, vetoVotes: { ...d.vetoVotes, [playerId]: approve } } : d,
    ),
  };
  const voteEntry = appendLedger(next, {
    step: 'phase2_veto_vote',
    kind: 'veto_vote_recorded',
    playerId,
    detail: { decreeId, approve },
  });
  return { ok: true, state: voteEntry.state, ledgerEntries: [voteEntry.entry] };
}

export function closeVetoWindow(
  state: GameState,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  if (!bound.config.modules.politicsEnabled) {
    return {
      ok: false,
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Veto window can only close in Phase 2' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before closing veto window' },
      state,
    };
  }
  if (state.vetoWindowClosed) {
    return {
      ok: false,
      error: { code: 'VETO_WINDOW_ALREADY_CLOSED', message: `Veto window already closed for year ${state.year}` },
      state,
    };
  }

  const threshold = getMajorityVoteThreshold(state.playerOrder.length);
  let next = state;
  const entries: LedgerEntry[] = [];
  const decreeMap = new Map<string, MayorDecreeOrder>(next.mayorDecrees.map((d) => [d.id, d]));

  let subsidyTarget = next.activePolicyEffects.subsidyTarget;
  let inspectionTarget = next.activePolicyEffects.inspectionTarget;
  let rateAdjustmentPct = next.activePolicyEffects.rateAdjustmentPct;
  let stimulusActualPayout = next.activePolicyEffects.stimulusActualPayout;
  let qualifyingStimulusInRecession = next.activePolicyEffects.qualifyingStimulusInRecession;
  let nextLastInspection = next.lastInspectionTarget;

  const pending = next.mayorDecrees.filter(
    (d) => d.year === next.year && d.status === 'pending_veto',
  );

  for (const order of pending) {
    const yesVotes = Object.values(order.vetoVotes).filter(Boolean).length;
    if (yesVotes >= threshold) {
      decreeMap.set(order.id, { ...order, status: 'vetoed', reservedBudget: 0, actualSpend: 0 });
      const vetoEntry = appendLedger(next, {
        step: 'phase2_veto_close',
        kind: 'mayor_decree_vetoed',
        playerId: order.mayorId,
        detail: { decreeId: order.id, kind: order.decree.kind, yesVotes, threshold },
      });
      next = vetoEntry.state;
      entries.push(vetoEntry.entry);
      continue;
    }

    // Decree survived veto -> enact!
    if (order.decree.kind === 'subsidy') {
      const cost = POLITICS_CONSTANTS.subsidyCost;
      const nextDelta = next.termOperatingBudgetDelta - cost;
      next = {
        ...next,
        actualCityBudget: next.actualCityBudget - cost,
        publishedCityBudget: next.publishedCityBudget - cost,
        termOperatingBudgetDelta: nextDelta,
        activeTerm: next.activeTerm
          ? { ...next.activeTerm, operatingBudgetDelta: nextDelta }
          : null,
      };
      subsidyTarget = { targetType: order.decree.targetType, target: order.decree.target };
      const payEntry = appendLedger(next, {
        step: 'phase2_veto_close',
        kind: 'decree_subsidy_paid',
        playerId: null,
        detail: { decreeId: order.id, amount: cost, target: subsidyTarget },
      });
      next = payEntry.state;
      entries.push(payEntry.entry);
      decreeMap.set(order.id, { ...order, status: 'enacted', reservedBudget: 0, actualSpend: cost });
    } else if (order.decree.kind === 'inspection') {
      inspectionTarget = { targetType: order.decree.targetType, target: order.decree.target };
      nextLastInspection = inspectionTarget;
      decreeMap.set(order.id, { ...order, status: 'enacted', reservedBudget: 0, actualSpend: 0 });
    } else if (order.decree.kind === 'stimulus') {
      const n = next.playerOrder.length;
      const perPlayer = Math.floor(order.decree.amount / n);
      const actualPayout = perPlayer * n;
      const nextDelta = next.termOperatingBudgetDelta - actualPayout;
      next = {
        ...next,
        actualCityBudget: next.actualCityBudget - actualPayout,
        publishedCityBudget: next.publishedCityBudget - actualPayout,
        termOperatingBudgetDelta: nextDelta,
        activeTerm: next.activeTerm
          ? { ...next.activeTerm, operatingBudgetDelta: nextDelta }
          : null,
      };
      const budgetEntry = appendLedger(next, {
        step: 'phase2_veto_close',
        kind: 'decree_stimulus_paid',
        playerId: null,
        detail: { decreeId: order.id, actualPayout, perPlayer },
      });
      next = budgetEntry.state;
      entries.push(budgetEntry.entry);

      for (const pid of next.playerOrder) {
        next = updatePlayer(next, pid, (p) => ({
          ...p,
          cash: p.cash + perPlayer,
        }));
        const pEntry = appendLedger(next, {
          step: 'phase2_veto_close',
          kind: 'mayor_decree_enacted',
          playerId: pid,
          cashDelta: perPlayer,
          detail: { decreeId: order.id, kind: 'stimulus', perPlayer },
        });
        next = pEntry.state;
        entries.push(pEntry.entry);
      }

      stimulusActualPayout = actualPayout;
      qualifyingStimulusInRecession =
        next.isRecession && actualPayout >= POLITICS_CONSTANTS.stimulusRecessionHeatThreshold;
      decreeMap.set(order.id, {
        ...order,
        status: 'enacted',
        reservedBudget: 0,
        actualSpend: actualPayout,
      });
    } else if (order.decree.kind === 'rate_adjustment') {
      rateAdjustmentPct = order.decree.deltaPct;
      decreeMap.set(order.id, { ...order, status: 'enacted', reservedBudget: 0, actualSpend: 0 });
    }

    if (order.decree.kind !== 'stimulus') {
      const enactEntry = appendLedger(next, {
        step: 'phase2_veto_close',
        kind: 'mayor_decree_enacted',
        playerId: order.mayorId,
        detail: { decreeId: order.id, kind: order.decree.kind, yesVotes, threshold },
      });
      next = enactEntry.state;
      entries.push(enactEntry.entry);
    }
  }

  next = {
    ...next,
    publicDecreeWindowClosed: true,
    vetoWindowClosed: true,
    lastInspectionTarget: nextLastInspection,
    activePolicyEffects: {
      subsidyTarget,
      inspectionTarget,
      rateAdjustmentPct,
      stimulusActualPayout,
      qualifyingStimulusInRecession,
    },
    mayorDecrees: next.mayorDecrees.map((d) => decreeMap.get(d.id) ?? d),
  };

  return { ok: true, state: next, ledgerEntries: entries };
}

export function inspectEmbezzlementLog(
  state: GameState,
  playerId: PlayerId,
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
      error: { code: 'POLITICS_DISABLED', message: 'Politics module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Embezzlement log inspection requires Phase 2' },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: { code: 'ELECTION_PENDING', message: 'Phase 1 election must resolve before inspecting embezzlement logs' },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return { ok: false, error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` }, state };
  }
  if (!config.modules.rolesEnabled || player.role !== 'media_mogul') {
    return {
      ok: false,
      error: { code: 'NOT_MEDIA_MOGUL', message: 'Only the Media Mogul may privately inspect the embezzlement log for free' },
      state,
    };
  }
  if (state.activeTerm === null) {
    return {
      ok: false,
      error: { code: 'NO_ACTIVE_MAYOR', message: 'No active term exists to inspect' },
      state,
    };
  }
  if (state.activeTerm.mediaMogulInspected) {
    return {
      ok: false,
      error: { code: 'INSPECTION_ALREADY_USED', message: 'Media Mogul free inspection was already used this term' },
      state,
    };
  }

  // Capture a frozen point-in-time snapshot of the term's embezzlement log at inspection time (W4-R8).
  const frozenSnapshot = state.embezzlementLog
    .filter((rec) => rec.termId === state.activeTerm!.termId)
    .map((rec) => ({ ...rec }));

  const next: GameState = {
    ...state,
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm.mayorId === playerId,
    activeTerm: {
      ...state.activeTerm,
      mediaMogulInspected: true,
      mediaMogulSnapshot: frozenSnapshot,
    },
  };
  const entry = appendLedger(next, {
    step: 'phase2_media_mogul_inspect',
    kind: 'embezzlement_log_inspected',
    playerId,
    detail: { termId: state.activeTerm.termId },
  });
  return { ok: true, state: entry.state, ledgerEntries: [entry.entry] };
}

/**
 * Ensures any open election and veto window are closed before Phase 2 locks.
 * Emits zero ledger entries when politics is disabled or no open items exist.
 */
export function finalizePhase2PoliticsBeforeLock(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (!config.modules.politicsEnabled) {
    return { state, entries: [] };
  }
  let next = state;
  const entries: LedgerEntry[] = [];

  if (next.electionPending && !next.electionResolved) {
    const elec = resolveElection(next);
    if (elec.ok) {
      next = elec.state;
      entries.push(...elec.ledgerEntries);
    }
  }

  const hasPendingDecrees = next.mayorDecrees.some(
    (d) => d.year === next.year && d.status === 'pending_veto',
  );
  if (!next.vetoWindowClosed && hasPendingDecrees) {
    const closed = closeVetoWindow(next);
    if (closed.ok) {
      next = closed.state;
      entries.push(...closed.ledgerEntries);
    }
  } else if (!next.vetoWindowClosed && next.activeTerm !== null) {
    next = { ...next, publicDecreeWindowClosed: true, vetoWindowClosed: true };
  }

  return { state: next, entries };
}

export { EMPTY_POLICY_EFFECTS };
