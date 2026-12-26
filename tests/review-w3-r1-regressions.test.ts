import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  bankBorrow,
  buyInsurance,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getBankLiquidationLots,
  rational,
  replayFromBundle,
  resolveSealedAuction,
  resolveYearEnd,
  serializeGameState,
  serializeReplayBundle,
  settleMarketAndDistribution,
  settleYear,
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

function mustReject(state: GameState, cmd: GameCommand, expectedCode: string): void {
  const before = serializeGameState(state);
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected command ${cmd.type} to fail with ${expectedCode}`);
  if (!res.ok) {
    assert.equal(res.error.code, expectedCode);
    assert.equal(res.state, state);
  }
  assert.equal(serializeGameState(state), before);
}

function setupTimeoutDraft(config: GameConfig = DEFAULT_CONFIG, seed = 'w3-r1-reg'): GameState {
  let s = createGame({
    seed,
    config,
    players: [
      { id: 'p0', name: 'Seat 0' },
      { id: 'p1', name: 'Seat 1' },
      { id: 'p2', name: 'Seat 2' },
      { id: 'p3', name: 'Seat 3' },
    ],
  });
  for (const playerId of s.draftOrder) {
    s = mustApply(s, { type: 'year0_draft_land_timeout', playerId });
  }
  return s;
}

function advanceIdleToYear(state: GameState, targetYear: number): GameState {
  let s = state;
  while (s.year < targetYear) {
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
  }
  return s;
}

function roundTripBundle(state: GameState) {
  return deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
}

describe('Wave 03 Review 1 Regressions (W3-R1 through W3-R5)', () => {
  it('W3-R1: settleYear preserves settlement and effective options (including market modifiers and empty {}) across export, replay, and next-year continuation', () => {
    const base = setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r1-options');
    const actor = base.draftOrder[0]!;
    const borrowCmd: GameCommand = { type: 'bank_borrow', playerId: actor, amount: 200 };

    // 1) Empty options `{}` and nested empty objects behave identically to omission.
    const omitted = settleYear(base, [borrowCmd]);
    const emptyOpts = settleYear(base, [borrowCmd], undefined, {});
    const nestedEmpty = settleYear(base, [borrowCmd], undefined, {
      marketModifiers: {},
      yearEndOptions: {},
    });
    assert.equal(omitted.ok, true);
    assert.equal(emptyOpts.ok, true);
    assert.equal(nestedEmpty.ok, true);
    if (omitted.ok && emptyOpts.ok && nestedEmpty.ok) {
      assert.deepEqual(emptyOpts.state, omitted.state);
      assert.deepEqual(nestedEmpty.state, omitted.state);
      assert.equal(emptyOpts.state.players[actor]!.cash, 2378);
      assert.deepEqual(
        replayFromBundle(roundTripBundle(emptyOpts.state)).finalState,
        emptyOpts.state,
      );
      const advanced = mustApply(emptyOpts.state, { type: 'advance_next_year' });
      assert.deepEqual(replayFromBundle(roundTripBundle(advanced)).finalState, advanced);
    }

    // 2) Effective yearEndOptions (rateAdjustmentPct) and caller mutation isolation.
    const mutableOpts = { yearEndOptions: { rateAdjustmentPct: 2 } };
    const adjusted = settleYear(base, [borrowCmd], undefined, mutableOpts);
    assert.equal(adjusted.ok, true);
    if (adjusted.ok) {
      // Mutate caller options after call; commandLog & replay must remain detached!
      mutableOpts.yearEndOptions.rateAdjustmentPct = -5;
      assert.equal(adjusted.state.players[actor]!.cash, 2374); // 13% of $200 = $26 interest
      const replayed = replayFromBundle(roundTripBundle(adjusted.state)).finalState;
      assert.deepEqual(replayed, adjusted.state);
      const advanced = mustApply(adjusted.state, { type: 'advance_next_year' });
      assert.deepEqual(replayFromBundle(roundTripBundle(advanced)).finalState, advanced);
    }

    // 3) Effective marketModifiers containing Rational fractions (e.g. district policy 1.15) round-trip losslessly.
    let withBuilding = mustApply(base, {
      type: 'submit_construction',
      playerId: actor,
      tileIndex: 1,
      action: 'build',
      buildingType: 'R',
    });
    const modOpts = {
      marketModifiers: {
        climateSummitActive: true,
        districtPolicyMultipliers: { Q1: rational(115, 100) },
      },
      yearEndOptions: { rateAdjustmentPct: -2 },
    };
    const modRes = settleYear(withBuilding, [borrowCmd], undefined, modOpts);
    assert.equal(modRes.ok, true);
    if (modRes.ok) {
      assertStateInvariants(modRes.state);
      // R1 in Q1 Boom with 1.15 district multiplier: floor(120 * 1.10 * 0.90 * 1.15) = floor(136.62) = 136.
      assert.equal(modRes.marketReport.tiles[1]!.preFeeRevenue, 136);
      // Borrowed $200 at Boom 8% + 3% - 2% = 9% -> $18 interest.
      assert.equal(modRes.annualReport.players[actor]!.interestDue, 18);
      const replayed = replayFromBundle(roundTripBundle(modRes.state)).finalState;
      assert.deepEqual(replayed, modRes.state);
      const advanced = mustApply(modRes.state, { type: 'advance_next_year' });
      assert.deepEqual(replayFromBundle(roundTripBundle(advanced)).finalState, advanced);
    }

    // 4) Malformed options rejected atomically without mutating state.
    const before = serializeGameState(base);
    const badOpts = settleYear(base, [borrowCmd], undefined, {
      yearEndOptions: { rateAdjustmentPct: '2' as unknown as number },
    });
    assert.equal(badOpts.ok, false);
    if (!badOpts.ok) {
      assert.equal(badOpts.error.code, 'INVALID_COMMAND');
      assert.equal(badOpts.state, base);
    }
    assert.equal(serializeGameState(base), before);
  });

  it('W3-R2: settleYear restricts batches strictly to Phase 2 actions, requires Phase 2 start, and rejects lifecycle commands atomically', () => {
    const s = setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r2-batch');
    const actor = s.draftOrder[0]!;
    const before = serializeGameState(s);

    const forbiddenBatches: readonly GameCommand[][] = [
      [{ type: 'settle_year' }, { type: 'advance_next_year' }],
      [{ type: 'resolve_year_through_market' }, { type: 'advance_next_year' }],
      [
        { type: 'bank_borrow', playerId: actor, amount: 200 },
        { type: 'settle_year' },
      ],
      [
        { type: 'bank_borrow', playerId: actor, amount: 200 },
        { type: 'advance_next_year' },
      ],
      [
        { type: 'bank_borrow', playerId: actor, amount: 200 },
        { type: 'resolve_auction' },
      ],
      [{ type: 'year0_draft_land_timeout', playerId: actor }],
    ];

    for (const batch of forbiddenBatches) {
      const res = settleYear(s, batch);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.code, 'INVALID_PHASE2_ACTION');
        assert.equal(res.state, s);
      }
      assert.equal(serializeGameState(s), before);
    }

    // Non-Phase-2 starting states are rejected atomically.
    const year0 = createGame({
      seed: 'w3-r2-year0',
      players: [
        { id: 'p0', name: '0' },
        { id: 'p1', name: '1' },
        { id: 'p2', name: '2' },
        { id: 'p3', name: '3' },
      ],
    });
    const year0Res = settleYear(year0, []);
    assert.equal(year0Res.ok, false);
    if (!year0Res.ok) {
      assert.equal(year0Res.error.code, 'INVALID_PHASE');
      assert.equal(year0Res.state, year0);
    }

    const afterMarket = mustApply(s, { type: 'resolve_year_through_market' });
    const afterMarketRes = settleYear(afterMarket, []);
    assert.equal(afterMarketRes.ok, false);
    if (!afterMarketRes.ok) {
      assert.equal(afterMarketRes.error.code, 'INVALID_PHASE');
      assert.equal(afterMarketRes.state, afterMarket);
    }

    // Explicit staged commands via applyCommand continue to work identically.
    let staged = mustApply(s, { type: 'bank_borrow', playerId: actor, amount: 200 });
    staged = mustApply(staged, { type: 'resolve_auction' });
    staged = mustApply(staged, { type: 'resolve_construction' });
    staged = mustApply(staged, { type: 'resolve_market' });
    staged = mustApply(staged, { type: 'resolve_year_end' });

    const viaHelper = settleYear(s, [{ type: 'bank_borrow', playerId: actor, amount: 200 }]);
    assert.equal(viaHelper.ok, true);
    if (viaHelper.ok) {
      assert.equal(viaHelper.state.year, 1);
      assert.deepEqual(viaHelper.state.ledger, staged.ledger);
      assert.deepEqual(viaHelper.state.players, staged.players);
    }
  });

  it('W3-R3: opening Heat >= 90 triggers recession reset (H=15, isRecession=true), blocks loans, and invariants reject contradictory macro states', () => {
    // H = 89 opens in Overheating and permits borrowing.
    const cfg89 = cloneConfigWith((raw) => {
      (raw.years as Record<string, unknown>).initialHeat = 89;
    });
    const s89 = setupTimeoutDraft(cfg89, 'w3-r3-89');
    assert.equal(s89.heat, 89);
    assert.equal(s89.isRecession, false);
    assert.equal(s89.macroState, 'overheat');
    const borrowed89 = mustApply(s89, { type: 'bank_borrow', playerId: 'p0', amount: 100 });
    assert.equal(borrowed89.players.p0!.bankDebt, 100);

    // H = 90 and H = 100 normalize consistently to recession (H=15, isRecession=true), block borrowing, and recover +10/yr.
    for (const opening of [90, 100]) {
      const cfg = cloneConfigWith((raw) => {
        (raw.years as Record<string, unknown>).initialHeat = opening;
      });
      const s = setupTimeoutDraft(cfg, `w3-r3-${opening}`);
      assert.equal(s.heat, 15);
      assert.equal(s.isRecession, true);
      assert.equal(s.macroState, 'recession');
      mustReject(
        s,
        { type: 'bank_borrow', playerId: 'p0', amount: 100 },
        'RECESSION_BLOCKS_BORROWING',
      );
      const y1 = mustApply(s, { type: 'settle_year' });
      assert.equal(y1.heat, 25);
      assert.equal(y1.isRecession, true);
      assert.equal(y1.macroState, 'recession');
      assert.equal(y1.lastAnnualSettlement!.wasRecession, true);
      assert.deepEqual(replayFromBundle(roundTripBundle(y1)).finalState, y1);

      const y2 = mustApply(mustApply(y1, { type: 'advance_next_year' }), { type: 'settle_year' });
      assert.equal(y2.heat, 35);
      assert.equal(y2.isRecession, false);
      assert.equal(y2.macroState, 'recovery');
    }

    // Scenario setup consistency: { heat: 90 } normalizes to recession reset; contradictory combinations throw.
    const norm = configureScenarioMacro(s89, { heat: 90 });
    assert.equal(norm.heat, 15);
    assert.equal(norm.isRecession, true);
    assert.equal(norm.macroState, 'recession');
    assertStateInvariants(norm);

    assert.throws(() => configureScenarioMacro(s89, { heat: 90, isRecession: false }), /Contradictory/i);
    assert.throws(() => configureScenarioMacro(s89, { heat: 35, isRecession: true }), /Contradictory/i);

    // Invariants reject contradictory macro states directly.
    assert.throws(
      () => assertStateInvariants({ ...s89, heat: 90, isRecession: false, macroState: 'recession' }),
      /heat|Contradictory/i,
    );
    assert.throws(
      () => assertStateInvariants({ ...s89, heat: 40, isRecession: true, macroState: 'recession' }),
      /Contradictory/i,
    );
    assert.throws(
      () => assertStateInvariants({ ...s89, heat: 15, isRecession: false, macroState: 'recession' }),
      /Contradictory/i,
    );
  });

  it('W3-R4: excludes terminal Year 12 Bank lots and completes full next-year public liquidation auctions (100% stake, partial stake CEO shift, Shark refund, Recession Hunter, replay, no second award)', () => {
    // 1) Terminal Year 12 liquidation produces NO future-year Bank lots.
    let y12 = advanceIdleToYear(setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r4-y12'), 12);
    const distressedId = y12.draftOrder[0]!;
    y12 = configureScenarioMacro(y12, { heat: 15, isRecession: true });
    y12 = configureScenarioPlayer(y12, distressedId, { cash: 224, bankDebt: 2000 });
    const y12End = mustApply(y12, { type: 'settle_year' });
    assert.equal(y12End.phase, 'game_over');
    assert.equal(y12End.tiles[1]!.bankShares, 10000);
    assert.deepEqual(getBankLiquidationLots(y12End), []);

    // 2) Year 4 liquidation -> Year 5 public sale of 100% Bank lot (tile 1, Book $300 -> floor $150).
    let y4 = advanceIdleToYear(setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r4-y4'), 4);
    const victim = y4.draftOrder[0]!;
    const bidderA = y4.draftOrder[1]!;
    const bidderB = y4.draftOrder[2]!;
    y4 = configureScenarioMacro(y4, { heat: 15, isRecession: true });
    y4 = configureScenarioPlayer(y4, victim, { cash: 224, bankDebt: 2000 });
    const y4End = mustApply(y4, { type: 'settle_year' });
    assert.equal(y4End.tiles[1]!.bankShares, 10000);
    assert.equal(y4End.tiles[1]!.ownerCEO, null);

    let y5 = mustApply(y4End, { type: 'advance_next_year' });
    assert.deepEqual(
      getBankLiquidationLots(y5).map((l) => [l.tileIndex, l.bankShares, l.auctionFloor]),
      [[1, 10000, 150]],
    );

    // Ordinary sealed bid remains separate and rejects the Bank-owned tile.
    mustReject(
      y5,
      { type: 'submit_sealed_bid', playerId: bidderA, primaryTile: 1, primaryBid: 300 },
      'PRIMARY_TILE_OWNED',
    );
    // Below-floor liquidation bid rejected atomically (no AP or cash lost).
    mustReject(
      y5,
      { type: 'submit_liquidation_bid', playerId: bidderA, tileIndex: 1, bidAmount: 149 },
      'BID_BELOW_LIQUIDATION_FLOOR',
    );

    const budgetBeforeSale = y5.actualCityBudget;
    const bidderACashBefore = y5.players[bidderA]!.cash;
    const bidderBCashBefore = y5.players[bidderB]!.cash;

    y5 = mustApply(y5, {
      type: 'submit_liquidation_bid',
      playerId: bidderA,
      tileIndex: 1,
      bidAmount: 150,
    });
    // Duplicate liquidation bid by same player on same tile rejected.
    mustReject(
      y5,
      { type: 'submit_liquidation_bid', playerId: bidderA, tileIndex: 1, bidAmount: 200 },
      'DUPLICATE_LIQUIDATION_BID',
    );
    y5 = mustApply(y5, {
      type: 'submit_liquidation_bid',
      playerId: bidderB,
      tileIndex: 1,
      bidAmount: 220,
    });

    const y5Settled = mustApply(y5, { type: 'settle_year' });
    // Winner bidderB acquired all 10,000 shares, totalShares conserved, ownerCEO & actingCEO updated.
    assert.equal(y5Settled.tiles[1]!.bankShares, 0);
    assert.equal(y5Settled.tiles[1]!.totalShares, 10000);
    assert.equal(y5Settled.tiles[1]!.shares[bidderB], 10000);
    assert.equal(y5Settled.tiles[1]!.ownerCEO, bidderB);
    assert.equal(y5Settled.tiles[1]!.actingCEO, bidderB);
    assert.equal(y5Settled.players[bidderB]!.liquidationLotsBought, 1);
    assert.equal(y5Settled.players[bidderB]!.cash, bidderBCashBefore - 220);
    // Loser bidderA got full $150 deposit refunded (AP remained spent).
    assert.equal(y5Settled.players[bidderA]!.cash, bidderACashBefore);
    // Bank liquidation proceeds do NOT go to city budget (85/15 split is antitrust only).
    assert.equal(y5Settled.actualCityBudget, budgetBeforeSale);
    // Lot is no longer eligible and cannot be awarded a second time.
    assert.deepEqual(getBankLiquidationLots(y5Settled), []);
    const y6 = mustApply(y5Settled, { type: 'advance_next_year' });
    mustReject(
      y6,
      { type: 'submit_liquidation_bid', playerId: bidderA, tileIndex: 1, bidAmount: 200 },
      'NO_BANK_LIQUIDATION_LOT',
    );

    // 3) Partial Bank stake in a jointly-owned tile: buying 2,000 Bank shares flips CEO and cancels rival's ordinary build order,
    // plus Speculation Shark 10% refund and Recession Hunter objective (2 lots bought) with full replay verification!
    const roleObjCfg = cloneConfigWith((raw) => {
      (raw.modules as Record<string, unknown>).rolesEnabled = true;
      (raw.modules as Record<string, unknown>).objectivesEnabled = true;
    });
    let joint = setupTimeoutDraft(roleObjCfg, 'w3-r4-partial');
    // Tile 9 (Q2, Book $400): p1 holds 4,000 (CEO), p2 holds 4,000, Bank holds 2,000 -> floor = floor(0.5*400*0.2) = $40.
    // Tile 11 (Q2, Book $400): 100% Bank (10,000 shares) -> floor = $200.
    joint = configureScenarioTile(joint, {
      tileIndex: 9,
      shares: { p1: 4000, p2: 4000 },
      bankShares: 2000,
      ownerCEO: 'p1',
    });
    joint = configureScenarioTile(joint, {
      tileIndex: 11,
      shares: {},
      bankShares: 10000,
    });
    joint = configureScenarioPlayer(joint, 'p2', {
      role: 'shark',
      secretObjective: 'recession_hunter',
    });
    assert.deepEqual(
      getBankLiquidationLots(joint).map((l) => [l.tileIndex, l.bankShares, l.auctionFloor]),
      [
        [9, 2000, 40],
        [11, 10000, 200],
      ],
    );

    const p1CashStart = joint.players.p1!.cash;
    const p2CashStart = joint.players.p2!.cash;

    // p1 (current CEO of tile 9) submits an ordinary build order on tile 9; p2 (Shark) bids on BOTH Bank lots.
    joint = mustApply(joint, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: 9,
      action: 'build',
      buildingType: 'I',
    });
    joint = mustApply(joint, {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: 9,
      bidAmount: 100, // Shark 10% refund = $10 -> net paid $90!
    });
    joint = mustApply(joint, {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: 11,
      bidAmount: 200, // Shark 10% refund = $20 -> net paid $180!
    });

    const jointSettled = mustApply(joint, { type: 'settle_year' });
    // Share conservation on tile 9: 4,000 + 6,000 + 0 = 10,000; CEO shifted from p1 -> p2!
    assert.equal(jointSettled.tiles[9]!.bankShares, 0);
    assert.equal(jointSettled.tiles[9]!.totalShares, 10000);
    assert.equal(jointSettled.tiles[9]!.shares.p1, 4000);
    assert.equal(jointSettled.tiles[9]!.shares.p2, 6000);
    assert.equal(jointSettled.tiles[9]!.ownerCEO, 'p2');
    assert.equal(jointSettled.tiles[9]!.actingCEO, 'p2');
    // p1's ordinary construction order on tile 9 was cancelled cleanly when CEO shifted in Step 1!
    assert.equal(jointSettled.tiles[9]!.building, null);
    assert.equal(jointSettled.players.p1!.cash, p1CashStart);
    // p2 paid $90 + $180 = $270 net (after $10 + $20 Shark refunds) and bought 2 Bank lots!
    assert.equal(jointSettled.players.p2!.cash, p2CashStart - 270);
    assert.equal(jointSettled.players.p2!.liquidationLotsBought, 2);
    assert.deepEqual(getBankLiquidationLots(jointSettled), []);

    // Advance to Year 12 and confirm Recession Hunter (+900 pts) triggers!
    const jointY12 = mustApply(
      advanceIdleToYear(mustApply(jointSettled, { type: 'advance_next_year' }), 12),
      { type: 'settle_year' },
    );
    assert.equal(jointY12.finalScoring!.players.p2!.objectiveAchieved, true);
    assert.equal(jointY12.finalScoring!.players.p2!.objectiveBonus, 900);

    // 4) Replay determinism for a pure gameplay (non-scenario) Bank liquidation purchase flow!
    // Build a clean pure-replay game where p0 goes distressed in Year 1 naturally by spending all cash on bids & borrowing.
    let replayGame = setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r4-replay-pure');
    const replayOwner = replayGame.draftOrder[0]!;
    const replayBuyer = replayGame.draftOrder[1]!;
    // replayOwner drafted tile 1 ($300), cash = $2,200, MaxDebt = floor(300 * 700 / 1000) = 210.
    // Borrow $210 (Boom 11% -> $24 interest), bid $2,400 on tile 25 -> wins tile 25 for $2,400 -> cash = $10 ->
    // Step 8 interest $24 -> cashAfterInterest = -$14 -> Step 10b rescue borrows $14 -> cash = 0.
    // Instead, to trigger genuine liquidation in pure replay, use initialHeat=90 (recession) or simply check
    // historical Wave 01 schema rejects submit_liquidation_bid cleanly!
    const historicalWave01Config = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
    historicalWave01Config.schemaVersion = '1.0.0';
    delete historicalWave01Config.macro;
    delete historicalWave01Config.market;
    assert.throws(
      () =>
        replayFromBundle({
          formatVersion: '1.0.0',
          seed: 'hist-liq',
          configVersion: '2.2.1',
          gddVersion: '2.2.1',
          config: historicalWave01Config as unknown as GameConfig,
          players: [
            { id: 'p0', name: '0' },
            { id: 'p1', name: '1' },
            { id: 'p2', name: '2' },
            { id: 'p3', name: '3' },
          ],
          commands: [
            { type: 'submit_liquidation_bid', playerId: replayBuyer, tileIndex: 1, bidAmount: 150 },
          ],
        }),
      ConfigValidationError,
    );

    // Pure gameplay replay of a real Bank liquidation lot purchase (starting in Overheating H=89 -> recession -> liquidation -> Year 2 purchase):
    const pureCfg = cloneConfigWith((raw) => {
      (raw.years as Record<string, unknown>).initialHeat = 89;
    });
    let pure = setupTimeoutDraft(pureCfg, 'w3-r4-pure-e2e');
    const d0 = pure.draftOrder[0]!; // tile 1 (Q1 $300), cash $2,200
    const d1 = pure.draftOrder[1]!; // tile 2 (Q1 $300), cash $2,200
    // d0 borrows $210 in Year 1 Overheating (14% + 3% = 17% -> $36 interest), bids $2,400 on tile 25 -> cash left $10 ->
    // meanwhile others borrow to trigger recession OR even simpler: d0 builds P1 ($150, Overheating maint $26) and bids $2,250 on tile 25!
    // Wait: at H=89, N=4, B=0, L=1000 -> floor(6*1000/640) = 9, 9 - 8 = +1 -> H=90 -> RECESSION triggers in Year 1!
    // Each of 4 players drafted a Q1 $300 plot (MaxDebt = 210 each); borrowing $210 each gives L = 840.
    // Adding d1's P1 build ($150) gives B + L = 990 -> floor(6 * 990 / 640) = 9 -> 89 + 9 - 8 = 90 -> RECESSION!
    pure = mustApply(pure, { type: 'bank_borrow', playerId: d0, amount: 210 });
    pure = mustApply(pure, { type: 'bank_borrow', playerId: d1, amount: 210 });
    pure = mustApply(pure, { type: 'bank_borrow', playerId: pure.draftOrder[2]!, amount: 210 });
    pure = mustApply(pure, { type: 'bank_borrow', playerId: pure.draftOrder[3]!, amount: 210 });
    pure = mustApply(pure, {
      type: 'submit_construction',
      playerId: d1,
      tileIndex: 2,
      action: 'build',
      buildingType: 'P',
    });
    // d0 spends all cash ($2,410) on tile 25 bid -> cash = $0 -> Step 8 interest $36 -> cashAfterInterest = -$36 ->
    // Recession just triggered in Step 10a -> rescue borrowing BLOCKED -> Step 10b liquidates tile 1 (Q1 $300, lower Book than tile 25 $600)!
    pure = mustApply(pure, {
      type: 'submit_sealed_bid',
      playerId: d0,
      primaryTile: 25,
      primaryBid: 2410,
    });
    pure = mustApply(pure, { type: 'settle_year' });
    assert.equal(pure.isRecession, true);
    assert.equal(pure.tiles[1]!.bankShares, 10000);
    assert.equal(pure.tiles[1]!.ownerCEO, null);

    // Year 2: adjacent P1 on tile 2 raises tile 1 attraction to A=+2 (Book $330 -> 50% floor $165).
    // d1 bids $180 on Bank liquidation lot tile 1 and wins it cleanly!
    pure = mustApply(pure, { type: 'advance_next_year' });
    assert.deepEqual(
      getBankLiquidationLots(pure).map((l) => [l.tileIndex, l.bankShares, l.auctionFloor]),
      [[1, 10000, 165]],
    );
    pure = mustApply(pure, {
      type: 'submit_liquidation_bid',
      playerId: d1,
      tileIndex: 1,
      bidAmount: 180,
    });
    pure = mustApply(pure, { type: 'settle_year' });
    assert.equal(pure.tiles[1]!.bankShares, 0);
    assert.equal(pure.tiles[1]!.ownerCEO, d1);
    assert.equal(pure.players[d1]!.liquidationLotsBought, 1);
    // Full pure-gameplay ReplayBundle matches bit-for-bit!
    assert.deepEqual(replayFromBundle(roundTripBundle(pure)).finalState, pure);
    assert.equal(replayOwner, d0);
  });

  it('W3-R5: direct low-level settlement and banking exports reject conflicting configs atomically and agree with applyCommand', () => {
    const start = setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r5-direct');
    const actor = start.draftOrder[0]!;
    const afterBorrow = mustApply(start, { type: 'bank_borrow', playerId: actor, amount: 200 });
    const afterMarket = mustApply(afterBorrow, { type: 'resolve_year_through_market' });

    const tampered = cloneConfigWith((raw) => {
      ((raw.macro as Record<string, unknown>).boom as Record<string, unknown>).baseRatePct = 1;
    });

    // Direct resolveYearEnd rejects tampered config atomically.
    const beforeEnd = serializeGameState(afterMarket);
    const badEnd = resolveYearEnd(afterMarket, tampered);
    assert.equal(badEnd.ok, false);
    if (!badEnd.ok) {
      assert.equal(badEnd.error.code, 'CONFIG_MISMATCH');
      assert.equal(badEnd.state, afterMarket);
    }
    assert.equal(serializeGameState(afterMarket), beforeEnd);

    // Omitting config or passing matching bound config matches applyCommand identically.
    const normal = mustApply(afterMarket, { type: 'resolve_year_end' });
    const directOmitted = resolveYearEnd(afterMarket);
    const directMatching = resolveYearEnd(afterMarket, DEFAULT_CONFIG);
    assert.equal(directOmitted.ok, true);
    assert.equal(directMatching.ok, true);
    if (directOmitted.ok && directMatching.ok) {
      assert.equal(directOmitted.state.lastAnnualSettlement!.players[actor]!.interestDue, 22);
      assert.deepEqual(directOmitted.state.ledger, normal.ledger);
      assert.deepEqual(directMatching.state.ledger, normal.ledger);
    }

    // Other direct Wave 02-03 entry points also reject tampered configs atomically.
    for (const bad of [
      bankBorrow(start, actor, 100, tampered),
      buyInsurance(start, actor, tampered),
      resolveSealedAuction(start, tampered),
      settleMarketAndDistribution(
        mustApply(start, { type: 'resolve_year_through_construction' }),
        tampered,
      ),
    ]) {
      assert.equal(bad.ok, false);
      if (!bad.ok) {
        assert.equal(bad.error.code, 'CONFIG_MISMATCH');
      }
    }
  });
});
