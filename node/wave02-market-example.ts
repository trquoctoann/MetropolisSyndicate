import { resolve } from 'node:path';
import { replayFromBundle, serializeGameState } from '../engine/replay.ts';
import { getFreeCash } from '../engine/state.ts';
import { loadConfigFromFile, loadReplayBundleFromFile } from './load-config.ts';

function main(): void {
  const configPath = resolve('config/default-v2.2.1.json');
  const bundlePath = resolve('examples/wave02-market-sample.json');

  const config = loadConfigFromFile(configPath);
  const bundle = loadReplayBundleFromFile(bundlePath);

  const run1 = replayFromBundle(bundle, config, true);
  const run2 = replayFromBundle(bundle, config, true);

  if (serializeGameState(run1.finalState) !== serializeGameState(run2.finalState)) {
    throw new Error('Determinism check failed: Wave 02 replay runs diverged!');
  }

  const final = run1.finalState;
  const market = final.lastMarketReport!;
  const fees = market.feeReconciliation;

  console.log('=== Metropolis Syndicate · Wave 02 Market Replay Example ===');
  console.log(`Seed: ${final.seed}`);
  console.log(`Final state: Year ${final.year}, phase=${final.phase}, macro=${final.macroState}`);
  console.log(`Commands: ${final.commandLog.length}, Ledger entries: ${final.ledger.length}`);
  console.log(
    `City economic revenue: $${market.cityEconomicRevenue}, City budget (NPC fees): $${final.actualCityBudget}`,
  );
  console.log(
    `Spot fee reconciliation: collected=$${fees.totalCommercialSpotFees}, localI=$${fees.totalLocalIndustrialFees}, exportI=$${fees.totalExportIndustrialFees}, hubTransport=$${fees.totalHubTransportFees}, npc=$${fees.totalNpcBudgetFees}, discrepancy=$${fees.discrepancy}`,
  );
  console.log('');

  console.log('--- Players ---');
  for (const id of final.playerOrder) {
    const p = final.players[id]!;
    const anti = market.antitrust.players[id]!;
    const pctDisplay =
      anti.totalCityRevenue > 0
        ? (
            (100 * Number(anti.ownedRevenue.n)) /
            Number(anti.ownedRevenue.d * BigInt(anti.totalCityRevenue))
          ).toFixed(2)
        : '0.00';
    console.log(
      `${p.id} (${p.name}): cash=$${p.cash}, free=$${getFreeCash(p)}, m=${market.adminManagedCounts[id]}, adminRate=${market.adminRatesPct[id]}%, antitrustShare=${pctDisplay}% (qualifies=${String(anti.qualifies)})`,
    );
  }
  console.log('');
  console.log('WAVE02_REPLAY_DETERMINISTIC_OK');
}

main();
