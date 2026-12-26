import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  createGame,
  getCurrentDraftPlayer,
  type CommandResult,
} from '../engine/index.ts';

function expectRejected(res: CommandResult, expectedCode: string): void {
  assert.equal(res.ok, false);
  if (res.ok) throw new Error('Expected rejection');
  assert.equal(res.error.code, expectedCode);
}

const PLAYERS_4 = [
  { id: 'p1', name: 'An' },
  { id: 'p2', name: 'Binh' },
  { id: 'p3', name: 'Chi' },
  { id: 'p4', name: 'Dung' },
] as const;

describe('Year 0 Land Draft (Q1/Q2 + Timeout + Rejections)', () => {
  it('completes Year 0 draft in seeded order, charges exact basePrice, grants 10,000 shares, and starts Year 1', () => {
    let state = createGame({ seed: 'draft-4p-seed', players: PLAYERS_4 });
    const [d0, d1, d2, d3] = state.draftOrder as [string, string, string, string];
    const picks = [
      { playerId: d0, tileIndex: 1, expectedPrice: 300 },
      { playerId: d1, tileIndex: 9, expectedPrice: 400 },
      { playerId: d2, tileIndex: 5, expectedPrice: 300 },
      { playerId: d3, tileIndex: 15, expectedPrice: 400 },
    ];

    for (const pick of picks) {
      assert.equal(getCurrentDraftPlayer(state), pick.playerId);
      const res = applyCommand(state, {
        type: 'year0_draft_land',
        playerId: pick.playerId,
        tileIndex: pick.tileIndex,
      });
      assert.equal(res.ok, true);
      state = res.state;
      assertStateInvariants(state, DEFAULT_CONFIG);

      const tile = state.tiles[pick.tileIndex]!;
      assert.equal(tile.totalShares, 10000);
      assert.equal(tile.shares[pick.playerId], 10000);
      assert.equal(tile.ownerCEO, pick.playerId);
      assert.equal(tile.actingCEO, pick.playerId);
      assert.equal(tile.acquiredYear, 0);
      assert.equal(state.players[pick.playerId]!.cash, 2500 - pick.expectedPrice);
    }

    assert.equal(state.year, 1);
    assert.equal(state.phase, 'phase2_negotiation');
    assert.deepEqual(state.tieOrder, state.draftOrder);
    assert.notEqual(state.yearStartSnapshot, null);
    assert.equal(state.yearStartSnapshot!.year, 1);
    for (const p of PLAYERS_4) {
      assert.equal(state.yearStartSnapshot!.players[p.id]!.netWorthFloor, 2500);
    }
  });

  it('timeout picks the lowest-index unowned Q1/Q2 buildable tile and skips Hub 4', () => {
    let state = createGame({ seed: 'draft-timeout-seed', players: PLAYERS_4 });
    const [d0, d1, d2, d3] = state.draftOrder as [string, string, string, string];

    // First 3 players take tiles 1, 2, 3. Tile 4 is Hub Q1!
    for (const [playerId, tileIndex] of [
      [d0, 1],
      [d1, 2],
      [d2, 3],
    ] as const) {
      const res = applyCommand(state, { type: 'year0_draft_land', playerId, tileIndex });
      assert.equal(res.ok, true);
      state = res.state;
    }

    // 4th player times out -> MUST pick tile 5 (NOT hub 4!).
    const timeoutRes = applyCommand(state, {
      type: 'year0_draft_land_timeout',
      playerId: d3,
    });
    assert.equal(timeoutRes.ok, true);
    state = timeoutRes.state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    assert.equal(state.tiles[4]!.totalShares, 0);
    assert.equal(state.tiles[5]!.ownerCEO, d3);
    assert.equal(state.tiles[5]!.shares[d3], 10000);
    assert.equal(state.players[d3]!.cash, 2200);
    assert.equal(state.year, 1);
  });

  it('rejects illegal Year 0 draft commands without mutating cash, shares, or turn cursor', () => {
    const initial = createGame({ seed: 'draft-reject-seed', players: PLAYERS_4 });
    const [d0, d1] = initial.draftOrder as [string, string];

    // Wrong turn player
    const wrongTurn = applyCommand(initial, {
      type: 'year0_draft_land',
      playerId: d1,
      tileIndex: 1,
    });
    expectRejected(wrongTurn, 'NOT_YOUR_TURN');
    assert.equal(wrongTurn.state, initial);

    // Hub tile (4 and 12) forbidden in Year 0
    for (const hubIdx of [4, 12]) {
      const hubRes = applyCommand(initial, {
        type: 'year0_draft_land',
        playerId: d0,
        tileIndex: hubIdx,
      });
      expectRejected(hubRes, 'HUB_NOT_DRAFTABLE');
      assert.equal(hubRes.state, initial);
    }

    // Corner tile and Q3/Q4 tiles forbidden in Year 0
    for (const badIdx of [0, 8, 17, 25]) {
      const badRes = applyCommand(initial, {
        type: 'year0_draft_land',
        playerId: d0,
        tileIndex: badIdx,
      });
      expectRejected(badRes, 'TILE_NOT_DRAFTABLE');
      assert.equal(badRes.state, initial);
    }

    // Valid pick by d0 on tile 1, then d1 tries to take already-owned tile 1
    const afterD0 = applyCommand(initial, {
      type: 'year0_draft_land',
      playerId: d0,
      tileIndex: 1,
    });
    assert.equal(afterD0.ok, true);

    const dupTile = applyCommand(afterD0.state, {
      type: 'year0_draft_land',
      playerId: d1,
      tileIndex: 1,
    });
    expectRejected(dupTile, 'TILE_ALREADY_OWNED');
    assert.equal(dupTile.state, afterD0.state);
  });

  it('supports 5 and 6-player Year 0 drafts cleanly', () => {
    for (const count of [5, 6] as const) {
      const players = Array.from({ length: count }, (_, i) => ({
        id: `p${i + 1}`,
        name: `P${i + 1}`,
      }));
      let state = createGame({ seed: `draft-${count}p`, players });
      for (const pid of state.draftOrder) {
        const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId: pid });
        assert.equal(res.ok, true);
        state = res.state;
      }
      assert.equal(state.year, 1);
      assert.equal(state.phase, 'phase2_negotiation');
      assertStateInvariants(state, DEFAULT_CONFIG);
      // Lowest 5 or 6 Q1/Q2 buildable tiles are [1, 2, 3, 5, 6] (+ 7 for 6p), skipping Hub 4!
      assert.equal(state.tiles[4]!.totalShares, 0);
      assert.equal(state.tiles[6]!.totalShares, 10000);
      if (count === 6) {
        assert.equal(state.tiles[7]!.totalShares, 10000);
      }
    }
  });
});
