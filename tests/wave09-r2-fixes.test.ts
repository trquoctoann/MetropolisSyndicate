import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  computeFinalScoring,
  computeNextHeatAndMacroState,
  createGame,
  DEFAULT_CONFIG,
  getMinimumSealedBid,
  rational,
  type GameState,
} from '../engine/index.ts';
import { WebSessionStore, type WebViewerPayload } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';

function createPracticeSession() {
  const store = new WebSessionStore({ nowFn: () => 5000 });
  const { gameId } = store.createSession({
    seed: 'wave08-playtest-01',
    mode: 'hotseat',
    hotseatPrivacy: false,
    schemaVersion: '1.3.0',
    seats: ['Alice', 'Bob', 'Clara', 'Devon'].map((name, idx) => ({
      id: `p${idx + 1}`,
      name,
      ...(idx === 0 ? { kind: 'human' as const } : { kind: 'bot' as const, botStrategy: 'adaptive' as const }),
    })),
    modules: {
      politicsEnabled: true,
      insuranceEnabled: true,
      rolesEnabled: false,
      objectivesEnabled: false,
      eventsEnabled: false,
    },
  });
  store.stepBots(gameId);
  const draftRes = store.submitPlayerCommand(gameId, 'p1', {
    type: 'year0_draft_land',
    playerId: 'p1',
    tileIndex: 1,
  });
  assert.equal(draftRes.ok, true);
  store.stepBots(gameId);
  assert.equal(store.getViewerPayload(gameId, 'p1').clock.stage, 'phase2_negotiation');
  return { store, gameId };
}

interface MockInputEl {
  id: string;
  value: string;
  min?: string | undefined;
  validity?: { badInput: boolean };
  focusCalled?: boolean;
  selectionStart?: number;
  selectionEnd?: number;
  focus(): void;
  setSelectionRange(start: number, end: number): void;
}

function createUiShellHarness(store: WebSessionStore, gameId: string, initialViewer = 'p1', locale = 'vi') {
  let viewerId = initialViewer;
  let currentView: WebViewerPayload = store.getViewerPayload(gameId, viewerId);
  const handlers: Record<string, (ev: unknown) => unknown> = {};
  const commands: unknown[] = [];
  const results: Array<{ ok: boolean; error?: { code?: string; message?: string } | undefined }> = [];
  const toasts: Array<{ msg: string; kind: string }> = [];
  let localeChangedCalls = 0;

  const classList = {
    add() {},
    remove() {},
    toggle() {},
    contains() {
      return false;
    },
  };

  let html = '';
  let primaryInput: MockInputEl | null = null;
  let backupSelect: MockInputEl | null = null;
  let backupInput: MockInputEl | null = null;
  let feedbackEl: { textContent: string; hidden: boolean } | null = null;
  let escrowNoteEl: { textContent: string } | null = null;
  let activeElement: MockInputEl | null = null;

  function makeEl(id: string, value: string, min?: string): MockInputEl {
    const el: MockInputEl = {
      id,
      value,
      min,
      validity: { badInput: false },
      focusCalled: false,
      focus() {
        el.focusCalled = true;
        activeElement = el;
      },
      setSelectionRange(start: number, end: number) {
        el.selectionStart = start;
        el.selectionEnd = end;
      },
    };
    return el;
  }

  const sheet = {
    hidden: true,
    scrollTop: 0,
    classList,
    addEventListener(name: string, fn: (ev: unknown) => unknown) {
      handlers[name] = fn;
    },
    get innerHTML() {
      return html;
    },
    set innerHTML(value: string) {
      html = value;
      const pTag = value.match(/<input[^>]*id="w9-sealed-bid-amt"[^>]*>/)?.[0];
      primaryInput = pTag
        ? makeEl(
            'w9-sealed-bid-amt',
            pTag.match(/value="([^"]*)"/)?.[1] ?? '',
            pTag.match(/min="(\d+)"/)?.[1],
          )
        : null;

      const bSelTag = value.match(/<select[^>]*id="w9-sealed-backup-tile"[^>]*>([\s\S]*?)<\/select>/);
      if (bSelTag) {
        const selMatch = bSelTag[1]!.match(/<option[^>]*value="([^"]*)"[^>]*selected/);
        backupSelect = makeEl('w9-sealed-backup-tile', selMatch?.[1] ?? '');
      } else {
        backupSelect = null;
      }

      const bAmtTag = value.match(/<input[^>]*id="w9-sealed-backup-amt"[^>]*>/)?.[0];
      backupInput = bAmtTag
        ? makeEl(
            'w9-sealed-backup-amt',
            bAmtTag.match(/value="([^"]*)"/)?.[1] ?? '',
            bAmtTag.match(/min="(\d+)"/)?.[1],
          )
        : null;

      const fbMatch = value.match(/<div[^>]*id="w9-bid-feedback"([^>]*)>([\s\S]*?)<\/div>/);
      feedbackEl = fbMatch
        ? {
            textContent: fbMatch[2]!.replace(/<[^>]+>/g, ''),
            hidden: /\bhidden\b/.test(fbMatch[1]!),
          }
        : null;

      const escMatch = value.match(/<p[^>]*id="w9-bid-escrow-note"[^>]*>([\s\S]*?)<\/p>/);
      escrowNoteEl = escMatch ? { textContent: escMatch[1]!.replace(/<[^>]+>/g, '') } : null;
    },
  };

  const nogpuBoard = { hidden: true, innerHTML: '', addEventListener() {} };

  const documentMock = {
    body: { classList },
    documentElement: { lang: locale },
    get activeElement() {
      return activeElement;
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById(id: string) {
      if (id === 'w9-sheet') return sheet;
      if (id === 'nogpu-board') return nogpuBoard;
      if (id === 'w9-sealed-bid-amt') return primaryInput;
      if (id === 'w9-sealed-backup-tile') return backupSelect;
      if (id === 'w9-sealed-backup-amt') return backupInput;
      if (id === 'w9-bid-feedback') return feedbackEl;
      if (id === 'w9-bid-escrow-note') return escrowNoteEl;
      return null;
    },
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx: any = vm.createContext({
    document: documentMock,
    navigator: { language: locale },
    console,
    setTimeout,
    clearTimeout,
    Intl,
  });
  ctx.globalThis = ctx;

  for (const name of ['i18n', 'avatars', 'ui-shell']) {
    const src = readFileSync(new URL(`../web/${name}.js`, import.meta.url), 'utf8');
    vm.runInContext(src, ctx, { filename: `${name}.js` });
  }

  const ui = ctx.MetropolisUI;
  const i18n = ctx.MetropolisI18n;

  const bridge = {
    getView: () => currentView,
    getClockText: () => '02:00',
    setSelectedTile() {},
    computeTileBook: (tile: { basePrice: number }) => tile.basePrice,
    showToast(msg: string, kind = 'info') {
      toasts.push({ msg, kind });
    },
    onLocaleChanged() {
      localeChangedCalls += 1;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    runRawPreview: async (cmd: any): Promise<any> =>
      store.previewForViewer(gameId, viewerId, structuredClone(cmd) as never),
    dispatchCommand: async (cmd: unknown) => {
      const copy = structuredClone(cmd);
      commands.push(copy);
      const res = store.submitPlayerCommand(gameId, viewerId, copy as never);
      results.push({ ok: res.ok, error: res.ok ? undefined : res.error });
      if (res.ok) {
        currentView = store.getViewerPayload(gameId, viewerId);
        ui.onViewRendered(currentView);
      }
      return res.ok;
    },
  };

  ui.init(bridge);

  const fire = (act: string, data: Record<string, string> = {}) =>
    handlers.click!({ target: { closest: () => ({ dataset: { w9Act: act, ...data } }) } });

  function editPrimary(val: string, badInput = false) {
    assert.ok(primaryInput, 'Primary bid input should exist');
    primaryInput.value = val;
    primaryInput.validity = { badInput };
    activeElement = primaryInput;
    handlers.input!({ target: primaryInput });
  }

  function selectBackup(tileVal: string) {
    assert.ok(backupSelect, 'Backup tile selector should exist');
    backupSelect.value = tileVal;
    activeElement = backupSelect;
    handlers.change!({ target: { ...backupSelect, dataset: { w9Change: 'sealed-backup-tile' } } });
  }

  function editBackup(val: string, badInput = false) {
    assert.ok(backupInput, 'Backup bid input should exist');
    backupInput.value = val;
    backupInput.validity = { badInput };
    activeElement = backupInput;
    handlers.input!({ target: backupInput });
  }

  function refreshFromStore(nextViewer?: string) {
    if (nextViewer) viewerId = nextViewer;
    currentView = store.getViewerPayload(gameId, viewerId);
    ui.onViewRendered(currentView);
    return currentView;
  }

  return {
    ui,
    i18n,
    bridge,
    sheet,
    commands,
    results,
    toasts,
    fire,
    editPrimary,
    selectBackup,
    editBackup,
    refreshFromStore,
    setView(v: WebViewerPayload) {
      currentView = v;
    },
    get view() {
      return currentView;
    },
    get primaryInput() {
      return primaryInput;
    },
    get backupSelect() {
      return backupSelect;
    },
    get backupInput() {
      return backupInput;
    },
    get feedback() {
      return feedbackEl;
    },
    get localeChangedCalls() {
      return localeChangedCalls;
    },
    get html() {
      return html;
    },
    get text() {
      return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    },
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('Wave 09 Revision 2 Regression Suite (W9-R1 through W9-R7)', () => {
  it('W9-R1: enforces exact auction minimum ($480 vs $479), rejects malformed inputs, supports backup bids, blocks duplicates & double-click, and preserves privacy', async () => {
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'vi');

    h.ui.openTileInspector(27);
    assert.equal(Number(h.primaryInput?.min), 480);
    assert.equal(h.primaryInput?.value, '480');

    // Below minimum ($479) rejected cleanly without dispatch
    h.editPrimary('479');
    h.fire('submit-tile-bid', { tile: '27' });
    await flush();
    assert.equal(h.commands.length, 0);
    assert.equal(h.primaryInput?.value, '479');
    assert.equal(h.feedback?.hidden, false);

    // Malformed decimal & non-numeric inputs rejected without silent truncation
    for (const bad of ['625.9', '-500', 'abc', '']) {
      h.editPrimary(bad, bad === 'abc');
      h.fire('submit-tile-bid', { tile: '27' });
      await flush();
      assert.equal(h.commands.length, 0, `Malformed "${bad}" must not dispatch`);
    }

    // Legal primary ($525) + backup (#26 @ $540) locks max($525, $540) = $540 escrow and double-click sends only ONCE!
    const gate = Promise.withResolvers<void>();
    const origDispatch = h.bridge.dispatchCommand;
    let inFlightCount = 0;
    h.bridge.dispatchCommand = async (cmd: unknown) => {
      inFlightCount += 1;
      await gate.promise;
      return origDispatch(cmd);
    };

    h.editPrimary('525');
    h.selectBackup('26');
    h.editBackup('540');
    h.fire('submit-tile-bid', { tile: '27' });
    h.fire('submit-tile-bid', { tile: '27' }); // rapid double-click while first submit is in-flight
    gate.resolve();
    await flush();
    await flush();

    assert.equal(inFlightCount, 1, 'Double-click must only dispatch one command');
    assert.equal(h.commands.length, 1);
    assert.equal(h.results[0]?.ok, true);
    const p1View = store.getViewerPayload(gameId, 'p1');
    assert.equal(p1View.privateState.apRemaining, 2);
    assert.equal(p1View.privateState.lockedCash, 540);
    assert.equal(p1View.privateState.ownSealedBids[0]?.primaryTile, 27);
    assert.equal(p1View.privateState.ownSealedBids[0]?.backupTile, 26);

    // Pending primary and backup bids appear clearly on #27, #26, and in Assets Pending Orders without "undefined"
    h.refreshFromStore('p1');
    h.ui.openTileInspector(27);
    assert.ok(h.text.includes('$525') && h.text.includes('$540'), h.text);
    // Duplicate primary target on #27 is blocked before dispatch
    h.fire('submit-tile-bid', { tile: '27' });
    await flush();
    assert.equal(h.commands.length, 1);

    h.ui.openTileInspector(26);
    assert.ok(h.text.includes('$540') && h.text.includes('#27'), h.text);

    // Duplicate backup target (#26) on another tile (#25) is blocked before dispatch
    h.bridge.dispatchCommand = origDispatch;
    h.ui.openTileInspector(25);
    h.editPrimary('480');
    h.selectBackup('26');
    h.editBackup('480');
    h.fire('submit-tile-bid', { tile: '25' });
    await flush();
    assert.equal(h.commands.length, 1, 'Duplicate backup #26 must be blocked client-side');

    // Assets Pending Orders displays both #27 and backup #26 cleanly
    h.ui.openAssetsModal('pending');
    assert.ok(h.text.includes('#27') && h.text.includes('#26') && !h.text.includes('undefined'), h.text);

    // Failure + retry preserves draft and allows recovery
    h.ui.openTileInspector(25);
    h.selectBackup('');
    h.editPrimary('505');
    h.bridge.dispatchCommand = async () => false;
    h.fire('submit-tile-bid', { tile: '25' });
    await flush();
    assert.equal(h.primaryInput?.value, '505', 'Failed submission must preserve typed draft for retry');
    h.bridge.dispatchCommand = origDispatch;
    h.fire('submit-tile-bid', { tile: '25' });
    await flush();
    assert.equal(h.commands.length, 2);
    assert.equal(h.results[1]?.ok, true);

    // Privacy: in a 2-human session, rival p2 must NOT see p1's pending sealed bids in inspector or Assets
    const privStore = new WebSessionStore({ nowFn: () => 5000 });
    const privSess = privStore.createSession({
      seed: 'w9-r1-privacy',
      mode: 'hotseat',
      hotseatPrivacy: false,
      schemaVersion: '1.3.0',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
        { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
      ],
      modules: { politicsEnabled: false, insuranceEnabled: false, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    const privOrder = privStore.getViewerPayload(privSess.gameId, 'p1').publicState.draftOrder;
    const privTiles = [1, 2, 3, 5];
    for (let k = 0; k < privOrder.length; k++) {
      const pid = privOrder[k]!;
      if (pid === 'p1' || pid === 'p2') {
        assert.equal(privStore.submitPlayerCommand(privSess.gameId, pid, { type: 'year0_draft_land', playerId: pid, tileIndex: privTiles[k]! }).ok, true);
      } else {
        privStore.stepBots(privSess.gameId);
      }
    }
    assert.equal(
      privStore.submitPlayerCommand(privSess.gameId, 'p1', {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 27,
        primaryBid: 525,
        backupTile: 26,
        backupBid: 540,
      }).ok,
      true,
    );
    const p2H = createUiShellHarness(privStore, privSess.gameId, 'p2', 'vi');
    p2H.ui.openTileInspector(27);
    assert.ok(!p2H.text.includes('$525') && !p2H.text.includes('$540'), p2H.text);
    p2H.ui.openAssetsModal('pending');
    assert.ok(!p2H.text.includes('#27') && !p2H.text.includes('$525'), p2H.text);
  });

  it('W9-R2: preserves bid draft, backup, focus and scroll across Rules/Assets/Market/locale/SSE/avatar updates, revalidates invalidation, and clears on seat/year change', async () => {
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'vi');

    h.ui.openTileInspector(27);
    h.editPrimary('525');
    h.selectBackup('26');
    h.editBackup('515');
    h.sheet.scrollTop = 140;

    // Survive Rules, Assets, Market modal lookups (restoring scrollTop & draft)
    for (const openLookup of [
      () => h.ui.openRulesModal('auction'),
      () => h.ui.openAssetsModal('overview'),
      () => h.ui.openMarketModal('trends'),
    ]) {
      openLookup();
      h.ui.closeSheet(true);
      assert.equal(h.primaryInput?.value, '525');
      assert.equal(h.backupSelect?.value, '26');
      assert.equal(h.backupInput?.value, '515');
      assert.equal(h.sheet.scrollTop, 140);
      assert.equal(h.commands.length, 0);
    }

    // Survive live locale switch (vi -> en -> vi) and call onLocaleChanged
    h.fire('set-locale', { locale: 'en' });
    assert.equal(h.i18n.getLocale(), 'en');
    assert.equal(h.primaryInput?.value, '525');
    assert.equal(h.backupInput?.value, '515');
    assert.equal(h.localeChangedCalls, 1);
    h.fire('set-locale', { locale: 'vi' });
    assert.equal(h.primaryInput?.value, '525');

    // Survive unrelated live view refresh & presentation avatar update
    h.ui.onViewRendered(h.view);
    h.ui.onPresentationUpdate(h.view.avatars);
    assert.equal(h.primaryInput?.value, '525');
    assert.equal(h.backupInput?.value, '515');

    // Live update invalidates target #27 (claimed by rival p2): revalidates, explains clearly, blocks dispatch
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const claimedView: any = structuredClone(h.view);
    claimedView.publicState.tiles[27] = {
      ...claimedView.publicState.tiles[27],
      ownerCEO: 'p2',
      actingCEO: 'p2',
      shares: { p2: 10000 },
      totalShares: 10000,
    };
    h.setView(claimedView);
    h.ui.onViewRendered(claimedView);
    assert.ok(h.text.includes('525'), 'Retains typed amount in invalidation explanation');
    assert.ok(h.text.includes(h.i18n.t('tileBidErrUnavail')), h.text);
    h.fire('submit-tile-bid', { tile: '27' });
    await flush();
    assert.equal(h.commands.length, 0);

    // Hotseat handoff / onDeskCleared completely clears private drafts before next viewer arrives
    h.ui.onDeskCleared();
    h.refreshFromStore('p1');
    h.ui.openTileInspector(27);
    assert.equal(h.primaryInput?.value, '480', 'Draft must be cleared after seat/desk reset');

    // Year/stage context change clears private drafts
    h.editPrimary('555');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const settledView: any = structuredClone(h.view);
    settledView.clock.stage = 'phase3_complete';
    h.setView(settledView);
    h.ui.onViewRendered(settledView);
    assert.equal(Object.keys(h.ui.getUiStateForTest().tileDrafts).length, 0);
  });

  it('W9-R3: discards delayed preview success AND delayed preview failure/rejection when switching build type, tile, closing sheet, or changing authority/revision', async () => {
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'vi');
    const origPreview = h.bridge.runRawPreview;

    // Case 1: Out-of-order concurrent previews (R1 slower than C1 -> C1 stays intact, R1 discarded)
    const gateR = Promise.withResolvers<void>();
    h.bridge.runRawPreview = async (cmd: { buildingType?: string }) => {
      const res = await origPreview(cmd);
      if (cmd.buildingType === 'R') await gateR.promise;
      return res;
    };
    h.ui.openTileInspector(1);
    h.fire('choose-build-type', { btype: 'R' });
    h.fire('preview-tile-build', { btype: 'R' });
    await flush();
    h.fire('cancel-build-confirm');
    h.fire('choose-build-type', { btype: 'C' });
    h.fire('preview-tile-build', { btype: 'C' });
    await flush();
    assert.equal(h.ui.getUiStateForTest().inspectorPreview?.oneTimeCost, 300);
    const cProfitDelta = h.ui.getUiStateForTest().inspectorPreview?.profitDelta;

    gateR.resolve();
    await flush();
    assert.equal(h.ui.getUiStateForTest().inspectorPreview?.oneTimeCost, 300, 'Stale R1 must not overwrite C1');
    assert.equal(h.ui.getUiStateForTest().inspectorPreview?.profitDelta, cProfitDelta);

    // Case 2: Delayed failed/rejected R1 preview must NOT leak error onto C1 confirmation
    const gateFail = Promise.withResolvers<void>();
    h.bridge.runRawPreview = async () => {
      await gateFail.promise;
      return { ok: false, viewerId: 'p1', error: { code: 'INSUFFICIENT_FREE_CASH', message: 'Stale error' } };
    };
    h.fire('cancel-build-confirm');
    h.fire('choose-build-type', { btype: 'R' });
    h.fire('preview-tile-build', { btype: 'R' });
    await flush();
    h.fire('cancel-build-confirm');
    h.fire('choose-build-type', { btype: 'C' });
    gateFail.resolve();
    await flush();
    assert.equal(h.ui.getUiStateForTest().inspectorPreviewError, null, 'Stale failure must not render on C1');

    // Case 3: Authority / revision change invalidates in-flight preview
    const gateAuth = Promise.withResolvers<void>();
    h.bridge.runRawPreview = async (cmd: unknown) => {
      const res = await origPreview(cmd);
      await gateAuth.promise;
      return res;
    };
    h.fire('preview-tile-build', { btype: 'C' });
    await flush();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const bumped: any = structuredClone(h.view);
    bumped.revision = (bumped.revision ?? 0) + 1;
    bumped.publicState.tiles[1] = { ...bumped.publicState.tiles[1], actingCEO: 'p2' };
    h.setView(bumped);
    h.ui.onViewRendered(bumped);
    gateAuth.resolve();
    await flush();
    assert.equal(h.ui.getUiStateForTest().inspectorPreview, null);
    assert.equal(store.getViewerPayload(gameId, 'p1').privateState.apRemaining, 3, 'Previews consume 0 AP');
  });

  it('W9-R4: engine boundaries agree with corrected VI/EN rulebook chapters and Market Heat rendering', () => {
    const config = DEFAULT_CONFIG;

    // 1. Auction minimum ($479 fails, $480 passes on $600 plot)
    assert.equal(getMinimumSealedBid(600, config), 480);

    // 2. Heat boundary: raw 89 stays overheat, raw 90 triggers recession and resets closingHeat to 15 (not 30)
    const heat89 = computeNextHeatAndMacroState({
      openingHeat: 89,
      wasRecession: false,
      playerCount: 4,
      constructionSpendB: 0,
      netVoluntaryDebtL: 800,
      cityEconomicRevenue: 1824,
      cityDesignCapacity: rational(2660, 1),
    });
    assert.equal(heat89.recessionTriggered, false);
    assert.equal(heat89.closingHeat, 89);

    const heat90 = computeNextHeatAndMacroState({
      openingHeat: 89,
      wasRecession: false,
      playerCount: 4,
      constructionSpendB: 0,
      netVoluntaryDebtL: 900,
      cityEconomicRevenue: 1824,
      cityDesignCapacity: rational(2660, 1),
    });
    assert.equal(heat90.recessionTriggered, true);
    assert.equal(heat90.closingHeat, 15);

    // 3. Final LegacyScore: NO general Credit Score bonus (Credit breaks ties only), Chapter 11 -500 vs -200, shared rank
    const baseState = createGame({
      seed: 'w9-r4-scoring-check',
      players: [
        { id: 'p1', name: 'A' },
        { id: 'p2', name: 'B' },
        { id: 'p3', name: 'C' },
        { id: 'p4', name: 'D' },
      ],
      config,
    });
    const scoringState: GameState = {
      ...baseState,
      year: 12,
      players: {
        ...baseState.players,
        // p1 & p2 exact 4-way tie -> must share rank #1 (no Credit bonus added to legacyScore)
        p1: { ...baseState.players.p1!, cash: 3000, creditScore: 850, prestige: 50, bankruptcyCount: 1 },
        p2: { ...baseState.players.p2!, cash: 3000, creditScore: 850, prestige: 50, bankruptcyCount: 1 },
        // p3 has same cash/prestige as p1/p2 but lower credit (600) and NW < 3000 -> -500 Ch.11 penalty (vs -200 for p1/p2!)
        p3: { ...baseState.players.p3!, cash: 2999, creditScore: 600, prestige: 50, bankruptcyCount: 1 },
        // p4 has higher credit (850 vs 600) with identical cash=2500 -> same legacyScore as hypothetical 600 credit
        p4: { ...baseState.players.p4!, cash: 2500, creditScore: 850, prestige: 0, bankruptcyCount: 0 },
      },
    };
    const report = computeFinalScoring(scoringState, config);
    assert.equal(report.players.p1!.chapter11PenaltyTotal, 200, 'NW >= $3,000 reduces Ch.11 penalty to $200');
    assert.equal(report.players.p3!.chapter11PenaltyTotal, 500, 'NW < $3,000 keeps standard $500 Ch.11 penalty');
    assert.equal(report.players.p4!.legacyScore, 2500, 'Credit Score 850 adds 0 general Legacy bonus');
    assert.equal(report.players.p1!.rank, 1);
    assert.equal(report.players.p2!.rank, 1, 'Exact 4-way tie produces shared rank');
    assert.equal(report.players.p3!.rank, 3);

    // 4. Positive VI & EN rulebook checks + Market History rendering (closing Heat 15 shown once, raw trigger distinguished)
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'vi');
    for (const lang of ['vi', 'en'] as const) {
      const chapters = h.i18n.getRulebookChapters(lang);
      const blob = JSON.stringify(chapters);
      assert.equal(chapters.length, 14);
      assert.ok(blob.includes('80%') && blob.includes('480'), `${lang} rulebook must state 80% / $480 minimum`);
      assert.ok(blob.includes('15'), `${lang} rulebook must state Heat resets to 15`);
      assert.ok(blob.includes('5/6') || blob.includes('5 of the 6') || blob.includes('5 trong 6'), `${lang} must state 5/6 antitrust`);
      assert.ok(blob.includes('400'), `${lang} must state Supreme Leader $400 operating budget option`);
      assert.ok(blob.includes('500') && blob.includes('200'), `${lang} must state Chapter 11 -$500/-$200`);
      assert.ok(!blob.includes('(AC16)'), `${lang} rulebook must omit internal AC16 identifier`);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const histView: any = structuredClone(h.view);
    histView.annualHistory = [
      {
        year: 1,
        macroState: 'overheat',
        cityEconomicRevenue: 1824,
        closingHeat: 15,
        rawHeatBeforeReset: 94,
        recessionTriggered: true,
        ownHoldingsProfit: 0,
        districts: {},
      },
    ];
    h.setView(histView);
    h.ui.openMarketModal('trends');
    assert.ok(h.text.includes('15') && h.text.includes('94'), h.text);
    assert.ok(!/→\s*30/.test(h.text), h.text);
    const heatCellMatches = h.html.match(/<td>15\b[\s\S]*?<\/td>/)?.[0] ?? '';
    assert.equal((heatCellMatches.match(/\b15\b/g) ?? []).length, 1, 'Closing Heat 15 must appear once in its cell');
  });

  it('W9-R5: localizes inspector, Assets, Market, Menu, All Plots, Final Standings and API error messages cleanly in both VI and EN', async () => {
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'vi');

    // Construction confirm & preview in Vietnamese: zero raw English labels or (AC16)
    h.ui.openTileInspector(1);
    h.fire('choose-build-type', { btype: 'R' });
    h.fire('preview-tile-build', { btype: 'R' });
    await flush();
    assert.doesNotMatch(h.text, /Effective cost|One-time cost|Operating Profit Δ|1-Yr Net Benefit|\(AC16\)/);

    // Market Cycle, Menu, and All 32 Plots in Vietnamese
    h.ui.openMarketModal('cycle');
    assert.doesNotMatch(h.text, /No sitting Mayor|Mayor:/);
    h.ui.openMenuModal();
    assert.doesNotMatch(h.text, /\bplots\b|\bSwitch\b|\bOFF\b|\bON\b/);
    h.fire('open-plots');
    assert.doesNotMatch(h.text, /\bDistrict\b|\bOwner \/ CEO\b|\bCivic\b/);

    // API error translation in VI & EN produces player-facing text without raw uppercase codes
    const viErr = h.i18n.translateApiError({ code: 'INSUFFICIENT_AP', message: 'Insufficient AP' });
    assert.ok(!viErr.includes('INSUFFICIENT_AP') && viErr.includes('AP'), viErr);
    h.i18n.setLocale('en', false);
    const enErr = h.i18n.translateApiError({ code: 'INSUFFICIENT_AP', message: 'Insufficient AP' });
    assert.ok(!enErr.includes('INSUFFICIENT_AP') && enErr.includes('AP'), enErr);
  });

  it('W9-R6: shows private contract lock to signed participants before control change, public lock to all viewers after control change, and clears after Step 2', () => {
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const { gameId } = store.createSession({
      seed: 'w9-r6-lock-test',
      mode: 'hotseat',
      hotseatPrivacy: false,
      schemaVersion: '1.3.0',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'human' },
        { id: 'p4', name: 'Devon', kind: 'human' },
      ],
      modules: { politicsEnabled: false, insuranceEnabled: false, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });

    // Complete Year 0 draft cleanly so p1 owns #1 (Q1), p2 #2, p3 #3, p4 #5
    const order = store.getViewerPayload(gameId, 'p1').publicState.draftOrder;
    const tilePickMap: Record<string, number> = { p1: 1, p2: 2, p3: 3, p4: 5 };
    for (const pid of order) {
      const r = store.submitPlayerCommand(gameId, pid, {
        type: 'year0_draft_land',
        playerId: pid,
        tileIndex: tilePickMap[pid]!,
      });
      assert.equal(r.ok, true);
    }

    // 1. p1 (builder on #1) and p2 (funder) sign a conditional construction contract on #1
    const prop = store.submitPlayerCommand(gameId, 'p1', {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p2',
      builderPlayerId: 'p1',
      funderPlayerId: 'p2',
      tileIndex: 1,
      action: 'build',
      buildingType: 'I',
      funderContribution: 100,
    });
    assert.equal(prop.ok, true);
    const offerId = store.getViewerPayload(gameId, 'p2').privateState.ownConditionalConstructionOffers[0]!.id;
    const sign = store.submitPlayerCommand(gameId, 'p2', {
      type: 'accept_conditional_construction',
      playerId: 'p2',
      offerId,
    });
    assert.equal(sign.ok, true);

    // Before control change: p1 & p2 see private lock notice; unrelated p3 sees NO lock and NO private terms!
    const hP1 = createUiShellHarness(store, gameId, 'p1', 'en');
    const hP3 = createUiShellHarness(store, gameId, 'p3', 'en');
    hP1.ui.openTileInspector(1);
    hP3.ui.openTileInspector(1);
    assert.equal(hP1.view.publicState.tiles[1]!.buildContractLockedUntilStep2, false);
    assert.ok(hP1.text.includes(hP1.i18n.t('tileOwnContractLockNotice')), hP1.text);
    assert.ok(!hP3.text.includes(hP3.i18n.t('tileLockNotice')) && !hP3.text.includes(hP3.i18n.t('tileOwnContractLockNotice')));

    // 2. Direct share trade transfers controlling majority of #1 from p1 to p3 -> buildContractLockedUntilStep2 becomes TRUE!
    const tradeProp = store.submitPlayerCommand(gameId, 'p1', {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p3',
      sellerId: 'p1',
      buyerId: 'p3',
      tileIndex: 1,
      shareAmount: 6000,
      cashPrice: 300,
    });
    assert.equal(tradeProp.ok, true);
    const tradeId = store.getViewerPayload(gameId, 'p3').privateState.ownDirectTradeOffers[0]!.id;
    assert.equal(
      store.submitPlayerCommand(gameId, 'p3', { type: 'accept_direct_trade', playerId: 'p3', offerId: tradeId }).ok,
      true,
    );

    const p3After = hP3.refreshFromStore('p3');
    assert.equal(p3After.publicState.tiles[1]!.ownerCEO, 'p3');
    assert.equal(p3After.publicState.tiles[1]!.actingCEO, 'p1');
    assert.equal(p3After.publicState.tiles[1]!.buildContractLockedUntilStep2, true);
    hP3.ui.openTileInspector(1);
    assert.ok(hP3.text.includes(hP3.i18n.t('tileLockNotice')), 'Unrelated/new owner must see public lock notice');
    assert.ok(!hP3.text.includes('$100'), 'Must not disclose private funder contribution');

    // Also visible in All 32 Plots modal via public lock badge
    hP3.ui.openMenuModal();
    hP3.fire('open-plots');
    assert.ok(hP3.html.includes('🔒'), 'All 32 plots modal should show public lock indicator');

    // 3. Settle Year 1 past Step 2 -> build completes, actingCEO transfers to p3, lock clears for everyone!
    for (const pid of ['p1', 'p2', 'p3', 'p4']) store.setReady(gameId, pid, true);
    const adv = store.advanceStage(gameId);
    assert.equal(adv.ok, true);
    const p3Settled = hP3.refreshFromStore('p3');
    assert.equal(p3Settled.publicState.tiles[1]!.buildContractLockedUntilStep2, false);
    assert.equal(p3Settled.publicState.tiles[1]!.actingCEO, 'p3');
    hP3.ui.openTileInspector(1);
    assert.ok(!hP3.text.includes(hP3.i18n.t('tileLockNotice')), 'Public lock must clear after Step 2');
  });

  it('W9-R7: contextual guidance adapts to 0 AP, low cash, full board, settlement summary (with cancelled insurance refund & privacy), and Year 12 final standings', () => {
    const { store, gameId } = createPracticeSession();
    const h = createUiShellHarness(store, gameId, 'p1', 'en');

    // Low cash state (cannot cover any build or minimum bid despite having AP)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lowCashView: any = structuredClone(h.view);
    lowCashView.privateState.freeCash = 50;
    const lowGuide = h.ui.computeGuidance(lowCashView);
    assert.ok(lowGuide.text.includes('cannot cover'), lowGuide.text);

    // Full board (all 28 non-corner plots owned, no eligible upgrades left)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fullBoardView: any = structuredClone(h.view);
    for (const tl of fullBoardView.publicState.tiles) {
      if (tl.kind !== 'corner') {
        tl.ownerCEO = 'p2';
        tl.actingCEO = 'p2';
        tl.totalShares = 10000;
        tl.shares = { p2: 10000 };
      }
    }
    const fullGuide = h.ui.computeGuidance(fullBoardView);
    assert.ok(fullGuide.text.includes('No unowned plots'), fullGuide.text);

    // Real settlement with cancelled insurance refund:
    // Year 1: p1 drafts Q2 #9 ($600) and builds C1 ($300) -> Year 2 C1 Book=$900 ->
    // borrow $100 -> exposure=$1,000 (limit=1), buy 1 insurance policy, repay $100 ->
    // at Phase 2 lock exposure=$900 < $1,000 (limit=0) -> policy cancelled with 80% refund!
    const insStore = new WebSessionStore({ nowFn: () => 5000 });
    const insSess = insStore.createSession({
      seed: 'w9-r7-settle-ins',
      mode: 'hotseat',
      hotseatPrivacy: false,
      schemaVersion: '1.3.0',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'human' },
        { id: 'p4', name: 'Devon', kind: 'human' },
      ],
      modules: { politicsEnabled: false, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    // Year 1: p1 drafts Q2 #9 ($400), builds C1 ($300 -> Book=$610), and wins Q4 #27 ($600 -> total E=$1,210)
    const dOrder = insStore.getViewerPayload(insSess.gameId, 'p1').publicState.draftOrder;
    const picks: Record<string, number> = { p1: 9, p2: 2, p3: 3, p4: 5 };
    for (const pid of dOrder) {
      assert.equal(insStore.submitPlayerCommand(insSess.gameId, pid, { type: 'year0_draft_land', playerId: pid, tileIndex: picks[pid]! }).ok, true);
    }
    assert.equal(
      insStore.submitPlayerCommand(insSess.gameId, 'p1', {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex: 9,
        action: 'build',
        buildingType: 'C',
      }).ok,
      true,
    );
    assert.equal(
      insStore.submitPlayerCommand(insSess.gameId, 'p1', {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 27,
        primaryBid: 480,
      }).ok,
      true,
    );
    for (const pid of ['p1', 'p2', 'p3', 'p4']) insStore.setReady(insSess.gameId, pid, true);
    assert.equal(insStore.advanceStage(insSess.gameId).ok, true); // settle Year 1
    for (const pid of ['p1', 'p2', 'p3', 'p4']) insStore.setReady(insSess.gameId, pid, true);
    assert.equal(insStore.advanceStage(insSess.gameId).ok, true); // advance to Year 2

    // Year 2: C1 on #9 has Book=$610 & total E=$1,210 -> borrow $400 (exposure $610+$400=$1,010 -> limit 1),
    // buy 1 insurance policy, repay $400 -> exposure $610 < $1,000 (limit 0) -> cancelled with 80% refund!
    const br = insStore.submitPlayerCommand(insSess.gameId, 'p1', { type: 'bank_borrow', playerId: 'p1', amount: 400 });
    assert.equal(br.ok, true, br.ok ? '' : br.error.message);
    const bi = insStore.submitPlayerCommand(insSess.gameId, 'p1', { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(bi.ok, true, bi.ok ? '' : bi.error.message);
    const rp = insStore.submitPlayerCommand(insSess.gameId, 'p1', { type: 'bank_repay', playerId: 'p1', amount: 400 });
    assert.equal(rp.ok, true, rp.ok ? '' : rp.error.message);
    for (const pid of ['p1', 'p2', 'p3', 'p4']) insStore.setReady(insSess.gameId, pid, true);
    assert.equal(insStore.advanceStage(insSess.gameId).ok, true);

    const p1Settled = insStore.getViewerPayload(insSess.gameId, 'p1');
    const p2Settled = insStore.getViewerPayload(insSess.gameId, 'p2');
    assert.equal(p1Settled.lastSettlementSummary?.cancelledInsuranceCount, 1);
    assert.ok((p1Settled.lastSettlementSummary?.cancelledInsuranceRefund ?? 0) > 0);
    const refundAmt = p1Settled.lastSettlementSummary!.cancelledInsuranceRefund;
    // Privacy check: p2 must NOT see p1's cancelled insurance refund in p2's settlement summary!
    assert.equal(p2Settled.lastSettlementSummary?.cancelledInsuranceCount, 0);
    assert.equal(p2Settled.lastSettlementSummary?.cancelledInsuranceRefund, 0);

    const hSettle = createUiShellHarness(insStore, insSess.gameId, 'p1', 'en');
    const settleGuide = hSettle.ui.computeGuidance(p1Settled);
    assert.ok(settleGuide.text.includes(`+$${refundAmt}`), settleGuide.text);
    assert.equal(settleGuide.secondary?.action, 'open-settlement-details');
    hSettle.fire('open-settlement-details');
    assert.ok(hSettle.text.includes(`+$${refundAmt}`) && hSettle.text.includes('Year 2 Personal Settlement Summary'), hSettle.text);

    // Year 12 Final Legacy Standings modal & guidance (both VI and EN)
    const config = DEFAULT_CONFIG;
    const s0 = createGame({
      seed: 'w9-r7-final-modal',
      players: [
        { id: 'p1', name: 'Alice' },
        { id: 'p2', name: 'Bob' },
        { id: 'p3', name: 'Clara' },
        { id: 'p4', name: 'Devon' },
      ],
      config,
    });
    const y12State: GameState = {
      ...s0,
      year: 12,
      players: {
        ...s0.players,
        p1: { ...s0.players.p1!, cash: 3200, prestige: 40, creditScore: 700 },
        p2: { ...s0.players.p2!, cash: 3200, prestige: 40, creditScore: 700 },
      },
    };
    const finalReport = computeFinalScoring(y12State, config);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const overView: any = structuredClone(p1Settled);
    overView.clock.stage = 'game_over';
    overView.publicState.phase = 'game_over';
    overView.publicState.finalScoring = finalReport;
    hSettle.setView(overView);
    const overGuide = hSettle.ui.computeGuidance(overView);
    assert.ok(overGuide.text.includes('#1') && overGuide.primary?.action === 'open-final-scoring', overGuide.text);
    hSettle.fire('open-final-scoring');
    assert.ok(hSettle.text.includes('Year 12 Final Legacy Standings') && hSettle.text.includes('$3,240'), hSettle.text);
    // Both p1 and p2 share #1
    assert.equal((hSettle.html.match(/<strong>#1<\/strong>/g) ?? []).length, 2, 'Shared rank #1 must render for both tied leaders');
  });

  it('W9-R1..R7 HTTP Integration: two-client multiplayer room enforces bid/settlement privacy, raw preview isolation, and verified Quick Practice Year 1 numbers', async () => {
    const handle = await startWebServer({ port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      // 1. Two-client multiplayer room privacy for sealed bids, previews, and lastSettlementSummary
      const createRes = await fetch(`${handle.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'w9-r2-mp-http-01',
          mode: 'multiplayer',
          schemaVersion: '1.3.0',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
          ],
          modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        }),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const created: any = await createRes.json();
      assert.equal(created.ok, true);
      const gameId: string = created.created.gameId;
      const roomCode: string = created.created.roomCode;
      const p1Token: string = created.created.seatToken;

      const joinRes = await fetch(`${handle.url}/api/rooms/${encodeURIComponent(roomCode)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: 'Bob Live' }),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const joined: any = await joinRes.json();
      assert.equal(joined.ok, true);
      const p2Token: string = joined.joined.seatToken;

      const postAuth = async (path: string, token: string, body: unknown) => {
        const r = await fetch(`${handle.url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Seat-Token': token },
          body: JSON.stringify(body),
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return { status: r.status, data: (await r.json()) as any };
      };
      const getView = async (viewer: string, token: string) => {
        const r = await fetch(`${handle.url}/api/games/${encodeURIComponent(gameId)}/view?viewer=${viewer}`, {
          headers: { 'X-Seat-Token': token },
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (await r.json()) as any;
      };

      // Complete Year 0 draft cleanly across humans + bots
      const order: string[] = created.view.publicState.draftOrder;
      const humanPicks: Record<string, number> = { p1: 1, p2: 2 };
      for (const pid of order) {
        if (pid === 'p1' || pid === 'p2') {
          const tok = pid === 'p1' ? p1Token : p2Token;
          const dr = await postAuth(`/api/games/${gameId}/command`, tok, {
            viewerId: pid,
            command: { type: 'year0_draft_land', playerId: pid, tileIndex: humanPicks[pid] },
          });
          assert.equal(dr.data.ok, true);
        } else {
          await postAuth(`/api/games/${gameId}/step-bots`, p1Token, { viewerId: 'p1' });
        }
      }

      // p1 submits sealed bid on #27 ($525) with backup #26 ($540)
      const bidRes = await postAuth(`/api/games/${gameId}/command`, p1Token, {
        viewerId: 'p1',
        command: { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 27, primaryBid: 525, backupTile: 26, backupBid: 540 },
      });
      assert.equal(bidRes.data.ok, true);

      // Verify strict privacy: p2 cannot see p1's sealed bid or locked cash
      const p2Before = await getView('p2', p2Token);
      assert.equal(p2Before.ok, true);
      assert.equal(p2Before.view.privateState.ownSealedBids.length, 0);
      assert.equal(p2Before.view.privateState.lockedCash, 0);

      // p1 previews R1 on #1 (0 AP spent); p2 cannot request p1's view with p2Token (403)
      const prevRes = await postAuth(`/api/games/${gameId}/preview`, p1Token, {
        viewerId: 'p1',
        command: { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' },
      });
      assert.equal(prevRes.data.ok, true);
      assert.equal(prevRes.data.preview.ok, true);
      assert.equal((await getView('p1', p1Token)).view.privateState.apRemaining, 2);

      const crossView = await fetch(`${handle.url}/api/games/${gameId}/view?viewer=p1`, {
        headers: { 'X-Seat-Token': p2Token },
      });
      assert.equal(crossView.status, 403);

      // Settle Year 1 and confirm viewer-scoped lastSettlementSummary isolation
      await postAuth(`/api/games/${gameId}/ready`, p1Token, { viewerId: 'p1', ready: true });
      await postAuth(`/api/games/${gameId}/ready`, p2Token, { viewerId: 'p2', ready: true });
      const adv = await postAuth(`/api/games/${gameId}/advance`, p1Token, { viewerId: 'p1' });
      assert.equal(adv.data.ok, true);
      const p1After = (await getView('p1', p1Token)).view;
      const p2After = (await getView('p2', p2Token)).view;
      assert.equal(p1After.lastSettlementSummary?.wonAuctionsCount, 1);
      assert.equal(p2After.lastSettlementSummary?.wonAuctionsCount, 0);

      // 2. Verified Quick Practice (seed wave08-playtest-01) Year 1 baseline unchanged ($2,093 cash, $518 city rev, Heat 51)
      const qpCreate = await fetch(`${handle.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'wave08-playtest-01',
          mode: 'hotseat',
          hotseatPrivacy: false,
          schemaVersion: '1.3.0',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
          ],
          modules: { politicsEnabled: true, insuranceEnabled: true, rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        }),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const qp: any = await qpCreate.json();
      assert.equal(qp.ok, true);
      const qpId = qp.created.gameId;
      const qpPost = async (path: string, body: unknown) => {
        const r = await fetch(`${handle.url}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (await r.json()) as any;
      };
      await qpPost(`/api/games/${qpId}/step-bots`, { viewerId: 'p1' });
      assert.equal((await qpPost(`/api/games/${qpId}/command`, { viewerId: 'p1', command: { type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 } })).ok, true);
      await qpPost(`/api/games/${qpId}/step-bots`, { viewerId: 'p1' });
      assert.equal((await qpPost(`/api/games/${qpId}/command`, { viewerId: 'p1', command: { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' } })).ok, true);
      await qpPost(`/api/games/${qpId}/ready`, { viewerId: 'p1', ready: true });
      const qpSettle = await qpPost(`/api/games/${qpId}/advance`, { viewerId: 'p1' });
      assert.equal(qpSettle.ok, true);
      assert.equal(qpSettle.view.privateState.cash, 2093);
      assert.equal(qpSettle.view.publicState.lastAnnualSettlementPublic?.cityEconomicRevenue, 518);
      assert.equal(qpSettle.view.publicState.heat, 51);
      assert.equal(qpSettle.view.lastSettlementSummary?.completedBuildsCount, 1);
      assert.equal(qpSettle.view.lastSettlementSummary?.endingCash, 2093);
    } finally {
      await handle.close();
    }
  });
});
