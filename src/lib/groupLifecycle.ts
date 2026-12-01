/**
 * دورة حياة المجموعة بعد نهاية الفصل: نشطة ← مؤرشفة (للقراءة فقط، قابلة للاستعادة) ← محذوفة نهائياً.
 *
 * صلاحيات:
 *  - المدرس صاحب المجموعة: أرشفة، استعادة، حذف (الحذف لا يتم إلا لمجموعة مؤرشفة وبكتابة اسمها للتأكيد).
 *  - الطالب: يخفي/يُرجع المجموعة في قائمته الشخصية فقط (لا يملك حذفها ولا يؤثر على المدرس أو الطلبة الآخرين).
 *
 * الحذف النهائي يمسح البيانات التشغيلية (كشوف الحضور وجلسات QR والكويزات والاستطلاعات وخطط المدرس والواجبات وتسليماتها وملفاتها؛ تُؤرشَف بيانات الواجبات الوصفية أولاً) ويفرغ المجموعة من
 * الأعضاء والكود والغلاف، لكنه يُبقي سجلاً هيكلياً فارغاً (deletedAt) لأن سجل الرسائل والأسئلة المجهولة والإشعارات
 * دائم غير قابل للحذف بالتصميم؛ فلا تبقى أي إشارة معلّقة إلى مجموعة غير موجودة.
 */

import { assignmentsOfSection, removeAssignments } from "@/lib/assignments";
import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import type { Assignment, AssignmentSubmission, EduMasterDatabase, ID, Section, Student } from "@/types/edumaster";

export { assertWritableSection, isActiveSection, sectionStatus, type GroupLifecycleStatus } from "@/lib/groupState";

function ownedLifecycleSection(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown): Section {
  const section = typeof sectionId === "string" ? draft.sections.find((item) => item.id === sectionId) : undefined;
  if (!section || section.deletedAt) throw new ApiError("المجموعة غير موجودة", 404);
  if (section.teacherId !== teacherId) throw new ApiError("هذه المجموعة ليست مجموعتك", 403, { code: "not_your_group" });
  return section;
}

function displayName(section: Section): string {
  return section.name?.trim() || section.code;
}

/** أرشفة: تُوقف كل نشاط حي (كويز/استطلاع/جلسة QR) وتغلق الانضمام وتخطر الطلبة. */
export function archiveSection(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown, senderUserId: ID | null, now: Date = new Date()): Section {
  const section = ownedLifecycleSection(draft, teacherId, sectionId);
  if (section.archivedAt) throw new ApiError("المجموعة مؤرشفة بالفعل", 409, { code: "already_archived" });
  const stamp = now.toISOString();
  for (const quiz of draft.liveQuizzes) {
    if (quiz.sectionId === section.id && quiz.status === "live") {
      quiz.status = "closed";
      quiz.closedAt = stamp;
    }
  }
  for (const poll of draft.polls) {
    if (poll.sectionId === section.id && poll.status === "open") {
      poll.status = "closed";
      poll.closedAt = stamp;
    }
  }
  for (const session of draft.attendanceSessions) {
    if (session.sectionId === section.id && session.endedAt === null) session.endedAt = stamp;
  }
  section.archivedAt = stamp;
  section.archivedBy = teacherId;
  section.inviteEnabled = false;
  notifyStudents(
    draft,
    {
      section,
      studentIds: section.studentIds,
      kind: "group_update",
      title: "تمت أرشفة مجموعتك",
      message: `أرشف المدرس مجموعة «${displayName(section)}» بعد نهاية الفصل. تبقى متاحة لك للقراءة في «الأرشيف».`,
      senderUserId,
      dedupe: false,
    },
    now,
  );
  return section;
}

export function restoreSection(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown): Section {
  const section = ownedLifecycleSection(draft, teacherId, sectionId);
  if (!section.archivedAt) throw new ApiError("المجموعة ليست مؤرشفة", 409, { code: "not_archived" });
  delete section.archivedAt;
  delete section.archivedBy;
  return section;
}

/** الحذف النهائي لمجموعة مؤرشفة بعد تأكيد صريح بكتابة اسمها (أو رمزها). لا رجعة فيه. */
export interface DeletedSectionResult {
  name: string;
  /** واجبات المجموعة المحذوفة مع تسليماتها (لأرشفة بياناتها الوصفية). */
  removedAssignments: Array<{ assignment: Assignment; submissions: AssignmentSubmission[] }>;
  /** ملفات الواجبات والتسليمات التي يجب حذف بايتاتها بعد نجاح الحفظ. */
  fileIds: string[];
}

export function deleteSection(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown, confirmText: unknown, now: Date = new Date()): DeletedSectionResult {
  const section = ownedLifecycleSection(draft, teacherId, sectionId);
  if (!section.archivedAt) throw new ApiError("أرشِف المجموعة أولاً؛ الحذف النهائي لا يتم إلا لمجموعة مؤرشفة", 409, { code: "archive_first" });
  const name = displayName(section);
  const typed = typeof confirmText === "string" ? confirmText.trim().replace(/\s+/g, " ").toLowerCase() : "";
  const accepted = [name, section.code].map((value) => value.trim().replace(/\s+/g, " ").toLowerCase());
  if (!typed || !accepted.includes(typed)) throw new ApiError("للتأكيد اكتب اسم المجموعة كما هو تماماً", 400, { code: "confirm_mismatch" });

  const former = new Set<ID>(section.formerStudentIds ?? []);
  for (const studentId of section.studentIds) {
    const student: Student | undefined = draft.students.find((item) => item.id === studentId);
    if (student) {
      student.sectionIds = student.sectionIds.filter((id) => id !== section.id);
      if (draft.attempts.some((attempt) => attempt.sectionId === section.id && attempt.studentId === studentId)) former.add(studentId);
    }
  }
  for (const student of draft.students) {
    if (student.hiddenSectionIds?.includes(section.id)) {
      student.hiddenSectionIds = student.hiddenSectionIds.filter((id) => id !== section.id);
      if (student.hiddenSectionIds.length === 0) delete student.hiddenSectionIds;
    }
  }
  draft.attendance = draft.attendance.filter((item) => item.sectionId !== section.id);
  draft.attendanceSessions = draft.attendanceSessions.filter((item) => item.sectionId !== section.id);
  draft.liveQuizzes = draft.liveQuizzes.filter((item) => item.sectionId !== section.id);
  draft.polls = draft.polls.filter((item) => item.sectionId !== section.id);
  draft.teacherPlans = draft.teacherPlans.filter((item) => item.sectionId !== section.id);
  const sectionAssignments = assignmentsOfSection(draft, section.id);
  const removed = removeAssignments(draft, sectionAssignments);
  /* أي تسليم يتيم بمعرّف المجموعة نفسها يُزال أيضاً (حماية من بقايا بيانات). */
  draft.assignmentSubmissions = draft.assignmentSubmissions.filter((item) => item.sectionId !== section.id);

  delete section.onlineLecture;
  section.studentIds = [];
  if (former.size > 0) section.formerStudentIds = [...former];
  else delete section.formerStudentIds;
  section.groupCode = `deleted-${section.id}`;
  section.inviteEnabled = false;
  delete section.coverImage;
  section.deletedAt = now.toISOString();
  return { name, removedAssignments: removed.all, fileIds: removed.fileIds };
}

/** الطالب يخفي مجموعة من قائمته الشخصية (أرشفة شخصية) أو يعيدها؛ لا يمس بيانات المجموعة. */
export function setStudentHidden(draft: EduMasterDatabase, studentId: ID, sectionId: unknown, hidden: boolean): void {
  const section = typeof sectionId === "string" ? draft.sections.find((item) => item.id === sectionId) : undefined;
  const student = draft.students.find((item) => item.id === studentId);
  if (!student || !section || section.deletedAt || !section.studentIds.includes(studentId)) throw new ApiError("المجموعة غير موجودة", 404);
  const current = new Set(student.hiddenSectionIds ?? []);
  if (hidden) current.add(section.id);
  else current.delete(section.id);
  if (current.size === 0) delete student.hiddenSectionIds;
  else student.hiddenSectionIds = [...current];
}
