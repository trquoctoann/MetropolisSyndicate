import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  buildWave07Config, createGame, createReplayBundle, deserializeGameState,
  getCurrentDraftPlayer, previewActions, replayFromBundle, serializeGameState,
} from '../engine/index.ts';

function play(state, cmd) {
  const result = applyCommand(state, cmd);
  assert.ok(result.ok, cmd.type + ' ' + JSON.stringify(result.error));
  assertStateInvariants(result.state);
  return result.state;
}
const tile = (s, pid) => s.tiles.find(t => t.ownerCEO === pid).index;
const settle = s => play(s, { type: 'settle_year' });
const advance = s => play(s, { type: 'advance_next_year' });
const players = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, name: id }));
const noDraft = { eventsEnabled: false, rolesEnabled: false, objectivesEnabled: false };

function start(modules = noDraft, seed = 'codex-07-r2') {
  let s = createGame({ seed, config: buildWave07Config({ modules }), players });
  for (const tileIndex of [1, 2, 5, 6]) {
    s = play(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s), tileIndex });
  }
  return s;
}

function sign(s, type, offers, terms) {
  const proposed = play(s, { type: 'propose_' + type, ...terms });
  return play(proposed, {
    type: 'accept_' + type, playerId: terms.counterpartyId, offerId: proposed[offers].at(-1).id,
  });
}

function lend(s, lenderId, borrowerId, principal, annualInterestRatePct, maturityYear, shareAmount = 0) {
  return sign(s, 'p2p_loan', 'p2pLoanOffers', {
    proposerId: lenderId, counterpartyId: borrowerId, lenderId, borrowerId, principal,
    annualInterestRatePct, maturityYear,
    pledgedCollateral: shareAmount ? [{ tileIndex: tile(s, borrowerId), shareAmount }] : [],
  });
}

function delegate(s, extra = {}) {
  return sign(s, 'ceo_delegation', 'ceoDelegationOffers', {
    proposerId: 'p1', counterpartyId: 'p2', ownerId: 'p1', hiredCeo: 'p2',
    tileIndex: tile(s, 'p1'), expiresYear: 2, fixedSalary: 47, profitSharePct: 15,
    bonusThresholdP: 121, bonusAmount: 27, spendLimit: 150, salaryPaidOnLoss: true, ...extra,
  });
}

function wager(s, stake = 1800, targetYear = 2, condition = { kind: 'city_revenue_gte', threshold: 200 }) {
  return sign(s, 'wager', 'wagerOffers', {
    proposerId: 'p1', counterpartyId: 'p2', stake, targetYear, condition, proposerWinsIfTrue: true,
  });
}

function overheld() {
  const s = play(wager(start()), { type: 'bank_borrow', playerId: 'p1', amount: 100 });
  const result = advance(settle(lend(s, 'p1', 'p3', 500, 0, 4)));
  assert.equal(buildPlayerPrivateState(result, 'p1').freeCash, -11);
  return deserializeGameState(serializeGameState(result));
}

function contract(s, proposerId, funderContribution = 150) {
  return {
    type: 'propose_conditional_construction', proposerId, counterpartyId: proposerId === 'p1' ? 'p4' : 'p1',
    builderPlayerId: 'p1', funderPlayerId: 'p4', tileIndex: tile(s, 'p1'),
    action: 'build', buildingType: 'I', funderContribution,
  };
}

function checkReplay(s) {
  const restored = deserializeGameState(serializeGameState(s));
  assertStateInvariants(restored);
  const replayed = replayFromBundle(createReplayBundle(restored)).finalState;
  assert.deepEqual(replayed.ledger, s.ledger);
  assert.deepEqual(replayed, s);
  return restored;
}

test('W7-R1 | a zero-due loan survives the cash deficit, then matures exactly once', () => {
  let s = play(start(), { type: 'bank_borrow', playerId: 'p2', amount: 100 });
  s = lend(s, 'p1', 'p2', 300, 0, 3, 3000);
  s = lend(s, 'p2', 'p3', s.players.p2.cash, 0, 4);
  for (const year of [1, 2, 3]) {
    s = checkReplay(settle(s));
    assert.equal(s.year, year);
    assert.equal(s.p2pLoans[0].status, year < 3 ? 'active' : 'defaulted_collateral_seized');
    assert.equal(s.ledger.filter(e => e.kind === 'p2p_collateral_seized').length, year < 3 ? 0 : 1);
    if (year < 3) s = advance(s);
  }
});

test('W7-R2 and W7-R5a | changing an off-tile guarantee changes only the signatories’ forecasts and pay', () => {
  const before = start();
  const variants = [37, 83].map(fixedSalary => delegate(before, { fixedSalary }));
  const forecast = (s, id) => previewActions(buildPublicState(s), buildPlayerPrivateState(s, id), []);
  assert.deepEqual(buildPublicState(variants[0]), buildPublicState(variants[1]));
  assert.deepEqual(forecast(variants[0], 'p3'), forecast(variants[1], 'p3'));
  for (const s of variants) {
    const amount = s.tiles[tile(s, 'p1')].ceoDelegation.fixedSalary;
    const settled = checkReplay(settle(s));
    for (const [pid, delta] of [['p1', -amount], ['p2', amount]]) {
      const v = forecast(s, pid);
      assert.equal(v.ok, true);
      assert.equal(v.portfolioImpact.afterReport.playerCashDeltas[pid], delta);
      assert.equal(settled.players[pid].cash - before.players[pid].cash, delta);
    }
    const report = buildPublicState(settled).lastMarketReport;
    assert.equal(report.playerCashDeltas.p1, 0);
    assert.equal(report.playerCashDeltas.p2, 0);
    assert.equal(settled.players.p2.qualifyingManagementFeesEarned, amount);
  }
});

test('W7-R3, W7-R6 and AC17 | overlapping holds, a disconnected seat and a Y12 release', () => {
  let s = start();
  const first = wager(s, 345, 2);
  const second = wager(first, 525, 12, { kind: 'recession_occurs' });
  assert.deepEqual(buildPublicState(s), buildPublicState(second));
  const outsider = state => previewActions(buildPublicState(state), buildPlayerPrivateState(state, 'p4'), []);
  assert.deepEqual(outsider(s), outsider(second));
  s = play(second, { type: 'disconnect_player', playerId: 'p2' });
  for (let y = 1; y <= 12; y++) {
    if (y === 3) s = play(s, { type: 'reconnect_player', playerId: 'p2' });
    if (s.electionPending && !s.electionResolved) s = play(s, { type: 'resolve_election' });
    s = checkReplay(settle(s));
    const held = y === 1 ? 870 : y === 12 ? 0 : 525;
    for (const id of ['p1', 'p2']) assert.equal(s.players[id].lockedCash, held);
    assert.equal(s.escrowHolds.length, y === 1 ? 4 : y === 12 ? 0 : 2);
    if (y < 12) s = advance(s);
  }
  assert.equal(s.phase, 'game_over');
  assert.deepEqual(s.ledger.filter(e => e.kind === 'wager_settled_paid').map(e => [e.year, e.cashDelta]),
    [[2, -345], [12, -525]]);
});

for (const proposer of ['p4', 'p1']) {
  test((proposer === 'p4' ? 'W7-R3a control' : 'W7-R3a') + ' | fully funded I1 proposed by ' + proposer, () => {
    const s = overheld();
    const positive = applyCommand(s, contract(s, 'p1', 149));
    assert.equal(positive.ok, false);
    assert.equal(positive.error.code, 'INSUFFICIENT_FREE_CASH');
    const offer = contract(s, proposer);
    const forecast = previewActions(buildPublicState(s), buildPlayerPrivateState(s, proposer), offer);
    const proposed = play(s, offer);
    assert.equal(forecast.ok, true);
    const accepted = play(proposed, {
      type: 'accept_conditional_construction', playerId: offer.counterpartyId,
      offerId: proposed.conditionalConstructionOffers.at(-1).id,
    });
    assert.equal(accepted.players.p1.lockedCash, 1800);
    assert.equal(accepted.players.p4.lockedCash, 150);
    assert.equal(accepted.players.p1.apRemaining, 2);
    const done = checkReplay(settle(accepted));
    assert.equal(done.tiles[offer.tileIndex].building.type, 'I');
    assert.equal(done.wagers[0].status, 'settled');
    assert.equal(done.escrowHolds.length, 0);
  });
}

const script = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

async function withTable(run) {
  const store = new WebSessionStore({ nowFn: () => 0 });
  const { gameId } = store.createSession({
    seed: 'r2-client', seats: players.map(p => ({ ...p, kind: 'human' })), hotseatPrivacy: true,
    modules: { rolesEnabled: true, objectivesEnabled: false, eventsEnabled: false },
  });
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1' });
  try {
    const api = async (path, data) => {
      const res = await fetch(server.url + '/api/games/' + gameId + path, data ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      } : {});
      const body = await res.json();
      assert.equal(res.status, 200, JSON.stringify(body.error));
      return body.view;
    };
    const get = id => api('/view?viewer=' + id);
    const send = command => api('/command', { viewerId: command.playerId ?? command.proposerId, command });
    const roles = { p1: 'builder', p2: 'banker', p3: 'media_mogul', p4: 'infrastructure_king' };
    let pub = (await get('p1')).publicState;
    for (const tileIndex of [1, 2, 5, 6]) {
      pub = (await send({
        type: 'year0_draft_land', playerId: pub.draftOrder[pub.draftCursor], tileIndex,
      })).publicState;
    }
    for (const playerId of pub.roleDraftOrder) {
      pub = (await send({ type: 'year0_select_role', playerId, role: roles[playerId] })).publicState;
    }
    assert.equal(pub.phase, 'phase2_negotiation');
    await run({ get, send, pub, url: server.url });
  } finally {
    await server.close();
  }
}

// Reflect the submitted form's input values and selected options on each DOM replacement.
// The real delegated change listener and submit handler run against a local HTTP table.
function desk(view, url) {
  const nodes = new Map();
  const requests = [];
  function readForm(html) {
    for (const [, id, attrs] of html.matchAll(/<input id="((?:p2p|misc)-[^"]+)"([^>]*)>/g)) {
      el(id).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
    }
    for (const [, id, options] of html.matchAll(/<select id="((?:p2p|misc)-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
      const items = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
      el(id).value = (items.find(item => item[2].includes('selected')) ?? items[0])?.[1] ?? '';
    }
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, events: {}, value: '', style: {}, children: [], dataset: {},
      set innerHTML(html) {
        this.html = html;
        if (id === 'p2p-loan-panel' || id === 'advanced-contracts-panel') readForm(html);
      },
      get innerHTML() { return this.html ?? ''; },
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      addEventListener(type, listener) { this.events[type] = listener; },
      appendChild(child) { this.children.push(child); }, querySelectorAll: () => [],
      remove() {}, insertBefore() {}, replaceChildren() {},
    });
    return nodes.get(id);
  }
  const context = {
    view, document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
    setTimeout() {}, setInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      if (!path.endsWith('/command')) return { json: async () => ({ sessions: [] }) };
      requests.push(JSON.parse(opts.body).command);
      const res = await fetch(url + path, opts);
      assert.equal(res.status, 200, 'HTTP response for ' + requests.at(-1).type);
      return res;
    },
  };
  vm.runInNewContext(script + '\napplyViewPayload(view); globalThis.act = handleDeskAction;', context);
  function change(id, value) {
    const target = el(id);
    target.value = String(value);
    el('.desk-column').events.change({ target });
  }
  async function submit(action) {
    await context.act({ dataset: { action } });
    return requests.at(-1);
  }
  return { el, change, submit };
}

for (const termsFirst of [false, true]) {
  const group = termsFirst ? 'W7-R8a' : 'W7-R8a control';
  test(group + ' | the loan reaching p2 should not depend on field order', () =>
    withTable(async ({ get, pub, url }) => {
      const d = desk(await get('p1'), url);
      const collateral = () => d.change('p2p-collat-tile', tile(pub, 'p2'));
      if (!termsFirst) collateral();
      d.change('p2p-principal', 550);
      d.change('p2p-rate', 0);
      d.change('p2p-maturity', 8);
      if (termsFirst) collateral();
      d.change('p2p-collat-shares', 1500);
      await d.submit('propose-p2p');
      const offers = (await get('p2')).privateState.ownP2PLoanOffers;
      assert.equal(offers.length, 1);
      const o = offers[0];
      assert.deepEqual(o.pledgedCollateral, [{ tileIndex: tile(pub, 'p2'), shareAmount: 1500 }]);
      assert.deepEqual([o.principal, o.annualInterestRatePct, o.maturityYear], [550, 0, 8]);
    }));

  test(group + ' | the wager reaching p2 should not depend on field order', () =>
    withTable(async ({ get, url }) => {
      const d = desk(await get('p1'), url);
      d.change('misc-kind', 'wager');
      const kind = () => d.change('misc-param-c', 'city_revenue_gte');
      if (!termsFirst) kind();
      d.change('misc-year', 6);
      d.change('misc-param-a', 270);
      d.change('misc-param-b', 180);
      if (termsFirst) kind();
      d.change('misc-direction', 'false');
      await d.submit('propose-misc-contract');
      const o = (await get('p2')).privateState.ownWagerOffers[0];
      assert.equal(o.condition.kind, 'city_revenue_gte');
      assert.equal(o.proposerWinsIfTrue, false);
      assert.deepEqual([o.targetYear, o.stake, o.condition.threshold], [6, 270, 180]);
    }));
}

test('W7-R8a | changing a pledge subtype preserves the consideration, penalty and year', () =>
  withTable(async ({ get, url }) => {
    const d = desk(await get('p1'), url);
    d.change('misc-kind', 'political_pledge');
    d.change('misc-year', 7);
    d.change('misc-param-a', 25);
    d.change('misc-param-b', 80);
    d.change('misc-param-c', 'vote_election_for');
    d.change('misc-target', 'p3');
    await d.submit('propose-misc-contract');
    const o = (await get('p2')).privateState.ownPoliticalPledgeOffers[0];
    assert.deepEqual(o.commitment, { kind: 'vote_election_for', candidateId: 'p3' });
    assert.deepEqual([o.targetYear, o.consideration, o.breachPenaltyCash], [7, 25, 80]);
  }));

for (const selected of [false, true]) {
  test('W7-R8b' + (selected ? '' : ' control') + ' | blank share quantity with ' +
    (selected ? 'a selected collateral tile' : 'explicitly unsecured lending'), () =>
    withTable(async ({ get, pub, url }) => {
      const d = desk(await get('p1'), url);
      d.change('p2p-collat-tile', selected ? tile(pub, 'p2') : '');
      d.change('p2p-collat-shares', '');
      const sent = await d.submit('propose-p2p');
      const incoming = (await get('p2')).privateState.ownP2PLoanOffers;
      if (selected) {
        assert.equal(incoming.length, 0, 'Incomplete collateral created an offer with ' +
          JSON.stringify(incoming[0]?.pledgedCollateral));
        assert.equal(sent, undefined);
      } else {
        assert.equal(incoming.length, 1);
        assert.deepEqual(incoming[0].pledgedCollateral, []);
      }
    }));
}

for (const [field, raw] of [['misc-target', '5x'], ['misc-param-b', '150.99'], ['misc-param-a', '2e2']]) {
  test('W7-R8b | reject or preserve the whole value of ' + field + ' = ' + raw, () =>
    withTable(async ({ get, url }) => {
      const d = desk(await get('p1'), url);
      d.change('misc-kind', 'wager');
      d.change('misc-param-c', 'tile_profit_gte');
      d.change('misc-target', '5');
      d.change('misc-param-a', 200);
      d.change('misc-param-b', 150);
      d.change(field, raw);
      const sent = await d.submit('propose-misc-contract');
      const offers = (await get('p2')).privateState.ownWagerOffers;
      if (raw === '2e2' && sent) {
        assert.equal(offers[0].stake, 200);
      } else {
        assert.equal(offers.length, 0, 'Invalid term became ' + JSON.stringify(offers[0]?.condition));
        assert.equal(sent, undefined);
      }
    }));
}

test('W7-R6 and AC16 | private wager holds do not affect an incoming loan forecast, but do affect acceptance', () => {
  const base = play(start(), {
    type: 'propose_p2p_loan', proposerId: 'p1', counterpartyId: 'p4', lenderId: 'p1',
    borrowerId: 'p4', principal: 600, annualInterestRatePct: 0, maturityYear: 3, pledgedCollateral: [],
  });
  const encumbered = wager(base);
  const cmd = { type: 'accept_p2p_loan', playerId: 'p4', offerId: base.p2pLoanOffers[0].id };
  const preview = s => previewActions(buildPublicState(s), buildPlayerPrivateState(s, 'p4'), cmd);
  const prediction = preview(base);
  assert.equal(prediction.ok, true);
  assert.deepEqual(preview(encumbered), prediction);
  assert.equal(prediction.projectedFreeCash, 2800);
  assert.equal(play(base, cmd).players.p4.cash, 2800);
  const rejected = applyCommand(encumbered, cmd);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'INSUFFICIENT_FREE_CASH');
  assert.deepEqual(rejected.state, encumbered);
});

test('W7-R8 | a valid negative vote reaches the intended seat and can be signed unchanged', () =>
  withTable(async ({ get, send, url }) => {
    const d = desk(await get('p1'), url);
    d.change('misc-kind', 'political_pledge');
    d.change('misc-param-c', 'vote_no_confidence');
    d.change('misc-direction', 'false');
    d.change('misc-counterparty', 'p4');
    d.change('misc-year', 6);
    d.change('misc-param-a', 33);
    d.change('misc-param-b', 85);
    await d.submit('propose-misc-contract');
    assert.equal((await get('p2')).privateState.ownPoliticalPledgeOffers.length, 0);
    const o = (await get('p4')).privateState.ownPoliticalPledgeOffers[0];
    assert.deepEqual(o.commitment, { kind: 'vote_no_confidence', approve: false });
    const v = await send({ type: 'accept_political_pledge', playerId: 'p4', offerId: o.id });
    const agreement = v.privateState.ownPoliticalPledges[0];
    assert.deepEqual(agreement.commitment, o.commitment);
    assert.deepEqual([agreement.targetYear, agreement.consideration, agreement.breachPenaltyCash], [6, 33, 85]);
  }));
