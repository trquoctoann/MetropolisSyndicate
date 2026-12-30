// Independent Wave 09 R2 checks. Run from the project root with Node's test runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { replayFromBundle, buildWave08Config, serializeReplayBundle } from '../engine/index.ts';

function practice() {
  const store = new WebSessionStore({ nowFn: () => 5000 });
  const { gameId } = store.createSession({
    seed: 'wave08-playtest-01', mode: 'hotseat', hotseatPrivacy: false, schemaVersion: '1.3.0',
    seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, i) => ({
      id: 'p' + (i + 1), name, ...(i ? { kind: 'bot', botStrategy: 'adaptive' } : { kind: 'human' }),
    })),
    modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
  });
  const send = cmd => store.submitPlayerCommand(gameId, 'p1', cmd);
  const read = () => store.getViewerPayload(gameId, 'p1');
  const preview = cmd => store.previewForViewer(gameId, 'p1', cmd);
  store.stepBots(gameId);
  assert.ok(send({ type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 }).ok);
  store.stepBots(gameId);
  assert.equal(read().clock.stage, 'phase2_negotiation');
  return { store, gameId, send, read, preview };
}

// Use the real shell's handlers and replace the input object on each innerHTML write, like a browser.
function harness(locale = 'vi') {
  const game = practice();
  const view = game.read();
  const handlers = {}, commands = [], results = [];
  const classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  let html = '', bid;
  const sheet = {
    hidden: true, scrollTop: 0, classList,
    addEventListener(name, fn) { handlers[name] = fn; },
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      const tag = value.match(/<input[^>]*id="w9-sealed-bid-amt"[^>]*>/)?.[0];
      bid = tag && { id: 'w9-sealed-bid-amt', value: tag.match(/value="([^"]*)"/)?.[1], min: tag.match(/min="(\d+)"/)?.[1] };
    },
  };
  const document = {
    body: { classList }, documentElement: {}, querySelectorAll: () => [], querySelector: () => null,
    getElementById(id) { return id === 'w9-sheet' ? sheet : id === 'w9-sealed-bid-amt' ? bid : null; },
  };
  const ctx = vm.createContext({ document, navigator: { language: locale }, console, setTimeout, clearTimeout, Intl });
  for (const name of ['i18n', 'avatars', 'ui-shell']) {
    const src = readFileSync(new URL('../web/' + name + '.js', import.meta.url), 'utf8');
    vm.runInContext(src, ctx, { filename: name + '.js' });
  }
  const ui = ctx.MetropolisUI;
  const bridge = {
    getView: () => view, getClockText: () => '', setSelectedTile() {}, computeTileBook: tile => tile.basePrice,
    runRawPreview: async cmd => game.preview(structuredClone(cmd)),
    dispatchCommand: async cmd => {
      const copy = structuredClone(cmd);
      commands.push(copy);
      const result = game.send(copy);
      results.push(result);
      return result.ok;
    },
  };
  ui.init(bridge);
  const fire = (act, data) => handlers.click({ target: { closest: () => ({ dataset: { w9Act: act, ...data } }) } });
  function edit(amount) {
    bid.value = amount;
    handlers.input({ target: bid });
  }
  return { ...game, ui, view, bridge, commands, results, fire, edit, i18n: ctx.MetropolisI18n,
    get html() { return html; }, get bid() { return bid; }, get text() { return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); } };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const order = { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 27, primaryBid: 525 };

// Capture requests at the fetch boundary. Keep replies pending through both clicks,
// then return a rejection so the drawer stays open without a background server.
function drawer() {
  const game = practice();
  const nodes = new Map(), sent = [], notices = [];
  const gate = Promise.withResolvers();
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, value: '', style: {}, dataset: {}, children: [], events: {},
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      addEventListener(type, listener) { this.events[type] = listener; },
      appendChild(child) { if (id === 'toast-stack') notices.push(child.textContent); },
      querySelectorAll: () => [], remove() {}, insertBefore() {}, replaceChildren() {},
    });
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    document: { getElementById: el, querySelector: el, createElement: el, querySelectorAll: () => [],
      documentElement: {}, body: el('body') },
    navigator: { language: 'vi' }, setTimeout() {}, setInterval() {}, clearInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      if (path.endsWith('/command')) {
        sent.push(JSON.parse(opts.body).command);
        await gate.promise;
        return { status: 400, json: async () => ({ ok: false, error: { code: 'BID_TOO_LOW' } }) };
      }
      return { status: 200, json: async () => ({ ok: true, games: [] }) };
    },
  });
  for (const name of ['i18n', 'app']) {
    vm.runInContext(readFileSync(new URL('../web/' + name + '.js', import.meta.url), 'utf8'), ctx, { filename: name + '.js' });
  }
  const view = game.read();
  const { state, render, act } = vm.runInContext('({ state: appState, render: renderTileTab, act: handleDeskAction })', ctx);
  Object.assign(state, { gameId: game.gameId, viewerId: view.viewerId, view, selectedTileIndex: 27 });
  render();
  const button = { dataset: { action: 'submit-sealed-bid' }, disabled: false };
  async function bid(value, clicks = 1) {
    const target = el('input-primary-bid');
    target.value = value;
    el('.desk-column').events.input({ target });
    const tasks = [];
    for (let i = 0; i < clicks; i++) if (!button.disabled) tasks.push(act(button));
    await flush();
    gate.resolve();
    await Promise.all(tasks);
  }
  return { bid, sent, notices };
}

test('Control · a legal bid through the drawer still dispatches with the right tile', async () => {
  const d = drawer();
  await d.bid('525');
  assert.deepEqual(d.sent, [order]);
});

test('W9-R2a · drawer keeps a below-minimum bid local', async () => {
  const d = drawer();
  await d.bid('479');
  assert.deepEqual(d.sent, []);
});

test('W9-R2a · drawer sends one command during a delayed double click', async () => {
  const d = drawer();
  await d.bid('525', 2);
  assert.deepEqual(d.sent, [order]);
});

const build = { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' };

function startBuild(h) {
  h.ui.openTileInspector(1);
  h.fire('choose-build-type', { btype: 'R' });
}

function refresh(h) {
  Object.assign(h.view, h.read());
  h.ui.onViewRendered(h.view);
}

function borrow(h) {
  const before = h.view.revision;
  assert.ok(h.send({ type: 'bank_borrow', playerId: 'p1', amount: 100 }).ok);
  refresh(h);
  assert.ok(h.view.revision > before);
  assert.equal(h.view.publicState.tiles[1].actingCEO, 'p1');
  assert.equal(h.preview(build).projectedFreeCash, 2100);
}

test('Control · a current preview survives a clock render and spends no AP', async () => {
  const h = harness();
  startBuild(h);
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  refresh(h);
  assert.equal(h.ui.getUiStateForTest().inspectorPreview?.projectedFreeCash, 2000);
  assert.equal(h.read().privateState.apRemaining, 3);
});

test('W9-R2b · a revision with unchanged authority retires an old cash projection', async () => {
  const h = harness();
  startBuild(h);
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  assert.equal(h.ui.getUiStateForTest().inspectorPreview?.projectedFreeCash, 2000);
  borrow(h);
  await flush();
  assert.doesNotMatch(h.text, /\$2[.,]000\b/);
});

test('W9-R2b · a stale response leaves no spinner and permits a current preview', async () => {
  const h = harness(), gate = Promise.withResolvers();
  const preview = h.bridge.runRawPreview;
  h.bridge.runRawPreview = async cmd => {
    const result = await preview(cmd);
    await gate.promise;
    return result;
  };
  startBuild(h);
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  assert.match(h.html, /w9-preview-loading/);
  borrow(h);
  gate.resolve();
  await flush();
  assert.equal(h.html.includes('w9-preview-loading'), false, 'stale loading state still visible');
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  assert.equal(h.ui.getUiStateForTest().inspectorPreview?.projectedFreeCash, 2100);
});

test('W9-R2c · a rejected eligible construction can be retried without a redraw from the server', async () => {
  const h = harness();
  const send = h.bridge.dispatchCommand;
  startBuild(h);
  h.bridge.dispatchCommand = async () => false;
  h.fire('confirm-tile-build', { btype: 'R' });
  await flush();
  const button = h.html.match(/<button[^>]*data-w9-act="confirm-tile-build"[^>]*>/)?.[0];
  assert.ok(button);
  assert.doesNotMatch(button, /\bdisabled\b/);
  h.bridge.dispatchCommand = send;
  h.fire('confirm-tile-build', { btype: 'R' });
  await flush();
  assert.deepEqual(h.commands, [build]);
  assert.ok(h.results[0].ok);
});

test('W9-R2c · a successful #27 response leaves a newer #26 edit on screen', async () => {
  const h = harness(), gate = Promise.withResolvers();
  const submit = h.bridge.dispatchCommand;
  h.bridge.dispatchCommand = async cmd => {
    const result = await submit(cmd);
    await gate.promise;
    refresh(h);
    return result;
  };
  h.ui.openTileInspector(27);
  h.edit('525');
  h.fire('submit-tile-bid', { tile: '27' });
  await flush();
  assert.ok(h.results[0].ok);
  h.ui.closeSheet();
  h.ui.openTileInspector(26);
  h.edit('515');
  assert.equal(h.ui.getUiStateForTest().sheetTileIndex, 26);
  gate.resolve();
  await flush();
  assert.equal(h.ui.getUiStateForTest().sheetTileIndex, 26);
  assert.equal(h.bid.value, '515');
  assert.equal(h.read().privateState.apRemaining, 2);
});

function city() {
  const config = structuredClone(buildWave08Config());
  Object.assign(config.modules, { rolesEnabled: false, objectivesEnabled: false, politicsEnabled: false, eventsEnabled: false });
  const players = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, name: id }));
  const bundle = { formatVersion: '1.0.0', seed: 'w9r2', config, configVersion: config.configVersion,
    gddVersion: config.gddVersion, players, commands: [] };
  const { draftOrder } = replayFromBundle(bundle).finalState;
  const first = [1, 3, 9, 11], second = [17, 19, 25, 27];
  const push = cmd => bundle.commands.push(cmd);
  draftOrder.forEach((playerId, i) => push({ type: 'year0_draft_land', playerId, tileIndex: first[i] }));
  for (let year = 1; year <= 3; year++) {
    if (year > 1) push({ type: 'advance_next_year' });
    draftOrder.forEach((playerId, i) => {
      if (year <= 2) {
        push({ type: 'bank_borrow', playerId, amount: 200 });
        push({ type: 'submit_construction', playerId, tileIndex: year === 1 ? first[i] : second[i], action: 'build', buildingType: 'C' });
        if (year === 1) push({ type: 'submit_sealed_bid', playerId, primaryTile: second[i], primaryBid: 490 });
      } else {
        push({ type: 'bank_borrow', playerId, amount: 250 });
        for (const tileIndex of [first[i], second[i]]) push({ type: 'submit_construction', playerId, tileIndex, action: 'upgrade' });
      }
    });
    push({ type: 'settle_year' });
  }
  return bundle;
}

test('W9-R2d · history and viewer summary match raw ledger Heat through a real recession trigger', () => {
  const bundle = city();
  const { finalState } = replayFromBundle(bundle);
  const transitions = finalState.ledger.filter(e => e.kind === 'heat_updated').map(e => e.detail);
  assert.equal(transitions.length, 3);
  const last = transitions.at(-1);
  assert.ok(last.recessionTriggered);
  const store = new WebSessionStore({ nowFn: () => 5000 });
  const { gameId } = store.importReplay(serializeReplayBundle(bundle));
  const { annualHistory, lastSettlementSummary: summary } = store.getViewerPayload(gameId, 'p1');
  assert.equal(summary.closingHeat, 15);
  assert.deepEqual(annualHistory.map(h => h.closingHeat), transitions.map(t => t.closingHeat));
  assert.deepEqual({
    history: annualHistory.map(h => h.rawHeatBeforeReset), summary: summary.rawHeatBeforeReset,
  }, {
    history: transitions.map(t => t.rawNextHeat), summary: last.rawNextHeat,
  });
});

function yearTwo() {
  const h = harness();
  assert.ok(h.send({ ...order, backupTile: 26, backupBid: 615 }).ok);
  assert.equal(h.read().privateState.freeCash, 1585);
  assert.ok(h.send(build).ok);
  function advance() {
    h.store.setReady(h.gameId, 'p1', true);
    assert.ok(h.store.advanceStage(h.gameId).ok);
  }
  advance();
  const summary = h.read().lastSettlementSummary;
  assert.equal(summary.endingCash, 1568);
  assert.equal(summary.completedBuildsCount, 1);
  assert.equal(summary.wonAuctionsCount, 1);
  advance();
  refresh(h);
  assert.equal(h.view.publicState.year, 2);
  return { h, summary };
}

test('W9-R2e · advancing the year preserves the previous settlement recap', () => {
  const { h, summary } = yearTwo();
  assert.deepEqual(h.view.lastSettlementSummary, summary);
});

test('W9-R2e · Assets identifies the pending security action, its real fee and tile', () => {
  const { h } = yearTwo();
  assert.ok(h.send({ type: 'submit_covert_action', playerId: 'p1', action: { kind: 'security', tileIndex: 1 } }).ok);
  refresh(h);
  const [pending] = h.view.privateState.ownCovertOrders;
  assert.equal(pending.action.kind, 'security');
  assert.equal(pending.feePaid, 150);
  assert.equal(pending.action.tileIndex, 1);
  const publicJson = JSON.stringify(h.view.publicState, (_, v) => typeof v === 'bigint' ? String(v) : v);
  assert.equal(publicJson.includes(pending.id), false);
  h.ui.openAssetsModal('pending');
  assert.ok(h.text.includes(h.i18n.translateCovertKind('security')), h.text);
  assert.match(h.html, /data-tile="1"|#0?1\b/);
  assert.match(h.text, /\$150/);
  assert.doesNotMatch(h.text, /\$0\b/);
});

test('W9-R2f · VI drawer returns a localized invalid integer message', async () => {
  const d = drawer();
  await d.bid('625.9');
  assert.equal(d.sent.length, 0);
  assert.doesNotMatch(d.notices.join(' '), /primary bid|positive whole integer/i);
});

test('W9-R2f · VI handles the duplicate code actually returned by the auction engine', () => {
  const h = harness();
  assert.ok(h.send(order).ok);
  const duplicate = h.send(order);
  assert.equal(duplicate.error.code, 'DUPLICATE_PRIMARY_TILE');
  const message = h.i18n.translateApiError(duplicate.error);
  assert.doesNotMatch(message, /already placed|primary bid|Player "p1"/);
  assert.match(message, /đấu|giá|phiếu|trùng/i);
});
