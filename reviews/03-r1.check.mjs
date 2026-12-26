import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as engine from '../engine/index.ts'
import {
  applyCommand, assertStateInvariants, createGame, DEFAULT_CONFIG, configureScenarioTile,
  configureScenarioPlayer, configureScenarioMacro, settleYear, createReplayBundle,
  replayFromBundle, serializeReplayBundle, deserializeReplayBundle, serializeGameState,
  deserializeGameState, rational, addRational, computeUtilizationHeat, computePlayerMaxDebt, getBankLiquidationLots
} from '../engine/index.ts'

const advance = { type: 'advance_next_year' }
const settle = { type: 'settle_year' }
const combinedMarket = { type: 'resolve_year_through_market' }
const borrow = (playerId, amount) => ({ type: 'bank_borrow', playerId, amount })
const repay = (playerId, amount) => ({ type: 'bank_repay', playerId, amount })
const insure = playerId => ({ type: 'buy_insurance', playerId })
const bid = (playerId, primaryTile, primaryBid) => ({ type: 'submit_sealed_bid', playerId, primaryTile, primaryBid })
const bundle = s => deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))

function step(s, cmd) {
  const r = applyCommand(s, cmd)
  assert.ok(r.ok, JSON.stringify(r.error))
  assertStateInvariants(r.state)
  return r.state
}

function setup(config = DEFAULT_CONFIG, count = 4) {
  const players = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, name: 'Seat ' + i }))
  let s = createGame({ players, seed: 'review-03', config })
  for (const playerId of s.draftOrder) s = step(s, { type: 'year0_draft_land_timeout', playerId })
  return s
}

function atYear(s, year) {
  while (s.year < year) s = step(step(s, settle), advance)
  return s
}

function unchanged(s, before, result) {
  assert.equal(result.ok, false, 'Expected an atomic rejection')
  assert.equal(serializeGameState(s), before)
  assert.equal(serializeGameState(result.state), before)
}

for (const [label, options, cash] of [
  ['empty options', {}, 2378],
  ['a two-point rate adjustment', { yearEndOptions: { rateAdjustmentPct: 2 } }, 2374]
]) {
  test('W3-R1 · settleYear with ' + label + ' must preserve settlement on export', () => {
    const s = setup()
    const id = s.draftOrder[0]
    const out = settleYear(s, [borrow(id, 200)], undefined, options)
    assert.equal(out.ok, true)
    const end = out.state
    assertStateInvariants(end)
    assert.equal(end.players[id].cash, cash)
    const replayed = replayFromBundle(bundle(end)).finalState
    const summary = t => [t.phase, t.players[id].cash, t.ledger.length, t.lastAnnualSettlement?.year]
    assert.deepEqual(summary(replayed), summary(end))
    assert.deepEqual(replayed, end)
    assert.deepEqual(replayFromBundle(bundle(step(end, advance))).finalState, step(end, advance))
  })
}

for (const [label, commands] of [
  ['a second settlement', [settle, advance]],
  ['a market-only year', [combinedMarket, advance]]
]) {
  test('W3-R2 · a single Phase 2 batch must reject ' + label, () => {
    const s = setup()
    const before = serializeGameState(s)
    const res = settleYear(s, commands)
    unchanged(s, before, res)
  })
}

test('W3-R3 · opening Heat at the trigger cannot grant a loan at recession rates', () => {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.years.initialHeat = 89
  const hot = setup(cfg)
  assert.equal(hot.macroState, 'overheat')
  assert.equal(step(hot, borrow('p0', 100)).players.p0.bankDebt, 100)
  for (const h of [90, 100]) {
    const custom = structuredClone(DEFAULT_CONFIG)
    custom.years.initialHeat = h
    let s
    try {
      s = setup(custom)
    } catch (err) {
      // Strict rejection of an invalid initial condition is also coherent.
      assert.match(err.message, /heat|recession/i)
      continue
    }
    const b = applyCommand(s, borrow('p0', 100))
    assert.deepEqual([s.macroState, s.isRecession, s.heat, b.ok], ['recession', true, 15, false])
    const t = step(s, settle)
    assert.equal(t.heat, 25)
    assert.equal(t.isRecession, true)
  }
})

function distressed(year, cash) {
  let s = atYear(setup(), year)
  s = configureScenarioMacro(s, { heat: 15, isRecession: true })
  s = configureScenarioPlayer(s, s.draftOrder[0], { cash, bankDebt: 2000 })
  return step(s, settle)
}

test('W3-R4 · no following-year public liquidation lot after final scoring', () => {
  const end = distressed(12, 224)
  assert.equal(end.phase, 'game_over')
  assert.equal(end.tiles[1].bankShares, 10000)
  assert.deepEqual(getBankLiquidationLots(end), [])
})

test('AC10–AC12 · a dollar separates cure, Chapter 11 and terminal insolvency', () => {
  const cured = distressed(4, 225)
  const id = cured.draftOrder[0]
  const p = cured.lastAnnualSettlement.players[id]
  assert.deepEqual([p.interestDue, p.liquidationProceeds, p.endingCash,
    p.liquidationCreditPenalty, p.enteredChapter11], [420, 195, 0, 50, false])
  const relief = distressed(4, 224)
  const q = relief.players[id]
  assert.deepEqual([q.cash, q.creditScore, q.bankDebt, q.loanBanYears, q.publicServiceYearsRemaining,
    q.extraVotes, q.bankruptcyCount], [800, 300, 0, 2, 3, 2, 1])
  const next = step(relief, advance)
  const lots = getBankLiquidationLots(next)
  assert.deepEqual(lots.map(l => [l.tileIndex, l.bankShares, l.auctionFloor]), [[1, 10000, 150]])
  const y8 = atYear(next, 8)
  assert.equal(y8.players[id].cash, 1400)
  assert.deepEqual(y8.ledger.filter(e => e.kind === 'public_service_benefit_paid').map(e => e.year), [5, 6, 7])
  const end = distressed(12, 224)
  const score = end.finalScoring.players[id]
  assert.deepEqual([score.cash, score.totalDebt, score.bankruptcyCount, score.legacyScore], [-1, 2000, 0, -2001])
})

test('AC08 and AC19 · Heat has the exact 24/35 threshold even at very large scales', () => {
  const k = 10n ** 22n
  assert.deepEqual([685, 686].map(n => computeUtilizationHeat(n, 1000)), [0, 1])
  assert.deepEqual([-1n, 0n, 1n].map(delta =>
    computeUtilizationHeat(rational(24n * k + delta, 11n), rational(35n * k, 11n))), [0, 1, 1])
  assert.equal(computeUtilizationHeat(1, 0), 0)
})

test('AC20 · exact board with a prior-year policy and a natural transition from 75 to 89', () => {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.modules.insuranceEnabled = true
  cfg.years.initialHeat = 75
  cfg.players.initialCreditScore = 850
  let s = setup(cfg)
  for (const [i, id, type, level] of [
    [1, 'p2', 'R', 2], [2, 'p2', 'R', 2], [6, 'p0', 'C', 2], [7, 'p1', 'C', 2],
    [9, 'p2', 'R', 2], [10, 'p2', 'R', 2], [14, 'p0', 'I', 3], [15, 'p1', 'I', 3]
  ]) {
    const cost = cfg.buildings[type].listPrices[level - 1]
    s = configureScenarioTile(s, { tileIndex: i, shares: { [id]: 10000 }, acquiredYear: 0,
      building: { type, level, cumulativeListCost: cost, profitHistory: [] } })
  }
  s = [insure('p0'), borrow('p0', 1000), borrow('p1', 1000), borrow('p2', 240), settle, advance].reduce(step, s)
  const opening = s
  s = [borrow('p2', 900), bid('p0', 21, s.players.p0.cash), bid('p1', 29, s.players.p1.cash), settle].reduce(step, s)
  assert.equal(opening.heat, 89)
  assert.equal(opening.insurancePolicies[0].premiumPaid, 340)
  assert.ok(computePlayerMaxDebt(opening, 'p1', cfg) > 1000)
  const r = s.lastAnnualSettlement
  assert.deepEqual([r.openingHeat, r.constructionSpendB, r.netVoluntaryDebtL, r.spendDebtHeatDelta,
    r.utilizationHeatDelta, r.closingHeat, r.nextMacroState], [89, 0, 900, 8, 1, 15, 'recession'])
  const tiles = s.lastMarketReport.tiles
  for (const [indices, x, d] of [[[1, 2, 6, 7], 818, 1188], [[9, 10, 14, 15], 1006, 1472]]) {
    assert.equal(indices.reduce((total, i) => total + tiles[i].preFeeRevenue, 0), x)
    assert.deepEqual(indices.reduce((total, i) => addRational(total, tiles[i].designCapacity),
      rational(0)), rational(d))
  }
  assert.deepEqual([r.cityEconomicRevenue, r.cityDesignCapacity], [1824, rational(2660)])
  assert.equal(s.insurancePolicies[0].status, 'paid')
  assert.equal(r.totalInsurancePayout, 500)
  assert.equal(r.totalWealthTaxCollected, 79)
  const { p0, p1 } = r.players
  assert.deepEqual([p0.cashAfterInterest, p1.cashAfterInterest], [-33, -33])
  assert.deepEqual([p0.endingCash, p0.rescueBorrowed, p0.liquidatedTiles], [467, 0, []])
  assert.deepEqual([p1.rescueBorrowed, p1.liquidationCreditPenalty, p1.liquidationProceeds], [0, 50, 195])
  const relevant = s.ledger.filter(e => ['insurance_payout', 'stake_liquidated'].includes(e.kind))
  assert.deepEqual(relevant.map(e => e.kind), ['insurance_payout', 'stake_liquidated'])
  assert.equal(step(step(s, advance), settle).lastAnnualSettlement.totalInsurancePayout, 0)
})

test('AC09, AC23 · debt netting separates a voluntary draw from an automatic rescue', () => {
  let s = setup()
  s = configureScenarioTile(s, { tileIndex: 25, shares: { p2: 10000 } })
  for (const i of [9, 10, 13, 15, 22]) {
    const level = i === 22 ? 1 : 2
    s = configureScenarioTile(s, { tileIndex: i, shares: { p3: 10000 }, acquiredYear: 0,
      building: { type: 'P', level, cumulativeListCost: 150 * level, profitHistory: [] } })
  }
  s = configureScenarioPlayer(s, 'p0', { bankDebt: 400 })
  s = configureScenarioPlayer(s, 'p1', { bankDebt: 200 })
  s = configureScenarioPlayer(s, 'p3', { cash: 0 })
  const draw = step(s, borrow('p2', 400))
  const first = step(draw, settle).lastAnnualSettlement.players.p2
  assert.deepEqual([first.openingBankDebt, first.lockedBankDebt, first.interestDue, first.creditAwarded],
    [0, 400, 44, 0])
  const end = [repay('p0', 300), borrow('p2', 100), settle].reduce(step, draw)
  const r = end.lastAnnualSettlement
  assert.deepEqual(end.playerOrder.map(id => r.players[id].lockedBankDebt), [100, 200, 500, 0])
  assert.equal(r.netVoluntaryDebtL, 200)
  assert.equal(r.players.p3.rescueBorrowed, 180)
  assert.equal(step(end, advance).yearStartSnapshot.players.p3.bankDebt, 180)
})

test('AC24 · one dollar of rescue cannot restore the credit reward', () => {
  const s = configureScenarioTile(setup(), { tileIndex: 29, shares: { p0: 10000 } })
  for (const cash of [33, 34]) {
    const start = configureScenarioPlayer(s, 'p0', { bankDebt: 400, creditScore: 835, cash })
    const p = step(start, settle).lastAnnualSettlement.players.p0
    assert.deepEqual([p.interestDue, p.cashAfterInterest, p.rescueBorrowed, p.endingCreditScore],
      [34, cash - 34, 34 - cash, cash === 34 ? 850 : 835])
  }
})

for (const mode of ['start_only', 'both_ends']) {
  test('AC25 · compare four locked balances for Guardian of Justice under ' + mode, () => {
    const cfg = structuredClone(DEFAULT_CONFIG)
    cfg.modules.objectivesEnabled = true
    cfg.rules.creditCheckMode = mode
    let s = configureScenarioMacro(atYear(setup(cfg), 12), { heat: 40, isRecession: false })
    s = configureScenarioPlayer(s, 'p0', { cash: 1000, creditScore: 835, bankDebt: 400,
      totalBankInterestPaid: 200, secretObjective: 'guardian_of_justice' })
    const results = [0, 1, 399, 400].map(debt => {
      const t = step(debt === 400 ? s : step(s, repay('p0', 400 - debt)), settle)
      const p = t.lastAnnualSettlement.players.p0
      const score = t.finalScoring.players.p0
      assert.equal(p.wealthTaxPaid, 0)
      return [p.interestDue, p.creditAwarded, score.objectiveBonus, score.legacyScore]
    })
    const base = results[0][3]
    const deltas = results.map(([due, credit, bonus, score]) => [due, credit, bonus, score - base])
    assert.deepEqual(deltas, [[0, 0, 0, 0], mode === 'start_only' ? [1, 15, 950, 949] : [1, 0, 0, -1],
      mode === 'start_only' ? [34, 15, 950, 916] : [34, 0, 0, -34], [34, 15, 950, 916]])
  })
}

test('AC13 · compare a late I1 build with keeping the same auctioned plot vacant', () => {
  const start = step(setup(), bid('p0', 9, 400))
  const s = atYear(start, 12)
  const vacant = step(s, settle)
  const built = step(step(s, { type: 'submit_construction', playerId: 'p0',
    tileIndex: 9, action: 'build', buildingType: 'I' }), settle)
  const t = built.finalScoring.tileValuations[9]
  assert.deepEqual([t.bookValue, t.recentProfitSum, t.vfinal], [505, 113, 348])
  assert.equal(built.finalScoring.players.p0.legacyScore - vacant.finalScoring.players.p0.legacyScore, 71)
  assert.deepEqual(replayFromBundle(bundle(built)).finalState, built)
})

test('The sample matches all 12 annual reports, ledgers and final scores across three command paths', () => {
  const raw = readFileSync(new URL('../examples/wave03-12year-sample.json', import.meta.url), 'utf8')
  const sample = deserializeReplayBundle(raw)
  const normal = replayFromBundle(sample)
  assert.equal(normal.snapshots.length, 70)
  const again = replayFromBundle(bundle(normal.finalState))
  assert.deepEqual(again.snapshots, normal.snapshots)
  const separate = sample.commands.flatMap(c => c.type === 'settle_year'
    ? [{ type: 'resolve_auction' }, { type: 'resolve_construction' }, { type: 'resolve_market' },
      { type: 'resolve_year_end' }] : [c])
  const staged = replayFromBundle({ ...sample, commands: separate })
  const extract = run => run.snapshots.filter(s => ['phase3_year_complete', 'game_over'].includes(s.phase))
  const original = extract(normal)
  const expanded = extract(staged)
  assert.equal(original.length, 12)
  assert.equal(expanded.length, 12)
  let s = normal.snapshots[4]
  let orders = []
  for (const cmd of sample.commands.slice(4)) {
    if (cmd.type === 'advance_next_year') {
      s = step(s, advance)
    } else if (cmd.type === 'settle_year' || cmd.type === 'resolve_year_end') {
      const result = settleYear(s, orders)
      assert.ok(result.ok)
      orders = []
      s = deserializeGameState(serializeGameState(result.state))
      assertStateInvariants(s)
      const i = s.year - 1
      for (const path of [original, expanded]) {
        // The original sample uses four staged commands in year 2.
        assert.deepEqual({ ...s, commandLog: [] }, { ...path[i], commandLog: [] })
      }
    } else if (!['resolve_auction', 'resolve_construction', 'resolve_market'].includes(cmd.type)) {
      orders.push(cmd)
    }
  }
  assert.equal(s.actualCityBudget, 1333)
  assert.equal(s.ledger.length, 662)
  assert.deepEqual(replayFromBundle(bundle(s)).finalState, s)
  assert.deepEqual(s.finalScoring.rankings.map(p => p.legacyScore), [7136, 6787, 5486, 4252])
})

test('W3-R5 · direct year-end settlement must not silently change the bound interest rate', () => {
  const s = [borrow('p0', 200), combinedMarket].reduce(step, setup())
  const config = structuredClone(s.config)
  config.macro.boom.baseRatePct = 1
  const command = { type: 'resolve_year_end' }
  const before = serializeGameState(s)
  const normal = step(s, command)
  assert.equal(normal.lastAnnualSettlement.players.p0.interestDue, 22)
  const blocked = applyCommand(s, command, config)
  unchanged(s, before, blocked)
  assert.equal(blocked.error.code, 'CONFIG_MISMATCH')
  // Keeping raw settlement internal also avoids a conflicting public entry point.
  if (typeof engine.resolveYearEnd !== 'function') return
  const direct = engine.resolveYearEnd(s, config)
  if (!direct.ok) {
    unchanged(s, before, direct)
    return
  }
  assertStateInvariants(direct.state)
  assert.equal(direct.state.lastAnnualSettlement.players.p0.interestDue, 22)
  assert.deepEqual(direct.state.ledger, normal.ledger)
})
