import { getBankLiquidationLots, lockPhase2BankingAndInsurance } from './banking.ts';
import {
  applyActingCeoChange,
  resolveOwnerCeoDelegationTransition,
} from './construction.ts';
import { computeTileBookValue, isTileOwned, recomputeAllAttractions } from './map.ts';
import {
  addRational,
  ceilRatio,
  floorRatio,
  floorRational,
  rational,
  toSafeNumber,
} from './math.ts';
import { finalizePhase2PoliticsBeforeLock } from './politics.ts';
import { resolveMunicipalTendersAtLock } from './tenders.ts';
import {
  compareAuctionTieBreak,
  getOwnValue,
  getPlayerShares,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  resolveBoundConfig,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  CommandResult,
  GameConfig,
  GameState,
  LedgerEntry,
  LiquidationBidOrder,
  PlayerId,
  SealedBidOrder,
} from './types.ts';

export function getMinimumSealedBid(basePrice: number, config: GameConfig): number {
  return ceilRatio(
    basePrice * config.auction.minBidNumerator,
    config.auction.minBidDenominator,
  );
}

export interface SubmitSealedBidInput {
  readonly playerId: PlayerId;
  readonly primaryTile: number;
  readonly primaryBid: number;
  readonly backupTile?: number;
  readonly backupBid?: number;
}

export function submitSealedBid(
  state: GameState,
  input: SubmitSealedBidInput,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Sealed bids can only be submitted during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 sealed bids',
      },
      state,
    };
  }

  const player = Object.hasOwn(state.players, input.playerId)
    ? state.players[input.playerId]
    : undefined;
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  if (player.apRemaining < 1) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_AP',
        message: `Player "${input.playerId}" has 0 AP remaining`,
      },
      state,
    };
  }

  if (typeof input.primaryTile !== 'number' || !Number.isSafeInteger(input.primaryTile)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PRIMARY_TILE',
        message: 'Primary tile index must be a safe integer',
      },
      state,
    };
  }

  const primaryTile = state.tiles[input.primaryTile];
  if (!primaryTile || primaryTile.kind === 'corner') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PRIMARY_TILE',
        message: `Tile ${input.primaryTile} is not a purchasable tile`,
      },
      state,
    };
  }
  if (isTileOwned(primaryTile)) {
    return {
      ok: false,
      error: {
        code: 'PRIMARY_TILE_OWNED',
        message: `Primary tile ${input.primaryTile} is already owned`,
      },
      state,
    };
  }
  if (typeof input.primaryBid !== 'number' || !Number.isSafeInteger(input.primaryBid) || input.primaryBid <= 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_BID_AMOUNT',
        message: 'Primary bid must be a positive safe integer',
      },
      state,
    };
  }

  const minPrimaryBid = getMinimumSealedBid(primaryTile.basePrice, config);
  if (input.primaryBid < minPrimaryBid) {
    return {
      ok: false,
      error: {
        code: 'BID_BELOW_MINIMUM',
        message: `Primary bid $${input.primaryBid} is below minimum $${minPrimaryBid} for tile ${input.primaryTile}`,
      },
      state,
    };
  }

  // GDD 3.1 proposal: disallow duplicate primary tile by same player in same year.
  if (!config.auction.allowDuplicatePrimaryPerPlayer) {
    const dupPrimary = state.sealedBids.some(
      (b) =>
        b.year === state.year &&
        b.playerId === input.playerId &&
        b.status === 'pending' &&
        b.primaryTile === input.primaryTile,
    );
    if (dupPrimary) {
      return {
        ok: false,
        error: {
          code: 'DUPLICATE_PRIMARY_TILE',
          message: `Player "${input.playerId}" already placed a primary bid on tile ${input.primaryTile} this year`,
        },
        state,
      };
    }
  }

  const hasBackupTile = input.backupTile !== undefined;
  const hasBackupBid = input.backupBid !== undefined;
  if (hasBackupTile !== hasBackupBid) {
    return {
      ok: false,
      error: {
        code: 'INCOMPLETE_BACKUP_BID',
        message: 'Both backupTile and backupBid must be provided together',
      },
      state,
    };
  }

  let backupTileIdx: number | null = null;
  let backupBidAmount: number | null = null;

  if (hasBackupTile && hasBackupBid) {
    if (typeof input.backupTile !== 'number' || !Number.isSafeInteger(input.backupTile)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_BACKUP_TILE',
          message: 'Backup tile index must be a safe integer',
        },
        state,
      };
    }
    backupTileIdx = input.backupTile;
    backupBidAmount = input.backupBid!;

    if (backupTileIdx === input.primaryTile) {
      return {
        ok: false,
        error: {
          code: 'BACKUP_SAME_AS_PRIMARY',
          message: 'Backup tile must differ from primary tile',
        },
        state,
      };
    }

    const backupTile = state.tiles[backupTileIdx];
    if (!backupTile || backupTile.kind === 'corner') {
      return {
        ok: false,
        error: {
          code: 'INVALID_BACKUP_TILE',
          message: `Backup tile ${backupTileIdx} is not a purchasable tile`,
        },
        state,
      };
    }

    if (isTileOwned(backupTile)) {
      return {
        ok: false,
        error: {
          code: 'BACKUP_TILE_OWNED',
          message: `Backup tile ${backupTileIdx} is already owned`,
        },
        state,
      };
    }

    if (typeof backupBidAmount !== 'number' || !Number.isSafeInteger(backupBidAmount) || backupBidAmount <= 0) {
      return {
        ok: false,
        error: {
          code: 'INVALID_BID_AMOUNT',
          message: 'Backup bid must be a positive safe integer',
        },
        state,
      };
    }

    const minBackupBid = getMinimumSealedBid(backupTile.basePrice, config);
    if (backupBidAmount < minBackupBid) {
      return {
        ok: false,
        error: {
          code: 'BID_BELOW_MINIMUM',
          message: `Backup bid $${backupBidAmount} is below minimum $${minBackupBid} for tile ${backupTileIdx}`,
        },
        state,
      };
    }

    // Mandatory rule (AC03): same player cannot use the same backup tile twice in the same year.
    if (!config.auction.allowDuplicateBackupPerPlayer) {
      const dupBackup = state.sealedBids.some(
        (b) =>
          b.year === state.year &&
          b.playerId === input.playerId &&
          b.status === 'pending' &&
          b.backupTile === backupTileIdx,
      );
      if (dupBackup) {
        return {
          ok: false,
          error: {
            code: 'DUPLICATE_BACKUP_TILE',
            message: `Player "${input.playerId}" already used tile ${backupTileIdx} as a backup bid this year`,
          },
          state,
        };
      }
    }
  }

  const deposit =
    backupBidAmount !== null
      ? Math.max(input.primaryBid, backupBidAmount)
      : input.primaryBid;

  if (getFreeCash(player) < deposit) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${deposit} free cash (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  const pIdx = state.playerOrder.indexOf(input.playerId);
  const seq =
    state.sealedBids.filter((b) => b.year === state.year && b.playerId === input.playerId).length +
    1;
  const orderId = `bid-y${state.year}-p${pIdx}-${seq}`;

  const entries: LedgerEntry[] = [];
  let next = updatePlayer(state, input.playerId, (p) => ({
    ...p,
    apRemaining: p.apRemaining - 1,
  }));

  const apEntry = appendLedger(next, {
    step: 'phase2_submit_bid',
    kind: 'ap_spent',
    playerId: input.playerId,
    tileIndex: input.primaryTile,
    apDelta: -1,
    detail: { orderId },
  });
  next = apEntry.state;
  entries.push(apEntry.entry);

  const locked = lockEscrow(next, {
    playerId: input.playerId,
    amount: deposit,
    purpose: 'sealed_bid',
    orderId,
    step: 'phase2_submit_bid',
  });
  next = locked.state;
  entries.push(locked.entry);

  const bidOrder: SealedBidOrder = {
    id: orderId,
    seq,
    year: state.year,
    playerId: input.playerId,
    primaryTile: input.primaryTile,
    primaryBid: input.primaryBid,
    backupTile: backupTileIdx,
    backupBid: backupBidAmount,
    depositLocked: deposit,
    holdId: locked.holdId,
    status: 'pending',
    wonTile: null,
    paidAmount: 0,
  };

  next = {
    ...next,
    sealedBids: [...next.sealedBids, bidOrder],
    mayorNegotiationStarted:
      next.mayorNegotiationStarted || next.activeTerm?.mayorId === input.playerId,
  };

  const submitEntry = appendLedger(next, {
    step: 'phase2_submit_bid',
    kind: 'auction_bid_submitted',
    playerId: input.playerId,
    tileIndex: input.primaryTile,
    detail: {
      orderId,
      primaryTile: input.primaryTile,
      primaryBid: input.primaryBid,
      backupTile: backupTileIdx,
      backupBid: backupBidAmount,
      depositLocked: deposit,
    },
  });
  next = submitEntry.state;
  entries.push(submitEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

export interface SubmitLiquidationBidInput {
  readonly playerId: PlayerId;
  readonly tileIndex: number;
  readonly lotId?: string;
  readonly bidAmount: number;
}

/**
 * Submits a Phase 2 public liquidation auction bid for one specific public lot on a tile
 * (Bank liquidation lot per GDD Section 9.10b.3 or due antitrust forced-sale lot per GDD Section 8).
 * Optional `lotId` resolves unambiguously when only one eligible lot exists on the tile and rejects
 * atomically with `AMBIGUOUS_LIQUIDATION_LOT` when multiple eligible lots share the same tile.
 */
export function submitLiquidationBid(
  state: GameState,
  input: SubmitLiquidationBidInput,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Bank liquidation bids can only be submitted during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before Phase 2 public liquidation auctions',
      },
      state,
    };
  }
  if (state.liquidationAuctionsClosed) {
    return {
      ok: false,
      error: {
        code: 'LIQUIDATION_AUCTIONS_CLOSED',
        message: `Public Bank liquidation auctions have already closed for year ${state.year}`,
      },
      state,
    };
  }

  const player = getOwnValue(state.players, input.playerId);
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${input.playerId}"` },
      state,
    };
  }

  if (player.apRemaining < 1) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_AP',
        message: `Player "${input.playerId}" has 0 AP remaining`,
      },
      state,
    };
  }

  if (typeof input.tileIndex !== 'number' || !Number.isSafeInteger(input.tileIndex)) {
    return {
      ok: false,
      error: { code: 'INVALID_TILE', message: 'Liquidation tile index must be a safe integer' },
      state,
    };
  }

  interface CandidatePublicLot {
    readonly lotId: string;
    readonly kind: 'bank' | 'antitrust';
    readonly defendantId: PlayerId | null;
    readonly auctionFloor: number;
    readonly lotShares: number;
    readonly tileTotalShares: number;
  }

  const candidates: CandidatePublicLot[] = [];
  const bankLots = getBankLiquidationLots(state);
  const bankLot = bankLots.find((l) => l.tileIndex === input.tileIndex);
  if (bankLot) {
    candidates.push({
      lotId: bankLot.lotId,
      kind: 'bank',
      defendantId: null,
      auctionFloor: bankLot.auctionFloor,
      lotShares: bankLot.bankShares,
      tileTotalShares: bankLot.totalShares,
    });
  }

  const dueAntiLots = state.antitrustForcedLots
    .filter(
      (l) =>
        l.auctionYear === state.year &&
        l.status === 'pending_auction' &&
        l.tileIndex === input.tileIndex,
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (dueAntiLots.length > 0) {
    const tiles = recomputeAllAttractions(state.tiles, state.config);
    const tile = tiles[input.tileIndex]!;
    const book = computeTileBookValue(tile, state.config);
    for (const antiLot of dueAntiLots) {
      const floor = toSafeNumber(
        floorRational(
          rational(
            50n * BigInt(book) * BigInt(antiLot.sharesLocked),
            100n * BigInt(tile.totalShares),
          ),
        ),
        `antitrustFloor(${tile.index}:${antiLot.id})`,
      );
      candidates.push({
        lotId: antiLot.id,
        kind: 'antitrust',
        defendantId: antiLot.defendantId,
        auctionFloor: floor,
        lotShares: antiLot.sharesLocked,
        tileTotalShares: tile.totalShares,
      });
    }
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      error: {
        code: 'NO_BANK_LIQUIDATION_LOT',
        message: `Tile ${input.tileIndex} has no Bank liquidation or antitrust forced-sale lot eligible for auction`,
      },
      state,
    };
  }

  let targetLot: CandidatePublicLot;
  if (input.lotId !== undefined) {
    const matched = candidates.find((c) => c.lotId === input.lotId);
    if (!matched) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_LIQUIDATION_LOT',
          message: `Lot "${input.lotId}" is not an open public liquidation lot on tile ${input.tileIndex}`,
        },
        state,
      };
    }
    if (matched.kind === 'antitrust' && input.playerId === matched.defendantId) {
      return {
        ok: false,
        error: {
          code: 'DEFENDANT_EXCLUDED_FROM_FORCED_SALE',
          message: `Antitrust defendant "${input.playerId}" cannot bid on their own forced-sale lot "${matched.lotId}" on tile ${input.tileIndex}`,
        },
        state,
      };
    }
    targetLot = matched;
  } else {
    const eligible = candidates.filter(
      (c) => !(c.kind === 'antitrust' && c.defendantId === input.playerId),
    );
    if (eligible.length === 0) {
      return {
        ok: false,
        error: {
          code: 'DEFENDANT_EXCLUDED_FROM_FORCED_SALE',
          message: `Antitrust defendant "${input.playerId}" cannot bid on their own forced-sale lot on tile ${input.tileIndex}`,
        },
        state,
      };
    }
    if (eligible.length > 1) {
      return {
        ok: false,
        error: {
          code: 'AMBIGUOUS_LIQUIDATION_LOT',
          message: `Tile ${input.tileIndex} has multiple eligible public lots (${eligible.map((e) => e.lotId).join(', ')}); specify lotId explicitly`,
        },
        state,
      };
    }
    targetLot = eligible[0]!;
  }

  const auctionFloor = targetLot.auctionFloor;
  const lotShares = targetLot.lotShares;
  const tileTotalShares = targetLot.tileTotalShares;

  const duplicate = state.liquidationBids.some(
    (b) =>
      b.year === state.year &&
      b.playerId === input.playerId &&
      b.lotId === targetLot.lotId &&
      b.status === 'pending',
  );
  if (duplicate) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_LIQUIDATION_BID',
        message: `Player "${input.playerId}" already placed a liquidation bid on lot "${targetLot.lotId}" (tile ${input.tileIndex}) this year`,
      },
      state,
    };
  }

  if (
    typeof input.bidAmount !== 'number' ||
    !Number.isSafeInteger(input.bidAmount) ||
    input.bidAmount <= 0
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_BID_AMOUNT',
        message: 'Liquidation bid amount must be a positive safe integer',
      },
      state,
    };
  }

  if (input.bidAmount < auctionFloor) {
    return {
      ok: false,
      error: {
        code: 'BID_BELOW_LIQUIDATION_FLOOR',
        message: `Liquidation bid $${input.bidAmount} is below the 50% floor $${auctionFloor} for lot "${targetLot.lotId}" on tile ${input.tileIndex}`,
      },
      state,
    };
  }

  if (getFreeCash(player) < input.bidAmount) {
    return {
      ok: false,
      error: {
        code: 'INSUFFICIENT_FREE_CASH',
        message: `Player "${input.playerId}" needs $${input.bidAmount} free cash (available $${getFreeCash(player)})`,
      },
      state,
    };
  }

  const pIdx = state.playerOrder.indexOf(input.playerId);
  const seq =
    state.liquidationBids.filter((b) => b.year === state.year && b.playerId === input.playerId)
      .length + 1;
  const orderId = `liqbid-y${state.year}-p${pIdx}-${seq}`;

  const entries: LedgerEntry[] = [];
  let next = updatePlayer(state, input.playerId, (p) => ({
    ...p,
    apRemaining: p.apRemaining - 1,
  }));

  const apEntry = appendLedger(next, {
    step: 'phase2_submit_liquidation_bid',
    kind: 'ap_spent',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    apDelta: -1,
    detail: { orderId, lotId: targetLot.lotId },
  });
  next = apEntry.state;
  entries.push(apEntry.entry);

  const locked = lockEscrow(next, {
    playerId: input.playerId,
    amount: input.bidAmount,
    purpose: 'liquidation_bid',
    orderId,
    step: 'phase2_submit_liquidation_bid',
  });
  next = locked.state;
  entries.push(locked.entry);

  const bidOrder: LiquidationBidOrder = {
    id: orderId,
    seq,
    year: state.year,
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    lotId: targetLot.lotId,
    bidAmount: input.bidAmount,
    holdId: locked.holdId,
    status: 'pending',
    sharesAcquired: 0,
    paidAmount: 0,
    sharkRefund: 0,
  };

  next = {
    ...next,
    liquidationBids: [...next.liquidationBids, bidOrder],
    financialCycleActive: true,
    publicDecreeWindowClosed: true,
  };

  const submitEntry = appendLedger(next, {
    step: 'phase2_submit_liquidation_bid',
    kind: 'liquidation_bid_submitted',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    detail: {
      orderId,
      lotId: targetLot.lotId,
      tileIndex: input.tileIndex,
      bidAmount: input.bidAmount,
      auctionFloor,
      bankShares: lotShares,
      totalShares: tileTotalShares,
    },
  });
  next = submitEntry.state;
  entries.push(submitEntry.entry);

  return { ok: true, state: next, ledgerEntries: entries };
}

function settlePendingLiquidationAuctionsInternal(
  state: GameState,
  config: GameConfig,
): { readonly state: GameState; readonly entries: readonly LedgerEntry[] } {
  let next = state;
  const entries: LedgerEntry[] = [];

  const liqBidMap = new Map<string, LiquidationBidOrder>(
    next.liquidationBids.map((b) => [b.id, b]),
  );
  const pendingLiqBids = next.liquidationBids.filter(
    (b) => b.year === next.year && b.status === 'pending',
  );
  // Group bids strictly by their specific bound lotId (W4-R1), never by tileIndex!
  const bidsByLotId = new Map<string, LiquidationBidOrder[]>();
  for (const lb of pendingLiqBids) {
    const group = bidsByLotId.get(lb.lotId) ?? [];
    group.push(lb);
    bidsByLotId.set(lb.lotId, group);
  }

  // Snapshot Bank lots before settling antitrust lots so Bank sales transfer ONLY
  // their pre-close bankShares and never sweep up newly unsold antitrust shares.
  const bankLotsSnapshot = getBankLiquidationLots(next, config);
  let settledBankLotCount = 0;

  for (const bankLot of bankLotsSnapshot) {
    const group = bidsByLotId.get(bankLot.lotId);
    if (!group || group.length === 0) continue;
    settledBankLotCount++;

    const tileIdx = bankLot.tileIndex;
    const sorted = [...group].sort((a, b) => {
      if (b.bidAmount !== a.bidAmount) {
        return b.bidAmount - a.bidAmount;
      }
      return compareAuctionTieBreak(a.playerId, b.playerId, state, config);
    });

    const winner = sorted[0]!;
    const currentTile = next.tiles[tileIdx];
    const transferredShares = Math.min(bankLot.bankShares, currentTile?.bankShares ?? 0);
    if (!currentTile || currentTile.kind === 'corner' || transferredShares <= 0) {
      throw new Error(
        `Cannot award Bank liquidation lot "${bankLot.lotId}" on tile ${tileIdx}: no Bank shares available`,
      );
    }

    const releasedWin = releaseEscrow(
      next,
      winner.holdId,
      'phase2_liquidation_auction',
      'won_liquidation_lot',
    );
    next = releasedWin.state;
    entries.push(releasedWin.entry);

    const winnerPlayer = getOwnValue(next.players, winner.playerId)!;
    const sharkRefund =
      config.modules.rolesEnabled && winnerPlayer.role === 'shark'
        ? floorRatio(winner.bidAmount * 10, 100)
        : 0;
    const netPaid = winner.bidAmount - sharkRefund;

    next = updatePlayer(next, winner.playerId, (p) => ({
      ...p,
      cash: p.cash - netPaid,
      liquidationLotsBought: p.liquidationLotsBought + 1,
    }));

    const prevOwnerCEO = currentTile.ownerCEO;
    const prevActingCEO = currentTile.actingCEO;
    let nextOwnerCEO: PlayerId | null = prevOwnerCEO;

    next = updateTile(next, tileIdx, (t) => {
      const mergedShares: Record<PlayerId, number> = { ...t.shares };
      mergedShares[winner.playerId] =
        (getOwnValue(mergedShares, winner.playerId) ?? 0) + transferredShares;
      const tentative = {
        ...t,
        shares: normalizeSharesRecord(mergedShares),
        bankShares: t.bankShares - transferredShares,
      };
      nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
      return {
        ...tentative,
        ownerCEO: nextOwnerCEO,
      };
    });

    const wonLiqEntry = appendLedger(next, {
      step: 'phase2_liquidation_auction',
      kind: 'liquidation_lot_won',
      playerId: winner.playerId,
      tileIndex: tileIdx,
      cashDelta: -netPaid,
      sharesDelta: transferredShares,
      detail: {
        orderId: winner.id,
        lotId: bankLot.lotId,
        bidAmount: winner.bidAmount,
        sharkRefund,
        netPaid,
        sharesAcquired: transferredShares,
        totalShares: currentTile.totalShares,
      },
    });
    next = wonLiqEntry.state;
    entries.push(wonLiqEntry.entry);

    const delRes = resolveOwnerCeoDelegationTransition(
      next,
      tileIdx,
      prevOwnerCEO,
      nextOwnerCEO,
      'phase2_liquidation_auction',
      'bank_liquidation_auction',
      config,
    );
    next = delRes.state;
    entries.push(...delRes.entries);
    const targetActingCEO = delRes.targetActingCeo;

    if (targetActingCEO !== prevActingCEO) {
      const actingChanged = applyActingCeoChange(
        next,
        tileIdx,
        targetActingCEO,
        'phase2_liquidation_auction',
      );
      next = actingChanged.state;
      entries.push(...actingChanged.entries);
      if (actingChanged.entries.length === 0 && nextOwnerCEO !== prevOwnerCEO) {
        const ceoEntry = appendLedger(next, {
          step: 'phase2_liquidation_auction',
          kind: 'ceo_changed',
          playerId: nextOwnerCEO,
          tileIndex: tileIdx,
          detail: {
            previousOwnerCEO: prevOwnerCEO,
            nextOwnerCEO,
            previousActingCEO: prevActingCEO,
            nextActingCEO: next.tiles[tileIdx]!.actingCEO,
          },
        });
        next = ceoEntry.state;
        entries.push(ceoEntry.entry);
      }
    } else if (nextOwnerCEO !== prevOwnerCEO) {
      const ceoEntry = appendLedger(next, {
        step: 'phase2_liquidation_auction',
        kind: 'ceo_changed',
        playerId: nextOwnerCEO,
        tileIndex: tileIdx,
        detail: {
          previousOwnerCEO: prevOwnerCEO,
          nextOwnerCEO,
          previousActingCEO: prevActingCEO,
          nextActingCEO: prevActingCEO,
        },
      });
      next = ceoEntry.state;
      entries.push(ceoEntry.entry);
    }

    liqBidMap.set(winner.id, {
      ...winner,
      status: 'won',
      sharesAcquired: transferredShares,
      paidAmount: netPaid,
      sharkRefund,
    });

    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i]!;
      const relLoss = releaseEscrow(
        next,
        loser.holdId,
        'phase2_liquidation_auction',
        'lost_liquidation_auction',
      );
      next = relLoss.state;
      entries.push(relLoss.entry);

      const lostEntry = appendLedger(next, {
        step: 'phase2_liquidation_auction',
        kind: 'liquidation_lot_bid_lost',
        playerId: loser.playerId,
        tileIndex: tileIdx,
        detail: {
          orderId: loser.id,
          lotId: bankLot.lotId,
          bidAmount: loser.bidAmount,
          depositReturned: loser.bidAmount,
        },
      });
      next = lostEntry.state;
      entries.push(lostEntry.entry);

      liqBidMap.set(loser.id, {
        ...loser,
        status: 'lost',
        sharesAcquired: 0,
        paidAmount: 0,
        sharkRefund: 0,
      });
    }
  }

  const antiLotsDue = next.antitrustForcedLots
    .filter((l) => l.auctionYear === next.year && l.status === 'pending_auction')
    .sort((a, b) =>
      a.tileIndex !== b.tileIndex
        ? a.tileIndex - b.tileIndex
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
    );
  const updatedAntiLotMap = new Map(next.antitrustForcedLots.map((l) => [l.id, l]));

  // Resolve due antitrust forced-sale lots strictly against bids bound to each specific antiLot.id
  // (85% defendant / 15% city budget; Bank buys at 50% floor if unsold).
  for (const antiLot of antiLotsDue) {
    const tileIdx = antiLot.tileIndex;
    const currentTile = next.tiles[tileIdx]!;
    const sharesToMove = Math.min(antiLot.sharesLocked, getPlayerShares(currentTile, antiLot.defendantId));
    const group = (bidsByLotId.get(antiLot.id) ?? []).filter(
      (b) => b.playerId !== antiLot.defendantId,
    );
    const sorted = [...group].sort((a, b) => {
      if (b.bidAmount !== a.bidAmount) return b.bidAmount - a.bidAmount;
      return compareAuctionTieBreak(a.playerId, b.playerId, state, config);
    });

    const prevOwnerCEO = currentTile.ownerCEO;
    const prevActingCEO = currentTile.actingCEO;
    let nextOwnerCEO: PlayerId | null = prevOwnerCEO;

    if (sorted.length > 0 && sharesToMove > 0) {
      const winner = sorted[0]!;
      const relWin = releaseEscrow(next, winner.holdId, 'phase2_antitrust_auction', 'won_antitrust_lot');
      next = relWin.state;
      entries.push(relWin.entry);

      const proceeds = winner.bidAmount;
      const winnerPlayer = getOwnValue(next.players, winner.playerId)!;
      const sharkRefund =
        config.modules.rolesEnabled && winnerPlayer.role === 'shark'
          ? floorRatio(proceeds * 10, 100)
          : 0;
      const netPaid = proceeds - sharkRefund;
      const defendantShare = floorRatio(proceeds * 85, 100);
      const cityShare = proceeds - defendantShare;

      next = updatePlayer(next, winner.playerId, (p) => ({
        ...p,
        cash: p.cash - netPaid,
      }));
      next = updatePlayer(next, antiLot.defendantId, (p) => ({
        ...p,
        cash: p.cash + defendantShare,
      }));
      const nextDelta = next.termOperatingBudgetDelta + cityShare;
      next = {
        ...next,
        actualCityBudget: next.actualCityBudget + cityShare,
        publishedCityBudget: next.publishedCityBudget + cityShare,
        termOperatingBudgetDelta: nextDelta,
        activeTerm: next.activeTerm
          ? { ...next.activeTerm, operatingBudgetDelta: nextDelta }
          : null,
      };

      next = updateTile(next, tileIdx, (t) => {
        const merged: Record<PlayerId, number> = { ...t.shares };
        const defRem = (getOwnValue(merged, antiLot.defendantId) ?? 0) - sharesToMove;
        if (defRem <= 0) delete merged[antiLot.defendantId];
        else merged[antiLot.defendantId] = defRem;
        merged[winner.playerId] = (getOwnValue(merged, winner.playerId) ?? 0) + sharesToMove;
        const tentative = { ...t, shares: normalizeSharesRecord(merged) };
        nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
        return { ...tentative, ownerCEO: nextOwnerCEO };
      });

      const winPay = appendLedger(next, {
        step: 'phase2_antitrust_auction',
        kind: 'liquidation_lot_won',
        playerId: winner.playerId,
        tileIndex: tileIdx,
        cashDelta: -netPaid,
        sharesDelta: sharesToMove,
        detail: {
          orderId: winner.id,
          antitrustLotId: antiLot.id,
          proceeds,
          sharkRefund,
          netPaid,
        },
      });
      next = winPay.state;
      entries.push(winPay.entry);

      const defPay = appendLedger(next, {
        step: 'phase2_antitrust_auction',
        kind: 'antitrust_lot_settled',
        playerId: antiLot.defendantId,
        tileIndex: tileIdx,
        cashDelta: defendantShare,
        sharesDelta: -sharesToMove,
        detail: {
          lotId: antiLot.id,
          soldTo: winner.playerId,
          proceeds,
          defendantShare,
          cityShare,
        },
      });
      next = defPay.state;
      entries.push(defPay.entry);

      liqBidMap.set(winner.id, {
        ...winner,
        status: 'won',
        sharesAcquired: sharesToMove,
        paidAmount: netPaid,
        sharkRefund,
      });

      for (let i = 1; i < sorted.length; i++) {
        const loser = sorted[i]!;
        const relLoss = releaseEscrow(next, loser.holdId, 'phase2_antitrust_auction', 'lost_antitrust_auction');
        next = relLoss.state;
        entries.push(relLoss.entry);
        const lostEntry = appendLedger(next, {
          step: 'phase2_antitrust_auction',
          kind: 'liquidation_lot_bid_lost',
          playerId: loser.playerId,
          tileIndex: tileIdx,
          detail: { orderId: loser.id, bidAmount: loser.bidAmount, depositReturned: loser.bidAmount },
        });
        next = lostEntry.state;
        entries.push(lostEntry.entry);
        liqBidMap.set(loser.id, { ...loser, status: 'lost', sharesAcquired: 0, paidAmount: 0, sharkRefund: 0 });
      }
      updatedAntiLotMap.set(antiLot.id, { ...antiLot, status: 'sold_to_player' });
    } else if (sharesToMove > 0) {
      // Unsold antitrust lot: Bank buys at exact 50% floor (85% to defendant, 15% to city) and holds in bankShares for next year.
      const book = computeTileBookValue(currentTile, config);
      const proceeds = toSafeNumber(
        floorRational(
          rational(50n * BigInt(book) * BigInt(sharesToMove), 100n * BigInt(currentTile.totalShares)),
        ),
        `antitrustBankBuy(${tileIdx})`,
      );
      const defendantShare = floorRatio(proceeds * 85, 100);
      const cityShare = proceeds - defendantShare;

      next = updatePlayer(next, antiLot.defendantId, (p) => ({
        ...p,
        cash: p.cash + defendantShare,
      }));
      const nextDelta = next.termOperatingBudgetDelta + cityShare;
      next = {
        ...next,
        actualCityBudget: next.actualCityBudget + cityShare,
        publishedCityBudget: next.publishedCityBudget + cityShare,
        termOperatingBudgetDelta: nextDelta,
        activeTerm: next.activeTerm
          ? { ...next.activeTerm, operatingBudgetDelta: nextDelta }
          : null,
      };
      next = updateTile(next, tileIdx, (t) => {
        const merged: Record<PlayerId, number> = { ...t.shares };
        const defRem = (getOwnValue(merged, antiLot.defendantId) ?? 0) - sharesToMove;
        if (defRem <= 0) delete merged[antiLot.defendantId];
        else merged[antiLot.defendantId] = defRem;
        const tentative = {
          ...t,
          shares: normalizeSharesRecord(merged),
          bankShares: t.bankShares + sharesToMove,
        };
        nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
        return { ...tentative, ownerCEO: nextOwnerCEO };
      });
      const bankBuyEntry = appendLedger(next, {
        step: 'phase2_antitrust_auction',
        kind: 'antitrust_lot_settled',
        playerId: antiLot.defendantId,
        tileIndex: tileIdx,
        cashDelta: defendantShare,
        sharesDelta: -sharesToMove,
        detail: {
          lotId: antiLot.id,
          soldTo: 'BANK',
          proceeds,
          defendantShare,
          cityShare,
        },
      });
      next = bankBuyEntry.state;
      entries.push(bankBuyEntry.entry);
      updatedAntiLotMap.set(antiLot.id, { ...antiLot, status: 'bought_by_bank' });
    }

    const antiDelRes = resolveOwnerCeoDelegationTransition(
      next,
      tileIdx,
      prevOwnerCEO,
      nextOwnerCEO,
      'phase2_antitrust_auction',
      'antitrust_forced_sale',
      config,
    );
    next = antiDelRes.state;
    entries.push(...antiDelRes.entries);
    const targetActingCEO = antiDelRes.targetActingCeo;

    if (targetActingCEO !== prevActingCEO) {
      const actingChanged = applyActingCeoChange(
        next,
        tileIdx,
        targetActingCEO,
        'phase2_antitrust_auction',
      );
      next = actingChanged.state;
      entries.push(...actingChanged.entries);
      if (actingChanged.entries.length === 0 && nextOwnerCEO !== prevOwnerCEO) {
        const ceoEntry = appendLedger(next, {
          step: 'phase2_antitrust_auction',
          kind: 'ceo_changed',
          playerId: nextOwnerCEO,
          tileIndex: tileIdx,
          detail: {
            previousOwnerCEO: prevOwnerCEO,
            nextOwnerCEO,
            previousActingCEO: prevActingCEO,
            nextActingCEO: next.tiles[tileIdx]!.actingCEO,
          },
        });
        next = ceoEntry.state;
        entries.push(ceoEntry.entry);
      }
    } else if (nextOwnerCEO !== prevOwnerCEO) {
      const ceoEntry = appendLedger(next, {
        step: 'phase2_antitrust_auction',
        kind: 'ceo_changed',
        playerId: nextOwnerCEO,
        tileIndex: tileIdx,
        detail: {
          previousOwnerCEO: prevOwnerCEO,
          nextOwnerCEO,
          previousActingCEO: prevActingCEO,
          nextActingCEO: prevActingCEO,
        },
      });
      next = ceoEntry.state;
      entries.push(ceoEntry.entry);
    }
  }

  // GDD Section 8 & W4-R14: Re-evaluate antitrustMonitored for EVERY affected defendant using
  // final holdings AFTER all concurrent Bank and antitrust transfers have completed!
  if (antiLotsDue.length > 0) {
    const affectedDefendants = new Set<PlayerId>(antiLotsDue.map((l) => l.defendantId));
    const prevReport = next.lastMarketReport;
    const totalCityRev =
      next.lastYearEndAntitrust?.totalCityRevenue ??
      prevReport?.antitrust.totalCityRevenue ??
      0;
    const basis = config.rules.antitrustRevenueBasis;
    const includeHubs = config.rules.antitrustIncludeHubs;
    const threshNum = BigInt(config.market.antitrustRevenueThresholdNumerator);
    const threshDen = BigInt(config.market.antitrustRevenueThresholdDenominator);

    for (const defendantId of next.playerOrder) {
      if (!affectedDefendants.has(defendantId)) continue;

      let stillQualifiesByDistrict = false;
      for (const dCfg of config.map.districts) {
        let controlled = 0;
        for (const bIdx of dCfg.buildableTiles) {
          const bTile = next.tiles[bIdx]!;
          if (bTile.totalShares <= 0) continue;
          const sh = getPlayerShares(bTile, defendantId);
          if (2n * BigInt(sh) > BigInt(bTile.totalShares)) {
            controlled++;
          }
        }
        if (controlled >= config.market.antitrustDistrictControlPlots) {
          stillQualifiesByDistrict = true;
          break;
        }
      }

      let stillQualifiesByRevenue = false;
      if (prevReport !== null && totalCityRev > 0) {
        let ownedRev = rational(0n, 1n);
        for (const t of next.tiles) {
          if (t.kind === 'corner' || t.totalShares <= 0) continue;
          const sh = getPlayerShares(t, defendantId);
          if (sh <= 0) continue;
          const tr = prevReport.tiles[t.index];
          if (!tr) continue;
          let tileRev = 0;
          if (t.kind === 'hub') {
            tileRev = includeHubs ? tr.postFeeRevenue : 0;
          } else if (t.building !== null && t.building.type !== 'P') {
            tileRev =
              t.building.type === 'R'
                ? tr.preFeeRevenue
                : basis === 'post_fee'
                  ? tr.postFeeRevenue
                  : tr.preFeeRevenue;
          }
          if (tileRev > 0) {
            ownedRev = addRational(
              ownedRev,
              rational(BigInt(tileRev) * BigInt(sh), BigInt(t.totalShares)),
            );
          }
        }
        stillQualifiesByRevenue =
          threshDen * ownedRev.n >= threshNum * BigInt(totalCityRev) * ownedRev.d;
      }

      next = updatePlayer(next, defendantId, (p) => ({
        ...p,
        antitrustMonitored: stillQualifiesByDistrict || stillQualifiesByRevenue,
      }));
    }
  }

  next = {
    ...next,
    liquidationAuctionsClosed: true,
    tiles:
      settledBankLotCount > 0 || antiLotsDue.length > 0
        ? recomputeAllAttractions(next.tiles, config)
        : next.tiles,
    liquidationBids: next.liquidationBids.map((b) => liqBidMap.get(b.id) ?? b),
    antitrustForcedLots: next.antitrustForcedLots.map((l) => updatedAntiLotMap.get(l.id) ?? l),
  };

  return { state: next, entries };
}

/**
 * Closes Phase 2 public Bank liquidation auctions (GDD Section 1 & Section 9.10b.3)
 * while staying in phase2_negotiation so acquired stakes, released losing escrow,
 * and CEO changes take effect immediately for remaining Phase 2 actions (borrowing,
 * insurance, construction) and before the end-of-Phase-2 banking & insurance lock.
 */
export function resolveLiquidationAuctions(
  state: GameState,
  providedConfig?: GameConfig,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Public Bank liquidation auctions can only be closed during Phase 2 of Year 1+',
      },
      state,
    };
  }
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before closing Phase 2 liquidation auctions',
      },
      state,
    };
  }
  if (state.liquidationAuctionsClosed) {
    return {
      ok: false,
      error: {
        code: 'LIQUIDATION_AUCTIONS_ALREADY_CLOSED',
        message: `Public Bank liquidation auctions have already closed for year ${state.year}`,
      },
      state,
    };
  }

  const closed = settlePendingLiquidationAuctionsInternal(state, config);
  return {
    ok: true,
    state: {
      ...closed.state,
      publicDecreeWindowClosed: true,
    },
    ledgerEntries: closed.entries,
  };
}

/**
 * Phase 2 close + Step 1 of Settlement per GDD Section 1, Section 3.1 & Section 9:
 * - First closes any still-open Phase 2 public Bank liquidation auctions so completed public
 *   purchases, released losing escrow, and CEO shifts take effect BEFORE the Phase 2 lock.
 * - Next runs the Phase 2 banking & insurance lock (capturing endOfPhase2BankDebt and
 *   rechecking insurance limits against post-liquidation-auction C/I holdings).
 * - Then resolves Step 1 ordinary unowned-land sealed bids (Round 1 primary, Round 2 backup).
 */
export function resolveSealedAuction(
  state: GameState,
  providedConfig?: GameConfig,
  internalOptions?: { readonly skipMunicipalTenders?: boolean },
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return { ok: false, error: { code: bound.code, message: bound.message }, state };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Auction resolution requires phase2_negotiation in Year 1+',
      },
      state,
    };
  }

  let next = state;
  const entries: LedgerEntry[] = [];

  // Complete any still-open Phase 1/2 election or veto window before Phase 2 locks.
  const polClosed = finalizePhase2PoliticsBeforeLock(next, config);
  next = polClosed.state;
  entries.push(...polClosed.entries);

  // Complete any open Phase 2 public Bank liquidation auctions before the banking & insurance lock.
  if (!next.liquidationAuctionsClosed) {
    const liqClosed = settlePendingLiquidationAuctionsInternal(next, config);
    next = liqClosed.state;
    entries.push(...liqClosed.entries);
  }

  // Phase 2 lock before Step 1 matching: capture locked bank debt and recheck insurance limits.
  const locked = lockPhase2BankingAndInsurance(next, config);
  next = locked.state;
  entries.push(...locked.entries);

  // Wave 10 experimental municipal service tenders: resolve once at Phase 2 lock before market
  // without reordering political closure, liquidation auctions, debt capture, or insurance checks.
  if (!internalOptions?.skipMunicipalTenders) {
    const tenderRes = resolveMunicipalTendersAtLock(next, config);
    next = tenderRes.state;
    entries.push(...tenderRes.entries);
  }

  const bidMap = new Map<string, SealedBidOrder>(
    next.sealedBids.map((b) => [b.id, b]),
  );

  const pendingBids = next.sealedBids.filter(
    (b) => b.year === next.year && b.status === 'pending',
  );

  const settleWin = (
    bid: SealedBidOrder,
    wonTile: number,
    price: number,
    round: 1 | 2,
  ): void => {
    if (typeof wonTile !== 'number' || !Number.isSafeInteger(wonTile)) {
      throw new Error(`Invalid auction tile index: ${String(wonTile)}`);
    }
    const targetTile = next.tiles[wonTile];
    if (!targetTile || targetTile.kind === 'corner' || isTileOwned(targetTile)) {
      throw new Error(`Cannot award tile ${wonTile}: already owned or not purchasable`);
    }
    const step = round === 1 ? 'step1_auction_round1' : 'step1_auction_round2';
    const released = releaseEscrow(next, bid.holdId, step, `won_round_${round}`);
    next = released.state;
    entries.push(released.entry);

    const unusedRefund = bid.depositLocked - price;
    const sharesGranted = config.years.initialSharesPerTile;

    next = updatePlayer(next, bid.playerId, (p) => ({
      ...p,
      cash: p.cash - price,
    }));

    next = updateTile(next, wonTile, (t) => ({
      ...t,
      shares: { [bid.playerId]: sharesGranted },
      bankShares: 0,
      totalShares: sharesGranted,
      ownerCEO: bid.playerId,
      actingCEO: bid.playerId,
      acquiredYear: next.year,
    }));

    const wonEntry = appendLedger(next, {
      step,
      kind: 'auction_won',
      playerId: bid.playerId,
      tileIndex: wonTile,
      cashDelta: -price,
      sharesDelta: sharesGranted,
      detail: {
        orderId: bid.id,
        round,
        depositLocked: bid.depositLocked,
        paidAmount: price,
        excessDepositReturned: unusedRefund,
        backupSkipped: round === 1 && bid.backupTile !== null,
      },
    });
    next = wonEntry.state;
    entries.push(wonEntry.entry);

    bidMap.set(bid.id, {
      ...bid,
      status: round === 1 ? 'won_primary' : 'won_backup',
      wonTile,
      paidAmount: price,
    });
  };

  const settleLoss = (bid: SealedBidOrder, reason: string, step: string): void => {
    const released = releaseEscrow(next, bid.holdId, step, reason);
    next = released.state;
    entries.push(released.entry);

    const lostEntry = appendLedger(next, {
      step,
      kind: 'auction_lost',
      playerId: bid.playerId,
      tileIndex: bid.primaryTile,
      detail: {
        orderId: bid.id,
        reason,
        depositReturned: bid.depositLocked,
      },
    });
    next = lostEntry.state;
    entries.push(lostEntry.entry);

    bidMap.set(bid.id, {
      ...bid,
      status: 'lost',
      wonTile: null,
      paidAmount: 0,
    });
  };

  // Round 1: Group by primaryTile in ascending tile order.
  const primaryGroups = new Map<number, SealedBidOrder[]>();
  for (const bid of pendingBids) {
    const group = primaryGroups.get(bid.primaryTile) ?? [];
    group.push(bid);
    primaryGroups.set(bid.primaryTile, group);
  }

  const round1Losers: SealedBidOrder[] = [];
  const primaryTileIndices = [...primaryGroups.keys()].sort((a, b) => a - b);

  for (const tileIdx of primaryTileIndices) {
    const group = primaryGroups.get(tileIdx)!;
    const sorted = [...group].sort((a, b) => {
      if (b.primaryBid !== a.primaryBid) {
        return b.primaryBid - a.primaryBid;
      }
      return compareAuctionTieBreak(a.playerId, b.playerId, state, config);
    });

    const winner = sorted[0]!;
    settleWin(winner, tileIdx, winner.primaryBid, 1);

    for (let i = 1; i < sorted.length; i++) {
      round1Losers.push(sorted[i]!);
    }
  }

  // Round 2: Only Round 1 losers whose backupTile is still unowned enter Round 2.
  const backupGroups = new Map<number, SealedBidOrder[]>();
  for (const bid of round1Losers) {
    if (bid.backupTile === null || bid.backupBid === null) {
      settleLoss(bid, 'lost_primary_no_backup', 'step1_auction_round1');
      continue;
    }
    const backupTile = next.tiles[bid.backupTile];
    if (!backupTile || isTileOwned(backupTile)) {
      settleLoss(bid, 'backup_tile_already_won_in_round1', 'step1_auction_round2');
      continue;
    }
    const group = backupGroups.get(bid.backupTile) ?? [];
    group.push(bid);
    backupGroups.set(bid.backupTile, group);
  }

  const backupTileIndices = [...backupGroups.keys()].sort((a, b) => a - b);
  for (const tileIdx of backupTileIndices) {
    const group = backupGroups.get(tileIdx)!;
    const sorted = [...group].sort((a, b) => {
      if (b.backupBid! !== a.backupBid!) {
        return b.backupBid! - a.backupBid!;
      }
      return compareAuctionTieBreak(a.playerId, b.playerId, state, config);
    });

    const winner = sorted[0]!;
    settleWin(winner, tileIdx, winner.backupBid!, 2);

    for (let i = 1; i < sorted.length; i++) {
      settleLoss(sorted[i]!, 'lost_backup_auction', 'step1_auction_round2');
    }
  }

  // Recompute tile attractions (e.g. if a hub was won in Step 1, adjacent tiles gain +2!).
  next = {
    ...next,
    phase: 'phase3_after_auction',
    tiles: recomputeAllAttractions(next.tiles, config),
    sealedBids: state.sealedBids.map((b) => bidMap.get(b.id) ?? b),
  };

  return { ok: true, state: next, ledgerEntries: entries };
}
