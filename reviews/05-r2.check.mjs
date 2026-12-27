import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_BOT_STRATEGIES, aggregateBatchTelemetry, buildSeatRosterForGame, buildWave05BaselineConfig,
  cloneConfigWithPatch, runSimulatedGame, runSingleVariableComparison, findConfigDiffPaths
} from '../sim/index.ts'
import {
  assertStateInvariants, createReplayBundle, replayCommands, replayFromBundle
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

const politicsOff = cloneConfigWithPatch(base, { modules: { politicsEnabled: false } })
function aggregate(runs) {
  const first = runs[0].telemetry
  return aggregateBatchTelemetry({
    seedPrefix: first.seed.slice(0, -5), gameCount: runs.length, label: 'Independent sample',
    playerCount: first.playerCount
  }, runs[0].finalState.config, ALL_BOT_STRATEGIES, runs.map(g => g.telemetry))
}

function compare(seedPrefix, playerCount, extras = {}) {
  return runSingleVariableComparison({
    variableName: 'rules.creditCheckMode', baselineLabel: 'default', variantLabel: 'legacy',
    baselineConfig: base, variantConfig: legacy, seedPrefix, playerCount, gameCount: 1,
    replaySpotCheckCount: 1, ...extras
  })
}

test('W5-R1 · pre-reset, post-reset and duration statistics reconcile for a mixed cohort', () => {
  const games = [1, 2, 3].map(i => game('base-4p', i))
  const events = games.map(g => entries(g.finalState, 'heat_updated').map(e => e.detail))
  const peaks = []
  const closing = []
  const dist = {}
  let years = 0
  for (const [i, rows] of events.entries()) {
    assert.equal(rows.length, 12)
    peaks.push(Math.max(rows[0].openingHeat, ...rows.map(h => h.rawNextHeat)))
    closing.push(Math.max(rows[0].openingHeat, ...rows.map(h => h.closingHeat)))
    const triggers = rows.filter(h => h.rawNextHeat >= 90 && !h.wasRecession).length
    dist[triggers] = (dist[triggers] ?? 0) + 1
    years += rows.filter(h => h.wasRecession).length
    const t = games[i].telemetry
    assert.deepEqual([t.peakHeat, t.peakClosingHeat, t.recessionsTriggered], [peaks[i], closing[i], triggers])
  }
  const result = aggregate(games)
  assert.deepEqual(result.recessionTriggerDistribution, dist)
  assert.deepEqual([result.minRecessionsPerGame, result.maxRecessionsPerGame], [1, 2])
  assert.equal(result.avgPeakHeat, peaks.reduce((x, y) => x + y) / games.length)
  assert.equal(result.avgPeakClosingHeat, Number((closing.reduce((x, y) => x + y) / games.length).toFixed(2)))
  assert.equal(result.avgRecessionYearsPerGame, Number((years / games.length).toFixed(3)))
})

test('W5-R2 · count each successful auditor once and fine one mayor per term', () => {
  const games = [game('base-4p', 8), game('base-4p', 2)]
  let rewards = 0, removed = 0, clean = 0
  for (const { finalState: s, telemetry: t } of games) {
    const paid = entries(s, 'audit_reward_paid')
    const fines = entries(s, 'audit_mayor_removed')
    const cleanOrders = entries(s, 'audit_clean')
    assert.equal(new Set(fines.map(e => e.detail.termId)).size, fines.length)
    for (const fine of fines) {
      const group = paid.filter(e => e.detail.termId === fine.detail.termId)
      assert.equal(group.reduce((sum, e) => sum + e.cashDelta, 0), -fine.cashDelta / 2)
    }
    for (const id of s.playerOrder) {
      assert.equal(paid.filter(e => e.playerId === id).length, s.players[id].successfulAudits)
    }
    assert.equal(t.auditMayorRemovals, fines.length)
    assert.equal(t.successfulAudits, paid.length)
    rewards += paid.length
    removed += fines.length
    clean += cleanOrders.length
  }
  assert.deepEqual([rewards, removed], [2, 1])
  const b = aggregate(games).politicsAntitrust
  assert.deepEqual([b.totalAuditsFiled, b.successfulAudits, b.auditMayorRemovals], [rewards + clean, rewards, removed])
})

test('W5-R3 · reject a hidden second setting, a no-op and a wrong label', () => {
  const changed = structuredClone(legacy)
  changed.players.initialCash += 10
  const path = findConfigDiffPaths(base, changed)
  assert.deepEqual(path, ['players.initialCash', 'rules.creditCheckMode'])
  for (const variantConfig of [changed, structuredClone(base), politicsOff]) {
    assert.throws(() => compare('invalid', 4, { variantConfig }), RangeError)
  }
})

test('W5-R3 · reverse the credit comparison and retain rule labels in the fixed runs', () => {
  const rev = compare('wave05-v221-cmp-credit', 4, {
    baselineLabel: 'legacy', baselineConfig: legacy, variantLabel: 'default', variantConfig: base
  })
  const d = rev.creditRetained1To399Diagnostics
  assert.deepEqual([d.baselineCases, d.baselineAwarded, d.variantCases, d.variantAwarded], [3, 3, 2, 0])
  assert.deepEqual([d.commonPlayerYearSlots, d.identicalBalanceSlots], [2, 1])
  const fx = d.fixedReplaySpotCheck
  assert.deepEqual([fx.year, fx.playerId], [8, 'p1'])
  const row = side => [side.openingBankDebt, side.lockedBankDebt, side.interestDue,
    side.creditUnderBothEnds, side.creditUnderStartOnly]
  assert.deepEqual(row(fx.baselineSequence), [650, 1, 1, 0, 15])
  assert.deepEqual(row(fx.variantSequence), [650, 399, 60, 0, 15])
})

test('W5-R3 · a valid pair with no shared retention still returns both reports', () => {
  const cmp = compare('review-w5-cash', 4, { strategyPool: ['conservative'] })
  const d = cmp.creditRetained1To399Diagnostics
  assert.deepEqual([d.baselineCases, d.variantCases, d.commonPlayerYearSlots], [0, 0, 0])
  assert.equal(cmp.pairedWinnerChanges, 0)
  assert.equal(cmp.baseline.replaySpotChecksPassed + cmp.variant.replaySpotChecksPassed, 2)
})

test('W5-R4 · rank three is distinct from ranks four and five at five seats', () => {
  const games = [1, 2].map(i => game('base-5p', i, 5))
  const c = aggregate(games).comebacks
  assert.deepEqual(c.year4WinnerRankCounts, [1, 0, 1, 0, 0])
  assert.deepEqual([c.year4LeaderWinRate, c.year4MiddleRankWinRate, c.year4BottomHalfWinRate,
    c.year4StrictBottomHalfWinRate], [0.5, 0.5, 0.5, 0])
  const w6 = games.map(({ telemetry: t }) => t.year6NetWorthRanks[t.winnerIds[0]])
  assert.equal(c.year6StrictBottomHalfWinRate, w6.filter(rank => rank >= 4).length / 2)
  assert.equal(c.year6BottomHalfWinRate, w6.filter(rank => rank >= 3).length / 2)
})

for (const [name, number, cfg, expected] of [
  ['base-4p', 3, base, [4, 3, 0]],
  ['base-4p', 7, base, [1, 0, 0]],
  ['cmp-politics', 3, politicsOff, [3, 2, 2]]
]) {
  test('W5-R4 · match year-end defendants to next-year filings in ' + name + ' game ' + number, () => {
    const { finalState: s, telemetry: t } = game(name, number, 4, cfg)
    const { snapshots, finalState } = replayFromBundle(createReplayBundle(s))
    assert.deepEqual(finalState, s)
    const ends = snapshots.filter(z => ['phase3_year_complete', 'game_over'].includes(z.phase))
    assert.equal(ends.length, 12)
    const slots = ends.flatMap(z => z.playerOrder.filter(id => z.lastYearEndAntitrust.players[id].qualifies)
      .map(id => ({ year: z.year, id })))
    const potential = slots.filter(p => p.year + 1 < 12)
    const filed = s.commandLog.filter(e => e.command.type === 'submit_covert_action' && e.command.action.kind === 'antitrust')
    const unchallenged = potential.filter(p => !filed.some(e =>
      e.year === p.year + 1 && e.command.action.defendantId === p.id))
    assert.deepEqual([slots.length, potential.length, unchallenged.length], expected)
    assert.deepEqual([t.antitrustQualifyingPlayerYears, t.antitrustFileableWindowPlayerYears,
      t.antitrustFileableUnchallengedPlayerYears], expected)
    assert.equal(t.antitrustFilings, filed.length)
  })
}

const financial = ['adaptive', 'merchant', 'credit_financier', 'civic_politician']

function sourceHistory(seedPrefix, count, pool = ALL_BOT_STRATEGIES) {
  const seats = buildSeatRosterForGame(0, count, pool)
  const { finalState: s, telemetry: t } = runSimulatedGame({
    seed: seedPrefix + '-0001', config: legacy, seats, verifyReplay: true
  })
  assert.equal(s.phase, 'game_over')
  assertStateInvariants(s)
  assert.equal(t.totalCommandsRejected, 0)
  assert.equal(t.replayVerified, true)
  return createReplayBundle(s)
}

function runUnder(history, config) {
  const { players, commands, seed } = history
  return replayCommands({ players, commands, seed, config, verifyInvariantsAtEachStep: true })
}

test('W5-R5 control · same repayments can yield different future interest after an earlier credit award', () => {
  const history = sourceHistory('review-12-cmp-credit', 4)
  const summarize = config => {
    const result = runUnder(history, config)
    const year8 = result.snapshots.find(s => s.year === 8 && s.phase === 'phase3_year_complete')
    const p = result.finalState.lastAnnualSettlement.players.p1
    return [year8.players.p1.creditScore, p.openingBankDebt, p.lockedBankDebt, p.interestDue, p.cashAfterInterest]
  }
  assert.deepEqual(summarize(base), [670, 650, 399, 63, 4164])
  assert.deepEqual(summarize(legacy), [685, 650, 399, 62, 4167])
})

test('W5-R5 control · a loan in a verified native history can be illegal under the alternate rule', () => {
  const history = sourceHistory('review-financing-8-cmp-credit', 6, financial)
  assert.deepEqual(history.commands[308], { type: 'bank_borrow', playerId: 'p1', amount: 445 })
  assert.throws(() => runUnder(history, base), /#309.*EXCEEDS_CREDIT_LIMIT.*435/)
})

// A diagnostic may be omitted, marked as inapplicable or replaced by an eligible sample.
// Native comparisons and replay checks must remain available for all valid seeds.
for (const [id, prefix, seats, pool, accepted] of [
  ['a', 'review-12-cmp-credit', 4, ALL_BOT_STRATEGIES, [297, 279]],
  ['b', 'review-all-7-cmp-credit', 5, ALL_BOT_STRATEGIES, [320, 327]],
  ['c', 'review-financing-8-cmp-credit', 6, financial, [356, 347]]
]) {
  test('W5-R5' + id + ' · return the ' + seats + '-seat comparison when cross-mode histories diverge', () => {
    const result = compare(prefix, seats, { strategyPool: pool })
    for (const [i, arm] of [result.baseline, result.variant].entries()) {
      assert.equal(arm.firstSeed, prefix + '-0001')
      assert.equal(arm.totalCommandsAccepted, accepted[i])
      assert.equal(arm.totalCommandsRejected, 0)
      assert.equal(arm.replaySpotChecksPassed, 1)
      assert.equal(arm.debt400.totalPlayerYears, seats * 12)
    }
    assert.equal(result.creditRetained1To399Diagnostics.baselineCases,
      result.baseline.debt400.openingGe400AndLocked1To399)
    assert.equal(result.creditRetained1To399Diagnostics.variantCases,
      result.variant.debt400.openingGe400AndLocked1To399)
  })
}
