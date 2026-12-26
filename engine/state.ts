import { DEFAULT_CONFIG, validateConfig } from './config.ts';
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
  getOwnValue,
  getPlayerShares,
  getPlayerTileBookValueRatio,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import type {
  BuildContractAuthorization,
  BuildingState,
  BuildingType,
  CeoDelegation,
  CoInvestorApproval,
  EscrowHold,
  GameConfig,
  GameState,
  LedgerEntry,
  LedgerEntryKind,
  MacroState,
  PlayerId,
  PlayerInput,
  PlayerState,
  Rational,
  RoleId,
  TileState,
  YearStartPlayerSnapshot,
  YearStartSnapshot,
} from './types.ts';

export function deriveMacroState(heat: number, isRecession: boolean): MacroState {
  if (isRecession) return 'recession';
  if (heat < 40) return 'recovery';
  if (heat < 70) return 'boom';
  if (heat < 90) return 'overheat';
  return 'recession';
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
  // Per GDD Section 6: cash (including escrowed cash not yet spent) + share Book values - debt
  let total = rational(player.cash, 1);
  for (const tile of state.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const shares = getPlayerShares(tile, playerId);
    if (shares <= 0) continue;
    const book = computeTileBookValue(tile, config);
    total = addRational(total, getPlayerTileBookValueRatio(tile, playerId, book));
  }
  total = subRational(total, rational(player.bankDebt, 1));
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
    cashDelta: input.cashDelta ?? 0,
    lockedCashDelta: input.lockedCashDelta ?? 0,
    apDelta: input.apDelta ?? 0,
    sharesDelta: input.sharesDelta ?? 0,
    cashAfter: player ? player.cash : null,
    lockedCashAfter: player ? player.lockedCash : null,
    freeCashAfter: player ? getFreeCash(player) : null,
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
  const holdId = `hold-${state.year}-${params.orderId}-${params.playerId}-${state.escrowHolds.length + 1}`;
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
      apRemaining: config.players.apPerYear,
      autoFundLimit: config.players.defaultAutoFundLimit,
      role: null,
      secretObjective: null,
      objectiveCandidates: [],
    };
  }

  const initialRng = createRngState(input.seed);
  const shuffled = shuffleDeterministic(initialRng, playerOrder);
  const draftOrder = shuffled.items;
  const tieOrder = [...draftOrder];

  const baseState: GameState = {
    seed: input.seed,
    config,
    configVersion: config.configVersion,
    gddVersion: config.gddVersion,
    rngState: shuffled.state,
    year: 0,
    phase: 'year0_land_draft',
    heat: config.years.initialHeat,
    isRecession: false,
    macroState: deriveMacroState(config.years.initialHeat, false),
    publishedCityBudget: 0,
    actualCityBudget: 0,
    termOperatingBudgetDelta: 0,
    playerOrder,
    draftOrder,
    draftCursor: 0,
    tieOrder,
    yearStartSnapshot: null,
    players,
    tiles: buildInitialTiles(config),
    escrowHolds: [],
    coInvestorApprovals: [],
    buildContractAuthorizations: [],
    sealedBids: [],
    constructionOrders: [],
    lastMarketReport: null,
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
      initialHeat: config.years.initialHeat,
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
  for (const playerId of state.playerOrder) {
    const p = state.players[playerId]!;
    updatedPlayers[playerId] = {
      ...p,
      apRemaining: config.players.apPerYear,
    };
  }

  let next: GameState = {
    ...state,
    year: nextYear,
    phase: 'phase2_negotiation',
    tieOrder: nextTieOrder,
    players: updatedPlayers,
    tiles: updatedTiles,
    coInvestorApprovals: [],
    buildContractAuthorizations: [],
    sealedBids: [],
    constructionOrders: [],
  };

  const snapshot = captureYearStartSnapshot(next, config);
  next = {
    ...next,
    yearStartSnapshot: snapshot,
  };

  const appended = appendLedger(next, {
    step: 'year_start',
    kind: 'year_started',
    detail: {
      year: nextYear,
      tieOrder: nextTieOrder,
      apResetTo: config.players.apPerYear,
    },
  });

  return { state: appended.state, entries: [appended.entry] };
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
    readonly autoFundLimit?: number;
    readonly role?: RoleId | null;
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
  const nextAutoFund =
    patch.autoFundLimit !== undefined
      ? assertNonNegativeSafeInteger(patch.autoFundLimit, 'autoFundLimit')
      : current.autoFundLimit;

  if (nextCredit < config.players.minCreditScore || nextCredit > config.players.maxCreditScore) {
    throw new RangeError(`creditScore ${nextCredit} out of bounds`);
  }

  const cashDelta = nextCash - current.cash;
  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: nextCash,
    creditScore: nextCredit,
    autoFundLimit: nextAutoFund,
    role: patch.role !== undefined ? patch.role : p.role,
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
  const nextHeat =
    patch.heat !== undefined ? assertSafeInteger(patch.heat, 'heat') : state.heat;
  if (nextHeat < 0 || nextHeat > 100) {
    throw new RangeError(`heat must be in [0, 100], got ${nextHeat}`);
  }
  const nextRecession = patch.isRecession ?? state.isRecession;
  return {
    ...state,
    heat: nextHeat,
    isRecession: nextRecession,
    macroState: deriveMacroState(nextHeat, nextRecession),
  };
}

/**
 * Strict invariant verifier for Wave 01-02 state integrity and double-entry ledger reconciliation.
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
  for (const id of state.playerOrder) {
    holdSums.set(id, 0);
  }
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
    assertNonNegativeSafeInteger(p.autoFundLimit, `autoFundLimit(${playerId})`);
    assertNonNegativeSafeInteger(p.apRemaining, `apRemaining(${playerId})`);
    if (p.apRemaining > config.players.apPerYear) {
      throw new Error(`apRemaining(${playerId})=${p.apRemaining} exceeds ${config.players.apPerYear}`);
    }
    if (p.lockedCash !== holdSums.get(playerId)) {
      throw new Error(
        `lockedCash(${playerId})=${p.lockedCash} does not match sum of active holds ${String(holdSums.get(playerId))}`,
      );
    }
    if (p.lockedCash > 0 && getFreeCash(p) < 0) {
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
        if (tile.ownerCEO !== null || tile.actingCEO !== null) {
          throw new Error(`100% Bank-owned tile ${i} cannot have CEO`);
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

  // Reconcile city budget and player prestige against Wave 02 ledger entries.
  let reconciledCityBudget = 0;
  const reconciledPrestige = new Map<PlayerId, number>();
  for (const id of state.playerOrder) {
    reconciledPrestige.set(id, 0);
  }
  for (const entry of state.ledger) {
    if (entry.kind === 'npc_spot_fee_to_city') {
      const amount = entry.detail.amount;
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) {
        throw new Error(`Invalid npc_spot_fee_to_city amount in ledger entry ${entry.id}`);
      }
      reconciledCityBudget += amount;
    } else if (entry.kind === 'park_prestige_awarded' && entry.playerId !== null) {
      const pts = entry.detail.prestigeAwarded;
      if (typeof pts !== 'number' || !Number.isSafeInteger(pts) || pts < 0) {
        throw new Error(`Invalid park_prestige_awarded amount in ledger entry ${entry.id}`);
      }
      reconciledPrestige.set(entry.playerId, (reconciledPrestige.get(entry.playerId) ?? 0) + pts);
    }
  }
  if (
    state.actualCityBudget !== reconciledCityBudget ||
    state.publishedCityBudget !== reconciledCityBudget ||
    state.termOperatingBudgetDelta !== reconciledCityBudget
  ) {
    throw new Error(
      `City budget mismatch: actual=${state.actualCityBudget}, published=${state.publishedCityBudget}, termDelta=${state.termOperatingBudgetDelta}, ledgerReconciled=${reconciledCityBudget}`,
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

  if (state.phase === 'phase3_after_market') {
    if (state.lastMarketReport === null || state.lastMarketReport.year !== state.year) {
      throw new Error(
        `phase3_after_market in year ${state.year} requires lastMarketReport.year === ${state.year}`,
      );
    }
  } else if (state.lastMarketReport !== null) {
    if (state.year < 2 || state.lastMarketReport.year !== state.year - 1) {
      throw new Error(
        `Inconsistent lastMarketReport.year (${state.lastMarketReport.year}) during year ${state.year} phase ${state.phase}`,
      );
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
}
