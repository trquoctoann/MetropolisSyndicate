import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyActingCeoChange,
  applyCommand,
  assertStateInvariants,
  computeTileBookValue,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  getFreeCash,
  getPlayerTileBookValueRatio,
  rational,
  registerScenarioBuildContract,
  type CommandResult,
  type GameState,
} from '../engine/index.ts';

function expectRejected(res: CommandResult, expectedCode: string): void {
  assert.equal(res.ok, false);
  if (res.ok) throw new Error('Expected rejection');
  assert.equal(res.error.code, expectedCode);
}

const PLAYERS = [
  { id: 'pA', name: 'Alpha' },
  { id: 'pB', name: 'Beta' },
  { id: 'pC', name: 'Gamma' },
  { id: 'pD', name: 'Delta' },
] as const;

function startYear1(seed = 'const-base-seed'): GameState {
  let state = createGame({ seed, players: PLAYERS });
  for (const pid of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId: pid });
    assert.equal(res.ok, true);
    state = res.state;
  }
  return state;
}

describe('Construction, CEO Control, Co-Funding & Dilution (AC01, AC04)', () => {
  it('AC01: I1 -> I2 upgrade without discounts costs $100 and sets cumulative build cost to $250', () => {
    let state = startYear1('ac01-seed');
    // Set tile 9 owned 100% by pA from Year 0 with I1 already standing (cumulativeListCost $150)
    // and existing profit history to confirm upgrade preserves history.
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [98] },
    });

    const cashBefore = state.players.pA!.cash;
    const submit = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'upgrade',
    });
    assert.equal(submit.ok, true);
    state = submit.state;
    assert.equal(state.players.pA!.lockedCash, 100);
    assert.equal(state.players.pA!.apRemaining, 2);

    const resolve = applyCommand(state, { type: 'resolve_year_through_construction' });
    assert.equal(resolve.ok, true);
    state = resolve.state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    assert.equal(state.players.pA!.cash, cashBefore - 100);
    assert.equal(state.players.pA!.lockedCash, 0);
    assert.equal(state.tiles[9]!.building?.type, 'I');
    assert.equal(state.tiles[9]!.building?.level, 2);
    assert.equal(state.tiles[9]!.building?.cumulativeListCost, 250);
    assert.deepEqual(state.tiles[9]!.building?.profitHistory, [98]);

    // Advance to Year 2, upgrade I2 -> I3 ($150 diff, cumulative $400), then Year 3 reject I3 -> I4!
    state = applyCommand(state, { type: 'advance_next_year' }).state;
    const up3 = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'upgrade',
    });
    assert.equal(up3.ok, true);
    assert.equal(up3.state.players.pA!.lockedCash, 150);
    state = applyCommand(up3.state, { type: 'resolve_year_through_construction' }).state;
    assert.equal(state.tiles[9]!.building?.level, 3);
    assert.equal(state.tiles[9]!.building?.cumulativeListCost, 400);

    state = applyCommand(state, { type: 'advance_next_year' }).state;
    const up4 = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'upgrade',
    });
    expectRejected(up4, 'MAX_LEVEL_REACHED');
    assert.equal(up4.state, state);
  });

  it('AC04: Book $400, 10,000 shares, A holds 4,000 & funds full $200 -> +3,500 shares, A=7,500/13,500, B 3,000 shares = $120', () => {
    let state = startYear1('ac04-seed');
    // Tile 9 (Q2, basePrice $400, A=0 -> Book $400): A=4000, B=3000, C=3000. Default autoFundLimit = 0.
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 4000, pB: 3000, pC: 3000 },
      acquiredYear: 0,
      building: null,
    });

    const tileBefore = state.tiles[9]!;
    assert.equal(computeTileBookValue(tileBefore, DEFAULT_CONFIG), 400);
    assert.equal(tileBefore.ownerCEO, 'pA');
    assert.deepEqual(
      getPlayerTileBookValueRatio(tileBefore, 'pB', computeTileBookValue(tileBefore, DEFAULT_CONFIG)),
      rational(120, 1),
    );

    const cashABefore = state.players.pA!.cash;
    const cashBBefore = state.players.pB!.cash;
    const cashCBefore = state.players.pC!.cash;

    // A orders R1 ($200). B and C have autoFundLimit = 0 -> A funds full $200 ($80 pro-rata + $120 shortfall).
    const submit = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'build',
      buildingType: 'R',
    });
    assert.equal(submit.ok, true);
    state = applyCommand(submit.state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    const tileAfter = state.tiles[9]!;
    assert.equal(tileAfter.attraction, 0);
    assert.equal(tileAfter.totalShares, 13500);
    assert.equal(tileAfter.shares.pA, 7500);
    assert.equal(tileAfter.shares.pB, 3000);
    assert.equal(tileAfter.shares.pC, 3000);
    assert.equal(state.players.pA!.cash, cashABefore - 200);
    assert.equal(state.players.pB!.cash, cashBBefore);
    assert.equal(state.players.pC!.cash, cashCBefore);

    const bookAfter = computeTileBookValue(tileAfter, DEFAULT_CONFIG);
    assert.equal(bookAfter, 540); // 400 + 0.70 * 200
    assert.deepEqual(getPlayerTileBookValueRatio(tileAfter, 'pB', bookAfter), rational(120, 1));
  });

  it('resolves autoFundLimit contention by higher ownership % first, then lower tile index, without reusing locked cash', () => {
    let state = startYear1('autofund-priority-seed');
    // Passive shareholder pB holds shares on 3 tiles being built in the same year:
    // - Tile 11 (Q2): pA=7000, pB=3000 (30%). Build C1 ($300) -> pB invited $90.
    // - Tile 13 (Q2): pC=6000, pB=4000 (40%). Build R1 ($200) -> pB invited $80.  [Priority #1: 40%]
    // - Tile 15 (Q2): pD=7000, pB=3000 (30%). Build R1 ($200) -> pB invited $60.  [Priority #3: 30%, tile 15 > tile 11]
    // Tile 11 is Priority #2 (30%, tile 11 < tile 15).
    state = configureScenarioTile(state, { tileIndex: 11, shares: { pA: 7000, pB: 3000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, { tileIndex: 13, shares: { pC: 6000, pB: 4000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, { tileIndex: 15, shares: { pD: 7000, pB: 3000 }, acquiredYear: 0 });

    // Give pB autoFundLimit = $150:
    // #1 Tile 13 (40%): invited $80 <= 150 -> FUNDS $80! Remaining limit = $70.
    // #2 Tile 11 (30%, idx 11): invited $90 > 70 -> SKIPS ($0)! Remaining limit = $70.
    // #3 Tile 15 (30%, idx 15): invited $60 <= 70 -> FUNDS $60! Remaining limit = $10.
    state = applyCommand(state, { type: 'set_auto_fund_limit', playerId: 'pB', limit: 150 }).state;

    const cashABefore = state.players.pA!.cash;
    const cashBBefore = state.players.pB!.cash;
    const cashCBefore = state.players.pC!.cash;
    const cashDBefore = state.players.pD!.cash;

    state = applyCommand(state, { type: 'submit_construction', playerId: 'pA', tileIndex: 11, action: 'build', buildingType: 'C' }).state;
    state = applyCommand(state, { type: 'submit_construction', playerId: 'pC', tileIndex: 13, action: 'build', buildingType: 'R' }).state;
    state = applyCommand(state, { type: 'submit_construction', playerId: 'pD', tileIndex: 15, action: 'build', buildingType: 'R' }).state;

    // Ordering players locked full costs upfront ($300, $200, $200).
    assert.equal(state.players.pA!.lockedCash, 300);
    assert.equal(state.players.pC!.lockedCash, 200);
    assert.equal(state.players.pD!.lockedCash, 200);

    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // Verify exact cash settlements & refunds of unused escrow!
    assert.equal(state.players.pB!.cash, cashBBefore - (80 + 60));
    assert.equal(state.players.pA!.cash, cashABefore - 300); // pB skipped tile 11 -> pA paid all $300
    assert.equal(state.players.pC!.cash, cashCBefore - 120); // pB auto-funded $80 -> pC paid $120, $80 returned!
    assert.equal(state.players.pD!.cash, cashDBefore - 140); // pB auto-funded $60 -> pD paid $140, $60 returned!

    // Verify integer share dilution on Tile 13 (pro-rata maintained: 60%/40%) and Tile 11 (pB diluted):
    // Tile 13: Book 400, C=200 -> +3500 shares split 120/80 = 2100 to pC, 1400 to pB -> 8100 / 5400 (still exact 60/40!)
    assert.equal(state.tiles[13]!.shares.pC, 8100);
    assert.equal(state.tiles[13]!.shares.pB, 5400);
    // Tile 11: Book 400, C=300 -> +5250 shares all to pA -> pA=12250, pB=3000.
    assert.equal(state.tiles[11]!.shares.pA, 12250);
    assert.equal(state.tiles[11]!.shares.pB, 3000);

    // Equal % tie-break by smaller tileIndex + NO reuse of locked cash:
    let state2 = startYear1('autofund-locked-cash-seed');
    state2 = configureScenarioTile(state2, { tileIndex: 9, shares: { pA: 6000, pB: 4000 }, acquiredYear: 0 });
    state2 = configureScenarioTile(state2, { tileIndex: 11, shares: { pC: 6000, pB: 4000 }, acquiredYear: 0 });
    state2 = configureScenarioTile(state2, { tileIndex: 13, shares: { pB: 10000 }, acquiredYear: 0 });
    // Give pB exactly $280 cash, autoFundLimit $200.
    // pB submits build R1 ($200) on own tile 13 -> locks $200, leaving ONLY $80 freeCash!
    // Tiles 9 and 11 each invite pB for $80 (both 40%). Smaller index tile 9 gets pB's $80 freeCash;
    // tile 11 CANNOT touch pB's $200 locked for tile 13 -> pB funds $0 on tile 11!
    state2 = configureScenarioPlayer(state2, 'pB', { cash: 280, autoFundLimit: 200 });
    state2 = applyCommand(state2, { type: 'submit_construction', playerId: 'pB', tileIndex: 13, action: 'build', buildingType: 'R' }).state;
    assert.equal(getFreeCash(state2.players.pB!), 80);

    state2 = applyCommand(state2, { type: 'submit_construction', playerId: 'pA', tileIndex: 9, action: 'build', buildingType: 'R' }).state;
    state2 = applyCommand(state2, { type: 'submit_construction', playerId: 'pC', tileIndex: 11, action: 'build', buildingType: 'R' }).state;

    const cashA2 = state2.players.pA!.cash;
    const cashC2 = state2.players.pC!.cash;
    state2 = applyCommand(state2, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state2, DEFAULT_CONFIG);

    assert.equal(state2.players.pB!.cash, 0); // $200 own build + $80 auto-fund on tile 9
    assert.equal(state2.players.pA!.cash, cashA2 - 120); // tile 9 (smaller index) got pB's $80
    assert.equal(state2.players.pC!.cash, cashC2 - 200); // tile 11 got $0 from pB
  });

  it('supports explicit co-investors covering shortfall, Hamilton share minting, and CEO takeover via dilution', () => {
    let state = startYear1('coinvestor-seed');
    // Tile 9 (Q2, Book $400): pA=4000 (CEO), pB=3000, Bank=3000 (Bank never funds).
    // pA builds C1 ($300) with co-investor pB committing up to $250 (pA locks $50).
    // Invites: pA=$120, pB=$90, Bank=$90 (unfunded).
    // pA locked $50 -> pays $50 (shortfall on pA's invite $70 + Bank's $90 = $160).
    // pB locked $250 -> pays own $90 + $160 shortfall = $250!
    // New shares = round(10000 * 0.70 * 300 / 400) = 5250.
    // Split by contribution (pA: 50, pB: 250 -> 1:5): pA gets 875, pB gets 4375!
    // Final shares: pA=4875, pB=7375, Bank=3000 -> pB becomes new ownerCEO and actingCEO!
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 4000, pB: 3000 },
      bankShares: 3000,
      acquiredYear: 0,
    });

    // pB explicitly approves a $250 co-investment commitment for pA's C1 build on tile 9.
    const approval = applyCommand(state, {
      type: 'approve_co_investment',
      playerId: 'pB',
      tileIndex: 9,
      orderingPlayerId: 'pA',
      action: 'build',
      buildingType: 'C',
      maxContribution: 250,
    });
    assert.equal(approval.ok, true);
    state = approval.state;

    const submit = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'build',
      buildingType: 'C',
      coInvestors: [{ playerId: 'pB', maxContribution: 250 }],
    });
    assert.equal(submit.ok, true);
    assert.equal(submit.state.players.pA!.lockedCash, 50);
    assert.equal(submit.state.players.pB!.lockedCash, 250);

    state = applyCommand(submit.state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    const tile = state.tiles[9]!;
    assert.equal(tile.totalShares, 15250);
    assert.equal(tile.shares.pA, 4875);
    assert.equal(tile.shares.pB, 7375);
    assert.equal(tile.bankShares, 3000);
    assert.equal(tile.ownerCEO, 'pB');
    assert.equal(tile.actingCEO, 'pB');
  });

  it('enforces CEO rules, one action per tile per year, actingCEO cancellation vs contract lock, and demolish >50% vote', () => {
    let state = startYear1('ceo-demolish-seed');
    // Tile 9: pA=2000 (20%, no 25% floor!), pB=1500, Bank=6500 -> pA IS ownerCEO!
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 2000, pB: 1500 },
      bankShares: 6500,
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [50, 75] },
    });
    assert.equal(state.tiles[9]!.ownerCEO, 'pA');

    // Non-CEO pB rejected without AP/cash loss.
    const nonCeo = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pB',
      tileIndex: 9,
      action: 'upgrade',
    });
    expectRejected(nonCeo, 'NOT_ACTING_CEO');
    assert.equal(nonCeo.state, state);

    // 100% Bank-owned tile 10 rejects construction.
    state = configureScenarioTile(state, {
      tileIndex: 10,
      shares: {},
      bankShares: 10000,
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    assert.equal(state.tiles[10]!.ownerCEO, null);
    assert.equal(
      applyCommand(state, { type: 'submit_construction', playerId: 'pA', tileIndex: 10, action: 'upgrade' }).ok,
      false,
    );

    // Hub tile rejects construction.
    state = configureScenarioTile(state, { tileIndex: 12, shares: { pA: 10000 }, acquiredYear: 0 });
    const hubBuild = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 12,
      action: 'build',
      buildingType: 'R',
    });
    expectRejected(hubBuild, 'TILE_NOT_BUILDABLE');

    // Tile 9 normal upgrade by pA, then second construction action on same tile rejected!
    const up = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'upgrade',
    });
    assert.equal(up.ok, true);
    state = up.state;
    const secondOnSameTile = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pA',
      tileIndex: 9,
      action: 'demolish',
    });
    expectRejected(secondOnSameTile, 'TILE_ACTION_ALREADY_USED');

    // Changing actingCEO on tile 9 cancels pA's normal upgrade, refunding 1 AP and $100 escrow!
    const changed = applyActingCeoChange(state, 9, 'pB', 'phase2_ceo_change');
    state = changed.state;
    assertStateInvariants(state, DEFAULT_CONFIG);
    assert.equal(state.players.pA!.apRemaining, 3);
    assert.equal(state.players.pA!.lockedCash, 0);
    assert.equal(state.tiles[9]!.actingCEO, 'pB');

    // Now test demolish vote with Bank shares in denominator (total 10,000, pA+pB = 3,500 <= 5,000):
    // Even if both pA and pB approve demolish, 3,500 <= 50% of 10,000 -> cancelled and AP refunded!
    state = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pB',
      tileIndex: 9,
      action: 'demolish',
    }).state;
    state = applyCommand(state, {
      type: 'vote_demolish',
      playerId: 'pA',
      tileIndex: 9,
      approve: true,
    }).state;
    assert.equal(state.players.pB!.apRemaining, 2);

    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);
    assert.equal(state.players.pB!.apRemaining, 3); // AP refunded!
    assert.notEqual(state.tiles[9]!.building, null); // Building still stands!

    // In year 2, 7,000 of 10,000 shares approve demolition. Clear cost and profit history.
    state = applyCommand(state, { type: 'advance_next_year' }).state;
    state = configureScenarioTile(state, {
      tileIndex: 11,
      shares: { pA: 4000, pB: 3000, pC: 3000 },
      acquiredYear: 0,
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [120, 140] },
    });
    // Contract-locked order on tile 13 backed by an authorized build contract locks actingCEO through Step 2.
    state = configureScenarioTile(state, { tileIndex: 13, shares: { pC: 10000 }, acquiredYear: 0 });
    state = registerScenarioBuildContract(state, {
      tileIndex: 13,
      action: 'build',
      buildingType: 'P',
      builderPlayerId: 'pC',
      funderPlayerId: 'pC',
      escrowAmount: 150,
    });
    const contractSubmit = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pC',
      tileIndex: 13,
      action: 'build',
      buildingType: 'P',
      isContractLocked: true,
    });
    assert.equal(contractSubmit.ok, true);
    state = contractSubmit.state;
    const blockedCeoChange = applyActingCeoChange(state, 13, 'pD', 'phase2_ceo_change');
    assert.equal(blockedCeoChange.state.tiles[13]!.actingCEO, 'pC'); // Locked through Step 2!

    state = applyCommand(state, { type: 'submit_construction', playerId: 'pA', tileIndex: 11, action: 'demolish' }).state;
    state = applyCommand(state, { type: 'vote_demolish', playerId: 'pB', tileIndex: 11, approve: true }).state; // 4000+3000=7000 > 5000!
    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);
    assert.equal(state.tiles[11]!.building, null);
    assert.equal(state.tiles[13]!.building?.type, 'P');
  });

  it('enforces hired CEO spendLimit and forbids hired CEO from demolishing', () => {
    let state = startYear1('hired-ceo-seed');
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
      ceoDelegation: { hiredCeo: 'pB', spendLimit: 90, expiresYear: 2 },
    });
    assert.equal(state.tiles[9]!.ownerCEO, 'pA');
    assert.equal(state.tiles[9]!.actingCEO, 'pB');

    // Upgrade costs $100 > spendLimit $90 -> rejected.
    const overLimit = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pB',
      tileIndex: 9,
      action: 'upgrade',
    });
    expectRejected(overLimit, 'HIRED_CEO_LIMIT_EXCEEDED');

    // Demolish forbidden for hired CEO.
    const cantDemolish = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'pB',
      tileIndex: 9,
      action: 'demolish',
    });
    expectRejected(cantDemolish, 'HIRED_CEO_CANNOT_DEMOLISH');
  });

  it('keeps existing ownerCEO on share tie, otherwise uses standard tie-break', () => {
    let state = startYear1('ceo-tie-seed');
    // pA and pB tied 5000/5000 with existing ownerCEO = pB -> keeps pB!
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 5000, pB: 5000 },
      ownerCEO: 'pB',
      acquiredYear: 0,
    });
    assert.equal(state.tiles[9]!.ownerCEO, 'pB');

    // No previous CEO + 5000/5000 tie -> lower year-start NetWorth wins!
    state = configureScenarioPlayer(state, 'pA', { cash: 3000 });
    state = configureScenarioPlayer(state, 'pB', { cash: 2000 });
    state = configureScenarioTile(state, {
      tileIndex: 10,
      shares: { pA: 5000, pB: 5000 },
      ownerCEO: null,
      acquiredYear: 0,
    });
    assert.equal(state.tiles[10]!.ownerCEO, 'pB');
  });

  it('AC06 (in-engine): equal 1/1/1 shareholders split odd invite ($200) and minted shares by tieOrder', () => {
    let state = startYear1('ac06-in-engine-seed');
    // 3 equal shareholders (3,333 / 3,333 / 3,333 = 9,999 total shares) on Q2 tile 9 (Book $400).
    // Give all 3 high autoFundLimit so all 3 auto-fund their exact Hamilton invite on R1 ($200):
    // 200 / 3 = 66 rem 2 -> first 2 in tieOrder among {pA, pB, pC} pay $67, third pays $66!
    const trio = state.tieOrder.filter((id) => id !== 'pD') as [string, string, string];
    const [first, second, third] = trio;
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { [first]: 3333, [second]: 3333, [third]: 3333 },
      ownerCEO: first,
      acquiredYear: 0,
    });
    state = applyCommand(state, { type: 'set_auto_fund_limit', playerId: second, limit: 500 }).state;
    state = applyCommand(state, { type: 'set_auto_fund_limit', playerId: third, limit: 500 }).state;

    const cashBefore = {
      [first]: state.players[first]!.cash,
      [second]: state.players[second]!.cash,
      [third]: state.players[third]!.cash,
    };

    state = applyCommand(state, {
      type: 'submit_construction',
      playerId: first,
      tileIndex: 9,
      action: 'build',
      buildingType: 'R',
    }).state;
    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    const paidFirst = cashBefore[first]! - state.players[first]!.cash;
    const paidSecond = cashBefore[second]! - state.players[second]!.cash;
    const paidThird = cashBefore[third]! - state.players[third]!.cash;
    assert.deepEqual([paidFirst, paidSecond, paidThird], [67, 67, 66]);
    assert.equal(paidFirst + paidSecond + paidThird, 200);

    // New shares = round(9999 * 0.70 * 200 / 400) = round(3499.65) = 3500.
    // Exact integer shares distributed by Hamilton without resetting totalShares to 10,000.
    assert.equal(state.tiles[9]!.totalShares, 9999 + 3500);
    const totalPlayerShares =
      (state.tiles[9]!.shares[first] ?? 0) +
      (state.tiles[9]!.shares[second] ?? 0) +
      (state.tiles[9]!.shares[third] ?? 0);
    assert.equal(totalPlayerShares, 13499);
  });

  it('uses pre-Step-2 board snapshot for Book before build on simultaneous adjacent builds and enforces 3 AP cap', () => {
    let state = startYear1('simultaneous-build-ap-seed');
    // Tile 9 (pA) builds I1 (-2 to neighbor 10); Tile 10 (pB) builds R1 in the SAME Step 2.
    // Tile 10 Book before build MUST use pre-Step-2 A=0 (Book $400 -> +3500 shares), NOT post-I1 A=-2!
    state = configureScenarioTile(state, { tileIndex: 9, shares: { pA: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, { tileIndex: 10, shares: { pB: 10000 }, acquiredYear: 0 });

    state = applyCommand(state, { type: 'submit_construction', playerId: 'pA', tileIndex: 9, action: 'build', buildingType: 'I' }).state;
    state = applyCommand(state, { type: 'submit_construction', playerId: 'pB', tileIndex: 10, action: 'build', buildingType: 'R' }).state;

    // pA uses remaining 2 AP on sealed bids (total 3 AP used), then 4th action rejected with INSUFFICIENT_AP!
    state = applyCommand(state, { type: 'submit_sealed_bid', playerId: 'pA', primaryTile: 13, primaryBid: 320 }).state;
    state = applyCommand(state, { type: 'submit_sealed_bid', playerId: 'pA', primaryTile: 14, primaryBid: 320 }).state;
    assert.equal(state.players.pA!.apRemaining, 0);

    const fourthAction = applyCommand(state, {
      type: 'submit_sealed_bid',
      playerId: 'pA',
      primaryTile: 15,
      primaryBid: 320,
    });
    expectRejected(fourthAction, 'INSUFFICIENT_AP');
    assert.equal(fourthAction.state, state);

    state = applyCommand(state, { type: 'resolve_year_through_construction' }).state;
    assertStateInvariants(state, DEFAULT_CONFIG);

    // Tile 10 issued 3500 shares (based on pre-Step-2 Book $400), and THEN attraction updated to -2 after Step 2!
    assert.equal(state.tiles[10]!.totalShares, 13500);
    assert.equal(state.tiles[10]!.attraction, -2);
    assert.equal(computeTileBookValue(state.tiles[10]!, DEFAULT_CONFIG), 500); // 400*(18/20) + 140 = 360 + 140 = 500
  });
});
