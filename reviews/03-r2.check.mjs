import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyCommand, assertStateInvariants, createGame, DEFAULT_CONFIG, configureScenarioTile,
  configureScenarioPlayer, bankBorrow, buyInsurance, settleYear, createReplayBundle,
  replayFromBundle, serializeReplayBundle, deserializeReplayBundle, serializeGameState,
  deserializeGameState, rational, computePlayerInsuranceLimit, submitLiquidationBid, getBankLiquidationLots
} from '../engine/index.ts'

const advance = { type: 'advance_next_year' }
const lot = (playerId, tileIndex, bidAmount) => ({ type: 'submit_liquidation_bid', playerId, tileIndex, bidAmount })
const auction = { type: 'resolve_auction' }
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

const reload = s => deserializeGameState(serializeGameState(s))

function expectUnchanged(s, before, result, code) {
  assert.equal(result.ok, false)
  if (code) assert.equal(result.error.code, code)
  assert.equal(serializeGameState(result.state), before)
  assert.equal(serializeGameState(s), before)
}

test('W3-R6 · a public C3 purchase counts at the insurance lock before the recession payout', () => {
  // Step 10b takes the C3 from p3 in year 1. The following year uses real commands.
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.modules.insuranceEnabled = true
  cfg.years.initialHeat = 83
  let s = setup(cfg)
  for (const [i, playerId] of [[29, 'p0'], [30, 'p0'], [17, 'p1'], [18, 'p1'], [19, 'p1'], [21, 'p1'], [2, 'p1'],
    [9, 'p2'], [10, 'p2'], [11, 'p2']]) {
    s = configureScenarioTile(s, { tileIndex: i, acquiredYear: 0, shares: { [playerId]: 10000 } })
  }
  s = configureScenarioTile(s, { tileIndex: 25, acquiredYear: 0, shares: { p3: 10000 },
    building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] } })
  s = configureScenarioPlayer(s, 'p3', { cash: 0, bankDebt: 970, creditScore: 700 })
  s = [borrow('p2', 960), settle, advance].reduce(step, s)
  const open = s
  const insured = [borrow('p0', 1000), insure('p0')].reduce(step, open)
  const pending = [lot('p0', 25, 580), repay('p0', 1000), borrow('p1', 1500)].reduce(step, insured)
  const afterAuction = step(pending, auction)
  const end = step(pending, settle)
  assert.equal(open.year, 2)
  assert.equal(open.heat, 84)
  assert.deepEqual(open.lastAnnualSettlement.players.p3.liquidatedTiles, [25])
  assert.deepEqual(getBankLiquidationLots(open).map(l => [l.tileIndex, l.tileBookValue, l.auctionFloor]),
    [[25, 1160, 580]])
  assert.equal(insured.insurancePolicies[0].premiumPaid, 340)
  assert.equal(afterAuction.tiles[25].ownerCEO, 'p0')
  assert.equal(computePlayerInsuranceLimit(afterAuction, 'p0', cfg), 1)
  assert.equal(end.lastAnnualSettlement.netVoluntaryDebtL, 1500)
  assert.equal(end.lastAnnualSettlement.recessionTriggered, true)

  // Hold ownership and purchase cost constant while moving the public transfer before the lock.
  let paid = configureScenarioTile(open, {
    tileIndex: 25, acquiredYear: 0, shares: { p0: 10000 }, building: open.tiles[25].building
  })
  paid = configureScenarioPlayer(paid, 'p0', { cash: open.players.p0.cash - 580 })
  const control = [borrow('p0', 1000), insure('p0'), repay('p0', 1000), borrow('p1', 1500), settle].reduce(step, paid)
  const outcomes = game => {
    const r = game.lastAnnualSettlement.players.p0
    return [game.insurancePolicies[0].status, r.insurancePayoutReceived, r.wealthTaxPaid, r.endingCash]
  }
  assert.deepEqual(outcomes(control), ['paid', 500, 5, 1937])
  const loser = step(step(pending, lot('p2', 25, 600)), settle)
  assert.equal(loser.tiles[25].ownerCEO, 'p2')
  assert.equal(loser.insurancePolicies[0].status, 'cancelled_limit')
  assert.equal(loser.lastAnnualSettlement.players.p0.insurancePayoutReceived, 0)
  const viaBatch = settleYear(open, [borrow('p0', 1000), insure('p0'), lot('p0', 25, 580),
    repay('p0', 1000), borrow('p1', 1500)])
  assert.ok(viaBatch.ok)
  assert.deepEqual(viaBatch.state, end)
  const staged = step(step(step(afterAuction, { type: 'resolve_construction' }),
    { type: 'resolve_market' }), { type: 'resolve_year_end' })
  assert.deepEqual(outcomes(staged), outcomes(end))
  assert.deepEqual(outcomes(end), outcomes(control))
})

function saleYear(count) {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.years.initialHeat = 89
  let s = setup(cfg, count)
  const [seller, parkOwner, rival, other] = s.draftOrder
  const park = (playerId, tileIndex) => ({ type: 'submit_construction', playerId, tileIndex,
    action: 'build', buildingType: 'P' })
  for (const id of s.draftOrder) s = step(s, borrow(id, 210))
  s = [park(parkOwner, 2), park(other, 5), bid(seller, 25, 2410), settle].reduce(step, s)
  assert.equal(s.isRecession, true)
  assert.deepEqual(s.lastAnnualSettlement.players[seller].liquidatedTiles, [1])
  return { s: step(s, advance), parkOwner, rival, other }
}

for (const count of [4, 5, 6]) {
  test('W3-R4 · tied public bids and a sealed purchase replay through scoring for ' + count + ' players', () => {
    const { s, parkOwner, rival } = saleYear(count)
    assert.equal(getBankLiquidationLots(s)[0].auctionFloor, 165)
    const a = lot(parkOwner, 1, 180)
    const b = lot(rival, 1, 180)
    const sealed = bid(rival, 17, 430)
    for (const actions of [[a, b, sealed], [sealed, b, a]]) {
      const pending = actions.reduce(step, s)
      assert.equal(pending.players[rival].lockedCash, 610)
      assert.deepEqual(replayFromBundle(bundle(pending)).finalState, pending)
      const won = step(reload(pending), auction)
      assert.equal(won.tiles[1].ownerCEO, parkOwner)
      assert.equal(won.tiles[1].totalShares, 10000)
      assert.equal(won.tiles[1].bankShares, 0)
      assert.equal(won.tiles[17].ownerCEO, rival)
      assert.equal(won.players[parkOwner].cash, s.players[parkOwner].cash - 180)
      assert.equal(won.players[rival].cash, s.players[rival].cash - 430)
      assert.equal(won.players[rival].apRemaining, 1)
      assert.ok(won.playerOrder.every(id => won.players[id].lockedCash === 0))
      const batched = settleYear(s, actions)
      assert.ok(batched.ok)
      assert.deepEqual(batched.state, step(pending, settle))
      const next = step(batched.state, advance)
      expectUnchanged(next, serializeGameState(next), applyCommand(next, b), 'NO_BANK_LIQUIDATION_LOT')
      const final = step(atYear(next, 12), settle)
      assert.equal(final.phase, 'game_over')
      assert.deepEqual(replayFromBundle(bundle(final)).finalState, final)
    }
  })
}

test('W3-R4 · the Shark wins a tie on a partial lot and both construction payers recover escrow', () => {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.modules.rolesEnabled = true
  let s = configureScenarioTile(setup(cfg), {
    tileIndex: 9, shares: { p0: 4200, p1: 3900 }, bankShares: 1900
  })
  s = configureScenarioPlayer(s, 'p1', { role: 'shark' })
  const project = { action: 'build', tileIndex: 9, buildingType: 'C' }
  const investor = { playerId: 'p2', maxContribution: 100 }
  const pending = [
    { type: 'approve_co_investment', orderingPlayerId: 'p0', ...project, ...investor },
    { type: 'submit_construction', playerId: 'p0', ...project, coInvestors: [investor] },
    lot('p3', 9, 49), lot('p1', 9, 49)
  ].reduce(step, s)
  const won = step(pending, auction)
  assert.deepEqual(pending.playerOrder.map(id => pending.players[id].lockedCash), [200, 49, 100, 49])
  assert.deepEqual(won.tiles[9].shares, { p0: 4200, p1: 5800 })
  assert.deepEqual([won.tiles[9].ownerCEO, won.tiles[9].actingCEO], ['p1', 'p1'])
  assert.equal(won.constructionOrders[0].status, 'cancelled_ceo_change')
  assert.equal(won.players.p0.apRemaining, 3)
  assert.deepEqual(won.playerOrder.map(id => won.players[id].cash - s.players[id].cash), [0, -45, 0, 0])
  assert.ok(won.playerOrder.every(id => won.players[id].lockedCash === 0))
  assert.equal(step(pending, settle).tiles[9].building, null)
})

test('W3-R4 · a year 11 liquidation remains buyable in year 12 with no extra auction at game over', () => {
  const s = atYear(setup(), 11)
  const id = s.draftOrder[0]
  const low = configureScenarioPlayer(s, id, { cash: 0, bankDebt: 500 })
  const next = step(step(low, settle), advance)
  assert.equal(next.year, 12)
  assert.equal(getBankLiquidationLots(next)[0].auctionFloor, 150)
  const final = step(step(next, lot('p1', 1, 150)), settle)
  assert.equal(final.phase, 'game_over')
  assert.equal(final.tiles[1].ownerCEO, 'p1')
  assert.equal(final.finalScoring.tileValuations[1].vfinal, 180)
  assert.deepEqual(getBankLiquidationLots(final), [])
})

test('W3-R1 · exact modifiers survive caller edits, staged settlement and a second year', () => {
  const s = setup()
  const id = s.draftOrder[0]
  const k = 10n ** 20n
  const m = { districtPolicyMultipliers: { Q1: { n: k + 1n, d: k } },
    tileCapacityEventMultipliers: { 1: rational(11, 10) },
    buildingPolicyMultipliers: { R: rational(3, 2) } }
  const opt = { marketModifiers: m, yearEndOptions: { rateAdjustmentPct: 2 } }
  const actions = [borrow(id, 200), { type: 'submit_construction',
    tileIndex: 1, playerId: id, action: 'build', buildingType: 'R' }]
  const r = settleYear(s, actions, undefined, opt)
  assert.ok(r.ok)
  const t = r.state
  assert.equal(t.lastAnnualSettlement.players[id].interestDue, 26)
  assert.equal(t.lastMarketReport.cityEconomicRevenue, 196)
  const staged = [...actions, auction, { type: 'resolve_construction' },
    { type: 'resolve_market', modifiers: m }, { type: 'resolve_year_end', options: opt.yearEndOptions }]
    .reduce(step, s)
  const combined = [...actions, { ...combinedMarket, modifiers: m },
    { type: 'resolve_year_end', options: opt.yearEndOptions }].reduce(step, s)
  const before = serializeGameState(t)
  m.districtPolicyMultipliers.Q1.n = 0n
  opt.yearEndOptions.rateAdjustmentPct = 99
  assert.equal(serializeGameState(t), before)
  for (const result of [t, staged, combined]) {
    assert.deepEqual({ ...result, commandLog: [] }, { ...t, commandLog: [] })
    const end = step(step(reload(result), advance), settle)
    assert.deepEqual(replayFromBundle(bundle(end)).finalState, end)
  }
})

test('W3-R2 and W3-R5 · failed batches and conflicting rules leave simultaneous bids untouched', () => {
  const { s, parkOwner, rival } = saleYear(4)
  const pending = step(s, bid(rival, 17, 430))
  const before = serializeGameState(pending)
  const a = lot(parkOwner, 1, 200)
  for (const bad of [advance, auction, settle, { type: 'resolve_year_end' }]) {
    expectUnchanged(pending, before, settleYear(pending, [a, bad]), 'INVALID_PHASE2_ACTION')
  }
  expectUnchanged(pending, before, settleYear(pending, [a, a]), 'DUPLICATE_LIQUIDATION_BID')
  expectUnchanged(pending, before, settleYear(pending, [a, lot(rival, 1, 2200)]), 'INSUFFICIENT_FREE_CASH')
  const cfg = structuredClone(s.config)
  cfg.macro.recession.baseRatePct++
  for (const r of [submitLiquidationBid(pending, a, cfg), bankBorrow(pending, rival, 1, cfg),
    buyInsurance(pending, parkOwner, cfg), settleYear(pending, [a], cfg)]) {
    expectUnchanged(pending, before, r, 'CONFIG_MISMATCH')
  }
  assert.throws(() => getBankLiquidationLots(pending, cfg), /CONFIG_MISMATCH/)
})

test('W3-R3 · both recession openings recover at 35 and restore lending after reloading', () => {
  for (const initialHeat of [90, 100]) {
    const cfg = structuredClone(DEFAULT_CONFIG)
    cfg.years.initialHeat = initialHeat
    let s = setup(cfg)
    for (const expected of [15, 25]) {
      assert.equal(s.heat, expected)
      assert.equal(s.isRecession, true)
      expectUnchanged(s, serializeGameState(s), applyCommand(s, borrow('p0', 100)), 'RECESSION_BLOCKS_BORROWING')
      s = step(reload(step(s, settle)), advance)
    }
    assert.deepEqual([s.heat, s.macroState, s.isRecession], [35, 'recovery', false])
    const end = step(step(s, borrow('p0', 100)), settle)
    assert.equal(end.lastAnnualSettlement.players.p0.interestDue, 9)
    assert.deepEqual(replayFromBundle(bundle(end)).finalState, end)
  }
})
