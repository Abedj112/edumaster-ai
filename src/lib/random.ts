/**
 * أدوات عشوائية حتمية (Deterministic): نفس البذرة تُنتج نفس النتائج دائماً،
 * فتكون بيانات الانطلاق قابلة للتكرار والاختبار.
 */

export interface Rng {
  /** رقم عشري في [0, 1). */
  next(): number;
  /** عدد صحيح في [min, max] شاملاً الطرفين. */
  int(min: number, max: number): number;
  /** توزيع طبيعي (Box–Muller). */
  normal(mean: number, sd: number): number;
  /** true باحتمال p. */
  chance(p: number): boolean;
  /** عنصر عشوائي من مصفوفة غير فارغة. */
  pick<T>(items: readonly T[]): T;
}

/** تجزئة FNV-1a إلى عدد صحيح موجب 32-بت. */
export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** مولّد mulberry32 مع بذرة عددية أو نصية. */
export function createRng(seed: number | string): Rng {
  let state = typeof seed === "number" ? seed >>> 0 : hashString(seed);

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    int(min: number, max: number): number {
      return Math.floor(next() * (max - min + 1)) + min;
    },
    normal(mean: number, sd: number): number {
      const u1 = Math.max(next(), 1e-12);
      const u2 = next();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return mean + z * sd;
    },
    chance(p: number): boolean {
      return next() < p;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error("pick() called with an empty array");
      }
      const index = Math.floor(next() * items.length);
      return items[index] as T;
    },
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function roundTo(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function average(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}
