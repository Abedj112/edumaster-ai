/**
 * الرسائل السرية «اسأل بسرية»: الطالب يكتب إلى رئيس القسم وحده؛ المدرس العادي وضمان الجودة والزملاء لا يرونها (403).
 *
 * ضمان إخفاء الهوية بالتصميم (isAnonymous = true):
 *  - السجل المخزَّن لا يحمل studentId ولا الاسم ولا الرقم الجامعي (كلها null)، ولا عنوان IP ولا وكيل المتصفح.
 *  - وقت الإنشاء يُقرَّب إلى الساعة حتى لا يُربط بسجل دخول الطالب.
 *  - حدّ المعدل في الذاكرة فقط بمفتاح الحساب، فلا يُكتب في القاعدة.
 *  - يتابع الطالب الرد بـ«إيصال» عشوائي يُعرض له مرة واحدة؛ يُخزَّن منه بصمة HMAC فقط (لا يُستنتج منها الطالب).
 * غير المجهولة تحمل اسم الطالب ورقمه ليراها رئيس القسم.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { deriveSecret } from "@/lib/auth";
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

/** بصمة الإيصال: HMAC بمفتاح مشتق من سر الخادم (لا تُعكس إلى الإيصال ولا تدل على الطالب). */
export function ticketHash(ticket: string): string {
  return createHmac("sha256", deriveSecret("confidential-ticket")).update(ticket.trim().toUpperCase()).digest("base64url");
}

function newTicket(): string {
  return `${TICKET_PREFIX}${randomBytes(9).toString("base64url").toUpperCase().replace(/[-_]/g, "X")}`;
}

/** يقرّب الزمن إلى بداية الساعة (للمجهولة فقط). */
function hourFloor(date: Date): string {
  const copy = new Date(date.getTime());
  copy.setUTCMinutes(0, 0, 0);
  return copy.toISOString();
}

export interface SendResult {
  message: ConfidentialMessage;
  /** يُعاد للمرسِل مرة واحدة فقط للمجهولة؛ لا يُخزَّن بنصه. */
  ticket: string | null;
}

export function sendConfidential(
  draft: EduMasterDatabase,
  student: Pick<UserAccount, "id" | "studentId" | "displayName" | "studentNumber">,
  input: { subject: unknown; text: unknown; anonymous: boolean },
  now: Date = new Date(),
): SendResult {
  const subject = cleanSubject(input.subject);
  const text = cleanBody(input.text);
  const stamp = input.anonymous ? hourFloor(now) : now.toISOString();
  let ticket: string | null = null;
  let hash: string | null = null;
  if (input.anonymous) {
    ticket = newTicket();
    hash = ticketHash(ticket);
  }
  const record = student.studentId ? draft.students.find((item) => item.id === student.studentId) : undefined;
  const message: ConfidentialMessage = {
    id: `cfm-${randomBytes(6).toString("hex")}`,
    isAnonymous: input.anonymous,
    studentId: input.anonymous ? null : student.studentId,
    studentName: input.anonymous ? null : record?.name ?? student.displayName,
    studentNumber: input.anonymous ? null : record?.studentNumber || student.studentNumber || null,
    ticketHash: hash,
    subject,
    text,
    status: "new",
    replies: [],
    createdAt: stamp,
    updatedAt: stamp,
  };
  draft.confidentialMessages.push(message);
  return { message, ticket };
}

/** ما يراه رئيس القسم. */
export interface ConfidentialDeskView {
  id: ID;
  isAnonymous: boolean;
  senderLabel: string;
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
    isAnonymous: message.isAnonymous,
    senderLabel: message.isAnonymous ? "طالب مجهول" : message.studentName ?? "طالب",
    studentNumber: message.isAnonymous ? null : message.studentNumber,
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
  isAnonymous: boolean;
  subject: string;
  text: string;
  status: ConfidentialStatus;
  replies: ConfidentialReply[];
  createdAt: string;
}

export function toStudentView(message: ConfidentialMessage): ConfidentialStudentView {
  return { id: message.id, isAnonymous: message.isAnonymous, subject: message.subject, text: message.text, status: message.status, replies: message.replies, createdAt: message.createdAt };
}

/** رسائل الطالب غير المجهولة فقط (المجهولة لا تُربط بحسابه أبداً). */
export function messagesOfStudent(db: Pick<EduMasterDatabase, "confidentialMessages">, studentId: ID): ConfidentialMessage[] {
  return db.confidentialMessages.filter((item) => !item.isAnonymous && item.studentId === studentId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** يجد رسالة مجهولة بإيصالها (مقارنة ثابتة الزمن على البصمات). */
export function findByTicket(db: Pick<EduMasterDatabase, "confidentialMessages">, ticket: string): ConfidentialMessage | null {
  const wanted = Buffer.from(ticketHash(ticket), "utf8");
  let found: ConfidentialMessage | null = null;
  for (const item of db.confidentialMessages) {
    if (!item.ticketHash) continue;
    const have = Buffer.from(item.ticketHash, "utf8");
    if (have.length === wanted.length && timingSafeEqual(have, wanted)) found = item;
  }
  return found;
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

export { confidentialProblems };
