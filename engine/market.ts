import { resolveCovertStep3 } from './covert.ts';
import { getActiveEvent, resolveEffectiveMarketModifiers } from './events.ts';
import { isTileOwned, recomputeAllAttractions } from './map.ts';
import {
  addRational,
  allocateHamiltonBigInt,
  ceilRatio,
  ceilRational,
  compareRational,
  divRational,
  floorRatio,
  floorRational,
  maxRational,
  minRational,
  mulRational,
  rational,
  scaleRationalsToBigIntWeights,
  subRational,
  toSafeNumber,
} from './math.ts';
import { getOwnValue, getPlayerShares } from './shares.ts';
import {
  appendLedger,
  resolveBoundConfig,
  updatePlayer,
  updateTile,
} from './state.ts';
import type {
  AntitrustAssessment,
  AntitrustRevenueBasis,
  CommandResult,
  DistrictId,
  DistrictMarketReport,
  GameConfig,
  GameState,
  LedgerEntry,
  MarketModifiers,
  MarketSettlementReport,
  PlayerAntitrustStatus,
  PlayerId,
  Rational,
  SupplyContractDeliveryReport,
  TileMarketReport,
  TileState,
} from './types.ts';

export type { MarketModifiers } from './types.ts';

const ZERO = rational(0n, 1n);
const ONE = rational(1n, 1n);

function detachRational(r: Rational): Rational {
  return Object.freeze({ n: r.n, d: r.d });
}

const DISTRICTS_CANONICAL: readonly DistrictId[] = ['Q1', 'Q2', 'Q3', 'Q4'];
const HAMILTON_BANK_KEY = 'BANK';
const HAMILTON_PLAYER_PREFIX = 'P:';

const PUBLIC_SERVICE_ANNUAL_PAYOUT = 200;

export interface AntitrustOptions {
  readonly revenueBasis?: AntitrustRevenueBasis;
  readonly includeHubs?: boolean;
}

interface ShareAllocationResult {
  readonly playerAmounts: Readonly<Record<PlayerId, number>>;
  readonly bankAmount: number;
}

/**
 * Allocates an integer total (positive or negative) across all shareholders of a tile
 * using Hamilton with disjoint keys (P:<playerId> vs BANK) and player tieOrder tie-breaking.
 */
function allocateAcrossShareholders(
  total: number,
  tile: TileState,
  tieOrder: readonly PlayerId[],
): ShareAllocationResult {
  if (total === 0 || tile.totalShares <= 0) {
    return { playerAmounts: {}, bankAmount: 0 };
  }

  const items: Array<{ key: string; weight: bigint; priorityRank: number }> = [];
  for (const [playerId, shares] of Object.entries(tile.shares)) {
    if (shares <= 0) continue;
    const rank = tieOrder.indexOf(playerId);
    items.push({
      key: `${HAMILTON_PLAYER_PREFIX}${playerId}`,
      weight: BigInt(shares),
      priorityRank: rank >= 0 ? rank : Number.MAX_SAFE_INTEGER - 1,
    });
  }
  if (tile.bankShares > 0) {
    items.push({
      key: HAMILTON_BANK_KEY,
      weight: BigInt(tile.bankShares),
      priorityRank: Number.MAX_SAFE_INTEGER,
    });
  }

  const raw = allocateHamiltonBigInt(BigInt(total), items);
  const playerAmounts: Record<PlayerId, number> = {};
  let bankAmount = 0;

  for (const [key, amount] of raw.entries()) {
    const val = toSafeNumber(amount, `shareAllocation(${key})`);
    if (key === HAMILTON_BANK_KEY) {
      bankAmount = val;
    } else if (key.startsWith(HAMILTON_PLAYER_PREFIX) && val !== 0) {
      playerAmounts[key.slice(HAMILTON_PLAYER_PREFIX.length)] = val;
    }
  }

  return { playerAmounts, bankAmount };
}

/**
 * Pure exact-rational Hamilton split using Rational weights scaled to exact common-denominator bigints.
 */
function allocateIntegerByRationalWeights<K extends string | number>(
  total: number,
  entries: readonly { readonly key: K; readonly weight: Rational; readonly priorityRank: number }[],
): Map<K, number> {
  const out = new Map<K, number>();
  for (const entry of entries) {
    out.set(entry.key, 0);
  }
  if (total === 0 || entries.length === 0) {
    return out;
  }

  const positiveEntries = entries.filter((e) => e.weight.n > 0n);
  if (positiveEntries.length === 0) {
    throw new Error(`Cannot allocate non-zero total ${total} across zero Rational weights`);
  }

  const scaledWeights = scaleRationalsToBigIntWeights(positiveEntries.map((e) => e.weight));
  const raw = allocateHamiltonBigInt(
    BigInt(total),
    positiveEntries.map((e, idx) => ({
      key: e.key,
      weight: scaledWeights[idx]!,
      priorityRank: e.priorityRank,
    })),
  );

  for (const [k, v] of raw.entries()) {
    out.set(k, toSafeNumber(v, `rationalHamilton(${String(k)})`));
  }
  return out;
}

/**
 * Evaluates antitrust eligibility (revenue share >= 35% exact OR >= 5/6 district plots owned > 50%)
 * under the requested revenueBasis ('pre_fee' | 'post_fee') and hub inclusion flag.
 * Toggling includeHubs is completely independent of whether hubs are active on the board.
 */
export function evaluateAntitrustEligibility(
  tiles: readonly TileState[],
  tileReports: Readonly<Record<number, TileMarketReport>>,
  playerOrder: readonly PlayerId[],
  config: GameConfig,
  options?: AntitrustOptions,
): AntitrustAssessment {
  const revenueBasis = options?.revenueBasis ?? config.rules.antitrustRevenueBasis;
  const includeHubs = options?.includeHubs ?? config.rules.antitrustIncludeHubs;
  const thresholdNum = BigInt(config.market.antitrustRevenueThresholdNumerator);
  const thresholdDen = BigInt(config.market.antitrustRevenueThresholdDenominator);
  const requiredPlots = config.market.antitrustDistrictControlPlots;

  let totalCityRevenue = 0;
  const tileAntitrustRev = new Map<number, number>();

  for (const tile of tiles) {
    const report = tileReports[tile.index];
    if (!report) continue;
    let rev = 0;
    if (tile.kind === 'buildable' && tile.building !== null) {
      if (tile.building.type === 'R') {
        rev = report.preFeeRevenue;
      } else if (tile.building.type === 'I') {
        rev = revenueBasis === 'post_fee' ? report.postFeeRevenue : report.preFeeRevenue;
      } else if (tile.building.type === 'C') {
        rev = revenueBasis === 'post_fee' ? report.postFeeRevenue : report.preFeeRevenue;
      }
    } else if (tile.kind === 'hub' && isTileOwned(tile)) {
      rev = includeHubs ? report.postFeeRevenue : 0;
    }
    if (rev > 0) {
      tileAntitrustRev.set(tile.index, rev);
      totalCityRevenue += rev;
    }
  }

  const players: Record<PlayerId, PlayerAntitrustStatus> = {};
  const totalBig = BigInt(totalCityRevenue);

  for (const playerId of playerOrder) {
    let ownedRevenue = ZERO;
    for (const [tileIdx, rev] of tileAntitrustRev.entries()) {
      const tile = tiles[tileIdx]!;
      if (tile.totalShares <= 0) continue;
      const shares = getPlayerShares(tile, playerId);
      if (shares <= 0) continue;
      ownedRevenue = addRational(
        ownedRevenue,
        rational(BigInt(rev) * BigInt(shares), BigInt(tile.totalShares)),
      );
    }

    const revenueShare =
      totalCityRevenue > 0 ? divRational(ownedRevenue, rational(totalBig, 1n)) : ZERO;

    // Exact unrounded comparison: thresholdDen * owned.n >= thresholdNum * totalCityRevenue * owned.d
    const qualifiesByRevenue =
      totalCityRevenue > 0 &&
      thresholdDen * ownedRevenue.n >= thresholdNum * totalBig * ownedRevenue.d;

    // District 5/6 control check: strictly > 50% ownership on at least 5 of 6 buildable plots.
    // Hired management confers no ownership; hubs are excluded.
    const controlledDistricts: DistrictId[] = [];
    for (const districtCfg of config.map.districts) {
      let ownedMajorityCount = 0;
      for (const plotIdx of districtCfg.buildableTiles) {
        const plot = tiles[plotIdx]!;
        if (plot.totalShares <= 0) continue;
        const shares = getPlayerShares(plot, playerId);
        if (2n * BigInt(shares) > BigInt(plot.totalShares)) {
          ownedMajorityCount++;
        }
      }
      if (ownedMajorityCount >= requiredPlots) {
        controlledDistricts.push(districtCfg.id);
      }
    }

    const qualifiesByDistrictControl = controlledDistricts.length > 0;
    players[playerId] = {
      playerId,
      ownedRevenue: detachRational(ownedRevenue),
      totalCityRevenue,
      revenueShare: detachRational(revenueShare),
      qualifiesByRevenue,
      controlledDistricts,
      qualifiesByDistrictControl,
      qualifies: qualifiesByRevenue || qualifiesByDistrictControl,
    };
  }

  return {
    revenueBasis,
    includeHubs,
    totalCityRevenue,
    players,
  };
}

/**
 * Pure, side-effect-free four-district market, administration, profit allocation,
 * park Prestige, and antitrust calculation shared by settleMarket, settleYear, and previewActions.
 */
export function resolveMarket(
  state: GameState,
  providedConfig?: GameConfig,
  modifiers?: MarketModifiers,
): MarketSettlementReport {
  const resolvedCfg = resolveBoundConfig(state, providedConfig);
  if (!resolvedCfg.ok) {
    throw new Error(`[${resolvedCfg.code}] ${resolvedCfg.message}`);
  }
  const config = resolvedCfg.config;
  const macro = config.macro[state.macroState];
  const mCfg = config.market;
  const tiles = recomputeAllAttractions(state.tiles, config);
  const activeEvent = getActiveEvent(state, config);
  const effectiveModifiers = resolveEffectiveMarketModifiers(
    { ...state, tiles },
    config,
    modifiers,
  );

  const hubSurplusShare = rational(
    mCfg.hubSurplusShareNumerator,
    mCfg.hubSurplusShareDenominator,
  );

  // Organize tiles by district in canonical Q1..Q4 order.
  interface DistrictWork {
    readonly districtId: DistrictId;
    readonly hubTileIndex: number;
    readonly hubActive: boolean;
    readonly rTiles: TileState[];
    readonly iTiles: TileState[];
    readonly cTiles: TileState[];
    readonly pTiles: TileState[];
    laborSupply: Rational;
    laborDemand: Rational;
    laborLocalFulfilled: Rational;
    laborSurplus: Rational;
    laborShortage: Rational;
    laborOffer: Rational;
    laborImportNeed: Rational;
    laborImported: Rational;
    laborFactor: Rational;
    factoryProduction: Rational;
    storeDemand: Rational;
    localFactoryToStores: Rational;
    goodsOffer: Rational;
    goodsImportNeed: Rational;
    goodsExported: Rational;
    goodsImported: Rational;
    npcGoodsToStores: Rational;
    npcGoodsBoughtFromFactories: Rational;
    goodsFactor: Rational;
    sellThrough: Rational;
    purchasingPower: number;
    totalSpotFeesCollected: number;
    spotFeesToLocalFactories: number;
    spotFeesToImports: number;
    spotFeesToNpcBudget: number;
    importTransportFeeTotal: number;
    receivingHubTransportFee: number;
    sendingHubsTransportPool: number;
    exportingFactoriesPool: number;
    districtRICPostFeeRevenue: number;
    hubBaseFee: number;
    hubTransportFeeReceived: number;
    hubTotalRevenue: number;
  }

  const districtWorkMap = new Map<DistrictId, DistrictWork>();

  for (const districtId of DISTRICTS_CANONICAL) {
    const dCfg = config.map.districts.find((d) => d.id === districtId)!;
    const hubTile = tiles[dCfg.hubTile]!;
    const hubActive = isTileOwned(hubTile);

    const rTiles: TileState[] = [];
    const iTiles: TileState[] = [];
    const cTiles: TileState[] = [];
    const pTiles: TileState[] = [];

    const sortedBuildable = [...dCfg.buildableTiles].sort((a, b) => a - b);
    for (const idx of sortedBuildable) {
      const tile = tiles[idx]!;
      if (tile.building === null) continue;
      if (tile.building.type === 'R') rTiles.push(tile);
      else if (tile.building.type === 'I') iTiles.push(tile);
      else if (tile.building.type === 'C') cTiles.push(tile);
      else if (tile.building.type === 'P') pTiles.push(tile);
    }

    const npcLabor = effectiveModifiers?.overrideNpcLabor ?? dCfg.npcLabor;
    let laborSupBig = BigInt(npcLabor);
    for (const r of rTiles) {
      laborSupBig += BigInt(config.buildings.R.laborSupply[r.building!.level - 1]!);
    }
    let laborDemBig = 0n;
    for (const i of iTiles) {
      laborDemBig += BigInt(config.buildings.I.laborNeed[i.building!.level - 1]!);
    }

    const laborSupply = rational(laborSupBig, 1n);
    const laborDemand = rational(laborDemBig, 1n);
    const laborLocalFulfilled = minRational(laborSupply, laborDemand);
    const laborSurplus = maxRational(ZERO, subRational(laborSupply, laborDemand));
    const laborShortage = maxRational(ZERO, subRational(laborDemand, laborSupply));
    const laborOffer = hubActive ? mulRational(laborSurplus, hubSurplusShare) : ZERO;
    const laborImportNeed = hubActive ? laborShortage : ZERO;

    districtWorkMap.set(districtId, {
      districtId,
      hubTileIndex: dCfg.hubTile,
      hubActive,
      rTiles,
      iTiles,
      cTiles,
      pTiles,
      laborSupply,
      laborDemand,
      laborLocalFulfilled,
      laborSurplus,
      laborShortage,
      laborOffer,
      laborImportNeed,
      laborImported: ZERO,
      laborFactor: ONE,
      factoryProduction: ZERO,
      storeDemand: ZERO,
      localFactoryToStores: ZERO,
      goodsOffer: ZERO,
      goodsImportNeed: ZERO,
      goodsExported: ZERO,
      goodsImported: ZERO,
      npcGoodsToStores: ZERO,
      npcGoodsBoughtFromFactories: ZERO,
      goodsFactor: ONE,
      sellThrough: ZERO,
      purchasingPower: 0,
      totalSpotFeesCollected: 0,
      spotFeesToLocalFactories: 0,
      spotFeesToImports: 0,
      spotFeesToNpcBudget: 0,
      importTransportFeeTotal: 0,
      receivingHubTransportFee: 0,
      sendingHubsTransportPool: 0,
      exportingFactoriesPool: 0,
      districtRICPostFeeRevenue: 0,
      hubBaseFee: 0,
      hubTransportFeeReceived: 0,
      hubTotalRevenue: 0,
    });
  }

  // Step 4.1.1: Inter-district labor transport via active hubs.
  let totalLaborOffer = ZERO;
  let totalLaborNeed = ZERO;
  for (const d of districtWorkMap.values()) {
    totalLaborOffer = addRational(totalLaborOffer, d.laborOffer);
    totalLaborNeed = addRational(totalLaborNeed, d.laborImportNeed);
  }
  const totalLaborTransferred = minRational(totalLaborOffer, totalLaborNeed);

  for (const d of districtWorkMap.values()) {
    if (d.laborImportNeed.n > 0n && totalLaborTransferred.n > 0n) {
      d.laborImported = mulRational(
        totalLaborTransferred,
        divRational(d.laborImportNeed, totalLaborNeed),
      );
    }
    const fulfilled = addRational(d.laborLocalFulfilled, d.laborImported);
    d.laborFactor =
      d.laborDemand.n === 0n ? ONE : minRational(ONE, divRational(fulfilled, d.laborDemand));
  }

  // Step 4.1.2: Factory production, priority supply contracts BEFORE spot market, then local/import/NPC spot allocation.
  const factoryProdByTile = new Map<number, Rational>();
  const remainingFactorySupply = new Map<number, Rational>();
  const factoryContractDelivered = new Map<number, Rational>();
  const factoryLocalDeliveredByTile = new Map<number, Rational>();
  const factoryExportedByTile = new Map<number, Rational>();
  const factorySellThroughByTile = new Map<number, Rational>();

  const storeNeedByTile = new Map<number, Rational>();
  const remainingStoreDemand = new Map<number, Rational>();
  const storeContractDelivered = new Map<number, Rational>();
  const storeGoodsFactorByTile = new Map<number, Rational>();
  const storeSpotFractionByTile = new Map<number, Rational>();
  const tileSupplyContractNetCash = new Map<number, number>();
  const supplyContractDeliveries: SupplyContractDeliveryReport[] = [];

  for (const d of districtWorkMap.values()) {
    let prodSum = ZERO;
    for (const iTile of d.iTiles) {
      const outBase = config.buildings.I.goodsOutput[iTile.building!.level - 1]!;
      const prod = mulRational(rational(outBase, 1), d.laborFactor);
      factoryProdByTile.set(iTile.index, prod);
      remainingFactorySupply.set(iTile.index, prod);
      factoryContractDelivered.set(iTile.index, ZERO);
      prodSum = addRational(prodSum, prod);
    }
    d.factoryProduction = prodSum;

    let storeDemInt = 0;
    for (const cTile of d.cTiles) {
      const need = config.buildings.C.goodsNeed[cTile.building!.level - 1]!;
      storeNeedByTile.set(cTile.index, rational(need, 1));
      remainingStoreDemand.set(cTile.index, rational(need, 1));
      storeContractDelivered.set(cTile.index, ZERO);
      storeDemInt += need;
    }
    d.storeDemand = rational(storeDemInt, 1);
  }

  // Priority supply contracts resolved strictly before spot market in deterministic signing order (GDD 4.1.2 & 4.1.5).
  const activeSupplyContracts = state.supplyContracts
    .filter(
      (c) => c.status === 'active' && c.startYear <= state.year && c.endYear >= state.year,
    )
    .sort((a, b) =>
      a.startYear !== b.startYear
        ? a.startYear - b.startYear
        : a.signedOrder !== b.signedOrder
          ? a.signedOrder - b.signedOrder
          : a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : 0,
    );

  for (const sc of activeSupplyContracts) {
    const supTile = tiles[sc.supplierTileIndex];
    const recTile = tiles[sc.recipientTileIndex];
    const supAlive = supTile !== undefined && supTile.kind === 'buildable' && supTile.building?.type === 'I';
    const recAlive = recTile !== undefined && recTile.kind === 'buildable' && recTile.building?.type === 'C';
    const crossDistrict =
      supTile !== undefined && recTile !== undefined && supTile.district !== recTile.district;
    const hubsConnected =
      !crossDistrict ||
      (supTile?.district != null &&
        recTile?.district != null &&
        districtWorkMap.get(supTile.district)!.hubActive &&
        districtWorkMap.get(recTile.district)!.hubActive);
    const contractedQty = rational(sc.quantity, 1);

    let delivered = ZERO;
    let shortfall = ZERO;
    let grossPayment = 0;
    let shortfallPenalty = 0;

    if (!recAlive) {
      // Recipient store no longer stands; no delivery or seller penalty.
      delivered = ZERO;
      shortfall = ZERO;
    } else if (!supAlive || !hubsConnected) {
      // Supplier factory demolished or cross-district hub link unavailable: full shortfall.
      delivered = ZERO;
      shortfall = contractedQty;
      shortfallPenalty =
        sc.shortfallPenaltyPerUnit > 0
          ? toSafeNumber(
              ceilRational(mulRational(shortfall, rational(sc.shortfallPenaltyPerUnit, 1))),
              `supplyPenalty(${sc.id})`,
            )
          : 0;
    } else {
      const availSup = remainingFactorySupply.get(sc.supplierTileIndex) ?? ZERO;
      const availDem = remainingStoreDemand.get(sc.recipientTileIndex) ?? ZERO;
      const targetQty = minRational(contractedQty, availDem);
      delivered = minRational(targetQty, availSup);

      remainingFactorySupply.set(sc.supplierTileIndex, subRational(availSup, delivered));
      remainingStoreDemand.set(sc.recipientTileIndex, subRational(availDem, delivered));
      factoryContractDelivered.set(
        sc.supplierTileIndex,
        addRational(factoryContractDelivered.get(sc.supplierTileIndex) ?? ZERO, delivered),
      );
      storeContractDelivered.set(
        sc.recipientTileIndex,
        addRational(storeContractDelivered.get(sc.recipientTileIndex) ?? ZERO, delivered),
      );

      shortfall = maxRational(ZERO, subRational(targetQty, delivered));
      if (delivered.n > 0n && sc.annualPrice > 0) {
        grossPayment = toSafeNumber(
          floorRational(mulRational(rational(sc.annualPrice, 1), divRational(delivered, contractedQty))),
          `supplyPayment(${sc.id})`,
        );
      }
      if (shortfall.n > 0n && sc.shortfallPenaltyPerUnit > 0) {
        shortfallPenalty = toSafeNumber(
          ceilRational(mulRational(shortfall, rational(sc.shortfallPenaltyPerUnit, 1))),
          `supplyPenalty(${sc.id})`,
        );
      }
    }

    const netTransfer = grossPayment - shortfallPenalty;
    if (netTransfer !== 0) {
      tileSupplyContractNetCash.set(
        sc.supplierTileIndex,
        (tileSupplyContractNetCash.get(sc.supplierTileIndex) ?? 0) + netTransfer,
      );
      tileSupplyContractNetCash.set(
        sc.recipientTileIndex,
        (tileSupplyContractNetCash.get(sc.recipientTileIndex) ?? 0) - netTransfer,
      );
    }

    supplyContractDeliveries.push({
      contractId: sc.id,
      supplierTileIndex: sc.supplierTileIndex,
      recipientTileIndex: sc.recipientTileIndex,
      contractedQty: sc.quantity,
      deliveredQty: detachRational(delivered),
      shortfallQty: detachRational(shortfall),
      grossPayment,
      shortfallPenalty,
      netTransfer,
      crossDistrict,
      hubsConnected,
    });
  }

  // Step 4.1.3: Spot market allocation strictly on remaining factory supply and remaining store demand.
  const remProdByDistrict = new Map<DistrictId, Rational>();
  const remStoreDemByDistrict = new Map<DistrictId, Rational>();
  let totalGoodsOffer = ZERO;
  let totalGoodsNeed = ZERO;

  for (const d of districtWorkMap.values()) {
    let remProdSum = ZERO;
    for (const iTile of d.iTiles) {
      remProdSum = addRational(remProdSum, remainingFactorySupply.get(iTile.index) ?? ZERO);
    }
    let remDemSum = ZERO;
    for (const cTile of d.cTiles) {
      remDemSum = addRational(remDemSum, remainingStoreDemand.get(cTile.index) ?? ZERO);
    }
    remProdByDistrict.set(d.districtId, remProdSum);
    remStoreDemByDistrict.set(d.districtId, remDemSum);

    d.localFactoryToStores = minRational(remProdSum, remDemSum);
    for (const iTile of d.iTiles) {
      const remSup = remainingFactorySupply.get(iTile.index) ?? ZERO;
      const localDel =
        remProdSum.n > 0n
          ? mulRational(d.localFactoryToStores, divRational(remSup, remProdSum))
          : ZERO;
      factoryLocalDeliveredByTile.set(iTile.index, localDel);
    }

    const remSurplus = subRational(remProdSum, d.localFactoryToStores);
    const remShortage = subRational(remDemSum, d.localFactoryToStores);

    d.goodsOffer = d.hubActive ? mulRational(remSurplus, hubSurplusShare) : ZERO;
    d.goodsImportNeed = d.hubActive ? remShortage : ZERO;

    totalGoodsOffer = addRational(totalGoodsOffer, d.goodsOffer);
    totalGoodsNeed = addRational(totalGoodsNeed, d.goodsImportNeed);
  }

  const totalGoodsTransferred = minRational(totalGoodsOffer, totalGoodsNeed);

  for (const d of districtWorkMap.values()) {
    const dCfg = config.map.districts.find((cfg) => cfg.id === d.districtId)!;
    const npcSupplyCap = rational(
      BigInt(effectiveModifiers?.overrideNpcGoodsSupply ?? dCfg.npcGoodsSupply),
      1n,
    );
    const npcDemandCap = rational(dCfg.npcGoodsDemand, 1);
    const remProdSum = remProdByDistrict.get(d.districtId) ?? ZERO;
    const remDemSum = remStoreDemByDistrict.get(d.districtId) ?? ZERO;

    d.goodsExported =
      totalGoodsOffer.n > 0n && d.goodsOffer.n > 0n
        ? mulRational(totalGoodsTransferred, divRational(d.goodsOffer, totalGoodsOffer))
        : ZERO;
    d.goodsImported =
      totalGoodsNeed.n > 0n && d.goodsImportNeed.n > 0n
        ? mulRational(totalGoodsTransferred, divRational(d.goodsImportNeed, totalGoodsNeed))
        : ZERO;

    for (const iTile of d.iTiles) {
      const remSup = remainingFactorySupply.get(iTile.index) ?? ZERO;
      const exp =
        remProdSum.n > 0n && d.goodsExported.n > 0n
          ? mulRational(d.goodsExported, divRational(remSup, remProdSum))
          : ZERO;
      factoryExportedByTile.set(iTile.index, exp);
    }

    const shortageAfterImport = subRational(
      subRational(remDemSum, d.localFactoryToStores),
      d.goodsImported,
    );
    d.npcGoodsToStores = minRational(npcSupplyCap, maxRational(ZERO, shortageAfterImport));

    const districtSpotDeliveredToStores = addRational(
      addRational(d.localFactoryToStores, d.goodsImported),
      d.npcGoodsToStores,
    );

    let districtContractDeliveredToStores = ZERO;
    for (const cTile of d.cTiles) {
      const needC = storeNeedByTile.get(cTile.index) ?? ZERO;
      const remDemC = remainingStoreDemand.get(cTile.index) ?? ZERO;
      const contractDelC = storeContractDelivered.get(cTile.index) ?? ZERO;
      districtContractDeliveredToStores = addRational(districtContractDeliveredToStores, contractDelC);
      const spotDelC =
        remDemSum.n > 0n
          ? mulRational(districtSpotDeliveredToStores, divRational(remDemC, remDemSum))
          : ZERO;
      const totalDelC = addRational(contractDelC, spotDelC);
      const gfC = needC.n === 0n ? ONE : minRational(ONE, divRational(totalDelC, needC));
      const spotFracC = totalDelC.n > 0n ? divRational(spotDelC, totalDelC) : ZERO;
      storeGoodsFactorByTile.set(cTile.index, gfC);
      storeSpotFractionByTile.set(cTile.index, spotFracC);
    }

    const totalStoreDelivered = addRational(
      districtContractDeliveredToStores,
      districtSpotDeliveredToStores,
    );
    d.goodsFactor =
      d.storeDemand.n === 0n
        ? ONE
        : minRational(ONE, divRational(totalStoreDelivered, d.storeDemand));

    const surplusAfterExport = subRational(
      subRational(remProdSum, d.localFactoryToStores),
      d.goodsExported,
    );
    d.npcGoodsBoughtFromFactories = minRational(
      npcDemandCap,
      maxRational(ZERO, surplusAfterExport),
    );

    let districtContractDeliveredFromFactories = ZERO;
    for (const iTile of d.iTiles) {
      const prodI = factoryProdByTile.get(iTile.index) ?? ZERO;
      const remSupI = remainingFactorySupply.get(iTile.index) ?? ZERO;
      const contractDelI = factoryContractDelivered.get(iTile.index) ?? ZERO;
      districtContractDeliveredFromFactories = addRational(
        districtContractDeliveredFromFactories,
        contractDelI,
      );
      const localSpotI = factoryLocalDeliveredByTile.get(iTile.index) ?? ZERO;
      const expSpotI = factoryExportedByTile.get(iTile.index) ?? ZERO;
      const npcSoldI =
        remProdSum.n > 0n && d.npcGoodsBoughtFromFactories.n > 0n
          ? mulRational(d.npcGoodsBoughtFromFactories, divRational(remSupI, remProdSum))
          : ZERO;
      const totalSoldI = addRational(
        addRational(contractDelI, localSpotI),
        addRational(expSpotI, npcSoldI),
      );
      const stI = prodI.n === 0n ? ZERO : minRational(ONE, divRational(totalSoldI, prodI));
      factorySellThroughByTile.set(iTile.index, stI);
    }

    const totalFactorySold = addRational(
      addRational(districtContractDeliveredFromFactories, d.localFactoryToStores),
      addRational(d.goodsExported, d.npcGoodsBoughtFromFactories),
    );
    d.sellThrough =
      d.factoryProduction.n === 0n
        ? ZERO
        : minRational(ONE, divRational(totalFactorySold, d.factoryProduction));
  }

  // Step 4.2: Design capacity D_i, purchasing power, and pre-fee revenues.
  const designCapByTile = new Map<number, Rational>();
  const preFeeRevByTile = new Map<number, number>();
  const spotFeePaidByTile = new Map<number, number>();
  const localSpotRecvByTile = new Map<number, number>();
  const exportSpotRecvByTile = new Map<number, number>();

  let cityEconomicRevenue = 0;
  let cityDesignCapacity = ZERO;

  const macroMultForType = (bType: 'R' | 'I' | 'C'): Rational => {
    if (bType === 'R') return rational(macro.rNumerator, macro.denominator);
    if (bType === 'I') return rational(macro.iNumerator, macro.denominator);
    return rational(macro.cNumerator, macro.denominator);
  };

  const computeDesignCap = (tile: TileState, bType: 'R' | 'I' | 'C', districtId: DistrictId): Rational => {
    const dCfg = config.map.districts.find((cfg) => cfg.id === districtId)!;
    const baseCap = config.buildings[bType].baseCap[tile.building!.level - 1]!;
    const distK = rational(dCfg.kNumerator, dCfg.kDenominator);
    let distPol = effectiveModifiers?.districtPolicyMultipliers?.[districtId] ?? ONE;
    let typePol = effectiveModifiers?.buildingPolicyMultipliers?.[bType] ?? ONE;

    const sub = state.activePolicyEffects.subsidyTarget;
    if (sub !== null) {
      if (sub.targetType === 'district' && sub.target === districtId) {
        distPol = mulRational(distPol, rational(115, 100));
      } else if (sub.targetType === 'building' && sub.target === bType) {
        typePol = mulRational(typePol, rational(115, 100));
      }
    }
    const insp = state.activePolicyEffects.inspectionTarget;
    if (insp !== null) {
      if (insp.targetType === 'district' && insp.target === districtId) {
        distPol = mulRational(distPol, rational(85, 100));
      } else if (insp.targetType === 'building' && insp.target === bType) {
        typePol = mulRational(typePol, rational(85, 100));
      }
    }

    const capEvt = effectiveModifiers?.tileCapacityEventMultipliers?.[tile.index] ?? ONE;
    return mulRational(
      mulRational(
        mulRational(rational(baseCap, 1), macroMultForType(bType)),
        distK,
      ),
      mulRational(mulRational(distPol, typePol), capEvt),
    );
  };

  const struckTileSet = new Set<number>(state.struckTilesThisYear);
  const applyStrikeCut = (tileIndex: number, grossRev: number): number =>
    struckTileSet.has(tileIndex) ? floorRatio(grossRev, 2) : grossRev;

  for (const d of districtWorkMap.values()) {
    const dCfg = config.map.districts.find((cfg) => cfg.id === d.districtId)!;

    // Residential R revenue.
    for (const rTile of d.rTiles) {
      const D = computeDesignCap(rTile, 'R', d.districtId);
      designCapByTile.set(rTile.index, D);
      cityDesignCapacity = addRational(cityDesignCapacity, D);

      const adjFactor = maxRational(
        rational(mCfg.residentialFloorNumerator, mCfg.residentialDenominator),
        rational(
          mCfg.residentialDenominator + mCfg.residentialAttractionStepNumerator * rTile.attraction,
          mCfg.residentialDenominator,
        ),
      );
      const rawRev = toSafeNumber(floorRational(mulRational(D, adjFactor)), `revR(${rTile.index})`);
      const rev = applyStrikeCut(rTile.index, rawRev);
      preFeeRevByTile.set(rTile.index, rev);
      cityEconomicRevenue += rev;
    }

    // Industrial I base revenue (using per-factory sellThrough when supply contracts exist).
    const iBaseFloor = rational(mCfg.industrialBaseFloorNumerator, mCfg.industrialBaseDenominator);
    const iBaseSell = rational(mCfg.industrialBaseSellNumerator, mCfg.industrialBaseDenominator);

    for (const iTile of d.iTiles) {
      const D = computeDesignCap(iTile, 'I', d.districtId);
      designCapByTile.set(iTile.index, D);
      cityDesignCapacity = addRational(cityDesignCapacity, D);

      const tileSellThrough = factorySellThroughByTile.get(iTile.index) ?? d.sellThrough;
      const sellMult = addRational(iBaseFloor, mulRational(iBaseSell, tileSellThrough));
      const rawRev = toSafeNumber(
        floorRational(mulRational(mulRational(D, d.laborFactor), sellMult)),
        `revI(${iTile.index})`,
      );
      const rev = applyStrikeCut(iTile.index, rawRev);
      preFeeRevByTile.set(iTile.index, rev);
      cityEconomicRevenue += rev;
    }

    // District purchasing power for Commercial C.
    let rawDemand = dCfg.npcDemand;
    for (const rTile of d.rTiles) {
      rawDemand += config.buildings.R.demandBonus[rTile.building!.level - 1]!;
    }
    for (const pTile of d.pTiles) {
      rawDemand += config.buildings.P.demandBonus[pTile.building!.level - 1]!;
    }
    let sumILevels = 0;
    for (const iTile of d.iTiles) {
      sumILevels += iTile.building!.level;
    }

    const penaltyStep = effectiveModifiers?.climateSummitActive
      ? mCfg.pollutionPenaltyClimateSummitNumerator
      : mCfg.pollutionPenaltyPerILevelNumerator;
    const pollutionMult = maxRational(
      rational(mCfg.pollutionPenaltyFloorNumerator, mCfg.pollutionPenaltyDenominator),
      rational(
        mCfg.pollutionPenaltyDenominator - penaltyStep * sumILevels,
        mCfg.pollutionPenaltyDenominator,
      ),
    );
    const macroDemandMult = rational(macro.demandNumerator, macro.denominator);
    const demandEvtMult = effectiveModifiers?.districtDemandEventMultipliers?.[d.districtId] ?? ONE;
    d.purchasingPower = toSafeNumber(
      floorRational(
        mulRational(
          mulRational(rational(rawDemand, 1), macroDemandMult),
          mulRational(demandEvtMult, pollutionMult),
        ),
      ),
      `purchasingPower(${d.districtId})`,
    );

    // Commercial C exact-rational water-filling by weight W subject to cap E (using per-store GF).
    interface CSlot {
      readonly tileIndex: number;
      readonly E: number;
      readonly W: Rational;
    }
    let activeStores: CSlot[] = [];

    for (const cTile of d.cTiles) {
      const D = computeDesignCap(cTile, 'C', d.districtId);
      designCapByTile.set(cTile.index, D);
      cityDesignCapacity = addRational(cityDesignCapacity, D);

      const tileGF = storeGoodsFactorByTile.get(cTile.index) ?? d.goodsFactor;
      const capFactor = maxRational(
        rational(mCfg.commercialCapFloorNumerator, mCfg.commercialDenominator),
        rational(
          mCfg.commercialDenominator + mCfg.commercialAttractionStepNumerator * cTile.attraction,
          mCfg.commercialDenominator,
        ),
      );
      const E = toSafeNumber(
        floorRational(mulRational(mulRational(D, tileGF), capFactor)),
        `storeCapE(${cTile.index})`,
      );
      if (E <= 0) {
        preFeeRevByTile.set(cTile.index, 0);
        continue;
      }
      const weightFactor = maxRational(
        rational(mCfg.commercialWeightFloorNumerator, mCfg.commercialDenominator),
        rational(
          mCfg.commercialDenominator + mCfg.commercialAttractionStepNumerator * cTile.attraction,
          mCfg.commercialDenominator,
        ),
      );
      const W = mulRational(rational(E, 1), weightFactor);
      activeStores.push({ tileIndex: cTile.index, E, W });
    }

    let remainingPP = rational(d.purchasingPower, 1);
    while (activeStores.length > 0) {
      let sumW = ZERO;
      for (const s of activeStores) {
        sumW = addRational(sumW, s.W);
      }
      if (sumW.n === 0n || remainingPP.n <= 0n) {
        for (const s of activeStores) {
          preFeeRevByTile.set(s.tileIndex, 0);
        }
        break;
      }

      const capped: CSlot[] = [];
      const tentative = new Map<number, Rational>();
      for (const s of activeStores) {
        const share = mulRational(remainingPP, divRational(s.W, sumW));
        tentative.set(s.tileIndex, share);
        if (compareRational(share, rational(s.E, 1)) >= 0) {
          capped.push(s);
        }
      }

      if (capped.length > 0) {
        const cappedIds = new Set<number>();
        for (const s of capped) {
          preFeeRevByTile.set(s.tileIndex, s.E);
          remainingPP = subRational(remainingPP, rational(s.E, 1));
          cappedIds.add(s.tileIndex);
        }
        activeStores = activeStores.filter((s) => !cappedIds.has(s.tileIndex));
      } else {
        for (const s of activeStores) {
          const share = tentative.get(s.tileIndex)!;
          preFeeRevByTile.set(s.tileIndex, toSafeNumber(floorRational(share), `revC(${s.tileIndex})`));
        }
        break;
      }
    }

    // Collect Commercial spot fees: ceil(15% * retail revenue * spotFraction) per GDD Section 4.2.
    let districtSpotFees = 0;
    for (const cTile of d.cTiles) {
      const rawRevC = preFeeRevByTile.get(cTile.index) ?? 0;
      const revC = applyStrikeCut(cTile.index, rawRevC);
      if (revC !== rawRevC) {
        preFeeRevByTile.set(cTile.index, revC);
      }
      cityEconomicRevenue += revC;
      const spotFrac = storeSpotFractionByTile.get(cTile.index) ?? ONE;
      const fee =
        revC > 0 && spotFrac.n > 0n
          ? toSafeNumber(
              ceilRational(
                mulRational(
                  rational(revC * mCfg.spotFeeNumerator, mCfg.spotFeeDenominator),
                  spotFrac,
                ),
              ),
              `spotFee(${cTile.index})`,
            )
          : 0;
      spotFeePaidByTile.set(cTile.index, fee);
      districtSpotFees += fee;
    }
    d.totalSpotFeesCollected = districtSpotFees;
  }

  // Step 4.2 (continued): Trace & distribute spot fees per district (local I, imports -> hubs + exporting I, NPC).
  const exportingDistricts = [...districtWorkMap.values()]
    .filter((d) => d.goodsExported.n > 0n)
    .sort((a, b) => a.hubTileIndex - b.hubTileIndex);

  const exportingFactories: Array<{ readonly tileIndex: number; readonly exported: Rational }> = [];
  for (const d of exportingDistricts) {
    for (const iTile of d.iTiles) {
      const exp = factoryExportedByTile.get(iTile.index) ?? ZERO;
      if (exp.n > 0n) {
        exportingFactories.push({ tileIndex: iTile.index, exported: exp });
      }
    }
  }
  exportingFactories.sort((a, b) => a.tileIndex - b.tileIndex);

  let totalCommercialSpotFees = 0;
  let totalLocalIndustrialFees = 0;
  let totalExportIndustrialFees = 0;
  let totalHubTransportFees = 0;
  let totalNpcBudgetFees = 0;

  for (const d of districtWorkMap.values()) {
    totalCommercialSpotFees += d.totalSpotFeesCollected;
    if (d.totalSpotFeesCollected === 0) continue;

    // Listed source order per GDD Section 4.2 & Section 1 tie-break: local (0), import (1), npc (2).
    const sourceSplit = allocateIntegerByRationalWeights(d.totalSpotFeesCollected, [
      { key: 'local', weight: d.localFactoryToStores, priorityRank: 0 },
      { key: 'import', weight: d.goodsImported, priorityRank: 1 },
      { key: 'npc', weight: d.npcGoodsToStores, priorityRank: 2 },
    ]);

    d.spotFeesToLocalFactories = sourceSplit.get('local') ?? 0;
    d.spotFeesToImports = sourceSplit.get('import') ?? 0;
    d.spotFeesToNpcBudget = sourceSplit.get('npc') ?? 0;
    totalNpcBudgetFees += d.spotFeesToNpcBudget;

    // Local factory sub-allocation by delivered volume (tie-break: ascending tile index).
    if (d.spotFeesToLocalFactories > 0) {
      const localAlloc = allocateIntegerByRationalWeights(
        d.spotFeesToLocalFactories,
        d.iTiles.map((iTile) => ({
          key: iTile.index,
          weight: factoryLocalDeliveredByTile.get(iTile.index) ?? ZERO,
          priorityRank: iTile.index,
        })),
      );
      for (const [tileIdx, amt] of localAlloc.entries()) {
        if (amt > 0) {
          localSpotRecvByTile.set(tileIdx, (localSpotRecvByTile.get(tileIdx) ?? 0) + amt);
          totalLocalIndustrialFees += amt;
        }
      }
    }

    // Import sub-allocation: floor(15%) transport (receiving hub floor(1/2), sending hubs remainder by exports),
    // plus remaining import proceeds to exporting factories by actual exports.
    if (d.spotFeesToImports > 0) {
      const transportTotal = floorRatio(
        d.spotFeesToImports * mCfg.importTransportFeeNumerator,
        mCfg.importTransportFeeDenominator,
      );
      const factoryExportPool = d.spotFeesToImports - transportTotal;
      d.importTransportFeeTotal = transportTotal;
      d.exportingFactoriesPool = factoryExportPool;

      if (transportTotal > 0) {
        const recvHubFee = floorRatio(
          transportTotal * mCfg.receivingHubTransportShareNumerator,
          mCfg.receivingHubTransportShareDenominator,
        );
        const sendHubPool = transportTotal - recvHubFee;
        d.receivingHubTransportFee = recvHubFee;
        d.sendingHubsTransportPool = sendHubPool;

        d.hubTransportFeeReceived += recvHubFee;
        totalHubTransportFees += recvHubFee;

        if (sendHubPool > 0) {
          const sendAlloc = allocateIntegerByRationalWeights(
            sendHubPool,
            exportingDistricts.map((ed) => ({
              key: ed.districtId,
              weight: ed.goodsExported,
              priorityRank: ed.hubTileIndex,
            })),
          );
          for (const [senderId, amt] of sendAlloc.entries()) {
            if (amt > 0) {
              const sender = districtWorkMap.get(senderId)!;
              sender.hubTransportFeeReceived += amt;
              totalHubTransportFees += amt;
            }
          }
        }
      }

      if (factoryExportPool > 0) {
        const expAlloc = allocateIntegerByRationalWeights(
          factoryExportPool,
          exportingFactories.map((ef) => ({
            key: ef.tileIndex,
            weight: ef.exported,
            priorityRank: ef.tileIndex,
          })),
        );
        for (const [tileIdx, amt] of expAlloc.entries()) {
          if (amt > 0) {
            exportSpotRecvByTile.set(tileIdx, (exportSpotRecvByTile.get(tileIdx) ?? 0) + amt);
            totalExportIndustrialFees += amt;
          }
        }
      }
    }
  }

  // Verify mandatory exact fee conservation identity (GDD Section 4.2 & AC07).
  const feeDiscrepancy =
    totalCommercialSpotFees -
    (totalLocalIndustrialFees +
      totalExportIndustrialFees +
      totalHubTransportFees +
      totalNpcBudgetFees);
  if (feeDiscrepancy !== 0) {
    throw new Error(
      `Market fee conservation invariant violated: discrepancy=${feeDiscrepancy}`,
    );
  }

  // Compute post-fee R/I/C district sums and active hub base fees (6% or 8% for Infrastructure King).
  for (const d of districtWorkMap.values()) {
    let ricPostFeeSum = 0;
    for (const rTile of d.rTiles) {
      ricPostFeeSum += preFeeRevByTile.get(rTile.index) ?? 0;
    }
    for (const iTile of d.iTiles) {
      const base = preFeeRevByTile.get(iTile.index) ?? 0;
      const loc = localSpotRecvByTile.get(iTile.index) ?? 0;
      const exp = exportSpotRecvByTile.get(iTile.index) ?? 0;
      ricPostFeeSum += base + loc + exp;
    }
    for (const cTile of d.cTiles) {
      const pre = preFeeRevByTile.get(cTile.index) ?? 0;
      const paid = spotFeePaidByTile.get(cTile.index) ?? 0;
      ricPostFeeSum += pre - paid;
    }
    d.districtRICPostFeeRevenue = ricPostFeeSum;

    if (d.hubActive) {
      const hubTile = tiles[d.hubTileIndex]!;
      const hubOwner =
        hubTile.ownerCEO !== null ? getOwnValue(state.players, hubTile.ownerCEO) : undefined;
      const isInfraKing =
        config.modules.rolesEnabled && hubOwner?.role === 'infrastructure_king';
      const baseRateNum = isInfraKing
        ? mCfg.infrastructureKingHubBaseFeeNumerator
        : mCfg.hubBaseFeeNumerator;
      d.hubBaseFee = floorRatio(ricPostFeeSum * baseRateNum, mCfg.hubBaseFeeDenominator);
      d.hubTotalRevenue = d.hubBaseFee + d.hubTransportFeeReceived;
    }
  }

  // Step 6: Administration fee counts m per actingCEO (operating R/I/C only; exclude hubs, parks, vacant).
  const adminManagedCounts: Record<PlayerId, number> = {};
  const adminRatesPct: Record<PlayerId, number> = {};
  for (const pid of state.playerOrder) {
    adminManagedCounts[pid] = 0;
  }

  for (const tile of tiles) {
    if (
      tile.kind === 'buildable' &&
      tile.building !== null &&
      (tile.building.type === 'R' || tile.building.type === 'I' || tile.building.type === 'C') &&
      tile.actingCEO !== null &&
      Object.hasOwn(adminManagedCounts, tile.actingCEO)
    ) {
      adminManagedCounts[tile.actingCEO] = (getOwnValue(adminManagedCounts, tile.actingCEO) ?? 0) + 1;
    }
  }

  for (const pid of state.playerOrder) {
    const player = getOwnValue(state.players, pid)!;
    const m = getOwnValue(adminManagedCounts, pid) ?? 0;
    const freeTiles =
      config.modules.rolesEnabled && player.role === 'infrastructure_king'
        ? mCfg.adminFreeTilesInfrastructureKing
        : mCfg.adminFreeTilesDefault;
    const rawRate = Math.max(0, m - freeTiles) * mCfg.adminFeeStepNumerator;
    adminRatesPct[pid] = Math.min(mCfg.adminFeeCapNumerator, rawRate);
  }

  // Step 4 (Park Prestige), Step 6 (Maintenance & Admin), Step 7 (P, CEO fee, shareholder distribution).
  const tileReports: Record<number, TileMarketReport> = {};
  const playerCashDeltas: Record<PlayerId, number> = {};
  const playerPrestigeDeltas: Record<PlayerId, number> = {};
  for (const pid of state.playerOrder) {
    playerCashDeltas[pid] = 0;
    playerPrestigeDeltas[pid] = 0;
  }

  const addPlayerCash = (pid: PlayerId, delta: number): void => {
    if (delta === 0) return;
    playerCashDeltas[pid] = (getOwnValue(playerCashDeltas, pid) ?? 0) + delta;
  };
  const addPlayerPrestige = (pid: PlayerId, delta: number): void => {
    if (delta === 0) return;
    playerPrestigeDeltas[pid] = (getOwnValue(playerPrestigeDeltas, pid) ?? 0) + delta;
  };

  // Shared CEO compensation helper covering operating buildings, vacant/demolished plots,
  // and owned Hubs uniformly (GDD Sections 3.2 & 6, W7-R2).
  const resolveTileCeoCompensation = (
    tile: TileState,
    profitP: number,
    allowSelfManagedFee: boolean,
  ): {
    readonly ceoFee: number;
    readonly ceoFeeRecipient: PlayerId | null;
    readonly ceoSalaryOnLossPayer: PlayerId | null;
    readonly ceoSalaryOnLossAmount: number;
  } => {
    let ceoFee = 0;
    let ceoFeeRecipient: PlayerId | null = null;
    let ceoSalaryOnLossPayer: PlayerId | null = null;
    let ceoSalaryOnLossAmount = 0;

    const isHiredDelegated =
      tile.ceoDelegation !== null &&
      tile.actingCEO !== null &&
      tile.actingCEO === tile.ceoDelegation.hiredCeo &&
      tile.actingCEO !== tile.ownerCEO;

    if (profitP > 0 && tile.ownerCEO !== null) {
      if (isHiredDelegated && tile.ceoDelegation !== null) {
        const fixed = Math.max(0, tile.ceoDelegation.fixedSalary ?? 0);
        const shareNum = tile.ceoDelegation.profitShareNumerator ?? 0;
        const shareDen = tile.ceoDelegation.profitShareDenominator ?? 100;
        const variable = shareNum > 0 ? floorRatio(profitP * shareNum, shareDen) : 0;
        const bonus =
          tile.ceoDelegation.bonusThresholdP != null &&
          (tile.ceoDelegation.bonusAmount ?? 0) > 0 &&
          profitP >= tile.ceoDelegation.bonusThresholdP
            ? tile.ceoDelegation.bonusAmount!
            : 0;
        ceoFee = Math.min(profitP, fixed + variable + bonus);
        ceoFeeRecipient = tile.actingCEO;
        // If signed delegation guarantees fixedSalary above operating profit, the contracting
        // owner funds the difference directly without charging minority shareholders.
        if (tile.ceoDelegation.salaryPaidOnLoss === true && fixed > profitP) {
          const payer = tile.ceoDelegation.ownerId ?? tile.ownerCEO;
          if (payer !== null && payer !== tile.actingCEO) {
            ceoSalaryOnLossPayer = payer;
            ceoSalaryOnLossAmount = fixed - profitP;
          }
        }
      } else if (allowSelfManagedFee) {
        ceoFee = floorRatio(
          profitP * mCfg.ceoSelfManagedFeeNumerator,
          mCfg.ceoSelfManagedFeeDenominator,
        );
        ceoFeeRecipient = tile.actingCEO;
      }
    } else if (
      isHiredDelegated &&
      tile.ceoDelegation !== null &&
      tile.ceoDelegation.salaryPaidOnLoss === true &&
      (tile.ceoDelegation.fixedSalary ?? 0) > 0
    ) {
      // Honor explicit salaryPaidOnLoss delegation guarantee on zero-profit or loss tiles
      // (including vacant/demolished plots and inactive Hubs).
      const payer = tile.ceoDelegation.ownerId ?? tile.ownerCEO;
      if (payer !== null && payer !== tile.actingCEO) {
        ceoFeeRecipient = tile.actingCEO;
        ceoSalaryOnLossPayer = payer;
        ceoSalaryOnLossAmount = tile.ceoDelegation.fixedSalary!;
      }
    }

    return { ceoFee, ceoFeeRecipient, ceoSalaryOnLossPayer, ceoSalaryOnLossAmount };
  };

  for (const tile of tiles) {
    if (tile.kind === 'corner') continue;

    if (tile.kind === 'hub') {
      const d = districtWorkMap.get(tile.district!)!;
      const hubTotal = d.hubActive ? d.hubTotalRevenue : 0;
      const profitP = hubTotal;
      let ceoFee = 0;
      let ceoFeeRecipient: PlayerId | null = null;
      let ceoSalaryOnLossPayer: PlayerId | null = null;
      let ceoSalaryOnLossAmount = 0;
      let bankRetainedProfit = 0;
      const shareholderCashDeltas: Record<PlayerId, number> = {};

      if (isTileOwned(tile)) {
        const comp = resolveTileCeoCompensation(tile, profitP, d.hubActive);
        ceoFee = comp.ceoFee;
        ceoFeeRecipient = comp.ceoFeeRecipient;
        ceoSalaryOnLossPayer = comp.ceoSalaryOnLossPayer;
        ceoSalaryOnLossAmount = comp.ceoSalaryOnLossAmount;

        if (ceoSalaryOnLossAmount > 0 && ceoSalaryOnLossPayer && ceoFeeRecipient !== null) {
          addPlayerCash(ceoSalaryOnLossPayer, -ceoSalaryOnLossAmount);
          addPlayerCash(ceoFeeRecipient, ceoSalaryOnLossAmount);
        }

        if (d.hubActive && profitP > 0) {
          if (tile.ownerCEO === null) {
            bankRetainedProfit = profitP;
          } else {
            if (ceoFee > 0 && ceoFeeRecipient !== null) {
              addPlayerCash(ceoFeeRecipient, ceoFee);
            }
            const distributable = profitP - ceoFee;
            const split = allocateAcrossShareholders(distributable, tile, state.tieOrder);
            bankRetainedProfit = split.bankAmount;
            for (const [pid, amt] of Object.entries(split.playerAmounts)) {
              shareholderCashDeltas[pid] = amt;
              addPlayerCash(pid, amt);
            }
          }
        }
      }

      tileReports[tile.index] = {
        tileIndex: tile.index,
        kind: 'hub',
        district: tile.district,
        buildingType: null,
        buildingLevel: 0,
        attraction: tile.attraction,
        designCapacity: detachRational(ZERO),
        preFeeRevenue: 0,
        spotFeePaid: 0,
        spotFeeReceivedLocal: 0,
        spotFeeReceivedExport: 0,
        hubBaseFee: d.hubBaseFee,
        hubTransportFee: d.hubTransportFeeReceived,
        postFeeRevenue: hubTotal,
        maintenance: 0,
        adminRatePct: 0,
        adminFee: 0,
        profitP,
        ceoFee,
        ceoFeeRecipient,
        ...(ceoSalaryOnLossAmount > 0
          ? { ceoSalaryOnLossPayer, ceoSalaryOnLossAmount }
          : {}),
        shareholderCashDeltas,
        bankRetainedProfit,
        parkPrestigeAwarded: {},
      };
      continue;
    }

    // Buildable tile.
    if (tile.building === null) {
      // Handle vacant/demolished plots: honor signed salaryPaidOnLoss CEO delegation guarantees
      // and any residual supply contract penalty transfers (W7-R2).
      const supplyNet = tileSupplyContractNetCash.get(tile.index) ?? 0;
      const shareholderCashDeltas: Record<PlayerId, number> = {};
      let bankRetainedProfit = 0;
      let ceoFee = 0;
      let ceoFeeRecipient: PlayerId | null = null;
      let ceoSalaryOnLossPayer: PlayerId | null = null;
      let ceoSalaryOnLossAmount = 0;

      if (isTileOwned(tile)) {
        const comp = resolveTileCeoCompensation(tile, supplyNet, false);
        ceoFee = comp.ceoFee;
        ceoFeeRecipient = comp.ceoFeeRecipient;
        ceoSalaryOnLossPayer = comp.ceoSalaryOnLossPayer;
        ceoSalaryOnLossAmount = comp.ceoSalaryOnLossAmount;

        if (ceoFee > 0 && ceoFeeRecipient !== null) {
          addPlayerCash(ceoFeeRecipient, ceoFee);
        }
        if (ceoSalaryOnLossAmount > 0 && ceoSalaryOnLossPayer && ceoFeeRecipient !== null) {
          addPlayerCash(ceoSalaryOnLossPayer, -ceoSalaryOnLossAmount);
          addPlayerCash(ceoFeeRecipient, ceoSalaryOnLossAmount);
        }

        const distributable = supplyNet > 0 ? supplyNet - ceoFee : supplyNet;
        if (distributable !== 0) {
          const split = allocateAcrossShareholders(distributable, tile, state.tieOrder);
          bankRetainedProfit = split.bankAmount;
          for (const [pid, amt] of Object.entries(split.playerAmounts)) {
            shareholderCashDeltas[pid] = amt;
            addPlayerCash(pid, amt);
          }
        }
      }
      tileReports[tile.index] = {
        tileIndex: tile.index,
        kind: 'buildable',
        district: tile.district,
        buildingType: null,
        buildingLevel: 0,
        attraction: tile.attraction,
        designCapacity: detachRational(ZERO),
        preFeeRevenue: 0,
        spotFeePaid: 0,
        spotFeeReceivedLocal: 0,
        spotFeeReceivedExport: 0,
        hubBaseFee: 0,
        hubTransportFee: 0,
        postFeeRevenue: 0,
        ...(supplyNet !== 0 ? { supplyContractNetCash: supplyNet } : {}),
        maintenance: 0,
        adminRatePct: 0,
        adminFee: 0,
        profitP: supplyNet,
        ceoFee,
        ceoFeeRecipient,
        ...(ceoSalaryOnLossAmount > 0
          ? { ceoSalaryOnLossPayer, ceoSalaryOnLossAmount }
          : {}),
        shareholderCashDeltas,
        bankRetainedProfit,
        parkPrestigeAwarded: {},
      };
      continue;
    }

    const bType = tile.building.type;
    const bLevel = tile.building.level;
    const bCfg = config.buildings[bType];

    // Park Prestige allocation (Step 4).
    const parkPrestigeAwarded: Record<PlayerId, number> = {};
    if (bType === 'P') {
      const basePrestige = bCfg.prestigePerYear[bLevel - 1]!;
      const split = allocateAcrossShareholders(basePrestige, tile, state.tieOrder);
      for (const [pid, pts] of Object.entries(split.playerAmounts)) {
        if (pts <= 0) continue;
        const player = getOwnValue(state.players, pid);
        const adjusted =
          config.modules.rolesEnabled && player?.role === 'media_mogul'
            ? floorRatio(pts * 3, 2)
            : pts;
        parkPrestigeAwarded[pid] = adjusted;
        addPlayerPrestige(pid, adjusted);
      }
    }

    const designCapacity = designCapByTile.get(tile.index) ?? ZERO;
    const preFeeRevenue = preFeeRevByTile.get(tile.index) ?? 0;
    const spotFeePaid = spotFeePaidByTile.get(tile.index) ?? 0;
    const spotFeeReceivedLocal = localSpotRecvByTile.get(tile.index) ?? 0;
    const spotFeeReceivedExport = exportSpotRecvByTile.get(tile.index) ?? 0;

    let postFeeRevenue = 0;
    if (bType === 'R') postFeeRevenue = preFeeRevenue;
    else if (bType === 'I') postFeeRevenue = preFeeRevenue + spotFeeReceivedLocal + spotFeeReceivedExport;
    else if (bType === 'C') postFeeRevenue = preFeeRevenue - spotFeePaid;
    else postFeeRevenue = 0;

    // Maintenance (exact rational ceil; Construction Tycoon -10% when roles enabled).
    const baseMaint = bCfg.maintenance[bLevel - 1]!;
    const actingPlayer =
      tile.actingCEO !== null ? getOwnValue(state.players, tile.actingCEO) : undefined;
    const isBuilderManaged = config.modules.rolesEnabled && actingPlayer?.role === 'builder';
    const maintenance = isBuilderManaged
      ? ceilRatio(baseMaint * macro.maintenanceNumerator * 90, macro.denominator * 100)
      : ceilRatio(baseMaint * macro.maintenanceNumerator, macro.denominator);

    // Administration fee (only R/I/C managed by an actingCEO; Parks excluded).
    const adminRatePct =
      bType !== 'P' && tile.actingCEO !== null
        ? (getOwnValue(adminRatesPct, tile.actingCEO) ?? 0)
        : 0;
    const adminFee =
      bType !== 'P' && adminRatePct > 0
        ? ceilRatio(postFeeRevenue * adminRatePct, mCfg.adminFeeDenominator)
        : 0;

    const supplyContractNetCash = tileSupplyContractNetCash.get(tile.index) ?? 0;
    const profitP = postFeeRevenue + supplyContractNetCash - maintenance - adminFee;

    const comp = resolveTileCeoCompensation(tile, profitP, true);
    const ceoFee = comp.ceoFee;
    const ceoFeeRecipient = comp.ceoFeeRecipient;
    const ceoSalaryOnLossPayer = comp.ceoSalaryOnLossPayer;
    const ceoSalaryOnLossAmount = comp.ceoSalaryOnLossAmount;
    let bankRetainedProfit = 0;
    const shareholderCashDeltas: Record<PlayerId, number> = {};

    if (ceoSalaryOnLossAmount > 0 && ceoSalaryOnLossPayer && ceoFeeRecipient !== null) {
      addPlayerCash(ceoSalaryOnLossPayer, -ceoSalaryOnLossAmount);
      addPlayerCash(ceoFeeRecipient, ceoSalaryOnLossAmount);
    }

    if (profitP > 0) {
      if (tile.ownerCEO === null) {
        bankRetainedProfit = profitP;
      } else {
        if (ceoFee > 0 && ceoFeeRecipient !== null) {
          addPlayerCash(ceoFeeRecipient, ceoFee);
        }
        const distributable = profitP - ceoFee;
        const split = allocateAcrossShareholders(distributable, tile, state.tieOrder);
        bankRetainedProfit = split.bankAmount;
        for (const [pid, amt] of Object.entries(split.playerAmounts)) {
          shareholderCashDeltas[pid] = amt;
          addPlayerCash(pid, amt);
        }
      }
    } else if (profitP < 0) {
      if (tile.ownerCEO === null) {
        bankRetainedProfit = profitP;
      } else {
        const split = allocateAcrossShareholders(profitP, tile, state.tieOrder);
        bankRetainedProfit = split.bankAmount;
        for (const [pid, amt] of Object.entries(split.playerAmounts)) {
          shareholderCashDeltas[pid] = amt;
          addPlayerCash(pid, amt);
        }
      }
    }

    const tileGF = storeGoodsFactorByTile.get(tile.index);
    const tileSpotFrac = storeSpotFractionByTile.get(tile.index);
    const tileST = factorySellThroughByTile.get(tile.index);
    tileReports[tile.index] = {
      tileIndex: tile.index,
      kind: 'buildable',
      district: tile.district,
      buildingType: bType,
      buildingLevel: bLevel,
      attraction: tile.attraction,
      designCapacity: detachRational(designCapacity),
      preFeeRevenue,
      spotFeePaid,
      spotFeeReceivedLocal,
      spotFeeReceivedExport,
      hubBaseFee: 0,
      hubTransportFee: 0,
      postFeeRevenue,
      ...(supplyContractNetCash !== 0 ? { supplyContractNetCash } : {}),
      ...(tileGF ? { storeGoodsFactor: detachRational(tileGF) } : {}),
      ...(tileSpotFrac ? { storeSpotFraction: detachRational(tileSpotFrac) } : {}),
      ...(tileST ? { factorySellThrough: detachRational(tileST) } : {}),
      maintenance,
      adminRatePct,
      adminFee,
      profitP,
      ceoFee,
      ceoFeeRecipient,
      ...(ceoSalaryOnLossAmount > 0
        ? { ceoSalaryOnLossPayer, ceoSalaryOnLossAmount }
        : {}),
      shareholderCashDeltas,
      bankRetainedProfit,
      parkPrestigeAwarded,
    };
  }

  const districts = {} as Record<DistrictId, DistrictMarketReport>;
  for (const districtId of DISTRICTS_CANONICAL) {
    const d = districtWorkMap.get(districtId)!;
    districts[districtId] = {
      districtId: d.districtId,
      hubTileIndex: d.hubTileIndex,
      hubActive: d.hubActive,
      laborSupply: detachRational(d.laborSupply),
      laborDemand: detachRational(d.laborDemand),
      laborLocalFulfilled: detachRational(d.laborLocalFulfilled),
      laborImported: detachRational(d.laborImported),
      laborFactor: detachRational(d.laborFactor),
      factoryProduction: detachRational(d.factoryProduction),
      storeDemand: detachRational(d.storeDemand),
      localFactoryToStores: detachRational(d.localFactoryToStores),
      goodsExported: detachRational(d.goodsExported),
      goodsImported: detachRational(d.goodsImported),
      npcGoodsToStores: detachRational(d.npcGoodsToStores),
      npcGoodsBoughtFromFactories: detachRational(d.npcGoodsBoughtFromFactories),
      goodsFactor: detachRational(d.goodsFactor),
      sellThrough: detachRational(d.sellThrough),
      purchasingPower: d.purchasingPower,
      totalSpotFeesCollected: d.totalSpotFeesCollected,
      spotFeesToLocalFactories: d.spotFeesToLocalFactories,
      spotFeesToImports: d.spotFeesToImports,
      spotFeesToNpcBudget: d.spotFeesToNpcBudget,
      importTransportFeeTotal: d.importTransportFeeTotal,
      receivingHubTransportFee: d.receivingHubTransportFee,
      sendingHubsTransportPool: d.sendingHubsTransportPool,
      exportingFactoriesPool: d.exportingFactoriesPool,
      districtRICPostFeeRevenue: d.districtRICPostFeeRevenue,
      hubBaseFee: d.hubBaseFee,
      hubTransportFeeReceived: d.hubTransportFeeReceived,
      hubTotalRevenue: d.hubTotalRevenue,
    };
  }

  const antitrust = evaluateAntitrustEligibility(
    tiles,
    tileReports,
    state.playerOrder,
    config,
  );

  return {
    year: state.year,
    macroState: state.macroState,
    ...(activeEvent !== null ? { activeEvent } : {}),
    cityEconomicRevenue,
    cityDesignCapacity: detachRational(cityDesignCapacity),
    districts,
    tiles: tileReports,
    ...(supplyContractDeliveries.length > 0 ? { supplyContractDeliveries } : {}),
    adminManagedCounts,
    adminRatesPct,
    playerCashDeltas,
    playerPrestigeDeltas,
    feeReconciliation: {
      totalCommercialSpotFees,
      totalLocalIndustrialFees,
      totalExportIndustrialFees,
      totalHubTransportFees,
      totalNpcBudgetFees,
      discrepancy: feeDiscrepancy,
    },
    antitrust,
  };
}

export interface PortfolioTileImpact {
  readonly tileIndex: number;
  readonly beforeCashDelta: number;
  readonly afterCashDelta: number;
  readonly cashDeltaChange: number;
  readonly beforeTileProfitP: number;
  readonly afterTileProfitP: number;
}

export interface PortfolioMarketImpact {
  readonly playerId: PlayerId;
  readonly beforePortfolioProfit: number;
  readonly afterPortfolioProfit: number;
  readonly portfolioProfitDelta: number;
  readonly oneTimeCost: number;
  readonly netBenefitAfterOneTimeCost: number;
  readonly perTileImpacts: readonly PortfolioTileImpact[];
  readonly beforeReport: MarketSettlementReport;
  readonly afterReport: MarketSettlementReport;
}

/**
 * Shared Section 4.3 portfolio impact helper: runs the exact same resolveMarket twice
 * (before and after a hypothetical action) to report whole-portfolio profit delta,
 * per-tile effects, and one-time cost separately.
 */
export function evaluatePortfolioMarketImpact(
  beforeState: GameState,
  afterState: GameState,
  playerId: PlayerId,
  oneTimeCost = 0,
  modifiers?: MarketModifiers,
): PortfolioMarketImpact {
  const beforeReport = resolveMarket(beforeState, undefined, modifiers);
  const afterReport = resolveMarket(afterState, undefined, modifiers);

  const beforePortfolioProfit = getOwnValue(beforeReport.playerCashDeltas, playerId) ?? 0;
  const afterPortfolioProfit = getOwnValue(afterReport.playerCashDeltas, playerId) ?? 0;
  const portfolioProfitDelta = afterPortfolioProfit - beforePortfolioProfit;

  const perTileImpacts: PortfolioTileImpact[] = [];
  for (let i = 0; i < afterState.tiles.length; i++) {
    const bTile = beforeReport.tiles[i];
    const aTile = afterReport.tiles[i];
    if (!bTile && !aTile) continue;

    const bCash =
      (bTile?.ceoFeeRecipient === playerId ? bTile.ceoFee + (bTile.ceoSalaryOnLossAmount ?? 0) : 0) -
      (bTile?.ceoSalaryOnLossPayer === playerId ? (bTile.ceoSalaryOnLossAmount ?? 0) : 0) +
      (bTile ? (getOwnValue(bTile.shareholderCashDeltas, playerId) ?? 0) : 0);
    const aCash =
      (aTile?.ceoFeeRecipient === playerId ? aTile.ceoFee + (aTile.ceoSalaryOnLossAmount ?? 0) : 0) -
      (aTile?.ceoSalaryOnLossPayer === playerId ? (aTile.ceoSalaryOnLossAmount ?? 0) : 0) +
      (aTile ? (getOwnValue(aTile.shareholderCashDeltas, playerId) ?? 0) : 0);

    if (bCash !== 0 || aCash !== 0) {
      perTileImpacts.push({
        tileIndex: i,
        beforeCashDelta: bCash,
        afterCashDelta: aCash,
        cashDeltaChange: aCash - bCash,
        beforeTileProfitP: bTile?.profitP ?? 0,
        afterTileProfitP: aTile?.profitP ?? 0,
      });
    }
  }

  return {
    playerId,
    beforePortfolioProfit,
    afterPortfolioProfit,
    portfolioProfitDelta,
    oneTimeCost,
    netBenefitAfterOneTimeCost: portfolioProfitDelta - oneTimeCost,
    perTileImpacts,
    beforeReport,
    afterReport,
  };
}

/**
 * Applies Steps 4, 5, 6, and 7 of GDD Section 9 to GameState:
 * - Step 4: Park Prestige distribution
 * - Step 5: Market resolution, goods/fee tracing, NPC fees to city budget
 * - Step 6: Maintenance and administration fees
 * - Step 7: Record P in profitHistory, pay CEO fees, distribute dividends or losses
 */
export function settleMarketAndDistribution(
  state: GameState,
  providedConfig?: GameConfig,
  modifiers?: MarketModifiers,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return {
      ok: false,
      error: { code: bound.code, message: bound.message },
      state,
    };
  }
  const config = bound.config;
  if (
    state.year < 1 ||
    (state.phase !== 'phase3_after_construction' && state.phase !== 'phase3_after_covert')
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Market settlement requires phase3_after_construction or phase3_after_covert in Year 1+',
      },
      state,
    };
  }

  let preMarket = state;
  const entries: LedgerEntry[] = [];

  if (preMarket.phase === 'phase3_after_construction') {
    const step3 = resolveCovertStep3(preMarket, undefined, true);
    if (!step3.ok) {
      return { ok: false, error: step3.error, state };
    }
    preMarket = step3.state;
    entries.push(...step3.ledgerEntries);
  }

  const report = resolveMarket(preMarket, config, modifiers);
  let next: GameState = {
    ...preMarket,
    tiles: recomputeAllAttractions(preMarket.tiles, config),
  };

  // Step 4: Pay active Chapter 11 public service contracts ($200/yr) and award Park Prestige.
  for (const pid of next.playerOrder) {
    const player = getOwnValue(next.players, pid)!;
    if (player.publicServiceYearsRemaining <= 0) continue;
    next = updatePlayer(next, pid, (p) => ({
      ...p,
      cash: p.cash + PUBLIC_SERVICE_ANNUAL_PAYOUT,
    }));
    const psEntry = appendLedger(next, {
      step: 'step4_public_service',
      kind: 'public_service_benefit_paid',
      playerId: pid,
      cashDelta: PUBLIC_SERVICE_ANNUAL_PAYOUT,
      detail: {
        amount: PUBLIC_SERVICE_ANNUAL_PAYOUT,
        publicServiceYearsRemaining: player.publicServiceYearsRemaining,
      },
    });
    next = psEntry.state;
    entries.push(psEntry.entry);
  }

  for (const tile of next.tiles) {
    const tr = report.tiles[tile.index];
    if (!tr || tile.building?.type !== 'P') continue;
    for (const pid of next.playerOrder) {
      const pts = getOwnValue(tr.parkPrestigeAwarded, pid) ?? 0;
      if (pts <= 0) continue;
      next = updatePlayer(next, pid, (p) => ({
        ...p,
        prestige: p.prestige + pts,
      }));
      const appended = appendLedger(next, {
        step: 'step4_park_prestige',
        kind: 'park_prestige_awarded',
        playerId: pid,
        tileIndex: tile.index,
        detail: { prestigeAwarded: pts, prestigeAfter: getOwnValue(next.players, pid)!.prestige },
      });
      next = appended.state;
      entries.push(appended.entry);
    }
  }

  // Step 5: Credit NPC spot fees to city budget (actual, published, and termOperatingBudgetDelta).
  for (const districtId of DISTRICTS_CANONICAL) {
    const dr = report.districts[districtId];
    if (dr.spotFeesToNpcBudget <= 0) continue;
    const nextTermDelta = next.termOperatingBudgetDelta + dr.spotFeesToNpcBudget;
    next = {
      ...next,
      actualCityBudget: next.actualCityBudget + dr.spotFeesToNpcBudget,
      publishedCityBudget: next.publishedCityBudget + dr.spotFeesToNpcBudget,
      termOperatingBudgetDelta: nextTermDelta,
      activeTerm: next.activeTerm
        ? { ...next.activeTerm, operatingBudgetDelta: nextTermDelta }
        : null,
    };
    const appended = appendLedger(next, {
      step: 'step5_market',
      kind: 'npc_spot_fee_to_city',
      playerId: null,
      tileIndex: dr.hubTileIndex,
      detail: {
        districtId,
        amount: dr.spotFeesToNpcBudget,
        publishedCityBudgetAfter: next.publishedCityBudget,
        actualCityBudgetAfter: next.actualCityBudget,
      },
    });
    next = appended.state;
    entries.push(appended.entry);
  }

  // Log priority supply contract deliveries cleanly if any settled in Step 5.
  if (report.supplyContractDeliveries && report.supplyContractDeliveries.length > 0) {
    for (const del of report.supplyContractDeliveries) {
      const supEntry = appendLedger(next, {
        step: 'step5_supply_contracts',
        kind: 'supply_contract_settled',
        playerId: null,
        tileIndex: del.supplierTileIndex,
        detail: {
          contractId: del.contractId,
          supplierTileIndex: del.supplierTileIndex,
          recipientTileIndex: del.recipientTileIndex,
          contractedQty: del.contractedQty,
          deliveredQty: del.deliveredQty,
          shortfallQty: del.shortfallQty,
          grossPayment: del.grossPayment,
          shortfallPenalty: del.shortfallPenalty,
          netTransfer: del.netTransfer,
          crossDistrict: del.crossDistrict,
          hubsConnected: del.hubsConnected,
        },
      });
      next = supEntry.state;
      entries.push(supEntry.entry);
    }
  }

  // Steps 6 & 7: Record tile profit history P, pay CEO compensation, and distribute dividends/losses.
  for (const tile of next.tiles) {
    const tr = report.tiles[tile.index];
    if (!tr) continue;

    const isActiveTile =
      (tile.kind === 'buildable' && tile.building !== null) ||
      (tile.kind === 'hub' && isTileOwned(tile)) ||
      (tr.supplyContractNetCash ?? 0) !== 0 ||
      tr.ceoFee > 0 ||
      (tr.ceoSalaryOnLossAmount ?? 0) > 0;
    if (!isActiveTile) continue;

    // Record P in profitHistory before CEO compensation (buildings and owned hubs).
    if (tile.kind === 'buildable' && tile.building !== null) {
      next = updateTile(next, tile.index, (t) => ({
        ...t,
        building: {
          ...t.building!,
          profitHistory: [...t.building!.profitHistory, tr.profitP],
        },
      }));
    } else if (tile.kind === 'hub' && isTileOwned(tile)) {
      next = updateTile(next, tile.index, (t) => ({
        ...t,
        hubProfitHistory: [...t.hubProfitHistory, tr.profitP],
      }));
      if (tile.ownerCEO !== null && tr.postFeeRevenue > 0) {
        next = updatePlayer(next, tile.ownerCEO, (p) => ({
          ...p,
          cumulativeHubRevenue: p.cumulativeHubRevenue + tr.postFeeRevenue,
        }));
      }
    }

    const settledEntry = appendLedger(next, {
      step: 'step6_market_settlement',
      kind: 'market_tile_settled',
      playerId: tile.actingCEO,
      tileIndex: tile.index,
      detail: {
        buildingType: tr.buildingType,
        buildingLevel: tr.buildingLevel,
        preFeeRevenue: tr.preFeeRevenue,
        spotFeePaid: tr.spotFeePaid,
        spotFeeReceivedLocal: tr.spotFeeReceivedLocal,
        spotFeeReceivedExport: tr.spotFeeReceivedExport,
        hubBaseFee: tr.hubBaseFee,
        hubTransportFee: tr.hubTransportFee,
        postFeeRevenue: tr.postFeeRevenue,
        maintenance: tr.maintenance,
        adminRatePct: tr.adminRatePct,
        adminFee: tr.adminFee,
        profitP: tr.profitP,
        bankRetainedProfit: tr.bankRetainedProfit,
      },
    });
    next = settledEntry.state;
    entries.push(settledEntry.entry);

    const totalManagerComp = tr.ceoFee + (tr.ceoSalaryOnLossAmount ?? 0);
    if (tr.ceoFee > 0 && tr.ceoFeeRecipient !== null) {
      next = updatePlayer(next, tr.ceoFeeRecipient, (p) => ({
        ...p,
        cash: p.cash + tr.ceoFee,
      }));
      const feeEntry = appendLedger(next, {
        step: 'step7_profit_distribution',
        kind: 'ceo_fee_paid',
        playerId: tr.ceoFeeRecipient,
        tileIndex: tile.index,
        cashDelta: tr.ceoFee,
        detail: { profitP: tr.profitP, ceoFee: tr.ceoFee },
      });
      next = feeEntry.state;
      entries.push(feeEntry.entry);
    }

    if (
      (tr.ceoSalaryOnLossAmount ?? 0) > 0 &&
      tr.ceoSalaryOnLossPayer &&
      tr.ceoFeeRecipient !== null
    ) {
      const salAmt = tr.ceoSalaryOnLossAmount!;
      next = updatePlayer(next, tr.ceoSalaryOnLossPayer, (p) => ({
        ...p,
        cash: p.cash - salAmt,
      }));
      const paySalEntry = appendLedger(next, {
        step: 'step7_profit_distribution',
        kind: 'ceo_salary_on_loss_charged',
        playerId: tr.ceoSalaryOnLossPayer,
        tileIndex: tile.index,
        cashDelta: -salAmt,
        detail: { hiredCeo: tr.ceoFeeRecipient, amount: salAmt },
      });
      next = paySalEntry.state;
      entries.push(paySalEntry.entry);

      next = updatePlayer(next, tr.ceoFeeRecipient, (p) => ({
        ...p,
        cash: p.cash + salAmt,
      }));
      const recvSalEntry = appendLedger(next, {
        step: 'step7_profit_distribution',
        kind: 'ceo_fee_paid',
        playerId: tr.ceoFeeRecipient,
        tileIndex: tile.index,
        cashDelta: salAmt,
        detail: { profitP: tr.profitP, ceoFee: salAmt, salaryPaidOnLoss: true },
      });
      next = recvSalEntry.state;
      entries.push(recvSalEntry.entry);
    }

    // Track qualifying management fees for Professional Manager objective (GDD Section 10):
    // fees from CEO delegation OR management fees on tiles where manager owns < 50% shares.
    if (totalManagerComp > 0 && tr.ceoFeeRecipient !== null) {
      const isHiredDelegation =
        tile.ceoDelegation !== null &&
        tile.actingCEO === tile.ceoDelegation.hiredCeo &&
        tile.actingCEO !== tile.ownerCEO;
      const ownsUnderHalf =
        tile.totalShares > 0 &&
        2n * BigInt(getPlayerShares(tile, tr.ceoFeeRecipient)) < BigInt(tile.totalShares);
      if (isHiredDelegation || ownsUnderHalf) {
        next = updatePlayer(next, tr.ceoFeeRecipient, (p) => ({
          ...p,
          qualifyingManagementFeesEarned: p.qualifyingManagementFeesEarned + totalManagerComp,
        }));
      }
    }

    for (const pid of next.playerOrder) {
      const delta = getOwnValue(tr.shareholderCashDeltas, pid) ?? 0;
      if (delta === 0) continue;
      next = updatePlayer(next, pid, (p) => ({
        ...p,
        cash: p.cash + delta,
      }));
      const distEntry = appendLedger(next, {
        step: 'step7_profit_distribution',
        kind: delta > 0 ? 'tile_dividend_paid' : 'tile_loss_charged',
        playerId: pid,
        tileIndex: tile.index,
        cashDelta: delta,
        detail: {
          profitP: tr.profitP,
          shares: getPlayerShares(tile, pid),
          totalShares: tile.totalShares,
        },
      });
      next = distEntry.state;
      entries.push(distEntry.entry);
    }
  }

  // GDD Section 8: Clear antitrustMonitored once both thresholds cease to apply.
  for (const pid of next.playerOrder) {
    const p = getOwnValue(next.players, pid)!;
    if (p.antitrustMonitored) {
      const antiInfo = report.antitrust.players[pid];
      if (!antiInfo || !antiInfo.qualifies) {
        next = updatePlayer(next, pid, (cur) => ({
          ...cur,
          antitrustMonitored: false,
        }));
      }
    }
  }

  next = {
    ...next,
    phase: 'phase3_after_market',
    previousYearCityRevenue: report.cityEconomicRevenue,
    lastMarketReport: report,
  };

  return { ok: true, state: next, ledgerEntries: entries };
}
