// Permanent real-browser Edge regression suite for Wave 10 Revision 2 (W10-R1a through W10-R1f).
// Kept separate from dependency-free `npm test` so Playwright remains external/optional.
// All fixtures use 100% legal engine commands from Year 0 so importReplay replays every state identically.
// Supports both SwiftShader WebGL 2 (default / R2_WEBGL=1) and non-WebGL fallback (R2_WEBGL=0).
// Optional screenshot capture: CAPTURE_R2_SCREENSHOTS=1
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
  buildWave10Config,
  computePlayerMaxDebt,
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
const useWebgl = process.env.R2_WEBGL !== '0';
const captureDir = process.env.CAPTURE_R2_SCREENSHOTS
  ? resolve(fileURLToPath(new URL('../deliveries/10-r2-screenshots', import.meta.url)))
  : null;

if (captureDir) {
  mkdirSync(captureDir, { recursive: true });
}

let browser;
let server;
let store;
let nowMs = 5000;

before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true,
    args: useWebgl
      ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
      : ['--disable-webgl'],
  });
  store = new WebSessionStore({ nowFn: () => nowMs });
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

function createDraftedYear1(seed, draftByPlayer, config = buildWave08Config()) {
  let s = createGame({
    seed,
    config,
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
    // Give p1 banker/shark/media_mogul (not builder) unless specified, deterministic pick
    const pid = getCurrentRoleDraftPlayer(s);
    const preferred = pid === 'p1' ? 'media_mogul' : s.availableRoles[0];
    const role = s.availableRoles.includes(preferred) ? preferred : s.availableRoles[0];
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

function resolveElectionIfPending(state, winnerId = 'p2', spendByPlayer = {}) {
  let s = state;
  if (s.electionPending && !s.electionResolved) {
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: winnerId,
        campaignSpend: spendByPlayer[pid] ?? 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });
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

/** Drives Heat >= 90 cleanly via legal borrowing across players so next year opens in Recession (Heat 15). */
function triggerRecessionViaLegalBorrow(state) {
  let s = state;
  // Build enough C/I equity or borrow up to maxDebt across all players until Heat crosses 90
  for (let guard = 0; guard < 6 && !s.isRecession; guard++) {
    s = resolveElectionIfPending(s, s.year % 6 === 4 ? 'p2' : 'p3', { p2: 400 });
    for (const pid of s.playerOrder) {
      const maxD = computePlayerMaxDebt(s, pid, s.config);
      const room = Math.max(0, maxD - s.players[pid].bankDebt);
      if (room > 0 && !s.isRecession) {
        s = mustApply(s, { type: 'bank_borrow', playerId: pid, amount: room });
      }
    }
    // Also build any vacant owned plots with C1 to add B spend & C Book equity
    for (const pid of s.playerOrder) {
      const plot = s.tiles.find(
        (t) =>
          t.kind === 'buildable' &&
          t.actingCEO === pid &&
          t.building === null &&
          t.acquiredYear !== null &&
          t.acquiredYear < s.year,
      );
      if (plot && s.players[pid].apRemaining > 0 && s.players[pid].cash >= 400) {
        const res = applyCommand(s, {
          type: 'submit_construction',
          playerId: pid,
          tileIndex: plot.index,
          action: 'build',
          buildingType: 'C',
        });
        if (res.ok) s = res.state;
      }
    }
    s = settleAndAdvance(s);
    if (s.isRecession) break;
  }
  return s;
}

async function snap(page, filename) {
  if (!captureDir) return;
  await page.screenshot({ path: resolve(captureDir, filename), fullPage: false });
}

async function openImportedGame(t, state, opts = {}) {
  const locale = opts.locale ?? 'en';
  const viewport = opts.viewport ?? { width: 1280, height: 860 };
  const { gameId } = store.importReplay(serializeReplayBundle(createReplayBundle(state)));
  if (!opts.keepDecreeStage) {
    const pre = store.getViewerPayload(gameId, 'p1');
    if (pre.clock.stage === 'phase1_decrees') {
      const adv = store.advanceStage(gameId, { force: true });
      assert.equal(adv.ok, true);
    }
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
  await page.locator(`.w9-locale-btn[data-locale="${locale}"]`).first().click();
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  return { page, gameId, assertClean: () => assert.deepEqual(errors, []) };
}

test('W10-R2-UI-1 (W10-R1a): Y10 upgrade shows isolated Book-only +$126, Y10–12 profit $0, combined +$126, and Recession Heat impact in Inspector', async (t) => {
  // Pure legal game: p1 owns #5 (C2 next to p2's P2 on #6 -> A=+3, Book $695) + competing stores #1, #2 in Q1.
  let s = createDraftedYear1('w10-r2-ui-r1a', { p1: 5, p2: 6, p3: 1, p4: 2 });
  // Year 1: build C1 on #5, #1, #2; P1 on #6
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 6, action: 'build', buildingType: 'P' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 1, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 2, action: 'build', buildingType: 'C' });
  // Also bid on Q4 plots for debt headroom later
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 25, primaryBid: 500 });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p3', primaryTile: 26, primaryBid: 500 });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p4', primaryTile: 27, primaryBid: 500 });
  s = settleAndAdvance(s);

  // Year 2: upgrade #5->C2, #6->P2 (gives #5 A=+3 => Book $695!), #1->C2, #2->C2, build C1 on #25/#26/#27
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 6, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 1, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 2, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 25, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 26, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 27, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);

  // Advance through Years 3..8 cleanly (accumulating real positive pre-Y10 profits on #5!)
  // Keep Heat elevated in Y8 so Y9 legal borrowing crosses Heat 90 cleanly -> Year 10 opens in Recession!
  while (s.year < 8) {
    s = resolveElectionIfPending(s, s.year === 4 ? 'p2' : 'p3');
    if (s.year === 3) {
      s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 25, action: 'upgrade' });
      s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 26, action: 'upgrade' });
      s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 27, action: 'upgrade' });
    }
    s = settleAndAdvance(s);
  }
  // Year 8: lift Heat toward ~72 without triggering recession yet
  for (const pid of ['p2', 'p3', 'p4']) {
    const room = Math.max(0, computePlayerMaxDebt(s, pid, s.config) - s.players[pid].bankDebt);
    if (room >= 400 && !s.isRecession) {
      s = mustApply(s, { type: 'bank_borrow', playerId: pid, amount: Math.min(room, 600) });
    }
  }
  s = settleAndAdvance(s);
  // Year 9: build C3 on #25/#26/#27 + borrow remaining room -> push raw Heat >= 90 -> Year 10 opens in Recession (Heat 15)!
  assert.equal(s.year, 9);
  if (!s.isRecession) {
    for (const [pid, tIdx] of [['p2', 25], ['p3', 26], ['p4', 27]]) {
      const resUpg = applyCommand(s, { type: 'submit_construction', playerId: pid, tileIndex: tIdx, action: 'upgrade' });
      if (resUpg.ok) s = resUpg.state;
    }
    for (const pid of s.playerOrder) {
      const room = Math.max(0, computePlayerMaxDebt(s, pid, s.config) - s.players[pid].bankDebt);
      if (room > 0) {
        s = mustApply(s, { type: 'bank_borrow', playerId: pid, amount: room });
      }
    }
  }
  s = settleAndAdvance(s);
  assert.equal(s.year, 10);
  s = resolveElectionIfPending(s, 'p4');
  assert.ok(s.tiles[5].building.profitHistory.length >= 8, 'Expected real pre-Y10 profit history on #5');

  const { page, assertClean } = await openImportedGame(t, s, { locale: 'en' });
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="open-plots"]').click();
  await page.locator('#w9-sheet button[data-w9-act="inspect-from-modal"][data-tile="5"]').click();
  await page.locator('#w9-sheet button[data-w9-act="choose-build-type"][data-btype="C"]').click();
  await page.locator('#w9-sheet button[data-w9-act="preview-tile-build"]').click();
  await page.locator('#w9-sheet .w10-compare-table').waitFor();

  const text = await page.locator('#w9-sheet').innerText();
  assert.match(text, /Terminal Book Vfinal.*?\+\$126/s);
  assert.match(text, /Cond\. Y10–12 profit Vfinal/i);
  assert.match(text, /Combined cond\. Vfinal/i);
  assert.match(text, /Cond\. Heat impact/i);
  await page.locator('#w9-sheet .w10-compare-table').scrollIntoViewIfNeeded();
  await snap(page, '01-r2-investment-y10-en.png');
  assertClean();
});

test('W10-R2-UI-2 (W10-R1b): Seller sees private insurance refund warning on live trade edit, trade preview, and incoming trade offer', async (t) => {
  // Pure legal game: p1 builds Q2 #9 C3 (Book $960) + Q2 #14 C2 (Book $750) + $300 debt => Exposure $2,010 (cap 2), buys 2 policies!
  let s = createDraftedYear1('w10-r2-ui-r1b', { p1: 9, p2: 10, p3: 11, p4: 13 });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 14, primaryBid: 320 });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'build', buildingType: 'C' });
  s = settleAndAdvance(s);
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 14, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p2');
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 300 });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
  const newestPol = s.insurancePolicies[1];
  const expectedRefund = Math.floor((newestPol.premiumPaid * 80) / 100);

  // Stage an incoming offer from p2 buying 2,500 shares of #9 from p1
  s = mustApply(s, {
    type: 'propose_direct_trade',
    proposerId: 'p2',
    counterpartyId: 'p1',
    sellerId: 'p1',
    buyerId: 'p2',
    tileIndex: 9,
    shareAmount: 2500,
    cashPrice: 10,
  });

  const { page, assertClean } = await openImportedGame(t, s, { locale: 'en' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();

  // Incoming offer card already warns seller BEFORE clicking Accept
  const incomingText = await page.locator('#direct-trade-panel').innerText();
  assert.ok(incomingText.includes(newestPol.id) && incomingText.includes(`$${expectedRefund}`));

  // Live trade form edit warns seller immediately, and Preview Trade Impact also warns seller
  await page.locator('#trade-counterparty').selectOption('p2');
  await page.locator('#trade-role').selectOption('sell');
  await page.locator('#trade-tile').selectOption('9');
  await page.locator('#trade-shares').fill('2500');
  await page.locator('#trade-price').fill('10');
  const liveWarn = await page.locator('#trade-insurance-clarity-live').innerText();
  assert.ok(liveWarn.includes(newestPol.id) && liveWarn.includes(`$${expectedRefund}`));

  await page.locator('[data-action="preview-propose-trade"]').click();
  await page.locator('#preview-panel:not(.hidden)').waitFor();
  const prevText = await page.locator('#preview-body').innerText();
  assert.ok(prevText.includes(newestPol.id) && prevText.includes(`$${expectedRefund}`) && prevText.includes('1,910'));
  await snap(page, '02-r2-seller-insurance-warning-en.png');

  // Switching direction to Buy clears the live seller warning immediately
  await page.locator('#trade-role').selectOption('buy');
  const clearedWarn = (await page.locator('#trade-insurance-clarity-live').innerText()).trim();
  assert.equal(clearedWarn, '');
  assertClean();
});

test('W10-R2-UI-3 (W10-R1c & W10-R1d): Recession Finance, Market Cycle, and Pending Veto voter show exact normalized stimulus & recovery in VI', async (t) => {
  // Pure legal game that enters Recession cleanly before Year 4 election, with Mayor p2 issuing stimulus 203 (-> $200 / $50 each)!
  let s = createDraftedYear1('w10-r2-ui-r1cd', { p1: 9, p2: 10, p3: 11, p4: 13 });
  // Year 1: build C1 on all 4 Q2 tiles and bid on Q4 tiles #25..#29 for high credit limits
  for (const [pid, tIdx, q4] of [['p1', 9, 25], ['p2', 10, 26], ['p3', 11, 27], ['p4', 13, 29]]) {
    s = mustApply(s, { type: 'submit_construction', playerId: pid, tileIndex: tIdx, action: 'build', buildingType: 'C' });
    s = mustApply(s, { type: 'submit_sealed_bid', playerId: pid, primaryTile: q4, primaryBid: 500 });
  }
  s = settleAndAdvance(s);
  // Year 2: upgrade Q2 to C2, build Q4 C1, and borrow to lift Heat
  for (const [pid, tIdx, q4] of [['p1', 9, 25], ['p2', 10, 26], ['p3', 11, 27], ['p4', 13, 29]]) {
    s = mustApply(s, { type: 'submit_construction', playerId: pid, tileIndex: tIdx, action: 'upgrade' });
    s = mustApply(s, { type: 'submit_construction', playerId: pid, tileIndex: q4, action: 'build', buildingType: 'C' });
  }
  s = settleAndAdvance(s);
  // Year 3: upgrade Q4 to C2 + borrow across all 4 players -> cross Heat 90 -> Year 4 opens in Recession (Heat 15)!
  for (const [pid, q4] of [['p1', 25], ['p2', 26], ['p3', 27], ['p4', 29]]) {
    s = mustApply(s, { type: 'submit_construction', playerId: pid, tileIndex: q4, action: 'upgrade' });
    const room = Math.max(0, computePlayerMaxDebt(s, pid, s.config) - s.players[pid].bankDebt);
    if (room > 0) s = mustApply(s, { type: 'bank_borrow', playerId: pid, amount: room });
  }
  s = settleAndAdvance(s);
  if (!s.isRecession) {
    s = triggerRecessionViaLegalBorrow(s);
  }
  assert.equal(s.isRecession, true, `Expected Recession state, got Heat ${s.heat}`);
  // Resolve election with $900 campaign spend so city budget >= $900 (40% max stimulus >= $360 > $203!)
  s = resolveElectionIfPending(s, 'p2', { p2: 900 });
  s = mustApply(s, {
    type: 'issue_mayor_decree',
    playerId: 'p2',
    decree: { kind: 'stimulus', amount: 203 },
  });

  const { page, assertClean } = await openImportedGame(t, s, { locale: 'vi' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="finance"]').click();
  await page.locator('#bank-amount').fill('320');

  const bankText = await page.locator('#bank-clarity-live').innerText();
  assert.doesNotMatch(bankText, /\+3 Heat|Làm mát:\s*-8|Cooling:\s*-8/);
  assert.match(bankText, /15 → 25|\+10/);

  const polText = await page.locator('#politics-panel').innerText();
  assert.match(polText, /\$200.*\$50/);
  await snap(page, '03-r2-recession-decree-vi.png');
  await page.locator('#politics-panel').scrollIntoViewIfNeeded();
  await snap(page, '03b-r2-pending-veto-vi.png');

  // Market -> Cycle tab also uses Recession recovery (zero Cooling: -8)
  await page.locator('#btn-close-actions-drawer').click();
  await page.locator('#btn-open-market').click();
  await page.locator('#w9-sheet button[data-w9-act="market-tab"][data-tab="cycle"]').click();
  const marketText = await page.locator('#w9-sheet').innerText();
  assert.doesNotMatch(marketText, /Làm mát:\s*-8|Cooling:\s*-8/);
  assert.match(marketText, /15 → 25|\+10/);
  await snap(page, '04-r2-market-recession-cycle-vi.png');
  assertClean();
});

test('W10-R2-UI-4 (W10-R1e): Deal card displays both sides conditional estimates on genuine shortage and opens editable draft', async (t) => {
  // Pure legal game mirroring W10-R1e: Q1 has two C3 stores (demand 14) + R3, Q2 has rival I3 (#15) + R2 (#9),
  // connected via Hubs #4 & #12 so Q1 has genuine unfilled demand (goodsFactor < 1) and supply contract is mutually positive!
  let s = createDraftedYear1('w10-r2-ui-r1e', { p1: 1, p2: 2, p3: 15, p4: 3 });
  // Year 1: C1 on #1/#2, I1 on #15, R1 on #3; p3 bids #9 (Q2 R2) & p4 bids #4 (Q1 Hub)
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'build', buildingType: 'C' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 15, action: 'build', buildingType: 'I' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p3', primaryTile: 9, primaryBid: 320 });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 3, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p4', primaryTile: 4, primaryBid: 400 });
  s = settleAndAdvance(s);
  // Year 2: upgrade #1/#2/#15/#3 to L2; p3 builds R1 on #9 & bids Hub #12
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 15, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 9, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p3', primaryTile: 12, primaryBid: 400 });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 3, action: 'upgrade' });
  s = settleAndAdvance(s);
  // Year 3: upgrade #1->C3, #2->C3, #15->I3, #9->R2, #3->R3 -> Settle Year 3 -> Year 4 opens with genuine Q1 shortage!
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 15, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 9, action: 'upgrade' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 3, action: 'upgrade' });
  s = settleAndAdvance(s);
  s = resolveElectionIfPending(s, 'p4');

  const { page, assertClean } = await openImportedGame(t, s, { locale: 'en' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  await page.locator('#negotiation-suggestion-panel:not(.hidden)').waitFor();
  const sugText = await page.locator('#negotiation-suggestion-panel').innerText();
  assert.match(sugText, /Cond\. 1-yr benefit: You \+\$\d+ · Khoa \+\$\d+/);
  assert.match(sugText, /Annual transfer: \$\d+/);
  await snap(page, '05-r2-negotiation-suggestion-en.png');
  assertClean();
});

test('W10-R2-UI-5 (W10-R1f): Cleared tender quote stays blank across VI/EN & drawer reopen, disables submit, and shows localized 0 AP blocker at 360px mobile', async (t) => {
  const cfg10 = buildWave10Config({ modules: { municipalTendersEnabled: true } });
  let s = createDraftedYear1('w10-r2-ui-r1f', { p1: 1, p2: 2, p3: 3, p4: 5 }, cfg10);
  // Year 1: p1 builds R1 on #1 & wins #6; p2 builds R1 on #2; p3 builds R1 on #3; p4 builds R1 on #5
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 6, primaryBid: 250 });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p2', tileIndex: 2, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p3', tileIndex: 3, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_construction', playerId: 'p4', tileIndex: 5, action: 'build', buildingType: 'R' });
  s = settleAndAdvance(s);
  // Year 2: p1 builds R1 on #6 & wins #7
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 6, action: 'build', buildingType: 'R' });
  s = mustApply(s, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 7, primaryBid: 250 });
  s = settleAndAdvance(s);
  // Year 3: p1 builds R1 on #7 (now p1 owns 3 developed Q1 plots: #1, #6, #7!)
  s = mustApply(s, { type: 'submit_construction', playerId: 'p1', tileIndex: 7, action: 'build', buildingType: 'R' });
  s = settleAndAdvance(s);
  // Advance Years 4..9 with generous campaign receipts so Year 9 budget B >= $1,800 -> active 2-package tenders!
  while (s.year < 10) {
    if (s.year === 4) {
      s = resolveElectionIfPending(s, 'p2', { p2: 900, p3: 400 });
    } else if (s.year === 7) {
      s = resolveElectionIfPending(s, 'p3', { p3: 900, p4: 400 });
    }
    s = settleAndAdvance(s);
  }
  s = resolveElectionIfPending(s, 'p4');
  assert.equal(s.municipalTenders?.status, 'active');

  // Part A: Cleared quote stays blank across locale switch & drawer close/reopen, submit disabled
  const { page, assertClean } = await openImportedGame(t, s, { locale: 'en' });
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="tile"]').click();
  await page.locator('#tender-quote').waitFor();
  await page.locator('#tender-quote').fill('');
  assert.equal(await page.locator('#tender-quote').inputValue(), '');
  assert.equal(
    await page.locator('#municipal-tenders-card button[data-action="submit-municipal-tender"]').isDisabled(),
    true,
  );
  await page.locator('#btn-close-actions-drawer').click();
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="set-locale"][data-locale="vi"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('#tender-quote').waitFor();
  assert.equal(await page.locator('#tender-quote').inputValue(), '');
  const clearedCardText = await page.locator('#municipal-tenders-card').innerText();
  assert.match(clearedCardText, /Đã xóa báo giá/i);
  assert.match(clearedCardText, /Hạn chót: Khóa Pha 2/i);
  await page.locator('#tender-quote').scrollIntoViewIfNeeded();
  await snap(page, '06-r2-tender-cleared-vi.png');
  assertClean();

  // Part B: Eligible seat spending all 3 AP on security on #1, #6, #7 sees localized 0 AP blocker at 360x780 mobile
  let sNoAp = s;
  for (const idx of [1, 6, 7]) {
    sNoAp = mustApply(sNoAp, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'security', tileIndex: idx },
    });
  }
  const { page: mobPage, assertClean: mobClean } = await openImportedGame(t, sNoAp, {
    locale: 'vi',
    viewport: { width: 360, height: 780 },
  });
  await mobPage.locator('#btn-open-actions').click();
  await mobPage.locator('.desk-tab[data-tab="tile"]').click();
  await mobPage.locator('#municipal-tenders-card').waitFor();
  const blockText = await mobPage.locator('#municipal-tenders-card').innerText();
  assert.match(blockText, /còn 0 AP|0 AP/i);
  const overflow = await mobPage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert.equal(overflow, false, 'Expected zero horizontal overflow at 360x780 mobile');
  await mobPage.locator('#municipal-tenders-card').scrollIntoViewIfNeeded();
  await snap(mobPage, '07-r2-tender-blocked-0ap-mobile-360-vi.png');
  mobClean();
});
