import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCommand, assertStateInvariants, buildPlayerPrivateState, buildPublicState,
  buildWave07Config, createGame, createReplayBundle, deserializeGameState,
  getCurrentDraftPlayer, getCurrentRoleDraftPlayer, previewActions, replayFromBundle, serializeGameState,
} from '../engine/index.ts';

function play(state, cmd) {
  const result = applyCommand(state, cmd);
  assert.ok(result.ok, cmd.type + ' ' + JSON.stringify(result.error));
  assertStateInvariants(result.state);
  return result.state;
}
const tile = (s, pid) => s.tiles.find(t => t.ownerCEO === pid).index;
const settle = s => play(s, { type: 'settle_year' });
const advance = s => play(s, { type: 'advance_next_year' });
const players = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, name: id }));
const noDraft = { eventsEnabled: false, rolesEnabled: false, objectivesEnabled: false };

function start(modules = noDraft, seed = 'codex-07-r1') {
  let s = createGame({ seed, config: buildWave07Config({ modules }), players });
  for (const tileIndex of [1, 2, 5, 6]) {
    s = play(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s), tileIndex });
  }
  return s;
}

function sign(s, type, offers, terms) {
  const proposed = play(s, { type: 'propose_' + type, ...terms });
  return play(proposed, {
    type: 'accept_' + type, playerId: terms.counterpartyId, offerId: proposed[offers].at(-1).id,
  });
}

function lend(s, lenderId, borrowerId, principal, annualInterestRatePct, maturityYear, shareAmount = 0) {
  return sign(s, 'p2p_loan', 'p2pLoanOffers', {
    proposerId: lenderId, counterpartyId: borrowerId, lenderId, borrowerId, principal,
    annualInterestRatePct, maturityYear,
    pledgedCollateral: shareAmount ? [{ tileIndex: tile(s, borrowerId), shareAmount }] : [],
  });
}

function delegate(s, extra = {}) {
  return sign(s, 'ceo_delegation', 'ceoDelegationOffers', {
    proposerId: 'p1', counterpartyId: 'p2', ownerId: 'p1', hiredCeo: 'p2',
    tileIndex: tile(s, 'p1'), expiresYear: 2, fixedSalary: 47, profitSharePct: 15,
    bonusThresholdP: 121, bonusAmount: 27, spendLimit: 150, salaryPaidOnLoss: true, ...extra,
  });
}

function build(s, playerId, buildingType) {
  return play(s, {
    type: 'submit_construction', playerId, tileIndex: tile(s, playerId), action: 'build', buildingType,
  });
}

function supplyBoard() {
  let s = build(start(), 'p1', 'I');
  s = build(s, 'p2', 'C');
  s = build(s, 'p3', 'C');
  return advance(settle(s));
}

function supply(s, buyer, price, penalty = 25) {
  return sign(s, 'supply_contract', 'supplyContractOffers', {
    proposerId: 'p1', counterpartyId: buyer, supplierTileIndex: tile(s, 'p1'),
    recipientTileIndex: tile(s, buyer), quantity: 3, annualPrice: price,
    shortfallPenaltyPerUnit: penalty, endYear: 3,
  });
}

function illiquid(maturityYear) {
  let s = play(start(), { type: 'bank_borrow', playerId: 'p2', amount: 100 });
  s = lend(s, 'p1', 'p2', 300, 0, maturityYear, 3000);
  s = lend(s, 'p2', 'p3', s.players.p2.cash, 0, 4);
  const result = settle(s);
  const interest = result.ledger.find(e => e.kind === 'bank_interest_charged' && e.playerId === 'p2');
  assert.equal(interest.cashAfter, -11);
  const loan = result.p2pLoans[0];
  const pledges = result.ledger.filter(e => e.kind === 'p2p_collateral_seized');
  return [loan.status, loan.remainingPrincipal, loan.residualUnpaidDebt, pledges.length,
    result.tiles[loan.pledgedCollateral[0].tileIndex].shares.p2];
}

test('07C control | $300 due now, negative cash, exactly one enforcement through 10b', () => {
  assert.deepEqual(illiquid(1), ['defaulted_collateral_seized', 0, 210, 1, 7000]);
});

test('W7-R1 | zero interest and no principal due until Y3 cannot default in Y1', () => {
  assert.deepEqual(illiquid(3), ['active', 300, 0, 0, 10000]);
});

test('07D control | a signed guarantee covers the amount above operating profit', () => {
  const s = advance(settle(build(start(), 'p1', 'I')));
  const r = settle(delegate(s, { fixedSalary: 200 }));
  assert.ok(r.lastMarketReport.tiles[tile(s, 'p1')].profitP < 200);
  assert.equal(r.players.p2.cash - s.players.p2.cash, 200);
  assert.equal(r.players.p2.qualifyingManagementFeesEarned, 200);
});

test('W7-R2 | a signed fixed salary guarantee also pays on a zero-income vacant plot', () => {
  const s = start();
  const r = settle(delegate(s));
  const disabled = settle(delegate(s, { salaryPaidOnLoss: false }));
  const changes = x => [x.players.p1.cash - s.players.p1.cash, x.players.p2.cash - s.players.p2.cash,
    x.players.p2.qualifyingManagementFeesEarned];
  assert.deepEqual(changes(disabled), [0, 0, 0]);
  assert.deepEqual(changes(r), [-47, 47, 47]);
});

function wager(stake, threshold, counterpartyId = 'p2') {
  return {
    proposerId: 'p1', counterpartyId, stake, targetYear: 2,
    condition: { kind: 'city_revenue_gte', threshold }, proposerWinsIfTrue: true,
  };
}

test('W7-R3 | both Y2 stakes claimed as escrow in the delivery must be unavailable on signing', () => {
  const s = sign(start(), 'wager', 'wagerOffers', wager(1800, 200));
  assert.equal(s.wagers[0].status, 'active');
  const second = applyCommand(s, { type: 'propose_wager', ...wager(1800, 200, 'p3') });
  const accepted = second.ok && applyCommand(second.state, {
    type: 'accept_wager', playerId: 'p3', offerId: second.state.wagerOffers.at(-1).id,
  }).ok;
  const free = pid => buildPlayerPrivateState(s, pid).freeCash;
  assert.deepEqual([free('p1'), free('p2'), accepted], [400, 400, false]);
});

function motion(passes) {
  let s = start();
  for (let i = 0; i < 3; i++) s = advance(settle(s));
  s = play(s, { type: 'submit_election_bid', playerId: 'p1', candidateId: 'p1', campaignSpend: 400 });
  s = play(s, { type: 'resolve_election' });
  assert.equal(s.activeTerm.mayorId, 'p1');
  s = sign(s, 'political_pledge', 'politicalPledgeOffers', {
    proposerId: 'p1', counterpartyId: 'p2', promisorId: 'p2', beneficiaryId: 'p1',
    consideration: 40, breachPenaltyCash: 75, targetYear: 4,
    commitment: { kind: 'not_file_covert_against', targetPlayerId: 'p1' },
  });
  s = play(s, { type: 'submit_covert_action', playerId: 'p2', action: { kind: 'no_confidence' } });
  if (passes) for (const playerId of ['p2', 'p3', 'p4']) {
    s = play(s, { type: 'vote_no_confidence', playerId, approve: true });
  }
  return settle(s);
}

for (const passes of [false, true]) {
  test((passes ? 'W7-R4' : '07E control') + ' | a prohibited filing breaks the pledge even if the motion ' +
    (passes ? 'succeeds' : 'fails'), () => {
    const s = motion(passes);
    assert.equal(s.covertOrders[0].status, passes ? 'executed' : 'failed_vote');
    assert.equal(s.activeTerm?.mayorId ?? null, passes ? null : 'p1');
    const penalties = s.ledger.filter(e => e.playerId === 'p2' && e.kind === 'political_pledge_penalty_paid');
    assert.deepEqual([s.politicalPledges[0].status, s.players.p2.creditScore,
      s.disclosedBreachedPledges.length, penalties.map(e => e.cashDelta)], ['broken', 650, 1, [-75]]);
  });
}

test('07D | competing buyers get 2 and 1 goods in signing order, with balanced fees and transfers', () => {
  const before = supplyBoard();
  const priced = settle(supply(supply(before, 'p3', 99), 'p2', 51));
  const free = settle(supply(supply(before, 'p3', 0, 0), 'p2', 0, 0));
  const m = priced.lastMarketReport;
  assert.deepEqual(m.supplyContractDeliveries.map(d =>
    [d.recipientTileIndex, d.deliveredQty, d.grossPayment, d.shortfallPenalty, d.netTransfer]), [
    [tile(before, 'p3'), { n: 2n, d: 1n }, 66, 0, 66],
    [tile(before, 'p2'), { n: 1n, d: 1n }, 17, 25, -8],
  ]);
  assert.deepEqual(['p1', 'p2', 'p3'].map(pid =>
    priced.players[pid].cash - free.players[pid].cash), [58, 8, -66]);
  assert.equal(m.feeReconciliation.discrepancy, 0);
  assert.equal(m.cityEconomicRevenue, free.lastMarketReport.cityEconomicRevenue);
  assert.deepEqual(m.antitrust, free.lastMarketReport.antitrust);
  assert.equal(priced.heat, free.heat);
});

for (const [kind, terms, list, expectedCash] of [
  ['p2p_loan', {
    proposerId: 'p1', counterpartyId: 'p2', borrowerId: 'p2', lenderId: 'p1',
    principal: 300, annualInterestRatePct: 10, maturityYear: 3, pledgedCollateral: [],
  }, 'p2pLoanOffers', 2500],
  ['wager', wager(400, 100), 'wagerOffers', 2200],
]) {
  test('W7-R6 | forecast an incoming ' + kind + ' without using the rival balance', () => {
    const s = play(start(), { type: 'propose_' + kind, ...terms });
    const command = { type: 'accept_' + kind, playerId: 'p2', offerId: s[list][0].id };
    const actual = play(s, command);
    const predicted = previewActions(buildPublicState(s), buildPlayerPrivateState(s, 'p2'), command);
    assert.equal(actual.players.p2.cash, expectedCash);
    assert.equal(predicted.ok, true, JSON.stringify(predicted.error));
    assert.equal(predicted.projectedCashAfterOneTimeCost, actual.players.p2.cash);
  });
}

for (const enabled of [true, false]) {
  test('AC17 | all optional modules ' + (enabled ? 'enabled' : 'disabled') + ', 12 reloads and ledger comparisons', () => {
    let s = start(enabled ? {} : { ...noDraft, insuranceEnabled: false, politicsEnabled: false });
    if (enabled) {
      assert.deepEqual(s.roleDraftOrder, [...s.draftOrder].reverse());
      const roles = { p1: 'builder', p2: 'banker', p3: 'media_mogul', p4: 'infrastructure_king' };
      for (const playerId of s.roleDraftOrder) {
        assert.equal(getCurrentRoleDraftPlayer(s), playerId);
        s = play(s, { type: 'year0_select_role', playerId, role: roles[playerId] });
      }
      const dealt = players.flatMap(p => buildPlayerPrivateState(s, p.id).objectiveCandidates);
      assert.equal(new Set(dealt).size, 8);
      for (const playerId of s.playerOrder) {
        s = play(s, { type: 'year0_select_objective_timeout', playerId });
      }
    }
    assert.equal(s.year, 1);
    s = build(build(s, 'p1', 'I'), 'p2', 'C');
    s = lend(s, 'p2', 'p1', 300, 10, 4, 1000);
    const checkpoints = [];
    for (let y = 1; y <= 12; y++) {
      if (s.electionPending && !s.electionResolved) s = play(s, { type: 'resolve_election' });
      if (y === 2) s = supply(s, 'p2', 90);
      if (y === 3) s = play(s, { type: 'disconnect_player', playerId: 'p4' });
      if (y === 5) assert.equal(s.players.p4.connectionStatus, 'disconnected');
      if (y === 6) {
        assert.equal(s.players.p4.connectionStatus, 'adaptive_takeover');
        s = play(s, { type: 'reconnect_player', playerId: 'p4' });
      }
      s = settle(s);
      const restored = deserializeGameState(serializeGameState(s));
      assert.deepEqual(restored.ledger, s.ledger);
      assert.deepEqual(restored, s);
      checkpoints.push(restored);
      s = y < 12 ? advance(restored) : restored;
    }
    assert.equal(s.phase, 'game_over');
    assert.equal(s.p2pLoans[0].status, 'repaid');
    assert.ok(s.finalScoring);
    assert.equal(checkpoints.some(c => c.activeEvent !== null), enabled);
    const replay = replayFromBundle(createReplayBundle(s));
    for (const c of checkpoints) {
      const snapshot = replay.snapshots[c.commandLog.length];
      assert.deepEqual(snapshot.ledger, c.ledger);
      assert.deepEqual(snapshot, c);
    }
  });
}

// Use real session actions and HTTP responses. The client runs with a small DOM stand-in.
const clientSource = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

function desk(view, buildingType = 'I') {
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, {
      innerHTML: '', classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      style: {}, addEventListener() {}, querySelectorAll: () => [], appendChild() {},
    });
    return nodes.get(id);
  };
  const commands = [];
  const context = {
    document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
    fetch: async (path, options) => {
      if (path.endsWith('/command')) commands.push(JSON.parse(options.body).command);
      return { ok: true, json: async () => ({ sessions: [], ok: false }) };
    },
    setInterval() {}, setTimeout() {}, view, buildingType,
  };
  vm.runInNewContext(clientSource + `
    appState.view = view;
    appState.gameId = view.gameId;
    appState.viewerId = view.viewerId;
    globalThis.submitMisc = () => handleDeskAction({ dataset: { action: 'propose-misc-contract' } });
    appState.selectedTileIndex = view.publicState.tiles.find(t => t.ownerCEO === view.viewerId).index;
    Object.assign(appState.contractForm, { role: 'builder', buildingType, funderContribution: 100 });
    renderContractsTab();
    renderTileTab();
    renderLedgerTab();
    globalThis.handoff = () => openSeatWithPrivacyCheck({
      gameId: view.gameId, viewerId: 'p2', viewerName: 'p2', hotseatPrivacy: true,
      phase: view.publicState.phase, seatKind: 'human'
    });
  `, context);
  // Capture the actual outbound payload before any server can accept the commitment.
  async function propose(kind, subType) {
    for (const [part, value] of Object.entries({
      kind, counterparty: 'p2', year: '4', 'param-a': '50', 'param-b': '100', 'param-c': subType,
    })) el('misc-' + part).value = value;
    await context.submitMisc();
    return commands.at(-1);
  }
  return { html: id => el(id).innerHTML, handoff: context.handoff, propose };
}

async function withTable(run, objectives = false) {
  const store = new WebSessionStore({ nowFn: () => 0 });
  const { gameId } = store.createSession({
    seed: 'r1-client', seats: players.map(p => ({ ...p, kind: 'human' })), hotseatPrivacy: true,
    modules: { rolesEnabled: true, objectivesEnabled: objectives, eventsEnabled: false },
  });
  const server = await startWebServer({ store, port: 0, host: '127.0.0.1' });
  try {
    const api = async (path, data) => {
      const res = await fetch(server.url + '/api/games/' + gameId + path, data ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      } : {});
      const body = await res.json();
      assert.equal(res.status, 200, JSON.stringify(body.error));
      return body.view;
    };
    const get = id => api('/view?viewer=' + id);
    const send = command => api('/command', { viewerId: command.playerId ?? command.proposerId, command });
    const roles = { p1: 'builder', p2: 'banker', p3: 'media_mogul', p4: 'infrastructure_king' };
    let pub = (await get('p1')).publicState;
    for (const tileIndex of [1, 2, 5, 6]) {
      pub = (await send({
        type: 'year0_draft_land', playerId: pub.draftOrder[pub.draftCursor], tileIndex,
      })).publicState;
    }
    for (const playerId of pub.roleDraftOrder) {
      pub = (await send({ type: 'year0_select_role', playerId, role: roles[playerId] })).publicState;
    }
    assert.equal(pub.phase, objectives ? 'year0_objective_draft' : 'phase2_negotiation');
    await run({ get, send, pub, store, gameId });
  } finally {
    await server.close();
  }
}

function job(pub, extra = {}) {
  return {
    type: 'propose_ceo_delegation', proposerId: 'p1', counterpartyId: 'p2',
    ownerId: 'p1', hiredCeo: 'p2', tileIndex: tile(pub, 'p1'), expiresYear: 2,
    fixedSalary: 47, profitSharePct: 15, bonusThresholdP: 121, bonusAmount: 27,
    spendLimit: 150, salaryPaidOnLoss: true, ...extra,
  };
}

test('W7-R5a | the manager is public, bilateral pay and limits stay with the two parties', () =>
  withTable(async ({ get, send, pub }) => {
    const offer = (await send(job(pub))).privateState.ownCeoDelegationOffers[0];
    const manager = await send({ type: 'accept_ceo_delegation', playerId: 'p2', offerId: offer.id });
    assert.equal(manager.privateState.ownCeoDelegationOffers[0].fixedSalary, 47);
    const third = await get('p3');
    assert.deepEqual(third.privateState.ownCeoDelegationOffers, []);
    const t = third.publicState.tiles[offer.tileIndex];
    assert.equal(t.actingCEO, 'p2');
    const terms = ['fixedSalary', 'profitShareNumerator', 'profitShareDenominator', 'bonusThresholdP',
      'bonusAmount', 'salaryPaidOnLoss', 'spendLimit'];
    assert.deepEqual(terms.filter(k => Object.hasOwn(t.ceoDelegation ?? {}, k)), []);
  }));

test('W7-R5b | scrub the private Year 0 cards when handing the device to the next player', () =>
  withTable(async ({ get }) => {
    const view = await get('p1');
    const d = desk(view);
    const cards = view.privateState.objectiveCandidates;
    const remaining = () => cards.filter(id => d.html('tile-actions-card').includes(id));
    assert.equal(remaining().length, 2);
    await d.handoff();
    assert.deepEqual(remaining(), []);
  }, true));

test('W7-R7a | a Builder sees a $120 I1 contract with a $20 shortfall before sending', () =>
  withTable(async ({ get, send, pub }) => {
    const html = desk(await get('p1')).html('conditional-contract-panel');
    const offer = (await send({
      type: 'propose_conditional_construction', proposerId: 'p1', counterpartyId: 'p2',
      builderPlayerId: 'p1', funderPlayerId: 'p2', tileIndex: tile(pub, 'p1'),
      action: 'build', buildingType: 'I', funderContribution: 100,
    })).privateState.ownConditionalConstructionOffers[0];
    assert.equal(offer.totalCost, 120);
    const quote = html.split('Total Cost:').at(-1).split('+ 1 AP')[0].replace(/<[^>]+>/g, '');
    assert.deepEqual(quote.match(/\$\d+/g), ['$120', '$20']);
  }));

test('W7-R7b | the borrower can offer at most the 7,500 remaining shares on the desk', () =>
  withTable(async ({ send, pub }) => {
    const offer = (await send({
      type: 'propose_p2p_loan', proposerId: 'p2', counterpartyId: 'p1',
      lenderId: 'p2', borrowerId: 'p1', principal: 300, annualInterestRatePct: 10, maturityYear: 3,
      pledgedCollateral: [{ tileIndex: tile(pub, 'p1'), shareAmount: 2500 }],
    })).privateState.ownP2PLoanOffers[0];
    const view = await send({ type: 'accept_p2p_loan', playerId: 'p1', offerId: offer.id });
    assert.equal(view.privateState.ownP2PLoans[0].status, 'active');
    const html = desk(view).html('direct-trade-panel');
    assert.equal(html.match(/id="trade-shares"[^>]*max="(\d+)"/)?.[1], '7500');
  }));

async function offerPanel(alternate, kind) {
  let panel;
  await withTable(async ({ send, get, pub }) => {
    const cmd = kind === 'wager'
      ? { type: 'propose_wager', ...wager(150, alternate ? 987 : 123) }
      : job(pub, alternate ? { salaryPaidOnLoss: false, bonusThresholdP: 333, bonusAmount: 77 } : {});
    await send(cmd);
    const v = await get('p2');
    const incoming = kind === 'wager' ? v.privateState.ownWagerOffers : v.privateState.ownCeoDelegationOffers;
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0].status, 'open');
    panel = desk(v).html('advanced-contracts-panel');
    assert.ok(panel.includes('Accept') && panel.includes(incoming[0].id));
  });
  return panel.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

for (const kind of ['wager', 'delegation']) {
  test('W7-R8 | changing material ' + kind + ' terms must change the incoming offer text', async () => {
    const first = await offerPanel(false, kind);
    const second = await offerPanel(true, kind);
    assert.ok(first !== second, 'Different financial commitments have identical visible offer text');
  });
}

test('AC16 / W7-R5a | private CEO salaries must not vary an outsider forecast', () => {
  const before = advance(settle(build(start(), 'p1', 'I')));
  const forecasts = [10, 47].map(fixedSalary => {
    const s = delegate(before, { fixedSalary, profitSharePct: 0, bonusAmount: 0 });
    const forecast = previewActions(buildPublicState(s), buildPlayerPrivateState(s, 'p3'), []);
    assert.equal(forecast.ok, true);
    return forecast;
  });
  const fee = v => v.portfolioImpact.afterReport.tiles[tile(before, 'p1')].ceoFee;
  assert.equal(fee(forecasts[0]), fee(forecasts[1]));
  assert.deepEqual(forecasts[0], forecasts[1]);
});

test('07F | a disconnected bidder keeps the bid and loan but cannot add an action', () => {
  const s = lend(start(), 'p1', 'p2', 300, 10, 4, 1000);
  const bid = play(s, { type: 'submit_sealed_bid', playerId: 'p2', primaryTile: 9, primaryBid: 400 });
  const gone = play(bid, { type: 'disconnect_player', playerId: 'p2' });
  assert.equal(gone.players.p2.lockedCash, 400);
  const extra = applyCommand(gone, { type: 'bank_borrow', playerId: 'p2', amount: 50 });
  assert.equal(extra.ok, false);
  assert.equal(extra.error.code, 'PLAYER_DISCONNECTED');
  const result = settle(gone);
  assert.equal(result.tiles[9].ownerCEO, 'p2');
  assert.equal(result.p2pLoans[0].interestPaidTotal, 30);
  assert.equal(result.players.p2.lockedCash, 0);
});

for (const count of [5, 6]) {
  test('07B/07D | ' + count + ' seats, exact fractional deliveries and separately rounded payments', () => {
    const seats = [...players, { id: 'p5', name: 'p5' }, { id: 'p6', name: 'p6' }].slice(0, count);
    let s = createGame({ seed: 'fractional-' + count, players: seats, config: buildWave07Config({ modules: noDraft }) });
    for (const tileIndex of [1, 2, 3, 5, 6, 7].slice(0, count)) {
      s = play(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s), tileIndex });
    }
    for (const p of seats) s = build(s, p.id, p.id === 'p2' ? 'C' : 'I');
    const result = settle(supply(advance(settle(s)), 'p2', 99, 25));
    const m = result.lastMarketReport;
    const d = m.supplyContractDeliveries[0];
    assert.deepEqual(d.deliveredQty, count === 5 ? { n: 3n, d: 2n } : { n: 6n, d: 5n });
    assert.deepEqual([d.grossPayment, d.shortfallPenalty], count === 5 ? [49, 13] : [39, 20]);
    assert.equal(m.feeReconciliation.discrepancy, 0);
    assert.equal(Object.values(m.tiles).reduce((n, t) => n + (t.supplyContractNetCash ?? 0), 0), 0);
  });
}

test('W7-R8 | typing a different pledge subtype must not silently submit non-aggression', () =>
  withTable(async ({ get }) => {
    const d = desk(await get('p1'));
    const sent = await d.propose('political_pledge', 'vote_no_confidence');
    assert.ok(sent === undefined || sent.commitment?.kind === 'vote_no_confidence',
      'Submitted commitment ' + JSON.stringify(sent?.commitment));
  }));
