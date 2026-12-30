# Gemini · Metropolis Syndicate · Wave 09 Revision 2

Implement and verify the corrections requested in [Codex's Wave 09 R1 review](09-r1.md) in the current workspace. The decision is **CHANGES REQUESTED**. Complete all seven findings in this revision and submit the result for independent review.

## Scope

Start from the existing uncommitted Wave 09 implementation on baseline `770fba26ff2fbaa5371d9bfb1c6be494a284966f`. Preserve the working tree, including untracked source, vendor files, reference materials and R1 evidence. Do not reset or clean it.

Read `AGENTS.md`, `HANDOFF.md`, `docs/ACCEPTANCE.md`, `docs/DELIVERY.md`, [the approved brief](09-brief.md), [the original assignment](09-prompt.md), [the R1 delivery](../deliveries/09-r1.md), [the complete review](09-r1.md), [its checks](09-r1.check.mjs) and [the preview screenshot](09-r1-preview.png). The R1 review gives reproduction steps and closure criteria. Preserve all seven original requirements 09.1–09.7 and the approved uncluttered 3D design.

The owner has deferred gameplay and balance work until Wave 09 has been corrected and independently accepted. Keep the engine, configuration, scoring, eligibility rules, timers, economy, objectives, roles, voting, insurance, event probabilities, CEO succession, replay format and defaults unchanged. The arena analysis is a separate design discussion. Do not implement its proposals or start Wave 10. Use existing authorized views and commands. If presentation data is missing, add the smallest necessary viewer-safe projection and test its privacy.

## Reproduce and fix

First run `node --test --test-reporter=spec reviews/09-r1.check.mjs` and confirm the current failures. Codex observed 2 passing controls and 14 failures across 16 checks. Fix the underlying behavior and add product regression tests in `tests/`. Do not edit Codex checks, branch on test environments, hard-code the examples or weaken existing assertions to manufacture a pass.

1. **W9-R1 · Sealed bids.** Align the tile inspector, Actions drawer, fallback board and Assets with the existing `primaryTile` and `backupTile` schema. Use the configured minimum, available cash, AP and maximum primary/backup escrow. In separate Quick Practice trials on #27, accept $480 and $625, reject $479 and $625.9 without truncation. Test double clicks, duplicate targets, failure and retry. A successful submission consumes exactly one AP. Both pending targets and amounts must be correct and private.
2. **W9-R2 · Drafts.** Keep the precise $525 edit on #27, partial input, focus, scroll, camera and decision through Rules, Assets, Market, locale switching, repeat renders, SSE and portrait updates. Recheck changed eligibility before dispatch. Explain invalid choices while retaining the edit where appropriate. Clear private state on handoff and invalidate stale year or phase context. Exercise an update from a second client during editing.
3. **W9-R3 · Preview ordering.** Delay an R1 preview on #01, go back and choose C1. Release the earlier response. Neither stale data nor stale errors may reach the new confirmation. Match the latest request to the current room, viewer, revision, stage, tile and proposed command. Test out-of-order success and failure, authority changes, navigation and closing the sheet. Confirm that a current preview still works and consumes no AP.
4. **W9-R4 · Accurate rules and history.** Correct both languages, cards and inline explanations against the accepted engine. Cover the minimum bid and full auction tie order, Heat reset to 15 at 90, Supreme Leader's complete term and alternative performance tests, district and revenue antitrust thresholds, separate filing and voting, Legacy components, bankruptcy deductions and shared ranks. Verify the correct explanation with positive tests on both sides of the boundaries. Display the actual settled Heat once.
5. **W9-R5 · Vietnamese and English.** Complete player-facing localization across the main board and every reachable drawer, form, prompt, preview, order, contract, bank, vote, decree, ledger, error and score screen. Use shared parameterized translations. Keep internal identifiers and acceptance-case labels out of normal player copy. Preserve names, chat, command values and edits when switching languages. Cover a rejected order in both languages.
6. **W9-R6 · Contract locks.** Render the authorized `buildContractLockedUntilStep2` state alongside distinct controller and acting CEO information. Exercise a funded contract, a control change and Step 2 clearance. Check the participant and a different viewer before and after the lock becomes public. Preserve private terms and accepted Option A behavior.
7. **W9-R7 · Turn guidance.** Recommend actions that are legal for the current player, including at zero AP, with limited cash, a fully owned board or an expired window. Distinguish Ready, waiting, settlement and advancing. At settlement give a concise explanation of the largest visible personal cash movements, debt and completed or cancelled orders, with a direct link to details. Include a cancelled insurance policy and final scoring. Keep secondary information off the resting board.

## Prove the fixes

Run from the project root and report actual outcomes separately.

```powershell
npm.cmd run check:release
node --test --test-reporter=spec reviews/09-r1.check.mjs
$prior = Get-ChildItem -LiteralPath reviews -Filter '*.check.mjs' -File |
    Where-Object { $_.Name -match '^0[1-8]-r[0-9]+\.check\.mjs$' -and $_.Name -notin @('04-r1.check.mjs', '06-r1.check.mjs') } |
    Sort-Object Name | Select-Object -ExpandProperty FullName
node --test --test-reporter=spec $prior
node --test --test-reporter=spec reviews/04-r1.check.mjs reviews/06-r1.check.mjs
git -c core.safecrlf=false diff --check HEAD
```

Target 16/16 on the R1 suite and retain the 26 active prior suites, previously 326/326. Report the two archived suites separately with the two known historical mismatches identified in the review. Separate game tests, six replay examples and 16 math references. Report failures, skips and any exact obsolete presentation comparisons honestly. Keep previous tests and review materials intact.

Exercise the running game in a WebGL browser at desktop and phone sizes in both languages. Use a disposable local room and two independent clients. Verify the actual board controls, fallback, keyboard and touch paths, lookup during edits, private order isolation, hotseat handoff, reconnect and a full 12-year replay. Repeat the approved Quick Practice walkthrough with seed `wave08-playtest-01` in a fresh session without additional bids. Confirm $2,093 closing cash, $518 city revenue and Heat 51.

Save fresh evidence under `deliveries/09-r2-screenshots/` for the accepted bid and pending targets, retained draft, corrected delayed preview, first settlement, shared ownership lock and final ranking. Include before/after values and reproducible steps for timing-sensitive cases. Distinguish real browser observations, simulated input, automated tests and any unavailable physical-device checks.

## Submit and stop

Write `deliveries/09-r2.md` in English using the delivery template. Map W9-R1 through W9-R7 to changed files, regression tests, applicable AC IDs, observed results and browser evidence. Record tool versions, commands, totals, limitations and remaining gaps. Keep project documentation and code comments in English. Preserve all earlier deliveries, screenshots, reviews, GDD and references.

End with standalone `READY_FOR_REVIEW` once complete, or `BLOCKED` with the specific unresolved dependency. Stop for Codex review. Do not self-approve, commit, push, publish, deploy or start another wave.
