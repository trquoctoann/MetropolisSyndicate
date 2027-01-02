import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWave10Config } from '../engine/index.ts';
import { startWebServer } from '../node/web-server.ts';

async function fetchJson(
  baseUrl: string,
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { 'X-Seat-Token': options.token } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data };
}

describe('Wave 10.3 Integration: HTTP, /clarity, Preview, Tenders, Multiplayer Privacy, Disconnect & Replay', () => {
  it('Supports creating both default (tenders OFF) and pilot (tenders ON) tables over HTTP, /clarity, preview, and multiplayer isolation', async () => {
    const srv = await startWebServer({ port: 0, host: '127.0.0.1' });
    try {
      // 1) Default creation keeps municipalTendersEnabled OFF (schema 1.3.0)
      const defRes = await fetchJson(srv.url, '/api/games', {
        method: 'POST',
        body: {
          seed: 'w10-http-default',
          mode: 'hotseat',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'industrialist' },
          ],
        },
      });
      assert.equal(defRes.status, 201);
      assert.equal(defRes.data.view.publicState.municipalTenders, null);
      assert.equal(defRes.data.view.decisionClarity.tenders.enabled, false);

      // 2) Multiplayer room with Municipal Service Tenders enabled (schema 1.4.0)
      const hostRes = await fetchJson(srv.url, '/api/games', {
        method: 'POST',
        body: {
          seed: 'w10-http-mp-tenders',
          mode: 'multiplayer',
          schemaVersion: '1.4.0',
          modules: {
            politicsEnabled: true,
            insuranceEnabled: true,
            rolesEnabled: true,
            objectivesEnabled: true,
            eventsEnabled: true,
            municipalTendersEnabled: true,
          },
          seats: [
            { id: 'p1', name: 'Minh', kind: 'human' },
            { id: 'p2', name: 'Trang', kind: 'human' },
            { id: 'p3', name: 'Khoa', kind: 'bot', botStrategy: 'merchant' },
            { id: 'p4', name: 'Linh', kind: 'bot', botStrategy: 'adaptive' },
          ],
        },
      });
      assert.equal(hostRes.status, 201);
      const gameId = hostRes.data.created.gameId as string;
      const roomCode = hostRes.data.created.roomCode as string;
      const p1Token = hostRes.data.created.seatToken as string;
      assert.equal(hostRes.data.view.decisionClarity.tenders.enabled, true);
      assert.equal(hostRes.data.view.decisionClarity.tenders.status, 'pending_funding');

      // Lobby list exposes municipalTendersEnabled badge metadata without leaking tokens
      const listRes = await fetchJson(srv.url, '/api/games');
      const listed = (listRes.data.games as Array<Record<string, any>>).find(
        (g) => g.gameId === gameId,
      );
      assert.ok(listed);
      assert.equal(listed.municipalTendersEnabled, true);

      // p2 joins multiplayer room
      const joinRes = await fetchJson(srv.url, `/api/rooms/${encodeURIComponent(roomCode)}/join`, {
        method: 'POST',
        body: { playerName: 'Trang' },
      });
      assert.equal(joinRes.status, 200);
      const p2Token = joinRes.data.joined.seatToken as string;

      // Complete Year 0 (land draft, role draft, secret objective) via authenticated human + bot steps
      let curP1 = hostRes.data.view;
      let guard = 0;
      while (curP1.publicState.year === 0 && guard++ < 40) {
        const st = curP1.clock.stage;
        if (st === 'year0_draft') {
          const active = curP1.publicState.draftOrder[curP1.publicState.draftCursor];
          if (active === 'p1' || active === 'p2') {
            const availTile = curP1.publicState.tiles.find(
              (t: any) =>
                t.kind === 'buildable' &&
                (t.district === 'Q1' || t.district === 'Q2') &&
                t.totalShares === 0,
            );
            const r = await fetchJson(srv.url, `/api/games/${gameId}/command`, {
              method: 'POST',
              token: active === 'p1' ? p1Token : p2Token,
              body: {
                viewerId: active,
                command: { type: 'year0_draft_land', playerId: active, tileIndex: availTile.index },
              },
            });
            assert.equal(r.status, 200);
          } else {
            await fetchJson(srv.url, `/api/games/${gameId}/step-bots`, {
              method: 'POST',
              token: p1Token,
              body: { viewerId: 'p1' },
            });
          }
        } else if (st === 'year0_role_draft') {
          const active = curP1.publicState.roleDraftOrder[curP1.publicState.roleDraftCursor];
          if (active === 'p1' || active === 'p2') {
            const r = await fetchJson(srv.url, `/api/games/${gameId}/command`, {
              method: 'POST',
              token: active === 'p1' ? p1Token : p2Token,
              body: {
                viewerId: active,
                command: {
                  type: 'year0_select_role',
                  playerId: active,
                  role: curP1.publicState.availableRoles[0],
                },
              },
            });
            assert.equal(r.status, 200);
          } else {
            await fetchJson(srv.url, `/api/games/${gameId}/step-bots`, {
              method: 'POST',
              token: p1Token,
              body: { viewerId: 'p1' },
            });
          }
        } else if (st === 'year0_objective_draft') {
          for (const [pid, tok] of [
            ['p1', p1Token],
            ['p2', p2Token],
          ] as const) {
            const vr = await fetchJson(srv.url, `/api/games/${gameId}/view?viewer=${pid}`, {
              token: tok,
            });
            if (vr.data.view.privateState.secretObjective === null) {
              const cand = vr.data.view.privateState.objectiveCandidates[0];
              await fetchJson(srv.url, `/api/games/${gameId}/command`, {
                method: 'POST',
                token: tok,
                body: {
                  viewerId: pid,
                  command: { type: 'year0_select_objective', playerId: pid, objective: cand },
                },
              });
            }
          }
          await fetchJson(srv.url, `/api/games/${gameId}/step-bots`, {
            method: 'POST',
            token: p1Token,
            body: { viewerId: 'p1' },
          });
        }
        const vr1 = await fetchJson(srv.url, `/api/games/${gameId}/view?viewer=p1`, {
          token: p1Token,
        });
        curP1 = vr1.data.view;
      }
      assert.equal(curP1.publicState.year, 1);

      // Verify /clarity endpoint returns exact per-viewer private objectives & investment comparison while rejecting cross-seat token!
      const p1Owned = curP1.publicState.tiles.find((t: any) => t.ownerCEO === 'p1');
      assert.ok(p1Owned);
      const clarityOk = await fetchJson(srv.url, `/api/games/${gameId}/clarity`, {
        method: 'POST',
        token: p1Token,
        body: {
          viewerId: 'p1',
          campaignSpend: 700,
          investment: { tileIndex: p1Owned.index, action: 'build', buildingType: 'R' },
        },
      });
      assert.equal(clarityOk.status, 200);
      assert.equal(clarityOk.data.politics.election.campaignVotes, 2);
      assert.equal(clarityOk.data.politics.election.excessOverTierMin, 300);
      assert.equal(clarityOk.data.investmentComparison.ok, true);
      assert.equal(clarityOk.data.objectiveProgress.available, true);

      // Cross-seat token rejected (403)
      const clarityForbidden = await fetchJson(srv.url, `/api/games/${gameId}/clarity`, {
        method: 'POST',
        token: p2Token,
        body: { viewerId: 'p1', campaignSpend: 700 },
      });
      assert.equal(clarityForbidden.status, 403);

      // Preview returns enriched investmentComparison on build command
      const prevRes = await fetchJson(srv.url, `/api/games/${gameId}/preview`, {
        method: 'POST',
        token: p1Token,
        body: {
          viewerId: 'p1',
          command: {
            type: 'submit_construction',
            playerId: 'p1',
            tileIndex: p1Owned.index,
            action: 'build',
            buildingType: 'R',
          },
        },
      });
      assert.equal(prevRes.status, 200);
      assert.equal(prevRes.data.preview.ok, true);
      assert.equal(prevRes.data.preview.investmentComparison.ok, true);

      // Disconnect p2 -> advance through Year 12 with bot takeover -> verify Year 12 settlement, tender zero reserve, and verified replay export/import!
      const disc = await fetchJson(srv.url, `/api/games/${gameId}/connection`, {
        method: 'POST',
        token: p2Token,
        body: { viewerId: 'p2', playerId: 'p2', action: 'disconnect' },
      });
      assert.equal(disc.status, 200);

      // Play all the way to Year 12 game_over cleanly via bots + ready + advance
      let safety = 0;
      while (curP1.publicState.phase !== 'game_over' && safety++ < 120) {
        await fetchJson(srv.url, `/api/games/${gameId}/step-bots`, {
          method: 'POST',
          token: p1Token,
          body: { viewerId: 'p1' },
        });
        await fetchJson(srv.url, `/api/games/${gameId}/ready`, {
          method: 'POST',
          token: p1Token,
          body: { viewerId: 'p1', ready: true },
        });
        const adv = await fetchJson(srv.url, `/api/games/${gameId}/advance`, {
          method: 'POST',
          token: p1Token,
          body: { viewerId: 'p1' },
        });
        if (adv.data.view) {
          curP1 = adv.data.view;
        } else {
          const vr = await fetchJson(srv.url, `/api/games/${gameId}/view?viewer=p1`, {
            token: p1Token,
          });
          curP1 = vr.data.view;
        }
      }
      assert.equal(curP1.publicState.phase, 'game_over');
      assert.equal(curP1.publicState.year, 12);
      assert.equal(curP1.publicState.municipalTenderReserve, 0);

      // Reconnect p2 still works after game? (blocked at game_over, check export & import replay instead!)
      const expRes = await fetchJson(srv.url, `/api/games/${gameId}/replay`, {
        token: p1Token,
      });
      assert.equal(expRes.status, 200);
      assert.equal(expRes.data.verified, true);
      const parsedBundle = JSON.parse(expRes.data.bundleJson);
      assert.equal(parsedBundle.formatVersion, '1.1.0');
      assert.equal(parsedBundle.config.schemaVersion, '1.4.0');

      const impRes = await fetchJson(srv.url, '/api/games/import-replay', {
        method: 'POST',
        body: { bundleJson: expRes.data.bundleJson },
      });
      assert.equal(impRes.status, 201);
      assert.equal(impRes.data.view.publicState.phase, 'game_over');
      assert.equal(impRes.data.view.publicState.municipalTenderReserve, 0);
      // Confirm buildWave10Config export matches
      assert.equal(buildWave10Config({ modules: { municipalTendersEnabled: true } }).schemaVersion, '1.4.0');
    } finally {
      await srv.close();
    }
  });
});
