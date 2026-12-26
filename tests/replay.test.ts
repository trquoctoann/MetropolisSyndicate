import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
} from '../engine/index.ts';
import { loadConfigFromFile, loadReplayBundleFromFile } from '../node/load-config.ts';

describe('Replay Determinism, Serialization & Ledger Reconciliation', () => {
  it('replays sample bundle deterministically step-by-step and matches across JSON round-trips', () => {
    const config = loadConfigFromFile(resolve('config/default-v2.2.1.json'));
    const bundle = loadReplayBundleFromFile(resolve('examples/wave01-sample-replay.json'));

    const run1 = replayFromBundle(bundle, config, true);
    const run2 = replayFromBundle(bundle, config, true);

    // Every intermediate snapshot (not just the final state!) must match identically.
    assert.equal(run1.snapshots.length, bundle.commands.length + 1);
    assert.equal(run1.snapshots.length, run2.snapshots.length);
    for (let i = 0; i < run1.snapshots.length; i++) {
      assert.equal(
        serializeGameState(run1.snapshots[i]!),
        serializeGameState(run2.snapshots[i]!),
        `Snapshot mismatch at step ${i}`,
      );
    }

    // Export bundle from finalState -> serialize -> deserialize -> replay -> byte-identical final state.
    const exportedBundle = createReplayBundle(run1.finalState);
    const reparsedBundle = deserializeReplayBundle(serializeReplayBundle(exportedBundle));
    const run3 = replayFromBundle(reparsedBundle, config, true);
    assert.equal(
      serializeGameState(run3.finalState),
      serializeGameState(run1.finalState),
    );

    // State JSON round-trip preserves exact bigint Rational inside yearStartSnapshot.
    const roundTrippedState = deserializeGameState(serializeGameState(run1.finalState));
    assert.deepEqual(roundTrippedState, run1.finalState);
    assert.equal(typeof roundTrippedState.yearStartSnapshot!.players.p1!.netWorth.n, 'bigint');
    assertStateInvariants(roundTrippedState, config);
  });

  it('reconciles every player cash & lockedCash balance strictly from ledger entries', () => {
    const config = DEFAULT_CONFIG;
    const bundle = loadReplayBundleFromFile(resolve('examples/wave01-sample-replay.json'));
    const { finalState } = replayFromBundle(bundle, config, true);

    assert.ok(finalState.ledger.length >= 50);

    for (const playerId of finalState.playerOrder) {
      const player = finalState.players[playerId]!;
      const cashDeltas = finalState.ledger
        .filter((e) => e.playerId === playerId)
        .reduce((acc, e) => acc + e.cashDelta, 0);
      const lockedDeltas = finalState.ledger
        .filter((e) => e.playerId === playerId)
        .reduce((acc, e) => acc + e.lockedCashDelta, 0);

      assert.equal(config.players.initialCash + cashDeltas, player.cash);
      assert.equal(lockedDeltas, player.lockedCash);
      assert.equal(player.lockedCash, 0);
    }

    // Verify key expected sample outcomes:
    // Tile 9 was built I1 in Year 1 ($150) and upgraded I1->I2 in Year 2 ($100, cumulative $250).
    assert.equal(finalState.tiles[9]!.building?.type, 'I');
    assert.equal(finalState.tiles[9]!.building?.level, 2);
    assert.equal(finalState.tiles[9]!.building?.cumulativeListCost, 250);
    // Tile 10 was won in Year 1 by p1 on tie-break against p4; p4 won backup tile 14 in Round 2.
    assert.equal(finalState.tiles[10]!.ownerCEO, 'p1');
    assert.equal(finalState.tiles[14]!.ownerCEO, 'p4');
    assert.equal(finalState.tiles[14]!.building?.type, 'C');
    // Tile 13 (p1's skipped backup) remains unowned!
    assert.equal(finalState.tiles[13]!.totalShares, 0);
    // Hub 12 owned by p3.
    assert.equal(finalState.tiles[12]!.ownerCEO, 'p3');
  });

  it('rejected commands do not pollute commandLog or ledger and leave replay identical', () => {
    const players = [
      { id: 'p1', name: 'An' },
      { id: 'p2', name: 'Binh' },
      { id: 'p3', name: 'Chi' },
      { id: 'p4', name: 'Dung' },
    ] as const;

    let state = createGame({ seed: 'clean-reject-replay', players });
    const bad = applyCommand(state, {
      type: 'year0_draft_land',
      playerId: state.draftOrder[0]!,
      tileIndex: 4, // Hub forbidden in Year 0
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.state.commandLog.length, 0);
    assert.equal(bad.state.ledger.length, state.ledger.length);

    for (const pid of state.draftOrder) {
      state = applyCommand(state, { type: 'year0_draft_land_timeout', playerId: pid }).state;
    }
    const replayed = replayFromBundle(createReplayBundle(state), DEFAULT_CONFIG, true);
    assert.equal(serializeGameState(replayed.finalState), serializeGameState(state));
  });

  it('rejects replay bundles with mismatched configVersion or formatVersion', () => {
    const bundle = loadReplayBundleFromFile(resolve('examples/wave01-sample-replay.json'));
    assert.throws(
      () => replayFromBundle({ ...bundle, configVersion: '9.9.9' }, DEFAULT_CONFIG),
      /Config version mismatch/,
    );
    assert.throws(
      () => replayFromBundle({ ...bundle, formatVersion: '2.0.0' }, DEFAULT_CONFIG),
      /Unsupported replay formatVersion/,
    );
  });
});
