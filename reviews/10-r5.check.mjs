// Reconcile forecasts across a control change that cancels two orders and keeps a third.
import test from 'node:test';
import assert from 'node:assert/strict';
import { e, act, settle } from './10-r1-arena.mjs';
import { sale } from './10-r4-sale.mjs';
import { WebSessionStore } from '../node/web-session.ts';

const s7 = sale(7, 10141, {order: false}).previewState;
const u3 = {type: 'submit_construction', playerId: 'p1', tileIndex: 3, action: 'upgrade'};
const u6 = {...u3, tileIndex: 6};
const sec = {type: 'submit_covert_action', playerId: 'p1', action: {kind: 'security', tileIndex: 3}};
const repay = {type: 'bank_repay', playerId: 'p1', amount: 11};

function preview(s, id, commands) {
  const store = new WebSessionStore({nowFn: () => 5000});
  const {gameId} = store.importReplay(e.serializeReplayBundle(e.createReplayBundle(s)));
  const result = store.previewForViewer(gameId, id, commands);
  assert.ok(result.ok, JSON.stringify(result.error));
  return result;
}

function saleData(s, tileIndex, shareAmount, cashPrice, incoming) {
  const proposal = {
    type: 'propose_direct_trade', sellerId: 'p1', buyerId: 'p2',
    proposerId: incoming ? 'p2' : 'p1', counterpartyId: incoming ? 'p1' : 'p2',
    tileIndex, shareAmount, cashPrice
  };
  const offered = act(s, proposal);
  const accept = {
    type: 'accept_direct_trade', playerId: proposal.counterpartyId,
    offerId: offered.directTradeOffers.at(-1).id
  };
  const signed = act(offered, accept);
  const p = preview(incoming ? offered : s, 'p1', incoming ? accept : [proposal, accept]);
  return {p, signed, accept, offered};
}

// Move the repayment across all three orders and check both directions of the offer.
for (const incoming of [false, true]) {
  for (const first of [true, false]) {
    const direction = incoming ? 'incoming' : 'outgoing';
    test('W10-R4a · Y7 ' + direction + ' · three orders, repayment ' + (first ? 'first' : 'last'), () => {
      const s = (first ? [repay, u3, u6, sec] : [u6, sec, u3, repay]).reduce(act, s7);
      assert.equal(s.players.p1.cash, 601);
      assert.equal(s.players.p1.lockedCash, 550);
      for (const amount of [10140, 10141]) {
        const {p, signed} = saleData(s, 3, amount, 7, incoming);
        const flip = amount === 10141;
        const cf = p.cashFlowBreakdown;
        const log = settle(signed).ledger.slice(s.ledger.length).filter(l => l.playerId === 'p1');
        const sum = (kind, field = 'cashDelta') => log
          .filter(l => l.kind === kind)
          .reduce((v,l) => v + l[field], 0);
        const trade = sum('direct_trade_receipt');
        const refund = sum('insurance_cancelled_refund');
        const build = sum('construction_contribution');
        const security = sum('security_activated');
        assert.equal(trade, 7);
        assert.equal(signed.players.p1.cash - s.players.p1.cash, trade);
        assert.equal(signed.players.p2.cash - s.players.p2.cash, -trade);
        assert.equal(signed.tiles[3].ownerCEO, flip ? 'p2' : 'p1');
        assert.equal(signed.players.p1.lockedCash, flip ? 160 : 550);
        assert.equal(refund, 128);
        assert.equal(build, flip ? -160 : -400);
        assert.equal(security, flip ? 0 : -150);
        assert.equal(cf.directTradeCashDelta, trade);
        assert.equal(cf.actionDirectCashDelta, trade);
        assert.equal(cf.totalInsuranceRefund, refund);
        assert.equal(cf.baselineInsuranceRefund, refund);
        assert.equal(cf.actionAddedInsuranceRefund, 0);
        assert.equal(cf.survivingPendingOrdersCashDelta, build + security);
        assert.equal(cf.otherPendingCashDelta, build + security);
        assert.equal(cf.cancelledOrdersCount, flip ? 2 : 0);
        assert.deepEqual(cf.cancelledOrdersTiles, flip ? [3] : []);
        assert.equal(cf.cancelledOrdersAvoidedCost, flip ? 390 : 0);
        assert.equal(cf.cancelledOrdersReleasedEscrow, s.players.p1.lockedCash - signed.players.p1.lockedCash);
        assert.equal(cf.cancelledOrdersApRefunded, sum('ap_refunded','apDelta'));
        assert.equal(p.projectedApRemaining, flip ? 2 : 0);
        assert.equal(p.projectedApRemaining, signed.players.p1.apRemaining);
        assert.equal(cf.cancelledOrdersApRefunded, p.projectedApRemaining);
        assert.equal(cf.totalCashDeltaFromWallet, trade + refund + build + security);
        assert.equal(cf.actionCashDelta, flip ? 397 : 7);
        assert.equal(cf.projectedCashAtBoard, flip ? 576 : 186);
        assert.equal(p.projectedCashAfterOneTimeCost, s.players.p1.cash + cf.totalCashDeltaFromWallet);
        assert.equal(p.projectedFreeCash, cf.projectedCashAtBoard);
      }
    });
  }
}

test('AC16 · buyer forecast stays identical across private seller orders', () => {
  const buyer = s => {
    const {offered, accept} = saleData(s, 3, 10141, 7, false);
    return preview(offered, 'p2', accept).cashFlowBreakdown;
  };
  const withOrders = buyer([repay, u3, u6, sec].reduce(act, s7));
  assert.deepEqual(withOrders, buyer(act(s7, repay)));
  assert.equal(withOrders.directTradeCashDelta, -7);
  assert.equal(withOrders.survivingPendingOrdersCashDelta, -650);
  assert.equal(withOrders.projectedCashAtBoard, 0);
  assert.equal(withOrders.cancelledOrdersCount, 0);
  assert.deepEqual(withOrders.cancelledOrdersTiles, []);
  assert.equal(withOrders.cancelledOrdersReleasedEscrow, 0);
  assert.equal(withOrders.cancelledOrdersApRefunded, 0);
  assert.equal(withOrders.cancelledOrdersAvoidedCost, 0);
});
