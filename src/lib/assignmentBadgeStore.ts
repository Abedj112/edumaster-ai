/**
 * عدّاد شارة «الواجبات» في الشريط الجانبي (مخزن صغير خارجي):
 *  - للمدرس: عدد الواجبات المفتوحة في المجموعة الحالية (أو كلها خارج مجموعة).
 *  - للطالب: عدد الواجبات المفتوحة التي لم يسلّمها بعد.
 * تحدّثه useAssignmentBadge عند التنقل والاستطلاع الدوري، وتحدّثه لوحات الواجبات فور أي تغيير عبر refreshAssignmentBadge().
 */
let count = 0;
const listeners = new Set<() => void>();
const REFRESH_EVENT = "edumaster:assignments-changed";

function emit(): void {
  for (const listener of listeners) listener();
}

export function getAssignmentBadge(): number {
  return count;
}

export function setAssignmentBadge(value: number): void {
  const next = Math.max(0, Math.min(99, Math.floor(value)));
  if (next === count) return;
  count = next;
  emit();
}

export function subscribeAssignmentBadge(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** تطلب من الشريط الجانبي إعادة جلب العدّاد فوراً (بعد إنشاء/حذف/إغلاق/تسليم). */
export function refreshAssignmentBadge(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REFRESH_EVENT));
}

export const ASSIGNMENT_BADGE_REFRESH_EVENT = REFRESH_EVENT;
