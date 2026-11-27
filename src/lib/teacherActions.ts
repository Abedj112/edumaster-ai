/**
 * عمليات المدرس على القاعدة: اعتماد نطاق الصفحات، مراجعة الأسئلة، ومزامنة النشر.
 * كلها تعمل على نسخة draft داخل guardedUpdate.
 */

import type { EduMasterDatabase, ID, Lecture, PageRange, Question } from "@/types/edumaster";
import { ApiError } from "@/lib/mutate";
import { isConceptInApprovedScope } from "@/lib/scope";
import { truncate } from "@/lib/text";

export function resolveTeacherId(draft: EduMasterDatabase, courseId: ID, requested?: unknown): ID {
  if (typeof requested === "string" && draft.teachers.some((teacher) => teacher.id === requested)) return requested;
  const section = draft.sections.find((item) => item.courseId === courseId);
  if (section && draft.teachers.some((teacher) => teacher.id === section.teacherId)) return section.teacherId;
  const fallback = draft.teachers[0];
  if (!fallback) throw new ApiError("لا يوجد مدرس في النظام لنسبة الاعتماد إليه", 409);
  return fallback.id;
}

/** نشر الأسئلة المعتمدة ضمن النطاق وإيقاف نشر ما خرج منه (لمفاهيم محاضرة واحدة). */
export function syncPublication(draft: EduMasterDatabase, lectureId: ID): { published: number; unpublished: number } {
  const conceptById = new Map(draft.concepts.filter((concept) => concept.lectureId === lectureId).map((concept) => [concept.id, concept]));
  let published = 0;
  let unpublished = 0;
  for (const question of draft.questions) {
    const concept = conceptById.get(question.conceptId);
    if (!concept) continue;
    const shouldPublish = question.approved && isConceptInApprovedScope(concept, draft.lectures);
    if (shouldPublish && !question.published) {
      question.published = true;
      published += 1;
    } else if (!shouldPublish && question.published) {
      question.published = false;
      unpublished += 1;
    }
  }
  return { published, unpublished };
}

export interface ScopeInput {
  /** null لإلغاء الاعتماد. */
  range: PageRange | null;
  teacherId?: unknown;
}

export function applyScope(
  draft: EduMasterDatabase,
  lectureId: ID,
  input: ScopeInput,
  now: Date,
): { lecture: Lecture; published: number; unpublished: number } {
  const lecture = draft.lectures.find((item) => item.id === lectureId);
  if (!lecture) throw new ApiError("المحاضرة غير موجودة", 404);

  if (input.range === null) {
    lecture.approvedPageRange = null;
    lecture.approvedBy = null;
    lecture.approvedAt = null;
  } else {
    const { from, to } = input.range;
    if (!Number.isInteger(from) || !Number.isInteger(to)) throw new ApiError("حدّا النطاق يجب أن يكونا رقمين صحيحين", 400);
    if (from > to) throw new ApiError("بداية النطاق أكبر من نهايته", 400);
    if (from < lecture.startPage || to > lecture.endPage) {
      throw new ApiError(`النطاق يجب أن يقع داخل صفحات المحاضرة (${lecture.startPage}–${lecture.endPage})`, 400);
    }
    lecture.approvedPageRange = { from, to };
    lecture.approvedBy = resolveTeacherId(draft, lecture.courseId, input.teacherId);
    lecture.approvedAt = now.toISOString();
  }

  const sync = syncPublication(draft, lectureId);
  return { lecture, ...sync };
}

export const QUESTION_ACTIONS = ["approve", "unapprove", "reject", "edit"] as const;
export type QuestionAction = (typeof QUESTION_ACTIONS)[number];

export function isQuestionAction(value: unknown): value is QuestionAction {
  return typeof value === "string" && (QUESTION_ACTIONS as readonly string[]).includes(value);
}

export interface QuestionActionInput {
  action: QuestionAction;
  text?: unknown;
  modelAnswer?: unknown;
  note?: unknown;
  teacherId?: unknown;
}

export function applyQuestionAction(
  draft: EduMasterDatabase,
  question: Question,
  input: QuestionActionInput,
  now: Date,
): void {
  const concept = draft.concepts.find((item) => item.id === question.conceptId);
  if (!concept) throw new ApiError("مفهوم السؤال غير موجود", 409);
  const nowIso = now.toISOString();

  switch (input.action) {
    case "approve": {
      question.approved = true;
      question.reviewStatus = "approved";
      question.reviewedBy = resolveTeacherId(draft, question.courseId, input.teacherId);
      question.reviewedAt = nowIso;
      question.reviewNote = typeof input.note === "string" && input.note.trim() ? truncate(input.note.trim(), 300) : null;
      question.published = isConceptInApprovedScope(concept, draft.lectures);
      return;
    }
    case "unapprove": {
      question.approved = false;
      question.reviewStatus = "pending";
      question.reviewedBy = null;
      question.reviewedAt = null;
      question.published = false;
      return;
    }
    case "reject": {
      question.approved = false;
      question.reviewStatus = "rejected";
      question.reviewedBy = resolveTeacherId(draft, question.courseId, input.teacherId);
      question.reviewedAt = nowIso;
      question.reviewNote = typeof input.note === "string" && input.note.trim() ? truncate(input.note.trim(), 300) : null;
      question.published = false;
      return;
    }
    case "edit": {
      const text = typeof input.text === "string" ? input.text.trim() : "";
      if (text.length < 12 || text.length > 600) throw new ApiError("نص السؤال يجب أن يكون بين 12 و600 حرف", 400);
      question.text = text;
      if (typeof input.modelAnswer === "string" && input.modelAnswer.trim()) {
        question.modelAnswer = truncate(input.modelAnswer.trim(), 1200);
      }
      question.generatedBy = "teacher";
      // أي تعديل يُلغي الاعتماد السابق ويستلزم مراجعة جديدة.
      question.approved = false;
      question.reviewStatus = "pending";
      question.reviewedBy = null;
      question.reviewedAt = null;
      question.reviewNote = null;
      question.published = false;
      return;
    }
  }
}
