import {
  DEFAULT_CONFIG,
  WAVE07_CONFIG_SCHEMA_VERSION,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  computePlayerMaxDebt,
  createGame,
  createReplayBundle,
  createRngState,
  deserializeReplayBundle,
  getBankLiquidationLots,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getOwnValue,
  previewActions,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  usesWave07Year0Setup,
  validateConfig,
  type ActionPreviewResult,
  type CommandError,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
  type PlayerPrivateState,
  type PublicState,
  type ReplayBundle,
  type RngState,
} from '../engine/index.ts';
import {
  ALL_BOT_STRATEGIES,
  buildWave05BaselineConfig,
  cloneConfigWithPatch,
  getBotPolicy,
  type BotStrategyId,
} from '../sim/index.ts';

export class WebAccessError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 403) {
    super(message);
    this.name = 'WebAccessError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface WebSeatConfigInput {
  readonly id?: PlayerId;
  readonly name: string;
  readonly kind: 'human' | 'bot';
  readonly botStrategy?: BotStrategyId;
}

export interface WebSeatMeta {
  readonly id: PlayerId;
  readonly name: string;
  readonly kind: 'human' | 'bot';
  readonly botStrategy: BotStrategyId | null;
  readonly ready: boolean;
}

export interface CreateWebGameInput {
  readonly seed?: string;
  readonly seats: readonly WebSeatConfigInput[];
  readonly hotseatPrivacy?: boolean;
  readonly rules?: Partial<GameConfig['rules']>;
  readonly modules?: Partial<GameConfig['modules']>;
}

export interface WebChatMessage {
  readonly id: number;
  readonly year: number;
  readonly phase: GameState['phase'];
  readonly senderId: PlayerId;
  readonly recipientId: PlayerId | null;
  readonly text: string;
  readonly timestampMs: number;
}

export interface WebPhaseClock {
  readonly stage:
    | 'year0_draft'
    | 'year0_role_draft'
    | 'year0_objective_draft'
    | 'phase1_election'
    | 'phase1_decrees'
    | 'phase2_veto'
    | 'phase2_liquidation'
    | 'phase2_negotiation'
    | 'phase3_complete'
    | 'game_over';
  readonly totalDurationSeconds: number;
  readonly elapsedSeconds: number;
  readonly remainingSeconds: number;
  readonly vetoWindowSeconds: number;
  readonly liquidationWindowSeconds: number;
  readonly paused: boolean;
}

export interface WebViewerPayload {
  readonly gameId: string;
  readonly viewerId: PlayerId;
  readonly hotseatPrivacy: boolean;
  readonly replayAvailable: boolean;
  readonly seats: readonly WebSeatMeta[];
  readonly clock: WebPhaseClock;
  readonly viewerMaxDebt: number;
  readonly publicState: PublicState;
  readonly privateState: PlayerPrivateState;
  readonly chatMessages: readonly WebChatMessage[];
}

interface InternalWebSession {
  readonly gameId: string;
  readonly createdAtMs: number;
  readonly hotseatPrivacy: boolean;
  state: GameState;
  readonly seats: Map<PlayerId, WebSeatMeta>;
  readonly botRngs: Map<PlayerId, RngState>;
  readonly botActedKeys: Set<string>;
  // Public-only marker for the last year whose Phase 1 decree stage has closed (W6-R7).
  // Never mutated by private mayor actions (embezzlement, sealed bids, private offers).
  decreeStageClosedYear: number;
  stageStartedAtMs: number;
  paused: boolean;
  pausedAccumMs: number;
  pauseBeganAtMs: number | null;
  chatLog: WebChatMessage[];
  nextChatId: number;
}

const DRAFT_TURN_MS = 15_000;
const ROLE_DRAFT_TURN_MS = 15_000;
const OBJECTIVE_DRAFT_MS = 20_000;
const ELECTION_WINDOW_MS = 30_000;
const DECREE_WINDOW_MS = 30_000;
const PHASE2_VETO_MS = 30_000;
const PHASE2_LIQUIDATION_MS = 90_000;
const PHASE2_TOTAL_MS = 120_000;
const PHASE3_REVIEW_MS = 10_000;

function hasOpenPendingVeto(state: GameState): boolean {
  return (
    state.config.modules.politicsEnabled &&
    !state.vetoWindowClosed &&
    state.mayorDecrees.some(
      (d) => d.year === state.year && d.status === 'pending_veto',
    )
  );
}

function hasOpenLiquidationLots(state: GameState): boolean {
  if (state.liquidationAuctionsClosed) return false;
  return (
    getBankLiquidationLots(state).length > 0 ||
    state.antitrustForcedLots.some(
      (l) => l.auctionYear === state.year && l.status === 'pending_auction',
    )
  );
}

/**
 * Determines whether the public Phase 1 decree stage is currently open.
 * Strictly driven by public term state and `decreeStageClosedYear` (never private mayor flags).
 */
function isInPublicDecreeStage(session: InternalWebSession): boolean {
  const s = session.state;
  return (
    s.phase === 'phase2_negotiation' &&
    !(s.electionPending && !s.electionResolved) &&
    s.config.modules.politicsEnabled &&
    s.activeTerm !== null &&
    session.decreeStageClosedYear < s.year
  );
}

function getStageAndDuration(session: InternalWebSession): {
  readonly stage: WebPhaseClock['stage'];
  readonly durationSec: number;
} {
  const state = session.state;
  if (state.phase === 'game_over') {
    return { stage: 'game_over', durationSec: 0 };
  }
  if (state.phase === 'year0_land_draft') {
    return { stage: 'year0_draft', durationSec: DRAFT_TURN_MS / 1000 };
  }
  if (state.phase === 'year0_role_draft') {
    return { stage: 'year0_role_draft', durationSec: ROLE_DRAFT_TURN_MS / 1000 };
  }
  if (state.phase === 'year0_objective_draft') {
    return { stage: 'year0_objective_draft', durationSec: OBJECTIVE_DRAFT_MS / 1000 };
  }
  if (state.phase === 'phase3_year_complete') {
    return { stage: 'phase3_complete', durationSec: PHASE3_REVIEW_MS / 1000 };
  }
  if (state.electionPending && !state.electionResolved) {
    return { stage: 'phase1_election', durationSec: ELECTION_WINDOW_MS / 1000 };
  }
  if (isInPublicDecreeStage(session)) {
    return { stage: 'phase1_decrees', durationSec: DECREE_WINDOW_MS / 1000 };
  }
  // Single continuous 120-second Phase 2 clock covering veto (0-30s), liquidation (0-90s),
  // and general negotiation (0-120s) per GDD Section 1 (W6-R3f/g).
  if (hasOpenPendingVeto(state)) {
    return { stage: 'phase2_veto', durationSec: PHASE2_TOTAL_MS / 1000 };
  }
  if (hasOpenLiquidationLots(state)) {
    return { stage: 'phase2_liquidation', durationSec: PHASE2_TOTAL_MS / 1000 };
  }
  return { stage: 'phase2_negotiation', durationSec: PHASE2_TOTAL_MS / 1000 };
}

function getCommandActorId(command: GameCommand): PlayerId | null {
  switch (command.type) {
    case 'year0_draft_land':
    case 'year0_draft_land_timeout':
    case 'year0_select_role':
    case 'year0_select_role_timeout':
    case 'year0_select_objective':
    case 'year0_select_objective_timeout':
    case 'set_auto_fund_limit':
    case 'approve_co_investment':
    case 'submit_sealed_bid':
    case 'submit_liquidation_bid':
    case 'submit_construction':
    case 'vote_demolish':
    case 'bank_borrow':
    case 'bank_repay':
    case 'buy_insurance':
    case 'submit_election_bid':
    case 'issue_mayor_decree':
    case 'vote_veto':
    case 'submit_covert_action':
    case 'vote_no_confidence':
    case 'vote_antitrust':
    case 'inspect_embezzlement_log':
    case 'accept_direct_trade':
    case 'reject_direct_trade':
    case 'cancel_direct_trade':
    case 'accept_conditional_construction':
    case 'reject_conditional_construction':
    case 'cancel_conditional_construction':
    case 'accept_p2p_loan':
    case 'reject_p2p_loan':
    case 'cancel_p2p_loan':
    case 'repay_p2p_loan':
    case 'accept_ceo_delegation':
    case 'reject_ceo_delegation':
    case 'cancel_ceo_delegation':
    case 'terminate_ceo_delegation':
    case 'accept_revenue_sharing':
    case 'reject_revenue_sharing':
    case 'cancel_revenue_sharing':
    case 'accept_wager':
    case 'reject_wager':
    case 'cancel_wager':
    case 'accept_political_pledge':
    case 'reject_political_pledge':
    case 'cancel_political_pledge':
    case 'accept_supply_contract':
    case 'reject_supply_contract':
    case 'cancel_supply_contract':
      return command.playerId;
    case 'propose_direct_trade':
    case 'propose_conditional_construction':
    case 'propose_p2p_loan':
    case 'propose_ceo_delegation':
    case 'propose_revenue_sharing':
    case 'propose_wager':
    case 'propose_political_pledge':
    case 'propose_supply_contract':
      return command.proposerId;
    default:
      return null;
  }
}

export class WebSessionStore {
  private readonly sessions = new Map<string, InternalWebSession>();
  private nextGameSeq = 1;
  private readonly nowFn: () => number;

  constructor(options?: { readonly nowFn?: () => number }) {
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  listGames(): readonly {
    readonly gameId: string;
    readonly year: number;
    readonly phase: GameState['phase'];
    readonly playerCount: number;
    readonly hotseatPrivacy: boolean;
    readonly seats: readonly WebSeatMeta[];
  }[] {
    return [...this.sessions.values()].map((s) => {
      this.syncTimeline(s);
      return {
        gameId: s.gameId,
        year: s.state.year,
        phase: s.state.phase,
        playerCount: s.state.playerOrder.length,
        hotseatPrivacy: s.hotseatPrivacy,
        seats: s.state.playerOrder.map((pid) => s.seats.get(pid)!),
      };
    });
  }

  createSession(input: CreateWebGameInput): {
    readonly gameId: string;
    readonly seats: readonly WebSeatMeta[];
    readonly defaultViewerId: PlayerId;
  } {
    if (!Array.isArray(input.seats) || input.seats.length < 4 || input.seats.length > 6) {
      throw new RangeError('Web prototype requires between 4 and 6 seats');
    }

    const baseCfg = buildWave05BaselineConfig();
    const patchedRaw = JSON.parse(
      JSON.stringify(
        cloneConfigWithPatch(baseCfg, {
          ...(input.rules ? { rules: input.rules } : {}),
          ...(input.modules ? { modules: input.modules } : {}),
        }),
      ),
    ) as Record<string, unknown>;
    const enableWave07Schema =
      input.modules?.rolesEnabled === true ||
      input.modules?.objectivesEnabled === true ||
      input.modules?.eventsEnabled === true;
    if (enableWave07Schema) {
      patchedRaw.schemaVersion = WAVE07_CONFIG_SCHEMA_VERSION;
    }
    const config = validateConfig(patchedRaw);

    const gameId = `game-${String(this.nextGameSeq++).padStart(4, '0')}`;
    const seed =
      typeof input.seed === 'string' && input.seed.trim().length > 0
        ? input.seed.trim()
        : `metropolis-web-${gameId}`;

    const players: Array<{ readonly id: PlayerId; readonly name: string }> = [];
    const seatMetaMap = new Map<PlayerId, WebSeatMeta>();
    const botRngs = new Map<PlayerId, RngState>();

    for (let i = 0; i < input.seats.length; i++) {
      const raw = input.seats[i]!;
      const id =
        typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : `p${i + 1}`;
      const name =
        typeof raw.name === 'string' && raw.name.trim().length > 0
          ? raw.name.trim()
          : `Player ${i + 1}`;
      const kind = raw.kind === 'bot' ? 'bot' : 'human';
      const botStrategy: BotStrategyId | null =
        kind === 'bot'
          ? raw.botStrategy && ALL_BOT_STRATEGIES.includes(raw.botStrategy)
            ? raw.botStrategy
            : ALL_BOT_STRATEGIES[i % ALL_BOT_STRATEGIES.length]!
          : null;
      players.push({ id, name });
      seatMetaMap.set(id, { id, name, kind, botStrategy, ready: false });
      if (kind === 'bot') {
        botRngs.set(id, createRngState(`web-bot:${seed}:${id}`));
      }
    }

    const state = createGame({ seed, config, players });
    assertStateInvariants(state);
    const now = this.nowFn();
    const humanCount = [...seatMetaMap.values()].filter((s) => s.kind === 'human').length;

    const session: InternalWebSession = {
      gameId,
      createdAtMs: now,
      hotseatPrivacy: input.hotseatPrivacy ?? humanCount > 1,
      state,
      seats: seatMetaMap,
      botRngs,
      botActedKeys: new Set<string>(),
      decreeStageClosedYear: 0,
      stageStartedAtMs: now,
      paused: false,
      pausedAccumMs: 0,
      pauseBeganAtMs: null,
      chatLog: [],
      nextChatId: 1,
    };

    this.sessions.set(gameId, session);
    const firstHuman = players.find((p) => seatMetaMap.get(p.id)!.kind === 'human');
    return {
      gameId,
      seats: state.playerOrder.map((pid) => seatMetaMap.get(pid)!),
      defaultViewerId: firstHuman?.id ?? players[0]!.id,
    };
  }

  private requireSession(gameId: string): InternalWebSession {
    const session = this.sessions.get(gameId);
    if (!session) {
      throw new RangeError(`Game session "${gameId}" not found`);
    }
    return session;
  }

  /**
   * Public access guard so HTTP endpoints (such as /step-bots and /advance) can reject
   * restricted bot viewerIds or unknown viewers BEFORE mutating session state (W6-R8).
   */
  assertViewerAccess(gameId: string, viewerId: PlayerId): void {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);
  }

  private assertViewerAllowed(session: InternalWebSession, viewerId: PlayerId): void {
    const seat = session.seats.get(viewerId);
    if (!seat || !getOwnValue(session.state.players, viewerId)) {
      throw new RangeError(`Unknown viewer "${viewerId}" in game "${session.gameId}"`);
    }
    // W6-R1: Do not allow human players to inspect a bot's private desk during an active game.
    const hasHumans = [...session.seats.values()].some((s) => s.kind === 'human');
    if (hasHumans && session.state.phase !== 'game_over' && seat.kind === 'bot') {
      throw new WebAccessError(
        'BOT_VIEW_RESTRICTED',
        `Bot seat "${viewerId}" private desk is hidden while the game is in progress`,
        403,
      );
    }
  }

  private getEffectiveElapsedMs(session: InternalWebSession): number {
    const now = this.nowFn();
    const activePauseMs =
      session.paused && session.pauseBeganAtMs !== null ? now - session.pauseBeganAtMs : 0;
    return Math.max(
      0,
      now - session.stageStartedAtMs - session.pausedAccumMs - activePauseMs,
    );
  }

  private resetStageClock(session: InternalWebSession): void {
    const now = this.nowFn();
    session.stageStartedAtMs = now;
    session.pausedAccumMs = 0;
    session.pauseBeganAtMs = session.paused ? now : null;
  }

  private advanceStageAnchorByMs(session: InternalWebSession, consumedMs: number): void {
    session.stageStartedAtMs += consumedMs;
  }

  private clearReadyFlags(session: InternalWebSession): void {
    for (const [pid, meta] of session.seats.entries()) {
      if (meta.ready) {
        session.seats.set(pid, { ...meta, ready: false });
      }
    }
  }

  private dispatchBotCommand(session: InternalWebSession, cmd: GameCommand): boolean {
    const res = applyCommand(session.state, cmd);
    if (res.ok) {
      assertStateInvariants(res.state);
      session.state = res.state;
      return true;
    }
    return false;
  }

  /**
   * Resolves the active bot strategy for a seat:
   * - Permanent bot seats run their configured botStrategy.
   * - Human seats under Wave 07F Adaptive takeover (`connectionStatus === 'adaptive_takeover'`)
   *   run `'adaptive'` strictly via viewer-isolated PublicState + PlayerPrivateState.
   * - Connected or disconnected human seats return null (never bot-driven).
   */
  private getEffectiveBotStrategy(session: InternalWebSession, pid: PlayerId): BotStrategyId | null {
    const meta = session.seats.get(pid);
    const p = getOwnValue(session.state.players, pid);
    if (!meta || !p) return null;
    if (p.connectionStatus === 'disconnected') return null;
    if (p.connectionStatus === 'adaptive_takeover') return 'adaptive';
    if (meta.kind === 'bot') return meta.botStrategy;
    return null;
  }

  private getOrInitBotRng(session: InternalWebSession, pid: PlayerId): RngState {
    let rng = session.botRngs.get(pid);
    if (!rng) {
      rng = createRngState(`web-bot:${session.state.seed}:${pid}`);
      session.botRngs.set(pid, rng);
    }
    return rng;
  }

  private getConnectedHumanSeats(session: InternalWebSession): readonly WebSeatMeta[] {
    return [...session.seats.values()].filter((s) => {
      if (s.kind !== 'human') return false;
      const p = getOwnValue(session.state.players, s.id);
      return p !== undefined && p.connectionStatus === 'connected';
    });
  }

  private stepBotRoleDraft(session: InternalWebSession): number {
    let executed = 0;
    while (session.state.phase === 'year0_role_draft') {
      const activePid = getCurrentRoleDraftPlayer(session.state);
      if (activePid === null) break;
      const strategy = this.getEffectiveBotStrategy(session, activePid);
      if (strategy === null) break;
      const out = getBotPolicy(strategy).chooseYear0Role({
        strategy,
        publicState: buildPublicState(session.state),
        privateState: buildPlayerPrivateState(session.state, activePid),
        rng: this.getOrInitBotRng(session, activePid),
      });
      session.botRngs.set(activePid, out.rng);
      let picked = false;
      for (const cmd of out.commands) {
        if (this.dispatchBotCommand(session, cmd)) {
          executed++;
          picked = true;
          break;
        }
      }
      if (!picked && session.state.phase === 'year0_role_draft') {
        if (
          this.dispatchBotCommand(session, {
            type: 'year0_select_role_timeout',
            playerId: activePid,
          })
        ) {
          executed++;
        }
      }
      this.clearReadyFlags(session);
      this.resetStageClock(session);
    }
    return executed;
  }

  private stepBotObjectiveDraft(session: InternalWebSession): number {
    let executed = 0;
    if (session.state.phase !== 'year0_objective_draft') return 0;
    const pub = buildPublicState(session.state);
    for (const pid of session.state.playerOrder) {
      if (session.state.phase !== 'year0_objective_draft') break;
      const p = getOwnValue(session.state.players, pid);
      if (!p || p.secretObjective !== null) continue;
      const strategy = this.getEffectiveBotStrategy(session, pid);
      const key = `y0:objective:${pid}`;
      if (strategy === null || session.botActedKeys.has(key)) continue;
      const out = getBotPolicy(strategy).chooseYear0Objective({
        strategy,
        publicState: pub,
        privateState: buildPlayerPrivateState(session.state, pid),
        rng: this.getOrInitBotRng(session, pid),
      });
      session.botRngs.set(pid, out.rng);
      for (const cmd of out.commands) {
        if (this.dispatchBotCommand(session, cmd)) executed++;
      }
      session.botActedKeys.add(key);
    }
    if (session.state.phase !== 'year0_objective_draft') {
      this.clearReadyFlags(session);
      this.resetStageClock(session);
    }
    return executed;
  }

  private stepBotElectionBallots(session: InternalWebSession): number {
    let executed = 0;
    const y = session.state.year;
    if (!session.state.electionPending || session.state.electionResolved) return 0;
    const pub = buildPublicState(session.state);
    for (const pid of session.state.playerOrder) {
      const strategy = this.getEffectiveBotStrategy(session, pid);
      const key = `y${y}:election:${pid}`;
      if (strategy === null || session.botActedKeys.has(key)) {
        continue;
      }
      const out = getBotPolicy(strategy).chooseElectionBallot({
        strategy,
        publicState: pub,
        privateState: buildPlayerPrivateState(session.state, pid),
        rng: this.getOrInitBotRng(session, pid),
      });
      session.botRngs.set(pid, out.rng);
      for (const cmd of out.commands) {
        if (this.dispatchBotCommand(session, cmd)) executed++;
      }
      session.botActedKeys.add(key);
    }
    return executed;
  }

  private stepBotMayorDecrees(session: InternalWebSession): number {
    let executed = 0;
    const y = session.state.year;
    if (
      !session.state.config.modules.politicsEnabled ||
      session.state.activeTerm === null ||
      session.state.publicDecreeWindowClosed ||
      session.state.vetoWindowClosed ||
      session.state.mayorNegotiationStarted
    ) {
      return 0;
    }
    const mayorId = session.state.activeTerm.mayorId;
    const strategy = this.getEffectiveBotStrategy(session, mayorId);
    const key = `y${y}:decrees:${mayorId}`;
    if (strategy === null || session.botActedKeys.has(key)) {
      return 0;
    }
    const out = getBotPolicy(strategy).chooseMayorDecrees({
      strategy,
      publicState: buildPublicState(session.state),
      privateState: buildPlayerPrivateState(session.state, mayorId),
      rng: this.getOrInitBotRng(session, mayorId),
    });
    session.botRngs.set(mayorId, out.rng);
    for (const cmd of out.commands) {
      if (this.dispatchBotCommand(session, cmd)) executed++;
    }
    session.botActedKeys.add(key);
    return executed;
  }

  private stepBotVetoVotes(session: InternalWebSession): number {
    let executed = 0;
    const y = session.state.year;
    if (!hasOpenPendingVeto(session.state)) return 0;
    const pub = buildPublicState(session.state);
    for (const pid of session.state.playerOrder) {
      if (pid === session.state.activeTerm?.mayorId) continue;
      const strategy = this.getEffectiveBotStrategy(session, pid);
      const key = `y${y}:veto:${pid}`;
      if (strategy === null || session.botActedKeys.has(key)) {
        continue;
      }
      const out = getBotPolicy(strategy).chooseVetoVotes({
        strategy,
        publicState: pub,
        privateState: buildPlayerPrivateState(session.state, pid),
        rng: this.getOrInitBotRng(session, pid),
      });
      session.botRngs.set(pid, out.rng);
      for (const cmd of out.commands) {
        if (this.dispatchBotCommand(session, cmd)) executed++;
      }
      session.botActedKeys.add(key);
    }
    return executed;
  }

  private stepBotLiquidationBids(session: InternalWebSession): number {
    let executed = 0;
    const y = session.state.year;
    if (!hasOpenLiquidationLots(session.state)) return 0;
    const pub = buildPublicState(session.state);
    for (const pid of session.state.tieOrder) {
      const strategy = this.getEffectiveBotStrategy(session, pid);
      const key = `y${y}:liq:${pid}`;
      if (strategy === null || session.botActedKeys.has(key)) {
        continue;
      }
      const out = getBotPolicy(strategy).chooseLiquidationBids({
        strategy,
        publicState: pub,
        privateState: buildPlayerPrivateState(session.state, pid),
        rng: this.getOrInitBotRng(session, pid),
      });
      session.botRngs.set(pid, out.rng);
      for (const cmd of out.commands) {
        if (this.dispatchBotCommand(session, cmd)) executed++;
      }
      session.botActedKeys.add(key);
    }
    return executed;
  }

  private stepBotNegotiationAndMotions(session: InternalWebSession): number {
    let executed = 0;
    const y = session.state.year;
    if (session.state.phase !== 'phase2_negotiation') return 0;
    if (session.state.electionPending && !session.state.electionResolved) return 0;
    if (isInPublicDecreeStage(session)) return 0;

    let negPub = buildPublicState(session.state);
    for (const pid of session.state.tieOrder) {
      const strategy = this.getEffectiveBotStrategy(session, pid);
      const key = `y${y}:neg:${pid}`;
      if (strategy === null || session.botActedKeys.has(key)) {
        continue;
      }
      const out = getBotPolicy(strategy).chooseNegotiationActions({
        strategy,
        publicState: negPub,
        privateState: buildPlayerPrivateState(session.state, pid),
        rng: this.getOrInitBotRng(session, pid),
      });
      session.botRngs.set(pid, out.rng);
      let pubChanged = false;
      for (const cmd of out.commands) {
        if (
          this.dispatchBotCommand(session, cmd) &&
          cmd.type === 'submit_covert_action' &&
          (cmd.action.kind === 'antitrust' || cmd.action.kind === 'no_confidence')
        ) {
          pubChanged = true;
        }
        executed++;
      }
      if (pubChanged) negPub = buildPublicState(session.state);
      session.botActedKeys.add(key);
    }

    // Wave 07 bilateral P2P / Priority Supply bot pass when Wave 07 setup is active.
    if (usesWave07Year0Setup(session.state.config)) {
      for (let pass = 0; pass < 2; pass++) {
        const w7Pub = buildPublicState(session.state);
        for (const pid of session.state.tieOrder) {
          const strategy = this.getEffectiveBotStrategy(session, pid);
          const key = `y${y}:w7bi:${pass}:${pid}`;
          if (strategy === null || session.botActedKeys.has(key)) continue;
          const out = getBotPolicy(strategy).chooseWave07BilateralActions({
            strategy,
            publicState: w7Pub,
            privateState: buildPlayerPrivateState(session.state, pid),
            rng: this.getOrInitBotRng(session, pid),
          });
          session.botRngs.set(pid, out.rng);
          for (const cmd of out.commands) {
            if (this.dispatchBotCommand(session, cmd)) executed++;
          }
          session.botActedKeys.add(key);
        }
      }
    }

    const openMotionCount = session.state.covertOrders.filter(
      (o) =>
        o.year === y &&
        o.status === 'pending' &&
        (o.action.kind === 'no_confidence' || o.action.kind === 'antitrust'),
    ).length;
    if (session.state.config.modules.politicsEnabled && openMotionCount > 0) {
      const motionPub = buildPublicState(session.state);
      for (const pid of session.state.playerOrder) {
        const strategy = this.getEffectiveBotStrategy(session, pid);
        const key = `y${y}:motion:${openMotionCount}:${pid}`;
        if (strategy === null || session.botActedKeys.has(key)) {
          continue;
        }
        const out = getBotPolicy(strategy).chooseMotionVotes({
          strategy,
          publicState: motionPub,
          privateState: buildPlayerPrivateState(session.state, pid),
          rng: this.getOrInitBotRng(session, pid),
        });
        session.botRngs.set(pid, out.rng);
        for (const cmd of out.commands) {
          if (this.dispatchBotCommand(session, cmd)) executed++;
        }
        session.botActedKeys.add(key);
      }
    }
    return executed;
  }

  /**
   * Authoritative shared deadline synchronization (W6-R3, W6-R7):
   * Advances expired draft turns (15s), election ballots (30s), Phase 1 decrees (30s),
   * and Phase 2 sub-windows (30s veto, 90s public liquidation) on the exact same continuous
   * 120s Phase 2 timeline, while respecting pause accounting and locking Phase 2 at 120s.
   */
  private syncTimeline(session: InternalWebSession): void {
    if (session.paused || session.state.phase === 'game_over') {
      return;
    }

    for (let guard = 0; guard < 16; guard++) {
      const elapsedMs = this.getEffectiveElapsedMs(session);
      const { stage } = getStageAndDuration(session);

      if (stage === 'year0_draft') {
        if (elapsedMs < DRAFT_TURN_MS) break;
        const activePid = getCurrentDraftPlayer(session.state);
        if (activePid === null) break;
        const res = applyCommand(session.state, {
          type: 'year0_draft_land_timeout',
          playerId: activePid,
        });
        if (!res.ok) break;
        assertStateInvariants(res.state);
        session.state = res.state;
        this.clearReadyFlags(session);
        this.advanceStageAnchorByMs(session, DRAFT_TURN_MS);
        continue;
      }

      if (stage === 'year0_role_draft') {
        if (elapsedMs < ROLE_DRAFT_TURN_MS) break;
        const activePid = getCurrentRoleDraftPlayer(session.state);
        if (activePid === null) break;
        const res = applyCommand(session.state, {
          type: 'year0_select_role_timeout',
          playerId: activePid,
        });
        if (!res.ok) break;
        assertStateInvariants(res.state);
        session.state = res.state;
        this.clearReadyFlags(session);
        this.advanceStageAnchorByMs(session, ROLE_DRAFT_TURN_MS);
        continue;
      }

      if (stage === 'year0_objective_draft') {
        if (elapsedMs < OBJECTIVE_DRAFT_MS) break;
        this.stepBotObjectiveDraft(session);
        for (const pid of session.state.playerOrder) {
          if (session.state.phase !== 'year0_objective_draft') break;
          const p = getOwnValue(session.state.players, pid);
          if (p && p.secretObjective === null) {
            const res = applyCommand(session.state, {
              type: 'year0_select_objective_timeout',
              playerId: pid,
            });
            if (res.ok) {
              assertStateInvariants(res.state);
              session.state = res.state;
            }
          }
        }
        this.clearReadyFlags(session);
        this.advanceStageAnchorByMs(session, OBJECTIVE_DRAFT_MS);
        continue;
      }

      if (stage === 'phase1_election') {
        if (elapsedMs < ELECTION_WINDOW_MS) break;
        this.stepBotElectionBallots(session);
        const res = applyCommand(session.state, { type: 'resolve_election' });
        if (!res.ok) break;
        assertStateInvariants(res.state);
        session.state = res.state;
        this.clearReadyFlags(session);
        this.advanceStageAnchorByMs(session, ELECTION_WINDOW_MS);
        continue;
      }

      if (stage === 'phase1_decrees') {
        if (elapsedMs < DECREE_WINDOW_MS) break;
        this.stepBotMayorDecrees(session);
        session.decreeStageClosedYear = session.state.year;
        this.clearReadyFlags(session);
        // Enter Phase 2 at the exact end of the 30s decree stage without skipping negotiation.
        this.advanceStageAnchorByMs(session, DECREE_WINDOW_MS);
        continue;
      }

      if (stage === 'phase2_veto') {
        if (elapsedMs < PHASE2_VETO_MS) break;
        this.stepBotVetoVotes(session);
        const res = applyCommand(session.state, { type: 'close_veto_window' });
        if (!res.ok) break;
        assertStateInvariants(res.state);
        session.state = res.state;
        this.clearReadyFlags(session);
        // Do NOT reset stageStartedAtMs: veto closes inside the single 120s Phase 2 clock (W6-R3g).
        continue;
      }

      if (stage === 'phase2_liquidation') {
        if (elapsedMs < PHASE2_LIQUIDATION_MS) break;
        this.stepBotLiquidationBids(session);
        const res = applyCommand(session.state, { type: 'close_liquidation_auctions' });
        if (!res.ok) break;
        assertStateInvariants(res.state);
        session.state = res.state;
        this.clearReadyFlags(session);
        // Do NOT reset stageStartedAtMs: liquidation closes at 90s inside the 120s Phase 2 clock,
        // releasing losing holds for the remaining 30 seconds of negotiation.
        continue;
      }

      // phase2_negotiation (locks commands at >= 120s for settlement), phase3_complete, game_over
      break;
    }
  }

  private computeClock(session: InternalWebSession): WebPhaseClock {
    const { stage, durationSec } = getStageAndDuration(session);
    const elapsedMs = this.getEffectiveElapsedMs(session);
    const elapsedSeconds = Math.floor(elapsedMs / 1000);
    const remainingSeconds = durationSec > 0 ? Math.max(0, durationSec - elapsedSeconds) : 0;
    return {
      stage,
      totalDurationSeconds: durationSec,
      elapsedSeconds,
      remainingSeconds,
      vetoWindowSeconds: PHASE2_VETO_MS / 1000,
      liquidationWindowSeconds: PHASE2_LIQUIDATION_MS / 1000,
      paused: session.paused,
    };
  }

  /**
   * Returns strictly sanitized PublicState + viewer's PlayerPrivateState + visible chat only.
   * Never exposes ServerState, unrevealed seed, rngState, rival cash, or third-party private offers.
   */
  getViewerPayload(gameId: string, viewerId: PlayerId): WebViewerPayload {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);

    const publicState = buildPublicState(session.state);
    const privateState = buildPlayerPrivateState(session.state, viewerId);
    const viewerMaxDebt = computePlayerMaxDebt(session.state, viewerId, session.state.config);
    const chatMessages = session.chatLog.filter(
      (m) => m.recipientId === null || m.senderId === viewerId || m.recipientId === viewerId,
    );

    return {
      gameId: session.gameId,
      viewerId,
      hotseatPrivacy: session.hotseatPrivacy,
      replayAvailable: session.state.phase === 'game_over',
      seats: session.state.playerOrder.map((pid) => session.seats.get(pid)!),
      clock: this.computeClock(session),
      viewerMaxDebt,
      publicState,
      privateState,
      chatMessages,
    };
  }

  /**
   * Runs an AC16 information-isolated preview using ONLY the viewer's sanitized PublicState
   * and PlayerPrivateState (never reading ServerState directly).
   */
  previewForViewer(
    gameId: string,
    viewerId: PlayerId,
    candidateCommand: GameCommand | readonly GameCommand[],
  ): ActionPreviewResult {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);
    const pub = buildPublicState(session.state);
    const priv = buildPlayerPrivateState(session.state, viewerId);
    return previewActions(pub, priv, candidateCommand);
  }

  private getOpenPublicMotionSnapshot(state: GameState): {
    readonly hasNoConfidence: boolean;
    readonly antitrustDefendants: readonly PlayerId[];
  } {
    let hasNoConfidence = false;
    const defendants = new Set<PlayerId>();
    for (const o of state.covertOrders) {
      if (o.year !== state.year || o.status !== 'pending') continue;
      if (o.action.kind === 'no_confidence') hasNoConfidence = true;
      if (o.action.kind === 'antitrust') defendants.add(o.action.defendantId);
    }
    return { hasNoConfidence, antitrustDefendants: [...defendants] };
  }

  private hasNewPublicMotionForHumans(
    session: InternalWebSession,
    before: { readonly hasNoConfidence: boolean; readonly antitrustDefendants: readonly PlayerId[] },
  ): boolean {
    const humans = [...session.seats.values()].filter((s) => s.kind === 'human');
    if (humans.length === 0) return false;
    const after = this.getOpenPublicMotionSnapshot(session.state);
    if (
      !before.hasNoConfidence &&
      after.hasNoConfidence &&
      humans.some((h) => h.id !== session.state.activeTerm?.mayorId)
    ) {
      return true;
    }
    const priorSet = new Set(before.antitrustDefendants);
    for (const defId of after.antitrustDefendants) {
      if (!priorSet.has(defId) && humans.some((h) => h.id !== defId)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Submits a player-originated command on behalf of `viewerId`, enforcing viewer access,
   * actor authorization, authoritative stage/deadline gates, and public-only clock transitions
   * BEFORE mutating state (W6-R3i, W6-R7, W6-R8).
   */
  submitPlayerCommand(
    gameId: string,
    viewerId: PlayerId,
    command: GameCommand,
  ):
    | { readonly ok: true; readonly payload: WebViewerPayload }
    | { readonly ok: false; readonly error: CommandError } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);

    if (!getOwnValue(session.state.players, viewerId)) {
      return {
        ok: false,
        error: { code: 'UNKNOWN_PLAYER', message: `Unknown viewer "${viewerId}"` },
      };
    }
    // W6-R8: Reject restricted bot seat actions BEFORE applying any command to session state!
    this.assertViewerAllowed(session, viewerId);

    const actor = getCommandActorId(command);
    if (actor === null) {
      return {
        ok: false,
        error: {
          code: 'USE_PHASE_ADVANCE_ENDPOINT',
          message: `Phase-level command "${command.type}" must use the phase advance controller`,
        },
      };
    }
    if (actor !== viewerId) {
      return {
        ok: false,
        error: {
          code: 'ACTOR_MISMATCH',
          message: `Viewer "${viewerId}" is not authorized to submit commands for "${actor}"`,
        },
      };
    }

    const viewerPlayer = getOwnValue(session.state.players, viewerId)!;
    if (viewerPlayer.connectionStatus === 'disconnected') {
      return {
        ok: false,
        error: {
          code: 'PLAYER_DISCONNECTED',
          message: `Player "${viewerId}" is disconnected; reconnect before submitting manual commands`,
        },
      };
    }
    if (viewerPlayer.connectionStatus === 'adaptive_takeover') {
      return {
        ok: false,
        error: {
          code: 'ADAPTIVE_TAKEOVER_ACTIVE',
          message: `Player "${viewerId}" is currently controlled by Adaptive takeover; reconnect to resume manual control`,
        },
      };
    }

    const { stage } = getStageAndDuration(session);
    const elapsedMs = this.getEffectiveElapsedMs(session);

    // Enforce strict stage boundaries and deadlines (W6-R3d, W6-R3i, W6-R7).
    if (
      stage === 'phase1_decrees' &&
      command.type !== 'issue_mayor_decree' &&
      command.type !== 'inspect_embezzlement_log'
    ) {
      return {
        ok: false,
        error: {
          code: 'PHASE1_DECREES_IN_PROGRESS',
          message: 'Phase 2 commands open after the Phase 1 decree period finishes',
        },
      };
    }

    // W6-R3i: Both major and minor mayor decrees (including embezzlement) are only permitted
    // during the public Phase 1 decree stage; unused slots expire once Phase 2 opens.
    if (command.type === 'issue_mayor_decree' && stage !== 'phase1_decrees') {
      return {
        ok: false,
        error: {
          code: 'DECREE_WINDOW_CLOSED',
          message: 'Mayor decrees may only be submitted during the Phase 1 decree stage',
        },
      };
    }

    if (
      (stage === 'phase2_veto' ||
        stage === 'phase2_liquidation' ||
        stage === 'phase2_negotiation') &&
      elapsedMs >= PHASE2_TOTAL_MS
    ) {
      return {
        ok: false,
        error: {
          code: 'PHASE_CLOCK_EXPIRED',
          message: 'Phase 2 negotiation clock has expired; orders are locked for settlement',
        },
      };
    }

    const prevPhase = session.state.phase;
    const prevDraftCursor = session.state.draftCursor;
    const prevRoleDraftCursor = session.state.roleDraftCursor;
    const motionsBefore = this.getOpenPublicMotionSnapshot(session.state);
    const res = applyCommand(session.state, command);
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    assertStateInvariants(res.state);
    session.state = res.state;

    // Reset stage clock ONLY on public turn/phase transitions (Year 0 land/role draft turn advance or
    // phase transitions). Private mayor actions or Phase 2 actions NEVER reset public clocks (W6-R3a, W6-R7).
    // W6-R3k: If a human opens a brand new public motion (antitrust or no-confidence), clear
    // prior Ready flags without resetting the 120s Phase 2 clock so eligible voters confirm again.
    if (
      session.state.phase !== prevPhase ||
      (prevPhase === 'year0_land_draft' && session.state.draftCursor !== prevDraftCursor) ||
      (prevPhase === 'year0_role_draft' && session.state.roleDraftCursor !== prevRoleDraftCursor)
    ) {
      this.clearReadyFlags(session);
      this.resetStageClock(session);
    } else if (this.hasNewPublicMotionForHumans(session, motionsBefore)) {
      this.clearReadyFlags(session);
    }
    return { ok: true, payload: this.getViewerPayload(gameId, viewerId) };
  }

  /**
   * Wave 07F reproducible local disconnect/reconnect controller: dispatches authoritative
   * disconnect_player / reconnect_player into the engine commandLog for deterministic replay.
   */
  setPlayerConnection(
    gameId: string,
    viewerId: PlayerId,
    targetPlayerId: PlayerId,
    action: 'disconnect' | 'reconnect',
  ):
    | { readonly ok: true; readonly payload: WebViewerPayload }
    | { readonly ok: false; readonly error: CommandError } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);
    const targetSeat = session.seats.get(targetPlayerId);
    if (!targetSeat || !getOwnValue(session.state.players, targetPlayerId)) {
      return {
        ok: false,
        error: { code: 'UNKNOWN_PLAYER', message: `Unknown player "${targetPlayerId}"` },
      };
    }
    if (targetSeat.kind !== 'human') {
      return {
        ok: false,
        error: {
          code: 'BOT_SEAT_CONNECTION_FIXED',
          message: `Bot seat "${targetPlayerId}" cannot toggle human connection status`,
        },
      };
    }
    const cmd: GameCommand =
      action === 'disconnect'
        ? { type: 'disconnect_player', playerId: targetPlayerId }
        : { type: 'reconnect_player', playerId: targetPlayerId };
    const res = applyCommand(session.state, cmd);
    if (!res.ok) return { ok: false, error: res.error };
    assertStateInvariants(res.state);
    session.state = res.state;
    session.seats.set(targetPlayerId, { ...targetSeat, ready: false });
    return { ok: true, payload: this.getViewerPayload(gameId, viewerId) };
  }

  setReady(
    gameId: string,
    viewerId: PlayerId,
    ready: boolean,
  ): { readonly ok: true; readonly allHumansReady: boolean; readonly payload: WebViewerPayload } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);
    const meta = session.seats.get(viewerId)!;
    const p = getOwnValue(session.state.players, viewerId)!;
    if (p.connectionStatus !== 'connected') {
      throw new WebAccessError(
        'PLAYER_DISCONNECTED',
        `Player "${viewerId}" must reconnect before changing readiness`,
        400,
      );
    }
    session.seats.set(viewerId, { ...meta, ready: Boolean(ready) });
    const humans = this.getConnectedHumanSeats(session);
    const allHumansReady = humans.length > 0 && humans.every((s) => s.ready);
    return {
      ok: true,
      allHumansReady,
      payload: this.getViewerPayload(gameId, viewerId),
    };
  }

  togglePause(gameId: string, viewerId: PlayerId): WebViewerPayload {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, viewerId);
    const now = this.nowFn();
    if (!session.paused) {
      session.paused = true;
      session.pauseBeganAtMs = now;
    } else {
      if (session.pauseBeganAtMs !== null) {
        session.pausedAccumMs += Math.max(0, now - session.pauseBeganAtMs);
      }
      session.paused = false;
      session.pauseBeganAtMs = null;
    }
    return this.getViewerPayload(gameId, viewerId);
  }

  postChat(
    gameId: string,
    senderId: PlayerId,
    text: string,
    recipientId?: PlayerId | null,
  ): WebViewerPayload {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    this.assertViewerAllowed(session, senderId);
    const cleanText = text.trim().slice(0, 400);
    if (cleanText.length === 0) {
      throw new RangeError('Chat message cannot be empty');
    }
    const target =
      recipientId !== undefined && recipientId !== null && recipientId !== ''
        ? recipientId
        : null;
    if (target !== null && !getOwnValue(session.state.players, target)) {
      throw new RangeError(`Unknown recipient "${target}"`);
    }
    session.chatLog.push({
      id: session.nextChatId++,
      year: session.state.year,
      phase: session.state.phase,
      senderId,
      recipientId: target,
      text: cleanText,
      timestampMs: this.nowFn(),
    });
    return this.getViewerPayload(gameId, senderId);
  }

  /**
   * Executes strictly information-isolated bot decisions for the current stage only.
   * Respects Phase 1 decree / veto / liquidation / 120s Phase 2 stage boundaries.
   */
  stepBots(gameId: string): {
    readonly actionsExecuted: number;
    readonly stage: WebPhaseClock['stage'];
  } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    let executed = 0;

    const { stage } = getStageAndDuration(session);
    const elapsedMs = this.getEffectiveElapsedMs(session);

    if (stage === 'year0_draft') {
      while (session.state.phase === 'year0_land_draft') {
        const activePid = getCurrentDraftPlayer(session.state);
        if (activePid === null) break;
        const strategy = this.getEffectiveBotStrategy(session, activePid);
        if (strategy === null) break;
        const policy = getBotPolicy(strategy);
        const out = policy.chooseYear0Draft({
          strategy,
          publicState: buildPublicState(session.state),
          privateState: buildPlayerPrivateState(session.state, activePid),
          rng: this.getOrInitBotRng(session, activePid),
        });
        session.botRngs.set(activePid, out.rng);
        let drafted = false;
        for (const cmd of out.commands) {
          if (this.dispatchBotCommand(session, cmd)) {
            executed++;
            drafted = true;
            break;
          }
        }
        if (!drafted && session.state.phase === 'year0_land_draft') {
          if (
            this.dispatchBotCommand(session, {
              type: 'year0_draft_land_timeout',
              playerId: activePid,
            })
          ) {
            executed++;
          }
        }
        this.clearReadyFlags(session);
        this.resetStageClock(session);
      }
      // Continue automatically into Year 0 role/objective drafts if bots are next.
      if (session.state.phase === 'year0_role_draft') {
        executed += this.stepBotRoleDraft(session);
      }
      if (session.state.phase === 'year0_objective_draft') {
        executed += this.stepBotObjectiveDraft(session);
      }
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'year0_role_draft') {
      executed += this.stepBotRoleDraft(session);
      if (session.state.phase === 'year0_objective_draft') {
        executed += this.stepBotObjectiveDraft(session);
      }
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'year0_objective_draft') {
      executed += this.stepBotObjectiveDraft(session);
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'phase1_election') {
      executed += this.stepBotElectionBallots(session);
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'phase1_decrees') {
      executed += this.stepBotMayorDecrees(session);
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'phase2_veto') {
      executed += this.stepBotVetoVotes(session);
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'phase2_liquidation') {
      executed += this.stepBotLiquidationBids(session);
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    if (stage === 'phase2_negotiation' && elapsedMs < PHASE2_TOTAL_MS) {
      const motionsBefore = this.getOpenPublicMotionSnapshot(session.state);
      executed += this.stepBotNegotiationAndMotions(session);
      if (this.hasNewPublicMotionForHumans(session, motionsBefore)) {
        this.clearReadyFlags(session);
      }
      return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
    }

    return { actionsExecuted: executed, stage: getStageAndDuration(session).stage };
  }

  /**
   * Advances ONE authoritative stage at a time, enforcing server readiness and deadlines
   * unless an explicit in-process `{ force: true }` override is supplied for testing (W6-R3).
   */
  advanceStage(
    gameId: string,
    options?: { readonly force?: boolean },
  ):
    | {
        readonly ok: true;
        readonly executedCommand: string;
        readonly stage: WebPhaseClock['stage'];
      }
    | { readonly ok: false; readonly error: CommandError } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);

    const force = options?.force === true;
    const { stage } = getStageAndDuration(session);
    const elapsedMs = this.getEffectiveElapsedMs(session);
    const humans = this.getConnectedHumanSeats(session);
    const allHumansReady = humans.length === 0 || humans.every((s) => s.ready);

    if (stage === 'game_over') {
      return {
        ok: false,
        error: { code: 'FINAL_YEAR_REACHED', message: 'Game is already over' },
      };
    }

    if (stage === 'year0_draft') {
      const activePid = getCurrentDraftPlayer(session.state)!;
      const activeSeat = session.seats.get(activePid)!;
      const activePlayer = getOwnValue(session.state.players, activePid)!;
      if (this.getEffectiveBotStrategy(session, activePid) !== null) {
        this.stepBots(gameId);
        return {
          ok: true,
          executedCommand: 'year0_draft_land',
          stage: getStageAndDuration(session).stage,
        };
      }
      if (
        !force &&
        activePlayer.connectionStatus === 'connected' &&
        elapsedMs < DRAFT_TURN_MS &&
        !activeSeat.ready
      ) {
        return {
          ok: false,
          error: {
            code: 'DRAFT_TURN_ACTIVE',
            message: `Waiting for ${activeSeat.name} to draft or for the 15s turn clock to expire`,
          },
        };
      }
      const res = applyCommand(session.state, {
        type: 'year0_draft_land_timeout',
        playerId: activePid,
      });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'year0_draft_land_timeout',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'year0_role_draft') {
      const activePid = getCurrentRoleDraftPlayer(session.state)!;
      const activeSeat = session.seats.get(activePid)!;
      const activePlayer = getOwnValue(session.state.players, activePid)!;
      if (this.getEffectiveBotStrategy(session, activePid) !== null) {
        this.stepBots(gameId);
        return {
          ok: true,
          executedCommand: 'year0_select_role',
          stage: getStageAndDuration(session).stage,
        };
      }
      if (
        !force &&
        activePlayer.connectionStatus === 'connected' &&
        elapsedMs < ROLE_DRAFT_TURN_MS &&
        !activeSeat.ready
      ) {
        return {
          ok: false,
          error: {
            code: 'ROLE_DRAFT_TURN_ACTIVE',
            message: `Waiting for ${activeSeat.name} to pick a role or for the 15s clock to expire`,
          },
        };
      }
      const res = applyCommand(session.state, {
        type: 'year0_select_role_timeout',
        playerId: activePid,
      });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'year0_select_role_timeout',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'year0_objective_draft') {
      this.stepBotObjectiveDraft(session);
      if (session.state.phase !== 'year0_objective_draft') {
        return {
          ok: true,
          executedCommand: 'year0_select_objective',
          stage: getStageAndDuration(session).stage,
        };
      }
      const unpickedConnectedHumans = humans.filter(
        (s) => getOwnValue(session.state.players, s.id)?.secretObjective === null,
      );
      if (
        !force &&
        elapsedMs < OBJECTIVE_DRAFT_MS &&
        unpickedConnectedHumans.length > 0 &&
        !unpickedConnectedHumans.every((s) => s.ready)
      ) {
        return {
          ok: false,
          error: {
            code: 'OBJECTIVE_DRAFT_ACTIVE',
            message: 'Waiting for connected human players to pick a secret objective or for the 20s clock to expire',
          },
        };
      }
      for (const pid of session.state.playerOrder) {
        if (session.state.phase !== 'year0_objective_draft') break;
        const p = getOwnValue(session.state.players, pid)!;
        if (p.secretObjective === null) {
          const res = applyCommand(session.state, {
            type: 'year0_select_objective_timeout',
            playerId: pid,
          });
          if (!res.ok) return { ok: false, error: res.error };
          assertStateInvariants(res.state);
          session.state = res.state;
        }
      }
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'year0_select_objective_timeout',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'phase1_election') {
      if (!force && elapsedMs < ELECTION_WINDOW_MS && !allHumansReady) {
        return {
          ok: false,
          error: {
            code: 'PLAYERS_NOT_READY',
            message: 'All human players must be ready or the 30s election clock must expire before resolving the election',
          },
        };
      }
      this.stepBotElectionBallots(session);
      const res = applyCommand(session.state, { type: 'resolve_election' });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'resolve_election',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'phase1_decrees') {
      const mayorId = session.state.activeTerm!.mayorId;
      const mayorSeat = session.seats.get(mayorId)!;
      const mayorPlayer = getOwnValue(session.state.players, mayorId)!;
      const mayorBotDriven = this.getEffectiveBotStrategy(session, mayorId) !== null;
      if (
        !force &&
        elapsedMs < DECREE_WINDOW_MS &&
        !mayorBotDriven &&
        mayorPlayer.connectionStatus === 'connected' &&
        !mayorSeat.ready &&
        !allHumansReady
      ) {
        return {
          ok: false,
          error: {
            code: 'DECREE_STAGE_ACTIVE',
            message: 'Waiting for the sitting Mayor to finish decrees or for the 30s decree clock to expire',
          },
        };
      }
      // Step bot / Adaptive-takeover Mayor decrees, close Phase 1 decrees, and open Phase 2
      // WITHOUT jumping to settlement so humans always receive their veto & negotiation windows (W6-R3e/h).
      if (mayorBotDriven) {
        this.stepBotMayorDecrees(session);
      }
      session.decreeStageClosedYear = session.state.year;
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'open_phase2_negotiation',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'phase2_veto') {
      const eligibleHumanVoters = humans.filter((s) => s.id !== session.state.activeTerm?.mayorId);
      const allVotersReady =
        eligibleHumanVoters.length === 0 || eligibleHumanVoters.every((s) => s.ready);
      if (!force && elapsedMs < PHASE2_VETO_MS && !allVotersReady) {
        return {
          ok: false,
          error: {
            code: 'PLAYERS_NOT_READY',
            message: 'Eligible human voters must be ready or the 30s veto window must expire before closing vetoes',
          },
        };
      }
      this.stepBotVetoVotes(session);
      const res = applyCommand(session.state, { type: 'close_veto_window' });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      // Preserve the continuous 120s Phase 2 clock without restarting it (W6-R3g).
      return {
        ok: true,
        executedCommand: 'close_veto_window',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'phase2_liquidation') {
      if (!force && elapsedMs < PHASE2_LIQUIDATION_MS && !allHumansReady) {
        return {
          ok: false,
          error: {
            code: 'PLAYERS_NOT_READY',
            message: 'All human players must be ready or the 90s liquidation window must expire before closing liquidation auctions',
          },
        };
      }
      this.stepBotLiquidationBids(session);
      const res = applyCommand(session.state, { type: 'close_liquidation_auctions' });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      // Preserve the continuous 120s Phase 2 clock so released holds remain usable in negotiation.
      return {
        ok: true,
        executedCommand: 'close_liquidation_auctions',
        stage: getStageAndDuration(session).stage,
      };
    }

    if (stage === 'phase2_negotiation') {
      if (!force && elapsedMs < PHASE2_TOTAL_MS && !allHumansReady) {
        return {
          ok: false,
          error: {
            code: 'PLAYERS_NOT_READY',
            message: 'All human players must be ready or the 120s Phase 2 clock must expire before settling the year',
          },
        };
      }
      // W6-R3j: Lock BOTH humans and bots once the 120s Phase 2 clock expires.
      // During early readiness advance (elapsedMs < 120s), if bots open any new public
      // antitrust or no-confidence motion for eligible humans, pause settlement so humans
      // can review and vote within the same 120-second Phase 2 clock.
      if (elapsedMs < PHASE2_TOTAL_MS) {
        const motionsBefore = this.getOpenPublicMotionSnapshot(session.state);
        this.stepBotNegotiationAndMotions(session);
        if (this.hasNewPublicMotionForHumans(session, motionsBefore)) {
          this.clearReadyFlags(session);
          return {
            ok: true,
            executedCommand: 'bot_public_motion_opened',
            stage: getStageAndDuration(session).stage,
          };
        }
      }
      const res = applyCommand(session.state, { type: 'settle_year' });
      if (!res.ok) return { ok: false, error: res.error };
      assertStateInvariants(res.state);
      session.state = res.state;
      this.clearReadyFlags(session);
      this.resetStageClock(session);
      return {
        ok: true,
        executedCommand: 'settle_year',
        stage: getStageAndDuration(session).stage,
      };
    }

    // phase3_complete
    if (!force && elapsedMs < PHASE3_REVIEW_MS && !allHumansReady) {
      return {
        ok: false,
        error: {
          code: 'PLAYERS_NOT_READY',
          message: 'All human players must be ready or the 10s settlement review clock must expire before advancing',
        },
      };
    }
    const res = applyCommand(session.state, { type: 'advance_next_year' });
    if (!res.ok) return { ok: false, error: res.error };
    assertStateInvariants(res.state);
    session.state = res.state;
    this.clearReadyFlags(session);
    this.resetStageClock(session);
    return {
      ok: true,
      executedCommand: 'advance_next_year',
      stage: getStageAndDuration(session).stage,
    };
  }

  /**
   * Exports a verified ReplayBundle after Year 12 `game_over` (W6-R1).
   * Withholds the full bundle during active games unless an explicit in-process dev/test
   * caller passes `{ allowInProgress: true }` (never exposed on ordinary HTTP play endpoints).
   */
  exportAndVerifyReplay(
    gameId: string,
    options?: { readonly allowInProgress?: boolean },
  ): {
    readonly bundle: ReplayBundle;
    readonly bundleJson: string;
    readonly verified: boolean;
    readonly commandCount: number;
    readonly ledgerCount: number;
  } {
    const session = this.requireSession(gameId);
    this.syncTimeline(session);
    if (session.state.phase !== 'game_over' && options?.allowInProgress !== true) {
      throw new WebAccessError(
        'REPLAY_UNAVAILABLE_IN_PROGRESS',
        'Full replay export is withheld while the game is in progress and unlocks at Year 12 game_over',
        403,
      );
    }
    const bundle = createReplayBundle(session.state);
    const bundleJson = serializeReplayBundle(bundle, 2);
    const replayed = replayFromBundle(deserializeReplayBundle(bundleJson), undefined, true);
    const verified = serializeGameState(replayed.finalState) === serializeGameState(session.state);
    return {
      bundle,
      bundleJson,
      verified,
      commandCount: bundle.commands.length,
      ledgerCount: session.state.ledger.length,
    };
  }

  /**
   * Loads a serialized ReplayBundle JSON into a live inspectable/resumable session.
   */
  importReplay(bundleJson: string): {
    readonly gameId: string;
    readonly seats: readonly WebSeatMeta[];
    readonly defaultViewerId: PlayerId;
    readonly verified: boolean;
  } {
    const bundle = deserializeReplayBundle(bundleJson);
    const replayed = replayFromBundle(bundle, undefined, true);
    const state = replayed.finalState;
    assertStateInvariants(state);
    const gameId = `game-${String(this.nextGameSeq++).padStart(4, '0')}`;
    const seatMetaMap = new Map<PlayerId, WebSeatMeta>();
    for (const pid of state.playerOrder) {
      const p = getOwnValue(state.players, pid)!;
      seatMetaMap.set(pid, {
        id: pid,
        name: p.name,
        kind: 'human',
        botStrategy: null,
        ready: false,
      });
    }
    const now = this.nowFn();
    const shouldOpenDecreeStage =
      state.phase === 'phase2_negotiation' &&
      !(state.electionPending && !state.electionResolved) &&
      state.config.modules.politicsEnabled &&
      state.activeTerm !== null &&
      !state.publicDecreeWindowClosed &&
      !state.vetoWindowClosed &&
      !state.liquidationAuctionsClosed &&
      state.mayorDecrees.filter(
        (d) => d.year === state.year && d.decree.kind !== 'embezzlement',
      ).length === 0;

    this.sessions.set(gameId, {
      gameId,
      createdAtMs: now,
      hotseatPrivacy: true,
      state,
      seats: seatMetaMap,
      botRngs: new Map(),
      botActedKeys: new Set(),
      decreeStageClosedYear: shouldOpenDecreeStage ? state.year - 1 : state.year,
      stageStartedAtMs: now,
      paused: true,
      pausedAccumMs: 0,
      pauseBeganAtMs: now,
      chatLog: [],
      nextChatId: 1,
    });
    return {
      gameId,
      seats: state.playerOrder.map((pid) => seatMetaMap.get(pid)!),
      defaultViewerId: state.playerOrder[0]!,
      verified: true,
    };
  }
}

export { DEFAULT_CONFIG };
