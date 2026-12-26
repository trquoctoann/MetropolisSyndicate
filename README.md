# Metropolis Syndicate · Core engine, Wave 01

A TypeScript prototype of the rules in [GDD v2.2.1](docs/GDD-v2.2.1.md). See the [implementation handoff](HANDOFF.md), [acceptance criteria](docs/ACCEPTANCE.md) and [first independent review](reviews/01-r1.md) for scope and known issues.

## Run on Windows

Use Node.js 26 or later. The first submission was tested with Node.js v26.12.0 and npm 11.20.0. From the project root in PowerShell, run the following commands.

```powershell
# Install the dependencies pinned in package.json and package-lock.json
npm.cmd ci

# Check the browser engine and the entire project separately
npm.cmd run typecheck

# Run the Wave 01 game suite, including AC01, AC02, AC03, AC04, AC06 and AC18
npm.cmd test

# Replay a fixed seed and command sequence
npm.cmd run example
```

The sample ends in year 2 after construction. The script compares two runs and prints `REPLAY_DETERMINISTIC_OK` if they match. Independent review probes have their own command in the review report.

## Wave 01 scope

- Initialize 4–6 players with $2,500 each, 700 credit, 3 AP and city Heat `H = 40`. The seeded draft order determines year 1's `tieOrder`, which rotates left each year.
- Build a circular board of 32 tiles numbered 0–31. Corners are at 0, 8, 16 and 24. Hubs are at 4, 12, 20 and 28. The four districts Q1–Q4 contain 24 buildable plots.
- Load the [versioned JSON configuration](config/default-v2.2.1.json) and check exact divisibility for `Book`.
- Draft land in Q1 or Q2 in year 0. Reject hubs, corners, out-of-zone selections and out-of-turn picks. A timeout selects the lowest eligible index. Data fields reserve space for roles and objectives.
- Resolve two sealed auction rounds under section 3.1. The minimum is `ceil(0.80 × base price)`. Hold `max(primary bid, backup bid)`. Block duplicate backups (AC03) and duplicate primary bids from the same player. Use `yearStartSnapshot` and `tieOrder` for ties. Refund unused escrow. A losing bid costs AP. Construction on newly won land opens the next year.
- Under section 3.2, check `actingCEO` and `ownerCEO`, allow one construction action per tile per year and charge the list price difference for an upgrade (AC01). Demolition requires approval from more than 50% of all shares. Ordinary orders release AP and escrow on a change of `actingCEO`. Contract locks last through step 2.
- Allocate contributions by Hamilton. Apply `autoFundLimit` to higher ownership percentages first, then lower tile indices. Reserve committed cash once. Issue `round(S × 0.70 × C / max(pre-build Book, 100))` whole shares and apportion them by Hamilton (AC04, AC06, AC18).
- Use `bigint` and reduced `Rational` fractions, lossless JSON serialization, seeded randomness independent of the system clock and `Math.random()`, a transaction ledger and command replay.

## Project layout

`config/default-v2.2.1.json` contains the versioned game configuration. `engine/` is shared with the browser and type-checked without Node types by `tsconfig.engine.json`.

| Engine module | Responsibility |
|---|---|
| `types.ts` | State, command, configuration and ledger types |
| `math.ts` | `bigint`, `Rational`, `floorRatio`, `ceilRatio`, `roundHalfUp`, `computeBookValue`, `allocateHamilton` and the lossless JSON codec |
| `rng.ts` | Serializable SFC32 generator and unbiased Fisher–Yates shuffle |
| `config.ts` | JSON validation and Book divisibility |
| `map.ts` | Board, immediate neighbors, attraction `A` and Book |
| `shares.ts` | Ownership ratios, CEO selection, standard and auction ties, contributions and share issuance |
| `state.ts` | Game creation, annual snapshots, holds, releases, invariants and ledger reconciliation |
| `draft.ts` | Year 0 land selection and timeouts |
| `auction.ts` | Sealed bid submission and settlement |
| `construction.ts` | Building, upgrades, demolition votes, joint funding and dilution |
| `commands.ts` | Command dispatch and atomic rejection |
| `replay.ts` | Replay bundles, playback and exact JSON serialization |
| `index.ts` | Public exports |

`node/load-config.ts` reads configuration and replay files from disk. `node/replay-example.ts` plays [the sample commands](examples/wave01-sample-replay.json). `tests/` exercises the real engine and Node adapters.
