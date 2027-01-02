// Permanent real-browser Edge regression suite for Wave 10 Revision 5 (W10-R4a).
// Self-contained legal engine commands from Year 0; zero imports from `reviews/`.
// Supports both SwiftShader WebGL 2 (default / R5_WEBGL=1) and non-WebGL fallback (R5_WEBGL=0).
// Optional screenshot capture: CAPTURE_R5_SCREENSHOTS=1 -> deliveries/10-r5-screenshots/
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import {
  applyCommand,
  buildPlayerPrivateState,
  buildWave08Config,
  createGame,
  createReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getEffectiveConstructionCost,
  serializeReplayBundle,
} from '../engine/index.ts';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
const useWebgl = process.env.R5_WEBGL !== '0';
const captureDir = process.env.CAPTURE_R5_SCREENSHOTS
  ? resolve(fileURLToPath(new URL('../deliveries/10-r5-screenshots', import.meta.url)))
  : null;

if (captureDir) {
  mkdirSync(captureDir, { recursive: true });
}

let browser;
let server;
let store;

before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true,
    args: useWebgl
      ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
      : ['--disable-webgl'],
  });
  store = new WebSessionStore({ nowFn: () => 5000 });
  server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
});

function mustApply(state, cmd) {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, true, `${cmd.type} failed: ${JSON.stringify(res.ok ? null : res.error)}`);
  return res.state;
}

function createDraftedYear1(seed, draftByPlayer, rolesByPlayer = {}) {
  let s = createGame({
    seed,
    config: buildWave08Config(),
    players: [
      { id: 'p1', name: 'Minh' },
      { id: 'p2', name: 'Linh' },
      { id: 'p3', name: 'Khoa' },
      { id: 'p4', name: 'Trang' },
    ],
  });
  while (s.phase === 'year0_land_draft') {
    const pid = getCurrentDraftPlayer(s);
    s = mustApply(s, { type: 'year0_draft_land', playerId: pid, tileIndex: draftByPlayer[pid] });
  }
  while (s.phase === 'year0_role_draft') {
    const pid = getCurrentRoleDraftPlayer(s);
    const wanted = rolesByPlayer[pid];
    const role = wanted && s.availableRoles.includes(wanted) ? wanted : s.availableRoles[0];
    s = mustApply(s, { type: 'year0_select_role', playerId: pid, role });
  }
  for (const pid of s.playerOrder) {
    const priv = buildPlayerPrivateState(s, pid);
    s = mustApply(s, {
      type: 'year0_select_objective',
      playerId: pid,
      objective: priv.objectiveCandidates[0],
    });
  }
  return s;
}

function settleAndAdvance(state) {
  let s = mustApply(state, { type: 'settle_year' });
  if (s.phase !== 'game_over') {
    s = mustApply(s, { type: 'advance_next_year' });
  }
  return s;
}

function resolveElectionIfPending(state, winnerId = 'p4') {
  let s = state;
  if (s.electionPending && !s.electionResolved) {
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: winnerId,
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
  }
  return s;
}

function buildUpgradeableTwoPolicyFixture(seed) {
  let s = createDraftedYear1(
    seed,
    { p1: 9, p2: 10, p3: 11, p4: 13 },
    {
      p1: 'media_mogul',
      p2: 'banker',
      p3: 'politician',
      p4: 'builder',
    },
  );
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 14, primaryBid: 320 });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p4');
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 510 });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  const eff = getEffectiveConstructionCost(s, s.tiles[9], 'upgrade', undefined, 'p1', s.config);
  assert.equal(eff.ok, true);
  return { state: s, upgradeCost: eff.cost };
}

async function snap(page, filename) {
  if (!captureDir) return;
  await page.screenshot({ path: resolve(captureDir, filename), fullPage: false });
}

async function openSeat(t, state, seatId, opts = {}) {
  const locale = opts.locale ?? 'en';
  const viewport = opts.viewport ?? { width: 1280, height: 860 };
  const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(state)));
  if (store.getViewerPayload(gameId, seatId).clock.stage === 'phase1_decrees') {
    assert.equal(store.advanceStage(gameId, { force: true }).ok, true);
  }
  const ctx = await browser.newContext({
    viewport,
    locale: locale === 'vi' ? 'vi-VN' : 'en-US',
    reducedMotion: 'reduce',
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await ctx.close().catch(() => {});
  };
  t.after(close);
  const page = await ctx.newPage();
  page.setDefaultTimeout(35000);

  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text();
      if (!useWebgl && txt.includes('THREE.WebGLRenderer:')) return;
      errors.push(txt);
    }
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(server.url);
  await page.locator(`.session-seat-select[data-game-id="${gameId}"]`).selectOption(seatId);
  await page.locator(`.w9-locale-btn[data-locale="${locale}"]`).first().click();
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  return { page, gameId, close, assertClean: () => assert.deepEqual(errors, []) };
}

test('W10-R5-UI-1: Y4 insurance fixture control tie vs +1 flip (outgoing VI, incoming EN after repay 75, surviving sealed bid, 360px mobile VI, buyer privacy)', async (t) => {
  const { state: y4Base, upgradeCost } = buildUpgradeableTwoPolicyFixture('w10-r5-ui-y4');
  const newestPolId = y4Base.insurancePolicies.filter((p) => p.playerId === 'p1')[1].id;
  const half = Math.floor(y4Base.tiles[9].shares.p1 / 2);
  const inflated = 5 + upgradeCost;

  const sUpgrade = mustApply(y4Base, {
    type: 'submit_construction',
    playerId: 'p1',
    tileIndex: 9,
    action: 'upgrade',
  });

  // 1) Outgoing VI desktop: first control tie (half shares -> build survives), then control flip (half + 1 -> cancelled)
  {
    const { page, close, assertClean } = await openSeat(t, sUpgrade, 'p1', { locale: 'vi' });
    try {
      await page.locator('#btn-open-actions').click();
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      await page.locator('#trade-counterparty').selectOption('p2');
      await page.locator('#trade-role').selectOption('sell');
      await page.locator('#trade-tile').selectOption('9');
      await page.locator('#trade-shares').fill(String(half));
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill('5');
      await page.locator('[data-action="preview-propose-trade"]').click();
      await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').waitFor();
      const tieText = await page.locator('#preview-body').innerText();
      // Control retained: net = +5 + 80 - upgradeCost, zero cancelled order note
      assert.equal(await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').count(), 0);
      assert.ok(tieText.includes('+$5'), `Expected +$5 sale proceeds on tie: ${tieText}`);
      assert.ok(tieText.includes('+$80'), `Expected +$80 insurance refund on tie: ${tieText}`);
      assert.ok(tieText.includes(`-$${upgradeCost}`), `Expected -$${upgradeCost} surviving order on tie: ${tieText}`);

      // Now increase by 1 share (half + 1) -> control flips, order cancelled, +$85 = $5 sale + $80 refund!
      await page.locator('#trade-shares').fill(String(half + 1));
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill('5');
      await page.locator('[data-action="preview-propose-trade"]').click();
      await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').waitFor();
      const flipText = await page.locator('#preview-body').innerText();
      assert.ok(flipText.includes('+$85'), `Expected +$85 net inflow: ${flipText}`);
      assert.ok(flipText.includes('$5 tiền bán cổ phần'), `Expected exact $5 sale proceeds: ${flipText}`);
      assert.ok(flipText.includes('$80'), `Expected $80 refund: ${flipText}`);
      assert.equal(flipText.includes(`$${inflated}`), false, `Must never show inflated $${inflated}: ${flipText}`);
      assert.ok(flipText.includes(`$${upgradeCost}`) && flipText.includes('1 AP'), `Expected separate cancellation note: ${flipText}`);
      await snap(page, '01-r5-control-flip-outgoing-vi.png');
      assertClean();
    } finally {
      await close();
    }
  }

  // 2) Repay 75 first -> incoming offer for half + 1 shares ($5, EN desktop) + viewer switch buyer privacy
  const sRepay75 = mustApply(y4Base, { type: 'bank_repay', playerId: 'p1', amount: 75 });
  const sRepay75Upg = mustApply(sRepay75, {
    type: 'submit_construction',
    playerId: 'p1',
    tileIndex: 9,
    action: 'upgrade',
  });
  const sIncoming = mustApply(sRepay75Upg, {
    type: 'propose_direct_trade',
    proposerId: 'p2',
    counterpartyId: 'p1',
    sellerId: 'p1',
    buyerId: 'p2',
    tileIndex: 9,
    shareAmount: half + 1,
    cashPrice: 5,
  });
  const incomingId = sIncoming.directTradeOffers.at(-1).id;
  {
    const { page, close, assertClean } = await openSeat(t, sIncoming, 'p1', { locale: 'en' });
    try {
      await page.locator('#btn-open-actions').click();
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      await page.locator(`[data-action="preview-accept-trade"][data-offer-id="${incomingId}"]`).click();
      await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').waitFor();
      await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').waitFor();
      const incText = await page.locator('#preview-body').innerText();
      assert.ok(incText.includes('+$85'), `Expected +$85 net: ${incText}`);
      assert.ok(incText.includes('+$5 share sale proceeds'), `Expected +$5 sale proceeds: ${incText}`);
      assert.ok(incText.includes('+$80 already-pending Phase 2 lock insurance refund'), `Expected already-pending $80 refund: ${incText}`);
      assert.equal(incText.includes(`$${inflated}`), false, `Must never show inflated $${inflated}: ${incText}`);
      assert.ok(incText.includes(`$${upgradeCost}`) && incText.includes('1 AP'), `Expected separate cancellation note: ${incText}`);
      await snap(page, '02-r5-repay75-control-flip-incoming-en.png');

      // Switch to buyer p2 -> zero private cancellation or insurance leak!
      await page.locator('#btn-close-actions-drawer').click();
      await page.locator('#btn-open-menu').click();
      await page.locator('#w9-sheet button[data-w9-act="switch-hotseat"][data-pid="p2"]').click();
      await page.locator('#btn-reveal-curtain').click();
      await page.locator('#game-view:not(.hidden)').waitFor();
      const p2Dom = await page.locator('#game-view').innerText();
      assert.equal(p2Dom.includes(newestPolId), false);
      assert.equal(await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').count(), 0);
      assertClean();
    } finally {
      await close();
    }
  }

  // 3) Unaffected sealed bid alongside displaced upgrade (EN desktop)
  const bidTile = y4Base.tiles.find((tl) => tl.kind === 'buildable' && tl.ownerCEO === null);
  const minBid = Math.floor((bidTile.basePrice * 80) / 100);
  const sWithBidAndUpg = mustApply(sUpgrade, {
    type: 'submit_sealed_bid',
    playerId: 'p1',
    primaryTile: bidTile.index,
    primaryBid: minBid,
  });
  {
    const { page, close, assertClean } = await openSeat(t, sWithBidAndUpg, 'p1', { locale: 'en' });
    try {
      await page.locator('#btn-open-actions').click();
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      await page.locator('#trade-counterparty').selectOption('p2');
      await page.locator('#trade-role').selectOption('sell');
      await page.locator('#trade-tile').selectOption('9');
      await page.locator('#trade-shares').fill(String(half + 1));
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill('5');
      await page.locator('[data-action="preview-propose-trade"]').click();
      await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').waitFor();
      const mixedText = await page.locator('#preview-body').innerText();
      assert.ok(mixedText.includes('+$5 share sale proceeds'), `Expected +$5 sale proceeds: ${mixedText}`);
      assert.ok(mixedText.includes('+$80'), `Expected +$80 insurance refund: ${mixedText}`);
      assert.ok(mixedText.includes(`-$${minBid} from surviving pending orders`), `Expected -$${minBid} surviving bid: ${mixedText}`);
      assert.equal(mixedText.includes(`$${inflated}`), false, `Must never show inflated $${inflated}: ${mixedText}`);
      await snap(page, '03-r5-control-flip-with-surviving-bid-en.png');
      assertClean();
    } finally {
      await close();
    }
  }

  // 4) Narrow phone 360x780 VI control flip -> zero horizontal overflow and crisp layout
  {
    const { page: mob, close, assertClean } = await openSeat(t, sUpgrade, 'p1', {
      locale: 'vi',
      viewport: { width: 360, height: 780 },
    });
    try {
      await mob.locator('#btn-open-actions').click();
      await mob.locator('.desk-tab[data-tab="contracts"]').click();
      await mob.locator('#trade-counterparty').selectOption('p2');
      await mob.locator('#trade-role').selectOption('sell');
      await mob.locator('#trade-tile').selectOption('9');
      await mob.locator('#trade-shares').fill(String(half + 1));
      await mob.locator('#trade-shares').blur();
      await mob.locator('#trade-price').fill('5');
      await mob.locator('[data-action="preview-propose-trade"]').click();
      await mob.locator('#preview-body [data-w10-cancelled-orders-note="1"]').waitFor();
      const mobText = await mob.locator('#preview-body').innerText();
      assert.ok(mobText.includes('+$85') && mobText.includes('$5 tiền bán cổ phần'));
      assert.equal(mobText.includes(`$${inflated}`), false);
      const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, 'Expected zero horizontal overflow on 360x780 mobile VI');
      await mob.locator('#preview-panel').scrollIntoViewIfNeeded();
      await snap(mob, '05-r5-control-flip-mobile-360-vi.png');
      assertClean();
    } finally {
      await close();
    }
  }
});

test('W10-R5-UI-2: Y1 no-insurance control — 5,000 tie preserves build vs 5,001 flip cancels build and displays exact $200 sale proceeds', async (t) => {
  const y1Base = createDraftedYear1(
    'w10-r5-ui-y1',
    { p1: 1, p2: 2, p3: 9, p4: 10 },
    { p1: 'builder', p2: 'banker', p3: 'infrastructure_king', p4: 'politician' },
  );
  const eff = getEffectiveConstructionCost(y1Base, y1Base.tiles[1], 'build', 'C', 'p1', y1Base.config);
  assert.equal(eff.ok, true);
  const buildCost = eff.cost;
  const inflated = 200 + buildCost;
  const y1WithBuild = mustApply(y1Base, {
    type: 'submit_construction',
    playerId: 'p1',
    tileIndex: 1,
    action: 'build',
    buildingType: 'C',
  });

  const { page, close, assertClean } = await openSeat(t, y1WithBuild, 'p1', { locale: 'en' });
  try {
    await page.locator('#btn-open-actions').click();
    await page.locator('.desk-tab[data-tab="contracts"]').click();
    await page.locator('#trade-counterparty').selectOption('p2');
    await page.locator('#trade-role').selectOption('sell');
    await page.locator('#trade-tile').selectOption('1');

    // Control tie (5,000 shares, $200): build survives -> net = 200 - buildCost, zero cancellation box
    await page.locator('#trade-shares').fill('5000');
    await page.locator('#trade-shares').blur();
    await page.locator('#trade-price').fill('200');
    await page.locator('[data-action="preview-propose-trade"]').click();
    await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').waitFor();
    const tieText = await page.locator('#preview-body').innerText();
    assert.equal(await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').count(), 0);
    assert.ok(tieText.includes('+$200 share sale proceeds'), `Expected +$200 sale proceeds: ${tieText}`);
    assert.ok(tieText.includes(`-$${buildCost} from surviving pending orders`), `Expected surviving build cost: ${tieText}`);

    // Control flip (5,001 shares, $200): build cancelled -> exact +$200 sale proceeds, NEVER inflated!
    await page.locator('#trade-shares').fill('5001');
    await page.locator('#trade-shares').blur();
    await page.locator('#trade-price').fill('200');
    await page.locator('[data-action="preview-propose-trade"]').click();
    await page.locator('#preview-body [data-w10-cancelled-orders-note="1"]').waitFor();
    const flipText = await page.locator('#preview-body').innerText();
    assert.ok(flipText.includes('+$200'), `Expected +$200 inflow: ${flipText}`);
    assert.ok(flipText.includes('+$200 from share sale proceeds'), `Expected exact $200 sale proceeds: ${flipText}`);
    assert.equal(flipText.includes(`$${inflated}`), false, `Must never show inflated $${inflated}: ${flipText}`);
    assert.ok(flipText.includes(`$${buildCost}`) && flipText.includes('1 AP'), `Expected separate cancellation note: ${flipText}`);
    await snap(page, '04-r5-y1-no-insurance-control-flip-en.png');
    assertClean();
  } finally {
    await close();
  }
});
