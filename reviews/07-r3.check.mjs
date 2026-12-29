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

function start(modules = noDraft, seed = 'codex-07-r3') {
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


function heldAfterLoss() {
  const s = start();
  const t = tile(s, 'p1');
  const held = sign(s, 'wager', 'wagerOffers', {
    proposerId: 'p1', counterpartyId: 'p2', stake: 2200, targetYear: 7,
    condition: { kind: 'city_revenue_gte', threshold: 0 }, proposerWinsIfTrue: true,
  });
  const hired = sign(held, 'ceo_delegation', 'ceoDelegationOffers', {
    proposerId: 'p1', counterpartyId: 'p3', ownerId: 'p1', hiredCeo: 'p3', tileIndex: t,
    expiresYear: 1, fixedSalary: 42, profitSharePct: 0, spendLimit: 0, salaryPaidOnLoss: true,
  });
  const y2 = advance(deserializeGameState(serializeGameState(settle(hired))));
  assert.equal(y2.tiles[t].actingCEO, 'p1');
  assert.equal(buildPlayerPrivateState(y2, 'p1').freeCash, -42);
  return y2;
}

function funded(s, proposerId, amount) {
  return {
    type: 'propose_conditional_construction', proposerId, counterpartyId: proposerId === 'p1' ? 'p4' : 'p1',
    tileIndex: tile(s, 'p1'), builderPlayerId: 'p1', funderPlayerId: 'p4',
    action: 'build', buildingType: 'R', funderContribution: amount,
  };
}

test('W7-R3a | after a salary shortfall both directions reserve the same $200 and reach the same ownership', () => {
  const base = heldAfterLoss();
  const outcomes = ['p1', 'p4'].map(id => {
    const cmd = funded(base, id, 200);
    const proposed = play(base, cmd);
    const accept = {
      type: 'accept_conditional_construction', playerId: cmd.counterpartyId,
      offerId: proposed.conditionalConstructionOffers.at(-1).id,
    };
    const v = previewActions(buildPublicState(proposed), buildPlayerPrivateState(proposed, accept.playerId), accept);
    assert.equal(v.ok, true, JSON.stringify(v.error));
    const signed = play(proposed, accept);
    assert.equal(signed.players.p1.apRemaining, 2);
    assert.equal(signed.players.p1.lockedCash, 2200);
    assert.equal(signed.players.p4.lockedCash, 200);
    const r = settle(signed);
    assert.equal(r.tiles[cmd.tileIndex].building.type, 'R');
    assert.equal(r.players.p4.lockedCash, 0);
    assert.equal(r.players.p1.lockedCash, 2200);
    assert.deepEqual(replayFromBundle(createReplayBundle(r)).finalState, r);
    return [r.players.p1.cash, r.players.p4.cash, r.tiles[cmd.tileIndex].shares];
  });
  assert.deepEqual(outcomes[0], outcomes[1]);
});

test('W7-R3a | a $1 shortfall still blocks the builder at proposal or acceptance with no mutation', () => {
  const base = heldAfterLoss();
  const incoming = play(base, funded(base, 'p4', 199));
  for (const [s, cmd] of [
    [base, funded(base, 'p1', 199)],
    [incoming, { type: 'accept_conditional_construction', playerId: 'p1',
      offerId: incoming.conditionalConstructionOffers.at(-1).id }],
  ]) {
    const before = serializeGameState(s);
    const r = applyCommand(s, cmd);
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'INSUFFICIENT_FREE_CASH');
    assert.equal(serializeGameState(r.state), before);
  }
});

const script = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

async function withTable(run) {
  const store = new WebSessionStore({ nowFn: () => 0 });
  const { gameId } = store.createSession({
    seed: 'r3-client', seats: players.map(p => ({ ...p, kind: 'human' })), hotseatPrivacy: true,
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
    for (const [, id, attrs] of html.matchAll(/<input id="((?:p2p|misc|trade|contract|supply|del)-[^"]+)"([^>]*)>/g)) {
      el(id).checked = /\bchecked\b/.test(attrs);
      el(id).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
    }
    for (const [, id, options] of html.matchAll(/<select id="((?:p2p|misc|trade|contract|supply|del)-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
      const items = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
      el(id).value = (items.find(item => item[2].includes('selected')) ?? items[0])?.[1] ?? '';
    }
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, events: {}, value: '', style: {}, children: [], dataset: {},
      set innerHTML(html) {
        this.html = html;
        if (['direct-trade-panel', 'conditional-contract-panel', 'p2p-loan-panel', 'advanced-contracts-panel'].includes(id)) readForm(html);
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
  function change(id, value, commit = true) {
    const target = el(id);
    if (typeof value === 'boolean') target.checked = value;
    else target.value = String(value);
    const listeners = el('.desk-column').events;
    listeners.input({ target });
    if (commit) listeners.change({ target });
  }
  async function submit(action, extra = {}) {
    const count = requests.length;
    await context.act({ dataset: { action, ...extra } });
    return requests[count];
  }
  return { el, change, submit };
}

test('W7-R8a | input-only edits, repeated selector changes and zero values survive on a single desk', () =>
  withTable(async ({ get, pub, url }) => {
    const d = desk(await get('p1'), url);
    d.change('p2p-role', 'borrower');
    d.change('p2p-principal', 555, false);
    d.change('p2p-rate', 0, false);
    d.change('p2p-maturity', 12, false);
    d.change('p2p-collat-shares', 10000, false);
    d.change('p2p-collat-tile', tile(pub, 'p1'));
    d.change('p2p-counterparty', 'p4');
    d.change('misc-kind', 'wager');
    d.change('misc-param-c', 'tile_profit_gte');
    await d.submit('propose-p2p');
    const o = (await get('p4')).privateState.ownP2PLoanOffers[0];
    assert.deepEqual([o.lenderId, o.borrowerId, o.principal, o.annualInterestRatePct, o.maturityYear],
      ['p4', 'p1', 555, 0, 12]);
    assert.deepEqual(o.pledgedCollateral, [{ tileIndex: tile(pub, 'p1'), shareAmount: 10000 }]);
    assert.equal((await get('p2')).privateState.ownP2PLoanOffers.length, 0);
  }));

test('W7-R8a | a separate CEO form retains its terms, then current management controls termination', () =>
  withTable(async ({ get, send, pub, url }) => {
    const d = desk(await get('p1'), url);
    const t = tile(pub, 'p1');
    for (const [name, value] of Object.entries({
      'hired-ceo': 'p2', tile: t, expires: 9, salary: 71, 'profit-pct': 12,
      'spend-limit': 0, 'bonus-thresh': 100, 'bonus-amt': 44, 'salary-loss': true,
    })) d.change('del-' + name, value);
    d.change('misc-kind', 'political_pledge');
    d.change('p2p-counterparty', 'p4');
    await d.submit('propose-delegation');
    const o = (await get('p2')).privateState.ownCeoDelegationOffers[0];
    assert.deepEqual([o.tileIndex, o.expiresYear, o.fixedSalary, o.profitShareNumerator,
      o.spendLimit, o.bonusThresholdP, o.bonusAmount, o.salaryPaidOnLoss], [t, 9, 71, 12, 0, 100, 44, true]);
    await send({ type: 'accept_ceo_delegation', offerId: o.id, playerId: 'p2' });
    const trade = await send({
      type: 'propose_direct_trade', proposerId: 'p1', counterpartyId: 'p3', sellerId: 'p1',
      buyerId: 'p3', tileIndex: t, shareAmount: 6000, cashPrice: 200,
    });
    await send({ type: 'accept_direct_trade', playerId: 'p3',
      offerId: trade.privateState.ownDirectTradeOffers[0].id });
    for (const { id } of players) {
      const v = await get(id);
      assert.equal(v.publicState.tiles[t].ownerCEO, 'p3');
      const html = desk(v, url).el('advanced-contracts-panel').innerHTML;
      assert.equal(html.includes('data-action="terminate-delegation"'), ['p2', 'p3'].includes(id), id);
      if (id === 'p4') assert.equal(v.privateState.ownActiveCeoDelegations.length, 0);
    }
    const after = await send({ type: 'terminate_ceo_delegation', playerId: 'p3', tileIndex: t });
    assert.equal(after.publicState.tiles[t].actingCEO, 'p3');
  }));

test('W7-R8b | invalid collateral, maturity and percent survive redraw as invalid, then allow correction', () =>
  withTable(async ({ get, pub, url }) => {
    const d = desk(await get('p1'), url);
    d.change('p2p-collat-tile', tile(pub, 'p2'));
    for (const [key, invalid, valid] of [
      ['collat-shares', '9007199254740992', 1], ['rate', 101, 0],
      ['principal', '1e3', 400], ['maturity', 13, 12],
    ]) {
      d.change('p2p-' + key, invalid);
      d.change('misc-kind', 'wager');
      assert.equal(await d.submit('propose-p2p'), undefined, key);
      d.change('p2p-' + key, valid);
    }
    assert.equal((await get('p2')).privateState.ownP2PLoanOffers.length, 0);
    await d.submit('propose-p2p');
    const offers = (await get('p2')).privateState.ownP2PLoanOffers;
    assert.equal(offers.length, 1);
    assert.equal(offers[0].pledgedCollateral[0].shareAmount, 1);
  }));

for (const switchRecipient of [false, true]) {
  test('W7-R8c' + (switchRecipient ? '' : ' control') + ' | returning to a private wager after editing a pledge', () =>
    withTable(async ({ get, send, url }) => {
      const d = desk(await get('p1'), url);
      d.change('misc-kind', 'wager');
      d.change('misc-counterparty', 'p4');
      d.change('misc-year', 9);
      d.change('misc-param-a', 785);
      d.change('misc-param-c', 'city_revenue_gte');
      d.change('misc-param-b', 101);
      d.change('misc-kind', 'political_pledge');
      if (switchRecipient) d.change('misc-counterparty', 'p3');
      d.change('misc-year', 7);
      d.change('misc-param-c', 'vote_no_confidence');
      d.change('misc-direction', 'false');
      d.change('misc-param-a', 35);
      d.change('misc-param-b', 40);
      d.change('misc-kind', 'wager');
      const shown = d.el('misc-counterparty').value;
      const sent = await d.submit('propose-misc-contract');
      const inbox = async id => (await get(id)).privateState.ownWagerOffers;
      if (!sent && switchRecipient) {
        // A cleared recipient requiring a deliberate choice also avoids misdelivery.
        assert.equal(shown, '');
        assert.equal((await inbox('p3')).length + (await inbox('p4')).length, 0);
        return;
      }
      const p3 = await inbox('p3'), p4 = await inbox('p4');
      assert.equal(p3.length + p4.length, 1);
      const o = (p3[0] ?? p4[0]);
      assert.deepEqual([o.stake, o.targetYear, o.condition.threshold], [785, 9, 101]);
      const receiver = p3.length ? 'p3' : 'p4';
      const signed = await send({ type: 'accept_wager', playerId: receiver, offerId: o.id });
      assert.equal(signed.privateState.lockedCash, 785);
      assert.equal((await get('p1')).privateState.lockedCash, 785);
      assert.deepEqual([shown, sent.counterpartyId, p3.length, p4.length, receiver], ['p4', 'p4', 0, 1, 'p4']);
    }));
}

for (const kind of ['vote_election_for', 'not_file_covert_against']) {
  for (const explicit of [true, false]) {
    test('W7-R8d' + (explicit ? ' control' : '') + ' | ' + kind + (explicit ? ' with a visible target' : ' after a target reset'), () =>
      withTable(async ({ get, send, url }) => {
        const d = desk(await get('p1'), url);
        d.change('misc-kind', 'political_pledge');
        d.change('misc-counterparty', 'p3');
        d.change('misc-param-c', 'issue_decree');
        d.change('misc-target', 'inspection');
        d.change('misc-param-c', kind);
        if (explicit) d.change('misc-target', 'p4');
        const shown = d.el('misc-target').value;
        assert.notEqual(shown, 'inspection');
        if (explicit) assert.equal(shown, 'p4');
        const cmd = await d.submit('propose-misc-contract');
        const offers = (await get('p3')).privateState.ownPoliticalPledgeOffers;
        if (!shown) {
          assert.deepEqual(offers.map(o => o.commitment), [], 'Empty field generated ' + JSON.stringify(cmd?.commitment));
          assert.equal(cmd, undefined);
          return;
        }
        assert.equal(offers.length, 1);
        const o = offers[0];
        const signed = await send({ type: 'accept_political_pledge', playerId: 'p3', offerId: o.id });
        const c = signed.privateState.ownPoliticalPledges[0].commitment;
        assert.equal(c.kind, kind);
        assert.equal(c.candidateId ?? c.targetPlayerId, explicit ? 'p4' : shown);
      }));
  }
}
