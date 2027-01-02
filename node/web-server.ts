import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeExactJson, type GameCommand } from '../engine/index.ts';
import {
  AvatarValidationError,
  WebAccessError,
  WebSessionStore,
  type CreateWebGameInput,
} from './web-session.ts';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

const MAX_BODY_BYTES = 1_048_576;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = serializeExactJson(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectBody(
          new AvatarValidationError(
            'REQUEST_TOO_LARGE',
            `Request body exceeds ${MAX_BODY_BYTES} byte limit`,
            413,
          ),
        );
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw.length === 0) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new SyntaxError('Invalid JSON request body'));
      }
    });
    req.on('error', rejectBody);
  });
}

function extractSeatToken(
  req: IncomingMessage,
  parsedUrl: URL,
  body?: unknown,
): string | undefined {
  const headerToken = req.headers['x-seat-token'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return bearer;
  }
  const queryToken = parsedUrl.searchParams.get('token');
  if (queryToken !== null && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const raw = (body as { readonly seatToken?: unknown }).seatToken;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return undefined;
}

interface SseSubscriber {
  readonly gameId: string;
  readonly viewerId: string;
  readonly seatToken: string | undefined;
  readonly res: ServerResponse;
  readonly unregisterStore: () => void;
}

export interface WebServerHandle {
  readonly server: Server;
  readonly store: WebSessionStore;
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

export async function startWebServer(options?: {
  readonly port?: number;
  readonly host?: string;
  readonly store?: WebSessionStore;
  readonly webDir?: string;
  readonly sseKeepaliveMs?: number;
}): Promise<WebServerHandle> {
  const host = options?.host ?? '127.0.0.1';
  const port = options?.port ?? 4173;
  const store = options?.store ?? new WebSessionStore();
  const webDir = resolve(options?.webDir ?? 'web');
  const sseKeepaliveMs = options?.sseKeepaliveMs ?? 15_000;

  const sseSubscribers = new Set<SseSubscriber>();
  const removeSubscriber = (sub: SseSubscriber): void => {
    if (!sseSubscribers.has(sub)) return;
    sseSubscribers.delete(sub);
    sub.unregisterStore();
  };

  const pushStateToSubscriber = (sub: SseSubscriber): void => {
    if (sub.res.writableEnded || sub.res.destroyed) {
      removeSubscriber(sub);
      return;
    }
    try {
      const payload = store.getViewerPayload(sub.gameId, sub.viewerId, sub.seatToken);
      const data = serializeExactJson(payload);
      sub.res.write(`event: state\nid: ${payload.revision}\ndata: ${data}\n\n`);
    } catch {
      try {
        sub.res.end();
      } catch {
        // Ignore stream close errors on revoked/expired subscribers.
      }
      removeSubscriber(sub);
    }
  };

  const pushPresentationToSubscriber = (sub: SseSubscriber): void => {
    if (sub.res.writableEnded || sub.res.destroyed) {
      removeSubscriber(sub);
      return;
    }
    try {
      const avatars = store.getAvatarsForRoom(sub.gameId);
      const data = serializeExactJson({ gameId: sub.gameId, avatars });
      sub.res.write(`event: presentation\ndata: ${data}\n\n`);
    } catch {
      try {
        sub.res.end();
      } catch {
        // Ignore stream close errors.
      }
      removeSubscriber(sub);
    }
  };

  const unsubscribeStore = store.onSessionChange((changedGameId) => {
    for (const sub of [...sseSubscribers]) {
      if (sub.gameId === changedGameId) {
        pushStateToSubscriber(sub);
      }
    }
  });

  const unsubscribePresentation = store.onPresentationChange((changedGameId) => {
    for (const sub of [...sseSubscribers]) {
      if (sub.gameId === changedGameId) {
        pushPresentationToSubscriber(sub);
      }
    }
  });

  const keepaliveTimer =
    sseKeepaliveMs > 0
      ? setInterval(() => {
          for (const sub of [...sseSubscribers]) {
            if (sub.res.writableEnded || sub.res.destroyed) {
              removeSubscriber(sub);
              continue;
            }
            try {
              sub.res.write(': keepalive\n\n');
            } catch {
              removeSubscriber(sub);
            }
          }
        }, sseKeepaliveMs)
      : null;
  if (keepaliveTimer && typeof keepaliveTimer.unref === 'function') {
    keepaliveTimer.unref();
  }

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      const parsedUrl = new URL(req.url ?? '/', `http://${host}`);
      const pathname = parsedUrl.pathname;

      // Static web assets (index.html, styles.css, app.js).
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        if (pathname === '/favicon.ico') {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        if (rel.includes('..') || rel.includes('\\')) {
          sendJson(res, 400, { ok: false, error: { code: 'INVALID_PATH', message: 'Invalid path' } });
          return;
        }
        const filePath = join(webDir, rel);
        try {
          const content = readFileSync(filePath);
          const mime = MIME_TYPES[extname(filePath)] ?? 'application/octet-stream';
          res.writeHead(200, {
            'Content-Type': mime,
            'Cache-Control': 'no-store',
          });
          res.end(content);
          return;
        } catch {
          sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'File not found' } });
          return;
        }
      }

      // API routes
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, games: store.listGames().length });
        return;
      }

      if (method === 'GET' && pathname === '/api/games') {
        sendJson(res, 200, { ok: true, games: store.listGames() });
        return;
      }

      if (method === 'POST' && pathname === '/api/games') {
        const rawBody = await readJsonBody(req);
        if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
          sendJson(res, 400, {
            ok: false,
            error: { code: 'INVALID_REQUEST', message: 'JSON object body is required' },
          });
          return;
        }
        const body = rawBody as CreateWebGameInput;
        const created = store.createSession(body);
        const view = store.getViewerPayload(
          created.gameId,
          created.defaultViewerId,
          created.seatToken ?? undefined,
        );
        sendJson(res, 201, { ok: true, created, view });
        return;
      }

      // Multiplayer Room Lobby Lookup / Join / Rejoin by Room Code (Wave 08)
      const roomBaseMatch = /^\/api\/rooms\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && roomBaseMatch) {
        const roomCode = decodeURIComponent(roomBaseMatch[1]!);
        const room = store.getRoomByCode(roomCode);
        sendJson(res, 200, { ok: true, room });
        return;
      }

      const roomActionMatch = /^\/api\/rooms\/([^/]+)\/([a-z-]+)$/.exec(pathname);
      if (roomActionMatch) {
        const roomCode = decodeURIComponent(roomActionMatch[1]!);
        const roomAction = roomActionMatch[2]!;
        if (method === 'POST' && roomAction === 'join') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly seatId?: string;
                  readonly playerName?: string;
                  readonly avatar?: unknown;
                })
              : {};
          const joined = store.joinRoom(roomCode, {
            ...(typeof body.seatId === 'string' ? { seatId: body.seatId } : {}),
            ...(typeof body.playerName === 'string' ? { playerName: body.playerName } : {}),
            ...(body.avatar !== undefined ? { avatar: body.avatar } : {}),
          });
          sendJson(res, 200, {
            ok: true,
            joined: {
              gameId: joined.gameId,
              roomCode: joined.roomCode,
              seatId: joined.seatId,
              seatToken: joined.seatToken,
            },
            view: joined.view,
          });
          return;
        }
        if (method === 'POST' && roomAction === 'rejoin') {
          const rawBody = await readJsonBody(req);
          const seatToken = extractSeatToken(req, parsedUrl, rawBody) ?? '';
          const rejoined = store.rejoinSeat(roomCode, seatToken);
          sendJson(res, 200, {
            ok: true,
            rejoined: {
              gameId: rejoined.gameId,
              roomCode: rejoined.roomCode,
              seatId: rejoined.seatId,
              reconnected: rejoined.reconnected,
            },
            view: rejoined.view,
          });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/games/import-replay') {
        const rawBody = await readJsonBody(req);
        const body =
          typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
            ? (rawBody as { readonly bundleJson?: string })
            : {};
        if (typeof body.bundleJson !== 'string') {
          sendJson(res, 400, {
            ok: false,
            error: { code: 'INVALID_REQUEST', message: 'bundleJson string is required' },
          });
          return;
        }
        let imported;
        try {
          imported = store.importReplay(body.bundleJson);
        } catch (err) {
          sendJson(res, 400, {
            ok: false,
            error: {
              code: 'INVALID_REPLAY',
              message: err instanceof Error ? err.message : String(err),
            },
          });
          return;
        }
        const view = store.getViewerPayload(imported.gameId, imported.defaultViewerId);
        sendJson(res, 201, { ok: true, imported, view });
        return;
      }

      const gameMatch = /^\/api\/games\/([^/]+)\/([a-z-]+)$/.exec(pathname);
      if (gameMatch) {
        const gameId = decodeURIComponent(gameMatch[1]!);
        const action = gameMatch[2]!;

        if (method === 'GET' && action === 'view') {
          const viewerId = parsedUrl.searchParams.get('viewer') ?? '';
          const seatToken = extractSeatToken(req, parsedUrl);
          const payload = store.getViewerPayload(gameId, viewerId, seatToken);
          sendJson(res, 200, { ok: true, view: payload });
          return;
        }

        if (method === 'GET' && action === 'events') {
          const viewerId = parsedUrl.searchParams.get('viewer') ?? '';
          const seatToken = extractSeatToken(req, parsedUrl);
          // Validate access & generate initial viewer-isolated snapshot BEFORE upgrading to SSE.
          const initialPayload = store.getViewerPayload(gameId, viewerId, seatToken);
          const unregisterStore = store.registerSseStream(gameId, viewerId, seatToken);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          const sub: SseSubscriber = {
            gameId,
            viewerId,
            seatToken,
            res,
            unregisterStore,
          };
          sseSubscribers.add(sub);
          req.on('close', () => removeSubscriber(sub));
          res.on('close', () => removeSubscriber(sub));
          res.write(
            `event: state\nid: ${initialPayload.revision}\ndata: ${serializeExactJson(initialPayload)}\n\n`,
          );
          return;
        }

        if (method === 'POST' && action === 'join') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly seatId?: string;
                  readonly playerName?: string;
                  readonly avatar?: unknown;
                })
              : {};
          const joined = store.joinRoom(gameId, {
            ...(typeof body.seatId === 'string' ? { seatId: body.seatId } : {}),
            ...(typeof body.playerName === 'string' ? { playerName: body.playerName } : {}),
            ...(body.avatar !== undefined ? { avatar: body.avatar } : {}),
          });
          sendJson(res, 200, {
            ok: true,
            joined: {
              gameId: joined.gameId,
              roomCode: joined.roomCode,
              seatId: joined.seatId,
              seatToken: joined.seatToken,
            },
            view: joined.view,
          });
          return;
        }

        if (method === 'POST' && action === 'rejoin') {
          const rawBody = await readJsonBody(req);
          const seatToken = extractSeatToken(req, parsedUrl, rawBody) ?? '';
          const rejoined = store.rejoinSeat(gameId, seatToken);
          sendJson(res, 200, {
            ok: true,
            rejoined: {
              gameId: rejoined.gameId,
              roomCode: rejoined.roomCode,
              seatId: rejoined.seatId,
              reconnected: rejoined.reconnected,
            },
            view: rejoined.view,
          });
          return;
        }

        if (method === 'POST' && action === 'heartbeat') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as { readonly viewerId?: string })
              : {};
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const hb = store.recordHeartbeat(gameId, body.viewerId, seatToken);
          sendJson(res, 200, { ok: true, ...hb });
          return;
        }

        if (method === 'POST' && action === 'command') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as { readonly viewerId?: string; readonly command?: unknown })
              : {};
          if (
            typeof body.viewerId !== 'string' ||
            typeof body.command !== 'object' ||
            body.command === null ||
            Array.isArray(body.command)
          ) {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId and command object are required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const result = store.submitPlayerCommand(
            gameId,
            body.viewerId,
            body.command as GameCommand,
            seatToken,
          );
          if (!result.ok) {
            sendJson(res, 400, { ok: false, error: result.error });
            return;
          }
          sendJson(res, 200, { ok: true, view: result.payload });
          return;
        }

        if (method === 'POST' && action === 'preview') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly command?: GameCommand | readonly GameCommand[];
                })
              : {};
          const validCmd =
            typeof body.command === 'object' &&
            body.command !== null &&
            (!Array.isArray(body.command) || body.command.length > 0);
          if (typeof body.viewerId !== 'string' || !validCmd) {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId and command are required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const preview = store.previewForViewer(gameId, body.viewerId, body.command!, seatToken);
          sendJson(res, preview.ok ? 200 : 400, { ok: preview.ok, preview });
          return;
        }

        if (method === 'POST' && action === 'clarity') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly heatInsurance?: {
                    readonly extraBuildSpend?: number;
                    readonly debtDelta?: number;
                    readonly sellTileIndex?: number;
                    readonly sellShares?: number;
                  };
                  readonly campaignSpend?: number;
                  readonly tenderQuote?: number;
                  readonly investment?: {
                    readonly tileIndex: number;
                    readonly action: 'build' | 'upgrade';
                    readonly buildingType?: 'R' | 'I' | 'C' | 'P';
                  };
                })
              : {};
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const clarity = store.clarityForViewer(
            gameId,
            body.viewerId,
            {
              ...(body.heatInsurance ? { heatInsurance: body.heatInsurance } : {}),
              ...(typeof body.campaignSpend === 'number' ? { campaignSpend: body.campaignSpend } : {}),
              ...(typeof body.tenderQuote === 'number' ? { tenderQuote: body.tenderQuote } : {}),
              ...(body.investment ? { investment: body.investment } : {}),
            },
            seatToken,
          );
          sendJson(res, 200, clarity);
          return;
        }

        if (method === 'POST' && action === 'step-bots') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as { readonly viewerId?: string })
              : {};
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          // W6-R8 / Wave 08: Validate viewer access & seat token BEFORE mutating state.
          if (store.isMultiplayerSession(gameId) && typeof body.viewerId !== 'string') {
            sendJson(res, 401, {
              ok: false,
              error: {
                code: 'SEAT_TOKEN_REQUIRED',
                message: 'viewerId and valid seat token are required in multiplayer mode',
              },
            });
            return;
          }
          if (typeof body.viewerId === 'string') {
            store.assertViewerAccess(gameId, body.viewerId, seatToken);
          }
          const stepRes = store.stepBots(gameId);
          const view =
            typeof body.viewerId === 'string'
              ? store.getViewerPayload(gameId, body.viewerId, seatToken)
              : null;
          sendJson(res, 200, { ok: true, ...stepRes, view });
          return;
        }

        if (method === 'POST' && action === 'advance') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as { readonly viewerId?: string })
              : {};
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          // W6-R8 / Wave 08: Validate viewer access & seat token BEFORE advancing state.
          if (store.isMultiplayerSession(gameId) && typeof body.viewerId !== 'string') {
            sendJson(res, 401, {
              ok: false,
              error: {
                code: 'SEAT_TOKEN_REQUIRED',
                message: 'viewerId and valid seat token are required in multiplayer mode',
              },
            });
            return;
          }
          if (typeof body.viewerId === 'string') {
            store.assertViewerAccess(gameId, body.viewerId, seatToken);
          }
          const advRes = store.advanceStage(gameId);
          if (!advRes.ok) {
            sendJson(res, 400, { ok: false, error: advRes.error });
            return;
          }
          const view =
            typeof body.viewerId === 'string'
              ? store.getViewerPayload(gameId, body.viewerId, seatToken)
              : null;
          sendJson(res, 200, { ...advRes, view });
          return;
        }

        if (method === 'POST' && action === 'ready') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly ready?: boolean;
                })
              : {};
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const readyRes = store.setReady(gameId, body.viewerId, body.ready ?? true, seatToken);
          sendJson(res, 200, {
            ok: true,
            allHumansReady: readyRes.allHumansReady,
            view: readyRes.payload,
          });
          return;
        }

        if (method === 'POST' && action === 'toggle-pause') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as { readonly viewerId?: string })
              : {};
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const view = store.togglePause(gameId, body.viewerId, seatToken);
          sendJson(res, 200, { ok: true, view });
          return;
        }

        if (method === 'POST' && action === 'chat') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly text?: string;
                  readonly recipientId?: string | null;
                })
              : {};
          if (typeof body.viewerId !== 'string' || typeof body.text !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId and text are required' },
            });
            return;
          }
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const view = store.postChat(
            gameId,
            body.viewerId,
            body.text,
            body.recipientId,
            seatToken,
          );
          sendJson(res, 200, { ok: true, view });
          return;
        }

        if (method === 'POST' && action === 'connection') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly playerId?: string;
                  readonly action?: 'disconnect' | 'reconnect';
                })
              : {};
          if (
            typeof body.viewerId !== 'string' ||
            (body.action !== 'disconnect' && body.action !== 'reconnect')
          ) {
            sendJson(res, 400, {
              ok: false,
              error: {
                code: 'INVALID_REQUEST',
                message: 'viewerId and action ("disconnect" | "reconnect") are required',
              },
            });
            return;
          }
          const targetPlayerId =
            typeof body.playerId === 'string' && body.playerId.trim().length > 0
              ? body.playerId
              : body.viewerId;
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const connRes = store.setPlayerConnection(
            gameId,
            body.viewerId,
            targetPlayerId,
            body.action,
            seatToken,
          );
          if (!connRes.ok) {
            sendJson(res, 400, { ok: false, error: connRes.error });
            return;
          }
          sendJson(res, 200, { ok: true, view: connRes.payload });
          return;
        }

        if (method === 'POST' && action === 'avatar') {
          const rawBody = await readJsonBody(req);
          const body =
            typeof rawBody === 'object' && rawBody !== null && !Array.isArray(rawBody)
              ? (rawBody as {
                  readonly viewerId?: string;
                  readonly playerId?: string;
                  readonly avatar?: unknown;
                })
              : {};
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const targetPlayerId =
            typeof body.playerId === 'string' && body.playerId.trim().length > 0
              ? body.playerId
              : body.viewerId;
          const seatToken = extractSeatToken(req, parsedUrl, rawBody);
          const updated = store.setSeatAvatar(
            gameId,
            body.viewerId,
            targetPlayerId,
            body.avatar ?? null,
            seatToken,
          );
          sendJson(res, 200, { ok: true, ...updated });
          return;
        }

        if (method === 'GET' && action === 'replay') {
          const seatToken = extractSeatToken(req, parsedUrl);
          const exported = store.exportAndVerifyReplay(gameId, {
            ...(seatToken !== undefined ? { seatToken } : {}),
          });
          sendJson(res, 200, {
            ok: true,
            verified: exported.verified,
            commandCount: exported.commandCount,
            ledgerCount: exported.ledgerCount,
            bundleJson: exported.bundleJson,
          });
          return;
        }
      }

      sendJson(res, 404, {
        ok: false,
        error: { code: 'NOT_FOUND', message: `Unknown route ${method} ${pathname}` },
      });
    } catch (err) {
      if (err instanceof WebAccessError || err instanceof AvatarValidationError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error: { code: err.code, message: err.message },
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      const statusCode = err instanceof RangeError || err instanceof SyntaxError ? 400 : 500;
      sendJson(res, statusCode, {
        ok: false,
        error: { code: statusCode === 400 ? 'BAD_REQUEST' : 'INTERNAL_ERROR', message },
      });
    }
  });

  // Prevent idle HTTP/1.1 keep-alive socket close races during long synchronous settlement loops.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  return {
    server,
    store,
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        unsubscribeStore();
        unsubscribePresentation();
        if (keepaliveTimer !== null) {
          clearInterval(keepaliveTimer);
        }
        for (const sub of [...sseSubscribers]) {
          removeSubscriber(sub);
          try {
            sub.res.end();
          } catch {
            // Ignore stream close errors during shutdown.
          }
        }
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections();
        }
      }),
  };
}

// Direct CLI entrypoint (`npm.cmd run web`).
const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const portEnv = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 4173;
  const port = Number.isInteger(portEnv) && portEnv >= 0 ? portEnv : 4173;
  const host = process.env.HOST ?? '127.0.0.1';
  const graceMs = process.env.MP_DISCONNECT_GRACE_MS
    ? Number.parseInt(process.env.MP_DISCONNECT_GRACE_MS, 10)
    : 45_000;
  const cliStore = new WebSessionStore({
    multiplayerDisconnectGraceMs: Number.isInteger(graceMs) && graceMs > 0 ? graceMs : 45_000,
  });
  startWebServer({ port, host, store: cliStore }).then((handle) => {
    console.log(`Metropolis Syndicate Wave 09 3D Web Server listening at ${handle.url}`);
    console.log('Supports minimal 3D bilingual VI/EN table, Local Hotseat, and Multiplayer Rooms (seat tokens + live SSE).');
    console.log('Press Ctrl+C to stop.');
  });
}
