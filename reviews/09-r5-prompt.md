# Gemini · Metropolis Syndicate · Wave 09 Revision 5

Implement **W9-R4a** from [Codex's R4 review](09-r4.md). The decision is **CHANGES REQUESTED**. All four R3 findings are closed. This revision addresses the remaining VI/EN localization work. Keep the approved 3D design and the working interaction flows.

## Read and reproduce

Read `AGENTS.md`, `HANDOFF.md`, `docs/ACCEPTANCE.md`, `docs/DELIVERY.md`, [the Wave 09 brief](09-brief.md), [R4 delivery](../deliveries/09-r4.md), [R4 review](09-r4.md), [browser checks](09-r4.browser.mjs), [desktop evidence](09-r4-lobby.png) and [phone evidence](09-r4-reconnect.png).

Start from the uncommitted R4 working tree on baseline `770fba26ff2fbaa5371d9bfb1c6be494a284966f`. Preserve all tracked and untracked work. Run `node --test --test-reporter=spec reviews/09-r4.browser.mjs` first with the local Playwright and Edge setup from R4. Codex reproduced two passing controls and five failed localization assertions in isolated browser contexts.

## Correct the language paths

1. Localize the empty lobby, newly created rooms, open and full states, year and phase, seat counts and entry controls for both multiplayer and hotseat. Use the current client language on every list refresh and locale switch. Include the neighbouring setup text and strategy options. Retain room codes, game IDs, display names and submitted values exactly.
2. Localize the creation, join, missing-input and reconnect paths, including success, failure and retry. Give users a specific next step in the selected language. Preserve token scrubbing, private handoff, request guards and earlier privacy protections. Keep credentials out of messages, screenshots and logs.
3. Give credit and antitrust choices descriptive VI and EN labels. Preserve `both_ends`, `start_only`, `post_fee` and `pre_fee` as underlying option values. Verify defaults and non-default selections survive VI → EN → VI, along with typed drafts. Use shared parameterized translations. For the related ledger note in the review, prefer readable summaries for common public fields while keeping the authorized data and replay intact.
4. Add permanent product regression tests in `tests/`. Check meaningful translated text as well as the exact values used by the game. Exercise a fresh VI lobby, an EN guest switching to VI, a full room, hotseat, refresh, invalid input, retry and a successful reconnect. Use two isolated browser contexts with independently selected languages. Do not edit historical reviews, weaken earlier tests, hard-code test examples or branch on the test harness.

## Verify and deliver

Run the PowerShell block in [the R4 review](09-r4.md#reproduction). Target 7/7 new R4 browser checks and retain the previous 367 active checks. Report the archived pair separately, alongside product tests, replay examples, independent math references and the owner's 308-command replay. Document actual results and limitations.

Save fresh desktop and phone evidence in `deliveries/09-r5-screenshots/` for the empty lobby, active VI/EN rooms, localized feedback and detailed rule choices. Write `deliveries/09-r5.md` in English using the delivery template, mapping W9-R4a to files, tests, observed values and evidence. Keep all project comments and documentation in English.

Leave game rules, engine, defaults, balance, timers, eligibility, scoring, commands and replay schema unchanged. Preserve R4 forecasts, cash labels, scrollability, submission locks, avatars, camera and mobile behavior. No gameplay adjustments, new wave, commit, push, publication or deployment.

End with standalone `READY_FOR_REVIEW` when complete, or `BLOCKED` with the specific dependency. Stop for independent Codex acceptance.
