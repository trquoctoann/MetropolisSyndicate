# Wave 10 gameplay proposal · Give the last three years a contested decision

**Owner decision draft after [Wave 09 acceptance](09-r6.md).** Baseline `3454d7c701c1448f8d68a1095a758a051ca01b66`. The published game retains GDD 2.2.1. This study changes no live rules and assigns no implementation work.

**Recommendation.** Preserve the 12-year clock, sealed auctions, backup bids, Heat thresholds and private information. First make avoidable mistakes visible. Pilot one new use of AP in Years 10–12, a sealed municipal service tender. Evaluate the Infrastructure King fee in a separate experiment. Hold the other economy changes until the evidence is stronger.

## Evidence and limits

- The two Gemini accounts name different rooms. Use the owner's complete `live-arena-01` command list for the game below. It represents one four-agent game. The short account provides opening context only. There are no recorded deliberations, full chat histories or reliable play times in the replay.
- The [original assessment](09-arena-analysis.md) contains the entire year table, role calculations and earlier review context. Its Wave 09 implementation issues are now closed. The transcript was reconstructed from the supplied export. The [original replay checks](09-arena-analysis.mjs) and [extended decision study](10-arena-decisions.mjs) each reproduce 308 commands, 1,818 ledger entries and all four scores. States and ledgers agree after save and reload at 12 settlements. The export supplied counts and commands. There was no separate original ledger to compare byte by byte.
- A decision branch keeps later orders fixed except for the listed edits. It tests feasibility and consequences with hindsight. A real opponent can react. The 16 combinations of Year 8 actions are an exhaustive set for those four switches, with no probability weights.
- A second study runs 72 pairs of full-module games with the existing simulator, 24 pairs per seat count. Each pair uses the same seed, ordering and bot strategies. One configuration input changes from 8% to 7%. The bots decide again. All 144 end states matched a fresh replay and passed invariants. These economic diagnostics use the project's six policies. No human players or Gemini agents participated in the extra simulations.

## 1 · Where the result came from

| Player | Legacy | Cash | Property | Prestige | Objective | Operating income Y1–6 | Y7–12 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Khoa · Infrastructure King | 13,242 | 7,026 | 5,266 | 0 | 950 | 4,245 | 12,419 |
| Linh · Banker | 9,353 | 2,634 | 4,819 | 900 | 1,000 | 3,688 | 7,250 |
| Minh · Builder | 9,025 | 3,259 | 3,976 | 790 | 1,000 | 2,650 | 6,229 |
| Trang · Politician | 7,146 | 2,936 | 4,020 | 190 | 0 | 3,096 | 5,980 |

All figures are game dollars or points. The score gap was 3,889. Khoa's cash advantage alone was 4,392. Property added 447, while prestige and objectives narrowed the gap by 950. Auction wins and construction cost Khoa 6,705 and Linh 6,725, plus an equal 400 each for their drafts. The difference in operating income reached 5,726. Years 7–12 contributed **5,169 of that gap, or 90.3%**.

**Opening.** All four started in Q2. Three chose commerce and one chose industry. Every one of 24 auction orders eventually acquired a tile, eight via backups. The margins on #27, #4 and #28 were 10, 30 and 50. Khoa acquired #12 and #20 in Year 1 and #28 in Year 2. This is a reason to keep sealed bids and backups. In Year 2 the same board with #15 at I1 instead of I2 paid Khoa 303 instead of 487. The 100 upgrade had an immediate 184 operating effect including associated fees.

**Khoa.** The four factories generated 11,544, the three hubs 4,158 and commercial #21 another 962. Factory #15 alone generated 4,073, almost as much as all three hubs. Its draft and development cost 800. #31 earned 3,567 on 885. These are cumulative nominal flows before financing and tax, with different holding periods. Recomputing 12 markets without the role on identical boards attributes 1,027 to the fee premium and 419 to administration relief. The role matters, but subtracting 1,446 from Legacy would ignore financing and market reactions. The role never managed more than five counted R/I/C tiles, so cutting the exemption from six to five did nothing here.

**Linh.** Two strong Q4 assets, #26 and #27, generated 7,841 together. The three parks cost 724 in operating losses but helped deliver 900 prestige, the 1,000-point green objective and votes. A Year 10 spend of 400 instead of 800 retained the campaign tier and lifted the final score by 313. In contrast, 900 gained one vote, still lost the election and cost 82 Legacy relative to the recorded game. The value of a defense depends on the target and timing.

**Minh.** Q1 concentration delivered the district objective and a powerful voting base. The separate district antitrust test also made Minh a target from Year 4. His two residential properties #1 and #6 generated 5,440 together. He used zero of nine AP in Years 10–12 while still issuing decrees. Spending 400 instead of 700 in Year 10 kept his votes and raised his score by 254. Maintain separate displays for AP, political authority and readiness.

**Trang.** A Year 2 operating lead of 498 did not ensure liquidity. She closed Year 5 with 166. Commercial #29 earned 3,894 while #13 generated 871 and #5 generated 809. She crossed 3,000 cash before final tax, then 197 tax took 3,133 to 2,936. Saving 100 of campaign spending in Year 7 retained five votes and left 3,013 at the end. Her 900-point objective then raised the total change to +977. With no other change she remained fourth. Moving the investment decision in Year 8 could actually change her rank.

## 2 · The Year 8 decision

Heat opened at 85. Construction of 570 and zero positive net new voluntary bank debt added five Heat, utilization added seven and cooling removed eight. Heat finished at 89 and seven policies expired. A single effective strike interrupted #31 even though two players paid for it. Players could not see each other's hidden targets when choosing.

| Year 8 edit, other choices held | Raw Heat | Payout | Minh | Linh | Khoa | Trang | Trang place |
|---|---:|---:|---:|---:|---:|---:|---:|
| Actual | 89 | 0 | 9,025 | 9,353 | 13,242 | 7,146 | 4 |
| Trang allows the R subsidy | 89 | 0 | 9,142 | 9,464 | 13,253 | 7,186 | 4 |
| Only Trang drops her strike | 89 | 0 | 9,025 | 9,353 | 13,242 | 8,224 | 4 |
| Both drop their strikes | 90 | 3,500 | 9,701 | 10,573 | 14,421 | 9,696 | 4 |
| Move #5 upgrade from Year 9 to 8, retain strikes | 91 | 3,500 | 9,637 | 10,351 | 14,204 | 9,545 | 4 |
| Move #5 forward and drop Trang's strike | 91 | 3,500 | 9,637 | 10,351 | 14,204 | 9,711 | 3 |

The subsidy alone could not move Heat to 90. In all eight branches with the earlier #5 upgrade, Heat crossed the threshold. In the eight with the original timing, only the two without either strike triggered it. Khoa won all 16. Trang overtook Minh in two. The recorded veto therefore mattered to relative scores even when the recession timing was unchanged. Those branches have no assigned probabilities.

**Design implication.** Before confirmation, show only the viewer's own incremental Heat-relevant spend, remaining band to the next step, insurance expiry and the public rule that duplicate strikes do not stack. Opposing sealed orders must remain unknown. After settlement explain the actual spend, utilization, cooling, raw Heat, reset and payout in order.

## 3 · Why pressing Ready early can be correct

All 28 tradable tiles had owners at the end of Year 8. By Year 10, 22 of 24 ordinary plots were fully developed. Only #5 and #10 remained below their caps. Idle AP rose from 14/108 in Years 1–9 to 21/36 in Years 10–12. Minh, Trang, Linh and Khoa spent 0, 1, 5 and 9 of nine respectively. Of the 15 late AP, three went to upgrades, nine to security and three to strikes. All ten AP spent during Years 11–12 went to the last two actions. The city closed with 7,986. Bank debt was zero after Year 8. P2P exposure persisted into Year 10.

| Tested alternative | Final effect on that player against the recorded orders |
|---|---:|
| Trang raises #5 from C2 to C3 in Year 10 / 11 / 12 | −298 / −246 / −193 |
| Linh raises #10 from C2 to C3 in Year 10 / 11 | −257 / −207 |
| Linh adds #10 in Year 12 on top of existing orders | Rejected by the engine, insufficient AP |
| Linh replaces the Year 12 strike with #10 | +139 |
| Linh simply drops the Year 12 strike | +298 |
| Linh drops only Year 11 protection of #9 | −118 |
| Khoa drops only Year 12 protection of #14 | −177 |
| Khoa drops all Year 10–12 security orders | +469 |

The last two rows are compatible. One successful defense was worth buying given the attack. More extensive coverage cost more than it saved. Linh was 159 points better off skipping the last strike than replacing it with an upgrade. The [terminal valuation](../engine/scoring.ts#L45) weights Book and three recent profits. A last-year upgrade has little time to pay for itself. A new decision needs a plausible reason to participate and a credible reason to abstain. A mandatory action, unconditional level four or a reward for using all AP would miss this test.

## 4 · What repeated in the paired simulation

The table uses only the 72 baseline games. Idle shares pool AP within each seat count. The last column counts games with no build or upgrade AP during either of the last two years.

| Seats | Games | Idle AP Y1–9 | Idle AP Y10–12 | All 28 owned by Y8 close | Median maxed plots at finish | No works Y11–12 |
|---|---:|---:|---:|---:|---:|---:|
| 4 | 24 | 11.0% | 44.9% | 6/24 | 21 | 2/24 |
| 5 | 24 | 13.0% | 57.1% | 24/24 | 23 | 10/24 |
| 6 | 24 | 17.9% | 62.4% | 24/24 | 24 | 21/24 |
| All | 72 | 14.4% | 56.0% | 54/72 | 23 | 33/72 |

Of 3,240 late AP, 1,814 went unused, 279 went to build or upgrade, two to bids, 710 to security, 178 to strikes and 257 to other actions. In Years 10–11 alone, 923/2,160 went unused (42.7%). In Year 12 the figure was 891/1,080 (82.5%). Saturation by Year 8 was especially common with five or six seats.

**Important policy bias.** [The simulator stops bidding for primary land after Year 10](../sim/bots.ts#L1376), [does not buy security in Year 12](../sim/bots.ts#L1462) and [raises the construction score cutoff](../sim/bots.ts#L1332) that year. Do not interpret the final-year rate as a forecast of human behavior. The Gemini agents did spend five AP on security in Year 12. For the next comparison, include an alternative bot that evaluates every legal late action before attributing idle AP to the rules. Ask human players which actions they saw and why they passed.

### Single-variable comparison · Infrastructure King 8% vs 7%

The new fee is an in-memory experiment only. The original Gemini command path would already fail to fund a Year 2 loan at 7%. In the paired study each bot is allowed to reconsider every order.

| Seats | Games with role | Wins at 8% | Wins at 7% | Different winner | Median winning margin at 8% / 7% |
|---|---:|---:|---:|---:|---:|
| 4 | 20 | 10 | 9 | 4/24 | 875.5 / 724 |
| 5 | 24 | 5 | 4 | 2/24 | 1,227 / 1,380 |
| 6 | 24 | 5 | 2 | 3/24 | 1,145 / 1,100.5 |

The role's median within-pair score change was −198. The leader gap narrowed in 27 pairs, widened in 15 and stayed unchanged in 30. Median paired change was zero. Late unused AP moved only from 55.99% to 55.71%. The merchant strategy occupied 45/68 Infrastructure King seats. Strategy, roles and objective selection are correlated. A pooled win count cannot establish the intrinsic strength of a role. **Keep 8% as the control.** Next rotate roles independently within legal drafts. Test changes to factory economics separately and compare realized demand, labor supply, capital costs and district spillovers.

### Other claims worth separating

- **Insurance.** Year 3 returned +800 and Year 7 returned −1,152 including a 128 refund, for −352 overall. Minh's 75 repayment reduced exposure from 2,010 to 1,935, cutting capacity from two to one at the lock. The 72 bot controls purchased 47 policies at 240 and 466 at 340. They purchased zero at 160. These bots provide no price evidence for the contested low-premium band. Test heat 60–64 explicitly, including adverse selection and intentional threshold crossing.
- **Politics.** Recorded mayor totals were 9 for Trang, then 11–5 for Minh and finally 12–8–3 for Minh. If Trang had voted for herself in Year 10, the tally would have been 8–8–7 and the existing tie-break would still have elected Minh. The role already discounts covert actions and gives a vote. Six of eight subsidies passed. Vetoing all four late rate cuts together left all four scores unchanged. Substituting a 500 stimulus for Year 10 industrial inspection widened the lead from 3,889 to 4,877. More public spending can favor the leader.
- **Antitrust.** Khoa was at 34.723%, 34.928%, 34.153% and 37.092% in the last four closing snapshots. The final crossing provided no next-year filing window. The district test requires five controlled ordinary plots while the district objective requires four. Adding Khoa's omitted yes vote to the Year 8 filing reduced Minh by 1,521 and left Khoa unchanged. Keep an explicit ballot. Explain the filing, separate vote and deadline.
- **Negotiation.** Four of sixteen P2P offers were accepted. The last was in Year 7. Six Khoa offers in Years 9–10 were below the 300 principal minimum for the creditor objective. He already had two qualifying counterparties and 271 of qualifying interest in Year 9, finishing at 292. No supply contract was signed in the arena, while 49/72 bot controls signed at least one. Show relevant counterparties and incremental value before considering a permanent bonus.
- **Events and failure risk.** Zero triggers has probability 0.65 to the twelfth power, about 0.569%, under independent 35% draws. One control game had none. The mean was 4.36. A forced third attempt changes total frequency. For a smoother mode test a separate schedule with the same expected count, such as four events in 80% of games and five in 20%, placed among distinct random years. That changes timing predictability, so keep it opt-in for testing. There were no forced liquidations or Chapter 11 entries in the 72 controls. Use dedicated debt stress scenarios before changing risk thresholds.

## 5 · Proposed Wave 10 scope

### A. Explain decisions inside existing sheets

Keep the main 3D board uncluttered. Use the selected action's sheet and one contextual prompt. No automatic voting, borrowing, bidding or spending.

1. **Election and votes.** Show votes by source and the 100 / 400 / 900 campaign thresholds. For a 700 entry show that 400 buys the same tier and that the difference still goes to the city. After a filing, show a separate explicit ballot and deadline. Preserve the dual vote and budget effects.
2. **Private goals and solvency.** Show current value, amount potentially eligible at settlement, qualifying borrower count, debt, tax and remaining shortfall. Make the 3,133 − 197 = 2,936 case and the creditor's sub-300 offers regression fixtures. Keep these hints out of other views. Label any projection conditional on unsettled actions.
3. **Investment and insurance.** For an upgrade show the incremental cost, estimated operating difference, years remaining and the contribution to terminal valuation. Include holding cash as the comparison. Warn when a debt payment could cancel a policy, with the projected capacity and refund. Explain raw Heat before a reset and what is still unknown.
4. **Negotiation and onboarding.** Surface one relevant existing contract when a supply gap or capital need is visible. Prefill a draft only. Show the recipient's obligations and consequences for both parties. Keep a guided practice path and the full rulebook. Measure comprehension and voluntary use before hiding modules or changing defaults.

### B. One new mechanic to pilot · Municipal service tenders

This is a **proposed experiment**. The existing engine has no such command. It brings the sealed price decision back when land is scarce. A player can quote less for a better chance of winning, enter a less contested area, or keep cash and AP. Capital above the fixed deposit buys no additional entries.

**Funding at the end of Year 9.** After the scheduled [term reconciliation](../engine/settlement.ts#L678), use only the reconciled public budget B. If reconciliation is unavailable, leave the pilot inactive without consulting hidden balances for player hints. Fewer than 900 funds no contract. From 900 to 1,799 open one citywide package per year. At 1,800 or above open two per year. With k packages, cap each invoice at the smaller of 250 and floor(B / (6 × k)). Ring-fence three years of this maximum, at most half the public budget. Show the reserve separately from discretionary mayor spending. Release the unused part of each year's envelope after adjudication. Give no term performance credit for transfers between accounts.

**Who can bid.** Open in the existing simultaneous order phase of Years 10, 11 and 12. For a first test, the eligible contractor is a player controlling a developed R, I, C or P plot as owner-CEO at the previous close. Exclude hubs and vacant plots. The service is a personal obligation. The plot establishes eligibility only. No property, share or CEO right changes. In the two-package version, group districts as follows.

| Year | Package A | Package B |
|---|---|---|
| 10 | Q1 and Q2 | Q3 and Q4 |
| 11 | Q1 and Q3 | Q2 and Q4 |
| 12 | Q1 and Q4 | Q2 and Q3 |

**Bid and settle.** One optional sealed entry per player per year. Quote an integer between 100 and the visible ceiling, lock 100 cash and spend one AP on acceptance. Invalid orders consume nothing. No backup. Award each package to the lowest valid quote using the existing public annual tie order. All participants have committed AP. Release losing holds. For the winner spend the 100 service cost and transfer exactly the quote from the reserve. An uncontested winner receives the submitted price. When nobody bids, release the envelope. Resolve at the phase lock before the market in a fixed order. Settlement defaults to abstention on timeout. Never borrow or tap an auto-fund limit for a tender.

**Accounting.** Treat the cash difference as personal contracting income before ordinary tax. Keep it out of tile profit, Vfinal inputs, design capacity, economic revenue, Heat, market share and direct Prestige or Legacy awards. Cash still affects wealth, tax and goals. A quote of 180 against a competitor's 210 earns 80 before tax. A winner can earn at most 150 per year, or 450 over three years at the full ceiling. Indirect score changes can be larger, especially near a cash objective. Mayor control of the reserve, discretionary awards and hidden cross-player bid previews are excluded.

**What the test would look like in this game.** The Year 9 budget of 3,223 supports two packages with a ceiling of 250. Reserving 1,500 leaves 1,723 immediately available. In Year 10 Minh can serve A only. Linh, Khoa and Trang can enter either package. If Minh chooses 180 and Trang 160 on A, Trang nets 60 and Minh recovers his deposit. If Linh bids 200 and Khoa 220 on B, Linh nets 100. The city pays 360 and releases 140. These illustrative bids are outside the replay. The original economy cannot simply be replayed with 1,500 removed from the mayor's spending capacity.

**Eligibility check only.** Using the unchanged closing boards, every control had matching actual and published balances at Year 9 close. With the proposed thresholds, 46/72 games could support two packages, 25 one and one none. All 276 district packages and 75 citywide packages had at least two potential operators. Among 699 funded player-years in the two-package group, 667 could choose both. Across both groups all 1,068 funded player-years had at least one geographic option. This ignores cash, AP, willingness, later changes in ownership and the budget's impact on decrees. No tender has been played or shown to improve the outcome yet.

**Failure modes.** A predictable lone entrant can bid the ceiling. Near-cost bidding can become automatic. A cash objective can gain a large indirect bonus. Reduced city funds can suppress stimulus. The switch at 1,800 reduces the individual cap while adding a second package. Test all four edges 899, 900, 1,799 and 1,800, a tied price, a single participant, simultaneous tenders and borrowing, exhausted AP, no valid plot, a changed manager, disconnection and replay. Reject the design if it becomes a routine pass-through of funds or makes the mayor's choices immaterial.

### C. Test order and decision gates

1. **Baseline.** Preserve original seeds, scoring and replay fixtures. Confirm that the arena still yields 13,242 / 9,353 / 9,025 / 7,146 with the pilot off. Version any experimental rules and commands explicitly. Old saves must retain their original semantics.
2. **Comprehension first.** Test the hints alone on legal decision points with hidden orders withheld. Ask fresh players to identify a cheaper campaign tier, an expiring policy, a pending plaintiff vote and a post-tax goal. Observe errors, explanation quality and time. Do not infer player enjoyment from simulator totals.
3. **Pilot A/B.** Match seeds, draft order and strategies for 4, 5 and 6 seats. Give bots a legal bid or abstain policy before comparing. Record qualifying roles and opportunities before actions, unique bidders, contested packages, net payouts, changes to mayor spending, per-seat activity, elapsed time, top-two score gaps and changes of leader after Year 8. Report per seat count. As provisional design targets, seek one additional meaningful non-defensive choice per player across three years, a majority of awarded packages contested, no more than 10% extra late-turn time and no more than 5% wider median winning margins. Record intentional abstentions separately. A single optional AP per year can reduce the idle rate by at most 33.3 percentage points even at universal participation.
4. **Economy separately.** Keep the 8% baseline during the tender pilot. Run independent role and strategy rotations with enough seeds for uncertainty estimates before accepting 7%. Investigate the price of I2 and I3 against early utilization in its own comparison. Do not simultaneously change campaign weights, insurance pricing, antitrust thresholds, event frequency or scoring.

**Leave out of the first pilot.** No level four, passive deposit interest, automatic plaintiff vote, guaranteed event after a dry streak, mandatory use of AP, cash purchase of Legacy, bankruptcy quota or unconditional partial objective rewards. These change the diagnosis or create additional leader advantages.

## Reproduction

Run from the repository root with Node 26.12.0. The examples use scratch outputs. The two simulation runs per seed differ only in the Infrastructure King hub fee parameter. Seed suffixes run 00 to 23 for each player count. Strategies rotate through the same six identifiers. These policies select their own roles. The [summary script](10-study-summary.mjs) checks paired roles, strategies and AP accounting and reports the raw counts behind the percentages.

```powershell
node reviews/09-arena-analysis.mjs
node reviews/10-arena-decisions.mjs | Set-Content -Encoding utf8 -LiteralPath "$env:TEMP/ms-10-decisions.json"
node reviews/10-bot-study.mjs | Set-Content -Encoding utf8 -LiteralPath "$env:TEMP/ms-10-bots.json"
node reviews/10-study-summary.mjs "$env:TEMP/ms-10-bots.json"
```

In the [decision output](10-arena-decisions.mjs), array order is Minh, Linh, Khoa, Trang. Year 8 keys encode Linh's strike, Trang's strike, the earlier #5 upgrade and Trang's subsidy veto in that order. The recorded key is `1101`. The AP rejection in Year 12 is intentional and has no simulated score. The [paired run](10-bot-study.mjs) uses a fresh game for every treatment. Any future work on rules remains subject to owner approval and Gemini implementation.
