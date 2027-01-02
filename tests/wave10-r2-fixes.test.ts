import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  assertStateInvariants,
  buildHeatInsuranceAnalysis,
  buildInvestmentComparison,
  buildNegotiationSuggestion,
  buildPlayerPrivateState,
  buildPreviewInsuranceRisk,
  buildPublicState,
  buildViewerPoliticsClarity,
  buildViewerTenderClarity,
  buildWave08Config,
  buildWave10Config,
  computeNextSpendHeatThreshold,
  computeRecessionRecoveryProjection,
  computeSpendDebtHeatPoints,
  configureScenarioCityBudget,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deriveMacroState,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  previewActions,
  resolveMarket,
  serializeReplayBundle,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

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

function createReadyYear1(
  seed: string,
  config: GameConfig = buildWave08Config(),
): GameState {
  let s = createGame({
    seed,
    config,
    players: [
      { id: 'p1', name: 'Minh' },
      { id: 'p2', name: 'Linh' },
      { id: 'p3', name: 'Khoa' },
      { id: 'p4', name: 'Trang' },
    ],
  });
  for (const tileIndex of [1, 2, 5, 6]) {
    s = mustApply(s, {
      type: 'year0_draft_land',
      playerId: getCurrentDraftPlayer(s)!,
      tileIndex,
    });
  }
  while (s.phase === 'year0_role_draft') {
    s = mustApply(s, {
      type: 'year0_select_role',
      playerId: getCurrentRoleDraftPlayer(s)!,
      role: s.availableRoles[0]!,
    });
  }
  for (const pid of s.playerOrder) {
    const priv = buildPlayerPrivateState(s, pid);
    s = mustApply(s, {
      type: 'year0_select_objective',
      playerId: pid,
      objective: priv.objectiveCandidates[0]!,
    });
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
  if (s.electionPending && !s.electionResolved) {
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: s.playerOrder[1]!,
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
  }
  return s;
}

describe('Wave 10 Revision 2 Regressions (W10-R1a through W10-R1h)', () => {
  it('W10-R1a: isolates Y10–12 profit window strictly across Y10/Y11/Y12, new builds, partial ownership, and comparable tax bases', () => {
    let s = createReadyYear1('w10-r2-r1a-window');
    s = advanceToYear(s, 10);

    // Put a C2 building on #5 (Q1 base $300, A=+3 from P2 on #6 -> land Book $345 + 0.7*$500=$350 => Book $695;
    // upgrading C2->C3 adds list $300 -> 0.7*$300=$210 => Book $905; 0.60*(905-695) = +126!)
    // Add two competing C2 stores on #1 and #2 in Q1 so both C2 and C3 on #5 have negative profit in Q1 Recession.
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [100] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 2,
      shares: { p3: 10000 },
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [100] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 6,
      shares: { p2: 10000 },
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [0, 0] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 5,
      shares: { p4: 10000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: 500,
        // Large positive pre-Y10 profits (Y2..Y9) that MUST NOT affect Y10 Vfinal!
        profitHistory: [180, 210, 240, 260, 250, 220, 275, 290],
      },
    });
    s = configureScenarioPlayer(s, 'p4', { cash: 2500, role: null });
    // Put city in Recession (Heat 15) so both C2 and C3 earn negative Y10 profit in Q1!
    s = { ...s, heat: 15, isRecession: true, macroState: 'recession' };

    const cmpWithPreY10 = buildInvestmentComparison(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p4'),
      5,
      'upgrade',
    );
    assert.equal(cmpWithPreY10.ok, true);
    if (!cmpWithPreY10.ok) return;

    assert.equal(cmpWithPreY10.bookBefore, 695);
    assert.equal(cmpWithPreY10.bookAfter, 905);
    assert.equal(cmpWithPreY10.commitOption.tileVfinalBookOnlyDelta, 126);
    assert.deepEqual(cmpWithPreY10.recordedTerminalWindowProfits, []);
    // Historical pre-Y10 profits remain preserved for historical display only
    assert.deepEqual(cmpWithPreY10.recentProfitHistory, [220, 275, 290]);
    // Both Y10 recession outcomes have negative or zero non-neg profit window -> 0 profit Vfinal delta!
    assert.equal(cmpWithPreY10.commitOption.conditionalCurrentYearVfinalDelta, 0);
    assert.equal(cmpWithPreY10.commitOption.conditionalCombinedVfinalDelta, 126);
    // Embedded Heat impact respects Recession (0 spend Heat, 0 cooling, 15 -> 25)
    assert.equal(cmpWithPreY10.heatImpact.isRecession, true);
    assert.equal(cmpWithPreY10.heatImpact.ownSpendHeatDelta, 0);
    assert.equal(cmpWithPreY10.heatImpact.baseCooling, 0);
    assert.equal(cmpWithPreY10.heatImpact.recessionProjectedHeat, 25);

    // Zeroing all pre-Y10 profits MUST yield the exact same Book, profit, and combined Vfinal deltas!
    const sZeroOld: GameState = {
      ...s,
      tiles: s.tiles.map((t) =>
        t.index === 5 && t.building
          ? { ...t, building: { ...t.building, profitHistory: t.building.profitHistory.map(() => 0) } }
          : t,
      ),
    };
    const cmpZeroOld = buildInvestmentComparison(
      buildPublicState(sZeroOld),
      buildPlayerPrivateState(sZeroOld, 'p4'),
      5,
      'upgrade',
    );
    assert.equal(cmpZeroOld.ok, true);
    if (!cmpZeroOld.ok) return;
    assert.equal(
      cmpWithPreY10.commitOption.conditionalCurrentYearVfinalDelta,
      cmpZeroOld.commitOption.conditionalCurrentYearVfinalDelta,
    );
    assert.equal(
      cmpWithPreY10.commitOption.conditionalCombinedVfinalDelta,
      cmpZeroOld.commitOption.conditionalCombinedVfinalDelta,
    );

    // Partial ownership (50% shares) + Year 11 positive recorded Y10 profit (+200) in Boom!
    let s11 = advanceToYear(s, 11);
    s11 = configureScenarioTile(s11, {
      tileIndex: 5,
      shares: { p4: 6000, p2: 4000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: 500,
        // Pre-Y10 = 999 (must be ignored!), Y10 = +200 (must be included!)
        profitHistory: [999, 999, 200],
      },
    });
    s11 = configureScenarioPlayer(s11, 'p4', { cash: 2500, role: null });
    s11 = { ...s11, heat: 55, isRecession: false, macroState: 'boom' };
    const cmp11 = buildInvestmentComparison(
      buildPublicState(s11),
      buildPlayerPrivateState(s11, 'p4'),
      5,
      'upgrade',
    );
    assert.equal(cmp11.ok, true);
    if (!cmp11.ok) return;
    assert.deepEqual(cmp11.recordedTerminalWindowProfits, [200]);
    assert.ok(cmp11.commitOption.shares > 6000, 'Expected dilution minting for solo-funded upgrade on shared plot');
    assert.equal(
      cmp11.commitOption.conditionalCombinedVfinalDelta,
      cmp11.commitOption.tileVfinalBookOnlyDelta +
        (cmp11.commitOption.conditionalCurrentYearVfinalDelta ?? 0),
    );
    // Changing pre-Y10 entries (index 0,1) while keeping Y10=+200 fixed must not alter Y11 valuation!
    const s11Alt: GameState = {
      ...s11,
      tiles: s11.tiles.map((t) =>
        t.index === 5 && t.building
          ? { ...t, building: { ...t.building, profitHistory: [0, 0, 200] } }
          : t,
      ),
    };
    const cmp11Alt = buildInvestmentComparison(
      buildPublicState(s11Alt),
      buildPlayerPrivateState(s11Alt, 'p4'),
      5,
      'upgrade',
    );
    assert.equal(cmp11Alt.ok, true);
    if (!cmp11Alt.ok) return;
    assert.equal(
      cmp11.commitOption.conditionalCurrentYearVfinalDelta,
      cmp11Alt.commitOption.conditionalCurrentYearVfinalDelta,
    );
    assert.equal(
      cmp11.commitOption.conditionalCombinedVfinalDelta,
      cmp11Alt.commitOption.conditionalCombinedVfinalDelta,
    );
  });

  it('W10-R1b: warns seller privately on direct share sale proposal, incoming trade offer, and demolish, matching actual Phase 2 lock refund', () => {
    // Build a 100% legal replayable game where p1 owns Q2 C3 (#9, Book $960) + Q2 C2 (#14, Book $750) = $1,710 C/I
    // plus $300 Bank debt => Exposure = $2,010 (Capacity 2), buys 2 policies, then sells 2,500 shares of #9!
    let s = createGame({
      seed: 'w10-r2-r1b-seller',
      config: buildWave08Config(),
      players: [
        { id: 'p1', name: 'Minh' },
        { id: 'p2', name: 'Linh' },
        { id: 'p3', name: 'Khoa' },
        { id: 'p4', name: 'Trang' },
      ],
    });
    // Draft #9 (Q2) for p1, #10, #11, #13 for the others
    const draftTargets: Record<string, number> = { p1: 9, p2: 10, p3: 11, p4: 13 };
    while (s.phase === 'year0_land_draft') {
      const pid = getCurrentDraftPlayer(s)!;
      s = mustApply(s, { type: 'year0_draft_land', playerId: pid, tileIndex: draftTargets[pid]! });
    }
    while (s.phase === 'year0_role_draft') {
      s = mustApply(s, {
        type: 'year0_select_role',
        playerId: getCurrentRoleDraftPlayer(s)!,
        role: s.availableRoles[0]!,
      });
    }
    for (const pid of s.playerOrder) {
      const priv = buildPlayerPrivateState(s, pid);
      s = mustApply(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: priv.objectiveCandidates[0]!,
      });
    }
    // Year 1: p1 builds C1 on #9 and wins sealed bid on #14 (Q2 base $400, min bid $320)
    s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'C' });
    s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 14, primaryBid: 320 });
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    // Year 2: p1 upgrades #9 to C2 and builds C1 on #14
    s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
    s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'build', buildingType: 'C' });
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    // Year 3: p1 upgrades #9 to C3 (Book $960) and upgrades #14 to C2 (Book $750) -> C/I Book = $1,710
    s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
    s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    // Year 4 election: resolve cleanly
    for (const pid of s.playerOrder) {
      s = mustApply(s, { type: 'submit_election_bid', playerId: pid, candidateId: 'p2', campaignSpend: 0 });
    }
    s = mustApply(s, { type: 'resolve_election' });
    // p1 borrows $300 -> Exposure = $1,710 + $300 = $2,010 (Capacity = 2), buys 2 policies!
    s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 300 });
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    const newestPolicy = s.insurancePolicies[1]!;
    const expectedRefund = Math.floor((newestPolicy.premiumPaid * 80) / 100);

    // Import into WebSessionStore so we test real HTTP-layer previewForViewer & viewer payload isolation!
    // Advance past the Year-4 phase1_decrees window into phase2_negotiation so bilateral trade commands are legal.
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    const adv = store.advanceStage(gameId, { force: true });
    assert.equal(adv.ok, true);
    assert.equal(store.getViewerPayload(gameId, 'p1').clock.stage, 'phase2_negotiation');

    // 1) Seller previewing outgoing sale of 2,500 shares on #9 (Book drop $240 -> 2,010 -> 1,770, cap 2 -> 1)
    const proposeSale: GameCommand = {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 2500,
      cashPrice: 10,
    };
    const previewRes = store.previewForViewer(gameId, 'p1', [
      proposeSale,
      { type: 'accept_direct_trade', playerId: 'p2', offerId: 'trade-y4-p0-p1-1' },
    ]);
    assert.equal(previewRes.ok, true);
    assert.ok(previewRes.insuranceRisk, 'Seller preview must include insuranceRisk');
    assert.equal(previewRes.insuranceRisk.isConditional, true);
    assert.equal(previewRes.insuranceRisk.currentExposureFloor, 2010);
    assert.equal(previewRes.insuranceRisk.projectedExposureFloor, 1910);
    assert.equal(previewRes.insuranceRisk.currentCapacity, 2);
    assert.equal(previewRes.insuranceRisk.projectedCapacity, 1);
    assert.equal(previewRes.insuranceRisk.policiesAtRisk[0]!.policyId, newestPolicy.id);
    assert.equal(previewRes.insuranceRisk.totalRefundAtLock, expectedRefund);

    // 2) Buyer proposing to buy from p1 -> seller (p1) gets private incomingSellerTradeInsuranceRisks,
    //    while buyer (p2) sees ZERO seller insurance data!
    const buyOfferRes = store.submitPlayerCommand(gameId, 'p2', {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 2500,
      cashPrice: 10,
    });
    assert.equal(buyOfferRes.ok, true);
    const offerId = buyOfferRes.ok
      ? buyOfferRes.payload.privateState.ownDirectTradeOffers.at(-1)!.id
      : '';
    // Buyer's view must NOT expose seller's insurance risk
    assert.deepEqual(
      buyOfferRes.ok ? buyOfferRes.payload.decisionClarity.incomingSellerTradeInsuranceRisks : {},
      {},
    );
    // Seller's view MUST expose conditional warning BEFORE clicking Accept
    const sellerPayload = store.getViewerPayload(gameId, 'p1');
    const incomingRisk = sellerPayload.decisionClarity.incomingSellerTradeInsuranceRisks[offerId];
    assert.ok(incomingRisk, 'Seller must see conditional insurance risk on open incoming trade offer');
    assert.equal(incomingRisk.projectedCapacity, 1);
    assert.equal(incomingRisk.policiesAtRisk[0]!.policyId, newestPolicy.id);
    assert.equal(incomingRisk.totalRefundAtLock, expectedRefund);

    // Seller previewing accept_direct_trade ALSO includes insuranceRisk
    const acceptPreview = store.previewForViewer(gameId, 'p1', {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId,
    });
    assert.equal(acceptPreview.ok, true);
    assert.equal(acceptPreview.insuranceRisk?.totalRefundAtLock, expectedRefund);

    // 3) Demolish preview on C/I tile runs in Step 2 AFTER Phase 2 lock -> $0 current lock refund,
    //    preserving current lock exposure ($2,010, cap 2) while disclosing future post-Step-2 drop separately (W10-R2a).
    const demCmd: GameCommand = {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'demolish',
    };
    const demPrev = previewActions(buildPublicState(s), buildPlayerPrivateState(s, 'p1'), demCmd);
    const demRisk = buildPreviewInsuranceRisk(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p1'),
      demPrev,
      demCmd,
    );
    assert.ok(demRisk, 'Demolish preview should still report separate post-Step-2 exposure note');
    assert.equal(demRisk.projectedExposureFloor, 2010);
    assert.equal(demRisk.projectedCapacity, 2);
    assert.equal(demRisk.policiesAtRisk.length, 0);
    assert.equal(demRisk.totalRefundAtLock, 0);
    assert.ok(demRisk.postConstructionExposureChange);
    assert.equal(demRisk.postConstructionExposureChange.affectsCurrentYearLock, false);
    assert.equal(demRisk.postConstructionExposureChange.currentYearLockRefund, 0);
    assert.equal(demRisk.postConstructionExposureChange.postStep2Capacity, 1);
    assert.deepEqual(demRisk.postConstructionExposureChange.demolishedTileIndices, [9]);
    // Verify actual demolition settlement produces $0 Phase 2 lock refund
    const settledDem = mustApply(mustApply(s, demCmd), { type: 'settle_year' });
    const demRefund = settledDem.ledger
      .filter((e) => e.year === s.year && e.playerId === 'p1' && e.kind === 'insurance_cancelled_refund')
      .reduce((a, e) => a + e.cashDelta, 0);
    assert.equal(demRefund, 0);

    // 4) Execute trade & settle: actual engine lock refund matches preview!
    let s2 = mustApply(s, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 2500,
      cashPrice: 10,
    });
    s2 = mustApply(s2, {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId: s2.directTradeOffers.at(-1)!.id,
    });
    const settled = mustApply(s2, { type: 'settle_year' });
    const refundEntry = settled.ledger.find(
      (e) => e.kind === 'insurance_cancelled_refund' && e.playerId === 'p1',
    );
    assert.ok(refundEntry);
    assert.equal(refundEntry.detail.policyId, newestPolicy.id);
    assert.equal(refundEntry.cashDelta, expectedRefund);
  });

  it('W10-R1c: shares exact Heat transition across Recession recovery (15->25, qualifying stimulus 15->35) and Normal branches', () => {
    // Direct shared helpers from engine/heat.ts
    assert.equal(computeSpendDebtHeatPoints(320, 4), 3);
    assert.deepEqual(computeNextSpendHeatThreshold(320, 4), {
      currentPoints: 3,
      nextStepTotalSpend: 427,
      additionalSpendNeeded: 107,
    });
    assert.deepEqual(computeRecessionRecoveryProjection(15, false), {
      baseGain: 10,
      stimulusGain: 0,
      totalGain: 10,
      projectedHeat: 25,
      exitsRecession: false,
      nextMacroState: 'recession',
    });
    assert.deepEqual(computeRecessionRecoveryProjection(15, true), {
      baseGain: 10,
      stimulusGain: 10,
      totalGain: 20,
      projectedHeat: 35,
      exitsRecession: true,
      nextMacroState: 'recovery',
    });

    // Recession state with $380 debt, $300 hypothetical build, and $200 vs $500 stimulus
    let s = createReadyYear1('w10-r2-r1c-recession');
    s = advanceToYear(s, 4);
    s = configureScenarioCityBudget(s, 2000);
    s = configureScenarioPlayer(s, 'p1', { cash: 1500, bankDebt: 380 });
    s = { ...s, heat: 15, isRecession: true, macroState: 'recession' };

    // Pending stimulus of $203 -> normalized $200 (< $500): no extra recovery bonus
    const sLowStim = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'stimulus', amount: 203 },
    });
    const hiLow = buildHeatInsuranceAnalysis(
      buildPublicState(sLowStim),
      buildPlayerPrivateState(sLowStim, 'p1'),
      { extraBuildSpend: 300, debtDelta: 320 },
    );
    assert.equal(hiLow.isRecession, true);
    assert.equal(hiLow.borrowingBlocked, true);
    assert.equal(hiLow.ownSpendHeatPoints, 0);
    assert.equal(hiLow.baseCooling, 0);
    assert.equal(hiLow.nextHeatStepApplicable, false);
    assert.equal(hiLow.recessionProjectedHeatBase, 25);
    assert.equal(hiLow.enactedQualifyingStimulus, false);
    assert.equal(hiLow.pendingQualifyingStimulus, false);
    assert.equal(hiLow.recessionProjectedHeatWithPending, 25);
    // Borrowing +320 is blocked in Recession -> projectedBankDebt stays 380
    assert.equal(hiLow.projectedBankDebt, 380);
    // Repaying -320 is legal in Recession -> projectedBankDebt drops to 60
    const hiRepay = buildHeatInsuranceAnalysis(
      buildPublicState(sLowStim),
      buildPlayerPrivateState(sLowStim, 'p1'),
      { debtDelta: -320 },
    );
    assert.equal(hiRepay.projectedBankDebt, 60);

    // Pending stimulus of $600 (>= $500): pendingQualifyingStimulus true -> projected 35!
    const sHighStim = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'stimulus', amount: 600 },
    });
    const hiHigh = buildHeatInsuranceAnalysis(
      buildPublicState(sHighStim),
      buildPlayerPrivateState(sHighStim, 'p1'),
    );
    assert.equal(hiHigh.pendingQualifyingStimulus, true);
    assert.equal(hiHigh.recessionProjectedHeatWithEnacted, 25);
    assert.equal(hiHigh.recessionProjectedHeatWithPending, 35);

    // Enact $600 stimulus and verify settlement actually exits recession at 35
    const sEnacted = mustApply(sHighStim, { type: 'close_veto_window' });
    const hiEnacted = buildHeatInsuranceAnalysis(
      buildPublicState(sEnacted),
      buildPlayerPrivateState(sEnacted, 'p1'),
    );
    assert.equal(hiEnacted.enactedQualifyingStimulus, true);
    assert.equal(hiEnacted.recessionProjectedHeatWithEnacted, 35);
    const settled = mustApply(sEnacted, { type: 'settle_year' });
    assert.equal(settled.lastAnnualSettlement!.closingHeat, 35);
    assert.equal(settled.lastAnnualSettlement!.nextMacroState, 'recovery');
  });

  it('W10-R1d: exposes exact decree terms, normalized stimulus 203->200 ($50/player), rate debt impact, and resolved veto vs enactment while keeping actual budget private', () => {
    let s = createReadyYear1('w10-r2-r1d-decrees');
    s = advanceToYear(s, 4);
    s = configureScenarioCityBudget(s, 1500);
    s = configureScenarioPlayer(s, 'p1', { cash: 1500, bankDebt: 380 });
    s = { ...s, heat: 15, isRecession: true, macroState: 'recession' };

    // Mayor p2 issues Stimulus 203 (normalizes to 200 = $50/player) and Rate -2pp
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'stimulus', amount: 203 },
    });
    s = mustApply(s, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'rate_adjustment', deltaPct: -2 },
    });

    const voterPol = buildViewerPoliticsClarity(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p1'),
    );
    assert.equal(voterPol.decrees.spendableActualBudget, null);
    assert.equal(voterPol.decrees.pendingPublicDecrees.length, 2);

    const stim = voterPol.decrees.pendingPublicDecrees.find((d) => d.kind === 'stimulus')!;
    // Engine normalizes stimulus 203 -> 200 ($50/player across 4 seats) upon issuance
    assert.equal(stim.normalizedTotal, 200);
    assert.equal(stim.reservedBudget, 200);
    assert.equal(stim.conditionalPerPlayerStimulus, 50);
    assert.equal(stim.playerCount, 4);
    assert.equal(stim.triggersRecessionHeatBonus, false);

    const rate = voterPol.decrees.pendingPublicDecrees.find((d) => d.kind === 'rate_adjustment')!;
    assert.equal(rate.deltaPct, -2);
    assert.equal(rate.viewerInterestDeltaIfEnacted, voterPol.decrees.rateMinus2InterestDelta);
    assert.ok((rate.viewerInterestDeltaIfEnacted ?? 0) < 0);

    // Veto the stimulus, allow the rate adjustment, then close veto window
    s = mustApply(s, { type: 'vote_veto', playerId: 'p1', decreeId: stim.id, approve: true });
    s = mustApply(s, { type: 'vote_veto', playerId: 'p3', decreeId: stim.id, approve: true });
    s = mustApply(s, { type: 'close_veto_window' });

    const resolvedPol = buildViewerPoliticsClarity(
      buildPublicState(s),
      buildPlayerPrivateState(s, 'p1'),
    );
    assert.equal(resolvedPol.decrees.pendingPublicDecrees.length, 0);
    assert.equal(resolvedPol.decrees.resolvedPublicDecrees.length, 2);
    const resStim = resolvedPol.decrees.resolvedPublicDecrees.find((d) => d.kind === 'stimulus')!;
    const resRate = resolvedPol.decrees.resolvedPublicDecrees.find((d) => d.kind === 'rate_adjustment')!;
    assert.equal(resStim.status, 'vetoed');
    assert.equal(resStim.actualSpend, 0);
    assert.equal(resRate.status, 'enacted');
    assert.equal(resRate.deltaPct, -2);
  });

  it('W10-R1e: accurately detects NPC-filled non-shortage, genuine shortage, genuine factory surplus, and legal capital need with market-grounded estimates', () => {
    // 1) NPC-filled market: Q1 has one C1 store (need 2 <= 4 NPC supply) -> goodsFactor = 1 -> MUST NOT flag shortage!
    let sFilled = createReadyYear1('w10-r2-r1e-filled');
    sFilled = configureScenarioTile(sFilled, {
      tileIndex: 3,
      shares: { p1: 10000 },
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    sFilled = configureScenarioTile(sFilled, {
      tileIndex: 15,
      shares: { p3: 10000 },
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    const filledRep = resolveMarket(sFilled, sFilled.config);
    assert.equal(filledRep.districts.Q1.goodsFactor.n, filledRep.districts.Q1.goodsFactor.d);
    const sugFilled = buildNegotiationSuggestion(
      buildPublicState(sFilled),
      buildPlayerPrivateState(sFilled, 'p1'),
    );
    assert.notEqual(sugFilled?.reasonCode, 'visible_store_goods_gap');

    // 2) Genuine store shortage: Q1 has two C3 stores (total demand 14 > 4 NPC supply -> goodsFactor < 1)
    //    and Q2 has an active hub + Q1 active hub + rival I3 factory with spare output!
    let sShort = createReadyYear1('w10-r2-r1e-shortage');
    sShort = { ...sShort, heat: 55, isRecession: false, macroState: 'boom' };
    sShort = configureScenarioTile(sShort, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    sShort = configureScenarioTile(sShort, {
      tileIndex: 2,
      shares: { p2: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    sShort = configureScenarioTile(sShort, {
      tileIndex: 3,
      shares: { p1: 10000 },
      building: { type: 'R', level: 3, cumulativeListCost: 550, profitHistory: [] },
    });
    // Connect Q1 & Q2 via Hubs #4 & #12, place rival I3 in Q2 with R2 labor so factory outputs 10 goods
    sShort = configureScenarioTile(sShort, { tileIndex: 4, shares: { p4: 10000 } });
    sShort = configureScenarioTile(sShort, { tileIndex: 12, shares: { p4: 10000 } });
    sShort = configureScenarioTile(sShort, {
      tileIndex: 9,
      shares: { p3: 10000 },
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
    });
    sShort = configureScenarioTile(sShort, {
      tileIndex: 15,
      shares: { p3: 10000 },
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    const shortRep = resolveMarket(sShort, sShort.config);
    assert.ok(shortRep.districts.Q1.goodsFactor.n < shortRep.districts.Q1.goodsFactor.d);

    const sugShort = buildNegotiationSuggestion(
      buildPublicState(sShort),
      buildPlayerPrivateState(sShort, 'p1'),
    );
    assert.ok(sugShort, 'Expected genuine store shortage suggestion');
    assert.equal(sugShort.reasonCode, 'visible_store_goods_gap');
    assert.ok(sugShort.estimatedViewerBenefit > 0);
    assert.ok(sugShort.estimatedCounterpartyBenefit > 0);
    assert.equal(sugShort.estimateBasis, 'conditional_one_year_market');

    // Actually sign the suggested draft and verify BOTH sides gain net cash in real settlement!
    const d = sugShort.draft;
    let sSigned = mustApply(sShort, {
      type: 'propose_supply_contract',
      proposerId: 'p1',
      counterpartyId: String(d.counterpartyId),
      supplierTileIndex: Number(d.supplierTileIndex),
      recipientTileIndex: Number(d.recipientTileIndex),
      quantity: Number(d.quantity),
      annualPrice: Number(d.annualPrice),
      shortfallPenaltyPerUnit: Number(d.shortfallPenaltyPerUnit),
      endYear: Number(d.endYear),
    });
    sSigned = mustApply(sSigned, {
      type: 'accept_supply_contract',
      playerId: String(d.counterpartyId),
      offerId: sSigned.supplyContractOffers.at(-1)!.id,
    });
    const absent = mustApply(sShort, { type: 'settle_year' });
    const present = mustApply(sSigned, { type: 'settle_year' });
    assert.ok(
      present.players.p1!.cash > absent.players.p1!.cash,
      `Buyer must benefit from suggested deal (${present.players.p1!.cash} vs ${absent.players.p1!.cash})`,
    );
    assert.ok(
      present.players.p3!.cash > absent.players.p3!.cash,
      `Supplier must benefit from suggested deal (${present.players.p3!.cash} vs ${absent.players.p3!.cash})`,
    );

    // 3) Genuine factory surplus: from p3's perspective on the same board (Q2 I3 has sellThrough < 1)
    assert.ok(shortRep.districts.Q2.sellThrough.n < shortRep.districts.Q2.sellThrough.d);
    const sugSurplus = buildNegotiationSuggestion(
      buildPublicState(sShort),
      buildPlayerPrivateState(sShort, 'p3'),
    );
    assert.ok(sugSurplus && sugSurplus.reasonCode === 'visible_factory_surplus');
    assert.ok(sugSurplus.estimatedViewerBenefit > 0 && sugSurplus.estimatedCounterpartyBenefit > 0);

    // 4) Legal capital need: viewer has $20 cash in Recession (0 borrow room) and a vacant buildable plot
    let sCap = createReadyYear1('w10-r2-r1e-capital');
    sCap = configureScenarioPlayer(sCap, 'p1', { cash: 20, bankDebt: 0 });
    sCap = { ...sCap, heat: 15, isRecession: true, macroState: 'recession' };
    const sugCap = buildNegotiationSuggestion(
      buildPublicState(sCap),
      buildPlayerPrivateState(sCap, 'p1'),
    );
    assert.ok(sugCap && sugCap.reasonCode === 'visible_capital_need_build');
    assert.equal(sugCap.estimateBasis, 'conditional_build_book_and_one_year');
    assert.ok(sugCap.principalOrAnnualTransfer >= 50);
  });

  it('W10-R1f, W10-R1g & W10-R1h: tender tie priority, exact bot decision-point telemetry reconciliation, and clean-board Heat 64/65 stress verification', () => {
    // 1) W10-R1f: ViewerTenderClarity exposes exact tieOrder rank and tieOrder
    const cfg10 = buildWave10Config({ modules: { municipalTendersEnabled: true } });
    const simRes = runSimulatedGame({
      seed: 'w10-r2-telemetry-check',
      config: cfg10,
      seats: [
        { playerId: 'p1', name: 'B0', strategy: ALL_BOT_STRATEGIES[0]! },
        { playerId: 'p2', name: 'B1', strategy: ALL_BOT_STRATEGIES[1]! },
        { playerId: 'p3', name: 'B2', strategy: ALL_BOT_STRATEGIES[2]! },
        { playerId: 'p4', name: 'B3', strategy: ALL_BOT_STRATEGIES[3]! },
      ],
      verifyInvariants: true,
      verifyReplay: true,
    });
    const finalState = simRes.finalState;
    const tc = buildViewerTenderClarity(
      buildPublicState(finalState),
      buildPlayerPrivateState(finalState, 'p1'),
    );
    assert.equal(tc.viewerTieOrderRank, finalState.tieOrder.indexOf('p1') + 1);
    assert.deepEqual(tc.tieOrder, finalState.tieOrder);

    // 2) W10-R1g: Exact AP ledger classification (zero unclassified) & exact decision-point trace reconciliation
    const lateAp = finalState.ledger.filter((e) => e.kind === 'ap_spent' && e.year >= 10);
    const knownSteps = new Set([
      'phase2_submit_construction',
      'phase2_submit_bid',
      'phase2_submit_liquidation_bid',
      'phase2_covert_action',
      'phase2_submit_tender',
    ]);
    for (const entry of lateAp) {
      assert.ok(knownSteps.has(entry.step), `Unexpected ap_spent step: ${entry.step}`);
    }
    const mt = finalState.municipalTenders!;
    if (mt.status === 'active') {
      let eligiblePY = 0;
      for (const yr of [10, 11, 12]) {
        const elig = new Set(
          mt.packages.filter((p) => p.year === yr).flatMap((p) => p.eligiblePlayerIds),
        );
        eligiblePY += elig.size;
      }
      assert.equal(simRes.telemetry.tenderDecisions.length, eligiblePY);
      const tracedBids = simRes.telemetry.tenderDecisions.filter(
        (d) => d.reason === 'submitted_bid',
      ).length;
      assert.equal(tracedBids, mt.bids.length);
    }

    // 3) W10-R1h: Clean board preparation BEFORE financial commands produces exact L=3,600 & H64+$300 crossover
    const runCleanHeat = (openingHeat: number, extraBuild: boolean) => {
      let s = createReadyYear1(`w10-r2-heat-${openingHeat}-${extraBuild ? 'b' : 'nb'}`);
      const slots = [25, 26, 27, 29] as const;
      for (let i = 0; i < 4; i++) {
        s = configureScenarioTile(s, {
          tileIndex: slots[i]!,
          shares: { [s.playerOrder[i]!]: 10000 },
          building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
        });
      }
      s = configureScenarioPlayer(s, 'p1', { cash: 2500 });
      s = { ...s, heat: openingHeat, isRecession: false, macroState: deriveMacroState(openingHeat, false) };
      assert.equal(
        s.playerOrder.reduce((acc, pid) => acc + s.yearStartSnapshot!.players[pid]!.bankDebt, 0),
        0,
      );
      s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
      for (const pid of s.playerOrder) {
        s = mustApply(s, { type: 'bank_borrow', playerId: pid, amount: 900 });
      }
      if (extraBuild) {
        const plot = s.tiles.find((t) => t.ownerCEO === 'p1' && t.building === null)!;
        s = mustApply(s, {
          type: 'submit_construction',
          playerId: 'p1',
          tileIndex: plot.index,
          action: 'build',
          buildingType: 'C',
        });
      }
      s = mustApply(s, { type: 'settle_year' });
      const polId = s.insurancePolicies[0]!.id;
      const net = s.ledger
        .filter((e) => e.kind.startsWith('insurance_') && e.detail.policyId === polId)
        .reduce((a, e) => a + e.cashDelta, 0);
      return {
        L: s.lastAnnualSettlement!.netVoluntaryDebtL,
        B: s.lastAnnualSettlement!.constructionSpendB,
        closingHeat: s.lastAnnualSettlement!.closingHeat,
        status: s.insurancePolicies[0]!.status,
        net,
      };
    };

    const h64 = runCleanHeat(64, false);
    assert.deepEqual(h64, { L: 3600, B: 0, closingHeat: 89, status: 'active', net: -160 });
    const h65 = runCleanHeat(65, false);
    assert.deepEqual(h65, { L: 3600, B: 0, closingHeat: 15, status: 'paid', net: 260 });
    const h64Build = runCleanHeat(64, true);
    assert.deepEqual(h64Build, { L: 3600, B: 300, closingHeat: 15, status: 'paid', net: 340 });
  });
});
