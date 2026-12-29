import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { get as httpGet, type ClientRequest } from 'node:http';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  WAVE08_CONFIG_SCHEMA_VERSION,
  deserializeReplayBundle,
  replayFromBundle,
  serializeExactJson,
  serializeGameState,
} from '../engine/index.ts';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

interface SseEventFrame {
  readonly event: string;
  readonly id: string;
  readonly data: unknown;
}

interface SseClientHandle {
  readonly events: SseEventFrame[];
  waitForCount(count: number, timeoutMs?: number): Promise<SseEventFrame[]>;
  close(): void;
}

function openSseClient(url: string): Promise<SseClientHandle> {
  return new Promise((resolveConn, rejectConn) => {
    const events: SseEventFrame[] = [];
    const waiters: Array<{ readonly count: number; readonly resolve: (e: SseEventFrame[]) => void }> = [];
    let buffer = '';
    let settled = false;

    const req: ClientRequest = httpGet(url, (res) => {
      if (res.statusCode !== 200) {
        let body = '';
        res.on('data', (chunk) => {
          body += String(chunk);
        });
        res.on('end', () => {
          if (!settled) {
            settled = true;
            rejectConn(new Error(`SSE HTTP ${res.statusCode}: ${body}`));
          }
        });
        return;
      }

      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let sepIdx = buffer.indexOf('\n\n');
        while (sepIdx !== -1) {
          const rawBlock = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          let eventName = 'message';
          let eventId = '';
          const dataLines: string[] = [];
          for (const line of rawBlock.split('\n')) {
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('id:')) eventId = line.slice(3).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length > 0) {
            const parsed = JSON.parse(dataLines.join('\n'));
            events.push({ event: eventName, id: eventId, data: parsed });
            for (let i = waiters.length - 1; i >= 0; i--) {
              if (events.length >= waiters[i]!.count) {
                const w = waiters.splice(i, 1)[0]!;
                w.resolve([...events]);
              }
            }
          }
          sepIdx = buffer.indexOf('\n\n');
        }
      });

      if (!settled) {
        settled = true;
        resolveConn({
          events,
          waitForCount: (count: number, timeoutMs = 4000) => {
            if (events.length >= count) return Promise.resolve([...events]);
            return new Promise((resolveWait, rejectWait) => {
              const timer = setTimeout(() => {
                rejectWait(
                  new Error(`Timed out waiting for ${count} SSE events (got ${events.length})`),
                );
              }, timeoutMs);
              waiters.push({
                count,
                resolve: (evts) => {
                  clearTimeout(timer);
                  resolveWait(evts);
                },
              });
            });
          },
          close: () => {
            req.destroy();
          },
        });
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        rejectConn(err);
      }
    });
  });
}

describe('Wave 08 Multiplayer Rooms, Seat Auth, Real-Time SSE & Reconnection', () => {
  it('manages room code discovery, seat claiming, strict token isolation, and zero cross-seat leakage over real HTTP', async () => {
    const store = new WebSessionStore({ nowFn: () => 1_000 });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      // Host creates a 4-player multiplayer room (2 humans + 2 bots).
      const createRes = await fetch(`${server.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'w8-mp-auth-01',
          mode: 'multiplayer',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
          ],
          modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        }),
      });
      assert.equal(createRes.status, 201);
      const createBody = (await createRes.json()) as {
        ok: boolean;
        created: {
          gameId: string;
          mode: string;
          roomCode: string;
          hostSeatId: string;
          seatToken: string;
        };
        view: {
          mode: string;
          roomCode: string;
          publicState: { config: { schemaVersion: string } };
        };
      };
      assert.equal(createBody.ok, true);
      assert.equal(createBody.created.mode, 'multiplayer');
      assert.equal(createBody.created.hostSeatId, 'p1');
      assert.ok(createBody.created.roomCode.length === 6);
      assert.ok(createBody.created.seatToken.length >= 32);
      assert.equal(createBody.view.publicState.config.schemaVersion, WAVE08_CONFIG_SCHEMA_VERSION);

      const { gameId, roomCode, seatToken: p1Token } = createBody.created;

      // Public room lookup reveals open/claimed seat metadata with ZERO tokens, seed, or private balances.
      const roomRes = await fetch(`${server.url}/api/rooms/${roomCode}`);
      assert.equal(roomRes.status, 200);
      const roomRaw = await roomRes.text();
      assert.equal(roomRaw.includes(p1Token), false);
      assert.equal(roomRaw.includes('w8-mp-auth-01'), false);
      const roomJson = JSON.parse(roomRaw) as {
        room: { claimedHumans: number; totalHumans: number; seats: Array<{ id: string; claimed: boolean }> };
      };
      assert.equal(roomJson.room.claimedHumans, 1);
      assert.equal(roomJson.room.totalHumans, 2);
      assert.equal(roomJson.room.seats.find((s) => s.id === 'p1')!.claimed, true);
      assert.equal(roomJson.room.seats.find((s) => s.id === 'p2')!.claimed, false);

      // Unclaimed seat access is rejected (403 SEAT_UNCLAIMED).
      const unclaimedRes = await fetch(`${server.url}/api/games/${gameId}/view?viewer=p2`, {
        headers: { 'X-Seat-Token': p1Token },
      });
      assert.equal(unclaimedRes.status, 403);
      assert.equal(((await unclaimedRes.json()) as { error: { code: string } }).error.code, 'SEAT_UNCLAIMED');

      // Remote player joins open seat p2 by room code and receives their own distinct token.
      const joinRes = await fetch(`${server.url}/api/rooms/${roomCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerName: 'Bob Remote' }),
      });
      assert.equal(joinRes.status, 200);
      const joinBody = (await joinRes.json()) as {
        joined: { seatId: string; seatToken: string; roomCode: string };
      };
      assert.equal(joinBody.joined.seatId, 'p2');
      assert.notEqual(joinBody.joined.seatToken, p1Token);
      const p2Token = joinBody.joined.seatToken;

      // Attempting to claim already-claimed p2 or join full room returns 409; bot seat returns 400.
      const dupSeat = await fetch(`${server.url}/api/rooms/${roomCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seatId: 'p2' }),
      });
      assert.equal(dupSeat.status, 409);
      assert.equal(((await dupSeat.json()) as { error: { code: string } }).error.code, 'SEAT_ALREADY_CLAIMED');

      const fullRoom = await fetch(`${server.url}/api/rooms/${roomCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(fullRoom.status, 409);
      assert.equal(((await fullRoom.json()) as { error: { code: string } }).error.code, 'ROOM_FULL');

      const botSeat = await fetch(`${server.url}/api/rooms/${roomCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seatId: 'p3' }),
      });
      assert.equal(botSeat.status, 400);
      assert.equal(((await botSeat.json()) as { error: { code: string } }).error.code, 'SEAT_IS_BOT');

      // Missing token on view / command / ready / advance / step-bots / events / replay -> 401 SEAT_TOKEN_REQUIRED.
      for (const [path, method, payload] of [
        [`/api/games/${gameId}/view?viewer=p1`, 'GET', null],
        [`/api/games/${gameId}/events?viewer=p1`, 'GET', null],
        [`/api/games/${gameId}/ready`, 'POST', { viewerId: 'p1', ready: true }],
        [`/api/games/${gameId}/advance`, 'POST', { viewerId: 'p1' }],
        [`/api/games/${gameId}/step-bots`, 'POST', { viewerId: 'p1' }],
        [`/api/games/${gameId}/replay`, 'GET', null],
      ] as const) {
        const res = await fetch(`${server.url}${path}`, {
          method,
          ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
        });
        assert.equal(res.status, 401, `Expected 401 on ${method} ${path}`);
        assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'SEAT_TOKEN_REQUIRED');
      }

      // Cross-seat spoofing: p1Token attempting to read or act as p2 -> 403 SEAT_TOKEN_MISMATCH.
      const spoofView = await fetch(`${server.url}/api/games/${gameId}/view?viewer=p2`, {
        headers: { 'X-Seat-Token': p1Token },
      });
      assert.equal(spoofView.status, 403);
      assert.equal(((await spoofView.json()) as { error: { code: string } }).error.code, 'SEAT_TOKEN_MISMATCH');

      const spoofConn = await fetch(`${server.url}/api/games/${gameId}/connection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p1Token },
        body: JSON.stringify({ viewerId: 'p1', playerId: 'p2', action: 'disconnect' }),
      });
      assert.equal(spoofConn.status, 403);
      assert.equal(
        ((await spoofConn.json()) as { error: { code: string } }).error.code,
        'CROSS_SEAT_CONNECTION_FORBIDDEN',
      );

      // Bot desk remains hidden even with a valid human seat token (403 BOT_VIEW_RESTRICTED).
      const botView = await fetch(`${server.url}/api/games/${gameId}/view?viewer=p3`, {
        headers: { 'X-Seat-Token': p1Token },
      });
      assert.equal(botView.status, 403);
      assert.equal(((await botView.json()) as { error: { code: string } }).error.code, 'BOT_VIEW_RESTRICTED');

      // Valid tokens work cleanly for their own seats.
      const okP2 = await fetch(`${server.url}/api/games/${gameId}/view?viewer=p2`, {
        headers: { 'X-Seat-Token': p2Token },
      });
      assert.equal(okP2.status, 200);
    } finally {
      await server.close();
    }
  });

  it('streams per-viewer sanitized Server-Sent Events without leaking rival bids, private offers, or DMs, and closes cleanly', async () => {
    const store = new WebSessionStore({ nowFn: () => 5_000 });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    const streams: SseClientHandle[] = [];
    try {
      const created = store.createSession({
        seed: 'w8-mp-sse-01',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'human' },
          { id: 'p4', name: 'Devon', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const gameId = created.gameId;
      const tokens: Record<string, string> = { p1: created.seatToken! };
      for (const id of ['p2', 'p3', 'p4']) {
        const joined = store.joinRoom(created.roomCode!, { seatId: id });
        tokens[id] = joined.seatToken;
      }

      // Complete Year 0 land draft via authenticated HTTP commands to enter Year 1 Phase 2.
      for (const tileIndex of [1, 2, 5, 6]) {
        const curView = store.getViewerPayload(gameId, 'p1', tokens.p1);
        const active = curView.publicState.draftOrder[curView.publicState.draftCursor]!;
        const res = await fetch(`${server.url}/api/games/${gameId}/command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Seat-Token': tokens[active]! },
          body: JSON.stringify({
            viewerId: active,
            command: { type: 'year0_draft_land', playerId: active, tileIndex },
          }),
        });
        assert.equal(res.status, 200);
      }

      // Open simultaneous real SSE streams for p1 and p2.
      const sse1 = await openSseClient(
        `${server.url}/api/games/${gameId}/events?viewer=p1&token=${tokens.p1}`,
      );
      const sse2 = await openSseClient(
        `${server.url}/api/games/${gameId}/events?viewer=p2&token=${tokens.p2}`,
      );
      streams.push(sse1, sse2);

      await Promise.all([sse1.waitForCount(1), sse2.waitForCount(1)]);
      assert.equal((sse1.events[0]!.data as { viewerId: string }).viewerId, 'p1');
      assert.equal((sse2.events[0]!.data as { viewerId: string }).viewerId, 'p2');

      // 1) p1 submits a private sealed bid on tile #3 ($277 — distinct from all config list prices).
      const bidRes = await fetch(`${server.url}/api/games/${gameId}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': tokens.p1 },
        body: JSON.stringify({
          viewerId: 'p1',
          command: { type: 'submit_sealed_bid', playerId: 'p1', primaryTile: 3, primaryBid: 277 },
        }),
      });
      assert.equal(bidRes.status, 200);
      await Promise.all([sse1.waitForCount(2), sse2.waitForCount(2)]);

      const p1AfterBid = sse1.events.at(-1)!.data as {
        privateState: { ownSealedBids: unknown[]; lockedCash: number };
      };
      const p2AfterBid = sse2.events.at(-1)!.data as {
        privateState: { ownSealedBids: unknown[]; lockedCash: number };
      };
      assert.equal(p1AfterBid.privateState.ownSealedBids.length, 1);
      assert.equal(p1AfterBid.privateState.lockedCash, 277);
      assert.equal(p2AfterBid.privateState.ownSealedBids.length, 0);
      assert.equal(p2AfterBid.privateState.lockedCash, 0);
      assert.equal(JSON.stringify(p2AfterBid).includes('277'), false);

      // 2) p1 sends a private DM strictly to p3 (NOT p2).
      const dmP3 = await fetch(`${server.url}/api/games/${gameId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': tokens.p1 },
        body: JSON.stringify({
          viewerId: 'p1',
          recipientId: 'p3',
          text: 'SECRET_P1_TO_P3_DEAL',
        }),
      });
      assert.equal(dmP3.status, 200);
      await Promise.all([sse1.waitForCount(3), sse2.waitForCount(3)]);

      assert.equal(JSON.stringify(sse1.events.at(-1)!.data).includes('SECRET_P1_TO_P3_DEAL'), true);
      assert.equal(JSON.stringify(sse2.events.at(-1)!.data).includes('SECRET_P1_TO_P3_DEAL'), false);

      // 3) p1 sends a private DM directly to p2 -> both p1 and p2 receive it live over SSE, p4 never sees it.
      const dmP2 = await fetch(`${server.url}/api/games/${gameId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': tokens.p1 },
        body: JSON.stringify({
          viewerId: 'p1',
          recipientId: 'p2',
          text: 'PRIVATE_P1_TO_P2_OFFER',
        }),
      });
      assert.equal(dmP2.status, 200);
      await Promise.all([sse1.waitForCount(4), sse2.waitForCount(4)]);

      assert.equal(JSON.stringify(sse2.events.at(-1)!.data).includes('PRIVATE_P1_TO_P2_OFFER'), true);
      const p4View = store.getViewerPayload(gameId, 'p4', tokens.p4);
      assert.equal(serializeExactJson(p4View).includes('PRIVATE_P1_TO_P2_OFFER'), false);

      // Leave SSE streams open intentionally to verify server.close() shuts down cleanly without hanging!
    } finally {
      await server.close();
      for (const s of streams) s.close();
    }
  });

  it('auto-disconnects silent seats on heartbeat grace expiry, triggers >2yr Adaptive takeover, restores control on token rejoin, and replays 12 years identically', async () => {
    let nowMs = 10_000;
    const store = new WebSessionStore({
      nowFn: () => nowMs,
      multiplayerDisconnectGraceMs: 10_000,
    });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const created = store.createSession({
        seed: 'w8-mp-reconnect-12yr',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'industrialist' },
          { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'merchant' },
        ],
        modules: {
          rolesEnabled: true,
          objectivesEnabled: true,
          eventsEnabled: true,
          politicsEnabled: true,
          insuranceEnabled: true,
        },
      });
      const gameId = created.gameId;
      const roomCode = created.roomCode!;
      const p1Token = created.seatToken!;
      const joinedP2 = store.joinRoom(roomCode, { seatId: 'p2' });
      const p2Token = joinedP2.seatToken;

      // Advance clock 6s: p1 sends heartbeat, p2 stays silent.
      nowMs += 6_000;
      const hb1 = await fetch(`${server.url}/api/games/${gameId}/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p1Token },
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(hb1.status, 200);
      assert.equal(((await hb1.json()) as { connectionStatus: string }).connectionStatus, 'connected');

      // Advance another 5s (total 11s since p2 was seen >= 10s grace, only 5s since p1 heartbeat).
      nowMs += 5_000;
      const hbCheck = await fetch(`${server.url}/api/games/${gameId}/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p1Token },
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      assert.equal(hbCheck.status, 200);

      const viewAfterDrop = store.getViewerPayload(gameId, 'p1', p1Token);
      assert.equal(viewAfterDrop.publicState.publicPlayers.p1!.connectionStatus, 'connected');
      assert.equal(viewAfterDrop.publicState.publicPlayers.p2!.connectionStatus, 'disconnected');

      // Advance through Year 0 setup and Years 1–3 while p1 stays connected (sending heartbeats) and p2 remains absent.
      let sawAdaptiveTakeover = false;
      for (let guard = 0; guard < 120; guard++) {
        store.recordHeartbeat(gameId, 'p1', p1Token);
        const v = store.getViewerPayload(gameId, 'p1', p1Token);
        if (v.publicState.publicPlayers.p2!.connectionStatus === 'adaptive_takeover') {
          sawAdaptiveTakeover = true;
          break;
        }
        if (v.clock.stage === 'year0_draft') {
          const active = v.publicState.draftOrder[v.publicState.draftCursor]!;
          if (active === 'p1') {
            const openPlot = v.publicState.tiles.find(
              (t) => t.kind === 'buildable' && (t.district === 'Q1' || t.district === 'Q2') && t.totalShares === 0,
            )!;
            store.submitPlayerCommand(
              gameId,
              'p1',
              { type: 'year0_draft_land', playerId: 'p1', tileIndex: openPlot.index },
              p1Token,
            );
            continue;
          }
        } else if (v.clock.stage === 'year0_role_draft') {
          const active = v.publicState.roleDraftOrder[v.publicState.roleDraftCursor]!;
          if (active === 'p1') {
            store.submitPlayerCommand(
              gameId,
              'p1',
              { type: 'year0_select_role', playerId: 'p1', role: v.publicState.availableRoles[0]! },
              p1Token,
            );
            continue;
          }
        } else if (v.clock.stage === 'year0_objective_draft' && v.privateState.secretObjective === null) {
          store.submitPlayerCommand(
            gameId,
            'p1',
            {
              type: 'year0_select_objective',
              playerId: 'p1',
              objective: v.privateState.objectiveCandidates[0]!,
            },
            p1Token,
          );
          continue;
        }
        store.stepBots(gameId);
        store.setReady(gameId, 'p1', true, p1Token);
        const adv = store.advanceStage(gameId, { force: true });
        assert.equal(adv.ok, true);
      }
      assert.equal(sawAdaptiveTakeover, true, 'Expected p2 to enter adaptive_takeover after >2 consecutive missed years');

      // While under adaptive_takeover, manual commands from p2 are rejected until rejoin/reconnect.
      const blockedCmd = store.submitPlayerCommand(
        gameId,
        'p2',
        { type: 'set_auto_fund_limit', playerId: 'p2', limit: 250 },
        p2Token,
      );
      assert.equal(blockedCmd.ok, false);
      assert.equal(blockedCmd.error.code, 'ADAPTIVE_TAKEOVER_ACTIVE');

      // p2 rejoins via room code + original seatToken -> reconnects cleanly and regains human control!
      const rejoinRes = await fetch(`${server.url}/api/rooms/${roomCode}/rejoin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seatToken: p2Token }),
      });
      assert.equal(rejoinRes.status, 200);
      const rejoinBody = (await rejoinRes.json()) as {
        rejoined: { seatId: string; reconnected: boolean };
        view: { publicState: { publicPlayers: Record<string, { connectionStatus: string; consecutiveAbsentYears: number }> } };
      };
      assert.equal(rejoinBody.rejoined.seatId, 'p2');
      assert.equal(rejoinBody.rejoined.reconnected, true);
      assert.equal(rejoinBody.view.publicState.publicPlayers.p2!.connectionStatus, 'connected');
      assert.equal(rejoinBody.view.publicState.publicPlayers.p2!.consecutiveAbsentYears, 0);

      // Reconnected p2 can now submit commands normally!
      const okCmd = store.submitPlayerCommand(
        gameId,
        'p2',
        { type: 'set_auto_fund_limit', playerId: 'p2', limit: 250 },
        p2Token,
      );
      assert.equal(okCmd.ok, true);

      // Complete the remaining years through Year 12 game_over.
      for (let guard = 0; guard < 250; guard++) {
        store.recordHeartbeat(gameId, 'p1', p1Token);
        store.recordHeartbeat(gameId, 'p2', p2Token);
        const v = store.getViewerPayload(gameId, 'p1', p1Token);
        if (v.publicState.phase === 'game_over') break;
        store.stepBots(gameId);
        store.setReady(gameId, 'p1', true, p1Token);
        store.setReady(gameId, 'p2', true, p2Token);
        const adv = store.advanceStage(gameId, { force: true });
        assert.equal(adv.ok, true);
      }

      const endView = store.getViewerPayload(gameId, 'p1', p1Token);
      assert.equal(endView.publicState.phase, 'game_over');
      assert.equal(endView.replayAvailable, true);

      // Post-game replay export requires a valid participant token and verifies bit-for-bit determinism!
      const noTokReplay = await fetch(`${server.url}/api/games/${gameId}/replay`);
      assert.equal(noTokReplay.status, 401);

      const okReplay = await fetch(`${server.url}/api/games/${gameId}/replay`, {
        headers: { 'X-Seat-Token': p2Token },
      });
      assert.equal(okReplay.status, 200);
      const replayBody = (await okReplay.json()) as { verified: boolean; bundleJson: string };
      assert.equal(replayBody.verified, true);
      const replayed = replayFromBundle(deserializeReplayBundle(replayBody.bundleJson), undefined, true);
      assert.equal(replayed.finalState.phase, 'game_over');
      assert.equal(
        serializeGameState(replayed.finalState),
        serializeGameState(
          replayFromBundle(deserializeReplayBundle(replayBody.bundleJson), undefined, true).finalState,
        ),
      );
    } finally {
      await server.close();
    }
  });

  it('renders Wave 08 multiplayer lobby, room badge, and sanitized Option A delegation notices in real web/app.js', async () => {
    const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
    const js = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

    // Verify all Wave 08 multiplayer and Option A UI controls exist in index.html.
    for (const id of [
      'setup-session-mode',
      'setup-ceo-succession',
      'join-room-code',
      'join-player-name',
      'btn-join-room',
      'rejoin-seat-token',
      'btn-rejoin-room',
      'hud-room-badge',
      'btn-copy-seat-token',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `Missing Wave 08 element id="${id}" in web/index.html`);
    }

    // Run real web/app.js in a minimal DOM harness against a real multiplayer room triggering Option A!
    const store = new WebSessionStore({ nowFn: () => 2_000 });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const created = store.createSession({
        seed: 'w8-ui-option-a',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'human' },
          { id: 'p4', name: 'Devon', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const gameId = created.gameId;
      const roomCode = created.roomCode!;
      const tokens: Record<string, string> = { p1: created.seatToken! };
      for (const id of ['p2', 'p3', 'p4']) {
        tokens[id] = store.joinRoom(roomCode, { seatId: id }).seatToken;
      }

      for (const tileIndex of [1, 2, 5, 6]) {
        const v = store.getViewerPayload(gameId, 'p1', tokens.p1);
        const active = v.publicState.draftOrder[v.publicState.draftCursor]!;
        store.submitPlayerCommand(
          gameId,
          active,
          { type: 'year0_draft_land', playerId: active, tileIndex },
          tokens[active],
        );
      }

      const p1Tile = store
        .getViewerPayload(gameId, 'p1', tokens.p1)
        .publicState.tiles.find((t) => t.ownerCEO === 'p1')!.index;

      // Delegate p1's tile to p2 with secret $137 fixed salary, then flip control to p3.
      const delProp = store.submitPlayerCommand(
        gameId,
        'p1',
        {
          type: 'propose_ceo_delegation',
          proposerId: 'p1',
          counterpartyId: 'p2',
          ownerId: 'p1',
          hiredCeo: 'p2',
          tileIndex: p1Tile,
          expiresYear: 5,
          fixedSalary: 137,
          profitSharePct: 15,
          salaryPaidOnLoss: true,
        },
        tokens.p1,
      );
      assert.equal(delProp.ok, true);
      const delOfferId = delProp.payload.privateState.ownCeoDelegationOffers.at(-1)!.id;
      assert.equal(
        store.submitPlayerCommand(
          gameId,
          'p2',
          { type: 'accept_ceo_delegation', playerId: 'p2', offerId: delOfferId },
          tokens.p2,
        ).ok,
        true,
      );

      const trProp = store.submitPlayerCommand(
        gameId,
        'p1',
        {
          type: 'propose_direct_trade',
          proposerId: 'p1',
          counterpartyId: 'p3',
          sellerId: 'p1',
          buyerId: 'p3',
          tileIndex: p1Tile,
          shareAmount: 6000,
          cashPrice: 120,
        },
        tokens.p1,
      );
      assert.equal(trProp.ok, true);
      const trOfferId = trProp.payload.privateState.ownDirectTradeOffers.at(-1)!.id;
      assert.equal(
        store.submitPlayerCommand(
          gameId,
          'p3',
          { type: 'accept_direct_trade', playerId: 'p3', offerId: trOfferId },
          tokens.p3,
        ).ok,
        true,
      );

      const renderInVm = (viewerId: string, token: string) => {
        const elems = new Map<string, Record<string, unknown>>();
        const makeEl = (id: string) => {
          const classes = new Set<string>();
          const el: Record<string, unknown> = {
            id,
            innerHTML: '',
            textContent: '',
            value: '',
            checked: false,
            disabled: false,
            style: {},
            dataset: {},
            className: '',
            classList: {
              add: (c: string) => classes.add(c),
              remove: (c: string) => classes.delete(c),
              toggle: (c: string, force?: boolean) =>
                force === undefined
                  ? classes.has(c)
                    ? classes.delete(c)
                    : classes.add(c)
                  : force
                    ? classes.add(c)
                    : classes.delete(c),
              contains: (c: string) => classes.has(c),
            },
            addEventListener: () => {},
            querySelectorAll: () => [],
            appendChild: () => {},
            insertBefore: () => {},
            remove: () => {},
          };
          elems.set(id, el);
          return el;
        };
        const getEl = (id: string) => elems.get(id) ?? makeEl(id);
        const sandbox = {
          console,
          Date,
          Math,
          JSON,
          BigInt,
          Set,
          Map,
          Array,
          Object,
          Number,
          String,
          Boolean,
          URL,
          encodeURIComponent,
          setInterval: () => 0,
          clearInterval: () => {},
          setTimeout: () => 0,
          clearTimeout: () => {},
          fetch: async () => ({ status: 200, json: async () => ({ ok: true, games: [] }) }),
          document: {
            getElementById: getEl,
            querySelector: () => makeEl('qs'),
            querySelectorAll: () => [],
            createElement: (tag: string) => makeEl(tag),
          },
          CSS: { escape: (s: string) => s },
        };
        const ctx = vm.createContext(sandbox);
        vm.runInContext(js, ctx);
        const viewPayload = store.getViewerPayload(gameId, viewerId, token);
        vm.runInContext(
          `appState.seatToken = ${JSON.stringify(token)}; applyViewPayload(${JSON.stringify(viewPayload, (_k, v) => (typeof v === 'bigint' ? { __ms_bigint__: v.toString() } : v))});`,
          ctx,
        );
        return {
          roomBadge: String(getEl('hud-room-badge').textContent),
          seatSwitcherHtml: String(getEl('seat-switcher').innerHTML),
          advPanelHtml: String(getEl('advanced-contracts-panel').innerHTML),
        };
      };

      const p3Rendered = renderInVm('p3', tokens.p3!);
      assert.ok(p3Rendered.roomBadge.includes(roomCode), 'Expected room code badge in multiplayer HUD');
      // Multiplayer seat switcher locks other seats (no data-switch-viewer button for p1/p2/p4).
      assert.equal(p3Rendered.seatSwitcherHtml.includes('data-switch-viewer="p1"'), false);
      assert.equal(p3Rendered.seatSwitcherHtml.includes('data-switch-viewer="p2"'), false);
      // Affected new owner p3 sees the sanitized Delegation Notice, without p1's secret $137 salary!
      assert.ok(p3Rendered.advPanelHtml.includes('Delegation Notice:'));
      assert.ok(p3Rendered.advPanelHtml.includes('direct_trade'));
      assert.equal(p3Rendered.advPanelHtml.includes('137'), false);

      // Uninvolved p4 sees NO delegation notice at all!
      const p4Rendered = renderInVm('p4', tokens.p4!);
      assert.equal(p4Rendered.advPanelHtml.includes('Delegation Notice:'), false);
      assert.equal(p4Rendered.advPanelHtml.includes('137'), false);
    } finally {
      await server.close();
    }
  });

  it('supports 5-player and 6-player multiplayer rooms through Year 12 with verified replay', async () => {
    const store = new WebSessionStore({ nowFn: () => 20_000 });
    for (const playerCount of [5, 6] as const) {
      const seats = Array.from({ length: playerCount }, (_, idx) => ({
        id: `p${idx + 1}`,
        name: `Seat ${idx + 1}`,
        kind: (idx < 2 ? 'human' : 'bot') as 'human' | 'bot',
      }));
      const created = store.createSession({
        seed: `w8-mp-${playerCount}p-full`,
        mode: 'multiplayer',
        seats,
        modules: {
          rolesEnabled: true,
          objectivesEnabled: true,
          eventsEnabled: true,
          politicsEnabled: true,
          insuranceEnabled: true,
        },
      });
      const p1Token = created.seatToken!;
      const p2Token = store.joinRoom(created.roomCode!, { seatId: 'p2' }).seatToken;
      const lobby = store.getRoomByCode(created.roomCode!);
      assert.equal(lobby.playerCount, playerCount);
      assert.equal(lobby.claimedHumans, 2);
      assert.equal(lobby.totalHumans, 2);

      for (let guard = 0; guard < 300; guard++) {
        const v1 = store.getViewerPayload(created.gameId, 'p1', p1Token);
        if (v1.publicState.phase === 'game_over') break;
        if (v1.clock.stage === 'year0_draft') {
          const active = v1.publicState.draftOrder[v1.publicState.draftCursor]!;
          if (active === 'p1' || active === 'p2') {
            const open = v1.publicState.tiles.find(
              (t) => t.kind === 'buildable' && (t.district === 'Q1' || t.district === 'Q2') && t.totalShares === 0,
            )!;
            store.submitPlayerCommand(
              created.gameId,
              active,
              { type: 'year0_draft_land', playerId: active, tileIndex: open.index },
              active === 'p1' ? p1Token : p2Token,
            );
            continue;
          }
        } else if (v1.clock.stage === 'year0_role_draft') {
          const active = v1.publicState.roleDraftOrder[v1.publicState.roleDraftCursor]!;
          if (active === 'p1' || active === 'p2') {
            store.submitPlayerCommand(
              created.gameId,
              active,
              { type: 'year0_select_role', playerId: active, role: v1.publicState.availableRoles[0]! },
              active === 'p1' ? p1Token : p2Token,
            );
            continue;
          }
        } else if (v1.clock.stage === 'year0_objective_draft') {
          const v2 = store.getViewerPayload(created.gameId, 'p2', p2Token);
          if (v1.privateState.secretObjective === null) {
            store.submitPlayerCommand(
              created.gameId,
              'p1',
              { type: 'year0_select_objective', playerId: 'p1', objective: v1.privateState.objectiveCandidates[0]! },
              p1Token,
            );
            continue;
          }
          if (v2.privateState.secretObjective === null) {
            store.submitPlayerCommand(
              created.gameId,
              'p2',
              { type: 'year0_select_objective', playerId: 'p2', objective: v2.privateState.objectiveCandidates[0]! },
              p2Token,
            );
            continue;
          }
        }
        store.stepBots(created.gameId);
        store.setReady(created.gameId, 'p1', true, p1Token);
        store.setReady(created.gameId, 'p2', true, p2Token);
        const adv = store.advanceStage(created.gameId, { force: true });
        assert.equal(adv.ok, true);
      }

      const exported = store.exportAndVerifyReplay(created.gameId, { seatToken: p1Token });
      assert.equal(exported.verified, true);
      assert.ok(exported.commandCount > 20);
    }
  });

  it('W8-R1..W8-R6 regression: preserves drafts across SSE (bank, bids, chat, covert, election, autofund), blocks stale HTTP rollbacks, scrubs reconnect tokens, supports gameId & display names, and prevents duplicate Join claims', async () => {
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const store = new WebSessionStore({ nowFn: () => 50_000 });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    const openStreams: Array<{ close(): void }> = [];

    function createClientHarness(baseUrl: string) {
      const nodes = new Map<string, Record<string, unknown>>();
      const panelFields = new Map<string, string[]>();
      const streams: Array<{
        next(): Promise<Record<string, unknown>>;
        close(): void;
      }> = [];
      const sentCommands: unknown[] = [];
      let pendingDelay: {
        readonly suffix: string;
        readonly received: PromiseWithResolvers<unknown>;
        readonly release: PromiseWithResolvers<void>;
      } | null = null;

      function parsePanel(panelId: string, html: string) {
        for (const oldKey of panelFields.get(panelId) ?? []) nodes.delete(oldKey);
        const keys: string[] = [];
        for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
          const key = m[1]!;
          const attrs = m[2]!;
          keys.push(key);
          el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
        }
        for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
          const key = m[1]!;
          const body = m[2]!;
          keys.push(key);
          const opts = [...body.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
          el(key).value = (opts.find((o) => o[2]!.includes('selected')) ?? opts[0])?.[1] ?? '';
        }
        panelFields.set(panelId, keys);
      }

      function el(id: string): Record<string, unknown> {
        if (!nodes.has(id)) {
          const classes = new Set<string>();
          nodes.set(id, {
            id,
            events: {} as Record<string, (e?: unknown) => unknown>,
            value: '',
            disabled: false,
            style: {},
            children: [],
            dataset: {},
            set innerHTML(html: string) {
              (this as Record<string, unknown>)._html = html;
              if (
                [
                  'banking-panel',
                  'tile-actions-card',
                  'autofund-card',
                  'chat-panel',
                  'politics-panel',
                  'covert-panel',
                ].includes(id)
              ) {
                parsePanel(id, html);
              }
            },
            get innerHTML() {
              return String((this as Record<string, unknown>)._html ?? '');
            },
            classList: {
              add: (c: string) => classes.add(c),
              remove: (c: string) => classes.delete(c),
              toggle: (c: string, f?: boolean) =>
                f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c),
              contains: (c: string) => classes.has(c),
            },
            addEventListener(type: string, fn: (e?: unknown) => unknown) {
              ((this as Record<string, unknown>).events as Record<string, (e?: unknown) => unknown>)[type] = fn;
            },
            appendChild(child: unknown) {
              ((this as Record<string, unknown>).children as unknown[]).push(child);
            },
            querySelectorAll: () => [],
            remove: () => {},
            insertBefore: () => {},
            replaceChildren: () => {},
          });
        }
        return nodes.get(id)!;
      }

      class MockEventSource {
        readonly req: Promise<Response>;
        reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        buf = '';
        readonly decoder = new TextDecoder();
        listeners: Record<string, (evt: { data: string }) => void> = {};
        onopen?: () => void;
        onerror?: () => void;

        constructor(path: string) {
          this.req = fetch(baseUrl + path);
          const handle = {
            next: () => this.next(),
            close: () => this.close(),
          };
          streams.push(handle);
          openStreams.push(handle);
        }
        addEventListener(name: string, fn: (evt: { data: string }) => void) {
          this.listeners[name] = fn;
        }
        close() {
          this.reader?.cancel().catch(() => {});
        }
        async next(): Promise<Record<string, unknown>> {
          if (!this.reader) {
            const res = await this.req;
            assert.equal(res.status, 200);
            this.reader = res.body!.getReader();
            this.onopen?.();
          }
          for (;;) {
            const sep = this.buf.indexOf('\n\n');
            if (sep === -1) {
              const chunk = await this.reader.read();
              assert.ok(!chunk.done, 'SSE stream closed unexpectedly');
              this.buf += this.decoder.decode(chunk.value, { stream: true });
              continue;
            }
            const raw = this.buf.slice(0, sep);
            this.buf = this.buf.slice(sep + 2);
            if (!raw.includes('event: state')) continue;
            const dataStr = raw.match(/^data: (.+)$/m)![1]!;
            this.listeners.state?.({ data: dataStr });
            return JSON.parse(dataStr) as Record<string, unknown>;
          }
        }
      }

      const ctx = vm.createContext({
        document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
        EventSource: MockEventSource,
        CSS: { escape: (s: string) => s },
        setTimeout: () => 0,
        clearTimeout: () => {},
        setInterval: () => 0,
        clearInterval: () => {},
        async fetch(path: string, opts?: RequestInit) {
          if (path === '/api/games' && !opts?.body) {
            return { status: 200, json: async () => ({ ok: true, games: [] }) };
          }
          const res = await fetch(baseUrl + path, opts);
          const data = await res.json();
          if (path.endsWith('/command') && typeof opts?.body === 'string') {
            sentCommands.push(JSON.parse(opts.body).command);
          }
          if (pendingDelay && path.endsWith(pendingDelay.suffix)) {
            const d = pendingDelay;
            pendingDelay = null;
            d.received.resolve(data);
            await d.release.promise;
          }
          return { status: res.status, json: async () => data };
        },
      });

      vm.runInContext(
        `${appCode}\nObject.assign(globalThis, { _state: appState, _act: handleDeskAction, _join: joinMultiplayerRoom, _rejoin: rejoinMultiplayerRoom, _refresh: refreshCurrentView });`,
        ctx,
      );

      const edit = (id: string, value: string | number) => {
        const target = el(id);
        target.value = String(value);
        const listeners = (el('.desk-column').events as Record<string, (e: unknown) => void>);
        listeners.input?.({ target });
        listeners.change?.({ target });
      };

      return {
        el,
        edit,
        sentCommands,
        state: ctx._state as Record<string, unknown>,
        act: (action: string) => (ctx._act as (btn: unknown) => Promise<void>)({ dataset: { action } }),
        join: (code: string, name = '') => (ctx._join as (c: string, n?: string) => Promise<boolean>)(code, name),
        rejoin: (code: string, token: string) => (ctx._rejoin as (c: string, t: string) => Promise<boolean>)(code, token),
        refresh: () => (ctx._refresh as () => Promise<boolean>)(),
        click: (id: string) =>
          ((el(id).events as Record<string, () => unknown>).click?.()),
        nextSse: () => streams.at(-1)!.next(),
        delay: (suffix: string) => {
          pendingDelay = {
            suffix,
            received: Promise.withResolvers(),
            release: Promise.withResolvers(),
          };
          return pendingDelay;
        },
      };
    }

    try {
      const created = store.createSession({
        seed: 'w8-r2-client-reg',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'human' },
          { id: 'p4', name: 'Devon', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const { gameId, roomCode } = created;
      const p1Token = created.seatToken!;

      // W8-R4 + W8-R5 + W8-R6: Join using printed gameId (`game-0001`), verify double-Join claims only ONE seat,
      // and verify retry after a failed room code works cleanly!
      const c2 = createClientHarness(server.url);
      assert.equal(await c2.join('NONEXISTENT', 'Bao'), false);
      assert.equal(c2.el('btn-join-room').disabled, false, 'Retry must stay enabled after failed Join');

      const joinGate = c2.delay('/join');
      const j1 = c2.join(gameId, 'Bao');
      await joinGate.received.promise;
      assert.equal(c2.el('btn-join-room').disabled, true, 'Join button must disable while admission is in flight');
      const j2 = c2.join(gameId, 'Bao');
      joinGate.release.resolve();
      const [res1, res2] = await Promise.all([j1, j2]);
      assert.equal(res1, true);
      assert.equal(res2, false);
      assert.equal((await c2.nextSse()).viewerId, 'p2');
      const p2Token = String(c2.state.seatToken);

      // Distinct clients c3 and c4 can join concurrently using room code and gameId!
      const c3 = createClientHarness(server.url);
      const c4 = createClientHarness(server.url);
      const [ok3, ok4] = await Promise.all([c3.join(roomCode!.toLowerCase(), 'Celine'), c4.join(gameId, 'Dario')]);
      assert.equal(ok3, true);
      assert.equal(ok4, true);
      await Promise.all([c3.nextSse(), c4.nextSse()]);
      const p3Token = String(c3.state.seatToken);
      const p4Token = String(c4.state.seatToken);

      // Verify only one seat claimed by Bao, and all 4 seats claimed cleanly.
      const lobby = store.getRoomByCode(gameId);
      assert.equal(lobby.claimedHumans, 4);
      assert.deepEqual(
        lobby.seats.filter((s) => s.name === 'Bao').map((s) => s.id),
        ['p2'],
      );

      // W8-R3 + W8-R4: Host reconnects using gameId via Lobby form; failed rejoin AND successful rejoin
      // both clear #rejoin-seat-token, and Back to Lobby leaves it empty.
      const c1 = createClientHarness(server.url);
      c1.el('join-room-code').value = gameId;
      c1.el('rejoin-seat-token').value = 'wrong-token';
      await c1.click('btn-rejoin-room');
      assert.equal(c1.el('rejoin-seat-token').value, '', 'Failed reconnect must clear token input');

      c1.el('join-room-code').value = gameId;
      c1.el('rejoin-seat-token').value = p1Token;
      await c1.click('btn-rejoin-room');
      assert.equal(c1.el('rejoin-seat-token').value, '', 'Successful reconnect must clear token input immediately');
      assert.equal((await c1.nextSse()).viewerId, 'p1');

      // W8-R5: Consistent display names ("Bao") across host roster, center standings, and DM menu!
      assert.ok(String(c1.el('seat-switcher').innerHTML).includes('Bao'));
      assert.ok(String(c1.el('standings-tbody').innerHTML).includes('Bao'));
      assert.ok(String(c1.el('chat-panel').innerHTML).includes('Private DM → Bao (p2)'));

      // Complete Year 0 draft cleanly so we enter Year 1 Phase 2.
      const tokBySeat: Record<string, string> = { p1: p1Token, p2: p2Token, p3: p3Token, p4: p4Token };
      for (const tileIndex of [1, 2, 5, 6]) {
        const cur = store.getViewerPayload(gameId, 'p1', p1Token);
        const active = cur.publicState.draftOrder[cur.publicState.draftCursor]!;
        assert.equal(
          store.submitPlayerCommand(
            gameId,
            active,
            { type: 'year0_draft_land', playerId: active, tileIndex },
            tokBySeat[active],
          ).ok,
          true,
        );
        await c1.nextSse();
      }

      // W8-R1a/b/c + autofund + blank-clear preservation across live remote SSE update!
      c1.state.selectedTileIndex = 3;
      await c1.refresh();
      c1.edit('bank-amount', 163);
      c1.edit('input-primary-bid', '');
      c1.edit('input-backup-tile', 7);
      c1.edit('input-backup-bid', 360);
      c1.edit('input-autofund-limit', 425);
      c1.edit('chat-recipient', 'p3');
      c1.edit('chat-input', 'Draft DM to Celine');

      // Remote p2 marks Ready -> pushes live SSE frame to c1!
      store.setReady(gameId, 'p2', true, p2Token);
      await c1.nextSse();

      assert.equal(c1.el('bank-amount').value, '163');
      assert.equal(c1.el('input-primary-bid').value, '', 'Cleared blank primary bid must stay blank across SSE');
      assert.equal(c1.el('input-backup-tile').value, '7');
      assert.equal(c1.el('input-backup-bid').value, '360');
      assert.equal(c1.el('input-autofund-limit').value, '425');
      assert.equal(c1.el('chat-recipient').value, 'p3');
      assert.equal(c1.el('chat-input').value, 'Draft DM to Celine');

      // Submitting blank primary bid sends ZERO command; restoring valid 345 submits exact bid+backup.
      await c1.act('submit-sealed-bid');
      assert.equal(c1.sentCommands.length, 0);
      c1.edit('input-primary-bid', 345);
      await c1.act('submit-sealed-bid');
      await c1.nextSse();
      assert.deepEqual(c1.sentCommands.at(-1), {
        type: 'submit_sealed_bid',
        playerId: 'p1',
        primaryTile: 3,
        primaryBid: 345,
        backupTile: 7,
        backupBid: 360,
      });

      // Sending DM clears message text while keeping recipient private to p3 only.
      await c1.act('send-chat');
      await c1.nextSse();
      assert.equal(c1.el('chat-input').value, '');
      assert.equal(c1.el('chat-recipient').value, 'p3');
      assert.equal(store.getViewerPayload(gameId, 'p2', p2Token).chatMessages.length, 0);
      assert.equal(store.getViewerPayload(gameId, 'p3', p3Token).chatMessages.length, 1);

      // W8-R2: Delayed /view refresh cannot roll back newer live SSE cash after bank_borrow!
      const viewGate = c1.delay('/view?viewer=p1');
      const slowRefresh = c1.refresh();
      await viewGate.received.promise;
      await c1.act('bank-borrow');
      const afterBorrow = await c1.nextSse();
      const expectedCash = (afterBorrow.privateState as { cash: number }).cash;
      assert.equal((afterBorrow.privateState as { bankDebt: number }).bankDebt, 163);
      viewGate.release.resolve();
      await slowRefresh;
      assert.equal(
        ((c1.state.view as Record<string, unknown>).privateState as { cash: number }).cash,
        expectedCash,
      );

      // W8-R3: Back to Lobby clears in-memory seatToken and keeps #rejoin-seat-token empty.
      c1.click('btn-back-lobby');
      assert.equal(c1.state.seatToken, null);
      assert.equal(c1.el('rejoin-seat-token').value, '');
    } finally {
      for (const s of openStreams) s.close();
      await server.close();
    }
  });

  it('W8-R1 & W8-R6 related UI audit: preserves Year 4 election & decree drafts across SSE, rejects invalid covert/decree targets without silent fallback, resets transient drafts on phase change, and blocks mixed Join button races', async () => {
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const store = new WebSessionStore({ nowFn: () => 80_000 });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    const openStreams: Array<{ close(): void }> = [];

    const makeHarness = () => {
      const nodes = new Map<string, Record<string, unknown>>();
      const panelFields = new Map<string, string[]>();
      const streams: Array<{ next(): Promise<Record<string, unknown>>; close(): void }> = [];
      const sentCommands: unknown[] = [];
      let pendingDelay: {
        readonly suffix: string;
        readonly received: PromiseWithResolvers<unknown>;
        readonly release: PromiseWithResolvers<void>;
      } | null = null;

      function parsePanel(panelId: string, html: string) {
        for (const oldKey of panelFields.get(panelId) ?? []) nodes.delete(oldKey);
        const keys: string[] = [];
        for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
          keys.push(m[1]!);
          el(m[1]!).value = m[2]!.match(/value="([^"]*)"/)?.[1] ?? '';
        }
        for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
          keys.push(m[1]!);
          const opts = [...m[2]!.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
          el(m[1]!).value = (opts.find((o) => o[2]!.includes('selected')) ?? opts[0])?.[1] ?? '';
        }
        panelFields.set(panelId, keys);
      }

      function el(id: string): Record<string, unknown> {
        if (!nodes.has(id)) {
          const classes = new Set<string>();
          nodes.set(id, {
            id,
            events: {} as Record<string, (e?: unknown) => unknown>,
            value: '',
            disabled: false,
            style: {},
            children: [],
            dataset: {},
            set innerHTML(html: string) {
              (this as Record<string, unknown>)._html = html;
              if (['banking-panel', 'tile-actions-card', 'politics-panel', 'covert-panel'].includes(id)) {
                parsePanel(id, html);
              }
            },
            get innerHTML() {
              return String((this as Record<string, unknown>)._html ?? '');
            },
            classList: {
              add: (c: string) => classes.add(c),
              remove: (c: string) => classes.delete(c),
              toggle: (c: string, f?: boolean) =>
                f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c),
              contains: (c: string) => classes.has(c),
            },
            addEventListener(type: string, fn: (e?: unknown) => unknown) {
              ((this as Record<string, unknown>).events as Record<string, (e?: unknown) => unknown>)[type] = fn;
            },
            appendChild(child: unknown) {
              ((this as Record<string, unknown>).children as unknown[]).push(child);
            },
            querySelectorAll: () => [],
            remove: () => {},
            insertBefore: () => {},
            replaceChildren: () => {},
          });
        }
        return nodes.get(id)!;
      }

      class MockEventSource {
        readonly req: Promise<Response>;
        reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        buf = '';
        readonly decoder = new TextDecoder();
        listeners: Record<string, (evt: { data: string }) => void> = {};
        onopen?: () => void;
        constructor(path: string) {
          this.req = fetch(server.url + path);
          const h = { next: () => this.next(), close: () => this.close() };
          streams.push(h);
          openStreams.push(h);
        }
        addEventListener(name: string, fn: (evt: { data: string }) => void) {
          this.listeners[name] = fn;
        }
        close() {
          this.reader?.cancel().catch(() => {});
        }
        async next(): Promise<Record<string, unknown>> {
          if (!this.reader) {
            const res = await this.req;
            assert.equal(res.status, 200);
            this.reader = res.body!.getReader();
            this.onopen?.();
          }
          for (;;) {
            const sep = this.buf.indexOf('\n\n');
            if (sep === -1) {
              const chunk = await this.reader.read();
              assert.ok(!chunk.done);
              this.buf += this.decoder.decode(chunk.value, { stream: true });
              continue;
            }
            const raw = this.buf.slice(0, sep);
            this.buf = this.buf.slice(sep + 2);
            if (!raw.includes('event: state')) continue;
            const dataStr = raw.match(/^data: (.+)$/m)![1]!;
            this.listeners.state?.({ data: dataStr });
            return JSON.parse(dataStr) as Record<string, unknown>;
          }
        }
      }

      const ctx = vm.createContext({
        document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
        EventSource: MockEventSource,
        CSS: { escape: (s: string) => s },
        setTimeout: () => 0,
        clearTimeout: () => {},
        setInterval: () => 0,
        clearInterval: () => {},
        async fetch(path: string, opts?: RequestInit) {
          if (path === '/api/games' && !opts?.body) {
            return { status: 200, json: async () => ({ ok: true, games: [] }) };
          }
          const res = await fetch(server.url + path, opts);
          const data = await res.json();
          if (path.endsWith('/command') && typeof opts?.body === 'string') {
            sentCommands.push(JSON.parse(opts.body).command);
          }
          if (pendingDelay && path.endsWith(pendingDelay.suffix)) {
            const d = pendingDelay;
            pendingDelay = null;
            d.received.resolve(data);
            await d.release.promise;
          }
          return { status: res.status, json: async () => data };
        },
      });

      vm.runInContext(
        `${appCode}\nObject.assign(globalThis, { _state: appState, _act: handleDeskAction, _rejoin: rejoinMultiplayerRoom });`,
        ctx,
      );

      const edit = (id: string, value: string | number) => {
        const target = el(id);
        target.value = String(value);
        const listeners = el('.desk-column').events as Record<string, (e: unknown) => void>;
        listeners.input?.({ target });
        listeners.change?.({ target });
      };

      return {
        el,
        edit,
        sentCommands,
        state: ctx._state as Record<string, unknown>,
        act: (action: string) => (ctx._act as (btn: unknown) => Promise<void>)({ dataset: { action } }),
        rejoin: (code: string, tok: string) =>
          (ctx._rejoin as (c: string, t: string) => Promise<boolean>)(code, tok),
        nextSse: () => streams.at(-1)!.next(),
        waitSse: async (pred: (frame: Record<string, unknown>) => boolean, maxFrames = 20) => {
          for (let i = 0; i < maxFrames; i++) {
            const frame = await streams.at(-1)!.next();
            if (pred(frame)) return frame;
          }
          throw new Error('Timed out waiting for matching SSE frame');
        },
        delay: (suffix: string) => {
          pendingDelay = {
            suffix,
            received: Promise.withResolvers(),
            release: Promise.withResolvers(),
          };
          return pendingDelay;
        },
      };
    };

    try {
      const created = store.createSession({
        seed: 'w8-r2-audit-pol',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'human' },
          { id: 'p4', name: 'Devon', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: true },
      });
      const { gameId, roomCode } = created;
      const tokens: Record<string, string> = { p1: created.seatToken! };

      // Mixed Join entry point race: click #btn-join-room then immediately click .btn-join-mp-room in active-sessions-list.
      const joinClient = makeHarness();
      joinClient.el('join-room-code').value = roomCode!;
      joinClient.el('join-player-name').value = 'Riley';
      const gate = joinClient.delay('/join');
      const clickBtn = (joinClient.el('btn-join-room').events as Record<string, () => Promise<boolean>>).click!();
      await gate.received.promise;
      const clickList = (
        joinClient.el('active-sessions-list').events as Record<string, (e: unknown) => Promise<void>>
      ).click!({
        target: { closest: (sel: string) => (sel === '.btn-join-mp-room' ? { dataset: { roomCode } } : null) },
      });
      gate.release.resolve();
      await Promise.all([clickBtn, clickList]);
      assert.equal((await joinClient.nextSse()).viewerId, 'p2');
      tokens.p2 = String(joinClient.state.seatToken);
      assert.equal(store.getRoomByCode(roomCode!).claimedHumans, 2, 'Mixed Join clicks must claim only 1 seat');

      tokens.p3 = store.joinRoom(roomCode!, { seatId: 'p3' }).seatToken;
      tokens.p4 = store.joinRoom(roomCode!, { seatId: 'p4' }).seatToken;

      // Advance cleanly to Year 4 Phase 1 Election.
      for (const tileIndex of [1, 2, 5, 6]) {
        const cur = store.getViewerPayload(gameId, 'p1', tokens.p1);
        const active = cur.publicState.draftOrder[cur.publicState.draftCursor]!;
        assert.equal(
          store.submitPlayerCommand(
            gameId,
            active,
            { type: 'year0_draft_land', playerId: active, tileIndex },
            tokens[active],
          ).ok,
          true,
        );
      }
      for (let y = 1; y <= 3; y++) {
        for (const id of ['p1', 'p2', 'p3', 'p4']) store.setReady(gameId, id, true, tokens[id]);
        assert.equal(store.advanceStage(gameId).ok, true);
        for (const id of ['p1', 'p2', 'p3', 'p4']) store.setReady(gameId, id, true, tokens[id]);
        assert.equal(store.advanceStage(gameId).ok, true);
      }

      const hostClient = makeHarness();
      assert.equal(await hostClient.rejoin(roomCode!, tokens.p1!), true);
      const y4Init = await hostClient.nextSse();
      assert.equal((y4Init.clock as { stage: string }).stage, 'phase1_election');

      // Edit election candidate & spend, then receive a live remote SSE update from p2 clicking Ready.
      hostClient.edit('election-candidate', 'p1');
      hostClient.edit('election-spend', '400');
      store.setReady(gameId, 'p2', true, tokens.p2);
      await hostClient.nextSse();
      assert.equal(hostClient.el('election-candidate').value, 'p1');
      assert.equal(hostClient.el('election-spend').value, '400');

      // Cast p1's ballot and resolve Year 4 election so p1 wins Mayor -> Phase 1 Decrees!
      await hostClient.act('submit-election-ballot');
      await hostClient.nextSse();
      assert.deepEqual(hostClient.sentCommands.at(-1), {
        type: 'submit_election_bid',
        playerId: 'p1',
        candidateId: 'p1',
        campaignSpend: 400,
      });
      for (const id of ['p1', 'p2', 'p3', 'p4']) store.setReady(gameId, id, true, tokens[id]);
      assert.equal(store.advanceStage(gameId).ok, true);
      const decFrame = await hostClient.waitSse(
        (f) => (f.clock as { stage: string }).stage === 'phase1_decrees',
      );
      assert.equal((decFrame.clock as { stage: string }).stage, 'phase1_decrees');

      // Edit Mayor decree draft (stimulus $350), trigger live SSE Ready from p3 -> draft must survive!
      hostClient.edit('decree-kind', 'stimulus');
      hostClient.edit('decree-amount', '350');
      store.setReady(gameId, 'p3', true, tokens.p3);
      await hostClient.nextSse();
      assert.equal(hostClient.el('decree-kind').value, 'stimulus');
      assert.equal(hostClient.el('decree-amount').value, '350');

      // Mismatched decree target (`subsidy` with target `-2`) must be rejected with zero outgoing command!
      const cmdCountBeforeBadDecree = hostClient.sentCommands.length;
      hostClient.edit('decree-kind', 'subsidy');
      hostClient.edit('decree-target', '-2');
      await hostClient.act('issue-decree');
      assert.equal(hostClient.sentCommands.length, cmdCountBeforeBadDecree);

      // Open Phase 2 and verify invalid covert target (player target selected for security) is rejected cleanly!
      store.setReady(gameId, 'p1', true, tokens.p1);
      assert.equal(store.advanceStage(gameId).ok, true);
      await hostClient.waitSse((f) => (f.clock as { stage: string }).stage === 'phase2_negotiation');
      const cmdCountBeforeBadCovert = hostClient.sentCommands.length;
      hostClient.edit('covert-kind', 'security');
      hostClient.edit('covert-target', 'player:p2');
      await hostClient.act('submit-covert');
      assert.equal(hostClient.sentCommands.length, cmdCountBeforeBadCovert);

      // Verify phase change resets stale transient bank amount on advancing to Year 4 Phase 3!
      hostClient.edit('bank-amount', '333');
      for (const id of ['p1', 'p2', 'p3', 'p4']) store.setReady(gameId, id, true, tokens[id]);
      assert.equal(store.advanceStage(gameId).ok, true); // settle_year -> phase3_complete
      await hostClient.waitSse((f) => (f.clock as { stage: string }).stage === 'phase3_complete');
      assert.equal(hostClient.el('bank-amount').value, '200', 'Phase change must reset transient bank draft');
    } finally {
      for (const s of openStreams) s.close();
      await server.close();
    }
  });

  it('W8-R1e regression: prevents silent tile substitution on direct trade, conditional construction, CEO delegation, and P2P collateral across live SSE updates', async () => {
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

    const runScenario = async (
      kind: 'trade' | 'contract' | 'delegation' | 'p2p',
      keepControl: boolean,
    ) => {
      const store = new WebSessionStore({ nowFn: () => 1_000 });
      const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
      const openStreams: Array<{ close(): void }> = [];
      try {
        const created = store.createSession({
          seed: `w8-r3-r1e-${kind}-${keepControl ? 'keep' : 'loss'}`,
          mode: 'multiplayer',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
          modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        });
        const { gameId, roomCode } = created;
        const tokens: Record<string, string> = { p1: created.seatToken! };
        for (const id of ['p2', 'p3', 'p4']) {
          tokens[id] = store.joinRoom(roomCode!, { seatId: id }).seatToken;
        }
        const plots: Record<string, number> = { p1: 1, p2: 2, p3: 5, p4: 6 };
        const draftOrder = store.getViewerPayload(gameId, 'p1', tokens.p1).publicState.draftOrder;
        for (const pid of draftOrder) {
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              pid,
              { type: 'year0_draft_land', playerId: pid, tileIndex: plots[pid]! },
              tokens[pid],
            ).ok,
            true,
          );
        }

        const transferShares = (sellerId: string, buyerId: string, tileIndex: number, shareAmount: number) => {
          const prop = store.submitPlayerCommand(
            gameId,
            sellerId,
            {
              type: 'propose_direct_trade',
              proposerId: sellerId,
              counterpartyId: buyerId,
              sellerId,
              buyerId,
              tileIndex,
              shareAmount,
              cashPrice: 100,
            },
            tokens[sellerId],
          );
          assert.equal(prop.ok, true);
          const offerId = prop.payload.privateState.ownDirectTradeOffers.at(-1)!.id;
          const acc = store.submitPlayerCommand(
            gameId,
            buyerId,
            { type: 'accept_direct_trade', playerId: buyerId, offerId },
            tokens[buyerId],
          );
          assert.equal(acc.ok, true);
        };

        const owner = kind === 'delegation' ? 'p1' : 'p2';
        const originalTile = owner === 'p1' ? 1 : 2;
        transferShares('p3', owner, 5, 10_000);

        const nodes = new Map<string, Record<string, unknown>>();
        const panelKeys = new Map<string, string[]>();
        const sentCommands: Record<string, unknown>[] = [];
        const streams: Array<{ next(): Promise<Record<string, unknown>>; close(): void }> = [];

        const el = (id: string): Record<string, unknown> => {
          if (!nodes.has(id)) {
            nodes.set(id, {
              id,
              value: '',
              checked: false,
              disabled: false,
              dataset: {},
              style: {},
              events: {} as Record<string, (e?: unknown) => unknown>,
              children: [] as unknown[],
              set innerHTML(html: string) {
                this._html = html;
                if (
                  [
                    'direct-trade-panel',
                    'conditional-contract-panel',
                    'p2p-loan-panel',
                    'advanced-contracts-panel',
                  ].includes(id)
                ) {
                  for (const old of panelKeys.get(id) ?? []) nodes.delete(old);
                  const keys: string[] = [];
                  for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
                    const key = m[1]!;
                    const attrs = m[2] ?? '';
                    keys.push(key);
                    el(key).checked = /\bchecked\b/.test(attrs);
                    el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
                  }
                  for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
                    const key = m[1]!;
                    const opts = m[2] ?? '';
                    keys.push(key);
                    const matches = [...opts.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
                    el(key).value = (matches.find((o) => (o[2] ?? '').includes('selected')) ?? matches[0])?.[1] ?? '';
                  }
                  panelKeys.set(id, keys);
                }
              },
              get innerHTML() {
                return String(this._html ?? '');
              },
              classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
              addEventListener(type: string, fn: (e?: unknown) => unknown) {
                (this.events as Record<string, (e?: unknown) => unknown>)[type] = fn;
              },
              appendChild(child: unknown) {
                (this.children as unknown[]).push(child);
              },
              querySelectorAll: () => [],
              remove() {},
              insertBefore() {},
              replaceChildren() {},
            });
          }
          return nodes.get(id)!;
        };

        class MockEventSource {
          listeners: Record<string, (ev: { data: string }) => void> = {};
          onopen: (() => void) | null = null;
          onerror: (() => void) | null = null;
          req: Promise<Response>;
          reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
          buf = '';
          dec = new TextDecoder();
          constructor(path: string) {
            this.req = fetch(server.url + path);
            streams.push(this);
            openStreams.push(this);
          }
          addEventListener(type: string, fn: (ev: { data: string }) => void) {
            this.listeners[type] = fn;
          }
          close() {
            this.reader?.cancel().catch(() => {});
          }
          async next(): Promise<Record<string, unknown>> {
            if (!this.reader) {
              const res = await this.req;
              assert.equal(res.status, 200);
              this.reader = res.body!.getReader();
              this.onopen?.();
            }
            for (;;) {
              const sep = this.buf.indexOf('\n\n');
              if (sep === -1) {
                const chunk = await this.reader.read();
                assert.equal(chunk.done, false);
                this.buf += this.dec.decode(chunk.value, { stream: true });
                continue;
              }
              const raw = this.buf.slice(0, sep);
              this.buf = this.buf.slice(sep + 2);
              if (!raw.includes('event: state')) continue;
              const dataStr = raw.match(/^data: (.+)$/m)![1]!;
              this.listeners.state?.({ data: dataStr });
              return JSON.parse(dataStr) as Record<string, unknown>;
            }
          }
        }

        const ctx = vm.createContext({
          document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
          EventSource: MockEventSource,
          CSS: { escape: (s: string) => s },
          setTimeout: () => 0,
          clearTimeout: () => {},
          setInterval: () => 0,
          clearInterval: () => {},
          async fetch(path: string, opts?: RequestInit) {
            if (path === '/api/games' && !opts?.body) {
              return { status: 200, json: async () => ({ ok: true, games: [] }) };
            }
            const res = await fetch(server.url + path, opts);
            const data = await res.json();
            if (path.endsWith('/command') && typeof opts?.body === 'string') {
              sentCommands.push(JSON.parse(opts.body).command);
            }
            return { status: res.status, json: async () => data };
          },
        });
        vm.runInContext(
          `${appCode}\nObject.assign(globalThis, { _act: handleDeskAction, _rejoin: rejoinMultiplayerRoom });`,
          ctx,
        );

        const edit = (id: string, value: string | number) => {
          const target = el(id);
          target.value = String(value);
          const listeners = el('.desk-column').events as Record<string, (e: unknown) => void>;
          listeners.input?.({ target });
          listeners.change?.({ target });
        };

        assert.equal(
          await (ctx._rejoin as (c: string, t: string) => Promise<boolean>)(roomCode!, tokens.p1!),
          true,
        );
        await streams.at(-1)!.next();

        let tileInputId = '';
        let actionName = '';
        if (kind === 'trade') {
          edit('trade-role', 'buy');
          edit('trade-counterparty', 'p2');
          edit('trade-shares', 1500);
          edit('trade-price', 325);
          tileInputId = 'trade-tile';
          actionName = 'propose-trade';
        } else if (kind === 'contract') {
          edit('contract-role', 'funder');
          edit('contract-counterparty', 'p2');
          edit('contract-building-type', 'R');
          edit('contract-funder-amount', 200);
          tileInputId = 'contract-tile';
          actionName = 'propose-contract';
        } else if (kind === 'delegation') {
          edit('del-hired-ceo', 'p2');
          edit('del-salary', 130);
          edit('del-profit-pct', 11);
          edit('del-expires', 5);
          tileInputId = 'del-tile';
          actionName = 'propose-delegation';
        } else {
          edit('p2p-role', 'lender');
          edit('p2p-counterparty', 'p2');
          edit('p2p-principal', 400);
          edit('p2p-rate', 8);
          edit('p2p-maturity', 6);
          edit('p2p-collat-shares', 2500);
          tileInputId = 'p2p-collat-tile';
          actionName = 'propose-p2p';
        }
        edit(tileInputId, originalTile);
        assert.equal(el(tileInputId).value, String(originalTile));

        // Transfer either 100 shares (control) or all 10,000 shares (loss of tile) to p4 and consume both SSE frames.
        transferShares(owner, 'p4', originalTile, keepControl ? 100 : 10_000);
        await streams.at(-1)!.next();
        await streams.at(-1)!.next();

        const displayedBeforeClick = el(tileInputId).value;
        await (ctx._act as (btn: unknown) => Promise<void>)({ dataset: { action: actionName } });

        if (keepControl) {
          assert.equal(displayedBeforeClick, String(originalTile));
          assert.equal(sentCommands.length, 1);
          if (kind === 'p2p') {
            const pledged = sentCommands[0]!.pledgedCollateral as Array<{ tileIndex: number }>;
            assert.equal(pledged[0]?.tileIndex, originalTile);
          } else {
            assert.equal(sentCommands[0]!.tileIndex, originalTile);
          }
          return;
        }

        // Loss of selected tile: MUST NOT silently substitute tile 5 or send any command!
        assert.notEqual(displayedBeforeClick, '5');
        assert.equal(sentCommands.length, 0, `${kind} must send zero commands before explicit reselection`);

        // Edited terms must survive while user explicitly reselects replacement tile 5 and submits.
        edit(tileInputId, 5);
        await (ctx._act as (btn: unknown) => Promise<void>)({ dataset: { action: actionName } });
        assert.equal(sentCommands.length, 1, `${kind} must send exactly one command after explicit reselection`);
        if (kind === 'p2p') {
          const pledged = sentCommands[0]!.pledgedCollateral as Array<{ tileIndex: number }>;
          assert.equal(pledged[0]?.tileIndex, 5);
          assert.equal(sentCommands[0]!.principal, 400);
        } else {
          assert.equal(sentCommands[0]!.tileIndex, 5);
        }
      } finally {
        for (const s of openStreams) s.close();
        await server.close();
      }
    };

    for (const kind of ['trade', 'contract', 'delegation', 'p2p'] as const) {
      await runScenario(kind, true);
      await runScenario(kind, false);
    }
  });

  it('W8-R1f, W8-R2a & W8-R6a regression: preserves newer chat drafts across delayed acks, blocks backward same-revision clocks while allowing pause/resume & stage resets, and guards pending Join against competing Hotseat Open', async () => {
    let serverNow = 1_000;
    const store = new WebSessionStore({ nowFn: () => serverNow });
    const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
    const openStreams: Array<{ close(): void }> = [];
    const inFlightFetches = new Set<Promise<unknown>>();

    const makeHarness = () => {
      const nodes = new Map<string, Record<string, unknown>>();
      const panelKeys = new Map<string, string[]>();
      const rowButtons = new Map<string, { dataset: Record<string, string>; disabled: boolean }>();
      const streams: Array<{ next(): Promise<Record<string, unknown>>; close(): void }> = [];
      let wallClock = 500_000;
      let pendingDelay:
        | {
            suffix: string;
            received: PromiseWithResolvers<unknown>;
            release: PromiseWithResolvers<void>;
          }
        | null = null;

      const el = (id: string): Record<string, unknown> => {
        if (!nodes.has(id)) {
          nodes.set(id, {
            id,
            value: '',
            textContent: '',
            disabled: false,
            dataset: {},
            style: {},
            events: {} as Record<string, (e?: unknown) => unknown>,
            children: [] as unknown[],
            set innerHTML(html: string) {
              this._html = html;
              if (id === 'active-sessions-list') {
                rowButtons.clear();
                for (const m of html.matchAll(
                  /<button class="[^"]*\b(btn-join-session|btn-join-mp-room)"([^>]*)>/g,
                )) {
                  const cls = m[1]!;
                  const attrs = m[2] ?? '';
                  const dataset: Record<string, string> = {};
                  for (const d of attrs.matchAll(/data-([a-z-]+)="([^"]*)"/g)) {
                    const key = d[1]!;
                    const val = d[2] ?? '';
                    dataset[key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = val;
                  }
                  rowButtons.set(`.${cls}`, { dataset, disabled: /\bdisabled\b/.test(attrs) });
                }
              }
              if (['banking-panel', 'chat-panel'].includes(id)) {
                for (const old of panelKeys.get(id) ?? []) nodes.delete(old);
                const keys: string[] = [];
                for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
                  const key = m[1]!;
                  const attrs = m[2] ?? '';
                  keys.push(key);
                  el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
                }
                for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
                  const key = m[1]!;
                  const opts = m[2] ?? '';
                  keys.push(key);
                  const matches = [...opts.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
                  el(key).value = (matches.find((o) => (o[2] ?? '').includes('selected')) ?? matches[0])?.[1] ?? '';
                }
                panelKeys.set(id, keys);
              }
            },
            get innerHTML() {
              return String(this._html ?? '');
            },
            classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
            addEventListener(type: string, fn: (e?: unknown) => unknown) {
              (this.events as Record<string, (e?: unknown) => unknown>)[type] = fn;
            },
            appendChild(child: unknown) {
              (this.children as unknown[]).push(child);
            },
            querySelectorAll: () => [],
            remove() {},
            insertBefore() {},
            replaceChildren() {},
          });
        }
        return nodes.get(id)!;
      };

      class MockEventSource {
        listeners: Record<string, (ev: { data: string }) => void> = {};
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        req: Promise<Response>;
        reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        buf = '';
        dec = new TextDecoder();
        constructor(path: string) {
          this.req = fetch(server.url + path);
          streams.push(this);
          openStreams.push(this);
        }
        addEventListener(type: string, fn: (ev: { data: string }) => void) {
          this.listeners[type] = fn;
        }
        close() {
          this.reader?.cancel().catch(() => {});
        }
        async next(): Promise<Record<string, unknown>> {
          if (!this.reader) {
            const res = await this.req;
            assert.equal(res.status, 200);
            this.reader = res.body!.getReader();
            this.onopen?.();
          }
          for (;;) {
            const sep = this.buf.indexOf('\n\n');
            if (sep === -1) {
              const chunk = await this.reader.read();
              assert.equal(chunk.done, false);
              this.buf += this.dec.decode(chunk.value, { stream: true });
              continue;
            }
            const raw = this.buf.slice(0, sep);
            this.buf = this.buf.slice(sep + 2);
            if (!raw.includes('event: state')) continue;
            const dataStr = raw.match(/^data: (.+)$/m)![1]!;
            this.listeners.state?.({ data: dataStr });
            return JSON.parse(dataStr) as Record<string, unknown>;
          }
        }
      }

      const ctx = vm.createContext({
        Date: class extends Date {
          static override now() {
            return wallClock;
          }
        },
        document: {
          getElementById: el,
          querySelector: el,
          createElement: el,
          querySelectorAll: (selector: string) =>
            [...rowButtons].filter(([cls]) => selector.includes(cls)).map(([, btn]) => btn),
        },
        EventSource: MockEventSource,
        CSS: { escape: (s: string) => s },
        setTimeout: () => 0,
        clearTimeout: () => {},
        setInterval: () => 0,
        clearInterval: () => {},
        async fetch(path: string, opts?: RequestInit) {
          const p = (async () => {
            const res = await fetch(server.url + path, opts);
            const data = await res.json();
            if (pendingDelay && path.endsWith(pendingDelay.suffix)) {
              const d = pendingDelay;
              pendingDelay = null;
              d.received.resolve(data);
              await d.release.promise;
            }
            return { status: res.status, json: async () => data };
          })();
          inFlightFetches.add(p);
          try {
            return await p;
          } finally {
            inFlightFetches.delete(p);
          }
        },
      });
      vm.runInContext(
        `${appCode}\nObject.assign(globalThis, { _state: appState, _act: handleDeskAction, _clock: updateClockDisplay, _join: joinMultiplayerRoom, _rejoin: rejoinMultiplayerRoom, _list: refreshActiveSessionsList, _refresh: refreshCurrentView });`,
        ctx,
      );

      const edit = (id: string, value: string | number, commit = true) => {
        const target = el(id);
        target.value = String(value);
        const listeners = el('.desk-column').events as Record<string, (e: unknown) => void>;
        listeners.input?.({ target });
        if (commit) listeners.change?.({ target });
      };

      return {
        el,
        edit,
        rowButtons,
        state: ctx._state as Record<string, unknown>,
        act: (action: string) => (ctx._act as (btn: unknown) => Promise<void>)({ dataset: { action } }),
        click: (id: string, ev?: unknown) =>
          ((el(id).events as Record<string, (e?: unknown) => Promise<unknown>>).click?.(ev)),
        join: (ref: string, name?: string) => (ctx._join as (r: string, n?: string) => Promise<boolean>)(ref, name),
        rejoin: (ref: string, tok: string) => (ctx._rejoin as (r: string, t: string) => Promise<boolean>)(ref, tok),
        list: () => (ctx._list as () => Promise<void>)(),
        refresh: () => (ctx._refresh as () => Promise<boolean>)(),
        nextSse: () => streams.at(-1)!.next(),
        tickClock: (ms: number) => {
          wallClock += ms;
          (ctx._clock as () => void)();
        },
        delay: (suffix: string) => {
          pendingDelay = {
            suffix,
            received: Promise.withResolvers(),
            release: Promise.withResolvers(),
          };
          return pendingDelay;
        },
      };
    };

    try {
      const mpCreated = store.createSession({
        seed: 'w8-r3-mp',
        mode: 'multiplayer',
        seats: [
          { id: 'p1', name: 'Alice', kind: 'human' },
          { id: 'p2', name: 'Bob', kind: 'human' },
          { id: 'p3', name: 'Clara', kind: 'human' },
          { id: 'p4', name: 'Devon', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const hotseatCreated = store.createSession({
        seed: 'w8-r3-hotseat',
        mode: 'hotseat',
        hotseatPrivacy: true,
        seats: [
          { id: 'p1', name: 'H1', kind: 'human' },
          { id: 'p2', name: 'H2', kind: 'human' },
          { id: 'p3', name: 'H3', kind: 'human' },
          { id: 'p4', name: 'H4', kind: 'human' },
        ],
        modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
      });
      const { gameId, roomCode } = mpCreated;
      const tokens: Record<string, string> = { p1: mpCreated.seatToken! };

      // W8-R6a: Two distinct clients join concurrently by roomCode and gameId, then client D joins the last seat
      // while attempting both a refreshed lobby render and a Hotseat Open click.
      const cA = makeHarness();
      const cB = makeHarness();
      const cD = makeHarness();
      await Promise.all([cA.join(roomCode!, 'Ada'), cB.join(gameId, 'Bea')]);
      const [vA, vB] = await Promise.all([cA.nextSse(), cB.nextSse()]);
      assert.deepEqual([vA.viewerId, vB.viewerId].sort(), ['p2', 'p3']);
      tokens[String(vA.viewerId)] = String(cA.state.seatToken);
      tokens[String(vB.viewerId)] = String(cB.state.seatToken);

      // Failed Join attempt must re-enable hotseat Open and allow retry.
      await cD.list();
      assert.equal(cD.rowButtons.get('.btn-join-session')?.disabled, false);
      assert.equal(await cD.join('NO-SUCH-ROOM', 'Dee'), false);
      assert.equal(cD.state.admissionInFlight, false);
      assert.equal(cD.rowButtons.get('.btn-join-session')?.disabled, false);

      // Pending Join on final seat disables Hotseat Open (including across refreshActiveSessionsList) and blocks click.
      const joinGate = cD.delay('/join');
      const joinPromise = cD.join(roomCode!, 'Dee');
      await joinGate.received.promise;
      assert.equal(cD.rowButtons.get('.btn-join-session')?.disabled, true);
      await cD.list();
      assert.equal(cD.rowButtons.get('.btn-join-session')?.disabled, true, 'Newly rendered hotseat row must stay disabled');
      const hotseatBtn = cD.rowButtons.get('.btn-join-session')!;
      await cD.click('active-sessions-list', {
        target: { closest: (sel: string) => (sel === '.btn-join-session' ? hotseatBtn : null) },
      });
      joinGate.release.resolve();
      assert.equal(await joinPromise, true);
      assert.equal((await cD.nextSse()).viewerId, 'p4');
      assert.equal(cD.state.gameId, gameId);
      assert.equal(Boolean(cD.state.seatToken), true);
      tokens.p4 = String(cD.state.seatToken);

      // Returning to Lobby restores Hotseat Open cleanly.
      cD.click('btn-back-lobby');
      await cD.list();
      assert.equal(cD.rowButtons.get('.btn-join-session')?.disabled, false);
      const restoredBtn = cD.rowButtons.get('.btn-join-session')!;
      await cD.click('active-sessions-list', {
        target: { closest: (sel: string) => (sel === '.btn-join-session' ? restoredBtn : null) },
      });
      assert.equal(cD.state.curtainPendingGameId, hotseatCreated.gameId);

      // Draft Year 0 land cleanly to reach Year 1 Phase 2 negotiation.
      const plots: Record<string, number> = { p1: 1, p2: 2, p3: 5, p4: 6 };
      const draftOrder = store.getViewerPayload(gameId, 'p1', tokens.p1!).publicState.draftOrder;
      for (const pid of draftOrder) {
        assert.equal(
          store.submitPlayerCommand(
            gameId,
            pid,
            { type: 'year0_draft_land', playerId: pid, tileIndex: plots[pid]! },
            tokens[pid],
          ).ok,
          true,
        );
      }

      const host = makeHarness();
      assert.equal(await host.rejoin(roomCode!, tokens.p1!), true);
      await host.nextSse();

      // W8-R1f: Delayed chat ack must NOT clear a newer input-only draft, while normal successive sends DO clear.
      host.edit('chat-recipient', 'p3');
      host.edit('chat-input', 'First message');
      const chatGate = host.delay('/chat');
      const sendFirst = host.act('send-chat');
      await chatGate.received.promise;
      await host.nextSse();
      host.edit('chat-recipient', 'p4');
      host.edit('chat-input', 'Second draft', false); // input-only edit
      store.setReady(gameId, 'p2', true, tokens.p2);
      await host.nextSse();
      chatGate.release.resolve();
      await sendFirst;
      assert.equal(host.el('chat-recipient').value, 'p4');
      assert.equal(host.el('chat-input').value, 'Second draft');
      assert.deepEqual(
        store.getViewerPayload(gameId, 'p3', tokens.p3).chatMessages.map((m) => m.text),
        ['First message'],
      );
      // Send the second draft normally and confirm it delivers and clears cleanly.
      await host.act('send-chat');
      await host.nextSse();
      assert.equal(host.el('chat-recipient').value, 'p4');
      assert.equal(host.el('chat-input').value, '');
      assert.deepEqual(
        store.getViewerPayload(gameId, 'p4', tokens.p4).chatMessages.map((m) => m.text),
        ['Second draft'],
      );

      // W8-R2a: Verify equal-revision clock monotonicity, running-clock anchor preservation, pause/resume, and stage reset.
      serverNow += 116_000;
      await host.refresh();
      assert.equal((host.state.view as { clock: { remainingSeconds: number } }).clock.remainingSeconds, 4);

      const readyGate = host.delay('/ready');
      const readyPromise = host.click('btn-toggle-ready');
      const heldReady = (await readyGate.received.promise) as { view: { revision: number } };
      await host.nextSse();

      // Local tick +2s without server change: displayed clock moves to 00:02.
      host.tickClock(2_000);
      assert.equal(host.el('hud-clock-remaining').textContent, '00:02');

      // Advance past deadline (120.1s), trigger deadline refresh -> remaining = 0, Borrow disabled.
      serverNow += 4_100;
      const syncGate = host.delay('/view?viewer=p1');
      host.tickClock(2_100);
      await syncGate.received.promise;
      syncGate.release.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal((host.state.view as { clock: { remainingSeconds: number } }).clock.remainingSeconds, 0);
      assert.match(String(host.el('banking-panel').innerHTML), /data-action="bank-borrow"[^>]*disabled/);

      // Releasing delayed same-revision Ready (remaining = 4) must NOT roll back clock or re-enable Borrow!
      readyGate.release.resolve();
      await readyPromise;
      assert.equal((host.state.view as { revision: number }).revision, heldReady.view.revision);
      assert.equal((host.state.view as { clock: { remainingSeconds: number } }).clock.remainingSeconds, 0);
      assert.match(String(host.el('banking-panel').innerHTML), /data-action="bank-borrow"[^>]*disabled/);

      // Pause and resume bump revision and apply cleanly.
      store.togglePause(gameId, 'p1', tokens.p1);
      const pausedFrame = await host.nextSse();
      assert.equal((pausedFrame.clock as { paused: boolean }).paused, true);
      store.togglePause(gameId, 'p1', tokens.p1);
      const resumedFrame = await host.nextSse();
      assert.equal((resumedFrame.clock as { paused: boolean }).paused, false);

      // Stage transition (settle Year 1 -> phase3_complete) resets clock cleanly.
      assert.equal(store.advanceStage(gameId).ok, true);
      const p3Frame = await host.nextSse();
      assert.equal((p3Frame.clock as { stage: string }).stage, 'phase3_complete');
      assert.equal((host.state.view as { clock: { remainingSeconds: number } }).clock.remainingSeconds, 10);
    } finally {
      for (const s of openStreams) s.close();
      await Promise.allSettled([...inFlightFetches]);
      await server.close();
    }
  });

  it('W8-R1g & Conditional Construction regression: preserves trade quantity/price across partial sales and private pledges, blocks preview/send on excess, and preserves >cost funder contributions ($200 vs $201/$300)', async () => {
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

    const runTradeCase = async (side: 'buy' | 'sell', freeRemaining: number) => {
      const store = new WebSessionStore({ nowFn: () => 1_000 });
      const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
      const openStreams: Array<{ close(): void }> = [];
      const inFlight = new Set<Promise<unknown>>();
      try {
        const created = store.createSession({
          seed: `w8-r4-r1g-${side}-${freeRemaining}`,
          mode: 'multiplayer',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
          modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        });
        const { gameId, roomCode } = created;
        const tokens: Record<string, string> = { p1: created.seatToken! };
        for (const id of ['p2', 'p3', 'p4']) {
          tokens[id] = store.joinRoom(roomCode!, { seatId: id }).seatToken;
        }
        const plots: Record<string, number> = { p1: 1, p2: 2, p3: 5, p4: 6 };
        const draftOrder = store.getViewerPayload(gameId, 'p1', tokens.p1!).publicState.draftOrder;
        for (const pid of draftOrder) {
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              pid,
              { type: 'year0_draft_land', playerId: pid, tileIndex: plots[pid]! },
              tokens[pid],
            ).ok,
            true,
          );
        }

        const buying = side === 'buy';
        const tileIndex = buying ? 2 : 1;
        let pledgeOfferId = '';
        if (!buying) {
          const propLoan = store.submitPlayerCommand(
            gameId,
            'p1',
            {
              type: 'propose_p2p_loan',
              proposerId: 'p1',
              counterpartyId: 'p3',
              lenderId: 'p3',
              borrowerId: 'p1',
              principal: 100,
              annualInterestRatePct: 8,
              maturityYear: 6,
              pledgedCollateral: [{ tileIndex, shareAmount: 10_000 - freeRemaining }],
            },
            tokens.p1,
          );
          assert.equal(propLoan.ok, true);
          pledgeOfferId = propLoan.payload.privateState.ownP2PLoanOffers.at(-1)!.id;
        }

        const nodes = new Map<string, Record<string, unknown>>();
        const panelKeys = new Map<string, string[]>();
        const sentCommands: Record<string, unknown>[] = [];
        const sentPreviews: unknown[] = [];
        const streams: Array<{ next(): Promise<Record<string, unknown>>; close(): void }> = [];

        const el = (id: string): Record<string, unknown> => {
          if (!nodes.has(id)) {
            nodes.set(id, {
              id,
              value: '',
              checked: false,
              disabled: false,
              dataset: {},
              style: {},
              events: {} as Record<string, (e?: unknown) => unknown>,
              children: [] as unknown[],
              set innerHTML(html: string) {
                this._html = html;
                if (['direct-trade-panel', 'conditional-contract-panel'].includes(id)) {
                  for (const old of panelKeys.get(id) ?? []) nodes.delete(old);
                  const keys: string[] = [];
                  for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
                    const key = m[1]!;
                    const attrs = m[2] ?? '';
                    keys.push(key);
                    el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
                  }
                  for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
                    const key = m[1]!;
                    const opts = m[2] ?? '';
                    keys.push(key);
                    const matches = [...opts.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
                    el(key).value = (matches.find((o) => (o[2] ?? '').includes('selected')) ?? matches[0])?.[1] ?? '';
                  }
                  panelKeys.set(id, keys);
                }
              },
              get innerHTML() {
                return String(this._html ?? '');
              },
              classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
              addEventListener(type: string, fn: (e?: unknown) => unknown) {
                (this.events as Record<string, (e?: unknown) => unknown>)[type] = fn;
              },
              appendChild(child: unknown) {
                (this.children as unknown[]).push(child);
              },
              querySelectorAll: () => [],
              remove() {},
              insertBefore() {},
              replaceChildren() {},
            });
          }
          return nodes.get(id)!;
        };

        class MockEventSource {
          listeners: Record<string, (ev: { data: string }) => void> = {};
          onopen: (() => void) | null = null;
          onerror: (() => void) | null = null;
          req: Promise<Response>;
          reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
          buf = '';
          dec = new TextDecoder();
          constructor(path: string) {
            this.req = fetch(server.url + path);
            streams.push(this);
            openStreams.push(this);
          }
          addEventListener(type: string, fn: (ev: { data: string }) => void) {
            this.listeners[type] = fn;
          }
          close() {
            this.reader?.cancel().catch(() => {});
          }
          async next(): Promise<Record<string, unknown>> {
            if (!this.reader) {
              const res = await this.req;
              assert.equal(res.status, 200);
              this.reader = res.body!.getReader();
              this.onopen?.();
            }
            for (;;) {
              const sep = this.buf.indexOf('\n\n');
              if (sep === -1) {
                const chunk = await this.reader.read();
                assert.equal(chunk.done, false);
                this.buf += this.dec.decode(chunk.value, { stream: true });
                continue;
              }
              const raw = this.buf.slice(0, sep);
              this.buf = this.buf.slice(sep + 2);
              if (!raw.includes('event: state')) continue;
              const dataStr = raw.match(/^data: (.+)$/m)![1]!;
              this.listeners.state?.({ data: dataStr });
              return JSON.parse(dataStr) as Record<string, unknown>;
            }
          }
        }

        const ctx = vm.createContext({
          document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
          EventSource: MockEventSource,
          CSS: { escape: (s: string) => s },
          setTimeout: () => 0,
          clearTimeout: () => {},
          setInterval: () => 0,
          clearInterval: () => {},
          async fetch(path: string, opts?: RequestInit) {
            if (path === '/api/games' && !opts?.body) {
              return { status: 200, json: async () => ({ ok: true, games: [] }) };
            }
            const p = (async () => {
              const res = await fetch(server.url + path, opts);
              const data = await res.json();
              if (path.endsWith('/preview') && typeof opts?.body === 'string') {
                sentPreviews.push(JSON.parse(opts.body).command);
              }
              if (path.endsWith('/command') && typeof opts?.body === 'string') {
                sentCommands.push(JSON.parse(opts.body).command);
              }
              return { status: res.status, json: async () => data };
            })();
            inFlight.add(p);
            try {
              return await p;
            } finally {
              inFlight.delete(p);
            }
          },
        });
        vm.runInContext(
          `${appCode}\nObject.assign(globalThis, { _act: handleDeskAction, _rejoin: rejoinMultiplayerRoom });`,
          ctx,
        );

        const edit = (id: string, value: string | number, commit = true) => {
          const target = el(id);
          target.value = String(value);
          const listeners = el('.desk-column').events as Record<string, (e: unknown) => void>;
          listeners.input?.({ target });
          if (commit) listeners.change?.({ target });
        };

        assert.equal(
          await (ctx._rejoin as (c: string, t: string) => Promise<boolean>)(roomCode!, tokens.p1!),
          true,
        );
        await streams.at(-1)!.next();

        edit('trade-role', side);
        edit('trade-counterparty', 'p2');
        edit('trade-tile', tileIndex);
        edit('trade-shares', 1500);
        edit('trade-price', 325);
        assert.deepEqual([el('trade-tile').value, el('trade-shares').value, el('trade-price').value], [
          String(tileIndex),
          '1500',
          '325',
        ]);

        if (buying) {
          const prop = store.submitPlayerCommand(
            gameId,
            'p2',
            {
              type: 'propose_direct_trade',
              proposerId: 'p2',
              counterpartyId: 'p4',
              sellerId: 'p2',
              buyerId: 'p4',
              tileIndex,
              shareAmount: 10_000 - freeRemaining,
              cashPrice: 100,
            },
            tokens.p2,
          );
          assert.equal(prop.ok, true);
          const oid = prop.payload.privateState.ownDirectTradeOffers.at(-1)!.id;
          assert.equal(
            store.submitPlayerCommand(gameId, 'p4', { type: 'accept_direct_trade', playerId: 'p4', offerId: oid }, tokens.p4)
              .ok,
            true,
          );
          await streams.at(-1)!.next();
          await streams.at(-1)!.next();
        } else {
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              'p3',
              { type: 'accept_p2p_loan', playerId: 'p3', offerId: pledgeOfferId },
              tokens.p3,
            ).ok,
            true,
          );
          await streams.at(-1)!.next();
        }

        // Displayed quantity & price must stay 1500 & 325 regardless of freeRemaining!
        assert.equal(el('trade-shares').value, '1500');
        assert.equal(el('trade-price').value, '325');

        await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'preview-propose-trade' } });
        await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-trade' } });

        if (freeRemaining >= 1500) {
          assert.equal(sentPreviews.length, 1);
          assert.equal(sentCommands.length, 1);
          assert.equal(sentCommands[0]!.shareAmount, 1500);
          assert.equal(sentCommands[0]!.cashPrice, 325);
        } else {
          assert.equal(sentPreviews.length, 0, 'Preview must be blocked while trade quantity exceeds free shares');
          assert.equal(sentCommands.length, 0, 'Send must be blocked while trade quantity exceeds free shares');
          assert.match(String(el('direct-trade-panel').innerHTML), /data-action="propose-trade"[^>]*disabled/);
          if (freeRemaining > 0) {
            const newQty = Math.min(750, freeRemaining);
            edit('trade-shares', newQty);
            edit('trade-price', 167);
            store.setReady(gameId, 'p3', true, tokens.p3);
            await streams.at(-1)!.next();
            await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'preview-propose-trade' } });
            await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-trade' } });
            assert.equal(sentPreviews.length, 1);
            assert.equal(sentCommands.length, 1);
            assert.equal(sentCommands[0]!.shareAmount, newQty);
            assert.equal(sentCommands[0]!.cashPrice, 167);
          }
        }

        // Conditional construction non-blocking recommendation ($201 and $300 vs exact $200 on R1).
        if (side === 'buy' && freeRemaining === 1500) {
          sentPreviews.length = 0;
          sentCommands.length = 0;
          edit('contract-role', 'funder');
          edit('contract-counterparty', 'p3');
          edit('contract-tile', 5);
          edit('contract-building-type', 'R');
          for (const excess of [201, 300]) {
            edit('contract-funder-amount', excess, false); // input-only
            store.setReady(gameId, 'p4', true, tokens.p4);
            await streams.at(-1)!.next();
            assert.equal(el('contract-funder-amount').value, String(excess), 'Must not clamp excess funder contribution');
            assert.match(String(el('conditional-contract-panel').innerHTML), /data-action="propose-contract"[^>]*disabled/);
            await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'preview-propose-contract' } });
            await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-contract' } });
            assert.equal(sentPreviews.length, 0);
            assert.equal(sentCommands.length, 0);
            store.setReady(gameId, 'p4', false, tokens.p4);
            await streams.at(-1)!.next();
          }
          // Exact $200 succeeds cleanly.
          edit('contract-funder-amount', 200);
          await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'preview-propose-contract' } });
          await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-contract' } });
          assert.equal(sentPreviews.length, 1);
          assert.equal(sentCommands.length, 1);
          assert.equal(sentCommands[0]!.funderContribution, 200);
        }
      } finally {
        for (const s of openStreams) s.close();
        await Promise.allSettled([...inFlight]);
        await server.close();
      }
    };

    for (const side of ['buy', 'sell'] as const) {
      for (const free of [1501, 1500, 1499, 1, 0]) {
        await runTradeCase(side, free);
      }
    }
  });

  it('W8-R1h regression: keeps displayed P2P collateral fixed across shrinking and growing availability for both roles without auto-shrinking or auto-expanding untouched defaults', async () => {
    const appCode = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

    const runP2PCase = async (mode: 'lend_shrink_2499' | 'lend_shrink_1' | 'lend_exact_2500' | 'borrow_grow_from_1') => {
      const store = new WebSessionStore({ nowFn: () => 1_000 });
      const server = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
      const openStreams: Array<{ close(): void }> = [];
      const inFlight = new Set<Promise<unknown>>();
      try {
        const created = store.createSession({
          seed: `w8-r4-r1h-${mode}`,
          mode: 'multiplayer',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'human' },
            { id: 'p3', name: 'Clara', kind: 'human' },
            { id: 'p4', name: 'Devon', kind: 'human' },
          ],
          modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false },
        });
        const { gameId, roomCode } = created;
        const tokens: Record<string, string> = { p1: created.seatToken! };
        for (const id of ['p2', 'p3', 'p4']) {
          tokens[id] = store.joinRoom(roomCode!, { seatId: id }).seatToken;
        }
        const plots: Record<string, number> = { p1: 1, p2: 2, p3: 5, p4: 6 };
        const draftOrder = store.getViewerPayload(gameId, 'p1', tokens.p1!).publicState.draftOrder;
        for (const pid of draftOrder) {
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              pid,
              { type: 'year0_draft_land', playerId: pid, tileIndex: plots[pid]! },
              tokens[pid],
            ).ok,
            true,
          );
        }

        const doTrade = (sellerId: string, buyerId: string, tileIndex: number, shareAmount: number) => {
          const prop = store.submitPlayerCommand(
            gameId,
            sellerId,
            {
              type: 'propose_direct_trade',
              proposerId: sellerId,
              counterpartyId: buyerId,
              sellerId,
              buyerId,
              tileIndex,
              shareAmount,
              cashPrice: 100,
            },
            tokens[sellerId],
          );
          assert.equal(prop.ok, true);
          const oid = prop.payload.privateState.ownDirectTradeOffers.at(-1)!.id;
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              buyerId,
              { type: 'accept_direct_trade', playerId: buyerId, offerId: oid },
              tokens[buyerId],
            ).ok,
            true,
          );
        };

        let pendingBuybackOfferId = '';
        if (mode === 'borrow_grow_from_1') {
          doTrade('p1', 'p4', 1, 9_999);
          const propBack = store.submitPlayerCommand(
            gameId,
            'p1',
            {
              type: 'propose_direct_trade',
              proposerId: 'p1',
              counterpartyId: 'p4',
              sellerId: 'p4',
              buyerId: 'p1',
              tileIndex: 1,
              shareAmount: 2_499,
              cashPrice: 100,
            },
            tokens.p1,
          );
          assert.equal(propBack.ok, true);
          pendingBuybackOfferId = propBack.payload.privateState.ownDirectTradeOffers.at(-1)!.id;
        }

        const nodes = new Map<string, Record<string, unknown>>();
        const panelKeys = new Map<string, string[]>();
        const sentCommands: Record<string, unknown>[] = [];
        const streams: Array<{ next(): Promise<Record<string, unknown>>; close(): void }> = [];

        const el = (id: string): Record<string, unknown> => {
          if (!nodes.has(id)) {
            nodes.set(id, {
              id,
              value: '',
              checked: false,
              disabled: false,
              dataset: {},
              style: {},
              events: {} as Record<string, (e?: unknown) => unknown>,
              children: [] as unknown[],
              set innerHTML(html: string) {
                this._html = html;
                if (id === 'p2p-loan-panel') {
                  for (const old of panelKeys.get(id) ?? []) nodes.delete(old);
                  const keys: string[] = [];
                  for (const m of html.matchAll(/<input id="([^"]+)"([^>]*)>/g)) {
                    const key = m[1]!;
                    const attrs = m[2] ?? '';
                    keys.push(key);
                    el(key).value = attrs.match(/value="([^"]*)"/)?.[1] ?? '';
                  }
                  for (const m of html.matchAll(/<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
                    const key = m[1]!;
                    const opts = m[2] ?? '';
                    keys.push(key);
                    const matches = [...opts.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
                    el(key).value = (matches.find((o) => (o[2] ?? '').includes('selected')) ?? matches[0])?.[1] ?? '';
                  }
                  panelKeys.set(id, keys);
                }
              },
              get innerHTML() {
                return String(this._html ?? '');
              },
              classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
              addEventListener(type: string, fn: (e?: unknown) => unknown) {
                (this.events as Record<string, (e?: unknown) => unknown>)[type] = fn;
              },
              appendChild(child: unknown) {
                (this.children as unknown[]).push(child);
              },
              querySelectorAll: () => [],
              remove() {},
              insertBefore() {},
              replaceChildren() {},
            });
          }
          return nodes.get(id)!;
        };

        class MockEventSource {
          listeners: Record<string, (ev: { data: string }) => void> = {};
          onopen: (() => void) | null = null;
          onerror: (() => void) | null = null;
          req: Promise<Response>;
          reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
          buf = '';
          dec = new TextDecoder();
          constructor(path: string) {
            this.req = fetch(server.url + path);
            streams.push(this);
            openStreams.push(this);
          }
          addEventListener(type: string, fn: (ev: { data: string }) => void) {
            this.listeners[type] = fn;
          }
          close() {
            this.reader?.cancel().catch(() => {});
          }
          async next(): Promise<Record<string, unknown>> {
            if (!this.reader) {
              const res = await this.req;
              assert.equal(res.status, 200);
              this.reader = res.body!.getReader();
              this.onopen?.();
            }
            for (;;) {
              const sep = this.buf.indexOf('\n\n');
              if (sep === -1) {
                const chunk = await this.reader.read();
                assert.equal(chunk.done, false);
                this.buf += this.dec.decode(chunk.value, { stream: true });
                continue;
              }
              const raw = this.buf.slice(0, sep);
              this.buf = this.buf.slice(sep + 2);
              if (!raw.includes('event: state')) continue;
              const dataStr = raw.match(/^data: (.+)$/m)![1]!;
              this.listeners.state?.({ data: dataStr });
              return JSON.parse(dataStr) as Record<string, unknown>;
            }
          }
        }

        const ctx = vm.createContext({
          document: { getElementById: el, querySelector: el, querySelectorAll: () => [], createElement: el },
          EventSource: MockEventSource,
          CSS: { escape: (s: string) => s },
          setTimeout: () => 0,
          clearTimeout: () => {},
          setInterval: () => 0,
          clearInterval: () => {},
          async fetch(path: string, opts?: RequestInit) {
            if (path === '/api/games' && !opts?.body) {
              return { status: 200, json: async () => ({ ok: true, games: [] }) };
            }
            const p = (async () => {
              const res = await fetch(server.url + path, opts);
              const data = await res.json();
              if (path.endsWith('/command') && typeof opts?.body === 'string') {
                sentCommands.push(JSON.parse(opts.body).command);
              }
              return { status: res.status, json: async () => data };
            })();
            inFlight.add(p);
            try {
              return await p;
            } finally {
              inFlight.delete(p);
            }
          },
        });
        vm.runInContext(
          `${appCode}\nObject.assign(globalThis, { _act: handleDeskAction, _rejoin: rejoinMultiplayerRoom });`,
          ctx,
        );

        const edit = (id: string, value: string | number) => {
          const target = el(id);
          target.value = String(value);
          const listeners = el('.desk-column').events as Record<string, (e: unknown) => void>;
          listeners.input?.({ target });
          listeners.change?.({ target });
        };

        assert.equal(
          await (ctx._rejoin as (c: string, t: string) => Promise<boolean>)(roomCode!, tokens.p1!),
          true,
        );
        await streams.at(-1)!.next();

        if (mode === 'borrow_grow_from_1') {
          edit('p2p-role', 'borrower');
          edit('p2p-counterparty', 'p2');
          edit('p2p-collat-tile', 1);
          edit('p2p-principal', 400);
          edit('p2p-rate', 8);
          edit('p2p-maturity', 6);
          // Leave displayed '1' untouched!
          assert.equal(el('p2p-collat-shares').value, '1');
          assert.equal(
            store.submitPlayerCommand(
              gameId,
              'p4',
              { type: 'accept_direct_trade', playerId: 'p4', offerId: pendingBuybackOfferId },
              tokens.p4,
            ).ok,
            true,
          );
          await streams.at(-1)!.next();
          assert.equal(el('p2p-collat-shares').value, '1', 'Acquiring more shares must never expand a 1-share pledge');
          await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-p2p' } });
          assert.equal(sentCommands.length, 1);
          assert.deepEqual(sentCommands[0]!.pledgedCollateral, [{ tileIndex: 1, shareAmount: 1 }]);
        } else {
          const freeAfter = mode === 'lend_exact_2500' ? 2500 : mode === 'lend_shrink_2499' ? 2499 : 1;
          edit('p2p-role', 'lender');
          edit('p2p-counterparty', 'p2');
          edit('p2p-collat-tile', 2);
          edit('p2p-principal', 400);
          edit('p2p-rate', 8);
          edit('p2p-maturity', 6);
          // Leave displayed '2500' untouched!
          assert.equal(el('p2p-collat-shares').value, '2500');
          doTrade('p2', 'p4', 2, 10_000 - freeAfter);
          await streams.at(-1)!.next();
          await streams.at(-1)!.next();
          assert.equal(el('p2p-collat-shares').value, '2500', 'Untouched displayed collateral must never shrink silently');
          await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-p2p' } });
          if (freeAfter === 2500) {
            assert.equal(sentCommands.length, 1);
            assert.deepEqual(sentCommands[0]!.pledgedCollateral, [{ tileIndex: 2, shareAmount: 2500 }]);
          } else {
            assert.equal(sentCommands.length, 0);
            assert.match(String(el('p2p-loan-panel').innerHTML), /data-action="propose-p2p"[^>]*disabled/);
            // Deliberate correction + Ready SSE succeeds cleanly.
            edit('p2p-collat-shares', freeAfter);
            store.setReady(gameId, 'p3', true, tokens.p3);
            await streams.at(-1)!.next();
            await (ctx._act as (b: unknown) => Promise<void>)({ dataset: { action: 'propose-p2p' } });
            assert.equal(sentCommands.length, 1);
            assert.deepEqual(sentCommands[0]!.pledgedCollateral, [{ tileIndex: 2, shareAmount: freeAfter }]);
          }
        }
      } finally {
        for (const s of openStreams) s.close();
        await Promise.allSettled([...inFlight]);
        await server.close();
      }
    };

    for (const mode of ['lend_exact_2500', 'lend_shrink_2499', 'lend_shrink_1', 'borrow_grow_from_1'] as const) {
      await runP2PCase(mode);
    }
  });
});
