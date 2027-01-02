import {
  settlePost10aWagers,
  settleStep8PoliticalPledges,
  settleStep8RevenueSharing,
  settleStep8Wagers,
} from './advanced-contracts.ts';
import {
  BANKING_CONSTANTS,
  INSURANCE_CONSTANTS,
  computeBankInterestDue,
  computePlayerMaxDebt,
  computePlayerWealthTax,
} from './banking.ts';
import { resolveOwnerCeoDelegationTransition } from './construction.ts';
import { getEffectiveBaseRateAdjustmentPct } from './events.ts';
import {
  computeAnnualConstructionSpend,
  computeCityNetVoluntaryDebt,
  computeNextHeatAndMacroState,
} from './heat.ts';
import { computeTileBookValue, isTileOwned, recomputeAllAttractions } from './map.ts';
import { evaluateAntitrustEligibility } from './market.ts';
import { compareRational, floorRational, rational, toSafeNumber } from './math.ts';
import { settleStep8P2PLoans } from './p2p.ts';
import { closeActiveTerm, reconcileCityBudgetOnce } from './politics.ts';
import { computeFinalScoring } from './scoring.ts';
import {
  getTenderFundingYear,
  initializeMunicipalTendersAtFundingClose,
  openNextYearMunicipalTenderPackages,
} from './tenders.ts';
import { isMunicipalTendersEnabled } from './config.ts';
import {
  getAvailableUnpledgedShares,
  getOwnValue,
  getPlayerShares,
  normalizeSharesRecord,
  resolveOwnerCEO,
} from './shares.ts';
import { appendLedger, resolveBoundConfig, updatePlayer, updateTile } from './state.ts';
import type {
  AnnualSettlementReport,
  CommandResult,
  GameConfig,
  GameState,
  LedgerEntry,
  PlayerAnnualSettlementDetail,
  PlayerId,
  Rational,
  YearEndOptions,
} from './types.ts';

export type { YearEndOptions } from './types.ts';

export const RESTRUCTURING_CONSTANTS = Object.freeze({
  liquidationBookNum: 65,
  liquidationBookDen: 100,
  chapter11ReliefBase: 400,
  chapter11ReliefPerRemainingYear: 50,
  chapter11LoanBanYears: 2,
  chapter11PublicServiceMaxYears: 3,
  chapter11NextElectionExtraVotes: 2,
});

export function resolveYearEnd(
  state: GameState,
  providedConfig?: GameConfig,
  options?: YearEndOptions,
): CommandResult {
  const bound = resolveBoundConfig(state, providedConfig);
  if (!bound.ok) {
    return {
      ok: false,
      error: { code: bound.code, message: bound.message },
      state,
    };
  }
  const config = bound.config;
  if (state.year < 1 || state.phase !== 'phase3_after_market') {
    return {
      ok: false,
      error: {
        code: 'INVALID_PHASE',
        message: 'Year-end settlement (Steps 8-12) requires phase3_after_market in Year 1+',
      },
      state,
    };
  }
  if (state.lastMarketReport === null || state.lastMarketReport.year !== state.year) {
    return {
      ok: false,
      error: {
        code: 'MARKET_SETTLEMENT_REQUIRED',
        message: `Missing market settlement report for year ${state.year}`,
      },
      state,
    };
  }

  let next: GameState = {
    ...state,
    tiles: recomputeAllAttractions(state.tiles, config),
    financialCycleActive: true,
  };
  const entries: LedgerEntry[] = [];

  interface MutablePlayerReport {
    openingBankDebt: number;
    lockedBankDebt: number;
    interestDue: number;
    cashBeforeInterest: number;
    cashAfterInterest: number;
    creditAwarded: number;
    creditScoreAfterStep8: number;
    netWorthBeforeTax: Rational;
    wealthTaxPaid: number;
    insurancePayoutReceived: number;
    rescueBorrowed: number;
    liquidatedTiles: number[];
    liquidationProceeds: number;
    liquidationCreditPenalty: number;
    enteredChapter11: boolean;
    chapter11ReliefCash: number | null;
    year12InsolventRetained: boolean;
  }

  const perPlayer = new Map<PlayerId, MutablePlayerReport>();

  // Step 8: Bank interest & immediate credit reward check.
  for (const pid of next.playerOrder) {
    const p = getOwnValue(next.players, pid)!;
    const snap = next.yearStartSnapshot
      ? getOwnValue(next.yearStartSnapshot.players, pid)
      : undefined;
    const openingDebt = snap ? snap.bankDebt : 0;
    const lockedFromP2 = next.phase2LockedBankDebt
      ? getOwnValue(next.phase2LockedBankDebt, pid)
      : undefined;
    const lockedDebt = lockedFromP2 !== undefined ? lockedFromP2 : p.bankDebt;

    const applyBankerDiscount = config.modules.rolesEnabled && p.role === 'banker';
    const effectiveRateAdj = getEffectiveBaseRateAdjustmentPct(
      next,
      config,
      options?.rateAdjustmentPct ?? 0,
    );
    const interestDue = computeBankInterestDue(lockedDebt, p.creditScore, next.macroState, config, {
      ...(effectiveRateAdj !== 0 ? { rateAdjustmentPct: effectiveRateAdj } : {}),
      applyBankerDiscount,
    });

    const cashBeforeInterest = p.cash;
    const cashAfterInterest = cashBeforeInterest - interestDue;

    if (interestDue > 0) {
      next = updatePlayer(next, pid, (cur) => ({
        ...cur,
        cash: cur.cash - interestDue,
        totalBankInterestPaid: cur.totalBankInterestPaid + interestDue,
      }));
      const intEntry = appendLedger(next, {
        step: 'step8_bank_interest',
        kind: 'bank_interest_charged',
        playerId: pid,
        cashDelta: -interestDue,
        detail: {
          openingDebt,
          lockedDebt,
          interestDue,
          cashBeforeInterest,
          cashAfterInterest,
          macroState: next.macroState,
        },
      });
      next = intEntry.state;
      entries.push(intEntry.entry);
    }

    const paidTimely = interestDue > 0 && cashAfterInterest >= 0;
    const meetsThreshold =
      config.rules.creditCheckMode === 'both_ends'
        ? openingDebt >= BANKING_CONSTANTS.creditRewardDebtThreshold &&
          lockedDebt >= BANKING_CONSTANTS.creditRewardDebtThreshold
        : openingDebt >= BANKING_CONSTANTS.creditRewardDebtThreshold;

    let creditAwarded = 0;
    if (paidTimely && meetsThreshold) {
      const currentCredit = getOwnValue(next.players, pid)!.creditScore;
      const updatedCredit = Math.min(
        config.players.maxCreditScore,
        currentCredit + BANKING_CONSTANTS.creditRewardPoints,
      );
      creditAwarded = updatedCredit - currentCredit;
      if (creditAwarded > 0) {
        next = updatePlayer(next, pid, (cur) => ({
          ...cur,
          creditScore: updatedCredit,
        }));
        const credEntry = appendLedger(next, {
          step: 'step8_credit_reward',
          kind: 'credit_score_changed',
          playerId: pid,
          detail: {
            reason: 'timely_bank_interest',
            creditCheckMode: config.rules.creditCheckMode,
            delta: creditAwarded,
            creditScoreAfter: updatedCredit,
          },
        });
        next = credEntry.state;
        entries.push(credEntry.entry);
      }
    }

    const creditAfterStep8 = getOwnValue(next.players, pid)!.creditScore;
    perPlayer.set(pid, {
      openingBankDebt: openingDebt,
      lockedBankDebt: lockedDebt,
      interestDue,
      cashBeforeInterest,
      cashAfterInterest,
      creditAwarded,
      creditScoreAfterStep8: creditAfterStep8,
      netWorthBeforeTax: rational(0n, 1n),
      wealthTaxPaid: 0,
      insurancePayoutReceived: 0,
      rescueBorrowed: 0,
      liquidatedTiles: [],
      liquidationProceeds: 0,
      liquidationCreditPenalty: 0,
      enteredChapter11: false,
      chapter11ReliefCash: null,
      year12InsolventRetained: false,
    });
  }

  // Step 8b: Settle P2P loans (interest, maturity principal, Banker bonus, City Creditor, single collateral enforcement)
  // strictly AFTER Step 8a bank interest & credit rewards so P2P receipts never alter bank credit eligibility.
  const p2pStep8 = settleStep8P2PLoans(next, config, options?.rateAdjustmentPct ?? 0);
  next = p2pStep8.state;
  entries.push(...p2pStep8.entries);

  // Step 8c: Settle revenue sharing, non-recession wagers, and political pledges due this year.
  const revStep8 = settleStep8RevenueSharing(next);
  next = revStep8.state;
  entries.push(...revStep8.entries);

  const wagStep8 = settleStep8Wagers(next);
  next = wagStep8.state;
  entries.push(...wagStep8.entries);

  const plgStep8 = settleStep8PoliticalPledges(next, config);
  next = plgStep8.state;
  entries.push(...plgStep8.entries);

  // Step 9: Progressive wealth tax into city budget.
  let totalWealthTaxCollected = 0;
  for (const pid of next.playerOrder) {
    const { netWorth, taxDue } = computePlayerWealthTax(next, pid, config);
    const pr = perPlayer.get(pid)!;
    pr.netWorthBeforeTax = Object.freeze({ n: netWorth.n, d: netWorth.d });
    pr.wealthTaxPaid = taxDue;

    if (taxDue > 0) {
      totalWealthTaxCollected += taxDue;
      next = updatePlayer(next, pid, (cur) => ({
        ...cur,
        cash: cur.cash - taxDue,
      }));
      const nextTermDelta = next.termOperatingBudgetDelta + taxDue;
      next = {
        ...next,
        actualCityBudget: next.actualCityBudget + taxDue,
        publishedCityBudget: next.publishedCityBudget + taxDue,
        termOperatingBudgetDelta: nextTermDelta,
        activeTerm: next.activeTerm
          ? { ...next.activeTerm, operatingBudgetDelta: nextTermDelta }
          : null,
      };
      const taxEntry = appendLedger(next, {
        step: 'step9_wealth_tax',
        kind: 'wealth_tax_paid',
        playerId: pid,
        cashDelta: -taxDue,
        detail: {
          taxDue,
          actualCityBudgetAfter: next.actualCityBudget,
          publishedCityBudgetAfter: next.publishedCityBudget,
        },
      });
      next = taxEntry.state;
      entries.push(taxEntry.entry);
    }
  }

  // Step 10a: Heat H update, macro state transition, and recession insurance payout BEFORE Step 10b.
  const openingHeat = next.heat;
  const wasRecession = next.isRecession;
  const constructionSpendB = computeAnnualConstructionSpend(next);
  const netVoluntaryDebtL = computeCityNetVoluntaryDebt(next);
  const marketRep = next.lastMarketReport!;

  const qualifyingStimulus =
    next.activePolicyEffects.qualifyingStimulusInRecession ||
    options?.qualifyingStimulusInRecession === true;

  const heatResult = computeNextHeatAndMacroState({
    openingHeat,
    wasRecession,
    playerCount: next.playerOrder.length,
    constructionSpendB,
    netVoluntaryDebtL,
    cityEconomicRevenue: marketRep.cityEconomicRevenue,
    cityDesignCapacity: marketRep.cityDesignCapacity,
    ...(qualifyingStimulus ? { qualifyingStimulusInRecession: true } : {}),
  });

  next = {
    ...next,
    heat: heatResult.closingHeat,
    isRecession: heatResult.nextIsRecession,
    macroState: heatResult.nextMacroState,
  };

  const heatEntry = appendLedger(next, {
    step: 'step10a_heat',
    kind: 'heat_updated',
    playerId: null,
    detail: {
      openingHeat,
      closingHeat: heatResult.closingHeat,
      rawNextHeat: heatResult.rawNextHeat,
      wasRecession,
      recessionTriggered: heatResult.recessionTriggered,
      nextIsRecession: heatResult.nextIsRecession,
      nextMacroState: heatResult.nextMacroState,
      constructionSpendB,
      netVoluntaryDebtL,
      spendDebtHeatDelta: heatResult.spendDebtHeatDelta,
      utilizationHeatDelta: heatResult.utilizationHeatDelta,
    },
  });
  next = heatEntry.state;
  entries.push(heatEntry.entry);

  let totalInsurancePayout = 0;
  if (config.modules.insuranceEnabled && heatResult.recessionTriggered) {
    const paidIds = new Set<string>();
    for (const policy of next.insurancePolicies) {
      if (
        policy.status === 'active' &&
        policy.purchasedYear <= next.year &&
        policy.expiresYear >= next.year
      ) {
        paidIds.add(policy.id);
        const payout = INSURANCE_CONSTANTS.payoutPerPolicy;
        totalInsurancePayout += payout;
        perPlayer.get(policy.playerId)!.insurancePayoutReceived += payout;

        next = updatePlayer(next, policy.playerId, (cur) => ({
          ...cur,
          cash: cur.cash + payout,
          insurancePayoutsReceived: cur.insurancePayoutsReceived + 1,
        }));
        const insEntry = appendLedger(next, {
          step: 'step10a_insurance_payout',
          kind: 'insurance_payout',
          playerId: policy.playerId,
          cashDelta: payout,
          detail: { policyId: policy.id, payout },
        });
        next = insEntry.state;
        entries.push(insEntry.entry);
      }
    }
    if (paidIds.size > 0) {
      next = {
        ...next,
        insurancePolicies: next.insurancePolicies.map((p) =>
          paidIds.has(p.id) ? { ...p, status: 'paid' } : p,
        ),
      };
    }
  }

  // Settle any wagers conditioned on Step 10a recession outcome before Step 10b insolvency checks.
  const post10aWagers = settlePost10aWagers(
    next,
    heatResult.recessionTriggered || heatResult.nextIsRecession,
  );
  next = post10aWagers.state;
  entries.push(...post10aWagers.entries);

  // Step 10b: Negative cash resolution (rescue borrowing -> liquidation -> Chapter 11 / Year 12 retention).
  for (const pid of next.playerOrder) {
    let player = getOwnValue(next.players, pid)!;
    if (player.cash >= 0) continue;
    const pr = perPlayer.get(pid)!;

    // 10b.1: Automatic rescue borrowing using post-10a macro state (next.isRecession).
    if (!next.isRecession && player.loanBanYears === 0) {
      const maxDebt = computePlayerMaxDebt(next, pid, config);
      const room = Math.max(0, maxDebt - player.bankDebt);
      const needed = -player.cash;
      const draw = Math.min(needed, room);
      if (draw > 0) {
        pr.rescueBorrowed = draw;
        next = updatePlayer(next, pid, (cur) => ({
          ...cur,
          cash: cur.cash + draw,
          bankDebt: cur.bankDebt + draw,
        }));
        const rescueEntry = appendLedger(next, {
          step: 'step10b_rescue_borrow',
          kind: 'rescue_borrowed',
          playerId: pid,
          cashDelta: draw,
          detail: {
            amount: draw,
            debtAfter: player.bankDebt + draw,
            maxDebt,
          },
        });
        next = rescueEntry.state;
        entries.push(rescueEntry.entry);
        player = getOwnValue(next.players, pid)!;
      }
    }

    // 10b.2: Forced liquidation of unpledged stakes to Bank one by one at floor(65% * Book * pct).
    if (player.cash < 0) {
      interface LiqCandidate {
        readonly tileIndex: number;
        readonly shares: number;
        readonly totalShares: number;
        readonly fraction: Rational;
        readonly book: number;
      }
      const candidates: LiqCandidate[] = [];
      for (const tile of next.tiles) {
        if (tile.kind === 'corner' || !isTileOwned(tile) || tile.totalShares <= 0) continue;
        // Sell ONLY unpledged, non-antitrust-locked shares (GDD Sections 6, 9.10b.2 & 12).
        const availableShares = getAvailableUnpledgedShares(next, tile.index, pid);
        if (availableShares <= 0) continue;
        candidates.push({
          tileIndex: tile.index,
          shares: availableShares,
          totalShares: tile.totalShares,
          fraction: rational(availableShares, tile.totalShares),
          book: computeTileBookValue(tile, config),
        });
      }

      // Order: lowest ownership fraction, then lowest Book, then lowest tile index.
      candidates.sort((a, b) => {
        const fracCmp = compareRational(a.fraction, b.fraction);
        if (fracCmp !== 0) return fracCmp;
        if (a.book !== b.book) return a.book - b.book;
        return a.tileIndex - b.tileIndex;
      });

      for (const cand of candidates) {
        player = getOwnValue(next.players, pid)!;
        if (player.cash >= 0) break;

        const proceeds = toSafeNumber(
          floorRational(
            rational(
              BigInt(RESTRUCTURING_CONSTANTS.liquidationBookNum) *
                BigInt(cand.book) *
                BigInt(cand.shares),
              BigInt(RESTRUCTURING_CONSTANTS.liquidationBookDen) * BigInt(cand.totalShares),
            ),
          ),
          `liquidationProceeds(${pid},${cand.tileIndex})`,
        );

        const prevTile = next.tiles[cand.tileIndex]!;
        let nextOwnerCEO: PlayerId | null = prevTile.ownerCEO;

        next = updateTile(next, cand.tileIndex, (tile) => {
          const remainingShares: Record<PlayerId, number> = { ...tile.shares };
          const remAfterSale = getPlayerShares(tile, pid) - cand.shares;
          if (remAfterSale > 0) {
            remainingShares[pid] = remAfterSale;
          } else {
            delete remainingShares[pid];
          }
          const normalized = normalizeSharesRecord(remainingShares);
          const tentative = {
            ...tile,
            shares: normalized,
            bankShares: tile.bankShares + cand.shares,
          };
          nextOwnerCEO = resolveOwnerCEO(tentative, next.yearStartSnapshot, next.tieOrder);
          return {
            ...tentative,
            ownerCEO: nextOwnerCEO,
          };
        });

        next = updatePlayer(next, pid, (cur) => ({
          ...cur,
          cash: cur.cash + proceeds,
        }));

        pr.liquidatedTiles.push(cand.tileIndex);
        pr.liquidationProceeds += proceeds;

        const liqEntry = appendLedger(next, {
          step: 'step10b_liquidation',
          kind: 'stake_liquidated',
          playerId: pid,
          tileIndex: cand.tileIndex,
          cashDelta: proceeds,
          sharesDelta: -cand.shares,
          detail: {
            bookValue: cand.book,
            sharesSold: cand.shares,
            totalShares: cand.totalShares,
            proceeds,
          },
        });
        next = liqEntry.state;
        entries.push(liqEntry.entry);

        const liqDelRes = resolveOwnerCeoDelegationTransition(
          next,
          cand.tileIndex,
          prevTile.ownerCEO,
          nextOwnerCEO,
          'step10b_liquidation',
          'step10b_liquidation',
          config,
        );
        next = liqDelRes.state;
        entries.push(...liqDelRes.entries);
        const nextActingCEO = liqDelRes.targetActingCeo;

        if (nextActingCEO !== next.tiles[cand.tileIndex]!.actingCEO) {
          next = updateTile(next, cand.tileIndex, (tile) => ({
            ...tile,
            actingCEO: nextActingCEO,
          }));
        }

        if (nextOwnerCEO !== prevTile.ownerCEO || nextActingCEO !== prevTile.actingCEO) {
          const ceoEntry = appendLedger(next, {
            step: 'step10b_liquidation',
            kind: 'ceo_changed',
            playerId: nextOwnerCEO,
            tileIndex: cand.tileIndex,
            detail: {
              previousOwnerCEO: prevTile.ownerCEO,
              nextOwnerCEO,
              previousActingCEO: prevTile.actingCEO,
              nextActingCEO,
            },
          });
          next = ceoEntry.state;
          entries.push(ceoEntry.entry);
        }
      }

      player = getOwnValue(next.players, pid)!;
      if (pr.liquidatedTiles.length > 0 && player.cash >= 0) {
        // Liquidation cured the deficit (AC11): deduct 50 credit, no Chapter 11.
        const updatedCredit = Math.max(
          config.players.minCreditScore,
          player.creditScore - BANKING_CONSTANTS.liquidationCreditPenalty,
        );
        const penalty = player.creditScore - updatedCredit;
        pr.liquidationCreditPenalty = penalty;
        if (penalty > 0) {
          next = updatePlayer(next, pid, (cur) => ({
            ...cur,
            creditScore: updatedCredit,
          }));
          const penEntry = appendLedger(next, {
            step: 'step10b_liquidation',
            kind: 'credit_score_changed',
            playerId: pid,
            detail: {
              reason: 'forced_liquidation_penalty',
              delta: -penalty,
              creditScoreAfter: updatedCredit,
            },
          });
          next = penEntry.state;
          entries.push(penEntry.entry);
        }
      }
    }

    // 10b.4 / 10b.5: Still negative after exhausting all saleable stakes.
    player = getOwnValue(next.players, pid)!;
    if (player.cash < 0) {
      if (next.year < config.years.totalYears) {
        const remainingYears = config.years.totalYears - next.year;
        const reliefCash =
          RESTRUCTURING_CONSTANTS.chapter11ReliefBase +
          RESTRUCTURING_CONSTANTS.chapter11ReliefPerRemainingYear * remainingYears;
        const oldCash = player.cash;
        const debtForgiven = player.bankDebt;
        const publicServiceYears = Math.min(
          RESTRUCTURING_CONSTANTS.chapter11PublicServiceMaxYears,
          remainingYears,
        );

        pr.enteredChapter11 = true;
        pr.chapter11ReliefCash = reliefCash;

        next = updatePlayer(next, pid, (cur) => ({
          ...cur,
          cash: reliefCash,
          bankDebt: 0,
          creditScore: config.players.minCreditScore,
          bankruptcyCount: cur.bankruptcyCount + 1,
          loanBanYears: RESTRUCTURING_CONSTANTS.chapter11LoanBanYears,
          publicServiceYearsRemaining: publicServiceYears,
          chapter11EnteredYear: next.year,
          extraVotes: cur.extraVotes + RESTRUCTURING_CONSTANTS.chapter11NextElectionExtraVotes,
        }));

        const ch11Entry = appendLedger(next, {
          step: 'step10b_chapter11',
          kind: 'chapter11_restructuring',
          playerId: pid,
          cashDelta: reliefCash - oldCash,
          detail: {
            oldCash,
            reliefCash,
            debtForgiven,
            bankruptcyCountAfter: getOwnValue(next.players, pid)!.bankruptcyCount,
            creditScoreAfter: config.players.minCreditScore,
            loanBanYears: RESTRUCTURING_CONSTANTS.chapter11LoanBanYears,
            publicServiceYearsRemaining: publicServiceYears,
            extraVotesAdded: RESTRUCTURING_CONSTANTS.chapter11NextElectionExtraVotes,
          },
        });
        next = ch11Entry.state;
        entries.push(ch11Entry.entry);
      } else {
        // Year 12 (AC12): retain negative cash and unpaid debt without relief or new Chapter 11.
        pr.year12InsolventRetained = true;
        const y12Entry = appendLedger(next, {
          step: 'step10b_year12_insolvency',
          kind: 'year12_insolvency_retained',
          playerId: pid,
          cashDelta: 0,
          detail: {
            cashRemaining: player.cash,
            unpaidBankDebt: player.bankDebt,
          },
        });
        next = y12Entry.state;
        entries.push(y12Entry.entry);
      }
    }
  }

  // Re-evaluate year-end antitrust eligibility using post-Step-10b ownership and same-year market revenue (W4-R3).
  // Preserve lastMarketReport intact as historical Step 5 evidence while exposing the completed year-end snapshot.
  const yearEndAntitrust = evaluateAntitrustEligibility(
    next.tiles,
    marketRep.tiles,
    next.playerOrder,
    config,
  );
  for (const pid of next.playerOrder) {
    const p = getOwnValue(next.players, pid)!;
    if (p.antitrustMonitored && !yearEndAntitrust.players[pid]?.qualifies) {
      next = updatePlayer(next, pid, (cur) => ({
        ...cur,
        antitrustMonitored: false,
      }));
    }
  }
  next = {
    ...next,
    lastYearEndAntitrust: yearEndAntitrust,
  };

  // Step 11: Close any scheduled ending political term (Years 6, 9, 12), reconcile budget once,
  // and assess Supreme Leader against post-10a recession status and closing city economic revenue.
  if (next.activeTerm !== null && next.activeTerm.scheduledEndYear === next.year) {
    const termClosed = closeActiveTerm(next, config, {
      removedMidterm: false,
      cityEconomicRevenue: marketRep.cityEconomicRevenue,
      step: 'step11_term_close',
      reason: 'term_completed',
    });
    next = termClosed.state;
    entries.push(...termClosed.entries);
  }

  // Wave 10 optional municipal service tenders (disabled by default):
  // - End of Year 9 (after Step 11 scheduled reconciliation): read reconciled public budget B once
  //   and freeze Year 10 eligibility from Year 9 closing ownership.
  // - End of Years 10 & 11: freeze next year's package eligibility from closing ownership.
  if (isMunicipalTendersEnabled(config)) {
    const fundingYear = getTenderFundingYear(config);
    if (next.year === fundingYear) {
      const funded = initializeMunicipalTendersAtFundingClose(next, config);
      next = funded.state;
      entries.push(...funded.entries);
    } else if (next.year > fundingYear && next.year < config.years.totalYears) {
      const opened = openNextYearMunicipalTenderPackages(next, next.year + 1, config);
      next = opened.state;
      entries.push(...opened.entries);
    }
  }

  // Step 12: Decrement durations for players who did NOT enter Chapter 11 this year, and expire policies.
  for (const pid of next.playerOrder) {
    const p = getOwnValue(next.players, pid)!;
    if (p.chapter11EnteredYear === next.year) continue;
    if (p.loanBanYears > 0 || p.publicServiceYearsRemaining > 0) {
      next = updatePlayer(next, pid, (cur) => ({
        ...cur,
        loanBanYears: Math.max(0, cur.loanBanYears - 1),
        publicServiceYearsRemaining: Math.max(0, cur.publicServiceYearsRemaining - 1),
      }));
    }
  }

  if (next.insurancePolicies.length > 0) {
    next = {
      ...next,
      insurancePolicies: next.insurancePolicies.map((pol) =>
        pol.status === 'active' && pol.expiresYear <= next.year
          ? { ...pol, status: 'expired' }
          : pol,
      ),
    };
  }

  // Expire supply and revenue-sharing contracts whose term ended in next.year (ensuring zero active contracts at Year 12 close).
  if (next.supplyContracts.length > 0) {
    next = {
      ...next,
      supplyContracts: next.supplyContracts.map((sc) =>
        sc.status === 'active' && sc.endYear <= next.year ? { ...sc, status: 'expired' } : sc,
      ),
    };
  }
  if (next.revenueSharingContracts.length > 0) {
    next = {
      ...next,
      revenueSharingContracts: next.revenueSharingContracts.map((rc) =>
        rc.status === 'active' && rc.endYear <= next.year ? { ...rc, status: 'expired' } : rc,
      ),
    };
  }

  const finalPlayerReports: Record<PlayerId, PlayerAnnualSettlementDetail> = {};
  for (const pid of next.playerOrder) {
    const pr = perPlayer.get(pid)!;
    const p = getOwnValue(next.players, pid)!;
    finalPlayerReports[pid] = {
      playerId: pid,
      openingBankDebt: pr.openingBankDebt,
      lockedBankDebt: pr.lockedBankDebt,
      interestDue: pr.interestDue,
      cashBeforeInterest: pr.cashBeforeInterest,
      cashAfterInterest: pr.cashAfterInterest,
      creditAwarded: pr.creditAwarded,
      creditScoreAfterStep8: pr.creditScoreAfterStep8,
      netWorthBeforeTax: pr.netWorthBeforeTax,
      wealthTaxPaid: pr.wealthTaxPaid,
      insurancePayoutReceived: pr.insurancePayoutReceived,
      rescueBorrowed: pr.rescueBorrowed,
      liquidatedTiles: [...pr.liquidatedTiles],
      liquidationProceeds: pr.liquidationProceeds,
      liquidationCreditPenalty: pr.liquidationCreditPenalty,
      enteredChapter11: pr.enteredChapter11,
      chapter11ReliefCash: pr.chapter11ReliefCash,
      year12InsolventRetained: pr.year12InsolventRetained,
      endingCash: p.cash,
      endingBankDebt: p.bankDebt,
      endingCreditScore: p.creditScore,
    };
  }

  const annualReport: AnnualSettlementReport = {
    year: next.year,
    openingHeat,
    closingHeat: heatResult.closingHeat,
    wasRecession,
    recessionTriggered: heatResult.recessionTriggered,
    nextIsRecession: heatResult.nextIsRecession,
    nextMacroState: heatResult.nextMacroState,
    constructionSpendB,
    netVoluntaryDebtL,
    cityEconomicRevenue: marketRep.cityEconomicRevenue,
    cityDesignCapacity: Object.freeze({
      n: marketRep.cityDesignCapacity.n,
      d: marketRep.cityDesignCapacity.d,
    }),
    spendDebtHeatDelta: heatResult.spendDebtHeatDelta,
    utilizationHeatDelta: heatResult.utilizationHeatDelta,
    totalWealthTaxCollected,
    totalInsurancePayout,
    players: finalPlayerReports,
  };

  if (next.year === config.years.totalYears) {
    // Reconcile budget once at end of Year 12 if not already reconciled by Step 11 term close.
    if (next.publishedCityBudget !== next.actualCityBudget) {
      const rec = reconcileCityBudgetOnce(next, 'step12_final_reconciliation', 'year12_close');
      next = rec.state;
      entries.push(...rec.entries);
    }
    next = {
      ...next,
      publishedCityBudget: next.actualCityBudget,
      lastAnnualSettlement: annualReport,
      phase: 'game_over',
    };
    const finalScoring = computeFinalScoring(next, config);
    next = {
      ...next,
      finalScoring,
    };
    const scoreEntry = appendLedger(next, {
      step: 'step12_final_scoring',
      kind: 'final_scoring_completed',
      playerId: null,
      detail: {
        year: next.year,
        rankings: finalScoring.rankings.map((r) => ({
          rank: r.rank,
          playerId: r.playerId,
          legacyScore: r.legacyScore,
        })),
      },
    });
    next = scoreEntry.state;
    entries.push(scoreEntry.entry);
  } else {
    next = {
      ...next,
      lastAnnualSettlement: annualReport,
      phase: 'phase3_year_complete',
    };
  }

  return { ok: true, state: next, ledgerEntries: entries };
}
