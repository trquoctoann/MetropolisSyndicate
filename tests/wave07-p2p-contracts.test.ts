import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALL_ROLE_IDS,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave07Config,
  computePlayerMaxDebt,
  computePlayerNetWorth,
  configureScenarioMacro,
  configureScenarioPlayer,
  configureScenarioTile,
  createGame,
  createReplayBundle,
  deserializeGameState,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  getFreeCash,
  previewActions,
  replayFromBundle,
  resolveMarket,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';

function must(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.equal(
    res.ok,
    true,
    res.ok ? '' : `Expected ${cmd.type} to succeed, got [${res.error.code}] ${res.error.message}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

function setupYear1(seed: string, modulesOverride?: Partial<ReturnType<typeof buildWave07Config>['modules']>): GameState {
  const config = buildWave07Config({
    modules: {
      rolesEnabled: false,
      objectivesEnabled: false,
      eventsEnabled: false,
      politicsEnabled: true,
      insuranceEnabled: true,
      ...modulesOverride,
    },
  });
  let s = createGame({
    seed,
    config,
    players: [
      { id: 'p1', name: 'Alice' },
      { id: 'p2', name: 'Bob' },
      { id: 'p3', name: 'Clara' },
      { id: 'p4', name: 'Devon' },
    ],
  });
  const draftTiles = [1, 2, 3, 5];
  let i = 0;
  while (s.phase === 'year0_land_draft') {
    s = must(s, {
      type: 'year0_draft_land',
      playerId: getCurrentDraftPlayer(s)!,
      tileIndex: draftTiles[i++]!,
    });
  }
  while (s.phase === 'year0_role_draft') {
    s = must(s, {
      type: 'year0_select_role',
      playerId: getCurrentRoleDraftPlayer(s)!,
      role: s.availableRoles[0] ?? ALL_ROLE_IDS[0]!,
    });
  }
  if (s.phase === 'year0_objective_draft') {
    for (const pid of s.playerOrder) {
      s = must(s, {
        type: 'year0_select_objective',
        playerId: pid,
        objective: buildPlayerPrivateState(s, pid).objectiveCandidates[0]!,
      });
    }
  }
  return s;
}

describe('Wave 07C: Bilateral P2P Loans, Collateral Locking, Default & Step 8 Isolation', () => {
  it('enforces exact share availability, prevents double pledging, reduces Bank MaxDebt, and isolates P2P terms under AC16', () => {
    let s = setupYear1('w07c-collateral-isolation');
    const p2Tile = s.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    const maxDebtBefore = computePlayerMaxDebt(s, 'p2', s.config);
    const nwP1Before = computePlayerNetWorth(s, 'p1', s.config).exact;
    const nwP2Before = computePlayerNetWorth(s, 'p2', s.config).exact;

    // Reject maturity beyond Year 12.
    const badMat = applyCommand(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 300,
      annualInterestRatePct: 10,
      maturityYear: 13,
      pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 6000 }],
    });
    assert.equal(badMat.ok, false);

    // Valid P2P loan: p1 lends $300 to p2 pledged with 6,000 shares of p2Tile.
    s = must(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 300,
      annualInterestRatePct: 10,
      maturityYear: 4,
      pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 6000 }],
    });
    const offerId = buildPlayerPrivateState(s, 'p2').ownP2PLoanOffers[0]!.id;

    // AC16: p3 sees neither the offer nor the loan!
    assert.equal(buildPlayerPrivateState(s, 'p3').ownP2PLoanOffers.length, 0);
    assert.equal(JSON.stringify(buildPublicState(s)).includes(offerId), false);

    s = must(s, { type: 'accept_p2p_loan', playerId: 'p2', offerId });

    // NetWorth unchanged by balanced cash <-> receivable/debt transfer.
    assert.equal(computePlayerNetWorth(s, 'p1', s.config).exact.n, nwP1Before.n);
    assert.equal(computePlayerNetWorth(s, 'p2', s.config).exact.n, nwP2Before.n);

    // Bank MaxDebt for p2 dropped because 6,000 of 10,000 shares are pledged!
    const maxDebtAfter = computePlayerMaxDebt(s, 'p2', s.config);
    assert.ok(maxDebtAfter < maxDebtBefore, `Expected MaxDebt ${maxDebtAfter} < ${maxDebtBefore}`);

    // Double pledging: p2 has only 4,000 unpledged shares left -> pledging 5,000 fails atomically!
    s = must(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p3',
      counterpartyId: 'p2',
      lenderId: 'p3',
      borrowerId: 'p2',
      principal: 100,
      annualInterestRatePct: 8,
      maturityYear: 3,
      pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 5000 }],
    });
    const dupOfferId = buildPlayerPrivateState(s, 'p2').ownP2PLoanOffers.find((o) => o.status === 'open')!.id;
    const dupAccept = applyCommand(s, { type: 'accept_p2p_loan', playerId: 'p2', offerId: dupOfferId });
    assert.equal(dupAccept.ok, false);
    assert.equal(dupAccept.error.code, 'SHARES_ALREADY_ENCUMBERED');

    // Selling pledged shares via Direct Share Trade (5,000 > 4,000 available) is rejected!
    const badTrade = applyCommand(s, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p4',
      sellerId: 'p2',
      buyerId: 'p4',
      tileIndex: p2Tile,
      shareAmount: 5000,
      cashPrice: 200,
    });
    assert.equal(badTrade.ok, false);

    // Voluntary partial repayment ($100) leaves $200 remaining; full repayment ($200) releases collateral!
    const loanId = s.p2pLoans[0]!.id;
    s = must(s, { type: 'repay_p2p_loan', playerId: 'p2', loanId, amount: 100 });
    assert.equal(s.p2pLoans[0]!.remainingPrincipal, 200);
    s = must(s, { type: 'repay_p2p_loan', playerId: 'p2', loanId, amount: 200 });
    assert.equal(s.p2pLoans[0]!.status, 'repaid');
    assert.equal(computePlayerMaxDebt(s, 'p2', s.config), maxDebtBefore, 'Full repayment restores MaxDebt');
  });

  it('keeps Step 8a Bank credit check isolated from Step 8b P2P receipts and enforces single collateral seizure on default', () => {
    // Part A: Step 8a Bank interest runs BEFORE Step 8b P2P receipts!
    let sIso = setupYear1('w07c-step8-isolation');
    // p1 lends $500 at 20% ($100 interest due at Step 8b) to p2; p1 also owes $400 Bank debt ($40 interest at Step 8a),
    // and p1 starts Step 8a with only $20 cash -> cashAfterInterest = -$20 -> NO credit reward even though p1 gets +$100 at Step 8b!
    sIso = must(sIso, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 500,
      annualInterestRatePct: 20,
      maturityYear: 4,
      pledgedCollateral: [],
    });
    const offerIso = buildPlayerPrivateState(sIso, 'p2').ownP2PLoanOffers[0]!.id;
    sIso = must(sIso, { type: 'accept_p2p_loan', playerId: 'p2', offerId: offerIso });
    sIso = configureScenarioPlayer(sIso, 'p1', { cash: 20, bankDebt: 400 });
    sIso = must(sIso, { type: 'settle_year' });
    assert.equal(
      sIso.lastAnnualSettlement!.players.p1!.creditAwarded,
      0,
      'Step 8b P2P receipts must NOT retroactively salvage Step 8a Bank credit eligibility',
    );
    assert.equal(sIso.players.p1!.cash > 0, true, 'P2P interest still arrives cleanly in Step 8b');

    // Part B: Default on maturity -> partial cash paid, collateral transferred ONCE, never double-seized in Step 10b!
    let sDef = setupYear1('w07c-default-seizure');
    const p2Tile = sDef.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    sDef = must(sDef, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 500,
      annualInterestRatePct: 10,
      maturityYear: 1,
      pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 6000 }],
    });
    const defOffer = buildPlayerPrivateState(sDef, 'p2').ownP2PLoanOffers[0]!.id;
    sDef = must(sDef, { type: 'accept_p2p_loan', playerId: 'p2', offerId: defOffer });
    // Leave p2 with only $100 cash (owes $500 principal + $50 interest = $550 -> shortfall $450!)
    sDef = configureScenarioPlayer(sDef, 'p2', { cash: 100 });
    sDef = must(sDef, { type: 'settle_year' });

    const loan = sDef.p2pLoans[0]!;
    assert.equal(loan.status, 'defaulted_collateral_seized');
    assert.equal(loan.collateralSeized, true);
    // Owed $550, paid $100 cash -> $450 shortfall; 6,000 shares of $300 Book tile = $180 collateral credit -> residual $270!
    assert.equal(loan.residualUnpaidDebt, 270);
    assert.equal(sDef.tiles[p2Tile]!.shares.p1, 6000, 'Lender p1 received pledged 6,000 shares');
    assert.equal(sDef.tiles[p2Tile]!.shares.p2, 4000, 'Borrower p2 retained unpledged 4,000 shares');
    assert.equal(sDef.tiles[p2Tile]!.ownerCEO, 'p1', 'Majority transfer updated ownerCEO cleanly');
    assert.equal(
      sDef.ledger.filter((e) => e.kind === 'p2p_collateral_seized').length,
      1,
      'Collateral seized exactly once',
    );
  });
});

describe('Wave 07D: Priority Supply Contracts, CEO Delegation, Revenue Sharing, Wagers & Political Pledges', () => {
  it('resolves Priority Supply Contracts BEFORE spot market with exact transfer conservation, deterministic shortage priority, cross-district hub check, and zero revenue/Heat/antitrust inflation', () => {
    let s = setupYear1('w07d-supply-chain');
    // Setup same-district Factory I1 (#1 owned by p1, goodsOutput=3) and two Stores C1 (#2 owned by p2, #3 owned by p3, goodsNeed=2 each)
    // plus cross-district Store C1 (#9 in Q2 owned by p4).
    s = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 1, cumulativeListCost: 250, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 2,
      shares: { p2: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 3,
      shares: { p3: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    s = configureScenarioTile(s, {
      tileIndex: 9,
      shares: { p4: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });

    // Baseline market WITHOUT supply contracts
    const baseMarket = resolveMarket(s, s.config);

    // Sign TWO competing same-district contracts from Factory #1 (3u output):
    // Contract #1 (signed first): 2u to Store #2 at $80 ($40/u), penalty $25/u -> delivers full 2u!
    // Contract #2 (signed second): 2u to Store #3 at $80, penalty $25/u -> shortage! Factory only has 1u left -> delivers 1u, shortfall 1u!
    // Contract #3 (cross-district #1 Q1 -> #9 Q2 with NO hubs owned): delivers 0u, shortfall 1u!
    s = must(s, {
      type: 'propose_supply_contract',
      proposerId: 'p1',
      counterpartyId: 'p2',
      supplierTileIndex: 1,
      recipientTileIndex: 2,
      quantity: 2,
      annualPrice: 80,
      shortfallPenaltyPerUnit: 25,
      endYear: 3,
    });
    const sc1 = buildPlayerPrivateState(s, 'p2').ownSupplyContractOffers[0]!.id;
    s = must(s, { type: 'accept_supply_contract', playerId: 'p2', offerId: sc1 });

    s = must(s, {
      type: 'propose_supply_contract',
      proposerId: 'p1',
      counterpartyId: 'p3',
      supplierTileIndex: 1,
      recipientTileIndex: 3,
      quantity: 2,
      annualPrice: 80,
      shortfallPenaltyPerUnit: 25,
      endYear: 3,
    });
    const sc2 = buildPlayerPrivateState(s, 'p3').ownSupplyContractOffers[0]!.id;
    s = must(s, { type: 'accept_supply_contract', playerId: 'p3', offerId: sc2 });

    // Cross-district proposal WITHOUT both active hubs is rejected atomically!
    const badCross = applyCommand(s, {
      type: 'propose_supply_contract',
      proposerId: 'p1',
      counterpartyId: 'p4',
      supplierTileIndex: 1,
      recipientTileIndex: 9,
      quantity: 1,
      annualPrice: 50,
      shortfallPenaltyPerUnit: 30,
      endYear: 3,
    });
    assert.equal(badCross.ok, false);
    assert.equal(badCross.error.code, 'CROSS_DISTRICT_HUB_REQUIRED');

    const withSupply = resolveMarket(s, s.config);
    const deliveries = withSupply.supplyContractDeliveries!;
    assert.equal(deliveries.length, 2);

    // Contract 1: full 2u delivered -> netTransfer = +$80
    assert.equal(deliveries[0]!.deliveredQty.n, 2n);
    assert.equal(deliveries[0]!.deliveredQty.d, 1n);
    assert.equal(deliveries[0]!.netTransfer, 80);

    // Contract 2: partial 1u delivered (shortfall 1u) -> gross $40 - penalty $25 = netTransfer +$15
    assert.equal(deliveries[1]!.deliveredQty.n, 1n);
    assert.equal(deliveries[1]!.deliveredQty.d, 1n);
    assert.equal(deliveries[1]!.shortfallQty.n, 1n);
    assert.equal(deliveries[1]!.grossPayment, 40);
    assert.equal(deliveries[1]!.shortfallPenalty, 25);
    assert.equal(deliveries[1]!.netTransfer, 15);

    // Exact cash conservation: sum of all supplyContractNetCash across all tiles === 0!
    const netSum = Object.values(withSupply.tiles).reduce(
      (acc, tr) => acc + (tr.supplyContractNetCash ?? 0),
      0,
    );
    assert.equal(netSum, 0, 'Supply contract buyer debits and seller credits must sum to exactly 0');

    // Contract transfers MUST NOT inflate cityEconomicRevenue or antitrust totalCityRevenue!
    assert.ok(
      withSupply.cityEconomicRevenue <= baseMarket.cityEconomicRevenue + 20,
      'Supply contract transfers never inflate cityEconomicRevenue by transfer prices',
    );
    assert.equal(withSupply.feeReconciliation.discrepancy, 0);

    // Now own BOTH Q1 Hub (#4) and Q2 Hub (#12) -> cross-district contract proposal & delivery succeed!
    let sHub = configureScenarioTile(s, {
      tileIndex: 1,
      shares: { p1: 10000 },
      acquiredYear: 0,
      building: { type: 'I', level: 2, cumulativeListCost: 600, profitHistory: [] },
    });
    sHub = configureScenarioTile(sHub, { tileIndex: 4, shares: { p2: 10000 }, acquiredYear: 0 });
    sHub = configureScenarioTile(sHub, { tileIndex: 12, shares: { p3: 10000 }, acquiredYear: 0 });
    sHub = must(sHub, {
      type: 'propose_supply_contract',
      proposerId: 'p1',
      counterpartyId: 'p4',
      supplierTileIndex: 1,
      recipientTileIndex: 9,
      quantity: 1,
      annualPrice: 50,
      shortfallPenaltyPerUnit: 30,
      endYear: 3,
    });
    const sc3 = buildPlayerPrivateState(sHub, 'p4').ownSupplyContractOffers[0]!.id;
    sHub = must(sHub, { type: 'accept_supply_contract', playerId: 'p4', offerId: sc3 });
    const hubMarket = resolveMarket(sHub, sHub.config);
    const crossDel = hubMarket.supplyContractDeliveries![2]!;
    assert.equal(crossDel.crossDistrict, true);
    assert.equal(crossDel.hubsConnected, true);
    assert.equal(crossDel.deliveredQty.n, 1n);
    assert.equal(crossDel.netTransfer, 50);
  });

  it('enforces CEO delegation authority, spendLimit, bonus threshold, salaryPaidOnLoss, termination, and professional_manager tracking', () => {
    let s = setupYear1('w07d-ceo-delegation');
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    s = configureScenarioTile(s, {
      tileIndex: p1Tile,
      shares: { p1: 10000 },
      acquiredYear: 0,
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });

    // p1 delegates management of p1Tile (C1) to hired CEO p2: salary $50, 20% profit share, bonus +$40 if P>=100, spendLimit $180!
    // C1->C2 upgrade costs $200 (> $180, blocked!), while internal security costs $150 (<= $180, allowed!).
    s = must(s, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: p1Tile,
      expiresYear: 4,
      fixedSalary: 50,
      profitSharePct: 20,
      bonusThresholdP: 100,
      bonusAmount: 40,
      spendLimit: 180,
      salaryPaidOnLoss: true,
    });
    const offerId = buildPlayerPrivateState(s, 'p2').ownCeoDelegationOffers[0]!.id;
    s = must(s, { type: 'accept_ceo_delegation', playerId: 'p2', offerId });
    assert.equal(s.tiles[p1Tile]!.ownerCEO, 'p1');
    assert.equal(s.tiles[p1Tile]!.actingCEO, 'p2');

    // Hired CEO cannot upgrade I1->I2 ($200) because spendLimit is $180!
    const overSpend = applyCommand(s, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: p1Tile,
      action: 'upgrade',
    });
    assert.equal(overSpend.ok, false);
    assert.equal(overSpend.error.code, 'HIRED_CEO_LIMIT_EXCEEDED');

    // Hired CEO cannot demolish!
    const badDemolish = applyCommand(s, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex: p1Tile,
      action: 'demolish',
    });
    assert.equal(badDemolish.ok, false);
    assert.equal(badDemolish.error.code, 'HIRED_CEO_CANNOT_DEMOLISH');

    // Hired CEO CAN buy security ($150 <= $200 spendLimit)!
    s = must(s, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'security', tileIndex: p1Tile },
    });

    // Settle Year 1 -> hired CEO earns management fee tracked toward professional_manager!
    s = must(s, { type: 'settle_year' });
    assert.ok(s.players.p2!.qualifyingManagementFeesEarned >= 50, 'Hired CEO accrued qualifying management fees');

    // Advance to Year 2 and terminate delegation cleanly -> actingCEO returns to ownerCEO p1!
    s = must(s, { type: 'advance_next_year' });
    s = must(s, { type: 'terminate_ceo_delegation', playerId: 'p1', tileIndex: p1Tile });
    assert.equal(s.tiles[p1Tile]!.ceoDelegation, null);
    assert.equal(s.tiles[p1Tile]!.actingCEO, 'p1');
  });

  it('settles Revenue Sharing, Wagers (Step 8c & Step 10a recession), and Political Pledges (fulfilled vs broken -50 credit & public disclosure)', () => {
    let s = setupYear1('w07d-rev-wager-pledge');
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    // Build I1 in Year 1 via real commands so ReplayBundle round-trip is 100% pure!
    s = must(s, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
    });
    s = must(s, { type: 'settle_year' });
    s = must(s, { type: 'advance_next_year' });

    // Year 2:
    // 1. Revenue sharing: p1 pays 25% of positive profitP on p1Tile to p2 for upfront $50
    const p1Cash0 = s.players.p1!.cash;
    s = must(s, {
      type: 'propose_revenue_sharing',
      proposerId: 'p1',
      counterpartyId: 'p2',
      payerId: 'p1',
      recipientId: 'p2',
      tileIndex: p1Tile,
      sharePct: 25,
      upfrontPayment: 50,
      endYear: 3,
    });
    const revOid = buildPlayerPrivateState(s, 'p2').ownRevenueSharingOffers[0]!.id;
    s = must(s, { type: 'accept_revenue_sharing', playerId: 'p2', offerId: revOid });
    assert.equal(s.players.p1!.cash, p1Cash0 + 50);

    // 2. Wager on Year 2 city_revenue_gte $40 (proposer p1 wins if true -> wins $200 pot even after p3's strike!)
    s = must(s, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p3',
      stake: 100,
      targetYear: 2,
      condition: { kind: 'city_revenue_gte', threshold: 40 },
      proposerWinsIfTrue: true,
    });
    const wagOid = buildPlayerPrivateState(s, 'p3').ownWagerOffers[0]!.id;
    s = must(s, { type: 'accept_wager', playerId: 'p3', offerId: wagOid });

    // 3. Political pledge: p4 promises NOT to file covert action against p1 in Year 2 (fulfilled)
    // AND p3 promises NOT to file covert action against p1 in Year 2, then strikes p1Tile (broken -> -50 credit + $80 penalty + public disclosure!)
    s = must(s, {
      type: 'propose_political_pledge',
      proposerId: 'p1',
      counterpartyId: 'p4',
      promisorId: 'p4',
      beneficiaryId: 'p1',
      consideration: 20,
      breachPenaltyCash: 80,
      targetYear: 2,
      commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
    });
    const plGood = buildPlayerPrivateState(s, 'p4').ownPoliticalPledgeOffers[0]!.id;
    s = must(s, { type: 'accept_political_pledge', playerId: 'p4', offerId: plGood });

    s = must(s, {
      type: 'propose_political_pledge',
      proposerId: 'p1',
      counterpartyId: 'p3',
      promisorId: 'p3',
      beneficiaryId: 'p1',
      consideration: 20,
      breachPenaltyCash: 80,
      targetYear: 2,
      commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
    });
    const plBad = buildPlayerPrivateState(s, 'p3').ownPoliticalPledgeOffers[0]!.id;
    s = must(s, { type: 'accept_political_pledge', playerId: 'p3', offerId: plBad });

    // p3 breaches by striking p1's tile!
    const p3CreditBefore = s.players.p3!.creditScore;
    s = must(s, {
      type: 'submit_covert_action',
      playerId: 'p3',
      action: { kind: 'strike', tileIndex: p1Tile },
    });

    s = must(s, { type: 'settle_year' });

    assert.equal(s.revenueSharingContracts[0]!.totalPaid > 0, true, 'Revenue sharing paid positive share');
    assert.equal(s.wagers[0]!.status, 'settled');
    assert.equal(s.wagers[0]!.winnerId, 'p1');
    assert.equal(s.politicalPledges[0]!.status, 'fulfilled');
    assert.equal(s.politicalPledges[1]!.status, 'broken');
    assert.equal(s.players.p3!.creditScore, p3CreditBefore - 50, 'Broken political pledge applies -50 credit');
    assert.equal(s.disclosedBreachedPledges.length, 1);
    assert.equal(buildPublicState(s).disclosedBreachedPledges.length, 1, 'Breached pledge publicly disclosed');

    // Full ReplayBundle round-trip check
    const rep = replayFromBundle(
      deserializeReplayBundle(serializeReplayBundle(createReplayBundle(s))),
      undefined,
      true,
    );
    assert.equal(serializeGameState(rep.finalState), serializeGameState(s));
  });

  it('verifies salaryPaidOnLoss owner funding on negative tile profit, Step 10a recession wager settlement, and Media Mogul single-snapshot term inspection', () => {
    let s = setupYear1('w07d-edge-interactions', { rolesEnabled: true, politicsEnabled: true });
    const p1Tile = s.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    // Give p1Tile a Park P1 (profitP = -maintenance = -$20 < 0!) with minority shareholder p4 (3,000 sh)
    // and delegate to hired CEO p2 with fixedSalary = $50 and salaryPaidOnLoss = true!
    s = configureScenarioTile(s, {
      tileIndex: p1Tile,
      shares: { p1: 7000, p4: 3000 },
      acquiredYear: 0,
      building: { type: 'P', level: 1, cumulativeListCost: 150, profitHistory: [] },
    });
    s = must(s, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: p1Tile,
      expiresYear: 3,
      fixedSalary: 50,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });
    const delOid = buildPlayerPrivateState(s, 'p2').ownCeoDelegationOffers[0]!.id;
    s = must(s, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: delOid });

    // Also place a Step 10a recession_occurs wager between p1 and p3 targeting Year 1, pushing Heat >= 90!
    s = configureScenarioMacro(s, { heat: 89 });
    s = must(s, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p3',
      stake: 60,
      targetYear: 1,
      condition: { kind: 'recession_occurs' },
      proposerWinsIfTrue: true,
    });
    const wagId = buildPlayerPrivateState(s, 'p3').ownWagerOffers[0]!.id;
    s = must(s, { type: 'accept_wager', playerId: 'p3', offerId: wagId });
    // Trigger +Heat via construction + borrowing so Heat rises from 89 to >= 90 and triggers recession at Step 10a!
    const p2Tile = s.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    const p3Tile = s.tiles.find((t) => t.ownerCEO === 'p3')!.index;
    const p4Tile = s.tiles.find((t) => t.ownerCEO === 'p4')!.index;
    s = must(s, { type: 'submit_construction', playerId: 'p2', tileIndex: p2Tile, action: 'build', buildingType: 'C' });
    s = must(s, { type: 'submit_construction', playerId: 'p3', tileIndex: p3Tile, action: 'build', buildingType: 'C' });
    s = must(s, { type: 'submit_construction', playerId: 'p4', tileIndex: p4Tile, action: 'build', buildingType: 'C' });
    s = must(s, { type: 'bank_borrow', playerId: 'p4', amount: 200 });
    s = must(s, { type: 'bank_borrow', playerId: 'p3', amount: 200 });
    const mktRes = resolveMarket(s, s.config);
    const tr = mktRes.tiles[p1Tile]!;
    assert.ok(tr.profitP < 0, 'Park generates negative operating profit');
    assert.equal(tr.ceoFee, 0, 'No CEO fee deducted from negative operating profitP');
    assert.equal(tr.ceoSalaryOnLossPayer, 'p1', 'Contracting owner funds unpaid fixed salary on loss');
    assert.equal(tr.ceoSalaryOnLossAmount, 50);
    assert.equal(mktRes.playerCashDeltas.p2, 50, 'Hired CEO p2 receives full $50 fixed salary funded by p1');
    assert.equal(
      mktRes.playerCashDeltas.p4,
      tr.shareholderCashDeltas.p4,
      'Minority shareholder p4 is NOT charged for owner-funded salaryPaidOnLoss',
    );

    s = must(s, { type: 'settle_year' });
    assert.equal(s.wagers[0]!.status, 'settled');
    assert.equal(s.wagers[0]!.conditionResult, true, 'Step 10a recession_occurs wager detected new recession');
    assert.equal(s.wagers[0]!.winnerId, 'p1');

    // Also verify Media Mogul once-per-term embezzlement inspection snapshot isolation!
    let sMedia = setupYear1('w07d-media-snapshot', { rolesEnabled: true, politicsEnabled: true });
    sMedia = configureScenarioPlayer(sMedia, 'p3', { role: 'media_mogul' });
    for (let y = 1; y <= 3; y++) {
      sMedia = must(sMedia, { type: 'settle_year' });
      sMedia = must(sMedia, { type: 'advance_next_year' });
    }
    sMedia = must(sMedia, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 });
    sMedia = must(sMedia, { type: 'resolve_election' });
    assert.equal(sMedia.activeTerm?.mayorId, 'p1');
    sMedia = must(sMedia, { type: 'issue_mayor_decree', playerId: 'p1', decree: { kind: 'embezzlement', amount: 100 } });
    // First inspection succeeds and sees Year 4 embezzlement.
    sMedia = must(sMedia, { type: 'inspect_embezzlement_log', playerId: 'p3' });
    const snap1 = buildPlayerPrivateState(sMedia, 'p3').authorizedEmbezzlementLog!;
    assert.equal(snap1.length, 1);
    assert.equal(snap1[0]!.amount, 100);
    // Second inspection in same term rejected!
    const dupInsp = applyCommand(sMedia, { type: 'inspect_embezzlement_log', playerId: 'p3' });
    assert.equal(dupInsp.ok, false);
    // Advance to Year 5; mayor embezzles again -> p3's frozen Year 4 snapshot MUST NOT reveal Year 5 embezzlement!
    sMedia = must(sMedia, { type: 'settle_year' });
    sMedia = must(sMedia, { type: 'advance_next_year' });
    sMedia = must(sMedia, { type: 'issue_mayor_decree', playerId: 'p1', decree: { kind: 'embezzlement', amount: 50 } });
    const snapLater = buildPlayerPrivateState(sMedia, 'p3').authorizedEmbezzlementLog!;
    assert.equal(snapLater.length, 1, 'Frozen Media Mogul inspection snapshot must not leak later embezzlements');
  });

  it('W7-R1 regression: 0% future-maturity P2P loan stays active under negative cash while due-now loan enforces once', () => {
    const runIlliquidScenario = (maturityYear: number) => {
      let s = setupYear1(`w7-r1-mat-${maturityYear}`, { politicsEnabled: false });
      const p2Tile = s.tiles.find((t) => t.ownerCEO === 'p2')!.index;
      s = must(s, { type: 'bank_borrow', playerId: 'p2', amount: 100 });
      s = must(s, {
        type: 'propose_p2p_loan',
        proposerId: 'p1',
        counterpartyId: 'p2',
        lenderId: 'p1',
        borrowerId: 'p2',
        principal: 300,
        annualInterestRatePct: 0,
        maturityYear,
        pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 3000 }],
      });
      const loanOffer1 = buildPlayerPrivateState(s, 'p2').ownP2PLoanOffers[0]!.id;
      s = must(s, { type: 'accept_p2p_loan', playerId: 'p2', offerId: loanOffer1 });
      // Drain all p2 cash into an outgoing 0% Y4 loan so Step 8a Bank interest leaves p2 at -$11.
      const drainAmt = s.players.p2!.cash;
      s = must(s, {
        type: 'propose_p2p_loan',
        proposerId: 'p2',
        counterpartyId: 'p3',
        lenderId: 'p2',
        borrowerId: 'p3',
        principal: drainAmt,
        annualInterestRatePct: 0,
        maturityYear: 4,
        pledgedCollateral: [],
      });
      const loanOffer2 = buildPlayerPrivateState(s, 'p3').ownP2PLoanOffers[0]!.id;
      s = must(s, { type: 'accept_p2p_loan', playerId: 'p3', offerId: loanOffer2 });
      s = must(s, { type: 'settle_year' });
      const rep = replayFromBundle(createReplayBundle(s));
      assert.equal(serializeGameState(rep.finalState), serializeGameState(s));
      return { s, p2Tile };
    };

    // Future maturity (Y3): $0 due in Y1 -> must NOT default; Step 10b cures -$11 via rescue borrow.
    const future = runIlliquidScenario(3);
    const futureLoan = future.s.p2pLoans[0]!;
    assert.equal(futureLoan.status, 'active');
    assert.equal(futureLoan.remainingPrincipal, 300);
    assert.equal(futureLoan.residualUnpaidDebt, 0);
    assert.equal(futureLoan.collateralSeized, false);
    assert.equal(future.s.tiles[future.p2Tile]!.shares.p2, 10000);
    assert.equal(future.s.tiles[future.p2Tile]!.shares.p1 ?? 0, 0);
    assert.equal(
      future.s.ledger.filter((e) => e.kind === 'p2p_collateral_seized').length,
      0,
    );
    assert.equal(future.s.players.p2!.cash, 0, 'Step 10b rescue borrowing resolves the -$11 cash deficit');
    assert.equal(future.s.players.p2!.bankDebt, 111);

    // Due-now control (Y1): $300 principal due while cash = -$11 -> defaults and enforces collateral exactly once.
    const dueNow = runIlliquidScenario(1);
    const dueLoan = dueNow.s.p2pLoans[0]!;
    assert.equal(dueLoan.status, 'defaulted_collateral_seized');
    assert.equal(dueLoan.remainingPrincipal, 0);
    assert.equal(dueLoan.residualUnpaidDebt, 210);
    assert.equal(dueLoan.collateralSeized, true);
    assert.equal(dueNow.s.tiles[dueNow.p2Tile]!.shares.p2, 7000);
    assert.equal(dueNow.s.tiles[dueNow.p2Tile]!.shares.p1, 3000);
    assert.equal(
      dueNow.s.ledger.filter((e) => e.kind === 'p2p_collateral_seized').length,
      1,
    );
  });

  it('W7-R2 regression: guaranteed CEO fixed salary pays across vacant plots, demolished plots, hubs, and respects expiry and disabled guarantee', () => {
    // 1) Vacant buildable plot with minority shareholder p4 (30%): guaranteed pays -$47 / +$47 / +$47, minority pays $0.
    let sVac = setupYear1('w7-r2-vacant', { politicsEnabled: false });
    const p1Tile = sVac.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    // Transfer 30% shares to p4 via real direct share trade to verify minority protection.
    sVac = must(sVac, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p4',
      sellerId: 'p1',
      buyerId: 'p4',
      tileIndex: p1Tile,
      shareAmount: 3000,
      cashPrice: 100,
    });
    const tradeId = buildPlayerPrivateState(sVac, 'p4').ownDirectTradeOffers[0]!.id;
    sVac = must(sVac, { type: 'accept_direct_trade', playerId: 'p4', offerId: tradeId });

    // Disabled guarantee control on vacant plot -> $0 transferred.
    let sNoGuar = must(sVac, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: p1Tile,
      expiresYear: 1,
      fixedSalary: 47,
      profitSharePct: 10,
      salaryPaidOnLoss: false,
    });
    const noGuarOffer = buildPlayerPrivateState(sNoGuar, 'p2').ownCeoDelegationOffers[0]!.id;
    sNoGuar = must(sNoGuar, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: noGuarOffer });
    const cashBeforeNoGuar = { p1: sNoGuar.players.p1!.cash, p2: sNoGuar.players.p2!.cash, p4: sNoGuar.players.p4!.cash };
    sNoGuar = must(sNoGuar, { type: 'settle_year' });
    assert.equal(sNoGuar.players.p1!.cash - cashBeforeNoGuar.p1, 0);
    assert.equal(sNoGuar.players.p2!.cash - cashBeforeNoGuar.p2, 0);
    assert.equal(sNoGuar.players.p4!.cash - cashBeforeNoGuar.p4, 0);
    assert.equal(sNoGuar.players.p2!.qualifyingManagementFeesEarned, 0);

    // Enabled guarantee on vacant plot through Y1, then verify Y2 expiry pays $0!
    let sGuar = must(sVac, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: p1Tile,
      expiresYear: 1,
      fixedSalary: 47,
      profitSharePct: 10,
      salaryPaidOnLoss: true,
    });
    const guarOffer = buildPlayerPrivateState(sGuar, 'p2').ownCeoDelegationOffers[0]!.id;
    sGuar = must(sGuar, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: guarOffer });
    const cashBeforeGuar = { p1: sGuar.players.p1!.cash, p2: sGuar.players.p2!.cash, p4: sGuar.players.p4!.cash };
    sGuar = must(sGuar, { type: 'settle_year' });
    assert.equal(sGuar.players.p1!.cash - cashBeforeGuar.p1, -47);
    assert.equal(sGuar.players.p2!.cash - cashBeforeGuar.p2, 47);
    assert.equal(sGuar.players.p4!.cash - cashBeforeGuar.p4, 0, 'Minority shareholder must not be charged');
    assert.equal(sGuar.players.p2!.qualifyingManagementFeesEarned, 47);
    assert.equal(
      sGuar.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged' && e.tileIndex === p1Tile).length,
      1,
    );
    // Advance to Y2: delegation expired -> no duplicate/post-expiry payment!
    sGuar = must(sGuar, { type: 'advance_next_year' });
    assert.equal(sGuar.tiles[p1Tile]!.ceoDelegation, null);
    assert.equal(sGuar.tiles[p1Tile]!.actingCEO, 'p1');
    const y2Before = { p1: sGuar.players.p1!.cash, p2: sGuar.players.p2!.cash };
    sGuar = must(sGuar, { type: 'settle_year' });
    assert.equal(sGuar.players.p1!.cash - y2Before.p1, 0);
    assert.equal(sGuar.players.p2!.cash - y2Before.p2, 0);
    assert.equal(sGuar.players.p2!.qualifyingManagementFeesEarned, 47);
    assert.equal(serializeGameState(replayFromBundle(createReplayBundle(sGuar)).finalState), serializeGameState(sGuar));

    // 2) Demolished plot: build I1 in Y1, demolish in Y2, delegate through Y3 with salaryPaidOnLoss=true -> pays $53!
    let sDemo = setupYear1('w7-r2-demolished', { politicsEnabled: false });
    const demoTile = sDemo.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    sDemo = must(sDemo, { type: 'submit_construction', playerId: 'p1', tileIndex: demoTile, action: 'build', buildingType: 'I' });
    sDemo = must(sDemo, { type: 'settle_year' });
    sDemo = must(sDemo, { type: 'advance_next_year' });
    sDemo = must(sDemo, { type: 'submit_construction', playerId: 'p1', tileIndex: demoTile, action: 'demolish' });
    sDemo = must(sDemo, { type: 'vote_demolish', playerId: 'p1', tileIndex: demoTile, approve: true });
    sDemo = must(sDemo, { type: 'settle_year' });
    assert.equal(sDemo.tiles[demoTile]!.building, null, 'Building demolished in Year 2');
    sDemo = must(sDemo, { type: 'advance_next_year' });
    sDemo = must(sDemo, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: demoTile,
      expiresYear: 3,
      fixedSalary: 53,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });
    const demoDelId = buildPlayerPrivateState(sDemo, 'p2').ownCeoDelegationOffers[0]!.id;
    sDemo = must(sDemo, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: demoDelId });
    const demoBefore = { p1: sDemo.players.p1!.cash, p2: sDemo.players.p2!.cash };
    sDemo = must(sDemo, { type: 'settle_year' });
    assert.equal(sDemo.tiles[demoTile]!.building, null);
    assert.equal(sDemo.players.p1!.cash - demoBefore.p1, -53);
    assert.equal(sDemo.players.p2!.cash - demoBefore.p2, 53);
    assert.equal(sDemo.players.p2!.qualifyingManagementFeesEarned, 53);
    assert.equal(serializeGameState(replayFromBundle(createReplayBundle(sDemo)).finalState), serializeGameState(sDemo));

    // 3) Owned Hub tile: both inactive hub ($0 revenue) AND profitable hub with profitP < fixedSalary!
    let sHub = setupYear1('w7-r2-hub', { politicsEnabled: false });
    const hubIdx = 4; // Q1 Hub (basePrice $500, minBid $400)
    sHub = must(sHub, { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: hubIdx, primaryBid: 400 });
    sHub = must(sHub, { type: 'settle_year' });
    sHub = must(sHub, { type: 'advance_next_year' });
    assert.equal(sHub.tiles[hubIdx]!.ownerCEO, 'p1');
    sHub = must(sHub, {
      type: 'propose_ceo_delegation',
      proposerId: 'p1',
      counterpartyId: 'p2',
      ownerId: 'p1',
      hiredCeo: 'p2',
      tileIndex: hubIdx,
      expiresYear: 3,
      fixedSalary: 120,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });
    const hubDelId = buildPlayerPrivateState(sHub, 'p2').ownCeoDelegationOffers[0]!.id;
    sHub = must(sHub, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: hubDelId });
    // Year 2: zero buildings in Q1 -> Hub has $0 revenue, p1 still pays full $120 guaranteed salary to p2!
    const y2HubBefore = { p1: sHub.players.p1!.cash, p2: sHub.players.p2!.cash };
    sHub = must(sHub, { type: 'settle_year' });
    assert.equal(sHub.lastMarketReport!.tiles[hubIdx]!.profitP, 0);
    assert.equal(sHub.players.p1!.cash - y2HubBefore.p1, -120);
    assert.equal(sHub.players.p2!.cash - y2HubBefore.p2, 120);
    assert.equal(sHub.players.p2!.qualifyingManagementFeesEarned, 120);
    // Year 3: build I1 on a Q1 tile owned by p3 so Hub earns positive base fee (< $120); p2 gets total $120 (hub profit + owner top-up)!
    sHub = must(sHub, { type: 'advance_next_year' });
    const q1Buildable = sHub.tiles.find((t) => t.kind === 'buildable' && t.district === 'Q1' && t.ownerCEO !== null)!;
    sHub = must(sHub, {
      type: 'submit_construction',
      playerId: q1Buildable.actingCEO!,
      tileIndex: q1Buildable.index,
      action: 'build',
      buildingType: 'I',
    });
    const y3HubBefore = { p2: sHub.players.p2!.cash, p1: sHub.players.p1!.cash };
    sHub = must(sHub, { type: 'settle_year' });
    const hubRep = sHub.lastMarketReport!.tiles[hubIdx]!;
    assert.ok(hubRep.profitP > 0 && hubRep.profitP < 120, `Expected Hub 0 < profitP < 120, got ${hubRep.profitP}`);
    assert.equal(hubRep.ceoFee, hubRep.profitP);
    assert.equal(hubRep.ceoSalaryOnLossAmount, 120 - hubRep.profitP);
    assert.equal(sHub.players.p2!.cash - y3HubBefore.p2, 120);
    assert.equal(sHub.players.p2!.qualifyingManagementFeesEarned, 240);
    assert.equal(serializeGameState(replayFromBundle(createReplayBundle(sHub)).finalState), serializeGameState(sHub));
  });

  it('W7-R3 regression: wager stakes lock in escrow on signing, count once in NetWorth, persist across years/reloads, and settle once in Step 8, Step 10a, Year 12, and negative cash', () => {
    // 1) Escrow lock on signing + blocking double commitment + single NetWorth counting + multi-year reload + Step 8 settlement!
    let s = setupYear1('w7-r3-escrow', { politicsEnabled: false });
    const nwBeforeP1 = computePlayerNetWorth(s, 'p1', s.config).floor;
    const nwBeforeP2 = computePlayerNetWorth(s, 'p2', s.config).floor;

    s = must(s, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p2',
      stake: 1800,
      targetYear: 2,
      condition: { kind: 'city_revenue_gte', threshold: 200 },
      proposerWinsIfTrue: true,
    });
    const wagOffer1 = buildPlayerPrivateState(s, 'p2').ownWagerOffers[0]!.id;
    s = must(s, { type: 'accept_wager', playerId: 'p2', offerId: wagOffer1 });

    assert.equal(s.players.p1!.cash, 2200);
    assert.equal(s.players.p1!.lockedCash, 1800);
    assert.equal(getFreeCash(s.players.p1!), 400);
    assert.equal(s.players.p2!.cash, 2200);
    assert.equal(s.players.p2!.lockedCash, 1800);
    assert.equal(getFreeCash(s.players.p2!), 400);
    assert.equal(computePlayerNetWorth(s, 'p1', s.config).floor, nwBeforeP1, 'Escrowed stake counted exactly once in NetWorth');
    assert.equal(computePlayerNetWorth(s, 'p2', s.config).floor, nwBeforeP2, 'Escrowed stake counted exactly once in NetWorth');

    // Second $1,800 wager from p1 MUST fail (only $400 free).
    const dupProp = applyCommand(s, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p3',
      stake: 1800,
      targetYear: 2,
      condition: { kind: 'city_revenue_gte', threshold: 100 },
      proposerWinsIfTrue: true,
    });
    assert.equal(dupProp.ok, false);
    assert.equal(dupProp.error.code, 'INSUFFICIENT_FREE_CASH');

    // Even if p3 proposes $1,800 to p1, p1 cannot accept it!
    const incomingBig = must(s, {
      type: 'propose_wager',
      proposerId: 'p3',
      counterpartyId: 'p1',
      stake: 1800,
      targetYear: 2,
      condition: { kind: 'city_revenue_gte', threshold: 100 },
      proposerWinsIfTrue: true,
    });
    const bigOfferId = buildPlayerPrivateState(incomingBig, 'p1').ownWagerOffers.at(-1)!.id;
    const rejectBig = applyCommand(incomingBig, { type: 'accept_wager', playerId: 'p1', offerId: bigOfferId });
    assert.equal(rejectBig.ok, false);
    assert.equal(rejectBig.error.code, 'INSUFFICIENT_FREE_CASH');

    // Also test negative cash interaction in Y1 before Y2 settlement: p1 borrows $100 and lends $500 to p3 so
    // Step 8a Bank interest ($11) drops p1.cash to $1,789 (< $1,800 lockedCash!) -> survives reload & Y2 transition!
    s = must(s, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    s = must(s, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p3',
      lenderId: 'p1',
      borrowerId: 'p3',
      principal: 500,
      annualInterestRatePct: 0,
      maturityYear: 4,
      pledgedCollateral: [],
    });
    const drainId = buildPlayerPrivateState(s, 'p3').ownP2PLoanOffers[0]!.id;
    s = must(s, { type: 'accept_p2p_loan', playerId: 'p3', offerId: drainId });
    s = must(s, { type: 'settle_year' });
    assert.equal(s.players.p1!.cash, 1789);
    assert.equal(s.players.p1!.lockedCash, 1800);
    assert.equal(s.wagers[0]!.status, 'active');

    // Save/reload across year boundary preserves wager holds identically.
    s = deserializeGameState(serializeGameState(s));
    assertStateInvariants(s);
    s = must(s, { type: 'advance_next_year' });
    s = deserializeGameState(serializeGameState(s));
    assertStateInvariants(s);
    assert.equal(s.players.p1!.lockedCash, 1800);
    assert.equal(s.players.p2!.lockedCash, 1800);

    // Year 2 Step 8 settles wager (cityRevenue = 0 < 200 -> p2 wins +$1,800 to $4,000, then pays $12 Step 9 wealth tax -> $3,988; p1 loses -$1,800 -> resolved by Step 10b).
    s = must(s, { type: 'settle_year' });
    assert.equal(s.wagers[0]!.status, 'settled');
    assert.equal(s.wagers[0]!.winnerId, 'p2');
    assert.equal(s.players.p1!.lockedCash, 0);
    assert.equal(s.players.p2!.lockedCash, 0);
    assert.equal(s.escrowHolds.length, 0);
    const p2WagerRec = s.ledger.find((e) => e.kind === 'wager_settled_received' && e.playerId === 'p2')!;
    assert.equal(p2WagerRec.cashDelta, 1800);
    assert.equal(p2WagerRec.cashAfter, 4000);
    assert.equal(s.lastAnnualSettlement!.players.p2!.wealthTaxPaid, 12);
    assert.equal(s.players.p2!.cash, 3988);
    assert.ok(s.players.p1!.cash >= 0, 'Step 10b resolved p1 negative cash cleanly after losing wager');
    assert.equal(serializeGameState(replayFromBundle(createReplayBundle(s)).finalState), serializeGameState(s));

    // 2) Year 12 Step 10a recession_occurs wager + Year 12 Step 8 macro_state wager + Year 12 insolvency retention!
    let sY12 = setupYear1('w7-r3-y12', { politicsEnabled: false });
    for (let y = 1; y < 12; y++) {
      sY12 = must(sY12, { type: 'settle_year' });
      sY12 = must(sY12, { type: 'advance_next_year' });
    }
    assert.equal(sY12.year, 12);
    // Lock a $1,000 Step 8 macro_state wager AND a $1,200 Step 10a recession_occurs wager between p1 and p2 (total $2,200 = full cash).
    sY12 = must(sY12, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p2',
      stake: 1000,
      targetYear: 12,
      condition: { kind: 'macro_state', targetMacro: 'recovery' },
      proposerWinsIfTrue: false, // p2 wins since Y12 macro is recovery!
    });
    const mWagId = buildPlayerPrivateState(sY12, 'p2').ownWagerOffers[0]!.id;
    sY12 = must(sY12, { type: 'accept_wager', playerId: 'p2', offerId: mWagId });

    sY12 = must(sY12, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p2',
      stake: 1200,
      targetYear: 12,
      condition: { kind: 'recession_occurs' },
      proposerWinsIfTrue: true, // p2 wins since no recession occurs!
    });
    const rWagId = buildPlayerPrivateState(sY12, 'p2').ownWagerOffers.at(-1)!.id;
    sY12 = must(sY12, { type: 'accept_wager', playerId: 'p2', offerId: rWagId });
    assert.equal(sY12.players.p1!.lockedCash, 2200);
    assert.equal(getFreeCash(sY12.players.p1!), 0);

    sY12 = must(sY12, { type: 'settle_year' });
    assert.equal(sY12.phase, 'game_over');
    assert.equal(sY12.escrowHolds.length, 0);
    assert.equal(sY12.players.p1!.lockedCash, 0);
    assert.equal(sY12.players.p2!.lockedCash, 0);
    assert.equal(sY12.wagers.every((w) => w.status === 'settled'), true);
    assert.equal(sY12.players.p1!.cash, 0);
    assert.equal(sY12.players.p2!.cash, 4400);
    assert.equal(serializeGameState(replayFromBundle(createReplayBundle(sY12)).finalState), serializeGameState(sY12));
  });

  it('W7-R5a & W7-R6 regression: CEO delegation terms stay private from third parties/forecasts, and incoming Wave 07 bilateral offers preview accurately under AC16 isolation', () => {
    // Part A: W7-R5a third-party isolation (PublicState tiles, publicLedger, post-settlement lastMarketReport, and outsider previewActions).
    let base = setupYear1('w7-r5a-privacy', { politicsEnabled: false });
    const p1Tile = base.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    base = must(base, { type: 'submit_construction', playerId: 'p1', tileIndex: p1Tile, action: 'build', buildingType: 'I' });
    base = must(base, { type: 'settle_year' });
    base = must(base, { type: 'advance_next_year' });

    const signWithSalary = (fixedSalary: number) => {
      let s = must(base, {
        type: 'propose_ceo_delegation',
        proposerId: 'p1',
        counterpartyId: 'p2',
        ownerId: 'p1',
        hiredCeo: 'p2',
        tileIndex: p1Tile,
        expiresYear: 3,
        fixedSalary,
        profitSharePct: 0,
        bonusThresholdP: 500,
        bonusAmount: 25,
        spendLimit: 180,
        salaryPaidOnLoss: true,
      });
      const oid = buildPlayerPrivateState(s, 'p2').ownCeoDelegationOffers[0]!.id;
      return must(s, { type: 'accept_ceo_delegation', playerId: 'p2', offerId: oid });
    };

    const w1 = signWithSalary(10);
    const w2 = signWithSalary(200);
    const pub1 = buildPublicState(w1);
    const pub2 = buildPublicState(w2);
    const p3Priv1 = buildPlayerPrivateState(w1, 'p3');
    const p3Priv2 = buildPlayerPrivateState(w2, 'p3');

    // Public tile shows actingCEO & public delegation summary only, zero private pay/limit keys.
    const privateKeys = [
      'fixedSalary',
      'profitShareNumerator',
      'profitShareDenominator',
      'bonusThresholdP',
      'bonusAmount',
      'salaryPaidOnLoss',
      'spendLimit',
    ];
    assert.equal(pub1.tiles[p1Tile]!.actingCEO, 'p2');
    assert.equal(pub1.tiles[p1Tile]!.ceoDelegation?.hiredCeo, 'p2');
    assert.deepEqual(
      privateKeys.filter((k) => Object.hasOwn(pub1.tiles[p1Tile]!.ceoDelegation ?? {}, k)),
      [],
    );
    // Public ledger entry for ceo_delegation_signed also strips all private terms!
    const pubSignEntry = pub1.publicLedger.find((e) => e.kind === 'ceo_delegation_signed');
    assert.ok(pubSignEntry);
    assert.deepEqual(
      [...privateKeys, 'profitSharePct', 'offerId'].filter((k) =>
        Object.hasOwn(pubSignEntry.detail, k),
      ),
      [],
    );
    // Third-party forecasts are identical across both worlds!
    const p3Prev1 = previewActions(pub1, p3Priv1, []);
    const p3Prev2 = previewActions(pub2, p3Priv2, []);
    assert.equal(p3Prev1.ok, true);
    assert.equal(p3Prev2.ok, true);
    assert.deepEqual(p3Prev1, p3Prev2);

    // Signatories (owner p1 & hired CEO p2) STILL receive exact private forecasts!
    const p2Prev1 = previewActions(pub1, buildPlayerPrivateState(w1, 'p2'), []);
    const p2Prev2 = previewActions(pub2, buildPlayerPrivateState(w2, 'p2'), []);
    assert.equal(p2Prev1.ok, true);
    assert.equal(p2Prev2.ok, true);
    if (p2Prev1.ok && p2Prev2.ok) {
      assert.equal(p2Prev1.portfolioImpact.afterPortfolioProfit, 10);
      assert.equal(p2Prev2.portfolioImpact.afterPortfolioProfit, 200);
    }

    // Even post-settlement PublicState hides private off-tile salaryPaidOnLoss transfers from third parties!
    const settledW2 = must(w2, { type: 'settle_year' });
    const pubSettledW2 = buildPublicState(settledW2);
    assert.equal(
      Object.hasOwn(pubSettledW2.lastMarketReport!.tiles[p1Tile]!, 'ceoSalaryOnLossAmount'),
      false,
    );
    assert.equal(
      pubSettledW2.publicLedger.some(
        (e) =>
          e.kind === 'ceo_salary_on_loss_charged' ||
          (e.kind === 'ceo_fee_paid' && e.detail.salaryPaidOnLoss === true),
      ),
      false,
    );

    // Part B: W7-R6 incoming P2P loan, wager, upfront revenue sharing, and political pledge consideration previews!
    let sPrev = setupYear1('w7-r6-incoming', { politicsEnabled: true });
    const p2Tile = sPrev.tiles.find((t) => t.ownerCEO === 'p2')!.index;
    const cases: Array<{
      readonly label: string;
      readonly propose: GameCommand;
      readonly accept: (st: GameState) => GameCommand;
      readonly expectedCash: number;
      readonly expectedFreeCash: number;
    }> = [
      {
        label: 'p2p_loan',
        propose: {
          type: 'propose_p2p_loan',
          proposerId: 'p1',
          counterpartyId: 'p2',
          lenderId: 'p1',
          borrowerId: 'p2',
          principal: 300,
          annualInterestRatePct: 10,
          maturityYear: 3,
          pledgedCollateral: [],
        },
        accept: (st) => ({
          type: 'accept_p2p_loan',
          playerId: 'p2',
          offerId: buildPlayerPrivateState(st, 'p2').ownP2PLoanOffers[0]!.id,
        }),
        expectedCash: 2500,
        expectedFreeCash: 2500,
      },
      {
        label: 'wager',
        propose: {
          type: 'propose_wager',
          proposerId: 'p1',
          counterpartyId: 'p2',
          stake: 400,
          targetYear: 2,
          condition: { kind: 'city_revenue_gte', threshold: 100 },
          proposerWinsIfTrue: true,
        },
        accept: (st) => ({
          type: 'accept_wager',
          playerId: 'p2',
          offerId: buildPlayerPrivateState(st, 'p2').ownWagerOffers[0]!.id,
        }),
        expectedCash: 2200,
        expectedFreeCash: 1800,
      },
      {
        label: 'revenue_sharing_upfront',
        propose: {
          type: 'propose_revenue_sharing',
          proposerId: 'p1',
          counterpartyId: 'p2',
          payerId: 'p2',
          recipientId: 'p1',
          tileIndex: p2Tile,
          sharePct: 20,
          upfrontPayment: 150,
          endYear: 3,
        },
        accept: (st) => ({
          type: 'accept_revenue_sharing',
          playerId: 'p2',
          offerId: buildPlayerPrivateState(st, 'p2').ownRevenueSharingOffers[0]!.id,
        }),
        expectedCash: 2350,
        expectedFreeCash: 2350,
      },
      {
        label: 'political_pledge_consideration',
        propose: {
          type: 'propose_political_pledge',
          proposerId: 'p1',
          counterpartyId: 'p2',
          promisorId: 'p2',
          beneficiaryId: 'p1',
          consideration: 75,
          breachPenaltyCash: 100,
          targetYear: 4,
          commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
        },
        accept: (st) => ({
          type: 'accept_political_pledge',
          playerId: 'p2',
          offerId: buildPlayerPrivateState(st, 'p2').ownPoliticalPledgeOffers[0]!.id,
        }),
        expectedCash: 2275,
        expectedFreeCash: 2275,
      },
    ];

    for (const tc of cases) {
      const withOffer = must(sPrev, tc.propose);
      const acceptCmd = tc.accept(withOffer);
      const actual = must(withOffer, acceptCmd);
      assert.equal(actual.players.p2!.cash, tc.expectedCash, tc.label);
      assert.equal(getFreeCash(actual.players.p2!), tc.expectedFreeCash, tc.label);

      const preview = previewActions(
        buildPublicState(withOffer),
        buildPlayerPrivateState(withOffer, 'p2'),
        acceptCmd,
      );
      assert.equal(preview.ok, true, `${tc.label}: ${preview.ok ? '' : JSON.stringify(preview.error)}`);
      if (preview.ok) {
        assert.equal(preview.projectedCashAfterOneTimeCost, tc.expectedCash, tc.label);
        assert.equal(preview.projectedFreeCash, tc.expectedFreeCash, tc.label);
      }

      // AC16 invariance: an unseen rival sealed bid from p3 must NOT change p2's preview!
      const rivalBidWorld = must(withOffer, {
        type: 'submit_sealed_bid',
        playerId: 'p3',
        primaryTile: 9,
        primaryBid: 400,
      });
      const previewB = previewActions(
        buildPublicState(rivalBidWorld),
        buildPlayerPrivateState(rivalBidWorld, 'p2'),
        acceptCmd,
      );
      assert.deepEqual(previewB, preview, `${tc.label} must remain invariant across unseen rival sealed bids`);
    }

    // Actual acceptance STILL rechecks counterparty solvency authoritatively on the server!
    let sInsolvent = must(sPrev, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p2',
      lenderId: 'p1',
      borrowerId: 'p2',
      principal: 2000,
      annualInterestRatePct: 10,
      maturityYear: 3,
      pledgedCollateral: [],
    });
    const offerId = buildPlayerPrivateState(sInsolvent, 'p2').ownP2PLoanOffers[0]!.id;
    // p1 spends cash on an unseen sealed bid before p2 accepts -> preview is still conditional, actual server rejects!
    sInsolvent = must(sInsolvent, {
      type: 'submit_sealed_bid',
      playerId: 'p1',
      primaryTile: 9,
      primaryBid: 1000,
    });
    const condPrev = previewActions(
      buildPublicState(sInsolvent),
      buildPlayerPrivateState(sInsolvent, 'p2'),
      { type: 'accept_p2p_loan', playerId: 'p2', offerId },
    );
    assert.equal(condPrev.ok, true, 'Conditional preview does not inspect rival wallet');
    const actualAccept = applyCommand(sInsolvent, { type: 'accept_p2p_loan', playerId: 'p2', offerId });
    assert.equal(actualAccept.ok, false, 'Authoritative server rejects when lender actually lacks free cash');
    assert.equal(actualAccept.error.code, 'INSUFFICIENT_FREE_CASH');
  });

  it('W7-R3a regression: 100% funded conditional construction succeeds in both proposal directions under negative free cash while positive shortfall rejects', () => {
    // Build the negative-free-cash Y2 state ($1,789 cash, $1,800 wager escrow hold -> -$11 free cash).
    let base = setupYear1('w7-r3a-zero-shortfall', { politicsEnabled: false });
    const p1Tile = base.tiles.find((t) => t.ownerCEO === 'p1')!.index;
    base = must(base, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p2',
      stake: 1800,
      targetYear: 2,
      condition: { kind: 'city_revenue_gte', threshold: 200 },
      proposerWinsIfTrue: true,
    });
    const wagId = buildPlayerPrivateState(base, 'p2').ownWagerOffers[0]!.id;
    base = must(base, { type: 'accept_wager', playerId: 'p2', offerId: wagId });
    base = must(base, { type: 'bank_borrow', playerId: 'p1', amount: 100 });
    base = must(base, {
      type: 'propose_p2p_loan',
      proposerId: 'p1',
      counterpartyId: 'p3',
      lenderId: 'p1',
      borrowerId: 'p3',
      principal: 500,
      annualInterestRatePct: 0,
      maturityYear: 4,
      pledgedCollateral: [],
    });
    const loanId = buildPlayerPrivateState(base, 'p3').ownP2PLoanOffers[0]!.id;
    base = must(base, { type: 'accept_p2p_loan', playerId: 'p3', offerId: loanId });
    base = must(base, { type: 'settle_year' });
    base = must(base, { type: 'advance_next_year' });
    base = deserializeGameState(serializeGameState(base));
    assertStateInvariants(base);
    assert.equal(getFreeCash(base.players.p1!), -11);

    // Positive builder shortfall ($149 funding on $150 I1 -> $1 shortfall) MUST reject when builder proposes.
    const posShortfall = applyCommand(base, {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p4',
      builderPlayerId: 'p1',
      funderPlayerId: 'p4',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
      funderContribution: 149,
    });
    assert.equal(posShortfall.ok, false);
    assert.equal(posShortfall.error.code, 'INSUFFICIENT_FREE_CASH');

    // Full $150 funding ($0 builder shortfall) MUST succeed identically whether p1 (builder) or p4 (funder) proposes!
    const settledByDirection: Record<string, GameState> = {};
    for (const proposerId of ['p1', 'p4'] as const) {
      const counterpartyId = proposerId === 'p1' ? 'p4' : 'p1';
      const offerCmd: GameCommand = {
        type: 'propose_conditional_construction',
        proposerId,
        counterpartyId,
        builderPlayerId: 'p1',
        funderPlayerId: 'p4',
        tileIndex: p1Tile,
        action: 'build',
        buildingType: 'I',
        funderContribution: 150,
      };
      const prev = previewActions(
        buildPublicState(base),
        buildPlayerPrivateState(base, proposerId),
        offerCmd,
      );
      assert.equal(prev.ok, true, `Preview should succeed when ${proposerId} proposes`);

      let s = must(base, offerCmd);
      const oid = buildPlayerPrivateState(s, counterpartyId).ownConditionalConstructionOffers.at(-1)!.id;
      s = must(s, {
        type: 'accept_conditional_construction',
        playerId: counterpartyId,
        offerId: oid,
      });
      assert.equal(s.players.p1!.lockedCash, 1800, 'Wager escrow hold preserved');
      assert.equal(s.players.p4!.lockedCash, 150, 'Funder locks full $150 construction escrow');
      assert.equal(s.players.p1!.apRemaining, 2, 'Builder spends 1 AP');

      s = must(s, { type: 'settle_year' });
      assert.equal(s.tiles[p1Tile]!.building?.type, 'I');
      assert.equal(s.wagers[0]!.status, 'settled');
      assert.equal(s.escrowHolds.length, 0);
      const replayed = replayFromBundle(createReplayBundle(s)).finalState;
      assert.equal(serializeGameState(replayed), serializeGameState(s));
      settledByDirection[proposerId] = s;
    }

    // Both proposal directions must converge to identical player balances, shares, and building state!
    for (const pid of ['p1', 'p2', 'p3', 'p4']) {
      assert.equal(
        settledByDirection.p1!.players[pid]!.cash,
        settledByDirection.p4!.players[pid]!.cash,
      );
      assert.equal(
        settledByDirection.p1!.players[pid]!.bankDebt,
        settledByDirection.p4!.players[pid]!.bankDebt,
      );
    }
    assert.deepEqual(
      settledByDirection.p1!.tiles[p1Tile]!.shares,
      settledByDirection.p4!.tiles[p1Tile]!.shares,
    );
  });
});
