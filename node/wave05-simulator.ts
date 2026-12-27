import { performance } from 'node:perf_hooks';
import {
  ALL_BOT_STRATEGIES,
  runWave05BalanceStudy,
  type BatchSimulationReport,
  type SingleVariableComparisonReport,
} from '../sim/index.ts';

function parseArgs(argv: readonly string[]): {
  baselineGames: number;
  comparisonGames: number;
  seedNamespace: string;
  jsonMode: boolean;
} {
  let baselineGames = 30;
  let comparisonGames = 24;
  let seedNamespace = 'wave05-v221';
  let jsonMode = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      jsonMode = true;
    } else if (arg === '--baseline-games' && argv[i + 1] !== undefined) {
      const parsed = Number.parseInt(argv[++i]!, 10);
      if (Number.isInteger(parsed) && parsed > 0) baselineGames = parsed;
    } else if (arg === '--comparison-games' && argv[i + 1] !== undefined) {
      const parsed = Number.parseInt(argv[++i]!, 10);
      if (Number.isInteger(parsed) && parsed > 0) comparisonGames = parsed;
    } else if (arg === '--seed-prefix' && argv[i + 1] !== undefined) {
      seedNamespace = argv[++i]!;
    }
  }

  return { baselineGames, comparisonGames, seedNamespace, jsonMode };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function signed(value: number, decimals = 2): string {
  const s = value.toFixed(decimals);
  return value > 0 ? `+${s}` : s;
}

function signedPct(value: number): string {
  const s = (value * 100).toFixed(1);
  return value > 0 ? `+${s}pp` : `${s}pp`;
}

function formatDist(dist: Readonly<Record<string, number>>): string {
  return Object.entries(dist)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([k, v]) => `${k}x:${v}`)
    .join(', ');
}

function printBatchReport(r: BatchSimulationReport): void {
  console.log(`\n=== ${r.label} ===`);
  console.log(
    `Games: ${r.gameCount} | Players: ${r.playerCount} | Seeds: ${r.firstSeed} .. ${r.lastSeed}`,
  );
  console.log(
    `Config: v${r.configVersion} (GDD ${r.gddVersion}) | creditCheckMode=${r.rules.creditCheckMode}, antitrustRevenueBasis=${r.rules.antitrustRevenueBasis}, antitrustIncludeHubs=${String(r.rules.antitrustIncludeHubs)}`,
  );
  console.log(
    `Modules: politics=${String(r.modules.politicsEnabled)}, insurance=${String(r.modules.insuranceEnabled)}, roles=${String(r.modules.rolesEnabled)}, objectives=${String(r.modules.objectivesEnabled)}, events=${String(r.modules.eventsEnabled)}`,
  );
  console.log(
    `Macro & Score: avgWin=${r.avgWinningScore.toFixed(1)}, avgSpread=${r.avgScoreSpread.toFixed(1)}, avgPeakHeat(pre-reset)=${r.avgPeakHeat.toFixed(1)}, avgPeakClosingHeat=${r.avgPeakClosingHeat.toFixed(1)}, avgEndHeat=${r.avgEndingHeat.toFixed(1)}, recessionGames=${pct(r.recessionGameRate)} (triggers=${r.totalRecessionsTriggered}, range=${r.minRecessionsPerGame}..${r.maxRecessionsPerGame}/game [${formatDist(r.recessionTriggerDistribution)}], avgRecYrs=${r.avgRecessionYearsPerGame.toFixed(2)}/game), avgY12Rev=$${r.avgYear12CityRevenue.toFixed(0)}, avgEndBudget=$${r.avgEndingCityBudget.toFixed(0)}`,
  );
  console.log(
    `Integrity: acceptedCmds=${r.totalCommandsAccepted}, rejectedCmds=${r.totalCommandsRejected}, replaySpotChecks=${r.replaySpotChecksPassed}/${r.replaySpotChecksTotal}`,
  );

  console.log('\n  Strategy breakdown:');
  console.log(
    '  Strategy           | Games | WinRate | Top2  | AvgScore | MedScore | Cash   | Debt  | Cred | Prest | Ch11 | GuardCred | SupLead',
  );
  for (const s of r.strategies) {
    console.log(
      `  ${s.strategy.padEnd(18)} | ${String(s.gamesPlayed).padStart(5)} | ${pct(s.winRate).padStart(7)} | ${pct(s.top2Rate).padStart(5)} | ${s.avgLegacyScore.toFixed(1).padStart(8)} | ${s.medianLegacyScore.toFixed(1).padStart(8)} | ${`$${s.avgEndingCash.toFixed(0)}`.padStart(6)} | ${`$${s.avgEndingDebt.toFixed(0)}`.padStart(5)} | ${s.avgEndingCredit.toFixed(0).padStart(4)} | ${s.avgPrestige.toFixed(0).padStart(5)} | ${s.avgBankruptcies.toFixed(2).padStart(4)} | ${pct(s.guardianCreditRate).padStart(9)} | ${pct(s.supremeLeaderRate).padStart(7)}`,
    );
  }

  console.log('\n  Draft seat position breakdown:');
  const seatSummary = r.seatPositions
    .map(
      (sp) =>
        `Seat ${sp.draftPosition}: ${pct(sp.winRate)} (avg ${sp.avgLegacyScore.toFixed(1)})`,
    )
    .join(' | ');
  console.log(`  ${seatSummary}`);

  const cb = r.comebacks;
  const strictSuffix =
    r.playerCount % 2 === 1
      ? `, Y4MiddleRank3Win=${pct(cb.year4MiddleRankWinRate)}, Y4StrictBottom[${cb.strictBottomHalfRanksLabel}]Win=${pct(cb.year4StrictBottomHalfWinRate)}, Y4StrictBottomTop2=${pct(cb.year4StrictBottomHalfTop2Rate)}, Y6StrictBottomWin=${pct(cb.year6StrictBottomHalfWinRate)}`
      : '';
  console.log(
    `\n  Comebacks: Y4LeaderWin=${pct(cb.year4LeaderWinRate)}, Y4Bottom[${cb.bottomHalfRanksLabel}]Win=${pct(cb.year4BottomHalfWinRate)}, Y4LastPlaceWin=${pct(cb.year4LastPlaceWinRate)}, Y4BottomTop2=${pct(cb.year4BottomHalfTop2Rate)}, Y6BottomWin=${pct(cb.year6BottomHalfWinRate)}${strictSuffix}, Y4WinnerRanks=[${cb.year4WinnerRankCounts.join(',')}], Y6WinnerRanks=[${cb.year6WinnerRankCounts.join(',')}], AvgAbsRankShift(Y4->End)=${cb.avgAbsRankShiftYear4ToEnd.toFixed(2)}`,
  );

  const liq = r.liquidation;
  console.log(
    `  Liquidation/Ch11/Ins: forcedLiqGames=${liq.gamesWithForcedLiquidation}/${r.gameCount} (${pct(liq.forcedLiquidationGameRate)}), events=${liq.totalForcedLiquidationEvents}, tiles=${liq.totalForcedLiquidatedTiles}, rescueLoans=${liq.totalRescueLoans} ($${liq.totalRescueAmount}), Ch11Games=${liq.gamesWithChapter11}/${r.gameCount} (${pct(liq.chapter11GameRate)}), Ch11Entries=${liq.totalChapter11Entries}, Ch11Top2=${liq.chapter11Top2Finishes}, Y12Insolvent=${liq.year12InsolventPlayers}, bankLotsAuctioned=${liq.totalBankLotsAuctioned} (sold=${liq.totalBankLotsSoldToPlayers}), insBought=${liq.totalInsurancePoliciesBought}, insPayouts=${liq.totalInsurancePayouts}, insCancelled=${liq.totalInsuranceCancelledAtLock}`,
  );

  const d4 = r.debt400;
  console.log(
    `  Debt near $400: playerYrs=${d4.totalPlayerYears} (withDebt=${d4.playerYearsWithAnyDebt}), open>=400&lock>=400=${d4.openingGe400AndLockedGe400} (awarded=${d4.openingGe400AndLockedGe400Awarded}), open>=400&lock1..399=${d4.openingGe400AndLocked1To399} (awarded=${d4.openingGe400AndLocked1To399Awarded}), open>=400&lock1..50=${d4.openingGe400AndLocked1To50} (awarded=${d4.openingGe400AndLocked1To50Awarded}), open>=400&lock0=${d4.openingGe400AndLockedZero}, band350..399=${d4.lockedBand350To399} (awarded=${d4.lockedBand350To399Awarded}), band400..450=${d4.lockedBand400To450} (awarded=${d4.lockedBand400To450Awarded}), Y12Retain1..399=${d4.year12Retained1To399From400} (awarded=${d4.year12Retained1To399Awarded}), totalAwards=${d4.totalCreditAwardsGranted}, credit850=${d4.playersReachingCredit850}, guardianCred=${d4.guardianCreditQualifiedPlayers}`,
  );

  const pol = r.politicsAntitrust;
  const decreeStr = Object.entries(pol.decreesEnactedByKind)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  console.log(
    `  Politics/Antitrust: elections=${pol.totalElections} (special=${pol.specialElections}), campaignSpend=$${pol.totalCampaignSpend}, decrees={${decreeStr || 'none'}}, vetoed=${pol.totalDecreesVetoed}, audits=${pol.totalAuditsFiled} (successfulFilings=${pol.successfulAudits}, mayorRemovals=${pol.auditMayorRemovals}, clean=${pol.cleanAudits}), strikes=${pol.totalStrikesExecuted} (blocked=${pol.totalStrikesBlocked}), noConfPassed=${pol.totalNoConfidencePassed}, antiQualPY=${pol.antitrustQualifyingPlayerYears} (fileableY1..10=${pol.antitrustFileableWindowPlayerYears}, unchallengedFileable=${pol.antitrustFileableUnchallengedPlayerYears}, rev=${pol.antitrustQualifyingByRevenuePlayerYears}, dist=${pol.antitrustQualifyingByDistrictPlayerYears}), antiFiled=${pol.antitrustFilings}, forcedSales=${pol.antitrustForcedSalesOrdered} (sold=${pol.antitrustLotsSoldToPlayers}, bank=${pol.antitrustLotsBoughtByBank}), supLead=${pol.supremeLeaderAwards}`,
  );
}

function printComparison(c: SingleVariableComparisonReport): void {
  const b = c.baseline;
  const v = c.variant;
  const d = c.pairedDeltas;
  const cb = c.pairedComebackBreakdown;
  const cr = c.creditRetained1To399Diagnostics;
  console.log(
    `\n--- Single-Variable Comparison: ${c.variableName} (${c.baselineLabel} -> ${c.variantLabel}) ---`,
  );
  console.log(
    `  Seeds: ${c.seedPrefix}-0001 .. ${c.seedPrefix}-${String(c.gameCount).padStart(4, '0')} | Players: ${c.playerCount} | Paired winner changes: ${c.pairedWinnerChanges}/${c.gameCount} (${pct(c.pairedWinnerChanges / Math.max(1, c.gameCount))})`,
  );
  console.log(
    `  AvgWinScore: ${b.avgWinningScore.toFixed(1)} -> ${v.avgWinningScore.toFixed(1)} (${signed(d.avgWinningScoreDelta, 1)}) | Spread: ${b.avgScoreSpread.toFixed(1)} -> ${v.avgScoreSpread.toFixed(1)} (${signed(d.avgScoreSpreadDelta, 1)}) | AvgPeakHeat: ${b.avgPeakHeat.toFixed(1)} -> ${v.avgPeakHeat.toFixed(1)}`,
  );
  console.log(
    `  Recessions: rate=${pct(b.recessionGameRate)}->${pct(v.recessionGameRate)}, triggers=${b.totalRecessionsTriggered} (${b.minRecessionsPerGame}..${b.maxRecessionsPerGame}/g) -> ${v.totalRecessionsTriggered} (${v.minRecessionsPerGame}..${v.maxRecessionsPerGame}/g), avgRecYrs=${b.avgRecessionYearsPerGame.toFixed(2)} -> ${v.avgRecessionYearsPerGame.toFixed(2)}`,
  );
  console.log(
    `  Y4Bottom[${b.comebacks.bottomHalfRanksLabel}]Win: ${pct(b.comebacks.year4BottomHalfWinRate)} -> ${pct(v.comebacks.year4BottomHalfWinRate)} (${signedPct(d.year4BottomHalfWinRateDelta)}) | Paired comeback breakdown: baseOnly=${cb.baselineOnly}, varOnly=${cb.variantOnly}, both=${cb.both}, neither=${cb.neither}`,
  );
  console.log(
    `  ForcedLiqRate: ${pct(b.liquidation.forcedLiquidationGameRate)} -> ${pct(v.liquidation.forcedLiquidationGameRate)} (${signedPct(d.forcedLiquidationGameRateDelta)}) | Ch11Rate: ${pct(b.liquidation.chapter11GameRate)} -> ${pct(v.liquidation.chapter11GameRate)} (${signedPct(d.chapter11GameRateDelta)})`,
  );
  console.log(
    `  CreditAwards: ${b.debt400.totalCreditAwardsGranted} -> ${v.debt400.totalCreditAwardsGranted} (${signed(d.totalCreditAwardsDelta, 0)}) | Retained1..399 (awarded/cases): ${cr.baselineAwarded}/${cr.baselineCases} -> ${cr.variantAwarded}/${cr.variantCases} (commonSlots=${cr.commonPlayerYearSlots}, identicalBalances=${cr.identicalBalanceSlots}) | GuardianCred: ${b.debt400.guardianCreditQualifiedPlayers} -> ${v.debt400.guardianCreditQualifiedPlayers} (${signed(d.guardianCreditQualifiedDelta, 0)})`,
  );
  if (cr.fixedReplaySpotCheck) {
    const fx = cr.fixedReplaySpotCheck;
    console.log(
      `  Fixed-Action Credit Counterfactual (${fx.seed} Y${fx.year} ${fx.playerId}): baseSeq(open=$${fx.baselineSequence.openingBankDebt}, lock=$${fx.baselineSequence.lockedBankDebt}, int=$${fx.baselineSequence.interestDue}) -> both_ends:+${fx.baselineSequence.creditUnderBothEnds}, start_only:+${fx.baselineSequence.creditUnderStartOnly} | varSeq(open=$${fx.variantSequence.openingBankDebt}, lock=$${fx.variantSequence.lockedBankDebt}, int=$${fx.variantSequence.interestDue}) -> both_ends:+${fx.variantSequence.creditUnderBothEnds}, start_only:+${fx.variantSequence.creditUnderStartOnly}`,
    );
  } else if (cr.fixedReplaySpotCheckStatus) {
    const st = cr.fixedReplaySpotCheckStatus;
    console.log(
      `  Fixed-Action Credit Counterfactual (${st.seed}): unavailable [${st.status}] — ${st.reason}`,
    );
  }
  console.log(
    `  AntitrustQualPY: ${b.politicsAntitrust.antitrustQualifyingPlayerYears} (fileable=${b.politicsAntitrust.antitrustFileableWindowPlayerYears}, unchallenged=${b.politicsAntitrust.antitrustFileableUnchallengedPlayerYears}) -> ${v.politicsAntitrust.antitrustQualifyingPlayerYears} (fileable=${v.politicsAntitrust.antitrustFileableWindowPlayerYears}, unchallenged=${v.politicsAntitrust.antitrustFileableUnchallengedPlayerYears}) | Filed: ${b.politicsAntitrust.antitrustFilings} -> ${v.politicsAntitrust.antitrustFilings} (${signed(d.antitrustFilingsDelta, 0)}) | ForcedSales: ${b.politicsAntitrust.antitrustForcedSalesOrdered} -> ${v.politicsAntitrust.antitrustForcedSalesOrdered} (${signed(d.antitrustForcedSalesDelta, 0)})`,
  );
  console.log(
    `  Integrity: rejected=${b.totalCommandsRejected}/${v.totalCommandsRejected}, replaySpotChecks=${b.replaySpotChecksPassed}/${b.replaySpotChecksTotal} & ${v.replaySpotChecksPassed}/${v.replaySpotChecksTotal}`,
  );
}

const args = parseArgs(process.argv.slice(2));
const t0 = performance.now();

const study = runWave05BalanceStudy({
  baselineGamesPerSeatCount: args.baselineGames,
  comparisonGamesPerVariant: args.comparisonGames,
  seedNamespace: args.seedNamespace,
});

const elapsedMs = Math.round(performance.now() - t0);

if (args.jsonMode) {
  console.log(
    JSON.stringify(
      {
        elapsedMs,
        args,
        strategies: ALL_BOT_STRATEGIES,
        study,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log('Metropolis Syndicate — Wave 05 Monte Carlo Balance Study (GDD v2.2.1)');
console.log(
  `Strategies (${ALL_BOT_STRATEGIES.length}): ${ALL_BOT_STRATEGIES.join(', ')}`,
);
console.log(
  `Parameters: baselineGamesPerSeatCount=${args.baselineGames}, comparisonGamesPerVariant=${args.comparisonGames}, seedNamespace=${args.seedNamespace}`,
);

for (const batch of study.baselineByPlayerCount) {
  printBatchReport(batch);
}

console.log('\n=====================================================================');
console.log('PAIRED SINGLE-VARIABLE COMPARISONS (Common Random Numbers, 4 Players)');
console.log('=====================================================================');

for (const cmp of study.singleVariableComparisons) {
  printComparison(cmp);
}

const totalGames =
  study.baselineByPlayerCount.reduce((acc, b) => acc + b.gameCount, 0) +
  study.singleVariableComparisons.reduce(
    (acc, c) => acc + c.baseline.gameCount + c.variant.gameCount,
    0,
  );
const totalRejected =
  study.baselineByPlayerCount.reduce((acc, b) => acc + b.totalCommandsRejected, 0) +
  study.singleVariableComparisons.reduce(
    (acc, c) => acc + c.baseline.totalCommandsRejected + c.variant.totalCommandsRejected,
    0,
  );
const totalReplaysPassed =
  study.baselineByPlayerCount.reduce((acc, b) => acc + b.replaySpotChecksPassed, 0) +
  study.singleVariableComparisons.reduce(
    (acc, c) => acc + c.baseline.replaySpotChecksPassed + c.variant.replaySpotChecksPassed,
    0,
  );
const totalReplaysChecked =
  study.baselineByPlayerCount.reduce((acc, b) => acc + b.replaySpotChecksTotal, 0) +
  study.singleVariableComparisons.reduce(
    (acc, c) => acc + c.baseline.replaySpotChecksTotal + c.variant.replaySpotChecksTotal,
    0,
  );

console.log(
  `\nSummary: totalGames=${totalGames}, totalRejectedCommands=${totalRejected}, replaySpotChecks=${totalReplaysPassed}/${totalReplaysChecked}, elapsedMs=${elapsedMs}`,
);
console.log('WAVE05_SIMULATION_OK');
