// Independent review of Wave 01, revision 3.
// Run with node --test --test-reporter=spec reviews/01-r3.check.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCommand, assertStateInvariants, createGame, DEFAULT_CONFIG,
  validateConfig, createReplayBundle, replayFromBundle,
  serializeReplayBundle, deserializeReplayBundle, serializeGameState, deserializeGameState,
  computeInvitedContributions
} from '../engine/index.ts'

function step(state, command, config) {
  const result = applyCommand(state, command, config)
  assert.ok(result.ok, JSON.stringify(result.error))
  assertStateInvariants(result.state)
  return result.state
}

function setup(config = DEFAULT_CONFIG, ids = ['p0', 'p1', 'p2', 'p3'], seed = 'review-02') {
  const players = ids.map((id, i) => ({ id, name: 'Player ' + i }))
  let s = createGame({ players, seed, config })
  for (const playerId of s.draftOrder) {
    s = step(s, { type: 'year0_draft_land_timeout', playerId })
  }
  return s
}

function custom(price = 350, version = 'price-350') {
  const config = structuredClone(DEFAULT_CONFIG)
  config.configVersion = version
  config.buildings.C.listPrices[0] = price
  return validateConfig(config)
}

const build = s => ({
  type: 'submit_construction', playerId: s.draftOrder[0], action: 'build',
  tileIndex: 1, buildingType: 'C'
})
const settle = { type: 'resolve_year_through_construction' }
const bundle = s => deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))
const summary = s => [
  s.players[s.draftOrder[0]].cash, s.tiles[1].totalShares,
  s.tiles[1].building.cumulativeListCost
]

function exactHistory(live, replay) {
  assert.deepEqual(summary(replay), summary(live), 'Cash, total shares, C1 list cost')
  assert.deepEqual(replay.ledger, live.ledger)
  assert.ok(serializeGameState(replay) === serializeGameState(live), 'State differs after replay')
}

test('Bound prices survive input edits, a save during escrow and a split settlement for 4-6 players', () => {
  for (const count of [4, 5, 6]) {
    const input = custom()
    const start = setup(input, Array.from({ length: count }, (_, i) => 'p' + i))
    // Edit the exact object passed to createGame, including a nested price.
    input.buildings.C.listPrices[0] = 400
    assert.equal(start.config.buildings.C.listPrices[0], 350)
    const pending = step(start, build(start))
    assert.equal(pending.players[start.draftOrder[0]].lockedCash, 350)
    const loaded = deserializeGameState(serializeGameState(pending))
    assertStateInvariants(loaded)
    const afterAuction = step(loaded, { type: 'resolve_auction' })
    const end = step(afterAuction, { type: 'resolve_construction' })
    assert.deepEqual(summary(end), [1850, 18167, 350])
    assert.equal(end.escrowHolds.length, 0)
    const run = replayFromBundle(bundle(end), custom())
    exactHistory(end, run.finalState)
    for (const snapshot of [start, pending, afterAuction, end]) {
      const index = snapshot.commandLog.length
      assert.ok(serializeGameState(snapshot) === serializeGameState(run.snapshots[index]))
    }
  }
})

test('Conflicting rules are rejected without changes between auction and construction', () => {
  const start = setup(custom())
  const s = step(step(start, build(start)), { type: 'resolve_auction' })
  const before = serializeGameState(s)
  for (const [provided, code] of [
    [DEFAULT_CONFIG, 'CONFIG_VERSION_MISMATCH'],
    [{ ...custom(), gddVersion: '2.1.0' }, 'GDD_VERSION_MISMATCH'],
    [custom(400), 'CONFIG_MISMATCH'],
  ]) {
    const result = applyCommand(s, { type: 'resolve_construction' }, provided)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, code)
    assert.equal(result.state, s)
    assert.ok(serializeGameState(s) === before)
  }
  const end = step(s, { type: 'resolve_construction' }, custom())
  exactHistory(end, replayFromBundle(bundle(end), custom()).finalState)
})

test('Bank and player allocations stay separate even when their identifiers look similar', () => {
  const ids = ['BANK', 'P:BANK', 'P:P:BANK', 'p3']
  const start = setup(DEFAULT_CONFIG, ids)
  const tile = {
    ...start.tiles[1], shares: { BANK: 2500, 'P:BANK': 2500, 'P:P:BANK': 2500 },
    totalShares: 10000, bankShares: 2500
  }
  const split = computeInvitedContributions(tile, 19, ids)
  assert.deepEqual(split.playerInvites, { BANK: 5, 'P:BANK': 5, 'P:P:BANK': 5 })
  assert.equal(split.bankUnfundedShare, 4)
  const end = step(step(start, build(start)), settle)
  exactHistory(end, replayFromBundle(bundle(end)).finalState)
})

// A saved replay may carry its exact rules or reject an incompatible choice before play.
function requireFaithfulReplay(live, provided, exported = bundle(live)) {
  let replay
  try {
    replay = replayFromBundle(exported, provided, true).finalState
  } catch (error) {
    assert.match(String(error), /config|rules|version|mismatch/i)
    return
  }
  exactHistory(live, replay)
}

test('R8a: omitting replay config must not silently replace the original price table', () => {
  const cfg = custom(350, DEFAULT_CONFIG.configVersion)
  const start = setup(cfg)
  const live = step(step(start, build(start)), settle)
  assert.deepEqual(summary(live), [1850, 18167, 350])
  exactHistory(live, replayFromBundle(bundle(live), cfg).finalState)
  requireFaithfulReplay(live, undefined)
})

test('R8b: editing a caller price after export must not reprice a saved replay under the same version', () => {
  const input = custom()
  const start = setup(input)
  const live = step(step(start, build(start)), settle)
  const saved = serializeReplayBundle(createReplayBundle(live))
  input.buildings.C.listPrices[0] = 400
  assert.deepEqual(summary(live), [1850, 18167, 350])
  assert.equal(serializeReplayBundle(createReplayBundle(live)), saved)
  requireFaithfulReplay(live, input, deserializeReplayBundle(saved))
})

test('R9: every accepted player ID must finish the draft and replay without a share lookup error', () => {
  const failures = []
  for (const id of ['toString', 'valueOf', 'hasOwnProperty']) {
    const players = [id, 'p1', 'p2', 'p3'].map((id, i) => ({ id, name: 'Player ' + i }))
    let state
    try {
      state = createGame({ seed: 'review-02', players })
    } catch (error) {
      assert.match(String(error), /player|reserved|id/i)
      const valid = players.map((p, i) => ({ ...p, id: 'p' + i }))
      const replay = bundle(createGame({ seed: 'review-02', players: valid }))
      assert.throws(() => replayFromBundle({ ...replay, players }), /player|reserved|id/i)
      continue
    }
    const initial = bundle(state)
    const commands = state.draftOrder.map(playerId => ({ type: 'year0_draft_land_timeout', playerId }))
    try {
      for (const cmd of commands) state = step(state, cmd)
      assert.equal(state.year, 1)
    } catch (error) {
      failures.push([id, 'live', state.draftCursor, error.message])
    }
    try {
      const replay = replayFromBundle({ ...initial, commands }).finalState
      assert.equal(replay.year, 1)
      assert.ok(serializeGameState(replay) === serializeGameState(state))
    } catch (error) {
      failures.push([id, 'replay', error.message])
    }
  }
  assert.deepEqual(failures, [])
})
