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
  assertSafeInteger,
  floorRational,
  rational,
  subRational,
  toSafeNumber,
} from './math.ts';
import { createRngState, shuffleDeterministic } from './rng.ts';
import {
  getPlayerTileBookValueRatio,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import type {
  BuildingState,
  CeoDelegation,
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
  const player = state.players[playerId];
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  // Per GDD Section 6: cash (including escrowed cash not yet spent) + share Book values - debt
  let total = rational(player.cash, 1);
  for (const tile of state.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const shares = tile.shares[playerId] ?? 0;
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
  const player = playerId !== null ? state.players[playerId] ?? null : null;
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
  const current = state.players[playerId];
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

export function createGame(input: CreateGameInput): GameState {
  const config = input.config ? validateConfig(input.config) : DEFAULT_CONFIG;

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
    sealedBids: [],
    constructionOrders: [],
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
  config: GameConfig = DEFAULT_CONFIG,
): GameState {
  const existing = state.tiles[setup.tileIndex];
  if (!existing || existing.kind === 'corner') {
    throw new RangeError(`Tile ${setup.tileIndex} cannot be configured with ownership`);
  }
  const bankShares = setup.bankShares ?? 0;
  assertNonNegativeSafeInteger(bankShares, 'bankShares');

  const cleanedShares: Record<PlayerId, number> = {};
  let sumPlayerShares = 0;
  for (const [playerId, count] of Object.entries(setup.shares)) {
    if (!state.players[playerId]) {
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
  config: GameConfig = DEFAULT_CONFIG,
): GameState {
  const current = state.players[playerId];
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

/**
 * Strict invariant verifier for Wave 01 state integrity and double-entry ledger reconciliation.
 */
export function assertStateInvariants(
  state: GameState,
  config: GameConfig = DEFAULT_CONFIG,
): void {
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

  // Verify escrow holds sum cleanly per player.
  const holdIds = new Set<string>();
  const holdSums: Record<PlayerId, number> = {};
  for (const id of state.playerOrder) {
    holdSums[id] = 0;
  }
  for (const hold of state.escrowHolds) {
    if (holdIds.has(hold.id)) {
      throw new Error(`Duplicate escrow hold id: ${hold.id}`);
    }
    holdIds.add(hold.id);
    if (!state.players[hold.playerId]) {
      throw new Error(`Escrow hold ${hold.id} references unknown player ${hold.playerId}`);
    }
    assertNonNegativeSafeInteger(hold.amount, `hold.amount(${hold.id})`);
    holdSums[hold.playerId] = (holdSums[hold.playerId] ?? 0) + hold.amount;
  }

  // Reconcile ledger cashDeltas and lockedCashDeltas against player balances.
  const ledgerCashSums: Record<PlayerId, number> = {};
  const ledgerLockedSums: Record<PlayerId, number> = {};
  for (const id of state.playerOrder) {
    ledgerCashSums[id] = config.players.initialCash;
    ledgerLockedSums[id] = 0;
  }
  for (const entry of state.ledger) {
    if (entry.playerId !== null) {
      if (ledgerCashSums[entry.playerId] === undefined) {
        throw new Error(`Ledger entry ${entry.id} references unknown player ${entry.playerId}`);
      }
      ledgerCashSums[entry.playerId]! += entry.cashDelta;
      ledgerLockedSums[entry.playerId]! += entry.lockedCashDelta;
    }
  }

  for (const playerId of state.playerOrder) {
    const p = state.players[playerId];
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
    if (p.lockedCash !== holdSums[playerId]) {
      throw new Error(
        `lockedCash(${playerId})=${p.lockedCash} does not match sum of active holds ${holdSums[playerId]}`,
      );
    }
    if (getFreeCash(p) < 0) {
      throw new Error(`Negative freeCash for ${playerId}: ${getFreeCash(p)}`);
    }
    if (p.cash !== ledgerCashSums[playerId]) {
      throw new Error(
        `Cash mismatch for ${playerId}: state=${p.cash}, ledgerReconciled=${ledgerCashSums[playerId]}`,
      );
    }
    if (p.lockedCash !== ledgerLockedSums[playerId]) {
      throw new Error(
        `Locked cash mismatch for ${playerId}: state=${p.lockedCash}, ledgerReconciled=${ledgerLockedSums[playerId]}`,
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
      if (!state.players[pid]) {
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
        if (tile.ownerCEO === null || !tile.shares[tile.ownerCEO]) {
          throw new Error(`Owned tile ${i} has invalid ownerCEO=${String(tile.ownerCEO)}`);
        }
        const maxPlayerShares = Math.max(...Object.values(tile.shares));
        if (tile.shares[tile.ownerCEO] !== maxPlayerShares) {
          throw new Error(`Tile ${i} ownerCEO=${tile.ownerCEO} does not hold max shares`);
        }
      }
      const expectedAttraction = computeTileAttraction(state.tiles, i, config);
      if (tile.attraction !== expectedAttraction) {
        throw new Error(
          `Tile ${i} attraction=${tile.attraction} != computed ${expectedAttraction}`,
        );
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
}
