import assert from 'node:assert/strict'
import test from 'node:test'
import { WebSessionStore } from '../node/web-session.ts'
import { startWebServer } from '../node/web-server.ts'
import {
  buildPublicState, buildPlayerPrivateState, createGame, applyCommand, getCurrentDraftPlayer,
  assertStateInvariants, createReplayBundle, replayFromBundle, serializeReplayBundle, deserializeReplayBundle,
  deserializeExactJson, serializeGameState, previewActions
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
const project = s => ({type:'propose_conditional_construction', proposerId:'p1',counterpartyId:'p2',
  builderPlayerId:'p1',funderPlayerId:'p2',tileIndex:land(s),action:'build',buildingType:'I',funderContribution:100})
const accept = (s,p='p2') => ({type:'accept_direct_trade',playerId:p,offerId:s.directTradeOffers.at(-1).id})
const sign = (s,p='p2') => ({type:'accept_conditional_construction',playerId:p,offerId:s.conditionalConstructionOffers.at(-1).id})
const bid = (id,amount=490) => ({type:'submit_sealed_bid',playerId:id,primaryTile:9,primaryBid:amount})
const settle = {type:'settle_year'}, next = {type:'advance_next_year'}

// Advance simulation time without sleeping. The store is the same controller used by HTTP.
function table(n=4, year=1) {
  let now=0
  const store = new WebSessionStore({nowFn:()=>now})
  const {gameId:id}=store.createSession({seed:'web-61',seats:seats(n),hotseatPrivacy:true})
  const view=(pid='p1')=>store.getViewerPayload(id,pid)
  const send=cmd=>store.submitPlayerCommand(id,cmd.playerId??cmd.proposerId,cmd)
  const advance=()=>store.advanceStage(id)
  const tick=ms=>{now+=ms}
  if(year>0) for(const i of [1,2,3,5,6,7].slice(0,n)) {
    const p=view().publicState
    assert.equal(send({type:'year0_draft_land',playerId:p.draftOrder[p.draftCursor],tileIndex:i}).ok,true)
  }
  return {store,id,view,send,advance,tick}
}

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
  return {view,send:cmd=>store.submitPlayerCommand(id,cmd.playerId??cmd.proposerId,cmd),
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

test('W6-R1 · live hotseat play must not expose the seed and sealed bids via the replay control', async()=>{
  await withServer(async api=>{
    const seed='private-review-deck-61'
    const init=await api('',{seed,seats:seats(),hotseatPrivacy:true})
    assert.equal(init.status,201)
    const id='/'+init.body.created.gameId
    for (const tileIndex of [1,2,3,5]) {
      const p=(await api(id+'/view?viewer=p1')).body.view.publicState
      const playerId=p.draftOrder[p.draftCursor]
      assert.equal((await api(id+'/command',{viewerId:playerId,
        command:{type:'year0_draft_land',playerId,tileIndex}})).status,200)
    }
    assert.equal((await api(id+'/command',{viewerId:'p2',command:bid('p2',583)})).status,200)
    const v=await api(id+'/view?viewer=p1')
    assert.equal(v.body.view.publicState.phase,'phase2_negotiation')
    for(const response of [v,await api(id+'/replay')]) {
      assert.deepEqual([response.raw.includes(seed),response.raw.includes('primaryBid')],[false,false],
        'The live table returned an unrevealed seed or an opponent bid')
    }
  })
})

test('W6-R3a · every drafter has a fresh 15 seconds even when the phase name stays the same',()=>{
  const q=table(5,0)
  q.tick(9000)
  const p=q.view().publicState
  assert.equal(q.send({type:'year0_draft_land',playerId:p.draftOrder[0],tileIndex:9}).ok,true)
  assert.equal(q.view().publicState.draftCursor,1)
  assert.equal(q.view().clock.remainingSeconds,15)
})

test('W6-R3b · a late draft cannot replace the lowest eligible plot with a manual choice',()=>{
  const q=table(4,0), id=q.view().publicState.draftOrder[0]
  q.tick(16000)
  q.send({type:'year0_draft_land',playerId:id,tileIndex:9})
  assert.equal(q.view().publicState.tiles[1].ownerCEO,id)
  assert.notEqual(q.view().publicState.tiles[9].ownerCEO,id)
})

test('W6-R3c · normal play cannot unilaterally settle while all four players are unready',()=>{
  const q=table()
  assert.ok(q.view().seats.every(p=>!p.ready))
  q.advance()
  assert.equal(q.view().publicState.phase,'phase2_negotiation')
})

test('W6-R3d · a new trade cannot enter after the negotiation clock has expired',()=>{
  const q=table(),cmd=sale(q.view().publicState)
  q.tick(121000)
  assert.equal(q.send(cmd).ok,false)
})

test('W6-R3e · decree timeout must leave room for year 4 negotiation',()=>{
  const q=council()
  q.tick(30000)
  if(q.view().clock.stage==='phase1_decrees') q.advance()
  assert.equal(q.view().clock.stage,'phase2_negotiation')
  assert.equal(q.view().publicState.year,4)
})

function pendingVeto(){
  const q=council()
  assert.equal(q.send(issue({kind:'subsidy',targetType:'district',target:'Q1'})).ok,true)
  if (q.view().clock.stage==='phase1_decrees') q.tick(30000)
  const decreeId=q.view().publicState.publicDecrees[0].id
  return {...q,vote:{type:'vote_veto',playerId:'p1',decreeId,approve:true}}
}

test('W6-R3f · veto closes inside Phase 2 after 30 seconds',()=>{
  const q=pendingVeto()
  q.tick(31000)
  assert.equal(q.send(q.vote).ok,false)
})

test('W6-R3g · closing veto must not buy a second 120-second negotiation period',()=>{
  const q=pendingVeto()
  q.tick(31000)
  if (q.view().clock.stage==='phase2_veto') q.advance()
  assert.equal(q.view().clock.stage,'phase2_negotiation')
  assert.equal(q.view().clock.remainingSeconds,89)
})

test('W6-R3h · bot decrees issued during advance must leave a human veto opportunity',()=>{
  let now=0
  const store=new WebSessionStore({nowFn:()=>now})
  const roster=seats(5).map((s,i)=>i<2?s:{...s,kind:'bot',botStrategy:i===2?'merchant':'civic_politician'})
  const {gameId:id}=store.createSession({seed:'wave06-playtest-01',seats:roster})
  const view=()=>store.getViewerPayload(id,'p1')
  for(let i=0;i<40;i++) {
    const {publicState:p,clock}=view()
    if (p.year===4 && p.electionResolved) break
    if (p.phase==='year0_land_draft') {
      const actor=p.draftOrder[p.draftCursor]
      if (roster.find(s=>s.id===actor).kind==='bot') store.stepBots(id)
      else assert.equal(store.submitPlayerCommand(id,actor,{type:'year0_draft_land_timeout',playerId:actor}).ok,true)
    } else {
      for (const pid of ['p1','p2']) store.setReady(id,pid,true)
      if (view().clock.stage===clock.stage && view().publicState.year===p.year) store.advanceStage(id)
    }
  }
  const p=view().publicState
  assert.equal(p.year,4)
  assert.equal(p.activeMayorId,'p4')
  if (view().clock.stage==='phase1_decrees') store.advanceStage(id)
  const after=view().publicState
  assert.equal(after.phase,'phase2_negotiation',
    'Year 4 closed on the same click that issued '+after.publicDecrees.length+' decrees')
  assert.equal(after.lastAnnualSettlementPublic.year,3)
})

test('Control · a paused clock excludes paused wall time',()=>{
  const q=table()
  q.tick(3000)
  q.store.togglePause(q.id,'p1')
  q.tick(46000)
  assert.equal(q.view().clock.remainingSeconds,117)
  q.store.togglePause(q.id,'p1')
  q.tick(4000)
  assert.equal(q.view().clock.remainingSeconds,113)
})

test('W6-R4 control · raw HTTP preserves initial net worth and the default year 0 values',async()=>{
  await withServer(async api=>{
    const {body,raw}=await api('',{seed:'wave06-playtest-01',seats:seats(),hotseatPrivacy:true})
    const v=body.view
    assert.equal(v.publicState.macroState,'boom')
    assert.equal(v.publicState.publishedCityBudget,0)
    assert.equal(v.privateState.cash,2500)
    assert.deepEqual(v.privateState.netWorth,{n:2500n,d:1n})
    assert.deepEqual(JSON.parse(raw).view.privateState.netWorth, {n:{__ms_bigint__:'2500'},d:{__ms_bigint__:'1'}})
  })
})

// Run the same failed signature twice. The second party's error must not quote the first
// party's exact wallet balance or debt. Compare the whole viewer-facing result.
for (const [label,values] of [['buyer',[490,519]],['seller',[157,168]],['funder',[2180,2170]]]) {
  test('W6-R5 · a stale '+label+' commitment must not disclose private balances on acceptance',()=>{
    const outcomes=values.map(amount=>{
      const q=table(),p=q.view().publicState
      const offer=label==='seller'?sale(p):{
        ...(label==='buyer'?sale(p,2000,2200):project(p)),proposerId:'p2',counterpartyId:'p1'
      }
      assert.equal(q.send(offer).ok,true)
      const rival=label==='seller'?'p1':'p2', viewer=label==='seller'?'p2':'p1'
      assert.equal(q.send(label==='seller'?{type:'bank_borrow',playerId:rival,amount}:bid(rival,amount)).ok,true)
      const before=q.view(viewer)
      const priv=before.privateState
      const cmd=label==='funder'?
        {type:'accept_conditional_construction',playerId:viewer,offerId:priv.ownConditionalConstructionOffers[0].id}:
        {type:'accept_direct_trade',playerId:viewer,offerId:priv.ownDirectTradeOffers[0].id}
      const failure=q.send(cmd)
      assert.equal(failure.ok,false)
      assert.deepEqual(q.view(viewer),before)
      return failure.error
    })
    assert.deepEqual(outcomes[0],outcomes[1])
  })
}

for (const kind of ['trade','construction']) {
  test('W6-R5 · nonparties receive the same error for absent, open and completed '+kind+' offers',()=>{
    const q=table(), p=q.view().publicState
    const offer=kind==='trade'?sale(p,2500):project(p)
    const key=kind==='trade'?'ownDirectTradeOffers':'ownConditionalConstructionOffers'
    const suffix=kind==='trade'?'direct_trade':'conditional_construction'
    const other=table()
    assert.equal(q.send(offer).ok,true)
    const offerId=q.view('p2').privateState[key][0].id
    const observe=t=>['accept','reject','cancel'].map(verb=>{
      const r=t.send({type:verb+'_'+suffix,playerId:'p3',offerId})
      assert.equal(r.ok,false)
      return r.error
    })
    const absent=observe(other), open=observe(q)
    assert.equal(q.send({type:'accept_'+suffix,playerId:'p2',offerId}).ok,true)
    const closed=observe(q)
    assert.deepEqual([open,closed],[absent,absent])
  })
}

test('W6-R6a · a takeover refunds ordinary construction privately',()=>{
  const s=game()
  function takeover(base) {
    const proposed=act(base,sale(s))
    return act(proposed,accept(proposed))
  }
  const empty=takeover(s), queued=takeover(act(s,build(s)))
  assert.equal(queued.players.p1.apRemaining,3)
  assert.equal(queued.players.p1.lockedCash,0)
  assert.equal(queued.constructionOrders[0].status,'cancelled')
  assert.deepEqual(buildPlayerPrivateState(queued,'p3'),buildPlayerPrivateState(empty,'p3'))
  assert.deepEqual(buildPublicState(queued).publicLedger,buildPublicState(empty).publicLedger)
})

test('W6-R6b · funding one project must not disclose the builder\'s unrelated order count',()=>{
  const s=game(), tileIndex=land(s,'p3')
  const offer=act(s,{...sale(s,10000,0),proposerId:'p3',counterpartyId:'p1',sellerId:'p3',buyerId:'p1',tileIndex})
  const base=act(offer,accept(offer,'p1'))
  const signProject=state=>{
    const proposed=act(state,project(base))
    return act(proposed,sign(proposed))
  }
  const a=signProject(base), b=signProject(act(base,{...build(base),tileIndex}))
  assert.deepEqual(buildPublicState(a),buildPublicState(b))
  assert.deepEqual(buildPlayerPrivateState(a,'p2'),buildPlayerPrivateState(b,'p2'))
})

for(const [label,cmd] of [
  ['embezzlement',issue({kind:'embezzlement',amount:40})],
  ['sealed bid',bid('p3')],
  ['bilateral trade',{...sale(game()),proposerId:'p3',sellerId:'p3',tileIndex:land(game(),'p3')}]
]) {
  test('W6-R7 · no public clock change from a private mayor action ('+label+')',()=>{
    const a=council(), b=council()
    a.tick(12000)
    b.tick(12000)
    const result=b.send(cmd)
    if (!result.ok) {
      assert.notEqual(label,'embezzlement','A funded minor decree must remain possible')
      // A controller that enforces a separate decree stage may defer Phase 2 actions.
      assert.deepEqual(a.view(),b.view())
      return
    }
    const x=a.view(), y=b.view()
    assert.deepEqual(x.publicState,y.publicState)
    assert.deepEqual(x.privateState,y.privateState)
    assert.deepEqual(x.clock,y.clock)
  })
}

test('AC16 control · third-party offer traffic does not alter an unrelated forecast',()=>{
  const s=game(), pending=act(s,project(s),sale(s,2500)), signed=act(pending,sign(pending))
  const cmd=build(s,'p3')
  const forecast=t=>previewActions(buildPublicState(t),buildPlayerPrivateState(t,'p3'),cmd)
  assert.equal(forecast(s).ok,true)
  assert.deepEqual(forecast(s),forecast(signed))
})

for (const n of [4,5,6]) {
  test('AC17 control · '+n+' seats, signed build, sale, settlement and fully funded upgrade',()=>{
    let s=game(n)
    const tileIndex=land(s)
    s=act(s,project(s))
    s=act(s,sign(s))
    assert.deepEqual([s.players.p1.lockedCash,s.players.p2.lockedCash,s.players.p1.apRemaining],[50,100,2])
    for (const [type,playerId] of [['cancel_conditional_construction','p1'],['reject_conditional_construction','p2']]) {
      const failed=applyCommand(s,{type,playerId,offerId:s.conditionalConstructionOffers[0].id})
      assert.equal(failed.error.code,'CONTRACT_ALREADY_SIGNED')
      assert.equal(failed.state,s)
    }
    s=act(s,sale(s))
    s=act(s,accept(s))
    assert.equal(s.tiles[tileIndex].ownerCEO,'p2')
    assert.equal(s.tiles[tileIndex].actingCEO,'p1')
    const verify=state=>{
      const roundtrip=deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)))
      const replay=replayFromBundle(roundtrip,undefined,true).finalState
      assert.equal(serializeGameState(replay),serializeGameState(state))
      assert.deepEqual(replay.ledger,state.ledger)
    }
    verify(s)
    s=act(s,settle)
    verify(s)
    const t=s.tiles[tileIndex]
    assert.equal(t.actingCEO,'p2')
    assert.equal(t.buildContractLockedUntilStep2,false)
    assert.deepEqual([t.shares.p1,t.shares.p2,t.totalShares],[1167,12333,13500])
    assert.equal(t.building.level,1)
    s=act(s,next,{type:'propose_conditional_construction',action:'upgrade',tileIndex,
      proposerId:'p3',counterpartyId:'p2',builderPlayerId:'p2',funderPlayerId:'p3',funderContribution:100})
    s=act(s,sign(s))
    assert.deepEqual([s.players.p2.lockedCash,s.players.p3.lockedCash,s.players.p2.apRemaining],[0,100,2])
    s=act(s,settle)
    assert.equal(s.tiles[tileIndex].building.level,2)
    assert.ok(s.tiles[tileIndex].shares.p3>0)
    assert.ok(Object.values(s.players).every(p=>p.lockedCash===0))
    verify(s)
  })
}
