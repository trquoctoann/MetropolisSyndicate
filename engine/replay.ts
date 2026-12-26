import { applyCommand } from './commands.ts';
import { DEFAULT_CONFIG, validateConfig } from './config.ts';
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

export function createReplayBundle(
  state: GameState,
  players?: readonly PlayerInput[],
): ReplayBundle {
  const resolvedPlayers: PlayerInput[] = players
    ? [...players]
    : state.playerOrder.map((id) => ({
        id,
        name: state.players[id]!.name,
      }));

  return {
    formatVersion: REPLAY_FORMAT_VERSION,
    seed: state.seed,
    configVersion: state.configVersion,
    gddVersion: state.gddVersion,
    players: resolvedPlayers,
    commands: state.commandLog.map((rec) => rec.command),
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
  let state = createGame({
    seed: params.seed,
    players: params.players,
    config,
  });

  if (params.verifyInvariantsAtEachStep) {
    assertStateInvariants(state, config);
  }

  const snapshots: GameState[] = [state];

  for (let i = 0; i < params.commands.length; i++) {
    const command = params.commands[i]!;
    const res = applyCommand(state, command, config);
    if (!res.ok) {
      throw new Error(
        `Replay failed at command #${i + 1} (${command.type}): [${res.error.code}] ${res.error.message}`,
      );
    }
    state = res.state;
    if (params.verifyInvariantsAtEachStep) {
      assertStateInvariants(state, config);
    }
    snapshots.push(state);
  }

  return { finalState: state, snapshots };
}

export function replayFromBundle(
  bundle: ReplayBundle,
  config: GameConfig = DEFAULT_CONFIG,
  verifyInvariantsAtEachStep = true,
): ReplayExecutionResult {
  if (bundle.formatVersion !== REPLAY_FORMAT_VERSION) {
    throw new Error(
      `Unsupported replay formatVersion "${bundle.formatVersion}", expected "${REPLAY_FORMAT_VERSION}"`,
    );
  }
  if (bundle.configVersion !== config.configVersion) {
    throw new Error(
      `Config version mismatch: bundle has "${bundle.configVersion}", engine config has "${config.configVersion}"`,
    );
  }
  return replayCommands({
    seed: bundle.seed,
    players: bundle.players,
    commands: bundle.commands,
    config,
    verifyInvariantsAtEachStep,
  });
}

export function serializeGameState(state: GameState, space?: number): string {
  return serializeExactJson(state, space);
}

export function deserializeGameState(json: string): GameState {
  return deserializeExactJson<GameState>(json);
}

export function serializeReplayBundle(bundle: ReplayBundle, space?: number): string {
  return serializeExactJson(bundle, space);
}

export function deserializeReplayBundle(json: string): ReplayBundle {
  return deserializeExactJson<ReplayBundle>(json);
}
