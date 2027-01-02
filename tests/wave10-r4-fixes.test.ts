// Permanent Node regression suite for Wave 10 Revision 4 (W10-R3a consistent insurance forecast
// & non-overlapping preview cash-flow decomposition, plus preservation of R2/R3 fixes).
// Self-contained legal engine commands from Year 0; zero imports from `reviews/`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  buildNegotiationSuggestion,
  buildPlayerPrivateState,
  buildPreviewCashFlowBreakdown,
  buildPreviewInsuranceRisk,
  buildPublicState,
  buildWave08Config,
  buildWave10Config,
  computeTileBookValue,
  createGame,
  createReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getFreeCash,
  previewActions,
  replayFromBundle,
  serializeReplayBundle,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
  type RoleId,
} from '../engine/index.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, true, `${cmd.type} failed: ${JSON.stringify(res.ok ? null : res.error)}`);
  return res.state;
}

function createDraftedYear1(
  seed: string,
  draftByPlayer: Readonly<Record<PlayerId, number>>,
  rolesByPlayer?: Readonly<Record<PlayerId, RoleId>>,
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
  while (s.phase === 'year0_land_draft') {
    const pid = getCurrentDraftPlayer(s)!;
    s = mustApply(s, { type: 'year0_draft_land', playerId: pid, tileIndex: draftByPlayer[pid]! });
  }
  while (s.phase === 'year0_role_draft') {
    const pid = getCurrentRoleDraftPlayer(s)!;
    const wanted = rolesByPlayer?.[pid];
    const role = wanted && s.availableRoles.includes(wanted) ? wanted : s.availableRoles[0]!;
    s = mustApply(s, { type: 'year0_select_role', playerId: pid, role });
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

function resolveElectionIfPending(state: GameState, winnerId: PlayerId = 'p4'): GameState {
  let s = state;
  if (s.electionPending && !s.electionResolved) {
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: winnerId,
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
  }
  return s;
}

function settleAndAdvance(state: GameState): GameState {
  let s = mustApply(state, { type: 'settle_year' });
  if (s.phase !== 'game_over') {
    s = mustApply(s, { type: 'advance_next_year' });
  }
  return s;
}

/**
 * Pure legal 4-year fixture: p1 owns #9 C3 (Book $960) + #14 C2 (Book $750) + $300 bank debt
 * => insurance exposure $2,010 (capacity 2), holds 2 active policies (`ins-y4-p0-0`, `ins-y4-p0-1`),
 * each paying $100 premium -> $80 refund at 80% cancellation.
 */
function buildTwoPolicyBoundaryFixture(seed: string): GameState {
  let s = createDraftedYear1(
    seed,
    { p1: 9, p2: 10, p3: 11, p4: 13 },
    {
      p1: 'media_mogul',
      p2: 'banker',
      p3: 'politician',
      p4: 'builder',
    },
  );
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 14, primaryBid: 320 });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p4');
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 300 });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  return s;
}

function getYearRefundEntries(state: GameState, year: number, playerId: PlayerId) {
  return state.ledger
    .filter(
      (e) =>
        e.year === year &&
        e.playerId === playerId &&
        e.kind === 'insurance_cancelled_refund',
    )
    .map((e) => ({ policyId: String(e.detail.policyId ?? ''), refund: e.cashDelta }));
}

describe('Wave 10 R4 — W10-R3a Consistent Insurance Forecast & Cash-Flow Decomposition', () => {
  it('W10-R4-1: Separate demolition preview after bank repayment distinguishes baseline lock refund from action effect across exact boundaries (9, 10, 11, 75) and matches mixed batches and actual ledger', () => {
    const base = buildTwoPolicyBoundaryFixture('w10-r4-boundary');
    const pols = base.insurancePolicies.filter((p) => p.playerId === 'p1');
    assert.equal(pols.length, 2);
    const newestPolId = pols[1]!.id;
    const expectedSingleRefund = Math.floor((pols[1]!.premiumPaid * 80) / 100);
    assert.equal(expectedSingleRefund, 80);

    const demCmd: GameCommand = {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'demolish',
    };

    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId: baseGameId } = store.importReplay(
      serializeReplayBundle(createReplayBundle(base)),
    );

    for (const amount of [9, 10, 11, 75]) {
      const payCmd: GameCommand = { type: 'bank_repay', playerId: 'p1', amount };
      const afterRepay = mustApply(base, payCmd);

      // Actual settlement ledger WITHOUT demolition vs WITH demolition must agree identically.
      const settledWithoutDem = mustApply(afterRepay, { type: 'settle_year' });
      const settledWithDem = mustApply(mustApply(afterRepay, demCmd), { type: 'settle_year' });
      const expectedRefund: number = amount <= 10 ? 0 : expectedSingleRefund;
      const expectedLedger: { policyId: string; refund: number }[] =
        expectedRefund > 0 ? [{ policyId: newestPolId, refund: expectedRefund }] : [];
      assert.deepEqual(getYearRefundEntries(settledWithoutDem, 4, 'p1'), expectedLedger);
      assert.deepEqual(getYearRefundEntries(settledWithDem, 4, 'p1'), expectedLedger);
      assert.equal(settledWithDem.tiles[9]!.building, null);

      // 1) Submitted repayment FIRST -> separate demolition preview (the W10-R3a scenario).
      const { gameId: postRepayGameId } = store.importReplay(
        serializeReplayBundle(createReplayBundle(afterRepay)),
      );
      const sepPrev = store.previewForViewer(postRepayGameId, 'p1', demCmd);
      assert.equal(sepPrev.ok, true);
      if (!sepPrev.ok) throw new Error('expected ok');
      const risk = sepPrev.insuranceRisk!;
      assert.ok(risk, `expected insuranceRisk for repay ${amount}`);
      assert.equal(risk.currentExposureFloor, 2010 - amount);
      assert.equal(risk.projectedExposureFloor, 2010 - amount);
      assert.equal(risk.currentCapacity, amount <= 10 ? 2 : 1);
      assert.equal(risk.projectedCapacity, amount <= 10 ? 2 : 1);
      assert.equal(risk.baselineRefundAtLock, expectedRefund);
      assert.equal(risk.actionAddedRefundAtLock, 0);
      assert.equal(risk.totalRefundAtLock, expectedRefund);
      assert.equal(risk.newlyCancelledPoliciesAtRisk.length, 0);
      assert.equal(
        risk.triggerSource,
        expectedRefund > 0 ? 'already_pending_at_lock' : 'post_step2_only',
      );
      assert.equal(risk.postConstructionExposureChange?.affectsCurrentYearLock, false);
      assert.equal(risk.postConstructionExposureChange?.currentYearLockRefund, 0);
      assert.equal(risk.postConstructionExposureChange?.postStep2ExposureFloor, 1050 - amount);

      const cf = sepPrev.cashFlowBreakdown!;
      assert.ok(cf);
      assert.equal(cf.baselineInsuranceRefund, expectedRefund);
      assert.equal(cf.actionAddedInsuranceRefund, 0);
      assert.equal(cf.totalInsuranceRefund, expectedRefund);
      assert.equal(cf.actionDirectCashDelta, 0);
      assert.equal(cf.otherPendingCashDelta, 0);
      assert.equal(cf.totalCashDeltaFromWallet, expectedRefund);
      assert.equal(
        cf.totalCashDeltaFromWallet,
        cf.totalInsuranceRefund + cf.otherPendingCashDelta + cf.actionDirectCashDelta,
      );

      // 2) Mixed order batches ([repay, demolish] and [demolish, repay]) from pre-repayment state.
      for (const batch of [
        [payCmd, demCmd],
        [demCmd, payCmd],
      ] as const) {
        const batchPrev = store.previewForViewer(baseGameId, 'p1', batch);
        assert.equal(batchPrev.ok, true);
        if (!batchPrev.ok) throw new Error('expected ok');
        const br = batchPrev.insuranceRisk!;
        assert.equal(br.baselineRefundAtLock, 0);
        assert.equal(br.actionAddedRefundAtLock, expectedRefund);
        assert.equal(br.totalRefundAtLock, expectedRefund);
        assert.equal(br.projectedExposureFloor, 2010 - amount);
        assert.equal(br.projectedCapacity, amount <= 10 ? 2 : 1);
        assert.equal(
          br.triggerSource,
          expectedRefund > 0 ? 'bank_repayment' : 'post_step2_only',
        );
        assert.equal(br.postConstructionExposureChange?.postStep2ExposureFloor, 1050 - amount);

        // Actual settlement matches regardless of command submission order.
        const batchSettled = mustApply(batch.reduce(mustApply, base), { type: 'settle_year' });
        assert.deepEqual(getYearRefundEntries(batchSettled, 4, 'p1'), expectedLedger);
      }
    }
  });

  it('W10-R4-2: Cash-flow decomposition isolates other pending orders (sealed bid) without double counting or attributing pending cash flows to demolition or share sales', () => {
    const base = buildTwoPolicyBoundaryFixture('w10-r4-pending-flows');
    const store = new WebSessionStore({ nowFn: () => 5000 });

    // Case A: Prior repay $11 (pending $80 refund) + prior sealed bid $50 (held in lockedCash) -> preview demolish #9.
    let sA = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 11 });
    // Tile #1 is unowned buildable; bid $50 (or minimum bid) so it stays pending in lockedCash.
    const bidTile = sA.tiles.find((t) => t.kind === 'buildable' && t.ownerCEO === null)!;
    const p1Free = getFreeCash(sA.players.p1!);
    assert.ok(p1Free >= Math.floor((bidTile.basePrice * 80) / 100));
    const minBid = Math.floor((bidTile.basePrice * 80) / 100);
    // Pick a bid small enough that $80 - bid > 0 if possible, or verify exact algebra for any valid bid.
    const chosenBid = Math.max(minBid, 50);
    sA = mustApply(sA, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: bidTile.index,
      primaryBid: chosenBid,
    });
    const { gameId: gA } = store.importReplay(serializeReplayBundle(createReplayBundle(sA)));
    const demPrev = store.previewForViewer(gA, 'p1', {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'demolish',
    });
    assert.equal(demPrev.ok, true);
    if (!demPrev.ok) throw new Error('expected ok');
    const cfA = demPrev.cashFlowBreakdown!;
    assert.equal(cfA.baselineInsuranceRefund, 80);
    assert.equal(cfA.actionAddedInsuranceRefund, 0);
    assert.equal(cfA.totalInsuranceRefund, 80);
    assert.equal(cfA.otherPendingCashDelta, -chosenBid);
    assert.equal(cfA.actionDirectCashDelta, 0);
    assert.equal(cfA.actionCashDelta, 0);
    assert.equal(cfA.totalCashDeltaFromWallet, 80 - chosenBid);
    assert.equal(
      cfA.totalCashDeltaFromWallet,
      cfA.totalInsuranceRefund + cfA.otherPendingCashDelta + cfA.actionDirectCashDelta,
    );

    // Case B: No prior repay + prior sealed bid -> preview selling 5,000 shares on #9 for $200 (triggers $80 lock refund).
    const sB = mustApply(base, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: bidTile.index,
      primaryBid: chosenBid,
    });
    const { gameId: gB } = store.importReplay(serializeReplayBundle(createReplayBundle(sB)));
    const predictedOfferId = `trade-y${sB.year}-p0-p1-1`;
    const tradePrev = store.previewForViewer(gB, 'p1', [
      {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p2',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: 9,
        shareAmount: 5000,
        cashPrice: 200,
      },
      {
        type: 'accept_direct_trade',
        playerId: 'p2',
        offerId: predictedOfferId,
      },
    ]);
    assert.equal(tradePrev.ok, true);
    if (!tradePrev.ok) throw new Error('expected ok');
    const cfB = tradePrev.cashFlowBreakdown!;
    // Share sale proceeds MUST stay exact +$200 (never reduced by prior pending bid!),
    // insurance refund is exact +$80, and prior pending bid is isolated in otherPendingCashDelta.
    assert.equal(cfB.actionDirectCashDelta, 200);
    assert.equal(cfB.baselineInsuranceRefund, 0);
    assert.equal(cfB.actionAddedInsuranceRefund, 80);
    assert.equal(cfB.totalInsuranceRefund, 80);
    assert.equal(cfB.otherPendingCashDelta, -chosenBid);
    assert.equal(cfB.totalCashDeltaFromWallet, 200 + 80 - chosenBid);
    assert.equal(
      cfB.totalCashDeltaFromWallet,
      cfB.totalInsuranceRefund + cfB.otherPendingCashDelta + cfB.actionDirectCashDelta,
    );
    assert.equal(tradePrev.insuranceRisk?.triggerSource, 'seller_trade');
    assert.equal(tradePrev.insuranceRisk?.actionAddedRefundAtLock, 80);
  });

  it('W10-R4-3: Standalone demolition, real 5,000-share sale, unchanged-capacity sale after repay 75, and 2nd-policy drop (10,000-share sale) classify sources cleanly', () => {
    const base = buildTwoPolicyBoundaryFixture('w10-r4-sources');
    const [olderPol, newestPol] = base.insurancePolicies.filter((p) => p.playerId === 'p1');
    assert.ok(olderPol && newestPol);

    // 1) Standalone demolition (no prior repay): $0 current refund, post-Step-2 exposure drops $2,010 -> $1,050.
    const pubBase = buildPublicState(base);
    const privBase = buildPlayerPrivateState(base, 'p1');
    const demCmd: GameCommand = {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'demolish',
    };
    const demRes = previewActions(pubBase, privBase, demCmd);
    assert.equal(demRes.ok, true);
    const demRisk = buildPreviewInsuranceRisk(pubBase, privBase, demRes, demCmd)!;
    assert.equal(demRisk.totalRefundAtLock, 0);
    assert.equal(demRisk.baselineRefundAtLock, 0);
    assert.equal(demRisk.actionAddedRefundAtLock, 0);
    assert.equal(demRisk.triggerSource, 'post_step2_only');
    assert.equal(demRisk.postConstructionExposureChange?.postStep2ExposureFloor, 1050);

    // 2) Real 5,000-share sale before repayment (5,000 / 24,000 of #9 Book $960 = $200):
    // exposure $2,010 -> $1,810, capacity 2 -> 1, seller_trade adds $80.
    const offerId1 = `trade-y${base.year}-p0-p1-1`;
    const sale5000Cmds: readonly GameCommand[] = [
      {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p2',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: 9,
        shareAmount: 5000,
        cashPrice: 200,
      },
      { type: 'accept_direct_trade', playerId: 'p2', offerId: offerId1 },
    ];
    const sale5000Res = previewActions(pubBase, privBase, sale5000Cmds);
    assert.equal(sale5000Res.ok, true);
    const sale5000Risk = buildPreviewInsuranceRisk(pubBase, privBase, sale5000Res, sale5000Cmds)!;
    assert.equal(sale5000Risk.triggerSource, 'seller_trade');
    assert.equal(sale5000Risk.currentExposureFloor, 2010);
    assert.equal(sale5000Risk.projectedExposureFloor, 1810);
    assert.equal(sale5000Risk.currentCapacity, 2);
    assert.equal(sale5000Risk.projectedCapacity, 1);
    assert.equal(sale5000Risk.baselineRefundAtLock, 0);
    assert.equal(sale5000Risk.actionAddedRefundAtLock, 80);
    assert.equal(sale5000Risk.totalRefundAtLock, 80);
    assert.deepEqual(
      sale5000Risk.newlyCancelledPoliciesAtRisk.map((p) => p.policyId),
      [newestPol.id],
    );

    // Verify actual settled 5,000-share sale matches forecast ledger ($80 refund on newest policy).
    const accepted5000 = sale5000Cmds.reduce(mustApply, base);
    const settled5000 = mustApply(accepted5000, { type: 'settle_year' });
    assert.deepEqual(getYearRefundEntries(settled5000, 4, 'p1'), [
      { policyId: newestPol.id, refund: 80 },
    ]);

    // 3) After repay $75 (exposure $1,935, cap 1, baseline $80 already pending):
    const after75 = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 75 });
    const store = new WebSessionStore({ nowFn: () => 5000 });

    // 3a) Incoming offer to buy 5,000 shares of #9 from p1 (exposure $1,935 -> $1,735, cap stays 1 -> 1):
    // Does NOT trigger an additional cancellation, so incomingSellerTradeInsuranceRisks omits bogus 1 -> 1 seller risk.
    const withIncoming5k = mustApply(after75, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 5000,
      cashPrice: 200,
    });
    const incoming5kId = withIncoming5k.directTradeOffers.at(-1)!.id;
    const { gameId: gInc5k } = store.importReplay(
      serializeReplayBundle(createReplayBundle(withIncoming5k)),
    );
    const p1View5k = store.getViewerPayload(gInc5k, 'p1');
    assert.equal(p1View5k.decisionClarity.incomingSellerTradeInsuranceRisks[incoming5kId], undefined);

    const previewInc5k = store.previewForViewer(gInc5k, 'p1', {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId: incoming5kId,
    });
    assert.equal(previewInc5k.ok, true);
    if (!previewInc5k.ok) throw new Error('expected ok');
    assert.equal(previewInc5k.insuranceRisk?.triggerSource, 'already_pending_at_lock');
    assert.equal(previewInc5k.insuranceRisk?.currentExposureFloor, 1935);
    assert.equal(previewInc5k.insuranceRisk?.projectedExposureFloor, 1735);
    assert.equal(previewInc5k.insuranceRisk?.baselineRefundAtLock, 80);
    assert.equal(previewInc5k.insuranceRisk?.actionAddedRefundAtLock, 0);
    assert.equal(previewInc5k.insuranceRisk?.totalRefundAtLock, 80);

    // 3b) Incoming offer to buy ALL of p1's shares of #9 (exposure $1,935 -> $975, cap drops 1 -> 0):
    // Newly cancels the 2nd (older) policy for +$80 on top of the already-pending $80 = $160 total!
    const allTile9Shares = after75.tiles[9]!.shares.p1!;
    const withIncomingAll = mustApply(after75, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: allTile9Shares,
      cashPrice: 400,
    });
    const incomingAllId = withIncomingAll.directTradeOffers.at(-1)!.id;
    const { gameId: gIncAll } = store.importReplay(
      serializeReplayBundle(createReplayBundle(withIncomingAll)),
    );
    const p1ViewAll = store.getViewerPayload(gIncAll, 'p1');
    const incAllRisk = p1ViewAll.decisionClarity.incomingSellerTradeInsuranceRisks[incomingAllId];
    assert.ok(incAllRisk, 'expected additional seller insurance risk when capacity drops 1 -> 0');
    assert.equal(incAllRisk.triggerSource, 'seller_trade');
    assert.equal(incAllRisk.projectedExposureFloor, 975);
    assert.equal(incAllRisk.projectedCapacity, 0);
    assert.equal(incAllRisk.baselineRefundAtLock, 80);
    assert.equal(incAllRisk.actionAddedRefundAtLock, 80);
    assert.equal(incAllRisk.totalRefundAtLock, 160);
    assert.deepEqual(
      incAllRisk.newlyCancelledPoliciesAtRisk.map((p) => p.policyId),
      [olderPol.id],
    );

    // Reconcile full-#9 sale after repay $75 against actual settlement ledger (both policies cancelled = $160).
    const acceptedAll = mustApply(withIncomingAll, {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId: incomingAllId,
    });
    const settledAll = mustApply(acceptedAll, { type: 'settle_year' });
    const refundTotalAll = getYearRefundEntries(settledAll, 4, 'p1').reduce(
      (sum, r) => sum + r.refund,
      0,
    );
    assert.equal(refundTotalAll, 160);
  });

  it('W10-R4-4: Strict viewer isolation — no rival seat receives p1 private insurance warnings, policy IDs, or pending refund breakdowns', () => {
    const base = buildTwoPolicyBoundaryFixture('w10-r4-privacy');
    const after75 = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 75 });
    const withOffer = mustApply(after75, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 10000,
      cashPrice: 350,
    });
    const offerId = withOffer.directTradeOffers.at(-1)!.id;
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(withOffer)));

    const p1PolIds = base.insurancePolicies
      .filter((p) => p.playerId === 'p1')
      .map((p) => p.id);

    const safeStringify = (obj: unknown) =>
      JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

    for (const rival of ['p2', 'p3', 'p4'] as const) {
      const payload = store.getViewerPayload(gameId, rival);
      const serialized = safeStringify(payload);
      for (const polId of p1PolIds) {
        assert.equal(
          serialized.includes(polId),
          false,
          `Rival ${rival} payload must never leak p1 policy ID ${polId}`,
        );
      }
      assert.deepEqual(payload.decisionClarity.incomingSellerTradeInsuranceRisks, {});
    }

    // Even when p2 previews accepting p1's 10,000-share sale offer, p2's preview carries ZERO p1 insurance risk!
    const p2Prev = store.previewForViewer(gameId, 'p2', {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId,
    });
    assert.equal(p2Prev.ok, true);
    if (!p2Prev.ok) throw new Error('expected ok');
    assert.equal(p2Prev.insuranceRisk, undefined);
    const p2PrevJson = safeStringify(p2Prev);
    for (const polId of p1PolIds) {
      assert.equal(p2PrevJson.includes(polId), false);
    }
    const p2Cf = buildPreviewCashFlowBreakdown(
      buildPublicState(withOffer),
      buildPlayerPrivateState(withOffer, 'p2'),
      p2Prev,
      { type: 'accept_direct_trade', playerId: 'p2', offerId },
    )!;
    assert.equal(p2Cf.totalInsuranceRefund, 0);
    assert.equal(p2Cf.actionDirectCashDelta, -350);
  });

  it('W10-R4-5: Preserves loan schedules, co-investment valuation, municipal tenders default OFF, and full 12-year replay parity', () => {
    // Production default check: Wave 08 / default config has tenders OFF, Hub fee 8%, Industry [150, 250, 400].
    const prodCfg = buildWave08Config();
    assert.equal(prodCfg.modules.municipalTendersEnabled ?? false, false);
    assert.equal(prodCfg.market.infrastructureKingHubBaseFeeNumerator, 8);
    assert.deepEqual(prodCfg.buildings.I.listPrices, [150, 250, 400]);

    // Loan suggestion check (Y1 maturity Y3 -> 3 interest charges)
    const y1 = createDraftedYear1(
      'w10-r4-preserve-loan',
      { p1: 1, p2: 2, p3: 9, p4: 10 },
      { p1: 'builder', p2: 'banker', p3: 'infrastructure_king', p4: 'politician' },
    );
    const loanSug = buildNegotiationSuggestion(
      buildPublicState(y1),
      buildPlayerPrivateState(y1, 'p2'),
    );
    assert.equal(loanSug?.kind, 'p2p_loan');
    assert.equal(loanSug?.scheduledInterestPayments, 3);
    const annualInt = Math.ceil(
      (Number(loanSug?.draft.principal ?? 0) * Number(loanSug?.draft.annualInterestRatePct ?? 0)) /
        100,
    );
    assert.equal(loanSug?.estimatedViewerBenefit, 3 * annualInt);
    assert.equal(loanSug?.estimatedCounterpartyBenefit, -3 * annualInt);

    // 12-year deterministic replay parity for both tenders OFF (default) and tenders ON (pilot)
    for (const tendersOn of [false, true]) {
      const cfg = tendersOn ? buildWave10Config() : buildWave08Config();
      const sim = runSimulatedGame({
        seed: `w10-r4-replay-${tendersOn ? 'on' : 'off'}`,
        seats: [
          { playerId: 'p1', name: 'Alice', strategy: ALL_BOT_STRATEGIES[0]! },
          { playerId: 'p2', name: 'Bob', strategy: ALL_BOT_STRATEGIES[1]! },
          { playerId: 'p3', name: 'Clara', strategy: ALL_BOT_STRATEGIES[2]! },
          { playerId: 'p4', name: 'Devon', strategy: ALL_BOT_STRATEGIES[3]! },
        ],
        config: cfg,
        verifyReplay: true,
      });
      assert.equal(sim.finalState.phase, 'game_over');
      const bundle = createReplayBundle(sim.finalState);
      const replayed = replayFromBundle(bundle);
      assert.deepEqual(replayed.finalState.finalScoring, sim.finalState.finalScoring);
      assert.equal(replayed.finalState.ledger.length, sim.finalState.ledger.length);
      assert.equal(
        computeTileBookValue(replayed.finalState.tiles[1]!, cfg),
        computeTileBookValue(sim.finalState.tiles[1]!, cfg),
      );
    }
  });
});
