// Permanent real-browser regression tests for Wave 09 Revision 6 (W9-R5a).
// Kept separate from the dependency-free `npm test` suite so Playwright remains optional.
// Run with: PLAYWRIGHT_MODULE=<path-to-playwright> node --test --test-reporter=spec tests/wave09-r6-roster.browser.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
let browser;
let server;

before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const store = new WebSessionStore({ nowFn: () => 5000 });
  server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
});

after(async () => {
  try {
    await browser?.close();
  } finally {
    await server?.close();
  }
});

function rectsOverlap(a, b) {
  return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
}

for (const [width, height, seats, mode] of [
  [360, 780, 4, 'hotseat'],
  [375, 812, 6, 'multiplayer'],
  [390, 844, 5, 'hotseat'],
  [1280, 900, 4, 'multiplayer'],
]) {
  for (const locale of ['vi-VN', 'en-US']) {
    test(`R6 · ${locale} ${width}×${height} ${mode} (${seats} seats): rendered roster has readable blurred names and non-overlapping controls`, async (t) => {
      const phone = width < 600;
      const consoleErrors = [];
      const pageErrors = [];
      const externalUrls = [];

      const page = await browser.newPage({
        viewport: { width, height },
        locale,
        hasTouch: phone,
        isMobile: phone,
        reducedMotion: 'reduce',
      });
      t.after(() => page.close());
      page.setDefaultTimeout(15000);
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      page.on('pageerror', (err) => pageErrors.push(String(err)));
      page.on('request', (req) => {
        const u = req.url();
        if (!u.startsWith(server.url) && !u.startsWith('data:') && !u.startsWith('blob:')) {
          externalUrls.push(u);
        }
      });

      await page.goto(server.url);
      await page.locator(`.w9-locale-btn.active[data-locale="${locale.slice(0, 2)}"]`).waitFor();
      if (seats !== 4) await page.locator(`[data-seat-count="${seats}"]`).click();
      if (mode !== 'hotseat') await page.locator('#setup-session-mode').selectOption(mode);

      const sampleName = locale === 'vi-VN' ? 'Nguyễn Ngọc Anh' : 'Morgan Reed';
      const firstInput = page.locator('#setup-seat-roster .setup-seat-name').first();
      await firstInput.fill(sampleName);
      await firstInput.press('Tab');
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      assert.equal(await firstInput.inputValue(), sampleName);
      assert.equal(await firstInput.evaluate((el) => el === document.activeElement), false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

      const rows = await page.locator('#setup-seat-roster .seat-row').evaluateAll((els, text) => {
        const ctx = document.createElement('canvas').getContext('2d');
        return els.map((row) => {
          const rowRect = row.getBoundingClientRect();
          const avatar = row.querySelector('.btn-lobby-avatar');
          const name = row.querySelector('.setup-seat-name');
          const kind = row.querySelector('.setup-seat-kind');
          const strat = row.querySelector('.setup-seat-strategy');
          const style = getComputedStyle(name);
          const used = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce(
            (sum, k) => sum + parseFloat(style[k]),
            0,
          );
          ctx.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
          const toBox = (el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
          };
          return {
            rowRect: { left: rowRect.left, right: rowRect.right },
            avatar: toBox(avatar),
            name: toBox(name),
            kind: toBox(kind),
            strat: toBox(strat),
            fontSize: parseFloat(style.fontSize),
            availableTextWidth: name.getBoundingClientRect().width - used,
            neededTextWidth: ctx.measureText(text).width,
          };
        });
      }, sampleName);

      assert.equal(rows.length, seats);
      for (const [idx, r] of rows.entries()) {
        assert.ok(r.fontSize >= 13.5, `Seat ${idx + 1} font size must remain legible (got ${r.fontSize}px)`);
        assert.ok(
          r.availableTextWidth >= r.neededTextWidth,
          `Seat ${idx + 1} usable width ${r.availableTextWidth.toFixed(1)}px < "${sampleName}" (${r.neededTextWidth.toFixed(1)}px)`,
        );
        // Every control stays inside the row card and no pair of controls overlaps.
        const boxes = [r.avatar, r.name, r.kind, r.strat];
        for (const box of boxes) {
          assert.ok(box.width >= 28 && box.height >= 28, `Seat ${idx + 1} control too small (${box.width}x${box.height})`);
          assert.ok(box.right <= r.rowRect.right + 1, `Seat ${idx + 1} control clipped beyond row right edge`);
        }
        for (let a = 0; a < boxes.length; a++) {
          for (let b = a + 1; b < boxes.length; b++) {
            assert.equal(rectsOverlap(boxes[a], boxes[b]), false, `Seat ${idx + 1} controls ${a} and ${b} overlap`);
          }
        }
        if (phone) {
          // On compact phones, avatar and name share Row 1 while kind and strategy sit cleanly on Row 2.
          assert.ok(r.kind.top >= r.name.bottom - 1, `Seat ${idx + 1} kind selector should be on row 2 below name`);
          assert.ok(r.strat.top >= r.name.bottom - 1, `Seat ${idx + 1} strategy selector should be on row 2 below name`);
        } else {
          // On laptop widths, all 4 controls remain aligned on a single horizontal row.
          assert.ok(Math.abs(r.name.top - r.kind.top) < 8 && Math.abs(r.name.top - r.strat.top) < 8);
        }
      }

      assert.deepEqual(consoleErrors, []);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(externalUrls, []);
    });
  }
}

test('R6 · 360×780 VI -> EN -> VI switch preserves long accented name, non-default strategy, avatar, rules, and launches with exact identities', async (t) => {
  const page = await browser.newPage({
    viewport: { width: 360, height: 780 },
    locale: 'vi-VN',
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  t.after(() => page.close());
  page.setDefaultTimeout(15000);
  await page.goto(server.url);
  await page.locator('.w9-locale-btn.active[data-locale="vi"]').waitFor();

  // Select 6 seats, multiplayer mode, custom accented name, non-default bot strategy, custom preset avatar, and non-default rules.
  await page.locator('[data-seat-count="6"]').click();
  await page.locator('#setup-session-mode').selectOption('multiplayer');
  const firstName = page.locator('#setup-seat-roster .setup-seat-name').first();
  await firstName.fill('Nguyễn Hoàng Bảo Châu');
  await firstName.press('Tab');

  // Seat 3 (index 2) is a bot -> switch strategy to credit_financier.
  const botStrategySel = page.locator('#setup-seat-roster .setup-seat-strategy[data-idx="2"]');
  assert.equal(await botStrategySel.isDisabled(), false);
  assert.equal(await page.locator('#setup-seat-roster .setup-seat-strategy[data-idx="0"]').isDisabled(), true);
  await botStrategySel.selectOption('credit_financier');

  // Open avatar modal for seat 1, choose preset portrait, and save.
  await page.locator('#setup-seat-roster .btn-lobby-avatar[data-idx="0"]').click();
  await page.locator('[data-w9-act="pick-preset"]').first().click();
  await page.locator('[data-w9-act="save-avatar"]').click();
  await page.locator('#w9-sheet').waitFor({ state: 'hidden' });

  // Open Detailed Settings and choose non-default rule options.
  await page.locator('#lobby-advanced-summary').click();
  await page.locator('#setup-credit-mode').selectOption('start_only');
  await page.locator('#setup-antitrust-basis').selectOption('pre_fee');

  // Switch VI -> EN -> VI and verify everything survives intact.
  await page.locator('.w9-locale-btn[data-locale="en"]').click();
  await page.locator('.w9-locale-btn.active[data-locale="en"]').waitFor();
  assert.equal(await firstName.inputValue(), 'Nguyễn Hoàng Bảo Châu');
  assert.equal(await botStrategySel.inputValue(), 'credit_financier');
  assert.equal(await page.locator('#setup-seat-roster .setup-seat-strategy[data-idx="0"]').isDisabled(), true);
  assert.equal(await page.locator('#setup-credit-mode').inputValue(), 'start_only');
  assert.equal(await page.locator('#setup-antitrust-basis').inputValue(), 'pre_fee');

  await page.locator('.w9-locale-btn[data-locale="vi"]').click();
  await page.locator('.w9-locale-btn.active[data-locale="vi"]').waitFor();
  assert.equal(await firstName.inputValue(), 'Nguyễn Hoàng Bảo Châu');
  assert.equal(await botStrategySel.inputValue(), 'credit_financier');
  assert.equal(await page.locator('#setup-credit-mode').inputValue(), 'start_only');
  assert.equal(await page.locator('#setup-antitrust-basis').inputValue(), 'pre_fee');

  // Launch multiplayer table and inspect authoritative POST /api/games response.
  const createRespP = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/games');
  await page.locator('#btn-create-game').click();
  const payload = await (await createRespP).json();
  await page.locator('#game-view').waitFor({ state: 'visible' });

  assert.equal(payload.ok, true);
  assert.equal(payload.view.seats.length, 6);
  assert.equal(payload.view.seats[0].name, 'Nguyễn Hoàng Bảo Châu');
  assert.equal(payload.view.seats[2].botStrategy, 'credit_financier');
  assert.equal(payload.view.avatars.p1?.kind, 'preset');
  assert.equal(payload.view.publicState.config.rules.creditCheckMode, 'start_only');
  assert.equal(payload.view.publicState.config.rules.antitrustRevenueBasis, 'pre_fee');
});
