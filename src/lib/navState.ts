/**
 * تنظيف أي حالة تنقّل محفوظة في المتصفح (آخر صفحة/مجموعة/تبويب) عند الدخول والخروج،
 * حتى لا يستعيد التطبيق مساراً من جلسة سابقة: الدخول يفتح «كل المجموعات» دائماً (انظر loginLanding.ts).
 *
 * المنصة لا تحفظ اليوم مثل هذه الحالة (المجموعة والتبويب يعيشان في الرابط فقط)؛ هذه الدالة حارس دائم يمسح أي مفاتيح
 * بهذه البادئات إن وُجدت (من إصدار قديم أو إضافة مستقبلية). لا تمسّ إعدادات الواجهة ولا علامة حارس التبويب:
 *   edumaster.tab (علامة التبويب) · edumaster.sidebar.collapsed (تفضيل الشريط) · edumaster.ai.* (إعدادات الذكاء) · edumaster-sound.
 */

const NAV_KEY_PREFIXES = ["edumaster.nav", "edumaster.last", "edumaster.resume", "edumaster.group", "edumaster.workspace", "edumaster.route", "edumaster.path", "edumaster:last", "edumaster:nav"] as const;

export function isNavStateKey(key: string): boolean {
  const lower = key.toLowerCase();
  return NAV_KEY_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function sweep(storage: Storage): number {
  const doomed: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && isNavStateKey(key)) doomed.push(key);
  }
  for (const key of doomed) storage.removeItem(key);
  return doomed.length;
}

/** يمسح من sessionStorage وlocalStorage كل مفتاح تنقّل محفوظ. يعيد عدد المفاتيح الممسوحة (0 إن لم يوجد شيء أو كان التخزين ممنوعاً). */
export function clearSavedNavigation(): number {
  if (typeof window === "undefined") return 0;
  let removed = 0;
  for (const read of [() => window.sessionStorage, () => window.localStorage]) {
    try {
      removed += sweep(read());
    } catch {
      /* التخزين غير متاح (وضع خاص صارم): لا حالة محفوظة أصلاً */
    }
  }
  return removed;
}
