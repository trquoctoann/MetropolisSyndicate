import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildWave07Config,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';
import {
  ALL_BOT_STRATEGIES,
  buildSeatRosterForGame,
  runSimulatedGame,
} from '../sim/index.ts';

function must(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    res.ok ? '' : `Expected ${cmd.type} to succeed, got [${res.error.code}] ${res.error.message}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

describe('Wave 07E & 07F: Governance Edge Cases, Disconnection/Adaptive Takeover/Reconnect & Full 4–6P Simulations', () => {
  it('Wave 07E: rejects duplicate same-player no_confidence, excludes pledged shares from antitrust forced sale, and skips disconnected election ballots', () => {
    const config = buildWave07Config({
      modules: { rolesEnabled: true, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: true },
    });
    let s = createGame({
      seed: 'w07e-politics-edge',
      config,
      players: [
        { id: 'p1', name: 'Alice' },
        { id: 'p2', name: 'Bob' },
        { id: 'p3', name: 'Clara' },
        { id: 'p4', name: 'Devon' },
      ],
    });
    let idx = 0;
    const landPicks = [1, 2, 3, 5];
    while (s.phase === 'year0_land_draft') {
      s = must(s, {
        type: 'year0_draft_land',
        playerId: getCurrentDraftPlayer(s)!,
        tileIndex: landPicks[idx++]!,
      });
    }
    const roles: Record<string, 'shark' | 'banker' | 'builder' | 'politician'> = {
      p1: 'banker',
      p2: 'shark',
      p3: 'builder',
      p4: 'politician',
    };
    while (s.phase === 'year0_role_draft') {
      const pid = getCurrentRoleDraftPlayer(s)!;
      s = must(s, { type: 'year0_select_role', playerId: pid, role: roles[pid]! });
    }

    // Year 1: p1 builds I1 on their plot -> 100% of city revenue -> qualifies for antitrust in Year 2!
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    s = must(s, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
    });
    s = must(s, { type: 'settle_year' });
    s = must(s, { type: 'advance_next_year' });

    // Year 2: p1 pledges all but 2,000 of their post-construction shares as P2P collateral to p3!
    const p1Owned = s.tiles[p1Tile]!.shares.p1!;
    const pledgeAmt = p1Owned - 2000;
    s = must(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p3',
      counterpartyId: 'p1',
      lenderId: 'p3',
      borrowerId: 'p1',
      principal: 300,
      annualInterestRatePct: 8,
      maturityYear: 5,
      pledgedCollateral: [{ tileIndex: p1Tile, shareAmount: pledgeAmt }],
    });
    const p2pOid = buildPlayerPrivateState(s, 'p1').ownP2PLoanOffers[0]!.id;
    s = must(s, { type: 'accept_p2p_loan', playerId: 'p1', offerId: p2pOid });

    // Year 2: p2 files antitrust against p1 and p2+p4 pass it -> forced sale locks ONLY unpledged 2,000 shares!
    s = must(s, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'antitrust', defendantId: 'p1' },
    });
    s = must(s, { type: 'vote_antitrust', playerId: 'p2', defendantId: 'p1', approve: true });
    s = must(s, { type: 'vote_antitrust', playerId: 'p4', defendantId: 'p1', approve: true });
    s = must(s, { type: 'settle_year' });
    assert.equal(s.antitrustForcedLots.length, 1);
    assert.equal(
      s.antitrustForcedLots[0]!.sharesLocked,
      2000,
      'Antitrust forced sale must lock only unpledged shares (2,000), never violating pledged 8,000 collateral',
    );
    s = must(s, { type: 'advance_next_year' });

    // Year 3: Speculation Shark (p2) bids on the antitrust forced-sale lot and receives 10% Bank refund!
    const lot = s.antitrustForcedLots[0]!;
    const p2CashBefore = s.players.p2!.cash;
    s = must(s, {
      type: 'submit_liquidation_bid',
      playerId: 'p2',
      tileIndex: lot.tileIndex,
      lotId: lot.id,
      bidAmount: 100,
    });
    s = must(s, { type: 'close_liquidation_auctions' });
    assert.equal(p2CashBefore - s.players.p2!.cash, 90, 'Shark receives 10% Bank refund on antitrust forced-sale lot');
    s = must(s, { type: 'settle_year' });
    s = must(s, { type: 'advance_next_year' });

    // Year 4 election: p4 disconnects before voting; resolve_election skips p4's unsubmitted vote cleanly!
    s = must(s, { type: 'disconnect_player', playerId: 'p4' });
    s = must(s, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 });
    s = must(s, { type: 'resolve_election' });
    assert.equal(s.activeTerm?.mayorId, 'p1');
    const elecEntry = s.ledger.findLast((e) => e.kind === 'election_resolved')!;
    const tallies = elecEntry.detail.tallies as Record<string, number>;
    assert.equal(tallies.p4, 0, 'Disconnected p4 with no submitted ballot must cast 0 votes');
    s = must(s, { type: 'reconnect_player', playerId: 'p4' });

    // Duplicate no_confidence filing by the SAME player in the same year is rejected atomically!
    s = must(s, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'no_confidence' },
    });
    const dupNoConf = applyCommand(s, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'no_confidence' },
    });
    assert.equal(dupNoConf.ok, false);
    assert.equal(dupNoConf.error.code, 'DUPLICATE_NO_CONFIDENCE_ORDER');
  });

  it('Wave 07F: preserves commitments on disconnect, tracks >2 consecutive absent years into Adaptive takeover, restores manual control on reconnect, and replays identically', () => {
    const config = buildWave07Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: false },
    });
    let s = createGame({
      seed: 'w07f-disconnect-lifecycle',
      config,
      players: [
        { id: 'p1', name: 'Alice' },
        { id: 'p2', name: 'Bob' },
        { id: 'p3', name: 'Clara' },
        { id: 'p4', name: 'Devon' },
      ],
    });
    let i = 0;
    while (s.phase === 'year0_land_draft') {
      s = must(s, {
        type: 'year0_draft_land',
        playerId: getCurrentDraftPlayer(s)!,
        tileIndex: [1, 2, 3, 5][i++]!,
      });
    }

    // Year 1: p1 submits a construction order, THEN disconnects!
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    s = must(s, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
    });
    s = must(s, { type: 'disconnect_player', playerId: 'p1' });
    assert.equal(s.players.p1!.connectionStatus, 'disconnected');

    // While disconnected, manual commands from p1 are rejected atomically!
    const blockedCmd = applyCommand(s, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    assert.equal(blockedCmd.ok, false);
    assert.equal(blockedCmd.error.code, 'PLAYER_DISCONNECTED');

    // Settle Year 1 -> pre-disconnect construction order STILL executes!
    s = must(s, { type: 'settle_year' });
    assert.equal(s.tiles[p1Tile]!.building?.type, 'I', 'Orders submitted before disconnect must be preserved');
    s = must(s, { type: 'advance_next_year' });
    assert.equal(s.year, 2);
    assert.equal(s.players.p1!.consecutiveAbsentYears, 1);
    assert.equal(s.players.p1!.connectionStatus, 'disconnected');

    // Year 2 absent -> advancing to Year 3 -> consecutiveAbsentYears = 2 (still disconnected, threshold is > 2)
    s = must(s, { type: 'settle_year' });
    s = must(s, { type: 'advance_next_year' });
    assert.equal(s.year, 3);
    assert.equal(s.players.p1!.consecutiveAbsentYears, 2);
    assert.equal(s.players.p1!.connectionStatus, 'disconnected');

    // Year 3 absent -> advancing to Year 4 -> consecutiveAbsentYears = 3 (> 2) -> ADAPTIVE TAKEOVER!
    s = must(s, { type: 'settle_year' });
    s = must(s, { type: 'advance_next_year' });
    assert.equal(s.year, 4);
    assert.equal(s.players.p1!.consecutiveAbsentYears, 3);
    assert.equal(s.players.p1!.connectionStatus, 'adaptive_takeover');

    // Reconnect in Year 4 restores human control and resets consecutiveAbsentYears to 0!
    s = must(s, { type: 'reconnect_player', playerId: 'p1' });
    assert.equal(s.players.p1!.connectionStatus, 'connected');
    assert.equal(s.players.p1!.consecutiveAbsentYears, 0);
    s = must(s, { type: 'bank_borrow', playerId: 'p1', amount: 100 });

    // Full replay determinism verified across disconnect -> takeover -> reconnect!
    const rep = replayFromBundle(
      deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s))),
      undefined,
      true,
    );
    assert.equal(serializeGameState(rep.finalState), serializeGameState(s));
  });

  it('completes full 12-year 4-, 5-, and 6-player games with Wave 07 modules enabled AND disabled, plus simulated disconnect/takeover/reconnect, verifying checkpoint save/reload replay equality', () => {
    const enabledCfg = buildWave07Config();
    const disabledCfg = buildWave07Config({
      modules: {
        rolesEnabled: false,
        objectivesEnabled: false,
        eventsEnabled: false,
        politicsEnabled: true,
        insuranceEnabled: true,
      },
    });

    for (const playerCount of [4, 5, 6] as const) {
      for (const [label, cfg] of [
        ['enabled', enabledCfg],
        ['disabled', disabledCfg],
      ] as const) {
        const seats = buildSeatRosterForGame(playerCount - 4, playerCount, ALL_BOT_STRATEGIES);
        const res = runSimulatedGame({
          seed: `w07-sim-${label}-${playerCount}p`,
          config: cfg,
          seats,
          verifyInvariants: true,
          verifyReplay: true,
          ...(label === 'enabled' && playerCount === 4
            ? {
                disconnectSchedule: [
                  { year: 3, playerId: 'p4', action: 'disconnect' as const },
                  { year: 8, playerId: 'p4', action: 'reconnect' as const },
                ],
              }
            : {}),
        });

        assert.equal(res.finalState.phase, 'game_over');
        assert.equal(res.finalState.year, 12);
        assert.equal(res.telemetry.replayVerified, true);
        assert.ok(res.finalState.finalScoring !== null);
        assert.equal(res.finalState.finalScoring.rankings.length, playerCount);

        if (label === 'enabled') {
          // Verify all players received unique roles and secret objectives!
          const roles = res.finalState.playerOrder.map((pid) => res.finalState.players[pid]!.role);
          const objs = res.finalState.playerOrder.map((pid) => res.finalState.players[pid]!.secretObjective);
          assert.equal(new Set(roles).size, playerCount);
          assert.equal(new Set(objs).size, playerCount);
          assert.equal(res.finalState.eventHistory.length, 12);
        } else {
          assert.equal(res.finalState.eventHistory.length, 0);
        }

        // Checkpoint-by-checkpoint save/reload replay verification on 4P enabled (including disconnect/takeover/reconnect!)
        if (label === 'enabled' && playerCount === 4) {
          assert.ok(
            res.finalState.ledger.some((e) => e.kind === 'adaptive_takeover_activated'),
            'Expected Adaptive takeover activation after >2 consecutive absent years in scheduled 4P game',
          );
          const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(res.finalState)));
          const fullRep = replayFromBundle(bundle, undefined, true);
          let live = createGame({
            seed: bundle.seed,
            players: bundle.players,
            ...(bundle.config ? { config: bundle.config } : {}),
          });
          let checkpoints = 0;
          for (let k = 0; k < bundle.commands.length; k++) {
            live = must(live, bundle.commands[k]!);
            if (live.phase === 'phase3_year_complete' || live.phase === 'game_over') {
              checkpoints++;
              const reloaded = deserializeGameState(serializeGameState(live));
              assertStateInvariants(reloaded);
              assert.equal(serializeGameState(reloaded), serializeGameState(fullRep.snapshots[k + 1]!));
              live = reloaded;
            }
          }
          assert.equal(checkpoints, 12);
        }
      }
    }
  });

  it('W7-R4 regression: not_file_covert_against pledges enforce breach across mayor removal (no-confidence & audit) and strike ownership changes before Step 8', () => {
    const startYear4WithMayorP1 = (seed: string) => {
      const cfg = buildWave07Config({
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: true },
      });
      let s = createGame({
        seed,
        config: cfg,
        players: [
          { id: 'p1', name: 'P1' },
          { id: 'p2', name: 'P2' },
          { id: 'p3', name: 'P3' },
          { id: 'p4', name: 'P4' },
        ],
      });
      for (const tileIndex of [1, 2, 5, 6]) {
        s = must(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s)!, tileIndex });
      }
      // Build I1 on p1's and p3's plots in Year 1 so both are valid strike targets by Year 4.
      const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
      const p3Tile = s.tiles.find((t) => t.ownerCEO === 'p3')!.index;
      s = must(s, { type: 'submit_construction', playerId: 'p1', tileIndex: p1Tile, action: 'build', buildingType: 'I' });
      s = must(s, { type: 'submit_construction', playerId: 'p3', tileIndex: p3Tile, action: 'build', buildingType: 'I' });
      for (let y = 1; y <= 3; y++) {
        s = must(s, { type: 'settle_year' });
        s = must(s, { type: 'advance_next_year' });
      }
      s = must(s, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 });
      s = must(s, { type: 'resolve_election' });
      assert.equal(s.activeTerm?.mayorId, 'p1');
      // p2 signs a non-aggression pledge protecting p1 for Year 4 ($40 consideration, $75 breach penalty).
      s = must(s, {
        type: 'propose_political_pledge',
        proposerId: 'p1',
        counterpartyId: 'p2',
        promisorId: 'p2',
        beneficiaryId: 'p1',
        consideration: 40,
        breachPenaltyCash: 75,
        targetYear: 4,
        commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
      });
      const plgOfferId = buildPlayerPrivateState(s, 'p2').ownPoliticalPledgeOffers[0]!.id;
      s = must(s, { type: 'accept_political_pledge', playerId: 'p2', offerId: plgOfferId });
      return { s, p1Tile, p3Tile };
    };

    const assertBrokenOnce = (st: GameState, label: string) => {
      assert.equal(st.politicalPledges[0]!.status, 'broken', label);
      assert.equal(st.players.p2!.creditScore, 650, label);
      assert.equal(st.disclosedBreachedPledges.length, 1, label);
      const pen = st.ledger.filter(
        (e) =>
          e.playerId === 'p2' &&
          e.kind === 'political_pledge_penalty_paid' &&
          e.detail.consideration !== true,
      );
      assert.deepEqual(
        pen.map((e) => e.cashDelta),
        [-75],
        label,
      );
      assert.equal(serializeGameState(replayFromBundle(createReplayBundle(st)).finalState), serializeGameState(st));
    };

    // 1) Passing no-confidence removes mayor p1 in Step 3 -> pledge MUST still break in Step 8!
    {
      let { s } = startYear4WithMayorP1('w7-r4-nc-pass');
      s = must(s, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'no_confidence' } });
      for (const pid of ['p2', 'p3', 'p4']) {
        s = must(s, { type: 'vote_no_confidence', playerId: pid, approve: true });
      }
      s = must(s, { type: 'settle_year' });
      assert.equal(s.activeTerm, null, 'Mayor removed by no-confidence');
      assertBrokenOnce(s, 'passing no_confidence');
    }

    // 2) Successful audit catches embezzlement and removes mayor p1 in Step 3 -> pledge MUST still break in Step 8!
    {
      let { s } = startYear4WithMayorP1('w7-r4-audit-remove');
      // Use a fresh game where mayor embezzles BEFORE negotiation opens, then signs pledge, then gets audited.
      const cfg = buildWave07Config({
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: true },
      });
      s = createGame({
        seed: 'w7-r4-audit-remove-2',
        config: cfg,
        players: [
          { id: 'p1', name: 'P1' },
          { id: 'p2', name: 'P2' },
          { id: 'p3', name: 'P3' },
          { id: 'p4', name: 'P4' },
        ],
      });
      for (const tileIndex of [1, 2, 5, 6]) {
        s = must(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s)!, tileIndex });
      }
      for (let y = 1; y <= 3; y++) {
        s = must(s, { type: 'settle_year' });
        s = must(s, { type: 'advance_next_year' });
      }
      s = must(s, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 });
      s = must(s, { type: 'resolve_election' });
      s = must(s, { type: 'issue_mayor_decree', playerId: 'p1', decree: { kind: 'embezzlement', amount: 100 } });
      s = must(s, {
        type: 'propose_political_pledge',
        proposerId: 'p1',
        counterpartyId: 'p2',
        promisorId: 'p2',
        beneficiaryId: 'p1',
        consideration: 40,
        breachPenaltyCash: 75,
        targetYear: 4,
        commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
      });
      const plgId = buildPlayerPrivateState(s, 'p2').ownPoliticalPledgeOffers[0]!.id;
      s = must(s, { type: 'accept_political_pledge', playerId: 'p2', offerId: plgId });
      s = must(s, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'audit' } });
      s = must(s, { type: 'settle_year' });
      assert.equal(s.activeTerm, null, 'Mayor removed by successful audit');
      assert.equal(s.covertOrders[0]!.status, 'executed');
      assertBrokenOnce(s, 'successful audit removal');
    }

    // 3) Strike filed against p1's building, then p1 sells 100% ownership to p3 before Step 8 -> STILL breaks pledge!
    {
      let { s, p1Tile } = startYear4WithMayorP1('w7-r4-strike-sold');
      s = must(s, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: p1Tile } });
      s = must(s, {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p3',
        sellerId: 'p1',
        buyerId: 'p3',
        tileIndex: p1Tile,
        shareAmount: 10000,
        cashPrice: 300,
      });
      const trId = buildPlayerPrivateState(s, 'p3').ownDirectTradeOffers[0]!.id;
      s = must(s, { type: 'accept_direct_trade', playerId: 'p3', offerId: trId });
      assert.equal(s.tiles[p1Tile]!.ownerCEO, 'p3');
      s = must(s, { type: 'settle_year' });
      assertBrokenOnce(s, 'strike before ownership transfer');
    }

    // 4) Control: strike filed against p3's building, then p1 buys p3's building -> does NOT falsely breach p2's pledge to p1!
    {
      let { s, p3Tile } = startYear4WithMayorP1('w7-r4-strike-control');
      s = must(s, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'strike', tileIndex: p3Tile } });
      s = must(s, {
        type: 'propose_direct_trade',
        proposerId: 'p3',
        counterpartyId: 'p1',
        sellerId: 'p3',
        buyerId: 'p1',
        tileIndex: p3Tile,
        shareAmount: 10000,
        cashPrice: 300,
      });
      const trId = buildPlayerPrivateState(s, 'p1').ownDirectTradeOffers[0]!.id;
      s = must(s, { type: 'accept_direct_trade', playerId: 'p1', offerId: trId });
      assert.equal(s.tiles[p3Tile]!.ownerCEO, 'p1');
      s = must(s, { type: 'settle_year' });
      assert.equal(s.politicalPledges[0]!.status, 'fulfilled');
      assert.equal(s.players.p2!.creditScore, 700);
      assert.equal(s.disclosedBreachedPledges.length, 0);
    }
  });
});
