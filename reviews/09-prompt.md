# Gemini · Metropolis Syndicate · Wave 09 Revision 1

The project owner has approved the latest interactive 3D prototype. **Implement it now as the default interface of the real game launched by `npm.cmd run web`.** Complete the work, regression tests and delivery report in the open workspace. Proceed through verification without waiting for another design approval.

## Start from the approved design

1. Read `AGENTS.md`, `HANDOFF.md`, `docs/ACCEPTANCE.md`, `docs/DELIVERY.md`, `reviews/08-r4.md` and [the approved Wave 09 brief](09-brief.md). All seven sections 09.1–09.7 and the review plan apply. Wave 08 R4 is accepted. The baseline commit is `770fba2`.
2. Open [the interactive reference](../output/interactive/Metropolis-Syndicate-3D.html) locally. Try orbit, overhead view, construction, lookup during confirmation, assets, market and rules. Compare [the desktop view](09-board-3d.vi.png) and the four detail screenshots linked in the brief. Preserve these local inputs even if Git lists them as untracked. Ignore the superseded `reviews/09-board.vi.png`.
3. Inspect the live client, server and authorized views. Map every existing player action to its new entry point. Retain all playable functionality, including advanced actions, optional modules, bots, shared-device privacy, multiplayer, reconnect, scoring and replay. Preserve approved game rules, balance, defaults, Option A CEO succession and legacy replay behavior. Use the current engine, configuration and accepted decisions to resolve any discrepancy in sample copy.

## Integrate the real game

- Replace the normal table reached from the existing lobby. Reuse the approved geometry, styling, camera and reader where practical. Separate presentation from networking and command handling. Bundle pinned dependencies locally with attribution and document the build. No runtime CDN, iframe, second demo route, screenshot substitute, duplicated rules engine or hard-coded sample state. Production must launch without reading `reviews/` or `output/`.
- First complete an end-to-end Vietnamese path from lobby through Year 0 land draft, Year 1 build preview, explicit submission, Ready, settlement and the next year. Then complete every remaining phase through Year 12, all 4–6 seat modes and full English parity in the same revision.
- Use the real HTTP and SSE flow in [web/app.js](../web/app.js), [node/web-session.ts](../node/web-session.ts) and [engine/views.ts](../engine/views.ts). Preserve the behavior of `applyViewPayload`, `runPreview` and `dispatchCommand` if refactored. The server determines eligibility, costs, timing, ownership, holds and outcomes. Each explicit confirmation submits at most once. Camera gestures, help, previews and animation never commit orders. Show pending actions only to authorized viewers and distinguish them from settled buildings.
- Preserve revision and clock ordering, room and viewer identity checks, hotseat curtains and valid unfinished drafts. After a live change, revalidate the exact target, quantity, price and collateral before sending. Keep invalid values visible with an explanation. Never silently replace a choice. Clear private content on seat or room changes, including cached panels and 3D overlays.

## Match the approved experience

- Keep the uncluttered full-screen miniature city. Render all 32 selectable indices and legal building levels. Preserve the slow horizontal orbit, fixed inclination during drag, stable scale, 45-degree stops, numbered overhead mode, zoom, pan, reset and return to the prior camera. Keep traffic and ferry motion independent of game time. Support reduced motion, pause, keyboard, touch and a fully playable non-WebGL fallback.
- Follow the visibility table in 09.1. Keep one clear next action and explain blocked or waiting states. Give Assets, Market and Rules direct access. Restore the exact decision after a lookup if still valid. Surface expiring actions immediately. Keep occasional tools in the menu.
- Implement bilingual controls and the full searchable 14-chapter reader, onboarding, seat portraits and normalized image uploads, stable ownership markers, shareholder details, controller and acting CEO. Keep portraits and preferences outside deterministic state. Account for the existing request-size limit when handling images.
- Reconcile private holdings, cash, holds, debts, interest and orders against the authorized view. Build per-year trends from completed settlements with correct scope and reconnect behavior. Distinguish current conditions, forecasts and historical results. Never invent missing history or import the mock portfolio.

## Prove integration and submit

1. Run `npm.cmd run check:release`, new regression tests, all 26 active Codex suites through Wave 08 R4 and `git -c core.safecrlf=false diff --check HEAD`. Report the 16 math references and archived 04 R1 and 06 R1 separately. Keep prior checks intact. Identify exact obsolete presentation assertions and demonstrate equivalent real behavior. Never count failures or skips as passes.
2. Exercise the **running game** in a WebGL browser at desktop and phone sizes. Compare screenshots to the approved reference. Test the first-year example in 09.3, all tile picks across camera angles, touch, reduced motion, fallback, avatar changes, bilingual lookup during confirmation, assets and history after reconnect, hotseat handoff and a full 12-year replay. Use two independent clients in one room to demonstrate public updates and private order isolation before and after settlement. Include evidence and reproduction steps. Report any unverified behavior honestly.
3. Update run instructions. Submit `deliveries/09-r1.md` in English using the delivery template, with changed files, commands, test totals, limitations and a mapping of 09.1–09.7 to evidence. End with standalone `READY_FOR_REVIEW` when complete, or `BLOCKED` with a concrete unresolved dependency. Stop for Codex review.

Keep project documentation and code comments in English. Preserve all prior deliveries, reviews and reference data. Do not commit, push, deploy, publish, self-approve or start another wave.
