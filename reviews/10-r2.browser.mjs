// Independent R2 review of the existing deal cards in Edge, using actual arena command prefixes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { e, open, act } from './10-r1-arena.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const store = new WebSessionStore({ nowFn: () => 5000 });
let server, browser;
before(async () => {
  const webDir = fileURLToPath(new URL('../web/', import.meta.url));
  server = await startWebServer({ webDir, store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? {executablePath: process.env.EDGE_EXECUTABLE} : {channel:'msedge'}),
    headless:true, args:process.env.REVIEW_WEBGL==='1'
      ? ['--enable-unsafe-swiftshader','--use-angle=swiftshader'] : ['--disable-webgl'],
  });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});

async function readCard(t, state, id, language) {
  const {gameId}=store.importReplay(e.serializeReplayBundle(e.createReplayBundle(state)));
  if (store.getViewerPayload(gameId,id).clock.stage==='phase1_decrees') {
    assert.ok(store.advanceStage(gameId,{force:true}).ok);
  }
  const page=await browser.newPage({viewport:{width:1280,height:860},reducedMotion:'reduce'});
  t.after(()=>page.close());
  page.setDefaultTimeout(30000);
  await page.goto(server.url);
  await page.locator('.w9-locale-btn[data-locale="'+language+'"]').first().click();
  await page.locator('.session-seat-select[data-game-id="'+gameId+'"]').selectOption(id);
  await page.locator('.btn-join-session[data-game-id="'+gameId+'"]').click();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="contracts"]').click();
  const card=page.locator('#negotiation-suggestion-panel:not(.hidden)');
  await card.waitFor();
  const text=await card.innerText();
  await card.locator('[data-action="apply-negotiation-suggestion"]').click();
  return text;
}

test('W10-R2b · year 1 loan due in year 3 displays three interest charges in English',async t=>{
  const text=await readCard(t,open(1),'p2','en');
  assert.match(text,/\b300\b/);
  assert.match(text,/\b90\b/);
});

test('W10-R2c · year 4 partial funding shows the two actual one-year plus Book deltas in Vietnamese',async t=>{
  const state=act(open(4),{type:'submit_sealed_bid',playerId:'p1',primaryTile:7,primaryBid:506});
  const text=await readCard(t,state,'p1','vi');
  assert.match(text,/\b50\b/);
  assert.match(text,/\b37\b/);
  assert.match(text,/\b13\b/);
});
