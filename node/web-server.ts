import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeExactJson, type GameCommand } from '../engine/index.ts';
import {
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
        rejectBody(new RangeError('Request body too large'));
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
}): Promise<WebServerHandle> {
  const host = options?.host ?? '127.0.0.1';
  const port = options?.port ?? 4173;
  const store = options?.store ?? new WebSessionStore();
  const webDir = resolve(options?.webDir ?? 'web');

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      const parsedUrl = new URL(req.url ?? '/', `http://${host}`);
      const pathname = parsedUrl.pathname;

      // Static web assets (index.html, styles.css, app.js).
      if (method === 'GET' && !pathname.startsWith('/api/')) {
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
        const view = store.getViewerPayload(created.gameId, created.defaultViewerId);
        sendJson(res, 201, { ok: true, created, view });
        return;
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
          const payload = store.getViewerPayload(gameId, viewerId);
          sendJson(res, 200, { ok: true, view: payload });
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
          const result = store.submitPlayerCommand(
            gameId,
            body.viewerId,
            body.command as GameCommand,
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
          const preview = store.previewForViewer(gameId, body.viewerId, body.command!);
          sendJson(res, preview.ok ? 200 : 400, { ok: preview.ok, preview });
          return;
        }

        if (method === 'POST' && action === 'step-bots') {
          const body = (await readJsonBody(req)) as { readonly viewerId?: string };
          // W6-R8: Validate supplied viewer access BEFORE executing bot actions on session state.
          if (typeof body.viewerId === 'string') {
            store.assertViewerAccess(gameId, body.viewerId);
          }
          const stepRes = store.stepBots(gameId);
          const view =
            typeof body.viewerId === 'string'
              ? store.getViewerPayload(gameId, body.viewerId)
              : null;
          sendJson(res, 200, { ok: true, ...stepRes, view });
          return;
        }

        if (method === 'POST' && action === 'advance') {
          const body = (await readJsonBody(req)) as { readonly viewerId?: string };
          // W6-R8: Validate supplied viewer access BEFORE advancing session state.
          if (typeof body.viewerId === 'string') {
            store.assertViewerAccess(gameId, body.viewerId);
          }
          const advRes = store.advanceStage(gameId);
          if (!advRes.ok) {
            sendJson(res, 400, { ok: false, error: advRes.error });
            return;
          }
          const view =
            typeof body.viewerId === 'string'
              ? store.getViewerPayload(gameId, body.viewerId)
              : null;
          sendJson(res, 200, { ...advRes, view });
          return;
        }

        if (method === 'POST' && action === 'ready') {
          const body = (await readJsonBody(req)) as {
            readonly viewerId?: string;
            readonly ready?: boolean;
          };
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const readyRes = store.setReady(gameId, body.viewerId, body.ready ?? true);
          sendJson(res, 200, {
            ok: true,
            allHumansReady: readyRes.allHumansReady,
            view: readyRes.payload,
          });
          return;
        }

        if (method === 'POST' && action === 'toggle-pause') {
          const body = (await readJsonBody(req)) as { readonly viewerId?: string };
          if (typeof body.viewerId !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId is required' },
            });
            return;
          }
          const view = store.togglePause(gameId, body.viewerId);
          sendJson(res, 200, { ok: true, view });
          return;
        }

        if (method === 'POST' && action === 'chat') {
          const body = (await readJsonBody(req)) as {
            readonly viewerId?: string;
            readonly text?: string;
            readonly recipientId?: string | null;
          };
          if (typeof body.viewerId !== 'string' || typeof body.text !== 'string') {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'INVALID_REQUEST', message: 'viewerId and text are required' },
            });
            return;
          }
          const view = store.postChat(gameId, body.viewerId, body.text, body.recipientId);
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
          const connRes = store.setPlayerConnection(
            gameId,
            body.viewerId,
            targetPlayerId,
            body.action,
          );
          if (!connRes.ok) {
            sendJson(res, 400, { ok: false, error: connRes.error });
            return;
          }
          sendJson(res, 200, { ok: true, view: connRes.payload });
          return;
        }

        if (method === 'GET' && action === 'replay') {
          const exported = store.exportAndVerifyReplay(gameId);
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
      if (err instanceof WebAccessError) {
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
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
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
  startWebServer({ port, host }).then((handle) => {
    console.log(`Metropolis Syndicate Wave 06 Web Prototype listening at ${handle.url}`);
    console.log('Press Ctrl+C to stop.');
  });
}
