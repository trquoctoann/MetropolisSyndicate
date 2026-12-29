import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';

const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const seats = ['Alice', 'Bob', 'Clara', 'Devon'].map((name, i) => ({ id: 'p' + (i + 1), name, kind: 'human' }));
const modules = { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false };

async function room(run) {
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
    const { created } = await api('/api/games', null, { mode: 'multiplayer', seats, modules, seed: 'r4-boundaries' });
    const { gameId, roomCode } = created;
    const path = '/api/games/' + gameId;
    credentials.set('p1', created.seatToken);
    const get = async id => (await api(path + '/view?viewer=' + id, id)).view;
    const post = async (id, action, data) =>
      (await api(path + '/' + action, id, { viewerId: id, ...data })).view;
    const ready = (id, value = true) => post(id, 'ready', { ready: value });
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
    const command = async (id, command) =>
      (await api(path + '/command', id, { viewerId: id, command })).view;
    const tick = ms => { now += ms; };
    await run({ get, post, ready, url, gameId, command, tick, host: created.seatToken });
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
        if (id === 'liquidation-card') {
          for (const [, lotId, amount] of html.matchAll(/class="liq-bid-amount" data-lot-id="([^"]+)"[^>]+value="([^"]*)"/g)) {
            const input = el('.liq-bid-amount[data-lot-id="' + lotId + '"]');
            input.value = amount;
            input.dataset.lotId = lotId;
            input.classList.contains = cls => cls === 'liq-bid-amount';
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
    document: { getElementById: el, querySelector: el, createElement: el,
      querySelectorAll: () => [] },
    EventSource: Stream, setTimeout() {}, setInterval() {}, clearInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      const res = await fetch(url + path, opts);
      const data = await res.json();
      if (path.endsWith('/preview')) previews.push(JSON.parse(opts.body).command);
      if (path.endsWith('/command')) sent.push(JSON.parse(opts.body).command);
      return { status: res.status, json: async () => data };
    },
  };
  vm.runInNewContext(app + '\nObject.assign(globalThis, { act: handleDeskAction, rejoin: rejoinMultiplayerRoom });', context);
  function edit(id, value, commit = true) {
    const target = el(id);
    target.value = String(value);
    const listeners = el('.desk-column').events;
    listeners.input({ target });
    if (commit) listeners.change({ target });
  }
  const act = (action, fields = {}) => context.act({ dataset: { action, ...fields } });
  const next = () => incoming.at(-1).next();
  return { el, edit, next, sent, previews, act, rejoin: context.rejoin };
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

function checkButton(d, panel, action, enabled) {
  const button = d.el(panel).innerHTML.match(new RegExp('<button[^>]*data-action="' + action + '"[^>]*>'));
  assert.ok(button, action);
  assert.equal(!/\bdisabled\b/.test(button[0]), enabled, action);
}

function checkTrade(d, enabled) {
  for (const action of ['preview-propose-trade', 'propose-trade']) {
    checkButton(d, 'direct-trade-panel', action, enabled);
  }
}

async function transfer(f, d, from, to, tile, amount) {
  const accepted = await sale(f, from, to, tile, amount);
  await d.next();
  const frame = await d.next();
  assert.equal(frame.revision, accepted.revision);
  return frame;
}

for (const free of [2501, 2500, 2499, 1500, 1499, 1, 0]) {
  test('R4 | separate trade and collateral limits on the same tile with ' + free + ' available', () =>
    room(async f => {
      await sale(f, 'p3', 'p2', 5);
      const d = await openDesk(f);
      fill(d, 'trade', { role: 'buy', counterparty: 'p2', tile: 2, shares: 1500, price: 325 });
      fill(d, 'p2p', { role: 'lender', counterparty: 'p2', 'collat-tile': 2, principal: 400, rate: 8, maturity: 6 });
      const frame = await transfer(f, d, 'p2', 'p4', 2, 10000 - free);
      assert.equal(frame.publicState.tiles[2].shares.p2 ?? 0, free);
      d.edit('trade-price', 27, false);
      await f.ready('p3');
      await d.next();
      const values = ['trade-shares', 'trade-price', 'p2p-principal', 'p2p-collat-shares'];
      assert.deepEqual(values.map(key => d.el(key).value), ['1500', '27', '400', '2500']);
      checkTrade(d, free >= 1500);
      checkButton(d, 'p2p-loan-panel', 'propose-p2p', free >= 2500);
      // Call handlers even for disabled buttons to verify the request boundary.
      if (free < 1500) {
        await d.act('preview-propose-trade');
        await d.act('propose-trade');
      }
      if (free < 2500) await d.act('propose-p2p');
      assert.deepEqual([d.previews.length, d.sent.length], [0, 0]);
      assert.equal((await openOffers(f, 'ownDirectTradeOffers')).length, 0);
      assert.equal((await openOffers(f, 'ownP2PLoanOffers')).length, 0);
      // Deliberately use a different tile for collateral. Settlement of one deal
      // must not consume the shares in the other.
      d.edit('p2p-collat-tile', 5);
      if (free === 0) {
        assert.equal(d.el('trade-tile').value, '');
        checkTrade(d, false);
      } else {
        const chosen = Math.min(free, 1500);
        d.edit('trade-shares', chosen);
        checkTrade(d, true);
        await d.act('preview-propose-trade');
        await d.act('propose-trade');
        const offers = await openOffers(f, 'ownDirectTradeOffers');
        assert.equal(offers.length, 1);
        for (const o of [d.previews[0][0], d.sent[0], offers[0]]) {
          assert.deepEqual([o.tileIndex, o.shareAmount, o.cashPrice], [2, chosen, 27]);
        }
        await d.next();
        const tx = await f.command('p2', { type: 'accept_direct_trade', playerId: 'p2', offerId: offers[0].id });
        assert.equal(tx.publicState.tiles[2].shares.p1, chosen);
        await d.next();
      }
      checkButton(d, 'p2p-loan-panel', 'propose-p2p', true);
      await d.act('propose-p2p');
      const loans = await openOffers(f, 'ownP2PLoanOffers');
      assert.equal(loans.length, 1);
      const signed = await f.command('p2', { type: 'accept_p2p_loan', playerId: 'p2', offerId: loans[0].id });
      const loan = signed.privateState.ownP2PLoans.at(-1);
      assert.deepEqual(loan.pledgedCollateral, [{ tileIndex: 5, shareAmount: 2500 }]);
      assert.deepEqual([loan.principal, loan.annualInterestRatePct, loan.maturityYear], [400, 8, 6]);
      assert.equal((await f.get('p1')).privateState.cash, free ? 1773 : 1800);
      assert.deepEqual((await f.get('p4')).privateState.ownP2PLoans, []);
    }));
}

test('R4 | a 37-share collateral default survives a fall to 36 and a rebound to 536', () =>
  room(async f => {
    await sale(f, 'p2', 'p4', 2, 9963);
    const d = await openDesk(f);
    fill(d, 'p2p', { role: 'lender', counterparty: 'p2', 'collat-tile': 2, principal: 123, rate: 0, maturity: 4 });
    const count = () => d.el('p2p-collat-shares').value;
    assert.equal(count(), '37');
    await transfer(f, d, 'p2', 'p4', 2, 1);
    assert.equal(count(), '37');
    await d.act('propose-p2p');
    assert.equal(d.sent.length, 0);
    await transfer(f, d, 'p4', 'p2', 2, 500);
    assert.equal(count(), '37');
    checkButton(d, 'p2p-loan-panel', 'propose-p2p', true);
    await d.act('propose-p2p');
    const [loan] = await openOffers(f, 'ownP2PLoanOffers');
    assert.deepEqual(loan.pledgedCollateral, [{ tileIndex: 2, shareAmount: 37 }]);
    assert.equal(loan.principal, 123);
  }));

test('R4 | only an explicit unsecured choice clears invalid collateral while terms stay intact', () =>
  room(async f => {
    const d = await openDesk(f);
    fill(d, 'p2p', { role: 'lender', counterparty: 'p2', principal: 275, rate: 0, maturity: 8,
      'collat-tile': 2, 'collat-shares': 3333 });
    await transfer(f, d, 'p2', 'p4', 2, 6668);
    await d.act('propose-p2p');
    assert.equal(d.sent.length, 0);
    d.edit('p2p-collat-tile', '');
    await f.ready('p4');
    await d.next();
    await d.act('propose-p2p');
    const [loan] = await openOffers(f, 'ownP2PLoanOffers');
    assert.deepEqual([loan.principal, loan.annualInterestRatePct, loan.maturityYear, loan.pledgedCollateral],
      [275, 0, 8, []]);
  }));

for (const role of ['funder', 'builder']) {
  test('R4 | ' + role + ' retains $200 when switching from R1 to I1 and corrects to $150', () =>
    room(async f => {
      const d = await openDesk(f);
      const tile = role === 'funder' ? 2 : 1;
      fill(d, 'contract', { role, counterparty: 'p2', tile, 'building-type': 'R', 'funder-amount': 200 });
      const buttons = enabled => {
        for (const action of ['preview-propose-contract', 'propose-contract']) {
          checkButton(d, 'conditional-contract-panel', action, enabled);
        }
      };
      buttons(true);
      d.edit('contract-building-type', 'I');
      assert.equal(d.el('contract-funder-amount').value, '200');
      buttons(false);
      for (const amount of [200, 151]) {
        if (amount === 151) d.edit('contract-funder-amount', amount, false);
        await f.ready('p4', amount === 200);
        await d.next();
        assert.equal(d.el('contract-funder-amount').value, String(amount));
        buttons(false);
        await d.act('preview-propose-contract');
        await d.act('propose-contract');
        assert.deepEqual([d.previews.length, d.sent.length], [0, 0]);
      }
      d.edit('contract-funder-amount', 150);
      buttons(true);
      await d.act('preview-propose-contract');
      await d.act('propose-contract');
      const [offer] = await openOffers(f, 'ownConditionalConstructionOffers');
      for (const o of [d.previews[0][0], d.sent[0], offer]) {
        assert.deepEqual([o.tileIndex, o.buildingType, o.funderContribution], [tile, 'I', 150]);
      }
      await f.command('p2', { type: 'accept_conditional_construction', playerId: 'p2', offerId: offer.id });
      assert.equal((await f.get(role === 'funder' ? 'p1' : 'p2')).privateState.lockedCash, 150);
    }));
}

async function openLot(f) {
  const step = async () => {
    for (const s of seats) await f.ready(s.id);
    return f.post('p1', 'advance', {});
  };
  await f.command('p2', { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'build', buildingType: 'I' });
  await step();
  await step();
  await f.command('p1', { type: 'submit_covert_action', playerId: 'p1', action: {kind: 'antitrust', defendantId: 'p2'} });
  for (const playerId of ['p1', 'p3']) {
    await f.command(playerId, { type: 'vote_antitrust', playerId, defendantId: 'p2', approve: true });
  }
  await step();
  const v = await step();
  assert.equal(v.clock.stage, 'phase2_liquidation');
  assert.equal(v.publicState.year, 3);
  return v.publicState.antitrustForcedLots[0];
}

for (const manual of [false, true]) {
  test('R4 | a rival liquidation bid leaves the ' + (manual ? 'edited' : 'initial') + ' price unchanged', () =>
    room(async f => {
      const lot = await openLot(f);
      const d = await openDesk(f);
      const key = '.liq-bid-amount[data-lot-id="' + lot.id + '"]';
      assert.equal(d.el(key).value, '202');
      if (manual) d.edit(key, 412, false);
      const bid = manual ? 412 : 202;
      await f.command('p3', { type: 'submit_liquidation_bid', playerId: 'p3', tileIndex: 2,
        lotId: lot.id, bidAmount: 375 });
      await d.next();
      assert.match(d.el('liquidation-card').innerHTML, /Top Bid: \$375/);
      assert.equal(d.el(key).value, String(bid));
      await d.act('submit-liq-bid', { tile: '2', lotId: lot.id });
      assert.equal(d.sent[0].bidAmount, bid);
      const before = await f.get('p1');
      assert.equal(before.privateState.lockedCash, bid);
      assert.equal(before.publicState.publicLiquidationBids.find(x => x.playerId === 'p1').bidAmount, bid);
      f.tick(91000);
      const end = await f.get('p1');
      assert.equal(end.clock.stage, 'phase2_negotiation');
      assert.equal(end.publicState.tiles[2].ownerCEO, manual ? 'p1' : 'p3');
      assert.equal(end.privateState.lockedCash, 0);
    }));
}
