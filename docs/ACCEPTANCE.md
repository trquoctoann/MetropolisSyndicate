# Metropolis Syndicate v2.2.1 acceptance plan

Case IDs follow the row order in section 11 of the [GDD](GDD-v2.2.1.md). The wave identifies the earliest submission that must run the complete case. Record a separate outcome for each submission. Cases start as **UNTESTED** until the corresponding implementation has been checked.

| ID | Wave | Input | Expected result |
|---|---|---|---|
| AC01 | 01 | I1 → I2 without discounts | Pay $100 and set cumulative building cost to $250 |
| AC02 | 01 | $400 primary, $500 backup, primary wins | Hold $500, spend $400, release $100 and skip the backup |
| AC03 | 01 | One player reuses a backup tile | Reject the duplicate at submission |
| AC04 | 01 | Book $400, 10,000 shares, A holds 4,000 and funds all $200 | Issue 3,500 shares. A holds 7,500/13,500. B's original 3,000 shares remain worth $120 at unchanged attraction |
| AC05 | 02 | Q2 as in section 4.3 | With 1, 2 and 3 level 1 factories, per-tile profits are $131, $98 and $55 respectively |
| AC06 | 01 | Allocate $17 by weights 1/1/1 | Total $17 split 6/6/5 in priority order |
| AC07 | 02 | Local, imported and NPC deliveries with an odd transport fee | Collected fees minus distributions equal exactly $0 |
| AC08 | 03 | DesignUtil of 68.5% and 68.6% | Utilization adds 0 and 1 Heat respectively |
| AC09 | 03 | Open with $0 debt, borrow $400 midyear and pay all interest | No 15-point credit award this year |
| AC10 | 03 | Year 4, still $1 short after selling everything with no further credit available | Set relief cash to $800, bank debt to 0, ban borrowing in years 5 and 6 and pay public service benefits in years 5–7 |
| AC11 | 03 | Liquidate just enough to reach $0 | No Chapter 11 |
| AC12 | 03 | Year 12, $1 short after liquidation | Retain −$1 and unpaid debt without a relief payment |
| AC13 | 03 | Q2, A = 0, build I1 in year 12, P12 = $113 | Book $505, Vfinal $348. Net benefit after construction is $71 over vacant land worth $240 |
| AC14 | 04 | Only $500 campaign receipts during a term with flat revenue | Budget performance is 0. Supreme Leader fails |
| AC15 | 04 | Mayor embezzles $400 from a $1,600 budget and is audited | Match section 7's example and count the fine once |
| AC16 | 04 | Two worlds differ in opponents' sealed orders but have identical viewer information | The viewer's previews match exactly |
| AC17 | 04 | Same seed, configuration, version and ordered commands | Every settlement state and ledger matches through final scoring |
| AC18 | 01 | Q2, A = 3, building cost 0 or 350 | Book is $460 or $705 respectively even if floating-point arithmetic yields 459.999… or 704.999… |
| AC19 | 03 | Revenue equals 24/35 of design capacity | Exactly 1 Heat from utilization. Zero capacity contributes 0 |
| AC20 | 03 | N = 4, H = 89, B = 0, L = 900, revenue 1,824 and capacity 2,660 | Heat reaches 90, recession starts, H resets to 15 and insurance precedes rescue borrowing |
| AC21 | 02 | Q2 in Boom, R1 on 9, I1 on 11, C1 on 13, no other activity | R/I/C are 132/161/221 before fees and 132/195/187 after fees. Under section 8's proposal the sole I owner has 195/514 and qualifies for a filing |
| AC22 | 02 | Manage 5 R/I/C tiles, a hub, a park and a vacant plot without perks | m = 5. Charge 3% per R/I/C tile. C earning $187 after fees pays $6 administration |
| AC23 | 03 | Opening debt 400/200/0/0, phase 2 closing debt 100/200/500/0, then 180 rescue borrowing | L = 200 from the two citywide totals. Both 380 and 500 are incorrect |
| AC24 | 03 | Credit 835, Boom, $400 opening and phase 2 closing debt, $33 or $34 before interest | Interest costs $34. A $1 shortfall disqualifies even after rescue. Exact payment raises credit to 850 |
| AC25 | 03 | Year 12, credit 835, $400 opening debt, retain $1 debt, $200 prior interest paid, Guardian of Justice, no successful audit | Boom interest is $1. The baseline gives 15 credit and may yield 949 extra points over full repayment at zero tax. Under section 6's proposal neither option earns credit |

## Independent review procedure

- Codex compares the changes with the GDD, configuration and submitted report. Identify the reviewed revision. Record the Git commit and working tree status where available. Otherwise record the reviewed file list or snapshot.
- Rerun type checks, current tests and earlier suites. Inspect real inputs and outputs. Independently try boundary values, invalid orders or valid permutations. Record missing environment requirements and unverified behavior.
- For AC07, require actual deliveries from all three sources and an odd transport fee. For AC17, compare the state and ledger at each settlement, including after saving and reloading. For AC20 use the exact board at the end of GDD section 11. For AC25 run both modes and report the legacy and default results separately.
- In Wave 02, repeat AC21 with active hub 12 owned by another player. Total post-fee revenue including the hub is 568. An industrial owner with an additional 249/10,000 hub shares falls below 35%. With 250/10,000 the owner reaches exactly 35%. Compare the [27 combinations](reference/market-27.csv) at the same positions, with the hub active and the subject owning only 100% of I. The last four columns flag whether the threshold is met under each measure. Compare exact values before display rounding.
- Codex writes a report with the same filename as the delivery under `reviews/`. For each issue include applicable case IDs, impact, file and location, reproduction, expected and observed results and closure criteria. Distinguish blocking defects from recommendations. Use **ACCEPTED**, **CHANGES REQUESTED** or **INSUFFICIENT EVIDENCE**.
- Accept only after verifying the wave's scope, passing all required cases and clearing blockers and known regressions. Skipped cases and standalone reference examples cannot count as passes. Codex reports to the project owner. Gemini owns implementation fixes.
