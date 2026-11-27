/**
 * سياسات الوصول على مستوى البيانات (بعد التحقق من الدور في `requireRole`):
 *  - المدرس يدير مساقاته فقط (المساقات التي له فيها شعبة) ويرى طلبة شعبه فقط.
 *  - رئيس القسم/ضمان الجودة يقرأ كل شيء داخل القسم ولا يكتب في بيانات التدريس.
 *  - الطالب يصل إلى بياناته هو فقط ولا يرى إجابات غيره.
 *  - رمز البرمجة (token) وصول خارجي كامل.
 */

import type { NextResponse } from "next/server";

import type { Principal } from "@/lib/auth";
import { fail } from "@/lib/http";
import type { EduMasterDatabase, ID } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

export interface Access {
  principal: Principal;
  db: EduMasterDatabase;
}

export function teacherCourseIds(db: EduMasterDatabase, teacherId: ID | null): Set<ID> {
  return new Set(db.sections.filter((section) => section.teacherId === teacherId && !section.deletedAt).map((section) => section.courseId));
}

export function teacherSectionIds(db: EduMasterDatabase, teacherId: ID | null): Set<ID> {
  return new Set(db.sections.filter((section) => section.teacherId === teacherId && !section.deletedAt).map((section) => section.id));
}

/** هل يملك الطلب صلاحية الكتابة على بيانات مساق؟ (المدرس المالك أو الرمز) */
export function canManageCourse(access: Access, courseId: ID | null | undefined): boolean {
  if (!courseId) return false;
  const { principal, db } = access;
  if (principal.kind === "token") return true;
  if (!isTeacherRole(principal.user.role)) return false;
  return teacherCourseIds(db, principal.user.teacherId).has(courseId);
}

/** هل يقرأ بيانات المساق؟ (المدرس المالك، رئيس القسم، أو الرمز) */
export function canReadCourse(access: Access, courseId: ID | null | undefined): boolean {
  if (!courseId) return false;
  const { principal } = access;
  if (principal.kind === "token") return true;
  if (principal.user.role === "qa_admin") return true;
  return canManageCourse(access, courseId);
}

export function denyCourseWrite(access: Access, courseId: ID | null | undefined): NextResponse | null {
  if (canManageCourse(access, courseId)) return null;
  if (access.principal.kind === "user" && access.principal.user.role === "qa_admin") {
    return fail(403, "حساب ضمان الجودة للقراءة فقط", { code: "read_only" });
  }
  return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
}

export function denyCourseRead(access: Access, courseId: ID | null | undefined): NextResponse | null {
  if (canReadCourse(access, courseId)) return null;
  return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
}

export function courseIdOfLecture(db: EduMasterDatabase, lectureId: ID): ID | null {
  return db.lectures.find((lecture) => lecture.id === lectureId)?.courseId ?? null;
}

export function courseIdOfConcept(db: EduMasterDatabase, conceptId: ID): ID | null {
  return db.concepts.find((concept) => concept.id === conceptId)?.courseId ?? null;
}

export function courseIdOfQuestion(db: EduMasterDatabase, questionId: ID): ID | null {
  return db.questions.find((question) => question.id === questionId)?.courseId ?? null;
}

export function courseIdOfSection(db: EduMasterDatabase, sectionId: ID): ID | null {
  return db.sections.find((section) => section.id === sectionId)?.courseId ?? null;
}

/** المساقات التي يراها الطلب في لوحة المدرس (الكل لرئيس القسم والرمز). */
export function visibleCourseIds(access: Access): Set<ID> {
  const { principal, db } = access;
  if (principal.kind === "token" || principal.user.role === "qa_admin") return new Set(db.courses.map((course) => course.id));
  if (isTeacherRole(principal.user.role)) return teacherCourseIds(db, principal.user.teacherId);
  return new Set();
}

/** الشعب التي يراها الطلب. */
export function visibleSectionIds(access: Access): Set<ID> {
  const { principal, db } = access;
  if (principal.kind === "token" || principal.user.role === "qa_admin") return new Set(db.sections.map((section) => section.id));
  if (isTeacherRole(principal.user.role)) return teacherSectionIds(db, principal.user.teacherId);
  return new Set(db.sections.filter((section) => section.studentIds.includes(principal.user.studentId ?? "")).map((section) => section.id));
}

export type StudentTarget = { ok: true; studentId: ID } | { ok: false; response: NextResponse };

/**
 * يحدّد الطالب المستهدف:
 *  - الطالب: نفسه فقط (طلب طالب آخر ⇒ 403).
 *  - القراءة: المدرس لطلبة شعبه، رئيس القسم والرمز لأي طالب.
 *  - الكتابة (جلسة، خطوة علاجية، تحقق): الطالب نفسه أو الرمز البرمجي فقط.
 */
export function resolveStudentTarget(access: Access, requested: string | null | undefined, mode: "read" | "write"): StudentTarget {
  const { principal, db } = access;
  const wanted = requested?.trim() || null;

  if (principal.kind === "user" && principal.user.role === "student") {
    const own = principal.user.studentId;
    if (!own) return { ok: false, response: fail(403, "حساب الطالب غير مرتبط بسجل طالب") };
    if (wanted && wanted !== own) {
      return { ok: false, response: fail(403, "لا يمكنك الوصول إلى بيانات طالب آخر", { code: "other_student" }) };
    }
    return { ok: true, studentId: own };
  }

  if (!wanted) return { ok: false, response: fail(400, "studentId مطلوب") };
  const student = db.students.find((item) => item.id === wanted);
  if (!student) return { ok: false, response: fail(404, "الطالب غير موجود") };

  if (principal.kind === "token") return { ok: true, studentId: student.id };
  if (mode === "write") {
    return { ok: false, response: fail(403, "إجراءات التعلّم يقوم بها الطالب نفسه فقط", { code: "student_only" }) };
  }
  if (principal.user.role === "qa_admin") return { ok: true, studentId: student.id };
  const sections = teacherSectionIds(db, principal.user.teacherId);
  const inScope = student.sectionIds.some((sectionId) => sections.has(sectionId));
  if (!inScope) return { ok: false, response: fail(403, "هذا الطالب ليس في إحدى شعبك", { code: "not_your_student" }) };
  return { ok: true, studentId: student.id };
}
