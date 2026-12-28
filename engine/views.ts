import { resolveSealedAuction } from './auction.ts';
import {
  type BankLiquidationLot,
  computeBankInterestDue,
  computePlayerMaxDebt,
  computePlayerWealthTax,
  getBankLiquidationLots,
} from './banking.ts';
import { applyCommand } from './commands.ts';
import { validateConfig } from './config.ts';
import { resolveConstruction } from './construction.ts';
import { resolveCovertStep3 } from './covert.ts';
import { getMajorityVoteThreshold } from './politics.ts';
import {
  type PortfolioMarketImpact,
  evaluatePortfolioMarketImpact,
} from './market.ts';
import { rational } from './math.ts';
import { getOwnValue, getPlayerShares } from './shares.ts';
import {
  computePlayerNetWorth,
  deriveMacroState,
  getFreeCash,
  resolveBoundConfig,
} from './state.ts';
import type {
  ActivePolicyEffects,
  AntitrustAssessment,
  AntitrustForcedLot,
  CoInvestorApproval,
  CommandError,
  ConditionalConstructionOffer,
  ConstructionOrder,
  CovertOrder,
  DirectTradeOffer,
  ElectionBallotOrder,
  EmbezzlementRecord,
  EscrowHold,
  FinalScoringReport,
  GameCommand,
  GameConfig,
  GamePhase,
  GameState,
  InsurancePolicy,
  LedgerEntry,
  LiquidationBidOrder,
  MacroState,
  MarketSettlementReport,
  MayorDecreeOrder,
  ObjectiveId,
  PlayerId,
  PlayerState,
  PolicyTarget,
  Rational,
  RoleId,
  SealedBidOrder,
  TileState,
  YearStartSnapshot,
} from './types.ts';

export type ServerState = GameState;

export interface PublicPlayerInfo {
  readonly id: PlayerId;
  readonly name: string;
  readonly creditScore: number;
  readonly prestige: number;
  readonly extraVotes: number;
  readonly bankruptcyCount: number;
  readonly loanBanYears: number;
  readonly publicServiceYearsRemaining: number;
  readonly consecutiveMayorTerms: number;
  readonly antitrustMonitored: boolean;
  readonly role: RoleId | null;
}

export interface PublicTileState {
  readonly index: number;
  readonly kind: TileState['kind'];
  readonly district: TileState['district'];
  readonly cornerId: TileState['cornerId'];
  readonly name: string;
  readonly basePrice: number;
  readonly shares: Readonly<Record<PlayerId, number>>;
  readonly bankShares: number;
  readonly totalShares: number;
  readonly ownerCEO: PlayerId | null;
  readonly actingCEO: PlayerId | null;
  readonly ceoDelegation: TileState['ceoDelegation'];
  readonly buildContractLockedUntilStep2: boolean;
  readonly acquiredYear: number | null;
  readonly building: TileState['building'];
  readonly hubProfitHistory: readonly number[];
  readonly attraction: number;
  readonly constructionActionYear: number | null;
  readonly strikeImmuneUntilYear: number | null;
}

export interface PublicTermInfo {
  readonly termId: number;
  readonly mayorId: PlayerId;
  readonly startYear: number;
  readonly scheduledEndYear: number;
  readonly isSpecialTerm: boolean;
  readonly baselineCityRevenue: number;
}

export interface PublicAnnualSettlementSummary {
  readonly year: number;
  readonly openingHeat: number;
  readonly closingHeat: number;
  readonly wasRecession: boolean;
  readonly recessionTriggered: boolean;
  readonly nextIsRecession: boolean;
  readonly nextMacroState: MacroState;
  readonly constructionSpendB: number;
  readonly netVoluntaryDebtL: number;
  readonly cityEconomicRevenue: number;
  readonly cityDesignCapacity: Rational;
  readonly spendDebtHeatDelta: number;
  readonly utilizationHeatDelta: number;
  readonly totalWealthTaxCollected: number;
  readonly totalInsurancePayout: number;
  readonly publicRestructurings: readonly {
    readonly playerId: PlayerId;
    readonly liquidatedTiles: readonly number[];
    readonly enteredChapter11: boolean;
  }[];
}

export interface PublicLedgerEntry {
  readonly id: number;
  readonly year: number;
  readonly phase: GamePhase;
  readonly step: string;
  readonly kind: LedgerEntry['kind'];
  readonly playerId: PlayerId | null;
  readonly tileIndex: number | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface PublicNoConfidenceMotion {
  readonly year: number;
  readonly targetMayorId: PlayerId;
  readonly votes: Readonly<Record<PlayerId, boolean>>;
  readonly yesCount: number;
  readonly threshold: number;
}

export interface PublicAntitrustCase {
  readonly year: number;
  readonly defendantId: PlayerId;
  readonly votes: Readonly<Record<PlayerId, boolean>>;
  readonly yesCount: number;
  readonly threshold: number;
}

/**
 * GDD Section 11 PublicState: strictly excludes unrevealed seed, rngState, actualCityBudget,
 * termOperatingBudgetDelta, secret embezzlement, rivals' wallets/debts/objectives, and
 * rivals' pending sealed bids, construction orders, or covert orders.
 */
export interface PublicState {
  readonly config: GameConfig;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly year: number;
  readonly phase: GamePhase;
  readonly heat: number;
  readonly isRecession: boolean;
  readonly macroState: MacroState;
  readonly publishedCityBudget: number;
  readonly publishedCityBudgetUnaudited: true;
  readonly playerOrder: readonly PlayerId[];
  readonly draftOrder: readonly PlayerId[];
  readonly draftCursor: number;
  readonly tieOrder: readonly PlayerId[];
  readonly publicPlayers: Readonly<Record<PlayerId, PublicPlayerInfo>>;
  readonly tiles: readonly PublicTileState[];
  readonly liquidationAuctionsClosed: boolean;
  readonly bankLiquidationLots: readonly BankLiquidationLot[];
  readonly publicLiquidationBids: readonly LiquidationBidOrder[];
  readonly electionPending: boolean;
  readonly electionResolved: boolean;
  readonly publicDecreeWindowClosed: boolean;
  readonly vetoWindowClosed: boolean;
  readonly activeMayorId: PlayerId | null;
  readonly activeTermPublic: PublicTermInfo | null;
  readonly lastInspectionTarget: PolicyTarget | null;
  readonly activePolicyEffects: ActivePolicyEffects;
  readonly publicDecrees: readonly MayorDecreeOrder[];
  readonly openNoConfidenceMotion: PublicNoConfidenceMotion | null;
  readonly openAntitrustCases: readonly PublicAntitrustCase[];
  readonly struckTilesThisYear: readonly number[];
  readonly antitrustForcedLots: readonly AntitrustForcedLot[];
  readonly lastMarketReport: MarketSettlementReport | null;
  readonly lastYearEndAntitrust: AntitrustAssessment | null;
  readonly lastAnnualSettlementPublic: PublicAnnualSettlementSummary | null;
  readonly finalScoring: FinalScoringReport | null;
  readonly publicLedger: readonly PublicLedgerEntry[];
}

/**
 * GDD Section 11 PlayerPrivateState: viewer's exact financial state, own queued orders,
 * own objective, own tile security, and authorized privileged information only.
 */
export interface PlayerPrivateState {
  readonly viewerId: PlayerId;
  readonly year: number;
  readonly cash: number;
  readonly lockedCash: number;
  readonly freeCash: number;
  readonly bankDebt: number;
  readonly autoFundLimit: number;
  readonly apRemaining: number;
  readonly netWorth: Rational;
  readonly lastWealthTaxPaid: number | null;
  readonly secretObjective: ObjectiveId | null;
  readonly objectiveCandidates: readonly ObjectiveId[];
  readonly totalBankInterestPaid: number;
  readonly successfulAudits: number;
  readonly supremeLeaderQualified: boolean;
  readonly insurancePayoutsReceived: number;
  readonly liquidationLotsBought: number;
  readonly cumulativeHubRevenue: number;
  readonly ownEscrowHolds: readonly EscrowHold[];
  readonly ownOrderCoInvestorHolds: readonly EscrowHold[];
  readonly ownSealedBids: readonly SealedBidOrder[];
  readonly ownLiquidationBids: readonly LiquidationBidOrder[];
  readonly ownConstructionOrders: readonly ConstructionOrder[];
  readonly ownCovertOrders: readonly CovertOrder[];
  readonly ownElectionBallots: readonly ElectionBallotOrder[];
  readonly ownCoInvestorApprovals: readonly CoInvestorApproval[];
  readonly ownDirectTradeOffers: readonly DirectTradeOffer[];
  readonly ownConditionalConstructionOffers: readonly ConditionalConstructionOffer[];
  readonly ownInsurancePolicies: readonly InsurancePolicy[];
  readonly protectedTileIndices: readonly number[];
  readonly actualCityBudget: number | null;
  readonly authorizedEmbezzlementLog: readonly EmbezzlementRecord[] | null;
  readonly ownPendingMayorDecrees: readonly MayorDecreeOrder[];
  readonly mayorNegotiationStarted: boolean;
}

const PUBLIC_LEDGER_HIDDEN_KINDS = new Set<LedgerEntry['kind']>([
  'election_ballot_submitted',
  'campaign_funds_paid',
  'mayor_embezzled',
  'embezzlement_log_inspected',
  'auction_bid_submitted',
  'construction_order_submitted',
  'construction_order_cancelled',
  'covert_order_submitted',
  'covert_order_cancelled',
  'covert_order_refunded',
  'security_activated',
  'escrow_locked',
  'escrow_released',
  'ap_spent',
  'ap_refunded',
  'auto_fund_limit_updated',
  'co_investment_approved',
  'build_contract_authorized',
  'bank_borrowed',
  'bank_repaid',
  'insurance_purchased',
  'insurance_cancelled_refund',
  'bank_interest_charged',
  'wealth_tax_paid',
  'rescue_borrowed',
  'direct_trade_proposed',
  'direct_trade_rejected',
  'direct_trade_cancelled',
  'direct_trade_payment',
  'direct_trade_receipt',
  'conditional_construction_proposed',
  'conditional_construction_rejected',
  'conditional_construction_cancelled',
  'conditional_construction_signed',
]);

/**
 * Deeply clones and freezes any view payload (handling bigint Rationals, arrays, and plain objects)
 * so in-process edits to returned PublicState, PlayerPrivateState, or ActionPreviewResult objects
 * can never mutate authoritative ServerState (W4-R12).
 */
function deepCloneAndFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const out = value.map((item) => deepCloneAndFreeze(item));
    return Object.freeze(out) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = deepCloneAndFreeze(v);
  }
  return Object.freeze(out) as T;
}

/**
 * Constructs a strictly sanitized PublicState view from ServerState (GDD Section 11).
 */
export function buildPublicState(serverState: ServerState): PublicState {
  const publicPlayers: Record<PlayerId, PublicPlayerInfo> = {};
  for (const pid of serverState.playerOrder) {
    const p = getOwnValue(serverState.players, pid)!;
    publicPlayers[pid] = {
      id: p.id,
      name: p.name,
      creditScore: p.creditScore,
      prestige: p.prestige,
      extraVotes: p.extraVotes,
      bankruptcyCount: p.bankruptcyCount,
      loanBanYears: p.loanBanYears,
      publicServiceYearsRemaining: p.publicServiceYearsRemaining,
      consecutiveMayorTerms: p.consecutiveMayorTerms,
      antitrustMonitored: p.antitrustMonitored,
      role: p.role,
    };
  }

  const tiles: PublicTileState[] = serverState.tiles.map((t) => ({
    index: t.index,
    kind: t.kind,
    district: t.district,
    cornerId: t.cornerId,
    name: t.name,
    basePrice: t.basePrice,
    shares: { ...t.shares },
    bankShares: t.bankShares,
    totalShares: t.totalShares,
    ownerCEO: t.ownerCEO,
    actingCEO: t.actingCEO,
    ceoDelegation: t.ceoDelegation ? { ...t.ceoDelegation } : null,
    // Keep private signed construction contracts hidden from third parties in PublicState until
    // an ownerCEO change makes the active control lock publicly observable (GDD Section 11 / AC16).
    buildContractLockedUntilStep2:
      t.buildContractLockedUntilStep2 &&
      t.actingCEO !== (t.ceoDelegation ? t.ceoDelegation.hiredCeo : t.ownerCEO),
    acquiredYear: t.acquiredYear,
    building: t.building
      ? {
          ...t.building,
          profitHistory: [...t.building.profitHistory],
        }
      : null,
    hubProfitHistory: [...t.hubProfitHistory],
    attraction: t.attraction,
    constructionActionYear: t.constructionActionYear,
    strikeImmuneUntilYear: t.strikeImmuneUntilYear,
  }));

  const activeTermPublic: PublicTermInfo | null = serverState.activeTerm
    ? {
        termId: serverState.activeTerm.termId,
        mayorId: serverState.activeTerm.mayorId,
        startYear: serverState.activeTerm.startYear,
        scheduledEndYear: serverState.activeTerm.scheduledEndYear,
        isSpecialTerm: serverState.activeTerm.isSpecialTerm,
        baselineCityRevenue: serverState.activeTerm.baselineCityRevenue,
      }
    : null;

  const publicDecrees = serverState.mayorDecrees
    .filter((d) => d.decree.kind !== 'embezzlement')
    .map((d) => ({ ...d, vetoVotes: { ...d.vetoVotes } }));

  const lastAnnual = serverState.lastAnnualSettlement;
  const lastAnnualSettlementPublic: PublicAnnualSettlementSummary | null = lastAnnual
    ? {
        year: lastAnnual.year,
        openingHeat: lastAnnual.openingHeat,
        closingHeat: lastAnnual.closingHeat,
        wasRecession: lastAnnual.wasRecession,
        recessionTriggered: lastAnnual.recessionTriggered,
        nextIsRecession: lastAnnual.nextIsRecession,
        nextMacroState: lastAnnual.nextMacroState,
        constructionSpendB: lastAnnual.constructionSpendB,
        netVoluntaryDebtL: lastAnnual.netVoluntaryDebtL,
        cityEconomicRevenue: lastAnnual.cityEconomicRevenue,
        cityDesignCapacity: Object.freeze({
          n: lastAnnual.cityDesignCapacity.n,
          d: lastAnnual.cityDesignCapacity.d,
        }),
        spendDebtHeatDelta: lastAnnual.spendDebtHeatDelta,
        utilizationHeatDelta: lastAnnual.utilizationHeatDelta,
        totalWealthTaxCollected: lastAnnual.totalWealthTaxCollected,
        totalInsurancePayout: lastAnnual.totalInsurancePayout,
        publicRestructurings: serverState.playerOrder
          .map((pid) => {
            const pr = getOwnValue(lastAnnual.players, pid)!;
            return {
              playerId: pid,
              liquidatedTiles: [...pr.liquidatedTiles],
              enteredChapter11: pr.enteredChapter11,
            };
          })
          .filter((r) => r.liquidatedTiles.length > 0 || r.enteredChapter11),
      }
    : null;

  const sanitizePublicDetail = (
    kind: LedgerEntry['kind'],
    detail: Readonly<Record<string, unknown>>,
  ): Readonly<Record<string, unknown>> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(detail)) {
      if (
        k === 'actualCityBudgetAfter' ||
        k === 'actualBudget' ||
        k === 'termOperatingBudgetDeltaBeforeClose'
      ) {
        continue;
      }
      if (kind === 'game_initialized' && k === 'seed') continue;
      // Strip internal covert order IDs and actor-identifying arrays from public Step 3 outcomes (W4-R6d).
      if (
        (kind === 'strike_executed' && k === 'orderIds') ||
        (kind === 'security_blocked_strike' && k === 'blockedOrderIds') ||
        ((kind === 'audit_clean' || kind === 'antitrust_forced_sale_ordered') && k === 'orderId')
      ) {
        continue;
      }
      out[k] = v;
    }
    return out;
  };

  const publicLedger: PublicLedgerEntry[] = serverState.ledger
    .filter(
      (e) =>
        !PUBLIC_LEDGER_HIDDEN_KINDS.has(e.kind) &&
        !(e.kind === 'game_initialized' && e.detail.reason === 'scenario_cash_adjustment'),
    )
    .map((e, idx) => ({
      id: idx + 1,
      year: e.year,
      phase: e.phase,
      step: e.step,
      kind: e.kind,
      // Omit antitrust filer identity on public forced-sale orders while preserving defendantId in detail.
      playerId: e.kind === 'antitrust_forced_sale_ordered' ? null : e.playerId,
      tileIndex: e.tileIndex,
      detail: sanitizePublicDetail(e.kind, e.detail),
    }));

  const threshold = getMajorityVoteThreshold(serverState.playerOrder.length);
  const hasOpenNoConfidence =
    serverState.activeTerm !== null &&
    serverState.covertOrders.some(
      (o) =>
        o.year === serverState.year &&
        o.status === 'pending' &&
        o.action.kind === 'no_confidence',
    );
  const openNoConfidenceMotion: PublicNoConfidenceMotion | null = hasOpenNoConfidence
    ? {
        year: serverState.year,
        targetMayorId: serverState.activeTerm!.mayorId,
        votes: { ...serverState.noConfidenceVotes },
        yesCount: Object.values(serverState.noConfidenceVotes).filter(Boolean).length,
        threshold,
      }
    : null;

  const openAntitrustDefendants = new Set<PlayerId>();
  for (const o of serverState.covertOrders) {
    if (
      o.year === serverState.year &&
      o.status === 'pending' &&
      o.action.kind === 'antitrust'
    ) {
      openAntitrustDefendants.add(o.action.defendantId);
    }
  }
  const openAntitrustCases: PublicAntitrustCase[] = serverState.playerOrder
    .filter((pid) => openAntitrustDefendants.has(pid))
    .map((defendantId) => {
      const votes = { ...(getOwnValue(serverState.antitrustVotes, defendantId) ?? {}) };
      return {
        year: serverState.year,
        defendantId,
        votes,
        yesCount: Object.values(votes).filter(Boolean).length,
        threshold,
      };
    });

  return deepCloneAndFreeze({
    config: validateConfig(serverState.config),
    configVersion: serverState.configVersion,
    gddVersion: serverState.gddVersion,
    year: serverState.year,
    phase: serverState.phase,
    heat: serverState.heat,
    isRecession: serverState.isRecession,
    macroState: serverState.macroState,
    publishedCityBudget: serverState.publishedCityBudget,
    publishedCityBudgetUnaudited: true as const,
    playerOrder: [...serverState.playerOrder],
    draftOrder: [...serverState.draftOrder],
    draftCursor: serverState.draftCursor,
    tieOrder: [...serverState.tieOrder],
    publicPlayers,
    tiles,
    liquidationAuctionsClosed: serverState.liquidationAuctionsClosed,
    bankLiquidationLots: getBankLiquidationLots(serverState),
    publicLiquidationBids: serverState.liquidationBids.map((b) => ({ ...b })),
    electionPending: serverState.electionPending,
    electionResolved: serverState.electionResolved,
    publicDecreeWindowClosed: serverState.publicDecreeWindowClosed,
    vetoWindowClosed: serverState.vetoWindowClosed,
    activeMayorId: serverState.activeTerm?.mayorId ?? null,
    activeTermPublic,
    lastInspectionTarget: serverState.lastInspectionTarget
      ? { ...serverState.lastInspectionTarget }
      : null,
    activePolicyEffects: {
      subsidyTarget: serverState.activePolicyEffects.subsidyTarget
        ? { ...serverState.activePolicyEffects.subsidyTarget }
        : null,
      inspectionTarget: serverState.activePolicyEffects.inspectionTarget
        ? { ...serverState.activePolicyEffects.inspectionTarget }
        : null,
      rateAdjustmentPct: serverState.activePolicyEffects.rateAdjustmentPct,
      stimulusActualPayout: serverState.activePolicyEffects.stimulusActualPayout,
      qualifyingStimulusInRecession: serverState.activePolicyEffects.qualifyingStimulusInRecession,
    },
    publicDecrees,
    openNoConfidenceMotion,
    openAntitrustCases,
    struckTilesThisYear: [...serverState.struckTilesThisYear],
    antitrustForcedLots: serverState.antitrustForcedLots.map((l) => ({ ...l })),
    lastMarketReport: serverState.lastMarketReport,
    lastYearEndAntitrust: serverState.lastYearEndAntitrust,
    lastAnnualSettlementPublic,
    finalScoring: serverState.phase === 'game_over' ? serverState.finalScoring : null,
    publicLedger,
  });
}

/**
 * Constructs a viewer-scoped PlayerPrivateState from ServerState (GDD Section 11).
 * Exposes actualCityBudget only to the sitting mayor and embezzlementLog only to the
 * sitting mayor or an authorized Media Mogul who inspected the current term.
 */
export function buildPlayerPrivateState(
  serverState: ServerState,
  viewerId: PlayerId,
): PlayerPrivateState {
  const player = getOwnValue(serverState.players, viewerId);
  if (!player) {
    throw new RangeError(`Unknown viewerId: ${viewerId}`);
  }
  const nw = computePlayerNetWorth(serverState, viewerId, serverState.config).exact;
  const isMayor = serverState.activeTerm !== null && serverState.activeTerm.mayorId === viewerId;
  const isAuthorizedMediaMogul =
    serverState.config.modules.rolesEnabled &&
    player.role === 'media_mogul' &&
    serverState.activeTerm !== null &&
    serverState.activeTerm.mediaMogulInspected;

  const lastTax =
    serverState.lastAnnualSettlement !== null
      ? (getOwnValue(serverState.lastAnnualSettlement.players, viewerId)?.wealthTaxPaid ?? null)
      : null;

  const protectedTileIndices = serverState.tiles
    .filter(
      (t) =>
        t.actingCEO === viewerId &&
        t.securityUntilYear !== null &&
        t.securityUntilYear >= serverState.year,
    )
    .map((t) => t.index);

  // Sitting mayor sees the live current-term log; Media Mogul sees ONLY the frozen point-in-time
  // snapshot captured when their one-time free inspection was used (W4-R8).
  const authorizedEmbezzlementLog =
    serverState.activeTerm === null
      ? null
      : isMayor
        ? serverState.embezzlementLog
            .filter((rec) => rec.termId === serverState.activeTerm!.termId)
            .map((rec) => ({ ...rec }))
        : isAuthorizedMediaMogul && serverState.activeTerm.mediaMogulSnapshot !== null
          ? serverState.activeTerm.mediaMogulSnapshot.map((rec) => ({ ...rec }))
          : null;

  const viewerVisibleConstructionOrders = serverState.constructionOrders.filter(
    (o) =>
      o.playerId === viewerId ||
      (o.isContractLocked && o.coInvestors.some((c) => c.playerId === viewerId)),
  );
  const ownOrderIds = new Set(viewerVisibleConstructionOrders.map((o) => o.id));

  return deepCloneAndFreeze({
    viewerId,
    year: serverState.year,
    cash: player.cash,
    lockedCash: player.lockedCash,
    freeCash: getFreeCash(player),
    bankDebt: player.bankDebt,
    autoFundLimit: player.autoFundLimit,
    apRemaining: player.apRemaining,
    netWorth: Object.freeze({ n: nw.n, d: nw.d }),
    lastWealthTaxPaid: lastTax,
    secretObjective: player.secretObjective,
    objectiveCandidates: [...player.objectiveCandidates],
    totalBankInterestPaid: player.totalBankInterestPaid,
    successfulAudits: player.successfulAudits,
    supremeLeaderQualified: player.supremeLeaderQualified,
    insurancePayoutsReceived: player.insurancePayoutsReceived,
    liquidationLotsBought: player.liquidationLotsBought,
    cumulativeHubRevenue: player.cumulativeHubRevenue,
    ownEscrowHolds: serverState.escrowHolds
      .filter((h) => h.playerId === viewerId)
      .map((h) => ({ ...h })),
    ownOrderCoInvestorHolds: serverState.escrowHolds
      .filter((h) => h.playerId !== viewerId && ownOrderIds.has(h.orderId))
      .map((h) => ({ ...h })),
    ownSealedBids: serverState.sealedBids
      .filter((b) => b.playerId === viewerId)
      .map((b) => ({ ...b })),
    ownLiquidationBids: serverState.liquidationBids
      .filter((b) => b.playerId === viewerId)
      .map((b) => ({ ...b })),
    ownConstructionOrders: serverState.constructionOrders
      .filter(
        (o) =>
          o.playerId === viewerId ||
          (o.isContractLocked && o.coInvestors.some((c) => c.playerId === viewerId)),
      )
      .map((o) => ({
        ...o,
        coInvestors: o.coInvestors.map((c) => ({ ...c })),
        demolishVotes: { ...o.demolishVotes },
      })),
    ownCovertOrders: serverState.covertOrders
      .filter((o) => o.playerId === viewerId)
      .map((o) => ({ ...o, votes: { ...o.votes } })),
    ownElectionBallots: serverState.electionBallots
      .filter((b) => b.voterId === viewerId)
      .map((b) => ({ ...b })),
    ownCoInvestorApprovals: serverState.coInvestorApprovals
      .filter((a) => a.investorId === viewerId || a.orderingPlayerId === viewerId)
      .map((a) => ({ ...a })),
    ownDirectTradeOffers: serverState.directTradeOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o })),
    ownConditionalConstructionOffers: serverState.conditionalConstructionOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o })),
    ownInsurancePolicies: serverState.insurancePolicies
      .filter((p) => p.playerId === viewerId)
      .map((p) => ({ ...p })),
    protectedTileIndices,
    actualCityBudget: isMayor ? serverState.actualCityBudget : null,
    authorizedEmbezzlementLog,
    ownPendingMayorDecrees: isMayor
      ? serverState.mayorDecrees
          .filter((d) => d.year === serverState.year && d.mayorId === viewerId)
          .map((d) => ({ ...d, vetoVotes: { ...d.vetoVotes } }))
      : [],
    mayorNegotiationStarted: isMayor ? serverState.mayorNegotiationStarted : false,
  });
}

export interface PreviewOwnershipChange {
  readonly tileIndex: number;
  readonly sharesBefore: number;
  readonly totalSharesBefore: number;
  readonly sharesAfter: number;
  readonly totalSharesAfter: number;
  readonly ownerCeoBefore: PlayerId | null;
  readonly ownerCeoAfter: PlayerId | null;
}

export type ActionPreviewResult =
  | {
      readonly ok: true;
      readonly viewerId: PlayerId;
      readonly year: number;
      readonly macroState: MacroState;
      readonly portfolioImpact: PortfolioMarketImpact;
      readonly oneTimeCost: number;
      readonly projectedCashAfterOneTimeCost: number;
      readonly projectedFreeCash: number;
      readonly projectedApRemaining: number;
      readonly projectedBankDebt: number;
      readonly projectedMaxDebt: number;
      readonly projectedEstimatedInterest: number;
      readonly projectedEstimatedWealthTax: number;
      readonly projectedOwnershipChanges: readonly PreviewOwnershipChange[];
      readonly assumptions: readonly string[];
    }
  | {
      readonly ok: false;
      readonly viewerId: PlayerId;
      readonly error: CommandError;
    };

function reconstructHypotheticalState(
  publicState: PublicState,
  privateState: PlayerPrivateState,
  config: GameConfig,
): GameState {
  const viewerId = privateState.viewerId;
  const players: Record<PlayerId, PlayerState> = {};

  // Compute minimal synthetic holds for rivals' publicly visible liquidation bids and
  // co-investment holds already committed onto the viewer's own construction orders.
  const syntheticRivalHolds: EscrowHold[] = privateState.ownOrderCoInvestorHolds.map((h) => ({ ...h }));
  const rivalHoldSums = new Map<PlayerId, number>();
  for (const h of syntheticRivalHolds) {
    rivalHoldSums.set(h.playerId, (rivalHoldSums.get(h.playerId) ?? 0) + h.amount);
  }
  for (const lb of publicState.publicLiquidationBids) {
    if (lb.playerId !== viewerId && lb.year === publicState.year && lb.status === 'pending') {
      syntheticRivalHolds.push({
        id: lb.holdId,
        playerId: lb.playerId,
        amount: lb.bidAmount,
        purpose: 'liquidation_bid',
        orderId: lb.id,
        year: lb.year,
      });
      rivalHoldSums.set(lb.playerId, (rivalHoldSums.get(lb.playerId) ?? 0) + lb.bidAmount);
    }
  }

  // Conditional partner capacity from explicit project approvals and bilateral offers visible to
  // the viewer (W4-R11 & Wave 06): never reads partner wallets; assumes only that counterparties
  // can fund up to the amounts explicitly named in open offers or approvals with the viewer.
  const conditionalPartnerCash = new Map<PlayerId, number>();
  for (const appr of privateState.ownCoInvestorApprovals) {
    if (
      appr.year === publicState.year &&
      appr.orderingPlayerId === viewerId &&
      appr.investorId !== viewerId &&
      appr.consumedByOrderId === null
    ) {
      conditionalPartnerCash.set(
        appr.investorId,
        (conditionalPartnerCash.get(appr.investorId) ?? 0) + appr.maxContribution,
      );
    }
  }
  for (const offer of privateState.ownDirectTradeOffers) {
    if (
      offer.year === publicState.year &&
      offer.status === 'open' &&
      offer.buyerId !== viewerId
    ) {
      conditionalPartnerCash.set(
        offer.buyerId,
        (conditionalPartnerCash.get(offer.buyerId) ?? 0) + offer.cashPrice,
      );
    }
  }
  for (const offer of privateState.ownConditionalConstructionOffers) {
    if (offer.year === publicState.year && offer.status === 'open') {
      if (offer.funderPlayerId !== viewerId) {
        conditionalPartnerCash.set(
          offer.funderPlayerId,
          (conditionalPartnerCash.get(offer.funderPlayerId) ?? 0) + offer.funderContribution,
        );
      }
      if (offer.builderPlayerId !== viewerId) {
        const builderPart = Math.max(0, offer.totalCost - offer.funderContribution);
        conditionalPartnerCash.set(
          offer.builderPlayerId,
          (conditionalPartnerCash.get(offer.builderPlayerId) ?? 0) + builderPart,
        );
      }
    }
  }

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
      };
    } else {
      // Rivals have zero hidden cash/debt/order assumptions in the viewer's isolated forecast;
      // only publicly visible liquidation holds, committed holds on viewer's own orders, and
      // conditional ceilings from explicit unconsumed co-investment approvals to viewer exist.
      const visibleHold = rivalHoldSums.get(pid) ?? 0;
      const approvedConditional = conditionalPartnerCash.get(pid) ?? 0;
      players[pid] = {
        id: pub.id,
        name: pub.name,
        cash: visibleHold + approvedConditional,
        lockedCash: visibleHold,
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
      };
    }
  }

  const protectedSet = new Set(privateState.protectedTileIndices);
  const viewerLockedContractTiles = new Set(
    privateState.ownConstructionOrders
      .filter(
        (o) => o.year === publicState.year && o.isContractLocked && o.status === 'pending',
      )
      .map((o) => o.tileIndex),
  );
  const tiles: TileState[] = publicState.tiles.map((t) => ({
    ...t,
    shares: { ...t.shares },
    ceoDelegation: t.ceoDelegation ? { ...t.ceoDelegation } : null,
    buildContractLockedUntilStep2:
      t.buildContractLockedUntilStep2 || viewerLockedContractTiles.has(t.index),
    building: t.building
      ? { ...t.building, profitHistory: [...t.building.profitHistory] }
      : null,
    hubProfitHistory: [...t.hubProfitHistory],
    securityUntilYear: protectedSet.has(t.index) ? publicState.year : null,
  }));

  const snapPlayers: Record<PlayerId, {
    readonly playerId: PlayerId;
    readonly netWorth: Rational;
    readonly netWorthFloor: number;
    readonly creditScore: number;
    readonly bankDebt: number;
  }> = {};
  for (const pid of publicState.playerOrder) {
    const pub = getOwnValue(publicState.publicPlayers, pid)!;
    const nw = pid === viewerId ? privateState.netWorth : rational(0n, 1n);
    snapPlayers[pid] = {
      playerId: pid,
      netWorth: Object.freeze({ n: nw.n, d: nw.d }),
      netWorthFloor: Number(nw.n / nw.d),
      creditScore: pub.creditScore,
      bankDebt: pid === viewerId ? privateState.bankDebt : 0,
    };
  }
  const syntheticSnapshot: YearStartSnapshot = {
    year: publicState.year,
    tieOrder: [...publicState.tieOrder],
    players: snapPlayers,
  };

  // Recompute nextOrderSeq safely above any existing viewer order seq.
  let maxSeq = 0;
  for (const b of privateState.ownSealedBids) maxSeq = Math.max(maxSeq, b.seq);
  for (const b of publicState.publicLiquidationBids) maxSeq = Math.max(maxSeq, b.seq);
  for (const o of privateState.ownConstructionOrders) maxSeq = Math.max(maxSeq, o.seq);
  for (const o of privateState.ownCovertOrders) maxSeq = Math.max(maxSeq, o.seq);
  for (const p of privateState.ownInsurancePolicies) maxSeq = Math.max(maxSeq, p.seq);

  const visibleBudget = privateState.actualCityBudget ?? publicState.publishedCityBudget;

  return {
    seed: 'preview-isolated',
    config,
    configVersion: publicState.configVersion,
    gddVersion: publicState.gddVersion,
    rngState: { a: 1, b: 2, c: 3, d: 4 },
    year: publicState.year,
    phase: publicState.phase,
    heat: publicState.heat,
    isRecession: publicState.isRecession,
    macroState: deriveMacroState(publicState.heat, publicState.isRecession),
    publishedCityBudget: publicState.publishedCityBudget,
    actualCityBudget: visibleBudget,
    termOperatingBudgetDelta: 0,
    playerOrder: [...publicState.playerOrder],
    draftOrder: [...publicState.draftOrder],
    draftCursor: publicState.draftCursor,
    tieOrder: [...publicState.tieOrder],
    yearStartSnapshot: publicState.year >= 1 ? syntheticSnapshot : null,
    players,
    tiles,
    escrowHolds: [
      ...privateState.ownEscrowHolds.map((h) => ({ ...h })),
      ...syntheticRivalHolds,
    ],
    coInvestorApprovals: privateState.ownCoInvestorApprovals.map((a) => ({ ...a })),
    buildContractAuthorizations: [],
    directTradeOffers: privateState.ownDirectTradeOffers.map((o) => ({ ...o })),
    conditionalConstructionOffers: privateState.ownConditionalConstructionOffers.map((o) => ({
      ...o,
    })),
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
    nextTermId: (publicState.activeTermPublic?.termId ?? 0) + 1,
    activeTerm: publicState.activeTermPublic
      ? {
          ...publicState.activeTermPublic,
          operatingBudgetDelta: 0,
          embezzlementTotal: 0,
          auditedEmbezzlementTotal: 0,
          closed: false,
          closedYear: null,
          removedMidterm: false,
          qualifiedForSupremeLeader: false,
          mediaMogulInspected: privateState.authorizedEmbezzlementLog !== null,
          mediaMogulSnapshot:
            privateState.authorizedEmbezzlementLog !== null
              ? privateState.authorizedEmbezzlementLog.map((e) => ({ ...e }))
              : null,
        }
      : null,
    completedTerms: [],
    lastInspectionTarget: publicState.lastInspectionTarget
      ? { ...publicState.lastInspectionTarget }
      : null,
    activePolicyEffects: { ...publicState.activePolicyEffects },
    electionBallots: privateState.ownElectionBallots.map((b) => ({ ...b })),
    mayorDecrees: (() => {
      const byId = new Map<string, MayorDecreeOrder>();
      for (const d of publicState.publicDecrees) {
        byId.set(d.id, { ...d, vetoVotes: { ...d.vetoVotes } });
      }
      for (const d of privateState.ownPendingMayorDecrees) {
        if (!byId.has(d.id)) {
          byId.set(d.id, { ...d, vetoVotes: { ...d.vetoVotes } });
        }
      }
      return [...byId.values()];
    })(),
    embezzlementLog: privateState.authorizedEmbezzlementLog
      ? privateState.authorizedEmbezzlementLog.map((e) => ({ ...e }))
      : [],
    // Reconstruct viewer's own covert orders plus zero-fee synthetic placeholders for publicly open
    // no-confidence / antitrust motions so non-filers can preview voting (W4-R10).
    covertOrders: (() => {
      const orders: CovertOrder[] = privateState.ownCovertOrders.map((o) => ({
        ...o,
        votes: { ...o.votes },
      }));
      if (
        publicState.openNoConfidenceMotion !== null &&
        !orders.some(
          (o) =>
            o.year === publicState.year &&
            o.status === 'pending' &&
            o.action.kind === 'no_confidence',
        )
      ) {
        const placeholderFiler =
          publicState.playerOrder.find(
            (pid) => pid !== publicState.openNoConfidenceMotion!.targetMayorId,
          ) ?? viewerId;
        orders.push({
          id: `public-motion-nc-y${publicState.year}`,
          seq: 0,
          year: publicState.year,
          playerId: placeholderFiler,
          action: { kind: 'no_confidence' },
          feePaid: 0,
          holdId: null,
          votes: { ...publicState.openNoConfidenceMotion.votes },
          status: 'pending',
        });
      }
      for (const antiCase of publicState.openAntitrustCases) {
        if (
          !orders.some(
            (o) =>
              o.year === publicState.year &&
              o.status === 'pending' &&
              o.action.kind === 'antitrust' &&
              o.action.defendantId === antiCase.defendantId,
          )
        ) {
          const placeholderFiler =
            publicState.playerOrder.find((pid) => pid !== antiCase.defendantId) ?? viewerId;
          orders.push({
            id: `public-motion-anti-y${publicState.year}-${antiCase.defendantId}`,
            seq: 0,
            year: publicState.year,
            playerId: placeholderFiler,
            action: { kind: 'antitrust', defendantId: antiCase.defendantId },
            feePaid: 0,
            holdId: null,
            votes: { ...antiCase.votes },
            status: 'pending',
          });
        }
      }
      return orders;
    })(),
    noConfidenceVotes: publicState.openNoConfidenceMotion
      ? { ...publicState.openNoConfidenceMotion.votes }
      : {},
    antitrustVotes: (() => {
      const votesMap: Record<PlayerId, Readonly<Record<PlayerId, boolean>>> = {};
      for (const antiCase of publicState.openAntitrustCases) {
        votesMap[antiCase.defendantId] = { ...antiCase.votes };
      }
      return votesMap;
    })(),
    struckTilesThisYear: [...publicState.struckTilesThisYear],
    antitrustForcedLots: publicState.antitrustForcedLots.map((l) => ({ ...l })),
    sealedBids: privateState.ownSealedBids.map((b) => ({ ...b })),
    liquidationBids: publicState.publicLiquidationBids.map((b) => ({ ...b })),
    constructionOrders: privateState.ownConstructionOrders.map((o) => ({
      ...o,
      coInvestors: o.coInvestors.map((c) => ({ ...c })),
      demolishVotes: { ...o.demolishVotes },
    })),
    lastMarketReport: publicState.lastMarketReport,
    lastYearEndAntitrust: publicState.lastYearEndAntitrust,
    lastAnnualSettlement: null,
    finalScoring: null,
    financialCycleActive: false,
    nextOrderSeq: maxSeq + 1,
    nextLedgerId: 1,
    ledger: [],
    commandLog: [],
  };
}

function advancePreviewToMarketBoard(state: GameState): GameState {
  let cur = state;
  if (cur.phase === 'phase2_negotiation') {
    const auc = resolveSealedAuction(cur);
    if (auc.ok) cur = auc.state;
  }
  if (cur.phase === 'phase3_after_auction') {
    const con = resolveConstruction(cur, cur.config);
    if (con.ok) cur = con.state;
  }
  if (cur.phase === 'phase3_after_construction') {
    const cov = resolveCovertStep3(cur, cur.config, true);
    if (cov.ok) cur = cov.state;
  }
  return cur;
}

/**
 * GDD Section 4.3 & Section 11 conditional forecast:
 * `previewActions(publicState, myPrivateState, candidateAction, config)`
 * Takes ONLY publicState + viewer's privateState (never ServerState!) and runs the exact
 * same resolveMarket / auction / construction logic as the server, guaranteeing AC16
 * information isolation by construction.
 */
export function previewActions(
  publicState: PublicState,
  myPrivateState: PlayerPrivateState,
  candidateAction: GameCommand | readonly GameCommand[],
  providedConfig?: GameConfig,
): ActionPreviewResult {
  const viewerId = myPrivateState.viewerId;
  if (!getOwnValue(publicState.publicPlayers, viewerId)) {
    return deepCloneAndFreeze({
      ok: false as const,
      viewerId,
      error: { code: 'UNKNOWN_PLAYER', message: `Viewer "${viewerId}" is not present in publicState` },
    });
  }

  const baseHypothetical = reconstructHypotheticalState(
    publicState,
    myPrivateState,
    validateConfig(publicState.config),
  );
  const bound = resolveBoundConfig(baseHypothetical, providedConfig);
  if (!bound.ok) {
    return deepCloneAndFreeze({
      ok: false as const,
      viewerId,
      error: { code: bound.code, message: bound.message },
    });
  }
  const config = bound.config;

  const actions: readonly GameCommand[] = Array.isArray(candidateAction)
    ? candidateAction
    : [candidateAction as GameCommand];

  // Baseline: viewer's currently visible board + own queued orders.
  const beforeBoard = advancePreviewToMarketBoard(baseHypothetical);
  const beforeCash = getOwnValue(beforeBoard.players, viewerId)!.cash;

  // Candidate: apply hypothetical action(s) on top of baseHypothetical.
  // For hypothetical outgoing bilateral proposals paired with acceptance in a preview sequence,
  // grant non-viewer counterparties conditional cash ONLY from the explicit amounts stated inside
  // the candidate commands (never reading ServerState or rival wallets, preserving AC16).
  let afterHypothetical = baseHypothetical;
  const candidateRivalFunding = new Map<PlayerId, number>();
  for (const act of actions) {
    if (act.type === 'propose_direct_trade' && act.buyerId !== viewerId && act.cashPrice > 0) {
      candidateRivalFunding.set(
        act.buyerId,
        (candidateRivalFunding.get(act.buyerId) ?? 0) + act.cashPrice,
      );
    } else if (act.type === 'propose_conditional_construction') {
      if (act.funderPlayerId !== viewerId && act.funderContribution > 0) {
        candidateRivalFunding.set(
          act.funderPlayerId,
          (candidateRivalFunding.get(act.funderPlayerId) ?? 0) + act.funderContribution,
        );
      }
      if (act.builderPlayerId !== viewerId) {
        const tile = baseHypothetical.tiles[act.tileIndex];
        if (tile && tile.kind === 'buildable') {
          const bType = act.action === 'build' ? act.buildingType : tile.building?.type;
          if (bType && Object.hasOwn(config.buildings, bType)) {
            const bCfg = config.buildings[bType];
            const cost =
              act.action === 'build'
                ? bCfg.listPrices[0]!
                : tile.building && tile.building.level < bCfg.maxLevel
                  ? bCfg.listPrices[tile.building.level]! - bCfg.listPrices[tile.building.level - 1]!
                  : 0;
            const builderPart = Math.max(0, cost - act.funderContribution);
            if (builderPart > 0) {
              candidateRivalFunding.set(
                act.builderPlayerId,
                (candidateRivalFunding.get(act.builderPlayerId) ?? 0) + builderPart,
              );
            }
          }
        }
      }
    }
  }
  if (candidateRivalFunding.size > 0) {
    const fundedPlayers: Record<PlayerId, PlayerState> = { ...afterHypothetical.players };
    for (const [pid, extraCash] of candidateRivalFunding.entries()) {
      const rp = getOwnValue(fundedPlayers, pid);
      if (rp) {
        fundedPlayers[pid] = { ...rp, cash: rp.cash + extraCash };
      }
    }
    afterHypothetical = { ...afterHypothetical, players: fundedPlayers };
  }

  for (const act of actions) {
    const res = applyCommand(afterHypothetical, act);
    if (!res.ok) {
      return deepCloneAndFreeze({ ok: false as const, viewerId, error: res.error });
    }
    afterHypothetical = res.state;
  }

  const afterBoard = advancePreviewToMarketBoard(afterHypothetical);
  const afterPlayer = getOwnValue(afterBoard.players, viewerId)!;
  const afterCash = afterPlayer.cash;

  // One-time cash cost excludes borrowing proceeds so borrowing shows 0 or negative cost cleanly,
  // while construction/bids/insurance show exact cash outlay.
  const debtDelta = afterPlayer.bankDebt - getOwnValue(beforeBoard.players, viewerId)!.bankDebt;
  const oneTimeCost = Math.max(0, beforeCash + debtDelta - afterCash);

  const portfolioImpact = evaluatePortfolioMarketImpact(
    beforeBoard,
    afterBoard,
    viewerId,
    oneTimeCost,
  );

  const ownershipChanges: PreviewOwnershipChange[] = [];
  for (let i = 0; i < afterBoard.tiles.length; i++) {
    const bTile = beforeBoard.tiles[i]!;
    const aTile = afterBoard.tiles[i]!;
    const bShares = getPlayerShares(bTile, viewerId);
    const aShares = getPlayerShares(aTile, viewerId);
    if (
      bShares !== aShares ||
      bTile.totalShares !== aTile.totalShares ||
      bTile.ownerCEO !== aTile.ownerCEO
    ) {
      ownershipChanges.push({
        tileIndex: i,
        sharesBefore: bShares,
        totalSharesBefore: bTile.totalShares,
        sharesAfter: aShares,
        totalSharesAfter: aTile.totalShares,
        ownerCeoBefore: bTile.ownerCEO,
        ownerCeoAfter: aTile.ownerCEO,
      });
    }
  }

  const applyBankerDiscount = config.modules.rolesEnabled && afterPlayer.role === 'banker';
  const estimatedInterest = computeBankInterestDue(
    afterPlayer.bankDebt,
    afterPlayer.creditScore,
    afterBoard.macroState,
    config,
    {
      rateAdjustmentPct: afterBoard.activePolicyEffects.rateAdjustmentPct,
      applyBankerDiscount,
    },
  );
  const estimatedTax = computePlayerWealthTax(afterBoard, viewerId, config).taxDue;
  const projectedMaxDebt = computePlayerMaxDebt(afterBoard, viewerId, config);

  return deepCloneAndFreeze({
    ok: true as const,
    viewerId,
    year: publicState.year,
    macroState: publicState.macroState,
    portfolioImpact,
    oneTimeCost,
    projectedCashAfterOneTimeCost: afterCash,
    projectedFreeCash: getFreeCash(afterPlayer),
    projectedApRemaining: afterPlayer.apRemaining,
    projectedBankDebt: afterPlayer.bankDebt,
    projectedMaxDebt,
    projectedEstimatedInterest: estimatedInterest,
    projectedEstimatedWealthTax: estimatedTax,
    projectedOwnershipChanges: ownershipChanges,
    assumptions: [
      'Conditional forecast using only public board data and viewer authorized private state',
      'Excludes unseen opponent sealed bids, construction orders, covert orders, and hidden budgets',
      'Assumes approved co-investors can fund up to their explicitly authorized unconsumed maxContribution ceilings without inspecting partner wallets',
      'Shares the exact server resolveMarket computation core',
    ],
  });
}
