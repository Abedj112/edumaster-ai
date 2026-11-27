/**
 * وجهة ما بعد تسجيل الدخول: دائماً «كل المجموعات» (الصفحة الرئيسة لدور المستخدم: /student أو /teacher)،
 * ولا يُستعاد أي مسار أو مجموعة (?g=) أو تبويب (?tab=) أو رابط عميق (?concept= / ?plan=) من جلسة سابقة.
 *
 * الاستثناء الوحيد «روابط الغرض» — أفعال تُنفَّذ مرة واحدة ولا تُعدّ استعادة لآخر صفحة:
 *   - /student/attend?s=…&t=…  : مسح QR للحضور (الرمز يصلح ثواني فقط، فلا بد أن يعود الطالب إليه بعد الدخول).
 *   - /student?code=…          : دعوة الانضمام إلى مجموعة (تفتح مركز المجموعات والكود جاهز في خانة الانضمام).
 *
 * ملف خالٍ من أي استيراد من الخادم: يستعمله الخادم (صفحة الدخول، callback، حراس الصفحات) والمتصفح (حارس المسارات).
 */

import { ROLE_HOME } from "@/lib/demoAccounts";
import type { UserRole } from "@/types/edumaster";

export const ATTEND_PATH = "/student/attend";

/** يعيد الرابط كما هو إن كان «رابط غرض» مسموحاً؛ وإلا null (أي مسار آخر يُهمَل ويُستبدل بالمركز). */
export function purposeLink(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/")) return null;
  const cut = value.indexOf("?");
  const path = cut === -1 ? value : value.slice(0, cut);
  const query = cut === -1 ? "" : value.slice(cut + 1);
  if (path === ATTEND_PATH) return value;
  if (path === "/student") {
    const params = new URLSearchParams(query);
    const keys = Array.from(params.keys());
    if (keys.length > 0 && keys.every((key) => key === "code") && (params.get("code") ?? "").trim() !== "") return value;
  }
  return null;
}

/** الصفحة التي يُنقل إليها المستخدم بعد الدخول: مركز مجموعات دوره، إلا إذا جاء برابط غرض يخص دوره. */
export function landingPathFor(role: UserRole, next?: string | null): string {
  const kept = purposeLink(next);
  if (!kept) return ROLE_HOME[role];
  if (kept.startsWith("/student") && role !== "student") return ROLE_HOME[role];
  return kept;
}

/** رابط صفحة الدخول: يحمل `next` فقط إن كان رابط غرض (لا يحمل أبداً آخر مجموعة أو تبويب). */
export function loginUrl(next?: string | null, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams(extra);
  const kept = purposeLink(next);
  if (kept) query.set("next", kept);
  const text = query.toString();
  return text ? `/login?${text}` : "/login";
}
