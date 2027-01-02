// Codex analysis of the owner's live-arena-01 export. No server or installed browser required.
// node reviews/10-arena-decisions.mjs [optional-original-export.json]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e from '../engine/index.ts';
// Frozen transcript and decoder from 09-arena-analysis.mjs for reproducibility.
// Game configuration 1.3.0 with all modules on. The supplied JSON omits the optional CEO setting.
const config = structuredClone(e.buildWave08Config());
delete config.rules.ceoDelegationOnOwnerChange;
const players = ['Minh · Kiến trúc', 'Linh · Tài phiệt', 'Khoa · Công nghiệp', 'Trang · Thị trưởng']
  .map((name, i) => ({ name, id: 'p' + (i + 1) }));
const roles = ['builder','banker','infrastructure_king','politician'];

// Shorthand transcription of the owner's supplied ordered commands. A line ends at settlement.
// D draft, L role, O objective, R/I/C/P build, U upgrade, B bid, + borrow, - repay,
// F loan offer, A accept, X reject, H insure, E ballot, e resolve, M decree, V veto(es), W second veto only,
// S secure, T strike, J file antitrust, Y vote on the suit, v close veto.
const setup = '1D11 4D13 2D10 3D15 3L 2L 4L 1L 1O 2O 3O 4O';
const years = [
  '1C11 1B3,370,2,340 4C13 4B27,625,29,605 3I15 3B12,910,4,560 3F1,400,10,3 2C10 2B9,510,19,510 2F4,300,8,3 2F1,250,7,3 2B27,635,29,615 4X2 4B3,320,5,310 1A2 1X3 1B4,615,5,365 3B4,585,20,515',
  '4C29 4C5 1C3 1B2,385,1,355 2C27 2R9 3+650 3U15 3B28,885,21,465 3F4,400,7,5 1B1,345,6,335 3+400 3B19,425,22,410 4A3 4B19,535,21,515 2+820 2B28,835,26,635',
  '4H 2H 3U15 3I22 4I19 1H 1R1 2+100 3+230 3H 2R26 2U9 2+340 2H 1+380 1P2 1B6,285,7,265',
  '1E4,0 4E4,300 2E4,0 3E4,0 e 4MC 4M- 1V00 1U1 1R6 1B7,255 1-40 2V00 2U26 2U9 2B25,615,7,325 2-735 4U19 4U29 4B30,525,21,435 3V00 3U22 3B30,505,31,485 3-480 v',
  '4MC 4M- 1V00 2V0 1U6 2W0 1U2 2P25 2U26 1-25 2-105 3V10 3I31 3U22 3-95 4R30 v',
  '4MC 4M- 1V00 1+180 1U1 1U3 1U11 2V00 2+245 2U25 2U27 2B14,445,17,515 3V10 3+610 3U31 3B21,645,17,525 3B14,455 3F4,400,6,9 4A3 4+100 4U29 4U13 4U30 v',
  '1E1,500 4E4,500 2E1,100 3E1,0 e 1MR 1M- 2V00 2H 2P17 2U27 2U10 2H 2-125 3V00 3U31 3C21 3I14 3H 3-350 3F1,350,6,10 3F2,350,6,10 4V00 4H 4H 1A3 1U6 1U11 1P7 1H 1H 1-75 4H 4+450 4U30 4U19 4U13 v',
  '1MR 1M- 2V00 2-540 2U17 2T31 2B18,525,23,515 3V10 3-965 3U14 3U21 3J1 3F4,350,7,10 3F2,350,7,10 4V10 4-550 4X3 4B18,565,23,525 4T31 1-420 1U7 1S1 1S6 4Y1 2Y0 v',
  '1MC 1M- 3V11 3S15 3S22 3U14 3F1,250,6,10 3F2,250,6,10 3F4,250,6,10 2V00 2P23 2S27 4V00 4X3 4P18 4U5 1X3 1U3 1S1 v',
  '1E1,700 2E2,800 3E4,400 4E1,0 e 1MI 1M- 2V00 2U23 3V11 3U21 3S31 3T26 3F4,200,6,12 3F1,200,6,12 3F2,200,6,12 4V00 4X3 4U18 1X3 v',
  '1MR 1M- 3V11 3S15 3S22 3T9 3F4,300,5,12 2V00 2S9 4V00 4X3 v',
  '1MR 1M- 3V11 3S31 3S14 3S21 2V00 2S27 2S9 2T14 4V10 v',
];

function expand(token, year) {
  if (token === 'v') return [{ type: 'close_veto_window' }];
  if (token === 'e') return [{ type: 'resolve_election' }];
  const [seat, key] = token;
  const raw = token.slice(2);
  const [n, m, q, r] = raw.split(',').map(Number);
  const playerId = 'p' + seat;
  const cmd = (type, fields = {}) => [{ type, playerId, ...fields }];
  switch (key) {
    case 'D': return cmd('year0_draft_land', { tileIndex: n });
    case 'L': return cmd('year0_select_role', { role: roles[seat - 1] });
    case 'O': return cmd('year0_select_objective', { objective: ['district_overlord', 'green_architect', 'city_creditor', 'cash_fortress'][seat - 1] });
    case 'U': return cmd('submit_construction', { tileIndex: n, action: 'upgrade' });
    case 'C': case 'P': case 'R': case 'I': return cmd('submit_construction', { tileIndex: n, action: 'build', buildingType: key });
    case 'B': return cmd('submit_sealed_bid', { primaryTile: n, primaryBid: m, ...(q ? { backupTile: q, backupBid: r } : {}) });
    case '+': case '-': return cmd(key === '+' ? 'bank_borrow' : 'bank_repay', { amount: n });
    case 'H': return cmd('buy_insurance');
    case 'F': return [{ type: 'propose_p2p_loan', proposerId: playerId, counterpartyId: 'p' + n, lenderId: playerId, borrowerId: 'p' + n, principal: m, annualInterestRatePct: q, maturityYear: r }];
    case 'A': case 'X': return cmd(key === 'A' ? 'accept_p2p_loan' : 'reject_p2p_loan', { offerId: 'p2ploan-y' + year + '-p' + (n - 1) + '-p' + (seat - 1) + '-1' });
    case 'E': return cmd('submit_election_bid', { candidateId: 'p' + n, campaignSpend: m });
    case 'M': return cmd('issue_mayor_decree', { decree: raw === '-' ? { kind: 'rate_adjustment', deltaPct: -2 } : { kind: raw === 'I' ? 'inspection' : 'subsidy', targetType: 'building', target: raw } });
    case 'W': case 'V': return [...raw].map((v, i) => cmd('vote_veto', { decreeId: 'decree-y' + year + '-' + (i + (key === 'W' ? 2 : 1)), approve: v === '1' })[0]);
    case 'S': case 'T': return cmd('submit_covert_action', { action: { kind: key === 'S' ? 'security' : 'strike', tileIndex: n } });
    case 'J': return cmd('submit_covert_action', { action: { kind: 'antitrust', defendantId: 'p' + n } });
    case 'Y': return cmd('vote_antitrust', { defendantId: 'p1', approve: Boolean(n) });
    default: throw Error(token);
  }
}
const unpack = (line, year) => line.split(' ').flatMap(t => expand(t, year));
const commands = [...unpack(setup, 0), ...years.flatMap((line, i) => [
  ...unpack(line, i + 1), { type: 'settle_year' }, ...(i === 11 ? [] : [{ type: 'advance_next_year' }]),
])];

const bundle = {
  formatVersion: '1.0.0', seed: 'live-arena-01', configVersion: '2.2.1', gddVersion: '2.2.1',
  config, players, commands,
};

if (process.argv[2]) {
  const json = JSON.parse(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
  assert.deepEqual(bundle, json.bundleJson ? JSON.parse(json.bundleJson) : json);
}
const ids = players.map(p => p.id);
const sum = list => list.reduce((a, b) => a + b, 0);
const { finalState: final, snapshots } = e.replayFromBundle(bundle, undefined, true);
const saved = e.serializeReplayBundle(e.createReplayBundle(final));
const restored = e.replayFromBundle(e.deserializeReplayBundle(saved), undefined, true);
const ends = [];
assert.equal(commands.length, 308);
assert.equal(final.ledger.length, 1818);
assert.equal(final.phase, 'game_over');
assert.deepEqual(final.finalScoring.rankings.map(p => p.legacyScore), [13242, 9353, 9025, 7146]);
for (const [index, c] of commands.entries()) {
  if (c.type !== 'settle_year') continue;
  const state = snapshots[index + 1];
  ends.push(state);
  assert.deepEqual(state.ledger, restored.snapshots[index + 1].ledger);
  assert.equal(e.serializeGameState(state), e.serializeGameState(restored.snapshots[index + 1]));
}
assert.equal(ends.length, 12);

// Mutate a single choice or an explicit pair. Keep the other orders unchanged.
// Reuse the engine snapshot immediately before the first potentially changed command.
const scenarios = [];
function simulate(label, firstYear, edit) {
  const first = firstYear === 0 ? 0 : commands.findIndex((c,i)=> snapshots[i].year === firstYear);
  let s = snapshots[first];
  let changes=0;
  for (let i=first;i<commands.length;i++) {
    const c=commands[i];
    const replacements=edit(c,s.year);
    if (replacements) changes++;
    for(const action of replacements ?? [c]) {
      const result=e.applyCommand(s, action);
      if (!result.ok) {
        scenarios.push({label,changes,failed:[s.year,action.type,result.error.code]});
        return;
      }
      s=result.state;
    }
  }
  assert.equal(s.phase, 'game_over');
  e.assertStateInvariants(s);
  const rank=s.finalScoring.rankings;
  const heat=y=>s.ledger.find(l=>l.year===y&&l.kind==='heat_updated').detail.rawNextHeat;
  const paid=sum(s.ledger.filter(l=>l.kind==='insurance_payout'&&l.year===8).map(l=>l.cashDelta));
  const perPlayer=f=>ids.map(id=>f(rank.find(p=>p.playerId===id)));
  const scores=perPlayer(p=>p.legacyScore);
  scenarios.push({label,changes,heat8:heat(8),paid,heat9:heat(9),scores,margin:rank[0].legacyScore-rank[1].legacyScore,
    cash:perPlayer(p=>p.cash),property:perPlayer(p=>p.propertyValue),objective:perPlayer(p=>p.objectiveBonus),
    blocked:s.ledger.filter(l=>l.kind==='security_blocked_strike').length,
    elections:s.ledger.filter(l=>l.kind==='election_resolved').map(l=>l.detail.tallies)});
}
simulate('base',0,()=>undefined);
assert.deepEqual(scenarios[0].scores,[9025,9353,13242,7146]);
for (const [y,id,amount] of [[7,'p4',400],[10,'p1',400],[10,'p2',400],[10,'p1',900],[10,'p2',900],[10,'p3',0]]) {
  simulate('election-'+y+'-'+id+'-'+amount,y,(c,t)=>t===y && c.type==='submit_election_bid' && c.playerId===id ? [{...c,campaignSpend:amount}] : undefined);
}
for(const who of ['p2','p4','both']) {
  simulate('skip8-'+who,8,(c,y)=>y===8 && c.action?.kind==='strike' && (who==='both'||who===c.playerId) ? [] : undefined);
}
for (const keepStrike of [true,false]) {
  simulate('early5-'+keepStrike,8,(c,y)=>{
    if(y===8 && c.type==='close_veto_window')return [...expand('4U5',y),c];
    if(y===8 && c.action?.kind==='strike' && c.playerId==='p4' && !keepStrike)return [];
    if(y===9 && c.tileIndex===5)return [];
  });
}
simulate('veto8-off',8,(c,y)=>y===8&&c.playerId==='p4'&&c.decreeId==='decree-y8-1'?[{...c,approve:false}]:undefined);
simulate('plaintiff8-yes',8,(c,y)=>y===8&&c.type==='close_veto_window'?[...expand('3Y1',y),c]:undefined);
simulate('stimulus10',10,(c,y)=>y===10&&c.decree?.kind==='inspection'?[{...c,decree:{kind:'stimulus',amount:500}}]:undefined);
simulate('selfvote10',10,(c,y)=>y===10&&c.type==='submit_election_bid'&&c.playerId==='p4'?[{...c,candidateId:'p4'}]:undefined);
for(const y of [9,10,11,12]) {
  for(const tile of [5,10]) {
    if(y===9 && tile===5) continue;
    simulate('upgrade-'+y+'-'+tile,y,(c,t)=>t===y&&c.type==='close_veto_window'?[...expand(tile===5?'4U5':'2U10',y),c]:undefined);
  }
}
for(const who of ['p2','p3','both']) {
  for (const type of ['security','strike','all']) {
    simulate('skip-late-'+who+'-'+type,10,(c,y)=>y>=10&&c.type==='submit_covert_action'&&(type==='all'||c.action.kind===type)&&(who==='both'||c.playerId===who)?[]:undefined);
  }
}
for (const [y,id,k,tile] of [[11,'p2','security',9],[12,'p3','security',14],[11,'p3','strike',9],[12,'p2','strike',14]]) {
  simulate('skip-'+y+'-'+id+'-'+k,y,(c,t)=>t===y&&c.playerId===id&&c.action?.kind===k&&c.action?.tileIndex===tile?[]:undefined);
}
simulate('end-invest-10',12,(c,y)=>y===12&&c.playerId==='p2'&&c.action?.kind==='strike'?expand('2U10',y):undefined);
// Bit order is Linh strike, Trang strike, earlier #5 upgrade, Trang veto of R.
for (const linh of [0,1]) for (const trang of [0,1]) {
  for (const early of [0,1]) for (const veto of [0,1]) {
    simulate('matrix-'+[linh,trang,early,veto].join(''),8,(c,y)=>{
      if(y===8 && c.action?.kind==='strike' && (c.playerId==='p2' ? !linh : !trang)) return [];
      if(y===8 && c.playerId==='p4' && c.decreeId==='decree-y8-1' && !veto) return [{...c,approve:false}];
      if(early && y===8 && c.type==='close_veto_window') return [...expand('4U5',y),c];
      if(early && y===9 && c.tileIndex===5 && c.playerId==='p4') return [];
    });
  }
}
assert.deepEqual(scenarios.find(s=>s.label==='matrix-1101').scores,scenarios[0].scores);
assert.deepEqual(scenarios.filter(s=>s.failed).map(s=>[s.label,s.failed[2]]),[['upgrade-12-10','INSUFFICIENT_AP']]);
const yearly = ends.map(s=>{
  const m=s.lastMarketReport;
  const ap=s.ledger.filter(l=>l.year===s.year&&l.kind==='ap_spent');
  return {year:s.year,open:s.lastAnnualSettlement.openingHeat,heat:s.ledger.find(l=>l.kind==='heat_updated'&&l.year===s.year).detail.rawNextHeat,
    cycle:m.macroState,owned:s.tiles.filter(t=>t.ownerCEO).length,city:m.cityEconomicRevenue,
    ap:ids.map(id=>s.players[id].apRemaining),op:ids.map(id=>m.playerCashDeltas[id]),
    cash:ids.map(id=>s.players[id].cash),nw:ids.map(id=>e.computePlayerNetWorth(s,id,s.config).floor),
    budget:s.publishedCityBudget,apTypes:ap.map(l=>l.detail.kind??l.detail.action??l.step),
    districts:ids.map(id=>[...new Set(s.tiles.filter(t=>t.ownerCEO===id&&t.building).map(t=>1+Math.floor(t.index/8)))])};
});
const source=ids.map(id=>{
  const portfolio=final.tiles.filter(t=>t.ownerCEO===id).map(t=>{
    const flows=ends.map(s=>s.lastMarketReport.tiles[t.index]?.profitP??0);
    const costs=final.ledger.filter(l=>l.tileIndex===t.index&&l.playerId===id&&['auction_won','land_draft_purchase','construction_contribution'].includes(l.kind));
    return {tile:t.index,type:t.building?.type??t.kind,level:t.building?.level??0,operating:sum(flows),acquisition:-sum(costs.map(l=>l.cashDelta)),value:e.computeTileVfinal(t,config).vfinal};
  });
  assert.equal(sum(portfolio.map(p=>p.operating)),sum(ends.map(s=>s.lastMarketReport.playerCashDeltas[id])));
  return {id,portfolio};
});
console.log(JSON.stringify({yearly,source,scenarios}));
