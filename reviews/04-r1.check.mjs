import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DEFAULT_CONFIG, applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  createGame, createReplayBundle, deserializeGameState, deserializeReplayBundle, previewActions,
  replayFromBundle, serializeGameState, serializeReplayBundle, settleYear,
  configureScenarioPlayer, getBankLiquidationLots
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
const lot = (playerId, tileIndex, bidAmount) => ({ type: 'submit_liquidation_bid', playerId, tileIndex, bidAmount })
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

test('AC14 · a full term with campaign receipts alone gives no operating gain', () => {
  const s = council(125)
  const end = step(atYear(s, 6), settle)
  assert.deepEqual([end.actualCityBudget, end.publishedCityBudget], [500, 500])
  const [term] = end.completedTerms
  assert.deepEqual([term.startYear, term.closedYear, term.operatingBudgetDelta, term.qualifiedForSupremeLeader],
    [4, 6, 0, false])
  assert.equal(end.players.p0.supremeLeaderQualified, false)
  assert.deepEqual(replayFromBundle(bundle(end)).finalState, end)
})

test('AC15 · two auditors share one penalty and trigger a single special election', () => {
  const s = council()
  const theft = step(s, decree('embezzlement', 400))
  assert.deepEqual([theft.actualCityBudget, theft.publishedCityBudget, theft.termOperatingBudgetDelta], [1200, 1600, -400])
  assert.equal(priv(theft, 'p0').actualCityBudget, 1200)
  assert.equal(priv(theft, 'p1').actualCityBudget, null)
  const end = play(theft, covert('p2', 'audit'), covert('p1', 'audit'), settle)
  const events = kind => end.ledger.filter(e => e.kind === kind)
  assert.deepEqual(events('audit_mayor_removed').map(e => e.cashDelta), [-800])
  assert.deepEqual(events('audit_reward_paid').map(e => e.cashDelta), [200, 200])
  assert.deepEqual(events('audit_city_penalty_paid').map(e => e.detail.amount), [400])
  assert.equal(events('budget_reconciled').length, 1)
  assert.equal(events('term_closed').length, 1)
  assert.deepEqual([end.actualCityBudget, end.publishedCityBudget, end.completedTerms[0].operatingBudgetDelta],
    [1600, 1600, 0])
  assert.equal(end.players.p0.creditScore, 550)
  const next = step(end, advance)
  assert.equal(next.electionPending, true)
  assert.equal(step(next, elect).activeTerm.isSpecialTerm, true)
  assert.deepEqual(replayFromBundle(bundle(end)).finalState, end)
})

for (const [count, threshold] of [[4, 2], [5, 3], [6, 3]]) {
  test('A veto needs ' + threshold + ' approvals at a table of ' + count, () => {
    const s = step(council(100, count), subsidy)
    const votes = s.playerOrder.slice(1, threshold + 1).map(playerId =>
      ({ type: 'vote_veto', playerId, decreeId: s.mayorDecrees[0].id, approve: true }))
    assert.equal(applyCommand(s, { ...votes[0], playerId: 'p0' }).ok, false)
    assert.equal(play(s, ...votes.slice(1), vetoClose).actualCityBudget, count * 100 - 200)
    assert.equal(play(s, ...votes, vetoClose).actualCityBudget, count * 100)
  })
}

test('AC16 · identical views give the same forecast with a different rival bid and a queued build', () => {
  const s = step(setup(), build('p0', 1, 'R'))
  const a = step(s, bid('p1', 9, 400))
  const b = step(s, bid('p1', 10, 800))
  assert.deepEqual(pub(a), pub(b))
  assert.deepEqual(priv(a, 'p0'), priv(b, 'p0'))
  const action = bid('p0', 9, 350)
  const forecast = preview(a, 'p0', action)
  assert.ok(forecast.ok)
  assert.deepEqual(forecast, preview(b, 'p0', action))
  assert.equal(forecast.oneTimeCost, 350)
  assert.equal(play(a, action, settle).tiles[9].ownerCEO, 'p1')
  assert.equal(play(b, action, settle).tiles[9].ownerCEO, 'p0')
})

test('AC17 · replay each year-end prefix, resume from JSON and compare the three settlement paths', () => {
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
  // Distinct command streams can label market entries with different predecessor phases.
  // Same-command replay below always compares the complete state including every phase label.
  const economicState = z => ({ ...z, commandLog: [], ledger: z.ledger.map(({ phase, ...rest }) => rest) })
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
      for (const via of [checkpoints[checked], batch.state]) assert.deepEqual(economicState(via), economicState(s))
      checked++
    } else if (opening && !phases.includes(cmd.type)) actions.push(cmd)
  }
  assert.equal(checked, 12)
  assert.deepEqual([s.ledger.length, s.completedTerms.length, s.actualCityBudget, s.publishedCityBudget],
    [419, 4, 3476, 3476])
  assert.deepEqual(s.finalScoring.rankings.map(r => r.legacyScore), [4914, 4820, 4352, 3984])
})

test('W4-R1a · two defendants can sell separate stakes in the same factory without reusing an escrow hold', () => {
  const start = jointFactory()
  assert.deepEqual(start.tiles[1].shares, { p0: 10000, p1: 5833 })
  const s = elected4(play(start, ...force('p0'), ...force('p1'), settle, advance))
  assert.deepEqual(s.antitrustForcedLots.map(l => l.tileIndex), [1, 1])
  const pending = step(s, lot('p2', 1, 250))
  assert.deepEqual(replayFromBundle(bundle(pending)).finalState, pending)
  const closed = step(pending, close)
  assert.equal(closed.players.p2.lockedCash, 0)
  assert.equal(closed.players.p2.cash, s.players.p2.cash - 250)
  assert.equal(closed.antitrustForcedLots.filter(l => l.status === 'sold_to_player').length, 1)
  assert.equal(closed.antitrustForcedLots.filter(l => l.status === 'bought_by_bank').length, 1)
  assert.deepEqual(closed.tiles[1].shares, step(pending, settle).tiles[1].shares)
})

test('W4-R1b · a Bank bid cannot buy back the bidder’s concurrent forced sale on the same tile', () => {
  const year4 = elected4(play(jointFactory(), ...force('p1'), settle, advance))
  const year5 = play(year4, close, ...force('p0'), settle, advance)
  const [bank] = getBankLiquidationLots(year5)
  assert.deepEqual([bank.tileIndex, bank.bankShares, bank.auctionFloor], [1, 5833, 87])
  const due = year5.antitrustForcedLots.find(l => l.auctionYear === 5)
  assert.equal(due.defendantId, 'p0')
  assert.equal(due.sharesLocked, 10000)
  const closed = play(year5, lot('p0', 1, 90), close)
  const result = closed.ledger.find(e => e.kind === 'antitrust_lot_settled' && e.year === 5)
  assert.notEqual(result.detail.soldTo, 'p0')
  assert.equal(closed.tiles[1].shares.p0, 5833)
  assert.equal(closed.tiles[1].bankShares, 10000)
})

test('W4-R2 · a later duplicate filing must retain the votes already cast against the defendant', () => {
  const s = jointFactory()
  const [preferred, other] = s.tieOrder.filter(id => id !== 'p0')
  const votes = [yes(preferred, 'p0'), yes(other, 'p0')]
  const first = file(other, 'p0')
  const duplicate = file(preferred, 'p0')
  const control = play(s, first, duplicate, ...votes, settle)
  const late = play(s, first, ...votes, duplicate, settle)
  assert.equal(control.antitrustForcedLots.length, 1)
  assert.equal(late.antitrustForcedLots.length, 1, 'Two affirmative votes still pass after a duplicate filing')
  assert.deepEqual(late.players, control.players)
  assert.deepEqual(late.antitrustForcedLots, control.antitrustForcedLots)
})

test('W4-R3 · the filing snapshot counts the Bank stake after Step 10b', () => {
  const start = configureScenarioPlayer(jointFactory(), 'p1', { cash: 0, bankDebt: 332 })
  const end = play(start, covert('p2', 'strike', { tileIndex: 1 }), settle)
  assert.deepEqual(end.lastAnnualSettlement.players.p1.liquidatedTiles, [1])
  assert.equal(end.tiles[1].bankShares, 5833)
  assert.equal(end.lastMarketReport.antitrust.totalCityRevenue, 97)
  const s = elected4(step(end, advance))
  assert.equal(applyCommand(s, file('p3', 'p0')).ok, true)
  const filing = applyCommand(s, file('p3', 'p1'))
  assert.equal(filing.ok, false, 'The defendant owns no revenue at the preceding year end')
  assert.equal(filing.error.code, 'DEFENDANT_NOT_ANTITRUST_ELIGIBLE')
  assert.strictEqual(filing.state, s)
})

test('W4-R4 · public spending takes priority for both decree submission orders', () => {
  const s = council()
  const stimulus = decree('stimulus', 640)
  const theft = decree('embezzlement', 240)
  const a = play(s, stimulus, theft, vetoClose)
  assert.deepEqual([a.actualCityBudget, a.publishedCityBudget, a.termOperatingBudgetDelta], [720, 960, -880])
  const b = play(s, theft, stimulus, vetoClose)
  assert.deepEqual([b.actualCityBudget, b.publishedCityBudget, b.termOperatingBudgetDelta], [720, 960, -880])
  assert.deepEqual(a.players, b.players)
})

test('W4-R5 · a Phase 2 loan cannot finance a ballot in the preceding election', () => {
  const s = atYear(setup(), 4)
  assert.equal(s.players.p0.cash, 2200)
  const campaign = ballot('p0', 2400)
  assert.equal(applyCommand(s, campaign).ok, false)
  const result = settleYear(s, [{ type: 'bank_borrow', playerId: 'p0', amount: 200 }, campaign, elect])
  assert.equal(result.ok, false, 'The election must close before negotiation financing')
  assert.strictEqual(result.state, s)
})

test('W4-R6a · one identical personal bid should look the same with or without a preceding hidden rival bid', () => {
  const s = setup()
  const own = bid('p0', 9, 410)
  const a = step(s, own)
  const b = play(s, bid('p2', 10, 400), own)
  assert.deepEqual(pub(a), pub(b))
  assert.deepEqual(preview(a, 'p0', build('p0', 1, 'I')), preview(b, 'p0', build('p0', 1, 'I')))
  assert.deepEqual(priv(a, 'p0'), priv(b, 'p0'))
})

test('W4-R6b · a secret minor decree must not renumber a visible subsidy', () => {
  const s = council()
  const clean = step(s, subsidy)
  const other = play(s, decree('embezzlement', 100), subsidy)
  assert.equal(clean.publishedCityBudget, other.publishedCityBudget)
  assert.deepEqual(priv(clean, 'p2'), priv(other, 'p2'))
  assert.deepEqual(pub(clean).publicDecrees, pub(other).publicDecrees)
  assert.deepEqual(pub(clean).publicLedger, pub(other).publicLedger)
})

test('W4-R7 · publishing election results preserves the secrecy of individual paid ballots', () => {
  const s = atYear(setup(), 4)
  const pending = play(s, ballot('p2', 400, 'p1'), ballot('p0', 100, 'p3'))
  assert.deepEqual(pub(pending), pub(s))
  const end = step(pending, elect)
  assert.equal(end.publishedCityBudget, 500)
  assert.equal(pub(end).publicLedger.some(e => e.kind === 'election_resolved'), true)
  const links = pub(end).publicLedger.filter(e => e.kind === 'campaign_funds_paid' &&
    e.playerId != null && e.detail.candidateId != null)
  assert.deepEqual(links.map(e => [e.playerId, e.detail.candidateId]), [])
})

test('W4-R8 · one Media Mogul inspection does not grant access to future embezzlement', () => {
  const s = configureScenarioPlayer(council(), 'p1', { role: 'media_mogul' })
  const inspect = { type: 'inspect_embezzlement_log', playerId: 'p1' }
  const seen = step(s, inspect)
  assert.deepEqual(priv(seen, 'p1').authorizedEmbezzlementLog, [])
  const next = play(seen, settle, advance, decree('embezzlement', 100))
  assert.equal(applyCommand(next, inspect).ok, false)
  assert.equal(priv(next, 'p0').authorizedEmbezzlementLog[0].amount, 100)
  assert.deepEqual(priv(next, 'p1').authorizedEmbezzlementLog ?? [], [])
})

test('W4-R9 · removing the acting CEO releases the security hold and AP during negotiation', () => {
  const s = elected4(play(jointFactory(), ...force('p0'), settle, advance))
  const pending = play(s, covert('p0', 'security', { tileIndex: 1 }), lot('p2', 1, 220))
  assert.deepEqual([pending.players.p0.apRemaining, pending.players.p0.lockedCash], [2, 150])
  const c = step(pending, close)
  assert.equal(c.tiles[1].actingCEO, 'p2')
  assert.equal(c.phase, 'phase2_negotiation')
  assert.deepEqual([c.players.p0.apRemaining, c.players.p0.lockedCash], [3, 0])
  const end = play(c, bid('p0', 9, 400), bid('p0', 10, 400), bid('p0', 11, 400), settle)
  assert.equal(end.players.p0.apRemaining, 0)
  assert.equal(end.tiles[1].securityUntilYear, null)
})

test('W4-R10a · an eligible voter can see and preview an open no-confidence motion', () => {
  const s = step(council(), vetoClose)
  const pending = step(s, covert('p2', 'no_confidence'))
  const vote = { type: 'vote_no_confidence', playerId: 'p3', approve: true }
  assert.equal(applyCommand(pending, vote).ok, true)
  assert.equal(preview(s, 'p3', vote).ok, false)
  const forecast = preview(pending, 'p3', vote)
  assert.ok(forecast.ok, JSON.stringify(forecast.error))
  assert.notDeepEqual([pub(s), priv(s, 'p3')], [pub(pending), priv(pending, 'p3')])
})

test('W4-R10b · a non-filer can preview voting in a public antitrust case', () => {
  const s = jointFactory()
  const pending = step(s, file('p2', 'p0'))
  const vote = yes('p3', 'p0')
  assert.equal(applyCommand(pending, vote).ok, true)
  assert.equal(preview(s, 'p3', vote).ok, false)
  const forecast = preview(pending, 'p3', vote)
  assert.ok(forecast.ok, JSON.stringify(forecast.error))
})

test('W4-R11 · a conditional preview can use the project-specific approved contribution', () => {
  const approval = { type: 'approve_co_investment', playerId: 'p1', orderingPlayerId: 'p0',
    tileIndex: 1, action: 'build', buildingType: 'I', maxContribution: 100 }
  const s = step(setup(), approval)
  const action = { ...build('p0', 1, 'I'), coInvestors: [{ playerId: 'p1', maxContribution: 100 }] }
  assert.equal(priv(s, 'p0').ownCoInvestorApprovals[0].maxContribution, 100)
  const actual = play(s, action, settle)
  assert.deepEqual(actual.ledger.filter(e => e.kind === 'construction_contribution')
    .map(e => [e.playerId, e.cashDelta]), [['p0', -50], ['p1', -100]])
  const forecast = preview(s, 'p0', action)
  assert.ok(forecast.ok, JSON.stringify(forecast.error))
  assert.equal(forecast.oneTimeCost, 50)
})
