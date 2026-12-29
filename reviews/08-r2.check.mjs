import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const seats = ['Alice', 'Bob', 'Clara', 'Devon'].map((name, i) => ({ id: 'p' + (i + 1), name, kind: 'human' }));
const modules = { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false };

async function room(run, play = true) {
  let now = 1000;
  const store = new WebSessionStore({ nowFn: () => now });
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  const url = server.url;
  const credentials = new Map();
  async function api(path, id, body, expectedError) {
    const headers = { 'Content-Type': 'application/json' };
    if (id) headers['X-Seat-Token'] = credentials.get(id);
    const res = await fetch(url + path, {
      headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    const result = await res.json();
    if (expectedError) {
      assert.equal(result.ok, false);
      assert.equal(result.error?.code, expectedError);
    } else {
      assert.ok(res.ok && result.ok, path + ' ' + result.error?.code);
    }
    return result;
  }
  try {
    const { created } = await api('/api/games', null, { mode: 'multiplayer', seats, modules, seed: 'r2-live' });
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
    }
    const command = async (id, command, expectedError) =>
      (await api(path + '/command', id, { viewerId: id, command }, expectedError)).view;
    const tick = ms => { now += ms; };
    const hotseat = async () => (await api('/api/games', null, {
      mode: 'hotseat', seats, hotseatPrivacy: true, modules, seed: 'r2-hotseat',
    })).created.gameId;
    await run({ get, post, ready, url, gameId, roomCode, command, hotseat, tick, host: created.seatToken });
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
  let wallClock = 500_000;
  const buttons = new Map();

  function redraw(panel, html) {
    for (const key of fields.get(panel) ?? []) nodes.delete(key);
    const keys = [];
    for (const [, key, attrs] of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
      keys.push(key);
      el(key).checked = /\bchecked\b/.test(attrs);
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
        if (id === 'active-sessions-list') {
          buttons.clear();
          for (const [, cls, attrs] of html.matchAll(/<button class="[^"]*\b(btn-join-session|btn-join-mp-room)"([^>]*)>/g)) {
            const dataset = {};
            for (const [, key, value] of attrs.matchAll(/data-([a-z-]+)="([^"]*)"/g)) {
              dataset[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
            }
            buttons.set('.' + cls, { dataset, disabled: /\bdisabled\b/.test(attrs) });
          }
        }
        if (['banking-panel', 'tile-actions-card', 'chat-panel', 'covert-panel', 'advanced-contracts-panel',
          'direct-trade-panel', 'conditional-contract-panel', 'p2p-loan-panel', 'autofund-card'].includes(id)) redraw(id, html);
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
    Date: class extends Date { static now() { return wallClock; } },
    document: { getElementById: el, querySelector: el, createElement: el,
      querySelectorAll: selector => [...buttons].filter(([cls]) => selector.includes(cls)).map(([, btn]) => btn) },
    EventSource: Stream, setTimeout() {}, setInterval() {}, clearInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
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
    ' clock: updateClockDisplay, rejoin: rejoinMultiplayerRoom, join: joinMultiplayerRoom,' +
    ' list: refreshActiveSessionsList, refresh: refreshCurrentView });', context);
  function edit(id, value, commit = true) {
    const target = el(id);
    target.value = String(value);
    const listeners = el('.desk-column').events;
    listeners.input({ target });
    if (commit) listeners.change({ target });
  }
  function delay(suffix) {
    blocked = { suffix, received: Promise.withResolvers(), release: Promise.withResolvers() };
    return blocked;
  }
  const act = action => context.act({ dataset: { action } });
  const click = (id, e) => el(id).events.click(e);
  const next = () => incoming.at(-1).next();
  const tick = ms => { wallClock += ms; context.clock(); };
  return { el, edit, click, next, sent, act, delay, tick, buttons, state: context.state,
    join: context.join, rejoin: context.rejoin, list: context.list, refresh: context.refresh };
}

async function openDesk(f) {
  const d = client(f.url);
  await d.rejoin(f.gameId.toUpperCase(), f.host);
  const v = await d.next();
  assert.equal(v.viewerId, 'p1');
  return d;
}

async function sale(f, sellerId, buyerId, tileIndex, shareAmount = 10000) {
  const proposed = await f.command(sellerId, {
    type: 'propose_direct_trade', proposerId: sellerId, counterpartyId: buyerId,
    sellerId, buyerId, tileIndex, shareAmount, cashPrice: 100,
  });
  const offerId = proposed.privateState.ownDirectTradeOffers.at(-1).id;
  return f.command(buyerId, { type: 'accept_direct_trade', playerId: buyerId, offerId });
}

const forms = {
  trade: {
    tile: 'trade-tile', action: 'propose-trade', inbox: 'ownDirectTradeOffers',
    fields: { 'trade-role': 'buy', 'trade-counterparty': 'p2', 'trade-shares': 1500, 'trade-price': 325 },
  },
  contract: {
    tile: 'contract-tile', action: 'propose-contract', inbox: 'ownConditionalConstructionOffers',
    fields: { 'contract-role': 'funder', 'contract-counterparty': 'p2', 'contract-building-type': 'R',
      'contract-funder-amount': 200 },
  },
  delegation: {
    tile: 'del-tile', action: 'propose-delegation', inbox: 'ownCeoDelegationOffers',
    fields: { 'del-hired-ceo': 'p2', 'del-salary': 130, 'del-profit-pct': 11, 'del-expires': 5 },
  },
};

for (const [key, form] of Object.entries(forms)) {
  for (const keep of [true, false]) {
    test('W8-R1e | ' + key + ' after ' + (keep ? 'a minority sale' : 'loss of the selected tile'), () =>
      room(async f => {
        const owner = key === 'delegation' ? 'p1' : 'p2';
        const original = owner === 'p1' ? 1 : 2;
        await sale(f, 'p3', owner, 5);
        const d = await openDesk(f);
        for (const [id, value] of Object.entries(form.fields)) d.edit(id, value);
        d.edit(form.tile, original);
        assert.equal(d.el(form.tile).value, String(original));
        const transfer = await sale(f, owner, 'p4', original, keep ? 100 : 10000);
        await d.next(); // Offer
        const current = await d.next(); // Acceptance
        assert.equal(current.revision, transfer.revision);
        assert.equal(current.publicState.tiles[original].ownerCEO, keep ? owner : 'p4');
        assert.equal(current.publicState.tiles[5].ownerCEO, owner);
        assert.equal(current.clock.stage, 'phase2_negotiation');
        const displayed = d.el(form.tile).value;
        await d.act(form.action);
        const proposals = async () => (await f.get('p2')).privateState[form.inbox]
          .filter(o => o.proposerId === 'p1' && o.counterpartyId === 'p2' && o.status === 'open');
        const inbox = await proposals();
        if (keep) {
          assert.deepEqual([displayed, d.sent[0]?.tileIndex, inbox.map(o => o.tileIndex)],
            [String(original), original, [original]]);
          return;
        }
        // An invalidated selection requires a new decision. Sign any misdirected offer on
        // this disposable table to distinguish a cosmetic reset from a binding command.
        if (inbox.length) {
          const o = inbox[0];
          const accepted = await f.command('p2', {
            type: d.sent[0].type.replace('propose_', 'accept_'), playerId: 'p2', offerId: o.id,
          });
          const t = accepted.publicState.tiles[5];
          const payer = (await f.get('p1')).privateState;
          assert.fail(JSON.stringify({ displayed, sent: d.sent[0], received: o.tileIndex,
            actingCEO: t.actingCEO, shares: t.shares, cash: payer.cash, locked: payer.lockedCash }));
        }
        assert.equal(d.sent.length, 0);
        assert.notEqual(displayed, '5');
        d.edit(form.tile, 5);
        await d.act(form.action);
        assert.deepEqual((await proposals()).map(o => o.tileIndex), [5]);
      }));
  }
}

for (const editAgain of [false, true]) {
  test('W8-R1f | a delayed chat reply with ' + (editAgain ? 'a new unsent DM' : 'no further editing'), () =>
    room(async f => {
      const d = await openDesk(f);
      d.edit('chat-recipient', 'p3');
      d.edit('chat-input', 'First message');
      const gate = d.delay('/chat');
      const sending = d.act('send-chat');
      await gate.received.promise;
      await d.next();
      if (editAgain) {
        d.edit('chat-recipient', 'p4');
        d.edit('chat-input', 'Second draft', false);
      }
      await f.ready('p2');
      const newest = await d.next();
      if (editAgain) assert.equal(d.el('chat-input').value, 'Second draft');
      gate.release.resolve();
      await sending;
      assert.equal(d.state.view.revision, newest.revision);
      assert.deepEqual((await f.get('p3')).chatMessages.map(m => m.text), ['First message']);
      assert.equal((await f.get('p4')).chatMessages.length, 0);
      assert.deepEqual([d.el('chat-recipient').value, d.el('chat-input').value],
        editAgain ? ['p4', 'Second draft'] : ['p3', '']);
    }));
}

for (const delayed of [false, true]) {
  test('W8-R2a | equal-revision clock at the negotiation deadline' + (delayed ? ' with late Ready' : ''), () =>
    room(async f => {
      const d = await openDesk(f);
      f.tick(116000);
      await d.refresh();
      assert.equal(d.state.view.clock.remainingSeconds, 4);
      const gate = d.delay('/ready');
      const sent = d.click('btn-toggle-ready');
      const original = await gate.received.promise;
      await d.next();
      if (!delayed) {
        gate.release.resolve();
        await sent;
      }
      f.tick(4100);
      const sync = d.delay('/view?viewer=p1');
      d.tick(4100);
      await sync.received.promise;
      sync.release.resolve();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(d.state.clockSyncInFlight, false);
      assert.equal(d.state.view.revision, original.revision);
      assert.equal(d.state.view.clock.remainingSeconds, 0);
      if (delayed) {
        gate.release.resolve();
        await sent;
      }
      const server = await f.get('p1');
      assert.equal(server.revision, original.revision);
      assert.equal(server.clock.remainingSeconds, 0);
      const disabled = /data-action="bank-borrow"[^>]*disabled/.test(d.el('banking-panel').innerHTML);
      // Probe the server independently of the desk so the control need not click a disabled button.
      await f.command('p1', { type: 'bank_borrow', playerId: 'p1', amount: 137 }, 'PHASE_CLOCK_EXPIRED');
      const after = await f.get('p1');
      assert.equal(after.privateState.cash, server.privateState.cash);
      assert.deepEqual([d.state.view.clock.remainingSeconds, disabled], [0, true]);
    }));
}

for (const local of [false, true]) {
  test('W8-R6a | last seat, then ' + (local ? 'Open a hotseat table' : 'Join through Active Sessions'), () =>
    room(async f => {
      const gameId = await f.hotseat();
      const a = client(f.url), b = client(f.url), d = client(f.url);
      await Promise.all([a.join(f.roomCode, 'Ada'), b.join(f.gameId, 'Bea')]);
      const occupied = await Promise.all([a.next(), b.next()]);
      assert.deepEqual(occupied.map(v => v.viewerId).sort(), ['p2', 'p3']);
      await d.list();
      const list = d.el('active-sessions-list');
      assert.ok(list.innerHTML.includes('data-game-id="' + gameId + '"'));
      assert.ok(list.innerHTML.includes('data-room-code="' + f.roomCode + '"'));
      const delay = d.delay('/join');
      const first = d.join(f.roomCode, 'Dee');
      const pending = await delay.received.promise;
      assert.equal(pending.viewerId, 'p4');
      const selector = local ? '.btn-join-session' : '.btn-join-mp-room';
      const btn = d.buttons.get(selector);
      assert.ok(btn);
      const second = btn.disabled ? null : d.click('active-sessions-list', {
        target: { closest: which => which === selector ? btn : null },
      });
      delay.release.resolve();
      await Promise.all([first, second]);
      const roster = (await f.get('p1')).seats;
      assert.equal(roster.filter(s => s.claimed).length, 4);
      assert.equal(roster.find(s => s.id === 'p4').name, 'Dee');
      assert.deepEqual([d.state.gameId, d.state.viewerId, Boolean(d.state.seatToken)], [f.gameId, 'p4', true]);
      assert.equal((await d.next()).viewerId, 'p4');
    }, false));
}

test('W8-R3/R4 | rejected room reference, explicit retry, uppercase game ID and exit', () =>
  room(async f => {
    const d = client(f.url);
    d.el('rejoin-seat-token').value = f.host;
    await d.rejoin('absent-room', f.host);
    assert.equal(d.el('rejoin-seat-token').value.length, 0);
    assert.equal(d.state.admissionInFlight, false);
    assert.equal(d.state.view, null);
    d.el('rejoin-seat-token').value = f.host;
    await d.rejoin(f.gameId.toUpperCase(), f.host);
    assert.equal((await d.next()).viewerId, 'p1');
    assert.equal(d.el('rejoin-seat-token').value.length, 0);
    const lobby = d.delay('/api/games');
    d.click('btn-back-lobby');
    await lobby.received.promise;
    lobby.release.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(d.state.view, null);
    assert.equal(Boolean(d.state.seatToken), false);
  }, false));

test('W8-R5 | a new seat name is consistent on both desks, in the DM and on the trade menu', () =>
  room(async f => {
    const a = client(f.url), b = client(f.url);
    await a.rejoin(f.gameId, f.host);
    await a.next();
    await b.join(f.roomCode.toLowerCase(), 'Quinn');
    await Promise.all([a.next(), b.next()]);
    b.edit('chat-recipient', 'p1');
    b.edit('chat-input', 'Negotiation');
    await b.act('send-chat');
    await a.next();
    for (const d of [a, b]) {
      assert.match(d.el('seat-switcher').innerHTML, /Quinn/);
      assert.match(d.el('chat-panel').innerHTML, /DM Quinn → Alice/);
    }
    assert.match(a.el('direct-trade-panel').innerHTML, /Quinn \(p2\)/);
    assert.equal((await f.get('p1')).publicState.publicPlayers.p2.name, 'Bob');
  }, false));
