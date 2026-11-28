/**
 * الأسئلة المجهولة أثناء المحاضرة: الطالب يرسل سؤالاً دون أن يظهر اسمه للمدرس أو لزملائه.
 *
 * ضمان إخفاء الهوية بالتصميم: السجل المخزَّن لا يحمل أي معرّف للطالب إطلاقاً (لا studentId ولا authorId)،
 * وحدّ المعدل في الذاكرة فقط (لا يُحفظ في القاعدة). فحص السلامة يرفض أي سجل يحمل حقلاً يدل على الكاتب.
 * الأسئلة تصل إلى مدرس المجموعة وحده (لا خلاصة للزملاء)، والمدرس يغيّر حالتها أو يحذفها نهائياً (سؤالاً أو كل أسئلة مجموعة) وتُؤرشَف نسخة قبل الحذف.
 */

import { randomBytes } from "node:crypto";

import { appendAnon } from "@/lib/messageSeal";
import { assertWritableSection } from "@/lib/groupState";
import { ApiError } from "@/lib/mutate";
import type { AnonQuestion, AnonQuestionStatus, EduMasterDatabase, ID, Section } from "@/types/edumaster";
import { ANON_QUESTION_STATUSES } from "@/types/edumaster";

export const ANON_TEXT_MAX = 400;
export const ANON_TEXT_MIN = 3;

/** عرض السؤال للمدرس فقط: لا شيء فيه عن الكاتب. الأسئلة لا تصل إلى أي طالب إطلاقاً. */
export interface AnonQuestionView {
  id: ID;
  sectionId: ID;
  text: string;
  status: AnonQuestionStatus;
  createdAt: string;
  handledAt: string | null;
}

export function toAnonView(question: AnonQuestion): AnonQuestionView {
  return { id: question.id, sectionId: question.sectionId, text: question.text, status: question.status, createdAt: question.createdAt, handledAt: question.handledAt };
}

export function cleanAnonText(value: unknown): string {
  if (typeof value !== "string") throw new ApiError("اكتب سؤالك", 400);
  const text = value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  if (text.length < ANON_TEXT_MIN) throw new ApiError("السؤال قصير جداً", 400);
  if (text.length > ANON_TEXT_MAX) throw new ApiError(`السؤال طويل: ${ANON_TEXT_MAX} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError("السؤال يحوي رموزاً غير مسموحة", 400);
  return text;
}

/** يضيف سؤالاً مجهولاً لمجموعة الطالب. يتحقق من العضوية فقط ثم يُسقط هوية الطالب تماماً. */
export function submitAnonQuestion(draft: EduMasterDatabase, studentId: ID, sectionId: unknown, rawText: unknown, now: Date = new Date()): AnonQuestion {
  const section = typeof sectionId === "string" ? draft.sections.find((item) => item.id === sectionId) : undefined;
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  if (!section.studentIds.includes(studentId)) throw new ApiError("لست عضواً في هذه المجموعة", 403, { code: "not_in_group" });
  assertWritableSection(section);
  const text = cleanAnonText(rawText);
  const question: AnonQuestion = {
    id: `anq-${randomBytes(6).toString("hex")}`,
    sectionId: section.id,
    text,
    status: "new",
    createdAt: now.toISOString(),
    handledAt: null,
  };
  appendAnon(draft, question);
  return question;
}

export function ownedAnonSection(draft: Pick<EduMasterDatabase, "sections">, sectionId: unknown, teacherId: ID): Section {
  const section = typeof sectionId === "string" ? draft.sections.find((item) => item.id === sectionId) : undefined;
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  if (section.teacherId !== teacherId) throw new ApiError("هذه المجموعة ليست مجموعتك", 403, { code: "not_your_group" });
  return section;
}

/**
 * حذف نهائي لسؤال واحد من أسئلة مجموعة يملكها المدرس. يملأ `removable` بالمعرّف المصرَّح بحذفه؛ تُؤرشَف نسخة قبل الحذف
 * في طبقة التخزين (بلا أي هوية لكاتب السؤال أصلاً).
 */
export function deleteAnonQuestion(draft: EduMasterDatabase, id: string, teacherId: ID, removable: Set<string>): number {
  const question = draft.anonQuestions.find((item) => item.id === id);
  if (!question) throw new ApiError("السؤال غير موجود", 404);
  ownedAnonSection(draft, question.sectionId, teacherId);
  removable.add(question.id);
  draft.anonQuestions = draft.anonQuestions.filter((item) => item.id !== question.id);
  return 1;
}

/** حذف نهائي لكل أسئلة مجموعة واحدة يملكها المدرس (كل الحالات). يعيد عدد المحذوف (0 إن لم يوجد شيء). */
export function deleteAnonQuestionsOfSection(draft: EduMasterDatabase, sectionId: unknown, teacherId: ID, removable: Set<string>): number {
  const section = ownedAnonSection(draft, sectionId, teacherId);
  const doomed = draft.anonQuestions.filter((item) => item.sectionId === section.id);
  for (const item of doomed) removable.add(item.id);
  draft.anonQuestions = draft.anonQuestions.filter((item) => item.sectionId !== section.id);
  return doomed.length;
}

export function setAnonStatus(draft: EduMasterDatabase, id: string, status: unknown, teacherId: ID, now: Date = new Date()): AnonQuestion {
  if (typeof status !== "string" || !(ANON_QUESTION_STATUSES as readonly string[]).includes(status)) {
    throw new ApiError(`الحالة غير صالحة (${ANON_QUESTION_STATUSES.join("|")})`, 400);
  }
  const question = draft.anonQuestions.find((item) => item.id === id);
  if (!question) throw new ApiError("السؤال غير موجود", 404);
  ownedAnonSection(draft, question.sectionId, teacherId);
  question.status = status as AnonQuestionStatus;
  question.handledAt = status === "new" ? null : now.toISOString();
  return question;
}

