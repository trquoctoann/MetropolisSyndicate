// Permanent real-browser Edge regression suite for Wave 10 Revision 3 (W10-R2a through W10-R2c & Lobby seat selection).
// Kept separate from dependency-free `npm test` so Playwright remains external/optional.
// Zero imports from `reviews/`; uses 100% legal engine commands from Year 0.
// Supports both SwiftShader WebGL 2 (default / R3_WEBGL=1) and non-WebGL fallback (R3_WEBGL=0).
// Optional screenshot capture: CAPTURE_R3_SCREENSHOTS=1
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
  computeTileBookValue,
  createGame,
  createReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getFreeCash,
  serializeReplayBundle,
} from '../engine/index.ts';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
const useWebgl = process.env.R3_WEBGL !== '0';
const captureDir = process.env.CAPTURE_R3_SCREENSHOTS
  ? resolve(fileURLToPath(new URL('../deliveries/10-r3-screenshots', import.meta.url)))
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
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);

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
  // Switch locale AFTER selecting seat to confirm Lobby preserves selected seat across re-render!
  await page.locator(`.w9-locale-btn[data-locale="${locale}"]`).first().click();
  assert.equal(
    await page.locator(`.session-seat-select[data-game-id="${gameId}"]`).inputValue(),
    seatId,
    'Lobby locale switch must preserve selected hotseat seat',
  );
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  return { page, gameId, assertClean: () => assert.deepEqual(errors, []) };
}

test('W10-R3-UI-1 (W10-R2a): Demolition preview shows $0 current lock refund & separate Post-Step-2 note in EN & VI, while direct sale still warns seller privately', async (t) => {
  let s = createDraftedYear1('w10-r3-ui-r2a', { p1: 9, p2: 10, p3: 11, p4: 13 }, {
    p1: 'media_mogul',
    p2: 'banker',
    p3: 'politician',
    p4: 'builder',
  });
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
  const newestPol = s.insurancePolicies[1];
  const expectedRefund = Math.floor((newestPol.premiumPaid * 80) / 100);

  const { page, assertClean } = await openSeat(t, s, 'p1', { locale: 'en' });
  // Select tile #9 via All Plots -> Inspector, then preview Demolish in Actions Drawer
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="open-plots"]').click();
  await page.locator('#w9-sheet button[data-w9-act="inspect-from-modal"][data-tile="9"]').click();
  await page.locator('#w9-sheet button[data-w9-act="quick-cobuild"], #w9-sheet button[data-w9-act="quick-trade"]').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="tile"]').click();
  await page.locator('#input-build-action').selectOption('demolish');
  await page.locator('[data-action="preview-build"]').click();
  await page.locator('#preview-panel:not(.hidden)').waitFor();

  // MUST show Post-Step-2 exposure note with $0 current refund and ZERO current-lock cancellation warning!
  assert.equal(await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').count(), 0);
  await page.locator('#preview-body [data-w10-post-step2-insurance-note="1"]').waitFor();
  const demEnText = await page.locator('#preview-body').innerText();
  assert.match(demEnText, /\$0 current refund/i);
  assert.match(demEnText, /\$2,010/);
  assert.match(demEnText, /\$1,050/);
  await snap(page, '01-r3-demolish-zero-lock-refund-en.png');

  // Switch to VI and verify localized Post-Step-2 note after fresh preview
  await page.locator('#btn-close-actions-drawer').click();
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="set-locale"][data-locale="vi"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="tile"]').click();
  await page.locator('#input-build-action').selectOption('demolish');
  await page.locator('[data-action="preview-build"]').click();
  await page.locator('#preview-body [data-w10-post-step2-insurance-note="1"]').waitFor();
  const demViText = await page.locator('#preview-body').innerText();
  assert.match(demViText, /hoàn phí \$0|Hoàn phí hiện tại \$0/i);
  await snap(page, '01b-r3-demolish-zero-lock-refund-vi.png');

  // Contrast with Direct Share Sale before lock -> real seller lock refund warning ($80) STILL triggers!
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  await page.locator('#trade-counterparty').selectOption('p2');
  await page.locator('#trade-role').selectOption('sell');
  await page.locator('#trade-tile').selectOption('9');
  await page.locator('#trade-shares').fill('2500');
  await page.locator('#trade-price').fill('10');
  await page.locator('[data-action="preview-propose-trade"]').click();
  await page.locator('#preview-body [data-w10-seller-insurance-warn="1"]').waitFor();
  const saleText = await page.locator('#preview-body').innerText();
  assert.ok(saleText.includes(newestPol.id) && saleText.includes(`$${expectedRefund}`));
  assertClean();
});

test('W10-R3-UI-2 (W10-R2b): Year 1 Banker loan card displays 3×$30 = +$90 / -$90 gross interest separate from $300 principal in EN & VI and opens editable draft', async (t) => {
  const y1 = createDraftedYear1('w10-r3-r2b-loan', { p1: 1, p2: 2, p3: 9, p4: 10 }, {
    p1: 'builder',
    p2: 'banker',
    p3: 'infrastructure_king',
    p4: 'politician',
  });

  const { page, assertClean } = await openSeat(t, y1, 'p2', { locale: 'en' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  const card = page.locator('#negotiation-suggestion-panel:not(.hidden)');
  await card.waitFor();
  const enText = await card.innerText();
  assert.match(enText, /3× \$30\/yr/);
  assert.match(enText, /\+\$90/);
  assert.match(enText, /-\$90/);
  assert.match(enText, /\$300/);
  assert.match(enText, /excludes conditional Banker\/objective bonuses/i);
  await snap(page, '02-r3-loan-3-charges-en.png');

  // Open editable draft and confirm exact form fields remain editable
  await card.locator('[data-action="apply-negotiation-suggestion"]').click();
  assert.equal(await page.locator('#p2p-principal').inputValue(), '300');
  assert.equal(await page.locator('#p2p-rate').inputValue(), '10');
  assert.equal(await page.locator('#p2p-maturity').inputValue(), '3');
  assert.equal(await page.locator('#p2p-collat-shares').inputValue(), '2500');
  await page.locator('#p2p-principal').fill('320');
  assert.equal(await page.locator('#p2p-principal').inputValue(), '320');

  // Verify Vietnamese loan card rendering too
  await page.locator('#btn-close-actions-drawer').click();
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="set-locale"][data-locale="vi"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  await card.waitFor();
  const viText = await card.innerText();
  assert.match(viText, /3 kỳ × \$30\/năm/);
  assert.match(viText, /\+\$90/);
  assert.match(viText, /-\$90/);
  assert.match(viText, /\$300/);
  await card.scrollIntoViewIfNeeded();
  await snap(page, '02b-r3-loan-3-charges-vi.png');
  assertClean();
});

test('W10-R3-UI-3 (W10-R2c): Partial co-investment card matches real engine share/Book/operating deltas in VI desktop & 360px EN mobile and opens editable draft', async (t) => {
  let s = createDraftedYear1('w10-r3-ui-r2c', { p1: 1, p2: 2, p3: 9, p4: 10 }, {
    p1: 'builder',
    p2: 'banker',
    p3: 'infrastructure_king',
    p4: 'politician',
  });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);
  const maxD = Math.floor((computeTileBookValue(s.tiles[1], s.config) * 70) / 100);
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: maxD });
  const bidAmt = getFreeCash(s.players.p1) - 80;
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 7, primaryBid: bidAmt });

  // Compute actual expected deltas from real WITH vs WITHOUT settlement to assert exact UI parity
  const offered = mustApply(s, {
    type: 'propose_conditional_construction',
    proposerId: 'p1',
    counterpartyId: 'p2',
    builderPlayerId: 'p1',
    funderPlayerId: 'p2',
    tileIndex: 1,
    action: 'upgrade',
    funderContribution: 50,
  });
  const signed = mustApply(offered, {
    type: 'accept_conditional_construction',
    playerId: 'p2',
    offerId: offered.conditionalConstructionOffers.at(-1).id,
  });
  const baseEnd = mustApply(s, { type: 'settle_year' });
  const dealEnd = mustApply(signed, { type: 'settle_year' });
  const bookShare = (st, pid) => {
    const tl = st.tiles[1];
    const sh = tl.shares[pid] ?? 0;
    const tb = Math.floor((computeTileBookValue(tl, st.config) * 60) / 100);
    return Math.floor((tb * sh) / tl.totalShares);
  };
  const expP1 =
    (dealEnd.lastMarketReport.playerCashDeltas.p1 ?? 0) -
    (baseEnd.lastMarketReport.playerCashDeltas.p1 ?? 0) +
    (bookShare(dealEnd, 'p1') - bookShare(baseEnd, 'p1')) -
    70;
  const expP2 =
    (dealEnd.lastMarketReport.playerCashDeltas.p2 ?? 0) -
    (baseEnd.lastMarketReport.playerCashDeltas.p2 ?? 0) +
    (bookShare(dealEnd, 'p2') - bookShare(baseEnd, 'p2')) -
    50;

  // Desktop VI verification + editable draft check
  const { page, assertClean } = await openSeat(t, s, 'p1', { locale: 'vi' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  const card = page.locator('#negotiation-suggestion-panel:not(.hidden)');
  await card.waitFor();
  const viText = await card.innerText();
  assert.ok(viText.includes('$70') && viText.includes('$50'));
  assert.ok(viText.includes(String(Math.abs(expP1))) && viText.includes(String(Math.abs(expP2))));
  await snap(page, '03-r3-cobuild-exact-vi.png');
  await card.locator('[data-action="apply-negotiation-suggestion"]').click();
  assert.equal(await page.locator('#contract-tile').inputValue(), '1');
  assert.equal(await page.locator('#contract-funder-amount').inputValue(), '50');
  assertClean();

  // Mobile 360×780 EN verification + zero horizontal overflow
  const { page: mob, assertClean: mobClean } = await openSeat(t, s, 'p1', {
    locale: 'en',
    viewport: { width: 360, height: 780 },
  });
  await mob.locator('#btn-open-actions').click();
  await mob.locator('.desk-tab[data-tab="contracts"]').click();
  const mobCard = mob.locator('#negotiation-suggestion-panel:not(.hidden)');
  await mobCard.waitFor();
  const mobText = await mobCard.innerText();
  assert.ok(mobText.includes('$70') && mobText.includes('$50'));
  const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'Expected zero horizontal overflow at 360x780 mobile');
  await mobCard.scrollIntoViewIfNeeded();
  await snap(mob, '04-r3-cobuild-mobile-360-en.png');
  mobClean();
});
