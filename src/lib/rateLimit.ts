/**
 * محدّد معدل بسيط داخل الذاكرة (نافذة منزلقة) لحماية مسارات الذكاء الاصطناعي
 * من الاستهلاك المفرط لمفتاح الخادم. لا يغني عن حدّ على مستوى البنية في الإنتاج.
 */

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((time) => now - time < windowMs);

  if (bucket.hits.length >= limit) {
    const oldest = bucket.hits[0] ?? now;
    buckets.set(key, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
  }

  bucket.hits.push(now);
  buckets.set(key, bucket);

  if (buckets.size > MAX_KEYS) {
    for (const [name, value] of buckets) {
      if (value.hits.every((time) => now - time >= windowMs)) buckets.delete(name);
    }
  }
  return { allowed: true, remaining: limit - bucket.hits.length, retryAfterSeconds: 0 };
}
