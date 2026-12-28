import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSessionStore } from '../node/web-session.ts'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {startWebServer} from '../node/web-server.ts'

function table(n = 4, humanCount = 2) {
  let now = 0
  const seed = 'wave06-playtest-01'
  const store = new WebSessionStore({nowFn: () => now})
  const seats = Array.from({length:n}, (_,i) => ({
    id:'p'+(i+1), name:['Alice','Bob','Clara','Devon','Erin','Frank'][i],
    ...(i < humanCount ? {kind:'human'} : {kind:'bot',botStrategy:i===2?'merchant':'civic_politician'})
  }))
  const {gameId:id} = store.createSession({seed,seats,hotseatPrivacy:true})
  const view = (pid='p1') => store.getViewerPayload(id,pid)
  const ready = (pid) => store.setReady(id,pid,true)
  const advance = () => store.advanceStage(id)
  function go() {
    seats.slice(0,humanCount).forEach(s=>ready(s.id))
    const r = advance()
    assert.equal(r.ok,true,JSON.stringify(r.error))
    return r.executedCommand
  }
  const step = () => store.stepBots(id)
  const send = cmd => store.submitPlayerCommand(id,cmd.playerId,cmd)
  while (view().clock.stage === 'year0_draft') {
    const pub = view().publicState
    if (seats.find(s=>s.id===pub.draftOrder[pub.draftCursor]).kind === 'bot') step()
    else go()
  }
  return {store,id,view,ready,go,step,advance,send,tick:ms=>{now+=ms}}
}

function submit(t,cmd) {
  const r=t.send(cmd)
  assert.equal(r.ok,true,JSON.stringify(r.error))
}
function vote(t,kind,playerId) {
  submit(t, {type:'vote_'+kind,playerId,approve:true,...(kind==='antitrust'?{defendantId:'p4'}:{})})
}
function humanFiling(kind) {
  const t=table(4,4)
  if(kind==='antitrust') {
    submit(t,{type:'submit_construction',playerId:'p4',tileIndex:3,action:'build',buildingType:'I'})
    t.go()
    t.go()
  } else {
    for(let i=0;i<6;i++) t.go()
    submit(t,{type:'submit_election_bid',playerId:'p4',candidateId:'p4',campaignSpend:400})
    t.go()
    t.go()
    assert.equal(t.view().publicState.activeMayorId,'p4')
  }
  t.tick(15000)
  for (const p of ['p1','p3','p4']) t.ready(p)
  submit(t,{type:'submit_covert_action',playerId:'p2',action:kind==='antitrust'?{kind,defendantId:'p4'}:{kind}})
  vote(t,kind,'p2')
  t.ready('p2')
  const v=t.view()
  const m=kind==='antitrust'?v.publicState.openAntitrustCases[0]:v.publicState.openNoConfidenceMotion
  assert.equal(m.yesCount,1)
  assert.equal(m.threshold,2)
  assert.equal(v.clock.remainingSeconds,105)
  return t
}
for (const kind of ['antitrust','no_confidence']) {
  test('W6-R3k · prior readiness cannot close a new human '+kind+' vote',()=>{
    const t=humanFiling(kind)
    const result=t.advance()
    assert.equal(t.view().clock.stage,'phase2_negotiation',JSON.stringify(result))
    assert.equal(t.view().clock.remainingSeconds,105)
    vote(t,kind,'p1')
    assert.equal(t.go(),'settle_year')
  })
  test('W6-R3k control · p1 can supply the deciding '+kind+' vote',()=>{
    const t=humanFiling(kind)
    vote(t,kind,'p1')
    assert.equal(t.go(),'settle_year')
    const pub=t.view().publicState
    if(kind==='antitrust') {
      const [lot]=pub.antitrustForcedLots
      assert.equal(lot.tileIndex,3)
      assert.equal(lot.auctionYear,3)
      assert.equal(lot.sharesLocked,13500)
    } else {
      assert.equal(pub.activeMayorId,null)
      t.go()
      assert.equal(t.view().clock.stage,'phase1_election')
    }
  })
}
for(const manual of [false,true]) {
  for(const [n,year,kind] of [[4,2,'antitrust'],[6,8,'no_confidence']]) {
    test('W6-R3j · '+(manual?'Step Bots':'early advance')+' opens '+kind+' and preserves voting time',()=>{
      const t=table(n)
      for(let i=0;i<65;i++){
        const v=t.view()
        if(v.publicState.year===year && v.clock.stage==='phase2_negotiation') break
        t.go()
      }
      assert.equal(t.view().publicState.year,year)
      t.tick(43000)
      t.ready('p1')
      t.ready('p2')
      if(manual) assert.ok(t.step().actionsExecuted>0)
      else assert.equal(t.advance().executedCommand,'bot_public_motion_opened')
      const v=t.view()
      assert.equal(v.clock.remainingSeconds,77)
      assert.deepEqual(v.seats.filter(s=>s.kind==='human').map(s=>s.ready),[false,false])
      assert.equal(t.advance().error.code,'PLAYERS_NOT_READY')
      vote(t,kind,'p1')
      const pub=t.view().publicState
      const m=kind==='antitrust'?pub.openAntitrustCases.find(c=>c.defendantId==='p4'):pub.openNoConfidenceMotion
      assert.equal(m.votes.p1,true)
      assert.equal(t.go(),'settle_year')
    })
  }
}
for(const n of [4,5,6]) {
  test('AC17 · active bots and renewed confirmations complete '+n+' seats through Year 12',()=>{
    const t=table(n)
    let pauses=0
    for(let k=0;k<90 && t.view().clock.stage!=='game_over';k++) {
      if(t.go()==='bot_public_motion_opened') pauses++
    }
    assert.ok(pauses>0)
    assert.equal(t.view().clock.stage,'game_over')
    const r=t.store.exportAndVerifyReplay(t.id)
    assert.equal(r.verified,true)
    assert.equal(r.bundle.commands.filter(c=>c.type==='settle_year').length,12)
    assert.ok(r.bundle.commands.some(c=>c.type==='submit_construction'))
    const copy=t.store.importReplay(r.bundleJson)
    assert.equal(t.store.exportAndVerifyReplay(copy.gameId).bundleJson,r.bundleJson)
  })
}

test('W6-R3j · after Year 1 construction, expiry admits no new orders before settlement',()=>{
  const t=table()
  t.step()
  t.go()
  t.go()
  const log=()=>t.store.exportAndVerifyReplay(t.id,{allowInProgress:true}).bundle.commands
  const before=log()
  assert.ok(before.some(c=>c.type==='submit_construction'))
  t.tick(120000)
  assert.equal(t.step().actionsExecuted,0)
  assert.equal(t.advance().executedCommand,'settle_year')
  assert.deepEqual(log().slice(before.length).map(c=>c.type),['settle_year'])
})

test('W6-R3k control · the original 120 s deadline closes an unanswered vote',()=>{
  const t=humanFiling('antitrust')
  t.tick(105000)
  assert.equal(t.advance().executedCommand,'settle_year')
  assert.deepEqual(t.view().publicState.antitrustForcedLots,[])
})

// Small DOM for gameplay events. Keep notification timers at the instant of handoff.
// Defer one ordinary render when a test needs to control the order of two UI updates.
function element(){
  const classes=new Set()
  return {
    style:{}, dataset:{}, value:'', children:[], events:{},
    set innerHTML(html){this.html=html;this.children=[]},
    get innerHTML(){return this.html??''},
    set textContent(s){this.label=s;this.children=[]},
    get textContent(){return this.label??''},
    classList:{
      contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c),
      toggle:(c,on=!classes.has(c))=>on?classes.add(c):classes.delete(c)
    },
    addEventListener(event,fn){this.events[event]=fn},
    appendChild(child){this.children.push(child)},
    replaceChildren(...children){this.children=children},
    insertBefore(){},querySelectorAll(){return []}
  }
}
async function desk(run) {
  const t=table(4,4)
  const h=await startWebServer({host:'127.0.0.1',port:0,store:t.store})
  const requests=[]
  try {
    const nodes=new Map()
    const el=id=>{
      if(!nodes.has(id)) nodes.set(id,element())
      return nodes.get(id)
    }
    el('setup-view').classList.add('hidden')
    el('privacy-curtain').classList.add('hidden')
    const click=(id,dataset={})=>el(id).events.click({target:{closest:()=>({dataset})}})
    let pending
    function deferNextRender(){
      const waiting=Promise.withResolvers(), proceed=Promise.withResolvers()
      pending={waiting,proceed}
      return {started:waiting.promise,finish:proceed.resolve}
    }
    const ctx={
      document:{getElementById:el,querySelector:el,querySelectorAll:()=>[],createElement:element},
      setInterval(){},setTimeout(){},CSS:{escape:s=>s},
      fetch:(path,opts)=>{
        const next=pending
        pending=null
        const request=fetch(h.url+path,opts).then(async response=>{
          if(next){
            next.waiting.resolve()
            await next.proceed.promise
          }
          return response
        })
        requests.push(request)
        return request
      }
    }
    const src=readFileSync('web/app.js','utf8').split('// ==================== BOOT')[0]
    vm.runInNewContext(src+'\nwireEvents(); globalThis.ui={appState,applyViewPayload,handleDeskAction,refreshCurrentView}',ctx)
    const ui=ctx.ui
    const opening=await fetch(h.url+'/api/games/'+t.id+'/view?viewer=p1')
    ui.applyViewPayload((await opening.json()).view)
    const switchSeat=()=>click('seat-switcher',{switchViewer:'p2'})
    const reveal=()=>click('btn-reveal-curtain')
    await run({el,click,ui,switchSeat,reveal,deferNextRender})
  } finally {
    await Promise.allSettled(requests)
    await h.close()
  }
}
test('W6-R2b control · normal handoff waits for Reveal and loads Bob',()=>desk(async({el,ui,switchSeat,reveal})=>{
  await switchSeat()
  assert.equal(el('privacy-curtain').classList.contains('hidden'),false)
  assert.equal(el('viewer-private-strip').innerHTML,'')
  assert.match(el('curtain-player-name').textContent,/Bob/)
  await reveal()
  assert.equal(ui.appState.view.viewerId,'p2')
  assert.equal(el('privacy-curtain').classList.contains('hidden'),true)
}))
test('W6-R2c · the outgoing seat’s bid confirmation ends at handoff',()=>desk(async({el,ui,switchSeat,reveal})=>{
  ui.appState.selectedTileIndex=9
  el('input-primary-bid').value='490'
  el('input-backup-bid').value='0'
  await ui.handleDeskAction({dataset:{action:'submit-sealed-bid'}})
  assert.equal(ui.appState.view.privateState.ownSealedBids[0].primaryTile,9)
  await switchSeat()
  const texts=()=>el('toast-stack').children.map(n=>n.textContent)
  const during=texts()
  await reveal()
  assert.equal(ui.appState.view.viewerId,'p2')
  const after=texts()
  assert.deepEqual([during,after].map(messages=>messages.filter(s=>/sealed bid on #9/i.test(s))),[[],[]])
}))
test('W6-R2d · a previous desk refresh finishing last must leave Bob selected',()=>desk(async({ui,switchSeat,reveal,deferNextRender})=>{
  const render=deferNextRender()
  const refresh=ui.refreshCurrentView()
  await render.started
  await switchSeat()
  await reveal()
  assert.equal(ui.appState.view.viewerId,'p2')
  render.finish()
  await refresh
  assert.equal(ui.appState.viewerId,'p2')
  assert.equal(ui.appState.view.viewerId,'p2')
}))
test('W6-R2d · Back to Lobby during loading must keep the lobby open',()=>desk(async({el,click,switchSeat,reveal,deferNextRender})=>{
  await switchSeat()
  const render=deferNextRender()
  const opening=reveal()
  await render.started
  await click('btn-cancel-curtain')
  assert.equal(el('setup-view').classList.contains('hidden'),false)
  render.finish()
  await opening
  assert.equal(el('game-view').classList.contains('hidden'),true)
  assert.equal(el('setup-view').classList.contains('hidden'),false)
}))
