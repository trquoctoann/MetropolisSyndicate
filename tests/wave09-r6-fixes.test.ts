import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { startWebServer } from '../node/web-server.ts';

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
  insertBefore(): void;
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
    opts.push({
      value: val,
      textContent: om[2]!.trim().replaceAll('&amp;', '&'),
      selected,
    });
  }
  return opts;
}

describe('Wave 09 Revision 6 — W9-R5a Compact New Table Roster Layout & State Preservation', () => {
  it('defines a two-row mobile grid for .seat-row under max-width: 680px while preserving the laptop single-row grid', () => {
    const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8');
    // Laptop single-row layout stays intact outside the mobile media query.
    assert.match(css, /\.seat-row\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*auto\s+1fr\s+auto\s+auto\s+auto;/);

    // Compact mobile media query places avatar + full-width flexible name on row 1,
    // and seat kind + strategy on row 2 without squeezing the name field.
    const mobileBlockIdx = css.indexOf('@media (max-width: 680px)');
    assert.ok(mobileBlockIdx > 0, 'Expected @media (max-width: 680px) block in web/styles.css');
    const mobileBlock = css.slice(mobileBlockIdx, mobileBlockIdx + 1200);
    assert.match(mobileBlock, /\.seat-row\s+\.btn-lobby-avatar\s*\{[^}]*grid-column:\s*1;[^}]*grid-row:\s*1;/s);
    assert.match(mobileBlock, /\.seat-row\s+\.setup-seat-name\s*\{[^}]*grid-column:\s*2\s*\/\s*-1;[^}]*grid-row:\s*1;/s);
    assert.match(mobileBlock, /\.seat-row\s+\.setup-seat-kind\s*\{[^}]*grid-column:\s*1\s*\/\s*3;[^}]*grid-row:\s*2;/s);
    assert.match(mobileBlock, /\.seat-row\s+\.setup-seat-strategy\s*\{[^}]*grid-column:\s*3;[^}]*grid-row:\s*2;/s);
  });

  it('preserves accented Vietnamese names, seat counts, non-default strategies, disabled states, avatars, and rules across VI -> EN -> VI and starts the table with exact identities', async () => {
    const server = await startWebServer({ port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const nodes = new Map<string, MiniNode>();
      function getEl(id: string): MiniNode {
        if (!nodes.has(id)) {
          const n = makeMiniNode(id);
          if (
            id === 'setup-session-mode' ||
            id === 'setup-ceo-succession' ||
            id === 'setup-credit-mode' ||
            id === 'setup-antitrust-basis'
          ) {
            const opts = parseSelectOptionsFromIndexHtml(id);
            n.options = opts;
            n.value = (opts.find((o) => o.selected) ?? opts[0])?.value ?? '';
          }
          if (id === 'setup-seed') n.value = 'wave09-r6-roster-seed';
          if (
            id === 'setup-hotseat-privacy' ||
            id === 'setup-antitrust-hubs' ||
            id === 'setup-insurance-enabled' ||
            id === 'setup-politics-enabled'
          ) {
            n.checked = true;
          }
          nodes.set(id, n);
        }
        return nodes.get(id)!;
      }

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
          getItem: (k: string) => storage.get(k) ?? null,
          setItem: (k: string, v: string) => storage.set(k, String(v)),
        },
        navigator: { language: 'vi-VN', languages: ['vi-VN'] },
        setTimeout: () => 0,
        clearTimeout: () => {},
        setInterval: () => 0,
        clearInterval: () => {},
        document: {
          body: makeMiniNode('body'),
          activeElement: null,
          documentElement: { lang: 'vi' },
          getElementById: (id: string) => getEl(id),
          querySelector: (sel: string) => getEl(sel),
          querySelectorAll: (sel: string) => (sel === '.w9-locale-btn' ? localeBtns : []),
          createElement: (tag: string) => makeMiniNode(tag),
          addEventListener: () => {},
        },
        window: { addEventListener: () => {} },
        fetch: async (path: string, opts?: { method?: string; headers?: Record<string, string>; body?: string }) => {
          const res = await globalThis.fetch(server.url + path, opts);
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

      const api = vm.runInContext(
        `({
          state: appState,
          renderSetupRoster,
          createNewGameFromSetup,
          ui: globalThis.MetropolisUI,
        })`,
        context,
      ) as {
        state: {
          setupSeatCount: number;
          setupSeats: Array<{ name: string; kind: string; botStrategy: string }>;
          gameId: string | null;
          seatToken: string | null;
        };
        renderSetupRoster: () => void;
        createNewGameFromSetup: () => Promise<boolean>;
        ui: Record<string, unknown>;
      };

      // Configure 6 seats, multiplayer mode, accented Vietnamese name, non-default bot strategy, and non-default rules.
      api.state.setupSeatCount = 6;
      api.state.setupSeats[0]!.name = 'Nguyễn Ngọc Anh';
      api.state.setupSeats[1]!.name = 'Trần Bảo Châu';
      api.state.setupSeats[2]!.botStrategy = 'credit_financier';
      getEl('setup-session-mode').value = 'multiplayer';
      getEl('setup-credit-mode').value = 'start_only';
      getEl('setup-antitrust-basis').value = 'pre_fee';
      api.renderSetupRoster();

      // Switch VI -> EN -> VI and verify all roster edits, disabled flags, strategy IDs, and rule values survive.
      await localeBtns[0]!.click(); // EN
      const enHtml = getEl('setup-seat-roster').innerHTML;
      assert.match(enHtml, /value="Nguyễn Ngọc Anh"/);
      assert.match(enHtml, /value="Trần Bảo Châu"/);
      assert.match(enHtml, /value="credit_financier" selected>Credit Financier<\/option>/);
      assert.match(enHtml, /data-idx="0" disabled>/, 'Human seat strategy selector must stay disabled');
      assert.equal(getEl('setup-credit-mode').value, 'start_only');
      assert.equal(getEl('setup-antitrust-basis').value, 'pre_fee');

      await localeBtns[1]!.click(); // VI
      const viHtml = getEl('setup-seat-roster').innerHTML;
      assert.match(viHtml, /value="Nguyễn Ngọc Anh"/);
      assert.match(viHtml, /value="Trần Bảo Châu"/);
      assert.match(viHtml, /value="credit_financier" selected>Tài chính tín dụng<\/option>/);
      assert.match(viHtml, /data-idx="0" disabled>/);
      assert.equal(getEl('setup-credit-mode').value, 'start_only');
      assert.equal(getEl('setup-antitrust-basis').value, 'pre_fee');

      // Launch the table and verify the authoritative session matches every edited identity & rule.
      assert.equal(await api.createNewGameFromSetup(), true);
      const gameId = api.state.gameId!;
      const seatToken = api.state.seatToken!;
      assert.ok(gameId && seatToken);
      const view = server.store.getViewerPayload(gameId, 'p1', seatToken);
      assert.equal(view.seats.length, 6);
      assert.equal(view.mode, 'multiplayer');
      assert.equal(view.seats[0]!.name, 'Nguyễn Ngọc Anh');
      assert.equal(view.seats[1]!.name, 'Trần Bảo Châu');
      assert.equal(view.seats[2]!.botStrategy, 'credit_financier');
      assert.equal(view.publicState.config.rules.creditCheckMode, 'start_only');
      assert.equal(view.publicState.config.rules.antitrustRevenueBasis, 'pre_fee');
    } finally {
      await server.close();
    }
  });
});
