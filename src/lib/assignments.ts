/**
 * الواجبات: ينشئها مدرس المجموعة (عنوان، تعليمات، موعد اختياري، درجة عظمى، ملف مرجعي اختياري) ويسلّمها طلبة المجموعة بملف
 * (حتى 25MB) وملاحظة نصية. يقيّم المدرس كل تسليم بدرجة وملاحظة. كل الدوال تعمل على نسخة القاعدة المعدَّلة (draft) داخل `guardedUpdate`.
 *
 * قواعد التسليم:
 *  - الطالب عضو في المجموعة، والمجموعة نشطة (المؤرشفة للقراءة فقط)، والواجب مفتوح (لم يغلقه المدرس).
 *  - تسليم واحد لكل طالب؛ يستبدل ملفه ما دام الموعد النهائي لم يحل وما دام التسليم غير مقيَّم.
 *  - التسليم بعد الموعد النهائي مقبول (يُوسَم «متأخر») ما لم يغلق المدرس الواجب.
 * الملكية: يكتب مدرس المجموعة وحده. رئيس القسم يقرأ واجبات مدرسي قسمه (قراءة فقط).
 * الملفات (البايتات) تُحفظ خارج السجلات (assignmentFiles.ts)؛ السجلات تحمل بياناتها الوصفية فقط.
 */

import { randomBytes } from "node:crypto";

import {
  ASSIGNMENT_DEFAULT_MAX_GRADE,
  ASSIGNMENT_DESCRIPTION_MAX,
  ASSIGNMENT_FEEDBACK_MAX,
  ASSIGNMENT_MAX_GRADE_LIMIT,
  ASSIGNMENT_NOTE_MAX,
  ASSIGNMENT_TITLE_MAX,
  type StudentAssignmentState,
} from "@/lib/assignmentLimits";
import { assertWritableSection } from "@/lib/groupState";
import { ownedSection } from "@/lib/liveQuiz";
import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import type { Assignment, AssignmentFileRef, AssignmentSubmission, EduMasterDatabase, ID, Section } from "@/types/edumaster";

export function newAssignmentId(): ID {
  return `asg-${randomBytes(5).toString("hex")}`;
}

function newSubmissionId(): ID {
  return `sub-${randomBytes(5).toString("hex")}`;
}

function cleanLine(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) throw new ApiError(`${label} مطلوب`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

function cleanBlock(value: unknown, max: number, label: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new ApiError(`${label} غير صالح`, 400);
  const text = value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

/** درجة بحد أقصى منزلتين عشريتين. */
function cleanNumber(value: unknown, label: string): number {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(number)) throw new ApiError(`${label} يجب أن تكون رقماً`, 400);
  return Math.round(number * 100) / 100;
}

export function parseDueAt(value: unknown, now: Date): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError("الموعد النهائي غير صالح", 400);
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new ApiError("الموعد النهائي غير صالح", 400);
  if (time <= now.getTime()) throw new ApiError("الموعد النهائي يجب أن يكون في المستقبل", 400, { code: "due_in_past" });
  return new Date(time).toISOString();
}

export interface AssignmentInput {
  sectionId: unknown;
  title: unknown;
  description?: unknown;
  dueAt?: unknown;
  maxGrade?: unknown;
}

export interface ParsedAssignmentInput {
  section: Section;
  title: string;
  description: string;
  dueAt: string | null;
  maxGrade: number;
}

/** يتحقق من مدخلات الواجب ومن ملكية المجموعة دون أي تعديل (يُستدعى قبل حفظ الملف المرجعي لتفادي كتابة بايتات بلا داعٍ). */
export function parseAssignmentInput(db: Pick<EduMasterDatabase, "sections">, teacherId: ID, input: AssignmentInput, now: Date): ParsedAssignmentInput {
  const section = ownedSection(db, input.sectionId, teacherId);
  const title = cleanLine(input.title, ASSIGNMENT_TITLE_MAX, "عنوان الواجب");
  const description = cleanBlock(input.description, ASSIGNMENT_DESCRIPTION_MAX, "التعليمات");
  const dueAt = parseDueAt(input.dueAt, now);
  const maxGrade = input.maxGrade === undefined || input.maxGrade === null || input.maxGrade === "" ? ASSIGNMENT_DEFAULT_MAX_GRADE : cleanNumber(input.maxGrade, "الدرجة العظمى");
  if (maxGrade <= 0 || maxGrade > ASSIGNMENT_MAX_GRADE_LIMIT) throw new ApiError(`الدرجة العظمى بين 1 و${ASSIGNMENT_MAX_GRADE_LIMIT}`, 400);
  return { section, title, description, dueAt, maxGrade };
}

/** ينشئ واجباً لمجموعة المدرس ويخطر طلبتها. `attachment` ملف مرجعي محفوظ مسبقاً (اختياري). */
export function createAssignment(draft: EduMasterDatabase, teacherId: ID, assignmentId: ID, input: AssignmentInput, attachment: AssignmentFileRef | null, senderUserId: ID | null, now: Date = new Date()): Assignment {
  const { section, title, description, dueAt, maxGrade } = parseAssignmentInput(draft, teacherId, input, now);
  if (draft.assignments.some((item) => item.id === assignmentId)) throw new ApiError("معرّف الواجب مكرر", 409);
  const assignment: Assignment = {
    id: assignmentId,
    sectionId: section.id,
    courseId: section.courseId,
    teacherId,
    title,
    description,
    dueAt,
    maxGrade,
    attachment,
    status: "open",
    createdAt: now.toISOString(),
    closedAt: null,
  };
  draft.assignments.push(assignment);
  notifyStudents(
    draft,
    {
      section,
      studentIds: section.studentIds,
      kind: "assignment",
      title: `واجب جديد: ${title}`,
      message: `أضاف المدرس واجباً جديداً: «${title}»${dueAt ? " له موعد نهائي للتسليم" : ""}. افتح صفحة «الواجبات» لترى التعليمات وسلّم ملفك.`,
      senderUserId,
      dedupe: false,
    },
    now,
  );
  return assignment;
}

function ownedAssignment(draft: Pick<EduMasterDatabase, "assignments">, assignmentId: string, teacherId: ID): Assignment {
  const assignment = draft.assignments.find((item) => item.id === assignmentId);
  if (!assignment) throw new ApiError("الواجب غير موجود", 404);
  if (assignment.teacherId !== teacherId) throw new ApiError("هذا الواجب ليس لمجموعتك", 403, { code: "not_your_group" });
  return assignment;
}

function sectionOf(draft: Pick<EduMasterDatabase, "sections">, assignment: Assignment): Section {
  const section = draft.sections.find((item) => item.id === assignment.sectionId);
  if (!section || section.deletedAt) throw new ApiError("المجموعة غير موجودة", 404);
  return section;
}

/** إغلاق/إعادة فتح استقبال التسليمات (مدرس الواجب فقط، والمجموعة نشطة). */
export function setAssignmentStatus(draft: EduMasterDatabase, assignmentId: string, teacherId: ID, status: "open" | "closed", now: Date = new Date()): Assignment {
  const assignment = ownedAssignment(draft, assignmentId, teacherId);
  assertWritableSection(sectionOf(draft, assignment));
  if (assignment.status === status) return assignment;
  assignment.status = status;
  assignment.closedAt = status === "closed" ? now.toISOString() : null;
  return assignment;
}

export interface DeletedAssignment {
  assignment: Assignment;
  submissions: AssignmentSubmission[];
  /** معرّفات الملفات التي يجب حذف بايتاتها بعد نجاح الحفظ. */
  fileIds: string[];
}

/** حذف نهائي للواجب وتسليماته (تُؤرشَف بياناتها الوصفية قبل الحذف، وتُحذف الملفات بعد نجاح الحفظ). */
export function deleteAssignment(draft: EduMasterDatabase, assignmentId: string, teacherId: ID): DeletedAssignment {
  const assignment = ownedAssignment(draft, assignmentId, teacherId);
  return removeAssignments(draft, [assignment]);
}

/** يزيل واجبات (وتسليماتها) من القاعدة ويعيد ما أُزيل لأرشفته وحذف ملفاته. */
export function removeAssignments(draft: EduMasterDatabase, assignments: readonly Assignment[]): DeletedAssignment & { all: Array<{ assignment: Assignment; submissions: AssignmentSubmission[] }> } {
  const ids = new Set(assignments.map((item) => item.id));
  const submissions = draft.assignmentSubmissions.filter((item) => ids.has(item.assignmentId));
  const fileIds: string[] = [];
  for (const assignment of assignments) if (assignment.attachment) fileIds.push(assignment.attachment.fileId);
  for (const submission of submissions) if (submission.file) fileIds.push(submission.file.fileId);
  draft.assignments = draft.assignments.filter((item) => !ids.has(item.id));
  draft.assignmentSubmissions = draft.assignmentSubmissions.filter((item) => !ids.has(item.assignmentId));
  const first = assignments[0];
  return {
    assignment: first as Assignment,
    submissions,
    fileIds,
    all: assignments.map((assignment) => ({ assignment, submissions: submissions.filter((item) => item.assignmentId === assignment.id) })),
  };
}

/** نسخة أرشيفية وصفية (بلا بايتات) لواجب محذوف وتسليماته. */
export function archiveSnapshot(deleted: { assignment: Assignment; submissions: AssignmentSubmission[] }): Record<string, unknown> {
  return {
    assignment: deleted.assignment,
    submissions: deleted.submissions.map((item) => ({ ...item, file: item.file ? { name: item.file.name, mime: item.file.mime, sizeBytes: item.file.sizeBytes, fileId: item.file.fileId } : null })),
  };
}

export interface SubmitInput {
  /** ملف جديد محفوظ مسبقاً؛ يغيب عند تعديل الملاحظة فقط. */
  file: AssignmentFileRef | null;
  note: unknown;
}

export interface SubmitResult {
  submission: AssignmentSubmission;
  /** ملف سابق استُبدل ويجب حذف بايتاته بعد نجاح الحفظ. */
  replacedFileId: string | null;
  created: boolean;
}

/** يتحقق من أهلية الطالب للتسليم دون تعديل (يُستعمل قبل حفظ الملف لتفادي كتابة بايتات بلا داعٍ). */
export function assertCanSubmit(db: Pick<EduMasterDatabase, "assignments" | "assignmentSubmissions" | "sections">, studentId: ID, assignmentId: string, now: Date): { assignment: Assignment; existing: AssignmentSubmission | null } {
  const assignment = db.assignments.find((item) => item.id === assignmentId);
  const section = assignment ? db.sections.find((item) => item.id === assignment.sectionId) : undefined;
  if (!assignment || !section || section.deletedAt || !section.studentIds.includes(studentId)) throw new ApiError("الواجب غير موجود", 404);
  assertWritableSection(section);
  if (assignment.status !== "open") throw new ApiError("أُغلق استقبال التسليمات لهذا الواجب", 409, { code: "assignment_closed" });
  const existing = db.assignmentSubmissions.find((item) => item.assignmentId === assignmentId && item.studentId === studentId) ?? null;
  if (existing) {
    if (existing.grade !== null) throw new ApiError("قُيّم تسليمك ولا يمكن تعديله", 409, { code: "already_graded" });
    if (assignment.dueAt && now.getTime() > Date.parse(assignment.dueAt)) throw new ApiError("انتهى الموعد النهائي؛ لا يمكن استبدال الملف بعده", 409, { code: "deadline_passed" });
  }
  return { assignment, existing };
}

export function submitAssignment(draft: EduMasterDatabase, studentId: ID, assignmentId: string, input: SubmitInput, now: Date = new Date()): SubmitResult {
  const { assignment, existing } = assertCanSubmit(draft, studentId, assignmentId, now);
  const note = cleanBlock(input.note, ASSIGNMENT_NOTE_MAX, "الملاحظة");
  const stamp = now.toISOString();
  if (!existing) {
    if (!input.file) throw new ApiError("ارفع ملف التسليم", 400, { code: "file_required" });
    const late = assignment.dueAt !== null && now.getTime() > Date.parse(assignment.dueAt);
    const submission: AssignmentSubmission = {
      id: newSubmissionId(),
      assignmentId: assignment.id,
      sectionId: assignment.sectionId,
      studentId,
      file: input.file,
      note,
      submittedAt: stamp,
      updatedAt: stamp,
      late,
      grade: null,
      feedback: "",
      gradedAt: null,
    };
    draft.assignmentSubmissions.push(submission);
    return { submission, replacedFileId: null, created: true };
  }
  const replacedFileId = input.file && existing.file ? existing.file.fileId : null;
  if (input.file) existing.file = input.file;
  existing.note = note;
  existing.updatedAt = stamp;
  return { submission: existing, replacedFileId, created: false };
}

export interface GradeInput {
  grade: unknown;
  feedback?: unknown;
}

/** تقييم تسليم: درجة (أو null لإلغائها) وملاحظة؛ مدرس الواجب فقط والمجموعة نشطة. */
export function gradeSubmission(draft: EduMasterDatabase, submissionId: string, teacherId: ID, input: GradeInput, senderUserId: ID | null, now: Date = new Date()): AssignmentSubmission {
  const submission = draft.assignmentSubmissions.find((item) => item.id === submissionId);
  if (!submission) throw new ApiError("التسليم غير موجود", 404);
  const assignment = ownedAssignment(draft, submission.assignmentId, teacherId);
  const section = assertWritableSection(sectionOf(draft, assignment));
  const feedback = cleanBlock(input.feedback, ASSIGNMENT_FEEDBACK_MAX, "الملاحظة");
  let grade: number | null = null;
  if (input.grade !== null && input.grade !== undefined && input.grade !== "") {
    grade = cleanNumber(input.grade, "الدرجة");
    if (grade < 0 || grade > assignment.maxGrade) throw new ApiError(`الدرجة بين 0 و${assignment.maxGrade}`, 400, { code: "grade_out_of_range" });
  }
  const previous = submission.grade;
  submission.grade = grade;
  submission.feedback = feedback;
  submission.gradedAt = grade !== null ? now.toISOString() : null;
  if (grade !== null && previous !== grade) {
    notifyStudents(
      draft,
      {
        section,
        studentIds: [submission.studentId],
        kind: "assignment",
        title: `تم تقييم واجبك: ${assignment.title}`,
        message: `حصلت على ${grade} من ${assignment.maxGrade}.${feedback ? ` ملاحظة المدرس: ${feedback}` : ""}`,
        senderUserId,
        dedupe: false,
      },
      now,
    );
  }
  return submission;
}

/* ───────── التنظيف عند حذف مجموعة ───────── */

/** الواجبات (وتسليماتها) التابعة لمجموعة؛ تُزال عند الحذف النهائي للمجموعة. */
export function assignmentsOfSection(db: Pick<EduMasterDatabase, "assignments">, sectionId: ID): Assignment[] {
  return db.assignments.filter((item) => item.sectionId === sectionId);
}

/* ───────── العرض ───────── */

export interface FileView {
  fileId: string;
  name: string;
  sizeBytes: number;
}

function fileView(file: AssignmentFileRef | null): FileView | null {
  return file ? { fileId: file.fileId, name: file.name, sizeBytes: file.sizeBytes } : null;
}

function sectionLabel(section: Section | undefined): string {
  return section ? section.name?.trim() || section.code : "—";
}

export interface TeacherAssignmentItem {
  id: string;
  sectionId: string;
  sectionName: string;
  courseCode: string;
  title: string;
  description: string;
  dueAt: string | null;
  maxGrade: number;
  attachment: FileView | null;
  status: "open" | "closed";
  createdAt: string;
  closedAt: string | null;
  studentCount: number;
  submittedCount: number;
  lateCount: number;
  gradedCount: number;
  /** صاحب الواجب (لرئيس القسم يعرض واجبات زملائه للقراءة فقط). */
  teacherName: string;
  /** قابل للتعديل (حسابك هو المدرس المالك والمجموعة نشطة). */
  editable: boolean;
}

export function buildTeacherAssignmentItem(db: EduMasterDatabase, assignment: Assignment, viewerTeacherId: ID | null): TeacherAssignmentItem {
  const section = db.sections.find((item) => item.id === assignment.sectionId);
  const course = db.courses.find((item) => item.id === assignment.courseId);
  const submissions = db.assignmentSubmissions.filter((item) => item.assignmentId === assignment.id);
  const teacher = db.teachers.find((item) => item.id === assignment.teacherId);
  return {
    id: assignment.id,
    sectionId: assignment.sectionId,
    sectionName: sectionLabel(section),
    courseCode: section?.courseCode?.trim() || course?.code || "",
    title: assignment.title,
    description: assignment.description,
    dueAt: assignment.dueAt,
    maxGrade: assignment.maxGrade,
    attachment: fileView(assignment.attachment),
    status: assignment.status,
    createdAt: assignment.createdAt,
    closedAt: assignment.closedAt,
    studentCount: section?.studentIds.length ?? 0,
    submittedCount: submissions.length,
    lateCount: submissions.filter((item) => item.late).length,
    gradedCount: submissions.filter((item) => item.grade !== null).length,
    teacherName: teacher?.name ?? "",
    editable: viewerTeacherId !== null && assignment.teacherId === viewerTeacherId && Boolean(section && !section.archivedAt && !section.deletedAt),
  };
}

export interface SubmissionView {
  id: string;
  submittedAt: string;
  updatedAt: string;
  late: boolean;
  file: FileView | null;
  note: string;
  grade: number | null;
  feedback: string;
  gradedAt: string | null;
}

function submissionView(item: AssignmentSubmission): SubmissionView {
  return { id: item.id, submittedAt: item.submittedAt, updatedAt: item.updatedAt, late: item.late, file: fileView(item.file), note: item.note, grade: item.grade, feedback: item.feedback, gradedAt: item.gradedAt };
}

export interface TeacherSubmissionRow {
  studentId: string;
  studentName: string;
  studentNumber: string;
  submission: SubmissionView | null;
}

export interface TeacherAssignmentDetail extends TeacherAssignmentItem {
  rows: TeacherSubmissionRow[];
}

export function buildTeacherAssignmentDetail(db: EduMasterDatabase, assignment: Assignment, viewerTeacherId: ID | null): TeacherAssignmentDetail {
  const base = buildTeacherAssignmentItem(db, assignment, viewerTeacherId);
  const section = db.sections.find((item) => item.id === assignment.sectionId);
  const byStudent = new Map(db.assignmentSubmissions.filter((item) => item.assignmentId === assignment.id).map((item) => [item.studentId, item] as const));
  const studentIds = new Set<string>([...(section?.studentIds ?? []), ...byStudent.keys()]);
  const rows: TeacherSubmissionRow[] = [];
  for (const studentId of studentIds) {
    const student = db.students.find((item) => item.id === studentId);
    const submission = byStudent.get(studentId);
    rows.push({ studentId, studentName: student?.name ?? "طالب", studentNumber: student?.studentNumber ?? "", submission: submission ? submissionView(submission) : null });
  }
  /* من سلّم أولاً (الأحدث تسليماً في الأعلى)، ثم من لم يسلّم بترتيب الاسم. */
  rows.sort((a, b) => {
    if (a.submission && b.submission) return b.submission.updatedAt.localeCompare(a.submission.updatedAt);
    if (a.submission) return -1;
    if (b.submission) return 1;
    return a.studentName.localeCompare(b.studentName, "ar");
  });
  return { ...base, rows };
}

export interface StudentAssignmentItem {
  id: string;
  sectionId: string;
  sectionName: string;
  courseName: string;
  title: string;
  description: string;
  dueAt: string | null;
  maxGrade: number;
  attachment: FileView | null;
  status: "open" | "closed";
  createdAt: string;
  state: StudentAssignmentState;
  /** مرّ الموعد ولم يُسلَّم بعد. */
  overdue: boolean;
  /** هل يمكن للطالب التسليم/الاستبدال الآن؟ */
  canSubmit: boolean;
  /** سبب عدم الإتاحة (للعرض). */
  lockedReason: string | null;
  submission: SubmissionView | null;
}

export function studentAssignmentState(assignment: Assignment, submission: AssignmentSubmission | undefined): StudentAssignmentState {
  if (!submission) return "not_submitted";
  if (submission.grade !== null) return "graded";
  return submission.late ? "late" : "submitted";
}

export function buildStudentAssignments(db: EduMasterDatabase, studentId: ID, now: Date = new Date()): StudentAssignmentItem[] {
  const sections = new Map(db.sections.filter((section) => !section.deletedAt && section.studentIds.includes(studentId)).map((section) => [section.id, section] as const));
  const mine = new Map(db.assignmentSubmissions.filter((item) => item.studentId === studentId).map((item) => [item.assignmentId, item] as const));
  const items: StudentAssignmentItem[] = [];
  for (const assignment of db.assignments) {
    const section = sections.get(assignment.sectionId);
    if (!section) continue;
    const course = db.courses.find((item) => item.id === assignment.courseId);
    const submission = mine.get(assignment.id);
    const state = studentAssignmentState(assignment, submission);
    const pastDue = assignment.dueAt !== null && now.getTime() > Date.parse(assignment.dueAt);
    let lockedReason: string | null = null;
    if (section.archivedAt) lockedReason = "المجموعة مؤرشفة (للقراءة فقط)";
    else if (assignment.status === "closed") lockedReason = "أغلق المدرس استقبال التسليمات";
    else if (submission && submission.grade !== null) lockedReason = "قُيّم تسليمك ولا يمكن تعديله";
    else if (submission && pastDue) lockedReason = "انتهى الموعد النهائي؛ لا يمكن استبدال الملف";
    items.push({
      id: assignment.id,
      sectionId: assignment.sectionId,
      sectionName: sectionLabel(section),
      courseName: section.courseName?.trim() || course?.name || "",
      title: assignment.title,
      description: assignment.description,
      dueAt: assignment.dueAt,
      maxGrade: assignment.maxGrade,
      attachment: fileView(assignment.attachment),
      status: assignment.status,
      createdAt: assignment.createdAt,
      state,
      overdue: !submission && pastDue,
      canSubmit: lockedReason === null,
      lockedReason,
      submission: submission ? submissionView(submission) : null,
    });
  }
  /* المفتوحة أولاً (الأقرب موعداً)، ثم المغلقة الأحدث. */
  items.sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    if (a.status === "open") {
      if (a.dueAt && b.dueAt) return a.dueAt.localeCompare(b.dueAt);
      if (a.dueAt) return -1;
      if (b.dueAt) return 1;
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
  return items;
}

/** عدد الواجبات المفتوحة على المدرس (شارة التبويب): مفتوحة وفي مجموعات نشطة. */
export function countActiveAssignments(db: EduMasterDatabase, teacherId: ID | null): number {
  return db.assignments.filter((item) => item.status === "open" && (teacherId === null || item.teacherId === teacherId) && db.sections.some((section) => section.id === item.sectionId && !section.archivedAt && !section.deletedAt)).length;
}

/** عدد الواجبات المفتوحة التي لم يسلّمها الطالب بعد (شارة تبويب الطالب). */
export function countPendingForStudent(db: EduMasterDatabase, studentId: ID): number {
  const submitted = new Set(db.assignmentSubmissions.filter((item) => item.studentId === studentId).map((item) => item.assignmentId));
  return db.assignments.filter((item) => item.status === "open" && !submitted.has(item.id) && db.sections.some((section) => section.id === item.sectionId && !section.archivedAt && !section.deletedAt && section.studentIds.includes(studentId))).length;
}
