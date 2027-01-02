// Exploratory Wave 10 analysis. Run from the repository root with Node 26.
// node reviews/10-bot-study.mjs > games.json
// Every option is local to the run. The second member of a pair changes only
// the Infrastructure King hub rate. Bots choose all actions again in both games.
import assert from 'node:assert/strict';
import { buildWave08Config, assertStateInvariants, replayFromBundle, createReplayBundle, serializeGameState } from '../engine/index.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

const games = [];
const sum = xs => xs.reduce((a,b) => a+b, 0);
function sample(n, i, rate) {
  const seed = 'w10-diagnostic-' + n + '-' + String(i).padStart(2,'0');
  const config = structuredClone(buildWave08Config());
  assert.equal(config.market.infrastructureKingHubBaseFeeNumerator, 8);
  config.market.infrastructureKingHubBaseFeeNumerator = rate;
  const seats = Array.from({length:n}, (_,j) => ({
    playerId:'p'+(j+1), name:'B'+j, strategy:ALL_BOT_STRATEGIES[(i+j)%6],
  }));
  const { finalState:s, telemetry:t } = runSimulatedGame({
    config, seed, seats, verifyInvariants:true, verifyReplay:false
  });
  assertStateInvariants(s);
  assert.equal(s.phase,'game_over');
  const ls = s.ledger;
  const kind = k => ls.filter(x=>x.kind===k);
  const ranks = s.finalScoring.rankings;
  const ap = kind('ap_spent');
  const allocated = new Set();
  const years = [];
  for (let y=1;y<=12;y++) {
    for (const l of ls) {
      if (l.year<=y && (l.kind==='land_draft_purchase'||l.kind==='auction_won')) allocated.add(l.tileIndex);
    }
    const orders = ap.filter(l=>l.year===y);
    const spent = sum(orders.map(l=>-l.apDelta));
    const count = test => sum(orders.filter(test).map(l=>-l.apDelta));
    const total = kind('year_started').find(l=>l.year===y).detail.apResetTo*n;
    const idle = total-spent;
    assert.ok(idle>=0);
    const builds=count(l=>['build','upgrade'].includes(l.detail.action));
    const defense=count(l=>l.detail.kind==='security');
    const strike=count(l=>l.detail.kind==='strike');
    const bids=count(l=>l.step==='phase2_submit_bid');
    years.push({y,allocated:allocated.size,idle,spent,builds,bids,defense,strike,other:spent-builds-bids-defense-strike});
  }
  const bySeat = ranks.map(x=>{
    const id=x.playerId;
    const held=s.tiles.filter(tile=>tile.ownerCEO===id);
    return {id,strategy:t.seatStrategies[id],role:s.players[id].role,
      score:x.legacyScore,rank:x.rank,objective:x.objectiveId,achieved:x.objectiveAchieved,
      cash:x.cash,hubs:held.filter(t=>t.kind==='hub').length, factories:held.filter(t=>t.building?.type==='I').length,
      lateAP:sum(ap.filter(l=>l.year>=10 && l.playerId===id).map(l=>-l.apDelta))};
  });
  const policies=kind('insurance_purchased').map(l=>{
    const id=l.detail.policyId;
    const flows=ls.filter(x=>x.kind.startsWith('insurance_')&&x.detail?.policyId===id);
    const policy=s.insurancePolicies.find(p=>p.id===id);
    return {heat:l.detail.openingHeat,year:l.year,price:l.detail.premiumPaid,status:policy.status,net:sum(flows.map(x=>x.cashDelta))};
  });
  assert.equal(sum(policies.map(p=>p.net)),sum(ls.filter(l=>l.kind.startsWith('insurance_')).map(l=>l.cashDelta)));
  // Inspect the unchanged closing positions. No tender is submitted or settled.
  const replay = replayFromBundle(createReplayBundle(s), undefined, true);
  assert.equal(serializeGameState(replay.finalState), serializeGameState(s));
  const ends = s.commandLog.flatMap((entry, index) =>
    entry.command.type==='settle_year' ? [replay.snapshots[index+1]] : []);
  assert.equal(ends.length, 12);
  const coverage = [];
  for (const [index,closing] of ends.entries()) {
    assert.equal(closing.year,index+1);
    years[index].owned = closing.tiles.filter(tile=>tile.ownerCEO).length;
    years[index].maxed = closing.tiles.filter(tile=>tile.building && tile.building.level===config.buildings[tile.building.type].maxLevel).length;
    years[index].budget = closing.publishedCityBudget;
    if(index<8 || index>10) continue;
    const other=index-6;
    const options=new Map(seats.map(seat=>[seat.playerId,new Set()]));
    for (const tile of closing.tiles) {
      if(!tile.ownerCEO || !tile.building) continue;
      const district = 1+Math.floor(tile.index/8);
      options.get(tile.ownerCEO).add(district===1 || district===other ? 0 : 1);
    }
    const choices=[...options.values()];
    coverage.push({year:index+2, lots:[0,1].map(k=>choices.filter(set=>set.has(k)).length),
      both:choices.filter(set=>set.size===2).length,any:choices.filter(set=>set.size>0).length});
  }
  const reconciled=ends[8].actualCityBudget===ends[8].publishedCityBudget;
  return {seed,n,rate,years,bySeat,policies,coverage,reconciled,margin:ranks[0].legacyScore-ranks[1].legacyScore,
    eventCount:kind('annual_event_triggered').length,budget:t.endingActualCityBudget,
    bankruptcies:t.totalChapter11Entries,liquidations:t.totalForcedLiquidationEvents,
    peakHeat:t.peakHeat,supply:kind('supply_contract_signed').length,
    full:s.tiles.filter(t=>t.ownerCEO).length,maxed:s.tiles.filter(t=>t.building && t.building.level===config.buildings[t.building.type].maxLevel).length,
    winsBackup:kind('auction_won').filter(l=>l.detail.round===2).length,replay:true};
}
for (const n of [4,5,6]) {
  for (let i=0;i<24;i++) {
    for (const rate of [8,7]) games.push(sample(n,i,rate));
    if ((i+1)%6===0) console.error('Seats',n,'completed pairs',i+1);
  }
}
console.log(JSON.stringify(games));
