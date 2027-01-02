export type PlayerId = string;
export type DistrictId = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type CornerId = 'central_bank' | 'city_hall' | 'exchange' | 'courthouse';
export type TileKind = 'corner' | 'hub' | 'buildable';
export type BuildingType = 'R' | 'I' | 'C' | 'P';
export type MacroState = 'recovery' | 'boom' | 'overheat' | 'recession';
export type CreditCheckMode = 'both_ends' | 'start_only';
export type AntitrustRevenueBasis = 'post_fee' | 'pre_fee';
export type CeoDelegationSuccessionMode = 'auto_terminate' | 'preserve';
export type OwnerCeoChangeCause =
  | 'direct_trade'
  | 'construction_dilution'
  | 'bank_liquidation_auction'
  | 'antitrust_forced_sale'
  | 'p2p_foreclosure'
  | 'step10b_liquidation';

export type RoleId =
  | 'banker'
  | 'politician'
  | 'builder'
  | 'shark'
  | 'media_mogul'
  | 'infrastructure_king';

export type ObjectiveId =
  | 'industrial_king'
  | 'green_architect'
  | 'wall_street_phantom'
  | 'supreme_leader'
  | 'cash_fortress'
  | 'supply_chain_network'
  | 'transit_tycoon'
  | 'city_creditor'
  | 'district_overlord'
  | 'recession_hunter'
  | 'guardian_of_justice'
  | 'professional_manager';

export type EventId =
  | 'tourism_festival'
  | 'supply_chain_crisis'
  | 'immigration_wave'
  | 'tropical_storm'
  | 'climate_summit'
  | 'materials_price_spike'
  | 'green_construction_subsidy'
  | 'bank_inspection';

export type PlayerConnectionStatus = 'connected' | 'disconnected' | 'adaptive_takeover';

export type GamePhase =
  | 'year0_land_draft'
  | 'year0_role_draft'
  | 'year0_objective_draft'
  | 'phase2_negotiation'
  | 'phase3_after_auction'
  | 'phase3_after_construction'
  | 'phase3_after_covert'
  | 'phase3_after_market'
  | 'phase3_year_complete'
  | 'game_over';

export interface Rational {
  readonly n: bigint;
  readonly d: bigint;
}

export interface CornerConfig {
  readonly index: number;
  readonly id: CornerId;
  readonly name: string;
}

export interface DistrictConfig {
  readonly id: DistrictId;
  readonly name: string;
  readonly buildableTiles: readonly number[];
  readonly hubTile: number;
  readonly landBasePrice: number;
  readonly kNumerator: number;
  readonly kDenominator: number;
  readonly npcDemand: number;
  readonly npcLabor: number;
  readonly npcGoodsSupply: number;
  readonly npcGoodsDemand: number;
  readonly year0Draftable: boolean;
}

export interface BuildingConfig {
  readonly type: BuildingType;
  readonly name: string;
  readonly maxLevel: number;
  readonly listPrices: readonly number[];
  readonly maintenance: readonly number[];
  readonly baseCap: readonly number[];
  readonly laborSupply: readonly number[];
  readonly laborNeed: readonly number[];
  readonly goodsOutput: readonly number[];
  readonly goodsNeed: readonly number[];
  readonly demandBonus: readonly number[];
  readonly votes: readonly number[];
  readonly prestigePerYear: readonly number[];
  readonly adjacencyEffect: readonly number[];
  readonly adjacencyTargetOnly: BuildingType | null;
}

export interface MacroMultipliersConfig {
  readonly rNumerator: number;
  readonly cNumerator: number;
  readonly iNumerator: number;
  readonly demandNumerator: number;
  readonly maintenanceNumerator: number;
  readonly denominator: number;
  readonly baseRatePct: number;
}

export interface MarketConfig {
  readonly hubSurplusShareNumerator: number;
  readonly hubSurplusShareDenominator: number;
  readonly spotFeeNumerator: number;
  readonly spotFeeDenominator: number;
  readonly importTransportFeeNumerator: number;
  readonly importTransportFeeDenominator: number;
  readonly receivingHubTransportShareNumerator: number;
  readonly receivingHubTransportShareDenominator: number;
  readonly hubBaseFeeNumerator: number;
  readonly hubBaseFeeDenominator: number;
  readonly infrastructureKingHubBaseFeeNumerator: number;
  readonly industrialBaseFloorNumerator: number;
  readonly industrialBaseSellNumerator: number;
  readonly industrialBaseDenominator: number;
  readonly pollutionPenaltyPerILevelNumerator: number;
  readonly pollutionPenaltyClimateSummitNumerator: number;
  readonly pollutionPenaltyFloorNumerator: number;
  readonly pollutionPenaltyDenominator: number;
  readonly commercialAttractionStepNumerator: number;
  readonly commercialCapFloorNumerator: number;
  readonly commercialWeightFloorNumerator: number;
  readonly commercialDenominator: number;
  readonly residentialAttractionStepNumerator: number;
  readonly residentialFloorNumerator: number;
  readonly residentialDenominator: number;
  readonly adminFreeTilesDefault: number;
  readonly adminFreeTilesInfrastructureKing: number;
  readonly adminFeeStepNumerator: number;
  readonly adminFeeCapNumerator: number;
  readonly adminFeeDenominator: number;
  readonly ceoSelfManagedFeeNumerator: number;
  readonly ceoSelfManagedFeeDenominator: number;
  readonly antitrustRevenueThresholdNumerator: number;
  readonly antitrustRevenueThresholdDenominator: number;
  readonly antitrustDistrictControlPlots: number;
}

export interface GameConfig {
  readonly schemaVersion: string;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly rules: {
    readonly creditCheckMode: CreditCheckMode;
    readonly antitrustRevenueBasis: AntitrustRevenueBasis;
    readonly antitrustIncludeHubs: boolean;
    readonly ceoDelegationOnOwnerChange?: CeoDelegationSuccessionMode;
  };
  readonly modules: {
    readonly rolesEnabled: boolean;
    readonly objectivesEnabled: boolean;
    readonly politicsEnabled: boolean;
    readonly insuranceEnabled: boolean;
    readonly eventsEnabled: boolean;
    readonly municipalTendersEnabled?: boolean;
  };
  readonly players: {
    readonly minPlayers: number;
    readonly maxPlayers: number;
    readonly initialCash: number;
    readonly initialCreditScore: number;
    readonly minCreditScore: number;
    readonly maxCreditScore: number;
    readonly apPerYear: number;
    readonly defaultAutoFundLimit: number;
  };
  readonly years: {
    readonly totalYears: number;
    readonly initialHeat: number;
    readonly initialSharesPerTile: number;
  };
  readonly auction: {
    readonly minBidNumerator: number;
    readonly minBidDenominator: number;
    readonly allowDuplicatePrimaryPerPlayer: boolean;
    readonly allowDuplicateBackupPerPlayer: boolean;
  };
  readonly construction: {
    readonly bookLandAttractionStepNumerator: number;
    readonly bookLandAttractionStepDenominator: number;
    readonly bookBuildWeightNumerator: number;
    readonly bookBuildWeightDenominator: number;
    readonly shareIssuanceBookFloor: number;
    readonly maxActionsPerTilePerYear: number;
    readonly demolishApprovalThresholdNumerator: number;
    readonly demolishApprovalThresholdDenominator: number;
  };
  readonly map: {
    readonly tileCount: number;
    readonly attractionMin: number;
    readonly attractionMax: number;
    readonly ownedHubAttractionBonus: number;
    readonly hubBasePrice: number;
    readonly corners: readonly CornerConfig[];
    readonly districts: readonly DistrictConfig[];
  };
  readonly buildings: Readonly<Record<BuildingType, BuildingConfig>>;
  readonly macro: Readonly<Record<MacroState, MacroMultipliersConfig>>;
  readonly market: MarketConfig;
}

export interface PlayerInput {
  readonly id: PlayerId;
  readonly name: string;
}

export interface PlayerState {
  readonly id: PlayerId;
  readonly name: string;
  readonly cash: number;
  readonly lockedCash: number;
  readonly creditScore: number;
  readonly bankDebt: number;
  readonly prestige: number;
  readonly extraVotes: number;
  readonly bankruptcyCount: number;
  readonly loanBanYears: number;
  readonly publicServiceYearsRemaining: number;
  readonly chapter11EnteredYear: number | null;
  readonly totalBankInterestPaid: number;
  readonly successfulAudits: number;
  readonly supremeLeaderQualified: boolean;
  readonly consecutiveMayorTerms: number;
  readonly antitrustMonitored: boolean;
  readonly insurancePayoutsReceived: number;
  readonly liquidationLotsBought: number;
  readonly cumulativeHubRevenue: number;
  readonly apRemaining: number;
  readonly autoFundLimit: number;
  readonly role: RoleId | null;
  readonly secretObjective: ObjectiveId | null;
  readonly objectiveCandidates: readonly ObjectiveId[];
  readonly bankerP2PBonusThisYear: number;
  readonly qualifyingP2PInterestCollected: number;
  readonly qualifyingP2PBorrowers: readonly PlayerId[];
  readonly qualifyingManagementFeesEarned: number;
  readonly connectionStatus: PlayerConnectionStatus;
  readonly consecutiveAbsentYears: number;
}

export interface BuildingState {
  readonly type: BuildingType;
  readonly level: number;
  readonly cumulativeListCost: number;
  readonly profitHistory: readonly number[];
}

export interface CeoDelegation {
  readonly contractId?: string;
  readonly ownerId?: PlayerId;
  readonly hiredCeo: PlayerId;
  readonly spendLimit: number | null;
  readonly startYear?: number;
  readonly expiresYear: number;
  readonly fixedSalary?: number;
  readonly profitShareNumerator?: number;
  readonly profitShareDenominator?: number;
  readonly bonusThresholdP?: number | null;
  readonly bonusAmount?: number;
  readonly salaryPaidOnLoss?: boolean;
}

export interface TileState {
  readonly index: number;
  readonly kind: TileKind;
  readonly district: DistrictId | null;
  readonly cornerId: CornerId | null;
  readonly name: string;
  readonly basePrice: number;
  readonly shares: Readonly<Record<PlayerId, number>>;
  readonly bankShares: number;
  readonly totalShares: number;
  readonly ownerCEO: PlayerId | null;
  readonly actingCEO: PlayerId | null;
  readonly ceoDelegation: CeoDelegation | null;
  readonly buildContractLockedUntilStep2: boolean;
  readonly acquiredYear: number | null;
  readonly building: BuildingState | null;
  readonly hubProfitHistory: readonly number[];
  readonly attraction: number;
  readonly constructionActionYear: number | null;
  readonly securityUntilYear: number | null;
  readonly strikeImmuneUntilYear: number | null;
}

export interface InsurancePolicy {
  readonly id: string;
  readonly seq: number;
  readonly playerId: PlayerId;
  readonly purchasedYear: number;
  readonly expiresYear: number;
  readonly premiumPaid: number;
  readonly status: 'active' | 'cancelled_limit' | 'paid' | 'expired';
}

export interface EscrowHold {
  readonly id: string;
  readonly playerId: PlayerId;
  readonly amount: number;
  readonly purpose:
    | 'sealed_bid'
    | 'liquidation_bid'
    | 'construction_order'
    | 'construction_coinvest'
    | 'covert_action'
    | 'election_campaign'
    | 'wager_stake'
    | 'municipal_tender';
  readonly orderId: string;
  readonly year: number;
}

export interface LiquidationBidOrder {
  readonly id: string;
  readonly seq: number;
  readonly year: number;
  readonly playerId: PlayerId;
  readonly tileIndex: number;
  readonly lotId: string;
  readonly bidAmount: number;
  readonly holdId: string;
  readonly status: 'pending' | 'won' | 'lost';
  readonly sharesAcquired: number;
  readonly paidAmount: number;
  readonly sharkRefund: number;
}

export interface SealedBidOrder {
  readonly id: string;
  readonly seq: number;
  readonly year: number;
  readonly playerId: PlayerId;
  readonly primaryTile: number;
  readonly primaryBid: number;
  readonly backupTile: number | null;
  readonly backupBid: number | null;
  readonly depositLocked: number;
  readonly holdId: string;
  readonly status: 'pending' | 'won_primary' | 'won_backup' | 'lost';
  readonly wonTile: number | null;
  readonly paidAmount: number;
}

export interface CoInvestorInput {
  readonly playerId: PlayerId;
  readonly maxContribution: number;
}

export interface CoInvestorCommitment {
  readonly playerId: PlayerId;
  readonly maxContribution: number;
  readonly holdId: string;
}

export interface CoInvestorApproval {
  readonly id: string;
  readonly year: number;
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType | null;
  readonly orderingPlayerId: PlayerId;
  readonly investorId: PlayerId;
  readonly maxContribution: number;
  readonly consumedByOrderId: string | null;
}

export interface BuildContractAuthorization {
  readonly id: string;
  readonly year: number;
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType | null;
  readonly builderPlayerId: PlayerId;
  readonly funderPlayerId: PlayerId;
  readonly escrowAmount: number;
  readonly consumedByOrderId: string | null;
}

export type BilateralOfferStatus = 'open' | 'accepted' | 'rejected' | 'cancelled' | 'expired';

export interface DirectTradeOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly sellerId: PlayerId;
  readonly buyerId: PlayerId;
  readonly tileIndex: number;
  readonly shareAmount: number;
  readonly cashPrice: number;
  readonly status: BilateralOfferStatus;
}

export type ConditionalConstructionStatus =
  | 'open'
  | 'signed'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export interface ConditionalConstructionOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly builderPlayerId: PlayerId;
  readonly funderPlayerId: PlayerId;
  readonly tileIndex: number;
  readonly action: 'build' | 'upgrade';
  readonly buildingType: BuildingType;
  readonly totalCost: number;
  readonly funderContribution: number;
  readonly status: ConditionalConstructionStatus;
  readonly constructionOrderId: string | null;
  readonly contractAuthId: string | null;
}

export interface PledgedShareLot {
  readonly tileIndex: number;
  readonly shareAmount: number;
}

export interface P2PLoanOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly lenderId: PlayerId;
  readonly borrowerId: PlayerId;
  readonly principal: number;
  readonly annualInterestRatePct: number;
  readonly maturityYear: number;
  readonly pledgedCollateral: readonly PledgedShareLot[];
  readonly status: BilateralOfferStatus;
}

export interface P2PLoan {
  readonly id: string;
  readonly offerId: string;
  readonly lenderId: PlayerId;
  readonly borrowerId: PlayerId;
  readonly principal: number;
  readonly remainingPrincipal: number;
  readonly annualInterestRatePct: number;
  readonly originYear: number;
  readonly maturityYear: number;
  readonly pledgedCollateral: readonly PledgedShareLot[];
  readonly status:
    | 'active'
    | 'repaid'
    | 'defaulted_collateral_seized'
    | 'defaulted_written_off';
  readonly interestPaidTotal: number;
  readonly collateralSeized: boolean;
  readonly residualUnpaidDebt: number;
}

export interface CeoDelegationOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly ownerId: PlayerId;
  readonly hiredCeo: PlayerId;
  readonly tileIndex: number;
  readonly startYear: number;
  readonly expiresYear: number;
  readonly fixedSalary: number;
  readonly profitShareNumerator: number;
  readonly profitShareDenominator: number;
  readonly bonusThresholdP: number | null;
  readonly bonusAmount: number;
  readonly spendLimit: number | null;
  readonly salaryPaidOnLoss: boolean;
  readonly status: BilateralOfferStatus;
}

export interface RevenueSharingOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly payerId: PlayerId;
  readonly recipientId: PlayerId;
  readonly tileIndex: number;
  readonly sharePct: number;
  readonly upfrontPayment: number;
  readonly startYear: number;
  readonly endYear: number;
  readonly status: BilateralOfferStatus;
}

export interface RevenueSharingContract {
  readonly id: string;
  readonly offerId: string;
  readonly payerId: PlayerId;
  readonly recipientId: PlayerId;
  readonly tileIndex: number;
  readonly sharePct: number;
  readonly upfrontPayment: number;
  readonly startYear: number;
  readonly endYear: number;
  readonly totalPaid: number;
  readonly status: 'active' | 'expired';
}

export type WagerCondition =
  | { readonly kind: 'macro_state'; readonly targetMacro: MacroState }
  | { readonly kind: 'city_revenue_gte'; readonly threshold: number }
  | { readonly kind: 'tile_profit_gte'; readonly tileIndex: number; readonly threshold: number }
  | { readonly kind: 'mayor_is'; readonly playerId: PlayerId }
  | { readonly kind: 'event_is'; readonly eventId: EventId }
  | { readonly kind: 'recession_occurs' };

export interface WagerOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly stake: number;
  readonly targetYear: number;
  readonly condition: WagerCondition;
  readonly proposerWinsIfTrue: boolean;
  readonly status: BilateralOfferStatus;
}

export interface WagerContract {
  readonly id: string;
  readonly offerId: string;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly stake: number;
  readonly targetYear: number;
  readonly condition: WagerCondition;
  readonly proposerWinsIfTrue: boolean;
  readonly proposerHoldId?: string | null;
  readonly counterpartyHoldId?: string | null;
  readonly status: 'active' | 'settled';
  readonly winnerId: PlayerId | null;
  readonly conditionResult: boolean | null;
}

export type PoliticalPledgeCommitment =
  | { readonly kind: 'vote_election_for'; readonly candidateId: PlayerId }
  | {
      readonly kind: 'issue_decree';
      readonly decreeKind: 'subsidy' | 'inspection' | 'stimulus' | 'rate_adjustment';
      readonly targetType?: 'district' | 'building';
      readonly target?: DistrictId | BuildingType;
    }
  | { readonly kind: 'vote_veto'; readonly approve: boolean }
  | { readonly kind: 'vote_no_confidence'; readonly approve: boolean }
  | { readonly kind: 'vote_antitrust'; readonly defendantId: PlayerId; readonly approve: boolean }
  | { readonly kind: 'not_file_covert_against'; readonly targetPlayerId: PlayerId };

export interface PoliticalPledgeOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly promisorId: PlayerId;
  readonly beneficiaryId: PlayerId;
  readonly consideration: number;
  readonly breachPenaltyCash: number;
  readonly targetYear: number;
  readonly commitment: PoliticalPledgeCommitment;
  readonly status: BilateralOfferStatus;
}

export interface PoliticalPledge {
  readonly id: string;
  readonly offerId: string;
  readonly promisorId: PlayerId;
  readonly beneficiaryId: PlayerId;
  readonly consideration: number;
  readonly breachPenaltyCash: number;
  readonly targetYear: number;
  readonly commitment: PoliticalPledgeCommitment;
  readonly status: 'active' | 'fulfilled' | 'broken';
}

export interface DisclosedBreachedPledge {
  readonly pledgeId: string;
  readonly year: number;
  readonly promisorId: PlayerId;
  readonly beneficiaryId: PlayerId;
  readonly commitment: PoliticalPledgeCommitment;
  readonly creditPenalty: number;
  readonly cashPenalty: number;
}

export interface SupplyContractOffer {
  readonly id: string;
  readonly year: number;
  readonly proposerId: PlayerId;
  readonly counterpartyId: PlayerId;
  readonly supplierPartyId: PlayerId;
  readonly recipientPartyId: PlayerId;
  readonly supplierTileIndex: number;
  readonly recipientTileIndex: number;
  readonly quantity: number;
  readonly annualPrice: number;
  readonly shortfallPenaltyPerUnit: number;
  readonly startYear: number;
  readonly endYear: number;
  readonly status: BilateralOfferStatus;
}

export interface SupplyContract {
  readonly id: string;
  readonly offerId: string;
  readonly supplierPartyId: PlayerId;
  readonly recipientPartyId: PlayerId;
  readonly supplierTileIndex: number;
  readonly recipientTileIndex: number;
  readonly quantity: number;
  readonly annualPrice: number;
  readonly shortfallPenaltyPerUnit: number;
  readonly startYear: number;
  readonly endYear: number;
  readonly signedOrder: number;
  readonly status: 'active' | 'expired' | 'terminated';
}

export interface SupplyContractDeliveryReport {
  readonly contractId: string;
  readonly supplierTileIndex: number;
  readonly recipientTileIndex: number;
  readonly contractedQty: number;
  readonly deliveredQty: Rational;
  readonly shortfallQty: Rational;
  readonly grossPayment: number;
  readonly shortfallPenalty: number;
  readonly netTransfer: number;
  readonly crossDistrict: boolean;
  readonly hubsConnected: boolean;
}

export interface AnnualEventRecord {
  readonly year: number;
  readonly event: EventId | null;
}

export type ConstructionActionKind = 'build' | 'upgrade' | 'demolish';

export interface ConstructionOrder {
  readonly id: string;
  readonly seq: number;
  readonly year: number;
  readonly playerId: PlayerId;
  readonly tileIndex: number;
  readonly action: ConstructionActionKind;
  readonly buildingType: BuildingType | null;
  readonly totalCost: number;
  readonly listCostDelta?: number;
  readonly orderingPlayerLocked: number;
  readonly orderingPlayerHoldId: string | null;
  readonly coInvestors: readonly CoInvestorCommitment[];
  readonly demolishVotes: Readonly<Record<PlayerId, boolean>>;
  readonly isContractLocked: boolean;
  readonly status:
    | 'pending'
    | 'executed'
    | 'cancelled_ceo_change'
    | 'cancelled_insufficient_votes';
}

export interface PolicyTarget {
  readonly targetType: 'district' | 'building';
  readonly target: DistrictId | BuildingType;
}

export type MayorDecreeInput =
  | {
      readonly kind: 'subsidy';
      readonly targetType: 'district' | 'building';
      readonly target: DistrictId | BuildingType;
    }
  | {
      readonly kind: 'inspection';
      readonly targetType: 'district' | 'building';
      readonly target: DistrictId | BuildingType;
    }
  | {
      readonly kind: 'stimulus';
      readonly amount: number;
    }
  | {
      readonly kind: 'rate_adjustment';
      readonly deltaPct: 2 | -2;
    }
  | {
      readonly kind: 'embezzlement';
      readonly amount: number;
    };

export interface ElectionBallotOrder {
  readonly year: number;
  readonly voterId: PlayerId;
  readonly candidateId: PlayerId;
  readonly campaignSpend: number;
  readonly holdId: string | null;
}

export interface EmbezzlementRecord {
  readonly id: string;
  readonly termId: number;
  readonly year: number;
  readonly mayorId: PlayerId;
  readonly amount: number;
  readonly audited: boolean;
}

export interface PoliticalTermState {
  readonly termId: number;
  readonly mayorId: PlayerId;
  readonly startYear: number;
  readonly scheduledEndYear: number;
  readonly isSpecialTerm: boolean;
  readonly baselineCityRevenue: number;
  readonly operatingBudgetDelta: number;
  readonly embezzlementTotal: number;
  readonly auditedEmbezzlementTotal: number;
  readonly closed: boolean;
  readonly closedYear: number | null;
  readonly removedMidterm: boolean;
  readonly qualifiedForSupremeLeader: boolean;
  readonly mediaMogulInspected: boolean;
  readonly mediaMogulSnapshot: readonly EmbezzlementRecord[] | null;
}

export interface MayorDecreeOrder {
  readonly id: string;
  readonly seq: number;
  readonly year: number;
  readonly termId: number;
  readonly mayorId: PlayerId;
  readonly category: 'major' | 'minor';
  readonly decree: MayorDecreeInput;
  readonly reservedBudget: number;
  readonly vetoable: boolean;
  readonly vetoVotes: Readonly<Record<PlayerId, boolean>>;
  readonly status: 'pending_veto' | 'enacted' | 'vetoed';
  readonly actualSpend: number;
}

export interface ActivePolicyEffects {
  readonly subsidyTarget: PolicyTarget | null;
  readonly inspectionTarget: PolicyTarget | null;
  readonly rateAdjustmentPct: number;
  readonly stimulusActualPayout: number;
  readonly qualifyingStimulusInRecession: boolean;
}

export type CovertActionInput =
  | {
      readonly kind: 'security';
      readonly tileIndex: number;
    }
  | {
      readonly kind: 'strike';
      readonly tileIndex: number;
    }
  | {
      readonly kind: 'audit';
    }
  | {
      readonly kind: 'no_confidence';
    }
  | {
      readonly kind: 'antitrust';
      readonly defendantId: PlayerId;
    };

export interface CovertOrder {
  readonly id: string;
  readonly seq: number;
  readonly year: number;
  readonly playerId: PlayerId;
  readonly action: CovertActionInput;
  readonly targetPlayerId?: PlayerId | null;
  readonly feePaid: number;
  readonly holdId: string | null;
  readonly votes: Readonly<Record<PlayerId, boolean>>;
  readonly status:
    | 'pending'
    | 'executed'
    | 'blocked_by_security'
    | 'clean_audit'
    | 'failed_vote'
    | 'cancelled_ceo_change'
    | 'refunded_duplicate'
    | 'skipped_no_mayor';
}

export type MunicipalTenderPackageKey = 'city' | 'A' | 'B';

export type MunicipalTenderProgramStatus =
  | 'pending_funding'
  | 'inactive_no_reconciliation'
  | 'inactive_insufficient_budget'
  | 'active';

export interface MunicipalTenderPackage {
  readonly year: number;
  readonly key: MunicipalTenderPackageKey;
  readonly districts: readonly DistrictId[];
  readonly ceiling: number;
  readonly eligiblePlayerIds: readonly PlayerId[];
  readonly eligibleTilesByPlayer: Readonly<Record<PlayerId, readonly number[]>>;
  readonly status: 'open' | 'awarded' | 'unfilled';
  readonly winnerId: PlayerId | null;
  readonly winningQuote: number | null;
  readonly validBidCount: number;
  readonly unusedReleased: number;
}

export interface MunicipalTenderBid {
  readonly id: string;
  readonly year: number;
  readonly playerId: PlayerId;
  readonly packageKey: MunicipalTenderPackageKey;
  readonly quote: number;
  readonly depositLocked: number;
  readonly holdId: string;
  readonly status: 'pending' | 'won' | 'lost';
  readonly payoutReceived: number;
  readonly netProfit: number;
}

export interface MunicipalTenderState {
  readonly status: MunicipalTenderProgramStatus;
  readonly fundedYear: number | null;
  readonly reconciledBudgetBase: number | null;
  readonly packagesPerYear: 0 | 1 | 2;
  readonly ceiling: number;
  readonly initialReserve: number;
  readonly remainingReserve: number;
  readonly packages: readonly MunicipalTenderPackage[];
  readonly bids: readonly MunicipalTenderBid[];
  readonly resolvedYears: readonly number[];
}

export interface AntitrustForcedLot {
  readonly id: string;
  readonly filedYear: number;
  readonly auctionYear: number;
  readonly defendantId: PlayerId;
  readonly tileIndex: number;
  readonly sharesLocked: number;
  readonly status: 'pending_auction' | 'sold_to_player' | 'bought_by_bank';
}

export interface YearStartPlayerSnapshot {
  readonly playerId: PlayerId;
  readonly netWorth: Rational;
  readonly netWorthFloor: number;
  readonly creditScore: number;
  readonly bankDebt: number;
}

export interface YearStartSnapshot {
  readonly year: number;
  readonly tieOrder: readonly PlayerId[];
  readonly players: Readonly<Record<PlayerId, YearStartPlayerSnapshot>>;
}

export interface RngState {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

export type LedgerEntryKind =
  | 'game_initialized'
  | 'land_draft_purchase'
  | 'land_draft_timeout_selection'
  | 'year_started'
  | 'auto_fund_limit_updated'
  | 'co_investment_approved'
  | 'build_contract_authorized'
  | 'ap_spent'
  | 'ap_refunded'
  | 'escrow_locked'
  | 'escrow_released'
  | 'auction_bid_submitted'
  | 'auction_won'
  | 'auction_lost'
  | 'liquidation_bid_submitted'
  | 'liquidation_lot_won'
  | 'liquidation_lot_bid_lost'
  | 'construction_order_submitted'
  | 'construction_order_cancelled'
  | 'demolish_vote_recorded'
  | 'construction_contribution'
  | 'shares_minted'
  | 'building_changed'
  | 'ceo_changed'
  | 'park_prestige_awarded'
  | 'npc_spot_fee_to_city'
  | 'market_tile_settled'
  | 'ceo_fee_paid'
  | 'tile_dividend_paid'
  | 'tile_loss_charged'
  | 'public_service_benefit_paid'
  | 'bank_borrowed'
  | 'bank_repaid'
  | 'insurance_purchased'
  | 'insurance_cancelled_refund'
  | 'bank_interest_charged'
  | 'credit_score_changed'
  | 'wealth_tax_paid'
  | 'heat_updated'
  | 'insurance_payout'
  | 'rescue_borrowed'
  | 'stake_liquidated'
  | 'chapter11_restructuring'
  | 'year12_insolvency_retained'
  | 'final_scoring_completed'
  | 'scenario_budget_adjusted'
  | 'election_ballot_submitted'
  | 'campaign_funds_paid'
  | 'election_resolved'
  | 'term_opened'
  | 'term_closed'
  | 'mayor_decree_issued'
  | 'veto_vote_recorded'
  | 'mayor_decree_enacted'
  | 'mayor_decree_vetoed'
  | 'decree_subsidy_paid'
  | 'decree_stimulus_paid'
  | 'mayor_embezzled'
  | 'budget_reconciled'
  | 'embezzlement_log_inspected'
  | 'covert_order_submitted'
  | 'covert_order_cancelled'
  | 'covert_order_refunded'
  | 'security_activated'
  | 'security_blocked_strike'
  | 'strike_executed'
  | 'audit_clean'
  | 'audit_mayor_removed'
  | 'audit_reward_paid'
  | 'audit_city_penalty_paid'
  | 'no_confidence_vote_recorded'
  | 'no_confidence_passed'
  | 'antitrust_vote_recorded'
  | 'antitrust_forced_sale_ordered'
  | 'antitrust_lot_settled'
  | 'direct_trade_proposed'
  | 'direct_trade_rejected'
  | 'direct_trade_cancelled'
  | 'direct_trade_payment'
  | 'direct_trade_receipt'
  | 'direct_trade_executed'
  | 'conditional_construction_proposed'
  | 'conditional_construction_rejected'
  | 'conditional_construction_cancelled'
  | 'conditional_construction_signed'
  | 'role_selected'
  | 'role_timeout_selection'
  | 'objective_dealt'
  | 'objective_selected'
  | 'objective_timeout_selection'
  | 'annual_event_triggered'
  | 'p2p_loan_proposed'
  | 'p2p_loan_rejected'
  | 'p2p_loan_cancelled'
  | 'p2p_loan_disbursed'
  | 'p2p_loan_received'
  | 'p2p_loan_repaid_voluntary'
  | 'p2p_loan_repayment_received'
  | 'p2p_loan_step8_paid'
  | 'p2p_loan_step8_received'
  | 'banker_p2p_bonus_paid'
  | 'p2p_loan_defaulted'
  | 'p2p_collateral_seized'
  | 'ceo_delegation_proposed'
  | 'ceo_delegation_rejected'
  | 'ceo_delegation_cancelled'
  | 'ceo_delegation_signed'
  | 'ceo_delegation_terminated'
  | 'ceo_salary_on_loss_charged'
  | 'revenue_sharing_proposed'
  | 'revenue_sharing_rejected'
  | 'revenue_sharing_cancelled'
  | 'revenue_sharing_signed'
  | 'revenue_sharing_paid'
  | 'revenue_sharing_received'
  | 'wager_proposed'
  | 'wager_rejected'
  | 'wager_cancelled'
  | 'wager_signed'
  | 'wager_settled_paid'
  | 'wager_settled_received'
  | 'political_pledge_proposed'
  | 'political_pledge_rejected'
  | 'political_pledge_cancelled'
  | 'political_pledge_signed'
  | 'political_pledge_fulfilled'
  | 'political_pledge_broken'
  | 'political_pledge_penalty_paid'
  | 'political_pledge_penalty_received'
  | 'supply_contract_proposed'
  | 'supply_contract_rejected'
  | 'supply_contract_cancelled'
  | 'supply_contract_signed'
  | 'supply_contract_settled'
  | 'player_disconnected'
  | 'player_reconnected'
  | 'adaptive_takeover_activated'
  | 'municipal_tender_program_initialized'
  | 'municipal_tender_reserve_funded'
  | 'municipal_tender_packages_opened'
  | 'municipal_tender_submitted'
  | 'municipal_tender_awarded'
  | 'municipal_tender_lost'
  | 'municipal_tender_unfilled'
  | 'municipal_tender_reserve_released';

export interface MarketModifiers {
  readonly climateSummitActive?: boolean;
  readonly districtPolicyMultipliers?: Readonly<Partial<Record<DistrictId, Rational>>>;
  readonly buildingPolicyMultipliers?: Readonly<Partial<Record<BuildingType, Rational>>>;
  readonly districtDemandEventMultipliers?: Readonly<Partial<Record<DistrictId, Rational>>>;
  readonly tileCapacityEventMultipliers?: Readonly<Record<number, Rational>>;
  readonly overrideNpcLabor?: number;
  readonly overrideNpcGoodsSupply?: number;
}

export interface YearEndOptions {
  readonly rateAdjustmentPct?: number;
  readonly qualifyingStimulusInRecession?: boolean;
}

export interface SettleYearOptions {
  readonly marketModifiers?: MarketModifiers;
  readonly yearEndOptions?: YearEndOptions;
}

export interface DistrictMarketReport {
  readonly districtId: DistrictId;
  readonly hubTileIndex: number;
  readonly hubActive: boolean;
  readonly laborSupply: Rational;
  readonly laborDemand: Rational;
  readonly laborLocalFulfilled: Rational;
  readonly laborImported: Rational;
  readonly laborFactor: Rational;
  readonly factoryProduction: Rational;
  readonly storeDemand: Rational;
  readonly localFactoryToStores: Rational;
  readonly goodsExported: Rational;
  readonly goodsImported: Rational;
  readonly npcGoodsToStores: Rational;
  readonly npcGoodsBoughtFromFactories: Rational;
  readonly goodsFactor: Rational;
  readonly sellThrough: Rational;
  readonly purchasingPower: number;
  readonly totalSpotFeesCollected: number;
  readonly spotFeesToLocalFactories: number;
  readonly spotFeesToImports: number;
  readonly spotFeesToNpcBudget: number;
  readonly importTransportFeeTotal: number;
  readonly receivingHubTransportFee: number;
  readonly sendingHubsTransportPool: number;
  readonly exportingFactoriesPool: number;
  readonly districtRICPostFeeRevenue: number;
  readonly hubBaseFee: number;
  readonly hubTransportFeeReceived: number;
  readonly hubTotalRevenue: number;
}

export interface TileMarketReport {
  readonly tileIndex: number;
  readonly kind: TileKind;
  readonly district: DistrictId | null;
  readonly buildingType: BuildingType | null;
  readonly buildingLevel: number;
  readonly attraction: number;
  readonly designCapacity: Rational;
  readonly preFeeRevenue: number;
  readonly spotFeePaid: number;
  readonly spotFeeReceivedLocal: number;
  readonly spotFeeReceivedExport: number;
  readonly hubBaseFee: number;
  readonly hubTransportFee: number;
  readonly postFeeRevenue: number;
  readonly supplyContractNetCash?: number;
  readonly storeGoodsFactor?: Rational;
  readonly storeSpotFraction?: Rational;
  readonly factorySellThrough?: Rational;
  readonly maintenance: number;
  readonly adminRatePct: number;
  readonly adminFee: number;
  readonly profitP: number;
  readonly ceoFee: number;
  readonly ceoFeeRecipient: PlayerId | null;
  readonly ceoSalaryOnLossPayer?: PlayerId | null;
  readonly ceoSalaryOnLossAmount?: number;
  readonly shareholderCashDeltas: Readonly<Record<PlayerId, number>>;
  readonly bankRetainedProfit: number;
  readonly parkPrestigeAwarded: Readonly<Record<PlayerId, number>>;
}

export interface PlayerAntitrustStatus {
  readonly playerId: PlayerId;
  readonly ownedRevenue: Rational;
  readonly totalCityRevenue: number;
  readonly revenueShare: Rational;
  readonly qualifiesByRevenue: boolean;
  readonly controlledDistricts: readonly DistrictId[];
  readonly qualifiesByDistrictControl: boolean;
  readonly qualifies: boolean;
}

export interface AntitrustAssessment {
  readonly revenueBasis: AntitrustRevenueBasis;
  readonly includeHubs: boolean;
  readonly totalCityRevenue: number;
  readonly players: Readonly<Record<PlayerId, PlayerAntitrustStatus>>;
}

export interface MarketFeeReconciliation {
  readonly totalCommercialSpotFees: number;
  readonly totalLocalIndustrialFees: number;
  readonly totalExportIndustrialFees: number;
  readonly totalHubTransportFees: number;
  readonly totalNpcBudgetFees: number;
  readonly discrepancy: number;
}

export interface MarketSettlementReport {
  readonly year: number;
  readonly macroState: MacroState;
  readonly activeEvent?: EventId | null;
  readonly cityEconomicRevenue: number;
  readonly cityDesignCapacity: Rational;
  readonly districts: Readonly<Record<DistrictId, DistrictMarketReport>>;
  readonly tiles: Readonly<Record<number, TileMarketReport>>;
  readonly supplyContractDeliveries?: readonly SupplyContractDeliveryReport[];
  readonly adminManagedCounts: Readonly<Record<PlayerId, number>>;
  readonly adminRatesPct: Readonly<Record<PlayerId, number>>;
  readonly playerCashDeltas: Readonly<Record<PlayerId, number>>;
  readonly playerPrestigeDeltas: Readonly<Record<PlayerId, number>>;
  readonly feeReconciliation: MarketFeeReconciliation;
  readonly antitrust: AntitrustAssessment;
}

export interface PlayerAnnualSettlementDetail {
  readonly playerId: PlayerId;
  readonly openingBankDebt: number;
  readonly lockedBankDebt: number;
  readonly interestDue: number;
  readonly cashBeforeInterest: number;
  readonly cashAfterInterest: number;
  readonly creditAwarded: number;
  readonly creditScoreAfterStep8: number;
  readonly netWorthBeforeTax: Rational;
  readonly wealthTaxPaid: number;
  readonly insurancePayoutReceived: number;
  readonly rescueBorrowed: number;
  readonly liquidatedTiles: readonly number[];
  readonly liquidationProceeds: number;
  readonly liquidationCreditPenalty: number;
  readonly enteredChapter11: boolean;
  readonly chapter11ReliefCash: number | null;
  readonly year12InsolventRetained: boolean;
  readonly endingCash: number;
  readonly endingBankDebt: number;
  readonly endingCreditScore: number;
}

export interface AnnualSettlementReport {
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
  readonly players: Readonly<Record<PlayerId, PlayerAnnualSettlementDetail>>;
}

export interface TileFinalValuation {
  readonly tileIndex: number;
  readonly bookValue: number;
  readonly recentProfitSum: number;
  readonly vfinal: number;
}

export interface PlayerFinalScore {
  readonly rank: number;
  readonly playerId: PlayerId;
  readonly cash: number;
  readonly propertyValue: number;
  readonly validReceivables: number;
  readonly totalDebt: number;
  readonly prestige: number;
  readonly objectiveId: ObjectiveId | null;
  readonly objectiveAchieved: boolean;
  readonly objectiveBonus: number;
  readonly bankruptcyCount: number;
  readonly finalNetWorth: Rational;
  readonly chapter11PenaltyPerEvent: number;
  readonly chapter11PenaltyTotal: number;
  readonly legacyScore: number;
  readonly creditScore: number;
}

export interface FinalScoringReport {
  readonly year: number;
  readonly tileValuations: Readonly<Record<number, TileFinalValuation>>;
  readonly rankings: readonly PlayerFinalScore[];
  readonly players: Readonly<Record<PlayerId, PlayerFinalScore>>;
}

export interface LedgerEntry {
  readonly id: number;
  readonly year: number;
  readonly phase: GamePhase;
  readonly step: string;
  readonly kind: LedgerEntryKind;
  readonly playerId: PlayerId | null;
  readonly tileIndex: number | null;
  readonly cashDelta: number;
  readonly lockedCashDelta: number;
  readonly apDelta: number;
  readonly sharesDelta: number;
  readonly cashAfter: number | null;
  readonly lockedCashAfter: number | null;
  readonly freeCashAfter: number | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface CommandRecord {
  readonly seq: number;
  readonly year: number;
  readonly phase: GamePhase;
  readonly command: GameCommand;
}

export interface GameState {
  readonly seed: string;
  readonly config: GameConfig;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly rngState: RngState;
  readonly year: number;
  readonly phase: GamePhase;
  readonly heat: number;
  readonly isRecession: boolean;
  readonly macroState: MacroState;
  readonly publishedCityBudget: number;
  readonly actualCityBudget: number;
  readonly termOperatingBudgetDelta: number;
  readonly playerOrder: readonly PlayerId[];
  readonly draftOrder: readonly PlayerId[];
  readonly draftCursor: number;
  readonly roleDraftOrder: readonly PlayerId[];
  readonly roleDraftCursor: number;
  readonly availableRoles: readonly RoleId[];
  readonly tieOrder: readonly PlayerId[];
  readonly activeEvent: EventId | null;
  readonly previousYearEvent: EventId | null;
  readonly eventHistory: readonly AnnualEventRecord[];
  readonly yearStartSnapshot: YearStartSnapshot | null;
  readonly players: Readonly<Record<PlayerId, PlayerState>>;
  readonly tiles: readonly TileState[];
  readonly escrowHolds: readonly EscrowHold[];
  readonly coInvestorApprovals: readonly CoInvestorApproval[];
  readonly buildContractAuthorizations: readonly BuildContractAuthorization[];
  readonly directTradeOffers: readonly DirectTradeOffer[];
  readonly conditionalConstructionOffers: readonly ConditionalConstructionOffer[];
  readonly p2pLoanOffers: readonly P2PLoanOffer[];
  readonly p2pLoans: readonly P2PLoan[];
  readonly ceoDelegationOffers: readonly CeoDelegationOffer[];
  readonly revenueSharingOffers: readonly RevenueSharingOffer[];
  readonly revenueSharingContracts: readonly RevenueSharingContract[];
  readonly wagerOffers: readonly WagerOffer[];
  readonly wagers: readonly WagerContract[];
  readonly politicalPledgeOffers: readonly PoliticalPledgeOffer[];
  readonly politicalPledges: readonly PoliticalPledge[];
  readonly disclosedBreachedPledges: readonly DisclosedBreachedPledge[];
  readonly supplyContractOffers: readonly SupplyContractOffer[];
  readonly supplyContracts: readonly SupplyContract[];
  readonly insurancePolicies: readonly InsurancePolicy[];
  readonly phase2LockedBankDebt: Readonly<Record<PlayerId, number>> | null;
  readonly liquidationAuctionsClosed: boolean;
  readonly electionPending: boolean;
  readonly electionResolved: boolean;
  readonly pendingSpecialElection: boolean;
  readonly publicDecreeWindowClosed: boolean;
  readonly mayorNegotiationStarted: boolean;
  readonly vetoWindowClosed: boolean;
  readonly previousYearCityRevenue: number;
  readonly nextTermId: number;
  readonly activeTerm: PoliticalTermState | null;
  readonly completedTerms: readonly PoliticalTermState[];
  readonly lastInspectionTarget: PolicyTarget | null;
  readonly activePolicyEffects: ActivePolicyEffects;
  readonly electionBallots: readonly ElectionBallotOrder[];
  readonly mayorDecrees: readonly MayorDecreeOrder[];
  readonly embezzlementLog: readonly EmbezzlementRecord[];
  readonly covertOrders: readonly CovertOrder[];
  readonly noConfidenceVotes: Readonly<Record<PlayerId, boolean>>;
  readonly antitrustVotes: Readonly<Record<PlayerId, Readonly<Record<PlayerId, boolean>>>>;
  readonly struckTilesThisYear: readonly number[];
  readonly antitrustForcedLots: readonly AntitrustForcedLot[];
  readonly sealedBids: readonly SealedBidOrder[];
  readonly liquidationBids: readonly LiquidationBidOrder[];
  readonly constructionOrders: readonly ConstructionOrder[];
  readonly municipalTenders?: MunicipalTenderState | null;
  readonly lastMarketReport: MarketSettlementReport | null;
  readonly lastYearEndAntitrust: AntitrustAssessment | null;
  readonly lastAnnualSettlement: AnnualSettlementReport | null;
  readonly finalScoring: FinalScoringReport | null;
  readonly financialCycleActive: boolean;
  readonly nextOrderSeq: number;
  readonly nextLedgerId: number;
  readonly ledger: readonly LedgerEntry[];
  readonly commandLog: readonly CommandRecord[];
}

export type GameCommand =
  | {
      readonly type: 'year0_draft_land';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
    }
  | {
      readonly type: 'year0_draft_land_timeout';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'year0_select_role';
      readonly playerId: PlayerId;
      readonly role: RoleId;
    }
  | {
      readonly type: 'year0_select_role_timeout';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'year0_select_objective';
      readonly playerId: PlayerId;
      readonly objective: ObjectiveId;
    }
  | {
      readonly type: 'year0_select_objective_timeout';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'set_auto_fund_limit';
      readonly playerId: PlayerId;
      readonly limit: number;
    }
  | {
      readonly type: 'approve_co_investment';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
      readonly orderingPlayerId: PlayerId;
      readonly action: 'build' | 'upgrade';
      readonly buildingType?: BuildingType;
      readonly maxContribution: number;
    }
  | {
      readonly type: 'submit_sealed_bid';
      readonly playerId: PlayerId;
      readonly primaryTile: number;
      readonly primaryBid: number;
      readonly backupTile?: number;
      readonly backupBid?: number;
    }
  | {
      readonly type: 'submit_liquidation_bid';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
      readonly lotId?: string;
      readonly bidAmount: number;
    }
  | {
      readonly type: 'submit_municipal_tender';
      readonly playerId: PlayerId;
      readonly packageKey: MunicipalTenderPackageKey;
      readonly quote: number;
    }
  | {
      readonly type: 'close_liquidation_auctions';
    }
  | {
      readonly type: 'submit_construction';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
      readonly action: ConstructionActionKind;
      readonly buildingType?: BuildingType;
      readonly coInvestors?: readonly CoInvestorInput[];
      readonly isContractLocked?: boolean;
    }
  | {
      readonly type: 'vote_demolish';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
      readonly approve: boolean;
    }
  | {
      readonly type: 'bank_borrow';
      readonly playerId: PlayerId;
      readonly amount: number;
    }
  | {
      readonly type: 'bank_repay';
      readonly playerId: PlayerId;
      readonly amount: number;
    }
  | {
      readonly type: 'buy_insurance';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'submit_election_bid';
      readonly playerId: PlayerId;
      readonly candidateId: PlayerId;
      readonly campaignSpend: number;
    }
  | {
      readonly type: 'resolve_election';
    }
  | {
      readonly type: 'issue_mayor_decree';
      readonly playerId: PlayerId;
      readonly decree: MayorDecreeInput;
    }
  | {
      readonly type: 'vote_veto';
      readonly playerId: PlayerId;
      readonly decreeId: string;
      readonly approve: boolean;
    }
  | {
      readonly type: 'close_veto_window';
    }
  | {
      readonly type: 'submit_covert_action';
      readonly playerId: PlayerId;
      readonly action: CovertActionInput;
    }
  | {
      readonly type: 'vote_no_confidence';
      readonly playerId: PlayerId;
      readonly approve: boolean;
    }
  | {
      readonly type: 'vote_antitrust';
      readonly playerId: PlayerId;
      readonly defendantId: PlayerId;
      readonly approve: boolean;
    }
  | {
      readonly type: 'inspect_embezzlement_log';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'propose_direct_trade';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly sellerId: PlayerId;
      readonly buyerId: PlayerId;
      readonly tileIndex: number;
      readonly shareAmount: number;
      readonly cashPrice: number;
    }
  | {
      readonly type: 'accept_direct_trade';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_direct_trade';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_direct_trade';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'propose_conditional_construction';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly builderPlayerId: PlayerId;
      readonly funderPlayerId: PlayerId;
      readonly tileIndex: number;
      readonly action: 'build' | 'upgrade';
      readonly buildingType?: BuildingType;
      readonly funderContribution: number;
    }
  | {
      readonly type: 'accept_conditional_construction';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_conditional_construction';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_conditional_construction';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'propose_p2p_loan';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly lenderId: PlayerId;
      readonly borrowerId: PlayerId;
      readonly principal: number;
      readonly annualInterestRatePct: number;
      readonly maturityYear: number;
      readonly pledgedCollateral?: readonly PledgedShareLot[];
    }
  | {
      readonly type: 'accept_p2p_loan';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_p2p_loan';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_p2p_loan';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'repay_p2p_loan';
      readonly playerId: PlayerId;
      readonly loanId: string;
      readonly amount: number;
    }
  | {
      readonly type: 'propose_ceo_delegation';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly ownerId: PlayerId;
      readonly hiredCeo: PlayerId;
      readonly tileIndex: number;
      readonly expiresYear: number;
      readonly fixedSalary: number;
      readonly profitSharePct: number;
      readonly bonusThresholdP?: number | null;
      readonly bonusAmount?: number;
      readonly spendLimit?: number | null;
      readonly salaryPaidOnLoss?: boolean;
    }
  | {
      readonly type: 'accept_ceo_delegation';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_ceo_delegation';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_ceo_delegation';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'terminate_ceo_delegation';
      readonly playerId: PlayerId;
      readonly tileIndex: number;
    }
  | {
      readonly type: 'propose_revenue_sharing';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly payerId: PlayerId;
      readonly recipientId: PlayerId;
      readonly tileIndex: number;
      readonly sharePct: number;
      readonly upfrontPayment?: number;
      readonly endYear: number;
    }
  | {
      readonly type: 'accept_revenue_sharing';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_revenue_sharing';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_revenue_sharing';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'propose_wager';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly stake: number;
      readonly targetYear: number;
      readonly condition: WagerCondition;
      readonly proposerWinsIfTrue: boolean;
    }
  | {
      readonly type: 'accept_wager';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_wager';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_wager';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'propose_political_pledge';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly promisorId: PlayerId;
      readonly beneficiaryId: PlayerId;
      readonly consideration?: number;
      readonly breachPenaltyCash?: number;
      readonly targetYear: number;
      readonly commitment: PoliticalPledgeCommitment;
    }
  | {
      readonly type: 'accept_political_pledge';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_political_pledge';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_political_pledge';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'propose_supply_contract';
      readonly proposerId: PlayerId;
      readonly counterpartyId: PlayerId;
      readonly supplierTileIndex: number;
      readonly recipientTileIndex: number;
      readonly quantity: number;
      readonly annualPrice: number;
      readonly shortfallPenaltyPerUnit?: number;
      readonly endYear: number;
    }
  | {
      readonly type: 'accept_supply_contract';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'reject_supply_contract';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'cancel_supply_contract';
      readonly playerId: PlayerId;
      readonly offerId: string;
    }
  | {
      readonly type: 'disconnect_player';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'reconnect_player';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'resolve_auction';
    }
  | {
      readonly type: 'resolve_construction';
    }
  | {
      readonly type: 'resolve_covert';
    }
  | {
      readonly type: 'resolve_year_through_construction';
    }
  | {
      readonly type: 'resolve_market';
      readonly modifiers?: MarketModifiers;
    }
  | {
      readonly type: 'resolve_year_through_market';
      readonly modifiers?: MarketModifiers;
    }
  | {
      readonly type: 'resolve_year_end';
      readonly options?: YearEndOptions;
    }
  | {
      readonly type: 'settle_year';
      readonly options?: SettleYearOptions;
    }
  | {
      readonly type: 'advance_next_year';
    };

export interface CommandError {
  readonly code: string;
  readonly message: string;
}

export type CommandResult =
  | {
      readonly ok: true;
      readonly state: GameState;
      readonly ledgerEntries: readonly LedgerEntry[];
    }
  | {
      readonly ok: false;
      readonly error: CommandError;
      readonly state: GameState;
    };

export interface ReplayBundle {
  readonly formatVersion: string;
  readonly seed: string;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly config?: GameConfig;
  readonly players: readonly PlayerInput[];
  readonly commands: readonly GameCommand[];
}
