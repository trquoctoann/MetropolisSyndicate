import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  previewActions,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  settleYear,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

function createPoliticsConfig(rolesEnabled = true): GameConfig {
  const raw = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as Record<string, unknown>;
  const mods = raw.modules as Record<string, unknown>;
  mods.politicsEnabled = true;
  mods.rolesEnabled = rolesEnabled;
  mods.objectivesEnabled = true;
  return validateConfig(raw);
}

function step(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    `Expected ${cmd.type} to succeed, got: ${res.ok ? '' : `[${res.error.code}] ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

function mustReject(state: GameState, cmd: GameCommand, expectedCode?: string): { code: string; message: string } {
  const before = serializeGameState(state);
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected ${cmd.type} to fail`);
  assert.strictEqual(res.state, state);
  assert.equal(serializeGameState(state), before);
  if (expectedCode !== undefined) {
    assert.equal(res.error.code, expectedCode);
  }
  return res.error;
}

function play(state: GameState, ...cmds: GameCommand[]): GameState {
  return cmds.reduce(step, state);
}

function setupGame(seed = 'w4-r3-reg', count = 4): GameState {
  const config = createPoliticsConfig(true);
  const players = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}` }));
  let s = createGame({ config, players, seed });
  const tileBySeat: Record<string, number> = { p0: 1, p1: 2, p2: 3, p3: 5, p4: 6, p5: 7 };
  for (const playerId of s.draftOrder) {
    s = step(s, { type: 'year0_draft_land', playerId, tileIndex: tileBySeat[playerId]! });
  }
  return s;
}

function atYear(state: GameState, targetYear: number): GameState {
  let s = state;
  while (s.year < targetYear) {
    s = play(s, { type: 'settle_year' }, { type: 'advance_next_year' });
  }
  return s;
}

function electCouncil(amount = 400, seed = 'w4-r3-council'): GameState {
  const s = atYear(setupGame(seed), 4);
  return play(
    s,
    ...s.playerOrder.map(
      (playerId): GameCommand => ({
        type: 'submit_election_bid',
        playerId,
        candidateId: 'p0',
        campaignSpend: amount,
      }),
    ),
    { type: 'resolve_election' },
  );
}

function buildJointFactory(seed = 'w4-r3-joint'): GameState {
  let s = setupGame(seed);
  for (const [action, cost] of [
    ['build', 150],
    ['upgrade', 100],
  ] as const) {
    const details =
      action === 'build'
        ? { tileIndex: 1, action, buildingType: 'I' as const }
        : { tileIndex: 1, action };
    s = play(
      s,
      {
        type: 'approve_co_investment',
        playerId: 'p1',
        orderingPlayerId: 'p0',
        ...details,
        maxContribution: cost,
      },
      {
        type: 'submit_construction',
        playerId: 'p0',
        ...details,
        coInvestors: [{ playerId: 'p1', maxContribution: cost }],
      },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
  }
  return s;
}

function forceAntitrust(defendantId: string): GameCommand[] {
  return [
    { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'antitrust', defendantId } },
    { type: 'vote_antitrust', playerId: 'p2', defendantId, approve: true },
    { type: 'vote_antitrust', playerId: 'p3', defendantId, approve: true },
  ];
}

function roundTripReplay(state: GameState): GameState {
  const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
  return replayFromBundle(bundle, undefined, true).finalState;
}

describe('Wave 04 Revision 2 Review Regressions (W4-R5a/b, W4-R6c/d, W4-R12..R14, -0)', () => {
  it('W4-R5a & W4-R5b: opening a public no-confidence or antitrust motion closes the Phase 1 decree window immediately before any vote', () => {
    // W4-R5a: no-confidence motion immediately closes decree window (direct and settleYear batch).
    const s = electCouncil(400, 'w4-r5a');
    const motion: GameCommand = { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'no_confidence' } };
    const subsidyCmd: GameCommand = {
      type: 'issue_mayor_decree',
      playerId: 'p0',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    };
    const embCmd: GameCommand = {
      type: 'issue_mayor_decree',
      playerId: 'p0',
      decree: { kind: 'embezzlement', amount: 400 },
    };

    // Timely decree BEFORE the public motion still succeeds!
    const timely = play(s, subsidyCmd, motion);
    assert.equal(timely.mayorDecrees.length, 1);

    // Late decrees AFTER opening the no-confidence motion fail atomically both directly and in settleYear!
    const afterMotion = step(s, motion);
    assert.equal(buildPublicState(afterMotion).publicDecreeWindowClosed, true);
    mustReject(afterMotion, subsidyCmd, 'DECREE_WINDOW_CLOSED');
    mustReject(afterMotion, embCmd, 'DECREE_WINDOW_CLOSED');

    const badBatch = settleYear(s, [motion, embCmd]);
    assert.equal(badBatch.ok, false);
    if (!badBatch.ok) {
      assert.equal(badBatch.error.code, 'DECREE_WINDOW_CLOSED');
      assert.strictEqual(badBatch.state, s);
    }

    // W4-R5b: filing an antitrust motion closes the decree window before the first vote is cast.
    const y4Joint = play(
      buildJointFactory('w4-r5b'),
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      { type: 'submit_election_bid', playerId: 'p0', candidateId: 'p0', campaignSpend: 800 },
      { type: 'resolve_election' },
    );
    const afterAntiFile = step(y4Joint, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'antitrust', defendantId: 'p0' },
    });
    assert.equal(buildPublicState(afterAntiFile).openAntitrustCases[0]!.yesCount, 0);
    assert.equal(buildPublicState(afterAntiFile).publicDecreeWindowClosed, true);
    mustReject(afterAntiFile, subsidyCmd, 'DECREE_WINDOW_CLOSED');
  });

  it('W4-R6c & W4-R6d: unauthorized decree errors do not leak mayor bids, and public Step 3 covert outcomes omit internal covert order IDs', () => {
    // W4-R6c: unauthorized non-mayor decree returns identical NOT_SITTING_MAYOR whether or not mayor submitted a secret bid.
    const a = electCouncil(400, 'w4-r6c');
    const b = step(a, { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 9, primaryBid: 500 });
    const unauthCmd: GameCommand = {
      type: 'issue_mayor_decree',
      playerId: 'p3',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    };
    assert.equal(serializeExactJson(buildPublicState(a)), serializeExactJson(buildPublicState(b)));
    assert.equal(
      serializeExactJson(buildPlayerPrivateState(a, 'p3')),
      serializeExactJson(buildPlayerPrivateState(b, 'p3')),
    );
    const errA = mustReject(a, unauthCmd, 'NOT_SITTING_MAYOR');
    const errB = mustReject(b, unauthCmd, 'NOT_SITTING_MAYOR');
    assert.deepEqual(errA, errB);

    // W4-R6d: public strike_executed (and blocked strikes!) hide internal covert order IDs through Year 3 while unused security remains active.
    const base = play(
      setupGame('w4-r6d'),
      { type: 'submit_construction', playerId: 'p0', tileIndex: 1, action: 'build', buildingType: 'R' },
      { type: 'submit_construction', playerId: 'p1', tileIndex: 2, action: 'build', buildingType: 'I' },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    const strikeCmd: GameCommand = { type: 'submit_covert_action', playerId: 'p0', action: { kind: 'strike', tileIndex: 2 } };
    const secCmd: GameCommand = { type: 'submit_covert_action', playerId: 'p0', action: { kind: 'security', tileIndex: 1 } };

    const worldClean = play(base, strikeCmd, { type: 'settle_year' });
    const worldProtected = play(base, secCmd, strikeCmd, { type: 'settle_year' });
    assert.equal(worldClean.tiles[1]!.securityUntilYear, null);
    assert.equal(worldProtected.tiles[1]!.securityUntilYear, 3);
    assert.deepEqual(buildPublicState(worldClean), buildPublicState(worldProtected));
    assert.deepEqual(buildPlayerPrivateState(worldClean, 'p3'), buildPlayerPrivateState(worldProtected, 'p3'));

    // Also remains identical through Year 3 while tile 1's security is still active!
    const y3Clean = play(worldClean, { type: 'advance_next_year' });
    const y3Prot = play(worldProtected, { type: 'advance_next_year' });
    assert.deepEqual(buildPublicState(y3Clean), buildPublicState(y3Prot));

    // Blocked strike also hides striker identity and covert order IDs!
    const blkBase = play(
      base,
      { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'security', tileIndex: 2 } },
    );
    const blkA = play(blkBase, strikeCmd, { type: 'settle_year' });
    const blkB = play(blkBase, secCmd, strikeCmd, { type: 'settle_year' });
    assert.deepEqual(buildPublicState(blkA), buildPublicState(blkB));
  });

  it('W4-R12: in-process mutations on PublicState, PlayerPrivateState, and previewActions cannot mutate authoritative GameState or break replay (live and post-reload)', () => {
    // W4-R12a: editing publicDecrees[0].decree.target cannot redirect live settlement away from replay!
    const sDecree = step(electCouncil(400, 'w4-r12a'), {
      type: 'issue_mayor_decree',
      playerId: 'p0',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    });
    const pubDecree = buildPublicState(sDecree);
    assert.equal(Reflect.set(pubDecree.publicDecrees[0]!.decree as unknown as Record<string, unknown>, 'target', 'Q4'), false);
    const settledDecree = step(sDecree, { type: 'settle_year' });
    assert.equal(settledDecree.activePolicyEffects.subsidyTarget!.target, 'Q1');
    assert.deepEqual(settledDecree, roundTripReplay(settledDecree));

    // Repeat after JSON reload!
    const reloadedDecree = deserializeGameState(serializeGameState(sDecree));
    assert.equal(
      Reflect.set(buildPublicState(reloadedDecree).publicDecrees[0]!.decree as unknown as Record<string, unknown>, 'target', 'Q4'),
      false,
    );
    assert.equal(step(reloadedDecree, { type: 'settle_year' }).activePolicyEffects.subsidyTarget!.target, 'Q1');

    // W4-R12b: editing ownCovertOrders[0].action.tileIndex cannot alter strike target!
    const twoBiz = play(
      setupGame('w4-r12b'),
      { type: 'submit_construction', playerId: 'p0', tileIndex: 1, action: 'build', buildingType: 'R' },
      { type: 'submit_construction', playerId: 'p1', tileIndex: 2, action: 'build', buildingType: 'I' },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    const sStrike = step(twoBiz, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: 1 } });
    const privStrike = buildPlayerPrivateState(sStrike, 'p2');
    assert.equal(Reflect.set(privStrike.ownCovertOrders[0]!.action as unknown as Record<string, unknown>, 'tileIndex', 2), false);
    const settledStrike = step(sStrike, { type: 'settle_year' });
    assert.deepEqual(settledStrike.struckTilesThisYear, [1]);
    assert.deepEqual(settledStrike, roundTripReplay(settledStrike));

    // W4-R12c: editing published lastYearEndAntitrust / lastMarketReport / previewActions cannot mutate authoritative state!
    const pubBiz = buildPublicState(twoBiz);
    assert.equal(Reflect.set(pubBiz.lastYearEndAntitrust!.players.p0! as unknown as Record<string, unknown>, 'qualifies', false), false);
    assert.equal(Reflect.set(pubBiz.lastMarketReport!.tiles[1]! as unknown as Record<string, unknown>, 'postFeeRevenue', 0), false);
    const prevOk = previewActions(pubBiz, buildPlayerPrivateState(twoBiz, 'p2'), {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'antitrust', defendantId: 'p0' },
    });
    assert.equal(prevOk.ok, true);
    if (prevOk.ok) {
      assert.equal(Reflect.set(prevOk.portfolioImpact as unknown as Record<string, unknown>, 'netPortfolioDelta', 999999), false);
    }
    const fileRes = applyCommand(twoBiz, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'antitrust', defendantId: 'p0' },
    });
    assert.equal(fileRes.ok, true);
  });

  it('W4-R13: revenue antitrust falls back to the greatest non-vacant, non-park contributor when no profitable sale suffices (including multi-tile and tied cases)', () => {
    // Case 1: Single loss-making C3 earning 100% of city revenue ($164 revenue, -$36 profit after strike).
    const upgradeC: GameCommand = { type: 'submit_construction', playerId: 'p0', tileIndex: 1, action: 'upgrade' };
    const y4Loss = play(
      setupGame('w4-r13-single'),
      { type: 'submit_construction', playerId: 'p0', tileIndex: 1, action: 'build', buildingType: 'C' },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      upgradeC,
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      upgradeC,
      { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: 1 } },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      { type: 'submit_election_bid', playerId: 'p0', candidateId: 'p0', campaignSpend: 0 },
      { type: 'resolve_election' },
      { type: 'close_veto_window' },
    );
    assert.equal(y4Loss.lastMarketReport!.tiles[1]!.postFeeRevenue, 164);
    assert.equal(y4Loss.lastMarketReport!.tiles[1]!.profitP, -36);
    assert.equal(y4Loss.lastYearEndAntitrust!.players.p0!.qualifiesByRevenue, true);

    const endSingle = play(y4Loss, ...forceAntitrust('p0'), { type: 'settle_year' });
    assert.deepEqual(
      endSingle.antitrustForcedLots.map((l) => [l.defendantId, l.tileIndex, l.auctionYear]),
      [['p0', 1, 5]],
    );
    assert.deepEqual(endSingle, roundTripReplay(endSingle));

    // Case 2: Multiple loss-making tiles + vacant + park -> excludes vacant/park, picks largest contributor,
    // and breaks exact contribution ties by lowest tile index!
    let multi = setupGame('w4-r13-multi');
    // Give p0 two identical C3s on tiles 5 and 7 (plus vacant tile 3 and park on tile 1) -> tied loss-making after strikes!
    multi = configureScenarioTile(multi, {
      tileIndex: 1,
      shares: { p0: 10000 },
      building: { type: 'P', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    multi = configureScenarioTile(multi, { tileIndex: 3, shares: { p0: 10000 }, building: null });
    multi = configureScenarioTile(multi, {
      tileIndex: 5,
      shares: { p0: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    multi = configureScenarioTile(multi, {
      tileIndex: 7,
      shares: { p0: 10000 },
      building: { type: 'C', level: 3, cumulativeListCost: 800, profitHistory: [] },
    });
    // Strike both C3 tiles in Year 1 so both are loss-making with identical revenue!
    multi = play(
      multi,
      { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'strike', tileIndex: 5 } },
      { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: 7 } },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    const rev5 = multi.lastMarketReport!.tiles[5]!.postFeeRevenue;
    const rev7 = multi.lastMarketReport!.tiles[7]!.postFeeRevenue;
    assert.ok(rev5 > 0 && rev5 === rev7);
    assert.ok(multi.lastMarketReport!.tiles[5]!.profitP <= 0 && multi.lastMarketReport!.tiles[7]!.profitP <= 0);
    const tiedEnd = play(multi, ...forceAntitrust('p0'), { type: 'settle_year' });
    // Excludes vacant tile 3 and park tile 1; breaks tie between 5 and 7 in favor of lowest index 5!
    assert.equal(tiedEnd.antitrustForcedLots[0]!.tileIndex, 5);
  });

  it('W4-R14: antitrustMonitored evaluates final holdings after all concurrent transfers in both bid orders, auto close, and replay, and clears once thresholds cease', () => {
    const start = play(
      buildJointFactory('w4-r14'),
      ...forceAntitrust('p0'),
      ...forceAntitrust('p1'),
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      { type: 'submit_election_bid', playerId: 'p0', candidateId: 'p0', campaignSpend: 0 },
      { type: 'resolve_election' },
      { type: 'close_veto_window' },
    );
    const p0Lot = start.antitrustForcedLots.find((l) => l.defendantId === 'p0')!;
    const p1Lot = start.antitrustForcedLots.find((l) => l.defendantId === 'p1')!;
    const bidA: GameCommand = { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, lotId: p0Lot.id, bidAmount: 180 };
    const bidB: GameCommand = { type: 'submit_liquidation_bid', playerId: 'p0', tileIndex: 1, lotId: p1Lot.id, bidAmount: 100 };

    // Both bid orders produce identical final holdings { p2: 10000, p0: 5833 } and p0.antitrustMonitored === true!
    for (const pair of [
      [bidA, bidB],
      [bidB, bidA],
    ] as const) {
      const pending = play(start, ...pair);
      const closed = step(pending, { type: 'close_liquidation_auctions' });
      assert.deepEqual(closed.tiles[1]!.shares, { p2: 10000, p0: 5833 });
      assert.equal(closed.players.p0!.antitrustMonitored, true);
      assert.equal(closed.players.p1!.antitrustMonitored, false);

      const endExplicit = step(closed, { type: 'settle_year' });
      assert.equal(endExplicit.players.p0!.antitrustMonitored, true);
      assert.deepEqual(endExplicit, roundTripReplay(endExplicit));

      // Automatic close via settle_year also sets antitrustMonitored === true!
      const endAuto = step(pending, { type: 'settle_year' });
      assert.equal(endAuto.players.p0!.antitrustMonitored, true);

      // Next year: monitored flag does NOT auto-create a forced sale without a fresh filing and vote!
      const nextYearEnd = play(endExplicit, { type: 'advance_next_year' }, { type: 'settle_year' });
      assert.equal(
        nextYearEnd.antitrustForcedLots.filter((l) => l.filedYear === nextYearEnd.year).length,
        0,
      );
      assert.equal(nextYearEnd.players.p0!.antitrustMonitored, true);

      // Once rivals build enough revenue that p0 drops below 35%, antitrustMonitored clears to false!
      let diluted = step(nextYearEnd, { type: 'advance_next_year' });
      diluted = play(
        diluted,
        { type: 'submit_construction', playerId: 'p2', tileIndex: 3, action: 'build', buildingType: 'C' },
        { type: 'submit_construction', playerId: 'p3', tileIndex: 5, action: 'build', buildingType: 'C' },
        { type: 'settle_year' },
      );
      assert.equal(diluted.lastYearEndAntitrust!.players.p0!.qualifies, false);
      assert.equal(diluted.players.p0!.antitrustMonitored, false);
    }
  });

  it('normalizes zero deltas in ledger entries so co-investor-funded construction never records -0', () => {
    const s = buildJointFactory('w4-r3-negzero');
    for (const entry of s.ledger) {
      assert.equal(Object.is(entry.cashDelta, -0), false, `Found -0 cashDelta in ledger #${entry.id}`);
      assert.equal(Object.is(entry.lockedCashDelta, -0), false, `Found -0 lockedCashDelta in ledger #${entry.id}`);
      assert.equal(Object.is(entry.apDelta, -0), false, `Found -0 apDelta in ledger #${entry.id}`);
      assert.equal(Object.is(entry.sharesDelta, -0), false, `Found -0 sharesDelta in ledger #${entry.id}`);
    }
    // Pre-save state strictly deepEquals JSON-reloaded state!
    assert.deepEqual(deserializeGameState(serializeGameState(s)), s);
  });
});
