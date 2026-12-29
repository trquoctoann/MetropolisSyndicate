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
  serializeExactJson,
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

  it('Wave 07G: runs full Wave 07 Year 0 Role/Objective UI, P2P loans, disconnect/Adaptive-takeover/reconnect over HTTP, and verifies AC16 privacy & replay', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      // 1) Create a Wave 07 table with ALL modules enabled (roles, objectives, events, politics, insurance)
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w07g-web-e2e',
          hotseatPrivacy: true,
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'industrialist' },
          ],
          modules: {
            rolesEnabled: true,
            objectivesEnabled: true,
            eventsEnabled: true,
            politicsEnabled: true,
            insuranceEnabled: true,
          },
        }),
      });
      assert.equal(created.status, 201);
      const gid = (created.body.created as { gameId: string }).gameId;

      // Step through Year 0 Land Draft (humans pick Q1 plots, bots step via /step-bots)
      const draftTiles = [1, 2, 3, 5];
      let dIdx = 0;
      for (let guard = 0; guard < 12; guard++) {
        const cur = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`);
        const pub = (cur.body.view as { publicState: { phase: string; draftOrder: string[]; draftCursor: number } }).publicState;
        if (pub.phase !== 'year0_land_draft') break;
        const active = pub.draftOrder[pub.draftCursor]!;
        if (active === 'p1' || active === 'p2') {
          const r = await httpJson(`${server.url}/api/games/${gid}/command`, {
            method: 'POST',
            body: JSON.stringify({
              viewerId: active,
              command: { type: 'year0_draft_land', playerId: active, tileIndex: draftTiles[dIdx++]! },
            }),
          });
          assert.equal(r.status, 200);
        } else {
          const r = await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
            method: 'POST',
            body: JSON.stringify({ viewerId: 'p1' }),
          });
          assert.equal(r.status, 200);
        }
      }

      // 2) Reverse-order Role Draft (stage === 'year0_role_draft', 15s clock)
      for (let guard = 0; guard < 12; guard++) {
        const cur = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`);
        const view = cur.body.view as {
          clock: { stage: string; totalDurationSeconds: number };
          publicState: { phase: string; roleDraftOrder: string[]; roleDraftCursor: number; availableRoles: string[] };
        };
        if (view.publicState.phase !== 'year0_role_draft') break;
        assert.equal(view.clock.stage, 'year0_role_draft');
        assert.equal(view.clock.totalDurationSeconds, 15);
        const active = view.publicState.roleDraftOrder[view.publicState.roleDraftCursor]!;
        if (active === 'p1' || active === 'p2') {
          const r = await httpJson(`${server.url}/api/games/${gid}/command`, {
            method: 'POST',
            body: JSON.stringify({
              viewerId: active,
              command: { type: 'year0_select_role', playerId: active, role: view.publicState.availableRoles[0]! },
            }),
          });
          assert.equal(r.status, 200);
        } else {
          await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
            method: 'POST',
            body: JSON.stringify({ viewerId: 'p1' }),
          });
        }
      }

      // 3) Private 2-of-12 Secret Objective Selection (stage === 'year0_objective_draft', 20s clock)
      const objView1 = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`);
      const objView2 = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p2`);
      const p1ObjView = objView1.body.view as {
        clock: { stage: string; totalDurationSeconds: number };
        privateState: { objectiveCandidates: string[] };
      };
      const p2ObjView = objView2.body.view as {
        privateState: { objectiveCandidates: string[] };
      };
      assert.equal(p1ObjView.clock.stage, 'year0_objective_draft');
      assert.equal(p1ObjView.clock.totalDurationSeconds, 20);
      assert.equal(p1ObjView.privateState.objectiveCandidates.length, 2);
      assert.equal(p2ObjView.privateState.objectiveCandidates.length, 2);
      // AC16: p1's dealt objective cards never appear in p2's HTTP payload!
      const p2Raw = serializeExactJson(objView2.body);
      for (const c of p1ObjView.privateState.objectiveCandidates) {
        assert.equal(p2Raw.includes(c), false, `p1 candidate ${c} must not leak to p2`);
      }

      // Bots and humans pick objectives -> transitions cleanly into Year 1!
      await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: {
            type: 'year0_select_objective',
            playerId: 'p1',
            objective: p1ObjView.privateState.objectiveCandidates[0]!,
          },
        }),
      });
      const doneObj = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: {
            type: 'year0_select_objective',
            playerId: 'p2',
            objective: p2ObjView.privateState.objectiveCandidates[0]!,
          },
        }),
      });
      assert.equal(doneObj.status, 200);
      const y1View = doneObj.body.view as {
        publicState: {
          year: number;
          phase: string;
          tiles: Array<{ index: number; ownerCEO: string | null }>;
        };
      };
      assert.equal(y1View.publicState.year, 1);
      assert.equal(y1View.publicState.phase, 'phase2_negotiation');

      // 4) Propose & accept bilateral P2P loan with collateral over HTTP
      const p2Tile = y1View.publicState.tiles.find((t) => t.ownerCEO === 'p2')!.index;
      const p2pProp = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p1',
          command: {
            type: 'propose_p2p_loan',
            proposerId: 'p1',
            counterpartyId: 'p2',
            lenderId: 'p1',
            borrowerId: 'p2',
            principal: 300,
            annualInterestRatePct: 10,
            maturityYear: 4,
            pledgedCollateral: [{ tileIndex: p2Tile, shareAmount: 2500 }],
          },
        }),
      });
      assert.equal(p2pProp.status, 200);
      const p2Desk = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p2`);
      const p2pOfferId = (
        p2Desk.body.view as { privateState: { ownP2PLoanOffers: Array<{ id: string }> } }
      ).privateState.ownP2PLoanOffers[0]!.id;
      const p2pAccept = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'accept_p2p_loan', playerId: 'p2', offerId: p2pOfferId },
        }),
      });
      assert.equal(p2pAccept.status, 200);

      // 5) Wave 07F Disconnection -> absent >2 years -> Adaptive takeover -> Reconnect over HTTP!
      const dcRes = await httpJson(`${server.url}/api/games/${gid}/connection`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1', playerId: 'p2', action: 'disconnect' }),
      });
      assert.equal(dcRes.status, 200);
      // Disconnected p2 cannot submit manual commands!
      const blocked = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'bank_borrow', playerId: 'p2', amount: 100 },
        }),
      });
      assert.equal(blocked.status, 400);
      assert.equal((blocked.body.error as { code: string }).code, 'PLAYER_DISCONNECTED');

      // Only connected human p1 needs Ready to advance Years 1, 2, 3 -> entering Year 4 triggers Adaptive takeover for p2!
      for (let yr = 1; yr <= 3; yr++) {
        const rdy = await httpJson(`${server.url}/api/games/${gid}/ready`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: 'p1', ready: true }),
        });
        assert.equal(rdy.body.allHumansReady, true, 'Disconnected human must not stall allHumansReady');
        let adv = await httpJson(`${server.url}/api/games/${gid}/advance`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: 'p1' }),
        });
        assert.equal(adv.status, 200);
        // If a bot opened a public motion, re-ready p1 and settle.
        if (adv.body.executedCommand === 'bot_public_motion_opened') {
          await httpJson(`${server.url}/api/games/${gid}/ready`, {
            method: 'POST',
            body: JSON.stringify({ viewerId: 'p1', ready: true }),
          });
          adv = await httpJson(`${server.url}/api/games/${gid}/advance`, {
            method: 'POST',
            body: JSON.stringify({ viewerId: 'p1' }),
          });
          assert.equal(adv.status, 200);
        }
        // Advance to next year (phase3_complete -> next year)
        await httpJson(`${server.url}/api/games/${gid}/ready`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: 'p1', ready: true }),
        });
        const nextYr = await httpJson(`${server.url}/api/games/${gid}/advance`, {
          method: 'POST',
          body: JSON.stringify({ viewerId: 'p1' }),
        });
        assert.equal(nextYr.status, 200);
      }

      const y4View = await httpJson(`${server.url}/api/games/${gid}/view?viewer=p1`);
      const p2PubY4 = (
        y4View.body.view as {
          publicState: {
            year: number;
            publicPlayers: Record<string, { connectionStatus: string; consecutiveAbsentYears: number }>;
          };
        }
      ).publicState.publicPlayers.p2!;
      assert.equal(p2PubY4.connectionStatus, 'adaptive_takeover');
      assert.equal(p2PubY4.consecutiveAbsentYears, 3);

      // While in Adaptive takeover, manual commands from p2 are blocked to prevent duplicates; step-bots runs Adaptive!
      const blockedTakeover = await httpJson(`${server.url}/api/games/${gid}/command`, {
        method: 'POST',
        body: JSON.stringify({
          viewerId: 'p2',
          command: { type: 'bank_borrow', playerId: 'p2', amount: 100 },
        }),
      });
      assert.equal(blockedTakeover.status, 400);
      assert.equal((blockedTakeover.body.error as { code: string }).code, 'ADAPTIVE_TAKEOVER_ACTIVE');

      const step1 = await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(step1.status, 200);
      const step2 = await httpJson(`${server.url}/api/games/${gid}/step-bots`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(step2.body.actionsExecuted, 0, 'Repeated step-bots must never duplicate Adaptive actions');

      // Reconnect restores human control cleanly!
      const rcRes = await httpJson(`${server.url}/api/games/${gid}/connection`, {
        method: 'POST',
        body: JSON.stringify({ viewerId: 'p1', playerId: 'p2', action: 'reconnect' }),
      });
      assert.equal(rcRes.status, 200);
      const p2PubAfter = (
        rcRes.body.view as {
          publicState: {
            publicPlayers: Record<string, { connectionStatus: string; consecutiveAbsentYears: number }>;
          };
        }
      ).publicState.publicPlayers.p2!;
      assert.equal(p2PubAfter.connectionStatus, 'connected');
      assert.equal(p2PubAfter.consecutiveAbsentYears, 0);
    } finally {
      await server.close();
    }
  });

  it('W7-R5, W7-R7 & W7-R8 regression: live HTTP client verifies CEO privacy, Year 0 card scrub, effective build quotes, P2P share cap lifecycle, full offer disclosure, and validated pledge/wager submission', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      // Create a 4-human table with Roles + Objectives + Events enabled and hotseatPrivacy=true.
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w7-r2-ui-regression',
          hotseatPrivacy: true,
          modules: { rolesEnabled: true, objectivesEnabled: true, eventsEnabled: true },
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
        }),
      });
      assert.equal(created.status, 201);
      const gid = (created.body.created as { gameId: string }).gameId;

      const api = async (path: string, body?: unknown) => {
        const res = await httpJson(`${server.url}/api/games/${gid}${path}`, {
          ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        });
        if (res.status !== 200) {
          assert.fail(`HTTP ${res.status} on ${path}: ${JSON.stringify(res.body.error ?? res.body)}`);
        }
        return res.body.view as Record<string, unknown>;
      };

      // Finish land draft and role draft (p1=builder, p2=banker, p3=media_mogul, p4=infrastructure_king).
      let pub = (await api('/view?viewer=p1')).publicState as {
        draftOrder: string[];
        draftCursor: number;
        roleDraftOrder: string[];
        phase: string;
        tiles: Array<{ index: number; ownerCEO: string | null }>;
      };
      for (const tileIndex of [1, 2, 5, 6]) {
        const actor = pub.draftOrder[pub.draftCursor]!;
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_draft_land', playerId: actor, tileIndex },
          })
        ).publicState as typeof pub;
      }
      const roles: Record<string, string> = {
        p1: 'builder',
        p2: 'banker',
        p3: 'media_mogul',
        p4: 'infrastructure_king',
      };
      for (const actor of pub.roleDraftOrder) {
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_select_role', playerId: actor, role: roles[actor] },
          })
        ).publicState as typeof pub;
      }
      assert.equal(pub.phase, 'year0_objective_draft');

      // Harness executing the real web/app.js against the real loopback HTTP server!
      const appSource = readFileSync('web/app.js', 'utf8');
      const bootIdx = appSource.indexOf('// ==================== BOOT ====================');
      const createClientHarness = () => {
        const nodes = new Map<string, Record<string, unknown>>();
        const makeEl = () => {
          const classes = new Set<string>();
          return {
            value: '',
            checked: false,
            textContent: '',
            innerHTML: '',
            disabled: false,
            style: {} as Record<string, string>,
            dataset: {} as Record<string, string>,
            classList: {
              add: (c: string) => classes.add(c),
              remove: (c: string) => classes.delete(c),
              toggle: (c: string, f?: boolean) =>
                f === undefined
                  ? classes.has(c)
                    ? classes.delete(c)
                    : classes.add(c)
                  : f
                    ? classes.add(c)
                    : classes.delete(c),
              contains: (c: string) => classes.has(c),
            },
            querySelectorAll: () => [],
            addEventListener: () => {},
            insertBefore: () => {},
            appendChild: () => {},
            remove: () => {},
            replaceChildren: () => {},
          };
        };
        const getEl = (id: string) => {
          if (!nodes.has(id)) nodes.set(id, makeEl());
          return nodes.get(id)!;
        };
        const sentCommands: Array<Record<string, unknown>> = [];
        const ctx: Record<string, unknown> = {
          fetch: async (url: string, opts?: RequestInit) => {
            if (url.endsWith('/command') && opts?.body) {
              sentCommands.push(JSON.parse(String(opts.body)).command);
            }
            return fetch(`${server.url}${url}`, opts);
          },
          document: {
            getElementById: getEl,
            querySelector: () => makeEl(),
            querySelectorAll: () => [],
            createElement: makeEl,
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
          JSON,
          Map,
          Set,
          encodeURIComponent,
        };
        vm.runInNewContext(
          `${appSource.slice(0, bootIdx)}
           globalThis.__exports = {
             appState,
             applyViewPayload,
             renderTileTab,
             renderContractsTab,
             openSeatWithPrivacyCheck,
             clearPrivateDeskDom,
             handleDeskAction,
             computeEffectiveBuildCost,
             computeTileBook,
             getUnrestrictedShares,
           };`,
          ctx,
        );
        return {
          exports: ctx.__exports as {
            appState: Record<string, unknown>;
            applyViewPayload: (v: unknown) => void;
            renderTileTab: () => void;
            renderContractsTab: () => void;
            openSeatWithPrivacyCheck: (opts: unknown) => Promise<void>;
            clearPrivateDeskDom: () => void;
            handleDeskAction: (btn: unknown) => Promise<void>;
            computeEffectiveBuildCost: (p: unknown, list: number, bt: string, actor: string) => number;
            computeTileBook: (tile: unknown, cfg: unknown) => number;
            getUnrestrictedShares: (p: unknown, idx: number, pid: string, pr: unknown) => number;
          },
          el: getEl,
          sentCommands,
        };
      };

      // 1) W7-R5b: Year 0 objective cards render in tile-actions-card and are completely scrubbed on handoff & clear!
      const hObj = createClientHarness();
      const p1ObjView = await api('/view?viewer=p1');
      hObj.exports.appState.gameId = gid;
      hObj.exports.appState.viewerId = 'p1';
      hObj.exports.applyViewPayload(p1ObjView);
      const p1Cards = (p1ObjView.privateState as { objectiveCandidates: string[] }).objectiveCandidates;
      assert.equal(p1Cards.length, 2);
      for (const cid of p1Cards) {
        assert.ok(String(hObj.el('tile-actions-card').innerHTML).includes(cid));
      }
      await hObj.exports.openSeatWithPrivacyCheck({
        gameId: gid,
        viewerId: 'p2',
        viewerName: 'Bob',
        hotseatPrivacy: true,
        phase: 'year0_objective_draft',
        seatKind: 'human',
      });
      assert.equal(hObj.el('tile-actions-card').innerHTML, '');
      assert.equal(hObj.el('role-objective-panel').innerHTML, '');

      // Complete objective draft for all 4 seats -> enters Year 1 Phase 2!
      for (const pid of ['p1', 'p2', 'p3', 'p4']) {
        await api('/command', {
          viewerId: pid,
          command: { type: 'year0_select_objective_timeout', playerId: pid },
        });
      }
      const p1Y1View = await api('/view?viewer=p1');
      const p1Y1Pub = p1Y1View.publicState as {
        year: number;
        activeEvent: string | null;
        tiles: Array<{ index: number; ownerCEO: string | null }>;
      };
      const p1Tile = p1Y1Pub.tiles.find((t) => t.ownerCEO === 'p1')!.index;
      const p2Tile = p1Y1Pub.tiles.find((t) => t.ownerCEO === 'p2')!.index;

      // 2) W7-R7a: Effective construction quotes match engine across Builder (-20%), Materials Spike (+20%), Green Subsidy (-30%),
      //    both negotiating directions, builds & upgrades, while Book remains strictly list-priced!
      const hQuote = createClientHarness();
      const effCost = hQuote.exports.computeEffectiveBuildCost as (
        p: unknown,
        list: number,
        bt: string,
        actor: string,
      ) => number;
      // Builder (p1) + no event: I1 ($150) -> $120; R1 ($200) -> $160
      assert.equal(
        effCost({ ...p1Y1Pub, activeEvent: null }, 150, 'I', 'p1'),
        120,
      );
      // Builder (p1) + Materials Price Spike (+20%): 150 * 0.8 * 1.2 = $144
      assert.equal(
        effCost({ ...p1Y1Pub, activeEvent: 'materials_price_spike' }, 150, 'I', 'p1'),
        144,
      );
      // Non-builder (p2) + Materials Price Spike (+20%): 150 * 1.2 = $180
      assert.equal(
        effCost({ ...p1Y1Pub, activeEvent: 'materials_price_spike' }, 150, 'I', 'p2'),
        180,
      );
      // Builder (p1) + Green Construction Subsidy (-30% on P/R): P1 ($150) -> ceil(150 * 0.8 * 0.7) = $84; I1 unaffected ($120)
      assert.equal(
        effCost({ ...p1Y1Pub, activeEvent: 'green_construction_subsidy' }, 150, 'P', 'p1'),
        84,
      );
      assert.equal(
        effCost({ ...p1Y1Pub, activeEvent: 'green_construction_subsidy' }, 150, 'I', 'p1'),
        120,
      );
      // Check rendered desk panel for p1 (Builder) and p2 (Funder proposing to Builder p1):
      const expectedP1I1 = effCost(p1Y1Pub, 150, 'I', 'p1');
      hQuote.exports.appState.gameId = gid;
      hQuote.exports.appState.viewerId = 'p1';
      hQuote.exports.appState.selectedTileIndex = p1Tile;
      Object.assign(hQuote.exports.appState.contractForm as Record<string, unknown>, {
        counterpartyId: 'p2',
        role: 'builder',
        tileIndex: p1Tile,
        buildingType: 'I',
        funderContribution: 100,
      });
      hQuote.exports.applyViewPayload(p1Y1View);
      const tileActionsHtml = String(hQuote.el('tile-actions-card').innerHTML);
      assert.ok(tileActionsHtml.includes(`$${expectedP1I1}`), 'Ordinary build dropdown reflects effective discounted cost');
      const condPanelHtml = String(hQuote.el('conditional-contract-panel').innerHTML);
      assert.ok(condPanelHtml.includes(`$${expectedP1I1}`), 'Builder direction quotes effective cost');
      assert.ok(
        condPanelHtml.includes(`$${Math.max(0, expectedP1I1 - 100)}`),
        'Builder direction quotes exact builder shortfall',
      );
      // Switch to p2 as Funder ("I Fund / They Build" targeting Builder p1): must ALSO quote p1's effective cost!
      const p2Y1View = await api('/view?viewer=p2');
      hQuote.exports.appState.viewerId = 'p2';
      Object.assign(hQuote.exports.appState.contractForm as Record<string, unknown>, {
        counterpartyId: 'p1',
        role: 'funder',
        tileIndex: p1Tile,
        buildingType: 'I',
        funderContribution: 100,
      });
      hQuote.exports.applyViewPayload(p2Y1View);
      assert.ok(
        String(hQuote.el('conditional-contract-panel').innerHTML).includes(`$${expectedP1I1}`),
        'Funder direction quotes counterparty Builder effective cost',
      );

      // 3) W7-R7b: P2P pledge reduces borrower's direct-trade max share cap to 7,500, hides from rivals, and restores to 10,000 on full repayment!
      const p2pProp = await api('/command', {
        viewerId: 'p2',
        command: {
          type: 'propose_p2p_loan',
          proposerId: 'p2',
          counterpartyId: 'p1',
          lenderId: 'p2',
          borrowerId: 'p1',
          principal: 200,
          annualInterestRatePct: 10,
          maturityYear: 4,
          pledgedCollateral: [{ tileIndex: p1Tile, shareAmount: 2500 }],
        },
      });
      const p2pOfferId = (p2pProp.privateState as { ownP2PLoanOffers: Array<{ id: string }> })
        .ownP2PLoanOffers[0]!.id;
      const p1PledgedView = await api('/command', {
        viewerId: 'p1',
        command: { type: 'accept_p2p_loan', playerId: 'p1', offerId: p2pOfferId },
      });
      const p1LoanId = (p1PledgedView.privateState as { ownP2PLoans: Array<{ id: string }> })
        .ownP2PLoans[0]!.id;

      const hShare = createClientHarness();
      hShare.exports.appState.gameId = gid;
      hShare.exports.appState.viewerId = 'p1';
      hShare.exports.applyViewPayload(p1PledgedView);
      const tradeHtmlPledged = String(hShare.el('direct-trade-panel').innerHTML);
      assert.equal(tradeHtmlPledged.match(/id="trade-shares"[^>]*max="(\d+)"/)?.[1], '7500');

      // Third party p3 must NOT see p1's private P2P pledge deducted on p1's tile!
      const p3ViewDuringPledge = await api('/view?viewer=p3');
      const getUnres = hShare.exports.getUnrestrictedShares as (
        p: unknown,
        idx: number,
        pid: string,
        pr: unknown,
      ) => number;
      assert.equal(
        getUnres(p3ViewDuringPledge.publicState, p1Tile, 'p1', p3ViewDuringPledge.privateState),
        10000,
        'Rival desk must not see borrower private P2P collateral lock',
      );

      // Repay P2P loan in full -> max trade shares immediately restores to 10,000!
      const p1RepaidView = await api('/command', {
        viewerId: 'p1',
        command: { type: 'repay_p2p_loan', playerId: 'p1', loanId: p1LoanId, amount: 200 },
      });
      hShare.exports.applyViewPayload(p1RepaidView);
      const tradeHtmlRepaid = String(hShare.el('direct-trade-panel').innerHTML);
      assert.equal(tradeHtmlRepaid.match(/id="trade-shares"[^>]*max="(\d+)"/)?.[1], '10000');

      // 4) W7-R5a & W7-R8: Incoming offer cards display all binding terms; live client submits validated pledge subtype
      //    and rejects unsupported/incomplete subtypes without dispatching a fallback command!
      await api('/command', {
        viewerId: 'p1',
        command: {
          type: 'propose_ceo_delegation',
          proposerId: 'p1',
          counterpartyId: 'p2',
          ownerId: 'p1',
          hiredCeo: 'p2',
          tileIndex: p1Tile,
          expiresYear: 2,
          fixedSalary: 47,
          profitSharePct: 15,
          bonusThresholdP: 121,
          bonusAmount: 27,
          spendLimit: 150,
          salaryPaidOnLoss: true,
        },
      });
      const p2DelView = await api('/view?viewer=p2');
      const hOffer = createClientHarness();
      hOffer.exports.appState.gameId = gid;
      hOffer.exports.appState.viewerId = 'p2';
      hOffer.exports.applyViewPayload(p2DelView);
      const advHtml = String(hOffer.el('advanced-contracts-panel').innerHTML);
      assert.ok(advHtml.includes('$47') && advHtml.includes('$27') && advHtml.includes('$121'));
      assert.ok(advHtml.includes('Guaranteed on loss'), 'Incoming delegation card discloses salaryPaidOnLoss');
      assert.ok(advHtml.includes('$150'), 'Incoming delegation card discloses spendLimit');

      // Live client submits a validated vote_no_confidence pledge via handleDeskAction and p2 accepts it!
      const hLive = createClientHarness();
      const p1Fresh = await api('/view?viewer=p1');
      hLive.exports.appState.gameId = gid;
      hLive.exports.appState.viewerId = 'p1';
      hLive.exports.applyViewPayload(p1Fresh);

      // First try an unsupported pledge subtype -> MUST NOT dispatch any command!
      hLive.el('misc-kind').value = 'political_pledge';
      hLive.el('misc-counterparty').value = 'p2';
      hLive.el('misc-year').value = '4';
      hLive.el('misc-param-a').value = '25';
      hLive.el('misc-param-b').value = '80';
      hLive.el('misc-param-c').value = 'bogus_commitment';
      await hLive.exports.handleDeskAction({ dataset: { action: 'propose-misc-contract' } });
      assert.equal(hLive.sentCommands.length, 0, 'Unsupported pledge subtype must not send any command');

      // Try an incomplete wager subtype (tile_profit_gte missing target tile) -> MUST NOT dispatch!
      hLive.el('misc-kind').value = 'wager';
      hLive.el('misc-param-a').value = '100';
      hLive.el('misc-param-b').value = '200';
      hLive.el('misc-param-c').value = 'tile_profit_gte';
      hLive.el('misc-target').value = '';
      await hLive.exports.handleDeskAction({ dataset: { action: 'propose-misc-contract' } });
      assert.equal(hLive.sentCommands.length, 0, 'Incomplete wager condition must not send any command');

      // Now submit valid vote_no_confidence pledge through the live client!
      hLive.el('misc-kind').value = 'political_pledge';
      hLive.el('misc-counterparty').value = 'p2';
      hLive.el('misc-year').value = '4';
      hLive.el('misc-param-a').value = '25';
      hLive.el('misc-param-b').value = '80';
      hLive.el('misc-param-c').value = 'vote_no_confidence';
      hLive.el('misc-direction').value = 'true';
      await hLive.exports.handleDeskAction({ dataset: { action: 'propose-misc-contract' } });
      assert.equal(hLive.sentCommands.length, 1);
      assert.deepEqual(hLive.sentCommands[0]!.commitment, {
        kind: 'vote_no_confidence',
        approve: true,
      });

      // Verify p2 sees the exact vote_no_confidence terms and accepts it through live handleDeskAction!
      const p2PledgeView = await api('/view?viewer=p2');
      const incomingPledge = (
        p2PledgeView.privateState as { ownPoliticalPledgeOffers: Array<{ id: string }> }
      ).ownPoliticalPledgeOffers[0]!;
      const hAccept = createClientHarness();
      hAccept.exports.appState.gameId = gid;
      hAccept.exports.appState.viewerId = 'p2';
      hAccept.exports.applyViewPayload(p2PledgeView);
      const p2AdvHtml = String(hAccept.el('advanced-contracts-panel').innerHTML);
      assert.ok(
        p2AdvHtml.includes('no-confidence') && p2AdvHtml.includes('$80') && p2AdvHtml.includes('$25'),
        'Incoming political pledge card discloses exact commitment, consideration, and breach penalty',
      );
      await hAccept.exports.handleDeskAction({
        dataset: { action: 'accept-pledge', offerId: incomingPledge.id },
      });
      const p2AfterAccept = await api('/view?viewer=p2');
      assert.equal(
        (p2AfterAccept.privateState as { ownPoliticalPledges: Array<{ status: string; commitment: { kind: string } }> })
          .ownPoliticalPledges[0]!.commitment.kind,
        'vote_no_confidence',
      );
      assert.equal(
        (p2AfterAccept.privateState as { ownPoliticalPledges: Array<{ status: string }> })
          .ownPoliticalPledges[0]!.status,
        'active',
      );
      void p2Tile;
    } finally {
      await server.close();
    }
  });

  it('W7-R8a, W7-R8b & CEO Terminate alignment regression: preserves drafts across dependent change re-renders, rejects malformed/incomplete inputs, and aligns CEO Terminate button with engine authority', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w7-r3-form-regression',
          hotseatPrivacy: true,
          modules: { rolesEnabled: true, objectivesEnabled: false, eventsEnabled: false },
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
        }),
      });
      assert.equal(created.status, 201);
      const gid = (created.body.created as { gameId: string }).gameId;

      const api = async (path: string, body?: unknown) => {
        const res = await httpJson(`${server.url}/api/games/${gid}${path}`, {
          ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        });
        if (res.status !== 200) {
          assert.fail(`HTTP ${res.status} on ${path}: ${JSON.stringify(res.body.error ?? res.body)}`);
        }
        return res.body.view as Record<string, unknown>;
      };

      let pub = (await api('/view?viewer=p1')).publicState as {
        draftOrder: string[];
        draftCursor: number;
        roleDraftOrder: string[];
        phase: string;
        tiles: Array<{ index: number; ownerCEO: string | null }>;
      };
      for (const tileIndex of [1, 2, 5, 6]) {
        const actor = pub.draftOrder[pub.draftCursor]!;
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_draft_land', playerId: actor, tileIndex },
          })
        ).publicState as typeof pub;
      }
      const roles: Record<string, string> = {
        p1: 'builder',
        p2: 'banker',
        p3: 'media_mogul',
        p4: 'infrastructure_king',
      };
      for (const actor of pub.roleDraftOrder) {
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_select_role', playerId: actor, role: roles[actor] },
          })
        ).publicState as typeof pub;
      }
      assert.equal(pub.phase, 'phase2_negotiation');
      const p1Tile = pub.tiles.find((t) => t.ownerCEO === 'p1')!.index;
      const p2Tile = pub.tiles.find((t) => t.ownerCEO === 'p2')!.index;

      // Live DOM harness matching real browser form re-rendering on innerHTML replacement + real delegated change listener.
      const appSource = readFileSync('web/app.js', 'utf8');
      const createInteractiveDesk = async (viewerId: string) => {
        const initialView = await api(`/view?viewer=${viewerId}`);
        const nodes = new Map<string, Record<string, unknown>>();
        const sentCommands: Array<Record<string, unknown>> = [];
        const syncRenderedControls = (html: string) => {
          for (const m of html.matchAll(
            /<input id="((?:p2p|misc|supply|del|trade|contract)-[^"]+)"([^>]*)>/g,
          )) {
            const id = m[1]!;
            const attrs = m[2] ?? '';
            const node = getEl(id);
            node.value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
            node.checked = attrs.includes('checked');
          }
          for (const m of html.matchAll(
            /<select id="((?:p2p|misc|supply|del|trade|contract)-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g,
          )) {
            const id = m[1]!;
            const options = m[2] ?? '';
            const items = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
            getEl(id).value = (items.find((it) => (it[2] ?? '').includes('selected')) ?? items[0])?.[1] ?? '';
          }
        };
        const getEl = (id: string): Record<string, unknown> => {
          if (!nodes.has(id)) {
            const events: Record<string, (e: unknown) => void> = {};
            const classes = new Set<string>();
            const node: Record<string, unknown> = {
              id,
              events,
              value: '',
              checked: false,
              textContent: '',
              disabled: false,
              style: {},
              dataset: {},
              _html: '',
              classList: {
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
                toggle: (c: string, f?: boolean) =>
                  f === undefined
                    ? classes.has(c)
                      ? classes.delete(c)
                      : classes.add(c)
                    : f
                      ? classes.add(c)
                      : classes.delete(c),
                contains: (c: string) => classes.has(c),
              },
              addEventListener: (type: string, fn: (e: unknown) => void) => {
                events[type] = fn;
              },
              querySelectorAll: () => [],
              appendChild: () => {},
              insertBefore: () => {},
              remove: () => {},
              replaceChildren: () => {},
            };
            Object.defineProperty(node, 'innerHTML', {
              get() {
                return node._html;
              },
              set(html: string) {
                node._html = html;
                if (
                  id === 'p2p-loan-panel' ||
                  id === 'advanced-contracts-panel' ||
                  id === 'direct-trade-panel' ||
                  id === 'conditional-contract-panel'
                ) {
                  syncRenderedControls(html);
                }
              },
            });
            nodes.set(id, node);
          }
          return nodes.get(id)!;
        };

        const ctx: Record<string, unknown> = {
          initialView,
          document: {
            getElementById: getEl,
            querySelector: getEl,
            querySelectorAll: () => [],
            createElement: () => getEl(`tmp-${nodes.size}`),
          },
          setTimeout: () => 0,
          setInterval: () => 0,
          CSS: { escape: (s: string) => s },
          async fetch(path: string, opts?: RequestInit) {
            if (!path.endsWith('/command')) {
              return { ok: true, json: async () => ({ sessions: [] }) };
            }
            sentCommands.push(JSON.parse(String(opts?.body ?? '{}')).command);
            return fetch(`${server.url}${path}`, opts);
          },
        };
        vm.runInNewContext(
          `${appSource}
           appState.gameId = initialView.gameId;
           appState.viewerId = initialView.viewerId;
           applyViewPayload(initialView);
           globalThis.__act = handleDeskAction;
           globalThis.__handoff = openSeatWithPrivacyCheck;`,
          ctx,
        );
        const change = (id: string, value: string | number) => {
          const target = getEl(id);
          target.value = String(value);
          const changeFn = (getEl('.desk-column').events as Record<string, (e: unknown) => void>).change!;
          changeFn({ target });
        };
        const submit = async (action: string) => {
          const prevLen = sentCommands.length;
          await (ctx.__act as (btn: unknown) => Promise<void>)({ dataset: { action } });
          return sentCommands.length > prevLen ? sentCommands.at(-1) : undefined;
        };
        return {
          el: getEl,
          change,
          submit,
          handoff: ctx.__handoff as (opts: unknown) => Promise<void>,
          sentCommands,
        };
      };

      // 1) W7-R8a: P2P loan terms ($550, 0%, Y8) + unrelated CEO delegation draft survive collateral selector re-render!
      const d1 = await createInteractiveDesk('p1');
      d1.change('del-salary', 95);
      d1.change('p2p-principal', 550);
      d1.change('p2p-rate', 0);
      d1.change('p2p-maturity', 8);
      d1.change('p2p-collat-tile', p2Tile);
      // Verify unrelated delegation draft AND all edited loan fields survived renderContractsTab()!
      assert.equal(d1.el('del-salary').value, '95', 'Unrelated delegation draft must survive P2P selector change');
      assert.equal(d1.el('p2p-principal').value, '550');
      assert.equal(d1.el('p2p-rate').value, '0');
      assert.equal(d1.el('p2p-maturity').value, '8');
      d1.change('p2p-collat-shares', 1500);
      const loanCmd = await d1.submit('propose-p2p');
      assert.ok(loanCmd, 'Valid P2P loan should dispatch');
      const p2Loans = (
        (await api('/view?viewer=p2')).privateState as {
          ownP2PLoanOffers: Array<{
            principal: number;
            annualInterestRatePct: number;
            maturityYear: number;
            pledgedCollateral: Array<{ tileIndex: number; shareAmount: number }>;
          }>;
        }
      ).ownP2PLoanOffers;
      assert.equal(p2Loans.length, 1);
      assert.deepEqual(
        [p2Loans[0]!.principal, p2Loans[0]!.annualInterestRatePct, p2Loans[0]!.maturityYear],
        [550, 0, 8],
      );
      assert.deepEqual(p2Loans[0]!.pledgedCollateral, [{ tileIndex: p2Tile, shareAmount: 1500 }]);

      // Incompatible borrower collateral tile clears deliberately when switching role from lender -> borrower!
      d1.change('p2p-collat-tile', p2Tile);
      d1.change('p2p-role', 'borrower');
      assert.equal(d1.el('p2p-collat-tile').value, '', 'Incompatible counterparty tile must clear when switching to borrower');
      assert.equal(d1.el('p2p-principal').value, '550', 'Principal still preserved after role switch');

      // 2) W7-R8a: Wager and Political Pledge edited terms survive subtype selector changes + deliberate target clear!
      const d2 = await createInteractiveDesk('p1');
      d2.change('misc-kind', 'wager');
      d2.change('misc-year', 6);
      d2.change('misc-param-a', 270);
      d2.change('misc-param-b', 180);
      d2.change('misc-param-c', 'city_revenue_gte');
      d2.change('misc-direction', 'false');
      await d2.submit('propose-misc-contract');
      const p2Wager = (
        (await api('/view?viewer=p2')).privateState as {
          ownWagerOffers: Array<{
            targetYear: number;
            stake: number;
            proposerWinsIfTrue: boolean;
            condition: { kind: string; threshold?: number };
          }>;
        }
      ).ownWagerOffers[0]!;
      assert.equal(p2Wager.condition.kind, 'city_revenue_gte');
      assert.equal(p2Wager.proposerWinsIfTrue, false);
      assert.deepEqual([p2Wager.targetYear, p2Wager.stake, p2Wager.condition.threshold], [6, 270, 180]);

      // Incompatible tile target clears deliberately when switching tile_profit_gte -> macro_state!
      d2.change('misc-param-c', 'tile_profit_gte');
      d2.change('misc-target', '5');
      d2.change('misc-param-c', 'macro_state');
      assert.equal(d2.el('misc-target').value, '', 'Incompatible tile target clears when switching to macro_state');
      assert.equal(d2.el('misc-param-a').value, '270', 'Wager stake stays preserved');

      // Political pledge subtype change preserves year, consideration, and breach penalty!
      d2.change('misc-kind', 'political_pledge');
      d2.change('misc-year', 7);
      d2.change('misc-param-a', 25);
      d2.change('misc-param-b', 80);
      d2.change('misc-param-c', 'vote_election_for');
      d2.change('misc-target', 'p3');
      await d2.submit('propose-misc-contract');
      const p2Pledge = (
        (await api('/view?viewer=p2')).privateState as {
          ownPoliticalPledgeOffers: Array<{
            targetYear: number;
            consideration: number;
            breachPenaltyCash: number;
            commitment: { kind: string; candidateId?: string };
          }>;
        }
      ).ownPoliticalPledgeOffers[0]!;
      assert.deepEqual(p2Pledge.commitment, { kind: 'vote_election_for', candidateId: 'p3' });
      assert.deepEqual([p2Pledge.targetYear, p2Pledge.consideration, p2Pledge.breachPenaltyCash], [7, 25, 80]);

      // Seat handoff still resets all drafts cleanly (privacy reset retained)!
      await d2.handoff({
        gameId: gid,
        viewerId: 'p2',
        viewerName: 'Bob',
        hotseatPrivacy: true,
        phase: 'phase2_negotiation',
        seatKind: 'human',
      });
      assert.equal(d2.el('p2p-loan-panel').innerHTML, '');
      assert.equal(d2.el('advanced-contracts-panel').innerHTML, '');

      // 3) W7-R8b: Reject incomplete collateral and malformed numeric fields (decimals, trailing chars, exponents) without creating offers!
      const d3 = await createInteractiveDesk('p1');
      // Selected tile + blank / malformed / over-cap share quantity -> MUST NOT send!
      for (const badShares of ['', '500x', '100.5', '1e3', '15000']) {
        d3.change('p2p-collat-tile', p2Tile);
        d3.change('p2p-collat-shares', badShares);
        assert.equal(await d3.submit('propose-p2p'), undefined, `Collateral shares "${badShares}" must be rejected`);
      }
      // Malformed loan principal/rate/maturity -> MUST NOT send!
      d3.change('p2p-collat-tile', '');
      for (const [field, badVal] of [
        ['p2p-principal', '2e2'],
        ['p2p-rate', '10.5'],
        ['p2p-maturity', '8x'],
      ] as const) {
        d3.change('p2p-principal', 300);
        d3.change('p2p-rate', 10);
        d3.change('p2p-maturity', 4);
        d3.change(field, badVal);
        assert.equal(await d3.submit('propose-p2p'), undefined, `P2P ${field}="${badVal}" must be rejected`);
      }
      // Explicit None (Unsecured) + blank shares -> MUST succeed!
      d3.change('p2p-principal', 300);
      d3.change('p2p-rate', 10);
      d3.change('p2p-maturity', 4);
      d3.change('p2p-collat-tile', '');
      d3.change('p2p-collat-shares', '');
      const unsecuredCmd = await d3.submit('propose-p2p');
      assert.ok(unsecuredCmd, 'Explicitly unsecured loan must succeed');
      assert.deepEqual(unsecuredCmd.pledgedCollateral, []);

      // Malformed wager terms ('5x', '150.99', '2e2', '6.5') -> MUST NOT send!
      d3.change('misc-kind', 'wager');
      d3.change('misc-param-c', 'tile_profit_gte');
      for (const [field, badVal] of [
        ['misc-target', '5x'],
        ['misc-param-b', '150.99'],
        ['misc-param-a', '2e2'],
        ['misc-year', '6.5'],
      ] as const) {
        d3.change('misc-year', 4);
        d3.change('misc-target', '5');
        d3.change('misc-param-a', 200);
        d3.change('misc-param-b', 150);
        d3.change(field, badVal);
        assert.equal(
          await d3.submit('propose-misc-contract'),
          undefined,
          `Malformed wager ${field}="${badVal}" must be rejected`,
        );
      }

      // 4) Non-blocking CEO Terminate-button alignment: after p1 delegates to p2 and sells 100% shares to p3,
      //    only p2 (hiredCeo) and p3 (new ownerCEO) render a Terminate button; former owner p1 does not.
      const delProp = await api('/command', {
        viewerId: 'p1',
        command: {
          type: 'propose_ceo_delegation',
          proposerId: 'p1',
          counterpartyId: 'p2',
          ownerId: 'p1',
          hiredCeo: 'p2',
          tileIndex: p1Tile,
          expiresYear: 3,
          fixedSalary: 40,
          profitSharePct: 10,
          salaryPaidOnLoss: true,
        },
      });
      const delOid = (delProp.privateState as { ownCeoDelegationOffers: Array<{ id: string }> })
        .ownCeoDelegationOffers[0]!.id;
      await api('/command', {
        viewerId: 'p2',
        command: { type: 'accept_ceo_delegation', playerId: 'p2', offerId: delOid },
      });
      const saleProp = await api('/command', {
        viewerId: 'p1',
        command: {
          type: 'propose_direct_trade',
          proposerId: 'p1',
          counterpartyId: 'p3',
          sellerId: 'p1',
          buyerId: 'p3',
          tileIndex: p1Tile,
          shareAmount: 10000,
          cashPrice: 300,
        },
      });
      const saleOid = (saleProp.privateState as { ownDirectTradeOffers: Array<{ id: string }> })
        .ownDirectTradeOffers[0]!.id;
      await api('/command', {
        viewerId: 'p3',
        command: { type: 'accept_direct_trade', playerId: 'p3', offerId: saleOid },
      });

      const deskP1 = await createInteractiveDesk('p1');
      const deskP2 = await createInteractiveDesk('p2');
      const deskP3 = await createInteractiveDesk('p3');
      assert.equal(
        String(deskP1.el('advanced-contracts-panel').innerHTML).includes('data-action="terminate-delegation"'),
        false,
        'Former owner p1 must not see Terminate button after losing ownerCEO',
      );
      assert.equal(
        String(deskP2.el('advanced-contracts-panel').innerHTML).includes('data-action="terminate-delegation"'),
        true,
        'Hired CEO p2 keeps Terminate button',
      );
      assert.equal(
        String(deskP3.el('advanced-contracts-panel').innerHTML).includes('data-action="terminate-delegation"'),
        true,
        'New ownerCEO p3 sees Terminate button',
      );
    } finally {
      await server.close();
    }
  });

  it('W7-R8c & W7-R8d regression: isolates counterparties across revenue sharing, wagers and pledges, and rejects blank political targets without silent sender substitution', async () => {
    const server = await startWebServer({ port: 0 });
    try {
      const created = await httpJson(`${server.url}/api/games`, {
        method: 'POST',
        body: JSON.stringify({
          seed: 'w7-r4-r8c-r8d-regression',
          hotseatPrivacy: true,
          modules: { rolesEnabled: true, objectivesEnabled: false, eventsEnabled: false },
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
        }),
      });
      assert.equal(created.status, 201);
      const gid = (created.body.created as { gameId: string }).gameId;

      const api = async (path: string, body?: unknown) => {
        const res = await httpJson(`${server.url}/api/games/${gid}${path}`, {
          ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        });
        if (res.status !== 200) {
          assert.fail(`HTTP ${res.status} on ${path}: ${JSON.stringify(res.body.error ?? res.body)}`);
        }
        return res.body.view as Record<string, unknown>;
      };

      let pub = (await api('/view?viewer=p1')).publicState as {
        draftOrder: string[];
        draftCursor: number;
        roleDraftOrder: string[];
        phase: string;
        tiles: Array<{ index: number; ownerCEO: string | null }>;
      };
      for (const tileIndex of [1, 2, 5, 6]) {
        const actor = pub.draftOrder[pub.draftCursor]!;
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_draft_land', playerId: actor, tileIndex },
          })
        ).publicState as typeof pub;
      }
      const roles: Record<string, string> = {
        p1: 'builder',
        p2: 'banker',
        p3: 'media_mogul',
        p4: 'infrastructure_king',
      };
      for (const actor of pub.roleDraftOrder) {
        pub = (
          await api('/command', {
            viewerId: actor,
            command: { type: 'year0_select_role', playerId: actor, role: roles[actor] },
          })
        ).publicState as typeof pub;
      }
      assert.equal(pub.phase, 'phase2_negotiation');
      const p1Tile = pub.tiles.find((t) => t.ownerCEO === 'p1')!.index;

      const appSource = readFileSync('web/app.js', 'utf8');
      const createDesk = async (viewerId: string) => {
        const initialView = await api(`/view?viewer=${viewerId}`);
        const nodes = new Map<string, Record<string, unknown>>();
        const sentCommands: Array<Record<string, unknown>> = [];
        const syncForm = (html: string) => {
          for (const m of html.matchAll(
            /<input id="((?:p2p|misc|supply|del|trade|contract)-[^"]+)"([^>]*)>/g,
          )) {
            const id = m[1]!;
            const attrs = m[2] ?? '';
            const node = getEl(id);
            node.value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
            node.checked = /\bchecked\b/.test(attrs);
          }
          for (const m of html.matchAll(
            /<select id="((?:p2p|misc|supply|del|trade|contract)-[^"]+)"[^>]*>([\s\S]*?)<\/select>/g,
          )) {
            const id = m[1]!;
            const options = m[2] ?? '';
            const items = [...options.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
            getEl(id).value = (items.find((it) => (it[2] ?? '').includes('selected')) ?? items[0])?.[1] ?? '';
          }
        };
        const getEl = (id: string): Record<string, unknown> => {
          if (!nodes.has(id)) {
            const events: Record<string, (e: unknown) => void> = {};
            const classes = new Set<string>();
            const node: Record<string, unknown> = {
              id,
              events,
              value: '',
              checked: false,
              textContent: '',
              disabled: false,
              style: {},
              dataset: {},
              _html: '',
              classList: {
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
                toggle: (c: string, f?: boolean) =>
                  f === undefined
                    ? classes.has(c)
                      ? classes.delete(c)
                      : classes.add(c)
                    : f
                      ? classes.add(c)
                      : classes.delete(c),
                contains: (c: string) => classes.has(c),
              },
              addEventListener: (type: string, fn: (e: unknown) => void) => {
                events[type] = fn;
              },
              querySelectorAll: () => [],
              appendChild: () => {},
              insertBefore: () => {},
              remove: () => {},
              replaceChildren: () => {},
            };
            Object.defineProperty(node, 'innerHTML', {
              get() {
                return node._html;
              },
              set(html: string) {
                node._html = html;
                if (
                  ['direct-trade-panel', 'conditional-contract-panel', 'p2p-loan-panel', 'advanced-contracts-panel'].includes(
                    id,
                  )
                ) {
                  syncForm(html);
                }
              },
            });
            nodes.set(id, node);
          }
          return nodes.get(id)!;
        };
        const ctx: Record<string, unknown> = {
          initialView,
          document: {
            getElementById: getEl,
            querySelector: getEl,
            querySelectorAll: () => [],
            createElement: () => getEl(`tmp-${nodes.size}`),
          },
          setTimeout: () => 0,
          setInterval: () => 0,
          CSS: { escape: (s: string) => s },
          async fetch(path: string, opts?: RequestInit) {
            if (!path.endsWith('/command')) {
              return { ok: true, json: async () => ({ sessions: [] }) };
            }
            sentCommands.push(JSON.parse(String(opts?.body ?? '{}')).command);
            return fetch(`${server.url}${path}`, opts);
          },
        };
        vm.runInNewContext(
          `${appSource}
           appState.gameId = initialView.gameId;
           appState.viewerId = initialView.viewerId;
           applyViewPayload(initialView);
           globalThis.__act = handleDeskAction;
           globalThis.__handoff = openSeatWithPrivacyCheck;`,
          ctx,
        );
        const change = (id: string, value: string | number) => {
          const target = getEl(id);
          target.value = String(value);
          const listeners = getEl('.desk-column').events as Record<string, (e: unknown) => void>;
          listeners.input!({ target });
          listeners.change!({ target });
        };
        const submit = async (action: string) => {
          const prev = sentCommands.length;
          await (ctx.__act as (btn: unknown) => Promise<void>)({ dataset: { action } });
          return sentCommands.length > prev ? sentCommands.at(-1) : undefined;
        };
        return {
          el: getEl,
          change,
          submit,
          handoff: ctx.__handoff as (opts: unknown) => Promise<void>,
        };
      };

      // 1) W7-R8c: Draft all three agreement kinds with distinct counterparties (rev->p2, wager->p4, pledge->p3),
      //    switch back and forth in every direction, verify displayed counterparties, inbox isolation, signed deals, and escrow ownership!
      const d = await createDesk('p1');
      // Draft revenue sharing for p2
      d.change('misc-kind', 'revenue_sharing');
      d.change('misc-counterparty', 'p2');
      d.change('misc-year', 8);
      d.change('misc-param-a', p1Tile);
      d.change('misc-param-b', 15);
      d.change('misc-param-c', 60);

      // Draft wager for p4
      d.change('misc-kind', 'wager');
      d.change('misc-counterparty', 'p4');
      d.change('misc-year', 9);
      d.change('misc-param-a', 785);
      d.change('misc-param-c', 'city_revenue_gte');
      d.change('misc-param-b', 101);

      // Draft political pledge for p3
      d.change('misc-kind', 'political_pledge');
      d.change('misc-counterparty', 'p3');
      d.change('misc-year', 7);
      d.change('misc-param-c', 'vote_no_confidence');
      d.change('misc-direction', 'false');
      d.change('misc-param-a', 35);
      d.change('misc-param-b', 40);

      // Switch back to wager -> must still display p4 ($785, Y9, 101), deliver ONLY to p4, and lock $785 for p1 & p4 only!
      d.change('misc-kind', 'wager');
      assert.equal(d.el('misc-counterparty').value, 'p4');
      assert.equal(d.el('misc-param-a').value, '785');
      assert.equal(d.el('misc-year').value, '9');
      assert.equal(d.el('misc-param-b').value, '101');
      const wagCmd = await d.submit('propose-misc-contract');
      assert.equal(wagCmd?.counterpartyId, 'p4');

      const p2Wag = ((await api('/view?viewer=p2')).privateState as { ownWagerOffers: unknown[] }).ownWagerOffers;
      const p3Wag = ((await api('/view?viewer=p3')).privateState as { ownWagerOffers: unknown[] }).ownWagerOffers;
      const p4Wag = (
        (await api('/view?viewer=p4')).privateState as {
          ownWagerOffers: Array<{ id: string; stake: number; targetYear: number; condition: { threshold?: number } }>;
        }
      ).ownWagerOffers;
      assert.equal(p2Wag.length, 0);
      assert.equal(p3Wag.length, 0);
      assert.equal(p4Wag.length, 1);
      assert.deepEqual([p4Wag[0]!.stake, p4Wag[0]!.targetYear, p4Wag[0]!.condition.threshold], [785, 9, 101]);

      const p4SignedWag = await api('/command', {
        viewerId: 'p4',
        command: { type: 'accept_wager', playerId: 'p4', offerId: p4Wag[0]!.id },
      });
      assert.equal((p4SignedWag.privateState as { lockedCash: number }).lockedCash, 785);
      assert.equal(((await api('/view?viewer=p1')).privateState as { lockedCash: number }).lockedCash, 785);
      assert.equal(((await api('/view?viewer=p3')).privateState as { lockedCash: number }).lockedCash, 0);

      // Switch to revenue_sharing -> must still display p2, deliver ONLY to p2!
      d.change('misc-kind', 'revenue_sharing');
      assert.equal(d.el('misc-counterparty').value, 'p2');
      const revCmd = await d.submit('propose-misc-contract');
      assert.equal(revCmd?.counterpartyId, 'p2');
      assert.equal(
        ((await api('/view?viewer=p2')).privateState as { ownRevenueSharingOffers: unknown[] }).ownRevenueSharingOffers
          .length,
        1,
      );
      assert.equal(
        ((await api('/view?viewer=p3')).privateState as { ownRevenueSharingOffers: unknown[] }).ownRevenueSharingOffers
          .length,
        0,
      );
      assert.equal(
        ((await api('/view?viewer=p4')).privateState as { ownRevenueSharingOffers: unknown[] }).ownRevenueSharingOffers
          .length,
        0,
      );

      // Switch back to political_pledge -> must still display p3, deliver ONLY to p3!
      d.change('misc-kind', 'political_pledge');
      assert.equal(d.el('misc-counterparty').value, 'p3');
      const plgCmd = await d.submit('propose-misc-contract');
      assert.equal(plgCmd?.counterpartyId, 'p3');
      assert.equal(
        ((await api('/view?viewer=p3')).privateState as { ownPoliticalPledgeOffers: unknown[] })
          .ownPoliticalPledgeOffers.length,
        1,
      );
      assert.equal(
        ((await api('/view?viewer=p4')).privateState as { ownPoliticalPledgeOffers: unknown[] })
          .ownPoliticalPledgeOffers.length,
        0,
      );

      // 2) W7-R8d: Blank targets (initial, domain-reset, or explicitly cleared) and display names must NEVER substitute sender!
      for (const pledgeKind of ['vote_election_for', 'not_file_covert_against'] as const) {
        const dPledge = await createDesk('p1');
        dPledge.change('misc-kind', 'political_pledge');
        dPledge.change('misc-counterparty', 'p2');
        dPledge.change('misc-param-c', pledgeKind);
        // Untouched blank target must reject with zero offers created.
        assert.equal(dPledge.el('misc-target').value, '');
        assert.equal(await dPledge.submit('propose-misc-contract'), undefined);

        // Domain reset from issue_decree ('inspection') -> blank target must reject.
        dPledge.change('misc-param-c', 'issue_decree');
        dPledge.change('misc-target', 'inspection');
        dPledge.change('misc-param-c', pledgeKind);
        assert.equal(dPledge.el('misc-target').value, '');
        assert.equal(await dPledge.submit('propose-misc-contract'), undefined);

        // Explicitly clearing a valid target ('p4' -> '') must reject.
        dPledge.change('misc-target', 'p4');
        dPledge.change('misc-target', '');
        assert.equal(await dPledge.submit('propose-misc-contract'), undefined);

        // Using a display name ('Devon') rather than player ID ('p4') must reject cleanly.
        dPledge.change('misc-target', 'Devon');
        assert.equal(await dPledge.submit('propose-misc-contract'), undefined);

        // Explicitly entering valid player ID 'p4' (display name 'Devon') succeeds and signs identically!
        dPledge.change('misc-target', 'p4');
        const sent = await dPledge.submit('propose-misc-contract');
        assert.ok(sent, `${pledgeKind} with explicit target p4 must submit`);
        const p2Offers = (
          (await api('/view?viewer=p2')).privateState as {
            ownPoliticalPledgeOffers: Array<{
              id: string;
              commitment: { kind: string; candidateId?: string; targetPlayerId?: string };
            }>;
          }
        ).ownPoliticalPledgeOffers;
        const latest = p2Offers.at(-1)!;
        assert.equal(latest.commitment.kind, pledgeKind);
        assert.equal(latest.commitment.candidateId ?? latest.commitment.targetPlayerId, 'p4');
        const signed = await api('/command', {
          viewerId: 'p2',
          command: { type: 'accept_political_pledge', playerId: 'p2', offerId: latest.id },
        });
        const activePledge = (
          signed.privateState as {
            ownPoliticalPledges: Array<{
              commitment: { kind: string; candidateId?: string; targetPlayerId?: string };
            }>;
          }
        ).ownPoliticalPledges.at(-1)!;
        assert.equal(activePledge.commitment.kind, pledgeKind);
        assert.equal(activePledge.commitment.candidateId ?? activePledge.commitment.targetPlayerId, 'p4');
      }

      // Handoff privacy reset still clears all panels & draft state cleanly!
      await d.handoff({
        gameId: gid,
        viewerId: 'p2',
        viewerName: 'Bob',
        hotseatPrivacy: true,
        phase: 'phase2_negotiation',
        seatKind: 'human',
      });
      assert.equal(d.el('advanced-contracts-panel').innerHTML, '');
    } finally {
      await server.close();
    }
  });
});
