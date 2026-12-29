import {
  allocateHamilton,
  compareRational,
  rational,
  roundHalfUpBigInt,
  toSafeNumber,
} from './math.ts';
import type {
  GameConfig,
  GameState,
  PlayerId,
  Rational,
  TileState,
  YearStartSnapshot,
} from './types.ts';

export const BANK_BUCKET_KEY = '__BANK__';
export const RESERVED_PLAYER_IDS: readonly string[] = Object.freeze([
  BANK_BUCKET_KEY,
  '__proto__',
  'constructor',
  'prototype',
]);

const HAMILTON_BANK_KEY = 'BANK';
const HAMILTON_PLAYER_PREFIX = 'P:';

/**
 * Own-property lookup preventing Object.prototype methods (e.g. toString, valueOf, hasOwnProperty)
 * from leaking when player-keyed records are queried for a missing key.
 */
export function getOwnValue<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function getPlayerShares(tile: TileState, playerId: PlayerId): number {
  return getOwnValue(tile.shares, playerId) ?? 0;
}

export function getPlayerOwnershipRatio(tile: TileState, playerId: PlayerId): Rational {
  if (tile.totalShares <= 0) {
    return rational(0n, 1n);
  }
  return rational(getPlayerShares(tile, playerId), tile.totalShares);
}

/**
 * Exact book value of a player's shares on a tile as a Rational (never prematurely rounded).
 */
export function getPlayerTileBookValueRatio(
  tile: TileState,
  playerId: PlayerId,
  tileBookValue: number,
): Rational {
  if (tile.totalShares <= 0 || tileBookValue === 0) {
    return rational(0n, 1n);
  }
  const shares = getPlayerShares(tile, playerId);
  if (shares <= 0) {
    return rational(0n, 1n);
  }
  return rational(BigInt(tileBookValue) * BigInt(shares), BigInt(tile.totalShares));
}

/**
 * Standard tie-break per GDD Section 1:
 * 1. Lower year-start NetWorth wins
 * 2. Higher year-start creditScore wins
 * 3. Earlier position in tieOrder wins
 * Returns < 0 if playerA wins over playerB, > 0 if playerB wins, 0 if identical.
 */
export function compareStandardTieBreak(
  playerA: PlayerId,
  playerB: PlayerId,
  snapshot: YearStartSnapshot | null,
  fallbackTieOrder: readonly PlayerId[],
): number {
  if (playerA === playerB) return 0;

  if (snapshot !== null) {
    const snapA = getOwnValue(snapshot.players, playerA);
    const snapB = getOwnValue(snapshot.players, playerB);
    if (snapA && snapB) {
      const nwCmp = compareRational(snapA.netWorth, snapB.netWorth);
      if (nwCmp !== 0) {
        return nwCmp;
      }
      if (snapA.creditScore !== snapB.creditScore) {
        return snapB.creditScore - snapA.creditScore;
      }
    }
    const orderA = snapshot.tieOrder.indexOf(playerA);
    const orderB = snapshot.tieOrder.indexOf(playerB);
    if (orderA !== orderB) {
      return orderA - orderB;
    }
  }

  const fallbackA = fallbackTieOrder.indexOf(playerA);
  const fallbackB = fallbackTieOrder.indexOf(playerB);
  return fallbackA - fallbackB;
}

/**
 * Auction tie-break per GDD Section 1 & 3.1:
 * Shark role priority (when roles are enabled), then standard tie-break.
 */
export function compareAuctionTieBreak(
  playerA: PlayerId,
  playerB: PlayerId,
  state: GameState,
  config: GameConfig,
): number {
  if (playerA === playerB) return 0;
  if (config.modules.rolesEnabled) {
    const isAShark = getOwnValue(state.players, playerA)?.role === 'shark';
    const isBShark = getOwnValue(state.players, playerB)?.role === 'shark';
    if (isAShark !== isBShark) {
      return isAShark ? -1 : 1;
    }
  }
  return compareStandardTieBreak(playerA, playerB, state.yearStartSnapshot, state.tieOrder);
}

/**
 * Determine ownerCEO per GDD Section 3.2:
 * - Player holding the most shares (no 25% floor).
 * - Bank never votes and never becomes CEO.
 * - On tie: keep previous ownerCEO if still tied for max, else standard tie-break.
 */
export function resolveOwnerCEO(
  tile: TileState,
  snapshot: YearStartSnapshot | null,
  fallbackTieOrder: readonly PlayerId[],
): PlayerId | null {
  let maxShares = 0;
  const tiedPlayers: PlayerId[] = [];

  for (const [playerId, count] of Object.entries(tile.shares)) {
    if (count <= 0) continue;
    if (count > maxShares) {
      maxShares = count;
      tiedPlayers.length = 0;
      tiedPlayers.push(playerId);
    } else if (count === maxShares) {
      tiedPlayers.push(playerId);
    }
  }

  if (tiedPlayers.length === 0) {
    return null;
  }
  if (tiedPlayers.length === 1) {
    return tiedPlayers[0]!;
  }
  if (tile.ownerCEO !== null && tiedPlayers.includes(tile.ownerCEO)) {
    return tile.ownerCEO;
  }

  const sorted = [...tiedPlayers].sort((a, b) =>
    compareStandardTieBreak(a, b, snapshot, fallbackTieOrder),
  );
  return sorted[0]!;
}

/**
 * Compute new shares to issue per GDD Section 3.2:
 * round(S * 0.70 * C / max(Book before build, 100))
 * Uses exact bigint half-up rounding.
 */
export function computeNewSharesToIssue(
  totalSharesBefore: number,
  buildCost: number,
  bookBeforeBuild: number,
  config: GameConfig,
): number {
  if (totalSharesBefore <= 0 || buildCost <= 0) {
    return 0;
  }
  const denomBook = Math.max(bookBeforeBuild, config.construction.shareIssuanceBookFloor);
  const num =
    BigInt(totalSharesBefore) *
    BigInt(config.construction.bookBuildWeightNumerator) *
    BigInt(buildCost);
  const den = BigInt(config.construction.bookBuildWeightDenominator) * BigInt(denomBook);
  return toSafeNumber(roundHalfUpBigInt(num, den), 'newSharesToIssue');
}

/**
 * Compute invited pro-rata contributions for all shareholders on a tile using Hamilton.
 * Per GDD Section 3.2 & Section 1: tie-break by player tieOrder; Bank (if holding shares)
 * gets its proportional bucket as unsubscribed shortfall (Bank never funds).
 */
export function computeInvitedContributions(
  tile: TileState,
  cost: number,
  tieOrder: readonly PlayerId[],
): {
  readonly playerInvites: Readonly<Record<PlayerId, number>>;
  readonly bankUnfundedShare: number;
} {
  if (cost === 0 || tile.totalShares <= 0) {
    return { playerInvites: {}, bankUnfundedShare: 0 };
  }

  const items: Array<{ key: string; weight: number; priorityRank: number }> = [];
  for (const [playerId, shares] of Object.entries(tile.shares)) {
    if (shares <= 0) continue;
    const rank = tieOrder.indexOf(playerId);
    items.push({
      key: `${HAMILTON_PLAYER_PREFIX}${playerId}`,
      weight: shares,
      priorityRank: rank >= 0 ? rank : Number.MAX_SAFE_INTEGER - 1,
    });
  }
  if (tile.bankShares > 0) {
    items.push({
      key: HAMILTON_BANK_KEY,
      weight: tile.bankShares,
      priorityRank: Number.MAX_SAFE_INTEGER,
    });
  }

  const allocated = allocateHamilton(cost, items);
  const playerInvites: Record<PlayerId, number> = {};
  let bankUnfundedShare = 0;

  for (const [key, amount] of allocated.entries()) {
    if (key === HAMILTON_BANK_KEY) {
      bankUnfundedShare = amount;
    } else if (key.startsWith(HAMILTON_PLAYER_PREFIX)) {
      playerInvites[key.slice(HAMILTON_PLAYER_PREFIX.length)] = amount;
    }
  }

  return { playerInvites, bankUnfundedShare };
}

/**
 * Distribute newly issued shares across actual contributors using Hamilton
 * with player tieOrder tie-breaking.
 */
export function distributeMintedShares(
  newShares: number,
  contributions: Readonly<Record<PlayerId, number>>,
  tieOrder: readonly PlayerId[],
): Readonly<Record<PlayerId, number>> {
  if (newShares === 0) {
    return {};
  }
  const items: Array<{ key: PlayerId; weight: number; priorityRank: number }> = [];
  for (const [playerId, amount] of Object.entries(contributions)) {
    if (amount <= 0) continue;
    const rank = tieOrder.indexOf(playerId);
    items.push({
      key: playerId,
      weight: amount,
      priorityRank: rank >= 0 ? rank : Number.MAX_SAFE_INTEGER,
    });
  }
  const allocated = allocateHamilton(newShares, items);
  const out: Record<PlayerId, number> = {};
  for (const [playerId, shares] of allocated.entries()) {
    if (shares > 0) {
      out[playerId] = shares;
    }
  }
  return out;
}

/**
 * Clean shares map removing any zero entries and computing exact totalShares.
 */
export function normalizeSharesRecord(
  shares: Readonly<Record<PlayerId, number>>,
): Readonly<Record<PlayerId, number>> {
  const cleaned: Record<PlayerId, number> = {};
  for (const [playerId, count] of Object.entries(shares)) {
    if (count > 0) {
      cleaned[playerId] = count;
    }
  }
  return cleaned;
}

/**
 * Total shares on a tile currently locked as pledged collateral for active P2P loans
 * owed by playerId (GDD Section 6).
 */
export function getPledgedSharesOnTile(
  state: Pick<GameState, 'p2pLoans'>,
  tileIndex: number,
  playerId: PlayerId,
): number {
  let pledged = 0;
  for (const loan of state.p2pLoans) {
    if (
      loan.status === 'active' &&
      !loan.collateralSeized &&
      loan.borrowerId === playerId
    ) {
      for (const lot of loan.pledgedCollateral) {
        if (lot.tileIndex === tileIndex) {
          pledged += lot.shareAmount;
        }
      }
    }
  }
  return pledged;
}

/**
 * Total shares on a tile locked by pending antitrust forced-sale lots for playerId.
 */
export function getLockedAntitrustSharesOnTile(
  state: Pick<GameState, 'antitrustForcedLots'>,
  tileIndex: number,
  playerId: PlayerId,
): number {
  let locked = 0;
  for (const lot of state.antitrustForcedLots) {
    if (
      lot.tileIndex === tileIndex &&
      lot.defendantId === playerId &&
      lot.status === 'pending_auction'
    ) {
      locked += lot.sharesLocked;
    }
  }
  return locked;
}

/**
 * Shares owned by playerId on a tile that are free of both active P2P pledges
 * and pending antitrust forced-sale locks.
 */
export function getAvailableUnpledgedShares(
  state: Pick<GameState, 'tiles' | 'p2pLoans' | 'antitrustForcedLots'>,
  tileIndex: number,
  playerId: PlayerId,
): number {
  const tile = state.tiles[tileIndex];
  if (!tile || tile.kind === 'corner' || tile.totalShares <= 0) return 0;
  const owned = getPlayerShares(tile, playerId);
  const pledged = getPledgedSharesOnTile(state, tileIndex, playerId);
  const antiLocked = getLockedAntitrustSharesOnTile(state, tileIndex, playerId);
  return Math.max(0, owned - pledged - antiLocked);
}

/**
 * Sum of valid active P2P principal receivable by playerId (excludes repaid and defaulted/written-off loans).
 */
export function getPlayerActiveP2PReceivables(
  state: Pick<GameState, 'p2pLoans'>,
  playerId: PlayerId,
): number {
  let sum = 0;
  for (const loan of state.p2pLoans) {
    if (loan.status === 'active' && loan.lenderId === playerId) {
      sum += loan.remainingPrincipal;
    }
  }
  return sum;
}

/**
 * Sum of active P2P principal payable by playerId (excludes repaid and defaulted/written-off loans).
 */
export function getPlayerActiveP2PDebt(
  state: Pick<GameState, 'p2pLoans'>,
  playerId: PlayerId,
): number {
  let sum = 0;
  for (const loan of state.p2pLoans) {
    if (loan.status === 'active' && loan.borrowerId === playerId) {
      sum += loan.remainingPrincipal;
    }
  }
  return sum;
}
