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
  green_architect: { name: 'Green Architect', points: 1000, desc: 'Prestige >= 350 and never hold >= 50% shares in any Industrial tile at Year 12' },
  wall_street_phantom: { name: 'Ghost of Wall Street', points: 900, desc: 'Hold 10%–40% shares in >= 7 tiles at Year 12' },
  supreme_leader: { name: 'Supreme Leader', points: 1100, desc: 'Complete a clean Mayoral term with city revenue growth >= +15%' },
  cash_fortress: { name: 'Cash Fortress', points: 900, desc: 'End Year 12 with Cash >= $3,000, Total Debt = $0, and Owner CEO of >= 4 built tiles' },
  supply_chain_network: { name: 'Supply Chain Network', points: 1000, desc: 'Hold >= 50% shares in at least one R, I, C, P, and Hub at Year 12' },
  transit_tycoon: { name: 'Transit Tycoon', points: 1000, desc: 'Owner CEO of >= 2 Hubs and >= $800 cumulative Hub revenue' },
  city_creditor: { name: 'City Creditor', points: 950, desc: 'Collect >= $250 qualifying P2P interest from >= 2 borrowers (loans >= $300)' },
  district_overlord: { name: 'District Baron', points: 1000, desc: 'Hold > 50% shares in >= 4 buildable plots in one district' },
  recession_hunter: { name: 'Recession Hunter', points: 900, desc: 'Win >= 2 liquidation lots OR collect >= 1 insurance payout' },
  guardian_of_justice: { name: 'Guardian of Justice', points: 950, desc: '1+ successful Mayor audit OR Credit 850 with >= $200 Bank interest paid' },
  professional_manager: { name: 'Professional Manager', points: 1000, desc: 'Earn >= $600 qualifying CEO delegation management fees' },
};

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
  buildForm: defaultBuildForm(),
  liquidationBidsForm: {},
  p2pRepayForm: {},
  autoFundForm: defaultAutoFundForm(),
  chatForm: defaultChatForm(),
  electionForm: defaultElectionForm(),
  decreeForm: defaultDecreeForm(),
  covertForm: defaultCovertForm(),
};

/**
 * Resets phase-scoped desk drafts when the active game moves to a new year or incompatible phase,
 * without wiping unsent drafts on unrelated same-phase live SSE updates (W8-R1).
 */
function resetPhaseTransientForms() {
  appState.bankForm = defaultBankForm();
  appState.sealedBidForm = defaultSealedBidForm();
  appState.buildForm = defaultBuildForm();
  appState.liquidationBidsForm = {};
  appState.p2pRepayForm = {};
  appState.autoFundForm = defaultAutoFundForm();
  appState.electionForm = defaultElectionForm();
  appState.decreeForm = defaultDecreeForm();
  appState.covertForm = defaultCovertForm();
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
  appState.preview = null;
  appState.previewLabel = '';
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
    const syncText = appState.sseConnected ? 'Live SSE' : 'HTTP Sync';
    roomBadge.textContent = `Room: ${appState.roomCode} · ${syncText}`;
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
    'liquidation-card',
    'autofund-card',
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
      `Pass Device to ${viewerName} (${viewerId})`;
    document.getElementById('privacy-curtain').classList.remove('hidden');
    return;
  }

  appState.gameId = gameId;
  appState.viewerId = viewerId;
  const loaded = await refreshCurrentView(epoch);
  if (loaded && epoch === appState.navigationEpoch) {
    document.getElementById('setup-view').classList.add('hidden');
    document.getElementById('game-view').classList.remove('hidden');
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
  const abs = Math.abs(num);
  const rounded = Number.isInteger(num)
    ? abs.toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return num < 0 ? `-$${rounded}` : `$${rounded}`;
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
  } else if (id === 'trade-role') {
    appState.tradeForm.role = value;
  } else if (id === 'trade-tile') {
    const parsed = parseStrictInteger(value);
    appState.tradeForm.tileIndex = parsed.ok ? parsed.value : null;
    appState.tradeForm.tileCleared = !parsed.ok;
  } else if (id === 'trade-shares') {
    const parsed = parseStrictInteger(value, { min: 1 });
    appState.tradeForm.shareAmount = parsed.ok ? parsed.value : value;
  } else if (id === 'trade-price') {
    const parsed = parseStrictInteger(value, { min: 0 });
    appState.tradeForm.cashPrice = parsed.ok ? parsed.value : value;
  } else if (id === 'contract-counterparty') {
    appState.contractForm.counterpartyId = value;
  } else if (id === 'contract-role') {
    appState.contractForm.role = value;
  } else if (id === 'contract-tile') {
    const parsed = parseStrictInteger(value);
    appState.contractForm.tileIndex = parsed.ok ? parsed.value : null;
    appState.contractForm.tileCleared = !parsed.ok;
  } else if (id === 'contract-building-type') {
    appState.contractForm.buildingType = value;
  } else if (id === 'contract-funder-amount') {
    const parsed = parseStrictInteger(value, { min: 1 });
    appState.contractForm.funderContribution = parsed.ok ? parsed.value : value;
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
  } else if (id === 'input-primary-bid') {
    appState.sealedBidForm.tileIndex = appState.selectedTileIndex;
    appState.sealedBidForm.primaryBid = value;
    appState.sealedBidForm.primaryBidTouched = true;
  } else if (id === 'input-backup-tile') {
    appState.sealedBidForm.tileIndex = appState.selectedTileIndex;
    appState.sealedBidForm.backupTile = value;
  } else if (id === 'input-backup-bid') {
    appState.sealedBidForm.tileIndex = appState.selectedTileIndex;
    appState.sealedBidForm.backupBid = value;
  } else if (id === 'input-build-action') {
    appState.buildForm.tileIndex = appState.selectedTileIndex;
    appState.buildForm.action = value;
  } else if (id === 'input-build-type') {
    appState.buildForm.tileIndex = appState.selectedTileIndex;
    appState.buildForm.buildingType = value;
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
  } else if (id === 'decree-kind') {
    appState.decreeForm.kind = value;
  } else if (id === 'decree-target') {
    appState.decreeForm.target = value;
  } else if (id === 'decree-amount') {
    appState.decreeForm.amount = value;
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
      return 'Year 0 · Land Draft';
    case 'year0_role_draft':
      return 'Year 0 · Role Draft (15s)';
    case 'year0_objective_draft':
      return 'Year 0 · Secret Objective (20s)';
    case 'phase1_election':
      return 'Phase 1 · Election';
    case 'phase1_decrees':
      return 'Phase 1 · Decrees';
    case 'phase2_veto':
      return 'Phase 2 · Veto (30s)';
    case 'phase2_liquidation':
      return 'Phase 2 · Liquidation (90s)';
    case 'phase2_negotiation':
      return 'Phase 2 · Negotiation (120s)';
    case 'phase3_complete':
      return 'Phase 3 · Settled';
    case 'game_over':
      return 'Game Over (Year 12)';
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
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4800);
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
    const code = data.error?.code ? `[${data.error.code}] ` : '';
    showToast(`${code}${data.error?.message ?? 'Command rejected'}`, 'error');
    return false;
  }
  appState.preview = null;
  appState.previewLabel = '';
  applyViewPayload(data.view);
  if (successMsg) showToast(successMsg, 'success');
  return true;
}

async function runPreview(command, label) {
  if (!appState.gameId || !appState.viewerId) return;
  const reqEpoch = appState.navigationEpoch;
  const reqGameId = appState.gameId;
  const reqViewerId = appState.viewerId;
  const { data } = await apiJson(
    `/api/games/${encodeURIComponent(reqGameId)}/preview`,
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
    return;
  }
  if (!data.ok || !data.preview?.ok) {
    const err = data.preview?.error ?? data.error;
    showToast(`Preview failed [${err?.code ?? 'ERROR'}]: ${err?.message ?? 'Invalid action'}`, 'error');
    return;
  }
  appState.preview = data.preview;
  appState.previewLabel = label;
  renderPreviewPanel();
}

// ==================== SETUP VIEW RENDERING ====================

function renderSetupRoster() {
  const container = document.getElementById('setup-seat-roster');
  const count = appState.setupSeatCount;
  let html = '';
  for (let i = 0; i < count; i++) {
    const seat = appState.setupSeats[i];
    const stratDisabled = seat.kind === 'human' ? 'disabled' : '';
    const stratOptions = BOT_STRATEGIES.map(
      (s) => `<option value="${s}" ${seat.botStrategy === s ? 'selected' : ''}>${s}</option>`,
    ).join('');
    html += `
      <div class="seat-row" data-seat-idx="${i}">
        <span class="seat-id-badge">p${i + 1}</span>
        <input type="text" class="setup-seat-name" data-idx="${i}" value="${escapeHtml(seat.name)}" placeholder="Player ${i + 1}" />
        <select class="setup-seat-kind" data-idx="${i}">
          <option value="human" ${seat.kind === 'human' ? 'selected' : ''}>Human</option>
          <option value="bot" ${seat.kind === 'bot' ? 'selected' : ''}>Bot</option>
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
  document.getElementById('btn-create-game').textContent = isMp
    ? `Host ${count}-Player Multiplayer Room`
    : `Launch ${count}-Player Table`;
}

async function refreshActiveSessionsList() {
  const { data } = await apiJson('/api/games');
  const listEl = document.getElementById('active-sessions-list');
  if (!data.ok || !Array.isArray(data.games) || data.games.length === 0) {
    appState.activeSessionsCache = [];
    listEl.innerHTML = '<p class="muted">No active games yet. Configure seats and launch a table.</p>';
    return;
  }
  appState.activeSessionsCache = data.games;
  listEl.innerHTML = data.games
    .map((g) => {
      if (g.mode === 'multiplayer') {
        const openHumans = g.seats.filter((s) => s.kind === 'human' && !s.claimed);
        const roomLabel = g.roomCode ? `Room ${escapeHtml(g.roomCode)}` : escapeHtml(g.gameId);
        return `
      <div class="session-item">
        <div>
          <strong class="mono">${roomLabel}</strong>
          <span class="mono-tag">${escapeHtml(g.gameId)}</span>
          <div class="muted small">Year ${g.year} · ${escapeHtml(g.phase)} · ${g.claimedHumans}/${g.totalHumans} humans claimed</div>
        </div>
        <div class="session-join-controls">
          <button class="btn btn-primary btn-sm btn-join-mp-room" data-room-code="${escapeHtml(g.roomCode ?? g.gameId)}" data-open-count="${openHumans.length}" type="button" ${openHumans.length === 0 || appState.admissionInFlight ? 'disabled' : ''}>
            ${openHumans.length > 0 ? `Join (${openHumans.length} open)` : 'Room Full'}
          </button>
        </div>
      </div>
    `;
      }
      const selectableSeats =
        g.phase !== 'game_over' && g.seats.some((s) => s.kind === 'human')
          ? g.seats.filter((s) => s.kind === 'human')
          : g.seats;
      const seatOpts = selectableSeats
        .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.id)})</option>`)
        .join('');
      const privBadge = g.hotseatPrivacy ? ' · Privacy' : '';
      return `
      <div class="session-item">
        <div>
          <strong class="mono">${escapeHtml(g.gameId)}</strong>
          <div class="muted small">Year ${g.year} · ${escapeHtml(g.phase)} · ${g.playerCount}P${privBadge}</div>
        </div>
        <div class="session-join-controls">
          <select class="session-seat-select" data-game-id="${escapeHtml(g.gameId)}" aria-label="Select human seat">
            ${seatOpts}
          </select>
          <button class="btn btn-secondary btn-sm btn-join-session" data-game-id="${escapeHtml(g.gameId)}" type="button" ${appState.admissionInFlight ? 'disabled' : ''}>
            Open
          </button>
        </div>
      </div>
    `;
    })
    .join('');
}

async function createNewGameFromSetup() {
  if (appState.admissionInFlight) return false;
  const seats = appState.setupSeats.slice(0, appState.setupSeatCount).map((s, idx) => ({
    id: `p${idx + 1}`,
    name: s.name.trim() || `Player ${idx + 1}`,
    kind: s.kind,
    ...(s.kind === 'bot' ? { botStrategy: s.botStrategy } : {}),
  }));
  const mode =
    document.getElementById('setup-session-mode')?.value === 'multiplayer'
      ? 'multiplayer'
      : 'hotseat';
  const ceoSuccession =
    document.getElementById('setup-ceo-succession')?.value === 'preserve'
      ? 'preserve'
      : 'auto_terminate';
  const payload = {
    seed: document.getElementById('setup-seed').value.trim() || 'wave08-playtest-01',
    seats,
    mode,
    schemaVersion: '1.3.0',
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
      showToast(data.error?.message ?? 'Failed to create game', 'error');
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
    connectLiveEventStream();
    if (appState.sessionMode === 'multiplayer' && appState.roomCode) {
      showToast(
        `Hosted Room ${appState.roomCode} as ${data.created.defaultViewerId} — share the room code for others to join!`,
        'success',
      );
    } else {
      showToast(`Started ${data.created.gameId} (${seats.length} players)`, 'success');
    }
    return true;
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
    showToast('Enter a room code or game ID to join', 'error');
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
      showToast(`[${data.error?.code ?? 'ERROR'}] ${data.error?.message ?? 'Failed to join room'}`, 'error');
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
    connectLiveEventStream();
    showToast(`Joined Room ${data.joined.roomCode} as seat ${data.joined.seatId}`, 'success');
    return true;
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
  if (!roomRef || !token) {
    showToast('Both Room Code / Game ID and Seat Token are required to reconnect', 'error');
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
      showToast(`[${data.error?.code ?? 'ERROR'}] ${data.error?.message ?? 'Reconnect failed'}`, 'error');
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
    connectLiveEventStream();
    showToast(
      `Reconnected to Room ${data.rejoined.roomCode ?? data.rejoined.gameId} as ${data.rejoined.seatId}`,
      'success',
    );
    return true;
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
  document.getElementById('hud-year-phase').textContent = `Year ${pub.year} · ${stageDisplayLabel(view.clock.stage)}`;

  const macroEl = document.getElementById('hud-macro-badge');
  macroEl.textContent = pub.macroState;
  macroEl.className = `macro-pill macro-${pub.macroState}`;

  const eventEl = document.getElementById('hud-event-badge');
  if (eventEl) {
    if (pub.config.modules.eventsEnabled && pub.activeEvent && EVENT_META[pub.activeEvent]) {
      const ev = EVENT_META[pub.activeEvent];
      eventEl.textContent = `Event: ${ev.name}`;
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
    actualEl.textContent = `Mayor Actual: ${formatMoney(priv.actualCityBudget)}`;
    actualEl.classList.remove('hidden');
  } else {
    actualEl.classList.add('hidden');
  }

  // Clock
  updateClockDisplay();
  document.getElementById('btn-toggle-pause').textContent = view.clock.paused ? 'Resume' : 'Pause';

  const currentSeat = view.seats.find((s) => s.id === view.viewerId);
  const viewerPubPlayer = pub.publicPlayers[view.viewerId];
  const readyBtn = document.getElementById('btn-toggle-ready');
  const humanSeats = view.seats.filter(
    (s) => s.kind === 'human' && (pub.publicPlayers[s.id]?.connectionStatus ?? 'connected') === 'connected',
  );
  const readyHumans = humanSeats.filter((s) => s.ready).length;
  readyBtn.textContent = currentSeat?.ready
    ? `Ready ✓ (${readyHumans}/${humanSeats.length})`
    : `Ready (${readyHumans}/${humanSeats.length})`;
  readyBtn.disabled =
    !currentSeat ||
    currentSeat.kind !== 'human' ||
    (viewerPubPlayer?.connectionStatus ?? 'connected') !== 'connected' ||
    pub.phase === 'game_over';

  const advBtn = document.getElementById('btn-advance-stage');
  advBtn.textContent = advanceButtonLabel(view.clock.stage);
  advBtn.disabled = pub.phase === 'game_over';

  const hasBots =
    view.seats.some((s) => s.kind === 'bot') ||
    pub.playerOrder.some((pid) => pub.publicPlayers[pid]?.connectionStatus === 'adaptive_takeover');
  const stepBotsBtn = document.getElementById('btn-step-bots');
  stepBotsBtn.disabled = !hasBots || pub.phase === 'game_over';

  // W6-R1: Withhold full replay export until Year 12 game_over so live players cannot view seed/bids.
  const replayBtn = document.getElementById('btn-export-replay');
  const replayOpen = Boolean(view.replayAvailable && pub.phase === 'game_over');
  replayBtn.disabled = !replayOpen;
  replayBtn.textContent = replayOpen ? 'Export Replay' : 'Replay (End)';
  replayBtn.title = replayOpen
    ? 'Export and verify full Year 12 replay bundle'
    : 'Full replay export unlocks at Year 12 game_over to protect private bids and offers';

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
          ? '<span class="conn-badge conn-open">Open</span>'
          : '';
      const connTag =
        connStatus === 'disconnected'
          ? '<span class="conn-badge conn-disconnected">DC</span>'
          : connStatus === 'adaptive_takeover'
            ? '<span class="conn-badge conn-adaptive_takeover">AI</span>'
            : '';
      const roleShort =
        pub.config.modules.rolesEnabled && seatPub?.role && ROLE_META[seatPub.role]
          ? `<span class="muted small">· ${escapeHtml(ROLE_META[seatPub.role].name.split(' ')[0])}</span>`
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
  const roleChip =
    pub.config.modules.rolesEnabled && viewerPubPlayer?.role && ROLE_META[viewerPubPlayer.role]
      ? `<span class="metric-chip"><span class="k">Role</span><span class="v">${escapeHtml(ROLE_META[viewerPubPlayer.role].name)}</span></span>`
      : '';
  const p2pChip =
    p2pRecv > 0 || p2pDebt > 0
      ? `<span class="metric-chip"><span class="k">P2P +/−</span><span class="v">${formatMoney(p2pRecv)} / ${formatMoney(p2pDebt)}</span></span>`
      : '';
  privStrip.innerHTML = `
    <span class="metric-chip"><span class="k">Cash</span><span class="v v-pos">${formatMoney(priv.cash)}</span></span>
    <span class="metric-chip"><span class="k">Locked</span><span class="v">${formatMoney(priv.lockedCash)}</span></span>
    <span class="metric-chip"><span class="k">Free</span><span class="v v-pos">${formatMoney(priv.freeCash)}</span></span>
    <span class="metric-chip"><span class="k">Debt/Max</span><span class="v ${debtClass}">${formatMoney(priv.bankDebt)} / ${formatMoney(view.viewerMaxDebt)}</span></span>
    <span class="metric-chip"><span class="k">AP</span><span class="v">${priv.apRemaining}</span></span>
    <span class="metric-chip"><span class="k">NetWorth</span><span class="v">${formatMoney(nwVal)}</span></span>
    <span class="metric-chip"><span class="k">AutoFund</span><span class="v">${formatMoney(priv.autoFundLimit)}</span></span>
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
  document.getElementById('hud-clock-stage').textContent = stageDisplayLabel(clock.stage);
  document.getElementById('hud-clock-remaining').textContent =
    clock.totalDurationSeconds > 0 ? formatClock(remaining) : '--:--';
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

function renderPreviewPanel() {
  const panel = document.getElementById('preview-panel');
  const p = appState.preview;
  if (!p || !p.ok) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  document.getElementById('preview-subtitle').textContent = appState.previewLabel || 'Hypothetical Action';

  const imp = p.portfolioImpact;
  const profitDelta = rationalToNumber(imp.portfolioProfitDelta);
  const netBenefit = rationalToNumber(imp.netBenefitAfterOneTimeCost);
  const cashDelta = p.projectedCashAfterOneTimeCost - (appState.view?.privateState?.cash ?? 0);

  const ownRows =
    p.projectedOwnershipChanges.length > 0
      ? `<div class="small" style="margin-top:6px"><strong>Ownership Changes:</strong> ${p.projectedOwnershipChanges
          .map(
            (c) =>
              `#${c.tileIndex}: ${c.sharesBefore}/${c.totalSharesBefore} → ${c.sharesAfter}/${c.totalSharesAfter} (CEO: ${c.ownerCeoAfter ?? 'None'})`,
          )
          .join(' · ')}</div>`
      : '';

  const tileDeltas = (imp.perTileImpacts ?? [])
    .filter((t) => t.cashDeltaChange !== 0)
    .slice(0, 6)
    .map((t) => `#${t.tileIndex}: ${formatSignedMoney(t.cashDeltaChange)}`)
    .join(' · ');

  const cashInflowNote =
    cashDelta > 0
      ? `<div class="small muted" style="margin-top:4px">Cash inflow of <strong>${formatSignedMoney(cashDelta)}</strong> (sale proceeds or loan) is reported separately from 1-year operating profit and surrendered share Book value.</div>`
      : '';

  document.getElementById('preview-body').innerHTML = `
    <div class="preview-kpi-grid">
      <div class="kpi-box">
        <span class="label">Operating Profit Δ</span>
        <span class="val ${profitDelta >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(profitDelta)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">One-Time Outlay</span>
        <span class="val">${formatMoney(p.oneTimeCost)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">Operating Net (1 yr)</span>
        <span class="val ${netBenefit >= 0 ? 'v-pos' : 'v-neg'}">${formatSignedMoney(netBenefit)}</span>
      </div>
      <div class="kpi-box">
        <span class="label">Projected Free Cash</span>
        <span class="val">${formatMoney(p.projectedFreeCash)}</span>
      </div>
    </div>
    <div class="small muted">
      Cash Δ: <strong>${formatSignedMoney(cashDelta)}</strong> ·
      AP Left: <strong>${p.projectedApRemaining}</strong> ·
      Debt/MaxDebt: <strong>${formatMoney(p.projectedBankDebt)} / ${formatMoney(p.projectedMaxDebt)}</strong> ·
      Est. Interest: <strong>${formatMoney(p.projectedEstimatedInterest)}</strong> ·
      Est. Wealth Tax: <strong>${formatMoney(p.projectedEstimatedWealthTax)}</strong>
    </div>
    ${cashInflowNote}
    ${tileDeltas ? `<div class="small" style="margin-top:4px"><strong>Tile Profit Δ:</strong> ${escapeHtml(tileDeltas)}</div>` : ''}
    ${ownRows}
  `;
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
  const shareRows = Object.entries(tile.shares)
    .map(([pid, amt]) => {
      const unres = getUnrestrictedShares(pub, tile.index, pid, priv);
      const lockLabel = pid === priv.viewerId ? 'locked/pledged' : 'antitrust locked';
      const lockedNote = unres < amt ? ` (${(amt - unres).toLocaleString()} ${lockLabel})` : '';
      return `<div class="share-row"><span>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</span><span class="mono">${amt.toLocaleString()} (${formatPct(amt, tile.totalShares)})${lockedNote}</span></div>`;
    })
    .join('');
  const bankRow =
    tile.bankShares > 0
      ? `<div class="share-row"><span>Bank</span><span class="mono">${tile.bankShares.toLocaleString()} (${formatPct(tile.bankShares, tile.totalShares)})</span></div>`
      : '';

  document.getElementById('selected-tile-card').innerHTML = `
    <div class="card-head">
      <h3>Tile #${tile.index} · ${escapeHtml(tile.name)}</h3>
      <span class="mono-tag">${tile.district ?? 'Corner'} · ${tile.kind}</span>
    </div>
    <div class="small muted">
      Base: <strong>${formatMoney(tile.basePrice)}</strong> ·
      Attraction A: <strong>${tile.attraction}</strong> ·
      Book: <strong>${formatMoney(book)}</strong> ·
      Building: <strong>${tile.building ? `${tile.building.type}${tile.building.level}` : 'Vacant'}</strong>
    </div>
    <div class="small muted" style="margin-top:4px">
      Owner CEO: <strong>${escapeHtml(tile.ownerCEO ?? 'Unowned')}</strong> ·
      Acting CEO: <strong>${escapeHtml(tile.actingCEO ?? 'None')}</strong>
      ${tile.acquiredYear !== null ? ` · Acquired: Y${tile.acquiredYear}` : ''}
      ${tile.buildContractLockedUntilStep2 ? ' · <strong class="v-warn">Contract Locked</strong>' : ''}
    </div>
    <div class="share-bar-list">
      ${shareRows || bankRow ? shareRows + bankRow : '<span class="muted small">No shareholders yet.</span>'}
    </div>
  `;

  // Tile Actions Card (Year 0 Draft / Sealed Bid / Construction / Demolish Vote)
  const actionsCard = document.getElementById('tile-actions-card');
  if (!isHumanViewer) {
    actionsCard.innerHTML =
      '<h3>Bot Seat (Read-Only)</h3><p class="muted small">Switch to a human seat to submit commands, or click <strong>Step Bots</strong> in the top bar.</p>';
  } else if (pub.phase === 'year0_land_draft') {
    const activePid = pub.draftOrder[pub.draftCursor];
    const canDraft =
      activePid === view.viewerId &&
      tile.kind === 'buildable' &&
      (tile.district === 'Q1' || tile.district === 'Q2') &&
      tile.totalShares === 0;
    actionsCard.innerHTML = `
      <h3>Year 0 Land Draft</h3>
      <p class="muted small">
        Current turn: <strong>${escapeHtml(getPlayerName(pub, activePid))}</strong>.
        Select an unowned Q1 or Q2 buildable plot and draft at base price (${formatMoney(tile.basePrice)}).
      </p>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-action="draft-tile" ${canDraft ? '' : 'disabled'}>
          Draft Tile #${tile.index} (${formatMoney(tile.basePrice)})
        </button>
      </div>
    `;
  } else if (pub.phase === 'year0_role_draft') {
    const activePid = pub.roleDraftOrder?.[pub.roleDraftCursor];
    const isMyTurn = activePid === view.viewerId && (priv.connectionStatus ?? 'connected') === 'connected';
    const availableSet = new Set(pub.availableRoles ?? []);
    actionsCard.innerHTML = `
      <h3>Year 0 Reverse-Order Role Selection (15s)</h3>
      <p class="muted small">
        Current turn: <strong>${escapeHtml(getPlayerName(pub, activePid))}</strong>.
        Pick one unique asymmetric role:
      </p>
      <div class="role-choice-grid">
        ${Object.entries(ROLE_META)
          .map(([rid, meta]) => {
            const avail = availableSet.has(rid);
            return `
              <button type="button" class="choice-card" data-action="select-role" data-role="${escapeHtml(rid)}" ${isMyTurn && avail ? '' : 'disabled'}>
                <strong>${escapeHtml(meta.name)} ${avail ? '' : '(Taken)'}</strong>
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
    actionsCard.innerHTML = `
      <h3>Year 0 Private Secret Objective (20s)</h3>
      ${
        picked
          ? `<p class="v-pos small"><strong>Locked Objective:</strong> ${escapeHtml(OBJECTIVE_META[picked]?.name ?? picked)} (+${OBJECTIVE_META[picked]?.points ?? 0} pts). Waiting for other players.</p>`
          : `<p class="muted small">Choose 1 of your 2 privately dealt objective cards (hidden from all rivals until Year 12):</p>
             <div class="role-choice-grid">
               ${candidates
                 .map((oid) => {
                   const m = OBJECTIVE_META[oid] ?? { name: oid, points: 0, desc: '' };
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
    let html = '<h3>Tile Actions (Phase 2)</h3>';

    // Option A: Sealed Bid on unowned buildable/hub tile (persisted across SSE redraws — W8-R1b)
    if (tile.kind !== 'corner' && tile.totalShares === 0) {
      const minBid = Math.ceil(0.8 * tile.basePrice);
      const unownedTiles = pub.tiles.filter(
        (t) => t.kind !== 'corner' && t.totalShares === 0 && t.index !== tile.index,
      );
      if (appState.sealedBidForm.tileIndex !== tile.index) {
        appState.sealedBidForm = {
          tileIndex: tile.index,
          primaryBid: String(tile.basePrice),
          primaryBidTouched: false,
          backupTile: '',
          backupBid: '0',
        };
      }
      const savedPrimaryBid = appState.sealedBidForm.primaryBidTouched
        ? String(appState.sealedBidForm.primaryBid)
        : String(tile.basePrice);
      const savedBackupTile = String(appState.sealedBidForm.backupTile ?? '');
      const backupValid =
        savedBackupTile === '' ||
        unownedTiles.some((t) => String(t.index) === savedBackupTile);
      const savedBackupBid = String(appState.sealedBidForm.backupBid ?? '0');
      html += `
        <p class="muted small">Sealed Auction (1 AP) · Min Bid: <strong>${formatMoney(minBid)}</strong></p>
        <div class="form-row-2">
          <label class="field">
            <span>Primary Bid (#${tile.index})</span>
            <input id="input-primary-bid" type="number" min="${minBid}" step="10" value="${escapeHtml(savedPrimaryBid)}" />
          </label>
          <label class="field">
            <span>Backup Tile (Optional)</span>
            <select id="input-backup-tile">
              ${!backupValid ? '<option value="__invalid__" selected>-- Previous backup unavailable; select None or tile --</option>' : ''}
              <option value="" ${savedBackupTile === '' ? 'selected' : ''}>None</option>
              ${unownedTiles.map((t) => `<option value="${t.index}" ${savedBackupTile === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (min ${formatMoney(Math.ceil(0.8 * t.basePrice))})</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-row-2">
          <label class="field">
            <span>Backup Bid ($)</span>
            <input id="input-backup-bid" type="number" min="0" step="10" value="${escapeHtml(savedBackupBid)}" />
          </label>
          <div class="btn-row" style="align-items:flex-end">
            <button type="button" class="btn btn-secondary btn-sm" data-action="preview-sealed-bid">Preview</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="submit-sealed-bid">Submit Bid (1 AP)</button>
          </div>
        </div>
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
        <p class="muted small">Construction Order (1 AP) · You are Acting CEO of #${tile.index}.</p>
        <div class="form-row-2">
          <label class="field">
            <span>Action</span>
            <select id="input-build-action">
              ${!hasBuilding ? `<option value="build" ${savedBuildAction === 'build' ? 'selected' : ''}>Build Level 1</option>` : ''}
              ${canUpgrade ? `<option value="upgrade" ${savedBuildAction === 'upgrade' ? 'selected' : ''}>Upgrade to ${tile.building.type}${tile.building.level + 1} (${formatMoney(upgradeCost)}${upgradeCost !== rawUpgradeCost ? `, list ${formatMoney(rawUpgradeCost)}` : ''})</option>` : ''}
              ${hasBuilding ? `<option value="demolish" ${savedBuildAction === 'demolish' ? 'selected' : ''}>Demolish (needs >50% vote)</option>` : ''}
            </select>
          </label>
          <label class="field">
            <span>Building Type</span>
            <select id="input-build-type" ${hasBuilding ? 'disabled' : ''}>
              ${Object.entries(BUILDING_LABELS)
                .map(([k, lbl]) => {
                  const listCost = pub.config.buildings[k].listPrices[0];
                  const effCost = computeEffectiveBuildCost(pub, listCost, k, view.viewerId);
                  const costLabel =
                    effCost !== listCost
                      ? `${formatMoney(effCost)} (list ${formatMoney(listCost)})`
                      : formatMoney(effCost);
                  const sel = savedBuildType === k ? 'selected' : '';
                  return `<option value="${k}" ${sel}>${lbl} · ${costLabel}</option>`;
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
          <button type="button" class="btn btn-secondary btn-sm" data-action="preview-build">Preview Impact</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="submit-build">Submit Construction (1 AP)</button>
        </div>
      `;
    } else {
      html += `<p class="muted small">Select an unowned tile to bid, or a plot you manage (acquired before Year ${pub.year}) to build/upgrade. Use the <strong>Trades &amp; Contracts</strong> tab to trade shares or negotiate conditional construction!</p>`;
    }

    // Demolish vote if viewer holds shares on this tile
    const myShares = Object.hasOwn(tile.shares, view.viewerId) ? tile.shares[view.viewerId] : 0;
    if (myShares > 0 && tile.building) {
      html += `
        <div class="divider"></div>
        <div class="small muted">Shareholder Demolish Vote on #${tile.index}:</div>
        <div class="btn-row">
          <button type="button" class="btn btn-ghost btn-sm" data-action="vote-demolish" data-approve="true">Vote YES Demolish</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="vote-demolish" data-approve="false">Vote NO Demolish</button>
        </div>
      `;
    }
    actionsCard.innerHTML = html;
  } else {
    actionsCard.innerHTML = `<h3>Tile Actions</h3><p class="muted small">Tile actions are available during Phase 2 negotiation.</p>`;
  }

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
        <h3>Public Liquidation Auctions (90s)</h3>
        <span class="mono-tag">${allLots.length} Open</span>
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
                <div class="small muted">Floor: ${formatMoney(lot.floor)} · Top Bid: ${topBid > 0 ? formatMoney(topBid) : 'None'}</div>
                <div class="form-row-2" style="margin-top:6px;margin-bottom:0">
                  <input type="number" class="liq-bid-amount" data-lot-id="${escapeHtml(lot.lotId)}" min="${lot.floor}" step="10" value="${escapeHtml(savedBid)}" />
                  <button type="button" class="btn btn-primary btn-sm" data-action="submit-liq-bid" data-tile="${lot.tileIndex}" data-lot-id="${escapeHtml(lot.lotId)}" ${isHumanViewer ? '' : 'disabled'}>
                    Bid on Lot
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
    <h3>Auto-Fund Limit &amp; Co-Invest</h3>
    <div class="form-row-2">
      <label class="field">
        <span>Auto-Fund Limit ($)</span>
        <input id="input-autofund-limit" type="number" min="0" step="50" value="${escapeHtml(savedAutoLimit)}" />
      </label>
      <div class="btn-row" style="align-items:flex-end">
        <button type="button" class="btn btn-secondary btn-sm" data-action="set-autofund" ${canPhase2 ? '' : 'disabled'}>Save Limit</button>
      </div>
    </div>
    <details>
      <summary class="small muted" style="cursor:pointer">Approve Single-Use Co-Investment Ceiling</summary>
      <div class="form-row-2" style="margin-top:8px">
        <label class="field">
          <span>Ordering CEO</span>
          <select id="input-coapprove-ceo">
            ${otherPlayers.map((pid) => `<option value="${escapeHtml(pid)}" ${savedCoCeo === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Tile</span>
          <select id="input-coapprove-tile">
            ${!coTileValid ? '<option value="" selected>-- Previous tile unavailable; select tile --</option>' : ''}
            ${buildableOwnedTiles.map((t) => `<option value="${t.index}" ${coTileValid && savedCoTile === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>Action</span>
          <select id="input-coapprove-action">
            <option value="build" ${appState.autoFundForm.action !== 'upgrade' ? 'selected' : ''}>build</option>
            <option value="upgrade" ${appState.autoFundForm.action === 'upgrade' ? 'selected' : ''}>upgrade</option>
          </select>
        </label>
        <label class="field">
          <span>Type</span>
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
        Approve Co-Investment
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

  const tradeOffersHtml =
    priv.ownDirectTradeOffers.length === 0
      ? '<p class="muted small">No direct share trade offers yet this year.</p>'
      : priv.ownDirectTradeOffers
          .slice()
          .reverse()
          .map((o) => {
            const isIncoming = o.counterpartyId === view.viewerId;
            const roleText = `${escapeHtml(getPlayerName(pub, o.sellerId))} sells ${o.shareAmount.toLocaleString()} sh on #${o.tileIndex} to ${escapeHtml(getPlayerName(pub, o.buyerId))} for ${formatMoney(o.cashPrice)}`;
            let btns = '';
            if (o.status === 'open' && canNegotiate) {
              if (isIncoming) {
                btns = `
                  <button type="button" class="btn btn-secondary btn-sm" data-action="preview-accept-trade" data-offer-id="${escapeHtml(o.id)}">Preview</button>
                  <button type="button" class="btn btn-success btn-sm" data-action="accept-trade" data-offer-id="${escapeHtml(o.id)}">Accept &amp; Execute</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="reject-trade" data-offer-id="${escapeHtml(o.id)}">Reject</button>
                `;
              } else {
                btns = `
                  <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-trade" data-offer-id="${escapeHtml(o.id)}">Cancel Offer</button>
                `;
              }
            }
            return `
              <div class="offer-card status-${o.status}">
                <div class="offer-head">
                  <span class="small mono">${isIncoming ? 'INCOMING' : 'OUTGOING'} · ${escapeHtml(o.id)}</span>
                  <span class="status-tag ${o.status}">${o.status}</span>
                </div>
                <div class="small">${roleText}</div>
                ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
              </div>
            `;
          })
          .join('');

  document.getElementById('direct-trade-panel').innerHTML = `
    <div class="card-head">
      <h3>Direct Share Trades</h3>
      <span class="mono-tag">0 AP · Private Bilateral</span>
    </div>
    <div class="form-row-2">
      <label class="field">
        <span>Counterparty</span>
        <select id="trade-counterparty">
          ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.tradeForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>Direction</span>
        <select id="trade-role">
          <option value="sell" ${appState.tradeForm.role === 'sell' ? 'selected' : ''}>I Sell Shares</option>
          <option value="buy" ${appState.tradeForm.role === 'buy' ? 'selected' : ''}>I Buy Shares</option>
        </select>
      </label>
    </div>
    <div class="form-row-3">
      <label class="field">
        <span>Tile (${maxTradeShares.toLocaleString()} free sh)</span>
        <select id="trade-tile">
          ${
            tradeEligibleTiles.length === 0
              ? '<option value="">No unrestricted shares</option>'
              : `${
                  !tradeTileValid
                    ? `<option value="" selected>-- ${appState.tradeForm.tileIndex !== null ? `Tile #${appState.tradeForm.tileIndex} no longer eligible; ` : ''}select a tile --</option>`
                    : ''
                }${tradeEligibleTiles
                  .map((t) => {
                    const avail = getUnrestrictedShares(pub, t.index, tradeSellerId, priv);
                    return `<option value="${t.index}" ${tradeTileValid && appState.tradeForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (${avail.toLocaleString()} sh)</option>`;
                  })
                  .join('')}`
          }
        </select>
      </label>
      <label class="field">
        <span>Shares</span>
        <input id="trade-shares" type="number" min="1" max="${Math.max(1, maxTradeShares)}" step="500" value="${escapeHtml(displayedTradeShares)}" />
      </label>
      <label class="field">
        <span>Cash Price ($)</span>
        <input id="trade-price" type="number" min="0" step="25" value="${escapeHtml(String(appState.tradeForm.cashPrice))}" />
      </label>
    </div>
    ${
      tradeSharesExceedsMax
        ? `<div class="small v-neg" style="margin-bottom:6px">Requested ${parsedTradeShares.value.toLocaleString()} shares exceeds ${maxTradeShares.toLocaleString()} known free shares on #${appState.tradeForm.tileIndex}; adjust quantity or price before sending.</div>`
        : ''
    }
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-trade" ${canNegotiate && tradeQuantityValid ? '' : 'disabled'}>Preview Trade Impact</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-trade" ${canNegotiate && tradeQuantityValid ? '' : 'disabled'}>Send Trade Offer</button>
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
      ? '<p class="muted small">No conditional construction contracts yet this year.</p>'
      : priv.ownConditionalConstructionOffers
          .slice()
          .reverse()
          .map((o) => {
            const isIncoming = o.counterpartyId === view.viewerId;
            const desc = `Builder ${escapeHtml(getPlayerName(pub, o.builderPlayerId))} ${o.action}s ${o.buildingType} on #${o.tileIndex} (Cost ${formatMoney(o.totalCost)}) · Funder ${escapeHtml(getPlayerName(pub, o.funderPlayerId))} escrows ${formatMoney(o.funderContribution)}`;
            let btns = '';
            if (o.status === 'open' && canNegotiate) {
              if (isIncoming) {
                btns = `
                  <button type="button" class="btn btn-secondary btn-sm" data-action="preview-accept-contract" data-offer-id="${escapeHtml(o.id)}">Preview</button>
                  <button type="button" class="btn btn-success btn-sm" data-action="accept-contract" data-offer-id="${escapeHtml(o.id)}">Sign &amp; Lock</button>
                  <button type="button" class="btn btn-danger btn-sm" data-action="reject-contract" data-offer-id="${escapeHtml(o.id)}">Reject</button>
                `;
              } else {
                btns = `
                  <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-contract" data-offer-id="${escapeHtml(o.id)}">Cancel Offer</button>
                `;
              }
            } else if (o.status === 'signed') {
              btns = `<span class="small v-pos">Locked through Step 2 (${escapeHtml(o.constructionOrderId ?? '')}) · Unilateral cancel disabled</span>`;
            }
            return `
              <div class="offer-card status-${o.status}">
                <div class="offer-head">
                  <span class="small mono">${isIncoming ? 'INCOMING' : 'OUTGOING'} · ${escapeHtml(o.id)}</span>
                  <span class="status-tag ${o.status}">${o.status}</span>
                </div>
                <div class="small">${desc}</div>
                ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
              </div>
            `;
          })
          .join('');

  document.getElementById('conditional-contract-panel').innerHTML = `
    <div class="card-head">
      <h3>Conditional Construction Contracts</h3>
      <span class="mono-tag">Escrow + 1 AP Lock</span>
    </div>
    <div class="form-row-2">
      <label class="field">
        <span>Counterparty</span>
        <select id="contract-counterparty">
          ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.contractForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>My Role</span>
        <select id="contract-role">
          <option value="builder" ${appState.contractForm.role === 'builder' ? 'selected' : ''}>I Build / They Fund</option>
          <option value="funder" ${appState.contractForm.role === 'funder' ? 'selected' : ''}>I Fund / They Build</option>
        </select>
      </label>
    </div>
    <div class="form-row-3">
      <label class="field">
        <span>Builder's Tile</span>
        <select id="contract-tile">
          ${
            contractTiles.length === 0
              ? '<option value="">No eligible tile</option>'
              : `${
                  !contractTileValid
                    ? `<option value="" selected>-- ${appState.contractForm.tileIndex !== null ? `Tile #${appState.contractForm.tileIndex} no longer eligible; ` : ''}select a tile --</option>`
                    : ''
                }${contractTiles
                  .map(
                    (t) =>
                      `<option value="${t.index}" ${contractTileValid && appState.contractForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (${t.building ? `${t.building.type}${t.building.level}` : 'Empty'})</option>`,
                  )
                  .join('')}`
          }
        </select>
      </label>
      <label class="field">
        <span>Project</span>
        <select id="contract-building-type" ${cTile?.building ? 'disabled' : ''}>
          ${Object.entries(BUILDING_LABELS)
            .map(
              ([k, lbl]) =>
                `<option value="${k}" ${appState.contractForm.buildingType === k ? 'selected' : ''}>${lbl}</option>`,
            )
            .join('')}
        </select>
      </label>
      <label class="field">
        <span>Funder Escrow ($)</span>
        <input id="contract-funder-amount" type="number" min="1" max="${Math.max(1, contractTotalCost)}" step="10" value="${escapeHtml(displayedFunderValue)}" />
      </label>
    </div>
    <div class="small ${funderExceedsCost ? 'v-neg' : 'muted'}" style="margin-bottom:6px">
      ${
        contractTotalCost > 0
          ? funderExceedsCost
            ? `Funder contribution ${formatMoney(funderParsed.value)} exceeds effective project cost ${formatMoney(contractTotalCost)}; reduce contribution to at most ${formatMoney(contractTotalCost)}.`
            : `Action: <strong>${appState.contractForm.action.toUpperCase()} ${appState.contractForm.buildingType}</strong> · Total Cost: <strong>${formatMoney(contractTotalCost)}</strong> · Builder Shortfall: <strong>${formatMoney(builderShortfall)}</strong> + 1 AP`
          : 'Select an eligible plot (acquired before this year and below max level).'
      }
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-contract" ${canNegotiate && funderAmountValid ? '' : 'disabled'}>Preview Contract Impact</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-contract" ${canNegotiate && funderAmountValid ? '' : 'disabled'}>Send Contract Offer</button>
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
        ? '<p class="muted small">No P2P loan offers this year.</p>'
        : p2pOffers
            .slice()
            .reverse()
            .map((o) => {
              const isIncoming = o.counterpartyId === view.viewerId;
              const colText =
                o.pledgedCollateral.length > 0
                  ? o.pledgedCollateral.map((c) => `#${c.tileIndex}:${c.shareAmount}sh`).join(', ')
                  : 'Unsecured';
              let btns = '';
              if (o.status === 'open' && canNegotiate) {
                btns = isIncoming
                  ? `<button type="button" class="btn btn-success btn-sm" data-action="accept-p2p" data-offer-id="${escapeHtml(o.id)}">Accept Loan</button>
                     <button type="button" class="btn btn-danger btn-sm" data-action="reject-p2p" data-offer-id="${escapeHtml(o.id)}">Reject</button>`
                  : `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-p2p" data-offer-id="${escapeHtml(o.id)}">Cancel</button>`;
              }
              return `
                <div class="offer-card status-${o.status}">
                  <div class="offer-head">
                    <span class="small mono">${isIncoming ? 'INCOMING' : 'OUTGOING'} · ${escapeHtml(o.id)}</span>
                    <span class="status-tag ${o.status}">${o.status}</span>
                  </div>
                  <div class="small">Lender ${escapeHtml(getPlayerName(pub, o.lenderId))} → Borrower ${escapeHtml(getPlayerName(pub, o.borrowerId))}: ${formatMoney(o.principal)} @ ${o.annualInterestRatePct}% (matures Y${o.maturityYear}) · Collateral: ${escapeHtml(colText)}</div>
                  ${btns ? `<div class="offer-actions">${btns}</div>` : ''}
                </div>
              `;
            })
            .join('');

    const activeLoansHtml =
      p2pLoans.length === 0
        ? ''
        : `<div class="divider"></div>
           <div class="small"><strong>My P2P Loans (${p2pLoans.length}):</strong></div>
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
                          <button type="button" class="btn btn-secondary btn-sm" data-action="repay-p2p" data-loan-id="${escapeHtml(l.id)}">Repay Principal</button>
                        </div>`
                     : '';
                 return `
                   <div class="offer-card status-${l.status === 'active' ? 'signed' : 'cancelled'}">
                     <div class="offer-head">
                       <span class="small mono">${escapeHtml(l.id)}</span>
                       <span class="status-tag ${l.status === 'active' ? 'signed' : 'cancelled'}">${escapeHtml(l.status)}</span>
                     </div>
                     <div class="small">${escapeHtml(getPlayerName(pub, l.lenderId))} → ${escapeHtml(getPlayerName(pub, l.borrowerId))} · Rem: ${formatMoney(l.remainingPrincipal)} / ${formatMoney(l.principal)} @ ${l.annualInterestRatePct}% · Due Y${l.maturityYear}</div>
                     ${repayCtrl}
                   </div>
                 `;
               })
               .join('')}
           </div>`;

    p2pPanel.innerHTML = `
      <div class="card-head">
        <h3>Bilateral P2P Loans &amp; Collateral</h3>
        <span class="mono-tag">0 AP · Private</span>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>Counterparty</span>
          <select id="p2p-counterparty">
            ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.p2pForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>My Role</span>
          <select id="p2p-role">
            <option value="lender" ${appState.p2pForm.role === 'lender' ? 'selected' : ''}>I Lend</option>
            <option value="borrower" ${appState.p2pForm.role === 'borrower' ? 'selected' : ''}>I Borrow</option>
          </select>
        </label>
        <label class="field">
          <span>Principal ($)</span>
          <input id="p2p-principal" type="number" min="1" step="50" value="${escapeHtml(String(appState.p2pForm.principal))}" />
        </label>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>Rate (% / yr)</span>
          <input id="p2p-rate" type="number" min="0" max="100" step="1" value="${escapeHtml(String(appState.p2pForm.ratePct))}" />
        </label>
        <label class="field">
          <span>Maturity Year</span>
          <input id="p2p-maturity" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedP2PMaturity)}" />
        </label>
        <label class="field">
          <span>Pledged Tile (Opt)</span>
          <select id="p2p-collat-tile">
            ${!p2pCollatValid ? `<option value="__invalid__" selected>-- Tile #${escapeHtml(rawCollatTile)} no longer eligible; choose None or tile --</option>` : ''}
            <option value="" ${p2pCollatValid && rawCollatTile === '' ? 'selected' : ''}>None (Unsecured)</option>
            ${collatTiles.map((t) => `<option value="${t.index}" ${p2pCollatValid && rawCollatTile === String(t.index) ? 'selected' : ''}>#${t.index} (${getUnrestrictedShares(pub, t.index, borrowerId, priv).toLocaleString()} sh)</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-row-2">
        <label class="field">
          <span>Pledged Shares${maxCollatShares > 0 ? ` (max ${maxCollatShares.toLocaleString()})` : ''}</span>
          <input id="p2p-collat-shares" type="number" min="1" ${maxCollatShares > 0 ? `max="${maxCollatShares}"` : ''} step="500" value="${escapeHtml(displayedCollatShares)}" />
        </label>
        <div class="btn-row" style="align-items:flex-end">
          <button type="button" class="btn btn-primary btn-sm" data-action="propose-p2p" ${canNegotiate && p2pCollatValid && !p2pCollatShortfall ? '' : 'disabled'}>Send P2P Loan Offer</button>
        </div>
      </div>
      ${
        p2pCollatShortfall
          ? `<div class="small v-neg" style="margin-bottom:6px">Pledged ${parsedCollatShares.value.toLocaleString()} shares exceeds ${maxCollatShares.toLocaleString()} known free shares on #${escapeHtml(rawCollatTile)}; adjust collateral before sending.</div>`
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
              ? `<button type="button" class="btn btn-success btn-sm" data-action="accept-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">Accept</button>
                 <button type="button" class="btn btn-danger btn-sm" data-action="reject-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">Reject</button>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-${kindPrefix}" data-offer-id="${escapeHtml(o.id)}">Cancel</button>`;
          }
          return `
            <div class="offer-card status-${o.status}">
              <div class="offer-head">
                <span class="small mono">${isIncoming ? 'INCOMING' : 'OUTGOING'} · ${escapeHtml(o.id)}</span>
                <span class="status-tag ${o.status}">${o.status}</span>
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
        <h3>Supply Chains, CEO Delegation &amp; Agreements</h3>
        <span class="mono-tag">Section 6 · Wave 07</span>
      </div>

      <details>
        <summary class="small" style="cursor:pointer;font-weight:600">Priority Supply Contract (Factory I → Store C)</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>Counterparty</span>
            <select id="supply-counterparty">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.supplyForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>Factory (I) Tile</span>
            <select id="supply-factory-tile">
              ${
                myFactories.length === 0
                  ? '<option value="">No Factory</option>'
                  : `${
                      !supTileValid
                        ? `<option value="" selected>-- ${supTileRaw !== '' ? `Tile #${escapeHtml(supTileRaw)} no longer eligible; ` : ''}select a factory --</option>`
                        : ''
                    }${myFactories.map((t) => `<option value="${t.index}" ${supTileValid && supTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${t.district} (${escapeHtml(t.actingCEO ?? 'none')})</option>`).join('')}`
              }
            </select>
          </label>
          <label class="field">
            <span>Store (C) Tile</span>
            <select id="supply-store-tile">
              ${
                myStores.length === 0
                  ? '<option value="">No Store</option>'
                  : `${
                      !recTileValid
                        ? `<option value="" selected>-- ${recTileRaw !== '' ? `Tile #${escapeHtml(recTileRaw)} no longer eligible; ` : ''}select a store --</option>`
                        : ''
                    }${myStores.map((t) => `<option value="${t.index}" ${recTileValid && recTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${t.district} (${escapeHtml(t.actingCEO ?? 'none')})</option>`).join('')}`
              }
            </select>
          </label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>Qty (u/yr)</span><input id="supply-qty" type="number" min="1" max="20" value="${escapeHtml(String(appState.supplyForm.quantity))}" /></label>
          <label class="field"><span>Annual Price ($)</span><input id="supply-price" type="number" min="0" step="10" value="${escapeHtml(String(appState.supplyForm.annualPrice))}" /></label>
          <label class="field"><span>Shortfall Pen ($/u)</span><input id="supply-penalty" type="number" min="0" step="5" value="${escapeHtml(String(appState.supplyForm.shortfallPenalty))}" /></label>
        </div>
        <div class="form-row-2">
          <label class="field"><span>End Year</span><input id="supply-end-year" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedSupplyEndYear)}" /></label>
          <div class="btn-row" style="align-items:flex-end">
            <button type="button" class="btn btn-primary btn-sm" data-action="propose-supply" ${canNegotiate && supTileValid && recTileValid ? '' : 'disabled'}>Send Supply Offer</button>
          </div>
        </div>
      </details>

      <details style="margin-top:8px">
        <summary class="small" style="cursor:pointer;font-weight:600">CEO Management Delegation</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>Hired CEO</span>
            <select id="del-hired-ceo">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${appState.delegationForm.counterpartyId === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>My Tile</span>
            <select id="del-tile">
              ${
                ownManageableTiles.length === 0
                  ? '<option value="">No owned plots</option>'
                  : `${
                      !delTileValid
                        ? `<option value="" selected>-- ${delTileRaw !== '' ? `Tile #${escapeHtml(delTileRaw)} no longer owned; ` : ''}select a tile --</option>`
                        : ''
                    }${ownManageableTiles.map((t) => `<option value="${t.index}" ${delTileValid && delTileRaw === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)}</option>`).join('')}`
              }
            </select>
          </label>
          <label class="field"><span>Expires Year</span><input id="del-expires" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedDelExpires)}" /></label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>Fixed Salary ($)</span><input id="del-salary" type="number" min="0" step="10" value="${escapeHtml(String(appState.delegationForm.fixedSalary))}" /></label>
          <label class="field"><span>Profit Share (%)</span><input id="del-profit-pct" type="number" min="0" max="100" value="${escapeHtml(String(appState.delegationForm.profitSharePct))}" /></label>
          <label class="field"><span>Spend Limit ($)</span><input id="del-spend-limit" type="number" min="0" step="50" value="${escapeHtml(String(appState.delegationForm.spendLimit))}" /></label>
        </div>
        <div class="form-row-3">
          <label class="field"><span>Bonus Threshold P</span><input id="del-bonus-thresh" type="number" min="0" placeholder="Optional" value="${escapeHtml(String(appState.delegationForm.bonusThreshold))}" /></label>
          <label class="field"><span>Bonus Amount ($)</span><input id="del-bonus-amt" type="number" min="0" step="10" value="${escapeHtml(String(appState.delegationForm.bonusAmount))}" /></label>
          <label class="field checkbox-field" style="align-items:flex-end"><input id="del-salary-loss" type="checkbox" ${appState.delegationForm.salaryPaidOnLoss ? 'checked' : ''} /><span>Pay salary on loss</span></label>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-action="propose-delegation" ${canNegotiate && delTileValid ? '' : 'disabled'}>Send Delegation Offer</button>
      </details>

      <details style="margin-top:8px">
        <summary class="small" style="cursor:pointer;font-weight:600">Revenue Sharing, Wagers &amp; Political Pledges</summary>
        <div class="form-row-3" style="margin-top:8px">
          <label class="field">
            <span>Agreement</span>
            <select id="misc-kind">
              <option value="revenue_sharing" ${miscKind === 'revenue_sharing' ? 'selected' : ''}>Revenue Sharing</option>
              <option value="wager" ${miscKind === 'wager' ? 'selected' : ''}>Wager</option>
              <option value="political_pledge" ${miscKind === 'political_pledge' ? 'selected' : ''}>Political Pledge</option>
            </select>
          </label>
          <label class="field">
            <span>Counterparty</span>
            <select id="misc-counterparty">
              ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${displayedMiscCounterparty === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>Target / End Year</span><input id="misc-year" type="number" min="${Math.max(1, pub.year)}" max="${pub.config.years.totalYears}" value="${escapeHtml(displayedMiscYear)}" /></label>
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
        <button type="button" class="btn btn-primary btn-sm" data-action="propose-misc-contract" ${canNegotiate ? '' : 'disabled'}>Send Agreement Offer</button>
      </details>

      <div class="offer-list">${supplyOffersHtml}${delOffersHtml}${revOffersHtml}${wagerOffersHtml}${pledgeOffersHtml}</div>
      ${delegationNoticesHtml ? `<div class="divider"></div>${delegationNoticesHtml}` : ''}
      ${activeSupplyHtml || deliveriesHtml || activeDelHtml || activeOtherHtml ? `<div class="divider"></div><div class="ledger-list">${activeSupplyHtml}${deliveriesHtml}${activeDelHtml}${activeOtherHtml}</div>` : ''}
    `;
  }

  // ---- Negotiation Chat Panel ----
  const chatHtml =
    view.chatMessages.length === 0
      ? '<p class="muted small">No messages yet. Coordinate trades publicly or send private DMs.</p>'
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
    <h3>Negotiation Chat (Table &amp; Private DMs)</h3>
    <div class="chat-log" id="chat-log-scroll">${chatHtml}</div>
    <div class="form-row-2" style="margin-bottom:6px">
      <select id="chat-recipient">
        ${!chatRecipientValid ? '<option value="__invalid__" selected>-- Recipient unavailable; choose Public or player --</option>' : ''}
        <option value="" ${savedChatRecipient === '' ? 'selected' : ''}>All Players (Public Table)</option>
        ${others.map((pid) => `<option value="${escapeHtml(pid)}" ${savedChatRecipient === pid ? 'selected' : ''}>Private DM → ${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
      </select>
      <input id="chat-input" type="text" maxlength="300" placeholder="Propose a deal or message..." value="${escapeHtml(savedChatText)}" />
    </div>
    <button type="button" class="btn btn-secondary btn-sm" data-action="send-chat" ${viewerSeat?.kind === 'human' ? '' : 'disabled'}>Send Message</button>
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
      <h3>Central Bank (0 AP)</h3>
      <span class="mono-tag">Rate: ${effectiveRate.toFixed(1)}%</span>
    </div>
    <div class="small muted">
      Debt: <strong>${formatMoney(priv.bankDebt)}</strong> ·
      MaxDebt: <strong>${formatMoney(view.viewerMaxDebt)}</strong> ·
      Remaining: <strong>${formatMoney(remainingCap)}</strong> ·
      Credit Rule: <strong>${escapeHtml(pub.config.rules.creditCheckMode)}</strong> ($400 threshold)
      ${pub.isRecession ? ' · <strong class="v-neg">Recession: Borrowing Blocked</strong>' : ''}
      ${viewerPub.loanBanYears > 0 ? ` · <strong class="v-neg">Loan Ban (${viewerPub.loanBanYears}y)</strong>` : ''}
    </div>
    <div class="form-row-2" style="margin-top:8px">
      <input id="bank-amount" type="number" min="1" step="50" value="${escapeHtml(String(appState.bankForm.amount))}" />
      <div class="btn-row" style="margin-top:0">
        <button type="button" class="btn btn-primary btn-sm" data-action="bank-borrow" ${canPhase2 && remainingCap > 0 && !pub.isRecession && viewerPub.loanBanYears === 0 ? '' : 'disabled'}>Borrow</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="bank-repay" ${canPhase2 && priv.bankDebt > 0 ? '' : 'disabled'}>Repay</button>
      </div>
    </div>
  `;

  // Insurance Card
  const insPanel = document.getElementById('insurance-panel');
  if (!pub.config.modules.insuranceEnabled) {
    insPanel.innerHTML = '<h3>Recession Insurance</h3><p class="muted small">Disabled in table settings.</p>';
  } else {
    const activePolicies = priv.ownInsurancePolicies.filter(
      (p) => p.status === 'active' && p.expiresAfterYear >= pub.year,
    );
    const tierPrice =
      pub.heat < 50 ? 100 : pub.heat < 65 ? 160 : pub.heat < 75 ? 240 : pub.heat < 85 ? 340 : null;
    insPanel.innerHTML = `
      <div class="card-head">
        <h3>Recession Insurance</h3>
        <span class="mono-tag">${activePolicies.length} Active</span>
      </div>
      <div class="small muted">
        Current Premium: <strong>${tierPrice !== null && !pub.isRecession ? formatMoney(tierPrice) : 'Closed (H ≥ 85 or Recession)'}</strong> ·
        Pays $500 on new recession trigger (valid 2 years).
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary btn-sm" data-action="buy-insurance" ${canPhase2 && tierPrice !== null && !pub.isRecession ? '' : 'disabled'}>
          Buy 1 Policy ${tierPrice ? `(${formatMoney(tierPrice)})` : ''}
        </button>
      </div>
    `;
  }

  // Politics Card (Election / Mayor Decrees / Vetoes / Motions)
  const polPanel = document.getElementById('politics-panel');
  if (!pub.config.modules.politicsEnabled) {
    polPanel.innerHTML = '<h3>City Politics</h3><p class="muted small">Politics module disabled in table settings.</p>';
  } else {
    let polHtml = `
      <div class="card-head">
        <h3>City Politics &amp; Decrees</h3>
        <span class="mono-tag">${pub.activeMayorId ? `Mayor: ${escapeHtml(getPlayerName(pub, pub.activeMayorId))} (${escapeHtml(pub.activeMayorId)})` : 'Vacant'}</span>
      </div>
    `;

    // Election Ballot (preserves candidate and campaign spend across live SSE redraws — W8-R1)
    if (pub.electionPending && !pub.electionResolved) {
      const eligible = pub.playerOrder.filter((pid) => pub.publicPlayers[pid].consecutiveMayorTerms < 2);
      const alreadyVoted = priv.ownElectionBallots.some((b) => b.year === pub.year);
      const savedCand = String(appState.electionForm.candidateId ?? '');
      const candValid = savedCand === '' || eligible.includes(savedCand);
      const effectiveCand = savedCand === '' ? (eligible[0] ?? '') : savedCand;
      const savedSpend = String(appState.electionForm.campaignSpend ?? '0');
      polHtml += `
        <div class="offer-card status-open">
          <strong>Year ${pub.year} Secret Election Ballot</strong>
          <div class="form-row-2" style="margin-top:6px">
            <label class="field">
              <span>Candidate</span>
              <select id="election-candidate">
                ${!candValid ? '<option value="" selected>-- Previous candidate ineligible; select candidate --</option>' : ''}
                ${eligible.map((pid) => `<option value="${escapeHtml(pid)}" ${candValid && effectiveCand === pid ? 'selected' : ''}>${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Campaign Spend</span>
              <select id="election-spend">
                ${[
                  ['0', '$0 (+0 votes)'],
                  ['100', '$100 (+1 vote)'],
                  ['400', '$400 (+2 votes)'],
                  ['900', '$900 (+3 votes)'],
                ]
                  .map(([v, lbl]) => `<option value="${v}" ${savedSpend === v ? 'selected' : ''}>${lbl}</option>`)
                  .join('')}
              </select>
            </label>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="submit-election-ballot" ${isHuman && !alreadyVoted ? '' : 'disabled'}>
            ${alreadyVoted ? 'Ballot Submitted' : 'Cast Secret Ballot'}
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
      polHtml += `
        <div class="offer-card" style="margin-top:8px">
          <strong>Mayor Decree Console (Actual Budget: ${formatMoney(priv.actualCityBudget ?? 0)})</strong>
          <div class="form-row-3" style="margin-top:6px">
            <label class="field">
              <span>Decree</span>
              <select id="decree-kind">
                ${[
                  ['subsidy', 'Major: Subsidy ($200)'],
                  ['inspection', 'Major: Inspection (0.85×)'],
                  ['stimulus', 'Major: Stimulus'],
                  ['rate_adjustment', 'Minor: Rate ±2pp'],
                  ['embezzlement', 'Minor: Embezzlement (Secret)'],
                ]
                  .map(([v, lbl]) => `<option value="${v}" ${savedDecKind === v ? 'selected' : ''}>${lbl}</option>`)
                  .join('')}
              </select>
            </label>
            <label class="field">
              <span>Target / Dir</span>
              <select id="decree-target">${targetOpts}</select>
            </label>
            <label class="field">
              <span>Amount ($)</span>
              <input id="decree-amount" type="number" min="0" step="50" value="${escapeHtml(savedDecAmt)}" />
            </label>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="issue-decree">Issue Decree (0 AP)</button>
        </div>
      `;
    }

    // Pending Vetoes
    const pendingVetoes = pub.publicDecrees.filter(
      (d) => d.year === pub.year && d.status === 'pending_veto',
    );
    if (pendingVetoes.length > 0 && !pub.vetoWindowClosed && pub.activeMayorId !== view.viewerId) {
      polHtml += pendingVetoes
        .map(
          (d) => `
          <div class="offer-card status-open" style="margin-top:6px">
            <div class="small"><strong>Pending Veto:</strong> ${escapeHtml(d.decree.kind)} (${escapeHtml(d.id)})</div>
            <div class="offer-actions">
              <button type="button" class="btn btn-danger btn-sm" data-action="vote-veto" data-decree-id="${escapeHtml(d.id)}" data-approve="true" ${canPhase2 ? '' : 'disabled'}>Vote VETO</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="vote-veto" data-decree-id="${escapeHtml(d.id)}" data-approve="false" ${canPhase2 ? '' : 'disabled'}>Allow</button>
            </div>
          </div>
        `,
        )
        .join('');
    }

    // Open No-Confidence & Antitrust Motion Votes
    if (pub.openNoConfidenceMotion && pub.openNoConfidenceMotion.targetMayorId !== view.viewerId) {
      polHtml += `
        <div class="offer-card status-open" style="margin-top:6px">
          <div class="small"><strong>No-Confidence Motion vs ${escapeHtml(getPlayerName(pub, pub.openNoConfidenceMotion.targetMayorId))} (${escapeHtml(pub.openNoConfidenceMotion.targetMayorId)})</strong> (${pub.openNoConfidenceMotion.yesCount}/${pub.openNoConfidenceMotion.threshold})</div>
          <div class="offer-actions">
            <button type="button" class="btn btn-danger btn-sm" data-action="vote-no-confidence" data-approve="true" ${canPhase2 ? '' : 'disabled'}>Vote Remove</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="vote-no-confidence" data-approve="false" ${canPhase2 ? '' : 'disabled'}>Vote Keep</button>
          </div>
        </div>
      `;
    }
    for (const c of pub.openAntitrustCases) {
      if (c.defendantId === view.viewerId) continue;
      polHtml += `
        <div class="offer-card status-open" style="margin-top:6px">
          <div class="small"><strong>Antitrust Case vs ${escapeHtml(getPlayerName(pub, c.defendantId))} (${escapeHtml(c.defendantId)})</strong> (${c.yesCount}/${c.threshold})</div>
          <div class="offer-actions">
            <button type="button" class="btn btn-danger btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="true" ${canPhase2 ? '' : 'disabled'}>Vote Forced Sale</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="false" ${canPhase2 ? '' : 'disabled'}>Vote Against</button>
          </div>
        </div>
      `;
    }
    polPanel.innerHTML = polHtml;
  }

  // Covert Actions Card (preserves chosen action & target across live SSE redraws — W8-R1d)
  const covPanel = document.getElementById('covert-panel');
  if (!pub.config.modules.politicsEnabled) {
    covPanel.innerHTML = '<h3>Covert Actions</h3><p class="muted small">Disabled with politics module.</p>';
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
          `<option value="${t.index}" ${savedCovertTarget === String(t.index) ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (${escapeHtml(t.ownerCEO ? getPlayerName(pub, t.ownerCEO) : 'Bank')})</option>`,
      )
      .join('');
    covPanel.innerHTML = `
      <h3>Covert Actions (1 AP)</h3>
      <div class="form-row-2">
        <label class="field">
          <span>Action</span>
          <select id="covert-kind">
            ${[
              ['security', 'Internal Security ($150)'],
              ['strike', 'Strike Target Tile'],
              ['audit', 'Audit Mayor ($250)'],
              ['no_confidence', 'File No-Confidence ($300)'],
              ['antitrust', 'File Antitrust ($300)'],
            ]
              .map(([v, lbl]) => `<option value="${v}" ${savedCovertKind === v ? 'selected' : ''}>${lbl}</option>`)
              .join('')}
          </select>
        </label>
        <label class="field">
          <span>Target Tile / Defendant</span>
          <select id="covert-target">
            ${!targetValid ? '<option value="" selected>-- Previous target unavailable; choose a target --</option>' : ''}
            ${tileOpts}
            ${others.map((pid) => `<option value="player:${escapeHtml(pid)}" ${savedCovertTarget === `player:${pid}` ? 'selected' : ''}>Player: ${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="submit-covert" ${canPhase2 ? '' : 'disabled'}>Submit Covert Order (1 AP)</button>
      ${
        pub.config.modules.rolesEnabled && viewerPub.role === 'media_mogul' && pub.activeMayorId
          ? `<div class="divider"></div>
             <div class="btn-row" style="margin-top:0">
               <button type="button" class="btn btn-secondary btn-sm" data-action="inspect-embezzlement" ${canPhase2 ? '' : 'disabled'}>Media Mogul: Inspect Embezzlement Log (0 AP)</button>
             </div>
             ${
               priv.authorizedEmbezzlementLog !== null
                 ? `<div class="small" style="margin-top:6px"><strong>Authorized Log Snapshot:</strong> ${
                     priv.authorizedEmbezzlementLog.length === 0
                       ? 'No embezzlement recorded in current term as of inspection.'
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
        <h3>Year 12 Final Legacy Standings</h3>
        <span class="mono-tag">Final</span>
      </div>
      <table class="standings-table">
        <thead>
          <tr><th>#</th><th>Player</th><th>Legacy</th><th>Cash</th><th>Prop</th><th>Recv</th><th>Debt</th><th>Prest</th><th>Obj</th></tr>
        </thead>
        <tbody>
          ${pub.finalScoring.rankings
            .map((r) => {
              const objLabel = r.objectiveId
                ? `${r.objectiveAchieved ? `+${r.objectiveBonus}` : '0'} (${OBJECTIVE_META[r.objectiveId]?.name ?? r.objectiveId})`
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
    const roleInfo = viewerPub?.role ? ROLE_META[viewerPub.role] : null;
    const objInfo = priv.secretObjective ? OBJECTIVE_META[priv.secretObjective] : null;
    const breachedHtml =
      (pub.disclosedBreachedPledges ?? []).length === 0
        ? ''
        : `<div class="divider"></div>
           <div class="small"><strong>Publicly Disclosed Breached Political Pledges:</strong></div>
           <div class="ledger-list">
             ${pub.disclosedBreachedPledges
               .map(
                 (bp) =>
                   `<div class="ledger-row"><strong>[Y${bp.year}] ${escapeHtml(getPlayerName(pub, bp.promisorId))}</strong> broke ${escapeHtml(bp.commitment.kind)} to ${escapeHtml(getPlayerName(pub, bp.beneficiaryId))} (−${bp.creditPenalty} credit, ${formatMoney(bp.cashPenalty)} penalty)</div>`,
               )
               .join('')}
           </div>`;
    const humanSeatsAll = view.seats.filter((s) => s.kind === 'human');
    const isMpMode = view.mode === 'multiplayer';
    const connRows = humanSeatsAll
      .map((s) => {
        const sp = pub.publicPlayers[s.id];
        const status = sp?.connectionStatus ?? 'connected';
        const absentY = sp?.consecutiveAbsentYears ?? 0;
        const btnAction = status === 'connected' ? 'disconnect' : 'reconnect';
        const btnLabel = status === 'connected' ? (isMpMode ? 'Disconnect My Seat' : 'Simulate Disconnect') : 'Reconnect Seat';
        const canControlSeat = !isMpMode || s.id === view.viewerId;
        const openNote = isMpMode && s.claimed === false ? '<span class="conn-badge conn-open">open</span>' : '';
        return `
          <div class="share-row" style="align-items:center;margin-top:4px">
            <span><strong>${escapeHtml(s.name)}</strong> (${escapeHtml(s.id)}) ${openNote} <span class="conn-badge conn-${status}">${escapeHtml(status)}</span> ${absentY > 0 ? `<span class="muted small">${absentY}y absent</span>` : ''}</span>
            ${
              canControlSeat
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-connection" data-target-player="${escapeHtml(s.id)}" data-conn-action="${btnAction}" ${pub.phase === 'game_over' ? 'disabled' : ''}>${btnLabel}</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    roleObjPanel.innerHTML = `
      <div class="card-head">
        <h3>Role, Secret Objective &amp; Connections</h3>
        <span class="mono-tag">Wave 07</span>
      </div>
      <div class="small">
        <strong>Role:</strong> ${roleInfo ? `${escapeHtml(roleInfo.name)} — ${escapeHtml(roleInfo.summary)}` : '<span class="muted">None / Disabled</span>'}
      </div>
      <div class="small" style="margin-top:4px">
        <strong>Private Objective:</strong> ${objInfo ? `${escapeHtml(objInfo.name)} (+${objInfo.points} pts) — ${escapeHtml(objInfo.desc)}` : '<span class="muted">None / Not Yet Selected</span>'}
      </div>
      <div class="small muted" style="margin-top:4px">
        Progress Trackers: Hub Rev ${formatMoney(priv.cumulativeHubRevenue ?? 0)} ·
        P2P Int ${formatMoney(priv.qualifyingP2PInterestCollected ?? 0)} (${(priv.qualifyingP2PBorrowers ?? []).length} borrowers) ·
        Mgmt Fees ${formatMoney(priv.qualifyingManagementFeesEarned ?? 0)} ·
        Liq Lots ${priv.liquidationLotsBought ?? 0} ·
        Ins Payouts ${priv.insurancePayoutsReceived ?? 0} ·
        Audits ${priv.successfulAudits ?? 0}
      </div>
      ${
        humanSeatsAll.length > 0
          ? `<div class="divider"></div>
             <div class="small"><strong>Disconnection / Adaptive Takeover Test Controls (Section 1):</strong></div>
             ${connRows}`
          : ''
      }
      ${breachedHtml}
    `;
  }

  // Private Active Queue
  const queueItems = [
    ...priv.ownSealedBids
      .filter((b) => b.year === pub.year)
      .map((b) => `Sealed Bid: #${b.primaryTile} (${formatMoney(b.primaryBid)})${b.backupTile !== null ? ` / backup #${b.backupTile} (${formatMoney(b.backupBid)})` : ''} [${b.status}]`),
    ...priv.ownConstructionOrders
      .filter((o) => o.year === pub.year)
      .map((o) => `Construction (${o.isContractLocked ? 'LOCKED CONTRACT' : 'Ordinary'}): ${o.action} ${o.buildingType ?? ''} on #${o.tileIndex} (${formatMoney(o.totalCost)}) [${o.status}]`),
    ...priv.ownCovertOrders
      .filter((o) => o.year === pub.year)
      .map((o) => `Covert: ${o.action.kind} (${formatMoney(o.feePaid)}) [${o.status}]`),
    ...priv.ownEscrowHolds.map((h) => `Escrow Hold: ${formatMoney(h.amount)} (${h.purpose})`),
  ];
  document.getElementById('private-queue-panel').innerHTML = `
    <h3>My Private Active Queue (${escapeHtml(view.viewerId)})</h3>
    ${
      queueItems.length === 0
        ? '<p class="muted small">No pending private orders or escrow holds.</p>'
        : `<div class="ledger-list">${queueItems.map((it) => `<div class="ledger-row">${escapeHtml(it)}</div>`).join('')}</div>`
    }
  `;

  // Public Ledger
  const recentLedger = pub.publicLedger.slice(-80).reverse();
  document.getElementById('public-ledger-panel').innerHTML = `
    <div class="card-head">
      <h3>Sanitized Public Ledger</h3>
      <span class="mono-tag">${pub.publicLedger.length} events</span>
    </div>
    <div class="ledger-list">
      ${recentLedger
        .map((e) => {
          const tileStr = e.tileIndex !== null ? ` · #${e.tileIndex}` : '';
          const pStr = e.playerId !== null ? ` · ${e.playerId}` : '';
          const detailSummary = Object.entries(e.detail)
            .slice(0, 4)
            .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
            .join(', ');
          return `
            <div class="ledger-row">
              <strong>[Y${e.year}] ${escapeHtml(e.kind)}</strong>${escapeHtml(pStr)}${escapeHtml(tileStr)}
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
      `Drafted Tile #${appState.selectedTileIndex}`,
    );
    return;
  }

  if (action === 'select-role') {
    const role = btn.dataset.role;
    await dispatchCommand(
      { type: 'year0_select_role', playerId: view.viewerId, role },
      `Selected role: ${ROLE_META[role]?.name ?? role}`,
    );
    return;
  }

  if (action === 'select-objective') {
    const objective = btn.dataset.objective;
    await dispatchCommand(
      { type: 'year0_select_objective', playerId: view.viewerId, objective },
      `Locked private objective: ${OBJECTIVE_META[objective]?.name ?? objective}`,
    );
    return;
  }

  if (action === 'inspect-embezzlement') {
    await dispatchCommand(
      { type: 'inspect_embezzlement_log', playerId: view.viewerId },
      'Media Mogul embezzlement inspection unlocked for current term',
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
      showToast('Select a valid counterparty for P2P loan', 'error');
      return;
    }
    if (role !== 'lender' && role !== 'borrower') {
      showToast('Select a valid P2P loan role', 'error');
      return;
    }
    if (!principalRes.ok) {
      showToast('P2P principal must be a positive whole integer', 'error');
      return;
    }
    if (!rateRes.ok) {
      showToast('Annual interest rate must be a whole integer between 0 and 100', 'error');
      return;
    }
    if (!maturityRes.ok) {
      showToast(`Maturity year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`, 'error');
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
        showToast('Selected collateral tile is invalid', 'error');
        return;
      }
      const maxAvail = getUnrestrictedShares(pub, tileRes.value, borrowerId, priv);
      const sharesRes = parseStrictInteger(collatSharesRaw, { min: 1 });
      if (!sharesRes.ok) {
        showToast('Enter a valid positive whole share count for the selected collateral tile', 'error');
        return;
      }
      if (sharesRes.value > maxAvail) {
        showToast(
          `Pledged shares (${sharesRes.value.toLocaleString()}) exceed available shares (${maxAvail.toLocaleString()}) on tile #${tileRes.value}`,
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
      `Sent P2P loan offer (${formatMoney(principalRes.value)})`,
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
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated P2P loan offer');
    return;
  }
  if (action === 'repay-p2p') {
    const loanId = btn.dataset.loanId;
    const input = document.querySelector(`.p2p-repay-input[data-loan-id="${CSS.escape(loanId)}"]`);
    const amountRes = parseStrictInteger(input?.value, { min: 1 });
    if (!amountRes.ok) {
      showToast('Repayment amount must be a positive whole integer', 'error');
      return;
    }
    const ok = await dispatchCommand(
      { type: 'repay_p2p_loan', playerId: view.viewerId, loanId, amount: amountRes.value },
      `Repaid ${formatMoney(amountRes.value)} on P2P loan ${loanId}`,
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
      showToast('Select a valid counterparty for supply contract', 'error');
      return;
    }
    if (!supTileRes.ok || !recTileRes.ok) {
      showToast('Select valid Factory and Store tiles for supply contract', 'error');
      return;
    }
    if (!qtyRes.ok || !priceRes.ok || !penRes.ok) {
      showToast('Supply quantity, annual price, and penalty must be whole integers', 'error');
      return;
    }
    if (!endYearRes.ok) {
      showToast(`End year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`, 'error');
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
      'Sent priority supply contract offer',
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
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated supply contract offer');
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
      showToast('Select a valid hired CEO player', 'error');
      return;
    }
    if (!tileRes.ok || !expRes.ok || !salRes.ok || !pctRes.ok || !spendRes.ok || !bonusThreshRes.ok || !bonusAmtRes.ok) {
      showToast('All CEO delegation amounts, years, and percentages must be valid whole integers', 'error');
      return;
    }
    const delTile = pub.tiles[tileRes.value];
    if (!delTile || delTile.kind === 'corner' || delTile.ownerCEO !== view.viewerId) {
      showToast('Select a valid tile you currently control before sending a CEO delegation offer', 'error');
      return;
    }
    if (bonusAmtRes.value > 0 && bonusThreshRes.value === null) {
      showToast('Bonus amount > 0 requires a valid bonus threshold P', 'error');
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
      `Sent CEO delegation offer for #${tileRes.value}`,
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
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated CEO delegation offer');
    return;
  }
  if (action === 'terminate-delegation') {
    const tileRes = parseStrictInteger(btn.dataset.tile, { min: 0, max: pub.tiles.length - 1 });
    if (!tileRes.ok) return;
    await dispatchCommand(
      { type: 'terminate_ceo_delegation', playerId: view.viewerId, tileIndex: tileRes.value },
      `Terminated CEO delegation on #${tileRes.value}`,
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
      showToast('Select a valid counterparty player', 'error');
      return;
    }
    if (!yearRes.ok) {
      showToast(`Target year must be a whole integer between ${pub.year} and ${pub.config.years.totalYears}`, 'error');
      return;
    }
    const targetYear = yearRes.value;

    if (kind === 'revenue_sharing') {
      const tileRes = parseStrictInteger(paramARaw, { min: 0, max: pub.tiles.length - 1 });
      const pctRes = parseStrictInteger(paramBRaw, { min: 1, max: 100 });
      const upfrontRes = parseStrictInteger(paramC, { allowEmpty: true, emptyDefault: 0, min: 0 });
      if (!tileRes.ok) {
        showToast('Enter a valid whole integer tile index for revenue sharing', 'error');
        return;
      }
      if (!pctRes.ok) {
        showToast('Revenue share % must be a whole integer between 1 and 100', 'error');
        return;
      }
      if (!upfrontRes.ok) {
        showToast('Upfront payment must be a non-negative whole integer', 'error');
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
        'Sent revenue sharing offer',
      );
      return;
    }

    if (kind === 'wager') {
      const stakeRes = parseStrictInteger(paramARaw, { min: 1 });
      if (!stakeRes.ok) {
        showToast('Wager stake must be a positive whole integer', 'error');
        return;
      }
      if (directionRaw !== 'true' && directionRaw !== 'false') {
        showToast('Select a valid wager win direction', 'error');
        return;
      }
      const proposerWinsIfTrue = directionRaw !== 'false';
      let condition = null;
      if (paramC === 'recession_occurs') {
        condition = { kind: 'recession_occurs' };
      } else if (paramC === 'city_revenue_gte') {
        const threshRes = parseStrictInteger(paramBRaw, { min: 0 });
        if (!threshRes.ok) {
          showToast('City revenue threshold must be a non-negative whole integer', 'error');
          return;
        }
        condition = { kind: 'city_revenue_gte', threshold: threshRes.value };
      } else if (paramC === 'tile_profit_gte') {
        const tileRes = parseStrictInteger(targetRaw, { min: 0, max: pub.tiles.length - 1 });
        if (!tileRes.ok) {
          showToast('Specify a valid whole integer tile index in Condition Target for tile_profit_gte', 'error');
          return;
        }
        const threshRes = parseStrictInteger(paramBRaw, { allowNegative: true });
        if (!threshRes.ok) {
          showToast('Specify a valid whole integer profit threshold for tile_profit_gte', 'error');
          return;
        }
        condition = { kind: 'tile_profit_gte', tileIndex: tileRes.value, threshold: threshRes.value };
      } else if (paramC === 'macro_state') {
        if (!['recovery', 'boom', 'overheat', 'recession'].includes(targetRaw)) {
          showToast('Condition Target must be recovery, boom, overheat, or recession', 'error');
          return;
        }
        condition = { kind: 'macro_state', targetMacro: targetRaw };
      } else if (paramC === 'mayor_is') {
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast('Specify a valid player ID in Condition Target for mayor_is', 'error');
          return;
        }
        condition = { kind: 'mayor_is', playerId: targetRaw };
      } else if (paramC === 'event_is') {
        if (!Object.hasOwn(EVENT_META, targetRaw)) {
          showToast('Specify a valid event ID in Condition Target for event_is', 'error');
          return;
        }
        condition = { kind: 'event_is', eventId: targetRaw };
      } else {
        // Strictly reject unsupported wager condition subtypes without sending a fallback (W7-R8).
        showToast(`Unsupported wager condition subtype "${paramC}"`, 'error');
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
        'Sent wager offer',
      );
      return;
    }

    if (kind === 'political_pledge') {
      const consRes = parseStrictInteger(paramARaw, { allowEmpty: true, emptyDefault: 0, min: 0 });
      const penRes = parseStrictInteger(paramBRaw, { allowEmpty: true, emptyDefault: 0, min: 0 });
      if (!consRes.ok) {
        showToast('Consideration must be a non-negative whole integer', 'error');
        return;
      }
      if (!penRes.ok) {
        showToast('Breach penalty must be a non-negative whole integer', 'error');
        return;
      }
      if (directionRaw !== 'true' && directionRaw !== 'false') {
        showToast('Select a valid vote stance', 'error');
        return;
      }
      const approve = directionRaw !== 'false';
      let commitment = null;
      if (paramC === 'not_file_covert_against') {
        // Require a visible, valid player ID target; never silently substitute the sender (W7-R8d).
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast('Specify a valid player ID in Target for not_file_covert_against', 'error');
          return;
        }
        commitment = { kind: 'not_file_covert_against', targetPlayerId: targetRaw };
      } else if (paramC === 'vote_election_for') {
        // Require a visible, valid candidate player ID; never silently substitute the sender (W7-R8d).
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast('Specify a valid candidate player ID in Target for vote_election_for', 'error');
          return;
        }
        commitment = { kind: 'vote_election_for', candidateId: targetRaw };
      } else if (paramC === 'vote_no_confidence') {
        commitment = { kind: 'vote_no_confidence', approve };
      } else if (paramC === 'vote_veto') {
        commitment = { kind: 'vote_veto', approve };
      } else if (paramC === 'vote_antitrust') {
        if (!pub.playerOrder.includes(targetRaw)) {
          showToast('Specify a valid defendant player ID in Target for vote_antitrust', 'error');
          return;
        }
        commitment = { kind: 'vote_antitrust', defendantId: targetRaw, approve };
      } else if (paramC === 'issue_decree') {
        if (!['subsidy', 'inspection', 'stimulus', 'rate_adjustment'].includes(targetRaw)) {
          showToast('Specify subsidy, inspection, stimulus, or rate_adjustment in Target for issue_decree', 'error');
          return;
        }
        commitment = { kind: 'issue_decree', decreeKind: targetRaw };
      } else {
        // Strictly reject unsupported pledge subtypes without falling back to a different commitment (W7-R8).
        showToast(`Unsupported political pledge subtype "${paramC}"`, 'error');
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
        'Sent political pledge offer',
      );
      return;
    }

    showToast(`Unsupported agreement kind "${kind}"`, 'error');
    return;
  }
  if (action === 'accept-revshare' || action === 'reject-revshare' || action === 'cancel-revshare') {
    const cmdType =
      action === 'accept-revshare'
        ? 'accept_revenue_sharing'
        : action === 'reject-revshare'
          ? 'reject_revenue_sharing'
          : 'cancel_revenue_sharing';
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated revenue sharing offer');
    return;
  }
  if (action === 'accept-wager' || action === 'reject-wager' || action === 'cancel-wager') {
    const cmdType =
      action === 'accept-wager'
        ? 'accept_wager'
        : action === 'reject-wager'
          ? 'reject_wager'
          : 'cancel_wager';
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated wager offer');
    return;
  }
  if (action === 'accept-pledge' || action === 'reject-pledge' || action === 'cancel-pledge') {
    const cmdType =
      action === 'accept-pledge'
        ? 'accept_political_pledge'
        : action === 'reject-pledge'
          ? 'reject_political_pledge'
          : 'cancel_political_pledge';
    await dispatchCommand({ type: cmdType, playerId: view.viewerId, offerId: btn.dataset.offerId }, 'Updated political pledge offer');
    return;
  }

  if (action === 'preview-sealed-bid' || action === 'submit-sealed-bid') {
    const primaryRes = parseStrictInteger(document.getElementById('input-primary-bid')?.value, { min: 1 });
    if (!primaryRes.ok) {
      showToast('Primary bid must be a positive whole integer', 'error');
      return;
    }
    const backupTileRaw = String(document.getElementById('input-backup-tile')?.value ?? '').trim();
    let backupFields = {};
    if (backupTileRaw !== '') {
      const bTileRes = parseStrictInteger(backupTileRaw, { min: 0, max: pub.tiles.length - 1 });
      const bBidRes = parseStrictInteger(document.getElementById('input-backup-bid')?.value, { min: 1 });
      if (!bTileRes.ok || !bBidRes.ok) {
        showToast('Backup tile and backup bid must be valid positive whole integers', 'error');
        return;
      }
      backupFields = { backupTile: bTileRes.value, backupBid: bBidRes.value };
    }
    const cmd = {
      type: 'submit_sealed_bid',
      playerId: view.viewerId,
      primaryTile: appState.selectedTileIndex,
      primaryBid: primaryRes.value,
      ...backupFields,
    };
    if (action === 'preview-sealed-bid') {
      await runPreview(cmd, `Sealed Bid on #${appState.selectedTileIndex} (${formatMoney(primaryRes.value)})`);
    } else {
      const ok = await dispatchCommand(cmd, `Submitted sealed bid on #${appState.selectedTileIndex}`);
      if (ok) {
        appState.sealedBidForm = defaultSealedBidForm();
        renderTileTab();
      }
    }
    return;
  }

  if (action === 'preview-build' || action === 'submit-build') {
    const buildAction = document.getElementById('input-build-action').value;
    const bType = document.getElementById('input-build-type').value;
    const cmd = {
      type: 'submit_construction',
      playerId: view.viewerId,
      tileIndex: appState.selectedTileIndex,
      action: buildAction,
      ...(buildAction === 'build' ? { buildingType: bType } : {}),
    };
    if (action === 'preview-build') {
      await runPreview(cmd, `${buildAction.toUpperCase()} ${bType} on #${appState.selectedTileIndex}`);
    } else {
      await dispatchCommand(cmd, `Queued ${buildAction} on #${appState.selectedTileIndex}`);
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
      'Recorded demolish vote',
    );
    return;
  }

  if (action === 'submit-liq-bid') {
    const lotId = btn.dataset.lotId;
    const tileRes = parseStrictInteger(btn.dataset.tile, { min: 0, max: pub.tiles.length - 1 });
    const input = document.querySelector(`.liq-bid-amount[data-lot-id="${CSS.escape(lotId)}"]`);
    const bidRes = parseStrictInteger(input?.value, { min: 1 });
    if (!tileRes.ok || !bidRes.ok) {
      showToast('Liquidation bid must be a positive whole integer', 'error');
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
      `Submitted liquidation bid ${formatMoney(bidRes.value)} on #${tileRes.value}`,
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
      showToast('Auto-Fund limit must be a non-negative whole integer', 'error');
      return;
    }
    const ok = await dispatchCommand(
      { type: 'set_auto_fund_limit', playerId: view.viewerId, limit: limitRes.value },
      `Updated Auto-Fund Limit to ${formatMoney(limitRes.value)}`,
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
      showToast('Co-investment tile and max contribution must be valid whole integers', 'error');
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
      `Approved up to ${formatMoney(maxRes.value)} co-investment for ${orderingPlayerId}`,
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
      showToast('Select a valid counterparty for direct share trade', 'error');
      return;
    }
    if (!tileRes.ok || !shareRes.ok || !priceRes.ok) {
      showToast('Trade tile, share count, and cash price must be valid whole integers', 'error');
      return;
    }
    const tileIndex = tileRes.value;
    const shareAmount = shareRes.value;
    const cashPrice = priceRes.value;
    const sellerId = role === 'sell' ? view.viewerId : counterpartyId;
    const buyerId = role === 'sell' ? counterpartyId : view.viewerId;
    const maxAvailableShares = getUnrestrictedShares(pub, tileIndex, sellerId, priv);
    if (maxAvailableShares <= 0) {
      showToast('Selected tile no longer has eligible shares for this seller; select another tile', 'error');
      return;
    }
    if (shareAmount > maxAvailableShares) {
      showToast(
        `Requested ${shareAmount.toLocaleString()} shares exceeds ${maxAvailableShares.toLocaleString()} known free shares on #${tileIndex}; adjust quantity before sending`,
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
      await runPreview(
        [proposeCmd, { type: 'accept_direct_trade', playerId: counterpartyId, offerId: predictedId }],
        `Direct Trade: ${sellerId} → ${buyerId} (${shareAmount.toLocaleString()} sh on #${tileIndex} for ${formatMoney(cashPrice)})`,
      );
    } else {
      await dispatchCommand(proposeCmd, `Sent direct trade offer to ${getPlayerName(pub, counterpartyId)}`);
    }
    return;
  }

  if (action === 'preview-accept-trade') {
    const offerId = btn.dataset.offerId;
    await runPreview(
      { type: 'accept_direct_trade', playerId: view.viewerId, offerId },
      `Accept Direct Trade (${offerId})`,
    );
    return;
  }
  if (action === 'accept-trade') {
    await dispatchCommand(
      { type: 'accept_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Direct trade executed!',
    );
    return;
  }
  if (action === 'reject-trade') {
    await dispatchCommand(
      { type: 'reject_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Direct trade rejected',
    );
    return;
  }
  if (action === 'cancel-trade') {
    await dispatchCommand(
      { type: 'cancel_direct_trade', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Direct trade cancelled',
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
      showToast('Select a valid counterparty for conditional construction', 'error');
      return;
    }
    if (!tileRes.ok || !funderRes.ok) {
      showToast('Contract tile and funder contribution must be valid whole integers', 'error');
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
      showToast('Selected tile is no longer eligible for this builder; select another tile', 'error');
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
        `Funder contribution (${formatMoney(funderContribution)}) exceeds effective project cost (${formatMoney(effectiveTotalCost)}); reduce contribution before sending`,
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
      await runPreview(
        [
          proposeCmd,
          { type: 'accept_conditional_construction', playerId: counterpartyId, offerId: predictedId },
        ],
        `Conditional Construction: ${buildAct.toUpperCase()} ${buildingType} on #${tileIndex} (Funder ${funderPlayerId} pays ${formatMoney(funderContribution)})`,
      );
    } else {
      await dispatchCommand(
        proposeCmd,
        `Sent conditional construction offer to ${getPlayerName(pub, counterpartyId)}`,
      );
    }
    return;
  }

  if (action === 'preview-accept-contract') {
    const offerId = btn.dataset.offerId;
    await runPreview(
      { type: 'accept_conditional_construction', playerId: view.viewerId, offerId },
      `Sign Conditional Construction (${offerId})`,
    );
    return;
  }
  if (action === 'accept-contract') {
    await dispatchCommand(
      { type: 'accept_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Conditional construction contract signed & locked through Step 2!',
    );
    return;
  }
  if (action === 'reject-contract') {
    await dispatchCommand(
      { type: 'reject_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Conditional construction offer rejected',
    );
    return;
  }
  if (action === 'cancel-contract') {
    await dispatchCommand(
      { type: 'cancel_conditional_construction', playerId: view.viewerId, offerId: btn.dataset.offerId },
      'Conditional construction offer cancelled',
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
      showToast('Select Public Table or a valid player recipient before sending', 'error');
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
      showToast('Bank transaction amount must be a positive whole integer', 'error');
      return;
    }
    await dispatchCommand(
      { type: action === 'bank-borrow' ? 'bank_borrow' : 'bank_repay', playerId: view.viewerId, amount: amountRes.value },
      `${action === 'bank-borrow' ? 'Borrowed' : 'Repaid'} ${formatMoney(amountRes.value)}`,
    );
    return;
  }
  if (action === 'buy-insurance') {
    await dispatchCommand(
      { type: 'buy_insurance', playerId: view.viewerId },
      'Purchased recession insurance policy',
    );
    return;
  }

  // ---- Politics & Covert ----
  if (action === 'submit-election-ballot') {
    const candidateId = String(document.getElementById('election-candidate')?.value ?? '').trim();
    if (!pub.playerOrder.includes(candidateId)) {
      showToast('Select a valid eligible candidate before casting your ballot', 'error');
      return;
    }
    const spendRes = parseStrictInteger(document.getElementById('election-spend')?.value, {
      allowEmpty: true,
      emptyDefault: 0,
      min: 0,
    });
    if (!spendRes.ok) {
      showToast('Campaign spend must be a non-negative whole integer', 'error');
      return;
    }
    await dispatchCommand(
      { type: 'submit_election_bid', playerId: view.viewerId, candidateId, campaignSpend: spendRes.value },
      'Submitted secret election ballot',
    );
    return;
  }

  if (action === 'issue-decree') {
    const kind = String(document.getElementById('decree-kind')?.value ?? '').trim();
    const targetVal = String(document.getElementById('decree-target')?.value ?? '').trim();
    let decree;
    if (kind === 'subsidy' || kind === 'inspection') {
      if (!['Q1', 'Q2', 'Q3', 'Q4', 'R', 'I', 'C', 'P'].includes(targetVal)) {
        showToast('Select a valid district (Q1–Q4) or building type (R/I/C/P) target for this decree', 'error');
        return;
      }
      const targetType = ['Q1', 'Q2', 'Q3', 'Q4'].includes(targetVal) ? 'district' : 'building';
      decree = { kind, targetType, target: targetVal };
    } else if (kind === 'stimulus' || kind === 'embezzlement') {
      const amtRes = parseStrictInteger(document.getElementById('decree-amount')?.value, { min: 1 });
      if (!amtRes.ok) {
        showToast('Decree amount must be a positive whole integer', 'error');
        return;
      }
      decree = { kind, amount: amtRes.value };
    } else if (kind === 'rate_adjustment') {
      if (targetVal !== '2' && targetVal !== '-2') {
        showToast('Select +2pp or -2pp as the target for a rate adjustment decree', 'error');
        return;
      }
      decree = { kind: 'rate_adjustment', deltaPct: targetVal === '-2' ? -2 : 2 };
    } else {
      showToast(`Unsupported decree kind "${kind}"`, 'error');
      return;
    }
    await dispatchCommand(
      { type: 'issue_mayor_decree', playerId: view.viewerId, decree },
      `Issued ${kind} decree`,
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
      'Recorded veto vote',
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
      'Recorded no-confidence vote',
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
      `Recorded antitrust vote on ${btn.dataset.defendant}`,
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
        showToast('Select a valid tile target before submitting this covert action', 'error');
        return;
      }
      covertAction = { kind, tileIndex: tileRes.value };
    } else if (kind === 'antitrust') {
      const defendantId = targetVal.startsWith('player:') ? targetVal.slice(7) : '';
      if (!pub.playerOrder.includes(defendantId) || defendantId === view.viewerId) {
        showToast('Select a valid player defendant before filing antitrust', 'error');
        return;
      }
      covertAction = { kind: 'antitrust', defendantId };
    } else if (kind === 'audit' || kind === 'no_confidence') {
      covertAction = { kind };
    } else {
      showToast(`Unsupported covert action "${kind}"`, 'error');
      return;
    }
    await dispatchCommand(
      { type: 'submit_covert_action', playerId: view.viewerId, action: covertAction },
      `Submitted covert ${kind} order`,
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
      showToast('Copied your private seat reconnect token to clipboard', 'success');
    } catch {
      showToast('Clipboard access unavailable — grant clipboard permission to copy your seat token', 'info');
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
    appState.selectedTileIndex = Number.parseInt(tileBtn.dataset.tileIndex, 10);
    renderBoardRing();
    renderTileTab();
  });

  // Desk tab switcher
  document.querySelector('.desk-tabs').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.desk-tab');
    if (!tabBtn) return;
    appState.activeTab = tabBtn.dataset.tab;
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
        showToast('All human players are ready — click Advance to proceed!', 'success');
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
      showToast(`Bots executed ${data.actionsExecuted} action(s)`, 'info');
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
      showToast(`[${data.error?.code ?? 'ERROR'}] ${data.error?.message ?? 'Cannot advance'}`, 'error');
      return;
    }
    appState.preview = null;
    if (data.view) applyViewPayload(data.view);
    if (data.executedCommand === 'bot_public_motion_opened') {
      showToast(
        'Bots filed a new public motion — review & vote in Bank & Politics, then mark Ready again.',
        'info',
      );
    } else {
      showToast(`Executed ${data.executedCommand} → ${stageDisplayLabel(data.stage)}`, 'success');
    }
  });

  document.getElementById('btn-clear-preview').addEventListener('click', () => {
    appState.preview = null;
    renderPreviewPanel();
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
      showToast(data.error?.message ?? 'Replay export failed', 'error');
      return;
    }
    appState.replayExportGameId = reqGameId;
    document.getElementById('replay-modal-title').textContent = `Verified Replay · ${reqGameId}`;
    document.getElementById('replay-modal-meta').textContent =
      `Deterministic round-trip: ${data.verified ? 'VERIFIED OK' : 'MISMATCH'} · ${data.commandCount} commands · ${data.ledgerCount} ledger entries`;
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
    document.getElementById('replay-modal-title').textContent = 'Import & Verify Replay JSON';
    document.getElementById('replay-modal-meta').textContent =
      'Paste any Wave 01–08 ReplayBundle JSON to replay deterministically and open at the final state.';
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
      showToast('Copied replay JSON to clipboard', 'success');
    } catch {
      textarea.select();
      showToast('Select and copy JSON manually', 'info');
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
      showToast(data.error?.message ?? 'Invalid replay bundle', 'error');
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
    showToast(`Imported & verified replay as ${data.imported.gameId}`, 'success');
  });

  // Live 1-second phase clock tick
  setInterval(updateClockDisplay, 1000);
}

// ==================== BOOT ====================
renderSetupRoster();
wireEvents();
refreshActiveSessionsList();
