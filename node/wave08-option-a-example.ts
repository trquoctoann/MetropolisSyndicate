import {
  applyCommand,
  assertStateInvariants,
  buildPlayerPrivateState,
  buildPublicState,
  buildWave08Config,
  createGame,
  createReplayBundle,
  deserializeReplayBundle,
  getCurrentDraftPlayer,
  getCurrentRoleDraftPlayer,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';

function step(state: GameState, cmd: GameCommand): GameState {
  const res = applyCommand(state, cmd);
  if (!res.ok) {
    throw new Error(`Command ${cmd.type} failed: [${res.error.code}] ${res.error.message}`);
  }
  assertStateInvariants(res.state);
  return res.state;
}

const config = buildWave08Config();
const players = [
  { id: 'p1', name: 'Alice' },
  { id: 'p2', name: 'Bob' },
  { id: 'p3', name: 'Clara' },
  { id: 'p4', name: 'Devon' },
] as const;

let state = createGame({
  seed: 'wave08-option-a-example-01',
  config,
  players,
});

// Year 0: Land draft, reverse-order role draft, and private secret objectives.
for (const tileIndex of [1, 2, 5, 6]) {
  state = step(state, {
    type: 'year0_draft_land',
    playerId: getCurrentDraftPlayer(state)!,
    tileIndex,
  });
}
while (state.phase === 'year0_role_draft') {
  const active = getCurrentRoleDraftPlayer(state)!;
  state = step(state, {
    type: 'year0_select_role',
    playerId: active,
    role: state.availableRoles[0]!,
  });
}
for (const pid of state.playerOrder) {
  const priv = buildPlayerPrivateState(state, pid);
  state = step(state, {
    type: 'year0_select_objective',
    playerId: pid,
    objective: priv.objectiveCandidates[0]!,
  });
}

const p1Tile = state.tiles.find((t) => t.ownerCEO === 'p1')!.index;

// Year 1: Delegate p1's plot to p2 with guaranteed salary on loss ($100), then execute a minority sale
// (control unchanged -> delegation preserved) followed by a majority sale (control flips p1 -> p3 -> Option A auto-terminates).
state = step(state, {
  type: 'propose_ceo_delegation',
  proposerId: 'p1',
  counterpartyId: 'p2',
  ownerId: 'p1',
  hiredCeo: 'p2',
  tileIndex: p1Tile,
  expiresYear: 6,
  fixedSalary: 100,
  profitSharePct: 15,
  salaryPaidOnLoss: true,
});
state = step(state, {
  type: 'accept_ceo_delegation',
  playerId: 'p2',
  offerId: state.ceoDelegationOffers.at(-1)!.id,
});

// Minority transfer (3,000 shares): ownerCEO remains p1, delegation stays active.
state = step(state, {
  type: 'propose_direct_trade',
  proposerId: 'p1',
  counterpartyId: 'p3',
  sellerId: 'p1',
  buyerId: 'p3',
  tileIndex: p1Tile,
  shareAmount: 3000,
  cashPrice: 90,
});
state = step(state, {
  type: 'accept_direct_trade',
  playerId: 'p3',
  offerId: state.directTradeOffers.at(-1)!.id,
});
const preservedAfterMinority = state.tiles[p1Tile]!.ceoDelegation !== null;

// Majority transfer (+3,000 shares -> p3 holds 6,000 vs p1 4,000): ownerCEO flips p1 -> p3!
state = step(state, {
  type: 'propose_direct_trade',
  proposerId: 'p1',
  counterpartyId: 'p3',
  sellerId: 'p1',
  buyerId: 'p3',
  tileIndex: p1Tile,
  shareAmount: 3000,
  cashPrice: 90,
});
state = step(state, {
  type: 'accept_direct_trade',
  playerId: 'p3',
  offerId: state.directTradeOffers.at(-1)!.id,
});
const terminatedAfterFlip =
  state.tiles[p1Tile]!.ownerCEO === 'p3' &&
  state.tiles[p1Tile]!.actingCEO === 'p3' &&
  state.tiles[p1Tile]!.ceoDelegation === null;

// Settle Year 1 and advance cleanly through Year 12 game_over.
for (let y = 1; y <= 12; y++) {
  if (state.electionPending && !state.electionResolved) {
    state = step(state, { type: 'resolve_election' });
  }
  state = step(state, { type: 'settle_year' });
  if (y < 12) {
    state = step(state, { type: 'advance_next_year' });
  }
}

const bundle = createReplayBundle(state);
const bundleJson = serializeReplayBundle(bundle);
const replayed = replayFromBundle(deserializeReplayBundle(bundleJson), undefined, true);
const replayMatches = serializeGameState(replayed.finalState) === serializeGameState(state);

const p3Notices = buildPlayerPrivateState(state, 'p3').ownDelegationNotifications;
const pubTerm = buildPublicState(state).publicLedger.find(
  (e) => e.kind === 'ceo_delegation_terminated',
);

if (!preservedAfterMinority || !terminatedAfterFlip || !replayMatches || p3Notices.length === 0 || !pubTerm) {
  throw new Error('Wave 08 Option A example verification failed');
}

console.log('=== Metropolis Syndicate · Wave 08 Option A & Schema 1.3.0 Example ===');
console.log(`Seed: ${state.seed} | Schema: ${state.config.schemaVersion} | Commands: ${bundle.commands.length}`);
console.log(`Tile #${p1Tile} preserved on minority trade: ${preservedAfterMinority}`);
console.log(`Tile #${p1Tile} auto-terminated on majority flip (p1 -> p3): ${terminatedAfterFlip}`);
console.log(`Sanitized public termination detail: ${JSON.stringify(pubTerm.detail)}`);
console.log(`Affected p3 notifications: ${p3Notices.length} (cause=${p3Notices[0]!.cause})`);
const topRanking = state.finalScoring!.rankings[0]!;
console.log(
  `Final Year 12 Leader: ${topRanking.playerId} (Legacy=${topRanking.legacyScore}) | Replay Verified: ${replayMatches}`,
);
console.log('WAVE08_REPLAY_OK');
