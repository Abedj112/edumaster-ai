/** تنسيقات عرض الواجبات (أرقام لاتينية متسقة مع بقية المنصة). */

const DATE_TIME = new Intl.DateTimeFormat("ar-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const time = Date.parse(iso);
  return Number.isFinite(time) ? DATE_TIME.format(new Date(time)) : "—";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/** قيمة حقل datetime-local (توقيت الجهاز) → ISO UTC، أو null إن كان فارغاً/غير صالح. */
export function localInputToIso(value: string): string | null {
  if (!value.trim()) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** ISO → قيمة min لحقل datetime-local (الآن بتوقيت الجهاز). */
export function nowForDateTimeInput(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function previewable(name: string): boolean {
  return /\.(pdf|png|jpe?g|webp)$/i.test(name);
}

/** وقت متبقٍ مقروء (للموعد النهائي)، أو null إن لم يكن هناك موعد. */
export function remainingLabel(dueAt: string | null, now: number = Date.now()): string | null {
  if (!dueAt) return null;
  const diff = Date.parse(dueAt) - now;
  if (!Number.isFinite(diff)) return null;
  const abs = Math.abs(diff);
  const minutes = Math.floor(abs / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const text = days >= 1 ? `${days} يوم` : hours >= 1 ? `${hours} ساعة` : `${Math.max(1, minutes)} دقيقة`;
  return diff >= 0 ? `متبقٍ ${text}` : `مضى ${text}`;
}
