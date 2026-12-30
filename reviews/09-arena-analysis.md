# Metropolis Syndicate · Four-player arena assessment

**Decision advice for the owner.** Keep the auction, backup, credit and Heat interaction. First make consequential choices legible. The first design experiment should address the shortage of useful late actions and the concentration of income. Keep balance changes outside the [Wave 09 R1 implementation review](09-r1.md).

## What was verified

The two accounts use different room codes, CW4V87 and YKQ25M. The owner's subsequent export supplies one complete game. This is **one** observation with four agent players. The state log has no independent evidence of chat, browser clicks, deliberation, elapsed time or enjoyment. Use a human session to test readability and onboarding.

I transcribed the ordered commands from the pasted JSON using compact notation in [the analysis script](09-arena-analysis.mjs). I used the supplied seed `live-arena-01`, names, the matching v2.2.1 configuration with schema 1.3.0, all modules enabled, both-ends credit, post-fee antitrust and hubs included. The export omitted the optional CEO field, so the schema default applies. The program can also compare the expanded bundle to an original JSON file if available.

```powershell
node reviews/09-arena-analysis.mjs
```

The engine accepted **308 commands** with invariants enabled and produced **1,818 ledger entries**. After saving and reloading, serialized states and ledgers matched at **12/12 settlements**. All four scores and their components match the export account. I also imported the reconstructed bundle in a fresh WebSessionStore. All four views had 12 history rows, Heat 15 at the two resets and the correct individual Year 12 operating income. The pasted export contains commands and counts, so the ledger comparison is between my two runs. I did not compare a separately supplied original ledger byte by byte.

The variants below hold later commands fixed unless stated. They measure what a change did under those decisions. Real players could respond differently. No rule, production configuration or saved game was changed.

## The turning points

| Year | Cycle during play | City revenue | Closing Heat | Owned / 28 | Max level / 24 | Builds and upgrades | Bids | Idle AP / 12 | Bank debt | City budget |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | Boom | 766 | 48 | 12 | 0 | 4 | 8 | 0 | 0 | 46 |
| 2 | Boom | 2,202 | 82 | 18 | 0 | 6 | 6 | 0 | 1,870 | 204 |
| 3 | Overheat | 3,000 | 15 | 19 | 1 | 7 | 1 | 4 | 2,920 | 307 |
| 4 | Recession | 2,540 | 25 | 23 | 2 | 7 | 4 | 1 | 1,665 | 469 |
| 5 | Recession | 3,204 | 35 | 23 | 5 | 7 | 0 | 5 | 1,440 | 301 |
| 6 | Recovery | 6,295 | 63 | 26 | 8 | 9 | 3 | 0 | 2,575 | 384 |
| 7 | Boom | 9,309 | 85 | 26 | 15 | 12 | 0 | 0 | 2,475 | 1,790 |
| 8 | Overheat | 8,449 | 89 | 28 | 17 | 4 | 2 | 1 | 0 | 2,442 |
| 9 | Overheat | 9,395 | 15 | 28 | 19 | 5 | 0 | 3 | 0 | 3,223 |
| 10 | Recession | 5,133 | 25 | 28 | 22 | 3 | 0 | 7 | 0 | 5,958 |
| 11 | Recession | 5,920 | 35 | 28 | 22 | 0 | 0 | 8 | 0 | 6,705 |
| 12 | Recovery | 8,129 | 34 | 28 | 22 | 0 | 0 | 6 | 0 | 7,986 |

**Years 1–2.** All 24 available AP were used. The #27 and #4 primary contests were decided by $10 and $30. Across the whole game all 24 sealed orders won something, including **eight backup awards**. Backups preserve agency and also speed up saturation. Keep them. Explain the larger of the two escrow amounts, the fallback and the earliest legal build year. Show both pending targets. The current 3D inspector actually rejects a legal bid, even though the recorded game commands succeed.

**Years 3–7.** Two recessions occurred in Years 4–5 and 10–11. There was real early liquidity pressure. Trang closed Year 5 with $166. All four borrowed from the bank at some point. There were 16 P2P proposals and four accepted loans, the last in Year 7. Outstanding P2P balances continued into Year 10 even though bank debt reached zero at the close of Year 8. Khoa overtook Linh in Book net worth in Year 7. His lead over Linh grew from $373 to $1,146 to $2,099 in Years 7–9. Do not equate Book net worth with the terminal score.

**Years 8–12.** The last land went in Year 8. Twenty-two of 24 plots were maxed at the close of Year 10. Only C2 on #5 and #10 stayed below maximum. In Years 10–12, **21 of 36 AP were unused** against **14 of 108** in Years 1–9. The 15 spent AP comprised three upgrades, nine security orders and three strikes. Minh used 0/9, Trang 1/9, Linh 5/9 and Khoa 9/9. All ten AP actually spent in the final two years went into security or strikes. Politics, negotiations and zero-AP choices still existed. This is a narrower action mix with sharply unequal participation. Requiring all AP to be spent would add busywork.

The city had $6,705 after Year 11 and **$7,986 at game end**. Campaign receipts were $3,300 and wealth taxes $4,698 across the game. These are gross sources before other city receipts and spending. Players have a reason to hold cash because each dollar kept is one Legacy point. An expensive upgrade must compete with keeping its cost, including its effect on taxes, final property value and objectives. A one-year operating preview alone cannot resolve that choice.

## Why Khoa won

| Player | Cash | Final property | Prestige | Objective | Legacy | Operating income over 12 years |
|---|---:|---:|---:|---:|---:|---:|
| Khoa | 7,026 | 5,266 | 0 | 950 | **13,242** | 16,664 |
| Linh | 2,634 | 4,819 | 900 | 1,000 | **9,353** | 10,938 |
| Minh | 3,259 | 3,976 | 790 | 1,000 | **9,025** | 8,879 |
| Trang | 2,936 | 4,020 | 190 | 0 | **7,146** | 9,076 |

There were no final receivables, debts or bankruptcy deductions. The winning gap of **3,889** decomposes into **+4,392 cash +447 property −900 prestige −50 objective**. Linh and Minh were only 328 apart. Khoa paid $4,305 for auction wins and $2,400 in construction contributions. Linh paid $3,425 and $3,300. Their combined acquisition and construction outlays differed by just $20. Both also paid $400 for the draft. The difference in cumulative operating income was **$5,726**. That is the first place to investigate.

| Source of Khoa's operating income | 12-year total | Share |
|---|---:|---:|
| Industrial | $11,544 | 69.3% |
| Hubs | $4,158 | 25.0% |
| Commercial | $962 | 5.8% |

Shares are rounded. Khoa's portfolio eventually comprised four I3, one C3 and three hubs. In Year 2 alone #15 generated $354 of $487. A single-market sensitivity check holding other positions fixed reduced his income to $303 when #15 stayed at I1. The $100 upgrade added $184 that year including hub effects. Assess how often this happens under different demand and competition. The most promising balance question is the industrial return and hub combination under scarce competition.

**Role versus holdings.** I recomputed each of the 12 markets with its original macro conditions and checked all four payouts and city revenue against the replay. Removing only Khoa's role on each fixed board reduced cumulative pre-tax operating income by **$1,446**. The hub premium contributed $1,027 and avoided administration $419. This is a direct flow estimate. It cannot be subtracted from Legacy to simulate a different game. A different balance changes financing, purchases, rivals and terminal valuations.

- [Administration](../engine/market.ts#L1146) counts acting management of R/I/C only. The count peaked at five. The normal fee there is 3%, and Khoa paid zero. Hubs and parks do not count. A full replay with the exemption cut from six to five returned exactly the same scores. A cut to four reduced Khoa to 12,850, still 3,497 ahead.
- Lowering only the hub premium from 8% to 7% or 6% stopped the unchanged replay at the Year 2 $400 P2P loan to Trang. Khoa had exactly $400 free in the recorded sequence, versus $393 or $386. A fair comparison needs adaptive choices, including skipping the loan. Do not silently fund the difference or extrapolate a completed game.
- Builder retains 10% maintenance relief on qualifying managed buildings alongside the 20% construction discount. Politician already has a 30% discount on covert actions and filings plus one election vote. Banker earned just $3 in explicit P2P bonuses here, with bank-interest savings and earlier investment opportunities separate. Test role totals with seat, opening order, objectives and strategies rotated. Avoid paying passive interest to the largest idle cash pile.
- Park votes matter but the three-P2 owner still lost the last ballot. Record the number of elections where parks change the winner and the prestige, maintenance and land opportunity costs before capping votes. The separate [Wave 05 study](05-r3.md#L49) saw one rescue and no forced liquidation or Chapter 11 in 330 games. It offers limited information on human risk taking or these four roles. First stress-test leverage, due loans and recession timing. A bankruptcy quota is unnecessary.

## Year 8 was the key decision

The opening Heat was 85. Construction spending of $570 and zero net new bank debt added five Heat, utilization added seven, cooling removed eight. The resulting **89** left the policies unpaid. [Heat](../engine/heat.ts#L110) uses the ratio of city revenue to design capacity and rounds at thresholds. A subsidy can increase both terms.

| Replay branch | Year 8 revenue | Construction | Heat before reset | Insurance paid | Trang Legacy |
|---|---:|---:|---:|---:|---:|
| Recorded decisions | $8,449 | $570 | 89 | $0 | 7,146 |
| Allow R subsidy by changing Trang's veto vote | $8,804 | $570 | 89 | $0 | 7,186 |
| Drop only Trang's strike | $8,449 | $570 | 89 | $0 | 8,224 |
| Drop both strikes on #31 | $8,752 | $570 | 90 | $3,500 | 9,696 |
| Bring Trang's Year 9 upgrade on #5 forward, keep both strikes | $8,470 | $770 | 91 | $3,500 | 9,545 |
| Bring #5 forward and skip Trang's strike | $8,470 | $770 | 91 | $3,500 | **9,711** |

Both strikes targeted the same factory. [The engine groups them](../engine/covert.ts#L755). Linh paid $322 and Trang $226 for one effective interruption. Dropping either alone preserved the market result. The subsidy by itself could not move utilization to the next Heat point. Dropping both strikes crossed the threshold and shifted the next recession forward one year. The last branch moved the same #5 upgrade from Year 9 to Year 8, removed Trang's duplicate strike and kept the other commands. Trang finished third ahead of Minh at 9,637, with Khoa still first at 14,204. **A legal move already existed that could change a placing.** No player could know the other's hidden strike in advance.

Show the player's own incremental spend, the conditions for the next Heat point, policy expiry and the non-stacking rule. Mark estimates as conditional. Never confirm an opponent's uncommitted action or promise an exact trigger. The post-settlement explanation can use the visible realized numbers.

### Insurance

- Year 3 at Heat 82 had five policies at $340. They paid $2,500 on $1,700 of premiums, net **+$800**.
- Year 7 at Heat 63 had eight purchases at $160. Minh repaid $75 after buying two. His qualifying C/I Book of $1,515 plus debt went from $2,010 to $1,935. Capacity fell from two to one. The newest policy was cancelled with a $128 refund. Seven expired in Year 8. Net **−$1,152**.
- The table's entire insurance cash flow was **−$352**. A $500 payout on $160 yields $340 net or 212.5% conditional profit. Ignoring refunds, time value and taxes, the break-even chance of a payout in the covered window is 20%, 32%, 48% or 68% at $100, $160, $240 or $340. The $160 band ends at 64. Sales close in recession or at 85.
- [Purchase and lock](../engine/banking.ts#L240) both use exposure. Preview the post-payment capacity, the affected policy and the refund on repayment or asset changes. Measure payout probability by opening Heat, exposure, remaining years and player count before repricing. The most interesting test is whether a player can cheaply force a trigger using construction after others have committed.

## Politics and objectives

**Election clarity.** Weighted results were 9 for Trang in Year 4, 11–5 for Minh in Year 7, and 12–8–3 for Minh, Linh and Trang in Year 10. The last four votes from Trang helped Minh. A self-vote instead yielded 8–8–7, still a Minh win by the lower opening net worth tie-break. Supporting Linh was a different strategic possibility. Avoid calling a self-vote decisive.

[Campaign weight](../engine/politics.ts#L93) adds one vote at $100, two at $400 and three at $900. Minh and Linh spent $700 and $800 in Year 10. Setting both to $400 preserved the result and raised their final scores by 254 and 313. In Year 7, reducing only Trang's $500 to $400 preserved her votes, raised closing cash in Year 12 to $3,013 and produced **8,123 Legacy**, up 977. Show base, park, role, underdog and spend votes separately, the cheapest amount for the current tier and the next threshold. Keep exact custom amounts because campaign revenue also funds the city.

**Policy choice.** Eight subsidies were proposed, six passed. R was vetoed in Years 8 and 12. One inspection and all nine rate cuts passed. Vetoing just the four rate cuts in Years 9–12 left all scores unchanged. Bank debt was already zero. Replacing Year 10's industrial inspection with $500 of stimulus and preserving the recorded votes shortened the recession by one year and widened the winner's margin to 4,877. Vetoing the inspection alone added 247 to Khoa. A zero change in current operating profit can conceal a $125 per-person transfer and a macro transition. Show each separately, with authorized budget information. Measure diversity again before adding cooldowns. Simply blocking a repeated target still allows alternating R and C.

**Antitrust.** Khoa crossed the revenue test only at Year 12 close. His exact shares rounded to 34.723%, 34.928%, 34.153% and 37.092% in Years 9–12. Filings use the preceding completed snapshot. The last crossing came too late. Minh met the separate district test from Year 4. It requires strictly over 50% ownership of five of six plots. The objective needs four. A wealth lead and market concentration measure different things.

Khoa filed against Minh, Trang voted yes and Linh voted no. The filer did not cast a vote. Adding Khoa's yes met the two-vote threshold. Minh's resulting score fell from 9,025 to 7,504 while Khoa stayed at 13,242. An automatic vote would materially change outcomes and could harm a trailing player. Show the filing receipt, remaining vote, deadline and an explicit vote button. Never infer a vote. Preserve the same distinction for no confidence.

**Secret objectives.** Trang had $3,133 before a $197 tax left $2,936. [Cash Fortress](../engine/scoring.ts#L157) pays 900 with at least $3,000, no debt and control of four developed plots. Simply adding $64 after tax would yield 8,110, still fourth. Khoa reached $271 qualifying interest in Year 9 and $292 in Year 10. He already had two qualifying borrowers. Six new offers in Years 9–10 were for $250 or $200, below the $300 qualifying principal. Show count, eligible principal, capped interest, projected tax, progress and possible shortfall privately. Preserve hard objectives until actual near-miss frequencies are measured.

## What to change first

| Priority | Action | Validation |
|---|---|---|
| Now, Wave 09 | Repair the [independent review blockers](09-r1.md). Keep the board uncluttered. Put the next legal action, clock and urgent commitments on the table. Put calculations in the relevant sheet. | A fresh player can place a legal bid, recover a draft, compare previews, understand a cash change, vote and find their property without coaching. |
| Next usability trial | In the election, insurance, voting and objective sheets, display thresholds and consequences before confirmation. At settlement explain the largest realized cash changes and failed orders. Show one relevant trade or supply option when no productive build remains. | Test a $75 repayment, two strikes on one tile, a pending vote, an expiring policy and a tax-sensitive objective. Check both languages and viewer isolation. |
| First owner-approved gameplay experiment | Compare the current rules with one city project available after saturation. Let players choose a district benefit, commit at most one contribution and spend one AP. Use a capped public match, a real trade-off between districts and a benefit tied to usage. Keep abstention viable. | Compare late AP mix, seat participation, leader margin and extra time. Reject it if the leader can buy points directly or one response dominates. |
| Later experiments | Rotate roles and examine industrial returns, hub competition, leverage, policies and low-use contracts separately. Test a shorter game as a distinct variant only after adjusting terms and objective windows for comparison. | Use matched seeds and strategies. Change one rule at a time. Keep original replays versioned. |

**Suggested test design.** Start with fixed positions and a separate adaptive-play comparison. Use all 24 assignments of these four roles across the same opening policies and several seeds. Balance objectives and draft order, then add 5- and 6-seat samples. Report per-seat incomes by source, win share, median winning margin, swings after Year 8, first saturation year, unused AP and the number of distinct non-defensive actions. For the project pilot, a useful provisional target is one additional worthwhile non-defensive choice per player over the last three years with no larger median leader gap. Count players who had a credible alternative but chose to keep cash. Ask humans why they declined contracts. The replay alone cannot distinguish discoverability, negotiation cost and low value.

**Events.** The actual trigger rolls were 52, 58, 75, 77, 87, 67, 85, 91, 98, 72, 69 and 55. None fell below 35. With independent draws, zero events in twelve years has probability 0.569% and the first seven years being empty has probability 4.90%. Forcing a trigger after two quiet years while retaining 35% otherwise changes the mean from 4.20 to 5.62 and still produces more than six in 19.57% of games. If a bounded count is desired, test a randomized schedule with that explicit count separately. Keep the accepted RNG for now.

**Hold for evidence.** No blanket level 4, passive deposit interest, automatic votes, higher insurance prices, forced bankruptcies, district threshold changes or objective payout changes on this sample. The strongest repeatable findings here are the loss of useful choices, poor visibility of thresholds and a specific high-return portfolio worth testing across many more games.
