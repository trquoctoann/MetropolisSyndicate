# Gemini · Metropolis Syndicate · Wave 10 Revision 1

**The owner has approved Wave 10. Implement the work in the shared project now.** Deliver a playable build, permanent regressions, reproducible experiments and an English report. The main question is whether players can identify a worthwhile late decision, understand its consequences and still choose to pass.

## Start here

1. Read [AGENTS.md](../AGENTS.md), [HANDOFF.md](../HANDOFF.md), [GDD 2.2.1](../docs/GDD-v2.2.1.md), [acceptance](../docs/ACCEPTANCE.md), [delivery format](../docs/DELIVERY.md), [Wave 09 acceptance](09-r6.md) and [the approved gameplay proposal](10-gameplay-proposal.md), especially section 5. The owner approved that proposal after it was written. This assignment authorizes implementation and defines the scope for R1.
2. Start from accepted Wave 09 on `main` at `3454d7c701c1448f8d68a1095a758a051ca01b66`. Check the working tree. The Wave 10 proposal, [decision study](10-arena-decisions.mjs), [paired study](10-bot-study.mjs), [summary](10-study-summary.mjs) and this prompt are local Codex inputs and may be untracked. Preserve them and all previous work. Keep `reviews/`, historical deliveries, GDD, acceptance files, reference data and design artifacts intact. Production must run without reading any review file.
3. Work through all sections in this revision. Ship the guidance in the normal VI/EN game. Expose the tender pilot as an explicit table-creation option, **off by default**, with a deterministic config and simulator switch. Keep fee and factory experiments outside live defaults. Document implementation assumptions and new pilot rules separately from the GDD.

## 10.1 · P0 · Explain a decision before commitment

Use the real engine, authorized projections and the existing 3D inspector, Actions, Assets, Market, settlement and Rules. Keep the board quiet, with one contextual next action. Make the same actions reachable on the non-WebGL fallback. Localize new text, state changes, feedback, help and ledger summaries in VI and EN. Preserve drafts, focus, camera, phone scrolling and live updates.

- **Investment.** Compare a build or upgrade against keeping the cash. Separate immediate price, held and free cash, remaining AP, incremental operating result, years remaining and the contribution to final valuation. Respect list-price Book, actual profit history, shares, effective costs and tax. Label estimates and assumptions. Never invent future profits or promise a final rank.
- **Heat and insurance.** Explain the player's incremental qualifying spend, the next Heat step, policy price, expiry, exposure, capacity and refund risk before repayment or asset changes. Explain non-stacking strikes without revealing another player's target. At settlement show realized spend, net voluntary debt, utilization, cooling, raw Heat, reset, policy outcomes and major personal cash changes. Use the existing forecast and settlement arithmetic once. Preserve AC08, AC19, AC20, AC23 and the insurance-before-rescue order.
- **Private objectives.** Give all 12 existing objectives an actionable private progress view in Assets. Distinguish current, conditional and final results. Show thresholds, qualifying amounts and remaining conditions. Include debt, ownership, actual vs projected tax and after-tax shortfalls where relevant. Use the same predicates as [scoring](../engine/scoring.ts). Omit unavailable information until authorized. Clear private information on viewer or table changes.
- **Politics.** Show the voter's base, park, underdog, role, restructuring and campaign contributions, current tier minimum and next reachable threshold. Keep custom spending and show the full contribution to the city. After antitrust or no-confidence filing, surface a separate vote and deadline for eligible players, including the filer. Never auto-vote. Explain decree costs, affected loans, subsidy and inspection effects, actual or conditional stimulus transfers, veto outcomes and macro consequences. Preserve the privacy of the real city budget where required.

Regression fixtures from [the arena](09-arena-analysis.md) include the following. Derive results from actual engine paths. Show private facts only to the entitled viewer.

| Fixture | Expected evidence |
|---|---|
| Campaign 400, 700, 800, 900 | First three buy two campaign votes each. 900 buys three. The full amount reaches the budget. |
| Year 7 Minh repays 75 | Exposure 2,010 → 1,935. Capacity 2 → 1. Show which policy is at risk and the 128 refund at lock. |
| Year 8 | Recorded Heat 85 → 89 with seven expiring policies. The legal earlier #5 upgrade replacing Trang's strike reaches raw 91 and pays 3,500, with the later duplicate upgrade removed. Keep future branch outcomes out of live hints. |
| Cash Fortress | 3,133 less 197 tax leaves 2,936, short by 64. Debt and four developed plots remain separate tests. |
| City Creditor | Principal 299 vs 300, capped qualifying interest 249 vs 250 and one vs two distinct qualifying borrowers. |
| Filing and veto | Filing alone adds no ballot. An explicit vote changes the eligible tally exactly once. |

## 10.2 · P0 · Municipal service tenders

Implement one experimental mechanic end to end in the authoritative engine, config, validation, state, ledger, previews, server, multiplayer, hotseat, bots, replay and existing UI. Keep ordinary sealed land auctions and their backups intact.

**End of Year 9.** After the scheduled [budget reconciliation](../engine/settlement.ts#L678), read the reconciled public budget B once. If reconciliation is unavailable, leave the pilot inactive. Never derive public eligibility by probing hidden funds. Fix the package count k and ceiling C for all three years. For k above zero, C = min(250, floor(B / (6 × k))). Reserve 3 × k × C once. At most half of B can be reserved.

| B | Packages per year | C | Initial reserve |
|---:|---:|---:|---:|
| 899 | 0 | — | 0 |
| 900 | 1 | 150 | 450 |
| 1,799 | 1 | 250 | 750 |
| 1,800 | 2 | 150 | 900 |
| 3,223 | 2 | 250 | 1,500 |

One package covers the entire city. With two packages rotate district pairs as follows.

| Year | A | B |
|---|---|---|
| 10 | Q1 + Q2 | Q3 + Q4 |
| 11 | Q1 + Q3 | Q2 + Q4 |
| 12 | Q1 + Q4 | Q2 + Q3 |

- **Eligibility.** Freeze each year's eligibility from the previous year's closing owner-CEO of at least one developed R, I, C or P in the covered area. Exclude hubs, corners, vacant land, minority shares and delegated management alone. A later sale, manager change or new build does not rewrite that snapshot. The service is personal. Preserve property rights and existing restrictions on the seat's ability to act.
- **Submission.** During the existing simultaneous Phase 2 in Years 10–12, accept at most one optional sealed quote per player per year across all packages. Require an eligible package, safe integer 100 through C inclusive, 1 AP and 100 free cash. Lock exactly 100 and spend exactly 1 AP atomically. No backup, replacement, automatic borrowing or auto-funding. Invalid or duplicate submissions change nothing. Ready or timeout with no entry means abstention. Preserve accepted orders through reconnect, timeout and takeover.
- **Resolution.** Resolve once at the Phase 2 lock before the market. Integrate with the [existing lock sequence](../engine/auction.ts#L1356) without reordering political closure, liquidation auctions, debt capture or insurance checks. Use a fixed package order and the existing annual `tieOrder`. Lowest valid quote wins, including a sole bid. Release losing holds, retain AP spent, consume the winner's 100 cost and pay the exact invoice from the reserve. Release the unused annual allocation to discretionary funds, including empty packages. Keep later years' allocations protected. At Year 12 close no tender holds or reserves remain.
- **Accounting.** Show reserved and spendable funds distinctly. Prevent double spending through decrees or other outflows. Preserve public versus actual budget semantics and existing term accounting. Internal reserve movements give no performance credit. Account for each real invoice once. Net personal cash is taxable under ordinary rules. Exclude the service itself from tile profit, Vfinal inputs, design capacity, market share, city economic revenue, Heat, Prestige and direct Legacy bonuses. Preserve legitimate downstream cash effects.
- **Example.** At B = 3,223, 1,723 remains discretionary. A receives Minh 180 and Trang 160. B receives Linh 200 and Khoa 220. Trang nets 60 and Linh 100 before tax. The city pays 360, releases 140 and retains 1,000 for later years. Four bidders each spend one AP. Assert exact reconciliation from the engine ledger.

## 10.3 · P1 · Negotiation and live integration

- When a visible supply gap or capital need creates a legal opportunity, suggest one relevant existing contract and eligible counterparty. Show estimated incremental benefit, cost, obligations, term and risk to both sides. Open an editable draft only. Preserve explicit proposal and acceptance. Do not automate trading, change contract economics or expose private counterparties' finances.
- Make active tenders discoverable from the existing action selector or eligible plots. Explain why an entry is available or blocked. Show deadlines, package districts, ceiling, cost, own hold, net-if-won, loss, tie and abstention consequences. Keep a private receipt and a clear post-lock result. Update the searchable rulebook, guided practice and setup explanation without adding a permanent HUD panel or changing normal defaults.
- Preserve the server's command authority and authorized public/private views. Cover direct dispatch, batched settlement, preview, save/reload, import/export, live events and bot/takeover paths. Before lock, keep rival participation, amounts, holds and targets hidden under the existing sealed-order rules. After lock disclose only authorized adjudication results. AC16 must hold for two indistinguishable worlds with different rival entries. Never derive a confirmed win from a preview.
- Version the experimental format explicitly. Preserve old omitted options, configuration versions, seeds, command order, deterministic RNG and original replay behavior. Explicitly test disabled and pre-Wave 10 bundles with no extra tender ledger noise. On edits, delayed replies, language changes, reconnects or authority changes, cancel stale projections, revalidate and prevent duplicate submission.

## 10.4 · Evidence for the gameplay decision

Use the real simulator and authorized bot views. Put new study code and reproducible commands outside `reviews/`. Match player count, strategy assignment, seed and opening configuration within each pair. Allow decisions to adapt. Report 4, 5 and 6 seats separately. Reuse the [existing 24 seeds per size and rotation](10-bot-study.mjs) for the principal tender comparison. Keep a separate sample or sensitivity run where the standard bot's late-action cutoffs would bias results.

1. **Pilot off vs on.** Keep the Infrastructure King rate at 8%. Give bots a genuine choice of package, quote or abstention, using only permitted information. Check late opportunities with a policy that considers legal late actions beyond the [current bot cutoffs](../sim/bots.ts#L1376). Record eligibility, legal alternatives, voluntary passes, AP by type, distinct bidders, competing valid bids per award, net payments, concentration, budget impact on decrees, leader changes after Year 8 and top-two Legacy gaps. Include inactive and underfunded games in overall results and break them out.
2. **Hub rate.** With tenders off, compare 8% vs 7% in isolation. Rotate roles independently of strategy within legal drafts and explain sample size and uncertainty. Distinguish role win rates conditional on appearance from seat and strategy effects. Keep the live rate at 8%.
3. **Industry.** With tenders off and the role fee at 8%, separately test I2 and I3 economics, price sensitivity, upgrade payback, labor, actual sell-through, competing factories and effects on neighboring districts. Vary one factor at a time. State all experimental values. Keep production prices, balance and AC01/AC05 fixtures unchanged. Add targeted Heat 60–64 insurance cases before drawing conclusions about that band.

Report each owner target as met, missed or unverified with its denominator and comparison. Seek at least one additional meaningful non-defensive choice per player across Years 10–12, more than half of awarded packages contested by at least two valid bidders, at most 10% additional late-turn time and at most 5% wider median winning margins. Define meaningful choice before measurement, distinguish opportunity from actual use and report seat-level coverage. Count deliberate passes separately. Flag a zero baseline or zero awards explicitly.

Use matched human timings for a human duration claim. If unavailable, give a short repeatable playtest protocol, mark timing and human comprehension unverified and report bot timings separately. Record whether fresh players can recognize a cheaper campaign tier, expiring policy, pending plaintiff vote and after-tax shortfall. Keep an ineffective pilot off and explain the evidence. Do not tune defaults, discard failed pairs or fabricate passes to meet targets.

## 10.5 · Verification and handoff

- Add permanent tests of real commands, projections, HTTP/SSE and rendered browser behavior. Include all funding boundaries above, absence of reconciliation, a tied price with reversed arrival order, lone and empty packages, zero-margin bids, invalid integers, wrong year, changed control, insufficient cash/AP, duplicate clicks, interactions with land holds, loans and simultaneous orders, no double payment and deterministic Year 12 settlement. Check exact accounting, invariants, private information and replay at every settlement. Cover AC01–AC25, especially AC13–AC17, AC20, AC23 and AC25.
- Exercise a real new game with the pilot enabled and another disabled. Demonstrate the Year 9 close through Year 12, mobile and laptop layouts including 360 px, two independent VI/EN clients in one room, viewer isolation, hotseat privacy, live refresh during edits, retries, disconnection, timeout, bot play and post-game replay. Include screenshots without credentials under `deliveries/10-r1-screenshots/`. Document the seed, configuration, commands, exact outcomes and browser limitations.
- Run `npm.cmd run check:release`, all commands in the [R4 verification block](09-r4.md#reproduction) and the [R6 browser supplement](09-r6.md#reproduction). Shared commands need only run once. Run all new Wave 10 tests, a deterministic enabled 12-year example and the studies. Run `node reviews/10-arena-decisions.mjs` against the original rules. The deliberate additional Year 12 order must still fail for insufficient AP. Confirm the [original arena](09-arena-analysis.mjs) still matches 308 commands, 1,818 ledger entries, all 12 settlements and scores 13,242 / 9,353 / 9,025 / 7,146.
- Keep pre-existing counts separate. Wave 09 baseline was 228 product tests, 382 active Codex checks, 9 separate R6 product browser checks, 6 examples and 16 standalone references. Report the archived 04-r1 and 06-r1 pair separately with the two known historical mismatches. Never edit historical checks, suppress failures or count skipped tests as passes. Check tracked and new-file hygiene.
- Update English run instructions and write [the delivery report](../docs/DELIVERY.md) at `deliveries/10-r1.md`. Map 10.1–10.5 and each applicable AC to files, tests, measurements, limitations and evidence. Include the enabled and disabled launch paths, a readable experiment summary, machine-readable results and exact reproduction commands. Keep all project documentation, comments, tests and reports in English. Player-facing text is bilingual.

**Deferred.** No fourth building level, event deck or forced events, passive deposit interest, automatic plaintiff votes, mandatory AP spending, shortened game, direct Legacy purchases, objective payout changes, park vote cap, bankruptcy quota, new decree cooldown or blanket insurance repricing. Keep accepted rules outside this explicit pilot, including CEO succession, credit, antitrust, scoring and all 12 years.

Do not commit, push, publish, deploy, approve your own submission or start Wave 11. End the delivery with standalone `READY_FOR_REVIEW` when the implementation is ready for independent review, or `BLOCKED` with a specific unresolved dependency. Stop for Codex.
