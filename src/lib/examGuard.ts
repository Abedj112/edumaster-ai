/**
 * حالة «اختبار جارٍ» على جهة المتصفح: مخزن صغير يقرؤه AppShell (تسجيل الخروج) وحارس الكويز.
 * لا يخزّن شيئاً في الخادم؛ هو فقط يخبر بقية الواجهة بأن الطالب داخل كويز مباشر الآن.
 */

let active = false;
const listeners = new Set<() => void>();

export function setExamActive(value: boolean): void {
  if (active === value) return;
  active = value;
  for (const listener of listeners) listener();
}

export function isExamActive(): boolean {
  return active;
}

export function subscribeExam(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
