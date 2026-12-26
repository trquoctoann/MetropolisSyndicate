import { resolve } from 'node:path';
import { computeTileBookValue } from '../engine/map.ts';
import { replayFromBundle, serializeGameState } from '../engine/replay.ts';
import { getFreeCash } from '../engine/state.ts';
import { loadConfigFromFile, loadReplayBundleFromFile } from './load-config.ts';

function main(): void {
  const configPath = resolve('config/default-v2.2.1.json');
  const bundlePath = resolve('examples/wave01-sample-replay.json');

  const config = loadConfigFromFile(configPath);
  const bundle = loadReplayBundleFromFile(bundlePath);

  const run1 = replayFromBundle(bundle, config, true);
  const run2 = replayFromBundle(bundle, config, true);

  const json1 = serializeGameState(run1.finalState);
  const json2 = serializeGameState(run2.finalState);
  if (json1 !== json2) {
    throw new Error('Determinism check failed: replay runs diverged!');
  }

  const final = run1.finalState;

  console.log('=== Metropolis Syndicate · Wave 01 Replay Example ===');
  console.log(`Seed: ${final.seed}`);
  console.log(`Config version: ${final.configVersion} (GDD ${final.gddVersion})`);
  console.log(`Year 0 draftOrder (= Year 1 tieOrder): ${final.draftOrder.join(' -> ')}`);
  console.log(`Final state: Year ${final.year}, phase=${final.phase}, tieOrder=${final.tieOrder.join(' -> ')}`);
  console.log(`Commands executed: ${final.commandLog.length}, Ledger entries: ${final.ledger.length}`);
  console.log('');

  console.log('--- Players ---');
  for (const id of final.playerOrder) {
    const p = final.players[id]!;
    console.log(
      `${p.id} (${p.name}): cash=$${p.cash}, locked=$${p.lockedCash}, free=$${getFreeCash(p)}, credit=${p.creditScore}, AP=${p.apRemaining}`,
    );
  }
  console.log('');

  console.log('--- Owned Tiles ---');
  for (const t of final.tiles) {
    if (t.totalShares <= 0) continue;
    const bLabel = t.building
      ? `${t.building.type}${t.building.level} (cost=$${t.building.cumulativeListCost})`
      : t.kind === 'hub'
        ? 'HUB'
        : 'EMPTY';
    const book = computeTileBookValue(t, config);
    const sharePairs = Object.entries(t.shares)
      .map(([pid, cnt]) => `${pid}:${cnt}`)
      .join(', ');
    console.log(
      `Tile #${String(t.index).padStart(2, '0')} (${t.name}): ${bLabel}, A=${t.attraction}, Book=$${book}, CEO=${String(t.ownerCEO)}, acquiredY=${String(t.acquiredYear)}, shares=[${sharePairs}]/${t.totalShares}`,
    );
  }
  console.log('');
  console.log('REPLAY_DETERMINISTIC_OK');
}

main();
