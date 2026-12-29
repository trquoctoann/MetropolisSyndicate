import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave07Config,
  buildWave08Config,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getBankLiquidationLots,
  getCurrentDraftPlayer,
  getPlayerShares,
  previewActions,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameConfig,
  type GameState,
} from '../engine/index.ts';

const FOUR_PLAYERS = [
  { id: 'p1', name: 'Alice' },
  { id: 'p2', name: 'Bob' },
  { id: 'p3', name: 'Clara' },
  { id: 'p4', name: 'Devon' },
] as const;

function exec(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  assert.ok(res.ok, `Expected ${cmd.type} to succeed, got ${res.ok ? '' : JSON.stringify(res.error)}`);
  assertStateInvariants(res.state);
  return res.state;
}

function startYear1(config: GameConfig, seed = 'w8-option-a'): GameState {
  let state = createGame({ seed, config, players: FOUR_PLAYERS });
  for (const tileIndex of [1, 2, 5, 6]) {
    const active = getCurrentDraftPlayer(state);
    assert.ok(active !== null);
    state = exec(state, { type: 'year0_draft_land', playerId: active, tileIndex });
  }
  assert.equal(state.year, 1);
  assert.equal(state.phase, 'phase2_negotiation');
  return state;
}

function ownedTileOf(state: GameState, playerId: string): number {
  const tile = state.tiles.find((t) => t.ownerCEO === playerId);
  assert.ok(tile !== undefined, `Expected ${playerId} to own a tile`);
  return tile.index;
}

function delegateTile(
  state: GameState,
  ownerId: string,
  hiredCeo: string,
  tileIndex: number,
  overrides?: {
    readonly expiresYear?: number;
    readonly fixedSalary?: number;
    readonly profitSharePct?: number;
    readonly bonusThresholdP?: number;
    readonly bonusAmount?: number;
    readonly spendLimit?: number;
    readonly salaryPaidOnLoss?: boolean;
  },
): GameState {
  const proposed = exec(state, {
    type: 'propose_ceo_delegation',
    proposerId: ownerId,
    counterpartyId: hiredCeo,
    ownerId,
    hiredCeo,
    tileIndex,
    expiresYear: overrides?.expiresYear ?? 5,
    fixedSalary: overrides?.fixedSalary ?? 120,
    profitSharePct: overrides?.profitSharePct ?? 20,
    ...(overrides?.bonusThresholdP !== undefined ? { bonusThresholdP: overrides.bonusThresholdP } : {}),
    ...(overrides?.bonusAmount !== undefined ? { bonusAmount: overrides.bonusAmount } : {}),
    ...(overrides?.spendLimit !== undefined ? { spendLimit: overrides.spendLimit } : {}),
    salaryPaidOnLoss: overrides?.salaryPaidOnLoss ?? true,
  });
  const offerId = proposed.ceoDelegationOffers.at(-1)!.id;
  return exec(proposed, {
    type: 'accept_ceo_delegation',
    playerId: hiredCeo,
    offerId,
  });
}

function tradeShares(
  state: GameState,
  sellerId: string,
  buyerId: string,
  tileIndex: number,
  shareAmount: number,
  cashPrice: number,
): GameState {
  const proposed = exec(state, {
    type: 'propose_direct_trade',
    proposerId: sellerId,
    counterpartyId: buyerId,
    sellerId,
    buyerId,
    tileIndex,
    shareAmount,
    cashPrice,
  });
  const offerId = proposed.directTradeOffers.at(-1)!.id;
  return exec(proposed, {
    type: 'accept_direct_trade',
    playerId: buyerId,
    offerId,
  });
}

function verifyExactReplay(state: GameState): void {
  const bundle = createReplayBundle(state);
  const roundTripped = deserializeReplayBundle(serializeReplayBundle(bundle));
  const replayed = replayFromBundle(roundTripped, undefined, true);
  assert.equal(serializeGameState(replayed.finalState), serializeGameState(state));
}

describe('Wave 08 Option A: Automatic CEO Delegation Termination on ownerCEO Change', () => {
  it('Rules 1, 2, 4, 6, 7: preserves delegation on minority transfer, auto-terminates on direct_trade control flip, refunds displaced orders, cancels future guarantees, and sanitizes ledger/notifications', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let state = startYear1(cfg, 'w8-direct-trade');
    const tileIndex = ownedTileOf(state, 'p1');

    // Build a standing R1 in Year 1 so Year 2 allows both an ordinary upgrade order AND covert security on tileIndex.
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex,
      action: 'build',
      buildingType: 'P',
    });
    state = exec(state, { type: 'settle_year' });
    state = exec(state, { type: 'advance_next_year' });

    // Delegate p1's developed Park (negative profit every year!) to p2 with guaranteed salary on loss and private bonus terms.
    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      expiresYear: 6,
      fixedSalary: 120,
      profitSharePct: 20,
      bonusThresholdP: 100,
      bonusAmount: 55,
      spendLimit: 400,
      salaryPaidOnLoss: true,
    });
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p2');
    assert.ok(state.tiles[tileIndex]!.ceoDelegation !== null);

    // Rule 2: Partial transfer (< 40% of totalShares) keeps ownerCEO === p1 -> delegation MUST survive.
    const y2TotalShares = state.tiles[tileIndex]!.totalShares;
    const minorityBatch = Math.floor(y2TotalShares * 0.35);
    state = tradeShares(state, 'p1', 'p3', tileIndex, minorityBatch, 100);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p1');
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p2');
    assert.ok(state.tiles[tileIndex]!.ceoDelegation !== null);
    assert.equal(
      state.ledger.filter((e) => e.kind === 'ceo_delegation_terminated').length,
      0,
    );

    // Rule 6 setup: Hired CEO p2 queues both an ordinary P1->P2 upgrade ($150, 1 AP) and covert security ($150, 1 AP).
    const p2ApBeforeOrders = state.players.p2!.apRemaining;
    const p2CashBeforeOrders = state.players.p2!.cash;
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex,
      action: 'upgrade',
    });
    state = exec(state, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'security', tileIndex },
    });
    assert.equal(state.players.p2!.apRemaining, p2ApBeforeOrders - 2);
    assert.equal(state.players.p2!.lockedCash, 300);

    // Preview for p3 accepting the control-flipping trade mirrors Option A without leaking private pay terms.
    const flipBatch = Math.floor(y2TotalShares / 2) + 1 - minorityBatch;
    const offerState = exec(state, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p3',
      sellerId: 'p1',
      buyerId: 'p3',
      tileIndex,
      shareAmount: flipBatch,
      cashPrice: 80,
    });
    const offerId = offerState.directTradeOffers.at(-1)!.id;
    const preview = previewActions(
      buildPublicState(offerState),
      buildPlayerPrivateState(offerState, 'p3'),
      { type: 'accept_direct_trade', playerId: 'p3', offerId },
    );
    assert.equal(preview.ok, true);
    if (preview.ok) {
      const change = preview.projectedOwnershipChanges.find((c) => c.tileIndex === tileIndex);
      assert.ok(change);
      assert.equal(change.ownerCeoBefore, 'p1');
      assert.equal(change.ownerCeoAfter, 'p3');
    }

    // Rule 1: Second transfer gives p3 6,000 vs p1 4,000 -> ownerCEO changes p1 -> p3!
    state = exec(offerState, {
      type: 'accept_direct_trade',
      playerId: 'p3',
      offerId,
    });

    const tile = state.tiles[tileIndex]!;
    assert.equal(tile.ownerCEO, 'p3');
    assert.equal(tile.actingCEO, 'p3');
    assert.equal(tile.ceoDelegation, null);

    // Rule 6: Displaced hired CEO p2 gets full AP (+2) and escrow ($350) refunded immediately!
    assert.equal(state.players.p2!.apRemaining, p2ApBeforeOrders);
    assert.equal(state.players.p2!.lockedCash, 0);
    assert.equal(state.players.p2!.cash, p2CashBeforeOrders);
    assert.equal(state.constructionOrders.at(-1)!.status, 'cancelled_ceo_change');
    assert.equal(state.covertOrders.at(-1)!.status, 'cancelled_ceo_change');

    // Rule 7: Ledger records reason/cause and omits private contract terms from PublicState & notifications.
    const termEntries = state.ledger.filter((e) => e.kind === 'ceo_delegation_terminated');
    assert.equal(termEntries.length, 1);
    assert.equal(termEntries[0]!.detail.reason, 'owner_ceo_changed');
    assert.equal(termEntries[0]!.detail.cause, 'direct_trade');
    assert.equal(termEntries[0]!.detail.previousOwnerCEO, 'p1');
    assert.equal(termEntries[0]!.detail.nextOwnerCEO, 'p3');
    assert.equal(termEntries[0]!.detail.previousHiredCeo, 'p2');
    assert.equal(termEntries[0]!.detail.buildContractLockPreserved, false);

    const pub = buildPublicState(state);
    const pubTerm = pub.publicLedger.find((e) => e.kind === 'ceo_delegation_terminated');
    assert.ok(pubTerm);
    const pubJson = JSON.stringify(pubTerm);
    for (const secretKey of ['fixedSalary', 'bonusAmount', 'spendLimit', 'salaryPaidOnLoss', 'profitSharePct']) {
      assert.equal(pubJson.includes(secretKey), false, `Public ledger must not contain ${secretKey}`);
    }

    const p1Priv = buildPlayerPrivateState(state, 'p1');
    const p2Priv = buildPlayerPrivateState(state, 'p2');
    const p3Priv = buildPlayerPrivateState(state, 'p3');
    const p4Priv = buildPlayerPrivateState(state, 'p4');

    assert.equal(p1Priv.ownDelegationNotifications.length, 1);
    assert.deepEqual(p1Priv.ownDelegationNotifications[0]!.viewerRoles, ['former_owner']);
    assert.equal(p2Priv.ownDelegationNotifications.length, 1);
    assert.deepEqual(p2Priv.ownDelegationNotifications[0]!.viewerRoles, ['former_hired_ceo']);
    assert.equal(p3Priv.ownDelegationNotifications.length, 1);
    assert.deepEqual(p3Priv.ownDelegationNotifications[0]!.viewerRoles, ['new_owner']);
    assert.equal(p4Priv.ownDelegationNotifications.length, 0);
    assert.equal(JSON.stringify(p3Priv.ownDelegationNotifications).includes('120'), false);

    // Rule 4: Settle Year 2 on the loss-making Park -> neither former owner p1 nor new owner p3 pays guaranteed salary.
    const p2CashBeforeSettle = state.players.p2!.cash;
    state = exec(state, { type: 'settle_year' });
    assert.equal(
      state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length,
      0,
    );
    // p2 holds 0 shares on the Park and delegation ended -> p2 receives $0 salary guarantee!
    assert.equal(state.players.p2!.cash, p2CashBeforeSettle);

    verifyExactReplay(state);
  });

  it('Rule 1 & 6 edge case: when the hired CEO acquires ownerCEO control, delegation terminates without cancelling their own orders', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let state = startYear1(cfg, 'w8-hired-buys-control');
    const tileIndex = ownedTileOf(state, 'p1');

    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      fixedSalary: 95,
      salaryPaidOnLoss: true,
    });
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex,
      action: 'build',
      buildingType: 'P',
    });

    // Hired CEO p2 buys 6,000 shares from p1 -> becomes ownerCEO.
    state = tradeShares(state, 'p1', 'p2', tileIndex, 6000, 150);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p2');
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p2');
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);
    // p2 remained actingCEO, so p2's own pending build order is NOT cancelled!
    assert.equal(state.constructionOrders.at(-1)!.status, 'pending');

    const p2Notice = buildPlayerPrivateState(state, 'p2').ownDelegationNotifications[0]!;
    assert.deepEqual(p2Notice.viewerRoles, ['new_owner', 'former_hired_ceo']);

    state = exec(state, { type: 'settle_year' });
    assert.equal(state.tiles[tileIndex]!.building?.type, 'P');
    assert.equal(
      state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length,
      0,
    );
    verifyExactReplay(state);
  });

  it('Rule 3: preserves escrow-backed buildContractLockedUntilStep2 through Step 2, then restores actingCEO to new ownerCEO', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let state = startYear1(cfg, 'w8-contract-lock');
    const tileIndex = ownedTileOf(state, 'p1');

    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      fixedSalary: 110,
      salaryPaidOnLoss: true,
      spendLimit: 300,
    });

    // Hired CEO p2 signs a conditional construction contract funded by p4 ($200 R1 build).
    state = exec(state, {
      type: 'propose_conditional_construction',
      proposerId: 'p2',
      counterpartyId: 'p4',
      tileIndex,
      builderPlayerId: 'p2',
      funderPlayerId: 'p4',
      action: 'build',
      buildingType: 'R',
      funderContribution: 200,
    });
    const contractOfferId = state.conditionalConstructionOffers.at(-1)!.id;
    state = exec(state, {
      type: 'accept_conditional_construction',
      playerId: 'p4',
      offerId: contractOfferId,
    });
    assert.equal(state.tiles[tileIndex]!.buildContractLockedUntilStep2, true);
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p2');

    // Now p1 sells 7,000 shares to p3 -> ownerCEO flips p1 -> p3 while build contract is locked!
    state = tradeShares(state, 'p1', 'p3', tileIndex, 7000, 120);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p3');
    // Delegation auto-terminates, but buildContractLockedUntilStep2 preserves p2 as actingCEO through Step 2!
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);
    assert.equal(state.tiles[tileIndex]!.buildContractLockedUntilStep2, true);
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p2');

    const notice = buildPlayerPrivateState(state, 'p3').ownDelegationNotifications[0]!;
    assert.equal(notice.buildContractLockPreserved, true);
    assert.equal(notice.restoredActingCeo, 'p2');

    // Settle Year 1: contract build executes in Step 2, lock clears, actingCEO restores to ownerCEO (p3).
    state = exec(state, { type: 'settle_year' });
    assert.equal(state.tiles[tileIndex]!.building?.type, 'R');
    assert.equal(state.tiles[tileIndex]!.buildContractLockedUntilStep2, false);
    assert.equal(state.tiles[tileIndex]!.actingCEO, state.tiles[tileIndex]!.ownerCEO);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p3');
    assert.equal(
      state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length,
      0,
    );
    verifyExactReplay(state);
  });

  it('Rule 1 & 6: auto-terminates delegation on Step 2 construction dilution and refunds displaced hired CEO security order', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let state = startYear1(cfg, 'w8-dilution');
    const tileIndex = ownedTileOf(state, 'p1');

    // Build C1 in Year 1 so Year 2 allows both a standing-building covert security order AND a large C1->C2 upgrade dilution!
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex,
      action: 'build',
      buildingType: 'C',
    });
    state = exec(state, { type: 'settle_year' });
    state = exec(state, { type: 'advance_next_year' });

    // Give p3 just under 50% of totalShares (p1 stays ownerCEO), then p1 delegates to p2.
    const dilTotalShares = state.tiles[tileIndex]!.totalShares;
    const p3StartShares = Math.floor(dilTotalShares / 2) - 200;
    state = tradeShares(state, 'p1', 'p3', tileIndex, p3StartShares, 100);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p1');
    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      fixedSalary: 85,
      salaryPaidOnLoss: true,
      spendLimit: 500,
    });

    // p1 opts out of passive auto-funding; p3 approves explicit co-investment for C1->C2 ($200) to overtake control via dilution.
    state = exec(state, { type: 'set_auto_fund_limit', playerId: 'p1', limit: 0 });
    state = exec(state, { type: 'set_auto_fund_limit', playerId: 'p3', limit: 0 });
    state = exec(state, {
      type: 'approve_co_investment',
      playerId: 'p3',
      orderingPlayerId: 'p2',
      tileIndex,
      action: 'upgrade',
      maxContribution: 200,
    });

    // Hired CEO p2 also queues a covert security order ($150 + 1 AP) on tileIndex.
    state = exec(state, {
      type: 'submit_covert_action',
      playerId: 'p2',
      action: { kind: 'security', tileIndex },
    });
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex,
      action: 'upgrade',
      coInvestors: [{ playerId: 'p3', maxContribution: 200 }],
    });
    assert.equal(state.players.p2!.lockedCash, 150);

    // Resolve through Step 2 construction -> p3 receives minted shares and overtakes p1 as ownerCEO!
    state = exec(state, { type: 'resolve_auction' });
    state = exec(state, { type: 'resolve_construction' });

    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p3');
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p3');

    // p2's displaced covert security order was immediately cancelled at Step 2 with AP and $150 escrow returned!
    assert.equal(state.covertOrders.at(-1)!.status, 'cancelled_ceo_change');
    assert.equal(state.players.p2!.lockedCash, 0);

    const termEntry = state.ledger.find((e) => e.kind === 'ceo_delegation_terminated');
    assert.ok(termEntry);
    assert.equal(termEntry.detail.reason, 'owner_ceo_changed');
    assert.equal(termEntry.detail.cause, 'construction_dilution');

    // Finish Year 1 -> zero guaranteed salary paid.
    state = exec(state, { type: 'resolve_covert' });
    state = exec(state, { type: 'resolve_market' });
    state = exec(state, { type: 'resolve_year_end' });
    assert.equal(
      state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length,
      0,
    );
    verifyExactReplay(state);
  });

  it('Rule 1, 4, 5: auto-terminates delegation on Step 8b P2P foreclosure while preserving Year 1 already-settled Step 7 salary', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let state = startYear1(cfg, 'w8-p2p-foreclosure');
    const tileIndex = ownedTileOf(state, 'p1');

    // Delegate vacant tile for Y1-Y4 with $100 guaranteed salary on loss.
    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      expiresYear: 4,
      fixedSalary: 100,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });

    // p1 borrows $300 from p3 maturing in Year 1, pledging 6,000 shares of tileIndex.
    state = exec(state, {
      type: 'propose_p2p_loan',
      proposerId: 'p3',
      counterpartyId: 'p1',
      lenderId: 'p3',
      borrowerId: 'p1',
      principal: 300,
      annualInterestRatePct: 10,
      maturityYear: 1,
      pledgedCollateral: [{ tileIndex, shareAmount: 6000 }],
    });
    const loanOfferId = state.p2pLoanOffers.at(-1)!.id;
    state = exec(state, { type: 'accept_p2p_loan', playerId: 'p1', offerId: loanOfferId });

    // Drain p1's cash via a direct trade with p4 so p1 cannot repay the $330 Year 1 P2P loan in Step 8.
    const p4Tile = ownedTileOf(state, 'p4');
    const drainAmount = state.players.p1!.cash - 120; // Leaves $120 -> Step 7 pays $100 salary -> $20 left < $330 loan!
    state = tradeShares(state, 'p4', 'p1', p4Tile, 1000, drainAmount);
    assert.equal(state.players.p1!.cash, 120);

    const p2CashBeforeY1 = state.players.p2!.cash;

    // Settle Year 1: Step 7 pays p2's $100 Year 1 salary guarantee BEFORE Step 8b forecloses 6,000 shares to p3!
    state = exec(state, { type: 'settle_year' });

    // Rule 5: Year 1 settled Step 7 salary ($100) was NOT retroactively reversed!
    assert.equal(state.players.p2!.cash, p2CashBeforeY1 + 100);
    assert.equal(state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length, 1);

    // Rule 1 & 3: Step 8b foreclosure transferred 6,000 shares -> p3 became ownerCEO -> delegation auto-terminated!
    assert.equal(getPlayerShares(state.tiles[tileIndex]!, 'p3'), 6000);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p3');
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p3');
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);

    const termEntry = state.ledger.find((e) => e.kind === 'ceo_delegation_terminated');
    assert.ok(termEntry);
    assert.equal(termEntry.detail.reason, 'owner_ceo_changed');
    assert.equal(termEntry.detail.cause, 'p2p_foreclosure');

    // Rule 4: Advance to Year 2 and settle -> zero future salary obligation for p1 or p3!
    state = exec(state, { type: 'advance_next_year' });
    const p2CashBeforeY2 = state.players.p2!.cash;
    state = exec(state, { type: 'settle_year' });
    assert.equal(state.players.p2!.cash, p2CashBeforeY2);
    assert.equal(state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length, 1);

    verifyExactReplay(state);
  });

  it('Rule 1, 4, 5, 6: auto-terminates delegation on Step 10b.2 liquidation (both minority takeover and 100% Bank takeover) and on Bank liquidation auction', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });

    // Subcase A: Step 10b.2 liquidation where minority shareholder p3 becomes ownerCEO, then Bank lot auction flips control to p4.
    let state = startYear1(cfg, 'w8-liq-minority');
    const tileIndex = ownedTileOf(state, 'p1');

    // Give p3 4,000 shares (p1 keeps 6,000 -> ownerCEO). Delegate to p2 with $90 guaranteed salary.
    state = tradeShares(state, 'p1', 'p3', tileIndex, 4000, 100);
    state = delegateTile(state, 'p1', 'p2', tileIndex, {
      expiresYear: 5,
      fixedSalary: 90,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });

    // Put p1 into Year 1 insolvency: borrow $120 from Bank, then transfer all cash to p4 so Step 7 + Step 8 interest pushes cash < 0
    // even beyond rescue borrowing, triggering Step 10b.2 forced liquidation of p1's 6,000 shares!
    state = exec(state, { type: 'bank_borrow', playerId: 'p1', amount: 120 });
    const p4Tile = ownedTileOf(state, 'p4');
    // Build a C1 on tileIndex? No, keep vacant: drain all cash from p1 to p4, leaving $0 cash -> Step 7 charges $90 salary + Step 8 charges Bank interest!
    // Use an extra wager loss of $200 to exceed max rescue borrowing so 10b.2 liquidates p1's 6,000 shares.
    const cashDrain = state.players.p1!.cash - 400;
    state = tradeShares(state, 'p4', 'p1', p4Tile, 100, cashDrain);
    // p1 signs a losing wager ($400 stake) with p4 on city_revenue_gte $999,999 (proposerWinsIfTrue = true -> p1 loses $400).
    state = exec(state, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p4',
      stake: 400,
      targetYear: 1,
      condition: { kind: 'city_revenue_gte', threshold: 999_999 },
      proposerWinsIfTrue: true,
    });
    state = exec(state, {
      type: 'accept_wager',
      playerId: 'p4',
      offerId: state.wagerOffers.at(-1)!.id,
    });
    // Also give p1 a small unpledged stake on p4Tile (100 shares -> liquidated first) and 6,000 on tileIndex!
    // Wait: make sure deficit after rescue exceeds proceeds of 100 shares on p4Tile (~$1) + rescue capacity!
    // Borrow max remaining bank debt so rescue capacity is $0!
    // First release nothing — borrow up to MaxDebt before Step 8:
    const p1MaxDebt = Math.floor(
      (state.tiles[tileIndex]!.basePrice * (20 + state.tiles[tileIndex]!.attraction)) / 20 * 0.6 * 0.5,
    );
    if (p1MaxDebt > state.players.p1!.bankDebt) {
      const extraBorrow = p1MaxDebt - state.players.p1!.bankDebt;
      state = exec(state, { type: 'bank_borrow', playerId: 'p1', amount: extraBorrow });
      // Transfer that borrowed cash away via a $extraBorrow trade for 100 more shares of p4Tile so p1 has $0 freeCash!
      state = tradeShares(state, 'p4', 'p1', p4Tile, 100, extraBorrow);
    }

    const p2CashBefore = state.players.p2!.cash;
    state = exec(state, { type: 'settle_year' });

    // Rule 5: Year 1 Step 7 guaranteed salary ($90) stayed paid to p2!
    assert.equal(state.players.p2!.cash, p2CashBefore + 90);
    // Step 10b.2 liquidated p1's 6,000 shares on tileIndex to Bank -> p3 (4,000) became ownerCEO!
    assert.equal(state.tiles[tileIndex]!.bankShares, 6000);
    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p3');
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p3');
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);

    const step10bTerm = state.ledger.find(
      (e) => e.kind === 'ceo_delegation_terminated' && e.detail.cause === 'step10b_liquidation',
    );
    assert.ok(step10bTerm, 'Expected ceo_delegation_terminated with cause step10b_liquidation');
    assert.equal(step10bTerm.detail.previousOwnerCEO, 'p1');
    assert.equal(step10bTerm.detail.nextOwnerCEO, 'p3');

    // Now advance to Year 2: p3 (4,000 shares, ownerCEO) delegates tileIndex to p2, and p2 submits an ordinary build order.
    state = exec(state, { type: 'advance_next_year' });
    state = delegateTile(state, 'p3', 'p2', tileIndex, {
      expiresYear: 5,
      fixedSalary: 75,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });
    const p2ApBeforeY2Order = state.players.p2!.apRemaining;
    state = exec(state, {
      type: 'submit_construction',
      playerId: 'p2',
      tileIndex,
      action: 'build',
      buildingType: 'P',
    });
    assert.equal(state.players.p2!.apRemaining, p2ApBeforeY2Order - 1);

    // Bank liquidation auction: p4 bids on the 6,000 bankShares lot on tileIndex and wins -> ownerCEO changes p3 -> p4!
    const bankLot = getBankLiquidationLots(state).find((l) => l.tileIndex === tileIndex);
    assert.ok(bankLot, 'Expected open Bank liquidation lot on tileIndex');
    state = exec(state, {
      type: 'submit_liquidation_bid',
      playerId: 'p4',
      tileIndex,
      lotId: bankLot.lotId,
      bidAmount: Math.max(300, bankLot.auctionFloor),
    });
    state = exec(state, { type: 'close_liquidation_auctions' });

    assert.equal(state.tiles[tileIndex]!.ownerCEO, 'p4');
    assert.equal(state.tiles[tileIndex]!.actingCEO, 'p4');
    assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);
    assert.equal(state.players.p2!.apRemaining, p2ApBeforeY2Order);
    assert.equal(state.players.p2!.lockedCash, 0);
    assert.equal(state.constructionOrders.at(-1)!.status, 'cancelled_ceo_change');

    const bankLotTerm = state.ledger.find(
      (e) => e.kind === 'ceo_delegation_terminated' && e.detail.cause === 'bank_liquidation_auction',
    );
    assert.ok(bankLotTerm, 'Expected ceo_delegation_terminated with cause bank_liquidation_auction');
    assert.equal(bankLotTerm.detail.previousOwnerCEO, 'p3');
    assert.equal(bankLotTerm.detail.nextOwnerCEO, 'p4');

    // Settle Year 2 -> zero guaranteed salary charged to p3 or p4!
    const p2CashBeforeY2Settle = state.players.p2!.cash;
    state = exec(state, { type: 'settle_year' });
    assert.equal(state.players.p2!.cash, p2CashBeforeY2Settle);
    verifyExactReplay(state);

    // Subcase B: Step 10b.2 100% liquidation to Bank (ownerCEO: p1 -> null).
    let stateB = startYear1(cfg, 'w8-liq-100pct-bank');
    const tileB = ownedTileOf(stateB, 'p1');
    const p4TileB = ownedTileOf(stateB, 'p4');
    stateB = delegateTile(stateB, 'p1', 'p2', tileB, {
      expiresYear: 4,
      fixedSalary: 140,
      profitSharePct: 0,
      salaryPaidOnLoss: true,
    });
    // Borrow max bank debt so rescue capacity is $0, then drain cash via wager loss + trade.
    const maxBorrowB = Math.floor(
      ((stateB.tiles[tileB]!.basePrice * (20 + stateB.tiles[tileB]!.attraction)) / 20) * 0.5,
    );
    stateB = exec(stateB, { type: 'bank_borrow', playerId: 'p1', amount: maxBorrowB });
    const drainB = stateB.players.p1!.cash - 500;
    stateB = tradeShares(stateB, 'p4', 'p1', p4TileB, 100, drainB);
    stateB = exec(stateB, {
      type: 'propose_wager',
      proposerId: 'p1',
      counterpartyId: 'p4',
      stake: 500,
      targetYear: 1,
      condition: { kind: 'city_revenue_gte', threshold: 999_999 },
      proposerWinsIfTrue: true,
    });
    stateB = exec(stateB, {
      type: 'accept_wager',
      playerId: 'p4',
      offerId: stateB.wagerOffers.at(-1)!.id,
    });
    stateB = exec(stateB, { type: 'settle_year' });

    assert.equal(stateB.tiles[tileB]!.bankShares, 10000);
    assert.equal(stateB.tiles[tileB]!.ownerCEO, null);
    assert.equal(stateB.tiles[tileB]!.actingCEO, null);
    assert.equal(stateB.tiles[tileB]!.ceoDelegation, null);
    const termB = stateB.ledger.find(
      (e) => e.kind === 'ceo_delegation_terminated' && e.tileIndex === tileB,
    );
    assert.ok(termB);
    assert.equal(termB.detail.cause, 'step10b_liquidation');
    assert.equal(termB.detail.nextOwnerCEO, null);
    verifyExactReplay(stateB);
  });

  it('Rule 1 & 6: auto-terminates delegation on antitrust forced-sale auction (both player winner and Bank 50% fallback)', () => {
    const cfg = buildWave08Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });

    const runAntitrustCase = (seed: string, playerBids: boolean) => {
      let state = startYear1(cfg, seed);
      const tileIndex = ownedTileOf(state, 'p1');

      // Year 1: p1 builds I1 on tileIndex (only developed building in city -> 100% revenue share >= 35%).
      state = exec(state, {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex,
        action: 'build',
        buildingType: 'I',
      });
      state = exec(state, { type: 'settle_year' });
      assert.equal(state.lastYearEndAntitrust?.players.p1?.qualifies, true);

      // Year 2: p2 files antitrust against p1, p2/p3/p4 vote YES -> forced sale scheduled for Year 3!
      state = exec(state, { type: 'advance_next_year' });
      state = exec(state, {
        type: 'submit_covert_action',
        playerId: 'p2',
        action: { kind: 'antitrust', defendantId: 'p1' },
      });
      for (const voter of ['p2', 'p3', 'p4']) {
        state = exec(state, {
          type: 'vote_antitrust',
          playerId: voter,
          defendantId: 'p1',
          approve: true,
        });
      }
      state = exec(state, { type: 'settle_year' });
      const lot = state.antitrustForcedLots.find(
        (l) => l.defendantId === 'p1' && l.tileIndex === tileIndex && l.status === 'pending_auction',
      );
      assert.ok(lot, 'Expected pending antitrust forced-sale lot for Year 3');

      // Year 3: p1 delegates tileIndex to p2 and p2 queues a covert security order ($150 + 1 AP) on tileIndex.
      state = exec(state, { type: 'advance_next_year' });
      state = delegateTile(state, 'p1', 'p2', tileIndex, {
        expiresYear: 6,
        fixedSalary: 110,
        profitSharePct: 0,
        salaryPaidOnLoss: true,
      });
      const p2ApBefore = state.players.p2!.apRemaining;
      state = exec(state, {
        type: 'submit_covert_action',
        playerId: 'p2',
        action: { kind: 'security', tileIndex },
      });

      if (playerBids) {
        state = exec(state, {
          type: 'submit_liquidation_bid',
          playerId: 'p3',
          tileIndex,
          lotId: lot.id,
          bidAmount: 400,
        });
      }
      state = exec(state, { type: 'close_liquidation_auctions' });

      const expectedOwner = playerBids ? 'p3' : null;
      assert.equal(state.tiles[tileIndex]!.ownerCEO, expectedOwner);
      assert.equal(state.tiles[tileIndex]!.actingCEO, expectedOwner);
      assert.equal(state.tiles[tileIndex]!.ceoDelegation, null);
      assert.equal(state.players.p2!.apRemaining, p2ApBefore);
      assert.equal(state.players.p2!.lockedCash, 0);
      assert.equal(state.covertOrders.at(-1)!.status, 'cancelled_ceo_change');

      const term = state.ledger.find(
        (e) => e.kind === 'ceo_delegation_terminated' && e.detail.cause === 'antitrust_forced_sale',
      );
      assert.ok(term, 'Expected ceo_delegation_terminated with cause antitrust_forced_sale');
      assert.equal(term.detail.previousOwnerCEO, 'p1');
      assert.equal(term.detail.nextOwnerCEO, expectedOwner);

      state = exec(state, { type: 'settle_year' });
      assert.equal(
        state.ledger.filter((e) => e.kind === 'ceo_salary_on_loss_charged').length,
        0,
      );
      verifyExactReplay(state);
    };

    runAntitrustCase('w8-antitrust-player-win', true);
    runAntitrustCase('w8-antitrust-bank-fallback', false);
  });

  it('Rule 8: maintains exact Wave 07 (schema 1.2.0) backward compatibility alongside Wave 08 (schema 1.3.0) Option A and explicit rule overrides', () => {
    // Wave 07 1.2.0 default preserves delegation on control flip.
    const cfg120 = buildWave07Config({
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let s120 = startYear1(cfg120, 'w8-compat-120');
    const t120 = ownedTileOf(s120, 'p1');
    s120 = delegateTile(s120, 'p1', 'p2', t120, { fixedSalary: 60, salaryPaidOnLoss: true });
    s120 = tradeShares(s120, 'p1', 'p3', t120, 6000, 100);
    assert.equal(s120.tiles[t120]!.ownerCEO, 'p3');
    assert.equal(s120.tiles[t120]!.actingCEO, 'p2');
    assert.ok(s120.tiles[t120]!.ceoDelegation !== null);
    verifyExactReplay(s120);

    // Explicit override to 'preserve' on 1.3.0 preserves delegation and replays cleanly.
    const cfg130Preserve = buildWave08Config({
      rules: { ceoDelegationOnOwnerChange: 'preserve' },
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let s130P = startYear1(cfg130Preserve, 'w8-compat-130-preserve');
    const t130P = ownedTileOf(s130P, 'p1');
    s130P = delegateTile(s130P, 'p1', 'p2', t130P);
    s130P = tradeShares(s130P, 'p1', 'p3', t130P, 6000, 100);
    assert.equal(s130P.tiles[t130P]!.actingCEO, 'p2');
    assert.ok(s130P.tiles[t130P]!.ceoDelegation !== null);
    verifyExactReplay(s130P);

    // Explicit override to 'auto_terminate' on 1.2.0 auto-terminates and replays cleanly.
    const cfg120Auto = buildWave07Config({
      rules: { ceoDelegationOnOwnerChange: 'auto_terminate' },
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
    });
    let s120A = startYear1(cfg120Auto, 'w8-compat-120-auto');
    const t120A = ownedTileOf(s120A, 'p1');
    s120A = delegateTile(s120A, 'p1', 'p2', t120A);
    s120A = tradeShares(s120A, 'p1', 'p3', t120A, 6000, 100);
    assert.equal(s120A.tiles[t120A]!.actingCEO, 'p3');
    assert.equal(s120A.tiles[t120A]!.ceoDelegation, null);
    verifyExactReplay(s120A);
  });
});
