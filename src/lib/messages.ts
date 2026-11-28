/**
 * الرسائل والإشعارات الشخصية بين المدرس والطالب (المخطط 6).
 *
 * - كل إجراء من المدرس يهمّ طلبته (محاضرة/نطاق جديد، كويز، تحديث المجموعة، غياب، رسالة يدوية) يُنشئ:
 *     1) سجلاً واحداً في `db.messages` (يظهر في «سجل المدرس» مع عدد المستلمين وعدد من اطّلع عليه)،
 *     2) إشعاراً شخصياً `StudentNotification` لكل طالب مستلم (يظهر في لوحته ويُعلَّم مقروءاً من جهته).
 * - ردّ الطالب يُسجَّل كرسالة واردة `direction:"in"` مرتبطة بالأصل، ويراها المدرس في سجله.
 * - منع التكرار: نفس (النوع + العنوان + المجموعة) خلال 60 ثانية لا يُعاد إرساله (تفادي النقر المزدوج/إعادة الحفظ).
 *
 * كل الدوال تعمل على نسخة القاعدة المعدَّلة (draft) داخل `guardedUpdate`.
 */

import { randomBytes } from "node:crypto";

import { assertWritableSection } from "@/lib/groupState";
import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, ID, NotificationKind, Section, StudentNotification, TeacherMessage } from "@/types/edumaster";

import { avatarUrlFor } from "@/lib/avatarUrl";
import { appendMessage } from "@/lib/messageSeal";
import { MESSAGE_BODY_MAX, MESSAGE_TITLE_MAX, REPLY_MAX } from "@/lib/messageLimits";

export { MESSAGE_BODY_MAX, MESSAGE_TITLE_MAX, REPLY_MAX };
const DEDUPE_MS = 60_000;

function cleanText(value: unknown, max: number, label: string, min = 1): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  if (text.length < min) throw new ApiError(`${label} مطلوب`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

export interface NotifyInput {
  section: Section;
  studentIds: readonly ID[];
  kind: NotificationKind;
  title: string;
  message: string;
  /** حساب المدرس المرسِل (للعرض والتتبع). */
  senderUserId: ID | null;
  /** إن مُرِّر فلا يُرسَل إن وُجدت رسالة مطابقة حديثة (افتراضياً true). */
  dedupe?: boolean;
  /** نص مخصَّص لكل طالب (مثلاً عدد غياباته)؛ ما لم يوجد يُستعمل `message` العام. `message` يبقى نص سجل المدرس. */
  perStudent?: Readonly<Record<ID, string>>;
}

function newId(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
}

/** ينشئ سجل المدرس + إشعاراً لكل طالب مستلم. يعيد السجل أو null إن لا مستلمين/مكرر. */
export function notifyStudents(draft: EduMasterDatabase, input: NotifyInput, now: Date = new Date()): TeacherMessage | null {
  const members = new Set(input.section.studentIds);
  const recipients = [...new Set(input.studentIds)].filter((id) => members.has(id));
  if (recipients.length === 0) return null;
  const stamp = now.toISOString();
  if (input.dedupe !== false) {
    const duplicate = draft.messages.some(
      (item) =>
        item.direction === "out" &&
        item.sectionId === input.section.id &&
        item.kind === input.kind &&
        item.title === input.title &&
        now.getTime() - Date.parse(item.createdAt) < DEDUPE_MS,
    );
    if (duplicate) return null;
  }
  const teacher = draft.teachers.find((item) => item.id === input.section.teacherId);
  const senderName = teacher?.name ?? "المدرس";
  const record: TeacherMessage = {
    id: newId("msg"),
    sectionId: input.section.id,
    courseId: input.section.courseId,
    direction: "out",
    kind: input.kind,
    teacherId: input.section.teacherId,
    studentIds: recipients,
    senderUserId: input.senderUserId,
    senderName,
    title: input.title,
    body: input.message,
    parentId: null,
    createdAt: stamp,
    readByTeacherAt: null,
  };
  appendMessage(draft, record);
  for (const studentId of recipients) {
    draft.notifications.push({
      id: newId("ntf"),
      studentId,
      sectionId: input.section.id,
      courseId: input.section.courseId,
      conceptId: null,
      planId: null,
      kind: input.kind,
      messageId: record.id,
      title: input.title,
      message: input.perStudent?.[studentId] ?? input.message,
      senderName,
      senderUserId: input.senderUserId,
      riskScore: 0,
      createdAt: stamp,
      readAt: null,
    });
  }
  return record;
}

/** إشعار كل طلبة مجموعات مساقٍ يدرّسها هذا المدرس. */
export function notifyCourseStudents(
  draft: EduMasterDatabase,
  params: { teacherId: ID | null; courseId: ID; kind: NotificationKind; title: string; message: string; senderUserId: ID | null },
  now: Date = new Date(),
): number {
  if (!params.teacherId) return 0;
  let count = 0;
  for (const section of draft.sections.filter((item) => item.courseId === params.courseId && item.teacherId === params.teacherId)) {
    const record = notifyStudents(draft, { section, studentIds: section.studentIds, kind: params.kind, title: params.title, message: params.message, senderUserId: params.senderUserId }, now);
    if (record) count += record.studentIds.length;
  }
  return count;
}

/** رسالة يدوية من المدرس إلى كل المجموعة أو إلى طلاب محددين. */
export function sendTeacherMessage(
  draft: EduMasterDatabase,
  teacherId: ID,
  senderUserId: ID | null,
  input: { sectionId: unknown; studentIds?: unknown; title: unknown; body: unknown },
  now: Date = new Date(),
): { message: TeacherMessage; recipients: number } {
  const section = typeof input.sectionId === "string" ? draft.sections.find((item) => item.id === input.sectionId) : undefined;
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  if (section.teacherId !== teacherId) throw new ApiError("هذه المجموعة ليست مجموعتك", 403, { code: "not_your_group" });
  assertWritableSection(section);
  const title = cleanText(input.title, MESSAGE_TITLE_MAX, "عنوان الرسالة");
  const body = cleanText(input.body, MESSAGE_BODY_MAX, "نص الرسالة");
  let targets: ID[];
  if (input.studentIds === undefined || input.studentIds === null) targets = [...section.studentIds];
  else if (Array.isArray(input.studentIds) && input.studentIds.every((id) => typeof id === "string")) {
    targets = input.studentIds.length === 0 ? [...section.studentIds] : (input.studentIds as string[]);
    if (targets.some((id) => !section.studentIds.includes(id))) throw new ApiError("بعض المستلمين ليسوا في المجموعة", 400);
  } else throw new ApiError("قائمة المستلمين غير صالحة", 400);
  if (targets.length === 0) throw new ApiError("لا يوجد طلبة في المجموعة لإرسال الرسالة إليهم", 400);
  const message = notifyStudents(draft, { section, studentIds: targets, kind: "message", title, message: body, senderUserId, dedupe: false }, now);
  if (!message) throw new ApiError("تعذّر إرسال الرسالة", 400);
  return { message, recipients: message.studentIds.length };
}

/** ردّ طالب على رسالة وصلته. يُسجَّل في سجل المدرس مرتبطاً بالرسالة الأصل. */
export function postStudentReply(
  draft: EduMasterDatabase,
  studentId: ID,
  senderUserId: ID | null,
  input: { messageId: unknown; text: unknown },
  now: Date = new Date(),
): TeacherMessage {
  const parent = typeof input.messageId === "string" ? draft.messages.find((item) => item.id === input.messageId && item.direction === "out") : undefined;
  if (!parent || !parent.studentIds.includes(studentId)) throw new ApiError("الرسالة غير موجودة", 404);
  const text = cleanText(input.text, REPLY_MAX, "الرد", 1);
  const student = draft.students.find((item) => item.id === studentId);
  if (!student) throw new ApiError("حساب الطالب غير مرتبط بسجل طالب", 403);
  const section = draft.sections.find((item) => item.id === parent.sectionId);
  if (!section || !section.studentIds.includes(studentId)) throw new ApiError("لم تعد عضواً في هذه المجموعة", 403, { code: "not_in_group" });
  assertWritableSection(section);
  const reply: TeacherMessage = {
    id: newId("msg"),
    sectionId: parent.sectionId,
    courseId: parent.courseId,
    direction: "in",
    kind: "reply",
    teacherId: parent.teacherId,
    studentIds: [studentId],
    senderUserId,
    senderName: student.name,
    title: `رد على: ${parent.title}`.slice(0, MESSAGE_TITLE_MAX + 12),
    body: text,
    parentId: parent.id,
    createdAt: now.toISOString(),
    readByTeacherAt: null,
  };
  appendMessage(draft, reply);
  return reply;
}

/**
 * رسالة مبادَرة من طالب إلى مدرس مجموعته (ليست رداً). خاصة بالطالب والمدرس فقط، وتُختم في السجل الدائم.
 * بخلاف السؤال المجهول فهوية الطالب هنا معروفة للمدرس.
 */
export function sendStudentMessage(
  draft: EduMasterDatabase,
  studentId: ID,
  senderUserId: ID | null,
  input: { sectionId: unknown; text: unknown; title?: unknown },
  now: Date = new Date(),
): TeacherMessage {
  const section = typeof input.sectionId === "string" ? draft.sections.find((item) => item.id === input.sectionId) : undefined;
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  if (!section.studentIds.includes(studentId)) throw new ApiError("لست عضواً في هذه المجموعة", 403, { code: "not_in_group" });
  assertWritableSection(section);
  const student = draft.students.find((item) => item.id === studentId);
  if (!student) throw new ApiError("حساب الطالب غير مرتبط بسجل طالب", 403);
  const text = cleanText(input.text, MESSAGE_BODY_MAX, "نص الرسالة", 1);
  const title = input.title === undefined || input.title === null || input.title === "" ? "رسالة من طالب" : cleanText(input.title, MESSAGE_TITLE_MAX, "العنوان");
  const message: TeacherMessage = {
    id: newId("msg"),
    sectionId: section.id,
    courseId: section.courseId,
    direction: "in",
    kind: "direct",
    teacherId: section.teacherId,
    studentIds: [studentId],
    senderUserId,
    senderName: student.name,
    title,
    body: text,
    parentId: null,
    createdAt: now.toISOString(),
    readByTeacherAt: null,
  };
  return appendMessage(draft, message);
}

export function markRepliesRead(draft: EduMasterDatabase, teacherId: ID, ids: readonly string[] | "all", now: Date = new Date()): number {
  let changed = 0;
  for (const item of draft.messages) {
    if (item.teacherId !== teacherId || item.direction !== "in" || item.readByTeacherAt !== null) continue;
    if (ids === "all" || ids.includes(item.id)) {
      item.readByTeacherAt = now.toISOString();
      changed += 1;
    }
  }
  return changed;
}

/**
 * إخفاء وارد المدرس من «مركز الإشعارات» (الحذف الذي يراه المدرس). `ids`: معرّفات محددة أو "all".
 * يطال وارد هذا المدرس وحده (direction=in)، ويملأ `archived` بمعرّفات ما أُخفي ليُؤرشَف قبل الحفظ. الرسالة نفسها تبقى
 * في السجل المختوم (سجل الرسائل وعند الطالب). تُعاد عدد ما أُخفي فعلاً.
 */
export function clearTeacherNotifications(draft: EduMasterDatabase, teacherId: ID, ids: readonly string[] | "all", archived: Set<string>, now: Date = new Date()): number {
  let changed = 0;
  for (const item of draft.messages) {
    if (item.teacherId !== teacherId || item.direction !== "in" || item.teacherClearedAt) continue;
    if (ids === "all" || ids.includes(item.id)) {
      item.teacherClearedAt = now.toISOString();
      archived.add(item.id);
      changed += 1;
    }
  }
  return changed;
}

/* ───────── عروض الواجهة ───────── */

export interface ReplyView {
  id: ID;
  studentId: ID;
  studentName: string;
  text: string;
  createdAt: string;
  read: boolean;
}

/** رسالة واردة من طالب (مبادَرة أو رد) كما يراها المدرس. */
export interface InboxItem {
  id: ID;
  sectionId: ID;
  sectionName: string;
  courseCode: string;
  studentId: ID;
  studentName: string;
  studentAvatarUrl: string | null;
  title: string;
  text: string;
  createdAt: string;
  read: boolean;
  /** رد على رسالة من المدرس (وإلا فمبادَرة من الطالب). */
  isReply: boolean;
}

export interface MessageLogItem {
  id: ID;
  sectionId: ID;
  sectionName: string;
  courseCode: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: string;
  recipientCount: number;
  /** أسماء أول 6 مستلمين للعرض. */
  recipientNames: string[];
  readCount: number;
  replies: ReplyView[];
}

export function buildMessageLog(db: EduMasterDatabase, teacherId: ID | null, sectionId?: string | null): { items: MessageLogItem[]; inbox: InboxItem[]; unreadReplies: number } {
  const mine = db.messages.filter((item) => (teacherId === null || item.teacherId === teacherId) && (!sectionId || item.sectionId === sectionId));
  const replies = mine.filter((item) => item.direction === "in");
  const readByMessage = new Map<string, number>();
  for (const note of db.notifications) {
    if (note.messageId && note.readAt !== null) readByMessage.set(note.messageId, (readByMessage.get(note.messageId) ?? 0) + 1);
  }
  const items = mine
    /* «سجل الرسائل» مراسلات المدرس فقط (kind=message)؛ الإشعارات التلقائية (مادة، كويز، غياب…) ليست هنا. */
    .filter((item) => item.direction === "out" && item.kind === "message")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((item): MessageLogItem => {
      const section = db.sections.find((s) => s.id === item.sectionId);
      const course = db.courses.find((c) => c.id === item.courseId);
      return {
        id: item.id,
        sectionId: item.sectionId,
        sectionName: section?.name?.trim() || section?.code || "",
        courseCode: section?.courseCode?.trim() || course?.code || "",
        kind: item.kind as NotificationKind,
        title: item.title,
        body: item.body,
        createdAt: item.createdAt,
        recipientCount: item.studentIds.length,
        recipientNames: item.studentIds
          .slice(0, 6)
          .map((id) => db.students.find((student) => student.id === id)?.name ?? "")
          .filter(Boolean),
        readCount: readByMessage.get(item.id) ?? 0,
        replies: replies
          .filter((reply) => reply.parentId === item.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .map((reply) => ({ id: reply.id, studentId: reply.studentIds[0] ?? "", studentName: reply.senderName, text: reply.body, createdAt: reply.createdAt, read: reply.readByTeacherAt !== null })),
      };
    });
  const inbox = replies
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((item): InboxItem => {
      const section = db.sections.find((s) => s.id === item.sectionId);
      const course = db.courses.find((c) => c.id === item.courseId);
      const studentId = item.studentIds[0] ?? "";
      const user = db.users.find((u) => u.studentId === studentId);
      return {
        id: item.id,
        sectionId: item.sectionId,
        sectionName: section?.name?.trim() || section?.code || "",
        courseCode: section?.courseCode?.trim() || course?.code || "",
        studentId,
        studentName: item.senderName,
        studentAvatarUrl: user ? avatarUrlFor(user) : null,
        title: item.title,
        text: item.body,
        createdAt: item.createdAt,
        read: item.readByTeacherAt !== null,
        isReply: item.parentId !== null,
      };
    });
  return { items, inbox, unreadReplies: replies.filter((reply) => reply.readByTeacherAt === null).length };
}

/** ردود الطالب نفسه (ليراها في سلسلة الرسائل). */
export function studentReplies(db: EduMasterDatabase, studentId: ID): Array<{ id: ID; parentId: ID; text: string; createdAt: string }> {
  return db.messages
    .filter((item) => item.direction === "in" && item.studentIds[0] === studentId && item.parentId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((item) => ({ id: item.id, parentId: item.parentId as string, text: item.body, createdAt: item.createdAt }));
}

/** ما أرسله الطالب نفسه إلى مدرسيه مبادَرةً (يراه هو وحده ومدرس المجموعة). */
export function studentSent(db: EduMasterDatabase, studentId: ID): Array<{ id: ID; sectionId: ID; sectionName: string; title: string; text: string; createdAt: string }> {
  return db.messages
    .filter((item) => item.direction === "in" && item.studentIds[0] === studentId && item.parentId === null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((item) => {
      const section = db.sections.find((s) => s.id === item.sectionId);
      return { id: item.id, sectionId: item.sectionId, sectionName: section?.name?.trim() || section?.code || "", title: item.title, text: item.body, createdAt: item.createdAt };
    });
}

