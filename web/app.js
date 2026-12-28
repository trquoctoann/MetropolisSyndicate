// Metropolis Syndicate · Wave 06 Browser Prototype Client
// Pure browser ES module communicating with the authoritative Node HTTP server.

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

function defaultTradeForm() {
  return {
    counterpartyId: '',
    role: 'sell',
    tileIndex: null,
    shareAmount: 2500,
    cashPrice: 250,
  };
}

function defaultContractForm() {
  return {
    counterpartyId: '',
    role: 'builder',
    tileIndex: null,
    action: 'build',
    buildingType: 'I',
    funderContribution: 100,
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
};

/**
 * Clears all unsent viewer drafts, selections, chat text, and forecasts on seat handoff
 * or game switch so no player ever inherits another player's private negotiating terms (W6-R2).
 */
function resetDraftForms() {
  appState.tradeForm = defaultTradeForm();
  appState.contractForm = defaultContractForm();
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

/**
 * Scrubs all viewer-private DOM containers and notifications before a seat handoff or lobby
 * exit so stale balances, offers, toasts, or private desks can never leak (W6-R2b, W6-R2c).
 */
function clearPrivateDeskDom() {
  appState.view = null;
  appState.replayExportGameId = null;
  appState.replayExportSeq += 1;
  clearToasts();
  const replayModal = document.getElementById('replay-modal');
  if (replayModal) replayModal.classList.add('hidden');
  const replayTa = document.getElementById('replay-json-textarea');
  if (replayTa && replayTa.readOnly) replayTa.value = '';
  const clearIds = [
    'viewer-private-strip',
    'direct-trade-panel',
    'conditional-contract-panel',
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

function computeTileBook(tile, config) {
  if (!tile || tile.kind === 'corner') return 0;
  const listCost =
    tile.building && config?.buildings?.[tile.building.type]
      ? config.buildings[tile.building.type].listPrices[tile.building.level - 1] ?? 0
      : 0;
  return (tile.basePrice * (20 + tile.attraction) + 14 * listCost) / 20;
}

function getUnrestrictedShares(pub, tileIndex, playerId) {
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
  return Math.max(0, owned - locked);
}

function getPlayerName(pub, pid) {
  if (!pid) return 'None';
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
      return 'Year 0 Draft';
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
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  return { status: res.status, data };
}

function applyViewPayload(view) {
  appState.view = view;
  appState.gameId = view.gameId;
  appState.viewerId = view.viewerId;
  appState.clockAnchorMs = Date.now();
  appState.clockBaseRemaining = view.clock.remainingSeconds;
  appState.clockBaseElapsed = view.clock.elapsedSeconds;
  appState.clockSyncedStageKey = '';
  renderGameView();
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
  document.getElementById('btn-create-game').textContent = `Launch ${count}-Player Table`;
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
          <button class="btn btn-secondary btn-sm btn-join-session" data-game-id="${escapeHtml(g.gameId)}" type="button">
            Open
          </button>
        </div>
      </div>
    `;
    })
    .join('');
}

async function createNewGameFromSetup() {
  const seats = appState.setupSeats.slice(0, appState.setupSeatCount).map((s, idx) => ({
    id: `p${idx + 1}`,
    name: s.name.trim() || `Player ${idx + 1}`,
    kind: s.kind,
    ...(s.kind === 'bot' ? { botStrategy: s.botStrategy } : {}),
  }));
  const payload = {
    seed: document.getElementById('setup-seed').value.trim() || 'wave06-playtest-01',
    seats,
    hotseatPrivacy: document.getElementById('setup-hotseat-privacy').checked,
    rules: {
      creditCheckMode: document.getElementById('setup-credit-mode').value,
      antitrustRevenueBasis: document.getElementById('setup-antitrust-basis').value,
      antitrustIncludeHubs: document.getElementById('setup-antitrust-hubs').checked,
    },
    modules: {
      insuranceEnabled: document.getElementById('setup-insurance-enabled').checked,
      politicsEnabled: document.getElementById('setup-politics-enabled').checked,
    },
  };
  const createEpoch = bumpNavigationEpoch();
  const { data } = await apiJson('/api/games', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (createEpoch !== appState.navigationEpoch) return;
  if (!data.ok) {
    showToast(data.error?.message ?? 'Failed to create game', 'error');
    return;
  }
  resetCurtainState();
  resetDraftForms();
  clearPrivateDeskDom();
  appState.activeTab = 'tile';
  document.getElementById('privacy-curtain').classList.add('hidden');
  document.getElementById('setup-view').classList.add('hidden');
  document.getElementById('game-view').classList.remove('hidden');
  applyViewPayload(data.view);
  showToast(`Started ${data.created.gameId} (${seats.length} players)`, 'success');
}

// ==================== GAME VIEW RENDERING ====================

function renderGameView() {
  const view = appState.view;
  if (!view) return;
  const pub = view.publicState;
  const priv = view.privateState;

  // Top HUD
  document.getElementById('hud-game-id').textContent = view.gameId;
  document.getElementById('hud-year-phase').textContent = `Year ${pub.year} · ${stageDisplayLabel(view.clock.stage)}`;

  const macroEl = document.getElementById('hud-macro-badge');
  macroEl.textContent = pub.macroState;
  macroEl.className = `macro-pill macro-${pub.macroState}`;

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
  const readyBtn = document.getElementById('btn-toggle-ready');
  const humanSeats = view.seats.filter((s) => s.kind === 'human');
  const readyHumans = humanSeats.filter((s) => s.ready).length;
  readyBtn.textContent = currentSeat?.ready
    ? `Ready ✓ (${readyHumans}/${humanSeats.length})`
    : `Ready (${readyHumans}/${humanSeats.length})`;
  readyBtn.disabled = !currentSeat || currentSeat.kind !== 'human' || pub.phase === 'game_over';

  const advBtn = document.getElementById('btn-advance-stage');
  advBtn.textContent = advanceButtonLabel(view.clock.stage);
  advBtn.disabled = pub.phase === 'game_over';

  const hasBots = view.seats.some((s) => s.kind === 'bot');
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

  // Seat Switcher (W6-R1: keep bot desks non-selectable during live play when humans are seated)
  const switcherEl = document.getElementById('seat-switcher');
  const hasHumans = humanSeats.length > 0;
  switcherEl.innerHTML = view.seats
    .map((s) => {
      const isActive = s.id === view.viewerId;
      const isMayor = pub.activeMayorId === s.id;
      const draftActive =
        pub.phase === 'year0_land_draft' && pub.draftOrder[pub.draftCursor] === s.id;
      const botLocked = hasHumans && pub.phase !== 'game_over' && s.kind === 'bot';
      if (botLocked) {
        return `
          <span
            class="seat-btn bot-seat"
            aria-disabled="true"
            title="Bot private desk is hidden during active play"
          >
            <span>${escapeHtml(s.name)}</span>
            <span class="muted small">(Bot)</span>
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
  privStrip.innerHTML = `
    <span class="metric-chip"><span class="k">Cash</span><span class="v v-pos">${formatMoney(priv.cash)}</span></span>
    <span class="metric-chip"><span class="k">Locked</span><span class="v">${formatMoney(priv.lockedCash)}</span></span>
    <span class="metric-chip"><span class="k">Free</span><span class="v v-pos">${formatMoney(priv.freeCash)}</span></span>
    <span class="metric-chip"><span class="k">Debt/Max</span><span class="v ${debtClass}">${formatMoney(priv.bankDebt)} / ${formatMoney(view.viewerMaxDebt)}</span></span>
    <span class="metric-chip"><span class="k">AP</span><span class="v">${priv.apRemaining}</span></span>
    <span class="metric-chip"><span class="k">NetWorth</span><span class="v">${formatMoney(nwVal)}</span></span>
    <span class="metric-chip"><span class="k">AutoFund</span><span class="v">${formatMoney(priv.autoFundLimit)}</span></span>
  `;

  // Open bilateral offer notification badge
  const openIncoming =
    priv.ownDirectTradeOffers.filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId)
      .length +
    priv.ownConditionalConstructionOffers.filter(
      (o) => o.status === 'open' && o.counterpartyId === view.viewerId,
    ).length;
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
      if (pub.activeMayorId === pid) badges.push('Mayor');
      if (p.antitrustMonitored) badges.push('Monitored');
      if (p.loanBanYears > 0) badges.push(`Ban:${p.loanBanYears}y`);
      if (p.bankruptcyCount > 0) badges.push(`Ch11×${p.bankruptcyCount}`);
      return `
        <tr class="${pid === view.viewerId ? 'is-viewer-row' : ''}">
          <td><strong>${escapeHtml(p.name)}</strong> <span class="muted small">(${escapeHtml(pid)})</span></td>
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
      const unres = getUnrestrictedShares(pub, tile.index, pid);
      const lockedNote = unres < amt ? ` (${amt - unres} antitrust locked)` : '';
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
  } else if (isPhase2Open(view)) {
    let html = '<h3>Tile Actions (Phase 2)</h3>';

    // Option A: Sealed Bid on unowned buildable/hub tile
    if (tile.kind !== 'corner' && tile.totalShares === 0) {
      const minBid = Math.ceil(0.8 * tile.basePrice);
      const unownedTiles = pub.tiles.filter(
        (t) => t.kind !== 'corner' && t.totalShares === 0 && t.index !== tile.index,
      );
      html += `
        <p class="muted small">Sealed Auction (1 AP) · Min Bid: <strong>${formatMoney(minBid)}</strong></p>
        <div class="form-row-2">
          <label class="field">
            <span>Primary Bid (#${tile.index})</span>
            <input id="input-primary-bid" type="number" min="${minBid}" step="10" value="${tile.basePrice}" />
          </label>
          <label class="field">
            <span>Backup Tile (Optional)</span>
            <select id="input-backup-tile">
              <option value="">None</option>
              ${unownedTiles.map((t) => `<option value="${t.index}">#${t.index} ${escapeHtml(t.name)} (min ${formatMoney(Math.ceil(0.8 * t.basePrice))})</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="form-row-2">
          <label class="field">
            <span>Backup Bid ($)</span>
            <input id="input-backup-bid" type="number" min="0" step="10" value="0" />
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
      const upgradeCost = canUpgrade
        ? bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1]
        : 0;
      const approvals = priv.ownCoInvestorApprovals.filter(
        (a) =>
          a.year === pub.year &&
          a.tileIndex === tile.index &&
          a.orderingPlayerId === view.viewerId &&
          a.consumedByOrderId === null,
      );
      html += `
        <p class="muted small">Construction Order (1 AP) · You are Acting CEO of #${tile.index}.</p>
        <div class="form-row-2">
          <label class="field">
            <span>Action</span>
            <select id="input-build-action">
              ${!hasBuilding ? '<option value="build">Build Level 1</option>' : ''}
              ${canUpgrade ? `<option value="upgrade">Upgrade to ${tile.building.type}${tile.building.level + 1} (${formatMoney(upgradeCost)})</option>` : ''}
              ${hasBuilding ? '<option value="demolish">Demolish (needs >50% vote)</option>' : ''}
            </select>
          </label>
          <label class="field">
            <span>Building Type</span>
            <select id="input-build-type" ${hasBuilding ? 'disabled' : ''}>
              ${Object.entries(BUILDING_LABELS)
                .map(([k, lbl]) => {
                  const cost = pub.config.buildings[k].listPrices[0];
                  const sel = hasBuilding && tile.building.type === k ? 'selected' : '';
                  return `<option value="${k}" ${sel}>${lbl} · ${formatMoney(cost)}</option>`;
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
        floor: l.floorPrice,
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
          label: `Antitrust Lot (${l.defendantId}) · Tile #${l.tileIndex}`,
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
            return `
              <div class="offer-card status-open">
                <div class="offer-head">
                  <strong>${escapeHtml(lot.label)}</strong>
                  <span class="small mono">${lot.shares.toLocaleString()} sh</span>
                </div>
                <div class="small muted">Floor: ${formatMoney(lot.floor)} · Top Bid: ${topBid > 0 ? formatMoney(topBid) : 'None'}</div>
                <div class="form-row-2" style="margin-top:6px;margin-bottom:0">
                  <input type="number" class="liq-bid-amount" data-lot-id="${escapeHtml(lot.lotId)}" min="${lot.floor}" step="10" value="${suggest}" />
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
  autoCard.innerHTML = `
    <h3>Auto-Fund Limit &amp; Co-Invest</h3>
    <div class="form-row-2">
      <label class="field">
        <span>Auto-Fund Limit ($)</span>
        <input id="input-autofund-limit" type="number" min="0" step="50" value="${priv.autoFundLimit}" />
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
            ${otherPlayers.map((pid) => `<option value="${escapeHtml(pid)}">${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Tile</span>
          <select id="input-coapprove-tile">
            ${buildableOwnedTiles.map((t) => `<option value="${t.index}">#${t.index} ${escapeHtml(t.name)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="form-row-3">
        <label class="field">
          <span>Action</span>
          <select id="input-coapprove-action">
            <option value="build">build</option>
            <option value="upgrade">upgrade</option>
          </select>
        </label>
        <label class="field">
          <span>Type</span>
          <select id="input-coapprove-type">
            <option value="R">R</option>
            <option value="I">I</option>
            <option value="C">C</option>
            <option value="P">P</option>
          </select>
        </label>
        <label class="field">
          <span>Max ($)</span>
          <input id="input-coapprove-max" type="number" min="1" step="10" value="100" />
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
    (t) => t.kind !== 'corner' && getUnrestrictedShares(pub, t.index, tradeSellerId) > 0,
  );
  if (
    !tradeEligibleTiles.some((t) => t.index === appState.tradeForm.tileIndex)
  ) {
    appState.tradeForm.tileIndex = tradeEligibleTiles[0]?.index ?? null;
  }
  const selectedTradeTile =
    appState.tradeForm.tileIndex !== null ? pub.tiles[appState.tradeForm.tileIndex] : null;
  const maxTradeShares = selectedTradeTile
    ? getUnrestrictedShares(pub, selectedTradeTile.index, tradeSellerId)
    : 0;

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
              : tradeEligibleTiles
                  .map((t) => {
                    const avail = getUnrestrictedShares(pub, t.index, tradeSellerId);
                    return `<option value="${t.index}" ${appState.tradeForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (${avail.toLocaleString()} sh)</option>`;
                  })
                  .join('')
          }
        </select>
      </label>
      <label class="field">
        <span>Shares</span>
        <input id="trade-shares" type="number" min="1" max="${Math.max(1, maxTradeShares)}" step="500" value="${Math.min(Math.max(1, appState.tradeForm.shareAmount), Math.max(1, maxTradeShares))}" />
      </label>
      <label class="field">
        <span>Cash Price ($)</span>
        <input id="trade-price" type="number" min="0" step="25" value="${appState.tradeForm.cashPrice}" />
      </label>
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-trade" ${canNegotiate && tradeEligibleTiles.length > 0 ? '' : 'disabled'}>Preview Trade Impact</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-trade" ${canNegotiate && tradeEligibleTiles.length > 0 ? '' : 'disabled'}>Send Trade Offer</button>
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
  if (!contractTiles.some((t) => t.index === appState.contractForm.tileIndex)) {
    appState.contractForm.tileIndex = contractTiles[0]?.index ?? null;
  }
  const cTile =
    appState.contractForm.tileIndex !== null ? pub.tiles[appState.contractForm.tileIndex] : null;
  if (cTile) {
    if (cTile.building === null) {
      appState.contractForm.action = 'build';
    } else {
      appState.contractForm.action = 'upgrade';
      appState.contractForm.buildingType = cTile.building.type;
    }
  }
  let contractTotalCost = 0;
  if (cTile) {
    const bCfg = pub.config.buildings[appState.contractForm.buildingType];
    if (cTile.building === null) {
      contractTotalCost = bCfg.listPrices[0];
    } else if (cTile.building.level < bCfg.maxLevel) {
      contractTotalCost =
        bCfg.listPrices[cTile.building.level] - bCfg.listPrices[cTile.building.level - 1];
    }
  }
  const clampedFunder =
    contractTotalCost > 0
      ? Math.min(Math.max(1, appState.contractForm.funderContribution), contractTotalCost)
      : 1;
  const builderShortfall = Math.max(0, contractTotalCost - clampedFunder);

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
              : contractTiles
                  .map(
                    (t) =>
                      `<option value="${t.index}" ${appState.contractForm.tileIndex === t.index ? 'selected' : ''}>#${t.index} ${escapeHtml(t.name)} (${t.building ? `${t.building.type}${t.building.level}` : 'Empty'})</option>`,
                  )
                  .join('')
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
        <input id="contract-funder-amount" type="number" min="1" max="${Math.max(1, contractTotalCost)}" step="10" value="${clampedFunder}" />
      </label>
    </div>
    <div class="small muted" style="margin-bottom:6px">
      ${
        contractTotalCost > 0
          ? `Action: <strong>${appState.contractForm.action.toUpperCase()} ${appState.contractForm.buildingType}</strong> · Total Cost: <strong>${formatMoney(contractTotalCost)}</strong> · Builder Shortfall: <strong>${formatMoney(builderShortfall)}</strong> + 1 AP`
          : 'Select an eligible plot (acquired before this year and below max level).'
      }
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-secondary btn-sm" data-action="preview-propose-contract" ${canNegotiate && contractTotalCost > 0 ? '' : 'disabled'}>Preview Contract Impact</button>
      <button type="button" class="btn btn-primary btn-sm" data-action="propose-contract" ${canNegotiate && contractTotalCost > 0 ? '' : 'disabled'}>Send Contract Offer</button>
    </div>
    <div class="offer-list">${contractOffersHtml}</div>
  `;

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

  document.getElementById('chat-panel').innerHTML = `
    <h3>Negotiation Chat (Table &amp; Private DMs)</h3>
    <div class="chat-log" id="chat-log-scroll">${chatHtml}</div>
    <div class="form-row-2" style="margin-bottom:6px">
      <select id="chat-recipient">
        <option value="">All Players (Public Table)</option>
        ${others.map((pid) => `<option value="${escapeHtml(pid)}">Private DM → ${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
      </select>
      <input id="chat-input" type="text" maxlength="300" placeholder="Propose a deal or message..." />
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
  const effectiveRate =
    baseRate +
    creditSpread +
    pub.activePolicyEffects.rateAdjustmentPct -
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
      <input id="bank-amount" type="number" min="1" step="50" value="200" />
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
        <span class="mono-tag">${pub.activeMayorId ? `Mayor: ${pub.activeMayorId}` : 'Vacant'}</span>
      </div>
    `;

    // Election Ballot
    if (pub.electionPending && !pub.electionResolved) {
      const eligible = pub.playerOrder.filter((pid) => pub.publicPlayers[pid].consecutiveMayorTerms < 2);
      const alreadyVoted = priv.ownElectionBallots.some((b) => b.year === pub.year);
      polHtml += `
        <div class="offer-card status-open">
          <strong>Year ${pub.year} Secret Election Ballot</strong>
          <div class="form-row-2" style="margin-top:6px">
            <label class="field">
              <span>Candidate</span>
              <select id="election-candidate">
                ${eligible.map((pid) => `<option value="${escapeHtml(pid)}">${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Campaign Spend</span>
              <select id="election-spend">
                <option value="0">$0 (+0 votes)</option>
                <option value="100">$100 (+1 vote)</option>
                <option value="400">$400 (+2 votes)</option>
                <option value="900">$900 (+3 votes)</option>
              </select>
            </label>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="submit-election-ballot" ${isHuman && !alreadyVoted ? '' : 'disabled'}>
            ${alreadyVoted ? 'Ballot Submitted' : 'Cast Secret Ballot'}
          </button>
        </div>
      `;
    }

    // Mayor Decrees (visible only to sitting Mayor during the Phase 1 decree stage — W6-R3i)
    if (pub.activeMayorId === view.viewerId && canDecree) {
      const targetOpts = ['Q1', 'Q2', 'Q3', 'Q4', 'R', 'I', 'C', 'P']
        .map((v) => `<option value="${v}">${v}</option>`)
        .join('');
      polHtml += `
        <div class="offer-card" style="margin-top:8px">
          <strong>Mayor Decree Console (Actual Budget: ${formatMoney(priv.actualCityBudget ?? 0)})</strong>
          <div class="form-row-3" style="margin-top:6px">
            <label class="field">
              <span>Decree</span>
              <select id="decree-kind">
                <option value="subsidy">Major: Subsidy ($200)</option>
                <option value="inspection">Major: Inspection (0.85×)</option>
                <option value="stimulus">Major: Stimulus</option>
                <option value="rate_adjustment">Minor: Rate ±2pp</option>
                <option value="embezzlement">Minor: Embezzlement (Secret)</option>
              </select>
            </label>
            <label class="field">
              <span>Target / Dir</span>
              <select id="decree-target">${targetOpts}<option value="2">+2pp</option><option value="-2">-2pp</option></select>
            </label>
            <label class="field">
              <span>Amount ($)</span>
              <input id="decree-amount" type="number" min="0" step="50" value="200" />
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
          <div class="small"><strong>No-Confidence Motion vs ${escapeHtml(pub.openNoConfidenceMotion.targetMayorId)}</strong> (${pub.openNoConfidenceMotion.yesCount}/${pub.openNoConfidenceMotion.threshold})</div>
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
          <div class="small"><strong>Antitrust Case vs ${escapeHtml(c.defendantId)}</strong> (${c.yesCount}/${c.threshold})</div>
          <div class="offer-actions">
            <button type="button" class="btn btn-danger btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="true" ${canPhase2 ? '' : 'disabled'}>Vote Forced Sale</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="vote-antitrust" data-defendant="${escapeHtml(c.defendantId)}" data-approve="false" ${canPhase2 ? '' : 'disabled'}>Vote Against</button>
          </div>
        </div>
      `;
    }
    polPanel.innerHTML = polHtml;
  }

  // Covert Actions Card
  const covPanel = document.getElementById('covert-panel');
  if (!pub.config.modules.politicsEnabled) {
    covPanel.innerHTML = '<h3>Covert Actions</h3><p class="muted small">Disabled with politics module.</p>';
  } else {
    const others = pub.playerOrder.filter((pid) => pid !== view.viewerId);
    const tileOpts = pub.tiles
      .filter((t) => t.kind !== 'corner' && t.totalShares > 0)
      .map((t) => `<option value="${t.index}">#${t.index} ${escapeHtml(t.name)} (${t.ownerCEO ?? 'Bank'})</option>`)
      .join('');
    covPanel.innerHTML = `
      <h3>Covert Actions (1 AP)</h3>
      <div class="form-row-2">
        <label class="field">
          <span>Action</span>
          <select id="covert-kind">
            <option value="security">Internal Security ($150)</option>
            <option value="strike">Strike Target Tile</option>
            <option value="audit">Audit Mayor ($250)</option>
            <option value="no_confidence">File No-Confidence ($300)</option>
            <option value="antitrust">File Antitrust ($300)</option>
          </select>
        </label>
        <label class="field">
          <span>Target Tile / Defendant</span>
          <select id="covert-target">
            ${tileOpts}
            ${others.map((pid) => `<option value="player:${escapeHtml(pid)}">Player: ${escapeHtml(getPlayerName(pub, pid))} (${escapeHtml(pid)})</option>`).join('')}
          </select>
        </label>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-action="submit-covert" ${canPhase2 ? '' : 'disabled'}>Submit Covert Order (1 AP)</button>
    `;
  }
}

// ==================== TAB 4: LEDGER & SCORES ====================

function renderLedgerTab() {
  const view = appState.view;
  const pub = view.publicState;
  const priv = view.privateState;

  // Final Year 12 Scoring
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
          <tr><th>#</th><th>Player</th><th>Legacy</th><th>Cash</th><th>Prop</th><th>Debt</th><th>Prest</th></tr>
        </thead>
        <tbody>
          ${pub.finalScoring.rankings
            .map(
              (r) => `
              <tr>
                <td class="mono">#${r.rank}</td>
                <td><strong>${escapeHtml(getPlayerName(pub, r.playerId))}</strong></td>
                <td class="mono v-pos"><strong>${formatMoney(r.legacyScore)}</strong></td>
                <td class="mono">${formatMoney(r.cash)}</td>
                <td class="mono">${formatMoney(r.propertyValue)}</td>
                <td class="mono">${formatMoney(r.totalDebt)}</td>
                <td class="mono">${r.prestige}</td>
              </tr>
            `,
            )
            .join('')}
        </tbody>
      </table>
    `;
  } else {
    scorePanel.classList.add('hidden');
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

  if (action === 'preview-sealed-bid' || action === 'submit-sealed-bid') {
    const primaryBid = Number.parseInt(document.getElementById('input-primary-bid').value, 10);
    const backupTileRaw = document.getElementById('input-backup-tile').value;
    const backupBid = Number.parseInt(document.getElementById('input-backup-bid').value, 10);
    const cmd = {
      type: 'submit_sealed_bid',
      playerId: view.viewerId,
      primaryTile: appState.selectedTileIndex,
      primaryBid,
      ...(backupTileRaw !== ''
        ? { backupTile: Number.parseInt(backupTileRaw, 10), backupBid }
        : {}),
    };
    if (action === 'preview-sealed-bid') {
      await runPreview(cmd, `Sealed Bid on #${appState.selectedTileIndex} (${formatMoney(primaryBid)})`);
    } else {
      await dispatchCommand(cmd, `Submitted sealed bid on #${appState.selectedTileIndex}`);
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
    const tileIndex = Number.parseInt(btn.dataset.tile, 10);
    const input = document.querySelector(`.liq-bid-amount[data-lot-id="${CSS.escape(lotId)}"]`);
    const bidAmount = Number.parseInt(input.value, 10);
    await dispatchCommand(
      { type: 'submit_liquidation_bid', playerId: view.viewerId, tileIndex, lotId, bidAmount },
      `Submitted liquidation bid ${formatMoney(bidAmount)} on #${tileIndex}`,
    );
    return;
  }

  if (action === 'set-autofund') {
    const limit = Number.parseInt(document.getElementById('input-autofund-limit').value, 10);
    await dispatchCommand(
      { type: 'set_auto_fund_limit', playerId: view.viewerId, limit },
      `Updated Auto-Fund Limit to ${formatMoney(limit)}`,
    );
    return;
  }

  if (action === 'submit-coapprove') {
    const orderingPlayerId = document.getElementById('input-coapprove-ceo').value;
    const tileIndex = Number.parseInt(document.getElementById('input-coapprove-tile').value, 10);
    const act = document.getElementById('input-coapprove-action').value;
    const buildingType = document.getElementById('input-coapprove-type').value;
    const maxContribution = Number.parseInt(document.getElementById('input-coapprove-max').value, 10);
    await dispatchCommand(
      {
        type: 'approve_co_investment',
        playerId: view.viewerId,
        orderingPlayerId,
        tileIndex,
        action: act,
        ...(act === 'build' ? { buildingType } : {}),
        maxContribution,
      },
      `Approved up to ${formatMoney(maxContribution)} co-investment for ${orderingPlayerId}`,
    );
    return;
  }

  // ---- Direct Share Trades ----
  if (action === 'preview-propose-trade' || action === 'propose-trade') {
    const counterpartyId = document.getElementById('trade-counterparty').value;
    const role = document.getElementById('trade-role').value;
    const tileIndex = Number.parseInt(document.getElementById('trade-tile').value, 10);
    const shareAmount = Number.parseInt(document.getElementById('trade-shares').value, 10);
    const cashPrice = Number.parseInt(document.getElementById('trade-price').value, 10);
    const sellerId = role === 'sell' ? view.viewerId : counterpartyId;
    const buyerId = role === 'sell' ? counterpartyId : view.viewerId;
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
    const counterpartyId = document.getElementById('contract-counterparty').value;
    const role = document.getElementById('contract-role').value;
    const tileIndex = Number.parseInt(document.getElementById('contract-tile').value, 10);
    const tile = pub.tiles[tileIndex];
    const buildAct = tile?.building ? 'upgrade' : 'build';
    const buildingType = tile?.building
      ? tile.building.type
      : document.getElementById('contract-building-type').value;
    const funderContribution = Number.parseInt(
      document.getElementById('contract-funder-amount').value,
      10,
    );
    const builderPlayerId = role === 'builder' ? view.viewerId : counterpartyId;
    const funderPlayerId = role === 'builder' ? counterpartyId : view.viewerId;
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
    const text = input.value.trim();
    if (!text) return;
    const recipientId = document.getElementById('chat-recipient').value || null;
    const reqEpoch = appState.navigationEpoch;
    const reqGameId = appState.gameId;
    const reqViewerId = view.viewerId;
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
    applyViewPayload(data.view);
    const logScroll = document.getElementById('chat-log-scroll');
    if (logScroll) logScroll.scrollTop = logScroll.scrollHeight;
    return;
  }

  // ---- Banking & Insurance ----
  if (action === 'bank-borrow' || action === 'bank-repay') {
    const amount = Number.parseInt(document.getElementById('bank-amount').value, 10);
    await dispatchCommand(
      { type: action === 'bank-borrow' ? 'bank_borrow' : 'bank_repay', playerId: view.viewerId, amount },
      `${action === 'bank-borrow' ? 'Borrowed' : 'Repaid'} ${formatMoney(amount)}`,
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
    const candidateId = document.getElementById('election-candidate').value;
    const campaignSpend = Number.parseInt(document.getElementById('election-spend').value, 10);
    await dispatchCommand(
      { type: 'submit_election_bid', playerId: view.viewerId, candidateId, campaignSpend },
      'Submitted secret election ballot',
    );
    return;
  }

  if (action === 'issue-decree') {
    const kind = document.getElementById('decree-kind').value;
    const targetVal = document.getElementById('decree-target').value;
    const amount = Number.parseInt(document.getElementById('decree-amount').value, 10);
    let decree;
    if (kind === 'subsidy' || kind === 'inspection') {
      const targetType = ['Q1', 'Q2', 'Q3', 'Q4'].includes(targetVal) ? 'district' : 'building';
      decree = { kind, targetType, target: targetVal };
    } else if (kind === 'stimulus') {
      decree = { kind: 'stimulus', amount };
    } else if (kind === 'rate_adjustment') {
      decree = { kind: 'rate_adjustment', deltaPct: targetVal === '-2' ? -2 : 2 };
    } else {
      decree = { kind: 'embezzlement', amount };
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
    const kind = document.getElementById('covert-kind').value;
    const targetVal = document.getElementById('covert-target').value;
    let covertAction;
    if (kind === 'security' || kind === 'strike') {
      const tileIndex = targetVal.startsWith('player:')
        ? appState.selectedTileIndex
        : Number.parseInt(targetVal, 10);
      covertAction = { kind, tileIndex };
    } else if (kind === 'antitrust') {
      const defendantId = targetVal.startsWith('player:')
        ? targetVal.slice(7)
        : pub.playerOrder.find((pid) => pid !== view.viewerId);
      covertAction = { kind: 'antitrust', defendantId };
    } else {
      covertAction = { kind };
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

  document.getElementById('btn-create-game').addEventListener('click', createNewGameFromSetup);
  document.getElementById('btn-refresh-sessions').addEventListener('click', refreshActiveSessionsList);

  document.getElementById('active-sessions-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-join-session');
    if (!btn) return;
    const gameId = btn.dataset.gameId;
    const sessionMeta = appState.activeSessionsCache.find((g) => g.gameId === gameId);
    const selectEl = document.querySelector(`.session-seat-select[data-game-id="${CSS.escape(gameId)}"]`);
    const chosenId =
      selectEl?.value ||
      sessionMeta?.seats.find((s) => s.kind === 'human')?.id ||
      sessionMeta?.seats[0]?.id ||
      'p1';
    const chosenSeat = sessionMeta?.seats.find((s) => s.id === chosenId);
    await openSeatWithPrivacyCheck({
      gameId,
      viewerId: chosenId,
      viewerName: chosenSeat?.name ?? chosenId,
      hotseatPrivacy: sessionMeta ? sessionMeta.hotseatPrivacy : true,
      phase: sessionMeta?.phase ?? 'phase2_negotiation',
      seatKind: chosenSeat?.kind ?? 'human',
    });
  });

  // Back to lobby (bumps epoch and clears all unsent drafts, toasts, and private DOM — W6-R2/R2b/R2c/R2d/R2f)
  document.getElementById('btn-back-lobby').addEventListener('click', () => {
    bumpNavigationEpoch();
    resetCurtainState();
    appState.gameId = null;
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

  // Viewer seat switcher (with opaque Hotseat Privacy Curtain & full DOM/draft clearing — W6-R2/R2b)
  document.getElementById('seat-switcher').addEventListener('click', async (e) => {
    const btn = e.target.closest('button.seat-btn[data-switch-viewer]');
    if (!btn || !appState.view) return;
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
    const id = e.target.id;
    if (id === 'trade-shares') {
      appState.tradeForm.shareAmount = Number.parseInt(e.target.value, 10) || 1;
    } else if (id === 'trade-price') {
      appState.tradeForm.cashPrice = Number.parseInt(e.target.value, 10) || 0;
    } else if (id === 'contract-funder-amount') {
      appState.contractForm.funderContribution = Number.parseInt(e.target.value, 10) || 1;
    }
  });

  document.querySelector('.desk-column').addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'trade-counterparty') {
      appState.tradeForm.counterpartyId = e.target.value;
      renderContractsTab();
    } else if (id === 'trade-role') {
      appState.tradeForm.role = e.target.value;
      renderContractsTab();
    } else if (id === 'trade-tile') {
      appState.tradeForm.tileIndex = e.target.value === '' ? null : Number.parseInt(e.target.value, 10);
      renderContractsTab();
    } else if (id === 'trade-shares') {
      appState.tradeForm.shareAmount = Number.parseInt(e.target.value, 10) || 1;
    } else if (id === 'trade-price') {
      appState.tradeForm.cashPrice = Number.parseInt(e.target.value, 10) || 0;
    } else if (id === 'contract-counterparty') {
      appState.contractForm.counterpartyId = e.target.value;
      renderContractsTab();
    } else if (id === 'contract-role') {
      appState.contractForm.role = e.target.value;
      renderContractsTab();
    } else if (id === 'contract-tile') {
      appState.contractForm.tileIndex = e.target.value === '' ? null : Number.parseInt(e.target.value, 10);
      renderContractsTab();
    } else if (id === 'contract-building-type') {
      appState.contractForm.buildingType = e.target.value;
      renderContractsTab();
    } else if (id === 'contract-funder-amount') {
      appState.contractForm.funderContribution = Number.parseInt(e.target.value, 10) || 1;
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
    appState.replayExportGameId = null;
    appState.replayExportSeq += 1;
    document.getElementById('replay-modal-title').textContent = 'Import & Verify Replay JSON';
    document.getElementById('replay-modal-meta').textContent =
      'Paste any Wave 01–06 ReplayBundle JSON to replay deterministically and open at the final state.';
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
