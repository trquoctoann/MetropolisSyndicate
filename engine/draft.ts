import { usesWave07Year0Setup } from './config.ts';
import { isTileOwned, isYear0DraftableTile, recomputeAllAttractions } from './map.ts';
import { shuffleDeterministic } from './rng.ts';
import { getOwnValue } from './shares.ts';
import { appendLedger, getFreeCash, transitionToYear, updatePlayer, updateTile } from './state.ts';
import type {
  CommandResult,
  GameConfig,
  GameState,
  LedgerEntry,
  ObjectiveId,
  PlayerId,
  RoleId,
} from './types.ts';

/**
 * Canonical display order of all six roles per GDD Section 10.
 * Used for role selection display and deterministic Year 0 timeout fallback.
 */
export const ALL_ROLE_IDS: readonly RoleId[] = Object.freeze([
  'banker',
  'politician',
  'builder',
  'shark',
  'media_mogul',
  'infrastructure_king',
]);

export interface RoleCatalogEntry {
  readonly id: RoleId;
  readonly name: string;
  readonly summary: string;
}

export const ROLE_CATALOG: Readonly<Record<RoleId, RoleCatalogEntry>> = Object.freeze({
  banker: Object.freeze({
    id: 'banker',
    name: 'Banker',
    summary:
      '-2pp bank interest; +10% bonus on timely P2P interest (principal >= $200, rate capped at base + 4pp, max $200/yr)',
  }),
  politician: Object.freeze({
    id: 'politician',
    name: 'Politician',
    summary: '+1 election vote; 30% lower covert action and vote-filing costs',
  }),
  builder: Object.freeze({
    id: 'builder',
    name: 'Construction Tycoon',
    summary: '20% lower construction and upgrade costs; 10% lower maintenance on managed tiles',
  }),
  shark: Object.freeze({
    id: 'shark',
    name: 'Speculation Shark',
    summary: 'Priority in auction ties; 10% purchase refund on winning a public liquidation auction',
  }),
  media_mogul: Object.freeze({
    id: 'media_mogul',
    name: 'Media Mogul',
    summary: 'Personal park Prestige x1.5; free once-per-term private embezzlement log inspection',
  }),
  infrastructure_king: Object.freeze({
    id: 'infrastructure_king',
    name: 'Infrastructure King',
    summary: 'Admin fee exemption for first 6 managed R/I/C tiles; hub base fee increases from 6% to 8%',
  }),
});

/**
 * Canonical 12-card secret objective deck per GDD Section 10.
 */
export const ALL_OBJECTIVE_IDS: readonly ObjectiveId[] = Object.freeze([
  'industrial_king',
  'green_architect',
  'wall_street_phantom',
  'supreme_leader',
  'cash_fortress',
  'supply_chain_network',
  'transit_tycoon',
  'city_creditor',
  'district_overlord',
  'recession_hunter',
  'guardian_of_justice',
  'professional_manager',
]);

export interface ObjectiveCatalogEntry {
  readonly id: ObjectiveId;
  readonly name: string;
  readonly points: number;
  readonly requirement: string;
}

export const OBJECTIVE_CATALOG: Readonly<Record<ObjectiveId, ObjectiveCatalogEntry>> = Object.freeze({
  industrial_king: Object.freeze({
    id: 'industrial_king',
    name: 'Industrial King',
    points: 1000,
    requirement: 'Be ownerCEO of at least 4 Industrial (I) tiles at level 2 or above',
  }),
  green_architect: Object.freeze({
    id: 'green_architect',
    name: 'Green Architect',
    points: 1000,
    requirement: 'At least 350 Prestige and strictly less than 50% ownership in every I tile',
  }),
  wall_street_phantom: Object.freeze({
    id: 'wall_street_phantom',
    name: 'Ghost of Wall Street',
    points: 900,
    requirement: 'Own 10%–40% inclusive in at least 7 distinct tiles',
  }),
  supreme_leader: Object.freeze({
    id: 'supreme_leader',
    name: 'Supreme Leader',
    points: 1100,
    requirement:
      'Complete at least one full elected term without removal, ending outside recession with revenue growth or operating budget delta >= $400',
  }),
  cash_fortress: Object.freeze({
    id: 'cash_fortress',
    name: 'Cash Fortress',
    points: 900,
    requirement: 'At least $3,000 cash, zero debt (bank + P2P), and ownerCEO of at least 4 developed tiles',
  }),
  supply_chain_network: Object.freeze({
    id: 'supply_chain_network',
    name: 'Supply Chain Network',
    points: 1000,
    requirement: 'Own at least 50% in at least one each of R, I, C, P, and hub',
  }),
  transit_tycoon: Object.freeze({
    id: 'transit_tycoon',
    name: 'Transit Tycoon',
    points: 1000,
    requirement: 'Be ownerCEO of at least 2 hubs with at least $800 cumulative hub revenue',
  }),
  city_creditor: Object.freeze({
    id: 'city_creditor',
    name: 'City Creditor',
    points: 950,
    requirement:
      'Collect at least $250 in capped P2P interest (up to base rate + 4pp) across at least 2 different opponents who each borrowed >= $300 per qualifying loan',
  }),
  district_overlord: Object.freeze({
    id: 'district_overlord',
    name: 'District Baron',
    points: 1000,
    requirement: 'Own strictly more than 50% in at least 4 of 6 buildable plots in one district',
  }),
  recession_hunter: Object.freeze({
    id: 'recession_hunter',
    name: 'Recession Hunter',
    points: 900,
    requirement: 'Buy at least 2 Bank liquidation lots or receive at least 1 recession insurance payout',
  }),
  guardian_of_justice: Object.freeze({
    id: 'guardian_of_justice',
    name: 'Guardian of Justice',
    points: 950,
    requirement: 'Complete at least 1 successful audit or finish with 850 credit and >= $200 bank interest paid',
  }),
  professional_manager: Object.freeze({
    id: 'professional_manager',
    name: 'Professional Manager',
    points: 1000,
    requirement: 'Earn at least $600 from CEO delegation or management fees on tiles with < 50% ownership',
  }),
});

export function getAvailableYear0DraftTiles(
  state: GameState,
  config: GameConfig,
): readonly number[] {
  const available: number[] = [];
  for (const tile of state.tiles) {
    if (isYear0DraftableTile(tile, config) && !isTileOwned(tile)) {
      available.push(tile.index);
    }
  }
  return available;
}

export function getCurrentDraftPlayer(state: GameState): PlayerId | null {
  if (state.phase !== 'year0_land_draft') {
    return null;
  }
  return state.draftOrder[state.draftCursor] ?? null;
}

export function getCurrentRoleDraftPlayer(state: GameState): PlayerId | null {
  if (state.phase !== 'year0_role_draft') {
    return null;
  }
  return state.roleDraftOrder[state.roleDraftCursor] ?? null;
}

/**
 * Deals two private objective cards per player without replacement from the deterministically
 * shuffled 12-card deck and transitions to year0_objective_draft (GDD Section 1).
 */
function enterObjectiveDraftStage(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  const shuffled = shuffleDeterministic(state.rngState, ALL_OBJECTIVE_IDS);
  let next: GameState = {
    ...state,
    rngState: shuffled.state,
    phase: 'year0_objective_draft',
  };
  const entries: LedgerEntry[] = [];

  for (let i = 0; i < next.playerOrder.length; i++) {
    const pid = next.playerOrder[i]!;
    const cardA = shuffled.items[i * 2]!;
    const cardB = shuffled.items[i * 2 + 1]!;
    next = updatePlayer(next, pid, (p) => ({
      ...p,
      objectiveCandidates: [cardA, cardB],
      secretObjective: null,
    }));
    const dealt = appendLedger(next, {
      step: 'year0_objective_draft',
      kind: 'objective_dealt',
      playerId: pid,
      detail: { candidates: [cardA, cardB] },
    });
    next = dealt.state;
    entries.push(dealt.entry);
  }

  // Confirm config reference stays validated.
  void config;
  return { state: next, entries };
}

/**
 * Advances cleanly from the end of Year 0 land draft into role draft (if enabled under schema 1.2.0),
 * objective draft (if enabled under schema 1.2.0), or directly into Year 1 (preserving historical
 * schema 1.1.0 replays and disabled-module behavior).
 */
function advanceAfterYear0LandDraft(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (!usesWave07Year0Setup(config)) {
    return transitionToYear(state, 1, false, config);
  }
  if (config.modules.rolesEnabled) {
    return {
      state: {
        ...state,
        phase: 'year0_role_draft',
        roleDraftOrder: [...state.draftOrder].reverse(),
        roleDraftCursor: 0,
        availableRoles: [...ALL_ROLE_IDS],
      },
      entries: [],
    };
  }
  if (config.modules.objectivesEnabled) {
    return enterObjectiveDraftStage(state, config);
  }
  return transitionToYear(state, 1, false, config);
}

function advanceAfterYear0RoleDraft(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  if (config.modules.objectivesEnabled) {
    return enterObjectiveDraftStage(state, config);
  }
  return transitionToYear(state, 1, false, config);
}

function executeYear0LandPick(
  state: GameState,
  playerId: PlayerId,
  tileIndex: number,
  isTimeout: boolean,
  config: GameConfig,
): CommandResult {
  if (state.year !== 0 || state.phase !== 'year0_land_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Year 0 land draft is only allowed during year0_land_draft phase',
      },
      state,
    };
  }

  const expectedPlayer = getCurrentDraftPlayer(state);
  if (expectedPlayer !== playerId) {
    return {
      ok: false,
      error: {
        code: 'NOT_YOUR_TURN',
        message: `Expected player "${String(expectedPlayer)}" to draft land, got "${playerId}"`,
      },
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

  if (typeof tileIndex !== 'number' || !Number.isSafeInteger(tileIndex)) {
    return {
      ok: false,
      error: { code: 'INVALID_TILE', message: 'Tile index must be a safe integer' },
      state,
    };
  }

  const tile = state.tiles[tileIndex];
  if (!tile) {
    return {
      ok: false,
      error: { code: 'INVALID_TILE', message: `Tile index ${tileIndex} does not exist` },
      state,
    };
  }

  if (tile.kind === 'hub') {
    return {
      ok: false,
      error: { code: 'HUB_NOT_DRAFTABLE', message: `Hub tile ${tileIndex} cannot be drafted in Year 0` },
      state,
    };
  }

  if (!isYear0DraftableTile(tile, config)) {
    return {
      ok: false,
      error: {
        code: 'TILE_NOT_DRAFTABLE',
        message: `Tile ${tileIndex} is not a Year 0 draftable Q1/Q2 buildable tile`,
      },
      state,
    };
  }

  if (isTileOwned(tile)) {
    return {
      ok: false,
      error: { code: 'TILE_ALREADY_OWNED', message: `Tile ${tileIndex} is already owned` },
      state,
    };
  }

  const price = tile.basePrice;
  if (getFreeCash(player) < price) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${playerId}" needs $${price} free cash to draft tile ${tileIndex}`,
      },
      state,
    };
  }

  const initialShares = config.years.initialSharesPerTile;
  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    cash: p.cash - price,
  }));

  next = updateTile(next, tileIndex, (t) => ({
    ...t,
    shares: { [playerId]: initialShares },
    bankShares: 0,
    totalShares: initialShares,
    ownerCEO: playerId,
    actingCEO: playerId,
    acquiredYear: 0,
  }));

  next = {
    ...next,
    tiles: recomputeAllAttractions(next.tiles, config),
    draftCursor: next.draftCursor + 1,
  };

  const entries: LedgerEntry[] = [];
  if (isTimeout) {
    const timeoutEntry = appendLedger(next, {
      step: 'year0_draft',
      kind: 'land_draft_timeout_selection',
      playerId,
      tileIndex,
      detail: { selectedLowestIndex: tileIndex },
    });
    next = timeoutEntry.state;
    entries.push(timeoutEntry.entry);
  }

  const purchaseEntry = appendLedger(next, {
    step: 'year0_draft',
    kind: 'land_draft_purchase',
    playerId,
    tileIndex,
    cashDelta: -price,
    sharesDelta: initialShares,
    detail: { price, sharesGranted: initialShares, timeout: isTimeout },
  });
  next = purchaseEntry.state;
  entries.push(purchaseEntry.entry);

  if (next.draftCursor >= next.draftOrder.length) {
    const advanced = advanceAfterYear0LandDraft(next, config);
    next = advanced.state;
    entries.push(...advanced.entries);
  }

  return { ok: true, state: next, ledgerEntries: entries };
}

export function handleYear0DraftLand(
  state: GameState,
  playerId: PlayerId,
  tileIndex: number,
  config: GameConfig,
): CommandResult {
  return executeYear0LandPick(state, playerId, tileIndex, false, config);
}

/**
 * Timeout branch per GDD Section 1:
 * Each player has 15 seconds. On timeout, take the eligible plot with the lowest index. Exclude hubs.
 */
export function handleYear0DraftLandTimeout(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): CommandResult {
  if (state.year !== 0 || state.phase !== 'year0_land_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Year 0 land draft timeout is only valid during year0_land_draft phase',
      },
      state,
    };
  }
  const available = getAvailableYear0DraftTiles(state, config);
  const lowestIndex = available[0];
  if (lowestIndex === undefined) {
    return {
      ok: false,
      error: { code: 'NO_DRAFTABLE_TILES', message: 'No valid Q1/Q2 buildable tiles remaining' },
      state,
    };
  }
  return executeYear0LandPick(state, playerId, lowestIndex, true, config);
}

function executeYear0RolePick(
  state: GameState,
  playerId: PlayerId,
  role: RoleId,
  isTimeout: boolean,
  config: GameConfig,
): CommandResult {
  if (!config.modules.rolesEnabled) {
    return {
      ok: false,
      error: { code: 'ROLES_DISABLED', message: 'Roles module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year !== 0 || state.phase !== 'year0_role_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Role selection is only allowed during year0_role_draft phase',
      },
      state,
    };
  }
  const expectedPlayer = getCurrentRoleDraftPlayer(state);
  if (expectedPlayer !== playerId) {
    return {
      ok: false,
      error: {
        code: 'NOT_YOUR_TURN',
        message: `Expected player "${String(expectedPlayer)}" to select a role, got "${playerId}"`,
      },
      state,
    };
  }
  if (!getOwnValue(state.players, playerId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (!ALL_ROLE_IDS.includes(role)) {
    return {
      ok: false,
      error: { code: 'INVALID_ROLE', message: `Unknown role "${String(role)}"` },
      state,
    };
  }
  if (!state.availableRoles.includes(role)) {
    return {
      ok: false,
      error: { code: 'ROLE_ALREADY_TAKEN', message: `Role "${role}" is no longer available` },
      state,
    };
  }

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    role,
  }));
  next = {
    ...next,
    availableRoles: next.availableRoles.filter((r) => r !== role),
    roleDraftCursor: next.roleDraftCursor + 1,
  };

  const entries: LedgerEntry[] = [];
  if (isTimeout) {
    const toEntry = appendLedger(next, {
      step: 'year0_role_draft',
      kind: 'role_timeout_selection',
      playerId,
      detail: { selectedFirstEligibleRole: role },
    });
    next = toEntry.state;
    entries.push(toEntry.entry);
  }

  const pickEntry = appendLedger(next, {
    step: 'year0_role_draft',
    kind: 'role_selected',
    playerId,
    detail: { role, timeout: isTimeout },
  });
  next = pickEntry.state;
  entries.push(pickEntry.entry);

  if (next.roleDraftCursor >= next.roleDraftOrder.length) {
    const advanced = advanceAfterYear0RoleDraft(next, config);
    next = advanced.state;
    entries.push(...advanced.entries);
  }

  return { ok: true, state: next, ledgerEntries: entries };
}

export function handleYear0SelectRole(
  state: GameState,
  playerId: PlayerId,
  role: RoleId,
  config: GameConfig,
): CommandResult {
  return executeYear0RolePick(state, playerId, role, false, config);
}

/**
 * Deterministic role timeout per GDD Section 1 Proposal:
 * Take the first remaining eligible role in canonical display order.
 */
export function handleYear0SelectRoleTimeout(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): CommandResult {
  if (!config.modules.rolesEnabled) {
    return {
      ok: false,
      error: { code: 'ROLES_DISABLED', message: 'Roles module is disabled in this game configuration' },
      state,
    };
  }
  if (state.year !== 0 || state.phase !== 'year0_role_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Role selection timeout is only valid during year0_role_draft phase',
      },
      state,
    };
  }
  const firstRole = state.availableRoles[0];
  if (!firstRole) {
    return {
      ok: false,
      error: { code: 'NO_AVAILABLE_ROLES', message: 'No remaining roles available' },
      state,
    };
  }
  return executeYear0RolePick(state, playerId, firstRole, true, config);
}

function executeYear0ObjectivePick(
  state: GameState,
  playerId: PlayerId,
  objective: ObjectiveId,
  isTimeout: boolean,
  config: GameConfig,
): CommandResult {
  if (!config.modules.objectivesEnabled) {
    return {
      ok: false,
      error: {
        code: 'OBJECTIVES_DISABLED',
        message: 'Secret objectives module is disabled in this game configuration',
      },
      state,
    };
  }
  if (state.year !== 0 || state.phase !== 'year0_objective_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Objective selection is only allowed during year0_objective_draft phase',
      },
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
  if (player.secretObjective !== null) {
    return {
      ok: false,
      error: {
        code: 'OBJECTIVE_ALREADY_SELECTED',
        message: `Player "${playerId}" has already selected their secret objective`,
      },
      state,
    };
  }
  if (!player.objectiveCandidates.includes(objective)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_OBJECTIVE_CHOICE',
        message: `Objective "${String(objective)}" is not among player "${playerId}" dealt candidates`,
      },
      state,
    };
  }

  let next = updatePlayer(state, playerId, (p) => ({
    ...p,
    secretObjective: objective,
  }));

  const entries: LedgerEntry[] = [];
  if (isTimeout) {
    const toEntry = appendLedger(next, {
      step: 'year0_objective_draft',
      kind: 'objective_timeout_selection',
      playerId,
      detail: { selectedFirstCandidate: objective },
    });
    next = toEntry.state;
    entries.push(toEntry.entry);
  }

  const selEntry = appendLedger(next, {
    step: 'year0_objective_draft',
    kind: 'objective_selected',
    playerId,
    detail: { objective, timeout: isTimeout },
  });
  next = selEntry.state;
  entries.push(selEntry.entry);

  const allSelected = next.playerOrder.every(
    (pid) => getOwnValue(next.players, pid)!.secretObjective !== null,
  );
  if (allSelected) {
    const started = transitionToYear(next, 1, false, config);
    next = started.state;
    entries.push(...started.entries);
  }

  return { ok: true, state: next, ledgerEntries: entries };
}

export function handleYear0SelectObjective(
  state: GameState,
  playerId: PlayerId,
  objective: ObjectiveId,
  config: GameConfig,
): CommandResult {
  return executeYear0ObjectivePick(state, playerId, objective, false, config);
}

/**
 * Deterministic objective timeout per GDD Section 1 Proposal:
 * Take the first dealt candidate in display order.
 */
export function handleYear0SelectObjectiveTimeout(
  state: GameState,
  playerId: PlayerId,
  config: GameConfig,
): CommandResult {
  if (!config.modules.objectivesEnabled) {
    return {
      ok: false,
      error: {
        code: 'OBJECTIVES_DISABLED',
        message: 'Secret objectives module is disabled in this game configuration',
      },
      state,
    };
  }
  if (state.year !== 0 || state.phase !== 'year0_objective_draft') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Objective selection timeout is only valid during year0_objective_draft phase',
      },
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
  const firstCandidate = player.objectiveCandidates[0];
  if (!firstCandidate) {
    return {
      ok: false,
      error: {
        code: 'NO_OBJECTIVE_CANDIDATES',
        message: `Player "${playerId}" has no dealt objective candidates`,
      },
      state,
    };
  }
  return executeYear0ObjectivePick(state, playerId, firstCandidate, true, config);
}
