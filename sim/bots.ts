import {
  COVERT_CONSTANTS,
  EVENT_CONSTANTS,
  MUNICIPAL_TENDER_CONSTANTS,
  POLITICS_CONSTANTS,
  applyCommand,
  ceilRatio,
  ceilRational,
  computeBookValue,
  floorRatio,
  floorRational,
  getFreeCash,
  getInsurancePremium,
  getMinimumSealedBid,
  getOwnValue,
  isTenderProgramYear,
  mulRational,
  nextInt,
  previewActions,
  rational,
  reconstructHypotheticalState,
  toSafeNumber,
  usesWave07Year0Setup,
  type BuildingType,
  type DistrictId,
  type GameCommand,
  type GameConfig,
  type MunicipalTenderPackageKey,
  type ObjectiveId,
  type PlayerId,
  type PlayerPrivateState,
  type PolicyTarget,
  type PublicState,
  type PublicTileState,
  type RoleId,
} from '../engine/index.ts';
import type {
  BotDecisionContext,
  BotPolicy,
  BotStepOutput,
  BotStrategyId,
  BotTenderDecisionRecord,
  TenderDecisionReason,
} from './types.ts';

interface StrategyProfile {
  readonly id: BotStrategyId;
  readonly label: string;
  readonly typeWeights: Readonly<Record<BuildingType, number>>;
  readonly hubAppetite: number;
  readonly borrowTarget: number;
  readonly minCashReserve: number;
  readonly overheatDeleverage: boolean;
  readonly insuranceHeatMin: number;
  readonly maxInsurancePolicies: number;
  readonly electionAppetite: number;
  readonly embezzlementChancePct: number;
  readonly strikeAppetitePct: number;
  readonly auditAppetitePct: number;
  readonly antitrustAppetitePct: number;
  readonly securityThresholdRev: number;
  readonly bidPremiumPct: number;
  readonly liquidationMaxPctBook: number;
  readonly retainDebtBelow400ChancePct: number;
}

const STRATEGY_PROFILES: Readonly<Record<BotStrategyId, StrategyProfile>> = Object.freeze({
  adaptive: {
    id: 'adaptive',
    label: 'Adaptive (GDD Balanced)',
    typeWeights: { R: 1.05, I: 1.05, C: 1.08, P: 0.92 },
    hubAppetite: 1.2,
    borrowTarget: 650,
    minCashReserve: 140,
    overheatDeleverage: true,
    insuranceHeatMin: 70,
    maxInsurancePolicies: 2,
    electionAppetite: 0.72,
    embezzlementChancePct: 18,
    strikeAppetitePct: 28,
    auditAppetitePct: 22,
    antitrustAppetitePct: 75,
    securityThresholdRev: 180,
    bidPremiumPct: 112,
    liquidationMaxPctBook: 74,
    retainDebtBelow400ChancePct: 28,
  },
  industrialist: {
    id: 'industrialist',
    label: 'Industrialist (I-Chain)',
    typeWeights: { R: 1.02, I: 1.32, C: 0.92, P: 0.55 },
    hubAppetite: 1.15,
    borrowTarget: 1050,
    minCashReserve: 90,
    overheatDeleverage: false,
    insuranceHeatMin: 74,
    maxInsurancePolicies: 2,
    electionAppetite: 0.35,
    embezzlementChancePct: 14,
    strikeAppetitePct: 32,
    auditAppetitePct: 16,
    antitrustAppetitePct: 58,
    securityThresholdRev: 195,
    bidPremiumPct: 118,
    liquidationMaxPctBook: 76,
    retainDebtBelow400ChancePct: 25,
  },
  merchant: {
    id: 'merchant',
    label: 'Merchant (C/R & Hubs)',
    typeWeights: { R: 1.18, I: 0.85, C: 1.32, P: 0.88 },
    hubAppetite: 1.45,
    borrowTarget: 750,
    minCashReserve: 120,
    overheatDeleverage: true,
    insuranceHeatMin: 72,
    maxInsurancePolicies: 2,
    electionAppetite: 0.45,
    embezzlementChancePct: 20,
    strikeAppetitePct: 24,
    auditAppetitePct: 20,
    antitrustAppetitePct: 72,
    securityThresholdRev: 175,
    bidPremiumPct: 120,
    liquidationMaxPctBook: 78,
    retainDebtBelow400ChancePct: 25,
  },
  credit_financier: {
    id: 'credit_financier',
    label: 'Credit Financier ($400 Leverage)',
    typeWeights: { R: 1.05, I: 1.15, C: 1.14, P: 0.65 },
    hubAppetite: 1.15,
    borrowTarget: 2400,
    minCashReserve: 25,
    overheatDeleverage: false,
    insuranceHeatMin: 74,
    maxInsurancePolicies: 2,
    electionAppetite: 0.35,
    embezzlementChancePct: 20,
    strikeAppetitePct: 22,
    auditAppetitePct: 16,
    antitrustAppetitePct: 62,
    securityThresholdRev: 210,
    bidPremiumPct: 132,
    liquidationMaxPctBook: 85,
    retainDebtBelow400ChancePct: 65,
  },
  civic_politician: {
    id: 'civic_politician',
    label: 'Civic Politician (Mayor & Parks)',
    typeWeights: { R: 1.12, I: 0.9, C: 1.08, P: 1.32 },
    hubAppetite: 1.0,
    borrowTarget: 550,
    minCashReserve: 160,
    overheatDeleverage: true,
    insuranceHeatMin: 74,
    maxInsurancePolicies: 1,
    electionAppetite: 0.85,
    embezzlementChancePct: 22,
    strikeAppetitePct: 30,
    auditAppetitePct: 30,
    antitrustAppetitePct: 82,
    securityThresholdRev: 170,
    bidPremiumPct: 112,
    liquidationMaxPctBook: 72,
    retainDebtBelow400ChancePct: 24,
  },
  conservative: {
    id: 'conservative',
    label: 'Conservative (Cash Fortress)',
    typeWeights: { R: 1.18, I: 0.98, C: 1.02, P: 1.05 },
    hubAppetite: 0.95,
    borrowTarget: 0,
    minCashReserve: 300,
    overheatDeleverage: true,
    insuranceHeatMin: 66,
    maxInsurancePolicies: 2,
    electionAppetite: 0.32,
    embezzlementChancePct: 0,
    strikeAppetitePct: 14,
    auditAppetitePct: 26,
    antitrustAppetitePct: 65,
    securityThresholdRev: 155,
    bidPremiumPct: 105,
    liquidationMaxPctBook: 68,
    retainDebtBelow400ChancePct: 0,
  },
});

function getPlayerSharesOnPublicTile(tile: PublicTileState, playerId: PlayerId): number {
  return getOwnValue(tile.shares, playerId) ?? 0;
}

function isPublicTileOwned(tile: PublicTileState): boolean {
  return tile.totalShares > 0;
}

function computePublicTileBook(tile: PublicTileState, config: GameConfig): number {
  if (tile.kind === 'corner') return 0;
  const listCost = tile.building ? tile.building.cumulativeListCost : 0;
  return computeBookValue(tile.basePrice, tile.attraction, listCost, {
    attractionStepNum: config.construction.bookLandAttractionStepNumerator,
    attractionStepDen: config.construction.bookLandAttractionStepDenominator,
    buildWeightNum: config.construction.bookBuildWeightNumerator,
    buildWeightDen: config.construction.bookBuildWeightDenominator,
  });
}

/**
 * Computes the viewer's own exact MaxDebt purely from PublicState + PlayerPrivateState.
 */
function computeViewerMaxDebt(
  pub: PublicState,
  priv: PlayerPrivateState,
): number {
  const viewerId = priv.viewerId;
  const pubPlayer = getOwnValue(pub.publicPlayers, viewerId);
  if (!pubPlayer) return 0;
  let eqNum = 0n;
  let eqDen = 1n;
  for (const tile of pub.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const owned = getPlayerSharesOnPublicTile(tile, viewerId);
    if (owned <= 0) continue;
    // Subtract shares actively pledged as collateral on viewer's own P2P loans (Wave 07C).
    let pledged = 0;
    for (const loan of priv.ownP2PLoans) {
      if (loan.status === 'active' && loan.borrowerId === viewerId && !loan.collateralSeized) {
        for (const lot of loan.pledgedCollateral) {
          if (lot.tileIndex === tile.index) pledged += lot.shareAmount;
        }
      }
    }
    const sh = Math.max(0, owned - pledged);
    if (sh <= 0) continue;
    const book = computePublicTileBook(tile, pub.config);
    const num = BigInt(book) * BigInt(sh);
    const den = BigInt(tile.totalShares);
    eqNum = eqNum * den + num * eqDen;
    eqDen = eqDen * den;
  }
  const threshold = 5000n;
  const tier1Num = eqNum <= threshold * eqDen ? eqNum : threshold * eqDen;
  const tier2Num = eqNum > threshold * eqDen ? eqNum - threshold * eqDen : 0n;
  // (tier1 + 0.60 * tier2) * credit / 1000
  const weightedNum = (100n * tier1Num + 60n * tier2Num) * BigInt(pubPlayer.creditScore);
  const weightedDen = 100n * 1000n * eqDen;
  return toSafeNumber(floorRational(rational(weightedNum, weightedDen)), 'botMaxDebt');
}

function computeViewerInsuranceLimit(pub: PublicState, priv: PlayerPrivateState, bankDebt: number): number {
  const viewerId = priv.viewerId;
  let ciNum = BigInt(bankDebt);
  let ciDen = 1n;
  for (const tile of pub.tiles) {
    if (
      tile.kind !== 'buildable' ||
      tile.totalShares <= 0 ||
      tile.building === null ||
      (tile.building.type !== 'C' && tile.building.type !== 'I')
    ) {
      continue;
    }
    const sh = getPlayerSharesOnPublicTile(tile, viewerId);
    if (sh <= 0) continue;
    const book = computePublicTileBook(tile, pub.config);
    const num = BigInt(book) * BigInt(sh);
    const den = BigInt(tile.totalShares);
    ciNum = ciNum * den + num * ciDen;
    ciDen = ciDen * den;
  }
  const raw = Number(ciNum / (1000n * ciDen));
  return Math.min(3, Math.max(0, raw));
}

function estimatePublicAssetWealth(pub: PublicState, playerId: PlayerId): number {
  let total = 0;
  for (const tile of pub.tiles) {
    if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
    const sh = getPlayerSharesOnPublicTile(tile, playerId);
    if (sh <= 0) continue;
    const book = computePublicTileBook(tile, pub.config);
    total += Math.floor((book * sh) / tile.totalShares);
  }
  const p = getOwnValue(pub.publicPlayers, playerId);
  return total + (p ? p.prestige : 0);
}

function findPublicLeader(pub: PublicState, excludeId?: PlayerId): PlayerId | null {
  let bestId: PlayerId | null = null;
  let bestScore = -Infinity;
  for (const pid of pub.playerOrder) {
    if (pid === excludeId) continue;
    const assetScore = estimatePublicAssetWealth(pub, pid);
    // Compute owned post-fee revenue directly from lastMarketReport (independent of antitrust toggles
    // so single-variable antitrust comparisons have zero heuristic confounding).
    let revScore = 0;
    if (pub.lastMarketReport !== null) {
      for (const tile of pub.tiles) {
        if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
        const sh = getPlayerSharesOnPublicTile(tile, pid);
        if (sh <= 0) continue;
        const tr = pub.lastMarketReport.tiles[tile.index];
        if (!tr) continue;
        revScore += (tr.postFeeRevenue * sh) / tile.totalShares;
      }
    }
    const combined = assetScore + revScore * 3;
    if (combined > bestScore) {
      bestScore = combined;
      bestId = pid;
    }
  }
  return bestId;
}

function isViewerBehindLeader(pub: PublicState, viewerId: PlayerId): boolean {
  const leader = findPublicLeader(pub);
  if (leader === null || leader === viewerId) return false;
  const own = estimatePublicAssetWealth(pub, viewerId);
  const top = estimatePublicAssetWealth(pub, leader);
  return top > own + 150;
}

function computePublicStrikeFee(pub: PublicState, tileIndex: number): number {
  const tile = pub.tiles[tileIndex];
  if (!tile || tile.kind !== 'buildable' || tile.building === null) return Infinity;
  const prevGross = pub.lastMarketReport?.tiles[tileIndex]?.preFeeRevenue ?? 0;
  const baseCap = pub.config.buildings[tile.building.type].baseCap[tile.building.level - 1] ?? 0;
  const refRev = Math.max(
    prevGross,
    ceilRatio(baseCap * COVERT_CONSTANTS.strikeCapFloorNum, COVERT_CONSTANTS.strikeCapFloorDen),
  );
  const regular =
    COVERT_CONSTANTS.strikeBaseFixed +
    ceilRatio(refRev * COVERT_CONSTANTS.strikeRefRevNum, COVERT_CONSTANTS.strikeRefRevDen);
  if (pub.year === pub.config.years.totalYears) {
    return ceilRatio(
      regular * COVERT_CONSTANTS.strikeYear12MultNum,
      COVERT_CONSTANTS.strikeYear12MultDen,
    );
  }
  return regular;
}

function countDistrictBuildings(
  pub: PublicState,
  district: DistrictId,
): Readonly<Record<BuildingType, number>> {
  const counts: Record<BuildingType, number> = { R: 0, I: 0, C: 0, P: 0 };
  for (const t of pub.tiles) {
    if (t.district === district && t.building !== null) {
      counts[t.building.type] += t.building.level;
    }
  }
  return counts;
}

function scoreYear0Tile(
  pub: PublicState,
  tile: PublicTileState,
  profile: StrategyProfile,
): number {
  const dCfg = pub.config.map.districts.find((d) => d.id === tile.district)!;
  const kRatio = dCfg.kNumerator / dCfg.kDenominator;
  const nearHub = Math.abs(tile.index - dCfg.hubTile) === 1;
  let score = kRatio * 100 - tile.basePrice * 0.08;
  if (nearHub) {
    score += profile.id === 'merchant' || profile.id === 'adaptive' ? 28 : 12;
  }
  if (profile.id === 'industrialist' && tile.district === 'Q2') score += 22;
  if (profile.id === 'civic_politician' && tile.district === 'Q1') score += 18;
  if (profile.id === 'conservative' && tile.district === 'Q1') score += 15;
  // Slight preference for plots with open neighbors for future adjacency synergy.
  const left = pub.tiles[tile.index - 1];
  const right = pub.tiles[tile.index + 1];
  if (left && left.kind === 'buildable' && !isPublicTileOwned(left)) score += 4;
  if (right && right.kind === 'buildable' && !isPublicTileOwned(right)) score += 4;
  return score;
}

function computePublicEffectiveBuildCost(
  listCost: number,
  buildingType: BuildingType,
  pub: PublicState,
  viewerRole: RoleId | null,
): number {
  let factor = rational(1, 1);
  if (pub.config.modules.rolesEnabled && viewerRole === 'builder') {
    factor = mulRational(
      factor,
      rational(EVENT_CONSTANTS.builderDiscountNum, EVENT_CONSTANTS.builderDiscountDen),
    );
  }
  const activeEvent = pub.config.modules.eventsEnabled ? pub.activeEvent : null;
  if (activeEvent === 'materials_price_spike') {
    factor = mulRational(
      factor,
      rational(EVENT_CONSTANTS.materialsPriceSpikeNum, EVENT_CONSTANTS.materialsPriceSpikeDen),
    );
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
  }
  if (factor.n === factor.d) return listCost;
  return toSafeNumber(
    ceilRational(mulRational(rational(listCost, 1), factor)),
    'botEffectiveBuildCost',
  );
}

const ROLE_PREFERENCES: Readonly<Record<BotStrategyId, readonly RoleId[]>> = Object.freeze({
  adaptive: ['builder', 'infrastructure_king', 'banker', 'politician', 'shark', 'media_mogul'],
  industrialist: ['builder', 'infrastructure_king', 'shark', 'banker', 'media_mogul', 'politician'],
  merchant: ['infrastructure_king', 'builder', 'shark', 'media_mogul', 'banker', 'politician'],
  credit_financier: ['banker', 'shark', 'builder', 'infrastructure_king', 'politician', 'media_mogul'],
  civic_politician: ['politician', 'media_mogul', 'infrastructure_king', 'banker', 'builder', 'shark'],
  conservative: ['banker', 'media_mogul', 'builder', 'infrastructure_king', 'shark', 'politician'],
});

const OBJECTIVE_PREFERENCES: Readonly<Record<BotStrategyId, readonly ObjectiveId[]>> = Object.freeze({
  adaptive: [
    'supply_chain_network',
    'district_overlord',
    'transit_tycoon',
    'wall_street_phantom',
    'professional_manager',
    'industrial_king',
    'green_architect',
    'city_creditor',
    'cash_fortress',
    'recession_hunter',
    'guardian_of_justice',
    'supreme_leader',
  ],
  industrialist: [
    'industrial_king',
    'supply_chain_network',
    'district_overlord',
    'transit_tycoon',
    'recession_hunter',
    'wall_street_phantom',
    'city_creditor',
    'cash_fortress',
    'professional_manager',
    'green_architect',
    'guardian_of_justice',
    'supreme_leader',
  ],
  merchant: [
    'transit_tycoon',
    'supply_chain_network',
    'district_overlord',
    'wall_street_phantom',
    'recession_hunter',
    'cash_fortress',
    'industrial_king',
    'green_architect',
    'city_creditor',
    'professional_manager',
    'guardian_of_justice',
    'supreme_leader',
  ],
  credit_financier: [
    'city_creditor',
    'recession_hunter',
    'wall_street_phantom',
    'district_overlord',
    'supply_chain_network',
    'transit_tycoon',
    'industrial_king',
    'guardian_of_justice',
    'professional_manager',
    'cash_fortress',
    'green_architect',
    'supreme_leader',
  ],
  civic_politician: [
    'green_architect',
    'supreme_leader',
    'guardian_of_justice',
    'district_overlord',
    'professional_manager',
    'cash_fortress',
    'transit_tycoon',
    'supply_chain_network',
    'city_creditor',
    'wall_street_phantom',
    'recession_hunter',
    'industrial_king',
  ],
  conservative: [
    'cash_fortress',
    'green_architect',
    'district_overlord',
    'city_creditor',
    'guardian_of_justice',
    'transit_tycoon',
    'supply_chain_network',
    'wall_street_phantom',
    'professional_manager',
    'recession_hunter',
    'industrial_king',
    'supreme_leader',
  ],
});

function buildPolicy(profile: StrategyProfile): BotPolicy {
  return {
    id: profile.id,
    label: profile.label,

    chooseYear0Draft(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      const available = pub.tiles.filter(
        (t) =>
          t.kind === 'buildable' &&
          !isPublicTileOwned(t) &&
          (t.district === 'Q1' || t.district === 'Q2') &&
          priv.freeCash >= t.basePrice,
      );
      if (available.length === 0) {
        return {
          commands: [{ type: 'year0_draft_land_timeout', playerId: priv.viewerId }],
          rng,
        };
      }
      let bestTile = available[0]!;
      let bestScore = -Infinity;
      for (const tile of available) {
        const jitter = nextInt(rng, 11);
        rng = jitter.state;
        const sc = scoreYear0Tile(pub, tile, profile) + jitter.value * 0.5;
        if (sc > bestScore) {
          bestScore = sc;
          bestTile = tile;
        }
      }
      return {
        commands: [
          {
            type: 'year0_draft_land',
            playerId: priv.viewerId,
            tileIndex: bestTile.index,
          },
        ],
        rng,
      };
    },

    chooseYear0Role(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      const rng = ctx.rng;
      if (pub.phase !== 'year0_role_draft' || pub.availableRoles.length === 0) {
        return { commands: [], rng };
      }
      const prefs = ROLE_PREFERENCES[profile.id];
      const chosen = prefs.find((r) => pub.availableRoles.includes(r)) ?? pub.availableRoles[0]!;
      return {
        commands: [
          {
            type: 'year0_select_role',
            playerId: priv.viewerId,
            role: chosen,
          },
        ],
        rng,
      };
    },

    chooseYear0Objective(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      const rng = ctx.rng;
      if (
        pub.phase !== 'year0_objective_draft' ||
        priv.secretObjective !== null ||
        priv.objectiveCandidates.length === 0
      ) {
        return { commands: [], rng };
      }
      const prefs = OBJECTIVE_PREFERENCES[profile.id];
      let bestObj = priv.objectiveCandidates[0]!;
      let bestRank = prefs.indexOf(bestObj);
      if (bestRank < 0) bestRank = 999;
      for (const cand of priv.objectiveCandidates) {
        const rank = prefs.indexOf(cand);
        const effRank = rank < 0 ? 999 : rank;
        if (effRank < bestRank) {
          bestRank = effRank;
          bestObj = cand;
        }
      }
      return {
        commands: [
          {
            type: 'year0_select_objective',
            playerId: priv.viewerId,
            objective: bestObj,
          },
        ],
        rng,
      };
    },

    chooseElectionBallot(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      if (!pub.config.modules.politicsEnabled || !pub.electionPending || pub.electionResolved) {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      const eligible = pub.playerOrder.filter(
        (pid) =>
          (getOwnValue(pub.publicPlayers, pid)?.consecutiveMayorTerms ?? 0) <
          POLITICS_CONSTANTS.maxConsecutiveTerms,
      );
      if (eligible.length === 0) return { commands: [], rng };

      const selfEligible = eligible.includes(viewerId);
      const leaderId = findPublicLeader(pub);
      const behind = isViewerBehindLeader(pub, viewerId);

      let candidateId = selfEligible ? viewerId : eligible[0]!;
      if (!selfEligible) {
        // Vote for the weakest eligible rival (anti-leader coalition).
        let weakest = eligible[0]!;
        let minWealth = Infinity;
        for (const pid of eligible) {
          const w = estimatePublicAssetWealth(pub, pid);
          if (w < minWealth) {
            minWealth = w;
            weakest = pid;
          }
        }
        candidateId = weakest;
      }

      // Choose exact perfect-square campaign spend (0, 100, 400, 900) so no dollar is wasted.
      let spend = 0;
      if (selfEligible) {
        const roll = nextInt(rng, 100);
        rng = roll.state;
        const desire =
          profile.electionAppetite +
          (behind ? 0.2 : 0) +
          (leaderId === viewerId ? -0.1 : 0);
        const budgetAvailable = Math.max(0, priv.freeCash - profile.minCashReserve);
        if (desire >= 0.95 && budgetAvailable >= 1600 && roll.value < 35) {
          spend = 900;
        } else if (desire >= 0.65 && budgetAvailable >= 550 && roll.value < 55) {
          spend = 400;
        } else if (desire >= 0.35 && budgetAvailable >= 150 && roll.value < 55) {
          spend = 100;
        }
      }

      return {
        commands: [
          {
            type: 'submit_election_bid',
            playerId: viewerId,
            candidateId,
            campaignSpend: spend,
          },
        ],
        rng,
      };
    },

    chooseMayorDecrees(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      if (
        !pub.config.modules.politicsEnabled ||
        pub.activeMayorId !== priv.viewerId ||
        pub.publicDecreeWindowClosed ||
        pub.vetoWindowClosed
      ) {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      const actualBudget = priv.actualCityBudget ?? pub.publishedCityBudget;
      const commands: GameCommand[] = [];
      let reservedPublic = 0;

      // 1) Major decree: Stimulus during recession (if >= $500 possible), else Subsidy on own top type,
      // else Inspection targeting leader's top type/district.
      const n = pub.playerOrder.length;
      const maxStimulus = Math.floor(
        (actualBudget * POLITICS_CONSTANTS.stimulusMaxBudgetNum) /
          POLITICS_CONSTANTS.stimulusMaxBudgetDen,
      );
      const roundedMaxStim = Math.floor(maxStimulus / n) * n;

      if (
        pub.isRecession &&
        roundedMaxStim >= POLITICS_CONSTANTS.stimulusRecessionHeatThreshold
      ) {
        commands.push({
          type: 'issue_mayor_decree',
          playerId: viewerId,
          decree: { kind: 'stimulus', amount: roundedMaxStim },
        });
        reservedPublic += roundedMaxStim;
      } else {
        // Count viewer's own R/I/C holdings by type and district.
        const ownByType: Record<'R' | 'I' | 'C', number> = { R: 0, I: 0, C: 0 };
        for (const t of pub.tiles) {
          if (t.kind === 'buildable' && t.building !== null && t.building.type !== 'P') {
            const sh = getPlayerSharesOnPublicTile(t, viewerId);
            if (sh > 0 && t.totalShares > 0) {
              ownByType[t.building.type] += (t.building.level * sh) / t.totalShares;
            }
          }
        }
        const bestType = (['C', 'I', 'R'] as Array<'C' | 'I' | 'R'>).sort(
          (a, b) => ownByType[b] - ownByType[a],
        )[0]!;

        const rivalId = findPublicLeader(pub, viewerId);
        const preferInspectionRoll = nextInt(rng, 100);
        rng = preferInspectionRoll.state;
        const mayorIsTrailing = rivalId !== null && isViewerBehindLeader(pub, viewerId);
        const tryInspectionFirst = mayorIsTrailing && preferInspectionRoll.value < 35;

        let issuedMajor = false;
        if (tryInspectionFirst && rivalId !== null) {
          const rivalByType: Record<'R' | 'I' | 'C', number> = { R: 0, I: 0, C: 0 };
          for (const t of pub.tiles) {
            if (t.kind === 'buildable' && t.building !== null && t.building.type !== 'P') {
              const sh = getPlayerSharesOnPublicTile(t, rivalId);
              if (sh > 0 && t.totalShares > 0) {
                rivalByType[t.building.type] += (t.building.level * sh) / t.totalShares;
              }
            }
          }
          const candidates: PolicyTarget[] = (['C', 'I', 'R'] as Array<'C' | 'I' | 'R'>)
            .filter((bt) => rivalByType[bt] > ownByType[bt])
            .sort((a, b) => rivalByType[b] - rivalByType[a])
            .map((bt) => ({ targetType: 'building', target: bt }));

          const allowed = candidates.find(
            (c) =>
              pub.lastInspectionTarget === null ||
              pub.lastInspectionTarget.targetType !== c.targetType ||
              pub.lastInspectionTarget.target !== c.target,
          );
          if (allowed) {
            commands.push({
              type: 'issue_mayor_decree',
              playerId: viewerId,
              decree: {
                kind: 'inspection',
                targetType: allowed.targetType,
                target: allowed.target,
              },
            });
            issuedMajor = true;
          }
        }

        if (!issuedMajor && actualBudget >= POLITICS_CONSTANTS.subsidyCost && ownByType[bestType] > 0) {
          commands.push({
            type: 'issue_mayor_decree',
            playerId: viewerId,
            decree: { kind: 'subsidy', targetType: 'building', target: bestType },
          });
          reservedPublic += POLITICS_CONSTANTS.subsidyCost;
          issuedMajor = true;
        }

        if (!issuedMajor && rivalId !== null) {
          const rivalByType: Record<'R' | 'I' | 'C', number> = { R: 0, I: 0, C: 0 };
          for (const t of pub.tiles) {
            if (t.kind === 'buildable' && t.building !== null && t.building.type !== 'P') {
              const sh = getPlayerSharesOnPublicTile(t, rivalId);
              if (sh > 0 && t.totalShares > 0) {
                rivalByType[t.building.type] += (t.building.level * sh) / t.totalShares;
              }
            }
          }
          const candidates: PolicyTarget[] = (['C', 'I', 'R'] as Array<'C' | 'I' | 'R'>)
            .filter((bt) => rivalByType[bt] > ownByType[bt])
            .sort((a, b) => rivalByType[b] - rivalByType[a])
            .map((bt) => ({ targetType: 'building', target: bt }));

          const allowed = candidates.find(
            (c) =>
              pub.lastInspectionTarget === null ||
              pub.lastInspectionTarget.targetType !== c.targetType ||
              pub.lastInspectionTarget.target !== c.target,
          );
          if (allowed) {
            commands.push({
              type: 'issue_mayor_decree',
              playerId: viewerId,
              decree: {
                kind: 'inspection',
                targetType: allowed.targetType,
                target: allowed.target,
              },
            });
          }
        }
      }

      // 2) Minor decree: Embezzlement (risk-weighted, Years < 12) OR Rate Adjustment (+/- 2pp).
      const postReserve = Math.max(0, actualBudget - reservedPublic);
      const embCap = Math.min(
        Math.floor(
          (postReserve * POLITICS_CONSTANTS.embezzlementCapNum) /
            POLITICS_CONSTANTS.embezzlementCapDen,
        ),
        POLITICS_CONSTANTS.embezzlementCapMax,
      );
      const embRoll = nextInt(rng, 100);
      rng = embRoll.state;

      if (
        pub.year < pub.config.years.totalYears &&
        embCap >= 100 &&
        embRoll.value < profile.embezzlementChancePct
      ) {
        // Take 50%–100% of cap (at least $100) to exercise realistic embezzlement/audit dynamics.
        const takeAmt = Math.min(embCap, Math.max(100, floorRatio(embCap * 75, 100)));
        commands.push({
          type: 'issue_mayor_decree',
          playerId: viewerId,
          decree: { kind: 'embezzlement', amount: takeAmt },
        });
      } else if (priv.bankDebt >= 300) {
        commands.push({
          type: 'issue_mayor_decree',
          playerId: viewerId,
          decree: { kind: 'rate_adjustment', deltaPct: -2 },
        });
      } else if (priv.bankDebt === 0 && pub.heat >= 60) {
        commands.push({
          type: 'issue_mayor_decree',
          playerId: viewerId,
          decree: { kind: 'rate_adjustment', deltaPct: 2 },
        });
      }

      return { commands, rng };
    },

    chooseVetoVotes(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      const rng = ctx.rng;
      if (
        !pub.config.modules.politicsEnabled ||
        pub.vetoWindowClosed ||
        pub.activeMayorId === priv.viewerId
      ) {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      const commands: GameCommand[] = [];
      for (const d of pub.publicDecrees) {
        if (d.year !== pub.year || d.status !== 'pending_veto' || !d.vetoable) continue;
        let approveVeto = false;
        if (d.decree.kind === 'inspection') {
          // Veto if inspection hits one of viewer's own buildings/districts.
          const hurtsMe = pub.tiles.some(
            (t) =>
              t.kind === 'buildable' &&
              t.building !== null &&
              getPlayerSharesOnPublicTile(t, viewerId) > 0 &&
              ((d.decree.kind === 'inspection' &&
                d.decree.targetType === 'building' &&
                t.building.type === d.decree.target) ||
                (d.decree.kind === 'inspection' &&
                  d.decree.targetType === 'district' &&
                  t.district === d.decree.target)),
          );
          approveVeto = hurtsMe;
        } else if (d.decree.kind === 'subsidy') {
          const helpsMe = pub.tiles.some(
            (t) =>
              t.kind === 'buildable' &&
              t.building !== null &&
              getPlayerSharesOnPublicTile(t, viewerId) > 0 &&
              ((d.decree.kind === 'subsidy' &&
                d.decree.targetType === 'building' &&
                t.building.type === d.decree.target) ||
                (d.decree.kind === 'subsidy' &&
                  d.decree.targetType === 'district' &&
                  t.district === d.decree.target)),
          );
          const mayorIsLeader = findPublicLeader(pub) === d.mayorId;
          approveVeto = !helpsMe && mayorIsLeader;
        } else if (d.decree.kind === 'rate_adjustment') {
          approveVeto =
            (d.decree.deltaPct > 0 && priv.bankDebt >= 300) ||
            (d.decree.deltaPct < 0 && priv.bankDebt === 0 && findPublicLeader(pub) === d.mayorId);
        } else if (d.decree.kind === 'stimulus') {
          // Players generally welcome free cash unless mayor is runaway leader outside recession.
          approveVeto = !pub.isRecession && findPublicLeader(pub) === d.mayorId;
        }
        commands.push({
          type: 'vote_veto',
          playerId: viewerId,
          decreeId: d.id,
          approve: approveVeto,
        });
      }
      return { commands, rng };
    },

    chooseLiquidationBids(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      if (pub.liquidationAuctionsClosed || priv.apRemaining < 1) {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      let freeCash = priv.freeCash;
      let ap = priv.apRemaining;
      const commands: GameCommand[] = [];

      interface PublicLotOpportunity {
        readonly lotId: string;
        readonly tileIndex: number;
        readonly floor: number;
        readonly fairValue: number;
      }

      const opps: PublicLotOpportunity[] = [];
      for (const bLot of pub.bankLiquidationLots) {
        const stakeBook = Math.floor((bLot.tileBookValue * bLot.bankShares) / bLot.totalShares);
        opps.push({
          lotId: bLot.lotId,
          tileIndex: bLot.tileIndex,
          floor: bLot.auctionFloor,
          fairValue: floorRatio(stakeBook * profile.liquidationMaxPctBook, 100),
        });
      }
      for (const aLot of pub.antitrustForcedLots) {
        if (
          aLot.auctionYear !== pub.year ||
          aLot.status !== 'pending_auction' ||
          aLot.defendantId === viewerId
        ) {
          continue;
        }
        const tile = pub.tiles[aLot.tileIndex];
        if (!tile || tile.totalShares <= 0) continue;
        const book = computePublicTileBook(tile, pub.config);
        const floor = toSafeNumber(
          floorRational(
            rational(
              50n * BigInt(book) * BigInt(aLot.sharesLocked),
              100n * BigInt(tile.totalShares),
            ),
          ),
          'botAntiFloor',
        );
        const stakeBook = Math.floor((book * aLot.sharesLocked) / tile.totalShares);
        opps.push({
          lotId: aLot.id,
          tileIndex: aLot.tileIndex,
          floor,
          fairValue: floorRatio(stakeBook * profile.liquidationMaxPctBook, 100),
        });
      }

      opps.sort((a, b) => (b.fairValue - b.floor) - (a.fairValue - a.floor) || a.tileIndex - b.tileIndex);

      for (const opp of opps) {
        if (ap < 1) break;
        if (opp.floor <= 0 || opp.fairValue < opp.floor) continue;
        const maxSpend = freeCash - Math.floor(profile.minCashReserve / 2);
        if (maxSpend < opp.floor) continue;
        const jitter = nextInt(rng, 21);
        rng = jitter.state;
        const targetBid = Math.min(
          maxSpend,
          Math.max(opp.floor, Math.min(opp.fairValue, opp.floor + Math.floor(((opp.fairValue - opp.floor) * (50 + jitter.value)) / 100))),
        );
        if (targetBid < opp.floor) continue;
        commands.push({
          type: 'submit_liquidation_bid',
          playerId: viewerId,
          tileIndex: opp.tileIndex,
          lotId: opp.lotId,
          bidAmount: targetBid,
        });
        freeCash -= targetBid;
        ap -= 1;
        // Keep at least 1 AP for building/core actions unless huge bargain.
        if (ap <= 1) break;
      }

      return { commands, rng };
    },

    chooseNegotiationActions(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      const viewerId = priv.viewerId;
      const config = pub.config;
      const pubPlayer = getOwnValue(pub.publicPlayers, viewerId)!;
      const remainingYears = Math.max(1, config.years.totalYears - pub.year + 1);

      const commands: GameCommand[] = [];
      let freeCash = priv.freeCash;
      let bankDebt = priv.bankDebt;
      let ap = priv.apRemaining;

      const maxDebt = computeViewerMaxDebt(pub, priv);
      const canBorrow = !pub.isRecession && pubPlayer.loanBanYears === 0;

      // 1) Banking & Credit Management (including explicit behavior around $400 threshold!)
      if (bankDebt > 0) {
        const isYear12 = pub.year === config.years.totalYears;
        const shouldDeleverage =
          isYear12 ||
          (profile.overheatDeleverage && (pub.macroState === 'overheat' || pub.macroState === 'recession'));

        if (shouldDeleverage) {
          const retainRoll = nextInt(rng, 100);
          rng = retainRoll.state;
          // Credit-focused strategies occasionally test retaining partial debt ($1-$399 or $400) when climbing credit.
          let targetDebt = 0;
          if (
            pubPlayer.creditScore < config.players.maxCreditScore &&
            bankDebt >= 400 &&
            retainRoll.value < profile.retainDebtBelow400ChancePct
          ) {
            if (config.rules.creditCheckMode === 'start_only') {
              // Legacy strategy behavior: retain minimal $1–$50 debt (or $350-$399) to test start_only vs both_ends!
              const smallRoll = nextInt(rng, 2);
              rng = smallRoll.state;
              targetDebt = smallRoll.value === 0 ? 1 : 399;
            } else {
              // Under both_ends, either hold $400 if worthwhile or test $399 paydown boundary.
              const edgeRoll = nextInt(rng, 100);
              rng = edgeRoll.state;
              targetDebt = edgeRoll.value < 60 ? 400 : 399;
            }
          }
          const repayNeed = Math.max(0, bankDebt - targetDebt);
          const repayCap = Math.max(0, freeCash - Math.min(profile.minCashReserve, 120));
          const repayAmt = Math.min(repayNeed, repayCap);
          if (repayAmt > 0) {
            commands.push({ type: 'bank_repay', playerId: viewerId, amount: repayAmt });
            freeCash -= repayAmt;
            bankDebt -= repayAmt;
          }
        } else if (
          freeCash > profile.minCashReserve + (profile.id === 'credit_financier' ? 1800 : 700) &&
          bankDebt > 400
        ) {
          // Excess cash paydown while keeping $400 (or occasionally dipping to $350-$399).
          const dipRoll = nextInt(rng, 100);
          rng = dipRoll.state;
          const floorKeep =
            pubPlayer.creditScore < config.players.maxCreditScore
              ? dipRoll.value < 25
                ? 380
                : 400
              : 0;
          const repayAmt = Math.min(
            Math.max(0, bankDebt - floorKeep),
            freeCash - profile.minCashReserve - (profile.id === 'credit_financier' ? 1200 : 500),
          );
          if (repayAmt > 0) {
            commands.push({ type: 'bank_repay', playerId: viewerId, amount: repayAmt });
            freeCash -= repayAmt;
            bankDebt -= repayAmt;
          }
        }
      }

      if (canBorrow && pub.year < config.years.totalYears) {
        const room = Math.max(0, maxDebt - bankDebt);
        const macroAllowsBorrow =
          pub.macroState === 'recovery' ||
          pub.macroState === 'boom' ||
          (!profile.overheatDeleverage && pub.macroState === 'overheat');
        if (room > 0 && macroAllowsBorrow && profile.borrowTarget > 0) {
          // Target maintaining >= $400 debt for credit-building or funding aggressive expansion.
          let desiredDebt = profile.borrowTarget;
          if (profile.id === 'credit_financier') {
            // High-leverage financier pushes up to ~85% of MaxDebt when expanding in Years 1-9.
            desiredDebt =
              pub.year <= 9
                ? Math.max(desiredDebt, Math.floor((maxDebt * 85) / 100))
                : Math.min(desiredDebt, 1000);
          } else if (pub.macroState === 'overheat') {
            desiredDebt = Math.min(desiredDebt, 650);
          }
          const needCash = Math.max(0, (profile.id === 'credit_financier' ? 900 : 500) - freeCash);
          const borrowGoal = Math.max(desiredDebt - bankDebt, needCash);
          const borrowAmt = Math.min(room, borrowGoal);
          if (borrowAmt >= 100) {
            commands.push({ type: 'bank_borrow', playerId: viewerId, amount: borrowAmt });
            freeCash += borrowAmt;
            bankDebt += borrowAmt;
          }
        }
      }

      // 2) Recession Insurance (only when Heat is genuinely elevated and exposure warrants hedging).
      if (config.modules.insuranceEnabled && !pub.isRecession) {
        const premium = getInsurancePremium(pub.heat, pub.isRecession);
        const minHeatForYear =
          pub.year === config.years.totalYears
            ? Math.max(profile.insuranceHeatMin, 76)
            : profile.insuranceHeatMin;
        if (premium !== null && pub.heat >= minHeatForYear) {
          const activePolicies = priv.ownInsurancePolicies.filter(
            (p) => p.status === 'active' && p.expiresYear >= pub.year,
          ).length;
          const limit = computeViewerInsuranceLimit(pub, priv, bankDebt);
          const exposed = bankDebt >= 400 || limit >= 2;
          const desiredPolicies = exposed
            ? Math.min(limit, profile.maxInsurancePolicies)
            : 0;
          for (let k = activePolicies; k < desiredPolicies; k++) {
            if (freeCash >= premium + 200) {
              commands.push({ type: 'buy_insurance', playerId: viewerId });
              freeCash -= premium;
            }
          }
        }
      }

      // 3) Evaluate candidate Construction & Upgrades using heuristic pre-ranking + exact previewActions!
      const usedBuildTiles = new Set<number>();
      const buildableOwnTiles = pub.tiles.filter(
        (t) =>
          t.kind === 'buildable' &&
          t.actingCEO === viewerId &&
          t.acquiredYear !== null &&
          t.acquiredYear < pub.year &&
          t.constructionActionYear !== pub.year,
      );

      const ownedTotalPlots = pub.tiles.filter(
        (t) => (t.kind === 'buildable' || t.kind === 'hub') && t.ownerCEO === viewerId,
      ).length;
      const maxDesiredPlots =
        profile.id === 'credit_financier'
          ? 9
          : profile.id === 'merchant' || profile.id === 'industrialist'
            ? 7
            : 6;
      const unownedTiles = pub.tiles.filter(
        (t) => (t.kind === 'buildable' || t.kind === 'hub') && !isPublicTileOwned(t),
      );
      const noLateCutoffs = Boolean(ctx.botBehaviorFlags?.disableLateActionCutoffs);
      const wantsLandExpansion =
        (noLateCutoffs || pub.year <= config.years.totalYears - 2) &&
        ownedTotalPlots < maxDesiredPlots &&
        unownedTiles.some(
          (t) => freeCash >= getMinimumSealedBid(t.basePrice, config) + profile.minCashReserve,
        );

      interface PreCandidate {
        readonly bucket: string;
        readonly preScore: number;
        readonly cost: number;
        readonly tileIndex: number;
        readonly bType: BuildingType;
        readonly isUpgrade: boolean;
        readonly dCounts: Readonly<Record<BuildingType, number>> | null;
        readonly cmd: GameCommand;
      }

      interface ScoredAction {
        readonly score: number;
        readonly cost: number;
        readonly tileIndex: number;
        readonly cmd: GameCommand;
        readonly totalNetDelta: number;
      }

      // Reserve 1 AP for land/hub expansion in early-mid years if we have few plots and cash to bid.
      const reserveApForLand = wantsLandExpansion && ownedTotalPlots < 4 && ap >= 2 ? 1 : 0;
      const maxBuildOps = Math.min(2, Math.max(0, ap - reserveApForLand));
      let baselineNetDelta = 0;

      for (let op = 0; op < maxBuildOps; op++) {
        if (ap - reserveApForLand < 1) break;
        const preCandidates: PreCandidate[] = [];

        for (const tile of buildableOwnTiles) {
          if (usedBuildTiles.has(tile.index)) continue;
          const dCounts = tile.district ? countDistrictBuildings(pub, tile.district) : null;
          const dCfg = tile.district
            ? config.map.districts.find((d) => d.id === tile.district)
            : undefined;
          const kMult = dCfg ? dCfg.kNumerator / dCfg.kDenominator : 1;

          if (tile.building === null) {
            const typesToTry: readonly BuildingType[] =
              !noLateCutoffs && pub.year === config.years.totalYears
                ? ['I', 'R']
                : ['R', 'I', 'C', 'P'];
            for (const bType of typesToTry) {
              const listCost = config.buildings[bType].listPrices[0]!;
              const cost = computePublicEffectiveBuildCost(listCost, bType, pub, pubPlayer.role);
              if (freeCash < cost + Math.min(profile.minCashReserve, 80)) continue;
              let preScore =
                kMult * 60 +
                tile.attraction * (bType === 'I' ? 2 : 12) -
                cost * 0.12;
              if (dCounts) {
                if (bType === 'R' && dCounts.I + dCounts.C >= dCounts.R) preScore += 45;
                if (bType === 'C' && dCounts.I > 0 && dCounts.C === 0) preScore += 45;
                if (bType === 'I' && dCounts.C > 0 && dCounts.I === 0) preScore += 40;
                if (bType === 'P' && dCounts.P === 0 && remainingYears >= 4) preScore += 35;
              }
              preScore *= profile.typeWeights[bType];
              preCandidates.push({
                bucket: `build:${bType}`,
                preScore,
                cost,
                tileIndex: tile.index,
                bType,
                isUpgrade: false,
                dCounts,
                cmd: {
                  type: 'submit_construction',
                  playerId: viewerId,
                  tileIndex: tile.index,
                  action: 'build',
                  buildingType: bType,
                },
              });
            }
          } else {
            const bType = tile.building.type;
            const bCfg = config.buildings[bType];
            if (tile.building.level < bCfg.maxLevel) {
              const listCost =
                bCfg.listPrices[tile.building.level]! - bCfg.listPrices[tile.building.level - 1]!;
              const cost = computePublicEffectiveBuildCost(listCost, bType, pub, pubPlayer.role);
              if (freeCash < cost + Math.min(profile.minCashReserve, 80)) continue;
              const prevProfit = pub.lastMarketReport?.tiles[tile.index]?.profitP ?? 60;
              const preScore =
                (prevProfit * 0.8 + kMult * 70 + tile.attraction * (bType === 'I' ? 2 : 10) - cost * 0.1) *
                profile.typeWeights[bType];
              preCandidates.push({
                bucket: `upgrade:${bType}`,
                preScore,
                cost,
                tileIndex: tile.index,
                bType,
                isUpgrade: true,
                dCounts,
                cmd: {
                  type: 'submit_construction',
                  playerId: viewerId,
                  tileIndex: tile.index,
                  action: 'upgrade',
                },
              });
            }
          }
        }

        if (preCandidates.length === 0) break;
        preCandidates.sort((a, b) => b.preScore - a.preScore || a.tileIndex - b.tileIndex);

        // Pick top diverse candidates (best per bucket, capped at 3) for exact previewActions scoring.
        const selectedForPreview: PreCandidate[] = [];
        const seenBuckets = new Set<string>();
        for (const cand of preCandidates) {
          if (selectedForPreview.length >= 3) break;
          if (!seenBuckets.has(cand.bucket)) {
            seenBuckets.add(cand.bucket);
            selectedForPreview.push(cand);
          }
        }
        for (const cand of preCandidates) {
          if (selectedForPreview.length >= 3) break;
          if (!selectedForPreview.includes(cand)) {
            selectedForPreview.push(cand);
          }
        }

        const candidates: ScoredAction[] = [];
        for (const cand of selectedForPreview) {
          const prev = previewActions(pub, priv, [...commands, cand.cmd]);
          if (!prev.ok) continue;

          const totalNetDelta = prev.portfolioImpact.portfolioProfitDelta;
          const annualDelta = totalNetDelta - baselineNetDelta;
          const bookIncrease = Math.floor((cand.cost * 70) / 100);
          const terminalResidual = Math.floor((bookIncrease * 60) / 100);
          const bCfg = config.buildings[cand.bType];
          const tile = pub.tiles[cand.tileIndex]!;
          const prestigePerYrDelta =
            cand.bType === 'P'
              ? cand.isUpgrade && tile.building !== null
                ? bCfg.prestigePerYear[tile.building.level]! -
                  bCfg.prestigePerYear[tile.building.level - 1]!
                : bCfg.prestigePerYear[0]!
              : 0;
          // Value Prestige at 1:1 in LegacyScore over remaining years plus election-vote value.
          const prestigeVal =
            cand.bType === 'P'
              ? prestigePerYrDelta * remainingYears +
                Math.floor(profile.electionAppetite * 120)
              : 0;
          const horizonYears = Math.min(remainingYears, 5);
          let rawNpv =
            annualDelta * horizonYears + terminalResidual + prestigeVal - cand.cost;

          // Synergy nudges for district R/I/C balance so bots build realistic multi-sector ecosystems.
          if (cand.dCounts && !cand.isUpgrade) {
            if (cand.bType === 'C' && cand.dCounts.I > 0 && cand.dCounts.C === 0) rawNpv += 55;
            if (cand.bType === 'I' && cand.dCounts.C > 0 && cand.dCounts.I === 0) rawNpv += 45;
            if (cand.bType === 'R' && cand.dCounts.I + cand.dCounts.C >= cand.dCounts.R) rawNpv += 65;
          }

          const weighted = rawNpv * profile.typeWeights[cand.bType];
          const jitter = nextInt(rng, 19);
          rng = jitter.state;
          candidates.push({
            score: weighted + jitter.value,
            cost: cand.cost,
            tileIndex: cand.tileIndex,
            cmd: cand.cmd,
            totalNetDelta,
          });
        }

        if (candidates.length === 0) break;
        candidates.sort((a, b) => b.score - a.score || a.tileIndex - b.tileIndex);
        const best = candidates[0]!;
        const minThreshold = !noLateCutoffs && pub.year === config.years.totalYears ? 10 : -35;
        if (best.score < minThreshold) break;

        commands.push(best.cmd);
        usedBuildTiles.add(best.tileIndex);
        freeCash -= best.cost;
        ap -= 1;
        baselineNetDelta = best.totalNetDelta;
      }

      // 4) High-priority Antitrust filing (if a rival qualifies) before expansion/other covert actions.
      const leaderId = findPublicLeader(pub, viewerId);
      if (
        config.modules.politicsEnabled &&
        ap >= 1 &&
        pub.year < config.years.totalYears &&
        pub.lastYearEndAntitrust !== null &&
        freeCash >= COVERT_CONSTANTS.antitrustFee + profile.minCashReserve
      ) {
        const openDefendants = new Set(pub.openAntitrustCases.map((c) => c.defendantId));
        const qualifyingRivals = pub.playerOrder.filter(
          (pid) =>
            pid !== viewerId &&
            !openDefendants.has(pid) &&
            pub.lastYearEndAntitrust!.players[pid]?.qualifies === true,
        );
        if (qualifyingRivals.length > 0) {
          const roll = nextInt(rng, 100);
          rng = roll.state;
          if (roll.value < profile.antitrustAppetitePct) {
            const targetDef =
              leaderId && qualifyingRivals.includes(leaderId) ? leaderId : qualifyingRivals[0]!;
            commands.push({
              type: 'submit_covert_action',
              playerId: viewerId,
              action: { kind: 'antitrust', defendantId: targetDef },
            });
            freeCash -= COVERT_CONSTANTS.antitrustFee;
            ap -= 1;
          }
        }
      }

      // 4b) Wave 10 Optional Municipal Service Tenders (Years 10–12, strictly authorized views).
      // Skipped completely (with zero RNG calls) whenever the pilot is disabled or inactive.
      let tenderDecision: BotTenderDecisionRecord | undefined;
      if (
        pub.municipalTenders !== null &&
        pub.municipalTenders.status === 'active' &&
        isTenderProgramYear(pub.year, config) &&
        !pub.municipalTenders.resolvedYears.includes(pub.year)
      ) {
        const eligiblePkgs = pub.municipalTenders.packages.filter(
          (p) =>
            p.year === pub.year &&
            p.status === 'open' &&
            p.eligiblePlayerIds.includes(viewerId),
        );
        if (eligiblePkgs.length > 0) {
          const priorApActionsThisTurn: string[] = [];
          for (const c of commands) {
            if (c.type === 'submit_construction') {
              priorApActionsThisTurn.push(c.action);
            } else if (c.type === 'submit_sealed_bid') {
              priorApActionsThisTurn.push('sealed_bid');
            } else if (c.type === 'submit_covert_action') {
              priorApActionsThisTurn.push(`covert:${c.action.kind}`);
            }
          }

          const hadPriorBuildOrUpgradeThisTurn = priorApActionsThisTurn.some(
            (a) => a === 'build' || a === 'upgrade',
          );
          const hadPriorLandBidThisTurn = priorApActionsThisTurn.includes('sealed_bid');
          const hadPriorOffensiveCovertThisTurn = priorApActionsThisTurn.some(
            (a) =>
              a === 'covert:antitrust' ||
              a === 'covert:audit' ||
              a === 'covert:no_confidence' ||
              a === 'covert:strike',
          );
          const hadPriorNonDefensiveApThisTurn =
            hadPriorBuildOrUpgradeThisTurn ||
            hadPriorLandBidThisTurn ||
            hadPriorOffensiveCovertThisTurn;

          // Strictly authorized post-prior-commands snapshot (AC16-isolated; zero RNG / policy impact):
          // measures ONLY remaining legal non-defensive 1-AP alternatives still executable immediately
          // before the tender decision, separated cleanly from already-planned actions (W10-R2d).
          let postPriorState = reconstructHypotheticalState(pub, priv, config);
          for (const c of commands) {
            const applied = applyCommand(postPriorState, c);
            if (applied.ok) {
              postPriorState = applied.state;
            }
          }
          const postPriorViewer = getOwnValue(postPriorState.players, viewerId)!;
          const apAtDecision = postPriorViewer.apRemaining;
          const freeCashAtDecision = getFreeCash(postPriorViewer);

          let hasLegalBuildOrUpgradeAlt = false;
          let hasLegalLandBidAlt = false;
          let hasLegalOffensiveCovertAlt = false;

          if (apAtDecision >= 1) {
            for (const tile of postPriorState.tiles) {
              if (tile.kind !== 'buildable' || tile.actingCEO !== viewerId) continue;
              if (tile.building === null) {
                for (const bt of ['R', 'C', 'I', 'P'] as const) {
                  if (
                    applyCommand(postPriorState, {
                      type: 'submit_construction',
                      playerId: viewerId,
                      tileIndex: tile.index,
                      action: 'build',
                      buildingType: bt,
                    }).ok
                  ) {
                    hasLegalBuildOrUpgradeAlt = true;
                    break;
                  }
                }
              } else if (
                applyCommand(postPriorState, {
                  type: 'submit_construction',
                  playerId: viewerId,
                  tileIndex: tile.index,
                  action: 'upgrade',
                }).ok
              ) {
                hasLegalBuildOrUpgradeAlt = true;
              }
              if (hasLegalBuildOrUpgradeAlt) break;
            }

            for (const tile of postPriorState.tiles) {
              if (tile.kind === 'corner' || tile.ownerCEO !== null || tile.bankShares !== 0) {
                continue;
              }
              if (
                applyCommand(postPriorState, {
                  type: 'submit_sealed_bid',
                  playerId: viewerId,
                  primaryTile: tile.index,
                  primaryBid: getMinimumSealedBid(tile.basePrice, config),
                }).ok
              ) {
                hasLegalLandBidAlt = true;
                break;
              }
            }

            if (config.modules.politicsEnabled) {
              for (const pid of postPriorState.playerOrder) {
                if (pid === viewerId) continue;
                if (
                  applyCommand(postPriorState, {
                    type: 'submit_covert_action',
                    playerId: viewerId,
                    action: { kind: 'antitrust', defendantId: pid },
                  }).ok
                ) {
                  hasLegalOffensiveCovertAlt = true;
                  break;
                }
              }
              if (
                !hasLegalOffensiveCovertAlt &&
                applyCommand(postPriorState, {
                  type: 'submit_covert_action',
                  playerId: viewerId,
                  action: { kind: 'audit' },
                }).ok
              ) {
                hasLegalOffensiveCovertAlt = true;
              }
              if (
                !hasLegalOffensiveCovertAlt &&
                applyCommand(postPriorState, {
                  type: 'submit_covert_action',
                  playerId: viewerId,
                  action: { kind: 'no_confidence' },
                }).ok
              ) {
                hasLegalOffensiveCovertAlt = true;
              }
              if (!hasLegalOffensiveCovertAlt) {
                for (const tile of postPriorState.tiles) {
                  if (
                    tile.kind !== 'buildable' ||
                    tile.building === null ||
                    tile.building.type === 'P' ||
                    tile.ownerCEO === null ||
                    tile.ownerCEO === viewerId
                  ) {
                    continue;
                  }
                  if (
                    applyCommand(postPriorState, {
                      type: 'submit_covert_action',
                      playerId: viewerId,
                      action: { kind: 'strike', tileIndex: tile.index },
                    }).ok
                  ) {
                    hasLegalOffensiveCovertAlt = true;
                    break;
                  }
                }
              }
            }
          }

          const alreadySubmittedThisYear = (priv.ownMunicipalTenderBids ?? []).some(
            (b) => b.year === pub.year,
          );
          let reason: TenderDecisionReason;
          let submittedPackageKey: string | null = null;
          let submittedQuote: number | null = null;
          let bestCandidateExpectedNet: number | null = null;

          if (alreadySubmittedThisYear) {
            reason = 'blocked_already_submitted';
          } else if (ap < 1) {
            reason = 'blocked_no_ap_spent_elsewhere';
          } else if (freeCash < MUNICIPAL_TENDER_CONSTANTS.serviceCost) {
            reason = 'blocked_insufficient_cash';
          } else {
            const priorAwarded = pub.municipalTenders.packages.filter(
              (p) => p.year < pub.year && p.status === 'awarded' && p.winningQuote !== null,
            );
            const avgPriorQuote =
              priorAwarded.length > 0
                ? Math.floor(
                    priorAwarded.reduce((acc, p) => acc + (p.winningQuote ?? 0), 0) /
                      priorAwarded.length,
                  )
                : null;
            const tieIdx = Math.max(0, pub.tieOrder.indexOf(viewerId));
            const tieBonus = Math.max(0, pub.playerOrder.length - 1 - tieIdx) * 0.03;

            const shadeShiftByStrategy: Record<BotStrategyId, number> = {
              adaptive: 0,
              industrialist: -5,
              merchant: -5,
              credit_financier: -10,
              civic_politician: -4,
              conservative: 12,
            };
            const minReserveCash = profile.id === 'conservative' ? 220 : 60;
            // Losing a tender refunds the $100 hold in full; only 1 AP (which often has low
            // late-game opportunity cost after profitable builds) is spent. Set realistic
            // strategy-differentiated EV hurdles so competitive multi-bidder markets emerge
            // alongside genuine voluntary passes when margins are slim or cash is tight.
            const minExpectedNet =
              profile.id === 'conservative'
                ? 14
                : profile.id === 'civic_politician'
                  ? 5
                  : profile.id === 'credit_financier'
                    ? 5
                    : profile.id === 'adaptive'
                      ? 7
                      : 8;

            let bestChoice: {
              readonly key: MunicipalTenderPackageKey;
              readonly quote: number;
              readonly expectedNet: number;
            } | null = null;

            if (freeCash < MUNICIPAL_TENDER_CONSTANTS.serviceCost + minReserveCash) {
              reason = 'voluntary_pass_cash_reserve';
            } else {
              for (const pkg of eligiblePkgs) {
                const span = pkg.ceiling - MUNICIPAL_TENDER_CONSTANTS.minQuote;
                if (span < 0) continue;
                const nElig = Math.max(1, pkg.eligiblePlayerIds.length);
                const jitterRoll = nextInt(rng, 31);
                rng = jitterRoll.state;
                const jitter = jitterRoll.value - 15;

                let rawQuote: number;
                if (nElig === 1) {
                  rawQuote = pkg.ceiling - Math.max(0, Math.floor(jitter / 3));
                } else {
                  const baseFracPct = nElig === 2 ? 62 : nElig === 3 ? 48 : 38;
                  const effPct = Math.max(
                    15,
                    Math.min(92, baseFracPct + shadeShiftByStrategy[profile.id]),
                  );
                  let baseQ =
                    MUNICIPAL_TENDER_CONSTANTS.minQuote + floorRatio(span * effPct, 100);
                  if (avgPriorQuote !== null) {
                    baseQ = Math.floor((baseQ * 2 + avgPriorQuote) / 3);
                  }
                  rawQuote = baseQ + jitter;
                }

                const quote = Math.max(
                  MUNICIPAL_TENDER_CONSTANTS.minQuote,
                  Math.min(pkg.ceiling, rawQuote),
                );
                const margin = quote - MUNICIPAL_TENDER_CONSTANTS.serviceCost;
                const relPos = span > 0 ? (pkg.ceiling - quote) / span : 0.5;
                const pWin =
                  nElig === 1
                    ? 1
                    : Math.min(0.92, Math.max(0.18, (1 / nElig) * (0.75 + relPos * 0.75) + tieBonus));
                const expectedNet = margin * pWin;

                if (bestChoice === null || expectedNet > bestChoice.expectedNet) {
                  bestChoice = { key: pkg.key, quote, expectedNet };
                }
              }

              bestCandidateExpectedNet =
                bestChoice !== null ? +bestChoice.expectedNet.toFixed(2) : null;

              if (
                bestChoice !== null &&
                bestChoice.quote - MUNICIPAL_TENDER_CONSTANTS.serviceCost >= 12 &&
                bestChoice.expectedNet >= minExpectedNet
              ) {
                // Allow deliberate abstention when only 1 AP remains and margin is slim or strategy prefers passing.
                const abstainRoll = nextInt(rng, 100);
                rng = abstainRoll.state;
                const slimMargin = bestChoice.quote - MUNICIPAL_TENDER_CONSTANTS.serviceCost < 28;
                const conservativePass = profile.id === 'conservative' && abstainRoll.value < 22;
                const shouldAbstain =
                  (ap === 1 && slimMargin && abstainRoll.value < 35) || conservativePass;
                if (!shouldAbstain) {
                  commands.push({
                    type: 'submit_municipal_tender',
                    playerId: viewerId,
                    packageKey: bestChoice.key,
                    quote: bestChoice.quote,
                  });
                  freeCash -= MUNICIPAL_TENDER_CONSTANTS.serviceCost;
                  ap -= 1;
                  reason = 'submitted_bid';
                  submittedPackageKey = bestChoice.key;
                  submittedQuote = bestChoice.quote;
                } else {
                  reason = 'voluntary_pass_abstention_roll';
                }
              } else {
                reason = 'voluntary_pass_low_ev';
              }
            }
          }

          tenderDecision = {
            year: pub.year,
            playerId: viewerId,
            strategy: profile.id,
            eligiblePackageCount: eligiblePkgs.length,
            apRemainingAtDecision: apAtDecision,
            freeCashAtDecision,
            priorApActionsThisTurn,
            hadPriorBuildOrUpgradeThisTurn,
            hadPriorLandBidThisTurn,
            hadPriorOffensiveCovertThisTurn,
            hadPriorNonDefensiveApThisTurn,
            hasLegalBuildOrUpgradeAlt,
            hasLegalLandBidAlt,
            hasLegalOffensiveCovertAlt,
            hasAnyLegalNonDefensiveAlt:
              hasLegalBuildOrUpgradeAlt || hasLegalLandBidAlt || hasLegalOffensiveCovertAlt,
            reason,
            submittedPackageKey,
            submittedQuote,
            bestCandidateExpectedNet,
          };
        }
      }

      // 5) Sealed-bid land & hub expansion (Years 1–10, or all years in sensitivity mode) BEFORE discretionary covert spending.
      if (
        ap >= 1 &&
        (noLateCutoffs || pub.year <= config.years.totalYears - 2) &&
        ownedTotalPlots < maxDesiredPlots
      ) {
        if (unownedTiles.length > 0) {
          const rankedPlots: Array<{ readonly tile: PublicTileState; readonly score: number; readonly bidAmt: number }> = [];
          for (const tile of unownedTiles) {
            const minBid = getMinimumSealedBid(tile.basePrice, config);
            const bidJitter = nextInt(rng, 14);
            rng = bidJitter.state;
            const desiredBid = Math.max(
              minBid,
              floorRatio(minBid * (profile.bidPremiumPct + bidJitter.value), 100),
            );
            const bidAmt = Math.min(desiredBid, freeCash - profile.minCashReserve);
            if (bidAmt < minBid) continue;

            let score = 0;
            if (tile.kind === 'hub') {
              const dCounts = tile.district ? countDistrictBuildings(pub, tile.district) : null;
              const distActivity = dCounts ? dCounts.R + dCounts.I + dCounts.C : 0;
              score = (125 + distActivity * 32) * profile.hubAppetite - bidAmt * 0.22;
            } else {
              const dCfg = config.map.districts.find((d) => d.id === tile.district)!;
              const kMult = dCfg.kNumerator / dCfg.kDenominator;
              const book = computePublicTileBook(tile, config);
              score = kMult * 145 + book * 0.35 - bidAmt * 0.3;
            }
            rankedPlots.push({ tile, score, bidAmt });
          }

          rankedPlots.sort((a, b) => b.score - a.score || a.tile.index - b.tile.index);
          if (rankedPlots.length > 0 && rankedPlots[0]!.score > 0) {
            const primary = rankedPlots[0]!;
            const backup =
              rankedPlots.length > 1 && rankedPlots[1]!.score > -20 ? rankedPlots[1]! : null;
            const deposit = backup ? Math.max(primary.bidAmt, backup.bidAmt) : primary.bidAmt;
            if (freeCash >= deposit + profile.minCashReserve) {
              const bidCmd: GameCommand = backup
                ? {
                    type: 'submit_sealed_bid',
                    playerId: viewerId,
                    primaryTile: primary.tile.index,
                    primaryBid: primary.bidAmt,
                    backupTile: backup.tile.index,
                    backupBid: backup.bidAmt,
                  }
                : {
                    type: 'submit_sealed_bid',
                    playerId: viewerId,
                    primaryTile: primary.tile.index,
                    primaryBid: primary.bidAmt,
                  };
              commands.push(bidCmd);
              freeCash -= deposit;
              ap -= 1;
            }
          }
        }
      }

      // 6) Remaining covert actions (Audit, Security, Strike, No-Confidence) when AP and cash permit.
      if (config.modules.politicsEnabled && ap >= 1) {
        // 6a) Audit sitting rival mayor (higher probability at end of term or against a leading mayor).
        if (
          ap >= 1 &&
          pub.activeMayorId !== null &&
          pub.activeMayorId !== viewerId &&
          pub.activeTermPublic !== null &&
          freeCash >= COVERT_CONSTANTS.auditFee + profile.minCashReserve + 120
        ) {
          const termEndBonus = pub.year === pub.activeTermPublic.scheduledEndYear ? 22 : 0;
          const leaderBonus = pub.activeMayorId === leaderId ? 10 : 0;
          const roll = nextInt(rng, 100);
          rng = roll.state;
          if (roll.value < profile.auditAppetitePct + termEndBonus + leaderBonus) {
            commands.push({
              type: 'submit_covert_action',
              playerId: viewerId,
              action: { kind: 'audit' },
            });
            freeCash -= COVERT_CONSTANTS.auditFee;
            ap -= 1;
          }
        }

        // 6b) Internal security on viewer's highest-revenue unprotected building.
        if (
          ap >= 1 &&
          (noLateCutoffs || pub.year < config.years.totalYears) &&
          freeCash >= COVERT_CONSTANTS.securityFee + profile.minCashReserve + 100
        ) {
          const protectedSet = new Set(priv.protectedTileIndices);
          let bestSecTile: number | null = null;
          let bestSecRev = 0;
          for (const t of pub.tiles) {
            if (
              t.kind === 'buildable' &&
              t.actingCEO === viewerId &&
              t.building !== null &&
              t.building.type !== 'P' &&
              !protectedSet.has(t.index)
            ) {
              const rev = pub.lastMarketReport?.tiles[t.index]?.preFeeRevenue ?? 0;
              if (rev >= profile.securityThresholdRev && rev > bestSecRev) {
                bestSecRev = rev;
                bestSecTile = t.index;
              }
            }
          }
          if (bestSecTile !== null) {
            commands.push({
              type: 'submit_covert_action',
              playerId: viewerId,
              action: { kind: 'security', tileIndex: bestSecTile },
            });
            freeCash -= COVERT_CONSTANTS.securityFee;
            ap -= 1;
          }
        }

        // 6c) Strike leader's top non-immune revenue tile when trailing.
        if (ap >= 1 && leaderId !== null && isViewerBehindLeader(pub, viewerId)) {
          const roll = nextInt(rng, 100);
          rng = roll.state;
          if (roll.value < profile.strikeAppetitePct) {
            let bestTarget: number | null = null;
            let bestRev = 0;
            let bestFee = 0;
            for (const t of pub.tiles) {
              if (
                t.kind === 'buildable' &&
                t.ownerCEO === leaderId &&
                t.building !== null &&
                t.building.type !== 'P' &&
                (t.strikeImmuneUntilYear === null || t.strikeImmuneUntilYear < pub.year)
              ) {
                const rev = pub.lastMarketReport?.tiles[t.index]?.preFeeRevenue ?? 0;
                const fee = computePublicStrikeFee(pub, t.index);
                if (rev > bestRev && freeCash >= fee + profile.minCashReserve + 80) {
                  bestRev = rev;
                  bestTarget = t.index;
                  bestFee = fee;
                }
              }
            }
            if (bestTarget !== null && bestRev >= 150) {
              commands.push({
                type: 'submit_covert_action',
                playerId: viewerId,
                action: { kind: 'strike', tileIndex: bestTarget },
              });
              freeCash -= bestFee;
              ap -= 1;
            }
          }
        }

        // 6d) No-confidence motion against leading rival mayor (Years 4–11).
        if (
          ap >= 1 &&
          pub.year < config.years.totalYears &&
          pub.activeMayorId !== null &&
          pub.activeMayorId !== viewerId &&
          pub.openNoConfidenceMotion === null &&
          pub.activeMayorId === leaderId &&
          freeCash >= COVERT_CONSTANTS.noConfidenceFee + profile.minCashReserve + 220
        ) {
          const roll = nextInt(rng, 100);
          rng = roll.state;
          if (roll.value < 16) {
            commands.push({
              type: 'submit_covert_action',
              playerId: viewerId,
              action: { kind: 'no_confidence' },
            });
            freeCash -= COVERT_CONSTANTS.noConfidenceFee;
            ap -= 1;
          }
        }
      }

      return { commands, rng, ...(tenderDecision ? { tenderDecision } : {}) };
    },

    chooseWave07BilateralActions(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      let rng = ctx.rng;
      if (!usesWave07Year0Setup(pub.config) || pub.phase !== 'phase2_negotiation') {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      const pubPlayer = getOwnValue(pub.publicPlayers, viewerId);
      if (!pubPlayer) return { commands: [], rng };
      const commands: GameCommand[] = [];
      let freeCash = priv.freeCash;

      // 1) Respond to open incoming P2P loan offers (viewer-only private offers).
      for (const offer of priv.ownP2PLoanOffers) {
        if (offer.status !== 'open' || offer.counterpartyId !== viewerId) continue;
        const baseRate = pub.config.macro[pub.macroState].baseRatePct;
        const rateReasonable = offer.annualInterestRatePct <= baseRate + 6;
        if (offer.borrowerId === viewerId) {
          // Verify borrower has unpledged shares covering all collateral lots before accepting.
          const hasAllCollateral = offer.pledgedCollateral.every((lot) => {
            const tile = pub.tiles[lot.tileIndex];
            if (!tile) return false;
            const owned = getPlayerSharesOnPublicTile(tile, viewerId);
            let alreadyPledged = 0;
            for (const loan of priv.ownP2PLoans) {
              if (loan.status === 'active' && loan.borrowerId === viewerId && !loan.collateralSeized) {
                for (const cl of loan.pledgedCollateral) {
                  if (cl.tileIndex === lot.tileIndex) alreadyPledged += cl.shareAmount;
                }
              }
            }
            let lockedAnti = 0;
            for (const al of pub.antitrustForcedLots) {
              if (
                al.tileIndex === lot.tileIndex &&
                al.defendantId === viewerId &&
                al.status === 'pending_auction'
              ) {
                lockedAnti += al.sharesLocked;
              }
            }
            return owned - alreadyPledged - lockedAnti >= lot.shareAmount;
          });
          if (rateReasonable && hasAllCollateral && freeCash < 900) {
            commands.push({ type: 'accept_p2p_loan', playerId: viewerId, offerId: offer.id });
            freeCash += offer.principal;
          } else {
            commands.push({ type: 'reject_p2p_loan', playerId: viewerId, offerId: offer.id });
          }
        } else if (offer.lenderId === viewerId) {
          if (freeCash >= offer.principal + profile.minCashReserve + 150) {
            commands.push({ type: 'accept_p2p_loan', playerId: viewerId, offerId: offer.id });
            freeCash -= offer.principal;
          } else {
            commands.push({ type: 'reject_p2p_loan', playerId: viewerId, offerId: offer.id });
          }
        }
      }

      // 2) Respond to open incoming Priority Supply Contract offers.
      for (const offer of priv.ownSupplyContractOffers) {
        if (offer.status !== 'open' || offer.counterpartyId !== viewerId) continue;
        const unitPrice = offer.annualPrice / Math.max(1, offer.quantity);
        if (unitPrice >= 20 && unitPrice <= 90) {
          commands.push({
            type: 'accept_supply_contract',
            playerId: viewerId,
            offerId: offer.id,
          });
        } else {
          commands.push({
            type: 'reject_supply_contract',
            playerId: viewerId,
            offerId: offer.id,
          });
        }
      }

      // 3) Respond to open incoming Revenue Sharing / Wager / Political Pledge offers.
      for (const offer of priv.ownRevenueSharingOffers) {
        if (offer.status !== 'open' || offer.counterpartyId !== viewerId) continue;
        if (offer.upfrontPayment === 0 || freeCash >= offer.upfrontPayment + profile.minCashReserve) {
          commands.push({
            type: 'accept_revenue_sharing',
            playerId: viewerId,
            offerId: offer.id,
          });
        } else {
          commands.push({
            type: 'reject_revenue_sharing',
            playerId: viewerId,
            offerId: offer.id,
          });
        }
      }

      // 4) Voluntary early repayment of own active P2P debt when cash is abundant in late years.
      if (pub.year >= pub.config.years.totalYears - 1) {
        for (const loan of priv.ownP2PLoans) {
          if (loan.status !== 'active' || loan.borrowerId !== viewerId) continue;
          const totalDue = loan.remainingPrincipal;
          if (totalDue > 0 && freeCash >= totalDue + profile.minCashReserve + 100) {
            commands.push({
              type: 'repay_p2p_loan',
              playerId: viewerId,
              loanId: loan.id,
              amount: totalDue,
            });
            freeCash -= totalDue;
          }
        }
      }

      // 5) Propose a collateralized P2P loan (Banker or cash-rich lender, Years 2..9).
      const alreadyHasActiveLenderLoan = priv.ownP2PLoans.some(
        (l) => l.status === 'active' && l.lenderId === viewerId,
      );
      const alreadyHasOpenLoanOffer = priv.ownP2PLoanOffers.some(
        (o) => o.status === 'open' && o.proposerId === viewerId,
      );
      if (
        !alreadyHasActiveLenderLoan &&
        !alreadyHasOpenLoanOffer &&
        pub.year >= 2 &&
        pub.year <= pub.config.years.totalYears - 3 &&
        freeCash >= 650 + profile.minCashReserve &&
        (pubPlayer.role === 'banker' ||
          profile.id === 'credit_financier' ||
          priv.secretObjective === 'city_creditor')
      ) {
        const roll = nextInt(rng, 100);
        rng = roll.state;
        if (roll.value < 35) {
          const candidates = pub.playerOrder.filter((pid) => pid !== viewerId);
          for (const borrowerId of candidates) {
            const targetTile = pub.tiles.find(
              (t) =>
                t.kind === 'buildable' &&
                getPlayerSharesOnPublicTile(t, borrowerId) >= 2500 &&
                !pub.antitrustForcedLots.some(
                  (al) =>
                    al.tileIndex === t.index &&
                    al.defendantId === borrowerId &&
                    al.status === 'pending_auction',
                ),
            );
            if (!targetTile) continue;
            const principal = 300;
            const baseRate = pub.config.macro[pub.macroState].baseRatePct;
            const ratePct = Math.min(20, Math.max(4, baseRate + 2));
            commands.push({
              type: 'propose_p2p_loan',
              proposerId: viewerId,
              counterpartyId: borrowerId,
              lenderId: viewerId,
              borrowerId,
              principal,
              annualInterestRatePct: ratePct,
              maturityYear: Math.min(pub.config.years.totalYears, pub.year + 2),
              pledgedCollateral: [{ tileIndex: targetTile.index, shareAmount: 2500 }],
            });
            freeCash -= principal;
            break;
          }
        }
      }

      // 6) Propose a same-district Priority Supply Contract (Factory CEO -> Store CEO, Years 2..10).
      const hasActiveOrOpenSupply =
        priv.ownSupplyContracts.some((c) => c.status === 'active' && c.supplierPartyId === viewerId) ||
        priv.ownSupplyContractOffers.some((o) => o.status === 'open' && o.proposerId === viewerId);
      if (
        !hasActiveOrOpenSupply &&
        pub.year >= 2 &&
        pub.year <= pub.config.years.totalYears - 2
      ) {
        const myFactory = pub.tiles.find(
          (t) =>
            t.kind === 'buildable' &&
            t.actingCEO === viewerId &&
            t.building?.type === 'I' &&
            t.district !== null,
        );
        if (myFactory) {
          const rivalStore = pub.tiles.find(
            (t) =>
              t.kind === 'buildable' &&
              t.district === myFactory.district &&
              t.actingCEO !== null &&
              t.actingCEO !== viewerId &&
              t.building?.type === 'C',
          );
          if (rivalStore && rivalStore.actingCEO) {
            const roll = nextInt(rng, 100);
            rng = roll.state;
            if (roll.value < 45) {
              commands.push({
                type: 'propose_supply_contract',
                proposerId: viewerId,
                counterpartyId: rivalStore.actingCEO,
                supplierTileIndex: myFactory.index,
                recipientTileIndex: rivalStore.index,
                quantity: 2,
                annualPrice: 80,
                shortfallPenaltyPerUnit: 25,
                endYear: Math.min(pub.config.years.totalYears, pub.year + 2),
              });
            }
          }
        }
      }

      return { commands, rng };
    },

    chooseMotionVotes(ctx: BotDecisionContext): BotStepOutput {
      const { publicState: pub, privateState: priv } = ctx;
      const rng = ctx.rng;
      if (!pub.config.modules.politicsEnabled) {
        return { commands: [], rng };
      }

      const viewerId = priv.viewerId;
      const leaderId = findPublicLeader(pub);
      const commands: GameCommand[] = [];

      if (
        pub.openNoConfidenceMotion !== null &&
        pub.openNoConfidenceMotion.targetMayorId !== viewerId
      ) {
        const approve =
          pub.openNoConfidenceMotion.targetMayorId === leaderId ||
          isViewerBehindLeader(pub, viewerId);
        commands.push({
          type: 'vote_no_confidence',
          playerId: viewerId,
          approve,
        });
      }

      for (const antiCase of pub.openAntitrustCases) {
        if (antiCase.defendantId === viewerId) continue;
        // Eligible rivals vote yes against qualifying monopolies (especially the leader).
        const approve =
          antiCase.defendantId === leaderId ||
          estimatePublicAssetWealth(pub, antiCase.defendantId) >=
            estimatePublicAssetWealth(pub, viewerId);
        commands.push({
          type: 'vote_antitrust',
          playerId: viewerId,
          defendantId: antiCase.defendantId,
          approve,
        });
      }

      return { commands, rng };
    },
  };
}

export const BOT_POLICIES: Readonly<Record<BotStrategyId, BotPolicy>> = Object.freeze({
  adaptive: buildPolicy(STRATEGY_PROFILES.adaptive),
  industrialist: buildPolicy(STRATEGY_PROFILES.industrialist),
  merchant: buildPolicy(STRATEGY_PROFILES.merchant),
  credit_financier: buildPolicy(STRATEGY_PROFILES.credit_financier),
  civic_politician: buildPolicy(STRATEGY_PROFILES.civic_politician),
  conservative: buildPolicy(STRATEGY_PROFILES.conservative),
});

export function getBotPolicy(strategy: BotStrategyId): BotPolicy {
  return BOT_POLICIES[strategy];
}
