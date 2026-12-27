import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  computeVoterElectionWeight,
  configureScenarioCityBudget,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  getBankLiquidationLots,
  replayFromBundle,
  serializeGameState,
  settleYear,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

function cloneConfigWith(mutator: (cfg: Record<string, unknown>) => void): GameConfig {
  const raw = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
  mutator(raw);
  return validateConfig(raw);
}

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    `Expected command ${cmd.type} to succeed, got: ${res.ok ? '' : `[${res.error.code}] ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

function mustReject(state: GameState, cmd: GameCommand, expectedCode: string): void {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected command ${cmd.type} to fail with ${expectedCode}`);
  if (!res.ok) {
    assert.equal(res.error.code, expectedCode);
    assert.equal(res.state, state);
  }
}

function createPoliticsGame(
  seed: string,
  extraModules?: Partial<GameConfig['modules']>,
): GameState {
  const cfg = cloneConfigWith((raw) => {
    const mods = raw.modules as Record<string, unknown>;
    mods.politicsEnabled = true;
    mods.objectivesEnabled = true;
    if (extraModules) {
      for (const [k, v] of Object.entries(extraModules)) {
        mods[k] = v;
      }
    }
  });
  let s = createGame({
    seed,
    config: cfg,
    players: [
      { id: 'p1', name: 'An' },
      { id: 'p2', name: 'Binh' },
      { id: 'p3', name: 'Chi' },
      { id: 'p4', name: 'Dung' },
    ],
  });
  for (const pid of s.draftOrder) {
    s = mustApply(s, { type: 'year0_draft_land_timeout', playerId: pid });
  }
  return s;
}

function advanceIdleToYear(state: GameState, targetYear: number): GameState {
  let s = state;
  while (s.year < targetYear) {
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
  }
  assert.equal(s.year, targetYear);
  return s;
}

describe('Wave 04 Politics, Term Budgets, Audits & Covert Actions (AC14, AC15)', () => {
  it('AC14: $500 campaign receipts during a flat-revenue term leave termOperatingBudgetDelta at $0 and fail Supreme Leader (while real operating surplus >= $400 or revenue growth passes)', () => {
    // 1) AC14 negative case: only $500 campaign receipts during Term 1 (Years 4-6), flat $0 revenue.
    let s = createPoliticsGame('ac14-campaign-only');
    s = advanceIdleToYear(s, 4);
    s = configureScenarioPlayer(s, 'p1', { secretObjective: 'supreme_leader' });
    assert.equal(s.electionPending, true);
    assert.equal(s.previousYearCityRevenue, 0);

    // p1 submits secret election ballot with $500 campaign spend: locked in escrow until resolve_election!
    s = mustApply(s, {
      type: 'submit_election_bid',
      playerId: 'p1',
      candidateId: 'p1',
      campaignSpend: 500,
    });
    assert.equal(s.players.p1!.lockedCash, 500);
    assert.equal(s.actualCityBudget, 0);
    assert.equal(s.publishedCityBudget, 0);

    // Resolving election settles campaign spend into actual & published budgets, NOT termOperatingBudgetDelta!
    s = mustApply(s, { type: 'resolve_election' });
    assert.equal(s.players.p1!.lockedCash, 0);
    assert.equal(s.actualCityBudget, 500);
    assert.equal(s.publishedCityBudget, 500);
    assert.equal(s.activeTerm!.mayorId, 'p1');
    assert.equal(s.activeTerm!.startYear, 4);
    assert.equal(s.activeTerm!.scheduledEndYear, 6);
    assert.equal(s.activeTerm!.baselineCityRevenue, 0);
    assert.equal(s.termOperatingBudgetDelta, 0);

    // Complete Years 4, 5, 6 outside recession with flat revenue (0) and zero operating budget flows.
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, { type: 'settle_year' });

    assert.equal(s.completedTerms.length, 1);
    assert.equal(s.completedTerms[0]!.operatingBudgetDelta, 0);
    assert.equal(s.completedTerms[0]!.qualifiedForSupremeLeader, false);
    assert.equal(s.players.p1!.supremeLeaderQualified, false);

    // Carry to Year 12 and confirm Supreme Leader objective fails (+0 pts).
    let y12 = advanceIdleToYear(mustApply(s, { type: 'advance_next_year' }), 12);
    y12 = mustApply(y12, { type: 'settle_year' });
    assert.equal(y12.finalScoring!.players.p1!.objectiveAchieved, false);
    assert.equal(y12.finalScoring!.players.p1!.objectiveBonus, 0);

    // 2) Positive control A: operating budget delta >= $400 (from wealth tax, NOT campaign funds) qualifies Supreme Leader (+1,100 pts)!
    let posBudget = createPoliticsGame('ac14-operating-surplus');
    posBudget = advanceIdleToYear(posBudget, 4);
    posBudget = configureScenarioPlayer(posBudget, 'p1', {
      secretObjective: 'supreme_leader',
      cash: 11000, // Wealth tax > $400 across term!
    });
    posBudget = mustApply(posBudget, {
      type: 'submit_election_bid',
      playerId: 'p1',
      candidateId: 'p1',
      campaignSpend: 900,
    });
    posBudget = mustApply(posBudget, { type: 'resolve_election' });
    assert.equal(posBudget.activeTerm!.mayorId, 'p1');
    posBudget = mustApply(posBudget, { type: 'settle_year' });
    posBudget = mustApply(posBudget, { type: 'advance_next_year' });
    posBudget = mustApply(posBudget, { type: 'settle_year' });
    posBudget = mustApply(posBudget, { type: 'advance_next_year' });
    posBudget = mustApply(posBudget, { type: 'settle_year' });
    assert.ok(posBudget.completedTerms[0]!.operatingBudgetDelta >= 400);
    assert.equal(posBudget.completedTerms[0]!.qualifiedForSupremeLeader, true);
    assert.equal(posBudget.players.p1!.supremeLeaderQualified, true);

    let posEnd = advanceIdleToYear(mustApply(posBudget, { type: 'advance_next_year' }), 12);
    posEnd = mustApply(posEnd, { type: 'settle_year' });
    assert.equal(posEnd.finalScoring!.players.p1!.objectiveAchieved, true);
    assert.equal(posEnd.finalScoring!.players.p1!.objectiveBonus, 1100);

    // 3) Negative control B: finishing term in recession fails Supreme Leader even with >= $400 operating surplus!
    let recTerm = createPoliticsGame('ac14-recession-end');
    recTerm = advanceIdleToYear(recTerm, 4);
    recTerm = configureScenarioPlayer(recTerm, 'p1', {
      secretObjective: 'supreme_leader',
      cash: 11000,
    });
    recTerm = mustApply(recTerm, {
      type: 'submit_election_bid',
      playerId: 'p1',
      candidateId: 'p1',
      campaignSpend: 900,
    });
    recTerm = mustApply(recTerm, { type: 'resolve_election' });
    recTerm = mustApply(recTerm, { type: 'settle_year' });
    recTerm = mustApply(recTerm, { type: 'advance_next_year' });
    recTerm = mustApply(recTerm, { type: 'settle_year' });
    recTerm = mustApply(recTerm, { type: 'advance_next_year' });
    recTerm = configureScenarioMacro(recTerm, { heat: 15, isRecession: true }); // Year 6 ends at H=25 (still recession!)
    recTerm = mustApply(recTerm, { type: 'settle_year' });
    assert.equal(recTerm.isRecession, true);
    assert.equal(recTerm.completedTerms[0]!.qualifiedForSupremeLeader, false);
    assert.equal(recTerm.players.p1!.supremeLeaderQualified, false);
  });

  it('AC15: mayor embezzling $400 from $1,600 budget leaves $1,200/$1,600, successful audit fines $800 ($400 auditor / $400 city), reconciles once to $1,600/$1,600 with term delta 0, and never double-counts the fine', () => {
    let s = createPoliticsGame('ac15-exact-audit', { rolesEnabled: true });
    s = advanceIdleToYear(s, 4);
    s = configureScenarioPlayer(s, 'p2', { secretObjective: 'guardian_of_justice' });
    s = configureScenarioPlayer(s, 'p3', { role: 'media_mogul' });

    // Elect p1 as Mayor cleanly with $0 campaign spend (all others vote for p1 so budget starts exact $1,600).
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p1',
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
    assert.equal(s.activeTerm!.mayorId, 'p1');

    // Set both actual and published city budgets to exact $1,600 (GDD Section 7 example).
    s = configureScenarioCityBudget(s, 1600);
    assert.equal(s.actualCityBudget, 1600);
    assert.equal(s.publishedCityBudget, 1600);
    assert.equal(s.termOperatingBudgetDelta, 0);

    const mayorCashBefore = s.players.p1!.cash;
    const auditorCashBefore = s.players.p2!.cash;

    // Mayor embezzles $400 (max = min(floor(0.25 * 1600), 400) = $400).
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'embezzlement', amount: 400 },
    });
    assert.equal(s.actualCityBudget, 1200);
    assert.equal(s.publishedCityBudget, 1600); // Unchanged until reconciliation!
    assert.equal(s.termOperatingBudgetDelta, -400);
    assert.equal(s.players.p1!.cash, mayorCashBefore + 400);

    // Check privacy boundaries before audit:
    // - PublicState shows unaudited $1,600 and ZERO embezzlement info.
    // - Non-mayor p2 sees actualCityBudget = null, authorizedEmbezzlementLog = null.
    // - Mayor p1 sees actualCityBudget = 1200 and embezzlementLog.
    // - Media Mogul p3 sees log ONLY after using free once-per-term inspection (still no actualCityBudget).
    const pubBefore = buildPublicState(s);
    assert.equal(pubBefore.publishedCityBudget, 1600);
    assert.equal(pubBefore.publishedCityBudgetUnaudited, true);
    assert.equal(pubBefore.publicDecrees.length, 0);
    assert.equal(pubBefore.publicLedger.some((e) => e.kind === 'mayor_embezzled'), false);

    const privP2 = buildPlayerPrivateState(s, 'p2');
    assert.equal(privP2.actualCityBudget, null);
    assert.equal(privP2.authorizedEmbezzlementLog, null);

    const privP1 = buildPlayerPrivateState(s, 'p1');
    assert.equal(privP1.actualCityBudget, 1200);
    assert.equal(privP1.authorizedEmbezzlementLog!.length, 1);
    assert.equal(privP1.authorizedEmbezzlementLog![0]!.amount, 400);

    assert.equal(buildPlayerPrivateState(s, 'p3').authorizedEmbezzlementLog, null);
    s = mustApply(s, { type: 'inspect_embezzlement_log', playerId: 'p3' });
    const privP3After = buildPlayerPrivateState(s, 'p3');
    assert.equal(privP3After.actualCityBudget, null);
    assert.equal(privP3After.authorizedEmbezzlementLog!.length, 1);
    assert.equal(privP3After.authorizedEmbezzlementLog![0]!.amount, 400);
    // Second inspection in same term rejected.
    mustReject(s, { type: 'inspect_embezzlement_log', playerId: 'p3' }, 'INSPECTION_ALREADY_USED');

    // p2 files Audit ($250, 1 AP).
    s = mustApply(s, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'audit' },
    });
    assert.equal(s.players.p2!.cash, auditorCashBefore - 250);

    // Resolve through Step 3 covert explicitly so we inspect exact post-audit state!
    s = mustApply(s, { type: 'resolve_auction' });
    s = mustApply(s, { type: 'resolve_construction' });
    s = mustApply(s, { type: 'resolve_covert' });

    // Exact GDD Section 7 numbers:
    // - Mayor fined $800 (net cash change: +$400 stolen - $800 fine = -$400), credit -150 (700 -> 550), removed!
    // - Auditor receives $400 reward (net cash change: -$250 fee + $400 reward = +$150), successfulAudits = 1!
    // - Both city budgets reconcile ONCE to exact $1,600 (NEVER $2,000!), term operating delta was 0 (-400 + 400 = 0)!
    assert.equal(s.actualCityBudget, 1600);
    assert.equal(s.publishedCityBudget, 1600);
    assert.equal(s.activeTerm, null);
    assert.equal(s.completedTerms.length, 1);
    assert.equal(s.completedTerms[0]!.removedMidterm, true);
    assert.equal(s.completedTerms[0]!.operatingBudgetDelta, 0);
    assert.equal(s.termOperatingBudgetDelta, 0);
    assert.equal(s.pendingSpecialElection, true);
    assert.equal(s.players.p1!.cash, mayorCashBefore - 400);
    assert.equal(s.players.p1!.creditScore, 550);
    assert.equal(s.players.p2!.cash, auditorCashBefore + 150);
    assert.equal(s.players.p2!.successfulAudits, 1);

    // Finish Year 4 and confirm budget stays exact $1,600 (never double-counted!) and Year 5 opens special election!
    s = mustApply(s, { type: 'resolve_market' });
    s = mustApply(s, { type: 'resolve_year_end' });
    assert.equal(s.actualCityBudget, 1600);
    assert.equal(s.publishedCityBudget, 1600);

    const y5 = mustApply(s, { type: 'advance_next_year' });
    assert.equal(y5.year, 5);
    assert.equal(y5.electionPending, true);

    // Clean audit check: elect p4 in Year 5 (no embezzlement), p3 audits -> loses $250 fee and -30 credit (700 -> 670).
    let clean = mustApply(y5, {
      type: 'submit_election_bid',
      playerId: 'p4',
      candidateId: 'p4',
      campaignSpend: 900,
    });
    clean = mustApply(clean, { type: 'resolve_election' });
    assert.equal(clean.activeTerm!.mayorId, 'p4');
    clean = mustApply(clean, {
      type: 'submit_covert_action',
      playerId: 'p3',
      action: { kind: 'audit' },
    });
    clean = mustApply(clean, { type: 'settle_year' });
    assert.equal(clean.players.p3!.creditScore, 670);
    assert.equal(clean.activeTerm!.mayorId, 'p4'); // Mayor NOT removed!

    // Simultaneous audit by 2 auditors resolves ONCE and splits $400 reward equally ($200 each)!
    let sim = createPoliticsGame('ac15-two-auditors');
    sim = advanceIdleToYear(sim, 4);
    for (const pid of sim.playerOrder) {
      sim = mustApply(sim, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p1',
        campaignSpend: 0,
      });
    }
    sim = mustApply(sim, { type: 'resolve_election' });
    sim = configureScenarioCityBudget(sim, 1600);
    const p2Start = sim.players.p2!.cash;
    const p3Start = sim.players.p3!.cash;
    sim = mustApply(sim, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'embezzlement', amount: 400 },
    });
    sim = mustApply(sim, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'audit' } });
    sim = mustApply(sim, { type: 'submit_covert_action', playerId: 'p3', action: { kind: 'audit' } });
    sim = mustApply(sim, { type: 'settle_year' });
    assert.equal(sim.actualCityBudget, 1600);
    assert.equal(sim.publishedCityBudget, 1600);
    assert.equal(sim.players.p2!.cash, p2Start - 250 + 200);
    assert.equal(sim.players.p3!.cash, p3Start - 250 + 200);
    assert.equal(sim.players.p2!.successfulAudits, 1);
    assert.equal(sim.players.p3!.successfulAudits, 1);
  });

  it('enforces election weights, 2-term consecutive limit, simultaneous decree reserves, vetoes, recession stimulus +10 Heat, and Year 12 embezzlement block', () => {
    let s = createPoliticsGame('politics-rules', { rolesEnabled: true });
    s = advanceIdleToYear(s, 4);

    // Give p1 a P2 park (+2 votes) and Politician role (+1 vote); give p2 lower cash (underdog +1) and +2 extraVotes.
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    s = configureScenarioTile(s, {
      tileIndex: p1Tile,
      shares: { p1: 10000 },
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
    });
    s = configureScenarioPlayer(s, 'p1', { role: 'politician', cash: 3000 });
    s = configureScenarioPlayer(s, 'p2', { cash: 500 });
    s = {
      ...s,
      players: { ...s.players, p2: { ...s.players.p2!, extraVotes: 2 } },
    };

    // p1 weight with $900 spend: 1 basic + 2 park + 0 underdog + sqrt(9)=3 campaign + 1 politician = 7 votes!
    assert.equal(computeVoterElectionWeight(s, 'p1', 900, s.config), 7);
    // p2 weight with $0 spend: 1 basic + 0 park + 1 underdog + 0 campaign + 2 extraVotes = 4 votes!
    assert.equal(computeVoterElectionWeight(s, 'p2', 0, s.config), 4);

    s = mustApply(s, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 900 });
    s = mustApply(s, { type: 'resolve_election' });
    assert.equal(s.activeTerm!.mayorId, 'p1');
    assert.equal(s.players.p2!.extraVotes, 0); // Consumed in election!

    // Simultaneous spending: actual budget is $900. Issue Subsidy ($200 reserved) -> remainder is $700 ->
    // embezzlement cap = min(floor(0.25 * 700), 400) = $175 (NOT floor(0.25 * 900) = $225!).
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    });
    mustReject(
      s,
      { type: 'issue_mayor_decree', playerId: 'p1', decree: { kind: 'embezzlement', amount: 176 } },
      'EXCEEDS_EMBEZZLEMENT_CAP',
    );
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'embezzlement', amount: 175 },
    });

    // Veto Subsidy with 2 of 3 non-mayor players (threshold for N=4 is 2): Subsidy vetoed, embezzlement stays $175!
    const subsidyId = s.mayorDecrees.find((d) => d.decree.kind === 'subsidy')!.id;
    mustReject(
      s,
      { type: 'vote_veto', playerId: 'p1', decreeId: subsidyId, approve: true },
      'MAYOR_CANNOT_VETO',
    );
    s = mustApply(s, { type: 'vote_veto', playerId: 'p2', decreeId: subsidyId, approve: true });
    s = mustApply(s, { type: 'vote_veto', playerId: 'p3', decreeId: subsidyId, approve: true });
    s = mustApply(s, { type: 'close_veto_window' });
    assert.equal(s.mayorDecrees.find((d) => d.id === subsidyId)!.status, 'vetoed');
    assert.equal(s.activePolicyEffects.subsidyTarget, null);
    assert.equal(s.actualCityBudget, 900 - 175); // $200 subsidy NOT deducted!

    // Year 5: Inspection on Q2 succeeds, and Year 6 cannot target Q2 consecutively!
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'inspection', targetType: 'district', target: 'Q2' },
    });
    s = mustApply(s, { type: 'close_veto_window' });
    assert.deepEqual(s.activePolicyEffects.inspectionTarget, { targetType: 'district', target: 'Q2' });
    // Year 6: cannot target Q2 consecutively, and skipping inspection in Year 6 allows Q2 again in Year 7!
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    mustReject(
      s,
      {
        type: 'issue_mayor_decree',
        playerId: 'p1',
        decree: { kind: 'inspection', targetType: 'district', target: 'Q2' },
      },
      'CONSECUTIVE_INSPECTION_TARGET',
    );

    // Also verify order-independent simultaneous spending cap: embezzling first cannot bypass
    // the 25% post-reserve cap when issuing a public spending decree second in the same year!
    let orderTest = createPoliticsGame('simultaneous-order');
    orderTest = advanceIdleToYear(orderTest, 4);
    for (const pid of orderTest.playerOrder) {
      orderTest = mustApply(orderTest, { type: 'submit_election_bid', playerId: pid, candidateId: 'p1', campaignSpend: 0 });
    }
    orderTest = mustApply(orderTest, { type: 'resolve_election' });
    orderTest = configureScenarioCityBudget(orderTest, 1000);
    orderTest = mustApply(orderTest, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'embezzlement', amount: 250 }, // 25% of $1,000
    });
    // Now issuing $200 subsidy would have reduced embezzlement cap to 25% of $800 = $200 < $250 -> rejected!
    mustReject(
      orderTest,
      {
        type: 'issue_mayor_decree',
        playerId: 'p1',
        decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
      },
      'EXCEEDS_EMBEZZLEMENT_CAP',
    );

    // Recession Stimulus >= $500 adds +10 extra Heat recovery (15 + 10 + 10 = 35 -> exits recession in 1 year!).
    let stimState = createPoliticsGame('recession-stimulus');
    stimState = advanceIdleToYear(stimState, 4);
    for (const pid of stimState.playerOrder) {
      stimState = mustApply(stimState, { type: 'submit_election_bid', playerId: pid, candidateId: 'p1', campaignSpend: 0 });
    }
    stimState = mustApply(stimState, { type: 'resolve_election' });
    stimState = configureScenarioMacro(stimState, { heat: 15, isRecession: true });
    stimState = configureScenarioCityBudget(stimState, 2000);
    stimState = mustApply(stimState, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'stimulus', amount: 600 }, // 40% of 2000 = 800; $150 per player * 4 = $600 >= $500!
    });
    stimState = mustApply(stimState, { type: 'close_veto_window' });
    assert.equal(stimState.activePolicyEffects.qualifyingStimulusInRecession, true);
    stimState = mustApply(stimState, { type: 'settle_year' });
    assert.equal(stimState.heat, 35);
    assert.equal(stimState.isRecession, false);
    assert.equal(stimState.macroState, 'recovery');

    // Complete Year 6 on original game `s` -> Term 1 closes & reconciles; Year 7 allows non-consecutive Q2 inspection!
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.actualCityBudget, s.publishedCityBudget);

    // Term 2 (Year 7): re-elect p1 for 2nd consecutive term; Q2 inspection is allowed again (non-consecutive)!
    s = mustApply(s, { type: 'advance_next_year' });
    for (const pid of s.playerOrder) {
      s = mustApply(s, { type: 'submit_election_bid', playerId: pid, candidateId: 'p1', campaignSpend: 0 });
    }
    s = mustApply(s, { type: 'resolve_election' });
    assert.equal(s.players.p1!.consecutiveMayorTerms, 2);
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'inspection', targetType: 'district', target: 'Q2' },
    });
    // Vetoing the Year 7 Q2 inspection means Year 8 can STILL target Q2!
    s = mustApply(s, { type: 'vote_veto', playerId: 'p2', decreeId: s.mayorDecrees[0]!.id, approve: true });
    s = mustApply(s, { type: 'vote_veto', playerId: 'p3', decreeId: s.mayorDecrees[0]!.id, approve: true });
    s = mustApply(s, { type: 'close_veto_window' });
    assert.equal(s.activePolicyEffects.inspectionTarget, null);
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p1',
      decree: { kind: 'inspection', targetType: 'district', target: 'Q2' },
    });
    s = mustApply(s, { type: 'close_veto_window' });
    assert.deepEqual(s.activePolicyEffects.inspectionTarget, { targetType: 'district', target: 'Q2' });
    s = advanceIdleToYear(s, 10);
    mustReject(
      s,
      { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 0 },
      'MAYOR_TERM_LIMIT_REACHED',
    );
    // Elect p2 for Term 3 (Years 10-12); Year 12 blocks embezzlement!
    for (const pid of s.playerOrder) {
      s = mustApply(s, { type: 'submit_election_bid', playerId: pid, candidateId: 'p2', campaignSpend: 0 });
    }
    s = mustApply(s, { type: 'resolve_election' });
    s = advanceIdleToYear(s, 12);
    s = configureScenarioCityBudget(s, 1600);
    mustReject(
      s,
      { type: 'issue_mayor_decree', playerId: 'p2', decree: { kind: 'embezzlement', amount: 100 } },
      'EMBEZZLEMENT_BLOCKED_YEAR12',
    );
  });

  it('resolves security, strikes (50% cut + 2-year immunity), Politician -30% discount, no-confidence, and antitrust forced sale (85/15 split + defendant excluded + Bank fallback)', () => {
    let s = createPoliticsGame('covert-full', { rolesEnabled: true });
    // Put R1 on tile 1 (owned by draftOrder[0] = d0) and I1 on tile 11 (owned by d1).
    const [d0, d1, d2, d3] = s.draftOrder as [string, string, string, string];
    s = configureScenarioPlayer(s, d1, { role: 'politician' });
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { [d0]: 10000 },
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 11,
      shares: { [d1]: 10000 },
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });

    // Year 1: d0 activates internal security ($150) on tile 1 while d1 (Politician -30%) strikes tile 1 -> blocked & consumed!
    // Meanwhile d2 strikes tile 11 (unprotected) -> gross revenue halved 50% and tile 11 gains 2-year immunity!
    const d1CashBefore = s.players[d1]!.cash;
    s = mustApply(s, { type: 'submit_covert_action', playerId: d0, action: { kind: 'security', tileIndex: 1 } });
    s = mustApply(s, { type: 'submit_covert_action', playerId: d1, action: { kind: 'strike', tileIndex: 1 } });
    // Politician 30% discount on strike: baseCap R1=120, refRev=90, baseFee = 100 + ceil(0.35*90)=132, Politician = ceil(132*0.70)=93!
    assert.equal(s.players[d1]!.cash, d1CashBefore - 93);
    s = mustApply(s, { type: 'submit_covert_action', playerId: d2, action: { kind: 'strike', tileIndex: 11 } });
    // Duplicate strike by same player in same year rejected.
    mustReject(
      s,
      { type: 'submit_covert_action', playerId: d2, action: { kind: 'strike', tileIndex: 1 } },
      'DUPLICATE_STRIKE_ORDER',
    );

    s = mustApply(s, { type: 'settle_year' });
    // Tile 1 R1 in Boom Q1 (120*1.10*0.90 = 118.8 -> 118) was protected by security!
    assert.equal(s.lastMarketReport!.tiles[1]!.preFeeRevenue, 118);
    assert.equal(s.tiles[1]!.securityUntilYear, null); // Consumed blocking the strike!
    // Tile 11 I1 in Boom Q2 (140*1.15 = 161) was struck -> floor(161 / 2) = 80!
    assert.equal(s.lastMarketReport!.tiles[11]!.preFeeRevenue, 80);
    assert.equal(s.tiles[11]!.strikeImmuneUntilYear, 3); // 2-year immunity (Years 2 and 3)!

    // Year 2: striking immune tile 11 is rejected!
    let y2 = mustApply(s, { type: 'advance_next_year' });
    mustReject(
      y2,
      { type: 'submit_covert_action', playerId: d3, action: { kind: 'strike', tileIndex: 11 } },
      'TILE_STRIKE_IMMUNE',
    );

    // Antitrust check: in Year 1 market, d0 earned 118 / (118 + 80) = 59.6% >= 35% -> qualifies!
    assert.equal(y2.lastMarketReport!.antitrust.players[d0]!.qualifies, true);
    const d3CashBefore = y2.players[d3]!.cash;
    // Two players (d2 and d3) file antitrust against d0 -> duplicate refunded in reverse tieOrder!
    y2 = mustApply(y2, { type: 'submit_covert_action', playerId: d2, action: { kind: 'antitrust', defendantId: d0 } });
    y2 = mustApply(y2, { type: 'submit_covert_action', playerId: d3, action: { kind: 'antitrust', defendantId: d0 } });
    y2 = mustApply(y2, { type: 'vote_antitrust', playerId: d1, defendantId: d0, approve: true });
    y2 = mustApply(y2, { type: 'vote_antitrust', playerId: d2, defendantId: d0, approve: true });
    mustReject(
      y2,
      { type: 'vote_antitrust', playerId: d0, defendantId: d0, approve: false },
      'DEFENDANT_CANNOT_VOTE',
    );
    y2 = mustApply(y2, { type: 'settle_year' });
    // Duplicate filer (later in tieOrder) received full fee & AP refund!
    assert.equal(y2.antitrustForcedLots.length, 1);
    assert.equal(y2.antitrustForcedLots[0]!.tileIndex, 1);
    assert.equal(y2.antitrustForcedLots[0]!.auctionYear, 3);
    assert.equal(y2.players[d3]!.cash, d3CashBefore); // d3 is later in tieOrder -> refunded!

    // Year 3: Forced antitrust auction on tile 1! Defendant d0 is excluded; d2 buys for $300 -> 85% ($255) to d0, 15% ($45) to city!
    let y3 = mustApply(y2, { type: 'advance_next_year' });
    mustReject(
      y3,
      { type: 'submit_liquidation_bid', playerId: d0, tileIndex: 1, bidAmount: 300 },
      'DEFENDANT_EXCLUDED_FROM_FORCED_SALE',
    );
    const d0CashBeforeSale = y3.players[d0]!.cash;
    const budgetBeforeSale = y3.actualCityBudget;

    // Branch A: d2 bids $300 and wins -> 85% ($255) to d0, 15% ($45) to city budget!
    let sold = mustApply(y3, { type: 'submit_liquidation_bid', playerId: d2, tileIndex: 1, bidAmount: 300 });
    sold = mustApply(sold, { type: 'close_liquidation_auctions' });
    assert.equal(sold.tiles[1]!.ownerCEO, d2);
    assert.equal(sold.players[d0]!.cash, d0CashBeforeSale + 255);
    assert.equal(sold.actualCityBudget, budgetBeforeSale + 45);
    assert.equal(sold.antitrustForcedLots[0]!.status, 'sold_to_player');

    // Branch B: Unsold antitrust lot -> Bank buys at exact 50% floor (Book of Q1 R1 = 300 + 140 = 440 -> floor $220 -> $187 to d0, $33 to city)
    // and places shares in tile.bankShares for the following year's Bank liquidation inventory!
    const unsold = mustApply(y3, { type: 'close_liquidation_auctions' });
    assert.equal(unsold.tiles[1]!.bankShares, 10000);
    assert.equal(unsold.tiles[1]!.ownerCEO, null);
    assert.equal(unsold.players[d0]!.cash, d0CashBeforeSale + 187);
    assert.equal(unsold.actualCityBudget, budgetBeforeSale + 33);
    assert.equal(unsold.antitrustForcedLots[0]!.status, 'bought_by_bank');
    assert.equal(getBankLiquidationLots(unsold).some((l) => l.tileIndex === 1), true);

    // No-confidence motion removes sitting mayor cleanly in Year 4 and triggers special election in Year 5!
    let nc = advanceIdleToYear(sold, 4);
    for (const pid of nc.playerOrder) {
      nc = mustApply(nc, { type: 'submit_election_bid', playerId: pid, candidateId: d0, campaignSpend: 0 });
    }
    nc = mustApply(nc, { type: 'resolve_election' });
    assert.equal(nc.activeTerm!.mayorId, d0);
    nc = mustApply(nc, { type: 'submit_covert_action', playerId: d1, action: { kind: 'no_confidence' } });
    nc = mustApply(nc, { type: 'vote_no_confidence', playerId: d1, approve: true });
    nc = mustApply(nc, { type: 'vote_no_confidence', playerId: d2, approve: true });
    nc = mustApply(nc, { type: 'settle_year' });
    assert.equal(nc.activeTerm, null);
    assert.equal(nc.pendingSpecialElection, true);
    const y5Special = mustApply(nc, { type: 'advance_next_year' });
    assert.equal(y5Special.electionPending, true);
  });

  it('tracks antitrustMonitored after forced sale until thresholds cease and validates settleYear political batches & replay', () => {
    let s = createPoliticsGame('antitrust-monitored-settleYear');
    const [d0, d1, d2] = s.draftOrder as [string, string, string];

    // Give d0 6/6 buildable plots in Q1 (1, 2, 3, 5, 6, 7) with R1 on tile 1 and R1 on tile 2 so after
    // losing 1 tile in an antitrust forced sale, d0 STILL controls 5/6 plots in Q1 -> antitrustMonitored = true!
    for (const idx of [1, 2, 3, 5, 6, 7]) {
      s = configureScenarioTile(s, {
        tileIndex: idx,
        shares: { [d0]: 10000 },
        building:
          idx === 1 || idx === 2
            ? { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] }
            : null,
      });
    }
    s = configureScenarioTile(s, {
      tileIndex: 9,
      shares: { [d1]: 10000 },
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 10,
      shares: { [d2]: 10000 },
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [] },
    });

    // Year 1 market establishes d0 qualifies via district 6/6 control.
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.lastMarketReport!.antitrust.players[d0]!.qualifiesByDistrictControl, true);

    // Year 2: file and pass antitrust against d0.
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, { type: 'submit_covert_action', playerId: d1, action: { kind: 'antitrust', defendantId: d0 } });
    s = mustApply(s, { type: 'vote_antitrust', playerId: d1, defendantId: d0, approve: true });
    s = mustApply(s, { type: 'vote_antitrust', playerId: d2, defendantId: d0, approve: true });
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.antitrustForcedLots.length, 1);

    // Year 3: forced sale transfers 1 Q1 tile -> d0 still controls 5/6 plots in Q1 -> antitrustMonitored MUST become true!
    s = mustApply(s, { type: 'advance_next_year' });
    const forcedTile = s.antitrustForcedLots[0]!.tileIndex;
    s = mustApply(s, { type: 'submit_liquidation_bid', playerId: d1, tileIndex: forcedTile, bidAmount: 300 });
    s = mustApply(s, { type: 'close_liquidation_auctions' });
    assert.equal(s.players[d0]!.antitrustMonitored, true);

    // Once d0 drops below 5/6 plots AND below 35% revenue, the next market settlement clears antitrustMonitored!
    const anotherQ1Tile = [1, 2, 3, 5, 6, 7].find((idx) => idx !== forcedTile)!;
    s = configureScenarioTile(s, { tileIndex: anotherQ1Tile, shares: { [d1]: 10000 } });
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.lastMarketReport!.antitrust.players[d0]!.qualifies, false);
    assert.equal(s.players[d0]!.antitrustMonitored, false);

    // Verify settleYear batching with Wave 04 Phase 2 political/covert commands and atomic rejection of resolve_covert.
    let batchState = createPoliticsGame('wave04-settle-year-batch');
    batchState = advanceIdleToYear(batchState, 4);
    const badBatch = settleYear(batchState, [{ type: 'resolve_covert' }]);
    assert.equal(badBatch.ok, false);
    if (!badBatch.ok) {
      assert.equal(badBatch.error.code, 'INVALID_PHASE2_ACTION');
    }

    const okBatch = settleYear(batchState, [
      { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 },
      { type: 'resolve_election' },
      { type: 'issue_mayor_decree', playerId: 'p1', decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' } },
      { type: 'close_veto_window' },
      { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'audit' } },
    ]);
    assert.equal(okBatch.ok, true);
    if (okBatch.ok) {
      assertStateInvariants(okBatch.state);
      assert.equal(okBatch.state.activeTerm!.mayorId, 'p1');
      assert.equal(okBatch.state.activePolicyEffects.subsidyTarget?.target, 'Q1');
      // Export and replay the batched Year 4 game -> bit-for-bit identical!
      const bundle = createReplayBundle(okBatch.state);
      const replayed = replayFromBundle(bundle, undefined, true);
      assert.equal(serializeGameState(replayed.finalState), serializeGameState(okBatch.state));
    }
  });
});
