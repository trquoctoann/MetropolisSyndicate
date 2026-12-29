import { computeTileBookValue, isTileOwned, recomputeAllAttractions } from './map.ts';
import { compareRational, floorRational, rational, toSafeNumber } from './math.ts';
import { P2P_CONSTANTS } from './p2p.ts';
import {
  getOwnValue,
  getPlayerActiveP2PDebt,
  getPlayerActiveP2PReceivables,
  getPlayerShares,
} from './shares.ts';
import { computePlayerNetWorth, resolveBoundConfig } from './state.ts';
import type {
  FinalScoringReport,
  GameConfig,
  GameState,
  ObjectiveId,
  PlayerFinalScore,
  PlayerId,
  TileFinalValuation,
  TileState,
} from './types.ts';

export const SCORING_CONSTANTS = Object.freeze({
  vfinalBookNum: 60,
  vfinalProfitNum: 40,
  vfinalDen: 100,
  chapter11PenaltyStandard: 500,
  chapter11PenaltyReduced: 200,
  chapter11ReducedNetWorthThreshold: 3000,
  guardianCreditTarget: 850,
  guardianMinInterestPaid: 200,
});

const OBJECTIVE_POINTS: Readonly<Record<ObjectiveId, number>> = Object.freeze({
  industrial_king: 1000,
  green_architect: 1000,
  wall_street_phantom: 900,
  supreme_leader: 1100,
  cash_fortress: 900,
  supply_chain_network: 1000,
  transit_tycoon: 1000,
  city_creditor: 950,
  district_overlord: 1000,
  recession_hunter: 900,
  guardian_of_justice: 950,
  professional_manager: 1000,
});

/**
 * Exact final valuation of a single tile per GDD Section 10 (AC13):
 * Vfinal = floor(0.60 * Book + 0.40 * max(0, P10 + P11 + P12))
 * Uses 0 for years before the building existed; never triples a single year's profit.
 */
export function computeTileVfinal(
  tile: TileState,
  config: GameConfig,
): TileFinalValuation {
  if (tile.kind === 'corner') {
    return { tileIndex: tile.index, bookValue: 0, recentProfitSum: 0, vfinal: 0 };
  }
  const bookValue = computeTileBookValue(tile, config);
  const history =
    tile.kind === 'hub'
      ? tile.hubProfitHistory
      : tile.building !== null
        ? tile.building.profitHistory
        : [];
  const recent = history.slice(-3);
  const recentProfitSum = recent.reduce((acc, p) => acc + p, 0);
  const nonNegProfit = Math.max(0, recentProfitSum);

  const vfinal = toSafeNumber(
    floorRational(
      rational(
        BigInt(SCORING_CONSTANTS.vfinalBookNum) * BigInt(bookValue) +
          BigInt(SCORING_CONSTANTS.vfinalProfitNum) * BigInt(nonNegProfit),
        BigInt(SCORING_CONSTANTS.vfinalDen),
      ),
    ),
    `vfinal(${tile.index})`,
  );

  return {
    tileIndex: tile.index,
    bookValue,
    recentProfitSum,
    vfinal,
  };
}

/**
 * Evaluates a secret objective card at final scoring (GDD Section 10).
 * Guardian of Justice is fully evaluated for Wave 03 (AC25); objectives relying on
 * Wave 04+ politics/P2P/delegation accumulators remain false until those waves ship.
 */
export function evaluateObjective(
  state: GameState,
  playerId: PlayerId,
  objectiveId: ObjectiveId,
  config: GameConfig = state.config,
): { readonly achieved: boolean; readonly points: number } {
  const player = getOwnValue(state.players, playerId);
  if (!player) {
    throw new RangeError(`Unknown playerId: ${playerId}`);
  }
  const points = OBJECTIVE_POINTS[objectiveId];

  let achieved = false;
  switch (objectiveId) {
    case 'guardian_of_justice': {
      achieved =
        player.successfulAudits >= 1 ||
        (player.creditScore >= SCORING_CONSTANTS.guardianCreditTarget &&
          player.totalBankInterestPaid >= SCORING_CONSTANTS.guardianMinInterestPaid);
      break;
    }
    case 'industrial_king': {
      let count = 0;
      for (const tile of state.tiles) {
        if (
          tile.ownerCEO === playerId &&
          tile.building !== null &&
          tile.building.type === 'I' &&
          tile.building.level >= 2
        ) {
          count++;
        }
      }
      achieved = count >= 4;
      break;
    }
    case 'green_architect': {
      let hasHalfIndustrial = false;
      for (const tile of state.tiles) {
        if (tile.building?.type !== 'I' || tile.totalShares <= 0) continue;
        const shares = getPlayerShares(tile, playerId);
        if (2n * BigInt(shares) >= BigInt(tile.totalShares)) {
          hasHalfIndustrial = true;
          break;
        }
      }
      achieved = player.prestige >= 350 && !hasHalfIndustrial;
      break;
    }
    case 'wall_street_phantom': {
      let count = 0;
      for (const tile of state.tiles) {
        if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
        const shares = BigInt(getPlayerShares(tile, playerId));
        const total = BigInt(tile.totalShares);
        if (shares * 100n >= 10n * total && shares * 100n <= 40n * total) {
          count++;
        }
      }
      achieved = count >= 7;
      break;
    }
    case 'cash_fortress': {
      let developedCeoCount = 0;
      for (const tile of state.tiles) {
        if (tile.ownerCEO === playerId && tile.building !== null) {
          developedCeoCount++;
        }
      }
      const totalDebt = player.bankDebt + getPlayerActiveP2PDebt(state, playerId);
      achieved = player.cash >= 3000 && totalDebt === 0 && developedCeoCount >= 4;
      break;
    }
    case 'supply_chain_network': {
      const hasKind = new Set<string>();
      for (const tile of state.tiles) {
        if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
        const shares = BigInt(getPlayerShares(tile, playerId));
        if (2n * shares < BigInt(tile.totalShares)) continue;
        if (tile.kind === 'hub') hasKind.add('HUB');
        else if (tile.building !== null) hasKind.add(tile.building.type);
      }
      achieved =
        hasKind.has('R') &&
        hasKind.has('I') &&
        hasKind.has('C') &&
        hasKind.has('P') &&
        hasKind.has('HUB');
      break;
    }
    case 'transit_tycoon': {
      let hubsCeo = 0;
      for (const tile of state.tiles) {
        if (tile.kind === 'hub' && tile.ownerCEO === playerId) hubsCeo++;
      }
      achieved = hubsCeo >= 2 && player.cumulativeHubRevenue >= 800;
      break;
    }
    case 'district_overlord': {
      for (const district of config.map.districts) {
        let count = 0;
        for (const plotIdx of district.buildableTiles) {
          const plot = state.tiles[plotIdx]!;
          if (plot.totalShares <= 0) continue;
          const shares = BigInt(getPlayerShares(plot, playerId));
          if (2n * shares > BigInt(plot.totalShares)) count++;
        }
        if (count >= 4) {
          achieved = true;
          break;
        }
      }
      break;
    }
    case 'recession_hunter': {
      achieved = player.liquidationLotsBought >= 2 || player.insurancePayoutsReceived >= 1;
      break;
    }
    case 'supreme_leader': {
      achieved = player.supremeLeaderQualified;
      break;
    }
    case 'city_creditor': {
      achieved =
        player.qualifyingP2PInterestCollected >= P2P_CONSTANTS.cityCreditorMinInterest &&
        player.qualifyingP2PBorrowers.length >= P2P_CONSTANTS.cityCreditorMinOpponents;
      break;
    }
    case 'professional_manager': {
      achieved = player.qualifyingManagementFeesEarned >= 600;
      break;
    }
  }

  return { achieved, points: achieved ? points : 0 };
}

/**
 * Computes full final LegacyScore and shared competition rankings per GDD Section 10:
 * LegacyScore = cash + sum(floor(Vfinal * pct)) + validReceivables - totalDebt + prestige + objectiveBonus - chapter11Penalty
 * Ranked by descending legacyScore, creditScore, cash, prestige (shared rank on exact 4-way tie).
 */
export function computeFinalScoring(
  state: GameState,
  providedConfig?: GameConfig,
): FinalScoringReport {
  const resolved = resolveBoundConfig(state, providedConfig);
  if (!resolved.ok) {
    throw new Error(`[${resolved.code}] ${resolved.message}`);
  }
  const config = resolved.config;
  const tiles = recomputeAllAttractions(state.tiles, config);
  const stateWithAttractions: GameState = { ...state, tiles };

  const tileValuations: Record<number, TileFinalValuation> = {};
  for (const tile of tiles) {
    if (tile.kind === 'corner') continue;
    tileValuations[tile.index] = computeTileVfinal(tile, config);
  }

  const unranked: Omit<PlayerFinalScore, 'rank'>[] = [];
  const reducedThreshold = rational(SCORING_CONSTANTS.chapter11ReducedNetWorthThreshold, 1);

  for (const playerId of state.playerOrder) {
    const player = getOwnValue(state.players, playerId)!;

    let propertyValue = 0;
    for (const tile of tiles) {
      if (tile.kind === 'corner' || !isTileOwned(tile) || tile.totalShares <= 0) continue;
      const shares = getPlayerShares(tile, playerId);
      if (shares <= 0) continue;
      const vfinal = tileValuations[tile.index]!.vfinal;
      const stakeVal = toSafeNumber(
        floorRational(rational(BigInt(vfinal) * BigInt(shares), BigInt(tile.totalShares))),
        `propertyValue(${playerId},${tile.index})`,
      );
      propertyValue += stakeVal;
    }

    const finalNetWorth = computePlayerNetWorth(stateWithAttractions, playerId, config).exact;
    const validReceivables = getPlayerActiveP2PReceivables(stateWithAttractions, playerId);
    const totalDebt = player.bankDebt + getPlayerActiveP2PDebt(stateWithAttractions, playerId);
    const hasOverdueDebt =
      (player.cash < 0 && totalDebt > 0) ||
      stateWithAttractions.p2pLoans.some(
        (l) =>
          l.borrowerId === playerId &&
          (l.status === 'defaulted_collateral_seized' || l.status === 'defaulted_written_off') &&
          l.residualUnpaidDebt > 0,
      );
    const reducedPenaltyApplies =
      compareRational(finalNetWorth, reducedThreshold) >= 0 && !hasOverdueDebt;
    const chapter11PenaltyPerEvent = reducedPenaltyApplies
      ? SCORING_CONSTANTS.chapter11PenaltyReduced
      : SCORING_CONSTANTS.chapter11PenaltyStandard;
    const chapter11PenaltyTotal = player.bankruptcyCount * chapter11PenaltyPerEvent;

    let objectiveAchieved = false;
    let objectiveBonus = 0;
    if (config.modules.objectivesEnabled && player.secretObjective !== null) {
      const obj = evaluateObjective(stateWithAttractions, playerId, player.secretObjective, config);
      objectiveAchieved = obj.achieved;
      objectiveBonus = obj.points;
    }

    const legacyScore =
      player.cash +
      propertyValue +
      validReceivables -
      totalDebt +
      player.prestige +
      objectiveBonus -
      chapter11PenaltyTotal;

    unranked.push({
      playerId,
      cash: player.cash,
      propertyValue,
      validReceivables,
      totalDebt,
      prestige: player.prestige,
      objectiveId: player.secretObjective,
      objectiveAchieved,
      objectiveBonus,
      bankruptcyCount: player.bankruptcyCount,
      finalNetWorth: Object.freeze({ n: finalNetWorth.n, d: finalNetWorth.d }),
      chapter11PenaltyPerEvent,
      chapter11PenaltyTotal,
      legacyScore,
      creditScore: player.creditScore,
    });
  }

  unranked.sort((a, b) => {
    if (b.legacyScore !== a.legacyScore) return b.legacyScore - a.legacyScore;
    if (b.creditScore !== a.creditScore) return b.creditScore - a.creditScore;
    if (b.cash !== a.cash) return b.cash - a.cash;
    if (b.prestige !== a.prestige) return b.prestige - a.prestige;
    return state.playerOrder.indexOf(a.playerId) - state.playerOrder.indexOf(b.playerId);
  });

  const rankings: PlayerFinalScore[] = [];
  const players: Record<PlayerId, PlayerFinalScore> = {};

  for (let i = 0; i < unranked.length; i++) {
    const item = unranked[i]!;
    let rank = i + 1;
    if (i > 0) {
      const prev = rankings[i - 1]!;
      if (
        item.legacyScore === prev.legacyScore &&
        item.creditScore === prev.creditScore &&
        item.cash === prev.cash &&
        item.prestige === prev.prestige
      ) {
        rank = prev.rank;
      }
    }
    const scoredForRankings: PlayerFinalScore = Object.freeze({
      rank,
      ...item,
      finalNetWorth: Object.freeze({ n: item.finalNetWorth.n, d: item.finalNetWorth.d }),
    });
    const scoredForMap: PlayerFinalScore = Object.freeze({
      rank,
      ...item,
      finalNetWorth: Object.freeze({ n: item.finalNetWorth.n, d: item.finalNetWorth.d }),
    });
    rankings.push(scoredForRankings);
    players[scoredForMap.playerId] = scoredForMap;
  }

  return {
    year: state.year,
    tileValuations,
    rankings,
    players,
  };
}
