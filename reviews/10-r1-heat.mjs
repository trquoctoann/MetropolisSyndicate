// Controlled audit of Study 3B. All game actions use the real dispatcher.
// The interleaved case reconstructs the R1 study, including its rejected second loans.
import assert from 'node:assert/strict';
import * as e from '../engine/index.ts';
import { act, settle } from './10-r1-arena.mjs';

function compare(heat, interleaved, build=false) {
  const names=['Hedger','Builder1','Builder2','Builder3'];
  let s=e.createGame({seed:'heat-case-'+heat,config:e.buildWave08Config(),
    players:names.map((name,i)=>({id:'p'+(i+1),name}))});
  for (const tileIndex of [1,2,5,6]) {
    s=act(s,{type:'year0_draft_land',playerId:e.getCurrentDraftPlayer(s),tileIndex});
  }
  while(s.phase==='year0_role_draft') {
    s=act(s,{type:'year0_select_role',playerId:e.getCurrentRoleDraftPlayer(s),role:s.availableRoles[0]});
  }
  for (const playerId of s.playerOrder) {
    const objective=e.buildPlayerPrivateState(s,playerId).objectiveCandidates[0];
    s=act(s,{type:'year0_select_objective',playerId,objective});
  }
  const addTile=(s,i)=>e.configureScenarioTile(s,{tileIndex:[25,26,27,29][i],
    shares:{[s.playerOrder[i]]:10000},building:{type:'C',level:3,cumulativeListCost:800,profitHistory:[]}});
  s=addTile(s,0);
  if (!interleaved) for(const i of [1,2,3]) s=addTile(s,i);
  s=e.configureScenarioPlayer(s,'p1',{cash:2500});
  s={...s,heat,isRecession:false,macroState:e.deriveMacroState(heat,false)};
  s=act(s,{type:'buy_insurance',playerId:'p1'});
  for(const [i,playerId] of s.playerOrder.entries()) {
    if (i && interleaved) s=addTile(s,i);
    s=act(s,{type:'bank_borrow',playerId,amount:900});
  }
  if (build) {
    const tileIndex=s.tiles.find(t=>t.ownerCEO==='p1'&&!t.building).index;
    s=act(s,{type:'submit_construction',playerId:'p1',tileIndex,action:'build',buildingType:'C'});
  }
  s=settle(s);
  const first=s.lastAnnualSettlement;
  const rejected=[];
  if (!first.recessionTriggered) {
    s=act(s,{type:'advance_next_year'});
    for (const playerId of s.playerOrder) {
      const r=e.applyCommand(s,{type:'bank_borrow',playerId,amount:400});
      if (r.ok) s=r.state;
      else rejected.push(r.error.code);
    }
    s=settle(s);
  }
  const policy=s.insurancePolicies[0];
  const net=s.ledger.filter(x=>x.kind.startsWith('insurance_')&&x.detail.policyId===policy.id)
    .reduce((a,x)=>a+x.cashDelta,0);
  assert.ok(rejected.every(code=>code==='EXCEEDS_CREDIT_LIMIT'));
  return {heat,interleaved,build:first.constructionSpendB,L:first.netVoluntaryDebtL,
    year1:first.closingHeat,year2:first.recessionTriggered?null:s.heat,
    rejected400:rejected.length,status:policy.status,net};
}

const rows=[60,62,64,65].flatMap(h=>[compare(h,true),compare(h,false)]);
rows.push(compare(64,false,true));
console.table(rows);
assert.deepEqual(rows.map(r=>r.L),[900,3600,900,3600,900,3600,900,3600,3600]);
assert.deepEqual(rows.map(r=>r.year1),[60,85,62,87,64,89,65,15,15]);
assert.deepEqual(rows.map(r=>r.net),[-160,-160,-160,-160,-160,-160,-240,260,340]);
