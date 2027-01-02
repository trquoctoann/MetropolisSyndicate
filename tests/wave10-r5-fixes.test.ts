// Permanent Node regression suite for Wave 10 Revision 5 (W10-R4a direct-trade cash-flow
// attribution across CEO control changes, cancelled vs surviving pending orders, and AC16 isolation).
// Self-contained legal engine commands from Year 0; zero imports from `reviews/`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  buildPlayerPrivateState,
  buildWave08Config,
  buildWave10Config,
  createGame,
  createReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getEffectiveConstructionCost,
  replayFromBundle,
  resolveConstruction,
  resolveSealedAuction,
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
 * Pure legal 4-year fixture where p1 holds #9 C2 (upgradeable to C3!) + #14 C3 + bank debt
 * totaling $2,010 insurance exposure (capacity 2) and 2 active policies ($80 cancel refund each).
 */
function buildUpgradeableTwoPolicyFixture(seed: string): { state: GameState; upgradeCost: number } {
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
  // Y1: build C1 on #9, win #14
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 14, primaryBid: 320 });
  s = settleAndAdvance(s);
  // Y2: upgrade #9 -> C2, build C1 on #14
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);
  // Y3: upgrade #14 -> C2 (keep #9 at C2 so p1 can queue C2->C3 upgrade in Y4!)
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p4');
  // In Y4, #9 is C2 (Book $750) and #14 is C2 (Book $750) -> C/I Book = $1,500.
  // Borrow $510 => total exposure = $2,010 (exact boundary for capacity 2!), buy 2 policies ($80 refund each).
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 510 });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  const eff = getEffectiveConstructionCost(s, s.tiles[9]!, 'upgrade', undefined, 'p1', s.config);
  assert.equal(eff.ok, true);
  if (!eff.ok) throw new Error('expected upgrade cost');
  return { state: s, upgradeCost: eff.cost };
}

function advanceToBoardCash(state: GameState, playerId: PlayerId): number {
  const auc = resolveSealedAuction(state, undefined, { skipMunicipalTenders: true });
  assert.equal(auc.ok, true);
  const con = resolveConstruction(auc.state, state.config);
  assert.equal(con.ok, true);
  return con.state.players[playerId]!.cash;
}

describe('Wave 10 R5 — W10-R4a Trade Cash-Flow Attribution & Control-Change Cancellations', () => {
  it('W10-R5-1: Exact control tie vs +1 share flip across Y1 (no insurance) and Y4 (insurance, before & after repay 75), outgoing & incoming, reconciled to actual ledger', () => {
    // --- Part A: Year 1 (no insurance), #1 vacant -> queued C1 build ---
    const y1Base = createDraftedYear1(
      'w10-r5-y1-boundary',
      { p1: 1, p2: 2, p3: 9, p4: 10 },
      { p1: 'builder', p2: 'banker', p3: 'infrastructure_king', p4: 'politician' },
    );
    const y1CostRes = getEffectiveConstructionCost(y1Base, y1Base.tiles[1]!, 'build', 'C', 'p1', y1Base.config);
    assert.equal(y1CostRes.ok, true);
    if (!y1CostRes.ok) throw new Error('expected cost');
    const y1BuildCost = y1CostRes.cost;
    const y1WithBuild = mustApply(y1Base, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
    });
    const y1Half: number = Math.floor(y1WithBuild.tiles[1]!.shares.p1! / 2);
    assert.equal(y1Half, 5000);

    for (const incoming of [false, true]) {
      for (const shareAmount of [y1Half, y1Half + 1] as readonly number[]) {
        const displaced: boolean = shareAmount > y1Half;
        const cashPrice = 200;
        const propCmd: GameCommand = {
          type: 'propose_direct_trade',
          proposerId: incoming ? 'p2' : 'p1',
          counterpartyId: incoming ? 'p1' : 'p2',
          sellerId: 'p1',
          buyerId: 'p2',
          tileIndex: 1,
          shareAmount,
          cashPrice,
        };
        const offered = mustApply(y1WithBuild, propCmd);
        const offerId = offered.directTradeOffers.at(-1)!.id;
        const accCmd: GameCommand = {
          type: 'accept_direct_trade',
          playerId: incoming ? 'p1' : 'p2',
          offerId,
        };
        const signed = mustApply(offered, accCmd);
        const settled = mustApply(signed, { type: 'settle_year' });
        const ledgerSlice = settled.ledger.slice(y1WithBuild.ledger.length).filter((e) => e.playerId === 'p1');
        const deltas = (kind: string) => ledgerSlice.filter((e) => e.kind === kind).map((e) => e.cashDelta);

        assert.equal(signed.tiles[1]!.ownerCEO, displaced ? 'p2' : 'p1');
        assert.equal(signed.constructionOrders.at(-1)!.status, displaced ? 'cancelled_ceo_change' : 'pending');
        assert.equal(signed.players.p1!.apRemaining, displaced ? 3 : 2);
        assert.equal(signed.players.p1!.lockedCash, displaced ? 0 : y1BuildCost);
        assert.deepEqual(deltas('direct_trade_receipt'), [cashPrice]);
        assert.deepEqual(deltas('construction_order_cancelled'), displaced ? [0] : []);
        assert.deepEqual(deltas('construction_contribution'), displaced ? [] : [-y1BuildCost]);

        const previewState = incoming ? offered : y1WithBuild;
        const previewCmds: GameCommand | readonly GameCommand[] = incoming ? accCmd : [propCmd, accCmd];
        const store = new WebSessionStore({ nowFn: () => 5000 });
        const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(previewState)));
        const prev = store.previewForViewer(gameId, 'p1', previewCmds);
        assert.equal(prev.ok, true);
        if (!prev.ok) throw new Error('expected ok');
        const cf = prev.cashFlowBreakdown!;
        const actualBoardCash = advanceToBoardCash(signed, 'p1');

        assert.equal(prev.projectedCashAfterOneTimeCost, actualBoardCash);
        assert.equal(prev.projectedApRemaining, displaced ? 3 : 2);
        assert.equal(cf.directTradeCashDelta, cashPrice);
        assert.equal(cf.actionDirectCashDelta, cashPrice);
        assert.equal(cf.totalInsuranceRefund, 0);
        assert.equal(cf.survivingPendingOrdersCashDelta, displaced ? 0 : -y1BuildCost);
        assert.equal(cf.otherPendingCashDelta, displaced ? 0 : -y1BuildCost);
        assert.equal(cf.cancelledOrdersCount, displaced ? 1 : 0);
        assert.deepEqual(cf.cancelledOrdersTiles, displaced ? [1] : []);
        assert.equal(cf.cancelledOrdersAvoidedCost, displaced ? y1BuildCost : 0);
        assert.equal(cf.cancelledOrdersReleasedEscrow, displaced ? y1BuildCost : 0);
        assert.equal(cf.cancelledOrdersApRefunded, displaced ? 1 : 0);
        assert.equal(
          cf.totalCashDeltaFromWallet,
          cf.actionDirectCashDelta + cf.totalInsuranceRefund + cf.otherPendingCashDelta,
        );
      }
    }

    // --- Part B: Year 4 (2 insurance policies, $80 refund), #9 C2->C3 upgrade queued ---
    const { state: y4Base, upgradeCost } = buildUpgradeableTwoPolicyFixture('w10-r5-y4-boundary');
    const y4Half = Math.floor(y4Base.tiles[9]!.shares.p1! / 2);
    assert.ok(y4Half > 0);

    for (const repayment of [0, 75]) {
      let s0 = y4Base;
      if (repayment > 0) {
        s0 = mustApply(s0, { type: 'bank_repay', playerId: 'p1', amount: repayment });
      }
      const sWithUpgrade = mustApply(s0, {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex: 9,
        action: 'upgrade',
      });

      for (const incoming of [false, true]) {
        for (const shareAmount of [y4Half, y4Half + 1] as readonly number[]) {
          const displaced: boolean = shareAmount > y4Half;
          const cashPrice = 5;
          const propCmd: GameCommand = {
            type: 'propose_direct_trade',
            proposerId: incoming ? 'p2' : 'p1',
            counterpartyId: incoming ? 'p1' : 'p2',
            sellerId: 'p1',
            buyerId: 'p2',
            tileIndex: 9,
            shareAmount,
            cashPrice,
          };
          const offered = mustApply(sWithUpgrade, propCmd);
          const offerId = offered.directTradeOffers.at(-1)!.id;
          const accCmd: GameCommand = {
            type: 'accept_direct_trade',
            playerId: incoming ? 'p1' : 'p2',
            offerId,
          };
          const signed = mustApply(offered, accCmd);
          const settled = mustApply(signed, { type: 'settle_year' });
          const ledgerSlice = settled.ledger.slice(sWithUpgrade.ledger.length).filter((e) => e.playerId === 'p1');
          const deltas = (kind: string) => ledgerSlice.filter((e) => e.kind === kind).map((e) => e.cashDelta);

          assert.equal(signed.tiles[9]!.ownerCEO, displaced ? 'p2' : 'p1');
          assert.deepEqual(deltas('direct_trade_receipt'), [cashPrice]);
          assert.deepEqual(deltas('insurance_cancelled_refund'), [80]);
          assert.deepEqual(deltas('construction_contribution'), displaced ? [] : [-upgradeCost]);

          const previewState = incoming ? offered : sWithUpgrade;
          const previewCmds: GameCommand | readonly GameCommand[] = incoming ? accCmd : [propCmd, accCmd];
          const store = new WebSessionStore({ nowFn: () => 5000 });
          const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(previewState)));
          const prev = store.previewForViewer(gameId, 'p1', previewCmds);
          assert.equal(prev.ok, true);
          if (!prev.ok) throw new Error('expected ok');
          const cf = prev.cashFlowBreakdown!;
          const actualBoardCash = advanceToBoardCash(signed, 'p1');

          assert.equal(prev.projectedCashAfterOneTimeCost, actualBoardCash);
          assert.equal(cf.directTradeCashDelta, cashPrice);
          assert.equal(cf.actionDirectCashDelta, cashPrice);
          assert.equal(cf.totalInsuranceRefund, 80);
          assert.equal(cf.baselineInsuranceRefund, repayment > 0 ? 80 : 0);
          assert.equal(cf.actionAddedInsuranceRefund, repayment > 0 ? 0 : 80);
          assert.equal(cf.survivingPendingOrdersCashDelta, displaced ? 0 : -upgradeCost);
          assert.equal(cf.cancelledOrdersCount, displaced ? 1 : 0);
          assert.deepEqual(cf.cancelledOrdersTiles, displaced ? [9] : []);
          assert.equal(cf.cancelledOrdersAvoidedCost, displaced ? upgradeCost : 0);
          assert.equal(cf.cancelledOrdersReleasedEscrow, displaced ? upgradeCost : 0);
          assert.equal(cf.cancelledOrdersApRefunded, displaced ? 1 : 0);
          assert.equal(
            cf.totalCashDeltaFromWallet,
            cf.actionDirectCashDelta + cf.totalInsuranceRefund + cf.otherPendingCashDelta,
          );
          assert.equal(
            cf.actionCashDelta,
            cf.actionDirectCashDelta + cf.actionAddedInsuranceRefund + (displaced ? upgradeCost : 0),
          );
        }
      }
    }
  });

  it('W10-R5-2: Unaffected surviving sealed bid stays in survivingPendingOrdersCashDelta while displaced upgrade is isolated as cancelled; contract-locked build survives control change', () => {
    const { state: y4Base, upgradeCost } = buildUpgradeableTwoPolicyFixture('w10-r5-mixed-orders');
    const bidTile = y4Base.tiles.find((t) => t.kind === 'buildable' && t.ownerCEO === null)!;
    const minBid = Math.floor((bidTile.basePrice * 80) / 100);
    const y4Half = Math.floor(y4Base.tiles[9]!.shares.p1! / 2);

    // Queue BOTH an upgrade on #9 AND an unaffected sealed bid on bidTile.
    let s = mustApply(y4Base, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'upgrade',
    });
    s = mustApply(s, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: bidTile.index,
      primaryBid: minBid,
    });

    const cashPrice = 5;
    const propCmd: GameCommand = {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: y4Half + 1,
      cashPrice,
    };
    const offered = mustApply(s, propCmd);
    const offerId = offered.directTradeOffers.at(-1)!.id;
    const accCmd: GameCommand = { type: 'accept_direct_trade', playerId: 'p2', offerId };
    const signed = mustApply(offered, accCmd);
    const actualBoardCash = advanceToBoardCash(signed, 'p1');

    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    const prev = store.previewForViewer(gameId, 'p1', [propCmd, accCmd]);
    assert.equal(prev.ok, true);
    if (!prev.ok) throw new Error('expected ok');
    const cf = prev.cashFlowBreakdown!;

    assert.equal(prev.projectedCashAfterOneTimeCost, actualBoardCash);
    assert.equal(cf.directTradeCashDelta, cashPrice);
    assert.equal(cf.actionDirectCashDelta, cashPrice);
    assert.equal(cf.totalInsuranceRefund, 80);
    // Surviving sealed bid MUST remain exact -minBid, while displaced upgrade is isolated in cancelledOrders*!
    assert.equal(cf.survivingPendingOrdersCashDelta, -minBid);
    assert.equal(cf.otherPendingCashDelta, -minBid);
    assert.equal(cf.cancelledOrdersCount, 1);
    assert.deepEqual(cf.cancelledOrdersTiles, [9]);
    assert.equal(cf.cancelledOrdersAvoidedCost, upgradeCost);
    assert.equal(cf.cancelledOrdersReleasedEscrow, upgradeCost);
    assert.equal(cf.cancelledOrdersApRefunded, 1);
    assert.equal(cf.totalCashDeltaFromWallet, cashPrice + 80 - minBid);

    // Contract-locked construction control: signed conditional construction MUST survive ownerCEO change!
    const condOffer = mustApply(y4Base, {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p3',
      builderPlayerId: 'p1',
      funderPlayerId: 'p3',
      tileIndex: 9,
      action: 'upgrade',
      funderContribution: 50,
    });
    const condSigned = mustApply(condOffer, {
      type: 'accept_conditional_construction',
      playerId: 'p3',
      offerId: condOffer.conditionalConstructionOffers.at(-1)!.id,
    });
    const builderPart = upgradeCost - 50;
    const { gameId: lockedGameId } = store.importReplay(
      serializeReplayBundle(createReplayBundle(condSigned)),
    );
    const lockedProp: GameCommand = {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: y4Half + 1,
      cashPrice: 5,
    };
    const lockedOff = mustApply(condSigned, lockedProp);
    const lockedAcc: GameCommand = {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: lockedOff.directTradeOffers.at(-1)!.id,
    };
    const lockedPrev = store.previewForViewer(lockedGameId, 'p1', [lockedProp, lockedAcc]);
    assert.equal(lockedPrev.ok, true);
    if (!lockedPrev.ok) throw new Error('expected ok');
    const lcf = lockedPrev.cashFlowBreakdown!;
    assert.equal(lcf.cancelledOrdersCount, 0);
    assert.equal(lcf.cancelledOrdersAvoidedCost, 0);
    assert.equal(lcf.directTradeCashDelta, 5);
    assert.equal(lcf.actionDirectCashDelta, 5);
    assert.equal(lcf.survivingPendingOrdersCashDelta, -builderPart);
  });

  it('W10-R5-3: $0 control-flip sale and displaced security covert order keep sale proceeds exact and aggregate cancelled escrow/AP cleanly', () => {
    const { state: y4Base, upgradeCost } = buildUpgradeableTwoPolicyFixture('w10-r5-zero-and-sec');
    const y4Half = Math.floor(y4Base.tiles[9]!.shares.p1! / 2);

    let s = mustApply(y4Base, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'upgrade',
    });
    s = mustApply(s, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'security', tileIndex: 9 },
    });
    const secFee = s.covertOrders.at(-1)!.feePaid;
    assert.ok(secFee > 0);

    const zeroProp: GameCommand = {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: y4Half + 1,
      cashPrice: 0,
    };
    const offered = mustApply(s, zeroProp);
    const accCmd: GameCommand = {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: offered.directTradeOffers.at(-1)!.id,
    };
    const signed = mustApply(offered, accCmd);
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    const prev = store.previewForViewer(gameId, 'p1', [zeroProp, accCmd]);
    assert.equal(prev.ok, true);
    if (!prev.ok) throw new Error('expected ok');
    const cf = prev.cashFlowBreakdown!;

    assert.equal(prev.projectedCashAfterOneTimeCost, advanceToBoardCash(signed, 'p1'));
    assert.equal(cf.directTradeCashDelta, 0);
    assert.equal(cf.actionDirectCashDelta, 0);
    assert.equal(cf.totalInsuranceRefund, 80);
    assert.equal(cf.survivingPendingOrdersCashDelta, 0);
    assert.equal(cf.totalCashDeltaFromWallet, 80);
    assert.equal(cf.cancelledOrdersCount, 2);
    assert.deepEqual(cf.cancelledOrdersTiles, [9]);
    assert.equal(cf.cancelledOrdersReleasedEscrow, upgradeCost + secFee);
    assert.equal(cf.cancelledOrdersAvoidedCost, upgradeCost + secFee);
    assert.equal(cf.cancelledOrdersApRefunded, 2);
  });

  it('W10-R5-4: Strict AC16 viewer isolation — buyer previewing control-flipping trade never sees seller cancelled orders, escrow, AP, or insurance risk', () => {
    const { state: y4Base } = buildUpgradeableTwoPolicyFixture('w10-r5-privacy');
    const y4Half = Math.floor(y4Base.tiles[9]!.shares.p1! / 2);
    const p1PolIds = y4Base.insurancePolicies.filter((p) => p.playerId === 'p1').map((p) => p.id);

    let s = mustApply(y4Base, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'upgrade',
    });
    const orderId = s.constructionOrders.at(-1)!.id;
    s = mustApply(s, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 9,
      shareAmount: y4Half + 1,
      cashPrice: 5,
    });
    const offerId = s.directTradeOffers.at(-1)!.id;
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    const safeStringify = (obj: unknown) =>
      JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

    const buyerPayload = store.getViewerPayload(gameId, 'p2');
    const buyerJson = safeStringify(buyerPayload);
    assert.equal(buyerJson.includes(orderId), false, 'Buyer payload must never leak seller pending build orderId');
    for (const polId of p1PolIds) {
      assert.equal(buyerJson.includes(polId), false, `Buyer payload must never leak seller policy ${polId}`);
    }

    const buyerPrev = store.previewForViewer(gameId, 'p2', {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId,
    });
    assert.equal(buyerPrev.ok, true);
    if (!buyerPrev.ok) throw new Error('expected ok');
    assert.equal(buyerPrev.insuranceRisk, undefined);
    assert.equal(buyerPrev.cashFlowBreakdown?.directTradeCashDelta, -5);
    assert.equal(buyerPrev.cashFlowBreakdown?.actionDirectCashDelta, -5);
    assert.equal(buyerPrev.cashFlowBreakdown?.cancelledOrdersCount, 0);
    assert.equal(buyerPrev.cashFlowBreakdown?.cancelledOrdersAvoidedCost, 0);
    assert.equal(buyerPrev.cashFlowBreakdown?.cancelledOrdersReleasedEscrow, 0);
    assert.equal(buyerPrev.cashFlowBreakdown?.cancelledOrdersApRefunded, 0);
    const buyerPrevJson = safeStringify(buyerPrev);
    assert.equal(buyerPrevJson.includes(orderId), false);
    for (const polId of p1PolIds) {
      assert.equal(buyerPrevJson.includes(polId), false);
    }
  });

  it('W10-R5-5: Preserves production defaults (tenders OFF, Hub 8%, Industry 150/250/400) and 12-year replay parity', () => {
    const prodCfg = buildWave08Config();
    assert.equal(prodCfg.modules.municipalTendersEnabled ?? false, false);
    assert.equal(prodCfg.market.infrastructureKingHubBaseFeeNumerator, 8);
    assert.deepEqual(prodCfg.buildings.I.listPrices, [150, 250, 400]);

    for (const tendersOn of [false, true]) {
      const cfg = tendersOn ? buildWave10Config() : buildWave08Config();
      const sim = runSimulatedGame({
        seed: `w10-r5-replay-${tendersOn ? 'on' : 'off'}`,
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
      const replayed = replayFromBundle(createReplayBundle(sim.finalState));
      assert.deepEqual(replayed.finalState.finalScoring, sim.finalState.finalScoring);
      assert.equal(replayed.finalState.ledger.length, sim.finalState.ledger.length);
    }
  });
});
