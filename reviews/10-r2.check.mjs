// R2 closure tests use public dispatch, the server's preview response and real settlement ledgers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSessionStore } from '../node/web-session.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';
import { e, open, pv, bundle, commands, snapshots, act, settle, trade, y7 } from './10-r1-arena.mjs';

const clarity=(s,id)=>e.buildViewerDecisionClarity(...pv(s,id));
const lock=s=>{
  const r=e.resolveSealedAuction(s);
  assert.ok(r.ok,JSON.stringify(r.error));
  return r.state;
};

for (const enabled of [false,true]) {
  test('AC17 · replay after every settlement with tender switch '+enabled,()=>{
    const seed='wave10-tenders-example-01';
    const seats=['Alice','Bob','Clara','Devon'].map((name,i)=>({
      playerId:'p'+(i+1),name,strategy:ALL_BOT_STRATEGIES[i],
    }));
    const config=e.buildWave10Config({modules:{municipalTendersEnabled:enabled}});
    const {finalState}=runSimulatedGame({seed,config,seats,verifyInvariants:true,verifyReplay:true});
    const b=e.createReplayBundle(finalState);
    const run=e.replayFromBundle(b,undefined,true);
    let years=0;
    for(const [i,c] of b.commands.entries()){
      if(c.type!=='settle_year') continue;
      const current=run.snapshots[i+1];
      const prefix=e.serializeReplayBundle(e.createReplayBundle(current));
      const restored=e.replayFromBundle(e.deserializeReplayBundle(prefix),undefined,true).finalState;
      assert.equal(restored.year,++years);
      assert.deepEqual(restored.ledger,current.ledger);
      assert.equal(e.serializeGameState(restored),e.serializeGameState(current));
    }
    assert.equal(years,12);
    if(enabled) {
      assert.equal(finalState.municipalTenders.status,'active');
      assert.equal(finalState.municipalTenders.remainingReserve,0);
    } else assert.ok(!finalState.ledger.some(x=>x.kind.startsWith('municipal_tender')));
    console.log({enabled,commands:b.commands.length,ledger:finalState.ledger.length,years});
  });
}

test('W10-R2a · a Phase 3 demolition alone cannot cancel insurance at the preceding lock',()=>{
  // Omit the three Y7 builds to leave AP available, retaining both insurance purchases.
  const prefix=commands.slice(0,y7.commandLog.length).filter((c,i)=>!(
    snapshots[i].year===7 && c.playerId==='p1' && c.type==='submit_construction'));
  const s=e.replayFromBundle({...bundle,commands:prefix}).finalState;
  const dem={type:'submit_construction',playerId:'p1',tileIndex:3,action:'demolish'};
  const store=new WebSessionStore({nowFn:()=>5000});
  const {gameId}=store.importReplay(e.serializeReplayBundle(e.createReplayBundle(s)));
  const preview=store.previewForViewer(gameId,'p1',dem);
  assert.ok(preview.ok);
  const pending=act(s,dem);
  const locked=lock(pending);
  const end=settle(pending);
  assert.equal(locked.tiles[3].building.type,'C');
  assert.equal(end.tiles[3].building,null);
  assert.equal(clarity(locked,'p1').heatInsurance.currentExposureFloor,2010);
  assert.equal(end.insurancePolicies.filter(p=>p.playerId==='p1' && p.purchasedYear===7 && p.status==='active').length,2);
  const paid=end.ledger.filter(x=>x.year===7 && x.playerId==='p1' && x.kind==='insurance_cancelled_refund')
    .reduce((n,x)=>n+x.cashDelta,0);
  assert.equal(paid,0);
  assert.equal(preview.insuranceRisk?.totalRefundAtLock??0,paid);
});

test('W10-R1b · the direct sale still reduces exposure before lock and only the seller sees the warning',()=>{
  const proposed=act(y7,{...trade,proposerId:'p2',counterpartyId:'p1'});
  const offerId=proposed.directTradeOffers.at(-1).id;
  const risk=clarity(proposed,'p1').incomingSellerTradeInsuranceRisks[offerId];
  for(const id of ['p2','p3','p4']) assert.equal(clarity(proposed,id).incomingSellerTradeInsuranceRisks[offerId],undefined);
  assert.deepEqual([risk.projectedExposureFloor,risk.projectedCapacity,risk.totalRefundAtLock],[1831,1,128]);
  const accepted=act(proposed,{type:'accept_direct_trade',playerId:'p1',offerId});
  assert.ok(lock(accepted).ledger.some(x=>x.year===7 && x.playerId==='p1' &&
    x.kind==='insurance_cancelled_refund' && x.cashDelta===risk.totalRefundAtLock));
});

test('W10-R2b · the proposed loan includes interest in the origin and maturity years',()=>{
  const first=open(1);
  const sug=clarity(first,'p2').negotiationSuggestion;
  assert.equal(sug.kind,'p2p_loan');
  const {collateralTileIndex,collateralShares,...rest}=sug.draft;
  let s=act(first,{type:'propose_p2p_loan',proposerId:'p2',...rest,
    pledgedCollateral:[{tileIndex:collateralTileIndex,shareAmount:collateralShares}]});
  s=act(s,{type:'accept_p2p_loan',playerId:sug.counterpartyId,offerId:s.p2pLoanOffers.at(-1).id});
  const paid=[];
  for(let year=1;year<=3;year++){
    s=settle(s);
    paid.push(s.p2pLoans[0].interestPaidTotal);
    if(year<3) s=act(s,{type:'advance_next_year'});
  }
  assert.deepEqual(paid,[30,60,90]);
  assert.equal(s.p2pLoans[0].status,'repaid');
  assert.deepEqual([sug.estimatedViewerBenefit,sug.estimatedCounterpartyBenefit],[90,-90]);
});

test('W10-R2c · partial funding uses both contributions, Builder discount and real issued shares',()=>{
  // Keep the same public bid assumptions in both outcomes. The bid leaves 80 free.
  const s=act(open(4),{type:'submit_sealed_bid',playerId:'p1',primaryTile:7,primaryBid:506});
  assert.equal(e.getFreeCash(s.players.p1),80);
  const sug=clarity(s,'p1').negotiationSuggestion;
  assert.equal(sug.kind,'conditional_construction');
  const {buildingType,...d}=sug.draft;
  const offered=act(s,{...d,type:'propose_conditional_construction',proposerId:'p1'});
  const signed=act(offered,{type:'accept_conditional_construction',playerId:'p2',
    offerId:offered.conditionalConstructionOffers.at(-1).id});
  const a=settle(s), b=settle(signed);
  assert.deepEqual(b.tiles[1].shares,{p1:16579,p2:1365});
  const book=(state,id)=>{
    const t=state.tiles[d.tileIndex];
    const terminalBook=Math.floor(e.computeTileBookValue(t,state.config)*60/100);
    return Math.floor(terminalBook*(t.shares[id]??0)/t.totalShares);
  };
  const op=(state,id)=>state.lastMarketReport.playerCashDeltas[id]??0;
  const delta=(id,outlay)=>op(b,id)-op(a,id)+book(b,id)-book(a,id)-outlay;
  const actual=[delta('p1',70),delta('p2',50)];
  assert.deepEqual(actual,[37,-13]);
  assert.deepEqual([sug.estimatedViewerBenefit,sug.estimatedCounterpartyBenefit],actual);
});
