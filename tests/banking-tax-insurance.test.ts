import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  computeAnnualInterestRate,
  computeBankInterestDue,
  computePlayerInsuranceLimit,
  computePlayerMaxDebt,
  computePlayerWealthTax,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  getActiveInsurancePoliciesForPlayer,
  getInsurancePremium,
  rational,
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

function createDraftedYear1(seed: string, config: GameConfig = DEFAULT_CONFIG): GameState {
  let s = createGame({
    seed,
    config,
    players: [
      { id: 'p1', name: 'An' },
      { id: 'p2', name: 'Binh' },
      { id: 'p3', name: 'Chi' },
      { id: 'p4', name: 'Dung' },
    ],
  });
  const draftTiles = [9, 11, 13, 15];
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

describe('Wave 03 Banking, Credit Rewards, Wealth Tax & Insurance (AC09, AC24, AC25)', () => {
  it('AC09: opening with $0 debt, borrowing $400 midyear, and paying all interest awards 0 credit under both modes', () => {
    for (const creditCheckMode of ['both_ends', 'start_only'] as const) {
      const cfg = cloneConfigWith((raw) => {
        (raw.rules as Record<string, unknown>).creditCheckMode = creditCheckMode;
      });
      let s = createDraftedYear1(`ac09-${creditCheckMode}`, cfg);
      // Give p1 extra collateral so MaxDebt easily covers $400 at credit 700 (E = 1200 -> MaxDebt = 840).
      s = configureScenarioTile(s, { tileIndex: 1, shares: { p1: 10000 } });
      s = configureScenarioTile(s, { tileIndex: 2, shares: { p1: 10000 } });
      s = configureScenarioMacro(s, { heat: 40, isRecession: false }); // Boom: 8% + 150/50% = 11%

      assert.equal(s.yearStartSnapshot!.players.p1!.bankDebt, 0);
      assert.equal(s.players.p1!.creditScore, 700);

      s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: 400 });
      assert.equal(s.players.p1!.bankDebt, 400);
      assert.equal(s.players.p1!.apRemaining, 3); // Banking costs 0 AP.

      s = mustApply(s, { type: 'settle_year' });
      const report = s.lastAnnualSettlement!.players.p1!;
      assert.equal(report.openingBankDebt, 0);
      assert.equal(report.lockedBankDebt, 400);
      assert.equal(report.interestDue, 44); // 11% * 400 = $44
      assert.ok(report.cashAfterInterest >= 0);
      assert.equal(report.creditAwarded, 0);
      assert.equal(s.players.p1!.creditScore, 700);
      assert.equal(s.players.p1!.totalBankInterestPaid, 44);
    }
  });

  it('AC24: credit 835 in Boom with $400 opening/locked debt owes $34; $33 fails even after rescue, $34 reaches 850', () => {
    // Prepare a board where p1 owns two vacant Q2 plots (E = 800, MaxDebt = floor(800 * 835 / 1000) = 668 >= 400)
    // so p1 has $268 of Step 10b rescue borrowing room available.
    const buildAc24State = (cashBeforeInterest: number): GameState => {
      let s = createDraftedYear1(`ac24-cash-${cashBeforeInterest}`);
      s = configureScenarioTile(s, { tileIndex: 10, shares: { p1: 10000 } });
      s = configureScenarioMacro(s, { heat: 45, isRecession: false }); // Boom (8% base)
      s = configureScenarioPlayer(s, 'p1', {
        creditScore: 835,
        bankDebt: 400,
        cash: cashBeforeInterest,
      });
      return s;
    };

    // Case 1: $33 cash before interest -> $1 short at Step 8 -> rescued in Step 10b -> still 0 credit!
    const shortEnd = mustApply(buildAc24State(33), { type: 'settle_year' });
    const shortRep = shortEnd.lastAnnualSettlement!.players.p1!;
    assert.equal(shortRep.interestDue, 34);
    assert.equal(shortRep.cashBeforeInterest, 33);
    assert.equal(shortRep.cashAfterInterest, -1);
    assert.equal(shortRep.creditAwarded, 0);
    assert.equal(shortRep.rescueBorrowed, 1); // Rescued in Step 10b to cash = $0!
    assert.equal(shortEnd.players.p1!.cash, 0);
    assert.equal(shortEnd.players.p1!.bankDebt, 401);
    assert.equal(shortEnd.players.p1!.creditScore, 835);

    // Case 2: $34 cash before interest -> exact payment -> credit increases +15 to 850!
    const exactEnd = mustApply(buildAc24State(34), { type: 'settle_year' });
    const exactRep = exactEnd.lastAnnualSettlement!.players.p1!;
    assert.equal(exactRep.interestDue, 34);
    assert.equal(exactRep.cashBeforeInterest, 34);
    assert.equal(exactRep.cashAfterInterest, 0);
    assert.equal(exactRep.creditAwarded, 15);
    assert.equal(exactRep.rescueBorrowed, 0);
    assert.equal(exactEnd.players.p1!.cash, 0);
    assert.equal(exactEnd.players.p1!.creditScore, 850);
  });

  it('AC25: Year 12 Guardian of Justice comparison under both start_only (+949 pts) and both_ends (0 credit, -1 pt) plus $399/$400 boundary', () => {
    const runAc25Branch = (
      creditCheckMode: 'start_only' | 'both_ends',
      repayAmount: number,
    ): GameState => {
      const cfg = cloneConfigWith((raw) => {
        (raw.rules as Record<string, unknown>).creditCheckMode = creditCheckMode;
        (raw.modules as Record<string, unknown>).objectivesEnabled = true;
      });
      let s = createDraftedYear1(`ac25-${creditCheckMode}-${repayAmount}`, cfg);
      s = advanceIdleToYear(s, 12);
      // Configure Year 12 opening state in Boom with credit 835, $400 debt, $200 prior interest,
      // Guardian of Justice, 0 audits, and cash $1,000 (NetWorth = $1,000 < $4,000 -> zero wealth tax).
      s = configureScenarioMacro(s, { heat: 50, isRecession: false });
      s = configureScenarioPlayer(s, 'p1', {
        cash: 1000,
        creditScore: 835,
        bankDebt: 400,
        totalBankInterestPaid: 200,
        successfulAudits: 0,
        secretObjective: 'guardian_of_justice',
      });

      if (repayAmount > 0) {
        s = mustApply(s, { type: 'bank_repay', playerId: 'p1', amount: repayAmount });
      }
      return mustApply(s, { type: 'settle_year' });
    };

    // Baseline mode (start_only): retaining $1 debt pays $1 Boom interest, earns +15 credit -> 850 -> +950 Guardian of Justice -> +949 over full repayment!
    const startOnlyRetain1 = runAc25Branch('start_only', 399);
    const startOnlyFullRepay = runAc25Branch('start_only', 400);

    assert.equal(startOnlyRetain1.phase, 'game_over');
    assert.equal(startOnlyRetain1.lastAnnualSettlement!.players.p1!.interestDue, 1);
    assert.equal(startOnlyRetain1.lastAnnualSettlement!.players.p1!.wealthTaxPaid, 0);
    assert.equal(startOnlyRetain1.lastAnnualSettlement!.players.p1!.creditAwarded, 15);
    assert.equal(startOnlyRetain1.players.p1!.creditScore, 850);
    assert.equal(startOnlyRetain1.finalScoring!.players.p1!.objectiveAchieved, true);
    assert.equal(startOnlyRetain1.finalScoring!.players.p1!.objectiveBonus, 950);

    assert.equal(startOnlyFullRepay.lastAnnualSettlement!.players.p1!.interestDue, 0);
    assert.equal(startOnlyFullRepay.lastAnnualSettlement!.players.p1!.creditAwarded, 0);
    assert.equal(startOnlyFullRepay.players.p1!.creditScore, 835);
    assert.equal(startOnlyFullRepay.finalScoring!.players.p1!.objectiveAchieved, false);
    assert.equal(startOnlyFullRepay.finalScoring!.players.p1!.objectiveBonus, 0);

    const legacyDiffStartOnly =
      startOnlyRetain1.finalScoring!.players.p1!.legacyScore -
      startOnlyFullRepay.finalScoring!.players.p1!.legacyScore;
    assert.equal(legacyDiffStartOnly, 949);

    // Default Section 6 proposal (both_ends): neither retaining $1 nor full repayment earns credit!
    const bothEndsRetain1 = runAc25Branch('both_ends', 399);
    const bothEndsFullRepay = runAc25Branch('both_ends', 400);

    assert.equal(bothEndsRetain1.lastAnnualSettlement!.players.p1!.interestDue, 1);
    assert.equal(bothEndsRetain1.lastAnnualSettlement!.players.p1!.creditAwarded, 0);
    assert.equal(bothEndsRetain1.players.p1!.creditScore, 835);
    assert.equal(bothEndsRetain1.finalScoring!.players.p1!.objectiveAchieved, false);
    assert.equal(bothEndsFullRepay.lastAnnualSettlement!.players.p1!.creditAwarded, 0);
    assert.equal(bothEndsFullRepay.finalScoring!.players.p1!.objectiveAchieved, false);
    assert.equal(
      bothEndsRetain1.finalScoring!.players.p1!.legacyScore -
        bothEndsFullRepay.finalScoring!.players.p1!.legacyScore,
      -1,
    );

    // Boundary check around $400 under both_ends: $399 fails while keeping $400 passes!
    const bothEnds399 = runAc25Branch('both_ends', 1);
    const bothEnds400 = runAc25Branch('both_ends', 0);
    assert.equal(bothEnds399.lastAnnualSettlement!.players.p1!.lockedBankDebt, 399);
    assert.equal(bothEnds399.lastAnnualSettlement!.players.p1!.creditAwarded, 0);
    assert.equal(bothEnds399.finalScoring!.players.p1!.objectiveAchieved, false);

    assert.equal(bothEnds400.lastAnnualSettlement!.players.p1!.lockedBankDebt, 400);
    assert.equal(bothEnds400.lastAnnualSettlement!.players.p1!.interestDue, 34);
    assert.equal(bothEnds400.lastAnnualSettlement!.players.p1!.creditAwarded, 15);
    assert.equal(bothEnds400.players.p1!.creditScore, 850);
    assert.equal(bothEnds400.finalScoring!.players.p1!.objectiveAchieved, true);
    assert.equal(bothEnds400.finalScoring!.players.p1!.objectiveBonus, 950);
  });

  it('enforces exact interest rates, Banker -2pp discount, tiered MaxDebt, and atomic banking rejections', () => {
    // Rate formula: base + (850 - credit)/50 -> score 700 in Boom = 8% + 3% = 11%.
    assert.deepEqual(computeAnnualInterestRate(700, 'boom', DEFAULT_CONFIG), rational(11, 100));
    assert.deepEqual(
      computeAnnualInterestRate(700, 'boom', DEFAULT_CONFIG, { applyBankerDiscount: true }),
      rational(9, 100),
    );
    assert.equal(computeBankInterestDue(400, 835, 'boom', DEFAULT_CONFIG), 34);
    assert.equal(
      computeBankInterestDue(400, 835, 'boom', DEFAULT_CONFIG, { applyBankerDiscount: true }),
      26, // 6.3% * 400 = 25.2 -> ceil = 26
    );

    const cfgWithRoles = cloneConfigWith((raw) => {
      (raw.modules as Record<string, unknown>).rolesEnabled = true;
    });
    let s = createDraftedYear1('banking-limits', cfgWithRoles);
    // Give p1 enough tiles to cross the $5,000 E tier (12 tiles * $450/$400 > $5,000).
    for (const idx of [1, 2, 3, 5, 6, 7, 10, 14, 17, 18, 19, 21, 22, 23]) {
      s = configureScenarioTile(s, { tileIndex: idx, shares: { p1: 10000 } });
    }
    // Check exact MaxDebt formula above $5,000:
    // p1 owns 1 Q2 draft tile (400) + 6 Q1 (6*450=2700) + 2 Q2 (2*400=800) + 6 Q3 (6*350=2100) = 6000!
    // Weighted E = 5000 + 0.60 * 1000 = 5600; MaxDebt at 700 = floor(5600 * 700 / 1000) = 3920.
    assert.equal(computePlayerMaxDebt(s, 'p1', cfgWithRoles), 3920);

    // Banker discount applies in Step 8 when rolesEnabled is true.
    s = configureScenarioMacro(s, { heat: 45, isRecession: false });
    s = configureScenarioPlayer(s, 'p1', { role: 'banker', bankDebt: 400, creditScore: 835 });
    const bankerSettled = mustApply(s, { type: 'settle_year' });
    assert.equal(bankerSettled.lastAnnualSettlement!.players.p1!.interestDue, 26);

    // At credit 835, MaxDebt = floor(5600 * 835 / 1000) = 4676; with $400 debt, room = $4276.
    assert.equal(computePlayerMaxDebt(s, 'p1', cfgWithRoles), 4676);

    // Atomic rejections: over MaxDebt, recession, loan ban, repay > debt, repay against escrow, wrong phase.
    mustReject(s, { type: 'bank_borrow', playerId: 'p1', amount: 4277 }, 'EXCEEDS_CREDIT_LIMIT');
    mustReject(s, { type: 'bank_borrow', playerId: 'p1', amount: 0 }, 'INVALID_LOAN_AMOUNT');
    mustReject(s, { type: 'bank_repay', playerId: 'p1', amount: 401 }, 'EXCEEDS_BANK_DEBT');

    const inRecession = configureScenarioMacro(s, { heat: 15, isRecession: true });
    mustReject(
      inRecession,
      { type: 'bank_borrow', playerId: 'p1', amount: 100 },
      'RECESSION_BLOCKS_BORROWING',
    );

    const banned = configureScenarioPlayer(s, 'p1', { loanBanYears: 1 });
    mustReject(banned, { type: 'bank_borrow', playerId: 'p1', amount: 100 }, 'LOAN_BAN_ACTIVE');

    // Lock cash in escrow and ensure bank_repay cannot spend locked escrow.
    let escrowState = configureScenarioPlayer(s, 'p1', { cash: 500, bankDebt: 400 });
    escrowState = mustApply(escrowState, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: 4,
      primaryBid: 450,
    });
    mustReject(
      escrowState,
      { type: 'bank_repay', playerId: 'p1', amount: 51 },
      'INSUFFICIENT_FREE_CASH',
    );
    escrowState = mustApply(escrowState, { type: 'bank_repay', playerId: 'p1', amount: 50 });
    assert.equal(escrowState.players.p1!.bankDebt, 350);

    // Phase 3 blocks voluntary borrow/repay.
    const afterAuction = mustApply(s, { type: 'resolve_auction' });
    mustReject(afterAuction, { type: 'bank_borrow', playerId: 'p1', amount: 50 }, 'INVALID_PHASE');
    mustReject(afterAuction, { type: 'bank_repay', playerId: 'p1', amount: 50 }, 'INVALID_PHASE');
  });

  it('computes exact progressive wealth tax across $4,000 / $8,000 brackets and fractional NetWorth', () => {
    let s = createDraftedYear1('wealth-tax-tiers');
    // p1 owns 1 Q2 tile (Book $400). Adjust cash so NetWorth hits exact boundaries.
    const checkTax = (targetNetWorth: number, expectedTax: number): void => {
      const st = configureScenarioPlayer(s, 'p1', { cash: targetNetWorth - 400, bankDebt: 0 });
      const res = computePlayerWealthTax(st, 'p1', DEFAULT_CONFIG);
      assert.deepEqual(res.netWorth, rational(targetNetWorth, 1));
      assert.equal(res.taxDue, expectedTax);
    };

    checkTax(4000, 0);
    checkTax(4001, 1); // ceil(0.04 * 1) = 1
    checkTax(8000, 160); // 0.04 * 4000 = 160
    checkTax(8001, 161); // ceil(160 + 0.08 * 1) = 161
    checkTax(10000, 320); // 160 + 0.08 * 2000 = 320

    // Fractional NetWorth: p1 holds 1/3 of a $400 tile (400/3) + $3867 cash -> W = 4000 + 1/3 -> ceil(4/300) = $1.
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    let frac = configureScenarioTile(s, {
      tileIndex: p1Tile,
      shares: { p1: 1, p2: 2 },
    });
    frac = configureScenarioPlayer(frac, 'p1', { cash: 3867, bankDebt: 0 });
    const fracRes = computePlayerWealthTax(frac, 'p1', DEFAULT_CONFIG);
    assert.deepEqual(fracRes.netWorth, rational(12001, 3));
    assert.equal(fracRes.taxDue, 1);

    // Live settlement credits city budget with exact wealth tax.
    const rich = configureScenarioPlayer(s, 'p1', { cash: 9600, bankDebt: 0 });
    const settled = mustApply(rich, { type: 'settle_year' });
    assert.equal(settled.lastAnnualSettlement!.players.p1!.wealthTaxPaid, 320);
    assert.equal(settled.actualCityBudget, 320);
    assert.equal(settled.publishedCityBudget, 320);
    assert.equal(settled.termOperatingBudgetDelta, 320);
  });

  it('enforces recession insurance tiers, limits, Phase 2 lock newest-first 80% refund, and expiry without Year 13 carryover', () => {
    // Premium tiers & closure checks.
    assert.equal(getInsurancePremium(0, false), 100);
    assert.equal(getInsurancePremium(49, false), 100);
    assert.equal(getInsurancePremium(50, false), 160);
    assert.equal(getInsurancePremium(64, false), 160);
    assert.equal(getInsurancePremium(65, false), 240);
    assert.equal(getInsurancePremium(74, false), 240);
    assert.equal(getInsurancePremium(75, false), 340);
    assert.equal(getInsurancePremium(84, false), 340);
    assert.equal(getInsurancePremium(85, false), null);
    assert.equal(getInsurancePremium(20, true), null);

    // Disabled by default config.
    const defaultState = createDraftedYear1('ins-disabled');
    mustReject(defaultState, { type: 'buy_insurance', playerId: 'p1' }, 'INSURANCE_DISABLED');

    const insCfg = cloneConfigWith((raw) => {
      (raw.modules as Record<string, unknown>).insuranceEnabled = true;
    });
    let s = createDraftedYear1('ins-lifecycle', insCfg);

    // Exposure counts bankDebt + C/I Book (NOT R/P/vacant/hub). Give p1 C2 (Book 400 + 350 = 750) + R2 (excluded).
    s = configureScenarioTile(s, {
      tileIndex: 10,
      shares: { p1: 10000 },
      building: {
        type: 'C',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.C.listPrices[1]!,
        profitHistory: [],
      },
    });
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      building: {
        type: 'R',
        level: 2,
        cumulativeListCost: DEFAULT_CONFIG.buildings.R.listPrices[1]!,
        profitHistory: [],
      },
    });
    assert.equal(computePlayerInsuranceLimit(s, 'p1', insCfg), 0); // 750 / 1000 -> 0
    mustReject(s, { type: 'buy_insurance', playerId: 'p1' }, 'INSURANCE_LIMIT_EXCEEDED');

    // Add $1,250 debt -> exposure = 750 + 1250 = 2000 -> limit = 2.
    s = configureScenarioPlayer(s, 'p1', { cash: 3000, bankDebt: 1250 });
    assert.equal(computePlayerInsuranceLimit(s, 'p1', insCfg), 2);

    // Year 1 at H=40 ($100): buy policy #1.
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(s.insurancePolicies.length, 1);
    assert.equal(s.insurancePolicies[0]!.premiumPaid, 100);
    assert.equal(s.insurancePolicies[0]!.expiresYear, 2);

    // Settle Year 1 (no recession), advance to Year 2, set H=70 ($240) and buy policy #2.
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    s = configureScenarioMacro(s, { heat: 70, isRecession: false });
    s = mustApply(s, { type: 'buy_insurance', playerId: 'p1' });
    assert.equal(s.insurancePolicies.length, 2);
    assert.equal(s.insurancePolicies[1]!.premiumPaid, 240);
    assert.equal(s.insurancePolicies[1]!.expiresYear, 3);
    assert.equal(getActiveInsurancePoliciesForPlayer(s, 'p1').length, 2);

    // Repay $1,000 debt in Year 2 Phase 2 -> exposure drops to 785 + 250 = 1035 -> limit drops to 1!
    // At Phase 2 lock (resolve_auction), newest policy (#2, $240) must cancel first with 80% refund ($192)!
    s = mustApply(s, { type: 'bank_repay', playerId: 'p1', amount: 1000 });
    const cashBeforeLock = s.players.p1!.cash;
    const afterLock = mustApply(s, { type: 'resolve_auction' });
    assert.equal(afterLock.players.p1!.cash, cashBeforeLock + 192);
    assert.equal(afterLock.insurancePolicies[0]!.status, 'active'); // Older policy #1 preserved!
    assert.equal(afterLock.insurancePolicies[1]!.status, 'cancelled_limit'); // Newest policy #2 cancelled!

    // Finish Year 2 without recession -> policy #1 expires at Step 12 of Year 2!
    let y2End = mustApply(afterLock, { type: 'resolve_construction' });
    y2End = mustApply(y2End, { type: 'resolve_market' });
    y2End = mustApply(y2End, { type: 'resolve_year_end' });
    assert.equal(y2End.insurancePolicies[0]!.status, 'expired');

    // Closed at H >= 85 and in recession.
    let y3 = mustApply(y2End, { type: 'advance_next_year' });
    const hot = configureScenarioMacro(y3, { heat: 85, isRecession: false });
    mustReject(hot, { type: 'buy_insurance', playerId: 'p1' }, 'INSURANCE_SALES_CLOSED');
    const rec = configureScenarioMacro(y3, { heat: 20, isRecession: true });
    mustReject(rec, { type: 'buy_insurance', playerId: 'p1' }, 'INSURANCE_SALES_CLOSED');

    // Year 12 policy expires at Year 12 end and never carries into Year 13.
    let y12 = advanceIdleToYear(y3, 12);
    y12 = configureScenarioMacro(y12, { heat: 40, isRecession: false });
    y12 = configureScenarioPlayer(y12, 'p1', { cash: 2000, bankDebt: 1000 });
    y12 = mustApply(y12, { type: 'buy_insurance', playerId: 'p1' });
    const y12Policy = y12.insurancePolicies[y12.insurancePolicies.length - 1]!;
    assert.equal(y12Policy.expiresYear, 12);
    const done = mustApply(y12, { type: 'settle_year' });
    assert.equal(done.phase, 'game_over');
    assert.equal(done.insurancePolicies.some((p) => p.status === 'active'), false);
  });
});
