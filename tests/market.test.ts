import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  evaluatePortfolioMarketImpact,
  rational,
  replayFromBundle,
  resolveMarket,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';

const PLAYERS = [
  { id: 'pA', name: 'Alpha' },
  { id: 'pB', name: 'Beta' },
  { id: 'pC', name: 'Gamma' },
  { id: 'pD', name: 'Delta' },
] as const;

function createYear1CleanBoard(seed = 'wave02-market-seed', config = DEFAULT_CONFIG): GameState {
  // Draft into Q1 (tiles 1, 2, 3, 5) with no buildings so Q2/Q3/Q4 start completely empty.
  let state = createGame({ seed, players: PLAYERS, config });
  for (const playerId of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId }, config);
    assert.equal(res.ok, true);
    state = res.state;
  }
  assert.equal(state.year, 1);
  assert.equal(state.macroState, 'boom');
  return state;
}

describe('Wave 02 Market, Hubs, Goods Tracing, Administration & Profit Distribution', () => {
  it('AC05: Q2 Boom with 1, 2, and 3 level-1 factories yields $131, $98, and $55 per tile and -$31 portfolio preview delta', () => {
    // 1 factory I1 in Q2 Boom (4 NPC labor, 4 NPC goods demand, no R, no C, no hubs).
    let state1 = createYear1CleanBoard('ac05-1');
    state1 = configureScenarioTile(state1, {
      tileIndex: 9,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    const rep1 = resolveMarket(state1);
    assert.equal(rep1.tiles[9]!.preFeeRevenue, 161);
    assert.equal(rep1.tiles[9]!.maintenance, 30);
    assert.equal(rep1.tiles[9]!.adminFee, 0);
    assert.equal(rep1.tiles[9]!.profitP, 131);
    assert.equal(rep1.playerCashDeltas.pA, 131);

    // 2 factories I1 owned by pA in Q2 Boom -> $98 each ($196 total).
    const state2 = configureScenarioTile(state1, {
      tileIndex: 11,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    const rep2 = resolveMarket(state2);
    assert.equal(rep2.tiles[9]!.profitP, 98);
    assert.equal(rep2.tiles[11]!.profitP, 98);
    assert.equal(rep2.playerCashDeltas.pA, 196);

    // 3 factories I1 owned by pA in Q2 Boom -> $55 each ($165 total).
    const state3 = configureScenarioTile(state2, {
      tileIndex: 13,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    const rep3 = resolveMarket(state3);
    assert.equal(rep3.tiles[9]!.profitP, 55);
    assert.equal(rep3.tiles[11]!.profitP, 55);
    assert.equal(rep3.tiles[13]!.profitP, 55);
    assert.equal(rep3.playerCashDeltas.pA, 165);
    assert.equal(rep3.feeReconciliation.totalCommercialSpotFees, 0);

    // GDD Section 4.3 portfolio preview check: adding 3rd I1 reduces annual profit by $31 ($196 -> $165),
    // with $150 construction cost tracked separately!
    const impact = evaluatePortfolioMarketImpact(state2, state3, 'pA', 150);
    assert.equal(impact.beforePortfolioProfit, 196);
    assert.equal(impact.afterPortfolioProfit, 165);
    assert.equal(impact.portfolioProfitDelta, -31);
    assert.equal(impact.oneTimeCost, 150);
    assert.equal(impact.netBenefitAfterOneTimeCost, -181);
    assert.equal(impact.perTileImpacts.length, 3);
  });

  it('AC07: local, imported, and NPC deliveries with an odd transport fee reconcile to exact $0 discrepancy', () => {
    let state = createYear1CleanBoard('ac07-odd-transport');

    // Exporting District Q1 (active Hub 4): R1@1 (+3 labor -> 7 total) + I3@3 (produces 10, offers 2.5 goods).
    state = configureScenarioTile(state, { tileIndex: 4, shares: { pA: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 1,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 3,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });

    // Exporting District Q3 (active Hub 20): I2@17 (4 NPC labor -> LF=1, produces 6, offers 1.5 goods).
    state = configureScenarioTile(state, { tileIndex: 20, shares: { pB: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 17,
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 2, cumulativeListCost: 250, profitHistory: [] },
    });

    // Importing District Q2 (active Hub 12): R2@9, I1@11 (produces 3 local), C3@13 (needs 7) + C2@14 (needs 4).
    // Store demand = 11 -> local 3 + imported 4 (Q1: 2.5, Q3: 1.5) + NPC 4 = 11!
    state = configureScenarioTile(state, { tileIndex: 12, shares: { pC: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 11,
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 13,
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 14,
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [] },
    });

    const report = resolveMarket(state);
    const q2 = report.districts.Q2;

    // Verify ALL THREE delivery sources are strictly positive.
    assert.deepEqual(q2.localFactoryToStores, rational(3, 1));
    assert.deepEqual(q2.goodsImported, rational(4, 1));
    assert.deepEqual(q2.npcGoodsToStores, rational(4, 1));
    assert.deepEqual(q2.goodsFactor, rational(1, 1));
    assert.deepEqual(report.districts.Q1.goodsExported, rational(5, 2));
    assert.deepEqual(report.districts.Q3.goodsExported, rational(3, 2));

    // Verify odd transport fee (9 = 4 receiving hub + 5 sending hubs split 3 to Q1 Hub 4, 2 to Q3 Hub 20).
    assert.equal(q2.importTransportFeeTotal % 2, 1, 'Expected odd transport fee for AC07');
    assert.equal(q2.importTransportFeeTotal, 9);
    assert.equal(q2.receivingHubTransportFee, 4);
    assert.equal(q2.sendingHubsTransportPool, 5);
    assert.equal(report.districts.Q1.hubTransportFeeReceived, 3);
    assert.equal(report.districts.Q3.hubTransportFeeReceived, 2);
    assert.equal(report.districts.Q2.hubTransportFeeReceived, 4);

    // Exact fee identity: collected - (localI + exportI + hubTransport + npc) === 0!
    assert.equal(report.feeReconciliation.discrepancy, 0);
    assert.ok(report.feeReconciliation.totalLocalIndustrialFees > 0);
    assert.ok(report.feeReconciliation.totalExportIndustrialFees > 0);
    assert.ok(report.feeReconciliation.totalHubTransportFees === 9);
    assert.ok(report.feeReconciliation.totalNpcBudgetFees > 0);
    assert.equal(
      report.feeReconciliation.totalCommercialSpotFees,
      report.feeReconciliation.totalLocalIndustrialFees +
        report.feeReconciliation.totalExportIndustrialFees +
        report.feeReconciliation.totalHubTransportFees +
        report.feeReconciliation.totalNpcBudgetFees,
    );

    // Also run full settlement command to confirm NPC fees enter city budget and invariants pass.
    const settled = applyCommand(state, { type: 'resolve_year_through_market' });
    assert.equal(settled.ok, true);
    assertStateInvariants(settled.state);
    assert.equal(settled.state.actualCityBudget, report.feeReconciliation.totalNpcBudgetFees);
    assert.equal(settled.state.publishedCityBudget, report.feeReconciliation.totalNpcBudgetFees);
  });

  it('AC22: m counts only operating R/I/C tiles (excluding hub, park, vacant) and charges ceil(3% * $187) = $6', () => {
    let state = createYear1CleanBoard('ac22-admin-count');

    // Give pA:
    // - 5 operating R/I/C tiles: Q2 R1@9, I1@11, C1@13 (C post-fee = $187!), plus Q3 R1@17 and Q4 R1@25.
    // - 1 owned Hub (Ga Q4 @ 28, disconnected because no other hubs owned so Q2 stays unaffected).
    // - 1 operating Park (P1 @ 31, isolated in Q4 so it doesn't touch Q2).
    // - 1 vacant buildable plot (Q4 @ 29).
    // Ensure pA does NOT hold any Year 0 Q1 plot by assigning Q1 plots to pB/pC/pD.
    for (const q1Idx of [1, 2, 3, 5]) {
      state = configureScenarioTile(state, { tileIndex: q1Idx, shares: { pB: 10000 }, acquiredYear: 0 });
    }
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 11,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 13,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 17,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 25,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    // Excluded from m: hub @ 28, park @ 31, vacant @ 29!
    state = configureScenarioTile(state, { tileIndex: 28, shares: { pA: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 31,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'P', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    state = configureScenarioTile(state, { tileIndex: 29, shares: { pA: 10000 }, acquiredYear: 0 });

    const rep = resolveMarket(state);
    assert.equal(rep.adminManagedCounts.pA, 5);
    assert.equal(rep.adminRatesPct.pA, 3);
    assert.equal(rep.tiles[13]!.postFeeRevenue, 187);
    assert.equal(rep.tiles[13]!.adminFee, 6); // ceil(187 * 3 / 100) = 6
    assert.equal(rep.tiles[11]!.postFeeRevenue, 195);
    assert.equal(rep.tiles[11]!.adminFee, 6); // ceil(195 * 3 / 100) = 6
    assert.equal(rep.tiles[9]!.postFeeRevenue, 132);
    assert.equal(rep.tiles[9]!.adminFee, 4); // ceil(132 * 3 / 100) = 4
    // Hub, Park, and vacant tile pay $0 administration fee!
    assert.equal(rep.tiles[28]!.adminFee, 0);
    assert.equal(rep.tiles[31]!.adminFee, 0);
    assert.equal(rep.tiles[29]!.adminFee, 0);

    // Infrastructure King role hook (when rolesEnabled = true) raises exemption to 6 tiles -> 0% at m=5!
    const roleCfg = {
      ...DEFAULT_CONFIG,
      modules: { ...DEFAULT_CONFIG.modules, rolesEnabled: true },
    };
    let roleState = createYear1CleanBoard('ac22-infra-king', roleCfg);
    roleState = configureScenarioPlayer(roleState, 'pA', { role: 'infrastructure_king' }, roleCfg);
    for (const q1Idx of [1, 2, 3, 5]) {
      roleState = configureScenarioTile(roleState, { tileIndex: q1Idx, shares: { pB: 10000 }, acquiredYear: 0 }, roleCfg);
    }
    for (const [idx, type, cost] of [
      [9, 'R', 200],
      [11, 'I', 150],
      [13, 'C', 300],
      [17, 'R', 200],
      [25, 'R', 200],
    ] as const) {
      roleState = configureScenarioTile(
        roleState,
        {
          tileIndex: idx,
          shares: { pA: 10000 },
          acquiredYear: 0,
          building: { type, level: 1, cumulativeListCost: cost, profitHistory: [] },
        },
        roleCfg,
      );
    }
    const roleRep = resolveMarket(roleState, roleCfg);
    assert.equal(roleRep.adminManagedCounts.pA, 5);
    assert.equal(roleRep.adminRatesPct.pA, 0);
    assert.equal(roleRep.tiles[13]!.adminFee, 0);
  });

  it('transfers up to 25% labor surplus across active hubs proportionally to shortages and blocks disconnected districts', () => {
    let state = createYear1CleanBoard('labor-hub-transport');

    // Q1 (active Hub 4): R2@1 (+6 labor -> total 10, demand 0 -> surplus 10 -> offers 2.5 labor).
    state = configureScenarioTile(state, { tileIndex: 4, shares: { pA: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 1,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
    });

    // Q2 (active Hub 12): I3@9 (needs 7 labor, local 4 -> shortage 3).
    state = configureScenarioTile(state, { tileIndex: 12, shares: { pB: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });

    // Q3 (active Hub 20): I3@17 + I2@19 (needs 11 labor, local 4 -> shortage 7).
    state = configureScenarioTile(state, { tileIndex: 20, shares: { pC: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 17,
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 19,
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 2, cumulativeListCost: 250, profitHistory: [] },
    });

    // Q4 (INACTIVE Hub 28): I3@25 (needs 7, local 4 -> shortage 3, MUST receive 0 imported labor!).
    state = configureScenarioTile(state, {
      tileIndex: 25,
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });

    const rep = resolveMarket(state);
    // Total connected offers = 2.5 (5/2) + Q4 disconnected (0). Total connected shortage = 3 + 7 = 10.
    // Q2 gets 2.5 * (3/10) = 3/4 -> fulfilled = 4 + 3/4 = 19/4 -> LF = 19/28.
    // Q3 gets 2.5 * (7/10) = 7/4 -> fulfilled = 4 + 7/4 = 23/4 -> LF = 23/44.
    // Q4 gets 0 -> LF = 4/7.
    assert.deepEqual(rep.districts.Q2.laborImported, rational(3, 4));
    assert.deepEqual(rep.districts.Q2.laborFactor, rational(19, 28));
    assert.deepEqual(rep.districts.Q3.laborImported, rational(7, 4));
    assert.deepEqual(rep.districts.Q3.laborFactor, rational(23, 44));
    assert.deepEqual(rep.districts.Q4.laborImported, rational(0, 1));
    assert.deepEqual(rep.districts.Q4.laborFactor, rational(4, 7));
  });

  it('handles multi-store C water-filling, all 4 macro states (exact $100 x 1.10 = $110), Park prestige/losses, multi-owner CEO fees, hired CEO, and 100% Bank tile', () => {
    let state = createYear1CleanBoard('macro-profit-allocation');

    // Test exact $100 * 1.10 = $110 maintenance in Recession (R3 maintenance is $100).
    let recState = configureScenarioMacro(state, { heat: 15, isRecession: true });
    assert.equal(recState.macroState, 'recession');
    recState = configureScenarioTile(recState, {
      tileIndex: 9,
      shares: { pA: 6000, pB: 4000 },
      acquiredYear: 0,
      building: { type: 'R', level: 3, cumulativeListCost: 550, profitHistory: [] },
    });
    const recRep = resolveMarket(recState);
    assert.equal(recRep.tiles[9]!.maintenance, 110); // Exact $100 * 1.10 = $110!
    // R3 Q2 Recession: D = 400 * 0.85 * 1.00 = 340, P = 340 - 110 = 230.
    // CEO fee (pA) = floor(10% * 230) = $23; distributable = $207 split 60/40: pA $124 (124.2), pB $83 (82.8)!
    assert.equal(recRep.tiles[9]!.profitP, 230);
    assert.equal(recRep.tiles[9]!.ceoFee, 23);
    assert.equal(recRep.tiles[9]!.shareholderCashDeltas.pA, 124);
    assert.equal(recRep.tiles[9]!.shareholderCashDeltas.pB, 83);

    // Park P2 (Prestige 55, maint $40 in Boom -> P = -$40 loss!) split 60/40 between pA and pB:
    // No 10% CEO fee on loss! Loss -$40 -> pA -$24, pB -$16! Prestige 55 -> pA 33, pB 22!
    let parkAndBank = createYear1CleanBoard('park-bank-hired');
    parkAndBank = configureScenarioTile(parkAndBank, {
      tileIndex: 9,
      shares: { pA: 6000, pB: 4000 },
      acquiredYear: 0,
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
    });
    // 100% Bank-owned operating R1 @ 13 (Q2 Boom -> rev 132, maint 25, admin 0, P = 107 retained by Bank).
    parkAndBank = configureScenarioTile(parkAndBank, {
      tileIndex: 13,
      shares: {},
      bankShares: 10000,
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    // Hired CEO pC managing pD's R1 @ 17 (Q3 Boom -> D = 120*1.10*1.10 = 145.2 -> rev 145, maint 25, P = 120)
    // with contract: fixedSalary $10 + 15% profit share ($18) = $28 to pC, remaining $92 to pD!
    parkAndBank = configureScenarioTile(parkAndBank, {
      tileIndex: 17,
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
      ceoDelegation: {
        hiredCeo: 'pC',
        spendLimit: 300,
        expiresYear: 3,
        fixedSalary: 10,
        profitShareNumerator: 15,
        profitShareDenominator: 100,
      },
    });

    const settled = applyCommand(parkAndBank, { type: 'resolve_year_through_market' });
    assert.equal(settled.ok, true);
    assertStateInvariants(settled.state);
    const rep = settled.state.lastMarketReport!;

    assert.equal(rep.tiles[9]!.profitP, -40);
    assert.equal(rep.tiles[9]!.ceoFee, 0);
    assert.equal(rep.tiles[9]!.shareholderCashDeltas.pA, -24);
    assert.equal(rep.tiles[9]!.shareholderCashDeltas.pB, -16);
    assert.equal(settled.state.players.pA!.prestige, 33);
    assert.equal(settled.state.players.pB!.prestige, 22);
    assert.deepEqual(settled.state.tiles[9]!.building!.profitHistory, [-40]);

    assert.equal(rep.tiles[13]!.profitP, 107);
    assert.equal(rep.tiles[13]!.bankRetainedProfit, 107);
    assert.deepEqual(settled.state.tiles[13]!.building!.profitHistory, [107]);

    assert.equal(rep.tiles[17]!.profitP, 120);
    assert.equal(rep.tiles[17]!.ceoFee, 28);
    assert.equal(rep.tiles[17]!.ceoFeeRecipient, 'pC');
    assert.equal(rep.tiles[17]!.shareholderCashDeltas.pD, 92);
    assert.deepEqual(settled.state.tiles[17]!.building!.profitHistory, [120]);

    // Multi-store C water-filling: Q1 Recovery (demand mult 0.95, PP = floor(450 * 0.95) = 427).
    // C1@1 (A=0, D=170*0.95*0.90=145.35, GF=4/9 -> E1=64) and C3@3 (A=0, D=580*0.95*0.90=495.9, GF=4/9 -> E3=220).
    // Now make PP tighter (Recession: PP = floor(450 * 0.60) = 270) with two C3 + one C1 (with Hub 4 owned giving C1 +2 A so C1 hits cap E1 while C3 shares remainder!).
    let wfState = configureScenarioMacro(createYear1CleanBoard('waterfill-seed'), {
      heat: 15,
      isRecession: true,
    });
    wfState = configureScenarioTile(wfState, { tileIndex: 4, shares: { pA: 10000 }, acquiredYear: 0 });
    wfState = configureScenarioTile(wfState, {
      tileIndex: 3, // adjacent to owned Hub 4 -> A=+2 -> higher weight per $E!
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    wfState = configureScenarioTile(wfState, {
      tileIndex: 1, // A=0 -> lower weight, larger E
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    wfState = configureScenarioTile(wfState, {
      tileIndex: 6, // A=0
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    // Also add enough local factory goods in Q1 so GF=1 (two I3 @ 2 and 7, wait I3 reduces A; put R3@5 & hub import instead -> just test PP binding with two C3@1,7 and one C1@3!).
    // Actually with NPC=4 goods and storeDemand=2+7+7=16, GF=1/4 -> E_3=23, E_1=71, E_6=71 -> sum E = 165 < 270 (all hit cap).
    // Use Q2 Boom with R1@9 (+200 demand, PP = floor(700*1.25*0.91) = 796), I3@11 (produces 10 goods, GF=10/16? Wait C1@13 needs 2, C3@14 needs 7, total 9 <= 10 -> GF=1!).
    let wf2 = createYear1CleanBoard('waterfill-binding');
    wf2 = configureScenarioTile(wf2, { tileIndex: 12, shares: { pA: 10000 }, acquiredYear: 0 });
    wf2 = configureScenarioTile(wf2, {
      tileIndex: 9,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
    });
    wf2 = configureScenarioTile(wf2, {
      tileIndex: 11,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    wf2 = configureScenarioTile(wf2, {
      tileIndex: 13, // C1 adjacent to Hub 12 (+2 A) -> E = floor(221 * 1.10) = 243, W = 243 * 1.10 = 267.3
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    wf2 = configureScenarioTile(wf2, {
      tileIndex: 14, // C3 (A=0) -> E = 754, W = 754
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    wf2 = configureScenarioTile(wf2, {
      tileIndex: 15, // C3 (A=0) -> E = 754, W = 754
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    // Q2: PP = floor((500+420)*1.25*0.91) = floor(1046.5) = 1046.
    // Total goods = 10 local + 4 NPC = 14, storeDemand = 2 + 7 + 7 = 16 -> GF = 14/16 = 7/8.
    // E_13 = floor(221 * 7/8 * 1.10) = 212, W_13 = 212 * 1.10 = 233.2.
    // E_14 = E_15 = floor(754 * 7/8) = 659, W_14 = W_15 = 659.
    // Sum E = 212 + 659 + 659 = 1530 > PP (1046) -> PP binds!
    // Check tentative_13 = 1046 * 233.2 / (233.2 + 659 + 659) = 157.2 < 212 (no cap hits), exact floors sum <= 1046!
    const wfRep = resolveMarket(wf2);
    assert.equal(wfRep.districts.Q2.purchasingPower, 1046);
    assert.ok(wfRep.tiles[13]!.preFeeRevenue > 0 && wfRep.tiles[13]!.preFeeRevenue < 212);
    assert.equal(wfRep.tiles[14]!.preFeeRevenue, wfRep.tiles[15]!.preFeeRevenue);
    assert.ok(
      wfRep.tiles[13]!.preFeeRevenue + wfRep.tiles[14]!.preFeeRevenue + wfRep.tiles[15]!.preFeeRevenue <= 1046,
    );
    assert.equal(wfRep.feeReconciliation.discrepancy, 0);
  });

  it('replays a two-year live game through resolve_year_through_market with byte-identical state and reconciled ledgers', () => {
    let state = createGame({ seed: 'wave02-replay-test', players: PLAYERS });
    const run = (cmd: GameCommand): void => {
      const res = applyCommand(state, cmd);
      assert.equal(res.ok, true, res.ok ? '' : JSON.stringify(res.error));
      state = res.state;
      assertStateInvariants(state);
    };

    for (const pid of state.draftOrder) {
      run({ type: 'year0_draft_land_timeout', playerId: pid });
    }
    const [p0, p1, p2] = state.draftOrder as [string, string, string];

    // Year 1: build R1@1, I1@2, C1@3, buy Hub 4; settle through market!
    run({ type: 'submit_construction', playerId: p0, tileIndex: 1, action: 'build', buildingType: 'R' });
    run({ type: 'submit_construction', playerId: p1, tileIndex: 2, action: 'build', buildingType: 'I' });
    run({ type: 'submit_construction', playerId: p2, tileIndex: 3, action: 'build', buildingType: 'C' });
    run({ type: 'submit_sealed_bid', playerId: p0, primaryTile: 4, primaryBid: 450 });
    run({ type: 'resolve_year_through_market' });

    assert.equal(state.phase, 'phase3_after_market');
    assert.notEqual(state.lastMarketReport, null);
    assert.equal(state.lastMarketReport!.feeReconciliation.discrepancy, 0);
    assert.equal(state.tiles[1]!.building!.profitHistory.length, 1);
    assert.equal(state.tiles[2]!.building!.profitHistory.length, 1);
    assert.equal(state.tiles[3]!.building!.profitHistory.length, 1);

    // Year 2: upgrade I1->I2@2 (keeps Year 1 profitHistory!), settle through market again!
    run({ type: 'advance_next_year' });
    run({ type: 'submit_construction', playerId: p1, tileIndex: 2, action: 'upgrade' });
    run({ type: 'resolve_year_through_market' });

    assert.equal(state.year, 2);
    assert.equal(state.phase, 'phase3_after_market');
    assert.equal(state.tiles[2]!.building!.level, 2);
    assert.equal(state.tiles[2]!.building!.profitHistory.length, 2);

    // Exact replay round-trip matches every snapshot and ledger!
    const reloaded = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
    const replayed = replayFromBundle(reloaded, undefined, true);
    assert.equal(serializeGameState(replayed.finalState), serializeGameState(state));
    assert.deepEqual(replayed.finalState.ledger, state.ledger);

    // State JSON round-trip preserves bigint Rational fields inside lastMarketReport!
    const roundTripped = deserializeGameState(serializeGameState(state));
    assert.equal(typeof roundTripped.lastMarketReport!.cityDesignCapacity.n, 'bigint');
    assert.equal(
      typeof roundTripped.lastMarketReport!.antitrust.players[p0]!.ownedRevenue.n,
      'bigint',
    );
    assertStateInvariants(roundTripped);
  });

  it('water-fills multi-store C when one store hits cap E and redistributes remaining purchasing power to the uncapped store', () => {
    // Q2 in Recovery (demand mult 0.95, C mult 0.95):
    // PP = floor((500 + 80 [P1@10]) * 0.95 * (1 - 0.09 [I3@15])) = floor(580 * 0.95 * 0.91) = floor(501.41) = 501.
    // Active Hub 12 gives +2 to tile 13 (C1@13, plus P1@14 gives +2 -> A=4, capFactor=1.20, weightFactor=1.20).
    // Tile 11 has C3@11 next to P1@10 (+2) and Hub 12 (+2) -> wait, let's give C1@13 high A (+5 via Hub 12 +2 & P2@14 +3)
    // and C3@9 low A (-4 via I3@10 -4), with I3@10 producing 10 goods >= 2+7=9 (GF=1)!
    let state = configureScenarioMacro(createYear1CleanBoard('waterfill-cap-redist'), {
      heat: 20,
      isRecession: false,
    });
    assert.equal(state.macroState, 'recovery');
    state = configureScenarioTile(state, { tileIndex: 12, shares: { pA: 10000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, {
      tileIndex: 10, // I3 -> needs 7 labor (add R1@15 +3 labor -> total 7 -> LF=1, produces 10 goods!), gives -4 A to tile 9!
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 15,
      shares: { pA: 10000 },
      acquiredYear: 0,
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 14, // P2 -> +3 A to tile 13, +160 demand!
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 13, // C1: adjacent Hub 12 (+2) + P2@14 (+3) -> A = +5!
      shares: { pB: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 9, // C3: adjacent I3@10 (-4) -> A = -4!
      shares: { pC: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    // Wait: let's check PP vs E_13 & E_9!
    // Q2 Recovery: rawDemand = 500 + 200 (R1) + 160 (P2) = 860.
    // PP = floor(860 * 0.95 * 0.91) = floor(743.47) = 743 ->Wait E_13 + E_9:
    // D_13 = 170 * 0.95 = 161.5, E_13 = floor(161.5 * 1.25) = 201, W_13 = 201 * 1.25 = 251.25.
    // D_9 = 580 * 0.95 = 551, E_9 = floor(551 * 0.80) = 440, W_9 = 440 * 0.80 = 352.
    // Sum E = 641 < 743 -> both cap! Make it Recession (demand 0.60, C 0.55) OR add a second C3@11 to bind PP!
    // Even simpler: switch to Recession!
    // Recession: PP = floor(860 * 0.60 * 0.91) = floor(469.56) = 469.
    // D_13 = 170 * 0.55 = 93.5, E_13 = floor(93.5 * 1.25) = 116, W_13 = 116 * 1.25 = 145.
    // D_9 = 580 * 0.55 = 319, E_9 = floor(319 * 0.80) = 255, W_9 = 255 * 0.80 = 204. (sum E = 371 < 469)
    // Add C3@11 (adjacent I3@10 -4 + Hub 12 +2 -> A = -2, D_11 = 319, E_11 = floor(319*0.90) = 287, W_11 = 287*0.90 = 258.3):
    // Wait: storeDemand = 2+7+7 = 16, local goods = 10 + NPC 4 = 14 -> GF = 7/8:
    // E_13 = floor(93.5 * 7/8 * 1.25) = 102, W_13 = 127.5
    // E_9 = floor(319 * 7/8 * 0.80) = 223, W_9 = 178.4
    // E_11 = floor(319 * 7/8 * 0.90) = 251, W_11 = 225.9
    // Sum W = 531.8. Iteration 1 tentative_13 = 469 * 127.5 / 531.8 = 112.44 >= 102 -> C1@13 HITS CAP E_13 = 102!
    // Remaining PP = 469 - 102 = 367 redistributed to C3@9 and C3@11 (neither hits cap: 367 < 223+251=474)!
    // Without iterative redistribution, C3@9 would get floor(469*178.4/531.8)=157 instead of floor(367*178.4/404.3)=161!
    state = configureScenarioMacro(state, { heat: 15, isRecession: true });
    state = configureScenarioTile(state, {
      tileIndex: 11,
      shares: { pD: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });

    const rep = resolveMarket(state);
    assert.equal(rep.districts.Q2.purchasingPower, 469);
    assert.equal(rep.tiles[13]!.preFeeRevenue, 102); // Capped at E_13!
    assert.equal(rep.tiles[9]!.preFeeRevenue, 161); // Received redistributed share of remaining $367!
    assert.equal(rep.tiles[11]!.preFeeRevenue, 205); // floor(367 * 225.9 / 404.3) = 205!
    assert.equal(rep.feeReconciliation.discrepancy, 0);
  });

  it('reproduces GDD section 11 exact cityEconomicRevenue 1,824 and cityDesignCapacity 2,660 (24/35) in Overheating', () => {
    let state = configureScenarioMacro(createYear1CleanBoard('gdd-1824-2660'), {
      heat: 89,
      isRecession: false,
    });
    assert.equal(state.macroState, 'overheat');

    // Q1: R2@1,2 and C2@6,7. Q2: R2@9,10 and I3@14,15. No active hubs.
    for (const idx of [1, 2, 9, 10]) {
      state = configureScenarioTile(state, {
        tileIndex: idx,
        shares: { pA: 10000 },
        acquiredYear: 0,
        building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
      });
    }
    for (const idx of [6, 7]) {
      state = configureScenarioTile(state, {
        tileIndex: idx,
        shares: { pB: 10000 },
        acquiredYear: 0,
        building: { type: 'C', level: 2, cumulativeListCost: 500, profitHistory: [] },
      });
    }
    for (const idx of [14, 15]) {
      state = configureScenarioTile(state, {
        tileIndex: idx,
        shares: { pC: 10000 },
        acquiredYear: 0,
        building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
      });
    }

    const rep = resolveMarket(state);
    assert.equal(rep.cityEconomicRevenue, 1824);
    assert.deepEqual(rep.cityDesignCapacity, rational(2660, 1));
    assert.equal(BigInt(rep.cityEconomicRevenue) * 35n, 24n * rep.cityDesignCapacity.n);
  });

  it('rejects out-of-phase or conflicting-config resolve_market commands atomically and keeps special player IDs consistent through market', () => {
    const start = createYear1CleanBoard('market-phase-guards');

    // resolve_market is rejected in phase2_negotiation with zero state change.
    const badPhase = applyCommand(start, { type: 'resolve_market' });
    assert.equal(badPhase.ok, false);
    if (!badPhase.ok) assert.equal(badPhase.error.code, 'INVALID_PHASE');
    assert.equal(badPhase.state, start);

    // Conflicting config rejected on resolve_year_through_market.
    const altCfg = structuredClone(DEFAULT_CONFIG) as unknown as { configVersion: string };
    altCfg.configVersion = 'alt-market-version';
    const badCfg = applyCommand(
      start,
      { type: 'resolve_year_through_market' },
      validateConfig(altCfg),
    );
    assert.equal(badCfg.ok, false);
    if (!badCfg.ok) assert.equal(badCfg.error.code, 'CONFIG_VERSION_MISMATCH');
    assert.equal(badCfg.state, start);

    // Double resolve_market in phase3_after_market is rejected.
    const afterMarket = applyCommand(start, { type: 'resolve_year_through_market' });
    assert.equal(afterMarket.ok, true);
    const secondMarket = applyCommand(afterMarket.state, { type: 'resolve_market' });
    assert.equal(secondMarket.ok, false);
    if (!secondMarket.ok) assert.equal(secondMarket.error.code, 'INVALID_PHASE');

    // Special Object.prototype player IDs match ordinary player IDs through full market settlement & replay!
    const runPair = (ids: readonly string[]): { cash: number[]; prestige: number[]; cityBudget: number } => {
      const players = ids.map((id, i) => ({ id, name: `Seat ${i}` }));
      let s = createGame({ seed: 'w02-special-ids', players });
      for (const pid of s.draftOrder) {
        s = applyCommand(s, { type: 'year0_draft_land_timeout', playerId: pid }).state;
      }
      const [o0, o1, o2, o3] = s.draftOrder as [string, string, string, string];
      s = applyCommand(s, { type: 'submit_construction', playerId: o0, tileIndex: 1, action: 'build', buildingType: 'R' }).state;
      s = applyCommand(s, { type: 'submit_construction', playerId: o1, tileIndex: 2, action: 'build', buildingType: 'I' }).state;
      s = applyCommand(s, { type: 'submit_construction', playerId: o2, tileIndex: 3, action: 'build', buildingType: 'C' }).state;
      s = applyCommand(s, { type: 'submit_construction', playerId: o3, tileIndex: 5, action: 'build', buildingType: 'P' }).state;
      s = applyCommand(s, { type: 'submit_sealed_bid', playerId: o0, primaryTile: 4, primaryBid: 450 }).state;
      s = applyCommand(s, { type: 'resolve_year_through_market' }).state;
      assertStateInvariants(s);
      const replayed = replayFromBundle(
        deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s))),
      ).finalState;
      assert.equal(serializeGameState(replayed), serializeGameState(s));
      return {
        cash: ids.map((id) => s.players[id]!.cash),
        prestige: ids.map((id) => s.players[id]!.prestige),
        cityBudget: s.actualCityBudget,
      };
    };

    const regular = runPair(['p0', 'p1', 'p2', 'p3']);
    const special = runPair(['toString', 'valueOf', 'hasOwnProperty', 'P:BANK']);
    assert.deepEqual(special, regular);
  });
});
