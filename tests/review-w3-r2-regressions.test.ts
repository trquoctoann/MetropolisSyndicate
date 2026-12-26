import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  computePlayerInsuranceLimit,
  computePlayerMaxDebt,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getBankLiquidationLots,
  getFreeCash,
  replayFromBundle,
  resolveLiquidationAuctions,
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
  const before = serializeGameState(state);
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected command ${cmd.type} to fail with ${expectedCode}`);
  if (!res.ok) {
    assert.equal(res.error.code, expectedCode);
    assert.equal(res.state, state);
  }
  assert.equal(serializeGameState(state), before);
}

function setupTimeoutDraft(config: GameConfig = DEFAULT_CONFIG, seed = 'w3-r2-reg'): GameState {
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

function roundTripBundle(state: GameState) {
  return deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
}

function buildC3LiquidationYear2Fixture(): { readonly open: GameState; readonly config: GameConfig } {
  const cfg = cloneConfigWith((raw) => {
    (raw.modules as Record<string, unknown>).insuranceEnabled = true;
    (raw.years as Record<string, unknown>).initialHeat = 83;
  });
  let s = setupTimeoutDraft(cfg, 'review-03');
  for (const [i, playerId] of [
    [29, 'p0'],
    [30, 'p0'],
    [17, 'p1'],
    [18, 'p1'],
    [19, 'p1'],
    [21, 'p1'],
    [2, 'p1'],
    [9, 'p2'],
    [10, 'p2'],
    [11, 'p2'],
  ] as const) {
    s = configureScenarioTile(s, { tileIndex: i, acquiredYear: 0, shares: { [playerId]: 10000 } });
  }
  s = configureScenarioTile(s, {
    tileIndex: 25,
    acquiredYear: 0,
    shares: { p3: 10000 },
    building: {
      type: 'C',
      level: 3,
      cumulativeListCost: DEFAULT_CONFIG.buildings.C.listPrices[2]!,
      profitHistory: [],
    },
  });
  s = configureScenarioPlayer(s, 'p3', { cash: 0, bankDebt: 970, creditScore: 700 });
  s = mustApply(s, { type: 'bank_borrow', playerId: 'p2', amount: 960 });
  s = mustApply(s, { type: 'settle_year' });
  const open = mustApply(s, { type: 'advance_next_year' });
  assert.equal(open.year, 2);
  assert.equal(open.heat, 84);
  assert.deepEqual(
    getBankLiquidationLots(open).map((l) => [l.tileIndex, l.tileBookValue, l.auctionFloor]),
    [[25, 1160, 580]],
  );
  return { open, config: cfg };
}

describe('Wave 03 Review 2 Regressions (W3-R6 & Extreme Modifier Hardening)', () => {
  it('W3-R6: completes public Bank liquidation auctions before the Phase 2 insurance lock across combined, staged, batched, and explicit-close paths ($1,937 winner vs cancelled loser)', () => {
    const { open } = buildC3LiquidationYear2Fixture();

    // Year 2: p0 borrows $1,000, buys $340 policy, bids $580 on Bank C3 lot, repays $1,000; p1 borrows $1,500.
    const y2Actions: GameCommand[] = [
      { type: 'bank_borrow', playerId: 'p0', amount: 1000 },
      { type: 'buy_insurance', playerId: 'p0' },
      { type: 'submit_liquidation_bid', playerId: 'p0', tileIndex: 25, bidAmount: 580 },
      { type: 'bank_repay', playerId: 'p0', amount: 1000 },
      { type: 'bank_borrow', playerId: 'p1', amount: 1500 },
    ];
    const pending = y2Actions.reduce(mustApply, open);

    // 1) Combined settle_year path.
    const combinedEnd = mustApply(pending, { type: 'settle_year' });
    const p0Combined = combinedEnd.lastAnnualSettlement!.players.p0!;
    assert.equal(combinedEnd.insurancePolicies[0]!.status, 'paid');
    assert.equal(p0Combined.insurancePayoutReceived, 500);
    assert.equal(p0Combined.wealthTaxPaid, 5);
    assert.equal(p0Combined.endingCash, 1937);

    // 2) Staged path (resolve_auction -> resolve_construction -> resolve_market -> resolve_year_end).
    let staged = mustApply(pending, { type: 'resolve_auction' });
    staged = mustApply(staged, { type: 'resolve_construction' });
    staged = mustApply(staged, { type: 'resolve_market' });
    staged = mustApply(staged, { type: 'resolve_year_end' });
    assert.deepEqual(staged.ledger, combinedEnd.ledger);
    assert.equal(staged.lastAnnualSettlement!.players.p0!.endingCash, 1937);

    // 3) settleYear batch path.
    const batched = settleYear(open, y2Actions);
    assert.equal(batched.ok, true);
    if (batched.ok) {
      assert.deepEqual(batched.state, combinedEnd);
    }

    // 4) Explicit Phase 2 close_liquidation_auctions BEFORE repaying the loan & settling!
    let explicit = mustApply(open, { type: 'bank_borrow', playerId: 'p0', amount: 1000 });
    explicit = mustApply(explicit, { type: 'buy_insurance', playerId: 'p0' });
    explicit = mustApply(explicit, {
      type: 'submit_liquidation_bid',
      playerId: 'p0',
      tileIndex: 25,
      bidAmount: 580,
    });
    explicit = mustApply(explicit, { type: 'close_liquidation_auctions' });
    assert.equal(explicit.phase, 'phase2_negotiation');
    assert.equal(explicit.liquidationAuctionsClosed, true);
    assert.equal(explicit.tiles[25]!.ownerCEO, 'p0');
    assert.equal(explicit.tiles[25]!.bankShares, 0);
    explicit = mustApply(explicit, { type: 'bank_repay', playerId: 'p0', amount: 1000 });
    explicit = mustApply(explicit, { type: 'bank_borrow', playerId: 'p1', amount: 1500 });
    const explicitEnd = mustApply(explicit, { type: 'settle_year' });
    assert.equal(explicitEnd.insurancePolicies[0]!.status, 'paid');
    assert.equal(explicitEnd.lastAnnualSettlement!.players.p0!.insurancePayoutReceived, 500);
    assert.equal(explicitEnd.lastAnnualSettlement!.players.p0!.wealthTaxPaid, 5);
    assert.equal(explicitEnd.lastAnnualSettlement!.players.p0!.endingCash, 1937);

    // 5) Losing bidder control: when p2 outbids p0 at $600, p0 loses coverage at the lock and gets 80% refund ($272).
    const outbid = mustApply(pending, {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: 25,
      bidAmount: 600,
    });
    const loserEnd = mustApply(outbid, { type: 'settle_year' });
    assert.equal(loserEnd.tiles[25]!.ownerCEO, 'p2');
    assert.equal(loserEnd.insurancePolicies[0]!.status, 'cancelled_limit');
    assert.equal(loserEnd.lastAnnualSettlement!.players.p0!.insurancePayoutReceived, 0);
    const refundEntry = loserEnd.ledger.find((e) => e.kind === 'insurance_cancelled_refund');
    const winEntry = loserEnd.ledger.find((e) => e.kind === 'liquidation_lot_won');
    assert.ok(winEntry && refundEntry && winEntry.id < refundEntry.id);
    assert.equal(refundEntry.cashDelta, 272);
  });

  it('W3-R6: explicit Phase 2 close_liquidation_auctions unlocks post-sale borrowing, insurance, released loser funds, CEO transfer, blocks late/double close, and replays cleanly', () => {
    const { open, config } = buildC3LiquidationYear2Fixture();

    // Before public close, p0 has no C/I assets (insurance limit = 0) and baseline MaxDebt.
    assert.equal(computePlayerInsuranceLimit(open, 'p0', config), 0);
    mustReject(open, { type: 'buy_insurance', playerId: 'p0' }, 'INSURANCE_LIMIT_EXCEEDED');
    const maxDebtBefore = computePlayerMaxDebt(open, 'p0', config);

    // p2 bids $580, p0 outbids at $600; tighten p2 cash so p2 needs released $580 to place a sealed bid after close.
    const tightOpen = configureScenarioPlayer(open, 'p2', { cash: 600 });
    let mid = mustApply(tightOpen, {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: 25,
      bidAmount: 580,
    });
    mid = mustApply(mid, {
      type: 'submit_liquidation_bid',
      playerId: 'p0',
      tileIndex: 25,
      bidAmount: 600,
    });
    // p2 only has $20 free cash while $580 is locked in the liquidation bid.
    assert.equal(getFreeCash(mid.players.p2!), 20);
    mustReject(
      mid,
      { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 26, primaryBid: 480 },
      'INSUFFICIENT_FREE_CASH',
    );

    // Close public Bank liquidation auctions within Phase 2!
    const afterClose = mustApply(mid, { type: 'close_liquidation_auctions' });
    assert.equal(afterClose.phase, 'phase2_negotiation');
    assert.equal(afterClose.liquidationAuctionsClosed, true);
    assert.equal(afterClose.tiles[25]!.ownerCEO, 'p0');
    assert.equal(afterClose.tiles[25]!.bankShares, 0);
    assert.equal(afterClose.players.p0!.liquidationLotsBought, 1);

    // 1) Post-sale borrowing capacity increased immediately by floor(1160 * 700 / 1000) = 812!
    const maxDebtAfter = computePlayerMaxDebt(afterClose, 'p0', config);
    assert.equal(maxDebtAfter - maxDebtBefore, 812);
    let post = mustApply(afterClose, {
      type: 'bank_borrow',
      playerId: 'p0',
      amount: maxDebtAfter, // Full post-sale MaxDebt works immediately in Phase 2!
    });

    // 2) Post-sale insurance purchase works directly using acquired C3 (limit = 1 even if debt repaid to 0)!
    post = mustApply(post, { type: 'bank_repay', playerId: 'p0', amount: maxDebtAfter });
    assert.equal(computePlayerInsuranceLimit(post, 'p0', config), 1);
    post = mustApply(post, { type: 'buy_insurance', playerId: 'p0' });
    assert.equal(post.insurancePolicies.length, 1);

    // 3) Losing bidder p2 immediately recovered $580 free cash and can place an ordinary sealed bid on tile 26!
    assert.equal(getFreeCash(post.players.p2!), 600);
    post = mustApply(post, {
      type: 'submit_sealed_bid',
      playerId: 'p2',
      primaryTile: 26,
      primaryBid: 480,
    });

    // 4) Prevent new bids on closed lots, prevent double close, and reject conflicting config on direct export.
    mustReject(
      post,
      { type: 'submit_liquidation_bid', playerId: 'p1', tileIndex: 25, bidAmount: 600 },
      'LIQUIDATION_AUCTIONS_CLOSED',
    );
    mustReject(post, { type: 'close_liquidation_auctions' }, 'LIQUIDATION_AUCTIONS_ALREADY_CLOSED');
    const tampered = cloneConfigWith((raw) => {
      ((raw.macro as Record<string, unknown>).boom as Record<string, unknown>).baseRatePct = 1;
    });
    const badClose = resolveLiquidationAuctions(mid, tampered);
    assert.equal(badClose.ok, false);
    if (!badClose.ok) {
      assert.equal(badClose.error.code, 'CONFIG_MISMATCH');
      assert.equal(badClose.state, mid);
    }

    // 5) Ordinary sealed auction still settles cleanly in Step 1 WITHOUT double-awarding tile 25!
    const afterAuction = mustApply(post, { type: 'resolve_auction' });
    assert.equal(afterAuction.tiles[25]!.ownerCEO, 'p0');
    assert.equal(afterAuction.players.p0!.liquidationLotsBought, 1);
    assert.equal(afterAuction.tiles[26]!.ownerCEO, 'p2');
    assert.equal(afterAuction.players.p2!.cash, 120); // 600 - 480 before Step 8 interest on p2's Year 1 loan
    const settled = mustApply(post, { type: 'settle_year' });
    assert.equal(settled.tiles[25]!.ownerCEO, 'p0');
    assert.equal(settled.players.p0!.liquidationLotsBought, 1);
    assert.equal(settled.tiles[26]!.ownerCEO, 'p2');

    // 6) Pure gameplay replay works identically BEFORE close, AFTER close, and AFTER settlement!
    const pureCfg = cloneConfigWith((raw) => {
      (raw.years as Record<string, unknown>).initialHeat = 89;
    });
    let pure = setupTimeoutDraft(pureCfg, 'w3-r6-pure-replay');
    const [d0, d1, d2, d3] = pure.draftOrder as [string, string, string, string];
    for (const id of [d0, d1, d2, d3]) {
      pure = mustApply(pure, { type: 'bank_borrow', playerId: id, amount: 210 });
    }
    pure = mustApply(pure, {
      type: 'submit_construction',
      playerId: d1,
      tileIndex: 2,
      action: 'build',
      buildingType: 'P',
    });
    pure = mustApply(pure, {
      type: 'submit_sealed_bid',
      playerId: d0,
      primaryTile: 25,
      primaryBid: 2410,
    });
    pure = mustApply(pure, { type: 'settle_year' });
    pure = mustApply(pure, { type: 'advance_next_year' });

    const preClose = mustApply(pure, {
      type: 'submit_liquidation_bid',
      playerId: d1,
      tileIndex: 1,
      bidAmount: 180,
    });
    assert.deepEqual(replayFromBundle(roundTripBundle(preClose)).finalState, preClose);

    const postClose = mustApply(preClose, { type: 'close_liquidation_auctions' });
    assert.equal(postClose.phase, 'phase2_negotiation');
    assert.equal(postClose.tiles[1]!.ownerCEO, d1);
    assert.deepEqual(replayFromBundle(roundTripBundle(postClose)).finalState, postClose);

    const pureSettled = mustApply(postClose, { type: 'settle_year' });
    assert.deepEqual(replayFromBundle(roundTripBundle(pureSettled)).finalState, pureSettled);

    // 7) Historical Wave 01 "1.0.0" config rejects close_liquidation_auctions cleanly.
    const historicalWave01Config = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
    historicalWave01Config.schemaVersion = '1.0.0';
    delete historicalWave01Config.macro;
    delete historicalWave01Config.market;
    assert.throws(
      () =>
        replayFromBundle({
          formatVersion: '1.0.0',
          seed: 'hist-close',
          configVersion: '2.2.1',
          gddVersion: '2.2.1',
          config: historicalWave01Config as unknown as GameConfig,
          players: [
            { id: 'p0', name: '0' },
            { id: 'p1', name: '1' },
            { id: 'p2', name: '2' },
            { id: 'p3', name: '3' },
          ],
          commands: [{ type: 'close_liquidation_auctions' }],
        }),
      ConfigValidationError,
    );
  });

  it('rejects extreme simulation override inputs atomically and prevents safe-integer overflow in direct resolveMarket', () => {
    let s = setupTimeoutDraft(DEFAULT_CONFIG, 'w3-r2-extreme');
    const actor = s.draftOrder[0]!;
    s = mustApply(s, {
      type: 'submit_construction',
      playerId: actor,
      tileIndex: 1,
      action: 'build',
      buildingType: 'R',
    });

    const before = serializeGameState(s);
    for (const badOptions of [
      { marketModifiers: { overrideNpcLabor: Number.MAX_SAFE_INTEGER } },
      { marketModifiers: { overrideNpcGoodsSupply: Number.MAX_SAFE_INTEGER } },
      { yearEndOptions: { rateAdjustmentPct: 500 } },
    ]) {
      const res = settleYear(s, [], undefined, badOptions);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.code, 'INVALID_COMMAND');
        assert.equal(res.state, s);
      }
      assert.equal(serializeGameState(s), before);
    }

    // Even direct resolveMarket with extreme overrideNpcLabor + R1 building accumulates via BigInt without throwing.
    const built = mustApply(s, { type: 'resolve_year_through_construction' });
    const report = resolveMarket(built, undefined, {
      overrideNpcLabor: Number.MAX_SAFE_INTEGER,
    });
    assert.equal(report.districts.Q1.laborSupply.n, BigInt(Number.MAX_SAFE_INTEGER) + 3n);
  });
});
