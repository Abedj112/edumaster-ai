/**
 * صلاحيات قراءة الواجبات وملفاتها (بعد requireRole):
 *  - owner: المدرس صاحب الواجب (قراءة وكتابة).
 *  - department: رئيس القسم يقرأ واجبات مدرسي قسمه (قراءة فقط)، والرمز البرمجي (قراءة).
 *  - student: عضو في مجموعة الواجب (يرى الواجب وملفه المرجعي وتسليمه هو فقط).
 * ضمان الجودة لا يصل إلى الواجبات (بيانات تدريس وتسليمات الطلبة).
 */

import type { Principal } from "@/lib/auth";
import type { Assignment, AssignmentSubmission, EduMasterDatabase } from "@/types/edumaster";

export type AssignmentAccessLevel = "owner" | "department" | "student";

export function assignmentAccess(db: EduMasterDatabase, principal: Principal, assignment: Assignment): AssignmentAccessLevel | null {
  if (principal.kind === "token") return "department";
  const user = principal.user;
  if (user.role === "student") {
    const section = db.sections.find((item) => item.id === assignment.sectionId);
    return section && !section.deletedAt && user.studentId !== null && section.studentIds.includes(user.studentId) ? "student" : null;
  }
  if (user.role === "instructor" || user.role === "dept_head") {
    if (user.teacherId && assignment.teacherId === user.teacherId) return "owner";
    if (user.role === "dept_head" && user.teacherId) {
      const mine = db.teachers.find((item) => item.id === user.teacherId)?.departmentId;
      const owner = db.teachers.find((item) => item.id === assignment.teacherId)?.departmentId;
      if (mine && owner && mine === owner) return "department";
    }
  }
  return null;
}

/** تسليم الطالب: صاحبه، أو مدرس الواجب، أو رئيس القسم (قراءة). */
export function submissionAccess(db: EduMasterDatabase, principal: Principal, assignment: Assignment, submission: AssignmentSubmission): AssignmentAccessLevel | null {
  const level = assignmentAccess(db, principal, assignment);
  if (level === "student") return principal.kind === "user" && principal.user.studentId === submission.studentId ? "student" : null;
  return level;
}
