/**
 * إعادة التحقق المغلقة (Closed-Loop Verification) وقياس الأثر قبل/بعد — المرحلة 3.
 *
 * بعد إتمام الطالب الخطوات العلاجية تُعاد الأبعاد الضعيفة فقط بأسئلة جديدة لم يُسأل عنها
 * سابقاً، من بنك المدرس المعتمد، بنفس مخرج التعلم (CLO) ونفس مستوى بلوم لسؤال البُعد الأصلي.
 * إن لم يوجد سؤال معتمد غير مستخدم لبُعد ما، تُنشأ مسودة صيغة جديدة بحالة «بانتظار الاعتماد»
 * ليراجعها المدرس (لا يُعرض على الطالب أي سؤال غير معتمد).
 *
 * قاعدة النجاح: كل بُعد أُعيد اختباره ≥ 60 ومتوسطها ≥ 80. عند النجاح تحلّ الفجوة ويُحدَّث الإتقان
 * بدرجات التحقق الجديدة؛ وعند عدم النجاح لا تنخفض درجات الإتقان المسجَّلة (يُحتفظ بالأفضل).
 */

import {
  type AnswerEvaluation,
  type Concept,
  type ConceptAttempt,
  type EduMasterDatabase,
  type GapDiagnosis,
  type GapType,
  type ID,
  type Percent,
  type Question,
  type QuestionKind,
  type RemedialPlan,
  type VerificationDimension,
  type VerificationResult,
} from "@/types/edumaster";
import { conceptInScope, OUT_OF_SCOPE_MESSAGE } from "@/lib/aiScope";
import { DIMENSION_WEAK_THRESHOLD, MASTERY_THRESHOLD, classifyMastery } from "@/lib/diagnosis";
import { GAP_TYPE_INFO } from "@/lib/labels";
import { ApiError } from "@/lib/mutate";
import {
  findConcept,
  findMastery,
  findStudent,
  latestAttempt,
  newId,
  recordAttempt,
  upsertMastery,
} from "@/lib/nour";
import { average, roundTo } from "@/lib/random";
import { KIND_BLOOM, VARIANT_COUNT, draftContextFor, draftQuestion, materializeQuestion } from "@/lib/questionDrafts";

export const VERIFICATION_PASS_MEAN: Percent = MASTERY_THRESHOLD;
export const VERIFICATION_DIMENSION_MIN: Percent = DIMENSION_WEAK_THRESHOLD;

export interface VerificationItem {
  gap: GapType;
  kind: QuestionKind;
  question: Question;
  /** درجة البُعد الأخيرة قبل الخطة (null إن لم تُقَس). */
  before: Percent | null;
}

export interface VerificationSelection {
  items: VerificationItem[];
  /** أنواع لا يوجد لها سؤال معتمد غير مستخدم. */
  missingKinds: QuestionKind[];
}

/** الأبعاد المراد إعادة اختبارها: الفجوة الرئيسة والثانوية بلا تكرار. */
export function dimensionsOf(diagnosis: GapDiagnosis): Array<{ gap: GapType; kind: QuestionKind }> {
  const gaps: GapType[] = [diagnosis.primaryGap, ...diagnosis.secondaryGaps.filter((gap) => gap !== diagnosis.primaryGap)];
  return gaps.map((gap) => ({ gap, kind: GAP_TYPE_INFO[gap].measuredBy }));
}

function attemptedQuestionIds(db: EduMasterDatabase, studentId: ID): Set<ID> {
  const ids = new Set<ID>();
  for (const attempt of db.attempts) if (attempt.studentId === studentId) ids.add(attempt.questionId);
  return ids;
}

/** يختار سؤال تحقق واحداً لكل بُعد ضعيف (حتمياً بترتيب المعرّف حتى يتفق البدء والتسليم). */
export function selectVerificationQuestions(
  db: EduMasterDatabase,
  plan: RemedialPlan,
  diagnosis: GapDiagnosis,
): VerificationSelection {
  const concept = findConcept(db, plan.conceptId);
  const used = attemptedQuestionIds(db, plan.studentId);
  const items: VerificationItem[] = [];
  const missingKinds: QuestionKind[] = [];

  for (const { gap, kind } of dimensionsOf(diagnosis)) {
    const previous = latestAttempt(db, plan.studentId, concept.id, kind);
    const baseline = previous ? db.questions.find((question) => question.id === previous.questionId) : undefined;
    const cloId = baseline?.cloId ?? concept.cloIds[0];
    const bloom = baseline?.bloomLevel ?? KIND_BLOOM[kind];

    const candidate = db.questions
      .filter(
        (question) =>
          question.conceptId === concept.id &&
          question.kind === kind &&
          question.approved &&
          question.published &&
          question.cloId === cloId &&
          question.bloomLevel === bloom &&
          !used.has(question.id),
      )
      .sort((a, b) => a.id.localeCompare(b.id))[0];

    if (!candidate) {
      missingKinds.push(kind);
      continue;
    }
    const score = db.mastery.find((record) => record.id === `${plan.studentId}:${concept.id}`)?.kindScores[kind];
    items.push({ gap, kind, question: candidate, before: typeof score === "number" ? score : null });
  }
  return { items, missingKinds };
}

/**
 * ينشئ مسودات صيغ جديدة بانتظار اعتماد المدرس للأنواع الناقصة.
 * يعيد الأنواع التي أُنشئت لها مسودة جديدة (لا يكرر ما هو بانتظار المراجعة أصلاً).
 */
export function draftPendingVariants(
  draft: EduMasterDatabase,
  concept: Concept,
  kinds: readonly QuestionKind[],
  now: Date,
): QuestionKind[] {
  if (!conceptInScope(draft, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  const pool = draft.concepts.filter((item) => item.courseId === concept.courseId);
  const created: QuestionKind[] = [];

  for (const kind of kinds) {
    const sameKind = draft.questions.filter((question) => question.conceptId === concept.id && question.kind === kind);
    if (sameKind.some((question) => question.reviewStatus === "pending")) continue;
    const texts = new Set(sameKind.map((question) => question.text));
    const usedIds = new Set(draft.questions.map((question) => question.id));

    for (let attempt = 0; attempt < VARIANT_COUNT + 1; attempt++) {
      const variant = (sameKind.length + attempt) % VARIANT_COUNT;
      const proposal = draftQuestion(kind, concept, draftContextFor(concept, pool, variant));
      if (texts.has(proposal.text)) continue;
      let n = sameKind.length + 1;
      while (usedIds.has(`${concept.id}-q-${kind}-${n}`)) n += 1;
      draft.questions.push(
        materializeQuestion({
          id: `${concept.id}-q-${kind}-${n}`,
          concept,
          draft: proposal,
          generatedBy: "ai",
          createdAt: now.toISOString(),
        }),
      );
      created.push(kind);
      break;
    }
  }
  return created;
}

export interface VerificationAnswer {
  questionId: ID;
  answer: string;
  evaluation: AnswerEvaluation;
  durationSec: number;
}

/** يتحقق من أن الخطة جاهزة للتحقق ويعيد التشخيص. */
export function requireReadyPlan(db: EduMasterDatabase, studentId: ID, planId: unknown): { plan: RemedialPlan; diagnosis: GapDiagnosis } {
  const student = findStudent(db, studentId);
  const plan = typeof planId === "string" ? db.remedialPlans.find((item) => item.id === planId) : undefined;
  if (!plan) throw new ApiError("الخطة غير موجودة", 404);
  if (plan.studentId !== student.id) throw new ApiError("هذه الخطة تخص طالباً آخر", 403);
  if (plan.status !== "completed") {
    throw new ApiError(
      plan.status === "verified" || plan.status === "verification_failed"
        ? "تم التحقق من هذه الخطة سابقاً."
        : "أكمل كل الخطوات العلاجية أولاً قبل إعادة التحقق.",
      409,
    );
  }
  const diagnosis = db.diagnoses.find((item) => item.id === plan.diagnosisId);
  if (!diagnosis) throw new ApiError("تشخيص الخطة غير موجود", 409);
  const concept = findConcept(db, plan.conceptId);
  if (!conceptInScope(db, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  return { plan, diagnosis };
}

/** يطبّق نتيجة إعادة التحقق: محاولات، إتقان، نتيجة قبل/بعد، حالة الخطة والتشخيص. */
export function applyVerification(
  draft: EduMasterDatabase,
  studentId: ID,
  planId: ID,
  answers: readonly VerificationAnswer[],
  now: Date,
): VerificationResult {
  const { plan, diagnosis } = requireReadyPlan(draft, studentId, planId);
  const student = findStudent(draft, studentId);
  const concept = findConcept(draft, plan.conceptId);
  const selection = selectVerificationQuestions(draft, plan, diagnosis);
  if (selection.missingKinds.length > 0 || selection.items.length === 0) {
    throw new ApiError("تغيّر بنك أسئلة التحقق؛ أعد فتح الاختبار.", 409);
  }
  const submitted = new Map(answers.map((item) => [item.questionId, item]));
  if (submitted.size !== answers.length || selection.items.some((item) => !submitted.has(item.question.id)) || submitted.size !== selection.items.length) {
    throw new ApiError("يجب الإجابة عن كل أسئلة التحقق المعروضة فقط، مرة واحدة لكل سؤال.", 400);
  }

  const record = findMastery(draft, student.id, concept.id);
  if (!record) throw new ApiError("لا يوجد سجل إتقان لهذا المفهوم", 409);
  const beforeScore = record.lastScore;
  const beforeAt = record.updatedAt;
  const beforeAttemptIds = selection.items
    .map((item) => latestAttempt(draft, student.id, concept.id, item.kind)?.id)
    .filter((id): id is ID => typeof id === "string");

  const retestScores = selection.items.map((item) => (submitted.get(item.question.id) as VerificationAnswer).evaluation.score);
  const retestMean = roundTo(average(retestScores), 0);
  const gapResolved = retestScores.every((score) => score >= VERIFICATION_DIMENSION_MIN);
  const passed = gapResolved && retestMean >= VERIFICATION_PASS_MEAN;

  const attempts: ConceptAttempt[] = [];
  const dimensions: VerificationDimension[] = [];
  for (const item of selection.items) {
    const answer = submitted.get(item.question.id) as VerificationAnswer;
    attempts.push(
      recordAttempt(draft, {
        sessionId: null,
        student,
        sectionId: plan.sectionId,
        concept,
        question: item.question,
        phase: "verification",
        answerText: answer.answer,
        evaluation: answer.evaluation,
        durationSec: answer.durationSec,
        now,
      }),
    );
    upsertMastery(draft, {
      student,
      concept,
      kind: item.kind,
      score: answer.evaluation.score,
      now,
      keepBest: !passed,
    });
    dimensions.push({
      gap: item.gap,
      kind: item.kind,
      questionId: item.question.id,
      before: item.before,
      after: answer.evaluation.score,
      feedback: answer.evaluation.feedback,
    });
  }

  const afterRecord = findMastery(draft, student.id, concept.id) ?? record;
  const afterScore = afterRecord.lastScore;
  const result: VerificationResult = {
    id: newId("ver"),
    planId: plan.id,
    studentId: student.id,
    conceptId: concept.id,
    before: {
      score: beforeScore,
      status: classifyMastery(beforeScore),
      takenAt: beforeAt,
      attemptIds: beforeAttemptIds,
    },
    after: {
      score: afterScore,
      status: classifyMastery(afterScore),
      takenAt: now.toISOString(),
      attemptIds: attempts.map((attempt) => attempt.id),
    },
    delta: afterScore - beforeScore,
    improved: afterScore > beforeScore,
    passed,
    gapResolved,
    verifiedAt: now.toISOString(),
    dimensions,
  };
  draft.verifications.push(result);
  plan.verificationId = result.id;
  plan.status = passed ? "verified" : "verification_failed";
  diagnosis.resolved = passed;
  return result;
}
