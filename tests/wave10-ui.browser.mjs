// Permanent real-browser Edge WebGL 2 regression & QA suite for Wave 10 (10.1–10.5).
// Kept separate from dependency-free `npm test` so Playwright stays external/optional.
// Run: PLAYWRIGHT_MODULE=<path-to-playwright> node --test --test-reporter=spec tests/wave10-ui.browser.mjs
// Optional screenshot capture: CAPTURE_SCREENSHOTS=1 ...
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
const captureDir = process.env.CAPTURE_SCREENSHOTS
  ? resolve(fileURLToPath(new URL('../deliveries/10-r1-screenshots', import.meta.url)))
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
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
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

async function snap(page, filename) {
  if (!captureDir) return;
  await page.screenshot({ path: resolve(captureDir, filename), fullPage: false });
}

function attachGuards(page, opts = {}) {
  const allowWebglContextError = Boolean(opts.allowWebglContextError);
  const errors = [];
  const external = [];
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text();
      if (allowWebglContextError && txt.includes('THREE.WebGLRenderer: Error creating WebGL context')) {
        return;
      }
      errors.push(`console: ${txt}`);
    }
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`));
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(server.url) && !u.startsWith('data:') && !u.startsWith('blob:')) {
      external.push(u);
    }
  });
  return {
    assertClean() {
      assert.deepEqual(errors, [], `Unexpected console/page errors: ${errors.join(' | ')}`);
      assert.deepEqual(external, [], `Unexpected external requests: ${external.join(' | ')}`);
    },
  };
}

async function apiPost(path, body, token) {
  const res = await fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Seat-Token': token } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function apiGet(path, token) {
  const res = await fetch(`${server.url}${path}`, {
    headers: token ? { 'X-Seat-Token': token } : {},
  });
  return { status: res.status, data: await res.json() };
}

test('W10-UI-1: Lobby defaults Municipal Service Tenders OFF, preserves toggle across VI/EN and fits 360x640 mobile cleanly', async (t) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'vi-VN', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const guard = attachGuards(page);

  await page.goto(server.url);
  await page.locator('#lobby-advanced-summary').click();
  await page.locator('#setup-tenders-enabled').waitFor();
  assert.equal(await page.locator('#setup-tenders-enabled').isChecked(), false);

  await page.locator('#setup-tenders-enabled').check();
  assert.equal(await page.locator('#setup-tenders-enabled').isChecked(), true);
  await snap(page, '01-lobby-tenders-toggle-vi.png');

  // Switch VI -> EN -> VI and confirm toggle remains checked with localized label
  await page.locator('.w9-locale-btn[data-locale="en"]').first().click();
  assert.equal(await page.locator('#setup-tenders-enabled').isChecked(), true);
  const enLbl = await page.locator('#lbl-tenders-enabled').textContent();
  assert.match(enLbl || '', /Municipal Service Tenders/i);

  await page.locator('.w9-locale-btn[data-locale="vi"]').first().click();
  const viLbl = await page.locator('#lbl-tenders-enabled').textContent();
  assert.match(viLbl || '', /Đấu thầu dịch vụ đô thị/i);

  // Mobile 360x640 layout has zero horizontal overflow
  await page.setViewportSize({ width: 360, height: 640 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'Expected zero horizontal overflow at 360x640 mobile');
  await snap(page, '02-lobby-mobile-360.png');
  guard.assertClean();
});

test('W10-UI-2: Decision clarity renders Investment Comparison, Private Objective Progress, Heat/Insurance pre-commitment check, and custom Election spend 700/900', async (t) => {
  // Create a hotseat game with all Wave 07+10 modules via HTTP so we can step cleanly to Year 1 and Year 4
  const created = await apiPost('/api/games', {
    seed: 'w10-ui-clarity-01',
    mode: 'hotseat',
    hotseatPrivacy: false,
    schemaVersion: '1.4.0',
    modules: {
      politicsEnabled: true,
      insuranceEnabled: true,
      rolesEnabled: true,
      objectivesEnabled: true,
      eventsEnabled: true,
      municipalTendersEnabled: true,
    },
    seats: [
      { id: 'p1', name: 'Minh', kind: 'human' },
      { id: 'p2', name: 'Trang', kind: 'bot', botStrategy: 'adaptive' },
      { id: 'p3', name: 'Khoa', kind: 'bot', botStrategy: 'merchant' },
      { id: 'p4', name: 'Linh', kind: 'bot', botStrategy: 'industrialist' },
    ],
  });
  assert.equal(created.status, 201);
  const gameId = created.data.created.gameId;

  // Complete Year 0 quickly via API so p1 owns a Q1/Q2 plot, role, and private objective
  let v = created.data.view;
  let stepGuard = 0;
  while (v.publicState.year === 0 && stepGuard++ < 30) {
    if (v.clock.stage === 'year0_draft') {
      const active = v.publicState.draftOrder[v.publicState.draftCursor];
      if (active === 'p1') {
        const tile = v.publicState.tiles.find(
          (tl) => tl.kind === 'buildable' && (tl.district === 'Q1' || tl.district === 'Q2') && tl.totalShares === 0,
        );
        v = (await apiPost(`/api/games/${gameId}/command`, {
          viewerId: 'p1',
          command: { type: 'year0_draft_land', playerId: 'p1', tileIndex: tile.index },
        })).data.view;
      } else {
        v = (await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' })).data.view;
      }
    } else if (v.clock.stage === 'year0_role_draft') {
      const active = v.publicState.roleDraftOrder[v.publicState.roleDraftCursor];
      if (active === 'p1') {
        v = (await apiPost(`/api/games/${gameId}/command`, {
          viewerId: 'p1',
          command: { type: 'year0_select_role', playerId: 'p1', role: v.publicState.availableRoles[0] },
        })).data.view;
      } else {
        v = (await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' })).data.view;
      }
    } else {
      if (v.privateState.secretObjective === null) {
        v = (await apiPost(`/api/games/${gameId}/command`, {
          viewerId: 'p1',
          command: {
            type: 'year0_select_objective',
            playerId: 'p1',
            objective: v.privateState.objectiveCandidates[0],
          },
        })).data.view;
      }
      v = (await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' })).data.view;
    }
  }
  assert.equal(v.publicState.year, 1);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const guard = attachGuards(page);

  await page.goto(server.url);
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).waitFor();
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
  await page.locator('#game-view:not(.hidden)').waitFor();

  // Verify WebGL canvas mounted cleanly
  const hasWebgl = await page.evaluate(() => {
    const c = document.getElementById('board-canvas');
    return Boolean(c && c.width > 0 && c.height > 0);
  });
  assert.equal(hasWebgl, true, 'Expected live 3D board canvas');

  // 1) Open 3D Tile Inspector via Menu -> All Plots -> p1's owned tile -> click Build R -> Preview Impact -> Investment Comparison!
  const p1Tile = v.publicState.tiles.find((tl) => tl.ownerCEO === 'p1');
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="open-plots"]').click();
  await page.locator(`#w9-sheet button[data-w9-act="inspect-from-modal"][data-tile="${p1Tile.index}"]`).click();
  await page.locator('#w9-sheet button[data-w9-act="choose-build-type"][data-btype="R"]').click();
  await page.locator('#w9-sheet button[data-w9-act="preview-tile-build"]').click();
  await page.locator('#w9-sheet .w10-compare-table').waitFor();
  const cmpText = await page.locator('#w9-sheet').textContent();
  assert.match(cmpText || '', /Keep Cash/i);
  assert.match(cmpText || '', /Terminal Book Vfinal/i);
  await page.locator('#w9-sheet .w10-compare-table').scrollIntoViewIfNeeded();
  await snap(page, '03-investment-comparison-en.png');

  // 2) Open Assets modal -> verify Private Objective Progress box renders cleanly
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-assets').click();
  await page.locator('#w9-sheet .w10-clarity-box').first().waitFor();
  const assetsText = await page.locator('#w9-sheet').textContent();
  assert.match(assetsText || '', /Private Objective Progress/i);
  await page.locator('#w9-sheet .w10-clarity-box').first().scrollIntoViewIfNeeded();
  await snap(page, '04-assets-objective-progress-en.png');
  await page.keyboard.press('Escape');

  // 3) Switch to VI in Menu -> Open Actions -> Bank & Politics -> verify live Heat/Insurance check updates on #bank-amount input while keeping focus!
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="set-locale"][data-locale="vi"]').click();
  await page.keyboard.press('Escape');
  await page.locator('#btn-open-actions').click();
  await page.locator('#actions-drawer:not(.hidden)').waitFor();
  await page.locator('.desk-tab[data-tab="finance"]').click();
  await page.locator('#bank-amount').waitFor();
  await page.locator('#bank-amount').fill('350');
  const bankFocused = await page.evaluate(() => document.activeElement?.id === 'bank-amount');
  assert.equal(bankFocused, true, 'Typing in #bank-amount must preserve focus');
  const bankClarityText = await page.locator('#bank-clarity-live').textContent();
  assert.match(bankClarityText || '', /Heat/i);
  await snap(page, '05-finance-heat-insurance-vi.png');

  // 4) Advance cleanly to Year 4 Election via API, refresh browser in EN, test custom spend 700 and tier pill 900!
  while (v.publicState.year < 4) {
    await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' });
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p1', ready: true });
    const adv = await apiPost(`/api/games/${gameId}/advance`, { viewerId: 'p1' });
    v = adv.data.view ?? (await apiGet(`/api/games/${gameId}/view?viewer=p1`)).data.view;
  }
  assert.equal(v.clock.stage, 'phase1_election');

  await page.reload();
  await page.locator('.w9-locale-btn[data-locale="en"]').first().click();
  await page.locator(`.btn-join-session[data-game-id="${gameId}"]`).click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  await page.locator('#btn-open-actions').click();
  await page.locator('#actions-drawer:not(.hidden)').waitFor();
  await page.locator('.desk-tab[data-tab="finance"]').click();
  await page.locator('#election-spend').waitFor();
  await page.locator('#election-spend').fill('700');
  const elec700 = await page.locator('#election-clarity-live').textContent();
  assert.match(elec700 || '', /\$700/);
  assert.match(elec700 || '', /\$300/); // excess over $400 min
  assert.match(elec700 || '', /\$900/); // next tier
  await snap(page, '06-election-custom-spend-en.png');

  // Click $900 tier pill -> updates to 3 campaign votes cleanly
  await page.locator('button[data-action="set-election-spend"][data-spend="900"]').click();
  assert.equal(await page.locator('#election-spend').inputValue(), '900');
  const elec900 = await page.locator('#election-clarity-live').textContent();
  assert.match(elec900 || '', /Campaign 3/i);

  // Verify Rules search finds Municipal Service Tenders chapter section
  await page.locator('#btn-close-actions-drawer').click();
  await page.locator('#btn-open-rules').click();
  await page.locator('#w9-rules-search').fill('Municipal Service Tenders');
  const rulesText = await page.locator('#w9-sheet').textContent();
  assert.match(rulesText || '', /Municipal Service Tenders/i);

  guard.assertClean();
});

test('W10-UI-3: Two-client VI & EN multiplayer room runs Year 9 funding -> Year 10-12 Municipal Tenders with draft preservation, privacy, and Year 12 verified replay', async (t) => {
  // Host a 4-player multiplayer room with 2 humans (p1 VI, p2 EN) + 2 bots and Municipal Service Tenders enabled
  const host = await apiPost('/api/games', {
    seed: 'w10-ui-mp-tenders-01',
    mode: 'multiplayer',
    schemaVersion: '1.4.0',
    modules: {
      politicsEnabled: true,
      insuranceEnabled: true,
      rolesEnabled: true,
      objectivesEnabled: true,
      eventsEnabled: true,
      municipalTendersEnabled: true,
    },
    seats: [
      { id: 'p1', name: 'Minh', kind: 'human' },
      { id: 'p2', name: 'Trang', kind: 'human' },
      { id: 'p3', name: 'Khoa', kind: 'bot', botStrategy: 'merchant' },
      { id: 'p4', name: 'Linh', kind: 'bot', botStrategy: 'adaptive' },
    ],
  });
  assert.equal(host.status, 201);
  const gameId = host.data.created.gameId;
  const roomCode = host.data.created.roomCode;
  const p1Token = host.data.created.seatToken;
  const join = await apiPost(`/api/rooms/${encodeURIComponent(roomCode)}/join`, { playerName: 'Trang' });
  assert.equal(join.status, 200);
  const p2Token = join.data.joined.seatToken;

  // Progress quickly through Year 0 -> Year 9 close (ensuring p1 & p2 both build in Year 1 and fund city budget in Year 4/7 so Year 9 B >= 900!)
  let v1 = host.data.view;
  let g = 0;
  while (v1.publicState.year === 0 && g++ < 35) {
    if (v1.clock.stage === 'year0_draft') {
      const act = v1.publicState.draftOrder[v1.publicState.draftCursor];
      if (act === 'p1' || act === 'p2') {
        const tl = v1.publicState.tiles.find(
          (x) => x.kind === 'buildable' && (x.district === 'Q1' || x.district === 'Q2') && x.totalShares === 0,
        );
        await apiPost(
          `/api/games/${gameId}/command`,
          { viewerId: act, command: { type: 'year0_draft_land', playerId: act, tileIndex: tl.index } },
          act === 'p1' ? p1Token : p2Token,
        );
      } else {
        await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' }, p1Token);
      }
    } else if (v1.clock.stage === 'year0_role_draft') {
      const act = v1.publicState.roleDraftOrder[v1.publicState.roleDraftCursor];
      if (act === 'p1' || act === 'p2') {
        await apiPost(
          `/api/games/${gameId}/command`,
          { viewerId: act, command: { type: 'year0_select_role', playerId: act, role: v1.publicState.availableRoles[0] } },
          act === 'p1' ? p1Token : p2Token,
        );
      } else {
        await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' }, p1Token);
      }
    } else {
      for (const [pid, tok] of [['p1', p1Token], ['p2', p2Token]]) {
        const vv = (await apiGet(`/api/games/${gameId}/view?viewer=${pid}`, tok)).data.view;
        if (vv.privateState.secretObjective === null) {
          await apiPost(
            `/api/games/${gameId}/command`,
            { viewerId: pid, command: { type: 'year0_select_objective', playerId: pid, objective: vv.privateState.objectiveCandidates[0] } },
            tok,
          );
        }
      }
      await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' }, p1Token);
    }
    v1 = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  }

  // Year 1: both p1 and p2 build R1 on their owned Q1/Q2 plots so both are eligible for Year 10 tenders!
  for (const [pid, tok] of [['p1', p1Token], ['p2', p2Token]]) {
    const owned = v1.publicState.tiles.find((tl) => tl.ownerCEO === pid);
    await apiPost(
      `/api/games/${gameId}/command`,
      { viewerId: pid, command: { type: 'submit_construction', playerId: pid, tileIndex: owned.index, action: 'build', buildingType: 'R' } },
      tok,
    );
  }

  // Advance smoothly to Year 10 Phase 2 Negotiation (adding $400 campaign spend in Year 4 & Year 7 so B >= $1,800 -> 2 packages!)
  let loop = 0;
  while (
    !(v1.publicState.year === 10 && v1.clock.stage === 'phase2_negotiation') &&
    loop++ < 120
  ) {
    if (v1.clock.stage === 'phase1_election') {
      const spend = v1.publicState.year === 4 || v1.publicState.year === 7 ? 400 : 0;
      const cand = v1.publicState.year === 10 ? 'p2' : 'p1';
      for (const [pid, tok] of [['p1', p1Token], ['p2', p2Token]]) {
        await apiPost(
          `/api/games/${gameId}/command`,
          { viewerId: pid, command: { type: 'submit_election_bid', playerId: pid, candidateId: cand, campaignSpend: spend } },
          tok,
        );
      }
    }
    await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' }, p1Token);
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p1', ready: true }, p1Token);
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p2', ready: true }, p2Token);
    await apiPost(`/api/games/${gameId}/advance`, { viewerId: 'p1' }, p1Token);
    v1 = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  }

  assert.equal(v1.publicState.year, 10);
  assert.equal(v1.clock.stage, 'phase2_negotiation');
  assert.equal(v1.publicState.municipalTenders?.status, 'active');

  // Open TWO isolated browser contexts: Client A (p1, VI) and Client B (p2, EN)
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'vi-VN', reducedMotion: 'reduce' });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(async () => {
    await ctxA.close();
    await ctxB.close();
  });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  pageA.setDefaultTimeout(25000);
  pageB.setDefaultTimeout(25000);
  const guardA = attachGuards(pageA);
  const guardB = attachGuards(pageB);

  // Rejoin both clients via Lobby Reconnect (scrubs token input immediately)
  for (const [pg, tok] of [[pageA, p1Token], [pageB, p2Token]]) {
    await pg.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await pg.locator('#join-room-code').fill(roomCode);
    await pg.locator('#rejoin-seat-token').fill(tok);
    await pg.locator('#btn-rejoin-room').click();
    await pg.locator('#game-view:not(.hidden)').waitFor();
    assert.equal(await pg.locator('#rejoin-seat-token').inputValue(), '', 'Reconnect token must be scrubbed');
  }

  // Client A (VI) opens Actions -> Municipal Service Tenders and types a quote (177) WITHOUT submitting
  await pageA.locator('#btn-open-actions').click();
  await pageA.locator('#actions-drawer:not(.hidden)').waitFor();
  await pageA.locator('#municipal-tenders-card:not(.hidden) #tender-quote').waitFor();
  await pageA.locator('#tender-quote').fill('177');

  // Client B (EN) opens Actions -> Municipal Service Tenders and submits quote 155 + clicks Ready (triggering SSE to Client A!)
  await pageB.locator('#btn-open-actions').click();
  await pageB.locator('#actions-drawer:not(.hidden)').waitFor();
  await pageB.locator('#municipal-tenders-card:not(.hidden) #tender-quote').waitFor();
  await pageB.locator('#tender-quote').fill('155');
  await pageB.locator('button[data-action="submit-municipal-tender"]').click();
  await pageB.locator('#municipal-tenders-card .w10-ok-box').waitFor();
  await pageB.locator('#btn-toggle-ready').click();
  await pageB.locator('#btn-close-actions-drawer').click();

  // Wait briefly for SSE propagation to Client A -> Client A's typed quote 177 MUST be preserved & Client B's 155 MUST NOT appear!
  await pageA.waitForTimeout(350);
  assert.equal(await pageA.locator('#tender-quote').inputValue(), '177', 'Live SSE must preserve Client A unsent tender quote');
  const cardTextA = (await pageA.locator('#municipal-tenders-card').textContent()) || '';
  assert.equal(cardTextA.includes('$155'), false, 'Client B sealed tender quote must never leak to Client A pre-lock');
  await snap(pageA, '07-tenders-year10-vi.png');

  // Mobile 360x640 view of Year 10 tenders card
  await pageA.setViewportSize({ width: 360, height: 640 });
  await pageA.locator('#municipal-tenders-card').scrollIntoViewIfNeeded();
  const mobOverflow = await pageA.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(mobOverflow, false, 'Expected zero horizontal overflow on 360x640 tenders drawer');
  await snap(pageA, '08-tenders-year10-mobile-360.png');
  await pageA.setViewportSize({ width: 1280, height: 860 });

  // Client A submits 177 -> verify private receipt appears in VI, then settle Year 10 and inspect post-settlement Heat & cash breakdown!
  await pageA.locator('button[data-action="submit-municipal-tender"]').click();
  await pageA.locator('#municipal-tenders-card .w10-ok-box').waitFor();
  await pageA.locator('#btn-close-actions-drawer').click();
  let y10Cur = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  let settleGuard = 0;
  while (y10Cur.publicState.year === 10 && y10Cur.clock.stage !== 'phase3_complete' && settleGuard++ < 6) {
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p1', ready: true }, p1Token);
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p2', ready: true }, p2Token);
    await apiPost(`/api/games/${gameId}/advance`, { viewerId: 'p1' }, p1Token);
    y10Cur = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  }
  assert.equal(y10Cur.clock.stage, 'phase3_complete');
  await pageA.waitForTimeout(450);

  // Open settlement breakdown in VI on Client A (via bottom bar secondary Details button)
  const settleBtn = pageA.locator('#btn-w9-secondary:not([hidden])');
  await settleBtn.waitFor();
  await settleBtn.click();
  await pageA.locator('#w9-sheet:not([hidden])').waitFor();
  const settleText = (await pageA.locator('#w9-sheet').textContent()) || '';
  assert.match(settleText, /Heat/i);
  await snap(pageA, '09-settlement-breakdown-vi.png');
  await pageA.keyboard.press('Escape');

  // Finish Years 11 & 12 cleanly -> verify Final Standings & zero Year 12 reserve + Replay export!
  let finLoop = 0;
  let cur = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  while (cur.publicState.phase !== 'game_over' && finLoop++ < 40) {
    await apiPost(`/api/games/${gameId}/step-bots`, { viewerId: 'p1' }, p1Token);
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p1', ready: true }, p1Token);
    await apiPost(`/api/games/${gameId}/ready`, { viewerId: 'p2', ready: true }, p2Token);
    await apiPost(`/api/games/${gameId}/advance`, { viewerId: 'p1' }, p1Token);
    cur = (await apiGet(`/api/games/${gameId}/view?viewer=p1`, p1Token)).data.view;
  }
  assert.equal(cur.publicState.phase, 'game_over');
  assert.equal(cur.publicState.municipalTenderReserve, 0);

  await pageB.waitForTimeout(450);
  const finalBtn = pageB.locator('#btn-w9-primary:not([hidden])');
  if (await finalBtn.isVisible()) {
    await finalBtn.click();
    await pageB.locator('#w9-sheet:not([hidden])').waitFor();
    await snap(pageB, '10-year12-final-standings-en.png');
  }

  const rep = await apiGet(`/api/games/${gameId}/replay`, p1Token);
  assert.equal(rep.status, 200);
  assert.equal(rep.data.verified, true);
  assert.equal(JSON.parse(rep.data.bundleJson).formatVersion, '1.1.0');

  guardA.assertClean();
  guardB.assertClean();
});

test('W10-UI-4: Hotseat privacy curtain scrubs private objective/tender state and Non-WebGL fallback renders full interactive board', async (t) => {
  // 1) Hotseat privacy curtain test
  const hs = await apiPost('/api/games', {
    seed: 'w10-ui-hotseat-privacy',
    mode: 'hotseat',
    hotseatPrivacy: true,
    schemaVersion: '1.4.0',
    modules: {
      politicsEnabled: true,
      insuranceEnabled: true,
      rolesEnabled: true,
      objectivesEnabled: true,
      eventsEnabled: true,
      municipalTendersEnabled: true,
    },
    seats: [
      { id: 'p1', name: 'Alice', kind: 'human' },
      { id: 'p2', name: 'Bob', kind: 'human' },
      { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
      { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'merchant' },
    ],
  });
  const hsId = hs.data.created.gameId;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const guard = attachGuards(page, { allowWebglContextError: true });

  // Stub WebGL context creation to null so we verify Non-WebGL fallback simultaneously!
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
      return orig.call(this, type, ...args);
    };
  });

  await page.goto(server.url);
  await page.locator(`.btn-join-session[data-game-id="${hsId}"]`).click();
  await page.locator('#privacy-curtain:not(.hidden)').waitFor();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  await page.locator('#nogpu-board:not([hidden])').waitFor();

  const tileButtonsCount = await page.locator('#nogpu-board button[data-w9-act="inspect-from-nogpu"]').count();
  assert.equal(tileButtonsCount, 32, 'Non-WebGL fallback must expose all 32 interactive tiles');
  await snap(page, '11-non-webgl-fallback.png');

  // Switch hotseat viewer p1 -> p2: privacy curtain must appear and scrub private DOM containers before reveal!
  await page.locator('#btn-open-menu').click();
  await page.locator('#w9-sheet button[data-w9-act="switch-hotseat"][data-pid="p2"]').click();
  await page.locator('#privacy-curtain:not(.hidden)').waitFor();
  const scrubbedTenderHtml = await page.locator('#municipal-tenders-card').innerHTML();
  assert.equal(scrubbedTenderHtml, '', 'Hotseat handoff must scrub municipal-tenders-card');
  const scrubbedSugHtml = await page.locator('#negotiation-suggestion-panel').innerHTML();
  assert.equal(scrubbedSugHtml, '', 'Hotseat handoff must scrub negotiation-suggestion-panel');

  guard.assertClean();
});
