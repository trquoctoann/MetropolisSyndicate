import type {
  GameCommand,
  GameConfig,
  GameState,
  PlayerId,
  PlayerPrivateState,
  PublicState,
  RngState,
} from '../engine/index.ts';

export type BotStrategyId =
  | 'adaptive'
  | 'industrialist'
  | 'merchant'
  | 'credit_financier'
  | 'civic_politician'
  | 'conservative';

export const ALL_BOT_STRATEGIES: readonly BotStrategyId[] = Object.freeze([
  'adaptive',
  'industrialist',
  'merchant',
  'credit_financier',
  'civic_politician',
  'conservative',
]);

export interface BotBehaviorFlags {
  /**
   * Study 1 sensitivity flag: removes bot-only late-game heuristics (Year 10 sealed-bid
   * cutoff, Year 12 build-type restriction, Year 12 security cutoff) while preserving all
   * game rules and AC16 information isolation. Defaults to false.
   */
  readonly disableLateActionCutoffs?: boolean;
}

/**
 * Strict information-isolated input passed to every bot decision hook.
 * Bots receive ONLY sanitized PublicState, their own PlayerPrivateState, and
 * their own seat-local deterministic RngState — never ServerState or game seed.
 */
export interface BotDecisionContext {
  readonly strategy: BotStrategyId;
  readonly publicState: PublicState;
  readonly privateState: PlayerPrivateState;
  readonly rng: RngState;
  readonly botBehaviorFlags?: BotBehaviorFlags;
}

export type TenderDecisionReason =
  | 'submitted_bid'
  | 'blocked_no_ap_spent_elsewhere'
  | 'blocked_insufficient_cash'
  | 'blocked_already_submitted'
  | 'voluntary_pass_cash_reserve'
  | 'voluntary_pass_low_ev'
  | 'voluntary_pass_abstention_roll';

export interface BotTenderDecisionRecord {
  readonly year: number;
  readonly playerId: PlayerId;
  readonly strategy: BotStrategyId;
  readonly eligiblePackageCount: number;
  readonly apRemainingAtDecision: number;
  readonly freeCashAtDecision: number;
  readonly priorApActionsThisTurn: readonly string[];
  /** Actions already planned/spent earlier in this turn before evaluating tenders (separated from remaining options — W10-R2d). */
  readonly hadPriorBuildOrUpgradeThisTurn: boolean;
  readonly hadPriorLandBidThisTurn: boolean;
  readonly hadPriorOffensiveCovertThisTurn: boolean;
  readonly hadPriorNonDefensiveApThisTurn: boolean;
  /** Strictly remaining legal non-defensive 1-AP alternatives still executable immediately before the tender decision (W10-R2d). */
  readonly hasLegalBuildOrUpgradeAlt: boolean;
  readonly hasLegalLandBidAlt: boolean;
  readonly hasLegalOffensiveCovertAlt: boolean;
  readonly hasAnyLegalNonDefensiveAlt: boolean;
  readonly reason: TenderDecisionReason;
  readonly submittedPackageKey: string | null;
  readonly submittedQuote: number | null;
  readonly bestCandidateExpectedNet: number | null;
}

export interface BotStepOutput {
  readonly commands: readonly GameCommand[];
  readonly rng: RngState;
  readonly tenderDecision?: BotTenderDecisionRecord;
}

export interface BotPolicy {
  readonly id: BotStrategyId;
  readonly label: string;
  chooseYear0Draft(ctx: BotDecisionContext): BotStepOutput;
  chooseYear0Role(ctx: BotDecisionContext): BotStepOutput;
  chooseYear0Objective(ctx: BotDecisionContext): BotStepOutput;
  chooseElectionBallot(ctx: BotDecisionContext): BotStepOutput;
  chooseMayorDecrees(ctx: BotDecisionContext): BotStepOutput;
  chooseVetoVotes(ctx: BotDecisionContext): BotStepOutput;
  chooseLiquidationBids(ctx: BotDecisionContext): BotStepOutput;
  chooseNegotiationActions(ctx: BotDecisionContext): BotStepOutput;
  chooseWave07BilateralActions(ctx: BotDecisionContext): BotStepOutput;
  chooseMotionVotes(ctx: BotDecisionContext): BotStepOutput;
}

export interface SimulatedDisconnectEvent {
  readonly year: number;
  readonly playerId: PlayerId;
  readonly action: 'disconnect' | 'reconnect';
}

export interface SimulatedSeatSpec {
  readonly playerId: PlayerId;
  readonly name: string;
  readonly strategy: BotStrategyId;
}

export interface RunSimulatedGameOptions {
  readonly seed: string;
  readonly config?: GameConfig;
  readonly seats: readonly SimulatedSeatSpec[];
  /**
   * Verify assertStateInvariants after every annual settlement (and Year 0 completion).
   * Defaults to true.
   */
  readonly verifyInvariants?: boolean;
  /**
   * Verify exact JSON ReplayBundle round-trip playback matches final state and full ledger.
   * Defaults to false for high-volume batch runs (enable for spot-checks and tests).
   */
  readonly verifyReplay?: boolean;
  /**
   * Optional deterministic disconnect / reconnect schedule for Wave 07F lifecycle testing.
   */
  readonly disconnectSchedule?: readonly SimulatedDisconnectEvent[];
  /**
   * Optional Wave 10 simulation sensitivity flags (disabled by default).
   */
  readonly botBehaviorFlags?: BotBehaviorFlags;
}

export interface Debt400PlayerYearSample {
  readonly year: number;
  readonly playerId: PlayerId;
  readonly strategy: BotStrategyId;
  readonly openingBankDebt: number;
  readonly lockedBankDebt: number;
  readonly interestDue: number;
  readonly cashAfterInterest: number;
  readonly creditAwarded: number;
}

export interface SimulatedGameTelemetry {
  readonly seed: string;
  readonly playerCount: number;
  readonly seatStrategies: Readonly<Record<PlayerId, BotStrategyId>>;
  readonly draftOrder: readonly PlayerId[];
  readonly winnerIds: readonly PlayerId[];
  readonly finalRankings: readonly {
    readonly rank: number;
    readonly playerId: PlayerId;
    readonly strategy: BotStrategyId;
    readonly draftPosition: number;
    readonly legacyScore: number;
    readonly cash: number;
    readonly bankDebt: number;
    readonly creditScore: number;
    readonly prestige: number;
    readonly bankruptcyCount: number;
    readonly totalBankInterestPaid: number;
    readonly successfulAudits: number;
    readonly supremeLeaderQualified: boolean;
    readonly guardianCreditQualified: boolean;
    readonly insurancePayoutsReceived: number;
    readonly liquidationLotsBought: number;
  }[];
  readonly year4NetWorthRanks: Readonly<Record<PlayerId, number>>;
  readonly year6NetWorthRanks: Readonly<Record<PlayerId, number>>;
  /** Maximum pre-reset Heat observed across initial opening Heat and all 12 annual Step 10a rawNextHeat values. */
  readonly peakHeat: number;
  /** Maximum post-reset closing Heat observed across initial opening Heat and all 12 annual settlements. */
  readonly peakClosingHeat: number;
  readonly endingHeat: number;
  readonly recessionsTriggered: number;
  readonly recessionYears: number;
  readonly year12CityEconomicRevenue: number;
  readonly endingActualCityBudget: number;
  readonly totalCommandsAccepted: number;
  readonly totalCommandsRejected: number;
  readonly totalRescueLoans: number;
  readonly totalRescueAmount: number;
  readonly totalForcedLiquidationEvents: number;
  readonly totalForcedLiquidatedTiles: number;
  readonly totalChapter11Entries: number;
  readonly year12InsolventPlayers: number;
  readonly totalInsurancePoliciesBought: number;
  readonly totalInsurancePayouts: number;
  readonly totalInsuranceCancelledAtLock: number;
  readonly totalBankLotsAuctioned: number;
  readonly totalBankLotsSoldToPlayers: number;
  readonly totalElections: number;
  readonly specialElections: number;
  readonly totalCampaignSpend: number;
  readonly decreesEnactedByKind: Readonly<Record<string, number>>;
  readonly totalDecreesVetoed: number;
  readonly totalAuditsFiled: number;
  /** Individual successful audit filings (reconciled to audit_reward_paid and sum of player successfulAudits). */
  readonly successfulAudits: number;
  /** Distinct mayor removals caused by successful audits (audit_mayor_removed events). */
  readonly auditMayorRemovals: number;
  readonly cleanAudits: number;
  readonly totalStrikesExecuted: number;
  readonly totalStrikesBlocked: number;
  readonly totalNoConfidencePassed: number;
  readonly antitrustQualifyingPlayerYears: number;
  /** Qualifying player-years in Years 1..10 (those with a legal next-year Phase 2 filing window in Years 2..11). */
  readonly antitrustFileableWindowPlayerYears: number;
  /** Fileable-window qualifying player-years (Years 1..10) that had no antitrust filing against that player in the following year. */
  readonly antitrustFileableUnchallengedPlayerYears: number;
  readonly antitrustQualifyingByRevenuePlayerYears: number;
  readonly antitrustQualifyingByDistrictPlayerYears: number;
  readonly antitrustFilings: number;
  readonly antitrustForcedSalesOrdered: number;
  readonly antitrustLotsSoldToPlayers: number;
  readonly antitrustLotsBoughtByBank: number;
  readonly debtSamples: readonly Debt400PlayerYearSample[];
  readonly tenderDecisions: readonly BotTenderDecisionRecord[];
  readonly replayVerified: boolean;
}

export interface SimulatedGameResult {
  readonly finalState: GameState;
  readonly telemetry: SimulatedGameTelemetry;
}

export interface BatchSimulationOptions {
  readonly label: string;
  readonly seedPrefix: string;
  readonly gameCount: number;
  readonly playerCount: 4 | 5 | 6;
  readonly config?: GameConfig;
  /**
   * Strategy roster rotated deterministically across seats each game so every strategy
   * plays every draft seat equally. Defaults to the first `playerCount` strategies or full roster.
   */
  readonly strategyPool?: readonly BotStrategyId[];
  readonly verifyInvariants?: boolean;
  /**
   * Number of games in the batch to verify full ReplayBundle determinism (from index 0).
   */
  readonly replaySpotCheckCount?: number;
}

export interface StrategyAggregateStats {
  readonly strategy: BotStrategyId;
  readonly gamesPlayed: number;
  readonly weightedWins: number;
  readonly outrightWins: number;
  readonly winRate: number;
  readonly top2Rate: number;
  readonly avgLegacyScore: number;
  readonly medianLegacyScore: number;
  readonly minLegacyScore: number;
  readonly maxLegacyScore: number;
  readonly avgEndingCash: number;
  readonly avgEndingDebt: number;
  readonly avgEndingCredit: number;
  readonly avgPrestige: number;
  readonly avgBankruptcies: number;
  readonly guardianCreditRate: number;
  readonly guardianAuditRate: number;
  readonly supremeLeaderRate: number;
}

export interface SeatPositionStats {
  readonly draftPosition: number;
  readonly gamesPlayed: number;
  readonly weightedWins: number;
  readonly winRate: number;
  readonly avgLegacyScore: number;
}

export interface ComebackStats {
  readonly gamesEvaluated: number;
  readonly bottomHalfRanksLabel: string;
  readonly strictBottomHalfRanksLabel: string;
  readonly year4LeaderWinRate: number;
  readonly year4MiddleRankWinRate: number;
  /** Win rate for players with Year 4 rank > floor(N/2) (4P: 3-4, 5P: 3-5 incl. middle rank 3, 6P: 4-6). */
  readonly year4BottomHalfWinRate: number;
  /** Win rate for players with Year 4 rank > ceil(N/2) (4P: 3-4, 5P: 4-5 excl. middle rank 3, 6P: 4-6). */
  readonly year4StrictBottomHalfWinRate: number;
  readonly year4LastPlaceWinRate: number;
  readonly year4BottomHalfTop2Rate: number;
  readonly year4StrictBottomHalfTop2Rate: number;
  readonly year6BottomHalfWinRate: number;
  readonly year6StrictBottomHalfWinRate: number;
  /** Weighted winner counts indexed by 0-based Year 4 rank (index 0 = rank 1, ..., index N-1 = rank N). */
  readonly year4WinnerRankCounts: readonly number[];
  /** Weighted winner counts indexed by 0-based Year 6 rank (index 0 = rank 1, ..., index N-1 = rank N). */
  readonly year6WinnerRankCounts: readonly number[];
  readonly avgAbsRankShiftYear4ToEnd: number;
}

export interface LiquidationStats {
  readonly gamesWithForcedLiquidation: number;
  readonly forcedLiquidationGameRate: number;
  readonly totalForcedLiquidationEvents: number;
  readonly totalForcedLiquidatedTiles: number;
  readonly totalRescueLoans: number;
  readonly totalRescueAmount: number;
  readonly gamesWithChapter11: number;
  readonly chapter11GameRate: number;
  readonly totalChapter11Entries: number;
  readonly chapter11Top2Finishes: number;
  readonly year12InsolventPlayers: number;
  readonly totalBankLotsAuctioned: number;
  readonly totalBankLotsSoldToPlayers: number;
  readonly totalInsurancePoliciesBought: number;
  readonly totalInsurancePayouts: number;
  readonly totalInsuranceCancelledAtLock: number;
}

export interface Debt400Stats {
  readonly totalPlayerYears: number;
  readonly playerYearsWithAnyDebt: number;
  readonly openingGe400AndLockedGe400: number;
  readonly openingGe400AndLockedGe400Awarded: number;
  readonly openingGe400AndLocked1To399: number;
  readonly openingGe400AndLocked1To399Awarded: number;
  readonly openingGe400AndLocked1To50: number;
  readonly openingGe400AndLocked1To50Awarded: number;
  readonly openingGe400AndLockedZero: number;
  readonly openingZeroAndLockedGe400: number;
  readonly lockedBand350To399: number;
  readonly lockedBand350To399Awarded: number;
  readonly lockedBand400To450: number;
  readonly lockedBand400To450Awarded: number;
  readonly year12Retained1To399From400: number;
  readonly year12Retained1To399Awarded: number;
  readonly totalCreditAwardsGranted: number;
  readonly playersReachingCredit850: number;
  readonly guardianCreditQualifiedPlayers: number;
}

export interface PoliticsAntitrustStats {
  readonly totalElections: number;
  readonly specialElections: number;
  readonly totalCampaignSpend: number;
  readonly decreesEnactedByKind: Readonly<Record<string, number>>;
  readonly totalDecreesVetoed: number;
  readonly totalAuditsFiled: number;
  /** Individual successful audit filings (reconciled to audit_reward_paid and sum of player successfulAudits). */
  readonly successfulAudits: number;
  /** Distinct mayor removals caused by successful audits (audit_mayor_removed events). */
  readonly auditMayorRemovals: number;
  readonly cleanAudits: number;
  readonly totalStrikesExecuted: number;
  readonly totalStrikesBlocked: number;
  readonly totalNoConfidencePassed: number;
  readonly antitrustQualifyingPlayerYears: number;
  /** Qualifying player-years in Years 1..10 (those with a legal next-year Phase 2 filing window in Years 2..11). */
  readonly antitrustFileableWindowPlayerYears: number;
  /** Fileable-window qualifying player-years (Years 1..10) that had no antitrust filing against that player in the following year. */
  readonly antitrustFileableUnchallengedPlayerYears: number;
  readonly antitrustQualifyingByRevenuePlayerYears: number;
  readonly antitrustQualifyingByDistrictPlayerYears: number;
  readonly antitrustFilings: number;
  readonly antitrustForcedSalesOrdered: number;
  readonly antitrustLotsSoldToPlayers: number;
  readonly antitrustLotsBoughtByBank: number;
  readonly supremeLeaderAwards: number;
}

export interface BatchSimulationReport {
  readonly label: string;
  readonly seedPrefix: string;
  readonly firstSeed: string;
  readonly lastSeed: string;
  readonly gameCount: number;
  readonly playerCount: 4 | 5 | 6;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly rules: GameConfig['rules'];
  readonly modules: GameConfig['modules'];
  readonly strategyPool: readonly BotStrategyId[];
  readonly avgWinningScore: number;
  readonly avgScoreSpread: number;
  /** Cohort mean of each game's pre-reset peak Heat (opening Heat and 12 Step 10a rawNextHeat values). */
  readonly avgPeakHeat: number;
  /** Cohort mean of each game's post-reset maximum closing Heat. */
  readonly avgPeakClosingHeat: number;
  readonly avgEndingHeat: number;
  readonly recessionGameRate: number;
  readonly totalRecessionsTriggered: number;
  readonly minRecessionsPerGame: number;
  readonly maxRecessionsPerGame: number;
  readonly recessionTriggerDistribution: Readonly<Record<string, number>>;
  readonly avgRecessionYearsPerGame: number;
  readonly avgYear12CityRevenue: number;
  readonly avgEndingCityBudget: number;
  readonly totalCommandsAccepted: number;
  readonly totalCommandsRejected: number;
  readonly replaySpotChecksPassed: number;
  readonly replaySpotChecksTotal: number;
  readonly strategies: readonly StrategyAggregateStats[];
  readonly seatPositions: readonly SeatPositionStats[];
  readonly comebacks: ComebackStats;
  readonly liquidation: LiquidationStats;
  readonly debt400: Debt400Stats;
  readonly politicsAntitrust: PoliticsAntitrustStats;
}

export interface PairedComebackBreakdown {
  readonly baselineOnly: number;
  readonly variantOnly: number;
  readonly both: number;
  readonly neither: number;
}

export interface FixedActionCreditReplaySide {
  readonly openingBankDebt: number;
  readonly lockedBankDebt: number;
  readonly interestDue: number;
  readonly cashAfterInterest: number;
  readonly creditUnderBothEnds: number;
  readonly creditUnderStartOnly: number;
}

export interface FixedActionCreditRuleSnapshot {
  readonly preSettleCreditScore: number;
  readonly openingBankDebt: number;
  readonly lockedBankDebt: number;
  readonly interestDue: number;
  readonly cashAfterInterest: number;
  readonly creditAwarded: number;
}

export type FixedActionCreditSideOutcome =
  | {
      readonly status: 'matched';
      readonly result: FixedActionCreditReplaySide;
    }
  | {
      readonly status: 'diverged_economic_inputs';
      readonly reason: string;
      readonly bothEnds: FixedActionCreditRuleSnapshot;
      readonly startOnly: FixedActionCreditRuleSnapshot;
    }
  | {
      readonly status: 'infeasible_cross_rule_command';
      readonly commandNumber: number;
      readonly commandType: string;
      readonly errorCode: string;
      readonly errorMessage: string;
    };

export interface FixedActionCreditReplayAttempt {
  readonly year: number;
  readonly playerId: PlayerId;
  readonly baselineSequence: FixedActionCreditSideOutcome;
  readonly variantSequence: FixedActionCreditSideOutcome;
}

export type FixedReplaySpotCheckOutcomeKind =
  | 'matched'
  | 'no_common_candidate'
  | 'diverged_economic_inputs'
  | 'infeasible_cross_rule_command';

export interface FixedReplaySpotCheckStatus {
  readonly status: FixedReplaySpotCheckOutcomeKind;
  readonly seed: string;
  readonly year?: number;
  readonly playerId?: PlayerId;
  readonly reason: string;
  readonly attempts: readonly FixedActionCreditReplayAttempt[];
}

export interface CreditRetained1To399Diagnostics {
  readonly baselineCases: number;
  readonly baselineAwarded: number;
  readonly variantCases: number;
  readonly variantAwarded: number;
  readonly commonPlayerYearSlots: number;
  readonly identicalBalanceSlots: number;
  readonly directFixedActionEligibleBaselineArm: {
    readonly underBothEnds: number;
    readonly underStartOnly: number;
  };
  readonly directFixedActionEligibleVariantArm: {
    readonly underBothEnds: number;
    readonly underStartOnly: number;
  };
  /** Populated only when a genuinely matched fixed-action pair (identical economic inputs on both arms) was verified. */
  readonly fixedReplaySpotCheck?: {
    readonly seed: string;
    readonly year: number;
    readonly playerId: PlayerId;
    readonly baselineSequence: FixedActionCreditReplaySide;
    readonly variantSequence: FixedActionCreditReplaySide;
  };
  /** Explicit diagnostic outcome for creditCheckMode comparisons, distinguishing matched checks, economic divergence, and infeasible cross-rule commands. */
  readonly fixedReplaySpotCheckStatus?: FixedReplaySpotCheckStatus;
}

export interface SingleVariableComparisonReport {
  readonly variableName: string;
  readonly baselineLabel: string;
  readonly variantLabel: string;
  readonly gameCount: number;
  readonly playerCount: 4 | 5 | 6;
  readonly seedPrefix: string;
  readonly baseline: BatchSimulationReport;
  readonly variant: BatchSimulationReport;
  readonly pairedWinnerChanges: number;
  readonly pairedComebackBreakdown: PairedComebackBreakdown;
  readonly creditRetained1To399Diagnostics: CreditRetained1To399Diagnostics;
  readonly pairedDeltas: {
    readonly avgWinningScoreDelta: number;
    readonly avgScoreSpreadDelta: number;
    readonly recessionGameRateDelta: number;
    readonly year4BottomHalfWinRateDelta: number;
    readonly forcedLiquidationGameRateDelta: number;
    readonly chapter11GameRateDelta: number;
    readonly totalCreditAwardsDelta: number;
    readonly retained1To399AwardsDelta: number;
    readonly guardianCreditQualifiedDelta: number;
    readonly antitrustQualifyingPlayerYearsDelta: number;
    readonly antitrustFilingsDelta: number;
    readonly antitrustForcedSalesDelta: number;
  };
}
