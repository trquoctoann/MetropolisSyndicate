// Compare every eligible tender decision, including passes, to an independently replayed command prefix.
// The policy visits seats in tie order. Its banking, insurance, construction and antitrust actions
// precede the choice. Land bidding, other covert actions, bilateral proposals and voting follow it.
import assert from 'node:assert/strict';
import * as e from '../engine/index.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

const config = e.buildWave10Config({modules:{municipalTendersEnabled:true}});
const main = new Set(['bank_borrow','bank_repay','buy_insurance','submit_construction',
  'submit_covert_action','submit_sealed_bid','submit_municipal_tender']);
const before = c => ['bank_borrow','bank_repay','buy_insurance','submit_construction'].includes(c.type)
  || (c.type==='submit_covert_action' && c.action.kind==='antitrust');

function checkGame(seed, seats, sensitivity, counts) {
  const {finalState,telemetry} = runSimulatedGame({seed,seats,config,verifyReplay:false,verifyInvariants:true,
    botBehaviorFlags:{disableLateActionCutoffs:sensitivity}});
  const bundle = e.createReplayBundle(finalState);
  const {snapshots} = e.replayFromBundle(bundle,undefined,false);
  const cmds = bundle.commands;
  for (const year of [10,11,12]) {
    const last = cmds.findIndex((c,i)=>snapshots[i].year===year && c.type==='settle_year');
    assert.ok(last>0);
    // Walk back past motions and bilateral contracts, then find the start of the main policy turns.
    let end = last;
    while (end && /^(vote_(antitrust|no_confidence)|(propose|reject|accept)_)/.test(cmds[end-1].type)) end--;
    let i = end;
    while (i && main.has(cmds[i-1].type)) i--;
    const order = snapshots[i].tieOrder;
    for (const playerId of order) {
      const first = i;
      while (i<end && cmds[i].playerId===playerId && before(cmds[i])) i++;
      const cut = i;
      while (i<end && cmds[i].playerId===playerId) i++;
      const s = snapshots[cut];
      const d = telemetry.tenderDecisions.find(t=>t.year===year && t.playerId===playerId);
      const pkgs = (s.municipalTenders?.packages??[]).filter(p=>p.year===year && p.status==='open'
        && p.eligiblePlayerIds.includes(playerId));
      const loc = [seed,year,playerId,cut,sensitivity].join('/');
      assert.equal(d?.eligiblePackageCount??0,pkgs.length,loc);
      if (!d) continue;
      const player = s.players[playerId];
      const can = (type,args={}) => e.applyCommand(s,{type,playerId,...args}).ok;
      const covert = action=>can('submit_covert_action',{action});
      const build = s.tiles.some(t=>t.kind==='buildable' && t.actingCEO===playerId &&
        (t.building ? can('submit_construction',{tileIndex:t.index,action:'upgrade'}) :
          ['P','I','R','C'].some(buildingType=>can('submit_construction',{tileIndex:t.index,action:'build',buildingType}))));
      const land = s.tiles.some(t=>t.kind!=='corner' && !t.ownerCEO &&
        can('submit_sealed_bid',{primaryTile:t.index,primaryBid:e.getMinimumSealedBid(t.basePrice,config)}));
      const offense = covert({kind:'audit'}) || covert({kind:'no_confidence'}) ||
        order.some(defendantId=>defendantId!==playerId && covert({kind:'antitrust',defendantId})) ||
        s.tiles.some(t=>t.building && covert({kind:'strike',tileIndex:t.index}));
      const bid = cut<i && cmds[cut].type==='submit_municipal_tender';
      const available = pkgs.some(p=>can('submit_municipal_tender',{packageKey:p.key,quote:100}));
      const prior = cmds.slice(first,cut).filter(c=>c.type.startsWith('submit_'));
      const actual = [player.apRemaining,e.getFreeCash(player),build,land,offense,build||land||offense,
        prior.some(c=>c.type==='submit_construction'),false,prior.some(c=>c.action?.kind==='antitrust'),
        prior.length>0,bid,available];
      const reported = [d.apRemainingAtDecision,d.freeCashAtDecision,d.hasLegalBuildOrUpgradeAlt,d.hasLegalLandBidAlt,
        d.hasLegalOffensiveCovertAlt,d.hasAnyLegalNonDefensiveAlt,d.hadPriorBuildOrUpgradeThisTurn,
        d.hadPriorLandBidThisTurn,d.hadPriorOffensiveCovertThisTurn,d.hadPriorNonDefensiveApThisTurn,
        d.reason==='submitted_bid',!d.reason.startsWith('blocked_')];
      if (actual.some((v,k)=>v!==reported[k])) {
        if (++counts.mismatches<=3) console.log(JSON.stringify({loc,actual,reported,reason:d.reason}));
      }
      counts.eligible++;
      counts[bid?'bid':available?'pass':'blocked']++;
      if (build) counts.build++;
      if (land) counts.land++;
      if (offense) counts.offense++;
      if (build||land||offense) counts.any++;
    }
    assert.equal(i,end,seed+' negotiation ordering');
  }
}

let errors = 0;
for (const sensitivity of [false,true]) {
  const counts = {eligible:0,bid:0,pass:0,blocked:0,build:0,land:0,offense:0,any:0,mismatches:0};
  for (const n of [4,5,6]) {
    for (let i=0;i<24;i++) {
      const seats = Array.from({length:n},(_,j)=>({playerId:'p'+(j+1),name:'B'+j,strategy:ALL_BOT_STRATEGIES[(i+j)%6]}));
      checkGame('w10-diagnostic-'+n+'-'+String(i).padStart(2,'0'),seats,sensitivity,counts);
    }
    console.log(JSON.stringify({sensitivity,through:n,...counts}));
  }
  errors += counts.mismatches;
}
assert.equal(errors,0);
