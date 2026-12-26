import { getBankLiquidationLots, lockPhase2BankingAndInsurance } from './banking.ts';
import { applyActingCeoChange } from './construction.ts';
import { isTileOwned, recomputeAllAttractions } from './map.ts';
import { ceilRatio, floorRatio } from './math.ts';
import {
  compareAuctionTieBreak,
  getOwnValue,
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

  const seq = state.nextOrderSeq;
  const orderId = `bid-y${state.year}-${seq}`;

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
    nextOrderSeq: seq + 1,
    sealedBids: [...next.sealedBids, bidOrder],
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
  readonly bidAmount: number;
}

/**
 * Submits a Phase 2 public liquidation auction bid for the Bank's entire stake in a tile
 * (GDD Section 9.10b.3). Separate from ordinary unowned-land sealed bids; costs 1 AP and
 * locks the bid amount in escrow at or above floor(50% * Book * bankShares / totalShares).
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

  const lots = getBankLiquidationLots(state);
  const lot = lots.find((l) => l.tileIndex === input.tileIndex);
  if (!lot) {
    return {
      ok: false,
      error: {
        code: 'NO_BANK_LIQUIDATION_LOT',
        message: `Tile ${input.tileIndex} has no Bank liquidation lot eligible for auction`,
      },
      state,
    };
  }

  const duplicate = state.liquidationBids.some(
    (b) =>
      b.year === state.year &&
      b.playerId === input.playerId &&
      b.tileIndex === input.tileIndex &&
      b.status === 'pending',
  );
  if (duplicate) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_LIQUIDATION_BID',
        message: `Player "${input.playerId}" already placed a liquidation bid on tile ${input.tileIndex} this year`,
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

  if (input.bidAmount < lot.auctionFloor) {
    return {
      ok: false,
      error: {
        code: 'BID_BELOW_LIQUIDATION_FLOOR',
        message: `Liquidation bid $${input.bidAmount} is below the 50% floor $${lot.auctionFloor} for tile ${input.tileIndex}`,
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

  const seq = state.nextOrderSeq;
  const orderId = `liqbid-y${state.year}-${seq}`;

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
    detail: { orderId },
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
    bidAmount: input.bidAmount,
    holdId: locked.holdId,
    status: 'pending',
    sharesAcquired: 0,
    paidAmount: 0,
    sharkRefund: 0,
  };

  next = {
    ...next,
    nextOrderSeq: seq + 1,
    liquidationBids: [...next.liquidationBids, bidOrder],
    financialCycleActive: true,
  };

  const submitEntry = appendLedger(next, {
    step: 'phase2_submit_liquidation_bid',
    kind: 'liquidation_bid_submitted',
    playerId: input.playerId,
    tileIndex: input.tileIndex,
    detail: {
      orderId,
      tileIndex: input.tileIndex,
      bidAmount: input.bidAmount,
      auctionFloor: lot.auctionFloor,
      bankShares: lot.bankShares,
      totalShares: lot.totalShares,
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
  const liqGroups = new Map<number, LiquidationBidOrder[]>();
  for (const lb of pendingLiqBids) {
    const group = liqGroups.get(lb.tileIndex) ?? [];
    group.push(lb);
    liqGroups.set(lb.tileIndex, group);
  }

  const liqTileIndices = [...liqGroups.keys()].sort((a, b) => a - b);
  for (const tileIdx of liqTileIndices) {
    const group = liqGroups.get(tileIdx)!;
    const sorted = [...group].sort((a, b) => {
      if (b.bidAmount !== a.bidAmount) {
        return b.bidAmount - a.bidAmount;
      }
      return compareAuctionTieBreak(a.playerId, b.playerId, state, config);
    });

    const winner = sorted[0]!;
    const currentTile = next.tiles[tileIdx];
    if (!currentTile || currentTile.kind === 'corner' || currentTile.bankShares <= 0) {
      throw new Error(`Cannot award Bank liquidation lot on tile ${tileIdx}: no Bank shares available`);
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
    const transferredShares = currentTile.bankShares;

    next = updatePlayer(next, winner.playerId, (p) => ({
      ...p,
      cash: p.cash - netPaid,
      liquidationLotsBought: p.liquidationLotsBought + 1,
    }));

    const prevOwnerCEO = currentTile.ownerCEO;
    const prevActingCEO = currentTile.actingCEO;
    let nextOwnerCEO: PlayerId | null = prevOwnerCEO;
    let targetActingCEO: PlayerId | null = prevActingCEO;

    next = updateTile(next, tileIdx, (t) => {
      const mergedShares: Record<PlayerId, number> = { ...t.shares };
      mergedShares[winner.playerId] =
        (getOwnValue(mergedShares, winner.playerId) ?? 0) + transferredShares;
      const tentative = {
        ...t,
        shares: normalizeSharesRecord(mergedShares),
        bankShares: 0,
      };
      nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
      targetActingCEO =
        t.ceoDelegation !== null ? t.ceoDelegation.hiredCeo : nextOwnerCEO;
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
        bidAmount: winner.bidAmount,
        sharkRefund,
        netPaid,
        sharesAcquired: transferredShares,
        totalShares: currentTile.totalShares,
      },
    });
    next = wonLiqEntry.state;
    entries.push(wonLiqEntry.entry);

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

  next = {
    ...next,
    liquidationAuctionsClosed: true,
    tiles: liqTileIndices.length > 0 ? recomputeAllAttractions(next.tiles, config) : next.tiles,
    liquidationBids: next.liquidationBids.map((b) => liqBidMap.get(b.id) ?? b),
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
    state: closed.state,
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
