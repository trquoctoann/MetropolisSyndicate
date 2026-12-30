// Wave 09 R4 lobby checks. Use a local Playwright installation and Microsoft Edge.
// Run with node --test --test-reporter=spec reviews/09-r4.browser.mjs
// PLAYWRIGHT_MODULE can point at an installed Playwright package. EDGE_EXECUTABLE can point at the browser binary.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const webDir = fileURLToPath(new URL('../web/', import.meta.url));
let browser, server;
const sample = {};
const oneLine = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const choose = async (p, locale) => {
  await p.locator('.w9-locale-btn[data-locale="' + locale + '"]').click();
  await p.locator('.w9-locale-btn.active[data-locale="' + locale + '"]').waitFor();
};
async function list(p) {
  const updated = p.waitForResponse(r =>
    r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/games');
  await p.locator('#btn-refresh-sessions').click();
  await (await updated).finished();
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await p.locator('.session-item').first().waitFor();
  return oneLine(p.locator('#active-sessions-list'));
}

before(async () => {
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? { executablePath: process.env.EDGE_EXECUTABLE } : { channel: 'msedge' }),
    headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const store = new WebSessionStore({ nowFn: () => 5000 });
  server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  const page = async locale => {
    const p = await browser.newPage({ locale, reducedMotion: 'reduce', viewport: { width: 1440, height: 970 } });
    p.setDefaultTimeout(18000);
    await p.goto(server.url);
    return p;
  };
  const host = await page('vi-VN');
  const notice = async (p, selector) => {
    await p.locator(selector).click();
    await p.locator('#toast-stack .toast').last().waitFor({ state: 'visible' });
    return oneLine(p.locator('#toast-stack'));
  };
  sample.hostHeading = await oneLine(host.locator('#lobby-join-title'));
  await host.locator('#active-sessions-list').filter({ hasText: /\S/ }).waitFor();
  sample.empty = await oneLine(host.locator('#active-sessions-list'));
  sample.joinRequired = await notice(host, '#btn-join-room');
  sample.rejoinRequired = await notice(host, '#btn-rejoin-room');
  await host.locator('#toast-stack .toast').last().waitFor({ state: 'hidden' });
  const settings = ['#setup-credit-mode', '#setup-antitrust-basis'];
  const readValues = async () => Promise.all(settings.map(id => host.locator(id).inputValue()));
  sample.ruleValues = await readValues();
  sample.ruleLabels = await Promise.all(settings.map(id => host.locator(id + ' option:checked').textContent()));
  await host.locator('#setup-session-mode').selectOption('multiplayer');
  await host.locator('#btn-create-game').click();
  await host.locator('#game-view').waitFor({ state: 'visible' });
  sample.created = await oneLine(host.locator('#toast-stack'));

  const guest = await page('en-US');
  sample.english = await list(guest);
  const code = await guest.locator('.btn-join-mp-room').getAttribute('data-room-code');
  await guest.locator('#join-player-name').fill('Lan QA');
  await choose(guest, 'vi');
  sample.vietnamese = await list(guest);
  sample.guestHeading = await oneLine(guest.locator('#lobby-join-title'));
  sample.sameCode = code === await guest.locator('.btn-join-mp-room').getAttribute('data-room-code');
  sample.name = await guest.locator('#join-player-name').inputValue();
  await guest.locator('.btn-join-mp-room').click();
  await guest.locator('#game-view').waitFor({ state: 'visible' });
  sample.joined = await oneLine(guest.locator('#toast-stack'));
  sample.seated = (await guest.locator('#game-view').isVisible()) && (await host.locator('#game-view').isVisible());
});

after(async () => { try { await browser?.close(); } finally { await server?.close(); } });

test('Control · both clients see the same VI heading and the switched guest can join', () => {
  assert.match(sample.hostHeading, /phòng|kết nối/i);
  assert.equal(sample.guestHeading, sample.hostHeading);
  assert.ok(sample.sameCode && sample.seated);
  assert.equal(sample.name, 'Lan QA');
  assert.match(sample.joined, /phòng|ghế|tham gia/i);
});

test('Control · underlying credit and antitrust settings keep their accepted values', () => {
  assert.deepEqual(sample.ruleValues, ['both_ends', 'post_fee']);
});

test('W9-R4a · the Vietnamese empty lobby message follows the chosen language', () => {
  assert.doesNotMatch(sample.empty, /No active games|Configure seats|launch a table/i);
  assert.match(sample.empty, /bàn|phòng|ván|trò chơi/i);
});

test('W9-R4a · missing join and reconnect inputs have actionable Vietnamese feedback', () => {
  const errors = [sample.joinRequired, sample.rejoinRequired];
  for (const message of errors) assert.ok(message);
  assert.doesNotMatch(errors.join(' / '), /enter a room code|both room code|seat token|are required/i);
});

test('W9-R4a · hosting feedback follows the Vietnamese lobby setting', () => {
  assert.doesNotMatch(sample.created, /Hosted Room|share the room code|players/i);
  assert.match(sample.created, /phòng|bàn|ghế/i);
});

test('W9-R4a · live room summary and join control are localized on EN to VI switch', () => {
  assert.ok(sample.english && sample.vietnamese);
  assert.doesNotMatch(sample.vietnamese, /humans claimed|Join \(|Room Full|Year 0|year0_land_draft/i);
  assert.notEqual(sample.vietnamese, sample.english);
});

test('W9-R4a · rule setting labels are readable without exposing the stored enum values', () => {
  assert.doesNotMatch(sample.ruleLabels.join(' / '), /both_ends|post_fee|Section 6 default/i);
});
