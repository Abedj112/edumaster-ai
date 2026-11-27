/**
 * تفعيل صلاحية رئيس القسم.
 * المدرس ببريد الجامعة (EDUMASTER_UNIVERSITY_DOMAIN) يُدخل الرمز السري EDUMASTER_DEPT_HEAD_CODE؛
 * الخادم وحده يقارنه (مقارنة ثابتة الزمن) ثم يرقّي حسابه في القاعدة ويعيد توقيع الجلسة فوراً.
 * الرمز لا يصل إلى المتصفح أبداً، ولا يُسجَّل في أي سجل.
 */

import { createHash, timingSafeEqual } from "node:crypto";

import { isPlaceholderSecret } from "@/lib/secretCheck";
import { isUniversityEmail } from "@/lib/universityDomain";
import type { UserAccount } from "@/types/edumaster";

const CODE_MIN_LENGTH = 8;
const CODE_MAX_LENGTH = 200;

function configuredCode(): string | null {
  const value = process.env.EDUMASTER_DEPT_HEAD_CODE?.trim();
  if (!value || value.length < CODE_MIN_LENGTH || isPlaceholderSecret(value)) return null;
  return value;
}

/** هل الرمز السري مضبوط بقيمة صالحة (ليست فارغة ولا نموذجية)؟ */
export function deptHeadCodeConfigured(): boolean {
  return configuredCode() !== null;
}

/**
 * مقارنة ثابتة الزمن: يُشتق من كل طرف SHA-256 (طول ثابت) ثم timingSafeEqual،
 * فلا يتسرّب طول الرمز ولا موضع أول اختلاف.
 */
export function verifyDeptHeadCode(input: string): boolean {
  const expected = configuredCode();
  if (expected === null) return false;
  if (input.length === 0 || input.length > CODE_MAX_LENGTH) return false;
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** هل يستحق الحساب زرّ «تفعيل صلاحية رئيس القسم»؟ مدرس ببريد الجامعة والرمز مضبوط في الخادم. */
export function canActivateDeptHead(user: Pick<UserAccount, "role" | "email" | "demo">): boolean {
  return user.role === "instructor" && !user.demo && isUniversityEmail(user.email) && deptHeadCodeConfigured();
}
