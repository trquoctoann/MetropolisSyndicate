// Codex acceptance checks for decision consequences on the real HTTP client.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { e, issued, y7, trade, bundle, commands, act, pv } from './10-r1-arena.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const store = new WebSessionStore({nowFn:()=>5000});
let server, browser;
before(async () => {
  const webDir = fileURLToPath(new URL('../web/', import.meta.url));
  server = await startWebServer({webDir,store,port:0,host:'127.0.0.1',sseKeepaliveMs:0});
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? {executablePath: process.env.EDGE_EXECUTABLE} : {channel:'msedge'}),
    headless:true, args:process.env.REVIEW_WEBGL==='1'
      ? ['--enable-unsafe-swiftshader','--use-angle=swiftshader'] : ['--disable-webgl'],
  });
});
after(async () => {
  try { await browser?.close(); } finally { await server?.close(); }
});
async function desk(t,state,tab,locale='en') {
  const {gameId} = store.importReplay(e.serializeReplayBundle(e.createReplayBundle(state)));
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  t.after(()=>page.close());
  page.setDefaultTimeout(25000);
  await page.goto(server.url);
  await page.locator('.w9-locale-btn[data-locale="'+locale+'"]').first().click();
  await page.locator('.btn-join-session[data-game-id="'+gameId+'"]').click();
  await page.locator('#btn-reveal-curtain').click();
  await page.locator('#game-view:not(.hidden)').waitFor();
  await page.locator('#btn-open-actions').click();
  await page.locator('.desk-tab[data-tab="'+tab+'"]').click();
  return page;
}

test('W10-R1b control · Y7 bank repayment has a private refund warning in Vietnamese',async t=>{
  const p = await desk(t,y7,'finance','vi');
  await p.locator('#bank-amount').fill('75');
  const text = await p.locator('#bank-clarity-live').innerText();
  assert.match(text,/ins-y7-p0-3/);
  assert.match(text,/128/);
});

test('W10-R1b · a sale reducing insurance capacity warns the seller before commitment',async t=>{
  const p = await desk(t,y7,'contracts');
  for (const [id,value] of [['counterparty',trade.counterpartyId],['role','sell'],['tile',String(trade.tileIndex)]]) {
    await p.locator('#trade-'+id).selectOption(value);
  }
  await p.locator('#trade-shares').fill(String(trade.shareAmount));
  await p.locator('#trade-price').fill(String(trade.cashPrice));
  await p.locator('[data-action="preview-propose-trade"]').click();
  await p.locator('#preview-panel:not(.hidden)').waitFor();
  const text = await p.locator('#actions-drawer').innerText();
  assert.ok(text.includes('128') && text.includes('ins-y7-p0-3'),
    'The seller needs a conditional warning about ins-y7-p0-3 and its $128 refund. Preview received: '+await p.locator('#preview-body').innerText());
});

test('W10-R1c · recession forecasts explain recovery instead of advertising normal spending thresholds',async t=>{
  const p = await desk(t,issued,'finance');
  await p.locator('#bank-amount').fill('320');
  const text = await p.locator('#bank-clarity-live').innerText();
  assert.doesNotMatch(text,/\+3 Heat|Cooling:\s*-8/);
  assert.match(text,/recovery|recover|\+10/i);
});

test('W10-R1d · eligible veto voter sees the normalized stimulus transfer before voting',async t=>{
  const p = await desk(t,issued,'finance');
  await p.locator('[data-action="vote-veto"]').first().waitFor();
  const text = await p.locator('#politics-panel').innerText();
  assert.match(text,/\$50\b|\b50\s*\$/);
});

function tenderTable() {
  const i=commands.findIndex(c=>c.decreeId==='decree-y10-1');
  const config=e.buildWave10Config({modules:{municipalTendersEnabled:true}});
  return e.replayFromBundle({...bundle, config, formatVersion:e.WAVE10_REPLAY_FORMAT_VERSION,
    commands:commands.slice(0,i)}).finalState;
}

test('W10-R1f · a cleared sealed quote stays empty through a locale switch',async t=>{
  const p=await desk(t,tenderTable(),'tile');
  await p.locator('#tender-quote').fill('');
  assert.equal(await p.locator('#tender-quote').inputValue(),'');
  await p.locator('#btn-close-actions-drawer').click();
  await p.locator('#btn-open-menu').click();
  await p.locator('#w9-sheet button[data-w9-act="set-locale"][data-locale="vi"]').click();
  await p.keyboard.press('Escape');
  await p.locator('#btn-open-actions').click();
  await p.locator('#tender-quote').waitFor();
  assert.equal(await p.locator('#tender-quote').inputValue(),'','A cleared value is an unfinished edit');
});

test('W10-R1f · a qualified seat with zero AP sees why the quote control is unavailable',async t=>{
  let s=tenderTable();
  for(const tileIndex of [1,6,11]) s=act(s,{type:'submit_covert_action',playerId:'p1',action:{kind:'security',tileIndex}});
  assert.equal(e.buildViewerTenderClarity(...pv(s,'p1')).blockedSummaryCode,'INSUFFICIENT_AP');
  const p=await desk(t,s,'tile');
  await p.locator('#municipal-tenders-card').waitFor();
  const text=await p.locator('#municipal-tenders-card').innerText();
  assert.match(text,/no (?:remaining )?AP|not enough AP|insufficient AP|0 AP|AP (?:remaining|left)[: ]+0|need.*1 AP|out of AP/i);
});
