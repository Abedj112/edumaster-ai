/** أدوات تواريخ صغيرة مشتركة بين بيانات الانطلاق والتحليلات. */

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;

/** تاريخ ISO قبل `days` يوماً و`hours` ساعة من التاريخ المرجعي. */
export function isoDaysAgo(now: Date, days: number, hours = 0): string {
  return new Date(now.getTime() - days * DAY_MS - hours * HOUR_MS).toISOString();
}

/** يضيف دقائق إلى تاريخ ISO. */
export function isoPlusMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * MINUTE_MS).toISOString();
}

/** يضيف أياماً إلى تاريخ ISO. */
export function isoPlusDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * DAY_MS).toISOString();
}

/** يقيّد تاريخ ISO بألا يتجاوز التاريخ المرجعي. */
export function capAtNow(iso: string, now: Date): string {
  return new Date(iso).getTime() > now.getTime() ? now.toISOString() : iso;
}
