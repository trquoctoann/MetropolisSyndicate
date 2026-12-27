import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  configureScenarioPlayer,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  getBankLiquidationLots,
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

function mustReject(state: GameState, cmd: GameCommand, expectedCode: string): void {
  const res = applyCommand(state, cmd);
  assert.equal(res.ok, false, `Expected ${cmd.type} to fail with ${expectedCode}`);
  if (!res.ok) {
    assert.equal(res.error.code, expectedCode);
    assert.strictEqual(res.state, state);
  }
}

function play(state: GameState, ...cmds: GameCommand[]): GameState {
  return cmds.reduce(step, state);
}

function setupGame(seed = 'w4-r2-reg', count = 4, rolesEnabled = true): GameState {
  const config = createPoliticsConfig(rolesEnabled);
  const players = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Seat ${i}` }));
  let s = createGame({ config, players, seed });
  const tileBySeat: Record<string, number> = {
    p0: 1,
    p1: 2,
    p2: 3,
    p3: 5,
    p4: 6,
    p5: 7,
  };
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

function electCouncil(amount = 400, seed = 'w4-r2-council', count = 4): GameState {
  const s = atYear(setupGame(seed, count), 4);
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

function buildJointFactory(seed = 'w4-r2-joint'): GameState {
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

function resolveZeroYear4(state: GameState): GameState {
  return play(
    state,
    ...state.playerOrder.map(
      (playerId): GameCommand => ({
        type: 'submit_election_bid',
        playerId,
        candidateId: 'p0',
        campaignSpend: 0,
      }),
    ),
    { type: 'resolve_election' },
    { type: 'close_veto_window' },
  );
}

function roundTripReplay(state: GameState): GameState {
  const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
  return replayFromBundle(bundle, undefined, true).finalState;
}

describe('Wave 04 Revision 1 Review Regressions (W4-R1 through W4-R11)', () => {
  it('W4-R1a: concurrent antitrust forced lots on one tile reject ambiguous omitted lotId and settle explicitly addressed lots via explicit close, auto close, batch, and replay', () => {
    const start = buildJointFactory('w4-r1a');
    assert.deepEqual(start.tiles[1]!.shares, { p0: 10000, p1: 5833 });

    const s = resolveZeroYear4(
      play(
        start,
        ...forceAntitrust('p0'),
        ...forceAntitrust('p1'),
        { type: 'settle_year' },
        { type: 'advance_next_year' },
      ),
    );
    assert.equal(s.antitrustForcedLots.length, 2);
    const p0Lot = s.antitrustForcedLots.find((l) => l.defendantId === 'p0')!;
    const p1Lot = s.antitrustForcedLots.find((l) => l.defendantId === 'p1')!;
    assert.equal(p0Lot.tileIndex, 1);
    assert.equal(p1Lot.tileIndex, 1);

    // Ambiguous bid without lotId is rejected atomically with zero cash/AP/escrow change.
    mustReject(
      s,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, bidAmount: 250 },
      'AMBIGUOUS_LIQUIDATION_LOT',
    );
    // Unknown lotId and defendant bidding on own lotId are rejected atomically.
    mustReject(
      s,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, lotId: 'nonexistent', bidAmount: 250 },
      'UNKNOWN_LIQUIDATION_LOT',
    );
    mustReject(
      s,
      { type: 'submit_liquidation_bid', playerId: 'p0', tileIndex: 1, lotId: p0Lot.id, bidAmount: 250 },
      'DEFENDANT_EXCLUDED_FROM_FORCED_SALE',
    );

    // Case 1: p2 bids explicitly on p0's lot ($250), leaving p1's lot unsold -> Bank buys p1's lot at 50% floor.
    const bidOne: GameCommand = {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: 1,
      lotId: p0Lot.id,
      bidAmount: 250,
    };
    const pendingOne = step(s, bidOne);
    assert.deepEqual(roundTripReplay(pendingOne), pendingOne);

    const closedExplicit = step(pendingOne, { type: 'close_liquidation_auctions' });
    assert.equal(closedExplicit.players.p2!.lockedCash, 0);
    assert.equal(closedExplicit.players.p2!.cash, s.players.p2!.cash - 250);
    assert.equal(closedExplicit.tiles[1]!.shares.p2, 10000);
    assert.equal(closedExplicit.tiles[1]!.bankShares, 5833);
    assert.equal(closedExplicit.tiles[1]!.totalShares, 15833);
    assert.equal(
      closedExplicit.antitrustForcedLots.find((l) => l.id === p0Lot.id)!.status,
      'sold_to_player',
    );
    assert.equal(
      closedExplicit.antitrustForcedLots.find((l) => l.id === p1Lot.id)!.status,
      'bought_by_bank',
    );
    assert.deepEqual(roundTripReplay(closedExplicit), closedExplicit);

    // Automatic close via settle_year and settleYear batch match explicit close + settle_year!
    const settledFromExplicit = step(closedExplicit, { type: 'settle_year' });
    const settledAuto = step(pendingOne, { type: 'settle_year' });
    const settledBatch = settleYear(s, [bidOne]);
    assert.equal(settledBatch.ok, true);
    if (settledBatch.ok) {
      assert.deepEqual(settledAuto.tiles[1]!.shares, settledFromExplicit.tiles[1]!.shares);
      assert.deepEqual(settledBatch.state.tiles[1]!.shares, settledFromExplicit.tiles[1]!.shares);
      assert.deepEqual(roundTripReplay(settledBatch.state), settledBatch.state);
    }

    // Case 2: p2 bids concurrently on BOTH p0's lot AND p1's lot in the same year -> both awarded cleanly!
    const bothClosed = play(
      s,
      bidOne,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, lotId: p1Lot.id, bidAmount: 100 },
      { type: 'close_liquidation_auctions' },
    );
    assert.equal(bothClosed.players.p2!.lockedCash, 0);
    assert.equal(bothClosed.players.p2!.cash, s.players.p2!.cash - 350);
    assert.deepEqual(bothClosed.tiles[1]!.shares, { p2: 15833 });
    assert.equal(bothClosed.tiles[1]!.bankShares, 0);
    assert.deepEqual(roundTripReplay(bothClosed), bothClosed);
  });

  it('W4-R1b: concurrent Bank lot and antitrust lot on one tile bind floors, exclusions, and shares separately', () => {
    const year4 = resolveZeroYear4(
      play(buildJointFactory('w4-r1b'), ...forceAntitrust('p1'), { type: 'settle_year' }, { type: 'advance_next_year' }),
    );
    const year5 = play(
      year4,
      { type: 'close_liquidation_auctions' },
      ...forceAntitrust('p0'),
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    const [bankLot] = getBankLiquidationLots(year5);
    assert.ok(bankLot);
    assert.deepEqual([bankLot.lotId, bankLot.tileIndex, bankLot.bankShares, bankLot.auctionFloor], ['bank-lot-t1', 1, 5833, 87]);
    const p0Lot = year5.antitrustForcedLots.find((l) => l.auctionYear === 5)!;
    assert.equal(p0Lot.defendantId, 'p0');
    assert.equal(p0Lot.sharesLocked, 10000);

    // For p0 (excluded from p0Lot), omitting lotId unambiguously targets ONLY bankLot ($87 floor)!
    const p0WinsBank = play(
      year5,
      { type: 'submit_liquidation_bid', playerId: 'p0', tileIndex: 1, bidAmount: 90 },
      { type: 'close_liquidation_auctions' },
    );
    const settledEvent = p0WinsBank.ledger.find(
      (e) => e.kind === 'antitrust_lot_settled' && e.year === 5,
    )!;
    assert.equal(settledEvent.detail.soldTo, 'BANK');
    assert.equal(p0WinsBank.tiles[1]!.shares.p0, 5833);
    assert.equal(p0WinsBank.tiles[1]!.bankShares, 10000);
    assert.deepEqual(roundTripReplay(p0WinsBank), p0WinsBank);

    // For p2 (eligible for BOTH lots), omitting lotId is rejected as ambiguous, and bidding $90
    // explicitly on p0Lot is rejected below its $150 floor (preventing below-floor purchase!).
    mustReject(
      year5,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, bidAmount: 90 },
      'AMBIGUOUS_LIQUIDATION_LOT',
    );
    mustReject(
      year5,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, lotId: p0Lot.id, bidAmount: 90 },
      'BID_BELOW_LIQUIDATION_FLOOR',
    );
    // Explicitly buying bankLot at $90 and p0Lot at $150 concurrently conserves all 15,833 shares.
    const bothWon = play(
      year5,
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, lotId: bankLot.lotId, bidAmount: 90 },
      { type: 'submit_liquidation_bid', playerId: 'p3', tileIndex: 1, lotId: p0Lot.id, bidAmount: 150 },
      { type: 'close_liquidation_auctions' },
    );
    assert.deepEqual(bothWon.tiles[1]!.shares, { p2: 5833, p3: 10000 });
    assert.equal(bothWon.tiles[1]!.bankShares, 0);
    assert.deepEqual(roundTripReplay(bothWon), bothWon);
  });

  it('W4-R2: duplicate antitrust filings before or after votes preserve all voter decisions and latest overrides', () => {
    const s = buildJointFactory('w4-r2');
    const [preferred, other] = s.tieOrder.filter((id) => id !== 'p0') as [string, string];
    const firstFile: GameCommand = { type: 'submit_covert_action', playerId: other, action: { kind: 'antitrust', defendantId: 'p0' } };
    const dupFile: GameCommand = { type: 'submit_covert_action', playerId: preferred, action: { kind: 'antitrust', defendantId: 'p0' } };
    const v1: GameCommand = { type: 'vote_antitrust', playerId: preferred, defendantId: 'p0', approve: true };
    const v2: GameCommand = { type: 'vote_antitrust', playerId: other, defendantId: 'p0', approve: true };

    const earlyDup = play(s, firstFile, dupFile, v1, v2, { type: 'settle_year' });
    const lateDup = play(s, firstFile, v1, v2, dupFile, { type: 'settle_year' });

    assert.equal(earlyDup.antitrustForcedLots.length, 1);
    assert.equal(lateDup.antitrustForcedLots.length, 1);
    assert.deepEqual(lateDup.players, earlyDup.players);
    assert.deepEqual(lateDup.antitrustForcedLots, earlyDup.antitrustForcedLots);

    // Changing a prior yes vote to no overrides to latest decision and defeats the case.
    const reversed = play(
      s,
      firstFile,
      v1,
      v2,
      dupFile,
      { type: 'vote_antitrust', playerId: other, defendantId: 'p0', approve: false },
      { type: 'settle_year' },
    );
    assert.equal(reversed.antitrustForcedLots.length, 0);
  });

  it('W4-R3: antitrust filing eligibility uses completed post-Step-10b year-end ownership while keeping Bank revenue in denominator', () => {
    const start = configureScenarioPlayer(buildJointFactory('w4-r3'), 'p1', { cash: 0, bankDebt: 332 });
    const end = play(
      start,
      { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: 1 } },
      { type: 'settle_year' },
    );
    assert.deepEqual(end.lastAnnualSettlement!.players.p1!.liquidatedTiles, [1]);
    assert.equal(end.tiles[1]!.bankShares, 5833);
    // Historical Step 5 report is preserved untouched, while lastYearEndAntitrust reflects post-Step-10b ownership!
    assert.equal(end.lastMarketReport!.antitrust.totalCityRevenue, 97);
    assert.equal(end.lastYearEndAntitrust!.totalCityRevenue, 97);
    assert.equal(end.lastYearEndAntitrust!.players.p1!.qualifies, false);
    assert.equal(end.lastYearEndAntitrust!.players.p0!.qualifies, true);

    const nextYear = resolveZeroYear4(step(end, { type: 'advance_next_year' }));
    mustReject(
      nextYear,
      { type: 'submit_covert_action', playerId: 'p3', action: { kind: 'antitrust', defendantId: 'p1' } },
      'DEFENDANT_NOT_ANTITRUST_ELIGIBLE',
    );
    assert.equal(
      applyCommand(nextYear, {
        type: 'submit_covert_action',
        playerId: 'p3',
        action: { kind: 'antitrust', defendantId: 'p0' },
      }).ok,
      true,
    );
  });

  it('W4-R4: public spending priority produces identical limits and results regardless of decree submission order, veto release, and prior-year theft', () => {
    const s = electCouncil(400, 'w4-r4');
    assert.equal(s.actualCityBudget, 1600);
    const stimulus640: GameCommand = { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'stimulus', amount: 640 } };
    const theft240: GameCommand = { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 240 } };

    // Both orders succeed at the exact 40% ($640) + 25% of remainder ($240) boundary.
    const orderA = play(s, stimulus640, theft240, { type: 'close_veto_window' });
    const orderB = play(s, theft240, stimulus640, { type: 'close_veto_window' });
    assert.deepEqual(
      [orderA.actualCityBudget, orderA.publishedCityBudget, orderA.termOperatingBudgetDelta],
      [720, 960, -880],
    );
    assert.deepEqual(
      [orderB.actualCityBudget, orderB.publishedCityBudget, orderB.termOperatingBudgetDelta],
      [720, 960, -880],
    );
    assert.deepEqual(orderA.players, orderB.players);

    // Adjacent over-limits fail symmetrically in both orders!
    mustReject(
      step(s, stimulus640),
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 241 } },
      'EXCEEDS_EMBEZZLEMENT_CAP',
    );
    mustReject(
      step(s, { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 241 } }),
      stimulus640,
      'EXCEEDS_EMBEZZLEMENT_CAP',
    );
    mustReject(
      step(s, theft240),
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'stimulus', amount: 644 } },
      'EXCEEDS_STIMULUS_LIMIT',
    );

    // Vetoing the $640 stimulus releases the hold without automatically increasing the $240 embezzlement.
    const pendingVeto = play(s, stimulus640, theft240);
    const vetoId = pendingVeto.mayorDecrees.find((d) => d.decree.kind === 'stimulus')!.id;
    const vetoed = play(
      pendingVeto,
      { type: 'vote_veto', playerId: 'p1', decreeId: vetoId, approve: true },
      { type: 'vote_veto', playerId: 'p2', decreeId: vetoId, approve: true },
      { type: 'close_veto_window' },
    );
    assert.deepEqual(
      [vetoed.actualCityBudget, vetoed.publishedCityBudget, vetoed.termOperatingBudgetDelta],
      [1360, 1600, -240],
    );

    // Prior-year theft reduces Year 5 opening actual budget to $1,360 -> Year 5 40% stimulus max is $544 (not $640)!
    const y5 = play(vetoed, { type: 'settle_year' }, { type: 'advance_next_year' });
    mustReject(
      y5,
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'stimulus', amount: 640 } },
      'EXCEEDS_STIMULUS_LIMIT',
    );
    const y5Ok = step(y5, { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'stimulus', amount: 544 } });
    assert.equal(y5Ok.mayorDecrees[0]!.reservedBudget, 544);
  });

  it('W4-R5: Phase 1 election and decree gates prevent Phase 2 loans or actions from funding open ballots across regular, special, timeout, and batch paths', () => {
    const s = atYear(setupGame('w4-r5'), 4);
    assert.equal(s.electionPending, true);
    assert.equal(s.players.p0!.cash, 2200);

    // Direct Phase 2 actions while election is open fail atomically with ELECTION_PENDING.
    mustReject(s, { type: 'bank_borrow', playerId: 'p0', amount: 200 }, 'ELECTION_PENDING');
    mustReject(s, { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 9, primaryBid: 400 }, 'ELECTION_PENDING');
    mustReject(
      s,
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 100 } },
      'ELECTION_PENDING',
    );

    // Atomic settleYear batch attempting to borrow before submitting a $2,400 ballot fails cleanly.
    const badBatch = settleYear(s, [
      { type: 'bank_borrow', playerId: 'p0', amount: 200 },
      { type: 'submit_election_bid', playerId: 'p0', candidateId: 'p0', campaignSpend: 2400 },
      { type: 'resolve_election' },
    ]);
    assert.equal(badBatch.ok, false);
    if (!badBatch.ok) {
      assert.equal(badBatch.error.code, 'ELECTION_PENDING');
      assert.strictEqual(badBatch.state, s);
    }

    // Timeout path (no explicit ballots) resolves election cleanly on settle_year.
    const timeoutEnd = step(s, { type: 'settle_year' });
    assert.ok(timeoutEnd.activeTerm !== null);

    // After election resolves, once the mayor begins Phase 2 actions or public Phase 2 windows open,
    // issuing Phase 1 decrees is blocked with DECREE_WINDOW_CLOSED.
    const elected = electCouncil(200, 'w4-r5-decree');
    const mayorBorrowed = step(elected, { type: 'bank_borrow', playerId: 'p0', amount: 100 });
    mustReject(
      mayorBorrowed,
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 100 } },
      'DECREE_WINDOW_CLOSED',
    );

    // Special election in Year 5 after Year 4 audit removal enforces the exact same ELECTION_PENDING gate.
    const audited = play(
      elected,
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 100 } },
      { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'audit' } },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    assert.equal(audited.electionPending, true);
    mustReject(audited, { type: 'bank_borrow', playerId: 'p1', amount: 100 }, 'ELECTION_PENDING');
    const specialDone = play(
      audited,
      { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 100 },
      { type: 'resolve_election' },
      { type: 'bank_borrow', playerId: 'p1', amount: 100 },
    );
    assert.equal(specialDone.activeTerm!.isSpecialTerm, true);
    assert.equal(specialDone.players.p1!.bankDebt, 100);
  });

  it('W4-R6 & W4-R7: visible order/hold/decree IDs and public election ledger never leak hidden actions or voter-to-candidate links', () => {
    // W4-R6a: hidden rival sealed bid does not alter viewer's own order ID, seq, or hold ID.
    const s1 = setupGame('w4-r6a');
    const ownBid: GameCommand = { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 9, primaryBid: 410 };
    const worldA = step(s1, ownBid);
    const worldB = play(
      s1,
      { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 10, primaryBid: 400 },
      { type: 'submit_construction', playerId: 'p1', tileIndex: 2, action: 'build', buildingType: 'R' },
      ownBid,
    );
    assert.equal(serializeExactJson(buildPublicState(worldA)), serializeExactJson(buildPublicState(worldB)));
    assert.equal(
      serializeExactJson(buildPlayerPrivateState(worldA, 'p0')),
      serializeExactJson(buildPlayerPrivateState(worldB, 'p0')),
    );

    // W4-R6b: secret embezzlement before a public subsidy never shifts public decree IDs or publicLedger!
    const council = electCouncil(400, 'w4-r6b');
    const subCmd: GameCommand = {
      type: 'issue_mayor_decree',
      playerId: 'p0',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    };
    const clean = step(council, subCmd);
    const withTheft = play(
      council,
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 100 } },
      subCmd,
    );
    assert.equal(serializeExactJson(buildPublicState(clean)), serializeExactJson(buildPublicState(withTheft)));
    assert.equal(
      serializeExactJson(buildPlayerPrivateState(clean, 'p2')),
      serializeExactJson(buildPlayerPrivateState(withTheft, 'p2')),
    );
    // Voting on the displayed decree ID works identically in both worlds and replays cleanly.
    const displayedId = buildPublicState(withTheft).publicDecrees[0]!.id;
    const voted = step(withTheft, { type: 'vote_veto', playerId: 'p2', decreeId: displayedId, approve: true });
    assert.deepEqual(roundTripReplay(voted), voted);

    // W4-R7: paid and zero-spend ballots stay secret after resolve_election, year transition, and reload!
    const y4 = atYear(setupGame('w4-r7'), 4);
    const pendingBallots = play(
      y4,
      { type: 'submit_election_bid', playerId: 'p2', candidateId: 'p1', campaignSpend: 400 },
      { type: 'submit_election_bid', playerId: 'p0', candidateId: 'p3', campaignSpend: 100 },
      { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 0 },
    );
    assert.equal(serializeExactJson(buildPublicState(pendingBallots)), serializeExactJson(buildPublicState(y4)));

    const resolved = step(pendingBallots, { type: 'resolve_election' });
    const checkNoVoterLink = (st: GameState): void => {
      const pubLedger = buildPublicState(st).publicLedger;
      assert.equal(
        pubLedger.some((e) => e.kind === 'campaign_funds_paid' || e.kind === 'election_ballot_submitted'),
        false,
      );
      const elecEvent = pubLedger.find((e) => e.kind === 'election_resolved')!;
      assert.equal(elecEvent.detail.totalCampaignReceipts, 500);
    };
    checkNoVoterLink(resolved);
    const nextY = play(resolved, { type: 'settle_year' }, { type: 'advance_next_year' });
    checkNoVoterLink(nextY);
    checkNoVoterLink(deserializeGameState(serializeGameState(nextY)));
    checkNoVoterLink(roundTripReplay(nextY));
  });

  it('W4-R8: Media Mogul one-time inspection freezes at inspection time, persists across reload, and reopens next term', () => {
    let s = configureScenarioPlayer(electCouncil(400, 'w4-r8'), 'p1', { role: 'media_mogul' });
    const inspectCmd: GameCommand = { type: 'inspect_embezzlement_log', playerId: 'p1' };

    // Inspect in Year 4 when log is empty -> frozen snapshot is [].
    s = step(s, inspectCmd);
    assert.deepEqual(buildPlayerPrivateState(s, 'p1').authorizedEmbezzlementLog, []);

    // Year 5: mayor embezzles $100 -> sitting mayor sees it, Media Mogul's frozen snapshot stays []!
    const y5 = play(
      s,
      { type: 'settle_year' },
      { type: 'advance_next_year' },
      { type: 'issue_mayor_decree', playerId: 'p0', decree: { kind: 'embezzlement', amount: 100 } },
    );
    mustReject(y5, inspectCmd, 'INSPECTION_ALREADY_USED');
    assert.equal(buildPlayerPrivateState(y5, 'p0').authorizedEmbezzlementLog!.length, 1);
    assert.deepEqual(buildPlayerPrivateState(y5, 'p1').authorizedEmbezzlementLog, []);
    // Reload preserves the frozen snapshot.
    const reloaded = deserializeGameState(serializeGameState(y5));
    assert.deepEqual(buildPlayerPrivateState(reloaded, 'p1').authorizedEmbezzlementLog, []);

    // Year 7 opens a fresh term -> Media Mogul receives a new one-time inspection entitlement!
    let y7 = atYear(y5, 7);
    y7 = play(
      y7,
      ...y7.playerOrder.map(
        (playerId): GameCommand => ({
          type: 'submit_election_bid',
          playerId,
          candidateId: 'p2',
          campaignSpend: 200,
        }),
      ),
      { type: 'resolve_election' },
      { type: 'issue_mayor_decree', playerId: 'p2', decree: { kind: 'embezzlement', amount: 150 } },
    );
    assert.equal(buildPlayerPrivateState(y7, 'p1').authorizedEmbezzlementLog, null);
    const inspectedTerm2 = step(y7, inspectCmd);
    assert.equal(buildPlayerPrivateState(inspectedTerm2, 'p1').authorizedEmbezzlementLog!.length, 1);
    assert.equal(buildPlayerPrivateState(inspectedTerm2, 'p1').authorizedEmbezzlementLog![0]!.amount, 150);
  });

  it('W4-R9: displaced actingCEO immediately recovers security AP and escrow during Phase 2 on both antitrust and Bank liquidation transfers', () => {
    // Path 1: Antitrust forced-sale CEO change
    const s = resolveZeroYear4(
      play(
        buildJointFactory('w4-r9-anti'),
        ...forceAntitrust('p0'),
        { type: 'settle_year' },
        { type: 'advance_next_year' },
      ),
    );
    const pending = play(
      s,
      { type: 'submit_covert_action', playerId: 'p0', action: { kind: 'security', tileIndex: 1 } },
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, bidAmount: 220 },
    );
    assert.deepEqual([pending.players.p0!.apRemaining, pending.players.p0!.lockedCash], [2, 150]);

    const closed = step(pending, { type: 'close_liquidation_auctions' });
    assert.equal(closed.tiles[1]!.actingCEO, 'p2');
    assert.equal(closed.phase, 'phase2_negotiation');
    assert.deepEqual([closed.players.p0!.apRemaining, closed.players.p0!.lockedCash], [3, 0]);

    // Displaced p0 spends all 3 AP in the remaining Phase 2 negotiation window!
    const finished = play(
      closed,
      { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 9, primaryBid: 400 },
      { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 10, primaryBid: 400 },
      { type: 'submit_sealed_bid', playerId: 'p0', primaryTile: 11, primaryBid: 400 },
      { type: 'settle_year' },
    );
    assert.equal(finished.players.p0!.apRemaining, 0);
    assert.equal(finished.tiles[1]!.securityUntilYear, null);
    assert.deepEqual(roundTripReplay(finished), finished);

    // Path 2: Bank liquidation lot CEO change (p0 starts as 10k owner vs 10k+ Bank lot acquired by p2)
    const y4 = resolveZeroYear4(
      play(
        buildJointFactory('w4-r9-bank'),
        ...forceAntitrust('p0'),
        { type: 'settle_year' },
        { type: 'advance_next_year' },
      ),
    );
    // Unsold p0 forced lot -> Bank holds 10,000, p1 holds 5,833 (p1 is actingCEO).
    const y5 = play(
      y4,
      { type: 'close_liquidation_auctions' },
      { type: 'settle_year' },
      { type: 'advance_next_year' },
    );
    assert.equal(y5.tiles[1]!.actingCEO, 'p1');
    const bankClosed = play(
      y5,
      { type: 'submit_covert_action', playerId: 'p1', action: { kind: 'security', tileIndex: 1 } },
      { type: 'submit_liquidation_bid', playerId: 'p2', tileIndex: 1, bidAmount: 200 },
      { type: 'close_liquidation_auctions' },
    );
    assert.equal(bankClosed.tiles[1]!.actingCEO, 'p2');
    assert.deepEqual([bankClosed.players.p1!.apRemaining, bankClosed.players.p1!.lockedCash], [3, 0]);
  });

  it('W4-R10 & W4-R11: public motions are visible and previewable without leaking filers/fees, and co-investment previews use approved ceilings without reading partner wallets', () => {
    // W4-R10a: No-confidence motion visibility & previews (filer, other voter, excluded mayor)
    const council = step(electCouncil(400, 'w4-r10a'), { type: 'close_veto_window' });
    const withNc = step(council, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'no_confidence' } });
    const pubNc = buildPublicState(withNc);
    assert.ok(pubNc.openNoConfidenceMotion !== null);
    assert.equal(pubNc.openNoConfidenceMotion.targetMayorId, 'p0');
    assert.equal(serializeExactJson(pubNc).includes('p2'), true); // playerOrder contains p2
    assert.equal('filerId' in pubNc.openNoConfidenceMotion, false);

    // Non-filer voter p3 sees the change and can preview voting; excluded mayor p0 is rejected in preview!
    assert.equal(
      previewActions(buildPublicState(council), buildPlayerPrivateState(council, 'p3'), {
        type: 'vote_no_confidence',
        playerId: 'p3',
        approve: true,
      }).ok,
      false,
    );
    assert.equal(
      previewActions(pubNc, buildPlayerPrivateState(withNc, 'p3'), {
        type: 'vote_no_confidence',
        playerId: 'p3',
        approve: true,
      }).ok,
      true,
    );
    assert.equal(
      previewActions(pubNc, buildPlayerPrivateState(withNc, 'p2'), {
        type: 'vote_no_confidence',
        playerId: 'p2',
        approve: true,
      }).ok,
      true,
    );
    const mayorPrev = previewActions(pubNc, buildPlayerPrivateState(withNc, 'p0'), {
      type: 'vote_no_confidence',
      playerId: 'p0',
      approve: true,
    });
    assert.equal(mayorPrev.ok, false);
    if (!mayorPrev.ok) assert.equal(mayorPrev.error.code, 'MAYOR_CANNOT_VOTE');

    // W4-R10b: Antitrust case visibility & previews (filer, other voter, excluded defendant; duplicate stays hidden)
    const joint = buildJointFactory('w4-r10b');
    const withAnti1 = step(joint, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'antitrust', defendantId: 'p0' },
    });
    const withAnti2 = step(withAnti1, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'antitrust', defendantId: 'p0' },
    });
    // Duplicate filing hides filer identity & count from third-party viewer p3!
    assert.equal(
      serializeExactJson(buildPublicState(withAnti1)),
      serializeExactJson(buildPublicState(withAnti2)),
    );
    assert.equal(
      previewActions(buildPublicState(withAnti1), buildPlayerPrivateState(withAnti1, 'p3'), {
        type: 'vote_antitrust',
        playerId: 'p3',
        defendantId: 'p0',
        approve: true,
      }).ok,
      true,
    );
    const defPrev = previewActions(
      buildPublicState(withAnti1),
      buildPlayerPrivateState(withAnti1, 'p0'),
      { type: 'vote_antitrust', playerId: 'p0', defendantId: 'p0', approve: true },
    );
    assert.equal(defPrev.ok, false);
    if (!defPrev.ok) assert.equal(defPrev.error.code, 'DEFENDANT_CANNOT_VOTE');

    // W4-R11: Conditional co-investment preview uses approved maxContribution without inspecting partner wallet!
    const base = setupGame('w4-r11');
    const approval: GameCommand = {
      type: 'approve_co_investment',
      playerId: 'p1',
      orderingPlayerId: 'p0',
      tileIndex: 1,
      action: 'build',
      buildingType: 'I',
      maxContribution: 100,
    };
    const sLow = step(configureScenarioPlayer(base, 'p1', { cash: 500 }), approval);
    const sHigh = step(configureScenarioPlayer(base, 'p1', { cash: 50000 }), approval);
    const action: GameCommand = {
      type: 'submit_construction',
      playerId: 'p0',
      tileIndex: 1,
      action: 'build',
      buildingType: 'I',
      coInvestors: [{ playerId: 'p1', maxContribution: 100 }],
    };
    const prevLow = previewActions(buildPublicState(sLow), buildPlayerPrivateState(sLow, 'p0'), action);
    const prevHigh = previewActions(buildPublicState(sHigh), buildPlayerPrivateState(sHigh, 'p0'), action);
    assert.equal(prevLow.ok, true);
    assert.equal(serializeExactJson(prevLow), serializeExactJson(prevHigh));
    if (prevLow.ok) {
      assert.equal(prevLow.oneTimeCost, 50);
    }
  });

  it('normalizes Step 4-7 ledger phase labels across settle_year, settleYear, and explicit staged commands', () => {
    const raw = readFileSync(resolve('examples/wave04-fullgame-sample.json'), 'utf8');
    const sample = deserializeReplayBundle(raw);
    const direct = replayFromBundle(sample);

    const stagedTypes = [
      'resolve_auction',
      'resolve_construction',
      'resolve_covert',
      'resolve_market',
      'resolve_year_end',
    ] as const;
    const expanded = sample.commands.flatMap((cmd) =>
      cmd.type === 'settle_year' ? stagedTypes.map((type): GameCommand => ({ type })) : [cmd],
    );
    const staged = replayFromBundle({ ...sample, commands: expanded });

    // Every single ledger entry (including every phase label!) matches bit-for-bit across command streams!
    assert.deepEqual(staged.finalState.ledger, direct.finalState.ledger);
  });
});
