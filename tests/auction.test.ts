import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  configureScenarioPlayer,
  createGame,
  getFreeCash,
  type CommandResult,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

function expectRejected(res: CommandResult, expectedCode: string): void {
  assert.equal(res.ok, false);
  if (res.ok) throw new Error('Expected rejection');
  assert.equal(res.error.code, expectedCode);
}

const PLAYERS = [
  { id: 'p1', name: 'An' },
  { id: 'p2', name: 'Binh' },
  { id: 'p3', name: 'Chi' },
  { id: 'p4', name: 'Dung' },
] as const;

function startYear1State(seed = 'auction-base-seed', config: GameConfig = DEFAULT_CONFIG): GameState {
  let state = createGame({ seed, players: PLAYERS, config });
  // Draft tiles 1, 2, 3, 5 via timeout so Q2/Q3/Q4 and Hubs remain completely unowned.
  for (const pid of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId: pid }, config);
    assert.equal(res.ok, true);
    state = res.state;
  }
  assert.equal(state.year, 1);
  assert.equal(state.phase, 'phase2_negotiation');
  return state;
}

describe('Sealed-Bid Auction (AC02, AC03, Two Rounds, Tie-Breaks, Rejections)', () => {
  it('AC02: primary $400 + backup $500 -> locks $500, wins primary for $400, returns $100, skips backup', () => {
    let state = startYear1State('ac02-seed');
    const bidder = state.draftOrder[0]!;
    const cashBefore = state.players[bidder]!.cash;

    const submit = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: bidder,
      primaryTile: 9, // Q2, base $400, min $320
      primaryBid: 400,
      backupTile: 17, // Q3, base $500, min $400
      backupBid: 500,
    });
    assert.equal(submit.ok, true);
    state = submit.state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // Escrow holds max(400, 500) = $500, 1 AP spent.
    assert.equal(state.players[bidder]!.cash, cashBefore);
    assert.equal(state.players[bidder]!.lockedCash, 500);
    assert.equal(getFreeCash(state.players[bidder]!), cashBefore - 500);
    assert.equal(state.players[bidder]!.apRemaining, 2);

    const resolve = applyCommand(state, { type: 'resolve_auction' });
    assert.equal(resolve.ok, true);
    state = resolve.state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // Won primary for $400, $100 unused hold returned to freeCash, backup tile 17 untouched!
    assert.equal(state.players[bidder]!.cash, cashBefore - 400);
    assert.equal(state.players[bidder]!.lockedCash, 0);
    assert.equal(getFreeCash(state.players[bidder]!), cashBefore - 400);
    assert.equal(state.tiles[9]!.ownerCEO, bidder);
    assert.equal(state.tiles[9]!.shares[bidder], 10000);
    assert.equal(state.tiles[9]!.acquiredYear, 1);
    assert.equal(state.tiles[17]!.totalShares, 0);
    assert.equal(state.sealedBids[0]!.status, 'won_primary');
    assert.equal(state.sealedBids[0]!.paidAmount, 400);
  });

  it('AC03: rejects duplicate backup tile by same player immediately without losing AP or escrow', () => {
    let state = startYear1State('ac03-seed');
    const bidder = state.draftOrder[0]!;

    const bid1 = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: bidder,
      primaryTile: 9,
      primaryBid: 350,
      backupTile: 10,
      backupBid: 360,
    });
    assert.equal(bid1.ok, true);
    state = bid1.state;

    const snapshotBefore = state;
    const bid2 = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: bidder,
      primaryTile: 11,
      primaryBid: 350,
      backupTile: 10, // Duplicate backup tile!
      backupBid: 380,
    });
    expectRejected(bid2, 'DUPLICATE_BACKUP_TILE');
    assert.equal(bid2.state, snapshotBefore);
    assert.equal(state.players[bidder]!.apRemaining, 2);
    assert.equal(state.players[bidder]!.lockedCash, 360);
  });

  it('rejects duplicate primary, below-min bids, owned/corner tiles, and prevents double-spending escrow', () => {
    let state = startYear1State('auction-validation-seed');
    const pA = state.draftOrder[0]!;

    // Minimum bids: Q1=$240, Q2=$320, Q3/Hub=$400, Q4=$480.
    for (const [tile, bid] of [
      [6, 239],
      [9, 319],
      [12, 399], // Hub Q2
      [17, 399],
      [25, 479],
    ] as const) {
      const res = applyCommand(state, {
        type: 'submit_sealed_bid',
        playerId: pA,
        primaryTile: tile,
        primaryBid: bid,
      });
      expectRejected(res, 'BID_BELOW_MINIMUM');
      assert.equal(res.state, state);
    }

    // Corner, already owned, backup == primary, half-specified backup
    assert.equal(
      applyCommand(state, { type: 'submit_sealed_bid', playerId: pA, primaryTile: 0, primaryBid: 500 }).ok,
      false,
    );
    assert.equal(
      applyCommand(state, { type: 'submit_sealed_bid', playerId: pA, primaryTile: 1, primaryBid: 500 }).ok,
      false,
    );
    assert.equal(
      applyCommand(state, {
        type: 'submit_sealed_bid',
        playerId: pA,
        primaryTile: 9,
        primaryBid: 400,
        backupTile: 9,
        backupBid: 400,
      }).ok,
      false,
    );
    assert.equal(
      applyCommand(state, {
        type: 'submit_sealed_bid',
        playerId: pA,
        primaryTile: 9,
        primaryBid: 400,
        backupTile: 10,
      }).ok,
      false,
    );

    // Valid large bid locks $1,500 of $2,200 free cash (leaving $700 free).
    const first = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: pA,
      primaryTile: 9,
      primaryBid: 1500,
    });
    assert.equal(first.ok, true);
    state = first.state;

    // Duplicate primary rejected (GDD 3.1 proposal).
    const dupPrimary = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: pA,
      primaryTile: 9,
      primaryBid: 400,
    });
    expectRejected(dupPrimary, 'DUPLICATE_PRIMARY_TILE');

    // Second bid for $800 fails because only $700 freeCash remains (no double-spending deposit!).
    const doubleSpend = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: pA,
      primaryTile: 10,
      primaryBid: 800,
    });
    expectRejected(doubleSpend, 'INSUFFICIENT_FREE_CASH');
    assert.equal(doubleSpend.state, state);
    assertStateInvariants(state, DEFAULT_CONFIG);
  });

  it('resolves two rounds properly, refunds full deposit on loss without refunding AP, and activates hubs', () => {
    let state = startYear1State('two-round-seed');
    const [pA, pB, pC, pD] = state.draftOrder as [string, string, string, string];

    // pA and pB fight for primary tile 9; pA bids higher ($450 vs $400).
    // pB has backup tile 10 ($350) which is empty in Round 2 -> pB wins tile 10!
    // pC also loses tile 9 ($380) and has backup tile 10 ($340) -> loses Round 2 to pB, gets full $380 back!
    // pD buys Hub 12 ($450) in Round 1 and also loses tile 9 ($320) with backup tile 12 ($400) -> backup taken in R1!
    for (const cmd of [
      { type: 'submit_sealed_bid', playerId: pA, primaryTile: 9, primaryBid: 450 } as const,
      {
        type: 'submit_sealed_bid',
        playerId: pB,
        primaryTile: 9,
        primaryBid: 400,
        backupTile: 10,
        backupBid: 350,
      } as const,
      {
        type: 'submit_sealed_bid',
        playerId: pC,
        primaryTile: 9,
        primaryBid: 380,
        backupTile: 10,
        backupBid: 340,
      } as const,
      { type: 'submit_sealed_bid', playerId: pD, primaryTile: 12, primaryBid: 450 } as const,
      {
        type: 'submit_sealed_bid',
        playerId: pD,
        primaryTile: 9,
        primaryBid: 320,
        backupTile: 12,
        backupBid: 400,
      } as const,
    ]) {
      const res = applyCommand(state, cmd);
      assert.equal(res.ok, true);
      state = res.state;
    }

    const cashCBefore = state.players[pC]!.cash;
    const cashDBefore = state.players[pD]!.cash;

    const resolved = applyCommand(state, { type: 'resolve_auction' });
    assert.equal(resolved.ok, true);
    state = resolved.state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // pA wins tile 9 for $450.
    assert.equal(state.tiles[9]!.ownerCEO, pA);
    // pB wins backup tile 10 for $350 (locked $400, $50 returned).
    assert.equal(state.tiles[10]!.ownerCEO, pB);
    assert.equal(state.players[pB]!.cash, 2200 - 350);
    // pC loses both rounds: full $380 hold released, cash unchanged, AP stays 2 (NOT refunded!).
    assert.equal(state.players[pC]!.cash, cashCBefore);
    assert.equal(state.players[pC]!.lockedCash, 0);
    assert.equal(state.players[pC]!.apRemaining, 2);
    // pD wins Hub 12 ($450), second bid fails because backup 12 was already won in R1, full $400 hold released.
    assert.equal(state.tiles[12]!.ownerCEO, pD);
    assert.equal(state.players[pD]!.cash, cashDBefore - 450);
    assert.equal(state.players[pD]!.lockedCash, 0);
    assert.equal(state.players[pD]!.apRemaining, 1);
    // Owned Hub 12 gives +2 attraction to adjacent tiles 11 and 13!
    assert.equal(state.tiles[11]!.attraction, 2);
    assert.equal(state.tiles[13]!.attraction, 2);
  });

  it('breaks ties by year-start snapshot (lower NetWorth -> higher credit -> tieOrder) and Shark role hook', () => {
    let state = startYear1State('tiebreak-seed');
    const [pA, pB, pC, pD] = state.draftOrder as [string, string, string, string];

    // Configure year-start snapshot:
    // pA: cash 2300 (NW 2600), credit 700
    // pB: cash 2100 (NW 2400), credit 650  -> lowest NW! Beats pA despite later tieOrder & lower credit.
    // pC: cash 2200 (NW 2500), credit 800  -> same NW as pD, higher credit beats pD!
    // pD: cash 2200 (NW 2500), credit 700
    state = configureScenarioPlayer(state, pA, { cash: 2300, creditScore: 700 });
    state = configureScenarioPlayer(state, pB, { cash: 2100, creditScore: 650 });
    state = configureScenarioPlayer(state, pC, { cash: 2200, creditScore: 800 });
    state = configureScenarioPlayer(state, pD, { cash: 2200, creditScore: 700 });

    // Tie 1 on tile 9: pA vs pB both bid $400 -> pB wins (lower year-start NetWorth)!
    // Tie 2 on tile 10: pC vs pD both bid $400 -> pC wins (equal NW, higher year-start credit)!
    for (const cmd of [
      { type: 'submit_sealed_bid', playerId: pA, primaryTile: 9, primaryBid: 400 } as const,
      { type: 'submit_sealed_bid', playerId: pB, primaryTile: 9, primaryBid: 400 } as const,
      { type: 'submit_sealed_bid', playerId: pC, primaryTile: 10, primaryBid: 400 } as const,
      { type: 'submit_sealed_bid', playerId: pD, primaryTile: 10, primaryBid: 400 } as const,
    ]) {
      const res = applyCommand(state, cmd);
      assert.equal(res.ok, true);
      state = res.state;
    }

    const res = applyCommand(state, { type: 'resolve_auction' });
    assert.equal(res.ok, true);
    assert.equal(res.state.tiles[9]!.ownerCEO, pB);
    assert.equal(res.state.tiles[10]!.ownerCEO, pC);

    // Shark role priority when rolesEnabled = true: even higher NW Shark wins auction tie!
    const rolesConfig = {
      ...DEFAULT_CONFIG,
      modules: { ...DEFAULT_CONFIG.modules, rolesEnabled: true },
    };
    let sharkState = startYear1State('shark-tie-seed', rolesConfig);
    const [s0, s1] = sharkState.draftOrder as [string, string];
    sharkState = configureScenarioPlayer(sharkState, s1, { cash: 3000, role: 'shark' }, rolesConfig);
    sharkState = configureScenarioPlayer(sharkState, s0, { cash: 2000, role: null }, rolesConfig);

    sharkState = applyCommand(
      sharkState,
      { type: 'submit_sealed_bid', playerId: s0, primaryTile: 9, primaryBid: 400 },
      rolesConfig,
    ).state;
    sharkState = applyCommand(
      sharkState,
      { type: 'submit_sealed_bid', playerId: s1, primaryTile: 9, primaryBid: 400 },
      rolesConfig,
    ).state;
    const sharkRes = applyCommand(sharkState, { type: 'resolve_auction' }, rolesConfig);
    assert.equal(sharkRes.ok, true);
    assert.equal(sharkRes.state.tiles[9]!.ownerCEO, s1);
  });

  it('forbids constructing on land won in the same year, but allows building next year', () => {
    let state = startYear1State('no-same-year-build-seed');
    const pA = state.draftOrder[0]!;

    // Cannot submit construction on unowned tile 9 in Phase 2 even while bidding on it.
    state = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: pA,
      primaryTile: 9,
      primaryBid: 400,
    }).state;
    const preBuild = applyCommand(state, {
      type: 'submit_construction',
      playerId: pA,
      tileIndex: 9,
      action: 'build',
      buildingType: 'I',
    });
    expectRejected(preBuild, 'TILE_UNOWNED');

    // Resolve Year 1 through construction -> pA wins tile 9 with acquiredYear = 1.
    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assert.equal(state.tiles[9]!.ownerCEO, pA);
    assert.equal(state.tiles[9]!.acquiredYear, 1);

    // Even if phase were still phase2_negotiation in year 1 on an acquiredYear=1 tile, submission is blocked!
    const artificialSameYear: GameState = { ...state, phase: 'phase2_negotiation' };
    const blockedSameYear = applyCommand(artificialSameYear, {
      type: 'submit_construction',
      playerId: pA,
      tileIndex: 9,
      action: 'build',
      buildingType: 'I',
    });
    expectRejected(blockedSameYear, 'TILE_ACQUIRED_THIS_YEAR');

    // Advance to Year 2 -> tieOrder rotates left by 1, AP resets to 3, now building on tile 9 succeeds!
    const tieY1 = [...state.tieOrder];
    state = applyCommand(state, { type: 'advance_next_year' }).state;
    assert.equal(state.year, 2);
    assert.deepEqual(state.tieOrder, [...tieY1.slice(1), tieY1[0]!]);
    assert.equal(state.players[pA]!.apRemaining, 3);

    const buildY2 = applyCommand(state, {
      type: 'submit_construction',
      playerId: pA,
      tileIndex: 9,
      action: 'build',
      buildingType: 'I',
    });
    assert.equal(buildY2.ok, true);
    state = applyCommand(buildY2.state, { type: 'resolve_year_through_construction' }).state;
    assert.equal(state.tiles[9]!.building?.type, 'I');
    assert.equal(state.tiles[9]!.building?.level, 1);
    assertStateInvariants(state, DEFAULT_CONFIG);
  });
});
