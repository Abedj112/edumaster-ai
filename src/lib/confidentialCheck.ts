/** فحص سلامة الرسائل السرية (بلا اعتماديات لتجنب دوائر الاستيراد مع طبقة التخزين). */

import type { EduMasterDatabase } from "@/types/edumaster";

/** يعيد قائمة المشكلات (فارغة = سليم). */
export function confidentialProblems(db: Pick<EduMasterDatabase, "confidentialMessages">): Array<{ id: string; message: string }> {
  const problems: Array<{ id: string; message: string }> = [];
  const seen = new Set<string>();
  for (const item of db.confidentialMessages) {
    if (seen.has(item.id)) problems.push({ id: item.id, message: "معرّف مكرر" });
    seen.add(item.id);
    if (item.subject.trim().length === 0 || item.text.trim().length === 0) problems.push({ id: item.id, message: "رسالة فارغة" });
    if (item.isAnonymous) {
      if (item.studentId !== null || item.studentName !== null || item.studentNumber !== null) problems.push({ id: item.id, message: "الرسالة المجهولة تحمل هوية طالب" });
      if (!item.ticketHash) problems.push({ id: item.id, message: "رسالة مجهولة بلا بصمة إيصال" });
      if (Object.keys(item).some((key) => key === "authorId" || key === "userId" || key === "ip")) problems.push({ id: item.id, message: "حقل يدل على الكاتب" });
    } else if (!item.studentId) {
      problems.push({ id: item.id, message: "رسالة غير مجهولة بلا معرّف طالب" });
    }
  }
  return problems;
}
