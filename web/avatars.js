// Metropolis Syndicate · Wave 09 Player Portraits, Seat Ownership Shapes & Safe Image Upload (09.4 & 09.5)
// Classic script attaching globalThis.MetropolisAvatars (zero external URLs, zero runtime CDN).
(function initMetropolisAvatars(globalScope) {
  'use strict';

  // Six stable seat identities pairing distinct high-contrast colors with distinct non-color geometric shapes (09.5).
  const SEAT_TOKENS = Object.freeze([
    { color: '#1d4ed8', soft: '#dbeafe', shape: 'circle', labelEn: 'Circle', labelVi: 'Tròn' },
    { color: '#0f766e', soft: '#ccfbf1', shape: 'square', labelEn: 'Square', labelVi: 'Vuông' },
    { color: '#b45309', soft: '#fef3c7', shape: 'triangle', labelEn: 'Triangle', labelVi: 'Tam giác' },
    { color: '#6d28d9', soft: '#ede9fe', shape: 'diamond', labelEn: 'Diamond', labelVi: 'Thoi' },
    { color: '#be123c', soft: '#ffe4e6', shape: 'pentagon', labelEn: 'Pentagon', labelVi: 'Ngũ giác' },
    { color: '#3f6212', soft: '#ecfccb', shape: 'star', labelEn: 'Star', labelVi: 'Sao' },
  ]);

  const BANK_TOKEN = Object.freeze({
    color: '#475569',
    soft: '#e2e8f0',
    shape: 'hexagon',
    labelEn: 'Bank',
    labelVi: 'Ngân hàng',
  });

  const PRESET_LIST = Object.freeze([
    {
      id: 'architect',
      nameEn: 'Architect',
      nameVi: 'Kiến trúc sư',
      bg: '#dbeafe',
      accent: '#1d4ed8',
      svg: '<circle cx="32" cy="24" r="11" fill="#1e3a8a"/><path d="M13 54c2-11 10-16 19-16s17 5 19 16" fill="#2563eb"/><path d="M21 20h22l-3-8H24z" fill="#60a5fa"/><rect x="26" y="42" width="12" height="10" rx="2" fill="#eff6ff"/>',
    },
    {
      id: 'financier',
      nameEn: 'Financier',
      nameVi: 'Tài phiệt',
      bg: '#ccfbf1',
      accent: '#0f766e',
      svg: '<circle cx="32" cy="23" r="10.5" fill="#115e59"/><path d="M14 54c2-11 9-16 18-16s16 5 18 16" fill="#0f766e"/><path d="M29 38l3 14 3-14z" fill="#f59e0b"/><circle cx="28" cy="22" r="2.2" fill="#ccfbf1"/><circle cx="36" cy="22" r="2.2" fill="#ccfbf1"/><path d="M30 22h4" stroke="#ccfbf1" stroke-width="1.5"/>',
    },
    {
      id: 'mayor',
      nameEn: 'Civic Mayor',
      nameVi: 'Thị trưởng',
      bg: '#ede9fe',
      accent: '#6d28d9',
      svg: '<circle cx="32" cy="24" r="10.5" fill="#4c1d95"/><path d="M13 54c2-11 10-16 19-16s17 5 19 16" fill="#6d28d9"/><path d="M22 14l4 5 6-7 6 7 4-5v4H22z" fill="#fbbf24"/><circle cx="32" cy="46" r="4" fill="#ddd6fe"/>',
    },
    {
      id: 'industrialist',
      nameEn: 'Industrialist',
      nameVi: 'Nhà công nghiệp',
      bg: '#fef3c7',
      accent: '#b45309',
      svg: '<circle cx="32" cy="25" r="10" fill="#78350f"/><path d="M13 54c2-11 10-16 19-16s17 5 19 16" fill="#b45309"/><path d="M20 21c0-7 5-11 12-11s12 4 12 11z" fill="#f59e0b"/><rect x="18" y="19" width="28" height="3.5" rx="1.7" fill="#d97706"/>',
    },
    {
      id: 'navigator',
      nameEn: 'Transit Chief',
      nameVi: 'Chủ vận tải',
      bg: '#e0f2fe',
      accent: '#0369a1',
      svg: '<circle cx="32" cy="24" r="10.5" fill="#0c4a6e"/><path d="M14 54c2-11 9-16 18-16s16 5 18 16" fill="#0284c7"/><path d="M21 17h22l-2-5H23z" fill="#0369a1"/><circle cx="32" cy="46" r="5" fill="none" stroke="#bae6fd" stroke-width="2.5"/><path d="M32 41v10M27 46h10" stroke="#bae6fd" stroke-width="2"/>',
    },
    {
      id: 'mogul',
      nameEn: 'Media Mogul',
      nameVi: 'Truyền thông',
      bg: '#ffe4e6',
      accent: '#be123c',
      svg: '<circle cx="32" cy="24" r="10.5" fill="#881337"/><path d="M14 54c2-11 9-16 18-16s16 5 18 16" fill="#be123c"/><path d="M24 23a8 8 0 0 1 16 0" fill="none" stroke="#fda4af" stroke-width="2.5"/><circle cx="44" cy="24" r="3" fill="#fb7185"/>',
    },
    {
      id: 'builder',
      nameEn: 'Urban Planner',
      nameVi: 'Quy hoạch đô thị',
      bg: '#ecfccb',
      accent: '#3f6212',
      svg: '<circle cx="32" cy="24" r="10.5" fill="#365314"/><path d="M13 54c2-11 10-16 19-16s17 5 19 16" fill="#4d7c0f"/><path d="M23 48l9-9 9 9" fill="none" stroke="#d9f99d" stroke-width="2.5" stroke-linecap="round"/>',
    },
    {
      id: 'strategist',
      nameEn: 'Strategist',
      nameVi: 'Chiến lược gia',
      bg: '#f1f5f9',
      accent: '#334155',
      svg: '<circle cx="32" cy="24" r="10.5" fill="#0f172a"/><path d="M14 54c2-11 9-16 18-16s16 5 18 16" fill="#334155"/><polygon points="32,40 37,46 32,52 27,46" fill="#94a3b8"/>',
    },
  ]);

  const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
  const MAX_SOURCE_PIXELS = 4_000_000;
  const TARGET_THUMB_SIZE = 128;

  function escapeHtml(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function getSeatToken(playerOrder, playerId) {
    if (!playerId || playerId === '__BANK__') return BANK_TOKEN;
    const idx = Array.isArray(playerOrder) ? playerOrder.indexOf(playerId) : -1;
    if (idx < 0) return SEAT_TOKENS[0];
    return SEAT_TOKENS[idx % SEAT_TOKENS.length];
  }

  function renderShapeSvg(shape, color, size = 12) {
    const c = escapeHtml(color || '#1d4ed8');
    const s = Number(size) || 12;
    let body = `<circle cx="8" cy="8" r="6" fill="${c}"/>`;
    if (shape === 'square') {
      body = `<rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="${c}"/>`;
    } else if (shape === 'triangle') {
      body = `<polygon points="8,1.8 14.4,13.5 1.6,13.5" fill="${c}"/>`;
    } else if (shape === 'diamond') {
      body = `<polygon points="8,1.5 14.5,8 8,14.5 1.5,8" fill="${c}"/>`;
    } else if (shape === 'pentagon') {
      body = `<polygon points="8,1.5 14.3,6.2 11.9,13.8 4.1,13.8 1.7,6.2" fill="${c}"/>`;
    } else if (shape === 'star') {
      body = `<polygon points="8,1.2 9.9,5.6 14.7,6.0 11.0,9.1 12.2,13.9 8,11.3 3.8,13.9 5.0,9.1 1.3,6.0 6.1,5.6" fill="${c}"/>`;
    } else if (shape === 'hexagon') {
      body = `<polygon points="4.5,2 11.5,2 14.8,8 11.5,14 4.5,14 1.2,8" fill="${c}"/>`;
    }
    return `<svg class="seat-shape-svg" width="${s}" height="${s}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
  }

  function getMonogram(name, fallbackId) {
    const clean = String(name || fallbackId || '?').trim();
    if (!clean) return '?';
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }

  function renderPresetSvg(presetId) {
    const preset = PRESET_LIST.find((p) => p.id === presetId) || PRESET_LIST[0];
    return `<svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true"><rect width="64" height="64" rx="32" fill="${preset.bg}"/>${preset.svg}</svg>`;
  }

  function renderAvatarHtml({ avatar, name, playerId, playerOrder, size = 32, showShape = true }) {
    const token = getSeatToken(playerOrder, playerId);
    const sz = Number(size) || 32;
    let inner = '';
    if (avatar && avatar.kind === 'upload' && typeof avatar.dataUrl === 'string' && avatar.dataUrl.startsWith('data:image/')) {
      inner = `<img src="${escapeHtml(avatar.dataUrl)}" alt="${escapeHtml(name || playerId || '')}" width="${sz}" height="${sz}" />`;
    } else if (avatar && avatar.kind === 'preset' && avatar.presetId) {
      inner = renderPresetSvg(avatar.presetId);
    } else {
      const mono = escapeHtml(getMonogram(name, playerId));
      inner = `<span class="av-mono" style="background:${token.soft};color:${token.color}">${mono}</span>`;
    }
    const shapeHtml = showShape
      ? `<span class="av-shape-pin" title="${escapeHtml(token.shape)}">${renderShapeSvg(token.shape, token.color, Math.max(10, Math.round(sz * 0.36)))}</span>`
      : '';
    return `<span class="av-circle" style="width:${sz}px;height:${sz}px;--seat-color:${token.color}">${inner}${shapeHtml}</span>`;
  }

  // Binary container inspection before browser decode so SVG, GIF, APNG, animated WebP, and mismatches fail fast.
  function inspectImageBinary(bytes, declaredMime) {
    if (!bytes || bytes.length < 12) {
      return { ok: false, code: 'avatarErrDecode' };
    }
    // Reject SVG / XML payloads regardless of declared MIME type.
    const headAscii = new TextDecoder('ascii', { fatal: false }).decode(bytes.subarray(0, 64)).toLowerCase();
    if (headAscii.includes('<svg') || headAscii.includes('<?xml')) {
      return { ok: false, code: 'avatarErrType' };
    }
    // Reject GIF.
    if (headAscii.startsWith('gif87a') || headAscii.startsWith('gif89a')) {
      return { ok: false, code: 'avatarErrAnimated' };
    }

    const isPng =
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isWebp =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;

    if (!isPng && !isJpeg && !isWebp) {
      return { ok: false, code: 'avatarErrType' };
    }

    const actualMime = isPng ? 'image/png' : isJpeg ? 'image/jpeg' : 'image/webp';
    if (declaredMime && declaredMime !== actualMime && !(declaredMime === 'image/jpg' && actualMime === 'image/jpeg')) {
      return { ok: false, code: 'avatarErrType' };
    }

    // Detect APNG animation chunk (acTL).
    if (isPng) {
      let off = 8;
      while (off + 12 <= bytes.length) {
        const len = ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
        const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
        if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
          return { ok: false, code: 'avatarErrAnimated' };
        }
        if (type === 'IEND') break;
        off += 12 + len;
      }
    }

    // Detect animated WebP (ANIM chunk or VP8X animation flag bit 0x02).
    if (isWebp) {
      let off = 12;
      while (off + 8 <= bytes.length) {
        const fourcc = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
        const size = (bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24)) >>> 0;
        if (fourcc === 'ANIM' || fourcc === 'ANMF') {
          return { ok: false, code: 'avatarErrAnimated' };
        }
        if (fourcc === 'VP8X' && off + 9 <= bytes.length && (bytes[off + 8] & 0x02) !== 0) {
          return { ok: false, code: 'avatarErrAnimated' };
        }
        off += 8 + size + (size % 2);
      }
    }

    return { ok: true, actualMime };
  }

  async function processLocalAvatarFile(file, fitMode = 'crop') {
    if (!file) return { ok: false, code: 'avatarErrDecode' };
    if (typeof file.size === 'number' && file.size > MAX_SOURCE_BYTES) {
      return { ok: false, code: 'avatarErrSize' };
    }
    const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', '']);
    if (!allowedMimes.has(String(file.type || '').toLowerCase())) {
      if (String(file.type || '').toLowerCase().includes('gif')) {
        return { ok: false, code: 'avatarErrAnimated' };
      }
      return { ok: false, code: 'avatarErrType' };
    }

    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return { ok: false, code: 'avatarErrDecode' };
    }
    if (bytes.length > MAX_SOURCE_BYTES) {
      return { ok: false, code: 'avatarErrSize' };
    }
    const binCheck = inspectImageBinary(bytes, String(file.type || '').toLowerCase());
    if (!binCheck.ok) return binCheck;

    const blob = new Blob([bytes], { type: binCheck.actualMime });
    let bitmap = null;
    let imgEl = null;
    let objUrl = null;
    let srcW = 0;
    let srcH = 0;

    try {
      if (typeof globalScope.createImageBitmap === 'function') {
        bitmap = await globalScope.createImageBitmap(blob);
        srcW = bitmap.width;
        srcH = bitmap.height;
      } else {
        objUrl = URL.createObjectURL(blob);
        imgEl = await new Promise((resolveImg, rejectImg) => {
          const im = new Image();
          im.onload = () => resolveImg(im);
          im.onerror = () => rejectImg(new Error('decode failed'));
          im.src = objUrl;
        });
        srcW = imgEl.naturalWidth || imgEl.width;
        srcH = imgEl.naturalHeight || imgEl.height;
      }

      if (!srcW || !srcH) {
        return { ok: false, code: 'avatarErrDecode' };
      }
      if (srcW * srcH > MAX_SOURCE_PIXELS) {
        return { ok: false, code: 'avatarErrPixels' };
      }

      const canvas = document.createElement('canvas');
      canvas.width = TARGET_THUMB_SIZE;
      canvas.height = TARGET_THUMB_SIZE;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(0, 0, TARGET_THUMB_SIZE, TARGET_THUMB_SIZE);

      const source = bitmap || imgEl;
      if (fitMode === 'fit') {
        const scale = Math.min(TARGET_THUMB_SIZE / srcW, TARGET_THUMB_SIZE / srcH);
        const dw = Math.round(srcW * scale);
        const dh = Math.round(srcH * scale);
        const dx = Math.floor((TARGET_THUMB_SIZE - dw) / 2);
        const dy = Math.floor((TARGET_THUMB_SIZE - dh) / 2);
        ctx.drawImage(source, 0, 0, srcW, srcH, dx, dy, dw, dh);
      } else {
        // Center square crop.
        const side = Math.min(srcW, srcH);
        const sx = Math.floor((srcW - side) / 2);
        const sy = Math.floor((srcH - side) / 2);
        ctx.drawImage(source, sx, sy, side, side, 0, 0, TARGET_THUMB_SIZE, TARGET_THUMB_SIZE);
      }

      // Re-encoding through canvas strips EXIF, XMP, ICC, and text metadata completely.
      let dataUrl = canvas.toDataURL('image/png');
      let mimeType = 'image/png';
      if (dataUrl.length > 160_000) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        mimeType = 'image/jpeg';
      }
      return {
        ok: true,
        avatar: {
          kind: 'upload',
          mimeType,
          dataUrl,
          width: TARGET_THUMB_SIZE,
          height: TARGET_THUMB_SIZE,
        },
      };
    } catch {
      return { ok: false, code: 'avatarErrDecode' };
    } finally {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      if (objUrl) URL.revokeObjectURL(objUrl);
    }
  }

  globalScope.MetropolisAvatars = {
    SEAT_TOKENS,
    BANK_TOKEN,
    PRESET_LIST,
    MAX_SOURCE_BYTES,
    MAX_SOURCE_PIXELS,
    TARGET_THUMB_SIZE,
    getSeatToken,
    renderShapeSvg,
    renderPresetSvg,
    renderAvatarHtml,
    getMonogram,
    inspectImageBinary,
    processLocalAvatarFile,
  };
})(globalThis);
