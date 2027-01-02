// Independent Wave 10 R1 acceptance. Run with node --test reviews/10-r1.check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { e, bundle, commands, final, snapshots, pv, open, act, settle, trade, y7, issued } from './10-r1-arena.mjs';

const config = e.buildWave10Config({modules:{municipalTendersEnabled:true}});
const enabled = e.replayFromBundle({...bundle, formatVersion:e.WAVE10_REPLAY_FORMAT_VERSION, config}, undefined, true);
const y10 = enabled.snapshots.find(s=>s.year===10 && s.phase==='phase2_negotiation' && s.electionResolved);
const bid = (playerId,packageKey,quote) => ({type:'submit_municipal_tender',playerId,packageKey,quote});
const tenders = [bid('p1','A',180),bid('p4','A',160),bid('p2','B',200),bid('p3','B',220)];
const lock = s => {
  const r=e.resolveSealedAuction(s);
  assert.ok(r.ok,JSON.stringify(r.error));
  return r.state;
};
const closeVeto = s => act(s,{type:'close_veto_window'});

test('10.5 · legacy transcript, no new ledger entries, all twelve saved settlements',()=>{
  assert.equal(e.isMunicipalTendersEnabled(e.buildWave10Config()),false);
  assert.equal(commands.length,308);
  assert.equal(final.ledger.length,1818);
  assert.equal(final.ledger.some(x=>x.kind.startsWith('municipal_tender')),false);
  assert.deepEqual(final.finalScoring.rankings.map(p=>p.legacyScore),[13242,9353,9025,7146]);
  const replay=e.replayFromBundle(e.deserializeReplayBundle(e.serializeReplayBundle(e.createReplayBundle(final))),undefined,true);
  let years=0;
  for(const [i,c] of commands.entries()) if(c.type==='settle_year'){
    years++;
    assert.equal(e.serializeGameState(replay.snapshots[i+1]),e.serializeGameState(snapshots[i+1]));
  }
  assert.equal(years,12);
});

test('10.1 · full campaign cost, campaign votes, private after-tax Cash Fortress',()=>{
  const beforeElection = snapshots.find(s=>s.year===10 && s.electionPending && !s.electionResolved);
  for (const [spend,votes] of [[400,2],[700,2],[800,2],[900,3]]) {
    const {election:q}=e.buildViewerPoliticsClarity(...pv(beforeElection,'p1'),spend);
    assert.equal(q.campaignVotes,votes);
    assert.equal(q.fullAmountToCityBudget,spend);
    assert.equal(q.totalVotes,e.computeVoterElectionWeight(beforeElection,'p1',spend,beforeElection.config,e.getUnderdogVoterSet(beforeElection)));
  }
  const cf=e.buildViewerObjectiveProgress(...pv(final,'p4')).cashFortressDetail;
  assert.deepEqual([cf.taxKind,cf.preTaxCash,cf.wealthTax,cf.cashAfterTax,cf.afterTaxShortfall],['actual',3133,197,2936,64]);
});

test('10.2 · funding cliffs, actual Year 9 reconciliation before campaign receipts',()=>{
  for (const [b,k,c,r] of [[899,0,0,0],[900,1,150,450],[1799,1,250,750],[1800,2,150,900],[3223,2,250,1500]]) {
    assert.deepEqual(e.computeMunicipalTenderFunding(b),{packagesPerYear:k,ceiling:c,initialReserve:r});
  }
  const end9=enabled.snapshots.find(s=>s.year===9 && s.lastAnnualSettlement?.year===9);
  assert.equal(end9.municipalTenders.reconciledBudgetBase,3223);
  assert.equal(end9.municipalTenders.remainingReserve,1500);
  assert.equal(end9.actualCityBudget,1723);
  assert.equal(end9.publishedCityBudget,1723);
  assert.equal(y10.actualCityBudget,3623);
});

test('10.2 · both awards, actual city and term movements, no second payment',()=>{
  const s=tenders.reduce(act,y10);
  const locked=lock(s);
  for(const [i,id] of s.playerOrder.entries()){
    assert.equal(s.players[id].apRemaining,y10.players[id].apRemaining-1);
    assert.equal(s.players[id].lockedCash-y10.players[id].lockedCash,100);
    assert.equal(locked.players[id].cash-y10.players[id].cash,[0,100,0,60][i]);
    assert.equal(locked.players[id].lockedCash,0);
  }
  assert.equal(locked.municipalTenders.remainingReserve,1000);
  assert.equal(locked.actualCityBudget-s.actualCityBudget,140);
  assert.equal(locked.publishedCityBudget-s.publishedCityBudget,140);
  assert.equal(locked.termOperatingBudgetDelta-s.termOperatingBudgetDelta,-360);
  assert.equal(locked.ledger.filter(x=>x.kind==='municipal_tender_awarded').reduce((sum,x)=>sum+x.detail.invoicePaid,0),360);
  assert.equal(e.resolveSealedAuction(locked).ok,false);
  assert.deepEqual(e.resolveMunicipalTendersAtLock(locked,config).entries,[]);
  e.assertStateInvariants(locked);
});

test('10.2 · reversed arrival tie, zero margin, no bid and atomic rejection',()=>{
  const tied=[bid('p4','A',100),bid('p1','A',100)];
  for(const order of [tied,tied.toReversed()]){
    const s=order.reduce(act,y10);
    const t=lock(s);
    assert.equal(t.municipalTenders.packages[0].winnerId,y10.tieOrder.find(p=>['p1','p4'].includes(p)));
    assert.equal(t.municipalTenders.packages[1].winnerId,null);
    assert.equal(t.actualCityBudget-s.actualCityBudget,400);
    for(const id of s.playerOrder) assert.equal(t.players[id].cash,s.players[id].cash);
  }
  for(const [s,c] of [[open(10),tenders[0]],[y10,bid('p1','B',140)],[act(y10,tenders[2]),bid('p2','A',130)],
      ...[99,100.1,251,Number.MAX_SAFE_INTEGER+1].map(q=>[y10,bid('p1','A',q)])]){
    const r=e.applyCommand(s,c);
    assert.equal(r.ok,false);
    assert.deepEqual(r.state,s);
  }
});

test('10.3 · two worlds, identical public and viewer projections, no promised tender proceeds',()=>{
  const plain = pv(y10,'p1');
  const rival = pv(act(y10,tenders[1]),'p1');
  assert.deepEqual(plain,rival);
  assert.deepEqual(e.buildViewerDecisionClarity(...plain),e.buildViewerDecisionClarity(...rival));
  const p=e.previewActions(...plain,tenders[0]);
  assert.deepEqual(p,e.previewActions(...rival,tenders[0]));
  assert.ok(p.ok);
  assert.equal(p.projectedFreeCash,plain[1].freeCash-100);
  assert.equal(p.projectedApRemaining,plain[1].apRemaining-1);
  assert.deepEqual(pv(act(y10,tenders[0]),'p1'),pv(act(act(y10,tenders[1]),tenders[0]),'p1'));
});

test('10.2 · enabled path with four real quotes through Year 12, checks every saved settlement',()=>{
  // Preserve both mayoral decrees before the first Phase 2 order.
  const i=commands.findIndex(c=>c.type==='vote_veto' && c.decreeId==='decree-y10-1');
  assert.equal(i,y10.commandLog.length+2);
  // Khoa already spends 3 AP in Year 10. Replace his security order on #31.
  const rest=commands.slice(i);
  const index=rest.findIndex(c=>c.playerId==='p3' && c.action?.kind==='security' && c.action.tileIndex===31);
  assert.ok(index>=0 && index<rest.findIndex(c=>c.type==='settle_year'));
  const newCommands=[...commands.slice(0,i),...tenders,...rest.toSpliced(index,1)];
  const run=e.replayFromBundle({...bundle,formatVersion:e.WAVE10_REPLAY_FORMAT_VERSION,config,commands:newCommands},undefined,true);
  const saved=e.serializeReplayBundle(e.createReplayBundle(run.finalState));
  const restored=e.replayFromBundle(e.deserializeReplayBundle(saved),undefined,true);
  const ends=run.snapshots.filter((s,i)=>newCommands[i-1]?.type==='settle_year');
  assert.equal(ends.length,12);
  for(const s of ends){
    e.assertStateInvariants(s);
    assert.equal(e.serializeGameState(s),e.serializeGameState(restored.snapshots[s.commandLog.length]));
  }
  assert.equal(run.finalState.municipalTenders.remainingReserve,0);
  assert.deepEqual(run.finalState.municipalTenders.resolvedYears,[10,11,12]);
  assert.ok(run.finalState.municipalTenders.bids.every(b=>b.status!=='pending'));
});

test('W10-R1a · isolate the Y10–12 profit window for Trang upgrading #5',()=>{
  const s=open(10);
  const view=pv(s,'p4');
  const c={type:'submit_construction',playerId:'p4',tileIndex:5,action:'upgrade'};
  const estimate=e.buildInvestmentComparison(...view,5,'upgrade');
  const kept=settle(s), upgraded=settle(act(s,c));
  assert.deepEqual([kept,upgraded].map(x=>x.lastMarketReport.tiles[5].profitP),[-17,-76]);
  assert.deepEqual([estimate.bookBefore,estimate.bookAfter],[695,905]);
  assert.equal(estimate.commitOption.tileVfinalBookOnlyDelta,126);
  // No Y10–12 profit is recorded before Y10. Both Y10 profits are negative.
  // Old positive profits must have no influence on the conditional delta.
  const noOldProfit = {...s,tiles:s.tiles.map(t=>t.index!==5?t:{
    ...t,building:{...t.building,profitHistory:t.building.profitHistory.map(()=>0)},
  })};
  const control=e.buildInvestmentComparison(...pv(noOldProfit,'p4'),5,'upgrade');
  assert.equal(estimate.commitOption.conditionalCurrentYearVfinalDelta,
    control.commitOption.conditionalCurrentYearVfinalDelta,
    'Holding Book and current operations fixed, changing only Y2–9 profit must not change Y10 valuation');
});

test('W10-R1b · legal share sale on #3 triggers the same refund risk as repayment',()=>{
  const v=pv(y7,'p1');
  const risk=e.buildHeatInsuranceAnalysis(...v,{sellTileIndex:3,sellShares:5000});
  assert.deepEqual([risk.currentExposureFloor,risk.projectedExposureFloor,risk.currentCapacity,risk.projectedCapacity],[2010,1831,2,1]);
  const t=act(y7,trade);
  const u=act(t,{type:'accept_direct_trade',playerId:'p2',offerId:t.directTradeOffers.at(-1).id});
  const refund=settle(closeVeto(u)).ledger.find(x=>x.year===7 && x.playerId==='p1' && x.kind==='insurance_cancelled_refund');
  assert.equal(refund.detail.policyId,'ins-y7-p0-3');
  assert.equal(refund.cashDelta,128);
  assert.equal(risk.totalRefundAtLock,refund.cashDelta);
});

test('W10-R1c · recession spending must not forecast ordinary Heat points or cooling',()=>{
  const s=open(10);
  const c={type:'submit_construction',playerId:'p4',tileIndex:5,action:'upgrade'};
  const extraBuildSpend=e.buildInvestmentComparison(...pv(s,'p4'),5,'upgrade').immediateEffectiveCost;
  const h=e.buildHeatInsuranceAnalysis(...pv(s,'p4'),{extraBuildSpend});
  const actual=settle(act(s,c)).lastAnnualSettlement;
  assert.equal(actual.wasRecession,true);
  assert.deepEqual([actual.openingHeat,actual.closingHeat,actual.spendDebtHeatDelta],[15,25,0]);
  assert.deepEqual([h.ownSpendHeatPoints,h.baseCooling],[0,0]);
});

test('W10-R1d · city normalizes 203 to 200 and each eligible voter can know the 50 benefit',()=>{
  const q=e.buildViewerPoliticsClarity(...pv(issued,'p1')).decrees;
  assert.equal(q.spendableActualBudget,null);
  const d=q.pendingPublicDecrees[0];
  assert.deepEqual([d.reservedBudget,d.conditionalPerPlayerStimulus,d.triggersRecessionHeatBonus],[200,50,false]);
  const paid=settle(closeVeto(act(issued,{type:'bank_repay',playerId:'p1',amount:320})));
  assert.equal(paid.lastAnnualSettlement.closingHeat,25);
  assert.equal(paid.ledger.filter(x=>x.year===4 && x.kind==='decree_stimulus_paid').length,1);
});

test('W10-R1e · NPC-filled demand is not a store shortage or a guaranteed contract gain',()=>{
  const s=open(3), view=pv(s,'p1');
  const q1=s.lastMarketReport.districts.Q1;
  assert.equal(q1.goodsFactor.n,q1.goodsFactor.d);
  assert.deepEqual(q1.npcGoodsToStores,q1.storeDemand);
  const offer={type:'propose_supply_contract',proposerId:'p1',counterpartyId:'p3',
    supplierTileIndex:15,recipientTileIndex:3,quantity:2,annualPrice:80,shortfallPenaltyPerUnit:15,endYear:4};
  const proposed=act(s,offer);
  const signed=act(proposed,{type:'accept_supply_contract',playerId:'p3',offerId:proposed.supplyContractOffers.at(-1).id});
  const absent=settle(s), present=settle(signed);
  assert.deepEqual([absent.players.p1.cash,present.players.p1.cash],[572,525]);
  assert.equal(present.players.p3.cash-absent.players.p3.cash,44);
  const sug=e.buildNegotiationSuggestion(...view);
  assert.ok(!(sug?.reasonCode==='visible_store_goods_gap' && sug.draft.recipientTileIndex===3),
    'Demand is already filled. Suggested benefit '+sug?.estimatedViewerBenefit+' vs controlled cash delta -47');
});
