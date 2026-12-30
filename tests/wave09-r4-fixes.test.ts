import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { type GameCommand } from '../engine/index.ts';
import { startWebServer, type WebServerHandle } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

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
  focused: boolean;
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
    focused: false,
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
    focus() {
      node.focused = true;
    },
    click() {
      for (const fn of node.events.click || []) fn({ target: node, currentTarget: node });
    },
  };
  return node;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Integrated browser VM harness loading the real `i18n.js`, `avatars.js`, `ui-shell.js`,
 * and `app.js` together against an in-process HTTP server so Actions drawer forecasts,
 * localization, and shared Inspector <-> Drawer locks are tested end-to-end.
 */
async function withIntegratedClient(
  fn: (ctx: {
    baseUrl: string;
    server: WebServerHandle;
    store: WebSessionStore;
    el: (id: string) => MiniNode;
    editDrawer: (id: string, value: string, badInput?: boolean) => void;
    editInspector: (id: string, value: string, badInput?: boolean) => void;
    clickInspector: (act: string, extraDataset?: Record<string, string>) => Promise<void>;
    clickDrawer: (action: string, extraDataset?: Record<string, string>) => Promise<void>;
    panelText: () => string;
    getUI: () => Record<string, unknown>;
    getI18n: () => Record<string, unknown>;
    getAppState: () => Record<string, unknown>;
    applyView: (view: unknown) => boolean;
    toasts: () => string[];
    clearToasts: () => void;
    sentCommands: () => Array<{ command: GameCommand; viewerId: string }>;
    sentPreviews: () => Array<{ command: GameCommand | GameCommand[]; viewerId: string }>;
    setCommandHook: (
      hook:
        | null
        | ((
            path: string,
            body: { command: GameCommand; viewerId: string },
            realFetch: () => Promise<{ status: number; data: unknown }>,
          ) => Promise<{ status: number; data: unknown }>),
    ) => void;
    setPreviewHook: (
      hook:
        | null
        | ((
            path: string,
            body: { command: GameCommand | GameCommand[]; viewerId: string },
            realFetch: () => Promise<{ status: number; data: unknown }>,
          ) => Promise<{ status: number; data: unknown }>),
    ) => void;
    loadHotseatGame: (gameId: string, viewerId?: string) => Promise<void>;
  }) => Promise<void>,
  initialLocale = 'vi',
) {
  const server = await startWebServer({ port: 0, host: '127.0.0.1' });
  const baseUrl = server.url;
  const nodes = new Map<string, MiniNode>();
  const toastLog: string[] = [];
  const sentCmds: Array<{ command: GameCommand; viewerId: string }> = [];
  const sentPrevs: Array<{ command: GameCommand | GameCommand[]; viewerId: string }> = [];
  let commandHook:
    | null
    | ((
        path: string,
        body: { command: GameCommand; viewerId: string },
        realFetch: () => Promise<{ status: number; data: unknown }>,
      ) => Promise<{ status: number; data: unknown }>) = null;
  let previewHook:
    | null
    | ((
        path: string,
        body: { command: GameCommand | GameCommand[]; viewerId: string },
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
      if (
        id === 'tile-actions-card' ||
        id === 'w9-sheet' ||
        id === 'direct-trade-panel' ||
        id === 'conditional-contract-panel' ||
        id === 'p2p-loan-panel' ||
        id === 'advanced-contracts-panel'
      ) {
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
      if (path.endsWith('/preview') && opts?.body) {
        const parsed = JSON.parse(opts.body) as { command: GameCommand | GameCommand[]; viewerId: string };
        sentPrevs.push(parsed);
        if (previewHook) {
          const out = await previewHook(path, parsed, realFetch);
          return { status: out.status, json: async () => out.data };
        }
      }
      const out = await realFetch();
      return { status: out.status, json: async () => out.data };
    },
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);

  for (const name of ['i18n', 'avatars', 'ui-shell', 'app']) {
    const src = readFileSync(new URL(`../web/${name}.js`, import.meta.url), 'utf8');
    vm.runInContext(src, context, { filename: `${name}.js` });
  }

  const fns = vm.runInContext(
    `({
      openSeat: openSeatWithPrivacyCheck,
      deskAct: handleDeskAction,
      applyViewPayload,
      state: appState,
      ui: globalThis.MetropolisUI,
      i18n: globalThis.MetropolisI18n,
    })`,
    context,
  ) as {
    openSeat: (opts: Record<string, unknown>) => Promise<void>;
    deskAct: (btn: { dataset: Record<string, string> }) => Promise<void>;
    applyViewPayload: (v: unknown) => boolean;
    state: Record<string, unknown>;
    ui: Record<string, unknown>;
    i18n: Record<string, unknown>;
  };

  function editDrawer(id: string, value: string, badInput = false) {
    const target = getEl(id);
    target.value = String(value);
    target.validity.badInput = badInput;
    const desk = getEl('.desk-column');
    for (const h of desk.events.input || []) h({ target });
    for (const h of desk.events.change || []) h({ target });
  }

  function editInspector(id: string, value: string, badInput = false) {
    const target = getEl(id);
    target.value = String(value);
    target.validity.badInput = badInput;
    const sheet = getEl('w9-sheet');
    for (const h of sheet.events.input || []) h({ target });
  }

  async function clickInspector(act: string, extraDataset: Record<string, string> = {}) {
    const btn = makeMiniNode(`btn-${act}`);
    btn.dataset = { w9Act: act, ...extraDataset };
    const fakeEvent = {
      target: { closest: (sel: string) => (sel === '[data-w9-act]' ? btn : null) },
    };
    const sheet = getEl('w9-sheet');
    for (const h of sheet.events.click || []) {
      await h(fakeEvent);
    }
  }

  async function clickDrawer(action: string, extraDataset: Record<string, string> = {}) {
    await fns.deskAct({ dataset: { action, ...extraDataset } });
  }

  function panelText(): string {
    if (getEl('preview-panel').classList.contains('hidden')) return '';
    return `${getEl('preview-subtitle').textContent} ${stripHtml(getEl('preview-body').innerHTML)}`.trim();
  }

  async function loadHotseatGame(gameId: string, viewerId = 'p1') {
    await fns.openSeat({
      gameId,
      viewerId,
      viewerName: viewerId,
      hotseatPrivacy: false,
      phase: 'phase2_negotiation',
      seatKind: 'human',
    });
  }

  try {
    await fn({
      baseUrl,
      server,
      store: server.store,
      el: getEl,
      editDrawer,
      editInspector,
      clickInspector,
      clickDrawer,
      panelText,
      getUI: () => fns.ui,
      getI18n: () => fns.i18n,
      getAppState: () => fns.state,
      applyView: (v) => fns.applyViewPayload(v),
      toasts: () => [...toastLog],
      clearToasts: () => {
        toastLog.length = 0;
      },
      sentCommands: () => [...sentCmds],
      sentPreviews: () => [...sentPrevs],
      setCommandHook: (h) => {
        commandHook = h;
      },
      setPreviewHook: (h) => {
        previewHook = h;
      },
      loadHotseatGame,
    });
  } finally {
    await server.close();
  }
}

function createPhase2PracticeGame(store: WebSessionStore, extraHumans = false) {
  const seats = extraHumans
    ? [
        { id: 'p1', name: 'Alice', kind: 'human' as const },
        { id: 'p2', name: 'Bob', kind: 'human' as const },
        { id: 'p3', name: 'Clara', kind: 'bot' as const, botStrategy: 'adaptive' as const },
        { id: 'p4', name: 'Devon', kind: 'bot' as const, botStrategy: 'adaptive' as const },
      ]
    : [
        { id: 'p1', name: 'Alice', kind: 'human' as const },
        { id: 'p2', name: 'Bob', kind: 'bot' as const, botStrategy: 'adaptive' as const },
        { id: 'p3', name: 'Clara', kind: 'bot' as const, botStrategy: 'adaptive' as const },
        { id: 'p4', name: 'Devon', kind: 'bot' as const, botStrategy: 'adaptive' as const },
      ];
  const { gameId } = store.createSession({
    seed: 'wave08-playtest-01',
    mode: 'hotseat',
    hotseatPrivacy: false,
    schemaVersion: '1.3.0',
    seats,
    modules: {
      politicsEnabled: true,
      insuranceEnabled: true,
      rolesEnabled: false,
      objectivesEnabled: false,
      eventsEnabled: false,
    },
  });

  // Draft Q1/Q2 plots cleanly into Year 1 Phase 2 Negotiation.
  for (let guard = 0; guard < 16; guard++) {
    store.stepBots(gameId);
    const v = store.getViewerPayload(gameId, 'p1');
    if (v.clock.stage === 'phase2_negotiation') break;
    if (v.publicState.phase === 'year0_land_draft') {
      const activePid = v.publicState.draftOrder[v.publicState.draftCursor]!;
      const pickTile =
        activePid === 'p1'
          ? 1
          : v.publicState.tiles.find(
              (t) =>
                t.kind === 'buildable' &&
                (t.district === 'Q1' || t.district === 'Q2') &&
                t.totalShares === 0 &&
                t.index !== 1,
            )!.index;
      assert.ok(store.submitPlayerCommand(gameId, activePid, { type: 'year0_draft_land', playerId: activePid, tileIndex: pickTile }).ok);
    }
  }
  const finalV = store.getViewerPayload(gameId, 'p1');
  assert.equal(finalV.clock.stage, 'phase2_negotiation');
  return gameId;
}

describe('Wave 09 Revision 4 — W9-R3a Drawer Preview Freshness & In-Flight Invalidation', () => {
  it('retires sealed-bid forecasts when primary bid, backup tile, or backup bid changes and spends 0 AP', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
      };
      ui.openTileInspector(27);
      ui.openActionsDrawer('tile');

      c.editDrawer('input-primary-bid', '525');
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /\$1[.,]675\b/);

      // Editing primary bid retires the old $1,675 projection immediately.
      c.editDrawer('input-primary-bid', '950');
      assert.equal(c.panelText(), '');

      // Explicit refresh shows $1,250 for $950 bid.
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /\$1[.,]250\b/);

      // Adding a backup tile & bid retires the primary-only forecast.
      c.editDrawer('input-backup-tile', '26');
      assert.equal(c.panelText(), '');
      c.editDrawer('input-backup-bid', '1000');
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /Dự phòng #26 \(\$1[.,]000\)/);
      assert.match(c.panelText(), /\$1[.,]250\b/);

      // Editing backup bid retires the forecast again.
      c.editDrawer('input-backup-bid', '1100');
      assert.equal(c.panelText(), '');

      assert.equal(c.store.getViewerPayload(gameId, 'p1').privateState.apRemaining, 3);
      assert.equal(c.sentCommands().length, 0);
    }, 'vi');
  });

  it('discards delayed build preview successes and errors when the user switches from R to C before reply arrives', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      (c.getUI().openActionsDrawer as (tab?: string, tile?: number) => void)('tile', 1);

      // 1) Delayed success for R1 discarded after switching to C1.
      const gateSuccess = Promise.withResolvers<void>();
      c.setPreviewHook(async (_p, _b, realFetch) => {
        const res = await realFetch();
        await gateSuccess.promise;
        return res;
      });
      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      const task1 = c.clickDrawer('preview-build');
      await flush();
      c.editDrawer('input-build-type', 'C');
      gateSuccess.resolve();
      await task1;
      assert.equal(c.panelText(), '');

      // 2) Delayed error for C1 discarded after switching to I1 (no stale error toast).
      c.clearToasts();
      const gateError = Promise.withResolvers<void>();
      c.setPreviewHook(async () => {
        await gateError.promise;
        return { status: 400, data: { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH' } } };
      });
      const task2 = c.clickDrawer('preview-build');
      await flush();
      c.editDrawer('input-build-type', 'I');
      gateError.resolve();
      await task2;
      assert.equal(c.panelText(), '');
      assert.deepEqual(c.toasts(), []);

      // 3) Explicit fresh preview for I1 ($150 cost -> $2,050 free cash) renders cleanly with live values.
      c.setPreviewHook(null);
      await c.clickDrawer('preview-build');
      assert.match(c.panelText(), /\$2[.,]050\b/);
    }, 'vi');
  });

  it('lets a newer explicit preview win even when an earlier slower reply arrives last', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      (c.getUI().openActionsDrawer as (tab?: string, tile?: number) => void)('tile', 1);

      const gateOld = Promise.withResolvers<void>();
      let first = true;
      c.setPreviewHook(async (_p, _b, realFetch) => {
        const res = await realFetch();
        if (first) {
          first = false;
          await gateOld.promise;
        }
        return res;
      });
      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      const oldTask = c.clickDrawer('preview-build');
      await flush();

      c.editDrawer('input-build-type', 'C');
      await c.clickDrawer('preview-build');
      assert.match(c.panelText(), /\$1[.,]900\b/);

      gateOld.resolve();
      await oldTask;
      assert.match(c.panelText(), /\$1[.,]900\b/);
      assert.doesNotMatch(c.panelText(), /\+\$93\b/);
    }, 'vi');
  });

  it('retires displayed and in-flight previews when switching tiles, switching tabs, or closing the Actions drawer', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
        closeActionsDrawer: () => void;
      };

      // Tile switch retires displayed preview.
      ui.openTileInspector(1);
      ui.openActionsDrawer('tile');
      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      await c.clickDrawer('preview-build');
      assert.match(c.panelText(), /\$2[.,]000\b/);
      ui.openTileInspector(27);
      ui.openActionsDrawer('tile');
      assert.equal(c.panelText(), '');

      // Tab switch retires displayed preview.
      c.editDrawer('input-primary-bid', '525');
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /\$1[.,]675\b/);
      ui.openActionsDrawer('contracts');
      assert.equal(c.panelText(), '');

      // Closing the Actions drawer while a preview is in flight discards the late reply.
      ui.openTileInspector(1);
      ui.openActionsDrawer('tile');
      const gate = Promise.withResolvers<void>();
      c.setPreviewHook(async (_p, _b, realFetch) => {
        const res = await realFetch();
        await gate.promise;
        return res;
      });
      const pending = c.clickDrawer('preview-build');
      await flush();
      ui.closeActionsDrawer();
      gate.resolve();
      await pending;
      assert.equal(c.panelText(), '');
    }, 'en');
  });

  it('retires direct share trade and conditional construction previews when their form terms change', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store, true);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as { openActionsDrawer: (tab?: string, tile?: number) => void };
      ui.openActionsDrawer('contracts');

      // Direct share trade preview -> edit price -> retires immediately.
      c.editDrawer('trade-counterparty', 'p2');
      c.editDrawer('trade-role', 'sell');
      c.editDrawer('trade-tile', '1');
      c.editDrawer('trade-shares', '2000');
      c.editDrawer('trade-price', '250');
      await c.clickDrawer('preview-propose-trade');
      assert.match(c.panelText(), /\$2[.,]450\b/);
      c.editDrawer('trade-price', '350');
      assert.equal(c.panelText(), '');

      // Conditional construction contract preview -> edit funder amount -> retires immediately.
      c.editDrawer('contract-counterparty', 'p2');
      c.editDrawer('contract-role', 'builder');
      c.editDrawer('contract-tile', '1');
      c.editDrawer('contract-building-type', 'R');
      c.editDrawer('contract-funder-amount', '100');
      await c.clickDrawer('preview-propose-contract');
      assert.match(c.panelText(), /\$2[.,]100\b/);
      c.editDrawer('contract-funder-amount', '150');
      assert.equal(c.panelText(), '');
    }, 'en');
  });

  it('retains the current drawer preview across unchanged-revision clock ticks and retires it on revision bump', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      (c.getUI().openActionsDrawer as (tab?: string, tile?: number) => void)('tile', 1);

      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      await c.clickDrawer('preview-build');
      assert.match(c.panelText(), /\$2[.,]000\b/);

      // Same-revision clock progression retains the current forecast.
      const baseView = c.store.getViewerPayload(gameId, 'p1');
      const clockTick = {
        ...structuredClone(baseView),
        clock: {
          ...baseView.clock,
          elapsedSeconds: baseView.clock.elapsedSeconds + 5,
          remainingSeconds: Math.max(1, baseView.clock.remainingSeconds - 5),
        },
      };
      c.applyView(clockTick);
      assert.match(c.panelText(), /\$2[.,]000\b/);

      // An authoritative revision bump (e.g. bank borrow changing cash/debt) retires the forecast.
      assert.ok(c.store.submitPlayerCommand(gameId, 'p1', { type: 'bank_borrow', playerId: 'p1', amount: 100 }).ok);
      c.applyView(c.store.getViewerPayload(gameId, 'p1'));
      assert.equal(c.panelText(), '');
    }, 'vi');
  });
});

describe('Wave 09 Revision 4 — W9-R3b Financial Label Accuracy & Bilingual Localization', () => {
  for (const locale of ['vi', 'en'] as const) {
    it(`distinguishes cash change (-$200) from projected free cash ($2,000) in ${locale.toUpperCase()}`, async () => {
      await withIntegratedClient(async (c) => {
        const gameId = createPhase2PracticeGame(c.store);
        await c.loadHotseatGame(gameId, 'p1');
        (c.getUI().openActionsDrawer as (tab?: string, tile?: number) => void)('tile', 1);
        c.editDrawer('input-build-action', 'build');
        c.editDrawer('input-build-type', 'R');
        await c.clickDrawer('preview-build');
        const txt = c.panelText();
        assert.match(txt, /\$2[.,]000\b/);
        assert.match(txt, /-\$200\b/);
        assert.doesNotMatch(txt, /(?:Tiền khả dụng|Free cash)\s*:?\s*[-−]\$200\b/i);
        if (locale === 'vi') {
          assert.match(txt, /Thay đổi tiền mặt/i);
          assert.match(txt, /Tiền khả dụng dự kiến/i);
          assert.doesNotMatch(txt, /BUILD R on|Ownership Changes|Tile Profit/i);
        } else {
          assert.match(txt, /Cash change/i);
          assert.match(txt, /Projected Free Cash/i);
          assert.match(txt, /Build Residential \(R\) · #01/i);
        }
      }, locale);
    });
  }

  it('localizes P2P invalid maturity (13) and neighboring contract/trade validations in VI and EN before dispatch', async () => {
    for (const locale of ['vi', 'en'] as const) {
      await withIntegratedClient(async (c) => {
        const gameId = createPhase2PracticeGame(c.store, true);
        await c.loadHotseatGame(gameId, 'p1');
        (c.getUI().openActionsDrawer as (tab?: string) => void)('contracts');

        // 1) Invalid P2P maturity year 13.
        c.clearToasts();
        c.editDrawer('p2p-counterparty', 'p2');
        c.editDrawer('p2p-role', 'lender');
        c.editDrawer('p2p-principal', '300');
        c.editDrawer('p2p-rate', '10');
        c.editDrawer('p2p-maturity', '13');
        await c.clickDrawer('propose-p2p');
        assert.equal(c.sentCommands().length, 0);
        const p2pMsg = c.toasts().join(' ');
        if (locale === 'vi') {
          assert.match(p2pMsg, /Năm đáo hạn/i);
          assert.doesNotMatch(p2pMsg, /Maturity year must be|whole integer/i);
        } else {
          assert.match(p2pMsg, /Maturity year must be a whole integer between 1 and 12/i);
        }

        // 2) Direct trade share overflow.
        c.clearToasts();
        c.editDrawer('trade-counterparty', 'p2');
        c.editDrawer('trade-role', 'sell');
        c.editDrawer('trade-tile', '1');
        c.editDrawer('trade-shares', '20000');
        c.editDrawer('trade-price', '500');
        await c.clickDrawer('propose-trade');
        assert.equal(c.sentCommands().length, 0);
        const tradeMsg = c.toasts().join(' ');
        if (locale === 'vi') {
          assert.match(tradeMsg, /vượt quá/i);
          assert.doesNotMatch(tradeMsg, /known free shares/i);
        } else {
          assert.match(tradeMsg, /exceeds/i);
        }

        // 3) Conditional construction contribution above effective cost.
        c.clearToasts();
        c.editDrawer('contract-counterparty', 'p2');
        c.editDrawer('contract-role', 'builder');
        c.editDrawer('contract-tile', '1');
        c.editDrawer('contract-building-type', 'R');
        c.editDrawer('contract-funder-amount', '999');
        await c.clickDrawer('propose-contract');
        assert.equal(c.sentCommands().length, 0);
        const contractMsg = c.toasts().join(' ');
        if (locale === 'vi') {
          assert.match(contractMsg, /vượt quá chi phí/i);
          assert.doesNotMatch(contractMsg, /effective project cost/i);
        } else {
          assert.match(contractMsg, /exceeds effective project cost/i);
        }

        // 4) Political pledge missing required player ID target.
        c.clearToasts();
        c.editDrawer('misc-kind', 'political_pledge');
        c.editDrawer('misc-counterparty', 'p2');
        c.editDrawer('misc-year', '2');
        c.editDrawer('misc-param-a', '50');
        c.editDrawer('misc-param-b', '100');
        c.editDrawer('misc-param-c', 'vote_election_for');
        c.editDrawer('misc-target', '');
        await c.clickDrawer('propose-misc-contract');
        assert.equal(c.sentCommands().length, 0);
        const pledgeMsg = c.toasts().join(' ');
        if (locale === 'vi') {
          assert.match(pledgeMsg, /mã người chơi|cam kết chính trị/i);
        } else {
          assert.match(pledgeMsg, /valid player ID/i);
        }
      }, locale);
    }
  });

  it('localizes Banking credit rule and Ledger private active queue action labels in VI and EN', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      assert.ok(
        c.store.submitPlayerCommand(gameId, 'p1', {
          type: 'submit_construction',
          playerId: 'p1',
          tileIndex: 1,
          action: 'build',
          buildingType: 'C',
        }).ok,
      );
      await c.loadHotseatGame(gameId, 'p1');

      const bankTextVi = stripHtml(c.el('banking-panel').innerHTML);
      assert.doesNotMatch(bankTextVi, /both_ends|\(\$400 threshold\)/i);
      assert.match(bankTextVi, /Hai đầu năm/i);

      const queueTextVi = stripHtml(c.el('private-queue-panel').innerHTML);
      assert.doesNotMatch(queueTextVi, /\bbuild C\b/i);
      assert.match(queueTextVi, /Xây mới.*Thương mại \(C\)/i);

      // Live switch to English via UI locale button translates both without losing state.
      await c.clickInspector('set-locale', { locale: 'en' });
      const bankTextEn = stripHtml(c.el('banking-panel').innerHTML);
      assert.match(bankTextEn, /Both ends/i);
      assert.doesNotMatch(bankTextEn, /both_ends/i);

      const queueTextEn = stripHtml(c.el('private-queue-panel').innerHTML);
      assert.match(queueTextEn, /Build.*Commercial \(C\)/i);
    }, 'vi');
  });

  it('preserves user drafts, player names, and raw identifiers across a live VI <-> EN locale switch', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
      };
      ui.openTileInspector(27);
      ui.openActionsDrawer('tile');
      c.editDrawer('input-primary-bid', '615');
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /\$1[.,]585\b/);
      assert.match(c.panelText(), /Thay đổi tiền mặt/i);

      // Switch live to English via UI locale button: draft value 615 and identifiers stay intact while preview labels translate.
      await c.clickInspector('set-locale', { locale: 'en' });
      assert.equal(c.el('input-primary-bid').value, '615');
      assert.match(c.panelText(), /Cash change/i);
      assert.match(c.panelText(), /\$1[.,]585\b/);
      assert.match(c.el('hud-game-id').textContent, new RegExp(gameId));
    }, 'vi');
  });

  it('uses clean non-redundant Vietnamese construction confirmation text in both Inspector and Drawer', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as { openTileInspector: (idx: number) => void };
      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      c.clearToasts();
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      const toast = c.toasts().join(' ');
      assert.match(toast, /Đã gửi lệnh Xây mới tại ô #01/i);
      assert.doesNotMatch(toast, /Xây dựng.*Xây dựng/i);
    }, 'vi');
  });
});

describe('Wave 09 Revision 4 — W9-R3c Responsive Drawer Forecast Layout & Clean Return', () => {
  it('defines scrollable drawer card, non-zero desk minimum height, and compact 2-column preview KPI grid in CSS', () => {
    const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
    const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
    assert.match(css, /\.actions-drawer-card\s*\{[^}]*overflow-y:\s*auto/s);
    assert.match(css, /\.preview-kpi-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
    assert.match(css, /\.desk-column\s*\{[^}]*min-height:\s*\d+px/s);
    assert.match(css, /@media\s*\(max-width:\s*680px\),\s*\(max-height:\s*700px\)/);
    assert.doesNotMatch(css, /\.panel\s+\.toast-stack\s*\{\s*display:\s*none/s);
    assert.match(html, /class="actions-drawer-card"\s+tabindex="-1"/);
  });

  it('closes the forecast cleanly, preserves the edited draft and tile target, and restores keyboard focus', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
      };
      ui.openTileInspector(27);
      ui.openActionsDrawer('tile');
      c.editDrawer('input-primary-bid', '640');
      await c.clickDrawer('preview-sealed-bid');
      assert.match(c.panelText(), /\$1[.,]560\b/);

      // Clicking #btn-clear-preview hides the panel, restores focus to #input-primary-bid, and retains draft 640 on #27.
      c.el('input-primary-bid').focused = false;
      c.el('btn-clear-preview').click();
      assert.equal(c.panelText(), '');
      assert.equal(c.el('input-primary-bid').value, '640');
      assert.equal(c.el('input-primary-bid').focused, true);
      assert.equal(c.getAppState().selectedTileIndex, 27);
    }, 'vi');
  });
});

describe('Wave 09 Revision 4 — W9-R3d Shared Cross-Surface Construction Submission Lock', () => {
  it('blocks duplicate Actions Drawer submission while 3D Tile Inspector #01 R1 submit is in flight', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
      };

      const gate = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, _b, realFetch) => {
        await gate.promise;
        return realFetch();
      });

      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      const firstSubmit = c.clickInspector('confirm-tile-build', { btype: 'R' });
      await flush();

      // Switch to Actions Drawer on #01 while Inspector submission is still in flight.
      ui.openActionsDrawer('tile');
      assert.match(c.el('tile-actions-card').innerHTML, /data-action="submit-build"[^>]*disabled/);
      await c.clickDrawer('submit-build');
      assert.equal(c.sentCommands().length, 1);

      gate.resolve();
      await firstSubmit;

      const view = c.store.getViewerPayload(gameId, 'p1');
      assert.equal(c.sentCommands().length, 1);
      assert.equal(view.privateState.apRemaining, 2);
      assert.equal(view.privateState.freeCash, 2000);
      assert.equal(view.privateState.lockedCash, 200);
      assert.equal(view.privateState.ownConstructionOrders.length, 1);
    }, 'vi');
  });

  it('blocks duplicate 3D Tile Inspector submission while Actions Drawer #01 R1 submit is in flight', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
        closeActionsDrawer: () => void;
      };

      const gate = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, _b, realFetch) => {
        await gate.promise;
        return realFetch();
      });

      ui.openTileInspector(1);
      ui.openActionsDrawer('tile');
      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      const drawerSubmit = c.clickDrawer('submit-build');
      await flush();

      // Close Drawer and inspect #01 -> Inspector shows submitting state and blocks confirm-tile-build.
      ui.closeActionsDrawer();
      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      assert.match(c.el('w9-sheet').innerHTML, /data-w9-act="confirm-tile-build"[^>]*disabled/);
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      assert.equal(c.sentCommands().length, 1);

      gate.resolve();
      await drawerSubmit;

      const view = c.store.getViewerPayload(gameId, 'p1');
      assert.equal(c.sentCommands().length, 1);
      assert.equal(view.privateState.apRemaining, 2);
      assert.equal(view.privateState.freeCash, 2000);
      assert.equal(view.privateState.lockedCash, 200);
      assert.equal(view.privateState.ownConstructionOrders.length, 1);
    }, 'en');
  });

  it('releases the shared lock on HTTP 400 rejection and transport failure so both surfaces retry cleanly', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as {
        openTileInspector: (idx: number) => void;
        openActionsDrawer: (tab?: string) => void;
      };

      // 1) HTTP 400 rejection unlocks both surfaces immediately.
      c.setCommandHook(async () => ({
        status: 400,
        data: { ok: false, error: { code: 'INSUFFICIENT_FREE_CASH', message: 'Simulated rejection' } },
      }));
      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      assert.equal((c.getAppState().buildSubmitting as boolean), false);
      assert.doesNotMatch(c.el('w9-sheet').innerHTML, /data-w9-act="confirm-tile-build"[^>]*disabled/);

      // 2) Transport exception from Actions Drawer unlocks both surfaces immediately.
      c.setCommandHook(async () => {
        throw new Error('Simulated offline');
      });
      ui.openActionsDrawer('tile');
      c.editDrawer('input-build-action', 'build');
      c.editDrawer('input-build-type', 'R');
      await c.clickDrawer('submit-build');
      assert.equal((c.getAppState().buildSubmitting as boolean), false);
      assert.doesNotMatch(c.el('tile-actions-card').innerHTML, /data-action="submit-build"[^>]*disabled/);

      // 3) Retry succeeds cleanly against the real server.
      c.setCommandHook(null);
      await c.clickDrawer('submit-build');
      const view = c.store.getViewerPayload(gameId, 'p1');
      assert.equal(view.privateState.ownConstructionOrders.length, 1);
      assert.equal(view.privateState.apRemaining, 2);
      assert.equal(view.privateState.lockedCash, 200);
    }, 'vi');
  });

  it('preserves a newer #26 draft edited while #01 construction is still in flight', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as { openTileInspector: (idx: number) => void };

      const gate = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, _b, realFetch) => {
        await gate.promise;
        return realFetch();
      });

      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      const pending = c.clickInspector('confirm-tile-build', { btype: 'R' });
      await flush();

      // Navigate to #26 and type a bid draft while #01 is still awaiting server reply.
      ui.openTileInspector(26);
      c.editInspector('w9-sealed-bid-amt', '775');

      gate.resolve();
      await pending;

      // #26 inspector and its 775 draft must remain intact.
      assert.equal(c.el('w9-sealed-bid-amt').value, '775');
      const drafts = c.getAppState().sealedBidDrafts as Record<number, { primaryBidRaw: string }>;
      assert.equal(drafts[26]?.primaryBidRaw, '775');
      assert.equal(c.store.getViewerPayload(gameId, 'p1').privateState.ownConstructionOrders.length, 1);
    }, 'vi');
  });

  it('prevents an outdated in-flight construction reply from releasing a newer lock after seat switch', async () => {
    await withIntegratedClient(async (c) => {
      const gameId = createPhase2PracticeGame(c.store, true);
      await c.loadHotseatGame(gameId, 'p1');
      const ui = c.getUI() as { openTileInspector: (idx: number) => void };

      const gateP1 = Promise.withResolvers<void>();
      const gateP2 = Promise.withResolvers<void>();
      c.setCommandHook(async (_p, body, realFetch) => {
        if (body.viewerId === 'p1') await gateP1.promise;
        else await gateP2.promise;
        return realFetch();
      });

      // Start p1 build on #01.
      ui.openTileInspector(1);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      const p1Task = c.clickInspector('confirm-tile-build', { btype: 'R' });
      await flush();

      // Switch seat to p2 while p1 is still in flight; p2 must be able to acquire a fresh lock.
      await c.loadHotseatGame(gameId, 'p2');
      const p2Tile = c.store
        .getViewerPayload(gameId, 'p2')
        .publicState.tiles.find((t) => t.actingCEO === 'p2')!.index;
      ui.openTileInspector(p2Tile);
      await c.clickInspector('choose-build-type', { btype: 'R' });
      const p2Task = c.clickInspector('confirm-tile-build', { btype: 'R' });
      await flush();

      assert.equal((c.getAppState().buildSubmitting as boolean), true);

      // Outdated p1 reply resolves first -> MUST NOT unlock p2's active construction lock!
      gateP1.resolve();
      await p1Task;
      assert.equal((c.getAppState().buildSubmitting as boolean), true);
      await c.clickInspector('confirm-tile-build', { btype: 'R' });
      assert.equal(c.sentCommands().filter((x) => x.viewerId === 'p2').length, 1);

      // Resolving p2 releases p2's lock cleanly.
      gateP2.resolve();
      await p2Task;
      assert.equal((c.getAppState().buildSubmitting as boolean), false);
    }, 'en');
  });
});
