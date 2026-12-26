import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  applyCommand, assertStateInvariants, ConfigValidationError, createGame, createReplayBundle,
  DEFAULT_CONFIG, deserializeGameState, deserializeReplayBundle, replayFromBundle,
  resolveMarket, serializeGameState, serializeReplayBundle
} from '../engine/index.ts'

const root = new URL('../', import.meta.url)
const fromWave01 = path => JSON.parse(execFileSync('git', [
  'show', '45cd03b5c3570c2809215d0f916c193401ce179f:' + path
], { cwd: root, encoding: 'utf8' }))
const original = {
  ...fromWave01('examples/wave01-sample-replay.json'),
  config: fromWave01('config/default-v2.2.1.json')
}
const bundle = state => deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)))
const reload = state => deserializeGameState(serializeGameState(state))
const advance = { type: 'advance_next_year' }
const settle = { type: 'resolve_market' }
const combined = { type: 'resolve_year_through_market' }
const buildOnly = { type: 'resolve_year_through_construction' }

function step(s, cmd) {
  const r = applyCommand(s, cmd)
  assert.ok(r.ok, JSON.stringify(r.error))
  assertStateInvariants(r.state)
  return r.state
}

function reject(s, cmd, code) {
  const before = serializeGameState(s)
  const r = applyCommand(s, cmd)
  assert.equal(r.ok, false)
  assert.equal(r.error.code, code)
  assert.equal(r.state, s)
  assert.equal(serializeGameState(s), before)
}

test('W2-R1 · preserve custom Wave 01 rules and resume the migrated game through market settlement', () => {
  const historical = structuredClone(original)
  const cfg = historical.config
  cfg.buildings.C.listPrices[0] = 400
  cfg.auction.minBidNumerator = 70
  cfg.rules.antitrustRevenueBasis = 'pre_fee'
  cfg.rules.antitrustIncludeHubs = false
  cfg.players.initialCash = 2850
  cfg.years.initialSharesPerTile = 12000
  const before = serializeReplayBundle(historical)
  const result = replayFromBundle(historical)
  const s = result.finalState
  // Values recorded using the accepted Wave 01 engine at 45cd03b.
  assert.deepEqual([s.players.p4.cash, s.tiles[14].totalShares, s.ledger.length], [1700, 20400, 58])
  const { macro, market, schemaVersion, ...rules } = s.config
  assert.equal(schemaVersion, '1.1.0')
  assert.deepEqual({ ...rules, schemaVersion: '1.0.0' }, cfg)
  assert.deepEqual([macro, market], [DEFAULT_CONFIG.macro, DEFAULT_CONFIG.market])
  assert.equal(serializeReplayBundle(historical), before)
  assert.deepEqual(replayFromBundle(bundle(s)).snapshots, result.snapshots)
  const active = step(reload(s), settle)
  assert.equal(active.lastMarketReport.antitrust.revenueBasis, 'pre_fee')
  assert.equal(active.lastMarketReport.antitrust.includeHubs, false)
  assert.deepEqual(replayFromBundle(bundle(active)).finalState, active)
  reject(step(step(active, advance), buildOnly), advance, 'MARKET_SETTLEMENT_REQUIRED')
})

test('W2-R1 · check schemas and rule conflicts before dispatching an invalid first command', () => {
  const bad = { ...original, commands: [{ type: 'unknown' }] }
  const conflict = structuredClone(DEFAULT_CONFIG)
  conflict.auction.minBidNumerator = 75
  assert.throws(() => replayFromBundle(bad, conflict), /Config mismatch/i)
  for (const c of [settle, combined]) {
    assert.throws(() => replayFromBundle({ ...bad, commands: [...bad.commands, c] }), ConfigValidationError)
  }
  for (const key of ['macro', 'market']) {
    const config = { ...original.config, [key]: DEFAULT_CONFIG[key] }
    assert.throws(() => replayFromBundle({ ...bad, config }), ConfigValidationError)
  }
  const missing = structuredClone(original.config)
  delete missing.auction.minBidNumerator
  assert.throws(() => replayFromBundle({ ...bad, config: missing }), ConfigValidationError)
  assert.throws(() => replayFromBundle(bad), /command #1/)
})

test('W2-R1 · a pending Wave 01 bid keeps its hold and resumes identically after export', () => {
  const mid = replayFromBundle({ ...original, commands: original.commands.slice(0, 5) }).finalState
  assert.equal(mid.players.p1.lockedCash, 500)
  const live = original.commands.slice(5).reduce(step, replayFromBundle(bundle(mid)).finalState)
  assert.deepEqual(live, replayFromBundle(original).finalState)
  assert.equal(live.players.p1.lockedCash, 0)
})

function parkGame(count) {
  const ids = ['p0', 'valueOf', 'p2', 'toString', 'p4', 'hasOwnProperty'].slice(0, count)
  let s = createGame({ seed: 'park-' + count, players: ids.map(id => ({ id, name: id })) })
  for (const playerId of s.draftOrder) s = step(s, { type: 'year0_draft_land_timeout', playerId })
  return step(s, { type: 'submit_construction', playerId: s.draftOrder[0],
    tileIndex: 1, action: 'build', buildingType: 'P' })
}

for (const count of [4, 5, 6]) {
  test('W2-R2 · reload each year and enforce exactly one market settlement with ' + count + ' players', () => {
    let s = parkGame(count)
    const owner = s.draftOrder[0]
    const start = count - 3
    const history = []
    // Exercise the Wave 02 market loop only. Credit, interest, Heat and scoring come later.
    for (let year = 1; year <= 12; year++) {
      const opening = reload(s)
      assertStateInvariants(opening)
      const pending = reload(year % 2
        ? step(opening, buildOnly)
        : step(step(opening, { type: 'resolve_auction' }), { type: 'resolve_construction' }))
      assertStateInvariants(pending)
      if (year < start) {
        s = step(pending, advance)
        continue
      }
      if (year > start) {
        assert.equal(pending.lastMarketReport.year, year - 1)
        reject(pending, advance, 'MARKET_SETTLEMENT_REQUIRED')
        if (year === start + 1) {
          const invalid = bundle(pending)
          invalid.commands.push(advance)
          for (const verify of [true, false]) {
            assert.throws(() => replayFromBundle(invalid, undefined, verify), /MARKET_SETTLEMENT_REQUIRED/)
          }
        }
      }
      const staged = step(pending, settle)
      const direct = step(opening, combined)
      assert.deepEqual(staged.lastMarketReport, direct.lastMarketReport)
      assert.deepEqual(staged.ledger, direct.ledger)
      s = reload(year % 2 ? direct : staged)
      assertStateInvariants(s)
      assert.equal(s.lastMarketReport.year, year)
      history.push(-20)
      assert.deepEqual(s.tiles[1].building.profitHistory, history)
      assert.equal(s.players[owner].prestige, 25 * history.length)
      assert.equal(s.players[owner].cash, 2050 - 20 * history.length)
      reject(s, settle, 'INVALID_PHASE')
      if (year < 12) s = step(s, advance)
    }
    reject(s, advance, 'FINAL_YEAR_REACHED')
    assert.deepEqual(replayFromBundle(bundle(s)).finalState, s)
  })
}

test('W2-R2 · invariant checks reject mismatched report years before and after settlement', () => {
  const first = step(parkGame(4), combined)
  const next = step(first, advance)
  for (const s of [first, next, step(next, { type: 'resolve_auction' }), step(next, buildOnly)]) {
    const invalid = reload(s)
    invalid.lastMarketReport.year = 2
    assert.throws(() => assertStateInvariants(invalid), /lastMarketReport.year/)
  }
  const missing = { ...first, lastMarketReport: null }
  reject(missing, advance, 'MARKET_SETTLEMENT_REQUIRED')
  assert.throws(() => assertStateInvariants(missing), /lastMarketReport.year/)
})

function fractions(obj) {
  if (!obj || typeof obj !== 'object') return []
  if (typeof obj.n === 'bigint' && typeof obj.d === 'bigint') return [obj]
  return Object.values(obj).flatMap(fractions)
}

test('W2-R3 · every reported fraction is isolated across separate previews, settlement and replay', () => {
  const raw = readFileSync(new URL('examples/wave02-market-sample.json', root), 'utf8')
  const s = replayFromBundle(deserializeReplayBundle(raw)).finalState
  const before = serializeGameState(s)
  const first = fractions(resolveMarket(s))
  const second = new Set([...fractions(resolveMarket(s)), ...fractions(s.lastMarketReport)])
  assert.ok(first.some(r => r.d > 1n))
  assert.ok(first.some(r => r.n === 0n))
  assert.ok(first.some(r => r.n === r.d))
  for (const f of first) {
    assert.equal(second.has(f), false)
    assert.ok(Object.isFrozen(f))
    assert.equal(Reflect.set(f, 'n', f.n + 1n), false)
    assert.equal(Reflect.set(f, 'd', 0n), false)
  }
  assert.equal(serializeGameState(s), before)
  assert.equal(serializeGameState(replayFromBundle(bundle(s)).finalState), before)
})
