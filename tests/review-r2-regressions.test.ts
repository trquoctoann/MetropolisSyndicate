import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  computeInvitedContributions,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameConfig,
  type GameState,
  type TileState,
} from '../engine/index.ts';

function makePriceTestConfig(overrides?: {
  readonly configVersion?: string;
  readonly gddVersion?: string;
  readonly c1Price?: number;
}): GameConfig {
  const raw = structuredClone(DEFAULT_CONFIG) as unknown as {
    configVersion: string;
    gddVersion: string;
    buildings: { C: { listPrices: number[] } };
  };
  raw.configVersion = overrides?.configVersion ?? 'wave01-price-test';
  raw.gddVersion = overrides?.gddVersion ?? DEFAULT_CONFIG.gddVersion;
  raw.buildings.C.listPrices[0] = overrides?.c1Price ?? 350;
  return validateConfig(raw);
}

function setupDraftedGame(
  seed = 'review-02',
  config: GameConfig = DEFAULT_CONFIG,
  playerIds: readonly string[] = ['p0', 'p1', 'p2', 'p3'],
): GameState {
  const players = playerIds.map((id, i) => ({ id, name: `Player ${i}` }));
  let state = createGame({ seed, players, config });
  for (const playerId of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId }, config);
    assert.equal(res.ok, true);
    state = res.state;
  }
  assertStateInvariants(state, config);
  return state;
}

describe('Wave 01 Review 2 Regressions (R6 - R7)', () => {
  it('R6a: omitting config on a custom-priced game uses the game bound config and matches JSON replay', () => {
    const customCfg = makePriceTestConfig();
    const start = setupDraftedGame('review-02', customCfg);
    const owner = start.draftOrder[0]!;

    // Submit build WITHOUT passing config argument -> must use start.config ($350 C1)!
    const submit = applyCommand(start, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
    });
    assert.equal(submit.ok, true);
    assert.equal(submit.state.players[owner]!.lockedCash, 350);

    // Resolve WITHOUT passing config argument as well -> settles at $350 and 18,167 shares.
    const resolved = applyCommand(submit.state, { type: 'resolve_year_through_construction' });
    assert.equal(resolved.ok, true);
    const live = resolved.state;
    assertStateInvariants(live);
    assertStateInvariants(live, customCfg);

    assert.equal(live.players[owner]!.cash, 1850);
    assert.equal(live.tiles[1]!.totalShares, 18167);
    assert.equal(live.tiles[1]!.building?.cumulativeListCost, 350);

    // JSON replay with customCfg matches live state and ledger identically.
    const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(live)));
    const replayed = replayFromBundle(bundle, customCfg, true).finalState;
    assert.equal(serializeGameState(replayed), serializeGameState(live));
    assert.deepEqual(replayed.ledger, live.ledger);
  });

  it('R6b: rejects explicitly conflicting configVersion, gddVersion, or same-version modified rules at submission and settlement', () => {
    const defaultStart = setupDraftedGame('review-02', DEFAULT_CONFIG);
    const owner = defaultStart.draftOrder[0]!;
    const buildCmd = {
      type: 'submit_construction' as const,
      playerId: owner,
      tileIndex: 1,
      action: 'build' as const,
      buildingType: 'C' as const,
    };
    const settleCmd = { type: 'resolve_year_through_construction' as const };

    const customVersionCfg = makePriceTestConfig({ configVersion: 'wave01-price-test', c1Price: 350 });
    const customGddCfg = makePriceTestConfig({
      configVersion: DEFAULT_CONFIG.configVersion,
      gddVersion: '2.1.0',
      c1Price: 300,
    });
    const sameVersionTamperedCfg = makePriceTestConfig({
      configVersion: DEFAULT_CONFIG.configVersion,
      gddVersion: DEFAULT_CONFIG.gddVersion,
      c1Price: 350,
    });

    // 1) Reject conflicting configs at submission without mutating state, cash, holds, AP, ledger, or log.
    for (const [badCfg, expectedCode] of [
      [customVersionCfg, 'CONFIG_VERSION_MISMATCH'],
      [customGddCfg, 'GDD_VERSION_MISMATCH'],
      [sameVersionTamperedCfg, 'CONFIG_MISMATCH'],
    ] as const) {
      const before = serializeGameState(defaultStart);
      const res = applyCommand(defaultStart, buildCmd, badCfg);
      assert.equal(res.ok, false);
      if (res.ok) throw new Error('Expected config mismatch rejection');
      assert.equal(res.error.code, expectedCode);
      assert.equal(res.state, defaultStart);
      assert.equal(serializeGameState(res.state), before);
    }

    // 2) Submit valid $300 build under DEFAULT_CONFIG, then reject conflicting configs at settlement.
    const pendingRes = applyCommand(defaultStart, buildCmd, DEFAULT_CONFIG);
    assert.equal(pendingRes.ok, true);
    const pending = pendingRes.state;
    const pendingBefore = serializeGameState(pending);

    for (const [badCfg, expectedCode] of [
      [customVersionCfg, 'CONFIG_VERSION_MISMATCH'],
      [customGddCfg, 'GDD_VERSION_MISMATCH'],
      [sameVersionTamperedCfg, 'CONFIG_MISMATCH'],
    ] as const) {
      const res = applyCommand(pending, settleCmd, badCfg);
      assert.equal(res.ok, false);
      if (res.ok) throw new Error('Expected settlement config mismatch rejection');
      assert.equal(res.error.code, expectedCode);
      assert.equal(res.state, pending);
      assert.equal(serializeGameState(res.state), pendingBefore);
    }

    // 3) Settling with matching DEFAULT_CONFIG produces consistent $300 result and exact replay.
    const settledRes = applyCommand(pending, settleCmd, DEFAULT_CONFIG);
    assert.equal(settledRes.ok, true);
    const live = settledRes.state;
    assertStateInvariants(live, DEFAULT_CONFIG);
    assert.equal(live.players[owner]!.cash, 1900);
    assert.equal(live.tiles[1]!.totalShares, 17000);
    assert.equal(live.tiles[1]!.building?.cumulativeListCost, 300);

    const replayed = replayFromBundle(
      deserializeReplayBundle(serializeReplayBundle(createReplayBundle(live))),
      DEFAULT_CONFIG,
      true,
    ).finalState;
    assert.equal(serializeGameState(replayed), serializeGameState(live));
    assert.deepEqual(replayed.ledger, live.ledger);
  });

  it('R6c: mutating the caller config object after createGame cannot alter the bound game config', () => {
    const mutableCfg = structuredClone(DEFAULT_CONFIG) as unknown as {
      configVersion: string;
      buildings: { C: { listPrices: number[] } };
    };
    mutableCfg.configVersion = 'wave01-detached-cfg';
    mutableCfg.buildings.C.listPrices[0] = 350;

    const validatedCfg = validateConfig(mutableCfg);
    const start = setupDraftedGame('review-02', validatedCfg);

    // Mutate raw source object after createGame.
    mutableCfg.buildings.C.listPrices[0] = 450;

    const owner = start.draftOrder[0]!;
    const live = applyCommand(
      applyCommand(start, {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'build',
        buildingType: 'C',
      }).state,
      { type: 'resolve_year_through_construction' },
    ).state;
    assertStateInvariants(live);
    assert.equal(live.players[owner]!.cash, 1850);
    assert.equal(live.tiles[1]!.building?.cumulativeListCost, 350);
  });

  it('R7: reserves __BANK__ (and prototype keys) at registration & replay, while keeping Hamilton Bank keys disjoint', () => {
    // 1) Reject __BANK__ and prototype keys at createGame.
    for (const reservedId of ['__BANK__', '__proto__', 'constructor', 'prototype'] as const) {
      const players = [reservedId, 'p1', 'p2', 'p3'].map((id, i) => ({ id, name: `Player ${i}` }));
      assert.throws(
        () => createGame({ seed: 'review-02', players }),
        /reserved|bank/i,
      );
    }

    // 2) Reject __BANK__ inside replayFromBundle before running commands.
    const validSample = setupDraftedGame('review-02');
    const badBundle = {
      ...createReplayBundle(validSample),
      players: [
        { id: '__BANK__', name: 'Player 0' },
        { id: 'p1', name: 'Player 1' },
        { id: 'p2', name: 'Player 2' },
        { id: 'p3', name: 'Player 3' },
      ],
    };
    assert.throws(() => replayFromBundle(badBundle, DEFAULT_CONFIG, true), /reserved|bank/i);

    // 3) Ordinary-ID two-year co-investment + autoFundLimit control matches expected accounting & replay.
    let s = setupDraftedGame('review-02', DEFAULT_CONFIG, ['participant', 'p1', 'p2', 'p3']);
    const owner = s.draftOrder[0]!;
    assert.equal(owner, 'p3');
    s = applyCommand(s, {
      type: 'approve_co_investment',
      playerId: 'participant',
      orderingPlayerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
      maxContribution: 300,
    }).state;
    s = applyCommand(s, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
      coInvestors: [{ playerId: 'participant', maxContribution: 300 }],
    }).state;
    s = applyCommand(s, { type: 'resolve_year_through_construction' }).state;
    s = applyCommand(s, { type: 'advance_next_year' }).state;
    assert.equal(s.tiles[1]!.bankShares, 0);
    assert.equal(s.tiles[1]!.shares.participant, 7000);

    const y2Start = applyCommand(s, {
      type: 'set_auto_fund_limit',
      playerId: 'participant',
      limit: 200,
    }).state;
    const y2Pending = applyCommand(y2Start, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'upgrade',
    }).state;
    const y2End = applyCommand(y2Pending, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(y2End);

    assert.equal(y2Start.players[owner]!.cash - y2End.players[owner]!.cash, 118);
    assert.equal(y2Start.players.participant!.cash - y2End.players.participant!.cash, 82);
    assert.equal(y2End.tiles[1]!.shares[owner], 12754);
    assert.equal(y2End.tiles[1]!.shares.participant, 8913);

    const replayed = replayFromBundle(
      deserializeReplayBundle(serializeReplayBundle(createReplayBundle(y2End))),
      DEFAULT_CONFIG,
      true,
    ).finalState;
    assert.equal(serializeGameState(replayed), serializeGameState(y2End));

    // 4) Direct defense-in-depth proof: computeInvitedContributions uses disjoint internal keys,
    // so even synthetic player IDs '__BANK__', 'BANK', or 'P:BANK' cannot collide with real bankShares.
    const syntheticTile: TileState = {
      ...y2End.tiles[1]!,
      shares: { __BANK__: 4000, BANK: 2000, 'P:BANK': 1000 },
      bankShares: 3000,
      totalShares: 10000,
    };
    const invites = computeInvitedContributions(syntheticTile, 200, ['__BANK__', 'BANK', 'P:BANK']);
    assert.equal(invites.bankUnfundedShare, 60);
    assert.deepEqual(invites.playerInvites, {
      __BANK__: 80,
      BANK: 40,
      'P:BANK': 20,
    });
  });

  it('Co-investor approval maxContribution acts as a single-use ceiling (smaller hold succeeds and consumes approval)', () => {
    let state = setupDraftedGame('review-02');
    const [ceo, investor] = state.draftOrder as [string, string];

    state = applyCommand(state, {
      type: 'approve_co_investment',
      playerId: investor,
      orderingPlayerId: ceo,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
      maxContribution: 150,
    }).state;

    // Using $75 under the $150 ceiling succeeds and consumes the approval.
    const used = applyCommand(state, {
      type: 'submit_construction',
      playerId: ceo,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
      coInvestors: [{ playerId: investor, maxContribution: 75 }],
    });
    assert.equal(used.ok, true);
    assert.equal(used.state.players[investor]!.lockedCash, 75);
    assert.equal(used.state.players[ceo]!.lockedCash, 225);
    assert.notEqual(used.state.coInvestorApprovals[0]!.consumedByOrderId, null);
    assertStateInvariants(used.state);
  });
});
