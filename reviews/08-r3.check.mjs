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
    const { created } = await api('/api/games', null, { mode: 'multiplayer', seats, modules, seed: 'r3-limits' });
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
    const command = async (id, command) =>
      (await api(path + '/command', id, { viewerId: id, command })).view;
    const tick = ms => { now += ms; };
    const hotseat = async () => (await api('/api/games', null, {
      mode: 'hotseat', seats, hotseatPrivacy: true, modules, seed: 'r3-hotseat',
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
  const previews = [];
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
      if (path.endsWith('/preview')) previews.push(JSON.parse(opts.body).command);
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
  return { el, edit, click, next, sent, previews, act, delay, tick, buttons, state: context.state,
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

function fill(d, prefix, values) {
  for (const [key, value] of Object.entries(values)) d.edit(prefix + '-' + key, value);
}

async function openOffers(f, name) {
  return (await f.get('p2')).privateState[name]
    .filter(o => o.proposerId === 'p1' && o.counterpartyId === 'p2' && o.status === 'open');
}

// A sale by the counterparty reduces public holdings. A third party accepting an earlier
// secured loan can reduce the viewer's free shares with no change to the public share count.
async function tradeLimit(f, side, free) {
  const buying = side === 'buy';
  const tile = buying ? 2 : 1;
  let loan;
  if (!buying) {
    const v = await f.command('p1', {
      type: 'propose_p2p_loan', proposerId: 'p1', counterpartyId: 'p3', lenderId: 'p3', borrowerId: 'p1',
      principal: 100, annualInterestRatePct: 8, maturityYear: 6,
      pledgedCollateral: [{ tileIndex: tile, shareAmount: 10000 - free }],
    });
    loan = v.privateState.ownP2PLoanOffers.at(-1);
  }
  const d = await openDesk(f);
  fill(d, 'trade', { role: side, counterparty: 'p2', tile, shares: 1500, price: 325 });
  const fields = () => ['tile', 'shares', 'price'].map(key => d.el('trade-' + key).value);
  const initial = [String(tile), '1500', '325'];
  assert.deepEqual(fields(), initial);
  if (buying) {
    await sale(f, 'p2', 'p4', tile, 10000 - free);
    await d.next();
  } else {
    await f.command('p3', { type: 'accept_p2p_loan', playerId: 'p3', offerId: loan.id });
  }
  const frame = await d.next();
  assert.equal(frame.clock.stage, 'phase2_negotiation');
  const shares = frame.publicState.tiles[tile].shares;
  if (buying) assert.equal(shares.p2 ?? 0, free);
  else {
    assert.equal(shares.p1, 10000);
    assert.equal(frame.privateState.ownP2PLoans[0].pledgedCollateral[0].shareAmount, 10000 - free);
  }
  const displayed = fields();
  await d.act('preview-propose-trade');
  await d.act('propose-trade');
  const offers = await openOffers(f, 'ownDirectTradeOffers');
  const buyer = buying ? 'p1' : 'p2';
  const recorded = async () => {
    if (!offers.length) return null;
    await f.command('p2', { type: 'accept_direct_trade', playerId: 'p2', offerId: offers[0].id });
    const v = await f.get(buyer);
    return { shares: v.publicState.tiles[tile].shares[buyer], cash: v.privateState.cash };
  };
  const result = await recorded();
  const terms = o => [o.tileIndex, o.shareAmount, o.cashPrice];
  if (free >= 1500) {
    assert.deepEqual(displayed, initial);
    assert.deepEqual(d.previews.map(batch => terms(batch[0])), [[tile, 1500, 325]]);
    assert.deepEqual(d.sent.map(terms), [[tile, 1500, 325]]);
    assert.deepEqual(offers.map(terms), [[tile, 1500, 325]]);
    assert.deepEqual(result, { shares: 1500, cash: 1875 });
    return;
  }
  const observed = { free, displayed, previews: d.previews.map(batch => terms(batch[0])),
    sent: d.sent.map(terms), received: offers.map(terms), result };
  assert.deepEqual([d.previews.length, d.sent.length, offers.length], [0, 0, 0], JSON.stringify(observed));
  assert.deepEqual(displayed.slice(1), ['1500', '325']);
  if (free === 0) return;
  // Only an explicit edit authorizes a smaller deal, even one share below the original request.
  fill(d, 'trade', { shares: free, price: 20 });
  await d.act('preview-propose-trade');
  await d.act('propose-trade');
  assert.deepEqual(d.previews.map(batch => terms(batch[0])), [[tile, free, 20]]);
  assert.deepEqual((await openOffers(f, 'ownDirectTradeOffers')).map(terms), [[tile, free, 20]]);
}

for (const side of ['buy', 'sell']) {
  for (const free of [1501, 1500, 1499, 1, 0]) {
    test('W8-R1g | ' + side + ' 1500 for $325 with ' + free + ' still free', () =>
      room(f => tradeLimit(f, side, free)));
  }
}

async function signLoan(f, d) {
  await d.act('propose-p2p');
  const offers = await openOffers(f, 'ownP2PLoanOffers');
  if (!offers.length) return null;
  assert.equal(offers.length, 1);
  await f.command('p2', { type: 'accept_p2p_loan', playerId: 'p2', offerId: offers[0].id });
  const v = await f.get('p1');
  const loan = v.privateState.ownP2PLoans.find(l => l.offerId === offers[0].id);
  assert.equal(loan.status, 'active');
  assert.equal(loan.principal, 400);
  assert.deepEqual(loan.pledgedCollateral, offers[0].pledgedCollateral);
  return { pledged: loan.pledgedCollateral, cash: v.privateState.cash };
}

for (const [free, retype] of [[2500, false], [2499, false], [1, false], [1, true], [0, false]]) {
  test('W8-R1h | lend $400 with ' + free + (free === 1 ? ' share' : ' shares') + ' left, ' +
    (retype ? 'retyped' : 'displayed') + ' collateral', () =>
    room(async f => {
      const d = await openDesk(f);
      fill(d, 'p2p', { role: 'lender', counterparty: 'p2', 'collat-tile': 2, principal: 400, rate: 8, maturity: 6 });
      const count = () => d.el('p2p-collat-shares').value;
      if (retype || count() !== '2500') d.edit('p2p-collat-shares', 2500);
      assert.equal(count(), '2500');
      await sale(f, 'p2', 'p4', 2, 10000 - free);
      await d.next();
      const frame = await d.next();
      assert.equal(frame.publicState.tiles[2].shares.p2 ?? 0, free);
      const displayed = count();
      const signed = await signLoan(f, d);
      if (free === 2500) {
        assert.deepEqual(signed, { pledged: [{ tileIndex: 2, shareAmount: 2500 }], cash: 1800 });
        return;
      }
      assert.deepEqual([d.sent.length, signed], [0, null], JSON.stringify({ displayed, signed }));
      if (!free) return;
      d.edit('p2p-collat-shares', free);
      assert.deepEqual(await signLoan(f, d), { pledged: [{ tileIndex: 2, shareAmount: free }], cash: 1800 });
    }));
}

for (const retype of [false, true]) {
  test('W8-R1h | borrow $400 after acquiring more shares, ' + (retype ? 'retyped' : 'displayed') + ' collateral', () =>
    room(async f => {
      await sale(f, 'p1', 'p4', 1, 9999);
      const v = await f.command('p1', {
        type: 'propose_direct_trade', proposerId: 'p1', counterpartyId: 'p4', sellerId: 'p4',
        buyerId: 'p1', tileIndex: 1, shareAmount: 2499, cashPrice: 100,
      });
      const d = await openDesk(f);
      fill(d, 'p2p', { role: 'borrower', counterparty: 'p2', 'collat-tile': 1, principal: 400, rate: 8, maturity: 6 });
      const count = () => d.el('p2p-collat-shares').value;
      if (retype || count() !== '1') d.edit('p2p-collat-shares', 1);
      assert.equal(count(), '1');
      await f.command('p4', { type: 'accept_direct_trade', playerId: 'p4', offerId: v.privateState.ownDirectTradeOffers.at(-1).id });
      const frame = await d.next();
      assert.equal(frame.publicState.tiles[1].shares.p1, 2500);
      const displayed = count();
      const signed = await signLoan(f, d);
      assert.deepEqual([displayed, signed], ['1', { pledged: [{ tileIndex: 1, shareAmount: 1 }], cash: 2600 }]);
    }));
}

test('W8-R1g | deliberately reducing the offer after a sale uses the new quantity and price', () =>
  room(async f => {
    const d = await openDesk(f);
    fill(d, 'trade', { role: 'buy', counterparty: 'p2', tile: 2, shares: 1500, price: 325 });
    await sale(f, 'p2', 'p4', 2, 9000);
    await d.next();
    await d.next();
    fill(d, 'trade', { shares: 750, price: 167 });
    await f.ready('p3');
    await d.next();
    await d.act('preview-propose-trade');
    await d.act('propose-trade');
    const offers = await openOffers(f, 'ownDirectTradeOffers');
    const terms = o => [o.tileIndex, o.shareAmount, o.cashPrice];
    assert.deepEqual(d.previews.map(batch => terms(batch[0])), [[2, 750, 167]]);
    assert.deepEqual(offers.map(terms), [[2, 750, 167]]);
    const signed = await f.command('p2', { type: 'accept_direct_trade', playerId: 'p2', offerId: offers[0].id });
    assert.equal(signed.publicState.tiles[2].shares.p1, 750);
    assert.equal((await f.get('p1')).privateState.cash, 2033);
  }));

test('W8-R1h | the lender can explicitly choose new collateral after a reduction', () =>
  room(async f => {
    const d = await openDesk(f);
    fill(d, 'p2p', { role: 'lender', counterparty: 'p2', 'collat-tile': 2, principal: 400, rate: 8, maturity: 6 });
    await sale(f, 'p2', 'p4', 2, 9000);
    await d.next();
    await d.next();
    d.edit('p2p-collat-shares', 750);
    await f.ready('p3');
    await d.next();
    assert.deepEqual(await signLoan(f, d), { pledged: [{ tileIndex: 2, shareAmount: 750 }], cash: 1800 });
  }));

test('W8-R1f | retyping the same DM while the first acknowledgment is delayed preserves the new draft', () =>
  room(async f => {
    const d = await openDesk(f);
    d.edit('chat-recipient', 'p3');
    d.edit('chat-input', 'Same words');
    const gate = d.delay('/chat');
    const sending = d.act('send-chat');
    await gate.received.promise;
    await d.next();
    d.edit('chat-input', '', false);
    d.edit('chat-input', 'Same words', false);
    gate.release.resolve();
    await sending;
    assert.equal(d.el('chat-input').value, 'Same words');
    assert.deepEqual((await f.get('p3')).chatMessages.map(m => m.text), ['Same words']);
  }));

test('W8-R2a | a late Ready cannot move a running clock from two seconds back to four', () =>
  room(async f => {
    const d = await openDesk(f);
    f.tick(116000);
    await d.refresh();
    const gate = d.delay('/ready');
    const sending = d.click('btn-toggle-ready');
    const earlier = await gate.received.promise;
    await d.next();
    f.tick(2000);
    d.tick(2000);
    await d.refresh();
    assert.equal(earlier.clock.remainingSeconds, 4);
    assert.equal(d.state.view.revision, earlier.revision);
    assert.equal(d.state.view.clock.remainingSeconds, 2);
    gate.release.resolve();
    await sending;
    assert.equal(d.state.view.clock.remainingSeconds, 2);
    assert.equal(d.el('hud-clock-remaining').textContent, '00:02');
  }));

test('W8-R6a | refreshing the lobby and attempting Import and Hotseat during Join keeps the allocated seat', () =>
  room(async f => {
    await f.hotseat();
    const d = client(f.url);
    const gate = d.delay('/join');
    const joining = d.join(f.gameId, 'Bea');
    const v = await gate.received.promise;
    await d.list();
    const btn = d.buttons.get('.btn-join-session');
    assert.ok(btn.disabled);
    assert.ok(d.el('btn-open-import').disabled);
    const epoch = d.state.navigationEpoch;
    d.click('btn-open-import');
    d.el('replay-json-textarea').value = '{}';
    await d.click('btn-import-replay-confirm');
    await d.click('active-sessions-list', { target: { closest: which => which === '.btn-join-session' ? btn : null } });
    assert.equal(d.state.navigationEpoch, epoch);
    gate.release.resolve();
    await joining;
    assert.equal(v.viewerId, 'p2');
    assert.equal((await d.next()).viewerId, v.viewerId);
    assert.ok(d.state.seatToken);
    assert.equal(btn.disabled, false);
    assert.equal(d.el('btn-open-import').disabled, false);
  }, false));
