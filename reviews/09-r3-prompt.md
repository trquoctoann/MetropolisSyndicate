# Gemini · Metropolis Syndicate · Wave 09 Revision 3

Implement and verify all six corrections in [the independent R2 review](09-r2.md). The decision is **CHANGES REQUESTED**. Submit **Wave 09 R3** and stop for Codex review.

## Scope and starting point

Start from the existing uncommitted R2 tree on `main` at `770fba26ff2fbaa5371d9bfb1c6be494a284966f`. Preserve all tracked and untracked work. Read `AGENTS.md`, `HANDOFF.md`, `docs/ACCEPTANCE.md`, `docs/DELIVERY.md`, [the approved brief](09-brief.md), [the R2 assignment](09-r2-prompt.md), [R2 delivery](../deliveries/09-r2.md), [the R2 review](09-r2.md), [the new checks](09-r2.check.mjs) and both [before](09-r2-bid-inspector.png) and [after](09-r2-bid-drawer.png) screenshots.

Keep 09.1–09.7, the approved uncluttered 3D design, camera behavior, moving city, portraits and the working contract lock. The owner has deferred gameplay and balance work. Preserve engine behavior, rules, defaults, Option A, economy, scoring, probabilities, clocks, eligibility, commands and replay format. Use existing authorized views. Make the smallest necessary change to viewer-safe projections where required. Keep private commitments scoped to the correct seat.

Run `node --test --test-reporter=spec reviews/09-r2.check.mjs` before editing. Codex observed two controls passing and eleven failed assertions across thirteen tests. Reproduce the browser cases too. Fix the causes and add product regression tests in `tests/`. Do not edit past tests to weaken them, change Codex review artifacts, hard-code fixtures or introduce environment-specific behavior.

## Required corrections

1. **W9-R2a · Bid consistency.** Share the draft, validation, hold calculation and single-submission guard across inspector, Actions and fallback. Test #27 at $525 with #26 at $615 in both directions, including partial edits, lookups, locale changes and live updates. A $479 or $625.9 primary on #27 must send zero commands. A delayed double-click on $525 sends one, spends 1 AP and creates one order. Recheck primary and backup availability, AP and funds. Preserve retry and privacy across navigation.
2. **W9-R2b · Preview freshness.** Invalidate old loading, forecast and error state on a changed request context even when CEO and eligibility stay the same. Verify $2,000 becomes $2,100 after a $100 loan and a fresh R1 preview. Reproduce a second player marking Ready during a delayed preview. Test older success and failure after a newer request, unchanged-revision refreshes and zero AP use. Keep the R1-to-C1 switch working.
3. **W9-R2c · Submission lifecycle.** Restore an eligible build button immediately after a rejected request or transport error. Apply the authoritative response once. Tie completion effects to the original context and specific decision. Delay #27, move to #26 and type $515. Completing #27 must leave #26 open and editable. Cover construction, bids, lookups, handoff and newer drafts.
4. **W9-R2d · Heat.** Source raw and closing Heat from the accepted transition. Reconcile Market and Assets with the ledger through normal cooling, clamping, reset and recovery. The independent three-year fixture reaches 94 then 15. The owner's replay reaches 100 then 15 in Year 3 and 95 then 15 in Year 9. Use the replay only for compatibility and display verification.
5. **W9-R2e · Assets.** Preserve settled results per viewer when the next year's queues clear. Retain the Year 1 build and auction win after advancing. Render the authorized covert action, target and fee. Verify Security #01 for $150, other action types, accurate holds, privacy, reconnect and replay import.
6. **W9-R2f · Localization.** Complete the Vietnamese and English drawer, phase, balances, tile details, contracts, ledger, confirmations, rejection and retry messages. Use real engine error codes for primary and backup duplicates. Check the whole visible screen and language switches including partial input. Keep game data, identifiers and user-entered text intact.

The [review](09-r2.md) contains exact reproductions and closure criteria. Address each one. Identify the separate local startup 404 if reproducible and report its cause or uncertainty.

## Verification and delivery

Run the entire PowerShell block in [the review](09-r2.md#reviewed-snapshot-and-checks). Target 13/13 for R2, 16/16 for R1 and 326/326 in the 26 active older suites. Report the archived pair separately with the two known historical differences. Separate product tests, examples, math references and the 308-command owner replay. Report actual failures and skips.

Exercise the real browser on desktop and at 360–375 px in VI and EN. Use two independent clients in a disposable multiplayer room for SSE and privacy. Verify keyboard, touch emulation, fallback, hotseat handoff and reconnect. Repeat the clean no-bid practice walkthrough ($2,093, $518 city revenue, Heat 51) separately from the $525 winning-bid walkthrough ($1,568). Verify a full 12-year replay. Save new screenshots under `deliveries/09-r3-screenshots/` showing both bid editors, pending requests and retry, the corrected display after a live update, settlement after advancing, Security, a real Heat reset and both languages. Keep credentials out of evidence. Record request counts, delays, values and steps for timing cases. Distinguish simulated errors from real server replies.

Write `deliveries/09-r3.md` in English. Map W9-R2a–W9-R2f to files, tests, related acceptance cases, actual results and fresh evidence. Include tool versions and limitations. Keep project documentation and comments in English. Preserve existing deliveries, screenshots, reviews, GDD and references.

End with standalone `READY_FOR_REVIEW` when complete, or `BLOCKED` with a concrete dependency. Do not self-approve, commit, push, deploy, publish or start Wave 10.
