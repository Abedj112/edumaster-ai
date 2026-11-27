/**
 * عدّاد الرسائل/الإشعارات غير المقروءة (مخزن صغير خارجي): يزيده الإشعار اللحظي، ويُصفَّر عند فتح «الرسائل»،
 * ويُظهر الرقم على عنصر القائمة وفي عنوان التبويب «(3) EduMaster AI».
 */
let count = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getUnread(): number {
  return count;
}

export function setUnread(value: number): void {
  const next = Math.max(0, Math.min(99, Math.floor(value)));
  if (next === count) return;
  count = next;
  emit();
}

export function addUnread(by: number): void {
  setUnread(count + by);
}

export function subscribeUnread(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
