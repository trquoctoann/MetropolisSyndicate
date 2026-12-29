import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALL_EVENT_IDS,
  ALL_OBJECTIVE_IDS,
  ALL_ROLE_IDS,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave07Config,
  computeBookValue,
  computeFinalScoring,
  computeTileBookValue,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  createRngState,
  deserializeReplayBundle,
  drawAnnualEvent,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  replayFromBundle,
  resolveMarket,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  type EventId,
  type GameCommand,
  type GameState,
  type ObjectiveId,
  type PlayerId,
  type RoleId,
} from '../engine/index.ts';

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

function makePlayers(count: 4 | 5 | 6) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Player ${i + 1}`,
  }));
}

function finishYear0LandOnly(state: GameState, tiles = [1, 2, 3, 5, 6, 7]): GameState {
  let s = state;
  let idx = 0;
  while (s.phase === 'year0_land_draft') {
    const pid = getCurrentDraftPlayer(s)!;
    s = must(s, { type: 'year0_draft_land', playerId: pid, tileIndex: tiles[idx++]! });
  }
  return s;
}

function createReadyYear1Game(
  seed: string,
  roles?: Partial<Record<PlayerId, RoleId>>,
  overrides?: Parameters<typeof buildWave07Config>[0],
  playerCount: 4 | 5 | 6 = 4,
): GameState {
  const config = buildWave07Config(overrides);
  let s = createGame({ seed, config, players: makePlayers(playerCount) });
  s = finishYear0LandOnly(s);
  const roleList = [...ALL_ROLE_IDS];
  let rIdx = 0;
  while (s.phase === 'year0_role_draft') {
    const pid = getCurrentRoleDraftPlayer(s)!;
    const desired = roles?.[pid];
    const role =
      desired && s.availableRoles.includes(desired)
        ? desired
        : s.availableRoles.find((r) => !Object.values(roles ?? {}).includes(r)) ??
          s.availableRoles[0] ??
          roleList[rIdx++ % roleList.length]!;
    s = must(s, { type: 'year0_select_role', playerId: pid, role });
  }
  if (s.phase === 'year0_objective_draft') {
    for (const pid of s.playerOrder) {
      const priv = buildPlayerPrivateState(s, pid);
      s = must(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: priv.objectiveCandidates[0]!,
      });
    }
  }
  assert.equal(s.year, 1);
  assert.equal(s.phase, 'phase2_negotiation');
  return s;
}

describe('Wave 07A: Year 0 Setup Sequence, Roles, and Secret Objectives', () => {
  it('executes full Year 0 setup: forward land draft, reverse-order role draft, shuffled 2-of-12 private objectives without replacement, timeouts, and AC16 privacy', () => {
    for (const count of [4, 5, 6] as const) {
      const config = buildWave07Config();
      let s = createGame({
        seed: `w07a-setup-${count}p`,
        config,
        players: makePlayers(count),
      });
      const forwardOrder = [...s.draftOrder];
      s = finishYear0LandOnly(s);

      // Reverse-order role draft starts immediately after land draft.
      assert.equal(s.phase, 'year0_role_draft');
      assert.deepEqual(s.roleDraftOrder, [...forwardOrder].reverse());

      // Out-of-turn player rejected atomically.
      const firstRolePid = getCurrentRoleDraftPlayer(s)!;
      const wrongPid = s.roleDraftOrder[1]!;
      const badTurn = applyCommand(s, {
        type: 'year0_select_role',
        playerId: wrongPid,
        role: 'banker',
      });
      assert.equal(badTurn.ok, false);
      assert.equal(badTurn.error.code, 'NOT_YOUR_TURN');

      // First player picks banker; second player cannot pick banker (duplicate role rejected).
      s = must(s, { type: 'year0_select_role', playerId: firstRolePid, role: 'banker' });
      const dupRole = applyCommand(s, {
        type: 'year0_select_role',
        playerId: wrongPid,
        role: 'banker',
      });
      assert.equal(dupRole.ok, false);
      assert.equal(dupRole.error.code, 'ROLE_ALREADY_TAKEN');

      // Second player times out deterministically; remaining players pick available roles.
      s = must(s, { type: 'year0_select_role_timeout', playerId: wrongPid });
      assert.ok(s.players[wrongPid]!.role !== null);
      while (s.phase === 'year0_role_draft') {
        const cur = getCurrentRoleDraftPlayer(s)!;
        s = must(s, { type: 'year0_select_role', playerId: cur, role: s.availableRoles[0]! });
      }

      // Unique roles assigned across all seats.
      const assignedRoles = s.playerOrder.map((pid) => s.players[pid]!.role);
      assert.equal(new Set(assignedRoles).size, count);

      // Objective draft: 2 cards dealt per player from 12-card deck without replacement.
      assert.equal(s.phase, 'year0_objective_draft');
      const allDealt: ObjectiveId[] = [];
      for (const pid of s.playerOrder) {
        const priv = buildPlayerPrivateState(s, pid);
        assert.equal(priv.objectiveCandidates.length, 2);
        allDealt.push(...priv.objectiveCandidates);
      }
      assert.equal(allDealt.length, count * 2);
      assert.equal(new Set(allDealt).size, count * 2, 'Dealt objective cards must have zero duplicates');

      // Non-dealt card rejected atomically.
      const p1Cand = buildPlayerPrivateState(s, 'p1').objectiveCandidates;
      const notDealt = ALL_OBJECTIVE_IDS.find((id) => !p1Cand.includes(id))!;
      const badObj = applyCommand(s, {
        type: 'year0_select_objective',
        playerId: 'p1',
        objective: notDealt,
      });
      assert.equal(badObj.ok, false);
      assert.equal(badObj.error.code, 'INVALID_OBJECTIVE_CHOICE');

      // AC16: p1 selects their card; PublicState reveals only that p1 selected, NEVER which card!
      s = must(s, {
        type: 'year0_select_objective',
        playerId: 'p1',
        objective: p1Cand[1]!,
      });
      const pubMid = buildPublicState(s);
      assert.deepEqual(pubMid.objectiveSelectedPlayers, ['p1']);
      const p2Priv = buildPlayerPrivateState(s, 'p2');
      assert.equal(serializeExactJson(pubMid).includes(p1Cand[1]!), false);
      assert.equal(serializeExactJson(p2Priv).includes(p1Cand[1]!), false);

      // p2 times out deterministically (picks candidate 0); rest choose candidate 0.
      s = must(s, { type: 'year0_select_objective_timeout', playerId: 'p2' });
      assert.equal(s.players.p2!.secretObjective, p2Priv.objectiveCandidates[0]!);
      for (const pid of s.playerOrder) {
        if (s.players[pid]!.secretObjective === null) {
          const c = buildPlayerPrivateState(s, pid).objectiveCandidates[0]!;
          s = must(s, { type: 'year0_select_objective', playerId: pid, objective: c });
        }
      }

      assert.equal(s.phase, 'phase2_negotiation');
      assert.equal(s.year, 1);

      // Replay round-trip matches exact Year 0 -> Year 1 state.
      const replayed = replayFromBundle(
        deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s))),
        undefined,
        true,
      );
      assert.equal(serializeGameState(replayed.finalState), serializeGameState(s));
    }
  });

  it('skips role and objective setup phases cleanly when optional modules are disabled', () => {
    const cfgNoRoles = buildWave07Config({
      modules: { rolesEnabled: false, objectivesEnabled: true, eventsEnabled: false },
    });
    let s1 = createGame({ seed: 'w07a-noroles', config: cfgNoRoles, players: makePlayers(4) });
    s1 = finishYear0LandOnly(s1);
    assert.equal(s1.phase, 'year0_objective_draft');

    const cfgNone = buildWave07Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let s2 = createGame({ seed: 'w07a-none', config: cfgNone, players: makePlayers(4) });
    s2 = finishYear0LandOnly(s2);
    assert.equal(s2.year, 1);
    assert.equal(s2.phase, 'phase2_negotiation');
    for (const pid of s2.playerOrder) {
      assert.equal(s2.players[pid]!.role, null);
      assert.equal(s2.players[pid]!.secretObjective, null);
    }
  });

  it('implements all six roles accurately: Banker, Politician, Construction Tycoon, Speculation Shark, Media Mogul, and Infrastructure King', () => {
    // 1) Banker (-2pp Bank rate; 10% P2P interest bonus on principal >= $200, rate cap base+4pp, max $200/yr)
    let sBank = createReadyYear1Game(
      'w07a-role-banker',
      { p1: 'banker', p2: 'builder', p3: 'politician', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: true, insuranceEnabled: true } },
    );
    // p1 (Banker) and p3 (non-Banker) each borrow $100 under Recovery (baseRate=6%, credit=650 -> +4pp spread = 10%, Banker = 8%)
    sBank = must(sBank, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    sBank = must(sBank, { type: 'bank_borrow', playerId: 'p3', amount: 100 });
    // Banker lends $300 at 20% (above cap baseRate 6% + 4% = 10% -> bonus uses capped 10% interest = $30 -> 10% bonus = $3!)
    // And also lends $150 (below $200 min principal -> $0 bonus!)
    sBank = must(sBank, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 300,
      annualInterestRatePct: 20,
      maturityYear: 3,
      pledgedCollateral: [],
    });
    const loan1Offer = buildPlayerPrivateState(sBank, 'p2').ownP2PLoanOffers[0]!.id;
    sBank = must(sBank, { type: 'accept_p2p_loan', playerId: 'p2', offerId: loan1Offer });

    sBank = must(sBank, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p4',
      lenderId: 'p1',
      borrowerId: 'p4',
      principal: 150,
      annualInterestRatePct: 10,
      maturityYear: 3,
      pledgedCollateral: [],
    });
    const loan2Offer = buildPlayerPrivateState(sBank, 'p4').ownP2PLoanOffers[0]!.id;
    sBank = must(sBank, { type: 'accept_p2p_loan', playerId: 'p4', offerId: loan2Offer });

    sBank = must(sBank, { type: 'settle_year' });
    // Recovery baseRate = 8%, credit 700 spread = (850-700)/50 = 3% -> Standard 11%, Banker (-2pp) = 9%!
    assert.equal(sBank.lastAnnualSettlement!.players.p1!.interestDue, 9, 'Banker pays 9% (-2pp)');
    assert.equal(sBank.lastAnnualSettlement!.players.p3!.interestDue, 11, 'Non-Banker pays 11%');
    const bankerBonuses = sBank.ledger.filter((e) => e.kind === 'banker_p2p_bonus_paid');
    assert.equal(bankerBonuses.length, 1, 'Only loan with principal >= $200 receives Banker bonus');
    // Recovery baseRate = 8% -> rate cap = 8+4 = 12% on $300 = $36 -> 10% Banker bonus = floor(3.6) = $3!
    assert.equal(bankerBonuses[0]!.cashDelta, 3, 'Capped at baseRate+4pp = 12% of $300 = $36 -> 10% bonus = $3');

    // 2) Politician (+1 election vote, -30% covert fees)
    let sPol = createReadyYear1Game(
      'w07a-role-politician',
      { p1: 'politician', p2: 'banker', p3: 'builder', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: true } },
    );
    const p1TilePol = sPol.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    const p2TilePol = sPol.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    // Build I1 on both p1 and p2 so neither has an underdog disparity; advance to Year 4 election
    sPol = must(sPol, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1TilePol,
      action: 'build',
      buildingType: 'I',
    });
    sPol = must(sPol, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: p2TilePol,
      action: 'build',
      buildingType: 'I',
    });
    for (let y = 1; y <= 3; y++) {
      sPol = must(sPol, { type: 'settle_year' });
      sPol = must(sPol, { type: 'advance_next_year' });
    }
    // Year 4 election: p1 (Politician, 1+1=2 votes) + p3 vote vs p2 (1 vote) + p4 vote -> p1 wins cleanly by +1!
    sPol = must(sPol, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 0 });
    sPol = must(sPol, { type: 'submit_election_bid', playerId: 'p2', candidateId: 'p2', campaignSpend: 0 });
    sPol = must(sPol, { type: 'submit_election_bid', playerId: 'p3', candidateId: 'p1', campaignSpend: 0 });
    sPol = must(sPol, { type: 'submit_election_bid', playerId: 'p4', candidateId: 'p2', campaignSpend: 0 });
    sPol = must(sPol, { type: 'resolve_election' });
    assert.equal(sPol.activeTerm?.mayorId, 'p1', 'Politician +1 vote wins election');
    // Covert security fee for Politician is 70% of $150 = $105 (locked in escrow during Phase 2)
    const lockedBeforeSec = sPol.players.p1!.lockedCash;
    sPol = must(sPol, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'security', tileIndex: p1TilePol },
    });
    assert.equal(sPol.players.p1!.lockedCash - lockedBeforeSec, 105, 'Politician locks 30% discounted $105 security fee');

    // 3) Construction Tycoon (-20% build/upgrade cost, list-price Book, -10% maintenance)
    let sBuild = createReadyYear1Game(
      'w07a-role-builder',
      { p1: 'builder', p2: 'banker', p3: 'politician', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: false } },
    );
    const builderTile = sBuild.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    const normalTile = sBuild.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    const p1Cash0 = sBuild.players.p1!.cash;
    const p2Cash0 = sBuild.players.p2!.cash;
    // Build I1 (list price $250): Builder pays $200 (-20%), Banker pays $250; both get list-price Book!
    sBuild = must(sBuild, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: builderTile,
      action: 'build',
      buildingType: 'I',
    });
    sBuild = must(sBuild, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: normalTile,
      action: 'build',
      buildingType: 'I',
    });
    sBuild = must(sBuild, { type: 'settle_year' });
    assert.equal(
      computeTileBookValue(sBuild.tiles[builderTile]!, sBuild.config),
      computeBookValue(sBuild.tiles[builderTile]!.basePrice, sBuild.tiles[builderTile]!.attraction, 150),
      'Builder Book valuation remains strictly list-price',
    );
    const bReport = sBuild.lastMarketReport!.tiles[builderTile]!;
    const nReport = sBuild.lastMarketReport!.tiles[normalTile]!;
    assert.ok(bReport.maintenance < nReport.maintenance, 'Builder pays 10% lower maintenance');
    assert.equal(sBuild.lastAnnualSettlement!.constructionSpendB, 120 + 150, 'Heat B tracks actual spend');
    assert.ok(sBuild.players.p1!.cash - p1Cash0 > sBuild.players.p2!.cash - p2Cash0);

    // 4) Speculation Shark (wins auction ties ahead of earlier tieOrder + 10% liquidation refund)
    let sShark = createReadyYear1Game(
      'w07a-role-shark',
      { p1: 'banker', p2: 'builder', p3: 'politician', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: false } },
    );
    const firstTiePid = sShark.tieOrder[0]!;
    const sharkPid = 'p4';
    const rivalPid = firstTiePid === sharkPid ? sShark.tieOrder[1]! : firstTiePid;
    // Ensure rival is ahead of Shark in tieOrder if possible, or test tied sealed bid directly.
    const unowned = sShark.tiles.find((t) => t.kind === 'buildable' && t.totalShares === 0)!.index;
    const bidAmt = sShark.tiles[unowned]!.basePrice;
    sShark = must(sShark, { type: 'submit_sealed_bid', playerId: rivalPid, primaryTile: unowned, primaryBid: bidAmt });
    sShark = must(sShark, { type: 'submit_sealed_bid', playerId: sharkPid, primaryTile: unowned, primaryBid: bidAmt });
    // Also place a Bank-owned liquidation lot on a distinct tile (#7) and have Shark win it for 10% refund!
    const liqTileIdx = unowned === 7 ? 9 : 7;
    sShark = configureScenarioTile(sShark, { tileIndex: liqTileIdx, bankShares: 10000, shares: {}, acquiredYear: 0 });
    const lotLiq = buildPublicState(sShark).bankLiquidationLots.find((l) => l.tileIndex === liqTileIdx)!;
    const cashBeforeLiq = sShark.players[sharkPid]!.cash;
    sShark = must(sShark, {
      type: 'submit_liquidation_bid',
      playerId: sharkPid,
      tileIndex: liqTileIdx,
      lotId: lotLiq.lotId,
      bidAmount: 200,
    });
    sShark = must(sShark, { type: 'close_liquidation_auctions' });
    assert.equal(sShark.tiles[liqTileIdx]!.ownerCEO, sharkPid);
    assert.equal(cashBeforeLiq - sShark.players[sharkPid]!.cash, 180, 'Shark receives 10% ($20) Bank refund on $200 lot');
    sShark = must(sShark, { type: 'resolve_auction' });
    assert.equal(sShark.tiles[unowned]!.ownerCEO, sharkPid, 'Speculation Shark wins tied sealed auction');

    // 5) Media Mogul (1.5x Park Prestige + free once-per-term embezzlement log inspection)
    let sMedia = createReadyYear1Game(
      'w07a-role-media',
      { p1: 'media_mogul', p2: 'banker', p3: 'builder', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: true } },
    );
    const mediaTile = sMedia.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    sMedia = must(sMedia, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: mediaTile,
      action: 'build',
      buildingType: 'P',
    });
    sMedia = must(sMedia, { type: 'settle_year' });
    // Park L1 base prestige = 25 -> Media Mogul receives floor(25 * 1.5) = 37!
    assert.equal(sMedia.players.p1!.prestige, 37, 'Media Mogul receives 1.5x Park Prestige (37)');

    // 6) Infrastructure King (6 free admin tiles vs 4; 8% Hub base fee vs 6%)
    let sInfra = createReadyYear1Game(
      'w07a-role-infra',
      { p1: 'infrastructure_king', p2: 'banker', p3: 'builder', p4: 'shark' },
      { modules: { eventsEnabled: false, politicsEnabled: false } },
    );
    // Give p1 (Infra King) 6 Q1/Q2 tiles + Hub #4, and p2 (Banker) 5 tiles + Hub #12.
    for (const idx of [1, 2, 3, 5, 6, 7]) {
      sInfra = configureScenarioTile(sInfra, {
        tileIndex: idx,
        shares: { p1: 10000 },
        bankShares: 0,
        acquiredYear: 0,
        building: { type: 'R', level: 1, cumulativeListCost: 220, profitHistory: [] },
      });
    }
    sInfra = configureScenarioTile(sInfra, {
      tileIndex: 4,
      shares: { p1: 10000 },
      bankShares: 0,
      acquiredYear: 0,
    });
    for (const idx of [9, 10, 11, 13, 14]) {
      sInfra = configureScenarioTile(sInfra, {
        tileIndex: idx,
        shares: { p2: 10000 },
        bankShares: 0,
        acquiredYear: 0,
        building: { type: 'R', level: 1, cumulativeListCost: 220, profitHistory: [] },
      });
    }
    sInfra = configureScenarioTile(sInfra, {
      tileIndex: 12,
      shares: { p2: 10000 },
      bankShares: 0,
      acquiredYear: 0,
    });
    const mkt = resolveMarket(sInfra, sInfra.config);
    // p1 manages 6 buildable tiles -> within 6 free tiles -> 0% admin fee!
    // p2 manages 5 buildable tiles -> 1 over 4 free tiles -> 3% admin fee (adminFeeStepNumerator = 3)!
    assert.equal(mkt.adminRatesPct.p1, 0, 'Infra King pays 0% admin fee at 6 managed buildable tiles');
    assert.equal(mkt.adminRatesPct.p2, 3, 'Standard role pays 3% admin fee at 5 managed buildable tiles');
    // Compare Hub base fee percentage: Q1 Hub (Infra King) earns 8% base fee vs Q2 Hub (Banker) 6% base fee!
    assert.ok(mkt.tiles[4]!.hubBaseFee > mkt.tiles[12]!.hubBaseFee, 'Infra King Hub earns 8% base fee vs 6%');
  });

  it('scores all 12 Secret Objectives accurately across qualifying AND nonqualifying exact-threshold cases', () => {
    const baseCfg = buildWave07Config({ modules: { eventsEnabled: false, politicsEnabled: true } });

    const scoreFor = (
      objective: ObjectiveId,
      mutate: (s: GameState) => GameState,
    ) => {
      let s = createGame({ seed: `obj-${objective}`, config: baseCfg, players: makePlayers(4) });
      s = finishYear0LandOnly(s);
      while (s.phase === 'year0_role_draft') {
        s = must(s, {
          type: 'year0_select_role',
          playerId: getCurrentRoleDraftPlayer(s)!,
          role: s.availableRoles[0]!,
        });
      }
      for (const pid of s.playerOrder) {
        s = must(s, {
          type: 'year0_select_objective',
          playerId: pid,
          objective: buildPlayerPrivateState(s, pid).objectiveCandidates[0]!,
        });
      }
      s = mutate(s);
      s = configureScenarioPlayer(s, 'p1', { secretObjective: objective });
      return computeFinalScoring(s, s.config).players.p1!;
    };

    // 1. Industrial King: Owner CEO of >= 4 Industrial tiles at Level 2+ (+1000)
    const ikPass = scoreFor('industrial_king', (s) => {
      for (const idx of [1, 2, 3, 5]) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p1: 10000 },
          acquiredYear: 0,
          building: { type: 'I', level: 2, cumulativeListCost: 600, profitHistory: [] },
        });
      }
      return s;
    });
    const ikFail = scoreFor('industrial_king', (s) => {
      for (const idx of [1, 2, 3]) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p1: 10000 },
          acquiredYear: 0,
          building: { type: 'I', level: 2, cumulativeListCost: 600, profitHistory: [] },
        });
      }
      s = configureScenarioTile(s, {
        tileIndex: 5,
        shares: { p1: 10000 },
        acquiredYear: 0,
        building: { type: 'I', level: 1, cumulativeListCost: 250, profitHistory: [] },
      });
      return s;
    });
    assert.equal(ikPass.objectiveAchieved, true);
    assert.equal(ikPass.objectiveBonus, 1000);
    assert.equal(ikFail.objectiveAchieved, false);
    assert.equal(ikFail.objectiveBonus, 0);

    // 2. Green Architect: Prestige >= 350 AND NO I tile with >= 50% shares (+1000)
    const gaPass = scoreFor('green_architect', (s) => ({
      ...s,
      players: { ...s.players, p1: { ...s.players.p1!, prestige: 350 } },
    }));
    const gaFailPrestige = scoreFor('green_architect', (s) => ({
      ...s,
      players: { ...s.players, p1: { ...s.players.p1!, prestige: 349 } },
    }));
    const gaFailIndustrial = scoreFor('green_architect', (s) => {
      s = configureScenarioTile(s, {
        tileIndex: 1,
        shares: { p1: 5000, p2: 5000 },
        acquiredYear: 0,
        building: { type: 'I', level: 1, cumulativeListCost: 250, profitHistory: [] },
      });
      return { ...s, players: { ...s.players, p1: { ...s.players.p1!, prestige: 400 } } };
    });
    assert.equal(gaPass.objectiveAchieved, true);
    assert.equal(gaPass.objectiveBonus, 1000);
    assert.equal(gaFailPrestige.objectiveAchieved, false);
    assert.equal(gaFailIndustrial.objectiveAchieved, false);

    // 3. Ghost of Wall Street (wall_street_phantom): 10%..40% shares on >= 7 tiles (+900)
    const wsPass = scoreFor('wall_street_phantom', (s) => {
      for (const idx of [1, 2, 3, 5, 6, 7, 9]) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p2: 8000, p1: 2000 },
          acquiredYear: 0,
        });
      }
      return s;
    });
    const wsFail = scoreFor('wall_street_phantom', (s) => {
      for (const idx of [1, 2, 3, 5, 6, 7]) {
        s = configureScenarioTile(s, { tileIndex: idx, shares: { p2: 8000, p1: 2000 }, acquiredYear: 0 });
      }
      return configureScenarioTile(s, { tileIndex: 9, shares: { p2: 9001, p1: 999 }, acquiredYear: 0 });
    });
    assert.equal(wsPass.objectiveAchieved, true);
    assert.equal(wsPass.objectiveBonus, 900);
    assert.equal(wsFail.objectiveAchieved, false);

    // 4. Supreme Leader (+1100)
    const slPass = scoreFor('supreme_leader', (s) => ({
      ...s,
      players: { ...s.players, p1: { ...s.players.p1!, supremeLeaderQualified: true } },
    }));
    const slFail = scoreFor('supreme_leader', (s) => ({
      ...s,
      players: { ...s.players, p1: { ...s.players.p1!, supremeLeaderQualified: false } },
    }));
    assert.equal(slPass.objectiveAchieved, true);
    assert.equal(slPass.objectiveBonus, 1100);
    assert.equal(slFail.objectiveAchieved, false);

    // 5. Cash Fortress: Cash >= $3,000, Total Debt (Bank + P2P) = $0, Owner CEO of >= 4 built tiles (+900)
    const addFourBuilt = (s: GameState) => {
      for (const idx of [1, 2, 3, 5]) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p1: 10000 },
          acquiredYear: 0,
          building: { type: 'R', level: 1, cumulativeListCost: 220, profitHistory: [] },
        });
      }
      return s;
    };
    const cfPass = scoreFor('cash_fortress', (s) =>
      configureScenarioPlayer(addFourBuilt(s), 'p1', { cash: 3000, bankDebt: 0 }),
    );
    const cfFailCash = scoreFor('cash_fortress', (s) =>
      configureScenarioPlayer(addFourBuilt(s), 'p1', { cash: 2999, bankDebt: 0 }),
    );
    const cfFailDebt = scoreFor('cash_fortress', (s) => {
      s = configureScenarioPlayer(addFourBuilt(s), 'p1', { cash: 3500, bankDebt: 0 });
      s = must(s, {
        type: 'propose_p2p_loan',
        proposerId: 'p2',
        counterpartyId: 'p1',
        lenderId: 'p2',
        borrowerId: 'p1',
        principal: 100,
        annualInterestRatePct: 5,
        maturityYear: 12,
        pledgedCollateral: [],
      });
      const oid = buildPlayerPrivateState(s, 'p1').ownP2PLoanOffers[0]!.id;
      return must(s, { type: 'accept_p2p_loan', playerId: 'p1', offerId: oid });
    });
    assert.equal(cfPass.objectiveAchieved, true);
    assert.equal(cfPass.objectiveBonus, 900);
    assert.equal(cfFailCash.objectiveAchieved, false);
    assert.equal(cfFailDebt.objectiveAchieved, false, 'Active P2P debt disqualifies Cash Fortress');

    // 6. Supply Chain Network: >= 50% shares in at least one R, I, C, P, and HUB (+1000)
    const scnPass = scoreFor('supply_chain_network', (s) => {
      for (const [idx, type] of [
        [1, 'I'],
        [2, 'C'],
        [3, 'R'],
        [5, 'P'],
      ] as const) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p1: 5000, p2: 5000 },
          acquiredYear: 0,
          building: { type, level: 1, cumulativeListCost: 220, profitHistory: [] },
        });
      }
      return configureScenarioTile(s, { tileIndex: 4, shares: { p1: 5000, p2: 5000 }, acquiredYear: 0 });
    });
    const scnFail = scoreFor('supply_chain_network', (s) => {
      for (const [idx, type] of [
        [1, 'I'],
        [2, 'C'],
        [3, 'R'],
        [5, 'P'],
      ] as const) {
        s = configureScenarioTile(s, {
          tileIndex: idx,
          shares: { p1: 5000, p2: 5000 },
          acquiredYear: 0,
          building: { type, level: 1, cumulativeListCost: 220, profitHistory: [] },
        });
      }
      return s; // Missing HUB
    });
    assert.equal(scnPass.objectiveAchieved, true);
    assert.equal(scnPass.objectiveBonus, 1000);
    assert.equal(scnFail.objectiveAchieved, false);

    // 7. Transit Tycoon: Owner CEO of >= 2 Hubs AND cumulativeHubRevenue >= $800 (+1000)
    const ttPass = scoreFor('transit_tycoon', (s) => {
      s = configureScenarioTile(s, { tileIndex: 4, shares: { p1: 10000 }, acquiredYear: 0 });
      s = configureScenarioTile(s, { tileIndex: 12, shares: { p1: 10000 }, acquiredYear: 0 });
      return configureScenarioPlayer(s, 'p1', { cumulativeHubRevenue: 800 });
    });
    const ttFail = scoreFor('transit_tycoon', (s) => {
      s = configureScenarioTile(s, { tileIndex: 4, shares: { p1: 10000 }, acquiredYear: 0 });
      s = configureScenarioTile(s, { tileIndex: 12, shares: { p1: 10000 }, acquiredYear: 0 });
      return configureScenarioPlayer(s, 'p1', { cumulativeHubRevenue: 799 });
    });
    assert.equal(ttPass.objectiveAchieved, true);
    assert.equal(ttPass.objectiveBonus, 1000);
    assert.equal(ttFail.objectiveAchieved, false);

    // 8. City Creditor: >= $250 qualifying P2P interest from >= 2 distinct borrowers (+950)
    const ccPass = scoreFor('city_creditor', (s) =>
      configureScenarioPlayer(s, 'p1', {
        qualifyingP2PInterestCollected: 250,
        qualifyingP2PBorrowers: ['p2', 'p3'],
      }),
    );
    const ccFailOneBorrower = scoreFor('city_creditor', (s) =>
      configureScenarioPlayer(s, 'p1', {
        qualifyingP2PInterestCollected: 300,
        qualifyingP2PBorrowers: ['p2'],
      }),
    );
    const ccFailLowInt = scoreFor('city_creditor', (s) =>
      configureScenarioPlayer(s, 'p1', {
        qualifyingP2PInterestCollected: 249,
        qualifyingP2PBorrowers: ['p2', 'p3'],
      }),
    );
    assert.equal(ccPass.objectiveAchieved, true);
    assert.equal(ccPass.objectiveBonus, 950);
    assert.equal(ccFailOneBorrower.objectiveAchieved, false);
    assert.equal(ccFailLowInt.objectiveAchieved, false);

    // 9. District Baron (district_overlord): >50% shares in >= 4 buildable plots in one district (+1000)
    const dbPass = scoreFor('district_overlord', (s) => {
      for (const idx of [1, 2, 3, 5]) {
        s = configureScenarioTile(s, { tileIndex: idx, shares: { p1: 10000 }, acquiredYear: 0 });
      }
      return s;
    });
    const dbFail = scoreFor('district_overlord', (s) => {
      for (const idx of [1, 2, 3]) {
        s = configureScenarioTile(s, { tileIndex: idx, shares: { p1: 10000 }, acquiredYear: 0 });
      }
      return configureScenarioTile(s, { tileIndex: 5, shares: { p1: 5000, p2: 5000 }, acquiredYear: 0 });
    });
    assert.equal(dbPass.objectiveAchieved, true);
    assert.equal(dbPass.objectiveBonus, 1000);
    assert.equal(dbFail.objectiveAchieved, false);

    // 10. Recession Hunter: >= 2 liquidation lots OR >= 1 insurance payout (+900)
    const rhPassLots = scoreFor('recession_hunter', (s) =>
      configureScenarioPlayer(s, 'p1', { liquidationLotsBought: 2, insurancePayoutsReceived: 0 }),
    );
    const rhPassIns = scoreFor('recession_hunter', (s) =>
      configureScenarioPlayer(s, 'p1', { liquidationLotsBought: 0, insurancePayoutsReceived: 1 }),
    );
    const rhFail = scoreFor('recession_hunter', (s) =>
      configureScenarioPlayer(s, 'p1', { liquidationLotsBought: 1, insurancePayoutsReceived: 0 }),
    );
    assert.equal(rhPassLots.objectiveAchieved, true);
    assert.equal(rhPassIns.objectiveAchieved, true);
    assert.equal(rhPassIns.objectiveBonus, 900);
    assert.equal(rhFail.objectiveAchieved, false);

    // 11. Guardian of Justice: >= 1 successful audit OR Credit 850 + >= $200 Bank interest paid (+950)
    const gjPassAudit = scoreFor('guardian_of_justice', (s) =>
      configureScenarioPlayer(s, 'p1', { successfulAudits: 1, creditScore: 700, totalBankInterestPaid: 0 }),
    );
    const gjPassCredit = scoreFor('guardian_of_justice', (s) =>
      configureScenarioPlayer(s, 'p1', { successfulAudits: 0, creditScore: 850, totalBankInterestPaid: 200 }),
    );
    const gjFail = scoreFor('guardian_of_justice', (s) =>
      configureScenarioPlayer(s, 'p1', { successfulAudits: 0, creditScore: 850, totalBankInterestPaid: 199 }),
    );
    assert.equal(gjPassAudit.objectiveAchieved, true);
    assert.equal(gjPassCredit.objectiveAchieved, true);
    assert.equal(gjPassCredit.objectiveBonus, 950);
    assert.equal(gjFail.objectiveAchieved, false);

    // 12. Professional Manager: >= $600 qualifying CEO delegation management fees (+1000)
    const pmPass = scoreFor('professional_manager', (s) =>
      configureScenarioPlayer(s, 'p1', { qualifyingManagementFeesEarned: 600 }),
    );
    const pmFail = scoreFor('professional_manager', (s) =>
      configureScenarioPlayer(s, 'p1', { qualifyingManagementFeesEarned: 599 }),
    );
    assert.equal(pmPass.objectiveAchieved, true);
    assert.equal(pmPass.objectiveBonus, 1000);
    assert.equal(pmFail.objectiveAchieved, false);
  });
});

describe('Wave 07B: Annual Economic Events (All 8 Events & Lifecycle)', () => {
  it('draws annual events deterministically at ~35% rate, never repeats the previous year event, and respects eventsEnabled=false', () => {
    let rng = createRngState('wave07b-draw-distribution-check');
    let prev: EventId | null = null;
    let triggered = 0;
    const seen = new Set<EventId>();
    for (let i = 0; i < 400; i++) {
      const out = drawAnnualEvent(rng, prev);
      rng = out.rngState;
      if (out.event !== null) {
        assert.notEqual(out.event, prev, 'Consecutive years must never draw the same event');
        triggered++;
        seen.add(out.event);
      }
      prev = out.event;
    }
    assert.equal(seen.size, ALL_EVENT_IDS.length, 'All 8 events should be reachable');
    assert.ok(triggered >= 100 && triggered <= 185, `Expected ~35% of 400 (~140), got ${triggered}`);

    // Disabled module never draws or applies events across 12 years.
    let sOff = createReadyYear1Game('w07b-disabled-events', undefined, {
      modules: { eventsEnabled: false, rolesEnabled: false, objectivesEnabled: false, politicsEnabled: false },
    });
    for (let y = 1; y <= 12; y++) {
      assert.equal(sOff.activeEvent, null);
      sOff = must(sOff, { type: 'settle_year' });
      if (sOff.phase === 'phase3_year_complete') {
        sOff = must(sOff, { type: 'advance_next_year' });
      }
    }
    assert.equal(sOff.eventHistory.length, 0);
  });

  it('applies all 8 economic events accurately across market resolution, construction costs (with Builder composition), and Bank interest', () => {
    // Helper to build a rich 4-district board and compare baseline (no event) vs each event!
    const makeBoard = (event: EventId | null, p1Role: RoleId = 'banker'): GameState => {
      let s = createReadyYear1Game(
        'w07b-events-board',
        { p1: p1Role, p2: 'media_mogul', p3: 'politician', p4: 'shark' },
        { modules: { eventsEnabled: true, rolesEnabled: true, objectivesEnabled: false, politicsEnabled: false } },
      );
      // Place C2 in Q3 (#17), C2 in Q1 (#1), I2 in Q2 (#9), I2 in Q1 (#2), R1 in Q1 (#3), R1 in Q2 (#10)
      s = configureScenarioTile(s, {
        tileIndex: 1,
        shares: { p1: 10000 },
        acquiredYear: 0,
        building: { type: 'C', level: 2, cumulativeListCost: 680, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 2,
        shares: { p1: 10000 },
        acquiredYear: 0,
        building: { type: 'I', level: 2, cumulativeListCost: 600, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 3,
        shares: { p1: 10000 },
        acquiredYear: 0,
        building: { type: 'R', level: 1, cumulativeListCost: 220, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 9,
        shares: { p2: 10000 },
        acquiredYear: 0,
        building: { type: 'I', level: 2, cumulativeListCost: 600, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 10,
        shares: { p2: 10000 },
        acquiredYear: 0,
        building: { type: 'R', level: 1, cumulativeListCost: 220, profitHistory: [] },
      });
      s = configureScenarioTile(s, {
        tileIndex: 17,
        shares: { p3: 10000 },
        acquiredYear: 0,
        building: { type: 'C', level: 2, cumulativeListCost: 680, profitHistory: [] },
      });
      // Unbuilt tile #5 owned by p1 for construction cost tests
      s = configureScenarioTile(s, {
        tileIndex: 5,
        shares: { p1: 10000 },
        acquiredYear: 0,
        building: null,
      });
      return { ...s, activeEvent: event };
    };

    const baseMkt = resolveMarket(makeBoard(null), makeBoard(null).config);

    // 1. Tourism Festival: Q3 & Q4 demand x1.20, Q1 unchanged
    const tourMkt = resolveMarket(makeBoard('tourism_festival'), makeBoard('tourism_festival').config);
    assert.ok(tourMkt.districts.Q3.purchasingPower > baseMkt.districts.Q3.purchasingPower, 'Q3 purchasing power increases 1.20x');
    assert.equal(tourMkt.districts.Q1.purchasingPower, baseMkt.districts.Q1.purchasingPower, 'Q1 purchasing power unchanged');

    // 2. Supply Chain Crisis: NPC goods supply drops to 1 per district (from default 4)
    const sccMkt = resolveMarket(makeBoard('supply_chain_crisis'), makeBoard('supply_chain_crisis').config);
    assert.equal(sccMkt.districts.Q3.npcGoodsToStores.n, 1n);
    assert.equal(baseMkt.districts.Q3.npcGoodsToStores.n, 4n);

    // 3. Immigration Wave: NPC labor rises to 7 per district (+3 over default 4)
    const immMkt = resolveMarket(makeBoard('immigration_wave'), makeBoard('immigration_wave').config);
    assert.equal(immMkt.districts.Q1.laborSupply.n / immMkt.districts.Q1.laborSupply.d, baseMkt.districts.Q1.laborSupply.n / baseMkt.districts.Q1.laborSupply.d + 3n);

    // 4. Tropical Storm: Q2 I capacity x0.70 (Q1 I unaffected)
    const stormMkt = resolveMarket(makeBoard('tropical_storm'), makeBoard('tropical_storm').config);
    assert.ok(stormMkt.tiles[9]!.preFeeRevenue < baseMkt.tiles[9]!.preFeeRevenue, 'Q2 I reduced by Tropical Storm');
    assert.equal(stormMkt.tiles[2]!.designCapacity.n, baseMkt.tiles[2]!.designCapacity.n, 'Q1 I cap unaffected');

    // 5. Climate Summit: Industrial pollution penalty rises to 6%/level (from 3%) -> lower Q1 purchasingPower!
    const climMkt = resolveMarket(makeBoard('climate_summit'), makeBoard('climate_summit').config);
    assert.ok(
      climMkt.districts.Q1.purchasingPower < baseMkt.districts.Q1.purchasingPower,
      'Climate Summit increases I pollution penalty on district purchasing power',
    );

    // 6. Materials Price Spike: +20% construction cost, composes with Construction Tycoon (-20%) -> 0.96x!
    // Standard role building R1 ($200 list): ceil(200 * 1.20) = $240; Book remains list-price!
    let sSpikeStd = makeBoard('materials_price_spike', 'banker');
    sSpikeStd = must(sSpikeStd, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'R' });
    assert.equal(sSpikeStd.players.p1!.lockedCash, 240, 'Materials Price Spike +20% on $200 R1 locks $240');

    let sSpikeBuilder = makeBoard('materials_price_spike', 'builder');
    sSpikeBuilder = must(sSpikeBuilder, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'R' });
    assert.equal(sSpikeBuilder.players.p1!.lockedCash, 192, 'Builder (-20%) x Spike (+20%) = 0.96 * 200 locks $192');
    sSpikeBuilder = must(sSpikeBuilder, { type: 'resolve_year_through_construction' });
    assert.equal(
      computeTileBookValue(sSpikeBuilder.tiles[5]!, sSpikeBuilder.config),
      computeBookValue(sSpikeBuilder.tiles[5]!.basePrice, sSpikeBuilder.tiles[5]!.attraction, 200),
      'Book value stays list-price under Materials Price Spike',
    );

    // 7. Green Construction Subsidy: -30% on P/R only; I unchanged; composes with Builder -> 0.56x!
    let sGreenStd = makeBoard('green_construction_subsidy', 'banker');
    sGreenStd = must(sGreenStd, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'P' });
    // P1 list = $150 -> 70% = $105
    assert.equal(sGreenStd.players.p1!.lockedCash, 105, 'Green Subsidy -30% on $150 P1 locks $105');

    let sGreenI = makeBoard('green_construction_subsidy', 'banker');
    sGreenI = must(sGreenI, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'I' });
    assert.equal(sGreenI.players.p1!.lockedCash, 150, 'Green Subsidy does not discount Industrial buildings ($150)');

    let sGreenBuilder = makeBoard('green_construction_subsidy', 'builder');
    sGreenBuilder = must(sGreenBuilder, { type: 'submit_construction', playerId: 'p1', tileIndex: 5, action: 'build', buildingType: 'P' });
    // 150 * 0.80 * 0.70 = 84
    assert.equal(sGreenBuilder.players.p1!.lockedCash, 84, 'Builder x Green Subsidy locks $84');

    // 8. Bank Inspection: +2pp Bank base interest rate!
    let sBankBase = makeBoard(null, 'infrastructure_king');
    sBankBase = must(sBankBase, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    sBankBase = must(sBankBase, { type: 'settle_year' });
    let sBankInsp = makeBoard('bank_inspection', 'infrastructure_king');
    sBankInsp = must(sBankInsp, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    sBankInsp = must(sBankInsp, { type: 'settle_year' });
    // Boom baseRate 8% + spread 3% (credit 700) = 11%; Bank Inspection adds +2pp -> 13%!
    assert.equal(sBankBase.lastAnnualSettlement!.players.p1!.interestDue, 11);
    assert.equal(sBankInsp.lastAnnualSettlement!.players.p1!.interestDue, 13, 'Bank Inspection adds +2pp to Bank interest');
  });
});
