# Metropolis Syndicate · Game Design Document v2.2.1 · Pre-implementation review

**Consolidated prototype and test specification.** Over 12 fiscal years, 4–6 players manage property portfolios, negotiate with rivals and compete for Legacy points. There is no dice movement.

This edition combines v2.0, the v2.1, v2.2 and v2.2.1 amendments and the budget feedback. Later amendments take precedence. Economic parameters use the configuration tested in v2.2.1. Items marked **Proposal** are reviewer recommendations subject to revision. Section 12 lists open decisions. Bot results do not determine victory.

> **Review scope.** This edition retains the economic configuration, recommends Adaptive for disconnected players, separates revenue definitions by purpose and clarifies steps 8, 10a and 10b. Sections 6 and 8 mark two gameplay changes as **New proposals**. They were pending owner approval at design review. Section 11 preserves 17 original cases and adds eight checks. The companion TypeScript references test individual calculations only.

## 1. Game flow and data

Each player starts with $2,500 cash, 700 credit and zero debt, Prestige, bonus votes, bankruptcies or borrowing restrictions. City Heat starts at H = 40. The server shuffles the draft order using a seed. Use this order as `tieOrder` in year 1 and rotate it one place left at each year-end.

### Year 0

1. In order, choose one unowned plot in Q1 or Q2, pay its base price and receive 10,000 shares. Each player has 15 seconds. On timeout, take the eligible plot with the lowest index. Hubs are ineligible.
2. In reverse order, select one remaining role per player within 15 seconds. Each role is unique.
3. Deal two private objective cards per player from a shuffled deck of 12 without replacement. Everyone has 20 seconds to keep one card secret until scoring. **Proposal** • On timeout in step 2 or 3, take the first eligible option in display order.

### Years 1–12

| Phase | Clock | Activity |
|---|---|---|
| 1 · Macroeconomy | 30 seconds, plus 30 in election years | Snapshot each player's net worth and debt and the tie order. Spend 15 seconds announcing H, the economic state, base rate and event. Hold a secret ballot when due. Reserve the final 15 seconds for decrees. |
| 2 · Negotiation | 120 seconds | Allow vetoes in the first 30 seconds and public liquidation auctions in the first 90. Throughout the phase players can chat, sign contracts, trade, borrow, buy insurance and commit 3 action points (AP) in secret. |
| 3 · Settlement | 10 seconds | Lock orders, run section 9 in sequence and disclose results according to viewing rights. |

Hold regular elections in years 4, 7 and 10. The mayor's office is vacant in years 1–3. With no special elections or early transitions, total clock time is 35 min 50 s for 4 players, 36 min 20 s for 5 and 36 min 50 s for 6. Advance early when all are ready. **Proposal** • Advance only after open voting and auction windows have closed or all affected parties have confirmed.

Keep a disconnected player's existing orders and skip remaining actions, bids and votes. After more than two consecutive years away, Adaptive takes over until the player returns. The bot has the same viewing rights and cannot rewrite matched orders.

**Arithmetic.** Store cash and shares as integers. Round income down and payable fees, taxes and interest up. Formula-specific rules take precedence. Hamilton allocation floors individual quotas and awards remaining units to the largest remainders. For losses, allocate absolute amounts and restore the sign. Use integer ratios for configured coefficients and exact fractions for dynamic quotients. Round only where specified. Never truncate intermediate ratios to four decimal places. Use safe integer operations and arbitrary precision where necessary. Break equal remainders by ascending tile index for assets, `tieOrder` for players and listed order for source groups. For example, $100 maintenance × 1.10 must equal $110.

**Standard ties.** Prefer lower opening net worth, then higher credit, then `tieOrder`. The Shark has a separate auction priority. Section 10 governs final rankings.

## 2. Board and buildings

The ring has 32 tiles numbered 0–31. The corners are the Central Bank (0), City Hall (8), Exchange (16) and Court (24). They are unavailable for sale and block effects between districts. Only immediate neighbors count. Never skip a corner or hub.

| District | Buildable plots | Hub | Base land price | K | NPC demand |
|---|---|---:|---:|---:|---:|
| Q1 · Suburbs | 1, 2, 3, 5, 6, 7 | 4 | 300 | 0.90 | 450 |
| Q2 · Port | 9, 10, 11, 13, 14, 15 | 12 | 400 | 1.00 | 500 |
| Q3 · Commercial | 17, 18, 19, 21, 22, 23 | 20 | 500 | 1.10 | 550 |
| Q4 · Downtown | 25, 26, 27, 29, 30, 31 | 28 | 600 | 1.25 | 625 |

Each hub has a $500 base price, no construction and no maintenance. An unowned hub provides no transport, revenue or attraction. An owned hub adds +2 to each neighbor. Each district has three independent NPC quantities, all defaulting to 4. They govern labor supply, goods supplied to stores and surplus goods bought from factories.

| Type | List price by level | Maintenance | Base capacity | Inputs and outputs | Effect on neighbors |
|---|---|---|---|---|---|
| Residential (R) | 200 / 350 / 550 | 25 / 55 / 100 | 120 / 240 / 400 | +3/6/10 labor, +200/420/700 demand | +1 to C only |
| Industrial (I) | 150 / 250 / 400 | 30 / 65 / 120 | 140 / 270 / 440 | Requires 2/4/7 labor, produces 3/6/10 goods | −2/−3/−4 |
| Commercial (C) | 300 / 500 / 800 | 50 / 110 / 200 | 170 / 340 / 580 | Requires 2/4/7 goods | 0 |
| Park (P) | 150 / 300 | 20 / 40 | 0 | +80/160 demand, +1/2 votes, +25/55 Prestige per year | +2/+3 |

Attraction `A` sums neighboring effects and is capped at −5 and +8. Count each hub effect once. Industrial pollution also affects the district according to building level, independently of adjacency.

## 3. Orders and ownership

### 3.1. Sealed auctions

Each order costs 1 AP. Specify a primary tile and bid, optionally adding a different backup tile and a separate bid. Each must reach `ceil(0.80 × base price)`. Lock the larger amount. A player cannot reuse a backup tile for another order in the same year. **Proposal** • Also prohibit duplicate primary tiles per player to prevent self-competition.

Resolve all primary bids first. Award each tile to the highest bidder, breaking ties by role priority and then the standard rules. Only losing orders whose backups are still available enter round two. Each order wins at most one tile, pays the winning bid and receives 10,000 shares. Release excess escrow or all escrow on a loss. Losing costs the AP. Land won during settlement becomes buildable the following year.

### 3.2. Management, construction and capital

- Ownership is `pct(p,t) = shares[p,t] / total shares of tile t`. The player with the most shares is `ownerCEO` with no 25% minimum. Keep the incumbent if still tied for first, then use the standard rules. The Bank cannot vote or serve as CEO. A fully Bank-owned building continues operating without upgrades.
- `actingCEO` defaults to `ownerCEO` and may be a hired manager. A hired manager can only build, upgrade and buy security within the spending limit. They cannot demolish unilaterally or sell another owner's shares.
- Building level 1, upgrading one level or demolishing each costs 1 AP. Allow at most one of these actions per tile per year. Upgrades cost the difference in list prices, e.g. $100 for I1 to I2. Demolition requires approval from more than 50% of all shares during phase 2. Insufficient votes cancel the order and refund AP. Demolition pays no refund and clears the previous building's cost and profit history.
- When `actingCEO` changes, cancel the former manager's ordinary construction, upgrade and security orders and release AP and escrow. An escrow-backed construction contract locks managerial authority through step 2 even if `ownerCEO` changes.
- `Book = base price × (1 + 0.05 × A) + 0.70 × current building cost`. Use only the standing building's current list price. With the current table, compute `Book = (base price × (20 + A) + 14 × list price) / 20` exactly. Base prices are multiples of 100 and building prices multiples of 50. Check divisibility after configuration changes. Never use `floor` to mask floating-point error.
- Invite contributions in proportion to ownership for cost C. Automatically contribute only if free cash suffices and the amount fits `autoFundLimit`, initially 0. When orders compete for a limit, prefer higher ownership percentages, then lower tile indices. The order submitter or a co-investor covers any shortfall. Secure funding at submission. **Proposal** • Use Hamilton for invitations. Finalize limits and commitments before charging anyone. Do not reuse funds held for another obligation.
- Issue `round(S × 0.70 × C / max(pre-build Book, 100))` new shares, where S is the previous total. Distribute by actual contributions using Hamilton. Never reset the total to 10,000. **Proposal** • For discounts or surcharges, replace `0.70 × C` in the numerator with the Book increase attributable solely to the building level to avoid unintended transfers between shareholders. Existing simulations exclude this proposal.
- Distribute park Prestige by ownership. The `ownerCEO` receives the votes. The administration rate per `actingCEO` is `min(30%, 3% × max(0, m − 4))`. Count only operating R, I and C tiles in m. Exclude hubs, vacant plots and parks from the count and the fee. Apply the same rate to every eligible tile and round each charge up separately.
- Let P be tile profit after maintenance and administration. For positive P under owner management, pay `floor(10% × P)` as the CEO fee. For a hired manager, use contract compensation. Allocate the remainder or loss by shareholding. No 10% fee applies to a loss. Record P in profit history before compensation.

## 4. Markets

Run the same market calculations across all four districts for previews, settlement and simulation. Round money only at the specified steps. Keep labor, goods and ratios fractional throughout the calculation.

### 4.1. Labor and goods

1. Combine NPC and residential labor in each district and compare it with industrial demand. Districts with active hubs offer up to 25% of their surplus to connected districts with shortages. Transfer the lesser of total offers and total shortages. Allocate receipts in proportion to shortages. Surplus cannot travel a second time. Set `LF = min(1, labor fulfilled / labor required)`, or 1 when there is no demand.
2. Each factory produces `output at its level × LF`. Fill priority contracts first up to actual production. Reduce payment in proportion to delivery and apply agreed penalties for shortfalls. Deduct deliveries from both supply and demand. Contract goods cannot be used twice.
3. Use local factory goods first. Districts with hubs offer 25% of the remaining surplus. Transfer goods like labor, allocating actual exports by offers and imports by shortages. Then use up to 4 NPC goods per district. Finally, NPCs buy up to 4 remaining surplus factory goods per district.
4. Without contracts, district `GF = min(1, total store deliveries / total store demand)`. Factory `SellThrough = goods sold / production` includes NPC purchases and exports, caps at 1 and is zero when production is zero. NPC goods sold to stores are excluded from factory production.
5. **Proposal for contracts** • Allocate shortages by remaining store demand and calculate each store's GF including priority deliveries. Track each factory's sell-through and allocate spot sales by remaining supply at each source. Cross-district contracts require two active hubs. Simulation has yet to validate this branch.

### 4.2. Revenue and fees

Set `D_i = BaseCap_i × macro multiplier for type × district K × policy multiplier`, incorporating capacity events. D is design capacity before labor or goods shortages, attraction and purchasing power constraints.

- District purchasing power is `floor((base demand + R demand + P demand) × demand multiplier × demand event multiplier × max(0.60, 1 − 0.03 × sum of I levels))`. Replace 0.03 with 0.06 during the Climate Summit.
- Each C has a cap `E = floor(D × GF × max(0.50, 1 + 0.05 × A))` and weight `W = E × max(0.20, 1 + 0.05 × A)`. Allocate remaining purchasing power by W. Fix each capped tile at E, deduct those amounts, remove capped tiles and repeat. When no further cap binds, floor each allocation and stop. A zero E yields zero revenue. Unspent fractional purchasing power is separate from fee accounting.
- Each C pays `ceil(15% × retail revenue × fraction of goods from the spot market)`. Without contracts, this fraction is 1 when sales occur. **Proposal** • Divide spot goods by all goods received and use 0 if none arrived. Pay contracts separately.
- Each I earns base revenue of `floor(D × LF × (0.40 + 0.60 × SellThrough))` plus allocated spot fees and contract receipts. Each R earns `floor(D × max(0.50, 1 + 0.08 × A))`. P generates no cash revenue.
- Split district fees by Hamilton using actual deliveries from local factories, imports and NPCs. Divide the local portion among factories by delivered volume. The NPC portion enters the city budget. From imports, take `floor(15% × import portion)` for transport. The receiving hub gets half rounded down. Sending hubs divide the balance by actual exports. Exporting factories divide the remaining import proceeds by actual exports. Use Hamilton whenever splitting an integer total.
- An active hub receives a Bank-funded base fee of `floor(6% × total district R/I/C revenue)` plus transport fees. The Infrastructure King has a special rate. Calculate hub and administration fees using R revenue, I after spot receipts and C after spot payments. Once supply contracts are available, credit each goods payment to the seller and debit the buyer exactly once. Section 12 lists unsettled terms.

**City economic revenue** sums R, pre-fee C retail sales and I base revenue after effects that reduce real revenue. Use this measure for both the DesignUtil numerator and term growth. Exclude hub payments, contract transfers and spot fees. Antitrust uses the tile revenues in section 8.

Check `total C fees = local I portion + exporting I portion + hub transport portion + NPC portion` each settlement. Hub base fees are outside this identity.

### 4.3. Interpreting previews

Use only the public board, the viewer's authorized private information and their queued orders. Run the same inputs twice, before and after the hypothetical action. Show the portfolio profit change, one-time costs and per-tile effects. Include post-issue ownership, compensation and loss exposure. For hubs, recompute connected districts. Count fees embedded in revenue only once.

**Test case.** Q2 in Boom has 4 labor, NPC purchases of 4 goods, no stores, no residences, no connections and no perks. One owner has two level 1 factories earning $98 each. With a third identical factory, each earns $55. Annual profit drops from $196 to $165, a $31 decrease before tax and interest. Show the $150 construction cost separately. A preview limited to portfolio spot fees would miss the loss because these fees are zero.

## 5. Economic cycle

| State | H | R | C | I | Demand | Maintenance | Base rate |
|---|---|---:|---:|---:|---:|---:|---:|
| Recovery | 0–39 outside recession | 1.00 | 0.95 | 1.00 | 0.95 | 0.90 | 6% |
| Boom | 40–69 | 1.10 | 1.30 | 1.15 | 1.25 | 1.00 | 8% |
| Overheating | 70–89 | 1.05 | 1.20 | 1.10 | 1.10 | 1.30 | 14% |
| Recession | Just reached 90 or already in recession | 0.85 | 0.55 | 0.70 | 0.60 | 1.10 | 18% |

Outside recession, B is actual annual construction and upgrade spending. Set `L = max(0, total closing voluntary bank debt − total opening bank debt)`. Subtract citywide balances before applying the zero floor. Exclude compulsory rescue borrowing this year. Use the locked end-of-phase-2 balances under the phase 2 trading rules. Earlier Python bots could voluntarily repay principal in step 8, which may change results.

`DesignUtil = (R revenue + pre-fee C retail revenue + base I revenue) / total D across R, I and C`. Use 0 for a zero denominator. Avoid double-counting hub fees, spot fees and contract transfers. This measure covers the entire city.

`ΔH = floor(6 × (B + L) / (160 × N)) + floor(28 × max(0, DesignUtil − 0.65)) − 8`

Clamp H to [0,100]. The first utilization point occurs at `0.65 + 1/28 ≈ 68.5714%`. Given revenue X and capacity D in the same units, the utilization contribution is `floor(max(0, 140 × X − 91 × D) / (5 × D))` for positive D and 0 at D = 0. Scale X and D to a common denominator to retain fractional capacity. Exactly X/D = 24/35 must give 1 point. When H reaches 90, trigger recession, reset H to 15 and set a separate recession flag. In recession years, skip the formula and add 10 plus another 10 for qualifying stimulus. Return to Recovery when H reaches 35. Count each stimulus increase once.

**Events.** At the start of each year there is a 35% chance of a uniform draw from eight events excluding the previous year's event. Effects last one year and multiply with applicable policies.

| Event | Effect |
|---|---|
| Tourism Festival | Q3 and Q4 demand × 1.20 |
| Supply Chain Crisis | NPC supply drops to 1 good per district |
| Immigration Wave | NPC labor rises to 7 per district |
| Tropical Storm | Q2 industrial capacity × 0.70 |
| Climate Summit | Purchasing power penalty of 6% per industrial level |
| Materials Price Spike | Construction and upgrade costs × 1.20 |
| Green Construction Subsidy | Reduce P and R construction costs by 30% |
| Bank Inspection | Raise the base rate by 2 percentage points |

## 6. Credit, insurance and contracts

### Banking and tax

- Credit ranges from 300 to 850. Before role benefits, the annual rate in percent is `base rate + (850 − credit) / 50`. A score of 700 in Boom gives 11%.
- E is the sum of each tile's Book multiplied by the player's ownership fraction free of P2P pledges. `MaxDebt = floor((min(E, 5000) + 0.60 × max(0, E − 5000)) × credit / 1000)`. Remaining capacity is the greater of 0 and MaxDebt less current bank debt.
- Bank borrowing and principal repayments in phase 2 cost no AP and settle immediately. Annual principal payments are optional. Recession and borrowing bans block new loans. Voluntary sales require post-sale debt to fit the new ceiling. **Proposal** • Apply the same check before pledging shares for a P2P loan.
- Record `yearStartBankDebt` at the start of phase 1 and `endOfPhase2BankDebt` when phase 2 locks. Allow voluntary principal repayments only in phase 2. Charge interest on locked debt. Check `interestDue > 0` and `cashAfterInterest >= 0` immediately upon deducting bank interest in step 8, before P2P transactions. Later receipts including insurance and rescue loans cannot change the result. The baseline awards 15 credit, capped at 850, for opening debt of at least $400 and a successful interest check.
- **New proposal for credit.** To reward maintaining a substantial loan, require `min(yearStartBankDebt, endOfPhase2BankDebt) >= 400` plus the interest check. This samples two balances without tracking debt continuously. It removes the reward for retaining $1 of debt and also disqualifies borrowers who reduce debt to $399. Test behavior around $400. Preserve historical simulations under their original rules.
- **Proposal** • `NetWorth = cash including unspent holds + Book value of shares + valid P2P principal receivable − outstanding debt`. Count escrow once. Prestige and objectives enter only at Legacy scoring.
- For net worth W immediately before tax, collect `ceil(0.04 × min(4000, max(0, W − 4000)) + 0.08 × max(0, W − 8000))` for the city budget.

### Recession insurance

Purchases are available only in phase 2. Limit active policies to `min(3, floor((bank debt + Book value of C and I holdings) / 1000))`. Opening H below 50 costs $100, 50 to under 65 costs $160, 65 to under 75 costs $240 and 75 to under 85 costs $340. Close sales at H ≥ 85 or during recession.

Recheck the limit at the phase 2 lock before matching sealed bids. Cancel the newest policies first until eligible, refunding 80% of each original premium. Each policy pays $500 once if recession begins at settlement in the purchase year or the next year. Pay before liquidation, including at year 12 settlement. No policy carries into year 13.

### Voluntary contracts

| Type | Commitment and timing |
|---|---|
| Direct trade | Exchange cash for unrestricted shares, update management and check limits. |
| Conditional construction | Once both parties sign, lock the payer's cash, 1 AP and the builder's order. Neither party can cancel alone. Release funds against the agreed construction. |
| P2P loan | Record principal, interest, maturity and pledged shares. Lock exactly those shares. Enforce collateral once on default. |
| CEO delegation | Specify term, fixed salary, profit share, threshold bonus and delegated spending limit. |
| Revenue sharing, wagers and political pledges | Enforce financial terms. Disclose a broken political pledge and deduct 50 credit. |
| Priority supply | Commit quantity, annual price, supplier, recipient, term and short-delivery penalty. Allocate goods before the spot market. |

No contract may extend beyond year 12. Settle all amounts due before final scoring. **Prototype proposal** • Enable direct trades and conditional construction first to test negotiation within 120 seconds. Until supply contracts are enabled, all store deliveries come from the spot market.

## 7. Politics and budgets

### Elections and decrees

Regular terms cover years 4–6, 7–9 and 10–12. Limit service to two consecutive terms. Removal triggers a special election at the start of the following year. A voter's total includes 1 basic vote, park votes, 1 vote for being among the `floor(N/2)` lowest opening net worths, `floor(sqrt(campaign spending / 100))`, role votes and restructuring bonuses. Use the full restructuring bonus in the next election. The highest vote total wins. Break ties by the standard rules.

Vetoes, no-confidence motions and antitrust cases each give one vote per person. Exclude the mayor from the first two and the defendant from the last. Approval requires more than `(N − 1) / 2` votes, meaning 2, 3 and 3 votes for 4, 5 and 6 players respectively. Abstentions leave the denominator unchanged.

Each year the mayor may issue at most one major and one minor decree at no AP cost. Skip on timeout. Each major decree has its own veto.

- **Major · Subsidy.** Spend $200 for a policy multiplier of 1.15 on one district or building type.
- **Major · Inspection or green tax.** Apply 0.85 to one district or building type. Do not target the same one in consecutive years.
- **Major · Stimulus.** Distribute up to 40% of the actual budget equally among N players. In recession, an actual payout of at least $500 adds 10 extra Heat during recovery.
- **Minor · Rate adjustment.** Raise or lower the rate by 2 percentage points for one year. This decree can be vetoed.
- **Minor · Embezzlement.** Secretly transfer up to `min(floor(0.25 × actual budget), 400)` to the mayor. No veto applies. Unavailable in year 12.

### Budget accounting and visibility

| Cash flow | Actual balance | Published balance | Term operating performance |
|---|---|---|---|
| Wealth tax, NPC fees, 15% of antitrust sale proceeds, city's share of audit penalties | Add | Add | Add |
| Paid subsidies and stimulus | Subtract | Subtract | Subtract |
| Campaign funds and special election receipts | Add | Add | Ignore |
| Embezzlement | Subtract | Unchanged | Subtract |
| Reconciliation | Unchanged | Set to actual | Ignore |

Label `publishedCityBudget` as “unaudited”. The server checks spending against `actualCityBudget` and discloses the actual balance only to the sitting mayor. Reject unaffordable orders privately. The server tracks `termOperatingBudgetDelta` separately. Keep it private while it could reveal embezzlement. The Media Mogul's one-time access to the log is intentional.

Reconcile after a successful audit, at each term close and at the end of year 12. Complete end-of-term audits before closing the books and before the next election, even on reelection. If triggers coincide, reconcile once after all postings. On midterm removal, close the outgoing term once. Reset accumulators and open a fresh log keyed by term ID. A deficit alone does not establish audited corruption. When a single person served throughout a term, players can infer who managed the budget even if the name is omitted.

Both balances start at $1,600. Embezzling $400 leaves $1,200 actual and $1,600 published. A successful audit imposes an $800 fine, with $400 to the auditors and $400 to the city. Reconciliation leaves both balances at $1,600. The two transactions produce a term change of 0. Never add the fine again after reconciliation.

**Proposal for simultaneous spending.** Reserve public spending against the actual balance first and calculate the embezzlement cap on the remainder. A veto releases the hold without automatically increasing embezzlement. Hide exact wallet balances and transaction-level net worth changes where they would reveal secret flows. Players may still draw intended inferences from behavior.

## 8. Covert actions, audits and litigation

Each order costs 1 AP. Prices precede role discounts.

- **Strike.** At most one order per player per year. `RefRev = max(previous year's gross tile revenue, ceil(0.75 × current base capacity))`. Charge `ceil(100 + 0.35 × RefRev)` and multiply by 1.5 in year 12. A successful strike cuts gross revenue by 50% for the year and grants immunity for the next two years. Multiple orders against the same target reduce revenue once. All submitters spend the fee and AP.
- **Internal security.** Pay $150 on a tile where the player is `actingCEO`. Protection lasts two years. One layer blocks all strikes in the same year and is then consumed. Reject strikes on immune tiles.
- **Audit.** Pay $250 to inspect all embezzlement in the current term. If found, remove the mayor, deduct 150 credit and fine twice the total stolen. Half goes to the city and half is divided equally among successful auditors. On a clean audit, each auditor loses the fee and 30 credit. Resolve simultaneous audits of the same term once.
- **No confidence.** Pay $300 to propose a removal vote. Passage triggers a special election early next year. Unavailable in year 12.
- **Antitrust.** Filing costs $300 and is unavailable in year 12. A defendant qualifies by owning at least 35% of last year's citywide revenue or controlling at least 5 of 6 plots in one district. The revenue share is `sum(tile revenue × ownership fraction) / total city revenue`. Skip this test if the denominator is zero. Hired management confers no ownership.

**New proposal for the revenue threshold.** Count R, I after fee receipts, C after fee payments and active hub revenue including base and transport fees. Measure before maintenance, administration and CEO compensation. Section 12 leaves supply contract transfers open. Use shares and revenues from the same prior year-end snapshot. Weight the numerator by actual ownership per tile. Include all revenue of the same set of tiles in the denominator, including Bank holdings. Compare `100 × owned revenue >= 35 × total revenue` before rounding percentages. Reaching the threshold allows a filing. A forced sale requires a vote.

Combine cases against the same defendant that year into one vote. Refund fees and AP on duplicate orders in reverse `tieOrder`. Allow at most one forced antitrust sale per player per year. After a loss, sell the defendant's entire stake in one profitable tile sufficient to lower the share below 35%. If none suffices, sell the tile contributing the most owned revenue. Exclude vacant land and parks. For a district case, choose within that district.

Auction the lot publicly in phase 2 next year at a floor of 50% of the stake's Book value. If unsold, the Bank buys at the floor and places the lot in the following year's liquidation inventory. The defendant receives 85% of proceeds and the city receives the balance. Set `antitrustMonitored` if either threshold still applies after sale. Future years still require filing and voting. Clear the flag once both thresholds cease to apply.

**Proposal** • Determine eligible cases at the start of phase 2 and open timed votes during that phase, before the 10-second settlement. Refund duplicates before orders lock so players can reuse AP. After a sale decision, lock the shares and exclude the defendant from buying them back at the forced auction. See section 12.

## 9. Settlement and restructuring

Lock transactions, capture end-of-phase-2 debt and recheck insurance before matching sealed bids.

1. Resolve primary bids, backup bids and excess escrow refunds.
2. Build, upgrade and demolish. Execute escrow, collect contributions, issue shares and update management.
3. Resolve security, strikes, audits, antitrust outcomes and then no-confidence motions.
4. Pay active public service contracts and distribute park Prestige.
5. Compute attraction, markets, goods sources, fees, revenue and utilization data.
6. Deduct maintenance at the current macro rate and administration fees to calculate P.
7. Record P and pay CEO compensation, dividends or loss allocations.
8. Deduct bank interest. Immediately finalize eligibility under section 6 and award credit at most once. Then settle P2P debt due and revenue sharing. Avoid a second collateral transfer in step 10b.
9. Collect wealth tax and update the city ledger.
10. **10a** Update H, determine the next state and pay insurance on a new recession. **10b** Handle remaining negative cash balances as described below.
11. **Proposal** • Use the step vacated by moving Heat to 10a for annual statistics and assessment of any closing term. Never increase H or pay insurance twice.
12. Update immunity, borrowing bans, contract durations and `tieOrder`. At the end of year 12, settle outstanding obligations, reconcile the budget and score the game.

### Step 10b

1. For negative cash, automatically borrow enough to reach zero or the lending limit if eligible. Check eligibility using the state just determined in 10a. Entering recession blocks borrowing immediately. Leaving recession restores eligibility if no ban remains and credit is available. Consider only the deficit remaining after insurance. Exclude this borrowing from current-year Heat.
2. If still negative, enforce overdue P2P collateral that has yet to transfer. Sell unpledged stakes to the Bank one by one at `floor(65% × Book × fraction sold)`. Prefer the lowest ownership fraction, then lowest Book, then lowest tile index. Stop once cash reaches zero or above. If liquidation was necessary and cured the deficit, deduct 50 credit.
3. Offer shares acquired by the Bank before year 12 at public auction the following year. Sell the Bank's entire stake in each tile at a floor of 50% of that lot's Book value. The 85/15 split applies only to antitrust sales.
4. Before year 12, if all saleable stakes are exhausted and cash is negative, enter Chapter 11. Clear bank debt, increment the restructuring count and **set** cash to `400 + 50 × (12 − year)`. Reset credit to 300. Block borrowing for the next two full years. Pay $200 annually for the following `min(3, 12 − year)` years and grant +2 votes at the next election. Leave the full duration intact in the year of entry.
5. Under the tested model, a remaining year 12 deficit carries into scoring with outstanding debts. Grant no relief, debt write-off or additional Chapter 11 count.

## 10. Roles, objectives and final scoring

### Six roles

| Role | Benefits |
|---|---|
| Banker | Reduce bank interest by 2 percentage points. Earn a 10% bonus on timely P2P interest on principal of at least $200. Eligible interest is capped at the base rate plus 4 percentage points. Annual bonus cap of $200. |
| Politician | +1 election vote and 30% lower covert action and voting costs. |
| Construction Tycoon | 20% lower construction and upgrade costs, 10% lower maintenance on managed tiles. |
| Speculation Shark | Priority in bid ties and a 10% purchase refund after winning a public liquidation auction. |
| Media Mogul | Personal park Prestige × 1.5. Privately inspect the embezzlement log once per term for free. |
| Infrastructure King | Administration exemption for the first 6 tiles. Hub base fee rises from 6% to 8%. |

### Twelve secret objectives

Check at year 12 close unless accumulated achievements or term conditions have already been recorded.

| Card | Requirement | Points |
|---|---|---:|
| Industrial King | Be `ownerCEO` of at least 4 I tiles at level 2 or above | 1,000 |
| Green Architect | At least 350 Prestige and less than 50% ownership in every I tile | 1,000 |
| Ghost of Wall Street | Own 10–40% in at least 7 distinct tiles | 900 |
| Supreme Leader | Complete at least one qualifying term as defined below | 1,100 |
| Cash Fortress | At least $3,000 cash, no debt and `ownerCEO` of at least 4 developed tiles | 900 |
| Supply Chain Network | Own at least 50% in at least one of each of R, I, C, P and hub | 1,000 |
| Transit Tycoon | Be `ownerCEO` of at least 2 hubs with at least $800 cumulative hub revenue | 1,000 |
| City Creditor | Collect at least $250 in P2P interest counted up to the base rate plus 4 percentage points, with at least two different opponents each having borrowed at least $300 per qualifying loan | 950 |
| District Baron | Own more than 50% in at least 4 of 6 plots in one district | 1,000 |
| Recession Hunter | Buy at least 2 Bank liquidation lots or receive at least one recession insurance payout | 900 |
| Guardian of Justice | Complete at least one successful audit or finish with 850 credit and at least $200 in bank interest paid | 950 |
| Professional Manager | Earn at least $600 from CEO delegation or management fees on tiles with less than 50% ownership | 1,000 |

**Supreme Leader.** Win election, serve a full term without removal and finish that term outside recession. In that same term, either final-year city economic revenue under section 4 must exceed the year immediately before taking office or `termOperatingBudgetDelta ≥ 400`. Compare year 6 with year 3 for the term covering years 4–6. Two incomplete terms cannot jointly satisfy the objective.

**Legacy scoring.** Each tile has `Vfinal = floor(0.60 × Book + 0.40 × max(0, P10 + P11 + P12))`. Use zero for years before the building existed. Exclude demolished buildings and preserve profit history across upgrades. Never triple a single year's profit.

`LegacyScore = cash + sum(floor(Vfinal × pct)) + valid receivables − total debt + Prestige + objective bonus − Chapter 11 penalties`

Deduct $500 per Chapter 11 event, reduced to $200 each if final net worth is at least $3,000 with no overdue debt. Exclude P2P amounts already collected or written off. Rank by descending score, credit, cash and Prestige, then share the rank if still tied.

## 11. Prototype scope and testing

**Proposed sequence.** Begin with the map, land draft, economy, auctions, construction, credit, tax, liquidation and scoring. Share the same computation core across gameplay, bots and previews. Introduce the first two contracts in section 6 when testing human negotiations. Toggle roles, objectives, politics, insurance and events independently to compare versions under identical initial conditions.

| State | Contents |
|---|---|
| `PublicState` | Map, public ownership, market indicators, year, phase, policies, published balance, aggregate city taxes and public results. |
| `PlayerPrivateState` | The viewer's exact cash, net worth and individual tax, available funds, holds, own orders, objective, private contracts and authorized privileged information. |
| `ServerState` | All sealed orders, history, unrevealed seed, actual term variables, actual budget ledger and data for access control and settlement. |

The server constructs separate views for each recipient, including logs and replays. Keep restricted data off the client. `previewActions(publicState, myPrivateState, candidateAction, config)` uses the same `resolveMarket` as the server and gives a conditional forecast. `settleYear(state, actions, config)` returns the new state, ledger and events. Save the configuration version, seed and ordered commands for replay. Bots cannot read rivals' sealed orders. Rankings and assistance votes may reveal relative wealth. Even aggregate taxes cannot guarantee complete secrecy if players share private information.

### Proposed acceptance cases

| Input | Expected result |
|---|---|
| I1 → I2 without discounts | Pay $100 and set cumulative building cost to $250 |
| $400 primary, $500 backup, primary wins | Hold $500, spend $400, release $100 and skip the backup |
| One player reuses a backup tile | Reject the duplicate at submission |
| Book $400, 10,000 shares, A holds 4,000 and funds all $200 | Issue 3,500 shares. A holds 7,500/13,500. B's original 3,000 shares remain worth $120 at unchanged attraction |
| Q2 as in section 4.3 | With 1, 2 and 3 level 1 factories, per-tile profits are $131, $98 and $55 respectively |
| Allocate $17 by weights 1/1/1 | Total $17 split 6/6/5 in priority order |
| Local, imported and NPC deliveries with an odd transport fee | Collected fees minus distributions equal exactly $0 |
| DesignUtil of 68.5% and 68.6% | Utilization adds 0 and 1 Heat respectively |
| Open with $0 debt, borrow $400 midyear and pay all interest | No 15-point credit award this year |
| Year 4, still $1 short after selling everything with no further credit available | Set relief cash to $800, bank debt to 0, ban borrowing in years 5 and 6 and pay public service benefits in years 5–7 |
| Liquidate just enough to reach $0 | No Chapter 11 |
| Year 12, $1 short after liquidation | Retain −$1 and unpaid debt without a relief payment |
| Q2, A = 0, build I1 in year 12, P12 = $113 | Book $505, Vfinal $348. Net benefit after construction is $71 over vacant land worth $240 |
| Only $500 campaign receipts during a term with flat revenue | Budget performance is 0. Supreme Leader fails |
| Mayor embezzles $400 from a $1,600 budget and is audited | Match section 7's example and count the fine once |
| Two worlds differ in opponents' sealed orders but have identical viewer information | The viewer's previews match exactly |
| Same seed, configuration, version and ordered commands | Every settlement state and ledger matches through final scoring |
| Q2, A = 3, building cost 0 or 350 | Book is $460 or $705 respectively even if floating-point arithmetic yields 459.999… or 704.999… |
| Revenue equals 24/35 of design capacity | Exactly 1 Heat from utilization. Zero capacity contributes 0 |
| N = 4, H = 89, B = 0, L = 900, revenue 1,824 and capacity 2,660 | Heat reaches 90, recession starts, H resets to 15 and insurance precedes rescue borrowing |
| Q2 in Boom, R1 on 9, I1 on 11, C1 on 13, no other activity | R/I/C are 132/161/221 before fees and 132/195/187 after fees. Under section 8's proposal the sole I owner has 195/514 and qualifies for a filing |
| Manage 5 R/I/C tiles, a hub, a park and a vacant plot without perks | m = 5. Charge 3% per R/I/C tile. C earning $187 after fees pays $6 administration |
| Opening debt 400/200/0/0, phase 2 closing debt 100/200/500/0, then 180 rescue borrowing | L = 200 from the two citywide totals. Both 380 and 500 are incorrect |
| Credit 835, Boom, $400 opening and phase 2 closing debt, $33 or $34 before interest | Interest costs $34. A $1 shortfall disqualifies even after rescue. Exact payment raises credit to 850 |
| Year 12, credit 835, $400 opening debt, retain $1 debt, $200 prior interest paid, Guardian of Justice, no successful audit | Boom interest is $1. The baseline gives 15 credit and may yield 949 extra points over full repayment at zero tax. Under section 6's proposal neither option earns credit |

**Board for the 1,824/2,660 case.** Use Overheating with no additional effects and no active hubs. Q1 has R2 on 1 and 2 and C2 on 6 and 7. Stores receive 4 of 8 required goods from NPCs. Q2 has R2 on 9 and 10 and I3 on 14 and 15. Factories have sufficient labor, produce 20 goods and sell 4 to NPCs. All other tiles are undeveloped. Q1 contributes 818/1,188 and Q2 contributes 1,006/1,472. The city total is `1,824/2,660 = 24/35`.

These cases specify proposed software requirements. The nine independent tests in [boundaries.reference.ts](reference/boundaries.reference.ts), originally named `metropolis_v221_boundaries.test.ts`, compare arithmetic and rule options only. At design review the core engine was still pending, so the full set of 25 cases had yet to run. The earlier Python model used one owner per tile, liquidated entire tiles and marked them unowned, and let bots repay principal after interest. It covered only part of the economy. Shares, P2P, contracts, roles, politics, insurance, sabotage, events and objectives had incomplete coverage.

## 12. Prototype conventions and open decisions

| Decision point | Open question | Initial proposal |
|---|---|---|
| Prototype | Whether hubs and vacant plots count for management and which revenue supports fees | Use R/I/C under section 3 and fee bases under section 4. Store pre- and post-transfer revenues separately |
| Prototype | Timing of voluntary principal repayments and debt measurement for Heat | Allow voluntary repayments only in phase 2. Take the snapshot before any phase 3 rescue loans |
| Prototype | Multiple definitions of city revenue | Use section 4 for growth and Heat. Test section 8 for lawsuits and confirm hub and fee inclusion. Define treatment of unusual contract prices so two parties cannot inflate market share |
| Prototype | Debt eligible for credit rewards | Keep the step 8 interest check. Compare the opening threshold with section 6's two-balance proposal |
| Adding shares | Construction discounts, Book, issuance and rounding | Use list prices for Book. Issue shares using the construction-related Book increase and allocate by actual contributions. Break equal remainders in a fixed order |
| Adding contracts | Supply shortages, competing contracts, undercollateralized P2P loans and fixed pay during losses | Specify delivery priority, penalties, salary funding and treatment of residual debt in the signed terms |
| Adding politics | Opening budget, reelection and audits concurrent with removal | Start at $0, close each term separately and process audits first. Reconcile once and avoid overlapping regular and special elections |
| Adding politics | Control of 5 of 6 plots, all-vacant or park districts and pledged shares | Define control as over 50% ownership per tile. In a district case, allow sale of a controlled lot in the district even without a profitable tile. Never sell the same locked shares twice |
| Adding politics | Secret filings, ballot timing and selection of the forced lot | Open motions during phase 2 and lock the sale before auction. If the defendant skips selection, choose the eligible lot with the greatest contribution, then the lowest index |
| Adding politics | Inferring embezzlement from data outside the budget | Compare two states with identical public information. Check wallets, logs, rankings, taxes and trade notifications. Avoid anonymity guarantees when published results allow inference |

**Design conclusion.** Retain the initial parameters as the comparison baseline. In the next human playtest, measure whether players understand portfolio forecasts, actively trade within 120 seconds and still face meaningful decisions when behind after year 4.
