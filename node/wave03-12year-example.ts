import { resolve } from 'node:path';
import { replayFromBundle, serializeGameState } from '../engine/replay.ts';
import { loadConfigFromFile, loadReplayBundleFromFile } from './load-config.ts';

function main(): void {
  const configPath = resolve('config/default-v2.2.1.json');
  const bundlePath = resolve('examples/wave03-12year-sample.json');

  const config = loadConfigFromFile(configPath);
  const bundle = loadReplayBundleFromFile(bundlePath);

  const run1 = replayFromBundle(bundle, config, true);
  const run2 = replayFromBundle(bundle, config, true);

  if (serializeGameState(run1.finalState) !== serializeGameState(run2.finalState)) {
    throw new Error('Determinism check failed: Wave 03 12-year replay runs diverged!');
  }

  const final = run1.finalState;
  const scoring = final.finalScoring;
  if (!scoring) {
    throw new Error('Expected finalScoring at end of Year 12');
  }

  console.log('=== Metropolis Syndicate · Wave 03 12-Year Replay Example ===');
  console.log(`Seed: ${final.seed}`);
  console.log(
    `Final state: Year ${final.year}, phase=${final.phase}, H=${final.heat}, macro=${final.macroState}`,
  );
  console.log(
    `Commands: ${final.commandLog.length}, Ledger entries: ${final.ledger.length}, City budget: $${final.actualCityBudget}`,
  );
  console.log('');

  console.log('--- Annual Macro Timeline ---');
  for (const snap of run1.snapshots) {
    const rep = snap.lastAnnualSettlement;
    if (
      rep &&
      (snap.phase === 'phase3_year_complete' || snap.phase === 'game_over') &&
      rep.year === snap.year
    ) {
      console.log(
        `Year ${String(rep.year).padStart(2, ' ')}: H ${rep.openingHeat}->${rep.closingHeat} (${rep.nextMacroState}), B=$${rep.constructionSpendB}, L=$${rep.netVoluntaryDebtL}, rev=$${rep.cityEconomicRevenue}, tax=$${rep.totalWealthTaxCollected}`,
      );
    }
  }
  console.log('');

  console.log('--- Final Legacy Rankings ---');
  for (const r of scoring.rankings) {
    const p = final.players[r.playerId]!;
    console.log(
      `#${r.rank} ${r.playerId} (${p.name}): LegacyScore=${r.legacyScore} (cash=$${r.cash}, prop=$${r.propertyValue}, debt=$${r.totalDebt}, prestige=${r.prestige}, credit=${r.creditScore}, ch11=${r.bankruptcyCount})`,
    );
  }
  console.log('');
  console.log('WAVE03_12YEAR_REPLAY_OK');
}

main();
