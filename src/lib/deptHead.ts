/**
 * تفعيل صلاحية رئيس القسم.
 * المدرس ببريد الجامعة (EDUMASTER_UNIVERSITY_DOMAIN) يُدخل رمز التفعيل السري. الرمز يأتي حصراً من المتغير الخادمي
 * EDUMASTER_DEPT_HEAD_CODE؛ لا يوجد في الكود أي رمز افتراضي أو مضمَّن. إن لم يُضبط المتغير، أو كانت قيمته ضعيفة
 * (أقصر من DEPT_HEAD_CODE_MIN_LENGTH، أو قيمة نموذجية/متكررة)، تُعطَّل الترقية بالكامل (لا يظهر الزر ويرفض المسار الطلب بـ503)
 * مهما كانت بيئة التشغيل، فلا توجد حالة «مفتوحة افتراضياً».
 * الخادم وحده يقارنه (مقارنة ثابتة الزمن) ثم يرقّي حسابه في القاعدة ويعيد توقيع الجلسة فوراً.
 * الرمز لا يصل إلى المتصفح أبداً، ولا يُسجَّل في أي سجل. المحاولات محدَّدة المعدل ويُقفل الحساب والعميل بعد تكرار الفشل (انظر المسار).
 */

import { createHash, timingSafeEqual } from "node:crypto";

import { isPlaceholderSecret } from "@/lib/secretCheck";
import { isUniversityEmail } from "@/lib/universityDomain";
import type { UserAccount } from "@/types/edumaster";

/** الحد الأدنى لطول رمز الترقية المقبول من المتغير البيئي. */
export const DEPT_HEAD_CODE_MIN_LENGTH = 10;
/** الحد الأدنى لعدد الرموز المختلفة داخل القيمة (يرفض «aaaaaaaaaa» و«1212121212»). */
const MIN_DISTINCT_CHARACTERS = 5;
const CODE_MAX_LENGTH = 200;

/** ready: الترقية مفعَّلة · unset: المتغير غير مضبوط أو فارغ · weak: مضبوط لكن قيمته ضعيفة فتُرفض. */
export type DeptHeadCodeStatus = "ready" | "unset" | "weak";

function configuredCode(env: Record<string, string | undefined> = process.env): string {
  return (env.EDUMASTER_DEPT_HEAD_CODE ?? "").trim();
}

function isWeakCode(value: string): boolean {
  if (value.length < DEPT_HEAD_CODE_MIN_LENGTH) return true;
  if (new Set(value).size < MIN_DISTINCT_CHARACTERS) return true;
  if (/^\d+$/.test(value)) return true;
  return isPlaceholderSecret(value);
}

export function deptHeadCodeStatus(env: Record<string, string | undefined> = process.env): DeptHeadCodeStatus {
  const value = configuredCode(env);
  if (!value) return "unset";
  return isWeakCode(value) ? "weak" : "ready";
}

/** هل مسار الترقية مفعَّل على هذا الخادم؟ (متغير بيئي قوي مضبوط). */
export function isDeptHeadPromotionEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return deptHeadCodeStatus(env) === "ready";
}

/**
 * مقارنة ثابتة الزمن: يُشتق من كل طرف SHA-256 (طول ثابت) ثم timingSafeEqual،
 * فلا يتسرّب طول الرمز ولا موضع أول اختلاف. تعيد false دوماً حين تكون الترقية معطَّلة.
 */
export function verifyDeptHeadCode(input: string): boolean {
  if (!isDeptHeadPromotionEnabled()) return false;
  if (input.length === 0 || input.length > CODE_MAX_LENGTH) return false;
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(configuredCode(), "utf8").digest();
  return timingSafeEqual(a, b);
}

/** أهلية الحساب (دون النظر إلى تفعيل الخادم): مدرس حقيقي (غير تجريبي) ببريد الجامعة. */
export function isDeptHeadEligibleAccount(user: Pick<UserAccount, "email" | "demo">): boolean {
  return !user.demo && isUniversityEmail(user.email);
}

/**
 * هل يستطيع رئيس القسم العودة إلى «دكتور عادي» بلا كود؟ فقط إن كان بوسعه الترقية مجدداً بعدها
 * (حساب حقيقي ببريد الجامعة والترقية مفعَّلة على الخادم)، فلا يعلق حساب في دور لا يستطيع استعادة رئاسة القسم منه.
 */
export function canRevertDeptHead(user: Pick<UserAccount, "role" | "email" | "demo">): boolean {
  return user.role === "dept_head" && canActivateDeptHead({ role: "instructor", email: user.email, demo: user.demo });
}

/** هل يستحق الحساب زرّ «تفعيل صلاحية رئيس القسم»؟ مدرس حقيقي ببريد الجامعة والترقية مفعَّلة بمتغير بيئي قوي. */
export function canActivateDeptHead(user: Pick<UserAccount, "role" | "email" | "demo">): boolean {
  return user.role === "instructor" && isDeptHeadEligibleAccount(user) && isDeptHeadPromotionEnabled();
}
