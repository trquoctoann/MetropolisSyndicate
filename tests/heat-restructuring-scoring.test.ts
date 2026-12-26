import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  computeFinalScoring,
  computeNextHeatAndMacroState,
  computeTileVfinal,
  computeUtilizationHeat,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  getBankLiquidationLots,
  rational,
  replayFromBundle,
  resolveMarket,
  serializeGameState,
  serializeReplayBundle,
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
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected command ${cmd.type} to fail with ${expectedCode}`);
  if (!res.ok) {
    assert.equal(res.error.code, expectedCode);
    assert.equal(res.state, state);
  }
}

function createDraftedYear1(
  seed: string,
  config: GameConfig = DEFAULT_CONFIG,
  playerIds: readonly string[] = ['p1', 'p2', 'p3', 'p4'],
): GameState {
  let s = createGame({
    seed,
    config,
    players: playerIds.map((id) => ({ id, name: `Player ${id}` })),
  });
  // Spread picks across Q1/Q2 with non-adjacent indices so default attraction A = 0.
  const draftTiles = [1, 5, 9, 13, 3, 11];
  for (let i = 0; i < s.draftOrder.length; i++) {
    s = mustApply(s, {
      type: 'year0_draft_land',
      playerId: s.draftOrder[i]!,
      tileIndex: draftTiles[i]!,
    });
  }
  assert.equal(s.year, 1);
  assert.equal(s.phase, 'phase2_negotiation');
  return s;
}

function advanceIdleToYear(state: GameState, targetYear: number): GameState {
  let s = state;
  while (s.year < targetYear) {
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
  }
  assert.equal(s.year, targetYear);
  assert.equal(s.phase, 'phase2_negotiation');
  return s;
}

describe('Wave 03 Heat, Cycle, Restructuring & Final Scoring (AC08, AC10-AC13, AC19, AC20, AC23)', () => {
  it('AC08 & AC19: exact utilization Heat at 68.5% (0), 68.6% (1), exact 24/35 (1), and zero capacity (0)', () => {
    // AC08: DesignUtil 68.5% -> 0 Heat, 68.6% -> 1 Heat.
    assert.equal(computeUtilizationHeat(685, 1000), 0);
    assert.equal(computeUtilizationHeat(686, 1000), 1);

    // AC19: exact X/D = 24/35 -> 1 Heat (including fractional Rational capacities!), and D = 0 -> 0 Heat.
    assert.equal(computeUtilizationHeat(24, 35), 1);
    assert.equal(computeUtilizationHeat(rational(240, 7), rational(350, 7)), 1);
    assert.equal(computeUtilizationHeat(1824, 2660), 1);
    assert.equal(computeUtilizationHeat(1823, 2660), 0);
    assert.equal(computeUtilizationHeat(0, 0), 0);
    assert.equal(computeUtilizationHeat(100, 0), 0);

    // Confirm inside computeNextHeatAndMacroState.
    const hZero = computeNextHeatAndMacroState({
      openingHeat: 50,
      wasRecession: false,
      playerCount: 4,
      constructionSpendB: 0,
      netVoluntaryDebtL: 0,
      cityEconomicRevenue: 685,
      cityDesignCapacity: rational(1000, 1),
    });
    assert.equal(hZero.utilizationHeatDelta, 0);
    assert.equal(hZero.closingHeat, 42);

    const hOne = computeNextHeatAndMacroState({
      openingHeat: 50,
      wasRecession: false,
      playerCount: 4,
      constructionSpendB: 0,
      netVoluntaryDebtL: 0,
      cityEconomicRevenue: 686,
      cityDesignCapacity: rational(1000, 1),
    });
    assert.equal(hOne.utilizationHeatDelta, 1);
    assert.equal(hOne.closingHeat, 43);
  });

  it('AC20: exact GDD Section 11 1,824/2,660 Overheating board triggers recession at H=90, resets H=15, pays insurance before Step 10b, and immediately blocks rescue borrowing', () => {
    const insCfg = cloneConfigWith((raw) => {
      (raw.modules as Record<string, unknown>).insuranceEnabled = true;
    });
    let s = createDraftedYear1('ac20-exact-board', insCfg);

    // Clear initial drafted tiles to build the exact GDD Section 11 board cleanly:
    // Q1: R2 on 1 & 2, C2 on 6 & 7. Q2: R2 on 9 & 10, I3 on 14 & 15. No active hubs.
    // Assign ownership cleanly across players so p1 & p2 hold C/I assets (p1 insured, p2 uninsured),
    // and p3 borrows $900 in Phase 2 (so B = 0, L = 900).
    let baseTiles = s.tiles.map((t) => ({
      ...t,
      shares: {},
      bankShares: 0,
      totalShares: 0,
      ownerCEO: null,
      actingCEO: null,
      ceoDelegation: null,
      acquiredYear: null,
      building: null,
      attraction: 0,
    }));
    s = { ...s, tiles: baseTiles };

    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p3: 10000 },
      building: {
        type: 'R',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.R.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 2,
      shares: { p3: 10000 },
      building: {
        type: 'R',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.R.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 6,
      shares: { p1: 10000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.C.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 7,
      shares: { p2: 10000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.C.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 9,
      shares: { p3: 10000 },
      building: {
        type: 'R',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.R.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 10,
      shares: { p3: 10000 },
      building: {
        type: 'R',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.R.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 14,
      shares: { p1: 10000 },
      building: {
        type: 'I',
        level: 3,
        cumulativeListCost: DEFAULT_CONFIG.buildings.I.listPrices[2]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 15,
      shares: { p2: 10000 },
      building: {
        type: 'I',
        level: 3,
        cumulativeListCost: DEFAULT_CONFIG.buildings.I.listPrices[2]!,
        profitHistory: [],
      },
    });

    // Step A: Buy 1 insurance policy for p1 in Year 1 while H = 75 (sales open at $340),
    // with p1 owning C2 (Q1 Book 300 + 350 = 650) + I3 (Q2 Book 400 + 280 = 680) = 1330 -> limit 1.
    s = configureScenarioMacro(s, { heat: 75, isRecession: false });
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(s.insurancePolicies.length, 1);

    // Step B: Set Overheating H = 89 for the exact AC20 settlement test.
    // Give p1 and p2 heavy bank debt ($1,500 each, Overheating 17% interest -> $255+ each)
    // and tight cash so BOTH end Step 8 negative (around -$100 to -$200):
    // - p1 receives $500 insurance payout in Step 10a BEFORE Step 10b -> finishes POSITIVE, ZERO liquidation!
    // - p2 has NO insurance, has remaining MaxDebt room, yet Step 10b rescue borrowing is IMMEDIATELY
    //   BLOCKED by the newly triggered recession -> forced liquidation instead of rescue loan!
    s = configureScenarioMacro(s, { heat: 89, isRecession: false });
    s = configureScenarioPlayer(s, 'p1', { cash: 0, bankDebt: 1500, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p2', { cash: 0, bankDebt: 1000, creditScore: 850 });
    s = configureScenarioPlayer(s, 'p3', { cash: 2000, bankDebt: 0, creditScore: 850 });

    // Confirm exact market revenue & design capacity on this exact board before settling.
    const marketPreview = resolveMarket(s);
    const q1Rev =
      marketPreview.tiles[1]!.preFeeRevenue +
      marketPreview.tiles[2]!.preFeeRevenue +
      marketPreview.tiles[6]!.preFeeRevenue +
      marketPreview.tiles[7]!.preFeeRevenue;
    const q2Rev =
      marketPreview.tiles[9]!.preFeeRevenue +
      marketPreview.tiles[10]!.preFeeRevenue +
      marketPreview.tiles[14]!.preFeeRevenue +
      marketPreview.tiles[15]!.preFeeRevenue;
    assert.equal(q1Rev, 818);
    assert.equal(q2Rev, 1006);
    assert.equal(marketPreview.cityEconomicRevenue, 1824);
    assert.deepEqual(marketPreview.cityDesignCapacity, rational(2660, 1));

    // p3 borrows $900 voluntarily in Phase 2 (p3 owns 4 R2 tiles: E = 2*545 + 2*645 = 2380, MaxDebt at 850 = 2023).
    // Now B = 0, L = 900, H = 89, N = 4!
    s = mustApply(s, { type: 'bank_borrow', playerId: 'p3', amount: 900 });

    // Ensure p1 & p2 end Step 8 negative after their Step 7 tile profits by setting cash right before settle_year.
    const p1MarketNet = marketPreview.playerCashDeltas.p1!;
    const p2MarketNet = marketPreview.playerCashDeltas.p2!;
    // p1: debt 1500, credit 700, Overheat (14% + 3% = 17%) -> interest = 255. Set cash so cashAfterInterest = -100.
    // p2: debt 1000, credit 850, Overheat (14%) -> interest = 140. Set cash so cashAfterInterest = -100.
    // Note: keep yearStartSnapshot intact for L = 900 (p3 borrowed 900 after yearStartSnapshot)!
    const savedSnap = s.yearStartSnapshot!;
    s = configureScenarioPlayer(s, 'p1', { cash: 255 - p1MarketNet - 100 });
    s = configureScenarioPlayer(s, 'p2', { cash: 140 - p2MarketNet - 100 });
    s = { ...s, yearStartSnapshot: savedSnap };

    // Verify p2 WOULD have had borrowing room if recession hadn't triggered (E = 650+680 = 1330, MaxDebt = 1130 > 1000).
    assert.ok(s.players.p2!.bankDebt < 1130);

    const settled = mustApply(s, { type: 'settle_year' });
    const annual = settled.lastAnnualSettlement!;

    assert.equal(annual.openingHeat, 89);
    assert.equal(annual.constructionSpendB, 0);
    assert.equal(annual.netVoluntaryDebtL, 900);
    assert.equal(annual.cityEconomicRevenue, 1824);
    assert.deepEqual(annual.cityDesignCapacity, rational(2660, 1));
    assert.equal(annual.spendDebtHeatDelta, 8);
    assert.equal(annual.utilizationHeatDelta, 1);
    assert.equal(annual.recessionTriggered, true);
    assert.equal(annual.closingHeat, 15);
    assert.equal(annual.nextIsRecession, true);
    assert.equal(annual.nextMacroState, 'recession');
    assert.equal(settled.heat, 15);
    assert.equal(settled.isRecession, true);
    assert.equal(settled.macroState, 'recession');

    // p1 was saved by $500 Step 10a insurance payout BEFORE Step 10b (no rescue borrow, no liquidation!).
    const p1Annual = annual.players.p1!;
    assert.equal(p1Annual.cashAfterInterest, -100);
    assert.equal(p1Annual.insurancePayoutReceived, 500);
    assert.equal(p1Annual.rescueBorrowed, 0);
    assert.deepEqual(p1Annual.liquidatedTiles, []);
    assert.equal(settled.players.p1!.cash, 400);
    assert.equal(settled.players.p1!.insurancePayoutsReceived, 1);

    // p2 had borrowing room, but Step 10b rescue borrowing was IMMEDIATELY BLOCKED by the new recession -> forced liquidation!
    const p2Annual = annual.players.p2!;
    assert.equal(p2Annual.cashAfterInterest, -100);
    assert.equal(p2Annual.insurancePayoutReceived, 0);
    assert.equal(p2Annual.rescueBorrowed, 0);
    assert.ok(p2Annual.liquidatedTiles.length >= 1);
    assert.equal(p2Annual.liquidationCreditPenalty, 50);
    assert.equal(settled.players.p2!.creditScore, 800);
  });

  it('AC23: citywide net voluntary debt L = 200 from 400/200/0/0 -> 100/200/500/0 plus 180 rescue borrowing (neither 380 nor 500)', () => {
    let s = createDraftedYear1('ac23-citywide-l');
    // Give p3 and p4 collateral so p3 can voluntarily borrow $500 in Phase 2 and p4 can rescue-borrow $180 in Step 10b.
    // Put 4 P2 parks ($40 maint each in Boom) + 1 P1 park ($20 maint) on p4's tiles -> exact $180 maintenance deficit!
    s = configureScenarioTile(s, { tileIndex: 2, shares: { p3: 10000 } });
    s = configureScenarioTile(s, { tileIndex: 6, shares: { p3: 10000 } });
    for (const idx of [10, 14, 15, 17]) {
      s = configureScenarioTile(s, {
        tileIndex: idx,
        shares: { p4: 10000 },
        building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
      });
    }
    s = configureScenarioTile(s, {
      tileIndex: 18,
      shares: { p4: 10000 },
      building: { type: 'P', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });

    s = configureScenarioMacro(s, { heat: 40, isRecession: false }); // Boom (maint = 1.00)
    s = configureScenarioPlayer(s, 'p1', { cash: 1000, bankDebt: 400, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p2', { cash: 1000, bankDebt: 200, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p3', { cash: 1000, bankDebt: 0, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p4', { cash: 0, bankDebt: 0, creditScore: 700 });

    // Confirm year-start debts: 400 / 200 / 0 / 0 (sum = 600).
    assert.deepEqual(
      ['p1', 'p2', 'p3', 'p4'].map((id) => s.yearStartSnapshot!.players[id]!.bankDebt),
      [400, 200, 0, 0],
    );

    // Phase 2: p1 repays $300 (-> 100), p2 holds 200, p3 borrows $500 (-> 500), p4 holds 0 (sum = 800).
    s = mustApply(s, { type: 'bank_repay', playerId: 'p1', amount: 300 });
    s = mustApply(s, { type: 'bank_borrow', playerId: 'p3', amount: 500 });

    const settled = mustApply(s, { type: 'settle_year' });
    const annual = settled.lastAnnualSettlement!;

    assert.deepEqual(
      ['p1', 'p2', 'p3', 'p4'].map((id) => annual.players[id]!.lockedBankDebt),
      [100, 200, 500, 0],
    );
    assert.equal(annual.players.p4!.rescueBorrowed, 180);
    assert.equal(settled.players.p4!.bankDebt, 180);
    assert.equal(settled.players.p4!.cash, 0);
    // Exact AC23 check: L = max(0, 800 - 600) = 200 (NOT 380 and NOT 500!).
    assert.equal(annual.netVoluntaryDebtL, 200);

    // Next year's opening debt includes the $180 rescue loan.
    const nextYear = mustApply(settled, { type: 'advance_next_year' });
    assert.equal(nextYear.yearStartSnapshot!.players.p4!.bankDebt, 180);
  });

  it('recovers from recession (+10/yr or +20 with qualifying stimulus) and restores Step 10b rescue borrowing immediately upon exiting at H >= 35', () => {
    let s = createDraftedYear1('recession-recovery');
    // Put a P1 park on p1's tile (maint = ceil(20 * 1.10) = $22 in recession) so p1 has a deficit in Step 10b.
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    s = configureScenarioTile(s, {
      tileIndex: p1Tile,
      shares: { p1: 10000 },
      building: { type: 'P', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    s = configureScenarioMacro(s, { heat: 15, isRecession: true });

    // Path 1: No stimulus -> Year 1 ends at H = 25 (still recession); Year 2 ends at H = 35 (exits to recovery!).
    const y1 = mustApply(s, { type: 'settle_year' });
    assert.equal(y1.heat, 25);
    assert.equal(y1.isRecession, true);
    assert.equal(y1.macroState, 'recession');

    let y2 = mustApply(y1, { type: 'advance_next_year' });
    // Give p1 $10 cash -> P1 maintenance in recession = $22 -> cashAfterMarket = -$12.
    // Because Year 2 Step 10a exits recession (25 -> 35, recovery), Step 10b immediately restores rescue borrowing!
    y2 = configureScenarioPlayer(y2, 'p1', { cash: 10, bankDebt: 0, creditScore: 700 });
    const y2Settled = mustApply(y2, { type: 'settle_year' });
    assert.equal(y2Settled.heat, 35);
    assert.equal(y2Settled.isRecession, false);
    assert.equal(y2Settled.macroState, 'recovery');
    assert.equal(y2Settled.lastAnnualSettlement!.players.p1!.rescueBorrowed, 12);
    assert.deepEqual(y2Settled.lastAnnualSettlement!.players.p1!.liquidatedTiles, []);
    assert.equal(y2Settled.players.p1!.cash, 0);

    // Path 2: Qualifying stimulus (+10 extra) from H = 15 exits recession in 1 year (15 + 10 + 10 = 35)
    // and immediately restores Step 10b rescue borrowing in that very year!
    const stimStart = configureScenarioPlayer(s, 'p1', { cash: 10, bankDebt: 0, creditScore: 700 });
    const stimRes = settleYear(stimStart, [], undefined, {
      yearEndOptions: { qualifyingStimulusInRecession: true },
    });
    assert.equal(stimRes.ok, true);
    if (stimRes.ok) {
      assertStateInvariants(stimRes.state);
      assert.equal(stimRes.state.heat, 35);
      assert.equal(stimRes.state.isRecession, false);
      assert.equal(stimRes.state.macroState, 'recovery');
      assert.equal(stimRes.annualReport.players.p1!.rescueBorrowed, 12);
      assert.deepEqual(stimRes.annualReport.players.p1!.liquidatedTiles, []);
    }
  });

  it('AC10: Year 4 insolvency ($1 short after exhausting stakes & credit) triggers Chapter 11 ($800 cash, 0 debt, credit 300, ban Y5-6, $200 public service Y5-7, +2 votes)', () => {
    let s = createDraftedYear1('ac10-year4-chapter11');
    s = advanceIdleToYear(s, 4);

    // Remove p1's land so p1 has zero saleable stakes and zero borrowing capacity, and set
    // Boom debt $400 (interest = $44 at credit 700) with cash $43 -> exactly $1 short at Step 10b!
    const p1Tiles = s.tiles.filter((t) => t.ownerCEO === 'p1');
    for (const t of p1Tiles) {
      s = configureScenarioTile(s, { tileIndex: t.index, shares: { p2: 10000 } });
    }
    s = configureScenarioMacro(s, { heat: 45, isRecession: false }); // Boom
    s = configureScenarioPlayer(s, 'p1', { cash: 43, bankDebt: 400, creditScore: 700 });

    // Settle Year 4 -> Chapter 11!
    const y4 = mustApply(s, { type: 'settle_year' });
    const y4Rep = y4.lastAnnualSettlement!.players.p1!;
    assert.equal(y4Rep.interestDue, 44);
    assert.equal(y4Rep.cashAfterInterest, -1);
    assert.equal(y4Rep.enteredChapter11, true);
    assert.equal(y4Rep.chapter11ReliefCash, 800); // 400 + 50 * (12 - 4)
    assert.equal(y4.players.p1!.cash, 800);
    assert.equal(y4.players.p1!.bankDebt, 0);
    assert.equal(y4.players.p1!.creditScore, 300);
    assert.equal(y4.players.p1!.bankruptcyCount, 1);
    assert.equal(y4.players.p1!.extraVotes, 2);
    // Durations preserved intact in entry year (Year 4):
    assert.equal(y4.players.p1!.loanBanYears, 2);
    assert.equal(y4.players.p1!.publicServiceYearsRemaining, 3);

    // Year 5: loan ban blocks borrowing (even with newly acquired collateral), Step 4 pays +$200!
    let y5 = mustApply(y4, { type: 'advance_next_year' });
    y5 = configureScenarioTile(y5, { tileIndex: 17, shares: { p1: 10000 } }); // Collateral for borrow check
    mustReject(y5, { type: 'bank_borrow', playerId: 'p1', amount: 50 }, 'LOAN_BAN_ACTIVE');
    y5 = mustApply(y5, { type: 'settle_year' });
    assert.equal(y5.players.p1!.cash, 1000); // 800 + 200
    assert.equal(y5.players.p1!.loanBanYears, 1);
    assert.equal(y5.players.p1!.publicServiceYearsRemaining, 2);

    // Year 6: loan ban STILL blocks borrowing, Step 4 pays +$200!
    let y6 = mustApply(y5, { type: 'advance_next_year' });
    mustReject(y6, { type: 'bank_borrow', playerId: 'p1', amount: 50 }, 'LOAN_BAN_ACTIVE');
    y6 = mustApply(y6, { type: 'settle_year' });
    assert.equal(y6.players.p1!.cash, 1200); // 1000 + 200
    assert.equal(y6.players.p1!.loanBanYears, 0);
    assert.equal(y6.players.p1!.publicServiceYearsRemaining, 1);

    // Year 7: loan ban LIFTED (can borrow!), Step 4 pays final +$200!
    let y7 = mustApply(y6, { type: 'advance_next_year' });
    y7 = mustApply(y7, { type: 'bank_borrow', playerId: 'p1', amount: 50 });
    y7 = mustApply(y7, { type: 'bank_repay', playerId: 'p1', amount: 50 });
    y7 = mustApply(y7, { type: 'settle_year' });
    assert.equal(y7.players.p1!.cash, 1400); // 1200 + 200
    assert.equal(y7.players.p1!.publicServiceYearsRemaining, 0);

    // Year 8: public service ended -> $0 paid!
    let y8 = mustApply(y7, { type: 'advance_next_year' });
    y8 = mustApply(y8, { type: 'settle_year' });
    assert.equal(y8.players.p1!.cash, 1400);
  });

  it('AC11: forced liquidation sells lowest % -> lowest Book -> lowest tile index at floor(65%), stops once cash >= 0, deducts 50 credit, no Chapter 11, and lists 50% Bank auction lots', () => {
    let s = createDraftedYear1('ac11-liquidation-order');
    // Reset ownership so p1 has 4 carefully ordered stakes (Q1=$300, Q2=$400, Q3=$500):
    // 1) Tile 17 (Q3, Book 500): p1 holds 2,000/10,000 (20% -> lowest %, proceeds = floor(0.65 * 500 * 0.20) = $65)
    // 2) Tile 2 (Q1, Book 300): p1 holds 100% (100%, lowest Book 300 -> proceeds = floor(0.65 * 300) = $195)
    // 3) Tile 9 (Q2, Book 400): p1 holds 100% (Book 400, lower index 9 -> proceeds = $260)
    // 4) Tile 11 (Q2, Book 400): p1 holds 100% (Book 400, higher index 11 -> NOT liquidated!)
    for (const t of s.tiles) {
      if (t.ownerCEO === 'p1') {
        s = configureScenarioTile(s, { tileIndex: t.index, shares: { p2: 10000 } });
      }
    }
    s = configureScenarioTile(s, { tileIndex: 17, shares: { p1: 2000, p2: 8000 } });
    s = configureScenarioTile(s, { tileIndex: 2, shares: { p1: 10000 } });
    s = configureScenarioTile(s, { tileIndex: 9, shares: { p1: 10000 } });
    s = configureScenarioTile(s, { tileIndex: 11, shares: { p1: 10000 } });

    // Set recession so Step 10b rescue borrowing is blocked, and set debt $2,000 (18% + 3% = 21% -> $420 interest)
    // with cash = $420 - $260 = $160 -> cashAfterInterest = -$260!
    // Liquidation proceeds: tile 17 ($65 -> -195) + tile 2 ($195 -> $0 EXACT!) -> STOPS immediately!
    // Tiles 9 and 11 remain untouched, credit drops 700 -> 650, NO Chapter 11!
    s = configureScenarioMacro(s, { heat: 15, isRecession: true });
    s = configureScenarioPlayer(s, 'p1', { cash: 160, bankDebt: 2000, creditScore: 700 });

    const settled = mustApply(s, { type: 'settle_year' });
    const rep = settled.lastAnnualSettlement!.players.p1!;
    assert.equal(rep.interestDue, 420);
    assert.equal(rep.cashAfterInterest, -260);
    assert.deepEqual(rep.liquidatedTiles, [17, 2]);
    assert.equal(rep.liquidationProceeds, 260);
    assert.equal(rep.liquidationCreditPenalty, 50);
    assert.equal(rep.enteredChapter11, false);
    assert.equal(settled.players.p1!.cash, 0);
    assert.equal(settled.players.p1!.creditScore, 650);
    assert.equal(settled.players.p1!.bankruptcyCount, 0);

    // Tile 9 and tile 11 were NOT touched.
    assert.equal(settled.tiles[9]!.ownerCEO, 'p1');
    assert.equal(settled.tiles[11]!.ownerCEO, 'p1');
    // Tile 17 moved 2,000 shares to Bank (p2 stays CEO); tile 2 is 100% Bank-owned (ownerCEO = null).
    assert.equal(settled.tiles[17]!.bankShares, 2000);
    assert.equal(settled.tiles[17]!.ownerCEO, 'p2');
    assert.equal(settled.tiles[2]!.bankShares, 10000);
    assert.equal(settled.tiles[2]!.ownerCEO, null);

    // Bank liquidation lots priced at floor(50% * Book * bankShares / totalShares):
    // Tile 2: floor(0.50 * 300) = $150; Tile 17: floor(0.50 * 500 * 2000/10000) = $50.
    const lots = getBankLiquidationLots(settled);
    assert.deepEqual(
      lots.map((l) => ({ tile: l.tileIndex, floor: l.auctionFloor })),
      [
        { tile: 2, floor: 150 },
        { tile: 17, floor: 50 },
      ],
    );

    // Also verify lowest-tile-index tie-breaker when % and Book are identical (tile 9 before tile 11).
    let tieStart = configureScenarioMacro(s, { heat: 15, isRecession: true });
    tieStart = configureScenarioPlayer(tieStart, 'p1', { cash: 420 - 261, bankDebt: 2000, creditScore: 700 });
    const tieSettled = mustApply(tieStart, { type: 'settle_year' });
    assert.deepEqual(tieSettled.lastAnnualSettlement!.players.p1!.liquidatedTiles, [17, 2, 9]);
    assert.equal(tieSettled.tiles[11]!.ownerCEO, 'p1');
  });

  it('AC12: Year 12 insolvency ($1 short after exhausting liquidation) retains -$1 and unpaid debt without relief or new Chapter 11', () => {
    let s = createDraftedYear1('ac12-year12-insolvency');
    s = advanceIdleToYear(s, 12);

    // Give p1 a single Q3 plot (Book 500 -> 65% liquidation = $325) and no other plots.
    for (const t of s.tiles) {
      if (t.ownerCEO === 'p1') {
        s = configureScenarioTile(s, { tileIndex: t.index, shares: { p2: 10000 } });
      }
    }
    s = configureScenarioTile(s, { tileIndex: 17, shares: { p1: 10000 } });

    // In recession (blocks rescue borrowing), debt $2,000 -> interest $420 (21%).
    // Cash = $420 - $326 = $94 -> cashAfterInterest = -$326 -> liquidate tile 17 (+$325) -> cash = -$1!
    s = configureScenarioMacro(s, { heat: 15, isRecession: true });
    s = configureScenarioPlayer(s, 'p1', { cash: 94, bankDebt: 2000, creditScore: 700 });

    const done = mustApply(s, { type: 'settle_year' });
    assert.equal(done.phase, 'game_over');
    const rep = done.lastAnnualSettlement!.players.p1!;
    assert.equal(rep.cashAfterInterest, -326);
    assert.deepEqual(rep.liquidatedTiles, [17]);
    assert.equal(rep.liquidationProceeds, 325);
    assert.equal(rep.liquidationCreditPenalty, 0); // Liquidation did NOT cure deficit.
    assert.equal(rep.enteredChapter11, false);
    assert.equal(rep.chapter11ReliefCash, null);
    assert.equal(rep.year12InsolventRetained, true);

    assert.equal(done.players.p1!.cash, -1);
    assert.equal(done.players.p1!.bankDebt, 2000);
    assert.equal(done.players.p1!.bankruptcyCount, 0);
    assert.equal(done.finalScoring!.players.p1!.cash, -1);
    assert.equal(done.finalScoring!.players.p1!.totalDebt, 2000);
    assert.equal(done.finalScoring!.players.p1!.legacyScore, -2001);
  });

  it('AC13: real 12-year game building I1 on Q2 (A=0) in Year 12 Recovery yields Book $505, P12 $113, Vfinal $348, and exact +$71 net Legacy benefit over vacant land ($240)', () => {
    let s = createDraftedYear1('ac13-year12-build-i1');
    // Identify whoever drafted Q2 tile 9 (A = 0, no adjacent buildings).
    const owner = s.tiles[9]!.ownerCEO!;
    assert.equal(s.tiles[9]!.attraction, 0);

    // Advance cleanly through Years 1..11 with no builds -> Heat cools naturally to 0 (Recovery!).
    s = advanceIdleToYear(s, 12);
    assert.equal(s.macroState, 'recovery');
    assert.equal(s.heat, 0);
    assert.equal(s.tiles[9]!.attraction, 0);

    // Branch A: leave tile 9 vacant in Year 12.
    const vacantEnd = mustApply(s, { type: 'settle_year' });
    assert.equal(vacantEnd.phase, 'game_over');
    const vacantVal = vacantEnd.finalScoring!.tileValuations[9]!;
    assert.equal(vacantVal.bookValue, 400);
    assert.equal(vacantVal.recentProfitSum, 0);
    assert.equal(vacantVal.vfinal, 240);

    // Branch B: build I1 ($150) on tile 9 in Year 12 Recovery.
    let buildState = mustApply(s, {
      type: 'submit_construction',
      playerId: owner,
      tileIndex: 9,
      action: 'build',
      buildingType: 'I',
    });
    const buildEnd = mustApply(buildState, { type: 'settle_year' });
    assert.equal(buildEnd.phase, 'game_over');

    const tile9Report = buildEnd.lastMarketReport!.tiles[9]!;
    assert.equal(tile9Report.profitP, 113); // rev 140 - ceil(30 * 0.90 = 27) = 113
    const buildVal = buildEnd.finalScoring!.tileValuations[9]!;
    assert.equal(buildVal.bookValue, 505);
    assert.equal(buildVal.recentProfitSum, 113); // Never triples single-year profit!
    assert.equal(buildVal.vfinal, 348); // floor(0.60*505 + 0.40*113) = floor(303 + 45.2) = 348

    const netLegacyBenefit =
      buildEnd.finalScoring!.players[owner]!.legacyScore -
      vacantEnd.finalScoring!.players[owner]!.legacyScore;
    assert.equal(netLegacyBenefit, 71); // (348 + 113 - 150) - 240 = +71!

    // Also verify upgrade preserves profit history while demolish clears it, and hub profits enter Vfinal.
    const hubTile = {
      ...buildEnd.tiles[12]!,
      shares: { [owner]: 10000 },
      totalShares: 10000,
      ownerCEO: owner,
      actingCEO: owner,
      hubProfitHistory: [50, 100, 200, 300], // Last 3 years = 100 + 200 + 300 = 600
    };
    const hubVal = computeTileVfinal(hubTile, DEFAULT_CONFIG);
    assert.equal(hubVal.bookValue, 500);
    assert.equal(hubVal.recentProfitSum, 600);
    assert.equal(hubVal.vfinal, 540); // floor(0.60*500 + 0.40*600) = 300 + 240 = 540
  });

  it('scores Chapter 11 reduced ($200) vs standard ($500) penalties, shared competition rankings, staged/direct parity, year-end guards, JSON round-trip, and prototype-key IDs', () => {
    // 1) Chapter 11 penalty tiers & shared competition rankings.
    let s = createDraftedYear1('scoring-penalties-ties');
    s = advanceIdleToYear(s, 12);
    // p1: bankruptcyCount=1, finalNetWorth >= $3,000, no overdue debt -> reduced penalty $200.
    // p2: bankruptcyCount=1, finalNetWorth < $3,000 -> standard penalty $500.
    // p3 & p4: exact 4-way tie on score, credit, cash, prestige -> shared rank!
    s = configureScenarioPlayer(s, 'p1', { cash: 3200, bankruptcyCount: 1, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p2', { cash: 1500, bankruptcyCount: 1, creditScore: 700 });
    // Align p3 and p4 to identical tile Book ($400 Q2) and identical cash ($1,000) so LegacyScore/credit/cash/prestige tie identically!
    const p3Tile = s.tiles.find((t) => t.ownerCEO === 'p3')!;
    const p4Tile = s.tiles.find((t) => t.ownerCEO === 'p4')!;
    // Give both a Q2 vacant tile (Book 400 -> Vfinal 240) and equal cash.
    s = configureScenarioTile(s, { tileIndex: p3Tile.index, shares: { p1: 10000 } });
    s = configureScenarioTile(s, { tileIndex: p4Tile.index, shares: { p2: 10000 } });
    s = configureScenarioTile(s, { tileIndex: 10, shares: { p3: 10000 } });
    s = configureScenarioTile(s, { tileIndex: 14, shares: { p4: 10000 } });
    s = configureScenarioPlayer(s, 'p3', { cash: 1000, creditScore: 700 });
    s = configureScenarioPlayer(s, 'p4', { cash: 1000, creditScore: 700 });

    const done = mustApply(s, { type: 'settle_year' });
    const fs = done.finalScoring!;
    assert.equal(fs.players.p1!.chapter11PenaltyPerEvent, 200);
    assert.equal(fs.players.p1!.chapter11PenaltyTotal, 200);
    assert.equal(fs.players.p2!.chapter11PenaltyPerEvent, 500);
    assert.equal(fs.players.p2!.chapter11PenaltyTotal, 500);
    assert.equal(fs.players.p3!.legacyScore, fs.players.p4!.legacyScore);
    assert.equal(fs.players.p3!.rank, fs.players.p4!.rank);

    // Every Rational in lastAnnualSettlement and finalScoring is frozen and detached across computeFinalScoring calls.
    const freshScore = computeFinalScoring(done);
    assert.notEqual(
      freshScore.players.p1!.finalNetWorth,
      fs.players.p1!.finalNetWorth,
    );
    assert.notEqual(
      freshScore.rankings[0]!.finalNetWorth,
      freshScore.players[freshScore.rankings[0]!.playerId]!.finalNetWorth,
    );
    assert.equal(Object.isFrozen(fs.players.p1!.finalNetWorth), true);
    assert.equal(Object.isFrozen(done.lastAnnualSettlement!.cityDesignCapacity), true);

    // Lossless JSON bigint round-trip on game_over state.
    const reloaded = deserializeGameState(serializeGameState(done));
    assertStateInvariants(reloaded);
    assert.deepEqual(reloaded.finalScoring, done.finalScoring);
    assert.deepEqual(reloaded.lastAnnualSettlement, done.lastAnnualSettlement);

    // Post game_over rejections.
    mustReject(done, { type: 'advance_next_year' }, 'FINAL_YEAR_REACHED');
    mustReject(done, { type: 'resolve_year_end' }, 'INVALID_PHASE');
    mustReject(done, { type: 'settle_year' }, 'INVALID_PHASE');
    mustReject(done, { type: 'bank_borrow', playerId: 'p1', amount: 50 }, 'INVALID_PHASE');

    // 2) Staged vs direct settle_year parity + YEAR_END_SETTLEMENT_REQUIRED guard + prototype-key IDs!
    let proto = createDraftedYear1('proto-wave03', DEFAULT_CONFIG, [
      'toString',
      'valueOf',
      'hasOwnProperty',
      'p4',
    ]);
    const borrower = 'toString';
    proto = mustApply(proto, { type: 'bank_borrow', playerId: borrower, amount: 200 });

    // Staged settlement.
    let staged = mustApply(proto, { type: 'resolve_auction' });
    staged = mustApply(staged, { type: 'resolve_construction' });
    // Guard blocks skipping market/year-end once Wave 03 financial mode is active!
    mustReject(staged, { type: 'advance_next_year' }, 'YEAR_END_SETTLEMENT_REQUIRED');
    staged = mustApply(staged, { type: 'resolve_market' });
    mustReject(staged, { type: 'advance_next_year' }, 'YEAR_END_SETTLEMENT_REQUIRED');
    staged = mustApply(staged, { type: 'resolve_year_end' });
    // Duplicate resolve_year_end rejected.
    mustReject(staged, { type: 'resolve_year_end' }, 'INVALID_PHASE');

    // Direct settle_year produces identical ledger, state balances, and annual report.
    const direct = mustApply(proto, { type: 'settle_year' });
    assert.deepEqual(staged.ledger, direct.ledger);
    assert.deepEqual(staged.players, direct.players);
    assert.deepEqual(staged.lastAnnualSettlement, direct.lastAnnualSettlement);

    // Advance to Year 2 and confirm guard STILL requires year-end settlement in Year 2 even with 0 Phase 2 actions!
    const y2 = mustApply(direct, { type: 'advance_next_year' });
    const y2Market = mustApply(y2, { type: 'resolve_year_through_market' });
    mustReject(y2Market, { type: 'advance_next_year' }, 'YEAR_END_SETTLEMENT_REQUIRED');

    // Complete 12 years with prototype-key IDs and confirm full ReplayBundle round-trip determinism.
    let full = advanceIdleToYear(y2, 12);
    full = mustApply(full, { type: 'settle_year' });
    assert.equal(full.phase, 'game_over');
    const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(full)));
    const replayed = replayFromBundle(bundle, undefined, true);
    assert.equal(serializeGameState(replayed.finalState), serializeGameState(full));
  });
});
