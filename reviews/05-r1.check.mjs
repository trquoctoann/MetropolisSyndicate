import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_BOT_STRATEGIES, aggregateBatchTelemetry, buildSeatRosterForGame, buildWave05BaselineConfig,
  cloneConfigWithPatch, runSimulatedGame, getBotPolicy
} from '../sim/index.ts'
import {
  applyCommand, buildPlayerPrivateState, buildPublicState, createGame, createRngState, DEFAULT_CONFIG,
  assertStateInvariants, createReplayBundle, deserializeReplayBundle, replayCommands, replayFromBundle,
  serializeReplayBundle, computePlayerNetWorth, compareRational
} from '../engine/index.ts'

const base = buildWave05BaselineConfig()
const legacy = cloneConfigWithPatch(base, { rules: { creditCheckMode: 'start_only' } })
const cache = new Map()
function game(cohort, number, count = 4, config = base) {
  const seed = 'wave05-v221-' + cohort + '-' + String(number).padStart(4, '0')
  const key = seed + ':' + count + ':' + JSON.stringify(config)
  if (!cache.has(key)) {
    const seats = buildSeatRosterForGame(number - 1, count, ALL_BOT_STRATEGIES)
    cache.set(key, runSimulatedGame({ seed, seats, config }))
  }
  return cache.get(key)
}
const entries = (s, kind) => s.ledger.filter(e => e.kind === kind)

function aggregate(cohort, count, games) {
  return aggregateBatchTelemetry({
    playerCount: count, gameCount: games.length, label: cohort, seedPrefix: 'wave05-v221-' + cohort
  }, base, ALL_BOT_STRATEGIES, games.map(g => g.telemetry))
}

function years(s) {
  const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))
  const replay = replayFromBundle(bundle)
  assert.deepEqual(replay.finalState, s)
  const ends = replay.snapshots.filter(state => ['phase3_year_complete', 'game_over'].includes(state.phase))
  assert.equal(ends.length, 12)
  return ends
}

function rank(s, id) {
  const wealth = pid => computePlayerNetWorth(s, pid, s.config).exact
  const ahead = pid => {
    const cmp = compareRational(wealth(pid), wealth(id))
    if (cmp !== 0) return cmp > 0
    for (const key of ['creditScore', 'cash', 'prestige']) {
      if (s.players[pid][key] !== s.players[id][key]) return s.players[pid][key] > s.players[id][key]
    }
    return false
  }
  return 1 + s.playerOrder.filter(ahead).length
}

if (process.argv.includes('--recount')) {
  recount()
} else {
  test('Wave 05 defaults and exposure by registration seat', () => {
    const expected = structuredClone(DEFAULT_CONFIG)
    Object.assign(expected.modules, { politicsEnabled: true, insuranceEnabled: true })
    assert.deepEqual(base, expected)
    for (const count of [4, 5, 6]) {
      for (const size of [24, 30]) {
        const rosters = Array.from({ length: size }, (_, i) => buildSeatRosterForGame(i, count, ALL_BOT_STRATEGIES))
        for (let seat = 0; seat < count; ++seat) {
          for (const strategy of ALL_BOT_STRATEGIES) {
            assert.equal(rosters.filter(row => row[seat].strategy === strategy).length, size / 6)
          }
        }
      }
    }
  })

  test('AC16 · different engine seeds, identical draft and viewer, one extra hidden rival bid', () => {
    const seen = new Map()
    const players = buildSeatRosterForGame(0, 4, ALL_BOT_STRATEGIES).map(({ playerId, name }) => ({ id: playerId, name }))
    function step(s, cmd) {
      const res = applyCommand(s, cmd)
      assert.ok(res.ok, JSON.stringify(res.error))
      return res.state
    }
    function draft(s) {
      for (const playerId of s.draftOrder) s = step(s, { type: 'year0_draft_land_timeout', playerId })
      return s
    }
    // There are at most 24 different orders at a four-player table.
    for (let i = 0; i <= 24; ++i) {
      const s = createGame({ config: base, seed: 'review-w5-draft-' + i, players })
      const key = s.draftOrder.join(',')
      if (!seen.has(key)) {
        seen.set(key, s)
        continue
      }
      const a = draft(seen.get(key))
      const b = step(draft(s), { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 9, primaryBid: 500 })
      assert.notEqual(a.seed, b.seed)
      assert.notEqual(a.players.p2.lockedCash, b.players.p2.lockedCash)
      const views = state => ({ publicState: buildPublicState(state), privateState: buildPlayerPrivateState(state, 'p1') })
      const left = views(a)
      const right = views(b)
      assert.deepEqual(left, right)
      for (const strategy of ALL_BOT_STRATEGIES) {
        const choose = data => getBotPolicy(strategy).chooseNegotiationActions({
          ...data, strategy, rng: createRngState('viewer-' + strategy)
        })
        assert.deepEqual(choose(left), choose(right))
      }
      return
    }
    assert.fail('No repeated four-player order')
  })

  for (const count of [4, 5, 6]) {
    test('AC17 · ' + count + ' seats, replay annual reports, ranks, debt and insolvency', () => {
      const { finalState: s, telemetry: t } = game('base-' + count + 'p', 1, count)
      assert.equal(t.totalCommandsRejected, 0)
      assert.equal(t.totalCommandsAccepted, s.commandLog.length)
      assert.deepEqual(t.draftOrder, s.draftOrder)
      assert.deepEqual(t.winnerIds, s.finalScoring.rankings.filter(r => r.rank === 1).map(r => r.playerId))
      assert.equal(t.debtSamples.length, 12 * count)
      let rescues = 0, amount = 0, forced = 0, tiles = 0, relief = 0
      for (const end of years(s)) {
        assertStateInvariants(end)
        for (const id of s.playerOrder) {
          const annual = end.lastAnnualSettlement.players[id]
          const d = t.debtSamples.find(d => d.playerId === id && d.year === end.year)
          for (const name of ['openingBankDebt', 'lockedBankDebt', 'interestDue', 'cashAfterInterest', 'creditAwarded']) {
            assert.equal(d[name], annual[name])
          }
          if (annual.rescueBorrowed > 0) ++rescues
          amount += annual.rescueBorrowed
          if (annual.liquidatedTiles.length > 0) ++forced
          tiles += annual.liquidatedTiles.length
          if (annual.enteredChapter11) ++relief
          if (end.year === 4 || end.year === 6) assert.equal(t['year' + end.year + 'NetWorthRanks'][id], rank(end, id))
        }
      }
      assert.deepEqual([t.totalRescueLoans, t.totalRescueAmount, t.totalForcedLiquidationEvents,
        t.totalForcedLiquidatedTiles, t.totalChapter11Entries], [rescues, amount, forced, tiles, relief])
    })
  }

  const peak = s => {
    const heats = entries(s, 'heat_updated')
    return Math.max(heats[0].detail.openingHeat, ...heats.map(e => e.detail.rawNextHeat))
  }

  test('W5-R1a · peak Heat includes the value triggering recession before the reset', () => {
    const { finalState: s, telemetry: t } = game('base-4p', 1)
    const triggers = entries(s, 'heat_updated').filter(e => e.detail.recessionTriggered)
    assert.equal(t.recessionsTriggered, triggers.length)
    assert.ok(triggers.some(e => e.detail.rawNextHeat >= 90 && e.detail.closingHeat === 15))
    assert.equal(t.peakHeat, peak(s))
  })

  test('W5-R1b · mean of individual peaks from the authoritative Heat ledger', () => {
    const games = [1, 2].map(i => game('base-4p', i))
    const report = aggregate('base-4p', 4, games)
    assert.equal(report.avgPeakHeat, games.reduce((total, g) => total + peak(g.finalState), 0) / games.length)
  })

  test('W5-R2a · successful audit filings reconcile with rewards even on a shared removal', () => {
    const { finalState: s, telemetry: t } = game('base-5p', 1, 5)
    const rewards = entries(s, 'audit_reward_paid')
    assert.ok(rewards.length > entries(s, 'audit_mayor_removed').length)
    assert.equal(rewards.length, Object.values(s.players).reduce((n, p) => n + p.successfulAudits, 0))
    assert.equal(t.cleanAudits, entries(s, 'audit_clean').length)
    assert.equal(t.totalAuditsFiled, t.cleanAudits + rewards.length)
    assert.equal(t.successfulAudits, rewards.length)
  })

  test('W5-R2b · each audit in a cohort is accounted for exactly once', () => {
    const games = [1, 2].map(i => game('base-5p', i, 5))
    const stats = aggregate('base-5p', 5, games).politicsAntitrust
    const successes = games.reduce((n, g) => n + entries(g.finalState, 'audit_reward_paid').length, 0)
    assert.equal(stats.totalAuditsFiled, stats.cleanAudits + successes)
    assert.equal(stats.successfulAudits, successes)
  })

  test('AC25 extension · hold each repayment sequence fixed and change only the interest eligibility rule', () => {
    const a = game('cmp-credit', 1, 4, base)
    const b = game('cmp-credit', 1, 4, legacy)
    assert.deepEqual(a.telemetry.seatStrategies, b.telemetry.seatStrategies)
    assert.deepEqual(a.telemetry.draftOrder, b.telemetry.draftOrder)
    for (const { finalState: s } of [a, b]) {
      const { players, seed, commands } = createReplayBundle(s)
      const until = s.commandLog.findIndex(e => e.year === 8 && e.command.type === 'settle_year')
      assert.ok(until > 0)
      const run = config => replayCommands({
        players, seed, commands: commands.slice(0, until + 1), config, verifyInvariantsAtEachStep: true
      }).finalState.lastAnnualSettlement.players.p1
      const left = run(base)
      const right = run(legacy)
      for (const k of ['openingBankDebt', 'lockedBankDebt', 'interestDue', 'cashAfterInterest']) {
        assert.equal(left[k], right[k])
      }
      assert.ok(left.openingBankDebt >= 400 && left.lockedBankDebt > 0 && left.lockedBankDebt < 400)
      assert.deepEqual([left.creditAwarded, right.creditAwarded], [0, 15])
    }
  })

  test('Recession frequency · the default credit cohort includes a three-trigger game', () => {
    const { finalState: s, telemetry: t } = game('cmp-credit', 3)
    const events = entries(s, 'heat_updated').filter(e => e.detail.recessionTriggered)
    assert.deepEqual(events.map(e => e.year), [3, 7, 9])
    assert.equal(t.recessionsTriggered, events.length)
    assert.equal(t.recessionYears, entries(s, 'heat_updated').filter(e => e.detail.wasRecession).length)
  })

  test('Comeback definition · independently identify the year 4 rank of the five-seat winner', () => {
    const { finalState: s, telemetry: t } = game('base-5p', 1, 5)
    const winner = s.finalScoring.rankings[0].playerId
    const year4Rank = rank(years(s)[3], winner)
    assert.equal(t.year4NetWorthRanks[winner], year4Rank)
    assert.equal(year4Rank, 3)
    const report = aggregate('base-5p', 5, [{ telemetry: t }])
    assert.equal(report.comebacks.year4LastPlaceWinRate, 0)
    assert.equal(report.comebacks.year4LeaderWinRate, 0)
  })
}

// Optional full baseline and paired credit and politics recount.
// The comeback array lists neither, variant only, baseline only and both.
function recount() {
  for (const count of [4, 5, 6]) {
    const peaks = []
    let filed = 0, clean = 0, successful = 0, removals = 0, triggered = 0, rescues = 0
    const y4 = Array(count).fill(0)
    const y6 = Array(count).fill(0)
    let top2 = 0, tied = 0
    for (let i = 1; i <= 30; ++i) {
      const { finalState: s, telemetry: t } = game('base-' + count + 'p', i, count)
      const heat = entries(s, 'heat_updated')
      assert.equal(heat.length, 12)
      assert.equal(s.phase, 'game_over')
      peaks.push(Math.max(heat[0].detail.openingHeat, ...heat.map(e => e.detail.rawNextHeat)))
      triggered += heat.filter(e => e.detail.recessionTriggered).length
      filed += entries(s, 'covert_order_submitted').filter(e => e.detail.kind === 'audit').length
      clean += entries(s, 'audit_clean').length
      successful += entries(s, 'audit_reward_paid').length
      removals += entries(s, 'audit_mayor_removed').length
      rescues += entries(s, 'rescue_borrowed').reduce((sum, e) => sum + e.cashDelta, 0)
      const winners = s.finalScoring.rankings.filter(r => r.rank === 1)
      for (const { playerId } of winners) {
        y4[t.year4NetWorthRanks[playerId] - 1] += 1 / winners.length
        y6[t.year6NetWorthRanks[playerId] - 1] += 1 / winners.length
      }
      if (new Set(Object.values(t.year4NetWorthRanks)).size !== count) ++tied
      if (s.finalScoring.rankings.some(r => r.rank <= 2 && t.year4NetWorthRanks[r.playerId] > Math.ceil(count / 2))) ++top2
      cache.clear()
    }
    console.log({ count, averagePeak: peaks.reduce((a, b) => a + b) / 30, triggered,
      filed, clean, successful, removals, rescues, y4, y6, top2, tied })
  }

  const off = cloneConfigWithPatch(base, { modules: { politicsEnabled: false } })
  for (const [cohort, alternate] of [['cmp-credit', legacy], ['cmp-politics', off]]) {
    const comeback = [0, 0, 0, 0]
    let retainedBase = 0, retainedAlternative = 0, commonRetentions = 0, identicalDebt = 0
    for (let i = 1; i <= 24; ++i) {
      const a = game(cohort, i)
      const b = game(cohort, i, 4, alternate)
      const wonFromBehind = t => t.winnerIds.some(id => t.year4NetWorthRanks[id] > 2)
      comeback[2 * Number(wonFromBehind(a.telemetry)) + Number(wonFromBehind(b.telemetry))]++
      const small = d => d.openingBankDebt >= 400 && d.lockedBankDebt > 0 && d.lockedBankDebt < 400
      for (const [j, d] of a.telemetry.debtSamples.entries()) {
        const other = b.telemetry.debtSamples[j]
        assert.equal(d.year, other.year)
        assert.equal(d.playerId, other.playerId)
        if (small(d)) ++retainedBase
        if (small(other)) ++retainedAlternative
        if (small(d) && small(other)) {
          ++commonRetentions
          if (d.openingBankDebt === other.openingBankDebt && d.lockedBankDebt === other.lockedBankDebt) ++identicalDebt
        }
      }
      cache.clear()
    }
    console.log({ cohort, comeback, retainedBase, retainedAlternative, commonRetentions, identicalDebt })
  }
}
