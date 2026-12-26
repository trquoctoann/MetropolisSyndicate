import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  RESERVED_PLAYER_IDS,
  SUPPORTED_CONFIG_SCHEMA_VERSION,
  WAVE01_CONFIG_SCHEMA_VERSION,
  applyCommand,
  assertStateInvariants,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  replayFromBundle,
  resolveMarket,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameCommand,
  type GameState,
  type ReplayBundle,
} from '../engine/index.ts';

function step(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, true, res.ok ? '' : JSON.stringify(res.error));
  assertStateInvariants(res.state);
  return res.state;
}

function createDraftedGame(count = 4, seed = 'w2-r2-reg'): GameState {
  const players = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}` }));
  let state = createGame({ seed, players });
  for (const playerId of state.draftOrder) {
    state = step(state, { type: 'year0_draft_land_timeout', playerId });
  }
  return state;
}

/**
 * Constructs an exact Wave 01 (schemaVersion 1.0.0, no macro or market sections) config object
 * matching the accepted commit 45cd03b exporter shape.
 */
function makeWave01EmbeddedConfig(c1Price: number): Record<string, unknown> {
  const copy = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown>;
  copy.schemaVersion = WAVE01_CONFIG_SCHEMA_VERSION;
  delete copy.macro;
  delete copy.market;
  const buildings = copy.buildings as { C: { listPrices: number[] } };
  buildings.C.listPrices[0] = c1Price;
  return copy;
}

describe('Wave 02 Review 1 Regressions (W2-R1, W2-R2, W2-R3)', () => {
  it('W2-R1: replays Wave 01 embedded-config exports ($300 and $350), preserves rules on re-export, and rejects conflicts or incomplete current configs', () => {
    const sampleRaw = JSON.parse(
      readFileSync(resolve('examples/wave01-sample-replay.json'), 'utf8'),
    ) as ReplayBundle;

    // 1) Historical Wave 01 schema (1.0.0 without macro/market) is rejected for direct live Wave 02 config validation.
    assert.throws(() => validateConfig(makeWave01EmbeddedConfig(300)), ConfigValidationError);

    // 2) Both default ($300) and custom ($350) Wave 01 embedded exports replay cleanly with 16 snapshots and 58 ledger entries.
    for (const price of [300, 350] as const) {
      const wave01Config = makeWave01EmbeddedConfig(price);
      const saved = deserializeReplayBundle(
        JSON.stringify({ ...sampleRaw, config: wave01Config }),
      );

      const restored = replayFromBundle(saved);
      const final = restored.finalState;
      assert.equal(restored.snapshots.length, 16);
      assert.equal(final.year, 2);
      assert.equal(final.phase, 'phase3_after_construction');
      assert.equal(final.ledger.length, 58);
      assert.equal(final.config.schemaVersion, SUPPORTED_CONFIG_SCHEMA_VERSION);
      assert.equal(final.tiles[14]!.building?.cumulativeListCost, price);
      assert.deepEqual(
        ['p1', 'p2', 'p3', 'p4'].map((id) => final.players[id]!.cash),
        [1450, 2050, 1500, 1750 - price],
      );

      // Matching explicit Wave 02 config succeeds and produces identical ledgers across all 16 snapshots.
      const currentMatching = structuredClone(DEFAULT_CONFIG) as unknown as {
        buildings: { C: { listPrices: number[] } };
      };
      currentMatching.buildings.C.listPrices[0] = price;
      const validatedMatching = validateConfig(currentMatching);
      const control = replayFromBundle(sampleRaw, validatedMatching);
      const explicitMatch = replayFromBundle(saved, validatedMatching);
      assert.deepEqual(
        restored.snapshots.map((s) => s.ledger),
        control.snapshots.map((s) => s.ledger),
      );
      assert.equal(
        serializeGameState(explicitMatch.finalState),
        serializeGameState(restored.finalState),
      );

      // Re-exporting produces a current schema 1.1.0 bundle that replays identically.
      const reExported = deserializeReplayBundle(
        serializeReplayBundle(createReplayBundle(final)),
      );
      assert.equal(reExported.config?.schemaVersion, SUPPORTED_CONFIG_SCHEMA_VERSION);
      assert.equal(
        serializeGameState(replayFromBundle(reExported).finalState),
        serializeGameState(final),
      );

      // Conflicting explicit price must be rejected before running commands.
      const conflicting = structuredClone(DEFAULT_CONFIG) as unknown as {
        buildings: { C: { listPrices: number[] } };
      };
      conflicting.buildings.C.listPrices[0] = price + 50;
      assert.throws(
        () => replayFromBundle(saved, validateConfig(conflicting)),
        /Config mismatch/i,
      );
    }

    // 3) Historical 1.0.0 schema must be rejected if the bundle contains any market command or partial market/macro keys.
    const wave01WithMarketCmd = deserializeReplayBundle(
      JSON.stringify({
        ...sampleRaw,
        config: makeWave01EmbeddedConfig(300),
        commands: [...sampleRaw.commands, { type: 'resolve_market' }],
      }),
    );
    assert.throws(() => replayFromBundle(wave01WithMarketCmd), ConfigValidationError);

    const partialMacroOnly = makeWave01EmbeddedConfig(300);
    partialMacroOnly.macro = structuredClone(DEFAULT_CONFIG.macro);
    assert.throws(
      () =>
        replayFromBundle(
          deserializeReplayBundle(JSON.stringify({ ...sampleRaw, config: partialMacroOnly })),
        ),
      ConfigValidationError,
    );

    // 4) Current Wave 02 schema (1.1.0) rejects missing macro, missing market, or both on BOTH market and construction replays.
    const marketBundle = deserializeReplayBundle(
      serializeReplayBundle(
        createReplayBundle(step(createDraftedGame(), { type: 'resolve_year_through_market' })),
      ),
    );
    const constructionBundle = deserializeReplayBundle(
      serializeReplayBundle(
        createReplayBundle(
          step(createDraftedGame(), { type: 'resolve_year_through_construction' }),
        ),
      ),
    );
    for (const sourceBundle of [marketBundle, constructionBundle]) {
      for (const keys of [['macro'], ['market'], ['macro', 'market']] as const) {
        const broken = structuredClone(sourceBundle) as unknown as {
          config: Record<string, unknown>;
        };
        for (const k of keys) delete broken.config[k];
        assert.throws(
          () => replayFromBundle(broken as unknown as ReplayBundle),
          ConfigValidationError,
        );
      }
    }
  });

  it('W2-R2: prevents skipping market settlement in a market game across combined and staged paths while keeping Wave 01 construction-only path intact', () => {
    // 1) Market game: Year 1 settles Park P1 via combined resolve_year_through_market, advances to Year 2.
    let s = createDraftedGame(4, 'w2-review');
    const owner = s.draftOrder[0]!;
    s = step(s, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'P',
    });
    s = step(step(s, { type: 'resolve_year_through_market' }), { type: 'advance_next_year' });
    assert.equal(s.year, 2);
    assert.equal(s.lastMarketReport?.year, 1);

    // Combined construction shortcut in Year 2 cannot advance without resolve_market!
    const afterCombinedConst = step(s, { type: 'resolve_year_through_construction' });
    const beforeCombined = serializeGameState(afterCombinedConst);
    const earlyCombined = applyCommand(afterCombinedConst, { type: 'advance_next_year' });
    assert.equal(earlyCombined.ok, false);
    if (!earlyCombined.ok) {
      assert.equal(earlyCombined.error.code, 'MARKET_SETTLEMENT_REQUIRED');
    }
    assert.equal(earlyCombined.state, afterCombinedConst);
    assert.equal(serializeGameState(earlyCombined.state), beforeCombined);

    // Staged path (resolve_auction -> resolve_construction) also blocks early advance, then succeeds after resolve_market!
    const afterStagedConst = step(
      step(s, { type: 'resolve_auction' }),
      { type: 'resolve_construction' },
    );
    const earlyStaged = applyCommand(afterStagedConst, { type: 'advance_next_year' });
    assert.equal(earlyStaged.ok, false);
    if (!earlyStaged.ok) {
      assert.equal(earlyStaged.error.code, 'MARKET_SETTLEMENT_REQUIRED');
    }
    assert.equal(earlyStaged.state, afterStagedConst);

    // Completing Year 2 market settlement, advancing, and settling Year 3 yields exact 3-year totals ($1,990, 75 Prestige, [-20,-20,-20]).
    const y2Settled = step(afterStagedConst, { type: 'resolve_market' });
    assert.equal(y2Settled.lastMarketReport?.year, 2);
    const y3Settled = step(
      step(y2Settled, { type: 'advance_next_year' }),
      { type: 'resolve_year_through_market' },
    );
    assert.equal(y3Settled.players[owner]!.cash, 1990);
    assert.equal(y3Settled.players[owner]!.prestige, 75);
    assert.deepEqual(y3Settled.tiles[1]!.building?.profitHistory, [-20, -20, -20]);

    const replayed = replayFromBundle(
      deserializeReplayBundle(serializeReplayBundle(createReplayBundle(y3Settled))),
    ).finalState;
    assert.equal(serializeGameState(replayed), serializeGameState(y3Settled));

    // Tampered replay attempting to skip Year 2 market settlement fails with MARKET_SETTLEMENT_REQUIRED.
    const badBundle = createReplayBundle(afterCombinedConst);
    const tampered = {
      ...badBundle,
      commands: [...badBundle.commands, { type: 'advance_next_year' as const }],
    };
    assert.throws(() => replayFromBundle(tampered), /MARKET_SETTLEMENT_REQUIRED/);

    // Corrupted state with skipped report year fails assertStateInvariants directly.
    assert.throws(
      () => assertStateInvariants({ ...y3Settled, year: 3, phase: 'phase2_negotiation', lastMarketReport: s.lastMarketReport }),
      /Inconsistent lastMarketReport\.year/,
    );

    // 2) Pure Wave 01 construction-only game (never settled a market) still advances cleanly across years.
    let w1 = createDraftedGame(4, 'w2-r2-w1-only');
    w1 = step(step(w1, { type: 'resolve_year_through_construction' }), { type: 'advance_next_year' });
    w1 = step(step(w1, { type: 'resolve_year_through_construction' }), { type: 'advance_next_year' });
    assert.equal(w1.year, 3);
    assert.equal(w1.lastMarketReport, null);
  });

  it('W2-R3: Rational values in previews and shared constants (DEFAULT_CONFIG, RESERVED_PLAYER_IDS) are frozen and isolated across games', () => {
    const start = createDraftedGame(4, 'w2-r3-game');
    const owner = start.draftOrder[0]!;
    const game = step(
      step(start, {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'build',
        buildingType: 'I',
      }),
      { type: 'resolve_year_through_market' },
    );
    const saved = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(game)));
    const snapshotBefore = serializeGameState(game);

    // Attempt JS Reflect.set writes on Rational values from an unrelated 6-player preview.
    const preview = resolveMarket(createDraftedGame(6, 'w2-r3-unrelated'));
    assert.equal(Reflect.set(preview.districts.Q2.goodsFactor, 'n', 0n), false);
    assert.equal(Reflect.set(preview.districts.Q2.laborFactor, 'n', 0n), false);
    assert.equal(Reflect.set(preview.districts.Q2.sellThrough, 'n', 99n), false);
    assert.equal(Reflect.set(preview.cityDesignCapacity, 'n', 999n), false);
    assert.equal(Reflect.set(preview.antitrust.players.p0!.ownedRevenue, 'n', 999n), false);
    assert.equal(preview.districts.Q2.goodsFactor.n, 1n);
    assert.equal(preview.districts.Q2.sellThrough.n, 0n);

    // Verify prior live state and fresh replay are completely unaffected.
    assert.equal(serializeGameState(game), snapshotBefore);
    const replayed = replayFromBundle(saved).finalState;
    assert.equal(replayed.lastMarketReport!.cityEconomicRevenue, 144);
    assert.equal(replayed.lastMarketReport!.tiles[1]!.profitP, 114);
    assert.equal(replayed.players[owner]!.cash, 2164);

    // Verify DEFAULT_CONFIG and RESERVED_PLAYER_IDS are also frozen against accidental JS mutation.
    assert.equal(Reflect.set(DEFAULT_CONFIG.buildings.C.listPrices, 0, 999), false);
    assert.equal(DEFAULT_CONFIG.buildings.C.listPrices[0], 300);
    assert.equal(Object.isFrozen(RESERVED_PLAYER_IDS), true);
  });
});
