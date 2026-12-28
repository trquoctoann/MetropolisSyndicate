import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSessionStore } from '../node/web-session.ts'
import { startWebServer } from '../node/web-server.ts'
import {
  buildPublicState, buildPlayerPrivateState, createGame, applyCommand, getCurrentDraftPlayer,
  assertStateInvariants, createReplayBundle, serializeReplayBundle, deserializeExactJson
} from '../engine/index.ts'
import { buildWave05BaselineConfig } from '../sim/index.ts'

const seats = (n = 4) => Array.from({length: n}, (_,i) => ({id:'p'+(i+1), name:'Seat '+(i+1), kind:'human'}))
function game(n = 4) {
  let s = createGame({players:seats(n), seed:'web-61', config:buildWave05BaselineConfig()})
  for (const i of [1,2,3,5,6,7].slice(0,n))
    s = act(s,{type:'year0_draft_land', playerId:getCurrentDraftPlayer(s), tileIndex:i})
  return s
}
function act(s, ...cmds) {
  for(const cmd of cmds) {
    const r = applyCommand(s,cmd)
    assert.equal(r.ok,true,JSON.stringify(r.error))
    assertStateInvariants(r.state)
    s = r.state
  }
  return s
}
const land = (s,id='p1') => s.tiles.find(t => t.ownerCEO === id).index
const build = (s,id='p1') => ({type:'submit_construction',playerId:id,tileIndex:land(s,id),action:'build',buildingType:'I'})
const sale = (s,amount=10000,price=317) => ({type:'propose_direct_trade', proposerId:'p1',counterpartyId:'p2',
  sellerId:'p1', buyerId:'p2', tileIndex:land(s),shareAmount:amount,cashPrice:price})
const accept = (s,p='p2') => ({type:'accept_direct_trade',playerId:p,offerId:s.directTradeOffers.at(-1).id})
const bid = (id,amount=490) => ({type:'submit_sealed_bid',playerId:id,primaryTile:9,primaryBid:amount})
const settle = {type:'settle_year'}, next = {type:'advance_next_year'}

// Use a deterministic controller clock and a real Year 4 election.
function council() {
  const s = act(game(),settle,next,settle,next,settle,next,
    {type:'submit_election_bid',playerId:'p3',candidateId:'p3',campaignSpend:400},
    {type:'resolve_election'})
  let now=0
  const store=new WebSessionStore({nowFn:()=>now})
  const {gameId:id}=store.importReplay(serializeReplayBundle(createReplayBundle(s)))
  const view=(pid='p1')=>store.getViewerPayload(id,pid)
  if (view().clock.paused) store.togglePause(id,'p1')
  assert.equal(view().publicState.activeMayorId,'p3')
  return {store,id,view,send:cmd=>store.submitPlayerCommand(id,cmd.playerId??cmd.proposerId,cmd),
    advance:()=>store.advanceStage(id),tick:ms=>{now+=ms}}
}
const issue = decree => ({type:'issue_mayor_decree',playerId:'p3',decree})

async function withServer(run) {
  const h=await startWebServer({host:'127.0.0.1',port:0})
  try {
    const api=async(path,payload)=>{
      const res=await fetch(h.url+'/api/games'+path,payload===undefined?{}:{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
      })
      const raw=await res.text()
      return {status:res.status,body:deserializeExactJson(raw),raw}
    }
    await run(api)
  } finally { await h.close() }
}

function mixed(n=4) {
  let now=0
  const store=new WebSessionStore({nowFn:()=>now})
  const roster=seats(n).map((s,i)=>i<2?s:{...s,kind:'bot',botStrategy:i===2?'merchant':'civic_politician'})
  const {gameId:id}=store.createSession({seed:'wave06-playtest-01',seats:roster})
  const view=()=>store.getViewerPayload(id,'p1')
  const tick=ms=>{now+=ms}
  // The in-process review harness checks the command history without exposing it to live players.
  const commands=()=>store.exportAndVerifyReplay(id,{allowInProgress:true}).bundle.commands
  const step=()=>store.stepBots(id)
  const go=()=>{
    for (const pid of ['p1','p2']) store.setReady(id,pid,true)
    const res=store.advanceStage(id)
    assert.equal(res.ok,true,JSON.stringify(res.error))
    return res
  }
  while(view().publicState.phase==='year0_land_draft') {
    const p=view().publicState
    const actor=p.draftOrder[p.draftCursor]
    if (roster.find(s=>s.id===actor).kind==='bot') step()
    else go()
  }
  return {store,id,view,tick,commands,step,go}
}

function liquidation() {
  let s=game()
  s=act(s,build(s),settle,next,
    {type:'submit_covert_action',playerId:'p2',action:{kind:'antitrust',defendantId:'p1'}},
    ...['p2','p3'].map(playerId=>({type:'vote_antitrust',playerId,defendantId:'p1',approve:true})),settle,next)
  const lot=s.antitrustForcedLots[0]
  let now=0
  const store=new WebSessionStore({nowFn:()=>now})
  const {gameId:id}=store.importReplay(serializeReplayBundle(createReplayBundle(s)))
  const view=()=>store.getViewerPayload(id,'p2')
  const pause=()=>store.togglePause(id,'p1')
  if(view().clock.paused) pause()
  const send=cmd=>store.submitPlayerCommand(id,cmd.playerId,cmd)
  const place=(playerId,bidAmount)=>send({type:'submit_liquidation_bid',playerId,tileIndex:lot.tileIndex,lotId:lot.id,bidAmount})
  return {lot,view,pause,place,send,tick:ms=>{now+=ms}}
}

test('W6-R1 control · live HTTP withholds both the full replay and bot desks on a mixed table',async()=>{
  await withServer(async api=>{
    const roster=seats().map((p,i)=>i<2?p:{...p,kind:'bot',botStrategy:'merchant'})
    const init=await api('',{seed:'review-62',seats:roster,hotseatPrivacy:true})
    assert.equal(init.status,201)
    const prefix='/'+init.body.created.gameId
    for(const [path,code] of [['/replay','REPLAY_UNAVAILABLE_IN_PROGRESS'],['/view?viewer=p3','BOT_VIEW_RESTRICTED']]){
      const res=await api(prefix+path)
      assert.equal(res.status,403)
      assert.equal(res.body.error.code,code)
    }
    const view=(await api(prefix+'/view?viewer=p1')).body.view
    assert.equal(view.replayAvailable,false)
    assert.equal(view.hotseatPrivacy,true)
  })
})

// The archived r1 check stopped at an incorrect status literal before comparing the public ledgers.
test('W6-R6a · a takeover refunds ordinary construction privately',()=>{
  const s=game()
  function takeover(base) {
    const proposed=act(base,sale(s))
    return act(proposed,accept(proposed))
  }
  const empty=takeover(s), queued=takeover(act(s,build(s)))
  assert.equal(queued.players.p1.apRemaining,3)
  assert.equal(queued.players.p1.lockedCash,0)
  assert.equal(queued.constructionOrders[0].status,'cancelled_ceo_change')
  assert.equal(queued.ledger.filter(item=>item.kind==='construction_order_cancelled').length,1)
  assert.deepEqual(buildPlayerPrivateState(queued,'p3'),buildPlayerPrivateState(empty,'p3'))
  assert.deepEqual(buildPublicState(queued).publicLedger,buildPublicState(empty).publicLedger)
})

const subsidy=issue({kind:'subsidy',targetType:'district',target:'Q1'})
test('W6-R3 control · a timely decree can still be vetoed 29,999 ms into Phase 2',()=>{
  const q=council()
  q.tick(29999)
  assert.equal(q.send(subsidy).ok,true)
  q.tick(30000)
  const {publicState,clock}=q.view()
  assert.equal(clock.stage,'phase2_veto')
  const [decree]=publicState.publicDecrees
  assert.equal(decree.status,'pending_veto')
  assert.equal(q.send({type:'vote_veto',playerId:'p1',decreeId:decree.id,approve:true}).ok,true)
  q.tick(1)
  assert.equal(q.view().clock.remainingSeconds,90)
  assert.equal(q.view().clock.stage,'phase2_negotiation')
})

for(const [label,ms,cmd] of [
  ['early Open Phase 2',null,subsidy],
  ['exact decree deadline',30000,subsidy],
  ['veto deadline',60000,subsidy],
  ['last millisecond of negotiation',149999,subsidy],
  ['private embezzlement in Phase 2',62000,issue({kind:'embezzlement',amount:40})]
]) {
  test('W6-R3i · no late mayor order after '+label,()=>{
    const q=council()
    if(ms===null) {
      q.store.setReady(q.id,'p3',true)
      assert.equal(q.advance().executedCommand,'open_phase2_negotiation')
    } else q.tick(ms)
    const before=q.view('p3')
    assert.equal(before.clock.stage,'phase2_negotiation')
    const snapshot=()=>q.store.exportAndVerifyReplay(q.id,{allowInProgress:true}).bundleJson
    const history=snapshot()
    const r=q.send(cmd)
    const after=q.view('p3')
    assert.deepEqual({
      accepted:r.ok,
      decrees:after.publicState.publicDecrees.map(d=>d.status),
      cash:after.privateState.cash,
      sameReplay:snapshot()===history
    },{accepted:false,decrees:[],cash:before.privateState.cash,sameReplay:true})
    assert.deepEqual(after,before)
  })
}

test('W6-R3 control · the losing liquidation hold is usable at 90 s and pause adds no play time',()=>{
  const q=liquidation()
  assert.equal(q.place('p2',300).ok,true)
  assert.equal(q.place('p3',350).ok,true)
  q.tick(89999)
  q.pause()
  q.tick(40000)
  assert.equal(q.view().privateState.lockedCash,300)
  assert.equal(q.view().clock.stage,'phase2_liquidation')
  q.pause()
  q.tick(1)
  const v=q.view()
  assert.equal(v.clock.remainingSeconds,30)
  assert.equal(v.clock.stage,'phase2_negotiation')
  assert.equal(v.privateState.lockedCash,0)
  assert.equal(v.publicState.tiles[q.lot.tileIndex].ownerCEO,'p3')
  assert.equal(q.place('p2',400).ok,false)
  q.tick(29999)
  assert.equal(q.send(bid('p2')).ok,true)
  q.tick(1)
  assert.equal(q.send(build(v.publicState,'p2')).error.code,'PHASE_CLOCK_EXPIRED')
})

test('W6-R3 control · timely bot motions permit a human vote before settlement',()=>{
  const q=mixed()
  q.step()
  q.go()
  q.go()
  q.step()
  const v=q.view()
  assert.equal(v.publicState.year,2)
  assert.equal(v.publicState.openAntitrustCases.length,2)
  const vote={type:'vote_antitrust',playerId:'p1',defendantId:'p4',approve:true}
  assert.equal(q.store.submitPlayerCommand(q.id,'p1',vote).ok,true)
  assert.equal(q.view().publicState.openAntitrustCases.find(c=>c.defendantId==='p4').votes.p1,true)
})

test('W6-R3j · settlement cannot insert bot orders or motions after the 120 s lock',()=>{
  const q=mixed()
  q.tick(120000)
  q.go()
  q.go()
  q.tick(119999)
  const v=q.view()
  assert.equal(v.publicState.year,2)
  assert.equal(v.clock.stage,'phase2_negotiation')
  q.tick(1)
  assert.equal(q.view().clock.remainingSeconds,0)
  const start=q.commands().length
  assert.equal(q.step().actionsExecuted,0)
  assert.equal(q.store.advanceStage(q.id).executedCommand,'settle_year')
  const added=q.commands().slice(start).map(cmd=>cmd.action?.kind??cmd.type)
  assert.deepEqual(added,['settle_year'])
})

test('W6-R3j · ready players cannot unknowingly settle a brand new public motion',()=>{
  const q=mixed()
  q.step()
  q.go()
  q.go()
  const start=q.commands().length
  for(const pid of ['p1','p2']) q.store.setReady(q.id,pid,true)
  q.store.advanceStage(q.id)
  const added=q.commands().slice(start)
  const filing=added.find(c=>['antitrust','no_confidence'].includes(c.action?.kind))
  if(filing) assert.equal(added.some(c=>c.type==='settle_year'),false,
    'A public filing and settlement ran together without a human voting opportunity')
})

test('W6-R8 · a rejected bot desk command must leave the mixed game unchanged',()=>{
  const q=mixed()
  const before=q.commands()
  const command=build(q.view().publicState,'p3')
  let rejection
  try {
    const result=q.store.submitPlayerCommand(q.id,'p3',command)
    rejection=result.error?.code
  } catch(error) {
    rejection=error.code
  }
  assert.equal(rejection,'BOT_VIEW_RESTRICTED')
  const after=q.commands()
  assert.deepEqual(after.slice(before.length),[])
  assert.deepEqual(after,before)
})

for(const n of [4,5,6]) {
  test('AC17 control · '+n+' seats complete 12 years and export a verified postgame replay',()=>{
    const q=mixed(n)
    for(let i=0;i<100&&q.view().publicState.phase!=='game_over';i++) {
      if(q.view().clock.stage==='phase2_negotiation') q.tick(120000)
      q.go()
    }
    const end=q.view()
    assert.equal(end.publicState.phase,'game_over')
    assert.equal(end.publicState.year,12)
    assert.equal(end.replayAvailable,true)
    const replay=q.store.exportAndVerifyReplay(q.id)
    assert.equal(replay.verified,true)
    assert.equal(replay.bundle.commands.filter(c=>c.type==='settle_year').length,12)
    const imported=q.store.importReplay(replay.bundleJson)
    const copy=q.store.exportAndVerifyReplay(imported.gameId)
    assert.equal(copy.verified,true)
    assert.equal(copy.bundleJson,replay.bundleJson)
  })
}
