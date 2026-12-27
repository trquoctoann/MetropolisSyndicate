import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  createGame,
  createReplayBundle,
  createRngState,
  deserializeReplayBundle,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';
import {
  ALL_BOT_STRATEGIES,
  BOT_POLICIES,
  aggregateBatchTelemetry,
  buildSeatRosterForGame,
  buildWave05BaselineConfig,
  cloneConfigWithPatch,
  findConfigDiffPaths,
  getBotPolicy,
  runBatchSimulation,
  runSimulatedGame,
  runSingleVariableComparison,
  runWave05BalanceStudy,
} from '../sim/index.ts';

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.ok(res.ok, `Expected command ${cmd.type} to succeed: ${JSON.stringify(res.ok ? null : res.error)}`);
  return res.state;
}

describe('Wave 05 Monte Carlo Simulator & Bot Isolation', () => {
  it('sim/ is strictly browser-safe and never mutates scenarios or imports reference scripts', () => {
    const simDir = resolve('sim');
    const files = readdirSync(simDir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 5);
    for (const file of files) {
      const rawSrc = readFileSync(join(simDir, file), 'utf8');
      const codeOnly = rawSrc
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(codeOnly, /['"]node:/, `${file} must not import node:* modules`);
      assert.doesNotMatch(codeOnly, /Math\.random\s*\(/, `${file} must not call Math.random()`);
      assert.doesNotMatch(
        codeOnly,
        /\bDate\.(now|parse)\b|\bnew\s+Date\b/,
        `${file} must not access system clock`,
      );
      assert.doesNotMatch(codeOnly, /\bprocess\./, `${file} must not reference Node process global`);
      assert.doesNotMatch(
        codeOnly,
        /configureScenario/,
        `${file} must run strictly through real game commands, never scenario mutation helpers`,
      );
      assert.doesNotMatch(
        codeOnly,
        /docs\/reference/,
        `${file} must not import reference verification scripts`,
      );
    }
  });

  it('buildWave05BaselineConfig preserves every GDD v2.2.1 parameter and prototype default', () => {
    const base = buildWave05BaselineConfig();
    assert.equal(base.gddVersion, DEFAULT_CONFIG.gddVersion);
    assert.equal(base.configVersion, DEFAULT_CONFIG.configVersion);
    assert.deepEqual(base.rules, DEFAULT_CONFIG.rules);
    assert.deepEqual(base.players, DEFAULT_CONFIG.players);
    assert.deepEqual(base.map, DEFAULT_CONFIG.map);
    assert.deepEqual(base.buildings, DEFAULT_CONFIG.buildings);
    assert.deepEqual(base.macro, DEFAULT_CONFIG.macro);
    assert.deepEqual(base.market, DEFAULT_CONFIG.market);
    assert.deepEqual(base.auction, DEFAULT_CONFIG.auction);
    assert.deepEqual(base.construction, DEFAULT_CONFIG.construction);
    assert.deepEqual(base.modules, {
      rolesEnabled: false,
      objectivesEnabled: false,
      politicsEnabled: true,
      insuranceEnabled: true,
      eventsEnabled: false,
    });
  });

  it('enforces strict GDD Section 11 information isolation across all 6 bot strategies', () => {
    const cfg = buildWave05BaselineConfig();
    const players = [
      { id: 'p1', name: 'Seat 1' },
      { id: 'p2', name: 'Seat 2' },
      { id: 'p3', name: 'Seat 3' },
      { id: 'p4', name: 'Seat 4' },
    ];

    // Construct two Year 4 worlds with identical public state and p1 private state,
    // but completely different server seeds and hidden rival actions/borrowing/embezzlement.
    let worldA = createGame({ seed: 'iso-world-alpha', config: cfg, players });
    let worldB = createGame({ seed: 'iso-world-beta', config: cfg, players });

    // Force identical Year 0 land ownership via explicit picks matching each draft order.
    const draftPicks = [1, 2, 9, 10];
    for (let i = 0; i < worldA.draftOrder.length; i++) {
      worldA = mustApply(worldA, {
        type: 'year0_draft_land',
        playerId: worldA.draftOrder[i]!,
        tileIndex: draftPicks[i]!,
      });
    }
    // Re-create worldB using worldA's exact draftOrder player mapping? Better: use identical
    // seed up to Year 4 then diverge hidden rival actions and test different server seeds
    // via state-level seed swap? No: keep 100% command-driven! Compare worldA vs worldB
    // created from the same seed up to Year 4 election, then diverge ONLY hidden rival actions!
    worldB = createGame({ seed: 'iso-world-alpha', config: cfg, players });
    for (let i = 0; i < worldB.draftOrder.length; i++) {
      worldB = mustApply(worldB, {
        type: 'year0_draft_land',
        playerId: worldB.draftOrder[i]!,
        tileIndex: draftPicks[i]!,
      });
    }

    // Build a standing building on p4's plot in Year 1 of both worlds so p4 can legally buy
    // internal security in Year 4 in worldB, and advance both worlds identically to Year 4.
    const p4Tile = worldA.tiles.find((t) => t.actingCEO === 'p4')!.index;
    worldA = mustApply(worldA, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: p4Tile,
      action: 'build',
      buildingType: 'I',
    });
    worldB = mustApply(worldB, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: p4Tile,
      action: 'build',
      buildingType: 'I',
    });
    for (let y = 1; y <= 3; y++) {
      worldA = mustApply(worldA, { type: 'settle_year' });
      worldA = mustApply(worldA, { type: 'advance_next_year' });
      worldB = mustApply(worldB, { type: 'settle_year' });
      worldB = mustApply(worldB, { type: 'advance_next_year' });
    }

    // Check election ballot isolation when rivals already queued hidden ballots in worldB.
    worldB = mustApply(worldB, {
      type: 'submit_election_bid',
      playerId: 'p2',
      candidateId: 'p2',
      campaignSpend: 400,
    });
    const pubElecA = buildPublicState(worldA);
    const pubElecB = buildPublicState(worldB);
    const privElecA = buildPlayerPrivateState(worldA, 'p1');
    const privElecB = buildPlayerPrivateState(worldB, 'p1');
    assert.equal(serializeExactJson(pubElecA), serializeExactJson(pubElecB));
    assert.equal(serializeExactJson(privElecA), serializeExactJson(privElecB));

    for (const strategy of ALL_BOT_STRATEGIES) {
      const policy = getBotPolicy(strategy);
      const outA = policy.chooseElectionBallot({
        strategy,
        publicState: pubElecA,
        privateState: privElecA,
        rng: createRngState(`iso-bot:${strategy}:elec`),
      });
      const outB = policy.chooseElectionBallot({
        strategy,
        publicState: pubElecB,
        privateState: privElecB,
        rng: createRngState(`iso-bot:${strategy}:elec`),
      });
      assert.deepEqual(outA, outB, `Election ballot isolation failed for ${strategy}`);
    }

    // Resolve election identically with p2 winning mayor (p1 is non-mayor), then diverge
    // hidden mayor embezzlement + hidden rival bids/builds/borrowing in worldB.
    worldA = mustApply(worldA, {
      type: 'submit_election_bid',
      playerId: 'p2',
      candidateId: 'p2',
      campaignSpend: 400,
    });
    worldA = mustApply(worldA, { type: 'resolve_election' });
    worldB = mustApply(worldB, { type: 'resolve_election' });

    // In worldB only, sitting mayor p2 secretly embezzles and rivals queue private orders.
    const p3Tile = worldB.tiles.find((t) => t.actingCEO === 'p3')!.index;
    worldB = mustApply(worldB, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'embezzlement', amount: 100 },
    });
    worldB = mustApply(worldB, {
      type: 'submit_construction',
      playerId: 'p3',
      tileIndex: p3Tile,
      action: 'build',
      buildingType: 'I',
    });
    worldB = mustApply(worldB, {
      type: 'submit_sealed_bid',
      playerId: 'p4',
      primaryTile: 5,
      primaryBid: 400,
    });
    worldB = mustApply(worldB, {
      type: 'submit_covert_action',
      playerId: 'p4',
      action: { kind: 'security', tileIndex: p4Tile },
    });
    worldB = mustApply(worldB, {
      type: 'bank_borrow',
      playerId: 'p3',
      amount: 100,
    });

    const pubNegA = buildPublicState(worldA);
    const pubNegB = buildPublicState(worldB);
    const privNegA = buildPlayerPrivateState(worldA, 'p1');
    const privNegB = buildPlayerPrivateState(worldB, 'p1');
    assert.equal(serializeExactJson(pubNegA), serializeExactJson(pubNegB));
    assert.equal(serializeExactJson(privNegA), serializeExactJson(privNegB));

    // Verify isolation across negotiation, veto, liquidation, and motion vote hooks.
    for (const strategy of ALL_BOT_STRATEGIES) {
      const policy = BOT_POLICIES[strategy];
      for (const hook of [
        'chooseNegotiationActions',
        'chooseVetoVotes',
        'chooseLiquidationBids',
        'chooseMotionVotes',
      ] as const) {
        const outA = policy[hook]({
          strategy,
          publicState: pubNegA,
          privateState: privNegA,
          rng: createRngState(`iso-bot:${strategy}:${hook}`),
        });
        const outB = policy[hook]({
          strategy,
          publicState: pubNegB,
          privateState: privNegB,
          rng: createRngState(`iso-bot:${strategy}:${hook}`),
        });
        assert.deepEqual(outA, outB, `${hook} isolation failed for ${strategy}`);
      }
    }
  });

  it('runs deterministic, 100% replayable 4-, 5-, and 6-player full 12-year games with zero rejected commands', () => {
    const cfg = buildWave05BaselineConfig();
    for (const playerCount of [4, 5, 6] as const) {
      const seats = buildSeatRosterForGame(playerCount - 4, playerCount, ALL_BOT_STRATEGIES);
      const seed = `wave05-test-det-${playerCount}p`;
      const run1 = runSimulatedGame({
        seed,
        config: cfg,
        seats,
        verifyInvariants: true,
        verifyReplay: true,
      });

      assert.equal(run1.finalState.phase, 'game_over');
      assert.equal(run1.finalState.year, 12);
      assert.ok(run1.finalState.finalScoring !== null);
      assert.equal(run1.telemetry.totalCommandsRejected, 0);
      assert.equal(run1.telemetry.replayVerified, true);
      assert.ok(run1.telemetry.totalCommandsAccepted >= 150);
      assert.equal(run1.telemetry.finalRankings.length, playerCount);
      assert.equal(run1.telemetry.debtSamples.length, playerCount * 12);
      assertStateInvariants(run1.finalState);

      // Independent full JSON replay round-trip check.
      const bundle = createReplayBundle(run1.finalState);
      const replayed = replayFromBundle(deserializeReplayBundle(serializeReplayBundle(bundle)));
      assert.equal(
        serializeGameState(replayed.finalState),
        serializeGameState(run1.finalState),
      );
      assert.equal(
        replayed.finalState.ledger.length,
        run1.finalState.ledger.length,
      );

      // Determinism: second run from the same seed yields byte-identical state and telemetry.
      if (playerCount === 4) {
        const run2 = runSimulatedGame({
          seed,
          config: cfg,
          seats,
          verifyInvariants: false,
          verifyReplay: false,
        });
        assert.equal(
          serializeGameState(run2.finalState),
          serializeGameState(run1.finalState),
        );
        assert.deepEqual(run2.telemetry.finalRankings, run1.telemetry.finalRankings);
      }
    }
  });

  it('rotates strategies cyclically across seats and aggregates batch telemetry accurately', () => {
    const cfg = buildWave05BaselineConfig();
    const { report, games } = runBatchSimulation({
      label: 'Test 4P Batch',
      seedPrefix: 'wave05-test-batch-4p',
      gameCount: 6,
      playerCount: 4,
      config: cfg,
      strategyPool: ALL_BOT_STRATEGIES,
      verifyInvariants: true,
      replaySpotCheckCount: 2,
    });

    assert.equal(report.gameCount, 6);
    assert.equal(games.length, 6);
    assert.equal(report.firstSeed, 'wave05-test-batch-4p-0001');
    assert.equal(report.lastSeed, 'wave05-test-batch-4p-0006');
    assert.equal(report.totalCommandsRejected, 0);
    assert.equal(report.replaySpotChecksPassed, 2);
    assert.equal(report.replaySpotChecksTotal, 2);

    // Every strategy plays exactly 4 times across 6 four-player games (6 * 4 / 6 = 4).
    assert.equal(report.strategies.length, ALL_BOT_STRATEGIES.length);
    let weightedWinsSum = 0;
    for (const s of report.strategies) {
      assert.equal(s.gamesPlayed, 4, `Expected 4 games for ${s.strategy}`);
      weightedWinsSum += s.weightedWins;
    }
    assert.ok(Math.abs(weightedWinsSum - 6) < 1e-6);

    // Seat position win rates sum to 1.0.
    assert.equal(report.seatPositions.length, 4);
    const seatWinRateSum = report.seatPositions.reduce((acc, sp) => acc + sp.winRate, 0);
    assert.ok(Math.abs(seatWinRateSum - 1) < 1e-3);

    // Accounting identities for debt-near-$400 telemetry under both_ends.
    assert.equal(report.debt400.totalPlayerYears, 6 * 4 * 12);
    assert.equal(
      report.debt400.openingGe400AndLocked1To399Awarded,
      0,
      'both_ends must never grant credit rewards when locked debt drops to $1..$399',
    );
    assert.equal(report.debt400.lockedBand350To399Awarded, 0);
    assert.ok(report.debt400.totalCreditAwardsGranted > 0);
    assert.ok(report.politicsAntitrust.totalElections >= 18);
  });

  it('runs paired single-variable comparisons cleanly across creditCheckMode and Wave 05 study suite', () => {
    const baseCfg = buildWave05BaselineConfig();
    const cmpCredit = runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends',
      variantLabel: 'start_only',
      baselineConfig: baseCfg,
      variantConfig: cloneConfigWithPatch(baseCfg, { rules: { creditCheckMode: 'start_only' } }),
      seedPrefix: 'wave05-test-cmp-credit',
      gameCount: 4,
      playerCount: 4,
      verifyInvariants: true,
      replaySpotCheckCount: 1,
    });

    assert.equal(cmpCredit.baseline.totalCommandsRejected, 0);
    assert.equal(cmpCredit.variant.totalCommandsRejected, 0);
    assert.equal(cmpCredit.baseline.replaySpotChecksPassed, 1);
    assert.equal(cmpCredit.variant.replaySpotChecksPassed, 1);
    assert.equal(cmpCredit.baseline.debt400.openingGe400AndLocked1To399Awarded, 0);
    assert.ok(
      cmpCredit.variant.debt400.openingGe400AndLocked1To399Awarded > 0,
      'start_only should empirically exhibit retained $1..$399 credit awards',
    );
    assert.equal(
      cmpCredit.pairedDeltas.retained1To399AwardsDelta,
      cmpCredit.variant.debt400.openingGe400AndLocked1To399Awarded,
    );

    // Full end-to-end Wave 05 balance study pipeline (compact size for fast unit test runtime).
    const miniStudy = runWave05BalanceStudy({
      baselineGamesPerSeatCount: 2,
      comparisonGamesPerVariant: 2,
      seedNamespace: 'wave05-test-mini',
    });
    assert.equal(miniStudy.baselineByPlayerCount.length, 3);
    assert.deepEqual(
      miniStudy.baselineByPlayerCount.map((b) => b.playerCount),
      [4, 5, 6],
    );
    assert.equal(miniStudy.singleVariableComparisons.length, 5);
    assert.deepEqual(
      miniStudy.singleVariableComparisons.map((c) => c.variableName),
      [
        'rules.creditCheckMode',
        'rules.antitrustRevenueBasis',
        'rules.antitrustIncludeHubs',
        'modules.insuranceEnabled',
        'modules.politicsEnabled',
      ],
    );
    for (const b of miniStudy.baselineByPlayerCount) {
      assert.equal(b.totalCommandsRejected, 0);
      assert.equal(b.replaySpotChecksPassed, b.replaySpotChecksTotal);
    }
    for (const c of miniStudy.singleVariableComparisons) {
      assert.equal(c.baseline.totalCommandsRejected, 0);
      assert.equal(c.variant.totalCommandsRejected, 0);
      assert.equal(c.baseline.replaySpotChecksPassed, c.baseline.replaySpotChecksTotal);
      assert.equal(c.variant.replaySpotChecksPassed, c.variant.replaySpotChecksTotal);
    }
  });

  it('never exposes server seed/rngState to bots and balances strategy counts at 30 games across 4P/5P/6P', () => {
    const cfg = buildWave05BaselineConfig();
    const state = createGame({
      seed: 'secret-server-seed-999',
      config: cfg,
      players: [
        { id: 'p1', name: 'A' },
        { id: 'p2', name: 'B' },
        { id: 'p3', name: 'C' },
        { id: 'p4', name: 'D' },
      ],
    });
    const pub = buildPublicState(state) as unknown as Record<string, unknown>;
    const priv = buildPlayerPrivateState(state, 'p1') as unknown as Record<string, unknown>;
    assert.equal(Object.hasOwn(pub, 'seed'), false);
    assert.equal(Object.hasOwn(pub, 'rngState'), false);
    assert.equal(Object.hasOwn(priv, 'seed'), false);
    assert.equal(Object.hasOwn(priv, 'rngState'), false);

    // Verify exact strategy balance across 30 games for 4P, 5P, and 6P.
    for (const [playerCount, expectedPerStrategy] of [
      [4, 20],
      [5, 25],
      [6, 30],
    ] as const) {
      const counts = new Map<string, number>();
      for (let g = 0; g < 30; g++) {
        const seats = buildSeatRosterForGame(g, playerCount, ALL_BOT_STRATEGIES);
        assert.equal(seats.length, playerCount);
        for (const s of seats) {
          counts.set(s.strategy, (counts.get(s.strategy) ?? 0) + 1);
        }
      }
      for (const strat of ALL_BOT_STRATEGIES) {
        assert.equal(
          counts.get(strat),
          expectedPerStrategy,
          `Expected ${expectedPerStrategy} games for ${strat} in ${playerCount}P`,
        );
      }
    }
  });

  it('W5-R1: peakHeat and avgPeakHeat capture pre-reset rawNextHeat while separating peakClosingHeat', () => {
    const cfg = buildWave05BaselineConfig();
    const g1 = runSimulatedGame({
      seed: 'wave05-v221-base-4p-0001',
      config: cfg,
      seats: buildSeatRosterForGame(0, 4, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });
    const g2 = runSimulatedGame({
      seed: 'wave05-v221-base-4p-0002',
      config: cfg,
      seats: buildSeatRosterForGame(1, 4, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });

    for (const g of [g1, g2]) {
      const heatEntries = g.finalState.ledger.filter((e) => e.kind === 'heat_updated');
      assert.equal(heatEntries.length, 12);
      const expectedPreResetPeak = Math.max(
        heatEntries[0]!.detail.openingHeat as number,
        ...heatEntries.map((e) => e.detail.rawNextHeat as number),
      );
      const expectedClosingPeak = Math.max(
        heatEntries[0]!.detail.openingHeat as number,
        ...heatEntries.map((e) => e.detail.closingHeat as number),
      );
      assert.equal(g.telemetry.peakHeat, expectedPreResetPeak);
      assert.equal(g.telemetry.peakClosingHeat, expectedClosingPeak);
      assert.ok(g.telemetry.peakHeat >= 90);
      assert.ok(g.telemetry.peakHeat > g.telemetry.peakClosingHeat);
    }

    const report = aggregateBatchTelemetry(
      {
        label: 'W5-R1 check',
        seedPrefix: 'wave05-v221-base-4p',
        gameCount: 2,
        playerCount: 4,
      },
      cfg,
      ALL_BOT_STRATEGIES,
      [g1.telemetry, g2.telemetry],
    );
    assert.equal(report.avgPeakHeat, (g1.telemetry.peakHeat + g2.telemetry.peakHeat) / 2);
    assert.ok(report.avgPeakHeat > report.avgPeakClosingHeat);
  });

  it('W5-R2: successfulAudits reconciles to audit_reward_paid while tracking auditMayorRemovals separately', () => {
    const cfg = buildWave05BaselineConfig();
    const g1 = runSimulatedGame({
      seed: 'wave05-v221-base-5p-0001',
      config: cfg,
      seats: buildSeatRosterForGame(0, 5, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });
    const g2 = runSimulatedGame({
      seed: 'wave05-v221-base-5p-0002',
      config: cfg,
      seats: buildSeatRosterForGame(1, 5, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });

    const g1Rewards = g1.finalState.ledger.filter((e) => e.kind === 'audit_reward_paid').length;
    const g1Removals = g1.finalState.ledger.filter((e) => e.kind === 'audit_mayor_removed').length;
    assert.ok(g1Rewards > g1Removals, 'Expected multi-auditor simultaneous removal in base-5p-0001');
    assert.equal(g1.telemetry.successfulAudits, g1Rewards);
    assert.equal(g1.telemetry.auditMayorRemovals, g1Removals);
    assert.equal(
      g1.telemetry.totalAuditsFiled,
      g1.telemetry.cleanAudits + g1.telemetry.successfulAudits,
    );

    const report = aggregateBatchTelemetry(
      {
        label: 'W5-R2 check',
        seedPrefix: 'wave05-v221-base-5p',
        gameCount: 2,
        playerCount: 5,
      },
      cfg,
      ALL_BOT_STRATEGIES,
      [g1.telemetry, g2.telemetry],
    );
    const totalRewards =
      g1Rewards + g2.finalState.ledger.filter((e) => e.kind === 'audit_reward_paid').length;
    const totalRemovals =
      g1Removals + g2.finalState.ledger.filter((e) => e.kind === 'audit_mayor_removed').length;
    assert.equal(report.politicsAntitrust.successfulAudits, totalRewards);
    assert.equal(report.politicsAntitrust.auditMayorRemovals, totalRemovals);
    assert.equal(
      report.politicsAntitrust.totalAuditsFiled,
      report.politicsAntitrust.cleanAudits + report.politicsAntitrust.successfulAudits,
    );
  });

  it('W5-R3 & single-variable validation: reports denominators, fixed-action credit replay, and rejects multi-variable diffs', () => {
    const baseCfg = buildWave05BaselineConfig();
    const startOnlyCfg = cloneConfigWithPatch(baseCfg, { rules: { creditCheckMode: 'start_only' } });

    // Reject 0 diffs, >1 diffs, and mismatched variable labels.
    assert.deepEqual(findConfigDiffPaths(baseCfg, baseCfg), []);
    assert.deepEqual(findConfigDiffPaths(baseCfg, startOnlyCfg), ['rules.creditCheckMode']);

    assert.throws(
      () =>
        runSingleVariableComparison({
          variableName: 'rules.creditCheckMode',
          baselineLabel: 'a',
          variantLabel: 'b',
          baselineConfig: baseCfg,
          variantConfig: baseCfg,
          seedPrefix: 'invalid-zero',
          gameCount: 1,
          playerCount: 4,
        }),
      RangeError,
    );
    assert.throws(
      () =>
        runSingleVariableComparison({
          variableName: 'rules.creditCheckMode',
          baselineLabel: 'a',
          variantLabel: 'b',
          baselineConfig: baseCfg,
          variantConfig: cloneConfigWithPatch(baseCfg, {
            rules: { creditCheckMode: 'start_only' },
            modules: { insuranceEnabled: false },
          }),
          seedPrefix: 'invalid-multi',
          gameCount: 1,
          playerCount: 4,
        }),
      RangeError,
    );
    assert.throws(
      () =>
        runSingleVariableComparison({
          variableName: 'modules.insuranceEnabled',
          baselineLabel: 'a',
          variantLabel: 'b',
          baselineConfig: baseCfg,
          variantConfig: startOnlyCfg,
          seedPrefix: 'invalid-label',
          gameCount: 1,
          playerCount: 4,
        }),
      RangeError,
    );

    const cmp = runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends',
      variantLabel: 'start_only',
      baselineConfig: baseCfg,
      variantConfig: startOnlyCfg,
      seedPrefix: 'wave05-v221-cmp-credit',
      gameCount: 1,
      playerCount: 4,
      replaySpotCheckCount: 1,
    });
    const diag = cmp.creditRetained1To399Diagnostics;
    assert.ok(diag.baselineCases >= 1);
    assert.equal(diag.baselineAwarded, 0);
    assert.ok(diag.variantCases >= 1);
    assert.equal(diag.variantAwarded, diag.variantCases);
    assert.ok(diag.fixedReplaySpotCheck !== undefined);
    const fx = diag.fixedReplaySpotCheck!;
    assert.equal(fx.seed, 'wave05-v221-cmp-credit-0001');
    assert.equal(fx.year, 8);
    assert.equal(fx.playerId, 'p1');
    assert.equal(fx.baselineSequence.creditUnderBothEnds, 0);
    assert.equal(fx.baselineSequence.creditUnderStartOnly, 15);
    assert.equal(fx.variantSequence.creditUnderBothEnds, 0);
    assert.equal(fx.variantSequence.creditUnderStartOnly, 15);
    assert.notEqual(
      fx.baselineSequence.lockedBankDebt,
      fx.variantSequence.lockedBankDebt,
      'Rule-aware bot repayment diverges ($399 vs $1) while fixed-action replay proves the pure rule effect',
    );
  });

  it('W5-R4: reports 5P middle rank vs strict bottom half, multi-trigger recession ranges, and fileable antitrust windows', () => {
    const cfg = buildWave05BaselineConfig();
    const g5p1 = runSimulatedGame({
      seed: 'wave05-v221-base-5p-0001',
      config: cfg,
      seats: buildSeatRosterForGame(0, 5, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });
    const rep5p = aggregateBatchTelemetry(
      {
        label: 'W5-R4 5P check',
        seedPrefix: 'wave05-v221-base-5p',
        gameCount: 1,
        playerCount: 5,
      },
      cfg,
      ALL_BOT_STRATEGIES,
      [g5p1.telemetry],
    );
    assert.equal(rep5p.comebacks.year4MiddleRankWinRate, 1);
    assert.equal(rep5p.comebacks.year4BottomHalfWinRate, 1);
    assert.equal(rep5p.comebacks.year4StrictBottomHalfWinRate, 0);
    assert.deepEqual(rep5p.comebacks.year4WinnerRankCounts, [0, 0, 1, 0, 0]);
    assert.match(rep5p.comebacks.bottomHalfRanksLabel, /includes middle rank 3/);
    assert.match(rep5p.comebacks.strictBottomHalfRanksLabel, /excludes middle rank 3/);

    const gRec3 = runSimulatedGame({
      seed: 'wave05-v221-cmp-credit-0003',
      config: cfg,
      seats: buildSeatRosterForGame(2, 4, ALL_BOT_STRATEGIES),
      verifyInvariants: true,
    });
    const repRec = aggregateBatchTelemetry(
      {
        label: 'W5-R4 recession check',
        seedPrefix: 'wave05-v221-cmp-credit',
        gameCount: 1,
        playerCount: 4,
      },
      cfg,
      ALL_BOT_STRATEGIES,
      [gRec3.telemetry],
    );
    assert.equal(gRec3.telemetry.recessionsTriggered, 3);
    assert.equal(repRec.minRecessionsPerGame, 3);
    assert.equal(repRec.maxRecessionsPerGame, 3);
    assert.equal(repRec.recessionTriggerDistribution['3'], 1);

    // Verify fileable-window antitrust tracking subtracts actual next-year filings.
    const antiBatch = runBatchSimulation({
      label: 'W5-R4 antitrust window check',
      seedPrefix: 'wave05-v221-base-4p',
      gameCount: 6,
      playerCount: 4,
      config: cfg,
      strategyPool: ALL_BOT_STRATEGIES,
      verifyInvariants: true,
    }).report.politicsAntitrust;
    assert.ok(antiBatch.antitrustQualifyingPlayerYears >= antiBatch.antitrustFileableWindowPlayerYears);
    assert.ok(antiBatch.antitrustFileableWindowPlayerYears > 0);
    assert.ok(antiBatch.antitrustFilings > 0);
    assert.ok(
      antiBatch.antitrustFileableUnchallengedPlayerYears <
        antiBatch.antitrustFileableWindowPlayerYears,
      'Challenged fileable-window player-years must be deducted from unchallenged count',
    );
  });

  it('W5-R5a & W5-R5b: diverged cross-rule credit inputs (4P Year 12 & 5P Year 7) preserve valid native runs and report diverged_economic_inputs', () => {
    const baseCfg = buildWave05BaselineConfig();
    const legacyCfg = cloneConfigWithPatch(baseCfg, { rules: { creditCheckMode: 'start_only' } });

    const cases = [
      {
        seedPrefix: 'review-12-cmp-credit',
        playerCount: 4 as const,
        expectedAccepted: [297, 279] as const,
        expectedYear: 12,
        expectedPlayer: 'p1',
        expectedBothInt: 63,
        expectedStartInt: 62,
        expectedBothCash: 4164,
        expectedStartCash: 4167,
      },
      {
        seedPrefix: 'review-all-7-cmp-credit',
        playerCount: 5 as const,
        expectedAccepted: [320, 327] as const,
        expectedYear: 7,
        expectedPlayer: 'p5',
        expectedBothInt: 63,
        expectedStartInt: 62,
        expectedBothCash: 1852,
        expectedStartCash: 1855,
      },
    ];

    for (const tc of cases) {
      const cmp = runSingleVariableComparison({
        variableName: 'rules.creditCheckMode',
        baselineLabel: 'both_ends',
        variantLabel: 'start_only',
        baselineConfig: baseCfg,
        variantConfig: legacyCfg,
        seedPrefix: tc.seedPrefix,
        playerCount: tc.playerCount,
        gameCount: 1,
        replaySpotCheckCount: 1,
      });

      assert.equal(cmp.baseline.totalCommandsAccepted, tc.expectedAccepted[0]);
      assert.equal(cmp.variant.totalCommandsAccepted, tc.expectedAccepted[1]);
      assert.equal(cmp.baseline.totalCommandsRejected, 0);
      assert.equal(cmp.variant.totalCommandsRejected, 0);
      assert.equal(cmp.baseline.replaySpotChecksPassed, 1);
      assert.equal(cmp.variant.replaySpotChecksPassed, 1);

      const diag = cmp.creditRetained1To399Diagnostics;
      assert.equal(diag.fixedReplaySpotCheck, undefined);
      assert.ok(diag.fixedReplaySpotCheckStatus !== undefined);
      assert.equal(diag.fixedReplaySpotCheckStatus!.status, 'diverged_economic_inputs');
      assert.equal(diag.fixedReplaySpotCheckStatus!.attempts.length, 1);
      const attempt = diag.fixedReplaySpotCheckStatus!.attempts[0]!;
      assert.equal(attempt.year, tc.expectedYear);
      assert.equal(attempt.playerId, tc.expectedPlayer);
      assert.equal(attempt.variantSequence.status, 'diverged_economic_inputs');
      if (attempt.variantSequence.status === 'diverged_economic_inputs') {
        assert.equal(attempt.variantSequence.bothEnds.interestDue, tc.expectedBothInt);
        assert.equal(attempt.variantSequence.startOnly.interestDue, tc.expectedStartInt);
        assert.equal(attempt.variantSequence.bothEnds.cashAfterInterest, tc.expectedBothCash);
        assert.equal(attempt.variantSequence.startOnly.cashAfterInterest, tc.expectedStartCash);
      }
    }
  });

  it('W5-R5c: infeasible cross-rule command (6P EXCEEDS_CREDIT_LIMIT) preserves native comparison and reports infeasible_cross_rule_command', () => {
    const baseCfg = buildWave05BaselineConfig();
    const legacyCfg = cloneConfigWithPatch(baseCfg, { rules: { creditCheckMode: 'start_only' } });

    const cmp = runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends',
      variantLabel: 'start_only',
      baselineConfig: baseCfg,
      variantConfig: legacyCfg,
      seedPrefix: 'review-financing-8-cmp-credit',
      playerCount: 6,
      gameCount: 1,
      strategyPool: ['adaptive', 'merchant', 'credit_financier', 'civic_politician'],
      replaySpotCheckCount: 1,
    });

    assert.equal(cmp.baseline.totalCommandsAccepted, 356);
    assert.equal(cmp.variant.totalCommandsAccepted, 347);
    assert.equal(cmp.baseline.totalCommandsRejected, 0);
    assert.equal(cmp.variant.totalCommandsRejected, 0);
    assert.equal(cmp.baseline.replaySpotChecksPassed, 1);
    assert.equal(cmp.variant.replaySpotChecksPassed, 1);

    const diag = cmp.creditRetained1To399Diagnostics;
    assert.equal(diag.fixedReplaySpotCheck, undefined);
    assert.ok(diag.fixedReplaySpotCheckStatus !== undefined);
    assert.equal(diag.fixedReplaySpotCheckStatus!.status, 'infeasible_cross_rule_command');
    assert.equal(diag.fixedReplaySpotCheckStatus!.attempts.length, 1);
    const varOutcome = diag.fixedReplaySpotCheckStatus!.attempts[0]!.variantSequence;
    assert.equal(varOutcome.status, 'infeasible_cross_rule_command');
    if (varOutcome.status === 'infeasible_cross_rule_command') {
      assert.equal(varOutcome.commandNumber, 309);
      assert.equal(varOutcome.commandType, 'bank_borrow');
      assert.equal(varOutcome.errorCode, 'EXCEEDS_CREDIT_LIMIT');
    }
  });

  it('W5-R5 preservation: matched default Year 8 p1 check stays intact and no-retention pair reports no_common_candidate', () => {
    const baseCfg = buildWave05BaselineConfig();
    const legacyCfg = cloneConfigWithPatch(baseCfg, { rules: { creditCheckMode: 'start_only' } });

    const matched = runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends',
      variantLabel: 'start_only',
      baselineConfig: baseCfg,
      variantConfig: legacyCfg,
      seedPrefix: 'wave05-v221-cmp-credit',
      playerCount: 4,
      gameCount: 1,
      replaySpotCheckCount: 1,
    });
    assert.equal(matched.creditRetained1To399Diagnostics.fixedReplaySpotCheckStatus?.status, 'matched');
    assert.equal(matched.creditRetained1To399Diagnostics.fixedReplaySpotCheck?.year, 8);
    assert.equal(matched.creditRetained1To399Diagnostics.fixedReplaySpotCheck?.playerId, 'p1');
    assert.equal(
      matched.creditRetained1To399Diagnostics.fixedReplaySpotCheck?.baselineSequence.lockedBankDebt,
      399,
    );
    assert.equal(
      matched.creditRetained1To399Diagnostics.fixedReplaySpotCheck?.variantSequence.lockedBankDebt,
      1,
    );

    const noRet = runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends',
      variantLabel: 'start_only',
      baselineConfig: baseCfg,
      variantConfig: legacyCfg,
      seedPrefix: 'review-w5-cash',
      playerCount: 4,
      gameCount: 1,
      strategyPool: ['conservative'],
      replaySpotCheckCount: 1,
    });
    assert.equal(noRet.creditRetained1To399Diagnostics.fixedReplaySpotCheck, undefined);
    assert.equal(
      noRet.creditRetained1To399Diagnostics.fixedReplaySpotCheckStatus?.status,
      'no_common_candidate',
    );
    assert.equal(noRet.creditRetained1To399Diagnostics.fixedReplaySpotCheckStatus?.attempts.length, 0);
  });
});
