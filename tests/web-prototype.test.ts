import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  applyCommand,
  assertStateInvariants,
  computeTileBookValue,
  createGame,
  createReplayBundle,
  deserializeExactJson,
  getCurrentDraftPlayer,
  serializeReplayBundle,
  type GameCommand,
  type GameState,
} from '../engine/index.ts';
import { buildWave05BaselineConfig } from '../sim/index.ts';
import { WebSessionStore } from '../node/web-session.ts';
import { startWebServer } from '../node/web-server.ts';

async function httpJson(
  url: string,
  options?: RequestInit,
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const text = await res.text();
  return {
    status: res.status,
    body: deserializeExactJson(text) as Record<string, unknown>,
  };
}

describe('Wave 06 Web Prototype Server & Session Store (4–6 Players)', () => {
  it('serves static UI assets, blocks path traversal, enforces actor authorization, and supports 4-, 5-, and 6-player setups', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      // Static assets
      const htmlRes = await fetch(`${server.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('Metropolis Syndicate'));
      assert.ok(html.includes('board-ring'));

      const cssRes = await fetch(`${server.url}/styles.css`);
      assert.equal(cssRes.status, 200);
      const jsRes = await fetch(`${server.url}/app.js`);
      assert.equal(jsRes.status, 200);

      // Path traversal rejected
      const badPath = await fetch(`${server.url}/..%2Fpackage.json`);
      assert.equal(badPath.status, 400);

      // Rejects <4 or >6 seats
      const tooFew = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seats: [
            { name: 'A', kind: 'human' },
            { name: 'B', kind: 'human' },
            { name: 'C', kind: 'human' },
          ],
        }),
      });
      assert.equal(tooFew.status, 400);

      // Creates 4-, 5-, and 6-player tables cleanly
      for (const n of [4, 5, 6] as const) {
        const seats = Array.from({ length: n }, (_, i) => ({
          id: `p${i + 1}`,
          name: `Player ${i + 1}`,
          kind: i < 2 ? ('human' as const) : ('bot' as const),
        }));
        const created = await httpJson(`${server.url}/api/games`, {
          method: 'POST',
          body: JSON.stringify({ seed: `web-test-${n}p`, seats }),
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.ok, true);
        const view = created.body.view as {
          readonly gameId: string;
          readonly seats: readonly unknown[];
          readonly publicState: { readonly playerOrder: readonly string[]; readonly tiles: readonly unknown[] };
        };
        assert.equal(view.seats.length, n);
        assert.equal(view.publicState.playerOrder.length, n);
        assert.equal(view.publicState.tiles.length, 32);

        // Actor authorization: p1 cannot submit commands on behalf of p2
        const forged = await httpJson(`${server.url}/api/games/${view.gameId}/command`, {
          method: 'POST',
          body: JSON.stringify({
            viewerId: 'p1',
            command: { type: 'year0_draft_land', playerId: 'p2', tileIndex: 1 },
          }),
        });
        assert.equal(forged.status, 400);
        assert.equal((forged.body.error as { code: string }).code, 'ACTOR_MISMATCH');

        // Phase-level commands must use /advance, not /command
        const phaseForge = await httpJson(`${server.url}/api/games/${view.gameId}/command`, {
          method: 'POST',
          body: JSON.stringify({
            viewerId: 'p1',
            command: { type: 'settle_year' },
          }),
        });
        assert.equal(phaseForge.status, 400);
        assert.equal(
          (phaseForge.body.error as { code: string }).code,
          'USE_PHASE_ADVANCE_ENDPOINT',
        );
      }
    } finally {
      await server.close();
    }
  });

  it('enforces strict HTTP AC16 view isolation and runs live Direct Trade + Conditional Construction negotiation, preview, and Step 2 execution over HTTP', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'web-negotiation-e2e',
          hotseatPrivacy: true,
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
        }),
      });
      assert.equal(created.status, 201);
      const gameId = (created.body.created as { gameId: string }).gameId;

      // Complete Year 0 draft cleanly for all 4 human seats
      const draftTiles = [1, 2, 9, 10];
      const tileByPlayer: Record<string, number> = {};
      for (const tileIndex of draftTiles) {
        const curView = await httpJson(`${server.url}/api/games/${gameId}/view?viewer=p1`);
        const pub = (curView.body.view as { publicState: { draftOrder: string[]; draftCursor: number } }).publicState;
        const drafter = pub.draftOrder[pub.draftCursor]!;
        const pickRes = await httpJson(`${server.url}/api/games/${gameId}/command`, {
          method: 'POST',
          body: JSON.stringify({
            viewerId: drafter,
            command: { type: 'year0_draft_land', playerId: drafter, tileIndex },
          }),
        });
        assert.equal(pickRes.status, 200);
        tileByPlayer[drafter] = tileIndex;
      }

      const p1Tile = tileByPlayer.p1!;

      // p1 sends a public table message and a private DM to p2; p1 also submits a sealed bid
      await httpJson(`${server.url}/api/games/${gameId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1', text: 'Open for deals!' }),
      });
      await httpJson(`${server.url}/api/games/${gameId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1', recipientId: 'p2', text: 'Secret DM: fund my I1?' }),
      });
      const bidRes = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 3, primaryBid: 240 },
        }),
      });
      assert.equal(bidRes.status, 200);

      // p1 proposes a Direct Trade AND a Conditional Construction Contract with p2
      const propTrade = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: {
            type: 'propose_direct_trade',
            proposerId: 'p1',
            counterpartyId: 'p2',
            sellerId: 'p1',
            buyerId: 'p2',
            tileIndex: p1Tile,
            shareAmount: 2000,
            cashPrice: 175,
          },
        }),
      });
      assert.equal(propTrade.status, 200);

      const propContract = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: {
            type: 'propose_conditional_construction',
            proposerId: 'p1',
            counterpartyId: 'p2',
            builderPlayerId: 'p1',
            funderPlayerId: 'p2',
            tileIndex: p1Tile,
            action: 'build',
            buildingType: 'I',
            funderContribution: 100,
          },
        }),
      });
      assert.equal(propContract.status, 200);

      // p2 previews accepting the conditional construction contract over HTTP (AC16 isolated!)
      const p2ViewRes = await httpJson(`${server.url}/api/games/${gameId}/view?viewer=p2`);
      const p2View = p2ViewRes.body.view as {
        privateState: {
          ownDirectTradeOffers: Array<{ id: string }>;
          ownConditionalConstructionOffers: Array<{ id: string }>;
        };
        chatMessages: Array<{ text: string }>;
      };
      const tradeId = p2View.privateState.ownDirectTradeOffers[0]!.id;
      const contractId = p2View.privateState.ownConditionalConstructionOffers[0]!.id;
      assert.equal(p2View.chatMessages.length, 2);

      const previewContractRes = await httpJson(`${server.url}/api/games/${gameId}/preview`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'accept_conditional_construction', playerId: 'p2', offerId: contractId },
        }),
      });
      assert.equal(previewContractRes.status, 200);
      assert.equal(previewContractRes.body.ok, true);

      // p2 signs the conditional construction contract!
      const signRes = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'accept_conditional_construction', playerId: 'p2', offerId: contractId },
        }),
      });
      assert.equal(signRes.status, 200);

      // Unilateral cancel by p1 MUST fail over HTTP with 400 CONTRACT_ALREADY_SIGNED
      const badCancel = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: { type: 'cancel_conditional_construction', playerId: 'p1', offerId: contractId },
        }),
      });
      assert.equal(badCancel.status, 400);
      assert.equal((badCancel.body.error as { code: string }).code, 'CONTRACT_ALREADY_SIGNED');

      // STRICT HTTP AC16 CHECK: fetch raw text for viewer p3 and verify ZERO secret leaks!
      const p3RawRes = await fetch(`${server.url}/api/games/${gameId}/view?viewer=p3`);
      assert.equal(p3RawRes.status, 200);
      const p3RawText = await p3RawRes.text();
      assert.equal(p3RawText.includes('web-negotiation-e2e'), false, 'seed must never leak to viewer HTTP payload');
      assert.equal(p3RawText.includes('rngState'), false, 'rngState must never leak');
      assert.equal(p3RawText.includes('Secret DM'), false, 'p1->p2 private DM must never leak to p3');
      assert.equal(p3RawText.includes(tradeId), false, 'p1<->p2 trade offerId must never leak to p3');
      assert.equal(p3RawText.includes(contractId), false, 'p1<->p2 contract offerId must never leak to p3');
      assert.equal(p3RawText.includes('primaryTile'), false, 'p1 sealed bid must never leak to p3');

      const p3Parsed = deserializeExactJson(p3RawText) as {
        view: {
          publicState: { tiles: Array<{ buildContractLockedUntilStep2: boolean }> };
          privateState: {
            ownDirectTradeOffers: unknown[];
            ownConditionalConstructionOffers: unknown[];
          };
          chatMessages: Array<{ text: string }>;
        };
      };
      assert.equal(p3Parsed.view.publicState.tiles[p1Tile]!.buildContractLockedUntilStep2, false);
      assert.equal(p3Parsed.view.privateState.ownDirectTradeOffers.length, 0);
      assert.equal(p3Parsed.view.privateState.ownConditionalConstructionOffers.length, 0);
      assert.equal(p3Parsed.view.chatMessages.length, 1);
      assert.equal(p3Parsed.view.chatMessages[0]!.text, 'Open for deals!');

      // p2 accepts the Direct Trade over HTTP, then settle Year 1 via /advance
      const acceptTrade = await httpJson(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'accept_direct_trade', playerId: 'p2', offerId: tradeId },
        }),
      });
      assert.equal(acceptTrade.status, 200);

      // W6-R1: Live replay MUST be withheld (HTTP 403) before Year 12 game_over, leaking zero seed/bids!
      const liveReplayRaw = await fetch(`${server.url}/api/games/${gameId}/replay`);
      assert.equal(liveReplayRaw.status, 403);
      const liveReplayText = await liveReplayRaw.text();
      assert.equal(liveReplayText.includes('web-negotiation-e2e'), false);
      assert.equal(liveReplayText.includes('primaryBid'), false);

      // Pause/resume and ready flags work cleanly; unready advance is blocked by W6-R3c
      const pauseRes = await httpJson(`${server.url}/api/games/${gameId}/toggle-pause`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal((pauseRes.body.view as { clock: { paused: boolean } }).clock.paused, true);
      await httpJson(`${server.url}/api/games/${gameId}/toggle-pause`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });

      const prematureSettle = await httpJson(`${server.url}/api/games/${gameId}/advance`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(prematureSettle.status, 400);
      assert.equal((prematureSettle.body.error as { code: string }).code, 'PLAYERS_NOT_READY');

      // Mark all 4 human seats ready, then settle Year 1 via /advance
      for (const pid of ['p1', 'p2', 'p3', 'p4']) {
        const readyRes = await httpJson(`${server.url}/api/games/${gameId}/ready`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: pid, ready: true }),
        });
        assert.equal(readyRes.status, 200);
        assert.equal(readyRes.body.allHumansReady, pid === 'p4');
      }

      const settleRes = await httpJson(`${server.url}/api/games/${gameId}/advance`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(settleRes.status, 200);
      assert.equal(settleRes.body.executedCommand, 'settle_year');
      const postTile = (
        settleRes.body.view as {
          publicState: { tiles: Array<{ building: { type: string; level: number } | null; shares: Record<string, number> }> };
        }
      ).publicState.tiles[p1Tile]!;
      assert.equal(postTile.building?.type, 'I');
      assert.equal(postTile.building?.level, 1);
      assert.ok((postTile.shares.p2 ?? 0) > 2000);
    } finally {
      await server.close();
    }
  });

  it('completes a full 12-year 6-player game via bots & advance and verifies deterministic replay export/import round-trip over HTTP', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'web-6p-12yr-full',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'industrialist' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'credit_financier' },
            { id: 'p5', name: 'Elena', kind: 'bot', botStrategy: 'civic_politician' },
            { id: 'p6', name: 'Felix', kind: 'bot', botStrategy: 'conservative' },
          ],
        }),
      });
      assert.equal(created.status, 201);
      const gameId = (created.body.created as { gameId: string }).gameId;

      // Step bots through Year 0 draft cleanly
      const draftBots = await httpJson(`${server.url}/api/games/${gameId}/step-bots`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(draftBots.status, 200);
      assert.equal(draftBots.body.actionsExecuted, 6);

      // Drive Years 1–12 through /advance (which auto-steps bots for each stage) until game_over.
      let phase = '';
      let safety = 0;
      while (phase !== 'game_over' && safety < 120) {
        safety++;
        const adv = await httpJson(`${server.url}/api/games/${gameId}/advance`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: 'p1' }),
        });
        assert.equal(adv.status, 200);
        phase = (adv.body.view as { publicState: { phase: string } }).publicState.phase;
      }
      assert.equal(phase, 'game_over');

      const finalView = await httpJson(`${server.url}/api/games/${gameId}/view?viewer=p1`);
      const finalScoring = (
        finalView.body.view as { publicState: { finalScoring: { rankings: Array<{ playerId: string; legacyScore: number }> } | null } }
      ).publicState.finalScoring;
      assert.ok(finalScoring !== null);
      assert.equal(finalScoring.rankings.length, 6);

      // Export & verify deterministic replay over HTTP
      const replayRes = await httpJson(`${server.url}/api/games/${gameId}/replay`);
      assert.equal(replayRes.status, 200);
      assert.equal(replayRes.body.verified, true);
      assert.ok((replayRes.body.commandCount as number) > 40);

      // Re-import the exported replay bundle into a new session and confirm exact score match!
      const importRes = await httpJson(`${server.url}/api/games/import-replay`, {
        method: 'POST',
        body: JSON.stringify({ bundleJson: replayRes.body.bundleJson }),
      });
      assert.equal(importRes.status, 201);
      assert.equal((importRes.body.imported as { verified: boolean }).verified, true);
      const importedRankings = (
        importRes.body.view as { publicState: { finalScoring: { rankings: Array<{ playerId: string; legacyScore: number }> } } }
      ).publicState.finalScoring.rankings;
      assert.deepEqual(importedRankings, finalScoring.rankings);

      // Invalid replay JSON returns 400 INVALID_REPLAY cleanly instead of 500
      const badReplay = await httpJson(`${server.url}/api/games/import-replay`, {
        method: 'POST',
        body: JSON.stringify({ bundleJson: '{"not":"a valid replay"}' }),
      });
      assert.equal(badReplay.status, 400);
      assert.equal((badReplay.body.error as { code: string }).code, 'INVALID_REPLAY');
    } finally {
      await server.close();
    }
  });

  it('verifies every DOM element ID referenced in web/app.js exists in web/index.html or rendered templates and supports pre-proposal trade/contract previews over HTTP', async () => {
    const html = readFileSync('web/index.html', 'utf8');
    const js = readFileSync('web/app.js', 'utf8');
    const referencedIds = [...new Set([...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]!))];
    assert.ok(referencedIds.length >= 30);
    const missing = referencedIds.filter(
      (id) => !html.includes(`id="${id}"`) && !js.includes(`id="${id}"`),
    );
    assert.deepEqual(missing, [], `Missing DOM element IDs: ${missing.join(', ')}`);

    // Also test pre-proposal [propose_*, accept_*] preview endpoints over HTTP (matching web/app.js!)
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'web-preview-sequences',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
        }),
      });
      const gameId = (created.body.created as { gameId: string }).gameId;
      const tileByPlayer: Record<string, number> = {};
      for (const tileIndex of [1, 2, 9, 10]) {
        const curView = await httpJson(`${server.url}/api/games/${gameId}/view?viewer=p1`);
        const pub = (curView.body.view as { publicState: { draftOrder: string[]; draftCursor: number } }).publicState;
        const drafter = pub.draftOrder[pub.draftCursor]!;
        await httpJson(`${server.url}/api/games/${gameId}/command`, {
          method: 'POST',
          body: JSON.stringify({
            viewerId: drafter,
            command: { type: 'year0_draft_land', playerId: drafter, tileIndex },
          }),
        });
        tileByPlayer[drafter] = tileIndex;
      }

      const p1Tile = tileByPlayer.p1!;
      // Pre-proposal direct trade preview
      const tradePreview = await httpJson(`${server.url}/api/games/${gameId}/preview`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: [
            {
              type: 'propose_direct_trade',
              proposerId: 'p1',
              counterpartyId: 'p2',
              sellerId: 'p1',
              buyerId: 'p2',
              tileIndex: p1Tile,
              shareAmount: 3000,
              cashPrice: 250,
            },
            {
              type: 'accept_direct_trade',
              playerId: 'p2',
              offerId: 'trade-y1-p0-p1-1',
            },
          ],
        }),
      });
      assert.equal(tradePreview.status, 200);
      assert.equal(tradePreview.body.ok, true);

      // Pre-proposal conditional construction contract preview
      const contractPreview = await httpJson(`${server.url}/api/games/${gameId}/preview`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: [
            {
              type: 'propose_conditional_construction',
              proposerId: 'p1',
              counterpartyId: 'p2',
              builderPlayerId: 'p1',
              funderPlayerId: 'p2',
              tileIndex: p1Tile,
              action: 'build',
              buildingType: 'I',
              funderContribution: 100,
            },
            {
              type: 'accept_conditional_construction',
              playerId: 'p2',
              offerId: 'buildcontract-y1-p0-p1-1',
            },
          ],
        }),
      });
      assert.equal(contractPreview.status, 200);
      assert.equal(contractPreview.body.ok, true);
    } finally {
      await server.close();
    }
  });

  it('W6-R1, W6-R3, W6-R7: enforces bot desk restriction, 90s public liquidation deadline with released holds inside 120s Phase 2, and mayor clock isolation', async () => {
    // 1. W6-R1: Bot private desk blocked on mixed human+bot table during active play
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w6-r1-bot-restriction',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
          ],
        }),
      });
      const gameId = (created.body.created as { gameId: string }).gameId;
      const botView = await httpJson(`${server.url}/api/games/${gameId}/view?viewer=p3`);
      assert.equal(botView.status, 403);
      assert.equal((botView.body.error as { code: string }).code, 'BOT_VIEW_RESTRICTED');
    } finally {
      await server.close();
    }

    // 2. W6-R3: 90-second public liquidation boundary on a REAL antitrust open lot releases losing
    // bidder escrow while leaving 30 seconds on the SAME 120-second Phase 2 negotiation clock!
    const runEngine = (s: GameState, cmd: GameCommand): GameState => {
      const r = applyCommand(s, cmd);
      assert.equal(r.ok, true, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
      assertStateInvariants(r.state);
      return r.state;
    };
    let s = createGame({
      seed: 'w6-r3-liquidation-90s',
      config: buildWave05BaselineConfig(),
      players: [
        { id: 'p1', name: 'Alice' },
        { id: 'p2', name: 'Bob' },
        { id: 'p3', name: 'Clara' },
        { id: 'p4', name: 'Devon' },
      ],
    });
    for (const tileIndex of [1, 2, 3, 5]) {
      s = runEngine(s, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(s)!, tileIndex });
    }
    const domPid = s.tiles[1]!.ownerCEO!;
    const others = ['p1', 'p2', 'p3', 'p4'].filter((id) => id !== domPid);
    // Year 1: domPid builds I1 -> 100% city revenue -> eligible for antitrust in Year 2
    s = runEngine(s, {
      type: 'submit_construction',
      playerId: domPid,
      tileIndex: 1,
      action: 'build',
      buildingType: 'I',
    });
    s = runEngine(s, { type: 'settle_year' });
    s = runEngine(s, { type: 'advance_next_year' });
    // Year 2: pass antitrust forced sale against domPid -> opens real public lot in Year 3!
    s = runEngine(s, {
      type: 'submit_covert_action',
      playerId: others[0]!,
      action: { kind: 'antitrust', defendantId: domPid },
    });
    s = runEngine(s, {
      type: 'vote_antitrust',
      playerId: others[0]!,
      defendantId: domPid,
      approve: true,
    });
    s = runEngine(s, {
      type: 'vote_antitrust',
      playerId: others[1]!,
      defendantId: domPid,
      approve: true,
    });
    s = runEngine(s, { type: 'settle_year' });
    s = runEngine(s, { type: 'advance_next_year' });
    assert.equal(s.year, 3);
    assert.equal(s.antitrustForcedLots.length, 1);
    const lot = s.antitrustForcedLots[0]!;
    const lotTile = s.tiles[lot.tileIndex]!;
    const lotBook = computeTileBookValue(lotTile, s.config);
    const lotFloorPrice = Math.floor((lotBook * lot.sharesLocked) / (2 * lotTile.totalShares));

    let now = 0;
    const store = new WebSessionStore({ nowFn: () => now });
    const imported = store.importReplay(serializeReplayBundle(createReplayBundle(s)));
    const gid = imported.gameId;
    store.togglePause(gid, 'p1'); // unpause at t=0

    assert.equal(store.getViewerPayload(gid, others[0]!).clock.stage, 'phase2_liquidation');
    assert.equal(store.getViewerPayload(gid, others[0]!).clock.remainingSeconds, 120);

    // At t=10s: two bidders bid on the open lot; both lock escrow
    now = 10_000;
    const bidLoser = store.submitPlayerCommand(gid, others[0]!, {
      type: 'submit_liquidation_bid',
      playerId: others[0]!,
      tileIndex: lot.tileIndex,
      lotId: lot.id,
      bidAmount: lotFloorPrice + 20,
    });
    assert.equal(bidLoser.ok, true);
    const bidWinner = store.submitPlayerCommand(gid, others[1]!, {
      type: 'submit_liquidation_bid',
      playerId: others[1]!,
      tileIndex: lot.tileIndex,
      lotId: lot.id,
      bidAmount: lotFloorPrice + 60,
    });
    assert.equal(bidWinner.ok, true);
    assert.equal(store.getViewerPayload(gid, others[0]!).privateState.lockedCash, lotFloorPrice + 20);

    // At t=89s: liquidation still open inside 120s Phase 2
    now = 89_000;
    assert.equal(store.getViewerPayload(gid, others[0]!).clock.stage, 'phase2_liquidation');
    assert.equal(store.getViewerPayload(gid, others[0]!).clock.remainingSeconds, 31);

    // At t=91s: 90s liquidation boundary closes automatically WITHOUT resetting the 120s Phase 2 clock!
    now = 91_000;
    const afterClose = store.getViewerPayload(gid, others[0]!);
    assert.equal(afterClose.clock.stage, 'phase2_negotiation');
    assert.equal(afterClose.clock.remainingSeconds, 29);
    // Loser's escrow is immediately released and available during the remaining 29s of negotiation!
    assert.equal(afterClose.privateState.lockedCash, 0);
    assert.equal(afterClose.publicState.tiles[lot.tileIndex]!.ownerCEO, others[1]!);

    // Late liquidation bid at t=91s is rejected
    const lateLiqBid = store.submitPlayerCommand(gid, others[2]!, {
      type: 'submit_liquidation_bid',
      playerId: others[2]!,
      tileIndex: lot.tileIndex,
      lotId: lot.id,
      bidAmount: lotFloorPrice + 100,
    });
    assert.equal(lateLiqBid.ok, false);

    // Loser can still submit a negotiation action at t=95s using their released funds!
    now = 95_000;
    const unownedTile = afterClose.publicState.tiles.find(
      (t) => t.kind === 'buildable' && t.totalShares === 0,
    )!;
    const postReleaseBid = store.submitPlayerCommand(gid, others[0]!, {
      type: 'submit_sealed_bid',
      playerId: others[0]!,
      primaryTile: unownedTile.index,
      primaryBid: Math.ceil(0.8 * unownedTile.basePrice),
    });
    assert.equal(postReleaseBid.ok, true);
  });

  it('W6-R1, W6-R2, W6-R3, W6-R4: executes real web/app.js renderer against live HTTP JSON payloads to verify __ms_bigint__ NetWorth, draft-form isolation, bot seat locking, and Replay gating', async () => {
    const appSource = readFileSync('web/app.js', 'utf8');
    const bootIdx = appSource.indexOf('// ==================== BOOT ====================');
    assert.ok(bootIdx > 0);
    const mockElements = new Map<
      string,
      {
        value: string;
        textContent: string;
        innerHTML: string;
        disabled: boolean;
        title: string;
        style: Record<string, string>;
        className: string;
        dataset: Record<string, string>;
        classList: { add: () => void; remove: () => void; toggle: () => void };
        querySelectorAll: () => unknown[];
        insertBefore: () => void;
      }
    >();
    const makeEl = () => ({
      value: '',
      textContent: '',
      innerHTML: '',
      disabled: false,
      title: '',
      style: {} as Record<string, string>,
      className: '',
      dataset: {} as Record<string, string>,
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      querySelectorAll: () => [],
      insertBefore: () => {},
    });
    const ctx: Record<string, unknown> = {
      document: {
        getElementById: (id: string) => {
          if (!mockElements.has(id)) mockElements.set(id, makeEl());
          return mockElements.get(id);
        },
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: () => makeEl(),
      },
      setInterval: () => 0,
      setTimeout: () => 0,
      Date,
      BigInt,
      Math,
      Number,
      String,
      Array,
      Object,
      Set,
      Map,
      JSON,
      encodeURIComponent,
    };
    const harness = `${appSource.slice(0, bootIdx)}
globalThis.__testExports = { appState, toBigInt, rationalToNumber, formatMoney, advanceButtonLabel, resetDraftForms, applyViewPayload, renderGameView, renderContractsTab };`;
    vm.runInNewContext(harness, ctx);

    const exports = ctx.__testExports as {
      appState: {
        tradeForm: { cashPrice: number; shareAmount: number; role: string; tileIndex: number | null; counterpartyId: string };
        contractForm: { funderContribution: number; buildingType: string; role: string; tileIndex: number | null };
        preview: unknown;
        selectedTileIndex: number;
      };
      toBigInt: (v: unknown) => bigint;
      rationalToNumber: (r: unknown) => number;
      formatMoney: (v: unknown) => string;
      advanceButtonLabel: (s: string) => string;
      resetDraftForms: () => void;
      applyViewPayload: (v: unknown) => void;
      renderContractsTab: () => void;
    };

    // Start live HTTP server and feed RAW JSON.parse(...) responses directly into web/app.js!
    const server = await startWebServer({ port: 0 });
    try {
      const createRes = await fetch(`${server.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'w6-ui-live-check',
          hotseatPrivacy: true,
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
          ],
        }),
      });
      const createJson = JSON.parse(await createRes.text()) as {
        created: { gameId: string };
        view: { publicState: { draftOrder: string[]; draftCursor: number } };
      };
      const gid = createJson.created.gameId;

      // 1. Opening Year 0 render: NetWorth MUST be $2,500 (not $0), Replay button disabled, Bot seats non-clickable!
      exports.applyViewPayload(createJson.view);
      assert.ok(
        mockElements.get('viewer-private-strip')!.innerHTML.includes('NetWorth</span><span class="v">$2,500</span>'),
        `Expected $2,500 opening NetWorth, got: ${mockElements.get('viewer-private-strip')!.innerHTML}`,
      );
      assert.equal(mockElements.get('btn-export-replay')!.disabled, true);
      const switcherHtml = mockElements.get('seat-switcher')!.innerHTML;
      assert.ok(switcherHtml.includes('aria-disabled="true"'), 'Bot seats must be non-clickable during live play');
      assert.equal(switcherHtml.includes('data-switch-viewer="p3"'), false);

      // 2. Complete Year 0 draft: check unchanged $2,500 NetWorth right after base-price draft!
      const draftTiles = [1, 2, 3, 5];
      let p1Tile = 1;
      for (const tileIndex of draftTiles) {
        const curRaw = JSON.parse(
          await (await fetch(`${server.url}/api/games/${gid}/view?viewer=p1`)).text(),
        ) as { view: { publicState: { draftOrder: string[]; draftCursor: number } } };
        const active = curRaw.view.publicState.draftOrder[curRaw.view.publicState.draftCursor]!;
        if (active === 'p3' || active === 'p4') {
          await fetch(`${server.url}/api/games/${gid}/step-bots`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ viewerId: 'p1' }),
          });
        } else {
          const pickJson = JSON.parse(
            await (
              await fetch(`${server.url}/api/games/${gid}/command`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  viewerId: active,
                  command: { type: 'year0_draft_land', playerId: active, tileIndex },
                }),
              })
            ).text(),
          ) as { view: unknown };
          if (active === 'p1') p1Tile = tileIndex;
          exports.applyViewPayload(pickJson.view);
          assert.ok(
            mockElements.get('viewer-private-strip')!.innerHTML.includes('NetWorth</span><span class="v">$2,500</span>'),
            'NetWorth must remain $2,500 immediately after base-price draft',
          );
        }
      }

      // 3. Fractional holding after partial share trade: p1 sells 1,111 shares of p1Tile ($300 Book) to p2 for $317
      // p1 cash = 2500 - 300 + 317 = $2,517; remaining Book = 300 * 8889 / 10000 = $266.67 -> NetWorth = $2,783.67!
      await fetch(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerId: 'p1',
          command: {
            type: 'propose_direct_trade',
            proposerId: 'p1',
            counterpartyId: 'p2',
            sellerId: 'p1',
            buyerId: 'p2',
            tileIndex: p1Tile,
            shareAmount: 1111,
            cashPrice: 317,
          },
        }),
      });
      const p2Before = JSON.parse(
        await (await fetch(`${server.url}/api/games/${gid}/view?viewer=p2`)).text(),
      ) as { view: { privateState: { ownDirectTradeOffers: Array<{ id: string }> } } };
      await fetch(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerId: 'p2',
          command: {
            type: 'accept_direct_trade',
            playerId: 'p2',
            offerId: p2Before.view.privateState.ownDirectTradeOffers[0]!.id,
          },
        }),
      });
      const p1AfterTrade = JSON.parse(
        await (await fetch(`${server.url}/api/games/${gid}/view?viewer=p1`)).text(),
      ) as { view: unknown };
      exports.applyViewPayload(p1AfterTrade.view);
      assert.ok(
        mockElements.get('viewer-private-strip')!.innerHTML.includes('NetWorth</span><span class="v">$2,783.67</span>'),
        `Expected fractional NetWorth $2,783.67, got: ${mockElements.get('viewer-private-strip')!.innerHTML}`,
      );

      // 4. W6-R3e label check
      assert.equal(exports.advanceButtonLabel('phase1_decrees'), 'Open Phase 2');

      // 5. W6-R2: Bob mutates unsent trade price to $317, previews, then switches to Alice -> resetDraftForms wipes $317!
      const p2After = JSON.parse(
        await (await fetch(`${server.url}/api/games/${gid}/view?viewer=p2`)).text(),
      ) as { view: unknown };
      exports.applyViewPayload(p2After.view);
      exports.appState.tradeForm.cashPrice = 317;
      exports.appState.tradeForm.shareAmount = 1000;
      exports.appState.tradeForm.role = 'buy';
      exports.appState.contractForm.funderContribution = 150;
      exports.appState.preview = { ok: true };
      mockElements.set('chat-input', { ...makeEl(), value: 'Unsent secret draft' });
      exports.renderContractsTab();
      assert.ok(mockElements.get('direct-trade-panel')!.innerHTML.includes('value="317"'));

      // Handoff to Alice clears all unsent forms before rendering Alice's desk
      exports.resetDraftForms();
      exports.applyViewPayload(p1AfterTrade.view);
      assert.equal(exports.appState.tradeForm.cashPrice, 250);
      assert.equal(exports.appState.preview, null);
      assert.equal(mockElements.get('chat-input')!.value, '');
      assert.equal(mockElements.get('direct-trade-panel')!.innerHTML.includes('value="317"'), false);
      assert.ok(mockElements.get('direct-trade-panel')!.innerHTML.includes('value="250"'));
    } finally {
      await server.close();
    }
  });

  it('W6-R2b, W6-R3i, W6-R3j, W6-R8: covers hotseat Lobby re-entry curtain, decree deadline lock, bot motion voting window, and atomic bot-command rejection over HTTP', async () => {
    // 1. W6-R8 over live HTTP: /command, /step-bots, and /advance reject restricted bot viewerId BEFORE mutating state!
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w6-r8-atomic-bot-reject',
          hotseatPrivacy: true,
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
          ],
        }),
      });
      const gid = (created.body.created as { gameId: string }).gameId;
      // Finish Year 0 draft cleanly
      for (let i = 0; i < 8; i++) {
        const v = (await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`)).body.view as {
          publicState: { phase: string; draftOrder: string[]; draftCursor: number };
        };
        if (v.publicState.phase !== 'year0_land_draft') break;
        const active = v.publicState.draftOrder[v.publicState.draftCursor]!;
        if (active === 'p3' || active === 'p4') {
          await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
            method: 'POST',
            body: JSON.stringify({ viewerId: 'p1' }),
          });
        } else {
          const freeTile = [1, 2, 3, 5, 6, 7].find(
            (idx) =>
              ((v.publicState as unknown as { tiles: Array<{ totalShares: number }> }).tiles[idx]!
                .totalShares === 0),
          )!;
          await httpJson(`${server.url}/api/games/${gid}/command`, {
            method: 'POST',
            body: JSON.stringify({
              viewerId: active,
              command: { type: 'year0_draft_land', playerId: active, tileIndex: freeTile },
            }),
          });
        }
      }

      const p1ViewBefore = (await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`)).body
        .view as { publicState: { tiles: Array<{ ownerCEO: string | null; index: number }> } };
      const botTile = p1ViewBefore.publicState.tiles.find((t) => t.ownerCEO === 'p3')!.index;
      const cmdsBefore = server.store
        .exportAndVerifyReplay(gid, { allowInProgress: true })
        .bundle.commands.slice();

      // Submitting a build for bot p3 via /command MUST fail with 403 BOT_VIEW_RESTRICTED AND leave command log untouched!
      const botBuildRes = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p3',
          command: {
            type: 'submit_construction',
            playerId: 'p3',
            tileIndex: botTile,
            action: 'build',
            buildingType: 'I',
          },
        }),
      });
      assert.equal(botBuildRes.status, 403);
      assert.equal((botBuildRes.body.error as { code: string }).code, 'BOT_VIEW_RESTRICTED');

      // Passing bot viewerId to /step-bots or /advance MUST reject with 403 BEFORE running bots or advancing!
      const badStep = await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p3' }),
      });
      assert.equal(badStep.status, 403);
      assert.equal((badStep.body.error as { code: string }).code, 'BOT_VIEW_RESTRICTED');

      const badAdvance = await httpJson(`${server.url}/api/games/${gid}/advance`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p3' }),
      });
      assert.equal(badAdvance.status, 403);
      assert.equal((badAdvance.body.error as { code: string }).code, 'BOT_VIEW_RESTRICTED');

      const cmdsAfter = server.store.exportAndVerifyReplay(gid, { allowInProgress: true }).bundle.commands;
      assert.deepEqual(cmdsAfter, cmdsBefore);

      // 2. W6-R2b: Interactive web/app.js Lobby re-entry & Hotseat Privacy Curtain verification!
      // Create a second table with hotseatPrivacy: false to also verify curtain-disabled mode works.
      const openTable = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w6-r2b-no-curtain',
          hotseatPrivacy: false,
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
          ],
        }),
      });
      const openGid = (openTable.body.created as { gameId: string }).gameId;

      const appSource = readFileSync('web/app.js', 'utf8');
      const bootIdx = appSource.indexOf('// ==================== BOOT ====================');
      const makeMockEl = () => {
        const classes = new Set<string>();
        return {
          value: '',
          textContent: '',
          innerHTML: '',
          disabled: false,
          title: '',
          style: {} as Record<string, string>,
          className: '',
          dataset: {} as Record<string, string>,
          classes,
          classList: {
            add: (c: string) => classes.add(c),
            remove: (c: string) => classes.delete(c),
            toggle: (c: string, force?: boolean) =>
              force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : force ? classes.add(c) : classes.delete(c),
            contains: (c: string) => classes.has(c),
          },
          querySelectorAll: () => [],
          insertBefore: () => {},
          appendChild: () => {},
          remove: () => {},
        };
      };
      const dom = new Map<string, ReturnType<typeof makeMockEl>>();
      const getEl = (id: string) => {
        if (!dom.has(id)) dom.set(id, makeMockEl());
        return dom.get(id)!;
      };
      // Start with game-view and privacy-curtain hidden (Lobby state)
      getEl('game-view').classList.add('hidden');
      getEl('privacy-curtain').classList.add('hidden');

      let fetchLog: string[] = [];
      const ctx: Record<string, unknown> = {
        fetch: async (url: string, opts?: RequestInit) => {
          fetchLog.push(url);
          return fetch(`${server.url}${url}`, opts);
        },
        document: {
          getElementById: getEl,
          querySelector: () => makeMockEl(),
          querySelectorAll: () => [],
          createElement: makeMockEl,
        },
        setInterval: () => 0,
        setTimeout: () => 0,
        Date,
        BigInt,
        Math,
        Number,
        String,
        Array,
        Object,
        Set,
        Map,
        JSON,
        encodeURIComponent,
      };
      vm.runInNewContext(
        `${appSource.slice(0, bootIdx)}
globalThis.__w6r2b = { appState, refreshActiveSessionsList, openSeatWithPrivacyCheck, clearPrivateDeskDom, refreshCurrentView };`,
        ctx,
      );
      const ui = ctx.__w6r2b as {
        appState: {
          gameId: string | null;
          viewerId: string | null;
          curtainPendingGameId: string | null;
          curtainPendingViewer: string | null;
          activeSessionsCache: Array<{ gameId: string; hotseatPrivacy: boolean; phase: string; seats: Array<{ id: string; name: string; kind: string }> }>;
        };
        refreshActiveSessionsList: () => Promise<void>;
        openSeatWithPrivacyCheck: (args: {
          gameId: string;
          viewerId: string;
          viewerName: string;
          hotseatPrivacy: boolean;
          phase: string;
          seatKind: string;
        }) => Promise<void>;
        clearPrivateDeskDom: () => void;
        refreshCurrentView: () => Promise<boolean>;
      };

      // Load active sessions from Lobby (includes hotseatPrivacy flag!)
      await ui.refreshActiveSessionsList();
      const privMeta = ui.appState.activeSessionsCache.find((g) => g.gameId === gid)!;
      assert.equal(privMeta.hotseatPrivacy, true);

      // Re-entering the hotseat-private table from Lobby (e.g. Bob -> Lobby -> Open Alice p1)
      // MUST cover viewport with opaque #privacy-curtain, keep #game-view hidden, and NOT fetch Alice's desk yet!
      fetchLog = [];
      await ui.openSeatWithPrivacyCheck({
        gameId: gid,
        viewerId: 'p1',
        viewerName: 'Alice',
        hotseatPrivacy: privMeta.hotseatPrivacy,
        phase: privMeta.phase,
        seatKind: 'human',
      });
      assert.equal(fetchLog.length, 0, 'Must NOT fetch Alice private desk before explicit reveal');
      assert.equal(getEl('privacy-curtain').classList.contains('hidden'), false);
      assert.equal(getEl('game-view').classList.contains('hidden'), true);
      assert.equal(getEl('viewer-private-strip').innerHTML, '');
      assert.equal(getEl('curtain-player-name').textContent, 'Pass Device to Alice (p1)');

      // Re-entering the table with hotseatPrivacy disabled opens directly after loading view
      const openMeta = ui.appState.activeSessionsCache.find((g) => g.gameId === openGid)!;
      assert.equal(openMeta.hotseatPrivacy, false);
      await ui.openSeatWithPrivacyCheck({
        gameId: openGid,
        viewerId: 'p2',
        viewerName: 'Bob',
        hotseatPrivacy: openMeta.hotseatPrivacy,
        phase: openMeta.phase,
        seatKind: 'human',
      });
      assert.equal(getEl('game-view').classList.contains('hidden'), false);
      assert.ok(getEl('viewer-private-strip').innerHTML.includes('$2,500'));
    } finally {
      await server.close();
    }

    // 3. W6-R3i: Mayor decrees rejected after phase1_decrees closes (early advance or timeout)
    const runEng = (s: GameState, cmd: GameCommand): GameState => {
      const r = applyCommand(s, cmd);
      assert.equal(r.ok, true);
      assertStateInvariants(r.state);
      return r.state;
    };
    let pol = createGame({
      seed: 'w6-r3i-decree-gate',
      config: buildWave05BaselineConfig(),
      players: [
        { id: 'p1', name: 'Alice' },
        { id: 'p2', name: 'Bob' },
        { id: 'p3', name: 'Clara' },
        { id: 'p4', name: 'Devon' },
      ],
    });
    for (const tileIndex of [1, 2, 3, 5]) {
      pol = runEng(pol, { type: 'year0_draft_land', playerId: getCurrentDraftPlayer(pol)!, tileIndex });
    }
    for (let y = 1; y <= 3; y++) {
      pol = runEng(pol, { type: 'settle_year' });
      pol = runEng(pol, { type: 'advance_next_year' });
    }
    pol = runEng(pol, { type: 'submit_election_bid', playerId: 'p3', candidateId: 'p3', campaignSpend: 400 });
    pol = runEng(pol, { type: 'resolve_election' });

    let now = 0;
    const decStore = new WebSessionStore({ nowFn: () => now });
    const decId = decStore.importReplay(serializeReplayBundle(createReplayBundle(pol))).gameId;
    decStore.togglePause(decId, 'p1');
    now = 30_000; // exact decree expiry -> enters phase2_negotiation
    assert.equal(decStore.getViewerPayload(decId, 'p3').clock.stage, 'phase2_negotiation');
    const lateSubsidy = decStore.submitPlayerCommand(decId, 'p3', {
      type: 'issue_mayor_decree',
      playerId: 'p3',
      decree: { kind: 'subsidy', targetType: 'district', target: 'Q1' },
    });
    assert.equal(lateSubsidy.ok, false);
    assert.equal(lateSubsidy.error.code, 'DECREE_WINDOW_CLOSED');
    const lateEmbezzle = decStore.submitPlayerCommand(decId, 'p3', {
      type: 'issue_mayor_decree',
      playerId: 'p3',
      decree: { kind: 'embezzlement', amount: 40 },
    });
    assert.equal(lateEmbezzle.ok, false);
    assert.equal(lateEmbezzle.error.code, 'DECREE_WINDOW_CLOSED');

    // 4. W6-R3j: Both 120s lock (zero late bot inserts) and early readiness pause on new bot motion
    let nowJ = 0;
    const jStore = new WebSessionStore({ nowFn: () => nowJ });
    const jId = jStore.createSession({
      seed: 'wave06-playtest-01',
      seats: [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
        { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'civic_politician' },
      ],
    }).gameId;
    while (jStore.getViewerPayload(jId, 'p1').publicState.phase === 'year0_land_draft') {
      const pub = jStore.getViewerPayload(jId, 'p1').publicState;
      const actor = pub.draftOrder[pub.draftCursor]!;
      if (actor === 'p3' || actor === 'p4') jStore.stepBots(jId);
      else {
        jStore.setReady(jId, actor, true);
        jStore.advanceStage(jId);
      }
    }
    // Year 1: step bots, ready humans, settle & advance to Year 2
    jStore.stepBots(jId);
    jStore.setReady(jId, 'p1', true);
    jStore.setReady(jId, 'p2', true);
    jStore.advanceStage(jId);
    jStore.setReady(jId, 'p1', true);
    jStore.setReady(jId, 'p2', true);
    jStore.advanceStage(jId);
    assert.equal(jStore.getViewerPayload(jId, 'p1').publicState.year, 2);

    // Early readiness advance in Year 2 when bots file new antitrust motions MUST halt before settle_year!
    jStore.setReady(jId, 'p1', true);
    jStore.setReady(jId, 'p2', true);
    const earlyAdv = jStore.advanceStage(jId);
    assert.equal(earlyAdv.ok, true);
    if (earlyAdv.ok) {
      assert.equal(earlyAdv.executedCommand, 'bot_public_motion_opened');
    }
    assert.equal(jStore.getViewerPayload(jId, 'p1').publicState.phase, 'phase2_negotiation');
    assert.equal(jStore.getViewerPayload(jId, 'p1').publicState.openAntitrustCases.length > 0, true);
    // Humans now have their ready flags cleared and can vote before settling
    assert.equal(jStore.getViewerPayload(jId, 'p1').seats.find((s) => s.id === 'p1')!.ready, false);
  });

  it('W6-R3k, W6-R2c, W6-R2d & center banner: clears prior Ready flags on human motions, clears outgoing bid toasts on handoff, drops stale async renders, and renders Phase 1 decree banner', async () => {
    // 1. W6-R3k: Human antitrust & no-confidence filings clear prior Ready flags without resetting 120s clock
    for (const kind of ['antitrust', 'no_confidence'] as const) {
      let now = 0;
      const store = new WebSessionStore({ nowFn: () => now });
      const seats4 = [
        { id: 'p1', name: 'Alice', kind: 'human' as const },
        { id: 'p2', name: 'Bob', kind: 'human' as const },
        { id: 'p3', name: 'Clara', kind: 'human' as const },
        { id: 'p4', name: 'Devon', kind: 'human' as const },
      ];
      const gid = store.createSession({ seed: 'wave06-playtest-01', seats: seats4 }).gameId;
      const goAll = () => {
        for (const s of seats4) store.setReady(gid, s.id, true);
        const r = store.advanceStage(gid);
        assert.equal(r.ok, true);
        return r;
      };
      while (store.getViewerPayload(gid, 'p1').clock.stage === 'year0_draft') {
        goAll();
      }
      if (kind === 'antitrust') {
        const p4Tile = store.getViewerPayload(gid, 'p4').publicState.tiles.find((t) => t.ownerCEO === 'p4')!.index;
        assert.equal(
          store.submitPlayerCommand(gid, 'p4', {
            type: 'submit_construction',
            playerId: 'p4',
            tileIndex: p4Tile,
            action: 'build',
            buildingType: 'I',
          }).ok,
          true,
        );
        goAll();
        goAll();
      } else {
        for (let i = 0; i < 6; i++) goAll();
        assert.equal(
          store.submitPlayerCommand(gid, 'p4', {
            type: 'submit_election_bid',
            playerId: 'p4',
            candidateId: 'p4',
            campaignSpend: 400,
          }).ok,
          true,
        );
        goAll(); // resolve_election -> enters phase1_decrees
        // Also check center banner label reflects phase1_decrees via nonblocking follow-up below
        assert.equal(store.getViewerPayload(gid, 'p1').clock.stage, 'phase1_decrees');
        goAll(); // open_phase2_negotiation
      }

      now += 15_000;
      for (const pid of ['p1', 'p3', 'p4']) store.setReady(gid, pid, true);
      assert.equal(
        store.submitPlayerCommand(gid, 'p2', {
          type: 'submit_covert_action',
          playerId: 'p2',
          action: kind === 'antitrust' ? { kind: 'antitrust', defendantId: 'p4' } : { kind: 'no_confidence' },
        }).ok,
        true,
      );
      // Prior ready flags must have been cleared while preserving 105s remaining
      const afterFile = store.getViewerPayload(gid, 'p1');
      assert.equal(afterFile.clock.remainingSeconds, 105);
      assert.deepEqual(
        afterFile.seats.map((s) => s.ready),
        [false, false, false, false],
      );
      assert.equal(
        store.submitPlayerCommand(
          gid,
          'p2',
          kind === 'antitrust'
            ? { type: 'vote_antitrust', playerId: 'p2', defendantId: 'p4', approve: true }
            : { type: 'vote_no_confidence', playerId: 'p2', approve: true },
        ).ok,
        true,
      );
      store.setReady(gid, 'p2', true);
      // Early advance MUST be blocked until eligible voters re-confirm!
      const blocked = store.advanceStage(gid);
      assert.equal(blocked.ok, false);
      assert.equal(blocked.error.code, 'PLAYERS_NOT_READY');
      assert.equal(store.getViewerPayload(gid, 'p1').clock.remainingSeconds, 105);
    }

    // 2. W6-R2c, W6-R2d & center banner: live HTTP + web/app.js DOM harness
    const css = readFileSync('web/styles.css', 'utf8');
    const toastZ = /\.toast-stack\s*\{[^}]*z-index:\s*(\d+)/.exec(css);
    const curtainZ = /\.modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/.exec(css);
    assert.ok(toastZ && curtainZ && Number(toastZ[1]) < Number(curtainZ[1]), 'Toast stack must sit below privacy curtain');

    const store = new WebSessionStore();
    const seats4 = [
      { id: 'p1', name: 'Alice', kind: 'human' as const },
      { id: 'p2', name: 'Bob', kind: 'human' as const },
      { id: 'p3', name: 'Clara', kind: 'human' as const },
      { id: 'p4', name: 'Devon', kind: 'human' as const },
    ];
    const gid = store.createSession({ seed: 'w6-r2cd-harness', seats: seats4, hotseatPrivacy: true }).gameId;
    for (const tileIndex of [1, 2, 3, 5]) {
      const pub = store.getViewerPayload(gid, 'p1').publicState;
      const actor = pub.draftOrder[pub.draftCursor]!;
      store.submitPlayerCommand(gid, actor, { type: 'year0_draft_land', playerId: actor, tileIndex });
    }
    const server = await startWebServer({ port: 0, store });
    try {
      const makeEl = () => {
        const classes = new Set<string>();
        const events: Record<string, (e?: unknown) => unknown> = {};
        let html = '';
        let label = '';
        const node: {
          style: Record<string, string>;
          dataset: Record<string, string>;
          value: string;
          disabled: boolean;
          title: string;
          className: string;
          children: Array<{ textContent: string }>;
          events: typeof events;
          innerHTML: string;
          textContent: string;
          classList: {
            contains: (c: string) => boolean;
            add: (c: string) => void;
            remove: (c: string) => void;
            toggle: (c: string, on?: boolean) => void;
          };
          addEventListener: (ev: string, fn: (e?: unknown) => unknown) => void;
          appendChild: (child: { textContent: string }) => void;
          replaceChildren: (...items: Array<{ textContent: string }>) => void;
          insertBefore: () => void;
          querySelectorAll: () => unknown[];
          remove: () => void;
        } = {
          style: {},
          dataset: {},
          value: '',
          disabled: false,
          title: '',
          className: '',
          children: [],
          events,
          get innerHTML() {
            return html;
          },
          set innerHTML(v: string) {
            html = v;
            this.children = [];
          },
          get textContent() {
            return label;
          },
          set textContent(v: string) {
            label = v;
            this.children = [];
          },
          classList: {
            contains: (c) => classes.has(c),
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c)),
          },
          addEventListener: (ev, fn) => {
            events[ev] = fn;
          },
          appendChild: (child) => {
            node.children.push(child);
          },
          replaceChildren: (...items) => {
            node.children = items;
          },
          insertBefore: () => {},
          querySelectorAll: () => [],
          remove: () => {},
        };
        return node;
      };
      const dom = new Map<string, ReturnType<typeof makeEl>>();
      const el = (id: string) => {
        if (!dom.has(id)) dom.set(id, makeEl());
        return dom.get(id)!;
      };
      el('setup-view').classList.add('hidden');
      el('privacy-curtain').classList.add('hidden');

      let deferred: { started: () => void; release: Promise<void> } | null = null;
      const deferNext = () => {
        let resolveStart!: () => void;
        let resolveRelease!: () => void;
        const started = new Promise<void>((r) => {
          resolveStart = r;
        });
        const release = new Promise<void>((r) => {
          resolveRelease = r;
        });
        deferred = { started: resolveStart, release };
        return { started, finish: resolveRelease };
      };

      const ctx: Record<string, unknown> = {
        document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: makeEl },
        setInterval: () => 0,
        setTimeout: () => 0,
        CSS: { escape: (s: string) => s },
        fetch: async (path: string, opts?: RequestInit) => {
          const gate = deferred;
          deferred = null;
          const res = await fetch(`${server.url}${path}`, opts);
          if (gate) {
            gate.started();
            await gate.release;
          }
          return res;
        },
        Date,
        BigInt,
        Math,
        Number,
        String,
        Array,
        Object,
        Set,
        Map,
        JSON,
        encodeURIComponent,
      };
      const src = readFileSync('web/app.js', 'utf8').split('// ==================== BOOT')[0]!;
      vm.runInNewContext(
        `${src}\nwireEvents(); globalThis.__ui = { appState, applyViewPayload, handleDeskAction, refreshCurrentView, renderBoardCenter };`,
        ctx,
      );
      const ui = ctx.__ui as {
        appState: {
          selectedTileIndex: number;
          view: { viewerId: string; clock: { stage: string }; publicState: { year: number; activeMayorId: string | null } } | null;
        };
        applyViewPayload: (v: unknown) => void;
        handleDeskAction: (btn: { dataset: Record<string, string> }) => Promise<void>;
        refreshCurrentView: () => Promise<boolean>;
        renderBoardCenter: () => void;
      };

      const initRes = await fetch(`${server.url}/api/games/${gid}/view?viewer=p1`);
      ui.applyViewPayload(((await initRes.json()) as { view: unknown }).view);

      // W6-R2c: Alice submits sealed bid on #9 -> toast appears on Alice's desk, then clears immediately on handoff to Bob!
      ui.appState.selectedTileIndex = 9;
      el('input-primary-bid').value = '490';
      el('input-backup-bid').value = '0';
      await ui.handleDeskAction({ dataset: { action: 'submit-sealed-bid' } });
      assert.ok(el('toast-stack').children.some((c) => /sealed bid on #9/i.test(c.textContent)));

      // W6-R2d (case 1): Start slow refresh for Alice, switch to Bob & reveal, then finish Alice's slow refresh
      const slowAlice = deferNext();
      const aliceRefresh = ui.refreshCurrentView();
      await slowAlice.started;
      await el('seat-switcher').events.click!({ target: { closest: () => ({ dataset: { switchViewer: 'p2' } }) } });
      assert.equal(el('toast-stack').children.length, 0, 'Outgoing sealed bid toast must clear at handoff');
      await el('btn-reveal-curtain').events.click!();
      assert.equal(ui.appState.view!.viewerId, 'p2');
      assert.equal(el('toast-stack').children.length, 0, 'Bob desk must not display Alice bid toast');
      slowAlice.finish();
      await aliceRefresh;
      assert.equal(ui.appState.view!.viewerId, 'p2', 'Stale Alice refresh must not overwrite Bob');

      // W6-R2d (case 2): Switch to Alice, click Reveal, cancel Back to Lobby while loading -> lobby stays open
      await el('seat-switcher').events.click!({ target: { closest: () => ({ dataset: { switchViewer: 'p1' } }) } });
      const slowReveal = deferNext();
      const revealing = el('btn-reveal-curtain').events.click!() as Promise<void>;
      await slowReveal.started;
      el('btn-cancel-curtain').events.click!();
      assert.equal(el('setup-view').classList.contains('hidden'), false);
      slowReveal.finish();
      await revealing;
      assert.equal(el('game-view').classList.contains('hidden'), true);
      assert.equal(el('setup-view').classList.contains('hidden'), false);

      // Nonblocking follow-up: center banner reflects phase1_decrees stage label cleanly
      const decreeView = JSON.parse(
        JSON.stringify(
          await (await fetch(`${server.url}/api/games/${gid}/view?viewer=p1`)).json(),
        ),
      ).view;
      decreeView.clock.stage = 'phase1_decrees';
      decreeView.publicState.activeMayorId = 'p4';
      ui.applyViewPayload(decreeView);
      assert.match(el('center-status-banner').innerHTML, /Phase 1 · Decrees/);
    } finally {
      await server.close();
    }
  });

  it('W6-R2e & W6-R2f: preserves Reveal desk load across repeated clicks, keeps Back-to-Lobby cancel working, and binds replay exports and downloads strictly to their source table', async () => {
    const store = new WebSessionStore();
    const seats4 = [
      { id: 'p1', name: 'Alice', kind: 'human' as const },
      { id: 'p2', name: 'Bob', kind: 'human' as const },
      { id: 'p3', name: 'Clara', kind: 'human' as const },
      { id: 'p4', name: 'Devon', kind: 'human' as const },
    ];
    const gid = store.createSession({ seed: 'w6-r2ef-regression', seats: seats4, hotseatPrivacy: true }).gameId;
    for (const tileIndex of [1, 2, 3, 5]) {
      const pub = store.getViewerPayload(gid, 'p1').publicState;
      const actor = pub.draftOrder[pub.draftCursor]!;
      store.submitPlayerCommand(gid, actor, { type: 'year0_draft_land', playerId: actor, tileIndex });
    }
    const server = await startWebServer({ port: 0, store });
    try {
      const downloads: Array<{ filename: string; href: string }> = [];
      const makeEl = (tag = 'div') => {
        const classes = new Set<string>();
        const events: Record<string, (e?: unknown) => unknown> = {};
        let html = '';
        let label = '';
        const node: {
          tag: string;
          style: Record<string, string>;
          dataset: Record<string, string>;
          value: string;
          checked: boolean;
          readOnly: boolean;
          disabled: boolean;
          title: string;
          className: string;
          href: string;
          download: string;
          children: Array<{ textContent: string }>;
          events: typeof events;
          innerHTML: string;
          textContent: string;
          classList: {
            contains: (c: string) => boolean;
            add: (c: string) => void;
            remove: (c: string) => void;
            toggle: (c: string, on?: boolean) => void;
          };
          addEventListener: (ev: string, fn: (e?: unknown) => unknown) => void;
          appendChild: (child: { textContent: string }) => void;
          replaceChildren: (...items: Array<{ textContent: string }>) => void;
          insertBefore: () => void;
          querySelectorAll: () => unknown[];
          remove: () => void;
          click: () => void;
        } = {
          tag,
          style: {},
          dataset: {},
          value: '',
          checked: true,
          readOnly: false,
          disabled: false,
          title: '',
          className: '',
          href: '',
          download: '',
          children: [],
          events,
          get innerHTML() {
            return html;
          },
          set innerHTML(v: string) {
            html = v;
            this.children = [];
          },
          get textContent() {
            return label;
          },
          set textContent(v: string) {
            label = v;
            this.children = [];
          },
          classList: {
            contains: (c) => classes.has(c),
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c)),
          },
          addEventListener: (ev, fn) => {
            events[ev] = fn;
          },
          appendChild: (child) => {
            node.children.push(child);
          },
          replaceChildren: (...items) => {
            node.children = items;
          },
          insertBefore: () => {},
          querySelectorAll: () => [],
          remove: () => {},
          click: () => {
            if (node.tag === 'a') {
              downloads.push({ filename: node.download, href: node.href });
            }
          },
        };
        return node;
      };
      const dom = new Map<string, ReturnType<typeof makeEl>>();
      const el = (id: string) => {
        if (!dom.has(id)) dom.set(id, makeEl());
        return dom.get(id)!;
      };
      el('setup-view').classList.add('hidden');
      el('privacy-curtain').classList.add('hidden');
      el('replay-modal').classList.add('hidden');

      let deferred: { started: () => void; release: Promise<void> } | null = null;
      const deferNext = () => {
        let resolveStart!: () => void;
        let resolveRelease!: () => void;
        const started = new Promise<void>((r) => {
          resolveStart = r;
        });
        const release = new Promise<void>((r) => {
          resolveRelease = r;
        });
        deferred = { started: resolveStart, release };
        return { started, finish: resolveRelease };
      };

      const ctx: Record<string, unknown> = {
        document: {
          getElementById: el,
          querySelector: el,
          querySelectorAll: () => [],
          createElement: (tag: string) => makeEl(tag),
        },
        Blob,
        URL: {
          createObjectURL: () => 'blob:mock-replay',
          revokeObjectURL: () => {},
        },
        setInterval: () => 0,
        setTimeout: () => 0,
        CSS: { escape: (s: string) => s },
        fetch: async (path: string, opts?: RequestInit) => {
          const gate = deferred;
          deferred = null;
          const res = await fetch(`${server.url}${path}`, opts);
          if (gate) {
            gate.started();
            await gate.release;
          }
          return res;
        },
        Date,
        BigInt,
        Math,
        Number,
        String,
        Array,
        Object,
        Set,
        Map,
        JSON,
        encodeURIComponent,
      };
      const src = readFileSync('web/app.js', 'utf8').split('// ==================== BOOT')[0]!;
      vm.runInNewContext(
        `${src}\nwireEvents(); globalThis.__ui = { appState, applyViewPayload, openSeatWithPrivacyCheck, refreshCurrentView };`,
        ctx,
      );
      const ui = ctx.__ui as {
        appState: {
          gameId: string | null;
          viewerId: string | null;
          navigationEpoch: number;
          revealInFlight: boolean;
          replayExportGameId: string | null;
          view: { viewerId: string; publicState: { year: number; phase: string } } | null;
        };
        applyViewPayload: (v: unknown) => void;
        openSeatWithPrivacyCheck: (opts: {
          gameId: string;
          viewerId: string;
          viewerName: string;
          hotseatPrivacy: boolean;
          phase: string;
          seatKind: string;
        }) => Promise<void>;
        refreshCurrentView: () => Promise<boolean>;
      };

      const initRes = await fetch(`${server.url}/api/games/${gid}/view?viewer=p1`);
      ui.applyViewPayload(((await initRes.json()) as { view: unknown }).view);

      // 1. W6-R2e: Repeated Reveal clicks during one deferred desk load keep the curtain up and open Bob's usable desk
      await el('seat-switcher').events.click!({ target: { closest: () => ({ dataset: { switchViewer: 'p2' } }) } });
      assert.equal(el('privacy-curtain').classList.contains('hidden'), false);
      const revealGate = deferNext();
      const firstReveal = el('btn-reveal-curtain').events.click!() as Promise<void>;
      await revealGate.started;
      const epochDuringLoad = ui.appState.navigationEpoch;
      assert.equal(ui.appState.revealInFlight, true);
      assert.equal(el('btn-reveal-curtain').disabled, true);
      // Second and third clicks while load is pending must be ignored without bumping epoch or hiding the curtain
      await el('btn-reveal-curtain').events.click!();
      await el('btn-reveal-curtain').events.click!();
      assert.equal(ui.appState.navigationEpoch, epochDuringLoad);
      assert.equal(el('privacy-curtain').classList.contains('hidden'), false);
      revealGate.finish();
      await firstReveal;
      assert.equal(el('privacy-curtain').classList.contains('hidden'), true);
      assert.equal(el('game-view').classList.contains('hidden'), false);
      assert.equal(ui.appState.revealInFlight, false);
      assert.equal(el('btn-reveal-curtain').disabled, false);
      assert.equal(ui.appState.view?.viewerId, 'p2');
      assert.ok(el('viewer-private-strip').innerHTML.length > 0);
      await el('btn-toggle-ready').events.click!();
      assert.equal(store.getViewerPayload(gid, 'p2').seats.find((s) => s.id === 'p2')?.ready, true);

      // 2. W6-R2e + W6-R2d: Back to Lobby during an in-flight Reveal still cancels cleanly and re-enables future Reveals
      await el('seat-switcher').events.click!({ target: { closest: () => ({ dataset: { switchViewer: 'p1' } }) } });
      const cancelGate = deferNext();
      const cancelledReveal = el('btn-reveal-curtain').events.click!() as Promise<void>;
      await cancelGate.started;
      el('btn-cancel-curtain').events.click!();
      assert.equal(el('setup-view').classList.contains('hidden'), false);
      assert.equal(el('privacy-curtain').classList.contains('hidden'), true);
      assert.equal(ui.appState.revealInFlight, false);
      assert.equal(el('btn-reveal-curtain').disabled, false);
      cancelGate.finish();
      await cancelledReveal;
      assert.equal(el('game-view').classList.contains('hidden'), true);
      assert.equal(el('setup-view').classList.contains('hidden'), false);
      // Re-entering Alice after cancelling works normally
      await ui.openSeatWithPrivacyCheck({
        gameId: gid,
        viewerId: 'p1',
        viewerName: 'Alice',
        hotseatPrivacy: true,
        phase: 'phase2_negotiation',
        seatKind: 'human',
      });
      await el('btn-reveal-curtain').events.click!();
      assert.equal(ui.appState.view?.viewerId, 'p1');

      // 3. W6-R2f: Complete Year 12 on game-0001, verify export modal + download filename, then ensure delayed export
      //    from game-0001 is discarded after starting game-0002
      for (let i = 0; i < 80 && store.getViewerPayload(gid, 'p1').clock.stage !== 'game_over'; i++) {
        for (const s of seats4) store.setReady(gid, s.id, true);
        const adv = store.advanceStage(gid);
        assert.equal(adv.ok, true);
      }
      await ui.refreshCurrentView();
      assert.equal(ui.appState.view?.publicState.phase, 'game_over');
      assert.equal(el('btn-export-replay').disabled, false);

      const verifiedExport = store.exportAndVerifyReplay(gid);
      assert.equal(verifiedExport.verified, true);
      await el('btn-export-replay').events.click!();
      assert.equal(el('replay-modal').classList.contains('hidden'), false);
      assert.equal(el('replay-modal-title').textContent, `Verified Replay · ${gid}`);
      assert.equal(el('replay-json-textarea').value, verifiedExport.bundleJson);
      assert.equal(ui.appState.replayExportGameId, gid);

      // Download filename must bind strictly to the source table ID
      el('btn-download-replay').events.click!();
      assert.equal(downloads.length, 1);
      assert.equal(downloads[0]!.filename, `${gid}-replay.json`);

      el('btn-close-replay-modal').events.click!();
      assert.equal(el('replay-modal').classList.contains('hidden'), true);
      assert.equal(ui.appState.replayExportGameId, null);

      // Start delayed export on game-0001, return to lobby, create game-0002, then release stale export
      const exportGate = deferNext();
      const staleExport = el('btn-export-replay').events.click!() as Promise<void>;
      await exportGate.started;
      el('btn-back-lobby').events.click!();
      el('setup-seed').value = 'w6-r2f-second-table';
      el('setup-credit-mode').value = 'both_ends';
      el('setup-antitrust-basis').value = 'post_fee';
      for (const id of ['setup-hotseat-privacy', 'setup-antitrust-hubs', 'setup-insurance-enabled', 'setup-politics-enabled']) {
        el(id).checked = true;
      }
      await el('btn-create-game').events.click!();
      const secondGameId = ui.appState.gameId;
      assert.ok(secondGameId && secondGameId !== gid);
      assert.equal(ui.appState.view?.publicState.year, 0);

      exportGate.finish();
      await staleExport;
      assert.equal(ui.appState.gameId, secondGameId);
      assert.equal(el('replay-modal').classList.contains('hidden'), true, 'Stale export must not open modal on new table');
      assert.equal(ui.appState.replayExportGameId, null);
      assert.equal(el('replay-modal-title').textContent.includes(secondGameId!), false);
    } finally {
      await server.close();
    }
  });
});
