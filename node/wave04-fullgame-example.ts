import { resolve } from 'node:path';
import {
  applyCommand,
  assertStateInvariants,
  createGame,
  deserializeGameState,
  replayFromBundle,
  serializeGameState,
} from '../engine/index.ts';
import { loadReplayBundleFromFile } from './load-config.ts';

function main(): void {
  const bundlePath = resolve('examples/wave04-fullgame-sample.json');
  const bundle = loadReplayBundleFromFile(bundlePath);

  const run1 = replayFromBundle(bundle, undefined, true);
  const run2 = replayFromBundle(bundle, undefined, true);

  if (serializeGameState(run1.finalState) !== serializeGameState(run2.finalState)) {
    throw new Error('Determinism check failed: Wave 04 replay runs diverged!');
  }

  // AC17 save/reload verification at every settlement checkpoint through final scoring.
  let live = createGame({
    seed: bundle.seed,
    players: bundle.players,
    ...(bundle.config !== undefined ? { config: bundle.config } : {}),
  });
  let settlementChecks = 0;

  for (let i = 0; i < bundle.commands.length; i++) {
    const cmd = bundle.commands[i]!;
    const res = applyCommand(live, cmd);
    if (!res.ok) {
      throw new Error(`Command #${i + 1} (${cmd.type}) failed: [${res.error.code}] ${res.error.message}`);
    }
    live = res.state;
    assertStateInvariants(live);
    if (live.phase === 'phase3_year_complete' || live.phase === 'game_over') {
      settlementChecks++;
      const reloaded = deserializeGameState(serializeGameState(live));
      assertStateInvariants(reloaded);
      if (serializeGameState(reloaded) !== serializeGameState(run1.snapshots[i + 1]!)) {
        throw new Error(`AC17 checkpoint mismatch at Year ${live.year} command #${i + 1}`);
      }
      live = reloaded;
    }
  }

  const final = run1.finalState;
  const scoring = final.finalScoring;
  if (!scoring) {
    throw new Error('Expected finalScoring at end of Year 12');
  }

  console.log('=== Metropolis Syndicate · Wave 04 Full-Game Politics & Replay Example ===');
  console.log(`Seed: ${final.seed}`);
  console.log(
    `Final state: Year ${final.year}, phase=${final.phase}, H=${final.heat}, macro=${final.macroState}`,
  );
  console.log(
    `Commands: ${final.commandLog.length}, Ledger entries: ${final.ledger.length}, Settlement save/reload checks: ${settlementChecks}`,
  );
  console.log(
    `City budget: actual=$${final.actualCityBudget}, published=$${final.publishedCityBudget}, Completed terms: ${final.completedTerms.length}`,
  );
  console.log('');

  console.log('--- Completed Political Terms ---');
  for (const t of final.completedTerms) {
    console.log(
      `Term #${t.termId} (Y${t.startYear}-Y${t.closedYear}): mayor=${t.mayorId}, special=${String(t.isSpecialTerm)}, removed=${String(t.removedMidterm)}, opDelta=$${t.operatingBudgetDelta}, supremeLeader=${String(t.qualifiedForSupremeLeader)}`,
    );
  }
  console.log('');

  console.log('--- Final Legacy Rankings ---');
  for (const r of scoring.rankings) {
    const p = final.players[r.playerId]!;
    console.log(
      `#${r.rank} ${r.playerId} (${p.name}): LegacyScore=${r.legacyScore} (cash=$${r.cash}, prop=$${r.propertyValue}, credit=${r.creditScore}, audits=${p.successfulAudits}, supremeLeader=${String(p.supremeLeaderQualified)})`,
    );
  }
  console.log('');
  console.log('WAVE04_FULLGAME_REPLAY_OK');
}

main();
