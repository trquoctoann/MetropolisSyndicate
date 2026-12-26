import { readFileSync } from 'node:fs';
import { validateConfig } from '../engine/config.ts';
import { deserializeReplayBundle } from '../engine/replay.ts';
import type { GameConfig, ReplayBundle } from '../engine/types.ts';

export function loadConfigFromFile(filePath: string): GameConfig {
  const rawText = readFileSync(filePath, 'utf8');
  const parsed: unknown = JSON.parse(rawText);
  return validateConfig(parsed);
}

export function loadReplayBundleFromFile(filePath: string): ReplayBundle {
  const rawText = readFileSync(filePath, 'utf8');
  return deserializeReplayBundle(rawText);
}
