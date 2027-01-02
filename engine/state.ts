import { DEFAULT_CONFIG, isMunicipalTendersEnabled, validateConfig } from './config.ts';
import { drawAnnualEvent } from './events.ts';
import {
  buildInitialTiles,
  computeTileAttraction,
  computeTileBookValue,
  isTileOwned,
  recomputeAllAttractions,
} from './map.ts';
import {
  addRational,
  assertNonNegativeSafeInteger,
  assertPositiveSafeInteger,
  assertSafeInteger,
  floorRational,
  rational,
  serializeExactJson,
  subRational,
  toSafeNumber,
} from './math.ts';
import { createRngState, shuffleDeterministic } from './rng.ts';
import {
  BANK_BUCKET_KEY,
  RESERVED_PLAYER_IDS,
  getLockedAntitrustSharesOnTile,
  getOwnValue,
  getPlayerActiveP2PDebt,
  getPlayerActiveP2PReceivables,
  getPlayerShares,
  getPlayerTileBookValueRatio,
  getPledgedSharesOnTile,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import type {
  ActivePolicyEffects,
  BuildContractAuthorization,
  BuildingState,
  BuildingType,
  CeoDelegation,
  CoInvestorApproval,
  CommandResult,
  EscrowHold,
  EventId,
  GameConfig,
  GameState,
  LedgerEntry,
  LedgerEntryKind,
  MacroState,
  ObjectiveId,
  PlayerId,
  PlayerInput,
  PlayerState,
  Rational,
  RoleId,
  TileState,
  YearStartPlayerSnapshot,
  YearStartSnapshot,
} from './types.ts';

const ALL_ROLES_INIT: readonly RoleId[] = Object.freeze([
  'banker',
  'politician',
  'builder',
  'shark',
  'media_mogul',
  'infrastructure_king',
]);

const RECESSION_TRIGGER_HEAT = 90;
const RECESSION_RESET_HEAT = 15;
const RECESSION_EXIT_HEAT = 35;

export const EMPTY_POLICY_EFFECTS: ActivePolicyEffects = Object.freeze({
  subsidyTarget: null,
  inspectionTarget: null,
  rateAdjustmentPct: 0,
  stimulusActualPayout: 0,
  qualifyingStimulusInRecession: false,
});

export function isRegularElectionYear(year: number): boolean {
  return year === 4 || year === 7 || year === 10;
}

export function deriveMacroState(heat: number, isRecession: boolean): MacroState {
  if (isRecession) return 'recession';
  if (heat < 40) return 'recovery';
  if (heat < 70) return 'boom';
  if (heat < RECESSION_TRIGGER_HEAT) return 'overheat';
  return 'recession';
}

function normalizeOpeningMacro(initialHeat: number): {
  readonly heat: number;
  readonly isRecession: boolean;
  readonly macroState: MacroState;
} {
  if (initialHeat >= RECESSION_TRIGGER_HEAT) {
    return {
      heat: RECESSION_RESET_HEAT,
      isRecession: true,
      macroState: 'recession',
    };
  }
  return {
    heat: initialHeat,
    isRecession: false,
    macroState: deriveMacroState(initialHeat, false),
  };
}

export function getFreeCash(player: PlayerState): number {
  return player.cash - player.lockedCash;
}

export function rotateTieOrderLeft(tieOrder: readonly PlayerId[]): readonly PlayerId[] {
  if (tieOrder.length <= 1) return [...tieOrder];
  return [...tieOrder.slice(1), tieOrder[0]!];
}

export function computePlayerNetWorth(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): { readonly exact: Rational; readonly floor: number } {
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  // Per GDD Section 6: cash (including unspent holds) + share Book values + valid P2P receivables - outstanding debt
  let total = rational(player.cash, 1);
  for (const tile of state.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const shares = getPlayerShares(tile, playerId);
    if (shares <= 0) continue;
    const book = computeTileBookValue(tile, config);
    total = addRational(total, getPlayerTileBookValueRatio(tile, playerId, book));
  }
  const p2pReceivables = getPlayerActiveP2PReceivables(state, playerId);
  const p2pDebt = getPlayerActiveP2PDebt(state, playerId);
  if (p2pReceivables > 0) {
    total = addRational(total, rational(p2pReceivables, 1));
  }
  total = subRational(total, rational(player.bankDebt + p2pDebt, 1));
  return {
    exact: total,
    floor: toSafeNumber(floorRational(total), `netWorthFloor(${playerId})`),
  };
}

export function captureYearStartSnapshot(
  state: GameState,
  config: GameConfig,
): YearStartSnapshot {
  const playersSnap: Record<PlayerId, YearStartPlayerSnapshot> = {};
  for (const playerId of state.playerOrder) {
    const player = state.players[playerId]!;
    const nw = computePlayerNetWorth(state, playerId, config);
    playersSnap[playerId] = {
      playerId,
      netWorth: nw.exact,
      netWorthFloor: nw.floor,
      creditScore: player.creditScore,
      bankDebt: player.bankDebt,
    };
  }
  return {
    year: state.year,
    tieOrder: [...state.tieOrder],
    players: playersSnap,
  };
}

export interface AppendLedgerInput {
  readonly step: string;
  readonly kind: LedgerEntryKind;
  readonly playerId?: PlayerId | null;
  readonly tileIndex?: number | null;
  readonly cashDelta?: number;
  readonly lockedCashDelta?: number;
  readonly apDelta?: number;
  readonly sharesDelta?: number;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export function appendLedger(
  state: GameState,
  input: AppendLedgerInput,
): { readonly state: GameState; readonly entry: LedgerEntry } {
  const normZero = (n: number): number => (n === 0 ? 0 : n);
  const playerId = input.playerId ?? null;
  const player = playerId !== null ? (getOwnValue(state.players, playerId) ?? null) : null;
  const entry: LedgerEntry = {
    id: state.nextLedgerId,
    year: state.year,
    phase: state.phase,
    step: input.step,
    kind: input.kind,
    playerId,
    tileIndex: input.tileIndex ?? null,
    cashDelta: normZero(input.cashDelta ?? 0),
    lockedCashDelta: normZero(input.lockedCashDelta ?? 0),
    apDelta: normZero(input.apDelta ?? 0),
    sharesDelta: normZero(input.sharesDelta ?? 0),
    cashAfter: player ? normZero(player.cash) : null,
    lockedCashAfter: player ? normZero(player.lockedCash) : null,
    freeCashAfter: player ? normZero(getFreeCash(player)) : null,
    detail: input.detail ?? {},
  };
  return {
    state: {
      ...state,
      nextLedgerId: state.nextLedgerId + 1,
      ledger: [...state.ledger, entry],
    },
    entry,
  };
}

export function updatePlayer(
  state: GameState,
  playerId: PlayerId,
  updater: (player: PlayerState) => PlayerState,
): GameState {
  const current = getOwnValue(state.players, playerId);
  if (!current) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  return {
    ...state,
    players: {
      ...state.players,
      [playerId]: updater(current),
    },
  };
}

export function updateTile(
  state: GameState,
  tileIndex: number,
  updater: (tile: TileState) => TileState,
): GameState {
  const current = state.tiles[tileIndex];
  if (!current) {
    throw new RangeError(`Invalid tileIndex: ${tileIndex}`);
  }
  const nextTiles = [...state.tiles];
  nextTiles[tileIndex] = updater(current);
  return {
    ...state,
    tiles: nextTiles,
  };
}

export function lockEscrow(
  state: GameState,
  params: {
    readonly playerId: PlayerId;
    readonly amount: number;
    readonly purpose: EscrowHold['purpose'];
    readonly orderId: string;
    readonly step: string;
  },
): { readonly state: GameState; readonly holdId: string; readonly entry: LedgerEntry } {
  assertNonNegativeSafeInteger(params.amount, 'escrow lock amount');
  const pIdx = state.playerOrder.indexOf(params.playerId);
  const sameOrderPlayerCount = state.escrowHolds.filter(
    (h) => h.orderId === params.orderId && h.playerId === params.playerId,
  ).length;
  const holdId = `hold-${params.orderId}-p${pIdx}-${sameOrderPlayerCount + 1}`;
  const hold: EscrowHold = {
    id: holdId,
    playerId: params.playerId,
    amount: params.amount,
    purpose: params.purpose,
    orderId: params.orderId,
    year: state.year,
  };
  let next = updatePlayer(state, params.playerId, (p) => ({
    ...p,
    lockedCash: p.lockedCash + params.amount,
  }));
  next = {
    ...next,
    escrowHolds: [...next.escrowHolds, hold],
  };
  const appended = appendLedger(next, {
    step: params.step,
    kind: 'escrow_locked',
    playerId: params.playerId,
    lockedCashDelta: params.amount,
    detail: { holdId, purpose: params.purpose, orderId: params.orderId },
  });
  return { state: appended.state, holdId, entry: appended.entry };
}

export function releaseEscrow(
  state: GameState,
  holdId: string,
  step: string,
  reason: string,
): { readonly state: GameState; readonly releasedAmount: number; readonly entry: LedgerEntry } {
  const hold = state.escrowHolds.find((h) => h.id === holdId);
  if (!hold) {
    throw new Error(`Escrow hold not found: ${holdId}`);
  }
  let next = updatePlayer(state, hold.playerId, (p) => ({
    ...p,
    lockedCash: p.lockedCash - hold.amount,
  }));
  next = {
    ...next,
    escrowHolds: next.escrowHolds.filter((h) => h.id !== holdId),
  };
  const appended = appendLedger(next, {
    step,
    kind: 'escrow_released',
    playerId: hold.playerId,
    lockedCashDelta: -hold.amount,
    detail: { holdId, orderId: hold.orderId, purpose: hold.purpose, reason },
  });
  return { state: appended.state, releasedAmount: hold.amount, entry: appended.entry };
}

export interface CreateGameInput {
  readonly seed: string;
  readonly players: readonly PlayerInput[];
  readonly config?: GameConfig;
}

export function resolveBoundConfig(
  state: GameState,
  providedConfig?: GameConfig,
): { readonly ok: true; readonly config: GameConfig } | { readonly ok: false; readonly code: string; readonly message: string } {
  const bound = state.config;
  if (providedConfig === undefined) {
    return { ok: true, config: bound };
  }
  let validated: GameConfig;
  try {
    validated = validateConfig(providedConfig);
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: err instanceof Error ? err.message : String(err),
    };
  }
  if (validated.configVersion !== state.configVersion) {
    return {
      ok: false,
      code: 'CONFIG_VERSION_MISMATCH',
      message: `Config version mismatch: command supplied "${validated.configVersion}", game state is bound to "${state.configVersion}"`,
    };
  }
  if (validated.gddVersion !== state.gddVersion) {
    return {
      ok: false,
      code: 'GDD_VERSION_MISMATCH',
      message: `GDD version mismatch: command supplied "${validated.gddVersion}", game state is bound to "${state.gddVersion}"`,
    };
  }
  if (serializeExactJson(validated) !== serializeExactJson(bound)) {
    return {
      ok: false,
      code: 'CONFIG_MISMATCH',
      message: 'Provided configuration differs from the configuration bound to this game state',
    };
  }
  return { ok: true, config: bound };
}

export function createGame(input: CreateGameInput): GameState {
  // Always validate and detach a fresh config copy bound to this game instance.
  const config = validateConfig(input.config ?? DEFAULT_CONFIG);

  if (typeof input.seed !== 'string' || input.seed.trim().length === 0) {
    throw new RangeError('Game seed must be a non-empty string');
  }
  if (
    input.players.length < config.players.minPlayers ||
    input.players.length > config.players.maxPlayers
  ) {
    throw new RangeError(
      `Player count must be between ${config.players.minPlayers} and ${config.players.maxPlayers}, got ${input.players.length}`,
    );
  }

  const seenIds = new Set<PlayerId>();
  const playerOrder: PlayerId[] = [];
  const players: Record<PlayerId, PlayerState> = {};

  for (const p of input.players) {
    if (typeof p.id !== 'string' || p.id.trim().length === 0) {
      throw new RangeError('Player id must be a non-empty string');
    }
    if (p.id === BANK_BUCKET_KEY) {
      throw new RangeError(`Player id "${BANK_BUCKET_KEY}" is reserved for the Bank`);
    }
    if (RESERVED_PLAYER_IDS.includes(p.id)) {
      throw new RangeError(`Player id "${p.id}" is reserved and cannot be registered`);
    }
    if (typeof p.name !== 'string' || p.name.trim().length === 0) {
      throw new RangeError(`Player name for "${p.id}" must be a non-empty string`);
    }
    if (seenIds.has(p.id)) {
      throw new RangeError(`Duplicate player id: "${p.id}"`);
    }
    seenIds.add(p.id);
    playerOrder.push(p.id);
    players[p.id] = {
      id: p.id,
      name: p.name,
      cash: config.players.initialCash,
      lockedCash: 0,
      creditScore: config.players.initialCreditScore,
      bankDebt: 0,
      prestige: 0,
      extraVotes: 0,
      bankruptcyCount: 0,
      loanBanYears: 0,
      publicServiceYearsRemaining: 0,
      chapter11EnteredYear: null,
      totalBankInterestPaid: 0,
      successfulAudits: 0,
      supremeLeaderQualified: false,
      consecutiveMayorTerms: 0,
      antitrustMonitored: false,
      insurancePayoutsReceived: 0,
      liquidationLotsBought: 0,
      cumulativeHubRevenue: 0,
      apRemaining: config.players.apPerYear,
      autoFundLimit: config.players.defaultAutoFundLimit,
      role: null,
      secretObjective: null,
      objectiveCandidates: [],
      bankerP2PBonusThisYear: 0,
      qualifyingP2PInterestCollected: 0,
      qualifyingP2PBorrowers: [],
      qualifyingManagementFeesEarned: 0,
      connectionStatus: 'connected',
      consecutiveAbsentYears: 0,
    };
  }

  const initialRng = createRngState(input.seed);
  const shuffled = shuffleDeterministic(initialRng, playerOrder);
  const draftOrder = shuffled.items;
  const roleDraftOrder = [...draftOrder].reverse();
  const tieOrder = [...draftOrder];
  const openingMacro = normalizeOpeningMacro(config.years.initialHeat);

  const baseState: GameState = {
    seed: input.seed,
    config,
    configVersion: config.configVersion,
    gddVersion: config.gddVersion,
    rngState: shuffled.state,
    year: 0,
    phase: 'year0_land_draft',
    heat: openingMacro.heat,
    isRecession: openingMacro.isRecession,
    macroState: openingMacro.macroState,
    publishedCityBudget: 0,
    actualCityBudget: 0,
    termOperatingBudgetDelta: 0,
    playerOrder,
    draftOrder,
    draftCursor: 0,
    roleDraftOrder,
    roleDraftCursor: 0,
    availableRoles: [...ALL_ROLES_INIT],
    tieOrder,
    activeEvent: null,
    previousYearEvent: null,
    eventHistory: [],
    yearStartSnapshot: null,
    players,
    tiles: buildInitialTiles(config),
    escrowHolds: [],
    coInvestorApprovals: [],
    buildContractAuthorizations: [],
    directTradeOffers: [],
    conditionalConstructionOffers: [],
    p2pLoanOffers: [],
    p2pLoans: [],
    ceoDelegationOffers: [],
    revenueSharingOffers: [],
    revenueSharingContracts: [],
    wagerOffers: [],
    wagers: [],
    politicalPledgeOffers: [],
    politicalPledges: [],
    disclosedBreachedPledges: [],
    supplyContractOffers: [],
    supplyContracts: [],
    insurancePolicies: [],
    phase2LockedBankDebt: null,
    liquidationAuctionsClosed: false,
    electionPending: false,
    electionResolved: false,
    pendingSpecialElection: false,
    publicDecreeWindowClosed: false,
    mayorNegotiationStarted: false,
    vetoWindowClosed: false,
    previousYearCityRevenue: 0,
    nextTermId: 1,
    activeTerm: null,
    completedTerms: [],
    lastInspectionTarget: null,
    activePolicyEffects: EMPTY_POLICY_EFFECTS,
    electionBallots: [],
    mayorDecrees: [],
    embezzlementLog: [],
    covertOrders: [],
    noConfidenceVotes: {},
    antitrustVotes: {},
    struckTilesThisYear: [],
    antitrustForcedLots: [],
    sealedBids: [],
    liquidationBids: [],
    constructionOrders: [],
    ...(isMunicipalTendersEnabled(config)
      ? {
          municipalTenders: {
            status: 'pending_funding' as const,
            fundedYear: null,
            reconciledBudgetBase: null,
            packagesPerYear: 0 as const,
            ceiling: 0,
            initialReserve: 0,
            remainingReserve: 0,
            packages: [],
            bids: [],
            resolvedYears: [],
          },
        }
      : {}),
    lastMarketReport: null,
    lastYearEndAntitrust: null,
    lastAnnualSettlement: null,
    finalScoring: null,
    financialCycleActive: false,
    nextOrderSeq: 1,
    nextLedgerId: 1,
    ledger: [],
    commandLog: [],
  };

  return appendLedger(baseState, {
    step: 'init',
    kind: 'game_initialized',
    detail: {
      seed: input.seed,
      configVersion: config.configVersion,
      gddVersion: config.gddVersion,
      playerOrder,
      draftOrder,
      tieOrder,
      initialCash: config.players.initialCash,
      initialCreditScore: config.players.initialCreditScore,
      initialHeat: openingMacro.heat,
      isRecession: openingMacro.isRecession,
      macroState: openingMacro.macroState,
    },
  }).state;
}

export function transitionToYear(
  state: GameState,
  nextYear: number,
  rotateTie: boolean,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const nextTieOrder = rotateTie ? rotateTieOrderLeft(state.tieOrder) : [...state.tieOrder];
  const updatedTiles = recomputeAllAttractions(
    state.tiles.map((t) => ({
      ...t,
      buildContractLockedUntilStep2: false,
      securityUntilYear:
        t.securityUntilYear !== null && t.securityUntilYear < nextYear
          ? null
          : t.securityUntilYear,
      strikeImmuneUntilYear:
        t.strikeImmuneUntilYear !== null && t.strikeImmuneUntilYear < nextYear
          ? null
          : t.strikeImmuneUntilYear,
      ceoDelegation:
        t.ceoDelegation !== null && t.ceoDelegation.expiresYear < nextYear
          ? null
          : t.ceoDelegation,
    })),
    config,
  ).map((t) => {
    if (t.ceoDelegation === null && t.actingCEO !== t.ownerCEO) {
      return { ...t, actingCEO: t.ownerCEO };
    }
    return t;
  });

  const updatedPlayers: Record<PlayerId, PlayerState> = {};
  const newlyAdaptivePlayers: PlayerId[] = [];
  for (const playerId of state.playerOrder) {
    const p = state.players[playerId]!;
    let nextAbsent = p.consecutiveAbsentYears;
    let nextConn = p.connectionStatus;
    if (p.connectionStatus !== 'connected') {
      nextAbsent = p.consecutiveAbsentYears + 1;
      // GDD Section 1: After more than two consecutive years away (> 2), Adaptive takes over until return.
      if (nextAbsent > 2 && p.connectionStatus !== 'adaptive_takeover') {
        nextConn = 'adaptive_takeover';
        newlyAdaptivePlayers.push(playerId);
      }
    }
    updatedPlayers[playerId] = {
      ...p,
      apRemaining: config.players.apPerYear,
      bankerP2PBonusThisYear: 0,
      connectionStatus: nextConn,
      consecutiveAbsentYears: nextAbsent,
    };
  }

  // Draw annual economic event deterministically when modules.eventsEnabled is true (GDD Section 5).
  let nextRngState = state.rngState;
  const prevEvent = nextYear > 1 ? state.activeEvent : null;
  let activeEvent: EventId | null = null;
  let nextEventHistory = state.eventHistory;
  if (config.modules.eventsEnabled) {
    const drawn = drawAnnualEvent(nextRngState, prevEvent);
    nextRngState = drawn.rngState;
    activeEvent = drawn.event;
    nextEventHistory = [...state.eventHistory, { year: nextYear, event: activeEvent }];
  }

  const regularElection = isRegularElectionYear(nextYear);
  const openElection =
    config.modules.politicsEnabled && (regularElection || state.pendingSpecialElection);

  const expireOpen = <T extends { readonly status: string }>(offers: readonly T[]): readonly T[] =>
    offers.map((o) => (o.status === 'open' ? { ...o, status: 'expired' as const } : o));

  let next: GameState = {
    ...state,
    rngState: nextRngState,
    year: nextYear,
    phase: 'phase2_negotiation',
    macroState: deriveMacroState(state.heat, state.isRecession),
    tieOrder: nextTieOrder,
    activeEvent,
    previousYearEvent: prevEvent,
    eventHistory: nextEventHistory,
    players: updatedPlayers,
    tiles: updatedTiles,
    coInvestorApprovals: [],
    buildContractAuthorizations: [],
    directTradeOffers: [],
    conditionalConstructionOffers: [],
    p2pLoanOffers: expireOpen(state.p2pLoanOffers) as GameState['p2pLoanOffers'],
    ceoDelegationOffers: expireOpen(state.ceoDelegationOffers) as GameState['ceoDelegationOffers'],
    revenueSharingOffers: expireOpen(state.revenueSharingOffers) as GameState['revenueSharingOffers'],
    revenueSharingContracts: state.revenueSharingContracts.map((c) =>
      c.status === 'active' && c.endYear < nextYear ? { ...c, status: 'expired' as const } : c,
    ),
    wagerOffers: expireOpen(state.wagerOffers) as GameState['wagerOffers'],
    politicalPledgeOffers: expireOpen(state.politicalPledgeOffers) as GameState['politicalPledgeOffers'],
    supplyContractOffers: expireOpen(state.supplyContractOffers) as GameState['supplyContractOffers'],
    supplyContracts: state.supplyContracts.map((c) =>
      c.status === 'active' && c.endYear < nextYear ? { ...c, status: 'expired' as const } : c,
    ),
    phase2LockedBankDebt: null,
    liquidationAuctionsClosed: false,
    electionPending: openElection,
    electionResolved: false,
    pendingSpecialElection: false,
    publicDecreeWindowClosed: false,
    mayorNegotiationStarted: false,
    vetoWindowClosed: false,
    lastInspectionTarget: state.activePolicyEffects.inspectionTarget,
    activePolicyEffects: EMPTY_POLICY_EFFECTS,
    electionBallots: [],
    mayorDecrees: [],
    covertOrders: [],
    noConfidenceVotes: {},
    antitrustVotes: {},
    struckTilesThisYear: [],
    sealedBids: [],
    liquidationBids: [],
    constructionOrders: [],
  };

  const snapshot = captureYearStartSnapshot(next, config);
  next = {
    ...next,
    yearStartSnapshot: snapshot,
  };

  const entries: LedgerEntry[] = [];
  const appended = appendLedger(next, {
    step: 'year_start',
    kind: 'year_started',
    detail: {
      year: nextYear,
      tieOrder: nextTieOrder,
      apResetTo: config.players.apPerYear,
      ...(config.modules.eventsEnabled ? { activeEvent } : {}),
    },
  });
  next = appended.state;
  entries.push(appended.entry);

  if (activeEvent !== null) {
    const evtEntry = appendLedger(next, {
      step: 'phase1_annual_event',
      kind: 'annual_event_triggered',
      playerId: null,
      detail: { year: nextYear, event: activeEvent, previousYearEvent: prevEvent },
    });
    next = evtEntry.state;
    entries.push(evtEntry.entry);
  }

  for (const pid of newlyAdaptivePlayers) {
    const adaptEntry = appendLedger(next, {
      step: 'year_start',
      kind: 'adaptive_takeover_activated',
      playerId: pid,
      detail: {
        year: nextYear,
        consecutiveAbsentYears: next.players[pid]!.consecutiveAbsentYears,
      },
    });
    next = adaptEntry.state;
    entries.push(adaptEntry.entry);
  }

  return { state: next, entries };
}

/**
 * Records a player disconnection in the authoritative command log (GDD Section 1 / 07F).
 * Existing submitted orders, escrow holds, bids, contracts, and votes remain preserved.
 */
export function disconnectPlayer(state: GameState, playerId: PlayerId): CommandResult {
  if (state.phase === 'game_over') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Cannot disconnect after game_over' },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (player.connectionStatus !== 'connected') {
    return {
      ok: false,
      error: {
        code: 'PLAYER_ALREADY_DISCONNECTED',
        message: `Player "${playerId}" is already ${player.connectionStatus}`,
      },
      state,
    };
  }

  const nextAbsent = player.consecutiveAbsentYears;
  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    connectionStatus: 'disconnected',
    consecutiveAbsentYears: nextAbsent,
  }));
  const entry = appendLedger(next, {
    step: 'connection_lifecycle',
    kind: 'player_disconnected',
    playerId,
    detail: { year: state.year, consecutiveAbsentYears: nextAbsent },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

/**
 * Restores human control on player reconnection (GDD Section 1 / 07F), resetting
 * consecutive absence counters while preserving all existing orders and signed contracts.
 */
export function reconnectPlayer(state: GameState, playerId: PlayerId): CommandResult {
  if (state.phase === 'game_over') {
    return {
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'Cannot reconnect after game_over' },
      state,
    };
  }
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (player.connectionStatus === 'connected') {
    return {
      ok: false,
      error: {
        code: 'PLAYER_ALREADY_CONNECTED',
        message: `Player "${playerId}" is already connected`,
      },
      state,
    };
  }

  const previousStatus = player.connectionStatus;
  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    connectionStatus: 'connected',
    consecutiveAbsentYears: 0,
  }));
  const entry = appendLedger(next, {
    step: 'connection_lifecycle',
    kind: 'player_reconnected',
    playerId,
    detail: { year: state.year, previousStatus },
  });
  next = entry.state;
  return { ok: true, state: next, ledgerEntries: [entry.entry] };
}

export interface ScenarioTileSetup {
  readonly tileIndex: number;
  readonly shares: Readonly<Record<PlayerId, number>>;
  readonly bankShares?: number;
  readonly acquiredYear?: number;
  readonly building?: BuildingState | null;
  readonly ownerCEO?: PlayerId | null;
  readonly ceoDelegation?: CeoDelegation | null;
}

/**
 * Validated helper to configure multi-shareholder tiles or specific scenario states
 * (e.g., Wave 01 tests for GDD 3.2 co-funding & dilution before direct trading exists in Wave 06).
 * Preserves all engine invariants and refreshes yearStartSnapshot when in Year >= 1.
 */
export function configureScenarioTile(
  state: GameState,
  setup: ScenarioTileSetup,
  providedConfig?: GameConfig,
): GameState {
  const resolved = resolveBoundConfig(state, providedConfig);
  if (!resolved.ok) {
    throw new Error(`[${resolved.code}] ${resolved.message}`);
  }
  const config = resolved.config;
  const existing = state.tiles[setup.tileIndex];
  if (!existing || existing.kind === 'corner') {
    throw new RangeError(`Tile ${setup.tileIndex} cannot be configured with ownership`);
  }
  const bankShares = setup.bankShares ?? 0;
  assertNonNegativeSafeInteger(bankShares, 'bankShares');

  const cleanedShares: Record<PlayerId, number> = {};
  let sumPlayerShares = 0;
  for (const [playerId, count] of Object.entries(setup.shares)) {
    if (!Object.hasOwn(state.players, playerId)) {
      throw new RangeError(`Unknown player "${playerId}" in scenario setup`);
    }
    assertNonNegativeSafeInteger(count, `shares[${playerId}]`);
    if (count > 0) {
      cleanedShares[playerId] = count;
      sumPlayerShares += count;
    }
  }

  const totalShares = sumPlayerShares + bankShares;
  if (totalShares <= 0) {
    throw new RangeError('Scenario tile must have positive totalShares');
  }
  if (existing.kind === 'hub' && setup.building != null) {
    throw new RangeError('Hub tile cannot have a building');
  }
  if (setup.building != null) {
    const bCfg = config.buildings[setup.building.type];
    if (
      !Number.isSafeInteger(setup.building.level) ||
      setup.building.level < 1 ||
      setup.building.level > bCfg.maxLevel
    ) {
      throw new RangeError(
        `Invalid level ${String(setup.building.level)} for building ${setup.building.type} (max ${bCfg.maxLevel})`,
      );
    }
  }
  if (setup.ceoDelegation != null) {
    if (!Object.hasOwn(state.players, setup.ceoDelegation.hiredCeo)) {
      throw new RangeError(`Unknown hiredCeo "${setup.ceoDelegation.hiredCeo}" in scenario setup`);
    }
    if (setup.ceoDelegation.fixedSalary !== undefined) {
      assertNonNegativeSafeInteger(setup.ceoDelegation.fixedSalary, 'ceoDelegation.fixedSalary');
    }
    if (setup.ceoDelegation.profitShareNumerator !== undefined) {
      assertNonNegativeSafeInteger(
        setup.ceoDelegation.profitShareNumerator,
        'ceoDelegation.profitShareNumerator',
      );
    }
    if (setup.ceoDelegation.profitShareDenominator !== undefined) {
      assertPositiveSafeInteger(
        setup.ceoDelegation.profitShareDenominator,
        'ceoDelegation.profitShareDenominator',
      );
    }
    if (
      setup.ceoDelegation.profitShareNumerator !== undefined &&
      setup.ceoDelegation.profitShareDenominator !== undefined &&
      setup.ceoDelegation.profitShareNumerator > setup.ceoDelegation.profitShareDenominator
    ) {
      throw new RangeError('ceoDelegation profit share cannot exceed 100%');
    }
  }

  const normalized = normalizeSharesRecord(cleanedShares);
  const tentativeTile: TileState = {
    ...existing,
    shares: normalized,
    bankShares,
    totalShares,
    ownerCEO: setup.ownerCEO ?? existing.ownerCEO,
    actingCEO: null,
    ceoDelegation: setup.ceoDelegation ?? null,
    acquiredYear: setup.acquiredYear ?? 0,
    building: setup.building ?? null,
  };

  const resolvedOwnerCEO = resolveOwnerCEO(
    tentativeTile,
    state.yearStartSnapshot,
    state.tieOrder,
  );
  const resolvedActingCEO =
    tentativeTile.ceoDelegation !== null
      ? tentativeTile.ceoDelegation.hiredCeo
      : resolvedOwnerCEO;

  const finalTile: TileState = {
    ...tentativeTile,
    ownerCEO: resolvedOwnerCEO,
    actingCEO: resolvedActingCEO,
  };

  const nextTiles = recomputeAllAttractions(
    state.tiles.map((t) => (t.index === setup.tileIndex ? finalTile : t)),
    config,
  );

  let next: GameState = {
    ...state,
    tiles: nextTiles,
  };

  if (next.year >= 1) {
    next = {
      ...next,
      yearStartSnapshot: captureYearStartSnapshot(next, config),
    };
  }

  return next;
}

/**
 * Validated helper to adjust a player's attributes for targeted tests (e.g. credit tie-break,
 * cash balance, or role hook) while keeping ledger cash reconciliation accurate.
 */
export function configureScenarioPlayer(
  state: GameState,
  playerId: PlayerId,
  patch: {
    readonly cash?: number;
    readonly creditScore?: number;
    readonly bankDebt?: number;
    readonly autoFundLimit?: number;
    readonly role?: RoleId | null;
    readonly secretObjective?: ObjectiveId | null;
    readonly totalBankInterestPaid?: number;
    readonly successfulAudits?: number;
    readonly bankruptcyCount?: number;
    readonly loanBanYears?: number;
    readonly publicServiceYearsRemaining?: number;
    readonly insurancePayoutsReceived?: number;
    readonly liquidationLotsBought?: number;
    readonly cumulativeHubRevenue?: number;
    readonly qualifyingP2PInterestCollected?: number;
    readonly qualifyingP2PBorrowers?: readonly PlayerId[];
    readonly qualifyingManagementFeesEarned?: number;
  },
  providedConfig?: GameConfig,
): GameState {
  const resolved = resolveBoundConfig(state, providedConfig);
  if (!resolved.ok) {
    throw new Error(`[${resolved.code}] ${resolved.message}`);
  }
  const config = resolved.config;
  const current = getOwnValue(state.players, playerId);
  if (!current) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  const nextCash = patch.cash !== undefined ? assertSafeInteger(patch.cash, 'cash') : current.cash;
  const nextCredit =
    patch.creditScore !== undefined
      ? assertSafeInteger(patch.creditScore, 'creditScore')
      : current.creditScore;
  const nextBankDebt =
    patch.bankDebt !== undefined
      ? assertNonNegativeSafeInteger(patch.bankDebt, 'bankDebt')
      : current.bankDebt;
  const nextAutoFund =
    patch.autoFundLimit !== undefined
      ? assertNonNegativeSafeInteger(patch.autoFundLimit, 'autoFundLimit')
      : current.autoFundLimit;
  const nextInterestPaid =
    patch.totalBankInterestPaid !== undefined
      ? assertNonNegativeSafeInteger(patch.totalBankInterestPaid, 'totalBankInterestPaid')
      : current.totalBankInterestPaid;
  const nextSuccessfulAudits =
    patch.successfulAudits !== undefined
      ? assertNonNegativeSafeInteger(patch.successfulAudits, 'successfulAudits')
      : current.successfulAudits;
  const nextBankruptcyCount =
    patch.bankruptcyCount !== undefined
      ? assertNonNegativeSafeInteger(patch.bankruptcyCount, 'bankruptcyCount')
      : current.bankruptcyCount;
  const nextLoanBanYears =
    patch.loanBanYears !== undefined
      ? assertNonNegativeSafeInteger(patch.loanBanYears, 'loanBanYears')
      : current.loanBanYears;
  const nextPublicServiceYears =
    patch.publicServiceYearsRemaining !== undefined
      ? assertNonNegativeSafeInteger(
          patch.publicServiceYearsRemaining,
          'publicServiceYearsRemaining',
        )
      : current.publicServiceYearsRemaining;
  const nextInsurancePayouts =
    patch.insurancePayoutsReceived !== undefined
      ? assertNonNegativeSafeInteger(patch.insurancePayoutsReceived, 'insurancePayoutsReceived')
      : current.insurancePayoutsReceived;
  const nextLiquidationLotsBought =
    patch.liquidationLotsBought !== undefined
      ? assertNonNegativeSafeInteger(patch.liquidationLotsBought, 'liquidationLotsBought')
      : current.liquidationLotsBought;
  const nextCumulativeHubRevenue =
    patch.cumulativeHubRevenue !== undefined
      ? assertNonNegativeSafeInteger(patch.cumulativeHubRevenue, 'cumulativeHubRevenue')
      : current.cumulativeHubRevenue;
  const nextQualifyingP2PInterest =
    patch.qualifyingP2PInterestCollected !== undefined
      ? assertNonNegativeSafeInteger(
          patch.qualifyingP2PInterestCollected,
          'qualifyingP2PInterestCollected',
        )
      : current.qualifyingP2PInterestCollected;
  const nextQualifyingMgmtFees =
    patch.qualifyingManagementFeesEarned !== undefined
      ? assertNonNegativeSafeInteger(
          patch.qualifyingManagementFeesEarned,
          'qualifyingManagementFeesEarned',
        )
      : current.qualifyingManagementFeesEarned;

  if (nextCredit < config.players.minCreditScore || nextCredit > config.players.maxCreditScore) {
    throw new RangeError(`creditScore ${nextCredit} out of bounds`);
  }

  const cashDelta = nextCash - current.cash;
  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: nextCash,
    creditScore: nextCredit,
    bankDebt: nextBankDebt,
    autoFundLimit: nextAutoFund,
    role: patch.role !== undefined ? patch.role : p.role,
    secretObjective:
      patch.secretObjective !== undefined ? patch.secretObjective : p.secretObjective,
    totalBankInterestPaid: nextInterestPaid,
    successfulAudits: nextSuccessfulAudits,
    bankruptcyCount: nextBankruptcyCount,
    loanBanYears: nextLoanBanYears,
    publicServiceYearsRemaining: nextPublicServiceYears,
    insurancePayoutsReceived: nextInsurancePayouts,
    liquidationLotsBought: nextLiquidationLotsBought,
    cumulativeHubRevenue: nextCumulativeHubRevenue,
    qualifyingP2PInterestCollected: nextQualifyingP2PInterest,
    qualifyingP2PBorrowers:
      patch.qualifyingP2PBorrowers !== undefined
        ? [...patch.qualifyingP2PBorrowers]
        : p.qualifyingP2PBorrowers,
    qualifyingManagementFeesEarned: nextQualifyingMgmtFees,
  }));

  if (cashDelta !== 0) {
    next = appendLedger(next, {
      step: 'scenario_setup',
      kind: 'game_initialized',
      playerId,
      cashDelta,
      detail: { reason: 'scenario_cash_adjustment' },
    }).state;
  }

  if (next.year >= 1) {
    next = {
      ...next,
      yearStartSnapshot: captureYearStartSnapshot(next, config),
    };
  }

  return next;
}

export interface ScenarioCoInvestmentApprovalInput {
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType | null;
  readonly orderingPlayerId: PlayerId;
  readonly investorId: PlayerId;
  readonly maxContribution: number;
}

/**
 * Trusted scenario helper registering a payer-approved co-investment commitment tied to
 * a specific project (year, tile, action, building type, ordering player, investor, max amount).
 * Used in fixtures before full contract negotiation arrives in Wave 06.
 */
export function registerScenarioCoInvestmentApproval(
  state: GameState,
  input: ScenarioCoInvestmentApprovalInput,
): GameState {
  if (state.year < 1) {
    throw new RangeError('Co-investment approvals require Year 1 or later');
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind !== 'buildable') {
    throw new RangeError(`Tile ${input.tileIndex} is not a buildable tile`);
  }
  if (
    !Object.hasOwn(state.players, input.orderingPlayerId) ||
    !Object.hasOwn(state.players, input.investorId)
  ) {
    throw new RangeError('Both orderingPlayerId and investorId must be valid players');
  }
  if (input.orderingPlayerId === input.investorId) {
    throw new RangeError('investorId must differ from orderingPlayerId');
  }
  assertPositiveSafeInteger(input.maxContribution, 'maxContribution');

  const id = `scenario-coapprove-y${state.year}-${state.coInvestorApprovals.length + 1}`;
  const approval: CoInvestorApproval = {
    id,
    year: state.year,
    tileIndex: input.tileIndex,
    action: input.action,
    buildingType: input.buildingType,
    orderingPlayerId: input.orderingPlayerId,
    investorId: input.investorId,
    maxContribution: input.maxContribution,
    consumedByOrderId: null,
  };

  const next: GameState = {
    ...state,
    coInvestorApprovals: [...state.coInvestorApprovals, approval],
  };
  return appendLedger(next, {
    step: 'scenario_setup',
    kind: 'co_investment_approved',
    playerId: input.investorId,
    tileIndex: input.tileIndex,
    detail: {
      approvalId: id,
      orderingPlayerId: input.orderingPlayerId,
      action: input.action,
      buildingType: input.buildingType,
      maxContribution: input.maxContribution,
      source: 'scenario_fixture',
    },
  }).state;
}

export interface ScenarioBuildContractInput {
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType | null;
  readonly builderPlayerId: PlayerId;
  readonly funderPlayerId: PlayerId;
  readonly escrowAmount: number;
}

/**
 * Trusted scenario helper registering an escrow-backed conditional construction contract
 * authorization tied to a specific project (year, tile, action, building type, builder, funder, amount).
 * Only orders backed by a matching authorization may hold buildContractLockedUntilStep2.
 */
export function registerScenarioBuildContract(
  state: GameState,
  input: ScenarioBuildContractInput,
): GameState {
  if (state.year < 1) {
    throw new RangeError('Build contract authorizations require Year 1 or later');
  }
  const tile = state.tiles[input.tileIndex];
  if (!tile || tile.kind !== 'buildable') {
    throw new RangeError(`Tile ${input.tileIndex} is not a buildable tile`);
  }
  if (
    !Object.hasOwn(state.players, input.builderPlayerId) ||
    !Object.hasOwn(state.players, input.funderPlayerId)
  ) {
    throw new RangeError('Both builderPlayerId and funderPlayerId must be valid players');
  }
  assertPositiveSafeInteger(input.escrowAmount, 'escrowAmount');

  const id = `scenario-contract-y${state.year}-${state.buildContractAuthorizations.length + 1}`;
  const auth: BuildContractAuthorization = {
    id,
    year: state.year,
    tileIndex: input.tileIndex,
    action: input.action,
    buildingType: input.buildingType,
    builderPlayerId: input.builderPlayerId,
    funderPlayerId: input.funderPlayerId,
    escrowAmount: input.escrowAmount,
    consumedByOrderId: null,
  };

  const next: GameState = {
    ...state,
    buildContractAuthorizations: [...state.buildContractAuthorizations, auth],
  };
  return appendLedger(next, {
    step: 'scenario_setup',
    kind: 'build_contract_authorized',
    playerId: input.funderPlayerId,
    tileIndex: input.tileIndex,
    detail: {
      contractId: id,
      builderPlayerId: input.builderPlayerId,
      funderPlayerId: input.funderPlayerId,
      action: input.action,
      buildingType: input.buildingType,
      escrowAmount: input.escrowAmount,
      source: 'scenario_fixture',
    },
  }).state;
}

export function configureScenarioMacro(
  state: GameState,
  patch: {
    readonly heat?: number;
    readonly isRecession?: boolean;
  },
): GameState {
  const rawHeat =
    patch.heat !== undefined ? assertSafeInteger(patch.heat, 'heat') : state.heat;
  if (rawHeat < 0 || rawHeat > 100) {
    throw new RangeError(`heat must be in [0, 100], got ${rawHeat}`);
  }
  if (rawHeat >= RECESSION_TRIGGER_HEAT) {
    if (patch.isRecession === false) {
      throw new RangeError(
        `Contradictory macro state: heat ${rawHeat} >= ${RECESSION_TRIGGER_HEAT} triggers recession reset and cannot set isRecession=false`,
      );
    }
    return {
      ...state,
      heat: RECESSION_RESET_HEAT,
      isRecession: true,
      macroState: 'recession',
    };
  }
  const nextRecession = patch.isRecession ?? state.isRecession;
  if (nextRecession && rawHeat >= RECESSION_EXIT_HEAT) {
    throw new RangeError(
      `Contradictory macro state: recession requires heat < ${RECESSION_EXIT_HEAT}, got ${rawHeat}`,
    );
  }
  return {
    ...state,
    heat: rawHeat,
    isRecession: nextRecession,
    macroState: deriveMacroState(rawHeat, nextRecession),
  };
}

/**
 * Validated scenario helper setting both actualCityBudget and publishedCityBudget to an exact
 * non-negative integer while keeping termOperatingBudgetDelta unchanged and ledger-reconciled.
 */
export function configureScenarioCityBudget(
  state: GameState,
  targetBudget: number,
): GameState {
  assertNonNegativeSafeInteger(targetBudget, 'targetBudget');
  if (state.actualCityBudget !== state.publishedCityBudget) {
    throw new RangeError(
      'configureScenarioCityBudget requires reconciled actualCityBudget === publishedCityBudget',
    );
  }
  const delta = targetBudget - state.actualCityBudget;
  if (delta === 0) return state;
  const next: GameState = {
    ...state,
    actualCityBudget: targetBudget,
    publishedCityBudget: targetBudget,
  };
  return appendLedger(next, {
    step: 'scenario_setup',
    kind: 'scenario_budget_adjusted',
    playerId: null,
    detail: { delta, budgetAfter: targetBudget },
  }).state;
}

/**
 * Strict invariant verifier for Wave 01-03 state integrity and double-entry ledger reconciliation.
 */
export function assertStateInvariants(
  state: GameState,
  providedConfig?: GameConfig,
): void {
  const validatedBound = validateConfig(state.config);
  if (
    validatedBound.configVersion !== state.configVersion ||
    validatedBound.gddVersion !== state.gddVersion
  ) {
    throw new Error(
      `State metadata (${state.configVersion}/${state.gddVersion}) disagrees with bound config (${validatedBound.configVersion}/${validatedBound.gddVersion})`,
    );
  }
  const resolved = resolveBoundConfig(state, providedConfig);
  if (!resolved.ok) {
    throw new Error(`[${resolved.code}] ${resolved.message}`);
  }
  const config = resolved.config;

  for (const id of state.playerOrder) {
    if (RESERVED_PLAYER_IDS.includes(id)) {
      throw new Error(`Reserved player id "${id}" is not allowed in GameState`);
    }
  }
  if (state.tiles.length !== config.map.tileCount) {
    throw new Error(`Expected ${config.map.tileCount} tiles, got ${state.tiles.length}`);
  }

  const playerCount = state.playerOrder.length;
  if (playerCount < config.players.minPlayers || playerCount > config.players.maxPlayers) {
    throw new Error(`Invalid playerCount: ${playerCount}`);
  }

  // Verify tieOrder and draftOrder are permutations of playerOrder.
  const expectedSet = new Set(state.playerOrder);
  for (const [label, arr] of [
    ['draftOrder', state.draftOrder],
    ['tieOrder', state.tieOrder],
  ] as const) {
    if (arr.length !== playerCount || new Set(arr).size !== playerCount) {
      throw new Error(`${label} is not a valid permutation of playerOrder`);
    }
    for (const id of arr) {
      if (!expectedSet.has(id)) {
        throw new Error(`${label} contains unknown player ${id}`);
      }
    }
  }

  // Verify escrow holds sum cleanly per player using Map (immune to prototype keys).
  const holdIds = new Set<string>();
  const holdSums = new Map<PlayerId, number>();
  const nonWagerHoldSums = new Map<PlayerId, number>();
  for (const id of state.playerOrder) {
    holdSums.set(id, 0);
    nonWagerHoldSums.set(id, 0);
  }
  const activeWagersById = new Map(
    state.wagers.filter((w) => w.status === 'active').map((w) => [w.id, w]),
  );
  for (const hold of state.escrowHolds) {
    if (holdIds.has(hold.id)) {
      throw new Error(`Duplicate escrow hold id: ${hold.id}`);
    }
    holdIds.add(hold.id);
    if (!Object.hasOwn(state.players, hold.playerId)) {
      throw new Error(`Escrow hold ${hold.id} references unknown player ${hold.playerId}`);
    }
    assertNonNegativeSafeInteger(hold.amount, `hold.amount(${hold.id})`);
    holdSums.set(hold.playerId, (holdSums.get(hold.playerId) ?? 0) + hold.amount);
    if (hold.purpose === 'wager_stake') {
      const wager = activeWagersById.get(hold.orderId);
      if (!wager) {
        throw new Error(
          `Wager escrow hold ${hold.id} references missing or settled wager ${hold.orderId}`,
        );
      }
      if (hold.amount !== wager.stake) {
        throw new Error(
          `Wager escrow hold ${hold.id} amount ${hold.amount} != wager stake ${wager.stake}`,
        );
      }
      if (
        (hold.playerId !== wager.proposerId || hold.id !== wager.proposerHoldId) &&
        (hold.playerId !== wager.counterpartyId || hold.id !== wager.counterpartyHoldId)
      ) {
        throw new Error(
          `Wager escrow hold ${hold.id} does not match parties/holdIds of wager ${wager.id}`,
        );
      }
    } else {
      nonWagerHoldSums.set(
        hold.playerId,
        (nonWagerHoldSums.get(hold.playerId) ?? 0) + hold.amount,
      );
    }
  }
  for (const wager of activeWagersById.values()) {
    if (wager.proposerHoldId && !holdIds.has(wager.proposerHoldId)) {
      throw new Error(`Active wager ${wager.id} is missing proposer hold ${wager.proposerHoldId}`);
    }
    if (wager.counterpartyHoldId && !holdIds.has(wager.counterpartyHoldId)) {
      throw new Error(
        `Active wager ${wager.id} is missing counterparty hold ${wager.counterpartyHoldId}`,
      );
    }
  }

  // Reconcile ledger cashDeltas and lockedCashDeltas against player balances.
  const ledgerCashSums = new Map<PlayerId, number>();
  const ledgerLockedSums = new Map<PlayerId, number>();
  for (const id of state.playerOrder) {
    ledgerCashSums.set(id, config.players.initialCash);
    ledgerLockedSums.set(id, 0);
  }
  for (const entry of state.ledger) {
    if (entry.playerId !== null) {
      if (!ledgerCashSums.has(entry.playerId)) {
        throw new Error(`Ledger entry ${entry.id} references unknown player ${entry.playerId}`);
      }
      ledgerCashSums.set(entry.playerId, ledgerCashSums.get(entry.playerId)! + entry.cashDelta);
      ledgerLockedSums.set(
        entry.playerId,
        ledgerLockedSums.get(entry.playerId)! + entry.lockedCashDelta,
      );
    }
  }

  for (const playerId of state.playerOrder) {
    const p = getOwnValue(state.players, playerId);
    if (!p) {
      throw new Error(`Missing PlayerState for ${playerId}`);
    }
    assertSafeInteger(p.cash, `cash(${playerId})`);
    assertNonNegativeSafeInteger(p.lockedCash, `lockedCash(${playerId})`);
    assertNonNegativeSafeInteger(p.bankDebt, `bankDebt(${playerId})`);
    assertNonNegativeSafeInteger(p.loanBanYears, `loanBanYears(${playerId})`);
    assertNonNegativeSafeInteger(
      p.publicServiceYearsRemaining,
      `publicServiceYearsRemaining(${playerId})`,
    );
    assertNonNegativeSafeInteger(p.autoFundLimit, `autoFundLimit(${playerId})`);
    assertNonNegativeSafeInteger(p.apRemaining, `apRemaining(${playerId})`);
    if (
      p.creditScore < config.players.minCreditScore ||
      p.creditScore > config.players.maxCreditScore
    ) {
      throw new Error(`creditScore(${playerId})=${p.creditScore} out of bounds`);
    }
    if (state.phase === 'phase3_year_complete' && p.cash < 0) {
      throw new Error(
        `Player ${playerId} finished year ${state.year} with negative cash ${p.cash} before final year`,
      );
    }
    if (p.apRemaining > config.players.apPerYear) {
      throw new Error(`apRemaining(${playerId})=${p.apRemaining} exceeds ${config.players.apPerYear}`);
    }
    if (p.lockedCash !== holdSums.get(playerId)) {
      throw new Error(
        `lockedCash(${playerId})=${p.lockedCash} does not match sum of active holds ${String(holdSums.get(playerId))}`,
      );
    }
    const nonWagerSum = nonWagerHoldSums.get(playerId) ?? 0;
    if (nonWagerSum > 0 && p.cash - nonWagerSum < 0) {
      throw new Error(`Negative freeCash with active escrow for ${playerId}: ${getFreeCash(p)}`);
    }
    if (p.cash !== ledgerCashSums.get(playerId)) {
      throw new Error(
        `Cash mismatch for ${playerId}: state=${p.cash}, ledgerReconciled=${String(ledgerCashSums.get(playerId))}`,
      );
    }
    if (p.lockedCash !== ledgerLockedSums.get(playerId)) {
      throw new Error(
        `Locked cash mismatch for ${playerId}: state=${p.lockedCash}, ledgerReconciled=${String(ledgerLockedSums.get(playerId))}`,
      );
    }
  }

  // Verify all 32 tiles.
  let cornerCount = 0;
  let hubCount = 0;
  let buildableCount = 0;
  for (let i = 0; i < state.tiles.length; i++) {
    const tile = state.tiles[i]!;
    if (tile.index !== i) {
      throw new Error(`Tile at array index ${i} has tile.index=${tile.index}`);
    }
    if (tile.kind === 'corner') cornerCount++;
    if (tile.kind === 'hub') hubCount++;
    if (tile.kind === 'buildable') buildableCount++;

    assertNonNegativeSafeInteger(tile.bankShares, `tile[${i}].bankShares`);
    assertNonNegativeSafeInteger(tile.totalShares, `tile[${i}].totalShares`);

    let playerShareSum = 0;
    for (const [pid, count] of Object.entries(tile.shares)) {
      if (!Object.hasOwn(state.players, pid)) {
        throw new Error(`Tile ${i} has shares for unknown player ${pid}`);
      }
      if (!Number.isSafeInteger(count) || count <= 0) {
        throw new Error(`Tile ${i} has non-positive share count ${count} for ${pid}`);
      }
      playerShareSum += count;
    }

    if (tile.totalShares !== playerShareSum + tile.bankShares) {
      throw new Error(
        `Tile ${i} totalShares=${tile.totalShares} != playerShareSum(${playerShareSum}) + bankShares(${tile.bankShares})`,
      );
    }

    if (tile.kind === 'corner') {
      if (tile.totalShares !== 0 || tile.ownerCEO !== null || tile.building !== null) {
        throw new Error(`Corner tile ${i} cannot have ownership or buildings`);
      }
    } else {
      if (tile.kind === 'hub' && tile.building !== null) {
        throw new Error(`Hub tile ${i} cannot have a building`);
      }
      if (!isTileOwned(tile)) {
        if (tile.ownerCEO !== null || tile.actingCEO !== null || tile.building !== null) {
          throw new Error(`Unowned tile ${i} has ownerCEO/actingCEO/building`);
        }
      } else if (playerShareSum === 0) {
        if (tile.ownerCEO !== null || tile.actingCEO !== null || tile.ceoDelegation !== null) {
          throw new Error(`100% Bank-owned tile ${i} cannot have CEO or active delegation`);
        }
      } else {
        const ceoShares = tile.ownerCEO !== null ? getPlayerShares(tile, tile.ownerCEO) : 0;
        if (tile.ownerCEO === null || ceoShares <= 0) {
          throw new Error(`Owned tile ${i} has invalid ownerCEO=${String(tile.ownerCEO)}`);
        }
        const maxPlayerShares = Math.max(...Object.values(tile.shares));
        if (ceoShares !== maxPlayerShares) {
          throw new Error(`Tile ${i} ownerCEO=${tile.ownerCEO} does not hold max shares`);
        }
      }
      const expectedAttraction = computeTileAttraction(state.tiles, i, config);
      if (tile.attraction !== expectedAttraction) {
        throw new Error(
          `Tile ${i} attraction=${tile.attraction} != computed ${expectedAttraction}`,
        );
      }
      if (tile.buildContractLockedUntilStep2) {
        const hasPendingLockedOrder = state.constructionOrders.some(
          (o) =>
            o.year === state.year &&
            o.tileIndex === tile.index &&
            o.status === 'pending' &&
            o.isContractLocked,
        );
        if (!hasPendingLockedOrder) {
          throw new Error(
            `Tile ${i} has buildContractLockedUntilStep2 without a pending contract-locked order`,
          );
        }
      }
      // Also confirms exact integer Book value.
      computeTileBookValue(tile, config);
    }
  }

  if (cornerCount !== 4 || hubCount !== 4 || buildableCount !== 24) {
    throw new Error(
      `Invalid tile composition: corners=${cornerCount}, hubs=${hubCount}, buildable=${buildableCount}`,
    );
  }

  // Verify sealed bid orders have integer tile indices and no tile was won more than once in the year.
  const wonTilesThisYear = new Set<number>();
  for (const bid of state.sealedBids) {
    if (!Number.isSafeInteger(bid.primaryTile)) {
      throw new Error(`SealedBidOrder ${bid.id} has non-integer primaryTile`);
    }
    if (bid.backupTile !== null && !Number.isSafeInteger(bid.backupTile)) {
      throw new Error(`SealedBidOrder ${bid.id} has non-integer backupTile`);
    }
    if (bid.wonTile !== null) {
      if (!Number.isSafeInteger(bid.wonTile)) {
        throw new Error(`SealedBidOrder ${bid.id} has non-integer wonTile`);
      }
      if (bid.year === state.year) {
        if (wonTilesThisYear.has(bid.wonTile)) {
          throw new Error(`Tile ${bid.wonTile} was awarded more than once in year ${state.year}`);
        }
        wonTilesThisYear.add(bid.wonTile);
      }
    }
  }

  // Verify liquidation bids have integer tile indices, non-empty lotIds, and no lot was awarded more than once in the year.
  const wonLiqLotsThisYear = new Set<string>();
  for (const lbid of state.liquidationBids) {
    if (!Number.isSafeInteger(lbid.tileIndex)) {
      throw new Error(`LiquidationBidOrder ${lbid.id} has non-integer tileIndex`);
    }
    if (typeof lbid.lotId !== 'string' || lbid.lotId.length === 0) {
      throw new Error(`LiquidationBidOrder ${lbid.id} has invalid lotId`);
    }
    if (!Number.isSafeInteger(lbid.bidAmount) || lbid.bidAmount <= 0) {
      throw new Error(`LiquidationBidOrder ${lbid.id} has invalid bidAmount`);
    }
    if (lbid.status === 'won' && lbid.year === state.year) {
      if (wonLiqLotsThisYear.has(lbid.lotId)) {
        throw new Error(
          `Liquidation lot "${lbid.lotId}" on tile ${lbid.tileIndex} was awarded more than once in year ${state.year}`,
        );
      }
      wonLiqLotsThisYear.add(lbid.lotId);
    }
    if (state.liquidationAuctionsClosed && lbid.year === state.year && lbid.status === 'pending') {
      throw new Error(
        `LiquidationBidOrder ${lbid.id} remained pending after liquidationAuctionsClosed=true in year ${state.year}`,
      );
    }
  }
  if (state.phase === 'year0_land_draft' && state.liquidationAuctionsClosed) {
    throw new Error('liquidationAuctionsClosed cannot be true during year0_land_draft');
  }

  // Verify all construction orders have valid explicit action kinds and contract-lock backing.
  for (const order of state.constructionOrders) {
    if (
      order.action !== 'build' &&
      order.action !== 'upgrade' &&
      order.action !== 'demolish'
    ) {
      throw new Error(
        `ConstructionOrder ${order.id} has invalid action "${String(order.action)}"`,
      );
    }
    if (order.isContractLocked) {
      const hasContract = state.buildContractAuthorizations.some(
        (c) => c.consumedByOrderId === order.id && c.tileIndex === order.tileIndex,
      );
      if (!hasContract) {
        throw new Error(
          `Contract-locked ConstructionOrder ${order.id} lacks a matching BuildContractAuthorization`,
        );
      }
    }
  }

  // Reconcile actualCityBudget, publishedCityBudget, municipalTenderReserve, termOperatingBudgetDelta, and player prestige against ledger entries.
  let reconciledActualBudget = 0;
  let reconciledPublishedBudget = 0;
  let reconciledTenderReserve = 0;
  let reconciledTermDelta = 0;
  const reconciledPrestige = new Map<PlayerId, number>();
  for (const id of state.playerOrder) {
    reconciledPrestige.set(id, 0);
  }
  const readNonNegInt = (entryId: number, label: string, val: unknown): number => {
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0) {
      throw new Error(`Invalid ${label} in ledger entry ${entryId}`);
    }
    return val;
  };
  for (const entry of state.ledger) {
    if (entry.kind === 'npc_spot_fee_to_city') {
      const amount = readNonNegInt(entry.id, 'npc_spot_fee_to_city amount', entry.detail.amount);
      reconciledActualBudget += amount;
      reconciledPublishedBudget += amount;
      reconciledTermDelta += amount;
    } else if (entry.kind === 'wealth_tax_paid') {
      const taxDue = readNonNegInt(entry.id, 'wealth_tax_paid taxDue', entry.detail.taxDue);
      reconciledActualBudget += taxDue;
      reconciledPublishedBudget += taxDue;
      reconciledTermDelta += taxDue;
    } else if (entry.kind === 'audit_city_penalty_paid') {
      const amount = readNonNegInt(entry.id, 'audit_city_penalty_paid amount', entry.detail.amount);
      reconciledActualBudget += amount;
      reconciledPublishedBudget += amount;
      reconciledTermDelta += amount;
    } else if (entry.kind === 'antitrust_lot_settled') {
      const cityShare = readNonNegInt(entry.id, 'antitrust_lot_settled cityShare', entry.detail.cityShare);
      reconciledActualBudget += cityShare;
      reconciledPublishedBudget += cityShare;
      reconciledTermDelta += cityShare;
    } else if (entry.kind === 'decree_subsidy_paid') {
      const amount = readNonNegInt(entry.id, 'decree_subsidy_paid amount', entry.detail.amount);
      reconciledActualBudget -= amount;
      reconciledPublishedBudget -= amount;
      reconciledTermDelta -= amount;
    } else if (entry.kind === 'decree_stimulus_paid') {
      const payout = readNonNegInt(entry.id, 'decree_stimulus_paid actualPayout', entry.detail.actualPayout);
      reconciledActualBudget -= payout;
      reconciledPublishedBudget -= payout;
      reconciledTermDelta -= payout;
    } else if (entry.kind === 'campaign_funds_paid') {
      const amount = readNonNegInt(entry.id, 'campaign_funds_paid amount', entry.detail.amount);
      reconciledActualBudget += amount;
      reconciledPublishedBudget += amount;
    } else if (entry.kind === 'scenario_budget_adjusted') {
      const delta = entry.detail.delta;
      if (typeof delta !== 'number' || !Number.isSafeInteger(delta)) {
        throw new Error(`Invalid scenario_budget_adjusted delta in ledger entry ${entry.id}`);
      }
      reconciledActualBudget += delta;
      reconciledPublishedBudget += delta;
    } else if (entry.kind === 'mayor_embezzled') {
      const amount = readNonNegInt(entry.id, 'mayor_embezzled amount', entry.detail.amount);
      reconciledActualBudget -= amount;
      reconciledTermDelta -= amount;
    } else if (entry.kind === 'budget_reconciled') {
      reconciledPublishedBudget = reconciledActualBudget;
    } else if (entry.kind === 'municipal_tender_reserve_funded') {
      const reserveAmt = readNonNegInt(
        entry.id,
        'municipal_tender_reserve_funded initialReserve',
        entry.detail.initialReserve,
      );
      reconciledActualBudget -= reserveAmt;
      reconciledPublishedBudget -= reserveAmt;
      reconciledTenderReserve += reserveAmt;
    } else if (entry.kind === 'municipal_tender_awarded') {
      const invoicePaid = readNonNegInt(
        entry.id,
        'municipal_tender_awarded invoicePaid',
        entry.detail.invoicePaid,
      );
      reconciledTenderReserve -= invoicePaid;
      reconciledTermDelta -= invoicePaid;
    } else if (entry.kind === 'municipal_tender_reserve_released') {
      const releasedAmt = readNonNegInt(
        entry.id,
        'municipal_tender_reserve_released amount',
        entry.detail.amount,
      );
      reconciledTenderReserve -= releasedAmt;
      reconciledActualBudget += releasedAmt;
      reconciledPublishedBudget += releasedAmt;
    } else if (entry.kind === 'term_opened' || entry.kind === 'term_closed') {
      reconciledTermDelta = 0;
    } else if (entry.kind === 'park_prestige_awarded' && entry.playerId !== null) {
      const pts = readNonNegInt(entry.id, 'park_prestige_awarded', entry.detail.prestigeAwarded);
      reconciledPrestige.set(entry.playerId, (reconciledPrestige.get(entry.playerId) ?? 0) + pts);
    }
  }
  if (state.actualCityBudget < 0) {
    throw new Error(`actualCityBudget cannot be negative, got ${state.actualCityBudget}`);
  }
  if (reconciledTenderReserve < 0) {
    throw new Error(`reconciledTenderReserve cannot be negative, got ${reconciledTenderReserve}`);
  }
  const actualTenderReserve = state.municipalTenders?.remainingReserve ?? 0;
  if (!isMunicipalTendersEnabled(config)) {
    if (state.municipalTenders !== undefined && state.municipalTenders !== null) {
      throw new Error('municipalTenders must be absent when modules.municipalTendersEnabled is false');
    }
    if (reconciledTenderReserve !== 0) {
      throw new Error(
        `Non-zero tender reserve ${reconciledTenderReserve} while municipalTendersEnabled is false`,
      );
    }
  } else if (state.municipalTenders) {
    const mt = state.municipalTenders;
    if (actualTenderReserve !== reconciledTenderReserve) {
      throw new Error(
        `Municipal tender reserve mismatch: state=${actualTenderReserve}, ledgerReconciled=${reconciledTenderReserve}`,
      );
    }
    if (
      mt.reconciledBudgetBase !== null &&
      mt.initialReserve > Math.floor(mt.reconciledBudgetBase / 2)
    ) {
      throw new Error(
        `Municipal tender initialReserve ${mt.initialReserve} exceeds half of reconciledBudgetBase ${mt.reconciledBudgetBase}`,
      );
    }
    const seenTenderBidByPlayerYear = new Set<string>();
    for (const tb of mt.bids) {
      if (!Object.hasOwn(state.players, tb.playerId)) {
        throw new Error(`MunicipalTenderBid ${tb.id} references unknown player ${tb.playerId}`);
      }
      const pyKey = `${tb.year}:${tb.playerId}`;
      if (seenTenderBidByPlayerYear.has(pyKey)) {
        throw new Error(
          `Player ${tb.playerId} has duplicate municipal tender bids in year ${tb.year}`,
        );
      }
      seenTenderBidByPlayerYear.add(pyKey);
      if (tb.status === 'pending') {
        const matchHold = state.escrowHolds.find(
          (h) =>
            h.id === tb.holdId &&
            h.playerId === tb.playerId &&
            h.purpose === 'municipal_tender' &&
            h.amount === 100,
        );
        if (!matchHold) {
          throw new Error(`Pending MunicipalTenderBid ${tb.id} lacks matching $100 escrow hold`);
        }
      }
    }
    if (state.phase === 'game_over') {
      if (mt.remainingReserve !== 0) {
        throw new Error(
          `Municipal tender remainingReserve must be 0 at game_over, got ${mt.remainingReserve}`,
        );
      }
      if (mt.bids.some((b) => b.status === 'pending')) {
        throw new Error('Pending municipal tender bids cannot remain at game_over');
      }
    }
  }
  if (
    state.actualCityBudget !== reconciledActualBudget ||
    state.publishedCityBudget !== reconciledPublishedBudget ||
    state.termOperatingBudgetDelta !== reconciledTermDelta
  ) {
    throw new Error(
      `City budget mismatch: actual=${state.actualCityBudget} (reconciled ${reconciledActualBudget}), published=${state.publishedCityBudget} (reconciled ${reconciledPublishedBudget}), termDelta=${state.termOperatingBudgetDelta} (reconciled ${reconciledTermDelta})`,
    );
  }
  if (state.activeTerm !== null && state.activeTerm.operatingBudgetDelta !== state.termOperatingBudgetDelta) {
    throw new Error(
      `activeTerm.operatingBudgetDelta=${state.activeTerm.operatingBudgetDelta} disagrees with termOperatingBudgetDelta=${state.termOperatingBudgetDelta}`,
    );
  }
  if (state.phase === 'game_over' && state.publishedCityBudget !== state.actualCityBudget) {
    throw new Error(
      `Final year reconciliation violated: publishedCityBudget=${state.publishedCityBudget} !== actualCityBudget=${state.actualCityBudget}`,
    );
  }
  for (const id of state.playerOrder) {
    const p = getOwnValue(state.players, id)!;
    if (p.prestige !== reconciledPrestige.get(id)) {
      throw new Error(
        `Prestige mismatch for ${id}: state=${p.prestige}, ledgerReconciled=${String(reconciledPrestige.get(id))}`,
      );
    }
  }

  if (
    state.phase === 'phase3_after_market' ||
    state.phase === 'phase3_year_complete' ||
    state.phase === 'game_over'
  ) {
    if (state.lastMarketReport === null || state.lastMarketReport.year !== state.year) {
      throw new Error(
        `${state.phase} in year ${state.year} requires lastMarketReport.year === ${state.year}`,
      );
    }
  } else if (state.lastMarketReport !== null) {
    if (state.year < 2 || state.lastMarketReport.year !== state.year - 1) {
      throw new Error(
        `Inconsistent lastMarketReport.year (${state.lastMarketReport.year}) during year ${state.year} phase ${state.phase}`,
      );
    }
  }

  if (state.phase === 'phase3_year_complete' || state.phase === 'game_over') {
    if (state.lastAnnualSettlement === null || state.lastAnnualSettlement.year !== state.year) {
      throw new Error(
        `${state.phase} in year ${state.year} requires lastAnnualSettlement.year === ${state.year}`,
      );
    }
  } else if (state.lastAnnualSettlement !== null) {
    if (state.year < 2 || state.lastAnnualSettlement.year !== state.year - 1) {
      throw new Error(
        `Inconsistent lastAnnualSettlement.year (${state.lastAnnualSettlement.year}) during year ${state.year} phase ${state.phase}`,
      );
    }
  }

  if (state.phase === 'game_over') {
    if (state.year !== config.years.totalYears || state.finalScoring === null) {
      throw new Error(
        `game_over requires year === ${config.years.totalYears} and non-null finalScoring`,
      );
    }
    const stillActive = state.insurancePolicies.some((pol) => pol.status === 'active');
    if (stillActive) {
      throw new Error('Active insurance policies cannot carry beyond final year settlement');
    }
    if (state.escrowHolds.length > 0) {
      throw new Error(`Active escrow holds cannot remain at game_over (${state.escrowHolds.length} left)`);
    }
    if (state.wagers.some((w) => w.status === 'active')) {
      throw new Error('Active wagers cannot remain unsettled at game_over');
    }
  } else if (state.finalScoring !== null) {
    throw new Error(`finalScoring must be null prior to game_over (phase=${state.phase})`);
  }

  if (
    state.heat < 0 ||
    state.heat >= RECESSION_TRIGGER_HEAT ||
    !Number.isSafeInteger(state.heat)
  ) {
    throw new Error(
      `heat must be an integer in [0, ${RECESSION_TRIGGER_HEAT - 1}] (reaching ${RECESSION_TRIGGER_HEAT} resets to ${RECESSION_RESET_HEAT} with isRecession=true), got ${String(state.heat)}`,
    );
  }
  if (state.isRecession && state.heat >= RECESSION_EXIT_HEAT) {
    throw new Error(
      `Contradictory recession state: isRecession=true requires heat < ${RECESSION_EXIT_HEAT}, got ${state.heat}`,
    );
  }
  if (state.isRecession !== (state.macroState === 'recession')) {
    throw new Error(
      `Contradictory macro state: isRecession=${String(state.isRecession)} disagrees with macroState="${state.macroState}"`,
    );
  }
  const expectedMacro = deriveMacroState(state.heat, state.isRecession);
  if (state.macroState !== expectedMacro) {
    throw new Error(
      `macroState="${state.macroState}" does not match derived macro state "${expectedMacro}" (heat=${state.heat}, isRecession=${String(state.isRecession)})`,
    );
  }

  const policyIds = new Set<string>();
  for (const pol of state.insurancePolicies) {
    if (policyIds.has(pol.id)) {
      throw new Error(`Duplicate insurance policy id: ${pol.id}`);
    }
    policyIds.add(pol.id);
    if (!Object.hasOwn(state.players, pol.playerId)) {
      throw new Error(`Insurance policy ${pol.id} references unknown player ${pol.playerId}`);
    }
    assertPositiveSafeInteger(pol.premiumPaid, `insurancePolicy.premiumPaid(${pol.id})`);
    if (pol.expiresYear > config.years.totalYears || pol.expiresYear < pol.purchasedYear) {
      throw new Error(
        `Insurance policy ${pol.id} has invalid active window [${pol.purchasedYear}, ${pol.expiresYear}]`,
      );
    }
  }

  if (state.phase === 'phase2_negotiation' && state.phase2LockedBankDebt !== null) {
    throw new Error('phase2LockedBankDebt must be null during phase2_negotiation');
  }
  if (state.phase2LockedBankDebt !== null) {
    for (const pid of state.playerOrder) {
      const locked = getOwnValue(state.phase2LockedBankDebt, pid);
      if (locked === undefined || !Number.isSafeInteger(locked) || locked < 0) {
        throw new Error(`Invalid phase2LockedBankDebt for player ${pid}: ${String(locked)}`);
      }
    }
  }

  if (
    state.lastMarketReport !== null &&
    state.lastMarketReport.feeReconciliation.discrepancy !== 0
  ) {
    throw new Error(
      `lastMarketReport fee reconciliation discrepancy=${state.lastMarketReport.feeReconciliation.discrepancy}`,
    );
  }

  const tradeOfferIds = new Set<string>();
  for (const offer of state.directTradeOffers) {
    if (tradeOfferIds.has(offer.id)) {
      throw new Error(`Duplicate directTradeOffer id: ${offer.id}`);
    }
    tradeOfferIds.add(offer.id);
    if (
      !Object.hasOwn(state.players, offer.proposerId) ||
      !Object.hasOwn(state.players, offer.counterpartyId) ||
      !Object.hasOwn(state.players, offer.sellerId) ||
      !Object.hasOwn(state.players, offer.buyerId)
    ) {
      throw new Error(`DirectTradeOffer ${offer.id} references unknown player`);
    }
    assertPositiveSafeInteger(offer.shareAmount, `directTradeOffer.shareAmount(${offer.id})`);
    assertNonNegativeSafeInteger(offer.cashPrice, `directTradeOffer.cashPrice(${offer.id})`);
  }

  const contractOfferIds = new Set<string>();
  for (const offer of state.conditionalConstructionOffers) {
    if (contractOfferIds.has(offer.id)) {
      throw new Error(`Duplicate conditionalConstructionOffer id: ${offer.id}`);
    }
    contractOfferIds.add(offer.id);
    if (
      !Object.hasOwn(state.players, offer.proposerId) ||
      !Object.hasOwn(state.players, offer.counterpartyId) ||
      !Object.hasOwn(state.players, offer.builderPlayerId) ||
      !Object.hasOwn(state.players, offer.funderPlayerId)
    ) {
      throw new Error(`ConditionalConstructionOffer ${offer.id} references unknown player`);
    }
    assertPositiveSafeInteger(
      offer.funderContribution,
      `conditionalConstructionOffer.funderContribution(${offer.id})`,
    );
    assertPositiveSafeInteger(offer.totalCost, `conditionalConstructionOffer.totalCost(${offer.id})`);
    if (offer.funderContribution > offer.totalCost) {
      throw new Error(
        `ConditionalConstructionOffer ${offer.id} funderContribution ${offer.funderContribution} > totalCost ${offer.totalCost}`,
      );
    }
    if (offer.status === 'signed') {
      if (
        offer.constructionOrderId === null ||
        !state.constructionOrders.some((o) => o.id === offer.constructionOrderId && o.isContractLocked)
      ) {
        throw new Error(
          `Signed ConditionalConstructionOffer ${offer.id} missing matching locked construction order`,
        );
      }
    }
  }

  // Wave 07A: Unique non-null roles and non-overlapping objective cards when dealt.
  const assignedRoles = new Set<RoleId>();
  const dealtObjectives = new Set<ObjectiveId>();
  for (const pid of state.playerOrder) {
    const p = getOwnValue(state.players, pid)!;
    if (p.role !== null) {
      if (assignedRoles.has(p.role)) {
        throw new Error(`Duplicate role "${p.role}" assigned to multiple players`);
      }
      assignedRoles.add(p.role);
    }
    for (const cand of p.objectiveCandidates) {
      if (dealtObjectives.has(cand)) {
        throw new Error(`Objective card "${cand}" was dealt more than once`);
      }
      dealtObjectives.add(cand);
    }
    if (p.secretObjective !== null && p.objectiveCandidates.length > 0 && !p.objectiveCandidates.includes(p.secretObjective)) {
      throw new Error(`Player ${pid} selected objective "${p.secretObjective}" not in dealt candidates`);
    }
  }

  // Wave 07C & 07D: P2P loans, pledges, and advanced contract bounds (no double-pledging, no contracts past Year 12).
  const loanIds = new Set<string>();
  for (const loan of state.p2pLoans) {
    if (loanIds.has(loan.id)) {
      throw new Error(`Duplicate P2P loan id: ${loan.id}`);
    }
    loanIds.add(loan.id);
    if (!Object.hasOwn(state.players, loan.lenderId) || !Object.hasOwn(state.players, loan.borrowerId)) {
      throw new Error(`P2P loan ${loan.id} references unknown player`);
    }
    assertPositiveSafeInteger(loan.principal, `p2pLoan.principal(${loan.id})`);
    assertNonNegativeSafeInteger(loan.remainingPrincipal, `p2pLoan.remainingPrincipal(${loan.id})`);
    if (loan.maturityYear > config.years.totalYears || loan.maturityYear < loan.originYear) {
      throw new Error(`P2P loan ${loan.id} maturityYear ${loan.maturityYear} out of range`);
    }
    if (state.phase === 'game_over' && loan.status === 'active') {
      throw new Error(`Active P2P loan ${loan.id} remained unsettled at game_over`);
    }
  }

  // Verify no player has double-pledged or antitrust+pledge overcommitted shares on any tile.
  for (const tile of state.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    for (const pid of state.playerOrder) {
      const owned = getPlayerShares(tile, pid);
      const pledged = getPledgedSharesOnTile(state, tile.index, pid);
      const antiLocked = getLockedAntitrustSharesOnTile(state, tile.index, pid);
      if (pledged + antiLocked > owned) {
        throw new Error(
          `Tile ${tile.index} player ${pid} encumbered shares (pledged=${pledged} + antitrust=${antiLocked}) exceed owned=${owned}`,
        );
      }
    }
  }

  for (const c of state.revenueSharingContracts) {
    if (c.endYear > config.years.totalYears || c.endYear < c.startYear) {
      throw new Error(`RevenueSharingContract ${c.id} endYear ${c.endYear} out of bounds`);
    }
    if (state.phase === 'game_over' && c.status === 'active') {
      throw new Error(`Active RevenueSharingContract ${c.id} remained unsettled at game_over`);
    }
  }
  for (const w of state.wagers) {
    if (w.targetYear > config.years.totalYears || w.targetYear < 1) {
      throw new Error(`WagerContract ${w.id} targetYear ${w.targetYear} out of bounds`);
    }
    if (state.phase === 'game_over' && w.status === 'active') {
      throw new Error(`Active WagerContract ${w.id} remained unsettled at game_over`);
    }
  }
  for (const pl of state.politicalPledges) {
    if (pl.targetYear > config.years.totalYears || pl.targetYear < 1) {
      throw new Error(`PoliticalPledge ${pl.id} targetYear ${pl.targetYear} out of bounds`);
    }
    if (state.phase === 'game_over' && pl.status === 'active') {
      throw new Error(`Active PoliticalPledge ${pl.id} remained unsettled at game_over`);
    }
  }
  for (const sc of state.supplyContracts) {
    if (sc.endYear > config.years.totalYears || sc.endYear < sc.startYear) {
      throw new Error(`SupplyContract ${sc.id} endYear ${sc.endYear} out of bounds`);
    }
    if (state.phase === 'game_over' && sc.status === 'active') {
      throw new Error(`Active SupplyContract ${sc.id} remained unsettled at game_over`);
    }
  }
}
