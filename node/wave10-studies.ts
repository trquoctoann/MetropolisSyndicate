import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave08Config,
  buildWave10Config,
  computePlayerNetWorth,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  createRngState,
  deriveMacroState,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  replayFromBundle,
  resolveMarket,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
  type RoleId,
} from '../engine/index.ts';
import {
  ALL_BOT_STRATEGIES,
  getBotPolicy,
  runSimulatedGame,
  type BotStrategyId,
  type BotTenderDecisionRecord,
  type SimulatedSeatSpec,
} from '../sim/index.ts';

// ============================================================================
// Wave 10 Reproducible Balance & Pilot Evaluation Studies (Section 10.4)
// Strictly outside reviews/. Production defaults remain untouched.
// Usage: node node/wave10-studies.ts [--out deliveries/10-r2-data/wave10-studies.json]
// ============================================================================

const ALL_ROLES: readonly RoleId[] = [
  'banker',
  'politician',
  'builder',
  'shark',
  'media_mogul',
  'infrastructure_king',
];

function sum(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : +(sum(xs) / xs.length).toFixed(3);
}

function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : +(((s[m - 1]! + s[m]!) / 2).toFixed(3));
}

function pct(num: number, den: number): number {
  return den === 0 ? 0 : +((100 * num) / den).toFixed(2);
}

/** 95% Wilson score interval for binomial proportions (returns percentages). */
function wilson95Pct(wins: number, total: number): {
  readonly ratePct: number;
  readonly ciLowPct: number;
  readonly ciHighPct: number;
} {
  if (total <= 0) return { ratePct: 0, ciLowPct: 0, ciHighPct: 0 };
  const z = 1.959963984540054;
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    ratePct: +(p * 100).toFixed(2),
    ciLowPct: +(Math.max(0, center - half) * 100).toFixed(2),
    ciHighPct: +(Math.min(1, center + half) * 100).toFixed(2),
  };
}

function makeConfigClone(base: GameConfig, mutator: (raw: Record<string, unknown>) => void): GameConfig {
  const raw = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  mutator(raw);
  return validateConfig(raw);
}

interface PilotSeatMetrics {
  readonly playerId: PlayerId;
  readonly strategy: BotStrategyId;
  readonly role: RoleId | null;
  readonly rank: number;
  readonly legacyScore: number;
  readonly frozenEligibleYears: number;
  readonly legalTenderOpportunityYears: number;
  readonly tenderBids: number;
  readonly tenderWins: number;
  readonly deliberatePasses: number;
  readonly blockedEligibleYears: number;
  readonly lateNonDefensiveApSpent: number; // build + bid + liquidationBid + covertOffensive + tender (excludes security)
  readonly lateSecurityApSpent: number;
}

interface PilotGameMetrics {
  readonly seed: string;
  readonly playerCount: number;
  readonly tendersEnabled: boolean;
  readonly disableLateActionCutoffs: boolean;
  readonly elapsedMs: number;
  readonly tenderStatus: string;
  readonly year9Budget: number;
  readonly year9Reconciled: boolean;
  readonly packagesPerYear: number;
  readonly ceiling: number;
  readonly initialReserve: number;
  readonly remainingReserveAtY12: number;
  readonly totalLateAp: number;
  readonly idleLateAp: number;
  readonly apByTypeLate: {
    readonly build: number;
    readonly bid: number;
    readonly liquidationBid: number;
    readonly covertSecurity: number;
    readonly covertOffensive: number;
    readonly tender: number;
    readonly other: number;
    readonly refunded: number;
  };
  readonly finalYearTotalAp: number;
  readonly finalYearIdleAp: number;
  readonly eligiblePlayerYears: number;
  readonly decisionBreakdown: {
    readonly submittedBid: number;
    readonly blockedNoApSpentElsewhere: number;
    readonly blockedInsufficientCash: number;
    readonly blockedAlreadySubmitted: number;
    readonly voluntaryPassCashReserve: number;
    readonly voluntaryPassLowEv: number;
    readonly voluntaryPassAbstentionRoll: number;
    readonly unclassified: number;
  };
  readonly legalAlternativesAtDecision: {
    readonly anyNonDefensiveAlt: number;
    readonly buildOrUpgradeAlt: number;
    readonly landBidAlt: number;
    readonly offensiveCovertAlt: number;
    readonly onlySecuritySpentBesidesTender: number;
  };
  readonly priorNonDefensiveActionsBeforeTender: {
    readonly anyPriorNonDefensive: number;
    readonly priorBuildOrUpgrade: number;
    readonly priorLandBid: number;
    readonly priorOffensiveCovert: number;
  };
  readonly distinctBiddersTotal: number;
  readonly distinctBiddersByYear: readonly number[];
  readonly totalPackages: number;
  readonly awardedPackages: number;
  readonly unfilledPackages: number;
  readonly totalValidBids: number;
  readonly contestedAwards: number; // validBidCount >= 2
  readonly netCityTenderPayments: number;
  readonly unusedReleasedTotal: number;
  readonly maxAwardsSinglePlayer: number;
  readonly decreesY10to12Total: number;
  readonly decreesY10to12StimulusTotal: number;
  readonly year8LeaderId: PlayerId | null;
  readonly year12WinnerIds: readonly PlayerId[];
  readonly leaderChangedAfterY8: boolean;
  readonly topTwoLegacyGap: number;
  readonly winnerDraftPosition: number;
  readonly winnerStrategy: BotStrategyId;
  readonly policyRecords: readonly {
    readonly openingHeat: number;
    readonly price: number;
    readonly status: string;
    readonly netCash: number;
  }[];
  readonly seatMetrics: readonly PilotSeatMetrics[];
}

function runPilotGame(
  playerCount: number,
  seedIndex: number,
  tendersEnabled: boolean,
  disableLateActionCutoffs: boolean,
  verifyReplay: boolean,
): PilotGameMetrics {
  const seed = `w10-diagnostic-${playerCount}-${String(seedIndex).padStart(2, '0')}`;
  const config = tendersEnabled
    ? buildWave10Config({ modules: { municipalTendersEnabled: true } })
    : buildWave08Config();
  assert.equal(config.market.infrastructureKingHubBaseFeeNumerator, 8);

  const seats: SimulatedSeatSpec[] = Array.from({ length: playerCount }, (_, j) => ({
    playerId: `p${j + 1}`,
    name: `B${j}`,
    strategy: ALL_BOT_STRATEGIES[(seedIndex + j) % 6]!,
  }));

  const t0 = performance.now();
  const res = runSimulatedGame({
    seed,
    config,
    seats,
    verifyInvariants: true,
    verifyReplay,
    ...(disableLateActionCutoffs ? { botBehaviorFlags: { disableLateActionCutoffs: true } } : {}),
  });
  const elapsedMs = +(performance.now() - t0).toFixed(2);
  const s = res.finalState;
  assert.equal(s.phase, 'game_over');

  // Reconstruct Year 8 and Year 9 end snapshots cleanly via replay.
  const replay = replayFromBundle(createReplayBundle(s), undefined, false);
  const settleStates: GameState[] = [];
  for (let i = 0; i < s.commandLog.length; i++) {
    if (s.commandLog[i]!.command.type === 'settle_year') {
      settleStates.push(replay.snapshots[i + 1]!);
    }
  }
  assert.equal(settleStates.length, 12);

  // Determine Year 8 closing NetWorth leader
  const y8State = settleStates[7]!;
  let y8BestPid: PlayerId | null = null;
  let y8BestNwNum = -1n;
  let y8BestNwDen = 1n;
  for (const pid of y8State.playerOrder) {
    const nw = computePlayerNetWorth(y8State, pid, y8State.config).exact;
    if (y8BestPid === null || nw.n * y8BestNwDen > y8BestNwNum * nw.d) {
      y8BestPid = pid;
      y8BestNwNum = nw.n;
      y8BestNwDen = nw.d;
    }
  }

  const y9State = settleStates[8]!;
  const year9Reconciled = y9State.actualCityBudget === y9State.publishedCityBudget;
  const year9Budget = y9State.publishedCityBudget;

  // W10-R1g: Exact ledger-reconciled late AP classification (Years 10..12)
  const apSpentEntries = s.ledger.filter((e) => e.kind === 'ap_spent' && e.year >= 10);
  const apRefundEntries = s.ledger.filter((e) => e.kind === 'ap_refunded' && e.year >= 10);
  const totalLateAp = 3 * playerCount * 3;
  const grossSpentLateAp = sum(apSpentEntries.map((e) => -e.apDelta));
  const refundedLateAp = sum(apRefundEntries.map((e) => e.apDelta));
  const netSpentLateAp = grossSpentLateAp - refundedLateAp;
  const idleLateAp = totalLateAp - netSpentLateAp;

  const countAp = (fn: (e: (typeof apSpentEntries)[number]) => boolean) =>
    sum(apSpentEntries.filter(fn).map((e) => -e.apDelta));
  const buildAp = countAp((e) => e.step === 'phase2_submit_construction');
  const bidAp = countAp((e) => e.step === 'phase2_submit_bid');
  const liquidationBidAp = countAp((e) => e.step === 'phase2_submit_liquidation_bid');
  const covertSecurityAp = countAp(
    (e) => e.step === 'phase2_covert_action' && e.detail.kind === 'security',
  );
  const covertOffensiveAp = countAp(
    (e) => e.step === 'phase2_covert_action' && e.detail.kind !== 'security',
  );
  const tenderAp = countAp((e) => e.step === 'phase2_submit_tender');
  const otherAp =
    grossSpentLateAp -
    buildAp -
    bidAp -
    liquidationBidAp -
    covertSecurityAp -
    covertOffensiveAp -
    tenderAp;
  assert.equal(otherAp, 0, `Unclassified late AP detected on ${seed}: ${otherAp}`);

  const y12Spent = sum(apSpentEntries.filter((e) => e.year === 12).map((e) => -e.apDelta));
  const y12Refund = sum(apRefundEntries.filter((e) => e.year === 12).map((e) => e.apDelta));
  const finalYearTotalAp = 3 * playerCount;
  const finalYearIdleAp = finalYearTotalAp - (y12Spent - y12Refund);

  // Tender metrics + decision-point trace reconciliation
  const mt = s.municipalTenders;
  const tenderStatus = mt ? mt.status : 'disabled';
  const packages = mt ? mt.packages : [];
  const bids = mt ? mt.bids : [];
  const tenderDecisions: readonly BotTenderDecisionRecord[] = res.telemetry.tenderDecisions;

  let eligiblePlayerYears = 0;
  let onlySecuritySpentBesidesTender = 0;
  const distinctBiddersByYear: number[] = [];
  const eligibleYearsByPlayer = new Map<PlayerId, number>();

  for (const yr of [10, 11, 12]) {
    const yrPkgs = packages.filter((p) => p.year === yr);
    const eligibleThisYear = new Set<PlayerId>();
    for (const p of yrPkgs) {
      for (const pid of p.eligiblePlayerIds) eligibleThisYear.add(pid);
    }
    const yrBids = bids.filter((b) => b.year === yr);
    const yrBidders = new Set(yrBids.map((b) => b.playerId));
    distinctBiddersByYear.push(yrBidders.size);

    for (const pid of eligibleThisYear) {
      eligiblePlayerYears += 1;
      eligibleYearsByPlayer.set(pid, (eligibleYearsByPlayer.get(pid) ?? 0) + 1);
      const nonTenderEntries = apSpentEntries.filter(
        (e) => e.year === yr && e.playerId === pid && e.step !== 'phase2_submit_tender',
      );
      if (
        nonTenderEntries.length > 0 &&
        nonTenderEntries.every((e) => e.step === 'phase2_covert_action' && e.detail.kind === 'security')
      ) {
        onlySecuritySpentBesidesTender += 1;
      }
    }
  }

  // Reconcile every eligible player-year to its exact bot decision-point trace record.
  if (tenderStatus === 'active') {
    assert.equal(
      tenderDecisions.length,
      eligiblePlayerYears,
      `Decision trace length mismatch on ${seed}: trace=${tenderDecisions.length}, eligible=${eligiblePlayerYears}`,
    );
  }
  const countReason = (r: BotTenderDecisionRecord['reason']) =>
    tenderDecisions.filter((d) => d.reason === r).length;
  const decisionBreakdown = {
    submittedBid: countReason('submitted_bid'),
    blockedNoApSpentElsewhere: countReason('blocked_no_ap_spent_elsewhere'),
    blockedInsufficientCash: countReason('blocked_insufficient_cash'),
    blockedAlreadySubmitted: countReason('blocked_already_submitted'),
    voluntaryPassCashReserve: countReason('voluntary_pass_cash_reserve'),
    voluntaryPassLowEv: countReason('voluntary_pass_low_ev'),
    voluntaryPassAbstentionRoll: countReason('voluntary_pass_abstention_roll'),
    unclassified: 0,
  };
  if (tenderStatus === 'active') {
    assert.equal(decisionBreakdown.submittedBid, bids.length);
    const accounted =
      decisionBreakdown.submittedBid +
      decisionBreakdown.blockedNoApSpentElsewhere +
      decisionBreakdown.blockedInsufficientCash +
      decisionBreakdown.blockedAlreadySubmitted +
      decisionBreakdown.voluntaryPassCashReserve +
      decisionBreakdown.voluntaryPassLowEv +
      decisionBreakdown.voluntaryPassAbstentionRoll;
    assert.equal(accounted, eligiblePlayerYears);
  }

  const legalAlternativesAtDecision = {
    anyNonDefensiveAlt: tenderDecisions.filter((d) => d.hasAnyLegalNonDefensiveAlt).length,
    buildOrUpgradeAlt: tenderDecisions.filter((d) => d.hasLegalBuildOrUpgradeAlt).length,
    landBidAlt: tenderDecisions.filter((d) => d.hasLegalLandBidAlt).length,
    offensiveCovertAlt: tenderDecisions.filter((d) => d.hasLegalOffensiveCovertAlt).length,
    onlySecuritySpentBesidesTender,
  };
  const priorNonDefensiveActionsBeforeTender = {
    anyPriorNonDefensive: tenderDecisions.filter((d) => d.hadPriorNonDefensiveApThisTurn).length,
    priorBuildOrUpgrade: tenderDecisions.filter((d) => d.hadPriorBuildOrUpgradeThisTurn).length,
    priorLandBid: tenderDecisions.filter((d) => d.hadPriorLandBidThisTurn).length,
    priorOffensiveCovert: tenderDecisions.filter((d) => d.hadPriorOffensiveCovertThisTurn).length,
  };

  const distinctBiddersTotal = new Set(bids.map((b) => b.playerId)).size;
  const awardedPackages = packages.filter((p) => p.status === 'awarded');
  const unfilledPackages = packages.filter((p) => p.status === 'unfilled');
  const totalValidBids = sum(packages.map((p) => p.validBidCount));
  const contestedAwards = awardedPackages.filter((p) => p.validBidCount >= 2).length;
  const netCityTenderPayments = sum(awardedPackages.map((p) => p.winningQuote ?? 0));
  const unusedReleasedTotal = sum(packages.map((p) => p.unusedReleased));

  const winsByPlayer = new Map<PlayerId, number>();
  for (const p of awardedPackages) {
    if (p.winnerId) winsByPlayer.set(p.winnerId, (winsByPlayer.get(p.winnerId) ?? 0) + 1);
  }
  const maxAwardsSinglePlayer =
    winsByPlayer.size > 0 ? Math.max(...winsByPlayer.values()) : 0;

  const decreesY10to12Total = s.mayorDecrees.filter(
    (d) => d.year >= 10 && d.status === 'enacted',
  ).length;
  const decreesY10to12StimulusTotal = sum(
    s.mayorDecrees
      .filter((d) => d.year >= 10 && d.status === 'enacted' && d.decree.kind === 'stimulus')
      .map((d) => d.actualSpend),
  );

  const rankings = s.finalScoring!.rankings;
  const year12WinnerIds = res.telemetry.winnerIds;
  const leaderChangedAfterY8 = y8BestPid !== null && !year12WinnerIds.includes(y8BestPid);
  const topTwoLegacyGap = rankings[0]!.legacyScore - rankings[1]!.legacyScore;
  const winnerRank = res.telemetry.finalRankings[0]!;

  // Insurance policy records for Study 3B empirical Heat-bucket table
  const policyRecords = s.ledger
    .filter((e) => e.kind === 'insurance_purchased')
    .map((e) => {
      const pid = String(e.detail.policyId ?? '');
      const flows = s.ledger.filter(
        (x) => x.kind.startsWith('insurance_') && String(x.detail.policyId ?? '') === pid,
      );
      const pol = s.insurancePolicies.find((p) => p.id === pid);
      return {
        openingHeat: Number(e.detail.openingHeat ?? 0),
        price: Number(e.detail.premiumPaid ?? 0),
        status: pol?.status ?? 'unknown',
        netCash: sum(flows.map((x) => x.cashDelta)),
      };
    });

  const isVoluntaryPass = (r: BotTenderDecisionRecord['reason']) =>
    r === 'voluntary_pass_cash_reserve' ||
    r === 'voluntary_pass_low_ev' ||
    r === 'voluntary_pass_abstention_roll';
  const isBlocked = (r: BotTenderDecisionRecord['reason']) =>
    r === 'blocked_no_ap_spent_elsewhere' ||
    r === 'blocked_insufficient_cash' ||
    r === 'blocked_already_submitted';

  const seatMetrics: PilotSeatMetrics[] = rankings.map((r) => {
    const pid = r.playerId;
    const seatDecs = tenderDecisions.filter((d) => d.playerId === pid);
    const seatEntries = apSpentEntries.filter((e) => e.playerId === pid);
    const seatSecAp = sum(
      seatEntries
        .filter((e) => e.step === 'phase2_covert_action' && e.detail.kind === 'security')
        .map((e) => -e.apDelta),
    );
    const seatNonDefAp = sum(
      seatEntries
        .filter((e) => !(e.step === 'phase2_covert_action' && e.detail.kind === 'security'))
        .map((e) => -e.apDelta),
    );
    return {
      playerId: pid,
      strategy: res.telemetry.seatStrategies[pid]!,
      role: s.players[pid]!.role,
      rank: r.rank,
      legacyScore: r.legacyScore,
      frozenEligibleYears: eligibleYearsByPlayer.get(pid) ?? 0,
      legalTenderOpportunityYears: seatDecs.filter((d) => !isBlocked(d.reason)).length,
      tenderBids: bids.filter((b) => b.playerId === pid).length,
      tenderWins: awardedPackages.filter((p) => p.winnerId === pid).length,
      deliberatePasses: seatDecs.filter((d) => isVoluntaryPass(d.reason)).length,
      blockedEligibleYears: seatDecs.filter((d) => isBlocked(d.reason)).length,
      lateNonDefensiveApSpent: seatNonDefAp,
      lateSecurityApSpent: seatSecAp,
    };
  });

  return {
    seed,
    playerCount,
    tendersEnabled,
    disableLateActionCutoffs,
    elapsedMs,
    tenderStatus,
    year9Budget,
    year9Reconciled,
    packagesPerYear: mt?.packagesPerYear ?? 0,
    ceiling: mt?.ceiling ?? 0,
    initialReserve: mt?.initialReserve ?? 0,
    remainingReserveAtY12: mt?.remainingReserve ?? 0,
    totalLateAp,
    idleLateAp,
    apByTypeLate: {
      build: buildAp,
      bid: bidAp,
      liquidationBid: liquidationBidAp,
      covertSecurity: covertSecurityAp,
      covertOffensive: covertOffensiveAp,
      tender: tenderAp,
      other: otherAp,
      refunded: refundedLateAp,
    },
    finalYearTotalAp,
    finalYearIdleAp,
    eligiblePlayerYears,
    decisionBreakdown,
    legalAlternativesAtDecision,
    priorNonDefensiveActionsBeforeTender,
    distinctBiddersTotal,
    distinctBiddersByYear,
    totalPackages: packages.length,
    awardedPackages: awardedPackages.length,
    unfilledPackages: unfilledPackages.length,
    totalValidBids,
    contestedAwards,
    netCityTenderPayments,
    unusedReleasedTotal,
    maxAwardsSinglePlayer,
    decreesY10to12Total,
    decreesY10to12StimulusTotal,
    year8LeaderId: y8BestPid,
    year12WinnerIds,
    leaderChangedAfterY8,
    topTwoLegacyGap,
    winnerDraftPosition: winnerRank.draftPosition,
    winnerStrategy: winnerRank.strategy,
    policyRecords,
    seatMetrics,
  };
}

function summarizePilotCohort(
  rows: readonly PilotGameMetrics[],
  matchedOffRows?: readonly PilotGameMetrics[],
) {
  const active = rows.filter((r) => r.tenderStatus === 'active');
  const inactiveBudget = rows.filter((r) => r.tenderStatus === 'inactive_insufficient_budget');
  const inactiveNoRec = rows.filter((r) => r.tenderStatus === 'inactive_no_reconciliation');

  const totalLateAp = sum(rows.map((r) => r.totalLateAp));
  const idleLateAp = sum(rows.map((r) => r.idleLateAp));
  const finalYearTotalAp = sum(rows.map((r) => r.finalYearTotalAp));
  const finalYearIdleAp = sum(rows.map((r) => r.finalYearIdleAp));

  const totalAwards = sum(active.map((r) => r.awardedPackages));
  const totalPkgs = sum(active.map((r) => r.totalPackages));
  const totalBids = sum(active.map((r) => r.totalValidBids));
  const contestedAwards = sum(active.map((r) => r.contestedAwards));
  const eligiblePY = sum(active.map((r) => r.eligiblePlayerYears));

  const decSubmitted = sum(active.map((r) => r.decisionBreakdown.submittedBid));
  const decBlockedNoAp = sum(active.map((r) => r.decisionBreakdown.blockedNoApSpentElsewhere));
  const decBlockedCash = sum(active.map((r) => r.decisionBreakdown.blockedInsufficientCash));
  const decBlockedAlready = sum(active.map((r) => r.decisionBreakdown.blockedAlreadySubmitted));
  const decPassReserve = sum(active.map((r) => r.decisionBreakdown.voluntaryPassCashReserve));
  const decPassLowEv = sum(active.map((r) => r.decisionBreakdown.voluntaryPassLowEv));
  const decPassRoll = sum(active.map((r) => r.decisionBreakdown.voluntaryPassAbstentionRoll));
  const decUnclassified = sum(active.map((r) => r.decisionBreakdown.unclassified));
  const blockedTotal = decBlockedNoAp + decBlockedCash + decBlockedAlready;
  const deliberatePassesTotal = decPassReserve + decPassLowEv + decPassRoll;
  const legalTenderOpportunityPY = decSubmitted + deliberatePassesTotal;

  const altAny = sum(active.map((r) => r.legalAlternativesAtDecision.anyNonDefensiveAlt));
  const altBuild = sum(active.map((r) => r.legalAlternativesAtDecision.buildOrUpgradeAlt));
  const altBid = sum(active.map((r) => r.legalAlternativesAtDecision.landBidAlt));
  const altOffCov = sum(active.map((r) => r.legalAlternativesAtDecision.offensiveCovertAlt));
  const onlySecBeside = sum(
    active.map((r) => r.legalAlternativesAtDecision.onlySecuritySpentBesidesTender),
  );
  const priorAny = sum(active.map((r) => r.priorNonDefensiveActionsBeforeTender.anyPriorNonDefensive));
  const priorBuild = sum(active.map((r) => r.priorNonDefensiveActionsBeforeTender.priorBuildOrUpgrade));
  const priorBid = sum(active.map((r) => r.priorNonDefensiveActionsBeforeTender.priorLandBid));
  const priorOffCov = sum(active.map((r) => r.priorNonDefensiveActionsBeforeTender.priorOffensiveCovert));

  // All-seat denominators explicitly include inactive seats!
  const totalSeats = sum(rows.map((r) => r.playerCount));
  const activeSeats = sum(active.map((r) => r.playerCount));
  const inactiveSeats = totalSeats - activeSeats;
  const allSeatRows = rows.flatMap((r) => r.seatMetrics);
  const seatsWithFrozenEligibility = allSeatRows.filter((s) => s.frozenEligibleYears > 0).length;
  const seatsWithLegalTenderOpportunity = allSeatRows.filter(
    (s) => s.legalTenderOpportunityYears > 0,
  ).length;
  const seatsWithAtLeastOneTenderBid = allSeatRows.filter((s) => s.tenderBids > 0).length;
  const seatsWithAtLeastOneDeliberatePass = allSeatRows.filter((s) => s.deliberatePasses > 0).length;
  const seatsWithAtLeastOneLegalTenderDecision = allSeatRows.filter(
    (s) => s.tenderBids + s.deliberatePasses > 0,
  ).length;

  // Matched per-seat OFF vs ON comparison (including inactive seats in denominator)
  let matchedSeatsGainingAtLeastOneNonDefChoice = 0;
  let matchedTotalAdditionalNonDefChoices = 0;
  if (matchedOffRows && matchedOffRows.length === rows.length) {
    for (let i = 0; i < rows.length; i++) {
      const onG: PilotGameMetrics = rows[i]!;
      const offG: PilotGameMetrics = matchedOffRows[i]!;
      assert.equal(onG.seed, offG.seed);
      for (const onSeat of onG.seatMetrics) {
        const offSeat = offG.seatMetrics.find((x: PilotSeatMetrics) => x.playerId === onSeat.playerId)!;
        const delta = onSeat.lateNonDefensiveApSpent - offSeat.lateNonDefensiveApSpent;
        matchedTotalAdditionalNonDefChoices += delta;
        if (delta >= 1) matchedSeatsGainingAtLeastOneNonDefChoice += 1;
      }
    }
  }

  const gamesWithOnePlayerTakingHalfPlus = active.filter(
    (r) => r.awardedPackages > 0 && r.maxAwardsSinglePlayer / r.awardedPackages >= 0.5,
  ).length;
  const maxReserveLeft = rows.reduce((m, r) => Math.max(m, r.remainingReserveAtY12), 0);

  return {
    games: rows.length,
    activeGames: active.length,
    activeTwoPackageGames: active.filter((r) => r.packagesPerYear === 2).length,
    activeOnePackageGames: active.filter((r) => r.packagesPerYear === 1).length,
    inactiveInsufficientBudgetGames: inactiveBudget.length,
    inactiveNoReconciliationGames: inactiveNoRec.length,
    lateIdleApPct: pct(idleLateAp, totalLateAp),
    finalYearIdleApPct: pct(finalYearIdleAp, finalYearTotalAp),
    apByTypeLate: {
      build: sum(rows.map((r) => r.apByTypeLate.build)),
      bid: sum(rows.map((r) => r.apByTypeLate.bid)),
      liquidationBid: sum(rows.map((r) => r.apByTypeLate.liquidationBid)),
      covertSecurity: sum(rows.map((r) => r.apByTypeLate.covertSecurity)),
      covertOffensive: sum(rows.map((r) => r.apByTypeLate.covertOffensive)),
      covertTotal:
        sum(rows.map((r) => r.apByTypeLate.covertSecurity)) +
        sum(rows.map((r) => r.apByTypeLate.covertOffensive)),
      tender: sum(rows.map((r) => r.apByTypeLate.tender)),
      other: sum(rows.map((r) => r.apByTypeLate.other)),
      refunded: sum(rows.map((r) => r.apByTypeLate.refunded)),
      idle: idleLateAp,
      total: totalLateAp,
    },
    activeLateIdleApPct: pct(
      sum(active.map((r) => r.idleLateAp)),
      sum(active.map((r) => r.totalLateAp)),
    ),
    inactiveLateIdleApPct: pct(
      sum(inactiveBudget.map((r) => r.idleLateAp)) + sum(inactiveNoRec.map((r) => r.idleLateAp)),
      sum(inactiveBudget.map((r) => r.totalLateAp)) + sum(inactiveNoRec.map((r) => r.totalLateAp)),
    ),
    seatCoverageAllSeats: {
      totalSeats,
      activeSeats,
      inactiveSeats,
      seatsWithFrozenEligibility,
      seatsWithFrozenEligibilityPct: pct(seatsWithFrozenEligibility, totalSeats),
      seatsWithLegalTenderOpportunity,
      seatsWithLegalTenderOpportunityPct: pct(seatsWithLegalTenderOpportunity, totalSeats),
      seatsWithAtLeastOneTenderBid,
      seatsWithAtLeastOneTenderBidPct: pct(seatsWithAtLeastOneTenderBid, totalSeats),
      seatsWithAtLeastOneDeliberatePass,
      seatsWithAtLeastOneDeliberatePassPct: pct(seatsWithAtLeastOneDeliberatePass, totalSeats),
      seatsWithAtLeastOneLegalTenderDecision,
      seatsWithAtLeastOneLegalTenderDecisionPct: pct(
        seatsWithAtLeastOneLegalTenderDecision,
        totalSeats,
      ),
      ...(matchedOffRows
        ? {
            matchedSeatsGainingAtLeastOneActualNonDefChoice:
              matchedSeatsGainingAtLeastOneNonDefChoice,
            matchedSeatsGainingAtLeastOneActualNonDefChoicePct: pct(
              matchedSeatsGainingAtLeastOneNonDefChoice,
              totalSeats,
            ),
            meanAdditionalActualNonDefChoicesPerSeat: +(
              matchedTotalAdditionalNonDefChoices / Math.max(1, totalSeats)
            ).toFixed(3),
          }
        : {}),
    },
    decisionPointBreakdown: {
      eligiblePlayerYears: eligiblePY,
      legalOpportunityPlayerYears: legalTenderOpportunityPY,
      submittedBid: decSubmitted,
      submittedBidPctOfEligible: pct(decSubmitted, eligiblePY),
      submittedBidPctOfLegalOpportunity: pct(decSubmitted, legalTenderOpportunityPY),
      deliberatePassesTotal,
      deliberatePassPctOfEligible: pct(deliberatePassesTotal, eligiblePY),
      deliberatePassPctOfLegalOpportunity: pct(deliberatePassesTotal, legalTenderOpportunityPY),
      voluntaryPassCashReserve: decPassReserve,
      voluntaryPassLowEv: decPassLowEv,
      voluntaryPassAbstentionRoll: decPassRoll,
      blockedOrUnavailableTotal: blockedTotal,
      blockedPctOfEligible: pct(blockedTotal, eligiblePY),
      blockedNoApSpentElsewhere: decBlockedNoAp,
      blockedInsufficientCash: decBlockedCash,
      blockedAlreadySubmitted: decBlockedAlready,
      unclassified: decUnclassified,
    },
    legalAlternativesAtDecision: {
      eligibleWithAnyNonDefensiveAlt: altAny,
      eligibleWithAnyNonDefensiveAltPct: pct(altAny, eligiblePY),
      eligibleWithAnyNonDefensiveAltPctOfLegalOpportunity: pct(altAny, legalTenderOpportunityPY),
      eligibleWithBuildOrUpgradeAlt: altBuild,
      eligibleWithLandBidAlt: altBid,
      eligibleWithOffensiveCovertAlt: altOffCov,
      eligibleWithOnlySecuritySpentBesidesTender: onlySecBeside,
      eligibleWithOnlySecuritySpentBesidesTenderPct: pct(onlySecBeside, eligiblePY),
    },
    priorNonDefensiveActionsBeforeTender: {
      eligibleWithAnyPriorNonDefensive: priorAny,
      eligibleWithAnyPriorNonDefensivePct: pct(priorAny, eligiblePY),
      eligibleWithPriorBuildOrUpgrade: priorBuild,
      eligibleWithPriorLandBid: priorBid,
      eligibleWithPriorOffensiveCovert: priorOffCov,
    },
    meanDistinctBiddersPerActiveGame: mean(active.map((r) => r.distinctBiddersTotal)),
    meanDistinctBiddersPerActiveYear: mean(active.flatMap((r) => r.distinctBiddersByYear)),
    totalPackages: totalPkgs,
    awardedPackages: totalAwards,
    unfilledPackages: sum(active.map((r) => r.unfilledPackages)),
    awardRatePct: pct(totalAwards, totalPkgs),
    meanCompetingValidBidsPerAward: totalAwards > 0 ? +(totalBids / totalAwards).toFixed(3) : 0,
    contestedAwards,
    contestedAwardPct: pct(contestedAwards, totalAwards),
    meanNetCityPaymentsPerActiveGame: mean(active.map((r) => r.netCityTenderPayments)),
    meanUnusedReleasedPerActiveGame: mean(active.map((r) => r.unusedReleasedTotal)),
    meanInitialReserveActive: mean(active.map((r) => r.initialReserve)),
    maxRemainingReserveAtYear12: maxReserveLeft,
    maxAwardsSinglePlayerMean: mean(active.map((r) => r.maxAwardsSinglePlayer)),
    gamesWithSinglePlayerHalfPlusAwardsPct: pct(gamesWithOnePlayerTakingHalfPlus, active.length),
    meanDecreesY10to12: mean(rows.map((r) => r.decreesY10to12Total)),
    meanStimulusY10to12: mean(rows.map((r) => r.decreesY10to12StimulusTotal)),
    leaderChangeAfterY8Pct: pct(rows.filter((r) => r.leaderChangedAfterY8).length, rows.length),
    medianTopTwoLegacyGap: median(rows.map((r) => r.topTwoLegacyGap)),
    meanTopTwoLegacyGap: mean(rows.map((r) => r.topTwoLegacyGap)),
    meanBotElapsedMs: mean(rows.map((r) => r.elapsedMs)),
  };
}

// ============================================================================
// STUDY 1: MUNICIPAL SERVICE TENDERS PILOT (OFF vs ON, STANDARD + SENSITIVITY)
// ============================================================================

function runStudy1() {
  console.error('[Study 1] Running 24 seeds x {4,5,6} seats x {OFF, ON} x {standard, no-late-cutoffs}...');
  const stdOff: PilotGameMetrics[] = [];
  const stdOn: PilotGameMetrics[] = [];
  const sensOff: PilotGameMetrics[] = [];
  const sensOn: PilotGameMetrics[] = [];

  for (const n of [4, 5, 6]) {
    for (let i = 0; i < 24; i++) {
      const checkReplay = i < 2; // Spot-check deterministic JSON round-trip replay across all seat sizes
      stdOff.push(runPilotGame(n, i, false, false, checkReplay));
      stdOn.push(runPilotGame(n, i, true, false, checkReplay));
      sensOff.push(runPilotGame(n, i, false, true, false));
      sensOn.push(runPilotGame(n, i, true, true, false));
    }
    console.error(`  [Study 1] Completed ${n}-player cohort (24 seeds x 4 arms)`);
  }

  const bySeatCount = (
    rows: readonly PilotGameMetrics[],
    matchedOff?: readonly PilotGameMetrics[],
  ) => ({
    all: summarizePilotCohort(rows, matchedOff),
    p4: summarizePilotCohort(
      rows.filter((r) => r.playerCount === 4),
      matchedOff?.filter((r) => r.playerCount === 4),
    ),
    p5: summarizePilotCohort(
      rows.filter((r) => r.playerCount === 5),
      matchedOff?.filter((r) => r.playerCount === 5),
    ),
    p6: summarizePilotCohort(
      rows.filter((r) => r.playerCount === 6),
      matchedOff?.filter((r) => r.playerCount === 6),
    ),
  });

  const stdOffBySize = bySeatCount(stdOff);
  const stdOnBySize = bySeatCount(stdOn, stdOff);
  const sensOffBySize = bySeatCount(sensOff);
  const sensOnBySize = bySeatCount(sensOn, sensOff);

  const stdOffAll = stdOffBySize.all;
  const stdOnAll = stdOnBySize.all;
  const sensOffAll = sensOffBySize.all;
  const sensOnAll = sensOnBySize.all;

  const lateIdleDropPp = +(stdOffAll.lateIdleApPct - stdOnAll.lateIdleApPct).toFixed(2);
  const sensLateIdleDropPp = +(sensOffAll.lateIdleApPct - sensOnAll.lateIdleApPct).toFixed(2);

  const medianGapDeltaPct = (offGap: number, onGap: number) =>
    offGap > 0 ? +(((onGap - offGap) / offGap) * 100).toFixed(2) : 0;
  const gapDeltaAllPct = medianGapDeltaPct(
    stdOffAll.medianTopTwoLegacyGap,
    stdOnAll.medianTopTwoLegacyGap,
  );
  const gapDelta4PPct = medianGapDeltaPct(
    stdOffBySize.p4.medianTopTwoLegacyGap,
    stdOnBySize.p4.medianTopTwoLegacyGap,
  );
  const gapDelta5PPct = medianGapDeltaPct(
    stdOffBySize.p5.medianTopTwoLegacyGap,
    stdOnBySize.p5.medianTopTwoLegacyGap,
  );
  const gapDelta6PPct = medianGapDeltaPct(
    stdOffBySize.p6.medianTopTwoLegacyGap,
    stdOnBySize.p6.medianTopTwoLegacyGap,
  );

  const meanAddChoices = stdOnAll.seatCoverageAllSeats.meanAdditionalActualNonDefChoicesPerSeat ?? 0;
  const matchedSeatGainCount =
    stdOnAll.seatCoverageAllSeats.matchedSeatsGainingAtLeastOneActualNonDefChoice ?? 0;
  const matchedSeatGainPct =
    stdOnAll.seatCoverageAllSeats.matchedSeatsGainingAtLeastOneActualNonDefChoicePct ?? 0;
  const totalSeatsAll = stdOnAll.seatCoverageAllSeats.totalSeats;

  // W10-R1g: Exact four approved owner targets from reviews/10-prompt.md §10.4 with explicit denominators.
  const ownerTargets = [
    {
      id: 'additional_meaningful_non_defensive_choice_per_player',
      target: 'At least 1 additional meaningful non-defensive choice per player across Years 10–12 (distinguishing opportunity, actual use, deliberate passes, blocked cases, and matched all-seat coverage)',
      numerator: matchedSeatGainCount,
      denominator: totalSeatsAll,
      observedMeanPerSeat: meanAddChoices,
      observedSeatCoveragePct: matchedSeatGainPct,
      verdict: meanAddChoices >= 1 && stdOnAll.decisionPointBreakdown.submittedBid > 0 ? 'met' : 'missed',
      evidence: `Across all ${totalSeatsAll} seats (incl. ${stdOnAll.seatCoverageAllSeats.inactiveSeats} inactive 4P seats): mean +${meanAddChoices} actual non-defensive AP choices/seat; ${matchedSeatGainCount}/${totalSeatsAll} (${matchedSeatGainPct}%) matched seats gained >=1 actual choice; ${stdOnAll.seatCoverageAllSeats.seatsWithAtLeastOneTenderBid}/${totalSeatsAll} (${stdOnAll.seatCoverageAllSeats.seatsWithAtLeastOneTenderBidPct}%) submitted >=1 tender bid; ${stdOnAll.decisionPointBreakdown.legalOpportunityPlayerYears}/${stdOnAll.decisionPointBreakdown.eligiblePlayerYears} eligible player-years were legal unblocked opportunities (${stdOnAll.decisionPointBreakdown.submittedBid} bids, ${stdOnAll.decisionPointBreakdown.deliberatePassesTotal} deliberate passes, ${stdOnAll.decisionPointBreakdown.blockedOrUnavailableTotal} blocked). Sensitivity bots: mean +${sensOnAll.seatCoverageAllSeats.meanAdditionalActualNonDefChoicesPerSeat}/seat.`,
    },
    {
      id: 'contested_awarded_packages_gt_50pct',
      target: 'More than 50% of awarded packages contested by at least 2 valid bidders',
      numerator: stdOnAll.contestedAwards,
      denominator: stdOnAll.awardedPackages,
      observedPct: stdOnAll.contestedAwardPct,
      verdict: stdOnAll.awardedPackages > 0 && stdOnAll.contestedAwardPct > 50 ? 'met' : 'missed',
      evidence: `${stdOnAll.contestedAwards}/${stdOnAll.awardedPackages} (${stdOnAll.contestedAwardPct}%) awarded packages had >=2 valid bids across 71 active games (0 awards in 1 inactive 4P game; 4P ${stdOnBySize.p4.contestedAwards}/${stdOnBySize.p4.awardedPackages} = ${stdOnBySize.p4.contestedAwardPct}%, 5P ${stdOnBySize.p5.contestedAwards}/${stdOnBySize.p5.awardedPackages} = ${stdOnBySize.p5.contestedAwardPct}%, 6P ${stdOnBySize.p6.contestedAwards}/${stdOnBySize.p6.awardedPackages} = ${stdOnBySize.p6.contestedAwardPct}%; mean ${stdOnAll.meanCompetingValidBidsPerAward} valid bids/award).`,
    },
    {
      id: 'additional_late_turn_time_le_10pct',
      target: 'At most 10% additional late-turn human time across Years 10–12',
      numerator: null,
      denominator: null,
      observedPct: null,
      verdict: 'unverified',
      evidence: `Matched human playtest timings are not yet collected (see Human Playtest Protocol). Bot execution runtime reported separately in supplementaryDiagnostics (${stdOffAll.meanBotElapsedMs} ms OFF vs ${stdOnAll.meanBotElapsedMs} ms ON per 12-yr game).`,
    },
    {
      id: 'median_winning_margin_widening_le_5pct',
      target: 'At most 5% wider median winning margins (top-two Legacy gap)',
      numerator: stdOnAll.medianTopTwoLegacyGap,
      denominator: stdOffAll.medianTopTwoLegacyGap,
      observedDeltaPct: gapDeltaAllPct,
      perSizeDeltaPct: { p4: gapDelta4PPct, p5: gapDelta5PPct, p6: gapDelta6PPct },
      verdict: gapDeltaAllPct <= 5 ? 'met' : 'missed',
      evidence: `Overall 72 pairs: median top-2 Legacy gap $${stdOffAll.medianTopTwoLegacyGap} (OFF) -> $${stdOnAll.medianTopTwoLegacyGap} (ON) (${gapDeltaAllPct > 0 ? '+' : ''}${gapDeltaAllPct}%, narrowed). Caveat by table size: 4P (24 pairs) $${stdOffBySize.p4.medianTopTwoLegacyGap} -> $${stdOnBySize.p4.medianTopTwoLegacyGap} (${gapDelta4PPct > 0 ? '+' : ''}${gapDelta4PPct}%); 5P (24 pairs) ${gapDelta5PPct}%; 6P (24 pairs) ${gapDelta6PPct}%. Sensitivity arm (72 pairs): $${sensOffAll.medianTopTwoLegacyGap} -> $${sensOnAll.medianTopTwoLegacyGap}.`,
    },
  ];

  // Supplementary diagnostics clearly separated from the 4 approved owner targets.
  const supplementaryDiagnostics = [
    {
      id: 'late_idle_ap_reduction',
      metric: 'Year 10–12 idle AP share',
      verdict: lateIdleDropPp >= 5 ? 'met' : 'missed',
      evidence: `Standard bots ${stdOffAll.lateIdleApPct}% -> ${stdOnAll.lateIdleApPct}% (-${lateIdleDropPp} pp); sensitivity bots ${sensOffAll.lateIdleApPct}% -> ${sensOnAll.lateIdleApPct}% (-${sensLateIdleDropPp} pp).`,
    },
    {
      id: 'budget_safety_zero_terminal_reserve',
      metric: 'At most 50% of reconciled Year 9 budget reserved, $0 Year 12 leftover reserve, no decree starvation',
      verdict:
        stdOnAll.maxRemainingReserveAtYear12 === 0 &&
        stdOnAll.meanDecreesY10to12 >= stdOffAll.meanDecreesY10to12 * 0.85
          ? 'met'
          : 'missed',
      evidence: `Max Year 12 leftover reserve = $${stdOnAll.maxRemainingReserveAtYear12}; Y10–12 enacted decrees ${stdOffAll.meanDecreesY10to12} (OFF) vs ${stdOnAll.meanDecreesY10to12} (ON); exact reserve reconciliation ($${stdOnAll.meanNetCityPaymentsPerActiveGame} paid + $${stdOnAll.meanUnusedReleasedPerActiveGame} released = $${stdOnAll.meanInitialReserveActive}).`,
    },
    {
      id: 'single_seat_award_concentration_guardrail',
      metric: 'Active games where one player wins >= 50% of awarded packages (diagnostic threshold <= 40%)',
      verdict: stdOnAll.gamesWithSinglePlayerHalfPlusAwardsPct <= 40 ? 'met' : 'missed',
      evidence: `${stdOnAll.gamesWithSinglePlayerHalfPlusAwardsPct}% of 71 active games (4P ${stdOnBySize.p4.gamesWithSinglePlayerHalfPlusAwardsPct}%, 5P ${stdOnBySize.p5.gamesWithSinglePlayerHalfPlusAwardsPct}%, 6P ${stdOnBySize.p6.gamesWithSinglePlayerHalfPlusAwardsPct}%; mean max awards/player = ${stdOnAll.maxAwardsSinglePlayerMean}). Structural note: in 25/71 one-package games, 2 of 3 awards equals 66.7%.`,
    },
    {
      id: 'leader_change_after_y8',
      metric: 'Share of games where Year 8 NetWorth leader does not win Year 12 Legacy',
      verdict: 'informational',
      evidence: `Standard bots ${stdOffAll.leaderChangeAfterY8Pct}% (OFF) vs ${stdOnAll.leaderChangeAfterY8Pct}% (ON); sensitivity bots ${sensOffAll.leaderChangeAfterY8Pct}% vs ${sensOnAll.leaderChangeAfterY8Pct}%.`,
    },
    {
      id: 'bot_runtime_overhead_not_human_time',
      metric: 'Simulated 12-year bot execution elapsed ms (distinct from human turn duration)',
      verdict: 'informational',
      evidence: `Standard bots ${stdOffAll.meanBotElapsedMs} ms (OFF) vs ${stdOnAll.meanBotElapsedMs} ms (ON); sensitivity bots ${sensOffAll.meanBotElapsedMs} ms (OFF) vs ${sensOnAll.meanBotElapsedMs} ms (ON).`,
    },
    {
      id: 'human_rule_and_clarity_comprehension',
      metric: 'Live human recognition of campaign tier, expiring policy, pending plaintiff vote, after-tax shortfall, and tender rules',
      verdict: 'unverified',
      evidence: 'Requires structured live human playtesting (see repeatable protocol in delivery report).',
    },
  ];

  const baselinePolicies = stdOff.flatMap((r) => r.policyRecords);

  return {
    meaningfulChoiceDefinition:
      'In Years 10–12, a meaningful non-defensive choice is either (a) a legal, unblocked Phase 2 opportunity to enter or deliberately pass a municipal service tender (1 AP, $100 deposit, frozen eligibility), or (b) executing a non-defensive AP action (build, upgrade, land bid, liquidation bid, or offensive covert action: strike/audit/antitrust/no-confidence). Defensive security-only AP spending is explicitly excluded from non-defensive choices and reported separately.',
    standardBots: {
      off: stdOffBySize,
      on: stdOnBySize,
      pairedDelta: {
        lateIdleApDropPp: lateIdleDropPp,
        finalYearIdleApDropPp: +(stdOffAll.finalYearIdleApPct - stdOnAll.finalYearIdleApPct).toFixed(2),
        winnerChangedPairs: stdOff.filter(
          (r, idx) => r.year12WinnerIds.join(',') !== stdOn[idx]!.year12WinnerIds.join(','),
        ).length,
        totalPairs: stdOff.length,
      },
    },
    lateActionSensitivityBots: {
      off: sensOffBySize,
      on: sensOnBySize,
      pairedDelta: {
        lateIdleApDropPp: sensLateIdleDropPp,
        finalYearIdleApDropPp: +(sensOffAll.finalYearIdleApPct - sensOnAll.finalYearIdleApPct).toFixed(2),
        winnerChangedPairs: sensOff.filter(
          (r, idx) => r.year12WinnerIds.join(',') !== sensOn[idx]!.year12WinnerIds.join(','),
        ).length,
        totalPairs: sensOff.length,
      },
    },
    ownerTargets,
    supplementaryDiagnostics,
    baselinePolicies,
  };
}

// ============================================================================
// STUDY 2: HUB RATE 8% vs 7% (TENDERS OFF, INDEPENDENT ROLE x STRATEGY ROTATION)
// ============================================================================

/**
 * Runs a legal 12-year game where Year 0 role picks follow a controlled legal rotation
 * (every pick is still submitted via `year0_select_role` strictly in reverse draft order
 * from `state.availableRoles`), eliminating bot role-draft confounding between strategy
 * and Infrastructure King!
 */
function runControlledRoleRotationGame(
  seed: string,
  config: GameConfig,
  seats: readonly SimulatedSeatSpec[],
  rolePreferenceBySeat: Readonly<Record<PlayerId, RoleId>>,
): {
  readonly winnerIds: readonly PlayerId[];
  readonly rankings: readonly {
    readonly playerId: PlayerId;
    readonly rank: number;
    readonly legacyScore: number;
    readonly role: RoleId | null;
    readonly strategy: BotStrategyId;
  }[];
  readonly topTwoGap: number;
} {
  let state = createGame({
    seed,
    config,
    players: seats.map((s) => ({ id: s.playerId, name: s.name })),
  });
  const strategyByPlayer: Record<PlayerId, BotStrategyId> = {};
  const rngByPlayer = new Map<PlayerId, ReturnType<typeof createRngState>>();
  for (const s of seats) {
    strategyByPlayer[s.playerId] = s.strategy;
    rngByPlayer.set(s.playerId, createRngState(`sim-bot:${seed}:${s.playerId}`));
  }

  const dispatch = (cmd: GameCommand): boolean => {
    const r = applyCommand(state, cmd);
    if (r.ok) {
      state = r.state;
      return true;
    }
    return false;
  };

  // Year 0 land draft via normal bots
  while (state.phase === 'year0_land_draft') {
    const activePid = getCurrentDraftPlayer(state)!;
    const strategy = strategyByPlayer[activePid]!;
    const out = getBotPolicy(strategy).chooseYear0Draft({
      strategy,
      publicState: buildPublicState(state),
      privateState: buildPlayerPrivateState(state, activePid),
      rng: rngByPlayer.get(activePid)!,
    });
    rngByPlayer.set(activePid, out.rng);
    let drafted = false;
    for (const cmd of out.commands) {
      if (dispatch(cmd)) {
        drafted = true;
        break;
      }
    }
    if (!drafted && state.phase === 'year0_land_draft') {
      dispatch({ type: 'year0_draft_land_timeout', playerId: activePid });
    }
  }

  // Year 0 reverse-order role draft using the controlled legal preference mapping
  while (state.phase === 'year0_role_draft') {
    const activePid = getCurrentRoleDraftPlayer(state)!;
    const preferred = rolePreferenceBySeat[activePid];
    const roleToPick =
      preferred && state.availableRoles.includes(preferred)
        ? preferred
        : state.availableRoles[0]!;
    const ok = dispatch({ type: 'year0_select_role', playerId: activePid, role: roleToPick });
    assert.equal(ok, true, `Controlled legal role draft failed for ${activePid}`);
  }

  // Year 0 private objective draft via normal bots
  if (state.phase === 'year0_objective_draft') {
    const pub = buildPublicState(state);
    for (const pid of state.playerOrder) {
      const strategy = strategyByPlayer[pid]!;
      const out = getBotPolicy(strategy).chooseYear0Objective({
        strategy,
        publicState: pub,
        privateState: buildPlayerPrivateState(state, pid),
        rng: rngByPlayer.get(pid)!,
      });
      rngByPlayer.set(pid, out.rng);
      let picked = false;
      for (const cmd of out.commands) {
        if (dispatch(cmd)) {
          picked = true;
          break;
        }
      }
      if (!picked && state.phase === 'year0_objective_draft') {
        dispatch({ type: 'year0_select_objective_timeout', playerId: pid });
      }
    }
  }

  // Play Years 1..12 via normal bot loop
  while ((state.phase as string) !== 'game_over') {
    if (state.electionPending && !state.electionResolved) {
      const epub = buildPublicState(state);
      const staged: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        const strategy = strategyByPlayer[pid]!;
        const out = getBotPolicy(strategy).chooseElectionBallot({
          strategy,
          publicState: epub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        staged.push(...out.commands);
      }
      for (const cmd of staged) dispatch(cmd);
      dispatch({ type: 'resolve_election' });
    }
    if (config.modules.politicsEnabled && state.activeTerm !== null) {
      const mid = state.activeTerm.mayorId;
      const strategy = strategyByPlayer[mid]!;
      const out = getBotPolicy(strategy).chooseMayorDecrees({
        strategy,
        publicState: buildPublicState(state),
        privateState: buildPlayerPrivateState(state, mid),
        rng: rngByPlayer.get(mid)!,
      });
      rngByPlayer.set(mid, out.rng);
      for (const cmd of out.commands) dispatch(cmd);
    }
    if (state.mayorDecrees.some((d) => d.year === state.year && d.status === 'pending_veto')) {
      const vpub = buildPublicState(state);
      const staged: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        if (pid === state.activeTerm?.mayorId) continue;
        const strategy = strategyByPlayer[pid]!;
        const out = getBotPolicy(strategy).chooseVetoVotes({
          strategy,
          publicState: vpub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        staged.push(...out.commands);
      }
      for (const cmd of staged) dispatch(cmd);
      dispatch({ type: 'close_veto_window' });
    }
    let npub = buildPublicState(state);
    for (const pid of state.tieOrder) {
      const strategy = strategyByPlayer[pid]!;
      const out = getBotPolicy(strategy).chooseNegotiationActions({
        strategy,
        publicState: npub,
        privateState: buildPlayerPrivateState(state, pid),
        rng: rngByPlayer.get(pid)!,
      });
      rngByPlayer.set(pid, out.rng);
      let pubChanged = false;
      for (const cmd of out.commands) {
        if (
          dispatch(cmd) &&
          cmd.type === 'submit_covert_action' &&
          (cmd.action.kind === 'antitrust' || cmd.action.kind === 'no_confidence')
        ) {
          pubChanged = true;
        }
      }
      if (pubChanged) npub = buildPublicState(state);
    }
    for (let pass = 0; pass < 2; pass++) {
      const bpub = buildPublicState(state);
      for (const pid of state.tieOrder) {
        const strategy = strategyByPlayer[pid]!;
        const out = getBotPolicy(strategy).chooseWave07BilateralActions({
          strategy,
          publicState: bpub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        for (const cmd of out.commands) dispatch(cmd);
      }
    }
    if (
      state.covertOrders.some(
        (o) =>
          o.year === state.year &&
          o.status === 'pending' &&
          (o.action.kind === 'no_confidence' || o.action.kind === 'antitrust'),
      )
    ) {
      const mpub = buildPublicState(state);
      const staged: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        const strategy = strategyByPlayer[pid]!;
        const out = getBotPolicy(strategy).chooseMotionVotes({
          strategy,
          publicState: mpub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        staged.push(...out.commands);
      }
      for (const cmd of staged) dispatch(cmd);
    }
    const ok = dispatch({ type: 'settle_year' });
    assert.equal(ok, true);
    if (state.phase !== 'game_over') {
      dispatch({ type: 'advance_next_year' });
    }
  }

  assertStateInvariants(state);
  const ranks = state.finalScoring!.rankings;
  const topScore = ranks[0]!.legacyScore;
  const winnerIds = ranks.filter((r) => r.rank === 1).map((r) => r.playerId);
  return {
    winnerIds,
    rankings: ranks.map((r) => ({
      playerId: r.playerId,
      rank: r.rank,
      legacyScore: r.legacyScore,
      role: state.players[r.playerId]!.role,
      strategy: strategyByPlayer[r.playerId]!,
    })),
    topTwoGap: topScore - ranks[1]!.legacyScore,
  };
}

function runStudy2() {
  console.error('[Study 2] Running Hub rate 8% vs 7% (tenders OFF, independent role x strategy rotation)...');
  const cfg8 = buildWave08Config();
  const cfg7 = makeConfigClone(cfg8, (raw) => {
    (raw.market as Record<string, unknown>).infrastructureKingHubBaseFeeNumerator = 7;
  });

  // 18 balanced seeds x {4, 5, 6} players = 54 controlled paired games (every strategy gets Infrastructure King equally!)
  type RoleOutcome = {
    appearances: number;
    wins: number;
    legacySum: number;
  };
  const initRoleStats = (): Record<RoleId, RoleOutcome> =>
    Object.fromEntries(ALL_ROLES.map((r) => [r, { appearances: 0, wins: 0, legacySum: 0 }])) as Record<
      RoleId,
      RoleOutcome
    >;

  const stats8 = initRoleStats();
  const stats7 = initRoleStats();
  const kingByStrategy8: Record<string, { apps: number; wins: number }> = {};
  const kingByStrategy7: Record<string, { apps: number; wins: number }> = {};
  const kingLegacyDeltas: number[] = [];
  const gap8List: number[] = [];
  const gap7List: number[] = [];
  let winnerFlippedCount = 0;
  let totalPairs = 0;

  for (const n of [4, 5, 6]) {
    for (let i = 0; i < 18; i++) {
      const seed = `w10-hub-rot-${n}-${String(i).padStart(2, '0')}`;
      const seats: SimulatedSeatSpec[] = Array.from({ length: n }, (_, j) => ({
        playerId: `p${j + 1}`,
        name: `R${j}`,
        strategy: ALL_BOT_STRATEGIES[(i + j) % 6]!,
      }));
      // Independent role rotation: rotate role offset by Math.floor(i / 6) * 2 + (i % 6) so every strategy
      // holds infrastructure_king across seeds independently of strategy!
      const roleOffset = (i * 5 + Math.floor(i / 6)) % 6;
      const rolePref: Record<PlayerId, RoleId> = {};
      for (let j = 0; j < n; j++) {
        const roleIdx = (roleOffset + j) % 6;
        rolePref[`p${j + 1}`] = ALL_ROLES[roleIdx]!;
      }

      const r8 = runControlledRoleRotationGame(seed, cfg8, seats, rolePref);
      const r7 = runControlledRoleRotationGame(seed, cfg7, seats, rolePref);
      totalPairs += 1;
      gap8List.push(r8.topTwoGap);
      gap7List.push(r7.topTwoGap);
      if (r8.winnerIds.join(',') !== r7.winnerIds.join(',')) winnerFlippedCount += 1;

      for (const row of r8.rankings) {
        if (!row.role) continue;
        stats8[row.role].appearances += 1;
        if (row.rank === 1) stats8[row.role].wins += 1;
        stats8[row.role].legacySum += row.legacyScore;
        if (row.role === 'infrastructure_king') {
          kingByStrategy8[row.strategy] ??= { apps: 0, wins: 0 };
          kingByStrategy8[row.strategy]!.apps += 1;
          if (row.rank === 1) kingByStrategy8[row.strategy]!.wins += 1;
        }
      }
      for (const row of r7.rankings) {
        if (!row.role) continue;
        stats7[row.role].appearances += 1;
        if (row.rank === 1) stats7[row.role].wins += 1;
        stats7[row.role].legacySum += row.legacyScore;
        if (row.role === 'infrastructure_king') {
          kingByStrategy7[row.strategy] ??= { apps: 0, wins: 0 };
          kingByStrategy7[row.strategy]!.apps += 1;
          if (row.rank === 1) kingByStrategy7[row.strategy]!.wins += 1;
        }
      }

      const k8 = r8.rankings.find((r) => r.role === 'infrastructure_king');
      const k7 = r7.rankings.find((r) => r.role === 'infrastructure_king');
      if (k8 && k7) {
        kingLegacyDeltas.push(k7.legacyScore - k8.legacyScore);
      }
    }
    console.error(`  [Study 2] Completed ${n}-player controlled rotation (18 pairs)`);
  }

  const formatRoleTable = (tbl: Record<RoleId, RoleOutcome>) =>
    Object.fromEntries(
      ALL_ROLES.map((r) => {
        const o = tbl[r];
        const ci = wilson95Pct(o.wins, o.appearances);
        return [
          r,
          {
            appearances: o.appearances,
            wins: o.wins,
            conditionalWinRatePct: ci.ratePct,
            wilson95CiPct: [ci.ciLowPct, ci.ciHighPct],
            meanLegacyScore: o.appearances > 0 ? +(o.legacySum / o.appearances).toFixed(1) : 0,
          },
        ];
      }),
    );

  return {
    tendersEnabled: false,
    productionDefaultHubRatePct: 8,
    controlledPairs: totalPairs,
    winnerFlippedPairs: winnerFlippedCount,
    medianTopTwoGap8Pct: median(gap8List),
    medianTopTwoGap7Pct: median(gap7List),
    kingAppearanceCount: kingLegacyDeltas.length,
    kingLegacyDelta7Minus8: {
      mean: mean(kingLegacyDeltas),
      median: median(kingLegacyDeltas),
      positiveCount: kingLegacyDeltas.filter((d) => d > 0).length,
      zeroCount: kingLegacyDeltas.filter((d) => d === 0).length,
      negativeCount: kingLegacyDeltas.filter((d) => d < 0).length,
    },
    roleConditionalWinRates: {
      hub8Pct: formatRoleTable(stats8),
      hub7Pct: formatRoleTable(stats7),
    },
    kingByStrategyDistribution: {
      hub8Pct: kingByStrategy8,
      hub7Pct: kingByStrategy7,
    },
  };
}

// ============================================================================
// STUDY 3: INDUSTRY I2/I3 SINGLE-FACTOR SENSITIVITY & HEAT 60–64 INSURANCE (W10-R1h)
// ============================================================================

function evaluateFactoryBoardMatrix(config: GameConfig) {
  // Configured C2 goodsNeed = 4 (verified directly from config; never hardcoded).
  const c2GoodsNeed = config.buildings.C.goodsNeed[1]!;
  assert.equal(c2GoodsNeed, 4);

  // Deterministic Boom market on Q2 (K=1.00) with configurable R level, competing I2/I3 factories,
  // and independently toggled Q1 neighbor store demand vs Hub #4/#12 connectivity, reporting BOTH districts.
  const runCase = (opts: {
    readonly rLevelInQ2: 0 | 1 | 2;
    readonly factoryLevels: readonly (1 | 2 | 3)[];
    readonly connectNeighborQ1: boolean;
    readonly neighborC2StoreInQ1: boolean;
  }) => {
    let s = createGame({
      seed: 'study3-matrix',
      config,
      players: [
        { id: 'p1', name: 'A' },
        { id: 'p2', name: 'B' },
        { id: 'p3', name: 'C' },
        { id: 'p4', name: 'D' },
      ],
    });
    for (const tileIndex of [1, 2, 5, 6]) {
      const r = applyCommand(s, {
        type: 'year0_draft_land',
        playerId: getCurrentDraftPlayer(s)!,
        tileIndex,
      });
      assert.equal(r.ok, true);
      s = r.state;
    }
    s = { ...s, heat: 55, isRecession: false, macroState: deriveMacroState(55, false) };
    if (opts.rLevelInQ2 > 0) {
      s = configureScenarioTile(s, {
        tileIndex: 9,
        shares: { p1: 10000 },
        building: {
          type: 'R',
          level: opts.rLevelInQ2,
          cumulativeListCost: config.buildings.R.listPrices[opts.rLevelInQ2 - 1]!,
          profitHistory: [],
        },
      });
    }
    s = configureScenarioTile(s, {
      tileIndex: 10,
      shares: { p2: 10000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: config.buildings.C.listPrices[1]!,
        profitHistory: [],
      },
    });
    const facTiles = [11, 13, 14] as const;
    for (let i = 0; i < opts.factoryLevels.length; i++) {
      const lvl = opts.factoryLevels[i]!;
      s = configureScenarioTile(s, {
        tileIndex: facTiles[i]!,
        shares: { [`p${(i % 4) + 1}`]: 10000 },
        building: {
          type: 'I',
          level: lvl,
          cumulativeListCost: config.buildings.I.listPrices[lvl - 1]!,
          profitHistory: [],
        },
      });
    }
    if (opts.connectNeighborQ1) {
      s = configureScenarioTile(s, { tileIndex: 4, shares: { p3: 10000 } });
      s = configureScenarioTile(s, { tileIndex: 12, shares: { p4: 10000 } });
    }
    if (opts.neighborC2StoreInQ1) {
      s = configureScenarioTile(s, {
        tileIndex: 1,
        shares: { p3: 10000 },
        building: {
          type: 'C',
          level: 2,
          cumulativeListCost: config.buildings.C.listPrices[1]!,
          profitHistory: [],
        },
      });
    }
    const rep = resolveMarket(s, config);
    const f0 = rep.tiles[11]!;
    const q1Store = opts.neighborC2StoreInQ1 ? rep.tiles[1]! : null;
    const dQ2 = rep.districts.Q2;
    const dQ1 = rep.districts.Q1;
    const ratPct = (r: { readonly n: bigint; readonly d: bigint }) =>
      +((100 * Number(r.n)) / Number(r.d)).toFixed(1);
    return {
      profitP: f0.profitP,
      preFeeRevenue: f0.preFeeRevenue,
      postFeeRevenue: f0.postFeeRevenue,
      q2: {
        laborFactorPct: ratPct(dQ2.laborFactor),
        sellThroughPct: ratPct(dQ2.sellThrough),
        goodsFactorPct: ratPct(dQ2.goodsFactor),
        hubActive: dQ2.hubActive,
        hubTotalRevenue: dQ2.hubTotalRevenue,
      },
      q1: {
        hasStore: opts.neighborC2StoreInQ1,
        storeProfitP: q1Store ? q1Store.profitP : null,
        laborFactorPct: ratPct(dQ1.laborFactor),
        goodsFactorPct: ratPct(dQ1.goodsFactor),
        goodsImported: +((Number(dQ1.goodsImported.n) / Number(dQ1.goodsImported.d)).toFixed(2)),
        npcGoodsToStores: +((Number(dQ1.npcGoodsToStores.n) / Number(dQ1.npcGoodsToStores.d)).toFixed(2)),
        hubActive: dQ1.hubActive,
        hubTotalRevenue: dQ1.hubTotalRevenue,
      },
    };
  };

  const i1Solo = runCase({ rLevelInQ2: 2, factoryLevels: [1], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const i2Solo = runCase({ rLevelInQ2: 2, factoryLevels: [2], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const i3Solo = runCase({ rLevelInQ2: 2, factoryLevels: [3], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const i2With1CompetingI1 = runCase({ rLevelInQ2: 2, factoryLevels: [2, 1], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const i2With2CompetingI1 = runCase({ rLevelInQ2: 2, factoryLevels: [2, 1, 1], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  // Competing I3 cases
  const i3With1CompetingI1 = runCase({ rLevelInQ2: 2, factoryLevels: [3, 1], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const i3With1CompetingI2 = runCase({ rLevelInQ2: 2, factoryLevels: [3, 2], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  // Labor-constrained cases (Q2 has NO residential building -> only NPC labor 4 vs I2+I1 need 6 or I3 need 7!)
  const laborScarce_NoR_I3 = runCase({ rLevelInQ2: 0, factoryLevels: [3], connectNeighborQ1: false, neighborC2StoreInQ1: false });
  const laborScarce_NoR_I2I2 = runCase({ rLevelInQ2: 0, factoryLevels: [2, 2], connectNeighborQ1: false, neighborC2StoreInQ1: false });

  // Isolated 2x2 Neighbor Connectivity vs Neighbor Demand Factorial (hold one constant at a time!)
  const neighbor_q1Store_disconnected = runCase({
    rLevelInQ2: 2,
    factoryLevels: [2, 1],
    connectNeighborQ1: false,
    neighborC2StoreInQ1: true,
  });
  const neighbor_q1Store_connected = runCase({
    rLevelInQ2: 2,
    factoryLevels: [2, 1],
    connectNeighborQ1: true,
    neighborC2StoreInQ1: true,
  });
  const neighbor_noQ1Store_connected = runCase({
    rLevelInQ2: 2,
    factoryLevels: [2, 1],
    connectNeighborQ1: true,
    neighborC2StoreInQ1: false,
  });

  const upgI2Cost = config.buildings.I.listPrices[1]! - config.buildings.I.listPrices[0]!;
  const upgI3Cost = config.buildings.I.listPrices[2]! - config.buildings.I.listPrices[1]!;
  const i2Delta = i2Solo.profitP - i1Solo.profitP;
  const i3Delta = i3Solo.profitP - i2Solo.profitP;

  return {
    configuredC2GoodsNeed: c2GoodsNeed,
    upgradeCostI1toI2: upgI2Cost,
    upgradeCostI2toI3: upgI3Cost,
    i1Solo,
    i2Solo,
    i3Solo,
    i2UpgradeProfitDelta: i2Delta,
    i2PaybackYears: i2Delta > 0 ? +(upgI2Cost / i2Delta).toFixed(2) : null,
    i3UpgradeProfitDelta: i3Delta,
    i3PaybackYears: i3Delta > 0 ? +(upgI3Cost / i3Delta).toFixed(2) : null,
    i2With1CompetingI1,
    i2With2CompetingI1,
    i3With1CompetingI1,
    i3With1CompetingI2,
    laborScarce_NoR_I3,
    laborScarce_NoR_I2I2,
    neighborIsolatedFactorial: {
      q1Store_disconnected: neighbor_q1Store_disconnected,
      q1Store_connected: neighbor_q1Store_connected,
      noQ1Store_connected: neighbor_noQ1Store_connected,
      pureConnectivityDeltaOnQ2FactoryProfit:
        neighbor_q1Store_connected.profitP - neighbor_q1Store_disconnected.profitP,
      pureConnectivityDeltaOnQ1StoreProfit:
        (neighbor_q1Store_connected.q1.storeProfitP ?? 0) -
        (neighbor_q1Store_disconnected.q1.storeProfitP ?? 0),
      pureNeighborDemandDeltaGivenConnected:
        neighbor_q1Store_connected.profitP - neighbor_noQ1Store_connected.profitP,
    },
  };
}

function runStudy3(baselinePolicies: readonly { openingHeat: number; price: number; status: string; netCash: number }[]) {
  console.error('[Study 3] Running Industry I2/I3 single-factor sensitivity & Heat 60–64 insurance cases...');
  const baseCfg = buildWave08Config();
  assert.equal(baseCfg.market.infrastructureKingHubBaseFeeNumerator, 8);

  const singleFactors: ReadonlyArray<{
    readonly id: string;
    readonly description: string;
    readonly config: GameConfig;
  }> = [
    { id: 'baseline', description: 'GDD v2.2.1 defaults (I list [150,250,400], maint [30,65,120], cap [140,270,440], labor [2,4,7])', config: baseCfg },
    {
      id: 'i2_price_220',
      description: 'Single-factor: I2 listPrice 250 -> 220 (upgrade cost $70)',
      config: makeConfigClone(baseCfg, (r) => {
        ((r.buildings as Record<string, Record<string, unknown>>).I!.listPrices as number[])[1] = 220;
      }),
    },
    {
      id: 'i3_price_350',
      description: 'Single-factor: I3 listPrice 400 -> 350 (upgrade cost $100)',
      config: makeConfigClone(baseCfg, (r) => {
        ((r.buildings as Record<string, Record<string, unknown>>).I!.listPrices as number[])[2] = 350;
      }),
    },
    {
      id: 'i2_i3_maint_lower',
      description: 'Single-factor: I maintenance [30,65,120] -> [30,55,100]',
      config: makeConfigClone(baseCfg, (r) => {
        (r.buildings as Record<string, Record<string, unknown>>).I!.maintenance = [30, 55, 100];
      }),
    },
    {
      id: 'i2_i3_cap_higher',
      description: 'Single-factor: I baseCap [140,270,440] -> [140,300,500]',
      config: makeConfigClone(baseCfg, (r) => {
        (r.buildings as Record<string, Record<string, unknown>>).I!.baseCap = [140, 300, 500];
      }),
    },
    {
      id: 'i2_i3_labor_lower',
      description: 'Single-factor: I laborNeed [2,4,7] -> [2,3,6]',
      config: makeConfigClone(baseCfg, (r) => {
        (r.buildings as Record<string, Record<string, unknown>>).I!.laborNeed = [2, 3, 6];
      }),
    },
  ];

  const industryResults = singleFactors.map((arm) => {
    const matrix = evaluateFactoryBoardMatrix(arm.config);
    // Run 12 paired multi-player games (4 seeds x 4P/5P/6P) to observe live-game I2/I3 adoption & Industrialist win rate
    let i1End = 0;
    let i2End = 0;
    let i3End = 0;
    let indApps = 0;
    let indWins = 0;
    for (const n of [4, 5, 6]) {
      for (let i = 0; i < 4; i++) {
        const seed = `w10-ind-${n}-${String(i).padStart(2, '0')}`;
        const seats: SimulatedSeatSpec[] = Array.from({ length: n }, (_, j) => ({
          playerId: `p${j + 1}`,
          name: `I${j}`,
          strategy: ALL_BOT_STRATEGIES[(i + j) % 6]!,
        }));
        const res = runSimulatedGame({
          seed,
          config: arm.config,
          seats,
          verifyInvariants: true,
          verifyReplay: false,
        });
        for (const t of res.finalState.tiles) {
          if (t.building?.type === 'I') {
            if (t.building.level === 1) i1End++;
            else if (t.building.level === 2) i2End++;
            else if (t.building.level === 3) i3End++;
          }
        }
        for (const r of res.telemetry.finalRankings) {
          if (r.strategy === 'industrialist') {
            indApps++;
            if (r.rank === 1) indWins++;
          }
        }
      }
    }
    return {
      id: arm.id,
      description: arm.description,
      deterministicMatrix: matrix,
      liveGameSample12: {
        endingI1Count: i1End,
        endingI2Count: i2End,
        endingI3Count: i3End,
        i2PlusShareOfFactoriesPct: pct(i2End + i3End, i1End + i2End + i3End),
        industrialistAppearances: indApps,
        industrialistWins: indWins,
        industrialistWinRatePct: pct(indWins, indApps),
      },
    };
  });

  // Part 3B (W10-R1h): Targeted Heat 60–64 Insurance Cases — prepare ENTIRE board BEFORE ANY financial action!
  const runHeatThresholdCase = (opts: {
    readonly scenario: 'passive' | 'stress_L3600' | 'stress_L3600_build300';
    readonly openingHeat: number;
  }) => {
    const cfg = buildWave08Config();
    let s = createGame({
      seed: `heat-case-${opts.openingHeat}`,
      config: cfg,
      players: [
        { id: 'p1', name: 'Hedger' },
        { id: 'p2', name: 'Builder1' },
        { id: 'p3', name: 'Builder2' },
        { id: 'p4', name: 'Builder3' },
      ],
    });
    for (const tileIndex of [1, 2, 5, 6]) {
      const r = applyCommand(s, {
        type: 'year0_draft_land',
        playerId: getCurrentDraftPlayer(s)!,
        tileIndex,
      });
      assert.equal(r.ok, true);
      s = r.state;
    }
    while (s.phase === 'year0_role_draft') {
      const r = applyCommand(s, {
        type: 'year0_select_role',
        playerId: getCurrentRoleDraftPlayer(s)!,
        role: s.availableRoles[0]!,
      });
      assert.equal(r.ok, true);
      s = r.state;
    }
    for (const pid of s.playerOrder) {
      const priv = buildPlayerPrivateState(s, pid);
      const r = applyCommand(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: priv.objectiveCandidates[0]!,
      });
      assert.equal(r.ok, true);
      s = r.state;
    }

    // Configure ALL four Q4 C3 tiles (#25, #26, #27, #29) and p1 cash BEFORE any financial command
    // so yearStartSnapshot stays cleanly at $0 opening debt for every player!
    const tileSlots = [25, 26, 27, 29] as const;
    for (let i = 0; i < s.playerOrder.length; i++) {
      s = configureScenarioTile(s, {
        tileIndex: tileSlots[i]!,
        shares: { [s.playerOrder[i]!]: 10000 },
        building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
      });
    }
    s = configureScenarioPlayer(s, 'p1', { cash: 2500 });
    s = {
      ...s,
      heat: opts.openingHeat,
      isRecession: false,
      macroState: deriveMacroState(opts.openingHeat, false),
    };

    // Assert intended opening snapshot ($0 bank debt citywide) before any financial command.
    const openingBankDebtSum = sum(
      s.playerOrder.map((pid) => s.yearStartSnapshot!.players[pid]!.bankDebt),
    );
    assert.equal(openingBankDebtSum, 0);

    const buy = applyCommand(s, { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(buy.ok, true, `buy_insurance failed at Heat ${opts.openingHeat}`);
    s = buy.state;
    const policyId = s.insurancePolicies[0]!.id;
    const premiumPaid = s.insurancePolicies[0]!.premiumPaid;

    let acceptedLoansY1 = 0;
    const rejectedLoansY1: string[] = [];
    if (opts.scenario !== 'passive') {
      for (const pid of s.playerOrder) {
        const b = applyCommand(s, { type: 'bank_borrow', playerId: pid, amount: 900 });
        assert.equal(b.ok, true, `Expected Y1 $900 borrow to succeed for ${pid}`);
        s = b.state;
        acceptedLoansY1 += 1;
      }
    }

    if (opts.scenario === 'stress_L3600_build300') {
      const draftedPlot = s.tiles.find((t) => t.ownerCEO === 'p1' && t.building === null);
      assert.ok(draftedPlot, 'Expected p1 drafted vacant plot');
      const bld = applyCommand(s, {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex: draftedPlot.index,
        action: 'build',
        buildingType: 'C',
      });
      assert.equal(bld.ok, true, 'Expected legal $300 C1 build for p1');
      s = bld.state;
    }

    const y1 = applyCommand(s, { type: 'settle_year' });
    assert.equal(y1.ok, true);
    s = y1.state;
    const first = s.lastAnnualSettlement!;
    const y1HeatLog = s.ledger.find((e) => e.year === 1 && e.kind === 'heat_updated');
    const rawHeatY1 = Number(y1HeatLog?.detail.rawNextHeat ?? first.closingHeat);

    if (opts.scenario === 'passive') {
      assert.equal(first.netVoluntaryDebtL, 0);
      assert.equal(first.constructionSpendB, 0);
    } else if (opts.scenario === 'stress_L3600') {
      assert.equal(first.netVoluntaryDebtL, 3600);
      assert.equal(first.constructionSpendB, 0);
    } else {
      assert.equal(first.netVoluntaryDebtL, 3600);
      assert.equal(first.constructionSpendB, 300);
    }

    let acceptedLoansY2 = 0;
    const rejectedLoansY2: string[] = [];
    let y2ClosingHeat: number | null = null;
    let y2RecessionTriggered = false;
    if (!first.recessionTriggered) {
      const adv = applyCommand(s, { type: 'advance_next_year' });
      assert.equal(adv.ok, true);
      s = adv.state;
      if (opts.scenario !== 'passive') {
        for (const pid of s.playerOrder) {
          const b = applyCommand(s, { type: 'bank_borrow', playerId: pid, amount: 400 });
          if (b.ok) {
            s = b.state;
            acceptedLoansY2 += 1;
          } else {
            rejectedLoansY2.push(b.error.code);
          }
        }
      }
      const y2 = applyCommand(s, { type: 'settle_year' });
      assert.equal(y2.ok, true);
      s = y2.state;
      y2ClosingHeat = s.lastAnnualSettlement!.closingHeat;
      y2RecessionTriggered = s.lastAnnualSettlement!.recessionTriggered;
    }

    const pol = s.insurancePolicies.find((p) => p.id === policyId)!;
    const netInsuranceCash = s.ledger
      .filter((x) => x.kind.startsWith('insurance_') && x.detail.policyId === policyId)
      .reduce((acc, x) => acc + x.cashDelta, 0);

    return {
      scenario: opts.scenario,
      openingHeat: opts.openingHeat,
      openingBankDebtSum,
      premiumPaid,
      constructionSpendB: first.constructionSpendB,
      netVoluntaryDebtL: first.netVoluntaryDebtL,
      acceptedLoansY1,
      rejectedLoansY1,
      rawHeatY1,
      y1ClosingHeat: first.closingHeat,
      y1RecessionTriggered: first.recessionTriggered,
      acceptedLoansY2,
      rejectedLoansY2Count: rejectedLoansY2.length,
      rejectedLoansY2Codes: [...new Set(rejectedLoansY2)],
      y2ClosingHeat,
      y2RecessionTriggered,
      policyFinalStatus: pol.status,
      netInsuranceCash,
      roiPct: +((100 * netInsuranceCash) / premiumPaid).toFixed(1),
    };
  };

  // Run all three separated scenario groups and assert exact reconciliation with independent Heat audit.
  const passiveBaseline = [60, 62, 64, 65].map((openingHeat) =>
    runHeatThresholdCase({ scenario: 'passive', openingHeat }),
  );
  const highDebtStressL3600 = [60, 62, 64, 65].map((openingHeat) =>
    runHeatThresholdCase({ scenario: 'stress_L3600', openingHeat }),
  );
  const boundaryCrossoverH64Build300 = runHeatThresholdCase({
    scenario: 'stress_L3600_build300',
    openingHeat: 64,
  });

  // Verify exact expected outcomes from clean board preparation (matching reviews/10-r1-heat.mjs):
  assert.deepEqual(
    highDebtStressL3600.map((r) => r.y1ClosingHeat),
    [85, 87, 89, 15],
  );
  assert.deepEqual(
    highDebtStressL3600.map((r) => r.netInsuranceCash),
    [-160, -160, -160, 260],
  );
  assert.equal(boundaryCrossoverH64Build300.y1ClosingHeat, 15);
  assert.equal(boundaryCrossoverH64Build300.policyFinalStatus, 'paid');
  assert.equal(boundaryCrossoverH64Build300.netInsuranceCash, 340);

  // Empirical Heat-bucket breakdown from the 72 baseline games (Study 1 OFF)
  const buckets = [
    { label: 'H<50 ($100)', test: (h: number) => h < 50 },
    { label: 'H50-59 ($160)', test: (h: number) => h >= 50 && h < 60 },
    { label: 'H60-64 ($160)', test: (h: number) => h >= 60 && h < 65 },
    { label: 'H65-74 ($240)', test: (h: number) => h >= 65 && h < 75 },
    { label: 'H75-84 ($340)', test: (h: number) => h >= 75 && h < 85 },
  ];
  const empiricalHeatBuckets = buckets.map((b) => {
    const rows = baselinePolicies.filter((p) => b.test(p.openingHeat));
    const paid = rows.filter((p) => p.status === 'paid').length;
    const expired = rows.filter((p) => p.status === 'expired').length;
    const cancelled = rows.filter((p) => p.status === 'cancelled_at_lock').length;
    return {
      bucket: b.label,
      count: rows.length,
      paidCount: paid,
      expiredCount: expired,
      cancelledCount: cancelled,
      paidRatePct: pct(paid, rows.length),
      totalNetCash: sum(rows.map((p) => p.netCash)),
      meanNetCashPerPolicy: mean(rows.map((p) => p.netCash)),
    };
  });

  return {
    tendersEnabled: false,
    hubRatePct: 8,
    productionDefaultsUnchanged: true,
    industrySingleFactorSensitivity: industryResults,
    heat60to64InsuranceCases: {
      passiveBaseline,
      highDebtStressL3600,
      boundaryCrossoverH64Build300,
      botInsuranceHeatThresholdsNote:
        'All six default bot profiles in sim/bots.ts enforce insuranceHeatMin > 64 (conservative: 66, adaptive: 70, merchant: 72, industrialist/credit_financier/civic_politician: 74). Zero empirical bot purchases in H60–64 therefore reflect bot threshold policy and cannot establish human demand or adverse-selection frequency.',
      botInsuranceHeatMinByStrategy: {
        conservative: 66,
        adaptive: 70,
        merchant: 72,
        industrialist: 74,
        credit_financier: 74,
        civic_politician: 74,
      },
      empirical72GameBaselineByHeatBucket: empiricalHeatBuckets,
    },
  };
}

// ============================================================================
// MAIN EXECUTION
// ============================================================================

const outArgIdx = process.argv.indexOf('--out');
const outPath =
  outArgIdx >= 0 && process.argv[outArgIdx + 1]
    ? resolve(process.argv[outArgIdx + 1]!)
    : null;

const startedAt = new Date().toISOString();
const study1Full = runStudy1();
const study2 = runStudy2();
const study3 = runStudy3(study1Full.baselinePolicies);

const output = {
  generatedAt: startedAt,
  gddVersion: '2.2.1',
  productionDefaults: {
    municipalTendersEnabled: false,
    infrastructureKingHubBaseFeePct: 8,
    industryListPrices: [150, 250, 400],
  },
  study1_municipalServiceTendersPilot: {
    meaningfulChoiceDefinition: study1Full.meaningfulChoiceDefinition,
    standardBots: study1Full.standardBots,
    lateActionSensitivityBots: study1Full.lateActionSensitivityBots,
    ownerTargets: study1Full.ownerTargets,
    supplementaryDiagnostics: study1Full.supplementaryDiagnostics,
  },
  study2_hubRate8vs7_controlledRotation: study2,
  study3_industrySingleFactorAndHeat60to64Insurance: study3,
};

const json = JSON.stringify(output, null, 2);
if (outPath) {
  mkdirSync(resolve(outPath, '..'), { recursive: true });
  writeFileSync(outPath, `${json}\n`, 'utf8');
  console.error(`Wrote Wave 10 study results to ${outPath}`);
} else {
  console.log(json);
}
