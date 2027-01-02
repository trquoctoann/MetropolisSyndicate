import {
  INSURANCE_CONSTANTS,
  computeBankInterestDue,
  computePlayerInsuranceExposure,
  computePlayerInsuranceLimit,
  computePlayerMaxDebt,
  computePlayerWealthTax,
  getActiveInsurancePoliciesForPlayer,
  getInsurancePremium,
  lockPhase2BankingAndInsurance,
} from './banking.ts';
import { applyCommand } from './commands.ts';
import { getEffectiveConstructionCost } from './construction.ts';
import { getEffectiveBaseRateAdjustmentPct } from './events.ts';
import {
  HEAT_CONSTANTS,
  computeNextSpendHeatThreshold,
  computeRecessionRecoveryProjection,
} from './heat.ts';
import { computeTileBookValue, recomputeAllAttractions } from './map.ts';
import { resolveMarket } from './market.ts';
import {
  addRational,
  floorRatio,
  floorRational,
  mulRational,
  rational,
  toSafeNumber,
} from './math.ts';
import { P2P_CONSTANTS } from './p2p.ts';
import { POLITICS_CONSTANTS, getMajorityVoteThreshold, integerSqrt } from './politics.ts';
import { SCORING_CONSTANTS, evaluateObjective } from './scoring.ts';
import { getOwnValue, getPlayerShares } from './shares.ts';
import {
  MUNICIPAL_TENDER_CONSTANTS,
  getTenderFundingYear,
  isTenderProgramYear,
} from './tenders.ts';
import { isMunicipalTendersEnabled, validateConfig } from './config.ts';
import {
  prepareHypotheticalCandidateStates,
  previewActions,
  reconstructHypotheticalState,
  type ActionPreviewResult,
  type PlayerPrivateState,
  type PublicState,
  type PublicTileState,
} from './views.ts';
import type {
  BuildingType,
  DistrictId,
  GameCommand,
  GameConfig,
  GameState,
  MunicipalTenderBid,
  MunicipalTenderPackageKey,
  MunicipalTenderProgramStatus,
  ObjectiveId,
  PlayerId,
  PlayerState,
  Rational,
  SupplyContract,
  TileState,
} from './types.ts';

const ZERO = rational(0n, 1n);

function buildViewerScoringState(
  publicState: PublicState,
  privateState: PlayerPrivateState,
): GameState {
  const config = validateConfig(publicState.config);
  const viewerId = privateState.viewerId;
  const players: Record<PlayerId, PlayerState> = {};

  for (const pid of publicState.playerOrder) {
    const pub = getOwnValue(publicState.publicPlayers, pid)!;
    if (pid === viewerId) {
      players[pid] = {
        id: pub.id,
        name: pub.name,
        cash: privateState.cash,
        lockedCash: privateState.lockedCash,
        creditScore: pub.creditScore,
        bankDebt: privateState.bankDebt,
        prestige: pub.prestige,
        extraVotes: pub.extraVotes,
        bankruptcyCount: pub.bankruptcyCount,
        loanBanYears: pub.loanBanYears,
        publicServiceYearsRemaining: pub.publicServiceYearsRemaining,
        chapter11EnteredYear: null,
        totalBankInterestPaid: privateState.totalBankInterestPaid,
        successfulAudits: privateState.successfulAudits,
        supremeLeaderQualified: privateState.supremeLeaderQualified,
        consecutiveMayorTerms: pub.consecutiveMayorTerms,
        antitrustMonitored: pub.antitrustMonitored,
        insurancePayoutsReceived: privateState.insurancePayoutsReceived,
        liquidationLotsBought: privateState.liquidationLotsBought,
        cumulativeHubRevenue: privateState.cumulativeHubRevenue,
        apRemaining: privateState.apRemaining,
        autoFundLimit: privateState.autoFundLimit,
        role: pub.role,
        secretObjective: privateState.secretObjective,
        objectiveCandidates: [...privateState.objectiveCandidates],
        bankerP2PBonusThisYear: privateState.bankerP2PBonusThisYear,
        qualifyingP2PInterestCollected: privateState.qualifyingP2PInterestCollected,
        qualifyingP2PBorrowers: [...privateState.qualifyingP2PBorrowers],
        qualifyingManagementFeesEarned: privateState.qualifyingManagementFeesEarned,
        connectionStatus: privateState.connectionStatus,
        consecutiveAbsentYears: privateState.consecutiveAbsentYears,
      };
    } else {
      players[pid] = {
        id: pub.id,
        name: pub.name,
        cash: 0,
        lockedCash: 0,
        creditScore: pub.creditScore,
        bankDebt: 0,
        prestige: pub.prestige,
        extraVotes: pub.extraVotes,
        bankruptcyCount: pub.bankruptcyCount,
        loanBanYears: pub.loanBanYears,
        publicServiceYearsRemaining: pub.publicServiceYearsRemaining,
        chapter11EnteredYear: null,
        totalBankInterestPaid: 0,
        successfulAudits: 0,
        supremeLeaderQualified: false,
        consecutiveMayorTerms: pub.consecutiveMayorTerms,
        antitrustMonitored: pub.antitrustMonitored,
        insurancePayoutsReceived: 0,
        liquidationLotsBought: 0,
        cumulativeHubRevenue: 0,
        apRemaining: config.players.apPerYear,
        autoFundLimit: 0,
        role: pub.role,
        secretObjective: null,
        objectiveCandidates: [],
        bankerP2PBonusThisYear: 0,
        qualifyingP2PInterestCollected: 0,
        qualifyingP2PBorrowers: [],
        qualifyingManagementFeesEarned: 0,
        connectionStatus: pub.connectionStatus,
        consecutiveAbsentYears: pub.consecutiveAbsentYears,
      };
    }
  }

  const tiles: readonly TileState[] = recomputeAllAttractions(
    publicState.tiles.map((t) => ({
      ...t,
      shares: { ...t.shares },
      ceoDelegation: t.ceoDelegation
        ? {
            ...(t.ceoDelegation.ownerId !== null ? { ownerId: t.ceoDelegation.ownerId } : {}),
            hiredCeo: t.ceoDelegation.hiredCeo,
            spendLimit: null,
            ...(t.ceoDelegation.startYear !== null ? { startYear: t.ceoDelegation.startYear } : {}),
            expiresYear: t.ceoDelegation.expiresYear,
          }
        : null,
      building: t.building ? { ...t.building, profitHistory: [...t.building.profitHistory] } : null,
      hubProfitHistory: [...t.hubProfitHistory],
      securityUntilYear: null,
    })),
    config,
  );

  return {
    seed: 'viewer-clarity-isolated',
    config,
    configVersion: publicState.configVersion,
    gddVersion: publicState.gddVersion,
    rngState: { a: 1, b: 2, c: 3, d: 4 },
    year: publicState.year,
    phase: publicState.phase,
    heat: publicState.heat,
    isRecession: publicState.isRecession,
    macroState: publicState.macroState,
    publishedCityBudget: publicState.publishedCityBudget,
    actualCityBudget: privateState.actualCityBudget ?? publicState.publishedCityBudget,
    termOperatingBudgetDelta: 0,
    playerOrder: [...publicState.playerOrder],
    draftOrder: [...publicState.draftOrder],
    draftCursor: publicState.draftCursor,
    roleDraftOrder: [...publicState.roleDraftOrder],
    roleDraftCursor: publicState.roleDraftCursor,
    availableRoles: [...publicState.availableRoles],
    tieOrder: [...publicState.tieOrder],
    activeEvent: publicState.activeEvent,
    previousYearEvent: publicState.previousYearEvent,
    eventHistory: publicState.eventHistory.map((e) => ({ ...e })),
    yearStartSnapshot: null,
    players,
    tiles,
    escrowHolds: privateState.ownEscrowHolds.map((h) => ({ ...h })),
    coInvestorApprovals: [],
    buildContractAuthorizations: [],
    directTradeOffers: [],
    conditionalConstructionOffers: [],
    p2pLoanOffers: privateState.ownP2PLoanOffers.map((o) => ({
      ...o,
      pledgedCollateral: o.pledgedCollateral.map((c) => ({ ...c })),
    })),
    p2pLoans: privateState.ownP2PLoans.map((l) => ({
      ...l,
      pledgedCollateral: l.pledgedCollateral.map((c) => ({ ...c })),
    })),
    ceoDelegationOffers: [],
    revenueSharingOffers: [],
    revenueSharingContracts: [],
    wagerOffers: [],
    wagers: [],
    politicalPledgeOffers: [],
    politicalPledges: [],
    disclosedBreachedPledges: [],
    supplyContractOffers: [],
    supplyContracts: [],
    insurancePolicies: privateState.ownInsurancePolicies.map((p) => ({ ...p })),
    phase2LockedBankDebt: null,
    liquidationAuctionsClosed: publicState.liquidationAuctionsClosed,
    electionPending: publicState.electionPending,
    electionResolved: publicState.electionResolved,
    pendingSpecialElection: false,
    publicDecreeWindowClosed: publicState.publicDecreeWindowClosed,
    mayorNegotiationStarted: privateState.mayorNegotiationStarted,
    vetoWindowClosed: publicState.vetoWindowClosed,
    previousYearCityRevenue: publicState.lastMarketReport?.cityEconomicRevenue ?? 0,
    nextTermId: 1,
    activeTerm: null,
    completedTerms: [],
    lastInspectionTarget: publicState.lastInspectionTarget,
    activePolicyEffects: publicState.activePolicyEffects,
    electionBallots: [],
    mayorDecrees: publicState.publicDecrees.map((d) => ({ ...d, vetoVotes: { ...d.vetoVotes } })),
    embezzlementLog: [],
    covertOrders: [],
    noConfidenceVotes: {},
    antitrustVotes: {},
    struckTilesThisYear: [],
    antitrustForcedLots: publicState.antitrustForcedLots.map((l) => ({ ...l })),
    sealedBids: [],
    liquidationBids: [],
    constructionOrders: [],
    lastMarketReport: publicState.lastMarketReport,
    lastYearEndAntitrust: publicState.lastYearEndAntitrust,
    lastAnnualSettlement: null,
    finalScoring: publicState.finalScoring,
    financialCycleActive: false,
    nextOrderSeq: 1,
    nextLedgerId: 1,
    ledger: [],
    commandLog: [],
  };
}

// ============================================================================
// 1. PRIVATE OBJECTIVE PROGRESS (ALL 12 OBJECTIVES · EXACT SCORING PREDICATES)
// ============================================================================

export type ObjectiveProgressStatus =
  | 'unavailable'
  | 'final_achieved'
  | 'final_missed'
  | 'locked_achieved'
  | 'currently_met'
  | 'in_progress';

export interface ObjectiveConditionDetail {
  readonly key: string;
  readonly met: boolean;
  readonly current: number;
  readonly target: number;
  readonly shortfall: number;
  readonly unit: 'cash' | 'count' | 'prestige' | 'credit' | 'boolean';
  readonly extra?: Readonly<Record<string, unknown>>;
}

export interface ViewerObjectiveProgress {
  readonly available: boolean;
  readonly objectiveId: ObjectiveId | null;
  readonly points: number;
  readonly isFinal: boolean;
  readonly status: ObjectiveProgressStatus;
  readonly currentPredicateMet: boolean;
  readonly conditions: readonly ObjectiveConditionDetail[];
  readonly cashFortressDetail: {
    readonly currentCash: number;
    readonly taxKind: 'actual' | 'projected';
    readonly wealthTax: number;
    readonly preTaxCash: number;
    readonly cashAfterTax: number;
    readonly afterTaxShortfall: number;
    readonly bankDebt: number;
    readonly activeP2PDebt: number;
    readonly totalDebt: number;
    readonly developedCeoCount: number;
    readonly developedCeoTiles: readonly number[];
  } | null;
  readonly cityCreditorDetail: {
    readonly qualifyingInterest: number;
    readonly targetInterest: number;
    readonly interestShortfall: number;
    readonly qualifyingBorrowerCount: number;
    readonly targetBorrowerCount: number;
    readonly borrowerShortfall: number;
    readonly minLoanPrincipal: number;
    readonly currentRateCapPct: number;
    readonly activeQualifyingLoansCount: number;
    readonly subThresholdLoansOrOffersCount: number;
    readonly conditionalAnnualQualifyingInterest: number;
  } | null;
  readonly notes: readonly string[];
}

export function buildViewerObjectiveProgress(
  publicState: PublicState,
  privateState: PlayerPrivateState,
): ViewerObjectiveProgress {
  const viewerId = privateState.viewerId;
  const config = validateConfig(publicState.config);
  const objId = privateState.secretObjective;

  if (!config.modules.objectivesEnabled || objId === null) {
    return {
      available: false,
      objectiveId: objId,
      points: 0,
      isFinal: publicState.phase === 'game_over',
      status: 'unavailable',
      currentPredicateMet: false,
      conditions: [],
      cashFortressDetail: null,
      cityCreditorDetail: null,
      notes: [],
    };
  }

  const evalState = buildViewerScoringState(publicState, privateState);
  const evalRes = evaluateObjective(evalState, viewerId, objId, config);
  const isFinal = publicState.phase === 'game_over';
  const pubPlayer = getOwnValue(publicState.publicPlayers, viewerId)!;

  const pointsById: Record<ObjectiveId, number> = {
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
  };
  const points = pointsById[objId];

  const conditions: ObjectiveConditionDetail[] = [];
  const notes: string[] = [];
  let cashFortressDetail: ViewerObjectiveProgress['cashFortressDetail'] = null;
  let cityCreditorDetail: ViewerObjectiveProgress['cityCreditorDetail'] = null;
  let permanentlyLocked = false;

  switch (objId) {
    case 'industrial_king': {
      const tiles: number[] = [];
      for (const tile of evalState.tiles) {
        if (
          tile.ownerCEO === viewerId &&
          tile.building !== null &&
          tile.building.type === 'I' &&
          tile.building.level >= 2
        ) {
          tiles.push(tile.index);
        }
      }
      conditions.push({
        key: 'industrial_l2_ceo',
        met: tiles.length >= 4,
        current: tiles.length,
        target: 4,
        shortfall: Math.max(0, 4 - tiles.length),
        unit: 'count',
        extra: { tiles },
      });
      notes.push('Evaluated at Year 12 close; requires owner-CEO control of at least 4 Industrial plots at Level 2 or 3.');
      break;
    }

    case 'green_architect': {
      const violatingTiles: number[] = [];
      for (const tile of evalState.tiles) {
        if (tile.building?.type !== 'I' || tile.totalShares <= 0) continue;
        const shares = getPlayerShares(tile, viewerId);
        if (2n * BigInt(shares) >= BigInt(tile.totalShares)) {
          violatingTiles.push(tile.index);
        }
      }
      conditions.push({
        key: 'prestige_min',
        met: pubPlayer.prestige >= 350,
        current: pubPlayer.prestige,
        target: 350,
        shortfall: Math.max(0, 350 - pubPlayer.prestige),
        unit: 'prestige',
      });
      conditions.push({
        key: 'industrial_under_50_pct',
        met: violatingTiles.length === 0,
        current: violatingTiles.length,
        target: 0,
        shortfall: violatingTiles.length,
        unit: 'count',
        extra: { violatingTiles },
      });
      notes.push('Evaluated at Year 12 close; ownership of 50% or more in any Industrial plot disqualifies this objective.');
      break;
    }

    case 'wall_street_phantom': {
      const matchingTiles: number[] = [];
      for (const tile of evalState.tiles) {
        if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
        const shares = BigInt(getPlayerShares(tile, viewerId));
        const total = BigInt(tile.totalShares);
        if (shares * 100n >= 10n * total && shares * 100n <= 40n * total) {
          matchingTiles.push(tile.index);
        }
      }
      conditions.push({
        key: 'minority_10_40_tiles',
        met: matchingTiles.length >= 7,
        current: matchingTiles.length,
        target: 7,
        shortfall: Math.max(0, 7 - matchingTiles.length),
        unit: 'count',
        extra: { matchingTiles },
      });
      notes.push('Evaluated at Year 12 close; exact 10.0% through 40.0% stake counts per distinct tile.');
      break;
    }

    case 'supreme_leader': {
      permanentlyLocked = privateState.supremeLeaderQualified;
      const isMayorNow =
        publicState.activeTermPublic !== null &&
        publicState.activeTermPublic.mayorId === viewerId;
      const activeTermFull =
        isMayorNow &&
        !publicState.activeTermPublic!.isSpecialTerm &&
        publicState.activeTermPublic!.startYear ===
          publicState.activeTermPublic!.scheduledEndYear - 2;
      const lastRev = publicState.lastMarketReport?.cityEconomicRevenue ?? 0;
      const baselineRev = publicState.activeTermPublic?.baselineCityRevenue ?? 0;
      conditions.push({
        key: 'qualifying_full_term',
        met: privateState.supremeLeaderQualified,
        current: privateState.supremeLeaderQualified ? 1 : 0,
        target: 1,
        shortfall: privateState.supremeLeaderQualified ? 0 : 1,
        unit: 'boolean',
        extra: {
          isMayorNow,
          activeTermFull,
          scheduledEndYear: publicState.activeTermPublic?.scheduledEndYear ?? null,
          baselineCityRevenue: isMayorNow ? baselineRev : null,
          latestCityRevenue: isMayorNow ? lastRev : null,
          inRecessionNow: publicState.isRecession,
        },
      });
      notes.push(
        'Requires completing one full 3-year regular term without removal, closing outside Recession, with closing city economic revenue above term baseline or operating budget growth >= $400 (excluding campaign receipts).',
      );
      break;
    }

    case 'cash_fortress': {
      const developedCeoTiles: number[] = [];
      for (const tile of evalState.tiles) {
        if (tile.ownerCEO === viewerId && tile.building !== null) {
          developedCeoTiles.push(tile.index);
        }
      }
      const totalDebt = privateState.bankDebt + privateState.activeP2PDebt;

      // Distinguish settled actual tax (at year close / game over) from projected wealth tax during Phase 2.
      const isSettledTaxState =
        publicState.phase === 'game_over' || publicState.phase === 'phase3_year_complete';
      const taxCalc = computePlayerWealthTax(evalState, viewerId, config);
      const taxKind: 'actual' | 'projected' =
        isSettledTaxState && privateState.lastWealthTaxPaid !== null ? 'actual' : 'projected';
      const wealthTax =
        taxKind === 'actual' ? (privateState.lastWealthTaxPaid ?? 0) : taxCalc.taxDue;
      const preTaxCash =
        taxKind === 'actual' ? privateState.cash + wealthTax : privateState.cash;
      const cashAfterTax =
        taxKind === 'actual' ? privateState.cash : privateState.cash - wealthTax;
      const afterTaxShortfall = Math.max(0, 3000 - cashAfterTax);

      cashFortressDetail = {
        currentCash: privateState.cash,
        taxKind,
        wealthTax,
        preTaxCash,
        cashAfterTax,
        afterTaxShortfall,
        bankDebt: privateState.bankDebt,
        activeP2PDebt: privateState.activeP2PDebt,
        totalDebt,
        developedCeoCount: developedCeoTiles.length,
        developedCeoTiles,
      };

      conditions.push({
        key: 'cash_after_tax',
        met: cashAfterTax >= 3000,
        current: cashAfterTax,
        target: 3000,
        shortfall: afterTaxShortfall,
        unit: 'cash',
        extra: {
          preTaxCash,
          wealthTax,
          taxKind,
          currentCash: privateState.cash,
        },
      });
      conditions.push({
        key: 'zero_total_debt',
        met: totalDebt === 0,
        current: totalDebt,
        target: 0,
        shortfall: totalDebt,
        unit: 'cash',
        extra: { bankDebt: privateState.bankDebt, activeP2PDebt: privateState.activeP2PDebt },
      });
      conditions.push({
        key: 'developed_ceo_plots',
        met: developedCeoTiles.length >= 4,
        current: developedCeoTiles.length,
        target: 4,
        shortfall: Math.max(0, 4 - developedCeoTiles.length),
        unit: 'count',
        extra: { tiles: developedCeoTiles },
      });
      notes.push(
        taxKind === 'actual'
          ? `Actual wealth tax of $${wealthTax.toLocaleString()} applied to $${preTaxCash.toLocaleString()} pre-tax cash leaves $${cashAfterTax.toLocaleString()}.`
          : `Projected wealth tax of $${wealthTax.toLocaleString()} on current net worth leaves conditional after-tax cash of $${cashAfterTax.toLocaleString()} before unsettled market profit, interest, and bids.`,
      );
      break;
    }

    case 'supply_chain_network': {
      const hasKind = new Set<string>();
      for (const tile of evalState.tiles) {
        if (tile.kind === 'corner' || tile.totalShares <= 0) continue;
        const shares = BigInt(getPlayerShares(tile, viewerId));
        if (2n * shares < BigInt(tile.totalShares)) continue;
        if (tile.kind === 'hub') hasKind.add('HUB');
        else if (tile.building !== null) hasKind.add(tile.building.type);
      }
      const required = ['R', 'I', 'C', 'P', 'HUB'] as const;
      const missing = required.filter((k) => !hasKind.has(k));
      conditions.push({
        key: 'supply_chain_types',
        met: missing.length === 0,
        current: required.length - missing.length,
        target: required.length,
        shortfall: missing.length,
        unit: 'count',
        extra: { present: [...hasKind], missing },
      });
      notes.push('Requires owning >= 50% shares in at least one of each type: R, I, C, P, and Transit Hub at Year 12 close.');
      break;
    }

    case 'transit_tycoon': {
      const hubTiles: number[] = [];
      for (const tile of evalState.tiles) {
        if (tile.kind === 'hub' && tile.ownerCEO === viewerId) hubTiles.push(tile.index);
      }
      conditions.push({
        key: 'hubs_ceo',
        met: hubTiles.length >= 2,
        current: hubTiles.length,
        target: 2,
        shortfall: Math.max(0, 2 - hubTiles.length),
        unit: 'count',
        extra: { tiles: hubTiles },
      });
      conditions.push({
        key: 'cumulative_hub_revenue',
        met: privateState.cumulativeHubRevenue >= 800,
        current: privateState.cumulativeHubRevenue,
        target: 800,
        shortfall: Math.max(0, 800 - privateState.cumulativeHubRevenue),
        unit: 'cash',
      });
      notes.push('Hub revenue accumulates across settlements; owner-CEO control of >= 2 hubs is checked at Year 12 close.');
      break;
    }

    case 'city_creditor': {
      const baseRate = config.macro[publicState.macroState].baseRatePct;
      const rateAdj = getEffectiveBaseRateAdjustmentPct(evalState, config);
      const currentRateCapPct =
        Math.max(0, baseRate + rateAdj) + P2P_CONSTANTS.eligibleRateCapSpreadPct;
      let activeQualifyingLoansCount = 0;
      let subThresholdLoansOrOffersCount = 0;
      let conditionalAnnualQualifyingInterest = 0;

      for (const loan of privateState.ownP2PLoans) {
        if (loan.lenderId !== viewerId) continue;
        if (loan.principal < P2P_CONSTANTS.cityCreditorMinLoanPrincipal) {
          subThresholdLoansOrOffersCount += 1;
          continue;
        }
        if (loan.status === 'active' && loan.remainingPrincipal > 0) {
          activeQualifyingLoansCount += 1;
          const cappedRate = Math.min(loan.annualInterestRatePct, currentRateCapPct);
          conditionalAnnualQualifyingInterest += Math.ceil(
            (loan.remainingPrincipal * cappedRate) / 100,
          );
        }
      }
      for (const offer of privateState.ownP2PLoanOffers) {
        if (
          offer.lenderId === viewerId &&
          offer.status === 'open' &&
          offer.principal < P2P_CONSTANTS.cityCreditorMinLoanPrincipal
        ) {
          subThresholdLoansOrOffersCount += 1;
        }
      }

      const interestShortfall = Math.max(
        0,
        P2P_CONSTANTS.cityCreditorMinInterest - privateState.qualifyingP2PInterestCollected,
      );
      const borrowerShortfall = Math.max(
        0,
        P2P_CONSTANTS.cityCreditorMinOpponents - privateState.qualifyingP2PBorrowers.length,
      );
      permanentlyLocked = interestShortfall === 0 && borrowerShortfall === 0;

      cityCreditorDetail = {
        qualifyingInterest: privateState.qualifyingP2PInterestCollected,
        targetInterest: P2P_CONSTANTS.cityCreditorMinInterest,
        interestShortfall,
        qualifyingBorrowerCount: privateState.qualifyingP2PBorrowers.length,
        targetBorrowerCount: P2P_CONSTANTS.cityCreditorMinOpponents,
        borrowerShortfall,
        minLoanPrincipal: P2P_CONSTANTS.cityCreditorMinLoanPrincipal,
        currentRateCapPct,
        activeQualifyingLoansCount,
        subThresholdLoansOrOffersCount,
        conditionalAnnualQualifyingInterest,
      };

      conditions.push({
        key: 'qualifying_p2p_interest',
        met: interestShortfall === 0,
        current: privateState.qualifyingP2PInterestCollected,
        target: P2P_CONSTANTS.cityCreditorMinInterest,
        shortfall: interestShortfall,
        unit: 'cash',
        extra: {
          currentRateCapPct,
          conditionalAnnualQualifyingInterest,
        },
      });
      conditions.push({
        key: 'qualifying_p2p_borrowers',
        met: borrowerShortfall === 0,
        current: privateState.qualifyingP2PBorrowers.length,
        target: P2P_CONSTANTS.cityCreditorMinOpponents,
        shortfall: borrowerShortfall,
        unit: 'count',
        extra: {
          borrowers: [...privateState.qualifyingP2PBorrowers],
          minLoanPrincipal: P2P_CONSTANTS.cityCreditorMinLoanPrincipal,
          subThresholdLoansOrOffersCount,
        },
      });
      notes.push(
        `Only P2P loans with principal >= $${P2P_CONSTANTS.cityCreditorMinLoanPrincipal} count toward City Creditor; qualifying interest is capped at base rate + 4pp (currently ${currentRateCapPct}%).`,
      );
      break;
    }

    case 'district_overlord': {
      const byDistrict: Record<string, number> = {};
      let bestCount = 0;
      let bestDistrict: DistrictId = 'Q1';
      for (const d of config.map.districts) {
        let cnt = 0;
        for (const plotIdx of d.buildableTiles) {
          const plot = evalState.tiles[plotIdx]!;
          if (plot.totalShares <= 0) continue;
          const shares = BigInt(getPlayerShares(plot, viewerId));
          if (2n * shares > BigInt(plot.totalShares)) cnt += 1;
        }
        byDistrict[d.id] = cnt;
        if (cnt > bestCount) {
          bestCount = cnt;
          bestDistrict = d.id;
        }
      }
      conditions.push({
        key: 'district_majority_plots',
        met: bestCount >= 4,
        current: bestCount,
        target: 4,
        shortfall: Math.max(0, 4 - bestCount),
        unit: 'count',
        extra: { bestDistrict, byDistrict },
      });
      notes.push('Requires strictly > 50% ownership in at least 4 of 6 buildable plots in one district at Year 12 close (hubs excluded).');
      break;
    }

    case 'recession_hunter': {
      const lotsMet = privateState.liquidationLotsBought >= 2;
      const insMet = privateState.insurancePayoutsReceived >= 1;
      permanentlyLocked = lotsMet || insMet;
      conditions.push({
        key: 'liquidation_lots_bought',
        met: lotsMet,
        current: privateState.liquidationLotsBought,
        target: 2,
        shortfall: Math.max(0, 2 - privateState.liquidationLotsBought),
        unit: 'count',
      });
      conditions.push({
        key: 'insurance_payouts_received',
        met: insMet,
        current: privateState.insurancePayoutsReceived,
        target: 1,
        shortfall: Math.max(0, 1 - privateState.insurancePayoutsReceived),
        unit: 'count',
      });
      notes.push('Either path satisfies Recession Hunter permanently once achieved.');
      break;
    }

    case 'guardian_of_justice': {
      const auditMet = privateState.successfulAudits >= 1;
      const creditMet = pubPlayer.creditScore >= SCORING_CONSTANTS.guardianCreditTarget;
      const intMet = privateState.totalBankInterestPaid >= SCORING_CONSTANTS.guardianMinInterestPaid;
      permanentlyLocked = auditMet;
      conditions.push({
        key: 'successful_audits',
        met: auditMet,
        current: privateState.successfulAudits,
        target: 1,
        shortfall: Math.max(0, 1 - privateState.successfulAudits),
        unit: 'count',
      });
      conditions.push({
        key: 'credit_score_850',
        met: creditMet,
        current: pubPlayer.creditScore,
        target: SCORING_CONSTANTS.guardianCreditTarget,
        shortfall: Math.max(0, SCORING_CONSTANTS.guardianCreditTarget - pubPlayer.creditScore),
        unit: 'credit',
      });
      conditions.push({
        key: 'bank_interest_paid',
        met: intMet,
        current: privateState.totalBankInterestPaid,
        target: SCORING_CONSTANTS.guardianMinInterestPaid,
        shortfall: Math.max(
          0,
          SCORING_CONSTANTS.guardianMinInterestPaid - privateState.totalBankInterestPaid,
        ),
        unit: 'cash',
      });
      notes.push(
        `Credit reward mode: ${config.rules.creditCheckMode === 'both_ends' ? 'requires >= $400 debt at both year start and Phase 2 lock' : 'requires >= $400 opening bank debt'} plus timely interest payment.`,
      );
      break;
    }

    case 'professional_manager': {
      permanentlyLocked = privateState.qualifyingManagementFeesEarned >= 600;
      const qualifyingManagedTiles = evalState.tiles
        .filter((t) => {
          if (t.kind === 'corner' || t.actingCEO !== viewerId || t.totalShares <= 0) return false;
          const sh = BigInt(getPlayerShares(t, viewerId));
          return 2n * sh < BigInt(t.totalShares);
        })
        .map((t) => t.index);
      conditions.push({
        key: 'qualifying_management_fees',
        met: permanentlyLocked,
        current: privateState.qualifyingManagementFeesEarned,
        target: 600,
        shortfall: Math.max(0, 600 - privateState.qualifyingManagementFeesEarned),
        unit: 'cash',
        extra: { qualifyingManagedTiles },
      });
      notes.push('Counts CEO delegation management fees earned on tiles where you hold strictly less than 50% shares.');
      break;
    }
  }

  let status: ObjectiveProgressStatus;
  if (isFinal) {
    status = evalRes.achieved ? 'final_achieved' : 'final_missed';
  } else if (permanentlyLocked) {
    status = 'locked_achieved';
  } else if (evalRes.achieved) {
    status = 'currently_met';
  } else {
    status = 'in_progress';
  }

  return {
    available: true,
    objectiveId: objId,
    points,
    isFinal,
    status,
    currentPredicateMet: evalRes.achieved,
    conditions,
    cashFortressDetail,
    cityCreditorDetail,
    notes,
  };
}

// ============================================================================
// 2. INVESTMENT COMPARISON (BUILD / UPGRADE VS KEEP CASH)
// ============================================================================

export interface InvestmentHeatImpact {
  readonly isRecession: boolean;
  readonly openingHeat: number;
  readonly ownSpendBefore: number;
  readonly ownSpendAfter: number;
  readonly ownSpendHeatPointsBefore: number;
  readonly ownSpendHeatPointsAfter: number;
  readonly ownSpendHeatDelta: number;
  readonly additionalSpendForNextHeatStep: number | null;
  readonly baseCooling: number;
  readonly recessionProjectedHeat: number | null;
  readonly recessionEnactedStimulusBonus: boolean;
  readonly recessionPendingStimulusBonus: boolean;
}

export interface InvestmentComparison {
  readonly ok: true;
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType;
  readonly currentLevel: number;
  readonly targetLevel: number;
  readonly yearsRemaining: number;
  readonly immediateEffectiveCost: number;
  readonly listCostDelta: number;
  readonly bookBefore: number;
  readonly bookAfter: number;
  readonly bookDelta: number;
  readonly recentProfitHistory: readonly number[];
  readonly recordedTerminalWindowProfits: readonly number[];
  readonly heatImpact: InvestmentHeatImpact;
  readonly keepCash: {
    readonly immediateOutlay: 0;
    readonly freeCash: number;
    readonly heldCash: number;
    readonly apRemaining: number;
    readonly operatingProfitDelta: 0;
    readonly estimatedWealthTax: number;
    readonly shares: number;
    readonly totalShares: number;
    readonly tileVfinalBookOnlyShareValue: number;
    readonly tileVfinalShareValue: number;
  };
  readonly commitOption: {
    readonly immediateOutlay: number;
    readonly projectedFreeCash: number;
    readonly projectedHeldCash: number;
    readonly projectedApRemaining: number;
    readonly incrementalOperatingProfit: number;
    readonly estimatedWealthTax: number;
    readonly shares: number;
    readonly totalShares: number;
    readonly tileVfinalBookOnlyShareValue: number;
    readonly tileVfinalBookOnlyDelta: number;
    /** Isolated 0.40x Y10–12 profit-window Vfinal delta (excluding Book-only delta). Null before Year 10. */
    readonly conditionalCurrentYearVfinalDelta: number | null;
    /** Combined conditional Vfinal delta (share-weighted Book + recorded Y10–12 + current-year profit). Null before Year 10. */
    readonly conditionalCombinedVfinalDelta: number | null;
    readonly oneYearNetCashFlow: number;
    readonly oneYearNetWithBookVfinal: number;
  };
  readonly assumptions: readonly string[];
}

function computeTerminalWindowVfinal(
  bookValue: number,
  terminalWindowProfits: readonly number[],
): number {
  const profitSum = terminalWindowProfits.reduce((acc, p) => acc + p, 0);
  const nonNegProfit = Math.max(0, profitSum);
  return toSafeNumber(
    floorRational(
      rational(
        BigInt(SCORING_CONSTANTS.vfinalBookNum) * BigInt(bookValue) +
          BigInt(SCORING_CONSTANTS.vfinalProfitNum) * BigInt(nonNegProfit),
        BigInt(SCORING_CONSTANTS.vfinalDen),
      ),
    ),
    'terminalWindowVfinal',
  );
}

export function buildInvestmentComparison(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  tileIndex: number,
  action: 'build' | 'upgrade',
  buildingType?: BuildingType,
): InvestmentComparison | { readonly ok: false; readonly code: string; readonly message: string } {
  const viewerId = privateState.viewerId;
  const config = validateConfig(publicState.config);
  const evalState = buildViewerScoringState(publicState, privateState);
  const tile = evalState.tiles[tileIndex];
  if (!tile || tile.kind !== 'buildable') {
    return { ok: false, code: 'INVALID_TILE', message: `Tile ${tileIndex} is not buildable` };
  }
  const eff = getEffectiveConstructionCost(evalState, tile, action, buildingType, viewerId, config);
  if (!eff.ok || eff.resolvedType === null) {
    return {
      ok: false,
      code: eff.ok ? 'INVALID_BUILDING_TYPE' : eff.code,
      message: eff.ok ? 'Building type required' : eff.message,
    };
  }

  const cmd: GameCommand =
    action === 'build'
      ? {
          type: 'submit_construction',
          playerId: viewerId,
          tileIndex,
          action: 'build',
          buildingType: eff.resolvedType,
        }
      : {
          type: 'submit_construction',
          playerId: viewerId,
          tileIndex,
          action: 'upgrade',
        };

  const keepPrev = previewActions(publicState, privateState, []);
  const prev = previewActions(publicState, privateState, cmd);
  if (!prev.ok) {
    return { ok: false, code: prev.error.code, message: prev.error.message };
  }

  const currentLevel = tile.building?.level ?? 0;
  const targetLevel = currentLevel + 1;
  const yearsRemaining = Math.max(1, config.years.totalYears - publicState.year + 1);
  const bookBefore = computeTileBookValue(tile, config);
  const afterTiles = recomputeAllAttractions(
    evalState.tiles.map((t) =>
      t.index === tileIndex
        ? {
            ...t,
            building: {
              type: eff.resolvedType!,
              level: targetLevel,
              cumulativeListCost:
                (t.building?.cumulativeListCost ?? 0) + eff.listCostDelta,
              profitHistory: t.building ? [...t.building.profitHistory] : [],
            },
          }
        : t,
    ),
    config,
  );
  const afterTile = afterTiles[tileIndex]!;
  const bookAfter = computeTileBookValue(afterTile, config);

  const sharesBefore = getPlayerShares(tile, viewerId);
  const totalSharesBefore = tile.totalShares;
  const ownChange = prev.projectedOwnershipChanges.find((c) => c.tileIndex === tileIndex);
  const sharesAfter = ownChange ? ownChange.sharesAfter : sharesBefore;
  const totalSharesAfter = ownChange ? ownChange.totalSharesAfter : totalSharesBefore;

  const shareVal = (vf: number, sh: number, tot: number): number =>
    tot > 0 && sh > 0
      ? toSafeNumber(floorRational(rational(BigInt(vf) * BigInt(sh), BigInt(tot))), 'vfinalShare')
      : 0;

  // W10-R1a: Strictly isolate recorded Y10–12 profits (never leak pre-Y10 profits into Vfinal).
  const windowStartYear = config.years.totalYears - 2;
  const lastSettledYear =
    publicState.lastAnnualSettlementPublic?.year ?? Math.max(0, publicState.year - 1);
  const settledWindowCount = Math.max(
    0,
    Math.min(lastSettledYear, config.years.totalYears) - windowStartYear + 1,
  );
  const recordedTerminalWindowProfits: readonly number[] =
    tile.building !== null && settledWindowCount > 0
      ? tile.building.profitHistory.slice(-settledWindowCount)
      : [];

  // Share-weighted Book-only terminal valuation (0.60x Book, zero profit contribution).
  const vfinalBookOnlyBeforeTile = computeTerminalWindowVfinal(bookBefore, []);
  const vfinalBookOnlyAfterTile = computeTerminalWindowVfinal(bookAfter, []);
  const tileVfinalBookOnlyShareBefore = shareVal(
    vfinalBookOnlyBeforeTile,
    sharesBefore,
    totalSharesBefore,
  );
  const tileVfinalBookOnlyShareAfter = shareVal(
    vfinalBookOnlyAfterTile,
    sharesAfter,
    totalSharesAfter,
  );
  const tileVfinalBookOnlyDelta = tileVfinalBookOnlyShareAfter - tileVfinalBookOnlyShareBefore;

  const tileVfinalRecordedBefore = shareVal(
    computeTerminalWindowVfinal(bookBefore, recordedTerminalWindowProfits),
    sharesBefore,
    totalSharesBefore,
  );

  // In final three years (Years 10–12), current year's conditional operating profit enters the
  // recorded Y10–12 window (0.40 weight). Never fabricate future-year profits beyond this year.
  let conditionalCurrentYearVfinalDelta: number | null = null;
  let conditionalCombinedVfinalDelta: number | null = null;
  if (publicState.year >= windowStartYear) {
    const beforeTileRep = prev.portfolioImpact.beforeReport.tiles[tileIndex];
    const afterTileRep = prev.portfolioImpact.afterReport.tiles[tileIndex];
    if (afterTileRep) {
      const keepWindowWithThisYear =
        tile.building !== null
          ? [...recordedTerminalWindowProfits, beforeTileRep?.profitP ?? 0]
          : [];
      const commitWindowWithThisYear = [
        ...(action === 'upgrade' ? recordedTerminalWindowProfits : []),
        afterTileRep.profitP,
      ];
      const keepCombinedVf = shareVal(
        computeTerminalWindowVfinal(bookBefore, keepWindowWithThisYear),
        sharesBefore,
        totalSharesBefore,
      );
      const buildCombinedVf = shareVal(
        computeTerminalWindowVfinal(bookAfter, commitWindowWithThisYear),
        sharesAfter,
        totalSharesAfter,
      );
      conditionalCombinedVfinalDelta = buildCombinedVf - keepCombinedVf;
      conditionalCurrentYearVfinalDelta = conditionalCombinedVfinalDelta - tileVfinalBookOnlyDelta;
    }
  }

  // Comparable pre-Step-4 wealth tax bases: both options evaluated after the same pending Step 2/3 orders.
  const baselineTax = keepPrev.ok
    ? keepPrev.projectedEstimatedWealthTax
    : computePlayerWealthTax(evalState, viewerId, config).taxDue;
  const incrementalOp = prev.portfolioImpact.portfolioProfitDelta;

  // W10-R1c: Attach authoritative conditional Heat impact for this build/upgrade draft.
  const heatBefore = buildHeatInsuranceAnalysis(publicState, privateState);
  const heatAfter = buildHeatInsuranceAnalysis(publicState, privateState, {
    extraBuildSpend: eff.cost,
  });
  const heatImpact: InvestmentHeatImpact = {
    isRecession: heatAfter.isRecession,
    openingHeat: heatAfter.openingHeat,
    ownSpendBefore: heatBefore.projectedOwnQualifyingSpend,
    ownSpendAfter: heatAfter.projectedOwnQualifyingSpend,
    ownSpendHeatPointsBefore: heatBefore.ownSpendHeatPoints,
    ownSpendHeatPointsAfter: heatAfter.ownSpendHeatPoints,
    ownSpendHeatDelta: heatAfter.ownSpendHeatPoints - heatBefore.ownSpendHeatPoints,
    additionalSpendForNextHeatStep: heatAfter.isRecession
      ? null
      : heatAfter.additionalSpendForNextHeatStep,
    baseCooling: heatAfter.baseCooling,
    recessionProjectedHeat: heatAfter.isRecession
      ? heatAfter.recessionProjectedHeatWithEnacted
      : null,
    recessionEnactedStimulusBonus: heatAfter.enactedQualifyingStimulus,
    recessionPendingStimulusBonus: heatAfter.pendingQualifyingStimulus,
  };

  return {
    ok: true,
    tileIndex,
    action,
    buildingType: eff.resolvedType,
    currentLevel,
    targetLevel,
    yearsRemaining,
    immediateEffectiveCost: eff.cost,
    listCostDelta: eff.listCostDelta,
    bookBefore,
    bookAfter,
    bookDelta: bookAfter - bookBefore,
    recentProfitHistory: tile.building ? [...tile.building.profitHistory.slice(-3)] : [],
    recordedTerminalWindowProfits,
    heatImpact,
    keepCash: {
      immediateOutlay: 0,
      freeCash: privateState.freeCash,
      heldCash: privateState.lockedCash,
      apRemaining: privateState.apRemaining,
      operatingProfitDelta: 0,
      estimatedWealthTax: baselineTax,
      shares: sharesBefore,
      totalShares: totalSharesBefore,
      tileVfinalBookOnlyShareValue: tileVfinalBookOnlyShareBefore,
      tileVfinalShareValue: tileVfinalRecordedBefore,
    },
    commitOption: {
      immediateOutlay: eff.cost,
      projectedFreeCash: prev.projectedFreeCash,
      projectedHeldCash: privateState.lockedCash + eff.cost,
      projectedApRemaining: prev.projectedApRemaining,
      incrementalOperatingProfit: incrementalOp,
      estimatedWealthTax: prev.projectedEstimatedWealthTax,
      shares: sharesAfter,
      totalShares: totalSharesAfter,
      tileVfinalBookOnlyShareValue: tileVfinalBookOnlyShareAfter,
      tileVfinalBookOnlyDelta,
      conditionalCurrentYearVfinalDelta,
      conditionalCombinedVfinalDelta,
      oneYearNetCashFlow: incrementalOp - eff.cost,
      oneYearNetWithBookVfinal: incrementalOp + tileVfinalBookOnlyDelta - eff.cost,
    },
    assumptions: [
      'Conditional 1-year estimate based strictly on visible public board and viewer private state; rival sealed orders are excluded.',
      'Terminal valuation uses only recorded Y10–12 profits (0.40x) and share-weighted Book (0.60x); pre-Y10 profits are retained for historical display only and future years are never fabricated.',
      'Wealth tax estimates compare Keep Cash and Commit on the same post-Step-2/3 pre-Step-4 balance basis; final rank is never guaranteed.',
    ],
  };
}

// ============================================================================
// 3. HEAT & INSURANCE PRE-COMMITMENT WARNINGS (EXACT ENGINE ARITHMETIC)
// ============================================================================

export interface PolicyAtRiskDetail {
  readonly policyId: string;
  readonly purchasedYear: number;
  readonly expiresYear: number;
  readonly premiumPaid: number;
  readonly refundAtLock: number;
}

export interface HeatInsuranceHypothetical {
  readonly extraBuildSpend?: number;
  readonly debtDelta?: number; // negative for repayment, positive for borrow
  readonly sellTileIndex?: number;
  readonly sellShares?: number;
  readonly projectedTileShares?: Readonly<
    Record<
      number,
      {
        readonly sharesAfter: number;
        readonly totalSharesAfter: number;
        readonly demolished?: boolean;
      }
    >
  >;
}

export interface ViewerHeatInsuranceAnalysis {
  readonly openingHeat: number;
  readonly isRecession: boolean;
  readonly macroState: PublicState['macroState'];
  readonly playerCount: number;
  readonly baseCooling: number;
  readonly recessionTriggerHeat: number;
  readonly recessionResetHeat: number;
  readonly recessionExitHeat: number;
  readonly recessionAnnualRecovery: number;
  readonly recessionStimulusRecovery: number;
  readonly enactedQualifyingStimulus: boolean;
  readonly pendingQualifyingStimulus: boolean;
  readonly recessionProjectedHeatBase: number;
  readonly recessionProjectedHeatWithEnacted: number;
  readonly recessionProjectedHeatWithPending: number;
  readonly borrowingBlocked: boolean;
  readonly distanceToRecession: number;
  readonly ownPendingBuildSpend: number;
  readonly ownOpeningBankDebt: number;
  readonly ownCurrentBankDebt: number;
  readonly ownNetVoluntaryDebtDelta: number;
  readonly ownQualifyingSpend: number;
  readonly projectedOwnQualifyingSpend: number;
  readonly ownSpendHeatPoints: number;
  readonly nextHeatStepApplicable: boolean;
  readonly nextHeatStepTotalSpend: number;
  readonly additionalSpendForNextHeatStep: number;
  readonly strikeNonStackingRule: true;
  readonly insuranceEnabled: boolean;
  readonly policyPrice: number | null;
  readonly salesClosed: boolean;
  readonly newPolicyExpiryYear: number;
  readonly payoutPerPolicy: number;
  readonly maxPolicies: number;
  readonly currentCIHoldingsBook: Rational;
  readonly currentCIHoldingsBookFloor: number;
  readonly currentExposure: Rational;
  readonly currentExposureFloor: number;
  readonly currentCapacity: number;
  readonly projectedBankDebt: number;
  readonly projectedCIHoldingsBook: Rational;
  readonly projectedCIHoldingsBookFloor: number;
  readonly projectedExposure: Rational;
  readonly projectedExposureFloor: number;
  readonly projectedCapacity: number;
  readonly activePolicies: readonly {
    readonly id: string;
    readonly purchasedYear: number;
    readonly expiresYear: number;
    readonly premiumPaid: number;
    readonly cancelRefund80: number;
    readonly expiresThisYear: boolean;
  }[];
  readonly policiesAtRisk: readonly PolicyAtRiskDetail[];
  readonly totalRefundAtLock: number;
}

export function buildHeatInsuranceAnalysis(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  hypothetical?: HeatInsuranceHypothetical,
): ViewerHeatInsuranceAnalysis {
  const viewerId = privateState.viewerId;
  const config = validateConfig(publicState.config);
  const evalState = buildViewerScoringState(publicState, privateState);
  const playerCount = publicState.playerOrder.length;

  let ownPendingBuildSpend = 0;
  for (const order of privateState.ownConstructionOrders) {
    if (
      order.year === publicState.year &&
      order.status === 'pending' &&
      (order.action === 'build' || order.action === 'upgrade')
    ) {
      ownPendingBuildSpend += order.totalCost;
    }
  }

  const ownOpeningBankDebt = privateState.openingBankDebt ?? 0;
  const ownCurrentBankDebt = privateState.bankDebt;
  const ownNetVoluntaryDebtDelta = ownCurrentBankDebt - ownOpeningBankDebt;
  const ownQualifyingSpend = ownPendingBuildSpend + Math.max(0, ownNetVoluntaryDebtDelta);

  const extraBuild = Math.max(0, Math.trunc(hypothetical?.extraBuildSpend ?? 0));
  const rawDebtDelta = Math.trunc(hypothetical?.debtDelta ?? 0);
  // In Recession borrowing is blocked; repayment (negative debtDelta) remains legal.
  const effectiveDebtDelta = publicState.isRecession && rawDebtDelta > 0 ? 0 : rawDebtDelta;
  const projectedBankDebt = Math.max(0, ownCurrentBankDebt + effectiveDebtDelta);
  const projectedDebtChange = projectedBankDebt - ownOpeningBankDebt;
  const projectedOwnQualifyingSpend =
    ownPendingBuildSpend + extraBuild + Math.max(0, projectedDebtChange);

  // W10-R1c: Share exact Step 10a recession vs normal branch from engine/heat.ts.
  const enactedQualifyingStimulus =
    publicState.isRecession &&
    (publicState.activePolicyEffects.qualifyingStimulusInRecession ||
      publicState.publicDecrees.some(
        (d) =>
          d.year === publicState.year &&
          d.status === 'enacted' &&
          d.decree.kind === 'stimulus' &&
          d.actualSpend >= POLITICS_CONSTANTS.stimulusRecessionHeatThreshold,
      ));
  const pendingQualifyingStimulus =
    publicState.isRecession &&
    !enactedQualifyingStimulus &&
    publicState.publicDecrees.some(
      (d) =>
        d.year === publicState.year &&
        d.status === 'pending_veto' &&
        d.decree.kind === 'stimulus' &&
        d.reservedBudget >= POLITICS_CONSTANTS.stimulusRecessionHeatThreshold,
    );

  const recBase = computeRecessionRecoveryProjection(publicState.heat, false);
  const recEnacted = computeRecessionRecoveryProjection(
    publicState.heat,
    enactedQualifyingStimulus,
  );
  const recPending = computeRecessionRecoveryProjection(
    publicState.heat,
    enactedQualifyingStimulus || pendingQualifyingStimulus,
  );

  const normalStep = publicState.isRecession
    ? null
    : computeNextSpendHeatThreshold(projectedOwnQualifyingSpend, playerCount);
  const ownSpendHeatPoints = normalStep ? normalStep.currentPoints : 0;
  const nextHeatStepTotalSpend = normalStep ? normalStep.nextStepTotalSpend : 0;
  const additionalSpendForNextHeatStep = normalStep ? normalStep.additionalSpendNeeded : 0;
  const baseCooling = publicState.isRecession ? 0 : HEAT_CONSTANTS.baseCooling;

  // Exact C/I Book exposure matching computePlayerInsuranceLimit in engine/banking.ts.
  let currentCIHoldingsBook = ZERO;
  let projectedCIHoldingsBook = ZERO;
  for (const tile of evalState.tiles) {
    if (tile.kind !== 'buildable' || tile.building === null || tile.totalShares <= 0) continue;
    if (tile.building.type !== 'C' && tile.building.type !== 'I') continue;
    const shares = getPlayerShares(tile, viewerId);
    if (shares <= 0) continue;
    const book = computeTileBookValue(tile, config);
    const curRatio = rational(BigInt(book) * BigInt(shares), BigInt(tile.totalShares));
    currentCIHoldingsBook = addRational(currentCIHoldingsBook, curRatio);

    let projShares = shares;
    let projTotal = tile.totalShares;
    const override = hypothetical?.projectedTileShares?.[tile.index];
    if (override) {
      if (override.demolished) {
        projShares = 0;
      } else {
        projShares = Math.max(0, Math.trunc(override.sharesAfter));
        projTotal = Math.max(1, Math.trunc(override.totalSharesAfter));
      }
    } else if (
      hypothetical?.sellTileIndex === tile.index &&
      typeof hypothetical.sellShares === 'number' &&
      hypothetical.sellShares > 0
    ) {
      projShares = Math.max(0, shares - Math.trunc(hypothetical.sellShares));
    }
    if (projShares > 0 && projTotal > 0) {
      projectedCIHoldingsBook = addRational(
        projectedCIHoldingsBook,
        rational(BigInt(book) * BigInt(projShares), BigInt(projTotal)),
      );
    }
  }

  const currentExposure = addRational(rational(ownCurrentBankDebt, 1), currentCIHoldingsBook);
  const projectedExposure = addRational(rational(projectedBankDebt, 1), projectedCIHoldingsBook);

  const calcCap = (exp: Rational): number => {
    const raw = toSafeNumber(
      floorRational(mulRational(exp, rational(1, INSURANCE_CONSTANTS.capacityDivisor))),
      'insuranceCap',
    );
    return Math.min(INSURANCE_CONSTANTS.maxPolicies, Math.max(0, raw));
  };

  const currentCapacity = calcCap(currentExposure);
  const projectedCapacity = calcCap(projectedExposure);

  const activeRaw = privateState.ownInsurancePolicies
    .filter(
      (p) =>
        p.status === 'active' &&
        p.purchasedYear <= publicState.year &&
        p.expiresYear >= publicState.year,
    )
    .sort((a, b) => {
      if (b.purchasedYear !== a.purchasedYear) return b.purchasedYear - a.purchasedYear;
      return b.seq - a.seq;
    });

  const activePolicies = activeRaw.map((p) => ({
    id: p.id,
    purchasedYear: p.purchasedYear,
    expiresYear: p.expiresYear,
    premiumPaid: p.premiumPaid,
    cancelRefund80: floorRatio(
      p.premiumPaid * INSURANCE_CONSTANTS.cancelRefundNum,
      INSURANCE_CONSTANTS.cancelRefundDen,
    ),
    expiresThisYear: p.expiresYear === publicState.year,
  }));

  const excessCount = Math.max(0, activePolicies.length - projectedCapacity);
  const policiesAtRisk: PolicyAtRiskDetail[] = activePolicies.slice(0, excessCount).map((p) => ({
    policyId: p.id,
    purchasedYear: p.purchasedYear,
    expiresYear: p.expiresYear,
    premiumPaid: p.premiumPaid,
    refundAtLock: p.cancelRefund80,
  }));
  const totalRefundAtLock = policiesAtRisk.reduce((acc, p) => acc + p.refundAtLock, 0);

  const policyPrice = getInsurancePremium(publicState.heat, publicState.isRecession);

  return {
    openingHeat: publicState.heat,
    isRecession: publicState.isRecession,
    macroState: publicState.macroState,
    playerCount,
    baseCooling,
    recessionTriggerHeat: HEAT_CONSTANTS.recessionTriggerHeat,
    recessionResetHeat: HEAT_CONSTANTS.recessionResetHeat,
    recessionExitHeat: HEAT_CONSTANTS.recessionExitHeat,
    recessionAnnualRecovery: HEAT_CONSTANTS.recessionAnnualRecovery,
    recessionStimulusRecovery: HEAT_CONSTANTS.recessionStimulusRecovery,
    enactedQualifyingStimulus,
    pendingQualifyingStimulus,
    recessionProjectedHeatBase: recBase.projectedHeat,
    recessionProjectedHeatWithEnacted: recEnacted.projectedHeat,
    recessionProjectedHeatWithPending: recPending.projectedHeat,
    borrowingBlocked: publicState.isRecession,
    distanceToRecession: publicState.isRecession
      ? 0
      : Math.max(0, HEAT_CONSTANTS.recessionTriggerHeat - publicState.heat),
    ownPendingBuildSpend,
    ownOpeningBankDebt,
    ownCurrentBankDebt,
    ownNetVoluntaryDebtDelta,
    ownQualifyingSpend,
    projectedOwnQualifyingSpend,
    ownSpendHeatPoints,
    nextHeatStepApplicable: !publicState.isRecession,
    nextHeatStepTotalSpend,
    additionalSpendForNextHeatStep,
    strikeNonStackingRule: true,
    insuranceEnabled: config.modules.insuranceEnabled,
    policyPrice,
    salesClosed: policyPrice === null,
    newPolicyExpiryYear: Math.min(config.years.totalYears, publicState.year + 1),
    payoutPerPolicy: INSURANCE_CONSTANTS.payoutPerPolicy,
    maxPolicies: INSURANCE_CONSTANTS.maxPolicies,
    currentCIHoldingsBook,
    currentCIHoldingsBookFloor: toSafeNumber(floorRational(currentCIHoldingsBook), 'ciBookCur'),
    currentExposure,
    currentExposureFloor: toSafeNumber(floorRational(currentExposure), 'expCur'),
    currentCapacity,
    projectedBankDebt,
    projectedCIHoldingsBook,
    projectedCIHoldingsBookFloor: toSafeNumber(floorRational(projectedCIHoldingsBook), 'ciBookProj'),
    projectedExposure,
    projectedExposureFloor: toSafeNumber(floorRational(projectedExposure), 'expProj'),
    projectedCapacity,
    activePolicies,
    policiesAtRisk,
    totalRefundAtLock,
  };
}

export interface PostConstructionExposureChange {
  readonly postStep2ExposureFloor: number;
  readonly postStep2Capacity: number;
  readonly affectsCurrentYearLock: false;
  readonly currentYearLockRefund: 0;
  readonly demolishedTileIndices: readonly number[];
}

export type InsuranceLockTriggerSource =
  | 'seller_trade'
  | 'bank_repayment'
  | 'mixed_prelock'
  | 'already_pending_at_lock'
  | 'post_step2_only';

export interface PreviewInsuranceRiskSummary {
  readonly isConditional: true;
  readonly currentExposureFloor: number;
  readonly projectedExposureFloor: number;
  readonly currentCapacity: number;
  readonly projectedCapacity: number;
  readonly activePolicyCount: number;
  readonly policiesAtRisk: readonly PolicyAtRiskDetail[];
  readonly totalRefundAtLock: number;
  /** Refund already pending at this year's Phase 2 lock from the current submitted position before the previewed action (W10-R3a). */
  readonly baselineRefundAtLock: number;
  /** Additional Phase 2 lock refund triggered specifically by the previewed action (W10-R3a). */
  readonly actionAddedRefundAtLock: number;
  /** Policies newly pushed over capacity by the previewed action (excludes already-pending baseline cancellations — W10-R3a). */
  readonly newlyCancelledPoliciesAtRisk: readonly PolicyAtRiskDetail[];
  /** Explicit source classification for consistent UI copy (never conflating already-pending lock refunds with seller trades — W10-R3a). */
  readonly triggerSource: InsuranceLockTriggerSource;
  /**
   * Separately discloses exposure reductions that happen AFTER this year's Phase 2 insurance
   * lock (e.g., Step 2 demolition of a C/I building). Never inflates totalRefundAtLock (W10-R2a).
   */
  readonly postConstructionExposureChange: PostConstructionExposureChange | null;
}

export interface PreviewCashFlowBreakdown {
  /** Viewer's current wallet cash before Phase 2 lock and Step 1–2 execution. */
  readonly currentWalletCash: number;
  /** Projected cash at market board from the current submitted position without the previewed action. */
  readonly baselineCashAtBoard: number;
  /** Projected cash at market board with the previewed action (`projectedCashAfterOneTimeCost`). */
  readonly projectedCashAtBoard: number;
  /** Net change from current wallet to projected market-board cash (`projectedCashAtBoard - currentWalletCash`). */
  readonly totalCashDeltaFromWallet: number;
  /** Incremental cash change vs. the no-action baseline board (`projectedCashAtBoard - baselineCashAtBoard`). */
  readonly actionCashDelta: number;
  /** Phase 2 lock insurance refund already pending from the current submitted position. */
  readonly baselineInsuranceRefund: number;
  /** Signed change in Phase 2 lock insurance refund caused specifically by the previewed action. */
  readonly actionAddedInsuranceRefund: number;
  /** Total projected Phase 2 lock insurance refund (`baselineInsuranceRefund + actionAddedInsuranceRefund`). */
  readonly totalInsuranceRefund: number;
  /** Exact bilateral direct-trade cash transfer for the viewer from accepted trade terms (`+cashPrice` seller / `-cashPrice` buyer). */
  readonly directTradeCashDelta: number;
  /** Cash flow from already-submitted pending orders that still survive and execute after the previewed action. */
  readonly otherPendingCashDelta: number;
  /** Alias matching `otherPendingCashDelta`: surviving pre-existing pending orders that actually execute. */
  readonly survivingPendingOrdersCashDelta: number;
  /** Baseline cash flow from pre-existing pending orders if the previewed action were not taken. */
  readonly baselineOtherPendingCashDelta: number;
  /** Direct non-insurance cash flow from the previewed action itself, derived from authoritative ledger entries (never inflated by avoided baseline costs). */
  readonly actionDirectCashDelta: number;
  /** Number of the viewer's pre-existing pending orders cancelled by change of control during the previewed action. */
  readonly cancelledOrdersCount: number;
  /** Sorted tile indices of the viewer's cancelled pre-existing pending orders. */
  readonly cancelledOrdersTiles: readonly number[];
  /** Projected Step 2/3 spending avoided by those cancelled orders relative to completing existing orders without this action. */
  readonly cancelledOrdersAvoidedCost: number;
  /** Escrow immediately released back to free cash by those cancelled orders (zero wallet delta; restores free cash). */
  readonly cancelledOrdersReleasedEscrow: number;
  /** AP immediately refunded by those cancelled orders. */
  readonly cancelledOrdersApRefunded: number;
}

/**
 * Computes exact non-overlapping decomposition of projected cash changes in an action preview
 * using ONLY authorized viewer views and authoritative engine ledger entries (AC16, W10-R3a, W10-R4a).
 * Guarantees:
 *   `totalCashDeltaFromWallet === actionDirectCashDelta + totalInsuranceRefund + otherPendingCashDelta`
 * where `actionDirectCashDelta` is derived strictly from the candidate action's own ledger entries
 * (never inferred by subtracting baseline balances, so cancelled pending orders never inflate trade proceeds),
 * and `otherPendingCashDelta` reflects ONLY surviving pending orders that actually execute.
 */
export function buildPreviewCashFlowBreakdown(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  previewResult: ActionPreviewResult,
  candidateCommand: GameCommand | readonly GameCommand[],
): PreviewCashFlowBreakdown | null {
  if (!previewResult.ok) return null;
  const config = validateConfig(publicState.config);
  const viewerId = privateState.viewerId;
  const actions: readonly GameCommand[] = Array.isArray(candidateCommand)
    ? candidateCommand
    : [candidateCommand as GameCommand];
  const prepared = prepareHypotheticalCandidateStates(
    publicState,
    privateState,
    actions,
    config,
  );
  if (!prepared.ok) return null;

  const { baseHypothetical, afterPhase2Hypothetical, beforeBoard, afterBoard } = prepared;
  const currentWalletCash = privateState.cash;
  const baselineCashAtBoard = getOwnValue(beforeBoard.players, viewerId)!.cash;
  const projectedCashAtBoard = getOwnValue(afterBoard.players, viewerId)!.cash;

  // 1) Identify pre-existing pending orders BEFORE the candidate action vs orders newly created by it.
  const priorOrderIds = new Set<string>();
  for (const o of baseHypothetical.constructionOrders) {
    if (o.status === 'pending') priorOrderIds.add(o.id);
  }
  for (const b of baseHypothetical.sealedBids) {
    if (b.status === 'pending') priorOrderIds.add(b.id);
  }
  for (const lb of baseHypothetical.liquidationBids) {
    if (lb.status === 'pending') priorOrderIds.add(lb.id);
  }
  for (const co of baseHypothetical.covertOrders) {
    if (co.status === 'pending') priorOrderIds.add(co.id);
  }

  const candidateCreatedOrderIds = new Set<string>();
  for (const o of afterPhase2Hypothetical.constructionOrders) {
    if (!priorOrderIds.has(o.id)) candidateCreatedOrderIds.add(o.id);
  }
  for (const b of afterPhase2Hypothetical.sealedBids) {
    if (!priorOrderIds.has(b.id)) candidateCreatedOrderIds.add(b.id);
  }
  for (const lb of afterPhase2Hypothetical.liquidationBids) {
    if (!priorOrderIds.has(lb.id)) candidateCreatedOrderIds.add(lb.id);
  }
  for (const co of afterPhase2Hypothetical.covertOrders) {
    if (!priorOrderIds.has(co.id)) candidateCreatedOrderIds.add(co.id);
  }

  // 2) Inspect immediate Phase 2 ledger entries produced by applying candidateCommand(s).
  let phase2DirectCashDelta = 0;
  let directTradeCashDelta = 0;
  let cancelledOrdersReleasedEscrow = 0;
  let cancelledOrdersApRefunded = 0;
  const cancelledOrderMeta = new Map<string, { tileIndex: number | null; ownerIsViewer: boolean }>();

  for (const entry of afterPhase2Hypothetical.ledger) {
    if (entry.playerId === viewerId) {
      if (entry.cashDelta !== 0) {
        phase2DirectCashDelta += entry.cashDelta;
        if (entry.kind === 'direct_trade_receipt' || entry.kind === 'direct_trade_payment') {
          directTradeCashDelta += entry.cashDelta;
        }
      }
      if (
        entry.kind === 'escrow_released' &&
        entry.detail.reason === 'acting_ceo_changed' &&
        entry.lockedCashDelta < 0
      ) {
        cancelledOrdersReleasedEscrow += -entry.lockedCashDelta;
      }
      if (
        entry.kind === 'ap_refunded' &&
        entry.detail.reason === 'acting_ceo_changed' &&
        entry.apDelta > 0
      ) {
        cancelledOrdersApRefunded += entry.apDelta;
      }
    }
    if (
      (entry.kind === 'construction_order_cancelled' || entry.kind === 'covert_order_cancelled') &&
      entry.detail.reason === 'acting_ceo_changed'
    ) {
      const oid = typeof entry.detail.orderId === 'string' ? entry.detail.orderId : '';
      if (oid && priorOrderIds.has(oid)) {
        cancelledOrderMeta.set(oid, {
          tileIndex: typeof entry.tileIndex === 'number' ? entry.tileIndex : null,
          ownerIsViewer: entry.playerId === viewerId,
        });
      }
    }
  }

  // 3) Measure baseline insurance refund and exact avoided Step 2/3 costs of cancelled orders from beforeBoard.ledger.
  let baselineInsuranceRefund = 0;
  const avoidedCostByOrder = new Map<string, number>();
  for (const entry of beforeBoard.ledger) {
    if (entry.playerId !== viewerId) continue;
    if (entry.kind === 'insurance_cancelled_refund') {
      baselineInsuranceRefund += Number(entry.detail.refund ?? entry.cashDelta);
      continue;
    }
    if (entry.cashDelta < 0) {
      const oid = typeof entry.detail.orderId === 'string' ? entry.detail.orderId : '';
      if (oid && cancelledOrderMeta.has(oid)) {
        avoidedCostByOrder.set(oid, (avoidedCostByOrder.get(oid) ?? 0) + -entry.cashDelta);
      }
    }
  }

  let cancelledOrdersCount = 0;
  let cancelledOrdersAvoidedCost = 0;
  const cancelledTileSet = new Set<number>();
  for (const [oid, meta] of cancelledOrderMeta.entries()) {
    const avoided = avoidedCostByOrder.get(oid) ?? 0;
    if (meta.ownerIsViewer || avoided > 0) {
      cancelledOrdersCount += 1;
      cancelledOrdersAvoidedCost += avoided;
      if (meta.tileIndex !== null) {
        cancelledTileSet.add(meta.tileIndex);
      }
    }
  }
  const cancelledOrdersTiles = [...cancelledTileSet].sort((a, b) => a - b);

  // 4) Classify post-Phase-2 execution entries (Phase 2 lock + Steps 1–3) directly from afterBoard.ledger.
  let totalInsuranceRefund = 0;
  let candidateDeferredCashDelta = 0;
  let survivingPendingOrdersCashDelta = 0;
  for (let i = afterPhase2Hypothetical.ledger.length; i < afterBoard.ledger.length; i += 1) {
    const entry = afterBoard.ledger[i]!;
    if (entry.playerId !== viewerId) continue;
    if (entry.kind === 'insurance_cancelled_refund') {
      totalInsuranceRefund += Number(entry.detail.refund ?? entry.cashDelta);
      continue;
    }
    if (entry.cashDelta === 0) continue;
    const oid = typeof entry.detail.orderId === 'string' ? entry.detail.orderId : '';
    if (oid && candidateCreatedOrderIds.has(oid)) {
      candidateDeferredCashDelta += entry.cashDelta;
    } else {
      survivingPendingOrdersCashDelta += entry.cashDelta;
    }
  }

  const totalCashDeltaFromWallet = projectedCashAtBoard - currentWalletCash;
  const actionCashDelta = projectedCashAtBoard - baselineCashAtBoard;
  const actionAddedInsuranceRefund = totalInsuranceRefund - baselineInsuranceRefund;
  const baselineOtherPendingCashDelta =
    baselineCashAtBoard - currentWalletCash - baselineInsuranceRefund;
  const actionDirectCashDelta = phase2DirectCashDelta + candidateDeferredCashDelta;

  // Preserve exact wallet reconciliation without ever attributing residual differences to actionDirectCashDelta.
  const ledgerAccounted =
    actionDirectCashDelta + totalInsuranceRefund + survivingPendingOrdersCashDelta;
  const adjustedSurvivingPending =
    survivingPendingOrdersCashDelta + (totalCashDeltaFromWallet - ledgerAccounted);

  return {
    currentWalletCash,
    baselineCashAtBoard,
    projectedCashAtBoard,
    totalCashDeltaFromWallet,
    actionCashDelta,
    baselineInsuranceRefund,
    actionAddedInsuranceRefund,
    totalInsuranceRefund,
    directTradeCashDelta,
    otherPendingCashDelta: adjustedSurvivingPending,
    survivingPendingOrdersCashDelta: adjustedSurvivingPending,
    baselineOtherPendingCashDelta,
    actionDirectCashDelta,
    cancelledOrdersCount,
    cancelledOrdersTiles,
    cancelledOrdersAvoidedCost,
    cancelledOrdersReleasedEscrow,
    cancelledOrdersApRefunded,
  };
}

/**
 * Computes strictly viewer-private conditional insurance exposure and lock-refund risk at the
 * ACTUAL Phase 2 lock checkpoint (`lockPhase2BankingAndInsurance`, before Step 2 construction
 * or demolition) using ONLY authorized viewer views (W10-R1b, W10-R2a, W10-R3a).
 * Distinguishes refunds already pending at lock from additional cancellations triggered by the
 * previewed action, and reports post-Step-2 exposure drops separately.
 */
export function buildPreviewInsuranceRisk(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  previewResult: ActionPreviewResult,
  candidateCommand: GameCommand | readonly GameCommand[],
): PreviewInsuranceRiskSummary | null {
  if (!previewResult.ok) return null;
  const config = validateConfig(publicState.config);
  if (!config.modules.insuranceEnabled) return null;

  const viewerId = privateState.viewerId;
  const actions: readonly GameCommand[] = Array.isArray(candidateCommand)
    ? candidateCommand
    : [candidateCommand as GameCommand];
  const prepared = prepareHypotheticalCandidateStates(
    publicState,
    privateState,
    actions,
    config,
  );
  if (!prepared.ok) return null;

  const { baseHypothetical, afterPhase2Hypothetical, beforeBoard, afterBoard } = prepared;
  const currentExpFloor = toSafeNumber(
    floorRational(computePlayerInsuranceExposure(baseHypothetical, viewerId, config)),
    'expCurLock',
  );
  const currentCap = computePlayerInsuranceLimit(baseHypothetical, viewerId, config);
  const activeAtBaseline = getActiveInsurancePoliciesForPlayer(
    baseHypothetical,
    viewerId,
    baseHypothetical.year,
  );

  // Baseline Phase 2 lock checkpoint BEFORE candidateCommand (captures any already-pending refund).
  const baseLockedRes = lockPhase2BankingAndInsurance(baseHypothetical, config);
  const baselineCancelledIds = new Set<string>();
  let baselineRefundAtLock = 0;
  for (const entry of baseLockedRes.entries) {
    if (entry.playerId !== viewerId || entry.kind !== 'insurance_cancelled_refund') continue;
    baselineCancelledIds.add(String(entry.detail.policyId ?? ''));
    baselineRefundAtLock += Number(entry.detail.refund ?? entry.cashDelta);
  }

  // Evaluate the ACTUAL engine Phase 2 lock checkpoint AFTER candidateCommand (before Step 2 construction/demolition).
  const lockExpFloor = toSafeNumber(
    floorRational(computePlayerInsuranceExposure(afterPhase2Hypothetical, viewerId, config)),
    'expProjLock',
  );
  const lockCap = computePlayerInsuranceLimit(afterPhase2Hypothetical, viewerId, config);
  const activeAtLock = getActiveInsurancePoliciesForPlayer(
    afterPhase2Hypothetical,
    viewerId,
    afterPhase2Hypothetical.year,
  );
  const lockedRes = lockPhase2BankingAndInsurance(afterPhase2Hypothetical, config);
  const policiesAtRisk: PolicyAtRiskDetail[] = [];
  const newlyCancelledPoliciesAtRisk: PolicyAtRiskDetail[] = [];
  let totalRefundAtLock = 0;
  for (const entry of lockedRes.entries) {
    if (entry.playerId !== viewerId || entry.kind !== 'insurance_cancelled_refund') continue;
    const polId = String(entry.detail.policyId ?? '');
    const pol = activeAtLock.find((p) => p.id === polId) ?? activeAtBaseline.find((p) => p.id === polId);
    const refund = Number(entry.detail.refund ?? entry.cashDelta);
    const detail: PolicyAtRiskDetail = {
      policyId: polId,
      purchasedYear: pol?.purchasedYear ?? publicState.year,
      expiresYear: pol?.expiresYear ?? publicState.year + 1,
      premiumPaid: Number(entry.detail.premiumPaid ?? pol?.premiumPaid ?? 0),
      refundAtLock: refund,
    };
    policiesAtRisk.push(detail);
    if (!baselineCancelledIds.has(polId)) {
      newlyCancelledPoliciesAtRisk.push(detail);
    }
    totalRefundAtLock += refund;
  }

  const actionAddedRefundAtLock = Math.max(0, totalRefundAtLock - baselineRefundAtLock);

  let hasSellerTrade = false;
  let hasBankRepay = false;
  for (const act of actions) {
    if (act.type === 'propose_direct_trade' && act.sellerId === viewerId) {
      hasSellerTrade = true;
    } else if (act.type === 'accept_direct_trade') {
      const existing = privateState.ownDirectTradeOffers.find((o) => o.id === act.offerId);
      if (existing && existing.sellerId === viewerId) {
        hasSellerTrade = true;
      }
    } else if (act.type === 'bank_repay' && act.playerId === viewerId && act.amount > 0) {
      hasBankRepay = true;
    }
  }

  let triggerSource: InsuranceLockTriggerSource;
  if (actionAddedRefundAtLock > 0) {
    if (hasSellerTrade && !hasBankRepay) {
      triggerSource = 'seller_trade';
    } else if (hasBankRepay && !hasSellerTrade) {
      triggerSource = 'bank_repayment';
    } else {
      triggerSource = 'mixed_prelock';
    }
  } else if (totalRefundAtLock > 0) {
    triggerSource = 'already_pending_at_lock';
  } else {
    triggerSource = 'post_step2_only';
  }

  // Separately measure post-Step-2 exposure changes caused by candidate construction/demolition.
  const beforeStep2ExpFloor = toSafeNumber(
    floorRational(computePlayerInsuranceExposure(beforeBoard, viewerId, config)),
    'expBeforeStep2',
  );
  const afterStep2ExpFloor = toSafeNumber(
    floorRational(computePlayerInsuranceExposure(afterBoard, viewerId, config)),
    'expAfterStep2',
  );
  const afterStep2Cap = computePlayerInsuranceLimit(afterBoard, viewerId, config);
  const demolishedTileIndices: number[] = [];
  for (let i = 0; i < afterBoard.tiles.length; i += 1) {
    const bTile = beforeBoard.tiles[i]!;
    const aTile = afterBoard.tiles[i]!;
    if (
      bTile.kind === 'buildable' &&
      bTile.building !== null &&
      (bTile.building.type === 'C' || bTile.building.type === 'I') &&
      getPlayerShares(bTile, viewerId) > 0 &&
      aTile.building === null
    ) {
      demolishedTileIndices.push(i);
    }
  }

  let postConstructionExposureChange: PostConstructionExposureChange | null = null;
  if (
    afterStep2ExpFloor < lockExpFloor &&
    afterStep2ExpFloor < beforeStep2ExpFloor &&
    (activeAtLock.length > 0 || afterStep2Cap < lockCap || demolishedTileIndices.length > 0)
  ) {
    postConstructionExposureChange = {
      postStep2ExposureFloor: afterStep2ExpFloor,
      postStep2Capacity: afterStep2Cap,
      affectsCurrentYearLock: false,
      currentYearLockRefund: 0,
      demolishedTileIndices,
    };
  }

  if (
    policiesAtRisk.length === 0 &&
    lockExpFloor >= currentExpFloor &&
    postConstructionExposureChange === null
  ) {
    return null;
  }
  if (
    activeAtLock.length === 0 &&
    lockCap >= currentCap &&
    postConstructionExposureChange === null
  ) {
    return null;
  }

  return {
    isConditional: true,
    currentExposureFloor: currentExpFloor,
    projectedExposureFloor: lockExpFloor,
    currentCapacity: currentCap,
    projectedCapacity: lockCap,
    activePolicyCount: activeAtLock.length,
    policiesAtRisk,
    totalRefundAtLock,
    baselineRefundAtLock,
    actionAddedRefundAtLock,
    newlyCancelledPoliciesAtRisk,
    triggerSource,
    postConstructionExposureChange,
  };
}

// ============================================================================
// 4. POLITICS CLARITY (ELECTION WEIGHTS, CAMPAIGN TIERS, OPEN BALLOTS, DECREES)
// ============================================================================

export interface OpenMotionBallotClarity {
  readonly kind: 'veto' | 'no_confidence' | 'antitrust';
  readonly targetId: string; // decreeId, mayorId, or defendantId
  readonly viewerEligible: boolean;
  readonly viewerFiled: boolean;
  readonly viewerHasVoted: boolean;
  readonly viewerVote: boolean | null;
  readonly yesCount: number;
  readonly threshold: number;
  readonly eligibleVoterCount: number;
  readonly deadlineStage: 'phase2_veto' | 'phase2_lock';
  readonly neverAutoVotes: true;
}

export interface PublicDecreeClarityItem {
  readonly id: string;
  readonly kind: string;
  readonly status: 'pending_veto' | 'enacted' | 'vetoed';
  readonly targetType: 'district' | 'building' | null;
  readonly target: string | null;
  readonly deltaPct: number | null;
  readonly requestedAmount: number | null;
  readonly normalizedTotal: number | null;
  readonly reservedBudget: number;
  readonly actualSpend: number;
  readonly playerCount: number;
  readonly conditionalPerPlayerStimulus: number | null;
  readonly triggersRecessionHeatBonus: boolean;
  readonly viewerInterestDeltaIfEnacted: number | null;
  readonly multiplierPct: number | null;
  readonly yesCount: number;
  readonly threshold: number;
}

export interface ViewerPoliticsClarity {
  readonly politicsEnabled: boolean;
  readonly election: {
    readonly baseVotes: number;
    readonly parkVotes: number;
    readonly underdogVotes: number;
    readonly underdogKnown: boolean;
    readonly roleVotes: number;
    readonly restructuringVotes: number;
    readonly campaignSpend: number;
    readonly campaignVotes: number;
    readonly totalVotes: number;
    readonly currentTierMinSpend: number;
    readonly excessOverTierMin: number;
    readonly nextTierVotes: number;
    readonly nextTierSpend: number;
    readonly nextTierReachable: boolean;
    readonly fullAmountToCityBudget: number;
    readonly tierExamples: readonly { readonly votes: number; readonly minSpend: number }[];
  };
  readonly openBallots: readonly OpenMotionBallotClarity[];
  readonly decrees: {
    readonly isSittingMayor: boolean;
    readonly spendablePublishedBudget: number;
    readonly spendableActualBudget: number | null;
    readonly municipalTenderReserve: number;
    readonly subsidyCost: number;
    readonly maxStimulusIfMayor: number | null;
    readonly maxEmbezzlementIfMayor: number | null;
    readonly stimulusRecessionHeatThreshold: number;
    readonly viewerBankDebtAffected: number;
    readonly ratePlus2InterestDelta: number;
    readonly rateMinus2InterestDelta: number;
    readonly lastInspectionTarget: PublicState['lastInspectionTarget'];
    readonly pendingPublicDecrees: readonly PublicDecreeClarityItem[];
    readonly resolvedPublicDecrees: readonly PublicDecreeClarityItem[];
  };
}

export function buildViewerPoliticsClarity(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  customCampaignSpend?: number,
): ViewerPoliticsClarity {
  const viewerId = privateState.viewerId;
  const config = validateConfig(publicState.config);
  const pubPlayer = getOwnValue(publicState.publicPlayers, viewerId)!;
  const n = publicState.playerOrder.length;
  const threshold = getMajorityVoteThreshold(n);

  const ownBallot = privateState.ownElectionBallots.find((b) => b.year === publicState.year);
  const campaignSpend =
    typeof customCampaignSpend === 'number' &&
    Number.isSafeInteger(customCampaignSpend) &&
    customCampaignSpend >= 0
      ? customCampaignSpend
      : ownBallot?.campaignSpend ?? 0;

  let parkVotes = 0;
  for (const tile of publicState.tiles) {
    if (tile.ownerCEO === viewerId && tile.building?.type === 'P') {
      parkVotes += config.buildings.P.votes[tile.building.level - 1] ?? 0;
    }
  }
  const baseVotes = 1;
  const underdogKnown = privateState.isElectionUnderdog !== null;
  const underdogVotes = privateState.isElectionUnderdog === true ? 1 : 0;
  const roleVotes = config.modules.rolesEnabled && pubPlayer.role === 'politician' ? 1 : 0;
  const restructuringVotes = pubPlayer.extraVotes;
  const campaignVotes =
    campaignSpend > 0
      ? integerSqrt(Math.floor(campaignSpend / POLITICS_CONSTANTS.campaignSpendVoteUnit))
      : 0;
  const totalVotes =
    baseVotes + parkVotes + underdogVotes + roleVotes + restructuringVotes + campaignVotes;

  const currentTierMinSpend = campaignVotes * campaignVotes * POLITICS_CONSTANTS.campaignSpendVoteUnit;
  const excessOverTierMin = campaignSpend - currentTierMinSpend;
  const nextTierVotes = campaignVotes + 1;
  const nextTierSpend = nextTierVotes * nextTierVotes * POLITICS_CONSTANTS.campaignSpendVoteUnit;
  const nextTierReachable = nextTierSpend <= privateState.freeCash;

  const openBallots: OpenMotionBallotClarity[] = [];
  for (const d of publicState.publicDecrees) {
    if (d.year !== publicState.year || d.status !== 'pending_veto' || !d.vetoable) continue;
    const eligible = d.mayorId !== viewerId;
    const hasVoted = Object.hasOwn(d.vetoVotes, viewerId);
    openBallots.push({
      kind: 'veto',
      targetId: d.id,
      viewerEligible: eligible,
      viewerFiled: false,
      viewerHasVoted: hasVoted,
      viewerVote: hasVoted ? Boolean(d.vetoVotes[viewerId]) : null,
      yesCount: Object.values(d.vetoVotes).filter(Boolean).length,
      threshold,
      eligibleVoterCount: Math.max(0, n - 1),
      deadlineStage: 'phase2_veto',
      neverAutoVotes: true,
    });
  }

  if (publicState.openNoConfidenceMotion !== null) {
    const nc = publicState.openNoConfidenceMotion;
    const eligible = nc.targetMayorId !== viewerId;
    const hasVoted = Object.hasOwn(nc.votes, viewerId);
    const viewerFiled = privateState.ownCovertOrders.some(
      (o) =>
        o.year === publicState.year &&
        o.status === 'pending' &&
        o.action.kind === 'no_confidence',
    );
    openBallots.push({
      kind: 'no_confidence',
      targetId: nc.targetMayorId,
      viewerEligible: eligible,
      viewerFiled,
      viewerHasVoted: hasVoted,
      viewerVote: hasVoted ? Boolean(nc.votes[viewerId]) : null,
      yesCount: nc.yesCount,
      threshold: nc.threshold,
      eligibleVoterCount: Math.max(0, n - 1),
      deadlineStage: 'phase2_lock',
      neverAutoVotes: true,
    });
  }

  for (const ac of publicState.openAntitrustCases) {
    const eligible = ac.defendantId !== viewerId;
    const hasVoted = Object.hasOwn(ac.votes, viewerId);
    const viewerFiled = privateState.ownCovertOrders.some(
      (o) =>
        o.year === publicState.year &&
        o.status === 'pending' &&
        o.action.kind === 'antitrust' &&
        o.action.defendantId === ac.defendantId,
    );
    openBallots.push({
      kind: 'antitrust',
      targetId: ac.defendantId,
      viewerEligible: eligible,
      viewerFiled,
      viewerHasVoted: hasVoted,
      viewerVote: hasVoted ? Boolean(ac.votes[viewerId]) : null,
      yesCount: ac.yesCount,
      threshold: ac.threshold,
      eligibleVoterCount: Math.max(0, n - 1),
      deadlineStage: 'phase2_lock',
      neverAutoVotes: true,
    });
  }

  const isSittingMayor =
    publicState.activeMayorId === viewerId && privateState.actualCityBudget !== null;
  const reservedPublic = publicState.publicDecrees
    .filter((d) => d.year === publicState.year && d.status === 'pending_veto')
    .reduce((acc, d) => acc + d.reservedBudget, 0);

  let maxStimulusIfMayor: number | null = null;
  let maxEmbezzlementIfMayor: number | null = null;
  if (isSittingMayor && privateState.actualCityBudget !== null) {
    const availActual = Math.max(0, privateState.actualCityBudget - reservedPublic);
    const rawStim = Math.floor(
      (availActual * POLITICS_CONSTANTS.stimulusMaxBudgetNum) /
        POLITICS_CONSTANTS.stimulusMaxBudgetDen,
    );
    maxStimulusIfMayor = Math.floor(rawStim / n) * n;
    maxEmbezzlementIfMayor =
      publicState.year >= config.years.totalYears
        ? 0
        : Math.min(
            Math.floor(
              (availActual * POLITICS_CONSTANTS.embezzlementCapNum) /
                POLITICS_CONSTANTS.embezzlementCapDen,
            ),
            POLITICS_CONSTANTS.embezzlementCapMax,
          );
  }

  const applyBankerDiscount = config.modules.rolesEnabled && pubPlayer.role === 'banker';
  const eventRateDelta =
    config.modules.eventsEnabled && publicState.activeEvent === 'bank_inspection' ? 2 : 0;
  const curInt = computeBankInterestDue(
    privateState.bankDebt,
    pubPlayer.creditScore,
    publicState.macroState,
    config,
    { rateAdjustmentPct: eventRateDelta, applyBankerDiscount },
  );
  const plus2Int = computeBankInterestDue(
    privateState.bankDebt,
    pubPlayer.creditScore,
    publicState.macroState,
    config,
    { rateAdjustmentPct: eventRateDelta + 2, applyBankerDiscount },
  );
  const minus2Int = computeBankInterestDue(
    privateState.bankDebt,
    pubPlayer.creditScore,
    publicState.macroState,
    config,
    { rateAdjustmentPct: eventRateDelta - 2, applyBankerDiscount },
  );

  const mapDecreeItem = (
    d: PublicState['publicDecrees'][number],
  ): PublicDecreeClarityItem => {
    const dec = d.decree;
    const isStim = dec.kind === 'stimulus';
    const isSub = dec.kind === 'subsidy';
    const isInsp = dec.kind === 'inspection';
    const isRate = dec.kind === 'rate_adjustment';
    const requestedAmount = isStim ? dec.amount : isSub ? POLITICS_CONSTANTS.subsidyCost : null;
    const stimPerPlayer = isStim ? Math.floor(dec.amount / n) : null;
    const normalizedTotal = isStim
      ? (stimPerPlayer ?? 0) * n
      : isSub
        ? POLITICS_CONSTANTS.subsidyCost
        : 0;
    const deltaPct = isRate ? dec.deltaPct : null;
    const viewerInterestDeltaIfEnacted =
      isRate && deltaPct !== null
        ? deltaPct > 0
          ? plus2Int - curInt
          : minus2Int - curInt
        : null;
    return {
      id: d.id,
      kind: dec.kind,
      status: d.status,
      targetType: isSub || isInsp ? dec.targetType : null,
      target: isSub || isInsp ? dec.target : null,
      deltaPct,
      requestedAmount,
      normalizedTotal,
      reservedBudget: d.reservedBudget,
      actualSpend: d.actualSpend,
      playerCount: n,
      conditionalPerPlayerStimulus: stimPerPlayer,
      triggersRecessionHeatBonus:
        isStim &&
        publicState.isRecession &&
        normalizedTotal >= POLITICS_CONSTANTS.stimulusRecessionHeatThreshold,
      viewerInterestDeltaIfEnacted,
      multiplierPct: isSub ? 115 : isInsp ? 85 : null,
      yesCount: Object.values(d.vetoVotes).filter(Boolean).length,
      threshold,
    };
  };

  const pendingPublicDecrees = publicState.publicDecrees
    .filter((d) => d.year === publicState.year && d.status === 'pending_veto')
    .map(mapDecreeItem);
  const resolvedPublicDecrees = publicState.publicDecrees
    .filter((d) => d.year === publicState.year && d.status !== 'pending_veto')
    .map(mapDecreeItem);

  return {
    politicsEnabled: config.modules.politicsEnabled,
    election: {
      baseVotes,
      parkVotes,
      underdogVotes,
      underdogKnown,
      roleVotes,
      restructuringVotes,
      campaignSpend,
      campaignVotes,
      totalVotes,
      currentTierMinSpend,
      excessOverTierMin,
      nextTierVotes,
      nextTierSpend,
      nextTierReachable,
      fullAmountToCityBudget: campaignSpend,
      tierExamples: [
        { votes: 1, minSpend: 100 },
        { votes: 2, minSpend: 400 },
        { votes: 3, minSpend: 900 },
      ],
    },
    openBallots,
    decrees: {
      isSittingMayor,
      spendablePublishedBudget: publicState.publishedCityBudget,
      spendableActualBudget: isSittingMayor ? privateState.actualCityBudget : null,
      municipalTenderReserve: publicState.municipalTenderReserve,
      subsidyCost: POLITICS_CONSTANTS.subsidyCost,
      maxStimulusIfMayor,
      maxEmbezzlementIfMayor,
      stimulusRecessionHeatThreshold: POLITICS_CONSTANTS.stimulusRecessionHeatThreshold,
      viewerBankDebtAffected: privateState.bankDebt,
      ratePlus2InterestDelta: plus2Int - curInt,
      rateMinus2InterestDelta: minus2Int - curInt,
      lastInspectionTarget: publicState.lastInspectionTarget,
      pendingPublicDecrees,
      resolvedPublicDecrees,
    },
  };
}

// ============================================================================
// 5. MUNICIPAL TENDER CLARITY (10.2 & 10.3)
// ============================================================================

export interface ViewerTenderPackageClarity {
  readonly year: number;
  readonly key: MunicipalTenderPackageKey;
  readonly districts: readonly DistrictId[];
  readonly ceiling: number;
  readonly status: 'open' | 'awarded' | 'unfilled';
  readonly viewerEligible: boolean;
  readonly viewerQualifyingTiles: readonly number[];
  readonly eligiblePlayerCount: number;
  readonly blockedReason: string | null;
  readonly winnerId: PlayerId | null;
  readonly winningQuote: number | null;
  readonly validBidCount: number;
  readonly unusedReleased: number;
}

export interface ViewerTenderClarity {
  readonly enabled: boolean;
  readonly status: 'disabled' | MunicipalTenderProgramStatus;
  readonly programStartYear: number;
  readonly programEndYear: number;
  readonly isProgramYearNow: boolean;
  readonly reconciledBudgetBase: number | null;
  readonly packagesPerYear: 0 | 1 | 2;
  readonly ceiling: number;
  readonly initialReserve: number;
  readonly remainingReserve: number;
  readonly spendablePublishedBudget: number;
  readonly serviceCost: number;
  readonly minQuote: number;
  readonly apCost: number;
  readonly viewerTieOrderRank: number;
  readonly tieOrder: readonly PlayerId[];
  readonly canSubmitNow: boolean;
  readonly blockedSummaryCode: string | null;
  readonly currentYearPackages: readonly ViewerTenderPackageClarity[];
  readonly pastYearPackages: readonly ViewerTenderPackageClarity[];
  readonly ownCurrentYearBid: MunicipalTenderBid | null;
  readonly ownPastBids: readonly MunicipalTenderBid[];
  readonly quotePreview: {
    readonly quote: number;
    readonly valid: boolean;
    readonly netIfWonBeforeTax: number;
    readonly holdRequired: number;
    readonly projectedFreeCash: number;
    readonly projectedAp: number;
    readonly winGuaranteed: false;
  } | null;
}

export function buildViewerTenderClarity(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  quoteInput?: number,
): ViewerTenderClarity {
  const config = validateConfig(publicState.config);
  const viewerId = privateState.viewerId;
  const fundingYear = getTenderFundingYear(config);
  const programStartYear = fundingYear + 1;
  const programEndYear = config.years.totalYears;
  const isProgramYearNow = isTenderProgramYear(publicState.year, config);

  const tieIdx = publicState.tieOrder.indexOf(viewerId);
  const viewerTieOrderRank = tieIdx >= 0 ? tieIdx + 1 : publicState.playerOrder.length;
  const tieOrder = [...publicState.tieOrder];

  if (!isMunicipalTendersEnabled(config) || publicState.municipalTenders === null) {
    return {
      enabled: false,
      status: 'disabled',
      programStartYear,
      programEndYear,
      isProgramYearNow,
      reconciledBudgetBase: null,
      packagesPerYear: 0,
      ceiling: 0,
      initialReserve: 0,
      remainingReserve: 0,
      spendablePublishedBudget: publicState.publishedCityBudget,
      serviceCost: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
      minQuote: MUNICIPAL_TENDER_CONSTANTS.minQuote,
      apCost: MUNICIPAL_TENDER_CONSTANTS.apCost,
      viewerTieOrderRank,
      tieOrder,
      canSubmitNow: false,
      blockedSummaryCode: 'MUNICIPAL_TENDERS_DISABLED',
      currentYearPackages: [],
      pastYearPackages: [],
      ownCurrentYearBid: null,
      ownPastBids: [],
      quotePreview: null,
    };
  }

  const mt = publicState.municipalTenders;
  const ownBids = privateState.ownMunicipalTenderBids ?? [];
  const ownCurrentYearBid = ownBids.find((b) => b.year === publicState.year) ?? null;
  const ownPastBids = ownBids.filter((b) => b.year < publicState.year);

  let blockedSummaryCode: string | null = null;
  if (mt.status === 'pending_funding') {
    blockedSummaryCode = 'PENDING_YEAR9_FUNDING';
  } else if (mt.status === 'inactive_no_reconciliation') {
    blockedSummaryCode = 'INACTIVE_NO_RECONCILIATION';
  } else if (mt.status === 'inactive_insufficient_budget') {
    blockedSummaryCode = 'INACTIVE_INSUFFICIENT_BUDGET';
  } else if (!isProgramYearNow) {
    blockedSummaryCode = 'TENDER_WRONG_YEAR';
  } else if (publicState.phase !== 'phase2_negotiation') {
    blockedSummaryCode = 'INVALID_PHASE';
  } else if (publicState.electionPending && !publicState.electionResolved) {
    blockedSummaryCode = 'ELECTION_PENDING';
  } else if (mt.resolvedYears.includes(publicState.year)) {
    blockedSummaryCode = 'TENDER_ALREADY_RESOLVED';
  } else if (ownCurrentYearBid !== null) {
    blockedSummaryCode = 'ALREADY_SUBMITTED_THIS_YEAR';
  } else if (privateState.apRemaining < MUNICIPAL_TENDER_CONSTANTS.apCost) {
    blockedSummaryCode = 'INSUFFICIENT_AP';
  } else if (privateState.freeCash < MUNICIPAL_TENDER_CONSTANTS.serviceCost) {
    blockedSummaryCode = 'INSUFFICIENT_FREE_CASH';
  }

  const mapPkg = (p: (typeof mt.packages)[number]): ViewerTenderPackageClarity => {
    const viewerEligible = p.eligiblePlayerIds.includes(viewerId);
    const viewerQualifyingTiles = p.eligibleTilesByPlayer[viewerId] ?? [];
    let blockedReason: string | null = null;
    if (p.status !== 'open') {
      blockedReason = 'TENDER_ALREADY_RESOLVED';
    } else if (!viewerEligible) {
      blockedReason = 'INELIGIBLE_FOR_TENDER_PACKAGE';
    } else if (blockedSummaryCode !== null) {
      blockedReason = blockedSummaryCode;
    }
    return {
      year: p.year,
      key: p.key,
      districts: [...p.districts],
      ceiling: p.ceiling,
      status: p.status,
      viewerEligible,
      viewerQualifyingTiles: [...viewerQualifyingTiles],
      eligiblePlayerCount: p.eligiblePlayerIds.length,
      blockedReason,
      winnerId: p.winnerId,
      winningQuote: p.winningQuote,
      validBidCount: p.validBidCount,
      unusedReleased: p.unusedReleased,
    };
  };

  const currentYearPackages = mt.packages
    .filter((p) => p.year === publicState.year)
    .map(mapPkg);
  const pastYearPackages = mt.packages
    .filter((p) => p.year < publicState.year)
    .map(mapPkg);

  const hasEligibleOpenPkg = currentYearPackages.some((p) => p.status === 'open' && p.viewerEligible);
  if (blockedSummaryCode === null && !hasEligibleOpenPkg) {
    blockedSummaryCode = 'INELIGIBLE_FOR_ALL_PACKAGES';
  }
  const canSubmitNow = blockedSummaryCode === null && hasEligibleOpenPkg;

  let quotePreview: ViewerTenderClarity['quotePreview'] = null;
  if (mt.status === 'active' && mt.ceiling >= MUNICIPAL_TENDER_CONSTANTS.minQuote) {
    const q =
      typeof quoteInput === 'number' && Number.isSafeInteger(quoteInput)
        ? quoteInput
        : Math.min(mt.ceiling, Math.max(MUNICIPAL_TENDER_CONSTANTS.minQuote, Math.floor((MUNICIPAL_TENDER_CONSTANTS.minQuote + mt.ceiling) / 2)));
    const valid =
      Number.isSafeInteger(q) &&
      q >= MUNICIPAL_TENDER_CONSTANTS.minQuote &&
      q <= mt.ceiling;
    quotePreview = {
      quote: q,
      valid,
      netIfWonBeforeTax: q - MUNICIPAL_TENDER_CONSTANTS.serviceCost,
      holdRequired: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
      projectedFreeCash: privateState.freeCash - MUNICIPAL_TENDER_CONSTANTS.serviceCost,
      projectedAp: Math.max(0, privateState.apRemaining - MUNICIPAL_TENDER_CONSTANTS.apCost),
      winGuaranteed: false,
    };
  }

  return {
    enabled: true,
    status: mt.status,
    programStartYear,
    programEndYear,
    isProgramYearNow,
    reconciledBudgetBase: mt.reconciledBudgetBase,
    packagesPerYear: mt.packagesPerYear,
    ceiling: mt.ceiling,
    initialReserve: mt.initialReserve,
    remainingReserve: mt.remainingReserve,
    spendablePublishedBudget: publicState.publishedCityBudget,
    serviceCost: MUNICIPAL_TENDER_CONSTANTS.serviceCost,
    minQuote: MUNICIPAL_TENDER_CONSTANTS.minQuote,
    apCost: MUNICIPAL_TENDER_CONSTANTS.apCost,
    viewerTieOrderRank,
    tieOrder,
    canSubmitNow,
    blockedSummaryCode,
    currentYearPackages,
    pastYearPackages,
    ownCurrentYearBid,
    ownPastBids,
    quotePreview,
  };
}

// ============================================================================
// 6. CONTEXTUAL NEGOTIATION SUGGESTION (10.3 · EDITABLE DRAFT ONLY · NO LEAKS)
// ============================================================================

export type NegotiationSuggestionKind =
  | 'supply_contract'
  | 'conditional_construction'
  | 'p2p_loan';

export interface NegotiationSuggestion {
  readonly kind: NegotiationSuggestionKind;
  readonly reasonCode:
    | 'visible_store_goods_gap'
    | 'visible_factory_surplus'
    | 'visible_capital_need_build'
    | 'creditor_lending_opportunity';
  readonly counterpartyId: PlayerId;
  readonly summaryKey: string;
  /** Controlled 1-year conditional incremental benefit (never gross principal or unverified Y2+ profit). */
  readonly estimatedViewerBenefit: number;
  /** Controlled 1-year conditional incremental benefit to counterparty (distinct from gross principal/receipts). */
  readonly estimatedCounterpartyBenefit: number;
  /** Immediate outlay or contract annual price / lent principal paid by viewer. */
  readonly costToViewer: number;
  /** Gross annual transfer or principal amount (explicitly separated from net incremental benefit). */
  readonly principalOrAnnualTransfer: number;
  readonly estimateBasis:
    | 'conditional_one_year_market'
    | 'conditional_build_book_and_one_year'
    | 'contractual_interest_vs_principal';
  readonly termEndYear: number;
  /** Optional annual interest charge for P2P loan suggestions (W10-R2b). */
  readonly annualInterestAmount?: number;
  /** Optional count of contractual Step 8 interest charges through maturity inclusive (W10-R2b). */
  readonly scheduledInterestPayments?: number;
  readonly draft: Readonly<Record<string, unknown>>;
  readonly viewerObligationKey: string;
  readonly counterpartyObligationKey: string;
  readonly riskNoteKey: string;
}

function areDistrictsHubConnected(
  tiles: readonly PublicTileState[],
  config: GameConfig,
  d1: DistrictId,
  d2: DistrictId,
): boolean {
  if (d1 === d2) return true;
  const cfg1 = config.map.districts.find((d) => d.id === d1);
  const cfg2 = config.map.districts.find((d) => d.id === d2);
  if (!cfg1 || !cfg2) return false;
  const h1 = tiles[cfg1.hubTile];
  const h2 = tiles[cfg2.hubTile];
  return Boolean(h1 && h2 && h1.totalShares > 0 && h2.totalShares > 0);
}

/**
 * Surfaces at most one relevant existing bilateral contract + eligible counterparty
 * when a genuine visible supply shortage, factory surplus, or capital need creates a
 * mutually defensible legal opportunity (10.3 / W10-R1e).
 * Evaluates supply contracts through the real resolveMarket core using ONLY PublicState +
 * viewer's PlayerPrivateState (never peeks rival wallets, hidden orders, or private offers).
 */
export function buildNegotiationSuggestion(
  publicState: PublicState,
  privateState: PlayerPrivateState,
): NegotiationSuggestion | null {
  if (
    publicState.phase !== 'phase2_negotiation' ||
    publicState.year < 1 ||
    (publicState.electionPending && !publicState.electionResolved)
  ) {
    return null;
  }

  const viewerId = privateState.viewerId;
  const config = validateConfig(publicState.config);
  const evalState = buildViewerScoringState(publicState, privateState);

  const boundSupplyPairs = new Set<string>();
  for (const sc of privateState.ownSupplyContracts) {
    if (sc.status === 'active') {
      boundSupplyPairs.add(`${sc.supplierTileIndex}:${sc.recipientTileIndex}`);
    }
  }
  for (const so of privateState.ownSupplyContractOffers) {
    if (so.status === 'open') {
      boundSupplyPairs.add(`${so.supplierTileIndex}:${so.recipientTileIndex}`);
    }
  }

  const factories = publicState.tiles.filter(
    (t) => t.kind === 'buildable' && t.building?.type === 'I' && t.ownerCEO !== null,
  );
  const stores = publicState.tiles.filter(
    (t) => t.kind === 'buildable' && t.building?.type === 'C' && t.ownerCEO !== null,
  );

  // Evaluate baseline visible market state once using strictly authorized board state (accounts for
  // local factories, active hub imports, NPC goods supply/demand, and viewer's existing contracts).
  const baseMarketReport =
    factories.length > 0 && stores.length > 0 ? resolveMarket(evalState, config) : null;

  const evaluateMutuallyBeneficialSupplyPair = (
    fac: PublicTileState,
    store: PublicTileState,
  ): {
    readonly qty: number;
    readonly annualPrice: number;
    readonly viewerBenefit: number;
    readonly counterpartyBenefit: number;
  } | null => {
    if (!baseMarketReport || !fac.ownerCEO || !store.ownerCEO || !fac.district || !store.district) {
      return null;
    }
    if (fac.ownerCEO === store.ownerCEO) return null;
    if (!areDistrictsHubConnected(publicState.tiles, config, fac.district, store.district)) {
      return null;
    }
    if (boundSupplyPairs.has(`${fac.index}:${store.index}`)) return null;

    const supplierId = fac.ownerCEO;
    const buyerId = store.ownerCEO;
    const facOut = config.buildings.I.goodsOutput[fac.building!.level - 1] ?? 3;
    const storeNeed = config.buildings.C.goodsNeed[store.building!.level - 1] ?? 2;
    const maxQty = Math.max(1, Math.min(storeNeed, facOut));
    const endYear = Math.min(config.years.totalYears, publicState.year + 1);

    const runWithContract = (qty: number, annualPrice: number) => {
      const candidate: SupplyContract = {
        id: '__probe_supply_contract__',
        offerId: '__probe_supply_offer__',
        supplierPartyId: supplierId,
        recipientPartyId: buyerId,
        supplierTileIndex: fac.index,
        recipientTileIndex: store.index,
        quantity: qty,
        annualPrice,
        shortfallPenaltyPerUnit: 15,
        startYear: publicState.year,
        endYear,
        signedOrder: evalState.supplyContracts.length + 1,
        status: 'active',
      };
      return resolveMarket(
        {
          ...evalState,
          supplyContracts: [...evalState.supplyContracts, candidate],
        },
        config,
      );
    };

    let best: {
      readonly qty: number;
      readonly annualPrice: number;
      readonly viewerBenefit: number;
      readonly counterpartyBenefit: number;
      readonly jointSurplus: number;
    } | null = null;

    for (let qty = maxQty; qty >= 1; qty -= 1) {
      const zeroRep = runWithContract(qty, 0);
      const del = (zeroRep.supplyContractDeliveries ?? []).find(
        (d) => d.contractId === '__probe_supply_contract__',
      );
      if (!del || del.deliveredQty.n <= 0n || del.shortfallQty.n > 0n) continue;

      const baseBuyer = getOwnValue(baseMarketReport.playerCashDeltas, buyerId) ?? 0;
      const baseSupplier = getOwnValue(baseMarketReport.playerCashDeltas, supplierId) ?? 0;
      const buyerGainAtZero = (getOwnValue(zeroRep.playerCashDeltas, buyerId) ?? 0) - baseBuyer;
      const supplierGainAtZero =
        (getOwnValue(zeroRep.playerCashDeltas, supplierId) ?? 0) - baseSupplier;
      const jointSurplus = buyerGainAtZero + supplierGainAtZero;

      // Require genuine positive joint surplus and strictly positive benefit for both sides.
      const minPrice = Math.max(1, 1 - supplierGainAtZero);
      const maxPrice = buyerGainAtZero - 1;
      if (jointSurplus < 2 || minPrice > maxPrice) continue;

      const annualPrice = Math.floor((minPrice + maxPrice) / 2);
      const exactRep = runWithContract(qty, annualPrice);
      const buyerNet = (getOwnValue(exactRep.playerCashDeltas, buyerId) ?? 0) - baseBuyer;
      const supplierNet = (getOwnValue(exactRep.playerCashDeltas, supplierId) ?? 0) - baseSupplier;
      const viewerBenefit = viewerId === buyerId ? buyerNet : supplierNet;
      const counterpartyBenefit = viewerId === buyerId ? supplierNet : buyerNet;

      if (viewerBenefit > 0 && counterpartyBenefit > 0) {
        if (best === null || jointSurplus > best.jointSurplus) {
          best = { qty, annualPrice, viewerBenefit, counterpartyBenefit, jointSurplus };
        }
      }
    }

    if (!best) return null;
    return {
      qty: best.qty,
      annualPrice: best.annualPrice,
      viewerBenefit: best.viewerBenefit,
      counterpartyBenefit: best.counterpartyBenefit,
    };
  };

  // 1) Genuine visible store goods shortage (goodsFactor < 1 after local, hub import, and NPC supply).
  if (baseMarketReport) {
    for (const store of stores) {
      if (store.ownerCEO !== viewerId || !store.district) continue;
      const dRep = baseMarketReport.districts[store.district];
      // Require actual unfilled store demand after ALL authorized sources (local + imports + NPC).
      if (!dRep || dRep.goodsFactor.n >= dRep.goodsFactor.d) continue;

      for (const fac of factories) {
        if (!fac.ownerCEO || fac.ownerCEO === viewerId || !fac.district) continue;
        const evalPair = evaluateMutuallyBeneficialSupplyPair(fac, store);
        if (!evalPair) continue;
        const termEndYear = Math.min(config.years.totalYears, publicState.year + 1);
        return {
          kind: 'supply_contract',
          reasonCode: 'visible_store_goods_gap',
          counterpartyId: fac.ownerCEO,
          summaryKey: 'sugSupplyBuySummary',
          estimatedViewerBenefit: evalPair.viewerBenefit,
          estimatedCounterpartyBenefit: evalPair.counterpartyBenefit,
          costToViewer: evalPair.annualPrice,
          principalOrAnnualTransfer: evalPair.annualPrice,
          estimateBasis: 'conditional_one_year_market',
          termEndYear,
          draft: {
            counterpartyId: fac.ownerCEO,
            supplierTileIndex: fac.index,
            recipientTileIndex: store.index,
            quantity: evalPair.qty,
            annualPrice: evalPair.annualPrice,
            shortfallPenaltyPerUnit: 15,
            endYear: termEndYear,
          },
          viewerObligationKey: 'sugSupplyBuyerOblig',
          counterpartyObligationKey: 'sugSupplySellerOblig',
          riskNoteKey: 'sugSupplyRisk',
        };
      }
    }

    // 2) Genuine visible unsold factory surplus (sellThrough < 1 after local, export, and NPC demand).
    for (const fac of factories) {
      if (fac.ownerCEO !== viewerId || !fac.district) continue;
      const dRep = baseMarketReport.districts[fac.district];
      if (!dRep || dRep.sellThrough.n >= dRep.sellThrough.d) continue;

      for (const store of stores) {
        if (!store.ownerCEO || store.ownerCEO === viewerId || !store.district) continue;
        const evalPair = evaluateMutuallyBeneficialSupplyPair(fac, store);
        if (!evalPair) continue;
        const termEndYear = Math.min(config.years.totalYears, publicState.year + 1);
        return {
          kind: 'supply_contract',
          reasonCode: 'visible_factory_surplus',
          counterpartyId: store.ownerCEO,
          summaryKey: 'sugSupplySellSummary',
          estimatedViewerBenefit: evalPair.viewerBenefit,
          estimatedCounterpartyBenefit: evalPair.counterpartyBenefit,
          costToViewer: 0,
          principalOrAnnualTransfer: evalPair.annualPrice,
          estimateBasis: 'conditional_one_year_market',
          termEndYear,
          draft: {
            counterpartyId: store.ownerCEO,
            supplierTileIndex: fac.index,
            recipientTileIndex: store.index,
            quantity: evalPair.qty,
            annualPrice: evalPair.annualPrice,
            shortfallPenaltyPerUnit: 15,
            endYear: termEndYear,
          },
          viewerObligationKey: 'sugSupplySellerOblig',
          counterpartyObligationKey: 'sugSupplyBuyerOblig',
          riskNoteKey: 'sugSupplyRisk',
        };
      }
    }
  }

  // 3) Visible capital need for a legal build/upgrade where viewer lacks cash & bank room -> suggest Conditional Construction.
  if (privateState.apRemaining >= 1) {
    const maxDebt = computePlayerMaxDebt(evalState, viewerId, config);
    const borrowRoom = publicState.isRecession ? 0 : Math.max(0, maxDebt - privateState.bankDebt);
    const eligibleCounterparty = publicState.playerOrder.find((pid) => pid !== viewerId) ?? null;

    if (eligibleCounterparty !== null) {
      for (const tile of evalState.tiles) {
        if (
          tile.kind !== 'buildable' ||
          tile.actingCEO !== viewerId ||
          tile.acquiredYear === null ||
          tile.acquiredYear >= publicState.year ||
          tile.constructionActionYear === publicState.year
        ) {
          continue;
        }
        const alreadyPending = privateState.ownConstructionOrders.some(
          (o) => o.year === publicState.year && o.status === 'pending' && o.tileIndex === tile.index,
        );
        if (alreadyPending) continue;

        const action: 'build' | 'upgrade' = tile.building === null ? 'build' : 'upgrade';
        const bType: BuildingType = tile.building !== null ? tile.building.type : 'C';
        if (
          tile.building !== null &&
          tile.building.level >= config.buildings[tile.building.type].maxLevel
        ) {
          continue;
        }
        const eff = getEffectiveConstructionCost(evalState, tile, action, bType, viewerId, config);
        if (!eff.ok) continue;
        if (privateState.freeCash < eff.cost && privateState.freeCash + borrowRoom < eff.cost) {
          const shortfall = eff.cost - Math.max(0, privateState.freeCash);
          const funderContribution = Math.min(eff.cost, Math.max(50, shortfall));
          const builderOutlay = Math.max(0, eff.cost - funderContribution);

          // Evaluate exact conditional construction through the shared authorized projection
          // pipeline (real list-price share issuance, Hamilton distribution, Builder discount,
          // existing minority shares, pending viewer bids, and resolveMarket — W10-R2c / AC16).
          const proposeCmd: GameCommand = {
            type: 'propose_conditional_construction',
            proposerId: viewerId,
            counterpartyId: eligibleCounterparty,
            builderPlayerId: viewerId,
            funderPlayerId: eligibleCounterparty,
            tileIndex: tile.index,
            action,
            ...(action === 'build' ? { buildingType: bType } : {}),
            funderContribution,
          };
          const probeBase = reconstructHypotheticalState(publicState, privateState, config);
          const propRes = applyCommand(probeBase, proposeCmd);
          if (!propRes.ok) continue;
          const offerId = propRes.state.conditionalConstructionOffers.at(-1)?.id;
          if (!offerId) continue;

          const acceptCmd: GameCommand = {
            type: 'accept_conditional_construction',
            playerId: eligibleCounterparty,
            offerId,
          };
          const prepared = prepareHypotheticalCandidateStates(
            publicState,
            privateState,
            [proposeCmd, acceptCmd],
            config,
          );
          if (!prepared.ok) continue;

          const beforeRep = resolveMarket(prepared.beforeBoard, config);
          const afterRep = resolveMarket(prepared.afterBoard, config);
          const viewerOpDelta =
            (getOwnValue(afterRep.playerCashDeltas, viewerId) ?? 0) -
            (getOwnValue(beforeRep.playerCashDeltas, viewerId) ?? 0);
          const funderOpDelta =
            (getOwnValue(afterRep.playerCashDeltas, eligibleCounterparty) ?? 0) -
            (getOwnValue(beforeRep.playerCashDeltas, eligibleCounterparty) ?? 0);

          const tileBookShareVfinal = (st: GameState, pid: PlayerId): number => {
            const t = st.tiles[tile.index]!;
            const sh = getPlayerShares(t, pid);
            if (t.totalShares <= 0 || sh <= 0) return 0;
            const terminalBook = computeTerminalWindowVfinal(computeTileBookValue(t, config), []);
            return toSafeNumber(
              floorRational(rational(BigInt(terminalBook) * BigInt(sh), BigInt(t.totalShares))),
              'svf',
            );
          };
          const viewerBookVfDelta =
            tileBookShareVfinal(prepared.afterBoard, viewerId) -
            tileBookShareVfinal(prepared.beforeBoard, viewerId);
          const funderBookVfDelta =
            tileBookShareVfinal(prepared.afterBoard, eligibleCounterparty) -
            tileBookShareVfinal(prepared.beforeBoard, eligibleCounterparty);

          const viewerNetEstimate = viewerOpDelta + viewerBookVfDelta - builderOutlay;
          const funderNetEstimate = funderOpDelta + funderBookVfDelta - funderContribution;

          return {
            kind: 'conditional_construction',
            reasonCode: 'visible_capital_need_build',
            counterpartyId: eligibleCounterparty,
            summaryKey: 'sugCoBuildSummary',
            estimatedViewerBenefit: viewerNetEstimate,
            estimatedCounterpartyBenefit: funderNetEstimate,
            costToViewer: builderOutlay,
            principalOrAnnualTransfer: funderContribution,
            estimateBasis: 'conditional_build_book_and_one_year',
            termEndYear: publicState.year,
            draft: {
              counterpartyId: eligibleCounterparty,
              builderPlayerId: viewerId,
              funderPlayerId: eligibleCounterparty,
              tileIndex: tile.index,
              action,
              buildingType: bType,
              funderContribution,
            },
            viewerObligationKey: 'sugCoBuildBuilderOblig',
            counterpartyObligationKey: 'sugCoBuildFunderOblig',
            riskNoteKey: 'sugCoBuildRisk',
          };
        }
      }
    }
  }

  // 4) City Creditor / Banker cash-rich P2P lending opportunity (using strictly public share holdings).
  const pubPlayer = getOwnValue(publicState.publicPlayers, viewerId);
  const wantsCreditor =
    privateState.secretObjective === 'city_creditor' ||
    (config.modules.rolesEnabled && pubPlayer?.role === 'banker');
  if (
    wantsCreditor &&
    publicState.year < config.years.totalYears &&
    privateState.freeCash >= 500
  ) {
    const baseRate = config.macro[publicState.macroState].baseRatePct;
    const rateAdj = getEffectiveBaseRateAdjustmentPct(evalState, config);
    const ratePct = Math.max(1, baseRate + rateAdj + 2);
    const maturityYear = Math.min(config.years.totalYears, publicState.year + 2);
    const alreadyBorrower = new Set(privateState.qualifyingP2PBorrowers);

    // Prefer an opponent not yet in qualifyingP2PBorrowers who visibly holds buildable shares.
    const candidates = [
      ...publicState.playerOrder.filter((pid) => pid !== viewerId && !alreadyBorrower.has(pid)),
      ...publicState.playerOrder.filter((pid) => pid !== viewerId && alreadyBorrower.has(pid)),
    ];
    for (const borrowerId of candidates) {
      const colTile = publicState.tiles.find((t) => {
        if (t.kind !== 'buildable' || t.totalShares <= 0) return false;
        const owned = Object.hasOwn(t.shares, borrowerId) ? t.shares[borrowerId]! : 0;
        const antiLocked = publicState.antitrustForcedLots
          .filter(
            (l) =>
              l.tileIndex === t.index &&
              l.defendantId === borrowerId &&
              l.status === 'pending_auction',
          )
          .reduce((a, l) => a + l.sharesLocked, 0);
        return owned - antiLocked >= 2500;
      });
      if (!colTile) continue;
      const principal = P2P_CONSTANTS.cityCreditorMinLoanPrincipal;
      const annualInterest = Math.ceil((principal * ratePct) / 100);
      // Step 8 collects interest in BOTH origination and maturity years inclusive (W10-R2b).
      const effectiveMaturityYear = Math.min(config.years.totalYears, maturityYear);
      const scheduledInterestPayments = Math.max(1, effectiveMaturityYear - publicState.year + 1);
      const totalInterest = annualInterest * scheduledInterestPayments;
      return {
        kind: 'p2p_loan',
        reasonCode: 'creditor_lending_opportunity',
        counterpartyId: borrowerId,
        summaryKey: 'sugP2PLendSummary',
        // Clearly separate full-term contractual gross interest from principal transfer.
        estimatedViewerBenefit: totalInterest,
        estimatedCounterpartyBenefit: -totalInterest,
        costToViewer: principal,
        principalOrAnnualTransfer: principal,
        estimateBasis: 'contractual_interest_vs_principal',
        termEndYear: effectiveMaturityYear,
        annualInterestAmount: annualInterest,
        scheduledInterestPayments,
        draft: {
          counterpartyId: borrowerId,
          lenderId: viewerId,
          borrowerId,
          principal,
          annualInterestRatePct: ratePct,
          maturityYear: effectiveMaturityYear,
          collateralTileIndex: colTile.index,
          collateralShares: 2500,
        },
        viewerObligationKey: 'sugP2PLenderOblig',
        counterpartyObligationKey: 'sugP2PBorrowerOblig',
        riskNoteKey: 'sugP2PRisk',
      };
    }
  }

  return null;
}

export interface ViewerDecisionClarityBundle {
  readonly objectiveProgress: ViewerObjectiveProgress;
  readonly heatInsurance: ViewerHeatInsuranceAnalysis;
  readonly politics: ViewerPoliticsClarity;
  readonly tenders: ViewerTenderClarity;
  readonly negotiationSuggestion: NegotiationSuggestion | null;
  /** Strictly viewer-private conditional insurance lock-refund warnings for open incoming Direct Trade offers where viewer is seller (W10-R1b). */
  readonly incomingSellerTradeInsuranceRisks: Readonly<Record<string, PreviewInsuranceRiskSummary>>;
}

export function buildViewerDecisionClarity(
  publicState: PublicState,
  privateState: PlayerPrivateState,
): ViewerDecisionClarityBundle {
  const viewerId = privateState.viewerId;
  const incomingSellerTradeInsuranceRisks: Record<string, PreviewInsuranceRiskSummary> = {};
  if (publicState.config.modules.insuranceEnabled) {
    const baseIns = buildHeatInsuranceAnalysis(publicState, privateState);
    const baseIds = new Set(baseIns.policiesAtRisk.map((p) => p.policyId));
    const baseRefund = baseIns.totalRefundAtLock;
    for (const offer of privateState.ownDirectTradeOffers) {
      if (offer.status !== 'open' || offer.sellerId !== viewerId) continue;
      const risk = buildHeatInsuranceAnalysis(publicState, privateState, {
        sellTileIndex: offer.tileIndex,
        sellShares: offer.shareAmount,
      });
      const addedRefund = Math.max(0, risk.totalRefundAtLock - baseRefund);
      const newlyCancelled = risk.policiesAtRisk.filter((p) => !baseIds.has(p.policyId));
      // Only attach a conditional seller trade risk when accepting this offer actually adds cancellation at lock (W10-R3a).
      if (addedRefund > 0 && newlyCancelled.length > 0) {
        incomingSellerTradeInsuranceRisks[offer.id] = {
          isConditional: true,
          currentExposureFloor: risk.currentExposureFloor,
          projectedExposureFloor: risk.projectedExposureFloor,
          currentCapacity: risk.currentCapacity,
          projectedCapacity: risk.projectedCapacity,
          activePolicyCount: risk.activePolicies.length,
          policiesAtRisk: risk.policiesAtRisk,
          totalRefundAtLock: risk.totalRefundAtLock,
          baselineRefundAtLock: baseRefund,
          actionAddedRefundAtLock: addedRefund,
          newlyCancelledPoliciesAtRisk: newlyCancelled,
          triggerSource: 'seller_trade',
          postConstructionExposureChange: null,
        };
      }
    }
  }

  return {
    objectiveProgress: buildViewerObjectiveProgress(publicState, privateState),
    heatInsurance: buildHeatInsuranceAnalysis(publicState, privateState),
    politics: buildViewerPoliticsClarity(publicState, privateState),
    tenders: buildViewerTenderClarity(publicState, privateState),
    negotiationSuggestion: buildNegotiationSuggestion(publicState, privateState),
    incomingSellerTradeInsuranceRisks,
  };
}
