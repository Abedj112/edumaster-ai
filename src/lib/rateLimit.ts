/**
 * محدّد معدل بسيط داخل الذاكرة (نافذة منزلقة) لحماية مسارات الذكاء الاصطناعي والدخول والترقية والرفع
 * من الاستهلاك المفرط ومن التخمين. لا يغني عن حدّ على مستوى البنية في الإنتاج (WAF/Vercel Firewall)،
 * وهو لكل نسخة تشغيل (instance) على حدة.
 *
 * - checkRateLimit: يسجّل محاولة ويقرّر السماح.
 * - peekRateLimit: يقرّر دون تسجيل (لأقفال «بعد الفشل فقط» مثل رمز رئيس القسم).
 * - السقف الصلب MAX_KEYS يمنع تضخم الذاكرة إن أغرق مهاجم المسار بمفاتيح عشوائية؛ عند تجاوزه تُحذف أقدم المفاتيح لمساً (LRU).
 */

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
const SOFT_MAX_KEYS = 5000;
const HARD_MAX_KEYS = 50_000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

function sweep(now: number, windowMs: number): void {
  if (buckets.size <= SOFT_MAX_KEYS) return;
  for (const [name, value] of buckets) {
    if (value.hits.every((time) => now - time >= windowMs)) buckets.delete(name);
  }
  if (buckets.size <= HARD_MAX_KEYS) return;
  /* أقدم مفتاح لمساً أولاً: Map يحفظ ترتيب الإدراج ونعيد إدراج كل مفتاح عند لمسه. */
  const excess = buckets.size - HARD_MAX_KEYS;
  let removed = 0;
  for (const name of buckets.keys()) {
    buckets.delete(name);
    removed += 1;
    if (removed >= excess) break;
  }
}

function touch(key: string, bucket: Bucket): void {
  buckets.delete(key);
  buckets.set(key, bucket);
}

export function checkRateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((time) => now - time < windowMs);

  if (bucket.hits.length >= limit) {
    const oldest = bucket.hits[0] ?? now;
    touch(key, bucket);
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
  }

  bucket.hits.push(now);
  touch(key, bucket);
  sweep(now, windowMs);
  return { allowed: true, remaining: limit - bucket.hits.length, retryAfterSeconds: 0 };
}

/** يفحص الحدّ دون تسجيل محاولة جديدة. */
export function peekRateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  const bucket = buckets.get(key);
  if (!bucket) return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  const live = bucket.hits.filter((time) => now - time < windowMs);
  if (live.length >= limit) {
    const oldest = live[0] ?? now;
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
  }
  return { allowed: true, remaining: limit - live.length, retryAfterSeconds: 0 };
}

/** للاختبارات فقط: يمسح كل العدّادات. */
export function resetRateLimitsForTests(): void {
  buckets.clear();
}
