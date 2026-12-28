import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {WebSessionStore} from '../node/web-session.ts'
import {startWebServer} from '../node/web-server.ts'

function table(n=4) {
  let now=0
  const store=new WebSessionStore({nowFn:()=>now})
  const seats=['Alice','Bob','Clara','Devon','Erin','Frank'].slice(0,n)
    .map((name,i)=>({id:'p'+(i+1),name,kind:'human'}))
  const {gameId:id}=store.createSession({seed:'wave06-r4',seats,hotseatPrivacy:true})
  const view=(pid='p1')=>store.getViewerPayload(id,pid)
  const ready=(pid)=>store.setReady(id,pid,true)
  const advance=()=>store.advanceStage(id)
  function go() {
    for (const seat of seats) ready(seat.id)
    const result=advance()
    assert.ok(result.ok,JSON.stringify(result.error))
    return result.executedCommand
  }
  function send(playerId,type,fields={}) {
    const result=store.submitPlayerCommand(id,playerId,{type,playerId,...fields})
    assert.ok(result.ok,JSON.stringify(result.error))
    return result.payload
  }
  while(view().clock.stage==='year0_draft') go()
  const plot=pid=>view().publicState.tiles.find(t=>t.ownerCEO===pid).index
  const build=pid=>send(pid,'submit_construction',{tileIndex:plot(pid),action:'build',buildingType:'I'})
  const file=(pid,defendantId)=>send(pid,'submit_covert_action',{
    action:defendantId?{kind:'antitrust',defendantId}:{kind:'no_confidence'}
  })
  return {store,id,view,ready,advance,go,send,plot,build,file,tick:ms=>{now+=ms}}
}

for(const n of [4,5,6]) {
  test('W6-R3k · '+n+' human seats, second case preserves the first ballot and original deadline',()=>{
    const t=table(n)
    t.build('p3')
    t.build('p4')
    t.go()
    t.go()
    t.file('p2','p4')
    t.send('p1','vote_antitrust',{defendantId:'p4',approve:true})
    t.ready('p1')
    t.tick(27000)
    t.store.togglePause(t.id,'p1')
    t.tick(41000)
    t.store.togglePause(t.id,'p1')
    t.file('p2','p3')
    const v=t.view()
    assert.equal(v.seats.some(s=>s.ready),false)
    assert.equal(v.clock.remainingSeconds,93)
    const cases=v.publicState.openAntitrustCases
    assert.equal(cases.length,2)
    assert.equal(cases.find(c=>c.defendantId==='p4').votes.p1,true)
    assert.equal(cases.find(c=>c.defendantId==='p3').yesCount,0)
    t.tick(92999)
    assert.equal(t.advance().error.code,'PLAYERS_NOT_READY')
    t.send('p1','vote_antitrust',{defendantId:'p3',approve:false})
    t.tick(1)
    assert.equal(t.advance().executedCommand,'settle_year')
  })
}

function elect(t) {
  while(t.view().publicState.year<4) t.go()
  t.send('p4','submit_election_bid',{candidateId:'p4',campaignSpend:400})
  assert.equal(t.go(),'resolve_election')
  assert.equal(t.view().publicState.activeMayorId,'p4')
}

test('W6-R3k · duplicate and declined filings preserve readiness, a distinct motion clears it',()=>{
  const t=table()
  t.build('p3')
  elect(t)
  t.go()
  t.file('p1','p3')
  t.send('p2','vote_antitrust',{defendantId:'p3',approve:true})
  t.ready('p2')
  const before=t.view()
  const invalid=t.store.submitPlayerCommand(t.id,'p3',{
    type:'submit_covert_action',playerId:'p3',action:{kind:'antitrust',defendantId:'p3'}
  })
  assert.equal(invalid.error.code,'CANNOT_SUE_SELF')
  assert.deepEqual(t.view(),before)
  t.file('p4','p3')
  const duplicate=t.view()
  assert.deepEqual(duplicate.seats,before.seats)
  assert.deepEqual(duplicate.publicState.openAntitrustCases,before.publicState.openAntitrustCases)
  t.file('p1')
  assert.equal(t.view().seats.some(s=>s.ready),false)
  assert.equal(t.view().publicState.openNoConfidenceMotion.targetMayorId,'p4')
  assert.deepEqual(t.view().publicState.openAntitrustCases,before.publicState.openAntitrustCases)
  assert.equal(t.go(),'settle_year')
})

// Use the submitted event handlers and live HTTP views. Control completion order
// without changing the payload, server clock, command order or front-end source.
function node() {
  const classes=new Set()
  return {
    events:{},style:{},dataset:{},children:[],value:'',disabled:false,
    get innerHTML(){return this.html??''},
    set innerHTML(s){this.html=s;this.children=[]},
    get textContent(){return this.label??''},
    set textContent(s){this.label=s;this.children=[]},
    classList:{
      contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c),
      toggle:(c,yes=!classes.has(c))=>yes?classes.add(c):classes.delete(c)
    },
    addEventListener(name,fn){this.events[name]=fn},
    appendChild(child){this.children.push(child)},
    replaceChildren(...items){this.children=items},
    querySelectorAll(){return []},insertBefore(){},remove(){}
  }
}
async function desk(run) {
  const t=table()
  const h=await startWebServer({host:'127.0.0.1',port:0,store:t.store})
  const pending=[]
  const gates=[]
  try {
    const nodes=new Map()
    function el(key) {
      if(!nodes.has(key)) nodes.set(key,node())
      return nodes.get(key)
    }
    for(const id of ['setup-view','privacy-curtain','replay-modal']) el(id).classList.add('hidden')
    const visible=id=>!el(id).classList.contains('hidden')
    function click(id,dataset={}){
      if(!el(id).disabled) return el(id).events.click({target:{closest:()=>({dataset})}})
    }
    const handoff=pid=>click('seat-switcher',{switchViewer:pid})
    const reveal=()=>click('btn-reveal-curtain')
    let next
    function delay() {
      const gate={start:Promise.withResolvers(),end:Promise.withResolvers()}
      gates.push(gate)
      next=gate
      return {started:gate.start.promise,finish:gate.end.resolve}
    }
    const ctx={
      document:{getElementById:el,querySelector:el,querySelectorAll:()=>[],createElement:node},
      CSS:{escape:x=>x},setTimeout(){},setInterval(){},
      fetch(path,opts) {
        const gate=next
        next=null
        const request=fetch(h.url+path,opts).then(async response=>{
          if (gate) {
            gate.start.resolve()
            await gate.end.promise
          }
          return response
        })
        pending.push(request)
        return request
      }
    }
    const src=readFileSync('web/app.js','utf8').split('// ==================== BOOT')[0]
    vm.runInNewContext(src+'\nwireEvents(); globalThis.ui={appState,handleDeskAction,refreshCurrentView,applyViewPayload}',ctx)
    const ui=ctx.ui
    const state=ui.appState
    const act=(action,offerId)=>ui.handleDeskAction({dataset:{action,offerId}})
    const refresh=()=>ui.refreshCurrentView()
    const opening=await fetch(h.url+'/api/games/'+t.id+'/view?viewer=p1')
    ui.applyViewPayload((await opening.json()).view)
    await run({t,el,visible,click,handoff,reveal,delay,state,act,refresh})
  } finally {
    for(const gate of gates) gate.end.resolve()
    await Promise.allSettled(pending)
    await h.close()
  }
}
test('R4 banner · a real Year 4 election, decree, veto and negotiation follow the same clock',()=>desk(async({t,el,refresh})=>{
  elect(t)
  await refresh()
  const banner=()=>el('center-status-banner').innerHTML
  assert.match(banner(),/Year 4 Phase 1 .*Decrees/)
  t.send('p4','issue_mayor_decree',{decree:{kind:'subsidy',targetType:'district',target:'Q1'}})
  t.tick(30000)
  await refresh()
  assert.match(banner(),/Phase 2 .*Veto Window/)
  t.tick(30000)
  await refresh()
  assert.match(banner(),/Phase 2 Negotiation/)
  assert.equal(t.view().clock.remainingSeconds,90)
}))

for(const action of ['submit-sealed-bid','preview-sealed-bid','btn-toggle-ready','send-chat']) {
  test('W6-R2c/d · late '+action+' completion leaves the next player at their own desk',()=>desk(async({el,click,handoff,reveal,delay,state,act,t})=>{
    state.selectedTileIndex=9
    el('input-primary-bid').value='490'
    el('input-backup-bid').value='0'
    el('chat-input').value='Will you fund I1?'
    el('chat-recipient').value='p2'
    const gate=delay()
    const prior=action.startsWith('btn-')?click(action):act(action)
    await gate.started
    await handoff('p2')
    await reveal()
    const bob=state.view
    assert.equal(bob.viewerId,'p2')
    gate.finish()
    await prior
    assert.equal(state.view,bob)
    assert.equal(state.preview,null)
    assert.equal(el('toast-stack').children.length,0)
    if(action==='submit-sealed-bid') assert.equal(t.view().privateState.lockedCash,490)
    if(action==='send-chat') assert.equal(bob.chatMessages.at(-1).text,'Will you fund I1?')
    if(action==='btn-toggle-ready') assert.ok(bob.seats.find(s=>s.id==='p1').ready)
  }))
}
test('W6-R2e · two Reveal clicks during one load still open a usable desk',()=>desk(async({t,handoff,reveal,visible,state,delay,el,click})=>{
  await handoff('p2')
  const gate=delay()
  const loading=reveal()
  await gate.started
  if(visible('privacy-curtain')) await reveal()
  const covered=visible('privacy-curtain') || !visible('game-view')
  gate.finish()
  await loading
  const loaded=state.view?.viewerId??null
  const rendered=!!el('viewer-private-strip').innerHTML
  await click('btn-toggle-ready')
  const ready=t.view('p2').seats.find(s=>s.id==='p2').ready
  assert.deepEqual({covered,selected:state.viewerId,loaded,rendered,ready},
    {covered:true,selected:'p2',loaded:'p2',rendered:true,ready:true})
  assert.equal(visible('privacy-curtain'),false)
}))

test('W6-R2e control · a single Reveal opens Bob and lets him mark Ready',()=>desk(async({t,handoff,reveal,visible,state,delay,click})=>{
  await handoff('p2')
  const gate=delay()
  const loading=reveal()
  await gate.started
  const covered=visible('privacy-curtain')
  gate.finish()
  await loading
  assert.ok(covered)
  assert.equal(visible('privacy-curtain'),false)
  assert.equal(state.view.viewerId,'p2')
  await click('btn-toggle-ready')
  assert.equal(t.view('p2').seats.find(s=>s.id==='p2').ready,true)
}))

test('Wave 06 negotiation · trade, split funding, majority transfer, settlement and replay',()=>desk(async({t,el,act,state,handoff,reveal,refresh})=>{
  const tileIndex=t.plot('p1')
  const tile=()=>state.view.publicState.tiles[tileIndex]
  const me=()=>state.view.privateState
  const seat=async pid=>{
    await handoff(pid)
    await reveal()
    assert.equal(state.view.viewerId,pid)
  }
  function terms(values) {
    for(const [key,value] of Object.entries(values)) el(key).value=String(value)
  }
  function sell(to,shares,price) {
    terms({'trade-counterparty':to,'trade-role':'sell','trade-tile':tileIndex,
      'trade-shares':shares,'trade-price':price})
  }
  const opening=t.view().privateState.cash
  assert.equal(tile().basePrice,300)
  sell('p2',1111,250)
  await act('preview-propose-trade')
  assert.equal(state.preview.projectedCashAfterOneTimeCost,opening+250)
  await act('propose-trade')
  await seat('p2')
  const trade=me().ownDirectTradeOffers.at(-1)
  assert.equal(trade.shareAmount,1111)
  await act('preview-accept-trade',trade.id)
  assert.equal(state.preview.oneTimeCost,250)
  await act('accept-trade',trade.id)
  assert.equal(tile().shares.p2,1111)
  assert.equal(me().cash,1950)
  terms({'contract-counterparty':'p1','contract-role':'funder','contract-tile':tileIndex,
    'contract-building-type':'I','contract-funder-amount':100})
  await act('preview-propose-contract')
  assert.equal(state.preview.oneTimeCost,100)
  await act('propose-contract')
  await seat('p1')
  const contract=me().ownConditionalConstructionOffers.at(-1)
  await act('preview-accept-contract',contract.id)
  assert.equal(state.preview.oneTimeCost,50)
  await act('accept-contract',contract.id)
  assert.equal(me().lockedCash,50)
  assert.equal(me().apRemaining,2)
  assert.equal(t.view('p2').privateState.lockedCash,100)
  sell('p3',8889,310)
  await act('propose-trade')
  await seat('p3')
  await act('accept-trade',me().ownDirectTradeOffers.at(-1).id)
  assert.equal(tile().ownerCEO,'p3')
  assert.equal(tile().actingCEO,'p1')
  assert.equal(t.go(),'settle_year')
  await refresh()
  assert.equal(tile().actingCEO,'p3')
  assert.equal(tile().building.type,'I')
  assert.equal(tile().totalShares,13500)
  assert.deepEqual({...tile().shares},{p1:1167,p2:3444,p3:8889})
  for(const pid of ['p1','p2']) assert.equal(t.view(pid).privateState.lockedCash,0)
  for(let i=0;i<70 && t.view().clock.stage!=='game_over';i++) t.go()
  const replay=t.store.exportAndVerifyReplay(t.id)
  assert.equal(replay.verified,true)
  const copy=t.store.importReplay(replay.bundleJson)
  assert.equal(t.store.exportAndVerifyReplay(copy.gameId).bundleJson,replay.bundleJson)
}))

test('W6-R2f · a completed replay must stay associated with the table that produced it',()=>desk(async({t,el,click,visible,state,delay,refresh})=>{
  for(let i=0;i<70 && t.view().clock.stage!=='game_over';i++) t.go()
  await refresh()
  assert.equal(state.view.publicState.phase,'game_over')
  assert.equal(el('btn-export-replay').disabled,false)
  await click('btn-export-replay')
  const original=el('replay-json-textarea').value
  assert.equal(original,t.store.exportAndVerifyReplay(t.id).bundleJson)
  assert.ok(el('replay-modal-title').textContent.includes(t.id))
  await click('btn-close-replay-modal')
  const gate=delay()
  const exportAgain=click('btn-export-replay')
  await gate.started
  await click('btn-back-lobby')
  el('setup-seed').value='r4-second-table'
  el('setup-credit-mode').value='both_ends'
  el('setup-antitrust-basis').value='post_fee'
  for(const id of ['setup-hotseat-privacy','setup-antitrust-hubs','setup-insurance-enabled','setup-politics-enabled']) el(id).checked=true
  await click('btn-create-game')
  gate.finish()
  await exportAgain
  assert.notEqual(state.gameId,t.id)
  assert.equal(state.view.publicState.year,0)
  const mislabeled=visible('replay-modal') && el('replay-modal-title').textContent.includes(state.gameId)
    && el('replay-json-textarea').value===original
  assert.equal(mislabeled,false,'Year 12 replay from '+t.id+' displayed as '+el('replay-modal-title').textContent)
}))
