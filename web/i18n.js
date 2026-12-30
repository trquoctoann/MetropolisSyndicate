// Metropolis Syndicate · Wave 09 Bilingual Localization (VI / EN) & 14-Chapter Rulebook
// Classic script attaching globalThis.MetropolisI18n (zero runtime CDN, safe in Node vm).
(function initMetropolisI18n(globalScope) {
  'use strict';

  const LOCALE_STORAGE_KEY = 'ms_locale_v1';

  function detectInitialLocale() {
    try {
      const stored = globalScope.localStorage?.getItem?.(LOCALE_STORAGE_KEY);
      if (stored === 'vi' || stored === 'en') return stored;
    } catch {
      // Ignore storage access errors in restricted contexts.
    }
    try {
      const nav = globalScope.navigator;
      if (nav) {
        const list = Array.isArray(nav.languages) && nav.languages.length > 0
          ? nav.languages
          : [nav.language || ''];
        for (const lang of list) {
          if (typeof lang === 'string' && lang.toLowerCase().startsWith('vi')) {
            return 'vi';
          }
        }
      }
    } catch {
      // Fallback to English when navigator is unavailable.
    }
    return 'en';
  }

  let currentLocale = detectInitialLocale();

  function getLocale() {
    return currentLocale;
  }

  function setLocale(nextLocale, persist = true) {
    const normalized = nextLocale === 'vi' ? 'vi' : 'en';
    currentLocale = normalized;
    if (persist) {
      try {
        globalScope.localStorage?.setItem?.(LOCALE_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage write errors.
      }
    }
    try {
      if (globalScope.document?.documentElement) {
        globalScope.document.documentElement.lang = normalized;
      }
    } catch {
      // Ignore when documentElement is absent in minimal mocks.
    }
    return normalized;
  }

  function normalizeSearch(text) {
    return String(text ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase();
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function highlightMatchHtml(text, rawQuery) {
    const source = String(text ?? '');
    const query = normalizeSearch(rawQuery).trim();
    if (!query) return escapeHtml(source);

    // Map each character of normalized text back to its original character span.
    const normChars = [];
    const origStarts = [];
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      const norm = normalizeSearch(ch);
      for (let j = 0; j < norm.length; j++) {
        normChars.push(norm[j]);
        origStarts.push(i);
      }
    }
    const normStr = normChars.join('');
    const ranges = [];
    let pos = 0;
    while (pos < normStr.length) {
      const found = normStr.indexOf(query, pos);
      if (found === -1) break;
      const startOrig = origStarts[found];
      const endOrigIdx = found + query.length - 1;
      const endOrig = (origStarts[endOrigIdx] ?? startOrig) + 1;
      ranges.push([startOrig, endOrig]);
      pos = found + query.length;
    }
    if (ranges.length === 0) return escapeHtml(source);

    let out = '';
    let cursor = 0;
    for (const [start, end] of ranges) {
      if (start < cursor) continue;
      out += escapeHtml(source.slice(cursor, start));
      out += `<mark>${escapeHtml(source.slice(start, end))}</mark>`;
      cursor = end;
    }
    out += escapeHtml(source.slice(cursor));
    return out;
  }

  const STRINGS = {
    en: {
      appTitle: 'Metropolis Syndicate',
      appTagline: 'Strategic city-building & bilateral negotiation table for 4–6 players',
      lobbyCreateTitle: 'New Table',
      lobbyPracticeTitle: 'Quick Practice (1 Human + 3 Bots)',
      lobbyPracticeDesc: 'Start the verified Year 0 starter table (seed wave08-playtest-01, politics & insurance on, optional roles/objectives/events off).',
      lobbyPracticeBtn: 'Start Practice Table',
      lobbyJoinTitle: 'Join or Reconnect Room',
      lobbyLearnTitle: 'Learn Before Playing',
      lobbyStarterBtn: 'First-Year Walkthrough',
      lobbyRulebookBtn: 'Open Rulebook (14 Chapters)',
      lobbyImportBtn: 'Import Replay JSON',
      lobbyModeHotseat: 'Local Hotseat (shared device)',
      lobbyModeMultiplayer: 'Multiplayer Room (room code + seat tokens + live SSE)',
      lobbySeatCountLabel: 'Players',
      lobbySeatPlayers: '{n} Players',
      lobbyLaunchBtn: 'Launch {n}-Player Table',
      lobbyHostBtn: 'Host {n}-Player Multiplayer Room',
      lobbyJoinBadge: 'Seat Token · Live SSE',
      lobbyRoomCodeLabel: 'Room Code (or Game ID)',
      lobbyDisplayNameLabel: 'Your Display Name (New Seat)',
      lobbyJoinBtn: 'Join Open Seat',
      lobbyTokenLabel: 'Reconnect Seat Token',
      lobbyReconnectBtn: 'Reconnect Seat',
      lobbySessionsTitle: 'Active Sessions',
      lobbyRefreshBtn: 'Refresh',
      lobbyNoSessions: 'No active games yet. Start a practice table or create a custom room.',
      lobbyRoomTitle: 'Room {code}',
      lobbyMpMeta: 'Year {y} · {phase} · {claimed}/{total} human seats claimed',
      lobbyJoinOpenSeats: 'Join ({n} open)',
      lobbyHotseatMeta: 'Year {y} · {phase} · {n} players',
      lobbyPrivacyTag: 'Privacy shield',
      lobbySelectSeatAria: 'Select human seat',
      lobbyEditPortraitTitle: 'Edit portrait for {id}',
      lobbyPlayerPlaceholder: 'Player {n}',
      lobbyAdvancedSummary: 'Detailed Settings, Rules & Profile',
      lobbySeedLabel: 'Deterministic Seed',
      lobbyPrivacyLabel: 'Hotseat Privacy Curtain (hide private desk when switching human seats)',
      lobbyCeoRuleLabel: 'CEO Delegation on Control Change',
      lobbyCeoAuto: 'Option A · Auto-terminate on ownerCEO change (Wave 08)',
      lobbyCeoLegacy: 'Legacy Wave 07 · Preserve delegation on control change',
      lobbyCreditModeLabel: 'Credit Check Mode',
      lobbyCreditBothEnds: 'Opening & Phase 2 lock ≥ $400 (Default)',
      lobbyCreditStartOnly: 'Opening year debt ≥ $400 only (Baseline)',
      lobbyAntitrustBasisLabel: 'Antitrust Revenue Basis',
      lobbyAntitrustPostFee: 'Post-fee district revenue (Default)',
      lobbyAntitrustPreFee: 'Pre-fee base operating revenue',
      lobbyAntitrustHubsLabel: 'Include Hubs in Antitrust Revenue',
      lobbyInsuranceLabel: 'Recession Insurance Module',
      lobbyPoliticsLabel: 'Politics, Decrees & Covert Module',
      lobbyRolesLabel: 'Asymmetric Roles (Year 0 Reverse-Order Draft)',
      lobbyObjectivesLabel: 'Secret Objectives (2-of-12 Private Draft)',
      lobbyEventsLabel: 'Annual Economic Events (35% Chance, 8 Events)',
      lobbyHuman: 'Human',
      lobbyBot: 'Bot',
      lobbyAvatarBtn: 'Avatar',
      lobbyOpenHotseat: 'Open Seat',
      lobbyJoinMp: 'Join Room',
      lobbyRoomFull: 'Room Full',
      hudRoomBadge: 'Room {code} · {sync}',
      toastHostedRoom: 'Hosted Room {code} as {seat} — share the room code so other players can join.',
      toastStartedTable: 'Started table {id} ({n} players).',
      toastReconnectedRoom: 'Reconnected to Room {code} as seat {seat}.',
      toastTokenCopied: 'Copied your private seat reconnect token to clipboard.',
      toastTokenCopyUnavailable: 'Clipboard access unavailable — grant clipboard permission to copy your seat token.',
      errCreateGameFailed: 'Could not create the table. Review your seat settings and try again.',
      errJoinCodeRequired: 'Enter a room code or game ID above, or choose an open room below, to join.',
      errJoinRoomFailed: 'Could not join the room. Refresh active sessions and try again.',
      errRejoinMissingBoth: 'Enter both the room code (or game ID) and your saved seat token to reconnect.',
      errRejoinMissingCode: 'Enter the room code or game ID above to reconnect your seat.',
      errRejoinMissingToken: 'Paste your saved seat token in the reconnect field to recover your seat.',
      errReconnectFailed: 'Could not reconnect to that seat. Check the room code and saved seat token, then try again.',
      errLobbyNetworkRetry: 'Could not reach the server. Check your connection and try again.',
      toastReplayCopied: 'Copied replay JSON to clipboard.',
      toastReplayCopyManual: 'Select and copy the replay JSON manually.',
      toastReplayImported: 'Imported and verified replay as {id}.',
      hudMenu: 'Menu',
      hudAssets: 'Assets',
      hudMarket: 'Market',
      hudRules: 'Rules',
      hudActions: 'Actions',
      hudCash: 'Free cash',
      hudHeld: 'Held cash',
      hudTotalCash: 'Total cash',
      hudAp: 'AP',
      hudApLong: 'Action points (AP)',
      hudReady: 'Ready',
      hudReadyDone: 'Ready ✓',
      hudCancelReady: 'Unready',
      hudSettleYear: 'Settle year',
      hudNextYear: 'Next year',
      hudStepBots: 'Step bots',
      hudAdvance: 'Advance',
      hudPause: 'Pause',
      hudResume: 'Resume',
      hudPaused: 'Paused',
      hudCopyToken: 'Copy token',
      hudReplay: 'Replay',
      hudBackLobby: 'Leave to Lobby',
      hudTopView: 'Top view',
      hudView3D: '3D view',
      hudResetView: 'Reset',
      hudZoomIn: 'Zoom in',
      hudZoomOut: 'Zoom out',
      hudRotateLeft: 'Rotate left',
      hudRotateRight: 'Rotate right',
      hudPauseMotion: 'Pause city motion',
      hudResumeMotion: 'Resume city motion',
      hudOwnershipOverlay: 'Ownership overlay',
      hudShowAllPlots: 'All 32 plots',
      hudProfile: 'Portrait & Profile',
      hudLanguage: 'Language',
      hudSeats: 'Seats & Ownership Filter',
      hudHistory: 'Activity Ledger',
      hudClose: 'Close',
      hudBack: 'Back',
      hudClock: 'Clock',
      hudLiveSse: 'Live SSE',
      hudHttpSync: 'HTTP Sync',
      hudRoom: 'Room',
      hudHeat: 'City Heat',
      hudLegacy: 'Legacy',
      hudPrestige: 'Prestige',
      hudCredit: 'Credit',
      hudDebt: 'Bank debt',
      hudNetWorth: 'Net worth',
      hudCityBudget: 'City budget (unaudited)',
      hudActualBudget: 'Actual budget',
      macroRecovery: 'Recovery',
      macroBoom: 'Boom',
      macroOverheat: 'Overheat',
      macroRecession: 'Recession',
      stageYear0Draft: 'Year 0 · Land Draft',
      stageYear0Role: 'Year 0 · Role Draft',
      stageYear0Objective: 'Year 0 · Secret Objective',
      stagePhase1Election: 'Y{y} · Phase 1 Election',
      stagePhase1Decrees: 'Y{y} · Phase 1 Decrees',
      stagePhase2Veto: 'Y{y} · Phase 2 Veto',
      stagePhase2Liquidation: 'Y{y} · Phase 2 Liquidation',
      stagePhase2Negotiation: 'Y{y} · Phase 2 Negotiation',
      stagePhase3Complete: 'Y{y} · Phase 3 Settled',
      stageGameOver: 'Year 12 · Final Results',
      tileCorner0: 'City Hall',
      tileCorner8: 'Central Bank',
      tileCorner16: 'Courthouse',
      tileCorner24: 'City Plaza',
      tileHub: 'Transit Hub {d}',
      tilePlot: 'Plot #{i}',
      tileNoOwner: 'No owner',
      tileBankOwned: 'Bank-owned',
      tileUndeveloped: 'Owned, undeveloped',
      tileShareholders: 'Shareholders',
      tileController: 'Controller',
      tileActingCeo: 'Acting CEO',
      tileHiredCeo: 'Hired CEO',
      tileLockNotice: 'Escrow build lock active through Step 2',
      tileOwnContractLockNotice: 'Your signed construction contract is locked through Step 2 (private until control changes)',
      tileOwnFreeShares: 'Your available shares',
      tileBookValue: 'Book value',
      tileBasePrice: 'Base price',
      tileAttraction: 'Attraction',
      tileLastProfit: 'Last settled profit',
      tilePendingOwn: 'Your pending order (private until settlement)',
      tilePendingBidPrimary: 'Pending sealed bid (Primary): {amt} (private)',
      tilePendingBidBackup: 'Pending sealed bid (Backup for #{primary}): {amt} (private)',
      tilePendingBidEscrow: 'Escrow held: {amt}',
      tileActionsTitle: 'Legal actions on this tile',
      tileDraftPlot: 'Draft Plot #{i} (${price})',
      tilePreviewBtn: 'Preview',
      tilePreviewTitle: 'Projected impact',
      tilePreviewLoading: 'Calculating forecast...',
      tilePreviewFailed: 'Forecast unavailable: {msg}',
      tileSubmitBuild: 'Submit construction',
      tileSubmitUpgrade: 'Submit upgrade',
      tileSubmitBid: 'Submit sealed bid',
      tileBidPrimaryLabel: 'Primary bid (min {min}, 1 AP)',
      tileBidBackupLabel: 'Optional backup tile',
      tileBidBackupNone: 'None',
      tileBidBackupAmtLabel: 'Backup bid (min {min})',
      tileBidEscrowNote: 'Escrow required: {escrow} · Free cash: {free}',
      tileBidErrInt: 'Enter a whole dollar integer (no decimals or symbols).',
      tileBidErrMin: 'Bid must be at least the configured minimum ({min}).',
      tileBidErrBackupInt: 'Backup bid must be a whole dollar integer.',
      tileBidErrBackupMin: 'Backup bid must be at least {min} on #{tile}.',
      tileBidErrSameTile: 'Backup tile must differ from the primary tile.',
      tileBidErrDupPrimary: 'You already have a pending sealed bid targeting #{tile} as primary this year.',
      tileBidErrDupBackup: 'You already have a pending sealed bid using #{tile} as backup this year.',
      tileBidErrNoAp: '0 AP remaining. Sealed bids require 1 AP.',
      tileBidErrCash: 'Escrow required ({escrow}) exceeds your free cash ({free}).',
      tileBidErrUnavail: 'This plot is no longer unowned; your typed price was kept for reference.',
      tileBidErrBackupUnavail: 'Selected backup tile #{tile} is no longer unowned. Choose None or another plot.',
      tileBidSubmitting: 'Submitting...',
      confirmBookList: 'List book value',
      confirmEffectiveCost: 'Effective cost',
      confirmApCost: '{cost} · 1 AP',
      previewOneTimeCost: 'One-time cost',
      previewProfitDelta: 'Operating profit Δ',
      previewNetBenefit: '1-year net benefit',
      previewFreeCash: 'Projected free cash',
      tileMaxLevel: 'Maximum level reached ({code}).',
      tileDemolishVote: 'Vote demolish',
      tileQuickTrade: 'Direct trade',
      tileQuickCoBuild: 'Conditional build',
      tileQuickDelegate: 'Hire / Manage CEO',
      tileQuickCovert: 'Security / Covert',
      tileNoActions: 'No direct tile action available in this stage.',
      tileBuiltJustNow: 'This plot was acquired this year. Construction opens next year.',
      tileAlreadyActed: 'A construction action was already resolved on this plot this year.',
      tileNotController: 'You are a minority shareholder without build authority. Acting CEO is {ceo}.',
      tileControllerLockedCeo: 'You are the Controller, but operational build authority is currently held by {ceo}.',
      tileNotOwnerBlocked: 'Controlled and managed by {ceo}. You do not have build authority on this tile.',
      settleRowConstruction: 'Construction',
      settleRowAuction: 'Sealed auctions',
      colYear: 'Year',
      colCycle: 'Cycle',
      colDistrict: 'District',
      colTile: 'Tile',
      colType: 'Type',
      colShares: 'Shares',
      colFree: 'Free',
      colBook: 'Book',
      colLastP: 'Last P',
      lobbyModeLabel: 'Table Mode',
      placeholderRoomCode: 'e.g. 7K4P9Q',
      placeholderName: 'Optional name',
      placeholderToken: 'Paste saved seat token',
      toastBotsActed: 'Bots executed {n} action(s)',
      toastAllReady: 'All human players are ready — click Advance to proceed!',
      toastJoinedRoom: 'Joined Room {code} as seat {seat}',
      toastExecutedStage: 'Advanced to {stage}',
      tileCornerInfo: 'Civic landmark corner. Cannot be owned or built.',
      tileHubInfo: 'District transit hub. Collects base fee & inter-district transport fees when active.',
      tilePendingBuildTag: 'Pending build: {type} L{lvl} (private)',
      bldgR: 'Residential (R)',
      bldgI: 'Industrial (I)',
      bldgC: 'Commercial (C)',
      bldgP: 'Park (P)',
      assetsTitle: 'Personal Assets & Finances',
      assetsTabOverview: 'Overview',
      assetsTabHoldings: 'Holdings & Profit',
      assetsTabPending: 'Pending Orders',
      assetsFormulaNote: 'Reconciled Net Worth = Total cash + Share Book holdings + P2P receivables − Bank & P2P debt.',
      assetsCashTitle: 'Cash & Holds',
      assetsHoldingsBook: 'Share holdings (Book)',
      assetsReceivables: 'P2P receivables',
      assetsP2PDebt: 'P2P debt',
      assetsBorrowLimit: 'Bank debt limit',
      assetsHeadroom: 'Borrowing headroom',
      assetsBankRate: 'Personal bank rate',
      assetsBaseRate: 'City base rate',
      assetsEstInterest: 'Est. annual interest',
      assetsRecessionNoBorrow: 'Recession active: voluntary bank borrowing suspended.',
      assetsNoHoldings: 'You do not hold shares or management rights on any tile yet.',
      assetsNoPending: 'No pending orders, bids, or open offers right now.',
      assetsInspectTile: 'Inspect on board',
      assetsFilterAll: 'All',
      assetsFilterShares: 'Shares held',
      assetsFilterControl: 'Controlled',
      assetsFilterManaged: 'Acting CEO',
      assetsRoleLabel: 'Role',
      assetsObjectiveLabel: 'Secret Objective',
      assetsNoRole: 'None / Disabled',
      assetsNoObjective: 'None / Not yet selected',
      assetsPendingBuild: 'Build {type} on #{tile}',
      assetsPendingUpgrade: 'Upgrade {type} on #{tile}',
      assetsPendingDemolish: 'Demolish #{tile}',
      assetsPendingBid: 'Sealed bid #{tile} ({amt})',
      assetsPendingBidWithBackup: 'Sealed bid #{tile} ({amt}) · Backup #{backup} ({backupAmt})',
      assetsPendingEscrow: 'Held escrow ({purpose})',
      assetsPendingTrade: 'Share trade #{tile} ({shares} sh)',
      assetsPendingCovert: 'Covert order ({kind})',
      assetsPendingCovertTile: '{kind} · #{tile}',
      assetsPendingCovertTarget: '{kind} · {target}',
      assetsEscrowBackedNote: 'Total held cash: {total} (backs pending orders above; no extra charge beyond listed commitments).',
      assetsEscrowOtherNote: 'Total held cash: {total} (includes {orders} backing pending orders above).',
      metricCash: 'Cash',
      metricLocked: 'Locked',
      metricFree: 'Free',
      metricDebtMax: 'Debt/Max',
      metricNetWorth: 'NetWorth',
      metricAutoFund: 'AutoFund',
      tileKindBuildable: 'Buildable',
      tileKindHub: 'Hub',
      tileKindCorner: 'Corner',
      tileBuildingVacant: 'Vacant',
      tileNoShareholders: 'No shareholders yet.',
      tileContractLockedBadge: 'Contract Locked',
      tileLockedPledged: 'locked/pledged',
      tileAntitrustLocked: 'antitrust locked',
      tileAcquiredPrefix: 'Acquired: Y{y}',
      stageShortYear0Draft: 'Year 0 · Land Draft (15s)',
      stageShortYear0Role: 'Year 0 · Role Draft (15s)',
      stageShortYear0Objective: 'Year 0 · Secret Objectives (20s)',
      stageShortPhase1Election: 'Phase 1 · Election (30s)',
      stageShortPhase1Decrees: 'Phase 1 · Decrees (30s)',
      stageShortPhase2Veto: 'Phase 2 · Veto (30s)',
      stageShortPhase2Liquidation: 'Phase 2 · Liquidation (90s)',
      stageShortPhase2Negotiation: 'Phase 2 · Negotiation (120s)',
      stageShortPhase3Complete: 'Phase 3 · Settled',
      stageShortGameOver: 'Game Over (Year 12)',
      drawerYearPrefix: 'Year {y}',
      drawerHeatShort: 'Heat',
      drawerNoFreeSharesOpt: 'No unrestricted shares',
      drawerNoEligibleTileOpt: 'No eligible tile',
      drawerNoFactoryOpt: 'No Factory',
      drawerNoStoreOpt: 'No Store',
      drawerNoOwnedPlotsOpt: 'No owned plots',
      drawerPrevUnavailTile: 'Previous tile unavailable; select a tile',
      drawerPrevBackupUnavail: 'Previous backup unavailable; select None or tile',
      drawerFactoryTile: 'Factory (I) Tile',
      drawerStoreTile: 'Store (C) Tile',
      drawerSupplyQty: 'Qty (u/yr)',
      drawerSupplyPrice: 'Annual Price ($)',
      drawerSupplyPenalty: 'Shortfall Pen ($/u)',
      drawerEndYear: 'End Year',
      drawerHiredCeo: 'Hired CEO',
      drawerMyTile: 'My Tile',
      drawerExpiresYear: 'Expires Year',
      drawerFixedSalary: 'Fixed Salary ($)',
      drawerProfitSharePct: 'Profit Share (%)',
      drawerSpendLimit: 'Spend Limit ($)',
      drawerBonusThresh: 'Bonus Threshold P',
      drawerBonusAmt: 'Bonus Amount ($)',
      drawerPayOnLoss: 'Pay salary on loss',
      drawerAgreementKind: 'Agreement',
      drawerRevShareOpt: 'Revenue Sharing',
      drawerWagerOpt: 'Wager',
      drawerPledgeOpt: 'Political Pledge',
      drawerTargetEndYear: 'Target / End Year',
      drawerWinDir: 'Win Direction',
      drawerVoteStance: 'Vote Stance',
      drawerCondTarget: 'Condition Target',
      drawerPledgeTarget: 'Target (Required Player ID or Decree Kind)',
      drawerNoActiveP2PLoans: 'My P2P Loans ({n}):',
      drawerLiqFloorTop: 'Floor: {floor} · Top Bid: {top}',
      drawerRequestFailedRetry: 'Request failed due to a connection or server error. Your draft was kept; try again.',
      previewCashDelta: 'Cash change',
      previewApLeft: 'AP left',
      previewDebtLimit: 'Debt / Max',
      previewTileProfitDelta: 'Tile profit Δ',
      previewOwnershipChanges: 'Ownership changes',
      previewCashInflowNote: 'Cash inflow of {amt} (sale proceeds or loan) is reported separately from 1-year operating profit and surrendered share Book value.',
      previewHypothetical: 'Hypothetical action',
      previewSubtitleBuild: '{action} {type} · #{tile}',
      previewSubtitleDemolish: '{action} · #{tile}',
      previewSubtitleBid: 'Sealed bid · #{tile} ({amt})',
      previewSubtitleBidBackup: 'Sealed bid · #{tile} ({amt}) · Backup #{backup} ({backupAmt})',
      previewSubtitleTrade: 'Direct trade · #{tile} ({shares} sh, {amt})',
      previewSubtitleAcceptTrade: 'Accept direct trade ({id})',
      previewSubtitleContract: 'Conditional build · {action} {type} on #{tile} ({amt})',
      previewSubtitleAcceptContract: 'Sign conditional build ({id})',
      drawerMetricHub: 'Hub revenue',
      drawerMetricP2P: 'P2P interest',
      drawerMetricCeo: 'CEO fees',
      drawerMetricLiq: 'Liquidation lots',
      drawerMetricIns: 'Insurance payouts',
      drawerMetricAudit: 'Audits won',
      drawerBreachedPledgesTitle: 'Publicly Disclosed Breached Political Pledges:',
      drawerSeatOpenTag: 'open',
      drawerBankDebtInfo: 'Debt: {debt} · MaxDebt: {max} · Remaining: {rem} · Credit Rule: {mode}',
      errPrimaryBidInt: 'Primary bid must be a positive whole integer.',
      errBackupBidInt: 'Backup tile and backup bid must be valid positive whole integers.',
      errBankAmtInt: 'Bank transaction amount must be a positive whole integer.',
      errAutoFundInt: 'Auto-Fund limit must be a non-negative whole integer.',
      errLiqBidInt: 'Liquidation bid must be a positive whole integer.',
      errTradeCounterparty: 'Select a valid counterparty for the direct share trade.',
      errTradeInvalid: 'Trade tile, share count, and cash price must be valid whole integers.',
      errTradeTileUnavail: 'Selected tile no longer has eligible shares for this seller; select another tile.',
      errTradeExceedsMax: 'Requested {req} shares exceeds {max} known free shares on #{tile}; adjust quantity before sending.',
      errContractCounterparty: 'Select a valid counterparty for conditional construction.',
      errContractInvalid: 'Contract tile and funder contribution must be valid whole integers.',
      errContractTileUnavail: 'Selected tile is no longer eligible for this builder; select another tile.',
      errContractExceedsCost: 'Funder contribution ({amt}) exceeds effective project cost ({cost}); reduce contribution before sending.',
      errCoApproveInvalid: 'Co-investment tile and max contribution must be valid whole integers.',
      errP2PCounterparty: 'Select a valid counterparty for the P2P loan.',
      errP2PRole: 'Select a valid P2P loan role.',
      errP2PPrincipal: 'P2P principal must be a positive whole integer.',
      errP2PRate: 'Annual interest rate must be a whole integer between 0 and 100.',
      errP2PMaturity: 'Maturity year must be a whole integer between {min} and {max}.',
      errP2PCollatTile: 'Selected collateral tile is invalid.',
      errP2PCollatShares: 'Enter a valid positive whole share count for the selected collateral tile.',
      errP2PCollatExceeds: 'Pledged shares ({req}) exceed available shares ({max}) on tile #{tile}.',
      errP2PRepayAmt: 'Repayment amount must be a positive whole integer.',
      errSupplyCounterparty: 'Select a valid counterparty for the supply contract.',
      errSupplyTiles: 'Select valid Factory and Store tiles for the supply contract.',
      errSupplyInts: 'Supply quantity, annual price, and shortfall penalty must be valid whole integers.',
      errYearRange: 'Year must be a whole integer between {min} and {max}.',
      errDelegationCeo: 'Select a valid hired CEO player.',
      errDelegationInts: 'All CEO delegation amounts, years, and percentages must be valid whole integers.',
      errDelegationTile: 'Select a valid tile you currently control before sending a CEO delegation offer.',
      errDelegationBonusThresh: 'Bonus amount > 0 requires a valid bonus threshold P.',
      errMiscCounterparty: 'Select a valid counterparty player.',
      errRevShareTile: 'Enter a valid whole integer tile index for revenue sharing.',
      errRevSharePct: 'Revenue share % must be a whole integer between 1 and 100.',
      errRevShareUpfront: 'Upfront payment must be a non-negative whole integer.',
      errWagerStake: 'Wager stake must be a positive whole integer.',
      errWagerDirection: 'Select a valid wager win direction.',
      errWagerThreshold: 'City revenue threshold must be a non-negative whole integer.',
      errWagerTileIdx: 'Specify a valid whole integer tile index in Condition Target.',
      errWagerProfitThresh: 'Specify a valid whole integer profit threshold.',
      errWagerMacro: 'Condition Target must be recovery, boom, overheat, or recession.',
      errWagerPlayer: 'Specify a valid player ID in Condition Target.',
      errWagerEvent: 'Specify a valid event ID in Condition Target.',
      errPledgeConsideration: 'Consideration must be a non-negative whole integer.',
      errPledgePenalty: 'Breach penalty must be a non-negative whole integer.',
      errPledgeStance: 'Select a valid vote stance.',
      errPledgeTargetPlayer: 'Specify a valid player ID in Target for this political commitment.',
      errPledgeTargetDecree: 'Specify subsidy, inspection, stimulus, or rate_adjustment in Target for this decree commitment.',
      errUnsupportedSubtype: 'Unsupported agreement option selected.',
      errChatRecipient: 'Select Public Table or a valid player recipient before sending.',
      errElectionCandidate: 'Select a valid eligible candidate before casting your ballot.',
      errElectionSpend: 'Campaign spend must be a non-negative whole integer.',
      errDecreeTarget: 'Select a valid district (Q1–Q4) or building type (R/I/C/P) target for this decree.',
      errDecreeAmount: 'Decree amount must be a positive whole integer.',
      errDecreeRateDir: 'Select +2pp or -2pp as the target for a rate adjustment decree.',
      errCovertTargetTile: 'Select a valid tile target before submitting this covert action.',
      errCovertTargetPlayer: 'Select a valid player defendant before filing antitrust.',
      toastBankBorrowed: 'Borrowed {amt}',
      toastBankRepaid: 'Repaid {amt}',
      toastInsuranceBought: 'Purchased recession insurance policy',
      toastAutoFundUpdated: 'Updated Auto-Fund Limit to {amt}',
      toastDraftedTile: 'Drafted Tile #{tile}',
      toastQueuedBuild: 'Queued {action} on #{tile}',
      toastSubmittedBid: 'Submitted sealed bid on #{tile}',
      toastCovertSubmitted: 'Submitted covert order: {kind}',
      toastBallotSubmitted: 'Submitted secret election ballot',
      toastDecreeIssued: 'Issued decree: {kind}',
      toastVoteRecorded: 'Vote recorded',
      toastTradeSent: 'Sent direct trade offer to {name}',
      toastTradeDone: 'Direct trade executed!',
      toastTradeRejected: 'Direct trade rejected',
      toastTradeCancelled: 'Direct trade cancelled',
      toastContractSent: 'Sent conditional construction offer to {name}',
      toastContractSigned: 'Conditional construction contract signed & locked through Step 2!',
      toastContractRejected: 'Conditional construction offer rejected',
      toastContractCancelled: 'Conditional construction offer cancelled',
      toastP2PSent: 'Sent P2P loan offer ({amt})',
      toastP2PUpdated: 'Updated P2P loan offer',
      toastP2PRepaid: 'Repaid {amt} on P2P loan',
      toastSupplySent: 'Sent priority supply contract offer',
      toastSupplyUpdated: 'Updated supply contract offer',
      toastDelegationSent: 'Sent CEO delegation offer for #{tile}',
      toastDelegationUpdated: 'Updated CEO delegation offer',
      toastDelegationTerminated: 'Terminated CEO delegation on #{tile}',
      toastRevShareSent: 'Sent revenue sharing offer',
      toastRevShareUpdated: 'Updated revenue sharing offer',
      toastWagerSent: 'Sent wager offer',
      toastWagerUpdated: 'Updated wager offer',
      toastPledgeSent: 'Sent political pledge offer',
      toastPledgeUpdated: 'Updated political pledge offer',
      toastCoApproved: 'Approved up to {amt} co-investment for {ceo}',
      toastMediaInspected: 'Media Mogul embezzlement inspection unlocked for current term',
      toastRetryPreserved: 'Submission did not complete; your draft is still open to retry.',
      marketTitle: 'City Market & Cycles',
      marketTabTrends: 'Trends',
      marketTabDistricts: 'Four Districts',
      marketTabCycle: 'Cycle & Modifiers',
      marketNoHistory: 'No settled years yet. Completed annual market data appears here after Year 1 settlement.',
      marketSeriesCity: 'City economic revenue',
      marketSeriesOwn: 'Your holdings income',
      marketSeriesHeat: 'Closing Heat',
      marketHeatLegend: 'Closing Heat (raw pre-reset Heat resets to 15 when reaching 90)',
      marketHeatResetBadge: 'Recession (raw {raw})',
      marketHeatRecessionTag: 'Recession',
      assetsLastSettlementTitle: 'Year {y} Personal Settlement Summary',
      assetsOpenMarketTrends: 'Open Market & History',
      tileDraftInvalidatedNote: 'Saved draft ({amt}) can no longer be submitted:',
      marketMayorLabel: 'Sitting Mayor: {name}',
      marketNoMayor: 'No sitting Mayor',
      marketBasisNote: 'City economic revenue measures total R/I/C output before inter-district spot/transport transfers; district post-fee receipts include spot and hub fee transfers.',
      marketDemandNa: 'N/A (no demand)',
      marketPurchasingPower: 'Purchasing power',
      marketLabor: 'Labor (supply / demand / fulfillment)',
      marketGoods: 'Goods (factory / store / fulfillment)',
      marketPostFee: 'District R/I/C post-fee',
      marketHubRev: 'Hub revenue',
      marketHubActive: 'Active',
      marketHubInactive: 'Inactive',
      marketCycleTitle: 'Current Economic Conditions',
      marketActiveEvent: 'Active annual event',
      marketNoEvent: 'No annual event active',
      marketActiveDecrees: 'Active decrees & modifiers',
      marketNoDecrees: 'No active policy modifiers this year.',
      marketZeroBase: 'Comparison base is $0',
      rulesTitle: 'Metropolis Syndicate Rulebook',
      rulesSearchPlaceholder: 'Search rules (e.g. auction, debt, CEO, Option A)...',
      rulesNoMatch: 'No chapters matched "{q}". Try another keyword.',
      rulesNextChapter: 'Next chapter',
      rulesPrevChapter: 'Previous chapter',
      rulesWalkthroughBadge: 'Beginner Example',
      rulesLiveClock: 'Live clock',
      rulesRevalidatedNotice: 'Game stage or tile authority changed while you were reading; available actions have been updated.',
      avatarTitle: 'Player Portrait',
      avatarPresetsTitle: 'Original Preset Portraits',
      avatarUploadTitle: 'Upload Local Image',
      avatarUploadHint: 'PNG, JPEG, or WebP · Max 2 MB & 4 MP before resize · Converted to a 128×128 square thumbnail with metadata stripped.',
      avatarDisclosure: 'Disclosure: Your chosen portrait is visible to everyone in this room during the session and cleared when removed or when the room closes. Portraits are kept outside game rules and replays.',
      avatarFitCrop: 'Center crop',
      avatarFitContain: 'Fit inside square',
      avatarSaveBtn: 'Save Portrait',
      avatarRemoveBtn: 'Remove (Use Monogram)',
      avatarSaved: 'Portrait updated.',
      avatarRemoved: 'Portrait removed; reverted to monogram.',
      avatarErrType: 'Unsupported image format. Choose a static PNG, JPEG, or WebP file.',
      avatarErrSize: 'File exceeds the 2 MB upload limit.',
      avatarErrPixels: 'Image exceeds 4 megapixels before resizing.',
      avatarErrAnimated: 'Animated images (GIF/APNG/animated WebP) are not supported.',
      avatarErrDecode: 'Image file could not be decoded or is corrupted.',
      avatarFilterLabel: 'Highlight holdings for:',
      avatarFilterClear: 'Clear highlight',
      curtainEyebrow: 'Hotseat Privacy Shield',
      curtainTitle: 'Pass Device to {name} ({id})',
      curtainBody: 'Private cash, bank debt, sealed bids, covert orders, bilateral offers, and direct messages are hidden until the seated player reveals their desk.',
      curtainReveal: 'Reveal Private Desk',
      curtainBack: 'Back to Lobby',
      guideYourDraft: 'Your turn to draft. Select an unowned plot in Q1 or Q2 (15s timeout picks automatically).',
      guideWaitDraft: '{name} is drafting land. You can inspect open plots while waiting.',
      guideYourRole: 'Your turn to pick an asymmetric role (reverse draft order, 15s timeout).',
      guideWaitRole: '{name} is picking a role.',
      guideYourObjective: 'Choose 1 of your 2 private secret objective cards (20s window).',
      guideWaitObjective: 'Objective locked. Waiting for other players to choose.',
      guideElection: 'Phase 1 Election open. Cast your secret ballot (optional campaign spend) or mark Ready.',
      guideDecreesMayor: 'You are the sitting Mayor. Issue Phase 1 decrees or mark Ready to open Phase 2.',
      guideDecreesWait: 'Mayor {name} is issuing Phase 1 decrees.',
      guideVeto: 'Veto window open (first 30s of Phase 2). Review Mayor decrees and vote.',
      guideLiquidation: 'Public liquidation auctions open (first 90s of Phase 2). Place bids on open lots.',
      guideNegotiation: 'Simultaneous negotiation ({ap} AP, {cash} free). Select a tile to build or bid, or open Actions.',
      guideNegotiationBuildOnly: 'Simultaneous negotiation ({ap} AP, {cash} free). Tap an eligible plot to build/upgrade, open Actions, or mark Ready.',
      guideNegotiationBidOnly: 'Simultaneous negotiation ({ap} AP, {cash} free). Tap an open plot to place a sealed bid, open Actions, or mark Ready.',
      guideNegotiationZeroAp: '0 AP remaining ({cash} free, {pending} pending). Use 0-AP Bank/Trades in Actions or mark Ready.',
      guideNegotiationFullBoard: 'No unowned plots or build upgrades left ({ap} AP, {cash} free). Use Trades/Bank/Covert in Actions or mark Ready.',
      guideNegotiationLowCash: '{ap} AP left, but {cash} free cannot cover a build or minimum bid. Use Bank/Trades in Actions or mark Ready.',
      guideNegotiationExpired: 'Phase 2 clock expired; orders are locked. Settle the year to proceed.',
      guideReadyWait: 'You are Ready. Waiting for {n} other human player(s) before {adv} unlocks.',
      guideReadyCanAdvance: 'All connected humans are Ready. Click {adv} to execute now.',
      guideSettled: 'Year {y} settled. {summary} Mark Ready or advance to Year {next}.',
      guideSettledWait: 'Year {y} settled ({summary}). You are Ready; waiting for {n} other player(s).',
      guideSettledCanNext: 'Year {y} settled ({summary}). All ready — click Next year for Year {next}.',
      guideSettledDetailsBtn: 'Settlement details',
      guideGameOver: 'Year 12 complete! {summary} Inspect full Legacy breakdown and verified replay.',
      guideFinalStandingsBtn: 'Final standings',
      settleItemProfit: 'Holdings {amt}',
      settleItemInterest: 'Bank interest -{amt}',
      settleItemTax: 'Wealth tax -{amt}',
      settleItemInsPayout: 'Insurance payout +{amt}',
      settleItemInsCancelled: '{n} insurance cancelled (+{amt} refund)',
      settleItemDebt: 'Debt {amt}',
      settleItemBuildsDone: '{n} build(s) done',
      settleItemBuildsCancelled: '{n} build(s) cancelled',
      settleItemAuctionsWon: '{n} auction(s) won',
      settleItemCh11: 'Chapter 11 restructuring',
      settleItemNoChange: 'Ending cash {cash}, Heat {heat}',
      guideFinalRankLine: 'Your finish: #{rank} · Legacy {legacy} (Cash {cash}, Prestige {prestige}).',
      menuPlotsCount: '{n} plots',
      menuReadyBadge: 'Ready',
      menuSwitchSeat: 'Switch',
      menuOn: 'ON',
      menuOff: 'OFF',
      colState: 'State',
      colOwnerCeo: 'Owner / CEO',
      colBase: 'Base',
      tileCivicShort: 'Civic',
      tileHubShort: 'Hub',
      year0RoleMeta: 'Year 0 · 15s',
      year0ObjMeta: 'Year 0 · 20s · Private',
      toastRoleSelected: 'Selected role: {name}',
      toastObjectiveSelected: 'Locked secret objective',
      toastBidSubmitted: 'Submitted sealed bid on #{tile} ({amt})',
      toastBuildSubmitted: 'Submitted {action} on #{tile}',
      toastOrderRejected: 'Order rejected: {msg}',
      finalModalTitle: 'Year 12 Final Legacy Standings',
      finalTieBreakNote: 'Tie-breaks: Legacy Score → Credit Score → Ending Cash → Prestige → Shared rank.',
      finalColRank: '#',
      finalColPlayer: 'Player',
      finalColLegacy: 'Legacy',
      finalColCash: 'Cash',
      finalColProp: 'Property',
      finalColRecv: 'Receivables',
      finalColDebt: 'Debt',
      finalColPrestige: 'Prestige',
      finalColCh11: 'Ch.11',
      finalColObj: 'Objective',
      finalColCredit: 'Credit',
      drawerTitle: 'Actions & Negotiations',
      drawerBankTitle: 'Central Bank (0 AP)',
      drawerBankRate: 'Rate: {rate}%',
      drawerBankBorrow: 'Borrow',
      drawerBankRepay: 'Repay',
      drawerBankRecession: 'Recession: Borrowing Blocked',
      drawerBankBan: 'Loan Ban ({y}y)',
      drawerInsTitle: 'Recession Insurance',
      drawerInsActive: '{n} Active',
      drawerInsDisabled: 'Disabled in table settings.',
      drawerInsClosed: 'Closed (H ≥ 85 or Recession)',
      drawerInsDesc: 'Current Premium: {prem} · Pays $500 on new recession trigger (valid 2 years).',
      drawerInsBuy: 'Buy 1 Policy {prem}',
      drawerPolTitle: 'City Politics & Decrees',
      drawerPolDisabled: 'Politics module disabled in table settings.',
      drawerPolMayor: 'Mayor: {name} ({id})',
      drawerPolVacant: 'Vacant',
      drawerElectionTitle: 'Year {y} Secret Election Ballot',
      drawerCandidate: 'Candidate',
      drawerCampaignSpend: 'Campaign Spend',
      drawerCastBallot: 'Cast Secret Ballot',
      drawerBallotSubmitted: 'Ballot Submitted',
      drawerDecreeConsole: 'Mayor Decree Console (Actual Budget: {budget})',
      drawerDecreeLabel: 'Decree',
      drawerDecreeTarget: 'Target / Dir',
      drawerDecreeAmount: 'Amount ($)',
      drawerIssueDecree: 'Issue Decree (0 AP)',
      drawerPendingVeto: 'Pending Veto:',
      drawerVoteVeto: 'Vote VETO',
      drawerVoteAllow: 'Allow',
      drawerNoConfTitle: 'No-Confidence Motion vs {name} ({id})',
      drawerVoteRemove: 'Vote Remove',
      drawerVoteKeep: 'Vote Keep',
      drawerAntitrustTitle: 'Antitrust Case vs {name} ({id})',
      drawerVoteForcedSale: 'Vote Forced Sale',
      drawerVoteAgainst: 'Vote Against',
      drawerCovertTitle: 'Covert Actions (1 AP)',
      drawerCovertDisabled: 'Disabled with politics module.',
      drawerCovertAction: 'Action',
      drawerCovertTarget: 'Target Tile / Defendant',
      drawerSubmitCovert: 'Submit Covert Order (1 AP)',
      drawerMediaInspect: 'Media Mogul: Inspect Embezzlement Log (0 AP)',
      drawerLogSnapshot: 'Authorized Log Snapshot:',
      drawerLogClean: 'No embezzlement recorded in current term as of inspection.',
      drawerDirectTradeTitle: 'Direct Share Trades',
      drawerDirectTradeTag: '0 AP · Private Bilateral',
      drawerCounterparty: 'Counterparty',
      drawerDirection: 'Direction',
      drawerISell: 'I Sell Shares',
      drawerIBuy: 'I Buy Shares',
      drawerShares: 'Shares',
      drawerCashPrice: 'Cash Price ($)',
      drawerPreviewTrade: 'Preview Trade Impact',
      drawerSendTrade: 'Send Trade Offer',
      drawerNoTrades: 'No direct share trade offers yet this year.',
      drawerCondBuildTitle: 'Conditional Construction Contracts',
      drawerCondBuildTag: 'Escrow + 1 AP Lock',
      drawerMyRole: 'My Role',
      drawerIBuild: 'I Build / They Fund',
      drawerIFund: 'I Fund / They Build',
      drawerBuilderTile: "Builder's Tile",
      drawerProject: 'Project',
      drawerFunderEscrow: 'Funder Escrow ($)',
      drawerPreviewContract: 'Preview Contract Impact',
      drawerSendContract: 'Send Contract Offer',
      drawerNoContracts: 'No conditional construction contracts yet this year.',
      drawerP2PTitle: 'Bilateral P2P Loans & Collateral',
      drawerP2PTag: '0 AP · Private',
      drawerILend: 'I Lend',
      drawerIBorrow: 'I Borrow',
      drawerPrincipal: 'Principal ($)',
      drawerRatePct: 'Rate (% / yr)',
      drawerMaturity: 'Maturity Year',
      drawerPledgedTile: 'Pledged Tile (Opt)',
      drawerPledgedShares: 'Pledged Shares',
      drawerNoneUnsecured: 'None (Unsecured)',
      drawerSendP2P: 'Send P2P Loan Offer',
      drawerNoP2P: 'No P2P loan offers this year.',
      drawerRepayPrincipal: 'Repay Principal',
      drawerAdvContractsTitle: 'Supply Chains, CEO Delegation & Agreements',
      drawerSupplySummary: 'Priority Supply Contract (Factory I → Store C)',
      drawerDelegationSummary: 'CEO Management Delegation',
      drawerMiscSummary: 'Revenue Sharing, Wagers & Political Pledges',
      drawerChatTitle: 'Negotiation Chat (Table & Private DMs)',
      drawerChatEmpty: 'No messages yet. Coordinate trades publicly or send private DMs.',
      drawerChatPublic: 'All Players (Public Table)',
      drawerChatDmPrefix: 'Private DM → {name} ({id})',
      drawerChatPlaceholder: 'Propose a deal or message...',
      drawerSendMsg: 'Send Message',
      drawerAccept: 'Accept',
      drawerAcceptExecute: 'Accept & Execute',
      drawerAcceptLoan: 'Accept Loan',
      drawerSignLock: 'Sign & Lock',
      drawerReject: 'Reject',
      drawerCancel: 'Cancel',
      drawerCancelOffer: 'Cancel Offer',
      drawerIncoming: 'INCOMING',
      drawerOutgoing: 'OUTGOING',
      drawerQueueTitle: 'My Private Active Queue ({id})',
      drawerQueueEmpty: 'No pending private orders or escrow holds.',
      drawerLedgerTitle: 'Sanitized Public Ledger',
      drawerLedgerEvents: '{n} events',
      drawerRoleObjTitle: 'Role, Secret Objective & Connections',
      drawerTileActionsTitle: 'Tile Actions (Phase 2)',
      drawerSealedAuctionNote: 'Sealed Auction (1 AP) · Min Bid: {min}',
      drawerPrimaryBid: 'Primary Bid (#{tile})',
      drawerBackupTile: 'Backup Tile (Optional)',
      drawerBackupBid: 'Backup Bid ($)',
      drawerSubmitBidBtn: 'Submit Bid (1 AP)',
      drawerConstructionNote: 'Construction Order (1 AP) · You are Acting CEO of #{tile}.',
      drawerBuildAction: 'Action',
      drawerBuildingType: 'Building Type',
      drawerBuildL1: 'Build Level 1',
      drawerUpgradeTo: 'Upgrade to {code} ({cost})',
      drawerDemolishOpt: 'Demolish (needs >50% vote)',
      drawerPreviewImpact: 'Preview Impact',
      drawerSubmitConstructionBtn: 'Submit Construction (1 AP)',
      drawerAutoFundTitle: 'Auto-Fund Limit & Co-Invest',
      drawerAutoFundLabel: 'Auto-Fund Limit ($)',
      drawerSaveLimit: 'Save Limit',
      drawerCoApproveSummary: 'Approve Single-Use Co-Investment Ceiling',
      drawerApproveCoBtn: 'Approve Co-Investment',
      drawerLiqTitle: 'Public Liquidation Auctions (90s)',
      drawerBidLot: 'Bid on Lot',
      drawerPreviewHeading: 'Impact Forecast',
      drawerCopyJson: 'Copy JSON',
      drawerDownloadJson: 'Download .json',
      drawerVerifyImport: 'Verify & Load Replay',
      drawerReplayMeta: 'Deterministic round-trip: {status} · {cmds} commands · {ledger} ledger entries',
      drawerVerifiedOk: 'VERIFIED OK',
      drawerVerifiedMismatch: 'MISMATCH',
      drawerDisconnectSelf: 'Disconnect My Seat',
      drawerSimDisconnect: 'Simulate Disconnect',
      drawerReconnectSeat: 'Reconnect Seat',
      drawerVoteYesDemolish: 'Vote YES Demolish',
      drawerVoteNoDemolish: 'Vote NO Demolish',
      drawerTerminateDelegation: 'Terminate',
      drawerSendSupply: 'Send Supply Offer',
      drawerSendDelegation: 'Send Delegation Offer',
      drawerSendAgreement: 'Send Agreement Offer',
      drawerTileHintPhase2: 'Select an unowned tile to bid, or a plot you manage (acquired before Year {y}) to build/upgrade. Use Trades & Contracts for bilateral deals.',
      drawerTilePhaseOnly: 'Tile actions are available during Phase 2 negotiation.',
      drawerBotSeatTitle: 'Bot Seat (Read-Only)',
      drawerBotSeatBody: 'Switch to a human seat to submit commands, or click Step bots.',
      drawerPaused: 'Table clock is paused. Resume when ready to continue.',
      guidePaused: 'Table clock is paused. Resume when ready to continue.',
      guideDisconnected: 'Your seat is disconnected. Reconnect to resume manual commands.',
      guideAdaptive: 'Adaptive takeover is managing your seat. Reconnect to take back manual control.',
      guideUrgentOffers: '{n} open bilateral offer(s) awaiting your decision',
      guideUrgentMotions: '{n} public vote(s) open (veto / antitrust / no-confidence)',
      guideUrgentLiq: '{n} public liquidation lot(s) open',
      noWebglBanner: 'WebGL 3D is unavailable on this device. Full interactive tile list mode is active — all gameplay features work normally.',
      cameraDragHint: 'Drag horizontally to rotate · Scroll/pinch to zoom · Tap any tile to inspect',
      replayTitleExport: 'Verified Replay · {id}',
      replayTitleImport: 'Import & Verify Replay JSON',
      replayMetaImport: 'Paste any Wave 01–09 ReplayBundle JSON to verify deterministically and inspect.',
      replayUnavailable: 'Full replay export unlocks at Year 12 game_over to protect live hidden bids and offers.',
      confirmBuildHint: 'Private until Phase 3 settlement. Rivals cannot see your pending build.',
      actionTabTile: 'Tile & Build',
      actionTabContracts: 'Trades & Contracts',
      actionTabFinance: 'Bank & Politics',
      actionTabLedger: 'Ledger & Scores',
    },
    vi: {
      appTitle: 'Metropolis Syndicate',
      appTagline: 'Bàn chiến lược xây dựng đô thị & đàm phán song phương cho 4–6 người chơi',
      lobbyCreateTitle: 'Tạo bàn mới',
      lobbyPracticeTitle: 'Luyện tập nhanh (1 người + 3 bot)',
      lobbyPracticeDesc: 'Khởi động ngay bàn mẫu Năm 0 đã kiểm chứng (seed wave08-playtest-01, bật Chính trị & Bảo hiểm, tắt Vai trò/Mục tiêu/Sự kiện).',
      lobbyPracticeBtn: 'Mở bàn luyện tập',
      lobbyJoinTitle: 'Vào phòng hoặc kết nối lại',
      lobbyLearnTitle: 'Làm quen trước khi chơi',
      lobbyStarterBtn: 'Hướng dẫn năm đầu tiên',
      lobbyRulebookBtn: 'Mở sách luật (14 chương)',
      lobbyImportBtn: 'Nạp tệp phát lại JSON',
      lobbyModeHotseat: 'Chơi chung máy (Hotseat)',
      lobbyModeMultiplayer: 'Phòng nhiều máy (mã phòng + mã ghế + đồng bộ trực tiếp)',
      lobbySeatCountLabel: 'Số người chơi',
      lobbySeatPlayers: '{n} người',
      lobbyLaunchBtn: 'Mở bàn {n} người',
      lobbyHostBtn: 'Tạo phòng nhiều máy ({n} người)',
      lobbyJoinBadge: 'Mã ghế · Đồng bộ trực tiếp',
      lobbyRoomCodeLabel: 'Mã phòng (hoặc mã bàn)',
      lobbyDisplayNameLabel: 'Tên hiển thị của bạn (ghế mới)',
      lobbyJoinBtn: 'Vào ghế trống',
      lobbyTokenLabel: 'Mã ghế để kết nối lại',
      lobbyReconnectBtn: 'Kết nối lại ghế',
      lobbySessionsTitle: 'Bàn đang mở',
      lobbyRefreshBtn: 'Làm mới',
      lobbyNoSessions: 'Chưa có bàn nào. Hãy mở bàn luyện tập hoặc tạo bàn mới.',
      lobbyRoomTitle: 'Phòng {code}',
      lobbyMpMeta: 'Năm {y} · {phase} · Đã nhận {claimed}/{total} ghế người chơi',
      lobbyJoinOpenSeats: 'Vào phòng ({n} ghế trống)',
      lobbyHotseatMeta: 'Năm {y} · {phase} · {n} người chơi',
      lobbyPrivacyTag: 'Màn che riêng tư',
      lobbySelectSeatAria: 'Chọn ghế người chơi',
      lobbyEditPortraitTitle: 'Đổi ảnh đại diện cho {id}',
      lobbyPlayerPlaceholder: 'Người chơi {n}',
      lobbyAdvancedSummary: 'Thiết lập chi tiết, mô-đun & hồ sơ',
      lobbySeedLabel: 'Seed xác định',
      lobbyPrivacyLabel: 'Màn che riêng tư Hotseat (ẩn bàn riêng khi đổi người chơi trên cùng máy)',
      lobbyCeoRuleLabel: 'Hợp đồng thuê CEO khi đổi người nắm quyền',
      lobbyCeoAuto: 'Phương án A · Tự động chấm dứt khi ownerCEO thay đổi (Wave 08)',
      lobbyCeoLegacy: 'Wave 07 cũ · Giữ nguyên hợp đồng thuê khi đổi chủ',
      lobbyCreditModeLabel: 'Chế độ kiểm tra tín dụng',
      lobbyCreditBothEnds: 'Kiểm tra hai đầu năm ≥ $400 (Mặc định)',
      lobbyCreditStartOnly: 'Chỉ kiểm tra nợ đầu năm ≥ $400 (Cơ bản)',
      lobbyAntitrustBasisLabel: 'Cơ sở doanh thu chống độc quyền',
      lobbyAntitrustPostFee: 'Doanh thu sau phí quận (Mặc định)',
      lobbyAntitrustPreFee: 'Doanh thu vận hành trước phí',
      lobbyAntitrustHubsLabel: 'Tính doanh thu Hub vào chống độc quyền',
      lobbyInsuranceLabel: 'Mô-đun bảo hiểm suy thoái',
      lobbyPoliticsLabel: 'Mô-đun chính trị, sắc lệnh & hành động kín',
      lobbyRolesLabel: 'Vai trò bất đối xứng (chọn ngược ở Năm 0)',
      lobbyObjectivesLabel: 'Mục tiêu bí mật (chọn 1 trong 2 thẻ)',
      lobbyEventsLabel: 'Sự kiện kinh tế hằng năm (xác suất 35%, 8 sự kiện)',
      lobbyHuman: 'Người',
      lobbyBot: 'Bot',
      lobbyAvatarBtn: 'Ảnh đại diện',
      lobbyOpenHotseat: 'Mở ghế',
      lobbyJoinMp: 'Vào phòng',
      lobbyRoomFull: 'Đã đủ người',
      hudRoomBadge: 'Phòng {code} · {sync}',
      toastHostedRoom: 'Đã tạo phòng {code} ở ghế {seat} — hãy chia sẻ mã phòng để người chơi khác tham gia.',
      toastStartedTable: 'Đã mở bàn {id} ({n} người chơi).',
      toastReconnectedRoom: 'Đã kết nối lại phòng {code} ở ghế {seat}.',
      toastTokenCopied: 'Đã sao chép mã ghế kết nối lại vào khay nhớ tạm.',
      toastTokenCopyUnavailable: 'Trình duyệt chưa cấp quyền khay nhớ tạm — hãy cấp quyền để sao chép mã ghế.',
      errCreateGameFailed: 'Không thể tạo bàn chơi. Vui lòng kiểm tra cấu hình ghế và thử lại.',
      errJoinCodeRequired: 'Vui lòng nhập mã phòng hoặc mã bàn ở trên, hoặc chọn phòng còn trống bên dưới để tham gia.',
      errJoinRoomFailed: 'Không thể vào phòng. Hãy làm mới danh sách bàn đang mở và thử lại.',
      errRejoinMissingBoth: 'Vui lòng nhập đủ mã phòng (hoặc mã bàn) và mã ghế đã lưu để kết nối lại.',
      errRejoinMissingCode: 'Vui lòng nhập mã phòng hoặc mã bàn ở trên để kết nối lại ghế của bạn.',
      errRejoinMissingToken: 'Vui lòng dán mã ghế đã lưu vào ô kết nối lại để khôi phục ghế của bạn.',
      errReconnectFailed: 'Không thể kết nối lại ghế. Hãy kiểm tra lại mã phòng và mã ghế đã lưu rồi thử lại.',
      errLobbyNetworkRetry: 'Không thể kết nối máy chủ. Hãy kiểm tra mạng và thử lại.',
      toastReplayCopied: 'Đã sao chép tệp phát lại JSON vào khay nhớ tạm.',
      toastReplayCopyManual: 'Hãy chọn toàn bộ và sao chép tệp JSON thủ công.',
      toastReplayImported: 'Đã nạp và xác minh tệp phát lại thành bàn {id}.',
      hudMenu: 'Menu',
      hudAssets: 'Tài sản',
      hudMarket: 'Thị trường',
      hudRules: 'Luật chơi',
      hudActions: 'Thao tác',
      hudCash: 'Tiền khả dụng',
      hudHeld: 'Tiền đang giữ',
      hudTotalCash: 'Tổng tiền mặt',
      hudAp: 'AP',
      hudApLong: 'Điểm hành động (AP)',
      hudReady: 'Sẵn sàng',
      hudReadyDone: 'Đã sẵn sàng ✓',
      hudCancelReady: 'Hủy sẵn sàng',
      hudSettleYear: 'Quyết toán năm',
      hudNextYear: 'Sang năm tiếp theo',
      hudStepBots: 'Chạy lượt bot',
      hudAdvance: 'Chuyển bước',
      hudPause: 'Tạm dừng',
      hudResume: 'Tiếp tục',
      hudPaused: 'Đang tạm dừng',
      hudCopyToken: 'Sao chép mã ghế',
      hudReplay: 'Phát lại',
      hudBackLobby: 'Rời về sảnh',
      hudTopView: 'Từ trên',
      hudView3D: 'Góc 3D',
      hudResetView: 'Mặc định',
      hudZoomIn: 'Phóng to',
      hudZoomOut: 'Thu nhỏ',
      hudRotateLeft: 'Xoay trái',
      hudRotateRight: 'Xoay phải',
      hudPauseMotion: 'Dừng chuyển động phố',
      hudResumeMotion: 'Bật chuyển động phố',
      hudOwnershipOverlay: 'Lớp sở hữu',
      hudShowAllPlots: 'Danh sách 32 ô',
      hudProfile: 'Ảnh đại diện & Hồ sơ',
      hudLanguage: 'Ngôn ngữ',
      hudSeats: 'Danh sách ghế & lọc sở hữu',
      hudHistory: 'Sổ hoạt động',
      hudClose: 'Đóng',
      hudBack: 'Quay lại',
      hudClock: 'Đồng hồ',
      hudLiveSse: 'Trực tiếp SSE',
      hudHttpSync: 'Đồng bộ HTTP',
      hudRoom: 'Phòng',
      hudHeat: 'Sức nóng thành phố',
      hudLegacy: 'Điểm Di sản',
      hudPrestige: 'Uy tín',
      hudCredit: 'Tín dụng',
      hudDebt: 'Nợ ngân hàng',
      hudNetWorth: 'Tài sản ròng',
      hudCityBudget: 'Ngân sách công bố (chưa kiểm toán)',
      hudActualBudget: 'Ngân sách thực tế',
      macroRecovery: 'Phục hồi',
      macroBoom: 'Tăng trưởng',
      macroOverheat: 'Quá nóng',
      macroRecession: 'Suy thoái',
      stageYear0Draft: 'Năm 0 · Chọn đất',
      stageYear0Role: 'Năm 0 · Chọn vai trò',
      stageYear0Objective: 'Năm 0 · Mục tiêu bí mật',
      stagePhase1Election: 'Năm {y} · Pha 1 Bầu cử',
      stagePhase1Decrees: 'Năm {y} · Pha 1 Sắc lệnh',
      stagePhase2Veto: 'Năm {y} · Pha 2 Phủ quyết',
      stagePhase2Liquidation: 'Năm {y} · Pha 2 Thanh lý',
      stagePhase2Negotiation: 'Năm {y} · Pha 2 Đàm phán',
      stagePhase3Complete: 'Năm {y} · Pha 3 Quyết toán',
      stageGameOver: 'Năm 12 · Tổng kết',
      tileCorner0: 'Tòa thị chính',
      tileCorner8: 'Ngân hàng Trung ương',
      tileCorner16: 'Tòa án',
      tileCorner24: 'Quảng trường Thành phố',
      tileHub: 'Ga trung chuyển {d}',
      tilePlot: 'Ô đất #{i}',
      tileNoOwner: 'Chưa có chủ',
      tileBankOwned: 'Ngân hàng nắm giữ',
      tileUndeveloped: 'Đã có chủ, chưa xây',
      tileShareholders: 'Cổ đông',
      tileController: 'Người nắm quyền',
      tileActingCeo: 'Người điều hành',
      tileHiredCeo: 'CEO được thuê',
      tileLockNotice: 'Đang khóa theo hợp đồng xây dựng đến hết Bước 2',
      tileOwnContractLockNotice: 'Hợp đồng xây dựng đã ký của bạn đang khóa đến hết Bước 2 (riêng tư cho tới khi đổi người nắm quyền)',
      tileOwnFreeShares: 'Cổ phần khả dụng của bạn',
      tileBookValue: 'Giá trị sổ sách (Book)',
      tileBasePrice: 'Giá đất gốc',
      tileAttraction: 'Điểm hấp dẫn',
      tileLastProfit: 'Lợi nhuận năm vừa quyết toán',
      tilePendingOwn: 'Lệnh đang chờ của bạn (riêng tư đến khi quyết toán)',
      tilePendingBidPrimary: 'Giá đấu kín đang chờ (Chính): {amt} (riêng tư)',
      tilePendingBidBackup: 'Giá đấu kín đang chờ (Dự phòng cho #{primary}): {amt} (riêng tư)',
      tilePendingBidEscrow: 'Tiền ký quỹ giữ: {amt}',
      tileActionsTitle: 'Thao tác hợp lệ tại ô này',
      tileDraftPlot: 'Chọn mua ô #{i} (${price})',
      tilePreviewBtn: 'Xem trước',
      tilePreviewTitle: 'Dự báo tác động',
      tilePreviewLoading: 'Đang tính dự báo...',
      tilePreviewFailed: 'Không thể xem trước: {msg}',
      tileSubmitBuild: 'Gửi lệnh xây',
      tileSubmitUpgrade: 'Gửi lệnh nâng cấp',
      tileSubmitBid: 'Gửi giá đấu kín',
      tileBidPrimaryLabel: 'Giá đấu chính (tối thiểu {min}, 1 AP)',
      tileBidBackupLabel: 'Ô dự phòng (tùy chọn)',
      tileBidBackupNone: 'Không chọn',
      tileBidBackupAmtLabel: 'Giá dự phòng (tối thiểu {min})',
      tileBidEscrowNote: 'Cần ký quỹ: {escrow} · Khả dụng: {free}',
      tileBidErrInt: 'Vui lòng nhập số tiền nguyên dương (không dùng số thập phân hoặc ký tự lạ).',
      tileBidErrMin: 'Giá đấu phải từ mức tối thiểu theo luật ({min}) trở lên.',
      tileBidErrBackupInt: 'Giá dự phòng phải là số tiền nguyên dương.',
      tileBidErrBackupMin: 'Giá dự phòng tại ô #{tile} phải từ {min} trở lên.',
      tileBidErrSameTile: 'Ô dự phòng phải khác ô đấu giá chính.',
      tileBidErrDupPrimary: 'Bạn đã có phiếu đấu kín đang chờ cho ô chính #{tile} trong năm nay.',
      tileBidErrDupBackup: 'Bạn đã dùng ô #{tile} làm ô dự phòng trong một phiếu khác năm nay.',
      tileBidErrNoAp: 'Bạn đã hết AP (0 AP). Đấu giá kín cần 1 AP.',
      tileBidErrCash: 'Tiền ký quỹ cần giữ ({escrow}) vượt quá tiền khả dụng ({free}).',
      tileBidErrUnavail: 'Ô này đã có chủ; mức giá bạn nhập vẫn được giữ lại để đối chiếu.',
      tileBidErrBackupUnavail: 'Ô dự phòng #{tile} đã không còn trống. Hãy bỏ chọn hoặc chọn ô khác.',
      tileBidSubmitting: 'Đang gửi...',
      confirmBookList: 'Giá trị sổ sách niêm yết',
      confirmEffectiveCost: 'Chi phí thực tế',
      confirmApCost: '{cost} · 1 AP',
      previewOneTimeCost: 'Chi phí một lần',
      previewProfitDelta: 'Chênh lệch lãi vận hành',
      previewNetBenefit: 'Lợi ích ròng 1 năm',
      previewFreeCash: 'Tiền khả dụng dự kiến',
      tileMaxLevel: 'Đã đạt cấp tối đa ({code}).',
      tileDemolishVote: 'Biểu quyết phá dỡ',
      tileQuickTrade: 'Giao dịch cổ phần',
      tileQuickCoBuild: 'Hợp đồng đồng xây',
      tileQuickDelegate: 'Thuê / Điều hành CEO',
      tileQuickCovert: 'Bảo mật / Kín',
      tileNoActions: 'Không có thao tác trực tiếp trên ô này ở giai đoạn hiện tại.',
      tileBuiltJustNow: 'Ô này vừa được mua trong năm nay. Bạn có thể xây từ năm sau.',
      tileAlreadyActed: 'Ô này đã xử lý một thao tác xây dựng trong năm nay.',
      tileNotController: 'Bạn là cổ đông thiểu số, không có quyền xây dựng. Người điều hành là {ceo}.',
      tileControllerLockedCeo: 'Bạn là Người nắm quyền, nhưng quyền điều hành xây dựng hiện thuộc về {ceo}.',
      tileNotOwnerBlocked: 'Ô này do {ceo} điều hành. Bạn không có quyền xây dựng trên ô này.',
      settleRowConstruction: 'Xây dựng',
      settleRowAuction: 'Đấu giá kín',
      colYear: 'Năm',
      colCycle: 'Chu kỳ',
      colDistrict: 'Quận',
      colTile: 'Ô đất',
      colType: 'Loại',
      colShares: 'Cổ phần',
      colFree: 'Khả dụng',
      colBook: 'Book',
      colLastP: 'Lãi gần nhất',
      lobbyModeLabel: 'Chế độ bàn',
      placeholderRoomCode: 'vd: 7K4P9Q',
      placeholderName: 'Tên tùy chọn',
      placeholderToken: 'Dán mã ghế đã lưu',
      toastBotsActed: 'Bot đã thực hiện {n} thao tác',
      toastAllReady: 'Mọi người chơi đã sẵn sàng — bấm Chuyển bước để tiếp tục!',
      toastJoinedRoom: 'Đã vào phòng {code} ở ghế {seat}',
      toastExecutedStage: 'Đã chuyển sang {stage}',
      tileCornerInfo: 'Công trình công cộng ở góc bàn. Không thể mua hoặc xây dựng.',
      tileHubInfo: 'Ga trung chuyển của quận. Thu phí nền và phí vận chuyển liên quận khi hoạt động.',
      tilePendingBuildTag: 'Đang chờ xây: {type} cấp {lvl} (riêng tư)',
      bldgR: 'Nhà ở (R)',
      bldgI: 'Công nghiệp (I)',
      bldgC: 'Thương mại (C)',
      bldgP: 'Công viên (P)',
      assetsTitle: 'Tài sản & Tài chính cá nhân',
      assetsTabOverview: 'Tổng quan',
      assetsTabHoldings: 'Đất & lãi',
      assetsTabPending: 'Lệnh chờ',
      assetsFormulaNote: 'Tài sản ròng đối chiếu = Tổng tiền mặt + Giá trị Book cổ phần + Khoản phải thu P2P − Nợ Ngân hàng & P2P.',
      assetsCashTitle: 'Tiền mặt & Ký quỹ',
      assetsHoldingsBook: 'Giá trị Book cổ phần',
      assetsReceivables: 'Khoản phải thu P2P',
      assetsP2PDebt: 'Nợ vay P2P',
      assetsBorrowLimit: 'Hạn mức vay Ngân hàng',
      assetsHeadroom: 'Dư địa vay thêm',
      assetsBankRate: 'Lãi suất riêng của bạn',
      assetsBaseRate: 'Lãi suất nền thành phố',
      assetsEstInterest: 'Lãi dự kiến cuối năm',
      assetsRecessionNoBorrow: 'Đang suy thoái: tạm ngừng vay Ngân hàng tự nguyện.',
      assetsNoHoldings: 'Bạn chưa nắm cổ phần hoặc quyền điều hành tại ô nào.',
      assetsNoPending: 'Hiện chưa có lệnh chờ, giá đấu hoặc đề nghị nào đang mở.',
      assetsInspectTile: 'Xem trên bản đồ',
      assetsFilterAll: 'Tất cả',
      assetsFilterShares: 'Có cổ phần',
      assetsFilterControl: 'Nắm quyền',
      assetsFilterManaged: 'Đang điều hành',
      assetsRoleLabel: 'Vai trò',
      assetsObjectiveLabel: 'Mục tiêu bí mật',
      assetsNoRole: 'Chưa chọn / Đang tắt',
      assetsNoObjective: 'Chưa chọn / Đang tắt',
      assetsPendingBuild: 'Xây {type} tại ô #{tile}',
      assetsPendingUpgrade: 'Nâng cấp {type} tại ô #{tile}',
      assetsPendingDemolish: 'Phá dỡ ô #{tile}',
      assetsPendingBid: 'Đấu giá kín ô #{tile} ({amt})',
      assetsPendingBidWithBackup: 'Đấu giá kín ô #{tile} ({amt}) · Dự phòng #{backup} ({backupAmt})',
      assetsPendingEscrow: 'Tiền ký quỹ ({purpose})',
      assetsPendingTrade: 'Giao dịch cổ phần ô #{tile} ({shares} CP)',
      assetsPendingCovert: 'Hành động kín ({kind})',
      assetsPendingCovertTile: '{kind} · #{tile}',
      assetsPendingCovertTarget: '{kind} · {target}',
      assetsEscrowBackedNote: 'Tổng tiền đang giữ: {total} (ký quỹ bảo đảm cho các lệnh chờ ở trên, không thu thêm ngoài số tiền đã ghi).',
      assetsEscrowOtherNote: 'Tổng tiền đang giữ: {total} (gồm {orders} ký quỹ cho các lệnh chờ ở trên).',
      metricCash: 'Tiền mặt',
      metricLocked: 'Đang giữ',
      metricFree: 'Khả dụng',
      metricDebtMax: 'Nợ/Hạn mức',
      metricNetWorth: 'Tài sản ròng',
      metricAutoFund: 'Tự góp vốn',
      tileKindBuildable: 'Đất xây được',
      tileKindHub: 'Ga trung chuyển',
      tileKindCorner: 'Góc công cộng',
      tileBuildingVacant: 'Đất trống',
      tileNoShareholders: 'Chưa có cổ đông.',
      tileContractLockedBadge: 'Đang khóa hợp đồng',
      tileLockedPledged: 'đang khóa/thế chấp',
      tileAntitrustLocked: 'khóa chống độc quyền',
      tileAcquiredPrefix: 'Mua năm: Y{y}',
      stageShortYear0Draft: 'Năm 0 · Chọn đất (15g)',
      stageShortYear0Role: 'Năm 0 · Chọn vai trò (15g)',
      stageShortYear0Objective: 'Năm 0 · Mục tiêu bí mật (20g)',
      stageShortPhase1Election: 'Pha 1 · Bầu cử (30g)',
      stageShortPhase1Decrees: 'Pha 1 · Sắc lệnh (30g)',
      stageShortPhase2Veto: 'Pha 2 · Phủ quyết (30g)',
      stageShortPhase2Liquidation: 'Pha 2 · Thanh lý (90g)',
      stageShortPhase2Negotiation: 'Pha 2 · Đàm phán (120g)',
      stageShortPhase3Complete: 'Pha 3 · Đã quyết toán',
      stageShortGameOver: 'Kết thúc (Năm 12)',
      drawerYearPrefix: 'Năm {y}',
      drawerHeatShort: 'Sức nóng',
      drawerNoFreeSharesOpt: 'Không có cổ phần khả dụng',
      drawerNoEligibleTileOpt: 'Không có ô đủ điều kiện',
      drawerNoFactoryOpt: 'Chưa có Nhà máy (I)',
      drawerNoStoreOpt: 'Chưa có Cửa hàng (C)',
      drawerNoOwnedPlotsOpt: 'Chưa có ô sở hữu',
      drawerPrevUnavailTile: 'Ô trước không còn hợp lệ; hãy chọn ô khác',
      drawerPrevBackupUnavail: 'Ô dự phòng trước không còn trống; hãy bỏ chọn hoặc chọn ô khác',
      drawerFactoryTile: 'Ô Nhà máy (I)',
      drawerStoreTile: 'Ô Cửa hàng (C)',
      drawerSupplyQty: 'Sản lượng (đv/năm)',
      drawerSupplyPrice: 'Giá hằng năm ($)',
      drawerSupplyPenalty: 'Phạt thiếu hàng ($/đv)',
      drawerEndYear: 'Năm kết thúc',
      drawerHiredCeo: 'CEO được thuê',
      drawerMyTile: 'Ô đất của tôi',
      drawerExpiresYear: 'Năm hết hạn',
      drawerFixedSalary: 'Lương cố định ($)',
      drawerProfitSharePct: 'Chia lợi nhuận (%)',
      drawerSpendLimit: 'Hạn mức chi ($)',
      drawerBonusThresh: 'Ngưỡng thưởng P',
      drawerBonusAmt: 'Tiền thưởng ($)',
      drawerPayOnLoss: 'Trả lương cả khi lỗ',
      drawerAgreementKind: 'Loại thỏa thuận',
      drawerRevShareOpt: 'Chia sẻ doanh thu',
      drawerWagerOpt: 'Đặt cược',
      drawerPledgeOpt: 'Cam kết chính trị',
      drawerTargetEndYear: 'Năm mục tiêu / kết thúc',
      drawerWinDir: 'Chiều thắng cược',
      drawerVoteStance: 'Lập trường biểu quyết',
      drawerCondTarget: 'Mục tiêu điều kiện',
      drawerPledgeTarget: 'Mục tiêu (Bắt buộc nhập mã người chơi hoặc loại sắc lệnh)',
      drawerNoActiveP2PLoans: 'Khoản vay P2P của tôi ({n}):',
      drawerLiqFloorTop: 'Giá sàn: {floor} · Giá cao nhất: {top}',
      drawerRequestFailedRetry: 'Gửi lệnh thất bại do lỗi mạng hoặc máy chủ. Bản nháp vẫn được giữ để bạn thử lại.',
      previewCashDelta: 'Thay đổi tiền mặt',
      previewApLeft: 'AP còn lại',
      previewDebtLimit: 'Nợ / Hạn mức',
      previewTileProfitDelta: 'Chênh lệch lãi từng ô',
      previewOwnershipChanges: 'Thay đổi sở hữu',
      previewCashInflowNote: 'Dòng tiền vào {amt} (từ bán cổ phần hoặc vay) được tính tách biệt với lợi nhuận vận hành 1 năm và giá trị Book của cổ phần chuyển nhượng.',
      previewHypothetical: 'Thao tác dự kiến',
      previewSubtitleBuild: '{action} {type} · #{tile}',
      previewSubtitleDemolish: '{action} · #{tile}',
      previewSubtitleBid: 'Đấu giá kín · #{tile} ({amt})',
      previewSubtitleBidBackup: 'Đấu giá kín · #{tile} ({amt}) · Dự phòng #{backup} ({backupAmt})',
      previewSubtitleTrade: 'Giao dịch cổ phần · #{tile} ({shares} CP, {amt})',
      previewSubtitleAcceptTrade: 'Chấp nhận giao dịch ({id})',
      previewSubtitleContract: 'Hợp đồng đồng xây · {action} {type} tại #{tile} ({amt})',
      previewSubtitleAcceptContract: 'Ký hợp đồng đồng xây ({id})',
      drawerMetricHub: 'Doanh thu Hub',
      drawerMetricP2P: 'Lãi P2P',
      drawerMetricCeo: 'Phí CEO',
      drawerMetricLiq: 'Lô thanh lý',
      drawerMetricIns: 'Chi trả bảo hiểm',
      drawerMetricAudit: 'Kiểm toán thành công',
      drawerBreachedPledgesTitle: 'Cam kết chính trị vi phạm đã công bố:',
      drawerSeatOpenTag: 'còn trống',
      drawerBankDebtInfo: 'Nợ: {debt} · Hạn mức: {max} · Còn vay được: {rem} · Luật tín dụng: {mode}',
      errPrimaryBidInt: 'Giá đấu chính phải là số tiền nguyên dương (không dùng số thập phân).',
      errBackupBidInt: 'Ô dự phòng và giá dự phòng phải là số nguyên dương hợp lệ.',
      errBankAmtInt: 'Số tiền giao dịch ngân hàng phải là số nguyên dương.',
      errAutoFundInt: 'Hạn mức tự góp vốn phải là số nguyên không âm.',
      errLiqBidInt: 'Giá đấu thanh lý phải là số nguyên dương.',
      errTradeCounterparty: 'Vui lòng chọn đối tác hợp lệ cho giao dịch cổ phần.',
      errTradeInvalid: 'Ô đất, số cổ phần và giá giao dịch phải là số nguyên hợp lệ.',
      errTradeTileUnavail: 'Ô đất đã chọn không còn cổ phần khả dụng cho bên bán; hãy chọn ô khác.',
      errTradeExceedsMax: 'Số cổ phần yêu cầu ({req}) vượt quá {max} cổ phần khả dụng tại ô #{tile}; hãy điều chỉnh lại trước khi gửi.',
      errContractCounterparty: 'Vui lòng chọn đối tác hợp lệ cho hợp đồng đồng xây.',
      errContractInvalid: 'Ô hợp đồng và mức góp vốn phải là số nguyên hợp lệ.',
      errContractTileUnavail: 'Ô đất đã chọn không còn đủ điều kiện xây dựng cho bên xây; hãy chọn ô khác.',
      errContractExceedsCost: 'Tiền góp vốn ({amt}) vượt quá chi phí thực tế ({cost}); hãy giảm mức góp trước khi gửi.',
      errCoApproveInvalid: 'Ô đất và mức đồng góp vốn tối đa phải là số nguyên hợp lệ.',
      errP2PCounterparty: 'Vui lòng chọn đối tác hợp lệ cho khoản vay P2P.',
      errP2PRole: 'Vui lòng chọn vai trò cho vay hoặc đi vay hợp lệ.',
      errP2PPrincipal: 'Tiền gốc vay P2P phải là số nguyên dương.',
      errP2PRate: 'Lãi suất năm phải là số nguyên từ 0 đến 100.',
      errP2PMaturity: 'Năm đáo hạn phải là số nguyên từ {min} đến {max}.',
      errP2PCollatTile: 'Ô thế chấp đã chọn không hợp lệ.',
      errP2PCollatShares: 'Nhập số cổ phần thế chấp nguyên dương hợp lệ cho ô đã chọn.',
      errP2PCollatExceeds: 'Số cổ phần thế chấp ({req}) vượt quá cổ phần khả dụng ({max}) tại ô #{tile}.',
      errP2PRepayAmt: 'Số tiền trả nợ gốc phải là số nguyên dương.',
      errSupplyCounterparty: 'Vui lòng chọn đối tác hợp lệ cho hợp đồng cung ứng.',
      errSupplyTiles: 'Vui lòng chọn ô Nhà máy (I) và Cửa hàng (C) hợp lệ.',
      errSupplyInts: 'Sản lượng, giá hằng năm và mức phạt thiếu hàng phải là số nguyên hợp lệ.',
      errYearRange: 'Năm phải là số nguyên từ {min} đến {max}.',
      errDelegationCeo: 'Vui lòng chọn người chơi được thuê làm CEO hợp lệ.',
      errDelegationInts: 'Các khoản tiền, năm và tỷ lệ phần trăm ủy quyền CEO phải là số nguyên hợp lệ.',
      errDelegationTile: 'Vui lòng chọn ô đất bạn đang nắm quyền trước khi gửi đề nghị ủy quyền CEO.',
      errDelegationBonusThresh: 'Tiền thưởng > 0 yêu cầu nhập ngưỡng lợi nhuận P hợp lệ.',
      errMiscCounterparty: 'Vui lòng chọn đối tác hợp lệ.',
      errRevShareTile: 'Nhập số hiệu ô đất nguyên hợp lệ cho thỏa thuận chia sẻ doanh thu.',
      errRevSharePct: 'Tỷ lệ chia doanh thu (%) phải là số nguyên từ 1 đến 100.',
      errRevShareUpfront: 'Khoản trả trước phải là số nguyên không âm.',
      errWagerStake: 'Tiền cược phải là số nguyên dương.',
      errWagerDirection: 'Vui lòng chọn chiều thắng cược hợp lệ.',
      errWagerThreshold: 'Ngưỡng doanh thu thành phố phải là số nguyên không âm.',
      errWagerTileIdx: 'Vui lòng nhập số hiệu ô đất nguyên hợp lệ ở ô Mục tiêu điều kiện.',
      errWagerProfitThresh: 'Vui lòng nhập ngưỡng lợi nhuận nguyên hợp lệ.',
      errWagerMacro: 'Mục tiêu chu kỳ phải là recovery, boom, overheat hoặc recession.',
      errWagerPlayer: 'Vui lòng nhập mã người chơi hợp lệ ở ô Mục tiêu điều kiện.',
      errWagerEvent: 'Vui lòng nhập mã sự kiện hợp lệ ở ô Mục tiêu điều kiện.',
      errPledgeConsideration: 'Tiền thù lao cam kết phải là số nguyên không âm.',
      errPledgePenalty: 'Tiền phạt vi phạm phải là số nguyên không âm.',
      errPledgeStance: 'Vui lòng chọn lập trường biểu quyết hợp lệ.',
      errPledgeTargetPlayer: 'Vui lòng nhập mã người chơi hợp lệ vào ô Mục tiêu cho cam kết chính trị này.',
      errPledgeTargetDecree: 'Vui lòng nhập subsidy, inspection, stimulus hoặc rate_adjustment vào ô Mục tiêu sắc lệnh.',
      errUnsupportedSubtype: 'Lựa chọn điều khoản thỏa thuận không được hỗ trợ.',
      errChatRecipient: 'Vui lòng chọn Kênh công khai hoặc người nhận hợp lệ trước khi gửi.',
      errElectionCandidate: 'Vui lòng chọn ứng viên đủ điều kiện trước khi bỏ phiếu.',
      errElectionSpend: 'Chi phí vận động phải là số nguyên không âm.',
      errDecreeTarget: 'Vui lòng chọn quận (Q1–Q4) hoặc loại công trình (R/I/C/P) hợp lệ cho sắc lệnh này.',
      errDecreeAmount: 'Số tiền sắc lệnh phải là số nguyên dương.',
      errDecreeRateDir: 'Vui lòng chọn +2pp hoặc -2pp cho sắc lệnh điều chỉnh lãi suất.',
      errCovertTargetTile: 'Vui lòng chọn ô đất mục tiêu hợp lệ trước khi gửi hành động kín.',
      errCovertTargetPlayer: 'Vui lòng chọn bị đơn hợp lệ trước khi nộp đơn chống độc quyền.',
      toastBankBorrowed: 'Đã vay Ngân hàng {amt}',
      toastBankRepaid: 'Đã trả nợ Ngân hàng {amt}',
      toastInsuranceBought: 'Đã mua 1 hợp đồng bảo hiểm suy thoái',
      toastAutoFundUpdated: 'Đã cập nhật hạn mức tự góp vốn thành {amt}',
      toastDraftedTile: 'Đã chọn mua ô #{tile}',
      toastQueuedBuild: 'Đã xếp hàng lệnh {action} tại ô #{tile}',
      toastSubmittedBid: 'Đã gửi giá đấu kín cho ô #{tile}',
      toastCovertSubmitted: 'Đã gửi hành động kín: {kind}',
      toastBallotSubmitted: 'Đã gửi phiếu bầu cử kín',
      toastDecreeIssued: 'Đã ban hành sắc lệnh: {kind}',
      toastVoteRecorded: 'Đã ghi nhận phiếu biểu quyết',
      toastTradeSent: 'Đã gửi đề nghị giao dịch tới {name}',
      toastTradeDone: 'Đã hoàn tất giao dịch cổ phần trực tiếp!',
      toastTradeRejected: 'Đã từ chối đề nghị giao dịch',
      toastTradeCancelled: 'Đã hủy đề nghị giao dịch',
      toastContractSent: 'Đã gửi đề nghị hợp đồng đồng xây tới {name}',
      toastContractSigned: 'Đã ký và khóa hợp đồng đồng xây đến hết Bước 2!',
      toastContractRejected: 'Đã từ chối đề nghị hợp đồng đồng xây',
      toastContractCancelled: 'Đã hủy đề nghị hợp đồng đồng xây',
      toastP2PSent: 'Đã gửi đề nghị vay P2P ({amt})',
      toastP2PUpdated: 'Đã cập nhật đề nghị vay P2P',
      toastP2PRepaid: 'Đã trả {amt} nợ gốc P2P',
      toastSupplySent: 'Đã gửi đề nghị hợp đồng cung ứng ưu tiên',
      toastSupplyUpdated: 'Đã cập nhật đề nghị hợp đồng cung ứng',
      toastDelegationSent: 'Đã gửi đề nghị ủy quyền CEO cho ô #{tile}',
      toastDelegationUpdated: 'Đã cập nhật đề nghị ủy quyền CEO',
      toastDelegationTerminated: 'Đã chấm dứt ủy quyền CEO tại ô #{tile}',
      toastRevShareSent: 'Đã gửi đề nghị chia sẻ doanh thu',
      toastRevShareUpdated: 'Đã cập nhật đề nghị chia sẻ doanh thu',
      toastWagerSent: 'Đã gửi đề nghị đặt cược',
      toastWagerUpdated: 'Đã cập nhật đề nghị đặt cược',
      toastPledgeSent: 'Đã gửi đề nghị cam kết chính trị',
      toastPledgeUpdated: 'Đã cập nhật đề nghị cam kết chính trị',
      toastCoApproved: 'Đã phê duyệt hạn mức đồng đầu tư {amt} cho {ceo}',
      toastMediaInspected: 'Đã mở khóa nhật ký tham ô của Truyền thông cho nhiệm kỳ hiện tại',
      toastRetryPreserved: 'Lệnh chưa hoàn tất; bản nháp của bạn vẫn mở để gửi lại.',
      marketTitle: 'Thị trường & Chu kỳ',
      marketTabTrends: 'Diễn biến',
      marketTabDistricts: 'Bốn quận',
      marketTabCycle: 'Chu kỳ',
      marketNoHistory: 'Chưa có năm nào hoàn tất quyết toán. Dữ liệu lịch sử sẽ xuất hiện sau khi quyết toán Năm 1.',
      marketSeriesCity: 'Doanh thu kinh tế toàn thành phố',
      marketSeriesOwn: 'Thu nhập tài sản của bạn',
      marketSeriesHeat: 'Sức nóng cuối năm (Heat)',
      marketHeatLegend: 'Sức nóng cuối năm (khi đạt 90, Sức nóng đặt lại về 15 và kích hoạt Suy thoái)',
      marketHeatResetBadge: 'Suy thoái (trước đặt lại {raw})',
      marketHeatRecessionTag: 'Suy thoái',
      assetsLastSettlementTitle: 'Tóm tắt quyết toán cá nhân · Năm {y}',
      assetsOpenMarketTrends: 'Mở Thị trường & Lịch sử',
      tileDraftInvalidatedNote: 'Bản nháp đã nhập ({amt}) không thể gửi nữa:',
      marketMayorLabel: 'Thị trưởng đương nhiệm: {name}',
      marketNoMayor: 'Chưa có Thị trưởng đương nhiệm',
      marketBasisNote: 'Doanh thu kinh tế toàn thành phố tính sản lượng R/I/C trước phí luân chuyển nội bộ; doanh thu sau phí từng quận phản ánh dòng tiền sau phí spot và vận chuyển qua Hub.',
      marketDemandNa: 'Không áp dụng (chưa có nhu cầu)',
      marketPurchasingPower: 'Sức mua quận',
      marketLabor: 'Lao động (cung / cầu / đáp ứng)',
      marketGoods: 'Hàng hóa (nhà máy / cửa hàng / đáp ứng)',
      marketPostFee: 'Doanh thu sau phí R/I/C quận',
      marketHubRev: 'Doanh thu Hub',
      marketHubActive: 'Đang hoạt động',
      marketHubInactive: 'Chưa kích hoạt',
      marketCycleTitle: 'Điều kiện kinh tế hiện tại',
      marketActiveEvent: 'Sự kiện năm đang hiệu lực',
      marketNoEvent: 'Năm nay không có sự kiện kinh tế',
      marketActiveDecrees: 'Sắc lệnh & điều chỉnh đang hiệu lực',
      marketNoDecrees: 'Năm nay không có sắc lệnh điều chỉnh.',
      marketZeroBase: 'Mốc so sánh bằng $0',
      rulesTitle: 'Sách luật Metropolis Syndicate',
      rulesSearchPlaceholder: 'Tìm nhanh (vd: dau gia, no, CEO, Phuong an A)...',
      rulesNoMatch: 'Không tìm thấy chương nào khớp “{q}”. Hãy thử từ khóa khác.',
      rulesNextChapter: 'Chương tiếp theo',
      rulesPrevChapter: 'Chương trước',
      rulesWalkthroughBadge: 'Ví dụ cho người mới',
      rulesLiveClock: 'Đồng hồ bàn',
      rulesRevalidatedNotice: 'Giai đoạn hoặc quyền sở hữu đã thay đổi trong lúc bạn đọc luật; các thao tác hợp lệ đã được cập nhật.',
      avatarTitle: 'Ảnh đại diện người chơi',
      avatarPresetsTitle: 'Nhân vật có sẵn',
      avatarUploadTitle: 'Tải ảnh từ máy',
      avatarUploadHint: 'PNG, JPEG hoặc WebP · Tối đa 2 MB và 4 megapixel trước khi thu gọn · Chuẩn hóa thành ảnh vuông 128×128 và xóa toàn bộ siêu dữ liệu.',
      avatarDisclosure: 'Thông báo hiển thị: Ảnh đại diện của bạn hiển thị cho mọi người trong phòng này và sẽ bị xóa khi bạn gỡ ảnh hoặc đóng phòng. Ảnh chỉ dùng cho giao diện, không ảnh hưởng luật chơi hay tệp phát lại.',
      avatarFitCrop: 'Cắt vuông ở giữa',
      avatarFitContain: 'Vừa khung vuông',
      avatarSaveBtn: 'Lưu ảnh đại diện',
      avatarRemoveBtn: 'Gỡ ảnh (dùng chữ cái)',
      avatarSaved: 'Đã cập nhật ảnh đại diện.',
      avatarRemoved: 'Đã gỡ ảnh và quay về chữ viết tắt.',
      avatarErrType: 'Định dạng không hỗ trợ. Chỉ chấp nhận ảnh tĩnh PNG, JPEG hoặc WebP.',
      avatarErrSize: 'Tệp vượt quá giới hạn tải lên 2 MB.',
      avatarErrPixels: 'Ảnh vượt quá 4 megapixel trước khi thu gọn.',
      avatarErrAnimated: 'Không hỗ trợ ảnh động (GIF, APNG hoặc WebP động).',
      avatarErrDecode: 'Không thể đọc tệp ảnh hoặc tệp bị hỏng.',
      avatarFilterLabel: 'Làm nổi bật tài sản của:',
      avatarFilterClear: 'Bỏ lọc nổi bật',
      curtainEyebrow: 'Màn che riêng tư Hotseat',
      curtainTitle: 'Chuyển máy cho {name} ({id})',
      curtainBody: 'Tiền mặt riêng, nợ ngân hàng, giá đấu kín, hành động kín, đề nghị song phương và tin nhắn riêng được ẩn cho tới khi người chơi mở bàn của mình.',
      curtainReveal: 'Mở bàn riêng của tôi',
      curtainBack: 'Quay về sảnh',
      guideYourDraft: 'Đến lượt bạn chọn đất. Chọn một ô chưa có chủ ở Q1 hoặc Q2 (hết 15 giây hệ thống tự chọn).',
      guideWaitDraft: '{name} đang chọn đất. Bạn có thể xem trước các ô còn trống.',
      guideYourRole: 'Đến lượt bạn chọn một vai trò còn trống (thứ tự ngược, giới hạn 15 giây).',
      guideWaitRole: '{name} đang chọn vai trò.',
      guideYourObjective: 'Giữ một trong hai thẻ mục tiêu bí mật của riêng bạn (giới hạn 20 giây).',
      guideWaitObjective: 'Bạn đã chọn mục tiêu bí mật. Đang chờ người chơi khác.',
      guideElection: 'Pha 1 Bầu cử đang mở. Gửi phiếu bầu kín (có thể kèm chi phí vận động) hoặc bấm Sẵn sàng.',
      guideDecreesMayor: 'Bạn là Thị trưởng đương nhiệm. Ban hành sắc lệnh Pha 1 hoặc bấm Sẵn sàng để mở Pha 2.',
      guideDecreesWait: 'Thị trưởng {name} đang ban hành sắc lệnh Pha 1.',
      guideVeto: 'Cửa sổ phủ quyết đang mở (30 giây đầu Pha 2). Xem sắc lệnh và bỏ phiếu.',
      guideLiquidation: 'Đấu giá thanh lý công khai đang mở (90 giây đầu Pha 2). Đặt giá cho các lô đang mở.',
      guideNegotiation: 'Mọi người cùng đàm phán ({ap} AP, {cash} khả dụng). Chạm ô hợp lệ để xây hoặc đấu giá kín, mở Thao tác, hoặc bấm Sẵn sàng.',
      guideNegotiationBuildOnly: 'Mọi người cùng đàm phán ({ap} AP, {cash} khả dụng). Chạm ô bạn điều hành để xây/nâng cấp, mở Thao tác, hoặc bấm Sẵn sàng.',
      guideNegotiationBidOnly: 'Mọi người cùng đàm phán ({ap} AP, {cash} khả dụng). Chạm ô đất trống để đấu giá kín, mở Thao tác, hoặc bấm Sẵn sàng.',
      guideNegotiationZeroAp: 'Đã hết AP (0 AP, {cash} khả dụng, {pending} lệnh chờ). Bạn vẫn có thể dùng Ngân hàng/Giao dịch 0 AP trong Thao tác hoặc bấm Sẵn sàng.',
      guideNegotiationFullBoard: 'Không còn đất trống hoặc công trình nâng cấp hợp lệ ({ap} AP, {cash} khả dụng). Mở Thao tác để giao dịch/ngân hàng hoặc bấm Sẵn sàng.',
      guideNegotiationLowCash: 'Còn {ap} AP nhưng {cash} khả dụng chưa đủ chi phí xây hoặc giá đấu tối thiểu. Mở Thao tác vay/giao dịch hoặc bấm Sẵn sàng.',
      guideNegotiationExpired: 'Đồng hồ Pha 2 đã hết giờ; lệnh đã khóa. Hãy Quyết toán năm để tiếp tục.',
      guideReadyWait: 'Bạn đã sẵn sàng. Đang chờ {n} người chơi khác trước khi mở nút {adv}.',
      guideReadyCanAdvance: 'Tất cả người chơi đã sẵn sàng. Bấm {adv} để thực hiện ngay.',
      guideSettled: 'Đã quyết toán Năm {y}. {summary} Bấm Sẵn sàng hoặc Sang năm tiếp theo (Năm {next}).',
      guideSettledWait: 'Đã quyết toán Năm {y} ({summary}). Bạn đã sẵn sàng; đang chờ {n} người khác.',
      guideSettledCanNext: 'Đã quyết toán Năm {y} ({summary}). Mọi người đã sẵn sàng — bấm Sang năm tiếp theo (Năm {next}).',
      guideSettledDetailsBtn: 'Chi tiết quyết toán',
      guideGameOver: 'Hoàn tất Năm 12! {summary} Xem bảng Điểm Di sản và tải tệp phát lại đã xác minh.',
      guideFinalStandingsBtn: 'Bảng xếp hạng cuối',
      settleItemProfit: 'Lãi tài sản {amt}',
      settleItemInterest: 'Lãi vay -{amt}',
      settleItemTax: 'Thuế tài sản -{amt}',
      settleItemInsPayout: 'Bồi thường bảo hiểm +{amt}',
      settleItemInsCancelled: 'Hủy {n} bảo hiểm (+{amt} hoàn phí)',
      settleItemDebt: 'Nợ cuối năm {amt}',
      settleItemBuildsDone: 'Xong {n} công trình',
      settleItemBuildsCancelled: 'Hủy {n} lệnh xây',
      settleItemAuctionsWon: 'Trúng {n} đấu giá',
      settleItemCh11: 'Tái cơ cấu Chương 11',
      settleItemNoChange: 'Tiền cuối năm {cash}, Sức nóng {heat}',
      guideFinalRankLine: 'Hạng của bạn: #{rank} · Điểm Di sản {legacy} (Tiền mặt {cash}, Uy tín {prestige}).',
      menuPlotsCount: '{n} ô',
      menuReadyBadge: 'Sẵn sàng',
      menuSwitchSeat: 'Chuyển ghế',
      menuOn: 'BẬT',
      menuOff: 'TẮT',
      colState: 'Trạng thái',
      colOwnerCeo: 'Chủ / Điều hành',
      colBase: 'Giá gốc',
      tileCivicShort: 'Công cộng',
      tileHubShort: 'Hub',
      year0RoleMeta: 'Năm 0 · 15 giây',
      year0ObjMeta: 'Năm 0 · 20 giây · Riêng tư',
      toastRoleSelected: 'Đã chọn vai trò: {name}',
      toastObjectiveSelected: 'Đã khóa mục tiêu bí mật',
      toastBidSubmitted: 'Đã gửi giá đấu kín ô #{tile} ({amt})',
      toastBuildSubmitted: 'Đã gửi lệnh {action} tại ô #{tile}',
      toastOrderRejected: 'Lệnh bị từ chối: {msg}',
      finalModalTitle: 'Bảng xếp hạng Điểm Di sản Năm 12',
      finalTieBreakNote: 'Phân định hòa: Điểm Di sản → Điểm Tín dụng → Tiền mặt cuối → Uy tín → Đồng hạng.',
      finalColRank: 'Hạng',
      finalColPlayer: 'Người chơi',
      finalColLegacy: 'Di sản',
      finalColCash: 'Tiền mặt',
      finalColProp: 'Định giá BĐS',
      finalColRecv: 'Phải thu',
      finalColDebt: 'Tổng nợ',
      finalColPrestige: 'Uy tín',
      finalColCh11: 'Phạt Ch.11',
      finalColObj: 'Mục tiêu',
      finalColCredit: 'Tín dụng',
      drawerTitle: 'Thao tác & Đàm phán',
      drawerBankTitle: 'Ngân hàng Trung ương (0 AP)',
      drawerBankRate: 'Lãi suất: {rate}%',
      drawerBankBorrow: 'Vay thêm',
      drawerBankRepay: 'Trả nợ',
      drawerBankRecession: 'Đang suy thoái: Tạm khóa vay thêm',
      drawerBankBan: 'Cấm vay ({y} năm)',
      drawerInsTitle: 'Bảo hiểm suy thoái',
      drawerInsActive: 'Đang hiệu lực: {n}',
      drawerInsDisabled: 'Đang tắt trong thiết lập bàn.',
      drawerInsClosed: 'Đóng bán (Heat ≥ 85 hoặc Suy thoái)',
      drawerInsDesc: 'Phí hiện tại: {prem} · Chi trả $500 khi kích hoạt suy thoái mới (hiệu lực 2 năm).',
      drawerInsBuy: 'Mua 1 hợp đồng {prem}',
      drawerPolTitle: 'Chính trị & Sắc lệnh',
      drawerPolDisabled: 'Mô-đun chính trị đang tắt.',
      drawerPolMayor: 'Thị trưởng: {name} ({id})',
      drawerPolVacant: 'Trống ghế',
      drawerElectionTitle: 'Phiếu bầu cử kín Năm {y}',
      drawerCandidate: 'Ứng viên',
      drawerCampaignSpend: 'Chi vận động',
      drawerCastBallot: 'Bỏ phiếu kín',
      drawerBallotSubmitted: 'Đã bỏ phiếu',
      drawerDecreeConsole: 'Bảng sắc lệnh Thị trưởng (Ngân sách thực tế: {budget})',
      drawerDecreeLabel: 'Sắc lệnh',
      drawerDecreeTarget: 'Mục tiêu / Chiều',
      drawerDecreeAmount: 'Số tiền ($)',
      drawerIssueDecree: 'Ban hành sắc lệnh (0 AP)',
      drawerPendingVeto: 'Đang chờ phủ quyết:',
      drawerVoteVeto: 'Phủ quyết',
      drawerVoteAllow: 'Thông qua',
      drawerNoConfTitle: 'Kiến nghị bất tín nhiệm {name} ({id})',
      drawerVoteRemove: 'Bãi nhiệm',
      drawerVoteKeep: 'Giữ lại',
      drawerAntitrustTitle: 'Vụ kiện chống độc quyền {name} ({id})',
      drawerVoteForcedSale: 'Buộc bán cổ phần',
      drawerVoteAgainst: 'Phản đối',
      drawerCovertTitle: 'Hành động kín (1 AP)',
      drawerCovertDisabled: 'Tắt cùng mô-đun chính trị.',
      drawerCovertAction: 'Hành động',
      drawerCovertTarget: 'Ô mục tiêu / Bị đơn',
      drawerSubmitCovert: 'Gửi hành động kín (1 AP)',
      drawerMediaInspect: 'Truyền thông: Xem nhật ký tham ô (0 AP)',
      drawerLogSnapshot: 'Bản chụp nhật ký được cấp quyền:',
      drawerLogClean: 'Chưa ghi nhận tham ô nào trong nhiệm kỳ hiện tại tại thời điểm kiểm tra.',
      drawerDirectTradeTitle: 'Giao dịch cổ phần trực tiếp',
      drawerDirectTradeTag: '0 AP · Song phương riêng tư',
      drawerCounterparty: 'Đối tác',
      drawerDirection: 'Chiều giao dịch',
      drawerISell: 'Tôi bán cổ phần',
      drawerIBuy: 'Tôi mua cổ phần',
      drawerShares: 'Số cổ phần',
      drawerCashPrice: 'Giá tiền mặt ($)',
      drawerPreviewTrade: 'Xem trước tác động',
      drawerSendTrade: 'Gửi đề nghị giao dịch',
      drawerNoTrades: 'Chưa có đề nghị giao dịch cổ phần nào năm nay.',
      drawerCondBuildTitle: 'Hợp đồng xây dựng có điều kiện',
      drawerCondBuildTag: 'Ký quỹ + Khóa 1 AP',
      drawerMyRole: 'Vai trò của tôi',
      drawerIBuild: 'Tôi xây / Đối tác góp vốn',
      drawerIFund: 'Tôi góp vốn / Đối tác xây',
      drawerBuilderTile: 'Ô của bên xây',
      drawerProject: 'Công trình',
      drawerFunderEscrow: 'Tiền ký quỹ bên góp ($)',
      drawerPreviewContract: 'Xem trước hợp đồng',
      drawerSendContract: 'Gửi đề nghị hợp đồng',
      drawerNoContracts: 'Chưa có hợp đồng xây dựng có điều kiện nào năm nay.',
      drawerP2PTitle: 'Vay P2P song phương & Thế chấp',
      drawerP2PTag: '0 AP · Riêng tư',
      drawerILend: 'Tôi cho vay',
      drawerIBorrow: 'Tôi đi vay',
      drawerPrincipal: 'Tiền gốc ($)',
      drawerRatePct: 'Lãi suất (% / năm)',
      drawerMaturity: 'Năm đáo hạn',
      drawerPledgedTile: 'Ô thế chấp (tùy chọn)',
      drawerPledgedShares: 'Cổ phần thế chấp',
      drawerNoneUnsecured: 'Không thế chấp',
      drawerSendP2P: 'Gửi đề nghị vay P2P',
      drawerNoP2P: 'Chưa có đề nghị vay P2P nào năm nay.',
      drawerRepayPrincipal: 'Trả gốc vay',
      drawerAdvContractsTitle: 'Chuỗi cung ứng, Ủy quyền CEO & Thỏa thuận',
      drawerSupplySummary: 'Hợp đồng cung ứng ưu tiên (Nhà máy I → Cửa hàng C)',
      drawerDelegationSummary: 'Ủy quyền điều hành CEO',
      drawerMiscSummary: 'Chia sẻ doanh thu, Đặt cược & Cam kết chính trị',
      drawerChatTitle: 'Trò chuyện đàm phán (Công khai & Nhắn riêng)',
      drawerChatEmpty: 'Chưa có tin nhắn nào. Hãy trao đổi công khai hoặc nhắn riêng.',
      drawerChatPublic: 'Tất cả người chơi (Công khai)',
      drawerChatDmPrefix: 'Nhắn riêng → {name} ({id})',
      drawerChatPlaceholder: 'Đề xuất giao dịch hoặc nhắn tin...',
      drawerSendMsg: 'Gửi tin nhắn',
      drawerAccept: 'Chấp nhận',
      drawerAcceptExecute: 'Chấp nhận & Thực hiện',
      drawerAcceptLoan: 'Chấp nhận khoản vay',
      drawerSignLock: 'Ký & Khóa',
      drawerReject: 'Từ chối',
      drawerCancel: 'Hủy',
      drawerCancelOffer: 'Hủy đề nghị',
      drawerIncoming: 'ĐẾN',
      drawerOutgoing: 'ĐÃ GỬI',
      drawerQueueTitle: 'Hàng đợi lệnh riêng của bạn ({id})',
      drawerQueueEmpty: 'Chưa có lệnh riêng tư hoặc tiền ký quỹ nào đang chờ.',
      drawerLedgerTitle: 'Sổ cái công khai (đã ẩn thông tin mật)',
      drawerLedgerEvents: '{n} sự kiện',
      drawerRoleObjTitle: 'Vai trò, Mục tiêu bí mật & Kết nối',
      drawerTileActionsTitle: 'Thao tác trên ô đất (Pha 2)',
      drawerSealedAuctionNote: 'Đấu giá kín (1 AP) · Tối thiểu: {min}',
      drawerPrimaryBid: 'Giá đấu chính (#{tile})',
      drawerBackupTile: 'Ô dự phòng (tùy chọn)',
      drawerBackupBid: 'Giá dự phòng ($)',
      drawerSubmitBidBtn: 'Gửi giá đấu (1 AP)',
      drawerConstructionNote: 'Lệnh xây dựng (1 AP) · Bạn là Người điều hành ô #{tile}.',
      drawerBuildAction: 'Thao tác',
      drawerBuildingType: 'Loại công trình',
      drawerBuildL1: 'Xây cấp 1',
      drawerUpgradeTo: 'Nâng cấp lên {code} ({cost})',
      drawerDemolishOpt: 'Phá dỡ (cần >50% phiếu)',
      drawerPreviewImpact: 'Xem trước tác động',
      drawerSubmitConstructionBtn: 'Gửi lệnh xây (1 AP)',
      drawerAutoFundTitle: 'Hạn mức tự góp vốn & Đồng đầu tư',
      drawerAutoFundLabel: 'Hạn mức tự góp vốn ($)',
      drawerSaveLimit: 'Lưu hạn mức',
      drawerCoApproveSummary: 'Phê duyệt đồng đầu tư dùng một lần',
      drawerApproveCoBtn: 'Phê duyệt đồng đầu tư',
      drawerLiqTitle: 'Đấu giá thanh lý công khai (90 giây)',
      drawerBidLot: 'Đặt giá lô này',
      drawerPreviewHeading: 'Dự báo tác động',
      drawerCopyJson: 'Sao chép JSON',
      drawerDownloadJson: 'Tải tệp .json',
      drawerVerifyImport: 'Xác minh & Nạp phát lại',
      drawerReplayMeta: 'Đối chứng tất định: {status} · {cmds} lệnh · {ledger} bút toán',
      drawerVerifiedOk: 'KHỚP 100%',
      drawerVerifiedMismatch: 'SAI LỆCH',
      drawerDisconnectSelf: 'Ngắt kết nối ghế của tôi',
      drawerSimDisconnect: 'Mô phỏng mất kết nối',
      drawerReconnectSeat: 'Kết nối lại ghế',
      drawerVoteYesDemolish: 'Đồng ý phá dỡ',
      drawerVoteNoDemolish: 'Không phá dỡ',
      drawerTerminateDelegation: 'Chấm dứt thuê CEO',
      drawerSendSupply: 'Gửi đề nghị cung ứng',
      drawerSendDelegation: 'Gửi đề nghị ủy quyền',
      drawerSendAgreement: 'Gửi đề nghị thỏa thuận',
      drawerTileHintPhase2: 'Chọn ô trống để đấu giá kín, hoặc ô bạn điều hành (mua trước Năm {y}) để xây/nâng cấp. Dùng tab Giao dịch & Hợp đồng cho thỏa thuận song phương.',
      drawerTilePhaseOnly: 'Thao tác trực tiếp trên ô chỉ mở trong Pha 2 Đàm phán.',
      drawerBotSeatTitle: 'Ghế Bot (chỉ xem)',
      drawerBotSeatBody: 'Chuyển sang ghế người chơi để gửi lệnh, hoặc bấm Chạy lượt bot.',
      drawerPaused: 'Đồng hồ bàn đang tạm dừng. Bấm Tiếp tục khi sẵn sàng.',
      guidePaused: 'Đồng hồ bàn đang tạm dừng. Bấm Tiếp tục khi sẵn sàng.',
      guideDisconnected: 'Ghế của bạn đang mất kết nối. Hãy kết nối lại để gửi lệnh.',
      guideAdaptive: 'Bot thích nghi đang tạm thay ghế của bạn. Hãy kết nối lại để giành lại quyền điều khiển.',
      guideUrgentOffers: 'Có {n} đề nghị song phương đang chờ bạn phản hồi',
      guideUrgentMotions: 'Có {n} cuộc biểu quyết công khai đang mở (phủ quyết / độc quyền / bất tín nhiệm)',
      guideUrgentLiq: 'Có {n} lô đấu giá thanh lý công khai đang mở',
      noWebglBanner: 'Thiết bị không hỗ trợ WebGL 3D. Đang dùng chế độ danh sách 32 ô tương tác — mọi chức năng chơi hoạt động đầy đủ.',
      cameraDragHint: 'Kéo ngang để xoay bàn · Cuộn/chụm để thu phóng · Chạm vào ô bất kỳ để xem',
      replayTitleExport: 'Bản phát lại đã xác minh · {id}',
      replayTitleImport: 'Nạp & Xác minh tệp phát lại JSON',
      replayMetaImport: 'Dán ReplayBundle JSON từ Wave 01–09 để xác minh tất định và mở trạng thái cuối.',
      replayUnavailable: 'Chỉ mở tải tệp phát lại đầy đủ sau khi kết thúc Năm 12 để bảo vệ giá đấu và lệnh kín.',
      confirmBuildHint: 'Riêng tư cho tới Bước quyết toán Pha 3. Đối thủ không thấy kế hoạch đang chờ của bạn.',
      actionTabTile: 'Ô đất & Xây dựng',
      actionTabContracts: 'Giao dịch & Hợp đồng',
      actionTabFinance: 'Ngân hàng & Chính trị',
      actionTabLedger: 'Sổ cái & Điểm số',
    },
  };

  const ROLE_LABELS = {
    en: {
      banker: { name: 'Banker', summary: '-2pp Bank rate; +10% P2P interest bonus (principal >= $200, max $200/yr)' },
      politician: { name: 'Politician', summary: '+1 election vote; -30% covert & motion filing fees' },
      builder: { name: 'Construction Tycoon', summary: '-20% build/upgrade cost (list Book); -10% maintenance' },
      shark: { name: 'Speculation Shark', summary: 'Wins auction ties; 10% Bank refund on liquidation auction wins' },
      media_mogul: { name: 'Media Mogul', summary: '1.5x Park Prestige; 1 free embezzlement log inspection per term' },
      infrastructure_king: { name: 'Infrastructure King', summary: '6 free admin tiles (vs 4); 8% Hub base fee (vs 6%)' },
    },
    vi: {
      banker: { name: 'Chủ ngân hàng', summary: 'Giảm 2 điểm % lãi vay Ngân hàng; thưởng +10% lãi P2P (gốc ≥ $200, tối đa $200/năm)' },
      politician: { name: 'Chính trị gia', summary: '+1 phiếu bầu cử; giảm 30% phí hành động kín và phí khởi kiện' },
      builder: { name: 'Trùm xây dựng', summary: 'Giảm 20% chi phí xây/nâng cấp (giữ nguyên giá trị Book niêm yết); giảm 10% bảo trì' },
      shark: { name: 'Cá mập đầu cơ', summary: 'Thắng khi hòa đấu giá; hoàn 10% tiền khi thắng đấu giá thanh lý Ngân hàng' },
      media_mogul: { name: 'Ông trùm truyền thông', summary: 'Nhân 1,5 lần Uy tín từ Công viên; 1 lần xem nhật ký tham ô miễn phí mỗi nhiệm kỳ' },
      infrastructure_king: { name: 'Vua hạ tầng', summary: '6 ô miễn phí quản trị (thay vì 4); phí nền Hub 8% (thay vì 6%)' },
    },
  };

  const OBJECTIVE_LABELS = {
    en: {
      industrial_king: { name: 'Industrial King', points: 1000, desc: 'Owner CEO of >= 4 Industrial tiles at Level 2+ at Year 12' },
      green_architect: { name: 'Green Architect', points: 1000, desc: 'Prestige >= 350 and do not hold >= 50% shares in any Industrial tile at Year 12' },
      wall_street_phantom: { name: 'Ghost of Wall Street', points: 900, desc: 'Hold 10%–40% shares in >= 7 tiles at Year 12' },
      supreme_leader: { name: 'Supreme Leader', points: 1100, desc: 'Complete a full regular 3-year Mayoral term without removal, ending outside Recession, with positive city revenue growth OR >= $400 operating budget increase (excluding campaign receipts)' },
      cash_fortress: { name: 'Cash Fortress', points: 900, desc: 'End Year 12 with Cash >= $3,000, Total Debt = $0, and Owner CEO of >= 4 built tiles' },
      supply_chain_network: { name: 'Supply Chain Network', points: 1000, desc: 'Hold >= 50% shares in at least one R, I, C, P, and Hub at Year 12' },
      transit_tycoon: { name: 'Transit Tycoon', points: 1000, desc: 'Owner CEO of >= 2 Hubs and >= $800 cumulative Hub revenue' },
      city_creditor: { name: 'City Creditor', points: 950, desc: 'Collect >= $250 qualifying P2P interest from >= 2 borrowers (loans >= $300)' },
      district_overlord: { name: 'District Baron', points: 1000, desc: 'Hold > 50% shares in >= 4 buildable plots in one district' },
      recession_hunter: { name: 'Recession Hunter', points: 900, desc: 'Win >= 2 liquidation lots OR collect >= 1 insurance payout' },
      guardian_of_justice: { name: 'Guardian of Justice', points: 950, desc: '1+ successful Mayor audit OR Credit 850 with >= $200 Bank interest paid' },
      professional_manager: { name: 'Professional Manager', points: 1000, desc: 'Earn >= $600 qualifying CEO delegation management fees' },
    },
    vi: {
      industrial_king: { name: 'Vua công nghiệp', points: 1000, desc: 'Là Người nắm quyền của ≥ 4 ô Công nghiệp cấp 2 trở lên vào cuối Năm 12' },
      green_architect: { name: 'Kiến trúc sư xanh', points: 1000, desc: 'Uy tín ≥ 350 và không nắm ≥ 50% cổ phần ở bất kỳ ô Công nghiệp nào vào cuối Năm 12' },
      wall_street_phantom: { name: 'Bóng ma Phố Wall', points: 900, desc: 'Nắm 10%–40% cổ phần ở ≥ 7 ô vào cuối Năm 12' },
      supreme_leader: { name: 'Lãnh tụ tối cao', points: 1100, desc: 'Hoàn tất trọn vẹn một nhiệm kỳ Thị trưởng định kỳ 3 năm không bị bãi nhiệm, kết thúc ngoài Suy thoái, và có tăng trưởng doanh thu thành phố dương (> mốc đầu nhiệm kỳ) HOẶC tăng ngân sách vận hành ≥ $400 (không tính tiền vận động tranh cử)' },
      cash_fortress: { name: 'Pháo đài tiền mặt', points: 900, desc: 'Kết thúc Năm 12 với Tiền mặt ≥ $3.000, Tổng nợ = $0 và nắm quyền ≥ 4 ô đã xây' },
      supply_chain_network: { name: 'Mạng lưới cung ứng', points: 1000, desc: 'Nắm ≥ 50% cổ phần ở ít nhất một ô R, I, C, P và một Hub vào cuối Năm 12' },
      transit_tycoon: { name: 'Ông trùm vận tải', points: 1000, desc: 'Nắm quyền ≥ 2 Hub và đạt ≥ $800 doanh thu Hub cộng dồn' },
      city_creditor: { name: 'Chủ nợ thành phố', points: 950, desc: 'Thu ≥ $250 tiền lãi P2P hợp lệ từ ≥ 2 người vay (khoản vay ≥ $300)' },
      district_overlord: { name: 'Lãnh chúa một quận', points: 1000, desc: 'Nắm > 50% cổ phần ở ≥ 4 ô đất xây được trong cùng một quận' },
      recession_hunter: { name: 'Thợ săn suy thoái', points: 900, desc: 'Thắng ≥ 2 lô thanh lý HOẶC nhận ≥ 1 lần bồi thường bảo hiểm suy thoái' },
      guardian_of_justice: { name: 'Người giữ công lý', points: 950, desc: 'Kiểm toán Thị trưởng thành công ≥ 1 lần HOẶC đạt Tín dụng 850 với ≥ $200 tiền lãi Ngân hàng đã trả' },
      professional_manager: { name: 'Nhà quản trị chuyên nghiệp', points: 1000, desc: 'Kiếm ≥ $600 phí quản lý CEO hợp lệ từ hợp đồng điều hành' },
    },
  };

  const EVENT_LABELS = {
    en: {
      tourism_festival: { name: 'Tourism Festival', summary: 'Q3 & Q4 purchasing power demand x1.20' },
      supply_chain_crisis: { name: 'Supply Chain Crisis', summary: 'NPC goods supply drops to 1/district' },
      immigration_wave: { name: 'Immigration Wave', summary: 'NPC labor increases to 7/district' },
      tropical_storm: { name: 'Tropical Storm', summary: 'Q2 Industrial capacity x0.70' },
      climate_summit: { name: 'Climate Summit', summary: 'Industrial pollution penalty rises to 6%/level' },
      materials_price_spike: { name: 'Materials Price Spike', summary: 'Construction & upgrade costs x1.20' },
      green_construction_subsidy: { name: 'Green Construction Subsidy', summary: 'P & R construction costs -30%' },
      bank_inspection: { name: 'Bank Inspection', summary: 'Bank base interest rate +2pp' },
    },
    vi: {
      tourism_festival: { name: 'Lễ hội du lịch', summary: 'Sức mua thương mại Q3 & Q4 tăng x1,20' },
      supply_chain_crisis: { name: 'Khủng hoảng chuỗi cung ứng', summary: 'Hàng hóa NPC giảm còn 1 đơn vị/quận' },
      immigration_wave: { name: 'Làn sóng nhập cư', summary: 'Lao động NPC tăng lên 7 đơn vị/quận' },
      tropical_storm: { name: 'Bão nhiệt đới', summary: 'Công suất Công nghiệp quận Q2 giảm còn x0,70' },
      climate_summit: { name: 'Hội nghị khí hậu', summary: 'Phạt ô nhiễm Công nghiệp tăng lên 6%/cấp' },
      materials_price_spike: { name: 'Giá vật liệu tăng vọt', summary: 'Chi phí xây dựng & nâng cấp tăng x1,20' },
      green_construction_subsidy: { name: 'Trợ cấp xây dựng xanh', summary: 'Chi phí xây Công viên (P) & Nhà ở (R) giảm 30%' },
      bank_inspection: { name: 'Thanh tra ngân hàng', summary: 'Lãi suất nền Ngân hàng tăng +2 điểm %' },
    },
  };

  // Complete 14-chapter bilingual rulebook grounded in GDD v2.2.1 & accepted Wave 08 Option A (09.3).
  const RULEBOOK_CHAPTERS = [
    {
      id: 'start',
      vi: {
        title: '1. Bắt đầu chơi & Năm đầu tiên',
        summary: 'Mục tiêu ván đấu, thiết lập bàn 4–6 người, chế độ luyện tập và ví dụ năm đầu tiên đã kiểm chứng.',
        sections: [
          {
            heading: 'Mục tiêu của ván đấu',
            paragraphs: [
              'Metropolis Syndicate diễn ra trong 12 năm kinh tế giữa 4 đến 6 người chơi (hoặc kết hợp bot). Người chiến thắng là người đạt Điểm Di sản (Legacy) cao nhất khi kết thúc Năm 12, tổng hợp từ tiền mặt cuối kỳ, định giá tài sản, khoản phải thu P2P trừ tổng nợ, Uy tín (Prestige), thưởng Mục tiêu bí mật (nếu bật) và trừ phạt Chương 11 (nếu có).',
              'Mọi hành động trên bàn đều diễn ra theo giao diện 3D tối giản: bạn luôn thấy Năm/Pha, đồng hồ, Tiền khả dụng, Điểm hành động (AP), một gợi ý bước tiếp theo ở góc dưới trái và nút xác nhận pha ở góc dưới phải.'
            ],
          },
          {
            heading: 'Ví dụ năm đầu tiên cho người mới (đã kiểm chứng trên engine thật)',
            paragraphs: [
              'Mở bàn Luyện tập nhanh từ sảnh (seed wave08-playtest-01, chế độ Hotseat, p1 là người, p2–p4 là bot Adaptive, phiên bản luật 1.3.0, tắt Vai trò/Mục tiêu/Sự kiện, bật Chính trị & Bảo hiểm).',
              'Bước 1 (Năm 0 · Chọn đất): Bấm Chạy lượt bot cho đến lượt p1. Chạm vào ô #1 trên bản đồ 3D để chọn mua với giá $300. Bấm Chạy lượt bot để hoàn tất lượt chọn đất và bước vào Năm 1.',
              'Bước 2 (Năm 1 · Đàm phán): Chạm ô #1, chọn xây Nhà ở (R1) giá $200. Bạn có thể bấm Xem trước để kiểm tra dự báo trước khi bấm Gửi lệnh xây. Sau khi gửi: Tiền khả dụng còn $2.000, Tiền đang giữ (ký quỹ xây dựng) là $200 và còn 2 AP. Lệnh xây ở trạng thái riêng tư cho tới khi quyết toán.',
              'Bước 3 (Quyết toán Năm 1): Bấm Sẵn sàng rồi bấm Quyết toán năm (không cần thêm lệnh khác). Sau khi hoàn tất Bước 1–10, số dư tiền mặt cuối Năm 1 của p1 là $2.093. Thứ tự lệnh hoặc cấu hình khác sẽ cho kết quả khác.'
            ],
          },
          {
            heading: 'Quyền riêng tư & chế độ chơi',
            paragraphs: [
              'Chơi chung máy (Hotseat) có Màn che riêng tư: mỗi khi đổi ghế người chơi, tiền mặt, giá đấu kín, hành động kín, đề nghị song phương và tin nhắn riêng sẽ được che kín cho tới khi người tiếp theo xác nhận mở bàn.',
              'Phòng nhiều máy dùng mã phòng và mã ghế riêng (seat token) kết hợp đồng bộ trực tiếp (SSE); hai người trong cùng phòng có thể dùng hai ngôn ngữ Việt/Anh độc lập.'
            ],
          },
        ],
      },
      en: {
        title: '1. Getting Started & First Year',
        summary: 'Victory goal, 4–6 player setup, practice mode, and the verified starter Year 0 → Year 1 walkthrough.',
        sections: [
          {
            heading: 'Victory Goal',
            paragraphs: [
              'Metropolis Syndicate spans 12 economic years for 4 to 6 players (humans and/or bots). Whoever finishes Year 12 with the highest Legacy Score — combining ending cash, terminal property valuation, valid P2P receivables minus debts, Prestige, optional Secret Objectives, minus any Chapter 11 deductions — wins.',
              'The minimal 3D table keeps only what matters on screen: Year/Phase, live clock, Free cash, Action Points (AP), one contextual next-action prompt at bottom-left, and your primary phase confirmation at bottom-right.'
            ],
          },
          {
            heading: 'Verified Beginner Walkthrough (Reproduced on Live Engine)',
            paragraphs: [
              'Launch Quick Practice from the lobby (seed wave08-playtest-01, Local Hotseat, p1 human, p2–p4 adaptive bots, schema 1.3.0, roles/objectives/events off, politics and insurance on).',
              'Step 1 (Year 0 Land Draft): Click Step bots until it is p1’s turn. Tap plot #1 on the 3D board and draft it for $300. Click Step bots to finish the draft and open Year 1.',
              'Step 2 (Year 1 Negotiation): Tap plot #1 and choose Residential (R1) for $200. Preview is optional before clicking Submit construction. Once submitted, p1 has $2,000 free cash, $200 held cash in escrow, and 2 AP left. Pending builds stay private from rivals until settlement.',
              'Step 3 (Year 1 Settlement): Click Ready, then Settle year without extra orders. After settlement completes, p1 closes Year 1 with $2,093 cash. Different order sequences or settings change the outcome.'
            ],
          },
          {
            heading: 'Privacy & Play Modes',
            paragraphs: [
              'Local Hotseat protects shared devices with an opaque Privacy Curtain between human seats so private cash, bids, offers, and DMs never carry over.',
              'Multiplayer Rooms use room codes, per-seat tokens, and live SSE synchronization. Players in the same room can independently choose Vietnamese or English.'
            ],
          },
        ],
      },
    },
    {
      id: 'year',
      vi: {
        title: '2. Nhịp một năm & Đồng hồ',
        summary: 'Trình tự Năm 0, Pha 1 Chính trị, Pha 2 Đàm phán 120 giây và Pha 3 Quyết toán 10 bước.',
        sections: [
          {
            heading: 'Khởi đầu Năm 0',
            paragraphs: [
              'Năm 0 gồm chọn đất ban đầu (15 giây mỗi lượt trong Q1 và Q2). Nếu bật mô-đun tùy chọn, tiếp theo là chọn Vai trò theo thứ tự ngược (15 giây/lượt) và chọn 1 trong 2 Mục tiêu bí mật đồng thời (20 giây). Hết giờ hệ thống tự chọn tất định.'
            ],
          },
          {
            heading: 'Ba pha trong mỗi năm (Năm 1–12)',
            paragraphs: [
              'Pha 1 (Chính trị): Vào các năm bầu cử (Năm 4, 7, 10 hoặc bầu cử bất thường), bỏ phiếu kín trong 30 giây. Thị trưởng đương nhiệm có 30 giây ban hành sắc lệnh trước khi mở Pha 2.',
              'Pha 2 (Đàm phán 120 giây liên tục): Mọi người hành động đồng thời với 3 AP. 30 giây đầu là cửa sổ phủ quyết sắc lệnh; 90 giây đầu là cửa sổ đấu giá thanh lý công khai; toàn bộ 120 giây cho phép đấu giá kín, xây dựng, giao dịch, vay vốn và ký hợp đồng. Hết 120 giây, lệnh bị khóa để chờ quyết toán.',
              'Pha 3 (Quyết toán): Máy chủ chạy tuần tự đấu giá kín, xây dựng & gọi vốn, hành động kín, thị trường & vận tải, chia lợi nhuận, lãi ngân hàng, thuế tài sản, bảo hiểm/phá sản và cập nhật Sức nóng (Heat).'
            ],
          },
        ],
      },
      en: {
        title: '2. Annual Cycle & Clocks',
        summary: 'Year 0 setup sequence, Phase 1 Politics, the continuous 120-second Phase 2 clock, and Phase 3 settlement.',
        sections: [
          {
            heading: 'Year 0 Setup Sequence',
            paragraphs: [
              'Year 0 begins with the clockwise land draft in Q1 and Q2 (15 seconds per turn). When optional modules are enabled, reverse-order Role selection (15 seconds/player) and simultaneous private 2-of-12 Secret Objective selection (20 seconds) follow with deterministic timeout fallbacks.'
            ],
          },
          {
            heading: 'Three Annual Phases (Years 1–12)',
            paragraphs: [
              'Phase 1 (Politics): On election years (4, 7, 10 or snap elections), secret ballots run for 30 seconds. The sitting Mayor then has 30 seconds to issue public decrees before Phase 2 opens.',
              'Phase 2 (Continuous 120-second Negotiation): All players act simultaneously with 3 AP. Veto voting runs in seconds 0–30; public liquidation auctions run in seconds 0–90; sealed bids, builds, trades, banking, and contracts stay open through second 120, after which orders lock for settlement.',
              'Phase 3 (Settlement): The server deterministically resolves sealed auctions, construction & capital calls, covert actions, market & transport, profit sharing, interest, wealth tax, insolvency, and City Heat.'
            ],
          },
        ],
      },
    },
    {
      id: 'land',
      vi: {
        title: '3. Quận, Đất, Hub & Đấu giá kín',
        summary: '32 ô quanh bàn theo chiều kim đồng hồ, 4 quận, 4 góc công cộng, 4 Hub và cơ chế đấu giá kín + dự phòng.',
        sections: [
          {
            heading: 'Bản đồ 32 ô & 4 Quận',
            paragraphs: [
              'Bàn chơi gồm 32 ô đánh số 0–31 theo chiều kim đồng hồ chia thành 4 quận: Q1 (1–7), Q2 (9–15), Q3 (17–23), Q4 (25–31). Bốn góc 0, 8, 16, 24 là công trình công cộng không mua bán; bốn ô giữa cạnh 4, 12, 20, 28 là Ga trung chuyển (Hub) kết nối hàng hóa và lao động liên quận.',
              'Độ hấp dẫn (Attraction) của từng ô chịu ảnh hưởng bởi công viên lân cận (+điểm) và công nghiệp lân cận (-điểm ô nhiễm), từ đó làm thay đổi giá trị sổ sách (Book) và doanh thu Nhà ở/Thương mại.'
            ],
          },
          {
            heading: 'Đấu giá kín & Giá dự phòng',
            paragraphs: [
              'Trong Pha 2, mỗi phiếu đấu giá kín tốn 1 AP cho một ô chưa có chủ với giá đặt tối thiểu bằng 80% giá đất gốc làm tròn lên (theo cấu hình mặc định, ví dụ $480 cho ô giá gốc $600), có thể kèm một ô dự phòng (backup bid) nếu thua ô chính. Hệ thống ký quỹ đúng mức lớn hơn giữa giá chính và giá dự phòng (max(giá chính, giá dự phòng)), hoàn phần thừa hoặc toàn bộ tiền cọc nếu thua, và không cho phép cùng một người lặp lại cùng một ô chính hoặc cùng một ô dự phòng trong cùng một năm.',
              'Nếu hòa giá cao nhất: ưu tiên Cá mập đầu cơ (khi bật mô-đun Vai trò), kế tiếp là người có Tài sản ròng đầu năm thấp hơn, sau đó là Điểm Tín dụng đầu năm cao hơn, và cuối cùng là vị trí sớm hơn trong thứ tự ưu tiên đầu năm (tie order). Ô vừa trúng đấu giá chỉ được xây dựng từ năm kế tiếp.'
            ],
          },
        ],
      },
      en: {
        title: '3. Districts, Land, Hubs & Sealed Auctions',
        summary: '32 clockwise tiles, 4 districts, civic corners, transit hubs, attraction, and sealed primary/backup auctions.',
        sections: [
          {
            heading: 'The 32-Tile Ring & Four Districts',
            paragraphs: [
              'Tiles 0–31 run clockwise around four districts: Q1 (1–7), Q2 (9–15), Q3 (17–23), and Q4 (25–31). Corners 0, 8, 16, and 24 are non-ownable civic landmarks; midpoints 4, 12, 20, and 28 are Transit Hubs enabling inter-district transport.',
              'Each buildable plot’s Attraction reacts to nearby Parks (positive) and Industrial plants (pollution penalty), directly affecting Book value and Residential/Commercial yields.'
            ],
          },
          {
            heading: 'Sealed Auctions & Backup Bids',
            paragraphs: [
              'During Phase 2, spending 1 AP submits a secret sealed bid on an unowned tile at a minimum of 80% of base price rounded up (under the default configuration, e.g. $480 on a $600 plot), optionally paired with a backup tile bid if outbid on the primary target. Escrow holds max(primaryBid, backupBid) and releases excess or losing funds automatically; a player cannot duplicate a primary target or a backup target in the same year.',
              'Highest-bid ties resolve in strict order: Speculation Shark priority (when roles are enabled), then lower year-start Net Worth, then higher year-start Credit Score, then earlier position in the rotating tie order. Newly acquired plots cannot start construction until the following year.'
            ],
          },
        ],
      },
    },
    {
      id: 'build',
      vi: {
        title: '4. Xây dựng, Nâng cấp, Gọi vốn & Pha loãng',
        summary: 'Bốn loại công trình R/I/C/P, cấp độ 1–3, đồng đầu tư, giới hạn tự góp vốn và phá dỡ.',
        sections: [
          {
            heading: 'Xây mới & Nâng cấp',
            paragraphs: [
              'Người điều hành (Acting CEO) có thể dùng 1 AP để xây mới Nhà ở (R1–R3), Công nghiệp (I1–I3), Thương mại (C1–C3) hoặc Công viên (P1–P2) trên ô đã sở hữu từ năm trước. Mỗi ô tối đa 1 lệnh xây/nâng cấp mỗi năm.',
              'Lệnh xây gửi trong Pha 2 chỉ hiển thị riêng cho người gửi (và đồng đầu tư có hợp đồng); đối thủ chỉ thấy công trình hoàn tất sau khi quyết toán Bước 2. Giá trị Book luôn tính theo bảng giá niêm yết, ngay cả khi có giảm giá Vai trò hoặc Sự kiện.'
            ],
          },
          {
            heading: 'Gọi vốn đồng đầu tư & Pha loãng cổ phần',
            paragraphs: [
              'Trên ô có nhiều cổ đông, chi phí xây dựng được phân bổ theo tỷ lệ cổ phần (trong giới hạn tự góp vốn hoặc phê duyệt đồng đầu tư của từng cổ đông). Nếu cổ đông thiểu số không góp đủ, phần thiếu do CEO bù và phát hành thêm cổ phần mới theo giá trị Book, làm pha loãng tỷ lệ của người không góp.',
              'Phá dỡ công trình yêu cầu đa số cổ phần đồng thuận và trả về ô đất trống vào cuối bước xử lý.'
            ],
          },
        ],
      },
      en: {
        title: '4. Construction, Upgrades, Capital Calls & Dilution',
        summary: 'R/I/C levels 1–3, Park levels 1–2, co-investment, auto-fund limits, dilution, and demolition.',
        sections: [
          {
            heading: 'Building & Upgrading',
            paragraphs: [
              'The tile’s Acting CEO may spend 1 AP to build or upgrade Residential (R1–R3), Industrial (I1–I3), Commercial (C1–C3), or Park (P1–P2) on a plot owned prior to the current year (one construction action per tile per year).',
              'Pending builds remain private during Phase 2 and enter the public city skyline at settlement Step 2. Book value always uses list prices even when Role discounts or Event modifiers alter effective cash cost.'
            ],
          },
          {
            heading: 'Co-Investment, Auto-Fund & Dilution',
            paragraphs: [
              'On multi-shareholder plots, project costs call capital proportionally up to each co-investor’s auto-fund limit or explicit approval. Unfunded shortfalls are covered by the CEO in exchange for newly issued shares priced at pre-build Book, diluting non-contributing holders.',
              'Demolition requires majority shareholder approval and clears the plot back to bare land.'
            ],
          },
        ],
      },
    },
    {
      id: 'shares',
      vi: {
        title: '5. Sở hữu, Cổ phần, Người nắm quyền & Phương án A',
        summary: 'Cổ đông, Người nắm quyền (ownerCEO), Người điều hành (actingCEO), cổ phần thế chấp và quy tắc Phương án A.',
        sections: [
          {
            heading: 'Người nắm quyền vs Người điều hành',
            paragraphs: [
              'Mỗi ô có tổng số cổ phần (mặc định 10.000 cổ phần khi mới mua). Người nắm giữ nhiều cổ phần nhất là Người nắm quyền (ownerCEO); khi hòa tỷ lệ cao nhất, người đang giữ quyền đương nhiệm tiếp tục nắm quyền.',
              'Người điều hành (actingCEO) mặc định là Người nắm quyền, trừ khi có Hợp đồng thuê CEO hoặc khóa xây dựng song phương đang hiệu lực. Chỉ Người điều hành mới được gửi lệnh xây dựng/nâng cấp trên ô đó.'
            ],
          },
          {
            heading: 'Phương án A (được chủ dự án phê duyệt ở Wave 08)',
            paragraphs: [
              'Khi Người nắm quyền (ownerCEO) thực sự thay đổi vì bất kỳ nguyên nhân nào (chuyển nhượng cổ phần, pha loãng, tịch thu tài sản thế chấp, bán bắt buộc chống độc quyền hoặc thanh lý Ngân hàng), mọi hợp đồng thuê CEO đang hoạt động trên ô đó sẽ tự động chấm dứt.',
              'Quyền điều hành trở về Người nắm quyền mới (nhưng vẫn tôn trọng khóa hợp đồng xây dựng đã ký quỹ tới hết Bước 2). Giao dịch cổ phần nhỏ không làm đổi Người nắm quyền sẽ giữ nguyên hợp đồng thuê. Nghĩa vụ tài chính đã phát sinh trước thời điểm chấm dứt vẫn được giữ nguyên; chủ cũ không còn nghĩa vụ trả lương tương lai.'
            ],
          },
        ],
      },
      en: {
        title: '5. Shares, Control, Acting CEO & Option A',
        summary: 'Shareholders, Controller (ownerCEO), Acting CEO, restricted shares, and project-owner-approved Option A.',
        sections: [
          {
            heading: 'Controller vs Acting CEO',
            paragraphs: [
              'Each owned tile tracks exact share counts (10,000 initial shares). The largest shareholder is the Controller (ownerCEO); ties retain the incumbent controller.',
              'The Acting CEO defaults to the Controller unless an active CEO Delegation contract or escrow-backed construction lock assigns management elsewhere. Minority shareholders without Acting CEO authority cannot issue builds on that tile.'
            ],
          },
          {
            heading: 'Option A — Automatic CEO Delegation Termination (Approved Wave 08)',
            paragraphs: [
              'Whenever ownerCEO actually changes for any reason — direct trade, dilution, P2P collateral foreclosure, antitrust forced sale, or Bank liquidation — any active CEO Delegation on that tile automatically terminates.',
              'Management returns to the new ownerCEO, preserving any escrow-backed conditional construction lock through Step 2. Share trades that leave ownerCEO unchanged keep the delegation intact. Previously accrued payments are preserved while future salary guarantees cease.'
            ],
          },
        ],
      },
    },
    {
      id: 'market',
      vi: {
        title: '6. Thị trường, Cung cầu, Vận tải & Dự báo',
        summary: 'Lao động R→I/C, hàng hóa I→C, phí vận chuyển qua Hub, bảo trì, phí quản trị và dự báo độc lập.',
        sections: [
          {
            heading: 'Dòng lao động, hàng hóa & Ga trung chuyển (Hub)',
            paragraphs: [
              'Khu Nhà ở (R) cùng nguồn lao động NPC cung cấp lao động cho Nhà máy (I) và Cửa hàng (C). Nhà máy sản xuất hàng hóa giao theo hợp đồng cung ứng ưu tiên trước, sau đó mới phân phối qua thị trường spot trong quận và liên quận.',
              'Vận chuyển hàng hóa giữa các quận chỉ hoạt động khi cả Hub gửi và Hub nhận đều đang hoạt động; phí spot và phí vận chuyển được bảo toàn chính xác giữa cửa hàng, nhà máy, các Hub và ngân sách NPC.'
            ],
          },
          {
            heading: 'Bảo trì, Phí quản trị & Chia lợi nhuận',
            paragraphs: [
              'Mỗi công trình chịu chi phí bảo trì theo chu kỳ kinh tế. Nếu một người điều hành hơn 4 ô R/I/C (6 ô với Vua hạ tầng), phí quản trị tăng lũy tiến trên doanh thu sau phí. Công viên (P) không chịu phí quản trị và tạo Uy tín (Prestige) hằng năm.',
              'Lợi nhuận dương trả phí CEO rồi chia cổ tức theo tỷ lệ cổ phần; lỗ ròng được chia lại cho cổ đông. Chức năng Xem trước chỉ dùng dữ liệu công khai và trạng thái riêng của chính bạn, tuyệt đối không đọc lệnh bí mật của đối thủ.'
            ],
          },
        ],
      },
      en: {
        title: '6. Market, Supply, Transport & Forecasts',
        summary: 'Labor R→I/C, goods I→C, Hub transport fees, maintenance, admin overhead, and isolated action forecasts.',
        sections: [
          {
            heading: 'Labor, Goods & Transit Hubs',
            paragraphs: [
              'Residential plots (R) plus NPC baseline labor staff Factories (I) and Stores (C). Factories fulfill Priority Supply contracts first, then serve local and inter-district spot demand.',
              'Inter-district shipping requires both origin and destination Transit Hubs to be active. Spot and transport fees conserve exact dollars across stores, factories, Hubs, and the NPC budget.'
            ],
          },
          {
            heading: 'Maintenance, Admin Fees & Forecasts',
            paragraphs: [
              'Buildings pay macro-scaled maintenance. Managing more than 4 R/I/C tiles (6 for Infrastructure King) incurs progressive administration fees on post-fee revenue. Parks pay no admin fee and generate annual Prestige.',
              'Positive profit pays CEO compensation then distributes dividends proportionally; losses charge shareholders. Action Preview runs strictly on public state plus your own authorized private state — never peeking at rivals’ hidden orders.'
            ],
          },
        ],
      },
    },
    {
      id: 'cycle',
      vi: {
        title: '7. Chu kỳ kinh tế, Sức nóng (Heat) & Sự kiện',
        summary: 'Bốn giai đoạn Phục hồi/Tăng trưởng/Quá nóng/Suy thoái, ngưỡng Heat 90 và 8 sự kiện kinh tế.',
        sections: [
          {
            heading: 'Sức nóng thành phố (Heat) & Bốn chu kỳ',
            paragraphs: [
              'Chi tiêu xây dựng, vay nợ tự nguyện mới và mức sử dụng công suất cao đẩy Sức nóng (Heat) tăng lên mỗi năm: Phục hồi (<40), Tăng trưởng (40–69), Quá nóng (70–89).',
              'Khi Sức nóng thô (raw Heat) đạt hoặc vượt 90 vào cuối năm, Suy thoái được kích hoạt và Sức nóng cuối năm (closing Heat) được đặt lại về 15: tạm ngừng vay Ngân hàng tự nguyện, sức mua giảm mạnh, bảo trì tăng và hợp đồng bảo hiểm suy thoái đang hiệu lực được chi trả.'
            ],
          },
          {
            heading: 'Mô-đun Sự kiện kinh tế hằng năm (tùy chọn)',
            paragraphs: [
              'Khi bật, mỗi năm từ Năm 1 có 35% xác suất kích hoạt một trong 8 sự kiện kéo dài 1 năm (không lặp lại sự kiện năm trước): Lễ hội du lịch, Khủng hoảng chuỗi cung ứng, Làn sóng nhập cư, Bão nhiệt đới, Hội nghị khí hậu, Giá vật liệu tăng vọt, Trợ cấp xây dựng xanh và Thanh tra ngân hàng.'
            ],
          },
        ],
      },
      en: {
        title: '7. Economic Cycles, City Heat & Events',
        summary: 'Recovery, Boom, Overheat, Recession at Heat >= 90 resetting to 15, and all eight optional annual events.',
        sections: [
          {
            heading: 'City Heat & Four Macro States',
            paragraphs: [
              'Annual construction spend, net new voluntary borrowing, and high capacity utilization push City Heat upward: Recovery (<40), Boom (40–69), and Overheat (70–89).',
              'When raw City Heat reaches or exceeds 90 at year-end, Recession triggers for the following year and closing Heat resets to 15: voluntary Bank borrowing is suspended, demand contracts, maintenance tightens, and active recession insurance policies pay out.'
            ],
          },
          {
            heading: 'Annual Economic Events (Optional Module)',
            paragraphs: [
              'When enabled, each year from Year 1 has a 35% chance to draw one of 8 single-year events (excluding the prior year’s event): Tourism Festival, Supply Chain Crisis, Immigration Wave, Tropical Storm, Climate Summit, Materials Price Spike, Green Construction Subsidy, and Bank Inspection.'
            ],
          },
        ],
      },
    },
    {
      id: 'bank',
      vi: {
        title: '8. Ngân hàng, Tín dụng, Thuế & Phá sản',
        summary: 'Hạn mức vay theo Book không thế chấp, lãi suất cá nhân, thuế tài sản, bảo hiểm suy thoái và Chương 11.',
        sections: [
          {
            heading: 'Vay Ngân hàng, Tín dụng & Lãi suất',
            paragraphs: [
              'Hạn mức vay Ngân hàng dựa trên giá trị sổ sách cổ phần chưa thế chấp (E) và Điểm Tín dụng của bạn (phần vượt $5.000 tính 60%). Lãi suất riêng = Lãi suất nền thành phố + điều chỉnh sắc lệnh/sự kiện + chênh lệch tín dụng (giảm 2 điểm % với Chủ ngân hàng).',
              'Chế độ mặc định (both_ends) thưởng +15 Điểm Tín dụng khi duy trì nợ ≥ $400 đúng hạn theo điều kiện đầu và cuối kỳ. Mất khả năng thanh toán phải vay cứu trợ, thanh lý cổ phần về Ngân hàng (-50 tín dụng) hoặc tái cơ cấu Chương 11.'
            ],
          },
          {
            heading: 'Thuế tài sản & Bảo hiểm suy thoái',
            paragraphs: [
              'Thuế tài sản đánh lũy tiến trên phần Tài sản ròng vượt $4.000 (4% từ $4.000–$8.000, 8% phần trên $8.000).',
              'Bảo hiểm suy thoái (tối đa 3 hợp đồng, đóng khi Heat ≥ 85) chi trả $500 mỗi hợp đồng khi suy thoái xảy ra. Nếu tài sản không còn đủ hạn mức cuối Pha 2, hợp đồng thừa bị hủy và hoàn 80% phí.'
            ],
          },
        ],
      },
      en: {
        title: '8. Banking, Credit, Wealth Tax, Insurance & Insolvency',
        summary: 'Unpledged equity borrowing cap, personal rate spread, wealth tax tiers, recession insurance, and Chapter 11.',
        sections: [
          {
            heading: 'Bank Loans, Credit Score & Personal Rates',
            paragraphs: [
              'Your Bank borrowing ceiling scales with unpledged share Book value (E, weighting equity above $5,000 at 60%) and your Credit Score. Your personal interest rate combines the macro base rate, active rate decrees/events, your credit spread, and the -2pp Banker discount if active.',
              'Under default both_ends credit rules, responsible borrowing earns +15 Credit. Cash shortfalls trigger rescue loans, forced liquidation to the Bank (-50 Credit), or Chapter 11 restructuring.'
            ],
          },
          {
            heading: 'Wealth Tax & Recession Insurance',
            paragraphs: [
              'Annual wealth tax charges 4% on Net Worth between $4,000 and $8,000 and 8% above $8,000.',
              'Recession insurance (up to 3 policies, closed at Heat >= 85) pays $500 per policy upon recession. Excess policies above end-of-Phase-2 equity capacity cancel for an 80% premium refund.'
            ],
          },
        ],
      },
    },
    {
      id: 'contracts',
      vi: {
        title: '9. Giao dịch cổ phần, Vay P2P & Hợp đồng song phương',
        summary: 'Phân biệt Đề nghị vs Chấp nhận ràng buộc, giao dịch trực tiếp, đồng xây dựng, vay P2P thế chấp, cung ứng và cược.',
        sections: [
          {
            heading: 'Đề nghị chưa có hiệu lực cho tới khi đối tác Chấp nhận',
            paragraphs: [
              'Mọi thỏa thuận song phương (giao dịch cổ phần trực tiếp, hợp đồng xây dựng có điều kiện, vay P2P, thuê CEO, chia sẻ doanh thu, hợp đồng cung ứng ưu tiên, đặt cược và cam kết chính trị) chỉ ràng buộc sau khi cả hai bên xác nhận chấp nhận trong Pha 2.',
              'Nếu dữ liệu bàn thay đổi trong lúc bạn đang soạn (ví dụ số cổ phần khả dụng giảm), giao diện luôn giữ nguyên con số bạn đã nhập và chặn gửi kèm giải thích thay vì tự ý sửa điều khoản của bạn.'
            ],
          },
          {
            heading: 'Vay P2P, Thế chấp & Các họ hợp đồng',
            paragraphs: [
              'Khoản vay P2P có gốc, lãi suất, năm đáo hạn và tùy chọn thế chấp cổ phần (cổ phần đang thế chấp bị trừ khỏi số cổ phần khả dụng để bán hoặc tính hạn mức vay Ngân hàng). Nếu vỡ nợ tại kỳ thanh toán đến hạn, tài sản thế chấp được chuyển giao cho chủ nợ.',
              'Hợp đồng xây dựng có điều kiện khóa tiền góp của bên tài trợ và quyền điều hành xây dựng tới hết Bước 2. Hợp đồng cung ứng ưu tiên giao hàng từ Nhà máy (I) sang Cửa hàng (C) trước thị trường spot. Đặt cược ký quỹ đủ tiền cược của cả hai bên ngay khi ký.'
            ],
          },
        ],
      },
      en: {
        title: '9. Share Trades, P2P Loans & Bilateral Contracts',
        summary: 'Proposal vs binding acceptance, direct share trades, conditional construction, P2P collateral, supply, and wagers.',
        sections: [
          {
            heading: 'Proposals vs Binding Acceptance',
            paragraphs: [
              'Every bilateral deal — direct share trade, conditional construction, P2P loan, CEO delegation, revenue sharing, priority supply, wager, and political pledge — is only a non-binding offer until explicitly accepted by the counterparty during Phase 2.',
              'If live table updates reduce available shares or invalidate a target while you are drafting, the interface preserves your exact typed values and blocks submission with an explanation rather than silently altering your terms.'
            ],
          },
          {
            heading: 'P2P Collateral & Contract Families',
            paragraphs: [
              'P2P loans specify principal, interest rate, maturity year, and optional pledged shares (deducted from unrestricted tradeable shares and Bank borrowing equity). Default on a due payment enforces collateral transfer.',
              'Conditional construction locks the funder’s escrow and build authority through Step 2. Priority supply contracts deliver goods from a Factory (I) to a Store (C) ahead of the spot market. Wagers escrow both parties’ stakes upon signing.'
            ],
          },
        ],
      },
    },
    {
      id: 'politics',
      vi: {
        title: '10. Chính trị, Bầu cử, Sắc lệnh & Hành động kín',
        summary: 'Bầu cử Thị trưởng, sắc lệnh trợ cấp/thanh tra/kích cầu/lãi suất, phủ quyết 30 giây, bảo mật và đình công.',
        sections: [
          {
            heading: 'Bầu cử & Quyền hạn Thị trưởng',
            paragraphs: [
              'Bầu cử định kỳ diễn ra vào Năm 4, 7 và 10 (hoặc khi bãi nhiệm Thị trưởng). Mỗi người có 1 phiếu bầu kín (+1 với Chính trị gia) và có thể chi tiền vận động; tiền vận động ẩn khỏi sổ công khai.',
              'Trong Pha 1, Thị trưởng có thể ban hành sắc lệnh công khai (Trợ cấp, Thanh tra, Kích cầu, Điều chỉnh lãi suất ±2 điểm %) hoặc tham ô kín từ ngân sách thành phố. Ngân sách công bố luôn là con số chưa kiểm toán.'
            ],
          },
          {
            heading: 'Phủ quyết, Bảo mật & Đình công',
            paragraphs: [
              'Các sắc lệnh lớn mở cửa sổ Phủ quyết trong 30 giây đầu Pha 2. Trong Pha 2, người chơi có thể thuê Bảo mật (Security) bảo vệ ô của mình hoặc kích hoạt Đình công (Strike) nhắm vào công trình đối thủ; hành động bí mật không làm thay đổi đồng hồ công khai.'
            ],
          },
        ],
      },
      en: {
        title: '10. Politics, Elections, Decrees & Covert Actions',
        summary: 'Mayoral elections, public & secret decrees, the 30-second veto window, security, and strikes.',
        sections: [
          {
            heading: 'Elections & Mayoral Authority',
            paragraphs: [
              'Regular elections occur in Years 4, 7, and 10 (plus snap elections after removal). Each player casts a secret ballot (+1 vote for Politician) with optional secret campaign spend.',
              'During Phase 1, the sitting Mayor may issue public decrees (Subsidy, Inspection, Stimulus, ±2pp Rate Adjustment) or secretly embezzle from the City Budget. The published city budget is always marked unaudited.'
            ],
          },
          {
            heading: 'Vetoes, Security & Strikes',
            paragraphs: [
              'Major decrees open a 30-second Veto vote at the start of Phase 2. During Phase 2, players can secretly purchase tile Security or file a Strike on a rival building; secret orders never leak through public clocks or IDs.'
            ],
          },
        ],
      },
    },
    {
      id: 'disputes',
      vi: {
        title: '11. Kiểm toán, Bất tín nhiệm, Chống độc quyền & Thanh lý',
        summary: 'Kiểm toán tham ô, biểu quyết bãi nhiệm, ngưỡng độc quyền 35% doanh thu hoặc thống trị quận và đấu giá bắt buộc.',
        sections: [
          {
            heading: 'Kiểm toán & Bất tín nhiệm Thị trưởng',
            paragraphs: [
              'Người chơi có thể nộp lệnh Kiểm toán (Audit) để phanh phui tham ô của Thị trưởng hoặc mở kiến nghị Bất tín nhiệm (No-Confidence) để biểu quyết bãi nhiệm. Nếu mở kiến nghị công khai mới trong Pha 2, cờ Sẵn sàng trước đó được xóa để các cử tri có quyền xem và bỏ phiếu.'
            ],
          },
          {
            heading: 'Chống độc quyền & Đấu giá thanh lý công khai',
            paragraphs: [
              'Người chơi đủ điều kiện bị kiện chống độc quyền theo một trong hai nhánh: (1) nhánh doanh thu — sở hữu ≥ 35% tổng doanh thu thành phố (so sánh chính xác trước khi làm tròn; mặc định tính sau phí và gồm cả Hub), hoặc (2) nhánh thống trị quận — nắm giữ hơn 50% (> 50%) cổ phần trên ít nhất 5 trong 6 ô đất xây được của cùng một quận (khác với mục tiêu bí mật Lãnh chúa một quận chỉ cần > 50% trên 4 trong 6 ô).',
              'Đệ đơn kiện chống độc quyền ($300 + 1 AP) và bỏ phiếu biểu quyết là hai bước tách biệt: các người chơi đủ quyền bỏ phiếu (trừ bị đơn) cần gửi phiếu đồng ý hoặc phản đối riêng; vụ kiện chỉ thông qua khi số phiếu đồng ý đạt đa số > (N − 1) / 2 (tức 2, 3, 3 phiếu với bàn 4, 5, 6 người). Khi thông qua, cổ phần bắt buộc bán sẽ lên sàn Đấu giá thanh lý công khai trong 90 giây đầu Pha 2 năm kế tiếp (cùng các lô do Ngân hàng thanh lý).',
              'Đấu giá thanh lý hoàn tất trước mốc khóa bảo hiểm và ngân hàng cuối Pha 2, nên tiền cọc thua được giải phóng và tài sản trúng đấu giá có thể dùng ngay trong 30 giây còn lại.'
            ],
          },
        ],
      },
      en: {
        title: '11. Audits, No-Confidence, Antitrust & Liquidation',
        summary: 'Embezzlement audits, Mayor removal votes, exact antitrust thresholds, separate voting, and 90-second liquidation.',
        sections: [
          {
            heading: 'Audits & No-Confidence Motions',
            paragraphs: [
              'Players may file an Audit to uncover Mayoral embezzlement or launch a public No-Confidence vote to remove the Mayor. Opening a new public motion clears prior Ready flags so eligible voters always get a fair vote.'
            ],
          },
          {
            heading: 'Antitrust & Public Liquidation Auctions',
            paragraphs: [
              'A player becomes eligible for an Antitrust suit via either branch: (1) Revenue branch — owning >= 35% of total city revenue (exact ratio before rounding; default post-fee including Hubs), or (2) District control branch — holding strictly over 50% (> 50%) shares on at least 5 of the 6 buildable plots in a single district (distinct from the District Baron secret objective, which requires > 50% on 4 of 6 buildable plots).',
              'Filing an Antitrust suit ($300 + 1 AP) and voting on it are separate actions: eligible voters (all players except the defendant) must cast explicit Approve/Oppose votes, requiring strictly > (N − 1) / 2 YES votes (2, 3, or 3 votes in 4-, 5-, or 6-player games). A passing vote locks forced-sale shares for the 90-second public liquidation window in the next year’s Phase 2 alongside Bank-liquidated lots.',
              'Public liquidation closes at second 90 before the insurance and banking lock, letting losing bids return to Free cash and won assets count immediately.'
            ],
          },
        ],
      },
    },
    {
      id: 'roles',
      vi: {
        title: '12. Vai trò bất đối xứng (Mô-đun tùy chọn)',
        summary: 'Sáu vai trò độc nhất chọn theo thứ tự ngược ở Năm 0 và ưu đãi hiệu lực trực tiếp trên giá, lãi và phiếu bầu.',
        sections: [
          {
            heading: 'Chọn vai trò ở Năm 0',
            paragraphs: [
              'Khi bật mô-đun Vai trò, sau chọn đất Năm 0, người chơi chọn lần lượt theo thứ tự ngược (15 giây/lượt) một trong 6 vai trò không trùng lặp:'
            ],
          },
          {
            heading: 'Danh sách 6 vai trò',
            paragraphs: [
              'Chủ ngân hàng (Banker): Giảm 2 điểm % lãi vay Ngân hàng; nhận thưởng +10% tiền lãi P2P thu được (khoản vay gốc ≥ $200, tối đa $200/năm).',
              'Chính trị gia (Politician): +1 phiếu bầu cử Thị trưởng; giảm 30% phí nộp hành động kín và kiến nghị.',
              'Trùm xây dựng (Construction Tycoon): Giảm 20% chi phí xây mới và nâng cấp (Book vẫn giữ theo giá niêm yết); giảm 10% phí bảo trì trên ô do mình điều hành.',
              'Cá mập đầu cơ (Speculation Shark): Thắng mọi lượt hòa đấu giá; hoàn 10% tiền cho Ngân hàng trả lại khi thắng lô đấu giá thanh lý Ngân hàng.',
              'Ông trùm truyền thông (Media Mogul): Nhân 1,5 lần Uy tín nhận từ Công viên; được 1 lần xem nhật ký tham ô miễn phí mỗi nhiệm kỳ.',
              'Vua hạ tầng (Infrastructure King): Miễn phí quản trị tới 6 ô R/I/C (thay vì 4); phí nền Hub tăng từ 6% lên 8%.'
            ],
          },
        ],
      },
      en: {
        title: '12. Asymmetric Roles (Optional Module)',
        summary: 'Six unique roles drafted in reverse order during Year 0 with live modifiers across costs, rates, and votes.',
        sections: [
          {
            heading: 'Reverse-Order Year 0 Draft',
            paragraphs: [
              'When the Roles module is enabled, players draft one unique role in reverse land-draft order (15 seconds per pick):'
            ],
          },
          {
            heading: 'All Six Roles',
            paragraphs: [
              'Banker: -2 percentage points on Bank interest; +10% bonus on qualifying P2P interest collected (principal >= $200, capped at $200/year).',
              'Politician: +1 election vote; -30% filing fees on covert actions and political motions.',
              'Construction Tycoon: -20% effective construction/upgrade cash cost (Book remains at list price); -10% maintenance on tiles you manage.',
              'Speculation Shark: Wins auction price ties; receives a 10% Bank refund on winning Bank liquidation lots.',
              'Media Mogul: 1.5x Prestige from Parks; 1 free embezzlement-log inspection per Mayoral term.',
              'Infrastructure King: 6 free admin-fee R/I/C tiles (instead of 4); 8% Hub base fee (instead of 6%).'
            ],
          },
        ],
      },
    },
    {
      id: 'objectives',
      vi: {
        title: '13. Mục tiêu bí mật (Mô-đun tùy chọn)',
        summary: 'Bộ bài 12 thẻ không hoàn lại, mỗi người rút 2 giữ 1 trong 20 giây và giữ bí mật tới tổng kết Năm 12.',
        sections: [
          {
            heading: 'Cơ chế rút & bảo mật',
            paragraphs: [
              'Khi bật Mục tiêu bí mật, mỗi người được chia riêng 2 thẻ từ bộ bài 12 thẻ đã xáo trộn tất định và có 20 giây giữ lại 1 thẻ. Mục tiêu chỉ hiển thị cho chính chủ sở hữu trong suốt 12 năm và chỉ công bố khi tính điểm cuối Năm 12.'
            ],
          },
          {
            heading: '12 thẻ Mục tiêu bí mật (+900 đến +1.100 Điểm Di sản)',
            paragraphs: [
              'Vua công nghiệp (+1.000): Nắm quyền ≥ 4 ô I cấp 2+. Kiến trúc sư xanh (+1.000): Uy tín ≥ 350, không nắm ≥ 50% bất kỳ ô I nào. Bóng ma Phố Wall (+900): Nắm 10%–40% ở ≥ 7 ô.',
              'Lãnh tụ tối cao (+1.100): Hoàn tất trọn vẹn một nhiệm kỳ Thị trưởng định kỳ 3 năm không bị bãi nhiệm, kết thúc ngoài Suy thoái, và có tăng trưởng doanh thu thành phố dương (> mốc đầu nhiệm kỳ) HOẶC tăng ngân sách vận hành ≥ $400 (không tính tiền vận động). Pháo đài tiền mặt (+900): Tiền mặt ≥ $3.000, nợ = $0, nắm quyền ≥ 4 ô đã xây. Mạng lưới cung ứng (+1.000): Nắm ≥ 50% ở đủ R, I, C, P và Hub.',
              'Ông trùm vận tải (+1.000): Nắm quyền ≥ 2 Hub & doanh thu Hub cộng dồn ≥ $800. Chủ nợ thành phố (+950): Thu ≥ $250 lãi P2P hợp lệ từ ≥ 2 người vay (gốc ≥ $300). Lãnh chúa một quận (+1.000): Nắm > 50% ở ≥ 4 ô đất xây được trong 1 quận.',
              'Thợ săn suy thoái (+900): Thắng ≥ 2 lô thanh lý HOẶC nhận ≥ 1 bồi thường bảo hiểm. Người giữ công lý (+950): Kiểm toán thành công ≥ 1 lần HOẶC Tín dụng 850 với ≥ $200 lãi Ngân hàng đã trả. Nhà quản trị chuyên nghiệp (+1.000): Kiếm ≥ $600 phí quản lý CEO hợp lệ.'
            ],
          },
        ],
      },
      en: {
        title: '13. Secret Objectives (Optional Module)',
        summary: 'Twelve-card deck dealt 2-without-replacement in Year 0 (20s pick), hidden until Year 12 final scoring.',
        sections: [
          {
            heading: 'Private Deal & Disclosure',
            paragraphs: [
              'When enabled, each player privately receives 2 cards from the deterministically shuffled 12-card deck and has 20 seconds to keep 1. Objectives remain private to their owner until Year 12 scoring disclosure.'
            ],
          },
          {
            heading: 'All Twelve Objective Cards (+900 to +1,100 Legacy)',
            paragraphs: [
              'Industrial King (+1,000): Controller of >= 4 Industrial tiles at L2+. Green Architect (+1,000): Prestige >= 350 and no Industrial tile >= 50%. Ghost of Wall Street (+900): Hold 10%–40% in >= 7 tiles.',
              'Supreme Leader (+1,100): Complete a full regular 3-year Mayoral term without midterm removal, ending outside Recession, with positive city revenue growth (> baseline) OR >= $400 operating budget increase (excluding campaign receipts). Cash Fortress (+900): Cash >= $3,000, $0 debt, Controller of >= 4 built tiles. Supply Chain Network (+1,000): >= 50% in at least one R, I, C, P, and Hub.',
              'Transit Tycoon (+1,000): Controller of >= 2 Hubs and >= $800 cumulative Hub revenue. City Creditor (+950): >= $250 qualifying P2P interest from >= 2 borrowers (loans >= $300). District Baron (+1,000): > 50% in >= 4 buildable plots in one district.',
              'Recession Hunter (+900): Win >= 2 liquidation lots OR collect >= 1 insurance payout. Guardian of Justice (+950): >= 1 successful Mayor audit OR Credit 850 with >= $200 Bank interest paid. Professional Manager (+1,000): >= $600 qualifying CEO delegation management fees.'
            ],
          },
        ],
      },
    },
    {
      id: 'scoring',
      vi: {
        title: '14. Tính điểm Năm 12, Kết nối lại & Phát lại',
        summary: 'Công thức Điểm Di sản (Legacy), phân định hòa, mất kết nối/Bot thích nghi và tệp phát lại tất định.',
        sections: [
          {
            heading: 'Bảng tính Điểm Di sản cuối Năm 12',
            paragraphs: [
              'Điểm Di sản (LegacyScore) = Tiền mặt cuối kỳ + Tổng định giá cổ phần bất động sản (mỗi ô làm tròn xuống từ Vfinal × tỷ lệ sở hữu, với Vfinal = floor(0,60 × Book + 0,40 × max(0, tổng lãi 3 năm gần nhất))) + Khoản phải thu P2P hợp lệ − Tổng nợ Ngân hàng & P2P + Uy tín (Prestige) + Thưởng Mục tiêu bí mật đạt được − Phạt phá sản Chương 11 ($500 mỗi lần, giảm còn $200 mỗi lần nếu Tài sản ròng cuối kỳ ≥ $3.000 và không có nợ quá hạn). Điểm Tín dụng không cộng thưởng trực tiếp vào Điểm Di sản.',
              'Thứ tự phân định hòa chính xác: (1) Điểm Di sản cao hơn → (2) Điểm Tín dụng cao hơn → (3) Tiền mặt cuối kỳ cao hơn → (4) Uy tín cao hơn. Nếu bằng nhau cả 4 tiêu chí, những người chơi đó chia sẻ cùng một thứ hạng (đồng hạng).'
            ],
          },
          {
            heading: 'Mất kết nối, Kết nối lại & Phát lại tất định',
            paragraphs: [
              'Trong phòng nhiều máy, hãy sao chép mã ghế (Copy token) để kết nối lại đúng ghế của bạn nếu đứt mạng. Nếu vắng mặt kéo dài, hệ thống có thể chuyển sang Bot thích nghi (Adaptive takeover) và trả lại quyền điều khiển ngay khi bạn kết nối lại.',
              'Tệp phát lại đầy đủ (Replay JSON) chỉ mở tải sau khi kết thúc Năm 12 để bảo vệ lệnh kín trong ván. Cùng một chuỗi lệnh trên cùng seed và cấu hình luôn tái lập chính xác từng con số bất kể ngôn ngữ hiển thị hay ảnh đại diện.'
            ],
          },
        ],
      },
      en: {
        title: '14. Year 12 Scoring, Reconnect & Deterministic Replay',
        summary: 'Legacy Score components, Chapter 11 deductions, exact tie-breakers with shared ranks, reconnect, and replay.',
        sections: [
          {
            heading: 'Year 12 Legacy Score & Tie-Breaks',
            paragraphs: [
              'LegacyScore = Ending Cash + Property Valuation (sum of floor(Vfinal × share ratio), where Vfinal = floor(0.60 × Book + 0.40 × max(0, last 3 years profit))) + Valid P2P Receivables − Total Bank & P2P Debt + Prestige + Completed Secret Objective Bonus − Chapter 11 Bankruptcy Deduction ($500 per event, reduced to $200 per event when terminal Net Worth >= $3,000 with no overdue debt). There is no general Credit Score bonus added to LegacyScore.',
              'Exact ranking order: (1) Higher Legacy Score → (2) Higher Credit Score → (3) Higher Ending Cash → (4) Higher Prestige. Players tied on all four criteria share the exact same rank.'
            ],
          },
          {
            heading: 'Reconnection & Deterministic Replay',
            paragraphs: [
              'In Multiplayer Rooms, copy your private seat token to reconnect into your exact seat after a disconnect. Extended absence transitions to Adaptive takeover and returns control immediately upon rejoin.',
              'Full Replay JSON unlocks after Year 12 game_over so in-progress hidden bids and offers stay protected. Identical ordered commands with the same seed and config always replay identically regardless of UI language or player portraits.'
            ],
          },
        ],
      },
    },
  ];

  function t(key, params) {
    const dict = STRINGS[currentLocale] || STRINGS.en;
    let template = Object.hasOwn(dict, key) ? dict[key] : (STRINGS.en[key] ?? key);
    if (params && typeof params === 'object') {
      for (const [k, v] of Object.entries(params)) {
        template = template.replaceAll(`{${k}}`, String(v));
      }
    }
    return template;
  }

  function getRoleMeta(roleId) {
    const map = ROLE_LABELS[currentLocale] || ROLE_LABELS.en;
    return map[roleId] || ROLE_LABELS.en[roleId] || { name: String(roleId), summary: '' };
  }

  function getObjectiveMeta(objId) {
    const map = OBJECTIVE_LABELS[currentLocale] || OBJECTIVE_LABELS.en;
    return map[objId] || OBJECTIVE_LABELS.en[objId] || { name: String(objId), points: 0, desc: '' };
  }

  function getEventMeta(eventId) {
    const map = EVENT_LABELS[currentLocale] || EVENT_LABELS.en;
    return map[eventId] || EVENT_LABELS.en[eventId] || { name: String(eventId), summary: '' };
  }

  function getBuildingLabel(type) {
    if (type === 'R') return t('bldgR');
    if (type === 'I') return t('bldgI');
    if (type === 'C') return t('bldgC');
    if (type === 'P') return t('bldgP');
    return String(type ?? '');
  }

  function getMacroLabel(macroState) {
    if (macroState === 'recovery') return t('macroRecovery');
    if (macroState === 'boom') return t('macroBoom');
    if (macroState === 'overheat') return t('macroOverheat');
    if (macroState === 'recession') return t('macroRecession');
    return String(macroState ?? '');
  }

  function getTileDisplayName(tile) {
    if (!tile) return '';
    if (tile.index === 0) return t('tileCorner0');
    if (tile.index === 8) return t('tileCorner8');
    if (tile.index === 16) return t('tileCorner16');
    if (tile.index === 24) return t('tileCorner24');
    if (tile.kind === 'hub') return t('tileHub', { d: tile.district ?? '' });
    return t('tilePlot', { i: String(tile.index).padStart(2, '0') });
  }

  function getRulebookChapters(localeOverride) {
    const loc = localeOverride === 'vi' || localeOverride === 'en' ? localeOverride : currentLocale;
    return RULEBOOK_CHAPTERS.map((ch) => ({
      id: ch.id,
      ...(ch[loc] || ch.en),
    }));
  }

  function searchRulebook(query, localeOverride) {
    const chapters = getRulebookChapters(localeOverride);
    const q = normalizeSearch(query).trim();
    if (!q) return chapters.map((ch) => ({ chapter: ch, matchCount: 0 }));
    const results = [];
    for (const ch of chapters) {
      let count = 0;
      const haystacks = [ch.title, ch.summary];
      for (const sec of ch.sections) {
        haystacks.push(sec.heading, ...sec.paragraphs);
      }
      for (const text of haystacks) {
        const norm = normalizeSearch(text);
        let idx = 0;
        while ((idx = norm.indexOf(q, idx)) !== -1) {
          count++;
          idx += q.length;
        }
      }
      if (count > 0) {
        results.push({ chapter: ch, matchCount: count });
      }
    }
    return results;
  }

  const DECREE_KIND_LABELS = {
    en: {
      subsidy: 'Subsidy (1.15×)',
      inspection: 'Inspection (0.85×)',
      stimulus: 'Economic Stimulus',
      rate_adjustment: 'Interest Rate Adjustment',
      embezzlement: 'Secret Embezzlement',
    },
    vi: {
      subsidy: 'Trợ cấp (1,15×)',
      inspection: 'Thanh tra (0,85×)',
      stimulus: 'Gói kích cầu',
      rate_adjustment: 'Điều chỉnh lãi suất',
      embezzlement: 'Tham ô kín',
    },
  };

  const DECREE_STATUS_LABELS = {
    en: {
      pending_veto: 'Pending veto',
      enacted: 'Enacted',
      vetoed: 'Vetoed',
    },
    vi: {
      pending_veto: 'Chờ phủ quyết',
      enacted: 'Đang hiệu lực',
      vetoed: 'Bị phủ quyết',
    },
  };

  const ESCROW_PURPOSE_LABELS = {
    en: {
      sealed_bid: 'Sealed auction bid',
      liquidation_bid: 'Liquidation auction bid',
      construction_order: 'Construction',
      construction_coinvest: 'Co-investment',
      covert_action: 'Covert action',
      election_campaign: 'Election campaign',
      wager_stake: 'Wager stake',
    },
    vi: {
      sealed_bid: 'Đấu giá kín',
      liquidation_bid: 'Đấu giá thanh lý',
      construction_order: 'Xây dựng',
      construction_coinvest: 'Đồng đầu tư',
      covert_action: 'Hành động kín',
      election_campaign: 'Vận động bầu cử',
      wager_stake: 'Tiền cược',
    },
  };

  const ORDER_STATUS_LABELS = {
    en: {
      open: 'Open',
      pending: 'Pending',
      signed: 'Signed',
      accepted: 'Accepted',
      rejected: 'Rejected',
      cancelled: 'Cancelled',
      expired: 'Expired',
      active: 'Active',
      executed: 'Executed',
      repaid: 'Repaid',
      completed: 'Completed',
      won_primary: 'Won (primary)',
      won_backup: 'Won (backup)',
      lost: 'Outbid',
      cancelled_ceo_change: 'Cancelled (CEO changed)',
      cancelled_insufficient_votes: 'Cancelled (votes)',
      defaulted_collateral_seized: 'Defaulted (collateral seized)',
      defaulted_written_off: 'Defaulted (written off)',
    },
    vi: {
      open: 'Đang mở',
      pending: 'Đang chờ',
      signed: 'Đã ký',
      accepted: 'Đã chấp nhận',
      rejected: 'Bị từ chối',
      cancelled: 'Đã hủy',
      expired: 'Hết hạn',
      active: 'Đang hiệu lực',
      executed: 'Đã thực thi',
      repaid: 'Đã trả đủ',
      completed: 'Hoàn tất',
      won_primary: 'Trúng ô chính',
      won_backup: 'Trúng dự phòng',
      lost: 'Thua đấu giá',
      cancelled_ceo_change: 'Hủy (đổi điều hành)',
      cancelled_insufficient_votes: 'Hủy (không đủ phiếu)',
      defaulted_collateral_seized: 'Vỡ nợ (tịch thu thế chấp)',
      defaulted_written_off: 'Vỡ nợ (xóa sổ)',
    },
  };

  const CONNECTION_STATUS_LABELS = {
    en: {
      connected: 'Connected',
      disconnected: 'Disconnected',
      adaptive_takeover: 'AI Takeover',
    },
    vi: {
      connected: 'Đang kết nối',
      disconnected: 'Mất kết nối',
      adaptive_takeover: 'Bot thay thế',
    },
  };

  const COVERT_KIND_LABELS = {
    en: {
      security: 'Internal security',
      strike: 'Strike',
      audit: 'Mayor audit',
      no_confidence: 'No-confidence motion',
      antitrust: 'Antitrust lawsuit',
    },
    vi: {
      security: 'Bảo vệ nội bộ',
      strike: 'Đình công',
      audit: 'Kiểm toán Thị trưởng',
      no_confidence: 'Kiến nghị bất tín nhiệm',
      antitrust: 'Kiện chống độc quyền',
    },
  };

  const LEDGER_KIND_LABELS = {
    en: {
      game_initialized: 'Game initialized',
      land_draft_purchase: 'Land drafted',
      land_draft_timeout_selection: 'Land auto-drafted (timeout)',
      role_selected: 'Role selected',
      role_timeout_selection: 'Role auto-selected (timeout)',
      objective_selected: 'Secret objective locked',
      objective_timeout_selection: 'Objective auto-locked (timeout)',
      year_started: 'Year started',
      annual_event_triggered: 'Annual event active',
      auction_won: 'Sealed auction won',
      auction_lost: 'Sealed auction outbid',
      liquidation_lot_won: 'Liquidation lot won',
      building_changed: 'Construction completed',
      ceo_changed: 'Controller / CEO changed',
      park_prestige_awarded: 'Park prestige awarded',
      market_tile_settled: 'Tile market settled',
      tile_dividend_paid: 'Dividend paid',
      tile_loss_charged: 'Operating loss charged',
      bank_borrowed: 'Bank loan drawn',
      bank_repaid: 'Bank loan repaid',
      bank_interest_charged: 'Bank interest charged',
      credit_score_changed: 'Credit score updated',
      wealth_tax_paid: 'Wealth tax paid',
      heat_updated: 'City Heat updated',
      insurance_purchased: 'Recession insurance bought',
      insurance_cancelled_refund: 'Excess insurance cancelled (80% refund)',
      insurance_payout: 'Recession insurance paid',
      rescue_borrowed: 'Rescue loan issued',
      stake_liquidated: 'Stake liquidated to Bank',
      chapter11_restructuring: 'Chapter 11 restructuring',
      election_resolved: 'Mayoral election resolved',
      term_opened: 'Mayoral term opened',
      term_closed: 'Mayoral term closed',
      mayor_decree_issued: 'Mayor decree issued',
      veto_vote_recorded: 'Veto vote recorded',
      mayor_decree_enacted: 'Mayor decree enacted',
      mayor_decree_vetoed: 'Mayor decree vetoed',
      security_blocked_strike: 'Security blocked strike',
      strike_executed: 'Strike executed',
      audit_clean: 'Audit clean',
      audit_mayor_removed: 'Mayor removed by audit',
      no_confidence_vote_recorded: 'No-confidence vote recorded',
      no_confidence_passed: 'No-confidence passed',
      antitrust_vote_recorded: 'Antitrust vote recorded',
      antitrust_forced_sale_ordered: 'Antitrust forced sale ordered',
      direct_trade_executed: 'Direct share trade executed',
      conditional_construction_signed: 'Conditional construction signed',
      p2p_loan_disbursed: 'P2P loan disbursed',
      p2p_loan_repaid_voluntary: 'P2P loan repaid',
      p2p_collateral_seized: 'P2P collateral seized',
      ceo_delegation_signed: 'CEO delegation signed',
      ceo_delegation_terminated: 'CEO delegation terminated',
      final_scoring_completed: 'Year 12 final scoring completed',
    },
    vi: {
      game_initialized: 'Khởi tạo bàn chơi',
      land_draft_purchase: 'Chọn mua đất Năm 0',
      land_draft_timeout_selection: 'Tự chọn đất (hết giờ)',
      role_selected: 'Đã chọn vai trò',
      role_timeout_selection: 'Tự chọn vai trò (hết giờ)',
      objective_selected: 'Đã khóa mục tiêu bí mật',
      objective_timeout_selection: 'Tự khóa mục tiêu (hết giờ)',
      year_started: 'Bắt đầu năm mới',
      annual_event_triggered: 'Kích hoạt sự kiện kinh tế',
      auction_won: 'Trúng đấu giá kín',
      auction_lost: 'Thua đấu giá kín',
      liquidation_lot_won: 'Trúng đấu giá thanh lý',
      building_changed: 'Hoàn tất xây dựng/nâng cấp',
      ceo_changed: 'Thay đổi Người nắm quyền / Điều hành',
      park_prestige_awarded: 'Cộng Uy tín công viên',
      market_tile_settled: 'Quyết toán thị trường ô đất',
      tile_dividend_paid: 'Chi trả cổ tức',
      tile_loss_charged: 'Chia lỗ vận hành',
      bank_borrowed: 'Vay Ngân hàng',
      bank_repaid: 'Trả nợ Ngân hàng',
      bank_interest_charged: 'Thu lãi vay Ngân hàng',
      credit_score_changed: 'Cập nhật Điểm Tín dụng',
      wealth_tax_paid: 'Nộp thuế tài sản',
      heat_updated: 'Cập nhật Sức nóng thành phố',
      insurance_purchased: 'Mua bảo hiểm suy thoái',
      insurance_cancelled_refund: 'Hủy bảo hiểm vượt hạn mức (hoàn 80%)',
      insurance_payout: 'Chi trả bồi thường bảo hiểm',
      rescue_borrowed: 'Vay cứu trợ bắt buộc',
      stake_liquidated: 'Thanh lý cổ phần về Ngân hàng',
      chapter11_restructuring: 'Tái cơ cấu Chương 11',
      election_resolved: 'Công bố kết quả bầu cử Thị trưởng',
      term_opened: 'Mở nhiệm kỳ Thị trưởng mới',
      term_closed: 'Kết thúc nhiệm kỳ Thị trưởng',
      mayor_decree_issued: 'Thị trưởng ban hành sắc lệnh',
      veto_vote_recorded: 'Ghi nhận phiếu phủ quyết',
      mayor_decree_enacted: 'Sắc lệnh chính thức có hiệu lực',
      mayor_decree_vetoed: 'Sắc lệnh bị phủ quyết',
      security_blocked_strike: 'Bảo vệ chặn đứng cuộc đình công',
      strike_executed: 'Đình công được thực thi',
      audit_clean: 'Kiểm toán không phát hiện sai phạm',
      audit_mayor_removed: 'Bãi nhiệm Thị trưởng sau kiểm toán',
      no_confidence_vote_recorded: 'Ghi nhận phiếu bất tín nhiệm',
      no_confidence_passed: 'Thông qua bãi nhiệm bất tín nhiệm',
      antitrust_vote_recorded: 'Ghi nhận phiếu chống độc quyền',
      antitrust_forced_sale_ordered: 'Ban hành lệnh buộc bán cổ phần',
      direct_trade_executed: 'Hoàn tất giao dịch cổ phần trực tiếp',
      conditional_construction_signed: 'Đã ký hợp đồng xây dựng có điều kiện',
      p2p_loan_disbursed: 'Giải ngân khoản vay P2P',
      p2p_loan_repaid_voluntary: 'Trả gốc khoản vay P2P',
      p2p_collateral_seized: 'Tịch thu cổ phần thế chấp P2P',
      ceo_delegation_signed: 'Đã ký ủy quyền CEO',
      ceo_delegation_terminated: 'Chấm dứt hợp đồng thuê CEO',
      final_scoring_completed: 'Hoàn tất chấm điểm Năm 12',
    },
  };

  const API_ERROR_LABELS = {
    en: {
      INSUFFICIENT_FREE_CASH: 'Not enough free cash for this order.',
      INSUFFICIENT_AP: 'You have 0 AP remaining this year.',
      BID_BELOW_MINIMUM: 'Bid is below the configured minimum auction price.',
      BID_TOO_LOW: 'Bid is below the configured minimum auction price.',
      INVALID_BID_AMOUNT: 'Bid amount must be a positive whole dollar integer.',
      DUPLICATE_PRIMARY_TILE: 'You already have a pending sealed bid targeting that primary tile this year.',
      DUPLICATE_PRIMARY_BID: 'You already have a pending sealed bid targeting that primary tile this year.',
      DUPLICATE_BACKUP_TILE: 'You already have a pending sealed bid using that backup tile this year.',
      DUPLICATE_BACKUP_BID: 'You already have a pending sealed bid using that backup tile this year.',
      BACKUP_SAME_AS_PRIMARY: 'Backup tile must differ from the primary tile.',
      DUPLICATE_TILE_IN_BID: 'Backup tile must differ from the primary tile.',
      INCOMPLETE_BACKUP_BID: 'Provide both a backup tile and a backup bid amount together.',
      PRIMARY_TILE_OWNED: 'That primary plot is already owned.',
      BACKUP_TILE_OWNED: 'The selected backup plot is already owned.',
      TILE_ALREADY_OWNED: 'That plot is already owned.',
      INVALID_PRIMARY_TILE: 'Selected primary tile is not purchasable.',
      INVALID_BACKUP_TILE: 'Selected backup tile is not purchasable.',
      BID_BELOW_LIQUIDATION_FLOOR: 'Liquidation bid is below the lot floor price.',
      DUPLICATE_LIQUIDATION_BID: 'You already have a pending bid on that liquidation lot.',
      AMBIGUOUS_LIQUIDATION_LOT: 'Multiple open liquidation lots exist on this tile; select a specific lot.',
      LIQUIDATION_AUCTIONS_CLOSED: 'Public liquidation auctions have already closed for this year.',
      LIQUIDATION_AUCTIONS_ALREADY_CLOSED: 'Public liquidation auctions have already closed for this year.',
      DEFENDANT_EXCLUDED_FROM_FORCED_SALE: 'The antitrust defendant cannot bid on their own forced-sale shares.',
      INVALID_PHASE: 'This action is not allowed in the current game stage.',
      PHASE_CLOCK_EXPIRED: 'The phase timer has expired; orders are locked for settlement.',
      NOT_ACTING_CEO: 'Only the tile’s Acting CEO may issue construction orders.',
      NOT_OWNER_CEO: 'Only the tile’s Controller (ownerCEO) may perform this action.',
      TILE_ACQUIRED_THIS_YEAR: 'Plots acquired this year cannot begin construction until next year.',
      TILE_ACTION_ALREADY_USED: 'This plot already has a construction order this year.',
      TILE_ALREADY_ACTED_THIS_YEAR: 'This plot already resolved a construction action this year.',
      TILE_ALREADY_BUILT: 'This plot already has a building; choose Upgrade instead.',
      MAX_LEVEL_REACHED: 'This building has already reached its maximum level.',
      TILE_NOT_BUILDABLE: 'This tile cannot be developed with buildings.',
      TILE_EMPTY: 'This tile has no building to upgrade or demolish.',
      BANK_OWNED_NO_CONSTRUCTION: 'Bank-owned tiles cannot be built on.',
      TILE_BUILD_CONTRACT_LOCKED: 'This tile is locked under a signed construction contract through Step 2.',
      HIRED_CEO_LIMIT_EXCEEDED: 'Construction cost exceeds the hired CEO spend limit.',
      HIRED_CEO_CANNOT_DEMOLISH: 'A hired CEO cannot demolish the owner’s building.',
      COINVEST_EXCEEDS_COST: 'Co-investor funding exceeds the effective project cost.',
      COINVESTOR_INSUFFICIENT_FREE_CASH: 'A co-investor does not have enough free cash to cover the commitment.',
      RECESSION_BLOCKS_BORROWING: 'Voluntary Bank borrowing is suspended during Recession.',
      RECESSION_BORROWING_BLOCKED: 'Voluntary Bank borrowing is suspended during Recession.',
      EXCEEDS_CREDIT_LIMIT: 'Loan exceeds your current Bank borrowing limit.',
      EXCEEDS_MAX_DEBT: 'Loan exceeds your current Bank borrowing limit.',
      EXCEEDS_BANK_DEBT: 'Repayment exceeds your current Bank debt.',
      LOAN_BAN_ACTIVE: 'Bank borrowing is temporarily banned after Chapter 11 restructuring.',
      INSURANCE_SALES_CLOSED: 'Recession insurance sales are closed (Heat >= 85 or Recession active).',
      INSURANCE_CLOSED_HIGH_HEAT: 'Recession insurance closes at Heat 85 or higher.',
      INSURANCE_LIMIT_EXCEEDED: 'You have reached your eligible insurance policy limit.',
      INSURANCE_DISABLED: 'Recession insurance is disabled in this table’s settings.',
      DECREE_WINDOW_CLOSED: 'Mayor decrees may only be issued during the Phase 1 decree window.',
      DECREE_CATEGORY_ALREADY_ISSUED: 'You already issued a decree in that category this year.',
      DECREE_STAGE_ACTIVE: 'Waiting for the sitting Mayor to finish Phase 1 decrees or for the timer to expire.',
      PHASE1_DECREES_IN_PROGRESS: 'Phase 2 commands open once the Mayor’s Phase 1 decree stage closes.',
      VETO_WINDOW_CLOSED: 'The 30-second veto window has already closed.',
      ELECTION_PENDING: 'Complete the Mayoral election before taking Phase 2 actions.',
      NO_ELECTION_PENDING: 'No Mayoral election is currently open.',
      DUPLICATE_ELECTION_BALLOT: 'You have already submitted your secret ballot for this election.',
      NOT_SITTING_MAYOR: 'Only the sitting Mayor may perform this action.',
      NO_ACTIVE_MAYOR: 'There is no sitting Mayor right now.',
      MAYOR_CANNOT_VETO: 'The sitting Mayor cannot vote to veto their own decree.',
      MAYOR_CANNOT_VOTE: 'The sitting Mayor cannot vote on this motion.',
      MAYOR_CANNOT_FILE_NO_CONFIDENCE: 'The sitting Mayor cannot file a no-confidence motion against themselves.',
      INSUFFICIENT_CITY_BUDGET: 'Actual city budget is insufficient for that decree.',
      EXCEEDS_EMBEZZLEMENT_CAP: 'Amount exceeds the annual embezzlement limit.',
      EXCEEDS_STIMULUS_LIMIT: 'Amount exceeds the stimulus decree limit.',
      CONSECUTIVE_INSPECTION_TARGET: 'Cannot inspect the same target two years in a row.',
      EMBEZZLEMENT_BLOCKED_YEAR12: 'Embezzlement is prohibited in Year 12.',
      NO_CONFIDENCE_BLOCKED_YEAR12: 'No-confidence motions cannot be filed in Year 12.',
      ANTITRUST_BLOCKED_YEAR12: 'Antitrust lawsuits cannot be filed in Year 12.',
      CANNOT_SUE_SELF: 'You cannot file an antitrust lawsuit against yourself.',
      DEFENDANT_NOT_ANTITRUST_ELIGIBLE: 'That player does not meet either antitrust threshold from the prior settled year.',
      DEFENDANT_CANNOT_VOTE: 'The defendant cannot vote on their own antitrust case.',
      TILE_STRIKE_IMMUNE: 'That tile has strike immunity this year.',
      DUPLICATE_STRIKE_ORDER: 'You already submitted a strike order on that tile this year.',
      DUPLICATE_AUDIT_ORDER: 'You already submitted an audit order this year.',
      DUPLICATE_NO_CONFIDENCE_ORDER: 'A no-confidence motion is already open this year.',
      INSUFFICIENT_UNRESTRICTED_SHARES: 'Not enough unrestricted shares available on that tile.',
      EXCEEDS_POST_SALE_DEBT_LIMIT: 'That share transfer would leave the seller above their Bank borrowing limit.',
      EXCEEDS_POST_PLEDGE_DEBT_LIMIT: 'Pledging those shares would leave the borrower above their Bank borrowing limit.',
      INSUFFICIENT_COLLATERAL_SHARES: 'Borrower does not have enough unrestricted shares to pledge.',
      SHARES_ALREADY_ENCUMBERED: 'Those shares are already encumbered by a loan or forced sale.',
      CROSS_DISTRICT_HUB_REQUIRED: 'Cross-district supply contracts require an active Transit Hub.',
      TRADE_OFFER_NOT_FOUND: 'That trade offer is no longer available.',
      TRADE_OFFER_NOT_OPEN: 'That trade offer is no longer open.',
      CONTRACT_OFFER_NOT_FOUND: 'That construction contract offer is no longer available.',
      CONTRACT_OFFER_NOT_OPEN: 'That construction contract offer is no longer open.',
      P2P_LOAN_OFFER_NOT_FOUND: 'That P2P loan offer is no longer available.',
      P2P_LOAN_OFFER_NOT_OPEN: 'That P2P loan offer is no longer open.',
      P2P_LOAN_NOT_FOUND: 'That P2P loan could not be found.',
      P2P_LOAN_NOT_ACTIVE: 'That P2P loan is no longer active.',
      EXCEEDS_P2P_PRINCIPAL: 'Repayment exceeds the remaining P2P loan principal.',
      PLAYERS_NOT_READY: 'Waiting for all connected human players to mark Ready or for the timer to finish.',
      NOT_YOUR_TURN: 'It is not currently your draft turn.',
      DRAFT_TURN_ACTIVE: 'Waiting for the active player to draft a plot or for the timer to expire.',
      ROLE_DRAFT_TURN_ACTIVE: 'Waiting for the active player to pick a role or for the timer to expire.',
      OBJECTIVE_DRAFT_ACTIVE: 'Waiting for players to choose their secret objective or for the timer to expire.',
      ROOM_NOT_FOUND: 'No active room matched that code or game ID. Refresh active sessions and check the code.',
      GAME_NOT_FOUND: 'That table could not be found. Refresh active sessions to pick an active table.',
      SEAT_TOKEN_REQUIRED: 'A valid seat token is required. Paste your saved seat token to reconnect.',
      INVALID_SEAT_TOKEN: 'That seat token was not recognized for this room. Check your saved token and try again.',
      SEAT_TOKEN_MISMATCH: 'That seat token belongs to a different seat. Reconnect with the matching room code and token.',
      SEAT_UNCLAIMED: 'That seat has not been claimed yet. Join an open seat first.',
      SEAT_IS_BOT: 'That seat is controlled by a bot. Choose an open human seat instead.',
      ROOM_FULL: 'All human seats in this room are already claimed. If you already have a seat, reconnect using your saved seat token.',
      SEAT_ALREADY_CLAIMED: 'That seat is already claimed; reconnect using your saved seat token.',
      NOT_A_MULTIPLAYER_ROOM: 'That table is a local Hotseat session. Open it directly from Active Sessions below.',
      CROSS_SEAT_CONNECTION_FORBIDDEN: 'In multiplayer rooms, you can only change your own seat connection.',
      BOT_SEAT_CONNECTION_FIXED: 'Bot seats cannot be manually disconnected or reconnected.',
      PLAYER_DISCONNECTED: 'Reconnect your seat before submitting commands.',
      ADAPTIVE_TAKEOVER_ACTIVE: 'Reconnect your seat to resume manual control from Adaptive AI.',
      CROSS_SEAT_AVATAR_FORBIDDEN: 'In multiplayer rooms, you can only change your own portrait.',
      REPLAY_UNAVAILABLE_IN_PROGRESS: 'Full replay export unlocks at Year 12 game_over to protect hidden bids and offers.',
      INVALID_REPLAY: 'That JSON is not a valid Metropolis Syndicate replay bundle. Paste the full exported JSON and try again.',
      INVALID_REQUEST: 'Request fields are missing or invalid. Review your inputs and try again.',
      INVALID_COMMAND: 'Order details are invalid or unsupported for the current state.',
    },
    vi: {
      INSUFFICIENT_FREE_CASH: 'Tiền khả dụng không đủ để thực hiện lệnh này.',
      INSUFFICIENT_AP: 'Bạn đã dùng hết Điểm hành động (0 AP) trong năm nay.',
      BID_BELOW_MINIMUM: 'Mức giá đấu thấp hơn mức tối thiểu theo cấu hình hiện tại.',
      BID_TOO_LOW: 'Mức giá đấu thấp hơn mức tối thiểu theo cấu hình hiện tại.',
      INVALID_BID_AMOUNT: 'Giá đấu phải là số tiền nguyên dương hợp lệ.',
      DUPLICATE_PRIMARY_TILE: 'Bạn đã có phiếu đấu kín đang chờ cho ô chính này trong năm nay.',
      DUPLICATE_PRIMARY_BID: 'Bạn đã có phiếu đấu kín đang chờ cho ô chính này trong năm nay.',
      DUPLICATE_BACKUP_TILE: 'Bạn đã dùng ô này làm ô dự phòng trong một phiếu đấu kín khác năm nay.',
      DUPLICATE_BACKUP_BID: 'Bạn đã dùng ô này làm ô dự phòng trong một phiếu đấu kín khác năm nay.',
      BACKUP_SAME_AS_PRIMARY: 'Ô dự phòng phải khác ô đấu giá chính.',
      DUPLICATE_TILE_IN_BID: 'Ô dự phòng phải khác ô đấu giá chính.',
      INCOMPLETE_BACKUP_BID: 'Vui lòng cung cấp đầy đủ cả ô dự phòng và giá đấu dự phòng.',
      PRIMARY_TILE_OWNED: 'Ô đấu giá chính này đã có chủ sở hữu.',
      BACKUP_TILE_OWNED: 'Ô dự phòng bạn chọn đã có chủ sở hữu.',
      TILE_ALREADY_OWNED: 'Ô đất này đã có chủ sở hữu.',
      INVALID_PRIMARY_TILE: 'Ô đấu giá chính không thể mua.',
      INVALID_BACKUP_TILE: 'Ô dự phòng không hợp lệ.',
      BID_BELOW_LIQUIDATION_FLOOR: 'Giá đấu thanh lý thấp hơn giá sàn của lô.',
      DUPLICATE_LIQUIDATION_BID: 'Bạn đã đặt giá cho lô thanh lý này.',
      AMBIGUOUS_LIQUIDATION_LOT: 'Ô này có nhiều lô thanh lý mở; hãy chọn đúng mã lô.',
      LIQUIDATION_AUCTIONS_CLOSED: 'Cửa sổ đấu giá thanh lý công khai năm nay đã đóng.',
      LIQUIDATION_AUCTIONS_ALREADY_CLOSED: 'Cửa sổ đấu giá thanh lý công khai năm nay đã đóng.',
      DEFENDANT_EXCLUDED_FROM_FORCED_SALE: 'Bị đơn chống độc quyền không được đấu giá mua lại cổ phần bị buộc bán của chính mình.',
      INVALID_PHASE: 'Thao tác này không được phép ở giai đoạn hiện tại.',
      PHASE_CLOCK_EXPIRED: 'Đồng hồ pha đã hết giờ; lệnh đã khóa chờ quyết toán.',
      NOT_ACTING_CEO: 'Chỉ Người điều hành (Acting CEO) của ô mới được gửi lệnh xây dựng.',
      NOT_OWNER_CEO: 'Chỉ Người nắm quyền (ownerCEO) của ô mới có quyền thực hiện thao tác này.',
      TILE_ACQUIRED_THIS_YEAR: 'Ô vừa mua trong năm nay chỉ được xây dựng từ năm sau.',
      TILE_ACTION_ALREADY_USED: 'Ô này đã có một lệnh xây dựng trong năm nay.',
      TILE_ALREADY_ACTED_THIS_YEAR: 'Ô này đã xử lý một lệnh xây dựng trong năm nay.',
      TILE_ALREADY_BUILT: 'Ô này đã có công trình; hãy chọn Nâng cấp.',
      MAX_LEVEL_REACHED: 'Công trình đã đạt cấp độ tối đa.',
      TILE_NOT_BUILDABLE: 'Ô này không thể xây dựng công trình.',
      TILE_EMPTY: 'Ô này chưa có công trình để nâng cấp hoặc phá dỡ.',
      BANK_OWNED_NO_CONSTRUCTION: 'Không thể xây dựng trên ô do Ngân hàng nắm giữ.',
      TILE_BUILD_CONTRACT_LOCKED: 'Ô này đang khóa theo hợp đồng xây dựng đã ký đến hết Bước 2.',
      HIRED_CEO_LIMIT_EXCEEDED: 'Chi phí xây dựng vượt quá hạn mức chi của CEO được thuê.',
      HIRED_CEO_CANNOT_DEMOLISH: 'CEO được thuê không được quyền phá dỡ công trình của chủ sở hữu.',
      COINVEST_EXCEEDS_COST: 'Tổng mức đồng góp vốn vượt quá chi phí thực tế của công trình.',
      COINVESTOR_INSUFFICIENT_FREE_CASH: 'Một bên đồng góp vốn không đủ tiền khả dụng để đáp ứng cam kết.',
      RECESSION_BLOCKS_BORROWING: 'Tạm ngừng vay Ngân hàng tự nguyện trong giai đoạn Suy thoái.',
      RECESSION_BORROWING_BLOCKED: 'Tạm ngừng vay Ngân hàng tự nguyện trong giai đoạn Suy thoái.',
      EXCEEDS_CREDIT_LIMIT: 'Khoản vay vượt quá hạn mức vay Ngân hàng hiện tại của bạn.',
      EXCEEDS_MAX_DEBT: 'Khoản vay vượt quá hạn mức vay Ngân hàng hiện tại của bạn.',
      EXCEEDS_BANK_DEBT: 'Số tiền trả vượt quá dư nợ Ngân hàng hiện tại của bạn.',
      LOAN_BAN_ACTIVE: 'Bạn đang trong thời gian cấm vay sau tái cơ cấu Chương 11.',
      INSURANCE_SALES_CLOSED: 'Cửa mua bảo hiểm suy thoái đang đóng (Sức nóng ≥ 85 hoặc đang Suy thoái).',
      INSURANCE_CLOSED_HIGH_HEAT: 'Cửa mua bảo hiểm suy thoái đóng khi Sức nóng đạt từ 85 trở lên.',
      INSURANCE_LIMIT_EXCEEDED: 'Bạn đã đạt giới hạn số hợp đồng bảo hiểm đủ điều kiện.',
      INSURANCE_DISABLED: 'Mô-đun bảo hiểm suy thoái đang tắt ở bàn này.',
      DECREE_WINDOW_CLOSED: 'Sắc lệnh Thị trưởng chỉ được ban hành trong cửa sổ Pha 1.',
      DECREE_CATEGORY_ALREADY_ISSUED: 'Bạn đã ban hành sắc lệnh thuộc nhóm này trong năm nay.',
      DECREE_STAGE_ACTIVE: 'Đang chờ Thị trưởng hoàn tất sắc lệnh Pha 1 hoặc hết giờ.',
      PHASE1_DECREES_IN_PROGRESS: 'Lệnh Pha 2 chỉ mở sau khi Thị trưởng hoàn tất Pha 1 Sắc lệnh.',
      VETO_WINDOW_CLOSED: 'Cửa sổ phủ quyết 30 giây đã khép lại.',
      ELECTION_PENDING: 'Cần hoàn tất cuộc bầu cử Thị trưởng trước khi sang Pha 2.',
      NO_ELECTION_PENDING: 'Hiện không có cuộc bầu cử nào đang mở.',
      DUPLICATE_ELECTION_BALLOT: 'Bạn đã gửi phiếu bầu cử kín trong năm nay.',
      NOT_SITTING_MAYOR: 'Chỉ Thị trưởng đương nhiệm mới có quyền thực hiện thao tác này.',
      NO_ACTIVE_MAYOR: 'Hiện chưa có Thị trưởng đương nhiệm.',
      MAYOR_CANNOT_VETO: 'Thị trưởng không thể bỏ phiếu phủ quyết sắc lệnh của chính mình.',
      MAYOR_CANNOT_VOTE: 'Thị trưởng không có quyền bỏ phiếu cho kiến nghị này.',
      MAYOR_CANNOT_FILE_NO_CONFIDENCE: 'Thị trưởng không thể tự nộp kiến nghị bất tín nhiệm chính mình.',
      INSUFFICIENT_CITY_BUDGET: 'Ngân sách thực tế của thành phố không đủ cho sắc lệnh này.',
      EXCEEDS_EMBEZZLEMENT_CAP: 'Số tiền vượt quá giới hạn tham ô hằng năm.',
      EXCEEDS_STIMULUS_LIMIT: 'Số tiền vượt quá giới hạn gói kích cầu.',
      CONSECUTIVE_INSPECTION_TARGET: 'Không thể áp thanh tra lên cùng một mục tiêu hai năm liên tiếp.',
      EMBEZZLEMENT_BLOCKED_YEAR12: 'Không được tham ô trong Năm 12.',
      NO_CONFIDENCE_BLOCKED_YEAR12: 'Không thể nộp kiến nghị bất tín nhiệm trong Năm 12.',
      ANTITRUST_BLOCKED_YEAR12: 'Không thể nộp đơn chống độc quyền trong Năm 12.',
      CANNOT_SUE_SELF: 'Bạn không thể tự kiện chống độc quyền chính mình.',
      DEFENDANT_NOT_ANTITRUST_ELIGIBLE: 'Người chơi này chưa chạm ngưỡng chống độc quyền từ năm quyết toán trước.',
      DEFENDANT_CANNOT_VOTE: 'Bị đơn không được bỏ phiếu trong vụ kiện chống độc quyền của chính mình.',
      TILE_STRIKE_IMMUNE: 'Ô đất này đang được miễn nhiễm đình công trong năm nay.',
      DUPLICATE_STRIKE_ORDER: 'Bạn đã nộp lệnh đình công cho ô này trong năm nay.',
      DUPLICATE_AUDIT_ORDER: 'Bạn đã nộp lệnh kiểm toán Thị trưởng trong năm nay.',
      DUPLICATE_NO_CONFIDENCE_ORDER: 'Kiến nghị bất tín nhiệm đã được mở trong năm nay.',
      INSUFFICIENT_UNRESTRICTED_SHARES: 'Không đủ cổ phần khả dụng (chưa bị khóa/thế chấp) tại ô này.',
      EXCEEDS_POST_SALE_DEBT_LIMIT: 'Giao dịch bán cổ phần sẽ đẩy bên bán vượt hạn mức nợ Ngân hàng.',
      EXCEEDS_POST_PLEDGE_DEBT_LIMIT: 'Thế chấp số cổ phần này sẽ khiến bên vay vượt hạn mức nợ Ngân hàng.',
      INSUFFICIENT_COLLATERAL_SHARES: 'Bên vay không đủ cổ phần khả dụng để thế chấp.',
      SHARES_ALREADY_ENCUMBERED: 'Số cổ phần này đã bị khóa theo khoản vay hoặc lệnh buộc bán.',
      CROSS_DISTRICT_HUB_REQUIRED: 'Hợp đồng cung ứng liên quận yêu cầu có Ga trung chuyển đang hoạt động.',
      TRADE_OFFER_NOT_FOUND: 'Đề nghị giao dịch không còn tồn tại.',
      TRADE_OFFER_NOT_OPEN: 'Đề nghị giao dịch này không còn mở.',
      CONTRACT_OFFER_NOT_FOUND: 'Đề nghị hợp đồng đồng xây không còn tồn tại.',
      CONTRACT_OFFER_NOT_OPEN: 'Đề nghị hợp đồng đồng xây này không còn mở.',
      P2P_LOAN_OFFER_NOT_FOUND: 'Đề nghị vay P2P không còn tồn tại.',
      P2P_LOAN_OFFER_NOT_OPEN: 'Đề nghị vay P2P này không còn mở.',
      P2P_LOAN_NOT_FOUND: 'Không tìm thấy khoản vay P2P tương ứng.',
      P2P_LOAN_NOT_ACTIVE: 'Khoản vay P2P này không còn hiệu lực.',
      EXCEEDS_P2P_PRINCIPAL: 'Số tiền trả vượt quá gốc vay P2P còn lại.',
      PLAYERS_NOT_READY: 'Đang chờ tất cả người chơi bấm Sẵn sàng hoặc hết thời gian đồng hồ.',
      NOT_YOUR_TURN: 'Hiện chưa tới lượt chọn của bạn.',
      DRAFT_TURN_ACTIVE: 'Đang chờ người đến lượt chọn đất hoặc hết đồng hồ 15 giây.',
      ROLE_DRAFT_TURN_ACTIVE: 'Đang chờ người đến lượt chọn vai trò hoặc hết đồng hồ 15 giây.',
      OBJECTIVE_DRAFT_ACTIVE: 'Đang chờ người chơi chọn mục tiêu bí mật hoặc hết đồng hồ 20 giây.',
      ROOM_NOT_FOUND: 'Không tìm thấy phòng khớp mã này. Hãy làm mới danh sách bàn đang mở và kiểm tra lại mã phòng.',
      GAME_NOT_FOUND: 'Không tìm thấy bàn chơi này. Hãy làm mới danh sách bàn đang mở để chọn bàn hợp lệ.',
      SEAT_TOKEN_REQUIRED: 'Cần mã ghế hợp lệ cho phòng này. Hãy dán mã ghế đã lưu để kết nối lại.',
      INVALID_SEAT_TOKEN: 'Mã ghế không khớp với phòng này. Hãy kiểm tra lại mã ghế đã lưu rồi thử lại.',
      SEAT_TOKEN_MISMATCH: 'Mã ghế không thuộc ghế hiện tại. Hãy kết nối lại đúng mã phòng và mã ghế đã lưu.',
      SEAT_UNCLAIMED: 'Ghế này chưa có người nhận. Hãy vào một ghế trống trước.',
      SEAT_IS_BOT: 'Ghế này do Bot điều khiển. Hãy chọn một ghế người chơi còn trống.',
      ROOM_FULL: 'Tất cả ghế người chơi trong phòng này đã đủ. Nếu bạn đã vào ghế trước đó, hãy kết nối lại bằng mã ghế đã lưu.',
      SEAT_ALREADY_CLAIMED: 'Ghế này đã có người giữ; hãy dùng mã ghế đã lưu để kết nối lại.',
      NOT_A_MULTIPLAYER_ROOM: 'Bàn này là chế độ Hotseat chung máy. Hãy mở trực tiếp từ danh sách Bàn đang mở bên dưới.',
      CROSS_SEAT_CONNECTION_FORBIDDEN: 'Trong phòng nhiều máy, bạn chỉ có thể thay đổi trạng thái kết nối của chính mình.',
      BOT_SEAT_CONNECTION_FIXED: 'Không thể ngắt hoặc kết nối thủ công đối với ghế Bot.',
      PLAYER_DISCONNECTED: 'Hãy kết nối lại ghế trước khi gửi lệnh.',
      ADAPTIVE_TAKEOVER_ACTIVE: 'Hãy kết nối lại ghế để lấy lại quyền điều khiển từ Bot thích nghi.',
      CROSS_SEAT_AVATAR_FORBIDDEN: 'Trong phòng nhiều máy, bạn chỉ có thể đổi ảnh đại diện của chính mình.',
      REPLAY_UNAVAILABLE_IN_PROGRESS: 'Bản phát lại đầy đủ chỉ mở tải sau khi kết thúc Năm 12 để bảo vệ lệnh kín.',
      INVALID_REPLAY: 'Dữ liệu JSON không phải tệp phát lại Metropolis Syndicate hợp lệ. Hãy dán trọn vẹn tệp JSON và thử lại.',
      INVALID_REQUEST: 'Thiếu hoặc sai định dạng dữ liệu yêu cầu. Vui lòng kiểm tra lại và thử lại.',
      INVALID_COMMAND: 'Thông tin lệnh không hợp lệ ở trạng thái hiện tại.',
    },
  };

  const CONSTRUCTION_ACTION_LABELS = {
    en: {
      build: 'Build',
      upgrade: 'Upgrade',
      demolish: 'Demolish',
    },
    vi: {
      build: 'Xây mới',
      upgrade: 'Nâng cấp',
      demolish: 'Phá dỡ',
    },
  };

  const CREDIT_RULE_LABELS = {
    en: {
      both_ends: 'Both ends (opening & locked ≥ $400)',
      start_only: 'Start only (opening ≥ $400)',
    },
    vi: {
      both_ends: 'Hai đầu năm (đầu năm & khóa Pha 2 ≥ $400)',
      start_only: 'Chỉ đầu năm (nợ đầu năm ≥ $400)',
    },
  };

  const GAME_PHASE_LABELS = {
    en: {
      year0_land_draft: 'Land Draft',
      year0_role_draft: 'Role Draft',
      year0_objective_draft: 'Secret Objectives',
      phase1_election: 'Phase 1 · Election',
      phase1_mayor_decrees: 'Phase 1 · Decrees',
      phase2_negotiation: 'Phase 2 · Negotiation',
      phase3_settlement: 'Phase 3 · Settlement',
      phase3_complete: 'Phase 3 · Settled',
      game_over: 'Game Over',
    },
    vi: {
      year0_land_draft: 'Chọn đất',
      year0_role_draft: 'Chọn vai trò',
      year0_objective_draft: 'Mục tiêu bí mật',
      phase1_election: 'Pha 1 · Bầu cử',
      phase1_mayor_decrees: 'Pha 1 · Sắc lệnh',
      phase2_negotiation: 'Pha 2 · Đàm phán',
      phase3_settlement: 'Pha 3 · Quyết toán',
      phase3_complete: 'Pha 3 · Đã quyết toán',
      game_over: 'Kết thúc',
    },
  };

  const BOT_STRATEGY_LABELS = {
    en: {
      adaptive: 'Adaptive',
      industrialist: 'Industrialist',
      merchant: 'Merchant',
      credit_financier: 'Credit Financier',
      civic_politician: 'Civic Politician',
      conservative: 'Conservative',
    },
    vi: {
      adaptive: 'Thích nghi',
      industrialist: 'Công nghiệp',
      merchant: 'Thương mại',
      credit_financier: 'Tài chính tín dụng',
      civic_politician: 'Chính trị đô thị',
      conservative: 'Thận trọng',
    },
  };

  const LEDGER_DETAIL_KEYS = {
    en: {
      year: 'Year',
      tieOrder: 'Tie order',
      apResetTo: 'AP reset',
      playerOrder: 'Turn order',
      configVersion: 'Config',
      gddVersion: 'GDD',
      price: 'Price',
      sharesGranted: 'Shares',
      timeout: 'Timeout',
      role: 'Role',
      action: 'Action',
      buildingType: 'Building',
      level: 'Level',
      totalCost: 'Cost',
      previousOwnerCEO: 'Prev controller',
      nextOwnerCEO: 'New controller',
      previous: 'Previous',
      next: 'New',
      field: 'Role field',
      openingHeat: 'Opening Heat',
      closingHeat: 'Closing Heat',
      rawNextHeat: 'Pre-reset Heat',
      nextMacroState: 'Next cycle',
      recessionTriggered: 'Recession',
      activeEvent: 'Event',
      event: 'Event',
      previousYearEvent: 'Prior event',
      winnerId: 'Winner',
      termId: 'Term',
      isSpecialTerm: 'Special term',
      kind: 'Kind',
      perPlayer: 'Per player',
      yesVotes: 'Yes votes',
      threshold: 'Threshold',
      amount: 'Amount',
      interestDue: 'Interest',
      wealthTaxPaid: 'Wealth tax',
      creditAwarded: 'Credit Δ',
      principal: 'Principal',
      annualInterestRatePct: 'Rate',
      maturityYear: 'Maturity',
      shareAmount: 'Shares',
      cashPrice: 'Price',
      funderContribution: 'Funder escrow',
      round: 'Round',
      reason: 'Reason',
      orderId: 'Order',
      decreeId: 'Decree',
      lotId: 'Lot',
    },
    vi: {
      year: 'Năm',
      tieOrder: 'Thứ tự hòa',
      apResetTo: 'Đặt lại AP',
      playerOrder: 'Thứ tự ghế',
      configVersion: 'Cấu hình',
      gddVersion: 'GDD',
      price: 'Giá',
      sharesGranted: 'Cổ phần',
      timeout: 'Hết giờ',
      role: 'Vai trò',
      action: 'Thao tác',
      buildingType: 'Công trình',
      level: 'Cấp',
      totalCost: 'Chi phí',
      previousOwnerCEO: 'Chủ cũ',
      nextOwnerCEO: 'Chủ mới',
      previous: 'Trước',
      next: 'Sau',
      field: 'Quyền',
      openingHeat: 'Sức nóng đầu năm',
      closingHeat: 'Sức nóng cuối năm',
      rawNextHeat: 'Sức nóng trước đặt lại',
      nextMacroState: 'Chu kỳ tiếp',
      recessionTriggered: 'Suy thoái',
      activeEvent: 'Sự kiện',
      event: 'Sự kiện',
      previousYearEvent: 'Sự kiện trước',
      winnerId: 'Người thắng',
      termId: 'Nhiệm kỳ',
      isSpecialTerm: 'Nhiệm kỳ bổ sung',
      kind: 'Loại',
      perPlayer: 'Mỗi người',
      yesVotes: 'Phiếu thuận',
      threshold: 'Ngưỡng',
      amount: 'Số tiền',
      interestDue: 'Tiền lãi',
      wealthTaxPaid: 'Thuế tài sản',
      creditAwarded: 'Điểm tín dụng',
      principal: 'Tiền gốc',
      annualInterestRatePct: 'Lãi suất',
      maturityYear: 'Đáo hạn',
      shareAmount: 'Cổ phần',
      cashPrice: 'Giá tiền mặt',
      funderContribution: 'Bên góp vốn',
      round: 'Vòng',
      reason: 'Lý do',
      orderId: 'Mã lệnh',
      decreeId: 'Mã sắc lệnh',
      lotId: 'Mã lô',
    },
  };

  const CURRENCY_DETAIL_KEYS = new Set([
    'price',
    'totalCost',
    'perPlayer',
    'amount',
    'interestDue',
    'wealthTaxPaid',
    'principal',
    'cashPrice',
    'funderContribution',
  ]);

  function translateGamePhase(phase) {
    const map = GAME_PHASE_LABELS[currentLocale] || GAME_PHASE_LABELS.en;
    return map[phase] || GAME_PHASE_LABELS.en[phase] || String(phase ?? '');
  }

  function translateBotStrategy(strategy) {
    const map = BOT_STRATEGY_LABELS[currentLocale] || BOT_STRATEGY_LABELS.en;
    return map[strategy] || BOT_STRATEGY_LABELS.en[strategy] || String(strategy ?? '');
  }

  function formatLedgerDetailValue(key, val) {
    if (val === null || val === undefined) {
      return currentLocale === 'vi' ? 'Không có' : 'None';
    }
    if (typeof val === 'boolean') {
      return val ? (currentLocale === 'vi' ? 'Có' : 'Yes') : (currentLocale === 'vi' ? 'Không' : 'No');
    }
    if (Array.isArray(val)) {
      if (key === 'tieOrder' || key === 'playerOrder') {
        return val.map((x) => String(x)).join(' → ');
      }
      return val.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
    }
    if (typeof val === 'number') {
      if (CURRENCY_DETAIL_KEYS.has(key)) return formatCurrency(val);
      if (key === 'annualInterestRatePct') return `${val}%`;
      if (key === 'sharesGranted' || key === 'shareAmount') return formatNumberLocale(val, 0);
      return String(val);
    }
    if (typeof val === 'string') {
      if (key === 'nextMacroState' || key === 'macroState') return getMacroLabel(val);
      if (key === 'action') return translateConstructionAction(val);
      if (key === 'buildingType') return getBuildingLabel(val);
      if (key === 'role') return getRoleMeta(val).name;
      if (key === 'event' || key === 'activeEvent' || key === 'previousYearEvent') {
        return getEventMeta(val).name;
      }
      if (key === 'kind' && Object.hasOwn(DECREE_KIND_LABELS.en, val)) return translateDecreeKind(val);
      if (key === 'field' && (val === 'ownerCEO' || val === 'actingCEO')) {
        return val === 'ownerCEO' ? t('tileController') : t('tileActingCeo');
      }
      return val;
    }
    return JSON.stringify(val);
  }

  function formatLedgerDetail(detail) {
    if (!detail || typeof detail !== 'object') return '';
    const keyMap = LEDGER_DETAIL_KEYS[currentLocale] || LEDGER_DETAIL_KEYS.en;
    return Object.entries(detail)
      .slice(0, 4)
      .map(([k, v]) => {
        const label = keyMap[k] || LEDGER_DETAIL_KEYS.en[k] || k;
        return `${label}: ${formatLedgerDetailValue(k, v)}`;
      })
      .join(' · ');
  }

  function translateConstructionAction(action) {
    const map = CONSTRUCTION_ACTION_LABELS[currentLocale] || CONSTRUCTION_ACTION_LABELS.en;
    return map[action] || CONSTRUCTION_ACTION_LABELS.en[action] || String(action ?? '');
  }

  function translateCreditRuleMode(mode) {
    const map = CREDIT_RULE_LABELS[currentLocale] || CREDIT_RULE_LABELS.en;
    return map[mode] || CREDIT_RULE_LABELS.en[mode] || String(mode ?? '');
  }

  function translateDecreeKind(kind) {
    const map = DECREE_KIND_LABELS[currentLocale] || DECREE_KIND_LABELS.en;
    return map[kind] || DECREE_KIND_LABELS.en[kind] || String(kind ?? '');
  }

  function translateDecreeStatus(status) {
    const map = DECREE_STATUS_LABELS[currentLocale] || DECREE_STATUS_LABELS.en;
    return map[status] || DECREE_STATUS_LABELS.en[status] || String(status ?? '');
  }

  function translateEscrowPurpose(purpose) {
    const map = ESCROW_PURPOSE_LABELS[currentLocale] || ESCROW_PURPOSE_LABELS.en;
    return map[purpose] || ESCROW_PURPOSE_LABELS.en[purpose] || String(purpose ?? '');
  }

  function translateOrderStatus(status) {
    const map = ORDER_STATUS_LABELS[currentLocale] || ORDER_STATUS_LABELS.en;
    return map[status] || ORDER_STATUS_LABELS.en[status] || String(status ?? '');
  }

  function translateConnectionStatus(status) {
    const map = CONNECTION_STATUS_LABELS[currentLocale] || CONNECTION_STATUS_LABELS.en;
    return map[status] || CONNECTION_STATUS_LABELS.en[status] || String(status ?? '');
  }

  function translateCovertKind(kind) {
    const map = COVERT_KIND_LABELS[currentLocale] || COVERT_KIND_LABELS.en;
    return map[kind] || COVERT_KIND_LABELS.en[kind] || String(kind ?? '');
  }

  function translateLedgerKind(kind) {
    const map = LEDGER_KIND_LABELS[currentLocale] || LEDGER_KIND_LABELS.en;
    return map[kind] || LEDGER_KIND_LABELS.en[kind] || String(kind ?? '');
  }

  function translateApiError(err) {
    if (!err) {
      return currentLocale === 'vi'
        ? 'Yêu cầu không thành công. Vui lòng kiểm tra lại và thử lại.'
        : 'Request failed. Please review your order and try again.';
    }
    const code = typeof err === 'object' ? err.code : null;
    const msg = typeof err === 'object' ? err.message : String(err);
    const map = API_ERROR_LABELS[currentLocale] || API_ERROR_LABELS.en;
    if (code && Object.hasOwn(map, code)) return map[code];
    if (currentLocale === 'en') {
      return msg || 'Request failed. Please review your order and try again.';
    }
    return 'Yêu cầu bị từ chối ở trạng thái hiện tại. Vui lòng kiểm tra điều kiện và thử lại.';
  }

  function formatNumberLocale(num, maxFrac = 0) {
    const locTag = currentLocale === 'vi' ? 'vi-VN' : 'en-US';
    return Number(num).toLocaleString(locTag, {
      minimumFractionDigits: maxFrac > 0 && !Number.isInteger(num) ? Math.min(2, maxFrac) : 0,
      maximumFractionDigits: maxFrac,
    });
  }

  function formatCurrency(num) {
    const n = Number(num || 0);
    const abs = Math.abs(n);
    const str = Number.isInteger(n)
      ? formatNumberLocale(abs, 0)
      : formatNumberLocale(abs, 2);
    return n < 0 ? `-$${str}` : `$${str}`;
  }

  globalScope.MetropolisI18n = {
    getLocale,
    setLocale,
    detectInitialLocale,
    t,
    normalizeSearch,
    highlightMatchHtml,
    getRoleMeta,
    getObjectiveMeta,
    getEventMeta,
    getBuildingLabel,
    getMacroLabel,
    getTileDisplayName,
    getRulebookChapters,
    searchRulebook,
    formatNumberLocale,
    formatCurrency,
    translateDecreeKind,
    translateDecreeStatus,
    translateEscrowPurpose,
    translateOrderStatus,
    translateConnectionStatus,
    translateCovertKind,
    translateLedgerKind,
    translateConstructionAction,
    translateCreditRuleMode,
    translateGamePhase,
    translateBotStrategy,
    formatLedgerDetail,
    translateApiError,
  };
})(globalThis);
