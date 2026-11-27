/** صلاحيات عرض المحاضرة داخل المنصة (العارض): من يرى الأصل ومن يرى النص المفهرس وأي نطاق صفحات. */

import { canReadCourse, type Access } from "@/lib/access";
import type { EduMasterDatabase, Lecture } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

export interface LectureViewRights {
  /** يستطيع قراءة النص المفهرس (ضمن نطاقه). */
  text: boolean;
  /** يستطيع تنزيل/عرض الملف الأصلي كاملاً. */
  original: boolean;
  /** نطاق الصفحات التراكمي المسموح (null = كل المحاضرة). */
  range: { from: number; to: number } | null;
}

const NONE: LectureViewRights = { text: false, original: false, range: null };

export function lectureRights(access: Access, lecture: Lecture): LectureViewRights {
  const { principal, db } = access;
  if (principal.kind === "token") return { text: true, original: true, range: null };
  const user = principal.user;
  if (user.role === "qa_admin" || isTeacherRole(user.role)) {
    return canReadCourse(access, lecture.courseId) ? { text: true, original: true, range: null } : NONE;
  }
  if (user.role === "student") return studentRights(db, user.studentId, lecture);
  return NONE;
}

function studentRights(db: EduMasterDatabase, studentId: string | null, lecture: Lecture): LectureViewRights {
  if (!studentId) return NONE;
  const member = db.sections.some((section) => section.courseId === lecture.courseId && section.studentIds.includes(studentId));
  const range = lecture.approvedPageRange;
  if (!member || !range) return NONE;
  const whole = range.from <= lecture.startPage && range.to >= lecture.endPage;
  return { text: true, original: whole, range: { from: range.from, to: range.to } };
}
