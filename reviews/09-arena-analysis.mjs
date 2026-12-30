// Codex analysis of the owner's live-arena-01 export. No server or installed browser required.
// node reviews/09-arena-analysis.mjs [optional-original-export.json]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e from '../engine/index.ts';
import { WebSessionStore } from '../node/web-session.ts';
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
const num = r => Number(r.n) / Number(r.d);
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
console.log('Replayed commands, ledger entries and matching settlements', commands.length, final.ledger.length, ends.length);
const store = new WebSessionStore({ nowFn: () => 5000 });
const imported = store.importReplay(saved);
assert.equal(imported.verified, true);
for (const id of ids) {
  const view = store.getViewerPayload(imported.gameId, id);
  assert.equal(view.annualHistory.length, 12);
  assert.deepEqual(view.annualHistory.filter(r => r.recessionTriggered).map(r => [r.year, r.closingHeat]), [[3, 15], [9, 15]]);
  assert.equal(view.annualHistory.at(-1).ownHoldingsProfit, final.lastMarketReport.playerCashDeltas[id]);
}

// Compare the Year 2 investment decision only until that year's settlement.
const year2End = commands.findIndex((c, i) => c.type === 'settle_year' && snapshots[i].year === 2);
const holdI1 = e.replayFromBundle({
  ...bundle,
  commands: commands.slice(0, year2End + 1).filter(c => !(c.action === 'upgrade' && c.tileIndex === 15)),
}).finalState;
assert.equal(holdI1.lastMarketReport.playerCashDeltas.p3, 303);
assert.equal(ends[1].lastMarketReport.playerCashDeltas.p3, 487);
console.log('Year 2 Khoa operating income with I1 and I2', holdI1.lastMarketReport.playerCashDeltas.p3, ends[1].lastMarketReport.playerCashDeltas.p3);
const rows = ends.map(s => {
  const a = s.lastAnnualSettlement;
  const m = s.lastMarketReport;
  const ap = s.ledger.filter(l => l.kind === 'ap_spent' && l.year === s.year);
  const idle = sum(ids.map(id => s.players[id].apRemaining));
  assert.equal(ap.length + idle, 12);
  return {
    year: s.year, cycle: m.macroState, revenue: m.cityEconomicRevenue, close: a.closingHeat,
    held: s.tiles.filter(t => t.ownerCEO).length,
    maxed: s.tiles.filter(t => t.building && t.building.level === config.buildings[t.building.type].maxLevel).length,
    works: ap.filter(l => ['build', 'upgrade'].includes(l.detail.action)).length,
    bids: ap.filter(l => l.step === 'phase2_submit_bid').length, idle,
    bankDebt: sum(ids.map(id => s.players[id].bankDebt)), budget: s.publishedCityBudget,
    p3SharePct: +(100 * num(s.lastYearEndAntitrust.players.p3.revenueShare)).toFixed(3),
    p3Interest: s.players.p3.qualifyingP2PInterestCollected,
  };
});
console.table(rows);
assert.equal(sum(rows.slice(9).map(r => r.idle)), 21);
assert.equal(sum(rows.slice(9).map(r => r.works)), 3);
const byKind = kind => final.ledger.filter(l => l.kind === kind);
console.log('Backup wins', byKind('auction_won').filter(l => l.detail.round === 2).length);
console.log('Election tallies', byKind('election_resolved').map(l => l.detail.tallies));
console.log('Vetoed', byKind('mayor_decree_vetoed').map(l => l.detail.decreeId));
console.log('Insurance cash flow', sum(final.ledger.filter(l => l.kind.startsWith('insurance_')).map(l => l.cashDelta)));
console.table(final.insurancePolicies.map(({ playerId, purchasedYear, premiumPaid, status }) => ({ playerId, purchasedYear, premiumPaid, status })));
console.table(ends.map(s => ({
  year: s.year, ...Object.fromEntries(ids.map(id => [id, e.computePlayerNetWorth(s, id, s.config).floor])),
})));
console.table(final.finalScoring.rankings.map(({ playerId, cash, propertyValue, prestige, objectiveBonus, legacyScore }) =>
  ({ playerId, cash, propertyValue, prestige, objectiveBonus, legacyScore })));
console.table(ids.map(id => {
  const profit = type => sum(ends.flatMap(s => Object.values(s.lastMarketReport.tiles)
    .filter(t => s.tiles[t.tileIndex].ownerCEO === id && (t.buildingType ?? t.kind) === type)
    .map(t => t.profitP)));
  const cash = kind => sum(byKind(kind).filter(l => l.playerId === id).map(l => l.cashDelta));
  const incomes = Object.fromEntries(['R', 'I', 'C', 'P', 'hub'].map(t => [t, profit(t)]));
  const operating = sum(ends.map(s => s.lastMarketReport.playerCashDeltas[id]));
  assert.equal(operating, sum(Object.values(incomes)));
  return { id, ...incomes, operating, auction: cash('auction_won'), building: cash('construction_contribution'),
    bankInterest: cash('bank_interest_charged'), tax: cash('wealth_tax_paid'), campaign: cash('campaign_funds_paid') };
}));

// Fixed-board comparison. Reapply each market's opening macro conditions before toggling one role.
// Require the original four distributions and city revenues to match before measuring the difference.
const frozen = ends.map(state => {
  const m = state.lastMarketReport;
  const s = { ...state, macroState: m.macroState, isRecession: state.lastAnnualSettlement.wasRecession,
    heat: state.lastAnnualSettlement.openingHeat };
  const base = e.resolveMarket(s);
  assert.deepEqual(base.playerCashDeltas, m.playerCashDeltas);
  assert.equal(base.cityEconomicRevenue, m.cityEconomicRevenue);
  const off = e.resolveMarket({ ...s, players: { ...s.players, p3: { ...s.players.p3, role: null } } });
  const benefit = m.playerCashDeltas.p3 - off.playerCashDeltas.p3;
  const admin = sum(Object.values(off.tiles).filter(t => s.tiles[t.tileIndex].ownerCEO === 'p3').map(t => t.adminFee));
  assert.equal(m.adminRatesPct.p3, 0);
  return { year: s.year, managed: m.adminManagedCounts.p3, benefit, admin, hub: benefit - admin };
});
console.table(frozen);
console.log('Operating advantage by source', ['benefit', 'admin', 'hub'].map(k => sum(frozen.map(r => r[k]))));

// Keep recorded decisions fixed. Each changed run goes through the actual command validator.
// A result that cannot fund an order is reported at that order, never silently repaired.
const variants = {
  recorded: () => {},
  'Y7 Trang $400': (c, y) => {
    if (y === 7 && c.type === 'submit_election_bid' && c.playerId === 'p4') return [{ ...c, campaignSpend: 400 }];
  },
  'Y8 allow R': (c, y) => {
    if (y === 8 && c.decreeId === 'decree-y8-1' && c.playerId === 'p4') return [{ ...c, approve: false }];
  },
  'Y8 skip Linh strike': (c, y) => {
    if (y === 8 && c.action?.kind === 'strike' && c.playerId === 'p2') return [];
  },
  'Y8 skip Trang strike': (c, y) => {
    if (y === 8 && c.action?.kind === 'strike' && c.playerId === 'p4') return [];
  },
  'Y8 no strikes': (c, y) => {
    if (y === 8 && c.action?.kind === 'strike') return [];
  },
  'Y8 bring #5 forward': (c, y) => {
    if (y === 8 && c.type === 'close_veto_window') return [...expand('4U5', y), c];
    if (y === 9 && c.tileIndex === 5) return [];
  },
  'Y8 #5 replaces strike': (c, y) => {
    if (y === 8 && c.action?.kind === 'strike' && c.playerId === 'p4') return expand('4U5', y);
    if (y === 9 && c.tileIndex === 5) return [];
  },
  'Y8 plaintiff votes': (c, y) => {
    if (y === 8 && c.type === 'close_veto_window') return [...expand('3Y1', y), c];
  },
  'Y10 Trang self-vote': (c, y) => {
    if (y === 10 && c.type === 'submit_election_bid' && c.playerId === 'p4') return [{ ...c, candidateId: 'p4' }];
  },
  'Y10 spend $400 each payer': (c, y) => {
    if (y === 10 && c.type === 'submit_election_bid' && c.campaignSpend > 0) return [{ ...c, campaignSpend: 400 }];
  },
  'Y10 veto inspection': (c, y) => {
    if (y === 10 && c.decreeId === 'decree-y10-1' && c.playerId === 'p2') return [{ ...c, approve: true }];
  },
  'Y10 stimulus instead': (c, y) => {
    if (y === 10 && c.decree?.kind === 'inspection') return [{ ...c, decree: { kind: 'stimulus', amount: 500 } }];
  },
  'Y9-12 veto rate cuts': (c, y) => {
    if (y >= 9 && c.type === 'vote_veto' && c.decreeId.endsWith('-2') && c.playerId === 'p2') return [{ ...c, approve: true }];
  },
  'Y10-12 no Khoa security': (c, y) => {
    if (y >= 10 && c.playerId === 'p3' && c.action?.kind === 'security') return [];
  },
  'Y12 allow R': (c, y) => {
    if (y === 12 && c.decreeId === 'decree-y12-1' && c.playerId === 'p4') return [{ ...c, approve: false }];
  },
};

function rerun(change, market = {}) {
  const cfg = { ...config, market: { ...config.market, ...market } };
  let state = e.createGame({ seed: bundle.seed, players, config: cfg });
  let eighth;
  for (const c of commands) {
    for (const action of change(c, state.year) ?? [c]) {
      const res = e.applyCommand(state, action);
      if (!res.ok) return { year: state.year, action: action.type, error: res.error.code,
        p3FreeCash: state.players.p3.cash - state.players.p3.lockedCash };
      state = res.state;
      if (action.type === 'settle_year' && state.year === 8) eighth = state.lastAnnualSettlement;
    }
  }
  e.assertStateInvariants(state);
  const scores = Object.fromEntries(state.finalScoring.rankings.map(p => [p.playerId, p.legacyScore]));
  const election = state.ledger.find(l => l.year === 10 && l.kind === 'election_resolved');
  const heat = state.ledger.find(l => l.year === 8 && l.kind === 'heat_updated');
  return {
    X8: eighth.cityEconomicRevenue, B8: eighth.constructionSpendB, H8: heat.detail.rawNextHeat,
    paid8: eighth.totalInsurancePayout, votes10: Object.values(election.detail.tallies).join('/'),
    ...scores, TrangCash: state.players.p4.cash, budget: state.publishedCityBudget,
  };
}
const branches = Object.fromEntries(Object.entries(variants).map(([name, edit]) => [name, rerun(edit)]));
assert.ok(Object.values(branches).every(result => !result.error));
console.table(branches);
console.table([5, 4].map(free => ({ free, ...rerun(variants.recorded, { adminFreeTilesInfrastructureKing: free }) })));
console.table([7, 6].map(fee => ({ fee, ...rerun(variants.recorded, { infrastructureKingHubBaseFeeNumerator: fee }) })));

const year7Debt = commands.findIndex((c, i) => c.type === 'bank_repay' && c.playerId === 'p1' && snapshots[i].year === 7);
for (const s of snapshots.slice(year7Debt, year7Debt + 2)) {
  const book = sum(s.tiles.filter(t => t.ownerCEO === 'p1' && ['C', 'I'].includes(t.building?.type))
    .map(t => e.computeTileBookValue(t, s.config)));
  console.log('Minh exposure Y7', book, s.players.p1.bankDebt, e.computePlayerInsuranceLimit(s, 'p1', s.config));
}
console.log('Trang before tax, wealth tax and close', final.lastAnnualSettlement.players.p4);
console.log('Event trigger rolls', commands.flatMap((c, i) => i === 11 || c.type === 'advance_next_year'
  ? [e.nextInt(snapshots[i].rngState, 100).value] : []));
assert.ok(ends.every(s => !s.activeEvent));
// Exact enumeration of trigger histories under the design probabilities, independent of event type.
function triggerDistribution(forceThird) {
  const mass = Array(13).fill(0);
  function step(year, dry, count, weight) {
    if (year === 12) { mass[count] += weight; return; }
    const p = forceThird && dry === 2 ? 1 : 0.35;
    step(year + 1, 0, count + 1, weight * p);
    if (p < 1) step(year + 1, dry + 1, count, weight * (1 - p));
  }
  step(0, 0, 0, 1);
  return {
    mean: mass.reduce((total, p, n) => total + n * p, 0),
    zeroPct: 100 * mass[0], fourToSixPct: 100 * (mass[4] + mass[5] + mass[6]),
    overSixPct: 100 * mass.slice(7).reduce((a, b) => a + b, 0),
  };
}
console.table({ independent: triggerDistribution(false), forceThird: triggerDistribution(true) });
console.log('No event in the first seven years (%)', 100 * 0.65 ** 7);
