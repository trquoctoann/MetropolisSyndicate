import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_BOT_STRATEGIES, buildWave05BaselineConfig,
  cloneConfigWithPatch, runSingleVariableComparison, runBatchSimulation
} from '../sim/index.ts'
import {
  assertStateInvariants, createReplayBundle, replayCommands, replayFromBundle, serializeReplayBundle, deserializeReplayBundle
} from '../engine/index.ts'

const base = buildWave05BaselineConfig()
const legacy = cloneConfigWithPatch(base, { rules: { creditCheckMode: 'start_only' } })
function compare(seedPrefix, playerCount, extras = {}) {
  return runSingleVariableComparison({
    variableName: 'rules.creditCheckMode', baselineLabel: 'default', variantLabel: 'legacy',
    baselineConfig: base, variantConfig: legacy, seedPrefix, playerCount, gameCount: 1,
    replaySpotCheckCount: 1, ...extras
  })
}
const finance = ['adaptive', 'merchant', 'credit_financier', 'civic_politician']

function standalone(seedPrefix, playerCount, strategyPool, config, label, gameCount) {
  return runBatchSimulation({
    label, seedPrefix, playerCount, gameCount, strategyPool, config, replaySpotCheckCount: 1
  })
}

// Compare the complete batch reports with isolated native runs. Keep each arm's
// commands in their recorded order and verify both serialized histories.
function independentPair(prefix, seats, pool = ALL_BOT_STRATEGIES, count = 1) {
  const a = standalone(prefix, seats, pool, base, 'default', count)
  const b = standalone(prefix, seats, pool, legacy, 'legacy', count)
  const pair = compare(prefix, seats, { strategyPool: pool, gameCount: count })
  assert.deepEqual(pair.baseline, a.report)
  assert.deepEqual(pair.variant, b.report)
  const expected = { baselineOnly: 0, variantOnly: 0, both: 0, neither: 0 }
  let changes = 0
  const behind = g => g.winnerIds.some(id => g.year4NetWorthRanks[id] > Math.floor(seats / 2))
  for (const [i, left] of a.games.entries()) {
    const right = b.games[i]
    assert.equal(left.seed, right.seed)
    assert.deepEqual(left.draftOrder, right.draftOrder)
    assert.deepEqual(left.seatStrategies, right.seatStrategies)
    if (left.winnerIds.join() !== right.winnerIds.join()) changes++
    if (behind(left)) expected[behind(right) ? 'both' : 'baselineOnly']++
    else expected[behind(right) ? 'variantOnly' : 'neither']++
  }
  assert.equal(pair.pairedWinnerChanges, changes)
  assert.deepEqual(pair.pairedComebackBreakdown, expected)
  for (const run of [a, b]) {
    const s = run.firstFinalState
    const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s)))
    const replayed = replayFromBundle(bundle)
    assert.deepEqual(replayed.finalState, s)
    assertStateInvariants(s)
    assert.equal(s.phase, 'game_over')
    assert.equal(run.report.totalCommandsRejected, 0)
    assert.equal(run.report.replaySpotChecksPassed, 1)
    assert.equal(run.report.debt400.totalPlayerYears, count * seats * 12)
  }
  return { a: a.firstFinalState, b: b.firstFinalState, d: pair.creditRetained1To399Diagnostics }
}

function inputs(s, config, year, id) {
  const { players, seed, commands } = createReplayBundle(s)
  const end = s.commandLog.findIndex(e => e.year === year && e.command.type === 'settle_year')
  assert.ok(end > 0)
  const { finalState, snapshots } = replayCommands({
    seed, players, config, commands: commands.slice(0, end + 1), verifyInvariantsAtEachStep: true
  })
  const pr = finalState.lastAnnualSettlement.players[id]
  return {
    preSettleCreditScore: snapshots.at(-2).players[id].creditScore,
    openingBankDebt: pr.openingBankDebt,
    lockedBankDebt: pr.lockedBankDebt,
    interestDue: pr.interestDue,
    cashAfterInterest: pr.cashAfterInterest,
    creditAwarded: pr.creditAwarded
  }
}

for (const [prefix, n, year, id, count] of [
  ['review-12-cmp-credit', 4, 12, 'p1', 2],
  ['review-all-7-cmp-credit', 5, 7, 'p5', 1]
]) {
  test('W5-R5 · ' + n + ' seats, independently reconstruct both economic snapshots and batch totals', () => {
    const { a, b, d } = independentPair(prefix, n, ALL_BOT_STRATEGIES, count)
    const status = d.fixedReplaySpotCheckStatus
    assert.equal(status.seed, prefix + '-0001')
    assert.equal(status.status, 'diverged_economic_inputs')
    assert.ok(!Object.hasOwn(d, 'fixedReplaySpotCheck'))
    assert.equal(status.attempts.length, 1)
    const t = status.attempts[0]
    assert.deepEqual([t.year, t.playerId, t.baselineSequence.status, t.variantSequence.status],
      [year, id, 'matched', 'diverged_economic_inputs'])
    assert.deepEqual(t.variantSequence.bothEnds, inputs(b, base, year, id))
    assert.deepEqual(t.variantSequence.startOnly, inputs(b, legacy, year, id))
    const left = inputs(a, base, year, id)
    const right = inputs(a, legacy, year, id)
    assert.deepEqual({ ...left, creditAwarded: 0 }, { ...right, creditAwarded: 0 })
    assert.deepEqual([left.creditAwarded, right.creditAwarded], [0, 15])
  })
}

test('W5-R5c · identify the exact infeasible loan without dropping either native six-seat game', () => {
  const { b, d } = independentPair('review-financing-8-cmp-credit', 6, finance)
  const status = d.fixedReplaySpotCheckStatus
  assert.equal(status.status, 'infeasible_cross_rule_command')
  assert.ok(!Object.hasOwn(d, 'fixedReplaySpotCheck'))
  const slot = status.attempts[0]
  const failed = slot.variantSequence
  assert.equal(failed.status, 'infeasible_cross_rule_command')
  assert.equal(failed.errorCode, 'EXCEEDS_CREDIT_LIMIT')
  assert.equal(failed.commandNumber, 309)
  const record = b.commandLog[failed.commandNumber - 1]
  assert.deepEqual([record.year, record.command.playerId, record.command.amount], [11, 'p1', 445])
  assert.equal(record.command.type, failed.commandType)
  assert.match(failed.errorMessage, /445.*435/)
  assert.throws(() => inputs(b, base, slot.year, slot.playerId), /#309.*EXCEEDS_CREDIT_LIMIT/)
})

for (const [prefix, seats, pool, failure] of [
  ['review-12-cmp-credit', 4, ALL_BOT_STRATEGIES, 'diverged_economic_inputs'],
  ['review-financing-8-cmp-credit', 6, finance, 'infeasible_cross_rule_command']
]) {
  test('W5-R5 · put the affected history first at ' + seats + ' seats', () => {
    const result = compare(prefix, seats, {
      baselineConfig: legacy, baselineLabel: 'legacy', variantConfig: base,
      variantLabel: 'default', strategyPool: pool
    })
    const d = result.creditRetained1To399Diagnostics
    const st = d.fixedReplaySpotCheckStatus
    assert.equal(st.status, failure)
    assert.equal(st.attempts[0].baselineSequence.status, failure)
    assert.equal(st.attempts[0].variantSequence.status, 'matched')
    assert.equal(d.fixedReplaySpotCheck, undefined)
    assert.equal(result.baseline.replaySpotChecksPassed + result.variant.replaySpotChecksPassed, 2)
  })
}

test('A matched result requires both histories to be comparable under the two rules', () => {
  const cmp = compare('wave05-v221-cmp-credit', 4)
  const d = cmp.creditRetained1To399Diagnostics
  const st = d.fixedReplaySpotCheckStatus
  const fx = d.fixedReplaySpotCheck
  assert.deepEqual([st.status, st.seed, st.year, st.playerId], ['matched', 'wave05-v221-cmp-credit-0001', 8, 'p1'])
  for (const [key, amount, interest] of [['baselineSequence', 399, 60], ['variantSequence', 1, 1]]) {
    assert.equal(st.attempts.at(-1)[key].status, 'matched')
    assert.deepEqual(st.attempts.at(-1)[key].result, fx[key])
    assert.deepEqual([fx[key].openingBankDebt, fx[key].lockedBankDebt, fx[key].interestDue,
      fx[key].creditUnderBothEnds, fx[key].creditUnderStartOnly], [650, amount, interest, 0, 15])
  }
})

test('An empty first-seed candidate list is distinct from a comparison of another setting', () => {
  const empty = compare('review-w5-cash', 4, { strategyPool: ['conservative'] })
  const other = compare('review-w5-insurance', 4, {
    variableName: 'modules.insuranceEnabled', variantLabel: 'off',
    variantConfig: cloneConfigWithPatch(base, { modules: { insuranceEnabled: false } })
  })
  const d = empty.creditRetained1To399Diagnostics
  assert.equal(d.fixedReplaySpotCheckStatus.status, 'no_common_candidate')
  assert.deepEqual(d.fixedReplaySpotCheckStatus.attempts, [])
  assert.equal(d.fixedReplaySpotCheck, undefined)
  assert.equal(other.creditRetained1To399Diagnostics.fixedReplaySpotCheckStatus, undefined)
  assert.equal(other.creditRetained1To399Diagnostics.fixedReplaySpotCheck, undefined)
})

for (const [i, player, scores, cash] of [[22, 'p3', [400, 415], [3568, 3572]], [28, 'p5', [670, 685], [5094, 5095]]]) {
  test('Rounded interest of $1 does not establish comparability for five-seat seed ' + i, () => {
    const pool = ['credit_financier', 'merchant', 'adaptive', 'credit_financier', 'civic_politician']
    const pair = compare('review-w5r3-' + i, 5, { strategyPool: pool, replaySpotCheckCount: 0 })
    const d = pair.creditRetained1To399Diagnostics
    assert.equal(d.fixedReplaySpotCheck, undefined)
    assert.equal(d.fixedReplaySpotCheckStatus.status, 'diverged_economic_inputs')
    const attempt = d.fixedReplaySpotCheckStatus.attempts[0]
    assert.deepEqual([attempt.year, attempt.playerId], [12, player])
    const v = attempt.variantSequence
    assert.equal(v.status, 'diverged_economic_inputs')
    const rows = [v.bothEnds, v.startOnly]
    assert.deepEqual(rows.map(r => r.interestDue), [1, 1])
    assert.deepEqual(rows.map(r => r.preSettleCreditScore), scores)
    assert.deepEqual(rows.map(r => r.cashAfterInterest), cash)
    assert.equal(pair.baseline.replaySpotChecksTotal + pair.variant.replaySpotChecksTotal, 0)
  })
}
