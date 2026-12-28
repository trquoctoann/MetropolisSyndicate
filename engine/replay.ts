import { applyCommand, cloneCommand } from './commands.ts';
import {
  ConfigValidationError,
  DEFAULT_CONFIG,
  WAVE01_CONFIG_SCHEMA_VERSION,
  isHistoricalWave01Config,
  validateConfig,
  validateHistoricalWave01Config,
} from './config.ts';
import { deserializeExactJson, serializeExactJson } from './math.ts';
import { assertStateInvariants, createGame } from './state.ts';
import type {
  GameCommand,
  GameConfig,
  GameState,
  PlayerInput,
  ReplayBundle,
} from './types.ts';

export const REPLAY_FORMAT_VERSION = '1.0.0';

const WAVE02_PLUS_COMMAND_TYPES = new Set<string>([
  'resolve_market',
  'resolve_year_through_market',
  'bank_borrow',
  'bank_repay',
  'buy_insurance',
  'submit_liquidation_bid',
  'close_liquidation_auctions',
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
  'resolve_covert',
  'resolve_year_end',
  'settle_year',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Exports a completely detached replay bundle including a detached copy of the bound
 * GameConfig so playback either reproduces the exact original rules or rejects any
 * conflicting configuration before running commands.
 */
export function createReplayBundle(
  state: GameState,
  players?: readonly PlayerInput[],
): ReplayBundle {
  const resolvedPlayers: PlayerInput[] = players
    ? players.map((p) => ({ id: p.id, name: p.name }))
    : state.playerOrder.map((id) => ({
        id,
        name: state.players[id]!.name,
      }));

  return {
    formatVersion: REPLAY_FORMAT_VERSION,
    seed: state.seed,
    configVersion: state.configVersion,
    gddVersion: state.gddVersion,
    config: validateConfig(state.config),
    players: resolvedPlayers,
    commands: state.commandLog.map((rec) => cloneCommand(rec.command)),
  };
}

export interface ReplayExecutionResult {
  readonly finalState: GameState;
  readonly snapshots: readonly GameState[];
}

export function replayCommands(params: {
  readonly seed: string;
  readonly players: readonly PlayerInput[];
  readonly commands: readonly GameCommand[];
  readonly config?: GameConfig;
  readonly verifyInvariantsAtEachStep?: boolean;
}): ReplayExecutionResult {
  const config = params.config ? validateConfig(params.config) : DEFAULT_CONFIG;
  if (!Array.isArray(params.players)) {
    throw new Error('Invalid replay players list: expected an array');
  }
  if (!Array.isArray(params.commands)) {
    throw new Error('Invalid replay commands list: expected an array');
  }

  const detachedPlayers: PlayerInput[] = params.players.map((p, idx) => {
    if (!isPlainRecord(p) || typeof p.id !== 'string' || typeof p.name !== 'string') {
      throw new Error(`Invalid replay player at index ${idx}: expected { id, name } strings`);
    }
    return {
      id: p.id,
      name: p.name,
    };
  });

  // Bind the validated config once at game creation, then replay commands against state.config
  // directly to avoid redundant per-command config validation and serialization.
  let state = createGame({
    seed: params.seed,
    players: detachedPlayers,
    config,
  });

  if (params.verifyInvariantsAtEachStep) {
    assertStateInvariants(state);
  }

  const snapshots: GameState[] = [state];

  for (let i = 0; i < params.commands.length; i++) {
    const command = params.commands[i] as GameCommand;
    const res = applyCommand(state, command);
    if (!res.ok) {
      const cmdLabel =
        isPlainRecord(command) && typeof command.type === 'string'
          ? command.type
          : typeof command;
      throw new Error(
        `Replay failed at command #${i + 1} (${cmdLabel}): [${res.error.code}] ${res.error.message}`,
      );
    }
    state = res.state;
    if (params.verifyInvariantsAtEachStep) {
      assertStateInvariants(state);
    }
    snapshots.push(state);
  }

  return { finalState: state, snapshots };
}

export function replayFromBundle(
  bundle: ReplayBundle,
  providedConfig?: GameConfig,
  verifyInvariantsAtEachStep = true,
): ReplayExecutionResult {
  if (!isPlainRecord(bundle)) {
    throw new Error('Invalid replay bundle: expected an object');
  }

  if (bundle.formatVersion !== REPLAY_FORMAT_VERSION) {
    throw new Error(
      `Unsupported replay formatVersion "${String(bundle.formatVersion)}", expected "${REPLAY_FORMAT_VERSION}"`,
    );
  }
  if (typeof bundle.seed !== 'string' || bundle.seed.trim().length === 0) {
    throw new Error('Invalid replay bundle: seed must be a non-empty string');
  }
  if (!Array.isArray(bundle.players)) {
    throw new Error('Invalid replay bundle: players must be an array');
  }
  if (!Array.isArray(bundle.commands)) {
    throw new Error('Invalid replay bundle: commands must be an array');
  }

  const hasWave02PlusCommand = bundle.commands.some(
    (cmd) =>
      isPlainRecord(cmd) &&
      typeof cmd.type === 'string' &&
      WAVE02_PLUS_COMMAND_TYPES.has(cmd.type),
  );

  const explicitConfig =
    providedConfig !== undefined ? validateConfig(providedConfig) : undefined;

  let bundleConfig: GameConfig | undefined;
  if (bundle.config !== undefined) {
    if (isHistoricalWave01Config(bundle.config)) {
      if (hasWave02PlusCommand) {
        throw new ConfigValidationError(
          `Historical Wave 01 config schema "${WAVE01_CONFIG_SCHEMA_VERSION}" cannot replay market or banking commands without macro and market sections`,
        );
      }
      bundleConfig = validateHistoricalWave01Config(
        bundle.config,
        explicitConfig ?? DEFAULT_CONFIG,
      );
    } else {
      bundleConfig = validateConfig(bundle.config);
    }
  }

  const effectiveConfig = explicitConfig ?? bundleConfig ?? DEFAULT_CONFIG;

  if (bundle.configVersion !== effectiveConfig.configVersion) {
    throw new Error(
      `Config version mismatch: bundle has "${String(bundle.configVersion)}", engine config has "${effectiveConfig.configVersion}"`,
    );
  }
  if (bundle.gddVersion !== effectiveConfig.gddVersion) {
    throw new Error(
      `GDD version mismatch: bundle has "${String(bundle.gddVersion)}", engine config has "${effectiveConfig.gddVersion}"`,
    );
  }

  if (bundleConfig !== undefined) {
    if (bundleConfig.configVersion !== bundle.configVersion) {
      throw new Error(
        `Config version mismatch: bundle metadata "${String(bundle.configVersion)}" disagrees with embedded config "${bundleConfig.configVersion}"`,
      );
    }
    if (bundleConfig.gddVersion !== bundle.gddVersion) {
      throw new Error(
        `GDD version mismatch: bundle metadata "${String(bundle.gddVersion)}" disagrees with embedded config "${bundleConfig.gddVersion}"`,
      );
    }
    if (
      explicitConfig !== undefined &&
      serializeExactJson(bundleConfig) !== serializeExactJson(explicitConfig)
    ) {
      throw new Error(
        'Config mismatch: provided configuration differs from the rules embedded in the replay bundle',
      );
    }
  }

  return replayCommands({
    seed: bundle.seed,
    players: bundle.players,
    commands: bundle.commands,
    config: effectiveConfig,
    verifyInvariantsAtEachStep,
  });
}

export function serializeGameState(state: GameState, space?: number): string {
  return serializeExactJson(state, space);
}

export function deserializeGameState(json: string): GameState {
  const parsed = deserializeExactJson<GameState>(json);
  // Default new Wave 06 bilateral offer collections if loading an older serialized GameState snapshot.
  if (
    parsed &&
    typeof parsed === 'object' &&
    (!Array.isArray(parsed.directTradeOffers) || !Array.isArray(parsed.conditionalConstructionOffers))
  ) {
    return {
      ...parsed,
      directTradeOffers: Array.isArray(parsed.directTradeOffers) ? parsed.directTradeOffers : [],
      conditionalConstructionOffers: Array.isArray(parsed.conditionalConstructionOffers)
        ? parsed.conditionalConstructionOffers
        : [],
    };
  }
  return parsed;
}

export function serializeReplayBundle(bundle: ReplayBundle, space?: number): string {
  return serializeExactJson(bundle, space);
}

export function deserializeReplayBundle(json: string): ReplayBundle {
  const parsed: unknown = deserializeExactJson<unknown>(json);
  if (!isPlainRecord(parsed)) {
    throw new Error('Invalid replay bundle JSON: expected a top-level object');
  }
  return parsed as unknown as ReplayBundle;
}
