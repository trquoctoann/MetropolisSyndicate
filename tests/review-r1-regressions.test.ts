import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  applyActingCeoChange,
  applyCommand,
  assertStateInvariants,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  registerScenarioBuildContract,
  registerScenarioCoInvestmentApproval,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type CommandResult,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';
import { loadReplayBundleFromFile } from '../node/load-config.ts';

function createDraftedYear1(seed = 'r1-regression-seed', playerCount = 4): GameState {
  const players = Array.from({ length: playerCount }, (_, idx) => ({
    id: `p${idx}`,
    name: `Player ${idx}`,
  }));
  let state = createGame({ seed, players });
  for (const playerId of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId });
    assert.equal(res.ok, true);
    state = res.state;
  }
  assertStateInvariants(state, DEFAULT_CONFIG);
  return state;
}

function assertRejectedUnchanged(
  state: GameState,
  rawCommand: unknown,
  expectedCode?: string,
): void {
  const beforeJson = serializeGameState(state);
  const res: CommandResult = applyCommand(state, rawCommand as GameCommand);
  assert.equal(res.ok, false, `Expected command to be rejected: ${JSON.stringify(rawCommand)}`);
  if (res.ok) throw new Error('Expected rejection');
  if (expectedCode !== undefined) {
    assert.equal(res.error.code, expectedCode);
  }
  assert.equal(res.state, state);
  assert.equal(serializeGameState(res.state), beforeJson);
}

describe('Wave 01 Review Regressions (R1 - R5)', () => {
  it('R1: rejects unapproved co-investor claims and scopes approvals strictly by project, player, year, and amount', () => {
    let state = createDraftedYear1('accept-01');
    const [ceo, other] = state.draftOrder as [string, string];

    // CEO owns tile 1; other has zero shares, zero autoFundLimit, and sent no approval.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_construction',
        playerId: ceo,
        tileIndex: 1,
        action: 'build',
        buildingType: 'C',
        coInvestors: [{ playerId: other, maxContribution: 300 }],
      },
      'UNAPPROVED_COINVESTOR',
    );
    assert.equal(state.players[other]!.lockedCash, 0);
    assert.equal(state.players[ceo]!.apRemaining, 3);

    // Payer approves $150 specifically for CEO building C on tile 1 in Year 1.
    const approved = applyCommand(state, {
      type: 'approve_co_investment',
      playerId: other,
      tileIndex: 1,
      orderingPlayerId: ceo,
      action: 'build',
      buildingType: 'C',
      maxContribution: 150,
    });
    assert.equal(approved.ok, true);
    state = approved.state;

    // Exceeding approved amount ($200 > $150) is rejected.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_construction',
        playerId: ceo,
        tileIndex: 1,
        action: 'build',
        buildingType: 'C',
        coInvestors: [{ playerId: other, maxContribution: 200 }],
      },
      'UNAPPROVED_COINVESTOR',
    );

    // Mismatched building type (R instead of C) is rejected.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_construction',
        playerId: ceo,
        tileIndex: 1,
        action: 'build',
        buildingType: 'R',
        coInvestors: [{ playerId: other, maxContribution: 150 }],
      },
      'UNAPPROVED_COINVESTOR',
    );

    // Exact matching amount ($150) succeeds, locks $150 each, and settles cleanly.
    const accepted = applyCommand(state, {
      type: 'submit_construction',
      playerId: ceo,
      tileIndex: 1,
      action: 'build',
      buildingType: 'C',
      coInvestors: [{ playerId: other, maxContribution: 150 }],
    });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.state.players[ceo]!.lockedCash, 150);
    assert.equal(accepted.state.players[other]!.lockedCash, 150);

    // Unused escrow refund when a passive shareholder auto-funds part of a shared project:
    let shared = createDraftedYear1('r1-shared-refund');
    shared = configureScenarioTile(shared, {
      tileIndex: 9,
      shares: { p0: 4000, p1: 3000, p2: 3000 },
      acquiredYear: 0,
    });
    shared = applyCommand(shared, { type: 'set_auto_fund_limit', playerId: 'p2', limit: 200 }).state;
    shared = registerScenarioCoInvestmentApproval(shared, {
      tileIndex: 9,
      action: 'build',
      buildingType: 'R',
      orderingPlayerId: 'p0',
      investorId: 'p1',
      maxContribution: 120,
    });

    const p0Before = shared.players.p0!.cash;
    const p1Before = shared.players.p1!.cash;
    const p2Before = shared.players.p2!.cash;

    // R1 costs $200; p0 locks $80, p1 locks $120. Passive p2 (30%) auto-funds $60 -> p1 pays own $60 invite
    // and gets $60 unused escrow refunded!
    shared = applyCommand(shared, {
      type: 'submit_construction',
      playerId: 'p0',
      tileIndex: 9,
      action: 'build',
      buildingType: 'R',
      coInvestors: [{ playerId: 'p1', maxContribution: 120 }],
    }).state;
    shared = applyCommand(shared, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(shared, DEFAULT_CONFIG);

    assert.equal(p0Before - shared.players.p0!.cash, 80);
    assert.equal(p1Before - shared.players.p1!.cash, 60);
    assert.equal(p2Before - shared.players.p2!.cash, 60);
    assert.equal(shared.players.p1!.lockedCash, 0);
  });

  it('R1: rejects unilateral isContractLocked and allows CEO transfer on ordinary orders, while authorized contracts lock control', () => {
    // Reproduces the review accept-01 scenario: p3 owns tile 1.
    let state = createDraftedYear1('accept-01');
    const owner = state.tiles[1]!.ownerCEO!;
    const challenger = state.playerOrder.find((id) => id !== owner)!;

    // Unilateral isContractLocked without a BuildContractAuthorization must be rejected.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'build',
        buildingType: 'P',
        isContractLocked: true,
      },
      'UNAPPROVED_CONTRACT_LOCK',
    );

    // Ordinary park order without a contract lock CAN be withdrawn when actingCEO changes.
    const ordinary = applyCommand(state, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'P',
    });
    assert.equal(ordinary.ok, true);
    state = ordinary.state;
    assert.equal(state.players[owner]!.lockedCash, 150);
    assert.equal(state.players[owner]!.apRemaining, 2);

    const transferred = applyActingCeoChange(state, 1, challenger, 'phase2_ceo_change');
    state = transferred.state;
    assertStateInvariants(state, DEFAULT_CONFIG);
    assert.equal(state.tiles[1]!.actingCEO, challenger);
    assert.equal(state.players[owner]!.lockedCash, 0);
    assert.equal(state.players[owner]!.apRemaining, 3);

    // With a verified escrow-backed BuildContractAuthorization funded by another player, control stays locked through Step 2.
    let contractState = createDraftedYear1('r1-authorized-contract');
    const builder = contractState.tiles[1]!.ownerCEO!;
    const funder = contractState.playerOrder.find((id) => id !== builder)!;
    const outsider = contractState.playerOrder.find((id) => id !== builder && id !== funder)!;

    contractState = registerScenarioBuildContract(contractState, {
      tileIndex: 1,
      action: 'build',
      buildingType: 'P',
      builderPlayerId: builder,
      funderPlayerId: funder,
      escrowAmount: 150,
    });

    // Attempting to claim contract lock without the funder's escrow fails.
    assertRejectedUnchanged(
      contractState,
      {
        type: 'submit_construction',
        playerId: builder,
        tileIndex: 1,
        action: 'build',
        buildingType: 'P',
        isContractLocked: true,
      },
      'UNAPPROVED_CONTRACT_LOCK',
    );

    // Submitting with the contract-authorized funder succeeds and blocks CEO change until Step 2 finishes.
    const lockedOrder = applyCommand(contractState, {
      type: 'submit_construction',
      playerId: builder,
      tileIndex: 1,
      action: 'build',
      buildingType: 'P',
      coInvestors: [{ playerId: funder, maxContribution: 150 }],
      isContractLocked: true,
    });
    assert.equal(lockedOrder.ok, true);
    contractState = lockedOrder.state;
    assertStateInvariants(contractState, DEFAULT_CONFIG);

    const blocked = applyActingCeoChange(contractState, 1, outsider, 'phase2_ceo_change');
    assert.equal(blocked.state.tiles[1]!.actingCEO, builder);

    contractState = applyCommand(contractState, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(contractState, DEFAULT_CONFIG);
    assert.equal(contractState.tiles[1]!.building?.type, 'P');
    assert.equal(contractState.tiles[1]!.buildContractLockedUntilStep2, false);
  });

  it('R2a: rejects misspelled/unknown construction action both live and via JSON replay, preserving AC01 $100 upgrade', () => {
    let state = createDraftedYear1('r2a-seed');
    const owner = state.draftOrder[0]!;

    // Year 1: build I1 on tile 1 ($150), advance to Year 2.
    state = applyCommand(state, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'build',
      buildingType: 'I',
    }).state;
    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    state = applyCommand(state, { type: 'advance_next_year' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // Live command with typo "upgarde" is rejected cleanly without mutating state.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_construction',
        playerId: owner,
        tileIndex: 1,
        action: 'upgarde',
      },
      'INVALID_CONSTRUCTION_ACTION',
    );

    // JSON replay containing the typo must throw instead of silently upgrading for $0.
    const bundle = createReplayBundle(state);
    const tampered = JSON.parse(serializeReplayBundle(bundle)) as {
      commands: unknown[];
    };
    tampered.commands.push(
      { type: 'submit_construction', playerId: owner, tileIndex: 1, action: 'upgarde' },
      { type: 'resolve_year_through_construction' },
    );
    assert.throws(
      () => replayFromBundle(deserializeReplayBundle(JSON.stringify(tampered)), DEFAULT_CONFIG, true),
      /INVALID_CONSTRUCTION_ACTION|Unsupported construction action/,
    );

    // Valid upgrade I1 -> I2 still costs $100 and sets cumulativeListCost = $250 (AC01).
    const cashBefore = state.players[owner]!.cash;
    state = applyCommand(state, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 1,
      action: 'upgrade',
    }).state;
    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);
    assert.equal(cashBefore - state.players[owner]!.cash, 100);
    assert.equal(state.tiles[1]!.building?.level, 2);
    assert.equal(state.tiles[1]!.building?.cumulativeListCost, 250);
  });

  it('R2b: rejects string tile indices and malformed field types both live and via JSON replay', () => {
    let state = createDraftedYear1('r2b-seed');

    const first = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: 'p0',
      primaryTile: 9,
      primaryBid: 500,
    });
    assert.equal(first.ok, true);
    state = first.state;

    // String primaryTile "9" must be rejected, preventing double-sale of tile 9.
    assertRejectedUnchanged(
      state,
      {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: '9',
        primaryBid: 400,
      },
      'INVALID_PRIMARY_TILE',
    );

    // Additional malformed runtime shapes: unknown type, non-boolean flags, malformed coInvestors,
    // float indices, prototype keys, unexpected fields, and non-object commands.
    const malformedPayloads: Array<{ payload: unknown; code?: string }> = [
      { payload: null, code: 'INVALID_COMMAND' },
      { payload: { type: 'unknown_action', playerId: 'p0' }, code: 'UNKNOWN_COMMAND_TYPE' },
      {
        payload: { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 9.5, primaryBid: 400 },
        code: 'INVALID_PRIMARY_TILE',
      },
      {
        payload: {
          type: 'submit_sealed_bid',
          playerId: 'p1',
          primaryTile: 10,
          primaryBid: '400',
        },
        code: 'INVALID_BID_AMOUNT',
      },
      {
        payload: {
          type: 'submit_sealed_bid',
          playerId: 'p1',
          primaryTile: 10,
          primaryBid: 400,
          backupTile: '11',
          backupBid: 400,
        },
        code: 'INVALID_BACKUP_TILE',
      },
      {
        payload: { type: 'vote_demolish', playerId: 'p0', tileIndex: 1, approve: 'true' },
        code: 'INVALID_VOTE',
      },
      {
        payload: {
          type: 'submit_construction',
          playerId: state.tiles[1]!.ownerCEO!,
          tileIndex: 1,
          action: 'build',
          buildingType: 'R',
          isContractLocked: 'yes',
        },
        code: 'INVALID_COMMAND',
      },
      {
        payload: {
          type: 'submit_construction',
          playerId: state.tiles[1]!.ownerCEO!,
          tileIndex: 1,
          action: 'build',
          buildingType: 'R',
          coInvestors: { playerId: 'p1', maxContribution: 100 },
        },
        code: 'INVALID_COINVESTOR',
      },
      {
        payload: {
          type: 'submit_construction',
          playerId: state.tiles[1]!.ownerCEO!,
          tileIndex: 1,
          action: 'build',
          buildingType: 'R',
          coInvestors: [{ playerId: 'p1', maxContribution: '100' }],
        },
        code: 'INVALID_COINVESTOR_AMOUNT',
      },
      {
        payload: { type: 'submit_sealed_bid', playerId: 'toString', primaryTile: 10, primaryBid: 400 },
        code: 'UNKNOWN_PLAYER',
      },
      {
        payload: { type: 'resolve_auction', unexpectedFlag: true },
        code: 'INVALID_COMMAND',
      },
    ];

    for (const { payload, code } of malformedPayloads) {
      assertRejectedUnchanged(state, payload, code);
    }

    // Also confirm JSON replay rejects string tile index "9".
    const replayWithStringTile = JSON.parse(serializeReplayBundle(createReplayBundle(state))) as {
      commands: unknown[];
    };
    replayWithStringTile.commands.push({
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: '9',
      primaryBid: 400,
    });
    assert.throws(
      () =>
        replayFromBundle(
          deserializeReplayBundle(JSON.stringify(replayWithStringTile)),
          DEFAULT_CONFIG,
          true,
        ),
      /INVALID_PRIMARY_TILE/,
    );

    // Resolving the clean live state awards tile 9 once to p0 for $500.
    const settled = applyCommand(state, { type: 'resolve_year_through_construction' });
    assert.equal(settled.ok, true);
    assertStateInvariants(settled.state, DEFAULT_CONFIG);
    const wins = settled.state.ledger.filter((e) => e.kind === 'auction_won');
    assert.deepEqual(
      wins.map((e) => [e.playerId, e.tileIndex, e.cashDelta]),
      [['p0', 9, -500]],
    );
    assert.equal(settled.state.tiles[9]!.ownerCEO, 'p0');
    assert.equal(settled.state.tiles[9]!.shares.p0, 10000);
  });

  it('R3: caller input mutation and exported bundle mutation (including nested coInvestors) cannot alter accepted history', () => {
    let state = createDraftedYear1('r3-immutability-seed');
    const [ceo, coInvestor] = state.draftOrder as [string, string];

    // 1) Mutate top-level bid object after submission & settlement.
    const mutableBid = {
      type: 'submit_sealed_bid' as const,
      playerId: 'p0',
      primaryTile: 9,
      primaryBid: 400,
    };
    state = applyCommand(state, mutableBid).state;

    // 2) Mutate nested coInvestors array & object after submission & settlement.
    state = applyCommand(state, {
      type: 'approve_co_investment',
      playerId: coInvestor,
      tileIndex: 1,
      orderingPlayerId: ceo,
      action: 'build',
      buildingType: 'C',
      maxContribution: 150,
    }).state;
    const mutableCoInvestors = [{ playerId: coInvestor, maxContribution: 150 }];
    const mutableBuild = {
      type: 'submit_construction' as const,
      playerId: ceo,
      tileIndex: 1,
      action: 'build' as const,
      buildingType: 'C' as const,
      coInvestors: mutableCoInvestors,
    };
    state = applyCommand(state, mutableBuild).state;
    const live = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(live, DEFAULT_CONFIG);

    // Mutate the caller's original submitted command objects and nested arrays!
    mutableBid.primaryBid = 900;
    mutableCoInvestors[0]!.maxContribution = 10;
    mutableCoInvestors.push({ playerId: 'p2', maxContribution: 50 });

    const bundleFromLive = createReplayBundle(live);
    const replayAfterInputMutation = replayFromBundle(bundleFromLive, DEFAULT_CONFIG, true).finalState;
    assert.equal(serializeGameState(replayAfterInputMutation), serializeGameState(live));
    assert.deepEqual(replayAfterInputMutation.ledger, live.ledger);

    // Now mutate the exported bundle (players, scalar fields, and nested coInvestors) and verify
    // the live state's commandLog remains completely detached!
    const mutableExported = bundleFromLive as unknown as {
      players: Array<{ id: string; name: string }>;
      commands: Array<Record<string, unknown>>;
    };
    mutableExported.players[0]!.name = 'TAMPERED';
    for (const cmd of mutableExported.commands) {
      if (cmd.type === 'submit_sealed_bid') {
        cmd.primaryBid = 999;
      }
      if (cmd.type === 'submit_construction' && Array.isArray(cmd.coInvestors)) {
        (cmd.coInvestors[0] as { maxContribution: number }).maxContribution = 1;
      }
    }

    const freshExport = createReplayBundle(live);
    const replayAfterExportMutation = replayFromBundle(freshExport, DEFAULT_CONFIG, true).finalState;
    assert.equal(serializeGameState(replayAfterExportMutation), serializeGameState(live));
    assert.deepEqual(replayAfterExportMutation.ledger, live.ledger);
  });

  it('R4: enforces full v2.2.1 32-tile board shape during config validation while keeping 4-6 player defaults valid', () => {
    // 31-tile board with tile 31 removed from Q4 must be rejected before game creation.
    const cfg31 = structuredClone(DEFAULT_CONFIG) as unknown as {
      map: { tileCount: number; districts: Array<{ buildableTiles: number[] }> };
    };
    cfg31.map.tileCount = 31;
    cfg31.map.districts[3]!.buildableTiles.pop();
    assert.throws(() => validateConfig(cfg31), ConfigValidationError);

    // 32-tile board with imbalanced district sizes (7 in Q1, 5 in Q4) must be rejected.
    const imbalanced = structuredClone(DEFAULT_CONFIG) as unknown as {
      map: { districts: Array<{ buildableTiles: number[] }> };
    };
    imbalanced.map.districts[0]!.buildableTiles.push(imbalanced.map.districts[3]!.buildableTiles.pop()!);
    assert.throws(() => validateConfig(imbalanced), ConfigValidationError);

    // Swapped corner indices (central_bank <-> city_hall) must be rejected.
    const swappedCorners = structuredClone(DEFAULT_CONFIG) as unknown as {
      map: { corners: Array<{ index: number }> };
    };
    swappedCorners.map.corners[0]!.index = 8;
    swappedCorners.map.corners[1]!.index = 0;
    assert.throws(() => validateConfig(swappedCorners), ConfigValidationError);

    // Moved hub index in Q1 (4 -> 3, swapped with buildable tile 3) must be rejected.
    const movedHub = structuredClone(DEFAULT_CONFIG) as unknown as {
      map: { districts: Array<{ hubTile: number; buildableTiles: number[] }> };
    };
    movedHub.map.districts[0]!.hubTile = 3;
    movedHub.map.districts[0]!.buildableTiles[2] = 4;
    assert.throws(() => validateConfig(movedHub), ConfigValidationError);

    // Wrong year0Draftable flag (enabling Q3 in Year 0) must be rejected.
    const wrongDraftZone = structuredClone(DEFAULT_CONFIG) as unknown as {
      map: { districts: Array<{ year0Draftable: boolean }> };
    };
    wrongDraftZone.map.districts[2]!.year0Draftable = true;
    assert.throws(() => validateConfig(wrongDraftZone), ConfigValidationError);

    // Default v2.2.1 config remains valid for 4, 5, and 6 players.
    for (const count of [4, 5, 6] as const) {
      const state = createDraftedYear1(`r4-default-${count}p`, count);
      assert.equal(state.tiles.length, 32);
      assertStateInvariants(state, DEFAULT_CONFIG);
    }
  });

  it('R5: rejects formatVersion, configVersion, and gddVersion mismatches separately before executing any command', () => {
    const sample = loadReplayBundleFromFile(resolve('examples/wave01-sample-replay.json'));
    const poisonedCommands = [{ type: 'this_command_must_never_run' }] as unknown as GameCommand[];

    // 1) Mismatched formatVersion fails before command execution.
    assert.throws(
      () =>
        replayFromBundle(
          { ...sample, formatVersion: '2.0.0', commands: poisonedCommands },
          DEFAULT_CONFIG,
        ),
      /Unsupported replay formatVersion/,
    );

    // 2) Mismatched configVersion fails before command execution.
    assert.throws(
      () =>
        replayFromBundle(
          { ...sample, configVersion: '2.2.0', commands: poisonedCommands },
          DEFAULT_CONFIG,
        ),
      /Config version mismatch/,
    );

    // 3) Mismatched gddVersion fails before command execution.
    assert.throws(
      () =>
        replayFromBundle(
          { ...sample, gddVersion: '2.1.0', commands: poisonedCommands },
          DEFAULT_CONFIG,
        ),
      /GDD version mismatch/,
    );

    // Matching sample bundle replays cleanly.
    const result = replayFromBundle(sample, DEFAULT_CONFIG, true);
    assert.equal(result.finalState.year, 2);
    assertStateInvariants(result.finalState, DEFAULT_CONFIG);
  });
});
