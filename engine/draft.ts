import { isTileOwned, isYear0DraftableTile, recomputeAllAttractions } from './map.ts';
import { appendLedger, getFreeCash, transitionToYear, updatePlayer, updateTile } from './state.ts';
import type { CommandResult, GameConfig, GameState, LedgerEntry, PlayerId } from './types.ts';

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

  const player = Object.hasOwn(state.players, playerId) ? state.players[playerId] : undefined;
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

  // When all players finish drafting Year 0 land, enter Year 1 (roles/objectives are placeholders when disabled).
  if (next.draftCursor >= next.draftOrder.length) {
    const started = transitionToYear(next, 1, false, config);
    next = started.state;
    entries.push(...started.entries);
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
