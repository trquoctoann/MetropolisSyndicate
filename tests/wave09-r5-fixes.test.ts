import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { startWebServer, type WebServerHandle } from '../node/web-server.ts';

interface OptionNode {
  value: string;
  textContent: string;
  selected: boolean;
}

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
  options: OptionNode[];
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
  click(): Promise<void>;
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
    async click() {
      for (const fn of node.events.click || []) {
        await fn({ target: node, currentTarget: node });
      }
    },
  };
  return node;
}

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeHtmlEntities(s: string): string {
  return s
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function parseSelectOptionsFromIndexHtml(selectId: string): OptionNode[] {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const re = new RegExp(`<select\\s+id="${selectId}"[^>]*>([\\s\\S]*?)<\\/select>`);
  const m = re.exec(html);
  if (!m) return [];
  const opts: OptionNode[] = [];
  for (const om of m[1]!.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)) {
    const attrs = om[1]!;
    const val = /\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? '';
    const selected = /\bselected\b/.test(attrs);
    opts.push({ value: val, textContent: decodeHtmlEntities(om[2]!.trim()), selected });
  }
  return opts;
}

interface IsolatedBrowserClient {
  el: (id: string) => MiniNode;
  setLocale: (loc: 'vi' | 'en') => Promise<void>;
  refreshSessions: () => Promise<void>;
  createGame: () => Promise<boolean>;
  joinRoom: (code: string, name?: string) => Promise<boolean>;
  rejoinRoom: (code: string, token: string) => Promise<boolean>;
  getAppState: () => Record<string, unknown>;
  getI18n: () => Record<string, unknown>;
  getUI: () => Record<string, unknown>;
  toasts: () => string[];
  clearToasts: () => void;
  lastToast: () => string;
}

/**
 * Spawns one isolated browser VM context loading the real `i18n.js`, `avatars.js`,
 * `ui-shell.js`, and `app.js` with its own `localStorage`, `navigator.language`, DOM,
 * and select options parsed directly from `web/index.html`, talking to the real HTTP server.
 */
function createIsolatedClient(baseUrl: string, initialLocale: 'vi' | 'en'): IsolatedBrowserClient {
  const nodes = new Map<string, MiniNode>();
  const toastLog: string[] = [];

  function initSelectFromHtml(node: MiniNode, id: string) {
    const opts = parseSelectOptionsFromIndexHtml(id);
    if (opts.length > 0) {
      node.options = opts;
      const def = opts.find((o) => o.selected) ?? opts[0]!;
      node.value = def.value;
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
        id === 'setup-session-mode' ||
        id === 'setup-ceo-succession' ||
        id === 'setup-credit-mode' ||
        id === 'setup-antitrust-basis'
      ) {
        initSelectFromHtml(n, id);
      }
      if (id === 'setup-seed') n.value = 'wave08-playtest-01';
      if (
        id === 'setup-hotseat-privacy' ||
        id === 'setup-antitrust-hubs' ||
        id === 'setup-insurance-enabled' ||
        id === 'setup-politics-enabled' ||
        id === 'setup-roles-enabled' ||
        id === 'setup-objectives-enabled' ||
        id === 'setup-events-enabled'
      ) {
        n.checked = true;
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

  const storage = new Map<string, string>();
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
    localStorage: {
      getItem(k: string) {
        return storage.get(k) ?? null;
      },
      setItem(k: string, v: string) {
        storage.set(k, String(v));
      },
    },
    navigator: {
      language: initialLocale === 'vi' ? 'vi-VN' : 'en-US',
      languages: [initialLocale === 'vi' ? 'vi-VN' : 'en-US'],
    },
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
      const res = await globalThis.fetch(baseUrl + path, opts);
      const data = await res.json();
      return { status: res.status, json: async () => data };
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
      refreshActiveSessionsList,
      createNewGameFromSetup,
      joinMultiplayerRoom,
      rejoinMultiplayerRoom,
      state: appState,
      ui: globalThis.MetropolisUI,
      i18n: globalThis.MetropolisI18n,
    })`,
    context,
  ) as {
    refreshActiveSessionsList: () => Promise<void>;
    createNewGameFromSetup: () => Promise<boolean>;
    joinMultiplayerRoom: (code: string, name?: string) => Promise<boolean>;
    rejoinMultiplayerRoom: (code: string, token: string) => Promise<boolean>;
    state: Record<string, unknown>;
    ui: Record<string, unknown>;
    i18n: Record<string, unknown>;
  };

  async function setLocale(loc: 'vi' | 'en') {
    const btn = loc === 'vi' ? localeBtns[1]! : localeBtns[0]!;
    await btn.click();
    await fns.refreshActiveSessionsList();
  }

  return {
    el: getEl,
    setLocale,
    refreshSessions: () => fns.refreshActiveSessionsList(),
    createGame: () => fns.createNewGameFromSetup(),
    joinRoom: (code, name = '') => fns.joinMultiplayerRoom(code, name),
    rejoinRoom: (code, token) => fns.rejoinMultiplayerRoom(code, token),
    getAppState: () => fns.state,
    getI18n: () => fns.i18n,
    getUI: () => fns.ui,
    toasts: () => [...toastLog],
    clearToasts: () => {
      toastLog.length = 0;
    },
    lastToast: () => toastLog.at(-1) ?? '',
  };
}

async function withServer(fn: (server: WebServerHandle) => Promise<void>) {
  const server = await startWebServer({ port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  try {
    await fn(server);
  } finally {
    await server.close();
  }
}

describe('Wave 09 Revision 5 — W9-R4a Lobby, Room Entry, Rule Labels & Ledger Localization', () => {
  it('localizes empty VI lobby, missing join/reconnect inputs, rule choices, and bot strategies while preserving exact values across VI -> EN -> VI', async () => {
    await withServer(async (server) => {
      const host = createIsolatedClient(server.url, 'vi');
      await host.refreshSessions();

      // 1. Fresh Vietnamese empty lobby message.
      const emptyText = stripHtml(host.el('active-sessions-list').innerHTML);
      assert.match(emptyText, /Chưa có bàn nào/i);
      assert.doesNotMatch(emptyText, /No active games|Configure seats|launch a table/i);

      // 2. Missing join and reconnect inputs provide actionable Vietnamese guidance.
      host.clearToasts();
      assert.equal(await host.joinRoom('', ''), false);
      const joinEmptyErr = host.lastToast();
      assert.match(joinEmptyErr, /mã phòng|mã bàn/i);
      assert.doesNotMatch(joinEmptyErr, /enter a room code|are required/i);

      host.clearToasts();
      assert.equal(await host.rejoinRoom('', ''), false);
      const rejoinBothErr = host.lastToast();
      assert.match(rejoinBothErr, /mã phòng.*mã ghế|kết nối lại/i);
      assert.doesNotMatch(rejoinBothErr, /both room code|seat token|are required/i);

      host.clearToasts();
      assert.equal(await host.rejoinRoom('7K4P9Q', ''), false);
      const rejoinTokErr = host.lastToast();
      assert.match(rejoinTokErr, /mã ghế/i);
      assert.doesNotMatch(rejoinTokErr, /seat token|required/i);

      // 3. Rule options expose descriptive VI labels and retain exact underlying option values.
      const creditOptsVi = host.el('setup-credit-mode').options;
      const antiOptsVi = host.el('setup-antitrust-basis').options;
      assert.deepEqual(
        creditOptsVi.map((o) => o.value),
        ['both_ends', 'start_only'],
      );
      assert.deepEqual(
        antiOptsVi.map((o) => o.value),
        ['post_fee', 'pre_fee'],
      );
      const allViLabels = [...creditOptsVi, ...antiOptsVi].map((o) => o.textContent).join(' / ');
      assert.doesNotMatch(allViLabels, /both_ends|start_only|post_fee|pre_fee|Section 6 default/i);
      assert.match(creditOptsVi[0]!.textContent, /hai đầu năm/i);
      assert.match(antiOptsVi[0]!.textContent, /sau phí/i);

      // 4. Bot strategies display readable VI labels while keeping exact strategy identifiers.
      const rosterVi = host.el('setup-seat-roster').innerHTML;
      assert.match(rosterVi, /value="civic_politician"[^>]*>Chính trị đô thị<\/option>/);
      assert.match(rosterVi, /value="adaptive"[^>]*>Thích nghi<\/option>/);

      // 5. Non-default rule choices and typed drafts survive VI -> EN -> VI and reach the real engine.
      host.el('setup-credit-mode').value = 'start_only';
      host.el('setup-antitrust-basis').value = 'pre_fee';
      host.el('setup-seed').value = 'custom-r5-seed';
      host.el('join-player-name').value = 'Minh Draft';

      await host.setLocale('en');
      assert.equal(host.el('setup-credit-mode').value, 'start_only');
      assert.equal(host.el('setup-antitrust-basis').value, 'pre_fee');
      assert.equal(host.el('setup-seed').value, 'custom-r5-seed');
      assert.equal(host.el('join-player-name').value, 'Minh Draft');
      assert.match(host.el('setup-credit-mode').options[1]!.textContent, /Opening year debt/i);
      assert.match(host.el('setup-antitrust-basis').options[1]!.textContent, /Pre-fee base operating/i);
      assert.doesNotMatch(
        [...host.el('setup-credit-mode').options, ...host.el('setup-antitrust-basis').options]
          .map((o) => o.textContent)
          .join(' / '),
        /both_ends|start_only|post_fee|pre_fee|Section 6 default/i,
      );
      assert.match(host.el('setup-seat-roster').innerHTML, /value="civic_politician"[^>]*>Civic Politician<\/option>/);

      await host.setLocale('vi');
      assert.equal(host.el('setup-credit-mode').value, 'start_only');
      assert.equal(host.el('setup-antitrust-basis').value, 'pre_fee');
      assert.equal(host.el('setup-seed').value, 'custom-r5-seed');
      assert.equal(host.el('join-player-name').value, 'Minh Draft');

      // Launch with non-default selections -> verify authoritative engine config used exact enum values.
      assert.equal(await host.createGame(), true);
      const createdId = host.getAppState().gameId as string;
      const view = server.store.getViewerPayload(createdId, 'p1');
      assert.equal(view.publicState.config.rules.creditCheckMode, 'start_only');
      assert.equal(view.publicState.config.rules.antitrustRevenueBasis, 'pre_fee');
      assert.equal(host.lastToast(), `Đã mở bàn ${createdId} (4 người chơi).`);
    });
  });

  it('supports two isolated VI/EN clients through hosting, EN->VI refresh, join, full room, invalid retry, and token-scrubbed reconnect', async () => {
    await withServer(async (server) => {
      const host = createIsolatedClient(server.url, 'vi');
      const guest = createIsolatedClient(server.url, 'en');
      const observer = createIsolatedClient(server.url, 'vi');

      // Host creates a 4P multiplayer room in VI (2 humans + 2 bots by default).
      host.el('setup-session-mode').value = 'multiplayer';
      (host.getUI().applyLobbyLocalization as () => void)();
      assert.match(host.el('btn-create-game').textContent, /Tạo phòng nhiều máy \(4 người\)/);

      host.clearToasts();
      assert.equal(await host.createGame(), true);
      const roomCode = host.getAppState().roomCode as string;
      const gameId = host.getAppState().gameId as string;
      const hostToken = host.getAppState().seatToken as string;
      assert.ok(roomCode && gameId && hostToken);

      const hostToast = host.lastToast();
      assert.match(hostToast, new RegExp(`Đã tạo phòng ${roomCode} ở ghế p1`));
      assert.doesNotMatch(hostToast, /Hosted Room|share the room code|players/i);
      assert.ok(!hostToast.includes(hostToken), 'Host toast must never expose seat token');
      assert.match(host.el('hud-room-badge').textContent, new RegExp(`Phòng ${roomCode}`));

      // Guest starts in EN -> sees English active session summary.
      await guest.refreshSessions();
      const guestEnList = stripHtml(guest.el('active-sessions-list').innerHTML);
      assert.match(guestEnList, new RegExp(`Room ${roomCode}`));
      assert.match(guestEnList, /Year 0 · Land Draft · 1\/2 human seats claimed/);
      assert.match(guestEnList, /Join \(1 open\)/);
      assert.doesNotMatch(guestEnList, /year0_land_draft/);

      // Guest types display name, switches EN -> VI, refreshes, preserves typed name & exact roomCode, and joins.
      guest.el('join-player-name').value = 'Lan QA';
      await guest.setLocale('vi');
      const guestViList = stripHtml(guest.el('active-sessions-list').innerHTML);
      assert.match(guestViList, new RegExp(`Phòng ${roomCode}`));
      assert.match(guestViList, /Năm 0 · Chọn đất · Đã nhận 1\/2 ghế người chơi/);
      assert.match(guestViList, /Vào phòng \(1 ghế trống\)/);
      assert.doesNotMatch(guestViList, /humans claimed|Join \(|Room Full|Year 0|year0_land_draft/i);
      assert.equal(guest.el('join-player-name').value, 'Lan QA');
      assert.match(guest.el('active-sessions-list').innerHTML, new RegExp(`data-room-code="${roomCode}"`));

      guest.clearToasts();
      assert.equal(await guest.joinRoom(roomCode, 'Lan QA'), true);
      const guestToken = guest.getAppState().seatToken as string;
      assert.ok(guestToken);
      const guestJoinToast = guest.lastToast();
      assert.match(guestJoinToast, new RegExp(`Đã vào phòng ${roomCode} ở ghế p2`));
      assert.ok(!guestJoinToast.includes(guestToken), 'Join toast must never expose seat token');
      const p2View = server.store.getViewerPayload(gameId, 'p2', guestToken);
      assert.equal(p2View.seats.find((s) => s.id === 'p2')?.name, 'Lan QA');

      // Observer refreshes -> sees full room state localized in VI and EN with disabled join button.
      await observer.refreshSessions();
      const fullViHtml = observer.el('active-sessions-list').innerHTML;
      assert.match(stripHtml(fullViHtml), /Đã nhận 2\/2 ghế người chơi/);
      assert.match(stripHtml(fullViHtml), /Đã đủ người/);
      assert.match(fullViHtml, /btn-join-mp-room[^>]*disabled/);

      // Invalid join attempts on observer (unknown room + full room) produce actionable VI errors.
      observer.clearToasts();
      assert.equal(await observer.joinRoom('ZZZZZZ', 'Extra'), false);
      assert.match(observer.lastToast(), /Không tìm thấy phòng/i);

      observer.clearToasts();
      assert.equal(await observer.joinRoom(roomCode, 'Extra'), false);
      assert.match(observer.lastToast(), /đã đủ.*kết nối lại/i);

      // Failed reconnect with bogus token shows localized error, scrubs token input, and never echoes credential.
      const bogusToken = 'bad-secret-token-999';
      observer.el('join-room-code').value = roomCode;
      observer.el('rejoin-seat-token').value = bogusToken;
      observer.clearToasts();
      assert.equal(await observer.rejoinRoom(roomCode, bogusToken), false);
      const badRejoinToast = observer.lastToast();
      assert.match(badRejoinToast, /Mã ghế không khớp/i);
      assert.ok(!badRejoinToast.includes(bogusToken), 'Error toast must never echo submitted token');
      assert.equal(observer.el('rejoin-seat-token').value, '', 'Reconnect token input must scrub on failure');

      // Retry reconnect with guest's real token succeeds in VI, scrubs token input, and never leaks token.
      observer.el('rejoin-seat-token').value = guestToken;
      observer.clearToasts();
      assert.equal(await observer.rejoinRoom(roomCode, guestToken), true);
      const rejoinOkToast = observer.lastToast();
      assert.match(rejoinOkToast, new RegExp(`Đã kết nối lại phòng ${roomCode} ở ghế p2`));
      assert.ok(!rejoinOkToast.includes(guestToken), 'Reconnect toast must never echo seat token');
      assert.equal(observer.el('rejoin-seat-token').value, '', 'Reconnect token input must scrub on success');

      // Independent languages in active play: switch observer to EN while host stays in VI.
      await observer.setLocale('en');
      assert.match(observer.el('hud-room-badge').textContent, new RegExp(`Room ${roomCode}`));
      assert.match(host.el('hud-room-badge').textContent, new RegExp(`Phòng ${roomCode}`));
    });
  });

  it('localizes hotseat session list entries, privacy badges, and wrong-mode join guidance in VI and EN', async () => {
    await withServer(async (server) => {
      const host = createIsolatedClient(server.url, 'vi');
      const peer = createIsolatedClient(server.url, 'en');

      host.el('setup-session-mode').value = 'hotseat';
      host.el('setup-hotseat-privacy').checked = true;
      assert.equal(await host.createGame(), true);
      const hotseatId = host.getAppState().gameId as string;

      // Peer sees English hotseat summary with privacy badge and Open Seat button.
      await peer.refreshSessions();
      const enText = stripHtml(peer.el('active-sessions-list').innerHTML);
      assert.match(enText, new RegExp(hotseatId));
      assert.match(enText, /Year 0 · Land Draft · 4 players · Privacy shield/);
      assert.match(enText, /Open Seat/);

      // Switch peer to VI -> localized hotseat summary and privacy badge, preserving exact gameId & names.
      await peer.setLocale('vi');
      const viText = stripHtml(peer.el('active-sessions-list').innerHTML);
      assert.match(viText, new RegExp(hotseatId));
      assert.match(viText, /Năm 0 · Chọn đất · 4 người chơi · Màn che riêng tư/);
      assert.match(viText, /Mở ghế/);
      assert.match(viText, /Alice \(p1\)/);

      // Attempting to Join a Hotseat gameId through Multiplayer Join gives actionable VI guidance.
      peer.clearToasts();
      assert.equal(await peer.joinRoom(hotseatId, 'Guest'), false);
      assert.match(peer.lastToast(), /Hotseat.*Bàn đang mở/i);
    });
  });

  it('formats common public ledger detail fields readably in VI and EN without mutating serialized ledger data', async () => {
    await withServer(async (server) => {
      const { gameId } = server.store.createSession({
        seed: 'wave08-playtest-01',
        mode: 'hotseat',
        hotseatPrivacy: false,
        schemaVersion: '1.3.0',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'adaptive' },
          { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
          { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
        ],
        modules: {
          politicsEnabled: true,
          insuranceEnabled: true,
          rolesEnabled: false,
          objectivesEnabled: false,
          eventsEnabled: false,
        },
      });
      // Finish Year 0 land draft so `year_started` (`tieOrder`, `apResetTo`) and `land_draft_purchase` appear in publicLedger.
      for (let i = 0; i < 12; i++) {
        server.store.stepBots(gameId);
        const v = server.store.getViewerPayload(gameId, 'p1');
        if (v.clock.stage === 'phase2_negotiation') break;
        if (v.publicState.phase === 'year0_land_draft') {
          const activePid = v.publicState.draftOrder[v.publicState.draftCursor]!;
          assert.ok(
            server.store.submitPlayerCommand(gameId, activePid, {
              type: 'year0_draft_land',
              playerId: activePid,
              tileIndex: 1,
            }).ok,
          );
        }
      }

      const rawLedgerBefore = JSON.stringify(server.store.getViewerPayload(gameId, 'p1').publicState.publicLedger);
      const client = createIsolatedClient(server.url, 'vi');
      await client.refreshSessions();
      // Load the game into the VI client via openSeat button flow (using store view directly via hotseat open).
      const openBtn = client.el('active-sessions-list');
      assert.match(stripHtml(openBtn.innerHTML), /Năm 1 · Pha 2 · Đàm phán/);

      const viFormat = client.getI18n().formatLedgerDetail as (d: Record<string, unknown>) => string;
      const yearStartedEntry = server.store
        .getViewerPayload(gameId, 'p1')
        .publicState.publicLedger.find((e) => e.kind === 'year_started');
      assert.ok(yearStartedEntry);
      const viSummary = viFormat(yearStartedEntry.detail);
      assert.match(viSummary, /Thứ tự hòa:/);
      assert.match(viSummary, /Đặt lại AP: 3/);
      assert.doesNotMatch(viSummary, /tieOrder=|apResetTo=/);

      const viBuildSummary = viFormat({ action: 'build', buildingType: 'R', totalCost: 200 });
      assert.match(viBuildSummary, /Thao tác: Xây mới/);
      assert.match(viBuildSummary, /Công trình: Nhà ở \(R\)/);
      assert.match(viBuildSummary, /Chi phí: \$200/);

      await client.setLocale('en');
      const enSummary = viFormat(yearStartedEntry.detail);
      assert.match(enSummary, /Tie order:/);
      assert.match(enSummary, /AP reset: 3/);
      assert.doesNotMatch(enSummary, /tieOrder=|apResetTo=/);

      const enBuildSummary = viFormat({ action: 'build', buildingType: 'R', totalCost: 200 });
      assert.match(enBuildSummary, /Action: Build/);
      assert.match(enBuildSummary, /Building: Residential \(R\)/);
      assert.match(enBuildSummary, /Cost: \$200/);

      // Authoritative serialized public ledger must remain completely unchanged.
      const rawLedgerAfter = JSON.stringify(server.store.getViewerPayload(gameId, 'p1').publicState.publicLedger);
      assert.equal(rawLedgerAfter, rawLedgerBefore);
    });
  });
});
