import { rational, toSafeNumber } from './math.ts';
import { getOwnValue } from './shares.ts';
import { deriveMacroState } from './state.ts';
import type { GameState, MacroState, Rational } from './types.ts';

export const HEAT_CONSTANTS = Object.freeze({
  minHeat: 0,
  maxHeat: 100,
  recessionTriggerHeat: 90,
  recessionResetHeat: 15,
  recessionExitHeat: 35,
  recessionAnnualRecovery: 10,
  recessionStimulusRecovery: 10,
  spendDebtMult: 6,
  spendDebtPerPlayerDiv: 160,
  utilCoeffNum: 140,
  utilThresholdCoeff: 91,
  utilDivisorCoeff: 5,
  baseCooling: 8,
});

/**
 * Shared exact spend + net voluntary debt Heat points for non-recession years:
 * floor(6 * max(0, totalSpendAndDebt) / (160 * playerCount)).
 */
export function computeSpendDebtHeatPoints(
  totalSpendAndDebt: number,
  playerCount: number,
): number {
  const safeSpend = Math.max(0, Math.trunc(totalSpendAndDebt));
  const safePlayers = Math.max(1, Math.trunc(playerCount));
  return toSafeNumber(
    (BigInt(HEAT_CONSTANTS.spendDebtMult) * BigInt(safeSpend)) /
      (BigInt(HEAT_CONSTANTS.spendDebtPerPlayerDiv) * BigInt(safePlayers)),
    'spendDebtHeatDelta',
  );
}

/**
 * Shared threshold calculation for the smallest integer total qualifying spend S
 * that reaches the next integer Heat point above currentPoints in non-recession years.
 */
export function computeNextSpendHeatThreshold(
  totalSpendAndDebt: number,
  playerCount: number,
): {
  readonly currentPoints: number;
  readonly nextStepTotalSpend: number;
  readonly additionalSpendNeeded: number;
} {
  const safeSpend = Math.max(0, Math.trunc(totalSpendAndDebt));
  const safePlayers = Math.max(1, Math.trunc(playerCount));
  const currentPoints = computeSpendDebtHeatPoints(safeSpend, safePlayers);
  const heatDiv = BigInt(HEAT_CONSTANTS.spendDebtPerPlayerDiv) * BigInt(safePlayers);
  const heatMult = BigInt(HEAT_CONSTANTS.spendDebtMult);
  const nextStepTotalSpend = toSafeNumber(
    (BigInt(currentPoints + 1) * heatDiv + heatMult - 1n) / heatMult,
    'nextHeatStepTotalSpend',
  );
  return {
    currentPoints,
    nextStepTotalSpend,
    additionalSpendNeeded: Math.max(0, nextStepTotalSpend - safeSpend),
  };
}

/**
 * Shared Recession recovery projection matching Step 10a exactly (GDD Section 5 & 9.10a).
 */
export function computeRecessionRecoveryProjection(
  openingHeat: number,
  qualifyingStimulus: boolean,
): {
  readonly baseGain: number;
  readonly stimulusGain: number;
  readonly totalGain: number;
  readonly projectedHeat: number;
  readonly exitsRecession: boolean;
  readonly nextMacroState: MacroState;
} {
  const baseGain = HEAT_CONSTANTS.recessionAnnualRecovery;
  const stimulusGain = qualifyingStimulus ? HEAT_CONSTANTS.recessionStimulusRecovery : 0;
  const totalGain = baseGain + stimulusGain;
  const projectedHeat = Math.min(HEAT_CONSTANTS.maxHeat, openingHeat + totalGain);
  const exitsRecession = projectedHeat >= HEAT_CONSTANTS.recessionExitHeat;
  return {
    baseGain,
    stimulusGain,
    totalGain,
    projectedHeat,
    exitsRecession,
    nextMacroState: deriveMacroState(projectedHeat, !exitsRecession),
  };
}

/**
 * Exact Heat contribution from DesignUtil per GDD Section 5 (AC08, AC19, AC20):
 * floor(max(0, 140 * X - 91 * D) / (5 * D)) for positive D, and 0 for D = 0.
 * Scales X and D to a common denominator using exact bigint arithmetic so X/D = 24/35 yields 1.
 */
export function computeUtilizationHeat(
  actualRevenue: Rational | number,
  designCapacity: Rational | number,
): number {
  const x = typeof actualRevenue === 'number' ? rational(actualRevenue, 1) : actualRevenue;
  const d = typeof designCapacity === 'number' ? rational(designCapacity, 1) : designCapacity;
  if (d.n <= 0n) {
    return 0;
  }
  const scaledX = x.n * d.d;
  const scaledD = d.n * x.d;
  const numerator =
    BigInt(HEAT_CONSTANTS.utilCoeffNum) * scaledX -
    BigInt(HEAT_CONSTANTS.utilThresholdCoeff) * scaledD;
  if (numerator <= 0n) {
    return 0;
  }
  const denominator = BigInt(HEAT_CONSTANTS.utilDivisorCoeff) * scaledD;
  return toSafeNumber(numerator / denominator, 'utilizationHeat');
}

/**
 * Citywide net voluntary bank debt change L per GDD Section 5 (AC23):
 * L = max(0, sum(endOfPhase2BankDebt) - sum(yearStartBankDebt))
 * Subtracts citywide totals before clamping at 0; excludes Step 10b rescue borrowing.
 */
export function computeCityNetVoluntaryDebt(state: GameState): number {
  let openingTotal = 0;
  let lockedTotal = 0;
  for (const pid of state.playerOrder) {
    const snap = state.yearStartSnapshot
      ? getOwnValue(state.yearStartSnapshot.players, pid)
      : undefined;
    openingTotal += snap ? snap.bankDebt : 0;

    const locked = state.phase2LockedBankDebt
      ? getOwnValue(state.phase2LockedBankDebt, pid)
      : undefined;
    lockedTotal += locked !== undefined ? locked : (getOwnValue(state.players, pid)?.bankDebt ?? 0);
  }
  return Math.max(0, lockedTotal - openingTotal);
}

/**
 * Total actual annual construction and upgrade spending B for executed Step 2 orders in current year.
 */
export function computeAnnualConstructionSpend(state: GameState): number {
  let spend = 0;
  for (const order of state.constructionOrders) {
    if (
      order.year === state.year &&
      order.status === 'executed' &&
      (order.action === 'build' || order.action === 'upgrade')
    ) {
      spend += order.totalCost;
    }
  }
  return spend;
}

export interface HeatTransitionInput {
  readonly openingHeat: number;
  readonly wasRecession: boolean;
  readonly playerCount: number;
  readonly constructionSpendB: number;
  readonly netVoluntaryDebtL: number;
  readonly cityEconomicRevenue: number;
  readonly cityDesignCapacity: Rational;
  readonly qualifyingStimulusInRecession?: boolean;
}

export interface HeatTransitionResult {
  readonly spendDebtHeatDelta: number;
  readonly utilizationHeatDelta: number;
  readonly rawNextHeat: number;
  readonly closingHeat: number;
  readonly recessionTriggered: boolean;
  readonly nextIsRecession: boolean;
  readonly nextMacroState: MacroState;
}

/**
 * Step 10a Heat update and macro state transition (GDD Section 5 & Section 9.10a).
 */
export function computeNextHeatAndMacroState(
  input: HeatTransitionInput,
): HeatTransitionResult {
  if (input.wasRecession) {
    const rec = computeRecessionRecoveryProjection(
      input.openingHeat,
      input.qualifyingStimulusInRecession === true,
    );
    return {
      spendDebtHeatDelta: 0,
      utilizationHeatDelta: 0,
      rawNextHeat: rec.projectedHeat,
      closingHeat: rec.projectedHeat,
      recessionTriggered: false,
      nextIsRecession: !rec.exitsRecession,
      nextMacroState: rec.nextMacroState,
    };
  }

  const spendDebtHeatDelta = computeSpendDebtHeatPoints(
    input.constructionSpendB + input.netVoluntaryDebtL,
    input.playerCount,
  );
  const utilizationHeatDelta = computeUtilizationHeat(
    rational(input.cityEconomicRevenue, 1),
    input.cityDesignCapacity,
  );
  const delta = spendDebtHeatDelta + utilizationHeatDelta - HEAT_CONSTANTS.baseCooling;
  const rawNextHeat = Math.max(
    HEAT_CONSTANTS.minHeat,
    Math.min(HEAT_CONSTANTS.maxHeat, input.openingHeat + delta),
  );

  if (rawNextHeat >= HEAT_CONSTANTS.recessionTriggerHeat) {
    return {
      spendDebtHeatDelta,
      utilizationHeatDelta,
      rawNextHeat,
      closingHeat: HEAT_CONSTANTS.recessionResetHeat,
      recessionTriggered: true,
      nextIsRecession: true,
      nextMacroState: 'recession',
    };
  }

  return {
    spendDebtHeatDelta,
    utilizationHeatDelta,
    rawNextHeat,
    closingHeat: rawNextHeat,
    recessionTriggered: false,
    nextIsRecession: false,
    nextMacroState: deriveMacroState(rawNextHeat, false),
  };
}
