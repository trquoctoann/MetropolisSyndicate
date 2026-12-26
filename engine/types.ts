export type PlayerId = string;
export type DistrictId = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type CornerId = 'central_bank' | 'city_hall' | 'exchange' | 'courthouse';
export type TileKind = 'corner' | 'hub' | 'buildable';
export type BuildingType = 'R' | 'I' | 'C' | 'P';
export type MacroState = 'recovery' | 'boom' | 'overheat' | 'recession';
export type CreditCheckMode = 'both_ends' | 'start_only';
export type AntitrustRevenueBasis = 'post_fee' | 'pre_fee';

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

export type GamePhase =
  | 'year0_land_draft'
  | 'phase2_negotiation'
  | 'phase3_after_auction'
  | 'phase3_after_construction';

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

export interface GameConfig {
  readonly schemaVersion: string;
  readonly configVersion: string;
  readonly gddVersion: string;
  readonly rules: {
    readonly creditCheckMode: CreditCheckMode;
    readonly antitrustRevenueBasis: AntitrustRevenueBasis;
    readonly antitrustIncludeHubs: boolean;
  };
  readonly modules: {
    readonly rolesEnabled: boolean;
    readonly objectivesEnabled: boolean;
    readonly politicsEnabled: boolean;
    readonly insuranceEnabled: boolean;
    readonly eventsEnabled: boolean;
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
  readonly apRemaining: number;
  readonly autoFundLimit: number;
  readonly role: RoleId | null;
  readonly secretObjective: ObjectiveId | null;
  readonly objectiveCandidates: readonly ObjectiveId[];
}

export interface BuildingState {
  readonly type: BuildingType;
  readonly level: number;
  readonly cumulativeListCost: number;
  readonly profitHistory: readonly number[];
}

export interface CeoDelegation {
  readonly hiredCeo: PlayerId;
  readonly spendLimit: number | null;
  readonly expiresYear: number;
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
  readonly attraction: number;
  readonly constructionActionYear: number | null;
}

export interface EscrowHold {
  readonly id: string;
  readonly playerId: PlayerId;
  readonly amount: number;
  readonly purpose: 'sealed_bid' | 'construction_order' | 'construction_coinvest';
  readonly orderId: string;
  readonly year: number;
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
  | 'construction_order_submitted'
  | 'construction_order_cancelled'
  | 'demolish_vote_recorded'
  | 'construction_contribution'
  | 'shares_minted'
  | 'building_changed'
  | 'ceo_changed';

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
  readonly tieOrder: readonly PlayerId[];
  readonly yearStartSnapshot: YearStartSnapshot | null;
  readonly players: Readonly<Record<PlayerId, PlayerState>>;
  readonly tiles: readonly TileState[];
  readonly escrowHolds: readonly EscrowHold[];
  readonly coInvestorApprovals: readonly CoInvestorApproval[];
  readonly buildContractAuthorizations: readonly BuildContractAuthorization[];
  readonly sealedBids: readonly SealedBidOrder[];
  readonly constructionOrders: readonly ConstructionOrder[];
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
      readonly type: 'resolve_auction';
    }
  | {
      readonly type: 'resolve_construction';
    }
  | {
      readonly type: 'resolve_year_through_construction';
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
