import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';
import { loadReplayBundleFromFile } from '../node/load-config.ts';

function customPriceConfig(c1Price = 350, configVersion = 'price-350'): GameConfig {
  const raw = structuredClone(DEFAULT_CONFIG) as unknown as {
    configVersion: string;
    buildings: { C: { listPrices: number[] } };
  };
  raw.configVersion = configVersion;
  raw.buildings.C.listPrices[0] = c1Price;
  return validateConfig(raw);
}

function step(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, true, res.ok ? '' : JSON.stringify(res.error));
  assertStateInvariants(res.state);
  return res.state;
}

describe('Wave 01 Review 3 Regressions (R8 - R9)', () => {
  it('R8a: exported replay preserves custom rules under the default version when playback omits config, and rejects conflicting DEFAULT_CONFIG', () => {
    const customDefaultVersion = customPriceConfig(350, DEFAULT_CONFIG.configVersion);
    const players = ['p0', 'p1', 'p2', 'p3'].map((id, i) => ({ id, name: `Player ${i}` }));
    let state = createGame({ seed: 'review-02', players, config: customDefaultVersion });
    for (const playerId of state.draftOrder) {
      state = step(state, { type: 'year0_draft_land_timeout', playerId });
    }
    const owner = state.draftOrder[0]!;
    state = step(state, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
    });
    const live = step(state, { type: 'resolve_year_through_construction' });

    assert.equal(live.players[owner]!.cash, 1850);
    assert.equal(live.tiles[1]!.totalShares, 18167);
    assert.equal(live.tiles[1]!.building?.cumulativeListCost, 350);

    const reloaded = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(live)));

    // 1) Omitting config during playback uses the embedded $350 rules faithfully.
    const replayedDefaultArg = replayFromBundle(reloaded, undefined, true).finalState;
    assert.equal(serializeGameState(replayedDefaultArg), serializeGameState(live));
    assert.deepEqual(replayedDefaultArg.ledger, live.ledger);

    // 2) Explicitly passing matching customDefaultVersion succeeds identically.
    const replayedMatching = replayFromBundle(reloaded, customDefaultVersion, true).finalState;
    assert.equal(serializeGameState(replayedMatching), serializeGameState(live));

    // 3) Explicitly passing DEFAULT_CONFIG ($300 C1 under same version '2.2.1') is rejected before running commands.
    assert.throws(
      () => replayFromBundle(reloaded, DEFAULT_CONFIG, true),
      /Config mismatch/i,
    );
  });

  it('R8b: mutating caller config after export or mutating exported bundle.config cannot reprice replay or live state', () => {
    const input = customPriceConfig(350, 'price-350') as unknown as {
      buildings: { C: { listPrices: number[] } };
    };
    const players = ['p0', 'p1', 'p2', 'p3'].map((id, i) => ({ id, name: `Player ${i}` }));
    let state = createGame({
      seed: 'review-02',
      players,
      config: input as unknown as GameConfig,
    });
    for (const playerId of state.draftOrder) {
      state = step(state, { type: 'year0_draft_land_timeout', playerId });
    }
    const owner = state.draftOrder[0]!;
    state = step(state, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
    });
    const live = step(state, { type: 'resolve_year_through_construction' });

    const exported = createReplayBundle(live);
    const savedJson = serializeReplayBundle(exported);

    // Mutate caller's original config to $400 after export.
    input.buildings.C.listPrices[0] = 400;
    assert.equal(serializeReplayBundle(createReplayBundle(live)), savedJson);

    // Passing mutated $400 config against saved $350 bundle must throw before executing any command.
    assert.throws(
      () =>
        replayFromBundle(
          deserializeReplayBundle(savedJson),
          input as unknown as GameConfig,
          true,
        ),
      /Config mismatch/i,
    );

    // Mutating exported.config must not mutate live.config.
    (exported.config as unknown as { buildings: { C: { listPrices: number[] } } }).buildings.C.listPrices[0] = 450;
    assert.equal(live.config.buildings.C.listPrices[0], 350);
    assert.equal(serializeReplayBundle(createReplayBundle(live)), savedJson);

    // Legacy sample bundle without embedded config remains playable with DEFAULT_CONFIG.
    const sample = loadReplayBundleFromFile(resolve('examples/wave01-sample-replay.json'));
    assert.equal(sample.config, undefined);
    const sampleRun = replayFromBundle(sample, DEFAULT_CONFIG, true);
    assert.equal(sampleRun.finalState.year, 2);
  });

  it('R9: player IDs matching Object.prototype method names complete draft, auction, co-funded construction, and replay cleanly', () => {
    for (const specialId of ['toString', 'valueOf', 'hasOwnProperty'] as const) {
      const players = [specialId, 'p1', 'p2', 'p3'].map((id, i) => ({
        id,
        name: `Player ${i}`,
      }));

      let state = createGame({ seed: 'review-02', players });
      for (const playerId of state.draftOrder) {
        state = step(state, { type: 'year0_draft_land_timeout', playerId });
      }
      assert.equal(state.year, 1);
      assert.equal(state.phase, 'phase2_negotiation');

      // Exercise sealed bid, co-investment approval, construction, dilution, and Year 2 autoFundLimit
      // with the specialId player participating as both bidder and co-investor!
      const owner = state.draftOrder[0]!;
      assert.notEqual(owner, specialId);

      state = step(state, {
        type: 'submit_sealed_bid',
        playerId: specialId,
        primaryTile: 9,
        primaryBid: 400,
      });
      state = step(state, {
        type: 'approve_co_investment',
        playerId: specialId,
        orderingPlayerId: owner,
        tileIndex: 1,
        action: 'build',
        buildingType: 'C',
        maxContribution: 300,
      });
      state = step(state, {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'build',
        buildingType: 'C',
        coInvestors: [{ playerId: specialId, maxContribution: 300 }],
      });
      state = step(state, { type: 'resolve_year_through_construction' });
      assert.equal(state.tiles[9]!.ownerCEO, specialId);
      assert.equal(state.tiles[1]!.shares[specialId], 7000);

      state = step(state, { type: 'advance_next_year' });
      state = step(state, {
        type: 'set_auto_fund_limit',
        playerId: specialId,
        limit: 200,
      });
      state = step(state, {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'upgrade',
      });
      const live = step(state, { type: 'resolve_year_through_construction' });

      assert.equal(live.tiles[1]!.shares[owner], 12754);
      assert.equal(live.tiles[1]!.shares[specialId], 8913);

      // Full JSON replay matches live state and ledger byte-for-byte.
      const reloaded = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(live)));
      const replayed = replayFromBundle(reloaded, undefined, true).finalState;
      assert.equal(serializeGameState(replayed), serializeGameState(live));
      assert.deepEqual(replayed.ledger, live.ledger);
    }
  });
});
