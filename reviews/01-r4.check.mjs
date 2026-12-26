// Independent Wave 01 acceptance checks for revision 4.
// Run from the project root with node --test reviews/01-r4.check.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  applyCommand, assertStateInvariants, createGame, createReplayBundle, DEFAULT_CONFIG,
  deserializeGameState, deserializeReplayBundle, replayFromBundle,
  serializeGameState, serializeReplayBundle, validateConfig,
} from '../engine/index.ts'

function prices() {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.buildings.C.listPrices[0] = 350
  return validateConfig(cfg)
}

function reload(bundle) {
  return deserializeReplayBundle(serializeReplayBundle(bundle))
}

function compareHistory(expected, actual) {
  assert.equal(actual.length, expected.length)
  for (const [i, snapshot] of expected.entries()) {
    assert.deepEqual(actual[i].ledger, snapshot.ledger, 'Ledger at command ' + i)
    assert.ok(serializeGameState(actual[i]) === serializeGameState(snapshot), 'Snapshot at command ' + i)
  }
}

const legacy = deserializeReplayBundle(
  readFileSync(new URL('../examples/wave01-sample-replay.json', import.meta.url), 'utf8')
)

test('Legacy sample re-exports with its rules and preserves all 16 snapshots and every ledger', () => {
  assert.equal(legacy.config, undefined)
  const original = replayFromBundle(legacy)
  assert.equal(original.snapshots.length, 16)
  assert.equal(original.finalState.ledger.length, 58)
  const saved = reload(createReplayBundle(original.finalState))
  assert.deepEqual(saved.config, DEFAULT_CONFIG)
  compareHistory(original.snapshots, replayFromBundle(saved).snapshots)
  compareHistory(original.snapshots, replayFromBundle(saved, DEFAULT_CONFIG, false).snapshots)
})

test('Conflicting metadata and same-version non-price differences fail before the first command', () => {
  const initial = createGame({ seed: legacy.seed, players: legacy.players, config: prices() })
  const saved = reload(createReplayBundle(initial))
  saved.commands = [{ type: 'unexpected_command' }]
  const altered = prices()
  altered.auction.minBidNumerator = 75
  assert.throws(() => replayFromBundle(saved, altered), /config mismatch/i)
  for (const key of ['gddVersion', 'configVersion']) {
    const changed = structuredClone(saved)
    changed.config[key] = 'different'
    assert.throws(() => replayFromBundle(changed, prices()), /version mismatch/i)
  }
})

function simulate(ids, seed, approve) {
  const players = ids.map((id, i) => ({ id, name: 'Seat ' + i }))
  const cfg = prices()
  let state = createGame({ players, seed, config: cfg })
  const snapshots = [state]
  const play = command => {
    const result = applyCommand(state, command)
    assert.ok(result.ok, JSON.stringify(result.error))
    state = result.state
    assertStateInvariants(state)
    snapshots.push(state)
  }
  for (const playerId of state.draftOrder) play({ type: 'year0_draft_land_timeout', playerId })
  const [owner, investor, rival] = state.draftOrder

  play({ type: 'submit_sealed_bid', playerId: rival, primaryTile: 9, primaryBid: 400,
    backupTile: 10, backupBid: 500 })
  play({ type: 'submit_sealed_bid', playerId: investor, primaryTile: 9, primaryBid: 400 })
  play({ type: 'approve_co_investment', playerId: investor, orderingPlayerId: owner,
    tileIndex: 1, action: 'build', buildingType: 'C', maxContribution: 350 })
  play({ type: 'submit_construction', playerId: owner, tileIndex: 1, action: 'build',
    buildingType: 'C', coInvestors: [{ playerId: investor, maxContribution: 350 }] })
  assert.equal(state.players[investor].lockedCash, 750)
  state = deserializeGameState(serializeGameState(state))
  play({ type: 'resolve_auction' })
  assert.equal(state.tiles[9].ownerCEO, investor)
  assert.equal(state.tiles[10].ownerCEO, rival)
  assert.equal(state.players[investor].lockedCash, 350)
  play({ type: 'resolve_construction' })
  assert.equal(state.tiles[1].totalShares, 18167)
  assert.equal(state.tiles[1].shares[investor], 8167)
  assert.equal(state.players[investor].cash, 1450)
  assert.equal(state.tiles[1].building.cumulativeListCost, 350)
  assert.equal(state.escrowHolds.length, 0)

  play({ type: 'advance_next_year' })
  play({ type: 'set_auto_fund_limit', playerId: investor, limit: 150 })
  play({ type: 'submit_construction', playerId: owner, tileIndex: 1, action: 'upgrade' })
  play({ type: 'resolve_year_through_construction' })
  assert.equal(state.tiles[1].building.level, 2)
  assert.equal(state.players[owner].cash, 2200 - 83)
  assert.equal(state.players[investor].cash, 1450 - 67)
  const stakes = [owner, investor].map(id => state.tiles[1].shares[id])

  play({ type: 'advance_next_year' })
  play({ type: 'submit_construction', playerId: owner, tileIndex: 1, action: 'demolish' })
  play({ type: 'vote_demolish', playerId: owner, tileIndex: 1, approve: false })
  play({ type: 'vote_demolish', playerId: investor, tileIndex: 1, approve: true })
  if (approve) play({ type: 'vote_demolish', playerId: owner, tileIndex: 1, approve: true })
  play({ type: 'resolve_year_through_construction' })
  assert.equal(state.tiles[1].building === null, approve)
  assert.equal(state.players[owner].apRemaining, approve ? 2 : 3)
  const exported = createReplayBundle(state)
  const saved = serializeReplayBundle(exported)
  cfg.buildings.C.listPrices[0] = 400
  exported.config.buildings.C.listPrices[0] = 450
  assert.equal(state.config.buildings.C.listPrices[0], 350)
  assert.equal(serializeReplayBundle(createReplayBundle(state)), saved)
  const run = replayFromBundle(deserializeReplayBundle(saved))
  compareHistory(snapshots, run.snapshots)
  return {
    stakes,
    balances: ids.map(id => [state.players[id].cash, state.players[id].apRemaining]),
    order: state.tieOrder.map(id => ids.indexOf(id)),
    auction: [9, 10].map(i => ids.indexOf(state.tiles[i].ownerCEO)),
    entries: state.ledger.map(e => [e.kind, ids.indexOf(e.playerId), e.cashDelta, e.sharesDelta]),
  }
}

const names = ['toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'BANK', 'P:BANK']
for (const n of [4, 5, 6]) {
  test(n + ' players keep the same economic results after changing IDs and replaying three construction years', () => {
    const regular = Array.from({ length: n }, (_, i) => 'p' + i)
    for (const approve of [false, true]) {
      const seed = 'review-04-' + n + '-' + approve
      const expected = simulate(regular, seed, approve)
      assert.deepEqual(simulate(names.slice(0, n), seed, approve), expected)
    }
  })
}
