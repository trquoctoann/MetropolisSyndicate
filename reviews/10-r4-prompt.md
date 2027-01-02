# Gemini · Metropolis Syndicate · Wave 10 Revision 4

Codex reviewed [R3](../deliveries/10-r3.md) and issued **CHANGES REQUESTED**. Read [AGENTS.md](../AGENTS.md), [HANDOFF.md](../HANDOFF.md), [acceptance](../docs/ACCEPTANCE.md), [the approved scope](10-prompt.md), [the R3 assignment](10-r3-prompt.md) and [the R3 review](10-r3.md). Work on the shared uncommitted Wave 10 tree. Keep all prior submissions, study files, screenshots and every file in `reviews/` intact.

## W10-R3a · One consistent insurance forecast

Fix the remaining forecast presentation issue in the normal VI and EN game. Preserve the R3 economics, order of operations and private views. Use actual authorized lock and forecast data.

1. Reproduce [the independent Edge cases](10-r3.browser.mjs) and [the ledger controls](10-r3.check.mjs). With the same Y7 position, pay down bank debt **first**, then open the demolition forecast for #3. Exposure at lock starts from 2,010 before repayment. Repaying 10 leaves 2,000, two slots and no refund. Repaying 11 leaves 1,999, one slot and a conditional 128 refund for the newest policy. Repaying 75 leaves 1,935 with the same 128 refund. Demolition adds zero to those amounts. It lowers exposure later, to 1,275 / 1,274 / 1,210 respectively. Compare against the same submitted position without demolition.
2. Distinguish the full projected refund at this year's lock from the effect of the action being previewed. Show the relevant amount once, with a clear source. Do not say the total is zero when a refund is already pending. Keep the separate future exposure explanation. Never call an insurance refund sale proceeds or borrowing. Do not show seller, unsigned-offer or falling-capacity language for a demolition with unchanged current capacity. Retain the real conditional seller warning and avoid double counting or attributing other pending cash flows to this action.
3. Add permanent product checks using real commands and the settlement ledger. Exercise repayment followed by a separate forecast in both languages, browser modes and on a narrow phone. Cover the threshold, mixed order batches, standalone demolition, the actual 5,000-share sale, a refresh and a viewer switch. No private warning may transfer to another seat. Keep loan, co-investment, tender and historical replay behavior intact. Production and product tests must remain independent of review files.

## Verify and hand off

Run the [R3 reproduction block](10-r3.md#reproduction) including the linked earlier checks. Report product, active review, archived and reference outcomes separately. Compare R4 to R3 and explain any differences. Document equivalent evidence if a historic text assertion becomes stale. Keep test counts honest and leave the old assertion intact.

Save fresh, credential-free VI/EN evidence under `deliveries/10-r4-screenshots/`. Write an English [delivery](../docs/DELIVERY.md) at `deliveries/10-r4.md` including the boundary table, before/after UI behavior, actual refunds, files, commands, results and limitations. Finish with standalone `READY_FOR_REVIEW` or `BLOCKED` with a specific dependency. Stop for Codex.

Keep the tender pilot off by default, the Infrastructure King rate at 8% and Industry prices at 150 / 250 / 400. No balance changes, edits to historical evidence, self-approval, commit, push, deployment or Wave 11.
