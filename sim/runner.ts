import {
  DEFAULT_CONFIG,
  SCORING_CONSTANTS,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  compareRational,
  computePlayerNetWorth,
  createGame,
  createReplayBundle,
  createRngState,
  deserializeReplayBundle,
  getBankLiquidationLots,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getOwnValue,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  usesWave07Year0Setup,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
  type RngState,
} from '../engine/index.ts';
import { getBotPolicy } from './bots.ts';
import {
  ALL_BOT_STRATEGIES,
  type BatchSimulationOptions,
  type BatchSimulationReport,
  type BotStrategyId,
  type BotTenderDecisionRecord,
  type ComebackStats,
  type Debt400PlayerYearSample,
  type Debt400Stats,
  type LiquidationStats,
  type PoliticsAntitrustStats,
  type RunSimulatedGameOptions,
  type SeatPositionStats,
  type SimulatedGameResult,
  type SimulatedGameTelemetry,
  type SimulatedSeatSpec,
  type StrategyAggregateStats,
} from './types.ts';

function rankPlayersByNetWorth(state: GameState): Readonly<Record<PlayerId, number>> {
  const entries = state.playerOrder.map((pid) => {
    const nw = computePlayerNetWorth(state, pid, state.config).exact;
    const p = getOwnValue(state.players, pid)!;
    return { pid, nw, credit: p.creditScore, cash: p.cash, prestige: p.prestige };
  });
  entries.sort((a, b) => {
    const nwCmp = compareRational(b.nw, a.nw);
    if (nwCmp !== 0) return nwCmp;
    if (b.credit !== a.credit) return b.credit - a.credit;
    if (b.cash !== a.cash) return b.cash - a.cash;
    return b.prestige - a.prestige;
  });
  const ranks: Record<PlayerId, number> = {};
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i]!;
    if (i > 0) {
      const prev = entries[i - 1]!;
      const tied =
        compareRational(cur.nw, prev.nw) === 0 &&
        cur.credit === prev.credit &&
        cur.cash === prev.cash &&
        cur.prestige === prev.prestige;
      ranks[cur.pid] = tied ? ranks[prev.pid]! : i + 1;
    } else {
      ranks[cur.pid] = 1;
    }
  }
  return ranks;
}

/**
 * Runs a complete 12-year game purely through authoritative engine commands (createGame + applyCommand).
 * Every bot sees ONLY buildPublicState(state), buildPlayerPrivateState(state, playerId), and its own
 * isolated seat RngState — never ServerState or the game seed.
 */
export function runSimulatedGame(options: RunSimulatedGameOptions): SimulatedGameResult {
  const config = validateConfig(options.config ?? DEFAULT_CONFIG);
  const verifyInvariants = options.verifyInvariants ?? true;
  const verifyReplay = options.verifyReplay ?? false;

  let state = createGame({
    seed: options.seed,
    config,
    players: options.seats.map((s) => ({ id: s.playerId, name: s.name })),
  });

  const strategyByPlayer: Record<PlayerId, BotStrategyId> = {};
  const rngByPlayer = new Map<PlayerId, RngState>();
  for (const seat of options.seats) {
    strategyByPlayer[seat.playerId] = seat.strategy;
    rngByPlayer.set(seat.playerId, createRngState(`sim-bot:${options.seed}:${seat.playerId}`));
  }

  let totalCommandsAccepted = 0;
  let totalCommandsRejected = 0;

  const dispatch = (cmd: GameCommand): boolean => {
    const res = applyCommand(state, cmd);
    if (res.ok) {
      state = res.state;
      totalCommandsAccepted++;
      return true;
    }
    totalCommandsRejected++;
    return false;
  };

  // Helper selecting the active bot policy for a seat while honoring Wave 07F disconnect/takeover:
  // - 'disconnected': absent human skips all commands (returns null)
  // - 'adaptive_takeover': Adaptive bot runs strictly on viewer-isolated PublicState + PlayerPrivateState
  // - 'connected': configured seat strategy
  const getActiveStrategyForSeat = (pid: PlayerId): BotStrategyId | null => {
    const p = getOwnValue(state.players, pid);
    if (!p) return null;
    if (p.connectionStatus === 'disconnected') return null;
    if (p.connectionStatus === 'adaptive_takeover') return 'adaptive';
    return getOwnValue(strategyByPlayer, pid) ?? 'adaptive';
  };

  // Year 0 land draft.
  while (state.phase === 'year0_land_draft') {
    const activePid = getCurrentDraftPlayer(state);
    if (activePid === null) break;
    const strategy = getActiveStrategyForSeat(activePid);
    if (strategy === null) {
      dispatch({ type: 'year0_draft_land_timeout', playerId: activePid });
      continue;
    }
    const policy = getBotPolicy(strategy);
    const out = policy.chooseYear0Draft({
      strategy,
      publicState: buildPublicState(state),
      privateState: buildPlayerPrivateState(state, activePid),
      rng: rngByPlayer.get(activePid)!,
    });
    rngByPlayer.set(activePid, out.rng);
    let drafted = false;
    for (const cmd of out.commands) {
      if (dispatch(cmd)) {
        drafted = true;
        break;
      }
    }
    if (!drafted && state.phase === 'year0_land_draft') {
      dispatch({ type: 'year0_draft_land_timeout', playerId: activePid });
    }
  }

  // Year 0 reverse-order role draft (Wave 07A, schema 1.2.0 + rolesEnabled).
  while (state.phase === 'year0_role_draft') {
    const activePid = getCurrentRoleDraftPlayer(state);
    if (activePid === null) break;
    const strategy = getActiveStrategyForSeat(activePid);
    if (strategy === null) {
      dispatch({ type: 'year0_select_role_timeout', playerId: activePid });
      continue;
    }
    const policy = getBotPolicy(strategy);
    const out = policy.chooseYear0Role({
      strategy,
      publicState: buildPublicState(state),
      privateState: buildPlayerPrivateState(state, activePid),
      rng: rngByPlayer.get(activePid)!,
    });
    rngByPlayer.set(activePid, out.rng);
    let selected = false;
    for (const cmd of out.commands) {
      if (dispatch(cmd)) {
        selected = true;
        break;
      }
    }
    if (!selected && state.phase === 'year0_role_draft') {
      dispatch({ type: 'year0_select_role_timeout', playerId: activePid });
    }
  }

  // Year 0 private secret objective selection (Wave 07A, schema 1.2.0 + objectivesEnabled).
  if (state.phase === 'year0_objective_draft') {
    const objPub = buildPublicState(state);
    for (const pid of state.playerOrder) {
      if (state.phase !== 'year0_objective_draft') break;
      const p = getOwnValue(state.players, pid)!;
      if (p.secretObjective !== null) continue;
      const strategy = getActiveStrategyForSeat(pid);
      if (strategy === null) {
        dispatch({ type: 'year0_select_objective_timeout', playerId: pid });
        continue;
      }
      const policy = getBotPolicy(strategy);
      const out = policy.chooseYear0Objective({
        strategy,
        publicState: objPub,
        privateState: buildPlayerPrivateState(state, pid),
        rng: rngByPlayer.get(pid)!,
      });
      rngByPlayer.set(pid, out.rng);
      let picked = false;
      for (const cmd of out.commands) {
        if (dispatch(cmd)) {
          picked = true;
          break;
        }
      }
      if (!picked && state.phase === 'year0_objective_draft') {
        dispatch({ type: 'year0_select_objective_timeout', playerId: pid });
      }
    }
  }
  if (verifyInvariants) {
    assertStateInvariants(state);
  }

  let peakHeat = state.heat;
  let peakClosingHeat = state.heat;
  let recessionsTriggered = 0;
  let recessionYears = 0;
  let year4NetWorthRanks: Readonly<Record<PlayerId, number>> = {};
  let year6NetWorthRanks: Readonly<Record<PlayerId, number>> = {};
  let totalRescueLoans = 0;
  let totalRescueAmount = 0;
  let totalForcedLiquidationEvents = 0;
  let totalForcedLiquidatedTiles = 0;
  let totalChapter11Entries = 0;
  let year12InsolventPlayers = 0;
  let totalBankLotsAuctioned = 0;
  let antitrustQualifyingPlayerYears = 0;
  let antitrustQualifyingByRevenuePlayerYears = 0;
  let antitrustQualifyingByDistrictPlayerYears = 0;
  const fileableQualifyingSlots: Array<{ readonly year: number; readonly playerId: PlayerId }> = [];
  const debtSamples: Debt400PlayerYearSample[] = [];
  const tenderDecisions: BotTenderDecisionRecord[] = [];

  // Years 1..totalYears loop.
  const disconnectSchedule = options.disconnectSchedule ?? [];
  while (state.phase !== 'game_over') {
    if (state.heat > peakHeat) peakHeat = state.heat;
    if (state.heat > peakClosingHeat) peakClosingHeat = state.heat;

    // Apply any deterministic scheduled disconnect/reconnect events for this year.
    for (const ev of disconnectSchedule) {
      if (ev.year !== state.year) continue;
      dispatch({
        type: ev.action === 'disconnect' ? 'disconnect_player' : 'reconnect_player',
        playerId: ev.playerId,
      });
    }

    // Stage 1a: Secret election ballots (if election is open) -> resolve_election.
    if (state.electionPending && !state.electionResolved) {
      const electionPub = buildPublicState(state);
      const stagedBallots: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        const strategy = getActiveStrategyForSeat(pid);
        if (strategy === null) continue;
        const policy = getBotPolicy(strategy);
        const out = policy.chooseElectionBallot({
          strategy,
          publicState: electionPub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        stagedBallots.push(...out.commands);
      }
      for (const cmd of stagedBallots) {
        dispatch(cmd);
      }
      dispatch({ type: 'resolve_election' });
    }

    // Stage 1b: Mayor decrees (if sitting mayor exists).
    if (config.modules.politicsEnabled && state.activeTerm !== null) {
      const mayorId = state.activeTerm.mayorId;
      const strategy = getActiveStrategyForSeat(mayorId);
      if (strategy !== null) {
        const policy = getBotPolicy(strategy);
        const out = policy.chooseMayorDecrees({
          strategy,
          publicState: buildPublicState(state),
          privateState: buildPlayerPrivateState(state, mayorId),
          rng: rngByPlayer.get(mayorId)!,
        });
        rngByPlayer.set(mayorId, out.rng);
        for (const cmd of out.commands) {
          dispatch(cmd);
        }
      }
    }

    // Stage 2a: Veto window (if any pending vetoable public decrees exist).
    const hasPendingVeto = state.mayorDecrees.some(
      (d) => d.year === state.year && d.status === 'pending_veto',
    );
    if (config.modules.politicsEnabled && hasPendingVeto && !state.vetoWindowClosed) {
      const vetoPub = buildPublicState(state);
      const stagedVetoes: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        if (pid === state.activeTerm?.mayorId) continue;
        const strategy = getActiveStrategyForSeat(pid);
        if (strategy === null) continue;
        const policy = getBotPolicy(strategy);
        const out = policy.chooseVetoVotes({
          strategy,
          publicState: vetoPub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        stagedVetoes.push(...out.commands);
      }
      for (const cmd of stagedVetoes) {
        dispatch(cmd);
      }
      dispatch({ type: 'close_veto_window' });
    }

    // Stage 2b: Public Bank & antitrust liquidation auctions (if any open lots exist).
    const openBankLots = getBankLiquidationLots(state);
    const openAntiLots = state.antitrustForcedLots.filter(
      (l) => l.auctionYear === state.year && l.status === 'pending_auction',
    );
    if ((openBankLots.length > 0 || openAntiLots.length > 0) && !state.liquidationAuctionsClosed) {
      totalBankLotsAuctioned += openBankLots.length;
      const liqPub = buildPublicState(state);
      const stagedLiqBids: GameCommand[] = [];
      for (const pid of state.tieOrder) {
        const strategy = getActiveStrategyForSeat(pid);
        if (strategy === null) continue;
        const policy = getBotPolicy(strategy);
        const out = policy.chooseLiquidationBids({
          strategy,
          publicState: liqPub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        stagedLiqBids.push(...out.commands);
      }
      for (const cmd of stagedLiqBids) {
        dispatch(cmd);
      }
      dispatch({ type: 'close_liquidation_auctions' });
    }

    // Stage 2c: Main Phase 2 negotiation (banking, insurance, construction, covert actions, sealed bids).
    // Private commands (banking, insurance, construction, sealed bids, security, audit, strike) do not
    // alter PublicState; only public filings (antitrust, no_confidence) refresh PublicState mid-stage.
    let negPub = buildPublicState(state);
    for (const pid of state.tieOrder) {
      const strategy = getActiveStrategyForSeat(pid);
      if (strategy === null) continue;
      const policy = getBotPolicy(strategy);
      const out = policy.chooseNegotiationActions({
        strategy,
        publicState: negPub,
        privateState: buildPlayerPrivateState(state, pid),
        rng: rngByPlayer.get(pid)!,
        ...(options.botBehaviorFlags ? { botBehaviorFlags: options.botBehaviorFlags } : {}),
      });
      rngByPlayer.set(pid, out.rng);
      if (out.tenderDecision) {
        tenderDecisions.push(out.tenderDecision);
      }
      let publicStateChanged = false;
      for (const cmd of out.commands) {
        const ok = dispatch(cmd);
        if (
          ok &&
          cmd.type === 'submit_covert_action' &&
          (cmd.action.kind === 'antitrust' || cmd.action.kind === 'no_confidence')
        ) {
          publicStateChanged = true;
        }
      }
      if (publicStateChanged) {
        negPub = buildPublicState(state);
      }
    }

    // Stage 2c-ii (Wave 07 schema 1.2.0 only): Two-pass bilateral P2P / Priority Supply negotiation.
    if (usesWave07Year0Setup(config)) {
      for (let pass = 0; pass < 2; pass++) {
        const w7Pub = buildPublicState(state);
        for (const pid of state.tieOrder) {
          const strategy = getActiveStrategyForSeat(pid);
          if (strategy === null) continue;
          const policy = getBotPolicy(strategy);
          const out = policy.chooseWave07BilateralActions({
            strategy,
            publicState: w7Pub,
            privateState: buildPlayerPrivateState(state, pid),
            rng: rngByPlayer.get(pid)!,
          });
          rngByPlayer.set(pid, out.rng);
          for (const cmd of out.commands) {
            dispatch(cmd);
          }
        }
      }
    }

    // Stage 2d: Public voting on open no-confidence / antitrust motions.
    const hasOpenMotions =
      config.modules.politicsEnabled &&
      state.covertOrders.some(
        (o) =>
          o.year === state.year &&
          o.status === 'pending' &&
          (o.action.kind === 'no_confidence' || o.action.kind === 'antitrust'),
      );
    if (hasOpenMotions) {
      const motionPub = buildPublicState(state);
      const stagedVotes: GameCommand[] = [];
      for (const pid of state.playerOrder) {
        const strategy = getActiveStrategyForSeat(pid);
        if (strategy === null) continue;
        const policy = getBotPolicy(strategy);
        const out = policy.chooseMotionVotes({
          strategy,
          publicState: motionPub,
          privateState: buildPlayerPrivateState(state, pid),
          rng: rngByPlayer.get(pid)!,
        });
        rngByPlayer.set(pid, out.rng);
        stagedVotes.push(...out.commands);
      }
      for (const cmd of stagedVotes) {
        dispatch(cmd);
      }
    }

    // Stage 3: Annual settlement.
    const settledOk = dispatch({ type: 'settle_year' });
    if (!settledOk) {
      throw new Error(`settle_year failed in year ${state.year} (seed=${options.seed})`);
    }
    if (verifyInvariants) {
      assertStateInvariants(state);
    }

    // Record annual telemetry from authoritative annual report and year-end antitrust snapshot.
    const annual = state.lastAnnualSettlement!;
    if (annual.closingHeat > peakClosingHeat) peakClosingHeat = annual.closingHeat;
    if (annual.closingHeat > peakHeat) peakHeat = annual.closingHeat;
    if (annual.recessionTriggered) recessionsTriggered++;
    if (annual.wasRecession) recessionYears++;

    for (const pid of state.playerOrder) {
      const pr = getOwnValue(annual.players, pid)!;
      if (pr.rescueBorrowed > 0) {
        totalRescueLoans++;
        totalRescueAmount += pr.rescueBorrowed;
      }
      if (pr.liquidatedTiles.length > 0) {
        totalForcedLiquidationEvents++;
        totalForcedLiquidatedTiles += pr.liquidatedTiles.length;
      }
      if (pr.enteredChapter11) totalChapter11Entries++;
      if (pr.year12InsolventRetained) year12InsolventPlayers++;

      debtSamples.push({
        year: annual.year,
        playerId: pid,
        strategy: getOwnValue(strategyByPlayer, pid)!,
        openingBankDebt: pr.openingBankDebt,
        lockedBankDebt: pr.lockedBankDebt,
        interestDue: pr.interestDue,
        cashAfterInterest: pr.cashAfterInterest,
        creditAwarded: pr.creditAwarded,
      });
    }

    if (state.lastYearEndAntitrust !== null) {
      const hasNextYearFilingWindow = state.year <= config.years.totalYears - 2;
      for (const pid of state.playerOrder) {
        const st = getOwnValue(state.lastYearEndAntitrust.players, pid);
        if (!st) continue;
        if (st.qualifies) {
          antitrustQualifyingPlayerYears++;
          if (hasNextYearFilingWindow) {
            fileableQualifyingSlots.push({ year: state.year, playerId: pid });
          }
        }
        if (st.qualifiesByRevenue) antitrustQualifyingByRevenuePlayerYears++;
        if (st.qualifiesByDistrictControl) antitrustQualifyingByDistrictPlayerYears++;
      }
    }

    if (state.year === 4) {
      year4NetWorthRanks = rankPlayersByNetWorth(state);
    } else if (state.year === 6) {
      year6NetWorthRanks = rankPlayersByNetWorth(state);
    }

    if (state.phase === 'phase3_year_complete') {
      const advOk = dispatch({ type: 'advance_next_year' });
      if (!advOk) {
        throw new Error(`advance_next_year failed after year ${state.year} (seed=${options.seed})`);
      }
    }
  }

  let replayVerified = false;
  if (verifyReplay) {
    const bundle = deserializeReplayBundle(serializeReplayBundle(createReplayBundle(state)));
    const replayed = replayFromBundle(bundle, undefined, true);
    if (serializeGameState(replayed.finalState) !== serializeGameState(state)) {
      throw new Error(`Simulation replay mismatch on seed "${options.seed}"`);
    }
    replayVerified = true;
  }

  // Aggregate ledger-derived counters for insurance, Bank lots, politics, and antitrust.
  let totalInsurancePoliciesBought = 0;
  let totalInsurancePayouts = 0;
  let totalInsuranceCancelledAtLock = 0;
  let totalBankLotsSoldToPlayers = 0;
  let totalElections = 0;
  let specialElections = 0;
  let totalCampaignSpend = 0;
  const decreesEnactedByKind: Record<string, number> = {
    subsidy: 0,
    inspection: 0,
    stimulus: 0,
    rate_adjustment: 0,
    embezzlement: 0,
  };
  let totalDecreesVetoed = 0;
  let totalAuditsFiled = 0;
  let successfulAudits = 0;
  let auditMayorRemovals = 0;
  let cleanAudits = 0;
  let totalStrikesExecuted = 0;
  let totalStrikesBlocked = 0;
  let totalNoConfidencePassed = 0;
  let antitrustFilings = 0;
  let antitrustForcedSalesOrdered = 0;
  let antitrustLotsSoldToPlayers = 0;
  let antitrustLotsBoughtByBank = 0;
  const challengedInYear = new Set<string>();
  for (const rec of state.commandLog) {
    if (
      rec.command.type === 'submit_covert_action' &&
      rec.command.action.kind === 'antitrust'
    ) {
      challengedInYear.add(`${rec.year}:${rec.command.action.defendantId}`);
    }
  }

  for (const e of state.ledger) {
    switch (e.kind) {
      case 'heat_updated':
        if (typeof e.detail.openingHeat === 'number' && e.detail.openingHeat > peakHeat) {
          peakHeat = e.detail.openingHeat;
        }
        if (typeof e.detail.rawNextHeat === 'number' && e.detail.rawNextHeat > peakHeat) {
          peakHeat = e.detail.rawNextHeat;
        }
        if (typeof e.detail.closingHeat === 'number' && e.detail.closingHeat > peakClosingHeat) {
          peakClosingHeat = e.detail.closingHeat;
        }
        break;
      case 'insurance_purchased':
        totalInsurancePoliciesBought++;
        break;
      case 'insurance_payout':
        totalInsurancePayouts++;
        break;
      case 'insurance_cancelled_refund':
        totalInsuranceCancelledAtLock++;
        break;
      case 'liquidation_lot_won':
        if (e.step === 'phase2_liquidation_auction') {
          totalBankLotsSoldToPlayers++;
        }
        break;
      case 'election_resolved':
        totalElections++;
        if (e.detail.isSpecialTerm === true) specialElections++;
        if (typeof e.detail.totalCampaignReceipts === 'number') {
          totalCampaignSpend += e.detail.totalCampaignReceipts;
        }
        break;
      case 'mayor_decree_enacted':
        if (typeof e.detail.kind === 'string' && e.detail.kind !== 'stimulus') {
          decreesEnactedByKind[e.detail.kind] = (decreesEnactedByKind[e.detail.kind] ?? 0) + 1;
        }
        break;
      case 'decree_stimulus_paid':
        decreesEnactedByKind.stimulus = (decreesEnactedByKind.stimulus ?? 0) + 1;
        break;
      case 'mayor_embezzled':
        decreesEnactedByKind.embezzlement = (decreesEnactedByKind.embezzlement ?? 0) + 1;
        break;
      case 'mayor_decree_vetoed':
        totalDecreesVetoed++;
        break;
      case 'covert_order_submitted':
        if (e.detail.kind === 'audit') totalAuditsFiled++;
        if (e.detail.kind === 'antitrust') antitrustFilings++;
        break;
      case 'audit_reward_paid':
        successfulAudits++;
        break;
      case 'audit_mayor_removed':
        auditMayorRemovals++;
        break;
      case 'audit_clean':
        cleanAudits++;
        break;
      case 'strike_executed':
        totalStrikesExecuted++;
        break;
      case 'security_blocked_strike':
        totalStrikesBlocked++;
        break;
      case 'no_confidence_passed':
        totalNoConfidencePassed++;
        break;
      case 'antitrust_forced_sale_ordered':
        antitrustForcedSalesOrdered++;
        break;
      case 'antitrust_lot_settled':
        if (e.detail.soldTo === 'BANK') antitrustLotsBoughtByBank++;
        else antitrustLotsSoldToPlayers++;
        break;
      default:
        break;
    }
  }

  const antitrustFileableWindowPlayerYears = fileableQualifyingSlots.length;
  let antitrustFileableUnchallengedPlayerYears = 0;
  for (const slot of fileableQualifyingSlots) {
    if (!challengedInYear.has(`${slot.year + 1}:${slot.playerId}`)) {
      antitrustFileableUnchallengedPlayerYears++;
    }
  }

  const scoring = state.finalScoring!;
  const finalRankings = scoring.rankings.map((r) => {
    const p = getOwnValue(state.players, r.playerId)!;
    const draftPosition = state.draftOrder.indexOf(r.playerId);
    return {
      rank: r.rank,
      playerId: r.playerId,
      strategy: getOwnValue(strategyByPlayer, r.playerId)!,
      draftPosition,
      legacyScore: r.legacyScore,
      cash: p.cash,
      bankDebt: p.bankDebt,
      creditScore: p.creditScore,
      prestige: p.prestige,
      bankruptcyCount: p.bankruptcyCount,
      totalBankInterestPaid: p.totalBankInterestPaid,
      successfulAudits: p.successfulAudits,
      supremeLeaderQualified: p.supremeLeaderQualified,
      guardianCreditQualified:
        p.creditScore >= SCORING_CONSTANTS.guardianCreditTarget &&
        p.totalBankInterestPaid >= SCORING_CONSTANTS.guardianMinInterestPaid,
      insurancePayoutsReceived: p.insurancePayoutsReceived,
      liquidationLotsBought: p.liquidationLotsBought,
    };
  });

  if (verifyInvariants) {
    const playerSuccessfulAuditSum = finalRankings.reduce((acc, r) => acc + r.successfulAudits, 0);
    if (successfulAudits !== playerSuccessfulAuditSum) {
      throw new Error(
        `Audit reward reconciliation mismatch on seed "${options.seed}": rewards=${successfulAudits}, playerSum=${playerSuccessfulAuditSum}`,
      );
    }
    if (totalAuditsFiled !== cleanAudits + successfulAudits) {
      throw new Error(
        `Audit outcome reconciliation mismatch on seed "${options.seed}": filed=${totalAuditsFiled}, clean=${cleanAudits}, successful=${successfulAudits}`,
      );
    }
  }

  const winnerIds = finalRankings.filter((r) => r.rank === 1).map((r) => r.playerId);

  const telemetry: SimulatedGameTelemetry = {
    seed: options.seed,
    playerCount: options.seats.length,
    seatStrategies: strategyByPlayer,
    draftOrder: [...state.draftOrder],
    winnerIds,
    finalRankings,
    year4NetWorthRanks,
    year6NetWorthRanks,
    peakHeat,
    peakClosingHeat,
    endingHeat: state.heat,
    recessionsTriggered,
    recessionYears,
    year12CityEconomicRevenue: state.lastMarketReport?.cityEconomicRevenue ?? 0,
    endingActualCityBudget: state.actualCityBudget,
    totalCommandsAccepted,
    totalCommandsRejected,
    totalRescueLoans,
    totalRescueAmount,
    totalForcedLiquidationEvents,
    totalForcedLiquidatedTiles,
    totalChapter11Entries,
    year12InsolventPlayers,
    totalInsurancePoliciesBought,
    totalInsurancePayouts,
    totalInsuranceCancelledAtLock,
    totalBankLotsAuctioned,
    totalBankLotsSoldToPlayers,
    totalElections,
    specialElections,
    totalCampaignSpend,
    decreesEnactedByKind,
    totalDecreesVetoed,
    totalAuditsFiled,
    successfulAudits,
    auditMayorRemovals,
    cleanAudits,
    totalStrikesExecuted,
    totalStrikesBlocked,
    totalNoConfidencePassed,
    antitrustQualifyingPlayerYears,
    antitrustFileableWindowPlayerYears,
    antitrustFileableUnchallengedPlayerYears,
    antitrustQualifyingByRevenuePlayerYears,
    antitrustQualifyingByDistrictPlayerYears,
    antitrustFilings,
    antitrustForcedSalesOrdered,
    antitrustLotsSoldToPlayers,
    antitrustLotsBoughtByBank,
    debtSamples,
    tenderDecisions,
    replayVerified,
  };

  return { finalState: state, telemetry };
}

function roundMetric(val: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function medianOf(nums: readonly number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function buildSeatRosterForGame(
  gameIndex: number,
  playerCount: 4 | 5 | 6,
  strategyPool: readonly BotStrategyId[],
): readonly SimulatedSeatSpec[] {
  const poolLen = strategyPool.length;
  const seats: SimulatedSeatSpec[] = [];
  for (let i = 0; i < playerCount; i++) {
    // Cyclic offset across the strategy pool ensures balanced coverage across games and seats.
    const strat = strategyPool[(gameIndex + i) % poolLen]!;
    seats.push({
      playerId: `p${i + 1}`,
      name: `Bot ${i + 1} (${strat})`,
      strategy: strat,
    });
  }
  return seats;
}

export function aggregateBatchTelemetry(
  options: BatchSimulationOptions,
  config: GameConfig,
  strategyPool: readonly BotStrategyId[],
  games: readonly SimulatedGameTelemetry[],
): BatchSimulationReport {
  const gameCount = games.length;
  const firstSeed = `${options.seedPrefix}-0001`;
  const lastSeed = `${options.seedPrefix}-${String(gameCount).padStart(4, '0')}`;

  interface MutableStratAcc {
    gamesPlayed: number;
    weightedWins: number;
    outrightWins: number;
    top2: number;
    scores: number[];
    cashSum: number;
    debtSum: number;
    creditSum: number;
    prestigeSum: number;
    bankruptciesSum: number;
    guardianCreditCount: number;
    guardianAuditCount: number;
    supremeLeaderCount: number;
  }

  const stratMap = new Map<BotStrategyId, MutableStratAcc>();
  for (const s of strategyPool) {
    if (!stratMap.has(s)) {
      stratMap.set(s, {
        gamesPlayed: 0,
        weightedWins: 0,
        outrightWins: 0,
        top2: 0,
        scores: [],
        cashSum: 0,
        debtSum: 0,
        creditSum: 0,
        prestigeSum: 0,
        bankruptciesSum: 0,
        guardianCreditCount: 0,
        guardianAuditCount: 0,
        supremeLeaderCount: 0,
      });
    }
  }

  const seatAcc = Array.from({ length: options.playerCount }, (_, idx) => ({
    draftPosition: idx,
    gamesPlayed: 0,
    weightedWins: 0,
    scoreSum: 0,
  }));

  let winScoreSum = 0;
  let spreadSum = 0;
  let peakHeatSum = 0;
  let peakClosingHeatSum = 0;
  let endHeatSum = 0;
  let gamesWithRecession = 0;
  let totalRecessionsTriggered = 0;
  let minRecessionsPerGame = gameCount > 0 ? Infinity : 0;
  let maxRecessionsPerGame = 0;
  const recessionTriggerDistribution: Record<string, number> = {};
  let totalRecessionYears = 0;
  let year12RevSum = 0;
  let endBudgetSum = 0;
  let totalCommandsAccepted = 0;
  let totalCommandsRejected = 0;
  let replaySpotChecksPassed = 0;
  const replaySpotChecksTotal = Math.min(options.replaySpotCheckCount ?? 0, gameCount);

  // Comeback accumulators
  let year4LeaderWins = 0;
  let year4MiddleRankWins = 0;
  let year4BottomHalfWins = 0;
  let year4StrictBottomHalfWins = 0;
  let year4LastPlaceWins = 0;
  let year4BottomHalfTop2Games = 0;
  let year4StrictBottomHalfTop2Games = 0;
  let year6BottomHalfWins = 0;
  let year6StrictBottomHalfWins = 0;
  const year4WinnerRankCounts = new Array<number>(options.playerCount).fill(0);
  const year6WinnerRankCounts = new Array<number>(options.playerCount).fill(0);
  let absRankShiftSum = 0;
  let absRankShiftCount = 0;

  // Liquidation accumulators
  let gamesWithForcedLiquidation = 0;
  let totalForcedLiquidationEvents = 0;
  let totalForcedLiquidatedTiles = 0;
  let totalRescueLoans = 0;
  let totalRescueAmount = 0;
  let gamesWithChapter11 = 0;
  let totalChapter11Entries = 0;
  let chapter11Top2Finishes = 0;
  let year12InsolventPlayers = 0;
  let totalBankLotsAuctioned = 0;
  let totalBankLotsSoldToPlayers = 0;
  let totalInsurancePoliciesBought = 0;
  let totalInsurancePayouts = 0;
  let totalInsuranceCancelledAtLock = 0;

  // Debt near $400 accumulators
  let totalPlayerYears = 0;
  let playerYearsWithAnyDebt = 0;
  let openingGe400AndLockedGe400 = 0;
  let openingGe400AndLockedGe400Awarded = 0;
  let openingGe400AndLocked1To399 = 0;
  let openingGe400AndLocked1To399Awarded = 0;
  let openingGe400AndLocked1To50 = 0;
  let openingGe400AndLocked1To50Awarded = 0;
  let openingGe400AndLockedZero = 0;
  let openingZeroAndLockedGe400 = 0;
  let lockedBand350To399 = 0;
  let lockedBand350To399Awarded = 0;
  let lockedBand400To450 = 0;
  let lockedBand400To450Awarded = 0;
  let year12Retained1To399From400 = 0;
  let year12Retained1To399Awarded = 0;
  let totalCreditAwardsGranted = 0;
  let playersReachingCredit850 = 0;
  let guardianCreditQualifiedPlayers = 0;

  // Politics & Antitrust accumulators
  let totalElections = 0;
  let specialElections = 0;
  let totalCampaignSpend = 0;
  const decreesEnactedByKind: Record<string, number> = {
    subsidy: 0,
    inspection: 0,
    stimulus: 0,
    rate_adjustment: 0,
    embezzlement: 0,
  };
  let totalDecreesVetoed = 0;
  let totalAuditsFiled = 0;
  let successfulAudits = 0;
  let auditMayorRemovals = 0;
  let cleanAudits = 0;
  let totalStrikesExecuted = 0;
  let totalStrikesBlocked = 0;
  let totalNoConfidencePassed = 0;
  let antitrustQualifyingPlayerYears = 0;
  let antitrustFileableWindowPlayerYears = 0;
  let antitrustFileableUnchallengedPlayerYears = 0;
  let antitrustQualifyingByRevenuePlayerYears = 0;
  let antitrustQualifyingByDistrictPlayerYears = 0;
  let antitrustFilings = 0;
  let antitrustForcedSalesOrdered = 0;
  let antitrustLotsSoldToPlayers = 0;
  let antitrustLotsBoughtByBank = 0;
  let supremeLeaderAwards = 0;

  const bottomHalfThreshold = Math.floor(options.playerCount / 2);
  const strictBottomHalfThreshold = Math.ceil(options.playerCount / 2);
  const middleRank = options.playerCount % 2 === 1 ? Math.ceil(options.playerCount / 2) : null;

  for (const g of games) {
    if (g.replayVerified) replaySpotChecksPassed++;
    const topScore = g.finalRankings[0]!.legacyScore;
    const bottomScore = g.finalRankings[g.finalRankings.length - 1]!.legacyScore;
    winScoreSum += topScore;
    spreadSum += topScore - bottomScore;
    peakHeatSum += g.peakHeat;
    peakClosingHeatSum += g.peakClosingHeat;
    endHeatSum += g.endingHeat;
    if (g.recessionsTriggered > 0) gamesWithRecession++;
    totalRecessionsTriggered += g.recessionsTriggered;
    if (g.recessionsTriggered < minRecessionsPerGame) minRecessionsPerGame = g.recessionsTriggered;
    if (g.recessionsTriggered > maxRecessionsPerGame) maxRecessionsPerGame = g.recessionsTriggered;
    const trigKey = String(g.recessionsTriggered);
    recessionTriggerDistribution[trigKey] = (recessionTriggerDistribution[trigKey] ?? 0) + 1;
    totalRecessionYears += g.recessionYears;
    year12RevSum += g.year12CityEconomicRevenue;
    endBudgetSum += g.endingActualCityBudget;
    totalCommandsAccepted += g.totalCommandsAccepted;
    totalCommandsRejected += g.totalCommandsRejected;

    if (g.totalForcedLiquidationEvents > 0) gamesWithForcedLiquidation++;
    totalForcedLiquidationEvents += g.totalForcedLiquidationEvents;
    totalForcedLiquidatedTiles += g.totalForcedLiquidatedTiles;
    totalRescueLoans += g.totalRescueLoans;
    totalRescueAmount += g.totalRescueAmount;
    if (g.totalChapter11Entries > 0) gamesWithChapter11++;
    totalChapter11Entries += g.totalChapter11Entries;
    year12InsolventPlayers += g.year12InsolventPlayers;
    totalBankLotsAuctioned += g.totalBankLotsAuctioned;
    totalBankLotsSoldToPlayers += g.totalBankLotsSoldToPlayers;
    totalInsurancePoliciesBought += g.totalInsurancePoliciesBought;
    totalInsurancePayouts += g.totalInsurancePayouts;
    totalInsuranceCancelledAtLock += g.totalInsuranceCancelledAtLock;

    totalElections += g.totalElections;
    specialElections += g.specialElections;
    totalCampaignSpend += g.totalCampaignSpend;
    for (const [k, v] of Object.entries(g.decreesEnactedByKind)) {
      decreesEnactedByKind[k] = (decreesEnactedByKind[k] ?? 0) + v;
    }
    totalDecreesVetoed += g.totalDecreesVetoed;
    totalAuditsFiled += g.totalAuditsFiled;
    successfulAudits += g.successfulAudits;
    auditMayorRemovals += g.auditMayorRemovals;
    cleanAudits += g.cleanAudits;
    totalStrikesExecuted += g.totalStrikesExecuted;
    totalStrikesBlocked += g.totalStrikesBlocked;
    totalNoConfidencePassed += g.totalNoConfidencePassed;
    antitrustQualifyingPlayerYears += g.antitrustQualifyingPlayerYears;
    antitrustFileableWindowPlayerYears += g.antitrustFileableWindowPlayerYears;
    antitrustFileableUnchallengedPlayerYears += g.antitrustFileableUnchallengedPlayerYears;
    antitrustQualifyingByRevenuePlayerYears += g.antitrustQualifyingByRevenuePlayerYears;
    antitrustQualifyingByDistrictPlayerYears += g.antitrustQualifyingByDistrictPlayerYears;
    antitrustFilings += g.antitrustFilings;
    antitrustForcedSalesOrdered += g.antitrustForcedSalesOrdered;
    antitrustLotsSoldToPlayers += g.antitrustLotsSoldToPlayers;
    antitrustLotsBoughtByBank += g.antitrustLotsBoughtByBank;

    const winnerShare = g.winnerIds.length > 0 ? 1 / g.winnerIds.length : 0;
    let gameHasY4BottomTop2 = false;
    let gameHasY4StrictBottomTop2 = false;

    for (const r of g.finalRankings) {
      const acc = stratMap.get(r.strategy)!;
      acc.gamesPlayed++;
      if (r.rank === 1) {
        acc.weightedWins += winnerShare;
        if (g.winnerIds.length === 1) acc.outrightWins++;
      }
      if (r.rank <= 2) acc.top2++;
      acc.scores.push(r.legacyScore);
      acc.cashSum += r.cash;
      acc.debtSum += r.bankDebt;
      acc.creditSum += r.creditScore;
      acc.prestigeSum += r.prestige;
      acc.bankruptciesSum += r.bankruptcyCount;
      if (r.guardianCreditQualified) {
        acc.guardianCreditCount++;
        guardianCreditQualifiedPlayers++;
      }
      if (r.successfulAudits >= 1) acc.guardianAuditCount++;
      if (r.supremeLeaderQualified) {
        acc.supremeLeaderCount++;
        supremeLeaderAwards++;
      }
      if (r.creditScore >= config.players.maxCreditScore) {
        playersReachingCredit850++;
      }
      if (r.bankruptcyCount > 0 && r.rank <= 2) {
        chapter11Top2Finishes++;
      }

      const seat = seatAcc[r.draftPosition]!;
      seat.gamesPlayed++;
      seat.scoreSum += r.legacyScore;
      if (r.rank === 1) seat.weightedWins += winnerShare;

      const y4Rank = getOwnValue(g.year4NetWorthRanks, r.playerId);
      const y6Rank = getOwnValue(g.year6NetWorthRanks, r.playerId);
      if (y4Rank !== undefined) {
        absRankShiftSum += Math.abs(y4Rank - r.rank);
        absRankShiftCount++;
        if (r.rank === 1) {
          if (y4Rank >= 1 && y4Rank <= options.playerCount) {
            year4WinnerRankCounts[y4Rank - 1] = (year4WinnerRankCounts[y4Rank - 1] ?? 0) + winnerShare;
          }
          if (y4Rank === 1) year4LeaderWins += winnerShare;
          if (middleRank !== null && y4Rank === middleRank) year4MiddleRankWins += winnerShare;
          if (y4Rank > bottomHalfThreshold) year4BottomHalfWins += winnerShare;
          if (y4Rank > strictBottomHalfThreshold) year4StrictBottomHalfWins += winnerShare;
          if (y4Rank === g.playerCount) year4LastPlaceWins += winnerShare;
        }
        if (y4Rank > bottomHalfThreshold && r.rank <= 2) {
          gameHasY4BottomTop2 = true;
        }
        if (y4Rank > strictBottomHalfThreshold && r.rank <= 2) {
          gameHasY4StrictBottomTop2 = true;
        }
      }
      if (y6Rank !== undefined && r.rank === 1) {
        if (y6Rank >= 1 && y6Rank <= options.playerCount) {
          year6WinnerRankCounts[y6Rank - 1] = (year6WinnerRankCounts[y6Rank - 1] ?? 0) + winnerShare;
        }
        if (y6Rank > bottomHalfThreshold) year6BottomHalfWins += winnerShare;
        if (y6Rank > strictBottomHalfThreshold) year6StrictBottomHalfWins += winnerShare;
      }
    }
    if (gameHasY4BottomTop2) year4BottomHalfTop2Games++;
    if (gameHasY4StrictBottomTop2) year4StrictBottomHalfTop2Games++;

    for (const d of g.debtSamples) {
      totalPlayerYears++;
      if (d.openingBankDebt > 0 || d.lockedBankDebt > 0) playerYearsWithAnyDebt++;
      if (d.creditAwarded > 0) totalCreditAwardsGranted++;
      if (d.openingBankDebt >= 400 && d.lockedBankDebt >= 400) {
        openingGe400AndLockedGe400++;
        if (d.creditAwarded > 0) openingGe400AndLockedGe400Awarded++;
      } else if (d.openingBankDebt >= 400 && d.lockedBankDebt > 0 && d.lockedBankDebt < 400) {
        openingGe400AndLocked1To399++;
        if (d.creditAwarded > 0) openingGe400AndLocked1To399Awarded++;
        if (d.lockedBankDebt <= 50) {
          openingGe400AndLocked1To50++;
          if (d.creditAwarded > 0) openingGe400AndLocked1To50Awarded++;
        }
        if (d.year === config.years.totalYears) {
          year12Retained1To399From400++;
          if (d.creditAwarded > 0) year12Retained1To399Awarded++;
        }
      } else if (d.openingBankDebt >= 400 && d.lockedBankDebt === 0) {
        openingGe400AndLockedZero++;
      } else if (d.openingBankDebt === 0 && d.lockedBankDebt >= 400) {
        openingZeroAndLockedGe400++;
      }

      if (d.lockedBankDebt >= 350 && d.lockedBankDebt <= 399) {
        lockedBand350To399++;
        if (d.creditAwarded > 0) lockedBand350To399Awarded++;
      } else if (d.lockedBankDebt >= 400 && d.lockedBankDebt <= 450) {
        lockedBand400To450++;
        if (d.creditAwarded > 0) lockedBand400To450Awarded++;
      }
    }
  }

  const strategies: StrategyAggregateStats[] = [...stratMap.entries()].map(([strategy, acc]) => {
    const gp = Math.max(1, acc.gamesPlayed);
    const scoreSum = acc.scores.reduce((a, b) => a + b, 0);
    return {
      strategy,
      gamesPlayed: acc.gamesPlayed,
      weightedWins: roundMetric(acc.weightedWins, 3),
      outrightWins: acc.outrightWins,
      winRate: roundMetric(acc.weightedWins / gp),
      top2Rate: roundMetric(acc.top2 / gp),
      avgLegacyScore: roundMetric(scoreSum / gp, 2),
      medianLegacyScore: roundMetric(medianOf(acc.scores), 2),
      minLegacyScore: acc.scores.length > 0 ? Math.min(...acc.scores) : 0,
      maxLegacyScore: acc.scores.length > 0 ? Math.max(...acc.scores) : 0,
      avgEndingCash: roundMetric(acc.cashSum / gp, 2),
      avgEndingDebt: roundMetric(acc.debtSum / gp, 2),
      avgEndingCredit: roundMetric(acc.creditSum / gp, 2),
      avgPrestige: roundMetric(acc.prestigeSum / gp, 2),
      avgBankruptcies: roundMetric(acc.bankruptciesSum / gp, 4),
      guardianCreditRate: roundMetric(acc.guardianCreditCount / gp),
      guardianAuditRate: roundMetric(acc.guardianAuditCount / gp),
      supremeLeaderRate: roundMetric(acc.supremeLeaderCount / gp),
    };
  });

  const seatPositions: SeatPositionStats[] = seatAcc.map((s) => ({
    draftPosition: s.draftPosition,
    gamesPlayed: s.gamesPlayed,
    weightedWins: roundMetric(s.weightedWins, 3),
    winRate: roundMetric(s.weightedWins / Math.max(1, s.gamesPlayed)),
    avgLegacyScore: roundMetric(s.scoreSum / Math.max(1, s.gamesPlayed), 2),
  }));

  const denomGames = Math.max(1, gameCount);
  const bottomHalfRanksLabel =
    middleRank !== null
      ? `ranks ${bottomHalfThreshold + 1}-${options.playerCount} (includes middle rank ${middleRank})`
      : `ranks ${bottomHalfThreshold + 1}-${options.playerCount}`;
  const strictBottomHalfRanksLabel =
    middleRank !== null
      ? `ranks ${strictBottomHalfThreshold + 1}-${options.playerCount} (excludes middle rank ${middleRank})`
      : `ranks ${strictBottomHalfThreshold + 1}-${options.playerCount}`;

  const comebacks: ComebackStats = {
    gamesEvaluated: gameCount,
    bottomHalfRanksLabel,
    strictBottomHalfRanksLabel,
    year4LeaderWinRate: roundMetric(year4LeaderWins / denomGames),
    year4MiddleRankWinRate: roundMetric(year4MiddleRankWins / denomGames),
    year4BottomHalfWinRate: roundMetric(year4BottomHalfWins / denomGames),
    year4StrictBottomHalfWinRate: roundMetric(year4StrictBottomHalfWins / denomGames),
    year4LastPlaceWinRate: roundMetric(year4LastPlaceWins / denomGames),
    year4BottomHalfTop2Rate: roundMetric(year4BottomHalfTop2Games / denomGames),
    year4StrictBottomHalfTop2Rate: roundMetric(year4StrictBottomHalfTop2Games / denomGames),
    year6BottomHalfWinRate: roundMetric(year6BottomHalfWins / denomGames),
    year6StrictBottomHalfWinRate: roundMetric(year6StrictBottomHalfWins / denomGames),
    year4WinnerRankCounts: year4WinnerRankCounts.map((c) => roundMetric(c, 3)),
    year6WinnerRankCounts: year6WinnerRankCounts.map((c) => roundMetric(c, 3)),
    avgAbsRankShiftYear4ToEnd: roundMetric(absRankShiftSum / Math.max(1, absRankShiftCount), 3),
  };

  const liquidation: LiquidationStats = {
    gamesWithForcedLiquidation,
    forcedLiquidationGameRate: roundMetric(gamesWithForcedLiquidation / denomGames),
    totalForcedLiquidationEvents,
    totalForcedLiquidatedTiles,
    totalRescueLoans,
    totalRescueAmount,
    gamesWithChapter11,
    chapter11GameRate: roundMetric(gamesWithChapter11 / denomGames),
    totalChapter11Entries,
    chapter11Top2Finishes,
    year12InsolventPlayers,
    totalBankLotsAuctioned,
    totalBankLotsSoldToPlayers,
    totalInsurancePoliciesBought,
    totalInsurancePayouts,
    totalInsuranceCancelledAtLock,
  };

  const debt400: Debt400Stats = {
    totalPlayerYears,
    playerYearsWithAnyDebt,
    openingGe400AndLockedGe400,
    openingGe400AndLockedGe400Awarded,
    openingGe400AndLocked1To399,
    openingGe400AndLocked1To399Awarded,
    openingGe400AndLocked1To50,
    openingGe400AndLocked1To50Awarded,
    openingGe400AndLockedZero,
    openingZeroAndLockedGe400,
    lockedBand350To399,
    lockedBand350To399Awarded,
    lockedBand400To450,
    lockedBand400To450Awarded,
    year12Retained1To399From400,
    year12Retained1To399Awarded,
    totalCreditAwardsGranted,
    playersReachingCredit850,
    guardianCreditQualifiedPlayers,
  };

  const politicsAntitrust: PoliticsAntitrustStats = {
    totalElections,
    specialElections,
    totalCampaignSpend,
    decreesEnactedByKind,
    totalDecreesVetoed,
    totalAuditsFiled,
    successfulAudits,
    auditMayorRemovals,
    cleanAudits,
    totalStrikesExecuted,
    totalStrikesBlocked,
    totalNoConfidencePassed,
    antitrustQualifyingPlayerYears,
    antitrustFileableWindowPlayerYears,
    antitrustFileableUnchallengedPlayerYears,
    antitrustQualifyingByRevenuePlayerYears,
    antitrustQualifyingByDistrictPlayerYears,
    antitrustFilings,
    antitrustForcedSalesOrdered,
    antitrustLotsSoldToPlayers,
    antitrustLotsBoughtByBank,
    supremeLeaderAwards,
  };

  return {
    label: options.label,
    seedPrefix: options.seedPrefix,
    firstSeed,
    lastSeed,
    gameCount,
    playerCount: options.playerCount,
    configVersion: config.configVersion,
    gddVersion: config.gddVersion,
    rules: { ...config.rules },
    modules: { ...config.modules },
    strategyPool: [...strategyPool],
    avgWinningScore: roundMetric(winScoreSum / denomGames, 2),
    avgScoreSpread: roundMetric(spreadSum / denomGames, 2),
    avgPeakHeat: peakHeatSum / denomGames,
    avgPeakClosingHeat: roundMetric(peakClosingHeatSum / denomGames, 2),
    avgEndingHeat: roundMetric(endHeatSum / denomGames, 2),
    recessionGameRate: roundMetric(gamesWithRecession / denomGames),
    totalRecessionsTriggered,
    minRecessionsPerGame,
    maxRecessionsPerGame,
    recessionTriggerDistribution,
    avgRecessionYearsPerGame: roundMetric(totalRecessionYears / denomGames, 3),
    avgYear12CityRevenue: roundMetric(year12RevSum / denomGames, 2),
    avgEndingCityBudget: roundMetric(endBudgetSum / denomGames, 2),
    totalCommandsAccepted,
    totalCommandsRejected,
    replaySpotChecksPassed,
    replaySpotChecksTotal,
    strategies,
    seatPositions,
    comebacks,
    liquidation,
    debt400,
    politicsAntitrust,
  };
}

/**
 * Runs a deterministic Monte Carlo batch of full 12-year games using the real engine.
 */
export function runBatchSimulation(
  options: BatchSimulationOptions,
): {
  readonly report: BatchSimulationReport;
  readonly games: readonly SimulatedGameTelemetry[];
  readonly firstFinalState: GameState;
} {
  if (!Number.isSafeInteger(options.gameCount) || options.gameCount <= 0) {
    throw new RangeError(`gameCount must be a positive safe integer, got ${String(options.gameCount)}`);
  }
  const config = validateConfig(options.config ?? DEFAULT_CONFIG);
  const strategyPool =
    options.strategyPool && options.strategyPool.length > 0
      ? options.strategyPool
      : ALL_BOT_STRATEGIES;
  const verifyInvariants = options.verifyInvariants ?? true;
  const replaySpotCheckCount = options.replaySpotCheckCount ?? 0;

  const games: SimulatedGameTelemetry[] = [];
  let firstFinalState: GameState | null = null;
  for (let i = 0; i < options.gameCount; i++) {
    const seed = `${options.seedPrefix}-${String(i + 1).padStart(4, '0')}`;
    const seats = buildSeatRosterForGame(i, options.playerCount, strategyPool);
    const result = runSimulatedGame({
      seed,
      config,
      seats,
      verifyInvariants,
      verifyReplay: i < replaySpotCheckCount,
    });
    if (i === 0) firstFinalState = result.finalState;
    games.push(result.telemetry);
  }

  const report = aggregateBatchTelemetry(options, config, strategyPool, games);
  return { report, games, firstFinalState: firstFinalState! };
}
