// Metropolis Syndicate · Wave 08 Multiplayer & Complete Ruleset Browser Client
// Pure browser ES module communicating with the authoritative Node HTTP + SSE server.

const BOT_STRATEGIES = [
  'adaptive',
  'industrialist',
  'merchant',
  'credit_financier',
  'civic_politician',
  'conservative',
];

const BUILDING_LABELS = {
  R: 'Residential (R)',
  I: 'Industrial (I)',
  C: 'Commercial (C)',
  P: 'Park (P)',
};

const ROLE_META = {
  banker: { name: 'Banker', summary: '-2pp Bank rate; +10% P2P interest bonus (principal >= $200, max $200/yr)' },
  politician: { name: 'Politician', summary: '+1 election vote; -30% covert & motion filing fees' },
  builder: { name: 'Construction Tycoon', summary: '-20% build/upgrade cost (list Book); -10% maintenance' },
  shark: { name: 'Speculation Shark', summary: 'Wins auction ties; 10% Bank refund on liquidation auction wins' },
  media_mogul: { name: 'Media Mogul', summary: '1.5x Park Prestige; 1 free embezzlement log inspection per term' },
  infrastructure_king: { name: 'Infrastructure King', summary: '6 free admin tiles (vs 4); 8% Hub base fee (vs 6%)' },
};

const OBJECTIVE_META = {
  industrial_king: { name: 'Industrial King', points: 1000, desc: 'Owner CEO of >= 4 Industrial tiles at Level 2+ at Year 12' },
  green_architect: { name: 'Green Architect', points: 1000, desc: 'Prestige >= 350 and do not hold >= 50% shares in any Industrial tile at Year 12' },
  wall_street_phantom: { name: 'Ghost of Wall Street', points: 900, desc: 'Hold 10%–40% shares in >= 7 tiles at Year 12' },
  supreme_leader: { name: 'Supreme Leader', points: 1100, desc: 'Complete a full regular 3-year Mayoral term outside Recession with positive city revenue growth (> baseline) or >= $400 operating budget increase (excluding campaign receipts)' },
  cash_fortress: { name: 'Cash Fortress', points: 900, desc: 'End Year 12 with Cash >= $3,000, Total Debt = $0, and Owner CEO of >= 4 built tiles' },
  supply_chain_network: { name: 'Supply Chain Network', points: 1000, desc: 'Hold >= 50% shares in at least one R, I, C, P, and Hub at Year 12' },
  transit_tycoon: { name: 'Transit Tycoon', points: 1000, desc: 'Owner CEO of >= 2 Hubs and >= $800 cumulative Hub revenue' },
  city_creditor: { name: 'City Creditor', points: 950, desc: 'Collect >= $250 qualifying P2P interest from >= 2 borrowers (loans >= $300)' },
  district_overlord: { name: 'District Baron', points: 1000, desc: 'Hold > 50% shares in >= 4 buildable plots in one district' },
  recession_hunter: { name: 'Recession Hunter', points: 900, desc: 'Win >= 2 liquidation lots OR collect >= 1 insurance payout' },
  guardian_of_justice: { name: 'Guardian of Justice', points: 950, desc: '1+ successful Mayor audit OR Credit 850 with >= $200 Bank interest paid' },
  professional_manager: { name: 'Professional Manager', points: 1000, desc: 'Earn >= $600 qualifying CEO delegation management fees' },
};

function L(key, params, enFallback) {
  if (globalThis.MetropolisI18n) {
    return globalThis.MetropolisI18n.t(key, params);
  }
  return enFallback;
}

function computeMinSealedBid(basePrice, config) {
  const num = BigInt(config?.auction?.minBidNumerator ?? 80);
  const den = BigInt(config?.auction?.minBidDenominator ?? 100);
  const bp = BigInt(Math.max(0, Math.trunc(Number(basePrice || 0))));
  if (den <= 0n) return Math.max(1, Number(bp));
  return Math.max(1, Number((bp * num + den - 1n) / den));
}

function getLocBuildingLabel(code) {
  return globalThis.MetropolisI18n?.getBuildingLabel?.(code) ?? BUILDING_LABELS[code] ?? code;
}

function getLocRoleMeta(roleId) {
  return globalThis.MetropolisI18n?.getRoleMeta?.(roleId) ?? ROLE_META[roleId] ?? null;
}

function getLocObjectiveMeta(objId) {
  return globalThis.MetropolisI18n?.getObjectiveMeta?.(objId) ?? OBJECTIVE_META[objId] ?? null;
}

function getLocEventMeta(evId) {
  return globalThis.MetropolisI18n?.getEventMeta?.(evId) ?? EVENT_META[evId] ?? null;
}

function formatApiErrorToast(err, fallback) {
  if (globalThis.MetropolisI18n?.translateApiError) {
    return globalThis.MetropolisI18n.translateApiError(err || { message: fallback });
  }
  const code = err?.code ? `[${err.code}] ` : '';
  return `${code}${err?.message ?? fallback ?? 'Command rejected'}`;
}

const EVENT_META = {
  tourism_festival: { name: 'Tourism Festival', summary: 'Q3 & Q4 purchasing power demand x1.20' },
  supply_chain_crisis: { name: 'Supply Chain Crisis', summary: 'NPC goods supply drops to 1/district' },
  immigration_wave: { name: 'Immigration Wave', summary: 'NPC labor increases to 7/district' },
  tropical_storm: { name: 'Tropical Storm', summary: 'Q2 Industrial capacity x0.70' },
  climate_summit: { name: 'Climate Summit', summary: 'Industrial pollution penalty rises to 6%/level' },
  materials_price_spike: { name: 'Materials Price Spike', summary: 'Construction & upgrade costs x1.20' },
  green_construction_subsidy: { name: 'Green Construction Subsidy', summary: 'P & R construction costs -30%' },
  bank_inspection: { name: 'Bank Inspection', summary: 'Bank base interest rate +2pp' },
};

function defaultP2PForm() {
  return {
    counterpartyId: '',
    role: 'lender',
    borrowerId: '',
    principal: '300',
    ratePct: '10',
    maturityYear: '',
    collateralTileIndex: '',
    collateralBoundKey: '',
    collateralShares: '2500',
    collateralSharesTouched: false,
  };
}

function defaultSupplyForm() {
  return {
    counterpartyId: '',
    supplierTileIndex: '',
    supplierTileCleared: false,
    recipientTileIndex: '',
    recipientTileCleared: false,
    quantity: '2',
    annualPrice: '80',
    shortfallPenalty: '25',
    endYear: '',
  };
}

function defaultDelegationForm() {
  return {
    counterpartyId: '',
    tileIndex: '',
    tileCleared: false,
    expiresYear: '',
    fixedSalary: '60',
    profitSharePct: '15',
    bonusThreshold: '',
    bonusAmount: '0',
    spendLimit: '400',
    salaryPaidOnLoss: false,
  };
}

function defaultMiscContractForm() {
  return {
    kind: 'revenue_sharing',
    revCounterpartyId: '',
    revTileIndex: '',
    sharePct: '20',
    upfront: '100',
    revEndYear: '',
    wagerCounterpartyId: '',
    stake: '150',
    conditionKind: 'recession_occurs',
    threshold: '1000',
    wagerYear: '',
    wagerDirection: 'true',
    wagerTarget: '',
    pledgeCounterpartyId: '',
    consideration: '50',
    breachPenalty: '100',
    pledgeKind: 'not_file_covert_against',
    pledgeYear: '',
    pledgeDirection: 'true',
    pledgeTarget: '',
  };
}

function defaultTradeForm() {
  return {
    counterpartyId: '',
    role: 'sell',
    sellerId: '',
    tileIndex: null,
    tileCleared: false,
    shareAmount: 2500,
    cashPrice: 250,
  };
}

function defaultContractForm() {
  return {
    counterpartyId: '',
    role: 'builder',
    builderId: '',
    tileIndex: null,
    tileCleared: false,
    action: 'build',
    buildingType: 'I',
    funderContribution: 100,
  };
}

function defaultBankForm() {
  return { amount: '200' };
}

function defaultSealedBidForm() {
  return {
    tileIndex: null,
    primaryBid: '',
    primaryBidTouched: false,
    backupTile: '',
    backupBid: '0',
  };
}

function defaultBuildForm() {
  return {
    tileIndex: null,
    action: '',
    buildingType: '',
  };
}

function defaultAutoFundForm() {
  return {
    limit: '',
    limitTouched: false,
    ceo: '',
    tile: '',
    action: 'build',
    buildingType: 'R',
    max: '100',
  };
}

function defaultChatForm() {
  return {
    recipientId: '',
    text: '',
    draftSeq: 0,
  };
}

function defaultElectionForm() {
  return {
    candidateId: '',
    campaignSpend: '0',
  };
}

function defaultDecreeForm() {
  return {
    kind: 'subsidy',
    target: 'Q1',
    amount: '200',
  };
}

function defaultCovertForm() {
  return {
    kind: 'security',
    target: '',
  };
}

function defaultTenderForm() {
  return {
    packageKey: '',
    quote: '',
    initializedForKey: '',
    userEditedQuote: false,
  };
}

const appState = {
  setupSeatCount: 4,
  setupSeats: [
    { name: 'Alice', kind: 'human', botStrategy: 'adaptive' },
    { name: 'Bob', kind: 'human', botStrategy: 'industrialist' },
    { name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
    { name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
    { name: 'Elena', kind: 'bot', botStrategy: 'credit_financier' },
    { name: 'Felix', kind: 'bot', botStrategy: 'conservative' },
  ],
  gameId: null,
  roomCode: null,
  sessionMode: 'hotseat',
  seatToken: null,
  lastRevision: 0,
  draftContextKey: '',
  sseSource: null,
  sseConnected: false,
  heartbeatTimer: null,
  seenDelegationNotices: new Set(),
  viewerId: null,
  view: null,
  selectedTileIndex: 1,
  activeTab: 'tile',
  preview: null,
  previewLabel: '',
  previewLabelMeta: null,
  previewSource: null,
  previewInFlight: null,
  previewReturnFocusId: null,
  previewSeq: 0,
  curtainPendingGameId: null,
  curtainPendingViewer: null,
  // Prevents duplicate Reveal clicks from bumping navigationEpoch and dropping the active load (W6-R2e).
  revealInFlight: false,
  // Prevents duplicate Join / Reconnect / Create clicks from claiming multiple seats or dropping credentials (W8-R6).
  admissionInFlight: false,
  admissionSeq: 0,
  // Tracks the source table ID and request sequence of the Replay modal so exports never mislabel (W6-R2f).
  replayExportGameId: null,
  replayExportSeq: 0,
  activeSessionsCache: [],
  // Monotonic navigation epoch incremented on every seat switch, curtain open/reveal/cancel,
  // lobby exit, or table change so stale in-flight fetches can never overwrite the active UI (W6-R2d).
  navigationEpoch: 0,
  clockAnchorMs: 0,
  clockBaseRemaining: 0,
  clockBaseElapsed: 0,
  clockSyncedStageKey: '',
  clockSyncInFlight: false,
  tradeForm: defaultTradeForm(),
  contractForm: defaultContractForm(),
  p2pForm: defaultP2PForm(),
  supplyForm: defaultSupplyForm(),
  delegationForm: defaultDelegationForm(),
  miscContractForm: defaultMiscContractForm(),
  bankForm: defaultBankForm(),
  sealedBidForm: defaultSealedBidForm(),
  // Shared per-tile sealed-bid draft store & single submission locks synchronized with ui-shell.js (W9-R2a, W9-R3d).
  sealedBidDrafts: {},
  sealedBidSubmitting: false,
  bidSubmitSeq: 0,
  bidSubmissionToken: null,
  buildSubmitting: false,
  constructionSubmitSeq: 0,
  constructionSubmission: null,
  buildForm: defaultBuildForm(),
  liquidationBidsForm: {},
  p2pRepayForm: {},
  autoFundForm: defaultAutoFundForm(),
  chatForm: defaultChatForm(),
  electionForm: defaultElectionForm(),
  decreeForm: defaultDecreeForm(),
  covertForm: defaultCovertForm(),
  tenderForm: defaultTenderForm(),
  tenderSubmitting: false,
  tenderSubmitSeq: 0,
};

function isBidSubmitting() {
  return Boolean(appState.sealedBidSubmitting && appState.bidSubmissionToken !== null);
}

function beginBidSubmission(_meta = {}) {
  if (isBidSubmitting()) return { ok: false, token: null };
  appState.bidSubmitSeq += 1;
  const token = appState.bidSubmitSeq;
  appState.bidSubmissionToken = token;
  appState.sealedBidSubmitting = true;
  if (appState.view) renderTileTab();
  globalThis.MetropolisUI?.onSubmissionLockChanged?.();
  return { ok: true, token };
}

function endBidSubmission(token) {
  if (token !== null && appState.bidSubmissionToken !== token) return;
  appState.bidSubmissionToken = null;
  appState.sealedBidSubmitting = false;
  if (appState.view) renderTileTab();
  globalThis.MetropolisUI?.onSubmissionLockChanged?.();
}

function isConstructionSubmitting() {
  return Boolean(appState.buildSubmitting && appState.constructionSubmission !== null);
}

function beginConstructionSubmission(meta = {}) {
  if (isConstructionSubmitting()) return { ok: false, token: null };
  appState.constructionSubmitSeq += 1;
  const token = appState.constructionSubmitSeq;
  appState.constructionSubmission = { token, ...meta };
  appState.buildSubmitting = true;
  if (appState.view) renderTileTab();
  globalThis.MetropolisUI?.onSubmissionLockChanged?.();
  return { ok: true, token };
}

function endConstructionSubmission(token) {
  if (token !== null && appState.constructionSubmission?.token !== token) return;
  appState.constructionSubmission = null;
  appState.buildSubmitting = false;
  if (appState.view) renderTileTab();
  globalThis.MetropolisUI?.onSubmissionLockChanged?.();
}

function clearSubmissionLocks() {
  appState.bidSubmitSeq += 1;
  appState.bidSubmissionToken = null;
  appState.sealedBidSubmitting = false;
  appState.constructionSubmitSeq += 1;
  appState.constructionSubmission = null;
  appState.buildSubmitting = false;
  appState.tenderSubmitSeq += 1;
  appState.tenderSubmitting = false;
}

/**
 * Resets phase-scoped desk drafts when the active game moves to a new year or incompatible phase,
 * without wiping unsent drafts on unrelated same-phase live SSE updates (W8-R1).
 */
function resetPhaseTransientForms() {
  appState.bankForm = defaultBankForm();
  appState.sealedBidForm = defaultSealedBidForm();
  appState.sealedBidDrafts = {};
  clearSubmissionLocks();
  appState.buildForm = defaultBuildForm();
  appState.liquidationBidsForm = {};
  appState.p2pRepayForm = {};
  appState.autoFundForm = defaultAutoFundForm();
  appState.electionForm = defaultElectionForm();
  appState.decreeForm = defaultDecreeForm();
  appState.covertForm = defaultCovertForm();
  appState.tenderForm = defaultTenderForm();
}

/**
 * Scrubs the Lobby reconnect token input so private credentials never remain populated
 * after reconnection, failed/interrupted attempts, or returning to the Lobby (W8-R3).
 */
function clearReconnectCredentialsInput() {
  const tokenInput = document.getElementById('rejoin-seat-token');
  if (tokenInput) tokenInput.value = '';
}

function setAdmissionControlsDisabled(disabled) {
  for (const id of ['btn-join-room', 'btn-rejoin-room', 'btn-create-game', 'btn-open-import']) {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(disabled);
  }
  const mpBtns = document.querySelectorAll?.('.btn-join-mp-room') ?? [];
  for (const btn of mpBtns) {
    if (disabled) {
      btn.disabled = true;
    } else if (btn.dataset?.openCount !== '0') {
      btn.disabled = false;
    }
  }
  // W8-R6a: Lock hotseat Open controls while multiplayer admission is in flight.
  const hotseatBtns = document.querySelectorAll?.('.btn-join-session') ?? [];
  for (const btn of hotseatBtns) {
    btn.disabled = Boolean(disabled);
  }
}

/**
 * Clears all unsent viewer drafts, selections, chat text, and forecasts on seat handoff
 * or game switch so no player ever inherits another player's private negotiating terms (W6-R2).
 */
function resetDraftForms() {
  appState.tradeForm = defaultTradeForm();
  appState.contractForm = defaultContractForm();
  appState.p2pForm = defaultP2PForm();
  appState.supplyForm = defaultSupplyForm();
  appState.delegationForm = defaultDelegationForm();
  appState.miscContractForm = defaultMiscContractForm();
  resetPhaseTransientForms();
  appState.chatForm = defaultChatForm();
  appState.draftContextKey = '';
  invalidateDrawerPreview();
  appState.selectedTileIndex = 1;
  const chatInput = document.getElementById('chat-input');
  if (chatInput) chatInput.value = '';
  const chatRecip = document.getElementById('chat-recipient');
  if (chatRecip) chatRecip.value = '';
}

function bumpNavigationEpoch() {
  appState.navigationEpoch += 1;
  return appState.navigationEpoch;
}

function resetCurtainState() {
  appState.revealInFlight = false;
  appState.curtainPendingGameId = null;
  appState.curtainPendingViewer = null;
  const revealBtn = document.getElementById('btn-reveal-curtain');
  if (revealBtn) revealBtn.disabled = false;
}

/**
 * Ends all outgoing seat confirmations and error toasts immediately on desk handoff or
 * lobby transitions so private action details (such as a sealed bid target) never follow
 * the device to the next player (W6-R2c).
 */
function clearToasts() {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  if (typeof stack.replaceChildren === 'function') {
    stack.replaceChildren();
  } else {
    stack.innerHTML = '';
  }
}

function disconnectLiveEventStream() {
  if (appState.sseSource) {
    try {
      appState.sseSource.close();
    } catch {
      // Ignore close errors during navigation teardown.
    }
    appState.sseSource = null;
  }
  appState.sseConnected = false;
  if (appState.heartbeatTimer !== null) {
    clearInterval(appState.heartbeatTimer);
    appState.heartbeatTimer = null;
  }
}

function connectLiveEventStream() {
  disconnectLiveEventStream();
  if (
    appState.sessionMode !== 'multiplayer' ||
    !appState.gameId ||
    !appState.viewerId ||
    !appState.seatToken ||
    typeof EventSource !== 'function'
  ) {
    return;
  }
  const streamEpoch = appState.navigationEpoch;
  const streamGameId = appState.gameId;
  const streamViewerId = appState.viewerId;
  const url =
    `/api/games/${encodeURIComponent(streamGameId)}/events` +
    `?viewer=${encodeURIComponent(streamViewerId)}` +
    `&token=${encodeURIComponent(appState.seatToken)}`;
  const es = new EventSource(url);
  appState.sseSource = es;

  es.onopen = () => {
    if (streamEpoch !== appState.navigationEpoch) {
      es.close();
      return;
    }
    appState.sseConnected = true;
    updateRoomHudBadge();
  };

  es.onerror = () => {
    if (streamEpoch !== appState.navigationEpoch) return;
    appState.sseConnected = false;
    updateRoomHudBadge();
  };

  es.addEventListener('state', (evt) => {
    if (
      streamEpoch !== appState.navigationEpoch ||
      streamGameId !== appState.gameId ||
      streamViewerId !== appState.viewerId
    ) {
      return;
    }
    try {
      const payload = JSON.parse(evt.data);
      if (
        payload &&
        payload.gameId === streamGameId &&
        payload.viewerId === streamViewerId &&
        (payload.revision ?? 0) >= appState.lastRevision
      ) {
        applyViewPayload(payload);
      }
    } catch {
      // Ignore malformed SSE payload frames.
    }
  });

  es.addEventListener('presentation', (evt) => {
    if (
      streamEpoch !== appState.navigationEpoch ||
      streamGameId !== appState.gameId
    ) {
      return;
    }
    try {
      const msg = JSON.parse(evt.data);
      if (msg && msg.gameId === streamGameId && msg.avatars) {
        if (appState.view) appState.view.avatars = msg.avatars;
        globalThis.MetropolisUI?.onPresentationUpdate?.(msg.avatars);
      }
    } catch {
      // Ignore malformed SSE presentation frames.
    }
  });

  appState.heartbeatTimer = setInterval(() => {
    if (
      streamEpoch !== appState.navigationEpoch ||
      appState.sessionMode !== 'multiplayer' ||
      !appState.gameId ||
      !appState.viewerId ||
      !appState.seatToken
    ) {
      disconnectLiveEventStream();
      return;
    }
    apiJson(`/api/games/${encodeURIComponent(appState.gameId)}/heartbeat`, {
      method: 'POST',
      body: JSON.stringify({ viewerId: appState.viewerId }),
    }).catch(() => {});
  }, 15_000);
}

function updateRoomHudBadge() {
  const roomBadge = document.getElementById('hud-room-badge');
  const copyTokenBtn = document.getElementById('btn-copy-seat-token');
  if (!roomBadge) return;
  if (appState.sessionMode === 'multiplayer' && appState.roomCode) {
    const syncText = appState.sseConnected
      ? L('hudLiveSse', null, 'Live SSE')
      : L('hudHttpSync', null, 'HTTP Sync');
    roomBadge.textContent = L(
      'hudRoomBadge',
      { code: appState.roomCode, sync: syncText },
      `Room: ${appState.roomCode} · ${syncText}`,
    );
    roomBadge.classList.remove('hidden');
    roomBadge.classList.toggle('sse-offline', !appState.sseConnected);
    if (copyTokenBtn) {
      copyTokenBtn.classList.toggle('hidden', !appState.seatToken);
    }
  } else {
    roomBadge.textContent = '';
    roomBadge.classList.add('hidden');
    if (copyTokenBtn) copyTokenBtn.classList.add('hidden');
  }
}

/**
 * Scrubs all viewer-private DOM containers and notifications before a seat handoff or lobby
 * exit so stale balances, offers, toasts, or private desks can never leak (W6-R2b, W6-R2c).
 */
function clearPrivateDeskDom() {
  disconnectLiveEventStream();
  clearReconnectCredentialsInput();
  appState.view = null;
  appState.lastRevision = 0;
  appState.draftContextKey = '';
  appState.seenDelegationNotices = new Set();
  appState.replayExportGameId = null;
  appState.replayExportSeq += 1;
  clearToasts();
  const replayModal = document.getElementById('replay-modal');
  if (replayModal) replayModal.classList.add('hidden');
  const replayTa = document.getElementById('replay-json-textarea');
  if (replayTa && replayTa.readOnly) replayTa.value = '';
  const clearIds = [
    'viewer-private-strip',
    'selected-tile-card',
    'tile-actions-card',
    'municipal-tenders-card',
    'liquidation-card',
    'autofund-card',
    'negotiation-suggestion-panel',
    'direct-trade-panel',
    'conditional-contract-panel',
    'p2p-loan-panel',
    'advanced-contracts-panel',
    'role-objective-panel',
    'chat-panel',
    'banking-panel',
    'insurance-panel',
    'politics-panel',
    'covert-panel',
    'private-queue-panel',
    'preview-body',
  ];
  for (const id of clearIds) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  const actualEl = document.getElementById('hud-actual-budget');
  if (actualEl) {
    actualEl.textContent = '';
    actualEl.classList.add('hidden');
  }
  const previewPanel = document.getElementById('preview-panel');
  if (previewPanel) previewPanel.classList.add('hidden');
  invalidateDrawerPreview();
  globalThis.MetropolisUI?.onDeskCleared?.();
}

/**
 * Unified hotseat entry & handoff controller (W6-R2, W6-R2b, W6-R2c, W6-R2d):
 * - Bumps navigationEpoch so any outstanding slower fetch from a prior desk is discarded.
 * - Always clears unsent drafts, toasts, and stale private DOM first.
 * - When hotseat privacy is enabled for an active game, keeps private content covered behind
 *   the opaque privacy curtain until the intended human explicitly reveals their desk.
 * - Keeps private content covered while the target viewer payload loads over HTTP.
 */
async function openSeatWithPrivacyCheck({
  gameId,
  viewerId,
  viewerName,
  hotseatPrivacy,
  phase,
  seatKind,
}) {
  // W8-R6a: Never interrupt an in-flight multiplayer Join/Reconnect/Create admission.
  if (appState.admissionInFlight) return false;
  const epoch = bumpNavigationEpoch();
  resetCurtainState();
  resetDraftForms();
  clearPrivateDeskDom();

  const needsCurtain =
    Boolean(hotseatPrivacy) && phase !== 'game_over' && seatKind === 'human';
  if (needsCurtain) {
    appState.curtainPendingGameId = gameId;
    appState.curtainPendingViewer = viewerId;
    document.getElementById('curtain-player-name').textContent =
      globalThis.MetropolisI18n
        ? globalThis.MetropolisI18n.t('curtainTitle', { name: viewerName, id: viewerId })
        : `Pass Device to ${viewerName} (${viewerId})`;
    document.getElementById('privacy-curtain').classList.remove('hidden');
    return;
  }

  appState.gameId = gameId;
  appState.viewerId = viewerId;
  const loaded = await refreshCurrentView(epoch);
  if (loaded && epoch === appState.navigationEpoch) {
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
    globalThis.MetropolisUI?.onEnterGameView?.();
  }
}

// ==================== EXACT JSON & FORMATTING HELPERS ====================

function toBigInt(val) {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (typeof val === 'string') return BigInt(val);
  if (val && typeof val === 'object') {
    // Match engine/math.ts serializeExactJson wire tag (`__ms_bigint__`) cleanly (W6-R4).
    if (typeof val.__ms_bigint__ === 'string') return BigInt(val.__ms_bigint__);
    if (typeof val.$bigint === 'string') return BigInt(val.$bigint);
  }
  return 0n;
}

function rationalToNumber(r) {
  if (r === null || r === undefined) return 0;
  if (typeof r === 'number') return r;
  const n = toBigInt(r.n);
  const d = toBigInt(r.d);
  if (d === 0n) return 0;
  // Scale by 10000 for 4-decimal precision without losing exactness on large bigints.
  const scaled = (n * 10000n) / d;
  return Number(scaled) / 10000;
}

function formatMoney(val) {
  const num = typeof val === 'number' ? val : rationalToNumber(val);
  if (globalThis.MetropolisI18n?.formatCurrency) {
    return globalThis.MetropolisI18n.formatCurrency(num);
  }
  const abs = Math.abs(num);
  const rounded = Number.isInteger(num)
    ? abs.toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return num < 0 ? `-$${rounded}` : `$${rounded}`;
}

function padTileIdx(n) {
  const num = Math.trunc(Number(n) || 0);
  return num >= 0 && num < 10 ? `0${num}` : String(num);
}

function getSharedBidDraft(tileIndex) {
  return Object.hasOwn(appState.sealedBidDrafts, tileIndex)
    ? appState.sealedBidDrafts[tileIndex]
    : null;
}

function ensureSharedBidDraft(tileIndex, minBid) {
  if (!Object.hasOwn(appState.sealedBidDrafts, tileIndex)) {
    appState.sealedBidDrafts[tileIndex] = {
      primaryBidRaw: String(minBid),
      backupTileRaw: '',
      backupBidRaw: '',
      errorMsg: null,
    };
  }
  return appState.sealedBidDrafts[tileIndex];
}

function deleteSharedBidDraft(tileIndex) {
  delete appState.sealedBidDrafts[tileIndex];
}

function clearAllSharedBidDrafts() {
  appState.sealedBidDrafts = {};
}

function validateDrawerSealedBid(view, tileIndex, draft, badPrimaryInput = false, badBackupInput = false) {
  const pub = view.publicState;
  const priv = view.privateState;
  const tile = pub.tiles[tileIndex];
  if (!isPhase2Open(view)) {
    return { ok: false, error: L('tileNoActions', null, 'No immediate action available on this tile right now.') };
  }
  if (!tile || tile.kind === 'corner' || tile.ownerCEO !== null || tile.bankShares > 0) {
    return { ok: false, error: L('tileBidErrUnavail', null, 'This plot is no longer unowned and cannot accept a sealed bid.') };
  }
  const pendingBids = (priv.ownSealedBids || []).filter((b) => b.year === pub.year && b.status === 'pending');
  if (pendingBids.some((b) => b.primaryTile === tileIndex)) {
    return {
      ok: false,
      error: L('tileBidErrDupPrimary', { tile: padTileIdx(tileIndex) }, `You already have a pending primary sealed bid on #${padTileIdx(tileIndex)} this year.`),
    };
  }
  if (priv.apRemaining < 1) {
    return { ok: false, error: L('tileBidErrNoAp', null, 'At least 1 AP is required to submit a sealed bid.') };
  }
  const minBid = computeMinSealedBid(tile.basePrice, pub.config);
  const primaryParsed = badPrimaryInput
    ? { ok: false }
    : parseStrictInteger(draft.primaryBidRaw, { min: 1 });
  if (!primaryParsed.ok) {
    return { ok: false, error: L('errPrimaryBidInt', null, 'Primary bid must be a positive whole integer.') };
  }
  if (primaryParsed.value < minBid) {
    return {
      ok: false,
      error: L('tileBidErrMin', { min: formatMoney(minBid) }, `Primary bid must be at least ${formatMoney(minBid)} (80% of base price).`),
    };
  }

  let backupTile = null;
  let backupBid = null;
  const backupRaw = String(draft.backupTileRaw ?? '').trim();
  if (backupRaw !== '') {
    if (backupRaw === '__invalid__') {
      return { ok: false, error: L('drawerPrevBackupUnavail', null, 'Previous backup tile is no longer available; choose None or another plot.') };
    }
    const parsedTile = parseStrictInteger(backupRaw, { min: 0, max: pub.tiles.length - 1 });
    if (!parsedTile.ok || parsedTile.value === tileIndex) {
      return { ok: false, error: L('tileBidErrSameTile', null, 'Backup tile must be different from the primary tile.') };
    }
    const bTile = pub.tiles[parsedTile.value];
    if (!bTile || bTile.kind === 'corner' || bTile.ownerCEO !== null || bTile.bankShares > 0) {
      return {
        ok: false,
        error: L('tileBidErrBackupUnavail', { tile: padTileIdx(parsedTile.value) }, `Backup tile #${padTileIdx(parsedTile.value)} is no longer unowned.`),
      };
    }
    if (pendingBids.some((b) => b.backupTile === parsedTile.value)) {
      return {
        ok: false,
        error: L('tileBidErrDupBackup', { tile: padTileIdx(parsedTile.value) }, `You already used #${padTileIdx(parsedTile.value)} as a backup tile this year.`),
      };
    }
    const parsedBackupBid = badBackupInput
      ? { ok: false }
      : parseStrictInteger(draft.backupBidRaw, { min: 1 });
    if (!parsedBackupBid.ok) {
      return { ok: false, error: L('errBackupBidInt', null, 'Backup tile and backup bid must be valid positive whole integers.') };
    }
    const backupMin = computeMinSealedBid(bTile.basePrice, pub.config);
    if (parsedBackupBid.value < backupMin) {
      return {
        ok: false,
        error: L('tileBidErrBackupMin', { min: formatMoney(backupMin), tile: padTileIdx(parsedTile.value) }, `Backup bid must be at least ${formatMoney(backupMin)} for #${padTileIdx(parsedTile.value)}.`),
      };
    }
    backupTile = parsedTile.value;
    backupBid = parsedBackupBid.value;
  }

  const requiredEscrow = backupBid !== null ? Math.max(primaryParsed.value, backupBid) : primaryParsed.value;
  if (requiredEscrow > priv.freeCash) {
    return {
      ok: false,
      error: L(
        'tileBidErrCash',
        { escrow: formatMoney(requiredEscrow), free: formatMoney(priv.freeCash) },
        `Insufficient free cash: escrow requires ${formatMoney(requiredEscrow)} (you have ${formatMoney(priv.freeCash)} free).`,
      ),
    };
  }
  return {
    ok: true,
    primaryTile: tileIndex,
    primaryBid: primaryParsed.value,
    backupTile,
    backupBid,
    requiredEscrow,
  };
}

function buildDrawerPreviewSignature(kind, extra = {}) {
  const tileIdx = appState.selectedTileIndex;
  if (kind === 'sealed_bid') {
    const draft = getSharedBidDraft(tileIdx);
    const pVal = String(document.getElementById('input-primary-bid')?.value ?? draft?.primaryBidRaw ?? '').trim();
    const bTile = String(document.getElementById('input-backup-tile')?.value ?? draft?.backupTileRaw ?? '').trim();
    const bBid = bTile ? String(document.getElementById('input-backup-bid')?.value ?? draft?.backupBidRaw ?? '').trim() : '';
    return `sealed_bid|${tileIdx}|${pVal}|${bTile}|${bBid}`;
  }
  if (kind === 'build') {
    const domAct = document.getElementById('input-build-action')?.value;
    const domType = document.getElementById('input-build-type')?.value;
    const actVal = String(
      domAct !== undefined && domAct !== ''
        ? domAct
        : appState.buildForm.tileIndex === tileIdx
          ? appState.buildForm.action
          : '',
    ).trim();
    const typeVal = String(
      domType !== undefined && domType !== ''
        ? domType
        : appState.buildForm.tileIndex === tileIdx
          ? appState.buildForm.buildingType
          : '',
    ).trim();
    return `build|${tileIdx}|${actVal}|${actVal === 'build' ? typeVal : ''}`;
  }
  if (kind === 'propose_trade') {
    const cp = String(document.getElementById('trade-counterparty')?.value ?? appState.tradeForm.counterpartyId ?? '').trim();
    const role = String(document.getElementById('trade-role')?.value ?? appState.tradeForm.role ?? '').trim();
    const tile = String(document.getElementById('trade-tile')?.value ?? appState.tradeForm.tileIndex ?? '').trim();
    const shares = String(document.getElementById('trade-shares')?.value ?? appState.tradeForm.shareAmount ?? '').trim();
    const price = String(document.getElementById('trade-price')?.value ?? appState.tradeForm.cashPrice ?? '').trim();
    return `propose_trade|${cp}|${role}|${tile}|${shares}|${price}`;
  }
  if (kind === 'propose_contract') {
    const cp = String(document.getElementById('contract-counterparty')?.value ?? appState.contractForm.counterpartyId ?? '').trim();
    const role = String(document.getElementById('contract-role')?.value ?? appState.contractForm.role ?? '').trim();
    const tile = String(document.getElementById('contract-tile')?.value ?? appState.contractForm.tileIndex ?? '').trim();
    const bType = String(document.getElementById('contract-building-type')?.value ?? appState.contractForm.buildingType ?? '').trim();
    const amt = String(document.getElementById('contract-funder-amount')?.value ?? appState.contractForm.funderContribution ?? '').trim();
    return `propose_contract|${cp}|${role}|${tile}|${bType}|${amt}`;
  }
  if (kind === 'accept_trade' || kind === 'accept_contract') {
    return `${kind}|${String(extra.offerId ?? '')}`;
  }
  return `${kind}|${tileIdx}`;
}

function invalidateDrawerPreview() {
  appState.previewSeq += 1;
  appState.preview = null;
  appState.previewLabel = '';
  appState.previewLabelMeta = null;
  appState.previewSource = null;
  appState.previewInFlight = null;
  const panel = document.getElementById('preview-panel');
  if (panel) panel.classList.add('hidden');
}

function retireDrawerPreviewIfAffected(editedKind) {
  if (!appState.preview && !appState.previewInFlight) return;
  if (appState.previewSource && appState.previewSource.kind === editedKind) {
    const liveSig = buildDrawerPreviewSignature(editedKind, appState.previewSource);
    if (liveSig !== appState.previewSource.signature) {
      invalidateDrawerPreview();
      return;
    }
  }
  if (appState.previewInFlight && appState.previewInFlight.kind === editedKind) {
    const liveSig = buildDrawerPreviewSignature(editedKind, appState.previewInFlight);
    if (liveSig !== appState.previewInFlight.signature) {
      invalidateDrawerPreview();
    }
  }
}

function formatPreviewSubtitle(meta, fallbackLabel) {
  if (!meta) return fallbackLabel || L('previewHypothetical', null, 'Hypothetical Action');
  const trAct = (a) => globalThis.MetropolisI18n?.translateConstructionAction?.(a) ?? a.toUpperCase();
  if (meta.kind === 'build') {
    if (meta.buildAction === 'demolish') {
      return L(
        'previewSubtitleDemolish',
        { action: trAct('demolish'), tile: padTileIdx(meta.tileIndex) },
        `${trAct('demolish')} · #${padTileIdx(meta.tileIndex)}`,
      );
    }
    const bLabel = meta.buildingType ? getLocBuildingLabel(meta.buildingType) : '';
    return L(
      'previewSubtitleBuild',
      { action: trAct(meta.buildAction), type: bLabel, tile: padTileIdx(meta.tileIndex) },
      `${trAct(meta.buildAction)} ${bLabel} · #${padTileIdx(meta.tileIndex)}`,
    );
  }
  if (meta.kind === 'sealed_bid') {
    if (meta.backupTile !== null && meta.backupTile !== undefined && meta.backupBid) {
      return L(
        'previewSubtitleBidBackup',
        {
          tile: padTileIdx(meta.tileIndex),
          amt: formatMoney(meta.primaryBid),
          backup: padTileIdx(meta.backupTile),
          backupAmt: formatMoney(meta.backupBid),
        },
        `Sealed Bid · #${padTileIdx(meta.tileIndex)} (${formatMoney(meta.primaryBid)}) / #${padTileIdx(meta.backupTile)} (${formatMoney(meta.backupBid)})`,
      );
    }
    return L(
      'previewSubtitleBid',
      { tile: padTileIdx(meta.tileIndex), amt: formatMoney(meta.primaryBid) },
      `Sealed Bid · #${padTileIdx(meta.tileIndex)} (${formatMoney(meta.primaryBid)})`,
    );
  }
  if (meta.kind === 'propose_trade') {
    return L(
      'previewSubtitleTrade',
      {
        tile: padTileIdx(meta.tileIndex),
        shares: Number(meta.shareAmount || 0).toLocaleString(),
        amt: formatMoney(meta.cashPrice),
      },
      `Direct Trade · #${padTileIdx(meta.tileIndex)} (${Number(meta.shareAmount || 0).toLocaleString()} sh, ${formatMoney(meta.cashPrice)})`,
    );
  }
  if (meta.kind === 'accept_trade') {
    return L('previewSubtitleAcceptTrade', { id: meta.offerId }, `Accept Direct Trade (${meta.offerId})`);
  }
  if (meta.kind === 'propose_contract') {
    const bLabel = meta.buildingType ? getLocBuildingLabel(meta.buildingType) : '';
    return L(
      'previewSubtitleContract',
      {
        action: trAct(meta.buildAction),
        type: bLabel,
        tile: padTileIdx(meta.tileIndex),
        amt: formatMoney(meta.funderContribution),
      },
      `Conditional Build · ${trAct(meta.buildAction)} ${bLabel} on #${padTileIdx(meta.tileIndex)} (${formatMoney(meta.funderContribution)})`,
    );
  }
  if (meta.kind === 'accept_contract') {
    return L('previewSubtitleAcceptContract', { id: meta.offerId }, `Sign Conditional Construction (${meta.offerId})`);
  }
  return fallbackLabel || L('previewHypothetical', null, 'Hypothetical Action');
}

function updateDrawerBidLiveFeedback() {
  const view = appState.view;
  if (!view) return;
  const pub = view.publicState;
  const priv = view.privateState;
  const tileIdx = appState.selectedTileIndex;
  const tile = pub.tiles[tileIdx];
  if (!tile || tile.kind === 'corner' || tile.totalShares !== 0) return;
  const minBid = computeMinSealedBid(tile.basePrice, pub.config);
  const draft = getSharedBidDraft(tileIdx) || {
    primaryBidRaw: String(minBid),
    backupTileRaw: '',
    backupBidRaw: '',
    errorMsg: null,
  };
  const primaryEl = document.getElementById('input-primary-bid');
  const backupAmtEl = document.getElementById('input-backup-bid');
  const check = validateDrawerSealedBid(
    view,
    tileIdx,
    draft,
    Boolean(primaryEl?.validity?.badInput),
    Boolean(backupAmtEl?.validity?.badInput),
  );
  const parsedPrimary = parseStrictInteger(draft.primaryBidRaw, { min: 1 });
  const parsedBackup = parseStrictInteger(draft.backupBidRaw, { min: 1 });
  const escrowAmt = parsedPrimary.ok
    ? draft.backupTileRaw && parsedBackup.ok
      ? Math.max(parsedPrimary.value, parsedBackup.value)
      : parsedPrimary.value
    : minBid;
  const noteEl = document.getElementById('drawer-bid-escrow-note');
  if (noteEl) {
    noteEl.textContent = L(
      'tileBidEscrowNote',
      { escrow: formatMoney(escrowAmt), free: formatMoney(priv.freeCash) },
      `Escrow held: ${formatMoney(escrowAmt)} (free cash: ${formatMoney(priv.freeCash)})`,
    );
  }
  const fbEl = document.getElementById('drawer-bid-feedback');
  if (fbEl) {
    const msg = draft.errorMsg || (!check.ok ? check.error : '');
    fbEl.textContent = msg;
    fbEl.classList.toggle('hidden', !msg);
  }
}

function formatSignedMoney(val) {
  const num = typeof val === 'number' ? val : rationalToNumber(val);
  if (num > 0) return `+${formatMoney(num)}`;
  return formatMoney(num);
}

function formatPct(shares, total) {
  if (!total || total <= 0) return '0%';
  return `${((shares / total) * 100).toFixed(1)}%`;
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Strictly parses a complete integer string without prefix truncation (unlike parseInt),
 * rejecting trailing garbage ("5x"), decimals ("150.99"), exponent notation ("2e2"), and
 * unsafe/out-of-range integers (W7-R8b).
 */
function parseStrictInteger(raw, options = {}) {
  const {
    allowEmpty = false,
    emptyDefault = null,
    allowNegative = false,
    min = null,
    max = null,
  } = options;
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') {
    return allowEmpty ? { ok: true, value: emptyDefault } : { ok: false };
  }
  const pattern = allowNegative ? /^[+-]?\d+$/ : /^\+?\d+$/;
  if (!pattern.test(trimmed)) {
    return { ok: false };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    return { ok: false };
  }
  if (!allowNegative && value < 0) {
    return { ok: false };
  }
  if (min !== null && value < min) {
    return { ok: false };
  }
  if (max !== null && value > max) {
    return { ok: false };
  }
  return { ok: true, value: value === 0 ? 0 : value };
}

function defaultTargetYearForPub(pub) {
  const maxY = pub?.config?.years?.totalYears ?? 12;
  const curY = Math.max(1, pub?.year ?? 1);
  return String(Math.min(maxY, Math.max(curY, 4)));
}

function wagerConditionTargetDomain(condKind) {
  if (condKind === 'tile_profit_gte') return 'tile';
  if (condKind === 'macro_state') return 'macro';
  if (condKind === 'mayor_is') return 'player';
  if (condKind === 'event_is') return 'event';
  return 'none';
}

function pledgeTargetDomain(pledgeKind) {
  if (
    pledgeKind === 'not_file_covert_against' ||
    pledgeKind === 'vote_election_for' ||
    pledgeKind === 'vote_antitrust'
  ) {
    return 'player';
  }
  if (pledgeKind === 'issue_decree') return 'decree';
  return 'none';
}

/**
 * Persists edited draft values from any currently mounted contract inputs into appState
 * so dependent selector changes never wipe unrelated or previously typed terms (W7-R8a).
 */
function syncContractFieldToState(id, value, checked = false) {
  if (id === 'trade-counterparty') {
    appState.tradeForm.counterpartyId = value;
    retireDrawerPreviewIfAffected('propose_trade');
  } else if (id === 'trade-role') {
    appState.tradeForm.role = value;
    retireDrawerPreviewIfAffected('propose_trade');
    updateTradeInsuranceClarityLive();
  } else if (id === 'trade-tile') {
    const parsed = parseStrictInteger(value);
    appState.tradeForm.tileIndex = parsed.ok ? parsed.value : null;
    appState.tradeForm.tileCleared = !parsed.ok;
    retireDrawerPreviewIfAffected('propose_trade');
    updateTradeInsuranceClarityLive();
  } else if (id === 'trade-shares') {
    const parsed = parseStrictInteger(value, { min: 1 });
    appState.tradeForm.shareAmount = parsed.ok ? parsed.value : value;
    retireDrawerPreviewIfAffected('propose_trade');
    updateTradeInsuranceClarityLive();
  } else if (id === 'trade-price') {
    const parsed = parseStrictInteger(value, { min: 0 });
    appState.tradeForm.cashPrice = parsed.ok ? parsed.value : value;
    retireDrawerPreviewIfAffected('propose_trade');
  } else if (id === 'contract-counterparty') {
    appState.contractForm.counterpartyId = value;
    retireDrawerPreviewIfAffected('propose_contract');
  } else if (id === 'contract-role') {
    appState.contractForm.role = value;
    retireDrawerPreviewIfAffected('propose_contract');
  } else if (id === 'contract-tile') {
    const parsed = parseStrictInteger(value);
    appState.contractForm.tileIndex = parsed.ok ? parsed.value : null;
    appState.contractForm.tileCleared = !parsed.ok;
    retireDrawerPreviewIfAffected('propose_contract');
  } else if (id === 'contract-building-type') {
    appState.contractForm.buildingType = value;
    retireDrawerPreviewIfAffected('propose_contract');
  } else if (id === 'contract-funder-amount') {
    const parsed = parseStrictInteger(value, { min: 1 });
    appState.contractForm.funderContribution = parsed.ok ? parsed.value : value;
    retireDrawerPreviewIfAffected('propose_contract');
  } else if (id === 'p2p-counterparty') {
    appState.p2pForm.counterpartyId = value;
  } else if (id === 'p2p-role') {
    appState.p2pForm.role = value;
  } else if (id === 'p2p-principal') {
    appState.p2pForm.principal = value;
  } else if (id === 'p2p-rate') {
    appState.p2pForm.ratePct = value;
  } else if (id === 'p2p-maturity') {
    appState.p2pForm.maturityYear = value;
  } else if (id === 'p2p-collat-tile') {
    appState.p2pForm.collateralTileIndex = value;
  } else if (id === 'p2p-collat-shares') {
    appState.p2pForm.collateralShares = value;
    appState.p2pForm.collateralSharesTouched = true;
  } else if (id === 'supply-counterparty') {
    appState.supplyForm.counterpartyId = value;
  } else if (id === 'supply-factory-tile') {
    appState.supplyForm.supplierTileIndex = value;
    appState.supplyForm.supplierTileCleared = String(value).trim() === '';
  } else if (id === 'supply-store-tile') {
    appState.supplyForm.recipientTileIndex = value;
    appState.supplyForm.recipientTileCleared = String(value).trim() === '';
  } else if (id === 'supply-qty') {
    appState.supplyForm.quantity = value;
  } else if (id === 'supply-price') {
    appState.supplyForm.annualPrice = value;
  } else if (id === 'supply-penalty') {
    appState.supplyForm.shortfallPenalty = value;
  } else if (id === 'supply-end-year') {
    appState.supplyForm.endYear = value;
  } else if (id === 'del-hired-ceo') {
    appState.delegationForm.counterpartyId = value;
  } else if (id === 'del-tile') {
    appState.delegationForm.tileIndex = value;
    appState.delegationForm.tileCleared = String(value).trim() === '';
  } else if (id === 'del-expires') {
    appState.delegationForm.expiresYear = value;
  } else if (id === 'del-salary') {
    appState.delegationForm.fixedSalary = value;
  } else if (id === 'del-profit-pct') {
    appState.delegationForm.profitSharePct = value;
  } else if (id === 'del-spend-limit') {
    appState.delegationForm.spendLimit = value;
  } else if (id === 'del-bonus-thresh') {
    appState.delegationForm.bonusThreshold = value;
  } else if (id === 'del-bonus-amt') {
    appState.delegationForm.bonusAmount = value;
  } else if (id === 'del-salary-loss') {
    appState.delegationForm.salaryPaidOnLoss = Boolean(checked);
  } else if (id === 'misc-kind') {
    appState.miscContractForm.kind = value;
  } else if (id === 'misc-counterparty') {
    // Store counterparty independently per agreement kind so switching drafts never redirects another offer (W7-R8c).
    if (appState.miscContractForm.kind === 'revenue_sharing') {
      appState.miscContractForm.revCounterpartyId = value;
    } else if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.wagerCounterpartyId = value;
    } else {
      appState.miscContractForm.pledgeCounterpartyId = value;
    }
  } else if (id === 'misc-year') {
    if (appState.miscContractForm.kind === 'revenue_sharing') {
      appState.miscContractForm.revEndYear = value;
    } else if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.wagerYear = value;
    } else {
      appState.miscContractForm.pledgeYear = value;
    }
  } else if (id === 'misc-param-a') {
    if (appState.miscContractForm.kind === 'revenue_sharing') {
      appState.miscContractForm.revTileIndex = value;
    } else if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.stake = value;
    } else {
      appState.miscContractForm.consideration = value;
    }
  } else if (id === 'misc-param-b') {
    if (appState.miscContractForm.kind === 'revenue_sharing') {
      appState.miscContractForm.sharePct = value;
    } else if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.threshold = value;
    } else {
      appState.miscContractForm.breachPenalty = value;
    }
  } else if (id === 'misc-param-c') {
    if (appState.miscContractForm.kind === 'wager') {
      const prevDomain = wagerConditionTargetDomain(appState.miscContractForm.conditionKind);
      const nextDomain = wagerConditionTargetDomain(value);
      appState.miscContractForm.conditionKind = value;
      if (prevDomain !== nextDomain) {
        appState.miscContractForm.wagerTarget = '';
      }
    } else if (appState.miscContractForm.kind === 'political_pledge') {
      const prevDomain = pledgeTargetDomain(appState.miscContractForm.pledgeKind);
      const nextDomain = pledgeTargetDomain(value);
      appState.miscContractForm.pledgeKind = value;
      if (prevDomain !== nextDomain) {
        appState.miscContractForm.pledgeTarget = '';
      }
    } else {
      appState.miscContractForm.upfront = value;
    }
  } else if (id === 'misc-direction') {
    if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.wagerDirection = value;
    } else if (appState.miscContractForm.kind === 'political_pledge') {
      appState.miscContractForm.pledgeDirection = value;
    }
  } else if (id === 'misc-target') {
    if (appState.miscContractForm.kind === 'wager') {
      appState.miscContractForm.wagerTarget = value;
    } else if (appState.miscContractForm.kind === 'political_pledge') {
      appState.miscContractForm.pledgeTarget = value;
    }
  } else if (id === 'bank-amount') {
    appState.bankForm.amount = value;
    updateBankClarityLive();
  } else if (id === 'tender-package') {
    appState.tenderForm.packageKey = value;
    updateTenderLivePreview();
  } else if (id === 'tender-quote') {
    appState.tenderForm.quote = value;
    appState.tenderForm.userEditedQuote = true;
    updateTenderLivePreview();
  } else if (id === 'input-primary-bid') {
    const tileIdx = appState.selectedTileIndex;
    const tile = appState.view?.publicState?.tiles?.[tileIdx];
    const minBid = tile ? computeMinSealedBid(tile.basePrice, appState.view?.publicState?.config) : 1;
    const draft = ensureSharedBidDraft(tileIdx, minBid);
    draft.primaryBidRaw = String(value ?? '');
    draft.errorMsg = null;
    appState.sealedBidForm.tileIndex = tileIdx;
    appState.sealedBidForm.primaryBid = value;
    appState.sealedBidForm.primaryBidTouched = true;
    updateDrawerBidLiveFeedback();
    retireDrawerPreviewIfAffected('sealed_bid');
  } else if (id === 'input-backup-tile') {
    const tileIdx = appState.selectedTileIndex;
    const pub = appState.view?.publicState;
    const tile = pub?.tiles?.[tileIdx];
    const minBid = tile ? computeMinSealedBid(tile.basePrice, pub?.config) : 1;
    const draft = ensureSharedBidDraft(tileIdx, minBid);
    const nextBackup = String(value ?? '');
    draft.backupTileRaw = nextBackup;
    draft.errorMsg = null;
    if (nextBackup === '') {
      draft.backupBidRaw = '';
      appState.sealedBidForm.backupBid = '0';
    } else if (nextBackup !== '__invalid__') {
      const bParsed = parseStrictInteger(nextBackup, { min: 0, max: (pub?.tiles?.length ?? 32) - 1 });
      const bTile = bParsed.ok ? pub?.tiles?.[bParsed.value] : null;
      if (bTile && (draft.backupBidRaw === '' || draft.backupBidRaw === '0')) {
        const bMin = String(computeMinSealedBid(bTile.basePrice, pub?.config));
        draft.backupBidRaw = bMin;
        appState.sealedBidForm.backupBid = bMin;
        const backupAmtEl = document.getElementById('input-backup-bid');
        if (backupAmtEl) backupAmtEl.value = bMin;
      }
    }
    appState.sealedBidForm.tileIndex = tileIdx;
    appState.sealedBidForm.backupTile = nextBackup;
    updateDrawerBidLiveFeedback();
    retireDrawerPreviewIfAffected('sealed_bid');
  } else if (id === 'input-backup-bid') {
    const tileIdx = appState.selectedTileIndex;
    const tile = appState.view?.publicState?.tiles?.[tileIdx];
    const minBid = tile ? computeMinSealedBid(tile.basePrice, appState.view?.publicState?.config) : 1;
    const draft = ensureSharedBidDraft(tileIdx, minBid);
    draft.backupBidRaw = String(value ?? '');
    draft.errorMsg = null;
    appState.sealedBidForm.tileIndex = tileIdx;
    appState.sealedBidForm.backupBid = value;
    updateDrawerBidLiveFeedback();
    retireDrawerPreviewIfAffected('sealed_bid');
  } else if (id === 'input-build-action') {
    appState.buildForm.tileIndex = appState.selectedTileIndex;
    appState.buildForm.action = value;
    retireDrawerPreviewIfAffected('build');
  } else if (id === 'input-build-type') {
    appState.buildForm.tileIndex = appState.selectedTileIndex;
    appState.buildForm.buildingType = value;
    retireDrawerPreviewIfAffected('build');
  } else if (id === 'input-autofund-limit') {
    appState.autoFundForm.limit = value;
    appState.autoFundForm.limitTouched = true;
  } else if (id === 'input-coapprove-ceo') {
    appState.autoFundForm.ceo = value;
  } else if (id === 'input-coapprove-tile') {
    appState.autoFundForm.tile = value;
  } else if (id === 'input-coapprove-action') {
    appState.autoFundForm.action = value;
  } else if (id === 'input-coapprove-type') {
    appState.autoFundForm.buildingType = value;
  } else if (id === 'input-coapprove-max') {
    appState.autoFundForm.max = value;
  } else if (id === 'chat-recipient') {
    appState.chatForm.recipientId = value;
    appState.chatForm.draftSeq += 1;
  } else if (id === 'chat-input') {
    appState.chatForm.text = value;
    appState.chatForm.draftSeq += 1;
  } else if (id === 'election-candidate') {
    appState.electionForm.candidateId = value;
  } else if (id === 'election-spend') {
    appState.electionForm.campaignSpend = value;
    updateElectionClarityLive();
  } else if (id === 'decree-kind') {
    appState.decreeForm.kind = value;
    updateDecreeDraftClarityLive();
  } else if (id === 'decree-target') {
    appState.decreeForm.target = value;
    updateDecreeDraftClarityLive();
  } else if (id === 'decree-amount') {
    appState.decreeForm.amount = value;
    updateDecreeDraftClarityLive();
  } else if (id === 'covert-kind') {
    appState.covertForm.kind = value;
  } else if (id === 'covert-target') {
    appState.covertForm.target = value;
  }
}

function computeTileBook(tile, config) {
  if (!tile || tile.kind === 'corner') return 0;
  const listCost =
    tile.building && config?.buildings?.[tile.building.type]
      ? config.buildings[tile.building.type].listPrices[tile.building.level - 1] ?? 0
      : 0;
  return (tile.basePrice * (20 + tile.attraction) + 14 * listCost) / 20;
}

/**
 * Mirrors engine/events.ts applyConstructionCostModifiers using exact BigInt rational
 * ceiling so desk build/upgrade quotes and conditional contract shortfalls always match
 * server enforcement across Builder (-20%), Materials Price Spike (+20%), and Green
 * Construction Subsidy (-30% on P and R) while Book remains strictly at list price (W7-R7a).
 */
function computeEffectiveBuildCost(pub, listCostDelta, buildingType, actorId) {
  if (!Number.isFinite(listCostDelta) || listCostDelta <= 0 || !buildingType) {
    return Math.max(0, Math.trunc(listCostDelta || 0));
  }
  let num = BigInt(Math.trunc(listCostDelta));
  let den = 1n;
  const actorPub = actorId ? pub?.publicPlayers?.[actorId] : null;
  if (pub?.config?.modules?.rolesEnabled && actorPub?.role === 'builder') {
    num *= 80n;
    den *= 100n;
  }
  if (pub?.config?.modules?.eventsEnabled) {
    if (pub.activeEvent === 'materials_price_spike') {
      num *= 120n;
      den *= 100n;
    } else if (
      pub.activeEvent === 'green_construction_subsidy' &&
      (buildingType === 'P' || buildingType === 'R')
    ) {
      num *= 70n;
      den *= 100n;
    }
  }
  return Number((num + den - 1n) / den);
}

function getUnrestrictedShares(pub, tileIndex, playerId, priv = null) {
  const tile = pub.tiles[tileIndex];
  if (!tile || tile.kind === 'corner') return 0;
  const owned = Object.hasOwn(tile.shares, playerId) ? tile.shares[playerId] : 0;
  let locked = 0;
  for (const lot of pub.antitrustForcedLots) {
    if (
      lot.tileIndex === tileIndex &&
      lot.defendantId === playerId &&
      lot.status === 'pending_auction'
    ) {
      locked += lot.sharesLocked;
    }
  }
  // Deduct the viewer's own active P2P collateral pledges without ever disclosing rival pledges (W7-R7b).
  if (priv && priv.viewerId === playerId && Array.isArray(priv.ownP2PLoans)) {
    for (const loan of priv.ownP2PLoans) {
      if (
        loan.status === 'active' &&
        loan.borrowerId === playerId &&
        !loan.collateralSeized &&
        Array.isArray(loan.pledgedCollateral)
      ) {
        for (const col of loan.pledgedCollateral) {
          if (col.tileIndex === tileIndex) {
            locked += col.shareAmount;
          }
        }
      }
    }
  }
  return Math.max(0, owned - locked);
}

function formatWagerCondition(pub, cond) {
  if (!cond || typeof cond !== 'object') return 'Unknown condition';
  switch (cond.kind) {
    case 'recession_occurs':
      return 'Recession occurs (evaluated Step 10a)';
    case 'macro_state':
      return `Macro state == ${cond.targetMacro} (evaluated Step 8)`;
    case 'city_revenue_gte':
      return `City economic revenue >= ${formatMoney(cond.threshold)} (evaluated Step 8)`;
    case 'tile_profit_gte':
      return `Tile #${cond.tileIndex} profit P >= ${formatMoney(cond.threshold)} (evaluated Step 8)`;
    case 'mayor_is':
      return `Active Mayor == ${getPlayerName(pub, cond.playerId)} (${cond.playerId}) (evaluated Step 8)`;
    case 'event_is':
      return `Annual event == ${EVENT_META[cond.eventId]?.name ?? cond.eventId} (evaluated Step 8)`;
    default:
      return String(cond.kind);
  }
}

function formatWagerOfferText(pub, o) {
  const proposer = getPlayerName(pub, o.proposerId);
  const counterparty = getPlayerName(pub, o.counterpartyId);
  const directionText = o.proposerWinsIfTrue
    ? `${proposer} wins if TRUE; ${counterparty} wins if FALSE`
    : `${proposer} wins if FALSE; ${counterparty} wins if TRUE`;
  return `Wager ${formatMoney(o.stake)} each (escrowed) for Y${o.targetYear} · Condition: ${formatWagerCondition(pub, o.condition)} · ${directionText}`;
}

function formatCeoDelegationTerms(o) {
  const startY = o.startYear ?? o.year ?? '?';
  const fixed = formatMoney(o.fixedSalary ?? 0);
  const shareNum = o.profitShareNumerator ?? 0;
  const shareDen = o.profitShareDenominator ?? 100;
  const bonusText =
    o.bonusThresholdP != null && (o.bonusAmount ?? 0) > 0
      ? `${formatMoney(o.bonusAmount)} if P >= ${formatMoney(o.bonusThresholdP)}`
      : 'None';
  const lossGuarantee = o.salaryPaidOnLoss
    ? 'Guaranteed on loss/zero profit (owner pays)'
    : 'Profit-only (no guarantee on loss)';
  const limitText = o.spendLimit != null ? formatMoney(o.spendLimit) : 'Unlimited';
  return `Y${startY}–Y${o.expiresYear} · Fixed ${fixed} · Profit Share ${shareNum}/${shareDen} · Bonus: ${bonusText} · Salary on Loss: ${lossGuarantee} · Spend Limit: ${limitText}`;
}

function formatPoliticalCommitment(pub, c) {
  if (!c || typeof c !== 'object') return 'Unknown commitment';
  switch (c.kind) {
    case 'vote_election_for':
      return `Vote in election for ${getPlayerName(pub, c.candidateId)} (${c.candidateId})`;
    case 'issue_decree':
      return `Issue ${c.decreeKind} decree${c.targetType ? ` targeting ${c.targetType} ${c.target ?? ''}` : ''}`;
    case 'vote_veto':
      return `Vote ${c.approve ? 'YES (veto)' : 'NO (allow)'} on mayor decree veto`;
    case 'vote_no_confidence':
      return `Vote ${c.approve ? 'YES (remove)' : 'NO (keep)'} on no-confidence motion`;
    case 'vote_antitrust':
      return `Vote ${c.approve ? 'YES (break up)' : 'NO (acquit)'} on antitrust vs ${getPlayerName(pub, c.defendantId)} (${c.defendantId})`;
    case 'not_file_covert_against':
      return `Not file covert action against ${getPlayerName(pub, c.targetPlayerId)} (${c.targetPlayerId})`;
    default:
      return String(c.kind);
  }
}

function formatPoliticalPledgeOfferText(pub, o) {
  return `Political Pledge Y${o.targetYear}: ${getPlayerName(pub, o.promisorId)} → ${getPlayerName(pub, o.beneficiaryId)} · Commitment: ${formatPoliticalCommitment(pub, o.commitment)} · Consideration ${formatMoney(o.consideration)} · Breach ${formatMoney(o.breachPenaltyCash)} + -50 credit`;
}

function getPlayerName(pub, pid) {
  if (!pid) return 'None';
  // Prefer the live room seat display name so joined multiplayer names stay consistent across
  // the seat bar, standings, DM menu, chat log, offers, and action panels while preserving
  // engine player IDs and deterministic replay (W8-R5).
  const liveSeat = appState.view?.seats?.find((s) => s.id === pid);
  if (liveSeat && typeof liveSeat.name === 'string' && liveSeat.name.trim().length > 0) {
    return liveSeat.name;
  }
  return pub?.publicPlayers?.[pid]?.name ?? pid;
}

function tileGridPosition(index) {
  if (index >= 0 && index <= 8) return { row: 1, col: index + 1 };
  if (index >= 9 && index <= 15) return { row: index - 7, col: 9 };
  if (index >= 16 && index <= 24) return { row: 9, col: 25 - index };
  return { row: 33 - index, col: 1 };
}

function stageDisplayLabel(stage) {
  switch (stage) {
    case 'year0_draft':
      return L('stageShortYear0Draft', null, 'Year 0 · Land Draft');
    case 'year0_role_draft':
      return L('stageShortYear0Role', null, 'Year 0 · Role Draft (15s)');
    case 'year0_objective_draft':
      return L('stageShortYear0Objective', null, 'Year 0 · Secret Objective (20s)');
    case 'phase1_election':
      return L('stageShortPhase1Election', null, 'Phase 1 · Election');
    case 'phase1_decrees':
      return L('stageShortPhase1Decrees', null, 'Phase 1 · Decrees');
    case 'phase2_veto':
      return L('stageShortPhase2Veto', null, 'Phase 2 · Veto (30s)');
    case 'phase2_liquidation':
      return L('stageShortPhase2Liquidation', null, 'Phase 2 · Liquidation (90s)');
    case 'phase2_negotiation':
      return L('stageShortPhase2Negotiation', null, 'Phase 2 · Negotiation (120s)');
    case 'phase3_complete':
      return L('stageShortPhase3Complete', null, 'Phase 3 · Settled');
    case 'game_over':
      return L('stageShortGameOver', null, 'Game Over (Year 12)');
    default:
      return stage;
  }
}

function isPhase2Open(view) {
  const st = view?.clock?.stage;
  return (
    (st === 'phase2_veto' || st === 'phase2_liquidation' || st === 'phase2_negotiation') &&
    view.clock.remainingSeconds > 0
  );
}

function advanceButtonLabel(stage) {
  switch (stage) {
    case 'year0_draft':
      return 'Timeout Draft';
    case 'year0_role_draft':
      return 'Timeout Role';
    case 'year0_objective_draft':
      return 'Timeout Objectives';
    case 'phase1_election':
      return 'Resolve Election';
    case 'phase1_decrees':
      return 'Open Phase 2';
    case 'phase2_veto':
      return 'Close Veto Window';
    case 'phase2_liquidation':
      return 'Close Liquidation';
    case 'phase2_negotiation':
      return 'Settle Year';
    case 'phase3_complete':
      return 'Next Year';
    case 'game_over':
      return 'Game Complete';
    default:
      return 'Advance';
  }
}

// ==================== API & TOAST HELPERS ====================

function showToast(message, kind = 'info') {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  // Keep toast notices uncluttered: replace previous notice when browser UI is mounted.
  if (globalThis.MetropolisUI && typeof stack.replaceChildren === 'function') {
    stack.replaceChildren();
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function apiJson(path, options = {}) {
  const extraHeaders = options.headers ? { ...options.headers } : {};
  const headers = {
    'Content-Type': 'application/json',
    ...(appState.seatToken ? { 'X-Seat-Token': appState.seatToken } : {}),
    ...extraHeaders,
  };
  if (headers['X-Seat-Token'] === '') {
    delete headers['X-Seat-Token'];
  }
  const res = await fetch(path, {
    ...options,
    headers,
  });
  const data = await res.json();
  return { status: res.status, data };
}

function formatDelegationTerminationNotice(pub, notice) {
  const prevOwner = notice.previousOwnerCEO ? getPlayerName(pub, notice.previousOwnerCEO) : 'None';
  const nextOwner = notice.nextOwnerCEO ? getPlayerName(pub, notice.nextOwnerCEO) : 'Bank';
  const prevHired = getPlayerName(pub, notice.previousHiredCeo);
  const lockNote = notice.buildContractLockPreserved
    ? ' (build contract lock preserved through Step 2)'
    : '';
  if (notice.reason === 'owner_ceo_changed') {
    return `CEO delegation on #${notice.tileIndex} auto-terminated (${notice.cause}): control moved ${prevOwner} → ${nextOwner}; former hired CEO ${prevHired}${lockNote}.`;
  }
  return `CEO delegation on #${notice.tileIndex} terminated voluntarily; management restored to ${nextOwner}.`;
}

function applyViewPayload(view) {
  if (!view) return false;
  const curView = appState.view;
  const sameDesk =
    curView !== null &&
    appState.gameId === view.gameId &&
    appState.viewerId === view.viewerId;
  const incomingRev = typeof view.revision === 'number' ? view.revision : 0;

  // W8-R2: Enforce monotonic revisions for the active (gameId, viewerId) desk so delayed HTTP
  // replies can never overwrite a newer authoritative SSE or HTTP update.
  if (sameDesk && incomingRev < appState.lastRevision) {
    return false;
  }

  const sameStage =
    sameDesk &&
    curView.publicState.year === view.publicState.year &&
    curView.publicState.phase === view.publicState.phase &&
    curView.publicState.draftCursor === view.publicState.draftCursor &&
    curView.publicState.roleDraftCursor === view.publicState.roleDraftCursor &&
    curView.clock.stage === view.clock.stage;

  // W8-R2a: For the same desk, stage, revision, and pause state, reject older clock samples so
  // a delayed HTTP/SSE reply cannot move elapsed time backwards or reopen expired negotiation
  // controls, while preserving equal-clock refreshes without resetting the running clock anchor.
  const sameRevisionClockContext =
    sameStage &&
    incomingRev === appState.lastRevision &&
    curView.clock.paused === view.clock.paused;
  if (sameRevisionClockContext) {
    const olderClockSample =
      view.clock.elapsedSeconds < curView.clock.elapsedSeconds ||
      view.clock.remainingSeconds > curView.clock.remainingSeconds;
    if (olderClockSample) {
      return false;
    }
  }
  const identicalClockSample =
    sameRevisionClockContext &&
    view.clock.elapsedSeconds === curView.clock.elapsedSeconds &&
    view.clock.remainingSeconds === curView.clock.remainingSeconds;

  const isInitialLoad = !sameDesk;
  const nextContextKey = `${view.gameId}:${view.viewerId}:${view.publicState.year}:${view.publicState.phase}`;
  if (sameDesk && appState.draftContextKey !== '' && appState.draftContextKey !== nextContextKey) {
    resetPhaseTransientForms();
  }
  const prevRev = curView && appState.lastRevision === 0 ? (curView.revision ?? 0) : appState.lastRevision;
  if (!sameStage || incomingRev !== prevRev) {
    invalidateDrawerPreview();
  }
  appState.draftContextKey = nextContextKey;

  appState.view = view;
  appState.gameId = view.gameId;
  appState.viewerId = view.viewerId;
  appState.sessionMode = view.mode ?? 'hotseat';
  appState.roomCode = view.roomCode ?? null;
  appState.lastRevision = incomingRev;
  if (!identicalClockSample) {
    appState.clockAnchorMs = Date.now();
    appState.clockBaseRemaining = view.clock.remainingSeconds;
    appState.clockBaseElapsed = view.clock.elapsedSeconds;
    if (!sameStage || curView?.clock?.paused !== view.clock.paused || view.clock.remainingSeconds > 0) {
      appState.clockSyncedStageKey = '';
    }
  }

  const notices = view.privateState?.ownDelegationNotifications ?? [];
  if (isInitialLoad) {
    appState.seenDelegationNotices = new Set(notices.map((n) => n.ledgerId));
  } else {
    for (const notice of notices) {
      if (!appState.seenDelegationNotices.has(notice.ledgerId)) {
        appState.seenDelegationNotices.add(notice.ledgerId);
        if (notice.reason === 'owner_ceo_changed') {
          showToast(formatDelegationTerminationNotice(view.publicState, notice), 'info');
        }
      }
    }
  }

  renderGameView();
  return true;
}

async function refreshCurrentView(expectedEpoch = appState.navigationEpoch) {
  if (!appState.gameId || !appState.viewerId) return false;
  const reqEpoch = expectedEpoch;
  const reqGameId = appState.gameId;
  const reqViewerId = appState.viewerId;
  const { data } = await apiJson(
    `/api/games/${encodeURIComponent(reqGameId)}/view?viewer=${encodeURIComponent(reqViewerId)}`,
  );
  // Drop stale responses if the user switched seats, cancelled a reveal, or returned to Lobby (W6-R2d).
  if (
    reqEpoch !== appState.navigationEpoch ||
    reqGameId !== appState.gameId ||
    reqViewerId !== appState.viewerId
  ) {
    return false;
  }
  if (data.ok && data.view) {
    applyViewPayload(data.view);
    return true;
  }
  showToast(data.error?.message ?? 'Failed to load viewer desk', 'error');
  return false;
}

async function dispatchCommand(command, successMsg) {
  if (!appState.gameId || !appState.viewerId) return false;
  const reqEpoch = appState.navigationEpoch;
  const reqGameId = appState.gameId;
  const reqViewerId = appState.viewerId;
  const { data } = await apiJson(
    `/api/games/${encodeURIComponent(reqGameId)}/command`,
    {
      method: 'POST',
      body: JSON.stringify({ viewerId: reqViewerId, command }),
    },
  );
  if (
    reqEpoch !== appState.navigationEpoch ||
    reqGameId !== appState.gameId ||
    reqViewerId !== appState.viewerId
  ) {
    return false;
  }
  if (!data.ok) {
    showToast(formatApiErrorToast(data.error, 'Command rejected'), 'error');
    return false;
  }
  invalidateDrawerPreview();
  applyViewPayload(data.view);
  if (successMsg) showToast(successMsg, 'success');
  return true;
}

async function runPreview(command, label, meta = null) {
  if (!appState.gameId || !appState.viewerId) return;
  const reqEpoch = appState.navigationEpoch;
  const reqGameId = appState.gameId;
  const reqViewerId = appState.viewerId;
  const reqRevision = appState.lastRevision;
  const reqViewRev = appState.view?.revision ?? 0;
  const reqStage = appState.view?.clock?.stage ?? null;
  const reqTile = appState.selectedTileIndex;
  const reqTab = appState.activeTab;
  const reqMeta = meta
    ? { ...meta, signature: buildDrawerPreviewSignature(meta.kind, meta) }
    : null;
  const reqSeq = (appState.previewSeq += 1);
  appState.preview = null;
  appState.previewLabel = '';
  appState.previewLabelMeta = null;
  appState.previewSource = null;
  appState.previewInFlight = reqMeta ? { seq: reqSeq, ...reqMeta } : { seq: reqSeq, kind: 'generic', signature: '' };
  renderPreviewPanel();

  let data = null;
  let thrownErr = null;
  try {
    const res = await apiJson(
      `/api/games/${encodeURIComponent(reqGameId)}/preview`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: reqViewerId, command }),
      },
    );
    data = res.data;
  } catch (err) {
    thrownErr = err;
  }

  const stillCurrent =
    reqSeq === appState.previewSeq &&
    reqEpoch === appState.navigationEpoch &&
    reqGameId === appState.gameId &&
    reqViewerId === appState.viewerId &&
    reqRevision === appState.lastRevision &&
    reqViewRev === (appState.view?.revision ?? 0) &&
    reqStage === (appState.view?.clock?.stage ?? null) &&
    reqTab === appState.activeTab &&
    (!reqMeta ||
      (reqMeta.kind !== 'sealed_bid' && reqMeta.kind !== 'build'
        ? true
        : reqTile === appState.selectedTileIndex) &&
      reqMeta.signature === buildDrawerPreviewSignature(reqMeta.kind, reqMeta));

  if (!stillCurrent) {
    if (appState.previewInFlight?.seq === reqSeq) {
      appState.previewInFlight = null;
    }
    return;
  }
  appState.previewInFlight = null;

  if (thrownErr || !data?.ok || !data?.preview?.ok) {
    const err = data?.preview?.error ?? data?.error ?? (thrownErr ? { message: thrownErr.message } : null);
    showToast(formatApiErrorToast(err, L('drawerRequestFailedRetry', null, 'Invalid action')), 'error');
    return;
  }
  appState.preview = data.preview;
  appState.previewLabel = label;
  appState.previewLabelMeta = reqMeta;
  appState.previewSource = reqMeta;
  renderPreviewPanel(true);
}

// ==================== SETUP VIEW RENDERING ====================

function renderSetupRoster() {
  const container = document.getElementById('setup-seat-roster');
  const count = appState.setupSeatCount;
  const Av = globalThis.MetropolisAvatars;
  const trStrategy = (s) => globalThis.MetropolisI18n?.translateBotStrategy?.(s) ?? s;
  const defaultOrder = Array.from({ length: count }, (_, idx) => `p${idx + 1}`);
  let html = '';
  for (let i = 0; i < count; i++) {
    const seat = appState.setupSeats[i];
    const stratDisabled = seat.kind === 'human' ? 'disabled' : '';
    const stratOptions = BOT_STRATEGIES.map(
      (s) => `<option value="${s}" ${seat.botStrategy === s ? 'selected' : ''}>${escapeHtml(trStrategy(s))}</option>`,
    ).join('');
    const avObj = globalThis.MetropolisUI?.getLobbyAvatar?.(i) ?? null;
    const avChip = Av
      ? Av.renderAvatarHtml({ avatar: avObj, name: seat.name, playerId: `p${i + 1}`, playerOrder: defaultOrder, size: 28, showShape: true })
      : `<span class="seat-id-badge">p${i + 1}</span>`;
    const editTitle = L('lobbyEditPortraitTitle', { id: `p${i + 1}` }, `Edit portrait for p${i + 1}`);
    const namePlaceholder = L('lobbyPlayerPlaceholder', { n: i + 1 }, `Player ${i + 1}`);
    html += `
      <div class="seat-row" data-seat-idx="${i}">
        <button type="button" class="btn-lobby-avatar" data-idx="${i}" title="${escapeHtml(editTitle)}">${avChip}</button>
        <input type="text" class="setup-seat-name" data-idx="${i}" value="${escapeHtml(seat.name)}" placeholder="${escapeHtml(namePlaceholder)}" />
        <select class="setup-seat-kind" data-idx="${i}">
          <option value="human" ${seat.kind === 'human' ? 'selected' : ''}>${escapeHtml(L('lobbyHuman', null, 'Human'))}</option>
          <option value="bot" ${seat.kind === 'bot' ? 'selected' : ''}>${escapeHtml(L('lobbyBot', null, 'Bot'))}</option>
        </select>
        <select class="setup-seat-strategy" data-idx="${i}" ${stratDisabled}>
          ${stratOptions}
        </select>
      </div>
    `;
  }
  container.innerHTML = html;
  const modeEl = document.getElementById('setup-session-mode');
  const isMp = modeEl?.value === 'multiplayer';
  const privacyEl = document.getElementById('setup-hotseat-privacy');
  if (privacyEl) {
    privacyEl.disabled = isMp;
  }
  const createBtn = document.getElementById('btn-create-game');
  if (createBtn) {
    createBtn.textContent = isMp
      ? L('lobbyHostBtn', { n: count }, `Host ${count}-Player Multiplayer Room`)
      : L('lobbyLaunchBtn', { n: count }, `Launch ${count}-Player Table`);
  }
}

function renderActiveSessionsList(games = appState.activeSessionsCache) {
  const listEl = document.getElementById('active-sessions-list');
  if (!listEl) return;
  if (!Array.isArray(games) || games.length === 0) {
    listEl.innerHTML = `<p class="muted">${escapeHtml(L('lobbyNoSessions', null, 'No active games yet. Start a practice table or create a custom room.'))}</p>`;
    return;
  }
  const prevSelectedByGameId = new Map();
  for (const sel of listEl.querySelectorAll('.session-seat-select[data-game-id]')) {
    if (sel.dataset.gameId && sel.value) {
      prevSelectedByGameId.set(sel.dataset.gameId, sel.value);
    }
  }
  const trPhase = (ph) => globalThis.MetropolisI18n?.translateGamePhase?.(ph) ?? ph;
  listEl.innerHTML = games
    .map((g) => {
      const phaseLbl = trPhase(g.phase);
      if (g.mode === 'multiplayer') {
        const openHumans = g.seats.filter((s) => s.kind === 'human' && !s.claimed);
        const roomLabel = g.roomCode
          ? L('lobbyRoomTitle', { code: g.roomCode }, `Room ${g.roomCode}`)
          : g.gameId;
        const metaLine = L(
          'lobbyMpMeta',
          { y: g.year, phase: phaseLbl, claimed: g.claimedHumans, total: g.totalHumans },
          `Year ${g.year} · ${phaseLbl} · ${g.claimedHumans}/${g.totalHumans} human seats claimed`,
        );
        const btnLabel =
          openHumans.length > 0
            ? L('lobbyJoinOpenSeats', { n: openHumans.length }, `Join (${openHumans.length} open)`)
            : L('lobbyRoomFull', null, 'Room Full');
        const tendersBadge = g.municipalTendersEnabled
          ? ` <span class="mono-tag">${escapeHtml(L('lobbyTendersTag', null, 'Tenders Pilot'))}</span>`
          : '';
        return `
      <div class="session-item">
        <div>
          <strong class="mono">${escapeHtml(roomLabel)}</strong>
          <span class="mono-tag">${escapeHtml(g.gameId)}</span>${tendersBadge}
          <div class="muted small">${escapeHtml(metaLine)}</div>
        </div>
        <div class="session-join-controls">
          <button class="btn btn-primary btn-sm btn-join-mp-room" data-room-code="${escapeHtml(g.roomCode ?? g.gameId)}" data-open-count="${openHumans.length}" type="button" ${openHumans.length === 0 || appState.admissionInFlight ? 'disabled' : ''}>
            ${escapeHtml(btnLabel)}
          </button>
        </div>
      </div>
    `;
      }
      const selectableSeats =
        g.phase !== 'game_over' && g.seats.some((s) => s.kind === 'human')
          ? g.seats.filter((s) => s.kind === 'human')
          : g.seats;
      const prevChosen = prevSelectedByGameId.get(g.gameId);
      const seatOpts = selectableSeats
        .map((s) => `<option value="${escapeHtml(s.id)}"${prevChosen === s.id ? ' selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.id)})</option>`)
        .join('');
      const privBadge = g.hotseatPrivacy ? ` · ${L('lobbyPrivacyTag', null, 'Privacy shield')}` : '';
      const metaLine = `${L('lobbyHotseatMeta', { y: g.year, phase: phaseLbl, n: g.playerCount }, `Year ${g.year} · ${phaseLbl} · ${g.playerCount} players`)}${privBadge}`;
      const selectAria = L('lobbySelectSeatAria', null, 'Select human seat');
      const tendersBadge = g.municipalTendersEnabled
        ? ` <span class="mono-tag">${escapeHtml(L('lobbyTendersTag', null, 'Tenders Pilot'))}</span>`
        : '';
      return `
      <div class="session-item">
        <div>
          <strong class="mono">${escapeHtml(g.gameId)}</strong>${tendersBadge}
          <div class="muted small">${escapeHtml(metaLine)}</div>
        </div>
        <div class="session-join-controls">
          <select class="session-seat-select" data-game-id="${escapeHtml(g.gameId)}" aria-label="${escapeHtml(selectAria)}">
            ${seatOpts}
          </select>
          <button class="btn btn-secondary btn-sm btn-join-session" data-game-id="${escapeHtml(g.gameId)}" type="button" ${appState.admissionInFlight ? 'disabled' : ''}>
            ${escapeHtml(L('lobbyOpenHotseat', null, 'Open Seat'))}
          </button>
        </div>
      </div>
    `;
    })
    .join('');
}

async function refreshActiveSessionsList() {
  try {
    const { data } = await apiJson('/api/games');
    if (!data.ok || !Array.isArray(data.games)) {
      appState.activeSessionsCache = [];
      renderActiveSessionsList([]);
      return;
    }
    appState.activeSessionsCache = data.games;
    renderActiveSessionsList(data.games);
  } catch {
    renderActiveSessionsList(appState.activeSessionsCache);
  }
}

async function createNewGameFromSetup() {
  if (appState.admissionInFlight) return false;
  const seats = appState.setupSeats.slice(0, appState.setupSeatCount).map((s, idx) => {
    const av = globalThis.MetropolisUI?.getLobbyAvatar?.(idx) ?? null;
    return {
      id: `p${idx + 1}`,
      name: s.name.trim() || `Player ${idx + 1}`,
      kind: s.kind,
      ...(s.kind === 'bot' ? { botStrategy: s.botStrategy } : {}),
      ...(av && av.kind !== 'monogram' ? { avatar: av } : {}),
    };
  });
  const mode =
    document.getElementById('setup-session-mode')?.value === 'multiplayer'
      ? 'multiplayer'
      : 'hotseat';
  const ceoSuccession =
    document.getElementById('setup-ceo-succession')?.value === 'preserve'
      ? 'preserve'
      : 'auto_terminate';
  const tendersEnabled = Boolean(document.getElementById('setup-tenders-enabled')?.checked);
  const payload = {
    seed: document.getElementById('setup-seed').value.trim() || 'wave08-playtest-01',
    seats,
    mode,
    schemaVersion: tendersEnabled ? '1.4.0' : '1.3.0',
    hotseatPrivacy:
      mode === 'multiplayer' ? false : document.getElementById('setup-hotseat-privacy').checked,
    rules: {
      creditCheckMode: document.getElementById('setup-credit-mode').value,
      antitrustRevenueBasis: document.getElementById('setup-antitrust-basis').value,
      antitrustIncludeHubs: document.getElementById('setup-antitrust-hubs').checked,
      ceoDelegationOnOwnerChange: ceoSuccession,
    },
    modules: {
      insuranceEnabled: document.getElementById('setup-insurance-enabled').checked,
      politicsEnabled: document.getElementById('setup-politics-enabled').checked,
      rolesEnabled: Boolean(document.getElementById('setup-roles-enabled')?.checked),
      objectivesEnabled: Boolean(document.getElementById('setup-objectives-enabled')?.checked),
      eventsEnabled: Boolean(document.getElementById('setup-events-enabled')?.checked),
      ...(tendersEnabled ? { municipalTendersEnabled: true } : {}),
    },
  };
  appState.admissionInFlight = true;
  const reqSeq = (appState.admissionSeq += 1);
  setAdmissionControlsDisabled(true);
  clearReconnectCredentialsInput();
  const createEpoch = bumpNavigationEpoch();
  try {
    const { data } = await apiJson('/api/games', {
      method: 'POST',
      headers: { 'X-Seat-Token': '' },
      body: JSON.stringify(payload),
    });
    if (createEpoch !== appState.navigationEpoch) return false;
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, L('errCreateGameFailed', null, 'Failed to create game')), 'error');
      return false;
    }
    resetCurtainState();
    resetDraftForms();
    clearPrivateDeskDom();
    appState.activeTab = 'tile';
    appState.sessionMode = data.created.mode ?? mode;
    appState.roomCode = data.created.roomCode ?? null;
    appState.seatToken = data.created.seatToken ?? null;
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
    applyViewPayload(data.view);
    globalThis.MetropolisUI?.onEnterGameView?.();
    connectLiveEventStream();
    if (appState.sessionMode === 'multiplayer' && appState.roomCode) {
      showToast(
        L(
          'toastHostedRoom',
          { code: appState.roomCode, seat: data.created.defaultViewerId },
          `Hosted Room ${appState.roomCode} as ${data.created.defaultViewerId} — share the room code for others to join!`,
        ),
        'success',
      );
    } else {
      showToast(
        L(
          'toastStartedTable',
          { id: data.created.gameId, n: seats.length },
          `Started ${data.created.gameId} (${seats.length} players)`,
        ),
        'success',
      );
    }
    return true;
  } catch {
    if (createEpoch === appState.navigationEpoch) {
      showToast(L('errLobbyNetworkRetry', null, 'Could not reach the server. Check your connection and try again.'), 'error');
    }
    return false;
  } finally {
    if (reqSeq === appState.admissionSeq) {
      appState.admissionInFlight = false;
      setAdmissionControlsDisabled(false);
    }
  }
}

async function joinMultiplayerRoom(roomCodeRaw, playerNameRaw = '') {
  // W8-R6: Prevent concurrent/repeated Join attempts from claiming multiple seats or dropping the response.
  if (appState.admissionInFlight) return false;
  // W8-R4: Preserve exact game IDs (e.g. game-0001) while allowing case-insensitive room codes on the server.
  const roomRef = String(roomCodeRaw ?? '').trim();
  if (!roomRef) {
    showToast(L('errJoinCodeRequired', null, 'Enter a room code or game ID to join'), 'error');
    return false;
  }
  appState.admissionInFlight = true;
  const reqSeq = (appState.admissionSeq += 1);
  setAdmissionControlsDisabled(true);
  clearReconnectCredentialsInput();
  const joinEpoch = bumpNavigationEpoch();
  try {
    const { data } = await apiJson(`/api/rooms/${encodeURIComponent(roomRef)}/join`, {
      method: 'POST',
      headers: { 'X-Seat-Token': '' },
      body: JSON.stringify({
        ...(playerNameRaw.trim() ? { playerName: playerNameRaw.trim() } : {}),
      }),
    });
    if (joinEpoch !== appState.navigationEpoch) return false;
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, L('errJoinRoomFailed', null, 'Failed to join room')), 'error');
      return false;
    }
    resetCurtainState();
    resetDraftForms();
    clearPrivateDeskDom();
    appState.activeTab = 'tile';
    appState.sessionMode = 'multiplayer';
    appState.roomCode = data.joined.roomCode;
    appState.seatToken = data.joined.seatToken;
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
    applyViewPayload(data.view);
    globalThis.MetropolisUI?.onEnterGameView?.();
    connectLiveEventStream();
    showToast(
      L(
        'toastJoinedRoom',
        { code: data.joined.roomCode, seat: data.joined.seatId },
        `Joined Room ${data.joined.roomCode} as seat ${data.joined.seatId}`,
      ),
      'success',
    );
    return true;
  } catch {
    if (joinEpoch === appState.navigationEpoch) {
      showToast(L('errLobbyNetworkRetry', null, 'Could not reach the server. Check your connection and try again.'), 'error');
    }
    return false;
  } finally {
    if (reqSeq === appState.admissionSeq) {
      appState.admissionInFlight = false;
      setAdmissionControlsDisabled(false);
    }
  }
}

async function rejoinMultiplayerRoom(roomCodeRaw, seatTokenRaw) {
  if (appState.admissionInFlight) return false;
  // W8-R4: Preserve exact game IDs (e.g. game-0001) while allowing case-insensitive room codes on the server.
  const roomRef = String(roomCodeRaw ?? '').trim();
  const token = String(seatTokenRaw ?? '').trim();
  if (!roomRef && !token) {
    showToast(
      L('errRejoinMissingBoth', null, 'Both Room Code / Game ID and Seat Token are required to reconnect'),
      'error',
    );
    return false;
  }
  if (!roomRef) {
    showToast(
      L('errRejoinMissingCode', null, 'Enter the room code or game ID above to reconnect your seat'),
      'error',
    );
    return false;
  }
  if (!token) {
    showToast(
      L('errRejoinMissingToken', null, 'Paste your saved seat token in the reconnect field to recover your seat'),
      'error',
    );
    return false;
  }
  appState.admissionInFlight = true;
  const reqSeq = (appState.admissionSeq += 1);
  setAdmissionControlsDisabled(true);
  const rejoinEpoch = bumpNavigationEpoch();
  try {
    const { data } = await apiJson(`/api/rooms/${encodeURIComponent(roomRef)}/rejoin`, {
      method: 'POST',
      headers: { 'X-Seat-Token': token },
      body: JSON.stringify({ seatToken: token }),
    });
    if (rejoinEpoch !== appState.navigationEpoch) {
      return false;
    }
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, L('errReconnectFailed', null, 'Reconnect failed')), 'error');
      return false;
    }
    resetCurtainState();
    resetDraftForms();
    clearPrivateDeskDom();
    appState.activeTab = 'tile';
    appState.sessionMode = 'multiplayer';
    appState.roomCode = data.rejoined.roomCode;
    appState.seatToken = token;
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
    applyViewPayload(data.view);
    globalThis.MetropolisUI?.onEnterGameView?.();
    connectLiveEventStream();
    showToast(
      L(
        'toastReconnectedRoom',
        { code: data.rejoined.roomCode ?? data.rejoined.gameId, seat: data.rejoined.seatId },
        `Reconnected to Room ${data.rejoined.roomCode ?? data.rejoined.gameId} as ${data.rejoined.seatId}`,
      ),
      'success',
    );
    return true;
  } catch {
    if (rejoinEpoch === appState.navigationEpoch) {
      showToast(L('errLobbyNetworkRetry', null, 'Could not reach the server. Check your connection and try again.'), 'error');
    }
    return false;
  } finally {
    // W8-R3: Always scrub the Lobby reconnect token input on completion, failure, or interruption.
    clearReconnectCredentialsInput();
    if (reqSeq === appState.admissionSeq) {
      appState.admissionInFlight = false;
      setAdmissionControlsDisabled(false);
    }
  }
}

// ==================== GAME VIEW RENDERING ====================

function renderGameView() {
  const view = appState.view;
  if (!view) return;
  const pub = view.publicState;
  const priv = view.privateState;

  // Top HUD
  document.getElementById('hud-game-id').textContent = view.gameId;
  updateRoomHudBadge();
  document.getElementById('hud-year-phase').textContent = `${L('drawerYearPrefix', { y: pub.year }, `Year ${pub.year}`)} · ${stageDisplayLabel(view.clock.stage)}`;
  const drawerHeatLbl = document.getElementById('lbl-drawer-heat');
  if (drawerHeatLbl) drawerHeatLbl.textContent = L('drawerHeatShort', null, 'Heat');

  const macroEl = document.getElementById('hud-macro-badge');
  macroEl.textContent = globalThis.MetropolisI18n?.getMacroLabel?.(pub.macroState) ?? pub.macroState;
  macroEl.className = `macro-pill macro-${pub.macroState}`;

  const eventEl = document.getElementById('hud-event-badge');
  if (eventEl) {
    const ev = pub.config.modules.eventsEnabled && pub.activeEvent ? getLocEventMeta(pub.activeEvent) : null;
    if (ev) {
      eventEl.textContent = `${L('marketActiveEvent', null, 'Event')}: ${ev.name}`;
      eventEl.title = ev.summary;
      eventEl.classList.remove('hidden');
    } else {
      eventEl.textContent = '';
      eventEl.classList.add('hidden');
    }
  }

  document.getElementById('hud-heat-val').textContent = String(pub.heat);
  document.getElementById('hud-heat-fill').style.width = `${Math.min(100, Math.max(0, pub.heat))}%`;

  document.getElementById('hud-published-budget').textContent = formatMoney(pub.publishedCityBudget);
  const actualEl = document.getElementById('hud-actual-budget');
  if (priv.actualCityBudget !== null) {
    actualEl.textContent = `${L('hudActualBudget', null, 'Mayor Actual')}: ${formatMoney(priv.actualCityBudget)}`;
    actualEl.classList.remove('hidden');
  } else {
    actualEl.classList.add('hidden');
  }

  // Clock
  updateClockDisplay();
  document.getElementById('btn-toggle-pause').textContent = view.clock.paused
    ? L('hudResume', null, 'Resume')
    : L('hudPause', null, 'Pause');
  document.getElementById('btn-back-lobby').textContent = L('hudBackLobby', null, 'Lobby');
  const copyTokBtn = document.getElementById('btn-copy-seat-token');
  if (copyTokBtn) copyTokBtn.textContent = L('hudCopyToken', null, 'Copy Token');

  const currentSeat = view.seats.find((s) => s.id === view.viewerId);
  const viewerPubPlayer = pub.publicPlayers[view.viewerId];
  const readyBtn = document.getElementById('btn-toggle-ready');
  const humanSeats = view.seats.filter(
    (s) => s.kind === 'human' && (pub.publicPlayers[s.id]?.connectionStatus ?? 'connected') === 'connected',
  );
  const readyHumans = humanSeats.filter((s) => s.ready).length;
  readyBtn.textContent = currentSeat?.ready
    ? `${L('hudReadyDone', null, 'Ready ✓')} (${readyHumans}/${humanSeats.length})`
    : `${L('hudReady', null, 'Ready')} (${readyHumans}/${humanSeats.length})`;
  readyBtn.disabled =
    !currentSeat ||
    currentSeat.kind !== 'human' ||
    (viewerPubPlayer?.connectionStatus ?? 'connected') !== 'connected' ||
    pub.phase === 'game_over';

  const advBtn = document.getElementById('btn-advance-stage');
  advBtn.textContent = globalThis.MetropolisI18n
    ? (view.clock.stage === 'phase2_negotiation'
        ? L('hudSettleYear', null, 'Settle Year')
        : view.clock.stage === 'phase3_complete'
          ? L('hudNextYear', null, 'Next Year')
          : L('hudAdvance', null, advanceButtonLabel(view.clock.stage)))
    : advanceButtonLabel(view.clock.stage);
  advBtn.disabled = pub.phase === 'game_over';

  const hasBots =
    view.seats.some((s) => s.kind === 'bot') ||
    pub.playerOrder.some((pid) => pub.publicPlayers[pid]?.connectionStatus === 'adaptive_takeover');
  const stepBotsBtn = document.getElementById('btn-step-bots');
  stepBotsBtn.textContent = L('hudStepBots', null, 'Step Bots');
  stepBotsBtn.disabled = !hasBots || pub.phase === 'game_over';

  // W6-R1: Withhold full replay export until Year 12 game_over so live players cannot view seed/bids.
  const replayBtn = document.getElementById('btn-export-replay');
  const replayOpen = Boolean(view.replayAvailable && pub.phase === 'game_over');
  replayBtn.disabled = !replayOpen;
  replayBtn.textContent = replayOpen ? L('hudReplay', null, 'Export Replay') : `${L('hudReplay', null, 'Replay')} (Y12)`;
  replayBtn.title = replayOpen
    ? L('hudReplay', null, 'Export and verify full Year 12 replay bundle')
    : L('replayUnavailable', null, 'Full replay export unlocks at Year 12 game_over to protect private bids and offers');

  // Seat Switcher (W6-R1: keep bot desks non-selectable; Wave 08 multiplayer: lock viewer to authenticated seat)
  const switcherEl = document.getElementById('seat-switcher');
  const hasHumans = humanSeats.length > 0;
  const isMultiplayer = view.mode === 'multiplayer';
  switcherEl.innerHTML = view.seats
    .map((s) => {
      const isActive = s.id === view.viewerId;
      const isMayor = pub.activeMayorId === s.id;
      const draftActive =
        (pub.phase === 'year0_land_draft' && pub.draftOrder[pub.draftCursor] === s.id) ||
        (pub.phase === 'year0_role_draft' && pub.roleDraftOrder?.[pub.roleDraftCursor] === s.id);
      const seatPub = pub.publicPlayers[s.id];
      const connStatus = seatPub?.connectionStatus ?? 'connected';
      const openBadge =
        isMultiplayer && s.kind === 'human' && s.claimed === false
          ? `<span class="conn-badge conn-open">${escapeHtml(L('drawerSeatOpenTag', null, 'Open'))}</span>`
          : '';
      const connTag =
        connStatus === 'disconnected'
          ? '<span class="conn-badge conn-disconnected">DC</span>'
          : connStatus === 'adaptive_takeover'
            ? '<span class="conn-badge conn-adaptive_takeover">AI</span>'
            : '';
      const roleShort =
        pub.config.modules.rolesEnabled && seatPub?.role && getLocRoleMeta(seatPub.role)
          ? `<span class="muted small">· ${escapeHtml(getLocRoleMeta(seatPub.role).name)}</span>`
          : '';
      const botLocked = hasHumans && pub.phase !== 'game_over' && s.kind === 'bot';
      const lockedInMultiplayer = isMultiplayer && !isActive;
      if (botLocked || lockedInMultiplayer) {
        return `
          <span
            class="seat-btn ${isActive ? 'active' : ''} ${s.kind === 'bot' ? 'bot-seat' : ''}"
            aria-disabled="true"
            title="${botLocked ? 'Bot private desk is hidden during active play' : 'Authenticated multiplayer seat'}"
          >
            ${s.ready ? '<span class="ready-dot"></span>' : ''}
            <span>${escapeHtml(s.name)}</span>
            <span class="muted small">(${s.kind === 'bot' ? 'Bot' : s.id})</span>
            ${roleShort}
            ${openBadge}
            ${connTag}
            ${isMayor ? '<span title="Sitting Mayor">★</span>' : ''}
            ${draftActive ? '<span class="v-warn" title="Draft turn">●</span>' : ''}
          </span>
        `;
      }
      return `
        <button
          type="button"
          class="seat-btn ${isActive ? 'active' : ''} ${s.kind === 'bot' ? 'bot-seat' : ''}"
          data-switch-viewer="${escapeHtml(s.id)}"
        >
          ${s.ready ? '<span class="ready-dot"></span>' : ''}
          <span>${escapeHtml(s.name)}</span>
          <span class="muted small">(${s.kind === 'bot' ? 'Bot' : s.id})</span>
          ${roleShort}
          ${openBadge}
          ${connTag}
          ${isMayor ? '<span title="Sitting Mayor">★</span>' : ''}
          ${draftActive ? '<span class="v-warn" title="Draft turn">●</span>' : ''}
        </button>
      `;
    })
    .join('');

  // Viewer Private Metrics Strip
  const privStrip = document.getElementById('viewer-private-strip');
  const nwVal = rationalToNumber(priv.netWorth);
  const debtClass = priv.bankDebt >= 400 ? 'v-warn' : '';
  const p2pRecv = priv.activeP2PReceivables ?? 0;
  const p2pDebt = priv.activeP2PDebt ?? 0;
  const viewerRoleMeta = viewerPubPlayer?.role ? getLocRoleMeta(viewerPubPlayer.role) : null;
  const roleChip =
    pub.config.modules.rolesEnabled && viewerRoleMeta
      ? `<span class="metric-chip"><span class="k">${escapeHtml(L('assetsRoleLabel', null, 'Role'))}</span><span class="v">${escapeHtml(viewerRoleMeta.name)}</span></span>`
      : '';
  const p2pChip =
    p2pRecv > 0 || p2pDebt > 0
      ? `<span class="metric-chip"><span class="k">P2P +/−</span><span class="v">${formatMoney(p2pRecv)} / ${formatMoney(p2pDebt)}</span></span>`
      : '';
  privStrip.innerHTML = `
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricCash', null, 'Cash'))}</span><span class="v v-pos">${formatMoney(priv.cash)}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricLocked', null, 'Locked'))}</span><span class="v">${formatMoney(priv.lockedCash)}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricFree', null, 'Free'))}</span><span class="v v-pos">${formatMoney(priv.freeCash)}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricDebtMax', null, 'Debt/Max'))}</span><span class="v ${debtClass}">${formatMoney(priv.bankDebt)} / ${formatMoney(view.viewerMaxDebt)}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('hudAp', null, 'AP'))}</span><span class="v">${priv.apRemaining}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricNetWorth', null, 'NetWorth'))}</span><span class="v">${formatMoney(nwVal)}</span></span>
    <span class="metric-chip"><span class="k">${escapeHtml(L('metricAutoFund', null, 'AutoFund'))}</span><span class="v">${formatMoney(priv.autoFundLimit)}</span></span>
    ${p2pChip}
    ${roleChip}
  `;

  // Open bilateral offer notification badge (Direct Trades + Conditional Build + Wave 07 P2P/Contracts)
  const countOpenIn = (arr) =>
    Array.isArray(arr)
      ? arr.filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length
      : 0;
  const openIncoming =
    countOpenIn(priv.ownDirectTradeOffers) +
    countOpenIn(priv.ownConditionalConstructionOffers) +
    countOpenIn(priv.ownP2PLoanOffers) +
    countOpenIn(priv.ownCeoDelegationOffers) +
    countOpenIn(priv.ownRevenueSharingOffers) +
    countOpenIn(priv.ownWagerOffers) +
    countOpenIn(priv.ownPoliticalPledgeOffers) +
    countOpenIn(priv.ownSupplyContractOffers);
  const badgeEl = document.getElementById('badge-open-offers');
  if (openIncoming > 0) {
    badgeEl.textContent = String(openIncoming);
    badgeEl.classList.remove('hidden');
  } else {
    badgeEl.classList.add('hidden');
  }

  renderBoardRing();
  renderBoardCenter();
  renderPreviewPanel();
  renderTileTab();
  renderContractsTab();
  renderFinanceTab();
  renderLedgerTab();
  globalThis.MetropolisUI?.onViewRendered?.(view);
}

function updateClockDisplay() {
  const view = appState.view;
  if (!view) return;
  const clock = view.clock;
  let remaining = clock.remainingSeconds;
  let elapsed = clock.elapsedSeconds;
  if (!clock.paused && clock.totalDurationSeconds > 0 && appState.clockAnchorMs > 0) {
    const deltaSec = Math.floor((Date.now() - appState.clockAnchorMs) / 1000);
    remaining = Math.max(0, appState.clockBaseRemaining - deltaSec);
    elapsed = appState.clockBaseElapsed + deltaSec;
  }
  const formattedClock = clock.totalDurationSeconds > 0 ? formatClock(remaining) : '--:--';
  document.getElementById('hud-clock-stage').textContent = stageDisplayLabel(clock.stage);
  document.getElementById('hud-clock-remaining').textContent = formattedClock;
  globalThis.MetropolisUI?.updateClockMirror?.(formattedClock, clock.paused);
  const pct =
    clock.totalDurationSeconds > 0
      ? Math.max(0, Math.min(100, (remaining / clock.totalDurationSeconds) * 100))
      : 0;
  document.getElementById('hud-clock-fill').style.width = `${pct}%`;

  const isPhase2Clock =
    clock.stage === 'phase2_veto' ||
    clock.stage === 'phase2_liquidation' ||
    clock.stage === 'phase2_negotiation';
  document.getElementById('hud-marker-veto').classList.toggle('hidden', !isPhase2Clock);
  document.getElementById('hud-marker-liq').classList.toggle('hidden', !isPhase2Clock);

  // Sync with the authoritative server whenever a live deadline or sub-window boundary expires (W6-R3).
  if (!clock.paused && clock.totalDurationSeconds > 0 && !appState.clockSyncInFlight) {
    const subExpired =
      (clock.stage === 'phase2_veto' && elapsed >= clock.vetoWindowSeconds) ||
      (clock.stage === 'phase2_liquidation' && elapsed >= clock.liquidationWindowSeconds);
    const stageExpired =
      remaining <= 0 &&
      (clock.stage === 'year0_draft' ||
        clock.stage === 'year0_role_draft' ||
        clock.stage === 'year0_objective_draft' ||
        clock.stage === 'phase1_election' ||
        clock.stage === 'phase1_decrees' ||
        clock.stage === 'phase2_negotiation');
    if (subExpired || stageExpired) {
      const key = `${view.publicState.year}:${view.publicState.draftCursor}:${clock.stage}:${subExpired ? 'sub' : 'end'}`;
      if (appState.clockSyncedStageKey !== key) {
        appState.clockSyncedStageKey = key;
        appState.clockSyncInFlight = true;
        const clockEpoch = appState.navigationEpoch;
        refreshCurrentView(clockEpoch).finally(() => {
          appState.clockSyncInFlight = false;
        });
      }
    }
  }
}

function renderBoardRing() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;
  const ringEl = document.getElementById('board-ring');
  const centerEl = document.getElementById('board-center');

  // Remove old tile cells while preserving #board-center.
  ringEl.querySelectorAll('.tile-cell').forEach((n) => n.remove());

  const activeDrafter =
    pub.phase === 'year0_land_draft' ? pub.draftOrder[pub.draftCursor] ?? null : null;
  const protectedSet = new Set(priv.protectedTileIndices);
  const viewerContractLockTiles = new Set(
    priv.ownConstructionOrders
      .filter((o) => o.year === pub.year && o.isContractLocked && o.status === 'pending')
      .map((o) => o.tileIndex),
  );
  const struckSet = new Set(pub.struckTilesThisYear);

  for (const tile of pub.tiles) {
    const pos = tileGridPosition(tile.index);
    const btn = document.createElement('button');
    btn.type = 'button';
    const isDraftEligible =
      pub.phase === 'year0_land_draft' &&
      activeDrafter === view.viewerId &&
      tile.kind === 'buildable' &&
      (tile.district === 'Q1' || tile.district === 'Q2') &&
      tile.totalShares === 0;

    const classes = ['tile-cell'];
    if (tile.district) classes.push(`dist-${tile.district}`);
    if (tile.kind === 'corner') classes.push('tile-corner');
    if (tile.kind === 'hub') classes.push('tile-hub');
    if (tile.index === appState.selectedTileIndex) classes.push('selected');
    if (isDraftEligible) classes.push('draft-eligible');
    btn.className = classes.join(' ');
    btn.style.gridRow = String(pos.row);
    btn.style.gridColumn = String(pos.col);
    btn.dataset.tileIndex = String(tile.index);

    let bldgBadge = '';
    if (tile.kind === 'corner') {
      bldgBadge = `<span class="tile-bldg bldg-CORNER">CORNER</span>`;
    } else if (tile.kind === 'hub') {
      bldgBadge = `<span class="tile-bldg bldg-HUB">HUB</span>`;
    } else if (tile.building) {
      bldgBadge = `<span class="tile-bldg bldg-${tile.building.type}">${tile.building.type}${tile.building.level}</span>`;
    } else {
      bldgBadge = `<span class="tile-idx">${tile.district}</span>`;
    }

    const book = computeTileBook(tile, pub.config);
    const midLine =
      tile.kind === 'corner'
        ? escapeHtml(tile.name)
        : `A:${tile.attraction >= 0 ? `+${tile.attraction}` : tile.attraction} · ${formatMoney(book)}`;

    let ownerHtml = `<span class="muted small">${tile.kind === 'corner' ? '' : formatMoney(tile.basePrice)}</span>`;
    if (tile.ownerCEO) {
      const isViewerOwner = tile.ownerCEO === view.viewerId;
      const myShares = Object.hasOwn(tile.shares, view.viewerId) ? tile.shares[view.viewerId] : 0;
      const pctText = myShares > 0 && !isViewerOwner ? ` +${Math.round((myShares / tile.totalShares) * 100)}%` : '';
      ownerHtml = `<span class="owner-pill ${isViewerOwner ? 'is-viewer' : ''}">${escapeHtml(tile.ownerCEO)}${pctText}</span>`;
    } else if (tile.bankShares > 0) {
      ownerHtml = `<span class="flag-badge flag-bank">BANK</span>`;
    }

    const flags = [];
    if (tile.buildContractLockedUntilStep2 || viewerContractLockTiles.has(tile.index)) {
      flags.push('<span class="flag-badge flag-lock" title="Build contract locked through Step 2">LOCK</span>');
    }
    if (protectedSet.has(tile.index)) {
      flags.push('<span class="flag-badge flag-sec" title="Your internal security active">SEC</span>');
    }
    if (struckSet.has(tile.index)) {
      flags.push('<span class="flag-badge flag-strike" title="Struck this year">STK</span>');
    }

    btn.innerHTML = `
      <div class="tile-top">
        <span class="tile-idx">#${tile.index}</span>
        ${bldgBadge}
      </div>
      <div class="tile-mid">${midLine}</div>
      <div class="tile-bot">
        ${ownerHtml}
        <span class="tile-flags">${flags.join('')}</span>
      </div>
    `;
    ringEl.insertBefore(btn, centerEl);
  }
}

function renderBoardCenter() {
  const view = appState.view;
  const pub = view.publicState;
  const bannerEl = document.getElementById('center-status-banner');
  const policyEl = document.getElementById('center-policy-strip');

  let bannerText = '';
  const stage = view.clock.stage;
  const mayorText = pub.activeMayorId
    ? `Mayor: ${escapeHtml(getPlayerName(pub, pub.activeMayorId))}`
    : 'Mayor: Vacant (Years 1–3)';
  if (stage === 'year0_draft') {
    const activePid = pub.draftOrder[pub.draftCursor];
    bannerText = `<strong>Year 0 Draft:</strong> ${escapeHtml(getPlayerName(pub, activePid))} (${escapeHtml(activePid)}) must pick an unowned Q1/Q2 buildable plot (tiles 1–3, 5–7, 9–11, 13–15).`;
  } else if (stage === 'year0_role_draft') {
    const activePid = pub.roleDraftOrder?.[pub.roleDraftCursor];
    bannerText = `<strong>Year 0 Role Draft (Reverse Order · 15s):</strong> ${escapeHtml(getPlayerName(pub, activePid))} (${escapeHtml(activePid)}) chooses an asymmetric role in the Tile &amp; Build panel.`;
  } else if (stage === 'year0_objective_draft') {
    const done = pub.objectiveSelectedPlayers?.length ?? 0;
    bannerText = `<strong>Year 0 Secret Objective Selection (20s):</strong> Each player privately chooses 1 of 2 dealt objective cards (${done}/${pub.playerOrder.length} locked).`;
  } else if (stage === 'game_over') {
    const winner = pub.finalScoring?.rankings?.[0];
    bannerText = winner
      ? `<strong>Year 12 Complete!</strong> Winner: ${escapeHtml(getPlayerName(pub, winner.playerId))} with Legacy Score ${formatMoney(winner.legacyScore)}.`
      : '<strong>Game Complete.</strong>';
  } else if (stage === 'phase1_election') {
    bannerText = `<strong>Year ${pub.year} Phase 1 · Election:</strong> Submit secret ballots in Bank & Politics, then click Resolve Election.`;
  } else if (stage === 'phase1_decrees') {
    bannerText = `<strong>Year ${pub.year} Phase 1 · Decrees (30s):</strong> ${mayorText} may issue decrees in Bank & Politics; Phase 2 opens after decrees close.`;
  } else if (stage === 'phase2_veto') {
    bannerText = `<strong>Year ${pub.year} Phase 2 · Veto Window (30s):</strong> ${mayorText} · Eligible players may vote to veto pending decrees.`;
  } else if (stage === 'phase2_liquidation') {
    bannerText = `<strong>Year ${pub.year} Phase 2 · Public Liquidation (90s):</strong> ${mayorText} · Bid on open liquidation lots before the 90s deadline.`;
  } else if (stage === 'phase3_complete') {
    bannerText = `<strong>Year ${pub.year} Settled:</strong> Review market/annual summary and click Next Year to begin Year ${pub.year + 1}.`;
  } else {
    bannerText = `<strong>Year ${pub.year} Phase 2 Negotiation:</strong> ${mayorText} · Tie Order: ${pub.tieOrder.join(' → ')}`;
  }
  bannerEl.innerHTML = bannerText;

  const chips = [];
  if (pub.config.modules.eventsEnabled && pub.activeEvent && EVENT_META[pub.activeEvent]) {
    chips.push(`Event: ${EVENT_META[pub.activeEvent].name} (${EVENT_META[pub.activeEvent].summary})`);
  }
  if (pub.activePolicyEffects.subsidyTarget) {
    chips.push(`Subsidy 1.15× (${pub.activePolicyEffects.subsidyTarget.target})`);
  }
  if (pub.activePolicyEffects.inspectionTarget) {
    chips.push(`Inspection 0.85× (${pub.activePolicyEffects.inspectionTarget.target})`);
  }
  if (pub.activePolicyEffects.rateAdjustmentPct !== 0) {
    chips.push(`Rate ${pub.activePolicyEffects.rateAdjustmentPct > 0 ? '+' : ''}${pub.activePolicyEffects.rateAdjustmentPct}pp`);
  }
  if (pub.openNoConfidenceMotion) {
    chips.push(`No-Confidence (${pub.openNoConfidenceMotion.yesCount}/${pub.openNoConfidenceMotion.threshold})`);
  }
  for (const c of pub.openAntitrustCases) {
    chips.push(`Antitrust ${c.defendantId} (${c.yesCount}/${c.threshold})`);
  }
  const openLotCount =
    (pub.liquidationAuctionsClosed ? 0 : pub.bankLiquidationLots.length) +
    (pub.liquidationAuctionsClosed
      ? 0
      : pub.antitrustForcedLots.filter((l) => l.auctionYear === pub.year && l.status === 'pending_auction').length);
  if (openLotCount > 0) {
    chips.push(`${openLotCount} Open Liquidation Lot${openLotCount > 1 ? 's' : ''}`);
  }
  policyEl.innerHTML = chips.map((c) => `<span class="policy-chip">${escapeHtml(c)}</span>`).join('');

  // Public standings table (zero private rival cash/debt!)
  const tbody = document.getElementById('standings-tbody');
  tbody.innerHTML = pub.playerOrder
    .map((pid) => {
      const p = pub.publicPlayers[pid];
      const ownedCount = pub.tiles.filter((t) => t.ownerCEO === pid).length;
      const badges = [];
      if (pub.config.modules.rolesEnabled && p.role && ROLE_META[p.role]) {
        badges.push(ROLE_META[p.role].name);
      }
      if (pub.activeMayorId === pid) badges.push('Mayor');
      if (p.connectionStatus === 'disconnected') badges.push(`DC (${p.consecutiveAbsentYears}y)`);
      if (p.connectionStatus === 'adaptive_takeover') badges.push('AI Takeover');
      if (p.antitrustMonitored) badges.push('Monitored');
      if (p.loanBanYears > 0) badges.push(`Ban:${p.loanBanYears}y`);
      if (p.bankruptcyCount > 0) badges.push(`Ch11×${p.bankruptcyCount}`);
      return `
        <tr class="${pid === view.viewerId ? 'is-viewer-row' : ''}">
          <td><strong>${escapeHtml(getPlayerName(pub, pid))}</strong> <span class="muted small">(${escapeHtml(pid)})</span></td>
          <td class="mono">${p.creditScore}</td>
          <td class="mono">${p.prestige}</td>
          <td class="mono">${ownedCount}</td>
          <td class="small">${badges.length > 0 ? escapeHtml(badges.join(', ')) : '<span class="muted">—</span>'}</td>
        </tr>
      `;
    })
    .join('');

  // Last market & settlement summary
  const summaryEl = document.getElementById('center-last-summary');
  if (pub.lastAnnualSettlementPublic) {
    const a = pub.lastAnnualSettlementPublic;
    summaryEl.innerHTML = `
      <strong>Year ${a.year} Settlement:</strong>
      City Rev ${formatMoney(a.cityEconomicRevenue)} ·
      Heat ${a.openingHeat} → ${a.closingHeat} (${a.nextMacroState}) ·
      Build B=${formatMoney(a.constructionSpendB)} · Debt ΔL=${formatMoney(a.netVoluntaryDebtL)} ·
      Wealth Tax ${formatMoney(a.totalWealthTaxCollected)}
      ${a.recessionTriggered ? ' · <strong class="v-neg">RECESSION TRIGGERED</strong>' : ''}
    `;
  } else {
    summaryEl.innerHTML =
      'No completed year settlement yet. Draft land in Year 0, then negotiate, build, trade, and settle Year 1.';
  }
}

function renderInvestmentComparisonHtml(ic) {
  if (!ic || !ic.ok) return '';
  const histText =
    Array.isArray(ic.recentProfitHistory) && ic.recentProfitHistory.length > 0
      ? ic.recentProfitHistory.map((v) => formatSignedMoney(v)).join(', ')
      : L('w10NoProfitHistory', null, 'None yet');
  const y1012Row =
    ic.commitOption.conditionalCurrentYearVfinalDelta !== null &&
    ic.commitOption.conditionalCurrentYearVfinalDelta !== undefined
      ? `<tr>
          <td>${escapeHtml(L('w10VfinalCondY1012', null, 'Cond. Y10–12 profit Vfinal Δ (0.40x)'))}</td>
          <td class="mono">$0</td>
          <td class="mono ${ic.commitOption.conditionalCurrentYearVfinalDelta >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(ic.commitOption.conditionalCurrentYearVfinalDelta)}</td>
        </tr>`
      : '';
  const combinedRow =
    ic.commitOption.conditionalCombinedVfinalDelta !== null &&
    ic.commitOption.conditionalCombinedVfinalDelta !== undefined
      ? `<tr>
          <td>${escapeHtml(L('w10VfinalCombinedY1012', null, 'Combined cond. Vfinal Δ (Book + Y10–12)'))}</td>
          <td class="mono">$0</td>
          <td class="mono ${ic.commitOption.conditionalCombinedVfinalDelta >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(ic.commitOption.conditionalCombinedVfinalDelta)}</td>
        </tr>`
      : '';
  const heatLineHtml = ic.heatImpact
    ? (() => {
        const hi = ic.heatImpact;
        const txt = hi.isRecession
          ? L(
              'w10InvestHeatRecession',
              {
                open: hi.openingHeat,
                proj: hi.recessionProjectedHeat ?? hi.openingHeat + 10,
                bonus: hi.recessionEnactedStimulusBonus ? L('w10InvestHeatStimBonus', null, '; includes +10 stimulus bonus') : '',
              },
              `Recession: +0 spending Heat, 0 cooling (recovers ${hi.openingHeat} → ${hi.recessionProjectedHeat ?? hi.openingHeat + 10})`,
            )
          : L(
              'w10InvestHeatNormal',
              {
                before: formatMoney(hi.ownSpendBefore),
                after: formatMoney(hi.ownSpendAfter),
                delta: hi.ownSpendHeatDelta >= 0 ? `+${hi.ownSpendHeatDelta}` : String(hi.ownSpendHeatDelta),
                need: formatMoney(hi.additionalSpendForNextHeatStep ?? 0),
              },
              `Own spend ${formatMoney(hi.ownSpendBefore)} → ${formatMoney(hi.ownSpendAfter)} (+${hi.ownSpendHeatDelta} Heat; +${formatMoney(hi.additionalSpendForNextHeatStep ?? 0)} to next step; conditional on citywide L netting)`,
            );
        return `<div class="small muted" style="margin-top:6px"><strong>${escapeHtml(L('w10InvestHeatRow', null, 'Cond. Heat impact'))}:</strong> ${escapeHtml(txt)}</div>`;
      })()
    : '';
  return `
    <div class="w10-clarity-box" style="margin-top:8px">
      <div class="w10-clarity-title">${escapeHtml(L('w10InvestCompareTitle', null, 'Build / Upgrade vs Keep Cash (Conditional Estimate)'))}</div>
      <div class="small muted">${escapeHtml(L('w10YearsLeft', null, 'Years remaining (incl. current)'))}: <strong>${ic.yearsRemaining}</strong> · ${escapeHtml(L('w10ListBookChange', null, 'List-price Book (before → after)'))}: <strong>${formatMoney(ic.bookBefore)} → ${formatMoney(ic.bookAfter)} (${formatSignedMoney(ic.bookDelta)})</strong></div>
      <div class="small muted">${escapeHtml(L('w10ProfitHistory', null, 'Actual profit history'))}: <strong>${escapeHtml(histText)}</strong></div>
      <table class="w10-compare-table">
        <thead>
          <tr>
            <th></th>
            <th>${escapeHtml(L('w10KeepCashCol', null, 'Keep Cash'))}</th>
            <th>${escapeHtml(L('w10CommitCol', null, 'Commit Now'))}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>${escapeHtml(L('w10ImmediateOutlay', null, 'Immediate outlay'))}</td>
            <td class="mono">${formatMoney(0)}</td>
            <td class="mono">${formatMoney(ic.commitOption.immediateOutlay)}</td>
          </tr>
          <tr>
            <td>${escapeHtml(L('w10FreeHeldCash', null, 'Free / Held cash'))}</td>
            <td class="mono">${formatMoney(ic.keepCash.freeCash)} / ${formatMoney(ic.keepCash.heldCash)}</td>
            <td class="mono">${formatMoney(ic.commitOption.projectedFreeCash)} / ${formatMoney(ic.commitOption.projectedHeldCash)}</td>
          </tr>
          <tr>
            <td>${escapeHtml(L('w10ApLeft', null, 'AP remaining'))}</td>
            <td class="mono">${ic.keepCash.apRemaining}</td>
            <td class="mono">${ic.commitOption.projectedApRemaining}</td>
          </tr>
          <tr>
            <td>${escapeHtml(L('w10OpProfitDelta', null, 'Est. 1-yr operating Δ'))}</td>
            <td class="mono">${formatMoney(0)}</td>
            <td class="mono ${ic.commitOption.incrementalOperatingProfit >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(ic.commitOption.incrementalOperatingProfit)}</td>
          </tr>
          <tr>
            <td>${escapeHtml(L('w10SharesAfter', null, 'Your shares (before → after)'))}</td>
            <td class="mono">${Number(ic.keepCash.shares).toLocaleString()} / ${Number(ic.keepCash.totalShares).toLocaleString()}</td>
            <td class="mono">${Number(ic.commitOption.shares).toLocaleString()} / ${Number(ic.commitOption.totalShares).toLocaleString()}</td>
          </tr>
          <tr>
            <td>${escapeHtml(L('w10VfinalBookDelta', null, 'Book-only Vfinal Δ (0.60x)'))}</td>
            <td class="mono">${formatMoney(0)}</td>
            <td class="mono ${ic.commitOption.tileVfinalBookOnlyDelta >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(ic.commitOption.tileVfinalBookOnlyDelta)}</td>
          </tr>
          ${y1012Row}
          ${combinedRow}
          <tr>
            <td>${escapeHtml(L('w10EstWealthTax', null, 'Est. wealth tax'))}</td>
            <td class="mono">${formatMoney(ic.keepCash.estimatedWealthTax)}</td>
            <td class="mono">${formatMoney(ic.commitOption.estimatedWealthTax)}</td>
          </tr>
        </tbody>
      </table>
      ${heatLineHtml}
      <div class="w10-disclaimer">${escapeHtml(L('w10InvestDisclaimer', null, 'Conditional 1-year estimate from visible state; rival sealed orders excluded, future years are never fabricated, and final rank is never guaranteed.'))}</div>
    </div>
  `;
}

function renderSellerInsuranceWarningHtml(risk) {
  if (!risk) return '';
  let html = '';
  const totalRefund = risk.totalRefundAtLock ?? 0;
  const baselineRefund = risk.baselineRefundAtLock ?? 0;
  const actionAddedRefund =
    typeof risk.actionAddedRefundAtLock === 'number'
      ? risk.actionAddedRefundAtLock
      : Math.max(0, totalRefund - baselineRefund);
  const triggerSource =
    risk.triggerSource ??
    (actionAddedRefund > 0
      ? 'seller_trade'
      : totalRefund > 0
        ? 'already_pending_at_lock'
        : 'post_step2_only');

  if (Array.isArray(risk.policiesAtRisk) && risk.policiesAtRisk.length > 0 && totalRefund > 0) {
    const newPols =
      Array.isArray(risk.newlyCancelledPoliciesAtRisk) && risk.newlyCancelledPoliciesAtRisk.length > 0
        ? risk.newlyCancelledPoliciesAtRisk
        : risk.policiesAtRisk;
    const allIds = risk.policiesAtRisk.map((p) => p.policyId || p.id).join(', ');
    const newIds = newPols.map((p) => p.policyId || p.id).join(', ');

    if (actionAddedRefund > 0 && triggerSource === 'seller_trade') {
      const detailKey =
        baselineRefund > 0 ? 'w10SellerInsRiskAdditionalDetail' : 'w10SellerInsRiskDetail';
      const detailFallback =
        baselineRefund > 0
          ? `If completed before Phase 2 lock, exposure drops ${formatMoney(risk.currentExposureFloor)} → ${formatMoney(risk.projectedExposureFloor)} and capacity drops ${risk.currentCapacity} → ${risk.projectedCapacity}. ${newPols.length} additional policy(ies) (${newIds}) would cancel at lock for an 80% refund (${formatMoney(actionAddedRefund)}). Unsigned offers are not final. (Total projected lock refund including ${formatMoney(baselineRefund)} already pending: ${formatMoney(totalRefund)}.)`
          : `If completed before Phase 2 lock, exposure drops ${formatMoney(risk.currentExposureFloor)} → ${formatMoney(risk.projectedExposureFloor)} and capacity drops ${risk.currentCapacity} → ${risk.projectedCapacity}. ${newPols.length} newest policy(ies) (${newIds}) would cancel at lock for an 80% refund (${formatMoney(actionAddedRefund)}). Unsigned offers are not final.`;
      html += `
        <div class="w10-warn-box" data-w10-seller-insurance-warn="1" style="margin-top:6px">
          <strong>${escapeHtml(L('w10SellerInsRiskTitle', null, 'Conditional Seller Insurance Risk (Private)'))}:</strong>
          ${escapeHtml(
            L(
              detailKey,
              {
                before: formatMoney(risk.currentExposureFloor),
                after: formatMoney(risk.projectedExposureFloor),
                capBefore: risk.currentCapacity,
                capAfter: risk.projectedCapacity,
                count: newPols.length,
                ids: newIds,
                refund: formatMoney(actionAddedRefund),
                base: formatMoney(baselineRefund),
                total: formatMoney(totalRefund),
              },
              detailFallback,
            ),
          )}
        </div>
      `;
    } else if (actionAddedRefund > 0) {
      const detailKey =
        baselineRefund > 0 ? 'w10LockInsRiskAdditionalDetail' : 'w10LockInsRiskDetail';
      const detailFallback =
        baselineRefund > 0
          ? `Before Phase 2 lock, exposure drops ${formatMoney(risk.currentExposureFloor)} → ${formatMoney(risk.projectedExposureFloor)} and capacity drops ${risk.currentCapacity} → ${risk.projectedCapacity}. ${newPols.length} additional policy(ies) (${newIds}) would cancel at lock for an 80% refund (${formatMoney(actionAddedRefund)}). (Total projected lock refund including ${formatMoney(baselineRefund)} already pending: ${formatMoney(totalRefund)}.)`
          : `Before Phase 2 lock, exposure drops ${formatMoney(risk.currentExposureFloor)} → ${formatMoney(risk.projectedExposureFloor)} and capacity drops ${risk.currentCapacity} → ${risk.projectedCapacity}. ${newPols.length} newest policy(ies) (${newIds}) would cancel at lock for an 80% refund (${formatMoney(actionAddedRefund)}).`;
      html += `
        <div class="w10-warn-box" data-w10-lock-insurance-warn="1" style="margin-top:6px">
          <strong>${escapeHtml(L('w10LockInsRiskTitle', null, 'Conditional Phase 2 Lock Insurance Warning (Private)'))}:</strong>
          ${escapeHtml(
            L(
              detailKey,
              {
                before: formatMoney(risk.currentExposureFloor),
                after: formatMoney(risk.projectedExposureFloor),
                capBefore: risk.currentCapacity,
                capAfter: risk.projectedCapacity,
                count: newPols.length,
                ids: newIds,
                refund: formatMoney(actionAddedRefund),
                base: formatMoney(baselineRefund),
                total: formatMoney(totalRefund),
              },
              detailFallback,
            ),
          )}
        </div>
      `;
    } else {
      // W10-R3a: Refund is already pending from the current submitted position (e.g., an earlier bank repayment);
      // never describe this as a seller warning or a bogus 1 -> 1 capacity drop.
      const expChanged = risk.currentExposureFloor !== risk.projectedExposureFloor;
      const pendingKey = expChanged ? 'w10PendingLockInsDetailChangedExp' : 'w10PendingLockInsDetail';
      const pendingFallback = expChanged
        ? `Your current submitted position already puts exposure at ${formatMoney(risk.currentExposureFloor)} (projected ${formatMoney(risk.projectedExposureFloor)}, capacity stays ${risk.projectedCapacity} with ${risk.activePolicyCount ?? risk.policiesAtRisk.length} active policies), so ${risk.policiesAtRisk.length} newest policy(ies) (${allIds}) would cancel at Phase 2 lock for an 80% refund (${formatMoney(totalRefund)}) if unchanged. This previewed action adds $0 to that lock refund.`
        : `Your current submitted position already puts exposure at ${formatMoney(risk.currentExposureFloor)} (capacity ${risk.projectedCapacity} with ${risk.activePolicyCount ?? risk.policiesAtRisk.length} active policies), so ${risk.policiesAtRisk.length} newest policy(ies) (${allIds}) would cancel at Phase 2 lock for an 80% refund (${formatMoney(totalRefund)}) if unchanged. This previewed action adds $0 to that lock refund.`;
      html += `
        <div class="w10-clarity-box" data-w10-pending-lock-insurance-info="1" style="margin-top:6px">
          <strong>${escapeHtml(L('w10PendingLockInsTitle', null, 'Existing Phase 2 Lock Insurance Refund (Private)'))}:</strong>
          ${escapeHtml(
            L(
              pendingKey,
              {
                curExp: formatMoney(risk.currentExposureFloor),
                lockExp: formatMoney(risk.projectedExposureFloor),
                lockCap: risk.projectedCapacity,
                active: risk.activePolicyCount ?? risk.policiesAtRisk.length,
                count: risk.policiesAtRisk.length,
                ids: allIds,
                refund: formatMoney(totalRefund),
              },
              pendingFallback,
            ),
          )}
        </div>
      `;
    }
  }
  const post = risk.postConstructionExposureChange;
  if (post && post.affectsCurrentYearLock === false) {
    const tilesStr =
      Array.isArray(post.demolishedTileIndices) && post.demolishedTileIndices.length > 0
        ? post.demolishedTileIndices.map((idx) => `#${padTileIdx(idx)}`).join(', ')
        : '';
    if (totalRefund > 0) {
      // W10-R3a: Current lock already projects a positive refund; clarify that Step 2 adds +$0 instead of claiming "$0 current refund".
      html += `
        <div class="w10-clarity-box" data-w10-post-step2-insurance-note="1" style="margin-top:6px">
          <strong>${escapeHtml(L('w10PostStep2InsAddedZeroTitle', null, 'Post-Step-2 Exposure Note (Future Lock Only · Adds +$0)'))}:</strong>
          ${escapeHtml(
            L(
              'w10PostStep2InsAddedZeroDetail',
              {
                tiles: tilesStr,
                lockRefund: formatMoney(totalRefund),
                lockExp: formatMoney(risk.projectedExposureFloor),
                futureExp: formatMoney(post.postStep2ExposureFloor),
                futureCap: post.postStep2Capacity,
              },
              `Construction/demolition (${tilesStr}) runs in Step 2 after this year’s Phase 2 insurance lock and adds +$0 to this year’s projected lock refund (${formatMoney(totalRefund)}). After Step 2 completes, future exposure drops from ${formatMoney(risk.projectedExposureFloor)} to ${formatMoney(post.postStep2ExposureFloor)} (future capacity ${post.postStep2Capacity}, checked at future Phase 2 locks).`,
            ),
          )}
        </div>
      `;
    } else {
      html += `
        <div class="w10-clarity-box" data-w10-post-step2-insurance-note="1" style="margin-top:6px">
          <strong>${escapeHtml(L('w10PostStep2InsTitle', null, 'Post-Step-2 Exposure Note (Future Lock Only · $0 Current Refund)'))}:</strong>
          ${escapeHtml(
            L(
              'w10PostStep2InsDetail',
              {
                tiles: tilesStr,
                lockExp: formatMoney(risk.projectedExposureFloor),
                lockCap: risk.projectedCapacity,
                futureExp: formatMoney(post.postStep2ExposureFloor),
                futureCap: post.postStep2Capacity,
              },
              `Construction/demolition (${tilesStr}) runs in Step 2 after this year’s Phase 2 insurance lock, so current-lock exposure stays ${formatMoney(risk.projectedExposureFloor)} (capacity ${risk.projectedCapacity}) with $0 current refund. After Step 2 completes, future exposure drops to ${formatMoney(post.postStep2ExposureFloor)} (future capacity ${post.postStep2Capacity}, checked at future Phase 2 locks).`,
            ),
          )}
        </div>
      `;
    }
  }
  return html;
}

function computeLocalSellerTradeInsuranceRisk(view, role, tileIndex, shareAmountRaw) {
  const hi = view?.decisionClarity?.heatInsurance;
  if (!hi || !hi.insuranceEnabled || role !== 'sell') return null;
  const activePolicies = Array.isArray(hi.activePolicies) ? hi.activePolicies : [];
  if (activePolicies.length === 0) return null;
  const pub = view.publicState;
  const tile = typeof tileIndex === 'number' ? pub.tiles[tileIndex] : null;
  if (!tile || tile.kind !== 'buildable' || !tile.building) return null;
  if (tile.building.type !== 'C' && tile.building.type !== 'I') return null;
  const parsedShares = parseStrictInteger(shareAmountRaw, { min: 1 });
  if (!parsedShares.ok) return null;
  const ownShares = tile.shares[view.viewerId] ?? 0;
  if (ownShares <= 0 || tile.totalShares <= 0) return null;

  const sold = Math.min(ownShares, parsedShares.value);
  const book = computeTileBook(tile, pub.config);
  // Compute exact Rational reduction: sold * book / tile.totalShares
  const curExpN = toBigInt(hi.currentExposure?.n ?? hi.currentExposureFloor ?? 0);
  const curExpD = toBigInt(hi.currentExposure?.d ?? 1);
  const safeD = curExpD > 0n ? curExpD : 1n;
  const totSh = BigInt(tile.totalShares);
  const reductionN = BigInt(Math.round(book)) * BigInt(sold);
  const projExpNum = curExpN * totSh - reductionN * safeD;
  const projExpDen = safeD * totSh;
  const clampedNum = projExpNum > 0n ? projExpNum : 0n;
  const projExpFloor = Number(clampedNum / projExpDen);
  const projCap = Math.min(hi.maxPolicies ?? 3, Number(clampedNum / (1000n * projExpDen)));
  const baselineExcess = Math.max(0, activePolicies.length - (hi.currentCapacity ?? 0));
  const excess = Math.max(0, activePolicies.length - projCap);
  if (excess <= 0) return null;
  const atRisk = activePolicies.slice(0, excess).map((p) => ({
    policyId: p.id,
    refundAtLock: p.cancelRefund80,
  }));
  const newlyAtRisk = activePolicies.slice(baselineExcess, excess).map((p) => ({
    policyId: p.id,
    refundAtLock: p.cancelRefund80,
  }));
  const baselineRefundAtLock = activePolicies
    .slice(0, baselineExcess)
    .reduce((s, p) => s + p.cancelRefund80, 0);
  const totalRefundAtLock = atRisk.reduce((s, p) => s + p.refundAtLock, 0);
  const actionAddedRefundAtLock = Math.max(0, totalRefundAtLock - baselineRefundAtLock);
  // On live trade edit, do not attribute an already-pending baseline cancellation to a sale that leaves capacity unchanged (W10-R3a).
  if (actionAddedRefundAtLock <= 0) return null;
  return {
    isConditional: true,
    currentExposureFloor: hi.currentExposureFloor,
    projectedExposureFloor: projExpFloor,
    currentCapacity: hi.currentCapacity,
    projectedCapacity: projCap,
    activePolicyCount: activePolicies.length,
    policiesAtRisk: atRisk,
    newlyCancelledPoliciesAtRisk: newlyAtRisk,
    totalRefundAtLock,
    baselineRefundAtLock,
    actionAddedRefundAtLock,
    triggerSource: 'seller_trade',
    postConstructionExposureChange: null,
  };
}

function updateTradeInsuranceClarityLive() {
  const el = document.getElementById('trade-insurance-clarity-live');
  if (!el || !appState.view) return;
  const risk = computeLocalSellerTradeInsuranceRisk(
    appState.view,
    appState.tradeForm.role,
    appState.tradeForm.tileIndex,
    appState.tradeForm.shareAmount,
  );
  el.innerHTML = renderSellerInsuranceWarningHtml(risk);
}

function renderBankClarityHtml(view, amountRaw) {
  const hi = view?.decisionClarity?.heatInsurance;
  if (!hi) return '';
  const priv = view.privateState;
  const parsed = parseStrictInteger(amountRaw, { min: 1 });
  const amt = parsed.ok ? parsed.value : 0;

  const ciN = toBigInt(hi.currentCIHoldingsBook?.n ?? hi.currentCIHoldingsBookFloor ?? 0);
  const ciD = toBigInt(hi.currentCIHoldingsBook?.d ?? 1);
  const safeD = ciD > 0n ? ciD : 1n;

  const curDebt = priv.bankDebt;
  const curExpFloor = hi.currentExposureFloor;
  const curCap = hi.currentCapacity;
  const activePolicies = Array.isArray(hi.activePolicies) ? hi.activePolicies : [];

  // Pre-commitment warning for repaying `amt` (if viewer holds debt & insurance).
  let repayWarnHtml = '';
  if (hi.insuranceEnabled && curDebt > 0 && amt > 0) {
    const repayAmt = Math.min(curDebt, amt);
    const projDebt = curDebt - repayAmt;
    const projExpNum = BigInt(projDebt) * safeD + ciN;
    const projExpFloor = Number(projExpNum / safeD);
    const projCap = Math.min(hi.maxPolicies ?? 3, Number(projExpNum / (1000n * safeD)));
    const baselineExcess = Math.max(0, activePolicies.length - curCap);
    const excess = Math.max(0, activePolicies.length - projCap);
    const addedExcess = Math.max(0, excess - baselineExcess);
    if (addedExcess > 0 && baselineExcess === 0) {
      const atRisk = activePolicies.slice(0, excess);
      const refund = atRisk.reduce((s, p) => s + p.cancelRefund80, 0);
      repayWarnHtml = `<div class="w10-warn-box">${escapeHtml(
        L(
          'w10InsRiskWarn',
          {
            before: formatMoney(curExpFloor),
            after: formatMoney(projExpFloor),
            capBefore: curCap,
            capAfter: projCap,
            count: excess,
            ids: atRisk.map((p) => p.id).join(', '),
            refund: formatMoney(refund),
          },
          `Warning: this reduces exposure from ${formatMoney(curExpFloor)} to ${formatMoney(projExpFloor)} and capacity from ${curCap} to ${projCap}. The ${excess} newest policy(ies) (${atRisk.map((p) => p.id).join(', ')}) will be cancelled at Phase 2 lock for an 80% refund (${formatMoney(refund)}).`,
        ),
      )}</div>`;
    } else if (addedExcess > 0 && baselineExcess > 0) {
      const basePols = activePolicies.slice(0, baselineExcess);
      const newPols = activePolicies.slice(baselineExcess, excess);
      const baseRefund = basePols.reduce((s, p) => s + p.cancelRefund80, 0);
      const addedRefund = newPols.reduce((s, p) => s + p.cancelRefund80, 0);
      const totalRefund = baseRefund + addedRefund;
      repayWarnHtml = `<div class="w10-warn-box">${escapeHtml(
        L(
          'w10InsRiskWarnAdditional',
          {
            before: formatMoney(curExpFloor),
            after: formatMoney(projExpFloor),
            capBefore: curCap,
            capAfter: projCap,
            count: addedExcess,
            ids: newPols.map((p) => p.id).join(', '),
            refund: formatMoney(addedRefund),
            base: formatMoney(baseRefund),
            total: formatMoney(totalRefund),
          },
          `Warning: this lowers exposure from ${formatMoney(curExpFloor)} to ${formatMoney(projExpFloor)} and capacity from ${curCap} to ${projCap}. ${addedExcess} additional policy(ies) (${newPols.map((p) => p.id).join(', ')}) will cancel at Phase 2 lock for ${formatMoney(addedRefund)} (total lock refund ${formatMoney(totalRefund)}, including ${formatMoney(baseRefund)} already pending).`,
        ),
      )}</div>`;
    } else if (excess > 0 && addedExcess === 0) {
      // W10-R3a: Current submitted position already exceeds capacity; do not claim capacity drops 1 -> 1.
      const basePols = activePolicies.slice(0, baselineExcess);
      const baseRefund = basePols.reduce((s, p) => s + p.cancelRefund80, 0);
      repayWarnHtml = `<div class="w10-clarity-box" style="margin-top:4px">${escapeHtml(
        L(
          'w10InsAlreadyPendingInfo',
          {
            before: formatMoney(curExpFloor),
            after: formatMoney(projExpFloor),
            capAfter: projCap,
            active: activePolicies.length,
            count: baselineExcess,
            ids: basePols.map((p) => p.id).join(', '),
            refund: formatMoney(baseRefund),
          },
          `Current position already has ${baselineExcess} policy(ies) (${basePols.map((p) => p.id).join(', ')}) projected to cancel at Phase 2 lock for ${formatMoney(baseRefund)} (capacity ${projCap} with ${activePolicies.length} active policies). This repayment lowers exposure ${formatMoney(curExpFloor)} → ${formatMoney(projExpFloor)}, keeps capacity at ${projCap}, and adds $0 to that refund.`,
        ),
      )}</div>`;
    } else if (activePolicies.length > 0) {
      repayWarnHtml = `<div class="w10-ok-box">${escapeHtml(
        L(
          'w10InsNoRisk',
          { after: formatMoney(projExpFloor), capAfter: projCap },
          `Projected exposure ${formatMoney(projExpFloor)} keeps capacity at ${projCap} — no active insurance policy is at cancellation risk.`,
        ),
      )}</div>`;
    }
  }

  // W10-R1c: Recession branch matches engine/heat.ts — zero spending Heat, zero cooling, recovery +10 (+10 stimulus if >= $500).
  if (hi.isRecession) {
    const projHeat = hi.recessionProjectedHeatWithEnacted ?? Math.min(100, hi.openingHeat + 10);
    const gain = Math.max(0, projHeat - hi.openingHeat);
    const stimNote = hi.pendingQualifyingStimulus
      ? L(
          'w10HeatRecessionStimPending',
          { proj: hi.recessionProjectedHeatWithPending ?? Math.min(100, hi.openingHeat + 20) },
          `Pending stimulus >= $500 would add +10 recovery (projected Heat ${hi.recessionProjectedHeatWithPending ?? Math.min(100, hi.openingHeat + 20)}).`,
        )
      : hi.enactedQualifyingStimulus
        ? L('w10InvestHeatStimBonus', null, 'Includes +10 qualifying stimulus recovery bonus.')
        : L('w10HeatRecessionStimNone', null, 'No stimulus >= $500 active — recovery stays at base +10.');
    const repayLine =
      curDebt > 0 && amt > 0
        ? `<div class="small" style="margin-top:3px">${escapeHtml(
            L(
              'w10HeatRecessionRepayInfo',
              {
                amt: formatMoney(Math.min(curDebt, amt)),
                before: formatMoney(curDebt),
                after: formatMoney(Math.max(0, curDebt - amt)),
              },
              `Repaying ${formatMoney(Math.min(curDebt, amt))} lowers bank debt ${formatMoney(curDebt)} → ${formatMoney(Math.max(0, curDebt - amt))} (0 Heat change in Recession).`,
            ),
          )}</div>`
        : '';

    return `
      <div class="w10-clarity-box" style="margin-top:8px">
        <div class="w10-clarity-title">${escapeHtml(L('w10HeatInsTitle', null, 'Pre-Commitment Heat & Insurance Check'))}</div>
        <div class="small">${escapeHtml(
          L(
            'w10HeatRecessionLine',
            { open: hi.openingHeat, proj: projHeat, gain },
            `Recession recovery: opening Heat ${hi.openingHeat} → ${projHeat} (+${gain} recovery; exits at 35). Spending Heat: 0 · Cooling: 0 · Bank borrowing blocked; repayment legal.`,
          ),
        )}</div>
        <div class="small muted" style="margin-top:3px">${escapeHtml(stimNote)}</div>
        ${repayLine}
        ${repayWarnHtml}
      </div>
    `;
  }

  // Normal branch (Recovery / Boom / Overheating): separate baseline, borrowing, and repayment clearly.
  const div = BigInt(160 * Math.max(1, hi.playerCount ?? 4));
  const calcSpendPts = (s) => Number((6n * BigInt(Math.max(0, s))) / div);
  const calcNeedNext = (s, pts) => Math.max(0, Number((BigInt(pts + 1) * div + 5n) / 6n) - Math.max(0, s));

  const baseSpend = hi.ownQualifyingSpend ?? 0;
  const basePts = hi.ownSpendHeatPoints ?? calcSpendPts(baseSpend);
  const baseNeed = hi.additionalSpendForNextHeatStep ?? calcNeedNext(baseSpend, basePts);

  let actionLines = '';
  if (amt > 0) {
    const borrowDebt = curDebt + amt;
    const borrowSpend = (hi.ownPendingBuildSpend ?? 0) + Math.max(0, borrowDebt - (hi.ownOpeningBankDebt ?? 0));
    const borrowPts = calcSpendPts(borrowSpend);
    const borrowNeed = calcNeedNext(borrowSpend, borrowPts);
    actionLines += `<div class="small" style="margin-top:3px">${escapeHtml(
      L(
        'w10HeatBorrowLine',
        {
          amt: formatMoney(amt),
          spend: formatMoney(borrowSpend),
          pts: borrowPts,
          need: formatMoney(borrowNeed),
        },
        `If borrowing ${formatMoney(amt)}: own build/debt ${formatMoney(borrowSpend)} (+${borrowPts} Heat, +${formatMoney(borrowNeed)} to next step; conditional on citywide L netting).`,
      ),
    )}</div>`;

    if (curDebt > 0) {
      const repayAmt = Math.min(curDebt, amt);
      const repayDebt = curDebt - repayAmt;
      const repaySpend = (hi.ownPendingBuildSpend ?? 0) + Math.max(0, repayDebt - (hi.ownOpeningBankDebt ?? 0));
      const repayPts = calcSpendPts(repaySpend);
      actionLines += `<div class="small muted" style="margin-top:3px">${escapeHtml(
        L(
          'w10HeatRepayLine',
          {
            amt: formatMoney(repayAmt),
            before: formatMoney(curDebt),
            after: formatMoney(repayDebt),
            spend: formatMoney(repaySpend),
            pts: repayPts,
          },
          `If repaying ${formatMoney(repayAmt)}: bank debt ${formatMoney(curDebt)} → ${formatMoney(repayDebt)}; own qualifying spend ${formatMoney(repaySpend)} (+${repayPts} Heat; citywide L netted across all players before clamping at 0).`,
        ),
      )}</div>`;
    }
  }

  return `
    <div class="w10-clarity-box" style="margin-top:8px">
      <div class="w10-clarity-title">${escapeHtml(L('w10HeatInsTitle', null, 'Pre-Commitment Heat & Insurance Check'))}</div>
      <div class="small muted">${escapeHtml(
        L(
          'w10HeatStepLine',
          {
            spend: formatMoney(baseSpend),
            pts: basePts,
            need: formatMoney(baseNeed),
            cool: hi.baseCooling ?? 8,
          },
          `Conditional own spend/debt: ${formatMoney(baseSpend)} (+${basePts} Heat) · +${formatMoney(baseNeed)} more reaches next Heat step · Cooling: -${hi.baseCooling ?? 8} · Recession at 90 (resets to 15) · Subject to citywide net voluntary debt L`,
        ),
      )}</div>
      ${actionLines}
      ${repayWarnHtml}
    </div>
  `;
}

function updateBankClarityLive() {
  const el = document.getElementById('bank-clarity-live');
  if (!el || !appState.view) return;
  el.innerHTML = renderBankClarityHtml(appState.view, appState.bankForm.amount);
}

function renderElectionClarityHtml(view, spendRaw) {
  const pol = view?.decisionClarity?.politics;
  if (!pol) return '';
  const el = pol.election;
  const priv = view.privateState;
  const parsed = parseStrictInteger(spendRaw, { allowEmpty: true, emptyDefault: 0, min: 0 });
  const spend = parsed.ok ? parsed.value : 0;
  const campVotes = spend > 0 ? Math.floor(Math.sqrt(Math.floor(spend / 100))) : 0;
  const totalVotes =
    el.baseVotes + el.parkVotes + el.underdogVotes + el.roleVotes + el.restructuringVotes + campVotes;
  const tierMin = campVotes * campVotes * 100;
  const excess = spend - tierMin;
  const nextVotes = campVotes + 1;
  const nextSpend = nextVotes * nextVotes * 100;
  const reachStr =
    nextSpend <= priv.freeCash
      ? L('w10PolTierReachable', null, ', within free cash')
      : L('w10PolTierUnreachable', null, ', exceeds free cash');

  return `
    <div class="w10-clarity-box" style="margin-top:6px">
      <div class="w10-clarity-title">${escapeHtml(L('w10PolVotesTitle', null, 'Your Vote Breakdown'))}</div>
      <div class="small">${escapeHtml(
        L(
          'w10PolVotesLine',
          {
            base: el.baseVotes,
            park: el.parkVotes,
            underdog: el.underdogVotes,
            role: el.roleVotes,
            restruct: el.restructuringVotes,
            camp: campVotes,
            total: totalVotes,
          },
          `Base ${el.baseVotes} + Parks ${el.parkVotes} + Underdog ${el.underdogVotes} + Role ${el.roleVotes} + Restructuring ${el.restructuringVotes} + Campaign ${campVotes} = ${totalVotes} votes`,
        ),
      )}</div>
      <div class="small muted" style="margin-top:3px">${escapeHtml(
        L(
          'w10PolTierInfo',
          {
            spend: formatMoney(spend),
            votes: campVotes,
            min: formatMoney(tierMin),
            nextVotes,
            nextSpend: formatMoney(nextSpend),
            reach: reachStr,
          },
          `Custom spend ${formatMoney(spend)} buys ${campVotes} campaign vote(s) (tier min ${formatMoney(tierMin)}; next tier +${nextVotes} needs ${formatMoney(nextSpend)}${reachStr}). Full ${formatMoney(spend)} goes to city budget.`,
        ),
      )}</div>
      ${
        excess > 0
          ? `<div class="w10-warn-box">${escapeHtml(
              L(
                'w10PolTierExcessWarn',
                { excess: formatMoney(excess), min: formatMoney(tierMin), spend: formatMoney(spend) },
                `Note: ${formatMoney(excess)} above the ${formatMoney(tierMin)} minimum adds 0 extra votes, while the full ${formatMoney(spend)} still transfers to city budget.`,
              ),
            )}</div>`
          : ''
      }
    </div>
  `;
}

function updateElectionClarityLive() {
  const el = document.getElementById('election-clarity-live');
  if (!el || !appState.view) return;
  el.innerHTML = renderElectionClarityHtml(appState.view, appState.electionForm.campaignSpend);
}

function renderPublicDecreeTermsHtml(view, rawDecree, clarityItem) {
  const pub = view.publicState;
  const dc = view.decisionClarity?.politics?.decrees;
  const dec = rawDecree?.decree || {};
  const kind = clarityItem?.kind ?? dec.kind;
  const nSeats = clarityItem?.playerCount ?? Math.max(1, pub.playerOrder.length);
  if (kind === 'stimulus') {
    const req = clarityItem?.requestedAmount ?? dec.amount ?? 0;
    const each = clarityItem?.conditionalPerPlayerStimulus ?? Math.floor(req / nSeats);
    const total = clarityItem?.normalizedTotal ?? each * nSeats;
    const bonus = clarityItem?.triggersRecessionHeatBonus
      ? L('w10DecreeBonusYes', null, 'YES (+10 extra recovery in Recession)')
      : L('w10DecreeBonusNo', null, 'NO (below $500 threshold or not in Recession)');
    return `<div class="w10-clarity-box" data-w10-decree-terms="stimulus" style="margin:4px 0"><div class="small">${escapeHtml(
      L(
        'w10DecreeTermStimulus',
        { req: formatMoney(req), total: formatMoney(total), each: formatMoney(each), n: nSeats, bonus },
        `Proposed ${formatMoney(req)} → normalized ${formatMoney(total)} total (${formatMoney(each)} per player × ${nSeats} seats). Enacted: pays ${formatMoney(each)}/player. Vetoed: $0 paid. Recession +10 Heat bonus: ${bonus}.`,
      ),
    )}</div></div>`;
  }
  if (kind === 'subsidy') {
    const target = clarityItem?.target ?? dec.target ?? '—';
    const cost = clarityItem?.reservedBudget ?? rawDecree?.reservedBudget ?? 200;
    return `<div class="w10-clarity-box" data-w10-decree-terms="subsidy" style="margin:4px 0"><div class="small">${escapeHtml(
      L('w10DecreeTermSubsidy', { target, cost: formatMoney(cost) }, `Target: ${target} · Cost: ${formatMoney(cost)} reserved. Enacted: 1.15× revenue on ${target}. Vetoed: ${formatMoney(cost)} returned.`),
    )}</div></div>`;
  }
  if (kind === 'inspection') {
    const target = clarityItem?.target ?? dec.target ?? '—';
    return `<div class="w10-clarity-box" data-w10-decree-terms="inspection" style="margin:4px 0"><div class="small">${escapeHtml(
      L('w10DecreeTermInspection', { target }, `Target: ${target} · Cost: $0. Enacted: 0.85× revenue on ${target} (cannot repeat next year). Vetoed: no penalty.`),
    )}</div></div>`;
  }
  if (kind === 'rate_adjustment') {
    const delta = clarityItem?.deltaPct ?? dec.deltaPct ?? 0;
    const debt = dc?.viewerBankDebtAffected ?? view.privateState?.bankDebt ?? 0;
    const impact =
      clarityItem?.viewerInterestDeltaIfEnacted ??
      (delta > 0 ? dc?.ratePlus2InterestDelta ?? 0 : dc?.rateMinus2InterestDelta ?? 0);
    return `<div class="w10-clarity-box" data-w10-decree-terms="rate_adjustment" style="margin:4px 0"><div class="small">${escapeHtml(
      L(
        'w10DecreeTermRate',
        { delta: delta > 0 ? `+${delta}` : String(delta), debt: formatMoney(debt), impact: formatSignedMoney(impact) },
        `Direction: ${delta > 0 ? '+' : ''}${delta}pp · Cost: $0. On your bank debt (${formatMoney(debt)}): est. interest ${formatSignedMoney(impact)} if enacted.`,
      ),
    )}</div></div>`;
  }
  return '';
}

function renderDecreeDraftClarityHtml(view) {
  const dc = view?.decisionClarity?.politics?.decrees;
  if (!dc || !dc.isSittingMayor) return '';
  const pub = view.publicState;
  const nSeats = Math.max(1, pub.playerOrder.length);
  const kind = String(appState.decreeForm.kind ?? 'subsidy');
  const target = String(appState.decreeForm.target ?? 'Q1');
  const parsedAmt = parseStrictInteger(appState.decreeForm.amount, { min: 0 });
  const amt = parsedAmt.ok ? parsedAmt.value : 0;

  let line = '';
  if (kind === 'stimulus') {
    const each = Math.floor(amt / nSeats);
    const total = each * nSeats;
    const triggers = pub.isRecession && total >= (dc.stimulusRecessionHeatThreshold ?? 500);
    const bonus = triggers
      ? L('w10DecreeBonusYes', null, 'YES (+10 extra recovery in Recession)')
      : L('w10DecreeBonusNo', null, 'NO (below $500 threshold or not in Recession)');
    line = L(
      'w10DecreeTermStimulus',
      { req: formatMoney(amt), total: formatMoney(total), each: formatMoney(each), n: nSeats, bonus },
      `Proposed ${formatMoney(amt)} → normalized ${formatMoney(total)} total (${formatMoney(each)} per player × ${nSeats} seats). Recession +10 Heat bonus: ${bonus}.`,
    );
  } else if (kind === 'subsidy') {
    line = L(
      'w10DecreeTermSubsidy',
      { target, cost: formatMoney(dc.subsidyCost ?? 200) },
      `Target: ${target} · Cost: ${formatMoney(dc.subsidyCost ?? 200)} reserved. Enacted: 1.15× revenue on ${target}.`,
    );
  } else if (kind === 'inspection') {
    line = L(
      'w10DecreeTermInspection',
      { target },
      `Target: ${target} · Cost: $0. Enacted: 0.85× revenue on ${target} (cannot repeat next year).`,
    );
  } else if (kind === 'rate_adjustment') {
    const delta = target === '-2' ? -2 : 2;
    const impact = delta > 0 ? dc.ratePlus2InterestDelta : dc.rateMinus2InterestDelta;
    line = L(
      'w10DecreeTermRate',
      { delta: delta > 0 ? '+2' : '-2', debt: formatMoney(dc.viewerBankDebtAffected ?? 0), impact: formatSignedMoney(impact ?? 0) },
      `Direction: ${delta > 0 ? '+2' : '-2'}pp · Cost: $0. On your debt (${formatMoney(dc.viewerBankDebtAffected ?? 0)}): est. interest ${formatSignedMoney(impact ?? 0)}.`,
    );
  } else if (kind === 'embezzlement') {
    line = L(
      'w10DecreeDraftEmbezzle',
      { amt: formatMoney(amt), max: formatMoney(dc.maxEmbezzlementIfMayor ?? 0) },
      `Secret minor decree: diverts ${formatMoney(amt)} from actual budget (cap ${formatMoney(dc.maxEmbezzlementIfMayor ?? 0)}).`,
    );
  }
  return `
    <div class="w10-clarity-box" style="margin-top:6px">
      <div class="w10-clarity-title">${escapeHtml(L('w10DecreeDraftTitle', null, 'Draft Decree Terms & Conditional Effect'))}</div>
      <div class="small">${escapeHtml(line)}</div>
    </div>
  `;
}

function updateDecreeDraftClarityLive() {
  const el = document.getElementById('decree-clarity-live');
  if (!el || !appState.view) return;
  el.innerHTML = renderDecreeDraftClarityHtml(appState.view);
}

function renderTenderLivePreviewHtml(tc, quoteRaw) {
  if (!tc || tc.status !== 'active') return '';
  const trimmed = String(quoteRaw ?? '').trim();
  if (trimmed === '') {
    return `<div class="small v-neg">${escapeHtml(L('w10TenderQuoteCleared', { ceil: tc.ceiling }, `Quote cleared — enter a whole integer between $100 and $${tc.ceiling} before submitting.`))}</div>`;
  }
  const parsed = parseStrictInteger(trimmed, { min: tc.minQuote, max: tc.ceiling });
  if (!parsed.ok) {
    return `<div class="small v-neg">${escapeHtml(L('w10TenderQuoteLabel', { ceil: tc.ceiling }, `Sealed Quote ($100–$${tc.ceiling})`))}</div>`;
  }
  const net = parsed.value - tc.serviceCost;
  return `<div class="small muted">${escapeHtml(
    L(
      'w10TenderNetIfWon',
      { net: formatMoney(net), quote: formatMoney(parsed.value) },
      `If won: +${formatMoney(net)} net before tax (invoice ${formatMoney(parsed.value)} − $100 cost). Preview never guarantees a win.`,
    ),
  )}</div>`;
}

function updateTenderLivePreview() {
  const el = document.getElementById('tender-quote-live');
  const tc = appState.view?.decisionClarity?.tenders;
  if (!el || !tc) return;
  el.innerHTML = renderTenderLivePreviewHtml(tc, appState.tenderForm.quote);
  const submitBtn = document.querySelector('#municipal-tenders-card button[data-action="submit-municipal-tender"]');
  if (submitBtn) {
    const parsed = parseStrictInteger(appState.tenderForm.quote, { min: tc.minQuote, max: tc.ceiling });
    submitBtn.disabled = Boolean(appState.tenderSubmitting || !parsed.ok || !appState.tenderForm.packageKey);
  }
}

function renderMunicipalTendersCard(view) {
  const card = document.getElementById('municipal-tenders-card');
  if (!card) return;
  const pub = view.publicState;
  const priv = view.privateState;
  const tc = view.decisionClarity?.tenders;
  if (!tc || !tc.enabled) {
    card.classList.add('hidden');
    card.innerHTML = '';
    return;
  }
  card.classList.remove('hidden');
  const viewerSeat = view.seats.find((s) => s.id === view.viewerId);
  const isHumanViewer = viewerSeat?.kind === 'human';
  const trStatus = (st) => globalThis.MetropolisI18n?.translateOrderStatus?.(st) ?? st;

  let bodyHtml = '';
  if (tc.status === 'pending_funding') {
    bodyHtml = `<p class="muted small">${escapeHtml(L('w10TenderPendingFunding', null, 'Funding locks at Year 9 close after scheduled budget reconciliation (requires B >= $900).'))}</p>`;
  } else if (tc.status === 'inactive_no_reconciliation') {
    bodyHtml = `<p class="muted small">${escapeHtml(L('w10TenderInactiveNoRec', null, 'Pilot inactive: scheduled Year 9 budget reconciliation did not occur (no hidden budget probing).'))}</p>`;
  } else if (tc.status === 'inactive_insufficient_budget') {
    bodyHtml = `<p class="muted small">${escapeHtml(L('w10TenderInactiveLowBudget', { b: formatMoney(tc.reconciledBudgetBase ?? 0) }, `Pilot inactive: reconciled Year 9 budget (${formatMoney(tc.reconciledBudgetBase ?? 0)}) was below the $900 minimum.`))}</p>`;
  } else {
    const budgetSplitLine = `<div class="small muted">${escapeHtml(
      L(
        'w10PolBudgetSplit',
        { spendable: formatMoney(tc.spendablePublishedBudget), reserve: formatMoney(tc.remainingReserve) },
        `Spendable published budget: ${formatMoney(tc.spendablePublishedBudget)} (unaudited) · Dedicated tender reserve: ${formatMoney(tc.remainingReserve)}`,
      ),
    )}</div>`;
    const rulesLine = `<div class="small muted" style="margin-top:3px">${escapeHtml(
      L(
        'w10TenderRulesLine',
        { ceil: tc.ceiling },
        `At most 1 optional sealed quote per year (100–${tc.ceiling}, 1 AP, $100 hold). Lowest quote wins (ties by tieOrder). Losers recover $100 (AP stays spent). Abstaining keeps $100 and 1 AP.`,
      ),
    )}</div>`;
    const tieOrderList = (tc.tieOrder || pub.tieOrder || []).map((pid) => getPlayerName(pub, pid)).join(' → ');
    const tieRank = tc.viewerTieOrderRank ?? Math.max(1, (pub.tieOrder || []).indexOf(view.viewerId) + 1);
    const deadlineTieLine = `<div class="small muted" style="margin-top:3px">${escapeHtml(
      L(
        'w10TenderDeadlineTie',
        { y: pub.year, rank: tieRank, n: pub.playerOrder.length, order: tieOrderList },
        `Deadline: Phase 2 lock · Your Y${pub.year} tie priority: #${tieRank}/${pub.playerOrder.length} (${tieOrderList})`,
      ),
    )}</div>`;

    const pkgCardsHtml = (tc.currentYearPackages || [])
      .map((pkg) => {
        const distStr = pkg.districts.join(' + ');
        const header = L('w10TenderPackageLabel', { key: pkg.key, districts: distStr, ceil: formatMoney(pkg.ceiling) }, `Package ${pkg.key} (${distStr}) · Ceiling ${formatMoney(pkg.ceiling)}`);
        let detailLine = '';
        if (pkg.status === 'awarded') {
          detailLine = `<div class="small v-pos">${escapeHtml(
            L(
              'w10TenderPostLockWon',
              {
                winner: pkg.winnerId ? getPlayerName(pub, pkg.winnerId) : '—',
                quote: formatMoney(pkg.winningQuote ?? 0),
                bids: pkg.validBidCount,
                released: formatMoney(pkg.unusedReleased),
              },
              `Awarded to ${pkg.winnerId ? getPlayerName(pub, pkg.winnerId) : '—'} at ${formatMoney(pkg.winningQuote ?? 0)} (${pkg.validBidCount} valid bid(s); ${formatMoney(pkg.unusedReleased)} unused released)`,
            ),
          )}</div>`;
        } else if (pkg.status === 'unfilled') {
          detailLine = `<div class="small muted">${escapeHtml(
            L(
              'w10TenderPostLockUnfilled',
              { released: formatMoney(pkg.unusedReleased) },
              `Unfilled (0 bids; ${formatMoney(pkg.unusedReleased)} released to spendable budget)`,
            ),
          )}</div>`;
        } else if (pkg.viewerEligible) {
          detailLine = `<div class="small v-pos">${escapeHtml(
            L(
              'w10TenderEligibleTiles',
              { prev: pkg.year - 1, tiles: pkg.viewerQualifyingTiles.map((i) => `#${padTileIdx(i)}`).join(', ') },
              `Eligible via Year ${pkg.year - 1} closing owner-CEO tile(s): ${pkg.viewerQualifyingTiles.map((i) => `#${padTileIdx(i)}`).join(', ')}`,
            ),
          )}</div>`;
        } else {
          detailLine = `<div class="small muted">${escapeHtml(
            L(
              'w10TenderBlockedIneligible',
              { prev: pkg.year - 1, districts: distStr },
              `Ineligible: requires closing Year ${pkg.year - 1} as owner-CEO of >= 1 developed R/I/C/P plot in ${distStr}.`,
            ),
          )}</div>`;
        }
        return `<div class="w10-tender-pkg"><strong>${escapeHtml(header)}</strong>${detailLine}</div>`;
      })
      .join('');

    let formOrReceiptHtml = '';
    if (tc.ownCurrentYearBid) {
      const b = tc.ownCurrentYearBid;
      formOrReceiptHtml = `<div class="w10-ok-box" style="margin-top:6px">${escapeHtml(
        L(
          'w10TenderPrivateReceipt',
          { y: b.year, key: b.packageKey, quote: formatMoney(b.quote), status: trStatus(b.status) },
          `Private Year ${b.year} Tender Receipt: Package ${b.packageKey} · Quote ${formatMoney(b.quote)} · Hold $100 · Status: ${trStatus(b.status)}`,
        ),
      )}</div>`;
    } else if (isHumanViewer && isPhase2Open(view) && tc.canSubmitNow) {
      const eligibleOpen = (tc.currentYearPackages || []).filter((p) => p.status === 'open' && p.viewerEligible);
      const validKeys = eligibleOpen.map((p) => p.key);
      const initKey = `${appState.gameId}:${view.viewerId}:Y${pub.year}`;
      if (!validKeys.includes(appState.tenderForm.packageKey)) {
        appState.tenderForm.packageKey = validKeys[0] ?? '';
      }
      // W10-R1f: Only assign an initial default midpoint once per (game, viewer, year).
      // Never restore midpoint after the player explicitly clears or edits the quote!
      if (appState.tenderForm.initializedForKey !== initKey) {
        appState.tenderForm.initializedForKey = initKey;
        if (!appState.tenderForm.userEditedQuote && appState.tenderForm.quote === '') {
          appState.tenderForm.quote = String(
            Math.min(
              tc.ceiling,
              Math.max(tc.minQuote, Math.floor((tc.minQuote + tc.ceiling) / 2)),
            ),
          );
        }
      }
      const parsedQuote = parseStrictInteger(appState.tenderForm.quote, {
        min: tc.minQuote,
        max: tc.ceiling,
      });
      const canClickSubmit = !appState.tenderSubmitting && parsedQuote.ok && Boolean(appState.tenderForm.packageKey);
      const readyNote = viewerSeat?.ready
        ? `<div class="small muted" style="margin-top:4px">${escapeHtml(L('w10TenderBlocked_READY', null, 'You are marked Ready — unready if you wish to wait before lock.'))}</div>`
        : '';
      formOrReceiptHtml = `
        <div class="form-row-2" style="margin-top:8px">
          <label class="field">
            <span>${escapeHtml(L('w10TenderPackageField', null, 'Package'))}</span>
            <select id="tender-package">
              ${eligibleOpen.map((p) => `<option value="${escapeHtml(p.key)}" ${appState.tenderForm.packageKey === p.key ? 'selected' : ''}>${escapeHtml(p.key)} (${escapeHtml(p.districts.join(' + '))}) · <= ${formatMoney(p.ceiling)}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('w10TenderQuoteLabel', { ceil: tc.ceiling }, `Sealed Quote ($100–$${tc.ceiling})`))}</span>
            <input id="tender-quote" type="number" min="${tc.minQuote}" max="${tc.ceiling}" step="1" value="${escapeHtml(String(appState.tenderForm.quote))}" />
          </label>
        </div>
        <div id="tender-quote-live">${renderTenderLivePreviewHtml(tc, appState.tenderForm.quote)}</div>
        ${readyNote}
        <div class="btn-row" style="margin-top:6px">
          <button type="button" class="btn btn-primary btn-sm" data-action="submit-municipal-tender" ${canClickSubmit ? '' : 'disabled'}>
            ${escapeHtml(appState.tenderSubmitting ? L('tileBidSubmitting', null, 'Submitting...') : L('w10TenderSubmitBtn', null, 'Submit Sealed Quote (1 AP)'))}
          </button>
        </div>
      `;
    } else if (tc.isProgramYearNow) {
      // W10-R1f: Always explain WHY the quote form is unavailable for an eligible or blocked seat.
      const code = !isPhase2Open(view) && tc.blockedSummaryCode === null
        ? 'CLOCK_EXPIRED'
        : tc.blockedSummaryCode;
      if (code) {
        const blockMsg = L(
          `w10TenderBlocked_${code}`,
          { y: pub.year, prev: pub.year - 1, free: formatMoney(priv.freeCash) },
          `Quote unavailable (${code}).`,
        );
        formOrReceiptHtml = `<div class="w10-warn-box" data-w10-tender-blocked="${escapeHtml(code)}" style="margin-top:6px">${escapeHtml(blockMsg)}</div>`;
      }
    }

    const pastPkgs = (tc.pastYearPackages || []).slice(-4);
    const pastHtml =
      pastPkgs.length > 0
        ? `<div class="divider"></div><div class="small muted">${pastPkgs
            .map((p) =>
              p.status === 'awarded'
                ? L(
                    'w10TenderPastWon',
                    {
                      y: p.year,
                      key: p.key,
                      winner: p.winnerId ? getPlayerName(pub, p.winnerId) : '—',
                      quote: formatMoney(p.winningQuote ?? 0),
                      bids: p.validBidCount,
                    },
                    `Y${p.year} ${p.key}: ${p.winnerId ? getPlayerName(pub, p.winnerId) : '—'} (${formatMoney(p.winningQuote ?? 0)}, ${p.validBidCount} bids)`,
                  )
                : L('w10TenderPastUnfilled', { y: p.year, key: p.key }, `Y${p.year} ${p.key}: Unfilled`),
            )
            .join(' · ')}</div>`
        : '';

    bodyHtml = `${budgetSplitLine}${rulesLine}${deadlineTieLine}${pkgCardsHtml}${formOrReceiptHtml}${pastHtml}`;
  }

  card.innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('w10TenderTitle', null, 'Municipal Service Tenders (Pilot · Y10–12)'))}</h3>
      <span class="mono-tag">${escapeHtml(L('w10TenderBadgeReserve', { reserve: formatMoney(tc.remainingReserve) }, `Reserve ${formatMoney(tc.remainingReserve)}`))}</span>
    </div>
    ${bodyHtml}
  `;
}

function renderNegotiationSuggestionPanel(view, canNegotiate) {
  const panel = document.getElementById('negotiation-suggestion-panel');
  if (!panel) return;
  const pub = view.publicState;
  const sug = view.decisionClarity?.negotiationSuggestion;
  if (!sug || !canNegotiate) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    return;
  }
  panel.classList.remove('hidden');
  const cpName = getPlayerName(pub, sug.counterpartyId);
  const d = sug.draft || {};
  const params = {
    name: cpName,
    supplier: d.supplierTileIndex !== undefined ? padTileIdx(d.supplierTileIndex) : '',
    recipient: d.recipientTileIndex !== undefined ? padTileIdx(d.recipientTileIndex) : '',
    tile: d.tileIndex !== undefined ? padTileIdx(d.tileIndex) : d.collateralTileIndex !== undefined ? padTileIdx(d.collateralTileIndex) : '',
    qty: d.quantity ?? '',
    price: d.annualPrice !== undefined ? formatMoney(d.annualPrice) : '',
    amt: d.funderContribution !== undefined ? formatMoney(d.funderContribution) : d.principal !== undefined ? formatMoney(d.principal) : '',
    rate: d.annualInterestRatePct ?? '',
    start: pub.year,
    end: sug.termEndYear,
    payments: sug.scheduledInterestPayments ?? Math.max(1, (sug.termEndYear ?? pub.year) - pub.year + 1),
    annual: formatMoney(sug.annualInterestAmount ?? (d.principal !== undefined && d.annualInterestRatePct !== undefined ? Math.ceil((d.principal * d.annualInterestRatePct) / 100) : 0)),
    you: formatSignedMoney(sug.estimatedViewerBenefit ?? 0),
    them: formatSignedMoney(sug.estimatedCounterpartyBenefit ?? 0),
    cost: formatMoney(sug.costToViewer ?? 0),
    outlay: formatMoney(sug.principalOrAnnualTransfer ?? sug.costToViewer ?? 0),
  };
  const estimateLineKey =
    sug.estimateBasis === 'contractual_interest_vs_principal'
      ? 'w10SugEstimatesLoanLine'
      : sug.estimateBasis === 'conditional_build_book_and_one_year'
        ? 'w10SugEstimatesBuildLine'
        : 'w10SugEstimatesLine';
  const privacyNoteKey =
    sug.estimateBasis === 'contractual_interest_vs_principal'
      ? 'w10SugLoanPrivacyNote'
      : 'w10SugPrivacyNote';
  panel.innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('w10SugTitle', null, 'Suggested Deal Opportunity (Editable Draft Only)'))}</h3>
      <span class="mono-tag">Y${sug.termEndYear}</span>
    </div>
    <div class="small">${escapeHtml(L(sug.summaryKey, params, sug.summaryKey))}</div>
    <div class="small" style="margin-top:4px"><strong>${escapeHtml(L(estimateLineKey, params, `Cond. 1-yr benefit: You ${params.you} · ${cpName} ${params.them} · Outlay ${params.outlay}`))}</strong></div>
    <div class="small muted" style="margin-top:4px">${escapeHtml(L(sug.viewerObligationKey, params, ''))}</div>
    <div class="small muted">${escapeHtml(L(sug.counterpartyObligationKey, params, ''))}</div>
    <div class="small muted">${escapeHtml(L(sug.riskNoteKey, params, ''))}</div>
    <div class="w10-disclaimer">${escapeHtml(L(privacyNoteKey, null, 'Derived only from public board state and your own finances — rival wallets are never inspected.'))}</div>
    <div class="btn-row" style="margin-top:6px">
      <button type="button" class="btn btn-secondary btn-sm" data-action="apply-negotiation-suggestion">${escapeHtml(L('w10SugOpenDraftBtn', null, 'Open Editable Draft'))}</button>
    </div>
  `;
}

function renderPreviewPanel(onFreshOpen = false) {
  const panel = document.getElementById('preview-panel');
  if (!panel) return;
  const p = appState.preview;
  if (!p || !p.ok) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const subtitleEl = document.getElementById('preview-subtitle');
  if (subtitleEl) {
    subtitleEl.textContent = formatPreviewSubtitle(appState.previewLabelMeta, appState.previewLabel);
  }
  const headingEl = document.getElementById('preview-heading-title');
  if (headingEl) {
    headingEl.textContent = L('drawerPreviewHeading', null, 'Impact Forecast');
  }
  const closeBtn = document.getElementById('btn-clear-preview');
  if (closeBtn) {
    closeBtn.textContent = L('hudClose', null, 'Close');
  }

  const imp = p.portfolioImpact;
  const profitDelta = rationalToNumber(imp.portfolioProfitDelta);
  const netBenefit = rationalToNumber(imp.netBenefitAfterOneTimeCost);
  const cashDelta = p.projectedCashAfterOneTimeCost - (appState.view?.privateState?.cash ?? 0);
  const noneLabel = L('tileBidBackupNone', null, 'None');

  const ownRows =
    p.projectedOwnershipChanges.length > 0
      ? `<div class="small" style="margin-top:6px"><strong>${escapeHtml(L('previewOwnershipChanges', null, 'Ownership Changes'))}:</strong> ${p.projectedOwnershipChanges
          .map(
            (c) =>
              `#${c.tileIndex}: ${c.sharesBefore}/${c.totalSharesBefore} → ${c.sharesAfter}/${c.totalSharesAfter} (CEO: ${c.ownerCeoAfter ? escapeHtml(c.ownerCeoAfter) : escapeHtml(noneLabel)})`,
          )
          .join(' · ')}</div>`
      : '';

  const tileDeltas = (imp.perTileImpacts ?? [])
    .filter((t) => t.cashDeltaChange !== 0)
    .slice(0, 6)
    .map((t) => `#${t.tileIndex}: ${formatSignedMoney(t.cashDeltaChange)}`)
    .join(' · ');

  const cf = p.cashFlowBreakdown ?? null;
  const totalInsRefund = cf ? cf.totalInsuranceRefund : (p.insuranceRisk?.totalRefundAtLock ?? 0);
  const baseInsRefund = cf ? cf.baselineInsuranceRefund : (p.insuranceRisk?.baselineRefundAtLock ?? 0);
  const addedInsRefund = cf
    ? cf.actionAddedInsuranceRefund
    : Math.max(0, totalInsRefund - baseInsRefund);
  const otherPending = cf ? (cf.survivingPendingOrdersCashDelta ?? cf.otherPendingCashDelta ?? 0) : 0;
  const actionDirect = cf ? cf.actionDirectCashDelta : (cashDelta - totalInsRefund);
  const cancelledOrdersCount = cf ? (cf.cancelledOrdersCount ?? 0) : 0;
  const cancelledOrdersTiles = cf && Array.isArray(cf.cancelledOrdersTiles) ? cf.cancelledOrdersTiles : [];
  const cancelledOrdersAvoidedCost = cf ? (cf.cancelledOrdersAvoidedCost ?? 0) : 0;
  const cancelledOrdersReleasedEscrow = cf ? (cf.cancelledOrdersReleasedEscrow ?? 0) : 0;
  const cancelledOrdersApRefunded = cf ? (cf.cancelledOrdersApRefunded ?? 0) : 0;
  const metaKind = appState.previewLabelMeta?.kind ?? '';
  const isTradePreview = metaKind === 'propose_trade' || metaKind === 'accept_trade';
  const isLoanPreview = metaKind === 'bank_borrow' || metaKind === 'p2p_loan';
  const showCashBreakdown =
    cashDelta > 0 ||
    totalInsRefund > 0 ||
    (isTradePreview && actionDirect !== 0 && otherPending !== 0);
  let cashInflowNote = '';
  if (showCashBreakdown) {
    let inflowText = '';
    if (
      cashDelta > 0 &&
      totalInsRefund > 0 &&
      addedInsRefund === 0 &&
      actionDirect === 0 &&
      otherPending === 0
    ) {
      inflowText = L(
        'previewCashInflowExistingInsuranceOnly',
        { amt: formatSignedMoney(cashDelta), refund: formatMoney(totalInsRefund) },
        `Cash inflow of ${formatSignedMoney(cashDelta)} comes solely from the already-pending Phase 2 lock insurance refund (${formatMoney(totalInsRefund)}); this previewed action adds $0 to cash flow or that refund (reported separately from 1-year operating profit).`,
      );
    } else if (
      cashDelta > 0 &&
      totalInsRefund > 0 &&
      addedInsRefund > 0 &&
      baseInsRefund === 0 &&
      actionDirect === 0 &&
      otherPending === 0
    ) {
      inflowText = L(
        'previewCashInflowInsuranceOnly',
        { amt: formatSignedMoney(cashDelta), refund: formatMoney(totalInsRefund) },
        `Cash inflow of ${formatSignedMoney(cashDelta)} comes from the projected Phase 2 lock insurance cancellation refund (${formatMoney(totalInsRefund)}) and is reported separately from 1-year operating profit.`,
      );
    } else if (
      cashDelta > 0 &&
      totalInsRefund > 0 &&
      addedInsRefund > 0 &&
      baseInsRefund === 0 &&
      actionDirect > 0 &&
      otherPending === 0 &&
      isTradePreview
    ) {
      inflowText = L(
        'previewCashInflowTradePlusInsurance',
        {
          amt: formatSignedMoney(cashDelta),
          other: formatMoney(actionDirect),
          refund: formatMoney(totalInsRefund),
        },
        `Cash inflow of ${formatSignedMoney(cashDelta)} combines ${formatMoney(actionDirect)} in share sale proceeds and ${formatMoney(totalInsRefund)} in Phase 2 lock insurance cancellation refund (reported separately from 1-year operating profit and surrendered share Book value).`,
      );
    } else if (
      cashDelta > 0 &&
      totalInsRefund === 0 &&
      otherPending === 0 &&
      actionDirect > 0 &&
      isTradePreview
    ) {
      inflowText = L(
        'previewCashInflowTradeOnly',
        { amt: formatSignedMoney(cashDelta) },
        `Cash inflow of ${formatSignedMoney(cashDelta)} from share sale proceeds is reported separately from 1-year operating profit and surrendered share Book value.`,
      );
    } else if (
      cashDelta > 0 &&
      totalInsRefund === 0 &&
      otherPending === 0 &&
      actionDirect > 0 &&
      isLoanPreview
    ) {
      inflowText = L(
        'previewCashInflowLoanOnly',
        { amt: formatSignedMoney(cashDelta) },
        `Cash inflow of ${formatSignedMoney(cashDelta)} from loan proceeds is reported separately from 1-year operating profit.`,
      );
    } else {
      // Exact component decomposition from actual transaction ledger and surviving pending orders (W10-R3a, W10-R4a).
      const parts = [];
      if (actionDirect > 0) {
        parts.push(
          isTradePreview
            ? L('previewPartTradeProceeds', { amt: formatSignedMoney(actionDirect) }, `${formatSignedMoney(actionDirect)} share sale proceeds`)
            : isLoanPreview
              ? L('previewPartLoanProceeds', { amt: formatSignedMoney(actionDirect) }, `${formatSignedMoney(actionDirect)} loan proceeds`)
              : L('previewPartActionDirect', { amt: formatSignedMoney(actionDirect) }, `${formatSignedMoney(actionDirect)} direct action cash flow`),
        );
      } else if (actionDirect < 0) {
        parts.push(
          isTradePreview
            ? L('previewPartTradePayment', { amt: formatSignedMoney(actionDirect) }, `${formatSignedMoney(actionDirect)} share purchase payment`)
            : L('previewPartActionOutlay', { amt: formatSignedMoney(actionDirect) }, `${formatSignedMoney(actionDirect)} direct action outlay`),
        );
      }
      if (baseInsRefund > 0 && addedInsRefund > 0) {
        parts.push(
          L('previewPartBaseInsRefund', { amt: formatSignedMoney(baseInsRefund) }, `${formatSignedMoney(baseInsRefund)} already-pending Phase 2 lock insurance refund`),
        );
        parts.push(
          L('previewPartAddedInsRefund', { amt: formatSignedMoney(addedInsRefund) }, `${formatSignedMoney(addedInsRefund)} additional Phase 2 lock insurance refund from this action`),
        );
      } else if (addedInsRefund > 0) {
        parts.push(
          L('previewPartAddedInsRefund', { amt: formatSignedMoney(addedInsRefund) }, `${formatSignedMoney(addedInsRefund)} Phase 2 lock insurance cancellation refund from this action`),
        );
      } else if (totalInsRefund > 0) {
        parts.push(
          L('previewPartExistingInsNoAdd', { amt: formatSignedMoney(totalInsRefund) }, `${formatSignedMoney(totalInsRefund)} already-pending Phase 2 lock insurance refund (this action adds $0)`),
        );
      }
      if (otherPending !== 0) {
        parts.push(
          L('previewPartOtherPending', { amt: formatSignedMoney(otherPending) }, `${formatSignedMoney(otherPending)} from surviving pending orders`),
        );
      }
      if (parts.length > 0) {
        inflowText = L(
          isTradePreview ? 'previewCashInflowBreakdownTrade' : 'previewCashInflowBreakdown',
          { amt: formatSignedMoney(cashDelta), parts: parts.join(' · ') },
          `Net cash change of ${formatSignedMoney(cashDelta)} breaks down as: ${parts.join(' · ')} (reported separately from 1-year operating profit).`,
        );
      } else if (cashDelta > 0) {
        inflowText = L(
          'previewCashInflowGeneric',
          { amt: formatSignedMoney(cashDelta) },
          `Cash inflow of ${formatSignedMoney(cashDelta)} is reported separately from 1-year operating profit.`,
        );
      }
    }
    if (inflowText) {
      cashInflowNote = `<div class="small muted" data-w10-cash-inflow-note="1" style="margin-top:4px">${escapeHtml(inflowText)}</div>`;
    }
  }

  let cancelledOrdersNoteHtml = '';
  if (cancelledOrdersCount > 0) {
    const tilesStr = cancelledOrdersTiles.map((idx) => `#${padTileIdx(idx)}`).join(', ');
    const noteText =
      cancelledOrdersAvoidedCost > 0 || cancelledOrdersReleasedEscrow > 0
        ? L(
            'w10CancelledOrdersDetail',
            {
              count: cancelledOrdersCount,
              tiles: tilesStr,
              escrow: formatMoney(cancelledOrdersReleasedEscrow),
              ap: cancelledOrdersApRefunded,
              avoided: formatMoney(cancelledOrdersAvoidedCost),
            },
            `Change-of-control order cancellation: ${cancelledOrdersCount} pending order(s) (${tilesStr}) cancelled, releasing ${formatMoney(cancelledOrdersReleasedEscrow)} escrow to free cash and returning ${cancelledOrdersApRefunded} AP (avoids ${formatMoney(cancelledOrdersAvoidedCost)} in projected spending vs. completing existing orders; does not add to sale proceeds).`,
          )
        : L(
            'w10CancelledOrdersNoCostDetail',
            {
              count: cancelledOrdersCount,
              tiles: tilesStr,
              ap: cancelledOrdersApRefunded,
            },
            `Change-of-control order cancellation: ${cancelledOrdersCount} pending order(s) (${tilesStr}) cancelled, returning ${cancelledOrdersApRefunded} AP (no escrow hold or projected spending change).`,
          );
    cancelledOrdersNoteHtml = `<div class="w10-clarity-box" data-w10-cancelled-orders-note="1" style="margin-top:6px">${escapeHtml(noteText)}</div>`;
  }

  document.getElementById('preview-body').innerHTML = `
    <div class="preview-kpi-grid">
      <div class="kpi-box">
        <span class="label">${escapeHtml(L('previewProfitDelta', null, 'Operating Profit Δ'))}</span>
        <span class="val ${profitDelta >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(profitDelta)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">${escapeHtml(L('previewOneTimeCost', null, 'One-Time Outlay'))}</span>
        <span class="val">${formatMoney(p.oneTimeCost)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">${escapeHtml(L('previewNetBenefit', null, 'Operating Net (1 yr)'))}</span>
        <span class="val ${netBenefit >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(netBenefit)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">${escapeHtml(L('previewFreeCash', null, 'Projected Free Cash'))}</span>
        <span class="val">${formatMoney(p.projectedFreeCash)}</span>
      </div>
    </div>
    <div class="small muted">
      ${escapeHtml(L('previewCashDelta', null, 'Cash change'))}: <strong>${formatSignedMoney(cashDelta)}</strong> ·
      ${escapeHtml(L('previewApLeft', null, 'AP left'))}: <strong>${p.projectedApRemaining}</strong> ·
      ${escapeHtml(L('previewDebtLimit', null, 'Debt / Max'))}: <strong>${formatMoney(p.projectedBankDebt)} / ${formatMoney(p.projectedMaxDebt)}</strong> ·
      ${escapeHtml(L('assetsEstInterest', null, 'Est. Interest'))}: <strong>${formatMoney(p.projectedEstimatedInterest)}</strong>
    </div>
    ${cashInflowNote}
    ${tileDeltas ? `<div class="small" style="margin-top:4px"><strong>${escapeHtml(L('previewTileProfitDelta', null, 'Tile Profit Δ'))}:</strong> ${escapeHtml(tileDeltas)}</div>` : ''}
    ${ownRows}
    ${cancelledOrdersNoteHtml}
    ${renderSellerInsuranceWarningHtml(p.insuranceRisk)}
    ${renderInvestmentComparisonHtml(p.investmentComparison)}
  `;

  // W9-R3c: When the user opens a fresh forecast while scrolled down in a compact drawer,
  // scroll the drawer container up only if the forecast sits above the current scroll window.
  if (onFreshOpen && typeof panel.getBoundingClientRect === 'function') {
    const card = document.querySelector?.('.actions-drawer-card');
    if (card && typeof card.getBoundingClientRect === 'function' && typeof card.scrollTop === 'number') {
      const cardRect = card.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      if (panelRect.top < cardRect.top) {
        card.scrollTop = Math.max(0, card.scrollTop + (panelRect.top - cardRect.top) - 8);
      }
    }
  }
}

// ==================== TAB 1: TILE & BUILD ====================

function renderTileTab() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;
  const tile = pub.tiles[appState.selectedTileIndex] ?? pub.tiles[1];
  const book = computeTileBook(tile, pub.config);
  const viewerSeat = view.seats.find((s) => s.id === view.viewerId);
  const isHumanViewer = viewerSeat?.kind === 'human';

  // Selected Tile Card
  const tileKindLabel =
    tile.kind === 'corner'
      ? L('tileKindCorner', null, 'corner')
      : tile.kind === 'hub'
        ? L('tileKindHub', null, 'hub')
        : L('tileKindBuildable', null, 'buildable');
  const tileDisplayName = globalThis.MetropolisI18n?.getTileDisplayName?.(tile) ?? tile.name;
  const shareRows = Object.entries(tile.shares)
    .map(([pid, amt]) => {
      const unres = getUnrestrictedShares(pub, tile.index, pid, priv);
      const lockLabel =
        pid === priv.viewerId
          ? L('tileLockedPledged', null, 'locked/pledged')
          : L('tileAntitrustLocked', null, 'antitrust locked');
      const lockedNote = unres < amt ? ` (${(amt - unres).toLocaleString()} ${lockLabel})` : '';
      return `<div class="share-row"><span>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</span><span class="mono">${amt.toLocaleString()} (${formatPct(amt, tile.totalShares)})${lockedNote}</span></div>`;
    })
    .join('');
  const bankRow =
    tile.bankShares > 0
      ? `<div class="share-row"><span>${escapeHtml(L('tileBankOwned', null, 'Bank'))}</span><span class="mono">${tile.bankShares.toLocaleString()} (${formatPct(tile.bankShares, tile.totalShares)})</span></div>`
      : '';

  document.getElementById('selected-tile-card').innerHTML = `
    <div class="card-head">
      <h3>#${tile.index} · ${escapeHtml(tileDisplayName)}</h3>
      <span class="mono-tag">${escapeHtml(tile.district ?? L('tileKindCorner', null, 'Corner'))} · ${escapeHtml(tileKindLabel)}</span>
    </div>
    <div class="small muted">
      ${escapeHtml(L('colBase', null, 'Base'))}: <strong>${formatMoney(tile.basePrice)}</strong> ·
      ${escapeHtml(L('tileAttraction', null, 'Attraction'))}: <strong>${tile.attraction}</strong> ·
      ${escapeHtml(L('colBook', null, 'Book'))}: <strong>${formatMoney(book)}</strong> ·
      ${escapeHtml(L('colType', null, 'Building'))}: <strong>${tile.building ? `${tile.building.type}${tile.building.level}` : escapeHtml(L('tileBuildingVacant', null, 'Vacant'))}</strong>
    </div>
    <div class="small muted" style="margin-top:4px">
      ${escapeHtml(L('tileController', null, 'Owner CEO'))}: <strong>${escapeHtml(tile.ownerCEO ? `${getPlayerName(pub, tile.ownerCEO)} (${tile.ownerCEO})` : L('tileNoOwner', null, 'Unowned'))}</strong> ·
      ${escapeHtml(L('tileActingCeo', null, 'Acting CEO'))}: <strong>${escapeHtml(tile.actingCEO ? `${getPlayerName(pub, tile.actingCEO)} (${tile.actingCEO})` : L('tileBidBackupNone', null, 'None'))}</strong>
      ${tile.acquiredYear !== null ? ` · ${escapeHtml(L('tileAcquiredPrefix', { y: tile.acquiredYear }, `Acquired: Y${tile.acquiredYear}`))}` : ''}
      ${tile.buildContractLockedUntilStep2 ? ` · <strong class="v-warn">${escapeHtml(L('tileContractLockedBadge', null, 'Contract Locked'))}</strong>` : ''}
    </div>
    <div class="share-bar-list">
      ${shareRows || bankRow ? shareRows + bankRow : `<span class="muted small">${escapeHtml(L('tileNoShareholders', null, 'No shareholders yet.'))}</span>`}
    </div>
  `;

  // Tile Actions Card (Year 0 Draft / Sealed Bid / Construction / Demolish Vote)
  const actionsCard = document.getElementById('tile-actions-card');
  if (!isHumanViewer) {
    actionsCard.innerHTML =
      `<h3>${escapeHtml(L('drawerBotSeatTitle', null, 'Bot Seat (Read-Only)'))}</h3><p class="muted small">${escapeHtml(L('drawerBotSeatBody', null, 'Switch to a human seat to submit commands, or click Step Bots in the top bar.'))}</p>`;
  } else if (pub.phase === 'year0_land_draft') {
    const activePid = pub.draftOrder[pub.draftCursor];
    const canDraft =
      activePid === view.viewerId &&
      tile.kind === 'buildable' &&
      (tile.district === 'Q1' || tile.district === 'Q2') &&
      tile.totalShares === 0;
    actionsCard.innerHTML = `
      <h3>${escapeHtml(L('stageYear0Draft', null, 'Year 0 Land Draft'))}</h3>
      <p class="muted small">
        ${escapeHtml(activePid === view.viewerId ? L('guideYourDraft', null, `Current turn: ${getPlayerName(pub, activePid)}. Select an unowned Q1 or Q2 buildable plot.`) : L('guideWaitDraft', { name: getPlayerName(pub, activePid) }, `Current turn: ${getPlayerName(pub, activePid)}.`))}
      </p>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-action="draft-tile" ${canDraft ? '' : 'disabled'}>
          ${escapeHtml(L('tileDraftPlot', { i: tile.index < 10 ? '0' + tile.index : String(tile.index), price: tile.basePrice }, `Draft Tile #${tile.index} (${formatMoney(tile.basePrice)})`))}
        </button>
      </div>
    `;
  } else if (pub.phase === 'year0_role_draft') {
    const activePid = pub.roleDraftOrder?.[pub.roleDraftCursor];
    const isMyTurn = activePid === view.viewerId && (priv.connectionStatus ?? 'connected') === 'connected';
    const availableSet = new Set(pub.availableRoles ?? []);
    actionsCard.innerHTML = `
      <h3>${escapeHtml(L('stageYear0Role', null, 'Year 0 Reverse-Order Role Selection (15s)'))}</h3>
      <p class="muted small">
        ${escapeHtml(isMyTurn ? L('guideYourRole', null, 'Pick one unique asymmetric role:') : L('guideWaitRole', { name: getPlayerName(pub, activePid) }, `Current turn: ${getPlayerName(pub, activePid)}.`))}
      </p>
      <div class="role-choice-grid">
        ${Object.keys(ROLE_META)
          .map((rid) => {
            const meta = getLocRoleMeta(rid) || ROLE_META[rid];
            const avail = availableSet.has(rid);
            return `
              <button type="button" class="choice-card" data-action="select-role" data-role="${escapeHtml(rid)}" ${isMyTurn && avail ? '' : 'disabled'}>
                <strong>${escapeHtml(meta.name)} ${avail ? '' : '✕'}</strong>
                <span class="muted small">${escapeHtml(meta.summary)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (pub.phase === 'year0_objective_draft') {
    const picked = priv.secretObjective;
    const candidates = priv.objectiveCandidates ?? [];
    const canPick = picked === null && (priv.connectionStatus ?? 'connected') === 'connected';
    const pickedMeta = picked ? getLocObjectiveMeta(picked) : null;
    actionsCard.innerHTML = `
      <h3>${escapeHtml(L('stageYear0Objective', null, 'Year 0 Private Secret Objective (20s)'))}</h3>
      ${
        picked
          ? `<p class="v-pos small"><strong>${escapeHtml(L('assetsObjectiveLabel', null, 'Locked Objective'))}:</strong> ${escapeHtml(pickedMeta?.name ?? picked)} (+${pickedMeta?.points ?? 0}). ${escapeHtml(L('guideWaitObjective', null, 'Waiting for other players.'))}</p>`
          : `<p class="muted small">${escapeHtml(L('guideYourObjective', null, 'Choose 1 of your 2 privately dealt objective cards (hidden from all rivals until Year 12):'))}</p>
             <div class="role-choice-grid">
               ${candidates
                 .map((oid) => {
                   const m = getLocObjectiveMeta(oid) ?? { name: oid, points: 0, desc: '' };
                   return `
                     <button type="button" class="choice-card" data-action="select-objective" data-objective="${escapeHtml(oid)}" ${canPick ? '' : 'disabled'}>
                       <strong>${escapeHtml(m.name)} (+${m.points})</strong>
                       <span class="muted small">${escapeHtml(m.desc)}</span>
                     </button>
                   `;
                 })
                 .join('')}
             </div>`
      }
    `;
  } else if (isPhase2Open(view)) {
    let html = `<h3>${escapeHtml(L('drawerTileActionsTitle', null, 'Tile Actions (Phase 2)'))}</h3>`;

    // Option A: Sealed Bid on unowned buildable/hub tile (shared with 3D Tile Inspector & persisted across SSE redraws — W8-R1b, W9-R2a)
    if (tile.kind !== 'corner' && tile.totalShares === 0) {
      const minBid = computeMinSealedBid(tile.basePrice, pub.config);
      const unownedTiles = pub.tiles.filter(
        (t) => t.kind !== 'corner' && t.totalShares === 0 && t.index !== tile.index,
      );
      const existingShared = getSharedBidDraft(tile.index);
      const draft = existingShared || {
        primaryBidRaw: String(minBid),
        backupTileRaw: '',
        backupBidRaw: '',
        errorMsg: null,
      };
      const savedPrimaryBid = String(draft.primaryBidRaw ?? String(minBid));
      const savedBackupTile = String(draft.backupTileRaw ?? '');
      const backupValid =
        savedBackupTile === '' ||
        unownedTiles.some((t) => String(t.index) === savedBackupTile);
      const savedBackupBid =
        draft.backupBidRaw !== '' ? String(draft.backupBidRaw) : savedBackupTile === '' ? '0' : '';
      const ownPendingPrimary = (priv.ownSealedBids || []).some(
        (b) => b.year === pub.year && b.status === 'pending' && b.primaryTile === tile.index,
      );
      const parsedPrimary = parseStrictInteger(savedPrimaryBid, { min: 1 });
      const parsedBackup = parseStrictInteger(draft.backupBidRaw, { min: 1 });
      const escrowAmt = parsedPrimary.ok
        ? savedBackupTile && parsedBackup.ok
          ? Math.max(parsedPrimary.value, parsedBackup.value)
          : parsedPrimary.value
        : minBid;
      const liveCheck = validateDrawerSealedBid(view, tile.index, draft);
      const feedbackMsg =
        draft.errorMsg ||
        (!liveCheck.ok && (existingShared || priv.apRemaining < 1 || ownPendingPrimary || priv.freeCash < minBid)
          ? liveCheck.error
          : '');
      const bidBusy = isBidSubmitting();
      const submitDisabled = bidBusy || ownPendingPrimary || priv.apRemaining < 1;

      html += `
        <p class="muted small">${escapeHtml(L('drawerSealedAuctionNote', { min: formatMoney(minBid) }, `Sealed Auction (1 AP) · Min Bid: ${formatMoney(minBid)}`))}</p>
        <div class="form-row-2">
          <label class="field">
            <span>${escapeHtml(L('drawerPrimaryBid', { tile: tile.index }, `Primary Bid (#${tile.index})`))}</span>
            <input id="input-primary-bid" type="number" min="${minBid}" step="1" value="${escapeHtml(savedPrimaryBid)}" />
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerBackupTile', null, 'Backup Tile (Optional)'))}</span>
            <select id="input-backup-tile">
              ${!backupValid ? `<option value="__invalid__" selected>-- ${escapeHtml(L('drawerPrevBackupUnavail', null, 'Previous backup unavailable; select None or tile'))} --</option>` : ''}
              <option value="" ${savedBackupTile === '' ? 'selected' : ''}>${escapeHtml(L('tileBidBackupNone', null, 'None'))}</option>
              ${unownedTiles.map((t) => `<option value="${t.index}" ${savedBackupTile === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)} (${formatMoney(computeMinSealedBid(t.basePrice, pub.config))}+)</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-row-2">
          <label class="field">
            <span>${escapeHtml(L('drawerBackupBid', null, 'Backup Bid ($)'))}</span>
            <input id="input-backup-bid" type="number" min="0" step="1" value="${escapeHtml(savedBackupBid)}" />
          </label>
          <div class="btn-row" style="align-items:flex-end">
            <button type="button" class="btn btn-secondary btn-sm" data-action="preview-sealed-bid">${escapeHtml(L('tilePreviewBtn', null, 'Preview'))}</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="submit-sealed-bid" ${submitDisabled ? 'disabled' : ''}>${escapeHtml(bidBusy ? L('tileBidSubmitting', null, 'Submitting...') : L('drawerSubmitBidBtn', null, 'Submit Bid (1 AP)'))}</button>
          </div>
        </div>
        <div id="drawer-bid-escrow-note" class="small muted">${escapeHtml(L('tileBidEscrowNote', { escrow: formatMoney(escrowAmt), free: formatMoney(priv.freeCash) }, `Escrow held: ${formatMoney(escrowAmt)} (free cash: ${formatMoney(priv.freeCash)})`))}</div>
        <div id="drawer-bid-feedback" class="drawer-bid-feedback ${feedbackMsg ? '' : 'hidden'}">${escapeHtml(feedbackMsg)}</div>
      `;
    } else if (
      tile.kind === 'buildable' &&
      tile.actingCEO === view.viewerId &&
      tile.acquiredYear !== null &&
      tile.acquiredYear < pub.year
    ) {
      const hasBuilding = tile.building !== null;
      const bCfg = hasBuilding ? pub.config.buildings[tile.building.type] : null;
      const canUpgrade = hasBuilding && tile.building.level < bCfg.maxLevel;
      const rawUpgradeCost = canUpgrade
        ? bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1]
        : 0;
      const upgradeCost = canUpgrade
        ? computeEffectiveBuildCost(pub, rawUpgradeCost, tile.building.type, view.viewerId)
        : 0;
      const approvals = priv.ownCoInvestorApprovals.filter(
        (a) =>
          a.year === pub.year &&
          a.tileIndex === tile.index &&
          a.orderingPlayerId === view.viewerId &&
          a.consumedByOrderId === null,
      );
      const validBuildActions = [
        ...(!hasBuilding ? ['build'] : []),
        ...(canUpgrade ? ['upgrade'] : []),
        ...(hasBuilding ? ['demolish'] : []),
      ];
      if (appState.buildForm.tileIndex !== tile.index) {
        appState.buildForm = {
          tileIndex: tile.index,
          action: validBuildActions[0] ?? '',
          buildingType: hasBuilding ? tile.building.type : 'R',
        };
      }
      const savedBuildAction = validBuildActions.includes(appState.buildForm.action)
        ? appState.buildForm.action
        : (validBuildActions[0] ?? '');
      const savedBuildType = hasBuilding
        ? tile.building.type
        : Object.hasOwn(BUILDING_LABELS, appState.buildForm.buildingType)
          ? appState.buildForm.buildingType
          : 'R';
      html += `
        <p class="muted small">${escapeHtml(L('drawerConstructionNote', { tile: tile.index }, `Construction Order (1 AP) · You are Acting CEO of #${tile.index}.`))}</p>
        <div class="form-row-2">
          <label class="field">
            <span>${escapeHtml(L('drawerBuildAction', null, 'Action'))}</span>
            <select id="input-build-action">
              ${!hasBuilding ? `<option value="build" ${savedBuildAction === 'build' ? 'selected' : ''}>${escapeHtml(L('drawerBuildL1', null, 'Build Level 1'))}</option>` : ''}
              ${canUpgrade ? `<option value="upgrade" ${savedBuildAction === 'upgrade' ? 'selected' : ''}>${escapeHtml(L('drawerUpgradeTo', { code: `${tile.building.type}${tile.building.level + 1}`, cost: formatMoney(upgradeCost) }, `Upgrade to ${tile.building.type}${tile.building.level + 1} (${formatMoney(upgradeCost)}${upgradeCost !== rawUpgradeCost ? `, list ${formatMoney(rawUpgradeCost)}` : ''})`))}</option>` : ''}
              ${hasBuilding ? `<option value="demolish" ${savedBuildAction === 'demolish' ? 'selected' : ''}>${escapeHtml(L('drawerDemolishOpt', null, 'Demolish (needs >50% vote)'))}</option>` : ''}
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerBuildingType', null, 'Building Type'))}</span>
            <select id="input-build-type" ${hasBuilding ? 'disabled' : ''}>
              ${Object.keys(BUILDING_LABELS)
                .map((k) => {
                  const lbl = getLocBuildingLabel(k);
                  const listCost = pub.config.buildings[k].listPrices[0];
                  const effCost = computeEffectiveBuildCost(pub, listCost, k, view.viewerId);
                  const costLabel =
                    effCost !== listCost
                      ? `${formatMoney(effCost)} (${formatMoney(listCost)})`
                      : formatMoney(effCost);
                  const sel = savedBuildType === k ? 'selected' : '';
                  return `<option value="${k}" ${sel}>${escapeHtml(lbl)} · ${costLabel}</option>`;
                })
                .join('')}
            </select>
          </label>
        </div>
        ${
          approvals.length > 0
            ? `<div class="small muted" style="margin-bottom:6px">Approved Co-Investors on #${tile.index}: ${approvals
                .map((a) => `${a.investorId} up to ${formatMoney(a.maxContribution)} (${a.action} ${a.buildingType ?? ''})`)
                .join(', ')}</div>`
            : ''
        }
        <div class="btn-row">
          <button type="button" class="btn btn-secondary btn-sm" data-action="preview-build">${escapeHtml(L('drawerPreviewImpact', null, 'Preview Impact'))}</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="submit-build" ${isConstructionSubmitting() || (priv.ownConstructionOrders || []).some((o) => o.year === pub.year && o.status === 'pending' && o.tileIndex === tile.index) ? 'disabled' : ''}>${escapeHtml(isConstructionSubmitting() ? L('tileBidSubmitting', null, 'Submitting...') : L('drawerSubmitConstructionBtn', null, 'Submit Construction (1 AP)'))}</button>
        </div>
      `;
    } else {
      html += `<p class="muted small">${escapeHtml(L('drawerTileHintPhase2', { y: pub.year }, `Select an unowned tile to bid, or a plot you manage (acquired before Year ${pub.year}) to build/upgrade. Use the Trades & Contracts tab to trade shares or negotiate conditional construction!`))}</p>`;
    }

    // Demolish vote if viewer holds shares on this tile
    const myShares = Object.hasOwn(tile.shares, view.viewerId) ? tile.shares[view.viewerId] : 0;
    if (myShares > 0 && tile.building) {
      html += `
        <div class="divider"></div>
        <div class="small muted">${escapeHtml(L('tileDemolishVote', null, 'Shareholder Demolish Vote'))} #${tile.index}:</div>
        <div class="btn-row">
          <button type="button" class="btn btn-ghost btn-sm" data-action="vote-demolish" data-approve="true">${escapeHtml(L('drawerVoteYesDemolish', null, 'Vote YES Demolish'))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="vote-demolish" data-approve="false">${escapeHtml(L('drawerVoteNoDemolish', null, 'Vote NO Demolish'))}</button>
        </div>
      `;
    }
    actionsCard.innerHTML = html;
  } else {
    actionsCard.innerHTML = `<h3>${escapeHtml(L('drawerTileActionsTitle', null, 'Tile Actions'))}</h3><p class="muted small">${escapeHtml(L('drawerTilePhaseOnly', null, 'Tile actions are available during Phase 2 negotiation.'))}</p>`;
  }

  // Wave 10: Municipal Service Tenders Card (hidden when pilot is disabled)
  renderMunicipalTendersCard(view);

  // Open Public Liquidation Lots Card
  const liqCard = document.getElementById('liquidation-card');
  const openBankLots = pub.liquidationAuctionsClosed ? [] : pub.bankLiquidationLots;
  const openAntiLots = pub.liquidationAuctionsClosed
    ? []
    : pub.antitrustForcedLots.filter((l) => l.auctionYear === pub.year && l.status === 'pending_auction');

  if (openBankLots.length + openAntiLots.length > 0 && isPhase2Open(view)) {
    liqCard.classList.remove('hidden');
    const allLots = [
      ...openBankLots.map((l) => ({
        lotId: l.lotId,
        label: `Bank Lot · Tile #${l.tileIndex}`,
        tileIndex: l.tileIndex,
        shares: l.bankShares,
        floor: l.auctionFloor ?? l.floorPrice ?? 0,
      })),
      ...openAntiLots.map((l) => {
        const lotTile = pub.tiles[l.tileIndex];
        const lotBook = computeTileBook(lotTile, pub.config);
        const floor =
          lotTile && lotTile.totalShares > 0
            ? Math.floor((lotBook * l.sharesLocked) / (2 * lotTile.totalShares))
            : 0;
        return {
          lotId: l.id,
          label: `Antitrust Lot (${getPlayerName(pub, l.defendantId)} / ${l.defendantId}) · Tile #${l.tileIndex}`,
          tileIndex: l.tileIndex,
          shares: l.sharesLocked,
          floor,
        };
      }),
    ];
    liqCard.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerLiqTitle', null, 'Public Liquidation Auctions (90s)'))}</h3>
        <span class="mono-tag">${allLots.length}</span>
      </div>
      <div class="offer-list">
        ${allLots
          .map((lot) => {
            const topBid = pub.publicLiquidationBids
              .filter((b) => b.lotId === lot.lotId && b.status === 'pending')
              .reduce((m, b) => Math.max(m, b.bidAmount), 0);
            const suggest = Math.max(lot.floor, topBid + 10);
            if (!Object.hasOwn(appState.liquidationBidsForm, lot.lotId)) {
              appState.liquidationBidsForm[lot.lotId] = String(suggest);
            }
            const savedBid = String(appState.liquidationBidsForm[lot.lotId]);
            return `
              <div class="offer-card status-open">
                <div class="offer-head">
                  <strong>${escapeHtml(lot.label)}</strong>
                  <span class="small mono">${lot.shares.toLocaleString()} sh</span>
                </div>
                <div class="small muted">${escapeHtml(L('drawerLiqFloorTop', { floor: formatMoney(lot.floor), top: topBid > 0 ? formatMoney(topBid) : '—' }, `Floor: ${formatMoney(lot.floor)} · Top Bid: ${topBid > 0 ? formatMoney(topBid) : '—'}`))}</div>
                <div class="form-row-2" style="margin-top:6px;margin-bottom:0">
                  <input type="number" class="liq-bid-amount" data-lot-id="${escapeHtml(lot.lotId)}" min="${lot.floor}" step="10" value="${escapeHtml(savedBid)}" />
                  <button type="button" class="btn btn-primary btn-sm" data-action="submit-liq-bid" data-tile="${lot.tileIndex}" data-lot-id="${escapeHtml(lot.lotId)}" ${isHumanViewer ? '' : 'disabled'}>
                    ${escapeHtml(L('drawerBidLot', null, 'Bid on Lot'))}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  } else {
    liqCard.classList.add('hidden');
  }

  // Auto-Fund Limit & Co-Investment Approval Card
  const autoCard = document.getElementById('autofund-card');
  const canPhase2 = isHumanViewer && isPhase2Open(view);
  const otherPlayers = pub.playerOrder.filter((pid) => pid !== view.viewerId);
  const buildableOwnedTiles = pub.tiles.filter(
    (t) => t.kind === 'buildable' && t.totalShares > 0 && t.acquiredYear !== null && t.acquiredYear < pub.year,
  );
  const savedAutoLimit = appState.autoFundForm.limitTouched
    ? String(appState.autoFundForm.limit)
    : String(priv.autoFundLimit);
  const savedCoCeo = otherPlayers.includes(appState.autoFundForm.ceo)
    ? appState.autoFundForm.ceo
    : (otherPlayers[0] ?? '');
  const rawCoTile = String(appState.autoFundForm.tile ?? '');
  const coTileValid =
    rawCoTile === '' || buildableOwnedTiles.some((t) => String(t.index) === rawCoTile);
  const savedCoTile =
    rawCoTile === ''
      ? (buildableOwnedTiles[0] ? String(buildableOwnedTiles[0].index) : '')
      : rawCoTile;
  autoCard.innerHTML = `
    <h3>${escapeHtml(L('drawerAutoFundTitle', null, 'Auto-Fund Limit & Co-Invest'))}</h3>
    <div class="form-row-2">
      <label class="field">
        <span>${escapeHtml(L('drawerAutoFundLabel', null, 'Auto-Fund Limit ($)'))}</span>
        <input id="input-autofund-limit" type="number" min="0" step="50" value="${escapeHtml(savedAutoLimit)}" />
      </label>
      <div class="btn-row" style="align-items:flex-end">
        <button type="button" class="btn btn-secondary btn-sm" data-action="set-autofund" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerSaveLimit', null, 'Save Limit'))}</button>
      </div>
    </div>
    <details>
      <summary class="small muted" style="cursor:pointer">${escapeHtml(L('drawerCoApproveSummary', null, 'Approve Single-Use Co-Investment Ceiling'))}</summary>
      <div class="form-row-2" style="margin-top:8px">
        <label class="field">
          <span>${escapeHtml(L('tileActingCeo', null, 'Ordering CEO'))}</span>
          <select id="input-coapprove-ceo">
            ${otherPlayers.map((pid) => `<option value="${escapeHtml(pid)}" ${savedCoCeo === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>${escapeHtml(L('colTile', null, 'Tile'))}</span>
          <select id="input-coapprove-tile">
            ${!coTileValid ? '<option value="" selected>-- Previous tile unavailable; select tile --</option>' : ''}
            ${buildableOwnedTiles.map((t) => `<option value="${t.index}" ${coTileValid && savedCoTile === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>${escapeHtml(L('drawerBuildAction', null, 'Action'))}</span>
          <select id="input-coapprove-action">
            <option value="build" ${appState.autoFundForm.action !== 'upgrade' ? 'selected' : ''}>${escapeHtml(L('tileSubmitBuild', null, 'build'))}</option>
            <option value="upgrade" ${appState.autoFundForm.action === 'upgrade' ? 'selected' : ''}>${escapeHtml(L('tileSubmitUpgrade', null, 'upgrade'))}</option>
          </select>
        </label>
        <label class="field">
          <span>${escapeHtml(L('colType', null, 'Type'))}</span>
          <select id="input-coapprove-type">
            ${['R', 'I', 'C', 'P'].map((t) => `<option value="${t}" ${appState.autoFundForm.buildingType === t ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Max ($)</span>
          <input id="input-coapprove-max" type="number" min="1" step="10" value="${escapeHtml(String(appState.autoFundForm.max))}" />
        </label>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="submit-coapprove" ${canPhase2 && buildableOwnedTiles.length > 0 ? '' : 'disabled'}>
        ${escapeHtml(L('drawerApproveCoBtn', null, 'Approve Co-Investment'))}
      </button>
    </details>
  `;
}

// ==================== TAB 2: TRADES & CONTRACTS (WAVE 06) ====================

function renderContractsTab() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;
  const viewerSeat = view.seats.find((s) => s.id === view.viewerId);
  const canNegotiate = viewerSeat?.kind === 'human' && isPhase2Open(view);

  // Wave 10.3: Single contextual editable-draft suggestion (strictly public + viewer-private data)
  renderNegotiationSuggestionPanel(view, canNegotiate);

  const others = pub.playerOrder.filter((pid) => pid !== view.viewerId);
  if (!others.includes(appState.tradeForm.counterpartyId)) {
    appState.tradeForm.counterpartyId = others[0] ?? '';
  }
  if (!others.includes(appState.contractForm.counterpartyId)) {
    appState.contractForm.counterpartyId = others[0] ?? '';
  }

  // ---- Direct Share Trade Panel ----
  const tradeSellerId =
    appState.tradeForm.role === 'sell' ? view.viewerId : appState.tradeForm.counterpartyId;
  const tradeEligibleTiles = pub.tiles.filter(
    (t) => t.kind !== 'corner' && getUnrestrictedShares(pub, t.index, tradeSellerId, priv) > 0,
  );
  // W8-R1e: Re-default the tile only on initial load or when the user changes seller/role;
  // if an already-selected tile loses eligibility under a live update, require explicit reselection.
  if (appState.tradeForm.sellerId !== tradeSellerId) {
    appState.tradeForm.sellerId = tradeSellerId;
    appState.tradeForm.tileIndex = tradeEligibleTiles[0]?.index ?? null;
    appState.tradeForm.tileCleared = false;
  } else if (
    appState.tradeForm.tileIndex === null &&
    !appState.tradeForm.tileCleared &&
    tradeEligibleTiles.length > 0
  ) {
    appState.tradeForm.tileIndex = tradeEligibleTiles[0].index;
  }
  const tradeTileValid =
    appState.tradeForm.tileIndex !== null &&
    tradeEligibleTiles.some((t) => t.index === appState.tradeForm.tileIndex);
  const selectedTradeTile = tradeTileValid ? pub.tiles[appState.tradeForm.tileIndex] : null;
  const maxTradeShares = selectedTradeTile
    ? getUnrestrictedShares(pub, selectedTradeTile.index, tradeSellerId, priv)
    : 0;
  // W8-R1g: Never silently clamp the requested trade quantity when free shares change;
  // keep the entered quantity and price intact and block preview/send until corrected.
  const displayedTradeShares = String(appState.tradeForm.shareAmount);
  const parsedTradeShares = parseStrictInteger(appState.tradeForm.shareAmount, { min: 1 });
  const tradeSharesExceedsMax =
    tradeTileValid && parsedTradeShares.ok && parsedTradeShares.value > maxTradeShares;
  const tradeQuantityValid =
    tradeTileValid && parsedTradeShares.ok && parsedTradeShares.value <= maxTradeShares;

  const trStatus = (st) => globalThis.MetropolisI18n?.translateOrderStatus?.(st) ?? st;
  const tradeOffersHtml =
    priv.ownDirectTradeOffers.length === 0
      ? `<p class="muted small">${escapeHtml(L('drawerNoTrades', null, 'No direct share trade offers yet this year.'))}</p>`
      : priv.ownDirectTradeOffers
          .slice()
          .reverse()
          .map((o) => {
            const isIncoming = o.counterpartyId === view.viewerId;
            const roleText = `${escapeHtml(getPlayerName(pub, o.sellerId))} → ${escapeHtml(getPlayerName(pub, o.buyerId))}: ${o.shareAmount.toLocaleString()} ${escapeHtml(L('drawerShares', null, 'sh'))} #${o.tileIndex} · ${formatMoney(o.cashPrice)}`;
            let btns = '';
            if (o.status === 'open' && canNegotiate) {
              if (isIncoming) {
                btns = `
                  <button type="button" class="btn btn-secondary btn-sm" data-action="preview-accept-trade" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('tilePreviewBtn', null, 'Preview'))}</button>
                  <button type="button" class="btn btn-success btn-sm" data-action="accept-trade" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerAcceptExecute', null, 'Accept & Execute'))}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="reject-trade" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerReject', null, 'Reject'))}</button>
                `;
              } else {
                btns = `
                  <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-trade" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerCancelOffer', null, 'Cancel Offer'))}</button>
                `;
              }
            }
            const incomingInsRisk =
              isIncoming && o.status === 'open' && o.sellerId === view.viewerId
                ? view.decisionClarity?.incomingSellerTradeInsuranceRisks?.[o.id] ?? null
                : null;
            return `
              <div class="offer-card status-${o.status}">
                <div class="offer-head">
                  <span class="small mono">${escapeHtml(isIncoming ? L('drawerIncoming', null, 'INCOMING') : L('drawerOutgoing', null, 'OUTGOING'))} · ${escapeHtml(o.id)}</span>
                  <span class="status-tag ${o.status}">${escapeHtml(trStatus(o.status))}</span>
                </div>
                <div class="small">${roleText}</div>
                ${renderSellerInsuranceWarningHtml(incomingInsRisk)}
                ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
              </div>
            `;
          })
          .join('');

  const liveTradeInsRisk = computeLocalSellerTradeInsuranceRisk(
    view,
    appState.tradeForm.role,
    tradeTileValid ? appState.tradeForm.tileIndex : null,
    displayedTradeShares,
  );

  document.getElementById('direct-trade-panel').innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('drawerDirectTradeTitle', null, 'Direct Share Trades'))}</h3>
      <span class="mono-tag">${escapeHtml(L('drawerDirectTradeTag', null, '0 AP · Private Bilateral'))}</span>
    </div>
    <div class="form-row-2">
      <label class="field">
        <span>${escapeHtml(L('drawerCounterparty', null, 'Counterparty'))}</span>
        <select id="trade-counterparty">
          ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.tradeForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerDirection', null, 'Direction'))}</span>
        <select id="trade-role">
          <option value="sell" ${appState.tradeForm.role === 'sell' ? 'selected' : ''}>${escapeHtml(L('drawerISell', null, 'I Sell Shares'))}</option>
          <option value="buy" ${appState.tradeForm.role === 'buy' ? 'selected' : ''}>${escapeHtml(L('drawerIBuy', null, 'I Buy Shares'))}</option>
        </select>
      </label>
    </div>
    <div class="form-row-3">
      <label class="field">
        <span>${escapeHtml(L('colTile', null, 'Tile'))} (${maxTradeShares.toLocaleString()} ${escapeHtml(L('colFree', null, 'free sh'))})</span>
        <select id="trade-tile">
          ${
            tradeEligibleTiles.length === 0
              ? `<option value="">${escapeHtml(L('drawerNoFreeSharesOpt', null, 'No unrestricted shares'))}</option>`
              : `${
                  !tradeTileValid
                    ? `<option value="" selected>-- ${appState.tradeForm.tileIndex !== null ? `#${appState.tradeForm.tileIndex}: ` : ''}${escapeHtml(L('drawerPrevUnavailTile', null, 'select a tile'))} --</option>`
                    : ''
                }${tradeEligibleTiles
                  .map((t) => {
                    const avail = getUnrestrictedShares(pub, t.index, tradeSellerId, priv);
                    return `<option value="${t.index}" ${tradeTileValid && appState.tradeForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)} (${avail.toLocaleString()} sh)</option>`;
                  })
                  .join('')}`
          }
        </select>
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerShares', null, 'Shares'))}</span>
        <input id="trade-shares" type="number" min="1" max="${Math.max(1, maxTradeShares)}" step="500" value="${escapeHtml(displayedTradeShares)}" />
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerCashPrice', null, 'Cash Price ($)'))}</span>
        <input id="trade-price" type="number" min="0" step="25" value="${escapeHtml(String(appState.tradeForm.cashPrice))}" />
      </label>
    </div>
    ${
      tradeSharesExceedsMax
        ? `<div class="small v-neg" style="margin-bottom:6px">${escapeHtml(L('errTradeExceedsMax', { req: parsedTradeShares.value.toLocaleString(), max: maxTradeShares.toLocaleString(), tile: padTileIdx(appState.tradeForm.tileIndex) }, `Requested ${parsedTradeShares.value.toLocaleString()} shares exceeds ${maxTradeShares.toLocaleString()} known free shares on #${appState.tradeForm.tileIndex}; adjust quantity or price before sending.`))}</div>`
        : ''
    }
    <div id="trade-insurance-clarity-live">${renderSellerInsuranceWarningHtml(liveTradeInsRisk)}</div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-trade" ${canNegotiate && tradeQuantityValid ? '' : 'disabled'}>${escapeHtml(L('drawerPreviewTrade', null, 'Preview Trade Impact'))}</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-trade" ${canNegotiate && tradeQuantityValid ? '' : 'disabled'}>${escapeHtml(L('drawerSendTrade', null, 'Send Trade Offer'))}</button>
    </div>
    <div class="offer-list">${tradeOffersHtml}</div>
  `;

  // ---- Conditional Construction Contract Panel ----
  const builderId =
    appState.contractForm.role === 'builder' ? view.viewerId : appState.contractForm.counterpartyId;
  const contractTiles = pub.tiles.filter(
    (t) =>
      t.kind === 'buildable' &&
      t.actingCEO === builderId &&
      t.acquiredYear !== null &&
      t.acquiredYear < pub.year &&
      t.constructionActionYear !== pub.year,
  );
  // W8-R1e: Re-default the tile only on initial load or when the user changes builder/role;
  // if a selected tile loses eligibility under a live update, require explicit reselection.
  if (appState.contractForm.builderId !== builderId) {
    appState.contractForm.builderId = builderId;
    appState.contractForm.tileIndex = contractTiles[0]?.index ?? null;
    appState.contractForm.tileCleared = false;
  } else if (
    appState.contractForm.tileIndex === null &&
    !appState.contractForm.tileCleared &&
    contractTiles.length > 0
  ) {
    appState.contractForm.tileIndex = contractTiles[0].index;
  }
  const contractTileValid =
    appState.contractForm.tileIndex !== null &&
    contractTiles.some((t) => t.index === appState.contractForm.tileIndex);
  const cTile = contractTileValid ? pub.tiles[appState.contractForm.tileIndex] : null;
  if (cTile) {
    if (cTile.building === null) {
      appState.contractForm.action = 'build';
    } else {
      appState.contractForm.action = 'upgrade';
      appState.contractForm.buildingType = cTile.building.type;
    }
  }
  let contractListCost = 0;
  let contractTotalCost = 0;
  if (cTile) {
    const bCfg = pub.config.buildings[appState.contractForm.buildingType];
    if (cTile.building === null) {
      contractListCost = bCfg.listPrices[0];
    } else if (cTile.building.level < bCfg.maxLevel) {
      contractListCost =
        bCfg.listPrices[cTile.building.level] - bCfg.listPrices[cTile.building.level - 1];
    }
    if (contractListCost > 0) {
      contractTotalCost = computeEffectiveBuildCost(
        pub,
        contractListCost,
        appState.contractForm.buildingType,
        builderId,
      );
    }
  }
  // Never silently clamp the entered funder contribution when project cost is lower (W8-R3 rec);
  // keep the entered value visible, report the limit, and block preview/send until corrected.
  const funderParsed = parseStrictInteger(appState.contractForm.funderContribution, { min: 1 });
  const displayedFunderValue = String(appState.contractForm.funderContribution);
  const funderExceedsCost =
    contractTileValid &&
    contractTotalCost > 0 &&
    funderParsed.ok &&
    funderParsed.value > contractTotalCost;
  const funderAmountValid =
    contractTileValid &&
    contractTotalCost > 0 &&
    funderParsed.ok &&
    funderParsed.value <= contractTotalCost;
  const builderShortfall =
    contractTotalCost > 0 && funderParsed.ok
      ? Math.max(0, contractTotalCost - funderParsed.value)
      : contractTotalCost;

  const contractOffersHtml =
    priv.ownConditionalConstructionOffers.length === 0
      ? `<p class="muted small">${escapeHtml(L('drawerNoContracts', null, 'No conditional construction contracts yet this year.'))}</p>`
      : priv.ownConditionalConstructionOffers
          .slice()
          .reverse()
          .map((o) => {
            const isIncoming = o.counterpartyId === view.viewerId;
            const desc = `${escapeHtml(getPlayerName(pub, o.builderPlayerId))} (${o.action} ${o.buildingType} #${o.tileIndex}, ${formatMoney(o.totalCost)}) · ${escapeHtml(getPlayerName(pub, o.funderPlayerId))} ${formatMoney(o.funderContribution)}`;
            let btns = '';
            if (o.status === 'open' && canNegotiate) {
              if (isIncoming) {
                btns = `
                  <button type="button" class="btn btn-secondary btn-sm" data-action="preview-accept-contract" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('tilePreviewBtn', null, 'Preview'))}</button>
                  <button type="button" class="btn btn-success btn-sm" data-action="accept-contract" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerSignLock', null, 'Sign & Lock'))}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="reject-contract" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerReject', null, 'Reject'))}</button>
                `;
              } else {
                btns = `
                  <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-contract" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerCancelOffer', null, 'Cancel Offer'))}</button>
                `;
              }
            } else if (o.status === 'signed') {
              btns = `<span class="small v-pos">${escapeHtml(L('tileContractLockedBadge', null, 'Locked through Step 2'))} (${escapeHtml(o.constructionOrderId ?? '')})</span>`;
            }
            return `
              <div class="offer-card status-${o.status}">
                <div class="offer-head">
                  <span class="small mono">${escapeHtml(isIncoming ? L('drawerIncoming', null, 'INCOMING') : L('drawerOutgoing', null, 'OUTGOING'))} · ${escapeHtml(o.id)}</span>
                  <span class="status-tag ${o.status}">${escapeHtml(trStatus(o.status))}</span>
                </div>
                <div class="small">${desc}</div>
                ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
              </div>
            `;
          })
          .join('');

  document.getElementById('conditional-contract-panel').innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('drawerCondBuildTitle', null, 'Conditional Construction Contracts'))}</h3>
      <span class="mono-tag">${escapeHtml(L('drawerCondBuildTag', null, 'Escrow + 1 AP Lock'))}</span>
    </div>
    <div class="form-row-2">
      <label class="field">
        <span>${escapeHtml(L('drawerCounterparty', null, 'Counterparty'))}</span>
        <select id="contract-counterparty">
          ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.contractForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerMyRole', null, 'My Role'))}</span>
        <select id="contract-role">
          <option value="builder" ${appState.contractForm.role === 'builder' ? 'selected' : ''}>${escapeHtml(L('drawerIBuild', null, 'I Build / They Fund'))}</option>
          <option value="funder" ${appState.contractForm.role === 'funder' ? 'selected' : ''}>${escapeHtml(L('drawerIFund', null, 'I Fund / They Build'))}</option>
        </select>
      </label>
    </div>
    <div class="form-row-3">
      <label class="field">
        <span>${escapeHtml(L('drawerBuilderTile', null, "Builder's Tile"))}</span>
        <select id="contract-tile">
          ${
            contractTiles.length === 0
              ? `<option value="">${escapeHtml(L('drawerNoEligibleTileOpt', null, 'No eligible tile'))}</option>`
              : `${
                  !contractTileValid
                    ? `<option value="" selected>-- ${appState.contractForm.tileIndex !== null ? `#${appState.contractForm.tileIndex}: ` : ''}${escapeHtml(L('drawerPrevUnavailTile', null, 'select a tile'))} --</option>`
                    : ''
                }${contractTiles
                  .map(
                    (t) =>
                      `<option value="${t.index}" ${contractTileValid && appState.contractForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)} (${t.building ? `${t.building.type}${t.building.level}` : '—'})</option>`,
                  )
                  .join('')}`
          }
        </select>
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerProject', null, 'Project'))}</span>
        <select id="contract-building-type" ${cTile?.building ? 'disabled' : ''}>
          ${Object.keys(BUILDING_LABELS)
            .map(
              (k) =>
                `<option value="${k}" ${appState.contractForm.buildingType === k ? 'selected' : ''}>${escapeHtml(getLocBuildingLabel(k))}</option>`,
            )
            .join('')}
        </select>
      </label>
      <label class="field">
        <span>${escapeHtml(L('drawerFunderEscrow', null, 'Funder Escrow ($)'))}</span>
        <input id="contract-funder-amount" type="number" min="1" max="${Math.max(1, contractTotalCost)}" step="10" value="${escapeHtml(displayedFunderValue)}" />
      </label>
    </div>
    <div class="small ${funderExceedsCost ? 'v-neg' : 'muted'}" style="margin-bottom:6px">
      ${
        contractTotalCost > 0
          ? funderExceedsCost
            ? escapeHtml(L('errContractExceedsCost', { amt: formatMoney(funderParsed.value), cost: formatMoney(contractTotalCost) }, `Funder contribution ${formatMoney(funderParsed.value)} exceeds effective project cost ${formatMoney(contractTotalCost)}; reduce contribution to at most ${formatMoney(contractTotalCost)}.`))
            : `${escapeHtml(L('drawerProject', null, 'Action'))}: <strong>${escapeHtml(globalThis.MetropolisI18n?.translateConstructionAction?.(appState.contractForm.action) ?? appState.contractForm.action.toUpperCase())} ${escapeHtml(getLocBuildingLabel(appState.contractForm.buildingType))}</strong> · ${escapeHtml(L('confirmEffectiveCost', null, 'Total Cost'))}: <strong>${formatMoney(contractTotalCost)}</strong> · ${formatMoney(builderShortfall)} + 1 AP`
          : escapeHtml(L('drawerTileHintPhase2', { y: pub.year }, 'Select an eligible plot (acquired before this year and below max level).'))
      }
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-contract" ${canNegotiate && funderAmountValid ? '' : 'disabled'}>${escapeHtml(L('drawerPreviewContract', null, 'Preview Contract Impact'))}</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-contract" ${canNegotiate && funderAmountValid ? '' : 'disabled'}>${escapeHtml(L('drawerSendContract', null, 'Send Contract Offer'))}</button>
    </div>
    <div class="offer-list">${contractOffersHtml}</div>
  `;

  // ---- Wave 07C: Bilateral P2P Loans Panel ----
  const p2pPanel = document.getElementById('p2p-loan-panel');
  if (p2pPanel) {
    if (!others.includes(appState.p2pForm.counterpartyId)) {
      appState.p2pForm.counterpartyId = others[0] ?? '';
    }
    const borrowerId =
      appState.p2pForm.role === 'lender' ? appState.p2pForm.counterpartyId : view.viewerId;
    const collatTiles = pub.tiles.filter(
      (t) => t.kind !== 'corner' && getUnrestrictedShares(pub, t.index, borrowerId, priv) > 0,
    );
    // Clear an incompatible collateral selection when role/counterparty intentionally switches borrowers (W7-R8a);
    // if the same borrower loses the selected collateral tile mid-negotiation, keep it invalid rather than silently unsecuring (W8-R1e).
    if (appState.p2pForm.borrowerId !== borrowerId) {
      appState.p2pForm.borrowerId = borrowerId;
      if (
        String(appState.p2pForm.collateralTileIndex).trim() !== '' &&
        !collatTiles.some((t) => String(t.index) === String(appState.p2pForm.collateralTileIndex))
      ) {
        appState.p2pForm.collateralTileIndex = '';
        appState.p2pForm.collateralBoundKey = '';
      }
    }
    const rawCollatTile = String(appState.p2pForm.collateralTileIndex).trim();
    const p2pCollatValid =
      rawCollatTile === '' || collatTiles.some((t) => String(t.index) === rawCollatTile);
    const parsedCollatTile = p2pCollatValid ? parseStrictInteger(rawCollatTile) : { ok: false };
    const maxCollatShares = parsedCollatTile.ok
      ? getUnrestrictedShares(pub, parsedCollatTile.value, borrowerId, priv)
      : 0;
    const displayedP2PMaturity =
      String(appState.p2pForm.maturityYear).trim() !== ''
        ? String(appState.p2pForm.maturityYear)
        : defaultTargetYearForPub(pub);
    // W8-R1h: Commit the initial displayed collateral quantity ONCE when a collateral tile is
    // selected for a borrower; never auto-shrink or auto-grow it across subsequent live updates.
    if (rawCollatTile === '') {
      appState.p2pForm.collateralBoundKey = '';
    } else if (p2pCollatValid && parsedCollatTile.ok) {
      const nextBoundKey = `${borrowerId}:${rawCollatTile}`;
      if (appState.p2pForm.collateralBoundKey !== nextBoundKey) {
        appState.p2pForm.collateralBoundKey = nextBoundKey;
        if (!appState.p2pForm.collateralSharesTouched && maxCollatShares > 0) {
          const defShares = parseStrictInteger(String(appState.p2pForm.collateralShares), { min: 1 });
          if (defShares.ok && defShares.value > maxCollatShares) {
            appState.p2pForm.collateralShares = String(maxCollatShares);
          }
        }
      }
    }
    const displayedCollatShares = String(appState.p2pForm.collateralShares);
    const parsedCollatShares = parseStrictInteger(displayedCollatShares, { min: 1 });
    const p2pCollatShortfall =
      rawCollatTile !== '' &&
      p2pCollatValid &&
      parsedCollatShares.ok &&
      parsedCollatShares.value > maxCollatShares;
    const p2pOffers = priv.ownP2PLoanOffers ?? [];
    const p2pLoans = priv.ownP2PLoans ?? [];
    const p2pOffersHtml =
      p2pOffers.length === 0
        ? `<p class="muted small">${escapeHtml(L('drawerNoP2P', null, 'No P2P loan offers this year.'))}</p>`
        : p2pOffers
            .slice()
            .reverse()
            .map((o) => {
              const isIncoming = o.counterpartyId === view.viewerId;
              const colText =
                o.pledgedCollateral.length > 0
                  ? o.pledgedCollateral.map((c) => `#${c.tileIndex}:${c.shareAmount}sh`).join(', ')
                  : L('drawerNoneUnsecured', null, 'Unsecured');
              let btns = '';
              if (o.status === 'open' && canNegotiate) {
                btns = isIncoming
                  ? `<button type="button" class="btn btn-success btn-sm" data-action="accept-p2p" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerAcceptLoan', null, 'Accept Loan'))}</button>
                     <button type="button" class="btn btn-danger btn-sm" data-action="reject-p2p" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerReject', null, 'Reject'))}</button>`
                  : `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-p2p" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerCancel', null, 'Cancel'))}</button>`;
              }
              return `
                <div class="offer-card status-${o.status}">
                  <div class="offer-head">
                    <span class="small mono">${escapeHtml(isIncoming ? L('drawerIncoming', null, 'INCOMING') : L('drawerOutgoing', null, 'OUTGOING'))} · ${escapeHtml(o.id)}</span>
                    <span class="status-tag ${o.status}">${escapeHtml(trStatus(o.status))}</span>
                  </div>
                  <div class="small">${escapeHtml(getPlayerName(pub, o.lenderId))} → ${escapeHtml(getPlayerName(pub, o.borrowerId))}: ${formatMoney(o.principal)} @ ${o.annualInterestRatePct}% (Y${o.maturityYear}) · ${escapeHtml(colText)}</div>
                  ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
                </div>
              `;
            })
            .join('');

    const activeLoansHtml =
      p2pLoans.length === 0
        ? ''
        : `<div class="divider"></div>
           <div class="small"><strong>${escapeHtml(L('drawerNoActiveP2PLoans', { n: p2pLoans.length }, `My P2P Loans (${p2pLoans.length}):`))}</strong></div>
           <div class="offer-list">
             ${p2pLoans
               .map((l) => {
                 const isBorrower = l.borrowerId === view.viewerId;
                 const savedRepayVal = Object.hasOwn(appState.p2pRepayForm, l.id)
                   ? String(appState.p2pRepayForm[l.id])
                   : String(l.remainingPrincipal);
                 const repayCtrl =
                   l.status === 'active' && isBorrower && canNegotiate
                     ? `<div class="form-row-2" style="margin-top:6px;margin-bottom:0">
                          <input type="number" class="p2p-repay-input" data-loan-id="${escapeHtml(l.id)}" min="1" max="${l.remainingPrincipal}" value="${escapeHtml(savedRepayVal)}" />
                          <button type="button" class="btn btn-secondary btn-sm" data-action="repay-p2p" data-loan-id="${escapeHtml(l.id)}">${escapeHtml(L('drawerRepayPrincipal', null, 'Repay Principal'))}</button>
                        </div>`
                     : '';
                 return `
                   <div class="offer-card status-${l.status === 'active' ? 'signed' : 'cancelled'}">
                     <div class="offer-head">
                       <span class="small mono">${escapeHtml(l.id)}</span>
                       <span class="status-tag ${l.status === 'active' ? 'signed' : 'cancelled'}">${escapeHtml(trStatus(l.status))}</span>
                     </div>
                     <div class="small">${escapeHtml(getPlayerName(pub, l.lenderId))} → ${escapeHtml(getPlayerName(pub, l.borrowerId))} · ${formatMoney(l.remainingPrincipal)} / ${formatMoney(l.principal)} @ ${l.annualInterestRatePct}% · Y${l.maturityYear}</div>
                     ${repayCtrl}
                   </div>
                 `;
               })
               .join('')}
           </div>`;

    p2pPanel.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerP2PTitle', null, 'Bilateral P2P Loans & Collateral'))}</h3>
        <span class="mono-tag">${escapeHtml(L('drawerP2PTag', null, '0 AP · Private'))}</span>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>${escapeHtml(L('drawerCounterparty', null, 'Counterparty'))}</span>
          <select id="p2p-counterparty">
            ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.p2pForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>${escapeHtml(L('drawerMyRole', null, 'My Role'))}</span>
          <select id="p2p-role">
            <option value="lender" ${appState.p2pForm.role === 'lender' ? 'selected' : ''}>${escapeHtml(L('drawerILend', null, 'I Lend'))}</option>
            <option value="borrower" ${appState.p2pForm.role === 'borrower' ? 'selected' : ''}>${escapeHtml(L('drawerIBorrow', null, 'I Borrow'))}</option>
          </select>
        </label>
        <label class="field">
          <span>${escapeHtml(L('drawerPrincipal', null, 'Principal ($)'))}</span>
          <input id="p2p-principal" type="number" min="1" step="50" value="${escapeHtml(String(appState.p2pForm.principal))}" />
        </label>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>${escapeHtml(L('drawerRatePct', null, 'Rate (% / yr)'))}</span>
          <input id="p2p-rate" type="number" min="0" max="100" step="1" value="${escapeHtml(String(appState.p2pForm.ratePct))}" />
        </label>
        <label class="field">
          <span>${escapeHtml(L('drawerMaturity', null, 'Maturity Year'))}</span>
          <input id="p2p-maturity" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedP2PMaturity)}" />
        </label>
        <label class="field">
          <span>${escapeHtml(L('drawerPledgedTile', null, 'Pledged Tile (Opt)'))}</span>
          <select id="p2p-collat-tile">
            ${!p2pCollatValid ? `<option value="__invalid__" selected>-- Tile #${escapeHtml(rawCollatTile)} no longer eligible; choose None or tile --</option>` : ''}
            <option value="" ${p2pCollatValid && rawCollatTile === '' ? 'selected' : ''}>${escapeHtml(L('drawerNoneUnsecured', null, 'None (Unsecured)'))}</option>
            ${collatTiles.map((t) => `<option value="${t.index}" ${p2pCollatValid && rawCollatTile === String(t.index) ? 'selected' : ''}>#${t.index} (${getUnrestrictedShares(pub, t.index, borrowerId, priv).toLocaleString()} sh)</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-row-2">
        <label class="field">
          <span>${escapeHtml(L('drawerPledgedShares', null, 'Pledged Shares'))}${maxCollatShares > 0 ? ` (max ${maxCollatShares.toLocaleString()})` : ''}</span>
          <input id="p2p-collat-shares" type="number" min="1" ${maxCollatShares > 0 ? `max="${maxCollatShares}"` : ''} step="500" value="${escapeHtml(displayedCollatShares)}" />
        </label>
        <div class="btn-row" style="align-items:flex-end">
          <button type="button" class="btn btn-primary btn-sm" data-action="propose-p2p" ${canNegotiate && p2pCollatValid && !p2pCollatShortfall ? '' : 'disabled'}>${escapeHtml(L('drawerSendP2P', null, 'Send P2P Loan Offer'))}</button>
        </div>
      </div>
      ${
        p2pCollatShortfall
          ? `<div class="small v-neg" style="margin-bottom:6px">${escapeHtml(L('errP2PCollatExceeds', { req: parsedCollatShares.value.toLocaleString(), max: maxCollatShares.toLocaleString(), tile: padTileIdx(rawCollatTile) }, `Pledged ${parsedCollatShares.value.toLocaleString()} shares exceeds ${maxCollatShares.toLocaleString()} known free shares on #${rawCollatTile}; adjust collateral before sending.`))}</div>`
          : ''
      }
      <div class="offer-list">${p2pOffersHtml}</div>
      ${activeLoansHtml}
    `;
  }

  // ---- Wave 07D/E: Priority Supply, CEO Delegation, Revenue Sharing, Wagers & Political Pledges ----
  const advPanel = document.getElementById('advanced-contracts-panel');
  if (advPanel) {
    const myFactories = pub.tiles.filter((t) => t.kind === 'buildable' && t.building?.type === 'I');
    const myStores = pub.tiles.filter((t) => t.kind === 'buildable' && t.building?.type === 'C');
    const ownManageableTiles = pub.tiles.filter((t) => t.kind !== 'corner' && t.ownerCEO === view.viewerId);
    const activeOwnDelegations = priv.ownActiveCeoDelegations ?? [];
    const supplyDeliveries = pub.lastMarketReport?.supplyContractDeliveries ?? [];

    const renderBilateralList = (list, kindPrefix, formatter) =>
      list
        .slice()
        .reverse()
        .map((o) => {
          const isIncoming = o.counterpartyId === view.viewerId;
          let btns = '';
          if (o.status === 'open' && canNegotiate) {
            btns = isIncoming
              ? `<button type="button" class="btn btn-success btn-sm" data-action="accept-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerAccept', null, 'Accept'))}</button>
                 <button type="button" class="btn btn-danger btn-sm" data-action="reject-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerReject', null, 'Reject'))}</button>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">${escapeHtml(L('drawerCancel', null, 'Cancel'))}</button>`;
          }
          return `
            <div class="offer-card status-${o.status}">
              <div class="offer-head">
                <span class="small mono">${escapeHtml(isIncoming ? L('drawerIncoming', null, 'INCOMING') : L('drawerOutgoing', null, 'OUTGOING'))} · ${escapeHtml(o.id)}</span>
                <span class="status-tag ${o.status}">${escapeHtml(trStatus(o.status))}</span>
              </div>
              <div class="small">${formatter(o)}</div>
              ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
            </div>
          `;
        })
        .join('');

    const supplyOffersHtml = renderBilateralList(
      priv.ownSupplyContractOffers ?? [],
      'supply',
      (o) =>
        `Supply #${o.supplierTileIndex} (${escapeHtml(o.supplierPartyId)}) → #${o.recipientTileIndex} (${escapeHtml(o.recipientPartyId)}): ${o.quantity}u @ ${formatMoney(o.annualPrice)}/yr (penalty ${formatMoney(o.shortfallPenaltyPerUnit)}/u, Y${o.startYear}–Y${o.endYear})`,
    );
    const delOffersHtml = renderBilateralList(
      priv.ownCeoDelegationOffers ?? [],
      'delegation',
      (o) =>
        `CEO Delegation #${o.tileIndex}: ${escapeHtml(getPlayerName(pub, o.ownerId))} hires ${escapeHtml(getPlayerName(pub, o.hiredCeo))} · ${escapeHtml(formatCeoDelegationTerms(o))}`,
    );
    const revOffersHtml = renderBilateralList(
      priv.ownRevenueSharingOffers ?? [],
      'revshare',
      (o) =>
        `Revenue Share #${o.tileIndex}: ${escapeHtml(getPlayerName(pub, o.payerId))} pays ${o.sharePct}% of net profit to ${escapeHtml(getPlayerName(pub, o.recipientId))} (upfront ${formatMoney(o.upfrontPayment)}, Y${o.startYear}–Y${o.endYear})`,
    );
    const wagerOffersHtml = renderBilateralList(
      priv.ownWagerOffers ?? [],
      'wager',
      (o) => escapeHtml(formatWagerOfferText(pub, o)),
    );
    const pledgeOffersHtml = renderBilateralList(
      priv.ownPoliticalPledgeOffers ?? [],
      'pledge',
      (o) => escapeHtml(formatPoliticalPledgeOfferText(pub, o)),
    );

    const activeSupplyHtml = (priv.ownSupplyContracts ?? [])
      .map(
        (c) =>
          `<div class="ledger-row"><strong>Supply ${escapeHtml(c.id)}</strong> [${escapeHtml(c.status)}]: #${c.supplierTileIndex}→#${c.recipientTileIndex}, ${c.quantity}u @ ${formatMoney(c.annualPrice)}/yr (shortfall ${formatMoney(c.shortfallPenaltyPerUnit)}/u, Y${c.startYear}–Y${c.endYear})</div>`,
      )
      .join('');
    const deliveriesHtml = supplyDeliveries
      .map(
        (d) =>
          `<div class="ledger-row"><strong>Last Delivery ${escapeHtml(d.contractId)}:</strong> #${d.supplierTileIndex}→#${d.recipientTileIndex} · Delivered ${rationalToNumber(d.deliveredQty).toFixed(2)}/${d.contractedQty}u · Gross ${formatMoney(d.grossPayment)} · Penalty ${formatMoney(d.shortfallPenalty)} · Net Transfer ${formatSignedMoney(d.netTransfer)}</div>`,
      )
      .join('');
    const activeDelHtml = activeOwnDelegations
      .map(
        ({ tileIndex: delTileIdx, delegation: del }) => {
          // Align Terminate button strictly with engine termination authority (current ownerCEO or hiredCeo).
          const canTerminate =
            canNegotiate &&
            (pub.tiles[delTileIdx]?.ownerCEO === view.viewerId || del.hiredCeo === view.viewerId);
          return `<div class="ledger-row"><strong>Delegation #${delTileIdx}:</strong> Owner ${escapeHtml(getPlayerName(pub, del.ownerId ?? pub.tiles[delTileIdx]?.ownerCEO))} → Hired CEO ${escapeHtml(getPlayerName(pub, del.hiredCeo))} · ${escapeHtml(formatCeoDelegationTerms(del))} ${canTerminate ? `<button type="button" class="btn btn-ghost btn-sm" data-action="terminate-delegation" data-tile="${delTileIdx}">Terminate</button>` : ''}</div>`;
        },
      )
      .join('');
    const delegationNoticesHtml = (priv.ownDelegationNotifications ?? [])
      .slice(-6)
      .reverse()
      .map(
        (n) =>
          `<div class="notice-banner small"><strong>[Y${n.year}] Delegation Notice:</strong> ${escapeHtml(formatDelegationTerminationNotice(pub, n))}</div>`,
      )
      .join('');
    const activeOtherHtml = [
      ...(priv.ownRevenueSharingContracts ?? []).map(
        (c) =>
          `<div class="ledger-row"><strong>RevShare ${escapeHtml(c.id)}</strong> [${escapeHtml(c.status)}]: #${c.tileIndex} ${c.sharePct}% (${escapeHtml(getPlayerName(pub, c.payerId))}→${escapeHtml(getPlayerName(pub, c.recipientId))}, upfront ${formatMoney(c.upfrontPayment)}, Y${c.startYear}–Y${c.endYear})</div>`,
      ),
      ...(priv.ownWagers ?? []).map(
        (w) =>
          `<div class="ledger-row"><strong>Wager ${escapeHtml(w.id)}</strong> [${escapeHtml(w.status)}]: ${escapeHtml(formatWagerOfferText(pub, w))}${w.winnerId ? ` · Winner: ${escapeHtml(getPlayerName(pub, w.winnerId))}` : ''}</div>`,
      ),
      ...(priv.ownPoliticalPledges ?? []).map(
        (pl) =>
          `<div class="ledger-row"><strong>Pledge ${escapeHtml(pl.id)}</strong> [${escapeHtml(pl.status)}]: ${escapeHtml(formatPoliticalPledgeOfferText(pub, pl))}</div>`,
      ),
    ].join('');

    if (!others.includes(appState.supplyForm.counterpartyId)) {
      appState.supplyForm.counterpartyId = others[0] ?? '';
    }
    if (!others.includes(appState.delegationForm.counterpartyId)) {
      appState.delegationForm.counterpartyId = others[0] ?? '';
    }
    // W8-R1e: Auto-initialize supply/delegation tile once when unset; never silently substitute if lost.
    if (
      String(appState.supplyForm.supplierTileIndex).trim() === '' &&
      !appState.supplyForm.supplierTileCleared &&
      myFactories.length > 0
    ) {
      appState.supplyForm.supplierTileIndex = String(myFactories[0].index);
    }
    if (
      String(appState.supplyForm.recipientTileIndex).trim() === '' &&
      !appState.supplyForm.recipientTileCleared &&
      myStores.length > 0
    ) {
      appState.supplyForm.recipientTileIndex = String(myStores[0].index);
    }
    if (
      String(appState.delegationForm.tileIndex).trim() === '' &&
      !appState.delegationForm.tileCleared &&
      ownManageableTiles.length > 0
    ) {
      appState.delegationForm.tileIndex = String(ownManageableTiles[0].index);
    }
    const supTileRaw = String(appState.supplyForm.supplierTileIndex).trim();
    const supTileValid = supTileRaw !== '' && myFactories.some((t) => String(t.index) === supTileRaw);
    const recTileRaw = String(appState.supplyForm.recipientTileIndex).trim();
    const recTileValid = recTileRaw !== '' && myStores.some((t) => String(t.index) === recTileRaw);
    const delTileRaw = String(appState.delegationForm.tileIndex).trim();
    const delTileValid = delTileRaw !== '' && ownManageableTiles.some((t) => String(t.index) === delTileRaw);
    if (!others.includes(appState.miscContractForm.revCounterpartyId)) {
      appState.miscContractForm.revCounterpartyId = others[0] ?? '';
    }
    if (!others.includes(appState.miscContractForm.wagerCounterpartyId)) {
      appState.miscContractForm.wagerCounterpartyId = others[0] ?? '';
    }
    if (!others.includes(appState.miscContractForm.pledgeCounterpartyId)) {
      appState.miscContractForm.pledgeCounterpartyId = others[0] ?? '';
    }
    const displayedSupplyEndYear =
      String(appState.supplyForm.endYear).trim() !== ''
        ? String(appState.supplyForm.endYear)
        : defaultTargetYearForPub(pub);
    const displayedDelExpires =
      String(appState.delegationForm.expiresYear).trim() !== ''
        ? String(appState.delegationForm.expiresYear)
        : defaultTargetYearForPub(pub);
    const miscKind = appState.miscContractForm.kind;
    const displayedMiscCounterparty =
      miscKind === 'revenue_sharing'
        ? appState.miscContractForm.revCounterpartyId
        : miscKind === 'wager'
          ? appState.miscContractForm.wagerCounterpartyId
          : appState.miscContractForm.pledgeCounterpartyId;
    const rawMiscYear =
      miscKind === 'revenue_sharing'
        ? appState.miscContractForm.revEndYear
        : miscKind === 'wager'
          ? appState.miscContractForm.wagerYear
          : appState.miscContractForm.pledgeYear;
    const displayedMiscYear =
      String(rawMiscYear).trim() !== '' ? String(rawMiscYear) : defaultTargetYearForPub(pub);
    const displayedMiscParamA =
      miscKind === 'revenue_sharing'
        ? String(appState.miscContractForm.revTileIndex).trim() !== ''
          ? String(appState.miscContractForm.revTileIndex)
          : String(appState.selectedTileIndex)
        : miscKind === 'wager'
          ? String(appState.miscContractForm.stake)
          : String(appState.miscContractForm.consideration);
    const displayedMiscParamB =
      miscKind === 'revenue_sharing'
        ? String(appState.miscContractForm.sharePct)
        : miscKind === 'wager'
          ? String(appState.miscContractForm.threshold)
          : String(appState.miscContractForm.breachPenalty);
    const displayedMiscDirection =
      miscKind === 'wager'
        ? appState.miscContractForm.wagerDirection
        : appState.miscContractForm.pledgeDirection;
    const displayedMiscTarget =
      miscKind === 'wager'
        ? appState.miscContractForm.wagerTarget
        : appState.miscContractForm.pledgeTarget;

    advPanel.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerAdvContractsTitle', null, 'Supply Chains, CEO Delegation & Agreements'))}</h3>
        <span class="mono-tag">0 AP</span>
      </div>

      <details>
        <summary class="small" style="cursor:pointer;font-weight:600">${escapeHtml(L('drawerSupplySummary', null, 'Priority Supply Contract (Factory I → Store C)'))}</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>${escapeHtml(L('drawerCounterparty', null, 'Counterparty'))}</span>
            <select id="supply-counterparty">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.supplyForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerFactoryTile', null, 'Factory (I) Tile'))}</span>
            <select id="supply-factory-tile">
              ${
                myFactories.length === 0
                  ? `<option value="">${escapeHtml(L('drawerNoFactoryOpt', null, 'No Factory'))}</option>`
                  : `${
                      !supTileValid
                        ? `<option value="" selected>-- ${supTileRaw !== '' ? `#${escapeHtml(supTileRaw)}: ` : ''}${escapeHtml(L('drawerPrevUnavailTile', null, 'select a factory'))} --</option>`
                        : ''
                    }${myFactories.map((t) => `<option value="${t.index}" ${supTileValid && supTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${t.district} (${escapeHtml(t.actingCEO ?? 'none')})</option>`).join('')}`
              }
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerStoreTile', null, 'Store (C) Tile'))}</span>
            <select id="supply-store-tile">
              ${
                myStores.length === 0
                  ? `<option value="">${escapeHtml(L('drawerNoStoreOpt', null, 'No Store'))}</option>`
                  : `${
                      !recTileValid
                        ? `<option value="" selected>-- ${recTileRaw !== '' ? `#${escapeHtml(recTileRaw)}: ` : ''}${escapeHtml(L('drawerPrevUnavailTile', null, 'select a store'))} --</option>`
                        : ''
                    }${myStores.map((t) => `<option value="${t.index}" ${recTileValid && recTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${t.district} (${escapeHtml(t.actingCEO ?? 'none')})</option>`).join('')}`
              }
            </select>
          </label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>${escapeHtml(L('drawerSupplyQty', null, 'Qty (u/yr)'))}</span><input id="supply-qty" type="number" min="1" max="20" value="${escapeHtml(String(appState.supplyForm.quantity))}" /></label>
          <label class="field"><span>${escapeHtml(L('drawerSupplyPrice', null, 'Annual Price ($)'))}</span><input id="supply-price" type="number" min="0" step="10" value="${escapeHtml(String(appState.supplyForm.annualPrice))}" /></label>
          <label class="field"><span>${escapeHtml(L('drawerSupplyPenalty', null, 'Shortfall Pen ($/u)'))}</span><input id="supply-penalty" type="number" min="0" step="5" value="${escapeHtml(String(appState.supplyForm.shortfallPenalty))}" /></label>
        </div>
        <div class="form-row-2">
          <label class="field"><span>${escapeHtml(L('drawerEndYear', null, 'End Year'))}</span><input id="supply-end-year" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedSupplyEndYear)}" /></label>
          <div class="btn-row" style="align-items:flex-end">
            <button type="button" class="btn btn-primary btn-sm" data-action="propose-supply" ${canNegotiate && supTileValid && recTileValid ? '' : 'disabled'}>${escapeHtml(L('drawerSendSupply', null, 'Send Supply Offer'))}</button>
          </div>
        </div>
      </details>

      <details style="margin-top:8px">
        <summary class="small" style="cursor:pointer;font-weight:600">${escapeHtml(L('drawerDelegationSummary', null, 'CEO Management Delegation'))}</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>${escapeHtml(L('drawerHiredCeo', null, 'Hired CEO'))}</span>
            <select id="del-hired-ceo">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.delegationForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerMyTile', null, 'My Tile'))}</span>
            <select id="del-tile">
              ${
                ownManageableTiles.length === 0
                  ? `<option value="">${escapeHtml(L('drawerNoOwnedPlotsOpt', null, 'No owned plots'))}</option>`
                  : `${
                      !delTileValid
                        ? `<option value="" selected>-- ${delTileRaw !== '' ? `#${escapeHtml(delTileRaw)}: ` : ''}${escapeHtml(L('drawerPrevUnavailTile', null, 'select a tile'))} --</option>`
                        : ''
                    }${ownManageableTiles.map((t) => `<option value="${t.index}" ${delTileValid && delTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)}</option>`).join('')}`
              }
            </select>
          </label>
          <label class="field"><span>${escapeHtml(L('drawerExpiresYear', null, 'Expires Year'))}</span><input id="del-expires" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedDelExpires)}" /></label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>${escapeHtml(L('drawerFixedSalary', null, 'Fixed Salary ($)'))}</span><input id="del-salary" type="number" min="0" step="10" value="${escapeHtml(String(appState.delegationForm.fixedSalary))}" /></label>
          <label class="field"><span>${escapeHtml(L('drawerProfitSharePct', null, 'Profit Share (%)'))}</span><input id="del-profit-pct" type="number" min="0" max="100" value="${escapeHtml(String(appState.delegationForm.profitSharePct))}" /></label>
          <label class="field"><span>${escapeHtml(L('drawerSpendLimit', null, 'Spend Limit ($)'))}</span><input id="del-spend-limit" type="number" min="0" step="50" value="${escapeHtml(String(appState.delegationForm.spendLimit))}" /></label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>${escapeHtml(L('drawerBonusThresh', null, 'Bonus Threshold P'))}</span><input id="del-bonus-thresh" type="number" min="0" placeholder="Optional" value="${escapeHtml(String(appState.delegationForm.bonusThreshold))}" /></label>
          <label class="field"><span>${escapeHtml(L('drawerBonusAmt', null, 'Bonus Amount ($)'))}</span><input id="del-bonus-amt" type="number" min="0" step="10" value="${escapeHtml(String(appState.delegationForm.bonusAmount))}" /></label>
          <label class="field checkbox-field" style="align-items:flex-end"><input id="del-salary-loss" type="checkbox" ${appState.delegationForm.salaryPaidOnLoss ? 'checked' : ''} /><span>${escapeHtml(L('drawerPayOnLoss', null, 'Pay salary on loss'))}</span></label>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-action="propose-delegation" ${canNegotiate && delTileValid ? '' : 'disabled'}>${escapeHtml(L('drawerSendDelegation', null, 'Send Delegation Offer'))}</button>
      </details>

      <details style="margin-top:8px">
        <summary class="small" style="cursor:pointer;font-weight:600">${escapeHtml(L('drawerMiscSummary', null, 'Revenue Sharing, Wagers & Political Pledges'))}</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>${escapeHtml(L('drawerAgreementKind', null, 'Agreement'))}</span>
            <select id="misc-kind">
              <option value="revenue_sharing" ${miscKind === 'revenue_sharing' ? 'selected' : ''}>${escapeHtml(L('drawerRevShareOpt', null, 'Revenue Sharing'))}</option>
              <option value="wager" ${miscKind === 'wager' ? 'selected' : ''}>${escapeHtml(L('drawerWagerOpt', null, 'Wager'))}</option>
              <option value="political_pledge" ${miscKind === 'political_pledge' ? 'selected' : ''}>${escapeHtml(L('drawerPledgeOpt', null, 'Political Pledge'))}</option>
            </select>
          </label>
          <label class="field">
            <span>${escapeHtml(L('drawerCounterparty', null, 'Counterparty'))}</span>
            <select id="misc-counterparty">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${displayedMiscCounterparty === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>${escapeHtml(L('drawerTargetEndYear', null, 'Target / End Year'))}</span><input id="misc-year" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedMiscYear)}" /></label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>${miscKind === 'revenue_sharing' ? 'Tile #' : miscKind === 'wager' ? 'Stake ($)' : 'Consideration ($)'}</span><input id="misc-param-a" type="number" min="0" value="${escapeHtml(displayedMiscParamA)}" /></label>
          <label class="field"><span>${miscKind === 'revenue_sharing' ? 'Share %' : miscKind === 'wager' ? 'Threshold ($)' : 'Breach Penalty ($)'}</span><input id="misc-param-b" type="number" min="0" value="${escapeHtml(displayedMiscParamB)}" /></label>
          <label class="field">
            <span>${miscKind === 'revenue_sharing' ? 'Upfront ($)' : miscKind === 'wager' ? 'Condition (Validated)' : 'Commitment (Validated)'}</span>
            ${
              miscKind === 'revenue_sharing'
                ? `<input id="misc-param-c" type="number" min="0" value="${escapeHtml(String(appState.miscContractForm.upfront))}" />`
                : miscKind === 'wager'
                  ? `<select id="misc-param-c">
                       <option value="recession_occurs" ${appState.miscContractForm.conditionKind === 'recession_occurs' ? 'selected' : ''}>Recession Occurs (Step 10a)</option>
                       <option value="city_revenue_gte" ${appState.miscContractForm.conditionKind === 'city_revenue_gte' ? 'selected' : ''}>City Revenue &gt;= Threshold (Step 8)</option>
                       <option value="tile_profit_gte" ${appState.miscContractForm.conditionKind === 'tile_profit_gte' ? 'selected' : ''}>Tile Profit P &gt;= Threshold (Step 8)</option>
                       <option value="macro_state" ${appState.miscContractForm.conditionKind === 'macro_state' ? 'selected' : ''}>Macro State == Target (Step 8)</option>
                       <option value="mayor_is" ${appState.miscContractForm.conditionKind === 'mayor_is' ? 'selected' : ''}>Active Mayor == Player (Step 8)</option>
                       <option value="event_is" ${appState.miscContractForm.conditionKind === 'event_is' ? 'selected' : ''}>Annual Event == Event (Step 8)</option>
                     </select>`
                  : `<select id="misc-param-c">
                       <option value="not_file_covert_against" ${appState.miscContractForm.pledgeKind === 'not_file_covert_against' ? 'selected' : ''}>Not File Covert Action Against Player</option>
                       <option value="vote_election_for" ${appState.miscContractForm.pledgeKind === 'vote_election_for' ? 'selected' : ''}>Vote in Election For Candidate</option>
                       <option value="vote_no_confidence" ${appState.miscContractForm.pledgeKind === 'vote_no_confidence' ? 'selected' : ''}>Vote on No-Confidence Motion</option>
                       <option value="vote_veto" ${appState.miscContractForm.pledgeKind === 'vote_veto' ? 'selected' : ''}>Vote on Mayor Decree Veto</option>
                       <option value="vote_antitrust" ${appState.miscContractForm.pledgeKind === 'vote_antitrust' ? 'selected' : ''}>Vote on Antitrust Case</option>
                       <option value="issue_decree" ${appState.miscContractForm.pledgeKind === 'issue_decree' ? 'selected' : ''}>Issue Mayor Decree</option>
                     </select>`
            }
          </label>
        </div>
        ${
          miscKind === 'wager'
            ? `<div class="form-row-2">
                 <label class="field">
                   <span>Win Direction</span>
                   <select id="misc-direction">
                     <option value="true" ${displayedMiscDirection !== 'false' ? 'selected' : ''}>I Win if TRUE</option>
                     <option value="false" ${displayedMiscDirection === 'false' ? 'selected' : ''}>I Win if FALSE</option>
                   </select>
                 </label>
                 <label class="field">
                   <span>Condition Target (Tile / Macro / Player / Event)</span>
                   <input id="misc-target" type="text" placeholder="e.g. 1, boom, p1, tropical_storm" value="${escapeHtml(String(displayedMiscTarget))}" />
                 </label>
               </div>`
            : miscKind === 'political_pledge'
              ? `<div class="form-row-2">
                   <label class="field">
                     <span>Vote Stance (for vote pledges)</span>
                     <select id="misc-direction">
                       <option value="true" ${displayedMiscDirection !== 'false' ? 'selected' : ''}>Vote YES / Approve</option>
                       <option value="false" ${displayedMiscDirection === 'false' ? 'selected' : ''}>Vote NO / Oppose</option>
                     </select>
                   </label>
                   <label class="field">
                     <span>Target (Required Player ID or Decree Kind)</span>
                     <input id="misc-target" type="text" placeholder="Required: ${escapeHtml(pub.playerOrder.join('/'))} or subsidy/inspection" value="${escapeHtml(String(displayedMiscTarget))}" />
                   </label>
                 </div>`
              : ''
        }
        <button type="button" class="btn btn-primary btn-sm" data-action="propose-misc-contract" ${canNegotiate ? '' : 'disabled'}>${escapeHtml(L('drawerSendAgreement', null, 'Send Agreement Offer'))}</button>
      </details>

      <div class="offer-list">${supplyOffersHtml}${delOffersHtml}${revOffersHtml}${wagerOffersHtml}${pledgeOffersHtml}</div>
      ${delegationNoticesHtml ? `<div class="divider"></div>${delegationNoticesHtml}` : ''}
      ${activeSupplyHtml || deliveriesHtml || activeDelHtml || activeOtherHtml ? `<div class="divider"></div><div class="ledger-list">${activeSupplyHtml}${deliveriesHtml}${activeDelHtml}${activeOtherHtml}</div>` : ''}
    `;
  }

  // ---- Negotiation Chat Panel ----
  const chatHtml =
    view.chatMessages.length === 0
      ? `<p class="muted small">${escapeHtml(L('drawerChatEmpty', null, 'No messages yet. Coordinate trades publicly or send private DMs.'))}</p>`
      : view.chatMessages
          .slice(-40)
          .map((m) => {
            const isDm = m.recipientId !== null;
            const label = isDm
              ? `DM ${getPlayerName(pub, m.senderId)} → ${getPlayerName(pub, m.recipientId)}`
              : getPlayerName(pub, m.senderId);
            return `<div class="chat-msg ${isDm ? 'is-dm' : ''}"><strong>[Y${m.year}] ${escapeHtml(label)}:</strong> ${escapeHtml(m.text)}</div>`;
          })
          .join('');

  const savedChatRecipient = String(appState.chatForm.recipientId ?? '');
  const chatRecipientValid = savedChatRecipient === '' || others.includes(savedChatRecipient);
  const savedChatText = String(appState.chatForm.text ?? '');

  document.getElementById('chat-panel').innerHTML = `
    <h3>${escapeHtml(L('drawerChatTitle', null, 'Negotiation Chat (Table & Private DMs)'))}</h3>
    <div class="chat-log" id="chat-log-scroll">${chatHtml}</div>
    <div class="form-row-2" style="margin-bottom:6px">
      <select id="chat-recipient">
        ${!chatRecipientValid ? '<option value="__invalid__" selected>-- Recipient unavailable; choose Public or player --</option>' : ''}
        <option value="" ${savedChatRecipient === '' ? 'selected' : ''}>${escapeHtml(L('drawerChatPublic', null, 'All Players (Public Table)'))}</option>
        ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${savedChatRecipient === pid ? 'selected' : ''}>${escapeHtml(L('drawerChatDmPrefix', { name: getPlayerName(pub, pid), id: pid }, `Private DM → ${getPlayerName(pub, pid)} (${pid})`))}</option>`).join('')}
      </select>
      <input id="chat-input" type="text" maxlength="300" placeholder="${escapeHtml(L('drawerChatPlaceholder', null, 'Propose a deal or message...'))}" value="${escapeHtml(savedChatText)}" />
    </div>
    <button type="button" class="btn btn-secondary btn-sm" data-action="send-chat" ${viewerSeat?.kind === 'human' ? '' : 'disabled'}>${escapeHtml(L('drawerSendMsg', null, 'Send Message'))}</button>
  `;
}

// ==================== TAB 3: BANKING & POLITICS ====================

function renderFinanceTab() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;
  const viewerSeat = view.seats.find((s) => s.id === view.viewerId);
  const viewerPub = pub.publicPlayers[view.viewerId];
  const isHuman = viewerSeat?.kind === 'human';
  const canPhase2 = isHuman && isPhase2Open(view);
  // W6-R3i: Mayor decrees (major and minor) are only allowed during the Phase 1 decree stage.
  const canDecree =
    isHuman && view.clock.stage === 'phase1_decrees' && view.clock.remainingSeconds > 0;

  // Banking Card
  const baseRate = pub.config.macro[pub.macroState].baseRatePct;
  const creditSpread = (850 - viewerPub.creditScore) / 50;
  const eventRateDelta =
    pub.config.modules.eventsEnabled && pub.activeEvent === 'bank_inspection' ? 2 : 0;
  const effectiveRate =
    baseRate +
    creditSpread +
    pub.activePolicyEffects.rateAdjustmentPct +
    eventRateDelta -
    (pub.config.modules.rolesEnabled && viewerPub.role === 'banker' ? 2 : 0);
  const remainingCap = Math.max(0, view.viewerMaxDebt - priv.bankDebt);

  document.getElementById('banking-panel').innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('drawerBankTitle', null, 'Central Bank (0 AP)'))}</h3>
      <span class="mono-tag">${escapeHtml(L('drawerBankRate', { rate: effectiveRate.toFixed(1) }, `Rate: ${effectiveRate.toFixed(1)}%`))}</span>
    </div>
    <div class="small muted">
      ${escapeHtml(L('drawerBankDebtInfo', { debt: formatMoney(priv.bankDebt), max: formatMoney(view.viewerMaxDebt), rem: formatMoney(remainingCap), mode: globalThis.MetropolisI18n?.translateCreditRuleMode?.(pub.config.rules.creditCheckMode) ?? pub.config.rules.creditCheckMode }, `Debt: ${formatMoney(priv.bankDebt)} · MaxDebt: ${formatMoney(view.viewerMaxDebt)} · Remaining: ${formatMoney(remainingCap)} · Credit Rule: ${pub.config.rules.creditCheckMode} ($400 threshold)`))}
      ${pub.isRecession ? ` · <strong class="v-neg">${escapeHtml(L('drawerBankRecession', null, 'Recession: Borrowing Blocked'))}</strong>` : ''}
      ${viewerPub.loanBanYears > 0 ? ` · <strong class="v-neg">${escapeHtml(L('drawerBankBan', { y: viewerPub.loanBanYears }, `Loan Ban (${viewerPub.loanBanYears}y)`))}</strong>` : ''}
    </div>
    <div class="form-row-2" style="margin-top:8px">
      <input id="bank-amount" type="number" min="1" step="50" value="${escapeHtml(String(appState.bankForm.amount))}" />
      <div class="btn-row" style="margin-top:0">
        <button type="button" class="btn btn-primary btn-sm" data-action="bank-borrow" ${canPhase2 && remainingCap > 0 && !pub.isRecession && viewerPub.loanBanYears === 0 ? '' : 'disabled'}>${escapeHtml(L('drawerBankBorrow', null, 'Borrow'))}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="bank-repay" ${canPhase2 && priv.bankDebt > 0 ? '' : 'disabled'}>${escapeHtml(L('drawerBankRepay', null, 'Repay'))}</button>
      </div>
    </div>
    <div id="bank-clarity-live">${renderBankClarityHtml(view, appState.bankForm.amount)}</div>
  `;

  // Insurance Card
  const insPanel = document.getElementById('insurance-panel');
  if (!pub.config.modules.insuranceEnabled) {
    insPanel.innerHTML = `<h3>${escapeHtml(L('drawerInsTitle', null, 'Recession Insurance'))}</h3><p class="muted small">${escapeHtml(L('drawerInsDisabled', null, 'Disabled in table settings.'))}</p>`;
  } else {
    const hi = view.decisionClarity?.heatInsurance;
    const activePolicies = priv.ownInsurancePolicies.filter(
      (p) => p.status === 'active' && (p.expiresYear ?? p.expiresAfterYear ?? 0) >= pub.year,
    );
    const tierPrice =
      pub.heat < 50 ? 100 : pub.heat < 65 ? 160 : pub.heat < 75 ? 240 : pub.heat < 85 ? 340 : null;
    const premStr = tierPrice !== null && !pub.isRecession ? formatMoney(tierPrice) : L('drawerInsClosed', null, 'Closed (H ≥ 85 or Recession)');
    const expLine = hi
      ? `<div class="small muted" style="margin-top:4px">${escapeHtml(
          L(
            'w10InsExposureLine',
            {
              exp: formatMoney(hi.currentExposureFloor),
              cap: hi.currentCapacity,
              act: activePolicies.length,
              price: premStr,
            },
            `Exposure (Bank debt + C/I Book): ${formatMoney(hi.currentExposureFloor)} · Capacity: ${hi.currentCapacity}/3 · Active: ${activePolicies.length} · Price: ${premStr}`,
          ),
        )}</div>`
      : '';
    const policyChips =
      hi && hi.activePolicies.length > 0
        ? `<div class="small muted" style="margin-top:4px">${hi.activePolicies
            .map(
              (p) =>
                `<span class="mono-tag">${escapeHtml(p.id)}: ${escapeHtml(L('w10InsExpiresY', { y: p.expiresYear }, `Expires after Y${p.expiresYear}`))} (80%=${formatMoney(p.cancelRefund80)})</span>`,
            )
            .join(' ')}</div>`
        : '';
    insPanel.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerInsTitle', null, 'Recession Insurance'))}</h3>
        <span class="mono-tag">${escapeHtml(L('drawerInsActive', { n: activePolicies.length }, `${activePolicies.length} Active`))}</span>
      </div>
      <div class="small muted">
        ${escapeHtml(L('drawerInsDesc', { prem: premStr }, `Current Premium: ${premStr} · Pays $500 on new recession trigger (valid 2 years).`))}
      </div>
      ${expLine}
      ${policyChips}
      <div class="btn-row">
        <button type="button" class="btn btn-secondary btn-sm" data-action="buy-insurance" ${canPhase2 && tierPrice !== null && !pub.isRecession ? '' : 'disabled'}>
          ${escapeHtml(L('drawerInsBuy', { prem: tierPrice ? `(${formatMoney(tierPrice)})` : '' }, `Buy 1 Policy ${tierPrice ? `(${formatMoney(tierPrice)})` : ''}`))}
        </button>
      </div>
    `;
  }

  // Politics Card (Election / Mayor Decrees / Vetoes / Motions)
  const polPanel = document.getElementById('politics-panel');
  if (!pub.config.modules.politicsEnabled) {
    polPanel.innerHTML = `<h3>${escapeHtml(L('drawerPolTitle', null, 'City Politics'))}</h3><p class="muted small">${escapeHtml(L('drawerPolDisabled', null, 'Politics module disabled in table settings.'))}</p>`;
  } else {
    const polClarity = view.decisionClarity?.politics;
    let polHtml = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerPolTitle', null, 'City Politics & Decrees'))}</h3>
        <span class="mono-tag">${escapeHtml(pub.activeMayorId ? L('drawerPolMayor', { name: getPlayerName(pub, pub.activeMayorId), id: pub.activeMayorId }, `Mayor: ${getPlayerName(pub, pub.activeMayorId)} (${pub.activeMayorId})`) : L('drawerPolVacant', null, 'Vacant'))}</span>
      </div>
    `;

    // Budget split & decree effects summary (protects actualCityBudget privacy for non-Mayors)
    if (polClarity?.decrees) {
      const dc = polClarity.decrees;
      const budgetLine =
        dc.isSittingMayor && dc.spendableActualBudget !== null
          ? L(
              'w10PolMayorBudgetSplit',
              { actual: formatMoney(dc.spendableActualBudget), reserve: formatMoney(dc.municipalTenderReserve) },
              `Mayor actual spendable budget: ${formatMoney(dc.spendableActualBudget)} · Dedicated tender reserve: ${formatMoney(dc.municipalTenderReserve)}`,
            )
          : L(
              'w10PolBudgetSplit',
              { spendable: formatMoney(dc.spendablePublishedBudget), reserve: formatMoney(dc.municipalTenderReserve) },
              `Spendable published budget: ${formatMoney(dc.spendablePublishedBudget)} (unaudited) · Dedicated tender reserve: ${formatMoney(dc.municipalTenderReserve)}`,
            );
      polHtml += `
        <div class="w10-clarity-box" style="margin-bottom:6px">
          <div class="small muted">${escapeHtml(budgetLine)}</div>
          <div class="small muted" style="margin-top:3px">${escapeHtml(
            L(
              'w10PolDecreeExplain',
              {
                debt: formatMoney(dc.viewerBankDebtAffected),
                plus: formatSignedMoney(dc.ratePlus2InterestDelta),
                minus: formatSignedMoney(dc.rateMinus2InterestDelta),
              },
              `Subsidy: $200 (1.15x) · Inspection: $0 (0.85x) · Rate ±2pp on your debt ${formatMoney(dc.viewerBankDebtAffected)} (${formatSignedMoney(dc.ratePlus2InterestDelta)} / ${formatSignedMoney(dc.rateMinus2InterestDelta)}) · Stimulus: <=40% spendable budget.`,
            ),
          )}</div>
        </div>
      `;
    }

    // Election Ballot (custom spend input + tier quick-pills + exact vote decomposition — Wave 10.1 & W8-R1)
    if (pub.electionPending && !pub.electionResolved) {
      const eligible = pub.playerOrder.filter((pid) => pub.publicPlayers[pid].consecutiveMayorTerms < 2);
      const alreadyVoted = priv.ownElectionBallots.some((b) => b.year === pub.year);
      const savedCand = String(appState.electionForm.candidateId ?? '');
      const candValid = savedCand === '' || eligible.includes(savedCand);
      const effectiveCand = savedCand === '' ? (eligible[0] ?? '') : savedCand;
      const savedSpend = String(appState.electionForm.campaignSpend ?? '0');
      polHtml += `
        <div class="offer-card status-open">
          <strong>${escapeHtml(L('drawerElectionTitle', { y: pub.year }, `Year ${pub.year} Secret Election Ballot`))}</strong>
          <div class="form-row-2" style="margin-top:6px">
            <label class="field">
              <span>${escapeHtml(L('drawerCandidate', null, 'Candidate'))}</span>
              <select id="election-candidate">
                ${!candValid ? '<option value="" selected>-- Previous candidate ineligible; select candidate --</option>' : ''}
                ${eligible.map((pid) => `<option value="${escapeHtml(pid)}" ${candValid && effectiveCand === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>${escapeHtml(L('drawerCampaignSpend', null, 'Campaign Spend ($)'))}</span>
              <input id="election-spend" type="number" min="0" step="1" value="${escapeHtml(savedSpend)}" />
            </label>
          </div>
          <div class="w10-tier-pills">
            ${[
              ['0', '$0 (+0)'],
              ['100', '$100 (+1)'],
              ['400', '$400 (+2)'],
              ['900', '$900 (+3)'],
            ]
              .map(
                ([v, lbl]) =>
                  `<button type="button" class="btn btn-ghost btn-sm" data-action="set-election-spend" data-spend="${v}">${lbl}</button>`,
              )
              .join('')}
          </div>
          <div id="election-clarity-live">${renderElectionClarityHtml(view, savedSpend)}</div>
          <button type="button" class="btn btn-primary btn-sm" style="margin-top:6px" data-action="submit-election-ballot" ${isHuman && !alreadyVoted ? '' : 'disabled'}>
            ${escapeHtml(alreadyVoted ? L('drawerBallotSubmitted', null, 'Ballot Submitted') : L('drawerCastBallot', null, 'Cast Secret Ballot'))}
          </button>
        </div>
      `;
    }

    // Mayor Decrees (visible only to sitting Mayor during the Phase 1 decree stage — W6-R3i, preserved across SSE — W8-R1)
    if (pub.activeMayorId === view.viewerId && canDecree) {
      const savedDecKind = String(appState.decreeForm.kind ?? 'subsidy');
      const savedDecTarget = String(appState.decreeForm.target ?? 'Q1');
      const savedDecAmt = String(appState.decreeForm.amount ?? '200');
      const targetOpts = [
        ...['Q1', 'Q2', 'Q3', 'Q4', 'R', 'I', 'C', 'P'].map((v) => [v, v]),
        ['2', '+2pp'],
        ['-2', '-2pp'],
      ]
        .map(([v, lbl]) => `<option value="${v}" ${savedDecTarget === v ? 'selected' : ''}>${lbl}</option>`)
        .join('');
      const decLabel = (k, fb) => (globalThis.MetropolisI18n?.translateDecreeKind ? globalThis.MetropolisI18n.translateDecreeKind(k) : fb);
      polHtml += `
        <div class="offer-card" style="margin-top:8px">
          <strong>${escapeHtml(L('drawerDecreeConsole', { budget: formatMoney(priv.actualCityBudget ?? 0) }, `Mayor Decree Console (Actual Budget: ${formatMoney(priv.actualCityBudget ?? 0)})`))}</strong>
          <div class="form-row-3" style="margin-top:6px">
            <label class="field">
              <span>${escapeHtml(L('drawerDecreeLabel', null, 'Decree'))}</span>
              <select id="decree-kind">
                ${[
                  ['subsidy', decLabel('subsidy', 'Major: Subsidy ($200)')],
                  ['inspection', decLabel('inspection', 'Major: Inspection (0.85×)')],
                  ['stimulus', decLabel('stimulus', 'Major: Stimulus')],
                  ['rate_adjustment', decLabel('rate_adjustment', 'Minor: Rate ±2pp')],
                  ['embezzlement', decLabel('embezzlement', 'Minor: Embezzlement (Secret)')],
                ]
                  .map(([v, lbl]) => `<option value="${v}" ${savedDecKind === v ? 'selected' : ''}>${escapeHtml(lbl)}</option>`)
                  .join('')}
              </select>
            </label>
            <label class="field">
              <span>${escapeHtml(L('drawerDecreeTarget', null, 'Target / Dir'))}</span>
              <select id="decree-target">${targetOpts}</select>
            </label>
            <label class="field">
              <span>${escapeHtml(L('drawerDecreeAmount', null, 'Amount ($)'))}</span>
              <input id="decree-amount" type="number" min="0" step="50" value="${escapeHtml(savedDecAmt)}" />
            </label>
          </div>
          <div id="decree-clarity-live">${renderDecreeDraftClarityHtml(view)}</div>
          <button type="button" class="btn btn-primary btn-sm" style="margin-top:6px" data-action="issue-decree">${escapeHtml(L('drawerIssueDecree', null, 'Issue Decree (0 AP)'))}</button>
        </div>
      `;
    }

    const openBallots = polClarity?.openBallots ?? [];
    const findBallot = (kind, targetId) =>
      openBallots.find((b) => b.kind === kind && b.targetId === targetId) ?? null;
    const pendingDecreeClarityById = new Map(
      (polClarity?.decrees?.pendingPublicDecrees ?? []).map((item) => [item.id, item]),
    );

    // Pending Vetoes (W10-R1d: show exact normalized amount, per-player transfer, target, rate impact & recession bonus)
    const pendingVetoes = pub.publicDecrees.filter(
      (d) => d.year === pub.year && d.status === 'pending_veto',
    );
    if (pendingVetoes.length > 0 && !pub.vetoWindowClosed && pub.activeMayorId !== view.viewerId) {
      polHtml += pendingVetoes
        .map((d) => {
          const b = findBallot('veto', d.id);
          const item = pendingDecreeClarityById.get(d.id);
          const termsHtml = renderPublicDecreeTermsHtml(view, d, item);
          const votedNote =
            b && b.viewerHasVoted
              ? `<div class="small v-pos">${escapeHtml(L('w10PolYouVotedTag', { vote: b.viewerVote ? 'YES' : 'NO' }, `Your vote recorded: ${b.viewerVote ? 'YES' : 'NO'}`))}</div>`
              : '';
          return `
          <div class="offer-card status-open" style="margin-top:6px">
            <div class="small"><strong>${escapeHtml(L('drawerPendingVeto', null, 'Pending Veto:'))}</strong> ${escapeHtml(globalThis.MetropolisI18n?.translateDecreeKind?.(d.decree.kind) ?? d.decree.kind)} (${escapeHtml(d.id)}) ${b ? `(${b.yesCount}/${b.threshold})` : ''}</div>
            ${termsHtml}
            <div class="small muted">${escapeHtml(L('w10PolDeadlineVeto', null, 'Deadline: 30s Veto Window'))} · ${escapeHtml(L('w10PolExplicitBallotNote', null, 'Filing never auto-votes — submit a separate ballot before deadline.'))}</div>
            ${votedNote}
            <div class="offer-actions">
              <button type="button" class="btn btn-danger btn-sm" data-action="vote-veto" data-decree-id="${escapeHtml(d.id)}" data-approve="true" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteVeto', null, 'Vote VETO'))}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="vote-veto" data-decree-id="${escapeHtml(d.id)}" data-approve="false" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteAllow', null, 'Allow'))}</button>
            </div>
          </div>
        `;
        })
        .join('');
    }

    // Enacted / Vetoed Public Decrees this year (show realized enactment vs veto outcome clearly)
    const resolvedDecrees = polClarity?.decrees?.resolvedPublicDecrees ?? [];
    if (resolvedDecrees.length > 0) {
      polHtml += resolvedDecrees
        .map((rd) => {
          const kLbl = globalThis.MetropolisI18n?.translateDecreeKind?.(rd.kind) ?? rd.kind;
          const sLbl = globalThis.MetropolisI18n?.translateDecreeStatus?.(rd.status) ?? rd.status;
          const nSeats = Math.max(1, rd.playerCount || pub.playerOrder.length);
          let outcomeText = '';
          if (rd.status === 'vetoed') {
            outcomeText = L('w10DecreeVetoedZero', null, 'Vetoed: $0 paid, reserve released');
          } else if (rd.kind === 'stimulus') {
            const actual = rd.actualSpend ?? rd.normalizedTotal ?? 0;
            const each = Math.floor(actual / nSeats);
            outcomeText = L('w10DecreeRealizedStim', { actual: formatMoney(actual), each: formatMoney(each) }, `Enacted: paid ${formatMoney(actual)} total (${formatMoney(each)}/player)`);
          } else if (rd.kind === 'subsidy') {
            outcomeText = `${rd.target ?? ''} · 1.15× (${formatMoney(rd.actualSpend ?? rd.reservedBudget)})`;
          } else if (rd.kind === 'inspection') {
            outcomeText = `${rd.target ?? ''} · 0.85×`;
          } else if (rd.kind === 'rate_adjustment') {
            outcomeText = `${rd.deltaPct > 0 ? '+' : ''}${rd.deltaPct}pp`;
          }
          return `<div class="offer-card status-${escapeHtml(rd.status)}" style="margin-top:6px"><div class="small"><strong>${escapeHtml(kLbl)}</strong> (${escapeHtml(sLbl)}) — ${escapeHtml(outcomeText)}</div></div>`;
        })
        .join('');
    }

    // Open No-Confidence & Antitrust Motion Votes (explicit separate ballot reminder including filer)
    if (pub.openNoConfidenceMotion && pub.openNoConfidenceMotion.targetMayorId !== view.viewerId) {
      const b = findBallot('no_confidence', pub.openNoConfidenceMotion.targetMayorId);
      const filedBanner =
        b && b.viewerFiled && !b.viewerHasVoted
          ? `<div class="w10-warn-box">${escapeHtml(L('w10PolYouFiledTag', null, 'You filed this motion — cast a separate ballot below'))}</div>`
          : '';
      const votedNote =
        b && b.viewerHasVoted
          ? `<div class="small v-pos">${escapeHtml(L('w10PolYouVotedTag', { vote: b.viewerVote ? 'YES' : 'NO' }, `Your vote recorded: ${b.viewerVote ? 'YES' : 'NO'}`))}</div>`
          : '';
      polHtml += `
        <div class="offer-card status-open" style="margin-top:6px">
          <div class="small"><strong>${escapeHtml(L('drawerNoConfTitle', { name: getPlayerName(pub, pub.openNoConfidenceMotion.targetMayorId), id: pub.openNoConfidenceMotion.targetMayorId }, `No-Confidence Motion vs ${getPlayerName(pub, pub.openNoConfidenceMotion.targetMayorId)} (${pub.openNoConfidenceMotion.targetMayorId})`))}</strong> (${pub.openNoConfidenceMotion.yesCount}/${pub.openNoConfidenceMotion.threshold})</div>
          <div class="small muted">${escapeHtml(L('w10PolDeadlineLock', null, 'Deadline: Phase 2 Lock'))} · ${escapeHtml(L('w10PolExplicitBallotNote', null, 'Filing never auto-votes — submit a separate ballot before Phase 2 lock.'))}</div>
          ${filedBanner}
          ${votedNote}
          <div class="offer-actions">
            <button type="button" class="btn btn-danger btn-sm" data-action="vote-no-confidence" data-approve="true" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteRemove', null, 'Vote Remove'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="vote-no-confidence" data-approve="false" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteKeep', null, 'Vote Keep'))}</button>
          </div>
        </div>
      `;
    }
    for (const c of pub.openAntitrustCases) {
      if (c.defendantId === view.viewerId) continue;
      const b = findBallot('antitrust', c.defendantId);
      const filedBanner =
        b && b.viewerFiled && !b.viewerHasVoted
          ? `<div class="w10-warn-box">${escapeHtml(L('w10PolYouFiledTag', null, 'You filed this motion — cast a separate ballot below'))}</div>`
          : '';
      const votedNote =
        b && b.viewerHasVoted
          ? `<div class="small v-pos">${escapeHtml(L('w10PolYouVotedTag', { vote: b.viewerVote ? 'YES' : 'NO' }, `Your vote recorded: ${b.viewerVote ? 'YES' : 'NO'}`))}</div>`
          : '';
      polHtml += `
        <div class="offer-card status-open" style="margin-top:6px">
          <div class="small"><strong>${escapeHtml(L('drawerAntitrustTitle', { name: getPlayerName(pub, c.defendantId), id: c.defendantId }, `Antitrust Case vs ${getPlayerName(pub, c.defendantId)} (${c.defendantId})`))}</strong> (${c.yesCount}/${c.threshold})</div>
          <div class="small muted">${escapeHtml(L('w10PolDeadlineLock', null, 'Deadline: Phase 2 Lock'))} · ${escapeHtml(L('w10PolExplicitBallotNote', null, 'Filing never auto-votes — submit a separate ballot before Phase 2 lock.'))}</div>
          ${filedBanner}
          ${votedNote}
          <div class="offer-actions">
            <button type="button" class="btn btn-danger btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="true" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteForcedSale', null, 'Vote Forced Sale'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="false" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerVoteAgainst', null, 'Vote Against'))}</button>
          </div>
        </div>
      `;
    }
    polPanel.innerHTML = polHtml;
  }

  // Covert Actions Card (preserves chosen action & target across live SSE redraws — W8-R1d)
  const covPanel = document.getElementById('covert-panel');
  if (!pub.config.modules.politicsEnabled) {
    covPanel.innerHTML = `<h3>${escapeHtml(L('drawerCovertTitle', null, 'Covert Actions'))}</h3><p class="muted small">${escapeHtml(L('drawerCovertDisabled', null, 'Disabled with politics module.'))}</p>`;
  } else {
    const others = pub.playerOrder.filter((pid) => pid !== view.viewerId);
    const ownedCovertTiles = pub.tiles.filter((t) => t.kind !== 'corner' && t.totalShares > 0);
    const validCovertTargets = new Set([
      ...ownedCovertTiles.map((t) => String(t.index)),
      ...others.map((pid) => `player:${pid}`),
    ]);
    const savedCovertKind = String(appState.covertForm.kind ?? 'security');
    const savedCovertTarget = String(appState.covertForm.target ?? '');
    const targetValid = savedCovertTarget === '' || validCovertTargets.has(savedCovertTarget);
    const tileOpts = ownedCovertTiles
      .map(
        (t) =>
          `<option value="${t.index}" ${savedCovertTarget === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(globalThis.MetropolisI18n?.getTileDisplayName?.(t) ?? t.name)} (${escapeHtml(t.ownerCEO ? getPlayerName(pub, t.ownerCEO) : L('tileBankOwned', null, 'Bank'))})</option>`,
      )
      .join('');
    const covLabel = (k, fb) => (globalThis.MetropolisI18n?.translateCovertKind ? globalThis.MetropolisI18n.translateCovertKind(k) : fb);
    covPanel.innerHTML = `
      <h3>${escapeHtml(L('drawerCovertTitle', null, 'Covert Actions (1 AP)'))}</h3>
      <div class="form-row-2">
        <label class="field">
          <span>${escapeHtml(L('drawerCovertAction', null, 'Action'))}</span>
          <select id="covert-kind">
            ${[
              ['security', `${covLabel('security', 'Internal Security')} ($150)`],
              ['strike', covLabel('strike', 'Strike Target Tile')],
              ['audit', `${covLabel('audit', 'Audit Mayor')} ($250)`],
              ['no_confidence', `${covLabel('no_confidence', 'File No-Confidence')} ($300)`],
              ['antitrust', `${covLabel('antitrust', 'File Antitrust')} ($300)`],
            ]
              .map(([v, lbl]) => `<option value="${v}" ${savedCovertKind === v ? 'selected' : ''}>${escapeHtml(lbl)}</option>`)
              .join('')}
          </select>
        </label>
        <label class="field">
          <span>${escapeHtml(L('drawerCovertTarget', null, 'Target Tile / Defendant'))}</span>
          <select id="covert-target">
            ${!targetValid ? '<option value="" selected>-- Previous target unavailable; choose a target --</option>' : ''}
            ${tileOpts}
            ${others.map((pid) => `<option value="player:${escapeHtml(pid)}" ${savedCovertTarget === `player:${pid}` ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="submit-covert" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerSubmitCovert', null, 'Submit Covert Order (1 AP)'))}</button>
      <div class="small muted" style="margin-top:6px">${escapeHtml(L('w10StrikeNoStack', null, 'Public rule: multiple strikes on one tile apply only one revenue penalty, while every filer still pays the fee and AP (rival targets stay hidden).'))}</div>
      ${
        pub.config.modules.rolesEnabled && viewerPub.role === 'media_mogul' && pub.activeMayorId
          ? `<div class="divider"></div>
             <div class="btn-row" style="margin-top:0">
               <button type="button" class="btn btn-secondary btn-sm" data-action="inspect-embezzlement" ${canPhase2 ? '' : 'disabled'}>${escapeHtml(L('drawerMediaInspect', null, 'Media Mogul: Inspect Embezzlement Log (0 AP)'))}</button>
             </div>
             ${
               priv.authorizedEmbezzlementLog !== null
                 ? `<div class="small" style="margin-top:6px"><strong>${escapeHtml(L('drawerLogSnapshot', null, 'Authorized Log Snapshot:'))}</strong> ${
                     priv.authorizedEmbezzlementLog.length === 0
                       ? escapeHtml(L('drawerLogClean', null, 'No embezzlement recorded in current term as of inspection.'))
                       : priv.authorizedEmbezzlementLog.map((e) => `Y${e.year}: ${formatMoney(e.amount)}`).join(', ')
                   }</div>`
                 : ''
             }`
          : ''
      }
    `;
  }
}

// ==================== TAB 4: LEDGER & SCORES ====================

function renderLedgerTab() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;

  // Final Year 12 Scoring (enhanced with receivables, secret objectives & Chapter 11 penalties)
  const scorePanel = document.getElementById('final-scoring-panel');
  if (pub.finalScoring) {
    scorePanel.classList.remove('hidden');
    scorePanel.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('finalModalTitle', null, 'Year 12 Final Legacy Standings'))}</h3>
        <span class="mono-tag">Y12</span>
      </div>
      <p class="muted small" style="margin-top:0">${escapeHtml(L('finalTieBreakNote', null, 'Tie-breaks: Legacy Score → Credit Score → Ending Cash → Prestige → Shared rank.'))}</p>
      <table class="standings-table">
        <thead>
          <tr><th>${escapeHtml(L('finalColRank', null, '#'))}</th><th>${escapeHtml(L('finalColPlayer', null, 'Player'))}</th><th>${escapeHtml(L('finalColLegacy', null, 'Legacy'))}</th><th>${escapeHtml(L('finalColCash', null, 'Cash'))}</th><th>${escapeHtml(L('finalColProp', null, 'Prop'))}</th><th>${escapeHtml(L('finalColRecv', null, 'Recv'))}</th><th>${escapeHtml(L('finalColDebt', null, 'Debt'))}</th><th>${escapeHtml(L('finalColPrestige', null, 'Prest'))}</th><th>${escapeHtml(L('finalColObj', null, 'Obj'))}</th></tr>
        </thead>
        <tbody>
          ${pub.finalScoring.rankings
            .map((r) => {
              const objMeta = r.objectiveId ? getLocObjectiveMeta(r.objectiveId) : null;
              const objLabel = r.objectiveId
                ? `${r.objectiveAchieved ? `+${r.objectiveBonus}` : '0'} (${objMeta?.name ?? r.objectiveId})`
                : '—';
              return `
              <tr>
                <td class="mono">#${r.rank}</td>
                <td><strong>${escapeHtml(getPlayerName(pub, r.playerId))}</strong></td>
                <td class="mono v-pos"><strong>${formatMoney(r.legacyScore)}</strong></td>
                <td class="mono">${formatMoney(r.cash)}</td>
                <td class="mono">${formatMoney(r.propertyValue)}</td>
                <td class="mono">${formatMoney(r.validReceivables ?? 0)}</td>
                <td class="mono">${formatMoney(r.totalDebt)}</td>
                <td class="mono">${r.prestige}</td>
                <td class="small">${escapeHtml(objLabel)}</td>
              </tr>
            `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  } else {
    scorePanel.classList.add('hidden');
  }

  // Wave 07A/E/F: Role Benefits, Private Objective Progress, Breached Pledges & Connection Controls
  const roleObjPanel = document.getElementById('role-objective-panel');
  if (roleObjPanel) {
    const viewerPub = pub.publicPlayers[view.viewerId];
    const roleInfo = viewerPub?.role ? getLocRoleMeta(viewerPub.role) : null;
    const objInfo = priv.secretObjective ? getLocObjectiveMeta(priv.secretObjective) : null;
    const breachedHtml =
      (pub.disclosedBreachedPledges ?? []).length === 0
        ? ''
        : `<div class="divider"></div>
           <div class="small"><strong>${escapeHtml(L('drawerBreachedPledgesTitle', null, 'Publicly Disclosed Breached Political Pledges:'))}</strong></div>
           <div class="ledger-list">
             ${pub.disclosedBreachedPledges
               .map(
                 (bp) =>
                   `<div class="ledger-row"><strong>[Y${bp.year}] ${escapeHtml(getPlayerName(pub, bp.promisorId))}</strong> → ${escapeHtml(getPlayerName(pub, bp.beneficiaryId))} (${escapeHtml(bp.commitment.kind)}: −${bp.creditPenalty}, ${formatMoney(bp.cashPenalty)})</div>`,
               )
               .join('')}
           </div>`;
    const humanSeatsAll = view.seats.filter((s) => s.kind === 'human');
    const isMpMode = view.mode === 'multiplayer';
    const connRows = humanSeatsAll
      .map((s) => {
        const sp = pub.publicPlayers[s.id];
        const status = sp?.connectionStatus ?? 'connected';
        const statusLabel = globalThis.MetropolisI18n?.translateConnectionStatus?.(status) ?? status;
        const absentY = sp?.consecutiveAbsentYears ?? 0;
        const btnAction = status === 'connected' ? 'disconnect' : 'reconnect';
        const btnLabel =
          status === 'connected'
            ? isMpMode
              ? L('drawerDisconnectSelf', null, 'Disconnect My Seat')
              : L('drawerSimDisconnect', null, 'Simulate Disconnect')
            : L('drawerReconnectSeat', null, 'Reconnect Seat');
        const canControlSeat = !isMpMode || s.id === view.viewerId;
        const openNote = isMpMode && s.claimed === false ? `<span class="conn-badge conn-open">${escapeHtml(L('drawerSeatOpenTag', null, 'open'))}</span>` : '';
        return `
          <div class="share-row" style="align-items:center;margin-top:4px">
            <span><strong>${escapeHtml(s.name)}</strong> (${escapeHtml(s.id)}) ${openNote} <span class="conn-badge conn-${status}">${escapeHtml(statusLabel)}</span> ${absentY > 0 ? `<span class="muted small">${absentY}y</span>` : ''}</span>
            ${
              canControlSeat
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-connection" data-target-player="${escapeHtml(s.id)}" data-conn-action="${btnAction}" ${pub.phase === 'game_over' ? 'disabled' : ''}>${escapeHtml(btnLabel)}</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    roleObjPanel.innerHTML = `
      <div class="card-head">
        <h3>${escapeHtml(L('drawerRoleObjTitle', null, 'Role, Secret Objective & Connections'))}</h3>
      </div>
      <div class="small">
        <strong>${escapeHtml(L('assetsRoleLabel', null, 'Role'))}:</strong> ${roleInfo ? `${escapeHtml(roleInfo.name)} — ${escapeHtml(roleInfo.summary)}` : `<span class="muted">${escapeHtml(L('assetsNoRole', null, 'None / Disabled'))}</span>`}
      </div>
      <div class="small" style="margin-top:4px">
        <strong>${escapeHtml(L('assetsObjectiveLabel', null, 'Private Objective'))}:</strong> ${objInfo ? `${escapeHtml(objInfo.name)} (+${objInfo.points}) — ${escapeHtml(objInfo.desc)}` : `<span class="muted">${escapeHtml(L('assetsNoObjective', null, 'None / Not Yet Selected'))}</span>`}
      </div>
      <div class="small muted" style="margin-top:4px">
        ${escapeHtml(L('drawerMetricHub', null, 'Hub'))}: ${formatMoney(priv.cumulativeHubRevenue ?? 0)} ·
        ${escapeHtml(L('drawerMetricP2P', null, 'P2P'))}: ${formatMoney(priv.qualifyingP2PInterestCollected ?? 0)} (${(priv.qualifyingP2PBorrowers ?? []).length}) ·
        ${escapeHtml(L('drawerMetricCeo', null, 'CEO'))}: ${formatMoney(priv.qualifyingManagementFeesEarned ?? 0)} ·
        ${escapeHtml(L('drawerMetricLiq', null, 'Liq'))}: ${priv.liquidationLotsBought ?? 0} ·
        ${escapeHtml(L('drawerMetricIns', null, 'Ins'))}: ${priv.insurancePayoutsReceived ?? 0} ·
        ${escapeHtml(L('drawerMetricAudit', null, 'Audit'))}: ${priv.successfulAudits ?? 0}
      </div>
      ${
        humanSeatsAll.length > 0
          ? `<div class="divider"></div>
             ${connRows}`
          : ''
      }
      ${breachedHtml}
    `;
  }

  // Private Active Queue
  const trStatus = (st) => globalThis.MetropolisI18n?.translateOrderStatus?.(st) ?? st;
  const trPurpose = (p) => globalThis.MetropolisI18n?.translateEscrowPurpose?.(p) ?? p;
  const trCovert = (k) => globalThis.MetropolisI18n?.translateCovertKind?.(k) ?? k;
  const trBuildAct = (a) => globalThis.MetropolisI18n?.translateConstructionAction?.(a) ?? a;
  const queueItems = [
    ...priv.ownSealedBids
      .filter((b) => b.year === pub.year)
      .map((b) => `${L('tileSubmitBid', null, 'Sealed Bid')}: #${padTileIdx(b.primaryTile)} (${formatMoney(b.primaryBid)})${b.backupTile !== null ? ` / #${padTileIdx(b.backupTile)} (${formatMoney(b.backupBid)})` : ''} [${trStatus(b.status)}]`),
    ...priv.ownConstructionOrders
      .filter((o) => o.year === pub.year)
      .map((o) => `${trBuildAct(o.action)}${o.buildingType ? ` ${getLocBuildingLabel(o.buildingType)}` : ''} · #${padTileIdx(o.tileIndex)} (${formatMoney(o.totalCost)}) [${trStatus(o.status)}]`),
    ...priv.ownCovertOrders
      .filter((o) => o.year === pub.year)
      .map((o) => `${trCovert(o.action.kind)} (${formatMoney(o.feePaid)}) [${trStatus(o.status)}]`),
    ...(priv.ownMunicipalTenderBids || [])
      .filter((b) => b.year === pub.year)
      .map((b) => `${L('w10TenderTitle', null, 'Municipal Tender')}: ${b.packageKey} (${formatMoney(b.quote)}) [${trStatus(b.status)}]`),
    ...priv.ownEscrowHolds.map((h) => `${L('hudHeld', null, 'Escrow Hold')}: ${formatMoney(h.amount)} (${trPurpose(h.purpose)})`),
  ];
  document.getElementById('private-queue-panel').innerHTML = `
    <h3>${escapeHtml(L('drawerQueueTitle', { id: view.viewerId }, `My Private Active Queue (${view.viewerId})`))}</h3>
    ${
      queueItems.length === 0
        ? `<p class="muted small">${escapeHtml(L('drawerQueueEmpty', null, 'No pending private orders or escrow holds.'))}</p>`
        : `<div class="ledger-list">${queueItems.map((it) => `<div class="ledger-row">${escapeHtml(it)}</div>`).join('')}</div>`
    }
  `;

  // Public Ledger
  const recentLedger = pub.publicLedger.slice(-80).reverse();
  const trLedgerKind = (k) => globalThis.MetropolisI18n?.translateLedgerKind?.(k) ?? k;
  const fmtLedgerDetail = (d) =>
    globalThis.MetropolisI18n?.formatLedgerDetail
      ? globalThis.MetropolisI18n.formatLedgerDetail(d)
      : Object.entries(d || {})
          .slice(0, 4)
          .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
          .join(', ');
  document.getElementById('public-ledger-panel').innerHTML = `
    <div class="card-head">
      <h3>${escapeHtml(L('drawerLedgerTitle', null, 'Sanitized Public Ledger'))}</h3>
      <span class="mono-tag">${escapeHtml(L('drawerLedgerEvents', { n: pub.publicLedger.length }, `${pub.publicLedger.length} events`))}</span>
    </div>
    <div class="ledger-list">
      ${recentLedger
        .map((e) => {
          const tileStr = e.tileIndex !== null ? ` · #${e.tileIndex}` : '';
          const pStr = e.playerId !== null ? ` · ${getPlayerName(pub, e.playerId)}` : '';
          const detailSummary = fmtLedgerDetail(e.detail);
          return `
            <div class="ledger-row">
              <strong>[Y${e.year}] ${escapeHtml(trLedgerKind(e.kind))}</strong>${escapeHtml(pStr)}${escapeHtml(tileStr)}
              ${detailSummary ? `<div class="muted small mono">${escapeHtml(detailSummary)}</div>` : ''}
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

// ==================== ACTION HANDLERS ====================

function nextPairOfferId(prefix, existingOffers, year, propIdx, cpIdx, proposerId, counterpartyId) {
  const seq =
    existingOffers.filter(
      (o) =>
        o.year === year &&
        o.proposerId === proposerId &&
        o.counterpartyId === counterpartyId,
    ).length + 1;
  return `${prefix}-y${year}-p${propIdx}-p${cpIdx}-${seq}`;
}

async function handleDeskAction(btn) {
  const view = appState.view;
  if (!view) return;
  const pub = view.publicState;
  const priv = view.privateState;
  const action = btn.dataset.action;

  if (action === 'draft-tile') {
    await dispatchCommand(
      { type: 'year0_draft_land', playerId: view.viewerId, tileIndex: appState.selectedTileIndex },
      L('toastDraftedTile', { tile: padTileIdx(appState.selectedTileIndex) }, `Drafted Tile #${appState.selectedTileIndex}`),
    );
    return;
  }

  if (action === 'select-role') {
    const role = btn.dataset.role;
    const roleMeta = getLocRoleMeta(role);
    await dispatchCommand(
      { type: 'year0_select_role', playerId: view.viewerId, role },
      L('toastRoleSelected', { name: roleMeta?.name ?? role }, `Selected role: ${ROLE_META[role]?.name ?? role}`),
    );
    return;
  }

  if (action === 'select-objective') {
    const objective = btn.dataset.objective;
    await dispatchCommand(
      { type: 'year0_select_objective', playerId: view.viewerId, objective },
      L('toastObjectiveSelected', null, `Locked private objective: ${OBJECTIVE_META[objective]?.name ?? objective}`),
    );
    return;
  }

  if (action === 'inspect-embezzlement') {
    await dispatchCommand(
      { type: 'inspect_embezzlement_log', playerId: view.viewerId },
      L('toastMediaInspected', null, 'Media Mogul embezzlement inspection unlocked for current term'),
    );
    return;
  }

  if (action === 'toggle-connection') {
    const targetPlayerId = btn.dataset.targetPlayer;
    const connAction = btn.dataset.connAction;
    const reqEpoch = appState.navigationEpoch;
    const reqGameId = appState.gameId;
    const reqViewerId = view.viewerId;
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(reqGameId)}/connection`,
      {
        method: 'POST',
        body: JSON.stringify({
          viewerId: reqViewerId,
          playerId: targetPlayerId,
          action: connAction,
        }),
      },
    );
    if (
      reqEpoch !== appState.navigationEpoch ||
      reqGameId !== appState.gameId ||
      reqViewerId !== appState.viewerId
    ) {
      return;
    }
    if (!data.ok) {
      showToast(data.error?.message ?? 'Connection update failed', 'error');
      return;
    }
    applyViewPayload(data.view);
    showToast(`${getPlayerName(pub, targetPlayerId)}: ${connAction}ed`, 'info');
    return;
  }

  // ---- Wave 07C: P2P Loans ----
  if (action === 'propose-p2p') {
    const counterpartyId = String(document.getElementById('p2p-counterparty')?.value ?? '').trim();
    const role = String(document.getElementById('p2p-role')?.value ?? '').trim();
    const principalRes = parseStrictInteger(document.getElementById('p2p-principal')?.value, { min: 1 });
    const rateRes = parseStrictInteger(document.getElementById('p2p-rate')?.value, { min: 0, max: 100 });
    const maturityRes = parseStrictInteger(document.getElementById('p2p-maturity')?.value, {
      min: pub.year,
      max: pub.config.years.totalYears,
    });
    const collatTileRaw = String(document.getElementById('p2p-collat-tile')?.value ?? '').trim();
    const collatSharesRaw = String(document.getElementById('p2p-collat-shares')?.value ?? '').trim();

    if (!pub.playerOrder.includes(counterpartyId) || counterpartyId === view.viewerId) {
      showToast(L('errP2PCounterparty', null, 'Select a valid counterparty for P2P loan'), 'error');
      return;
    }
    if (role !== 'lender' && role !== 'borrower') {
      showToast(L('errP2PRole', null, 'Select a valid P2P loan role'), 'error');
      return;
    }
    if (!principalRes.ok) {
      showToast(L('errP2PPrincipal', null, 'P2P principal must be a positive whole integer'), 'error');
      return;
    }
    if (!rateRes.ok) {
      showToast(L('errP2PRate', null, 'Annual interest rate must be a whole integer between 0 and 100'), 'error');
      return;
    }
    if (!maturityRes.ok) {
      showToast(
        L(
          'errP2PMaturity',
          { min: pub.year, max: pub.config.years.totalYears },
          `Maturity year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`,
        ),
        'error',
      );
      return;
    }

    const lenderId = role === 'lender' ? view.viewerId : counterpartyId;
    const borrowerId = role === 'lender' ? counterpartyId : view.viewerId;
    let pledgedCollateral = [];
    // Only an explicitly unselected collateral tile produces an unsecured loan; selecting a tile
    // requires a valid positive integer share quantity within known limits (W7-R8b).
    if (collatTileRaw !== '') {
      const tileRes = parseStrictInteger(collatTileRaw, { min: 0, max: pub.tiles.length - 1 });
      if (!tileRes.ok || pub.tiles[tileRes.value]?.kind === 'corner') {
        showToast(L('errP2PCollatTile', null, 'Selected collateral tile is invalid'), 'error');
        return;
      }
      const maxAvail = getUnrestrictedShares(pub, tileRes.value, borrowerId, priv);
      const sharesRes = parseStrictInteger(collatSharesRaw, { min: 1 });
      if (!sharesRes.ok) {
        showToast(L('errP2PCollatShares', null, 'Enter a valid positive whole share count for the selected collateral tile'), 'error');
        return;
      }
      if (sharesRes.value > maxAvail) {
        showToast(
          L(
            'errP2PCollatExceeds',
            { req: sharesRes.value.toLocaleString(), max: maxAvail.toLocaleString(), tile: padTileIdx(tileRes.value) },
            `Pledged shares (${sharesRes.value.toLocaleString()}) exceed available shares (${maxAvail.toLocaleString()}) on tile #${tileRes.value}`,
          ),
          'error',
        );
        return;
      }
      pledgedCollateral = [{ tileIndex: tileRes.value, shareAmount: sharesRes.value }];
    }

    await dispatchCommand(
      {
        type: 'propose_p2p_loan',
        proposerId: view.viewerId,
        counterpartyId,
        lenderId,
        borrowerId,
        principal: principalRes.value,
        annualInterestRatePct: rateRes.value,
        maturityYear: maturityRes.value,
        pledgedCollateral,
      },
      L('toastP2PSent', { amt: formatMoney(principalRes.value) }, `Sent P2P loan offer (${formatMoney(principalRes.value)})`),
    );
    return;
  }
  if (action === 'accept-p2p' || action === 'reject-p2p' || action === 'cancel-p2p') {
    const cmdType =
      action === 'accept-p2p'
        ? 'accept_p2p_loan'
        : action === 'reject-p2p'
          ? 'reject_p2p_loan'
          : 'cancel_p2p_loan';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastP2PUpdated', null, 'Updated P2P loan offer'),
    );
    return;
  }
  if (action === 'repay-p2p') {
    const loanId = btn.dataset.loanId;
    const input = document.querySelector(`.p2p-repay-input[data-loan-id="${CSS.escape(loanId)}"]`);
    const amountRes = parseStrictInteger(input?.value, { min: 1 });
    if (!amountRes.ok) {
      showToast(L('errP2PRepayAmt', null, 'Repayment amount must be a positive whole integer'), 'error');
      return;
    }
    const ok = await dispatchCommand(
      { type: 'repay_p2p_loan', playerId: view.viewerId, loanId, amount: amountRes.value },
      L('toastP2PRepaid', { amt: formatMoney(amountRes.value) }, `Repaid ${formatMoney(amountRes.value)} on P2P loan ${loanId}`),
    );
    if (ok) {
      delete appState.p2pRepayForm[loanId];
      renderContractsTab();
    }
    return;
  }

  // ---- Wave 07D: Priority Supply Contracts ----
  if (action === 'propose-supply') {
    const counterpartyId = String(document.getElementById('supply-counterparty')?.value ?? '').trim();
    const supTileRes = parseStrictInteger(document.getElementById('supply-factory-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const recTileRes = parseStrictInteger(document.getElementById('supply-store-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const qtyRes = parseStrictInteger(document.getElementById('supply-qty')?.value, { min: 1 });
    const priceRes = parseStrictInteger(document.getElementById('supply-price')?.value, { min: 0 });
    const penRes = parseStrictInteger(document.getElementById('supply-penalty')?.value, { min: 0 });
    const endYearRes = parseStrictInteger(document.getElementById('supply-end-year')?.value, {
      min: pub.year,
      max: pub.config.years.totalYears,
    });
    if (!pub.playerOrder.includes(counterpartyId) || counterpartyId === view.viewerId) {
      showToast(L('errSupplyCounterparty', null, 'Select a valid counterparty for supply contract'), 'error');
      return;
    }
    if (!supTileRes.ok || !recTileRes.ok) {
      showToast(L('errSupplyTiles', null, 'Select valid Factory and Store tiles for supply contract'), 'error');
      return;
    }
    if (!qtyRes.ok || !priceRes.ok || !penRes.ok) {
      showToast(L('errSupplyInts', null, 'Supply quantity, annual price, and penalty must be whole integers'), 'error');
      return;
    }
    if (!endYearRes.ok) {
      showToast(
        L('errYearRange', { min: pub.year, max: pub.config.years.totalYears }, `End year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`),
        'error',
      );
      return;
    }
    await dispatchCommand(
      {
        type: 'propose_supply_contract',
        proposerId: view.viewerId,
        counterpartyId,
        supplierTileIndex: supTileRes.value,
        recipientTileIndex: recTileRes.value,
        quantity: qtyRes.value,
        annualPrice: priceRes.value,
        shortfallPenaltyPerUnit: penRes.value,
        endYear: endYearRes.value,
      },
      L('toastSupplySent', null, 'Sent priority supply contract offer'),
    );
    return;
  }
  if (action === 'accept-supply' || action === 'reject-supply' || action === 'cancel-supply') {
    const cmdType =
      action === 'accept-supply'
        ? 'accept_supply_contract'
        : action === 'reject-supply'
          ? 'reject_supply_contract'
          : 'cancel_supply_contract';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastSupplyUpdated', null, 'Updated supply contract offer'),
    );
    return;
  }

  // ---- Wave 07D: CEO Delegation ----
  if (action === 'propose-delegation') {
    const hiredCeo = String(document.getElementById('del-hired-ceo')?.value ?? '').trim();
    const tileRes = parseStrictInteger(document.getElementById('del-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const expRes = parseStrictInteger(document.getElementById('del-expires')?.value, {
      min: pub.year,
      max: pub.config.years.totalYears,
    });
    const salRes = parseStrictInteger(document.getElementById('del-salary')?.value, { min: 0 });
    const pctRes = parseStrictInteger(document.getElementById('del-profit-pct')?.value, { min: 0, max: 100 });
    const spendRes = parseStrictInteger(document.getElementById('del-spend-limit')?.value, {
      allowEmpty: true,
      emptyDefault: null,
      min: 0,
    });
    const bonusThreshRes = parseStrictInteger(document.getElementById('del-bonus-thresh')?.value, {
      allowEmpty: true,
      emptyDefault: null,
      min: 0,
    });
    const bonusAmtRes = parseStrictInteger(document.getElementById('del-bonus-amt')?.value, {
      allowEmpty: true,
      emptyDefault: 0,
      min: 0,
    });
    const salaryPaidOnLoss = Boolean(document.getElementById('del-salary-loss')?.checked);
    if (!pub.playerOrder.includes(hiredCeo) || hiredCeo === view.viewerId) {
      showToast(L('errDelegationCeo', null, 'Select a valid hired CEO player'), 'error');
      return;
    }
    if (!tileRes.ok || !expRes.ok || !salRes.ok || !pctRes.ok || !spendRes.ok || !bonusThreshRes.ok || !bonusAmtRes.ok) {
      showToast(L('errDelegationInts', null, 'All CEO delegation amounts, years, and percentages must be valid whole integers'), 'error');
      return;
    }
    const delTile = pub.tiles[tileRes.value];
    if (!delTile || delTile.kind === 'corner' || delTile.ownerCEO !== view.viewerId) {
      showToast(L('errDelegationTile', null, 'Select a valid tile you currently control before sending a CEO delegation offer'), 'error');
      return;
    }
    if (bonusAmtRes.value > 0 && bonusThreshRes.value === null) {
      showToast(L('errDelegationBonusThresh', null, 'Bonus amount > 0 requires a valid bonus threshold P'), 'error');
      return;
    }
    await dispatchCommand(
      {
        type: 'propose_ceo_delegation',
        proposerId: view.viewerId,
        counterpartyId: hiredCeo,
        ownerId: view.viewerId,
        hiredCeo,
        tileIndex: tileRes.value,
        expiresYear: expRes.value,
        fixedSalary: salRes.value,
        profitSharePct: pctRes.value,
        bonusThresholdP: bonusThreshRes.value,
        bonusAmount: bonusAmtRes.value,
        spendLimit: spendRes.value,
        salaryPaidOnLoss,
      },
      L('toastDelegationSent', { tile: padTileIdx(tileRes.value) }, `Sent CEO delegation offer for #${tileRes.value}`),
    );
    return;
  }
  if (action === 'accept-delegation' || action === 'reject-delegation' || action === 'cancel-delegation') {
    const cmdType =
      action === 'accept-delegation'
        ? 'accept_ceo_delegation'
        : action === 'reject-delegation'
          ? 'reject_ceo_delegation'
          : 'cancel_ceo_delegation';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastDelegationUpdated', null, 'Updated CEO delegation offer'),
    );
    return;
  }
  if (action === 'terminate-delegation') {
    const tileRes = parseStrictInteger(btn.dataset.tile, { min: 0, max: pub.tiles.length - 1 });
    if (!tileRes.ok) return;
    await dispatchCommand(
      { type: 'terminate_ceo_delegation', playerId: view.viewerId, tileIndex: tileRes.value },
      L('toastDelegationTerminated', { tile: padTileIdx(tileRes.value) }, `Terminated CEO delegation on #${tileRes.value}`),
    );
    return;
  }

  // ---- Wave 07D/E: Revenue Sharing, Wagers & Political Pledges ----
  if (action === 'propose-misc-contract') {
    const kind = String(document.getElementById('misc-kind')?.value ?? '').trim();
    const counterpartyId = String(document.getElementById('misc-counterparty')?.value ?? '').trim();
    const yearRes = parseStrictInteger(document.getElementById('misc-year')?.value, {
      min: pub.year,
      max: pub.config.years.totalYears,
    });
    const paramARaw = String(document.getElementById('misc-param-a')?.value ?? '').trim();
    const paramBRaw = String(document.getElementById('misc-param-b')?.value ?? '').trim();
    const paramC = String(document.getElementById('misc-param-c')?.value ?? '').trim();
    const directionRaw = String(document.getElementById('misc-direction')?.value ?? 'true').trim();
    const targetRaw = String(document.getElementById('misc-target')?.value ?? '').trim();

    if (!pub.playerOrder.includes(counterpartyId) || counterpartyId === view.viewerId) {
      showToast(L('errMiscCounterparty', null, 'Select a valid counterparty player'), 'error');
      return;
    }
    if (!yearRes.ok) {
      showToast(
        L('errYearRange', { min: pub.year, max: pub.config.years.totalYears }, `Target year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`),
        'error',
      );
      return;
    }
    const targetYear = yearRes.value;

    if (kind === 'revenue_sharing') {
      const tileRes = parseStrictInteger(paramARaw, { min: 0, max: pub.tiles.length - 1 });
      const pctRes = parseStrictInteger(paramBRaw, { min: 1, max: 100 });
      const upfrontRes = parseStrictInteger(paramC, { allowEmpty: true, emptyDefault: 0, min: 0 });
      if (!tileRes.ok) {
        showToast(L('errRevShareTile', null, 'Enter a valid whole integer tile index for revenue sharing'), 'error');
        return;
      }
      if (!pctRes.ok) {
        showToast(L('errRevSharePct', null, 'Revenue share % must be a whole integer between 1 and 100'), 'error');
        return;
      }
      if (!upfrontRes.ok) {
        showToast(L('errRevShareUpfront', null, 'Upfront payment must be a non-negative whole integer'), 'error');
        return;
      }
      await dispatchCommand(
        {
          type: 'propose_revenue_sharing',
          proposerId: view.viewerId,
          counterpartyId,
          payerId: view.viewerId,
          recipientId: counterpartyId,
          tileIndex: tileRes.value,
          sharePct: pctRes.value,
          upfrontPayment: upfrontRes.value,
          endYear: targetYear,
        },
        L('toastRevShareSent', null, 'Sent revenue sharing offer'),
      );
      return;
    }

    if (kind === 'wager') {
      const stakeRes = parseStrictInteger(paramARaw, { min: 1 });
      if (!stakeRes.ok) {
        showToast(L('errWagerStake', null, 'Wager stake must be a positive whole integer'), 'error');
        return;
      }
      if (directionRaw !== 'true' && directionRaw !== 'false') {
        showToast(L('errWagerDirection', null, 'Select a valid wager win direction'), 'error');
        return;
      }
      const proposerWinsIfTrue = directionRaw !== 'false';
      let condition = null;
      if (paramC === 'recession_occurs') {
        condition = { kind: 'recession_occurs' };
      } else if (paramC === 'city_revenue_gte') {
        const threshRes = parseStrictInteger(paramBRaw, { min: 0 });
        if (!threshRes.ok) {
          showToast(L('errWagerThreshold', null, 'City revenue threshold must be a non-negative whole integer'), 'error');
          return;
        }
        condition = { kind: 'city_revenue_gte', threshold: threshRes.value };
      } else if (paramC === 'tile_profit_gte') {
        const tileRes = parseStrictInteger(targetRaw, { min: 0, max: pub.tiles.length - 1 });
        if (!tileRes.ok) {
          showToast(L('errWagerTileIdx', null, 'Specify a valid whole integer tile index in Condition Target for tile_profit_gte'), 'error');
          return;
        }
        const threshRes = parseStrictInteger(paramBRaw, { allowNegative: true });
        if (!threshRes.ok) {
          showToast(L('errWagerProfitThresh', null, 'Specify a valid whole integer profit threshold for tile_profit_gte'), 'error');
          return;
        }
        condition = { kind: 'tile_profit_gte', tileIndex: tileRes.value, threshold: threshRes.value };
      } else if (paramC === 'macro_state') {
        if (!['recovery', 'boom', 'overheat', 'recession'].includes(targetRaw)) {
          showToast(L('errWagerMacro', null, 'Condition Target must be recovery, boom, overheat, or recession'), 'error');
          return;
        }
        condition = { kind: 'macro_state', targetMacro: targetRaw };
      } else if (paramC === 'mayor_is') {
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast(L('errWagerPlayer', null, 'Specify a valid player ID in Condition Target for mayor_is'), 'error');
          return;
        }
        condition = { kind: 'mayor_is', playerId: targetRaw };
      } else if (paramC === 'event_is') {
        if (!Object.hasOwn(EVENT_META, targetRaw)) {
          showToast(L('errWagerEvent', null, 'Specify a valid event ID in Condition Target for event_is'), 'error');
          return;
        }
        condition = { kind: 'event_is', eventId: targetRaw };
      } else {
        // Strictly reject unsupported wager condition subtypes without sending a fallback (W7-R8).
        showToast(L('errUnsupportedSubtype', null, `Unsupported wager condition subtype "${paramC}"`), 'error');
        return;
      }
      await dispatchCommand(
        {
          type: 'propose_wager',
          proposerId: view.viewerId,
          counterpartyId,
          stake: stakeRes.value,
          targetYear,
          condition,
          proposerWinsIfTrue,
        },
        L('toastWagerSent', null, 'Sent wager offer'),
      );
      return;
    }

    if (kind === 'political_pledge') {
      const consRes = parseStrictInteger(paramARaw, { allowEmpty: true, emptyDefault: 0, min: 0 });
      const penRes = parseStrictInteger(paramBRaw, { allowEmpty: true, emptyDefault: 0, min: 0 });
      if (!consRes.ok) {
        showToast(L('errPledgeConsideration', null, 'Consideration must be a non-negative whole integer'), 'error');
        return;
      }
      if (!penRes.ok) {
        showToast(L('errPledgePenalty', null, 'Breach penalty must be a non-negative whole integer'), 'error');
        return;
      }
      if (directionRaw !== 'true' && directionRaw !== 'false') {
        showToast(L('errPledgeStance', null, 'Select a valid vote stance'), 'error');
        return;
      }
      const approve = directionRaw !== 'false';
      let commitment = null;
      if (paramC === 'not_file_covert_against') {
        // Require a visible, valid player ID target; never silently substitute the sender (W7-R8d).
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast(L('errPledgeTargetPlayer', null, 'Specify a valid player ID in Target for not_file_covert_against'), 'error');
          return;
        }
        commitment = { kind: 'not_file_covert_against', targetPlayerId: targetRaw };
      } else if (paramC === 'vote_election_for') {
        // Require a visible, valid candidate player ID; never silently substitute the sender (W7-R8d).
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast(L('errPledgeTargetPlayer', null, 'Specify a valid candidate player ID in Target for vote_election_for'), 'error');
          return;
        }
        commitment = { kind: 'vote_election_for', candidateId: targetRaw };
      } else if (paramC === 'vote_no_confidence') {
        commitment = { kind: 'vote_no_confidence', approve };
      } else if (paramC === 'vote_veto') {
        commitment = { kind: 'vote_veto', approve };
      } else if (paramC === 'vote_antitrust') {
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast(L('errPledgeTargetPlayer', null, 'Specify a valid defendant player ID in Target for vote_antitrust'), 'error');
          return;
        }
        commitment = { kind: 'vote_antitrust', defendantId: targetRaw, approve };
      } else if (paramC === 'issue_decree') {
        if (!['subsidy', 'inspection', 'stimulus', 'rate_adjustment'].includes(targetRaw)) {
          showToast(L('errPledgeTargetDecree', null, 'Specify subsidy, inspection, stimulus, or rate_adjustment in Target for issue_decree'), 'error');
          return;
        }
        commitment = { kind: 'issue_decree', decreeKind: targetRaw };
      } else {
        // Strictly reject unsupported pledge subtypes without falling back to a different commitment (W7-R8).
        showToast(L('errUnsupportedSubtype', null, `Unsupported political pledge subtype "${paramC}"`), 'error');
        return;
      }
      await dispatchCommand(
        {
          type: 'propose_political_pledge',
          proposerId: view.viewerId,
          counterpartyId,
          promisorId: counterpartyId,
          beneficiaryId: view.viewerId,
          consideration: consRes.value,
          breachPenaltyCash: penRes.value,
          targetYear,
          commitment,
        },
        L('toastPledgeSent', null, 'Sent political pledge offer'),
      );
      return;
    }

    showToast(L('errUnsupportedSubtype', null, `Unsupported agreement kind "${kind}"`), 'error');
    return;
  }
  if (action === 'accept-revshare' || action === 'reject-revshare' || action === 'cancel-revshare') {
    const cmdType =
      action === 'accept-revshare'
        ? 'accept_revenue_sharing'
        : action === 'reject-revshare'
          ? 'reject_revenue_sharing'
          : 'cancel_revenue_sharing';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastRevShareUpdated', null, 'Updated revenue sharing offer'),
    );
    return;
  }
  if (action === 'accept-wager' || action === 'reject-wager' || action === 'cancel-wager') {
    const cmdType =
      action === 'accept-wager'
        ? 'accept_wager'
        : action === 'reject-wager'
          ? 'reject_wager'
          : 'cancel_wager';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastWagerUpdated', null, 'Updated wager offer'),
    );
    return;
  }
  if (action === 'accept-pledge' || action === 'reject-pledge' || action === 'cancel-pledge') {
    const cmdType =
      action === 'accept-pledge'
        ? 'accept_political_pledge'
        : action === 'reject-pledge'
          ? 'reject_political_pledge'
          : 'cancel_political_pledge';
    await dispatchCommand(
      { type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastPledgeUpdated', null, 'Updated political pledge offer'),
    );
    return;
  }

  if (action === 'preview-sealed-bid' || action === 'submit-sealed-bid') {
    if (action === 'submit-sealed-bid' && isBidSubmitting()) return;
    const submittedTile = appState.selectedTileIndex;
    const tile = pub.tiles[submittedTile];
    const minBid = tile ? computeMinSealedBid(tile.basePrice, pub.config) : 1;
    const draft = ensureSharedBidDraft(submittedTile, minBid);
    const primaryEl = document.getElementById('input-primary-bid');
    const backupTileEl = document.getElementById('input-backup-tile');
    const backupBidEl = document.getElementById('input-backup-bid');
    if (primaryEl) draft.primaryBidRaw = String(primaryEl.value ?? '');
    if (backupTileEl) draft.backupTileRaw = String(backupTileEl.value ?? '');
    if (backupBidEl) draft.backupBidRaw = String(backupBidEl.value ?? '');

    const check = validateDrawerSealedBid(
      view,
      submittedTile,
      draft,
      Boolean(primaryEl?.validity?.badInput),
      Boolean(backupBidEl?.validity?.badInput),
    );
    if (!check.ok) {
      draft.errorMsg = check.error;
      showToast(check.error, 'error');
      updateDrawerBidLiveFeedback();
      return;
    }

    draft.errorMsg = null;
    const cmd = {
      type: 'submit_sealed_bid',
      playerId: view.viewerId,
      primaryTile: check.primaryTile,
      primaryBid: check.primaryBid,
      ...(check.backupTile !== null
        ? { backupTile: check.backupTile, backupBid: check.backupBid }
        : {}),
    };
    if (action === 'preview-sealed-bid') {
      appState.previewReturnFocusId = 'input-primary-bid';
      await runPreview(
        cmd,
        `${L('tileSubmitBid', null, 'Sealed Bid')} #${submittedTile} (${formatMoney(check.primaryBid)})`,
        {
          kind: 'sealed_bid',
          tileIndex: submittedTile,
          primaryBid: check.primaryBid,
          backupTile: check.backupTile,
          backupBid: check.backupBid,
        },
      );
      return;
    }

    const submitContextKey = appState.draftContextKey;
    const reqEpoch = appState.navigationEpoch;
    const submittedSnap = {
      primaryBidRaw: draft.primaryBidRaw,
      backupTileRaw: draft.backupTileRaw,
      backupBidRaw: draft.backupBidRaw,
    };
    const lock = beginBidSubmission({ tileIndex: submittedTile, contextKey: submitContextKey });
    if (!lock.ok) return;
    let ok = false;
    let thrownErr = null;
    try {
      ok = await dispatchCommand(
        cmd,
        L(
          'toastBidSubmitted',
          { tile: padTileIdx(submittedTile), amt: formatMoney(check.primaryBid) },
          `Submitted sealed bid on #${submittedTile}`,
        ),
      );
    } catch (err) {
      thrownErr = err;
    } finally {
      endBidSubmission(lock.token);
    }

    if (reqEpoch !== appState.navigationEpoch) return;
    if (thrownErr) {
      const liveDraft = getSharedBidDraft(submittedTile);
      if (liveDraft) liveDraft.errorMsg = L('drawerRequestFailedRetry', null, 'Request failed; draft kept for retry.');
      showToast(L('drawerRequestFailedRetry', null, 'Request failed; draft kept for retry.'), 'error');
      if (appState.view) renderTileTab();
    } else if (ok) {
      const liveDraft = getSharedBidDraft(submittedTile);
      if (
        appState.draftContextKey === submitContextKey &&
        liveDraft &&
        liveDraft.primaryBidRaw === submittedSnap.primaryBidRaw &&
        liveDraft.backupTileRaw === submittedSnap.backupTileRaw &&
        liveDraft.backupBidRaw === submittedSnap.backupBidRaw
      ) {
        deleteSharedBidDraft(submittedTile);
      }
      if (appState.sealedBidForm.tileIndex === submittedTile) {
        appState.sealedBidForm = defaultSealedBidForm();
      }
      if (appState.view) renderTileTab();
    } else if (appState.view) {
      renderTileTab();
    }
    return;
  }

  if (action === 'preview-build' || action === 'submit-build') {
    if (action === 'submit-build' && isConstructionSubmitting()) return;
    const buildAction = document.getElementById('input-build-action').value;
    const bType = document.getElementById('input-build-type').value;
    const submittedTile = appState.selectedTileIndex;
    const targetTile = pub.tiles[submittedTile];
    const effBType = buildAction === 'build' ? bType : (targetTile?.building?.type ?? bType);
    const cmd = {
      type: 'submit_construction',
      playerId: view.viewerId,
      tileIndex: submittedTile,
      action: buildAction,
      ...(buildAction === 'build' ? { buildingType: bType } : {}),
    };
    if (action === 'preview-build') {
      appState.previewReturnFocusId = 'input-build-type';
      await runPreview(cmd, `${buildAction.toUpperCase()} ${effBType} on #${submittedTile}`, {
        kind: 'build',
        tileIndex: submittedTile,
        buildAction,
        buildingType: effBType,
      });
    } else {
      const reqEpoch = appState.navigationEpoch;
      const reqGameId = appState.gameId;
      const reqViewerId = view.viewerId;
      const lock = beginConstructionSubmission({
        tileIndex: submittedTile,
        action: buildAction,
        buildingType: cmd.buildingType ?? null,
        contextKey: appState.draftContextKey,
      });
      if (!lock.ok) return;
      let thrownErr = null;
      const actLbl = globalThis.MetropolisI18n?.translateConstructionAction?.(buildAction) ?? buildAction;
      try {
        await dispatchCommand(
          cmd,
          L(
            'toastQueuedBuild',
            { action: actLbl, tile: padTileIdx(submittedTile) },
            `Queued ${buildAction} on #${submittedTile}`,
          ),
        );
      } catch (err) {
        thrownErr = err;
      } finally {
        endConstructionSubmission(lock.token);
      }
      if (
        thrownErr &&
        reqEpoch === appState.navigationEpoch &&
        reqGameId === appState.gameId &&
        reqViewerId === appState.viewerId
      ) {
        showToast(L('drawerRequestFailedRetry', null, 'Request failed; draft kept for retry.'), 'error');
      }
      if (appState.view) renderTileTab();
    }
    return;
  }

  if (action === 'vote-demolish') {
    await dispatchCommand(
      {
        type: 'vote_demolish',
        playerId: view.viewerId,
        tileIndex: appState.selectedTileIndex,
        approve: btn.dataset.approve === 'true',
      },
      L('toastVoteRecorded', null, 'Recorded demolish vote'),
    );
    return;
  }

  if (action === 'submit-liq-bid') {
    const lotId = btn.dataset.lotId;
    const tileRes = parseStrictInteger(btn.dataset.tile, { min: 0, max: pub.tiles.length - 1 });
    const input = document.querySelector(`.liq-bid-amount[data-lot-id="${CSS.escape(lotId)}"]`);
    const bidRes = parseStrictInteger(input?.value, { min: 1 });
    if (!tileRes.ok || !bidRes.ok) {
      showToast(L('errLiqBidInt', null, 'Liquidation bid must be a positive whole integer'), 'error');
      return;
    }
    const ok = await dispatchCommand(
      {
        type: 'submit_liquidation_bid',
        playerId: view.viewerId,
        tileIndex: tileRes.value,
        lotId,
        bidAmount: bidRes.value,
      },
      L('toastBidSubmitted', { tile: padTileIdx(tileRes.value), amt: formatMoney(bidRes.value) }, `Submitted liquidation bid ${formatMoney(bidRes.value)} on #${tileRes.value}`),
    );
    if (ok) {
      delete appState.liquidationBidsForm[lotId];
      renderTileTab();
    }
    return;
  }

  if (action === 'set-autofund') {
    const limitRes = parseStrictInteger(document.getElementById('input-autofund-limit')?.value, { min: 0 });
    if (!limitRes.ok) {
      showToast(L('errAutoFundInt', null, 'Auto-Fund limit must be a non-negative whole integer'), 'error');
      return;
    }
    const ok = await dispatchCommand(
      { type: 'set_auto_fund_limit', playerId: view.viewerId, limit: limitRes.value },
      L('toastAutoFundUpdated', { amt: formatMoney(limitRes.value) }, `Updated Auto-Fund Limit to ${formatMoney(limitRes.value)}`),
    );
    if (ok) {
      appState.autoFundForm.limitTouched = false;
      renderTileTab();
    }
    return;
  }

  if (action === 'submit-coapprove') {
    const orderingPlayerId = document.getElementById('input-coapprove-ceo').value;
    const tileRes = parseStrictInteger(document.getElementById('input-coapprove-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const act = document.getElementById('input-coapprove-action').value;
    const buildingType = document.getElementById('input-coapprove-type').value;
    const maxRes = parseStrictInteger(document.getElementById('input-coapprove-max')?.value, { min: 1 });
    if (!tileRes.ok || !maxRes.ok) {
      showToast(L('errCoApproveInvalid', null, 'Co-investment tile and max contribution must be valid whole integers'), 'error');
      return;
    }
    await dispatchCommand(
      {
        type: 'approve_co_investment',
        playerId: view.viewerId,
        orderingPlayerId,
        tileIndex: tileRes.value,
        action: act,
        ...(act === 'build' ? { buildingType } : {}),
        maxContribution: maxRes.value,
      },
      L('toastCoApproved', { amt: formatMoney(maxRes.value), ceo: getPlayerName(pub, orderingPlayerId) }, `Approved up to ${formatMoney(maxRes.value)} co-investment for ${orderingPlayerId}`),
    );
    return;
  }

  // ---- Direct Share Trades ----
  if (action === 'preview-propose-trade' || action === 'propose-trade') {
    const counterpartyId = String(document.getElementById('trade-counterparty')?.value ?? '').trim();
    const role = String(document.getElementById('trade-role')?.value ?? '').trim();
    const tileRes = parseStrictInteger(document.getElementById('trade-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const shareRes = parseStrictInteger(document.getElementById('trade-shares')?.value, { min: 1 });
    const priceRes = parseStrictInteger(document.getElementById('trade-price')?.value, { min: 0 });
    if (!pub.playerOrder.includes(counterpartyId) || counterpartyId === view.viewerId) {
      showToast(L('errTradeCounterparty', null, 'Select a valid counterparty for direct share trade'), 'error');
      return;
    }
    if (!tileRes.ok || !shareRes.ok || !priceRes.ok) {
      showToast(L('errTradeInvalid', null, 'Trade tile, share count, and cash price must be valid whole integers'), 'error');
      return;
    }
    const tileIndex = tileRes.value;
    const shareAmount = shareRes.value;
    const cashPrice = priceRes.value;
    const sellerId = role === 'sell' ? view.viewerId : counterpartyId;
    const buyerId = role === 'sell' ? counterpartyId : view.viewerId;
    const maxAvailableShares = getUnrestrictedShares(pub, tileIndex, sellerId, priv);
    if (maxAvailableShares <= 0) {
      showToast(L('errTradeTileUnavail', null, 'Selected tile no longer has eligible shares for this seller; select another tile'), 'error');
      return;
    }
    if (shareAmount > maxAvailableShares) {
      showToast(
        L(
          'errTradeExceedsMax',
          { req: shareAmount.toLocaleString(), max: maxAvailableShares.toLocaleString(), tile: padTileIdx(tileIndex) },
          `Requested ${shareAmount.toLocaleString()} shares exceeds ${maxAvailableShares.toLocaleString()} known free shares on #${tileIndex}; adjust quantity before sending`,
        ),
        'error',
      );
      return;
    }
    const proposeCmd = {
      type: 'propose_direct_trade',
      proposerId: view.viewerId,
      counterpartyId,
      sellerId,
      buyerId,
      tileIndex,
      shareAmount,
      cashPrice,
    };
    if (action === 'preview-propose-trade') {
      const propIdx = pub.playerOrder.indexOf(view.viewerId);
      const cpIdx = pub.playerOrder.indexOf(counterpartyId);
      const predictedId = nextPairOfferId(
        'trade',
        priv.ownDirectTradeOffers,
        pub.year,
        propIdx,
        cpIdx,
        view.viewerId,
        counterpartyId,
      );
      appState.previewReturnFocusId = 'trade-shares';
      await runPreview(
        [proposeCmd, { type: 'accept_direct_trade', playerId: counterpartyId, offerId: predictedId }],
        `Direct Trade: ${sellerId} → ${buyerId} (${shareAmount.toLocaleString()} sh on #${tileIndex} for ${formatMoney(cashPrice)})`,
        { kind: 'propose_trade', tileIndex, shareAmount, cashPrice },
      );
    } else {
      await dispatchCommand(
        proposeCmd,
        L('toastTradeSent', { name: getPlayerName(pub, counterpartyId) }, `Sent direct trade offer to ${getPlayerName(pub, counterpartyId)}`),
      );
    }
    return;
  }

  if (action === 'preview-accept-trade') {
    const offerId = btn.dataset.offerId;
    appState.previewReturnFocusId = null;
    await runPreview(
      { type: 'accept_direct_trade', playerId: view.viewerId, offerId },
      `${L('tilePreviewBtn', null, 'Accept Direct Trade')} (${offerId})`,
      { kind: 'accept_trade', offerId },
    );
    return;
  }
  if (action === 'accept-trade') {
    await dispatchCommand(
      { type: 'accept_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastTradeDone', null, 'Direct trade executed!'),
    );
    return;
  }
  if (action === 'reject-trade') {
    await dispatchCommand(
      { type: 'reject_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastTradeRejected', null, 'Direct trade rejected'),
    );
    return;
  }
  if (action === 'cancel-trade') {
    await dispatchCommand(
      { type: 'cancel_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastTradeCancelled', null, 'Direct trade cancelled'),
    );
    return;
  }

  // ---- Conditional Construction Contracts ----
  if (action === 'preview-propose-contract' || action === 'propose-contract') {
    const counterpartyId = String(document.getElementById('contract-counterparty')?.value ?? '').trim();
    const role = String(document.getElementById('contract-role')?.value ?? '').trim();
    const tileRes = parseStrictInteger(document.getElementById('contract-tile')?.value, {
      min: 0,
      max: pub.tiles.length - 1,
    });
    const funderRes = parseStrictInteger(document.getElementById('contract-funder-amount')?.value, {
      min: 1,
    });
    if (!pub.playerOrder.includes(counterpartyId) || counterpartyId === view.viewerId) {
      showToast(L('errContractCounterparty', null, 'Select a valid counterparty for conditional construction'), 'error');
      return;
    }
    if (!tileRes.ok || !funderRes.ok) {
      showToast(L('errContractInvalid', null, 'Contract tile and funder contribution must be valid whole integers'), 'error');
      return;
    }
    const tileIndex = tileRes.value;
    const tile = pub.tiles[tileIndex];
    const builderPlayerId = role === 'builder' ? view.viewerId : counterpartyId;
    const funderPlayerId = role === 'builder' ? counterpartyId : view.viewerId;
    if (
      !tile ||
      tile.kind !== 'buildable' ||
      tile.actingCEO !== builderPlayerId ||
      tile.acquiredYear === null ||
      tile.acquiredYear >= pub.year ||
      tile.constructionActionYear === pub.year
    ) {
      showToast(L('errContractTileUnavail', null, 'Selected tile is no longer eligible for this builder; select another tile'), 'error');
      return;
    }
    const buildAct = tile.building ? 'upgrade' : 'build';
    const buildingType = tile.building
      ? tile.building.type
      : document.getElementById('contract-building-type').value;
    const funderContribution = funderRes.value;
    const bCfg = pub.config.buildings[buildingType];
    let listCost = 0;
    if (bCfg) {
      if (tile.building === null) {
        listCost = bCfg.listPrices[0];
      } else if (tile.building.level < bCfg.maxLevel) {
        listCost = bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1];
      }
    }
    const effectiveTotalCost =
      listCost > 0 ? computeEffectiveBuildCost(pub, listCost, buildingType, builderPlayerId) : 0;
    if (effectiveTotalCost <= 0 || funderContribution > effectiveTotalCost) {
      showToast(
        L(
          'errContractExceedsCost',
          { amt: formatMoney(funderContribution), cost: formatMoney(effectiveTotalCost) },
          `Funder contribution (${formatMoney(funderContribution)}) exceeds effective project cost (${formatMoney(effectiveTotalCost)}); reduce contribution before sending`,
        ),
        'error',
      );
      return;
    }
    const proposeCmd = {
      type: 'propose_conditional_construction',
      proposerId: view.viewerId,
      counterpartyId,
      builderPlayerId,
      funderPlayerId,
      tileIndex,
      action: buildAct,
      ...(buildAct === 'build' ? { buildingType } : {}),
      funderContribution,
    };
    if (action === 'preview-propose-contract') {
      const propIdx = pub.playerOrder.indexOf(view.viewerId);
      const cpIdx = pub.playerOrder.indexOf(counterpartyId);
      const predictedId = nextPairOfferId(
        'buildcontract',
        priv.ownConditionalConstructionOffers,
        pub.year,
        propIdx,
        cpIdx,
        view.viewerId,
        counterpartyId,
      );
      appState.previewReturnFocusId = 'contract-funder-amount';
      await runPreview(
        [
          proposeCmd,
          { type: 'accept_conditional_construction', playerId: counterpartyId, offerId: predictedId },
        ],
        `Conditional Construction: ${buildAct.toUpperCase()} ${buildingType} on #${tileIndex} (Funder ${funderPlayerId} pays ${formatMoney(funderContribution)})`,
        { kind: 'propose_contract', tileIndex, buildAction: buildAct, buildingType, funderContribution },
      );
    } else {
      await dispatchCommand(
        proposeCmd,
        L('toastContractSent', { name: getPlayerName(pub, counterpartyId) }, `Sent conditional construction offer to ${getPlayerName(pub, counterpartyId)}`),
      );
    }
    return;
  }

  if (action === 'preview-accept-contract') {
    const offerId = btn.dataset.offerId;
    appState.previewReturnFocusId = null;
    await runPreview(
      { type: 'accept_conditional_construction', playerId: view.viewerId, offerId },
      `${L('tilePreviewBtn', null, 'Sign Conditional Construction')} (${offerId})`,
      { kind: 'accept_contract', offerId },
    );
    return;
  }
  if (action === 'accept-contract') {
    await dispatchCommand(
      { type: 'accept_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastContractSigned', null, 'Conditional construction contract signed & locked through Step 2!'),
    );
    return;
  }
  if (action === 'reject-contract') {
    await dispatchCommand(
      { type: 'reject_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastContractRejected', null, 'Conditional construction offer rejected'),
    );
    return;
  }
  if (action === 'cancel-contract') {
    await dispatchCommand(
      { type: 'cancel_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      L('toastContractCancelled', null, 'Conditional construction offer cancelled'),
    );
    return;
  }

  // ---- Chat ----
  if (action === 'send-chat') {
    const input = document.getElementById('chat-input');
    const text = String(input?.value ?? '').trim();
    if (!text) return;
    const rawRecipient = String(document.getElementById('chat-recipient')?.value ?? '').trim();
    if (rawRecipient === '__invalid__') {
      showToast(L('errChatRecipient', null, 'Select Public Table or a valid player recipient before sending'), 'error');
      return;
    }
    const recipientId = rawRecipient || null;
    const reqEpoch = appState.navigationEpoch;
    const reqGameId = appState.gameId;
    const reqViewerId = view.viewerId;
    const submittedDraftSeq = appState.chatForm.draftSeq;
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(reqGameId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: reqViewerId, text, recipientId }),
      },
    );
    if (
      reqEpoch !== appState.navigationEpoch ||
      reqGameId !== appState.gameId ||
      reqViewerId !== appState.viewerId
    ) {
      return;
    }
    if (!data.ok) {
      showToast(data.error?.message ?? 'Chat error', 'error');
      return;
    }
    // W8-R1f: Clear only the submitted draft; never wipe newer unsent edits typed while /chat was in flight.
    const currentDraftText = String(appState.chatForm.text ?? '').trim();
    const currentDraftRecip = String(appState.chatForm.recipientId ?? '').trim();
    const draftUnchanged =
      appState.chatForm.draftSeq === submittedDraftSeq &&
      (currentDraftText === '' || currentDraftText === text) &&
      currentDraftRecip === rawRecipient;
    if (draftUnchanged) {
      appState.chatForm.text = '';
    }
    const applied = applyViewPayload(data.view);
    if (!applied && draftUnchanged) {
      renderContractsTab();
    }
    const logScroll = document.getElementById('chat-log-scroll');
    if (logScroll) logScroll.scrollTop = logScroll.scrollHeight;
    return;
  }

  // ---- Banking & Insurance ----
  if (action === 'bank-borrow' || action === 'bank-repay') {
    const amountRes = parseStrictInteger(document.getElementById('bank-amount')?.value, { min: 1 });
    if (!amountRes.ok) {
      showToast(L('errBankAmtInt', null, 'Bank transaction amount must be a positive whole integer'), 'error');
      return;
    }
    await dispatchCommand(
      { type: action === 'bank-borrow' ? 'bank_borrow' : 'bank_repay', playerId: view.viewerId, amount: amountRes.value },
      action === 'bank-borrow'
        ? L('toastBankBorrowed', { amt: formatMoney(amountRes.value) }, `Borrowed ${formatMoney(amountRes.value)}`)
        : L('toastBankRepaid', { amt: formatMoney(amountRes.value) }, `Repaid ${formatMoney(amountRes.value)}`),
    );
    return;
  }
  if (action === 'buy-insurance') {
    await dispatchCommand(
      { type: 'buy_insurance', playerId: view.viewerId },
      L('toastInsuranceBought', null, 'Purchased recession insurance policy'),
    );
    return;
  }

  // ---- Wave 10: Municipal Service Tenders & Election Tier Pills & Negotiation Suggestion ----
  if (action === 'submit-municipal-tender') {
    if (appState.tenderSubmitting) return;
    const tc = view.decisionClarity?.tenders;
    if (!tc || !tc.enabled || tc.status !== 'active') return;
    const pkgKey = String(document.getElementById('tender-package')?.value ?? appState.tenderForm.packageKey ?? '').trim();
    const quoteRes = parseStrictInteger(document.getElementById('tender-quote')?.value ?? appState.tenderForm.quote, {
      min: tc.minQuote,
      max: tc.ceiling,
    });
    if (!pkgKey || !quoteRes.ok) {
      showToast(L('w10TenderQuoteLabel', { ceil: tc.ceiling }, `Enter a valid whole integer quote between $${tc.minQuote} and $${tc.ceiling}`), 'error');
      return;
    }
    const reqEpoch = appState.navigationEpoch;
    const reqSeq = (appState.tenderSubmitSeq += 1);
    appState.tenderSubmitting = true;
    renderMunicipalTendersCard(view);
    let ok = false;
    try {
      ok = await dispatchCommand(
        {
          type: 'submit_municipal_tender',
          playerId: view.viewerId,
          packageKey: pkgKey,
          quote: quoteRes.value,
        },
        L('w10TenderPrivateReceipt', { y: pub.year, key: pkgKey, quote: formatMoney(quoteRes.value), status: 'pending' }, `Submitted sealed tender quote ${formatMoney(quoteRes.value)} on package ${pkgKey}`),
      );
    } finally {
      if (reqSeq === appState.tenderSubmitSeq) {
        appState.tenderSubmitting = false;
      }
    }
    if (reqEpoch === appState.navigationEpoch) {
      if (ok) {
        appState.tenderForm = defaultTenderForm();
      }
      if (appState.view) renderMunicipalTendersCard(appState.view);
    }
    return;
  }

  if (action === 'set-election-spend') {
    const val = String(btn.dataset.spend ?? '0');
    appState.electionForm.campaignSpend = val;
    const inp = document.getElementById('election-spend');
    if (inp) inp.value = val;
    updateElectionClarityLive();
    return;
  }

  if (action === 'apply-negotiation-suggestion') {
    const sug = view.decisionClarity?.negotiationSuggestion;
    if (!sug || !sug.draft) return;
    const d = sug.draft;
    if (sug.kind === 'supply_contract') {
      appState.supplyForm = {
        ...appState.supplyForm,
        counterpartyId: String(d.counterpartyId ?? ''),
        supplierTileIndex: String(d.supplierTileIndex ?? ''),
        supplierTileCleared: false,
        recipientTileIndex: String(d.recipientTileIndex ?? ''),
        recipientTileCleared: false,
        quantity: String(d.quantity ?? '2'),
        annualPrice: String(d.annualPrice ?? '80'),
        shortfallPenalty: String(d.shortfallPenaltyPerUnit ?? '15'),
        endYear: String(d.endYear ?? sug.termEndYear),
      };
      renderContractsTab();
      const el = document.getElementById('supply-factory-tile')?.closest?.('details');
      if (el) el.open = true;
    } else if (sug.kind === 'conditional_construction') {
      appState.contractForm = {
        ...appState.contractForm,
        counterpartyId: String(d.counterpartyId ?? ''),
        role: d.builderPlayerId === view.viewerId ? 'builder' : 'funder',
        builderId: String(d.builderPlayerId ?? view.viewerId),
        tileIndex: typeof d.tileIndex === 'number' ? d.tileIndex : null,
        tileCleared: false,
        action: d.action === 'upgrade' ? 'upgrade' : 'build',
        buildingType: String(d.buildingType ?? 'C'),
        funderContribution: Number(d.funderContribution ?? 100),
      };
      renderContractsTab();
    } else if (sug.kind === 'p2p_loan') {
      appState.p2pForm = {
        ...appState.p2pForm,
        counterpartyId: String(d.counterpartyId ?? ''),
        role: d.lenderId === view.viewerId ? 'lender' : 'borrower',
        borrowerId: String(d.borrowerId ?? ''),
        principal: String(d.principal ?? '300'),
        ratePct: String(d.annualInterestRatePct ?? '10'),
        maturityYear: String(d.maturityYear ?? sug.termEndYear),
        collateralTileIndex: d.collateralTileIndex !== undefined ? String(d.collateralTileIndex) : '',
        collateralBoundKey: `${String(d.borrowerId ?? '')}:${d.collateralTileIndex !== undefined ? String(d.collateralTileIndex) : ''}`,
        collateralShares: String(d.collateralShares ?? '2500'),
        collateralSharesTouched: true,
      };
      renderContractsTab();
    }
    return;
  }

  // ---- Politics & Covert ----
  if (action === 'submit-election-ballot') {
    const candidateId = String(document.getElementById('election-candidate')?.value ?? '').trim();
    if (!pub.playerOrder.includes(candidateId)) {
      showToast(L('errElectionCandidate', null, 'Select a valid eligible candidate before casting your ballot'), 'error');
      return;
    }
    const spendRes = parseStrictInteger(document.getElementById('election-spend')?.value, {
      allowEmpty: true,
      emptyDefault: 0,
      min: 0,
    });
    if (!spendRes.ok) {
      showToast(L('errElectionSpend', null, 'Campaign spend must be a non-negative whole integer'), 'error');
      return;
    }
    await dispatchCommand(
      { type: 'submit_election_bid', playerId: view.viewerId, candidateId, campaignSpend: spendRes.value },
      L('toastBallotSubmitted', null, 'Submitted secret election ballot'),
    );
    return;
  }

  if (action === 'issue-decree') {
    const kind = String(document.getElementById('decree-kind')?.value ?? '').trim();
    const targetVal = String(document.getElementById('decree-target')?.value ?? '').trim();
    let decree;
    if (kind === 'subsidy' || kind === 'inspection') {
      if (!['Q1', 'Q2', 'Q3', 'Q4', 'R', 'I', 'C', 'P'].includes(targetVal)) {
        showToast(L('errDecreeTarget', null, 'Select a valid district (Q1–Q4) or building type (R/I/C/P) target for this decree'), 'error');
        return;
      }
      const targetType = ['Q1', 'Q2', 'Q3', 'Q4'].includes(targetVal) ? 'district' : 'building';
      decree = { kind, targetType, target: targetVal };
    } else if (kind === 'stimulus' || kind === 'embezzlement') {
      const amtRes = parseStrictInteger(document.getElementById('decree-amount')?.value, { min: 1 });
      if (!amtRes.ok) {
        showToast(L('errDecreeAmount', null, 'Decree amount must be a positive whole integer'), 'error');
        return;
      }
      decree = { kind, amount: amtRes.value };
    } else if (kind === 'rate_adjustment') {
      if (targetVal !== '2' && targetVal !== '-2') {
        showToast(L('errDecreeRateDir', null, 'Select +2pp or -2pp as the target for a rate adjustment decree'), 'error');
        return;
      }
      decree = { kind: 'rate_adjustment', deltaPct: targetVal === '-2' ? -2 : 2 };
    } else {
      showToast(L('errUnsupportedSubtype', null, `Unsupported decree kind "${kind}"`), 'error');
      return;
    }
    const decLbl = globalThis.MetropolisI18n?.translateDecreeKind?.(kind) ?? kind;
    await dispatchCommand(
      { type: 'issue_mayor_decree', playerId: view.viewerId, decree },
      L('toastDecreeIssued', { kind: decLbl }, `Issued ${kind} decree`),
    );
    return;
  }

  if (action === 'vote-veto') {
    await dispatchCommand(
      {
        type: 'vote_veto',
        playerId: view.viewerId,
        decreeId: btn.dataset.decreeId,
        approve: btn.dataset.approve === 'true',
      },
      L('toastVoteRecorded', null, 'Recorded veto vote'),
    );
    return;
  }

  if (action === 'vote-no-confidence') {
    await dispatchCommand(
      {
        type: 'vote_no_confidence',
        playerId: view.viewerId,
        approve: btn.dataset.approve === 'true',
      },
      L('toastVoteRecorded', null, 'Recorded no-confidence vote'),
    );
    return;
  }

  if (action === 'vote-antitrust') {
    await dispatchCommand(
      {
        type: 'vote_antitrust',
        playerId: view.viewerId,
        defendantId: btn.dataset.defendant,
        approve: btn.dataset.approve === 'true',
      },
      L('toastVoteRecorded', null, `Recorded antitrust vote on ${btn.dataset.defendant}`),
    );
    return;
  }

  if (action === 'submit-covert') {
    const kind = String(document.getElementById('covert-kind')?.value ?? '').trim();
    const targetVal = String(document.getElementById('covert-target')?.value ?? '').trim();
    let covertAction;
    if (kind === 'security' || kind === 'strike') {
      const tileRes = parseStrictInteger(targetVal, { min: 0, max: pub.tiles.length - 1 });
      if (!tileRes.ok) {
        showToast(L('errCovertTargetTile', null, 'Select a valid tile target before submitting this covert action'), 'error');
        return;
      }
      covertAction = { kind, tileIndex: tileRes.value };
    } else if (kind === 'antitrust') {
      const defendantId = targetVal.startsWith('player:') ? targetVal.slice(7) : '';
      if (!pub.playerOrder.includes(defendantId) || defendantId === view.viewerId) {
        showToast(L('errCovertTargetPlayer', null, 'Select a valid player defendant before filing antitrust'), 'error');
        return;
      }
      covertAction = { kind: 'antitrust', defendantId };
    } else if (kind === 'audit' || kind === 'no_confidence') {
      covertAction = { kind };
    } else {
      showToast(`Unsupported covert action "${kind}"`, 'error');
      return;
    }
    const covLbl = globalThis.MetropolisI18n?.translateCovertKind?.(kind) ?? kind;
    await dispatchCommand(
      { type: 'submit_covert_action', playerId: view.viewerId, action: covertAction },
      L('toastCovertSubmitted', { kind: covLbl }, `Submitted covert ${kind} order`),
    );
  }
}

// ==================== GLOBAL EVENT WIRING ====================

function wireEvents() {
  // Setup seat count pills
  document.querySelectorAll('.pill[data-seat-count]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.setupSeatCount = Number.parseInt(btn.dataset.seatCount, 10);
      document
        .querySelectorAll('.pill[data-seat-count]')
        .forEach((b) => b.classList.toggle('active', b === btn));
      renderSetupRoster();
    });
  });

  // Setup seat roster edits
  document.getElementById('setup-seat-roster').addEventListener('input', (e) => {
    const idx = Number.parseInt(e.target.dataset.idx, 10);
    if (Number.isNaN(idx)) return;
    if (e.target.classList.contains('setup-seat-name')) {
      appState.setupSeats[idx].name = e.target.value;
    }
  });
  document.getElementById('setup-seat-roster').addEventListener('change', (e) => {
    const idx = Number.parseInt(e.target.dataset.idx, 10);
    if (Number.isNaN(idx)) return;
    if (e.target.classList.contains('setup-seat-kind')) {
      appState.setupSeats[idx].kind = e.target.value;
      renderSetupRoster();
    } else if (e.target.classList.contains('setup-seat-strategy')) {
      appState.setupSeats[idx].botStrategy = e.target.value;
    }
  });

  document.getElementById('setup-seat-roster').addEventListener('click', (e) => {
    const avBtn = e.target.closest?.('.btn-lobby-avatar');
    if (!avBtn) return;
    const idx = Number.parseInt(avBtn.dataset.idx, 10);
    if (!Number.isNaN(idx)) {
      globalThis.MetropolisUI?.openAvatarModal?.({ lobbyIdx: idx });
    }
  });

  document.getElementById('setup-session-mode')?.addEventListener('change', () => {
    renderSetupRoster();
  });

  document.getElementById('btn-create-game').addEventListener('click', createNewGameFromSetup);
  document.getElementById('btn-refresh-sessions').addEventListener('click', refreshActiveSessionsList);
  document.getElementById('btn-join-room')?.addEventListener('click', () =>
    joinMultiplayerRoom(
      document.getElementById('join-room-code')?.value ?? '',
      document.getElementById('join-player-name')?.value ?? '',
    ),
  );
  document.getElementById('btn-rejoin-room')?.addEventListener('click', () =>
    rejoinMultiplayerRoom(
      document.getElementById('join-room-code')?.value ?? '',
      document.getElementById('rejoin-seat-token')?.value ?? '',
    ),
  );
  document.getElementById('btn-copy-seat-token')?.addEventListener('click', async () => {
    if (!appState.seatToken) return;
    try {
      await navigator.clipboard.writeText(appState.seatToken);
      showToast(L('toastTokenCopied', null, 'Copied your private seat reconnect token to clipboard'), 'success');
    } catch {
      showToast(
        L('toastTokenCopyUnavailable', null, 'Clipboard access unavailable — grant clipboard permission to copy your seat token'),
        'info',
      );
    }
  });

  document.getElementById('active-sessions-list').addEventListener('click', async (e) => {
    const mpBtn = e.target.closest('.btn-join-mp-room');
    if (mpBtn && mpBtn.dataset?.roomCode) {
      await joinMultiplayerRoom(
        mpBtn.dataset.roomCode,
        document.getElementById('join-player-name')?.value ?? '',
      );
      return;
    }
    const btn = e.target.closest('.btn-join-session');
    if (!btn) return;
    // W8-R6a: Ignore competing hotseat Open clicks while multiplayer Join/Reconnect/Create is in flight.
    if (appState.admissionInFlight) return;
    const gameId = btn.dataset.gameId;
    const sessionMeta = appState.activeSessionsCache.find((g) => g.gameId === gameId);
    const selectEl = document.querySelector(`.session-seat-select[data-game-id="${CSS.escape(gameId)}"]`);
    const chosenId =
      selectEl?.value ||
      sessionMeta?.seats.find((s) => s.kind === 'human')?.id ||
      sessionMeta?.seats[0]?.id ||
      'p1';
    const chosenSeat = sessionMeta?.seats.find((s) => s.id === chosenId);
    appState.seatToken = null;
    appState.sessionMode = 'hotseat';
    appState.roomCode = null;
    await openSeatWithPrivacyCheck({
      gameId,
      viewerId: chosenId,
      viewerName: chosenSeat?.name ?? chosenId,
      hotseatPrivacy: sessionMeta ? sessionMeta.hotseatPrivacy : true,
      phase: sessionMeta?.phase ?? 'phase2_negotiation',
      seatKind: chosenSeat?.kind ?? 'human',
    });
  });

  // Back to lobby (bumps epoch and clears all unsent drafts, toasts, SSE stream, seat token, and private DOM — W6-R2/R2b/R2c/R2d/R2f)
  document.getElementById('btn-back-lobby').addEventListener('click', () => {
    bumpNavigationEpoch();
    resetCurtainState();
    appState.gameId = null;
    appState.roomCode = null;
    appState.sessionMode = 'hotseat';
    appState.seatToken = null;
    appState.viewerId = null;
    resetDraftForms();
    clearPrivateDeskDom();
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('game-view').classList.add('hidden');
    document.getElementById('setup-view').classList.remove('hidden');
    refreshActiveSessionsList();
  });

  // Board tile clicks
  document.getElementById('board-ring').addEventListener('click', (e) => {
    const tileBtn = e.target.closest('.tile-cell');
    if (!tileBtn) return;
    const nextIdx = Number.parseInt(tileBtn.dataset.tileIndex, 10);
    if (nextIdx !== appState.selectedTileIndex) {
      appState.selectedTileIndex = nextIdx;
      invalidateDrawerPreview();
    }
    renderBoardRing();
    renderTileTab();
  });

  // Desk tab switcher
  document.querySelector('.desk-tabs').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.desk-tab');
    if (!tabBtn) return;
    const nextTab = tabBtn.dataset.tab;
    if (nextTab !== appState.activeTab) {
      appState.activeTab = nextTab;
      invalidateDrawerPreview();
    }
    document
      .querySelectorAll('.desk-tab')
      .forEach((b) => b.classList.toggle('active', b === tabBtn));
    document
      .querySelectorAll('.tab-pane')
      .forEach((p) => p.classList.toggle('active', p.id === `tab-${appState.activeTab}`));
  });

  // Viewer seat switcher (disabled in multiplayer; hotseat uses Privacy Curtain & full DOM/draft clearing — W6-R2/R2b)
  document.getElementById('seat-switcher').addEventListener('click', async (e) => {
    const btn = e.target.closest('button.seat-btn[data-switch-viewer]');
    if (!btn || !appState.view || appState.view.mode === 'multiplayer') return;
    const nextViewer = btn.dataset.switchViewer;
    if (!nextViewer || nextViewer === appState.viewerId) return;
    const targetSeat = appState.view.seats.find((s) => s.id === nextViewer);
    await openSeatWithPrivacyCheck({
      gameId: appState.gameId,
      viewerId: nextViewer,
      viewerName: targetSeat?.name ?? nextViewer,
      hotseatPrivacy: appState.view.hotseatPrivacy,
      phase: appState.view.publicState.phase,
      seatKind: targetSeat?.kind ?? 'human',
    });
  });

  document.getElementById('btn-reveal-curtain').addEventListener('click', async () => {
    // Treat repeated Reveal clicks for the same pending load as one choice so the active fetch is never dropped (W6-R2e).
    if (appState.revealInFlight || !appState.curtainPendingViewer) return;
    const pendingGameId = appState.curtainPendingGameId ?? appState.gameId;
    const pendingViewer = appState.curtainPendingViewer;
    if (!pendingGameId || !pendingViewer) return;

    const revealBtn = document.getElementById('btn-reveal-curtain');
    appState.revealInFlight = true;
    if (revealBtn) revealBtn.disabled = true;
    const revealEpoch = bumpNavigationEpoch();
    resetDraftForms();
    appState.gameId = pendingGameId;
    appState.viewerId = pendingViewer;
    appState.curtainPendingGameId = null;
    appState.curtainPendingViewer = null;

    let revealed = false;
    try {
      // Keep the opaque curtain covering the viewport until the new viewer payload finishes loading!
      const loaded = await refreshCurrentView(revealEpoch);
      // If user clicked Back to Lobby or switched again while loading, discard this cancelled reveal (W6-R2d).
      if (revealEpoch !== appState.navigationEpoch) {
        return;
      }
      if (loaded) {
        revealed = true;
        document.getElementById('setup-view').classList.add('hidden');
        document.getElementById('game-view').classList.remove('hidden');
        document.getElementById('privacy-curtain').classList.add('hidden');
        globalThis.MetropolisUI?.onEnterGameView?.();
      }
    } finally {
      if (revealEpoch === appState.navigationEpoch) {
        appState.revealInFlight = false;
        if (revealBtn) revealBtn.disabled = false;
        if (!revealed) {
          appState.curtainPendingGameId = pendingGameId;
          appState.curtainPendingViewer = pendingViewer;
        }
      }
    }
  });

  document.getElementById('btn-cancel-curtain').addEventListener('click', () => {
    bumpNavigationEpoch();
    resetCurtainState();
    appState.gameId = null;
    appState.roomCode = null;
    appState.sessionMode = 'hotseat';
    appState.seatToken = null;
    appState.viewerId = null;
    resetDraftForms();
    clearPrivateDeskDom();
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('game-view').classList.add('hidden');
    document.getElementById('setup-view').classList.remove('hidden');
    refreshActiveSessionsList();
  });

  // HUD controls
  document.getElementById('btn-toggle-pause').addEventListener('click', async () => {
    if (!appState.gameId) return;
    const reqEpoch = appState.navigationEpoch;
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(appState.gameId)}/toggle-pause`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: appState.viewerId }),
      },
    );
    if (reqEpoch !== appState.navigationEpoch) return;
    if (data.ok) applyViewPayload(data.view);
  });

  document.getElementById('btn-toggle-ready').addEventListener('click', async () => {
    if (!appState.view) return;
    const reqEpoch = appState.navigationEpoch;
    const seat = appState.view.seats.find((s) => s.id === appState.viewerId);
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(appState.gameId)}/ready`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: appState.viewerId, ready: !seat?.ready }),
      },
    );
    if (reqEpoch !== appState.navigationEpoch) return;
    if (data.ok) {
      applyViewPayload(data.view);
      if (data.allHumansReady) {
        showToast(
          globalThis.MetropolisI18n
            ? globalThis.MetropolisI18n.t('toastAllReady')
            : 'All human players are ready — click Advance to proceed!',
          'success',
        );
      }
    }
  });

  document.getElementById('btn-step-bots').addEventListener('click', async () => {
    if (!appState.gameId) return;
    const reqEpoch = appState.navigationEpoch;
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(appState.gameId)}/step-bots`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: appState.viewerId }),
      },
    );
    if (reqEpoch !== appState.navigationEpoch) return;
    if (data.ok) {
      if (data.view) applyViewPayload(data.view);
      showToast(
        globalThis.MetropolisI18n
          ? globalThis.MetropolisI18n.t('toastBotsActed', { n: data.actionsExecuted })
          : `Bots executed ${data.actionsExecuted} action(s)`,
        'info',
      );
    }
  });

  document.getElementById('btn-advance-stage').addEventListener('click', async () => {
    if (!appState.gameId) return;
    const reqEpoch = appState.navigationEpoch;
    const { data } = await apiJson(
      `/api/games/${encodeURIComponent(appState.gameId)}/advance`,
      {
        method: 'POST',
        body: JSON.stringify({ viewerId: appState.viewerId }),
      },
    );
    if (reqEpoch !== appState.navigationEpoch) return;
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, 'Cannot advance'), 'error');
      return;
    }
    invalidateDrawerPreview();
    if (data.view) applyViewPayload(data.view);
    if (data.executedCommand === 'bot_public_motion_opened') {
      showToast(
        'Bots filed a new public motion — review & vote in Bank & Politics, then mark Ready again.',
        'info',
      );
    } else {
      showToast(
        globalThis.MetropolisI18n
          ? globalThis.MetropolisI18n.t('toastExecutedStage', { stage: stageDisplayLabel(data.stage) })
          : `Executed ${data.executedCommand} → ${stageDisplayLabel(data.stage)}`,
        'success',
      );
    }
  });

  document.getElementById('btn-clear-preview').addEventListener('click', () => {
    const returnId = appState.previewReturnFocusId;
    appState.previewReturnFocusId = null;
    invalidateDrawerPreview();
    const targetEl = returnId ? document.getElementById(returnId) : null;
    if (targetEl && typeof targetEl.focus === 'function') {
      try {
        targetEl.focus({ preventScroll: false });
      } catch {
        targetEl.focus();
      }
    }
  });

  // Delegated desk actions & form state syncing
  document.querySelector('.desk-column').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    handleDeskAction(btn);
  });

  document.querySelector('.desk-column').addEventListener('input', (e) => {
    if (e.target?.classList?.contains?.('liq-bid-amount') && e.target.dataset?.lotId) {
      appState.liquidationBidsForm[e.target.dataset.lotId] = e.target.value;
      return;
    }
    if (e.target?.classList?.contains?.('p2p-repay-input') && e.target.dataset?.loanId) {
      appState.p2pRepayForm[e.target.dataset.loanId] = e.target.value;
      return;
    }
    const id = e.target?.id;
    if (!id) return;
    syncContractFieldToState(id, e.target.value, e.target.checked);
  });

  document.querySelector('.desk-column').addEventListener('change', (e) => {
    if (e.target?.classList?.contains?.('liq-bid-amount') && e.target.dataset?.lotId) {
      appState.liquidationBidsForm[e.target.dataset.lotId] = e.target.value;
      return;
    }
    if (e.target?.classList?.contains?.('p2p-repay-input') && e.target.dataset?.loanId) {
      appState.p2pRepayForm[e.target.dataset.loanId] = e.target.value;
      return;
    }
    const id = e.target?.id;
    if (!id) return;
    syncContractFieldToState(id, e.target.value, e.target.checked);
    const rerenderIds = new Set([
      'trade-counterparty',
      'trade-role',
      'trade-tile',
      'trade-shares',
      'contract-counterparty',
      'contract-role',
      'contract-tile',
      'contract-building-type',
      'contract-funder-amount',
      'p2p-counterparty',
      'p2p-role',
      'p2p-collat-tile',
      'p2p-collat-shares',
      'supply-factory-tile',
      'supply-store-tile',
      'del-tile',
      'misc-kind',
    ]);
    if (
      rerenderIds.has(id) ||
      (id === 'misc-param-c' &&
        (appState.miscContractForm.kind === 'wager' ||
          appState.miscContractForm.kind === 'political_pledge'))
    ) {
      renderContractsTab();
    }
  });

  // Replay Export / Import Modal
  const modal = document.getElementById('replay-modal');
  const textarea = document.getElementById('replay-json-textarea');

  document.getElementById('btn-export-replay').addEventListener('click', async () => {
    if (!appState.gameId) return;
    const reqEpoch = appState.navigationEpoch;
    const reqGameId = appState.gameId;
    const reqExportSeq = (appState.replayExportSeq += 1);
    const { data } = await apiJson(`/api/games/${encodeURIComponent(reqGameId)}/replay`);
    // Discard stale export responses if the user left this table or opened/closed another modal (W6-R2f).
    if (
      reqEpoch !== appState.navigationEpoch ||
      reqGameId !== appState.gameId ||
      reqExportSeq !== appState.replayExportSeq
    ) {
      return;
    }
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, 'Replay export failed'), 'error');
      return;
    }
    appState.replayExportGameId = reqGameId;
    document.getElementById('replay-modal-title').textContent = globalThis.MetropolisI18n
      ? globalThis.MetropolisI18n.t('replayTitleExport', { id: reqGameId })
      : `Verified Replay · ${reqGameId}`;
    document.getElementById('replay-modal-meta').textContent = L(
      'drawerReplayMeta',
      {
        status: data.verified ? L('drawerVerifiedOk', null, 'VERIFIED OK') : L('drawerVerifiedMismatch', null, 'MISMATCH'),
        cmds: data.commandCount,
        ledger: data.ledgerCount,
      },
      `Deterministic round-trip: ${data.verified ? 'VERIFIED OK' : 'MISMATCH'} · ${data.commandCount} commands · ${data.ledgerCount} ledger entries`,
    );
    textarea.value = data.bundleJson;
    textarea.readOnly = true;
    document.getElementById('btn-copy-replay').classList.remove('hidden');
    document.getElementById('btn-download-replay').classList.remove('hidden');
    document.getElementById('btn-import-replay-confirm').classList.add('hidden');
    modal.classList.remove('hidden');
  });

  document.getElementById('btn-open-import').addEventListener('click', () => {
    if (appState.admissionInFlight) return;
    appState.replayExportGameId = null;
    appState.replayExportSeq += 1;
    document.getElementById('replay-modal-title').textContent = L('replayTitleImport', null, 'Import & Verify Replay JSON');
    document.getElementById('replay-modal-meta').textContent = L(
      'replayMetaImport',
      null,
      'Paste any Wave 01–09 ReplayBundle JSON to replay deterministically and open at the final state.',
    );
    textarea.value = '';
    textarea.readOnly = false;
    document.getElementById('btn-copy-replay').classList.add('hidden');
    document.getElementById('btn-download-replay').classList.add('hidden');
    document.getElementById('btn-import-replay-confirm').classList.remove('hidden');
    modal.classList.remove('hidden');
  });

  document.getElementById('btn-close-replay-modal').addEventListener('click', () => {
    appState.replayExportGameId = null;
    appState.replayExportSeq += 1;
    modal.classList.add('hidden');
  });

  document.getElementById('btn-copy-replay').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textarea.value);
      showToast(L('toastReplayCopied', null, 'Copied replay JSON to clipboard'), 'success');
    } catch {
      textarea.select();
      showToast(L('toastReplayCopyManual', null, 'Select and copy JSON manually'), 'info');
    }
  });

  document.getElementById('btn-download-replay').addEventListener('click', () => {
    if (!appState.replayExportGameId || !textarea.value) return;
    const blob = new Blob([textarea.value], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // Bind download filename strictly to the source table that produced this verified replay (W6-R2f).
    a.download = `${appState.replayExportGameId}-replay.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-import-replay-confirm').addEventListener('click', async () => {
    if (appState.admissionInFlight) return;
    const bundleJson = textarea.value.trim();
    if (!bundleJson) return;
    const importEpoch = bumpNavigationEpoch();
    const importSeq = (appState.replayExportSeq += 1);
    const { data } = await apiJson('/api/games/import-replay', {
      method: 'POST',
      body: JSON.stringify({ bundleJson }),
    });
    if (importEpoch !== appState.navigationEpoch || importSeq !== appState.replayExportSeq) return;
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, 'Invalid replay bundle'), 'error');
      return;
    }
    modal.classList.add('hidden');
    const importedView = data.view;
    const importedFirstSeat = importedView.seats.find((s) => s.id === importedView.viewerId);
    if (importedView.hotseatPrivacy && importedView.publicState.phase !== 'game_over') {
      await openSeatWithPrivacyCheck({
        gameId: importedView.gameId,
        viewerId: importedView.viewerId,
        viewerName: importedFirstSeat?.name ?? importedView.viewerId,
        hotseatPrivacy: true,
        phase: importedView.publicState.phase,
        seatKind: importedFirstSeat?.kind ?? 'human',
      });
    } else {
      resetCurtainState();
      resetDraftForms();
      clearPrivateDeskDom();
      document.getElementById('privacy-curtain').classList.add('hidden');
      document.getElementById('setup-view').classList.add('hidden');
      document.getElementById('game-view').classList.remove('hidden');
      applyViewPayload(importedView);
    }
    showToast(
      L('toastReplayImported', { id: data.imported.gameId }, `Imported & verified replay as ${data.imported.gameId}`),
      'success',
    );
  });

  // Live 1-second phase clock tick
  setInterval(updateClockDisplay, 1000);
}

async function launchQuickPracticeTable() {
  if (appState.admissionInFlight) return false;
  const payload = {
    seed: 'wave08-playtest-01',
    mode: 'hotseat',
    hotseatPrivacy: false,
    schemaVersion: '1.3.0',
    seats: [
      { id: 'p1', name: appState.setupSeats[0]?.name?.trim() || 'Alice', kind: 'human' },
      { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'adaptive' },
      { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
      { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
    ],
    rules: {
      creditCheckMode: 'both_ends',
      antitrustRevenueBasis: 'post_fee',
      antitrustIncludeHubs: true,
      ceoDelegationOnOwnerChange: 'auto_terminate',
    },
    modules: {
      insuranceEnabled: true,
      politicsEnabled: true,
      rolesEnabled: false,
      objectivesEnabled: false,
      eventsEnabled: false,
    },
  };
  appState.admissionInFlight = true;
  const reqSeq = (appState.admissionSeq += 1);
  setAdmissionControlsDisabled(true);
  clearReconnectCredentialsInput();
  const createEpoch = bumpNavigationEpoch();
  try {
    const { data } = await apiJson('/api/games', {
      method: 'POST',
      headers: { 'X-Seat-Token': '' },
      body: JSON.stringify(payload),
    });
    if (createEpoch !== appState.navigationEpoch) return false;
    if (!data.ok) {
      showToast(formatApiErrorToast(data.error, L('errCreateGameFailed', null, 'Failed to start practice table')), 'error');
      return false;
    }
    resetCurtainState();
    resetDraftForms();
    clearPrivateDeskDom();
    appState.activeTab = 'tile';
    appState.sessionMode = 'hotseat';
    appState.roomCode = null;
    appState.seatToken = null;
    document.getElementById('privacy-curtain').classList.add('hidden');
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
    applyViewPayload(data.view);
    globalThis.MetropolisUI?.onEnterGameView?.();
    return true;
  } catch {
    if (createEpoch === appState.navigationEpoch) {
      showToast(L('errLobbyNetworkRetry', null, 'Could not reach the server. Check your connection and try again.'), 'error');
    }
    return false;
  } finally {
    if (reqSeq === appState.admissionSeq) {
      appState.admissionInFlight = false;
      setAdmissionControlsDisabled(false);
    }
  }
}

// ==================== BOOT ====================
renderSetupRoster();
wireEvents();
if (globalThis.MetropolisUI) {
  globalThis.MetropolisUI.init({
    getView: () => appState.view,
    getActiveTab: () => appState.activeTab,
    setActiveTab: (tabName) => {
      if (tabName !== appState.activeTab) {
        appState.activeTab = tabName;
        invalidateDrawerPreview();
      }
      document
        .querySelectorAll('.desk-tab')
        .forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
      document
        .querySelectorAll('.tab-pane')
        .forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
    },
    setSelectedTile: (idx) => {
      if (idx !== appState.selectedTileIndex) {
        appState.selectedTileIndex = idx;
        invalidateDrawerPreview();
      }
      renderTileTab();
    },
    syncDrawerTile: (tileIdx) => {
      if (typeof tileIdx === 'number' && tileIdx >= 0 && tileIdx !== appState.selectedTileIndex) {
        appState.selectedTileIndex = tileIdx;
        invalidateDrawerPreview();
      }
      if (appState.view) renderTileTab();
    },
    invalidateDrawerPreview,
    getBidDraft: getSharedBidDraft,
    ensureBidDraft: ensureSharedBidDraft,
    deleteBidDraft: deleteSharedBidDraft,
    clearAllBidDrafts: clearAllSharedBidDrafts,
    getAllBidDrafts: () => ({ ...appState.sealedBidDrafts }),
    isBidSubmitting,
    beginBidSubmission,
    endBidSubmission,
    setBidSubmitting: (flag) => {
      if (flag) {
        beginBidSubmission({});
      } else {
        endBidSubmission(null);
      }
    },
    isBuildSubmitting: isConstructionSubmitting,
    beginBuildSubmission: beginConstructionSubmission,
    endBuildSubmission: endConstructionSubmission,
    clearSubmissionLocks,
    computeTileBook,
    dispatchCommand,
    runRawPreview: async (command) => {
      const reqGameId = appState.gameId;
      const reqViewerId = appState.viewerId;
      if (!reqGameId || !reqViewerId) return { ok: false, error: { code: 'NO_SESSION', message: 'No active game' } };
      const { data } = await apiJson(
        `/api/games/${encodeURIComponent(reqGameId)}/preview`,
        {
          method: 'POST',
          body: JSON.stringify({ viewerId: reqViewerId, command }),
        },
      );
      // W9-R3: Return raw ActionPreviewResult without emitting side-effect toasts;
      // ui-shell.js validates request sequence and context before displaying errors or results.
      if (data?.preview) {
        return data.preview;
      }
      return { ok: false, error: data?.error ?? { code: 'PREVIEW_FAILED', message: 'Preview failed' } };
    },
    onLocaleChanged: () => {
      // W9-R2 / W9-R5 / W9-R4a: Re-render localized panels without resetting unsent drafts.
      if (appState.view) {
        renderGameView();
      } else {
        renderSetupRoster();
        renderActiveSessionsList();
        refreshActiveSessionsList();
      }
    },
    renderLobbyDynamic: () => {
      if (!appState.view) {
        renderSetupRoster();
        renderActiveSessionsList();
      }
    },
    showToast,
    getClockText: () => document.getElementById('hud-clock-remaining')?.textContent || '',
    getSetupSeatCount: () => appState.setupSeatCount,
    getLobbySeatName: (idx) => appState.setupSeats[idx]?.name || `Player ${idx + 1}`,
    refreshLobbyRender: () => {
      renderSetupRoster();
      renderActiveSessionsList();
      refreshActiveSessionsList();
    },
    launchQuickPractice: launchQuickPracticeTable,
    switchHotseatViewer: async (nextViewer) => {
      if (!appState.view || appState.view.mode === 'multiplayer') return;
      const targetSeat = appState.view.seats.find((s) => s.id === nextViewer);
      await openSeatWithPrivacyCheck({
        gameId: appState.gameId,
        viewerId: nextViewer,
        viewerName: targetSeat?.name ?? nextViewer,
        hotseatPrivacy: appState.view.hotseatPrivacy,
        phase: appState.view.publicState.phase,
        seatKind: targetSeat?.kind ?? 'human',
      });
    },
    reconnectSelf: async () => {
      if (!appState.gameId || !appState.viewerId) return;
      const { data } = await apiJson(
        `/api/games/${encodeURIComponent(appState.gameId)}/connection`,
        {
          method: 'POST',
          body: JSON.stringify({
            viewerId: appState.viewerId,
            playerId: appState.viewerId,
            action: 'reconnect',
          }),
        },
      );
      if (data.ok && data.view) {
        applyViewPayload(data.view);
      } else {
        showToast(data.error?.message ?? 'Reconnect failed', 'error');
      }
    },
    saveRoomAvatar: async (targetPlayerId, avatar) => {
      if (!appState.gameId || !appState.viewerId) return { ok: false, message: 'No active game' };
      const { data } = await apiJson(
        `/api/games/${encodeURIComponent(appState.gameId)}/avatar`,
        {
          method: 'POST',
          body: JSON.stringify({
            viewerId: appState.viewerId,
            playerId: targetPlayerId,
            avatar,
          }),
        },
      );
      if (!data.ok) {
        return { ok: false, message: data.error?.message ?? 'Avatar rejected' };
      }
      if (appState.view && data.avatars) {
        appState.view.avatars = data.avatars;
        globalThis.MetropolisUI?.onPresentationUpdate?.(data.avatars);
      }
      return { ok: true };
    },
    preselectTileAction: (kind, tileIdx) => {
      appState.selectedTileIndex = tileIdx;
      if (kind === 'quick-trade') {
        appState.tradeForm.tileIndex = tileIdx;
        appState.tradeForm.tileCleared = false;
      } else if (kind === 'quick-cobuild') {
        appState.contractForm.tileIndex = tileIdx;
        appState.contractForm.tileCleared = false;
      } else if (kind === 'quick-delegate') {
        appState.delegationForm.tileIndex = String(tileIdx);
        appState.delegationForm.tileCleared = false;
      } else if (kind === 'quick-covert') {
        appState.covertForm.target = String(tileIdx);
      }
      renderGameView();
    },
  });
}
refreshActiveSessionsList();
