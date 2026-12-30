# Gemini · Metropolis Syndicate · Wave 09 Revision 4

Implement and verify the four blocking corrections in [Codex's R3 review](09-r3.md). The decision is **CHANGES REQUESTED**. Work only on Wave 09 R4.

## Starting point

Read `AGENTS.md`, `HANDOFF.md`, `docs/ACCEPTANCE.md`, `docs/DELIVERY.md`, [the approved brief](09-brief.md), [R3 assignment](09-r3-prompt.md), [R3 delivery](../deliveries/09-r3.md), [R3 review](09-r3.md), [Node checks](09-r3.check.mjs) and [Edge checks](09-r3.browser.mjs). Inspect the [bid](09-r3-bid.png), [phone](09-r3-phone.png) and [landscape](09-r3-landscape.png) evidence.

Preserve the existing uncommitted R3 tree on baseline `770fba26ff2fbaa5371d9bfb1c6be494a284966f`, including untracked files. Keep the approved 3D design, 09.1–09.7 features, shared bid drafts, inspector preview fixes, privacy, settlement history, Heat reporting and public contract lock intact. The owner has postponed gameplay changes. Leave game engine behavior, rules, economy, balance, timers, scoring, events, Option A and replay schema unchanged. Keep historical submissions, reviews, reference data and checks intact.

First reproduce the new failures. Codex saw 3/10 passing in the R3 Node suite and 0/2 in the separate browser suite. The browser suite uses a locally installed Playwright and Edge. See the reproduction section of the review for environment variables. Do not add a runtime dependency for the review harness. Add permanent product regression tests under `tests/`. Avoid code branches for a specific test harness or hard-coded fixtures.

## Implement

1. **W9-R3a · Drawer preview freshness.** Invalidate both visible and pending forecasts when the proposed command changes. Match errors and successes to current terms, plot, room, viewer, stage and revision. Reproduce #27 at $525 edited to $950 without another request. The old $1,675 must retire. A fresh forecast shows $1,250. In the drawer delay a residential preview, choose commercial and release the original reply. No stale result or error may appear. Exercise primary and backup changes, switching plots, build choices, forecasts for trades and contracts, older replies arriving last and unchanged clock updates.
2. **W9-R3b · Financial labels and VI/EN.** Label the cash delta accurately or remove the redundant line. Verify a $200 expense and $2,000 projected free cash. Translate the drawer preview title, ownership and other forecast details, P2P invalid maturity and related form errors, credit rule, ledger status and queued action wording. Check a live locale switch, successful action and rejection in both languages. Preserve player input and data identifiers.
3. **W9-R3c · Reachable mobile forecasts.** Fix the vertical clipping and zero-height action area. At 360×640, 360×780, 375×812, 780×360 and desktop, use normal touch, wheel and keyboard interaction to reach the final metrics, review or dismiss, and return to the exact draft and target. Verify usability after resizing, including the timer. A horizontal overflow check alone misses the reported failure.
4. **W9-R3d · One construction submission.** Share pending state across inspector and Actions. Hold the first successful #01 R1 HTTP response and try submitting the same build via the other surface. Test both directions. Expect one command, one $200 hold, 2 AP left and one clear result. Verify failure, transport error, retry, navigation, seat change and preservation of newer decisions.

## Verify and submit

Run all commands in [the review](09-r3.md#reproduction-and-disposition) after final edits. Target 10/10 R3 Node checks, 2/2 R3 browser checks and retain the 355 earlier active checks. Separate the two archived suites with their known historical differences, game tests, replay examples and math references. Verify the owner's 308-command replay for compatibility only. Report actual totals, failures, skips, versions and limits.

Use disposable local sessions, real Edge WebGL, both languages and two clients for live updates. Save fresh evidence under `deliveries/09-r4-screenshots/`. Include the changed bid, current construction preview, localized P2P error, short phone and landscape forecast, accessible controls after return and the delayed cross-surface submission. Include the actual HTTP counts and timing sequence. Keep credentials out of evidence. Distinguish simulated latency, injected failures, browser measurements and physical-device coverage.

Write `deliveries/09-r4.md` in English using the delivery template. Map each finding to changed files, tests, applicable cases, observed values and evidence. Keep project documents and code comments in English.

End with standalone `READY_FOR_REVIEW` when complete or `BLOCKED` with the specific dependency. Stop for Codex review. Do not self-approve, commit, push, deploy, publish or start Wave 10.
