/**
 * حارس التبويب: ثوابت مشتركة بين الخادم والمتصفح (لا تستورد شيئاً من الخادم).
 *
 * الفكرة: ملف الجلسة (كوكي) مشترك بين كل تبويبات المتصفح، فلصق رابط داخلي في تبويب جديد كان يفتح الصفحة مباشرة.
 * الآن لا تُفتح صفحة داخلية إلا في تبويب «وُلد» من تسجيل دخول فعلي:
 *   1) عند نجاح الدخول يضع الخادم كوكي قصير العمر `edumaster_boot` (دقيقتان، يقرؤه المتصفح).
 *   2) أول تحميل بعد الدخول يستهلك الكوكي ويضع علامة عشوائية في sessionStorage (خاصة بذلك التبويب فقط).
 *   3) تبويب جديد (لصق رابط، فتح من نافذة أخرى، «نسخ الرابط») لا يملك علامة ولا كوكي ⇒ يُحوَّل إلى /login?reason=new-tab.
 *   4) الكوكي الأساسي للجلسة يصبح «كوكي جلسة المتصفح» (بلا Max-Age) فيزول بإغلاق المتصفح.
 * هذا يمنع فتح الصفحات بالروابط المنسوخة، ولا يحل محل فحص الجلسة على الخادم (يبقى إلزامياً في كل API وصفحة).
 */

import { loginUrl } from "@/lib/loginLanding";

export const TAB_MARKER_KEY = "edumaster.tab";
export const BOOT_COOKIE = "edumaster_boot";
export const BOOT_COOKIE_MAX_AGE_S = 120;
export const NEW_TAB_REASON = "new-tab";

/** صفحات تُفتح عمداً من خارج التطبيق (مسح QR بكاميرا الهاتف): لا تُحوَّل، لكن حارس الجلسة على الخادم يبقى. */
const EXEMPT_PREFIXES = ["/login", "/student/attend"] as const;

export function isTabGuardExempt(pathname: string): boolean {
  return EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** هل الحارس مفعّل؟ يُعطَّل صراحةً بـ EDUMASTER_TAB_GUARD=off (مثلاً للعروض داخل iframe أو الاختبارات الآلية). */
export function tabGuardEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.EDUMASTER_TAB_GUARD ?? "on").trim().toLowerCase() !== "off";
}

/**
 * رابط الدخول لتبويب جديد: السبب فقط، بلا آخر مجموعة/تبويب (الدخول يفتح «كل المجموعات» دائماً).
 * يحمل `next` فقط لروابط الغرض (انظر loginLanding.ts).
 */
export function loginUrlForNewTab(pathname: string, search = ""): string {
  return loginUrl(`${pathname}${search}`, { reason: NEW_TAB_REASON });
}
