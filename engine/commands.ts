import { resolveSealedAuction, submitSealedBid } from './auction.ts';
import {
  approveCoInvestment,
  recordDemolishVote,
  resolveConstruction,
  submitConstructionOrder,
} from './construction.ts';
import { handleYear0DraftLand, handleYear0DraftLandTimeout } from './draft.ts';
import { settleMarketAndDistribution } from './market.ts';
import { appendLedger, resolveBoundConfig, transitionToYear, updatePlayer } from './state.ts';
import type {
  BuildingType,
  CoInvestorInput,
  CommandError,
  CommandRecord,
  CommandResult,
  ConstructionActionKind,
  GameCommand,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerId,
} from './types.ts';

const VALID_BUILDING_TYPES: readonly BuildingType[] = ['R', 'I', 'C', 'P'];
const VALID_CONSTRUCTION_ACTIONS: readonly ConstructionActionKind[] = [
  'build',
  'upgrade',
  'demolish',
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function normInt(value: number): number {
  return value === 0 ? 0 : value;
}

function isBuildingType(value: unknown): value is BuildingType {
  return typeof value === 'string' && VALID_BUILDING_TYPES.includes(value as BuildingType);
}

function isConstructionAction(value: unknown): value is ConstructionActionKind {
  return (
    typeof value === 'string' &&
    VALID_CONSTRUCTION_ACTIONS.includes(value as ConstructionActionKind)
  );
}

function findUnexpectedKey(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[],
): string | null {
  for (const key of Object.keys(obj)) {
    if (obj[key] !== undefined && !allowedKeys.includes(key)) {
      return key;
    }
  }
  return null;
}

/**
 * Runtime structural validator and deep cloner for all Wave 01 commands.
 * Rejects malformed variants, wrong field types (e.g. string tile indices, non-boolean flags,
 * unknown actions), and returns a detached snapshot immune to post-submission caller mutation.
 */
export function validateAndCloneCommand(
  raw: unknown,
): { readonly ok: true; readonly command: GameCommand } | { readonly ok: false; readonly error: CommandError } {
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: 'Command must be a plain object' },
    };
  }

  const type = raw.type;
  if (!isNonEmptyString(type)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: 'Command must have a non-empty string "type"' },
    };
  }

  switch (type) {
    case 'year0_draft_land': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'tileIndex']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.tileIndex)) {
        return {
          ok: false,
          error: { code: 'INVALID_TILE', message: `${type}.tileIndex must be a safe integer` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, tileIndex: normInt(raw.tileIndex) },
      };
    }

    case 'year0_draft_land_timeout': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId },
      };
    }

    case 'set_auto_fund_limit': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'limit']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.limit)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_AUTO_FUND_LIMIT',
            message: `${type}.limit must be a safe integer`,
          },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, limit: normInt(raw.limit) },
      };
    }

    case 'approve_co_investment': {
      const extra = findUnexpectedKey(raw, [
        'type',
        'playerId',
        'tileIndex',
        'orderingPlayerId',
        'action',
        'buildingType',
        'maxContribution',
      ]);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isNonEmptyString(raw.orderingPlayerId)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type}.orderingPlayerId must be a non-empty string`,
          },
        };
      }
      if (!isSafeInt(raw.tileIndex)) {
        return {
          ok: false,
          error: { code: 'INVALID_TILE', message: `${type}.tileIndex must be a safe integer` },
        };
      }
      if (raw.action !== 'build' && raw.action !== 'upgrade') {
        return {
          ok: false,
          error: {
            code: 'INVALID_CONSTRUCTION_ACTION',
            message: `${type}.action must be "build" or "upgrade"`,
          },
        };
      }
      if (raw.buildingType !== undefined && !isBuildingType(raw.buildingType)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_BUILDING_TYPE',
            message: `${type}.buildingType must be one of R, I, C, P`,
          },
        };
      }
      if (!isSafeInt(raw.maxContribution)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COINVESTOR_AMOUNT',
            message: `${type}.maxContribution must be a safe integer`,
          },
        };
      }
      const cmd: GameCommand =
        raw.buildingType !== undefined
          ? {
              type,
              playerId: raw.playerId,
              tileIndex: normInt(raw.tileIndex),
              orderingPlayerId: raw.orderingPlayerId,
              action: raw.action,
              buildingType: raw.buildingType,
              maxContribution: normInt(raw.maxContribution),
            }
          : {
              type,
              playerId: raw.playerId,
              tileIndex: normInt(raw.tileIndex),
              orderingPlayerId: raw.orderingPlayerId,
              action: raw.action,
              maxContribution: normInt(raw.maxContribution),
            };
      return { ok: true, command: cmd };
    }

    case 'submit_sealed_bid': {
      const extra = findUnexpectedKey(raw, [
        'type',
        'playerId',
        'primaryTile',
        'primaryBid',
        'backupTile',
        'backupBid',
      ]);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.primaryTile)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_PRIMARY_TILE',
            message: `${type}.primaryTile must be a safe integer`,
          },
        };
      }
      if (!isSafeInt(raw.primaryBid)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_BID_AMOUNT',
            message: `${type}.primaryBid must be a safe integer`,
          },
        };
      }
      if (raw.backupTile !== undefined && !isSafeInt(raw.backupTile)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_BACKUP_TILE',
            message: `${type}.backupTile must be a safe integer`,
          },
        };
      }
      if (raw.backupBid !== undefined && !isSafeInt(raw.backupBid)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_BID_AMOUNT',
            message: `${type}.backupBid must be a safe integer`,
          },
        };
      }
      const cmd: GameCommand = {
        type,
        playerId: raw.playerId,
        primaryTile: normInt(raw.primaryTile),
        primaryBid: normInt(raw.primaryBid),
        ...(raw.backupTile !== undefined ? { backupTile: normInt(raw.backupTile) } : {}),
        ...(raw.backupBid !== undefined ? { backupBid: normInt(raw.backupBid) } : {}),
      };
      return { ok: true, command: cmd };
    }

    case 'submit_construction': {
      const extra = findUnexpectedKey(raw, [
        'type',
        'playerId',
        'tileIndex',
        'action',
        'buildingType',
        'coInvestors',
        'isContractLocked',
      ]);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.tileIndex)) {
        return {
          ok: false,
          error: {
            code: 'TILE_NOT_BUILDABLE',
            message: `${type}.tileIndex must be a safe integer`,
          },
        };
      }
      if (!isConstructionAction(raw.action)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_CONSTRUCTION_ACTION',
            message: `Unsupported construction action "${String(raw.action)}"`,
          },
        };
      }
      if (raw.buildingType !== undefined && !isBuildingType(raw.buildingType)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_BUILDING_TYPE',
            message: `${type}.buildingType must be one of R, I, C, P`,
          },
        };
      }
      if (raw.isContractLocked !== undefined && typeof raw.isContractLocked !== 'boolean') {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type}.isContractLocked must be a boolean`,
          },
        };
      }

      let clonedCoInvestors: CoInvestorInput[] | undefined;
      if (raw.coInvestors !== undefined) {
        if (!Array.isArray(raw.coInvestors)) {
          return {
            ok: false,
            error: {
              code: 'INVALID_COINVESTOR',
              message: `${type}.coInvestors must be an array`,
            },
          };
        }
        clonedCoInvestors = [];
        for (let i = 0; i < raw.coInvestors.length; i++) {
          const item: unknown = raw.coInvestors[i];
          if (!isPlainRecord(item)) {
            return {
              ok: false,
              error: {
                code: 'INVALID_COINVESTOR',
                message: `${type}.coInvestors[${i}] must be a plain object`,
              },
            };
          }
          const itemExtra = findUnexpectedKey(item, ['playerId', 'maxContribution']);
          if (itemExtra !== null) {
            return {
              ok: false,
              error: {
                code: 'INVALID_COINVESTOR',
                message: `Unexpected field "${itemExtra}" on ${type}.coInvestors[${i}]`,
              },
            };
          }
          if (!isNonEmptyString(item.playerId)) {
            return {
              ok: false,
              error: {
                code: 'INVALID_COINVESTOR',
                message: `${type}.coInvestors[${i}].playerId must be a non-empty string`,
              },
            };
          }
          if (!isSafeInt(item.maxContribution)) {
            return {
              ok: false,
              error: {
                code: 'INVALID_COINVESTOR_AMOUNT',
                message: `${type}.coInvestors[${i}].maxContribution must be a safe integer`,
              },
            };
          }
          clonedCoInvestors.push({
            playerId: item.playerId,
            maxContribution: normInt(item.maxContribution),
          });
        }
      }

      const cmd: GameCommand = {
        type,
        playerId: raw.playerId,
        tileIndex: normInt(raw.tileIndex),
        action: raw.action,
        ...(raw.buildingType !== undefined ? { buildingType: raw.buildingType } : {}),
        ...(clonedCoInvestors !== undefined ? { coInvestors: clonedCoInvestors } : {}),
        ...(raw.isContractLocked !== undefined ? { isContractLocked: raw.isContractLocked } : {}),
      };
      return { ok: true, command: cmd };
    }

    case 'vote_demolish': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'tileIndex', 'approve']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.playerId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.tileIndex)) {
        return {
          ok: false,
          error: { code: 'INVALID_TILE', message: `${type}.tileIndex must be a safe integer` },
        };
      }
      if (typeof raw.approve !== 'boolean') {
        return {
          ok: false,
          error: { code: 'INVALID_VOTE', message: `${type}.approve must be a boolean` },
        };
      }
      return {
        ok: true,
        command: {
          type,
          playerId: raw.playerId,
          tileIndex: normInt(raw.tileIndex),
          approve: raw.approve,
        },
      };
    }

    case 'resolve_auction':
    case 'resolve_construction':
    case 'resolve_year_through_construction':
    case 'resolve_market':
    case 'resolve_year_through_market':
    case 'advance_next_year': {
      const extra = findUnexpectedKey(raw, ['type']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      return { ok: true, command: { type } };
    }

    default:
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_COMMAND_TYPE',
          message: `Unsupported command type "${type}"`,
        },
      };
  }
}

/**
 * Returns a detached deep copy of a validated GameCommand.
 */
export function cloneCommand(command: GameCommand): GameCommand {
  const checked = validateAndCloneCommand(command);
  if (!checked.ok) {
    throw new Error(`Cannot clone invalid command: [${checked.error.code}] ${checked.error.message}`);
  }
  return checked.command;
}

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
  const player = Object.hasOwn(state.players, playerId) ? state.players[playerId] : undefined;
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
  if (state.year < 1) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Can only advance to next year from Year 1 or later',
      },
      state,
    };
  }
  if (state.phase === 'phase3_after_construction') {
    // Preserve Wave 01 construction-only path when no market settlement has occurred yet;
    // once a game uses market settlement, every subsequent year must settle its market first.
    if (state.lastMarketReport !== null) {
      return {
        ok: false,
        error: {
          code: 'MARKET_SETTLEMENT_REQUIRED',
          message: `Market settlement for year ${state.year} must run before advancing to year ${state.year + 1}`,
        },
        state,
      };
    }
  } else if (state.phase === 'phase3_after_market') {
    if (state.lastMarketReport === null || state.lastMarketReport.year !== state.year) {
      return {
        ok: false,
        error: {
          code: 'MARKET_SETTLEMENT_REQUIRED',
          message: `Missing market settlement report for year ${state.year}`,
        },
        state,
      };
    }
  } else {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message:
          'Can only advance to next year after phase3_after_construction (Wave 01) or phase3_after_market (Wave 02)',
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
    case 'approve_co_investment':
      return approveCoInvestment(state, command, config);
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
    case 'resolve_market':
      return settleMarketAndDistribution(state, config);
    case 'resolve_year_through_market': {
      const auctionRes = resolveSealedAuction(state, config);
      if (!auctionRes.ok) {
        return auctionRes;
      }
      const constructionRes = resolveConstruction(auctionRes.state, config);
      if (!constructionRes.ok) {
        return { ok: false, error: constructionRes.error, state };
      }
      const marketRes = settleMarketAndDistribution(constructionRes.state, config);
      if (!marketRes.ok) {
        return { ok: false, error: marketRes.error, state };
      }
      const combinedEntries: LedgerEntry[] = [
        ...auctionRes.ledgerEntries,
        ...constructionRes.ledgerEntries,
        ...marketRes.ledgerEntries,
      ];
      return { ok: true, state: marketRes.state, ledgerEntries: combinedEntries };
    }
    case 'advance_next_year':
      return handleAdvanceNextYear(state, config);
  }
}

/**
 * Pure, atomic command dispatcher.
 * - Uses the validated GameConfig bound to state when config is omitted, and rejects
 *   any explicitly supplied config that conflicts with the game's bound rules/versions.
 * - Validates command shape and runtime field types before dispatch.
 * - Snapshots accepted commands deeply so later caller mutation cannot alter history.
 * - Rejected commands return the exact original state with zero cash, escrow, AP, or board changes.
 */
export function applyCommand(
  state: GameState,
  command: GameCommand,
  config?: GameConfig,
): CommandResult {
  const boundConfig = resolveBoundConfig(state, config);
  if (!boundConfig.ok) {
    return {
      ok: false,
      error: { code: boundConfig.code, message: boundConfig.message },
      state,
    };
  }

  const validated = validateAndCloneCommand(command as unknown);
  if (!validated.ok) {
    return { ok: false, error: validated.error, state };
  }

  const sanitized = validated.command;
  const result = executeCommandRaw(state, sanitized, boundConfig.config);
  if (!result.ok) {
    return { ok: false, error: result.error, state };
  }

  const record: CommandRecord = {
    seq: state.commandLog.length + 1,
    year: state.year,
    phase: state.phase,
    command: cloneCommand(sanitized),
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
