import { ceilRational, mulRational, rational, toSafeNumber } from './math.ts';
import { nextInt } from './rng.ts';
import type {
  BuildingType,
  DistrictId,
  EventId,
  GameConfig,
  GameState,
  MarketModifiers,
  PlayerState,
  Rational,
  RngState,
} from './types.ts';

export const EVENT_CONSTANTS = Object.freeze({
  annualTriggerChancePct: 35,
  tourismFestivalDemandNum: 120,
  tourismFestivalDemandDen: 100,
  supplyChainCrisisNpcGoods: 1,
  immigrationWaveNpcLabor: 7,
  tropicalStormCapacityNum: 70,
  tropicalStormCapacityDen: 100,
  materialsPriceSpikeNum: 120,
  materialsPriceSpikeDen: 100,
  greenConstructionSubsidyNum: 70,
  greenConstructionSubsidyDen: 100,
  bankInspectionRateDeltaPct: 2,
  builderDiscountNum: 80,
  builderDiscountDen: 100,
});

/**
 * Canonical ordered list of all eight annual economic events per GDD Section 5.
 */
export const ALL_EVENT_IDS: readonly EventId[] = Object.freeze([
  'tourism_festival',
  'supply_chain_crisis',
  'immigration_wave',
  'tropical_storm',
  'climate_summit',
  'materials_price_spike',
  'green_construction_subsidy',
  'bank_inspection',
]);

export interface EventCatalogEntry {
  readonly id: EventId;
  readonly name: string;
  readonly summary: string;
}

export const EVENT_CATALOG: Readonly<Record<EventId, EventCatalogEntry>> = Object.freeze({
  tourism_festival: Object.freeze({
    id: 'tourism_festival',
    name: 'Tourism Festival',
    summary: 'Q3 and Q4 purchasing power demand x1.20',
  }),
  supply_chain_crisis: Object.freeze({
    id: 'supply_chain_crisis',
    name: 'Supply Chain Crisis',
    summary: 'NPC goods supply drops to 1 per district',
  }),
  immigration_wave: Object.freeze({
    id: 'immigration_wave',
    name: 'Immigration Wave',
    summary: 'NPC labor rises to 7 per district',
  }),
  tropical_storm: Object.freeze({
    id: 'tropical_storm',
    name: 'Tropical Storm',
    summary: 'Q2 industrial capacity x0.70',
  }),
  climate_summit: Object.freeze({
    id: 'climate_summit',
    name: 'Climate Summit',
    summary: 'Industrial pollution penalty rises to 6% per I level',
  }),
  materials_price_spike: Object.freeze({
    id: 'materials_price_spike',
    name: 'Materials Price Spike',
    summary: 'Construction and upgrade costs x1.20',
  }),
  green_construction_subsidy: Object.freeze({
    id: 'green_construction_subsidy',
    name: 'Green Construction Subsidy',
    summary: 'P and R construction and upgrade costs -30%',
  }),
  bank_inspection: Object.freeze({
    id: 'bank_inspection',
    name: 'Bank Inspection',
    summary: 'Base bank interest rate +2 percentage points',
  }),
});

/**
 * Deterministic seeded draw for the annual economic event per GDD Section 5:
 * - 35% chance of triggering an event each year.
 * - Uniform selection among eligible events, strictly excluding the previous year's event.
 */
export function drawAnnualEvent(
  rngState: RngState,
  previousYearEvent: EventId | null,
): { readonly event: EventId | null; readonly rngState: RngState } {
  const triggerRoll = nextInt(rngState, 100);
  if (triggerRoll.value >= EVENT_CONSTANTS.annualTriggerChancePct) {
    return { event: null, rngState: triggerRoll.state };
  }
  const eligible = ALL_EVENT_IDS.filter((id) => id !== previousYearEvent);
  const pick = nextInt(triggerRoll.state, eligible.length);
  return {
    event: eligible[pick.value]!,
    rngState: pick.state,
  };
}

/**
 * Returns the active event if and only if modules.eventsEnabled is true.
 */
export function getActiveEvent(state: GameState, config: GameConfig = state.config): EventId | null {
  if (!config.modules.eventsEnabled) return null;
  return state.activeEvent;
}

/**
 * Effective annual base interest rate adjustment in percentage points, composing:
 * - Enacted Mayor minor rate adjustment (+2 or -2 pp)
 * - Active Bank Inspection event (+2 pp when eventsEnabled)
 * - Optional explicit simulation/command override
 */
export function getEffectiveBaseRateAdjustmentPct(
  state: GameState,
  config: GameConfig = state.config,
  extraAdjustmentPct = 0,
): number {
  const eventAdj =
    getActiveEvent(state, config) === 'bank_inspection'
      ? EVENT_CONSTANTS.bankInspectionRateDeltaPct
      : 0;
  return state.activePolicyEffects.rateAdjustmentPct + eventAdj + extraAdjustmentPct;
}

/**
 * Computes the effective base rate percentage (macro base rate + mayor adjustment + Bank Inspection)
 * floored at 0 for rate caps (Banker P2P bonus & City Creditor interest cap).
 */
export function getEffectiveBaseRatePct(
  state: GameState,
  config: GameConfig = state.config,
  extraAdjustmentPct = 0,
): number {
  const base =
    config.macro[state.macroState].baseRatePct +
    getEffectiveBaseRateAdjustmentPct(state, config, extraAdjustmentPct);
  return Math.max(0, base);
}

/**
 * Merges active annual economic event modifiers with any explicit MarketModifiers,
 * composing multiplicatively with macro and policy multipliers without duplicating formulas.
 */
export function resolveEffectiveMarketModifiers(
  state: GameState,
  config: GameConfig,
  explicitModifiers?: MarketModifiers,
): MarketModifiers | undefined {
  const event = getActiveEvent(state, config);
  if (event === null) {
    return explicitModifiers;
  }

  let climateSummitActive = explicitModifiers?.climateSummitActive;
  let overrideNpcLabor = explicitModifiers?.overrideNpcLabor;
  let overrideNpcGoodsSupply = explicitModifiers?.overrideNpcGoodsSupply;
  let districtDemandEventMultipliers: Partial<Record<DistrictId, Rational>> | undefined =
    explicitModifiers?.districtDemandEventMultipliers
      ? { ...explicitModifiers.districtDemandEventMultipliers }
      : undefined;
  let tileCapacityEventMultipliers: Record<number, Rational> | undefined =
    explicitModifiers?.tileCapacityEventMultipliers
      ? { ...explicitModifiers.tileCapacityEventMultipliers }
      : undefined;

  if (event === 'climate_summit') {
    climateSummitActive = true;
  } else if (event === 'immigration_wave' && overrideNpcLabor === undefined) {
    overrideNpcLabor = EVENT_CONSTANTS.immigrationWaveNpcLabor;
  } else if (event === 'supply_chain_crisis' && overrideNpcGoodsSupply === undefined) {
    overrideNpcGoodsSupply = EVENT_CONSTANTS.supplyChainCrisisNpcGoods;
  } else if (event === 'tourism_festival') {
    const mult = rational(
      EVENT_CONSTANTS.tourismFestivalDemandNum,
      EVENT_CONSTANTS.tourismFestivalDemandDen,
    );
    districtDemandEventMultipliers = { ...(districtDemandEventMultipliers ?? {}) };
    for (const dist of ['Q3', 'Q4'] as const) {
      const prev = districtDemandEventMultipliers[dist];
      districtDemandEventMultipliers[dist] = prev ? mulRational(prev, mult) : mult;
    }
  } else if (event === 'tropical_storm') {
    const mult = rational(
      EVENT_CONSTANTS.tropicalStormCapacityNum,
      EVENT_CONSTANTS.tropicalStormCapacityDen,
    );
    tileCapacityEventMultipliers = { ...(tileCapacityEventMultipliers ?? {}) };
    for (const tile of state.tiles) {
      if (tile.kind === 'buildable' && tile.district === 'Q2' && tile.building?.type === 'I') {
        const prev = tileCapacityEventMultipliers[tile.index];
        tileCapacityEventMultipliers[tile.index] = prev ? mulRational(prev, mult) : mult;
      }
    }
  }

  return {
    ...(explicitModifiers ?? {}),
    ...(climateSummitActive !== undefined ? { climateSummitActive } : {}),
    ...(overrideNpcLabor !== undefined ? { overrideNpcLabor } : {}),
    ...(overrideNpcGoodsSupply !== undefined ? { overrideNpcGoodsSupply } : {}),
    ...(districtDemandEventMultipliers !== undefined ? { districtDemandEventMultipliers } : {}),
    ...(tileCapacityEventMultipliers !== undefined ? { tileCapacityEventMultipliers } : {}),
  };
}

/**
 * Computes exact effective construction or upgrade cash cost from list price delta,
 * composing Construction Tycoon (-20%), Materials Price Spike (+20%), and
 * Green Construction Subsidy (-30% on P and R) via exact Rational arithmetic rounded up.
 * List price delta is preserved separately for list-price Book valuation and Section 3.2/12 share issuance.
 */
export function applyConstructionCostModifiers(
  listCostDelta: number,
  buildingType: BuildingType | null,
  actingPlayer: PlayerState | undefined,
  state: GameState,
  config: GameConfig = state.config,
): {
  readonly listCostDelta: number;
  readonly actualCost: number;
  readonly builderDiscountApplied: boolean;
  readonly eventApplied: EventId | null;
} {
  if (listCostDelta <= 0 || buildingType === null) {
    return {
      listCostDelta,
      actualCost: listCostDelta,
      builderDiscountApplied: false,
      eventApplied: null,
    };
  }

  let factor = rational(1, 1);
  let builderDiscountApplied = false;
  let eventApplied: EventId | null = null;

  if (config.modules.rolesEnabled && actingPlayer?.role === 'builder') {
    factor = mulRational(
      factor,
      rational(EVENT_CONSTANTS.builderDiscountNum, EVENT_CONSTANTS.builderDiscountDen),
    );
    builderDiscountApplied = true;
  }

  const activeEvent = getActiveEvent(state, config);
  if (activeEvent === 'materials_price_spike') {
    factor = mulRational(
      factor,
      rational(EVENT_CONSTANTS.materialsPriceSpikeNum, EVENT_CONSTANTS.materialsPriceSpikeDen),
    );
    eventApplied = 'materials_price_spike';
  } else if (
    activeEvent === 'green_construction_subsidy' &&
    (buildingType === 'P' || buildingType === 'R')
  ) {
    factor = mulRational(
      factor,
      rational(
        EVENT_CONSTANTS.greenConstructionSubsidyNum,
        EVENT_CONSTANTS.greenConstructionSubsidyDen,
      ),
    );
    eventApplied = 'green_construction_subsidy';
  }

  const actualCost =
    factor.n === factor.d
      ? listCostDelta
      : toSafeNumber(
          ceilRational(mulRational(rational(listCostDelta, 1), factor)),
          'effectiveConstructionCost',
        );

  return {
    listCostDelta,
    actualCost,
    builderDiscountApplied,
    eventApplied,
  };
}
