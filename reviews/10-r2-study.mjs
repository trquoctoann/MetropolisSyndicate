// Compare recorded legal building alternatives with dispatch immediately before real quotes.
import assert from 'node:assert/strict';
import * as e from '../engine/index.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

const config=e.buildWave10Config({modules:{municipalTendersEnabled:true}});
const counts={bids:0, reported:0, legal:0, falsePositive:0, missed:0, afterEarlierBuild:0};
const examples=[];
for (const n of [4,5,6]) for(let i=0;i<24;i++) {
  const seed='w10-diagnostic-'+n+'-'+String(i).padStart(2,'0');
  const seats=Array.from({length:n},(_,j)=>({
    playerId:'p'+(j+1),name:'B'+j,strategy:ALL_BOT_STRATEGIES[(i+j)%6],
  }));
  const {finalState,telemetry}=runSimulatedGame({seed,seats,config,verifyInvariants:true,verifyReplay:false});
  const {snapshots}=e.replayFromBundle(e.createReplayBundle(finalState),undefined,false);
  for (const [k,entry] of finalState.commandLog.entries()) {
    if (entry.command.type!=='submit_municipal_tender') continue;
    const s=snapshots[k], id=entry.command.playerId;
    const d=telemetry.tenderDecisions.find(x=>x.playerId===id && x.year===s.year);
    assert.equal(d?.reason,'submitted_bid');
    const possible=[];
    const errors=[];
    for(const t of s.tiles) {
      if(t.kind!=='buildable'||t.actingCEO!==id) continue;
      for(const buildingType of t.building?[null]:['R','C','I','P']){
        const c={type:'submit_construction',playerId:id,tileIndex:t.index,
          ...(buildingType?{action:'build',buildingType}:{action:'upgrade'})};
        const r=e.applyCommand(s,c);
        if(r.ok) possible.push(t.index);
        else errors.push([t.index,r.error.code]);
      }
    }
    const flag=d.hasLegalBuildOrUpgradeAlt;
    const can=possible.length>0;
    counts.bids++;
    if (flag) counts.reported++;
    if (can) counts.legal++;
    if (flag && !can) {
      counts.falsePositive++;
      if (d.priorApActionsThisTurn.some(x=>['build','upgrade'].includes(x))) counts.afterEarlierBuild++;
      if (examples.length<2) {
        examples.push({seed,year:s.year,id,k,ap:s.players[id].apRemaining,free:e.getFreeCash(s.players[id]),
          prior:d.priorApActionsThisTurn,errors});
        console.log(JSON.stringify(examples.at(-1)));
      }
    }
    if(!flag && can) counts.missed++;
  }
}
console.log(JSON.stringify(counts));
assert.equal(counts.falsePositive+counts.missed,0,'Build availability must reflect the remaining legal actions at quote time');
