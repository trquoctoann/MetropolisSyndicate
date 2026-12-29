# Metropolis Syndicate · Complete Engine, Simulator & Multiplayer Web Server (Waves 01–08)

A TypeScript implementation of the rules in [GDD v2.2.1](docs/GDD-v2.2.1.md). See the [implementation handoff](HANDOFF.md), [acceptance criteria](docs/ACCEPTANCE.md), [Wave 01 review](reviews/01-r4.md), [Wave 02 review](reviews/02-r2.md), [Wave 03 review](reviews/03-r3.md), [Wave 04 review](reviews/04-r3.md), [Wave 05 review](reviews/05-r3.md), [Wave 06 review](reviews/06-r5.md) and [Wave 07 review](reviews/07-r4.md) for scope and verification status.

## Run on Windows

Use Node.js 26 or later (tested on Node.js v26.12.0 and npm 11.20.0). From the project root in PowerShell, run the following commands.

```powershell
# Install the dependencies pinned in package.json and package-lock.json
npm.cmd ci

# Check the browser engine and the entire project separately
npm.cmd run typecheck

# Validate browser client syntax
node --check web/app.js

# Run the full game test suite (Waves 01–07, covering all 25/25 ACs, roles, objectives, events, P2P, contracts, disconnect/takeover, simulator, and web prototype)
npm.cmd test

# Replay the Wave 01 fixed-seed construction sample
npm.cmd run example

# Replay the Wave 02 multi-district market and hub transport sample
npm.cmd run example:wave02

# Replay the Wave 03 full 12-year banking, Heat, tax and Legacy scoring sample
npm.cmd run example:wave03

# Replay the Wave 04 full-game politics, audit, covert and AC17 save/reload sample
npm.cmd run example:wave04

# Replay the Wave 07 full 12-year complete gameplay systems sample (roles, objectives, events, P2P, supply chain, delegation, pledges, disconnect/takeover/reconnect)
npm.cmd run example:wave07

# Replay the Wave 08 fixed-seed Option A CEO succession & schema 1.3.0 sample
npm.cmd run example:wave08

# Run the Wave 05 reproducible Monte Carlo balance study (4P/5P/6P baselines + 5 paired single-variable comparisons)
npm.cmd run sim:wave05

# Run the full local release verification gate (typecheck, web syntax check, all game tests, all 6 replay examples, standalone arithmetic checks)
npm.cmd run check:release

# Launch the local/LAN 4–6 player Hotseat & Multiplayer web server (default http://127.0.0.1:4173)
npm.cmd run web
```

The Wave 01 sample ends in year 2 after construction (`REPLAY_DETERMINISTIC_OK`), the Wave 02 sample runs multi-district market settlement (`WAVE02_REPLAY_DETERMINISTIC_OK`), the Wave 03 sample plays a complete 12-year game (`WAVE03_12YEAR_REPLAY_OK`), the Wave 04 sample plays a complete 12-year political game with per-settlement save/reload replay checks (`WAVE04_FULLGAME_REPLAY_OK`), the Wave 07 sample exercises all Wave 07 gameplay systems across 12 years with per-settlement save/reload replay verification (`WAVE07_FULLGAME_REPLAY_OK`), and the Wave 08 sample verifies the project-owner-approved Option A CEO delegation succession rules across 12 years (`WAVE08_REPLAY_OK`). Independent review probes have their own command in each review report.

## Feature Controls & Configuration Compatibility

- `config/default-v2.2.1.json` remains unchanged at `schemaVersion: "1.1.0"` with accepted prototype defaults (`creditCheckMode: "both_ends"`, `antitrustRevenueBasis: "post_fee"`, `antitrustIncludeHubs: true`) so all Wave 01–06 replay bundles, tests, and Monte Carlo cohorts remain byte-for-byte backward compatible.
- `buildWave07Config(overrides?)` constructs a validated `schemaVersion: "1.2.0"` configuration preserving accepted Wave 07 behavior (Year 0 role & objective setup, annual events, and legacy `'preserve'` CEO delegation succession unless explicitly overridden).
- `buildWave08Config(overrides?)` constructs a validated `schemaVersion: "1.3.0"` configuration enabling the **project-owner-approved Option A rule clarification** (`rules.ceoDelegationOnOwnerChange: "auto_terminate"`): active CEO delegations automatically terminate whenever `ownerCEO` changes (across direct trades, Step 2 dilution, Bank liquidation auctions, antitrust forced sales, P2P foreclosure, and Step 10b.2 liquidation), preserving unchanged-control delegations, `buildContractLockedUntilStep2` locks through Step 2, already-accrued settled payments, displaced-order AP/escrow refunds, and sanitized public ledger/player notifications.
- In the web lobby (`npm.cmd run web`), players can choose between **Local Hotseat** (shared device with privacy curtain) and **Multiplayer Room** (room code, per-seat cryptographic tokens, and real-time per-viewer sanitized Server-Sent Events), configure all Section 11 modules, and select Option A (`auto_terminate`, default) or Wave 07 compatibility (`preserve`).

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

## Wave 04 scope

- Model regular (Years 4, 7, 10) and special elections, exact voter weights (`1 basic + park votes + underdog + floor(sqrt(campaignSpend / 100)) + Politician + restructuring extraVotes`), two-consecutive-term limits, and term budget accounting separating `actualCityBudget`, unaudited `publishedCityBudget`, and `termOperatingBudgetDelta` (ignoring campaign receipts so campaign funds alone never qualify **Supreme Leader** — AC14).
- Implement mayor decrees (Major Subsidy `$200` / `1.15`, Major Inspection `0.85` with consecutive-target block, Major Stimulus up to `40%` actual budget with `>= $500` recession `+10` Heat bonus, Minor Rate Adjustment `±2pp`, and Minor secret Embezzlement capped on post-reserve actual budget and blocked in Year 12), veto votes (`> (N - 1) / 2` = `2/3/3`), Media Mogul free once-per-term embezzlement log inspection, and Step 11 term close with single budget reconciliation and **Supreme Leader** scoring (`+1,100` pts).
- Implement Step 3 covert actions (`security`, `strike` with `50%` real revenue cut and 2-year immunity, simultaneous `audit` with single `2×` fine split `50/50` between auditors and city and single reconciliation never double-counting the fine — AC15, `no_confidence`, and `antitrust` forced-sale locking with next-year `85/15` public auction and 50% Bank fallback).
- Enforce strict server/client information separation via `buildPublicState`, `buildPlayerPrivateState`, and `previewActions(publicState, myPrivateState, candidateAction, config)` sharing the exact server `resolveMarket` core so worlds differing in unseen opponent orders or hidden server state yield identical viewer previews (AC16), plus complete 12-year save/reload replay verification through final scoring (AC17 — completing all 25/25 ACs).

## Wave 05 scope

- Build a browser-pure, deterministic Monte Carlo simulator in `sim/` (`types.ts`, `bots.ts`, `runner.ts`, `experiments.ts`, `index.ts`) running 100% through the real `createGame` and `applyCommand` engine path with zero `configureScenario*` mutations and full `createReplayBundle` / `replayFromBundle` compatibility.
- Implement six diverse bot strategies (`adaptive`, `industrialist`, `merchant`, `credit_financier`, `civic_politician`, `conservative`) strictly obeying GDD Section 11 information isolation: every bot receives only deep-frozen `buildPublicState`, its own `buildPlayerPrivateState`, and a seat-local deterministic `RngState`, sharing `previewActions` for decision scoring.
- Rotate strategies deterministically across seats and execute reproducible 4-, 5-, and 6-player baselines plus five paired-seed (Common Random Numbers) single-variable comparisons (`creditCheckMode`, `antitrustRevenueBasis`, `antitrustIncludeHubs`, `modules.insuranceEnabled`, `modules.politicsEnabled`), reporting exact seeds, game counts, comebacks, forced liquidations, Chapter 11, debt near `$400`, politics/antitrust rates, and replay spot-checks via `npm.cmd run sim:wave05` (`WAVE05_SIMULATION_OK`).

## Wave 06 scope

- Add Section 6 **Direct Share Trades** (`propose_direct_trade`, `accept_direct_trade`, `reject_direct_trade`, `cancel_direct_trade`) in browser-pure `engine/contracts.ts`: private bilateral negotiation with pair-local offer IDs, proposer-only validation to prevent counterparty balance probing (AC16), unrestricted-share enforcement (blocking sale of `pending_auction` antitrust-locked shares), seller post-sale `MaxDebt` limit verification (`EXCEEDS_POST_SALE_DEBT_LIMIT`), sanitized counterparty failure messages & uniform nonparty `*_OFFER_NOT_FOUND` errors (W6-R5), atomic cash/share settlement with sanitized public transfer events (omitting `cashPrice` and `offerId`), `ownerCEO` recomputation, and immediate `actingCEO` transfer privately cancelling displaced ordinary orders and security while honoring signed construction locks (W6-R6a).
- Add Section 6 **Conditional Construction Contracts** (`propose_conditional_construction`, `accept_conditional_construction`, `reject_conditional_construction`, `cancel_conditional_construction`) in `engine/contracts.ts`: private bilateral proposals with pair-local IDs and atomic dual-party signing locking funder escrow, builder 1 AP, builder shortfall escrow, and `buildContractLockedUntilStep2` with contract-scoped order/hold identifiers decoupled from builder ordinary orders (W6-R6b) so neither party can cancel unilaterally and control stays locked through Step 2 even if `ownerCEO` changes via a direct trade, with full AC16 isolation for third parties and `previewActions` support for both signatories before and after signing.
- Build an authoritative local 4–6 player **Web Prototype** (`node/web-session.ts`, `node/web-server.ts`, `web/index.html`, `web/styles.css`, `web/app.js`) launched via `npm.cmd run web`, featuring a 32-tile circular ring board, human/bot seat rosters (with bot private desks restricted on active human tables), opaque hotseat privacy curtain with full draft-form isolation on seat handoff and lobby switch (W6-R2), exact `__ms_bigint__` rational decoding for NetWorth and forecasts (W6-R4), authoritative server-enforced GDD Section 1 phase clocks (15s per draft turn, 30s election, 30s public Phase 1 decrees unaffected by private mayor actions, single continuous 120s Phase 2 clock with 30s veto and 90s public liquidation deadlines releasing losing holds for remaining negotiation, readiness gates, and pause accounting — W6-R3 & W6-R7), live AC16-isolated `previewActions` portfolio forecasts, direct trade & conditional construction negotiation desk, table and private DM chat, strict per-viewer HTTP projection and actor authorization, and post-game (`game_over`) deterministic replay export/import verification (W6-R1).

## Wave 07 scope

- **07A · Year 0 Setup, Roles & Secret Objectives (`engine/draft.ts`, `engine/scoring.ts`):** Complete Year 0 land draft -> reverse-order 15s role selection (`year0_role_draft`) -> private 2-of-12 shuffled objective deck without replacement with 20s clock (`year0_objective_draft`) and deterministic timeouts; all six roles (`banker`, `politician`, `builder`, `shark`, `media_mogul`, `infrastructure_king`) and all twelve secret objectives with exact qualifying/nonqualifying thresholds and Year 12 disclosure.
- **07B · Annual Economic Events (`engine/events.ts`):** 35% annual deterministic trigger probability, uniform draw strictly excluding the previous year's event, one-year duration, and exact composition across all eight events (`tourism_festival`, `supply_chain_crisis`, `immigration_wave`, `tropical_storm`, `climate_summit`, `materials_price_spike`, `green_construction_subsidy`, `bank_inspection`) with macro states, policies, and role perks while preserving list-price Book valuation.
- **07C · Bilateral P2P Loans & Collateral (`engine/p2p.ts`, `engine/shares.ts`, `engine/banking.ts`):** Private bilateral P2P loans (`propose/accept/reject/cancel_p2p_loan`, `repay_p2p_loan`) with principal, annual interest rate, maturity (<= Year 12), pledged share collateral locking, double-pledge prevention, reduced Bank `MaxDebt` from pledged equity, strict Step 8a -> Step 8b ordering (preventing P2P receipts from retroactively altering Step 8a Bank credit eligibility), single collateral seizure on default, NetWorth/wealth-tax/Chapter 11/Year 12 Legacy integration, Banker 10% P2P bonus, and City Creditor tracking.
- **07D · Advanced Section 6 Contracts & Priority Supply Chains (`engine/advanced-contracts.ts`, `engine/market.ts`):** Full bilateral lifecycles for CEO Delegation (term, fixed salary, profit share, bonus threshold `P`, `spendLimit`, `salaryPaidOnLoss`, termination, and `professional_manager` fee tracking), Priority Supply Contracts (resolved strictly before spot market with exact per-store `GF_c`, per-store spot fraction, per-factory `SellThrough_i`, cross-district two-active-hubs requirement, deterministic `(startYear, signedOrder, id)` shortage priority, proportional partial delivery + shortfall penalty, exact zero-sum buyer/seller transfers that never inflate city revenue/Heat/hub base fees/antitrust), Revenue Sharing, Wagers (Step 8c and Step 10a recession), and Political Pledges (fulfilled vs broken with `-50` credit, cash penalty, and public `disclosedBreachedPledges`).
- **07E · Governance Audit (`engine/politics.ts`, `engine/covert.ts`, `engine/auction.ts`):** Enforced hired CEO `spendLimit` on covert security, excluded pledged shares from antitrust forced-sale locking, rejected same-player duplicate `no_confidence`, applied Speculation Shark 10% Bank refund on antitrust forced-sale auctions, and skipped disconnected unsubmitted election votes.
- **07F · Disconnection, Reconnection & Adaptive Takeover (`engine/state.ts`, `sim/runner.ts`, `node/web-session.ts`, `node/web-server.ts`):** Authoritative `disconnect_player` and `reconnect_player` commands preserving existing orders and signed contracts, skipping absent actions/bids/votes, tracking `consecutiveAbsentYears` into automatic Adaptive takeover after `> 2` consecutive absent years using strictly viewer-isolated state without duplicate actions, and restoring human control cleanly upon reconnect with full save/load and replay compatibility.
- **07G · Web UI, Simulator & Examples (`sim/`, `node/web-session.ts`, `node/web-server.ts`, `web/`, `node/wave07-full-example.ts`):** Full local Web UI controls for Wave 07 module toggles, Year 0 role and private objective selection, annual event HUD badge, P2P loans & collateral, priority supply agreements & delivery reports, CEO delegation, revenue sharing/wagers/political pledges, breached-pledge disclosure, local disconnect/reconnect/Adaptive-takeover controls (`POST /api/games/:id/connection`), enhanced Year 12 Final Scoring breakdown, and Wave 07 bot/simulator integration while preserving all Wave 06 hotseat privacy and replay protections.

## Wave 08 scope (Polish, Multiplayer, Option A & Release Preparation)

- **Project-Owner-Approved Rule Clarification — Option A (CEO Delegation Succession on `ownerCEO` Change):** Versioned under `schemaVersion: "1.3.0"` (`buildWave08Config`, optional `rules.ceoDelegationOnOwnerChange: "auto_terminate" | "preserve"`). Automatically terminates an active CEO delegation whenever `ownerCEO` actually changes across all six ownership-transition paths (`direct_trade`, `construction_dilution`, `bank_liquidation_auction`, `antitrust_forced_sale`, `p2p_foreclosure`, `step10b_liquidation`), while preserving delegations when `ownerCEO` is unchanged, preserving escrow-backed `buildContractLockedUntilStep2` locks through Step 2, cancelling future salary guarantees without reversing already-settled payments, refunding displaced ordinary construction and covert security orders' AP and escrow, recording sanitized `ceo_delegation_terminated` ledger entries and viewer-scoped `ownDelegationNotifications` (omitting private bilateral pay terms), and maintaining 100% compatibility with accepted Wave 01–07 schemas (`1.0.0`, `1.1.0`, `1.2.0`).
- **Authoritative Multi-Client Multiplayer Server (`node/web-session.ts`, `node/web-server.ts`, `web/*`):** Supports both Local Hotseat (`mode: "hotseat"`) and authenticated Multiplayer Rooms (`mode: "multiplayer"`) with zero external runtime dependencies. Multiplayer rooms generate unique 6-character room codes (`GET /api/rooms/:code`), allow remote players to claim open human seats (`POST /api/rooms/:code/join`) with private cryptographic `X-Seat-Token` credentials validated in constant time (`timingSafeEqual`) across all seat-scoped routes (`401 SEAT_TOKEN_REQUIRED` / `403 SEAT_TOKEN_MISMATCH`), stream per-viewer sanitized real-time updates over Server-Sent Events (`GET /api/games/:id/events`) without cross-seat private data leakage, support live heartbeats (`POST /api/games/:id/heartbeat`) with configurable disconnect grace windows (`MP_DISCONNECT_GRACE_MS`) driving authoritative Wave 07F `disconnect_player` -> `adaptive_takeover` -> token `rejoin` (`POST /api/rooms/:code/rejoin`) recovery, and shut down active SSE streams cleanly.
- **UI Polish & Release Preparation:** Added Multiplayer Host/Join/Reconnect Lobby panels, live room code and SSE status badges, seat-locked multiplayer HUD, copyable seat reconnect token, sanitized CEO delegation termination toasts and notices, fixed `BankLiquidationLot.auctionFloor` quote formatting in `web/app.js`, added `node/wave08-option-a-example.ts` (`npm.cmd run example:wave08`) and `npm.cmd run check:release`.

## Scope & Deployment Boundary

- Public internet deployment, cloud hosting, TLS termination, and external publication require a separate explicit instruction from the project owner per [HANDOFF.md](HANDOFF.md). The Wave 08 server is configured for local/LAN play (`HOST=127.0.0.1` by default, configurable via `HOST`, `PORT`, and `MP_DISCONNECT_GRACE_MS` environment variables) with in-memory session storage and verified JSON replay export/import.

## Project layout

`config/default-v2.2.1.json` contains the versioned game configuration. Both `engine/` and `sim/` are shared with the browser and type-checked without Node types by `tsconfig.engine.json`.

| Engine module | Responsibility |
|---|---|
| `types.ts` | State, command, configuration and ledger types |
| `math.ts` | `bigint`, `Rational`, `floorRatio`, `ceilRatio`, `roundHalfUp`, `computeBookValue`, `allocateHamilton` and the lossless JSON codec |
| `rng.ts` | Serializable SFC32 generator and unbiased Fisher–Yates shuffle |
| `config.ts` | JSON validation, Book divisibility, `"1.1.0"` / `"1.2.0"` / `"1.3.0"` schema handling, `buildWave07Config`, `buildWave08Config` and Option A succession mode |
| `map.ts` | Board, immediate neighbors, attraction `A` and Book |
| `shares.ts` | Ownership ratios, unpledged share availability, active P2P receivables/debt, CEO selection, standard/auction ties, contributions and share issuance |
| `state.ts` | Game creation, annual snapshots, holds, releases, disconnect/reconnect lifecycle, invariants and ledger reconciliation |
| `draft.ts` | Year 0 land draft, reverse-order role selection (`ALL_ROLE_IDS`), private 2-of-12 secret objective dealing/selection (`ALL_OBJECTIVE_IDS`) and timeouts |
| `events.ts` | Deterministic 35% annual event draw, 8 economic event modifiers, effective base interest rate adjustment and composed construction cost modifiers |
| `banking.ts` | Credit rates, unpledged-equity `MaxDebt`, Phase 2 borrowing/repayment, wealth tax, recession insurance, Phase 2 lock recheck and Bank liquidation lots |
| `p2p.ts` | Private bilateral P2P loan offers, collateral locking, voluntary repayment, Step 8b interest/principal settlement, Banker P2P bonus, City Creditor tracking and single collateral seizure on default |
| `politics.ts` | Elections (skipping disconnected unsubmitted ballots), voter weights, term budget tracking, mayor decrees, vetoes, embezzlement, reconciliation, Media Mogul inspection and Step 11 term close |
| `covert.ts` | Phase 2 covert orders (security with hired CEO `spendLimit`, strikes, audits, duplicate-guarded no-confidence, antitrust with unpledged locking), voting and Step 3 resolution |
| `auction.ts` | Phase 2 lock hook, lot-bound public Bank/antitrust liquidation auctions (with Speculation Shark 10% Bank refund) and sealed bid settlement |
| `construction.ts` | Building, upgrades (with Builder/event cost modifiers & list-price Book/share issuance), demolition votes, joint funding and dilution |
| `contracts.ts` | Private bilateral Direct Share Trades and escrow-backed Conditional Construction Contracts (GDD Section 6) |
| `advanced-contracts.ts` | Private bilateral CEO Delegation, Priority Supply Contracts, Revenue Sharing, Wagers and Political Pledges (plus breach disclosure & Step 8c/10a settlement) |
| `market.ts` | Step 4 public service benefits & park Prestige, pre-spot Priority Supply Contract resolution, four-district labor/goods market, hub transport, fee tracing, administration, CEO delegation compensation & `salaryPaidOnLoss`, profit allocation, antitrust eligibility and portfolio impact preview |
| `heat.ts` | Exact utilization Heat, citywide voluntary debt `L`, annual construction spend `B` and macro cycle transitions |
| `scoring.ts` | Year 12 tile `Vfinal`, all 12 secret objective evaluators, P2P receivables/debt integration, `LegacyScore` and shared competition rankings |
| `settlement.ts` | Steps 8–12 annual settlement (Step 8a Bank -> Step 8b P2P -> Step 8c Contracts -> Step 10a Heat/Wagers -> Step 10b unpledged-only forced liquidation/Chapter 11 -> Step 11–12 close) |
| `commands.ts` | Command dispatch, disconnected-player gate, atomic rejection and `settleYear` full-year orchestrator |
| `views.ts` | Deep-frozen detached `buildPublicState`, `buildPlayerPrivateState` and `previewActions` information-isolated forecasts |
| `replay.ts` | Replay bundles, backward-compatible deserialization, playback and exact JSON serialization |
| `index.ts` | Public exports |

`node/load-config.ts` reads configuration and replay files from disk. `node/replay-example.ts` plays [the Wave 01 sample](examples/wave01-sample-replay.json), `node/wave02-market-example.ts` plays [the Wave 02 sample](examples/wave02-market-sample.json), `node/wave03-12year-example.ts` plays [the Wave 03 12-year sample](examples/wave03-12year-sample.json), `node/wave04-fullgame-example.ts` plays [the Wave 04 full-game sample](examples/wave04-fullgame-sample.json), `node/wave07-full-example.ts` plays a complete 12-year fixed-seed Wave 07 game exercising all Wave 07 systems, `node/wave08-option-a-example.ts` verifies Option A CEO delegation succession and schema `1.3.0` replay across 12 years, `node/wave05-simulator.ts` runs the reproducible Wave 05 Monte Carlo balance study, and `node/web-server.ts` + `node/web-session.ts` serve both Local Hotseat tables and authenticated Multiplayer Rooms (with SSE push sync) from `web/`. `tests/` exercises the real engine, simulator, web session store, HTTP/SSE server, and Node adapters.
