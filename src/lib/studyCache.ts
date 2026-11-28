/**
 * ذاكرة مؤقتة لشروحات وملخصات وأسئلة المساعد الدراسي.
 *
 * المفتاح: معرّف المحاضرة + رقم الصفحة + نوع الطلب (شرح / تلخيص / أسئلة) + بصمة السياق المُرسَل.
 * بصمة السياق تجعل الإبطال تلقائياً: إذا تغيّر نص الصفحة أو اتسع نطاق الطالب (جيران مختلفون) يتغير المفتاح.
 *
 * - LRU بحدّ أقصى للعناصر وللحجم الكلي، وTTL افتراضي 6 ساعات.
 * - لا تُخزَّن إجابات المحرك المحلي (حتى يُستبدل بإجابة النموذج حين يتوفر مفتاح) ولا الأخطاء.
 * - أسئلة «اسأل» الحرة لا تُخزَّن (فريدة لكل طالب).
 * - الذاكرة داخل العملية فقط: على Vercel/serverless تُشارَك بين الطلبات التي تصيب النسخة الدافئة نفسها.
 *   لا تحوي أي بيانات شخصية: نص المحاضرة المعتمد وناتجه فقط.
 */

import type { StudyKind } from "@/lib/studyContext";

export type CacheableKind = Exclude<StudyKind, "ask">;

export const STUDY_CACHE_MAX_ENTRIES = 400;
export const STUDY_CACHE_MAX_CHARS = 1_500_000;
export const STUDY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface StudyCacheEntry {
  text: string;
  model: string;
  provider: string;
  createdAt: number;
  hits: number;
}

export interface StudyCacheStats {
  entries: number;
  chars: number;
  hits: number;
  misses: number;
}

const store = new Map<string, StudyCacheEntry>();
let totalChars = 0;
let hitCount = 0;
let missCount = 0;

export function isCacheableKind(kind: StudyKind): kind is CacheableKind {
  return kind === "explain" || kind === "summarize" || kind === "questions";
}

export function studyCacheKey(lectureId: string, page: number, kind: CacheableKind, fingerprint: string): string {
  return `${lectureId}|${page}|${kind}|${fingerprint}`;
}

function drop(key: string): void {
  const entry = store.get(key);
  if (!entry) return;
  totalChars -= entry.text.length;
  store.delete(key);
}

export function getStudyCache(key: string, now: number = Date.now()): StudyCacheEntry | null {
  const entry = store.get(key);
  if (!entry) {
    missCount += 1;
    return null;
  }
  if (now - entry.createdAt > STUDY_CACHE_TTL_MS) {
    drop(key);
    missCount += 1;
    return null;
  }
  /* LRU: يُعاد إدراجه في آخر الخريطة. */
  store.delete(key);
  entry.hits += 1;
  store.set(key, entry);
  hitCount += 1;
  return entry;
}

export function putStudyCache(key: string, value: Omit<StudyCacheEntry, "createdAt" | "hits">, now: number = Date.now()): void {
  const text = value.text.trim();
  if (!text) return;
  drop(key);
  store.set(key, { ...value, text, createdAt: now, hits: 0 });
  totalChars += text.length;
  while (store.size > STUDY_CACHE_MAX_ENTRIES || totalChars > STUDY_CACHE_MAX_CHARS) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    drop(oldest.value);
  }
}

export function clearStudyCache(): void {
  store.clear();
  totalChars = 0;
  hitCount = 0;
  missCount = 0;
}

export function studyCacheStats(): StudyCacheStats {
  return { entries: store.size, chars: totalChars, hits: hitCount, misses: missCount };
}
