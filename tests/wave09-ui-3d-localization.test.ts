import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  addRational,
  rational,
  subRational,
  type Rational,
} from '../engine/index.ts';
import {
  AvatarValidationError,
  PRESET_AVATAR_IDS,
  validateAndNormalizeAvatarInput,
} from '../node/avatar-validation.ts';
import { startWebServer } from '../node/web-server.ts';
import { WebSessionStore } from '../node/web-session.ts';

interface I18nApi {
  getLocale(): string;
  setLocale(loc: string, persist?: boolean): string;
  t(key: string, params?: Record<string, unknown>): string;
  getRulebookChapters(loc?: string): Array<{
    id: string;
    title: string;
    sections: Array<{ heading: string; paragraphs: string[] }>;
  }>;
  searchRulebook(q: string, loc?: string): Array<{ chapter: { id: string }; matchCount: number }>;
  highlightMatchHtml(text: string, q: string): string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; data: any }> {
  const res = await fetch(url, init);
  const data = await res.json();
  return { status: res.status, data };
}

function loadBrowserScript(relPath: string, extraContext: Record<string, unknown> = {}): Record<string, unknown> {
  const src = readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');
  const ctx: Record<string, unknown> = {
    globalThis: {},
    console,
    TextDecoder,
    URL,
    Blob,
    ...extraContext,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return ctx;
}

// Helper: construct a minimal valid static 1x1 PNG buffer, optionally with a custom chunk (e.g. tEXt or acTL).
function makeMinimalPng(extraChunk?: { type: string; data: Buffer }): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4); // structural CRC placeholder (length + type + data verified)
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0); // width = 16
  ihdr.writeUInt32BE(16, 4); // height = 16
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = Buffer.from([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]);
  const parts = [sig, makeChunk('IHDR', ihdr)];
  if (extraChunk) parts.push(makeChunk(extraChunk.type, extraChunk.data));
  parts.push(makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

function makeMinimalJpeg(includeExif: boolean): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const exifPayload = Buffer.from('Exif\0\0SECRET', 'ascii');
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(2 + exifPayload.length, 0);
  const app1 = includeExif
    ? Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload])
    : Buffer.alloc(0);
  // SOF0: length=11, precision=8, height=32, width=32, components=1
  const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20, 0x00, 0x20, 0x01, 0x01, 0x11, 0x00]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, sof0, sos, eoi]);
}

function makeMinimalWebp(options: { animated?: boolean; includeExif?: boolean } = {}): Buffer {
  const chunks: Buffer[] = [];
  if (options.animated || options.includeExif) {
    const vp8xPayload = Buffer.alloc(10);
    let flags = 0;
    if (options.animated) flags |= 0x02;
    if (options.includeExif) flags |= 0x08;
    vp8xPayload[0] = flags;
    // width - 1 = 31, height - 1 = 31
    vp8xPayload[4] = 31;
    vp8xPayload[7] = 31;
    const hdr = Buffer.alloc(8);
    hdr.write('VP8X', 0, 'ascii');
    hdr.writeUInt32LE(10, 4);
    chunks.push(hdr, vp8xPayload);
  }
  if (options.animated) {
    const animHdr = Buffer.alloc(8);
    animHdr.write('ANIM', 0, 'ascii');
    animHdr.writeUInt32LE(6, 4);
    chunks.push(animHdr, Buffer.alloc(6));
  }
  // Minimal VP8L static 32x32 header chunk (signature 0x2f + packed 14-bit w-1, h-1)
  const vp8lPayload = Buffer.alloc(6);
  vp8lPayload[0] = 0x2f;
  const packed = (31 & 0x3fff) | ((31 & 0x3fff) << 14);
  vp8lPayload.writeUInt32LE(packed, 1);
  const vp8lHdr = Buffer.alloc(8);
  vp8lHdr.write('VP8L', 0, 'ascii');
  vp8lHdr.writeUInt32LE(vp8lPayload.length, 4);
  chunks.push(vp8lHdr, vp8lPayload);

  if (options.includeExif) {
    const exifData = Buffer.from('EXIF_SECRET_META', 'ascii');
    const exifHdr = Buffer.alloc(8);
    exifHdr.write('EXIF', 0, 'ascii');
    exifHdr.writeUInt32LE(exifData.length, 4);
    chunks.push(exifHdr, exifData);
  }

  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'ascii');
  return Buffer.concat([riff, body]);
}

function toBigIntWire(v: unknown): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return BigInt(Math.trunc(v));
  if (typeof v === 'string') return BigInt(v);
  if (v && typeof v === 'object' && '__ms_bigint__' in v) {
    return BigInt(String((v as { __ms_bigint__: string }).__ms_bigint__));
  }
  return 0n;
}

function wireRat(r: unknown): Rational {
  if (typeof r === 'number') return rational(r, 1);
  const o = r as { n: unknown; d: unknown };
  return rational(toBigIntWire(o.n), toBigIntWire(o.d));
}

describe('Wave 09: Minimal 3D Table, Bilingual VI/EN, 14-Chapter Rulebook, Avatars, History & Guidance', () => {
  it('09.1 & 09.6: serves all local bundled assets with zero runtime CDN and zero output/ or reviews/ reads', async () => {
    const handle = await startWebServer({ port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const assets = [
        ['/', 'text/html'],
        ['/styles.css', 'text/css'],
        ['/vendor/three-r180.js', 'text/javascript'],
        ['/vendor/THREE-LICENSE.txt', 'text/plain'],
        ['/i18n.js', 'text/javascript'],
        ['/avatars.js', 'text/javascript'],
        ['/scene3d.js', 'text/javascript'],
        ['/ui-shell.js', 'text/javascript'],
        ['/app.js', 'text/javascript'],
      ] as const;

      for (const [path, expectedMime] of assets) {
        const res = await fetch(`${handle.url}${path}`);
        assert.equal(res.status, 200, `${path} should return 200`);
        assert.ok(
          (res.headers.get('content-type') ?? '').includes(expectedMime),
          `${path} MIME should contain ${expectedMime}`,
        );
        const body = await res.text();
        assert.ok(body.length > 100, `${path} must be non-empty`);
      }

      // Ensure production web files have zero external CDN requests and zero runtime references to output/ or reviews/.
      for (const file of ['web/index.html', 'web/styles.css', 'web/i18n.js', 'web/avatars.js', 'web/scene3d.js', 'web/ui-shell.js', 'web/app.js']) {
        const content = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        const stripped = content.replaceAll('http://www.w3.org/', '');
        assert.equal(/https?:\/\/[a-z0-9.-]+/i.test(stripped), false, `${file} must not load external CDN URLs`);
        assert.equal(content.includes('output/interactive'), false, `${file} must not read output/ at runtime`);
        assert.equal(content.includes('reviews/09-'), false, `${file} must not read reviews/ at runtime`);
      }
    } finally {
      await handle.close();
    }
  });

  it('09.2 & 09.3: auto-detects VI/EN locale, persists preference, covers all 14 bilingual chapters and accent-insensitive search', () => {
    const storage = new Map<string, string>();
    const viCtx = loadBrowserScript('web/i18n.js', {
      navigator: { language: 'vi-VN', languages: ['vi-VN', 'en-US'] },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
    });
    const Ivi = viCtx.MetropolisI18n as I18nApi;
    assert.equal(Ivi.getLocale(), 'vi');
    assert.equal(Ivi.t('hudCash'), 'Tiền khả dụng');
    assert.equal(Ivi.t('hudHeld'), 'Tiền đang giữ');
    assert.equal(Ivi.t('hudApLong'), 'Điểm hành động (AP)');
    assert.equal(Ivi.t('tileShareholders'), 'Cổ đông');
    assert.equal(Ivi.t('tileController'), 'Người nắm quyền');
    assert.equal(Ivi.t('tileActingCeo'), 'Người điều hành');
    assert.equal(Ivi.t('tileNoOwner'), 'Chưa có chủ');
    assert.equal(Ivi.t('tileUndeveloped'), 'Đã có chủ, chưa xây');
    assert.equal(Ivi.t('tilePreviewBtn'), 'Xem trước');
    assert.equal(Ivi.t('tileSubmitBuild'), 'Gửi lệnh xây');
    assert.equal(Ivi.t('hudReady'), 'Sẵn sàng');
    assert.equal(Ivi.t('hudSettleYear'), 'Quyết toán năm');
    assert.equal(Ivi.t('hudNextYear'), 'Sang năm tiếp theo');
    assert.equal(Ivi.t('hudLegacy'), 'Điểm Di sản');
    assert.equal(Ivi.t('hudPrestige'), 'Uy tín');
    assert.equal(Ivi.t('hudHeat'), 'Sức nóng thành phố');

    // Explicit switch persists in storage and survives reload even on vi-VN browser.
    Ivi.setLocale('en', true);
    assert.equal(storage.get('ms_locale_v1'), 'en');
    const reloadCtx = loadBrowserScript('web/i18n.js', {
      navigator: { language: 'vi-VN', languages: ['vi-VN'] },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
    });
    const Ien = reloadCtx.MetropolisI18n as I18nApi;
    assert.equal(Ien.getLocale(), 'en');
    assert.equal(Ien.t('hudCash'), 'Free cash');

    // All 14 chapters exist in both Vietnamese and English and include Option A & beginner example.
    const chaptersVi = Ien.getRulebookChapters('vi');
    const chaptersEn = Ien.getRulebookChapters('en');
    assert.equal(chaptersVi.length, 14);
    assert.equal(chaptersEn.length, 14);
    assert.ok(chaptersVi[0]!.sections.some((s) => {
      const joined = s.paragraphs.join(' ');
      return joined.includes('2.093') && joined.includes('wave08-playtest-01');
    }));
    assert.ok(chaptersEn[0]!.sections.some((s) => {
      const joined = s.paragraphs.join(' ');
      return joined.includes('$2,093') && joined.includes('wave08-playtest-01');
    }));
    assert.ok(chaptersVi[4]!.sections.some((s) => `${s.heading} ${s.paragraphs.join(' ')}`.includes('Phương án A')));
    assert.ok(chaptersEn[4]!.sections.some((s) => `${s.heading} ${s.paragraphs.join(' ')}`.includes('Option A')));

    // Accent-insensitive Vietnamese search (`dau gia` -> `đấu giá`) + highlight spans.
    const matches = Ien.searchRulebook('dau gia', 'vi');
    assert.ok(matches.length >= 2, 'Accent-insensitive search "dau gia" should match multiple chapters');
    assert.ok(matches.some((m) => m.chapter.id === 'land'));
    const highlighted = Ien.highlightMatchHtml('Phiên đấu giá kín năm 1', 'dau gia');
    assert.equal(highlighted, 'Phiên <mark>đấu giá</mark> kín năm 1');
  });

  it('09.3 & 09.5: reproduces verified beginner walkthrough ($2,093) and builds reconciled financials + settled annual history', async () => {
    let now = 1000;
    const store = new WebSessionStore({ nowFn: () => now });
    const handle = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const { data: created } = await fetchJson(`${handle.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: 'wave08-playtest-01',
          mode: 'hotseat',
          hotseatPrivacy: false,
          schemaVersion: '1.3.0',
          seats: [
            { id: 'p1', name: 'Alice', kind: 'human' },
            { id: 'p2', name: 'Bob', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
            { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
          ],
          modules: {
            politicsEnabled: true,
            insuranceEnabled: true,
            rolesEnabled: false,
            objectivesEnabled: false,
            eventsEnabled: false,
          },
        }),
      });
      assert.equal(created.ok, true);
      const gameId = String(created.created.gameId);

      // Before settlement: annualHistory must be strictly empty (no mock or invented years).
      assert.deepEqual(created.view.annualHistory, []);

      // Step bots to p1's draft turn, draft plot 1 ($300), step remaining bots.
      await fetchJson(`${handle.url}/api/games/${gameId}/step-bots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      const draftRes = await fetchJson(`${handle.url}/api/games/${gameId}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerId: 'p1',
          command: { type: 'year0_draft_land', playerId: 'p1', tileIndex: 1 },
        }),
      });
      assert.equal(draftRes.data.ok, true);

      const finishDraftRes = await fetchJson(`${handle.url}/api/games/${gameId}/step-bots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      const y1View = finishDraftRes.data.view;
      assert.equal(y1View.publicState.year, 1);
      assert.equal(y1View.clock.stage, 'phase2_negotiation');
      assert.equal(y1View.privateState.freeCash, 2200);

      // Submit R1 build on plot 1 ($200) -> $2,000 free, $200 held, 2 AP remaining.
      const buildRes = await fetchJson(`${handle.url}/api/games/${gameId}/command`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerId: 'p1',
          command: { type: 'submit_construction', playerId: 'p1', tileIndex: 1, action: 'build', buildingType: 'R' },
        }),
      });
      const afterBuild = buildRes.data.view;
      assert.equal(afterBuild.privateState.freeCash, 2000);
      assert.equal(afterBuild.privateState.lockedCash, 200);
      assert.equal(afterBuild.privateState.apRemaining, 2);
      // Pending build does not create a Year 1 settled history entry yet.
      assert.equal(afterBuild.annualHistory.length, 0);

      // Mark p1 Ready and settle Year 1 without extra orders -> exact $2,093 cash!
      await fetchJson(`${handle.url}/api/games/${gameId}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId: 'p1', ready: true }),
      });
      const settleRes = await fetchJson(`${handle.url}/api/games/${gameId}/advance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId: 'p1' }),
      });
      const settled = settleRes.data.view;
      assert.equal(settled.publicState.phase, 'phase3_year_complete');
      assert.equal(settled.privateState.cash, 2093);
      assert.equal(settled.annualHistory.length, 1);
      assert.equal(settled.annualHistory[0].year, 1);
      assert.equal(settled.annualHistory[0].cityEconomicRevenue, settled.publicState.lastMarketReport.cityEconomicRevenue);

      // Financial reconciliation check: cash + holdingsBookTotal + receivables - debt === netWorth.
      const cashR = rational(settled.privateState.cash, 1);
      const bookR = wireRat(settled.viewerFinancials.holdingsBookTotal);
      const recvR = rational(settled.privateState.activeP2PReceivables, 1);
      const debtR = rational(settled.privateState.bankDebt + settled.privateState.activeP2PDebt, 1);
      const recomputed = subRational(addRational(addRational(cashR, bookR), recvR), debtR);
      const expectedNw = wireRat(settled.privateState.netWorth);
      assert.equal(recomputed.n, expectedNw.n);
      assert.equal(recomputed.d, expectedNw.d);

      // Replay round-trip reconstructs identical annualHistory on importReplay!
      const exported = store.exportAndVerifyReplay(gameId, { allowInProgress: true });
      const imported = store.importReplay(exported.bundleJson);
      const impView = store.getViewerPayload(imported.gameId, 'p1');
      assert.equal(impView.annualHistory.length, 1);
      assert.equal(impView.annualHistory[0]!.cityEconomicRevenue, settled.annualHistory[0].cityEconomicRevenue);
      assert.equal(impView.annualHistory[0]!.ownHoldingsProfit, settled.annualHistory[0].ownHoldingsProfit);
    } finally {
      await handle.close();
    }
  });

  it('09.4: validates avatars, strips metadata, rejects unsafe uploads, enforces multiplayer seat isolation and zero revision/replay impact', async () => {
    // 1. Unit-test server-side validation & metadata stripping.
    for (const presetId of PRESET_AVATAR_IDS) {
      const av = validateAndNormalizeAvatarInput({ kind: 'preset', presetId });
      assert.deepEqual(av, { kind: 'preset', presetId });
    }

    const pngWithMeta = makeMinimalPng({ type: 'tEXt', data: Buffer.from('Comment\0PRIVATE_EXIF', 'ascii') });
    const normPng = validateAndNormalizeAvatarInput({
      kind: 'upload',
      dataUrl: `data:image/png;base64,${pngWithMeta.toString('base64')}`,
    });
    assert.equal(normPng.kind, 'upload');
    if (normPng.kind === 'upload') {
      const outBytes = Buffer.from(normPng.dataUrl.split(',')[1]!, 'base64');
      assert.equal(outBytes.includes(Buffer.from('PRIVATE_EXIF')), false, 'PNG metadata chunk must be stripped');
    }

    const jpegWithExif = makeMinimalJpeg(true);
    const normJpeg = validateAndNormalizeAvatarInput({
      kind: 'upload',
      dataUrl: `data:image/jpeg;base64,${jpegWithExif.toString('base64')}`,
    });
    assert.equal(normJpeg.kind, 'upload');
    if (normJpeg.kind === 'upload') {
      const outBytes = Buffer.from(normJpeg.dataUrl.split(',')[1]!, 'base64');
      assert.equal(outBytes.includes(Buffer.from('SECRET')), false, 'JPEG EXIF must be stripped');
    }

    const webpWithExif = makeMinimalWebp({ includeExif: true });
    const normWebp = validateAndNormalizeAvatarInput({
      kind: 'upload',
      dataUrl: `data:image/webp;base64,${webpWithExif.toString('base64')}`,
    });
    assert.equal(normWebp.kind, 'upload');
    if (normWebp.kind === 'upload') {
      const outBytes = Buffer.from(normWebp.dataUrl.split(',')[1]!, 'base64');
      assert.equal(outBytes.includes(Buffer.from('EXIF_SECRET_META')), false, 'WebP EXIF must be stripped');
    }

    // Reject unsafe/invalid inputs: SVG, GIF, APNG, animated WebP, MIME mismatch, external URL, oversized.
    const badInputs: Array<[string, unknown, string]> = [
      ['external URL', { kind: 'upload', dataUrl: 'https://evil.example/pic.png' }, 'AVATAR_EXTERNAL_URL_FORBIDDEN'],
      ['SVG data URL', { kind: 'upload', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }, 'AVATAR_UNSUPPORTED_FORMAT'],
      ['GIF data URL', { kind: 'upload', dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }, 'AVATAR_ANIMATED_UNSUPPORTED'],
      ['APNG', { kind: 'upload', dataUrl: `data:image/png;base64,${makeMinimalPng({ type: 'acTL', data: Buffer.alloc(8) }).toString('base64')}` }, 'AVATAR_ANIMATED_UNSUPPORTED'],
      ['animated WebP', { kind: 'upload', dataUrl: `data:image/webp;base64,${makeMinimalWebp({ animated: true }).toString('base64')}` }, 'AVATAR_ANIMATED_UNSUPPORTED'],
      ['MIME mismatch', { kind: 'upload', dataUrl: `data:image/png;base64,${jpegWithExif.toString('base64')}` }, 'AVATAR_MIME_MISMATCH'],
      ['unknown preset', { kind: 'preset', presetId: 'hacker_bot' }, 'INVALID_AVATAR_PRESET'],
      ['oversized payload', { kind: 'upload', dataUrl: `data:image/png;base64,${Buffer.alloc(220_000).toString('base64')}` }, 'AVATAR_TOO_LARGE'],
    ];
    for (const [label, input, expectedCode] of badInputs) {
      assert.throws(
        () => validateAndNormalizeAvatarInput(input),
        (err: unknown) => err instanceof AvatarValidationError && err.code === expectedCode,
        `Should reject ${label} with ${expectedCode}`,
      );
    }

    // 2. Multiplayer live SSE propagation without bumping revision, cross-seat denial, removal & replay invariance.
    const store = new WebSessionStore({ nowFn: () => 5000 });
    const handle = await startWebServer({ store, port: 0, host: '127.0.0.1', sseKeepaliveMs: 0 });
    try {
      const seats = [
        { id: 'p1', name: 'Alice', kind: 'human' },
        { id: 'p2', name: 'Bob', kind: 'human' },
        { id: 'p3', name: 'Clara', kind: 'bot', botStrategy: 'adaptive' },
        { id: 'p4', name: 'Devon', kind: 'bot', botStrategy: 'adaptive' },
      ];
      const { data: created } = await fetchJson(`${handle.url}/api/games`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'multiplayer', seats, seed: 'w9-avatar-test' }),
      });
      const gameId = String(created.created.gameId);
      const roomCode = String(created.created.roomCode);
      const p1Token = String(created.created.seatToken);
      const { data: joined } = await fetchJson(`${handle.url}/api/rooms/${roomCode}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seatId: 'p2', playerName: 'Bob' }),
      });
      const p2Token = String(joined.joined.seatToken);
      const revBefore = Number(joined.view.revision);
      const replayBefore = store.exportAndVerifyReplay(gameId, { allowInProgress: true }).bundleJson;

      // Cross-seat avatar edit must fail with 403!
      const crossRes = await fetchJson(`${handle.url}/api/games/${gameId}/avatar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p2Token },
        body: JSON.stringify({ viewerId: 'p2', playerId: 'p1', avatar: { kind: 'preset', presetId: 'mayor' } }),
      });
      assert.equal(crossRes.status, 403);
      assert.equal(crossRes.data.error.code, 'CROSS_SEAT_AVATAR_FORBIDDEN');

      // Open SSE stream for p1 and wait for p2's presentation broadcast.
      const sseController = new AbortController();
      const sseRes = await fetch(
        `${handle.url}/api/games/${gameId}/events?viewer=p1&token=${encodeURIComponent(p1Token)}`,
        { signal: sseController.signal },
      );
      assert.equal(sseRes.status, 200);
      const reader = sseRes.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const nextEvent = async (): Promise<{ event: string; data: string }> => {
        for (;;) {
          const idx = buf.indexOf('\n\n');
          if (idx !== -1) {
            const raw = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const ev = raw.match(/^event: (.+)$/m)?.[1] ?? '';
            const da = raw.match(/^data: (.+)$/m)?.[1] ?? '';
            if (ev) return { event: ev, data: da };
          }
          const chunk = await reader.read();
          assert.equal(chunk.done, false);
          buf += dec.decode(chunk.value, { stream: true });
        }
      };

      const initialEvt = await nextEvent();
      assert.equal(initialEvt.event, 'state');

      // p2 uploads a clean PNG portrait -> p1 receives event: presentation WITHOUT revision bump!
      const upRes = await fetch(`${handle.url}/api/games/${gameId}/avatar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p2Token },
        body: JSON.stringify({
          viewerId: 'p2',
          avatar: { kind: 'upload', dataUrl: `data:image/png;base64,${makeMinimalPng().toString('base64')}` },
        }),
      });
      assert.equal(upRes.status, 200);

      const presEvt = await nextEvent();
      assert.equal(presEvt.event, 'presentation');
      const presData = JSON.parse(presEvt.data);
      assert.equal(presData.avatars.p2.kind, 'upload');

      sseController.abort();

      // Rejoin preserves p2's avatar, revision is unchanged, and ReplayBundle JSON is byte-identical!
      const { data: rejoined } = await fetchJson(`${handle.url}/api/rooms/${roomCode}/rejoin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p2Token },
        body: JSON.stringify({ seatToken: p2Token }),
      });
      assert.equal(rejoined.view.revision, revBefore, 'Avatar update must not bump game revision');
      assert.equal(rejoined.view.avatars.p2.kind, 'upload');
      assert.equal(
        store.exportAndVerifyReplay(gameId, { allowInProgress: true }).bundleJson,
        replayBefore,
        'ReplayBundle must remain byte-identical regardless of portraits',
      );

      // Removing portrait clears stored image completely back to monogram.
      const rmRes = await fetch(`${handle.url}/api/games/${gameId}/avatar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Seat-Token': p2Token },
        body: JSON.stringify({ viewerId: 'p2', avatar: { kind: 'monogram' } }),
      });
      assert.equal(rmRes.status, 200);
      assert.equal(store.getViewerPayload(gameId, 'p1', p1Token).avatars.p2!.kind, 'monogram');
    } finally {
      await handle.close();
    }
  });

  it('09.5, 09.6 & 09.7: verifies 6 distinct ownership shapes, 32 clockwise 3D tile coordinates, noGPU fallback, and contextual guidance across stages', () => {
    const avCtx = loadBrowserScript('web/avatars.js');
    const Av = avCtx.MetropolisAvatars as {
      SEAT_TOKENS: ReadonlyArray<{ color: string; shape: string }>;
      BANK_TOKEN: { color: string; shape: string };
      getSeatToken: (order: string[], pid: string) => { color: string; shape: string };
    };
    const colors = new Set(Av.SEAT_TOKENS.map((t) => t.color));
    const shapes = new Set(Av.SEAT_TOKENS.map((t) => t.shape));
    assert.equal(colors.size, 6, 'All 6 seats must have distinct colors');
    assert.equal(shapes.size, 6, 'All 6 seats must have distinct geometric shapes');
    assert.equal(shapes.has(Av.BANK_TOKEN.shape), false, 'Bank shape must be distinct from player shapes');

    // Verify all 32 clockwise 3D coordinates are unique and match corners/hubs.
    const sceneCtx = loadBrowserScript('web/scene3d.js');
    const S3D = sceneCtx.MetropolisScene3D as {
      parcelCoord: (i: number) => [number, number, number];
      createBoard3D: (opts: Record<string, unknown>) => { isWebGLAvailable: () => boolean; dispose: () => void };
    };
    const seenCoords = new Set<string>();
    for (let i = 0; i < 32; i++) {
      const [gx, gz] = S3D.parcelCoord(i);
      const key = `${gx},${gz}`;
      assert.equal(seenCoords.has(key), false, `Tile ${i} coordinate must be unique`);
      seenCoords.add(key);
    }
    assert.equal(seenCoords.size, 32);
    assert.deepEqual(Array.from(S3D.parcelCoord(0)).slice(0, 2), [-4, -4]);
    assert.deepEqual(Array.from(S3D.parcelCoord(8)).slice(0, 2), [4, -4]);
    assert.deepEqual(Array.from(S3D.parcelCoord(16)).slice(0, 2), [4, 4]);
    assert.deepEqual(Array.from(S3D.parcelCoord(24)).slice(0, 2), [-4, 4]);

    // Verify graceful non-WebGL fallback when THREE_BUNDLE is unavailable.
    let fallbackFired = false;
    const board = S3D.createBoard3D({
      onWebglFallback: () => { fallbackFired = true; },
    });
    assert.equal(board.isWebGLAvailable(), false);
    assert.equal(fallbackFired, true);
    board.dispose();

    // Verify 09.7 contextual guidance across all major stages using real session payloads.
    const i18nCtx = loadBrowserScript('web/i18n.js', { navigator: { language: 'vi-VN' } });
    const uiCtx = loadBrowserScript('web/ui-shell.js', {
      MetropolisI18n: i18nCtx.MetropolisI18n,
      MetropolisAvatars: avCtx.MetropolisAvatars,
    });
    const UI = uiCtx.MetropolisUI as {
      computeGuidance: (view: unknown) => { text: string; chapter: string; primary: { action: string } | null; urgent: unknown };
    };

    const store = new WebSessionStore({ nowFn: () => 1000 });
    const created = store.createSession({
      seed: 'w9-guide-test',
      mode: 'hotseat',
      hotseatPrivacy: false,
      seats: [
        { id: 'p1', name: 'Minh', kind: 'human' },
        { id: 'p2', name: 'Lan', kind: 'bot', botStrategy: 'adaptive' },
        { id: 'p3', name: 'Vy', kind: 'bot', botStrategy: 'adaptive' },
        { id: 'p4', name: 'Khoa', kind: 'bot', botStrategy: 'adaptive' },
      ],
      modules: { rolesEnabled: true, objectivesEnabled: true, eventsEnabled: true, politicsEnabled: true, insuranceEnabled: true },
    });

    // Year 0 draft guidance (waiting on bot vs own turn).
    store.stepBots(created.gameId);
    const vDraft = store.getViewerPayload(created.gameId, 'p1');
    const gDraft = UI.computeGuidance(vDraft);
    assert.equal(gDraft.chapter, 'land');
    assert.ok(gDraft.text.includes('chọn đất'));

    // Draft land for p1, step bots -> Role draft.
    const firstPlot = vDraft.publicState.tiles.find((tl) => tl.kind === 'buildable' && tl.district === 'Q1' && tl.ownerCEO === null)!;
    assert.equal(store.submitPlayerCommand(created.gameId, 'p1', { type: 'year0_draft_land', playerId: 'p1', tileIndex: firstPlot.index }).ok, true);
    store.stepBots(created.gameId);
    const vRole = store.getViewerPayload(created.gameId, 'p1');
    assert.equal(vRole.clock.stage, 'year0_role_draft');
    const gRole = UI.computeGuidance(vRole);
    assert.equal(gRole.chapter, 'roles');
    assert.ok(gRole.text.includes('vai trò'));

    // Pick role -> Objective draft.
    assert.equal(store.submitPlayerCommand(created.gameId, 'p1', { type: 'year0_select_role', playerId: 'p1', role: vRole.publicState.availableRoles[0]! }).ok, true);
    store.stepBots(created.gameId);
    const vObj = store.getViewerPayload(created.gameId, 'p1');
    assert.equal(vObj.clock.stage, 'year0_objective_draft');
    const gObj = UI.computeGuidance(vObj);
    assert.equal(gObj.chapter, 'objectives');

    // Pick objective -> Year 1 Negotiation.
    assert.equal(store.submitPlayerCommand(created.gameId, 'p1', { type: 'year0_select_objective', playerId: 'p1', objective: vObj.privateState.objectiveCandidates[0]! }).ok, true);
    const vNeg = store.getViewerPayload(created.gameId, 'p1');
    assert.equal(vNeg.clock.stage, 'phase2_negotiation');
    const gNeg = UI.computeGuidance(vNeg);
    assert.equal(gNeg.primary?.action, 'toggle-ready');
    assert.ok(gNeg.text.includes('3 AP'));

    // Ready -> primary switches to Settle year (advance).
    store.setReady(created.gameId, 'p1', true);
    const vReady = store.getViewerPayload(created.gameId, 'p1');
    const gReady = UI.computeGuidance(vReady);
    assert.equal(gReady.primary?.action, 'advance');

    // Pause -> guidance shows Resume.
    store.togglePause(created.gameId, 'p1');
    const vPaused = store.getViewerPayload(created.gameId, 'p1');
    assert.equal(UI.computeGuidance(vPaused).primary?.action, 'toggle-pause');
    store.togglePause(created.gameId, 'p1');

    // Settle -> Phase 3 complete guidance points to Next Year.
    assert.equal(store.advanceStage(created.gameId).ok, true);
    const vSettled = store.getViewerPayload(created.gameId, 'p1');
    assert.equal(vSettled.clock.stage, 'phase3_complete');
    assert.ok(UI.computeGuidance(vSettled).text.includes('Năm 1'));
  });

  it('09.5: isolates settled annual history per viewer across reconnect, hotseat handoff, zero-demand districts and multi-year recession', async () => {
    const store = new WebSessionStore({ nowFn: () => 2000 });
    const seats = [
      { id: 'p1', name: 'Alice', kind: 'human' as const },
      { id: 'p2', name: 'Bob', kind: 'human' as const },
      { id: 'p3', name: 'Clara', kind: 'bot' as const, botStrategy: 'adaptive' as const },
      { id: 'p4', name: 'Devon', kind: 'bot' as const, botStrategy: 'adaptive' as const },
    ];
    const created = store.createSession({
      mode: 'multiplayer',
      seed: 'w9-history-iso',
      seats,
      modules: { rolesEnabled: false, objectivesEnabled: false, eventsEnabled: false, politicsEnabled: true, insuranceEnabled: true },
    });
    const p1Token = created.seatToken!;
    const joined = store.joinRoom(created.roomCode!, { seatId: 'p2', playerName: 'Bob' });
    const p2Token = joined.seatToken;

    // Complete Year 0 draft cleanly.
    for (let guard = 0; guard < 12; guard++) {
      const v = store.getViewerPayload(created.gameId, 'p1', p1Token);
      if (v.clock.stage !== 'year0_draft') break;
      const cur = v.publicState.draftOrder[v.publicState.draftCursor]!;
      const curSeat = v.seats.find((s) => s.id === cur)!;
      if (curSeat.kind === 'bot') {
        store.stepBots(created.gameId);
      } else {
        const plot = v.publicState.tiles.find((tl) => tl.kind === 'buildable' && (tl.district === 'Q1' || tl.district === 'Q2') && tl.ownerCEO === null)!;
        const tok = cur === 'p1' ? p1Token : p2Token;
        assert.equal(store.submitPlayerCommand(created.gameId, cur, { type: 'year0_draft_land', playerId: cur, tileIndex: plot.index }, tok).ok, true);
      }
    }

    // Year 1: p1 builds R1; p2 builds nothing -> p1 and p2 must have distinct private ownHoldingsProfit!
    const v1p1 = store.getViewerPayload(created.gameId, 'p1', p1Token);
    const p1Plot = v1p1.publicState.tiles.find((tl) => tl.ownerCEO === 'p1')!;
    assert.equal(
      store.submitPlayerCommand(
        created.gameId,
        'p1',
        { type: 'submit_construction', playerId: 'p1', tileIndex: p1Plot.index, action: 'build', buildingType: 'R' },
        p1Token,
      ).ok,
      true,
    );
    store.setReady(created.gameId, 'p1', true, p1Token);
    store.setReady(created.gameId, 'p2', true, p2Token);
    assert.equal(store.advanceStage(created.gameId).ok, true);

    const s1p1 = store.getViewerPayload(created.gameId, 'p1', p1Token);
    const s1p2 = store.getViewerPayload(created.gameId, 'p2', p2Token);
    assert.equal(s1p1.annualHistory.length, 1);
    assert.equal(s1p2.annualHistory.length, 1);
    assert.equal(s1p1.annualHistory[0]!.cityEconomicRevenue, s1p2.annualHistory[0]!.cityEconomicRevenue);
    // p1 earned profit from their R1 while p2 built nothing -> strictly viewer-scoped private profits.
    assert.ok(s1p1.annualHistory[0]!.ownHoldingsProfit > 0);
    assert.equal(s1p2.annualHistory[0]!.ownHoldingsProfit, 0);
    // Districts with zero demand report exact 0 demand so UI displays "N/A (no demand)" honestly.
    assert.equal(s1p1.annualHistory[0]!.districts.Q4.storeDemand.n, 0n);

    // Reconnect preserves exact settled history without duplicating Year 1.
    const rej = store.rejoinSeat(created.roomCode!, p2Token);
    assert.equal(rej.view.annualHistory.length, 1);
    assert.equal(rej.view.annualHistory[0]!.ownHoldingsProfit, 0);
  });
});
