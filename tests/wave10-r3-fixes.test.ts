import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  buildNegotiationSuggestion,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave08Config,
  buildWave10Config,
  computeTileBookValue,
  createGame,
  createReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getFreeCash,
  getMinimumSealedBid,
  getPlayerShares,
  replayFromBundle,
  resolveSealedAuction,
  serializeReplayBundle,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
  type RoleId,
} from '../engine/index.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { ALL_BOT_STRATEGIES, getBotPolicy, runSimulatedGame } from '../sim/index.ts';
import { createRngState } from '../engine/rng.ts';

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
    const role =
      wanted && s.availableRoles.includes(wanted) ? wanted : s.availableRoles[0]!;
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

function buildTwoPolicyInsuranceFixture(seed: string): GameState {
  // Pure legal 4-year progression: p1 owns #9 C3 (Book $960) + #14 C2 (Book $750) + $300 debt
  // => exposure = $2,010 (capacity 2), purchases 2 active policies in Year 4.
  let s = createDraftedYear1(seed, { p1: 9, p2: 10, p3: 11, p4: 13 }, {
    p1: 'media_mogul',
    p2: 'banker',
    p3: 'politician',
    p4: 'builder',
  });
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

describe('Wave 10 Revision 3 Regressions (W10-R2a through W10-R2d)', () => {
  it('W10-R2a: aligns insurance warnings to actual Phase 2 lock across demolition, sales, repayments, mixed drafts, and cross-seat privacy', () => {
    const s = buildTwoPolicyInsuranceFixture('w10-r3-r2a-insurance');
    const newestPolicy = s.insurancePolicies[1]!;
    const expectedSingleRefund = Math.floor((newestPolicy.premiumPaid * 80) / 100);

    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true);

    // 1) Demolition alone: executes in Step 2 AFTER Phase 2 lock -> $0 lock refund, exposure stays $2,010 (cap 2),
    //    while postConstructionExposureChange separately notes future exposure reduction after Step 2.
    const demCmd: GameCommand = {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'demolish',
    };
    const demPreview = store.previewForViewer(gameId, 'p1', demCmd);
    assert.equal(demPreview.ok, true);
    assert.ok(demPreview.insuranceRisk);
    assert.equal(demPreview.insuranceRisk.currentExposureFloor, 2010);
    assert.equal(demPreview.insuranceRisk.projectedExposureFloor, 2010);
    assert.equal(demPreview.insuranceRisk.currentCapacity, 2);
    assert.equal(demPreview.insuranceRisk.projectedCapacity, 2);
    assert.equal(demPreview.insuranceRisk.policiesAtRisk.length, 0);
    assert.equal(demPreview.insuranceRisk.totalRefundAtLock, 0);
    assert.ok(demPreview.insuranceRisk.postConstructionExposureChange);
    assert.equal(demPreview.insuranceRisk.postConstructionExposureChange.affectsCurrentYearLock, false);
    assert.equal(demPreview.insuranceRisk.postConstructionExposureChange.currentYearLockRefund, 0);
    assert.equal(demPreview.insuranceRisk.postConstructionExposureChange.postStep2ExposureFloor, 1050);
    assert.equal(demPreview.insuranceRisk.postConstructionExposureChange.postStep2Capacity, 1);
    assert.deepEqual(demPreview.insuranceRisk.postConstructionExposureChange.demolishedTileIndices, [9]);

    // Verify actual engine Phase 2 lock AND full Year 4 settlement match ($0 refund, both policies remain active)
    const pendingDem = mustApply(s, demCmd);
    const lockedDem = resolveSealedAuction(pendingDem);
    assert.equal(lockedDem.ok, true);
    assert.equal(lockedDem.state.tiles[9]!.building?.type, 'C');
    const settledDem = mustApply(pendingDem, { type: 'settle_year' });
    assert.equal(settledDem.tiles[9]!.building, null);
    const actualDemRefund = settledDem.ledger
      .filter((e) => e.year === 4 && e.playerId === 'p1' && e.kind === 'insurance_cancelled_refund')
      .reduce((sum, e) => sum + e.cashDelta, 0);
    assert.equal(actualDemRefund, 0);
    assert.equal(
      settledDem.insurancePolicies.filter((p) => p.playerId === 'p1' && p.status === 'active').length,
      2,
    );

    // 2) Mixed draft: small $5 bank repayment (2,010 -> 2,005, cap STILL 2) + demolition #9 -> $0 lock refund
    const mixedSafe: readonly GameCommand[] = [
      { type: 'bank_repay', playerId: 'p1', amount: 5 },
      demCmd,
    ];
    const mixedSafePrev = store.previewForViewer(gameId, 'p1', mixedSafe);
    assert.equal(mixedSafePrev.ok, true);
    assert.equal(mixedSafePrev.insuranceRisk?.projectedExposureFloor, 2005);
    assert.equal(mixedSafePrev.insuranceRisk?.projectedCapacity, 2);
    assert.equal(mixedSafePrev.insuranceRisk?.totalRefundAtLock, 0);
    assert.equal(
      mixedSafePrev.insuranceRisk?.postConstructionExposureChange?.postStep2ExposureFloor,
      1045,
    );
    const settledMixedSafe = mustApply(
      mustApply(mustApply(s, mixedSafe[0]!), mixedSafe[1]!),
      { type: 'settle_year' },
    );
    const actualSafeRefund = settledMixedSafe.ledger
      .filter((e) => e.year === 4 && e.playerId === 'p1' && e.kind === 'insurance_cancelled_refund')
      .reduce((sum, e) => sum + e.cashDelta, 0);
    assert.equal(actualSafeRefund, 0);

    // 3) Mixed draft: $15 bank repayment (2,010 -> 1,995, cap 2 -> 1) + demolition #9 -> $80 lock refund + separate post-Step-2 note
    const mixedTrig: readonly GameCommand[] = [
      { type: 'bank_repay', playerId: 'p1', amount: 15 },
      demCmd,
    ];
    const mixedTrigPrev = store.previewForViewer(gameId, 'p1', mixedTrig);
    assert.equal(mixedTrigPrev.ok, true);
    assert.equal(mixedTrigPrev.insuranceRisk?.projectedExposureFloor, 1995);
    assert.equal(mixedTrigPrev.insuranceRisk?.projectedCapacity, 1);
    assert.equal(mixedTrigPrev.insuranceRisk?.totalRefundAtLock, expectedSingleRefund);
    assert.equal(mixedTrigPrev.insuranceRisk?.policiesAtRisk[0]!.policyId, newestPolicy.id);
    assert.equal(
      mixedTrigPrev.insuranceRisk?.postConstructionExposureChange?.postStep2ExposureFloor,
      1035,
    );
    const settledMixedTrig = mustApply(
      mustApply(mustApply(s, mixedTrig[0]!), mixedTrig[1]!),
      { type: 'settle_year' },
    );
    const actualTrigRefund = settledMixedTrig.ledger
      .filter((e) => e.year === 4 && e.playerId === 'p1' && e.kind === 'insurance_cancelled_refund')
      .reduce((sum, e) => sum + e.cashDelta, 0);
    assert.equal(actualTrigRefund, expectedSingleRefund);

    // 4) Direct share sale before lock (2,500 shares of #9) + demolition mixed draft + incoming offer viewer isolation
    const buyerOfferRes = store.submitPlayerCommand(gameId, 'p2', {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: 2500,
      cashPrice: 10,
    });
    assert.equal(buyerOfferRes.ok, true);
    const offerId = buyerOfferRes.ok
      ? buyerOfferRes.payload.privateState.ownDirectTradeOffers.at(-1)!.id
      : '';
    // Only seller p1 sees the incoming insurance risk; buyer p2 and bystanders p3/p4 see nothing
    for (const nonSeller of ['p2', 'p3', 'p4'] as const) {
      assert.equal(
        store.getViewerPayload(gameId, nonSeller).decisionClarity.incomingSellerTradeInsuranceRisks[offerId],
        undefined,
      );
    }
    const sellerIncoming =
      store.getViewerPayload(gameId, 'p1').decisionClarity.incomingSellerTradeInsuranceRisks[offerId];
    assert.ok(sellerIncoming);
    assert.equal(sellerIncoming.projectedExposureFloor, 1910);
    assert.equal(sellerIncoming.projectedCapacity, 1);
    assert.equal(sellerIncoming.totalRefundAtLock, expectedSingleRefund);
    assert.equal(sellerIncoming.postConstructionExposureChange, null);

    // Seller previewing accept_direct_trade + demolish simultaneously separates lock ($1,910 / $80) from post-Step-2 ($1,050)
    const mixedTradeDem = store.previewForViewer(gameId, 'p1', [
      { type: 'accept_direct_trade', playerId: 'p1', offerId },
      demCmd,
    ]);
    assert.equal(mixedTradeDem.ok, true);
    assert.equal(mixedTradeDem.insuranceRisk?.projectedExposureFloor, 1910);
    assert.equal(mixedTradeDem.insuranceRisk?.totalRefundAtLock, expectedSingleRefund);
    assert.equal(
      mixedTradeDem.insuranceRisk?.postConstructionExposureChange?.postStep2ExposureFloor,
      1050,
    );
  });

  it('W10-R2b: matches Step 8 inclusive contractual interest schedule across 3-year, 2-year, final-year, and ceiling-rounded P2P loans', () => {
    // 1) Year 1 Banker loan ($300 at 10% maturing Y3 -> 3 charges of $30 = +$90 / -$90, separate from $300 principal)
    const y1 = createDraftedYear1('w10-r3-r2b-loan', { p1: 1, p2: 2, p3: 9, p4: 10 }, {
      p1: 'builder',
      p2: 'banker',
      p3: 'infrastructure_king',
      p4: 'politician',
    });
    const sugY1 = buildNegotiationSuggestion(
      buildPublicState(y1),
      buildPlayerPrivateState(y1, 'p2'),
    );
    assert.ok(sugY1 && sugY1.kind === 'p2p_loan');
    assert.equal(sugY1.principalOrAnnualTransfer, 300);
    assert.equal(sugY1.annualInterestAmount, 30);
    assert.equal(sugY1.scheduledInterestPayments, 3);
    assert.equal(sugY1.termEndYear, 3);
    assert.equal(sugY1.estimatedViewerBenefit, 90);
    assert.equal(sugY1.estimatedCounterpartyBenefit, -90);

    // Explicitly propose & accept the suggested loan and settle Y1, Y2, Y3 -> actual interest matches [30, 60, 90]
    const d1 = sugY1.draft;
    let run1 = mustApply(y1, {
      type: 'propose_p2p_loan',
      proposerId: 'p2',
      counterpartyId: String(d1.counterpartyId),
      lenderId: 'p2',
      borrowerId: String(d1.borrowerId),
      principal: Number(d1.principal),
      annualInterestRatePct: Number(d1.annualInterestRatePct),
      maturityYear: Number(d1.maturityYear),
      pledgedCollateral: [
        { tileIndex: Number(d1.collateralTileIndex), shareAmount: Number(d1.collateralShares) },
      ],
    });
    run1 = mustApply(run1, {
      type: 'accept_p2p_loan',
      playerId: String(d1.borrowerId),
      offerId: run1.p2pLoanOffers.at(-1)!.id,
    });
    const cumInterest: number[] = [];
    for (let yr = 1; yr <= 3; yr += 1) {
      run1 = mustApply(run1, { type: 'settle_year' });
      cumInterest.push(run1.p2pLoans[0]!.interestPaidTotal);
      if (yr < 3) run1 = mustApply(run1, { type: 'advance_next_year' });
    }
    assert.deepEqual(cumInterest, [30, 60, 90]);
    assert.equal(run1.p2pLoans[0]!.status, 'repaid');

    // 2) Shorter term maturing in Year 12 from Year 11 (2 inclusive charges: Y11 & Y12) + odd ceiling rounding check
    let sLate = y1;
    while (sLate.year < 11) {
      sLate = resolveElectionIfPending(sLate, sLate.year === 10 ? 'p3' : 'p4');
      sLate = settleAndAdvance(sLate);
    }
    // Lower rate by -1pp or check actual rate in Y11
    const sugY11 = buildNegotiationSuggestion(
      buildPublicState(sLate),
      buildPlayerPrivateState(sLate, 'p2'),
    );
    assert.ok(sugY11 && sugY11.kind === 'p2p_loan');
    assert.equal(sugY11.termEndYear, 12);
    assert.equal(sugY11.scheduledInterestPayments, 2);
    const rateY11 = Number(sugY11.draft.annualInterestRatePct);
    const expectedAnnualY11 = Math.ceil((300 * rateY11) / 100);
    assert.equal(sugY11.annualInterestAmount, expectedAnnualY11);
    assert.equal(sugY11.estimatedViewerBenefit, expectedAnnualY11 * 2);
    assert.equal(sugY11.estimatedCounterpartyBenefit, -(expectedAnnualY11 * 2));

    // Verify actual Y11 + Y12 settlement charges match exact 2 * expectedAnnualY11
    const d11 = sugY11.draft;
    let run11 = mustApply(sLate, {
      type: 'propose_p2p_loan',
      proposerId: 'p2',
      counterpartyId: String(d11.counterpartyId),
      lenderId: 'p2',
      borrowerId: String(d11.borrowerId),
      principal: Number(d11.principal),
      annualInterestRatePct: rateY11,
      maturityYear: 12,
      pledgedCollateral: [
        { tileIndex: Number(d11.collateralTileIndex), shareAmount: Number(d11.collateralShares) },
      ],
    });
    run11 = mustApply(run11, {
      type: 'accept_p2p_loan',
      playerId: String(d11.borrowerId),
      offerId: run11.p2pLoanOffers.at(-1)!.id,
    });
    run11 = mustApply(run11, { type: 'settle_year' });
    const y11Paid = run11.p2pLoans[0]!.interestPaidTotal;
    assert.equal(y11Paid, expectedAnnualY11);
    run11 = mustApply(run11, { type: 'advance_next_year' });
    run11 = mustApply(run11, { type: 'settle_year' });
    assert.equal(run11.p2pLoans[0]!.interestPaidTotal, expectedAnnualY11 * 2);
    assert.equal(run11.p2pLoans[0]!.status, 'repaid');

    // 3) Same-year maturity (Y1 -> Y1) with odd-cent ceiling rate (principal 350 at 7% -> ceil(24.5) = $25 x 1)
    let oddLoan = mustApply(y1, {
      type: 'propose_p2p_loan',
      proposerId: 'p2',
      counterpartyId: 'p1',
      lenderId: 'p2',
      borrowerId: 'p1',
      principal: 350,
      annualInterestRatePct: 7,
      maturityYear: 1,
      pledgedCollateral: [{ tileIndex: 1, shareAmount: 2500 }],
    });
    oddLoan = mustApply(oddLoan, {
      type: 'accept_p2p_loan',
      playerId: 'p1',
      offerId: oddLoan.p2pLoanOffers.at(-1)!.id,
    });
    oddLoan = mustApply(oddLoan, { type: 'settle_year' });
    assert.equal(oddLoan.p2pLoans[0]!.interestPaidTotal, 25);
    assert.equal(oddLoan.p2pLoans[0]!.status, 'repaid');
  });

  it('W10-R2c: derives conditional construction suggestions via shared authorized engine issuance across Builder discount, partial/full funding, minority shares, pending bids, and AC16 wallet isolation', () => {
    const verifySuggestionMatchesSettlement = (
      state: GameState,
      builderId: PlayerId,
      label: string,
    ) => {
      const sug = buildNegotiationSuggestion(
        buildPublicState(state),
        buildPlayerPrivateState(state, builderId),
      );
      assert.ok(sug && sug.kind === 'conditional_construction', `${label}: expected conditional_construction`);
      const d = sug.draft;
      const funderId = String(d.funderPlayerId);
      const tileIndex = Number(d.tileIndex);
      const funderContribution = Number(d.funderContribution);
      const builderOutlay = sug.costToViewer;
      const action = String(d.action) as 'build' | 'upgrade';
      const buildingType = d.buildingType ? (String(d.buildingType) as 'R' | 'I' | 'C' | 'P') : undefined;

      const offered = mustApply(state, {
        type: 'propose_conditional_construction',
        proposerId: builderId,
        counterpartyId: funderId,
        builderPlayerId: builderId,
        funderPlayerId: funderId,
        tileIndex,
        action,
        ...(action === 'build' && buildingType ? { buildingType } : {}),
        funderContribution,
      });
      const signed = mustApply(offered, {
        type: 'accept_conditional_construction',
        playerId: funderId,
        offerId: offered.conditionalConstructionOffers.at(-1)!.id,
      });

      const baseSettled = mustApply(state, { type: 'settle_year' });
      const dealSettled = mustApply(signed, { type: 'settle_year' });

      const shareBookVfinal = (st: GameState, pid: PlayerId) => {
        const t = st.tiles[tileIndex]!;
        const sh = getPlayerShares(t, pid);
        if (t.totalShares <= 0 || sh <= 0) return 0;
        const tb = Math.floor((computeTileBookValue(t, st.config) * 60) / 100);
        return Math.floor((tb * sh) / t.totalShares);
      };
      const opDelta = (pid: PlayerId) =>
        (dealSettled.lastMarketReport!.playerCashDeltas[pid] ?? 0) -
        (baseSettled.lastMarketReport!.playerCashDeltas[pid] ?? 0);
      const expectedBuilderNet =
        opDelta(builderId) +
        (shareBookVfinal(dealSettled, builderId) - shareBookVfinal(baseSettled, builderId)) -
        builderOutlay;
      const expectedFunderNet =
        opDelta(funderId) +
        (shareBookVfinal(dealSettled, funderId) - shareBookVfinal(baseSettled, funderId)) -
        funderContribution;

      assert.equal(
        sug.estimatedViewerBenefit,
        expectedBuilderNet,
        `${label}: builder estimate mismatch`,
      );
      assert.equal(
        sug.estimatedCounterpartyBenefit,
        expectedFunderNet,
        `${label}: funder estimate mismatch`,
      );
      return { sug, dealSettled };
    };

    // Case A: Builder (-20% discount) + partial funding ($70 / $50 on R1->R2 $150 list / $120 eff) + pending sealed bid baseline
    let sBuilder = createDraftedYear1('w10-r3-r2c-builder', { p1: 1, p2: 2, p3: 9, p4: 10 }, {
      p1: 'builder',
      p2: 'banker',
      p3: 'infrastructure_king',
      p4: 'politician',
    });
    sBuilder = mustApply(sBuilder, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 1,
      action: 'build',
      buildingType: 'R',
    });
    sBuilder = mustApply(sBuilder, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: 2,
      action: 'build',
      buildingType: 'C',
    });
    sBuilder = settleAndAdvance(sBuilder);
    // Spend down p1's cash via max legal debt + sealed bid so freeCash = $80 and borrowRoom = 0
    const maxD = Math.min(2000, Math.floor((computeTileBookValue(sBuilder.tiles[1]!, sBuilder.config) * 70) / 100));
    if (maxD > 0) {
      sBuilder = mustApply(sBuilder, { type: 'bank_borrow', playerId: 'p1', amount: maxD });
    }
    const bidAmt = getFreeCash(sBuilder.players.p1!) - 80;
    sBuilder = mustApply(sBuilder, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: 7,
      primaryBid: bidAmt,
    });
    assert.equal(getFreeCash(sBuilder.players.p1!), 80);
    const resA = verifySuggestionMatchesSettlement(sBuilder, 'p1', 'Builder partial + pending bid');
    assert.equal(resA.sug.costToViewer, 70);
    assert.equal(resA.sug.principalOrAnnualTransfer, 50);

    // AC16 Hidden counterparty wallet invariance: changing p2's unseen cash does not change p1's suggestion at all
    const richRivalState: GameState = {
      ...sBuilder,
      players: {
        ...sBuilder.players,
        p2: { ...sBuilder.players.p2!, cash: 50_000 },
      },
    };
    const sugRich = buildNegotiationSuggestion(
      buildPublicState(richRivalState),
      buildPlayerPrivateState(richRivalState, 'p1'),
    );
    assert.deepEqual(sugRich, resA.sug);

    // Case B: Full funding (builder freeCash = 0 -> $0 builder / $120 funder)
    const sFull = mustApply(
      { ...sBuilder, sealedBids: [], escrowHolds: [], players: { ...sBuilder.players, p1: { ...sBuilder.players.p1!, lockedCash: 0, apRemaining: 3 } } },
      {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 7,
        primaryBid: getFreeCash({ ...sBuilder.players.p1!, lockedCash: 0 }),
      },
    );
    assert.equal(getFreeCash(sFull.players.p1!), 0);
    const resB = verifySuggestionMatchesSettlement(sFull, 'p1', 'Builder full funding');
    assert.equal(resB.sug.costToViewer, 0);
    assert.equal(resB.sug.principalOrAnnualTransfer, 120);

    // Case C: Non-Builder with existing minority shareholder (p3 holds 3,000/14,667 shares on #1)
    let sMinority = createDraftedYear1('w10-r3-r2c-minority', { p1: 1, p2: 2, p3: 9, p4: 10 }, {
      p1: 'media_mogul',
      p2: 'banker',
      p3: 'politician',
      p4: 'builder',
    });
    sMinority = mustApply(sMinority, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 1,
      action: 'build',
      buildingType: 'R',
    });
    sMinority = mustApply(sMinority, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: 2,
      action: 'build',
      buildingType: 'C',
    });
    sMinority = settleAndAdvance(sMinority);
    // Transfer 3,000 shares of #1 to p3 via legal direct trade
    sMinority = mustApply(sMinority, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p3',
      sellerId: 'p1',
      buyerId: 'p3',
      tileIndex: 1,
      shareAmount: 3000,
      cashPrice: 100,
    });
    sMinority = mustApply(sMinority, {
      type: 'accept_direct_trade',
      playerId: 'p3',
      offerId: sMinority.directTradeOffers.at(-1)!.id,
    });
    // Exhaust borrow room and bid down to $90 free (below $150 non-Builder R1->R2 upgrade)
    const maxDM = Math.floor(
      (computeTileBookValue(sMinority.tiles[1]!, sMinority.config) *
        getPlayerShares(sMinority.tiles[1]!, 'p1') *
        70) /
        (sMinority.tiles[1]!.totalShares * 100),
    );
    if (maxDM > 0) {
      sMinority = mustApply(sMinority, { type: 'bank_borrow', playerId: 'p1', amount: maxDM });
    }
    const minBidAmt = getFreeCash(sMinority.players.p1!) - 90;
    sMinority = mustApply(sMinority, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: 7,
      primaryBid: minBidAmt,
    });
    verifySuggestionMatchesSettlement(sMinority, 'p1', 'Non-Builder with minority holder');
  });

  it('W10-R2d: strictly separates remaining legal non-defensive alternatives from already-planned actions across bids, passes, and 0-AP blocked decisions', () => {
    const config = buildWave10Config({ modules: { municipalTendersEnabled: true } });

    // 1) Offline dispatch audit across multi-size active games covering BOTH submitted bids and passes
    let auditedBids = 0;
    let auditedPasses = 0;
    for (const [n, idx] of [[4, 0], [4, 1], [5, 0], [6, 0]] as const) {
      const seed = `w10-r3-r2d-audit-${n}-${idx}`;
      const seats = Array.from({ length: n }, (_, j) => ({
        playerId: `p${j + 1}`,
        name: `Bot ${j + 1}`,
        strategy: ALL_BOT_STRATEGIES[(idx + j) % 6]!,
      }));
      const sim = runSimulatedGame({ seed, config, seats, verifyInvariants: true, verifyReplay: false });
      assert.equal(sim.finalState.phase, 'game_over');
      const { snapshots } = replayFromBundle(createReplayBundle(sim.finalState), undefined, false);

      for (const [k, entry] of sim.finalState.commandLog.entries()) {
        if (entry.command.type !== 'submit_municipal_tender') continue;
        const pre = snapshots[k]!;
        const pid = entry.command.playerId;
        const dec = sim.telemetry.tenderDecisions.find(
          (d) => d.year === pre.year && d.playerId === pid,
        );
        assert.ok(dec && dec.reason === 'submitted_bid');

        // Exhaustively verify remaining legal build/upgrade, land bid, and offensive covert via real applyCommand
        let realBuild = false;
        for (const t of pre.tiles) {
          if (t.kind !== 'buildable' || t.actingCEO !== pid) continue;
          const cands: GameCommand[] = t.building
            ? [{ type: 'submit_construction', playerId: pid, tileIndex: t.index, action: 'upgrade' }]
            : (['R', 'C', 'I', 'P'] as const).map((bt) => ({
                type: 'submit_construction',
                playerId: pid,
                tileIndex: t.index,
                action: 'build',
                buildingType: bt,
              }));
          if (cands.some((c) => applyCommand(pre, c).ok)) {
            realBuild = true;
            break;
          }
        }
        let realBid = false;
        for (const t of pre.tiles) {
          if (t.kind === 'corner' || t.ownerCEO !== null || t.bankShares !== 0) continue;
          if (
            applyCommand(pre, {
              type: 'submit_sealed_bid',
              playerId: pid,
              primaryTile: t.index,
              primaryBid: getMinimumSealedBid(t.basePrice, config),
            }).ok
          ) {
            realBid = true;
            break;
          }
        }
        let realOffCov = false;
        for (const rival of pre.playerOrder) {
          if (
            rival !== pid &&
            applyCommand(pre, {
              type: 'submit_covert_action',
              playerId: pid,
              action: { kind: 'antitrust', defendantId: rival },
            }).ok
          ) {
            realOffCov = true;
            break;
          }
        }
        if (
          !realOffCov &&
          (applyCommand(pre, { type: 'submit_covert_action', playerId: pid, action: { kind: 'audit' } }).ok ||
            applyCommand(pre, { type: 'submit_covert_action', playerId: pid, action: { kind: 'no_confidence' } }).ok)
        ) {
          realOffCov = true;
        }
        if (!realOffCov) {
          for (const t of pre.tiles) {
            if (t.kind !== 'buildable' || !t.building || t.building.type === 'P' || !t.ownerCEO || t.ownerCEO === pid) {
              continue;
            }
            if (
              applyCommand(pre, {
                type: 'submit_covert_action',
                playerId: pid,
                action: { kind: 'strike', tileIndex: t.index },
              }).ok
            ) {
              realOffCov = true;
              break;
            }
          }
        }

        assert.equal(dec.hasLegalBuildOrUpgradeAlt, realBuild, `${seed} Y${pre.year} ${pid} build mismatch`);
        assert.equal(dec.hasLegalLandBidAlt, realBid, `${seed} Y${pre.year} ${pid} land bid mismatch`);
        assert.equal(dec.hasLegalOffensiveCovertAlt, realOffCov, `${seed} Y${pre.year} ${pid} covert mismatch`);
        assert.equal(
          dec.hasAnyLegalNonDefensiveAlt,
          realBuild || realBid || realOffCov,
        );
        auditedBids += 1;
      }

      for (const dec of sim.telemetry.tenderDecisions) {
        if (dec.reason.startsWith('voluntary_pass_')) {
          auditedPasses += 1;
          assert.ok(dec.apRemainingAtDecision >= 1);
        }
        if (dec.apRemainingAtDecision === 0) {
          assert.equal(dec.hasLegalBuildOrUpgradeAlt, false);
          assert.equal(dec.hasLegalLandBidAlt, false);
          assert.equal(dec.hasLegalOffensiveCovertAlt, false);
          assert.equal(dec.hasAnyLegalNonDefensiveAlt, false);
        }
      }
    }
    assert.ok(auditedBids > 20, `Expected >20 audited tender bids, got ${auditedBids}`);
    assert.ok(auditedPasses > 0, 'Expected at least one audited voluntary pass');

    // 2) Direct zero-AP blocked decision test: eligible player with 0 AP remaining at tender evaluation
    //    must report blocked_no_ap_spent_elsewhere AND false for ALL remaining legal alternative flags!
    let sZero = createDraftedYear1('w10-r3-r2d-zeroap', { p1: 1, p2: 2, p3: 3, p4: 5 }, undefined, config);
    sZero = mustApply(sZero, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' });
    sZero = mustApply(sZero, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 6, primaryBid: 250 });
    sZero = settleAndAdvance(sZero);
    sZero = mustApply(sZero, { type: 'submit_construction', playerId: 'p1', tileIndex: 6, action: 'build', buildingType: 'R' });
    sZero = mustApply(sZero, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 7, primaryBid: 250 });
    sZero = settleAndAdvance(sZero);
    sZero = mustApply(sZero, { type: 'submit_construction', playerId: 'p1', tileIndex: 7, action: 'build', buildingType: 'R' });
    sZero = settleAndAdvance(sZero);
    while (sZero.year < 10) {
      if (sZero.electionPending && !sZero.electionResolved) {
        for (const pid of sZero.playerOrder) {
          sZero = mustApply(sZero, {
            type: 'submit_election_bid',
            playerId: pid,
            candidateId: sZero.year === 4 ? 'p2' : 'p3',
            campaignSpend: pid === 'p2' || pid === 'p3' ? 600 : 0,
          });
        }
        sZero = mustApply(sZero, { type: 'resolve_election' });
      }
      sZero = settleAndAdvance(sZero);
    }
    sZero = resolveElectionIfPending(sZero, 'p4');
    assert.equal(sZero.municipalTenders?.status, 'active');

    // Spend all 3 AP on upgrades (#1, #6, #7) BEFORE calling the bot policy so p1 enters with 0 AP
    for (const idx of [1, 6, 7]) {
      sZero = mustApply(sZero, { type: 'submit_construction', playerId: 'p1', tileIndex: idx, action: 'upgrade' });
    }
    assert.equal(sZero.players.p1!.apRemaining, 0);
    const botOut = getBotPolicy('adaptive').chooseNegotiationActions({
      strategy: 'adaptive',
      publicState: buildPublicState(sZero),
      privateState: buildPlayerPrivateState(sZero, 'p1'),
      rng: createRngState('zero-ap-check'),
    });
    assert.ok(botOut.tenderDecision);
    assert.equal(botOut.tenderDecision.apRemainingAtDecision, 0);
    assert.equal(botOut.tenderDecision.reason, 'blocked_no_ap_spent_elsewhere');
    assert.equal(botOut.tenderDecision.hasLegalBuildOrUpgradeAlt, false);
    assert.equal(botOut.tenderDecision.hasLegalLandBidAlt, false);
    assert.equal(botOut.tenderDecision.hasLegalOffensiveCovertAlt, false);
    assert.equal(botOut.tenderDecision.hasAnyLegalNonDefensiveAlt, false);
  });
});
