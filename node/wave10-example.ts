import assert from 'node:assert/strict';
import {
  buildWave10Config,
  createReplayBundle,
  deserializeReplayBundle,
  replayFromBundle,
  serializeGameState,
  serializeReplayBundle,
  assertStateInvariants,
} from '../engine/index.ts';
import { ALL_BOT_STRATEGIES, runSimulatedGame } from '../sim/index.ts';

/**
 * Wave 10 Deterministic 12-Year Example with Optional Municipal Service Tenders Enabled.
 *
 * Uses schemaVersion 1.4.0 (municipalTendersEnabled: true) and ReplayBundle formatVersion 1.1.0.
 * Runs a complete 4-player 12-year game with AC16-isolated bots, verifies Year 9 post-reconciliation
 * funding, Year 10–12 municipal tender awards/releases, zero Year 12 reserve/holds, invariants, and
 * exact JSON ReplayBundle round-trip playback.
 */
const config = buildWave10Config({ modules: { municipalTendersEnabled: true } });
const seed = 'wave10-tenders-example-01';
const seats = [
  { playerId: 'p1', name: 'Alice', strategy: ALL_BOT_STRATEGIES[0]! },
  { playerId: 'p2', name: 'Bob', strategy: ALL_BOT_STRATEGIES[1]! },
  { playerId: 'p3', name: 'Clara', strategy: ALL_BOT_STRATEGIES[2]! },
  { playerId: 'p4', name: 'Devon', strategy: ALL_BOT_STRATEGIES[3]! },
] as const;

const result = runSimulatedGame({
  seed,
  config,
  seats,
  verifyInvariants: true,
  verifyReplay: true,
});

const finalState = result.finalState;
assertStateInvariants(finalState);
assert.equal(finalState.phase, 'game_over');
assert.equal(finalState.year, 12);
const mt = finalState.municipalTenders;
assert.ok(mt !== null && mt !== undefined, 'Expected municipalTenders state when enabled');
assert.equal(mt.status, 'active');
assert.equal(mt.remainingReserve, 0);
assert.equal(
  finalState.escrowHolds.filter((h) => h.purpose === 'municipal_tender').length,
  0,
);

const bundle = createReplayBundle(finalState);
assert.equal(bundle.formatVersion, '1.1.0');
assert.equal(bundle.config?.schemaVersion, '1.4.0');

const serialized = serializeReplayBundle(bundle);
const parsed = deserializeReplayBundle(serialized);
const replayed = replayFromBundle(parsed, undefined, true);
assert.equal(serializeGameState(replayed.finalState), serializeGameState(finalState));
assert.equal(replayed.finalState.ledger.length, finalState.ledger.length);

const awardedPkgs = mt.packages.filter((p) => p.status === 'awarded');
const unfilledPkgs = mt.packages.filter((p) => p.status === 'unfilled');
const totalBids = mt.bids.length;
const totalPaid = awardedPkgs.reduce((acc, p) => acc + (p.winningQuote ?? 0), 0);
const totalReleased = mt.packages.reduce((acc, p) => acc + p.unusedReleased, 0);

console.log(
  JSON.stringify(
    {
      example: 'wave10-municipal-tenders-12year',
      seed,
      schemaVersion: config.schemaVersion,
      replayFormatVersion: bundle.formatVersion,
      commandsAccepted: result.telemetry.totalCommandsAccepted,
      commandsRejected: result.telemetry.totalCommandsRejected,
      ledgerEntries: finalState.ledger.length,
      year9Funding: {
        status: mt.status,
        reconciledBudgetBase: mt.reconciledBudgetBase,
        packagesPerYear: mt.packagesPerYear,
        ceiling: mt.ceiling,
        initialReserve: mt.initialReserve,
        remainingReserveAtYear12: mt.remainingReserve,
      },
      tenderSummary: {
        totalPackages: mt.packages.length,
        awardedPackages: awardedPkgs.length,
        unfilledPackages: unfilledPkgs.length,
        totalBidsSubmitted: totalBids,
        totalInvoicesPaid: totalPaid,
        totalUnusedReleased: totalReleased,
        packages: mt.packages.map((p) => ({
          year: p.year,
          key: p.key,
          districts: p.districts,
          ceiling: p.ceiling,
          eligibleCount: p.eligiblePlayerIds.length,
          validBidCount: p.validBidCount,
          status: p.status,
          winnerId: p.winnerId,
          winningQuote: p.winningQuote,
          unusedReleased: p.unusedReleased,
        })),
      },
      winnerIds: result.telemetry.winnerIds,
      finalRankings: result.telemetry.finalRankings.map((r) => ({
        rank: r.rank,
        playerId: r.playerId,
        legacyScore: r.legacyScore,
        cash: r.cash,
      })),
      replayVerified: true,
    },
    null,
    2,
  ),
);
