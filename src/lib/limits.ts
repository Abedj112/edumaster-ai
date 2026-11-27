/**
 * حدود مشتركة بين الخادم والعميل (لا تستورد أي كود تنفيذي من node).
 * مصدر وحيد لحدود إدخال الطالب حتى لا تتباين الواجهة عن التحقق في الخادم.
 */

/** أقصى طول لرسالة/إجابة الطالب. */
export const MAX_STUDENT_CHARS = 3000;

/** أقل عدد كلمات لاستجابة خطوة علاجية تطبيقية/تحليلية/ربطية. */
export const RESPONSE_MIN_WORDS = 12;

/** أقصى طول لاستجابة خطوة علاجية. */
export const RESPONSE_MAX_CHARS = 2500;

/** عدد الكلمات في نص (فواصل = أي مسافة بيضاء). */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length;
}
