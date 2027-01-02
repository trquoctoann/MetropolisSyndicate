// Independent R3 controls. Exercise the published session projection and actual economic outcomes.
import assert from 'node:assert/strict';
import test from 'node:test';
import {WebSessionStore} from '../node/web-session.ts';
import {e, open, pv, act, settle, bundle, commands, snapshots, y7} from './10-r1-arena.mjs';

const prefix = commands.slice(0,y7.commandLog.length).filter((c,i)=>!(
  snapshots[i].year===7 && c.playerId==='p1' && c.type==='submit_construction'));
const s7 = e.replayFromBundle({...bundle,commands:prefix}).finalState;
const dem = {type:'submit_construction',playerId:'p1',tileIndex:3,action:'demolish'};

test('W10-R3a · insurance totals at the exact boundary are independent of construction submission order',()=>{
  const store = new WebSessionStore({nowFn:()=>5000});
  const {gameId} = store.importReplay(e.serializeReplayBundle(e.createReplayBundle(s7)));
  for (const amount of [9,10,11,75]) {
    const pay = {type:'bank_repay',playerId:'p1',amount};
    const endWithout = settle(act(s7,pay));
    const refunds = s=>s.ledger.filter(x=>x.year===7 && x.playerId==='p1' &&
      x.kind==='insurance_cancelled_refund').map(x=>[x.detail.policyId,x.cashDelta]);
    assert.deepEqual(refunds(endWithout),amount<=10?[]:[['ins-y7-p0-3',128]]);
    for (const seq of [[pay,dem],[dem,pay]]) {
      const risk = store.previewForViewer(gameId,'p1',seq).insuranceRisk;
      const end = settle(seq.reduce(act,s7));
      assert.deepEqual(refunds(end),refunds(endWithout));
      assert.equal(end.tiles[3].building,null);
      assert.equal(risk.totalRefundAtLock,amount<=10?0:128);
      assert.equal(risk.projectedExposureFloor,2010-amount);
      assert.equal(risk.projectedCapacity,amount<=10?2:1);
      assert.equal(risk.postConstructionExposureChange.postStep2ExposureFloor,1285-amount);
    }
  }
});

test('W10-R2b · an offer made in Y11 includes the final payment before scoring',t=>{
  const s=open(11);
  const sug=e.buildNegotiationSuggestion(...pv(s,'p2'));
  assert.equal(sug.kind,'p2p_loan');
  const {collateralTileIndex,collateralShares,...terms}=sug.draft;
  assert.equal(terms.maturityYear,12);
  const offer=act(s,{type:'propose_p2p_loan',proposerId:'p2',...terms,
    pledgedCollateral:[{tileIndex:collateralTileIndex,shareAmount:collateralShares}]});
  const accepted=act(offer,{type:'accept_p2p_loan',playerId:terms.borrowerId,offerId:offer.p2pLoanOffers.at(-1).id});
  const y11=settle(accepted);
  const end=settle(act(y11,{type:'advance_next_year'}));
  const loan=end.p2pLoans.find(x=>x.id===accepted.p2pLoans.at(-1).id);
  const amount=Math.ceil(terms.principal*terms.annualInterestRatePct/100);
  assert.equal(loan.status,'repaid');
  assert.equal(y11.p2pLoans.at(-1).interestPaidTotal,amount);
  assert.equal(loan.interestPaidTotal,amount*2);
  assert.deepEqual([sug.scheduledInterestPayments,sug.estimatedViewerBenefit,sug.estimatedCounterpartyBenefit],[2,2*amount,-2*amount]);
  t.diagnostic(JSON.stringify({annual:amount,principal:terms.principal}));
});

test('W10-R2b · a manually proposed Y12 loan rounds once and closes during final scoring',()=>{
  const s=open(12);
  const offer=act(s,{type:'propose_p2p_loan',proposerId:'p2',counterpartyId:'p1',
    lenderId:'p2',borrowerId:'p1',principal:301,annualInterestRatePct:7,maturityYear:12});
  const signed=act(offer,{type:'accept_p2p_loan',playerId:'p1',offerId:offer.p2pLoanOffers.at(-1).id});
  const end=settle(signed);
  assert.equal(end.p2pLoans.at(-1).interestPaidTotal,22);
  assert.equal(end.p2pLoans.at(-1).status,'repaid');
});

test('W10-R2c · five splits of the same Y4 upgrade use actual share issuance and market distributions',t=>{
  const s=open(4);
  for(const free of [80,69,41,1,0]) {
    const state=act(s,{type:'submit_sealed_bid',playerId:'p1',primaryTile:7,primaryBid:e.getFreeCash(s.players.p1)-free});
    const sug=e.buildNegotiationSuggestion(...pv(state,'p1'));
    assert.equal(sug.kind,'conditional_construction');
    const {buildingType,...terms}=sug.draft;
    assert.equal(terms.tileIndex,1);
    assert.equal(terms.funderContribution,Math.max(50,120-free));
    const offer=act(state,{type:'propose_conditional_construction',proposerId:'p1',...terms});
    const deal=act(offer,{type:'accept_conditional_construction',playerId:'p2',offerId:offer.conditionalConstructionOffers.at(-1).id});
    const without=settle(state), withDeal=settle(deal);
    const value=(s,pid)=>{
      const tile=s.tiles[1], held=tile.shares[pid]??0;
      const book=Math.floor(0.6*e.computeTileBookValue(tile,s.config));
      return Math.floor(book*held/tile.totalShares)+(s.lastMarketReport.playerCashDeltas[pid]??0);
    };
    const delta=(id,cost)=>value(withDeal,id)-value(without,id)-cost;
    const expected=[delta('p1',120-terms.funderContribution),delta('p2',terms.funderContribution)];
    assert.deepEqual([sug.estimatedViewerBenefit,sug.estimatedCounterpartyBenefit],expected);
    t.diagnostic(JSON.stringify({free,funder:terms.funderContribution,shares:withDeal.tiles[1].shares,expected}));
  }
});
