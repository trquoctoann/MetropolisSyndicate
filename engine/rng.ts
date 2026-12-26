import type { RngState } from './types.ts';

function hashSeedString(seed: string): [number, number, number, number] {
  // Deterministic 128-bit state initialization via xmur3-style mixing (pure integer math).
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/**
 * Pure deterministic SFC32 PRNG with explicit serializable state.
 * Never uses Math.random() or system clock.
 */
export function createRngState(seed: string): RngState {
  if (typeof seed !== 'string' || seed.length === 0) {
    throw new RangeError('Seed must be a non-empty string');
  }
  const [a0, b0, c0, d0] = hashSeedString(seed);
  let state: RngState = { a: a0, b: b0, c: c0, d: d0 };
  // Warm up 12 rounds to diffuse initial seed state.
  for (let i = 0; i < 12; i++) {
    state = nextUint32(state).state;
  }
  return state;
}

export function nextUint32(state: RngState): { readonly value: number; readonly state: RngState } {
  const a = state.a >>> 0;
  const b = state.b >>> 0;
  const c = state.c >>> 0;
  const d = state.d >>> 0;

  const t = (((a + b) | 0) + d) | 0;
  const nextD = (d + 1) | 0;
  const nextA = b ^ (b >>> 9);
  const nextB = (c + (c << 3)) | 0;
  const nextC = ((c << 21) | (c >>> 11)) + t;

  return {
    value: t >>> 0,
    state: {
      a: nextA >>> 0,
      b: nextB >>> 0,
      c: nextC >>> 0,
      d: nextD >>> 0,
    },
  };
}

/**
 * Unbiased integer in [0, maxExclusive) using rejection sampling.
 */
export function nextInt(
  state: RngState,
  maxExclusive: number,
): { readonly value: number; readonly state: RngState } {
  if (!Number.isSafeInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x100000000) {
    throw new RangeError(`maxExclusive must be an integer in [1, 2^32], got ${String(maxExclusive)}`);
  }
  if (maxExclusive === 1) {
    return { value: 0, state };
  }
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  let current = state;
  while (true) {
    const step = nextUint32(current);
    current = step.state;
    if (step.value < limit) {
      return { value: step.value % maxExclusive, state: current };
    }
  }
}

/**
 * Deterministic Fisher-Yates shuffle returning a new array and updated RNG state.
 */
export function shuffleDeterministic<T>(
  state: RngState,
  items: readonly T[],
): { readonly items: readonly T[]; readonly state: RngState } {
  const copy = [...items];
  let current = state;
  for (let i = copy.length - 1; i > 0; i--) {
    const pick = nextInt(current, i + 1);
    current = pick.state;
    const j = pick.value;
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return { items: copy, state: current };
}
