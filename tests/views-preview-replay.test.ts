import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  configureScenarioCityBudget,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  previewActions,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

function cloneConfigWith(mutator: (cfg: Record<string, unknown>) => void): GameConfig {
  const raw = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
  mutator(raw);
  return validateConfig(raw);
}

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    `Expected command ${cmd.type} to succeed, got: ${res.ok ? '' : `[${res.error.code}] ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

describe('Wave 04 Information Views, Previews & Full-Game Replay (AC16, AC17)', () => {
  it('AC16: two worlds differing in opponents sealed bids, builds, covert orders, secret embezzlement, private cash/objectives, and server seed produce byte-identical viewer PublicState, PlayerPrivateState, and previewActions', () => {
    const cfg = cloneConfigWith((raw) => {
      const mods = raw.modules as Record<string, unknown>;
      mods.politicsEnabled = true;
      mods.objectivesEnabled = true;
      mods.insuranceEnabled = true;
    });

    const buildWorld = (seed: string): GameState => {
      let s = createGame({
        seed,
        config: cfg,
        players: [
          { id: 'p1', name: 'An' },
          { id: 'p2', name: 'Binh' },
          { id: 'p3', name: 'Chi' },
          { id: 'p4', name: 'Dung' },
        ],
      });
      // Use deterministic explicit picks in the same order regardless of seed by configuring clean Year 1 board.
      for (let i = 0; i < s.draftOrder.length; i++) {
        const pid = s.draftOrder[i]!;
        const tileByPlayer: Record<string, number> = { p1: 9, p2: 1, p3: 2, p4: 6 };
        s = mustApply(s, {
          type: 'year0_draft_land',
          playerId: pid,
          tileIndex: tileByPlayer[pid]!,
        });
      }
      // Align tieOrder & draftOrder so both worlds have identical public board & turn metadata!
      s = {
        ...s,
        draftOrder: ['p1', 'p2', 'p3', 'p4'],
        tieOrder: ['p1', 'p2', 'p3', 'p4'],
      };
      // Advance cleanly to Year 4 and elect p2 mayor with $1,600 city budget.
      while (s.year < 4) {
        s = mustApply(s, { type: 'settle_year' });
        s = mustApply(s, { type: 'advance_next_year' });
      }
      for (const pid of s.playerOrder) {
        s = mustApply(s, { type: 'submit_election_bid', playerId: pid, candidateId: 'p2', campaignSpend: 0 });
      }
      s = mustApply(s, { type: 'resolve_election' });
      s = configureScenarioCityBudget(s, 1600);
      // Give viewer p1 two Q2 tiles with I1 on 9 & 10, and vacant Q2 tile 11 (ready to preview building a 3rd I1!).
      s = configureScenarioTile(s, {
        tileIndex: 9,
        shares: { p1: 10000 },
        building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 10,
        shares: { p1: 10000 },
        building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
      });
      s = configureScenarioTile(s, { tileIndex: 11, shares: { p1: 10000 } });
      s = configureScenarioTile(s, {
        tileIndex: 1,
        shares: { p2: 10000 },
        building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
      });
      return s;
    };

    // World A and World B share identical public history up to Year 4 Phase 2,
    // but have DIFFERENT unrevealed server seeds & RNG states!
    const worldA = buildWorld('secret-world-alpha-seed');
    let worldB: GameState = {
      ...worldA,
      seed: 'secret-world-beta-seed',
      rngState: { a: 1234567, b: 2345678, c: 3456789, d: 4567890 },
    };

    // Diverge World B across EVERY hidden opponent dimension (zero public board changes!):
    // 1) Mayor p2 secretly embezzles $400 during Phase 1 decree window!
    worldB = mustApply(worldB, {
      type: 'issue_mayor_decree',
      playerId: 'p2',
      decree: { kind: 'embezzlement', amount: 400 },
    });
    // 2) Rival private objectives & cash & Phase 2 loans
    worldB = configureScenarioPlayer(worldB, 'p2', { secretObjective: 'supreme_leader', cash: 9999 });
    worldB = configureScenarioPlayer(worldB, 'p3', { secretObjective: 'cash_fortress', cash: 4444 });
    worldB = mustApply(worldB, { type: 'bank_borrow', playerId: 'p2', amount: 200 });
    // 3) Rivals submit sealed bids, construction orders, internal security, and a covert strike against p1!
    worldB = mustApply(worldB, {
      type: 'submit_sealed_bid',
      playerId: 'p3',
      primaryTile: 12,
      primaryBid: 500,
    });
    worldB = mustApply(worldB, {
      type: 'submit_construction',
      playerId: 'p4',
      tileIndex: 6,
      action: 'build',
      buildingType: 'C',
    });
    worldB = mustApply(worldB, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'security', tileIndex: 1 },
    });
    worldB = mustApply(worldB, {
      type: 'submit_covert_action',
      playerId: 'p4',
      action: { kind: 'strike', tileIndex: 9 },
    });

    // PublicState and viewer p1's PlayerPrivateState MUST be byte-for-byte identical between World A and World B!
    const pubA = buildPublicState(worldA);
    const pubB = buildPublicState(worldB);
    const privA = buildPlayerPrivateState(worldA, 'p1');
    const privB = buildPlayerPrivateState(worldB, 'p1');

    assert.equal(serializeExactJson(pubA), serializeExactJson(pubB));
    assert.equal(serializeExactJson(privA), serializeExactJson(privB));
    // Verify neither PublicState nor p1's PrivateState contains seed, actualCityBudget, or embezzlement!
    const serializedPub = serializeExactJson(pubB);
    assert.equal(serializedPub.includes('secret-world-beta-seed'), false);
    assert.equal(serializedPub.includes('mayor_embezzled'), false);
    assert.equal(privB.actualCityBudget, null);
    assert.equal(privB.authorizedEmbezzlementLog, null);

    // Test previewActions across multiple candidate actions: build 3rd I1, hub sealed bid, bank borrow, and invalid build!
    const candidates: readonly GameCommand[] = [
      { type: 'submit_construction', playerId: 'p1', tileIndex: 11, action: 'build', buildingType: 'I' },
      { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 12, primaryBid: 500 },
      { type: 'bank_borrow', playerId: 'p1', amount: 300 },
      { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'C' }, // Illegal (not CEO)
    ];

    for (const candidate of candidates) {
      const prevA = previewActions(pubA, privA, candidate, cfg);
      const prevB = previewActions(pubB, privB, candidate, cfg);
      assert.equal(serializeExactJson(prevA), serializeExactJson(prevB));
    }

    // Also verify secret election ballots before resolve_election leak zero information into PublicState / preview!
    let elecWorldA = createGame({
      seed: 'elec-ac16-a',
      config: cfg,
      players: [
        { id: 'p1', name: 'An' },
        { id: 'p2', name: 'Binh' },
        { id: 'p3', name: 'Chi' },
        { id: 'p4', name: 'Dung' },
      ],
    });
    for (let i = 0; i < elecWorldA.draftOrder.length; i++) {
      const pid = elecWorldA.draftOrder[i]!;
      const tileByPlayer: Record<string, number> = { p1: 9, p2: 1, p3: 2, p4: 6 };
      elecWorldA = mustApply(elecWorldA, { type: 'year0_draft_land', playerId: pid, tileIndex: tileByPlayer[pid]! });
    }
    while (elecWorldA.year < 4) {
      elecWorldA = mustApply(elecWorldA, { type: 'settle_year' });
      elecWorldA = mustApply(elecWorldA, { type: 'advance_next_year' });
    }
    assert.equal(elecWorldA.electionPending, true);
    let elecWorldB: GameState = { ...elecWorldA, seed: 'elec-ac16-b' };
    elecWorldB = mustApply(elecWorldB, {
      type: 'submit_election_bid',
      playerId: 'p2',
      candidateId: 'p2',
      campaignSpend: 900,
    });
    const elecPubA = buildPublicState(elecWorldA);
    const elecPubB = buildPublicState(elecWorldB);
    const elecPrivA = buildPlayerPrivateState(elecWorldA, 'p1');
    const elecPrivB = buildPlayerPrivateState(elecWorldB, 'p1');
    assert.equal(serializeExactJson(elecPubA), serializeExactJson(elecPubB));
    assert.equal(serializeExactJson(elecPrivA), serializeExactJson(elecPrivB));
    assert.equal(
      serializeExactJson(
        previewActions(elecPubA, elecPrivA, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'I' }),
      ),
      serializeExactJson(
        previewActions(elecPubB, elecPrivB, { type: 'submit_construction', playerId: 'p1', tileIndex: 9, action: 'build', buildingType: 'I' }),
      ),
    );

    // Also verify GDD Section 4.3 AC05 exact portfolio preview delta via previewActions!
    // In Boom, Q2 with 2 I1 factories ($98 each = $196) adding a 3rd I1 ($150 cost) drops portfolio profit to $165 (-$31 delta)!
    const boomWorld = { ...worldA, heat: 45, isRecession: false, macroState: 'boom' as const };
    const ac05Preview = previewActions(
      buildPublicState(boomWorld),
      buildPlayerPrivateState(boomWorld, 'p1'),
      { type: 'submit_construction', playerId: 'p1', tileIndex: 11, action: 'build', buildingType: 'I' },
    );
    assert.equal(ac05Preview.ok, true);
    if (ac05Preview.ok) {
      assert.equal(ac05Preview.portfolioImpact.beforePortfolioProfit, 196);
      assert.equal(ac05Preview.portfolioImpact.afterPortfolioProfit, 165);
      assert.equal(ac05Preview.portfolioImpact.portfolioProfitDelta, -31);
      assert.equal(ac05Preview.oneTimeCost, 150);
      assert.equal(ac05Preview.portfolioImpact.netBenefitAfterOneTimeCost, -181);
    }

    // Verify previewActions handles viewer's already-queued co-funded construction order cleanly!
    let coState = configureScenarioTile(worldA, { tileIndex: 11, shares: { p1: 5000, p3: 5000 } });
    coState = mustApply(coState, {
      type: 'approve_co_investment',
      playerId: 'p3',
      orderingPlayerId: 'p1',
      tileIndex: 11,
      action: 'build',
      buildingType: 'I',
      maxContribution: 75,
    });
    coState = mustApply(coState, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 11,
      action: 'build',
      buildingType: 'I',
      coInvestors: [{ playerId: 'p3', maxContribution: 75 }],
    });
    const coPrev = previewActions(
      buildPublicState(coState),
      buildPlayerPrivateState(coState, 'p1'),
      { type: 'bank_borrow', playerId: 'p1', amount: 100 },
    );
    assert.equal(coPrev.ok, true);
    if (coPrev.ok) {
      assert.equal(coPrev.projectedBankDebt, 100);
    }
  });

  it('AC17: full 12-year political game replays identically at every settlement checkpoint including after saving and reloading state and bundle', () => {
    const raw = readFileSync(resolve('examples/wave04-fullgame-sample.json'), 'utf8');
    const bundle = deserializeReplayBundle(raw);

    const run1 = replayFromBundle(bundle, undefined, true);
    const run2 = replayFromBundle(bundle, undefined, true);
    assert.equal(run1.snapshots.length, bundle.commands.length + 1);
    assert.equal(serializeGameState(run1.finalState), serializeGameState(run2.finalState));
    assert.equal(run1.finalState.phase, 'game_over');
    assert.equal(run1.finalState.year, 12);
    assert.ok(run1.finalState.finalScoring !== null);

    // Step-by-step live execution with full JSON save/reload at EVERY annual settlement (Years 1-12).
    let live = createGame({
      seed: bundle.seed,
      players: bundle.players,
      ...(bundle.config !== undefined ? { config: bundle.config } : {}),
    });
    let verifiedSettlements = 0;

    for (let i = 0; i < bundle.commands.length; i++) {
      const cmd = bundle.commands[i]!;
      const res = applyCommand(live, cmd);
      assert.equal(res.ok, true, `Command #${i + 1} (${cmd.type}) failed`);
      live = res.state;
      assertStateInvariants(live);

      // Compare every single intermediate state and ledger with replay snapshot.
      assert.equal(serializeGameState(live), serializeGameState(run1.snapshots[i + 1]!));

      if (live.phase === 'phase3_year_complete' || live.phase === 'game_over') {
        verifiedSettlements++;
        const savedJson = serializeGameState(live);
        const reloaded = deserializeGameState(savedJson);
        assertStateInvariants(reloaded);
        assert.deepEqual(reloaded.ledger, run1.snapshots[i + 1]!.ledger);
        assert.equal(serializeGameState(reloaded), savedJson);
        live = reloaded;
      }
    }

    assert.equal(verifiedSettlements, 12);

    // Re-export ReplayBundle from reloaded final state, round-trip through JSON, and verify all snapshots match!
    const exported = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(live)));
    const replayedExport = replayFromBundle(exported, undefined, true);
    assert.equal(replayedExport.snapshots.length, run1.snapshots.length);
    for (let i = 0; i < run1.snapshots.length; i++) {
      assert.equal(
        serializeGameState(replayedExport.snapshots[i]!),
        serializeGameState(run1.snapshots[i]!),
      );
    }

    // Historical Wave 01 "1.0.0" embedded config rejects Wave 04 political/covert commands cleanly.
    const histCfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
    histCfg.schemaVersion = '1.0.0';
    delete histCfg.macro;
    delete histCfg.market;
    for (const cmd of [
      { type: 'resolve_election' },
      { type: 'close_veto_window' },
      { type: 'resolve_covert' },
      { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'audit' } },
    ] as GameCommand[]) {
      assert.throws(
        () =>
          replayFromBundle({
            formatVersion: '1.0.0',
            seed: 'hist-w4',
            configVersion: '2.2.1',
            gddVersion: '2.2.1',
            config: histCfg as unknown as GameConfig,
            players: bundle.players,
            commands: [cmd],
          }),
        ConfigValidationError,
      );
    }
  });
});
