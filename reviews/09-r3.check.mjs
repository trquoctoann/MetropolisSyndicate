// Independent Wave 09 R3 checks. Run from the project root with Node's test runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';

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

// Run the real Actions drawer with a controllable transport and actual store forecasts.
function drawer(tile = 1, locale = 'vi') {
  const game = practice();
  const nodes = new Map(), sent = [], notices = [], requests = [];
  let hold;
  function el(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, value: '', style: {}, dataset: {}, children: [], events: {},
      classList: {
        flags: new Set(),
        add(k) { this.flags.add(k); }, remove(k) { this.flags.delete(k); },
        contains(k) { return this.flags.has(k); }, toggle() {},
      },
      addEventListener(type, listener) { this.events[type] = listener; },
      appendChild(child) { if (id === 'toast-stack') notices.push(child.textContent); },
      querySelectorAll: () => [], remove() {}, insertBefore() {}, replaceChildren() {},
    });
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    document: { getElementById: el, querySelector: el, createElement: el, querySelectorAll: () => [],
      documentElement: {}, body: el('body') },
    navigator: { language: locale }, setTimeout() {}, setInterval() {}, clearInterval() {}, CSS: { escape: s => s },
    async fetch(path, opts) {
      if (path.endsWith('/preview')) {
        const cmd = JSON.parse(opts.body).command;
        requests.push(cmd);
        const preview = game.preview(cmd);
        assert.ok(preview.ok);
        const pending = hold;
        hold = undefined;
        if (pending) await pending.promise;
        const data = pending?.rejectPreview
          ? { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH' } }
          : { ok: true, preview };
        return { status: data.ok ? 200 : 400, json: async () => data };
      }
      if (path.endsWith('/command')) {
        sent.push(JSON.parse(opts.body).command);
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
  Object.assign(state, { gameId: game.gameId, viewerId: view.viewerId, view, selectedTileIndex: tile });
  render();

  function edit(id, value) {
    const target = el(id);
    target.value = String(value);
    el('.desk-column').events.input({ target });
    el('.desk-column').events.change({ target });
  }
  const click = action => act({ dataset: { action } });
  function defer(rejectPreview = false) {
    const gate = Promise.withResolvers();
    hold = { promise: gate.promise, rejectPreview };
    return gate.resolve;
  }
  function panel() {
    if (el('preview-panel').classList.contains('hidden')) return '';
    return (el('preview-subtitle').textContent + ' ' + el('preview-body').innerHTML)
      .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (tile === 1) {
    edit('input-build-action', 'build');
    edit('input-build-type', 'R');
  } else {
    edit('input-primary-bid', '525');
    edit('input-backup-tile', '');
    edit('input-backup-bid', '');
  }
  return { ...game, edit, click, defer, panel, el, notices, requests, sent };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('Control · current R preview in Actions uses live values and spends no AP', async () => {
  const d = drawer();
  await d.click('preview-build');
  assert.match(d.panel(), /\+\$93\b/);
  assert.match(d.panel(), /\$2[.,]000\b/);
  assert.equal(d.read().privateState.apRemaining, 3);
  assert.equal(d.sent.length, 0);
});

test('Control · explicitly refreshing a changed bid returns its actual remaining cash', async () => {
  const d = drawer(27);
  await d.click('preview-sealed-bid');
  assert.match(d.panel(), /\$1[.,]675\b/);
  d.edit('input-primary-bid', '950');
  await d.click('preview-sealed-bid');
  assert.equal(d.requests.at(-1).primaryBid, 950);
  assert.match(d.panel(), /\$1[.,]250\b/);
  assert.equal(d.read().privateState.freeCash, 2200);
});

test('W9-R3a · editing a bid retires the old projection before the next request', async () => {
  const d = drawer(27);
  await d.click('preview-sealed-bid');
  assert.match(d.panel(), /\$1[.,]675\b/);
  d.edit('input-primary-bid', '950');
  await flush();
  assert.doesNotMatch(d.panel(), /\$1[.,]675\b/);
});

test('W9-R3a · a late R forecast cannot populate the current C decision in Actions', async () => {
  const d = drawer(), release = d.defer();
  const task = d.click('preview-build');
  await flush();
  assert.equal(d.requests[0].buildingType, 'R');
  d.edit('input-build-type', 'C');
  release();
  await task;
  assert.doesNotMatch(d.panel(), /\+\$93\b|\$2[.,]000\b/);
  await d.click('preview-build');
  assert.equal(d.requests.at(-1).buildingType, 'C');
  assert.match(d.panel(), /\$1[.,]900\b/);
});

test('W9-R3a · a stale rejected preview does not issue a toast for a newer choice', async () => {
  const d = drawer(), release = d.defer(true);
  const task = d.click('preview-build');
  await flush();
  assert.equal(d.requests[0].buildingType, 'R');
  d.edit('input-build-type', 'C');
  release();
  await task;
  assert.deepEqual(d.notices, []);
});

test('Control · a newer explicit C preview wins even when an earlier R reply arrives last', async () => {
  const d = drawer(), release = d.defer();
  const old = d.click('preview-build');
  await flush();
  d.edit('input-build-type', 'C');
  await d.click('preview-build');
  release();
  await old;
  assert.match(d.panel(), /\$1[.,]900\b/);
  assert.doesNotMatch(d.panel(), /\+\$93\b/);
});

for (const locale of ['vi', 'en']) {
  test('W9-R3b · ' + locale + ' distinguishes the cash change from the balance', async () => {
    const d = drawer(1, locale);
    await d.click('preview-build');
    assert.match(d.panel(), /\$2[.,]000\b/);
    assert.doesNotMatch(d.panel(), /(?:Tiền khả dụng|Free cash)\s*:?\s*[-−]\$200\b/i);
  });
}

test('W9-R3b · VI forecast heading and ownership text follow the active language', async () => {
  const d = drawer();
  await d.click('preview-build');
  assert.match(d.panel(), /\+\$93\b/);
  assert.doesNotMatch(d.panel(), /BUILD R on|Ownership Changes/i);
});

test('W9-R3b · VI invalid maturity feedback is localized before dispatch', async () => {
  const d = drawer();
  for (const [id, v] of Object.entries({ counterparty: 'p2', role: 'lender', principal: 300, rate: 10, maturity: 13 })) {
    d.edit('p2p-' + id, v);
  }
  await d.click('propose-p2p');
  assert.equal(d.sent.length, 0);
  const feedback = d.notices.join(' ') + ' ' + (d.el('p2p-loan-panel').innerHTML || '');
  assert.doesNotMatch(feedback, /maturity year must be|whole integer between/i);
  assert.match(feedback, /năm|đáo hạn/i);
});
