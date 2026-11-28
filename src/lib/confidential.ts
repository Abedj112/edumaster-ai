/**
 * الرسائل الخاصة «اسأل بسرية»: الطالب يكتب إلى رئيس القسم وحده؛ المدرس العادي وضمان الجودة والزملاء لا يرونها (403).
 *
 * الرسالة معرَّفة بالاسم دائماً (لا إرسال مجهول): تُخزَّن بمعرّف الطالب واسمه ورقمه الجامعي، ويظهر ذلك لرئيس القسم
 * في كل رسالة، ويجد الطالب رسائله وردودها في حسابه.
 */

import { randomBytes } from "node:crypto";

import { ApiError } from "@/lib/mutate";
import { confidentialProblems } from "@/lib/confidentialCheck";
import type { ConfidentialMessage, ConfidentialReply, ConfidentialStatus, EduMasterDatabase, ID, UserAccount } from "@/types/edumaster";

export const CONFIDENTIAL_SUBJECT_MAX = 120;
export const CONFIDENTIAL_SUBJECT_MIN = 3;
export const CONFIDENTIAL_TEXT_MAX = 4000;
export const CONFIDENTIAL_TEXT_MIN = 10;
export const CONFIDENTIAL_REPLY_MAX = 4000;
export const TICKET_PREFIX = "CF-";

function clean(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  if (text.length < min) throw new ApiError(`${label} قصير جداً`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

export function cleanSubject(value: unknown): string {
  return clean(value, "العنوان", CONFIDENTIAL_SUBJECT_MIN, CONFIDENTIAL_SUBJECT_MAX).replace(/\n/g, " ");
}

export function cleanBody(value: unknown): string {
  return clean(value, "نص الرسالة", CONFIDENTIAL_TEXT_MIN, CONFIDENTIAL_TEXT_MAX);
}

export function cleanReply(value: unknown): string {
  return clean(value, "الرد", 2, CONFIDENTIAL_REPLY_MAX);
}

export interface SendResult {
  message: ConfidentialMessage;
}

export function sendConfidential(
  draft: EduMasterDatabase,
  student: Pick<UserAccount, "id" | "studentId" | "displayName" | "studentNumber">,
  input: { subject: unknown; text: unknown },
  now: Date = new Date(),
): SendResult {
  const subject = cleanSubject(input.subject);
  const text = cleanBody(input.text);
  if (!student.studentId) throw new ApiError("الإرسال لحساب الطالب فقط", 403);
  const stamp = now.toISOString();
  const record = draft.students.find((item) => item.id === student.studentId);
  const message: ConfidentialMessage = {
    id: `cfm-${randomBytes(6).toString("hex")}`,
    studentId: student.studentId,
    studentName: record?.name ?? student.displayName,
    studentNumber: record?.studentNumber || student.studentNumber || null,
    subject,
    text,
    status: "new",
    replies: [],
    createdAt: stamp,
    updatedAt: stamp,
  };
  draft.confidentialMessages.push(message);
  return { message };
}

/** ما يراه رئيس القسم. */
export interface ConfidentialDeskView {
  id: ID;
  /** اسم الطالب دائماً (يظهر لرئيس القسم بوضوح) مع رقمه الجامعي. */
  studentName: string;
  studentNumber: string | null;
  subject: string;
  text: string;
  status: ConfidentialStatus;
  replies: ConfidentialReply[];
  createdAt: string;
  updatedAt: string;
}

export function toDeskView(message: ConfidentialMessage): ConfidentialDeskView {
  return {
    id: message.id,
    studentName: message.studentName,
    studentNumber: message.studentNumber,
    subject: message.subject,
    text: message.text,
    status: message.status,
    replies: message.replies,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
}

/** ما يراه الطالب عن رسالته (لا شيء عن رئيس القسم بالاسم). */
export interface ConfidentialStudentView {
  id: ID;
  subject: string;
  text: string;
  status: ConfidentialStatus;
  replies: ConfidentialReply[];
  createdAt: string;
}

export function toStudentView(message: ConfidentialMessage): ConfidentialStudentView {
  return { id: message.id, subject: message.subject, text: message.text, status: message.status, replies: message.replies, createdAt: message.createdAt };
}

/** رسائل الطالب نفسه (لا يرى أحد غيره رسائله). */
export function messagesOfStudent(db: Pick<EduMasterDatabase, "confidentialMessages">, studentId: ID): ConfidentialMessage[] {
  return db.confidentialMessages.filter((item) => item.studentId === studentId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function markRead(draft: EduMasterDatabase, id: string, now: Date = new Date()): ConfidentialMessage {
  const message = draft.confidentialMessages.find((item) => item.id === id);
  if (!message) throw new ApiError("الرسالة غير موجودة", 404);
  if (message.status === "new") {
    message.status = "read";
    message.updatedAt = now.toISOString();
  }
  return message;
}

export function replyTo(draft: EduMasterDatabase, id: string, text: unknown, now: Date = new Date()): ConfidentialMessage {
  const message = draft.confidentialMessages.find((item) => item.id === id);
  if (!message) throw new ApiError("الرسالة غير موجودة", 404);
  const body = cleanReply(text);
  message.replies.push({ id: `cfr-${randomBytes(6).toString("hex")}`, text: body, createdAt: now.toISOString() });
  message.status = "answered";
  message.updatedAt = now.toISOString();
  return message;
}

/** حذف نهائي لرسالة سرية واحدة (رئيس القسم). يملأ `removable` بالمعرّف المصرَّح به؛ تُؤرشَف نسخة كاملة قبل الحذف. */
export function deleteConfidential(draft: EduMasterDatabase, id: string, removable: Set<string>): number {
  const message = draft.confidentialMessages.find((item) => item.id === id);
  if (!message) throw new ApiError("الرسالة غير موجودة", 404);
  removable.add(message.id);
  draft.confidentialMessages = draft.confidentialMessages.filter((item) => item.id !== message.id);
  return 1;
}

/** حذف نهائي لكل الرسائل السرية الواردة (رئيس القسم). يعيد عدد المحذوف. */
export function deleteAllConfidential(draft: EduMasterDatabase, removable: Set<string>): number {
  const count = draft.confidentialMessages.length;
  for (const item of draft.confidentialMessages) removable.add(item.id);
  draft.confidentialMessages = [];
  return count;
}

export { confidentialProblems };
