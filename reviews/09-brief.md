# Wave 09 implementation brief · A minimal 3D table in Vietnamese and English

**Design approved by the project owner. Wave 09 Revision 1 is assigned to Gemini.** Use the [implementation prompt](09-prompt.md) and this brief together. The starting point is [accepted Wave 08 R4](08-r4.md), committed as `770fba26ff2fbaa5371d9bfb1c6be494a284966f`. Codex will review the implementation independently after submission.

[Try the 3D design offline](../output/interactive/Metropolis-Syndicate-3D.html) · [Desktop](09-board-3d.vi.png) · [Top view](../output/interactive/Board-top.vi.png) · [Personal assets](../output/interactive/Assets.vi.png) · [Market](../output/interactive/Market.vi.png) · [Rulebook](../output/interactive/Rules.vi.png) · [Read the Vietnamese starter guide](../output/pdf/Metropolis-Syndicate-vi.pdf)

![A Vietnamese 3D table with two available plots and no sidebars](09-board-3d.vi.png)

**Approved reference.** The interactive HTML linked above defines the board, camera, motion, information hierarchy and interaction flow. Its SHA-256 is `468534fb4e02153cd426be3fb7a83027a2ec25952f871ea64108c607f30a31de`. The screenshots capture individual states. The earlier illustrated dashboard in `reviews/09-board.vi.png` is superseded. Keep the seven player needs below, with information revealed on demand.

The HTML file is a self-contained design study. Open it locally with a WebGL 2 browser. It uses original geometry and bundled Three.js under its included license. The illustrative Year 5 negotiation has a stopped clock, sample holdings, two buildable plots (02 and 22) and a local simulation of construction and readiness. It never joins a real room. The static fallback has a tile list. The mockup demonstrates layout and interaction, and leaves gameplay decisions to the existing engine. Derive balances, eligibility, effective prices, rights, clocks, offers and pending states from the live authorized view in the product. Preserve all existing commands, economic rules and replays.

## What a new player should know immediately

Within the first screen, a player should be able to point to their seat, tell who can act, see the remaining time and find one legal next action. Before committing, they should understand what changes, how much it costs and what other players will see. After committing, they should see the outcome or the reason it is still pending. Test this with a fresh player before drawing conclusions about usability.

### 09.1 · A minimal 3D playing surface

Use frequency, urgency and the consequence of missing information to decide its location. A player should be able to keep looking at the board between decisions.

| Placement | Contents | Reason |
|---|---|---|
| Always visible | Year, phase, acting seat or simultaneous status, time, personal free cash, remaining AP, one next action and the phase confirmation | These determine whether a move is possible now. Use a short economic state label when space allows. |
| One tap from the table | Personal assets, market and complete rules | Repeated comparisons matter during a timed negotiation. The corresponding detail panel closes back to the ongoing decision. |
| Board controls | Rotate in both directions, straight overhead view, zoom and reset | Camera changes are frequent. Keep them together, visually separate from spending AP. |
| On selection | Who controls and operates the selected tile, holdings and restrictions, past profit, legal operations, full cost and projected balances | Show the detail for one object at a time. The player can tell which decision the figures apply to. |
| When actionable | A pending trade, private request, vote, liquidation window, risk of a shortfall or phase change | Surface an actionable prompt with an expiry when relevant. Dismiss it when resolved. Never bury an expiring decision in the menu. |
| Secondary functions | Trade, contracts, bank, insurance, politics, chat, current orders | Use a compact action selector and link directly from relevant tiles and notices. Make each eligible command reachable without a permanently open form. |
| Menu | Seat directory, list of all plots, activity history, replay, profile, language, accessibility and ambient motion, table settings, reconnect and leave | These are lookups or occasional operations. Keep destructive table actions apart from routine play. |

- Start from the [current table](../web/index.html#L174). Replace its permanent panels with one uninterrupted, edge-to-edge canvas. At rest the first screen has a small menu, stage with year and clock, personal cash and AP with a single portrait, one contextual prompt and one phase action. Only relevant board targets should stand out. Do not add always-visible leaderboards, a navigation rail, card grids, an activity feed, instruction paragraphs, framework badges, floating tool palettes or debug counters.
- Let people interact with the board. Tap a tile to focus it, see its name and current owner, then choose an action. Show a single compact inspector at the edge of the viewport or a bottom sheet on phones. Return to the same camera after dismissal. Never cover the selected tile or make a player guess which plot a form targets. Preview cost and remaining resources before an explicit confirmation. Make it clear when construction is only pending. The current stage can require a different primary action.
- A tap on the portrait or balance reveals personal assets. Keep public player profiles in the seat directory. Expose the market and rulebook as labeled peers of personal assets. Put language, history, table controls, reconnect and replay in the menu. Keep advanced actions such as trading, banking, politics, voting and chat within easy reach, with a discreet cue when a response is due. Keep drafts across switches. Surface time-critical actions when they become relevant.
- The lobby should have a clear path to create, join, reconnect or learn. Distinguish hotseat from multiplayer, offer one human with three bots as a practice setup using existing options, and move detailed settings, examples, replay import and profile editing one step deeper. Preserve the normal game defaults.
- Use a cool light studio backdrop, slate type, cobalt interaction cues and a restrained architectural miniature with directional shadows. Favor shape, material and space over decoration. Use a typeface with complete Vietnamese coverage, tabular amounts, readable contrast over a zoomed map and visible keyboard focus. Fit a 360 px phone as well as a laptop. Keep the clock and urgent decisions accessible without squeezing 32 labels into view.

### 09.2 · Vietnamese and English throughout the game

Add a VI / EN switch in the lobby and the in-game menu. Suggest Vietnamese for a Vietnamese browser on first visit, English otherwise. Remember an explicit choice per device. Two people in the same room may use different languages. Keep account names, room codes, player messages, machine identifiers, saved commands, seeds and replay schemas intact.

Use shared message keys, parameterized sentences and locale-aware display formatting. Cover loaded and live text, including timeouts, role and objective cards, tile names, forecasts, requests, error messages, bot notices, private messages, offers, votes, event text, the privacy curtain, ledgers and scoring. Keep the currency in game dollars. Keep plain integer values in editable fields and preserve partially entered text during a language switch. Never interpret a translated label as a command.

| English meaning | Proposed Vietnamese player copy |
|---|---|
| Free cash / Held cash | Tiền khả dụng / Tiền đang giữ |
| Action points | Điểm hành động (AP) |
| Shareholders / Controller / Acting CEO | Cổ đông / Người nắm quyền / Người điều hành |
| No owner / Owned but undeveloped | Chưa có chủ / Đã có chủ, chưa xây |
| Collateral / Unsecured | Tài sản thế chấp / Không thế chấp |
| Preview / Submit construction | Xem trước / Gửi lệnh xây |
| Ready / Settle year / Next year | Sẵn sàng / Quyết toán năm / Sang năm tiếp theo |
| Legacy / Prestige / City Heat | Điểm Di sản / Uy tín / Sức nóng thành phố |

### 09.3 · A learnable rulebook

Provide one complete reader accessible from every phase. The Vietnamese design study has 14 chapters, a chapter selector on phones and accent-insensitive search (try `dau gia`). Include first steps, annual sequence, land and auctions, development, ownership, market cycles, financing, contracts, politics, disputes, settlement, roles, secret objectives and scoring. Keep contextual prompts short and link into the reader. Restore the previously chosen tile, draft, scroll position and camera when the reader closes. Handle a change of phase or authority while it is open by rechecking the available actions before confirmation.

Make a short first-game walkthrough available before the clock starts. Include a searchable bilingual rulebook in the lobby and the game. Link contextual help directly to the relevant entry and let the player return with their draft and scroll position intact. If a room clock is running, show it while help is open. Opening help never pauses a shared game or spends a turn.

Use the [starter guide](../output/pdf/Metropolis-Syndicate-vi.pdf) for the introductory path. It names the **current Wave 08** controls. Adapt those labels to the new interface. Supply native, selectable, responsive help in both languages with the following coverage.

1. Goal, setup, bot turns, privacy, optional modules, draft order, timeouts and an example first year.
2. Districts, corners, hubs, adjacency, AP, sealed auctions, primary and backup bids, escrow, construction, capital calls, dilution and demolition.
3. Labor, goods, demand, transport, maintenance, dividends, loss sharing, forecasts, Heat, events and insurance.
4. Trades, loans, collateral, debt limits, taxes, liquidation, restructuring and every contract family. Explain the difference between a proposal and a binding acceptance.
5. Elections, decrees, voting, security, covert actions, all roles, secret objectives, reconnection, settlement, scoring and tie-breaks.

Use [the GDD](../docs/GDD-v2.2.1.md), the running configuration and [accepted Option A](08-r1.check.mjs#L427) together. Distinguish optional mechanics, historical replay behavior and proposals. Use effective costs for the current role and event. Never expose someone else's private objective, bid, offer, draft, token or hidden order as an example.

**Verified beginner example.** With seed `wave08-playtest-01`, local hotseat, p1 human, p2–p4 adaptive bots, version 1.3.0, roles/objectives/events off, politics and insurance on, run the bots to p1's turn. Draft plot 1 for $300. Finish the draft with the bots. In Year 1 enter an R1 build on plot 1. Preview is optional. After submission, $2,000 is available, $200 held and 2 AP remain. Mark p1 ready and settle the year without extra orders. Codex reproduced a closing cash balance of $2,093 using the real session store. Different order sequences or configurations can change the result.

### 09.4 · Player portraits and uploads

Offer original preset characters and an image upload, with preview, crop or fit, replacement, removal and a fallback monogram. Pair each portrait with a short name and independent seat marker in the player list and detail views, even if portraits or names match. Use the same portrait in setup, the player list, portfolios, offers, votes, chat, turn prompts and results. Let a player change only their own multiplayer seat. Support per-seat selection in local hotseat.

Proposed upload limits are PNG, JPEG or WebP, at most 2 MB and 4 megapixels before resizing. Reject unreadable, unsupported, animated, oversized and mismatched content. Decode, validate and re-encode to a small square thumbnail, stripping metadata. Serve only the normalized thumbnail. Avoid arbitrary external URLs, raw SVG uploads, original filenames and third-party image services. Explain who can see the image before sharing it. Keep room portraits in bounded presentation storage outside engine state, command history and replay hashes. Propagate edits to other viewers and reconnects without disrupting game revisions or duplicating seat claims. Document actual retention and clear removed images.

### 09.5 · Identify ownership and control

Assign each of the 4–6 seats a stable color, shape and short identifier. Suggested markers are circle, square, triangle, diamond, pentagon and star. Use a separate treatment for districts, selection, Bank stakes and unowned plots. Use an inset edge marker for the controller and show the seat ID or name on focus. Provide an on-demand ownership overlay with a non-color marker, a distinct acting CEO where applicable and the viewer's minority stakes. Never infer rights from the displayed portrait or color.

Selecting a player highlights their holdings and lists the corresponding tiles, with separate filters for shares held, control and management. Selecting a tile shows its holders with exact shares / total and derived percentages, the controller, acting CEO, any publicly visible lock and the viewer's own available shares. Respect the existing [public and private projections](../engine/views.ts#L426). Keep private pledges and unsubmitted amounts off rival views.

In a sample holding with Minh at 45%, Lan at 35% and Vy at 20%, Minh controls the tile. If Lan is hired, identify Lan as manager. Demonstrate a tie with the incumbent, a control change, a funded build lock, a Bank-owned tile, and a minority shareholder with no build authority. A changed controller must not silently redirect an unsent offer.

#### Personal finances and market history

- Reconcile net worth against the [engine calculation](../engine/state.ts#L122) and [own authorized balances](../engine/views.ts#L261). Separate free, held and total cash. Include the Book value of the player's share of each asset, receivables, bank and peer debt, credit, borrowing headroom, estimated interest on the current balance and queued commitments. Keep market profit, final score and net worth distinct. Let the player inspect a holding or its order directly.
- Show the present cycle, Heat, base interest, active modifiers and high-impact changes. Compare completed years for city economic revenue, closing Heat and private income from holdings. List district purchasing power, labor supply and demand, goods, fulfillment and post-fee revenue using the [market report](../engine/types.ts#L1001). Give a plain-language interpretation alongside the numbers. Show zero-demand fulfillment as inapplicable. Explain the difference between the city economic measure and district post-fee receipts.
- [Public views](../engine/views.ts#L235) expose the latest market and annual reports. Build a bounded history from authorized settled records. Make it consistent across reconnect, late arrival and seat handoff. Scope personal records to the room and viewer. Never derive private figures by reading another seat's state. Upsert each completed year once, ignore stale updates and keep live values and speculative forecasts out of past results. Label missing observations and zero comparison bases honestly. Test opening year, no demand, no capacity, a recession reset, a debt ban and a pending order.
- The offline study uses four illustrative market snapshots with the rules engine's `resolveMarket`, `computeNextHeatAndMacroState`, Book, interest and debt calculations. They are scenarios, independent of any user's session. For the shown portfolio, $1,840 total cash plus $2,915 in holdings minus $400 debt yields $4,355. A pending $200 build reduces available cash to $1,640, with net worth unchanged until execution. Economic revenue increased from $2,080 in Year 3 to $2,394 in Year 4, while closing Heat rose from 67 to 72. Year 5 starts overheated. Its base rate of 14% is separate from the player's 16.4% rate. Use live values in the product.

### 09.6 · Make all 32 tiles work in 3D

Keep the [existing clockwise positions](../web/app.js#L1058). Build the 24 plots, four hubs and four civic corners as individually selectable 3D objects. Use an orthographic camera with a readable default angle and comfortable limits. Include rotation, zoom, panning, reset, tap and precise hit testing. Distinguish a camera gesture from tapping a plot. A camera movement must never issue a game command. Keep the city center visually secondary and avoid blocking any selectable lot with tall scenery. Offer a straight overhead view with selectable owner-coded IDs for all 32 tiles and a way back to the original camera.

Use the updated study as an interaction reference. At overview scale, 100 CSS pixels of horizontal travel rotate the board by about 10 degrees with a mouse or 12 degrees by touch. Vertical jitter leaves the pitch untouched. Keep the camera scale constant across bearings and stop on release. Provide 45-degree stops, fit the whole board, and allow wheel or pinch zoom plus bounded panning. Focusing a tile preserves orientation and moves the selection clear of its inspector. No sudden spin or automatic orbit. Do not reset the view on a clock update.

Keep the city moving independently from the camera and game logic. The reference uses 16 moving cars in two lanes and a ferry between the bridges. Use time-based paths, modest speeds and consistent depth. Avoid distracting overlay movement. Provide a pause switch, honor reduced motion on first load and suspend motion in hidden tabs. Motion must never advance the game clock, trigger commands or enter replay state.

Use original local models for bare land, R/I/C levels 1–3, both park levels, transit hubs 4/12/20/28 and distinctive civic buildings 0/8/16/24. Model silhouettes and district details should carry the visual difference at table scale. Preserve exact game indices across rotations. Show tile numbers and prices on demand. Show only public development in shared art. Keep viewers' own pending orders distinguishable from completed buildings. Never display an opponent's plan.

Provide keyboard selection, touch, reduced motion and a synchronized accessible list by district or owner. Keep all gameplay available when WebGL is unavailable or the context is lost. Keep the renderer independent of engine state and authorized projections. Reuse meshes and materials, update changed objects only, render on demand when animation is off, cap display resolution for low-end devices, and release resources on exit. Include an asset inventory, authorship, local dependency versions and notices. No third-party asset calls should be necessary at runtime.

### 09.7 · Explain the next legal move

Build a compact guide from [the actual stage](../node/web-session.ts#L239), the current seat and the authorized view. Show who may act, the time left, what is required or optional, one direct action and its consequences. Take the player to the real control. A suggestion must never place an order, cast a vote or sign a contract by itself. Explain each unavailable action with the relevant reason. Never invent a missing phase when the server skips it.

| Situation | Example Vietnamese copy and action |
|---|---|
| Your land draft | “Đến lượt bạn. Chọn một ô chưa có chủ ở Q1 hoặc Q2.” Highlight eligible plots, show the exact cost and explain the 15-second fallback. |
| Another seat is choosing | “Lan đang chọn đất. Bạn có thể xem trước các ô còn trống.” If the active seat is a bot, expose the appropriate bot action. |
| Role or objective enabled | “Chọn một vai trò còn trống.” / “Giữ một trong hai mục tiêu bí mật.” Respect the reverse draft, 15-second role window, simultaneous private 20-second objective window and already-confirmed choices. |
| Election or decree | Show the actual ballot or authorized decision, deadline and a waiting state for others. |
| Negotiation | “Mọi người cùng hành động. Bạn còn 3 AP.” Show the actual remaining AP, free cash and pending commitments. Suggest a legal build, bid or trade based on what the viewer can do. |
| Veto or public auction | Surface the urgent sub-window with the same continuing 120-second clock. Respect the 30- and 90-second boundaries. |
| Blocked action | “Ô này vừa trúng đấu giá. Bạn có thể xây từ năm sau.” / “Chỉ còn 1 cổ phần khả dụng. Hãy giảm số lượng hoặc chọn ô khác.” Never silently adjust the quantity or price. |
| Ready or waiting | “Bạn đã sẵn sàng. Đang chờ 2 người.” Distinguish readiness from advancing. Explain when settlement is available. Do not imply the player has to use every AP. |
| Settlement and end | Show the largest visible cash changes, debts, completed or cancelled orders, then the correct next-year control. In Year 12 show the Legacy breakdown, tie-breaks and replay availability. |
| Paused, disconnected, rejoining or switching seats | Explain the next authorized action, clear private content on handoff and restore the correct viewer's guide. No hints from the previous desk. |

## Review plan

1. Follow [AGENTS.md](../AGENTS.md), [HANDOFF.md](../HANDOFF.md), [acceptance](../docs/ACCEPTANCE.md) and [delivery format](../docs/DELIVERY.md). Preserve all earlier submissions, reviews, reference data, defaults, accepted rules, configuration and replay compatibility. Keep documentation and code comments in English. Localized player text is bilingual.
2. Implement all seven areas in the same Wave 09 scope. Begin with a complete path from lobby to first settlement in Vietnamese, then cover the remaining stages and English parity. Keep all existing actions accessible, including advanced play. Connect the 3D surface to authorized game views. Keep sample data, the frozen clock and simulated commands out of the game.
3. Run the release command, all 26 active Codex suites through 08 R4 and new regression tests. Report archived 04 R1 and 06 R1 separately. Preserve the old review files. Separate genuine regressions from obsolete assertions about old visible labels or layout. If an assertion becomes obsolete, report the exact comparison and demonstrate equivalent behavior without special-casing tests.
4. Verify desktop and compact layouts with long Vietnamese names, keyboard-only operation, touch, 4–6 seats, both languages, hotseat privacy, reconnects and two independent viewers. Test live updates during edits, language changes, help, avatar changes and rapid seat navigation. Check that the same ordered game commands yield identical states, scores and replays across locales and portraits.
5. Test actual 3D interactions including picking every index after rotation, pinch, pan, drag without an order, reset, focus and back, resize, steep views, tall buildings, overlapping markers, keyboard selection and WebGL fallback. Verify that live updates preserve the camera and drafts without exposing private data. Record browser, device, viewport, rendering performance and memory behavior across repeated room changes. Check drag sensitivity, constant scale across eight bearings, correct selection after rotation, camera restoration, movement pause and reduced motion. Test the financial reconciliation example, history after reconnect and rule search while an order is in progress. Keep the default play surface free of sidebars and open sheets. Include browser evidence of lobby, draft, negotiation, divided ownership, a blocked action, rule lookup and final score. If browser evidence is unavailable, identify the gap honestly. Separate usability observations from automated checks. A useful first-player trial asks the player to identify the active seat, buy land, find their holdings, submit a legal order, mark Ready and explain one cash change without coaching.
6. Submit `deliveries/09-r1.md` with the touched files, runnable instructions, limitations and a mapping from 09.1–09.7 to tests and screenshots. End with `READY_FOR_REVIEW` or document a concrete blocker. Leave implementation approval to Codex and release decisions to the owner. Do not commit, push, deploy or begin another wave.

## Handoff

[Open the Wave 09 Revision 1 prompt for Gemini](09-prompt.md). Design approval authorizes implementation. Only a subsequent independent review can accept the delivery.
