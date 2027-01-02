// Permanent real-browser Edge regression suite for Wave 10 Revision 4 (W10-R3a).
// Self-contained legal engine commands from Year 0; zero imports from `reviews/`.
// Supports both SwiftShader WebGL 2 (default / R4_WEBGL=1) and non-WebGL fallback (R4_WEBGL=0).
// Optional screenshot capture: CAPTURE_R4_SCREENSHOTS=1 -> deliveries/10-r4-screenshots/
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
  serializeReplayBundle,
} from '../engine/index.ts';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
const useWebgl = process.env.R4_WEBGL !== '0';
const captureDir = process.env.CAPTURE_R4_SCREENSHOTS
  ? resolve(fileURLToPath(new URL('../deliveries/10-r4-screenshots', import.meta.url)))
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

/**
 * Pure legal 4-year fixture: p1 holds #9 C3 (Book $960) + #14 C2 (Book $750) + $300 bank debt
 * => exact $2,010 exposure (capacity 2) and 2 active policies (`ins-y4-p0-0`, `ins-y4-p0-1`),
 * each paying $100 premium -> $80 refund at 80% cancellation.
 */
function buildTwoPolicyFixture(seed) {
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
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p4');
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 300 });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  return s;
}

function getLedgerRefundTotal(state, year, playerId) {
  return state.ledger
    .filter((e) => e.year === year && e.playerId === playerId && e.kind === 'insurance_cancelled_refund')
    .reduce((sum, e) => sum + e.cashDelta, 0);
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

async function openDemolishForecastForTile(page, tileIdx) {
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="open-plots"]').click();
  await page.locator(`#w9-sheet button[data-w9-act="inspect-from-modal"][data-tile="${tileIdx}"]`).click();
  await page.locator('#w9-sheet button[data-w9-act="quick-trade"]').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="tile"]').click();
  await page.locator('#input-build-action').selectOption('demolish');
  await page.locator('[data-action="preview-build"]').click();
  await page.locator('#preview-panel:not(.hidden)').waitFor();
  await page.locator('#preview-body [data-w10-post-step2-insurance-note="1"]').waitFor();
}

test('W10-R4-UI-1: Repayment boundary ($10 / $11 / $75) -> separate demolition forecast in EN, VI desktop, 360px mobile, page refresh, and viewer switch', async (t) => {
  const base = buildTwoPolicyFixture('w10-r4-ui-boundary');
  const newestPolId = base.insurancePolicies.filter((p) => p.playerId === 'p1')[1].id;
  const demCmd = { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'demolish' };

  // 1) Repay $10 (EN): exposure $2,000, capacity 2, $0 current refund, future $1,040
  const s10 = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 10 });
  assert.equal(getLedgerRefundTotal(mustApply(mustApply(s10, demCmd), { type: 'settle_year' }), 4, 'p1'), 0);
  {
    const { page, close, assertClean } = await openSeat(t, s10, 'p1', { locale: 'en' });
    try {
      await openDemolishForecastForTile(page, 9);
      const bodyText = await page.locator('#preview-body').innerText();
      assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').count(), 0);
      assert.match(bodyText, /\$0 current refund/i);
      assert.match(bodyText, /\$2,000/);
      assert.match(bodyText, /\$1,040/);
      assert.equal(bodyText.includes(newestPolId), false);
      await snap(page, '01-r4-repay10-demolish-en.png');
      assertClean();
    } finally {
      await close();
    }
  }

  // 2) Repay $11 (EN): exposure $1,999, capacity 1, $80 already-pending refund, demolition adds $0, future $1,039
  const s11 = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 11 });
  assert.equal(getLedgerRefundTotal(mustApply(mustApply(s11, demCmd), { type: 'settle_year' }), 4, 'p1'), 80);
  {
    const { page, gameId, close, assertClean } = await openSeat(t, s11, 'p1', { locale: 'en' });
    try {
      await openDemolishForecastForTile(page, 9);
      const bodyText = await page.locator('#preview-body').innerText();
      const noteText = await page.locator('#preview-body [data-w10-post-step2-insurance-note="1"]').innerText();
      assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').count(), 1);
      assert.equal(await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').count(), 1);
      assert.ok(bodyText.includes(newestPolId) && bodyText.includes('$80'));
      assert.match(bodyText, /\$1,999/);
      assert.match(bodyText, /\$1,039/);
      assert.doesNotMatch(noteText, /\$0 current refund/i);
      assert.doesNotMatch(bodyText, /sale proceeds or loan/i);
      assert.doesNotMatch(bodyText, /conditional seller insurance risk|unsigned offers|capacity drops 1 → 1/i);
      await snap(page, '02-r4-repay11-demolish-en.png');

      // Also verify Banking tab live repayment input ($50) does NOT display bogus "capacity from 1 to 1".
      await page.locator('.desk-tab[data-tab="finance"]').click();
      await page.locator('#bank-amount').fill('50');
      const bankText = await page.locator('#banking-panel').innerText();
      assert.doesNotMatch(bankText, /capacity from 1 to 1/i);
      assert.match(bankText, /adds \$0/i);

      // Refresh (full page reload) -> re-open seat -> re-preview -> consistent result preserved!
      await page.reload();
      await page.locator(`.session-seat-select[data-game-id="${gameId}"]`).selectOption('p1');
      await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
      await page.locator('#btn-reveal-curtain').click();
      await page.locator('#game-view:not(.hidden)').waitFor();
      await openDemolishForecastForTile(page, 9);
      const refreshedText = await page.locator('#preview-body').innerText();
      assert.ok(refreshedText.includes(newestPolId) && refreshedText.includes('$80'));
      assert.doesNotMatch(refreshedText, /sale proceeds or loan|conditional seller insurance risk|capacity drops 1 → 1/i);

      // Viewer switch p1 -> p2 via hotseat switcher: zero private insurance leak transfers to p2!
      await page.locator('#btn-close-actions-drawer').click();
      await page.locator('#btn-open-menu').click();
      await page.locator('#w9-sheet button[data-w9-act="switch-hotseat"][data-pid="p2"]').click();
      await page.locator('#btn-reveal-curtain').click();
      await page.locator('#game-view:not(.hidden)').waitFor();
      const p2FullDom = await page.locator('#game-view').innerText();
      assert.equal(p2FullDom.includes(newestPolId), false, 'p2 must never see p1 private insurance policy ID');
      assert.equal(await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
      assertClean();
    } finally {
      await close();
    }
  }

  // 3) Repay $75 (VI desktop + 360x780 narrow mobile): exposure $1,935, capacity 1, $80 pending refund, future $975
  const s75 = mustApply(base, { type: 'bank_repay', playerId: 'p1', amount: 75 });
  assert.equal(getLedgerRefundTotal(mustApply(mustApply(s75, demCmd), { type: 'settle_year' }), 4, 'p1'), 80);
  {
    const { page, close, assertClean } = await openSeat(t, s75, 'p1', { locale: 'vi' });
    try {
      await openDemolishForecastForTile(page, 9);
      const viText = await page.locator('#preview-body').innerText();
      const viNote = await page.locator('#preview-body [data-w10-post-step2-insurance-note="1"]').innerText();
      assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').count(), 1);
      assert.ok(viText.includes(newestPolId) && viText.includes('$80'));
      assert.match(viText, /\$1\.935/);
      assert.match(viText, /\$975/);
      assert.doesNotMatch(viNote, /hoàn phí hiện tại \$0|với hoàn phí \$0/i);
      assert.doesNotMatch(viText, /từ bán cổ phần hoặc vay/i);
      assert.doesNotMatch(viText, /rủi ro bảo hiểm bên bán|hạn mức giảm 1 → 1/i);
      await snap(page, '03-r4-repay75-demolish-vi.png');
      assertClean();
    } finally {
      await close();
    }
  }
  {
    const { page: mob, close, assertClean: mobClean } = await openSeat(t, s75, 'p1', {
      locale: 'vi',
      viewport: { width: 360, height: 780 },
    });
    try {
      await openDemolishForecastForTile(mob, 9);
      const mobText = await mob.locator('#preview-body').innerText();
      assert.ok(mobText.includes(newestPolId) && mobText.includes('$80'));
      assert.doesNotMatch(mobText, /từ bán cổ phần hoặc vay|rủi ro bảo hiểm bên bán|hạn mức giảm 1 → 1/i);
      const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false, 'Expected zero horizontal overflow at 360x780 mobile VI');
      await mob.locator('#preview-panel').scrollIntoViewIfNeeded();
      await snap(mob, '04-r4-repay75-demolish-mobile-360-vi.png');
      mobClean();
    } finally {
      await close();
    }
  }
});

test('W10-R4-UI-2: Standalone demolition, real 5,000-share sale (with buyer privacy), and concurrent pending sealed-bid breakdown', async (t) => {
  const base = buildTwoPolicyFixture('w10-r4-ui-sale-and-pending');
  const newestPolId = base.insurancePolicies.filter((p) => p.playerId === 'p1')[1].id;

  // 1) Standalone demolition (no prior repay, EN) + actual 5,000-share sale for $200 (EN)
  {
    const { page, close, assertClean } = await openSeat(t, base, 'p1', { locale: 'en' });
    try {
      await openDemolishForecastForTile(page, 9);
      const standaloneText = await page.locator('#preview-body').innerText();
      assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
      assert.equal(await page.locator('#preview-body [data-w10-pending-lock-insurance-info="1"]').count(), 0);
      assert.match(standaloneText, /\$0 current refund/i);
      assert.match(standaloneText, /\$2,010/);
      assert.match(standaloneText, /\$1,050/);

      // Real 5,000-share sale on #9 for $200 (5,000/24,000 of $960 Book = $200) -> exposure $2,010 -> $1,810, cap 2 -> 1, $80 refund + $200 sale = +$280!
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      await page.locator('#trade-counterparty').selectOption('p2');
      await page.locator('#trade-role').selectOption('sell');
      await page.locator('#trade-tile').selectOption('9');
      await page.locator('#trade-shares').fill('5000');
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill('200');
      await page.locator('[data-action="preview-propose-trade"]').click();
      await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').waitFor();
      const saleText = await page.locator('#preview-body').innerText();
      assert.match(saleText, /Conditional Seller Insurance Risk/i);
      assert.match(saleText, /\$2,010 → \$1,810/);
      assert.match(saleText, /2 → 1/);
      assert.ok(saleText.includes(newestPolId) && saleText.includes('$80'));
      assert.match(saleText, /\+\$280/);
      assert.match(saleText, /\$200 in share sale proceeds/i);
      assert.match(saleText, /\$80 in Phase 2 lock insurance cancellation refund/i);
      await snap(page, '05-r4-seller-5000-sale-mixed-inflow-en.png');

      // Submit the 5,000-share offer, switch to buyer p2, confirm p2 sees offer with ZERO seller insurance warning!
      await page.locator('[data-action="propose-trade"]').click();
      await page.locator('#btn-close-actions-drawer').click();
      await page.locator('#btn-open-menu').click();
      await page.locator('#w9-sheet button[data-w9-act="switch-hotseat"][data-pid="p2"]').click();
      await page.locator('#btn-reveal-curtain').click();
      await page.locator('#game-view:not(.hidden)').waitFor();
      await page.locator('#btn-open-actions').click();
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      const p2ContractsText = await page.locator('#tab-contracts').innerText();
      assert.match(p2ContractsText, /5,000/);
      assert.equal(p2ContractsText.includes(newestPolId), false);
      assert.equal(await page.locator('#tab-contracts [data-w10-seller-insurance-warn="1"]').count(), 0);
      assertClean();
    } finally {
      await close();
    }
  }

  // 2) Concurrent pending sealed bid + real 5,000-share sale ($200): decomposes all 3 parts cleanly!
  const bidPlot = base.tiles.find((tl) => tl.kind === 'buildable' && tl.ownerCEO === null);
  const minBid = Math.floor((bidPlot.basePrice * 80) / 100);
  const sWithBid = mustApply(base, {
    type: 'submit_sealed_bid',
    playerId: 'p1',
    primaryTile: bidPlot.index,
    primaryBid: minBid,
  });
  {
    const { page, close, assertClean } = await openSeat(t, sWithBid, 'p1', { locale: 'en' });
    try {
      await page.locator('#btn-open-actions').click();
      await page.locator('.desk-tab[data-tab="contracts"]').click();
      await page.locator('#trade-counterparty').selectOption('p2');
      await page.locator('#trade-role').selectOption('sell');
      await page.locator('#trade-tile').selectOption('9');
      await page.locator('#trade-shares').fill('5000');
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill('200');
      await page.locator('[data-action="preview-propose-trade"]').click();
      await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').waitFor();
      const breakdownText = await page.locator('#preview-body [data-w10-cash-inflow-note="1"]').innerText();
      // Must show exact +$200 share sale proceeds, exact +$80 insurance refund, and exact -minBid other pending orders!
      assert.ok(breakdownText.includes('+$200'), `expected +$200 sale proceeds in: ${breakdownText}`);
      assert.ok(breakdownText.includes('+$80'), `expected +$80 insurance refund in: ${breakdownText}`);
      assert.ok(breakdownText.includes(`-$${minBid}`), `expected -$${minBid} other pending orders in: ${breakdownText}`);
      assertClean();
    } finally {
      await close();
    }
  }
});
