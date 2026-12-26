import defaultConfigJson from '../config/default-v2.2.1.json' with { type: 'json' };
import { computeBookValue } from './math.ts';
import type {
  AntitrustRevenueBasis,
  BuildingConfig,
  BuildingType,
  CornerConfig,
  CornerId,
  CreditCheckMode,
  DistrictConfig,
  DistrictId,
  GameConfig,
} from './types.ts';

export const SUPPORTED_CONFIG_SCHEMA_VERSION = '1.0.0';

const VALID_CREDIT_MODES: readonly CreditCheckMode[] = ['both_ends', 'start_only'];
const VALID_ANTITRUST_BASES: readonly AntitrustRevenueBasis[] = ['post_fee', 'pre_fee'];
const VALID_CORNER_IDS: readonly CornerId[] = [
  'central_bank',
  'city_hall',
  'exchange',
  'courthouse',
];
const VALID_DISTRICT_IDS: readonly DistrictId[] = ['Q1', 'Q2', 'Q3', 'Q4'];
const VALID_BUILDING_TYPES: readonly BuildingType[] = ['R', 'I', 'C', 'P'];

const REQUIRED_TILE_COUNT = 32;
const REQUIRED_CORNERS: Readonly<Record<CornerId, number>> = {
  central_bank: 0,
  city_hall: 8,
  exchange: 16,
  courthouse: 24,
};
const REQUIRED_DISTRICT_LAYOUT: Readonly<
  Record<DistrictId, { readonly hubTile: number; readonly buildableTiles: readonly number[] }>
> = {
  Q1: { hubTile: 4, buildableTiles: [1, 2, 3, 5, 6, 7] },
  Q2: { hubTile: 12, buildableTiles: [9, 10, 11, 13, 14, 15] },
  Q3: { hubTile: 20, buildableTiles: [17, 18, 19, 21, 22, 23] },
  Q4: { hubTile: 28, buildableTiles: [25, 26, 27, 29, 30, 31] },
};

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ConfigValidationError(`${path} must be an object`);
  }
  return value;
}

function expectNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigValidationError(`${path} must be a non-empty string`);
  }
  return value;
}

function expectBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ConfigValidationError(`${path} must be a boolean`);
  }
  return value;
}

function expectInteger(
  value: unknown,
  path: string,
  bounds?: { readonly min?: number; readonly max?: number },
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new ConfigValidationError(`${path} must be a safe integer`);
  }
  if (bounds?.min !== undefined && value < bounds.min) {
    throw new ConfigValidationError(`${path} must be >= ${bounds.min}, got ${value}`);
  }
  if (bounds?.max !== undefined && value > bounds.max) {
    throw new ConfigValidationError(`${path} must be <= ${bounds.max}, got ${value}`);
  }
  return value;
}

function expectIntegerArray(
  value: unknown,
  path: string,
  expectedLength: number,
  bounds?: { readonly min?: number; readonly max?: number },
): number[] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    throw new ConfigValidationError(`${path} must be an array of length ${expectedLength}`);
  }
  return value.map((v, idx) => expectInteger(v, `${path}[${idx}]`, bounds));
}

function expectOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ConfigValidationError(`${path} must be one of [${allowed.join(', ')}]`);
  }
  return value as T;
}

function validateBuildingConfig(
  raw: unknown,
  expectedType: BuildingType,
): BuildingConfig {
  const path = `buildings.${expectedType}`;
  const obj = expectRecord(raw, path);
  const type = expectOneOf(obj.type, VALID_BUILDING_TYPES, `${path}.type`);
  if (type !== expectedType) {
    throw new ConfigValidationError(`${path}.type must equal "${expectedType}"`);
  }
  const name = expectNonEmptyString(obj.name, `${path}.name`);
  const maxLevel = expectInteger(obj.maxLevel, `${path}.maxLevel`, { min: 1, max: 10 });
  const listPrices = expectIntegerArray(obj.listPrices, `${path}.listPrices`, maxLevel, { min: 1 });
  for (let i = 1; i < listPrices.length; i++) {
    if (listPrices[i]! <= listPrices[i - 1]!) {
      throw new ConfigValidationError(`${path}.listPrices must be strictly increasing`);
    }
  }
  const maintenance = expectIntegerArray(obj.maintenance, `${path}.maintenance`, maxLevel, { min: 0 });
  const baseCap = expectIntegerArray(obj.baseCap, `${path}.baseCap`, maxLevel, { min: 0 });
  const laborSupply = expectIntegerArray(obj.laborSupply, `${path}.laborSupply`, maxLevel, { min: 0 });
  const laborNeed = expectIntegerArray(obj.laborNeed, `${path}.laborNeed`, maxLevel, { min: 0 });
  const goodsOutput = expectIntegerArray(obj.goodsOutput, `${path}.goodsOutput`, maxLevel, { min: 0 });
  const goodsNeed = expectIntegerArray(obj.goodsNeed, `${path}.goodsNeed`, maxLevel, { min: 0 });
  const demandBonus = expectIntegerArray(obj.demandBonus, `${path}.demandBonus`, maxLevel, { min: 0 });
  const votes = expectIntegerArray(obj.votes, `${path}.votes`, maxLevel, { min: 0 });
  const prestigePerYear = expectIntegerArray(obj.prestigePerYear, `${path}.prestigePerYear`, maxLevel, { min: 0 });
  const adjacencyEffect = expectIntegerArray(obj.adjacencyEffect, `${path}.adjacencyEffect`, maxLevel);

  let adjacencyTargetOnly: BuildingType | null = null;
  if (obj.adjacencyTargetOnly !== null) {
    adjacencyTargetOnly = expectOneOf(
      obj.adjacencyTargetOnly,
      VALID_BUILDING_TYPES,
      `${path}.adjacencyTargetOnly`,
    );
  }

  return {
    type,
    name,
    maxLevel,
    listPrices,
    maintenance,
    baseCap,
    laborSupply,
    laborNeed,
    goodsOutput,
    goodsNeed,
    demandBonus,
    votes,
    prestigePerYear,
    adjacencyEffect,
    adjacencyTargetOnly,
  };
}

export function validateConfig(raw: unknown): GameConfig {
  const root = expectRecord(raw, 'config');
  const schemaVersion = expectNonEmptyString(root.schemaVersion, 'schemaVersion');
  if (schemaVersion !== SUPPORTED_CONFIG_SCHEMA_VERSION) {
    throw new ConfigValidationError(
      `Unsupported schemaVersion "${schemaVersion}", expected "${SUPPORTED_CONFIG_SCHEMA_VERSION}"`,
    );
  }
  const configVersion = expectNonEmptyString(root.configVersion, 'configVersion');
  const gddVersion = expectNonEmptyString(root.gddVersion, 'gddVersion');

  const rulesRaw = expectRecord(root.rules, 'rules');
  const rules = {
    creditCheckMode: expectOneOf(
      rulesRaw.creditCheckMode,
      VALID_CREDIT_MODES,
      'rules.creditCheckMode',
    ),
    antitrustRevenueBasis: expectOneOf(
      rulesRaw.antitrustRevenueBasis,
      VALID_ANTITRUST_BASES,
      'rules.antitrustRevenueBasis',
    ),
    antitrustIncludeHubs: expectBoolean(
      rulesRaw.antitrustIncludeHubs,
      'rules.antitrustIncludeHubs',
    ),
  };

  const modulesRaw = expectRecord(root.modules, 'modules');
  const modules = {
    rolesEnabled: expectBoolean(modulesRaw.rolesEnabled, 'modules.rolesEnabled'),
    objectivesEnabled: expectBoolean(modulesRaw.objectivesEnabled, 'modules.objectivesEnabled'),
    politicsEnabled: expectBoolean(modulesRaw.politicsEnabled, 'modules.politicsEnabled'),
    insuranceEnabled: expectBoolean(modulesRaw.insuranceEnabled, 'modules.insuranceEnabled'),
    eventsEnabled: expectBoolean(modulesRaw.eventsEnabled, 'modules.eventsEnabled'),
  };

  const playersRaw = expectRecord(root.players, 'players');
  const minPlayers = expectInteger(playersRaw.minPlayers, 'players.minPlayers', { min: 2, max: 12 });
  const maxPlayers = expectInteger(playersRaw.maxPlayers, 'players.maxPlayers', { min: minPlayers, max: 12 });
  const minCreditScore = expectInteger(playersRaw.minCreditScore, 'players.minCreditScore', { min: 0 });
  const maxCreditScore = expectInteger(playersRaw.maxCreditScore, 'players.maxCreditScore', { min: minCreditScore });
  const initialCreditScore = expectInteger(playersRaw.initialCreditScore, 'players.initialCreditScore', {
    min: minCreditScore,
    max: maxCreditScore,
  });
  const players = {
    minPlayers,
    maxPlayers,
    initialCash: expectInteger(playersRaw.initialCash, 'players.initialCash', { min: 0 }),
    initialCreditScore,
    minCreditScore,
    maxCreditScore,
    apPerYear: expectInteger(playersRaw.apPerYear, 'players.apPerYear', { min: 1 }),
    defaultAutoFundLimit: expectInteger(playersRaw.defaultAutoFundLimit, 'players.defaultAutoFundLimit', { min: 0 }),
  };

  const yearsRaw = expectRecord(root.years, 'years');
  const years = {
    totalYears: expectInteger(yearsRaw.totalYears, 'years.totalYears', { min: 1 }),
    initialHeat: expectInteger(yearsRaw.initialHeat, 'years.initialHeat', { min: 0, max: 100 }),
    initialSharesPerTile: expectInteger(yearsRaw.initialSharesPerTile, 'years.initialSharesPerTile', { min: 1 }),
  };

  const auctionRaw = expectRecord(root.auction, 'auction');
  const auction = {
    minBidNumerator: expectInteger(auctionRaw.minBidNumerator, 'auction.minBidNumerator', { min: 1 }),
    minBidDenominator: expectInteger(auctionRaw.minBidDenominator, 'auction.minBidDenominator', { min: 1 }),
    allowDuplicatePrimaryPerPlayer: expectBoolean(
      auctionRaw.allowDuplicatePrimaryPerPlayer,
      'auction.allowDuplicatePrimaryPerPlayer',
    ),
    allowDuplicateBackupPerPlayer: expectBoolean(
      auctionRaw.allowDuplicateBackupPerPlayer,
      'auction.allowDuplicateBackupPerPlayer',
    ),
  };

  const constructionRaw = expectRecord(root.construction, 'construction');
  const construction = {
    bookLandAttractionStepNumerator: expectInteger(
      constructionRaw.bookLandAttractionStepNumerator,
      'construction.bookLandAttractionStepNumerator',
      { min: 1 },
    ),
    bookLandAttractionStepDenominator: expectInteger(
      constructionRaw.bookLandAttractionStepDenominator,
      'construction.bookLandAttractionStepDenominator',
      { min: 1 },
    ),
    bookBuildWeightNumerator: expectInteger(
      constructionRaw.bookBuildWeightNumerator,
      'construction.bookBuildWeightNumerator',
      { min: 1 },
    ),
    bookBuildWeightDenominator: expectInteger(
      constructionRaw.bookBuildWeightDenominator,
      'construction.bookBuildWeightDenominator',
      { min: 1 },
    ),
    shareIssuanceBookFloor: expectInteger(
      constructionRaw.shareIssuanceBookFloor,
      'construction.shareIssuanceBookFloor',
      { min: 1 },
    ),
    maxActionsPerTilePerYear: expectInteger(
      constructionRaw.maxActionsPerTilePerYear,
      'construction.maxActionsPerTilePerYear',
      { min: 1 },
    ),
    demolishApprovalThresholdNumerator: expectInteger(
      constructionRaw.demolishApprovalThresholdNumerator,
      'construction.demolishApprovalThresholdNumerator',
      { min: 0 },
    ),
    demolishApprovalThresholdDenominator: expectInteger(
      constructionRaw.demolishApprovalThresholdDenominator,
      'construction.demolishApprovalThresholdDenominator',
      { min: 1 },
    ),
  };

  const mapRaw = expectRecord(root.map, 'map');
  const tileCount = expectInteger(mapRaw.tileCount, 'map.tileCount', {
    min: REQUIRED_TILE_COUNT,
    max: REQUIRED_TILE_COUNT,
  });
  const attractionMin = expectInteger(mapRaw.attractionMin, 'map.attractionMin');
  const attractionMax = expectInteger(mapRaw.attractionMax, 'map.attractionMax', { min: attractionMin });
  const ownedHubAttractionBonus = expectInteger(mapRaw.ownedHubAttractionBonus, 'map.ownedHubAttractionBonus', {
    min: 0,
  });
  const hubBasePrice = expectInteger(mapRaw.hubBasePrice, 'map.hubBasePrice', { min: 1 });

  if (!Array.isArray(mapRaw.corners) || mapRaw.corners.length !== 4) {
    throw new ConfigValidationError('map.corners must contain exactly 4 corners');
  }
  const seenCornerIds = new Set<CornerId>();
  const corners: CornerConfig[] = mapRaw.corners.map((rawCorner, idx) => {
    const c = expectRecord(rawCorner, `map.corners[${idx}]`);
    const id = expectOneOf(c.id, VALID_CORNER_IDS, `map.corners[${idx}].id`);
    if (seenCornerIds.has(id)) {
      throw new ConfigValidationError(`Duplicate corner id "${id}"`);
    }
    seenCornerIds.add(id);
    const index = expectInteger(c.index, `map.corners[${idx}].index`, { min: 0, max: tileCount - 1 });
    const requiredIdx = REQUIRED_CORNERS[id];
    if (index !== requiredIdx) {
      throw new ConfigValidationError(
        `Corner "${id}" must be at tile index ${requiredIdx}, got ${index}`,
      );
    }
    return {
      index,
      id,
      name: expectNonEmptyString(c.name, `map.corners[${idx}].name`),
    };
  });

  if (!Array.isArray(mapRaw.districts) || mapRaw.districts.length !== 4) {
    throw new ConfigValidationError('map.districts must contain exactly 4 districts');
  }
  const seenDistrictIds = new Set<DistrictId>();
  const districts: DistrictConfig[] = mapRaw.districts.map((rawDist, idx) => {
    const d = expectRecord(rawDist, `map.districts[${idx}]`);
    const id = expectOneOf(d.id, VALID_DISTRICT_IDS, `map.districts[${idx}].id`);
    if (seenDistrictIds.has(id)) {
      throw new ConfigValidationError(`Duplicate district id "${id}"`);
    }
    seenDistrictIds.add(id);
    const expectedLayout = REQUIRED_DISTRICT_LAYOUT[id];
    if (
      !Array.isArray(d.buildableTiles) ||
      d.buildableTiles.length !== expectedLayout.buildableTiles.length
    ) {
      throw new ConfigValidationError(
        `map.districts[${idx}].buildableTiles for ${id} must contain exactly ${expectedLayout.buildableTiles.length} tiles`,
      );
    }
    const buildableTiles = d.buildableTiles.map((t, tIdx) =>
      expectInteger(t, `map.districts[${idx}].buildableTiles[${tIdx}]`, {
        min: 0,
        max: tileCount - 1,
      }),
    );
    const sortedActual = [...buildableTiles].sort((a, b) => a - b);
    for (let i = 0; i < expectedLayout.buildableTiles.length; i++) {
      if (sortedActual[i] !== expectedLayout.buildableTiles[i]) {
        throw new ConfigValidationError(
          `District ${id} buildableTiles must be [${expectedLayout.buildableTiles.join(', ')}], got [${sortedActual.join(', ')}]`,
        );
      }
    }
    const hubTile = expectInteger(d.hubTile, `map.districts[${idx}].hubTile`, {
      min: 0,
      max: tileCount - 1,
    });
    if (hubTile !== expectedLayout.hubTile) {
      throw new ConfigValidationError(
        `District ${id} hubTile must be at tile index ${expectedLayout.hubTile}, got ${hubTile}`,
      );
    }
    const year0Draftable = expectBoolean(d.year0Draftable, `map.districts[${idx}].year0Draftable`);
    const expectedDraftable = id === 'Q1' || id === 'Q2';
    if (year0Draftable !== expectedDraftable) {
      throw new ConfigValidationError(
        `District ${id} year0Draftable must be ${String(expectedDraftable)} under v2.2.1 rules`,
      );
    }
    return {
      id,
      name: expectNonEmptyString(d.name, `map.districts[${idx}].name`),
      buildableTiles,
      hubTile,
      landBasePrice: expectInteger(d.landBasePrice, `map.districts[${idx}].landBasePrice`, { min: 1 }),
      kNumerator: expectInteger(d.kNumerator, `map.districts[${idx}].kNumerator`, { min: 1 }),
      kDenominator: expectInteger(d.kDenominator, `map.districts[${idx}].kDenominator`, { min: 1 }),
      npcDemand: expectInteger(d.npcDemand, `map.districts[${idx}].npcDemand`, { min: 0 }),
      npcLabor: expectInteger(d.npcLabor, `map.districts[${idx}].npcLabor`, { min: 0 }),
      npcGoodsSupply: expectInteger(d.npcGoodsSupply, `map.districts[${idx}].npcGoodsSupply`, { min: 0 }),
      npcGoodsDemand: expectInteger(d.npcGoodsDemand, `map.districts[${idx}].npcGoodsDemand`, { min: 0 }),
      year0Draftable,
    };
  });

  // Validate complete partition of [0, tileCount - 1] with zero overlap or missing tiles.
  const seenTileIndices = new Set<number>();
  const registerTileIndex = (idx: number, source: string): void => {
    if (seenTileIndices.has(idx)) {
      throw new ConfigValidationError(`Duplicate tile index ${idx} in ${source}`);
    }
    seenTileIndices.add(idx);
  };
  for (const corner of corners) {
    registerTileIndex(corner.index, `corner ${corner.id}`);
  }
  for (const dist of districts) {
    registerTileIndex(dist.hubTile, `district ${dist.id} hub`);
    for (const tileIdx of dist.buildableTiles) {
      registerTileIndex(tileIdx, `district ${dist.id} buildable`);
    }
  }
  if (seenTileIndices.size !== tileCount) {
    throw new ConfigValidationError(
      `Map tiles must cover all ${tileCount} indices exactly, covered ${seenTileIndices.size}`,
    );
  }

  const buildingsRaw = expectRecord(root.buildings, 'buildings');
  const buildings: Record<BuildingType, BuildingConfig> = {
    R: validateBuildingConfig(buildingsRaw.R, 'R'),
    I: validateBuildingConfig(buildingsRaw.I, 'I'),
    C: validateBuildingConfig(buildingsRaw.C, 'C'),
    P: validateBuildingConfig(buildingsRaw.P, 'P'),
  };

  // Per GDD 3.2: verify exact integer Book divisibility across all configured land prices,
  // attraction bounds, and building list prices (never rely on float floor).
  const bookOpts = {
    attractionStepNum: construction.bookLandAttractionStepNumerator,
    attractionStepDen: construction.bookLandAttractionStepDenominator,
    buildWeightNum: construction.bookBuildWeightNumerator,
    buildWeightDen: construction.bookBuildWeightDenominator,
  };
  const allLandPrices = new Set<number>([hubBasePrice, ...districts.map((d) => d.landBasePrice)]);
  const allListPrices = new Set<number>([0]);
  for (const bType of VALID_BUILDING_TYPES) {
    for (const price of buildings[bType].listPrices) {
      allListPrices.add(price);
    }
  }
  for (const landPrice of allLandPrices) {
    for (let a = attractionMin; a <= attractionMax; a++) {
      for (const buildPrice of allListPrices) {
        try {
          computeBookValue(landPrice, a, buildPrice, bookOpts);
        } catch (err) {
          throw new ConfigValidationError(
            `Book divisibility check failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
  }

  // Ensure enough Year 0 draftable tiles exist for maxPlayers.
  const draftableCount = districts
    .filter((d) => d.year0Draftable)
    .reduce((acc, d) => acc + d.buildableTiles.length, 0);
  if (draftableCount < players.maxPlayers) {
    throw new ConfigValidationError(
      `Not enough Year 0 draftable tiles (${draftableCount}) for maxPlayers (${players.maxPlayers})`,
    );
  }

  return {
    schemaVersion,
    configVersion,
    gddVersion,
    rules,
    modules,
    players,
    years,
    auction,
    construction,
    map: {
      tileCount,
      attractionMin,
      attractionMax,
      ownedHubAttractionBonus,
      hubBasePrice,
      corners,
      districts,
    },
    buildings,
  };
}

export const DEFAULT_CONFIG: GameConfig = validateConfig(defaultConfigJson);
