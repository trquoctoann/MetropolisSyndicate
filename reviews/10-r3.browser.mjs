// Independent browser checks for a second action after a real Y7 bank repayment.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { e, bundle, commands, snapshots, y7, act, settle } from './10-r1-arena.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const store = new WebSessionStore({nowFn:()=>5000});
const prefix = commands.slice(0,y7.commandLog.length).filter((c,i)=>!(
  snapshots[i].year===7 && c.playerId==='p1' && c.type==='submit_construction'));
const initial = e.replayFromBundle({...bundle,commands:prefix}).finalState;
const dem = {type:'submit_construction',playerId:'p1',tileIndex:3,action:'demolish'};
let server, browser;
before(async()=>{
  const webDir = fileURLToPath(new URL('../web/',import.meta.url));
  server = await startWebServer({webDir,store,port:0,host:'127.0.0.1',sseKeepaliveMs:0});
  browser = await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE ? {executablePath:process.env.EDGE_EXECUTABLE} : {channel:'msedge'}),
    headless:true, args:process.env.REVIEW_WEBGL==='1'
      ? ['--enable-unsafe-swiftshader','--use-angle=swiftshader'] : ['--disable-webgl'],
  });
});
after(async()=>{try { await browser?.close(); } finally { await server?.close(); }});

for (const [locale,amount] of [['en',10],['en',11],['vi',75]]) {
  test('W10-R3a · '+locale+' · demolition after repaying '+amount+' shows a consistent current refund', async t=>{
    const state = act(initial,{type:'bank_repay',playerId:'p1',amount});
    const actual = settle(act(state,dem));
    const refund = actual.ledger.filter(x=>x.year===7 && x.playerId==='p1' &&
      x.kind==='insurance_cancelled_refund').reduce((n,x)=>n+x.cashDelta,0);
    assert.equal(refund,amount<=10?0:128);
    const {gameId} = store.importReplay(e.serializeReplayBundle(e.createReplayBundle(state)));
    const forecast = store.previewForViewer(gameId,'p1',dem).insuranceRisk;
    assert.equal(forecast.totalRefundAtLock,refund);
    assert.equal(forecast.projectedExposureFloor,2010-amount);
    const page = await browser.newPage({viewport:{width:1280,height:860},reducedMotion:'reduce'});
    t.after(()=>page.close());
    page.setDefaultTimeout(30000);
    const click = css=>page.locator(css).first().click();
    await page.goto(server.url);
    await click('.w9-locale-btn[data-locale="'+locale+'"]');
    await click('.btn-join-session[data-game-id="'+gameId+'"]');
    await click('#btn-reveal-curtain');
    await page.locator('#game-view:not(.hidden)').waitFor();
    await click('#btn-open-menu');
    await click('#w9-sheet button[data-w9-act="open-plots"]');
    await click('#w9-sheet button[data-w9-act="inspect-from-modal"][data-tile="3"]');
    await page.locator('#w9-sheet button[data-w9-act="quick-trade"]').first().waitFor();
    await page.keyboard.press('Escape');
    await click('#btn-open-actions');
    await click('.desk-tab[data-tab="tile"]');
    await page.locator('#input-build-action').selectOption('demolish');
    await click('[data-action="preview-build"]');
    const panel = page.locator('#preview-body');
    const note = panel.locator('[data-w10-post-step2-insurance-note]');
    await note.waitFor();
    const text = await panel.innerText();
    t.diagnostic(JSON.stringify({amount,refund,text}));
    if (locale==='vi' && process.env.REVIEW_R3_FORECAST_PNG) {
      await panel.screenshot({path:process.env.REVIEW_R3_FORECAST_PNG,animations:'disabled'});
    }
    if (refund>0) {
      assert.match(text,/128/);
      const issues = [];
      if (/future lock only · \$0 current refund|with \$0 current refund|hoàn phí hiện tại \$0|với hoàn phí \$0/i.test(await note.innerText()))
        issues.push('The current refund totals 128. Only the extra refund from demolition is zero.');
      if (/\(sale proceeds or loan\)|\(từ bán cổ phần hoặc vay\)/i.test(text))
        issues.push('The only inflow is an insurance refund.');
      if (/conditional seller insurance risk|rủi ro bảo hiểm bên bán|capacity drops 1 → 1|hạn mức giảm 1 → 1/i.test(text))
        issues.push('There is no seller or change to current capacity in this forecast.');
      assert.deepEqual(issues,[]);
    } else {
      assert.doesNotMatch(text,/ins-y7-p0-3/);
    }
  });
}
