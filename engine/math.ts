import type { Rational } from './types.ts';

export function assertSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer, got ${String(value)}`);
  }
  return value;
}

export function assertNonNegativeSafeInteger(value: number, label: string): number {
  assertSafeInteger(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be non-negative, got ${String(value)}`);
  }
  return value;
}

export function assertPositiveSafeInteger(value: number, label: string): number {
  assertSafeInteger(value, label);
  if (value <= 0) {
    throw new RangeError(`${label} must be positive, got ${String(value)}`);
  }
  return value;
}

export function bigintAbs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

export function bigintGcd(a: bigint, b: bigint): bigint {
  let x = bigintAbs(a);
  let y = bigintAbs(b);
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x === 0n ? 1n : x;
}

export function toSafeNumber(value: bigint, label: string): number {
  if (
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new RangeError(`${label} exceeds safe integer range: ${value.toString()}`);
  }
  return Number(value);
}

export function rational(n: bigint | number, d: bigint | number = 1n): Rational {
  const bn = typeof n === 'number' ? BigInt(assertSafeInteger(n, 'numerator')) : n;
  const bd = typeof d === 'number' ? BigInt(assertSafeInteger(d, 'denominator')) : d;
  if (bd === 0n) {
    throw new RangeError('Denominator must not be zero');
  }
  const sign = bd < 0n ? -1n : 1n;
  const normN = bn * sign;
  const normD = bd * sign;
  if (normN === 0n) {
    return Object.freeze({ n: 0n, d: 1n });
  }
  const g = bigintGcd(normN, normD);
  return Object.freeze({ n: normN / g, d: normD / g });
}

export function addRational(a: Rational, b: Rational): Rational {
  return rational(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function subRational(a: Rational, b: Rational): Rational {
  return rational(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function mulRational(a: Rational, b: Rational): Rational {
  return rational(a.n * b.n, a.d * b.d);
}

export function divRational(a: Rational, b: Rational): Rational {
  if (b.n === 0n) {
    throw new RangeError('Division by zero Rational');
  }
  return rational(a.n * b.d, a.d * b.n);
}

export function minRational(a: Rational, b: Rational): Rational {
  return compareRational(a, b) <= 0 ? a : b;
}

export function maxRational(a: Rational, b: Rational): Rational {
  return compareRational(a, b) >= 0 ? a : b;
}

export function bigintLcm(a: bigint, b: bigint): bigint {
  const absA = bigintAbs(a);
  const absB = bigintAbs(b);
  if (absA === 0n || absB === 0n) return 0n;
  return (absA / bigintGcd(absA, absB)) * absB;
}

/**
 * Scales an array of non-negative Rational weights to exact proportional bigint integers
 * by multiplying by the least common multiple of all denominators.
 */
export function scaleRationalsToBigIntWeights(values: readonly Rational[]): readonly bigint[] {
  let commonDen = 1n;
  for (const r of values) {
    if (r.n < 0n) {
      throw new RangeError('scaleRationalsToBigIntWeights requires non-negative rationals');
    }
    commonDen = bigintLcm(commonDen, r.d);
  }
  return values.map((r) => r.n * (commonDen / r.d));
}

export function compareRational(a: Rational, b: Rational): -1 | 0 | 1 {
  const lhs = a.n * b.d;
  const rhs = b.n * a.d;
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function floorDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('Denominator must be positive');
  }
  if (numerator >= 0n) {
    return numerator / denominator;
  }
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder === 0n ? quotient : quotient - 1n;
}

export function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('Denominator must be positive');
  }
  if (numerator >= 0n) {
    return (numerator + denominator - 1n) / denominator;
  }
  return numerator / denominator;
}

export function floorRational(r: Rational): bigint {
  return floorDivBigInt(r.n, r.d);
}

export function ceilRational(r: Rational): bigint {
  return ceilDivBigInt(r.n, r.d);
}

export function floorRatio(numerator: number, denominator: number): number {
  assertNonNegativeSafeInteger(numerator, 'numerator');
  assertPositiveSafeInteger(denominator, 'denominator');
  return toSafeNumber(BigInt(numerator) / BigInt(denominator), 'floorRatio');
}

export function ceilRatio(numerator: number, denominator: number): number {
  assertNonNegativeSafeInteger(numerator, 'numerator');
  assertPositiveSafeInteger(denominator, 'denominator');
  return toSafeNumber(
    ceilDivBigInt(BigInt(numerator), BigInt(denominator)),
    'ceilRatio',
  );
}

/**
 * Exact half-up rounding for non-negative rational numerator / denominator.
 * Equivalent to Math.round(numerator / denominator) without floating-point error.
 */
export function roundHalfUpBigInt(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError(
      'roundHalfUpBigInt requires non-negative numerator and positive denominator',
    );
  }
  return (2n * numerator + denominator) / (2n * denominator);
}

export function roundHalfUpRatio(numerator: number, denominator: number): number {
  assertNonNegativeSafeInteger(numerator, 'numerator');
  assertPositiveSafeInteger(denominator, 'denominator');
  return toSafeNumber(
    roundHalfUpBigInt(BigInt(numerator), BigInt(denominator)),
    'roundHalfUpRatio',
  );
}

/**
 * Exact Book value per GDD 3.2:
 * Book = landBasePrice * (1 + stepNum/stepDen * A) + buildWeightNum/buildWeightDen * currentBuildListPrice
 * With default GDD v2.2.1 parameters (1/20 and 70/100 = 14/20):
 * Book = (landBasePrice * (20 + A) + 14 * currentBuildListPrice) / 20
 * Throws if not exactly divisible (never uses floor to hide float drift).
 */
export function computeBookValue(
  landBasePrice: number,
  attraction: number,
  currentBuildListPrice: number,
  options?: {
    readonly attractionStepNum?: number;
    readonly attractionStepDen?: number;
    readonly buildWeightNum?: number;
    readonly buildWeightDen?: number;
  },
): number {
  assertNonNegativeSafeInteger(landBasePrice, 'landBasePrice');
  assertSafeInteger(attraction, 'attraction');
  assertNonNegativeSafeInteger(currentBuildListPrice, 'currentBuildListPrice');

  const aNum = BigInt(options?.attractionStepNum ?? 1);
  const aDen = BigInt(options?.attractionStepDen ?? 20);
  const bNum = BigInt(options?.buildWeightNum ?? 70);
  const bDen = BigInt(options?.buildWeightDen ?? 100);

  if (aDen <= 0n || bDen <= 0n) {
    throw new RangeError('Book formula denominators must be positive');
  }

  const landTerm = rational(
    BigInt(landBasePrice) * (aDen + aNum * BigInt(attraction)),
    aDen,
  );
  const buildTerm = rational(BigInt(currentBuildListPrice) * bNum, bDen);
  const sum = addRational(landTerm, buildTerm);

  if (sum.d !== 1n) {
    throw new RangeError(
      `Book value is not an exact integer for land=${landBasePrice}, A=${attraction}, build=${currentBuildListPrice}: ${sum.n.toString()}/${sum.d.toString()}`,
    );
  }
  return toSafeNumber(sum.n, 'bookValue');
}

export interface HamiltonItem<K extends string | number = string> {
  readonly key: K;
  readonly weight: bigint | number;
  /**
   * Lower rank wins when fractional remainders tie.
   * For tiles: ascending tile index.
   * For players: ascending index in tieOrder.
   * For source groups: listed order.
   */
  readonly priorityRank: number;
}

/**
 * Exact Hamilton (Largest Remainder) allocation using bigint arithmetic.
 * - Positive total: floors each quota, distributes leftover units by largest remainder,
 *   breaking ties by ascending priorityRank.
 * - Negative total (losses per GDD Section 1): allocates abs(total), then negates each share.
 */
export function allocateHamiltonBigInt<K extends string | number>(
  total: bigint,
  items: readonly HamiltonItem<K>[],
): Map<K, bigint> {
  const result = new Map<K, bigint>();
  if (items.length === 0) {
    if (total !== 0n) {
      throw new RangeError('Cannot allocate non-zero total across empty item list');
    }
    return result;
  }

  const normalized = items.map((item) => {
    const w =
      typeof item.weight === 'number'
        ? BigInt(assertNonNegativeSafeInteger(item.weight, `weight(${String(item.key)})`))
        : item.weight;
    if (w < 0n) {
      throw new RangeError(`Weight must be non-negative for ${String(item.key)}`);
    }
    if (result.has(item.key)) {
      throw new RangeError(`Duplicate Hamilton item key: ${String(item.key)}`);
    }
    result.set(item.key, 0n);
    return { key: item.key, weight: w, priorityRank: item.priorityRank };
  });

  if (total === 0n) {
    return result;
  }

  const sign = total < 0n ? -1n : 1n;
  const absTotal = bigintAbs(total);
  const totalWeight = normalized.reduce((acc, item) => acc + item.weight, 0n);

  if (totalWeight <= 0n) {
    throw new RangeError('Total weight must be positive when total is non-zero');
  }

  let allocatedSum = 0n;
  const parts = normalized.map((item) => {
    const product = absTotal * item.weight;
    const base = product / totalWeight;
    const remainder = product % totalWeight;
    allocatedSum += base;
    return {
      key: item.key,
      base,
      remainder,
      priorityRank: item.priorityRank,
    };
  });

  const leftover = absTotal - allocatedSum;

  const ranked = [...parts].sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.priorityRank - b.priorityRank;
  });

  for (let i = 0; i < ranked.length; i++) {
    const entry = ranked[i]!;
    const bonus = BigInt(i) < leftover ? 1n : 0n;
    result.set(entry.key, (entry.base + bonus) * sign);
  }

  return result;
}

export function allocateHamilton<K extends string | number>(
  total: number,
  items: readonly HamiltonItem<K>[],
): Map<K, number> {
  assertSafeInteger(total, 'hamilton total');
  const raw = allocateHamiltonBigInt(BigInt(total), items);
  const out = new Map<K, number>();
  for (const [k, v] of raw.entries()) {
    out.set(k, toSafeNumber(v, `hamilton(${String(k)})`));
  }
  return out;
}

const BIGINT_TAG_KEY = '__ms_bigint__';

/**
 * Lossless JSON serialization preserving bigint (including large integers and Rational values).
 */
export function serializeExactJson(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_key, val: unknown) => {
      if (typeof val === 'bigint') {
        return { [BIGINT_TAG_KEY]: val.toString(10) };
      }
      return val;
    },
    space,
  );
}

/**
 * Lossless JSON deserialization restoring tagged bigint values exactly.
 */
export function deserializeExactJson<T = unknown>(json: string): T {
  return JSON.parse(json, (_key, val: unknown) => {
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      Object.keys(val).length === 1 &&
      BIGINT_TAG_KEY in val
    ) {
      const raw = (val as Record<string, unknown>)[BIGINT_TAG_KEY];
      if (typeof raw === 'string' && /^-?\d+$/.test(raw)) {
        return BigInt(raw);
      }
    }
    return val;
  }) as T;
}
