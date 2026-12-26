import { isTileOwned, recomputeAllAttractions } from './map.ts';
import { ceilRatio } from './math.ts';
import { compareAuctionTieBreak } from './shares.ts';
import {
  appendLedger,
  getFreeCash,
  lockEscrow,
  releaseEscrow,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  CommandResult,
  GameConfig,
  GameState,
  LedgerEntry,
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
  config: GameConfig,
): CommandResult {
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

/**
 * Step 1 of Settlement per GDD Section 3.1:
 * - Round 1: Resolve all primary tiles. Highest bid wins; ties broken by role (Shark) then standard tie-break.
 * - Round 2: Only losing Round 1 bids whose backup tile is still unowned enter Round 2.
 * - Winners pay exact winning bid, receive 10,000 shares, acquire tile with acquiredYear = current year,
 *   and have excess deposit released back to freeCash.
 * - Losers have full deposit released back to freeCash; AP is NOT refunded.
 */
export function resolveSealedAuction(
  state: GameState,
  config: GameConfig,
): CommandResult {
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
  const bidMap = new Map<string, SealedBidOrder>(
    state.sealedBids.map((b) => [b.id, b]),
  );

  const pendingBids = state.sealedBids.filter(
    (b) => b.year === state.year && b.status === 'pending',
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
