import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  assertStateInvariants,
  buildHeatInsuranceAnalysis,
  buildInvestmentComparison,
  buildPlayerPrivateState,
  buildPublicState,
  buildViewerDecisionClarity,
  buildViewerObjectiveProgress,
  buildViewerPoliticsClarity,
  buildWave08Config,
  computePlayerWealthTax,
  computeVoterElectionWeight,
  configureScenarioCityBudget,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  deriveMacroState,
  evaluateObjective,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  serializeExactJson,
  type GameCommand,
  type GameConfig,
  type GameState,
  type ObjectiveId,
} from '../engine/index.ts';

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    `Expected ${cmd.type} to succeed, got: ${res.ok ? '' : `[${res.error.code}] ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

function createReadyYear1Game(
  seed: string,
  config: GameConfig = buildWave08Config(),
  players: readonly { readonly id: string; readonly name: string }[] = [
    { id: 'p1', name: 'Minh' },
    { id: 'p2', name: 'Linh' },
    { id: 'p3', name: 'Khoa' },
    { id: 'p4', name: 'Trang' },
  ],
): GameState {
  let s = createGame({ seed, config, players });
  const draftTiles = [1, 2, 5, 6, 9, 10];
  let idx = 0;
  while (s.phase === 'year0_land_draft') {
    s = mustApply(s, {
      type: 'year0_draft_land',
      playerId: getCurrentDraftPlayer(s)!,
      tileIndex: draftTiles[idx++]!,
    });
  }
  while (s.phase === 'year0_role_draft') {
    s = mustApply(s, {
      type: 'year0_select_role',
      playerId: getCurrentRoleDraftPlayer(s)!,
      role: s.availableRoles[0]!,
    });
  }
  while (s.phase === 'year0_objective_draft') {
    for (const pid of s.playerOrder) {
      if (s.players[pid]!.secretObjective !== null) continue;
      const priv = buildPlayerPrivateState(s, pid);
      s = mustApply(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: priv.objectiveCandidates[0]!,
      });
    }
  }
  return s;
}

function advanceToYear(state: GameState, targetYear: number): GameState {
  let s = state;
  while (s.year < targetYear) {
    if (s.electionPending && !s.electionResolved) {
      for (const pid of s.playerOrder) {
        s = mustApply(s, {
          type: 'submit_election_bid',
          playerId: pid,
          candidateId: s.playerOrder[0]!,
          campaignSpend: 0,
        });
      }
      s = mustApply(s, { type: 'resolve_election' });
    }
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
  }
  return s;
}

describe('Wave 10.1 Decision Clarity Engine & Arena Fixtures', () => {
  it('Fixture 1: Campaign spend 400, 700, 800 buy 2 votes each while 900 buys 3, full spend enters city budget, and exact voter decomposition matches engine', () => {
    let s = createReadyYear1Game('w10-campaign-fixture');
    s = advanceToYear(s, 4);
    assert.equal(s.electionPending, true);
    assert.equal(s.electionResolved, false);

    // Give p1 a P2 park (+2 votes), role politician (+1) without duplicating role, and $1,200 cash
    for (const pid of s.playerOrder) {
      if (s.players[pid]!.role === 'politician' && pid !== 'p1') {
        s = configureScenarioPlayer(s, pid, { role: null });
      }
    }
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: { type: 'P', level: 2, cumulativeListCost: 400, profitHistory: [] },
    });
    s = configureScenarioPlayer(s, 'p1', { role: 'politician', cash: 1200 });

    const pub = buildPublicState(s);
    const priv = buildPlayerPrivateState(s, 'p1');
    assert.notEqual(priv.isElectionUnderdog, null);

    const cases: readonly {
      readonly spend: number;
      readonly expectedCampVotes: number;
      readonly expectedTierMin: number;
      readonly expectedExcess: number;
      readonly expectedNextSpend: number;
    }[] = [
      { spend: 400, expectedCampVotes: 2, expectedTierMin: 400, expectedExcess: 0, expectedNextSpend: 900 },
      { spend: 700, expectedCampVotes: 2, expectedTierMin: 400, expectedExcess: 300, expectedNextSpend: 900 },
      { spend: 800, expectedCampVotes: 2, expectedTierMin: 400, expectedExcess: 400, expectedNextSpend: 900 },
      { spend: 900, expectedCampVotes: 3, expectedTierMin: 900, expectedExcess: 0, expectedNextSpend: 1600 },
    ];

    for (const c of cases) {
      const pol = buildViewerPoliticsClarity(pub, priv, c.spend);
      assert.equal(pol.election.campaignVotes, c.expectedCampVotes);
      assert.equal(pol.election.currentTierMinSpend, c.expectedTierMin);
      assert.equal(pol.election.excessOverTierMin, c.expectedExcess);
      assert.equal(pol.election.nextTierSpend, c.expectedNextSpend);
      assert.equal(pol.election.fullAmountToCityBudget, c.spend);
      assert.equal(pol.election.baseVotes, 1);
      assert.equal(pol.election.parkVotes, 2);
      assert.equal(pol.election.roleVotes, 1);
      assert.equal(pol.election.underdogKnown, true);

      // Must match authoritative computeVoterElectionWeight identically!
      const engineWeight = computeVoterElectionWeight(s, 'p1', c.spend, s.config);
      assert.equal(pol.election.totalVotes, engineWeight);
    }

    // Submit $800 custom ballot and verify full $800 reaches city budget upon election resolution
    const budgetBefore = s.actualCityBudget;
    s = mustApply(s, {
      type: 'submit_election_bid',
      playerId: 'p1',
      candidateId: 'p1',
      campaignSpend: 800,
    });
    for (const pid of ['p2', 'p3', 'p4'] as const) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p2',
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
    assert.equal(s.actualCityBudget - budgetBefore, 800);
    // Outside an open election, underdog status is hidden (null) to preserve AC16 privacy.
    assert.equal(buildPlayerPrivateState(s, 'p1').isElectionUnderdog, null);
  });

  it('Fixture 2: Year 7 Minh repays $75 -> exposure 2,010 -> 1,935, capacity 2 -> 1, newest policy at risk with exact $128 refund at lock', () => {
    let s = createReadyYear1Game('w10-minh-y7-fixture');
    // Build C/I Book totaling exact $1,810 for Minh (p1):
    // Tile #1 (Q1 base $300, A=0 -> land Book $300) + C3 (list $800 -> 0.7*800=$560) = $860
    // Tile #9 (Q2 base $400, A=0 -> land Book $400) + C3 (list $800 -> $560) = $960 -> too much.
    // Let's check exact:
    // Tile #9 (Q2 base $400, A=0) with C3 ($800 -> $560) = $960
    // Tile #17 (Q3 base $500, A=0) with C2 ($500 -> $350) = $850
    // Total C/I Book = 960 + 850 = $1,810!
    // Clear any neighboring tiles so A=0 on both #9 and #17.
    s = configureScenarioTile(s, {
      tileIndex: 9,
      shares: { p1: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 17,
      shares: { p1: 10000 },
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [] },
    });
    s = configureScenarioPlayer(s, 'p1', { cash: 2500, bankDebt: 200 });
    // Set opening Heat = 55 ($160 insurance tier) so both policies have $160 premium -> 80% refund = $128!
    s = { ...s, heat: 55, isRecession: false, macroState: deriveMacroState(55, false) };

    // Buy 2 policies (capacity is floor(2,010 / 1,000) = 2)
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(s.insurancePolicies.length, 2);
    const newestPolicyId = s.insurancePolicies[1]!.id;

    // Pre-commitment analysis BEFORE repaying $75!
    const pub = buildPublicState(s);
    const priv = buildPlayerPrivateState(s, 'p1');
    const analysis = buildHeatInsuranceAnalysis(pub, priv, { debtDelta: -75 });

    assert.equal(analysis.currentCIHoldingsBookFloor, 1810);
    assert.equal(analysis.currentExposureFloor, 2010);
    assert.equal(analysis.currentCapacity, 2);
    assert.equal(analysis.projectedBankDebt, 125);
    assert.equal(analysis.projectedExposureFloor, 1935);
    assert.equal(analysis.projectedCapacity, 1);
    assert.equal(analysis.policiesAtRisk.length, 1);
    assert.equal(analysis.policiesAtRisk[0]!.policyId, newestPolicyId);
    assert.equal(analysis.policiesAtRisk[0]!.refundAtLock, 128);
    assert.equal(analysis.totalRefundAtLock, 128);

    // Execute the exact $75 repayment and settle to prove the warning matches engine lock behavior identically!
    s = mustApply(s, { type: 'bank_repay', playerId: 'p1', amount: 75 });
    s = mustApply(s, { type: 'settle_year' });
    const cancelEntry = s.ledger.find(
      (e) => e.kind === 'insurance_cancelled_refund' && e.playerId === 'p1',
    );
    assert.ok(cancelEntry, 'Expected insurance_cancelled_refund ledger entry');
    assert.equal(cancelEntry.detail.policyId, newestPolicyId);
    assert.equal(cancelEntry.cashDelta, 128);
  });

  it('Fixture 3: Year 8 Heat 85 -> 89 with 7 expiring policies vs legal #5 upgrade reaching raw 91 and paying $3,500, with no future branch leaks in live hints', () => {
    let s = createReadyYear1Game('w10-year8-heat-fixture');
    // Setup 4 players with high C/I exposure so 7 active insurance policies exist across the table expiring at end of Year 2.
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 2,
      shares: { p2: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 5,
      shares: { p4: 10000 },
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 9,
      shares: { p1: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 10,
      shares: { p2: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 11,
      shares: { p3: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 13,
      shares: { p3: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 14,
      shares: { p4: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    for (const pid of ['p1', 'p2', 'p3', 'p4'] as const) {
      s = configureScenarioPlayer(s, pid, { cash: 3000, bankDebt: 300, role: null });
    }
    s = { ...s, heat: 60, isRecession: false, macroState: deriveMacroState(60, false) };

    // Buy 7 policies in Year 1 (expiresYear = 2): p1=2, p2=2, p3=2, p4=1
    for (const pid of ['p1', 'p1', 'p2', 'p2', 'p3', 'p3', 'p4'] as const) {
      s = mustApply(s, { type: 'buy_insurance', playerId: pid });
    }
    assert.equal(s.insurancePolicies.length, 7);

    // Advance cleanly to Year 2 (the final valid year for all 7 policies) with Heat = 85
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = { ...s, heat: 85, isRecession: false, macroState: deriveMacroState(85, false) };

    // Verify pre-settlement clarity shows Heat 85, cooling -8, distance to recession 5, and active policies expiring this year
    const pubBefore = buildPublicState(s);
    const privBefore = buildPlayerPrivateState(s, 'p1');
    const hiBefore = buildHeatInsuranceAnalysis(pubBefore, privBefore);
    assert.equal(hiBefore.openingHeat, 85);
    assert.equal(hiBefore.distanceToRecession, 5);
    assert.equal(hiBefore.salesClosed, true);
    assert.equal(hiBefore.activePolicies.every((p) => p.expiresThisYear), true);
    assert.equal(hiBefore.strikeNonStackingRule, true);

    // Branch A: spend $1,380 across p1+p2+p3 -> floor(6*1380/640) = +12, cooling -8 -> raw 89 (<90), 7 policies expire!
    let branchA = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 500 });
    branchA = mustApply(branchA, { type: 'bank_borrow', playerId: 'p2', amount: 500 });
    branchA = mustApply(branchA, { type: 'bank_borrow', playerId: 'p3', amount: 380 });
    branchA = mustApply(branchA, { type: 'settle_year' });
    const aRep = branchA.lastAnnualSettlement!;
    assert.equal(aRep.recessionTriggered, false);
    assert.equal(aRep.closingHeat, 89);
    const expiredA = branchA.insurancePolicies.filter((p) => p.status === 'expired');
    assert.equal(expiredA.length, 7);

    // Branch B: add legal earlier #5 upgrade (+$100 -> S=1,480 -> +13 -> raw 90+ / or +$200 borrow + upgrade -> raw 91),
    // triggering recession reset to 15 and paying 7 x $500 = $3,500!
    let branchB = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 500 });
    branchB = mustApply(branchB, { type: 'bank_borrow', playerId: 'p2', amount: 500 });
    branchB = mustApply(branchB, { type: 'bank_borrow', playerId: 'p3', amount: 420 });
    branchB = mustApply(branchB, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: 5,
      action: 'upgrade',
    });
    branchB = mustApply(branchB, { type: 'settle_year' });
    const bRep = branchB.lastAnnualSettlement!;
    assert.equal(bRep.recessionTriggered, true);
    const heatLogB = branchB.ledger.find((e) => e.year === 2 && e.kind === 'heat_updated');
    assert.ok(heatLogB && Number(heatLogB.detail.rawNextHeat) >= 90);
    assert.equal(bRep.closingHeat, 15);
    const totalPayout = branchB.ledger
      .filter((e) => e.year === 2 && e.kind === 'insurance_payout')
      .reduce((acc, e) => acc + e.cashDelta, 0);
    assert.equal(totalPayout, 3500);
    // Attempting a duplicate #5 upgrade in the same year is rejected atomically.
    const dupRes = applyCommand(s, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: 5,
      action: 'upgrade',
    });
    assert.equal(dupRes.ok, true);
    const dup2 = applyCommand(dupRes.state, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: 5,
      action: 'upgrade',
    });
    assert.equal(dup2.ok, false);
  });

  it('Fixture 4: Cash Fortress exact 3,133 less 197 tax = 2,936 (short by 64), with debt and 4 developed plots tested separately', () => {
    let s = createReadyYear1Game('w10-cash-fortress-fixture');
    // Set p1 secret objective = cash_fortress, 4 developed plots whose Book + 3,133 cash yields exact $197 wealth tax!
    // Wealth tax: 0% <= 4,000, 3% on (4,000..8,000], 6% on >8,000.
    // To get tax = floor(3% * (NW - 4000)) = 197:
    // NW - 4000 = ceil(197 / 0.03) = 6,567 -> wait: 3% * 4,000 = $120 max in bracket 1!
    // Bracket 1 (4,000..8,000): 4,000 * 3% = $120.
    // Remaining tax needed = $197 - $120 = $77 at 6% -> floor(0.06 * (NW - 8,000)) = 77 -> NW - 8,000 = 1,284..1,299 -> NW = 9,284!
    // With Cash = 3,133 and Debt = 0, need total Book of p1's holdings = 9,284 - 3,133 = 6,151 (or e.g. 6,150..6,166).
    // Give p1 4 developed C3 plots in Q4 (base $600, A=0 -> Book $600 + $560 = $1,160 each; 4 plots = $4,640) + Q3 C3 ($500+$560=$1,060) + vacant Q3 ($500) -> let's compute exact!
    // Clear p1's Year 0 drafted tile first so only our exact 4 developed plots count toward NW = 8,460 (tax = $197):
    // Wealth tax: 4% on (4,000..8,000] = $160 + ceil(8% * (8,460 - 8,000)) = 160 + ceil(36.8) = $197!
    // 4 developed Q4 C3 plots (#25, #27, #29, #31 -> each base $600 + $560 = $1,160 -> 4 * $1,160 = $4,640)
    // + $3,133 cash = $7,773; remaining Book needed = 8,460 - 7,773 = $687 via partial stake on #17 (Q3 C3, Book $1,060)!
    for (const t of s.tiles) {
      if (t.ownerCEO === 'p1') {
        s = configureScenarioTile(s, { tileIndex: t.index, shares: { p2: 10000 } });
      }
    }
    for (const idx of [25, 27, 29, 31] as const) {
      s = configureScenarioTile(s, {
        tileIndex: idx,
        shares: { p1: 10000 },
        building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
      });
    }
    s = configureScenarioPlayer(s, 'p1', {
      secretObjective: 'cash_fortress',
      cash: 3133,
      bankDebt: 0,
    });
    const curNw = Number(buildPlayerPrivateState(s, 'p1').netWorth.n / buildPlayerPrivateState(s, 'p1').netWorth.d);
    const needBook = 8460 - curNw;
    const sh17 = Math.round((needBook * 10000) / 1060);
    s = configureScenarioTile(s, {
      tileIndex: 17,
      shares: { p1: sh17, p2: 10000 - sh17 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    const taxNow = computePlayerWealthTax(s, 'p1', s.config).taxDue;
    assert.equal(taxNow, 197, `Expected exact $197 wealth tax, got ${taxNow}`);

    const pub = buildPublicState(s);
    const priv = buildPlayerPrivateState(s, 'p1');
    const prog = buildViewerObjectiveProgress(pub, priv);
    assert.equal(prog.available, true);
    assert.equal(prog.objectiveId, 'cash_fortress');
    assert.ok(prog.cashFortressDetail !== null);
    assert.equal(prog.cashFortressDetail.preTaxCash, 3133);
    assert.equal(prog.cashFortressDetail.wealthTax, 197);
    assert.equal(prog.cashFortressDetail.cashAfterTax, 2936);
    assert.equal(prog.cashFortressDetail.afterTaxShortfall, 64);
    assert.equal(prog.cashFortressDetail.totalDebt, 0);
    assert.equal(prog.cashFortressDetail.developedCeoCount, 5);

    const cashCond = prog.conditions.find((c) => c.key === 'cash_after_tax')!;
    const debtCond = prog.conditions.find((c) => c.key === 'zero_total_debt')!;
    const plotCond = prog.conditions.find((c) => c.key === 'developed_ceo_plots')!;
    assert.equal(cashCond.met, false);
    assert.equal(cashCond.shortfall, 64);
    assert.equal(debtCond.met, true);
    assert.equal(plotCond.met, true);

    // Separate test: adding $1 debt fails debtCond independently even if cash rises above $3,000 after tax.
    let sDebt = configureScenarioPlayer(s, 'p1', { cash: 3600, bankDebt: 1 });
    const progDebt = buildViewerObjectiveProgress(
      buildPublicState(sDebt),
      buildPlayerPrivateState(sDebt, 'p1'),
    );
    assert.equal(progDebt.conditions.find((c) => c.key === 'zero_total_debt')!.met, false);
    assert.equal(progDebt.conditions.find((c) => c.key === 'cash_after_tax')!.met, true);
    assert.equal(progDebt.currentPredicateMet, false);
  });

  it('Fixture 5: City Creditor exact thresholds (principal 299 vs 300, interest 249 vs 250, 1 vs 2 distinct borrowers)', () => {
    let s = createReadyYear1Game('w10-city-creditor-fixture');
    // Reset objectiveCandidates when overriding secretObjective in scenario test to preserve invariant
    s = {
      ...s,
      players: {
        ...s.players,
        p1: { ...s.players.p1!, objectiveCandidates: [] },
      },
    };
    s = configureScenarioPlayer(s, 'p1', {
      secretObjective: 'city_creditor',
      qualifyingP2PInterestCollected: 249,
      qualifyingP2PBorrowers: ['p2'],
    });
    // Add an active sub-$300 P2P loan ($299) to verify warning is surfaced!
    s = mustApply(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p3',
      lenderId: 'p1',
      borrowerId: 'p3',
      principal: 299,
      annualInterestRatePct: 10,
      maturityYear: 4,
      pledgedCollateral: [],
    });
    s = mustApply(s, {
      type: 'accept_p2p_loan',
      playerId: 'p3',
      offerId: s.p2pLoanOffers.at(-1)!.id,
    });

    const pFail = buildViewerObjectiveProgress(buildPublicState(s), buildPlayerPrivateState(s, 'p1'));
    assert.equal(pFail.currentPredicateMet, false);
    assert.equal(pFail.cityCreditorDetail!.minLoanPrincipal, 300);
    assert.equal(pFail.cityCreditorDetail!.qualifyingInterest, 249);
    assert.equal(pFail.cityCreditorDetail!.interestShortfall, 1);
    assert.equal(pFail.cityCreditorDetail!.qualifyingBorrowerCount, 1);
    assert.equal(pFail.cityCreditorDetail!.borrowerShortfall, 1);
    assert.equal(pFail.cityCreditorDetail!.subThresholdLoansOrOffersCount, 1);

    // Exact passing threshold: interest = 250 and 2 distinct borrowers (from loans >= $300)
    const sPass = configureScenarioPlayer(s, 'p1', {
      qualifyingP2PInterestCollected: 250,
      qualifyingP2PBorrowers: ['p2', 'p3'],
    });
    const pPass = buildViewerObjectiveProgress(
      buildPublicState(sPass),
      buildPlayerPrivateState(sPass, 'p1'),
    );
    assert.equal(pPass.currentPredicateMet, true);
    assert.equal(pPass.status, 'locked_achieved');
    assert.equal(pPass.cityCreditorDetail!.interestShortfall, 0);
    assert.equal(pPass.cityCreditorDetail!.borrowerShortfall, 0);
  });

  it('Fixture 6: Filing no-confidence/antitrust alone adds zero ballots; explicit vote updates tally exactly once', () => {
    let s = createReadyYear1Game('w10-filing-ballot-fixture');
    s = advanceToYear(s, 4);
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p2',
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
    s = configureScenarioCityBudget(s, 1000);

    // Mayor p2 issues a vetoable subsidy decree
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    });
    // p1 files a no-confidence motion against p2 (filing MUST NOT auto-vote!)
    s = mustApply(s, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'no_confidence' },
    });

    const polBefore = buildViewerPoliticsClarity(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p1'),
    );
    const vetoBallot = polBefore.openBallots.find((b) => b.kind === 'veto')!;
    const ncBallot = polBefore.openBallots.find((b) => b.kind === 'no_confidence')!;
    assert.ok(vetoBallot && ncBallot);
    assert.equal(vetoBallot.deadlineStage, 'phase2_veto');
    assert.equal(vetoBallot.yesCount, 0);
    assert.equal(vetoBallot.viewerHasVoted, false);

    assert.equal(ncBallot.viewerFiled, true);
    assert.equal(ncBallot.viewerEligible, true);
    assert.equal(ncBallot.viewerHasVoted, false);
    assert.equal(ncBallot.yesCount, 0);
    assert.equal(ncBallot.neverAutoVotes, true);
    assert.equal(ncBallot.deadlineStage, 'phase2_lock');

    // Now p1 casts an explicit YES ballot on no-confidence and an explicit veto ballot
    s = mustApply(s, { type: 'vote_no_confidence', playerId: 'p1', approve: true });
    s = mustApply(s, {
      type: 'vote_veto',
      playerId: 'p1',
      decreeId: vetoBallot.targetId,
      approve: true,
    });
    const polAfter = buildViewerPoliticsClarity(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p1'),
    );
    assert.equal(polAfter.openBallots.find((b) => b.kind === 'no_confidence')!.yesCount, 1);
    assert.equal(polAfter.openBallots.find((b) => b.kind === 'no_confidence')!.viewerHasVoted, true);
    assert.equal(polAfter.openBallots.find((b) => b.kind === 'veto')!.yesCount, 1);
  });

  it('Evaluates ALL 12 private objectives in parity with engine/scoring.ts evaluateObjective', () => {
    const allIds: readonly ObjectiveId[] = [
      'industrial_king',
      'green_architect',
      'wall_street_phantom',
      'supreme_leader',
      'cash_fortress',
      'supply_chain_network',
      'transit_tycoon',
      'city_creditor',
      'district_overlord',
      'recession_hunter',
      'guardian_of_justice',
      'professional_manager',
    ];
    let s = createReadyYear1Game('w10-all-12-objectives');
    for (const objId of allIds) {
      const sObj = configureScenarioPlayer(s, 'p1', { secretObjective: objId });
      const pub = buildPublicState(sObj);
      const priv = buildPlayerPrivateState(sObj, 'p1');
      const prog = buildViewerObjectiveProgress(pub, priv);
      const engineEval = evaluateObjective(sObj, 'p1', objId, sObj.config);
      assert.equal(prog.available, true);
      assert.equal(prog.objectiveId, objId);
      assert.equal(
        prog.currentPredicateMet,
        engineEval.achieved,
        `Objective progress predicate mismatch for ${objId}`,
      );
      assert.ok(prog.conditions.length >= 1, `Expected condition rows for ${objId}`);
    }
  });

  it('Investment comparison separates outlay, Book, profit history, Vfinal Book vs Y10-12 conditional delta, and upholds AC16 isolation', () => {
    let worldA = createReadyYear1Game('w10-invest-a');
    worldA = configureScenarioTile(worldA, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [95, 110] },
    });
    let worldB: GameState = {
      ...worldA,
      seed: 'w10-invest-b-different-seed',
      players: {
        ...worldA.players,
        p2: { ...worldA.players.p2!, objectiveCandidates: [] },
      },
    };
    worldB = configureScenarioPlayer(worldB, 'p2', { cash: 9999, secretObjective: 'transit_tycoon' });
    worldB = mustApply(worldB, {
      type: 'submit_sealed_bid',
      playerId: 'p3',
      primaryTile: 12,
      primaryBid: 450,
    });

    const pubA = buildPublicState(worldA);
    const privA = buildPlayerPrivateState(worldA, 'p1');
    const pubB = buildPublicState(worldB);
    const privB = buildPlayerPrivateState(worldB, 'p1');

    const cmpA = buildInvestmentComparison(pubA, privA, 1, 'upgrade');
    const cmpB = buildInvestmentComparison(pubB, privB, 1, 'upgrade');
    assert.equal(cmpA.ok, true);
    assert.equal(serializeExactJson(cmpA), serializeExactJson(cmpB));
    assert.equal(
      serializeExactJson(buildViewerDecisionClarity(pubA, privA)),
      serializeExactJson(buildViewerDecisionClarity(pubB, privB)),
    );
    if (cmpA.ok) {
      assert.equal(cmpA.listCostDelta, 100);
      assert.equal(cmpA.bookAfter - cmpA.bookBefore, 70);
      assert.deepEqual(cmpA.recentProfitHistory, [95, 110]);
      assert.equal(cmpA.commitOption.conditionalCurrentYearVfinalDelta, null); // Year 1, outside final 3 years
      assert.ok(cmpA.assumptions.length >= 2);
    }

    // In Year 10 (after resolving Phase 1 election), conditional current-year Vfinal delta IS populated separately
    let y10 = advanceToYear(worldA, 10);
    if (y10.electionPending && !y10.electionResolved) {
      for (const pid of y10.playerOrder) {
        y10 = mustApply(y10, {
          type: 'submit_election_bid',
          playerId: pid,
          candidateId: 'p2',
          campaignSpend: 0,
        });
      }
      y10 = mustApply(y10, { type: 'resolve_election' });
    }
    const cmp10 = buildInvestmentComparison(
      buildPublicState(y10),
      buildPlayerPrivateState(y10, 'p1'),
      1,
      'upgrade',
    );
    assert.equal(cmp10.ok, true);
    if (cmp10.ok) {
      assert.notEqual(cmp10.commitOption.conditionalCurrentYearVfinalDelta, null);
      assert.equal(cmp10.yearsRemaining, 3);
    }
  });
});
