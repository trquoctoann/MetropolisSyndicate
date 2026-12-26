// Independent Wave 01 revision 2 checks. Run with node --test reviews/01-r2.check.mjs.
// Every case uses the public command API. No scenario state is injected.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCommand, assertStateInvariants, createGame, applyActingCeoChange,
  DEFAULT_CONFIG, validateConfig, createReplayBundle, replayFromBundle,
  serializeReplayBundle, deserializeReplayBundle, serializeGameState,
} from '../engine/index.ts'
const setup = (n, seed, config=DEFAULT_CONFIG) => {
  const players = Array.from({length:n}, (_,i)=>({id:'p'+i,name:'Player '+i}))
  let s=createGame({players, seed, config})
  for(const playerId of s.draftOrder)
    s=accept(s, {type:'year0_draft_land_timeout',playerId},config)
  return s
}
const accept = (s,c,cfg=DEFAULT_CONFIG) => {
  const r=applyCommand(s,c,cfg)
  assert.ok(r.ok,JSON.stringify(r.error))
  assertStateInvariants(r.state,cfg)
  return r.state
}
const settle={type:'resolve_year_through_construction'}
const advance={type:'advance_next_year'}
const replay=(s,cfg=DEFAULT_CONFIG) => replayFromBundle(
  deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s))),cfg,true
).finalState
const order=(a,b,maxContribution=150)=>({
  type:'submit_construction',playerId:a,tileIndex:1,action:'build',buildingType:'C',
  coInvestors:[{playerId:b,maxContribution}]
})
const approval=(a,b,maxContribution=150)=>({
  type:'approve_co_investment',playerId:b,orderingPlayerId:a,
  tileIndex:1,action:'build',buildingType:'C',maxContribution
})

function rejected(s, command, expected) {
  const before=serializeGameState(s)
  const result=applyCommand(s,command)
  assert.equal(result.ok,false)
  assert.equal(result.error.code,expected)
  assert.equal(result.state,s)
  assert.ok(serializeGameState(s)===before)
}

function sameHistory(s, config=DEFAULT_CONFIG) {
  const other=replay(s,config)
  assert.deepEqual(other.ledger,s.ledger)
  assert.ok(serializeGameState(other)===serializeGameState(s))
}

test('An unused approval expires and a cancelled order releases both holds and consumes its authorization',()=>{
  const start=setup(4,'review-02')
  const [a,b,c]=start.draftOrder
  const approved=accept(start,approval(a,b))
  const next=accept(accept(approved,settle),advance)
  rejected(next,order(a,b),'UNAPPROVED_COINVESTOR')
  sameHistory(next)
  const pending=accept(approved,order(a,b))
  const cancelled=applyActingCeoChange(pending,1,c,'review_transfer').state
  assertStateInvariants(cancelled)
  assert.deepEqual(cancelled.players,start.players)
  assert.equal(cancelled.escrowHolds.length,0)
  assert.equal(cancelled.constructionOrders[0].status,'cancelled_ceo_change')
  const restored=applyActingCeoChange(cancelled,1,a,'review_restore').state
  rejected(restored,order(a,b),'UNAPPROVED_COINVESTOR')
})

test('A bid that uses the payer funds before construction cannot cause double spending',()=>{
  const start=setup(4,'review-02')
  const [a,b]=start.draftOrder
  const approved=accept(start,approval(a,b))
  const pending=accept(approved,{type:'submit_sealed_bid',playerId:b,primaryTile:9,primaryBid:2100})
  rejected(pending,order(a,b),'COINVESTOR_INSUFFICIENT_FREE_CASH')
  const end=accept(pending,settle)
  assert.equal(end.players[b].cash,100)
  assert.equal(end.escrowHolds.length,0)
  sameHistory(end)
})

test('Two payers, two years, 4-6 players and 60 seeded drafts preserve contributions, shares and replay',()=>{
  for(const n of [4,5,6]) for(let k=0;k<20;k++) {
    const start=setup(n,'joint-'+k)
    const [a,b,c]=start.draftOrder
    const approved=accept(accept(start,approval(a,b,100)),approval(a,c,200))
    const cmd=order(a,b,100)
    cmd.coInvestors.push({playerId:c,maxContribution:200})
    const first=accept(accept(approved,cmd),settle)
    const swapped=accept(accept(approved,{...cmd,coInvestors:cmd.coInvestors.toReversed()}),settle)
    assert.deepEqual(first.tiles,swapped.tiles)
    assert.deepEqual(first.players,swapped.players)
    assert.deepEqual(first.tiles[1].shares,{[a]:10000,[b]:2333,[c]:4667})
    assert.equal(first.escrowHolds.length,0)
    assert.deepEqual([a,b,c].map(id=>start.players[id].cash-first.players[id].cash),[0,100,200])
    const y2=accept(first,advance)
    const allowed=accept(y2,{...approval(a,b,80),action:'upgrade'})
    const upgrade=accept(allowed,{...order(a,b,80),action:'upgrade'})
    const end=accept(accept(upgrade,{type:'resolve_auction'}),{type:'resolve_construction'})
    assert.equal(end.tiles[1].building.level,2)
    assert.equal(end.players[b].cash,y2.players[b].cash-80)
    assert.equal(end.players[a].cash,y2.players[a].cash-120)
    assert.equal(end.escrowHolds.length,0)
    sameHistory(end)
  }
})

function priceTestConfig() {
  const cfg=structuredClone(DEFAULT_CONFIG)
  cfg.configVersion='wave01-price-test'
  cfg.buildings.C.listPrices[0]=350
  return validateConfig(cfg)
}
function solo(s) {
  return {type:'submit_construction',playerId:s.draftOrder[0],tileIndex:1,action:'build',buildingType:'C'}
}
function summary(s) {
  return [s.players[s.draftOrder[0]].cash,s.tiles[1].totalShares,s.tiles[1].building.cumulativeListCost]
}

test('Control for R6: passing one versioned configuration throughout produces the expected result',()=>{
  const cfg=priceTestConfig()
  const start=setup(4,'review-02',cfg)
  const live=accept(accept(start,solo(start),cfg),settle,cfg)
  assert.deepEqual(summary(live),[1850,18167,350])
  sameHistory(live,cfg)
})

test('R6a: an omitted config must use the game prices or reject the order atomically',()=>{
  const cfg=priceTestConfig()
  const start=setup(4,'review-02',cfg)
  const before=serializeGameState(start)
  const submit=applyCommand(start,solo(start))
  if(!submit.ok) {
    assert.equal(submit.state,start)
    assert.ok(serializeGameState(start)===before)
    return
  }
  const live=accept(submit.state,settle,cfg)
  const played=replay(live,cfg)
  assert.deepEqual(summary(live),summary(played),'Live and replay [cash, shares, list price]')
  sameHistory(live,cfg)
})

test('R6b: settlement cannot silently switch a pending order to another version',()=>{
  const start=setup(4,'review-02')
  const pending=accept(start,solo(start))
  const before=serializeGameState(pending)
  const result=applyCommand(pending,settle,priceTestConfig())
  if(!result.ok) {
    assert.equal(result.state,pending)
    assert.ok(serializeGameState(pending)===before)
    return
  }
  assertStateInvariants(result.state)
  assert.deepEqual(summary(result.state),[1900,17000,300],'Settlement [cash, shares, list price]')
  sameHistory(result.state)
})

function fundingWithId(investor) {
  const players=[investor,'p1','p2','p3'].map((id,i)=>({id,name:'Player '+i}))
  let s
  try {
    s=createGame({players,seed:'review-02'})
  } catch(err) {
    if(investor!=='__BANK__') throw err
    assert.match(String(err),/player|reserved|bank/i)
    return null
  }
  for(const playerId of s.draftOrder) s=accept(s,{type:'year0_draft_land_timeout',playerId})
  const owner=s.draftOrder[0]
  assert.equal(owner,'p3')
  s=accept(accept(s,approval(owner,investor,300)),order(owner,investor,300))
  s=accept(accept(s,settle),advance)
  assert.equal(s.tiles[1].bankShares,0)
  assert.equal(s.tiles[1].shares[investor],7000)
  const start=accept(s,{type:'set_auto_fund_limit',playerId:investor,limit:200})
  const pending=accept(start,{type:'submit_construction',playerId:owner,tileIndex:1,action:'upgrade'})
  const end=accept(pending,settle)
  sameHistory(end)
  return [owner,investor].map(id=>[start.players[id].cash-end.players[id].cash,end.tiles[1].shares[id]])
}

test('R7: reserve the internal Bank identifier at setup or account for its human holder correctly',()=>{
  const expected=fundingWithId('participant')
  assert.deepEqual(expected,[[118,12754],[82,8913]])
  const reserved=fundingWithId('__BANK__')
  if(reserved!==null) assert.deepEqual(reserved,expected,'[amount paid, ending shares] by participant')
})
