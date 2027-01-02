// Metropolis Syndicate · Wave 09 Minimal 3D UI Shell, Modals, Inspector & Contextual Guide
// Presentation layer cleanly separated from networking/command logic in web/app.js.
(function initMetropolisUI(globalScope) {
  'use strict';

  const ICONS = {
    menu: 'M4 7h16M4 12h16M4 17h10',
    clock: 'M12 2a10 10 0 1 0 .001 0M12 6v6l4 2',
    wallet: 'M20 9V6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16v-5M4 6l12-3 1 3m5 4h-6a2 2 0 0 0 0 5h6v-5',
    trend: 'M3 18l7-7 4 4 7-9m-6 0h6v6',
    book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
    plan: 'M4 4h16v16H4zM4 10h16M10 10v10',
    cube: 'M12 2 2 7v10l10 5 10-5V7L12 2zM2 7l10 5 10-5M12 12v10',
    left: 'M14 5l-7 7 7 7',
    right: 'M9 5l7 7-7 7',
    plus: 'M5 12h14M12 5v14',
    minus: 'M5 12h14',
    reset: 'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M8 12h8M12 8v8',
    check: 'M4 12l5 5L20 6',
    close: 'M6 6l12 12M18 6 6 18',
    help: 'M12 2a10 10 0 1 0 .001 0M9.2 9a2.8 2.8 0 1 1 4 2.5c-.8.4-1.2.9-1.2 2.2M12 17h.01',
    sliders: 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4',
    people: 'M8 4a4 4 0 1 0 .01 0M1.5 20a6.5 6.5 0 0 1 13 0M16 4a4 4 0 0 1 0 8M17.5 14a6 6 0 0 1 5 6',
    list: 'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z',
    pause: 'M4 4h16v16H4zM10 9v6M14 9v6',
    alert: 'M12 3 2 20h20L12 3zM12 9v5M12 17h.01',
    layers: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
  };

  function svgIcon(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ICONS.help}"/></svg>`;
  }

  function esc(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function rationalNum(r) {
    if (r === null || r === undefined) return 0;
    if (typeof r === 'number') return r;
    const toB = (v) => {
      if (typeof v === 'bigint') return v;
      if (typeof v === 'number') return BigInt(Math.trunc(v));
      if (typeof v === 'string') return BigInt(v);
      if (v && typeof v === 'object') {
        if (typeof v.__ms_bigint__ === 'string') return BigInt(v.__ms_bigint__);
        if (typeof v.$bigint === 'string') return BigInt(v.$bigint);
      }
      return 0n;
    };
    const n = toB(r.n);
    const d = toB(r.d);
    if (d === 0n) return 0;
    return Number((n * 10000n) / d) / 10000;
  }

  const uiState = {
    bridge: null,
    board3d: null,
    sheetMode: null, // null | 'tile' | 'assets' | 'market' | 'rules' | 'menu' | 'plots' | 'avatar' | 'year0_pick' | 'final_scoring'
    sheetTileIndex: -1,
    confirmBuildType: null, // 'R' | 'I' | 'C' | 'P' | null
    confirmSubmitting: false,
    confirmSubmitToken: 0,
    bidSubmitting: false,
    bidSubmitToken: 0,
    inspectorPreview: null,
    inspectorPreviewLoading: false,
    inspectorPreviewError: null,
    previewReqSeq: 0,
    previewContextKey: '',
    draftContextKey: '',
    tileDrafts: {}, // { [tileIndex]: { primaryBidRaw, backupTileRaw, backupBidRaw, errorMsg } }
    assetsTab: 'overview',
    assetsFilter: 'all',
    marketTab: 'trends',
    marketSeries: 'city',
    rulesChapterId: 'start',
    rulesQuery: '',
    rulesReturnContext: null,
    plotsDistrictFilter: 'ALL',
    plotsOwnerFilter: 'ALL',
    playerFilterId: null,
    playerFilterKind: 'shares', // 'shares' | 'control' | 'managed'
    avatarTargetSeatId: null,
    avatarLobbyIdx: null,
    avatarDraft: null,
    avatarFitMode: 'crop',
    avatarPendingFile: null,
    avatarError: '',
    actionsDrawerOpen: false,
    lastFocusEl: null,
    noGpuForced: false,
    lobbyAvatars: {}, // seat index -> avatar object before game creation
  };

  function computeMinSealedBid(basePrice, config) {
    const num = BigInt(config?.auction?.minBidNumerator ?? 80);
    const den = BigInt(config?.auction?.minBidDenominator ?? 100);
    const bp = BigInt(Math.max(0, Math.trunc(Number(basePrice || 0))));
    if (den <= 0n) return Math.max(1, Number(bp));
    return Math.max(1, Number((bp * num + den - 1n) / den));
  }

  function parseStrictPositiveInt(raw) {
    const s = String(raw ?? '').trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n <= 0) return null;
    return n;
  }

  function buildDraftContextKey(view) {
    if (!view) return '';
    const st = view.clock?.stage || '';
    const phaseFamily = st.startsWith('phase2_') ? 'phase2' : st;
    return `${view.gameId || ''}:${view.viewerId || ''}:${view.publicState?.year ?? 0}:${phaseFamily}`;
  }

  function buildPreviewContextKey(view, tileIndex, confirmBuildType) {
    if (!view || tileIndex < 0 || !confirmBuildType) return '';
    const pub = view.publicState || {};
    const priv = view.privateState || {};
    const tile = pub.tiles?.[tileIndex];
    const bKey = tile?.building ? `${tile.building.type}${tile.building.level}` : 'none';
    return [
      view.gameId ?? '',
      view.viewerId ?? '',
      view.revision ?? '',
      pub.year ?? 0,
      view.clock?.stage ?? '',
      tileIndex,
      confirmBuildType,
      tile?.actingCEO ?? '',
      tile?.ownerCEO ?? '',
      bKey,
      priv.freeCash ?? 0,
      priv.lockedCash ?? 0,
      priv.apRemaining ?? 0,
      priv.bankDebt ?? 0,
    ].join('|');
  }

  function invalidateInspectorPreview() {
    uiState.previewReqSeq += 1;
    uiState.previewContextKey = '';
    uiState.inspectorPreview = null;
    uiState.inspectorPreviewLoading = false;
    uiState.inspectorPreviewError = null;
  }

  function isBuildSubmitting() {
    if (uiState.bridge?.isBuildSubmitting) {
      return Boolean(uiState.bridge.isBuildSubmitting());
    }
    return Boolean(uiState.confirmSubmitting);
  }

  function beginBuildSubmission(meta) {
    if (uiState.bridge?.beginBuildSubmission) {
      return uiState.bridge.beginBuildSubmission(meta);
    }
    if (uiState.confirmSubmitting) return { ok: false, token: null };
    uiState.confirmSubmitting = true;
    uiState.confirmSubmitToken += 1;
    return { ok: true, token: uiState.confirmSubmitToken };
  }

  function endBuildSubmission(token) {
    if (uiState.bridge?.endBuildSubmission) {
      uiState.bridge.endBuildSubmission(token);
      return;
    }
    if (token === null || token === uiState.confirmSubmitToken) {
      uiState.confirmSubmitting = false;
    }
  }

  function isBidSubmitting() {
    if (uiState.bridge?.isBidSubmitting) {
      return Boolean(uiState.bridge.isBidSubmitting());
    }
    return Boolean(uiState.bidSubmitting);
  }

  function beginBidSubmission(meta) {
    if (uiState.bridge?.beginBidSubmission) {
      return uiState.bridge.beginBidSubmission(meta);
    }
    if (uiState.bidSubmitting) return { ok: false, token: null };
    uiState.bidSubmitting = true;
    uiState.bidSubmitToken += 1;
    return { ok: true, token: uiState.bidSubmitToken };
  }

  function endBidSubmission(token) {
    if (uiState.bridge?.endBidSubmission) {
      uiState.bridge.endBidSubmission(token);
      return;
    }
    if (token === null || token === uiState.bidSubmitToken) {
      uiState.bidSubmitting = false;
    }
  }

  function getExistingTileBidDraft(tileIndex) {
    if (uiState.bridge?.getBidDraft) {
      return uiState.bridge.getBidDraft(tileIndex) || null;
    }
    return uiState.tileDrafts[tileIndex] || null;
  }

  function deleteTileBidDraft(tileIndex) {
    delete uiState.tileDrafts[tileIndex];
    uiState.bridge?.deleteBidDraft?.(tileIndex);
  }

  function clearPrivateDraftState() {
    uiState.tileDrafts = {};
    uiState.bridge?.clearAllBidDrafts?.();
    uiState.confirmBuildType = null;
    uiState.confirmSubmitting = false;
    uiState.confirmSubmitToken += 1;
    uiState.bidSubmitting = false;
    uiState.bidSubmitToken += 1;
    uiState.bridge?.clearSubmissionLocks?.();
    uiState.rulesReturnContext = null;
    invalidateInspectorPreview();
  }

  function syncDraftContext(view) {
    const nextKey = buildDraftContextKey(view);
    if (uiState.draftContextKey && uiState.draftContextKey !== nextKey) {
      clearPrivateDraftState();
    }
    uiState.draftContextKey = nextKey;
  }

  function getTileBidDraft(tileIndex, minBid) {
    const existing = getExistingTileBidDraft(tileIndex);
    if (existing) return existing;
    return {
      primaryBidRaw: String(minBid),
      backupTileRaw: '',
      backupBidRaw: '',
      errorMsg: null,
    };
  }

  function ensureTileBidDraft(tileIndex, minBid) {
    if (uiState.bridge?.ensureBidDraft) {
      const shared = uiState.bridge.ensureBidDraft(tileIndex, minBid);
      uiState.tileDrafts[tileIndex] = shared;
      return shared;
    }
    if (!uiState.tileDrafts[tileIndex]) {
      uiState.tileDrafts[tileIndex] = {
        primaryBidRaw: String(minBid),
        backupTileRaw: '',
        backupBidRaw: '',
        errorMsg: null,
      };
    }
    return uiState.tileDrafts[tileIndex];
  }

  function validateSealedBidDraft(view, tileIndex, draft, badPrimaryInput = false, badBackupInput = false) {
    const pub = view.publicState;
    const priv = view.privateState;
    const tile = pub.tiles[tileIndex];
    const st = view.clock?.stage || '';
    const inPhase2 = st === 'phase2_negotiation' || st === 'phase2_veto' || st === 'phase2_liquidation';

    if (!inPhase2 || (view.clock?.remainingSeconds ?? 0) <= 0) {
      return { ok: false, error: t('tileNoActions') };
    }
    if (!tile || tile.kind === 'corner' || tile.ownerCEO !== null || tile.bankShares > 0) {
      return { ok: false, error: t('tileBidErrUnavail') };
    }
    const pendingBids = (priv.ownSealedBids || []).filter((b) => b.year === pub.year && b.status === 'pending');
    if (pendingBids.some((b) => b.primaryTile === tileIndex)) {
      return { ok: false, error: t('tileBidErrDupPrimary', { tile: pad2(tileIndex) }) };
    }
    if (priv.apRemaining < 1) {
      return { ok: false, error: t('tileBidErrNoAp') };
    }

    const minBid = computeMinSealedBid(tile.basePrice, pub.config);
    const primaryBid = badPrimaryInput ? null : parseStrictPositiveInt(draft.primaryBidRaw);
    if (primaryBid === null) {
      return { ok: false, error: t('tileBidErrInt') };
    }
    if (primaryBid < minBid) {
      return { ok: false, error: t('tileBidErrMin', { min: money(minBid) }) };
    }

    let backupTile = null;
    let backupBid = null;
    const backupRaw = String(draft.backupTileRaw ?? '').trim();
    if (backupRaw !== '') {
      const parsedTile = parseStrictPositiveInt(backupRaw);
      if (parsedTile === null || parsedTile === tileIndex) {
        return { ok: false, error: t('tileBidErrSameTile') };
      }
      const bTile = pub.tiles[parsedTile];
      if (!bTile || bTile.kind === 'corner' || bTile.ownerCEO !== null || bTile.bankShares > 0) {
        return { ok: false, error: t('tileBidErrBackupUnavail', { tile: pad2(parsedTile) }) };
      }
      if (pendingBids.some((b) => b.backupTile === parsedTile)) {
        return { ok: false, error: t('tileBidErrDupBackup', { tile: pad2(parsedTile) }) };
      }
      const parsedBackupBid = badBackupInput ? null : parseStrictPositiveInt(draft.backupBidRaw);
      if (parsedBackupBid === null) {
        return { ok: false, error: t('tileBidErrBackupInt') };
      }
      const backupMin = computeMinSealedBid(bTile.basePrice, pub.config);
      if (parsedBackupBid < backupMin) {
        return { ok: false, error: t('tileBidErrBackupMin', { min: money(backupMin), tile: pad2(parsedTile) }) };
      }
      backupTile = parsedTile;
      backupBid = parsedBackupBid;
    }

    const requiredEscrow = backupBid !== null ? Math.max(primaryBid, backupBid) : primaryBid;
    if (requiredEscrow > priv.freeCash) {
      return {
        ok: false,
        error: t('tileBidErrCash', { escrow: money(requiredEscrow), free: money(priv.freeCash) }),
      };
    }

    return { ok: true, primaryTile: tileIndex, primaryBid, backupTile, backupBid, requiredEscrow };
  }

  function formatSettlementSummaryParts(view) {
    const s = view?.lastSettlementSummary;
    const priv = view?.privateState;
    const pub = view?.publicState;
    if (!s) {
      return t('settleItemNoChange', { cash: money(priv?.cash ?? 0), heat: pub?.heat ?? 0 });
    }
    const parts = [];
    if (s.cancelledInsuranceCount > 0) {
      parts.push(t('settleItemInsCancelled', { n: s.cancelledInsuranceCount, amt: money(s.cancelledInsuranceRefund) }));
    }
    if (s.insurancePayout > 0) {
      parts.push(t('settleItemInsPayout', { amt: money(s.insurancePayout) }));
    }
    if (s.holdingsProfit !== 0) {
      parts.push(t('settleItemProfit', { amt: signedMoney(s.holdingsProfit) }));
    }
    if (s.bankInterestPaid > 0) {
      parts.push(t('settleItemInterest', { amt: money(s.bankInterestPaid) }));
    }
    if (s.wealthTaxPaid > 0) {
      parts.push(t('settleItemTax', { amt: money(s.wealthTaxPaid) }));
    }
    if (s.endingBankDebt > 0) {
      parts.push(t('settleItemDebt', { amt: money(s.endingBankDebt) }));
    }
    if (s.completedBuildsCount > 0) {
      parts.push(t('settleItemBuildsDone', { n: s.completedBuildsCount }));
    }
    if (s.cancelledBuildsCount > 0) {
      parts.push(t('settleItemBuildsCancelled', { n: s.cancelledBuildsCount }));
    }
    if (s.wonAuctionsCount > 0) {
      parts.push(t('settleItemAuctionsWon', { n: s.wonAuctionsCount }));
    }
    if ((s.tenderAwardsWon ?? 0) > 0 || (s.tenderLostCount ?? 0) > 0) {
      parts.push(
        t('w10SettleTenderSummary', {
          won: s.tenderAwardsWon ?? 0,
          lost: s.tenderLostCount ?? 0,
          net: signedMoney(s.tenderNetProfit ?? 0),
        }),
      );
    }
    if (s.enteredChapter11) {
      parts.push(t('settleItemCh11'));
    }
    if (parts.length === 0) {
      return t('settleItemNoChange', { cash: money(s.endingCash), heat: s.closingHeat });
    }
    return parts.slice(0, 4).join(' · ');
  }

  function computeSharedStandings(rankings) {
    if (!Array.isArray(rankings)) return [];
    let currentRank = 1;
    return rankings.map((entry, idx) => {
      const cashVal = entry.cash ?? entry.endingCash ?? 0;
      if (typeof entry.rank === 'number' && entry.rank > 0) {
        return { ...entry, sharedRank: entry.rank, cashVal };
      }
      if (idx > 0) {
        const prev = rankings[idx - 1];
        const prevCash = prev.cash ?? prev.endingCash ?? 0;
        const tied =
          entry.legacyScore === prev.legacyScore &&
          entry.creditScore === prev.creditScore &&
          cashVal === prevCash &&
          entry.prestige === prev.prestige;
        if (!tied) currentRank = idx + 1;
      }
      return { ...entry, sharedRank: currentRank, cashVal };
    });
  }

  function i18n() {
    return globalScope.MetropolisI18n;
  }

  function avatarsLib() {
    return globalScope.MetropolisAvatars;
  }

  function t(key, params) {
    return i18n() ? i18n().t(key, params) : key;
  }

  function money(val) {
    const n = typeof val === 'number' ? val : rationalNum(val);
    return i18n() ? i18n().formatCurrency(n) : `$${n}`;
  }

  function signedMoney(val) {
    const n = typeof val === 'number' ? val : rationalNum(val);
    if (n > 0) return '+' + money(n);
    return money(n);
  }

  function formatPct(shares, total) {
    if (!total || total <= 0) return '0%';
    return `${((shares / total) * 100).toFixed(1)}%`;
  }

  function playerName(view, pid) {
    if (!pid) return t('tileNoOwner');
    const seat = view?.seats?.find((s) => s.id === pid);
    if (seat?.name) return seat.name;
    return view?.publicState?.publicPlayers?.[pid]?.name ?? pid;
  }

  function stageLabel(view) {
    const st = view?.clock?.stage;
    const y = view?.publicState?.year ?? 0;
    switch (st) {
      case 'year0_draft': return t('stageYear0Draft');
      case 'year0_role_draft': return t('stageYear0Role');
      case 'year0_objective_draft': return t('stageYear0Objective');
      case 'phase1_election': return t('stagePhase1Election', { y });
      case 'phase1_decrees': return t('stagePhase1Decrees', { y });
      case 'phase2_veto': return t('stagePhase2Veto', { y });
      case 'phase2_liquidation': return t('stagePhase2Liquidation', { y });
      case 'phase2_negotiation': return t('stagePhase2Negotiation', { y });
      case 'phase3_complete': return t('stagePhase3Complete', { y });
      case 'game_over': return t('stageGameOver');
      default: return String(st || '');
    }
  }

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

  function getUnrestrictedShares(pub, priv, tileIndex, playerId) {
    const tile = pub.tiles[tileIndex];
    if (!tile || tile.kind === 'corner') return 0;
    const owned = Object.hasOwn(tile.shares, playerId) ? tile.shares[playerId] : 0;
    let locked = 0;
    for (const lot of pub.antitrustForcedLots || []) {
      if (lot.tileIndex === tileIndex && lot.defendantId === playerId && lot.status === 'pending_auction') {
        locked += lot.sharesLocked;
      }
    }
    if (priv && priv.viewerId === playerId && Array.isArray(priv.ownP2PLoans)) {
      for (const loan of priv.ownP2PLoans) {
        if (loan.status === 'active' && loan.borrowerId === playerId && !loan.collateralSeized) {
          for (const col of loan.pledgedCollateral || []) {
            if (col.tileIndex === tileIndex) locked += col.shareAmount;
          }
        }
      }
    }
    return Math.max(0, owned - locked);
  }

  function computeActionableTiles(view) {
    const out = [];
    if (!view) return out;
    const pub = view.publicState;
    const priv = view.privateState;
    const stage = view.clock.stage;
    const vid = view.viewerId;
    const viewerSeat = view.seats.find((s) => s.id === vid);
    if (!viewerSeat || viewerSeat.connectionStatus !== 'connected') return out;

    if (stage === 'year0_draft') {
      const activePid = pub.draftOrder[pub.draftCursor];
      if (activePid === vid) {
        for (const tile of pub.tiles) {
          if (
            tile.kind === 'buildable' &&
            (tile.district === 'Q1' || tile.district === 'Q2') &&
            tile.ownerCEO === null &&
            tile.bankShares === 0 &&
            priv.freeCash >= tile.basePrice
          ) {
            out.push(tile.index);
          }
        }
      }
      return out;
    }

    if (
      (stage === 'phase2_negotiation' || stage === 'phase2_veto' || stage === 'phase2_liquidation') &&
      view.clock.remainingSeconds > 0 &&
      priv.apRemaining > 0 &&
      !viewerSeat.ready
    ) {
      for (const tile of pub.tiles) {
        if (tile.kind !== 'buildable') continue;
        if (
          tile.actingCEO === vid &&
          tile.acquiredYear !== null &&
          tile.acquiredYear < pub.year &&
          tile.constructionActionYear !== pub.year
        ) {
          const alreadyPending = (priv.ownConstructionOrders || []).some(
            (o) => o.year === pub.year && o.status === 'pending' && o.tileIndex === tile.index,
          );
          if (alreadyPending) continue;
          if (!tile.building) {
            const minCost = Math.min(
              ...['R', 'I', 'C', 'P'].map((bt) =>
                computeEffectiveBuildCost(pub, pub.config.buildings[bt].listPrices[0], bt, vid),
              ),
            );
            if (priv.freeCash >= minCost) out.push(tile.index);
          } else {
            const bCfg = pub.config.buildings[tile.building.type];
            if (tile.building.level < bCfg.maxLevel) {
              const listDelta =
                bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1];
              const eff = computeEffectiveBuildCost(pub, listDelta, tile.building.type, vid);
              if (priv.freeCash >= eff) out.push(tile.index);
            }
          }
        }
      }
    }
    return out;
  }

  function computeFilteredTiles(view) {
    const out = [];
    if (!view || !uiState.playerFilterId) return out;
    const target = uiState.playerFilterId;
    const kind = uiState.playerFilterKind;
    for (const tile of view.publicState.tiles) {
      if (tile.kind === 'corner') continue;
      const sh = Object.hasOwn(tile.shares, target) ? tile.shares[target] : 0;
      if (kind === 'shares' && sh > 0) out.push(tile.index);
      else if (kind === 'control' && tile.ownerCEO === target) out.push(tile.index);
      else if (kind === 'managed' && tile.actingCEO === target) out.push(tile.index);
    }
    return out;
  }

  // ==================== 09.7 CONTEXTUAL NEXT-ACTION GUIDANCE ====================

  function computeGuidance(view) {
    if (!view) return { text: '', chapter: 'start', urgent: null, primary: null, secondary: null };
    const pub = view.publicState;
    const priv = view.privateState;
    const stage = view.clock.stage;
    const vid = view.viewerId;
    const seat = view.seats.find((s) => s.id === vid);
    const connectedHumans = view.seats.filter((s) => s.kind === 'human' && s.connectionStatus === 'connected');
    const unreadyHumans = connectedHumans.filter((s) => !s.ready);
    const allHumansReady = connectedHumans.length === 0 || unreadyHumans.length === 0;

    // Count open urgent actionable items strictly from authorized state.
    const openOffersCount =
      (priv.ownDirectTradeOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownConditionalConstructionOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownP2PLoanOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownCeoDelegationOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownRevenueSharingOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownWagerOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownPoliticalPledgeOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length +
      (priv.ownSupplyContractOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === vid).length;

    const openVetoes = (pub.publicDecrees || []).filter(
      (d) =>
        d.year === pub.year &&
        d.status === 'pending_veto' &&
        pub.activeMayorId !== vid &&
        !Object.hasOwn(d.vetoVotes || {}, vid),
    ).length;
    const openBallotsList = view.decisionClarity?.politics?.openBallots || [];
    const openUnvotedBallots = openBallotsList.filter(
      (b) => b.viewerEligible && !b.viewerHasVoted,
    ).length;
    const openMotionsCount =
      openBallotsList.length > 0
        ? openUnvotedBallots
        : openVetoes +
          (pub.openNoConfidenceMotion &&
          pub.activeMayorId !== vid &&
          !Object.hasOwn(pub.openNoConfidenceMotion.votes || {}, vid)
            ? 1
            : 0) +
          (pub.openAntitrustCases || []).filter(
            (c) => c.defendantId !== vid && !Object.hasOwn(c.votes || {}, vid),
          ).length;
    const openLiqCount =
      !pub.liquidationAuctionsClosed
        ? (pub.bankLiquidationLots || []).length +
          (pub.antitrustForcedLots || []).filter((l) => l.auctionYear === pub.year && l.status === 'pending_auction').length
        : 0;
    const openTenderCanBid = Boolean(
      view.decisionClarity?.tenders?.enabled &&
        view.decisionClarity.tenders.status === 'active' &&
        view.decisionClarity.tenders.canSubmitNow,
    );

    let urgent = null;
    if (stage === 'phase2_veto' && openVetoes > 0) {
      urgent = { text: t('guideUrgentMotions', { n: openVetoes }), action: 'open-finance' };
    } else if (stage === 'phase2_liquidation' && openLiqCount > 0) {
      urgent = { text: t('guideUrgentLiq', { n: openLiqCount }), action: 'open-tile-tab' };
    } else if (openOffersCount > 0) {
      urgent = { text: t('guideUrgentOffers', { n: openOffersCount }), action: 'open-contracts' };
    } else if (openMotionsCount > 0) {
      urgent = { text: t('guideUrgentMotions', { n: openMotionsCount }), action: 'open-finance' };
    } else if (openTenderCanBid && stage === 'phase2_negotiation') {
      urgent = { text: t('w10TenderOpenPanelBtn'), action: 'open-tender-panel' };
    }

    if (priv.connectionStatus === 'disconnected') {
      return {
        text: t('guideDisconnected'),
        chapter: 'scoring',
        urgent: { text: t('lobbyReconnectBtn'), action: 'reconnect-self' },
        primary: { label: t('lobbyReconnectBtn'), action: 'reconnect-self' },
        secondary: null,
      };
    }
    if (priv.connectionStatus === 'adaptive_takeover') {
      return {
        text: t('guideAdaptive'),
        chapter: 'scoring',
        urgent: { text: t('lobbyReconnectBtn'), action: 'reconnect-self' },
        primary: { label: t('lobbyReconnectBtn'), action: 'reconnect-self' },
        secondary: null,
      };
    }
    if (view.clock.paused) {
      return {
        text: t('guidePaused'),
        chapter: 'year',
        urgent,
        primary: { label: t('hudResume'), action: 'toggle-pause' },
        secondary: null,
      };
    }

    if (stage === 'year0_draft') {
      const activePid = pub.draftOrder[pub.draftCursor];
      const activeSeat = view.seats.find((s) => s.id === activePid);
      if (activePid === vid) {
        return {
          text: t('guideYourDraft'),
          chapter: 'land',
          urgent,
          primary: { label: t('hudShowAllPlots'), action: 'open-plots' },
          secondary: null,
        };
      }
      const isBot = activeSeat?.kind === 'bot' || activeSeat?.connectionStatus === 'adaptive_takeover';
      return {
        text: t('guideWaitDraft', { name: playerName(view, activePid) }),
        chapter: 'land',
        urgent: isBot ? { text: t('hudStepBots'), action: 'step-bots' } : urgent,
        primary: isBot
          ? { label: t('hudStepBots'), action: 'step-bots' }
          : { label: t('hudAdvance'), action: 'advance' },
        secondary: null,
      };
    }

    if (stage === 'year0_role_draft') {
      const activePid = pub.roleDraftOrder[pub.roleDraftCursor];
      const activeSeat = view.seats.find((s) => s.id === activePid);
      if (activePid === vid) {
        return {
          text: t('guideYourRole'),
          chapter: 'roles',
          urgent: { text: t('stageYear0Role'), action: 'open-year0-pick' },
          primary: { label: t('stageYear0Role'), action: 'open-year0-pick' },
          secondary: null,
        };
      }
      const isBot = activeSeat?.kind === 'bot' || activeSeat?.connectionStatus === 'adaptive_takeover';
      return {
        text: t('guideWaitRole', { name: playerName(view, activePid) }),
        chapter: 'roles',
        urgent: isBot ? { text: t('hudStepBots'), action: 'step-bots' } : urgent,
        primary: isBot
          ? { label: t('hudStepBots'), action: 'step-bots' }
          : { label: t('hudAdvance'), action: 'advance' },
        secondary: null,
      };
    }

    if (stage === 'year0_objective_draft') {
      const picked = priv.secretObjective !== null;
      if (!picked) {
        return {
          text: t('guideYourObjective'),
          chapter: 'objectives',
          urgent: { text: t('stageYear0Objective'), action: 'open-year0-pick' },
          primary: { label: t('stageYear0Objective'), action: 'open-year0-pick' },
          secondary: null,
        };
      }
      return {
        text: t('guideWaitObjective'),
        chapter: 'objectives',
        urgent,
        primary: { label: t('hudStepBots'), action: 'step-bots' },
        secondary: { label: t('hudAdvance'), action: 'advance' },
      };
    }

    if (stage === 'phase1_election') {
      return {
        text: t('guideElection'),
        chapter: 'politics',
        urgent: urgent || { text: t('stagePhase1Election', { y: pub.year }), action: 'open-finance' },
        primary: allHumansReady || view.clock.remainingSeconds === 0
          ? { label: t('hudAdvance'), action: 'advance' }
          : { label: seat?.ready ? t('hudReadyDone') : t('hudReady'), action: 'toggle-ready', isReady: Boolean(seat?.ready) },
        secondary: view.seats.some((s) => s.kind === 'bot') ? { label: t('hudStepBots'), action: 'step-bots' } : null,
      };
    }

    if (stage === 'phase1_decrees') {
      const mayorId = pub.activeMayorId;
      const isMayor = mayorId === vid;
      const mayorSeat = view.seats.find((s) => s.id === mayorId);
      const mayorBot = mayorSeat?.kind === 'bot' || mayorSeat?.connectionStatus === 'adaptive_takeover';
      return {
        text: isMayor ? t('guideDecreesMayor') : t('guideDecreesWait', { name: playerName(view, mayorId) }),
        chapter: 'politics',
        urgent: isMayor ? { text: t('stagePhase1Decrees', { y: pub.year }), action: 'open-finance' } : urgent,
        primary: mayorBot || allHumansReady || (isMayor && seat?.ready) || view.clock.remainingSeconds === 0
          ? { label: t('hudAdvance'), action: 'advance' }
          : { label: seat?.ready ? t('hudReadyDone') : t('hudReady'), action: 'toggle-ready', isReady: Boolean(seat?.ready) },
        secondary: null,
      };
    }

    if (stage === 'phase3_complete') {
      const summary = formatSettlementSummaryParts(view);
      if (seat?.ready) {
        if (allHumansReady || view.clock.remainingSeconds === 0) {
          return {
            text: t('guideSettledCanNext', { y: pub.year, summary, next: pub.year + 1 }),
            chapter: 'year',
            urgent: urgent || { text: t('guideSettledDetailsBtn'), action: 'open-settlement-details' },
            primary: { label: t('hudNextYear'), action: 'advance' },
            secondary: { label: t('hudCancelReady'), action: 'toggle-ready' },
          };
        }
        return {
          text: t('guideSettledWait', { y: pub.year, summary, n: unreadyHumans.length }),
          chapter: 'year',
          urgent: urgent || { text: t('guideSettledDetailsBtn'), action: 'open-settlement-details' },
          primary: { label: t('hudReadyDone'), action: 'toggle-ready', isReady: true },
          secondary: { label: t('guideSettledDetailsBtn'), action: 'open-settlement-details' },
        };
      }
      return {
        text: t('guideSettled', { y: pub.year, summary, next: pub.year + 1 }),
        chapter: 'year',
        urgent,
        primary: allHumansReady || view.clock.remainingSeconds === 0
          ? { label: t('hudNextYear'), action: 'advance' }
          : { label: t('hudReady'), action: 'toggle-ready', isReady: false },
        secondary: { label: t('guideSettledDetailsBtn'), action: 'open-settlement-details' },
      };
    }

    if (stage === 'game_over') {
      const ranked = computeSharedStandings(pub.finalScoring?.rankings || []);
      const mine = ranked.find((r) => r.playerId === vid);
      const summary = mine
        ? t('guideFinalRankLine', {
            rank: mine.sharedRank,
            legacy: money(mine.legacyScore),
            cash: money(mine.cashVal),
            prestige: mine.prestige,
          })
        : '';
      return {
        text: t('guideGameOver', { summary }).trim(),
        chapter: 'scoring',
        urgent: { text: t('guideFinalStandingsBtn'), action: 'open-final-scoring' },
        primary: { label: t('guideFinalStandingsBtn'), action: 'open-final-scoring' },
        secondary: { label: t('hudReplay'), action: 'open-replay' },
      };
    }

    // Phase 2 (veto / liquidation / negotiation)
    if (view.clock.remainingSeconds <= 0) {
      return {
        text: t('guideNegotiationExpired'),
        chapter: 'year',
        urgent,
        primary: { label: t('hudSettleYear'), action: 'advance' },
        secondary: null,
      };
    }

    if (seat?.ready) {
      if (allHumansReady) {
        const advLabel = stage === 'phase2_negotiation' ? t('hudSettleYear') : t('hudAdvance');
        return {
          text: t('guideReadyCanAdvance', { adv: advLabel }),
          chapter: 'year',
          urgent,
          primary: { label: advLabel, action: 'advance' },
          secondary: { label: t('hudCancelReady'), action: 'toggle-ready' },
        };
      }
      return {
        text: t('guideReadyWait', { n: unreadyHumans.length, adv: t('hudSettleYear') }),
        chapter: 'year',
        urgent,
        primary: { label: t('hudReadyDone'), action: 'toggle-ready', isReady: true },
        secondary: null,
      };
    }

    let baseText;
    if (stage === 'phase2_veto') {
      baseText = t('guideVeto');
    } else if (stage === 'phase2_liquidation') {
      baseText = t('guideLiquidation');
    } else {
      const ap = priv.apRemaining;
      const cash = priv.freeCash;
      const pendingOrdersCount =
        (priv.ownConstructionOrders || []).filter((o) => o.year === pub.year && o.status === 'pending').length +
        (priv.ownSealedBids || []).filter((b) => b.year === pub.year && b.status === 'pending').length +
        (priv.ownCovertOrders || []).filter((c) => c.year === pub.year && c.status === 'pending').length;

      if (ap <= 0) {
        baseText = t('guideNegotiationZeroAp', { cash: money(cash), pending: pendingOrdersCount });
      } else {
        const actionableBuilds = computeActionableTiles(view);
        const canBuildAny = actionableBuilds.length > 0;
        const pendingPrimarySet = new Set(
          (priv.ownSealedBids || [])
            .filter((b) => b.year === pub.year && b.status === 'pending')
            .map((b) => b.primaryTile),
        );
        const unownedTiles = pub.tiles.filter(
          (tl) => tl.kind !== 'corner' && tl.ownerCEO === null && tl.bankShares === 0,
        );
        const openForBid = unownedTiles.filter((tl) => !pendingPrimarySet.has(tl.index));
        const canBidAny = openForBid.some(
          (tl) => cash >= computeMinSealedBid(tl.basePrice, pub.config),
        );
        const hasAnyPotentialBuild = pub.tiles.some(
          (tl) =>
            tl.kind === 'buildable' &&
            tl.actingCEO === vid &&
            tl.acquiredYear !== null &&
            tl.acquiredYear < pub.year &&
            tl.constructionActionYear !== pub.year &&
            !(priv.ownConstructionOrders || []).some(
              (o) => o.year === pub.year && o.status === 'pending' && o.tileIndex === tl.index,
            ) &&
            (!tl.building || tl.building.level < pub.config.buildings[tl.building.type].maxLevel),
        );

        if (canBuildAny && canBidAny) {
          baseText = t('guideNegotiation', { ap, cash: money(cash) });
        } else if (canBuildAny) {
          baseText = t('guideNegotiationBuildOnly', { ap, cash: money(cash) });
        } else if (canBidAny) {
          baseText = t('guideNegotiationBidOnly', { ap, cash: money(cash) });
        } else if (openForBid.length === 0 && !hasAnyPotentialBuild) {
          baseText = t('guideNegotiationFullBoard', { ap, cash: money(cash) });
        } else {
          baseText = t('guideNegotiationLowCash', { ap, cash: money(cash) });
        }
      }
    }

    return {
      text: baseText,
      chapter: stage === 'phase2_veto' ? 'politics' : stage === 'phase2_liquidation' ? 'disputes' : 'build',
      urgent,
      primary: { label: t('hudReady'), action: 'toggle-ready', isReady: false },
      secondary: null,
    };
  }

  // ==================== SHEET & MODAL MANAGEMENT ====================

  function openSheetShell(mode, wide = false) {
    const sheet = document.getElementById('w9-sheet');
    if (!sheet) return null;
    if (sheet.hidden) {
      uiState.lastFocusEl = document.activeElement;
    }
    uiState.sheetMode = mode;
    sheet.hidden = false;
    sheet.classList.toggle('wide', wide);
    document.body.classList.add('panel');
    document.body.classList.toggle('reading', wide);
    return sheet;
  }

  function closeSheet(restorePrevious = true) {
    const sheet = document.getElementById('w9-sheet');
    if (!sheet || sheet.hidden) return;

    // If closing a lookup modal (Assets/Market/Rules) opened during a tile decision, restore exact decision!
    if (
      restorePrevious &&
      uiState.rulesReturnContext &&
      (uiState.sheetMode === 'rules' || uiState.sheetMode === 'assets' || uiState.sheetMode === 'market')
    ) {
      const ret = uiState.rulesReturnContext;
      uiState.rulesReturnContext = null;
      const curView = uiState.bridge?.getView?.();
      const sameContext = curView && buildDraftContextKey(curView) === ret.draftContextKey;
      if (ret.cameraSnap && uiState.board3d) {
        uiState.board3d.restoreCameraSnapshot(ret.cameraSnap);
      }
      if (sameContext && ret.type === 'tile' && ret.tileIndex >= 0) {
        openTileInspector(ret.tileIndex, {
          restoreBuildType: ret.confirmBuildType,
          restoreScrollTop: ret.scrollTop,
          restoreFocusId: ret.activeId,
          restoreSelStart: ret.selStart,
          restoreSelEnd: ret.selEnd,
          revalidate: true,
        });
        return;
      }
      if (sameContext && ret.type === 'actions') {
        sheet.hidden = true;
        sheet.classList.remove('wide');
        document.body.classList.remove('panel', 'reading');
        uiState.sheetMode = null;
        openActionsDrawer(ret.activeTab);
        return;
      }
    }

    const wasTile = uiState.sheetMode === 'tile';
    uiState.sheetMode = null;
    uiState.sheetTileIndex = -1;
    uiState.confirmBuildType = null;
    invalidateInspectorPreview();
    uiState.rulesReturnContext = null;
    sheet.hidden = true;
    sheet.classList.remove('wide');
    sheet.innerHTML = '';
    document.body.classList.remove('panel', 'reading');
    if (wasTile && uiState.board3d) {
      uiState.board3d.unfocusTile(true);
    }
    try {
      uiState.lastFocusEl?.focus?.({ preventScroll: true });
    } catch {
      // Ignore focus errors.
    }
  }

  function captureLookupReturnContext() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (uiState.sheetMode === 'tile' && uiState.sheetTileIndex >= 0) {
      const tile = view?.publicState?.tiles?.[uiState.sheetTileIndex];
      const activeEl = document.activeElement;
      const activeId =
        activeEl && (activeEl.id === 'w9-sealed-bid-amt' || activeEl.id === 'w9-sealed-backup-amt' || activeEl.id === 'w9-sealed-backup-tile')
          ? activeEl.id
          : null;
      let selStart = null;
      let selEnd = null;
      try {
        if (activeId && typeof activeEl.selectionStart === 'number') {
          selStart = activeEl.selectionStart;
          selEnd = activeEl.selectionEnd;
        }
      } catch {
        // Ignore selection errors on number inputs.
      }
      uiState.rulesReturnContext = {
        type: 'tile',
        tileIndex: uiState.sheetTileIndex,
        confirmBuildType: uiState.confirmBuildType,
        scrollTop: sheet?.scrollTop || 0,
        activeId,
        selStart,
        selEnd,
        draftContextKey: buildDraftContextKey(view),
        cameraSnap: uiState.board3d?.getCameraSnapshot?.() || null,
        stageBefore: view?.clock?.stage || null,
        actingCeoBefore: tile?.actingCEO || null,
      };
    } else if (uiState.actionsDrawerOpen) {
      uiState.rulesReturnContext = {
        type: 'actions',
        activeTab: uiState.bridge?.getActiveTab?.() || 'tile',
        draftContextKey: buildDraftContextKey(view),
        cameraSnap: uiState.board3d?.getCameraSnapshot?.() || null,
      };
      closeActionsDrawer();
    }
  }

  // ==================== EDGE TILE INSPECTOR (09.1, 09.5, 09.6) ====================

  function openTileInspector(tileIndex, opts = {}) {
    const view = uiState.bridge?.getView?.();
    if (!view || tileIndex < 0 || tileIndex > 31) return;
    syncDraftContext(view);
    closeActionsDrawer();
    uiState.bridge.setSelectedTile(tileIndex);
    const tileChanged = uiState.sheetTileIndex !== tileIndex;
    uiState.sheetTileIndex = tileIndex;
    uiState.confirmBuildType = opts.restoreBuildType || null;
    if (tileChanged || !opts.preservePreview) {
      invalidateInspectorPreview();
    }

    if (uiState.board3d && !opts.skipCameraFocus) {
      uiState.board3d.focusTile(tileIndex);
    }

    // Revalidate saved confirmation if returning from Rules/Assets/Market after a live state change (09.3).
    if (opts.revalidate && uiState.confirmBuildType) {
      const stillValid = isViewerBuildEligible(view, tileIndex, uiState.confirmBuildType);
      if (!stillValid) {
        uiState.confirmBuildType = null;
        invalidateInspectorPreview();
        uiState.bridge?.showToast?.(t('rulesRevalidatedNotice'), 'info');
      }
    }

    openSheetShell('tile', false);
    renderTileInspectorContent({
      restoreScrollTop: opts.restoreScrollTop,
      restoreFocusId: opts.restoreFocusId,
      restoreSelStart: opts.restoreSelStart,
      restoreSelEnd: opts.restoreSelEnd,
    });
  }

  function isViewerBuildEligible(view, tileIndex, bType) {
    const pub = view.publicState;
    const priv = view.privateState;
    const tile = pub.tiles[tileIndex];
    const st = view.clock.stage;
    if (!tile || tile.kind !== 'buildable') return false;
    if (st !== 'phase2_negotiation' && st !== 'phase2_veto' && st !== 'phase2_liquidation') return false;
    if (view.clock.remainingSeconds <= 0 || priv.apRemaining <= 0) return false;
    if (tile.actingCEO !== view.viewerId) return false;
    if (tile.acquiredYear === null || tile.acquiredYear >= pub.year) return false;
    if (tile.constructionActionYear === pub.year) return false;
    const hasPending = (priv.ownConstructionOrders || []).some(
      (o) => o.year === pub.year && o.status === 'pending' && o.tileIndex === tileIndex,
    );
    if (hasPending) return false;
    if (!tile.building) {
      const cfg = pub.config.buildings[bType];
      if (!cfg) return false;
      const eff = computeEffectiveBuildCost(pub, cfg.listPrices[0], bType, view.viewerId);
      return priv.freeCash >= eff;
    }
    const cfg = pub.config.buildings[tile.building.type];
    if (!cfg || tile.building.level >= cfg.maxLevel) return false;
    const delta = cfg.listPrices[tile.building.level] - cfg.listPrices[tile.building.level - 1];
    const eff = computeEffectiveBuildCost(pub, delta, tile.building.type, view.viewerId);
    return priv.freeCash >= eff;
  }

  function renderTileInspectorContent(opts = {}) {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'tile') return;
    syncDraftContext(view);
    const i = uiState.sheetTileIndex;
    const pub = view.publicState;
    const priv = view.privateState;
    const tile = pub.tiles[i];
    if (!tile) return;

    // Capture live scroll/focus/selection before redrawing so live SSE/avatar/locale refreshes preserve editing context.
    const prevScrollTop = typeof opts.restoreScrollTop === 'number' ? opts.restoreScrollTop : sheet.scrollTop || 0;
    const activeEl = document.activeElement;
    const prevActiveId =
      opts.restoreFocusId ||
      (activeEl && (activeEl.id === 'w9-sealed-bid-amt' || activeEl.id === 'w9-sealed-backup-amt' || activeEl.id === 'w9-sealed-backup-tile')
        ? activeEl.id
        : null);
    let prevSelStart = typeof opts.restoreSelStart === 'number' ? opts.restoreSelStart : null;
    let prevSelEnd = typeof opts.restoreSelEnd === 'number' ? opts.restoreSelEnd : null;
    if (prevSelStart === null && prevActiveId && activeEl?.id === prevActiveId) {
      try {
        if (typeof activeEl.selectionStart === 'number') {
          prevSelStart = activeEl.selectionStart;
          prevSelEnd = activeEl.selectionEnd;
        }
      } catch {
        // Number inputs may disallow selectionStart access.
      }
    }

    const tileName = i18n() ? i18n().getTileDisplayName(tile) : `Tile #${i}`;
    const bDesc = tile.building
      ? `${i18n()?.getBuildingLabel(tile.building.type) ?? tile.building.type} L${tile.building.level}`
      : tile.kind === 'corner'
        ? t('tileCornerInfo')
        : tile.kind === 'hub'
          ? t('tileHubInfo')
          : tile.ownerCEO || tile.bankShares > 0
            ? t('tileUndeveloped')
            : t('tileNoOwner');

    const Av = avatarsLib();
    const ctrlToken = tile.ownerCEO
      ? Av?.getSeatToken(pub.playerOrder, tile.ownerCEO)
      : tile.bankShares > 0
        ? Av?.BANK_TOKEN
        : null;

    // Last settled profit for this tile (from viewerFinancials or latest settled history).
    const holdingEntry = (view.viewerFinancials?.holdings || []).find((h) => h.tileIndex === i);
    const lastProfit = holdingEntry?.lastYearProfit ?? null;
    const ownFreeShares = getUnrestrictedShares(pub, priv, i, view.viewerId);
    const ownTotalShares = Object.hasOwn(tile.shares, view.viewerId) ? tile.shares[view.viewerId] : 0;

    // Pending viewer-only build or sealed bids targeting this tile (primary or backup).
    const ownPendingBuild = (priv.ownConstructionOrders || []).find(
      (o) => o.year === pub.year && o.status === 'pending' && o.tileIndex === i,
    );
    const ownPendingPrimaryBid = (priv.ownSealedBids || []).find(
      (b) => b.year === pub.year && b.status === 'pending' && b.primaryTile === i,
    );
    const ownPendingBackupBids = (priv.ownSealedBids || []).filter(
      (b) => b.year === pub.year && b.status === 'pending' && b.backupTile === i,
    );

    // Public contract lock (authoritative projection after control change) & private signed-participant lock.
    const stage = view.clock.stage;
    const hasPublicBuildLock = Boolean(tile.buildContractLockedUntilStep2);
    const hasOwnSignedContractLock =
      !hasPublicBuildLock &&
      stage.startsWith('phase2_') &&
      (
        (priv.ownConditionalConstructionOffers || []).some(
          (o) =>
            o.year === pub.year &&
            o.tileIndex === i &&
            o.status === 'signed' &&
            (o.builderPlayerId === view.viewerId || o.funderPlayerId === view.viewerId),
        ) ||
        (priv.ownConstructionOrders || []).some(
          (o) =>
            o.year === pub.year &&
            o.tileIndex === i &&
            o.status === 'pending' &&
            Boolean(o.isContractLocked || o.contractAuthId) &&
            o.playerId === view.viewerId,
        )
      );

    // Build shareholder breakdown rows.
    let shareRows = '';
    if (tile.kind !== 'corner' && tile.totalShares > 0) {
      for (const pid of pub.playerOrder) {
        const sh = Object.hasOwn(tile.shares, pid) ? tile.shares[pid] : 0;
        if (sh <= 0) continue;
        const tok = Av?.getSeatToken(pub.playerOrder, pid);
        const avHtml = Av
          ? Av.renderAvatarHtml({ avatar: view.avatars?.[pid], name: playerName(view, pid), playerId: pid, playerOrder: pub.playerOrder, size: 22, showShape: false })
          : '';
        const shapeSvg = Av && tok ? Av.renderShapeSvg(tok.shape, tok.color, 11) : '';
        const badges = [];
        if (tile.ownerCEO === pid) badges.push(`<span class="chip-ctrl">${esc(t('tileController'))}</span>`);
        if (tile.actingCEO === pid && tile.actingCEO !== tile.ownerCEO) badges.push(`<span class="chip-ceo">${esc(t('tileActingCeo'))}</span>`);
        shareRows += `<tr>
          <td><span class="holder-cell">${avHtml}${shapeSvg}<strong>${esc(playerName(view, pid))}</strong> <small>${esc(pid)}</small> ${badges.join(' ')}</span></td>
          <td>${sh.toLocaleString()} / ${tile.totalShares.toLocaleString()}</td>
          <td>${formatPct(sh, tile.totalShares)}</td>
        </tr>`;
      }
      if (tile.bankShares > 0) {
        const bShape = Av ? Av.renderShapeSvg(Av.BANK_TOKEN.shape, Av.BANK_TOKEN.color, 11) : '';
        shareRows += `<tr>
          <td><span class="holder-cell">${bShape}<strong>${esc(t('tileBankOwned'))}</strong></span></td>
          <td>${tile.bankShares.toLocaleString()} / ${tile.totalShares.toLocaleString()}</td>
          <td>${formatPct(tile.bankShares, tile.totalShares)}</td>
        </tr>`;
      }
    }

    // Build confirmation sub-view vs standard tile inspector.
    let actionsHtml = '';

    if (uiState.confirmBuildType && tile.kind === 'buildable') {
      const bType = tile.building ? tile.building.type : uiState.confirmBuildType;
      const isUpgrade = Boolean(tile.building);
      const bCfg = pub.config.buildings[bType];
      const nextLvl = isUpgrade ? tile.building.level + 1 : 1;
      const listDelta = isUpgrade
        ? bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1]
        : bCfg.listPrices[0];
      const effCost = computeEffectiveBuildCost(pub, listDelta, bType, view.viewerId);
      const eligible = isViewerBuildEligible(view, i, bType);
      const projFree = priv.freeCash - effCost;
      const projHeld = priv.lockedCash + effCost;
      const projAp = priv.apRemaining - 1;

      let previewBox = '';
      if (uiState.inspectorPreviewLoading) {
        previewBox = `<div class="w9-preview-box w9-preview-loading"><span>${esc(t('tilePreviewLoading'))}</span></div>`;
      } else if (uiState.inspectorPreviewError) {
        previewBox = `<div class="w9-blocked-note">${esc(t('tilePreviewFailed', { msg: uiState.inspectorPreviewError }))}</div>`;
      } else if (uiState.inspectorPreview) {
        const comp = uiState.inspectorPreview.investmentComparison;
        const compareHtml = comp
          ? (() => {
              const histStr =
                Array.isArray(comp.recentProfitHistory) && comp.recentProfitHistory.length > 0
                  ? comp.recentProfitHistory.map((p) => signedMoney(p)).join(' / ')
                  : t('w10NoProfitHistory');
              const condVfRow =
                typeof comp.commitOption.conditionalCurrentYearVfinalDelta === 'number'
                  ? `<tr><td>${esc(t('w10VfinalCondY1012'))}</td><td>$0</td><td class="${comp.commitOption.conditionalCurrentYearVfinalDelta >= 0 ? 'pos' : 'neg'}">${signedMoney(comp.commitOption.conditionalCurrentYearVfinalDelta)}</td></tr>`
                  : '';
              const combinedVfRow =
                typeof comp.commitOption.conditionalCombinedVfinalDelta === 'number'
                  ? `<tr><td>${esc(t('w10VfinalCombinedY1012'))}</td><td>$0</td><td class="${comp.commitOption.conditionalCombinedVfinalDelta >= 0 ? 'pos' : 'neg'}">${signedMoney(comp.commitOption.conditionalCombinedVfinalDelta)}</td></tr>`
                  : '';
              const heatRow = comp.heatImpact
                ? (() => {
                    const hi = comp.heatImpact;
                    const txt = hi.isRecession
                      ? t('w10InvestHeatRecession', {
                          open: hi.openingHeat,
                          proj: hi.recessionProjectedHeat ?? hi.openingHeat + 10,
                          bonus: hi.recessionEnactedStimulusBonus ? t('w10InvestHeatStimBonus') : '',
                        })
                      : t('w10InvestHeatNormal', {
                          before: money(hi.ownSpendBefore),
                          after: money(hi.ownSpendAfter),
                          delta: hi.ownSpendHeatDelta >= 0 ? `+${hi.ownSpendHeatDelta}` : String(hi.ownSpendHeatDelta),
                          need: money(hi.additionalSpendForNextHeatStep ?? 0),
                        });
                    return `<div class="w9-muted-note" style="margin-top:6px"><strong>${esc(t('w10InvestHeatRow'))}:</strong> ${esc(txt)}</div>`;
                  })()
                : '';
              return `<div class="w10-clarity-box" data-w10-invest-compare="1">
                <div class="w10-clarity-head">
                  <strong>${esc(t('w10InvestCompareTitle'))}</strong>
                  <span class="w10-status-pill conditional">${esc(t('w10YearsLeft'))}: ${comp.yearsRemaining}</span>
                </div>
                <table class="w10-compare-table">
                  <thead><tr><th></th><th>${esc(t('w10KeepCashCol'))}</th><th>${esc(t('w10CommitCol'))}</th></tr></thead>
                  <tbody>
                    <tr><td>${esc(t('w10ImmediateOutlay'))}</td><td>$0</td><td>${money(comp.commitOption.immediateOutlay)}</td></tr>
                    <tr><td>${esc(t('w10FreeHeldCash'))}</td><td>${money(comp.keepCash.freeCash)} / ${money(comp.keepCash.heldCash)}</td><td>${money(comp.commitOption.projectedFreeCash)} / ${money(comp.commitOption.projectedHeldCash)}</td></tr>
                    <tr><td>${esc(t('w10ApLeft'))}</td><td>${comp.keepCash.apRemaining}</td><td>${comp.commitOption.projectedApRemaining}</td></tr>
                    <tr><td>${esc(t('w10OpProfitDelta'))}</td><td>$0</td><td class="${comp.commitOption.incrementalOperatingProfit >= 0 ? 'pos' : 'neg'}">${signedMoney(comp.commitOption.incrementalOperatingProfit)}</td></tr>
                    <tr><td>${esc(t('w10VfinalBookDelta'))}</td><td>$0</td><td class="${comp.commitOption.tileVfinalBookOnlyDelta >= 0 ? 'pos' : 'neg'}">${signedMoney(comp.commitOption.tileVfinalBookOnlyDelta)}</td></tr>
                    ${condVfRow}
                    ${combinedVfRow}
                    <tr><td>${esc(t('w10EstWealthTax'))}</td><td>${money(comp.keepCash.estimatedWealthTax)}</td><td>${money(comp.commitOption.estimatedWealthTax)}</td></tr>
                  </tbody>
                </table>
                ${heatRow}
                <div class="w9-muted-note" style="margin-top:6px">
                  ${esc(t('w10ListBookChange'))}: ${money(comp.bookBefore)} → ${money(comp.bookAfter)} (${signedMoney(comp.bookDelta)}) · ${esc(t('w10SharesAfter'))}: ${comp.keepCash.shares.toLocaleString()}/${comp.keepCash.totalShares.toLocaleString()} → ${comp.commitOption.shares.toLocaleString()}/${comp.commitOption.totalShares.toLocaleString()} · ${esc(t('w10ProfitHistory'))}: ${esc(histStr)}
                </div>
                <div class="w9-muted-note" style="margin-top:4px">${esc(t('w10InvestDisclaimer'))}</div>
              </div>`;
            })()
          : '';
        previewBox = `<div class="w9-preview-box">
            <strong>${esc(t('tilePreviewTitle'))}</strong>
            <div class="w9-kv-grid">
              <div><span>${esc(t('previewFreeCash'))}</span><b>${money(uiState.inspectorPreview.projectedFreeCash)}</b></div>
              <div><span>${esc(t('previewOneTimeCost'))}</span><b>${money(uiState.inspectorPreview.oneTimeCost)}</b></div>
              <div><span>${esc(t('previewProfitDelta'))}</span><b class="${uiState.inspectorPreview.profitDelta >= 0 ? 'pos' : 'neg'}">${signedMoney(uiState.inspectorPreview.profitDelta)}</b></div>
              <div><span>${esc(t('previewNetBenefit'))}</span><b class="${uiState.inspectorPreview.netBenefit >= 0 ? 'pos' : 'neg'}">${signedMoney(uiState.inspectorPreview.netBenefit)}</b></div>
            </div>
            ${compareHtml}
          </div>`;
      }

      actionsHtml = `
        <div class="w9-confirm-card">
          <div class="w9-confirm-head">
            <button type="button" class="link-btn" data-w9-act="cancel-build-confirm">← ${esc(t('hudBack'))}</button>
            <strong>${esc(isUpgrade ? t('tileSubmitUpgrade') : t('tileSubmitBuild'))}: ${esc(i18n()?.getBuildingLabel(bType) ?? bType)} L${nextLvl}</strong>
          </div>
          <div class="w9-kv-grid">
            <div><span>${esc(t('confirmBookList'))}</span><b>${money(listDelta)}</b></div>
            <div><span>${esc(t('confirmEffectiveCost'))}</span><b>${esc(t('confirmApCost', { cost: money(effCost) }))}</b></div>
            <div><span>${esc(t('hudCash'))} →</span><b class="${projFree < 0 ? 'neg' : ''}">${money(projFree)}</b></div>
            <div><span>${esc(t('hudHeld'))} →</span><b>${money(projHeld)}</b></div>
            <div><span>${esc(t('hudAp'))} →</span><b>${Math.max(0, projAp)} ${esc(t('hudAp'))}</b></div>
          </div>
          <p class="w9-privacy-note">${esc(t('confirmBuildHint'))}</p>
          ${previewBox}
          ${!eligible ? `<p class="w9-blocked-note">${esc(t('rulesRevalidatedNotice'))}</p>` : ''}
          <div class="w9-btn-stack">
            <button type="button" class="w9-btn-soft" data-w9-act="preview-tile-build" data-btype="${esc(bType)}" ${eligible ? '' : 'disabled'}>${esc(t('tilePreviewBtn'))}</button>
            <button type="button" class="w9-btn-primary" data-w9-act="confirm-tile-build" data-btype="${esc(bType)}" ${eligible && !isBuildSubmitting() ? '' : 'disabled'}>${esc(isBuildSubmitting() ? t('tileBidSubmitting') : (isUpgrade ? t('tileSubmitUpgrade') : t('tileSubmitBuild')))}</button>
          </div>
          <div class="w9-inline-lookups">
            <button type="button" class="link-btn" data-w9-act="lookup-assets">${esc(t('hudAssets'))}</button>
            <button type="button" class="link-btn" data-w9-act="lookup-market">${esc(t('hudMarket'))}</button>
            <button type="button" class="link-btn" data-w9-act="lookup-rules" data-chapter="build">${esc(t('hudRules'))}</button>
          </div>
        </div>`;
    } else if (stage === 'year0_draft') {
      const activePid = pub.draftOrder[pub.draftCursor];
      const canDraft =
        activePid === view.viewerId &&
        tile.kind === 'buildable' &&
        (tile.district === 'Q1' || tile.district === 'Q2') &&
        tile.ownerCEO === null &&
        tile.bankShares === 0 &&
        priv.freeCash >= tile.basePrice;
      if (canDraft) {
        actionsHtml = `<button type="button" class="w9-btn-primary" data-w9-act="draft-tile" data-tile="${i}">${esc(t('tileDraftPlot', { i: pad2(i), price: tile.basePrice }))}</button>`;
      } else {
        const why =
          activePid !== view.viewerId
            ? t('guideWaitDraft', { name: playerName(view, activePid) })
            : tile.ownerCEO !== null
              ? `${t('tileController')}: ${playerName(view, tile.ownerCEO)}`
              : t('tileNoActions');
        actionsHtml = `<p class="w9-blocked-note">${esc(why)}</p>`;
      }
    } else if (
      (stage === 'phase2_negotiation' || stage === 'phase2_veto' || stage === 'phase2_liquidation') &&
      view.clock.remainingSeconds > 0
    ) {
      if (tile.kind === 'corner') {
        actionsHtml = `<p class="w9-muted-note">${esc(t('tileCornerInfo'))}</p>`;
      } else if (tile.ownerCEO === null && tile.bankShares === 0) {
        // Unowned buildable plot or Hub -> Sealed auction bid (minimum = ceil(base * 80 / 100), optional backup).
        const minBid = computeMinSealedBid(tile.basePrice, pub.config);
        const draft = getTileBidDraft(i, minBid);
        const parsedPrimary = parseStrictPositiveInt(draft.primaryBidRaw);
        const backupCandidates = pub.tiles.filter(
          (tl) => tl.index !== i && tl.kind !== 'corner' && tl.ownerCEO === null && tl.bankShares === 0,
        );
        const selBackupIdx = parseStrictPositiveInt(draft.backupTileRaw);
        const selBackupTile = selBackupIdx !== null ? pub.tiles[selBackupIdx] : null;
        const backupMin = selBackupTile ? computeMinSealedBid(selBackupTile.basePrice, pub.config) : 1;
        const parsedBackup = parseStrictPositiveInt(draft.backupBidRaw);
        const escrowAmt =
          parsedPrimary !== null
            ? draft.backupTileRaw && parsedBackup !== null
              ? Math.max(parsedPrimary, parsedBackup)
              : parsedPrimary
            : minBid;

        const existingDraft = getExistingTileBidDraft(i);
        const bidBusy = isBidSubmitting();
        const liveCheck = validateSealedBidDraft(view, i, draft);
        const feedbackMsg = draft.errorMsg || (!liveCheck.ok && (existingDraft || priv.apRemaining < 1 || ownPendingPrimaryBid || priv.freeCash < minBid) ? liveCheck.error : '');
        const disableSubmit = bidBusy || Boolean(ownPendingPrimaryBid) || priv.apRemaining < 1;

        let backupOptions = `<option value="">${esc(t('tileBidBackupNone'))}</option>`;
        let backupListed = draft.backupTileRaw === '';
        for (const cand of backupCandidates) {
          const cMin = computeMinSealedBid(cand.basePrice, pub.config);
          const isSel = String(cand.index) === String(draft.backupTileRaw);
          if (isSel) backupListed = true;
          backupOptions += `<option value="${cand.index}" ${isSel ? 'selected' : ''}>#${pad2(cand.index)} · ${esc(i18n()?.getTileDisplayName(cand) ?? '')} (${money(cMin)}+)</option>`;
        }
        if (!backupListed && draft.backupTileRaw) {
          backupOptions += `<option value="${esc(draft.backupTileRaw)}" selected>#${pad2(selBackupIdx ?? 0)} — ${esc(t('tileNoOwner'))} ✕</option>`;
        }

        actionsHtml = `
          <div class="w9-bid-box">
            <label class="w9-field">
              <span>${esc(t('tileBidPrimaryLabel', { min: money(minBid) }))}</span>
              <input id="w9-sealed-bid-amt" type="number" inputmode="numeric" min="${minBid}" step="1" value="${esc(draft.primaryBidRaw)}" />
            </label>
            <label class="w9-field">
              <span>${esc(t('tileBidBackupLabel'))}</span>
              <select id="w9-sealed-backup-tile" data-w9-change="sealed-backup-tile">${backupOptions}</select>
            </label>
            ${draft.backupTileRaw ? `
            <label class="w9-field">
              <span>${esc(t('tileBidBackupAmtLabel', { min: money(backupMin) }))}</span>
              <input id="w9-sealed-backup-amt" type="number" inputmode="numeric" min="${backupMin}" step="1" value="${esc(draft.backupBidRaw)}" />
            </label>` : ''}
            <p id="w9-bid-escrow-note" class="w9-muted-note">${esc(t('tileBidEscrowNote', { escrow: money(escrowAmt), free: money(priv.freeCash) }))}</p>
            <div id="w9-bid-feedback" class="w9-blocked-note" ${feedbackMsg ? '' : 'hidden'}>${esc(feedbackMsg)}</div>
            <div class="w9-btn-row">
              <button type="button" class="w9-btn-primary" data-w9-act="submit-tile-bid" data-tile="${i}" ${disableSubmit ? 'disabled' : ''}>${esc(bidBusy ? t('tileBidSubmitting') : t('tileSubmitBid'))}</button>
              <button type="button" class="w9-btn-soft" data-w9-act="open-actions-tile">${esc(t('hudActions'))}</button>
            </div>
            <div class="w9-inline-lookups">
              <button type="button" class="link-btn" data-w9-act="lookup-assets">${esc(t('hudAssets'))}</button>
              <button type="button" class="link-btn" data-w9-act="lookup-market">${esc(t('hudMarket'))}</button>
              <button type="button" class="link-btn" data-w9-act="lookup-rules" data-chapter="auction">${esc(t('hudRules'))}</button>
            </div>
          </div>`;
      } else if (tile.kind === 'buildable') {
        // If viewer had an unsubmitted sealed bid draft on this plot before a live update made it owned, explain clearly.
        const prevDraft = getExistingTileBidDraft(i);
        const staleDraftNotice = prevDraft
          ? `<div class="w9-blocked-note">${esc(t('tileDraftInvalidatedNote', { amt: prevDraft.primaryBidRaw }))} ${esc(t('tileBidErrUnavail'))}</div>`
          : '';
        const isActing = tile.actingCEO === view.viewerId;
        if (ownPendingBuild) {
          actionsHtml = `${staleDraftNotice}<div class="w9-pending-banner">${esc(t('tilePendingBuildTag', { type: ownPendingBuild.buildingType || tile.building?.type || '', lvl: (tile.building?.level || 0) + 1 }))}</div>`;
        } else if (!isActing) {
          const blockedMsg =
            tile.ownerCEO === view.viewerId
              ? t('tileControllerLockedCeo', { ceo: playerName(view, tile.actingCEO) })
              : ownTotalShares > 0
                ? t('tileNotController', { ceo: playerName(view, tile.actingCEO) })
                : t('tileNotOwnerBlocked', { ceo: playerName(view, tile.actingCEO) });
          actionsHtml = `${staleDraftNotice}<p class="w9-blocked-note">${esc(blockedMsg)}</p>`;
        } else if (tile.acquiredYear !== null && tile.acquiredYear >= pub.year) {
          actionsHtml = `${staleDraftNotice}<p class="w9-blocked-note">${esc(t('tileBuiltJustNow'))}</p>`;
        } else if (tile.constructionActionYear === pub.year) {
          actionsHtml = `${staleDraftNotice}<p class="w9-blocked-note">${esc(t('tileAlreadyActed'))}</p>`;
        } else if (!tile.building) {
          const buildBusyBanner = isBuildSubmitting()
            ? `<div class="w9-pending-banner">${esc(t('tileBidSubmitting'))}</div>`
            : '';
          const cards = ['R', 'I', 'C', 'P'].map((bt) => {
            const listP = pub.config.buildings[bt].listPrices[0];
            const eff = computeEffectiveBuildCost(pub, listP, bt, view.viewerId);
            const ok = priv.apRemaining > 0 && priv.freeCash >= eff;
            return `<button type="button" class="w9-build-opt" data-w9-act="choose-build-type" data-btype="${bt}" ${ok ? '' : 'disabled'}>
              <span><strong>${esc(i18n()?.getBuildingLabel(bt) ?? bt)}</strong><small>L1 · 1 ${esc(t('hudAp'))}</small></span>
              <b>${money(eff)}</b>
            </button>`;
          }).join('');
          actionsHtml = `${staleDraftNotice}${buildBusyBanner}<div class="w9-build-list">${cards}</div>`;
        } else {
          const buildBusyBanner = isBuildSubmitting()
            ? `<div class="w9-pending-banner">${esc(t('tileBidSubmitting'))}</div>`
            : '';
          const bCfg = pub.config.buildings[tile.building.type];
          if (tile.building.level < bCfg.maxLevel) {
            const delta = bCfg.listPrices[tile.building.level] - bCfg.listPrices[tile.building.level - 1];
            const eff = computeEffectiveBuildCost(pub, delta, tile.building.type, view.viewerId);
            const ok = priv.apRemaining > 0 && priv.freeCash >= eff;
            actionsHtml = `${staleDraftNotice}${buildBusyBanner}<button type="button" class="w9-btn-primary" data-w9-act="choose-build-type" data-btype="${esc(tile.building.type)}" ${ok ? '' : 'disabled'}>
              ${esc(t('tileSubmitUpgrade'))} → ${esc(tile.building.type)}${tile.building.level + 1} (${money(eff)})
            </button>`;
          } else {
            actionsHtml = `${staleDraftNotice}<p class="w9-muted-note">${esc(t('tileMaxLevel', { code: `${tile.building.type}${tile.building.level}` }))}</p>`;
          }
        }
        // Quick secondary action links scoped to this tile.
        actionsHtml += `<div class="w9-quick-links">
          <button type="button" class="w9-chip-btn" data-w9-act="quick-trade" data-tile="${i}">${esc(t('tileQuickTrade'))}</button>
          <button type="button" class="w9-chip-btn" data-w9-act="quick-cobuild" data-tile="${i}">${esc(t('tileQuickCoBuild'))}</button>
          <button type="button" class="w9-chip-btn" data-w9-act="quick-delegate" data-tile="${i}">${esc(t('tileQuickDelegate'))}</button>
          <button type="button" class="w9-chip-btn" data-w9-act="quick-covert" data-tile="${i}">${esc(t('tileQuickCovert'))}</button>
        </div>`;
      } else {
        const prevDraft = getExistingTileBidDraft(i);
        const staleDraftNotice = prevDraft
          ? `<div class="w9-blocked-note">${esc(t('tileDraftInvalidatedNote', { amt: prevDraft.primaryBidRaw }))} ${esc(t('tileBidErrUnavail'))}</div>`
          : '';
        actionsHtml = `${staleDraftNotice}<div class="w9-quick-links">
          <button type="button" class="w9-chip-btn" data-w9-act="quick-trade" data-tile="${i}">${esc(t('tileQuickTrade'))}</button>
          <button type="button" class="w9-chip-btn" data-w9-act="quick-covert" data-tile="${i}">${esc(t('tileQuickCovert'))}</button>
        </div>`;
      }
    } else {
      actionsHtml = `<p class="w9-muted-note">${esc(t('tileNoActions'))}</p>`;
    }

    const pendingBidBanners = [];
    if (ownPendingPrimaryBid) {
      let line = t('tilePendingBidPrimary', { amt: money(ownPendingPrimaryBid.primaryBid) });
      if (ownPendingPrimaryBid.backupTile !== null && ownPendingPrimaryBid.backupBid !== null) {
        line += ` · ${t('assetsPendingBidWithBackup', {
          tile: pad2(ownPendingPrimaryBid.primaryTile),
          amt: money(ownPendingPrimaryBid.primaryBid),
          backup: pad2(ownPendingPrimaryBid.backupTile),
          backupAmt: money(ownPendingPrimaryBid.backupBid),
        })}`;
      }
      pendingBidBanners.push(
        `<div class="w9-pending-banner">${esc(line)} · ${esc(t('tilePendingBidEscrow', { amt: money(ownPendingPrimaryBid.depositLocked ?? ownPendingPrimaryBid.primaryBid) }))}</div>`,
      );
    }
    for (const b of ownPendingBackupBids) {
      pendingBidBanners.push(
        `<div class="w9-pending-banner">${esc(t('tilePendingBidBackup', { primary: pad2(b.primaryTile), amt: money(b.backupBid ?? 0) }))}</div>`,
      );
    }

    const tenderTilePackages =
      view.decisionClarity?.tenders?.enabled && view.decisionClarity.tenders.isProgramYearNow
        ? (view.decisionClarity.tenders.currentYearPackages || []).filter(
            (pkg) => pkg.status === 'open' && pkg.viewerEligible && (pkg.viewerQualifyingTiles || []).includes(i),
          )
        : [];
    const tenderTileBanner =
      tenderTilePackages.length > 0
        ? `<div class="w10-clarity-box" data-w10-tile-tender="1">
            <div class="w10-clarity-head">
              <strong>${esc(t('w10TenderTitle'))}</strong>
              <button type="button" class="w9-chip-btn" data-w9-act="open-tender-panel">${esc(t('w10TenderOpenPanelBtn'))}</button>
            </div>
            ${tenderTilePackages
              .map(
                (pkg) =>
                  `<div class="small">${esc(
                    t('w10TenderTileDiscover', {
                      key: pkg.key,
                      districts: pkg.districts.join(' + '),
                      ceil: money(pkg.ceiling),
                    }),
                  )}</div>`,
              )
              .join('')}
          </div>`
        : '';

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-sheet-eyebrow">#${pad2(i)} ${tile.district ? '· ' + esc(tile.district) : ''}</div>
      <h2 class="w9-sheet-title">${esc(tileName)}</h2>
      <p class="w9-sheet-sub">${esc(bDesc)}</p>

      ${tile.kind !== 'corner' ? `
      <div class="w9-kv-grid">
        <div><span>${esc(t('tileBasePrice'))}</span><b>${money(tile.basePrice)}</b></div>
        <div><span>${esc(t('tileBookValue'))}</span><b>${money(uiState.bridge.computeTileBook(tile, pub.config))}</b></div>
        <div><span>${esc(t('tileAttraction'))}</span><b>${tile.attraction >= 0 ? '+' : ''}${tile.attraction}</b></div>
        <div><span>${esc(t('tileLastProfit'))}</span><b class="${lastProfit != null ? (lastProfit >= 0 ? 'pos' : 'neg') : ''}">${lastProfit != null ? signedMoney(lastProfit) : '—'}</b></div>
      </div>` : ''}

      ${tile.kind !== 'corner' ? `
      <div class="w9-owner-block">
        <div class="w9-owner-line">
          <span>${esc(t('tileController'))}:</span>
          <strong>${ctrlToken && Av ? Av.renderShapeSvg(ctrlToken.shape, ctrlToken.color, 12) : ''} ${esc(tile.ownerCEO ? playerName(view, tile.ownerCEO) : tile.bankShares > 0 ? t('tileBankOwned') : t('tileNoOwner'))}</strong>
        </div>
        ${tile.actingCEO && tile.actingCEO !== tile.ownerCEO ? `
        <div class="w9-owner-line">
          <span>${esc(t('tileActingCeo'))}:</span>
          <strong>${esc(playerName(view, tile.actingCEO))}</strong>
        </div>` : ''}
        ${hasPublicBuildLock ? `<div class="w9-lock-pill">${esc(t('tileLockNotice'))}</div>` : ''}
        ${hasOwnSignedContractLock ? `<div class="w9-lock-pill w9-lock-pill-private">${esc(t('tileOwnContractLockNotice'))}</div>` : ''}
        ${ownTotalShares > 0 ? `<div class="w9-owner-line"><span>${esc(t('tileOwnFreeShares'))}:</span><b>${ownFreeShares.toLocaleString()} / ${ownTotalShares.toLocaleString()}</b></div>` : ''}
      </div>` : ''}

      ${shareRows ? `
      <div class="w9-table-wrap">
        <table class="w9-mini-table">
          <thead><tr><th>${esc(t('tileShareholders'))}</th><th>${esc(t('colShares'))}</th><th>%</th></tr></thead>
          <tbody>${shareRows}</tbody>
        </table>
      </div>` : ''}

      ${pendingBidBanners.join('')}
      ${tenderTileBanner}

      <div class="w9-actions-section">
        ${actionsHtml}
      </div>
    `;

    sheet.scrollTop = prevScrollTop;
    if (prevActiveId) {
      const nextEl = document.getElementById(prevActiveId);
      if (nextEl && typeof nextEl.focus === 'function') {
        try {
          nextEl.focus({ preventScroll: true });
          if (typeof prevSelStart === 'number' && typeof nextEl.setSelectionRange === 'function') {
            nextEl.setSelectionRange(prevSelStart, prevSelEnd ?? prevSelStart);
          }
        } catch {
          // Ignore focus/selection restoration errors in non-text inputs or minimal DOMs.
        }
      }
    }
  }

  // ==================== WIDE ASSETS MODAL (09.5) ====================

  function openAssetsModal(tab = 'overview') {
    captureLookupReturnContext();
    uiState.assetsTab = tab;
    openSheetShell('assets', true);
    renderAssetsModalContent();
  }

  function renderAssetsModalContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'assets') return;
    const pub = view.publicState;
    const priv = view.privateState;
    const fin = view.viewerFinancials;
    const vid = view.viewerId;
    const pPub = pub.publicPlayers[vid];
    const viewerBankRatePct = fin ? (rationalNum(fin.viewerBankRate) * 100).toFixed(1) : '—';

    let bodyHtml = '';
    if (uiState.assetsTab === 'overview') {
      bodyHtml = `
        <div class="w9-summary-row">
          <div><span>${esc(t('hudNetWorth'))}</span><strong>${money(priv.netWorth)}</strong><span class="sub">${esc(t('assetsFormulaNote'))}</span></div>
          <div><span>${esc(t('hudCash'))}</span><strong>${money(priv.freeCash)}</strong><span class="sub">${esc(t('hudHeld'))}: ${money(priv.lockedCash)} · ${esc(t('hudTotalCash'))}: ${money(priv.cash)}</span></div>
          <div><span>${esc(t('hudDebt'))}</span><strong class="${priv.bankDebt > 0 ? 'neg' : ''}">${money(priv.bankDebt)}</strong><span class="sub">${esc(t('assetsEstInterest'))}: ${money(fin?.estimatedBankInterest ?? 0)}</span></div>
        </div>
        <div class="w9-two-col">
          <div>
            <h3>${esc(t('assetsCashTitle'))}</h3>
            <div class="w9-stat-row"><span>${esc(t('hudTotalCash'))}</span><b>${money(priv.cash)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('hudHeld'))}</span><b>${money(priv.lockedCash)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsHoldingsBook'))}</span><b>${money(fin?.holdingsBookTotal ?? 0)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsReceivables'))}</span><b>${money(priv.activeP2PReceivables ?? 0)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsP2PDebt'))}</span><b>${money(priv.activeP2PDebt ?? 0)}</b></div>
          </div>
          <div>
            <h3>${esc(t('hudCredit'))} &amp; ${esc(t('assetsBorrowLimit'))}</h3>
            <div class="w9-stat-row"><span>${esc(t('hudCredit'))}</span><b>${pPub?.creditScore ?? 600}</b></div>
            <div class="w9-stat-row"><span>${esc(t('hudPrestige'))}</span><b>${pPub?.prestige ?? 0}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsBorrowLimit'))}</span><b>${money(view.viewerMaxDebt)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsHeadroom'))}</span><b>${money(fin?.borrowingHeadroom ?? 0)}</b></div>
            <div class="w9-stat-row"><span>${esc(t('assetsBankRate'))}</span><b>${viewerBankRatePct}% <small>(${esc(t('assetsBaseRate'))}: ${fin?.effectiveBaseRatePct ?? 0}%)</small></b></div>
            ${pub.macroState === 'recession' ? `<div class="w9-note">${esc(t('assetsRecessionNoBorrow'))}</div>` : ''}
          </div>
        </div>
        ${pPub?.role || priv.secretObjective ? `
        <div class="w9-note" style="margin-top:16px">
          ${pPub?.role ? `<div><strong>${esc(t('assetsRoleLabel'))}:</strong> ${esc(i18n()?.getRoleMeta(pPub.role)?.name ?? pPub.role)} — ${esc(i18n()?.getRoleMeta(pPub.role)?.summary ?? '')}</div>` : ''}
          ${priv.secretObjective ? `<div><strong>${esc(t('assetsObjectiveLabel'))}:</strong> ${esc(i18n()?.getObjectiveMeta(priv.secretObjective)?.name ?? priv.secretObjective)} (+${i18n()?.getObjectiveMeta(priv.secretObjective)?.points ?? 0}) — ${esc(i18n()?.getObjectiveMeta(priv.secretObjective)?.desc ?? '')}</div>` : ''}
        </div>` : ''}
        ${(() => {
          const objProg = view.decisionClarity?.objectiveProgress;
          if (!objProg || !objProg.available || !objProg.objectiveId) return '';
          const objMeta = i18n()?.getObjectiveMeta?.(objProg.objectiveId);
          const statusMap = {
            final_achieved: { cls: 'achieved', txt: t('w10ObjStatusFinalAchieved', { pts: objProg.points }) },
            final_missed: { cls: 'missed', txt: t('w10ObjStatusFinalMissed') },
            locked_achieved: { cls: 'achieved', txt: t('w10ObjStatusLockedAchieved', { pts: objProg.points }) },
            currently_met: { cls: 'achieved', txt: t('w10ObjStatusCurrentlyMet', { pts: objProg.points }) },
            in_progress: { cls: 'conditional', txt: t('w10ObjStatusInProgress', { pts: objProg.points }) },
          };
          const stInfo = statusMap[objProg.status] || { cls: 'conditional', txt: objProg.status };
          const fmtUnit = (val, unit) =>
            unit === 'cash' ? money(val) : unit === 'boolean' ? (val ? '1' : '0') : String(val);

          let detailBanner = '';
          if (objProg.cashFortressDetail) {
            const cf = objProg.cashFortressDetail;
            const taxLabel = cf.taxKind === 'actual' ? t('w10ObjTaxActual') : t('w10ObjTaxProjected');
            detailBanner = `<div class="small" style="margin-top:6px">
              <div><strong>${esc(t('w10ObjCashFortressLine', { pre: money(cf.preTaxCash), taxLabel, tax: money(cf.wealthTax), after: money(cf.cashAfterTax) }))}</strong>${cf.afterTaxShortfall > 0 ? ` — <span class="neg">${esc(t('w10ObjShortfall', { val: money(cf.afterTaxShortfall) }))}</span>` : ` — <span class="pos">${esc(t('w10ObjMetTag'))}</span>`}</div>
              <div>${esc(t('w10ObjDebtLine', { total: money(cf.totalDebt), bank: money(cf.bankDebt), p2p: money(cf.activeP2PDebt) }))}</div>
              <div>${esc(t('w10ObjDevPlotsLine', { cur: cf.developedCeoCount }))}</div>
            </div>`;
          } else if (objProg.cityCreditorDetail) {
            const cc = objProg.cityCreditorDetail;
            detailBanner = `<div class="small" style="margin-top:6px">
              <div><strong>${esc(t('w10ObjCreditorLine', { int: money(cc.qualifyingInterest), cap: cc.currentRateCapPct, bor: cc.qualifyingBorrowerCount }))}</strong></div>
              ${cc.subThresholdLoansOrOffersCount > 0 ? `<div class="neg">${esc(t('w10ObjCreditorSubWarn', { n: cc.subThresholdLoansOrOffersCount }))}</div>` : ''}
            </div>`;
          }

          const condRows = (objProg.conditions || [])
            .map((c) => {
              const cLabel = t(`w10Cond_${c.key}`);
              const rightTxt = c.met
                ? `${fmtUnit(c.current, c.unit)} / ${fmtUnit(c.target, c.unit)} · ${t('w10ObjMetTag')}`
                : `${fmtUnit(c.current, c.unit)} / ${fmtUnit(c.target, c.unit)} · ${t('w10ObjShortfall', { val: fmtUnit(c.shortfall, c.unit) })}`;
              return `<div class="w10-cond-row ${c.met ? 'met' : ''}">
                <span>${esc(cLabel)}</span>
                <b class="${c.met ? 'pos' : ''}">${esc(rightTxt)}</b>
              </div>`;
            })
            .join('');

          return `<div class="w10-clarity-box" data-w10-objective-progress="${esc(objProg.objectiveId)}" style="margin-top:14px">
            <div class="w10-clarity-head">
              <strong>${esc(t('w10ObjProgressTitle'))}: ${esc(objMeta?.name ?? objProg.objectiveId)}</strong>
              <span class="w10-status-pill ${stInfo.cls}">${esc(stInfo.txt)}</span>
            </div>
            <div class="w9-muted-note">${esc(objMeta?.desc ?? '')}</div>
            ${detailBanner}
            <div class="w10-cond-list">${condRows}</div>
          </div>`;
        })()}
        ${view.lastSettlementSummary ? (() => {
          const s = view.lastSettlementSummary;
          const heatInfo = s.recessionTriggered && typeof s.rawHeatBeforeReset === 'number'
            ? `${s.closingHeat} (${t('marketHeatResetBadge', { raw: s.rawHeatBeforeReset })})`
            : `${s.closingHeat}`;
          const heatBreakdownLine = s.wasRecession
            ? t('w10SettleHeatRecession', {
                open: s.openingHeat,
                close: s.closingHeat,
                gain: s.recessionRecoveryGain ?? Math.max(0, s.closingHeat - s.openingHeat),
                stim: s.qualifyingStimulusInRecession ? t('w10SettleHeatRecessionStim') : '',
              })
            : typeof s.constructionSpendB === 'number'
              ? t('w10SettleHeatBreakdown', {
                  open: s.openingHeat,
                  B: money(s.constructionSpendB),
                  L: money(s.netVoluntaryDebtL ?? 0),
                  sd: s.spendDebtHeatDelta ?? 0,
                  ut: s.utilizationHeatDelta ?? 0,
                  cool: s.baseCooling ?? 8,
                  raw: s.rawHeatBeforeReset,
                  close: s.closingHeat,
                })
              : '';
          return `<div class="w9-settlement-card">
            <div class="w9-settlement-head">
              <h3>${esc(t('assetsLastSettlementTitle', { y: s.year }))}</h3>
              <button type="button" class="link-btn" data-w9-act="lookup-market">${esc(t('assetsOpenMarketTrends'))}</button>
            </div>
            ${heatBreakdownLine ? `<div class="w10-clarity-box ${s.recessionTriggered ? 'warn' : ''}" style="margin:6px 0 10px"><div>${esc(heatBreakdownLine)}</div>${s.recessionTriggered ? `<div><strong>${esc(t('w10SettleRecessionReset'))}</strong></div>` : ''}</div>` : ''}
            <div class="w9-stat-row"><span>${esc(t('marketSeriesOwn'))}</span><b class="${s.holdingsProfit >= 0 ? 'pos' : 'neg'}">${signedMoney(s.holdingsProfit)}</b></div>
            ${(s.tenderAwardsWon ?? 0) > 0 || (s.tenderLostCount ?? 0) > 0 ? `<div class="w9-stat-row"><span>${esc(t('w10SettleTenderSummary', { won: s.tenderAwardsWon ?? 0, lost: s.tenderLostCount ?? 0, net: signedMoney(s.tenderNetProfit ?? 0) }))}</span><b class="${(s.tenderNetProfit ?? 0) >= 0 ? 'pos' : 'neg'}">${signedMoney(s.tenderNetProfit ?? 0)}</b></div>` : ''}
            ${s.bankInterestPaid > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleItemInterest', { amt: money(s.bankInterestPaid) }))}</span><b class="neg">-${money(s.bankInterestPaid)}</b></div>` : ''}
            ${s.wealthTaxPaid > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleItemTax', { amt: money(s.wealthTaxPaid) }))}</span><b class="neg">-${money(s.wealthTaxPaid)}</b></div>` : ''}
            ${s.insurancePayout > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleItemInsPayout', { amt: money(s.insurancePayout) }))}</span><b class="pos">+${money(s.insurancePayout)}</b></div>` : ''}
            ${s.cancelledInsuranceCount > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleItemInsCancelled', { n: s.cancelledInsuranceCount, amt: money(s.cancelledInsuranceRefund) }))}</span><b class="pos">+${money(s.cancelledInsuranceRefund)}</b></div>` : ''}
            ${(s.expiredInsuranceCount ?? 0) > 0 ? `<div class="w9-stat-row"><span>${esc(t('w10SettleExpiredIns', { n: s.expiredInsuranceCount }))}</span><b>0</b></div>` : ''}
            ${s.completedBuildsCount > 0 || s.cancelledBuildsCount > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleRowConstruction'))}</span><b>${esc([s.completedBuildsCount > 0 ? t('settleItemBuildsDone', { n: s.completedBuildsCount }) : '', s.cancelledBuildsCount > 0 ? t('settleItemBuildsCancelled', { n: s.cancelledBuildsCount }) : ''].filter(Boolean).join(' · '))}</b></div>` : ''}
            ${s.wonAuctionsCount > 0 ? `<div class="w9-stat-row"><span>${esc(t('settleRowAuction'))}</span><b>${esc(t('settleItemAuctionsWon', { n: s.wonAuctionsCount }))}</b></div>` : ''}
            ${s.enteredChapter11 ? `<div class="w9-stat-row"><span>${esc(t('finalColCh11'))}</span><b class="neg">${esc(t('settleItemCh11'))}</b></div>` : ''}
            <div class="w9-stat-row"><span>${esc(t('hudTotalCash'))} / ${esc(t('hudDebt'))} / ${esc(t('marketSeriesHeat'))}</span><b>${money(s.endingCash)} · ${money(s.endingBankDebt)} · ${esc(heatInfo)}</b></div>
          </div>`;
        })() : ''}
      `;
    } else if (uiState.assetsTab === 'holdings') {
      const holdings = (fin?.holdings || []).filter((h) => {
        if (uiState.assetsFilter === 'shares') return h.shares > 0;
        if (uiState.assetsFilter === 'control') return h.isController;
        if (uiState.assetsFilter === 'managed') return h.isActingCEO;
        return true;
      });
      const filterPills = ['all', 'shares', 'control', 'managed']
        .map((k) => {
          const lbl = k === 'all' ? t('assetsFilterAll') : k === 'shares' ? t('assetsFilterShares') : k === 'control' ? t('assetsFilterControl') : t('assetsFilterManaged');
          return `<button type="button" class="w9-filter-pill ${uiState.assetsFilter === k ? 'active' : ''}" data-w9-act="assets-filter" data-filter="${k}">${esc(lbl)}</button>`;
        })
        .join('');
      const rows = holdings.map((h) => {
        const tile = pub.tiles[h.tileIndex];
        const bText = tile?.building ? `${tile.building.type}${tile.building.level}` : tile?.kind === 'hub' ? t('tileHubShort') : '—';
        return `<tr>
          <td><button type="button" class="link-btn" data-w9-act="inspect-from-modal" data-tile="${h.tileIndex}">#${pad2(h.tileIndex)} · ${esc(i18n()?.getTileDisplayName(tile) ?? '')}</button></td>
          <td>${esc(bText)}</td>
          <td>${h.shares.toLocaleString()} (${formatPct(h.shares, h.totalShares)})</td>
          <td>${h.unrestrictedShares.toLocaleString()}</td>
          <td>${money(h.bookValue)}</td>
          <td class="${h.lastYearProfit != null ? (h.lastYearProfit >= 0 ? 'pos' : 'neg') : ''}">${h.lastYearProfit != null ? signedMoney(h.lastYearProfit) : '—'}</td>
        </tr>`;
      }).join('');
      bodyHtml = `
        <div class="w9-filter-bar">${filterPills}</div>
        ${rows ? `
        <div class="w9-table-wrap">
          <table>
            <thead><tr><th>${esc(t('colTile'))}</th><th>${esc(t('colType'))}</th><th>${esc(t('colShares'))}</th><th>${esc(t('colFree'))}</th><th>${esc(t('colBook'))}</th><th>${esc(t('colLastP'))}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>` : `<p class="w9-muted-note">${esc(t('assetsNoHoldings'))}</p>`}
      `;
    } else {
      const items = [];
      const matchedHoldIds = new Set();
      const matchedOrderIds = new Set();
      for (const o of priv.ownConstructionOrders || []) {
        if (o.year === pub.year && o.status === 'pending') {
          if (o.id) matchedOrderIds.add(o.id);
          if (o.orderingPlayerHoldId) matchedHoldIds.add(o.orderingPlayerHoldId);
          for (const ci of o.coInvestors || []) {
            if (ci?.holdId) matchedHoldIds.add(ci.holdId);
          }
          const bLabel = o.buildingType ? (i18n()?.getBuildingLabel(o.buildingType) ?? o.buildingType) : '';
          const lbl =
            o.action === 'upgrade'
              ? t('assetsPendingUpgrade', { type: bLabel, tile: pad2(o.tileIndex) })
              : o.action === 'demolish'
                ? t('assetsPendingDemolish', { tile: pad2(o.tileIndex) })
                : t('assetsPendingBuild', { type: bLabel, tile: pad2(o.tileIndex) });
          items.push({ tile: o.tileIndex, label: lbl, right: money(o.totalCost ?? 0) });
        }
      }
      for (const b of priv.ownSealedBids || []) {
        if (b.year === pub.year && b.status === 'pending') {
          if (b.id) matchedOrderIds.add(b.id);
          if (b.holdId) matchedHoldIds.add(b.holdId);
          const hasBackup = typeof b.backupTile === 'number' && typeof b.backupBid === 'number';
          const lbl = hasBackup
            ? t('assetsPendingBidWithBackup', {
                tile: pad2(b.primaryTile),
                amt: money(b.primaryBid),
                backup: pad2(b.backupTile),
                backupAmt: money(b.backupBid),
              })
            : t('assetsPendingBid', { tile: pad2(b.primaryTile), amt: money(b.primaryBid) });
          items.push({ tile: b.primaryTile, label: lbl, right: money(b.depositLocked ?? b.primaryBid) });
        }
      }
      for (const b of priv.ownMunicipalTenderBids || []) {
        if (b.year === pub.year && b.status === 'pending') {
          if (b.id) matchedOrderIds.add(b.id);
          if (b.holdId) matchedHoldIds.add(b.holdId);
          items.push({
            tile: -1,
            label: t('w10TenderPrivateReceipt', {
              y: b.year,
              key: b.packageKey,
              quote: money(b.quote),
              status: i18n()?.translateOrderStatus ? i18n().translateOrderStatus(b.status) : b.status,
            }),
            right: money(b.depositLocked ?? 100),
          });
        }
      }
      for (const c of priv.ownCovertOrders || []) {
        if (c.year === pub.year && c.status === 'pending') {
          if (c.id) matchedOrderIds.add(c.id);
          if (c.holdId) matchedHoldIds.add(c.holdId);
          const act = c.action || {};
          const rawKind = act.kind || c.kind || 'covert';
          const kLabel = i18n()?.translateCovertKind ? i18n().translateCovertKind(rawKind) : rawKind;
          const tileIdx =
            typeof act.tileIndex === 'number'
              ? act.tileIndex
              : typeof c.targetTile === 'number'
                ? c.targetTile
                : -1;
          const targetPid =
            typeof act.defendantId === 'string'
              ? act.defendantId
              : typeof c.targetPlayerId === 'string'
                ? c.targetPlayerId
                : null;
          const fee = typeof c.feePaid === 'number' ? c.feePaid : (c.cost ?? 0);
          let lbl;
          if (tileIdx >= 0) {
            lbl = t('assetsPendingCovertTile', { kind: kLabel, tile: pad2(tileIdx) });
          } else if (targetPid) {
            lbl = t('assetsPendingCovertTarget', {
              kind: kLabel,
              target: `${playerName(view, targetPid)} (${targetPid})`,
            });
          } else {
            lbl = t('assetsPendingCovert', { kind: kLabel });
          }
          items.push({ tile: tileIdx, label: lbl, right: money(fee) });
        }
      }
      const matchedHolds = [];
      const unmatchedHolds = [];
      for (const h of priv.ownEscrowHolds || []) {
        const isBacked =
          (h.id && matchedHoldIds.has(h.id)) ||
          (h.orderId && matchedOrderIds.has(h.orderId));
        if (isBacked) {
          matchedHolds.push(h);
        } else {
          unmatchedHolds.push(h);
          const pLabel = i18n()?.translateEscrowPurpose ? i18n().translateEscrowPurpose(h.purpose) : h.purpose;
          items.push({ tile: -1, label: t('assetsPendingEscrow', { purpose: pLabel }), right: money(h.amount) });
        }
      }
      for (const o of priv.ownDirectTradeOffers || []) {
        if (o.status === 'open') {
          items.push({
            tile: o.tileIndex,
            label: t('assetsPendingTrade', { tile: pad2(o.tileIndex), shares: o.shareAmount.toLocaleString() }),
            right: money(o.cashPrice),
          });
        }
      }
      const backedTotal = matchedHolds.reduce((s, h) => s + (h.amount || 0), 0);
      const otherTotal = unmatchedHolds.reduce((s, h) => s + (h.amount || 0), 0);
      const escrowSummaryNote =
        priv.lockedCash > 0 && backedTotal > 0
          ? `<div class="w9-escrow-summary-note">${esc(
              otherTotal > 0
                ? t('assetsEscrowOtherNote', {
                    total: money(priv.lockedCash),
                    orders: money(backedTotal),
                  })
                : t('assetsEscrowBackedNote', { total: money(priv.lockedCash) }),
            )}</div>`
          : '';
      bodyHtml = items.length
        ? items.map((it) => `<div class="w9-stat-row">
            <span>${it.tile >= 0 ? `<button type="button" class="link-btn" data-w9-act="inspect-from-modal" data-tile="${it.tile}">${esc(it.label)}</button>` : esc(it.label)}</span>
            <b>${esc(it.right)}</b>
          </div>`).join('') + escrowSummaryNote
        : `<p class="w9-muted-note">${esc(t('assetsNoPending'))}</p>`;
    }

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-wide-head">
        <h2>${esc(t('assetsTitle'))}</h2>
        <span class="w9-live-clock-chip" data-w9-clock-mirror="1">${esc(uiState.bridge?.getClockText?.() || '')}</span>
      </div>
      <div class="w9-tabs">
        <button type="button" aria-current="${uiState.assetsTab === 'overview'}" data-w9-act="assets-tab" data-tab="overview">${esc(t('assetsTabOverview'))}</button>
        <button type="button" aria-current="${uiState.assetsTab === 'holdings'}" data-w9-act="assets-tab" data-tab="holdings">${esc(t('assetsTabHoldings'))}</button>
        <button type="button" aria-current="${uiState.assetsTab === 'pending'}" data-w9-act="assets-tab" data-tab="pending">${esc(t('assetsTabPending'))}</button>
      </div>
      <div class="w9-wide-body">${bodyHtml}</div>
    `;
  }

  // ==================== WIDE MARKET & HISTORY MODAL (09.5) ====================

  function openMarketModal(tab = 'trends') {
    captureLookupReturnContext();
    uiState.marketTab = tab;
    openSheetShell('market', true);
    renderMarketModalContent();
  }

  function renderTrendSvg(history, seriesKey) {
    if (!history || history.length === 0) return '';
    const values = history.map((h) =>
      seriesKey === 'heat' ? h.closingHeat : seriesKey === 'own' ? h.ownHoldingsProfit : h.cityEconomicRevenue,
    );
    const minV = Math.min(0, ...values);
    const maxV = Math.max(10, ...values);
    const span = Math.max(1, maxV - minV);
    const W = 520;
    const H = 150;
    const padL = 44;
    const padR = 18;
    const padT = 18;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const xAt = (idx) => (history.length === 1 ? padL + plotW / 2 : padL + (idx / (history.length - 1)) * plotW);
    const yAt = (v) => padT + plotH - ((v - minV) / span) * plotH;
    const stroke = seriesKey === 'heat' ? '#c2410c' : seriesKey === 'own' ? '#0f766e' : '#154eda';

    const pts = history.map((h, idx) => `${xAt(idx).toFixed(1)},${yAt(values[idx]).toFixed(1)}`).join(' ');
    const dots = history.map((h, idx) => {
      const cx = xAt(idx).toFixed(1);
      const cy = yAt(values[idx]).toFixed(1);
      const lbl = seriesKey === 'heat' ? String(values[idx]) : money(values[idx]);
      return `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${stroke}" stroke="#fff" stroke-width="2"/>
        <text x="${cx}" y="${(yAt(values[idx]) - 9).toFixed(1)}" text-anchor="middle" font-size="11" fill="#1e293b">${esc(lbl)}</text>
        <text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="11" fill="#64748b">Y${h.year}</text>`;
    }).join('');
    const zeroY = yAt(0).toFixed(1);
    return `<svg class="w9-trend-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Historical trend chart">
      <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="#cbd5e1" stroke-dasharray="4 3"/>
      ${history.length > 1 ? `<polyline fill="none" stroke="${stroke}" stroke-width="2.8" points="${pts}"/>` : ''}
      ${dots}
    </svg>`;
  }

  function renderMarketModalContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'market') return;
    const pub = view.publicState;
    const fin = view.viewerFinancials;
    const history = Array.isArray(view.annualHistory) ? view.annualHistory : [];
    const latest = history.length > 0 ? history[history.length - 1] : null;
    const prev = history.length > 1 ? history[history.length - 2] : null;

    let bodyHtml = '';
    if (uiState.marketTab === 'trends') {
      if (history.length === 0) {
        bodyHtml = `<div class="w9-note">${esc(t('marketNoHistory'))}</div>
          <p class="w9-muted-note">${esc(t('marketBasisNote'))}</p>`;
      } else {
        const revDeltaText = prev
          ? prev.cityEconomicRevenue === 0
            ? t('marketZeroBase')
            : `${signedMoney(latest.cityEconomicRevenue - prev.cityEconomicRevenue)} (${(((latest.cityEconomicRevenue - prev.cityEconomicRevenue) / prev.cityEconomicRevenue) * 100).toFixed(1)}%)`
          : '—';
        const rows = history.slice().reverse().map((h) => {
          const heatCell = h.recessionTriggered
            ? typeof h.rawHeatBeforeReset === 'number'
              ? `${h.closingHeat} <small class="w9-heat-reset-tag">${esc(t('marketHeatResetBadge', { raw: h.rawHeatBeforeReset }))}</small>`
              : `${h.closingHeat} <small class="w9-heat-reset-tag">${esc(t('marketHeatRecessionTag'))}</small>`
            : `${h.closingHeat}`;
          return `<tr>
          <td>Y${h.year}</td>
          <td>${esc(i18n()?.getMacroLabel(h.macroState) ?? h.macroState)}</td>
          <td>${money(h.cityEconomicRevenue)}</td>
          <td>${heatCell}</td>
          <td class="${h.ownHoldingsProfit >= 0 ? 'pos' : 'neg'}">${signedMoney(h.ownHoldingsProfit)}</td>
        </tr>`;
        }).join('');
        bodyHtml = `
          <div class="w9-chart-head">
            <h3>${esc(uiState.marketSeries === 'heat' ? t('marketSeriesHeat') : uiState.marketSeries === 'own' ? t('marketSeriesOwn') : t('marketSeriesCity'))}</h3>
            <select id="w9-market-series" data-w9-change="market-series">
              <option value="city" ${uiState.marketSeries === 'city' ? 'selected' : ''}>${esc(t('marketSeriesCity'))}</option>
              <option value="own" ${uiState.marketSeries === 'own' ? 'selected' : ''}>${esc(t('marketSeriesOwn'))}</option>
              <option value="heat" ${uiState.marketSeries === 'heat' ? 'selected' : ''}>${esc(t('marketSeriesHeat'))}</option>
            </select>
          </div>
          ${renderTrendSvg(history, uiState.marketSeries)}
          <p class="w9-muted-note">${esc(t('marketBasisNote'))} · ${esc(t('marketHeatLegend'))}${prev ? ` · Y${prev.year}→Y${latest.year}: ${esc(revDeltaText)}` : ''}</p>
          <div class="w9-table-wrap">
            <table>
              <thead><tr><th>${esc(t('colYear'))}</th><th>${esc(t('colCycle'))}</th><th>${esc(t('marketSeriesCity'))}</th><th>${esc(t('marketSeriesHeat'))}</th><th>${esc(t('marketSeriesOwn'))}</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>`;
      }
    } else if (uiState.marketTab === 'districts') {
      const rep = pub.lastMarketReport || (latest ? { year: latest.year, districts: latest.districts } : null);
      if (!rep || !rep.districts) {
        bodyHtml = `<div class="w9-note">${esc(t('marketNoHistory'))}</div>`;
      } else {
        const rows = ['Q1', 'Q2', 'Q3', 'Q4'].map((dId) => {
          const d = rep.districts[dId];
          if (!d) return '';
          const lSup = rationalNum(d.laborSupply).toFixed(1);
          const lDem = rationalNum(d.laborDemand);
          const lFul = lDem === 0 ? t('marketDemandNa') : `${(rationalNum(d.laborFactor) * 100).toFixed(0)}%`;
          const fProd = rationalNum(d.factoryProduction).toFixed(1);
          const sDem = rationalNum(d.storeDemand);
          const gFul = sDem === 0 ? t('marketDemandNa') : `${(rationalNum(d.goodsFactor) * 100).toFixed(0)}%`;
          return `<tr>
            <td><strong>${dId}</strong> <small>(${d.hubActive ? esc(t('marketHubActive')) : esc(t('marketHubInactive'))})</small></td>
            <td>${money(d.purchasingPower)}</td>
            <td>${lSup} / ${lDem.toFixed(1)} (${esc(lFul)})</td>
            <td>${fProd} / ${sDem.toFixed(1)} (${esc(gFul)})</td>
            <td>${money(d.districtRICPostFeeRevenue)}</td>
            <td>${money(d.hubTotalRevenue)}</td>
          </tr>`;
        }).join('');
        bodyHtml = `
          <p class="w9-muted-note">Y${rep.year} · ${esc(t('marketBasisNote'))}</p>
          <div class="w9-table-wrap">
            <table>
              <thead><tr><th>${esc(t('colDistrict'))}</th><th>${esc(t('marketPurchasingPower'))}</th><th>${esc(t('marketLabor'))}</th><th>${esc(t('marketGoods'))}</th><th>${esc(t('marketPostFee'))}</th><th>${esc(t('marketHubRev'))}</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>`;
      }
    } else {
      const eventMeta = pub.activeEvent ? i18n()?.getEventMeta(pub.activeEvent) : null;
      const decrees = (pub.publicDecrees || []).filter((d) => d.year === pub.year);
      const hi = view.decisionClarity?.heatInsurance;
      const budgetSub =
        (pub.municipalTenderReserve ?? 0) > 0
          ? t('w10PolBudgetSplit', { spendable: money(pub.publishedCityBudget), reserve: money(pub.municipalTenderReserve) })
          : pub.activeMayorId
            ? t('marketMayorLabel', { name: playerName(view, pub.activeMayorId) })
            : t('marketNoMayor');
      bodyHtml = `
        <div class="w9-summary-row">
          <div><span>${esc(t('marketCycleTitle'))}</span><strong>${esc(i18n()?.getMacroLabel(pub.macroState) ?? pub.macroState)}</strong><span class="sub">${esc(t('hudHeat'))}: ${pub.heat} / 90</span></div>
          <div><span>${esc(t('assetsBaseRate'))}</span><strong>${fin?.effectiveBaseRatePct ?? pub.config.macro[pub.macroState].baseRatePct}%</strong><span class="sub">${esc(t('assetsBankRate'))}: ${fin ? (rationalNum(fin.viewerBankRate) * 100).toFixed(1) + '%' : '—'}</span></div>
          <div><span>${esc(t('hudCityBudget'))}</span><strong>${money(pub.publishedCityBudget)}</strong><span class="sub">${esc(budgetSub)}</span></div>
        </div>
        ${hi ? `<div class="w10-clarity-box" style="margin-bottom:12px">
          <strong>${esc(t('w10HeatInsTitle'))}</strong>
          <div class="small" style="margin-top:4px">${esc(
            hi.isRecession
              ? t('w10HeatRecessionLine', {
                  open: hi.openingHeat,
                  proj: hi.recessionProjectedHeatWithEnacted ?? (hi.openingHeat + 10),
                  gain: (hi.recessionProjectedHeatWithEnacted ?? (hi.openingHeat + 10)) - hi.openingHeat,
                })
              : t('w10HeatStepLine', {
                  spend: money(hi.ownQualifyingSpend),
                  pts: hi.ownSpendHeatPoints,
                  need: money(hi.additionalSpendForNextHeatStep),
                  cool: hi.baseCooling,
                }),
          )}</div>
          ${hi.isRecession ? `<div class="small" style="margin-top:3px">${esc(
            hi.pendingQualifyingStimulus
              ? t('w10HeatRecessionStimPending', { proj: hi.recessionProjectedHeatWithPending ?? (hi.openingHeat + 20) })
              : hi.enactedQualifyingStimulus
                ? t('w10InvestHeatStimBonus')
                : t('w10HeatRecessionStimNone'),
          )}</div>` : ''}
          <div class="small" style="margin-top:4px">${esc(t('w10InsExposureLine', { exp: money(hi.currentExposureFloor), cap: hi.currentCapacity, act: hi.activePolicies.length, price: hi.policyPrice !== null ? money(hi.policyPrice) : t('drawerInsClosed') }))}</div>
          <div class="w9-muted-note" style="margin-top:4px">${esc(t('w10StrikeNoStack'))}</div>
        </div>` : ''}
        <div class="w9-note">
          <strong>${esc(t('marketActiveEvent'))}:</strong>
          ${eventMeta ? `${esc(eventMeta.name)} — ${esc(eventMeta.summary)}` : esc(t('marketNoEvent'))}
        </div>
        <h4>${esc(t('marketActiveDecrees'))}</h4>
        ${decrees.length ? decrees.map((d) => {
          const kindLabel = i18n()?.translateDecreeKind ? i18n().translateDecreeKind(d.decree.kind) : d.decree.kind;
          const statusLabel = i18n()?.translateDecreeStatus ? i18n().translateDecreeStatus(d.status) : d.status;
          const nSeats = Math.max(1, pub.playerOrder.length);
          const detailVal = d.decree.kind === 'stimulus'
            ? (() => {
                const perSeat = Math.floor((d.decree.amount ?? 0) / nSeats);
                const normTotal = perSeat * nSeats;
                return d.status === 'vetoed'
                  ? t('w10DecreeVetoedZero')
                  : d.status === 'enacted'
                    ? t('w10DecreeRealizedStim', { actual: money(d.actualSpend ?? normTotal), each: money(Math.floor((d.actualSpend ?? normTotal) / nSeats)) })
                    : `${money(normTotal)} (${money(perSeat)}/p)`;
              })()
            : d.decree.deltaPct !== undefined
              ? `${d.decree.deltaPct > 0 ? '+' : ''}${d.decree.deltaPct}%`
              : d.decree.target ?? '';
          return `<div class="w9-stat-row"><span>${esc(kindLabel)} (${esc(statusLabel)})</span><b>${esc(detailVal)}</b></div>`;
        }).join('') : `<p class="w9-muted-note">${esc(t('marketNoDecrees'))}</p>`}
      `;
    }

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-wide-head">
        <h2>${esc(t('marketTitle'))}</h2>
        <span class="w9-live-clock-chip" data-w9-clock-mirror="1">${esc(uiState.bridge?.getClockText?.() || '')}</span>
      </div>
      <div class="w9-tabs">
        <button type="button" aria-current="${uiState.marketTab === 'trends'}" data-w9-act="market-tab" data-tab="trends">${esc(t('marketTabTrends'))}</button>
        <button type="button" aria-current="${uiState.marketTab === 'districts'}" data-w9-act="market-tab" data-tab="districts">${esc(t('marketTabDistricts'))}</button>
        <button type="button" aria-current="${uiState.marketTab === 'cycle'}" data-w9-act="market-tab" data-tab="cycle">${esc(t('marketTabCycle'))}</button>
      </div>
      <div class="w9-wide-body">${bodyHtml}</div>
    `;
  }

  // ==================== 14-CHAPTER BILINGUAL RULEBOOK MODAL (09.3) ====================

  function openRulesModal(chapterId) {
    captureLookupReturnContext();
    if (chapterId) uiState.rulesChapterId = chapterId;
    openSheetShell('rules', true);
    renderRulesModalContent();
  }

  function renderRulesModalContent() {
    const sheet = document.getElementById('w9-sheet');
    if (!sheet || uiState.sheetMode !== 'rules') return;
    const I = i18n();
    const results = I ? I.searchRulebook(uiState.rulesQuery) : [];
    const allChapters = I ? I.getRulebookChapters() : [];
    const activeMatch =
      results.find((r) => r.chapter.id === uiState.rulesChapterId) ||
      results[0] ||
      null;
    if (activeMatch) uiState.rulesChapterId = activeMatch.chapter.id;

    const sidebarBtns = results
      .map(({ chapter, matchCount }) => `<button type="button" aria-current="${chapter.id === uiState.rulesChapterId}" data-w9-act="rules-chapter" data-chapter="${esc(chapter.id)}">
        <span>${esc(chapter.title)}</span>${matchCount > 0 ? `<em class="w9-match-pill">${matchCount}</em>` : ''}
      </button>`)
      .join('');

    const selectOpts = results
      .map(({ chapter, matchCount }) => `<option value="${esc(chapter.id)}" ${chapter.id === uiState.rulesChapterId ? 'selected' : ''}>${esc(chapter.title)}${matchCount > 0 ? ` (${matchCount})` : ''}</option>`)
      .join('');

    let articleHtml = '';
    if (!activeMatch) {
      articleHtml = `<p class="w9-muted-note">${esc(t('rulesNoMatch', { q: uiState.rulesQuery }))}</p>`;
    } else {
      const ch = activeMatch.chapter;
      const hi = (txt) => (I ? I.highlightMatchHtml(txt, uiState.rulesQuery) : esc(txt));
      const idxInAll = allChapters.findIndex((c) => c.id === ch.id);
      const prevCh = idxInAll > 0 ? allChapters[idxInAll - 1] : null;
      const nextCh = idxInAll >= 0 && idxInAll + 1 < allChapters.length ? allChapters[idxInAll + 1] : null;
      articleHtml = `
        <h3>${hi(ch.title)}</h3>
        <p class="w9-lead">${hi(ch.summary)}</p>
        ${ch.sections.map((sec) => `
          <h4>${hi(sec.heading)}</h4>
          ${sec.paragraphs.map((p) => `<p>${hi(p)}</p>`).join('')}
        `).join('')}
        <div class="w9-rules-nav">
          ${prevCh ? `<button type="button" class="link-btn" data-w9-act="rules-chapter" data-chapter="${esc(prevCh.id)}">← ${esc(prevCh.title)}</button>` : '<span></span>'}
          ${nextCh ? `<button type="button" class="link-btn" data-w9-act="rules-chapter" data-chapter="${esc(nextCh.id)}">${esc(nextCh.title)} →</button>` : '<span></span>'}
        </div>`;
    }

    const clockText = uiState.bridge?.getClockText?.() || '';
    const existingInput = document.getElementById('w9-rules-search');
    const keepFocus = existingInput && document.activeElement === existingInput;
    const selStart = keepFocus ? existingInput.selectionStart : null;

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-wide-head">
        <h2>${esc(t('rulesTitle'))}</h2>
        ${clockText ? `<span class="w9-live-clock-chip" data-w9-clock-mirror="1">${esc(t('rulesLiveClock'))}: ${esc(clockText)}</span>` : ''}
      </div>
      <div class="w9-reader">
        <aside>
          <input id="w9-rules-search" type="search" value="${esc(uiState.rulesQuery)}" placeholder="${esc(t('rulesSearchPlaceholder'))}" aria-label="${esc(t('rulesSearchPlaceholder'))}" />
          <select id="w9-chap-select" data-w9-change="rules-chapter-select" aria-label="Chapters">${selectOpts}</select>
          <div class="w9-chapters">${sidebarBtns}</div>
        </aside>
        <article id="w9-reading-text" class="w9-reading-text">${articleHtml}</article>
      </div>
    `;

    if (keepFocus) {
      const nextInput = document.getElementById('w9-rules-search');
      if (nextInput) {
        nextInput.focus();
        if (selStart !== null) nextInput.setSelectionRange(selStart, selStart);
      }
    }
  }

  // ==================== MENU, SEAT DIRECTORY & ALL 32 PLOTS (09.1, 09.5, 09.6) ====================

  function openMenuModal() {
    closeActionsDrawer();
    openSheetShell('menu', false);
    renderMenuModalContent();
  }

  function renderMenuModalContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'menu') return;
    const pub = view.publicState;
    const Av = avatarsLib();
    const isMp = view.mode === 'multiplayer';
    const curLoc = i18n()?.getLocale?.() || 'en';
    const motionOn = uiState.board3d?.isMotionRunning?.() ?? false;
    const ovOn = uiState.board3d?.isOwnershipOverlay?.() ?? false;

    const seatRows = view.seats.map((s) => {
      const pPub = pub.publicPlayers[s.id];
      const plots = pub.tiles.filter((tl) => tl.ownerCEO === s.id).length;
      const avHtml = Av
        ? Av.renderAvatarHtml({ avatar: view.avatars?.[s.id], name: s.name, playerId: s.id, playerOrder: pub.playerOrder, size: 30, showShape: true })
        : '';
      const isViewer = s.id === view.viewerId;
      const canSwitch = !isMp && !isViewer && (s.kind === 'human' || pub.phase === 'game_over');
      const isFiltered = uiState.playerFilterId === s.id;
      const connText = s.ready
        ? t('menuReadyBadge')
        : (i18n()?.translateConnectionStatus ? i18n().translateConnectionStatus(s.connectionStatus) : s.connectionStatus);
      return `<div class="w9-seat-row ${isFiltered ? 'active' : ''}">
        <button type="button" class="w9-seat-filter-btn" data-w9-act="toggle-player-filter" data-pid="${esc(s.id)}">
          ${avHtml}
          <span class="w9-seat-info">
            <strong>${esc(s.name)} <small>(${esc(s.id)})</small>${isViewer ? ' ★' : ''}</strong>
            <small>${esc(t('hudCredit'))} ${pPub?.creditScore ?? 600} · ${esc(t('hudPrestige'))} ${pPub?.prestige ?? 0} · ${esc(t('menuPlotsCount', { n: plots }))} · ${esc(connText)}</small>
          </span>
        </button>
        ${canSwitch ? `<button type="button" class="w9-chip-btn" data-w9-act="switch-hotseat" data-pid="${esc(s.id)}">${esc(t('menuSwitchSeat'))}</button>` : ''}
      </div>`;
    }).join('');

    const filterControls = uiState.playerFilterId
      ? `<div class="w9-filter-bar" style="margin-top:8px">
          ${['shares', 'control', 'managed'].map((k) => `<button type="button" class="w9-filter-pill ${uiState.playerFilterKind === k ? 'active' : ''}" data-w9-act="set-filter-kind" data-kind="${k}">${esc(k === 'shares' ? t('assetsFilterShares') : k === 'control' ? t('assetsFilterControl') : t('assetsFilterManaged'))}</button>`).join('')}
          <button type="button" class="w9-filter-pill" data-w9-act="clear-player-filter">${esc(t('avatarFilterClear'))}</button>
        </div>`
      : '';

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-sheet-eyebrow">${esc(view.gameId)} ${view.roomCode ? '· ' + esc(t('hudRoom')) + ' ' + esc(view.roomCode) : ''}</div>
      <h2 class="w9-sheet-title">${esc(t('hudMenu'))}</h2>

      <div class="w9-menu-section">
        <div class="w9-section-label">${esc(t('hudLanguage'))}</div>
        <div class="w9-lang-toggle">
          <button type="button" class="w9-filter-pill ${curLoc === 'vi' ? 'active' : ''}" data-w9-act="set-locale" data-locale="vi">Tiếng Việt (VI)</button>
          <button type="button" class="w9-filter-pill ${curLoc === 'en' ? 'active' : ''}" data-w9-act="set-locale" data-locale="en">English (EN)</button>
        </div>
      </div>

      <div class="w9-menu-section">
        <div class="w9-section-label">${esc(t('hudSeats'))}</div>
        ${seatRows}
        ${filterControls}
      </div>

      <div class="w9-menu-list">
        <button type="button" class="w9-menu-row" data-w9-act="open-plots">${svgIcon('list')}<span>${esc(t('hudShowAllPlots'))}</span><b>32</b></button>
        <button type="button" class="w9-menu-row" data-w9-act="open-avatar" data-pid="${esc(view.viewerId)}">${svgIcon('people')}<span>${esc(t('hudProfile'))}</span></button>
        <button type="button" class="w9-menu-row" data-w9-act="toggle-overlay">${svgIcon('layers')}<span>${esc(t('hudOwnershipOverlay'))}</span><b>${esc(ovOn ? t('menuOn') : t('menuOff'))}</b></button>
        <button type="button" class="w9-menu-row" data-w9-act="toggle-motion">${svgIcon('pause')}<span>${esc(motionOn ? t('hudPauseMotion') : t('hudResumeMotion'))}</span><b>${esc(motionOn ? t('menuOn') : t('menuOff'))}</b></button>
        <button type="button" class="w9-menu-row" data-w9-act="open-ledger">${svgIcon('book')}<span>${esc(t('hudHistory'))}</span></button>
        <button type="button" class="w9-menu-row" data-w9-act="toggle-pause">${svgIcon('clock')}<span>${esc(view.clock.paused ? t('hudResume') : t('hudPause'))}</span></button>
        ${view.seats.some((s) => s.kind === 'bot') ? `<button type="button" class="w9-menu-row" data-w9-act="step-bots">${svgIcon('sliders')}<span>${esc(t('hudStepBots'))}</span></button>` : ''}
        ${isMp && view.roomCode ? `<button type="button" class="w9-menu-row" data-w9-act="copy-token">${svgIcon('check')}<span>${esc(t('hudCopyToken'))} (${esc(view.roomCode)})</span></button>` : ''}
        <button type="button" class="w9-menu-row" data-w9-act="open-replay" ${view.replayAvailable ? '' : 'disabled'}>${svgIcon('reset')}<span>${esc(t('hudReplay'))}</span></button>
      </div>

      <button type="button" class="w9-btn-danger" data-w9-act="leave-lobby">${esc(t('hudBackLobby'))}</button>
    `;
  }

  function openAllPlotsModal() {
    closeActionsDrawer();
    openSheetShell('plots', true);
    renderAllPlotsModalContent();
  }

  function renderAllPlotsModalContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'plots') return;
    const pub = view.publicState;
    const Av = avatarsLib();
    const actSet = new Set(computeActionableTiles(view));

    const districtBtns = ['ALL', 'Q1', 'Q2', 'Q3', 'Q4']
      .map((d) => `<button type="button" class="w9-filter-pill ${uiState.plotsDistrictFilter === d ? 'active' : ''}" data-w9-act="plots-district" data-district="${d}">${d === 'ALL' ? esc(t('assetsFilterAll')) : d}</button>`)
      .join('');

    const tiles = pub.tiles.filter((tl) => {
      if (uiState.plotsDistrictFilter !== 'ALL' && tl.district !== uiState.plotsDistrictFilter) return false;
      if (uiState.plotsOwnerFilter !== 'ALL') {
        if (uiState.plotsOwnerFilter === 'UNOWNED' && (tl.ownerCEO !== null || tl.bankShares > 0 || tl.kind === 'corner')) return false;
        if (uiState.plotsOwnerFilter !== 'UNOWNED' && tl.ownerCEO !== uiState.plotsOwnerFilter) return false;
      }
      return true;
    });

    const rows = tiles.map((tl) => {
      const tok = tl.ownerCEO
        ? Av?.getSeatToken(pub.playerOrder, tl.ownerCEO)
        : tl.bankShares > 0
          ? Av?.BANK_TOKEN
          : null;
      const shape = tok && Av ? Av.renderShapeSvg(tok.shape, tok.color, 11) : '';
      const ownerStr = tl.ownerCEO ? playerName(view, tl.ownerCEO) : tl.bankShares > 0 ? t('tileBankOwned') : tl.kind === 'corner' ? t('tileCivicShort') : t('tileNoOwner');
      const bStr = tl.building ? `${tl.building.type}${tl.building.level}` : tl.kind === 'hub' ? t('tileHubShort') : tl.kind === 'corner' ? t('tileCivicShort') : '—';
      const lockBadge = tl.buildContractLockedUntilStep2 ? ` <span class="chip-ceo" title="${esc(t('tileLockNotice'))}">🔒</span>` : '';
      return `<tr>
        <td><button type="button" class="link-btn" data-w9-act="inspect-from-modal" data-tile="${tl.index}">#${pad2(tl.index)} ${esc(i18n()?.getTileDisplayName(tl) ?? '')}${actSet.has(tl.index) ? ' ★' : ''}</button></td>
        <td>${esc(tl.district || '—')}</td>
        <td>${esc(bStr)}</td>
        <td>${shape} ${esc(ownerStr)}${tl.actingCEO && tl.actingCEO !== tl.ownerCEO ? ` <small>(${esc(t('tileActingCeo'))}: ${esc(playerName(view, tl.actingCEO))})</small>` : ''}${lockBadge}</td>
        <td>${tl.kind === 'corner' ? '—' : money(tl.basePrice)}</td>
      </tr>`;
    }).join('');

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-wide-head"><h2>${esc(t('hudShowAllPlots'))}</h2></div>
      <div class="w9-wide-body">
        <div class="w9-filter-bar">${districtBtns}</div>
        <div class="w9-table-wrap">
          <table>
            <thead><tr><th>${esc(t('colTile'))}</th><th>${esc(t('colDistrict'))}</th><th>${esc(t('colState'))}</th><th>${esc(t('colOwnerCeo'))}</th><th>${esc(t('colBase'))}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ==================== AVATAR & PORTRAIT EDITOR MODAL (09.4) ====================

  function openAvatarModal({ seatId = null, lobbyIdx = null }) {
    const view = uiState.bridge?.getView?.();
    uiState.avatarTargetSeatId = seatId;
    uiState.avatarLobbyIdx = lobbyIdx;
    uiState.avatarError = '';
    uiState.avatarPendingFile = null;
    uiState.avatarFitMode = 'crop';
    if (lobbyIdx !== null) {
      uiState.avatarDraft = uiState.lobbyAvatars[lobbyIdx] || { kind: 'monogram' };
    } else if (view && seatId) {
      uiState.avatarDraft = view.avatars?.[seatId] || { kind: 'monogram' };
    } else {
      uiState.avatarDraft = { kind: 'monogram' };
    }
    openSheetShell('avatar', false);
    renderAvatarModalContent();
  }

  function renderAvatarModalContent() {
    const sheet = document.getElementById('w9-sheet');
    if (!sheet || uiState.sheetMode !== 'avatar') return;
    const Av = avatarsLib();
    const view = uiState.bridge?.getView?.();
    const isVi = i18n()?.getLocale?.() === 'vi';
    const targetName =
      uiState.avatarLobbyIdx !== null
        ? uiState.bridge?.getLobbySeatName?.(uiState.avatarLobbyIdx) || `Seat ${uiState.avatarLobbyIdx + 1}`
        : playerName(view, uiState.avatarTargetSeatId);
    const targetId =
      uiState.avatarLobbyIdx !== null ? `p${uiState.avatarLobbyIdx + 1}` : uiState.avatarTargetSeatId;
    const playerOrder = view?.publicState?.playerOrder || ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];

    const previewHtml = Av
      ? Av.renderAvatarHtml({ avatar: uiState.avatarDraft, name: targetName, playerId: targetId, playerOrder, size: 72, showShape: true })
      : '';

    const presetButtons = (Av?.PRESET_LIST || []).map((p) => {
      const selected = uiState.avatarDraft?.kind === 'preset' && uiState.avatarDraft.presetId === p.id;
      return `<button type="button" class="w9-preset-btn ${selected ? 'active' : ''}" data-w9-act="pick-preset" data-preset="${esc(p.id)}" title="${esc(isVi ? p.nameVi : p.nameEn)}">
        <span class="w9-preset-svg">${Av.renderPresetSvg(p.id)}</span>
        <small>${esc(isVi ? p.nameVi : p.nameEn)}</small>
      </button>`;
    }).join('');

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-sheet-eyebrow">${esc(targetName)} (${esc(targetId)})</div>
      <h2 class="w9-sheet-title">${esc(t('avatarTitle'))}</h2>
      <div class="w9-avatar-preview-row">
        ${previewHtml}
        <p class="w9-muted-note" style="margin:0">${esc(t('avatarDisclosure'))}</p>
      </div>
      <div class="w9-section-label">${esc(t('avatarPresetsTitle'))}</div>
      <div class="w9-preset-grid">${presetButtons}</div>
      <div class="w9-section-label" style="margin-top:14px">${esc(t('avatarUploadTitle'))}</div>
      <p class="w9-muted-note">${esc(t('avatarUploadHint'))}</p>
      <div class="w9-upload-row">
        <input id="w9-avatar-file" type="file" accept="image/png,image/jpeg,image/webp" />
        <div class="w9-filter-bar" style="margin-top:8px">
          <button type="button" class="w9-filter-pill ${uiState.avatarFitMode === 'crop' ? 'active' : ''}" data-w9-act="avatar-fit" data-fit="crop">${esc(t('avatarFitCrop'))}</button>
          <button type="button" class="w9-filter-pill ${uiState.avatarFitMode === 'fit' ? 'active' : ''}" data-w9-act="avatar-fit" data-fit="fit">${esc(t('avatarFitContain'))}</button>
        </div>
      </div>
      ${uiState.avatarError ? `<p class="w9-blocked-note">${esc(uiState.avatarError)}</p>` : ''}
      <div class="w9-btn-stack" style="margin-top:14px">
        <button type="button" class="w9-btn-primary" data-w9-act="save-avatar">${esc(t('avatarSaveBtn'))}</button>
        <button type="button" class="w9-btn-soft" data-w9-act="remove-avatar">${esc(t('avatarRemoveBtn'))}</button>
      </div>
    `;
  }

  // ==================== YEAR 0 ROLE / OBJECTIVE PICKER SHEET ====================

  function openYear0PickModal() {
    const view = uiState.bridge?.getView?.();
    if (!view) return;
    const stage = view.clock.stage;
    if (stage !== 'year0_role_draft' && stage !== 'year0_objective_draft') return;
    openSheetShell('year0_pick', false);
    renderYear0PickContent();
  }

  function renderYear0PickContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'year0_pick') return;
    const pub = view.publicState;
    const priv = view.privateState;
    const stage = view.clock.stage;

    if (stage === 'year0_role_draft') {
      const activePid = pub.roleDraftOrder[pub.roleDraftCursor];
      const isTurn = activePid === view.viewerId;
      const cards = (pub.availableRoles || []).map((rid) => {
        const meta = i18n()?.getRoleMeta(rid) || { name: rid, summary: '' };
        return `<button type="button" class="w9-build-opt" data-w9-act="pick-role" data-role="${esc(rid)}" ${isTurn ? '' : 'disabled'}>
          <span><strong>${esc(meta.name)}</strong><small>${esc(meta.summary)}</small></span>
          <b>→</b>
        </button>`;
      }).join('');
      sheet.innerHTML = `
        <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
        <div class="w9-sheet-eyebrow">${esc(t('year0RoleMeta'))}</div>
        <h2 class="w9-sheet-title">${esc(t('stageYear0Role'))}</h2>
        <p class="w9-muted-note">${esc(isTurn ? t('guideYourRole') : t('guideWaitRole', { name: playerName(view, activePid) }))}</p>
        <div class="w9-build-list">${cards}</div>
      `;
    } else if (stage === 'year0_objective_draft') {
      const cards = (priv.objectiveCandidates || []).map((oid) => {
        const meta = i18n()?.getObjectiveMeta(oid) || { name: oid, points: 0, desc: '' };
        return `<button type="button" class="w9-build-opt" data-w9-act="pick-objective" data-obj="${esc(oid)}" ${priv.secretObjective ? 'disabled' : ''}>
          <span><strong>${esc(meta.name)} (+${meta.points})</strong><small>${esc(meta.desc)}</small></span>
          <b>→</b>
        </button>`;
      }).join('');
      sheet.innerHTML = `
        <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
        <div class="w9-sheet-eyebrow">${esc(t('year0ObjMeta'))}</div>
        <h2 class="w9-sheet-title">${esc(t('stageYear0Objective'))}</h2>
        <p class="w9-muted-note">${esc(priv.secretObjective ? t('guideWaitObjective') : t('guideYourObjective'))}</p>
        <div class="w9-build-list">${cards}</div>
      `;
    } else {
      closeSheet(false);
    }
  }

  // ==================== YEAR 12 FINAL LEGACY STANDINGS MODAL (09.7) ====================

  function openFinalScoringModal() {
    closeActionsDrawer();
    openSheetShell('final_scoring', true);
    renderFinalScoringModalContent();
  }

  function renderFinalScoringModalContent() {
    const sheet = document.getElementById('w9-sheet');
    const view = uiState.bridge?.getView?.();
    if (!sheet || !view || uiState.sheetMode !== 'final_scoring') return;
    const pub = view.publicState;
    const ranked = computeSharedStandings(pub.finalScoring?.rankings || []);
    const Av = avatarsLib();

    const rows = ranked.map((entry) => {
      const avHtml = Av
        ? Av.renderAvatarHtml({ avatar: view.avatars?.[entry.playerId], name: playerName(view, entry.playerId), playerId: entry.playerId, playerOrder: pub.playerOrder, size: 24, showShape: false })
        : '';
      const isMe = entry.playerId === view.viewerId;
      const ch11Pen = entry.chapter11PenaltyTotal ?? 0;
      const objMeta = entry.objectiveId ? i18n()?.getObjectiveMeta?.(entry.objectiveId) : null;
      const objCell = entry.objectiveId
        ? `${entry.objectiveAchieved ? '+' + (entry.objectiveBonus ?? 0) : '0'} (${objMeta?.name ?? entry.objectiveId})`
        : '—';
      return `<tr class="${isMe ? 'w9-row-me' : ''}">
        <td><strong>#${entry.sharedRank}</strong></td>
        <td><span class="holder-cell">${avHtml}<strong>${esc(playerName(view, entry.playerId))}</strong> <small>(${esc(entry.playerId)})</small></span></td>
        <td><strong>${money(entry.legacyScore)}</strong></td>
        <td>${money(entry.cashVal)}</td>
        <td>${money(entry.propertyValue ?? 0)}</td>
        <td>${money(entry.validReceivables ?? 0)}</td>
        <td class="${(entry.totalDebt ?? 0) > 0 ? 'neg' : ''}">${money(entry.totalDebt ?? 0)}</td>
        <td>${entry.prestige}</td>
        <td class="${ch11Pen > 0 ? 'neg' : ''}">${ch11Pen > 0 ? '-' + money(ch11Pen) : '—'}</td>
        <td>${esc(objCell)}</td>
        <td>${entry.creditScore}</td>
      </tr>`;
    }).join('');

    sheet.innerHTML = `
      <button type="button" class="w9-close-btn" data-w9-act="close-sheet" aria-label="${esc(t('hudClose'))}">${svgIcon('close')}</button>
      <div class="w9-wide-head"><h2>${esc(t('finalModalTitle'))}</h2></div>
      <div class="w9-wide-body">
        <p class="w9-muted-note">${esc(t('finalTieBreakNote'))}</p>
        <div class="w9-table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t('finalColRank'))}</th>
                <th>${esc(t('finalColPlayer'))}</th>
                <th>${esc(t('finalColLegacy'))}</th>
                <th>${esc(t('finalColCash'))}</th>
                <th>${esc(t('finalColProp'))}</th>
                <th>${esc(t('finalColRecv'))}</th>
                <th>${esc(t('finalColDebt'))}</th>
                <th>${esc(t('finalColPrestige'))}</th>
                <th>${esc(t('finalColCh11'))}</th>
                <th>${esc(t('finalColObj'))}</th>
                <th>${esc(t('finalColCredit'))}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="w9-btn-row" style="margin-top:16px">
          <button type="button" class="w9-btn-primary" data-w9-act="open-replay">${esc(t('hudReplay'))}</button>
          <button type="button" class="w9-btn-soft" data-w9-act="open-ledger">${esc(t('actionTabLedger'))}</button>
        </div>
      </div>
    `;
  }

  // ==================== ON-DEMAND SECONDARY ACTIONS DRAWER ====================

  function openActionsDrawer(tabName) {
    const activeTile = uiState.sheetMode === 'tile' && uiState.sheetTileIndex >= 0 ? uiState.sheetTileIndex : null;
    closeSheet(false);
    const drawer = document.getElementById('actions-drawer');
    if (!drawer) return;
    uiState.actionsDrawerOpen = true;
    drawer.classList.remove('hidden');
    document.body.classList.add('panel');
    uiState.bridge?.syncDrawerTile?.(activeTile);
    if (tabName) {
      uiState.bridge?.setActiveTab?.(tabName);
    }
  }

  function closeActionsDrawer() {
    const drawer = document.getElementById('actions-drawer');
    if (!drawer) return;
    const wasOpen = uiState.actionsDrawerOpen;
    uiState.actionsDrawerOpen = false;
    drawer.classList.add('hidden');
    if (wasOpen) {
      uiState.bridge?.invalidateDrawerPreview?.();
    }
    if (!uiState.sheetMode) {
      document.body.classList.remove('panel');
    }
  }

  // ==================== NO-GPU SYNCHRONIZED ACCESSIBLE BOARD ====================

  function renderNoGpuBoard(view) {
    const container = document.getElementById('nogpu-board');
    if (!container || !view) return;
    const isNoGpu = document.body.classList.contains('noGPU') || !(uiState.board3d?.isWebGLAvailable?.());
    container.hidden = !isNoGpu;
    if (!isNoGpu) return;
    const pub = view.publicState;
    const Av = avatarsLib();
    const actSet = new Set(computeActionableTiles(view));

    const cards = pub.tiles.map((tl) => {
      const tok = tl.ownerCEO
        ? Av?.getSeatToken(pub.playerOrder, tl.ownerCEO)
        : tl.bankShares > 0
          ? Av?.BANK_TOKEN
          : null;
      const shape = tok && Av ? Av.renderShapeSvg(tok.shape, tok.color, 11) : '';
      const bStr = tl.building
        ? `${tl.building.type}${tl.building.level}`
        : tl.kind === 'hub'
          ? t('tileHubShort')
          : tl.kind === 'corner'
            ? t('tileCivicShort')
            : tl.ownerCEO || tl.bankShares > 0
              ? t('tileUndeveloped')
              : t('tileNoOwner');
      const ownerStr = tl.ownerCEO ? playerName(view, tl.ownerCEO) : tl.bankShares > 0 ? t('tileBankOwned') : '';
      const lockFlag = tl.buildContractLockedUntilStep2 ? ' 🔒' : '';
      return `<button type="button" class="nogpu-tile ${actSet.has(tl.index) ? 'actionable' : ''}" data-w9-act="inspect-from-nogpu" data-tile="${tl.index}" style="${tok ? `--seat-color:${tok.color}` : ''}">
        <span class="nogpu-idx">#${pad2(tl.index)} ${tl.district || ''}${lockFlag}</span>
        <strong>${esc(i18n()?.getTileDisplayName(tl) ?? '')}</strong>
        <small>${shape} ${esc(bStr)}${ownerStr ? ' · ' + esc(ownerStr) : ''}</small>
      </button>`;
    }).join('');

    container.innerHTML = `
      <div class="nogpu-banner">${esc(t('noWebglBanner'))}</div>
      <div class="nogpu-grid">${cards}</div>
    `;
  }

  // ==================== MAIN HUD & LOBBY LOCALIZATION SYNC ====================

  function applyLobbyLocalization() {
    const loc = i18n()?.getLocale?.() || 'en';
    const setText = (id, key, params) => {
      const el = document.getElementById(id);
      if (el) el.textContent = t(key, params);
    };
    setText('lobby-tagline', 'appTagline');
    setText('lobby-practice-title', 'lobbyPracticeTitle');
    setText('lobby-practice-desc', 'lobbyPracticeDesc');
    setText('btn-quick-practice', 'lobbyPracticeBtn');
    setText('btn-lobby-walkthrough', 'lobbyStarterBtn');
    setText('btn-lobby-rules', 'lobbyRulebookBtn');
    setText('btn-open-import', 'lobbyImportBtn');
    setText('lobby-create-title', 'lobbyCreateTitle');
    setText('lobby-join-title', 'lobbyJoinTitle');
    setText('lobby-join-badge', 'lobbyJoinBadge');
    setText('lobby-sessions-title', 'lobbySessionsTitle');
    setText('btn-refresh-sessions', 'lobbyRefreshBtn');
    setText('lobby-advanced-summary', 'lobbyAdvancedSummary');
    setText('btn-join-room', 'lobbyJoinBtn');
    setText('btn-rejoin-room', 'lobbyReconnectBtn');
    setText('lbl-room-code', 'lobbyRoomCodeLabel');
    setText('lbl-display-name', 'lobbyDisplayNameLabel');
    setText('lbl-seat-token', 'lobbyTokenLabel');
    setText('lbl-seed', 'lobbySeedLabel');
    setText('lbl-privacy', 'lobbyPrivacyLabel');
    setText('lbl-ceo-rule', 'lobbyCeoRuleLabel');
    setText('lbl-session-mode', 'lobbyModeLabel');
    setText('lbl-credit-mode', 'lobbyCreditModeLabel');
    setText('lbl-antitrust-basis', 'lobbyAntitrustBasisLabel');
    setText('lbl-antitrust-hubs', 'lobbyAntitrustHubsLabel');
    setText('lbl-insurance-enabled', 'lobbyInsuranceLabel');
    setText('lbl-politics-enabled', 'lobbyPoliticsLabel');
    setText('lbl-roles-enabled', 'lobbyRolesLabel');
    setText('lbl-objectives-enabled', 'lobbyObjectivesLabel');
    setText('lbl-events-enabled', 'lobbyEventsLabel');
    setText('lbl-tenders-enabled', 'lobbyTendersLabel');
    setText('curtain-eyebrow', 'curtainEyebrow');
    setText('curtain-body', 'curtainBody');
    setText('btn-reveal-curtain', 'curtainReveal');
    setText('btn-cancel-curtain', 'curtainBack');
    setText('btn-copy-replay', 'drawerCopyJson');
    setText('btn-download-replay', 'drawerDownloadJson');
    setText('btn-import-replay-confirm', 'drawerVerifyImport');
    setText('btn-close-replay-modal', 'hudClose');
    setText('btn-clear-preview', 'hudClose');
    setText('preview-heading-title', 'drawerPreviewHeading');
    setText('lbl-drawer-heat', 'drawerHeatShort');

    const modeSel = document.getElementById('setup-session-mode');
    if (modeSel && modeSel.options?.length >= 2) {
      modeSel.options[0].textContent = t('lobbyModeHotseat');
      modeSel.options[1].textContent = t('lobbyModeMultiplayer');
    }
    const ceoSel = document.getElementById('setup-ceo-succession');
    if (ceoSel && ceoSel.options?.length >= 2) {
      ceoSel.options[0].textContent = t('lobbyCeoAuto');
      ceoSel.options[1].textContent = t('lobbyCeoLegacy');
    }
    const creditSel = document.getElementById('setup-credit-mode');
    if (creditSel && creditSel.options?.length >= 2) {
      for (const opt of Array.from(creditSel.options)) {
        if (opt.value === 'both_ends') opt.textContent = t('lobbyCreditBothEnds');
        else if (opt.value === 'start_only') opt.textContent = t('lobbyCreditStartOnly');
      }
    }
    const antitrustSel = document.getElementById('setup-antitrust-basis');
    if (antitrustSel && antitrustSel.options?.length >= 2) {
      for (const opt of Array.from(antitrustSel.options)) {
        if (opt.value === 'post_fee') opt.textContent = t('lobbyAntitrustPostFee');
        else if (opt.value === 'pre_fee') opt.textContent = t('lobbyAntitrustPreFee');
      }
    }
    const roomIn = document.getElementById('join-room-code');
    if (roomIn) roomIn.placeholder = t('placeholderRoomCode');
    const nameIn = document.getElementById('join-player-name');
    if (nameIn) nameIn.placeholder = t('placeholderName');
    const tokIn = document.getElementById('rejoin-seat-token');
    if (tokIn) tokIn.placeholder = t('placeholderToken');

    for (const btn of document.querySelectorAll('.w9-locale-btn')) {
      btn.classList.toggle('active', btn.dataset.locale === loc);
    }
    const launchBtn = document.getElementById('btn-create-game');
    if (launchBtn && uiState.bridge?.getSetupSeatCount) {
      const isMp = modeSel?.value === 'multiplayer';
      launchBtn.textContent = t(isMp ? 'lobbyHostBtn' : 'lobbyLaunchBtn', {
        n: uiState.bridge.getSetupSeatCount(),
      });
    }
    uiState.bridge?.renderLobbyDynamic?.();
    // Update tab labels inside the secondary actions drawer cleanly.
    const tabMap = {
      tile: 'actionTabTile',
      contracts: 'actionTabContracts',
      finance: 'actionTabFinance',
      ledger: 'actionTabLedger',
    };
    for (const [key, tKey] of Object.entries(tabMap)) {
      const btn = document.querySelector(`.desk-tab[data-tab="${key}"]`);
      if (btn) {
        const badge = btn.querySelector('.tab-badge');
        btn.textContent = t(tKey);
        if (badge) btn.appendChild(badge);
      }
    }
  }

  function updateHudFromView(view) {
    if (!view) return;
    syncDraftContext(view);
    const pub = view.publicState;
    const priv = view.privateState;
    const Av = avatarsLib();

    // Retire any cached/in-flight construction preview whenever its authoritative request context changes
    // (including unchanged-CEO revision bumps like bank loans or another player marking Ready).
    // Unchanged-revision clock ticks and portrait presentation updates keep the exact same key.
    if (uiState.inspectorPreview || uiState.inspectorPreviewLoading || uiState.inspectorPreviewError) {
      const livePreviewKey =
        uiState.sheetMode === 'tile' && uiState.confirmBuildType && uiState.sheetTileIndex >= 0
          ? buildPreviewContextKey(view, uiState.sheetTileIndex, uiState.confirmBuildType)
          : '';
      if (
        !livePreviewKey ||
        livePreviewKey !== uiState.previewContextKey ||
        !isViewerBuildEligible(view, uiState.sheetTileIndex, uiState.confirmBuildType)
      ) {
        invalidateInspectorPreview();
      }
    }

    const phaseEl = document.getElementById('w9-phase-label');
    if (phaseEl) {
      phaseEl.innerHTML = `${esc(stageLabel(view))}<span><i>·</i>${esc(pub.year > 0 ? `${pub.year}/12` : 'Y0')}</span>`;
    }

    const marketBtn = document.getElementById('btn-open-market');
    if (marketBtn) {
      const macroCls = pub.macroState === 'recession' ? 'cold' : pub.macroState === 'overheat' ? 'warm' : 'calm';
      marketBtn.innerHTML = `${svgIcon('trend')}<span>${esc(t('hudMarket'))}</span><span class="w9-cycle-pill ${macroCls}">${esc(i18n()?.getMacroLabel(pub.macroState) ?? pub.macroState)}</span>`;
    }
    const assetsBtn = document.getElementById('btn-open-assets');
    if (assetsBtn) assetsBtn.innerHTML = `${svgIcon('wallet')}<span>${esc(t('hudAssets'))}</span>`;
    const rulesBtn = document.getElementById('btn-open-rules');
    if (rulesBtn) rulesBtn.innerHTML = `${svgIcon('book')}<span>${esc(t('hudRules'))}</span>`;

    const cashEl = document.getElementById('w9-free-cash');
    if (cashEl) cashEl.textContent = money(priv.freeCash);
    const apEl = document.getElementById('w9-ap-text');
    if (apEl) apEl.textContent = `${priv.apRemaining} ${t('hudAp')}`;
    const barsEl = document.getElementById('w9-ap-bars');
    if (barsEl) {
      Array.from(barsEl.children).forEach((b, idx) => {
        b.style.opacity = idx < priv.apRemaining ? '1' : '0.18';
      });
    }
    const avSlot = document.getElementById('w9-avatar-slot');
    if (avSlot && Av) {
      avSlot.innerHTML = Av.renderAvatarHtml({
        avatar: view.avatars?.[view.viewerId],
        name: playerName(view, view.viewerId),
        playerId: view.viewerId,
        playerOrder: pub.playerOrder,
        size: 38,
        showShape: true,
      });
    }

    // Overhead toggle button label
    const planBtn = document.getElementById('btn-cam-top');
    if (planBtn) {
      const isTop = uiState.board3d?.isOverhead?.() ?? false;
      planBtn.setAttribute('aria-pressed', String(isTop));
      planBtn.innerHTML = `${svgIcon(isTop ? 'cube' : 'plan')}<span>${esc(isTop ? t('hudView3D') : t('hudTopView'))}</span>`;
    }
    const actionsBtn = document.getElementById('btn-open-actions');
    if (actionsBtn) {
      const offers =
        (priv.ownDirectTradeOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownConditionalConstructionOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownP2PLoanOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownCeoDelegationOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownRevenueSharingOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownWagerOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownPoliticalPledgeOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length +
        (priv.ownSupplyContractOffers || []).filter((o) => o.status === 'open' && o.counterpartyId === view.viewerId).length;
      actionsBtn.innerHTML = `${svgIcon('sliders')}<span>${esc(t('hudActions'))}</span>${offers > 0 ? `<em class="w9-badge">${offers}</em>` : ''}`;
    }

    // Contextual next-action guidance & urgent prompt (09.7).
    const guide = computeGuidance(view);
    const taskBtn = document.getElementById('w9-task-guide');
    if (taskBtn) {
      taskBtn.dataset.chapter = guide.chapter;
      taskBtn.innerHTML = `<span>${esc(guide.text)}</span>${svgIcon('help')}`;
    }

    const urgentBtn = document.getElementById('w9-urgent-pill');
    if (urgentBtn) {
      if (guide.urgent) {
        urgentBtn.hidden = false;
        urgentBtn.dataset.w9Act = guide.urgent.action;
        urgentBtn.innerHTML = `${svgIcon('alert')}<span>${esc(guide.urgent.text)}</span>`;
      } else {
        urgentBtn.hidden = true;
      }
    }

    const priBtn = document.getElementById('btn-w9-primary');
    if (priBtn && guide.primary) {
      priBtn.dataset.w9Act = guide.primary.action;
      priBtn.classList.toggle('is-ready', Boolean(guide.primary.isReady));
      priBtn.innerHTML = `${svgIcon('check')}<span>${esc(guide.primary.label)}</span>`;
    }
    const secBtn = document.getElementById('btn-w9-secondary');
    if (secBtn) {
      if (guide.secondary) {
        secBtn.hidden = false;
        secBtn.dataset.w9Act = guide.secondary.action;
        secBtn.textContent = guide.secondary.label;
      } else {
        secBtn.hidden = true;
      }
    }

    // Sync 3D board & noGPU fallback WITHOUT resetting camera.
    const actionable = computeActionableTiles(view);
    const filtered = computeFilteredTiles(view);
    if (uiState.board3d) {
      uiState.board3d.syncGameState(view, {
        actionableTileIndices: actionable,
        filteredTileIndices: filtered,
      });
    }
    renderNoGpuBoard(view);

    // Refresh any open sheet live (preserving scroll, focus, and edited drafts).
    if (uiState.sheetMode === 'tile') renderTileInspectorContent();
    else if (uiState.sheetMode === 'assets') renderAssetsModalContent();
    else if (uiState.sheetMode === 'market') renderMarketModalContent();
    else if (uiState.sheetMode === 'menu') renderMenuModalContent();
    else if (uiState.sheetMode === 'plots') renderAllPlotsModalContent();
    else if (uiState.sheetMode === 'year0_pick') renderYear0PickContent();
    else if (uiState.sheetMode === 'final_scoring') renderFinalScoringModalContent();
  }

  function updateClockMirror(clockText, paused) {
    const hudClock = document.getElementById('w9-clock-text');
    if (hudClock) hudClock.textContent = paused ? `${clockText} · ${t('hudPaused')}` : clockText;
    for (const el of document.querySelectorAll('[data-w9-clock-mirror]')) {
      el.textContent = paused ? `${clockText} (${t('hudPaused')})` : clockText;
    }
  }

  // ==================== ACTION DISPATCHER FOR WAVE 09 UI ====================

  async function handleUiAction(el) {
    const act = el.dataset.w9Act;
    const bridge = uiState.bridge;
    const view = bridge?.getView?.();
    if (!act) return;

    if (act === 'close-sheet') {
      closeSheet(true);
      return;
    }
    if (act === 'set-locale') {
      const next = el.dataset.locale;
      i18n()?.setLocale?.(next, true);
      document.getElementById('toast-stack')?.replaceChildren?.();
      applyLobbyLocalization();
      if (view) {
        updateHudFromView(view);
        if (uiState.sheetMode === 'rules') renderRulesModalContent();
        else if (uiState.sheetMode === 'avatar') renderAvatarModalContent();
        bridge?.onLocaleChanged?.();
      } else {
        bridge?.refreshLobbyRender?.();
      }
      return;
    }
    if (act === 'lookup-assets') { openAssetsModal('overview'); return; }
    if (act === 'lookup-market') { openMarketModal('trends'); return; }
    if (act === 'lookup-rules') { openRulesModal(el.dataset.chapter || 'start'); return; }
    if (act === 'open-settlement-details') { openAssetsModal('overview'); return; }
    if (act === 'open-final-scoring') { openFinalScoringModal(); return; }
    if (act === 'assets-tab') { uiState.assetsTab = el.dataset.tab; renderAssetsModalContent(); return; }
    if (act === 'assets-filter') { uiState.assetsFilter = el.dataset.filter; renderAssetsModalContent(); return; }
    if (act === 'market-tab') { uiState.marketTab = el.dataset.tab; renderMarketModalContent(); return; }
    if (act === 'rules-chapter') { uiState.rulesChapterId = el.dataset.chapter; renderRulesModalContent(); return; }
    if (act === 'plots-district') { uiState.plotsDistrictFilter = el.dataset.district; renderAllPlotsModalContent(); return; }
    if (act === 'open-plots') { openAllPlotsModal(); return; }
    if (act === 'open-year0-pick') { openYear0PickModal(); return; }
    if (act === 'open-contracts') { openActionsDrawer('contracts'); return; }
    if (act === 'open-finance') { openActionsDrawer('finance'); return; }
    if (act === 'open-ledger') { openActionsDrawer('ledger'); return; }
    if (act === 'open-tile-tab') { openActionsDrawer('tile'); return; }
    if (act === 'open-actions-tile') {
      if (uiState.sheetTileIndex >= 0) {
        bridge?.setSelectedTile?.(uiState.sheetTileIndex);
      }
      openActionsDrawer('tile');
      return;
    }
    if (act === 'open-replay') {
      closeSheet(false);
      document.getElementById('btn-export-replay')?.click();
      return;
    }
    if (act === 'copy-token') {
      document.getElementById('btn-copy-seat-token')?.click();
      return;
    }
    if (act === 'toggle-pause') {
      document.getElementById('btn-toggle-pause')?.click();
      return;
    }
    if (act === 'toggle-ready') {
      document.getElementById('btn-toggle-ready')?.click();
      return;
    }
    if (act === 'step-bots') {
      document.getElementById('btn-step-bots')?.click();
      return;
    }
    if (act === 'advance') {
      document.getElementById('btn-advance-stage')?.click();
      return;
    }
    if (act === 'leave-lobby') {
      closeSheet(false);
      closeActionsDrawer();
      document.getElementById('btn-back-lobby')?.click();
      return;
    }
    if (act === 'reconnect-self' && view) {
      await bridge.reconnectSelf();
      return;
    }
    if (act === 'toggle-overlay') {
      if (uiState.board3d) uiState.board3d.setOwnershipOverlay(!uiState.board3d.isOwnershipOverlay());
      renderMenuModalContent();
      return;
    }
    if (act === 'toggle-motion') {
      if (uiState.board3d) uiState.board3d.toggleMotion();
      renderMenuModalContent();
      return;
    }
    if (act === 'toggle-player-filter') {
      const pid = el.dataset.pid;
      uiState.playerFilterId = uiState.playerFilterId === pid ? null : pid;
      if (view) updateHudFromView(view);
      return;
    }
    if (act === 'set-filter-kind') {
      uiState.playerFilterKind = el.dataset.kind;
      if (view) updateHudFromView(view);
      return;
    }
    if (act === 'clear-player-filter') {
      uiState.playerFilterId = null;
      if (view) updateHudFromView(view);
      return;
    }
    if (act === 'switch-hotseat') {
      closeSheet(false);
      await bridge.switchHotseatViewer(el.dataset.pid);
      return;
    }
    if (act === 'inspect-from-modal' || act === 'inspect-from-nogpu') {
      const tileIdx = Number.parseInt(el.dataset.tile, 10);
      if (!Number.isNaN(tileIdx)) {
        uiState.rulesReturnContext = null;
        openTileInspector(tileIdx);
      }
      return;
    }
    if (act === 'choose-build-type') {
      uiState.confirmBuildType = el.dataset.btype;
      invalidateInspectorPreview();
      renderTileInspectorContent();
      return;
    }
    if (act === 'cancel-build-confirm') {
      uiState.confirmBuildType = null;
      invalidateInspectorPreview();
      renderTileInspectorContent();
      return;
    }
    if (act === 'preview-tile-build' && view) {
      const i = uiState.sheetTileIndex;
      const tile = view.publicState.tiles[i];
      const bType = el.dataset.btype;
      const isUp = Boolean(tile?.building);
      const cmd = {
        type: 'submit_construction',
        playerId: view.viewerId,
        tileIndex: i,
        action: isUp ? 'upgrade' : 'build',
        ...(isUp ? {} : { buildingType: bType }),
      };
      const reqSeq = ++uiState.previewReqSeq;
      const reqContextKey = buildPreviewContextKey(view, i, uiState.confirmBuildType);
      const reqMeta = {
        tileIndex: i,
        confirmBuildType: uiState.confirmBuildType,
        contextKey: reqContextKey,
      };
      uiState.previewContextKey = reqContextKey;
      uiState.inspectorPreview = null;
      uiState.inspectorPreviewError = null;
      uiState.inspectorPreviewLoading = true;
      renderTileInspectorContent();

      let prev = null;
      let thrownErr = null;
      try {
        prev = await bridge.runRawPreview(cmd);
      } catch (err) {
        thrownErr = err;
      }

      const curView = uiState.bridge?.getView?.();
      const curContextKey =
        uiState.sheetMode === 'tile' && uiState.sheetTileIndex === reqMeta.tileIndex && uiState.confirmBuildType === reqMeta.confirmBuildType
          ? buildPreviewContextKey(curView, reqMeta.tileIndex, reqMeta.confirmBuildType)
          : '';
      const stillCurrent =
        reqSeq === uiState.previewReqSeq &&
        Boolean(curContextKey) &&
        curContextKey === reqMeta.contextKey;

      if (!stillCurrent) {
        // If no newer preview/invalidation superseded this request yet (e.g. in-place state bump),
        // clear the stale loading indicator cleanly without overwriting any newer request.
        if (reqSeq === uiState.previewReqSeq && uiState.inspectorPreviewLoading) {
          invalidateInspectorPreview();
          if (uiState.sheetMode === 'tile') renderTileInspectorContent();
        }
        return;
      }

      uiState.inspectorPreviewLoading = false;
      if (!thrownErr && prev && prev.ok) {
        const imp = prev.portfolioImpact || {};
        uiState.inspectorPreview = {
          projectedFreeCash: prev.projectedFreeCash ?? curView.privateState.freeCash,
          oneTimeCost: prev.oneTimeCost ?? 0,
          profitDelta: rationalNum(imp.portfolioProfitDelta ?? 0),
          netBenefit: rationalNum(imp.netBenefitAfterOneTimeCost ?? 0),
          investmentComparison: prev.investmentComparison || null,
        };
        uiState.inspectorPreviewError = null;
      } else {
        uiState.inspectorPreview = null;
        const errPayload = prev?.error || (thrownErr ? { message: thrownErr.message } : null);
        uiState.inspectorPreviewError = i18n()?.translateApiError
          ? i18n().translateApiError(errPayload)
          : errPayload?.message || 'Preview failed';
      }
      renderTileInspectorContent();
      return;
    }
    if (act === 'confirm-tile-build' && view) {
      if (isBuildSubmitting()) return;
      const submittedTile = uiState.sheetTileIndex;
      const submittedBuildType = uiState.confirmBuildType;
      const submitContextKey = buildDraftContextKey(view);
      const tile = view.publicState.tiles[submittedTile];
      const bType = el.dataset.btype;
      const isUp = Boolean(tile?.building);
      const cmd = {
        type: 'submit_construction',
        playerId: view.viewerId,
        tileIndex: submittedTile,
        action: isUp ? 'upgrade' : 'build',
        ...(isUp ? {} : { buildingType: bType }),
      };
      const lock = beginBuildSubmission({
        tileIndex: submittedTile,
        action: cmd.action,
        buildingType: cmd.buildingType ?? null,
        contextKey: submitContextKey,
      });
      if (!lock.ok) return;
      renderTileInspectorContent();
      let ok = false;
      let thrownErr = null;
      const actionLabel = i18n()?.translateConstructionAction
        ? i18n().translateConstructionAction(cmd.action)
        : (isUp ? t('tileSubmitUpgrade') : t('tileSubmitBuild'));
      try {
        ok = await bridge.dispatchCommand(
          cmd,
          t('toastBuildSubmitted', { action: actionLabel, tile: pad2(submittedTile) }),
        );
      } catch (err) {
        thrownErr = err;
      } finally {
        endBuildSubmission(lock.token);
      }

      const curView = uiState.bridge?.getView?.();
      const sameContext = buildDraftContextKey(curView) === submitContextKey;
      const sameDecision =
        sameContext &&
        uiState.sheetMode === 'tile' &&
        uiState.sheetTileIndex === submittedTile &&
        uiState.confirmBuildType === submittedBuildType;

      if (thrownErr) {
        if (sameContext) {
          bridge.showToast?.(t('drawerRequestFailedRetry'), 'error');
        }
        if (uiState.sheetMode === 'tile') renderTileInspectorContent();
      } else if (ok) {
        if (sameDecision) {
          uiState.confirmBuildType = null;
          invalidateInspectorPreview();
          closeSheet(false);
        } else if (uiState.sheetMode === 'tile') {
          renderTileInspectorContent();
        }
      } else if (uiState.sheetMode === 'tile') {
        renderTileInspectorContent();
      }
      return;
    }
    if (act === 'draft-tile' && view) {
      const i = Number.parseInt(el.dataset.tile, 10);
      const submitContextKey = buildDraftContextKey(view);
      const ok = await bridge.dispatchCommand(
        { type: 'year0_draft_land', playerId: view.viewerId, tileIndex: i },
        t('tileDraftPlot', { i: pad2(i), price: view.publicState.tiles[i]?.basePrice ?? 0 }),
      );
      const curView = uiState.bridge?.getView?.();
      if (
        ok &&
        uiState.sheetMode === 'tile' &&
        uiState.sheetTileIndex === i &&
        buildDraftContextKey(curView) === submitContextKey
      ) {
        closeSheet(false);
      }
      return;
    }
    if (act === 'submit-tile-bid' && view) {
      if (isBidSubmitting()) return;
      const submittedTile = Number.parseInt(el.dataset.tile, 10);
      const tile = view.publicState.tiles[submittedTile];
      if (!tile) return;
      const submitContextKey = buildDraftContextKey(view);
      const minBid = computeMinSealedBid(tile.basePrice, view.publicState.config);
      const draft = ensureTileBidDraft(submittedTile, minBid);
      const primaryEl = document.getElementById('w9-sealed-bid-amt');
      const backupSelEl = document.getElementById('w9-sealed-backup-tile');
      const backupAmtEl = document.getElementById('w9-sealed-backup-amt');
      if (primaryEl) draft.primaryBidRaw = String(primaryEl.value ?? '');
      if (backupSelEl) draft.backupTileRaw = String(backupSelEl.value ?? '');
      if (backupAmtEl) draft.backupBidRaw = String(backupAmtEl.value ?? '');

      const check = validateSealedBidDraft(
        view,
        submittedTile,
        draft,
        Boolean(primaryEl?.validity?.badInput),
        Boolean(backupAmtEl?.validity?.badInput),
      );
      if (!check.ok) {
        draft.errorMsg = check.error;
        renderTileInspectorContent();
        return;
      }

      draft.errorMsg = null;
      const submittedSnap = {
        primaryBidRaw: draft.primaryBidRaw,
        backupTileRaw: draft.backupTileRaw,
        backupBidRaw: draft.backupBidRaw,
      };
      const cmd = {
        type: 'submit_sealed_bid',
        playerId: view.viewerId,
        primaryTile: check.primaryTile,
        primaryBid: check.primaryBid,
        ...(check.backupTile !== null
          ? { backupTile: check.backupTile, backupBid: check.backupBid }
          : {}),
      };
      const lock = beginBidSubmission({ tileIndex: submittedTile, contextKey: submitContextKey });
      if (!lock.ok) return;
      renderTileInspectorContent();
      let ok = false;
      let thrownErr = null;
      try {
        ok = await bridge.dispatchCommand(
          cmd,
          t('toastBidSubmitted', { tile: pad2(submittedTile), amt: money(check.primaryBid) }),
        );
      } catch (err) {
        thrownErr = err;
      } finally {
        endBidSubmission(lock.token);
      }

      const curView = uiState.bridge?.getView?.();
      const sameContext = buildDraftContextKey(curView) === submitContextKey;
      if (thrownErr) {
        if (sameContext) {
          const liveDraft = getExistingTileBidDraft(submittedTile);
          if (liveDraft) liveDraft.errorMsg = t('drawerRequestFailedRetry');
          bridge.showToast?.(t('drawerRequestFailedRetry'), 'error');
        }
        if (uiState.sheetMode === 'tile') renderTileInspectorContent();
      } else if (ok) {
        const liveDraft = getExistingTileBidDraft(submittedTile);
        if (
          sameContext &&
          liveDraft &&
          liveDraft.primaryBidRaw === submittedSnap.primaryBidRaw &&
          liveDraft.backupTileRaw === submittedSnap.backupTileRaw &&
          liveDraft.backupBidRaw === submittedSnap.backupBidRaw
        ) {
          deleteTileBidDraft(submittedTile);
        }
        const stillOnSubmittedTile =
          sameContext &&
          uiState.sheetMode === 'tile' &&
          uiState.sheetTileIndex === submittedTile;
        if (stillOnSubmittedTile) {
          closeSheet(false);
        } else if (uiState.sheetMode === 'tile') {
          renderTileInspectorContent();
        }
      } else if (uiState.sheetMode === 'tile') {
        renderTileInspectorContent();
      }
      return;
    }
    if (act === 'pick-role' && view) {
      const meta = i18n()?.getRoleMeta?.(el.dataset.role);
      const ok = await bridge.dispatchCommand(
        { type: 'year0_select_role', playerId: view.viewerId, role: el.dataset.role },
        t('toastRoleSelected', { name: meta?.name || el.dataset.role }),
      );
      if (ok) closeSheet(false);
      return;
    }
    if (act === 'pick-objective' && view) {
      const ok = await bridge.dispatchCommand(
        { type: 'year0_select_objective', playerId: view.viewerId, objective: el.dataset.obj },
        t('toastObjectiveSelected'),
      );
      if (ok) closeSheet(false);
      return;
    }
    if (act === 'open-tender-panel') {
      openActionsDrawer('tile');
      const tcEl = document.getElementById('municipal-tenders-card');
      if (tcEl && typeof tcEl.scrollIntoView === 'function') {
        try {
          tcEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch {
          // Ignore scrollIntoView limitations in headless DOM tests.
        }
      }
      return;
    }
    if (act === 'quick-trade' || act === 'quick-cobuild' || act === 'quick-delegate' || act === 'quick-covert') {
      const tileIdx = Number.parseInt(el.dataset.tile, 10);
      bridge.preselectTileAction(act, tileIdx);
      openActionsDrawer(act === 'quick-covert' ? 'finance' : 'contracts');
      return;
    }
    if (act === 'open-avatar') {
      openAvatarModal({ seatId: el.dataset.pid || view?.viewerId });
      return;
    }
    if (act === 'pick-preset') {
      uiState.avatarDraft = { kind: 'preset', presetId: el.dataset.preset };
      uiState.avatarPendingFile = null;
      uiState.avatarError = '';
      renderAvatarModalContent();
      return;
    }
    if (act === 'avatar-fit') {
      uiState.avatarFitMode = el.dataset.fit === 'fit' ? 'fit' : 'crop';
      if (uiState.avatarPendingFile && avatarsLib()) {
        const res = await avatarsLib().processLocalAvatarFile(uiState.avatarPendingFile, uiState.avatarFitMode);
        if (res.ok) {
          uiState.avatarDraft = res.avatar;
          uiState.avatarError = '';
        } else {
          uiState.avatarError = t(res.code);
        }
      }
      renderAvatarModalContent();
      return;
    }
    if (act === 'save-avatar') {
      if (uiState.avatarLobbyIdx !== null) {
        uiState.lobbyAvatars[uiState.avatarLobbyIdx] = uiState.avatarDraft;
        bridge.refreshLobbyRender?.();
        bridge.showToast?.(t('avatarSaved'), 'success');
        closeSheet(false);
      } else if (view && uiState.avatarTargetSeatId) {
        const res = await bridge.saveRoomAvatar(uiState.avatarTargetSeatId, uiState.avatarDraft);
        if (res.ok) {
          bridge.showToast?.(t('avatarSaved'), 'success');
          closeSheet(false);
        } else {
          uiState.avatarError = res.message || 'Avatar update rejected';
          renderAvatarModalContent();
        }
      }
      return;
    }
    if (act === 'remove-avatar') {
      uiState.avatarDraft = { kind: 'monogram' };
      uiState.avatarPendingFile = null;
      if (uiState.avatarLobbyIdx !== null) {
        delete uiState.lobbyAvatars[uiState.avatarLobbyIdx];
        bridge.refreshLobbyRender?.();
        bridge.showToast?.(t('avatarRemoved'), 'info');
        closeSheet(false);
      } else if (view && uiState.avatarTargetSeatId) {
        const res = await bridge.saveRoomAvatar(uiState.avatarTargetSeatId, { kind: 'monogram' });
        if (res.ok) {
          bridge.showToast?.(t('avatarRemoved'), 'info');
          closeSheet(false);
        }
      }
    }
  }

  // ==================== INITIALIZATION & EVENT WIRING ====================

  function init(bridge) {
    uiState.bridge = bridge;
    if (i18n()) {
      i18n().setLocale(i18n().detectInitialLocale(), false);
    }
    applyLobbyLocalization();

    const canvas = document.getElementById('board-canvas');
    const mapOverlay = document.getElementById('map-overlay');
    const hoverHint = document.getElementById('tile-hover-hint');

    if (canvas && globalScope.MetropolisScene3D) {
      uiState.board3d = globalScope.MetropolisScene3D.createBoard3D({
        canvas,
        mapOverlay,
        hoverHint,
        onSelectTile: (tileIdx) => openTileInspector(tileIdx),
        onBackgroundClick: () => {},
        onCameraChange: () => {
          const planBtn = document.getElementById('btn-cam-top');
          if (planBtn && uiState.board3d) {
            const isTop = uiState.board3d.isOverhead();
            planBtn.setAttribute('aria-pressed', String(isTop));
            planBtn.innerHTML = `${svgIcon(isTop ? 'cube' : 'plan')}<span>${esc(isTop ? t('hudView3D') : t('hudTopView'))}</span>`;
          }
        },
        onMotionChange: () => {
          if (uiState.sheetMode === 'menu') renderMenuModalContent();
        },
        onWebglFallback: () => {
          const view = uiState.bridge?.getView?.();
          if (view) renderNoGpuBoard(view);
        },
        getTileTooltip: (tileIdx) => {
          const view = uiState.bridge?.getView?.();
          const tile = view?.publicState?.tiles?.[tileIdx];
          if (!tile) return `#${pad2(tileIdx)}`;
          const name = i18n()?.getTileDisplayName(tile) ?? `#${pad2(tileIdx)}`;
          const owner = tile.ownerCEO ? ` · ${playerName(view, tile.ownerCEO)}` : tile.bankShares > 0 ? ` · ${t('tileBankOwned')}` : '';
          return `#${pad2(tileIdx)} · ${name}${owner}`;
        },
        isSheetOpen: () => Boolean(uiState.sheetMode || uiState.actionsDrawerOpen),
        onCloseSheet: () => {
          if (uiState.actionsDrawerOpen) closeActionsDrawer();
          else closeSheet(true);
        },
        getInspectorHeight: () => document.getElementById('w9-sheet')?.offsetHeight || 320,
      });
    }

    // Wire top HUD buttons
    document.getElementById('btn-open-menu')?.addEventListener('click', openMenuModal);
    document.getElementById('btn-open-assets')?.addEventListener('click', () => openAssetsModal('overview'));
    document.getElementById('btn-open-market')?.addEventListener('click', () => openMarketModal('trends'));
    document.getElementById('btn-open-rules')?.addEventListener('click', () => openRulesModal());
    document.getElementById('btn-stats-assets')?.addEventListener('click', () => openAssetsModal('overview'));
    document.getElementById('btn-open-actions')?.addEventListener('click', () => openActionsDrawer());
    document.getElementById('btn-close-actions-drawer')?.addEventListener('click', closeActionsDrawer);

    // Wire lobby buttons
    document.getElementById('btn-lobby-rules')?.addEventListener('click', () => openRulesModal('start'));
    document.getElementById('btn-lobby-walkthrough')?.addEventListener('click', () => openRulesModal('start'));
    document.getElementById('btn-quick-practice')?.addEventListener('click', () => bridge.launchQuickPractice());
    for (const btn of document.querySelectorAll('.w9-locale-btn')) {
      btn.addEventListener('click', () => handleUiAction(btn));
    }

    // Wire bottom-left contextual guide & urgent pill & bottom-right primary/secondary buttons
    document.getElementById('w9-task-guide')?.addEventListener('click', (e) => {
      const ch = e.currentTarget?.dataset?.chapter || 'start';
      openRulesModal(ch);
    });
    document.getElementById('w9-urgent-pill')?.addEventListener('click', (e) => handleUiAction(e.currentTarget));
    document.getElementById('btn-w9-primary')?.addEventListener('click', (e) => handleUiAction(e.currentTarget));
    document.getElementById('btn-w9-secondary')?.addEventListener('click', (e) => handleUiAction(e.currentTarget));

    // Wire camera dock controls (pure camera controls, never dispatch game commands)
    document.getElementById('btn-cam-zoom-out')?.addEventListener('click', () => uiState.board3d?.scale(0.82));
    document.getElementById('btn-cam-rot-left')?.addEventListener('click', () => uiState.board3d?.turn(-1));
    document.getElementById('btn-cam-top')?.addEventListener('click', () => uiState.board3d?.toggleOverhead());
    document.getElementById('btn-cam-rot-right')?.addEventListener('click', () => uiState.board3d?.turn(1));
    document.getElementById('btn-cam-zoom-in')?.addEventListener('click', () => uiState.board3d?.scale(1.22));
    document.getElementById('btn-cam-reset')?.addEventListener('click', () => uiState.board3d?.resetCamera());

    // Delegated click / input / change inside #w9-sheet and #nogpu-board
    const sheet = document.getElementById('w9-sheet');
    sheet?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-w9-act]');
      if (btn) return handleUiAction(btn);
    });
    sheet?.addEventListener('input', (e) => {
      const tgt = e.target;
      if (tgt?.id === 'w9-rules-search') {
        uiState.rulesQuery = tgt.value;
        renderRulesModalContent();
      } else if (
        (tgt?.id === 'w9-sealed-bid-amt' || tgt?.id === 'w9-sealed-backup-amt') &&
        uiState.sheetMode === 'tile' &&
        uiState.sheetTileIndex >= 0
      ) {
        const view = uiState.bridge?.getView?.();
        const tile = view?.publicState?.tiles?.[uiState.sheetTileIndex];
        if (!view || !tile) return;
        const minBid = computeMinSealedBid(tile.basePrice, view.publicState.config);
        const draft = ensureTileBidDraft(uiState.sheetTileIndex, minBid);
        if (tgt.id === 'w9-sealed-bid-amt') draft.primaryBidRaw = String(tgt.value ?? '');
        else draft.backupBidRaw = String(tgt.value ?? '');
        draft.errorMsg = null;

        // Live-update escrow note & validation inline WITHOUT rewriting sheet.innerHTML (keeps cursor/focus intact).
        const primaryEl = document.getElementById('w9-sealed-bid-amt');
        const backupAmtEl = document.getElementById('w9-sealed-backup-amt');
        const check = validateSealedBidDraft(
          view,
          uiState.sheetTileIndex,
          draft,
          Boolean(primaryEl?.validity?.badInput),
          Boolean(backupAmtEl?.validity?.badInput),
        );
        const parsedPrimary = parseStrictPositiveInt(draft.primaryBidRaw);
        const parsedBackup = parseStrictPositiveInt(draft.backupBidRaw);
        const escrowAmt =
          parsedPrimary !== null
            ? draft.backupTileRaw && parsedBackup !== null
              ? Math.max(parsedPrimary, parsedBackup)
              : parsedPrimary
            : minBid;
        const noteEl = document.getElementById('w9-bid-escrow-note');
        if (noteEl) {
          noteEl.textContent = t('tileBidEscrowNote', {
            escrow: money(escrowAmt),
            free: money(view.privateState.freeCash),
          });
        }
        const fbEl = document.getElementById('w9-bid-feedback');
        if (fbEl) {
          fbEl.textContent = check.ok ? '' : check.error;
          fbEl.hidden = check.ok;
        }
      }
    });
    sheet?.addEventListener('change', async (e) => {
      const tgt = e.target;
      if (tgt?.dataset?.w9Change === 'market-series') {
        uiState.marketSeries = tgt.value;
        renderMarketModalContent();
      } else if (tgt?.dataset?.w9Change === 'rules-chapter-select') {
        uiState.rulesChapterId = tgt.value;
        renderRulesModalContent();
      } else if (
        tgt?.dataset?.w9Change === 'sealed-backup-tile' &&
        uiState.sheetMode === 'tile' &&
        uiState.sheetTileIndex >= 0
      ) {
        const view = uiState.bridge?.getView?.();
        const tile = view?.publicState?.tiles?.[uiState.sheetTileIndex];
        if (!view || !tile) return;
        const minBid = computeMinSealedBid(tile.basePrice, view.publicState.config);
        const draft = ensureTileBidDraft(uiState.sheetTileIndex, minBid);
        draft.backupTileRaw = String(tgt.value ?? '');
        draft.errorMsg = null;
        if (draft.backupTileRaw === '') {
          draft.backupBidRaw = '';
        } else {
          const bIdx = parseStrictPositiveInt(draft.backupTileRaw);
          const bTile = bIdx !== null ? view.publicState.tiles[bIdx] : null;
          if (bTile && !draft.backupBidRaw) {
            draft.backupBidRaw = String(computeMinSealedBid(bTile.basePrice, view.publicState.config));
          }
        }
        renderTileInspectorContent({ restoreFocusId: 'w9-sealed-backup-tile' });
      } else if (tgt?.id === 'w9-avatar-file' && tgt.files?.[0] && avatarsLib()) {
        const file = tgt.files[0];
        uiState.avatarPendingFile = file;
        const res = await avatarsLib().processLocalAvatarFile(file, uiState.avatarFitMode);
        if (res.ok) {
          uiState.avatarDraft = res.avatar;
          uiState.avatarError = '';
        } else {
          uiState.avatarError = t(res.code);
        }
        renderAvatarModalContent();
      }
    });

    document.getElementById('nogpu-board')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-w9-act]');
      if (btn) handleUiAction(btn);
    });
  }

  function onSubmissionLockChanged() {
    if (uiState.sheetMode === 'tile') {
      renderTileInspectorContent();
    }
  }

  function onViewRendered(view) {
    updateHudFromView(view);
  }

  function onPresentationUpdate(avatarsMap) {
    const view = uiState.bridge?.getView?.();
    if (!view) return;
    view.avatars = avatarsMap;
    updateHudFromView(view);
    if (uiState.sheetMode === 'avatar') renderAvatarModalContent();
  }

  function onDeskCleared() {
    closeSheet(false);
    closeActionsDrawer();
    clearPrivateDraftState();
    uiState.draftContextKey = '';
    uiState.playerFilterId = null;
    uiState.board3d?.clearPrivateOverlays?.();
  }

  function onEnterGameView() {
    if (uiState.board3d) {
      setTimeout(() => uiState.board3d?.resize?.(), 0);
    }
  }

  function getLobbyAvatar(idx) {
    return uiState.lobbyAvatars[idx] || null;
  }

  globalScope.MetropolisUI = {
    init,
    onViewRendered,
    onPresentationUpdate,
    onSubmissionLockChanged,
    onDeskCleared,
    onEnterGameView,
    updateClockMirror,
    applyLobbyLocalization,
    openTileInspector,
    openAssetsModal,
    openMarketModal,
    openRulesModal,
    openMenuModal,
    openAvatarModal,
    openFinalScoringModal,
    openActionsDrawer,
    closeActionsDrawer,
    closeSheet,
    getLobbyAvatar,
    computeGuidance,
    getBoard3D: () => uiState.board3d,
    getUiStateForTest: () => ({
      sheetMode: uiState.sheetMode,
      sheetTileIndex: uiState.sheetTileIndex,
      confirmBuildType: uiState.confirmBuildType,
      confirmSubmitting: isBuildSubmitting(),
      bidSubmitting: isBidSubmitting(),
      tileDrafts: uiState.bridge?.getAllBidDrafts
        ? { ...uiState.bridge.getAllBidDrafts() }
        : { ...uiState.tileDrafts },
      inspectorPreview: uiState.inspectorPreview,
      inspectorPreviewLoading: uiState.inspectorPreviewLoading,
      inspectorPreviewError: uiState.inspectorPreviewError,
      rulesChapterId: uiState.rulesChapterId,
      rulesQuery: uiState.rulesQuery,
      actionsDrawerOpen: uiState.actionsDrawerOpen,
      locale: i18n()?.getLocale?.() || 'en',
      board3d: uiState.board3d?.getDebugMetrics?.() || null,
    }),
  };
})(globalThis);
