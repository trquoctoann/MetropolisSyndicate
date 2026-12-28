import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  computePlayerMaxDebt,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getPlayerShares,
  getUnrestrictedPlayerShares,
  previewActions,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
  serializeReplayBundle,
  settleYear,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';

const PLAYERS_4 = [
  { id: 'p1', name: 'Alice' },
  { id: 'p2', name: 'Bob' },
  { id: 'p3', name: 'Clara' },
  { id: 'p4', name: 'Devon' },
] as const;

function mustApply(state: GameState, command: GameCommand): GameState {
  const res = applyCommand(state, command);
  assert.equal(
    res.ok,
    true,
    `Expected command ${command.type} to succeed, got ${res.ok ? '' : `${res.error.code}: ${res.error.message}`}`,
  );
  assertStateInvariants(res.state);
  return res.state;
}

/**
 * Creates a clean Year 1 Phase 2 game where each player owns a known Q1/Q2 plot:
 * draft order picks tiles 1, 2, 9, 10 deterministically by current draft seat.
 */
const FULL_CONFIG = {
  ...DEFAULT_CONFIG,
  modules: {
    ...DEFAULT_CONFIG.modules,
    politicsEnabled: true,
    insuranceEnabled: true,
  },
} as const;

function createYear1Game(seed = 'wave06-contracts-seed'): {
  readonly state: GameState;
  readonly tileByPlayer: Record<string, number>;
} {
  let state = createGame({
    seed,
    config: FULL_CONFIG,
    players: PLAYERS_4,
  });
  const pool = [1, 2, 9, 10];
  const tileByPlayer: Record<string, number> = {};
  for (let i = 0; i < pool.length; i++) {
    const pid = getCurrentDraftPlayer(state)!;
    const tileIndex = pool[i]!;
    state = mustApply(state, { type: 'year0_draft_land', playerId: pid, tileIndex });
    tileByPlayer[pid] = tileIndex;
  }
  assert.equal(state.year, 1);
  assert.equal(state.phase, 'phase2_negotiation');
  return { state, tileByPlayer };
}

describe('Wave 06 Direct Share Trades & Conditional Construction Contracts', () => {
  it('executes bilateral direct trades, transfers CEO control, cancels displaced ordinary orders/security, and handles $0 transfers cleanly', () => {
    const { state: base, tileByPlayer } = createYear1Game('direct-trade-lifecycle');
    const p1Tile = tileByPlayer.p1!;
    const p2Tile = tileByPlayer.p2!;

    // Year 1: p1 builds I1 on p1Tile so it has a standing building in Year 2.
    let state = mustApply(base, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
    });
    state = mustApply(state, { type: 'settle_year' });
    state = mustApply(state, { type: 'advance_next_year' });

    // Year 2: p1 queues an ordinary upgrade order and security order on p1Tile (both cancel on CEO change).
    state = mustApply(state, {
      type: 'submit_construction',
      playerId: 'p1',
      tileIndex: p1Tile,
      action: 'upgrade',
    });
    state = mustApply(state, {
      type: 'submit_covert_action',
      playerId: 'p1',
      action: { kind: 'security', tileIndex: p1Tile },
    });
    assert.equal(state.players.p1!.apRemaining, 1);
    const p1CashBefore = state.players.p1!.cash;
    const p2CashBefore = state.players.p2!.cash;

    // Open & reject flow
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 3000,
      cashPrice: 200,
    });
    const rejectedOfferId = state.directTradeOffers[0]!.id;
    // Unauthorized cancel by counterparty fails
    const badCancel = applyCommand(state, {
      type: 'cancel_direct_trade',
      playerId: 'p2',
      offerId: rejectedOfferId,
    });
    assert.equal(badCancel.ok, false);
    assert.equal(badCancel.error.code, 'UNAUTHORIZED_TRADE_CANCEL');

    state = mustApply(state, {
      type: 'reject_direct_trade',
      playerId: 'p2',
      offerId: rejectedOfferId,
    });
    assert.equal(state.directTradeOffers[0]!.status, 'rejected');

    // Open & cancel flow
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 2000,
      cashPrice: 120,
    });
    const cancelledOfferId = state.directTradeOffers[1]!.id;
    state = mustApply(state, {
      type: 'cancel_direct_trade',
      playerId: 'p2',
      offerId: cancelledOfferId,
    });
    assert.equal(state.directTradeOffers[1]!.status, 'cancelled');

    // Executing majority sale for $350 transfers ownerCEO & actingCEO to p2
    // and refunds p1's displaced ordinary upgrade & security orders (2 AP + all escrow).
    const totalP1Shares = getPlayerShares(state.tiles[p1Tile]!, 'p1');
    const majorityAmount = Math.floor(totalP1Shares / 2) + 1000;
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: majorityAmount,
      cashPrice: 350,
    });
    const execOfferId = state.directTradeOffers[2]!.id;
    // Unauthorized accept by proposer fails
    const badAccept = applyCommand(state, {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId: execOfferId,
    });
    assert.equal(badAccept.ok, false);
    assert.equal(badAccept.error.code, 'UNAUTHORIZED_TRADE_ACCEPT');

    state = mustApply(state, {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: execOfferId,
    });

    assert.equal(state.players.p1!.cash, p1CashBefore + 350);
    assert.equal(state.players.p2!.cash, p2CashBefore - 350);
    assert.equal(state.players.p1!.lockedCash, 0);
    assert.equal(state.players.p1!.apRemaining, 3);
    assert.equal(getPlayerShares(state.tiles[p1Tile]!, 'p1'), totalP1Shares - majorityAmount);
    assert.equal(getPlayerShares(state.tiles[p1Tile]!, 'p2'), majorityAmount);
    assert.equal(state.tiles[p1Tile]!.ownerCEO, 'p2');
    assert.equal(state.tiles[p1Tile]!.actingCEO, 'p2');
    assert.equal(state.constructionOrders[0]!.status, 'cancelled_ceo_change');
    assert.equal(state.covertOrders[0]!.status, 'cancelled_ceo_change');

    // $0 direct share transfer must not record -0 in ledger entries
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p3',
      sellerId: 'p2',
      buyerId: 'p3',
      tileIndex: p2Tile,
      shareAmount: 1000,
      cashPrice: 0,
    });
    const zeroOfferId = state.directTradeOffers[3]!.id;
    state = mustApply(state, {
      type: 'accept_direct_trade',
      playerId: 'p3',
      offerId: zeroOfferId,
    });
    const zeroPayEntry = state.ledger.find(
      (e) => e.kind === 'direct_trade_payment' && e.detail.offerId === zeroOfferId,
    )!;
    assert.equal(Object.is(zeroPayEntry.cashDelta, -0), false);
    assert.equal(zeroPayEntry.cashDelta, 0);
  });

  it('enforces seller post-sale MaxDebt limit without exposing seller debt on buyer-initiated proposal, and blocks selling antitrust-locked shares', () => {
    const { state: base, tileByPlayer } = createYear1Game('direct-trade-limits');
    const p1Tile = tileByPlayer.p1!;

    // p1 borrows the full MaxDebt backed by p1Tile.
    const maxDebt = computePlayerMaxDebt(base, 'p1', FULL_CONFIG);
    assert.ok(maxDebt > 0);
    let state = mustApply(base, { type: 'bank_borrow', playerId: 'p1', amount: maxDebt });

    // Seller-initiated proposal immediately rejects because seller knows their own debt.
    const sellerSelfPropose = applyCommand(state, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 5000,
      cashPrice: 300,
    });
    assert.equal(sellerSelfPropose.ok, false);
    assert.equal(sellerSelfPropose.error.code, 'EXCEEDS_POST_SALE_DEBT_LIMIT');

    // Buyer-initiated proposal MUST succeed (zero counterparty debt oracle under AC16!).
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p2',
      counterpartyId: 'p1',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 5000,
      cashPrice: 300,
    });
    const offerId = state.directTradeOffers[0]!.id;

    // Acceptance by leveraged seller rejects atomically with EXCEEDS_POST_SALE_DEBT_LIMIT.
    const leverAccept = applyCommand(state, {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId,
    });
    assert.equal(leverAccept.ok, false);
    assert.equal(leverAccept.error.code, 'EXCEEDS_POST_SALE_DEBT_LIMIT');

    // Once seller repays debt, the exact same offer succeeds.
    state = mustApply(state, { type: 'bank_repay', playerId: 'p1', amount: maxDebt });
    state = mustApply(state, { type: 'accept_direct_trade', playerId: 'p1', offerId });
    assert.equal(getPlayerShares(state.tiles[p1Tile]!, 'p2'), 5000);

    // Antitrust-locked shares cannot be sold in direct trades.
    // Set up a genuine Year 1 -> Year 2 antitrust forced sale via real engine commands.
    let antiState = createYear1Game('direct-trade-antitrust').state;
    const dominantPid = antiState.tiles.find((t) => t.index === 9)?.ownerCEO
      ? antiState.tiles[9]!.ownerCEO!
      : antiState.tiles[1]!.ownerCEO!;
    const dominantTile = antiState.tiles.find((t) => t.ownerCEO === dominantPid)!.index;
    const otherPids = PLAYERS_4.map((p) => p.id).filter((id) => id !== dominantPid);

    // Dominant player builds I1 (only revenue-generating building -> 100% city revenue >= 35%).
    antiState = mustApply(antiState, {
      type: 'submit_construction',
      playerId: dominantPid,
      tileIndex: dominantTile,
      action: 'build',
      buildingType: 'I',
    });
    antiState = mustApply(antiState, { type: 'settle_year' });
    antiState = mustApply(antiState, { type: 'advance_next_year' });

    // Year 2: other players file and pass antitrust against dominantPid.
    antiState = mustApply(antiState, {
      type: 'submit_covert_action',
      playerId: otherPids[0]!,
      action: { kind: 'antitrust', defendantId: dominantPid },
    });
    antiState = mustApply(antiState, {
      type: 'vote_antitrust',
      playerId: otherPids[0]!,
      defendantId: dominantPid,
      approve: true,
    });
    antiState = mustApply(antiState, {
      type: 'vote_antitrust',
      playerId: otherPids[1]!,
      defendantId: dominantPid,
      approve: true,
    });
    antiState = mustApply(antiState, { type: 'settle_year' });
    antiState = mustApply(antiState, { type: 'advance_next_year' });

    // Year 3: dominantPid's shares on dominantTile are now pending_auction antitrust-locked.
    assert.equal(getUnrestrictedPlayerShares(antiState, dominantTile, dominantPid), 0);
    const sellLocked = applyCommand(antiState, {
      type: 'propose_direct_trade',
      proposerId: dominantPid,
      counterpartyId: otherPids[0]!,
      sellerId: dominantPid,
      buyerId: otherPids[0]!,
      tileIndex: dominantTile,
      shareAmount: 1000,
      cashPrice: 100,
    });
    assert.equal(sellLocked.ok, false);
    assert.equal(sellLocked.error.code, 'INSUFFICIENT_UNRESTRICTED_SHARES');
  });

  it('signs conditional construction contracts, blocks unilateral cancel, and preserves managerial control through Step 2 even after a Direct Trade flips ownerCEO', () => {
    const { state: base, tileByPlayer } = createYear1Game('conditional-contract-ceo-lock');
    const p1Tile = tileByPlayer.p1!;
    const p1CashStart = base.players.p1!.cash;
    const p2CashStart = base.players.p2!.cash;

    // 1. Open -> reject & open -> cancel lifecycle
    let state = mustApply(base, {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p2',
      builderPlayerId: 'p1',
      funderPlayerId: 'p2',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
      funderContribution: 100,
    });
    state = mustApply(state, {
      type: 'reject_conditional_construction',
      playerId: 'p2',
      offerId: state.conditionalConstructionOffers[0]!.id,
    });
    assert.equal(state.conditionalConstructionOffers[0]!.status, 'rejected');

    // 2. Funder-proposed contract: p2 proposes to fund $100 toward I1 ($150) on p1Tile; p1 signs!
    state = mustApply(state, {
      type: 'propose_conditional_construction',
      proposerId: 'p2',
      counterpartyId: 'p1',
      builderPlayerId: 'p1',
      funderPlayerId: 'p2',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
      funderContribution: 100,
    });
    const signedOfferId = state.conditionalConstructionOffers[1]!.id;

    state = mustApply(state, {
      type: 'accept_conditional_construction',
      playerId: 'p1',
      offerId: signedOfferId,
    });

    const signedOffer = state.conditionalConstructionOffers[1]!;
    assert.equal(signedOffer.status, 'signed');
    assert.ok(signedOffer.constructionOrderId !== null);
    assert.equal(state.tiles[p1Tile]!.buildContractLockedUntilStep2, true);
    assert.equal(state.players.p1!.apRemaining, 2);
    assert.equal(state.players.p1!.lockedCash, 50);
    assert.equal(state.players.p2!.lockedCash, 100);

    // Neither party may unilaterally cancel or reject a signed contract.
    const cancelSigned = applyCommand(state, {
      type: 'cancel_conditional_construction',
      playerId: 'p2',
      offerId: signedOfferId,
    });
    assert.equal(cancelSigned.ok, false);
    assert.equal(cancelSigned.error.code, 'CONTRACT_ALREADY_SIGNED');

    const rejectSigned = applyCommand(state, {
      type: 'reject_conditional_construction',
      playerId: 'p1',
      offerId: signedOfferId,
    });
    assert.equal(rejectSigned.ok, false);
    assert.equal(rejectSigned.error.code, 'CONTRACT_ALREADY_SIGNED');

    // 3. Direct Trade takeover: p1 sells ALL 10,000 shares of p1Tile to p3 for $500!
    // ownerCEO immediately transfers to p3, but actingCEO MUST stay p1 through Step 2!
    state = mustApply(state, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p3',
      sellerId: 'p1',
      buyerId: 'p3',
      tileIndex: p1Tile,
      shareAmount: 10000,
      cashPrice: 500,
    });
    state = mustApply(state, {
      type: 'accept_direct_trade',
      playerId: 'p3',
      offerId: state.directTradeOffers[0]!.id,
    });

    assert.equal(state.tiles[p1Tile]!.ownerCEO, 'p3');
    assert.equal(state.tiles[p1Tile]!.actingCEO, 'p1');
    assert.equal(state.tiles[p1Tile]!.buildContractLockedUntilStep2, true);
    assert.equal(state.players.p1!.lockedCash, 50);
    assert.equal(state.players.p2!.lockedCash, 100);

    // PublicState now reflects the publicly observable lock (ownerCEO=p3 !== actingCEO=p1).
    const pubAfterTakeover = buildPublicState(state);
    assert.equal(pubAfterTakeover.tiles[p1Tile]!.ownerCEO, 'p3');
    assert.equal(pubAfterTakeover.tiles[p1Tile]!.actingCEO, 'p1');
    assert.equal(pubAfterTakeover.tiles[p1Tile]!.buildContractLockedUntilStep2, true);

    // p3 cannot submit a competing construction order on p1Tile while p1's contract lock holds.
    const competingBuild = applyCommand(state, {
      type: 'submit_construction',
      playerId: 'p3',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'R',
    });
    assert.equal(competingBuild.ok, false);
    assert.equal(competingBuild.error.code, 'NOT_ACTING_CEO');

    // 4. Settle Year 1: Step 2 executes the contracted I1 build, mints shares to p1 & p2,
    // releases escrow, clears buildContractLockedUntilStep2, and transfers actingCEO to p3!
    state = mustApply(state, { type: 'settle_year' });
    const postTile = state.tiles[p1Tile]!;
    assert.equal(postTile.building?.type, 'I');
    assert.equal(postTile.building?.level, 1);
    assert.equal(postTile.buildContractLockedUntilStep2, false);
    assert.equal(postTile.ownerCEO, 'p3');
    assert.equal(postTile.actingCEO, 'p3');
    assert.equal(getPlayerShares(postTile, 'p3'), 10000);
    assert.ok(getPlayerShares(postTile, 'p2') > getPlayerShares(postTile, 'p1'));
    assert.ok(getPlayerShares(postTile, 'p1') > 0);
    assert.equal(state.players.p1!.lockedCash, 0);
    assert.equal(state.players.p2!.lockedCash, 0);
    // p1 paid $50 for build and received $500 from p3 (plus Year 1 dividends / tax)
    assert.ok(state.players.p1!.cash > p1CashStart);
    assert.ok(state.players.p2!.cash < p2CashStart);
  });

  it('enforces AC16 isolation, W4-R6 pair-local IDs, W4-R5 mayor decree gate, W4-R12 deep-freeze, and post-signing previews for both signatories', () => {
    const { state: worldA, tileByPlayer } = createYear1Game('contracts-ac16-isolation');
    const p1Tile = tileByPlayer.p1!;
    const p3Tile = tileByPlayer.p3!;

    // World B has private direct trade offers AND a private signed conditional construction contract
    // between p1 and p2 (with zero public ownership transfer).
    let worldB = mustApply(worldA, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 2000,
      cashPrice: 180,
    });
    worldB = mustApply(worldB, {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p2',
      builderPlayerId: 'p1',
      funderPlayerId: 'p2',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
      funderContribution: 90,
    });
    worldB = mustApply(worldB, {
      type: 'accept_conditional_construction',
      playerId: 'p2',
      offerId: worldB.conditionalConstructionOffers[0]!.id,
    });

    // AC16: PublicState and p3's PlayerPrivateState MUST be byte-for-byte identical across World A & World B!
    const pubA = buildPublicState(worldA);
    const pubB = buildPublicState(worldB);
    assert.equal(serializeExactJson(pubA), serializeExactJson(pubB));
    assert.equal(pubB.tiles[p1Tile]!.buildContractLockedUntilStep2, false);

    const privP3A = buildPlayerPrivateState(worldA, 'p3');
    const privP3B = buildPlayerPrivateState(worldB, 'p3');
    assert.equal(serializeExactJson(privP3A), serializeExactJson(privP3B));
    assert.equal(privP3B.ownDirectTradeOffers.length, 0);
    assert.equal(privP3B.ownConditionalConstructionOffers.length, 0);

    // W4-R6: p3's own offer IDs and construction hold IDs remain identical across World A and World B!
    const p3TradeA = mustApply(worldA, {
      type: 'propose_direct_trade',
      proposerId: 'p3',
      counterpartyId: 'p4',
      sellerId: 'p3',
      buyerId: 'p4',
      tileIndex: p3Tile,
      shareAmount: 1000,
      cashPrice: 100,
    });
    const p3TradeB = mustApply(worldB, {
      type: 'propose_direct_trade',
      proposerId: 'p3',
      counterpartyId: 'p4',
      sellerId: 'p3',
      buyerId: 'p4',
      tileIndex: p3Tile,
      shareAmount: 1000,
      cashPrice: 100,
    });
    assert.equal(
      buildPlayerPrivateState(p3TradeA, 'p3').ownDirectTradeOffers[0]!.id,
      buildPlayerPrivateState(p3TradeB, 'p3').ownDirectTradeOffers[0]!.id,
    );

    // Post-signing previews MUST succeed cleanly for BOTH builder (p1) AND funder (p2)!
    const privP1B = buildPlayerPrivateState(worldB, 'p1');
    const privP2B = buildPlayerPrivateState(worldB, 'p2');
    assert.equal(Object.isFrozen(privP1B.ownDirectTradeOffers), true);
    assert.equal(Object.isFrozen(privP1B.ownConditionalConstructionOffers), true);
    assert.equal(privP2B.ownConstructionOrders.length, 1);
    assert.equal(privP2B.ownOrderCoInvestorHolds.length, 1);

    const previewP1 = previewActions(pubB, privP1B, {
      type: 'bank_borrow',
      playerId: 'p1',
      amount: 100,
    });
    assert.equal(previewP1.ok, true);

    const previewP2 = previewActions(pubB, privP2B, {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: privP2B.ownDirectTradeOffers[0]!.id,
    });
    assert.equal(previewP2.ok, true);
    if (previewP2.ok) {
      assert.equal(previewP2.oneTimeCost, 180);
      assert.ok(previewP2.projectedOwnershipChanges.some((c) => c.tileIndex === p1Tile));
    }

    // Pre-proposal previews ([propose_*, accept_*]) work cleanly for proposer without reading rival wallets!
    const pubP3 = buildPublicState(worldA);
    const privP3 = buildPlayerPrivateState(worldA, 'p3');
    const p3Idx = pubP3.playerOrder.indexOf('p3');
    const p4Idx = pubP3.playerOrder.indexOf('p4');
    const predictedContractId = `buildcontract-y1-p${p3Idx}-p${p4Idx}-1`;
    const previewProposedContract = previewActions(pubP3, privP3, [
      {
        type: 'propose_conditional_construction',
        proposerId: 'p3',
        counterpartyId: 'p4',
        builderPlayerId: 'p3',
        funderPlayerId: 'p4',
        tileIndex: p3Tile,
        action: 'build',
        buildingType: 'I',
        funderContribution: 100,
      },
      {
        type: 'accept_conditional_construction',
        playerId: 'p4',
        offerId: predictedContractId,
      },
    ]);
    assert.equal(previewProposedContract.ok, true);
    if (previewProposedContract.ok) {
      assert.equal(previewProposedContract.oneTimeCost, 50);
      assert.equal(previewProposedContract.projectedApRemaining, 2);
      assert.ok(previewProposedContract.projectedOwnershipChanges.some((c) => c.tileIndex === p3Tile));
    }

    // Public ledger for executed direct trade omits cashPrice and offerId (AC16).
    const afterTrade = mustApply(worldB, {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: privP2B.ownDirectTradeOffers[0]!.id,
    });
    const pubAfter = buildPublicState(afterTrade);
    const pubExecEntries = pubAfter.publicLedger.filter((e) => e.kind === 'direct_trade_executed');
    assert.equal(pubExecEntries.length, 1);
    assert.equal(pubExecEntries[0]!.detail.sellerId, 'p1');
    assert.equal(pubExecEntries[0]!.detail.buyerId, 'p2');
    assert.equal(pubExecEntries[0]!.detail.shareAmount, 2000);
    assert.equal('cashPrice' in pubExecEntries[0]!.detail, false);
    assert.equal('offerId' in pubExecEntries[0]!.detail, false);
    assert.equal(
      pubAfter.publicLedger.some(
        (e) => e.kind === 'direct_trade_payment' || e.kind === 'direct_trade_receipt',
      ),
      false,
    );

    // W4-R5 mayor decree gate: advance to Year 4 election, elect p1 Mayor, verify non-mayor proposal
    // to Mayor does NOT lock decrees, while Mayor accepting/proposing DOES close decrees!
    let polState = worldA;
    for (let y = 1; y <= 3; y++) {
      polState = mustApply(polState, { type: 'settle_year' });
      polState = mustApply(polState, { type: 'advance_next_year' });
    }
    polState = mustApply(polState, {
      type: 'submit_election_bid',
      playerId: 'p1',
      candidateId: 'p1',
      campaignSpend: 400,
    });
    polState = mustApply(polState, { type: 'resolve_election' });
    const mayorId = polState.activeTerm!.mayorId;
    const otherId = PLAYERS_4.map((p) => p.id).find((id) => id !== mayorId)!;
    const mayorTile = tileByPlayer[mayorId]!;

    // Non-mayor proposing a direct trade to Mayor must NOT lock Mayor's decree window.
    polState = mustApply(polState, {
      type: 'propose_direct_trade',
      proposerId: otherId,
      counterpartyId: mayorId,
      sellerId: mayorId,
      buyerId: otherId,
      tileIndex: mayorTile,
      shareAmount: 1000,
      cashPrice: 100,
    });
    assert.equal(polState.mayorNegotiationStarted, false);
    // Mayor can still issue a decree before engaging in negotiation.
    polState = mustApply(polState, {
      type: 'issue_mayor_decree',
      playerId: mayorId,
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    });
    // Once Mayor rejects the trade offer, mayorNegotiationStarted flips true and blocks further decrees.
    polState = mustApply(polState, {
      type: 'reject_direct_trade',
      playerId: mayorId,
      offerId: polState.directTradeOffers[0]!.id,
    });
    assert.equal(polState.mayorNegotiationStarted, true);
    const lateDecree = applyCommand(polState, {
      type: 'issue_mayor_decree',
      playerId: mayorId,
      decree: { kind: 'rate_adjustment', deltaPct: 2 },
    });
    assert.equal(lateDecree.ok, false);
    assert.equal(lateDecree.error.code, 'DECREE_WINDOW_CLOSED');
  });

  it('supports settleYear batch dispatch and round-trips ReplayBundle identically across direct trades and conditional construction contracts (AC17)', () => {
    const { state: start, tileByPlayer } = createYear1Game('contracts-ac17-replay');
    const p1Tile = tileByPlayer.p1!;
    const p2Tile = tileByPlayer.p2!;
    const p1Idx = start.playerOrder.indexOf('p1');
    const p2Idx = start.playerOrder.indexOf('p2');
    const p3Idx = start.playerOrder.indexOf('p3');

    const tradeId = `trade-y1-p${p1Idx}-p${p2Idx}-1`;
    const contractId = `buildcontract-y1-p${p2Idx}-p${p3Idx}-1`;

    // Execute Year 1 via settleYear batch containing both a direct trade and a conditional construction contract.
    const y1Res = settleYear(start, [
      {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p2',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: p1Tile,
        shareAmount: 2500,
        cashPrice: 225,
      },
      {
        type: 'accept_direct_trade',
        playerId: 'p2',
        offerId: tradeId,
      },
      {
        type: 'propose_conditional_construction',
        proposerId: 'p2',
        counterpartyId: 'p3',
        builderPlayerId: 'p2',
        funderPlayerId: 'p3',
        tileIndex: p2Tile,
        action: 'build',
        buildingType: 'R',
        funderContribution: 120,
      },
      {
        type: 'accept_conditional_construction',
        playerId: 'p3',
        offerId: contractId,
      },
    ]);
    assert.equal(y1Res.ok, true);
    if (!y1Res.ok) throw new Error('Expected Year 1 batch settlement to succeed');

    const endY1 = y1Res.state;
    assert.equal(getPlayerShares(endY1.tiles[p1Tile]!, 'p2'), 2500);
    assert.equal(endY1.tiles[p2Tile]!.building?.type, 'R');
    assert.ok(getPlayerShares(endY1.tiles[p2Tile]!, 'p3') > 0);

    // Advance to Year 2 and verify old offers are cleared and full ReplayBundle round-trips bit-for-bit!
    const y2 = mustApply(endY1, { type: 'advance_next_year' });
    assert.equal(y2.directTradeOffers.length, 0);
    assert.equal(y2.conditionalConstructionOffers.length, 0);

    const bundleJson = serializeReplayBundle(createReplayBundle(y2), 2);
    const replayed = replayFromBundle(deserializeReplayBundle(bundleJson), undefined, true);
    assert.equal(serializeGameState(replayed.finalState), serializeGameState(y2));
  });

  it('W6-R5: sanitizes stale buyer/seller/funder failure messages and returns identical nonparty errors for absent, open, and closed offers', () => {
    // 1. Stale buyer free cash must not be disclosed to accepting seller
    const buyerOutcomes = [490, 519].map((bidAmt) => {
      const { state: s0, tileByPlayer } = createYear1Game('w6-r5-buyer');
      const p1Tile = tileByPlayer.p1!;
      let s = mustApply(s0, {
        type: 'propose_direct_trade',
        proposerId: 'p2',
        counterpartyId: 'p1',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: p1Tile,
        shareAmount: 2000,
        cashPrice: 2000,
      });
      // p2 locks private cash in a sealed bid on an unowned tile
      const unowned = s.tiles.find((t) => t.kind === 'buildable' && t.totalShares === 0)!;
      s = mustApply(s, {
        type: 'submit_sealed_bid',
        playerId: 'p2',
        primaryTile: unowned.index,
        primaryBid: bidAmt,
      });
      const fail = applyCommand(s, {
        type: 'accept_direct_trade',
        playerId: 'p1',
        offerId: s.directTradeOffers[0]!.id,
      });
      assert.equal(fail.ok, false);
      return fail.error;
    });
    assert.deepEqual(buyerOutcomes[0], buyerOutcomes[1]);
    assert.equal(buyerOutcomes[0]!.message.includes('available'), false);

    // 2. Stale seller bank debt must not be disclosed to accepting buyer
    const sellerOutcomes = [157, 168].map((loanAmt) => {
      const { state: s0, tileByPlayer } = createYear1Game('w6-r5-seller');
      const p1Tile = tileByPlayer.p1!;
      let s = mustApply(s0, {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p2',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: p1Tile,
        shareAmount: 10000,
        cashPrice: 317,
      });
      s = mustApply(s, { type: 'bank_borrow', playerId: 'p1', amount: loanAmt });
      const fail = applyCommand(s, {
        type: 'accept_direct_trade',
        playerId: 'p2',
        offerId: s.directTradeOffers[0]!.id,
      });
      assert.equal(fail.ok, false);
      return fail.error;
    });
    assert.deepEqual(sellerOutcomes[0], sellerOutcomes[1]);
    assert.equal(sellerOutcomes[0]!.message.includes('157'), false);

    // 3. Stale funder free cash must not be disclosed to accepting builder
    const funderOutcomes = [2180, 2170].map((bidAmt) => {
      const { state: s0, tileByPlayer } = createYear1Game('w6-r5-funder');
      const p1Tile = tileByPlayer.p1!;
      let s = mustApply(s0, {
        type: 'propose_conditional_construction',
        proposerId: 'p2',
        counterpartyId: 'p1',
        builderPlayerId: 'p1',
        funderPlayerId: 'p2',
        tileIndex: p1Tile,
        action: 'build',
        buildingType: 'I',
        funderContribution: 100,
      });
      const unowned = s.tiles.find((t) => t.kind === 'buildable' && t.totalShares === 0)!;
      s = mustApply(s, {
        type: 'submit_sealed_bid',
        playerId: 'p2',
        primaryTile: unowned.index,
        primaryBid: bidAmt,
      });
      const fail = applyCommand(s, {
        type: 'accept_conditional_construction',
        playerId: 'p1',
        offerId: s.conditionalConstructionOffers[0]!.id,
      });
      assert.equal(fail.ok, false);
      return fail.error;
    });
    assert.deepEqual(funderOutcomes[0], funderOutcomes[1]);
    assert.equal(funderOutcomes[0]!.message.includes('available'), false);

    // 4. Nonparty p3 receives identical error for absent, open, and completed trade/contract offers
    const { state: base, tileByPlayer } = createYear1Game('w6-r5-nonparty');
    const p1Tile = tileByPlayer.p1!;
    const openTrade = mustApply(base, {
      type: 'propose_direct_trade',
      proposerId: 'p1',
      counterpartyId: 'p2',
      sellerId: 'p1',
      buyerId: 'p2',
      tileIndex: p1Tile,
      shareAmount: 2500,
      cashPrice: 200,
    });
    const tradeId = openTrade.directTradeOffers[0]!.id;
    const closedTrade = mustApply(openTrade, {
      type: 'accept_direct_trade',
      playerId: 'p2',
      offerId: tradeId,
    });
    for (const verb of ['accept_direct_trade', 'reject_direct_trade', 'cancel_direct_trade'] as const) {
      const absentErr = applyCommand(base, { type: verb, playerId: 'p3', offerId: tradeId });
      const openErr = applyCommand(openTrade, { type: verb, playerId: 'p3', offerId: tradeId });
      const closedErr = applyCommand(closedTrade, { type: verb, playerId: 'p3', offerId: tradeId });
      assert.equal(absentErr.ok, false);
      assert.equal(openErr.ok, false);
      assert.equal(closedErr.ok, false);
      assert.deepEqual(openErr.error, absentErr.error);
      assert.deepEqual(closedErr.error, absentErr.error);
    }

    const openContract = mustApply(base, {
      type: 'propose_conditional_construction',
      proposerId: 'p1',
      counterpartyId: 'p2',
      builderPlayerId: 'p1',
      funderPlayerId: 'p2',
      tileIndex: p1Tile,
      action: 'build',
      buildingType: 'I',
      funderContribution: 100,
    });
    const contractId = openContract.conditionalConstructionOffers[0]!.id;
    const signedContract = mustApply(openContract, {
      type: 'accept_conditional_construction',
      playerId: 'p2',
      offerId: contractId,
    });
    for (const verb of [
      'accept_conditional_construction',
      'reject_conditional_construction',
      'cancel_conditional_construction',
    ] as const) {
      const absentErr = applyCommand(base, { type: verb, playerId: 'p3', offerId: contractId });
      const openErr = applyCommand(openContract, { type: verb, playerId: 'p3', offerId: contractId });
      const signedErr = applyCommand(signedContract, { type: verb, playerId: 'p3', offerId: contractId });
      assert.equal(absentErr.ok, false);
      assert.equal(openErr.ok, false);
      assert.equal(signedErr.ok, false);
      assert.deepEqual(openErr.error, absentErr.error);
      assert.deepEqual(signedErr.error, absentErr.error);
    }
  });

  it('W6-R6a & W6-R6b: hides private construction cancellations from publicLedger and decouples contract order/hold IDs from builder ordinary builds', () => {
    const { state: base, tileByPlayer } = createYear1Game('w6-r6-privacy');
    const p1Tile = tileByPlayer.p1!;
    const p3Tile = tileByPlayer.p3!;

    // W6-R6a: Takeover with vs without prior private ordinary build yields identical PublicState ledger & p3 PrivateState
    const runTakeover = (s: GameState): GameState => {
      const proposed = mustApply(s, {
        type: 'propose_direct_trade',
        proposerId: 'p1',
        counterpartyId: 'p2',
        sellerId: 'p1',
        buyerId: 'p2',
        tileIndex: p1Tile,
        shareAmount: 10000,
        cashPrice: 317,
      });
      return mustApply(proposed, {
        type: 'accept_direct_trade',
        playerId: 'p2',
        offerId: proposed.directTradeOffers[0]!.id,
      });
    };
    const emptyTakeover = runTakeover(base);
    const queuedTakeover = runTakeover(
      mustApply(base, {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex: p1Tile,
        action: 'build',
        buildingType: 'I',
      }),
    );
    assert.equal(queuedTakeover.players.p1!.apRemaining, 3);
    assert.equal(queuedTakeover.players.p1!.lockedCash, 0);
    assert.equal(queuedTakeover.constructionOrders[0]!.status, 'cancelled_ceo_change');
    assert.deepEqual(
      buildPublicState(queuedTakeover).publicLedger,
      buildPublicState(emptyTakeover).publicLedger,
    );
    assert.deepEqual(
      buildPlayerPrivateState(queuedTakeover, 'p3'),
      buildPlayerPrivateState(emptyTakeover, 'p3'),
    );

    // W6-R6b: Transfer p3Tile to p1, then sign the same conditional build on p1Tile with vs without
    // an unrelated ordinary build on p3Tile; p2's PrivateState & PublicState must match identically.
    let twoPlots = mustApply(base, {
      type: 'propose_direct_trade',
      proposerId: 'p3',
      counterpartyId: 'p1',
      sellerId: 'p3',
      buyerId: 'p1',
      tileIndex: p3Tile,
      shareAmount: 10000,
      cashPrice: 0,
    });
    twoPlots = mustApply(twoPlots, {
      type: 'accept_direct_trade',
      playerId: 'p1',
      offerId: twoPlots.directTradeOffers[0]!.id,
    });

    const signProject = (s: GameState): GameState => {
      const prop = mustApply(s, {
        type: 'propose_conditional_construction',
        proposerId: 'p1',
        counterpartyId: 'p2',
        builderPlayerId: 'p1',
        funderPlayerId: 'p2',
        tileIndex: p1Tile,
        action: 'build',
        buildingType: 'I',
        funderContribution: 100,
      });
      return mustApply(prop, {
        type: 'accept_conditional_construction',
        playerId: 'p2',
        offerId: prop.conditionalConstructionOffers[0]!.id,
      });
    };

    const worldQuiet = signProject(twoPlots);
    const worldWithUnrelatedBuild = signProject(
      mustApply(twoPlots, {
        type: 'submit_construction',
        playerId: 'p1',
        tileIndex: p3Tile,
        action: 'build',
        buildingType: 'I',
      }),
    );
    assert.deepEqual(buildPublicState(worldQuiet), buildPublicState(worldWithUnrelatedBuild));
    assert.deepEqual(
      buildPlayerPrivateState(worldQuiet, 'p2'),
      buildPlayerPrivateState(worldWithUnrelatedBuild, 'p2'),
    );
  });
});
