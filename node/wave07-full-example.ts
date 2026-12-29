import {
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave07Config,
  createGame,
  createReplayBundle,
  createRngState,
  deserializeGameState,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getOwnValue,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
  type PlayerId,
  type RoleId,
} from '../engine/index.ts';
import { getBotPolicy } from '../sim/index.ts';

function must(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  if (!res.ok) {
    throw new Error(
      `Command ${cmd.type} failed in Year ${state.year} (${state.phase}): [${res.error.code}] ${res.error.message}`,
    );
  }
  assertStateInvariants(res.state);
  return res.state;
}

function main(): void {
  const seed = 'wave07-complete-systems-example-01';
  const config = buildWave07Config();
  const players = [
    { id: 'p1', name: 'Alice (Banker)' },
    { id: 'p2', name: 'Bob (Builder)' },
    { id: 'p3', name: 'Clara (Media)' },
    { id: 'p4', name: 'Devon (Infra)' },
  ];

  let state = createGame({ seed, config, players });
  assertStateInvariants(state);

  // 1) Year 0 Land Draft (Q1 plots so players can sign same-district supply contracts).
  const landPicks = [1, 2, 3, 5];
  for (const tileIndex of landPicks) {
    const pid = getCurrentDraftPlayer(state)!;
    state = must(state, { type: 'year0_draft_land', playerId: pid, tileIndex });
  }

  // 2) Year 0 Reverse-Order Role Selection.
  const desiredRoles: Record<PlayerId, RoleId> = {
    p1: 'banker',
    p2: 'builder',
    p3: 'media_mogul',
    p4: 'infrastructure_king',
  };
  while (state.phase === 'year0_role_draft') {
    const pid = getCurrentRoleDraftPlayer(state)!;
    state = must(state, { type: 'year0_select_role', playerId: pid, role: desiredRoles[pid]! });
  }

  // 3) Year 0 Private Secret Objective Selection (2-of-12 deck without replacement).
  for (const pid of state.playerOrder) {
    const priv = buildPlayerPrivateState(state, pid);
    state = must(state, {
      type: 'year0_select_objective',
      playerId: pid,
      objective: priv.objectiveCandidates[0]!,
    });
  }

  const tileByOwner: Record<PlayerId, number> = {};
  for (const t of state.tiles) {
    if (t.ownerCEO) tileByOwner[t.ownerCEO] = t.index;
  }

  // Year 1: p2 (Construction Tycoon) builds Factory I1 (-20% cost, list Book); p3 builds Store C1;
  // p4 builds R1; p1 (Banker) lends $300 P2P to p2 backed by 2500 shares on p2's tile.
  state = must(state, {
    type: 'submit_construction',
    playerId: 'p2',
    tileIndex: tileByOwner.p2!,
    action: 'build',
    buildingType: 'I',
  });
  state = must(state, {
    type: 'submit_construction',
    playerId: 'p3',
    tileIndex: tileByOwner.p3!,
    action: 'build',
    buildingType: 'C',
  });
  state = must(state, {
    type: 'submit_construction',
    playerId: 'p4',
    tileIndex: tileByOwner.p4!,
    action: 'build',
    buildingType: 'R',
  });
  state = must(state, {
    type: 'propose_p2p_loan',
    proposerId: 'p1',
    counterpartyId: 'p2',
    lenderId: 'p1',
    borrowerId: 'p2',
    principal: 300,
    annualInterestRatePct: 10,
    maturityYear: 4,
    pledgedCollateral: [{ tileIndex: tileByOwner.p2!, shareAmount: 2500 }],
  });
  const p2pOfferId = buildPlayerPrivateState(state, 'p2').ownP2PLoanOffers[0]!.id;
  state = must(state, { type: 'accept_p2p_loan', playerId: 'p2', offerId: p2pOfferId });

  // Revenue sharing & wager signed in Year 1.
  state = must(state, {
    type: 'propose_revenue_sharing',
    proposerId: 'p3',
    counterpartyId: 'p1',
    payerId: 'p3',
    recipientId: 'p1',
    tileIndex: tileByOwner.p3!,
    sharePct: 15,
    upfrontPayment: 60,
    endYear: 3,
  });
  const revOfferId = buildPlayerPrivateState(state, 'p1').ownRevenueSharingOffers[0]!.id;
  state = must(state, { type: 'accept_revenue_sharing', playerId: 'p1', offerId: revOfferId });

  state = must(state, {
    type: 'propose_wager',
    proposerId: 'p1',
    counterpartyId: 'p4',
    stake: 80,
    targetYear: 2,
    condition: { kind: 'city_revenue_gte', threshold: 200 },
    proposerWinsIfTrue: true,
  });
  const wagerOfferId = buildPlayerPrivateState(state, 'p4').ownWagerOffers[0]!.id;
  state = must(state, { type: 'accept_wager', playerId: 'p4', offerId: wagerOfferId });

  state = must(state, { type: 'settle_year' });
  state = must(state, { type: 'advance_next_year' });

  // Year 2: Priority Supply Contract between p2's I1 and p3's C1 + CEO Delegation (p4 hires p3).
  state = must(state, {
    type: 'propose_supply_contract',
    proposerId: 'p2',
    counterpartyId: 'p3',
    supplierTileIndex: tileByOwner.p2!,
    recipientTileIndex: tileByOwner.p3!,
    quantity: 2,
    annualPrice: 90,
    shortfallPenaltyPerUnit: 20,
    endYear: 5,
  });
  const supOfferId = buildPlayerPrivateState(state, 'p3').ownSupplyContractOffers[0]!.id;
  state = must(state, { type: 'accept_supply_contract', playerId: 'p3', offerId: supOfferId });

  state = must(state, {
    type: 'propose_ceo_delegation',
    proposerId: 'p4',
    counterpartyId: 'p3',
    ownerId: 'p4',
    hiredCeo: 'p3',
    tileIndex: tileByOwner.p4!,
    expiresYear: 5,
    fixedSalary: 60,
    profitSharePct: 15,
    bonusThresholdP: 100,
    bonusAmount: 25,
    spendLimit: 400,
    salaryPaidOnLoss: false,
  });
  const delOfferId = buildPlayerPrivateState(state, 'p3').ownCeoDelegationOffers[0]!.id;
  state = must(state, { type: 'accept_ceo_delegation', playerId: 'p3', offerId: delOfferId });

  // Political pledge signed in Year 2 targeting Year 4 election: p2 promises to vote for p1,
  // then breaks it in Year 4 to demonstrate -50 credit + public breached-pledge disclosure.
  state = must(state, {
    type: 'propose_political_pledge',
    proposerId: 'p1',
    counterpartyId: 'p2',
    promisorId: 'p2',
    beneficiaryId: 'p1',
    consideration: 40,
    breachPenaltyCash: 75,
    targetYear: 4,
    commitment: { kind: 'vote_election_for', candidateId: 'p1' },
  });
  const pledgeOfferId = buildPlayerPrivateState(state, 'p2').ownPoliticalPledgeOffers[0]!.id;
  state = must(state, { type: 'accept_political_pledge', playerId: 'p2', offerId: pledgeOfferId });

  state = must(state, { type: 'settle_year' });
  state = must(state, { type: 'advance_next_year' });

  // Year 3: p1 builds Park P1; p4 disconnects in Year 6 -> absent Y6, Y7, Y8 -> Adaptive takeover in Y9 -> reconnects Y10!
  state = must(state, {
    type: 'submit_construction',
    playerId: 'p1',
    tileIndex: tileByOwner.p1!,
    action: 'build',
    buildingType: 'P',
  });
  state = must(state, { type: 'settle_year' });
  state = must(state, { type: 'advance_next_year' });

  // Years 4..12 driven deterministically by real commands (including election, Media Mogul inspection,
  // breach of political pledge in Year 4, disconnect in Year 6, Adaptive takeover in Year 9, reconnect in Year 10).
  const adaptiveRng = new Map<PlayerId, ReturnType<typeof createRngState>>();
  for (const p of players) {
    adaptiveRng.set(p.id, createRngState(`example07-adaptive:${seed}:${p.id}`));
  }
  const adaptivePolicy = getBotPolicy('adaptive');

  while (state.phase !== 'game_over') {
    const y = state.year;
    if (y === 6) {
      state = must(state, { type: 'disconnect_player', playerId: 'p4' });
    }
    if (y === 10) {
      state = must(state, { type: 'reconnect_player', playerId: 'p4' });
    }

    if (state.electionPending && !state.electionResolved) {
      if (y === 4) {
        // p2 intentionally votes for p2 instead of p1, breaching the signed political pledge!
        state = must(state, {
          type: 'submit_election_bid',
          playerId: 'p1',
          candidateId: 'p1',
          campaignSpend: 400,
        });
        state = must(state, {
          type: 'submit_election_bid',
          playerId: 'p2',
          candidateId: 'p2',
          campaignSpend: 0,
        });
        state = must(state, {
          type: 'submit_election_bid',
          playerId: 'p3',
          candidateId: 'p1',
          campaignSpend: 0,
        });
      } else {
        const pubElec = buildPublicState(state);
        for (const pid of state.playerOrder) {
          const pl = getOwnValue(state.players, pid)!;
          if (pl.connectionStatus === 'disconnected') continue;
          const out = adaptivePolicy.chooseElectionBallot({
            strategy: 'adaptive',
            publicState: pubElec,
            privateState: buildPlayerPrivateState(state, pid),
            rng: adaptiveRng.get(pid)!,
          });
          adaptiveRng.set(pid, out.rng);
          for (const c of out.commands) {
            const r = applyCommand(state, c);
            if (r.ok) state = r.state;
          }
        }
      }
      state = must(state, { type: 'resolve_election' });
    }

    // Sitting Mayor in Year 4 embezzles $100; Media Mogul p3 uses free once-per-term log inspection!
    if (y === 4 && state.activeTerm !== null) {
      state = must(state, {
        type: 'issue_mayor_decree',
        playerId: state.activeTerm.mayorId,
        decree: { kind: 'embezzlement', amount: 100 },
      });
      state = must(state, { type: 'inspect_embezzlement_log', playerId: 'p3' });
    }

    // Any seat under Adaptive takeover (p4 in Year 9) acts strictly via viewer-isolated Adaptive policy!
    for (const pid of state.tieOrder) {
      const pl = getOwnValue(state.players, pid)!;
      if (pl.connectionStatus !== 'adaptive_takeover') continue;
      const out = adaptivePolicy.chooseNegotiationActions({
        strategy: 'adaptive',
        publicState: buildPublicState(state),
        privateState: buildPlayerPrivateState(state, pid),
        rng: adaptiveRng.get(pid)!,
      });
      adaptiveRng.set(pid, out.rng);
      for (const c of out.commands) {
        const r = applyCommand(state, c);
        if (r.ok) {
          assertStateInvariants(r.state);
          state = r.state;
        }
      }
    }

    state = must(state, { type: 'settle_year' });
    if (state.phase === 'phase3_year_complete') {
      state = must(state, { type: 'advance_next_year' });
    }
  }

  // Full ReplayBundle JSON round-trip + checkpoint-by-checkpoint save/reload verification!
  const bundleJson = serializeReplayBundle(createReplayBundle(state));
  const bundle = deserializeReplayBundle(bundleJson);
  const replayed = replayFromBundle(bundle, undefined, true);
  if (serializeGameState(replayed.finalState) !== serializeGameState(state)) {
    throw new Error('Wave 07 replay determinism mismatch!');
  }

  let live = createGame({
    seed: bundle.seed,
    players: bundle.players,
    ...(bundle.config !== undefined ? { config: bundle.config } : {}),
  });
  let checkpointCount = 0;
  for (let i = 0; i < bundle.commands.length; i++) {
    const r = applyCommand(live, bundle.commands[i]!);
    if (!r.ok) {
      throw new Error(`Checkpoint replay failed at command #${i + 1}: ${r.error.code}`);
    }
    live = r.state;
    assertStateInvariants(live);
    if (live.phase === 'phase3_year_complete' || live.phase === 'game_over') {
      checkpointCount++;
      const reloaded = deserializeGameState(serializeGameState(live));
      assertStateInvariants(reloaded);
      if (serializeGameState(reloaded) !== serializeGameState(replayed.snapshots[i + 1]!)) {
        throw new Error(`Checkpoint save/reload mismatch at Year ${live.year}`);
      }
      live = reloaded;
    }
  }

  const triggeredEvents = state.eventHistory.filter((e) => e.event !== null);
  console.log('=== Metropolis Syndicate · Wave 07 Complete Gameplay Systems Example ===');
  console.log(`Seed: ${seed} · Schema: ${state.config.schemaVersion}`);
  console.log(
    `Commands: ${state.commandLog.length} · Ledger: ${state.ledger.length} · Checkpoints verified: ${checkpointCount}`,
  );
  console.log(
    `Annual Events triggered (${triggeredEvents.length}/12): ${triggeredEvents.map((e) => `Y${e.year}:${e.event}`).join(', ') || 'none'}`,
  );
  console.log(
    `Breached Pledges Disclosed: ${state.disclosedBreachedPledges.length} · P2P Loans: ${state.p2pLoans.length} · Supply Contracts: ${state.supplyContracts.length}`,
  );
  console.log('--- Final Legacy Rankings ---');
  for (const r of state.finalScoring!.rankings) {
    const pl = state.players[r.playerId]!;
    console.log(
      `#${r.rank} ${r.playerId} [${pl.role}]: Legacy=${r.legacyScore} (cash=$${r.cash}, prop=$${r.propertyValue}, recv=$${r.validReceivables}, debt=$${r.totalDebt}, obj=${r.objectiveId}:${r.objectiveAchieved ? `+${r.objectiveBonus}` : '0'})`,
    );
  }
  console.log('WAVE07_FULLGAME_REPLAY_OK');
}

main();
