/**
 * أدوار المنصة — دوال نقية آمنة للخادم والمتصفح معاً.
 * رئيس القسم (dept_head) مدرس مساق بصلاحيات إضافية: كل ما يملكه «المدرس» يملكه، ويضاف إليه قراءة الرسائل السرية
 * والرد عليها. العكس غير صحيح أبداً: المدرس العادي لا يصل إلى الرسائل السرية (403).
 */

import type { UserRole } from "@/types/edumaster";

/** هل الدور يملك صلاحيات التدريس (مدرس أو رئيس قسم)؟ */
export function isTeacherRole(role: UserRole | string | null | undefined): boolean {
  return role === "instructor" || role === "dept_head";
}

/**
 * هل يُقبل الدور مقابل قائمة أدوار مسموحة؟ رئيس القسم يجتاز أي بوابة مكتوبة للمدرس،
 * أما بوابة «dept_head» وحدها فلا يجتازها المدرس.
 */
export function roleAllowed(role: UserRole, allowed: readonly UserRole[]): boolean {
  return allowed.includes(role) || (role === "dept_head" && allowed.includes("instructor"));
}
