import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_CONFIG,
  ConfigValidationError,
  allocateHamilton,
  assertStateInvariants,
  computeBookValue,
  computeTileBookValue,
  configureScenarioTile,
  createGame,
  deserializeExactJson,
  rational,
  serializeExactJson,
  validateConfig,
} from '../engine/index.ts';
import { loadConfigFromFile } from '../node/load-config.ts';

const FOUR_PLAYERS = [
  { id: 'p1', name: 'An' },
  { id: 'p2', name: 'Binh' },
  { id: 'p3', name: 'Chi' },
  { id: 'p4', name: 'Dung' },
] as const;

describe('Foundation, Config, Math, Map & AC06 / AC18', () => {
  it('engine/ is browser-safe: no node:* imports, Math.random, or system clock calls', () => {
    const engineDir = resolve('engine');
    const files = readdirSync(engineDir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 10);
    for (const file of files) {
      const rawSrc = readFileSync(join(engineDir, file), 'utf8');
      // Strip block and line comments before checking for forbidden runtime APIs.
      const codeOnly = rawSrc
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(codeOnly, /['"]node:/, `${file} must not import node:* modules`);
      assert.doesNotMatch(codeOnly, /Math\.random\s*\(/, `${file} must not call Math.random()`);
      assert.doesNotMatch(
        codeOnly,
        /\bDate\.(now|parse)\b|\bnew\s+Date\b/,
        `${file} must not read system clock`,
      );
      assert.doesNotMatch(codeOnly, /\bprocess\./, `${file} must not reference Node process global`);
    }
  });

  it('loads and validates versioned JSON config from disk with prototype defaults', () => {
    const loaded = loadConfigFromFile(resolve('config/default-v2.2.1.json'));
    assert.equal(loaded.schemaVersion, '1.1.0');
    assert.equal(loaded.configVersion, '2.2.1');
    assert.equal(loaded.gddVersion, '2.2.1');
    assert.deepEqual(loaded.rules, {
      creditCheckMode: 'both_ends',
      antitrustRevenueBasis: 'post_fee',
      antitrustIncludeHubs: true,
    });
    assert.deepEqual(loaded.modules, {
      rolesEnabled: false,
      objectivesEnabled: false,
      politicsEnabled: false,
      insuranceEnabled: false,
      eventsEnabled: false,
    });
    assert.deepEqual(loaded, DEFAULT_CONFIG);
  });

  it('rejects invalid configs (bad schemaVersion, overlapping tiles, non-divisible Book prices)', () => {
    const badSchema = { ...structuredClone(DEFAULT_CONFIG), schemaVersion: '9.9.9' };
    assert.throws(() => validateConfig(badSchema), ConfigValidationError);

    const badDivisibility = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown>;
    const mapObj = badDivisibility.map as { districts: Array<{ landBasePrice: number }> };
    mapObj.districts[0]!.landBasePrice = 305; // 305 * (20 + 1) / 20 = 320.25 -> not integer!
    assert.throws(() => validateConfig(badDivisibility), ConfigValidationError);

    const overlapTiles = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown>;
    const mapObj2 = overlapTiles.map as { corners: Array<{ index: number }> };
    mapObj2.corners[1]!.index = 0;
    assert.throws(() => validateConfig(overlapTiles), ConfigValidationError);

    const badMarketSplit = structuredClone(DEFAULT_CONFIG) as unknown as {
      market: { industrialBaseFloorNumerator: number };
    };
    badMarketSplit.market.industrialBaseFloorNumerator = 50; // 50 + 60 != 100
    assert.throws(() => validateConfig(badMarketSplit), ConfigValidationError);

    const badMacro = structuredClone(DEFAULT_CONFIG) as unknown as {
      macro: { boom: { denominator: number } };
    };
    badMacro.macro.boom.denominator = 0;
    assert.throws(() => validateConfig(badMacro), ConfigValidationError);
  });

  it('initializes 4, 5, and 6-player boards with exact 32-tile layout and starting values', () => {
    for (const count of [4, 5, 6] as const) {
      const players = Array.from({ length: count }, (_, i) => ({
        id: `p${i + 1}`,
        name: `Player ${i + 1}`,
      }));
      const state = createGame({ seed: `init-seed-${count}`, players });
      assertStateInvariants(state, DEFAULT_CONFIG);

      assert.equal(state.tiles.length, 32);
      assert.equal(state.year, 0);
      assert.equal(state.phase, 'year0_land_draft');
      assert.equal(state.heat, 40);
      assert.equal(state.isRecession, false);
      assert.equal(state.macroState, 'boom');
      assert.deepEqual(state.tieOrder, state.draftOrder);

      // Verify exact corner, hub, and buildable indices from GDD Section 2.
      const corners = state.tiles.filter((t) => t.kind === 'corner').map((t) => t.index);
      const hubs = state.tiles.filter((t) => t.kind === 'hub').map((t) => t.index);
      const buildable = state.tiles.filter((t) => t.kind === 'buildable').map((t) => t.index);
      assert.deepEqual(corners, [0, 8, 16, 24]);
      assert.deepEqual(hubs, [4, 12, 20, 28]);
      assert.equal(buildable.length, 24);
      assert.deepEqual(buildable, [
        1, 2, 3, 5, 6, 7,
        9, 10, 11, 13, 14, 15,
        17, 18, 19, 21, 22, 23,
        25, 26, 27, 29, 30, 31,
      ]);

      for (const p of Object.values(state.players)) {
        assert.equal(p.cash, 2500);
        assert.equal(p.lockedCash, 0);
        assert.equal(p.creditScore, 700);
        assert.equal(p.bankDebt, 0);
        assert.equal(p.prestige, 0);
        assert.equal(p.extraVotes, 0);
        assert.equal(p.bankruptcyCount, 0);
        assert.equal(p.loanBanYears, 0);
        assert.equal(p.apRemaining, 3);
        assert.equal(p.autoFundLimit, 0);
        assert.equal(p.role, null);
        assert.equal(p.secretObjective, null);
        assert.deepEqual(p.objectiveCandidates, []);
      }
    }

    // Reject < 4 or > 6 players and duplicate IDs.
    assert.throws(() =>
      createGame({ seed: 'bad', players: FOUR_PLAYERS.slice(0, 3) }),
    );
    assert.throws(() =>
      createGame({
        seed: 'bad',
        players: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
      }),
    );
    assert.throws(() =>
      createGame({
        seed: 'bad',
        players: [
          { id: 'p1', name: 'A' },
          { id: 'p1', name: 'B' },
          { id: 'p3', name: 'C' },
          { id: 'p4', name: 'D' },
        ],
      }),
    );
  });

  it('AC06: Hamilton allocates $17 across 1/1/1 weights as 6/6/5 by priority order and handles losses', () => {
    const alloc = allocateHamilton(17, [
      { key: 'second', weight: 1, priorityRank: 1 },
      { key: 'third', weight: 1, priorityRank: 2 },
      { key: 'first', weight: 1, priorityRank: 0 },
    ]);
    assert.equal(alloc.get('first'), 6);
    assert.equal(alloc.get('second'), 6);
    assert.equal(alloc.get('third'), 5);
    const total = [...alloc.values()].reduce((a, b) => a + b, 0);
    assert.equal(total, 17);

    // GDD Section 1: losses allocate absolute value then negate.
    const lossAlloc = allocateHamilton(-17, [
      { key: 'first', weight: 1, priorityRank: 0 },
      { key: 'second', weight: 1, priorityRank: 1 },
      { key: 'third', weight: 1, priorityRank: 2 },
    ]);
    assert.equal(lossAlloc.get('first'), -6);
    assert.equal(lossAlloc.get('second'), -6);
    assert.equal(lossAlloc.get('third'), -5);
  });

  it('AC18: Q2 tile with A = 3 and build cost 0 or 350 computes exact Book $460 and $705 on real board', () => {
    // Verify floating-point hazard exists in IEEE 754 naive arithmetic.
    assert.equal(Math.floor(400 * (1 + 0.05 * 3) + 0.7 * 0), 459);
    assert.equal(Math.floor(400 * (1 + 0.05 * 3) + 0.7 * 350), 704);

    // Build real board scenario: Q2 tile 9 next to corner 8 and tile 10 with P2 (+3 attraction -> A = 3).
    let state = createGame({ seed: 'ac18-seed', players: FOUR_PLAYERS });
    state = configureScenarioTile(state, {
      tileIndex: 10,
      shares: { p2: 10000 },
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { p1: 10000 },
      building: null,
    });

    const tile9Empty = state.tiles[9]!;
    assert.equal(tile9Empty.basePrice, 400);
    assert.equal(tile9Empty.attraction, 3);
    assert.equal(computeTileBookValue(tile9Empty, DEFAULT_CONFIG), 460);

    // Now place R2 (listPrice = 350) on tile 9 with same A = 3.
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { p1: 10000 },
      building: { type: 'R', level: 2, cumulativeListCost: 350, profitHistory: [] },
    });
    const tile9R2 = state.tiles[9]!;
    assert.equal(tile9R2.attraction, 3);
    assert.equal(computeTileBookValue(tile9R2, DEFAULT_CONFIG), 705);

    // Also exhaustively confirm all 560 GDD combinations via engine computeBookValue.
    const landPrices = [300, 400, 500, 600];
    const buildPrices = [0, 150, 200, 250, 300, 350, 400, 500, 550, 800];
    let count = 0;
    for (const land of landPrices) {
      for (let a = -5; a <= 8; a++) {
        for (const cost of buildPrices) {
          const expected = (land * (20 + a) + 14 * cost) / 20;
          assert.equal(computeBookValue(land, a, cost), expected);
          count++;
        }
      }
    }
    assert.equal(count, 560);
  });

  it('enforces adjacency boundaries (corners & hubs block jump, R only boosts C, clamp [-5, +8])', () => {
    let state = createGame({ seed: 'adj-seed', players: FOUR_PLAYERS });
    // Put P2 (+3) at tile 31 (Q4) and check tile 1 (Q1): corner 0 blocks cross-district effect!
    state = configureScenarioTile(state, {
      tileIndex: 31,
      shares: { p1: 10000 },
      building: { type: 'P', level: 2, cumulativeListCost: 300, profitHistory: [] },
    });
    assert.equal(state.tiles[1]!.attraction, 0);

    // Put I3 (-4) at tile 3 and check tile 5 across hub 4: hub blocks jump!
    state = configureScenarioTile(state, {
      tileIndex: 3,
      shares: { p1: 10000 },
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    assert.equal(state.tiles[5]!.attraction, 0);
    // Unowned hub 4 gives 0 bonus to tile 3 and tile 5.
    assert.equal(state.tiles[3]!.attraction, 0);

    // Own hub 4 -> adds +2 to adjacent tiles 3 and 5!
    state = configureScenarioTile(state, {
      tileIndex: 4,
      shares: { p2: 10000 },
    });
    assert.equal(state.tiles[3]!.attraction, 2);
    assert.equal(state.tiles[5]!.attraction, 2);

    // R1 at tile 6 gives +1 ONLY if tile 5 is C, NOT when tile 5 is empty or R.
    state = configureScenarioTile(state, {
      tileIndex: 6,
      shares: { p3: 10000 },
      building: { type: 'R', level: 1, cumulativeListCost: 200, profitHistory: [] },
    });
    assert.equal(state.tiles[5]!.attraction, 2); // empty tile 5 gets only +2 from hub 4
    state = configureScenarioTile(state, {
      tileIndex: 5,
      shares: { p4: 10000 },
      building: { type: 'C', level: 1, cumulativeListCost: 300, profitHistory: [] },
    });
    assert.equal(state.tiles[5]!.attraction, 3); // +2 from hub 4 + 1 from adjacent R1!

    // Clamp lower bound -5: two I3 (-4 each = -8) surrounding tile 10 -> clamped to -5!
    state = configureScenarioTile(state, {
      tileIndex: 9,
      shares: { p1: 10000 },
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    state = configureScenarioTile(state, {
      tileIndex: 11,
      shares: { p2: 10000 },
      building: { type: 'I', level: 3, cumulativeListCost: 400, profitHistory: [] },
    });
    assert.equal(state.tiles[10]!.attraction, -5);
  });

  it('losslessly round-trips large bigint and Rational values through JSON serialization', () => {
    const huge = rational(35n * 100000000000000000n - 1n, 100000000000000000n);
    const payload = {
      ratio: huge,
      bigNeg: -900719925474099312345n,
      nested: [{ amount: 123456789012345678901234567890n }],
    };
    const encoded = serializeExactJson(payload);
    const decoded = deserializeExactJson<typeof payload>(encoded);
    assert.deepEqual(decoded, payload);
    assert.equal(typeof decoded.ratio.n, 'bigint');
    assert.equal(decoded.ratio.n, huge.n);
    assert.equal(decoded.ratio.d, huge.d);
  });
});
