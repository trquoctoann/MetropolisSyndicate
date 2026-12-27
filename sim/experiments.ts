import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  createGame,
  createReplayBundle,
  getOwnValue,
  replayCommands,
  validateConfig,
  type GameCommand,
  type GameConfig,
  type GameState,
  type PlayerId,
} from '../engine/index.ts';
import { runBatchSimulation } from './runner.ts';
import {
  ALL_BOT_STRATEGIES,
  type BatchSimulationReport,
  type BotStrategyId,
  type CreditRetained1To399Diagnostics,
  type FixedActionCreditReplayAttempt,
  type FixedActionCreditRuleSnapshot,
  type FixedActionCreditSideOutcome,
  type FixedReplaySpotCheckStatus,
  type PairedComebackBreakdown,
  type SingleVariableComparisonReport,
} from './types.ts';

export function cloneConfigWithPatch(
  baseConfig: GameConfig,
  patch: {
    readonly rules?: Partial<GameConfig['rules']>;
    readonly modules?: Partial<GameConfig['modules']>;
  },
): GameConfig {
  const raw = JSON.parse(JSON.stringify(baseConfig)) as {
    rules: Record<string, unknown>;
    modules: Record<string, unknown>;
  };
  if (patch.rules) {
    Object.assign(raw.rules, patch.rules);
  }
  if (patch.modules) {
    Object.assign(raw.modules, patch.modules);
  }
  return validateConfig(raw);
}

/**
 * Recursively finds every leaf configuration path whose value differs between two validated GameConfig objects.
 */
export function findConfigDiffPaths(
  baselineConfig: GameConfig,
  variantConfig: GameConfig,
): readonly string[] {
  const diffs: string[] = [];

  function walk(a: unknown, b: unknown, prefix: string): void {
    if (Object.is(a, b)) return;
    if (
      a === null ||
      b === null ||
      typeof a !== 'object' ||
      typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)
    ) {
      diffs.push(prefix);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const maxLen = Math.max(a.length, b.length);
      for (let i = 0; i < maxLen; i++) {
        walk(a[i], b[i], `${prefix}[${i}]`);
      }
      return;
    }
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(recA), ...Object.keys(recB)]);
    for (const key of [...keys].sort()) {
      const nextPrefix = prefix.length > 0 ? `${prefix}.${key}` : key;
      walk(recA[key], recB[key], nextPrefix);
    }
  }

  walk(validateConfig(baselineConfig), validateConfig(variantConfig), '');
  return diffs;
}

/**
 * Prototype full-engine Wave 05 baseline config: preserves all GDD v2.2.1 prototype rule defaults
 * (`both_ends`, `post_fee`, `antitrustIncludeHubs: true`) while enabling the implemented Wave 03-04
 * gameplay modules (`politicsEnabled: true`, `insuranceEnabled: true`).
 * Roles, secret objective drafting, contracts, and random events remain off pending Waves 06-07.
 */
export function buildWave05BaselineConfig(): GameConfig {
  return cloneConfigWithPatch(DEFAULT_CONFIG, {
    rules: {
      creditCheckMode: 'both_ends',
      antitrustRevenueBasis: 'post_fee',
      antitrustIncludeHubs: true,
    },
    modules: {
      rolesEnabled: false,
      objectivesEnabled: false,
      politicsEnabled: true,
      insuranceEnabled: true,
      eventsEnabled: false,
    },
  });
}

function roundDelta(a: number, b: number, decimals = 4): number {
  const f = 10 ** decimals;
  return Math.round((a - b) * f) / f;
}

function toRuleSnapshot(
  preSettleCreditScore: number,
  pr: {
    readonly openingBankDebt: number;
    readonly lockedBankDebt: number;
    readonly interestDue: number;
    readonly cashAfterInterest: number;
    readonly creditAwarded: number;
  },
): FixedActionCreditRuleSnapshot {
  return {
    preSettleCreditScore,
    openingBankDebt: pr.openingBankDebt,
    lockedBankDebt: pr.lockedBankDebt,
    interestDue: pr.interestDue,
    cashAfterInterest: pr.cashAfterInterest,
    creditAwarded: pr.creditAwarded,
  };
}

/**
 * Evaluates a recorded native command prefix through targetYear's settle_year under both
 * creditCheckMode rules without any blanket exception handler:
 * - Native config replay uses replayCommands(..., verifyInvariantsAtEachStep: true), so genuine
 *   native replay or invariant failures always propagate immediately.
 * - Cross-rule replay steps applyCommand + assertStateInvariants explicitly so an illegal
 *   cross-rule command (e.g. EXCEEDS_CREDIT_LIMIT after prior credit-score divergence) is reported
 *   as a typed `infeasible_cross_rule_command` while invariant/implementation errors still propagate.
 * - Legal cross-rule replays whose prior credit divergence already altered pre-Step-8 credit score,
 *   opening/locked debt, interest, or cashAfterInterest are reported as `diverged_economic_inputs`
 *   rather than silently treated as a matched check.
 */
function replayFixedSequenceUnderCreditModes(
  sourceState: GameState,
  targetYear: number,
  targetPlayerId: PlayerId,
  bothEndsConfig: GameConfig,
  startOnlyConfig: GameConfig,
): FixedActionCreditSideOutcome {
  const bundle = createReplayBundle(sourceState);
  const untilIdx = sourceState.commandLog.findIndex(
    (entry) => entry.year === targetYear && entry.command.type === 'settle_year',
  );
  if (untilIdx < 0) {
    throw new Error(
      `Could not locate Year ${targetYear} settle_year in commandLog for seed ${sourceState.seed}`,
    );
  }
  const prefixCommands = bundle.commands.slice(0, untilIdx + 1);
  const nativeIsBothEnds = sourceState.config.rules.creditCheckMode === 'both_ends';
  const nativeConfig = nativeIsBothEnds ? bothEndsConfig : startOnlyConfig;
  const alternateConfig = nativeIsBothEnds ? startOnlyConfig : bothEndsConfig;

  // Native replay must succeed with invariants at every step.
  const nativeRep = replayCommands({
    players: bundle.players,
    seed: bundle.seed,
    commands: prefixCommands,
    config: nativeConfig,
    verifyInvariantsAtEachStep: true,
  });
  const nativePreSettleCredit = getOwnValue(
    nativeRep.snapshots[prefixCommands.length - 1]!.players,
    targetPlayerId,
  )!.creditScore;
  const nativePlayerRes = getOwnValue(
    nativeRep.finalState.lastAnnualSettlement!.players,
    targetPlayerId,
  )!;

  // Cross-rule replay checks command legality explicitly via applyCommand without swallowing errors.
  let altState = createGame({
    seed: bundle.seed,
    players: bundle.players.map((p) => ({ id: p.id, name: p.name })),
    config: alternateConfig,
  });
  assertStateInvariants(altState);
  let altPreSettleCredit = getOwnValue(altState.players, targetPlayerId)!.creditScore;
  for (let i = 0; i < prefixCommands.length; i++) {
    if (i === prefixCommands.length - 1) {
      altPreSettleCredit = getOwnValue(altState.players, targetPlayerId)!.creditScore;
    }
    const cmd = prefixCommands[i] as GameCommand;
    const res = applyCommand(altState, cmd);
    if (!res.ok) {
      return {
        status: 'infeasible_cross_rule_command',
        commandNumber: i + 1,
        commandType: cmd.type,
        errorCode: res.error.code,
        errorMessage: res.error.message,
      };
    }
    altState = res.state;
    assertStateInvariants(altState);
  }

  const altPlayerRes = getOwnValue(
    altState.lastAnnualSettlement!.players,
    targetPlayerId,
  )!;

  const bothPreCredit = nativeIsBothEnds ? nativePreSettleCredit : altPreSettleCredit;
  const startPreCredit = nativeIsBothEnds ? altPreSettleCredit : nativePreSettleCredit;
  const bothRes = nativeIsBothEnds ? nativePlayerRes : altPlayerRes;
  const startRes = nativeIsBothEnds ? altPlayerRes : nativePlayerRes;

  if (
    bothPreCredit !== startPreCredit ||
    bothRes.openingBankDebt !== startRes.openingBankDebt ||
    bothRes.lockedBankDebt !== startRes.lockedBankDebt ||
    bothRes.interestDue !== startRes.interestDue ||
    bothRes.cashAfterInterest !== startRes.cashAfterInterest
  ) {
    return {
      status: 'diverged_economic_inputs',
      reason: `Prior-year credit divergence changed economic inputs at Year ${targetYear} for ${targetPlayerId} (both_ends: credit=${bothPreCredit}, open=$${bothRes.openingBankDebt}, lock=$${bothRes.lockedBankDebt}, int=$${bothRes.interestDue}, cashAfterInt=$${bothRes.cashAfterInterest}; start_only: credit=${startPreCredit}, open=$${startRes.openingBankDebt}, lock=$${startRes.lockedBankDebt}, int=$${startRes.interestDue}, cashAfterInt=$${startRes.cashAfterInterest})`,
      bothEnds: toRuleSnapshot(bothPreCredit, bothRes),
      startOnly: toRuleSnapshot(startPreCredit, startRes),
    };
  }

  return {
    status: 'matched',
    result: {
      openingBankDebt: bothRes.openingBankDebt,
      lockedBankDebt: bothRes.lockedBankDebt,
      interestDue: bothRes.interestDue,
      cashAfterInterest: bothRes.cashAfterInterest,
      creditUnderBothEnds: bothRes.creditAwarded,
      creditUnderStartOnly: startRes.creditAwarded,
    },
  };
}

/**
 * Paired-seed single-variable comparison (Common Random Numbers):
 * validates that baselineConfig and variantConfig differ in exactly the declared single variable,
 * then runs identical seeds, player count, and rotated strategy rosters under both configs.
 */
export function runSingleVariableComparison(params: {
  readonly variableName: string;
  readonly baselineLabel: string;
  readonly variantLabel: string;
  readonly baselineConfig: GameConfig;
  readonly variantConfig: GameConfig;
  readonly seedPrefix: string;
  readonly gameCount: number;
  readonly playerCount: 4 | 5 | 6;
  readonly strategyPool?: readonly BotStrategyId[];
  readonly verifyInvariants?: boolean;
  readonly replaySpotCheckCount?: number;
}): SingleVariableComparisonReport {
  const diffPaths = findConfigDiffPaths(params.baselineConfig, params.variantConfig);
  if (diffPaths.length !== 1) {
    throw new RangeError(
      `runSingleVariableComparison requires exactly 1 differing config path, found ${diffPaths.length}: [${diffPaths.join(', ')}]`,
    );
  }
  if (diffPaths[0] !== params.variableName) {
    throw new RangeError(
      `runSingleVariableComparison variableName "${params.variableName}" does not match actual sole config diff "${diffPaths[0]}"`,
    );
  }

  const strategyPool = params.strategyPool ?? ALL_BOT_STRATEGIES;
  const verifyInvariants = params.verifyInvariants ?? true;
  const replaySpotCheckCount = params.replaySpotCheckCount ?? 1;

  const baseRun = runBatchSimulation({
    label: params.baselineLabel,
    seedPrefix: params.seedPrefix,
    gameCount: params.gameCount,
    playerCount: params.playerCount,
    config: params.baselineConfig,
    strategyPool,
    verifyInvariants,
    replaySpotCheckCount,
  });

  const varRun = runBatchSimulation({
    label: params.variantLabel,
    seedPrefix: params.seedPrefix,
    gameCount: params.gameCount,
    playerCount: params.playerCount,
    config: params.variantConfig,
    strategyPool,
    verifyInvariants,
    replaySpotCheckCount,
  });

  let pairedWinnerChanges = 0;
  let comebackBaselineOnly = 0;
  let comebackVariantOnly = 0;
  let comebackBoth = 0;
  let comebackNeither = 0;

  let baselineRetainedCases = 0;
  let baselineRetainedAwarded = 0;
  let variantRetainedCases = 0;
  let variantRetainedAwarded = 0;
  let commonRetainedSlots = 0;
  let identicalBalanceSlots = 0;
  let directBaseArmStartOnlyEligible = 0;
  let directVarArmStartOnlyEligible = 0;

  const bottomHalfThreshold = Math.floor(params.playerCount / 2);
  const isRetained1To399 = (openDebt: number, lockedDebt: number): boolean =>
    openDebt >= 400 && lockedDebt > 0 && lockedDebt < 400;

  for (let i = 0; i < params.gameCount; i++) {
    const bg = baseRun.games[i]!;
    const vg = varRun.games[i]!;
    if (bg.winnerIds.join(',') !== vg.winnerIds.join(',')) {
      pairedWinnerChanges++;
    }

    const baseComeback = bg.winnerIds.some(
      (id) => (getOwnValue(bg.year4NetWorthRanks, id) ?? 0) > bottomHalfThreshold,
    );
    const varComeback = vg.winnerIds.some(
      (id) => (getOwnValue(vg.year4NetWorthRanks, id) ?? 0) > bottomHalfThreshold,
    );
    if (baseComeback && varComeback) comebackBoth++;
    else if (baseComeback) comebackBaselineOnly++;
    else if (varComeback) comebackVariantOnly++;
    else comebackNeither++;

    for (let j = 0; j < bg.debtSamples.length; j++) {
      const bd = bg.debtSamples[j]!;
      const vd = vg.debtSamples[j]!;
      const bRet = isRetained1To399(bd.openingBankDebt, bd.lockedBankDebt);
      const vRet = isRetained1To399(vd.openingBankDebt, vd.lockedBankDebt);
      if (bRet) {
        baselineRetainedCases++;
        if (bd.creditAwarded > 0) baselineRetainedAwarded++;
        if (bd.cashAfterInterest >= 0) directBaseArmStartOnlyEligible++;
      }
      if (vRet) {
        variantRetainedCases++;
        if (vd.creditAwarded > 0) variantRetainedAwarded++;
        if (vd.cashAfterInterest >= 0) directVarArmStartOnlyEligible++;
      }
      if (bRet && vRet) {
        commonRetainedSlots++;
        if (
          bd.openingBankDebt === vd.openingBankDebt &&
          bd.lockedBankDebt === vd.lockedBankDebt
        ) {
          identicalBalanceSlots++;
        }
      }
    }
  }

  // For creditCheckMode comparisons, search seed 1's shared retained-$1..$399 slots in chronological
  // order for a genuinely matched fixed-action pair (identical economic inputs on both arms).
  // If earlier divergence or an infeasible cross-rule command prevents a matched check, report the
  // exact status and reason explicitly without aborting valid native comparisons (W5-R5).
  let fixedReplaySpotCheck: CreditRetained1To399Diagnostics['fixedReplaySpotCheck'] = undefined;
  let fixedReplaySpotCheckStatus: FixedReplaySpotCheckStatus | undefined = undefined;
  if (params.variableName === 'rules.creditCheckMode') {
    const bothCfg =
      params.baselineConfig.rules.creditCheckMode === 'both_ends'
        ? params.baselineConfig
        : params.variantConfig;
    const startCfg =
      params.baselineConfig.rules.creditCheckMode === 'start_only'
        ? params.baselineConfig
        : params.variantConfig;

    const g0Base = baseRun.games[0]!;
    const g0Var = varRun.games[0]!;
    const candidateSlots: Array<{ readonly year: number; readonly playerId: PlayerId }> = [];
    for (let j = 0; j < g0Base.debtSamples.length; j++) {
      const bd = g0Base.debtSamples[j]!;
      const vd = g0Var.debtSamples[j]!;
      if (
        isRetained1To399(bd.openingBankDebt, bd.lockedBankDebt) &&
        isRetained1To399(vd.openingBankDebt, vd.lockedBankDebt) &&
        bd.cashAfterInterest >= 0 &&
        vd.cashAfterInterest >= 0
      ) {
        candidateSlots.push({ year: bd.year, playerId: bd.playerId });
      }
    }

    const attempts: FixedActionCreditReplayAttempt[] = [];
    for (const slot of candidateSlots) {
      const baselineOutcome = replayFixedSequenceUnderCreditModes(
        baseRun.firstFinalState,
        slot.year,
        slot.playerId,
        bothCfg,
        startCfg,
      );
      const variantOutcome = replayFixedSequenceUnderCreditModes(
        varRun.firstFinalState,
        slot.year,
        slot.playerId,
        bothCfg,
        startCfg,
      );
      attempts.push({
        year: slot.year,
        playerId: slot.playerId,
        baselineSequence: baselineOutcome,
        variantSequence: variantOutcome,
      });

      if (baselineOutcome.status === 'matched' && variantOutcome.status === 'matched') {
        fixedReplaySpotCheck = {
          seed: g0Base.seed,
          year: slot.year,
          playerId: slot.playerId,
          baselineSequence: baselineOutcome.result,
          variantSequence: variantOutcome.result,
        };
        fixedReplaySpotCheckStatus = {
          status: 'matched',
          seed: g0Base.seed,
          year: slot.year,
          playerId: slot.playerId,
          reason: `Matched fixed-action credit counterfactual verified on ${g0Base.seed} Year ${slot.year} ${slot.playerId} with identical economic inputs on both arms.`,
          attempts,
        };
        break;
      }
    }

    if (fixedReplaySpotCheckStatus === undefined) {
      if (candidateSlots.length === 0) {
        fixedReplaySpotCheckStatus = {
          status: 'no_common_candidate',
          seed: g0Base.seed,
          reason: `No shared (year, player) entered the opening >= $400 and locked $1..$399 band with non-negative cashAfterInterest in ${g0Base.seed}.`,
          attempts,
        };
      } else {
        const hasInfeasible = attempts.some(
          (a) =>
            a.baselineSequence.status === 'infeasible_cross_rule_command' ||
            a.variantSequence.status === 'infeasible_cross_rule_command',
        );
        fixedReplaySpotCheckStatus = hasInfeasible
          ? {
              status: 'infeasible_cross_rule_command',
              seed: g0Base.seed,
              reason: `Cross-rule replay on ${g0Base.seed} encountered an illegal command under the alternate creditCheckMode across all ${attempts.length} shared candidate slot(s); native game histories and native replays remain valid.`,
              attempts,
            }
          : {
              status: 'diverged_economic_inputs',
              seed: g0Base.seed,
              reason: `Prior-year credit differences altered economic inputs (interest/cash/debt) across all ${attempts.length} shared candidate slot(s) in ${g0Base.seed}; no matched fixed-action pair was available.`,
              attempts,
            };
      }
    }
  }

  const pairedComebackBreakdown: PairedComebackBreakdown = {
    baselineOnly: comebackBaselineOnly,
    variantOnly: comebackVariantOnly,
    both: comebackBoth,
    neither: comebackNeither,
  };

  const creditRetained1To399Diagnostics: CreditRetained1To399Diagnostics = {
    baselineCases: baselineRetainedCases,
    baselineAwarded: baselineRetainedAwarded,
    variantCases: variantRetainedCases,
    variantAwarded: variantRetainedAwarded,
    commonPlayerYearSlots: commonRetainedSlots,
    identicalBalanceSlots,
    directFixedActionEligibleBaselineArm: {
      underBothEnds: 0,
      underStartOnly: directBaseArmStartOnlyEligible,
    },
    directFixedActionEligibleVariantArm: {
      underBothEnds: 0,
      underStartOnly: directVarArmStartOnlyEligible,
    },
    ...(fixedReplaySpotCheck ? { fixedReplaySpotCheck } : {}),
    ...(fixedReplaySpotCheckStatus ? { fixedReplaySpotCheckStatus } : {}),
  };

  const b = baseRun.report;
  const v = varRun.report;

  return {
    variableName: params.variableName,
    baselineLabel: params.baselineLabel,
    variantLabel: params.variantLabel,
    gameCount: params.gameCount,
    playerCount: params.playerCount,
    seedPrefix: params.seedPrefix,
    baseline: b,
    variant: v,
    pairedWinnerChanges,
    pairedComebackBreakdown,
    creditRetained1To399Diagnostics,
    pairedDeltas: {
      avgWinningScoreDelta: roundDelta(v.avgWinningScore, b.avgWinningScore, 2),
      avgScoreSpreadDelta: roundDelta(v.avgScoreSpread, b.avgScoreSpread, 2),
      recessionGameRateDelta: roundDelta(v.recessionGameRate, b.recessionGameRate, 4),
      year4BottomHalfWinRateDelta: roundDelta(
        v.comebacks.year4BottomHalfWinRate,
        b.comebacks.year4BottomHalfWinRate,
        4,
      ),
      forcedLiquidationGameRateDelta: roundDelta(
        v.liquidation.forcedLiquidationGameRate,
        b.liquidation.forcedLiquidationGameRate,
        4,
      ),
      chapter11GameRateDelta: roundDelta(
        v.liquidation.chapter11GameRate,
        b.liquidation.chapter11GameRate,
        4,
      ),
      totalCreditAwardsDelta:
        v.debt400.totalCreditAwardsGranted - b.debt400.totalCreditAwardsGranted,
      retained1To399AwardsDelta:
        v.debt400.openingGe400AndLocked1To399Awarded -
        b.debt400.openingGe400AndLocked1To399Awarded,
      guardianCreditQualifiedDelta:
        v.debt400.guardianCreditQualifiedPlayers - b.debt400.guardianCreditQualifiedPlayers,
      antitrustQualifyingPlayerYearsDelta:
        v.politicsAntitrust.antitrustQualifyingPlayerYears -
        b.politicsAntitrust.antitrustQualifyingPlayerYears,
      antitrustFilingsDelta:
        v.politicsAntitrust.antitrustFilings - b.politicsAntitrust.antitrustFilings,
      antitrustForcedSalesDelta:
        v.politicsAntitrust.antitrustForcedSalesOrdered -
        b.politicsAntitrust.antitrustForcedSalesOrdered,
    },
  };
}

export interface Wave05StudyReport {
  readonly baselineByPlayerCount: readonly BatchSimulationReport[];
  readonly singleVariableComparisons: readonly SingleVariableComparisonReport[];
}

export function runWave05BalanceStudy(options?: {
  readonly baselineGamesPerSeatCount?: number;
  readonly comparisonGamesPerVariant?: number;
  readonly seedNamespace?: string;
}): Wave05StudyReport {
  const baseGames = options?.baselineGamesPerSeatCount ?? 30;
  const compGames = options?.comparisonGamesPerVariant ?? 24;
  const ns = options?.seedNamespace ?? 'wave05-v221';
  const baselineCfg = buildWave05BaselineConfig();

  const baselineByPlayerCount: BatchSimulationReport[] = [];
  for (const playerCount of [4, 5, 6] as const) {
    const res = runBatchSimulation({
      label: `Baseline ${playerCount}P (defaults + politics + insurance)`,
      seedPrefix: `${ns}-base-${playerCount}p`,
      gameCount: baseGames,
      playerCount,
      config: baselineCfg,
      strategyPool: ALL_BOT_STRATEGIES,
      verifyInvariants: true,
      replaySpotCheckCount: 2,
    });
    baselineByPlayerCount.push(res.report);
  }

  const comparisons: SingleVariableComparisonReport[] = [
    // 1) creditCheckMode: both_ends (default) vs start_only (legacy)
    runSingleVariableComparison({
      variableName: 'rules.creditCheckMode',
      baselineLabel: 'both_ends (default)',
      variantLabel: 'start_only (legacy)',
      baselineConfig: baselineCfg,
      variantConfig: cloneConfigWithPatch(baselineCfg, {
        rules: { creditCheckMode: 'start_only' },
      }),
      seedPrefix: `${ns}-cmp-credit`,
      gameCount: compGames,
      playerCount: 4,
      replaySpotCheckCount: 1,
    }),
    // 2) antitrustRevenueBasis: post_fee (default) vs pre_fee
    runSingleVariableComparison({
      variableName: 'rules.antitrustRevenueBasis',
      baselineLabel: 'post_fee (default)',
      variantLabel: 'pre_fee',
      baselineConfig: baselineCfg,
      variantConfig: cloneConfigWithPatch(baselineCfg, {
        rules: { antitrustRevenueBasis: 'pre_fee' },
      }),
      seedPrefix: `${ns}-cmp-antibasis`,
      gameCount: compGames,
      playerCount: 4,
      replaySpotCheckCount: 1,
    }),
    // 3) antitrustIncludeHubs: true (default) vs false
    runSingleVariableComparison({
      variableName: 'rules.antitrustIncludeHubs',
      baselineLabel: 'includeHubs=true (default)',
      variantLabel: 'includeHubs=false',
      baselineConfig: baselineCfg,
      variantConfig: cloneConfigWithPatch(baselineCfg, {
        rules: { antitrustIncludeHubs: false },
      }),
      seedPrefix: `${ns}-cmp-antihubs`,
      gameCount: compGames,
      playerCount: 4,
      replaySpotCheckCount: 1,
    }),
    // 4) modules.insuranceEnabled: true vs false
    runSingleVariableComparison({
      variableName: 'modules.insuranceEnabled',
      baselineLabel: 'insurance=true',
      variantLabel: 'insurance=false',
      baselineConfig: baselineCfg,
      variantConfig: cloneConfigWithPatch(baselineCfg, {
        modules: { insuranceEnabled: false },
      }),
      seedPrefix: `${ns}-cmp-insurance`,
      gameCount: compGames,
      playerCount: 4,
      replaySpotCheckCount: 1,
    }),
    // 5) modules.politicsEnabled: true vs false
    runSingleVariableComparison({
      variableName: 'modules.politicsEnabled',
      baselineLabel: 'politics=true',
      variantLabel: 'politics=false',
      baselineConfig: baselineCfg,
      variantConfig: cloneConfigWithPatch(baselineCfg, {
        modules: { politicsEnabled: false },
      }),
      seedPrefix: `${ns}-cmp-politics`,
      gameCount: compGames,
      playerCount: 4,
      replaySpotCheckCount: 1,
    }),
  ];

  return {
    baselineByPlayerCount,
    singleVariableComparisons: comparisons,
  };
}
