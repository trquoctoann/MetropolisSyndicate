import { resolveSealedAuction, submitSealedBid } from './auction.ts';
import { DEFAULT_CONFIG } from './config.ts';
import {
  recordDemolishVote,
  resolveConstruction,
  submitConstructionOrder,
} from './construction.ts';
import { handleYear0DraftLand, handleYear0DraftLandTimeout } from './draft.ts';
import { appendLedger, transitionToYear, updatePlayer } from './state.ts';
import type {
  CommandRecord,
  CommandResult,
  GameCommand,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerId,
} from './types.ts';

function handleSetAutoFundLimit(
  state: GameState,
  playerId: PlayerId,
  limit: number,
): CommandResult {
  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'autoFundLimit can only be updated during Phase 2',
      },
      state,
    };
  }
  const player = state.players[playerId];
  if (!player) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${playerId}"` },
      state,
    };
  }
  if (!Number.isSafeInteger(limit) || limit < 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_AUTO_FUND_LIMIT',
        message: 'autoFundLimit must be a non-negative safe integer',
      },
      state,
    };
  }

  const previous = player.autoFundLimit;
  const next = updatePlayer(state, playerId, (p) => ({
    ...p,
    autoFundLimit: limit,
  }));
  const appended = appendLedger(next, {
    step: 'phase2_autofund_config',
    kind: 'auto_fund_limit_updated',
    playerId,
    detail: { previous, next: limit },
  });
  return { ok: true, state: appended.state, ledgerEntries: [appended.entry] };
}

function handleAdvanceNextYear(state: GameState, config: GameConfig): CommandResult {
  if (state.year < 1 || state.phase !== 'phase3_after_construction') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Can only advance to next year after phase3_after_construction',
      },
      state,
    };
  }
  if (state.year >= config.years.totalYears) {
    return {
      ok: false,
      error: {
        code: 'FINAL_YEAR_REACHED',
        message: `Already at final year ${config.years.totalYears}`,
      },
      state,
    };
  }
  const started = transitionToYear(state, state.year + 1, true, config);
  return { ok: true, state: started.state, ledgerEntries: started.entries };
}

function executeCommandRaw(
  state: GameState,
  command: GameCommand,
  config: GameConfig,
): CommandResult {
  switch (command.type) {
    case 'year0_draft_land':
      return handleYear0DraftLand(state, command.playerId, command.tileIndex, config);
    case 'year0_draft_land_timeout':
      return handleYear0DraftLandTimeout(state, command.playerId, config);
    case 'set_auto_fund_limit':
      return handleSetAutoFundLimit(state, command.playerId, command.limit);
    case 'submit_sealed_bid':
      return submitSealedBid(state, command, config);
    case 'submit_construction':
      return submitConstructionOrder(state, command, config);
    case 'vote_demolish':
      return recordDemolishVote(state, command.playerId, command.tileIndex, command.approve);
    case 'resolve_auction':
      return resolveSealedAuction(state, config);
    case 'resolve_construction':
      return resolveConstruction(state, config);
    case 'resolve_year_through_construction': {
      const auctionRes = resolveSealedAuction(state, config);
      if (!auctionRes.ok) {
        return auctionRes;
      }
      const constructionRes = resolveConstruction(auctionRes.state, config);
      if (!constructionRes.ok) {
        return { ok: false, error: constructionRes.error, state };
      }
      const combinedEntries: LedgerEntry[] = [
        ...auctionRes.ledgerEntries,
        ...constructionRes.ledgerEntries,
      ];
      return { ok: true, state: constructionRes.state, ledgerEntries: combinedEntries };
    }
    case 'advance_next_year':
      return handleAdvanceNextYear(state, config);
  }
}

/**
 * Pure, atomic command dispatcher.
 * - Accepted commands append themselves to state.commandLog for exact deterministic replay.
 * - Rejected commands return the exact original state with zero cash, escrow, AP, or board changes.
 */
export function applyCommand(
  state: GameState,
  command: GameCommand,
  config: GameConfig = DEFAULT_CONFIG,
): CommandResult {
  const result = executeCommandRaw(state, command, config);
  if (!result.ok) {
    return { ok: false, error: result.error, state };
  }
  const record: CommandRecord = {
    seq: state.commandLog.length + 1,
    year: state.year,
    phase: state.phase,
    command,
  };
  return {
    ok: true,
    state: {
      ...result.state,
      commandLog: [...state.commandLog, record],
    },
    ledgerEntries: result.ledgerEntries,
  };
}
