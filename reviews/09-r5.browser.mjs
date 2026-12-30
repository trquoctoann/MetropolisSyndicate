// Optional browser checks. Use a local Playwright installation and Microsoft Edge.
// Run with node --test --test-reporter=spec reviews/09-r5.browser.mjs
// PLAYWRIGHT_MODULE can point at an installed Playwright package. EDGE_EXECUTABLE can point at the browser binary.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
let browser, server;

before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const store = new WebSessionStore({ nowFn: () => 5000 });
  server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

// Test the actual editing space. A correct form value and a viewport without
// overflow both survive even when the input only has room for its padding.
for (const [width, height, seats, mode] of [
  [360, 780, 4, 'hotseat'],
  [375, 812, 6, 'multiplayer'],
  [390, 844, 5, 'hotseat'],
  [1280, 900, 4, 'multiplayer'],
]) {
  for (const locale of ['vi-VN', 'en-US']) {
    test(`W9-R5a · ${locale} ${width}×${height} · ${mode} · ${seats} readable seat names`, async t => {
      const phone = width < 600;
      const page = await browser.newPage({
        viewport: { width, height }, locale, hasTouch: phone, isMobile: phone, reducedMotion: 'reduce',
      });
      t.after(() => page.close());
      page.setDefaultTimeout(15000);
      await page.goto(server.url);
      await page.locator('.w9-locale-btn.active[data-locale="' + locale.slice(0, 2) + '"]').waitFor();
      if (seats !== 4) await page.locator('[data-seat-count="' + seats + '"]').click();
      if (mode !== 'hotseat') await page.locator('#setup-session-mode').selectOption(mode);
      const fields = page.locator('#setup-seat-roster .setup-seat-name');
      const first = fields.first();
      const name = 'Minh';
      await first.fill(name);
      await first.press('Tab');
      await page.evaluate(async () => { await document.fonts.ready; });
      assert.equal(await fields.count(), seats);
      assert.equal(await first.inputValue(), name);
      assert.equal(await first.evaluate(el => el === document.activeElement), false);
      assert.equal(await page.evaluate(() => innerWidth), width);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const sizes = await fields.evaluateAll((inputs, text) => {
        const ctx = document.createElement('canvas').getContext('2d');
        return inputs.map(input => {
          const style = getComputedStyle(input);
          const box = input.getBoundingClientRect().width;
          const used = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth']
            .reduce((total, key) => total + parseFloat(style[key]), 0);
          ctx.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
          return { box, available: box - used, needed: ctx.measureText(text).width };
        });
      }, name);
      if (process.env.REVIEW_SHOTS && phone) {
        await page.locator('#lobby-create-title').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await page.screenshot({ path: join(process.env.REVIEW_SHOTS, 'roster-' + locale + '-' + width + '.png') });
      }
      t.diagnostic(`First field width ${sizes[0].box}px, text area ${sizes[0].available}px, name ${sizes[0].needed.toFixed(1)}px`);
      for (const [index, size] of sizes.entries()) {
        assert.ok(size.available >= size.needed,
          `Seat ${index + 1} offers ${size.available}px for "${name}" (${size.needed.toFixed(1)}px)`);
      }
    });
  }
}
