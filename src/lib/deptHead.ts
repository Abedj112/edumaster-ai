/**
 * تفعيل صلاحية رئيس القسم.
 * المدرس ببريد الجامعة (EDUMASTER_UNIVERSITY_DOMAIN) يُدخل رمز التفعيل؛ الرمز الافتراضي المفعَّل في النظام هو 1234،
 * ويمكن استبداله بضبط المتغير EDUMASTER_DEPT_HEAD_CODE (أي قيمة غير فارغة، بلا حد أدنى للطول ولا فحص قيم نموذجية).
 * الخادم وحده يقارنه (مقارنة ثابتة الزمن) ثم يرقّي حسابه في القاعدة ويعيد توقيع الجلسة فوراً.
 * الرمز لا يصل إلى المتصفح أبداً، ولا يُسجَّل في أي سجل. المحاولات محدَّدة المعدل لكل عميل ولكل حساب في المسار.
 */

import { createHash, timingSafeEqual } from "node:crypto";

import { isUniversityEmail } from "@/lib/universityDomain";
import type { UserAccount } from "@/types/edumaster";

/** الرمز المفعَّل افتراضياً حين لا يُضبط EDUMASTER_DEPT_HEAD_CODE. */
export const DEFAULT_DEPT_HEAD_CODE = "1234";
const CODE_MAX_LENGTH = 200;

/** الرمز المعتمد: قيمة EDUMASTER_DEPT_HEAD_CODE إن وُجدت (غير فارغة)، وإلا الافتراضي 1234. */
function activeCode(): string {
  const value = process.env.EDUMASTER_DEPT_HEAD_CODE?.trim();
  return value ? value : DEFAULT_DEPT_HEAD_CODE;
}

/**
 * مقارنة ثابتة الزمن: يُشتق من كل طرف SHA-256 (طول ثابت) ثم timingSafeEqual،
 * فلا يتسرّب طول الرمز ولا موضع أول اختلاف.
 */
export function verifyDeptHeadCode(input: string): boolean {
  const expected = activeCode();
  if (input.length === 0 || input.length > CODE_MAX_LENGTH) return false;
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * هل يستطيع رئيس القسم العودة إلى «دكتور عادي» بلا كود؟ فقط إن كان بوسعه الترقية مجدداً بعدها (حساب حقيقي ببريد الجامعة)،
 * فلا يعلق حساب تجريبي أو بنطاق آخر في دور لا يستطيع استعادة رئاسة القسم منه.
 */
export function canRevertDeptHead(user: Pick<UserAccount, "role" | "email" | "demo">): boolean {
  return user.role === "dept_head" && canActivateDeptHead({ role: "instructor", email: user.email, demo: user.demo });
}

/** هل يستحق الحساب زرّ «تفعيل صلاحية رئيس القسم»؟ مدرس حقيقي (غير تجريبي) ببريد الجامعة. */
export function canActivateDeptHead(user: Pick<UserAccount, "role" | "email" | "demo">): boolean {
  return user.role === "instructor" && !user.demo && isUniversityEmail(user.email);
}
