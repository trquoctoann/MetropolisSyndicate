# Metropolis Syndicate · Core engine (Waves 01–03)

A TypeScript prototype of the rules in [GDD v2.2.1](docs/GDD-v2.2.1.md). See the [implementation handoff](HANDOFF.md), [acceptance criteria](docs/ACCEPTANCE.md), [Wave 01 review](reviews/01-r4.md) and [Wave 02 review](reviews/02-r2.md) for scope and verification status.

## Run on Windows

Use Node.js 26 or later (tested on Node.js v26.12.0 and npm 11.20.0). From the project root in PowerShell, run the following commands.

```powershell
# Install the dependencies pinned in package.json and package-lock.json
npm.cmd ci

# Check the browser engine and the entire project separately
npm.cmd run typecheck

# Run the full game test suite (Waves 01–03, including AC01–AC13, AC18–AC25 and 27-CSV checks)
npm.cmd test

# Replay the Wave 01 fixed-seed construction sample
npm.cmd run example

# Replay the Wave 02 multi-district market and hub transport sample
npm.cmd run example:wave02

# Replay the Wave 03 full 12-year banking, Heat, tax and Legacy scoring sample
npm.cmd run example:wave03
```

The Wave 01 sample ends in year 2 after construction (`REPLAY_DETERMINISTIC_OK`), the Wave 02 sample runs multi-district market settlement (`WAVE02_REPLAY_DETERMINISTIC_OK`) and the Wave 03 sample plays a complete 12-year game to final Legacy rankings (`WAVE03_12YEAR_REPLAY_OK`). Independent review probes have their own command in each review report.

## Wave 01 scope

- Initialize 4–6 players with $2,500 each, 700 credit, 3 AP and city Heat `H = 40`. The seeded draft order determines year 1's `tieOrder`, which rotates left each year.
- Build a circular board of 32 tiles numbered 0–31. Corners are at 0, 8, 16 and 24. Hubs are at 4, 12, 20 and 28. The four districts Q1–Q4 contain 24 buildable plots.
- Load the [versioned JSON configuration](config/default-v2.2.1.json) and check exact divisibility for `Book`.
- Draft land in Q1 or Q2 in year 0. Reject hubs, corners, out-of-zone selections and out-of-turn picks. A timeout selects the lowest eligible index. Data fields reserve space for roles and objectives.
- Resolve two sealed auction rounds under section 3.1. The minimum is `ceil(0.80 × base price)`. Hold `max(primary bid, backup bid)`. Block duplicate backups (AC03) and duplicate primary bids from the same player. Use `yearStartSnapshot` and `tieOrder` for ties. Refund unused escrow. A losing bid costs AP. Construction on newly won land opens the next year.
- Under section 3.2, check `actingCEO` and `ownerCEO`, allow one construction action per tile per year and charge the list price difference for an upgrade (AC01). Demolition requires approval from more than 50% of all shares. Co-investor funding requires an explicit single-use payer approval (`approve_co_investment`, where `maxContribution` is an upper ceiling that expires at year end if unused) or matching scenario authorization, and contract locks (`isContractLocked`) require a matching escrow-backed build contract authorization. Ordinary orders release AP and escrow on a change of `actingCEO`.
- Bind the validated configuration to `GameState` at game creation and embed a detached copy in exported `ReplayBundle` objects so omitted `config` arguments use the original rules while conflicting versions or price tables are rejected atomically before live dispatch or playback.
- Reserve the internal Bank identifier (`__BANK__`) and prototype-mutation keys (`__proto__`, `constructor`, `prototype`) at player registration, isolate Hamilton Bank allocation keys, and use own-property lookups (`Object.hasOwn`) across player-keyed records so inherited `Object.prototype` property names (such as `toString`, `valueOf`, `hasOwnProperty`) never corrupt valuations or share accounting.
- Validate command variants and runtime field types before dispatch, snapshot accepted commands deeply, export detached replay bundles, enforce the v2.2.1 32-tile board shape during configuration validation and verify format, configuration and GDD versions before replay.
- Allocate contributions by Hamilton. Apply `autoFundLimit` to higher ownership percentages first, then lower tile indices. Reserve committed cash once. Issue `round(S × 0.70 × C / max(pre-build Book, 100))` whole shares and apportion them by Hamilton (AC04, AC06, AC18).
- Use `bigint` and reduced `Rational` fractions, lossless JSON serialization, seeded randomness independent of the system clock and `Math.random()`, a transaction ledger and command replay.

## Wave 02 scope

- Run exact `Rational` / `bigint` four-district markets (`resolveMarket`, `resolve_market`, `resolve_year_through_market`) across all four macro states (`recovery`, `boom`, `overheat`, `recession`). All `Rational` values and `DEFAULT_CONFIG` are frozen to prevent cross-game mutation by JavaScript callers.
- Distinguish configuration schemas explicitly (`schemaVersion: "1.1.0"` adds mandatory `macro` and `market` sections for Wave 02; `replayFromBundle` recognizes and strictly validates historical Wave 01 `"1.0.0"` construction-only exports while rejecting incomplete `"1.1.0"` rules or `"1.0.0"` bundles that invoke market commands). Once a game settles a market, advancing to the next year requires market settlement every subsequent year (`MARKET_SETTLEMENT_REQUIRED`), while pure Wave 01 construction-only games retain their advance path.
- Model local and inter-district labor and goods transfers across active hubs (25% surplus offers, proportional receipts, NPC supply and surplus purchases, exact `LF`, `GF` and `SellThrough`).
- Calculate design capacity `D`, district purchasing power with industrial pollution penalties, exact-rational commercial water-filling by weight `W` under cap `E`, 15% commercial spot fees, Hamilton source splits (local factories, imports, NPC city budget), 15% import transport fees (receiving hub `floor(1/2)`, sending hubs Hamilton remainder), exporting factory proceeds and 6% Bank-funded active hub base fees (8% role hook), asserting zero fee discrepancy (AC05, AC07).
- Compute `actingCEO` administration counts `m` (operating R/I/C only, excluding hubs, parks and vacant plots; 3% step over 4 free tiles up to 30%, ceiling per tile — AC22), maintenance, tile profit `P`, profit history recording before compensation, 10% self-managed CEO fees (zero on losses), hired CEO compensation hooks, Hamilton dividend/loss distribution and Park Prestige splits.
- Evaluate exact unrounded antitrust eligibility (`>= 35%` owned revenue under all four `pre_fee`/`post_fee` × `exclude_hub`/`include_hub` combinations independently of board hub activity, plus `>= 5/6` district majority ownership control — AC21, 249/250 hub boundary and all 27 combinations in `docs/reference/market-27.csv`), plus shared Section 4.3 portfolio profit-impact evaluation (`evaluatePortfolioMarketImpact`).

## Wave 03 scope

- Model bank credit (300–850), exact rational annual interest `baseRate + (850 - credit) / 50` (with Banker `-2pp` role hook), tiered `MaxDebt = floor((min(E, 5000) + 0.60 * max(0, E - 5000)) * credit / 1000)`, zero-AP Phase 2 `bank_borrow` and `bank_repay`, Phase 2 lock debt capture, Step 8 interest deduction and immediate credit reward evaluation under both `both_ends` (Section 6 default) and `start_only` (baseline) modes (AC09, AC24, AC25).
- Collect exact progressive wealth tax `ceil(0.04 * min(4000, max(0, W - 4000)) + 0.08 * max(0, W - 8000))` in Step 9 into the city budget.
- Update city Heat `H` and macro transitions in Step 10a using exact `bigint` / `Rational` utilization (`floor(max(0, 140 * X - 91 * D) / (5 * D))`, zero at `D = 0`), citywide net voluntary debt `L` excluding Step 10b rescue loans, recession triggers at `H >= 90` resetting `H = 15`, and recession recovery (`+10` annually plus optional `+10` qualifying stimulus, exiting at `H >= 35` — AC08, AC19, AC20, AC23).
- Support optional Phase 2 recession insurance (`modules.insuranceEnabled`: tiered premiums `$100/$160/$240/$340`, closed at `H >= 85` or recession, policy cap `min(3, floor((bankDebt + C/I Book) / 1000))`, Phase 2 lock limit recheck cancelling newest policies first with 80% refund, `$500` Step 10a payout before Step 10b on new recession triggers, and expiration after year 2 without carrying into year 13).
- Resolve Step 10b insolvency strictly in order: automatic rescue borrowing using post-10a macro state (immediately blocked on entering recession or under loan ban, restored upon exiting recession), forced liquidation of unpledged stakes at `floor(65% * Book * fraction)` sorted by lowest ownership fraction, lowest Book, lowest tile index (`-50` credit if liquidation cures deficit; next-year public Bank liquidation lot auctions via `submit_liquidation_bid` and Phase 2 `close_liquidation_auctions` — auto-closed before the Phase 2 banking and insurance lock on settlement paths while keeping ordinary sealed auctions in Step 1 — at the `floor(50% * Book * bankShares / totalShares)` floor transferring the Bank's entire stake with Speculation Shark 10% refund and Recession Hunter tracking, excluding terminal Year 12 lots once no future auction exists), Chapter 11 before year 12 (`cash = 400 + 50 * (12 - year)`, debt cleared, credit reset to 300, 2-year loan ban, `min(3, 12 - year)` years of `$200` Step 4 public service benefits, `+2` extra votes, durations preserved in entry year — AC10, AC11), and year 12 deficit retention without relief or new Chapter 11 (AC12).
- Complete full 12-year settlement (`resolve_year_end`, `settle_year`, `settleYear`) with Phase 2 batch enforcement, replay-preserved settlement options, consistent opening Heat recession reset (`initialHeat >= 90`), bound-config validation on direct helpers, year-end completion guards (`YEAR_END_SETTLEMENT_REQUIRED`), Year 12 `Vfinal = floor(0.60 * Book + 0.40 * max(0, P10 + P11 + P12))` (AC13), `LegacyScore`, Guardian of Justice and state-verifiable objectives (AC25), reduced/standard Chapter 11 penalties, shared competition rankings and deterministic 12-year replay.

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
| `banking.ts` | Credit rates, `MaxDebt`, Phase 2 borrowing/repayment, wealth tax, recession insurance, Phase 2 lock recheck and Bank liquidation lots |
| `auction.ts` | Phase 2 lock hook, sealed bid submission and settlement |
| `construction.ts` | Building, upgrades, demolition votes, joint funding and dilution |
| `market.ts` | Step 4 public service benefits and park Prestige, four-district labor/goods market, hub transport, fee tracing, administration, profit allocation, antitrust eligibility and portfolio impact preview |
| `heat.ts` | Exact utilization Heat, citywide voluntary debt `L`, annual construction spend `B` and macro cycle transitions |
| `scoring.ts` | Year 12 tile `Vfinal`, secret objective evaluation (`guardian_of_justice` and state-verifiable cards), `LegacyScore` and shared competition rankings |
| `settlement.ts` | Steps 8–12 annual settlement, Step 10b rescue borrowing, forced liquidation, Chapter 11 restructuring and Year 12 close |
| `commands.ts` | Command dispatch, atomic rejection and `settleYear` full-year orchestrator |
| `replay.ts` | Replay bundles, playback and exact JSON serialization |
| `index.ts` | Public exports |

`node/load-config.ts` reads configuration and replay files from disk. `node/replay-example.ts` plays [the Wave 01 sample](examples/wave01-sample-replay.json), `node/wave02-market-example.ts` plays [the Wave 02 sample](examples/wave02-market-sample.json), and `node/wave03-12year-example.ts` plays [the Wave 03 12-year sample](examples/wave03-12year-sample.json). `tests/` exercises the real engine and Node adapters.
