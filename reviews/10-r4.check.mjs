// Check numerical forecasts against actual commands across changes in control.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSessionStore } from '../node/web-session.ts';
import { e } from './10-r1-arena.mjs';
import { sale } from './10-r4-sale.mjs';

for (const year of [1,7]) for (const incoming of [false,true]) {
  test('W10-R4a · Y'+year+' · '+(incoming?'incoming':'outgoing')+' sale straddles the exact control boundary',t=>{
    const half=year===1?5000:10140;
    for (const repayment of year===1?[0]:[0,75]) for(const shareAmount of [half,half+1]) {
      const {previewState,previewCommands,proposal,signed,deltas}=sale(year,shareAmount,{incoming,repayment});
      const store=new WebSessionStore({nowFn:()=>5000});
      const {gameId}=store.importReplay(e.serializeReplayBundle(e.createReplayBundle(previewState)));
      const view=store.previewForViewer(gameId,'p1',previewCommands);
      assert.ok(view.ok,JSON.stringify(view.error));
      const displaced=shareAmount>half;
      const refund=year===1?0:128;
      const cost=displaced?0:240;
      assert.equal(signed.tiles[proposal.tileIndex].ownerCEO,displaced?'p2':'p1');
      assert.equal(signed.constructionOrders.at(-1).status,displaced?'cancelled_ceo_change':'pending');
      assert.equal(signed.players.p1.cash-previewState.players.p1.cash,proposal.cashPrice);
      assert.equal(signed.players.p1.lockedCash,cost);
      assert.deepEqual(deltas('construction_order_cancelled'),displaced?[0]:[]);
      assert.deepEqual(deltas('construction_contribution'),displaced?[]:[-240]);
      assert.deepEqual(deltas('insurance_cancelled_refund'),refund?[refund]:[]);
      const auction=e.resolveSealedAuction(signed);
      assert.ok(auction.ok);
      const board=e.resolveConstruction(auction.state,signed.config);
      const atBoard=(board.state??board).players.p1.cash;
      assert.equal(view.projectedCashAfterOneTimeCost,atBoard);
      assert.equal(atBoard-previewState.players.p1.cash,proposal.cashPrice+refund-cost);
      const cf=view.cashFlowBreakdown;
      assert.equal(cf.totalInsuranceRefund,refund);
      assert.equal(cf.baselineInsuranceRefund,repayment?128:0);
      assert.equal(cf.actionAddedInsuranceRefund,refund-cf.baselineInsuranceRefund);
      assert.equal(cf.totalCashDeltaFromWallet,atBoard-previewState.players.p1.cash);
      t.diagnostic(JSON.stringify({shareAmount,repayment,receipt:proposal.cashPrice,cost,atBoard,cf}));
    }
  });
}
