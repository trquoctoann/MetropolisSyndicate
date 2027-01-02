// Check sale attribution against the actual bilateral receipt when control changes.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';
import { e } from './10-r1-arena.mjs';
import { sale } from './10-r4-sale.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const store=new WebSessionStore({nowFn:()=>5000});
let server,browser;
before(async()=>{
  const webDir=fileURLToPath(new URL('../web/',import.meta.url));
  server=await startWebServer({webDir,store,port:0,host:'127.0.0.1',sseKeepaliveMs:0});
  browser=await chromium.launch({
    ...(process.env.EDGE_EXECUTABLE?{executablePath:process.env.EDGE_EXECUTABLE}:{channel:'msedge'}),
    headless:true,args:process.env.REVIEW_WEBGL==='1'
      ? ['--enable-unsafe-swiftshader','--use-angle=swiftshader'] : ['--disable-webgl'],
  });
});
after(async()=>{try {await browser?.close();} finally {await server?.close();}});

for(const [year,shares,locale,opts] of [
  [7,5000,'en',{order:false}],
  [7,10141,'vi',{}],
  [7,10141,'en',{repayment:75,incoming:true}],
  [1,5001,'en',{}],
]) {
  test('W10-R4a · Y'+year+' · '+locale+' · '+shares+' shares, '+(opts.incoming?'incoming':'outgoing')+' sale',async t=>{
    const {previewState,proposal,acceptance,deltas}=sale(year,shares,opts);
    const [price]=deltas('direct_trade_receipt');
    const [refund=0]=deltas('insurance_cancelled_refund');
    assert.deepEqual(deltas('construction_contribution'),[]);
    const {gameId}=store.importReplay(e.serializeReplayBundle(e.createReplayBundle(previewState)));
    const page=await browser.newPage({viewport:{width:1280,height:860},reducedMotion:'reduce'});
    t.after(()=>page.close());
    page.setDefaultTimeout(45000);
    const click=css=>page.locator(css).first().click();
    await page.goto(server.url);
    await click('.w9-locale-btn[data-locale="'+locale+'"]');
    await click('.btn-join-session[data-game-id="'+gameId+'"]');
    await click('#btn-reveal-curtain');
    await page.locator('#game-view:not(.hidden)').waitFor();
    await click('#btn-open-actions');
    await click('.desk-tab[data-tab="contracts"]');
    if (opts.incoming) {
      await click('[data-action="preview-accept-trade"][data-offer-id="'+acceptance.offerId+'"]');
    } else {
      for(const [id,value] of [['counterparty','p2'],['role','sell'],['tile',String(proposal.tileIndex)]])
        await page.locator('#trade-'+id).selectOption(value);
      await page.locator('#trade-shares').fill(String(shares));
      await page.locator('#trade-shares').blur();
      await page.locator('#trade-price').fill(String(price));
      await click('[data-action="preview-propose-trade"]');
    }
    const panel=page.locator('#preview-panel:not(.hidden)');
    await panel.waitFor();
    const text=await panel.innerText();
    t.diagnostic(JSON.stringify({price,refund,text}));
    if(locale==='vi' && process.env.REVIEW_R4_SALE_PNG)
      await panel.screenshot({path:process.env.REVIEW_R4_SALE_PNG,animations:'disabled'});
    assert.ok(text.includes('+$'+(price+refund)),'Net change must match actual receipts');
    const flow=await panel.locator('#preview-body').innerText();
    assert.doesNotMatch(flow,/\$(245|440) (share sale proceeds|tiền bán cổ phần)/i,
      'Do not add 240 in avoided construction costs to sale proceeds');
    assert.match(flow,new RegExp('[$]'+price+'(?![0-9])'),'Show the actual sale amount in the forecast');
    if(refund) assert.match(flow,/\$128/);
  });
}
