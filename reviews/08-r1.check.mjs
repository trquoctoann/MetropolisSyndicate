import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';
import {
  applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  buildWave07Config, buildWave08Config, createGame, createReplayBundle, deserializeGameState,
  getCurrentDraftPlayer, replayFromBundle, serializeGameState,
} from '../engine/index.ts';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const seats = ['Alice', 'Bob', 'Clara', 'Devon'].map((name, i) => ({ id: 'p' + (i + 1), name, kind: 'human' }));
const modules = { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false };

async function room(run, play = true, develop = false) {
  const store = new WebSessionStore({ nowFn: () => 1000 });
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  const url = server.url;
  const credentials = new Map();
  async function api(path, id, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (id) headers['X-Seat-Token'] = credentials.get(id);
    const res = await fetch(url + path, {
      headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    const result = await res.json();
    assert.ok(res.ok && result.ok, path + ' ' + result.error?.code);
    return result;
  }
  try {
    const { created } = await api('/api/games', null, { mode: 'multiplayer', seats, modules, seed: 'r1-live' });
    const { gameId, roomCode } = created;
    const path = '/api/games/' + gameId;
    credentials.set('p1', created.seatToken);
    const get = async id => (await api(path + '/view?viewer=' + id, id)).view;
    const post = async (id, action, data) =>
      (await api(path + '/' + action, id, { viewerId: id, ...data })).view;
    const ready = (id, value = true) => post(id, 'ready', { ready: value });
    if (play) {
      for (const { id } of seats.slice(1)) {
        const { joined } = await api('/api/rooms/' + roomCode + '/join', null, { seatId: id });
        credentials.set(id, joined.seatToken);
      }
      const draft = (await get('p1')).publicState.draftOrder;
      const plots = { p1: 1, p2: 2, p3: 5, p4: 6 };
      for (const tileIndex of draft.map(id => plots[id])) {
        const s = (await get('p1')).publicState;
        const playerId = s.draftOrder[s.draftCursor];
        await post(playerId, 'command', { command: { type: 'year0_draft_land', playerId, tileIndex } });
      }
      assert.equal((await get('p1')).clock.stage, 'phase2_negotiation');
      if (develop) {
        for (const tileIndex of [1, 2]) {
          const playerId = 'p' + tileIndex;
          await post(playerId, 'command', { command: {
            type: 'submit_construction', playerId, tileIndex, action: 'build', buildingType: 'R',
          } });
        }
        for (const expected of ['settle_year', 'advance_next_year']) {
          for (const { id } of seats) await ready(id);
          assert.equal(store.advanceStage(gameId).executedCommand, expected);
        }
      }
    }
    const claim = seatId => api('/api/rooms/' + roomCode + '/join', null, { seatId });
    await run({ get, post, ready, url, gameId, roomCode, claim, host: created.seatToken });
  } finally {
    await server.close();
  }
}

// Execute the shipped client with fresh input/select nodes on every relevant panel replacement.
// The transport delivers real state frames one at a time so races have deterministic ordering.
function client(url) {
  const nodes = new Map();
  const fields = new Map();
  const incoming = [];
  const sent = [];
  let blocked = null;

  function redraw(panel, html) {
    for (const key of fields.get(panel) ?? []) nodes.delete(key);
    const keys = [];
    for (const [, key, attrs] of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
      keys.push(key);
      el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
    }
    for (const [, key, choices] of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
      keys.push(key);
      const options = [...choices.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
      el(key).value = (options.find(o => o[2].includes('selected')) ?? options[0])?.[1] ?? '';
    }
    fields.set(panel, keys);
  }
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, events: {}, value: '', style: {}, children: [], dataset: {},
      set innerHTML(html) {
        this.html = html;
        if (['banking-panel', 'tile-actions-card', 'chat-panel', 'covert-panel'].includes(id)) redraw(id, html);
      },
      get innerHTML() { return this.html ?? ''; },
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      addEventListener(type, listener) { this.events[type] = listener; },
      appendChild(child) { this.children.push(child); }, querySelectorAll: () => [],
      remove() {}, insertBefore() {}, replaceChildren() {},
    });
    return nodes.get(id);
  }
  class Stream {
    constructor(path) {
      this.request = fetch(url + path);
      this.buf = '';
      this.decoder = new TextDecoder();
      incoming.push(this);
    }
    addEventListener(key, listener) { this[key] = listener; }
    close() { this.reader?.cancel().catch(() => {}); }
    async next() {
      if (!this.reader) {
        const res = await this.request;
        assert.equal(res.status, 200);
        this.reader = res.body.getReader();
        this.onopen();
      }
      for (;;) {
        const end = this.buf.indexOf('\n\n');
        if (end === -1) {
          const chunk = await this.reader.read();
          assert.ok(!chunk.done, 'SSE closed before next state');
          this.buf += this.decoder.decode(chunk.value, { stream: true });
          continue;
        }
        const event = this.buf.slice(0, end);
        this.buf = this.buf.slice(end + 2);
        if (!event.includes('event: state')) continue;
        const data = event.match(/^data: (.+)$/m)[1];
        this.state({ data });
        return JSON.parse(data);
      }
    }
  }
  const context = {
    document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
    EventSource: Stream, setTimeout() {}, setInterval() {}, clearInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      if (path === '/api/games' && !opts?.body) return { json: async () => ({ ok: true, games: [] }) };
      const res = await fetch(url + path, opts);
      const data = await res.json();
      if (path.endsWith('/command')) sent.push(JSON.parse(opts.body).command);
      if (blocked && path.endsWith(blocked.suffix)) {
        const delay = blocked;
        blocked = null;
        delay.received.resolve(data.view);
        await delay.release.promise;
      }
      return { status: res.status, json: async () => data };
    },
  };
  vm.runInNewContext(app + '\nObject.assign(globalThis, { state: appState, act: handleDeskAction,' +
    ' rejoin: rejoinMultiplayerRoom, join: joinMultiplayerRoom, refresh: refreshCurrentView });', context);
  function edit(id, value) {
    const target = el(id);
    target.value = String(value);
    const listeners = el('.desk-column').events;
    listeners.input({ target });
    listeners.change({ target });
  }
  function delay(suffix) {
    blocked = { suffix, received: Promise.withResolvers(), release: Promise.withResolvers() };
    return blocked;
  }
  const act = action => context.act({ dataset: { action } });
  const click = id => el(id).events.click();
  const next = () => incoming.at(-1).next();
  return { el, edit, click, next, sent, act, delay, state: context.state,
    join: context.join, rejoin: context.rejoin, refresh: context.refresh };
}

function live(run, develop = false) {
  return room(async fixture => {
    const d = client(fixture.url);
    await d.rejoin(fixture.roomCode, fixture.host);
    const initial = await d.next();
    assert.equal(initial.viewerId, 'p1');
    if (!develop) assert.equal(initial.privateState.cash, 2200);
    await run(d, fixture);
  }, true, develop);
}

async function remoteReady(d, { ready }) {
  await ready('p2');
  const frame = await d.next();
  assert.equal(frame.seats.find(s => s.id === 'p2').ready, true);
  assert.equal(d.state.view.revision, frame.revision);
}

for (const push of [false, true]) {
  test('W8-R1a | borrow $137 ' + (push ? 'after p2 marks Ready' : 'without a remote action'), () =>
    live(async (d, f) => {
      d.edit('bank-amount', 137);
      if (push) await remoteReady(d, f);
      const visible = d.el('bank-amount').value;
      await d.act('bank-borrow');
      const { cash, bankDebt } = (await f.get('p1')).privateState;
      assert.deepEqual([visible, d.sent[0]?.amount, cash, bankDebt], ['137', 137, 2337, 137]);
    }));
}

for (const push of [false, true]) {
  const condition = push ? 'after p2 marks Ready' : 'without a remote action';
  test('W8-R1b | preserve primary and backup bids ' + condition, () =>
    live(async (d, f) => {
      d.state.selectedTileIndex = 3;
      await d.refresh();
      assert.match(d.el('tile-actions-card').innerHTML, /input-primary-bid/);
      d.edit('input-primary-bid', 370);
      d.edit('input-backup-tile', 7);
      d.edit('input-backup-bid', 390);
      if (push) await remoteReady(d, f);
      await d.act('submit-sealed-bid');
      const cmd = d.sent[0];
      const held = (await f.get('p1')).privateState.lockedCash;
      assert.deepEqual([cmd?.primaryTile, cmd?.primaryBid, cmd?.backupTile, cmd?.backupBid, held],
        [3, 370, 7, 390, 390]);
    }));

  test('W8-R1c | keep a DM private ' + condition, () =>
    live(async (d, f) => {
      d.edit('chat-recipient', 'p3');
      d.edit('chat-input', 'Unsent terms');
      if (push) await remoteReady(d, f);
      const previous = [d.el('chat-recipient').value, d.el('chat-input').value];
      d.edit('chat-input', 'Synthetic offer');
      await d.act('send-chat');
      const inboxes = await Promise.all(['p2', 'p3', 'p4'].map(async id => (await f.get(id)).chatMessages.length));
      assert.deepEqual({ previous, inboxes }, { previous: ['p3', 'Unsent terms'], inboxes: [0, 1, 0] });
    }));

  test('W8-R1d | keep the chosen security target ' + condition, () =>
    live(async (d, f) => {
      const tileIndex = 2;
      await f.post('p2', 'command', { command: {
        type: 'propose_ceo_delegation', proposerId: 'p2', ownerId: 'p2', counterpartyId: 'p1',
        hiredCeo: 'p1', tileIndex, fixedSalary: 53, profitSharePct: 10, expiresYear: 4, spendLimit: 200,
      } });
      const offerId = (await d.next()).privateState.ownCeoDelegationOffers[0].id;
      await f.post('p1', 'command', { command: { type: 'accept_ceo_delegation', playerId: 'p1', offerId } });
      const before = await d.next();
      for (const t of [1, 2]) assert.equal(before.publicState.tiles[t].actingCEO, 'p1');
      d.edit('covert-kind', 'security');
      d.edit('covert-target', 2);
      if (push) await remoteReady(d, f);
      await d.act('submit-covert');
      const p = (await f.get('p1')).privateState;
      assert.deepEqual([d.sent[0]?.action.tileIndex, p.ownCovertOrders[0]?.action.tileIndex,
        p.lockedCash, p.apRemaining], [2, 2, 150, 2]);
    }, true));
}

test('W8-R2 | a delayed Ready response must not overwrite a newer live offer', () =>
  live(async (d, f) => {
    const gate = d.delay('/ready');
    const inFlight = d.click('btn-toggle-ready');
    const older = await gate.received.promise;
    assert.equal((await d.next()).revision, older.revision);
    await f.post('p2', 'command', { command: {
      type: 'propose_wager', proposerId: 'p2', counterpartyId: 'p1', stake: 444,
      condition: { kind: 'city_revenue_gte', threshold: 500 }, targetYear: 2, proposerWinsIfTrue: true,
    } });
    const fresh = await d.next();
    assert.ok(fresh.revision > older.revision);
    const offers = () => Array.from(d.state.view.privateState.ownWagerOffers, o => o.stake);
    assert.deepEqual(offers(), [444]);
    gate.release.resolve();
    await inFlight;
    assert.equal((await f.get('p1')).privateState.ownWagerOffers.length, 1);
    assert.deepEqual([d.state.view.revision, offers()], [fresh.revision, [444]]);
  }));

test('W8-R2 | delayed refresh cannot roll back live cash after a loan', () =>
  live(async (d, f) => {
    const gate = d.delay('/view?viewer=p1');
    const pending = d.refresh();
    const old = await gate.received.promise;
    d.edit('bank-amount', 150);
    await d.act('bank-borrow');
    const fresh = await d.next();
    assert.ok(fresh.revision > old.revision);
    assert.equal(d.state.view.privateState.cash, 2350);
    gate.release.resolve();
    await pending;
    assert.equal((await f.get('p1')).privateState.cash, 2350);
    assert.deepEqual([d.state.view.revision, d.state.view.privateState.cash], [fresh.revision, 2350]);
  }));

test('W8-R3 | clear the reconnect field after returning to the lobby', () =>
  room(async ({ url, host, roomCode }) => {
    const d = client(url);
    d.el('join-room-code').value = roomCode;
    d.el('rejoin-seat-token').value = host;
    const gate = d.delay('/rejoin');
    d.click('btn-rejoin-room');
    const view = await gate.received.promise;
    assert.equal(view.viewerId, 'p1');
    gate.release.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(d.state.view.viewerId, 'p1');
    await d.next();
    d.click('btn-back-lobby');
    assert.equal(d.state.view, null);
    assert.equal(d.state.seatToken === null, true);
    assert.equal(d.el('rejoin-seat-token').value.length === 0, true, 'Reconnect field is still populated');
  }, false));

test('W8-R4 control | game ID resolves over HTTP and lowercase room code works in the client', () =>
  room(async ({ url, roomCode, gameId, host }) => {
    const guest = client(url);
    await guest.join(roomCode.toLowerCase(), 'Tess');
    assert.equal((await guest.next()).viewerId, 'p2');
    const owner = client(url);
    await owner.rejoin(roomCode.toLowerCase(), host);
    assert.equal((await owner.next()).viewerId, 'p1');
    const res = await fetch(url + '/api/rooms/' + gameId);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).room.gameId, gameId);
  }, false));

for (const action of ['join', 'rejoin']) {
  test('W8-R4 | ' + action + ' with the game ID printed in the lobby', () =>
    room(async ({ url, gameId, host }) => {
      const d = client(url);
      if (action === 'join') await d.join(gameId, 'Bao');
      else await d.rejoin(gameId, host);
      assert.deepEqual([d.state.gameId, d.state.viewerId], [gameId, action === 'join' ? 'p2' : 'p1']);
      await d.next();
    }, false));
}

test('W8-R5 | the joined display name identifies the same seat in the roster and DM menu', () =>
  room(async ({ url, get, roomCode, host: credential }) => {
    const d = client(url);
    await d.join(roomCode, 'Bao');
    assert.equal((await d.next()).viewerId, 'p2');
    const host = await get('p1');
    assert.equal(host.seats.find(s => s.id === 'p2').name, 'Bao');
    const ui = client(url);
    await ui.rejoin(roomCode, credential);
    await ui.next();
    const menu = ui.el('chat-panel').innerHTML;
    const label = menu.match(/Private DM → (.*?) \(p2\)/)?.[1];
    assert.equal(label, 'Bao');
  }, false));

test('W8-R6 control | a single Join can claim the final seat', () =>
  room(async ({ url, roomCode, claim }) => {
    await claim('p2');
    await claim('p3');
    const d = client(url);
    await d.join(roomCode, 'Riley');
    assert.equal((await d.next()).viewerId, 'p4');
  }, false));

for (const lastSeat of [false, true]) {
  test('W8-R6 | double Join with ' + (lastSeat ? 'one seat' : 'three seats') + ' open', () =>
    room(async ({ url, roomCode, get, claim }) => {
      if (lastSeat) {
        await claim('p2');
        await claim('p3');
      }
      const d = client(url);
      const gate = d.delay('/join');
      const first = d.join(roomCode, 'Riley');
      const claimed = await gate.received.promise;
      assert.equal(claimed.viewerId, lastSeat ? 'p4' : 'p2');
      // The first request has succeeded on the server, but its response has not reached the UI.
      const second = d.el('btn-join-room').disabled ? null : d.join(roomCode, 'Riley');
      gate.release.resolve();
      await Promise.all([first, second]);
      const roster = (await get('p1')).seats;
      const booked = roster.filter(s => s.claimed && s.name === 'Riley').map(s => s.id);
      if (d.state.viewerId) assert.equal((await d.next()).viewerId, d.state.viewerId);
      assert.deepEqual([booked, d.state.viewerId, Boolean(d.state.seatToken)],
        [[claimed.viewerId], claimed.viewerId, true]);
    }, false));
}

function transaction(config, count = 4) {
  const players = [...seats, { id: 'p5', name: 'Eli' }, { id: 'p6', name: 'Fern' }]
    .slice(0, count).map(({ id, name }) => ({ id, name }));
  let s = createGame({ seed: 'incumbent-08', players, config });
  function play(command) {
    const r = applyCommand(s, command);
    assert.ok(r.ok, command.type + ' ' + JSON.stringify(r.error));
    assertStateInvariants(r.state);
    s = r.state;
  }
  for (const tileIndex of [1, 2, 5, 6, 3, 7].slice(0, count)) {
    play({ type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s), tileIndex });
  }
  const tileIndex = s.tiles.find(t => t.ownerCEO === 'p1').index;
  const tile = () => s.tiles[tileIndex];
  function sign(type, collection, proposerId, counterpartyId, more) {
    play({ type: 'propose_' + type, tileIndex, proposerId, counterpartyId, ...more });
    play({ type: 'accept_' + type, playerId: counterpartyId, offerId: s[collection].at(-1).id });
  }
  sign('ceo_delegation', 'ceoDelegationOffers', 'p1', 'p2', {
    ownerId: 'p1', hiredCeo: 'p2', fixedSalary: 73, spendLimit: 250, profitSharePct: 0,
    salaryPaidOnLoss: true, expiresYear: 4,
  });
  const sell = (sellerId, buyerId, shareAmount) => sign('direct_trade', 'directTradeOffers',
    sellerId, buyerId, { sellerId, buyerId, shareAmount, cashPrice: 21 });
  function check() {
    const json = serializeGameState(s);
    s = deserializeGameState(json);
    assert.equal(serializeGameState(s), json);
    const replay = replayFromBundle(createReplayBundle(s), undefined, true);
    assert.deepEqual(replay.finalState.ledger, s.ledger);
    assert.equal(serializeGameState(replay.finalState), json);
  }
  return { state: () => s, play, tile, sell, sign, check };
}

for (const legacy of [false, true]) {
  test('Option A | 5000/5000 tie and one more share under ' + (legacy ? '1.2.0' : '1.3.0'), () => {
    const config = (legacy ? buildWave07Config : buildWave08Config)({ modules });
    const { state, sell, tile, play, check } = transaction(config);
    sell('p1', 'p3', 5000);
    assert.deepEqual([tile().ownerCEO, tile().actingCEO, tile().ceoDelegation.fixedSalary], ['p1', 'p2', 73]);
    check();
    sell('p1', 'p3', 1);
    assert.deepEqual([tile().ownerCEO, tile().actingCEO, !!tile().ceoDelegation],
      ['p3', legacy ? 'p2' : 'p3', legacy]);
    const signed = buildPublicState(state()).publicLedger.filter(e => e.kind === 'ceo_delegation_terminated');
    assert.equal(signed.length, legacy ? 0 : 1);
    if (!legacy) {
      assert.equal(signed[0].detail.cause, 'direct_trade');
      for (const key of ['fixedSalary', 'spendLimit', 'salaryPaidOnLoss', 'offerId']) {
        assert.ok(!Object.hasOwn(signed[0].detail, key));
      }
    }
    const before = state().players.p1.cash;
    play({ type: 'settle_year' });
    assert.equal(state().players.p1.cash - before, legacy ? -73 : 0);
    check();
  });
}

for (const count of [5, 6]) {
  test('Option A | two control transfers during one funded build with ' + count + ' seats', () => {
    const { state, sell, sign, tile, play, check } = transaction(buildWave08Config({ modules }), count);
    sign('conditional_construction', 'conditionalConstructionOffers', 'p2', 'p5', {
      builderPlayerId: 'p2', funderPlayerId: 'p5', action: 'build', buildingType: 'R', funderContribution: 200,
    });
    sell('p1', 'p3', 7000);
    sell('p3', 'p4', 6500);
    assert.deepEqual([tile().ownerCEO, tile().actingCEO, tile().ceoDelegation,
      tile().buildContractLockedUntilStep2, state().players.p5.lockedCash], ['p4', 'p2', null, true, 200]);
    const counts = state().playerOrder.map(id => buildPlayerPrivateState(state(), id).ownDelegationNotifications.length);
    assert.deepEqual(counts, state().playerOrder.map(id => Number(['p1', 'p2', 'p3'].includes(id))));
    check();
    for (let year = 1; year <= 12; year++) {
      play({ type: 'settle_year' });
      assert.deepEqual([tile().ownerCEO, tile().actingCEO, tile().building.type, tile().buildContractLockedUntilStep2,
        state().players.p5.lockedCash], ['p4', 'p4', 'R', false, 0]);
      assert.equal(state().ledger.filter(e => e.kind === 'ceo_delegation_terminated').length, 1);
      assert.equal(state().ledger.filter(e => e.kind === 'ceo_salary_on_loss_charged').length, 0);
      check();
      if (year < 12) play({ type: 'advance_next_year' });
    }
    assert.equal(state().phase, 'game_over');
  });
}
