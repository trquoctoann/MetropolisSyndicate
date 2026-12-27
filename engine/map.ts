import { computeBookValue } from './math.ts';
import type { DistrictConfig, DistrictId, GameConfig, TileState } from './types.ts';

export function buildInitialTiles(config: GameConfig): readonly TileState[] {
  const tiles: (TileState | undefined)[] = new Array(config.map.tileCount);

  for (const corner of config.map.corners) {
    tiles[corner.index] = {
      index: corner.index,
      kind: 'corner',
      district: null,
      cornerId: corner.id,
      name: corner.name,
      basePrice: 0,
      shares: {},
      bankShares: 0,
      totalShares: 0,
      ownerCEO: null,
      actingCEO: null,
      ceoDelegation: null,
      buildContractLockedUntilStep2: false,
      acquiredYear: null,
      building: null,
      hubProfitHistory: [],
      attraction: 0,
      constructionActionYear: null,
      securityUntilYear: null,
      strikeImmuneUntilYear: null,
    };
  }

  for (const district of config.map.districts) {
    tiles[district.hubTile] = {
      index: district.hubTile,
      kind: 'hub',
      district: district.id,
      cornerId: null,
      name: `Ga ${district.id}`,
      basePrice: config.map.hubBasePrice,
      shares: {},
      bankShares: 0,
      totalShares: 0,
      ownerCEO: null,
      actingCEO: null,
      ceoDelegation: null,
      buildContractLockedUntilStep2: false,
      acquiredYear: null,
      building: null,
      hubProfitHistory: [],
      attraction: 0,
      constructionActionYear: null,
      securityUntilYear: null,
      strikeImmuneUntilYear: null,
    };

    for (const tileIdx of district.buildableTiles) {
      tiles[tileIdx] = {
        index: tileIdx,
        kind: 'buildable',
        district: district.id,
        cornerId: null,
        name: `${district.id}-${tileIdx}`,
        basePrice: district.landBasePrice,
        shares: {},
        bankShares: 0,
        totalShares: 0,
        ownerCEO: null,
        actingCEO: null,
        ceoDelegation: null,
        buildContractLockedUntilStep2: false,
        acquiredYear: null,
        building: null,
        hubProfitHistory: [],
        attraction: 0,
        constructionActionYear: null,
        securityUntilYear: null,
        strikeImmuneUntilYear: null,
      };
    }
  }

  return tiles.map((tile, idx) => {
    if (!tile) {
      throw new Error(`Missing tile definition for index ${idx}`);
    }
    return tile;
  });
}

export function getDistrictConfig(
  config: GameConfig,
  districtId: DistrictId,
): DistrictConfig {
  const found = config.map.districts.find((d) => d.id === districtId);
  if (!found) {
    throw new RangeError(`Unknown district: ${districtId}`);
  }
  return found;
}

/**
 * Immediate non-corner ring neighbors of a tile per GDD Section 2:
 * Only immediate neighbors count. Never skip a corner or hub.
 */
export function getAdjacentTileIndices(
  tiles: readonly TileState[],
  tileIndex: number,
): readonly number[] {
  const tile = tiles[tileIndex];
  if (!tile || tile.kind === 'corner') {
    return [];
  }
  const n = tiles.length;
  const left = (tileIndex - 1 + n) % n;
  const right = (tileIndex + 1) % n;
  const result: number[] = [];
  if (tiles[left]?.kind !== 'corner') {
    result.push(left);
  }
  if (tiles[right]?.kind !== 'corner') {
    result.push(right);
  }
  return result;
}

export function isTileOwned(tile: TileState): boolean {
  return tile.totalShares > 0;
}

export function isYear0DraftableTile(tile: TileState, config: GameConfig): boolean {
  if (tile.kind !== 'buildable' || tile.district === null) {
    return false;
  }
  const district = getDistrictConfig(config, tile.district);
  return district.year0Draftable;
}

/**
 * Compute Attraction A for a tile from current adjacent tiles per GDD Section 2:
 * - Sum of immediate non-corner neighbor effects, clamped to [attractionMin, attractionMax] ([-5, +8]).
 * - Owned hub grants +2 (counted at most once).
 * - R gives +1 only if receiving tile has building C.
 * - I gives -2/-3/-4; P gives +2/+3; C gives 0.
 */
export function computeTileAttraction(
  tiles: readonly TileState[],
  tileIndex: number,
  config: GameConfig,
): number {
  const target = tiles[tileIndex];
  if (!target || target.kind === 'corner') {
    return 0;
  }

  const neighbors = getAdjacentTileIndices(tiles, tileIndex);
  let total = 0;
  let hubBonusApplied = false;

  for (const neighborIdx of neighbors) {
    const neighbor = tiles[neighborIdx];
    if (!neighbor) continue;

    if (neighbor.kind === 'hub') {
      if (isTileOwned(neighbor) && !hubBonusApplied) {
        total += config.map.ownedHubAttractionBonus;
        hubBonusApplied = true;
      }
      continue;
    }

    if (neighbor.building !== null) {
      const bCfg = config.buildings[neighbor.building.type];
      const effect = bCfg.adjacencyEffect[neighbor.building.level - 1] ?? 0;
      if (bCfg.adjacencyTargetOnly === null) {
        total += effect;
      } else if (target.building !== null && target.building.type === bCfg.adjacencyTargetOnly) {
        total += effect;
      }
    }
  }

  return Math.max(config.map.attractionMin, Math.min(config.map.attractionMax, total));
}

export function recomputeAllAttractions(
  tiles: readonly TileState[],
  config: GameConfig,
): readonly TileState[] {
  return tiles.map((tile) => {
    const attraction = computeTileAttraction(tiles, tile.index, config);
    if (attraction === tile.attraction) {
      return tile;
    }
    return { ...tile, attraction };
  });
}

export function computeTileBookValue(
  tile: TileState,
  config: GameConfig,
  overrideAttraction?: number,
): number {
  if (tile.kind === 'corner') {
    return 0;
  }
  const attraction = overrideAttraction ?? tile.attraction;
  const currentBuildListPrice = tile.building?.cumulativeListCost ?? 0;
  return computeBookValue(tile.basePrice, attraction, currentBuildListPrice, {
    attractionStepNum: config.construction.bookLandAttractionStepNumerator,
    attractionStepDen: config.construction.bookLandAttractionStepDenominator,
    buildWeightNum: config.construction.bookBuildWeightNumerator,
    buildWeightDen: config.construction.bookBuildWeightDenominator,
  });
}
