import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  applyCommand,
  createGame,
  createReplayBundle,
  DEFAULT_CONFIG,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';
import { startWebServer, type WebServerHandle } from '../node/web-server.ts';
import { WebSessionStore, type WebViewerPayload } from '../node/web-session.ts';

interface MiniNode {
  id: string;
  value: string;
  checked: boolean;
  textContent: string;
  innerHTML: string;
  hidden: boolean;
  disabled: boolean;
  readOnly: boolean;
  scrollTop: number;
  scrollHeight: number;
  title: string;
  placeholder: string;
  className: string;
  validity: { badInput: boolean };
  dataset: Record<string, string>;
  style: Record<string, string>;
  children: MiniNode[];
  options: Array<{ textContent: string; value: string }>;
  classList: {
    set: Set<string>;
    add(...cls: string[]): void;
    remove(...cls: string[]): void;
    contains(cls: string): boolean;
    toggle(cls: string, force?: boolean): boolean;
  };
  events: Record<string, Array<(ev: unknown) => unknown>>;
  addEventListener(type: string, fn: (ev: unknown) => unknown): void;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(child: MiniNode): void;
  replaceChildren(...kids: MiniNode[]): void;
  querySelectorAll(sel?: string): MiniNode[];
  querySelector(sel?: string): MiniNode | null;
  closest(sel: string): MiniNode | null;
  insertBefore(child: MiniNode): void;
  remove(): void;
  focus(): void;
  click(): void;
}

function makeMiniNode(id: string): MiniNode {
  const cls = new Set<string>();
  const attrs: Record<string, string> = {};
  const node: MiniNode = {
    id,
    value: '',
    checked: false,
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    readOnly: false,
    scrollTop: 0,
    scrollHeight: 0,
    title: '',
    placeholder: '',
    className: '',
    validity: { badInput: false },
    dataset: {},
    style: {},
    children: [],
    options: [],
    classList: {
      set: cls,
      add(...names: string[]) {
        for (const n of names) cls.add(n);
      },
      remove(...names: string[]) {
        for (const n of names) cls.delete(n);
      },
      contains(n: string) {
        return cls.has(n);
      },
      toggle(n: string, force?: boolean) {
        if (force === undefined) {
          if (cls.has(n)) {
            cls.delete(n);
            return false;
          }
          cls.add(n);
          return true;
        }
        if (force) cls.add(n);
        else cls.delete(n);
        return force;
      },
    },
    events: {},
    addEventListener(type, fn) {
      if (!node.events[type]) node.events[type] = [];
      node.events[type]!.push(fn);
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.hasOwn(attrs, k) ? attrs[k]! : null;
    },
    appendChild(child) {
      node.children.push(child);
    },
    replaceChildren(...kids) {
      node.children = [...kids];
    },
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    closest() {
      return null;
    },
    insertBefore() {},
    remove() {},
    focus() {},
    click() {
      for (const fn of node.events.click || []) fn({ target: node, currentTarget: node });
    },
  };
  return node;
}

/**
 * Integrated browser VM harness loading the REAL `i18n.js`, `avatars.js`, `ui-shell.js`,
 * and `app.js` together against an in-process HTTP server so bidirectional Inspector <->
 * Actions Drawer synchronization, preview lifecycles, and live locale switching are tested
 * end-to-end without mocks.
 */
async function withIntegratedClient(
  fn: (ctx: {
    baseUrl: string;
    server: WebServerHandle;
    store: WebSessionStore;
    el: (id: string) => MiniNode;
    editDrawer: (id: string, value: string, badInput?: boolean) => void;
    editInspector: (id: string, value: string, badInput?: boolean) => void;
    changeInspectorSelect: (id: string, w9Change: string, value: string) => Promise<void>;
    clickInspector: (act: string, extraDataset?: Record<string, string>) => Promise<void>;
    clickDrawer: (action: string, extraDataset?: Record<string, string>) => Promise<void>;
    getUI: () => Record<string, unknown>;
    getI18n: () => Record<string, unknown>;
    getAppState: () => Record<string, unknown>;
    toasts: () => string[];
    sentCommands: () => Array<{ command: GameCommand; viewerId: string }>;
    setCommandHook: (
      hook: null | ((path: string, body: unknown, realFetch: () => Promise<{ status: number; data: unknown }>) => Promise<{ status: number; data: unknown }>),
    ) => void;
    setPreviewHook: (
      hook: null | ((path: string, body: unknown, realFetch: () => Promise<{ status: number; data: unknown }>) => Promise<{ status: number; data: unknown }>),
    ) => void;
    loadHotseatGame: (gameId: string, viewerId?: string) => Promise<void>;
  }) => Promise<void>,
  initialLocale = 'en',
) {
  const server = await startWebServer({ port: 0, host: '127.0.0.1' });
  const baseUrl = server.url;
  const nodes = new Map<string, MiniNode>();
  const toastLog: string[] = [];
  const sentCmds: Array<{ command: GameCommand; viewerId: string }> = [];
  let commandHook:
    | null
    | ((
        path: string,
        body: unknown,
        realFetch: () => Promise<{ status: number; data: unknown }>,
      ) => Promise<{ status: number; data: unknown }>) = null;
  let previewHook:
    | null
    | ((
        path: string,
        body: unknown,
        realFetch: () => Promise<{ status: number; data: unknown }>,
      ) => Promise<{ status: number; data: unknown }>) = null;

  function syncHtmlInputs(html: string) {
    for (const m of html.matchAll(/<input\b([^>]*)>/g)) {
      const tag = m[1]!;
      const id = tag.match(/\bid="([^"]+)"/)?.[1];
      if (!id) continue;
      const n = getEl(id);
      const val = tag.match(/\bvalue="([^"]*)"/)?.[1];
      if (val !== undefined) n.value = val;
      n.disabled = /\bdisabled\b/.test(tag);
    }
    for (const m of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
      const id = m[1]!.match(/\bid="([^"]+)"/)?.[1];
      if (!id) continue;
      const n = getEl(id);
      const sel = m[2]!.match(/<option\b[^>]*value="([^"]*)"[^>]*\bselected\b/);
      n.value = sel ? sel[1]! : '';
    }
  }

  function getEl(id: string): MiniNode {
    if (!nodes.has(id)) {
      const n = makeMiniNode(id);
      if (id === 'toast-stack') {
        n.appendChild = (child) => {
          toastLog.push(child.textContent);
          n.children.push(child);
        };
      }
      if (id === 'tile-actions-card' || id === 'w9-sheet') {
        let backing = '';
        Object.defineProperty(n, 'innerHTML', {
          get: () => backing,
          set: (v: string) => {
            backing = String(v);
            syncHtmlInputs(backing);
          },
          configurable: true,
        });
      }
      nodes.set(id, n);
    }
    return nodes.get(id)!;
  }

  const body = makeMiniNode('body');
  const localeBtns = [
    Object.assign(makeMiniNode('loc-en'), { dataset: { w9Act: 'set-locale', locale: 'en' } }),
    Object.assign(makeMiniNode('loc-vi'), { dataset: { w9Act: 'set-locale', locale: 'vi' } }),
  ];

  const sandbox: Record<string, unknown> = {
    console,
    URL,
    Blob: globalThis.Blob,
    BigInt,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Math,
    Date,
    JSON,
    Promise,
    Error,
    RegExp,
    Intl,
    CSS: { escape: (s: string) => s },
    localStorage: (() => {
      const map = new Map<string, string>([['metropolis-locale', initialLocale]]);
      return {
        getItem(k: string) {
          return map.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          map.set(k, String(v));
        },
      };
    })(),
    navigator: { language: initialLocale },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    document: {
      body,
      activeElement: null,
      documentElement: { lang: initialLocale },
      getElementById: (id: string) => getEl(id),
      querySelector: (sel: string) => getEl(sel),
      querySelectorAll: (sel: string) => (sel === '.w9-locale-btn' ? localeBtns : []),
      createElement: (tag: string) => makeMiniNode(tag),
      addEventListener: () => {},
    },
    window: { addEventListener: () => {} },
    fetch: async (path: string, opts?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      if (path === '/api/games' && (!opts || !opts.method || opts.method === 'GET')) {
        return { status: 200, json: async () => ({ ok: true, games: [] }) };
      }
      const realFetch = async () => {
        const res = await globalThis.fetch(baseUrl + path, opts);
        const data = await res.json();
        return { status: res.status, data };
      };
      if (path.endsWith('/command') && opts?.body) {
        const parsed = JSON.parse(opts.body) as { command: GameCommand; viewerId: string };
        sentCmds.push(parsed);
        if (commandHook) {
          const out = await commandHook(path, parsed, realFetch);
          return { status: out.status, json: async () => out.data };
        }
      }
      if (path.endsWith('/preview') && opts?.body && previewHook) {
        const parsed = JSON.parse(opts.body);
        const out = await previewHook(path, parsed, realFetch);
        return { status: out.status, json: async () => out.data };
      }
      const out = await realFetch();
      return { status: out.status, json: async () => out.data };
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of ['web/i18n.js', 'web/avatars.js', 'web/ui-shell.js', 'web/app.js']) {
    const src = readFileSync(file, 'utf8');
    vm.runInContext(src, sandbox, { filename: file });
  }
  vm.runInContext(
    'globalThis.__r3 = { appState, handleDeskAction, openSeatWithPrivacyCheck, applyViewPayload, refreshCurrentView, renderGameView };',
    sandbox,
  );
  const r3 = sandbox.__r3 as {
    appState: Record<string, unknown>;
    handleDeskAction: (btn: { dataset: Record<string, string> }) => Promise<void>;
    openSeatWithPrivacyCheck: (opts: Record<string, unknown>) => Promise<void>;
    applyViewPayload: (view: WebViewerPayload) => boolean;
    refreshCurrentView: () => Promise<boolean>;
    renderGameView: () => void;
  };
  const ui = sandbox.MetropolisUI as Record<string, (...args: unknown[]) => unknown>;
  const i18n = sandbox.MetropolisI18n as Record<string, (...args: unknown[]) => unknown>;

  try {
    await fn({
      baseUrl,
      server,
      store: server.store,
      el: getEl,
      editDrawer(id, value, badInput = false) {
        const target = getEl(id);
        target.value = String(value);
        target.validity = { badInput };
        const desk = getEl('.desk-column');
        for (const h of desk.events.input || []) h({ target });
        for (const h of desk.events.change || []) h({ target });
      },
      editInspector(id, value, badInput = false) {
        const target = getEl(id);
        target.value = String(value);
        target.validity = { badInput };
        const sheet = getEl('w9-sheet');
        for (const h of sheet.events.input || []) h({ target });
      },
      async changeInspectorSelect(id, w9Change, value) {
        const target = getEl(id);
        target.value = String(value);
        target.dataset = { ...target.dataset, w9Change };
        const sheet = getEl('w9-sheet');
        for (const h of sheet.events.change || []) await h({ target });
      },
      async clickInspector(w9Act, extraDataset = {}) {
        const btn = makeMiniNode('btn');
        btn.dataset = { w9Act, ...extraDataset };
        const sheet = getEl('w9-sheet');
        const ev = { target: { closest: () => btn } };
        for (const h of sheet.events.click || []) await h(ev);
      },
      async clickDrawer(action, extraDataset = {}) {
        await r3.handleDeskAction({ dataset: { action, ...extraDataset } });
      },
      getUI: () => ui as Record<string, unknown>,
      getI18n: () => i18n as Record<string, unknown>,
      getAppState: () => r3.appState,
      toasts: () => toastLog,
      sentCommands: () => sentCmds,
      setCommandHook: (h) => {
        commandHook = h;
      },
      setPreviewHook: (h) => {
        previewHook = h;
      },
      async loadHotseatGame(gameId: string, viewerId = 'p1') {
        const view = server.store.getViewerPayload(gameId, viewerId);
        r3.appState.gameId = gameId;
        r3.appState.viewerId = viewerId;
        r3.applyViewPayload(view);
      },
    });
  } finally {
    await server.close();
  }
}

describe('Wave 09 Revision 3 Fixes (W9-R2a through W9-R2f & Startup 404)', () => {
  it('W9-R2a: synchronizes bid drafts bidirectionally between Inspector and Drawer, validates locally, guards double-click, and clears on seat change', async () => {
    await withIntegratedClient(async (c) => {
      const { gameId } = c.store.createSession({
        seed: 'wave08-playtest-01',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
          id: `p${idx + 1}`,
          name,
          ...(idx === 0
            ? { kind: 'human' as const }
            : { kind: 'bot' as const, botStrategy: 'adaptive' as const }),
        })),
        modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      c.store.stepBots(gameId);
      assert.equal(c.store.submitPlayerCommand(gameId, 'p1', { type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 }).ok, true);
      c.store.stepBots(gameId);
      await c.loadHotseatGame(gameId, 'p1');

      const ui = c.getUI() as {
        openTileInspector: (i: number) => void;
        openRulesModal: (ch?: string) => void;
        closeSheet: (restore?: boolean) => void;
        getUiStateForTest: () => Record<string, unknown>;
      };

      // Edit #27 in 3D Inspector: primary $525, backup #26 at $615
      ui.openTileInspector(27);
      c.editInspector('w9-sealed-bid-amt', '525');
      await c.changeInspectorSelect('w9-sealed-backup-tile', 'sealed-backup-tile', '26');
      c.editInspector('w9-sealed-backup-amt', '615');

      // Survives Rules lookup and return
      ui.openRulesModal('auction');
      ui.closeSheet(true);
      assert.equal(c.el('w9-sealed-bid-amt').value, '525');
      assert.equal(c.el('w9-sealed-backup-tile').value, '26');
      assert.equal(c.el('w9-sealed-backup-amt').value, '615');

      // Open Actions drawer -> exact same draft transfers cleanly
      await c.clickInspector('open-actions-tile');
      assert.equal(c.el('input-primary-bid').value, '525');
      assert.equal(c.el('input-backup-tile').value, '26');
      assert.equal(c.el('input-backup-bid').value, '615');

      // Edit in Drawer -> re-open #27 in Inspector -> synchronized in reverse direction too
      c.editDrawer('input-primary-bid', '540');
      ui.openTileInspector(27);
      assert.equal(c.el('w9-sealed-bid-amt').value, '540');
      assert.equal(c.el('w9-sealed-backup-tile').value, '26');
      assert.equal(c.el('w9-sealed-backup-amt').value, '615');

      // Drawer local validation blocks below-min ($479) and decimals ($625.9) with 0 requests
      await c.clickInspector('open-actions-tile');
      c.editDrawer('input-primary-bid', '479');
      await c.clickDrawer('submit-sealed-bid');
      assert.equal(c.sentCommands().length, 0);

      c.editDrawer('input-primary-bid', '625.9');
      await c.clickDrawer('submit-sealed-bid');
      assert.equal(c.sentCommands().length, 0);

      // Delayed double-click through Drawer dispatches exactly once
      c.editDrawer('input-primary-bid', '525');
      c.editDrawer('input-backup-tile', '');
      const gate = Promise.withResolvers<void>();
      let firstEntered = Promise.withResolvers<void>();
      c.setCommandHook(async (_path, _body, realFetch) => {
        firstEntered.resolve();
        await gate.promise;
        return realFetch();
      });
      const p1 = c.clickDrawer('submit-sealed-bid');
      const p2 = c.clickDrawer('submit-sealed-bid');
      await firstEntered.promise;
      gate.resolve();
      await Promise.all([p1, p2]);
      c.setCommandHook(null);

      assert.equal(c.sentCommands().length, 1);
      const after = c.store.getViewerPayload(gameId, 'p1');
      assert.equal(after.privateState.apRemaining, 2);
      assert.equal(after.privateState.ownSealedBids.length, 1);
      assert.equal(after.privateState.ownSealedBids[0]!.primaryTile, 27);
      assert.equal(after.privateState.ownSealedBids[0]!.primaryBid, 525);

      // Duplicate primary on #27 blocked locally with 0 extra network requests
      await c.clickDrawer('submit-sealed-bid');
      assert.equal(c.sentCommands().length, 1);

      // Transport failure preserves draft and unlocks button for retry on #26
      ui.openTileInspector(26);
      c.editInspector('w9-sealed-bid-amt', '530');
      c.setCommandHook(async () => {
        throw new Error('simulated disconnect');
      });
      await c.clickInspector('submit-tile-bid', { tile: '26' });
      c.setCommandHook(null);
      assert.equal((ui.getUiStateForTest().bidSubmitting as boolean), false);
      assert.equal(c.el('w9-sealed-bid-amt').value, '530');
      assert.doesNotMatch(c.el('w9-sheet').innerHTML, /data-w9-act="submit-tile-bid"[^>]*disabled/);

      // Seat change / desk clear purges all private bid drafts
      (c.getUI() as { onDeskCleared: () => void }).onDeskCleared();
      assert.deepEqual(Object.keys(ui.getUiStateForTest().tileDrafts as Record<string, unknown>), []);
    }, 'en');
  });

  it('W9-R2b: retires preview on any context change (loan or remote Ready) with unchanged CEO, preserves clock/avatar updates, and handles out-of-order responses', async () => {
    await withIntegratedClient(async (c) => {
      const { gameId } = c.store.createSession({
        seed: 'wave09-r3-preview',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
          id: `p${idx + 1}`,
          name,
          kind: 'human' as const,
        })),
        modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const picks = [1, 2, 3, 5];
      for (let i = 0; i < 4; i++) {
        const cur = c.store.getViewerPayload(gameId, 'p1');
        const active = cur.publicState.draftOrder[cur.publicState.draftCursor]!;
        assert.equal(c.store.submitPlayerCommand(gameId, active, { type: 'year0_draft_land', playerId: active, tileIndex: picks[i]! }).ok, true);
      }
      await c.loadHotseatGame(gameId, 'p1');
      const ownerTile = c.store.getViewerPayload(gameId, 'p1').publicState.tiles.find((t) => t.actingCEO === 'p1')!.index;

      const ui = c.getUI() as {
        openTileInspector: (i: number) => void;
        onViewRendered: (v: WebViewerPayload) => void;
        onPresentationUpdate: (a: Record<string, unknown>) => void;
        updateClockMirror: (txt: string, paused: boolean) => void;
        getUiStateForTest: () => Record<string, unknown>;
      };

      // Initial R1 preview shows projectedFreeCash = freeCash - 200
      ui.openTileInspector(ownerTile);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      await c.clickInspector('preview-tile-build', { btype: 'R' });
      const initFree = c.store.getViewerPayload(gameId, 'p1').privateState.freeCash;
      const firstPreview = ui.getUiStateForTest().inspectorPreview as { projectedFreeCash: number };
      assert.equal(firstPreview.projectedFreeCash, initFree - 200);
      assert.equal(c.store.getViewerPayload(gameId, 'p1').privateState.apRemaining, 3);

      // Clock tick & avatar presentation update at unchanged revision preserve current preview
      ui.updateClockMirror('01:55', false);
      ui.onPresentationUpdate({});
      assert.equal((ui.getUiStateForTest().inspectorPreview as { projectedFreeCash: number }).projectedFreeCash, initFree - 200);

      // Borrow $100 -> revision & cash change while actingCEO stays p1 -> stale preview immediately retires
      assert.equal(c.store.submitPlayerCommand(gameId, 'p1', { type: 'bank_borrow', playerId: 'p1', amount: 100 }).ok, true);
      await c.loadHotseatGame(gameId, 'p1');
      assert.equal(ui.getUiStateForTest().inspectorPreview, null);
      assert.equal(ui.getUiStateForTest().inspectorPreviewLoading, false);

      // Fresh preview reflects the new +$100 cash
      await c.clickInspector('preview-tile-build', { btype: 'R' });
      assert.equal((ui.getUiStateForTest().inspectorPreview as { projectedFreeCash: number }).projectedFreeCash, initFree - 100);

      // Delayed preview interrupted by another player marking Ready -> spinner clears immediately, stale response ignored
      const delayed = Promise.withResolvers<void>();
      let entered = Promise.withResolvers<void>();
      c.setPreviewHook(async (_p, _b, realFetch) => {
        entered.resolve();
        await delayed.promise;
        return realFetch();
      });
      const pendingPreview = c.clickInspector('preview-tile-build', { btype: 'R' });
      await entered.promise;
      assert.equal(ui.getUiStateForTest().inspectorPreviewLoading, true);

      c.store.setReady(gameId, 'p2', true);
      await c.loadHotseatGame(gameId, 'p1');
      assert.equal(ui.getUiStateForTest().inspectorPreviewLoading, false);
      assert.equal(ui.getUiStateForTest().inspectorPreview, null);

      c.setPreviewHook(null);
      // Launch a current preview BEFORE the old one resolves
      await c.clickInspector('preview-tile-build', { btype: 'R' });
      assert.equal((ui.getUiStateForTest().inspectorPreview as { projectedFreeCash: number }).projectedFreeCash, initFree - 100);

      // Now let the stale response arrive -> cannot overwrite or disturb current preview
      delayed.resolve();
      await pendingPreview;
      assert.equal((ui.getUiStateForTest().inspectorPreview as { projectedFreeCash: number }).projectedFreeCash, initFree - 100);
      assert.equal(ui.getUiStateForTest().inspectorPreviewLoading, false);
      assert.equal(c.store.getViewerPayload(gameId, 'p1').privateState.apRemaining, 3);
    }, 'en');
  });

  it('W9-R2c: re-enables build confirmation immediately after rejection or transport error, and scopes delayed #27 completion away from #26 or Rules', async () => {
    await withIntegratedClient(async (c) => {
      const { gameId } = c.store.createSession({
        seed: 'wave08-playtest-01',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
          id: `p${idx + 1}`,
          name,
          ...(idx === 0
            ? { kind: 'human' as const }
            : { kind: 'bot' as const, botStrategy: 'adaptive' as const }),
        })),
        modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      c.store.stepBots(gameId);
      assert.equal(c.store.submitPlayerCommand(gameId, 'p1', { type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 }).ok, true);
      c.store.stepBots(gameId);
      await c.loadHotseatGame(gameId, 'p1');

      const ui = c.getUI() as {
        openTileInspector: (i: number) => void;
        openRulesModal: (ch?: string) => void;
        getUiStateForTest: () => Record<string, unknown>;
      };

      // 1) Simulated server HTTP 400 rejection on eligible build -> button immediately re-enabled for retry
      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      c.setCommandHook(async () => ({
        status: 400,
        data: { ok: false, error: { code: 'TRANSIENT_TEST', message: 'Temporary error' } },
      }));
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      assert.equal(ui.getUiStateForTest().confirmSubmitting, false);
      assert.doesNotMatch(c.el('w9-sheet').innerHTML, /data-w9-act="confirm-tile-build"[^>]*disabled/);

      // 2) Simulated transport exception -> button immediately re-enabled & form stays open
      c.setCommandHook(async () => {
        throw new Error('network dropped');
      });
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      c.setCommandHook(null);
      assert.equal(ui.getUiStateForTest().confirmSubmitting, false);
      assert.equal(ui.getUiStateForTest().sheetTileIndex, 1);
      assert.doesNotMatch(c.el('w9-sheet').innerHTML, /data-w9-act="confirm-tile-build"[^>]*disabled/);

      // Immediate retry succeeds cleanly
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      assert.equal(c.store.getViewerPayload(gameId, 'p1').privateState.ownConstructionOrders.length, 1);

      // 3) Delayed #27 bid resolves AFTER user navigates to #26 and types 515 -> #26 stays open with 515
      ui.openTileInspector(27);
      c.editInspector('w9-sealed-bid-amt', '525');
      const gate = Promise.withResolvers<void>();
      const entered = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, _b, realFetch) => {
        entered.resolve();
        await gate.promise;
        return realFetch();
      });
      const bidPromise = c.clickInspector('submit-tile-bid', { tile: '27' });
      await entered.promise;

      ui.openTileInspector(26);
      c.editInspector('w9-sealed-bid-amt', '515');

      gate.resolve();
      await bidPromise;
      c.setCommandHook(null);

      const st = ui.getUiStateForTest();
      assert.equal(st.sheetMode, 'tile');
      assert.equal(st.sheetTileIndex, 26);
      assert.equal(st.bidSubmitting, false);
      assert.equal(c.el('w9-sealed-bid-amt').value, '515');
      assert.equal((st.tileDrafts as Record<string, unknown>)[27], undefined);
      assert.equal(((st.tileDrafts as Record<string, { primaryBidRaw: string }>)[26])?.primaryBidRaw, '515');

      // 4) Delayed #26 bid resolves AFTER user opens Rules -> Rules stays open!
      const gate2 = Promise.withResolvers<void>();
      const entered2 = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, _b, realFetch) => {
        entered2.resolve();
        await gate2.promise;
        return realFetch();
      });
      const bid2 = c.clickInspector('submit-tile-bid', { tile: '26' });
      await entered2.promise;
      ui.openRulesModal('auction');
      gate2.resolve();
      await bid2;
      c.setCommandHook(null);
      assert.equal(ui.getUiStateForTest().sheetMode, 'rules');
    }, 'en');
  });

  it('W9-R2d: annualHistory and lastSettlementSummary match authoritative Step 10a rawNextHeat through cooling, recession reset, recovery, reconnect, and replay import', () => {
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const created = store.createSession({
      seed: 'wave09-r3-heat-reset',
      mode: 'multiplayer',
      schemaVersion: '1.3.0',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'human' },
        { id: 'p4', name: 'Devon', kind: 'human' },
      ],
      modules: { politicsEnabled: false, insuranceEnabled: false, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    const gameId = created.gameId;
    const tokens: Record<string, string> = { p1: created.seatToken! };
    for (const name of ['Bob', 'Clara', 'Devon']) {
      const joined = store.joinRoom(created.roomCode!, { playerName: name });
      tokens[joined.seatId] = joined.seatToken;
    }

    // Draft tiles for all 4 humans
    const draftPicks = [1, 2, 3, 5];
    for (let i = 0; i < 4; i++) {
      const v = store.getViewerPayload(gameId, 'p1', tokens.p1);
      const pid = v.publicState.draftOrder[v.publicState.draftCursor]!;
      assert.equal(
        store.submitPlayerCommand(gameId, pid, { type: 'year0_draft_land', playerId: pid, tileIndex: draftPicks[i]! }, tokens[pid]).ok,
        true,
      );
    }

    const ownedBy = (pid: string) =>
      store.getViewerPayload(gameId, pid, tokens[pid]).publicState.tiles.find((t) => t.actingCEO === pid)!.index;

    // Year 1: build C1 on each player's plot + bid on 1 unowned plot each + borrow max allowed debt
    const y1Bids = [6, 7, 9, 10];
    for (let idx = 0; idx < 4; idx++) {
      const pid = `p${idx + 1}`;
      const tileIndex = ownedBy(pid);
      assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_construction', playerId: pid, tileIndex, action: 'build', buildingType: 'C' }, tokens[pid]).ok, true);
      const bidTile = store.getViewerPayload(gameId, pid, tokens[pid]).publicState.tiles[y1Bids[idx]!]!;
      const minBid = Math.ceil((bidTile.basePrice * 80) / 100);
      assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_sealed_bid', playerId: pid, primaryTile: y1Bids[idx]!, primaryBid: minBid }, tokens[pid]).ok, true);
      const vp = store.getViewerPayload(gameId, pid, tokens[pid]);
      const cap = Math.max(0, vp.viewerMaxDebt - vp.privateState.bankDebt);
      if (cap > 0) {
        assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'bank_borrow', playerId: pid, amount: cap }, tokens[pid]).ok, true);
      }
    }
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // settle Y1
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // advance to Y2

    // Year 2: upgrade all 4 to C2 + bid on high-value tiles + borrow max allowed debt
    const y2Bids = [27, 26, 25, 29];
    for (let idx = 0; idx < 4; idx++) {
      const pid = `p${idx + 1}`;
      const tileIndex = ownedBy(pid);
      assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_construction', playerId: pid, tileIndex, action: 'upgrade' }, tokens[pid]).ok, true);
      assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_sealed_bid', playerId: pid, primaryTile: y2Bids[idx]!, primaryBid: 500 }, tokens[pid]).ok, true);
      const vp = store.getViewerPayload(gameId, pid, tokens[pid]);
      const cap = Math.max(0, vp.viewerMaxDebt - vp.privateState.bankDebt);
      if (cap > 0) {
        assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'bank_borrow', playerId: pid, amount: cap }, tokens[pid]).ok, true);
      }
    }
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // settle Y2
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // advance to Y3

    // Year 3: upgrade all 4 to C3 + build C1 on newly won plots + borrow max allowed debt to trigger Recession (rawNextHeat >= 90 -> resets to 15)
    for (let idx = 0; idx < 4; idx++) {
      const pid = `p${idx + 1}`;
      const vp0 = store.getViewerPayload(gameId, pid, tokens[pid]);
      const myTiles = vp0.publicState.tiles.filter((t) => t.actingCEO === pid && t.kind === 'buildable');
      for (const tl of myTiles) {
        if (tl.building && tl.building.level < 3) {
          assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_construction', playerId: pid, tileIndex: tl.index, action: 'upgrade' }, tokens[pid]).ok, true);
        } else if (!tl.building && tl.acquiredYear !== null && tl.acquiredYear < 3) {
          assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'submit_construction', playerId: pid, tileIndex: tl.index, action: 'build', buildingType: 'C' }, tokens[pid]).ok, true);
        }
      }
      const vp = store.getViewerPayload(gameId, pid, tokens[pid]);
      const cap = Math.max(0, vp.viewerMaxDebt - vp.privateState.bankDebt);
      if (cap > 0) {
        assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'bank_borrow', playerId: pid, amount: cap }, tokens[pid]).ok, true);
      }
    }
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // settle Y3 (triggers recession)
    const y3Live = store.getViewerPayload(gameId, 'p1', tokens.p1);
    const y3HeatLedger = y3Live.publicState.publicLedger.find(
      (e) => e.year === 3 && e.kind === 'heat_updated',
    )!;
    const expectedRawY3 = Number(y3HeatLedger.detail.rawNextHeat);
    assert.ok(expectedRawY3 >= 90 && expectedRawY3 <= 100, `Expected Y3 rawNextHeat in [90,100], got ${expectedRawY3}`);
    assert.equal(y3Live.annualHistory[2]!.rawHeatBeforeReset, expectedRawY3);
    assert.equal(y3Live.annualHistory[2]!.closingHeat, 15);
    assert.equal(y3Live.annualHistory[2]!.recessionTriggered, true);
    assert.equal(y3Live.lastSettlementSummary?.rawHeatBeforeReset, expectedRawY3);
    assert.equal(y3Live.lastSettlementSummary?.closingHeat, 15);

    // Year 4: recession recovery branch (no new borrowing allowed) -> verify rawHeatBeforeReset matches ledger
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // advance to Y4
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true); // settle Y4 (recession recovery)
    const y4Live = store.getViewerPayload(gameId, 'p1', tokens.p1);
    const y4HeatLedger = y4Live.publicState.publicLedger.find(
      (e) => e.year === 4 && e.kind === 'heat_updated',
    )!;
    const expectedRawY4 = Number(y4HeatLedger.detail.rawNextHeat);
    assert.equal(y4Live.annualHistory[3]!.rawHeatBeforeReset, expectedRawY4);
    assert.equal(y4Live.lastSettlementSummary?.rawHeatBeforeReset, expectedRawY4);

    // Reconnect check
    const rejoined = store.rejoinSeat(created.roomCode!, tokens.p1!);
    assert.equal(rejoined.view.annualHistory[2]!.rawHeatBeforeReset, expectedRawY3);
    assert.equal(rejoined.view.annualHistory[3]!.rawHeatBeforeReset, expectedRawY4);

    // Replay import check across every settled year
    const exported = store.exportAndVerifyReplay(gameId, { allowInProgress: true });
    const imported = store.importReplay(exported.bundleJson);
    const impView = store.getViewerPayload(imported.gameId, 'p1');
    for (const h of y4Live.annualHistory) {
      const impH = impView.annualHistory.find((x) => x.year === h.year)!;
      assert.equal(impH.rawHeatBeforeReset, h.rawHeatBeforeReset);
      assert.equal(impH.closingHeat, h.closingHeat);
      assert.equal(impH.recessionTriggered, h.recessionTriggered);
    }

    // Verify clamped cap (rawNextHeat === 100) via deterministic direct engine replay import
    let eng: GameState = createGame({
      seed: 'wave09-r3-heat-cap',
      players: [
        { id: 'p1', name: 'A' },
        { id: 'p2', name: 'B' },
        { id: 'p3', name: 'C' },
        { id: 'p4', name: 'D' },
      ],
      config: {
        ...DEFAULT_CONFIG,
        modules: { politicsEnabled: false, insuranceEnabled: false, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      },
    });
    const run = (cmd: GameCommand) => {
      const r = applyCommand(eng, cmd);
      assert.equal(r.ok, true, r.ok ? '' : r.error.message);
      eng = r.state;
    };
    for (const tileIndex of [1, 2, 3, 5]) {
      const active = eng.draftOrder[eng.draftCursor]!;
      run({ type: 'year0_draft_land', playerId: active, tileIndex });
    }
    // Year 1..3 heavy borrowing & building to push rawNextHeat to exact 100 cap
    for (let y = 1; y <= 3; y++) {
      for (const pid of ['p1', 'p2', 'p3', 'p4']) {
        const tl = eng.tiles.find((t) => t.actingCEO === pid)!;
        if (y === 1) {
          run({ type: 'submit_construction', playerId: pid, tileIndex: tl.index, action: 'build', buildingType: 'C' });
        } else {
          run({ type: 'submit_construction', playerId: pid, tileIndex: tl.index, action: 'upgrade' });
        }
        if (eng.macroState !== 'recession') {
          const maxB = y === 1 ? 300 : y === 2 ? 400 : 600;
          const tryB = applyCommand(eng, { type: 'bank_borrow', playerId: pid, amount: maxB });
          if (tryB.ok) eng = tryB.state;
        }
      }
      run({ type: 'settle_year' });
      if (y < 3) run({ type: 'advance_next_year' });
    }
    const capBundle = serializeReplayBundle(createReplayBundle(eng), 2);
    const capImp = store.importReplay(capBundle);
    const capView = store.getViewerPayload(capImp.gameId, 'p1');
    const y3CapLedger = eng.ledger.find((e) => e.year === 3 && e.kind === 'heat_updated')!;
    assert.equal(capView.annualHistory[2]!.rawHeatBeforeReset, Number(y3CapLedger.detail.rawNextHeat));
    assert.ok(capView.annualHistory[2]!.rawHeatBeforeReset <= 100);
  });

  it('W9-R2e: preserves per-viewer settled build/auction counts across advance, reconnect & replay, and renders accurate Assets covert orders & non-double-counted holds with privacy', async () => {
    // Part 1: Persisted settlement recap covering won, lost, completed, and cancelled orders
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const created = store.createSession({
      seed: 'wave09-r3-recap',
      mode: 'multiplayer',
      schemaVersion: '1.3.0',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'human' },
        { id: 'p4', name: 'Devon', kind: 'human' },
      ],
      modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    const gameId = created.gameId;
    const tok: Record<string, string> = { p1: created.seatToken! };
    for (const name of ['Bob', 'Clara', 'Devon']) {
      const j = store.joinRoom(created.roomCode!, { playerName: name });
      tok[j.seatId] = j.seatToken;
    }
    for (const tileIndex of [1, 2, 3, 5]) {
      const cur = store.getViewerPayload(gameId, 'p1', tok.p1);
      const pid = cur.publicState.draftOrder[cur.publicState.draftCursor]!;
      assert.equal(store.submitPlayerCommand(gameId, pid, { type: 'year0_draft_land', playerId: pid, tileIndex }, tok[pid]).ok, true);
    }
    const p1Tile = store.getViewerPayload(gameId, 'p1', tok.p1).publicState.tiles.find((t) => t.actingCEO === 'p1')!.index;
    const p2Tile = store.getViewerPayload(gameId, 'p2', tok.p2).publicState.tiles.find((t) => t.actingCEO === 'p2')!.index;

    // p1 builds R1 (will complete) and wins auction on #27 ($525)
    assert.equal(store.submitPlayerCommand(gameId, 'p1', { type: 'submit_construction', playerId: 'p1', tileIndex: p1Tile, action: 'build', buildingType: 'R' }, tok.p1).ok, true);
    assert.equal(store.submitPlayerCommand(gameId, 'p1', { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 27, primaryBid: 525 }, tok.p1).ok, true);
    // p2 bids lower on #27 ($500 -> will lose), queues build on p2Tile, then sells majority of p2Tile to p3 -> build cancelled by CEO change!
    assert.equal(store.submitPlayerCommand(gameId, 'p2', { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 27, primaryBid: 500 }, tok.p2).ok, true);
    assert.equal(store.submitPlayerCommand(gameId, 'p2', { type: 'submit_construction', playerId: 'p2', tileIndex: p2Tile, action: 'build', buildingType: 'R' }, tok.p2).ok, true);
    const propTrade = store.submitPlayerCommand(
      gameId,
      'p2',
      {
        type: 'propose_direct_trade',
        proposerId: 'p2',
        counterpartyId: 'p3',
        sellerId: 'p2',
        buyerId: 'p3',
        tileIndex: p2Tile,
        shareAmount: 6000,
        cashPrice: 100,
      },
      tok.p2,
    );
    assert.equal(propTrade.ok, true);
    const offerId = store.getViewerPayload(gameId, 'p3', tok.p3).privateState.ownDirectTradeOffers[0]!.id;
    assert.equal(store.submitPlayerCommand(gameId, 'p3', { type: 'accept_direct_trade', playerId: 'p3', offerId }, tok.p3).ok, true);

    // Settle Year 1
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true);
    const p1Settled = store.getViewerPayload(gameId, 'p1', tok.p1).lastSettlementSummary!;
    const p2Settled = store.getViewerPayload(gameId, 'p2', tok.p2).lastSettlementSummary!;
    assert.equal(p1Settled.completedBuildsCount, 1);
    assert.equal(p1Settled.wonAuctionsCount, 1);
    assert.equal(p2Settled.lostAuctionsCount, 1);
    assert.equal(p2Settled.cancelledBuildsCount, 1);

    // Advance to Year 2 -> counts MUST remain identical!
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true);
    const p1Year2 = store.getViewerPayload(gameId, 'p1', tok.p1).lastSettlementSummary!;
    const p2Year2 = store.getViewerPayload(gameId, 'p2', tok.p2).lastSettlementSummary!;
    assert.deepEqual(p1Year2, p1Settled);
    assert.deepEqual(p2Year2, p2Settled);

    // Reconnect preserves exact settled summary counts
    const p1Rejoin = store.rejoinSeat(created.roomCode!, tok.p1!).view.lastSettlementSummary!;
    assert.deepEqual(p1Rejoin, p1Settled);

    // Replay import preserves exact settled summary counts
    const exported = store.exportAndVerifyReplay(gameId, { allowInProgress: true });
    const imp = store.importReplay(exported.bundleJson);
    assert.deepEqual(store.getViewerPayload(imp.gameId, 'p1').lastSettlementSummary, p1Settled);
    assert.deepEqual(store.getViewerPayload(imp.gameId, 'p2').lastSettlementSummary, p2Settled);

    // Part 2: Assets Pending Orders for tile covert (Security #01 $150), non-tile covert, non-double-counted holds, and cross-seat privacy
    await withIntegratedClient(async (c) => {
      const { gameId: g2 } = c.store.createSession({
        seed: 'wave08-playtest-01',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
          id: `p${idx + 1}`,
          name,
          kind: 'human' as const,
        })),
        modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      for (const tileIndex of [1, 2, 3, 5]) {
        const cur = c.store.getViewerPayload(g2, 'p1');
        const pid = cur.publicState.draftOrder[cur.publicState.draftCursor]!;
        assert.equal(c.store.submitPlayerCommand(g2, pid, { type: 'year0_draft_land', playerId: pid, tileIndex }).ok, true);
      }
      const p1Plot = c.store.getViewerPayload(g2, 'p1').publicState.tiles.find((t) => t.actingCEO === 'p1')!.index;
      const p2Plot = c.store.getViewerPayload(g2, 'p2').publicState.tiles.find((t) => t.actingCEO === 'p2')!.index;
      // Year 1: p1 builds R1 & wins #27; p2 builds R1 on p2Plot (eligible Strike target in Year 2) -> settle -> Year 2
      assert.equal(c.store.submitPlayerCommand(g2, 'p1', { type: 'submit_construction', playerId: 'p1', tileIndex: p1Plot, action: 'build', buildingType: 'R' }).ok, true);
      assert.equal(c.store.submitPlayerCommand(g2, 'p2', { type: 'submit_construction', playerId: 'p2', tileIndex: p2Plot, action: 'build', buildingType: 'R' }).ok, true);
      assert.equal(c.store.submitPlayerCommand(g2, 'p1', { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 27, primaryBid: 525 }).ok, true);
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true);
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true);

      // Year 2: p1 submits Security ($150) on p1Plot AND Strike ($200) on p2Plot (owned by p2)
      assert.equal(c.store.submitPlayerCommand(g2, 'p1', { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'security', tileIndex: p1Plot } }).ok, true);
      assert.equal(c.store.submitPlayerCommand(g2, 'p1', { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'strike', tileIndex: p2Plot } }).ok, true);

      const strikeOrder = c.store.getViewerPayload(g2, 'p1').privateState.ownCovertOrders.find((o) => o.action.kind === 'strike')!;
      assert.ok(strikeOrder.feePaid > 0);
      await c.loadHotseatGame(g2, 'p1');
      const ui = c.getUI() as { openAssetsModal: (tab: string) => void };
      ui.openAssetsModal('pending');
      const p1Html = c.el('w9-sheet').innerHTML;

      // Must show real names, real fees ($150 for security, real Book-based fee for strike), plot links, ZERO "$0", and NO duplicate raw hold rows
      assert.match(p1Html, /Security/i);
      assert.match(p1Html, /Strike/i);
      assert.match(p1Html, /\$150/);
      assert.match(p1Html, new RegExp(`\\$${strikeOrder.feePaid}`));
      assert.match(p1Html, new RegExp(`data-tile="${p1Plot}"`));
      assert.match(p1Html, new RegExp(`data-tile="${p2Plot}"`));
      assert.doesNotMatch(p1Html, /\$0\b/);
      assert.doesNotMatch(p1Html, /Held escrow \(Covert/i);
      // Summary note reconciles total held cash ($150 escrow backing Security) without double-counting
      assert.match(p1Html, /Total held cash: \$150/);

      // Privacy isolation: rival p2's Assets Pending Orders must NOT see p1's Security or Strike
      await c.loadHotseatGame(g2, 'p2');
      ui.openAssetsModal('pending');
      const p2Html = c.el('w9-sheet').innerHTML;
      assert.doesNotMatch(p2Html, /Security|Strike|\$150/i);

      // Non-tile covert order check: advance to Year 4 election, elect p2 as Mayor, then p1 files Audit Mayor ($250)
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // settle Y2
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // Y3
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // settle Y3
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // Y4 election
      for (const pid of ['p1', 'p2', 'p3', 'p4']) {
        assert.equal(c.store.submitPlayerCommand(g2, pid, { type: 'submit_election_bid', playerId: pid, candidateId: 'p2', campaignSpend: 0 }).ok, true);
      }
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // resolve election -> decrees
      assert.equal(c.store.advanceStage(g2, { force: true }).ok, true); // open Phase 2
      assert.equal(c.store.submitPlayerCommand(g2, 'p1', { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'audit' } }).ok, true);
      await c.loadHotseatGame(g2, 'p1');
      ui.openAssetsModal('pending');
      const auditHtml = c.el('w9-sheet').innerHTML;
      assert.match(auditHtml, /Audit/i);
      assert.match(auditHtml, /\$250/);
      assert.doesNotMatch(auditHtml, /\$0\b/);
      // Rival Mayor p2 must NOT see p1's pending covert Audit
      await c.loadHotseatGame(g2, 'p2');
      ui.openAssetsModal('pending');
      assert.doesNotMatch(c.el('w9-sheet').innerHTML, /Audit|\$250/i);
    }, 'en');
  });

  it('W9-R2f & Startup 404: localizes VI/EN drawer, error codes, live locale toggle without wiping drafts, and returns non-404 for /favicon.ico', async () => {
    await withIntegratedClient(async (c) => {
      // Verify startup static routes & /favicon.ico never return 404
      for (const path of ['/', '/styles.css', '/i18n.js', '/avatars.js', '/scene3d.js', '/ui-shell.js', '/app.js', '/vendor/three-r180.js']) {
        const res = await fetch(c.baseUrl + path);
        assert.equal(res.status, 200, `Expected 200 for ${path}, got ${res.status}`);
      }
      const fav = await fetch(c.baseUrl + '/favicon.ico');
      assert.equal(fav.status, 204, `Expected 204 for /favicon.ico, got ${fav.status}`);

      // Launch Quick Practice session in VI locale
      const { gameId } = c.store.createSession({
        seed: 'wave08-playtest-01',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
          id: `p${idx + 1}`,
          name,
          ...(idx === 0
            ? { kind: 'human' as const }
            : { kind: 'bot' as const, botStrategy: 'adaptive' as const }),
        })),
        modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      c.store.stepBots(gameId);
      assert.equal(c.store.submitPlayerCommand(gameId, 'p1', { type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 }).ok, true);
      c.store.stepBots(gameId);
      await c.loadHotseatGame(gameId, 'p1');

      // Select unowned tile #27 and verify VI drawer labels (phase, Heat, balances, selected tile, contracts)
      const ui = c.getUI() as { openTileInspector: (i: number) => void };
      ui.openTileInspector(27);
      await c.clickInspector('open-actions-tile');

      assert.match(c.el('hud-year-phase').textContent, /Năm 1 · Pha 2 · Đàm phán/);
      assert.equal(c.el('lbl-drawer-heat').textContent, 'Sức nóng');
      const stripHtml = c.el('viewer-private-strip').innerHTML;
      assert.match(stripHtml, /Tiền mặt/);
      assert.match(stripHtml, /Đang giữ/);
      assert.match(stripHtml, /Khả dụng/);
      assert.match(stripHtml, /Tài sản ròng/);
      assert.match(stripHtml, /Tự góp vốn/);
      assert.doesNotMatch(stripHtml, />Cash<|>Locked<|>Free<|>NetWorth<|>AutoFund</);

      const tileCardHtml = c.el('selected-tile-card').innerHTML;
      assert.match(tileCardHtml, /Chưa có cổ đông/);
      assert.match(tileCardHtml, /Đất trống/);
      assert.doesNotMatch(tileCardHtml, /No shareholders yet|Vacant|Unowned/);

      const tradeHtml = c.el('direct-trade-panel').innerHTML;
      assert.match(tradeHtml, /Chưa có đề nghị giao dịch cổ phần nào năm nay/);
      assert.doesNotMatch(tradeHtml, /No direct share trade offers/);

      // Edit partial draft ($535) and toggle live locale VI -> EN -> VI without losing partial draft or player names
      c.editDrawer('input-primary-bid', '535');
      const i18n = c.getI18n() as {
        setLocale: (loc: string, persist?: boolean) => void;
        translateApiError: (err: { code?: string; message?: string }) => string;
      };
      i18n.setLocale('en', false);
      (c.getAppState() as { selectedTileIndex: number }).selectedTileIndex = 27;
      (c.getUI() as { applyLobbyLocalization: () => void }).applyLobbyLocalization();
      await c.loadHotseatGame(gameId, 'p1');
      assert.equal(c.el('input-primary-bid').value, '535');
      assert.match(c.el('viewer-private-strip').innerHTML, /NetWorth/);

      i18n.setLocale('vi', false);
      await c.loadHotseatGame(gameId, 'p1');
      assert.equal(c.el('input-primary-bid').value, '535');
      assert.match(c.el('viewer-private-strip').innerHTML, /Tài sản ròng/);

      // Invalid bid in VI shows localized error without English fallback
      c.editDrawer('input-primary-bid', '625.9');
      await c.clickDrawer('submit-sealed-bid');
      assert.equal(c.sentCommands().length, 0);
      assert.doesNotMatch(c.toasts().join(' '), /primary bid|positive whole integer/i);

      // Verify real engine error codes translate cleanly in VI without leaking English engine text
      const realDupPrimary = c.store.submitPlayerCommand(gameId, 'p1', {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 27,
        primaryBid: 525,
        backupTile: 26,
        backupBid: 615,
      });
      assert.equal(realDupPrimary.ok, true);
      const dupPrimaryErr = c.store.submitPlayerCommand(gameId, 'p1', {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 27,
        primaryBid: 530,
      });
      assert.equal(dupPrimaryErr.ok, false);
      assert.equal(dupPrimaryErr.error.code, 'DUPLICATE_PRIMARY_TILE');
      const viDupPrimary = i18n.translateApiError(dupPrimaryErr.error);
      assert.doesNotMatch(viDupPrimary, /already placed|Player "p1"/i);
      assert.match(viDupPrimary, /phiếu đấu|ô chính/i);

      const dupBackupErr = c.store.submitPlayerCommand(gameId, 'p1', {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 25,
        primaryBid: 500,
        backupTile: 26,
        backupBid: 620,
      });
      assert.equal(dupBackupErr.ok, false);
      assert.equal(dupBackupErr.error.code, 'DUPLICATE_BACKUP_TILE');
      const viDupBackup = i18n.translateApiError(dupBackupErr.error);
      assert.doesNotMatch(viDupBackup, /already used|backup tile|Player "p1"/i);
      assert.match(viDupBackup, /dự phòng/i);

      // Unknown engine error code returns clean localized Vietnamese fallback (never raw English sentence)
      const viUnknown = i18n.translateApiError({
        code: 'UNMAPPED_ENGINE_TEST_CODE',
        message: 'Raw internal English error sentence',
      });
      assert.doesNotMatch(viUnknown, /Raw internal English/i);
      assert.match(viUnknown, /từ chối|thử lại/i);
    }, 'vi');
  });
});
