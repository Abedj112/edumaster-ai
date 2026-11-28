/** فحص سلامة الرسائل السرية (بلا اعتماديات لتجنب دوائر الاستيراد مع طبقة التخزين). */

import type { EduMasterDatabase } from "@/types/edumaster";

/** اسم العرض لرسالة قديمة أُرسلت مجهولةً قبل إلغاء الإرسال المجهول (لا هوية لها ولا يمكن استرجاعها). */
export const LEGACY_ANONYMOUS_NAME = "طالب (رسالة سابقة بلا اسم)";

/** يعيد قائمة المشكلات (فارغة = سليم). */
export function confidentialProblems(db: Pick<EduMasterDatabase, "confidentialMessages">): Array<{ id: string; message: string }> {
  const problems: Array<{ id: string; message: string }> = [];
  const seen = new Set<string>();
  for (const item of db.confidentialMessages) {
    if (seen.has(item.id)) problems.push({ id: item.id, message: "معرّف مكرر" });
    seen.add(item.id);
    if (item.subject.trim().length === 0 || item.text.trim().length === 0) problems.push({ id: item.id, message: "رسالة فارغة" });
    if (!item.studentId && item.studentName !== LEGACY_ANONYMOUS_NAME) problems.push({ id: item.id, message: "رسالة بلا معرّف طالب" });
    if (typeof item.studentName !== "string" || item.studentName.trim().length === 0) problems.push({ id: item.id, message: "رسالة بلا اسم طالب" });
    if (Object.keys(item).some((key) => key === "isAnonymous" || key === "ticketHash")) problems.push({ id: item.id, message: "حقول الإرسال المجهول أُلغيت ولا يجب أن تبقى" });
  }
  return problems;
}
