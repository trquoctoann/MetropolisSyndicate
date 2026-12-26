import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyCommand, assertStateInvariants, createGame, DEFAULT_CONFIG, configureScenarioTile,
  configureScenarioPlayer, resolveMarket, resolveLiquidationAuctions, settleYear, createReplayBundle,
  replayFromBundle, serializeReplayBundle, deserializeReplayBundle, serializeGameState,
  deserializeGameState, getFreeCash, computePlayerInsuranceLimit, computePlayerMaxDebt, getBankLiquidationLots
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

const close = { type: 'close_liquidation_auctions' }
const build = (playerId, tileIndex, buildingType) => ({ type: 'submit_construction', playerId, tileIndex,
  action: 'build', buildingType })

function c3Sale() {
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
  return s
}

function saleYear(count) {
  const cfg = structuredClone(DEFAULT_CONFIG)
  cfg.years.initialHeat = 89
  let s = setup(cfg, count)
  const [seller, parkOwner, rival, other] = s.draftOrder
  for (const id of s.draftOrder) s = step(s, borrow(id, 210))
  s = [build(parkOwner, 2, 'P'), build(other, 5, 'P'), bid(seller, 25, 2410), settle].reduce(step, s)
  assert.equal(s.isRecession, true)
  assert.deepEqual(s.lastAnnualSettlement.players[seller].liquidatedTiles, [1])
  return { s: step(s, advance), parkOwner, rival }
}

function reject(s, cmd, code) {
  const before = serializeGameState(s)
  expectUnchanged(s, before, applyCommand(s, cmd), code)
}

function replay(s) {
  const game = replayFromBundle(bundle(s)).finalState
  assert.deepEqual(game, s)
  return game
}

test('W3-R6 · buying a policy directly on the transferred C3 needs no temporary loan', () => {
  const open = c3Sale()
  const p = step(open, lot('p0', 25, 580))
  reject(p, insure('p0'), 'INSURANCE_LIMIT_EXCEEDED')
  const c = step(reload(p), close)
  assert.equal(c.phase, 'phase2_negotiation')
  assert.equal(c.phase2LockedBankDebt, null)
  assert.equal(c.players.p0.bankDebt, 0)
  assert.equal(computePlayerInsuranceLimit(c, 'p0', c.config), 1)
  const end = [insure('p0'), borrow('p1', 1500), settle].reduce(step, c)
  const r = end.lastAnnualSettlement.players.p0
  assert.deepEqual([r.lockedBankDebt, r.insurancePayoutReceived, r.wealthTaxPaid, r.endingCash], [0, 500, 5, 1937])
  assert.equal(end.ledger.some(e => e.kind === 'insurance_cancelled_refund'), false)
  assert.equal(end.players.p0.liquidationLotsBought, 1)
})

test('W3-R6 · the losing policy survives public close until the lock, before sealed matching', () => {
  const open = c3Sale()
  const actions = [borrow('p0', 1000), insure('p0'), repay('p0', 1000), borrow('p1', 1500),
    bid('p3', 13, 400), lot('p0', 25, 580), lot('p2', 25, 600)]
  const p = actions.reduce(step, open)
  const c = step(p, close)
  assert.equal(c.insurancePolicies[0].status, 'active')
  assert.equal(c.tiles[25].ownerCEO, 'p2')
  assert.equal(c.tiles[13].ownerCEO, null)
  assert.equal(c.players.p3.lockedCash, 400)
  assert.equal(c.players.p0.lockedCash, 0)
  const end = step(c, settle)
  const events = end.ledger.slice(p.ledger.length).filter(e =>
    ['liquidation_lot_won', 'liquidation_lot_bid_lost', 'insurance_cancelled_refund', 'auction_won'].includes(e.kind))
  assert.deepEqual(events.map(e => [e.kind, e.playerId, e.cashDelta]), [
    ['liquidation_lot_won', 'p2', -600], ['liquidation_lot_bid_lost', 'p0', 0],
    ['insurance_cancelled_refund', 'p0', 272], ['auction_won', 'p3', -400]
  ])
  assert.equal(end.lastAnnualSettlement.players.p0.insurancePayoutReceived, 0)
  const construct = { type: 'resolve_construction' }
  const market = { type: 'resolve_market' }
  const finish = { type: 'resolve_year_end' }
  const paths = [[settle], [auction, construct, market, finish],
    [{ type: 'resolve_year_through_construction' }, market, finish], [combinedMarket, finish]]
  for (const base of [p, c]) {
    for (const path of paths) {
      const via = path.reduce(step, reload(base))
      assert.deepEqual({ ...via, commandLog: [] }, { ...end, commandLog: [] })
    }
  }
})

for (const count of [4, 5, 6]) {
  test('W3-R6 · post-sale credit, construction and reused escrow replay for ' + count + ' players', () => {
    // Reach a real liquidation, let the unsold lot carry through recession and bid in recovery.
    const { s, rival: buyer, parkOwner: loser } = saleYear(count)
    const open = atYear(s, 4)
    assert.equal(open.heat, 35)
    assert.equal(getBankLiquidationLots(open)[0].auctionFloor, 165)
    const bids = [lot(buyer, 1, 200), lot(loser, 1, 180)]
    const p = replay(bids.reduce(step, open))
    const loan = borrow(buyer, 252)
    const sealed = bid(loser, 9, 2064)
    assert.equal(computePlayerMaxDebt(p, buyer, p.config), 231)
    assert.equal(getFreeCash(p.players[loser]), 1884)
    reject(p, loan, 'EXCEEDS_CREDIT_LIMIT')
    reject(p, sealed, 'INSUFFICIENT_FREE_CASH')
    const c = replay(step(reload(p), close))
    assert.equal(c.liquidationAuctionsClosed, true)
    assert.equal(computePlayerMaxDebt(c, buyer, c.config), 462)
    assert.equal(getFreeCash(c.players[loser]), 2064)
    reject(c, borrow(buyer, 253), 'EXCEEDS_CREDIT_LIMIT')
    const rest = [loan, sealed, build(buyer, 1, 'R')]
    const end = [...rest, settle].reduce(step, c)
    assert.equal(end.tiles[1].building.type, 'R')
    assert.equal(end.tiles[9].ownerCEO, loser)
    assert.equal(end.phase2LockedBankDebt[buyer], 462)
    assert.equal(end.lastAnnualSettlement.players[buyer].interestDue, 42)
    assert.equal(end.ledger.filter(e => e.kind === 'liquidation_lot_won').length, 1)
    const batch = settleYear(open, [...bids, close, ...rest])
    assert.ok(batch.ok, JSON.stringify(batch.error))
    assert.deepEqual(batch.ledgerEntries, end.ledger.slice(open.ledger.length))
    assert.deepEqual(batch.state, end)
    const next = replay(step(end, advance))
    assert.equal(next.liquidationAuctionsClosed, false)
    assert.equal(next.phase2LockedBankDebt, null)
  })
}

test('W3-R6 · the incoming CEO replaces a cancelled joint project before settlement', () => {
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
  const won = step(pending, close)
  assert.deepEqual(won.tiles[9].shares, { p0: 4200, p1: 5800 })
  assert.equal(won.players.p1.cash, s.players.p1.cash - 45)
  assert.equal(won.players.p0.apRemaining, 3)
  assert.ok(won.playerOrder.every(id => won.players[id].lockedCash === 0))
  reject(won, build('p0', 9, 'C'), 'NOT_ACTING_CEO')
  const replacement = step(won, build('p1', 9, 'I'))
  reject(replacement, build('p1', 9, 'C'), 'TILE_ACTION_ALREADY_USED')
  const end = step(replacement, settle)
  assert.deepEqual(end.constructionOrders.map(o => o.status), ['cancelled_ceo_change', 'executed'])
  assert.equal(end.tiles[9].building.type, 'I')
  assert.deepEqual(end.tiles[9].shares, { p0: 4200, p1: 8425 })
  assert.equal(end.ledger.filter(e => e.kind === 'ap_refunded').length, 1)
  assert.equal(end.players.p1.liquidationLotsBought, 1)
})

test('W3-R6 · invalid actions after a public transfer roll back the whole batch', () => {
  const { s, parkOwner, rival } = saleYear(4)
  const p = step(s, lot(parkOwner, 1, 170))
  const before = serializeGameState(p)
  const cfg = structuredClone(p.config)
  cfg.macro.boom.baseRatePct++
  expectUnchanged(p, before, resolveLiquidationAuctions(p, cfg), 'CONFIG_MISMATCH')
  for (const [action, code] of [
    [close, 'LIQUIDATION_AUCTIONS_ALREADY_CLOSED'],
    [lot(rival, 1, 180), 'LIQUIDATION_AUCTIONS_CLOSED'],
    [borrow(parkOwner, 1), 'RECESSION_BLOCKS_BORROWING']
  ]) {
    expectUnchanged(p, before, settleYear(p, [close, action]), code)
    reject(step(p, close), action, code)
  }
  const won = step(p, auction)
  reject(won, close, 'INVALID_PHASE')
  assert.equal(won.players[parkOwner].liquidationLotsBought, 1)
  assert.equal(won.players[parkOwner].cash, p.players[parkOwner].cash - 170)
})

test('W3-R6 · no-bid closure survives reload, reopens next year and ends after year 12', () => {
  const { s, parkOwner } = saleYear(4)
  const c = replay(step(s, close))
  assert.deepEqual(c.ledger, s.ledger)
  reject(c, lot(parkOwner, 1, 165), 'LIQUIDATION_AUCTIONS_CLOSED')
  const next = step(step(c, settle), advance)
  assert.equal(step(next, lot(parkOwner, 1, 165)).players[parkOwner].lockedCash, 165)
  const finalOpen = atYear(next, 12)
  assert.equal(getBankLiquidationLots(finalOpen)[0].tileIndex, 1)
  const last = replay(step(finalOpen, close))
  assert.deepEqual(getBankLiquidationLots(last), [])
  assert.equal(last.tiles[1].bankShares, 10000)
  reject(last, lot(parkOwner, 1, 165), 'LIQUIDATION_AUCTIONS_CLOSED')
  assert.equal(replay(step(last, settle)).phase, 'game_over')
})

test('Simulation limits · exact endpoints replay and adjacent invalid inputs preserve pending orders', () => {
  const s = setup()
  const actor = s.draftOrder[0]
  const p = [borrow(actor, 200), build(actor, 1, 'R')].reduce(step, s)
  const before = serializeGameState(p)
  for (const [rateAdjustmentPct, overrideNpcLabor, overrideNpcGoodsSupply, due] of [
    [-100, 0, 1000000, 0], [100, 1000000, 0, 222]
  ]) {
    const options = { yearEndOptions: { rateAdjustmentPct }, marketModifiers: { overrideNpcLabor, overrideNpcGoodsSupply } }
    const end = replay(step(p, { ...settle, options }))
    assert.equal(end.lastMarketReport.districts.Q1.laborSupply.n, BigInt(overrideNpcLabor) + 3n)
    assert.equal(end.lastAnnualSettlement.players[actor].interestDue, due)
  }
  for (const options of [
    ...[-101, 101].map(rateAdjustmentPct => ({ yearEndOptions: { rateAdjustmentPct } })),
    ...['overrideNpcLabor', 'overrideNpcGoodsSupply'].flatMap(key =>
      [-1, 1000001, Number.MAX_SAFE_INTEGER].map(x => ({ marketModifiers: { [key]: x } })))
  ]) {
    reject(p, { ...settle, options }, 'INVALID_COMMAND')
    expectUnchanged(p, before, settleYear(p, [close], undefined, options), 'INVALID_COMMAND')
  }
  const built = step(p, { type: 'resolve_year_through_construction' })
  const report = resolveMarket(built, undefined, { overrideNpcLabor: Number.MAX_SAFE_INTEGER })
  assert.deepEqual(report.districts.Q1.laborSupply, { n: 9007199254740994n, d: 1n })
})
