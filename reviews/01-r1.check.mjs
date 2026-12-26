// Independent acceptance probes for Wave 01, submission 1.
// Run from the project root with node --test reviews/01-r1.check.mjs.
// Each assertion states the expected behavior. A failed assertion reproduces a finding.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCommand, assertStateInvariants, configureScenarioTile, createGame,
  createReplayBundle, DEFAULT_CONFIG, deserializeReplayBundle, replayFromBundle,
  serializeGameState, serializeReplayBundle, validateConfig,
} from '../engine/index.ts'

const step = (state, command) => {
  const result = applyCommand(state, command)
  assert.ok(result.ok, JSON.stringify(result.error))
  assertStateInvariants(result.state)
  return result.state
}
const settle = {type: 'resolve_year_through_construction'}
const nextYear = {type: 'advance_next_year'}
const buy = (id, tile, amount) =>
  ({type:'submit_sealed_bid', playerId:id, primaryTile:tile, primaryBid:amount})
const build = (playerId, tileIndex, buildingType) =>
  ({type:'submit_construction', playerId, tileIndex, action:'build', buildingType})

function draft(n=4, seed='accept-01') {
  const players = Array.from({length:n}, (_,j) => ({id:'p'+j, name:'Player '+j}))
  let state = createGame({seed, players})
  for (const playerId of state.draftOrder)
    state = step(state, {type:'year0_draft_land_timeout', playerId})
  return state
}

function rejectUnchanged(state, cmd) {
  const old = serializeGameState(state)
  const res = applyCommand(state, cmd)
  assert.equal(res.ok, false, 'The engine accepted an invalid order')
  assert.equal(res.state === state, true)
  assert.equal(serializeGameState(res.state)===old, true)
}

test('Control A: 60 drafts, contested primary and backup rounds, adjacent builds and replay', () => {
  for (const n of [4,5,6]) for (let k=0;k<20;k++) {
    const s=draft(n,'review-'+k)
    const [a,b,c]=s.tieOrder
    const cmds=[
      {...buy(b,10,400),backupTile:11,backupBid:500},
      {...buy(c,10,400),backupTile:11,backupBid:500},
      buy(a,10,400),build(a,1,'R'),build(b,2,'C')
    ]
    const versions=[cmds,cmds.toReversed()].map(commands=>{
      const placed=commands.reduce(step,s)
      const state=step(placed,settle)
      assert.equal(state.tiles[10].ownerCEO,a)
      assert.equal(state.tiles[11].ownerCEO,b)
      assert.equal(state.players[b].cash,1400)
      assert.equal(state.players[a].cash,1600)
      assert.equal(state.players[c].cash,2200)
      assert.equal(state.players[c].apRemaining,2)
      assert.equal(state.escrowHolds.length,0)
      assert.equal(state.tiles[2].attraction,1)
      const bundle=deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)))
      assert.equal(serializeGameState(replayFromBundle(bundle).finalState)===serializeGameState(state),true)
      return state
    })
    assert.deepEqual(versions[0].tiles,versions[1].tiles)
    assert.deepEqual(versions[0].players,versions[1].players)
  }
})

test('Control B: 5,000 votes fail, 5,001 pass, and failed demolition returns AP',()=>{
  for(const shares of [5000,5001]) {
    let state=configureScenarioTile(draft(),{tileIndex:9,shares:{p0:shares,p1:10000-shares},
      ownerCEO:'p0',building:{type:'R',level:1,cumulativeListCost:200,profitHistory:[5]}})
    state=step(state,{type:'submit_construction',action:'demolish',playerId:'p0',tileIndex:9})
    state=step(state,settle)
    assert.equal(state.tiles[9].building===null,shares>5000)
    assert.equal(state.players.p0.apRemaining,shares>5000?2:3)
  }
})

test('R1: a construction order cannot charge another player without a matching commitment',()=>{
  const s=draft()
  const [a,b]=s.draftOrder
  const cmd={...build(a,1,'C'),coInvestors:[{playerId:b,maxContribution:300}]}
  const placed=applyCommand(s,cmd)
  if(!placed.ok) return rejectUnchanged(s,cmd)
  const final=step(placed.state,settle)
  const result=[placed.state.players[b].lockedCash, s.players[b].cash-final.players[b].cash]
  assert.deepEqual(result,[0,0],'Unconfirmed co-investor [locked, paid]')
})

test('R2a: an unknown construction action in a JSON replay cannot upgrade a factory for free',()=>{
  const s=draft()
  const a=s.draftOrder[0]
  const y2=step(step(step(s,build(a,1,'I')),settle),nextYear)
  const bundle=createReplayBundle(y2)
  bundle.commands.push({type:'submit_construction',playerId:a,tileIndex:1,action:'upgarde'},settle)
  let out
  try {out=replayFromBundle(deserializeReplayBundle(JSON.stringify(bundle)),DEFAULT_CONFIG,true).finalState}
  catch(err) {assert.match(String(err),/invalid|unsupported|unknown|reject|failed/i);return}
  assert.fail('Invalid action reached level '+out.tiles[1].building.level+' and cost $'+(y2.players[a].cash-out.players[a].cash))
})

test('R2b: a string tile index cannot create a second auction for the same land',()=>{
  const s=draft()
  const first=step(s,buy('p0',9,500))
  const second=applyCommand(first,buy('p1','9',400))
  if(!second.ok) return rejectUnchanged(first,buy('p1','9',400))
  const out=step(second.state,settle)
  const wins=out.ledger.filter(e=>e.kind==='auction_won')
  assert.deepEqual(wins.map(e=>[e.playerId,e.cashDelta]),[['p0',-500]])
  assert.equal(out.tiles[9].ownerCEO,'p0')
})

test('R3: editing a previously submitted order cannot rewrite the replay log',()=>{
  const s=draft()
  const command=buy('p0',9,400)
  const live=step(step(s,command),settle)
  command.primaryBid=500
  const replay=replayFromBundle(createReplayBundle(live)).finalState
  assert.equal(replay.players.p0.cash,live.players.p0.cash)
})

test('R4: reject a 31-tile configuration before it produces an invalid game',()=>{
  const cfg=structuredClone(DEFAULT_CONFIG)
  cfg.map.tileCount=31
  cfg.map.districts[3].buildableTiles.pop()
  let validated
  try { validated=validateConfig(cfg) } catch { return }
  const state=createGame({seed:'config',players:draft().playerOrder.map(id=>({id,name:id})),config:validated})
  assertStateInvariants(state,validated)
  assert.fail('Unexpectedly accepted a map with 31 tiles')
})

test('R5: a changed GDD version must not replay silently',()=>{
  const bundle=createReplayBundle(draft())
  bundle.gddVersion='2.1.0'
  assert.throws(()=>replayFromBundle(bundle), /version|gdd/i)
})
