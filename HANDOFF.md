# Metropolis Syndicate · Handoff to Gemini Neon Extra High

**Begin with Wave 01.** Gemini implements, self-tests and fixes defects. Codex independently reviews each submission. The project owner decides changes to rules and scope. Keep all code in the open project folder. Write all documentation, code comments, test descriptions and reports in English.

## Working agreement

1. Read [GDD v2.2.1](docs/GDD-v2.2.1.md) and the [acceptance plan](docs/ACCEPTANCE.md). AC01–AC25 follow the 25 rows in section 11. Link each applicable ID to one or more tests of the real implementation.
2. Use the prototype defaults below. GDD section 12 lists open questions. Document any necessary assumptions outside the GDD and their effects in the delivery report. Avoid new mechanics or parameter changes made to improve reported outcomes.
3. Implement only the assigned wave. Rerun prior tests and fix in-scope failures. Complete the [delivery template](docs/DELIVERY.md) and pause for review. After **CHANGES REQUESTED**, correct the same wave and advance its revision number. Move on only after **ACCEPTED** and an instruction to begin the next wave.
4. Preserve the GDD, acceptance plan and reference data. Gemini maintains the code, tests, run instructions and reports under `deliveries/`. Codex records independent decisions under `reviews/`. Gemini cannot approve its own delivery. The shared project directory is sufficient for handoff without external uploads or repackaging.

## Wave 01 · Foundation, land draft, auctions and construction

**Runnable goal.** Initialize a board for 4, 5 or 6 players, draft year 0 land, submit and settle bids, then build and upgrade through valid steps. Provide a fixed-seed example and sample command sequence. This wave ends at construction. Full 12-year simulation comes later.

- Set up strict TypeScript, versioned JSON configuration and input validation. Include a README and type-check and test commands for the available Node version on Windows. With npm, prefer `npm run typecheck` and `npm test` and lock dependency versions. Keep Node-specific code separate from the browser-compatible `engine/`.
- Organize a flat set of modules by responsibility, including types, configuration, math, seeded RNG, state, commands, auctions, construction and shares. Game outcomes must be independent of system time and `Math.random()`. Save the seed, configuration version and command order for replay. UI, server and bots are outside this wave.
- Implement the relevant parts of GDD sections 1–3. Use the exact 32 indices, 4 corners, 4 hubs and 24 buildable plots. Initialize cash, credit and turn order. Support the Q1/Q2 land draft and timeout branch. Reserve fields for disabled roles and objectives. Give each player 3 AP. Invalid orders must cost neither cash nor AP.
- Validate sealed bids and reserve escrow. Resolve both rounds using opening snapshots and priority for ties. Return excess escrow and prevent double spending. Block duplicate backups and immediate construction on newly won land. Check CEO authority, one construction action per tile per year and the upgrade price difference. Test joint funding and dilution under section 3.2, including shortfalls, priority and integer shares. Valid multi-owner fixtures can be set up directly in tests before the exchange exists.
- Verify free cash, holds, AP, ownership, shares and replay through the implemented steps. Log transactions in enough detail to reconcile changes. Cover invalid and conflicting orders, tied bids, refunds and replay alongside **AC01, AC02, AC03, AC04, AC06 and AC18**. Partial replay in Wave 01 cannot qualify for full-game AC17.
- Submit `deliveries/01-r1.md` after running tests. Document any specific blocker. Use real game behavior in tests. Pseudocode and isolated copies of formulas are insufficient.

## Later waves

| Wave | Scope and evidence |
|---|---|
| 02 | Four-district market, hubs, goods tracing, administration, profit allocation and market share. Verify portfolio effects and exact reconciliation of fees and distributions. |
| 03 | Banking, taxes, H, insurance, liquidation, Chapter 11, scoring and 12 annual settlements. Check both credit modes and the Guardian of Justice objective. |
| 04 | Term budgets, audits and political branches required by the original cases. Verify public and private views, previews, complete replay, invariants and all 25 cases against the engine. |
| 05 | Simulator using the game engine. Report seeds, game count, configuration, strategies, single-variable comparisons, comebacks, liquidation, debt near $400 and regression coverage. |
| 06 | Web prototype for 4–6 players. Test playability and negotiation with direct trades and conditional construction contracts. |
| 07 | Complete remaining GDD coverage for shares, roles, contracts, politics, objectives, events and reconnection. |
| 08 | Polish, multiplayer, regression testing and release preparation. Public deployment or publication requires a separate instruction from the project owner. |

These waves divide the work for incremental acceptance. AC01–AC25 set the minimum for related features. Each wave must also demonstrate functionality outside the table.

## Prototype defaults

```json
{
  "creditCheckMode": "both_ends",
  "antitrustRevenueBasis": "post_fee",
  "antitrustIncludeHubs": true
}
```

- Support `start_only` and `pre_fee` for comparison when implementing the corresponding features. Toggle hub inclusion in market share independently of hub activity on the board. Compare against 35% before rounding. Sections 6 and 8 describe these proposals. Use them as prototype defaults for simulation comparisons.
- Store money and shares as integers. Use exact ratios, with `bigint` intermediates and reduced fractions where needed. Preserve large values across JSON round trips. Round only at the points specified in the GDD. Calculate Book with list prices. Omit discounts and events pending their implementation.
- Count operating R/I/C tiles in m. Measure growth and Heat before fee transfers. Capture voluntary debt at the phase 2 lock, deduct interest and check timely payment in step 8, pay insurance in 10a and use the new economic state for rescue borrowing in 10b.
- Share economic logic across `settleYear`, `resolveMarket` and `previewActions` as they become available. Previews take public data, authorized private information for the viewer and hypothetical orders. Withhold hidden state and unrevealed seeds from players.

## Reference checks and acceptance

`docs/reference/` contains 16 independent arithmetic checks and a CSV with 27 configurations. The two TypeScript files have distinct names to keep them separate from the game suite. Run them on Node 26 with the following command.

```sh
node --test docs/reference/boundaries.reference.ts docs/reference/options.reference.ts
```

Keep these files outside engine imports and AC pass counts. Gemini's tests must call the functions that the game uses.
