// Independent Wave 09 R1 checks. Run from the project root with Node's test runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { getMinimumSealedBid } from '../engine/auction.ts';
import { computeNextHeatAndMacroState } from '../engine/heat.ts';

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
  return { send, read, preview };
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
    get bid() { return bid; }, get text() { return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); } };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const order = { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 27, primaryBid: 525 };
const trigger = () => computeNextHeatAndMacroState({
  openingHeat: 89, wasRecession: false, playerCount: 4, constructionSpendB: 0, netVoluntaryDebtL: 900,
  cityEconomicRevenue: 1824, cityDesignCapacity: 2660,
});

test('Control · the engine accepts $480 on #27, rejects $479 and holds only the submitted amount', () => {
  const h = practice();
  assert.equal(h.send({ ...order, primaryBid: 479 }).ok, false);
  assert.equal(h.send({ ...order, primaryBid: 480 }).ok, true);
  assert.equal(h.read().privateState.freeCash, 1720);
  assert.equal(h.read().privateState.apRemaining, 2);
});

test('W9-R1 · the 3D inspector sends a legal sealed bid exactly once', async () => {
  const h = harness();
  h.ui.openTileInspector(27);
  h.edit('625');
  h.fire('submit-tile-bid', { tile: '27' });
  await flush();
  assert.equal(h.commands.length, 1);
  assert.ok(h.results[0].ok, h.results[0].error?.message);
  assert.equal(h.read().privateState.ownSealedBids[0].primaryTile, 27);
  assert.equal(h.read().privateState.lockedCash, 625);
});

test('W9-R1 · tile minimum matches engine auction rules', () => {
  const h = harness();
  h.ui.openTileInspector(27);
  const pub = h.view.publicState;
  assert.equal(Number(h.bid.min), getMinimumSealedBid(pub.tiles[27].basePrice, pub.config));
});

test('W9-R1 · malformed price cannot submit a different price', async () => {
  const h = harness();
  h.ui.openTileInspector(27);
  h.edit('625.9');
  h.fire('submit-tile-bid', { tile: '27' });
  await flush();
  assert.equal(h.commands.length, 0, JSON.stringify(h.commands));
});

test('W9-R1 · pending primary and backup are identifiable in the inspector', () => {
  const h = harness();
  assert.ok(h.send({ ...order, backupTile: 26, backupBid: 515 }).ok);
  Object.assign(h.view, h.read());
  h.ui.openTileInspector(27);
  assert.ok(h.text.includes('$525'), h.text);
  h.ui.openTileInspector(26);
  assert.ok(h.text.includes('$515'), h.text);
});

test('W9-R1 · the pending order points to #27 in Assets', () => {
  const h = harness();
  assert.ok(h.send(order).ok);
  Object.assign(h.view, h.read());
  h.ui.openAssetsModal('pending');
  assert.ok(h.text.includes('#27') && !h.text.includes('undefined'), h.text);
});

for (const via of ['rules', 'presentation', 'refresh']) {
  test('W9-R2 · a $525 bid survives ' + via, () => {
    const h = harness();
    h.ui.openTileInspector(27);
    h.edit('525');
    if (via === 'rules') { h.ui.openRulesModal(); h.ui.closeSheet(true); }
    if (via === 'presentation') h.ui.onPresentationUpdate(h.view.avatars);
    if (via === 'refresh') h.ui.onViewRendered(h.view);
    assert.equal(h.bid.value, '525');
    assert.equal(h.commands.length, 0);
  });
}

test('Control · current R preview is usable and consumes no AP', async () => {
  const h = harness();
  h.ui.openTileInspector(1);
  h.fire('choose-build-type', { btype: 'R' });
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  assert.ok(h.text.includes('+$93'), h.text);
  assert.equal(h.read().privateState.apRemaining, 3);
});

test('W9-R3 · delayed R preview cannot populate a C confirmation', async () => {
  const h = harness();
  const gate = Promise.withResolvers();
  const preview = h.bridge.runRawPreview;
  h.bridge.runRawPreview = async cmd => { const result = await preview(cmd); await gate.promise; return result; };
  h.ui.openTileInspector(1);
  h.fire('choose-build-type', { btype: 'R' });
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  h.fire('cancel-build-confirm');
  h.fire('choose-build-type', { btype: 'C' });
  assert.ok(h.text.includes('$300') && !h.text.includes('+$93'));
  gate.resolve();
  await flush();
  assert.ok(!h.text.includes('+$93'), h.text);
});

test('W9-R4 · market history agrees with the AC20 closing Heat', () => {
  const h = harness();
  const heat = trigger();
  assert.equal(heat.closingHeat, 15);
  h.view.annualHistory = [{ year: 1, macroState: 'overheat', cityEconomicRevenue: 1824,
    closingHeat: heat.closingHeat, recessionTriggered: heat.recessionTriggered, ownHoldingsProfit: 0 }];
  h.ui.openMarketModal('trends');
  assert.ok(h.text.includes('15') && !/→\s*30/.test(h.text), h.text);
});

test('W9-R4 · neither rulebook repeats the incorrect auction, reset, term or scoring rules', () => {
  const h = harness();
  const wrong = [];
  for (const lang of ['vi', 'en']) {
    const chapters = h.i18n.getRulebookChapters(lang);
    assert.equal(chapters.length, 14);
    const re = /tối thiểu bằng giá đất gốc|at least the base price|Heat đặt lại về 30|resetting Heat to 30|clean Mayoral term with >= \+15%|trong sạch với tăng trưởng doanh thu thành phố ≥ \+15%|thưởng Điểm Tín dụng|Credit bonus|Legacy ties break by terminal Net Worth|ưu tiên người có Tài sản ròng thực cao hơn/gi;
    wrong.push(...(JSON.stringify(chapters).match(re) ?? []));
  }
  assert.deepEqual(wrong, []);
});

test('W9-R5 · Vietnamese construction and preview have translated labels', async () => {
  const h = harness();
  h.ui.openTileInspector(1);
  h.fire('choose-build-type', { btype: 'R' });
  h.fire('preview-tile-build', { btype: 'R' });
  await flush();
  assert.equal(h.i18n.getLocale(), 'vi');
  assert.doesNotMatch(h.text, /Effective cost|One-time cost|Operating Profit Δ|1-Yr Net Benefit/);
});

test('W9-R6 · controller change shows the publicly projected contract lock and only that lock', () => {
  const h = harness('en');
  // Supply the public projection after a change in control. No private contract terms are necessary.
  const tile = h.view.publicState.tiles[1];
  const current = { ...tile, ownerCEO: 'p2', actingCEO: 'p1', shares: { p1: 4000, p2: 6000 }, buildContractLockedUntilStep2: true };
  const tiles = h.view.publicState.tiles.slice();
  tiles[1] = current;
  h.view.publicState = { ...h.view.publicState, tiles };
  h.ui.openTileInspector(1);
  assert.ok(h.text.includes(h.i18n.t('tileLockNotice')), h.text);
  current.buildContractLockedUntilStep2 = false;
  h.ui.openTileInspector(1);
  assert.ok(!h.text.includes(h.i18n.t('tileLockNotice')));
});

test('W9-R7 · after spending all AP the guide stops directing the player to build or bid', () => {
  const h = harness();
  for (const primaryTile of [27, 26, 25]) assert.ok(h.send({ ...order, primaryTile }).ok);
  const view = h.read();
  assert.equal(view.privateState.apRemaining, 0);
  assert.equal(view.privateState.ownSealedBids.length, 3);
  const guide = h.ui.computeGuidance(view);
  assert.doesNotMatch(guide.text, /Chạm một ô để xây\/đấu giá/);
});
