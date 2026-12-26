import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import {
  applyCommand, assertStateInvariants, createGame, configureScenarioTile,
  configureScenarioMacro, evaluatePortfolioMarketImpact, evaluateAntitrustEligibility,
  resolveMarket, createReplayBundle, replayFromBundle, serializeReplayBundle,
  deserializeReplayBundle, serializeGameState, deserializeGameState, rational
} from '../engine/index.ts'

const market = { type: 'resolve_year_through_market' }
const construction = { type: 'resolve_year_through_construction' }
const advance = { type: 'advance_next_year' }

function step(state, command) {
  const result = applyCommand(state, command)
  assert.ok(result.ok, JSON.stringify(result.error))
  assertStateInvariants(result.state)
  return result.state
}

function setup(count = 4, seed = 'w2-review') {
  const players = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, name: 'Seat ' + i }))
  let s = createGame({ players, seed })
  for (const playerId of s.draftOrder) s = step(s, { type: 'year0_draft_land_timeout', playerId })
  return s
}

function plot(s, tileIndex, type, level = 1, shares = { p0: 10000 }, extra = {}) {
  const building = type ? {
    type, level, cumulativeListCost: s.config.buildings[type].listPrices[level - 1], profitHistory: []
  } : undefined
  return configureScenarioTile(s, { tileIndex, shares, acquiredYear: 0, building, ...extra })
}

const bundle = s => deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const waveOne = path => JSON.parse(execFileSync('git', [
  'show', '45cd03b5c3570c2809215d0f916c193401ce179f:' + path
], { cwd: root, encoding: 'utf8' }))

// Both fixtures were compared with createReplayBundle output from the accepted Wave 01 build.
for (const price of [300, 350]) {
  test('W2-R1 · replay a Wave 01 export with embedded C1 price $' + price, () => {
    const sample = waveOne('examples/wave01-sample-replay.json')
    const config = waveOne('config/default-v2.2.1.json')
    config.buildings.C.listPrices[0] = price
    const saved = deserializeReplayBundle(JSON.stringify({ ...sample, config }))
    const restored = replayFromBundle(saved)
    const s = restored.finalState
    assert.equal(restored.snapshots.length, 16)
    assert.equal(s.year, 2)
    assert.equal(s.phase, 'phase3_after_construction')
    assert.equal(s.ledger.length, 58)
    assert.equal(s.tiles[14].building.cumulativeListCost, price)
    assert.deepEqual(['p1', 'p2', 'p3', 'p4'].map(id => s.players[id].cash),
      [1450, 2050, 1500, 1750 - price])
    const current = structuredClone(setup().config)
    current.buildings.C.listPrices[0] = price
    const control = replayFromBundle(sample, current)
    assert.deepEqual(restored.snapshots.map(t => t.ledger), control.snapshots.map(t => t.ledger))
    assert.deepEqual(replayFromBundle(bundle(s)).finalState.ledger, s.ledger)
    current.buildings.C.listPrices[0] = price + 50
    assert.throws(() => replayFromBundle(saved, current), /mismatch/i)
  })
}

test('Current market replays reject incomplete embedded rules', () => {
  const current = bundle(step(setup(), market))
  for (const keys of [['macro'], ['market'], ['macro', 'market']]) {
    const broken = structuredClone(current)
    for (const key of keys) delete broken.config[key]
    assert.throws(() => replayFromBundle(broken))
  }
})

test('W2-R2 · a market game must settle the park every year before advancing', () => {
  let s = setup()
  const playerId = s.draftOrder[0]
  s = step(s, { type: 'submit_construction', playerId, tileIndex: 1, action: 'build', buildingType: 'P' })
  s = step(step(s, market), advance)
  const pending = step(s, construction)
  const settled = step(pending, { type: 'resolve_market' })
  const correct = step(step(settled, advance), market)
  const outcome = t => [t.players[playerId].cash, t.players[playerId].prestige, t.tiles[1].building.profitHistory]
  assert.deepEqual(outcome(correct), [1990, 75, [-20, -20, -20]])
  assert.deepEqual(replayFromBundle(bundle(correct)).finalState, correct)
  const before = serializeGameState(pending)
  const result = applyCommand(pending, advance)
  if (!result.ok) {
    assert.equal(serializeGameState(result.state), before)
    return
  }
  // An engine that settles automatically must produce the same economic result.
  const actual = step(result.state, market)
  assert.deepEqual(replayFromBundle(bundle(actual)).finalState, actual)
  assert.deepEqual(outcome(actual), outcome(correct))
  assert.equal(result.state.lastMarketReport.year, 2)
})

test('W2-R3 · a JavaScript write to a separate preview cannot change another game or its replay', () => {
  const s = setup()
  const playerId = s.draftOrder[0]
  const game = step(step(s, { type: 'submit_construction', playerId,
    tileIndex: 1, action: 'build', buildingType: 'I' }), market)
  const saved = bundle(game)
  const snapshot = serializeGameState(game)
  const measure = t => [t.lastMarketReport.cityEconomicRevenue,
    t.lastMarketReport.tiles[1].profitP, t.players[playerId].cash]
  assert.deepEqual(measure(game), [144, 114, 2164])
  const other = resolveMarket(setup(6, 'unrelated'))
  const factor = other.districts.Q2.goodsFactor
  const original = factor.n
  try {
    // A frozen fraction and a detached copy are both safe outcomes.
    Reflect.set(factor, 'n', 0n)
    const replayed = replayFromBundle(saved).finalState
    assert.deepEqual([serializeGameState(game) === snapshot, ...measure(replayed)],
      [true, 144, 114, 2164])
  } finally {
    if (factor.n !== original) Reflect.set(factor, 'n', original)
  }
})

test('AC05 · per-factory profit and portfolio costs across three builds', () => {
  const one = plot(setup(), 9, 'I')
  const two = plot(one, 11, 'I')
  const three = plot(two, 13, 'I')
  for (const [s, value] of [[one, 131], [two, 98], [three, 55]]) {
    const report = resolveMarket(s)
    for (const i of [9, 11, 13]) {
      if (s.tiles[i].building) assert.equal(report.tiles[i].profitP, value)
    }
  }
  const effect = evaluatePortfolioMarketImpact(two, three, 'p0', 150)
  assert.deepEqual([effect.beforePortfolioProfit, effect.afterPortfolioProfit,
    effect.portfolioProfitDelta, effect.oneTimeCost, effect.netBenefitAfterOneTimeCost],
    [196, 165, -31, 150, -181])
  assert.deepEqual(effect.perTileImpacts.map(t => t.cashDeltaChange), [-43, -43, 55])
})

test('AC07 · two exporters, two importers, equal remainders and two odd transport charges', () => {
  let s = setup()
  for (const hub of [4, 12, 20, 28]) s = plot(s, hub)
  for (const idx of [1, 17]) s = plot(s, idx, 'I', 2, { p1: 10000 })
  for (const idx of [9, 25]) s = plot(s, idx, 'I', 1, { p2: 10000 })
  for (const idx of [14, 30]) s = plot(s, idx, 'C', 3, { p3: 10000 })
  const after = step(s, market)
  const r = after.lastMarketReport
  const { Q2, Q4 } = r.districts
  for (const d of [Q2, Q4]) {
    assert.deepEqual([d.localFactoryToStores, d.goodsImported, d.npcGoodsToStores],
      [rational(3), rational(3, 2), rational(5, 2)])
    assert.deepEqual([d.importTransportFeeTotal, d.receivingHubTransportFee, d.sendingHubsTransportPool],
      [3, 1, 2])
  }
  // Source weights are 6:3:5. The $91 split breaks the half-dollar tie in favor of imports.
  assert.deepEqual([Q2, Q4].map(d => [d.totalSpotFeesCollected, d.spotFeesToLocalFactories,
    d.spotFeesToImports, d.spotFeesToNpcBudget]), [[91, 39, 20, 32], [114, 49, 24, 41]])
  assert.deepEqual([4, 12, 20, 28].map(i => r.tiles[i].hubTransportFee), [2, 1, 2, 1])
  assert.deepEqual([1, 17].map(i => r.tiles[i].spotFeeReceivedExport), [20, 18])
  assert.deepEqual([9, 25].map(i => r.tiles[i].spotFeeReceivedLocal), [39, 49])
  assert.deepEqual([after.actualCityBudget, after.publishedCityBudget, after.termOperatingBudgetDelta],
    [73, 73, 73])
  assert.deepEqual(r.feeReconciliation, {
    totalCommercialSpotFees: 205, totalLocalIndustrialFees: 88, totalExportIndustrialFees: 38,
    totalHubTransportFees: 6, totalNpcBudgetFees: 73, discrepancy: 0
  })
})

function q2(r, i, c) {
  return plot(plot(plot(setup(), 9, 'R', r), 11, 'I', i, { p1: 10000 }),
    13, 'C', c, { p2: 10000 })
}

test('AC21 · exact filing threshold with no hub and with 0, 249 and 250 hub shares', () => {
  const s = q2(1, 1, 1)
  const r = resolveMarket(s)
  assert.deepEqual([9, 11, 13].map(i => r.tiles[i].preFeeRevenue), [132, 161, 221])
  assert.deepEqual([9, 11, 13].map(i => r.tiles[i].postFeeRevenue), [132, 195, 187])
  assert.deepEqual(r.antitrust.players.p1.revenueShare, rational(195, 514))
  assert.equal(r.antitrust.players.p1.qualifiesByRevenue, true)
  for (const shares of [0, 249, 250]) {
    const active = plot(s, 12, null, 1, { p1: shares, p3: 10000 - shares })
    const { antitrust: a } = resolveMarket(active)
    assert.equal(a.totalCityRevenue, 568)
    assert.deepEqual(a.players.p1.revenueShare, rational(1980000 + 32 * shares, 5680000))
    assert.equal(a.players.p1.qualifiesByRevenue, shares === 250)
  }
})

test('AC21 · compare all 297 output cells of the market reference table', () => {
  const lines = read('docs/reference/market-27.csv').trim().split(/\r?\n/).slice(1)
  assert.equal(lines.length, 27)
  const totals = [0, 0, 0, 0]
  for (const line of lines) {
    const [r, i, c, ...expected] = line.split(',').map(Number)
    const s = plot(q2(r, i, c), 12, null, 1, { p3: 10000 })
    const report = resolveMarket(s)
    const t = report.tiles
    const flags = []
    for (const includeHubs of [false, true]) {
      for (const revenueBasis of ['pre_fee', 'post_fee']) {
        const a = evaluateAntitrustEligibility(s.tiles, t, s.playerOrder, s.config, { revenueBasis, includeHubs })
        flags.push(Number(a.players.p1.qualifiesByRevenue))
      }
    }
    assert.deepEqual([t[9].preFeeRevenue, t[11].preFeeRevenue, t[13].preFeeRevenue,
      t[13].spotFeePaid, t[11].spotFeeReceivedLocal, report.districts.Q2.spotFeesToNpcBudget,
      t[12].postFeeRevenue, ...flags], expected, line)
    flags.forEach((flag, j) => { totals[j] += flag })
  }
  assert.deepEqual(totals, [8, 14, 6, 11])
})

test('AC22 · a delegated fifth tile changes the rate for all five operating plots', () => {
  let s = setup()
  for (const [i, kind] of [[9, 'R'], [11, 'I'], [13, 'C'], [17, 'R'], [20], [22, 'P'], [23]]) {
    s = plot(s, i, kind)
  }
  assert.equal(resolveMarket(s).adminRatesPct.p0, 0)
  s = plot(s, 25, 'I', 1, { p3: 10000 }, {
    ceoDelegation: { hiredCeo: 'p0', spendLimit: 300, expiresYear: 1, fixedSalary: 7 }
  })
  const r = step(s, market).lastMarketReport
  assert.equal(r.adminManagedCounts.p0, 5)
  assert.equal(r.adminRatesPct.p0, 3)
  assert.equal(r.tiles[13].postFeeRevenue, 187)
  assert.equal(r.tiles[13].adminFee, 6)
  for (const i of [9, 11, 13, 17, 25]) {
    assert.equal(r.tiles[i].adminFee, Math.ceil(3 * r.tiles[i].postFeeRevenue / 100))
  }
  for (const i of [20, 22, 23]) assert.equal(r.tiles[i].adminFee, 0)
  assert.equal(r.tiles[25].ceoFee, 7)
  assert.equal(r.tiles[25].ceoFeeRecipient, 'p0')
})

test('Two-year replay agrees with separate auction, construction and market commands', () => {
  const sample = deserializeReplayBundle(read('examples/wave02-market-sample.json'))
  const combined = replayFromBundle(sample)
  const again = replayFromBundle(bundle(combined.finalState))
  assert.deepEqual(again.snapshots, combined.snapshots)
  const commands = sample.commands.flatMap(c => c.type === market.type
    ? [{ type: 'resolve_auction' }, { type: 'resolve_construction' }, { type: 'resolve_market' }]
    : [c])
  const staged = replayFromBundle({ ...sample, commands })
  const settled = run => run.snapshots.filter(s => s.phase === 'phase3_after_market')
    .map(s => [s.year, s.players, s.tiles, s.actualCityBudget, s.ledger, s.lastMarketReport])
  assert.equal(settled(staged).length, 2)
  assert.deepEqual(settled(staged), settled(combined))
  const last = staged.finalState
  const extra = applyCommand(last, { type: 'resolve_market' })
  assert.equal(extra.ok, false)
  assert.deepEqual(extra.state, last)
})

const sum = numbers => numbers.reduce((a, b) => a + b, 0)
function sumFractions(fractions) {
  return fractions.reduce(({ n, d }, b) => rational(n * b.d + b.n * d, d * b.d), rational(0))
}

test('48 mixed boards reconcile deliveries, shareholder and Bank cash, Prestige and history', () => {
  for (const count of [4, 5, 6]) {
    for (const variant of [0, 1, 2, 3]) {
      let board = setup(count, 'mixed-' + count + '-' + variant)
      for (const { index: i, kind } of board.tiles) {
        if (kind === 'corner' || (kind === 'hub' && i === 4 + 8 * variant)) continue
        const type = kind === 'hub' ? null : ['I', 'C', 'R', 'I', 'P', 'C', 'I'][(i + variant) % 7]
        const level = 1 + (i * 7 + variant) % (type === 'P' ? 2 : 3)
        const bank = (i + variant) % 9 === 0 ? 10000 : 1397
        const shares = bank === 10000 ? {} : {
          ['p' + (i % count)]: 6001, ['p' + ((i + 1) % count)]: 2602
        }
        board = plot(board, i, type, level, shares, { bankShares: bank })
      }
      for (const [heat, isRecession] of [[39, false], [40, false], [70, false], [15, true]]) {
        const s = configureScenarioMacro(board, { heat, isRecession })
        const before = serializeGameState(s)
        const preview = resolveMarket(s)
        const end = step(s, market)
        assert.equal(serializeGameState(s), before)
        assert.deepEqual(end.lastMarketReport, preview)
        assert.deepEqual(deserializeGameState(serializeGameState(end)), end)
        const ds = Object.values(preview.districts)
        const ts = Object.values(preview.tiles)
        const field = key => sum(ts.map(t => t[key]))
        assert.deepEqual(sumFractions(ds.map(d => d.goodsExported)), sumFractions(ds.map(d => d.goodsImported)))
        const budget = end.actualCityBudget - s.actualCityBudget
        assert.equal(field('spotFeePaid'), budget + field('spotFeeReceivedLocal')
          + field('spotFeeReceivedExport') + field('hubTransportFee'))
        assert.equal(field('postFeeRevenue'), preview.cityEconomicRevenue + field('hubBaseFee') - budget)
        for (const t of ts) {
          assert.equal(t.postFeeRevenue - t.maintenance - t.adminFee, t.profitP)
          assert.equal(t.ceoFee + t.bankRetainedProfit + sum(Object.values(t.shareholderCashDeltas)), t.profitP)
          const building = end.tiles[t.tileIndex].building
          if (building) assert.deepEqual(building.profitHistory, [t.profitP])
        }
        for (const id of s.playerOrder) {
          const delta = sum(ts.map(t => (t.shareholderCashDeltas[id] ?? 0)
            + (t.ceoFeeRecipient === id ? t.ceoFee : 0)))
          assert.equal(end.players[id].cash - s.players[id].cash, delta)
          assert.equal(end.players[id].prestige - s.players[id].prestige,
            sum(ts.map(t => t.parkPrestigeAwarded[id] ?? 0)))
        }
      }
    }
  }
})
