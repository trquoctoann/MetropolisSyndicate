// Optional browser checks. Use a local Playwright installation and Microsoft Edge.
// Run with node --test --test-reporter=spec reviews/09-r3.browser.mjs
// PLAYWRIGHT_MODULE can point at an installed Playwright package. EDGE_EXECUTABLE can point at the browser binary.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
const act = name => '[data-w9-act="' + name + '"]';
let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
});
after(async () => { await browser?.close(); });

async function practice(t, width, height) {
  const store = new WebSessionStore({ nowFn: () => 5000 });
  const server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  let p;
  t.after(async () => { try { await p?.close(); } finally { await server.close(); } });
  p = await browser.newPage({ viewport: { width, height }, locale: 'vi-VN', reducedMotion: 'reduce', hasTouch: width <= 360 });
  p.setDefaultTimeout(12000);
  const click = s => p.locator(s).first().click();
  const primary = p.locator('#btn-w9-primary');
  const tile = p.locator('#map-overlay [data-i="1"]').first();
  async function stepBots() {
    for (let i = 0; i < 4 && await primary.getAttribute('data-w9-act') === 'step-bots'; i++) {
      await primary.click();
      await p.waitForTimeout(650);
    }
  }
  await p.goto(server.url);
  await click('#btn-quick-practice');
  await p.locator('#game-view').waitFor({ state: 'visible' });
  await p.waitForTimeout(650);
  await stepBots();
  if (!await tile.count()) await click('#btn-cam-top');
  await tile.press('Enter');
  await click(act('draft-tile'));
  await p.waitForTimeout(550);
  await stepBots();
  await tile.press('Enter');
  await p.locator('[data-btype="R"]').first().waitFor({ state: 'visible' });
  const openDrawer = async () => {
    await click('#w9-sheet .w9-close-btn');
    await click('#btn-open-actions');
    await click('[data-tab="tile"]');
  };
  return { p, click, openDrawer };
}

test('W9-R3c · on a short phone the player can read the last forecast amount by scrolling', async t => {
  const { p, openDrawer } = await practice(t, 360, 640);
  await openDrawer();
  await p.locator('#input-build-type').selectOption('R');
  await p.locator('[data-action="preview-build"]').tap();
  const panel = p.locator('#preview-panel');
  await panel.waitFor({ state: 'visible' });
  const amount = panel.getByText('$2.000', { exact: true }).first();
  await amount.waitFor({ state: 'attached' });
  const readable = () => amount.evaluate(el => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  });
  // Use ordinary scrolling. Programmatic scrollIntoView can move even overflow-hidden containers.
  for (let i = 0; i < 12; i++) {
    if (await readable()) return;
    const box = await panel.boundingBox();
    await p.mouse.move(180, Math.max(60, Math.min(550, box.y + box.height / 2)));
    await p.mouse.wheel(0, 110);
    await p.waitForTimeout(180);
  }
  const sizes = await p.evaluate(() => ['.actions-drawer-card', '#preview-panel', '.desk-column'].map(s => {
    const el = document.querySelector(s);
    const r = el.getBoundingClientRect();
    return [s, r.bottom, r.height, getComputedStyle(el).overflowY];
  }));
  assert.ok(await readable(), 'Projected free cash is clipped. Element, bottom, height and overflow ' + JSON.stringify(sizes));
});

test('W9-R3d · the same #01 build cannot be submitted again in Actions before the inspector receives its reply', async t => {
  const { p, click, openDrawer } = await practice(t, 1440, 900);
  const sent = [], reply = Promise.withResolvers(), gate = Promise.withResolvers();
  p.on('request', r => {
    if (r.url().endsWith('/command')) sent.push(r.postDataJSON().command);
  });
  await p.route('**/command', async route => {
    const response = await route.fetch();
    reply.resolve(response.status());
    await gate.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await click('[data-btype="R"]');
  try {
    await click(act('confirm-tile-build'));
    assert.equal(await reply.promise, 200);
    await openDrawer();
    const submit = p.locator('[data-action="submit-build"]');
    if (await submit.isVisible() && await submit.isEnabled()) {
      await p.locator('#input-build-type').selectOption('R');
      await submit.click();
      await p.waitForTimeout(700);
    }
  } finally {
    gate.resolve();
    await p.waitForTimeout(950);
  }
  assert.deepEqual(sent, [{ type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' }]);
});
