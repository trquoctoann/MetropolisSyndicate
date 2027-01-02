// Frozen live-arena-01 transcript and decoder from 10-arena-decisions.mjs.
// The web checks import exact command prefixes into a disposable loopback store.
import assert from 'node:assert/strict';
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


const {finalState:final,snapshots} = e.replayFromBundle(bundle, undefined, true);
const pv=(s,id)=>[e.buildPublicState(s),e.buildPlayerPrivateState(s,id)];
const open=y=>snapshots.find(s=>s.year===y&&s.phase==='phase2_negotiation'&&(!s.electionPending||s.electionResolved));

const act = (s,c) => {
  const r=e.applyCommand(s,c);
  assert.ok(r.ok,JSON.stringify(r.error));
  return r.state;
};
const settle=s=>act(s,{type:'settle_year'});
const y7=snapshots[commands.findIndex(c=>c.type==='bank_repay'&&c.amount===75)];
const trade={type:'propose_direct_trade',proposerId:'p1',counterpartyId:'p2',sellerId:'p1',buyerId:'p2',tileIndex:3,shareAmount:5000,cashPrice:5};
const issued=act(open(4),{type:'issue_mayor_decree',playerId:'p4',decree:{kind:'stimulus',amount:203}});
export { e, bundle, commands, final, snapshots, pv, open, act, settle, trade, y7, issued };
