import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DEFAULT_CONFIG, applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  createGame, createReplayBundle, deserializeGameState, deserializeReplayBundle, previewActions,
  replayFromBundle, serializeGameState, serializeReplayBundle, settleYear, configureScenarioTile
} from '../engine/index.ts'

const settle = { type: 'settle_year' }
const advance = { type: 'advance_next_year' }
const elect = { type: 'resolve_election' }
const vetoClose = { type: 'close_veto_window' }
const close = { type: 'close_liquidation_auctions' }
const ballot = (playerId, campaignSpend, candidateId = 'p0') =>
  ({ type: 'submit_election_bid', playerId, candidateId, campaignSpend })
const decree = (kind, amount) => ({ type: 'issue_mayor_decree', playerId: 'p0', decree: { kind, amount } })
const covert = (playerId, kind, data = {}) => ({ type: 'submit_covert_action', playerId, action: { kind, ...data } })
const file = (id, defendantId) => covert(id, 'antitrust', { defendantId })
const yes = (playerId, defendantId) => ({ type: 'vote_antitrust', playerId, defendantId, approve: true })
const lot = (playerId, tileIndex, bidAmount, lotId) => ({ type: 'submit_liquidation_bid', playerId,
  tileIndex, bidAmount, ...(lotId === undefined ? {} : { lotId }) })
const bid = (playerId, primaryTile, primaryBid) => ({ type: 'submit_sealed_bid', playerId, primaryTile, primaryBid })
const build = (playerId, tileIndex, buildingType) =>
  ({ type: 'submit_construction', playerId, tileIndex, action: 'build', buildingType })
const reload = s => deserializeGameState(serializeGameState(s))
const play = (s, ...cmds) => cmds.reduce(step, s)
const bundle = s => deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))
const pub = buildPublicState
const priv = buildPlayerPrivateState
const preview = (s, id, cmd) => previewActions(pub(s), priv(s, id), cmd)

function step(s, cmd) {
  const res = applyCommand(s, cmd)
  assert.ok(res.ok, JSON.stringify(res.error))
  assertStateInvariants(res.state)
  return res.state
}

function setup(count = 4) {
  const config = structuredClone(DEFAULT_CONFIG)
  Object.assign(config.modules, { politicsEnabled: true, rolesEnabled: true, objectivesEnabled: true })
  const players = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, name: 'Seat ' + i }))
  let s = createGame({ config, players, seed: 'review-wave04' })
  for (const playerId of s.draftOrder) s = step(s, { type: 'year0_draft_land_timeout', playerId })
  return s
}

function atYear(s, year) {
  while (s.year < year) s = play(s, settle, advance)
  return s
}

function council(amount = 400, count = 4) {
  const s = atYear(setup(count), 4)
  return play(s, ...s.playerOrder.map(id => ballot(id, amount)), elect)
}

function jointFactory() {
  let s = setup()
  for (const [action, cost] of [['build', 150], ['upgrade', 100]]) {
    const details = { tileIndex: 1, action, ...(action === 'build' ? { buildingType: 'I' } : {}) }
    const partner = { playerId: 'p1', maxContribution: cost }
    s = play(s, { type: 'approve_co_investment', orderingPlayerId: 'p0', ...details, ...partner },
      { type: 'submit_construction', playerId: 'p0', ...details, coInvestors: [partner] }, settle, advance)
  }
  return s
}

const force = d => [file('p2', d), yes('p2', d), yes('p3', d)]
function elected4(s) {
  return play(s, ...s.playerOrder.map(id => ballot(id, 0)), elect, vetoClose)
}

function twoLots() {
  return elected4(play(jointFactory(), ...force('p0'), ...force('p1'), settle, advance))
}

function rejected(s, cmd, code) {
  const before = serializeGameState(s)
  const result = applyCommand(s, cmd)
  assert.equal(result.ok, false, 'Expected rejection of ' + cmd.type)
  assert.equal(result.error.code, code)
  assert.strictEqual(result.state, s)
  assert.equal(serializeGameState(s), before)
  return result.error
}

function verifyReplay(s) {
  const played = replayFromBundle(bundle(s)).finalState
  assert.deepEqual(played, s)
  return played
}

const withoutLog = s => ({ ...s, commandLog: [] })

const motion = covert('p1', 'no_confidence')
const vote = playerId => ({ type: 'vote_no_confidence', playerId, approve: true })
const theft = decree('embezzlement', 400)

for (const [count, threshold] of [[4, 2], [5, 3], [6, 3]]) {
  test('AC15, AC17, W4-R5 · ' + count + ' seats, public motion and two audits close one term', () => {
    const s = council(400, count)
    const m = step(s, motion)
    const open = pub(m).openNoConfidenceMotion
    assert.deepEqual([open.threshold, open.yesCount], [threshold, 0])
    rejected(reload(m), theft, 'DECREE_WINDOW_CLOSED')
    const before = serializeGameState(s)
    const failed = settleYear(s, [motion, theft])
    assert.equal(failed.ok, false)
    assert.equal(failed.error.code, 'DECREE_WINDOW_CLOSED')
    assert.equal(serializeGameState(failed.state), before)
    assert.equal(serializeGameState(s), before)

    const actions = [theft, motion, ...s.playerOrder.slice(1, threshold + 1).map(vote),
      covert('p2', 'audit'), covert('p3', 'audit')]
    const end = play(s, ...actions, settle)
    const batch = settleYear(s, actions)
    assert.ok(batch.ok, JSON.stringify(batch.error))
    assert.deepEqual(withoutLog(batch.state), withoutLog(end))
    const deltas = kind => end.ledger.filter(e => e.kind === kind).map(e => e.cashDelta)
    assert.deepEqual(deltas('audit_mayor_removed'), [-800])
    assert.deepEqual(deltas('audit_reward_paid'), [200, 200])
    assert.deepEqual(deltas('term_closed'), [0])
    assert.deepEqual(deltas('budget_reconciled'), [0])
    assert.deepEqual([end.actualCityBudget, end.publishedCityBudget], [count * 400, count * 400])
    assert.equal(end.completedTerms.length, 1)
    assert.equal(end.completedTerms[0].operatingBudgetDelta, 0)
    const final = verifyReplay(step(atYear(step(reload(end), advance), 12), settle))
    assert.equal(final.phase, 'game_over')
    assert.equal(final.finalScoring.rankings.length, count)
    const special = final.completedTerms[1]
    assert.deepEqual([special.isSpecialTerm, special.startYear, special.closedYear], [true, 5, 6])
  })
}

test('AC16, W4-R6 · an unrelated protection order stays private through a blocked strike and renewal', () => {
  const s = play(setup(), build('p0', 1, 'R'), build('p1', 2, 'I'), settle, advance)
  const hidden = covert('p0', 'security', { tileIndex: 1 })
  const shield = covert('p1', 'security', { tileIndex: 2 })
  const hit = covert('p0', 'strike', { tileIndex: 2 })
  let a = play(s, shield, hit)
  let b = play(s, shield, hidden, hit)
  for (const cmd of [null, settle, advance]) {
    if (cmd) {
      a = step(reload(a), cmd)
      b = step(reload(b), cmd)
    }
    assert.notDeepEqual(priv(a, 'p0'), priv(b, 'p0'))
    assert.equal(serializeGameState(pub(a)), serializeGameState(pub(b)))
    const event = pub(b).publicLedger.find(e => e.kind === 'security_blocked_strike')
    if (cmd) {
      assert.equal(event.tileIndex, 2)
      assert.equal('blockedOrderIds' in event.detail, false)
      assert.equal(b.tiles[1].securityUntilYear, 3)
      assert.equal(a.tiles[1].securityUntilYear, null)
    }
    for (const id of ['p1', 'p2', 'p3']) {
      const offer = bid(id, 9, 500)
      assert.equal(serializeGameState(priv(a, id)), serializeGameState(priv(b, id)))
      assert.deepEqual(preview(a, id, offer), preview(b, id, offer))
    }
  }
  verifyReplay(a)
  verifyReplay(b)
})

function objects(root, seen = new Set()) {
  if (root !== null && typeof root === 'object' && !seen.has(root)) {
    seen.add(root)
    for (const value of Object.values(root)) objects(value, seen)
  }
  return seen
}

function checkProjection(value, sources) {
  for (const obj of objects(value)) {
    assert.equal(sources.has(obj), false, 'A projection reused a source object')
    assert.ok(Object.isFrozen(obj), 'A projection includes a writable object')
  }
}

test('W4-R12 · recursively verify projections at all 12 year ends, including after reload', () => {
  const file = new URL('../examples/wave04-fullgame-sample.json', import.meta.url)
  const { snapshots } = replayFromBundle(deserializeReplayBundle(readFileSync(file, 'utf8')))
  const checkpoints = snapshots.filter(z => ['phase3_year_complete', 'game_over'].includes(z.phase))
  assert.equal(checkpoints.length, 12)
  for (const end of checkpoints) {
    for (const s of [end, reload(end)]) {
      const before = serializeGameState(s)
      const sources = objects(s)
      checkProjection(pub(s), sources)
      for (const id of s.playerOrder) checkProjection(priv(s, id), sources)
      assert.equal(serializeGameState(s), before)
    }
  }
})

test('W4-R12 · successful and rejected previews are detached from their inputs', () => {
  const live = play(council(), theft, covert('p2', 'audit'))
  for (const s of [live, reload(live)]) {
    const sources = objects(s)
    const view = pub(s)
    const mine = priv(s, 'p0')
    assert.equal(mine.ownPendingMayorDecrees.length, 1)
    for (const projection of [view, mine, priv(s, 'p2')]) checkProjection(projection, sources)
    objects(view, sources)
    objects(mine, sources)
    for (const [candidate, ok] of [[bid('p0', 9, 500), true], [bid('p0', 9, -1), false]]) {
      objects(candidate, sources)
      const result = previewActions(view, mine, candidate)
      assert.equal(result.ok, ok)
      checkProjection(result, sources)
    }
    verifyReplay(step(s, settle))
  }
})

function atThreshold(q) {
  let s = configureScenarioTile(setup(), {
    tileIndex: 1, shares: { p0: q, p1: 16400 - q },
    building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] }
  })
  s = configureScenarioTile(s, {
    tileIndex: 9, shares: { p0: 6000, p1: 4000 },
    building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] }
  })
  return play(s, covert('p2', 'strike', { tileIndex: 1 }), settle, advance)
}

// The struck C3 produces $164 of $296. Each share contributes exactly one cent.
// Selling the profitable R1 leaves $103.59, $103.60 or $103.61 attributed to p0.
for (const [shares, expected] of [[10359, 9], [10360, 1], [10361, 1]]) {
  test('W4-R13 · residual revenue of ' + shares + ' cents around the strict 35% threshold', () => {
    const s = atThreshold(shares)
    const { tiles } = s.lastMarketReport
    assert.deepEqual([tiles[1].postFeeRevenue, tiles[1].profitP, tiles[9].preFeeRevenue, tiles[9].profitP],
      [164, -36, 132, 107])
    assert.equal(s.lastYearEndAntitrust.totalCityRevenue, 296)
    assert.equal(s.lastYearEndAntitrust.players.p0.qualifiesByDistrictControl, false)
    const { n, d } = s.lastYearEndAntitrust.players.p0.ownedRevenue
    assert.equal(100n * n, BigInt(shares + 7920) * d)
    const result = play(reload(s), ...force('p0'), settle)
    assert.deepEqual(result.antitrustForcedLots.map(l => [l.tileIndex, l.sharesLocked]),
      [[expected, expected === 1 ? shares : 6000]])
  })
}

test('AC17 · fully funded contributions are positive zero before serialization', () => {
  const s = twoLots()
  const contributions = s.ledger.filter(e => e.kind === 'construction_contribution' && e.playerId === 'p0')
  assert.deepEqual(contributions.map(e => e.cashDelta), [0, 0])
  assert.deepEqual(reload(s), s)
  verifyReplay(s)
})

test('W4-R1, W4-R14 · nine combinations of Bank, outside buyer and cross-purchase on one tile', () => {
  const s = twoLots()
  const [a, b] = pub(s).antitrustForcedLots
  assert.deepEqual([a.defendantId, b.defendantId, a.sharesLocked, b.sharesLocked], ['p0', 'p1', 10000, 5833])
  rejected(s, lot('p2', 1, 250), 'AMBIGUOUS_LIQUIDATION_LOT')
  for (const x of [null, 'p2', 'p1']) {
    for (const y of [null, 'p2', 'p0']) {
      const bids = [x && lot(x, 1, 180, a.id), y && lot(y, 1, 100, b.id)].filter(Boolean)
      const expected = {}
      if (x) expected[x] = 10000
      if (y) expected[y] = (expected[y] ?? 0) + 5833
      const pending = play(s, ...bids)
      const closed = step(reload(pending), close)
      const end = verifyReplay(step(closed, settle))
      const reversed = play(s, ...bids.slice().reverse(), close)
      for (const result of [closed, reversed, end]) {
        const tile = result.tiles[1]
        assert.equal(tile.totalShares, 15833)
        assert.deepEqual(tile.shares, expected)
        assert.equal(tile.bankShares, (x ? 0 : 10000) + (y ? 0 : 5833))
        assert.deepEqual([result.players.p0.antitrustMonitored, result.players.p1.antitrustMonitored],
          [y === 'p0', x === 'p1'])
        assert.equal(result.playerOrder.every(id => result.players[id].lockedCash === 0), true)
      }
      assert.deepEqual(withoutLog(step(pending, settle)), withoutLog(end))
      const batch = settleYear(s, bids)
      assert.ok(batch.ok, JSON.stringify(batch.error))
      assert.deepEqual(withoutLog(batch.state), withoutLog(end))
    }
  }
})

test('W4-R5, W4-R6 · swapping or duplicating an antitrust filing preserves the public case', () => {
  const s = play(jointFactory(), settle, advance, ballot('p0', 800), elect)
  const first = file('p2', 'p0')
  const other = file('p3', 'p0')
  const late = { type: 'issue_mayor_decree', playerId: 'p0',
    decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' } }
  const before = serializeGameState(s)
  const result = settleYear(s, [first, late])
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'DECREE_WINDOW_CLOSED')
  assert.equal(serializeGameState(result.state), before)
  assert.equal(serializeGameState(s), before)
  const forms = [[first], [other], [first, other], [other, first]]
  const pending = forms.map(orders => play(s, ...orders))
  const finish = state => play(state, yes('p2', 'p0'), yes('p3', 'p0'), settle)
  const baseline = finish(pending[0])
  for (const entry of pending) {
    assert.equal(serializeGameState(pub(entry)), serializeGameState(pub(pending[0])))
    const end = verifyReplay(finish(reload(entry)))
    const view = pub(end)
    assert.deepEqual(priv(end, 'p1'), priv(baseline, 'p1'))
    assert.equal(serializeGameState(view), serializeGameState(pub(baseline)))
    const posted = view.publicLedger.filter(e => e.kind === 'antitrust_forced_sale_ordered')
    assert.equal(posted.length, 1)
    assert.equal(posted[0].playerId, null)
    assert.equal('orderId' in posted[0].detail, false)
    assert.equal(posted[0].detail.defendantId, 'p0')
    assert.equal(view.publicLedger.some(e => e.kind === 'covert_order_refunded'), false)
    assert.equal(end.players.p2.cash + end.players.p3.cash, s.players.p2.cash + s.players.p3.cash - 300)
  }
})
