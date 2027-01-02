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
import { resolveConstruction, getEffectiveConstructionCost } from './construction.ts';
import { resolveCovertStep3 } from './covert.ts';
import { getActiveEvent, getEffectiveBaseRateAdjustmentPct } from './events.ts';
import { getMajorityVoteThreshold, getUnderdogVoterSet } from './politics.ts';
import {
  type PortfolioMarketImpact,
  evaluatePortfolioMarketImpact,
} from './market.ts';
import { rational } from './math.ts';
import {
  getOwnValue,
  getPlayerActiveP2PDebt,
  getPlayerActiveP2PReceivables,
  getPlayerShares,
} from './shares.ts';
import {
  computePlayerNetWorth,
  deriveMacroState,
  getFreeCash,
  resolveBoundConfig,
} from './state.ts';
import type {
  ActivePolicyEffects,
  AnnualEventRecord,
  AntitrustAssessment,
  AntitrustForcedLot,
  CeoDelegation,
  CeoDelegationOffer,
  CoInvestorApproval,
  CommandError,
  ConditionalConstructionOffer,
  ConstructionOrder,
  CovertOrder,
  DirectTradeOffer,
  DisclosedBreachedPledge,
  ElectionBallotOrder,
  EmbezzlementRecord,
  EscrowHold,
  EventId,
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
  MunicipalTenderBid,
  MunicipalTenderPackageKey,
  MunicipalTenderProgramStatus,
  ObjectiveId,
  P2PLoan,
  P2PLoanOffer,
  PlayerConnectionStatus,
  PlayerId,
  PlayerState,
  PolicyTarget,
  PoliticalPledge,
  PoliticalPledgeOffer,
  Rational,
  RevenueSharingContract,
  RevenueSharingOffer,
  RoleId,
  SealedBidOrder,
  SupplyContract,
  SupplyContractOffer,
  TileState,
  WagerContract,
  WagerOffer,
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
  readonly connectionStatus: PlayerConnectionStatus;
  readonly consecutiveAbsentYears: number;
}

export interface PublicCeoDelegationSummary {
  readonly ownerId: PlayerId | null;
  readonly hiredCeo: PlayerId;
  readonly startYear: number | null;
  readonly expiresYear: number;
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
  readonly ceoDelegation: PublicCeoDelegationSummary | null;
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

export interface PublicMunicipalTenderPackage {
  readonly year: number;
  readonly key: MunicipalTenderPackageKey;
  readonly districts: readonly ('Q1' | 'Q2' | 'Q3' | 'Q4')[];
  readonly ceiling: number;
  readonly eligiblePlayerIds: readonly PlayerId[];
  readonly eligibleTilesByPlayer: Readonly<Record<PlayerId, readonly number[]>>;
  readonly status: 'open' | 'awarded' | 'unfilled';
  readonly winnerId: PlayerId | null;
  readonly winningQuote: number | null;
  readonly validBidCount: number;
  readonly unusedReleased: number;
}

export interface PublicMunicipalTenderState {
  readonly status: MunicipalTenderProgramStatus;
  readonly fundedYear: number | null;
  readonly reconciledBudgetBase: number | null;
  readonly packagesPerYear: 0 | 1 | 2;
  readonly ceiling: number;
  readonly initialReserve: number;
  readonly remainingReserve: number;
  readonly packages: readonly PublicMunicipalTenderPackage[];
  readonly resolvedYears: readonly number[];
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
  readonly municipalTenderReserve: number;
  readonly municipalTenders: PublicMunicipalTenderState | null;
  readonly playerOrder: readonly PlayerId[];
  readonly draftOrder: readonly PlayerId[];
  readonly draftCursor: number;
  readonly roleDraftOrder: readonly PlayerId[];
  readonly roleDraftCursor: number;
  readonly availableRoles: readonly RoleId[];
  readonly objectiveSelectedPlayers: readonly PlayerId[];
  readonly tieOrder: readonly PlayerId[];
  readonly activeEvent: EventId | null;
  readonly previousYearEvent: EventId | null;
  readonly eventHistory: readonly AnnualEventRecord[];
  readonly disclosedBreachedPledges: readonly DisclosedBreachedPledge[];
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

export interface DelegationTerminationNotification {
  readonly ledgerId: number;
  readonly year: number;
  readonly step: string;
  readonly tileIndex: number;
  readonly reason: 'owner_ceo_changed' | 'voluntary';
  readonly cause: string;
  readonly previousOwnerCEO: PlayerId | null;
  readonly nextOwnerCEO: PlayerId | null;
  readonly previousHiredCeo: PlayerId;
  readonly restoredActingCeo: PlayerId | null;
  readonly buildContractLockPreserved: boolean;
  readonly viewerRoles: readonly ('owner' | 'former_owner' | 'new_owner' | 'former_hired_ceo')[];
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
  readonly openingBankDebt: number;
  /** Viewer's own +1 underdog vote eligibility while an election ballot is open; null outside open elections to preserve AC16 privacy. */
  readonly isElectionUnderdog: boolean | null;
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
  readonly bankerP2PBonusThisYear: number;
  readonly qualifyingP2PInterestCollected: number;
  readonly qualifyingP2PBorrowers: readonly PlayerId[];
  readonly qualifyingManagementFeesEarned: number;
  readonly connectionStatus: PlayerConnectionStatus;
  readonly consecutiveAbsentYears: number;
  readonly activeP2PReceivables: number;
  readonly activeP2PDebt: number;
  readonly ownEscrowHolds: readonly EscrowHold[];
  readonly ownOrderCoInvestorHolds: readonly EscrowHold[];
  readonly ownSealedBids: readonly SealedBidOrder[];
  readonly ownLiquidationBids: readonly LiquidationBidOrder[];
  readonly ownMunicipalTenderBids: readonly MunicipalTenderBid[];
  readonly ownConstructionOrders: readonly ConstructionOrder[];
  readonly ownCovertOrders: readonly CovertOrder[];
  readonly ownElectionBallots: readonly ElectionBallotOrder[];
  readonly ownCoInvestorApprovals: readonly CoInvestorApproval[];
  readonly ownDirectTradeOffers: readonly DirectTradeOffer[];
  readonly ownConditionalConstructionOffers: readonly ConditionalConstructionOffer[];
  readonly ownP2PLoanOffers: readonly P2PLoanOffer[];
  readonly ownP2PLoans: readonly P2PLoan[];
  readonly ownCeoDelegationOffers: readonly CeoDelegationOffer[];
  readonly ownActiveCeoDelegations: readonly {
    readonly tileIndex: number;
    readonly delegation: CeoDelegation;
  }[];
  readonly ownDelegationNotifications: readonly DelegationTerminationNotification[];
  readonly ownRevenueSharingOffers: readonly RevenueSharingOffer[];
  readonly ownRevenueSharingContracts: readonly RevenueSharingContract[];
  readonly ownWagerOffers: readonly WagerOffer[];
  readonly ownWagers: readonly WagerContract[];
  readonly ownPoliticalPledgeOffers: readonly PoliticalPledgeOffer[];
  readonly ownPoliticalPledges: readonly PoliticalPledge[];
  readonly ownSupplyContractOffers: readonly SupplyContractOffer[];
  readonly ownSupplyContracts: readonly SupplyContract[];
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
  'objective_dealt',
  'objective_selected',
  'objective_timeout_selection',
  'p2p_loan_proposed',
  'p2p_loan_rejected',
  'p2p_loan_cancelled',
  'p2p_loan_disbursed',
  'p2p_loan_received',
  'p2p_loan_repaid_voluntary',
  'p2p_loan_repayment_received',
  'p2p_loan_step8_paid',
  'p2p_loan_step8_received',
  'banker_p2p_bonus_paid',
  'p2p_loan_defaulted',
  'p2p_collateral_seized',
  'ceo_delegation_proposed',
  'ceo_delegation_rejected',
  'ceo_delegation_cancelled',
  'ceo_salary_on_loss_charged',
  'revenue_sharing_proposed',
  'revenue_sharing_rejected',
  'revenue_sharing_cancelled',
  'revenue_sharing_signed',
  'revenue_sharing_paid',
  'revenue_sharing_received',
  'wager_proposed',
  'wager_rejected',
  'wager_cancelled',
  'wager_signed',
  'wager_settled_paid',
  'wager_settled_received',
  'political_pledge_proposed',
  'political_pledge_rejected',
  'political_pledge_cancelled',
  'political_pledge_signed',
  'political_pledge_fulfilled',
  'political_pledge_penalty_paid',
  'political_pledge_penalty_received',
  'supply_contract_proposed',
  'supply_contract_rejected',
  'supply_contract_cancelled',
  'supply_contract_signed',
  'supply_contract_settled',
  'municipal_tender_submitted',
  'municipal_tender_lost',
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
      connectionStatus: p.connectionStatus,
      consecutiveAbsentYears: p.consecutiveAbsentYears,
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
    // Expose only public management identity and term years on PublicState; bilateral pay,
    // bonuses, salary guarantees, and spending limits remain private to signatories (W7-R5a).
    ceoDelegation: t.ceoDelegation
      ? {
          ownerId: t.ceoDelegation.ownerId ?? t.ownerCEO,
          hiredCeo: t.ceoDelegation.hiredCeo,
          startYear: t.ceoDelegation.startYear ?? null,
          expiresYear: t.ceoDelegation.expiresYear,
        }
      : null,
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
      // Strip private bilateral CEO compensation and spend limits from public ledger (W7-R5a / Wave 08 Option A).
      if (
        (kind === 'ceo_delegation_signed' || kind === 'ceo_delegation_terminated') &&
        (k === 'offerId' ||
          k === 'fixedSalary' ||
          k === 'profitSharePct' ||
          k === 'bonusThresholdP' ||
          k === 'bonusAmount' ||
          k === 'spendLimit' ||
          k === 'salaryPaidOnLoss')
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
        !(e.kind === 'game_initialized' && e.detail.reason === 'scenario_cash_adjustment') &&
        !(e.kind === 'ceo_fee_paid' && e.detail.salaryPaidOnLoss === true),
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

  const publicLastMarketReport: MarketSettlementReport | null =
    serverState.lastMarketReport === null
      ? null
      : (() => {
          const src = serverState.lastMarketReport;
          const sanitizedTiles: Record<number, MarketSettlementReport['tiles'][number]> = {};
          const sanitizedPlayerCashDeltas: Record<PlayerId, number> = { ...src.playerCashDeltas };
          for (const [key, tileRep] of Object.entries(src.tiles)) {
            const tileIdx = Number(key);
            const salAmt = tileRep.ceoSalaryOnLossAmount ?? 0;
            if (salAmt > 0) {
              if (tileRep.ceoSalaryOnLossPayer) {
                sanitizedPlayerCashDeltas[tileRep.ceoSalaryOnLossPayer] =
                  (getOwnValue(sanitizedPlayerCashDeltas, tileRep.ceoSalaryOnLossPayer) ?? 0) +
                  salAmt;
              }
              if (tileRep.ceoFeeRecipient) {
                sanitizedPlayerCashDeltas[tileRep.ceoFeeRecipient] =
                  (getOwnValue(sanitizedPlayerCashDeltas, tileRep.ceoFeeRecipient) ?? 0) -
                  salAmt;
              }
            }
            const {
              ceoSalaryOnLossPayer: _omitPayer,
              ceoSalaryOnLossAmount: _omitAmt,
              ...publicTileRep
            } = tileRep;
            sanitizedTiles[tileIdx] = publicTileRep;
          }
          return {
            ...src,
            tiles: sanitizedTiles,
            playerCashDeltas: sanitizedPlayerCashDeltas,
          };
        })();

  const publicMunicipalTenders: PublicMunicipalTenderState | null =
    serverState.municipalTenders
      ? {
          status: serverState.municipalTenders.status,
          fundedYear: serverState.municipalTenders.fundedYear,
          reconciledBudgetBase: serverState.municipalTenders.reconciledBudgetBase,
          packagesPerYear: serverState.municipalTenders.packagesPerYear,
          ceiling: serverState.municipalTenders.ceiling,
          initialReserve: serverState.municipalTenders.initialReserve,
          remainingReserve: serverState.municipalTenders.remainingReserve,
          packages: serverState.municipalTenders.packages.map((pkg) => ({
            year: pkg.year,
            key: pkg.key,
            districts: [...pkg.districts],
            ceiling: pkg.ceiling,
            eligiblePlayerIds: [...pkg.eligiblePlayerIds],
            eligibleTilesByPlayer: Object.fromEntries(
              Object.entries(pkg.eligibleTilesByPlayer).map(([pid, tiles]) => [pid, [...tiles]]),
            ),
            status: pkg.status,
            // Strictly withhold adjudication fields while open (AC16 privacy).
            winnerId: pkg.status === 'open' ? null : pkg.winnerId,
            winningQuote: pkg.status === 'open' ? null : pkg.winningQuote,
            validBidCount: pkg.status === 'open' ? 0 : pkg.validBidCount,
            unusedReleased: pkg.status === 'open' ? 0 : pkg.unusedReleased,
          })),
          resolvedYears: [...serverState.municipalTenders.resolvedYears],
        }
      : null;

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
    municipalTenderReserve: serverState.municipalTenders?.remainingReserve ?? 0,
    municipalTenders: publicMunicipalTenders,
    playerOrder: [...serverState.playerOrder],
    draftOrder: [...serverState.draftOrder],
    draftCursor: serverState.draftCursor,
    roleDraftOrder: [...serverState.roleDraftOrder],
    roleDraftCursor: serverState.roleDraftCursor,
    availableRoles: [...serverState.availableRoles],
    objectiveSelectedPlayers:
      serverState.phase === 'year0_objective_draft'
        ? serverState.playerOrder.filter(
            (pid) => getOwnValue(serverState.players, pid)?.secretObjective !== null,
          )
        : [],
    tieOrder: [...serverState.tieOrder],
    activeEvent: getActiveEvent(serverState),
    previousYearEvent: serverState.config.modules.eventsEnabled
      ? serverState.previousYearEvent
      : null,
    eventHistory: serverState.config.modules.eventsEnabled
      ? serverState.eventHistory.map((e) => ({ ...e }))
      : [],
    disclosedBreachedPledges: serverState.disclosedBreachedPledges.map((d) => ({ ...d })),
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
    lastMarketReport: publicLastMarketReport,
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

  const ownDelegationNotifications: DelegationTerminationNotification[] = [];
  for (const entry of serverState.ledger) {
    if (entry.kind !== 'ceo_delegation_terminated' || entry.tileIndex === null) continue;
    const isOwnerChanged = entry.detail.reason === 'owner_ceo_changed';
    const prevOwner =
      typeof entry.detail.previousOwnerCEO === 'string'
        ? entry.detail.previousOwnerCEO
        : typeof entry.detail.restoredOwnerCeo === 'string'
          ? entry.detail.restoredOwnerCeo
          : null;
    const nextOwner =
      typeof entry.detail.nextOwnerCEO === 'string'
        ? entry.detail.nextOwnerCEO
        : typeof entry.detail.restoredOwnerCeo === 'string'
          ? entry.detail.restoredOwnerCeo
          : null;
    const prevHired =
      typeof entry.detail.previousHiredCeo === 'string' ? entry.detail.previousHiredCeo : '';
    const restoredActing =
      typeof entry.detail.restoredActingCeo === 'string'
        ? entry.detail.restoredActingCeo
        : nextOwner;
    const lockPreserved = entry.detail.buildContractLockPreserved === true;
    const cause =
      typeof entry.detail.cause === 'string'
        ? entry.detail.cause
        : isOwnerChanged
          ? 'owner_ceo_changed'
          : 'voluntary';

    const viewerRoles: Array<'owner' | 'former_owner' | 'new_owner' | 'former_hired_ceo'> = [];
    if (isOwnerChanged) {
      if (prevOwner === viewerId) viewerRoles.push('former_owner');
      if (nextOwner === viewerId) viewerRoles.push('new_owner');
      if (prevHired === viewerId) viewerRoles.push('former_hired_ceo');
    } else {
      if (nextOwner === viewerId) viewerRoles.push('owner');
      if (prevHired === viewerId) viewerRoles.push('former_hired_ceo');
    }

    if (viewerRoles.length > 0) {
      ownDelegationNotifications.push({
        ledgerId: entry.id,
        year: entry.year,
        step: entry.step,
        tileIndex: entry.tileIndex,
        reason: isOwnerChanged ? 'owner_ceo_changed' : 'voluntary',
        cause,
        previousOwnerCEO: prevOwner,
        nextOwnerCEO: nextOwner,
        previousHiredCeo: prevHired,
        restoredActingCeo: restoredActing,
        buildContractLockPreserved: lockPreserved,
        viewerRoles,
      });
    }
  }

  const openingSnap = serverState.yearStartSnapshot
    ? getOwnValue(serverState.yearStartSnapshot.players, viewerId)
    : undefined;
  const openingBankDebt = openingSnap ? openingSnap.bankDebt : 0;
  const isElectionUnderdog =
    serverState.electionPending && !serverState.electionResolved
      ? getUnderdogVoterSet(serverState).has(viewerId)
      : null;

  return deepCloneAndFreeze({
    viewerId,
    year: serverState.year,
    cash: player.cash,
    lockedCash: player.lockedCash,
    freeCash: getFreeCash(player),
    bankDebt: player.bankDebt,
    openingBankDebt,
    isElectionUnderdog,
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
    bankerP2PBonusThisYear: player.bankerP2PBonusThisYear,
    qualifyingP2PInterestCollected: player.qualifyingP2PInterestCollected,
    qualifyingP2PBorrowers: [...player.qualifyingP2PBorrowers],
    qualifyingManagementFeesEarned: player.qualifyingManagementFeesEarned,
    connectionStatus: player.connectionStatus,
    consecutiveAbsentYears: player.consecutiveAbsentYears,
    activeP2PReceivables: getPlayerActiveP2PReceivables(serverState, viewerId),
    activeP2PDebt: getPlayerActiveP2PDebt(serverState, viewerId),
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
    ownMunicipalTenderBids: (serverState.municipalTenders?.bids ?? [])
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
    ownP2PLoanOffers: serverState.p2pLoanOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o, pledgedCollateral: o.pledgedCollateral.map((c) => ({ ...c })) })),
    ownP2PLoans: serverState.p2pLoans
      .filter((l) => l.lenderId === viewerId || l.borrowerId === viewerId)
      .map((l) => ({ ...l, pledgedCollateral: l.pledgedCollateral.map((c) => ({ ...c })) })),
    ownCeoDelegationOffers: serverState.ceoDelegationOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o })),
    ownActiveCeoDelegations: serverState.tiles
      .filter(
        (t) =>
          t.ceoDelegation !== null &&
          (t.ceoDelegation.ownerId === viewerId ||
            t.ownerCEO === viewerId ||
            t.ceoDelegation.hiredCeo === viewerId),
      )
      .map((t) => ({
        tileIndex: t.index,
        delegation: { ...t.ceoDelegation! },
      })),
    ownDelegationNotifications,
    ownRevenueSharingOffers: serverState.revenueSharingOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o })),
    ownRevenueSharingContracts: serverState.revenueSharingContracts
      .filter((c) => c.payerId === viewerId || c.recipientId === viewerId)
      .map((c) => ({ ...c })),
    ownWagerOffers: serverState.wagerOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o, condition: { ...o.condition } })),
    ownWagers: serverState.wagers
      .filter((w) => w.proposerId === viewerId || w.counterpartyId === viewerId)
      .map((w) => ({ ...w, condition: { ...w.condition } })),
    ownPoliticalPledgeOffers: serverState.politicalPledgeOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o, commitment: { ...o.commitment } })),
    ownPoliticalPledges: serverState.politicalPledges
      .filter((p) => p.promisorId === viewerId || p.beneficiaryId === viewerId)
      .map((p) => ({ ...p, commitment: { ...p.commitment } })),
    ownSupplyContractOffers: serverState.supplyContractOffers
      .filter((o) => o.proposerId === viewerId || o.counterpartyId === viewerId)
      .map((o) => ({ ...o })),
    ownSupplyContracts: serverState.supplyContracts
      .filter((c) => c.supplierPartyId === viewerId || c.recipientPartyId === viewerId)
      .map((c) => ({ ...c })),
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

export function reconstructHypotheticalState(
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
  // Extend conditional partner funding to open Wave 07 bilateral offers visible to the viewer
  // without reading rival balances (W7-R6 / AC16).
  for (const offer of privateState.ownP2PLoanOffers) {
    if (
      offer.year === publicState.year &&
      offer.status === 'open' &&
      offer.lenderId !== viewerId &&
      offer.principal > 0
    ) {
      conditionalPartnerCash.set(
        offer.lenderId,
        (conditionalPartnerCash.get(offer.lenderId) ?? 0) + offer.principal,
      );
    }
  }
  for (const offer of privateState.ownWagerOffers) {
    if (offer.year === publicState.year && offer.status === 'open' && offer.stake > 0) {
      const nonViewer =
        offer.proposerId !== viewerId ? offer.proposerId : offer.counterpartyId;
      if (nonViewer !== viewerId) {
        conditionalPartnerCash.set(
          nonViewer,
          (conditionalPartnerCash.get(nonViewer) ?? 0) + offer.stake,
        );
      }
    }
  }
  for (const offer of privateState.ownRevenueSharingOffers) {
    if (
      offer.year === publicState.year &&
      offer.status === 'open' &&
      offer.recipientId !== viewerId &&
      offer.upfrontPayment > 0
    ) {
      conditionalPartnerCash.set(
        offer.recipientId,
        (conditionalPartnerCash.get(offer.recipientId) ?? 0) + offer.upfrontPayment,
      );
    }
  }
  for (const offer of privateState.ownPoliticalPledgeOffers) {
    if (
      offer.year === publicState.year &&
      offer.status === 'open' &&
      offer.beneficiaryId !== viewerId &&
      offer.consideration > 0
    ) {
      conditionalPartnerCash.set(
        offer.beneficiaryId,
        (conditionalPartnerCash.get(offer.beneficiaryId) ?? 0) + offer.consideration,
      );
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
        bankerP2PBonusThisYear: privateState.bankerP2PBonusThisYear,
        qualifyingP2PInterestCollected: privateState.qualifyingP2PInterestCollected,
        qualifyingP2PBorrowers: [...privateState.qualifyingP2PBorrowers],
        qualifyingManagementFeesEarned: privateState.qualifyingManagementFeesEarned,
        connectionStatus: privateState.connectionStatus,
        consecutiveAbsentYears: privateState.consecutiveAbsentYears,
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
        bankerP2PBonusThisYear: 0,
        qualifyingP2PInterestCollected: 0,
        qualifyingP2PBorrowers: [],
        qualifyingManagementFeesEarned: 0,
        connectionStatus: pub.connectionStatus,
        consecutiveAbsentYears: pub.consecutiveAbsentYears,
      };
    }
  }

  const protectedSet = new Set(privateState.protectedTileIndices);
  const ownActiveDelegationByTile = new Map<number, CeoDelegation>(
    (privateState.ownActiveCeoDelegations ?? []).map((entry) => [
      entry.tileIndex,
      entry.delegation,
    ]),
  );
  const viewerLockedContractTiles = new Set(
    privateState.ownConstructionOrders
      .filter(
        (o) => o.year === publicState.year && o.isContractLocked && o.status === 'pending',
      )
      .map((o) => o.tileIndex),
  );
  const tiles: TileState[] = publicState.tiles.map((t) => {
    const ownDel = ownActiveDelegationByTile.get(t.index);
    const reconstructedDelegation: CeoDelegation | null = ownDel
      ? { ...ownDel }
      : t.ceoDelegation
        ? {
            // Third parties observe public management identity only; use neutral zero-pay terms
            // so unseen bilateral salaries/bonuses never perturb outsider forecasts (W7-R5a / AC16).
            ...(t.ceoDelegation.ownerId !== null ? { ownerId: t.ceoDelegation.ownerId } : {}),
            hiredCeo: t.ceoDelegation.hiredCeo,
            spendLimit: null,
            ...(t.ceoDelegation.startYear !== null ? { startYear: t.ceoDelegation.startYear } : {}),
            expiresYear: t.ceoDelegation.expiresYear,
            fixedSalary: 0,
            profitShareNumerator: 0,
            profitShareDenominator: 100,
            bonusThresholdP: null,
            bonusAmount: 0,
            salaryPaidOnLoss: false,
          }
        : null;
    return {
      ...t,
      shares: { ...t.shares },
      ceoDelegation: reconstructedDelegation,
      buildContractLockedUntilStep2:
        t.buildContractLockedUntilStep2 || viewerLockedContractTiles.has(t.index),
      building: t.building
        ? { ...t.building, profitHistory: [...t.building.profitHistory] }
        : null,
      hubProfitHistory: [...t.hubProfitHistory],
      securityUntilYear: protectedSet.has(t.index) ? publicState.year : null,
    };
  });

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
    roleDraftOrder: [...publicState.roleDraftOrder],
    roleDraftCursor: publicState.roleDraftCursor,
    availableRoles: [...publicState.availableRoles],
    tieOrder: [...publicState.tieOrder],
    activeEvent: publicState.activeEvent,
    previousYearEvent: publicState.previousYearEvent,
    eventHistory: publicState.eventHistory.map((e) => ({ ...e })),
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
    p2pLoanOffers: privateState.ownP2PLoanOffers.map((o) => ({
      ...o,
      pledgedCollateral: o.pledgedCollateral.map((c) => ({ ...c })),
    })),
    p2pLoans: privateState.ownP2PLoans.map((l) => ({
      ...l,
      pledgedCollateral: l.pledgedCollateral.map((c) => ({ ...c })),
    })),
    ceoDelegationOffers: privateState.ownCeoDelegationOffers.map((o) => ({ ...o })),
    revenueSharingOffers: privateState.ownRevenueSharingOffers.map((o) => ({ ...o })),
    revenueSharingContracts: privateState.ownRevenueSharingContracts.map((c) => ({ ...c })),
    wagerOffers: privateState.ownWagerOffers.map((o) => ({ ...o, condition: { ...o.condition } })),
    wagers: privateState.ownWagers.map((w) => ({ ...w, condition: { ...w.condition } })),
    politicalPledgeOffers: privateState.ownPoliticalPledgeOffers.map((o) => ({
      ...o,
      commitment: { ...o.commitment },
    })),
    politicalPledges: privateState.ownPoliticalPledges.map((p) => ({
      ...p,
      commitment: { ...p.commitment },
    })),
    disclosedBreachedPledges: publicState.disclosedBreachedPledges.map((d) => ({ ...d })),
    supplyContractOffers: privateState.ownSupplyContractOffers.map((o) => ({ ...o })),
    supplyContracts: privateState.ownSupplyContracts.map((c) => ({ ...c })),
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
          targetPlayerId: publicState.openNoConfidenceMotion.targetMayorId,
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
            targetPlayerId: antiCase.defendantId,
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
    ...(publicState.municipalTenders !== null
      ? {
          municipalTenders: {
            status: publicState.municipalTenders.status,
            fundedYear: publicState.municipalTenders.fundedYear,
            reconciledBudgetBase: publicState.municipalTenders.reconciledBudgetBase,
            packagesPerYear: publicState.municipalTenders.packagesPerYear,
            ceiling: publicState.municipalTenders.ceiling,
            initialReserve: publicState.municipalTenders.initialReserve,
            remainingReserve: publicState.municipalTenders.remainingReserve,
            packages: publicState.municipalTenders.packages.map((p) => ({
              ...p,
              districts: [...p.districts],
              eligiblePlayerIds: [...p.eligiblePlayerIds],
              eligibleTilesByPlayer: Object.fromEntries(
                Object.entries(p.eligibleTilesByPlayer).map(([pid, tiles]) => [pid, [...tiles]]),
              ),
            })),
            // Viewer's own bids only — rivals' sealed tender quotes never enter preview (AC16).
            bids: (privateState.ownMunicipalTenderBids ?? []).map((b) => ({ ...b })),
            resolvedYears: [...publicState.municipalTenders.resolvedYears],
          },
        }
      : {}),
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
    // Never settle sealed municipal tenders as uncontested wins during preview (Wave 10 10.3 / AC16).
    const auc = resolveSealedAuction(cur, undefined, { skipMunicipalTenders: true });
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
 * Reconstructs strictly authorized baseline and candidate hypothetical states at both
 * the end of Phase 2 (immediately before the Phase 2 lock checkpoint) and the post-Step-3
 * market board, sharing the exact AC16 isolation and conditional counterparty funding rules
 * used by previewActions (W10-R2a, W10-R2c).
 */
export function prepareHypotheticalCandidateStates(
  publicState: PublicState,
  myPrivateState: PlayerPrivateState,
  candidateAction: GameCommand | readonly GameCommand[],
  providedConfig?: GameConfig,
):
  | {
      readonly ok: true;
      readonly config: GameConfig;
      readonly baseHypothetical: GameState;
      readonly afterPhase2Hypothetical: GameState;
      readonly beforeBoard: GameState;
      readonly afterBoard: GameState;
    }
  | {
      readonly ok: false;
      readonly error: CommandError;
    } {
  const viewerId = myPrivateState.viewerId;
  if (!getOwnValue(publicState.publicPlayers, viewerId)) {
    return {
      ok: false,
      error: { code: 'UNKNOWN_PLAYER', message: `Viewer "${viewerId}" is not present in publicState` },
    };
  }

  const baseHypothetical = reconstructHypotheticalState(
    publicState,
    myPrivateState,
    validateConfig(publicState.config),
  );
  const bound = resolveBoundConfig(baseHypothetical, providedConfig);
  if (!bound.ok) {
    return {
      ok: false,
      error: { code: bound.code, message: bound.message },
    };
  }
  const config = bound.config;

  const actions: readonly GameCommand[] = Array.isArray(candidateAction)
    ? candidateAction
    : [candidateAction as GameCommand];

  const beforeBoard = advancePreviewToMarketBoard(baseHypothetical);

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
          const eff = getEffectiveConstructionCost(
            baseHypothetical,
            tile,
            act.action,
            act.buildingType,
            act.builderPlayerId,
            config,
          );
          if (eff.ok) {
            const builderPart = Math.max(0, eff.cost - act.funderContribution);
            if (builderPart > 0) {
              candidateRivalFunding.set(
                act.builderPlayerId,
                (candidateRivalFunding.get(act.builderPlayerId) ?? 0) + builderPart,
              );
            }
          }
        }
      }
    } else if (act.type === 'propose_p2p_loan' && act.lenderId !== viewerId && act.principal > 0) {
      candidateRivalFunding.set(
        act.lenderId,
        (candidateRivalFunding.get(act.lenderId) ?? 0) + act.principal,
      );
    } else if (act.type === 'propose_revenue_sharing' && act.recipientId !== viewerId && (act.upfrontPayment ?? 0) > 0) {
      candidateRivalFunding.set(
        act.recipientId,
        (candidateRivalFunding.get(act.recipientId) ?? 0) + (act.upfrontPayment ?? 0),
      );
    } else if (act.type === 'propose_wager' && act.stake > 0) {
      const nonViewer =
        act.proposerId !== viewerId ? act.proposerId : act.counterpartyId;
      if (nonViewer !== viewerId) {
        candidateRivalFunding.set(
          nonViewer,
          (candidateRivalFunding.get(nonViewer) ?? 0) + act.stake,
        );
      }
    } else if (act.type === 'propose_political_pledge' && act.beneficiaryId !== viewerId && (act.consideration ?? 0) > 0) {
      candidateRivalFunding.set(
        act.beneficiaryId,
        (candidateRivalFunding.get(act.beneficiaryId) ?? 0) + (act.consideration ?? 0),
      );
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
      return { ok: false, error: res.error };
    }
    afterHypothetical = res.state;
  }

  const afterBoard = advancePreviewToMarketBoard(afterHypothetical);
  return {
    ok: true,
    config,
    baseHypothetical,
    afterPhase2Hypothetical: afterHypothetical,
    beforeBoard,
    afterBoard,
  };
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
  const actions: readonly GameCommand[] = Array.isArray(candidateAction)
    ? candidateAction
    : [candidateAction as GameCommand];

  const prepared = prepareHypotheticalCandidateStates(
    publicState,
    myPrivateState,
    actions,
    providedConfig,
  );
  if (!prepared.ok) {
    return deepCloneAndFreeze({
      ok: false as const,
      viewerId,
      error: prepared.error,
    });
  }

  const { config, beforeBoard, afterBoard } = prepared;
  const beforeCash = getOwnValue(beforeBoard.players, viewerId)!.cash;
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
  const effectiveRateAdj = getEffectiveBaseRateAdjustmentPct(afterBoard, config);
  const estimatedInterest = computeBankInterestDue(
    afterPlayer.bankDebt,
    afterPlayer.creditScore,
    afterBoard.macroState,
    config,
    {
      ...(effectiveRateAdj !== 0 ? { rateAdjustmentPct: effectiveRateAdj } : {}),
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
      'Excludes unseen opponent sealed bids, municipal tender quotes, construction orders, covert orders, private CEO pay terms, and hidden budgets',
      ...(actions.some((a) => a.type === 'submit_municipal_tender')
        ? [
            'Municipal service tender awards are sealed and contested at Phase 2 lock; this preview locks the $100 deposit and 1 AP without assuming a confirmed win',
          ]
        : []),
      'Assumes counterparties in open bilateral offers and unconsumed co-investment approvals visible to the viewer can fund the explicitly named amounts without inspecting rival wallets; actual acceptance rechecks solvency on the server',
      'Shares the exact server resolveMarket computation core',
    ],
  });
}
