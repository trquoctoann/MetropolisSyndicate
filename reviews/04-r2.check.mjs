import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DEFAULT_CONFIG, applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  createGame, createReplayBundle, deserializeGameState, deserializeReplayBundle, previewActions,
  replayFromBundle, serializeGameState, serializeReplayBundle, settleYear, configureScenarioPlayer
} from '../engine/index.ts'

const settle = { type: 'settle_year' }
const advance = { type: 'advance_next_year' }
const elect = { type: 'resolve_election' }
const vetoClose = { type: 'close_veto_window' }
const close = { type: 'close_liquidation_auctions' }
const ballot = (playerId, campaignSpend, candidateId = 'p0') =>
  ({ type: 'submit_election_bid', playerId, candidateId, campaignSpend })
const decree = (kind, amount) => ({ type: 'issue_mayor_decree', playerId: 'p0', decree: { kind, amount } })
const subsidy = { type: 'issue_mayor_decree', playerId: 'p0',
  decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' } }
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
  if (code) assert.equal(result.error.code, code)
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

test('W4-R1a · explicit lot IDs disambiguate the original $250 bid and the unsold Bank fallback', () => {
  const s = twoLots()
  const [large, small] = pub(s).antitrustForcedLots
  assert.deepEqual([large.sharesLocked, small.sharesLocked], [10000, 5833])
  rejected(s, lot('p2', 1, 250), 'AMBIGUOUS_LIQUIDATION_LOT')
  rejected(s, lot('p2', 1, 250, 'missing'), 'UNKNOWN_LIQUIDATION_LOT')
  rejected(s, lot('p0', 1, 250, large.id), 'DEFENDANT_EXCLUDED_FROM_FORCED_SALE')
  for (const [chosen, bank] of [[large, small], [small, large]]) {
    const pending = verifyReplay(step(s, lot('p2', 1, 250, chosen.id)))
    const restored = reload(pending)
    const c = step(restored, close)
    assert.equal(c.tiles[1].shares.p2, chosen.sharesLocked)
    assert.equal(c.tiles[1].bankShares, bank.sharesLocked)
    assert.equal(c.players.p2.cash, s.players.p2.cash - 250)
    assert.equal(c.players.p2.lockedCash, 0)
    assert.equal(c.antitrustForcedLots.find(l => l.id === chosen.id).status, 'sold_to_player')
    assert.equal(c.antitrustForcedLots.find(l => l.id === bank.id).status, 'bought_by_bank')
    const automatic = step(restored, settle)
    assert.deepEqual(withoutLog(step(c, settle)), withoutLog(automatic))
    assert.deepEqual(automatic, reload(verifyReplay(step(pending, settle))))
  }
})

test('W4-R1a · separate floors and three deposits reconcile in either bid order and every close path', () => {
  const s = twoLots()
  const [a, b] = pub(s).antitrustForcedLots
  rejected(s, lot('p2', 1, 149, a.id), 'BID_BELOW_LIQUIDATION_FLOOR')
  rejected(s, lot('p2', 1, 86, b.id), 'BID_BELOW_LIQUIDATION_FLOOR')
  const bids = [lot('p2', 1, 160, a.id), lot('p2', 1, 99, b.id), lot('p3', 1, 120, b.id)]
  for (const commands of [bids, [...bids].reverse()]) {
    const p = play(s, ...commands)
    assert.deepEqual([p.players.p2.lockedCash, p.players.p3.lockedCash], [259, 120])
    const c = step(p, close)
    assert.deepEqual(c.tiles[1].shares, { p2: 10000, p3: 5833 })
    assert.deepEqual(c.playerOrder.map(id => c.players[id].cash - s.players[id].cash), [136, 102, -160, -120])
    assert.equal(c.actualCityBudget - s.actualCityBudget, 42)
    const releases = c.ledger.slice(p.ledger.length).filter(e => e.kind === 'escrow_released')
    assert.deepEqual(releases.map(e => e.detail.holdId).sort(), p.escrowHolds.map(h => h.id).sort())
    assert.equal(c.escrowHolds.length, 0)
    const end = verifyReplay(step(c, settle))
    const batch = settleYear(s, [...commands, close])
    assert.ok(batch.ok, JSON.stringify(batch.error))
    assert.deepEqual(batch.state, end)
    assert.deepEqual(withoutLog(step(p, settle)), withoutLog(end))
  }
})

test('W4-R2, R3 and R10 · late duplicate, changed vote and post-liquidation ownership survive reload', () => {
  const s = jointFactory()
  const late = play(s, file('p2', 'p0'), yes('p2', 'p0'), yes('p3', 'p0'), file('p3', 'p0'))
  const changed = verifyReplay(step(late, { ...yes('p3', 'p0'), approve: false }))
  assert.equal(pub(changed).openAntitrustCases[0].yesCount, 1)
  assert.equal(step(changed, settle).antitrustForcedLots.length, 0)
  assert.equal(preview(changed, 'p1', yes('p1', 'p0')).ok, true)
  assert.equal(play(changed, yes('p1', 'p0'), settle).antitrustForcedLots.length, 1)
  const distressed = configureScenarioPlayer(s, 'p1', { cash: 0, bankDebt: 332 })
  const end = play(distressed, covert('p2', 'strike', { tileIndex: 1 }), settle)
  const next = elected4(step(reload(end), advance))
  assert.equal(pub(next).lastMarketReport.antitrust.players.p1.qualifies, true)
  assert.equal(pub(next).lastYearEndAntitrust.players.p1.qualifies, false)
  assert.equal(pub(next).lastYearEndAntitrust.totalCityRevenue, 97)
  rejected(next, file('p2', 'p1'), 'DEFENDANT_NOT_ANTITRUST_ELIGIBLE')
})

test('W4-R4 · adjacent limits, prior theft and both submission orders at the exact public cap', () => {
  const s = council()
  const spend = decree('stimulus', 640)
  const take = decree('embezzlement', 240)
  rejected(step(s, spend), decree('embezzlement', 241), 'EXCEEDS_EMBEZZLEMENT_CAP')
  rejected(step(s, take), decree('stimulus', 644), 'EXCEEDS_STIMULUS_LIMIT')
  for (const actions of [[spend, take], [take, spend]]) {
    const c = verifyReplay(play(s, ...actions, vetoClose))
    assert.deepEqual([c.actualCityBudget, c.publishedCityBudget, c.termOperatingBudgetDelta], [720, 960, -880])
  }
  const next = play(s, take, settle, advance)
  rejected(next, decree('stimulus', 548), 'EXCEEDS_STIMULUS_LIMIT')
  assert.equal(play(next, decree('stimulus', 544), vetoClose).actualCityBudget, 816)
})

test('W4-R5, R7 and R8 · swapped ballots keep the same public result and a one-time log survives JSON', () => {
  const s = atYear(setup(), 4)
  const cast = (a, b) => play(s, ballot('p0', 400, a), ballot('p2', 400, b),
    ballot('p1', 400), ballot('p3', 400), elect)
  // Both p0 and p2 have equal weight for this seed.
  const a = cast('p0', 'p2')
  const b = cast('p2', 'p0')
  assert.deepEqual(pub(a), pub(b))
  assert.notDeepEqual(priv(a, 'p0').ownElectionBallots, priv(b, 'p0').ownElectionBallots)
  const media = configureScenarioPlayer(council(), 'p1', { role: 'media_mogul' })
  const inspect = { type: 'inspect_embezzlement_log', playerId: 'p1' }
  const seen = play(media, decree('embezzlement', 75), vetoClose, inspect)
  const next = play(reload(seen), settle, advance, decree('embezzlement', 100))
  assert.deepEqual(priv(next, 'p1').authorizedEmbezzlementLog.map(e => e.amount), [75])
  assert.deepEqual(priv(next, 'p0').authorizedEmbezzlementLog.map(e => e.amount), [75, 100])
  const special = play(next, covert('p3', 'audit'), settle, advance)
  assert.equal(special.electionPending, true)
  rejected(special, bid('p0', 9, 350), 'ELECTION_PENDING')
  assert.equal(priv(special, 'p1').authorizedEmbezzlementLog, null)
})

test('AC17 · replay each year-end prefix, resume from JSON and compare full ledgers including all phase labels', () => {
  const path = new URL('../examples/wave04-fullgame-sample.json', import.meta.url)
  const sample = deserializeReplayBundle(readFileSync(path, 'utf8'))
  const original = replayFromBundle(sample)
  assert.equal(original.snapshots.length, 65)
  const reloaded = replayFromBundle(bundle(original.finalState))
  assert.deepEqual(reloaded.snapshots, original.snapshots)
  const phases = ['resolve_auction', 'resolve_construction', 'resolve_covert', 'resolve_market', 'resolve_year_end']
  const expanded = sample.commands.flatMap(cmd => cmd.type === 'settle_year' ? phases.map(type => ({ type })) : [cmd])
  const staged = replayFromBundle({ ...sample, commands: expanded })
  const checkpoints = staged.snapshots.filter(z => ['phase3_year_complete', 'game_over'].includes(z.phase))
  assert.equal(checkpoints.length, 12)
  let s = original.snapshots[0]
  let opening, actions = [], checked = 0
  for (const [i, cmd] of sample.commands.entries()) {
    s = step(s, cmd)
    assert.deepEqual(s, original.snapshots[i + 1])
    if (cmd.type === 'advance_next_year' || (s.year === 1 && !opening)) {
      opening = s
      actions = []
    } else if (cmd.type === 'settle_year' || cmd.type === 'resolve_year_end') {
      s = reload(s)
      assertStateInvariants(s)
      assert.deepEqual(replayFromBundle(bundle(s)).finalState, s)
      const batch = settleYear(opening, actions)
      assert.ok(batch.ok, JSON.stringify(batch.error))
      for (const via of [checkpoints[checked], batch.state]) assert.deepEqual(withoutLog(via), withoutLog(s))
      checked++
    } else if (opening && !phases.includes(cmd.type)) actions.push(cmd)
  }
  assert.equal(checked, 12)
  assert.deepEqual([s.ledger.length, s.completedTerms.length, s.actualCityBudget, s.publishedCityBudget],
    [419, 4, 3476, 3476])
  assert.deepEqual(s.finalScoring.rankings.map(r => r.legacyScore), [4914, 4820, 4352, 3984])
})

test('W4-R5a · opening a no-confidence motion ends the decree window', () => {
  const s = council()
  const motion = covert('p1', 'no_confidence')
  const pending = step(s, motion)
  assert.equal(pub(pending).openNoConfidenceMotion.targetMayorId, 'p0')
  const before = serializeGameState(s)
  const batch = settleYear(s, [motion, decree('embezzlement', 400)])
  assert.equal(batch.ok, false, 'A visible Phase 2 motion cannot be followed by a Phase 1 theft')
  assert.equal(serializeGameState(batch.state), before)
  rejected(pending, subsidy)
})

test('W4-R5b · the public antitrust vote window closes the decree window even before the first vote', () => {
  const s = play(jointFactory(), settle, advance, ballot('p0', 800), elect)
  assert.equal(s.activeTerm.mayorId, 'p0')
  const pending = step(s, file('p2', 'p0'))
  assert.equal(pub(pending).openAntitrustCases[0].yesCount, 0)
  assert.equal(preview(pending, 'p3', yes('p3', 'p0')).ok, true)
  rejected(pending, subsidy)
})

test('W4-R6c · an unauthorized command does not reveal whether the mayor entered a private bid', () => {
  const a = council()
  const b = step(a, bid('p0', 9, 500))
  const cmd = { ...subsidy, playerId: 'p3' }
  assert.deepEqual(pub(a), pub(b))
  assert.deepEqual(priv(a, 'p3'), priv(b, 'p3'))
  assert.deepEqual(preview(a, 'p3', cmd), preview(b, 'p3', cmd))
  assert.deepEqual(rejected(a, cmd), rejected(b, cmd))
})

function twoBusinesses() {
  return play(setup(), build('p0', 1, 'R'), build('p1', 2, 'I'), settle, advance)
}

test('W4-R6d · a public strike result must not disclose a separate private security purchase', () => {
  const s = twoBusinesses()
  const hit = covert('p0', 'strike', { tileIndex: 2 })
  const security = covert('p0', 'security', { tileIndex: 1 })
  const a = play(s, hit, settle)
  const b = play(s, security, hit, settle)
  assert.deepEqual([a.tiles[1].securityUntilYear, b.tiles[1].securityUntilYear], [null, 3])
  assert.deepEqual(priv(a, 'p3'), priv(b, 'p3'))
  const result = z => pub(z).publicLedger.find(e => e.kind === 'strike_executed')
  assert.deepEqual(result(a), result(b))
  assert.deepEqual(pub(a), pub(b))
})

// Either immutable snapshots or detached writable copies protect the authoritative game.
function tryEdit(value, key, change) {
  Reflect.set(value, key, change)
}

test('W4-R12a · editing a projected public decree cannot redirect settlement', () => {
  const s = step(council(), subsidy)
  tryEdit(pub(s).publicDecrees[0].decree, 'target', 'Q4')
  const end = step(s, settle)
  const replayed = replayFromBundle(bundle(end)).finalState
  assert.equal(replayed.activePolicyEffects.subsidyTarget.target, 'Q1')
  assert.deepEqual(end.activePolicyEffects, replayed.activePolicyEffects)
})

test('W4-R12b · editing a projected private strike cannot change its recorded target', () => {
  const s = step(twoBusinesses(), covert('p2', 'strike', { tileIndex: 1 }))
  tryEdit(priv(s, 'p2').ownCovertOrders[0].action, 'tileIndex', 2)
  const end = step(s, settle)
  const replayed = replayFromBundle(bundle(end)).finalState
  assert.deepEqual(replayed.struckTilesThisYear, [1])
  assert.deepEqual(end.struckTilesThisYear, replayed.struckTilesThisYear)
})

test('W4-R12c · editing a published assessment cannot veto a valid filing', () => {
  const s = twoBusinesses()
  const cmd = file('p2', 'p0')
  assert.equal(applyCommand(s, cmd).ok, true)
  tryEdit(pub(s).lastYearEndAntitrust.players.p0, 'qualifies', false)
  const result = applyCommand(s, cmd)
  assert.ok(result.ok, JSON.stringify(result.error))
})

function lossMakingStore() {
  const upgrade = { type: 'submit_construction', action: 'upgrade', tileIndex: 1, playerId: 'p0' }
  const end = play(setup(), build('p0', 1, 'C'), settle, advance,
    upgrade, settle, advance, upgrade, covert('p2', 'strike', { tileIndex: 1 }), settle)
  return elected4(step(end, advance))
}

test('W4-R13 · the largest revenue contributor is the fallback when no profitable sale suffices', () => {
  const s = lossMakingStore()
  const tr = s.lastMarketReport.tiles[1]
  assert.deepEqual([tr.postFeeRevenue, tr.profitP, s.lastYearEndAntitrust.totalCityRevenue], [164, -36, 164])
  assert.equal(s.lastYearEndAntitrust.players.p0.qualifiesByRevenue, true)
  const p = play(s, ...force('p0'))
  assert.equal(pub(p).openAntitrustCases[0].yesCount, 2)
  const end = verifyReplay(step(p, settle))
  assert.deepEqual(end.antitrustForcedLots.map(l => [l.defendantId, l.tileIndex, l.auctionYear]), [['p0', 1, 5]])
})

test('W4-R14 · monitoring reflects final holdings after every concurrent sale clears', () => {
  const s = twoLots()
  const [a, b] = pub(s).antitrustForcedLots
  const first = lot('p2', 1, 180, a.id)
  const second = lot('p0', 1, 100, b.id)
  const pending = play(s, first, second)
  const c = step(pending, close)
  const end = verifyReplay(step(c, settle))
  assert.deepEqual(c.tiles[1].shares, { p2: 10000, p0: 5833 })
  assert.equal(end.lastYearEndAntitrust.players.p0.qualifiesByRevenue, true)
  assert.deepEqual([c.players.p0.antitrustMonitored, end.players.p0.antitrustMonitored], [true, true])
  assert.equal(step(pending, settle).players.p0.antitrustMonitored, true)
  assert.equal(play(s, second, first, close).players.p0.antitrustMonitored, true)
})
