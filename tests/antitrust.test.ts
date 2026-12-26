import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  configureScenarioTile,
  createGame,
  evaluateAntitrustEligibility,
  rational,
  resolveMarket,
  type GameState,
} from '../engine/index.ts';

const PLAYERS = [
  { id: 'pR', name: 'ResOwner' },
  { id: 'pI', name: 'IndOwner' },
  { id: 'pC', name: 'ComOwner' },
  { id: 'pH', name: 'HubOwner' },
] as const;

function buildQ2Scenario(
  rLevel: number,
  iLevel: number,
  cLevel: number,
  activeHub: boolean,
  hubIndustrialShares = 0,
): GameState {
  let state = createGame({ seed: 'ac21-q2-seed', players: PLAYERS });
  for (const playerId of state.draftOrder) {
    const res = applyCommand(state, { type: 'year0_draft_land_timeout', playerId });
    assert.equal(res.ok, true);
    state = res.state;
  }

  const rPrices = DEFAULT_CONFIG.buildings.R.listPrices;
  const iPrices = DEFAULT_CONFIG.buildings.I.listPrices;
  const cPrices = DEFAULT_CONFIG.buildings.C.listPrices;

  state = configureScenarioTile(state, {
    tileIndex: 9,
    shares: { pR: 10000 },
    acquiredYear: 0,
    building: {
      type: 'R',
      level: rLevel,
      cumulativeListCost: rPrices[rLevel - 1]!,
      profitHistory: [],
    },
  });
  state = configureScenarioTile(state, {
    tileIndex: 11,
    shares: { pI: 10000 },
    acquiredYear: 0,
    building: {
      type: 'I',
      level: iLevel,
      cumulativeListCost: iPrices[iLevel - 1]!,
      profitHistory: [],
    },
  });
  state = configureScenarioTile(state, {
    tileIndex: 13,
    shares: { pC: 10000 },
    acquiredYear: 0,
    building: {
      type: 'C',
      level: cLevel,
      cumulativeListCost: cPrices[cLevel - 1]!,
      profitHistory: [],
    },
  });

  if (activeHub) {
    const hubShares: Record<string, number> = {};
    if (hubIndustrialShares > 0) hubShares.pI = hubIndustrialShares;
    if (10000 - hubIndustrialShares > 0) hubShares.pH = 10000 - hubIndustrialShares;
    state = configureScenarioTile(state, {
      tileIndex: 12,
      shares: hubShares,
      acquiredYear: 0,
    });
  }

  assertStateInvariants(state);
  return state;
}

describe('Wave 02 Antitrust Market Share & District Control (AC21, Hub 249/250, 27 CSV)', () => {
  it('AC21: Q2 Boom R1@9, I1@11, C1@13 (no hub) -> pre-fee 132/161/221, post-fee 132/195/187, I owner qualifies (195/514 >= 35%)', () => {
    const state = buildQ2Scenario(1, 1, 1, false);
    const report = resolveMarket(state);

    assert.equal(report.tiles[9]!.preFeeRevenue, 132);
    assert.equal(report.tiles[11]!.preFeeRevenue, 161);
    assert.equal(report.tiles[13]!.preFeeRevenue, 221);
    assert.equal(report.tiles[13]!.spotFeePaid, 34);

    assert.equal(report.tiles[9]!.postFeeRevenue, 132);
    assert.equal(report.tiles[11]!.postFeeRevenue, 195);
    assert.equal(report.tiles[13]!.postFeeRevenue, 187);
    assert.equal(report.cityEconomicRevenue, 514);
    assert.equal(report.feeReconciliation.discrepancy, 0);

    // Default prototype config: post_fee + includeHubs=true -> pI owns 195/514 (~37.94%) >= 35%!
    const postFee = report.antitrust;
    assert.equal(postFee.revenueBasis, 'post_fee');
    assert.equal(postFee.totalCityRevenue, 514);
    assert.deepEqual(postFee.players.pI!.ownedRevenue, rational(195, 1));
    assert.equal(postFee.players.pI!.qualifiesByRevenue, true);
    assert.equal(postFee.players.pI!.qualifies, true);

    // Pre-fee comparison mode: pI owns 161/514 (~31.32%) < 35% -> does NOT qualify.
    const preFee = evaluateAntitrustEligibility(
      state.tiles,
      report.tiles,
      state.playerOrder,
      DEFAULT_CONFIG,
      { revenueBasis: 'pre_fee', includeHubs: true },
    );
    assert.deepEqual(preFee.players.pI!.ownedRevenue, rational(161, 1));
    assert.equal(preFee.players.pI!.qualifiesByRevenue, false);
  });

  it('AC21 + active hub 12: total post-fee = 568; 249/10,000 hub shares fails (<35%), 250/10,000 passes (=35%) without premature rounding', () => {
    // 0 hub shares -> compare all 4 antitrust modes while hub 12 remains active on board!
    const baseState = buildQ2Scenario(1, 1, 1, true, 0);
    const baseRep = resolveMarket(baseState);
    assert.equal(baseRep.tiles[9]!.preFeeRevenue, 132);
    assert.equal(baseRep.tiles[11]!.preFeeRevenue, 161);
    assert.equal(baseRep.tiles[13]!.preFeeRevenue, 243);
    assert.equal(baseRep.tiles[13]!.spotFeePaid, 37);
    assert.equal(baseRep.tiles[11]!.postFeeRevenue, 198);
    assert.equal(baseRep.tiles[13]!.postFeeRevenue, 206);
    assert.equal(baseRep.tiles[12]!.hubBaseFee, 32);
    assert.equal(baseRep.tiles[12]!.postFeeRevenue, 32);

    const fourModes = [
      evaluateAntitrustEligibility(baseState.tiles, baseRep.tiles, baseState.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'pre_fee',
        includeHubs: false,
      }),
      evaluateAntitrustEligibility(baseState.tiles, baseRep.tiles, baseState.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'post_fee',
        includeHubs: false,
      }),
      evaluateAntitrustEligibility(baseState.tiles, baseRep.tiles, baseState.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'pre_fee',
        includeHubs: true,
      }),
      evaluateAntitrustEligibility(baseState.tiles, baseRep.tiles, baseState.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'post_fee',
        includeHubs: true,
      }),
    ];
    assert.deepEqual(
      fourModes.map((m) => [m.players.pI!.ownedRevenue.n, m.totalCityRevenue, m.players.pI!.qualifiesByRevenue]),
      [
        [161n, 536, false],
        [198n, 536, true],
        [161n, 568, false],
        [198n, 568, false],
      ],
    );

    // 249/10,000 hub shares -> displays "35.00%" if rounded, but exact comparison is STRICTLY < 35%!
    const state249 = buildQ2Scenario(1, 1, 1, true, 249);
    const rep249 = resolveMarket(state249);
    const st249 = rep249.antitrust.players.pI!;
    assert.equal(rep249.antitrust.totalCityRevenue, 568);
    assert.deepEqual(st249.ownedRevenue, rational(1987968n, 10000n));
    assert.equal(
      ((100 * Number(st249.ownedRevenue.n)) / Number(st249.ownedRevenue.d * 568n)).toFixed(2),
      '35.00',
    );
    assert.equal(st249.qualifiesByRevenue, false);

    // 250/10,000 hub shares -> exact 1988 / (10 * 568) = 35 / 100 -> qualifies!
    const state250 = buildQ2Scenario(1, 1, 1, true, 250);
    const rep250 = resolveMarket(state250);
    const st250 = rep250.antitrust.players.pI!;
    assert.equal(rep250.antitrust.totalCityRevenue, 568);
    assert.deepEqual(st250.ownedRevenue, rational(1988n, 10n));
    assert.deepEqual(st250.revenueShare, rational(35n, 100n));
    assert.equal(st250.qualifiesByRevenue, true);
  });

  it('matches all 27 building-level combinations in docs/reference/market-27.csv across every revenue and antitrust column', () => {
    const csvPath = resolve('docs/reference/market-27.csv');
    const lines = readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
    assert.equal(lines.length, 28); // header + 27 rows

    const counts = [0, 0, 0, 0];

    for (let rowIdx = 1; rowIdx < lines.length; rowIdx++) {
      const cols = lines[rowIdx]!.split(',').map((s) => Number(s.trim()));
      const [
        rLv,
        iLv,
        cLv,
        expR,
        expIPre,
        expCPre,
        expSpotFee,
        expToI,
        expToNpc,
        expHub,
        expPreExclHub,
        expPostExclHub,
        expPreInclHub,
        expPostInclHub,
      ] = cols as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];

      const state = buildQ2Scenario(rLv, iLv, cLv, true, 0);
      const rep = resolveMarket(state);

      assert.equal(rep.tiles[9]!.preFeeRevenue, expR, `Row (${rLv},${iLv},${cLv}) R`);
      assert.equal(rep.tiles[11]!.preFeeRevenue, expIPre, `Row (${rLv},${iLv},${cLv}) I_pre`);
      assert.equal(rep.tiles[13]!.preFeeRevenue, expCPre, `Row (${rLv},${iLv},${cLv}) C_pre`);
      assert.equal(rep.tiles[13]!.spotFeePaid, expSpotFee, `Row (${rLv},${iLv},${cLv}) spot_fee`);
      assert.equal(rep.tiles[11]!.spotFeeReceivedLocal, expToI, `Row (${rLv},${iLv},${cLv}) to_I`);
      assert.equal(rep.districts.Q2.spotFeesToNpcBudget, expToNpc, `Row (${rLv},${iLv},${cLv}) to_NPC`);
      assert.equal(rep.tiles[12]!.hubBaseFee, expHub, `Row (${rLv},${iLv},${cLv}) hub`);
      assert.equal(rep.feeReconciliation.discrepancy, 0);

      const preExcl = evaluateAntitrustEligibility(state.tiles, rep.tiles, state.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'pre_fee',
        includeHubs: false,
      }).players.pI!.qualifiesByRevenue;
      const postExcl = evaluateAntitrustEligibility(state.tiles, rep.tiles, state.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'post_fee',
        includeHubs: false,
      }).players.pI!.qualifiesByRevenue;
      const preIncl = evaluateAntitrustEligibility(state.tiles, rep.tiles, state.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'pre_fee',
        includeHubs: true,
      }).players.pI!.qualifiesByRevenue;
      const postIncl = evaluateAntitrustEligibility(state.tiles, rep.tiles, state.playerOrder, DEFAULT_CONFIG, {
        revenueBasis: 'post_fee',
        includeHubs: true,
      }).players.pI!.qualifiesByRevenue;

      assert.equal(Number(preExcl), expPreExclHub, `Row (${rLv},${iLv},${cLv}) pre_exclude_hub`);
      assert.equal(Number(postExcl), expPostExclHub, `Row (${rLv},${iLv},${cLv}) post_exclude_hub`);
      assert.equal(Number(preIncl), expPreInclHub, `Row (${rLv},${iLv},${cLv}) pre_include_hub`);
      assert.equal(Number(postIncl), expPostInclHub, `Row (${rLv},${iLv},${cLv}) post_include_hub`);

      counts[0]! += Number(preExcl);
      counts[1]! += Number(postExcl);
      counts[2]! += Number(preIncl);
      counts[3]! += Number(postIncl);
    }

    assert.deepEqual(counts, [8, 14, 6, 11]);
  });

  it('evaluates district 5/6 control strictly by >50% ownership (excluding hubs, 50% ties, and hired CEOs) and skips 0-revenue division', () => {
    let state = createGame({ seed: 'antitrust-district-control', players: PLAYERS });
    for (const playerId of state.draftOrder) {
      state = applyCommand(state, { type: 'year0_draft_land_timeout', playerId }).state;
    }

    // Zero-revenue board: revenue branch must not qualify or divide by zero.
    const emptyRep = resolveMarket(state);
    assert.equal(emptyRep.antitrust.totalCityRevenue, 0);
    for (const pid of state.playerOrder) {
      assert.equal(emptyRep.antitrust.players[pid]!.qualifiesByRevenue, false);
      assert.deepEqual(emptyRep.antitrust.players[pid]!.revenueShare, rational(0, 1));
    }

    // Q2 buildable plots: [9, 10, 11, 13, 14, 15], hub: 12.
    // Give pI >50% on 4 plots (9, 10, 11, 13), exact 50% on plot 14, plus 100% of Hub 12 -> STILL NOT 5/6!
    for (const idx of [9, 10, 11, 13]) {
      state = configureScenarioTile(state, { tileIndex: idx, shares: { pI: 5001, pR: 4999 }, acquiredYear: 0 });
    }
    state = configureScenarioTile(state, { tileIndex: 14, shares: { pI: 5000, pR: 5000 }, acquiredYear: 0 });
    state = configureScenarioTile(state, { tileIndex: 12, shares: { pI: 10000 }, acquiredYear: 0 });
    // Also make pH hired CEO of 5 plots in Q3 without owning shares -> hired management grants NO ownership!
    for (const idx of [17, 18, 19, 21, 22]) {
      state = configureScenarioTile(state, {
        tileIndex: idx,
        shares: { pC: 10000 },
        acquiredYear: 0,
        ceoDelegation: { hiredCeo: 'pH', spendLimit: 500, expiresYear: 3 },
      });
    }

    const repBefore = resolveMarket(state);
    assert.equal(repBefore.antitrust.players.pI!.qualifiesByDistrictControl, false);
    assert.equal(repBefore.antitrust.players.pH!.qualifiesByDistrictControl, false);
    assert.deepEqual(repBefore.antitrust.players.pC!.controlledDistricts, ['Q3']);
    assert.equal(repBefore.antitrust.players.pC!.qualifiesByDistrictControl, true);

    // Raise pI on plot 14 to 5,001/10,000 -> now owns >50% of 5/6 buildable plots in Q2 -> qualifies!
    state = configureScenarioTile(state, { tileIndex: 14, shares: { pI: 5001, pR: 4999 }, acquiredYear: 0 });
    const repAfter = resolveMarket(state);
    assert.deepEqual(repAfter.antitrust.players.pI!.controlledDistricts, ['Q2']);
    assert.equal(repAfter.antitrust.players.pI!.qualifiesByDistrictControl, true);
    assert.equal(repAfter.antitrust.players.pI!.qualifies, true);
  });
});
