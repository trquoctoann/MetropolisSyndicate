import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildViewerDecisionClarity,
  buildWave08Config,
  buildWave10Config,
  computeMunicipalTenderFunding,
  configureScenarioCityBudget,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getTenderPackageDefinitions,
  previewActions,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

function mustApply(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    `Expected ${cmd.type} to succeed, got: ${res.ok ? '' : `[${res.error.code}] ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

function setupGameToYear9(
  seed: string,
  config: GameConfig,
  year9TargetBudget: number | null,
): GameState {
  let s = createGame({
    seed,
    config,
    players: [
      { id: 'p1', name: 'Minh' },
      { id: 'p2', name: 'Linh' },
      { id: 'p3', name: 'Khoa' },
      { id: 'p4', name: 'Trang' },
    ],
  });
  // Year 0 draft: p1, p2, p3, p4 get 4 plots in Q1/Q2
  const draftOrderTiles = [1, 2, 9, 10];
  let idx = 0;
  while (s.phase === 'year0_land_draft') {
    s = mustApply(s, {
      type: 'year0_draft_land',
      playerId: getCurrentDraftPlayer(s)!,
      tileIndex: draftOrderTiles[idx++]!,
    });
  }
  while (s.phase === 'year0_role_draft') {
    s = mustApply(s, {
      type: 'year0_select_role',
      playerId: getCurrentRoleDraftPlayer(s)!,
      role: s.availableRoles[0]!,
    });
  }
  while (s.phase === 'year0_objective_draft') {
    for (const pid of s.playerOrder) {
      if (s.players[pid]!.secretObjective !== null) continue;
      const priv = buildPlayerPrivateState(s, pid);
      s = mustApply(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: priv.objectiveCandidates[0]!,
      });
    }
  }

  // Advance smoothly to Year 9
  while (s.year < 9) {
    if (s.electionPending && !s.electionResolved) {
      for (const pid of s.playerOrder) {
        s = mustApply(s, {
          type: 'submit_election_bid',
          playerId: pid,
          candidateId: s.year === 4 ? 'p1' : 'p2',
          campaignSpend: 0,
        });
      }
      s = mustApply(s, { type: 'resolve_election' });
    }
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
  }

  // Give each player a developed plot in specific districts for Year 9 closing eligibility:
  // p1 (Minh): Q1 (#1 R1), p4 (Trang): Q2 (#9 R1), p2 (Linh): Q3 (#17 R1), p3 (Khoa): Q4 (#25 R1)
  s = configureScenarioTile(s, {
    tileIndex: 1,
    shares: { p1: 10000 },
    building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
  });
  s = configureScenarioTile(s, {
    tileIndex: 9,
    shares: { p4: 10000 },
    building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
  });
  s = configureScenarioTile(s, {
    tileIndex: 17,
    shares: { p2: 10000 },
    building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
  });
  s = configureScenarioTile(s, {
    tileIndex: 25,
    shares: { p3: 10000 },
    building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
  });
  // Clear default drafted tiles so ownership is crisp
  for (const idxClr of [2, 10]) {
    if (s.tiles[idxClr]!.ownerCEO !== null) {
      s = configureScenarioTile(s, { tileIndex: idxClr, shares: {}, bankShares: 10000 });
    }
  }
  for (const pid of ['p1', 'p2', 'p3', 'p4'] as const) {
    s = configureScenarioPlayer(s, pid, { cash: 2000, bankDebt: 0 });
  }
  if (year9TargetBudget !== null) {
    s = configureScenarioCityBudget(s, year9TargetBudget);
  }
  return s;
}

describe('Wave 10.2 Municipal Service Tenders (Experimental Pilot)', () => {
  it('Enforces exact Year 9 funding formula across all documented boundary values (899, 900, 1799, 1800, 3223)', () => {
    assert.deepEqual(computeMunicipalTenderFunding(899), {
      packagesPerYear: 0,
      ceiling: 0,
      initialReserve: 0,
    });
    assert.deepEqual(computeMunicipalTenderFunding(900), {
      packagesPerYear: 1,
      ceiling: 150,
      initialReserve: 450,
    });
    assert.deepEqual(computeMunicipalTenderFunding(1799), {
      packagesPerYear: 1,
      ceiling: 250,
      initialReserve: 750,
    });
    assert.deepEqual(computeMunicipalTenderFunding(1800), {
      packagesPerYear: 2,
      ceiling: 150,
      initialReserve: 900,
    });
    assert.deepEqual(computeMunicipalTenderFunding(3223), {
      packagesPerYear: 2,
      ceiling: 250,
      initialReserve: 1500,
    });
    // Rotating district pairs across Years 10, 11, 12
    const cfg = buildWave10Config({ modules: { municipalTendersEnabled: true } });
    assert.deepEqual(getTenderPackageDefinitions(10, 2, cfg), [
      { key: 'A', districts: ['Q1', 'Q2'] },
      { key: 'B', districts: ['Q3', 'Q4'] },
    ]);
    assert.deepEqual(getTenderPackageDefinitions(11, 2, cfg), [
      { key: 'A', districts: ['Q1', 'Q3'] },
      { key: 'B', districts: ['Q2', 'Q4'] },
    ]);
    assert.deepEqual(getTenderPackageDefinitions(12, 2, cfg), [
      { key: 'A', districts: ['Q1', 'Q4'] },
      { key: 'B', districts: ['Q2', 'Q3'] },
    ]);
    assert.deepEqual(getTenderPackageDefinitions(10, 1, cfg), [
      { key: 'city', districts: ['Q1', 'Q2', 'Q3', 'Q4'] },
    ]);
  });

  it('Reproduces the exact B = 3,223 Year 9 -> Year 10 example with ledger reconciliation, zero double counting, and Year 12 zero reserve', () => {
    const cfg = buildWave10Config({ modules: { municipalTendersEnabled: true } });
    // Setup Year 9 so post-tax reconciled B at Year 9 close equals exact $3,223.
    let sProbe = setupGameToYear9('w10-b3223-example', cfg, 3223);
    const probeSettled = mustApply(sProbe, { type: 'settle_year' });
    const taxAddedInY9 = probeSettled.lastAnnualSettlement!.totalWealthTaxCollected;
    const adjustedY9Start = 3223 - taxAddedInY9;

    let s = setupGameToYear9('w10-b3223-example', cfg, adjustedY9Start);
    s = mustApply(s, { type: 'settle_year' });

    const mt9 = s.municipalTenders;
    assert.ok(mt9 !== null && mt9 !== undefined);
    assert.equal(mt9.status, 'active');
    assert.equal(mt9.reconciledBudgetBase, 3223);
    assert.equal(mt9.packagesPerYear, 2);
    assert.equal(mt9.ceiling, 250);
    assert.equal(mt9.initialReserve, 1500);
    assert.equal(mt9.remainingReserve, 1500);
    assert.equal(s.publishedCityBudget, 1723);
    assert.equal(s.actualCityBudget, 1723);

    // Advance to Year 10 (election year -> resolve election first)
    s = mustApply(s, { type: 'advance_next_year' });
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p1',
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });

    const y10Pkgs = s.municipalTenders!.packages.filter((p) => p.year === 10);
    assert.equal(y10Pkgs.length, 2);
    assert.deepEqual(y10Pkgs[0]!.eligiblePlayerIds.slice().sort(), ['p1', 'p4']); // Minh & Trang in Q1+Q2
    assert.deepEqual(y10Pkgs[1]!.eligiblePlayerIds.slice().sort(), ['p2', 'p3']); // Linh & Khoa in Q3+Q4

    // Exact bids from Section 10.2 worked example:
    // A: Minh $180, Trang $160; B: Linh $200, Khoa $220
    s = mustApply(s, { type: 'submit_municipal_tender', playerId: 'p1', packageKey: 'A', quote: 180 });
    s = mustApply(s, { type: 'submit_municipal_tender', playerId: 'p4', packageKey: 'A', quote: 160 });
    s = mustApply(s, { type: 'submit_municipal_tender', playerId: 'p2', packageKey: 'B', quote: 200 });
    s = mustApply(s, { type: 'submit_municipal_tender', playerId: 'p3', packageKey: 'B', quote: 220 });

    // All 4 bidders spent exactly 1 AP and hold $100 escrow
    for (const pid of ['p1', 'p2', 'p3', 'p4'] as const) {
      assert.equal(s.players[pid]!.apRemaining, 2);
      assert.equal(s.players[pid]!.lockedCash, 100);
    }

    const termDeltaBefore = s.termOperatingBudgetDelta;
    const pubBudgetBeforeSettle = s.publishedCityBudget;
    s = mustApply(s, { type: 'settle_year' });

    const pkgA = s.municipalTenders!.packages.find((p) => p.year === 10 && p.key === 'A')!;
    const pkgB = s.municipalTenders!.packages.find((p) => p.year === 10 && p.key === 'B')!;
    assert.equal(pkgA.status, 'awarded');
    assert.equal(pkgA.winnerId, 'p4'); // Trang
    assert.equal(pkgA.winningQuote, 160);
    assert.equal(pkgA.unusedReleased, 90);

    assert.equal(pkgB.status, 'awarded');
    assert.equal(pkgB.winnerId, 'p2'); // Linh
    assert.equal(pkgB.winningQuote, 200);
    assert.equal(pkgB.unusedReleased, 50);

    // City paid $360, released $140, retains $1,000 for Years 11-12
    assert.equal(s.municipalTenders!.remainingReserve, 1000);
    const y10Tax = s.lastAnnualSettlement!.totalWealthTaxCollected;
    assert.equal(s.actualCityBudget, pubBudgetBeforeSettle + 140 + y10Tax);
    // Term operating budget delta accounts for real -$360 invoice ONCE (zero credit for internal +140 release!)
    assert.equal(s.termOperatingBudgetDelta - termDeltaBefore, -360 + y10Tax);

    // Verify Trang net tender cashflow = +$60 ($160 - $100), Linh = +$100 ($200 - $100), Minh/Khoa = $0 net (hold released)
    const tenderNet = (pid: string) =>
      s.ledger
        .filter((e) => e.year === 10 && e.playerId === pid && e.kind.startsWith('municipal_tender_'))
        .reduce((acc, e) => acc + e.cashDelta, 0);
    assert.equal(tenderNet('p4'), 60);
    assert.equal(tenderNet('p2'), 100);
    assert.equal(tenderNet('p1'), 0);
    assert.equal(tenderNet('p3'), 0);

    // Advance through Years 11 & 12 (unfilled packages release full remaining reserve) -> Year 12 closes with 0 reserve & 0 holds
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.municipalTenders!.remainingReserve, 500);
    s = mustApply(s, { type: 'advance_next_year' });
    s = mustApply(s, { type: 'settle_year' });
    assert.equal(s.phase, 'game_over');
    assert.equal(s.municipalTenders!.remainingReserve, 0);
    assert.equal(s.escrowHolds.length, 0);
    assert.equal(createReplayBundle(s).formatVersion, '1.1.0');

    // Pure command-driven 12-year tender game verifies exact JSON ReplayBundle round-trip (formatVersion 1.1.0)
    let pure = createGame({
      seed: 'w10-pure-replay-tenders',
      config: cfg,
      players: [
        { id: 'p1', name: 'Minh' },
        { id: 'p2', name: 'Linh' },
        { id: 'p3', name: 'Khoa' },
        { id: 'p4', name: 'Trang' },
      ],
    });
    const dTiles = [1, 2, 9, 10];
    let di = 0;
    while (pure.phase === 'year0_land_draft') {
      pure = mustApply(pure, {
        type: 'year0_draft_land',
        playerId: getCurrentDraftPlayer(pure)!,
        tileIndex: dTiles[di++]!,
      });
    }
    while (pure.phase === 'year0_role_draft') {
      pure = mustApply(pure, {
        type: 'year0_select_role',
        playerId: getCurrentRoleDraftPlayer(pure)!,
        role: pure.availableRoles[0]!,
      });
    }
    for (const pid of pure.playerOrder) {
      pure = mustApply(pure, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: buildPlayerPrivateState(pure, pid).objectiveCandidates[0]!,
      });
    }
    // Build on every drafted tile in Year 1 and fund city budget via Year 4+7 campaign spend so Year 9 B >= 900!
    for (const pid of pure.playerOrder) {
      const own = pure.tiles.find((t) => t.ownerCEO === pid)!;
      pure = mustApply(pure, {
        type: 'submit_construction',
        playerId: pid,
        tileIndex: own.index,
        action: 'build',
        buildingType: 'R',
      });
    }
    while ((pure.phase as string) !== 'game_over') {
      if (pure.electionPending && !pure.electionResolved) {
        const spend = pure.year === 4 || pure.year === 7 ? 400 : 0;
        const candidateId = pure.year === 10 ? 'p2' : 'p1';
        for (const pid of pure.playerOrder) {
          pure = mustApply(pure, {
            type: 'submit_election_bid',
            playerId: pid,
            candidateId,
            campaignSpend: spend,
          });
        }
        pure = mustApply(pure, { type: 'resolve_election' });
      }
      if (pure.year >= 10 && pure.municipalTenders?.status === 'active') {
        const openPkg = pure.municipalTenders.packages.find(
          (p) => p.year === pure.year && p.status === 'open' && p.eligiblePlayerIds.includes('p1'),
        );
        if (openPkg) {
          pure = mustApply(pure, {
            type: 'submit_municipal_tender',
            playerId: 'p1',
            packageKey: openPkg.key,
            quote: Math.min(openPkg.ceiling, 150),
          });
        }
      }
      pure = mustApply(pure, { type: 'settle_year' });
      if ((pure.phase as string) !== 'game_over') {
        pure = mustApply(pure, { type: 'advance_next_year' });
      }
    }
    assert.equal(pure.municipalTenders!.status, 'active');
    assert.equal(pure.municipalTenders!.remainingReserve, 0);
    const bundle = createReplayBundle(pure);
    assert.equal(bundle.formatVersion, '1.1.0');
    const replayed = replayFromBundle(deserializeReplayBundle(serializeReplayBundle(bundle)), undefined, true);
    assert.equal(serializeGameState(replayed.finalState), serializeGameState(pure));
  });

  it('Leaves pilot inactive on B <= 899 OR when scheduled Year 9 reconciliation is absent (politics disabled) without probing hidden budget', () => {
    // Case A: B = 899 -> inactive_insufficient_budget
    const cfgOn = buildWave10Config({ modules: { municipalTendersEnabled: true } });
    let sLowProbe = setupGameToYear9('w10-low-b', cfgOn, 899);
    const lowTax = mustApply(sLowProbe, { type: 'settle_year' }).lastAnnualSettlement!.totalWealthTaxCollected;
    let sLow = setupGameToYear9('w10-low-b', cfgOn, 899 - lowTax);
    sLow = mustApply(sLow, { type: 'settle_year' });
    assert.equal(sLow.municipalTenders!.status, 'inactive_insufficient_budget');
    assert.equal(sLow.municipalTenders!.reconciledBudgetBase, 899);
    assert.equal(sLow.municipalTenders!.initialReserve, 0);
    assert.equal(sLow.municipalTenders!.remainingReserve, 0);

    // Case B: politicsEnabled = false -> no scheduled Year 9 budget reconciliation -> inactive_no_reconciliation
    const cfgNoPol = buildWave10Config({
      modules: { politicsEnabled: false, municipalTendersEnabled: true },
    });
    let sNoPol = setupGameToYear9('w10-no-rec', cfgNoPol, 3500);
    sNoPol = mustApply(sNoPol, { type: 'settle_year' });
    assert.equal(sNoPol.municipalTenders!.status, 'inactive_no_reconciliation');
    assert.equal(sNoPol.municipalTenders!.initialReserve, 0);
    assert.equal(sNoPol.actualCityBudget >= 3500, true);
  });

  it('Enforces tieOrder on tied quotes (reversed arrival order), lone/zero-margin $100 bids, frozen eligibility, atomic rejections, and AC16 isolation', () => {
    const cfg = buildWave10Config({ modules: { municipalTendersEnabled: true } });
    let s = setupGameToYear9('w10-edges', cfg, 3200);
    s = mustApply(s, { type: 'settle_year' });
    s = mustApply(s, { type: 'advance_next_year' });
    for (const pid of s.playerOrder) {
      s = mustApply(s, {
        type: 'submit_election_bid',
        playerId: pid,
        candidateId: 'p1',
        campaignSpend: 0,
      });
    }
    s = mustApply(s, { type: 'resolve_election' });

    // 1) Atomic rejections: out-of-range, non-integer, wrong package eligibility, duplicate bid
    assert.equal(
      applyCommand(s, { type: 'submit_municipal_tender', playerId: 'p1', packageKey: 'A', quote: 99 }).ok,
      false,
    );
    assert.equal(
      applyCommand(s, { type: 'submit_municipal_tender', playerId: 'p1', packageKey: 'A', quote: 251 }).ok,
      false,
    );
    assert.equal(
      applyCommand(s, { type: 'submit_municipal_tender', playerId: 'p1', packageKey: 'A', quote: 150.5 }).ok,
      false,
    );
    assert.equal(
      applyCommand(s, { type: 'submit_municipal_tender', playerId: 'p1', packageKey: 'B', quote: 150 }).ok,
      false, // p1 only eligible for A, not B
    );

    // 2) Frozen Year 9 snapshot: transferring p1's Q1 tile to p2 in Year 10 does NOT revoke p1's eligibility or grant p2 eligibility on A!
    s = mustApply(s, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: 1,
      shareAmount: 10000,
      cashPrice: 100,
    });
    s = mustApply(s, {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: s.directTradeOffers.at(-1)!.id,
    });
    assert.equal(s.tiles[1]!.ownerCEO, 'p2');
    assert.equal(
      applyCommand(s, { type: 'submit_municipal_tender', playerId: 'p2', packageKey: 'A', quote: 150 }).ok,
      false,
    );

    // 3) AC16 Isolation: World A has p4 bidding $150 on A; World B has NO rival bid on A.
    // p1's PublicState, PlayerPrivateState, decisionClarity, and previewActions MUST be byte-identical!
    const worldA = mustApply(s, {
      type: 'submit_municipal_tender',
      playerId: 'p4',
      packageKey: 'A',
      quote: 150,
    });
    const worldB = s;
    const pubA = buildPublicState(worldA);
    const privA = buildPlayerPrivateState(worldA, 'p1');
    const pubB = buildPublicState(worldB);
    const privB = buildPlayerPrivateState(worldB, 'p1');
    assert.equal(serializeExactJson(pubA), serializeExactJson(pubB));
    assert.equal(serializeExactJson(privA), serializeExactJson(privB));
    assert.equal(
      serializeExactJson(buildViewerDecisionClarity(pubA, privA)),
      serializeExactJson(buildViewerDecisionClarity(pubB, privB)),
    );
    const prevA = previewActions(pubA, privA, {
      type: 'submit_municipal_tender',
      playerId: 'p1',
      packageKey: 'A',
      quote: 180,
    });
    const prevB = previewActions(pubB, privB, {
      type: 'submit_municipal_tender',
      playerId: 'p1',
      packageKey: 'A',
      quote: 180,
    });
    assert.equal(prevA.ok, true);
    assert.equal(serializeExactJson(prevA), serializeExactJson(prevB));
    if (prevA.ok) {
      // Preview reserves the $100 escrow hold & spends 1 AP, NEVER awards/confirms a tender win!
      assert.equal(prevA.projectedFreeCash, privA.freeCash - 100);
      assert.equal(prevA.projectedCashAfterOneTimeCost, privA.cash);
      assert.equal(prevA.projectedApRemaining, privA.apRemaining - 1);
    }

    // 4) Tied lowest quote with REVERSED arrival order: submit later-in-tieOrder first, earlier-in-tieOrder second!
    const idxP1 = s.tieOrder.indexOf('p1');
    const idxP4 = s.tieOrder.indexOf('p4');
    const earlier = idxP1 < idxP4 ? 'p1' : 'p4';
    const later = idxP1 < idxP4 ? 'p4' : 'p1';
    let sTie = mustApply(s, {
      type: 'submit_municipal_tender',
      playerId: later,
      packageKey: 'A',
      quote: 100, // Exact zero-margin minimum quote ($100)
    });
    // Duplicate same-year bid rejected
    assert.equal(
      applyCommand(sTie, {
        type: 'submit_municipal_tender',
        playerId: later,
        packageKey: 'A',
        quote: 120,
      }).ok,
      false,
    );
    sTie = mustApply(sTie, {
      type: 'submit_municipal_tender',
      playerId: earlier,
      packageKey: 'A',
      quote: 100,
    });
    // Lone bidder on B at $250
    sTie = mustApply(sTie, {
      type: 'submit_municipal_tender',
      playerId: 'p2',
      packageKey: 'B',
      quote: 250,
    });
    sTie = mustApply(sTie, { type: 'settle_year' });

    const pkgATie = sTie.municipalTenders!.packages.find((p) => p.year === 10 && p.key === 'A')!;
    const pkgBLone = sTie.municipalTenders!.packages.find((p) => p.year === 10 && p.key === 'B')!;
    assert.equal(pkgATie.winnerId, earlier, 'Tied quote must break strictly by annual tieOrder');
    assert.equal(pkgATie.winningQuote, 100);
    assert.equal(pkgBLone.winnerId, 'p2');
    assert.equal(pkgBLone.winningQuote, 250);
    assert.equal(pkgBLone.unusedReleased, 0);
  });

  it('Keeps tenders disabled by default, rejects municipalTendersEnabled=true on pre-1.4.0 schemas, and emits zero tender ledger noise when disabled', () => {
    assert.equal(DEFAULT_CONFIG.modules.municipalTendersEnabled, undefined);
    assert.equal(buildWave08Config().modules.municipalTendersEnabled, undefined);
    assert.equal(buildWave10Config().modules.municipalTendersEnabled, false);

    // Reject enabling tenders on schema 1.3.0
    const badRaw = JSON.parse(JSON.stringify(buildWave08Config())) as Record<string, unknown>;
    (badRaw.modules as Record<string, unknown>).municipalTendersEnabled = true;
    assert.throws(() => validateConfig(badRaw));

    // Disabled Wave 10 config produces formatVersion 1.0.0 and zero municipal_tender ledger entries
    let sOff = setupGameToYear9('w10-disabled-clean', buildWave08Config(), 3200);
    sOff = mustApply(sOff, { type: 'settle_year' });
    assert.equal(sOff.municipalTenders, undefined);
    assert.equal(buildPublicState(sOff).municipalTenders, null);
    assert.equal(
      sOff.ledger.some((e) => e.kind.startsWith('municipal_tender_')),
      false,
    );
    assert.equal(createReplayBundle(sOff).formatVersion, '1.0.0');
  });
});
