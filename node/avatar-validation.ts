// Server-side presentation avatar validation and metadata stripping (Wave 09 · 09.4).
// Keeps uploaded room portraits strictly bounded, static, format-verified, metadata-free,
// and completely outside deterministic GameState and ReplayBundle records.

export const PRESET_AVATAR_IDS = Object.freeze([
  'architect',
  'financier',
  'mayor',
  'industrialist',
  'navigator',
  'mogul',
  'builder',
  'strategist',
] as const);

export type PresetAvatarId = (typeof PRESET_AVATAR_IDS)[number];

export const AVATAR_UPLOAD_LIMITS = Object.freeze({
  maxSourceBytes: 2 * 1024 * 1024,
  maxSourcePixels: 4_000_000,
  maxThumbnailBytes: 196_608,
  maxThumbnailDimension: 256,
});

export type WebSeatAvatar =
  | { readonly kind: 'monogram' }
  | { readonly kind: 'preset'; readonly presetId: PresetAvatarId }
  | {
      readonly kind: 'upload';
      readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
      readonly dataUrl: string;
      readonly width: number;
      readonly height: number;
    };

export class AvatarValidationError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'AvatarValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const PRESET_SET = new Set<string>(PRESET_AVATAR_IDS);
const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

function validateAndStripPng(buf: Buffer): {
  readonly clean: Buffer;
  readonly width: number;
  readonly height: number;
} {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new AvatarValidationError('AVATAR_MIME_MISMATCH', 'PNG signature does not match declared image/png MIME type');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  const keptChunks: Buffer[] = [PNG_SIG];
  const KEEP_TYPES = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > buf.length) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Truncated PNG chunk');
    }
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      throw new AvatarValidationError('AVATAR_ANIMATED_UNSUPPORTED', 'Animated PNG (APNG) portraits are not supported');
    }
    if (type === 'IHDR') {
      if (sawIhdr || length < 13) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid PNG IHDR chunk');
      }
      width = buf.readUInt32BE(offset + 8);
      height = buf.readUInt32BE(offset + 12);
      sawIhdr = true;
    } else if (!sawIhdr) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'PNG must begin with IHDR');
    }
    if (type === 'IDAT') sawIdat = true;
    if (type === 'IEND') {
      sawIend = true;
      keptChunks.push(buf.subarray(offset, chunkEnd));
      offset = chunkEnd;
      break;
    }
    if (KEEP_TYPES.has(type)) {
      keptChunks.push(buf.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    throw new AvatarValidationError('AVATAR_CORRUPT', 'Incomplete PNG image data');
  }
  assertThumbnailDimensions(width, height);
  return { clean: Buffer.concat(keptChunks), width, height };
}

function validateAndStripJpeg(buf: Buffer): {
  readonly clean: Buffer;
  readonly width: number;
  readonly height: number;
} {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new AvatarValidationError('AVATAR_MIME_MISMATCH', 'JPEG SOI marker does not match declared image/jpeg MIME type');
  }
  const kept: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;
  let sawSos = false;
  let sawEoi = false;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Malformed JPEG segment boundary');
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++]!;

    if (marker === 0xd9) {
      kept.push(Buffer.from([0xff, 0xd9]));
      sawEoi = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (offset + 2 > buf.length) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Truncated JPEG segment length');
    }
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid JPEG segment length');
    }
    const segStart = offset - 2;
    const segEnd = offset + segLen;

    // SOF0 / SOF1 / SOF2 frame headers carry image dimensions.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 9) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid JPEG SOF segment');
      }
      height = buf.readUInt16BE(offset + 3);
      width = buf.readUInt16BE(offset + 5);
      sawSof = true;
    }

    if (marker === 0xda) {
      // SOS followed by entropy-coded scan data through EOI (0xFF 0xD9).
      sawSos = true;
      let eoiPos = -1;
      for (let i = segEnd; i + 1 < buf.length; i++) {
        if (buf[i] === 0xff && buf[i + 1] === 0xd9) {
          eoiPos = i + 2;
          break;
        }
      }
      if (eoiPos === -1) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'JPEG missing EOI marker');
      }
      kept.push(buf.subarray(segStart, eoiPos));
      sawEoi = true;
      break;
    }

    // Strip APP1..APP15 (EXIF/XMP/ICC/IPTC) and COM comments; retain APP0 JFIF & coding tables.
    const isMetadata = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadata) {
      kept.push(buf.subarray(segStart, segEnd));
    }
    offset = segEnd;
  }

  if (!sawSof || !sawSos || !sawEoi) {
    throw new AvatarValidationError('AVATAR_CORRUPT', 'Incomplete JPEG image stream');
  }
  assertThumbnailDimensions(width, height);
  return { clean: Buffer.concat(kept), width, height };
}

function validateAndStripWebp(buf: Buffer): {
  readonly clean: Buffer;
  readonly width: number;
  readonly height: number;
} {
  if (
    buf.length < 20 ||
    buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buf.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    throw new AvatarValidationError('AVATAR_MIME_MISMATCH', 'RIFF/WEBP header does not match declared image/webp MIME type');
  }
  const riffSize = buf.readUInt32LE(4);
  if (riffSize + 8 > buf.length) {
    throw new AvatarValidationError('AVATAR_CORRUPT', 'Truncated WebP RIFF payload');
  }
  const endLimit = riffSize + 8;
  let offset = 12;
  let width = 0;
  let height = 0;
  let hasImagePayload = false;
  const keptChunks: Buffer[] = [];

  while (offset + 8 <= endLimit) {
    const fourcc = buf.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (offset + 8 + chunkSize > endLimit || chunkEnd > buf.length) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Truncated WebP chunk');
    }

    if (fourcc === 'ANIM' || fourcc === 'ANMF') {
      throw new AvatarValidationError('AVATAR_ANIMATED_UNSUPPORTED', 'Animated WebP portraits are not supported');
    }

    // Strip EXIF and XMP metadata chunks cleanly.
    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      offset = chunkEnd;
      continue;
    }

    if (fourcc === 'VP8X') {
      if (chunkSize < 10) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid WebP VP8X chunk');
      }
      const flags = buf[offset + 8]!;
      if ((flags & 0x02) !== 0) {
        throw new AvatarValidationError('AVATAR_ANIMATED_UNSUPPORTED', 'Animated WebP portraits are not supported');
      }
      width = 1 + (buf[offset + 12]! | (buf[offset + 13]! << 8) | (buf[offset + 14]! << 16));
      height = 1 + (buf[offset + 15]! | (buf[offset + 16]! << 8) | (buf[offset + 17]! << 16));
      // Clear EXIF (0x08) and XMP (0x04) feature bits since metadata chunks are stripped.
      const copyChunk = Buffer.from(buf.subarray(offset, chunkEnd));
      copyChunk[8] = flags & ~0x0c;
      keptChunks.push(copyChunk);
      offset = chunkEnd;
      continue;
    }

    if (fourcc === 'VP8 ') {
      hasImagePayload = true;
      if (chunkSize < 10) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid WebP VP8 chunk');
      }
      // Keyframe check (bit 0 == 0) + VP8 start code 9D 01 2A at byte 3..5 of payload.
      const frameTag0 = buf[offset + 8]!;
      if ((frameTag0 & 0x01) !== 0 || buf[offset + 11] !== 0x9d || buf[offset + 12] !== 0x01 || buf[offset + 13] !== 0x2a) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid WebP VP8 keyframe header');
      }
      if (width === 0 || height === 0) {
        width = buf.readUInt16LE(offset + 14) & 0x3fff;
        height = buf.readUInt16LE(offset + 16) & 0x3fff;
      }
    } else if (fourcc === 'VP8L') {
      hasImagePayload = true;
      if (chunkSize < 5 || buf[offset + 8] !== 0x2f) {
        throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid WebP VP8L header');
      }
      const bits = buf.readUInt32LE(offset + 9);
      if (width === 0 || height === 0) {
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
      }
    }

    keptChunks.push(buf.subarray(offset, chunkEnd));
    offset = chunkEnd;
  }

  if (!hasImagePayload || width <= 0 || height <= 0) {
    throw new AvatarValidationError('AVATAR_CORRUPT', 'WebP image missing valid frame data');
  }
  assertThumbnailDimensions(width, height);

  const payload = Buffer.concat(keptChunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + payload.length, 4);
  header.write('WEBP', 8, 'ascii');
  return { clean: Buffer.concat([header, payload]), width, height };
}

function assertThumbnailDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new AvatarValidationError('AVATAR_CORRUPT', 'Image dimensions could not be verified');
  }
  if (width * height > AVATAR_UPLOAD_LIMITS.maxSourcePixels) {
    throw new AvatarValidationError(
      'AVATAR_TOO_LARGE',
      `Image exceeds ${AVATAR_UPLOAD_LIMITS.maxSourcePixels.toLocaleString()} pixel limit`,
    );
  }
  if (
    width > AVATAR_UPLOAD_LIMITS.maxThumbnailDimension ||
    height > AVATAR_UPLOAD_LIMITS.maxThumbnailDimension
  ) {
    throw new AvatarValidationError(
      'AVATAR_DIMENSIONS_TOO_LARGE',
      `Normalized portrait thumbnail must be at most ${AVATAR_UPLOAD_LIMITS.maxThumbnailDimension}x${AVATAR_UPLOAD_LIMITS.maxThumbnailDimension}px`,
    );
  }
}

export function validateAndNormalizeAvatarInput(raw: unknown): WebSeatAvatar {
  if (raw === null || raw === undefined) {
    return { kind: 'monogram' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AvatarValidationError('INVALID_AVATAR', 'Avatar payload must be an object or null');
  }
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind;

  if (kind === 'monogram') {
    return { kind: 'monogram' };
  }

  if (kind === 'preset') {
    const presetId = typeof obj.presetId === 'string' ? obj.presetId.trim() : '';
    if (!PRESET_SET.has(presetId)) {
      throw new AvatarValidationError(
        'INVALID_AVATAR_PRESET',
        `Unknown preset portrait "${presetId}"`,
      );
    }
    return { kind: 'preset', presetId: presetId as PresetAvatarId };
  }

  if (kind === 'upload') {
    const dataUrl = typeof obj.dataUrl === 'string' ? obj.dataUrl.trim() : '';
    if (/^https?:\/\//i.test(dataUrl)) {
      throw new AvatarValidationError(
        'AVATAR_EXTERNAL_URL_FORBIDDEN',
        'External image URLs are not permitted; upload a local PNG, JPEG, or WebP file',
      );
    }
    if (/^data:image\/svg/i.test(dataUrl) || dataUrl.toLowerCase().includes('<svg')) {
      throw new AvatarValidationError(
        'AVATAR_UNSUPPORTED_FORMAT',
        'SVG portrait uploads are not permitted; use PNG, JPEG, or WebP',
      );
    }
    if (/^data:image\/gif/i.test(dataUrl)) {
      throw new AvatarValidationError(
        'AVATAR_ANIMATED_UNSUPPORTED',
        'GIF portraits are not supported; use static PNG, JPEG, or WebP',
      );
    }
    const match = DATA_URL_RE.exec(dataUrl);
    if (!match) {
      throw new AvatarValidationError(
        'AVATAR_UNSUPPORTED_FORMAT',
        'Portrait must be a base64 PNG, JPEG, or WebP data URL',
      );
    }
    const mimeType = match[1] as 'image/png' | 'image/jpeg' | 'image/webp';
    const b64 = match[2]!;
    if (b64.length % 4 !== 0) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Invalid base64 encoding in avatar upload');
    }
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) {
      throw new AvatarValidationError('AVATAR_CORRUPT', 'Uploaded portrait image is empty');
    }
    if (buf.length > AVATAR_UPLOAD_LIMITS.maxThumbnailBytes) {
      throw new AvatarValidationError(
        'AVATAR_TOO_LARGE',
        `Normalized portrait thumbnail exceeds ${Math.round(AVATAR_UPLOAD_LIMITS.maxThumbnailBytes / 1024)} KB storage cap`,
        413,
      );
    }

    let result: { readonly clean: Buffer; readonly width: number; readonly height: number };
    if (mimeType === 'image/png') {
      result = validateAndStripPng(buf);
    } else if (mimeType === 'image/jpeg') {
      result = validateAndStripJpeg(buf);
    } else {
      result = validateAndStripWebp(buf);
    }

    return {
      kind: 'upload',
      mimeType,
      dataUrl: `data:${mimeType};base64,${result.clean.toString('base64')}`,
      width: result.width,
      height: result.height,
    };
  }

  throw new AvatarValidationError(
    'INVALID_AVATAR',
    `Unsupported avatar kind "${String(kind)}"`,
  );
}
