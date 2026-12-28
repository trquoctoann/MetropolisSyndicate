import {
  resolveLiquidationAuctions,
  resolveSealedAuction,
  submitLiquidationBid,
  submitSealedBid,
} from './auction.ts';
import { bankBorrow, bankRepay, buyInsurance } from './banking.ts';
import {
  approveCoInvestment,
  recordDemolishVote,
  resolveConstruction,
  submitConstructionOrder,
} from './construction.ts';
import {
  acceptConditionalConstruction,
  acceptDirectTrade,
  cancelConditionalConstruction,
  cancelDirectTrade,
  proposeConditionalConstruction,
  proposeDirectTrade,
  rejectConditionalConstruction,
  rejectDirectTrade,
} from './contracts.ts';
import {
  resolveCovertStep3,
  submitCovertAction,
  voteAntitrust,
  voteNoConfidence,
} from './covert.ts';
import { handleYear0DraftLand, handleYear0DraftLandTimeout } from './draft.ts';
import { settleMarketAndDistribution } from './market.ts';
import { rational } from './math.ts';
import {
  closeVetoWindow,
  inspectEmbezzlementLog,
  issueMayorDecree,
  resolveElection,
  submitElectionBid,
  voteVeto,
} from './politics.ts';
import { resolveYearEnd } from './settlement.ts';
import { appendLedger, resolveBoundConfig, transitionToYear, updatePlayer } from './state.ts';
import type {
  AnnualSettlementReport,
  BuildingType,
  CoInvestorInput,
  CommandError,
  CommandRecord,
  CommandResult,
  ConstructionActionKind,
  CovertActionInput,
  DistrictId,
  FinalScoringReport,
  GameCommand,
  GameConfig,
  GameState,
  LedgerEntry,
  MarketModifiers,
  MarketSettlementReport,
  MayorDecreeInput,
  PlayerId,
  Rational,
  SettleYearOptions,
  YearEndOptions,
} from './types.ts';

export type { SettleYearOptions } from './types.ts';

const VALID_BUILDING_TYPES: readonly BuildingType[] = ['R', 'I', 'C', 'P'];
const VALID_DISTRICTS: readonly DistrictId[] = ['Q1', 'Q2', 'Q3', 'Q4'];
const VALID_CONSTRUCTION_ACTIONS: readonly ConstructionActionKind[] = [
  'build',
  'upgrade',
  'demolish',
];

const MAX_MODIFIER_NPC_OVERRIDE = 1_000_000;
const MAX_RATE_ADJUSTMENT_ABS_PCT = 100;

const PHASE2_ACTION_COMMAND_TYPES: ReadonlySet<GameCommand['type']> = new Set<GameCommand['type']>([
  'set_auto_fund_limit',
  'approve_co_investment',
  'submit_sealed_bid',
  'submit_liquidation_bid',
  'close_liquidation_auctions',
  'submit_construction',
  'vote_demolish',
  'bank_borrow',
  'bank_repay',
  'buy_insurance',
  'submit_election_bid',
  'resolve_election',
  'issue_mayor_decree',
  'vote_veto',
  'close_veto_window',
  'submit_covert_action',
  'vote_no_confidence',
  'vote_antitrust',
  'inspect_embezzlement_log',
  'propose_direct_trade',
  'accept_direct_trade',
  'reject_direct_trade',
  'cancel_direct_trade',
  'propose_conditional_construction',
  'accept_conditional_construction',
  'reject_conditional_construction',
  'cancel_conditional_construction',
]);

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

function validateAndCloneRationalModifier(
  raw: unknown,
  label: string,
): { readonly ok: true; readonly value: Rational } | { readonly ok: false; readonly error: CommandError } {
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `${label} must be a Rational object { n, d }` },
    };
  }
  const extra = findUnexpectedKey(raw, ['n', 'd']);
  if (extra !== null) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${label}` },
    };
  }
  if (typeof raw.n !== 'bigint' || typeof raw.d !== 'bigint' || raw.d <= 0n || raw.n < 0n) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: `${label} must have non-negative bigint numerator n and positive bigint denominator d`,
      },
    };
  }
  return { ok: true, value: rational(raw.n, raw.d) };
}

function validateAndCloneMarketModifiers(
  raw: unknown,
  label: string,
): { readonly ok: true; readonly value: MarketModifiers | undefined } | { readonly ok: false; readonly error: CommandError } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `${label} must be a plain object` },
    };
  }
  const extra = findUnexpectedKey(raw, [
    'climateSummitActive',
    'districtPolicyMultipliers',
    'buildingPolicyMultipliers',
    'districtDemandEventMultipliers',
    'tileCapacityEventMultipliers',
    'overrideNpcLabor',
    'overrideNpcGoodsSupply',
  ]);
  if (extra !== null) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${label}` },
    };
  }

  let hasAny = false;
  let climateSummitActive: boolean | undefined;
  if (raw.climateSummitActive !== undefined) {
    if (typeof raw.climateSummitActive !== 'boolean') {
      return {
        ok: false,
        error: { code: 'INVALID_COMMAND', message: `${label}.climateSummitActive must be a boolean` },
      };
    }
    climateSummitActive = raw.climateSummitActive;
    hasAny = true;
  }

  let overrideNpcLabor: number | undefined;
  if (raw.overrideNpcLabor !== undefined) {
    if (
      !isSafeInt(raw.overrideNpcLabor) ||
      raw.overrideNpcLabor < 0 ||
      raw.overrideNpcLabor > MAX_MODIFIER_NPC_OVERRIDE
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.overrideNpcLabor must be a safe integer in [0, ${MAX_MODIFIER_NPC_OVERRIDE}]`,
        },
      };
    }
    overrideNpcLabor = normInt(raw.overrideNpcLabor);
    hasAny = true;
  }

  let overrideNpcGoodsSupply: number | undefined;
  if (raw.overrideNpcGoodsSupply !== undefined) {
    if (
      !isSafeInt(raw.overrideNpcGoodsSupply) ||
      raw.overrideNpcGoodsSupply < 0 ||
      raw.overrideNpcGoodsSupply > MAX_MODIFIER_NPC_OVERRIDE
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.overrideNpcGoodsSupply must be a safe integer in [0, ${MAX_MODIFIER_NPC_OVERRIDE}]`,
        },
      };
    }
    overrideNpcGoodsSupply = normInt(raw.overrideNpcGoodsSupply);
    hasAny = true;
  }

  const parseDistrictMap = (
    src: unknown,
    subLabel: string,
  ):
    | { readonly ok: true; readonly value: Partial<Record<DistrictId, Rational>> | undefined }
    | { readonly ok: false; readonly error: CommandError } => {
    if (src === undefined) return { ok: true, value: undefined };
    if (!isPlainRecord(src)) {
      return {
        ok: false,
        error: { code: 'INVALID_COMMAND', message: `${subLabel} must be a plain object` },
      };
    }
    const out: Partial<Record<DistrictId, Rational>> = {};
    let count = 0;
    for (const key of Object.keys(src)) {
      if (src[key] === undefined) continue;
      if (!VALID_DISTRICTS.includes(key as DistrictId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Invalid district "${key}" in ${subLabel}` },
        };
      }
      const checked = validateAndCloneRationalModifier(src[key], `${subLabel}.${key}`);
      if (!checked.ok) return checked;
      out[key as DistrictId] = checked.value;
      count++;
    }
    return { ok: true, value: count > 0 ? out : undefined };
  };

  const dPol = parseDistrictMap(raw.districtPolicyMultipliers, `${label}.districtPolicyMultipliers`);
  if (!dPol.ok) return dPol;
  if (dPol.value !== undefined) hasAny = true;

  const dDem = parseDistrictMap(
    raw.districtDemandEventMultipliers,
    `${label}.districtDemandEventMultipliers`,
  );
  if (!dDem.ok) return dDem;
  if (dDem.value !== undefined) hasAny = true;

  let bPol: Partial<Record<BuildingType, Rational>> | undefined;
  if (raw.buildingPolicyMultipliers !== undefined) {
    if (!isPlainRecord(raw.buildingPolicyMultipliers)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.buildingPolicyMultipliers must be a plain object`,
        },
      };
    }
    const out: Partial<Record<BuildingType, Rational>> = {};
    let count = 0;
    for (const key of Object.keys(raw.buildingPolicyMultipliers)) {
      const val = raw.buildingPolicyMultipliers[key];
      if (val === undefined) continue;
      if (!isBuildingType(key)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `Invalid building type "${key}" in ${label}.buildingPolicyMultipliers`,
          },
        };
      }
      const checked = validateAndCloneRationalModifier(
        val,
        `${label}.buildingPolicyMultipliers.${key}`,
      );
      if (!checked.ok) return checked;
      out[key] = checked.value;
      count++;
    }
    if (count > 0) {
      bPol = out;
      hasAny = true;
    }
  }

  let tCap: Record<number, Rational> | undefined;
  if (raw.tileCapacityEventMultipliers !== undefined) {
    if (!isPlainRecord(raw.tileCapacityEventMultipliers)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.tileCapacityEventMultipliers must be a plain object`,
        },
      };
    }
    const out: Record<number, Rational> = {};
    let count = 0;
    for (const key of Object.keys(raw.tileCapacityEventMultipliers)) {
      const val = raw.tileCapacityEventMultipliers[key];
      if (val === undefined) continue;
      if (!/^\d+$/.test(key)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `Invalid tile index "${key}" in ${label}.tileCapacityEventMultipliers`,
          },
        };
      }
      const idx = Number(key);
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= 32) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `Out-of-range tile index "${key}" in ${label}.tileCapacityEventMultipliers`,
          },
        };
      }
      const checked = validateAndCloneRationalModifier(
        val,
        `${label}.tileCapacityEventMultipliers.${key}`,
      );
      if (!checked.ok) return checked;
      out[idx] = checked.value;
      count++;
    }
    if (count > 0) {
      tCap = out;
      hasAny = true;
    }
  }

  if (!hasAny) {
    return { ok: true, value: undefined };
  }

  return {
    ok: true,
    value: {
      ...(climateSummitActive !== undefined ? { climateSummitActive } : {}),
      ...(dPol.value !== undefined ? { districtPolicyMultipliers: dPol.value } : {}),
      ...(bPol !== undefined ? { buildingPolicyMultipliers: bPol } : {}),
      ...(dDem.value !== undefined ? { districtDemandEventMultipliers: dDem.value } : {}),
      ...(tCap !== undefined ? { tileCapacityEventMultipliers: tCap } : {}),
      ...(overrideNpcLabor !== undefined ? { overrideNpcLabor } : {}),
      ...(overrideNpcGoodsSupply !== undefined ? { overrideNpcGoodsSupply } : {}),
    },
  };
}

function validateAndCloneYearEndOptions(
  raw: unknown,
  label: string,
): { readonly ok: true; readonly value: YearEndOptions | undefined } | { readonly ok: false; readonly error: CommandError } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `${label} must be a plain object` },
    };
  }
  const extra = findUnexpectedKey(raw, ['rateAdjustmentPct', 'qualifyingStimulusInRecession']);
  if (extra !== null) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${label}` },
    };
  }

  let hasAny = false;
  let rateAdjustmentPct: number | undefined;
  if (raw.rateAdjustmentPct !== undefined) {
    if (
      !isSafeInt(raw.rateAdjustmentPct) ||
      raw.rateAdjustmentPct < -MAX_RATE_ADJUSTMENT_ABS_PCT ||
      raw.rateAdjustmentPct > MAX_RATE_ADJUSTMENT_ABS_PCT
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.rateAdjustmentPct must be a safe integer in [-${MAX_RATE_ADJUSTMENT_ABS_PCT}, ${MAX_RATE_ADJUSTMENT_ABS_PCT}]`,
        },
      };
    }
    rateAdjustmentPct = normInt(raw.rateAdjustmentPct);
    hasAny = true;
  }

  let qualifyingStimulusInRecession: boolean | undefined;
  if (raw.qualifyingStimulusInRecession !== undefined) {
    if (typeof raw.qualifyingStimulusInRecession !== 'boolean') {
      return {
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `${label}.qualifyingStimulusInRecession must be a boolean`,
        },
      };
    }
    qualifyingStimulusInRecession = raw.qualifyingStimulusInRecession;
    hasAny = true;
  }

  if (!hasAny) {
    return { ok: true, value: undefined };
  }

  return {
    ok: true,
    value: {
      ...(rateAdjustmentPct !== undefined ? { rateAdjustmentPct } : {}),
      ...(qualifyingStimulusInRecession !== undefined ? { qualifyingStimulusInRecession } : {}),
    },
  };
}

function validateAndCloneSettleYearOptions(
  raw: unknown,
  label: string,
): { readonly ok: true; readonly value: SettleYearOptions | undefined } | { readonly ok: false; readonly error: CommandError } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `${label} must be a plain object` },
    };
  }
  const extra = findUnexpectedKey(raw, ['marketModifiers', 'yearEndOptions']);
  if (extra !== null) {
    return {
      ok: false,
      error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${label}` },
    };
  }

  const mm = validateAndCloneMarketModifiers(raw.marketModifiers, `${label}.marketModifiers`);
  if (!mm.ok) return mm;

  const ye = validateAndCloneYearEndOptions(raw.yearEndOptions, `${label}.yearEndOptions`);
  if (!ye.ok) return ye;

  if (mm.value === undefined && ye.value === undefined) {
    return { ok: true, value: undefined };
  }

  return {
    ok: true,
    value: {
      ...(mm.value !== undefined ? { marketModifiers: mm.value } : {}),
      ...(ye.value !== undefined ? { yearEndOptions: ye.value } : {}),
    },
  };
}

/**
 * Runtime structural validator and deep cloner for all Wave 01-03 commands.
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

    case 'bank_borrow': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'amount']);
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
      if (!isSafeInt(raw.amount)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_LOAN_AMOUNT',
            message: `${type}.amount must be a safe integer`,
          },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, amount: normInt(raw.amount) },
      };
    }

    case 'bank_repay': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'amount']);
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
      if (!isSafeInt(raw.amount)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_REPAY_AMOUNT',
            message: `${type}.amount must be a safe integer`,
          },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, amount: normInt(raw.amount) },
      };
    }

    case 'buy_insurance': {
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

    case 'submit_liquidation_bid': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'tileIndex', 'lotId', 'bidAmount']);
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
      if (raw.lotId !== undefined && !isNonEmptyString(raw.lotId)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_LIQUIDATION_LOT',
            message: `${type}.lotId must be a non-empty string when provided`,
          },
        };
      }
      if (!isSafeInt(raw.bidAmount)) {
        return {
          ok: false,
          error: { code: 'INVALID_BID_AMOUNT', message: `${type}.bidAmount must be a safe integer` },
        };
      }
      return {
        ok: true,
        command: {
          type,
          playerId: raw.playerId,
          tileIndex: normInt(raw.tileIndex),
          ...(raw.lotId !== undefined ? { lotId: raw.lotId } : {}),
          bidAmount: normInt(raw.bidAmount),
        },
      };
    }

    case 'submit_election_bid': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'candidateId', 'campaignSpend']);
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
      if (!isNonEmptyString(raw.candidateId)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.candidateId must be a non-empty string` },
        };
      }
      if (!isSafeInt(raw.campaignSpend)) {
        return {
          ok: false,
          error: { code: 'INVALID_CAMPAIGN_SPEND', message: `${type}.campaignSpend must be a safe integer` },
        };
      }
      return {
        ok: true,
        command: {
          type,
          playerId: raw.playerId,
          candidateId: raw.candidateId,
          campaignSpend: normInt(raw.campaignSpend),
        },
      };
    }

    case 'issue_mayor_decree': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'decree']);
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
      if (!isPlainRecord(raw.decree) || !isNonEmptyString(raw.decree.kind)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.decree must be an object with string kind` },
        };
      }
      const d = raw.decree;
      let clonedDecree: MayorDecreeInput;
      if (d.kind === 'subsidy' || d.kind === 'inspection') {
        const dExtra = findUnexpectedKey(d, ['kind', 'targetType', 'target']);
        if (dExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${dExtra}" on ${type}.decree` },
          };
        }
        if (d.targetType === 'district') {
          if (typeof d.target !== 'string' || !VALID_DISTRICTS.includes(d.target as DistrictId)) {
            return {
              ok: false,
              error: { code: 'INVALID_COMMAND', message: `${type}.decree.target must be Q1..Q4` },
            };
          }
          clonedDecree = { kind: d.kind, targetType: 'district', target: d.target as DistrictId };
        } else if (d.targetType === 'building') {
          if (!isBuildingType(d.target)) {
            return {
              ok: false,
              error: { code: 'INVALID_COMMAND', message: `${type}.decree.target must be R, I, C, or P` },
            };
          }
          clonedDecree = { kind: d.kind, targetType: 'building', target: d.target };
        } else {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `${type}.decree.targetType must be "district" or "building"` },
          };
        }
      } else if (d.kind === 'stimulus' || d.kind === 'embezzlement') {
        const dExtra = findUnexpectedKey(d, ['kind', 'amount']);
        if (dExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${dExtra}" on ${type}.decree` },
          };
        }
        if (!isSafeInt(d.amount)) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `${type}.decree.amount must be a safe integer` },
          };
        }
        clonedDecree = { kind: d.kind, amount: normInt(d.amount) };
      } else if (d.kind === 'rate_adjustment') {
        const dExtra = findUnexpectedKey(d, ['kind', 'deltaPct']);
        if (dExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${dExtra}" on ${type}.decree` },
          };
        }
        if (d.deltaPct !== 2 && d.deltaPct !== -2) {
          return {
            ok: false,
            error: { code: 'INVALID_RATE_ADJUSTMENT', message: `${type}.decree.deltaPct must be 2 or -2` },
          };
        }
        clonedDecree = { kind: 'rate_adjustment', deltaPct: d.deltaPct };
      } else {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unsupported decree kind "${d.kind}"` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, decree: clonedDecree },
      };
    }

    case 'vote_veto': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'decreeId', 'approve']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId) || !isNonEmptyString(raw.decreeId) || typeof raw.approve !== 'boolean') {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type} requires playerId, decreeId strings and boolean approve` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, decreeId: raw.decreeId, approve: raw.approve },
      };
    }

    case 'submit_covert_action': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'action']);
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
      if (!isPlainRecord(raw.action) || !isNonEmptyString(raw.action.kind)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.action must be an object with string kind` },
        };
      }
      const a = raw.action;
      let clonedAction: CovertActionInput;
      if (a.kind === 'security' || a.kind === 'strike') {
        const aExtra = findUnexpectedKey(a, ['kind', 'tileIndex']);
        if (aExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${aExtra}" on ${type}.action` },
          };
        }
        if (!isSafeInt(a.tileIndex)) {
          return {
            ok: false,
            error: { code: 'INVALID_TILE', message: `${type}.action.tileIndex must be a safe integer` },
          };
        }
        clonedAction = { kind: a.kind, tileIndex: normInt(a.tileIndex) };
      } else if (a.kind === 'audit' || a.kind === 'no_confidence') {
        const aExtra = findUnexpectedKey(a, ['kind']);
        if (aExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${aExtra}" on ${type}.action` },
          };
        }
        clonedAction = { kind: a.kind };
      } else if (a.kind === 'antitrust') {
        const aExtra = findUnexpectedKey(a, ['kind', 'defendantId']);
        if (aExtra !== null) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `Unexpected field "${aExtra}" on ${type}.action` },
          };
        }
        if (!isNonEmptyString(a.defendantId)) {
          return {
            ok: false,
            error: { code: 'INVALID_COMMAND', message: `${type}.action.defendantId must be a non-empty string` },
          };
        }
        clonedAction = { kind: 'antitrust', defendantId: a.defendantId };
      } else {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unsupported covert action kind "${a.kind}"` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, action: clonedAction },
      };
    }

    case 'vote_no_confidence': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'approve']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId) || typeof raw.approve !== 'boolean') {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type} requires string playerId and boolean approve` },
        };
      }
      return {
        ok: true,
        command: { type, playerId: raw.playerId, approve: raw.approve },
      };
    }

    case 'vote_antitrust': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'defendantId', 'approve']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId) || !isNonEmptyString(raw.defendantId) || typeof raw.approve !== 'boolean') {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type} requires playerId, defendantId strings and boolean approve` },
        };
      }
      return {
        ok: true,
        command: {
          type,
          playerId: raw.playerId,
          defendantId: raw.defendantId,
          approve: raw.approve,
        },
      };
    }

    case 'inspect_embezzlement_log': {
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
      return { ok: true, command: { type, playerId: raw.playerId } };
    }

    case 'propose_direct_trade': {
      const extra = findUnexpectedKey(raw, [
        'type',
        'proposerId',
        'counterpartyId',
        'sellerId',
        'buyerId',
        'tileIndex',
        'shareAmount',
        'cashPrice',
      ]);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (
        !isNonEmptyString(raw.proposerId) ||
        !isNonEmptyString(raw.counterpartyId) ||
        !isNonEmptyString(raw.sellerId) ||
        !isNonEmptyString(raw.buyerId)
      ) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type} requires non-empty string proposerId, counterpartyId, sellerId, and buyerId`,
          },
        };
      }
      if (!isSafeInt(raw.tileIndex) || !isSafeInt(raw.shareAmount) || !isSafeInt(raw.cashPrice)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type} requires safe integer tileIndex, shareAmount, and cashPrice`,
          },
        };
      }
      return {
        ok: true,
        command: {
          type,
          proposerId: raw.proposerId,
          counterpartyId: raw.counterpartyId,
          sellerId: raw.sellerId,
          buyerId: raw.buyerId,
          tileIndex: normInt(raw.tileIndex),
          shareAmount: normInt(raw.shareAmount),
          cashPrice: normInt(raw.cashPrice),
        },
      };
    }

    case 'accept_direct_trade':
    case 'reject_direct_trade':
    case 'cancel_direct_trade':
    case 'accept_conditional_construction':
    case 'reject_conditional_construction':
    case 'cancel_conditional_construction': {
      const extra = findUnexpectedKey(raw, ['type', 'playerId', 'offerId']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (!isNonEmptyString(raw.playerId) || !isNonEmptyString(raw.offerId)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type} requires non-empty string playerId and offerId`,
          },
        };
      }
      return {
        ok: true,
        command: {
          type,
          playerId: raw.playerId,
          offerId: raw.offerId,
        },
      };
    }

    case 'propose_conditional_construction': {
      const extra = findUnexpectedKey(raw, [
        'type',
        'proposerId',
        'counterpartyId',
        'builderPlayerId',
        'funderPlayerId',
        'tileIndex',
        'action',
        'buildingType',
        'funderContribution',
      ]);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      if (
        !isNonEmptyString(raw.proposerId) ||
        !isNonEmptyString(raw.counterpartyId) ||
        !isNonEmptyString(raw.builderPlayerId) ||
        !isNonEmptyString(raw.funderPlayerId)
      ) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type} requires non-empty string proposerId, counterpartyId, builderPlayerId, and funderPlayerId`,
          },
        };
      }
      if (raw.action !== 'build' && raw.action !== 'upgrade') {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.action must be "build" or "upgrade"` },
        };
      }
      if (raw.buildingType !== undefined && !isBuildingType(raw.buildingType)) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `${type}.buildingType must be R, I, C, or P` },
        };
      }
      if (!isSafeInt(raw.tileIndex) || !isSafeInt(raw.funderContribution)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message: `${type} requires safe integer tileIndex and funderContribution`,
          },
        };
      }
      return {
        ok: true,
        command: {
          type,
          proposerId: raw.proposerId,
          counterpartyId: raw.counterpartyId,
          builderPlayerId: raw.builderPlayerId,
          funderPlayerId: raw.funderPlayerId,
          tileIndex: normInt(raw.tileIndex),
          action: raw.action,
          ...(raw.buildingType !== undefined ? { buildingType: raw.buildingType } : {}),
          funderContribution: normInt(raw.funderContribution),
        },
      };
    }

    case 'close_liquidation_auctions':
    case 'resolve_election':
    case 'close_veto_window':
    case 'resolve_auction':
    case 'resolve_construction':
    case 'resolve_covert':
    case 'resolve_year_through_construction':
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

    case 'resolve_market':
    case 'resolve_year_through_market': {
      const extra = findUnexpectedKey(raw, ['type', 'modifiers']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      const checked = validateAndCloneMarketModifiers(raw.modifiers, `${type}.modifiers`);
      if (!checked.ok) return checked;
      return {
        ok: true,
        command: checked.value !== undefined ? { type, modifiers: checked.value } : { type },
      };
    }

    case 'resolve_year_end': {
      const extra = findUnexpectedKey(raw, ['type', 'options']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      const checked = validateAndCloneYearEndOptions(raw.options, `${type}.options`);
      if (!checked.ok) return checked;
      return {
        ok: true,
        command: checked.value !== undefined ? { type, options: checked.value } : { type },
      };
    }

    case 'settle_year': {
      const extra = findUnexpectedKey(raw, ['type', 'options']);
      if (extra !== null) {
        return {
          ok: false,
          error: { code: 'INVALID_COMMAND', message: `Unexpected field "${extra}" on ${type}` },
        };
      }
      const checked = validateAndCloneSettleYearOptions(raw.options, `${type}.options`);
      if (!checked.ok) return checked;
      return {
        ok: true,
        command: checked.value !== undefined ? { type, options: checked.value } : { type },
      };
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
  if (state.electionPending && !state.electionResolved) {
    return {
      ok: false,
      error: {
        code: 'ELECTION_PENDING',
        message: 'Phase 1 election must resolve before updating Phase 2 autoFundLimit',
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
  const next: GameState = {
    ...updatePlayer(state, playerId, (p) => ({
      ...p,
      autoFundLimit: limit,
    })),
    mayorNegotiationStarted:
      state.mayorNegotiationStarted || state.activeTerm?.mayorId === playerId,
  };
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
  if (state.phase === 'game_over') {
    return {
      ok: false,
      error: {
        code: 'FINAL_YEAR_REACHED',
        message: `Game has already ended at final year ${config.years.totalYears}`,
      },
      state,
    };
  }
  if (state.phase === 'phase3_after_construction') {
    if (state.financialCycleActive || state.lastAnnualSettlement !== null) {
      return {
        ok: false,
        error: {
          code: 'YEAR_END_SETTLEMENT_REQUIRED',
          message: `Annual settlement for year ${state.year} must run before advancing to year ${state.year + 1}`,
        },
        state,
      };
    }
    // Preserve Wave 01 construction-only path when no market/annual settlement has occurred yet;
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
    if (state.financialCycleActive || state.lastAnnualSettlement !== null) {
      return {
        ok: false,
        error: {
          code: 'YEAR_END_SETTLEMENT_REQUIRED',
          message: `Annual settlement (Steps 8-12) for year ${state.year} must run before advancing to year ${state.year + 1}`,
        },
        state,
      };
    }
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
  } else if (state.phase === 'phase3_year_complete') {
    if (state.lastAnnualSettlement === null || state.lastAnnualSettlement.year !== state.year) {
      return {
        ok: false,
        error: {
          code: 'YEAR_END_SETTLEMENT_REQUIRED',
          message: `Missing annual settlement report for year ${state.year}`,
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
          'Can only advance to next year after phase3_after_construction (Wave 01), phase3_after_market (Wave 02), or phase3_year_complete (Wave 03)',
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
      return submitSealedBid(state, command);
    case 'submit_liquidation_bid':
      return submitLiquidationBid(state, command);
    case 'close_liquidation_auctions':
      return resolveLiquidationAuctions(state);
    case 'submit_construction':
      return submitConstructionOrder(state, command, config);
    case 'vote_demolish':
      return recordDemolishVote(state, command.playerId, command.tileIndex, command.approve);
    case 'bank_borrow':
      return bankBorrow(state, command.playerId, command.amount);
    case 'bank_repay':
      return bankRepay(state, command.playerId, command.amount);
    case 'buy_insurance':
      return buyInsurance(state, command.playerId);
    case 'submit_election_bid':
      return submitElectionBid(state, command);
    case 'resolve_election':
      return resolveElection(state);
    case 'issue_mayor_decree':
      return issueMayorDecree(state, command.playerId, command.decree);
    case 'vote_veto':
      return voteVeto(state, command.playerId, command.decreeId, command.approve);
    case 'close_veto_window':
      return closeVetoWindow(state);
    case 'submit_covert_action':
      return submitCovertAction(state, command.playerId, command.action);
    case 'vote_no_confidence':
      return voteNoConfidence(state, command.playerId, command.approve);
    case 'vote_antitrust':
      return voteAntitrust(state, command.playerId, command.defendantId, command.approve);
    case 'inspect_embezzlement_log':
      return inspectEmbezzlementLog(state, command.playerId);
    case 'propose_direct_trade':
      return proposeDirectTrade(state, command, config);
    case 'accept_direct_trade':
      return acceptDirectTrade(state, command, config);
    case 'reject_direct_trade':
      return rejectDirectTrade(state, command);
    case 'cancel_direct_trade':
      return cancelDirectTrade(state, command);
    case 'propose_conditional_construction':
      return proposeConditionalConstruction(state, command, config);
    case 'accept_conditional_construction':
      return acceptConditionalConstruction(state, command, config);
    case 'reject_conditional_construction':
      return rejectConditionalConstruction(state, command);
    case 'cancel_conditional_construction':
      return cancelConditionalConstruction(state, command);
    case 'resolve_auction':
      return resolveSealedAuction(state);
    case 'resolve_construction':
      return resolveConstruction(state, config);
    case 'resolve_covert':
      return resolveCovertStep3(state);
    case 'resolve_year_through_construction': {
      const auctionRes = resolveSealedAuction(state);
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
      return settleMarketAndDistribution(state, undefined, command.modifiers);
    case 'resolve_year_through_market': {
      const auctionRes = resolveSealedAuction(state);
      if (!auctionRes.ok) {
        return auctionRes;
      }
      const constructionRes = resolveConstruction(auctionRes.state, config);
      if (!constructionRes.ok) {
        return { ok: false, error: constructionRes.error, state };
      }
      const marketRes = settleMarketAndDistribution(
        constructionRes.state,
        undefined,
        command.modifiers,
      );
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
    case 'resolve_year_end':
      return resolveYearEnd(state, undefined, command.options);
    case 'settle_year': {
      const auctionRes = resolveSealedAuction(state);
      if (!auctionRes.ok) {
        return auctionRes;
      }
      const constructionRes = resolveConstruction(auctionRes.state, config);
      if (!constructionRes.ok) {
        return { ok: false, error: constructionRes.error, state };
      }
      const marketRes = settleMarketAndDistribution(
        constructionRes.state,
        undefined,
        command.options?.marketModifiers,
      );
      if (!marketRes.ok) {
        return { ok: false, error: marketRes.error, state };
      }
      const yearEndRes = resolveYearEnd(
        marketRes.state,
        undefined,
        command.options?.yearEndOptions,
      );
      if (!yearEndRes.ok) {
        return { ok: false, error: yearEndRes.error, state };
      }
      const combinedEntries: LedgerEntry[] = [
        ...auctionRes.ledgerEntries,
        ...constructionRes.ledgerEntries,
        ...marketRes.ledgerEntries,
        ...yearEndRes.ledgerEntries,
      ];
      return { ok: true, state: yearEndRes.state, ledgerEntries: combinedEntries };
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

export type SettleYearResult =
  | {
      readonly ok: true;
      readonly state: GameState;
      readonly ledgerEntries: readonly LedgerEntry[];
      readonly marketReport: MarketSettlementReport;
      readonly annualReport: AnnualSettlementReport;
      readonly finalScoring: FinalScoringReport | null;
    }
  | {
      readonly ok: false;
      readonly error: CommandError;
      readonly state: GameState;
    };

/**
 * Full annual settlement helper per GDD Section 11:
 * - Requires a Year 1+ phase2_negotiation starting state.
 * - Accepts only valid Phase 2 actions in the batch (rejects lifecycle/settlement/advance
 *   commands atomically without mutating state even after valid earlier orders).
 * - Always records every action and settle_year (preserving any effective options, while
 *   treating empty options `{}` identically to omission) in commandLog so ReplayBundle
 *   export and playback reproduce the exact state, ledger, and reports.
 */
export function settleYear(
  state: GameState,
  actions: readonly GameCommand[] = [],
  config?: GameConfig,
  options?: SettleYearOptions,
): SettleYearResult {
  const boundConfig = resolveBoundConfig(state, config);
  if (!boundConfig.ok) {
    return {
      ok: false,
      error: { code: boundConfig.code, message: boundConfig.message },
      state,
    };
  }

  if (state.year < 1 || state.phase !== 'phase2_negotiation') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'settleYear requires phase2_negotiation in Year 1+',
      },
      state,
    };
  }

  if (!Array.isArray(actions)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: 'settleYear actions must be an array of Phase 2 commands',
      },
      state,
    };
  }

  const normalizedOptions = validateAndCloneSettleYearOptions(options, 'settleYear.options');
  if (!normalizedOptions.ok) {
    return { ok: false, error: normalizedOptions.error, state };
  }

  const validatedActions: GameCommand[] = [];
  for (let i = 0; i < actions.length; i++) {
    const checked = validateAndCloneCommand(actions[i] as unknown);
    if (!checked.ok) {
      return { ok: false, error: checked.error, state };
    }
    if (!PHASE2_ACTION_COMMAND_TYPES.has(checked.command.type)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PHASE2_ACTION',
          message: `Command "${checked.command.type}" at index ${i} is not a Phase 2 action and cannot be included in a settleYear batch`,
        },
        state,
      };
    }
    validatedActions.push(checked.command);
  }

  let current = state;
  const allEntries: LedgerEntry[] = [];

  for (const action of validatedActions) {
    const res = applyCommand(current, action);
    if (!res.ok) {
      return { ok: false, error: res.error, state };
    }
    if (res.state.year !== state.year || res.state.phase !== 'phase2_negotiation') {
      return {
        ok: false,
        error: {
          code: 'INVALID_PHASE2_ACTION',
          message: `Action "${action.type}" unexpectedly exited phase2_negotiation for year ${state.year}`,
        },
        state,
      };
    }
    current = res.state;
    allEntries.push(...res.ledgerEntries);
  }

  const settleCommand: GameCommand =
    normalizedOptions.value !== undefined
      ? { type: 'settle_year', options: normalizedOptions.value }
      : { type: 'settle_year' };

  const settled = applyCommand(current, settleCommand);
  if (!settled.ok) {
    return { ok: false, error: settled.error, state };
  }
  allEntries.push(...settled.ledgerEntries);

  return {
    ok: true,
    state: settled.state,
    ledgerEntries: allEntries,
    marketReport: settled.state.lastMarketReport!,
    annualReport: settled.state.lastAnnualSettlement!,
    finalScoring: settled.state.finalScoring,
  };
}
