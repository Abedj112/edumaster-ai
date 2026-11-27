/**
 * دورة حياة الخطة العلاجية: إتمام الخطوات بالترتيب، تقييم استجابات الطالب محلياً،
 * التحقق من سؤال التحقق المتعدد الخيارات، وإعادة إسناد خطة جديدة بعد فشل التحقق.
 */

import {
  type Concept,
  type EduMasterDatabase,
  type ID,
  type Percent,
  type QuestionKind,
  type RemedialPlan,
  type RemedialStep,
} from "@/types/edumaster";
import { conceptInScope, OUT_OF_SCOPE_MESSAGE } from "@/lib/aiScope";
import { ApiError } from "@/lib/mutate";
import { findConcept, findOpenPlan, findStudent, newId } from "@/lib/nour";
import {
  RESPONSE_MAX_CHARS,
  RESPONSE_MIN_WORDS,
  buildRemedialPlan,
  ensurePlanContent,
  resolvePrerequisite,
} from "@/lib/remedial";
import { evaluateSemantically } from "@/lib/semantic";
import { countWords } from "@/lib/text";

export interface StepInput {
  response?: unknown;
  choice?: unknown;
}

const RESPONSE_KIND: Partial<Record<RemedialStep["kind"], QuestionKind>> = {
  linking_map: "linking",
  practice_task: "applied",
  analysis_task: "analytical",
};

export function requireOwnedPlan(db: EduMasterDatabase, studentId: unknown, planId: unknown): RemedialPlan {
  const student = findStudent(db, studentId);
  const plan = typeof planId === "string" ? db.remedialPlans.find((item) => item.id === planId) : undefined;
  if (!plan) throw new ApiError("الخطة غير موجودة", 404);
  if (plan.studentId !== student.id) throw new ApiError("هذه الخطة تخص طالباً آخر", 403);
  return plan;
}

function locateStep(plan: RemedialPlan, stepId: unknown): { step: RemedialStep; index: number } {
  const index = typeof stepId === "string" ? plan.steps.findIndex((item) => item.id === stepId) : -1;
  const step = plan.steps[index];
  if (!step) throw new ApiError("الخطوة غير موجودة", 404);
  return { step, index };
}

export interface StepPreview {
  accepted: boolean;
  /** رسالة للطالب عند الرفض (إجابة خاطئة لسؤال التحقق). */
  message: string | null;
  response: string | null;
  responseScore: Percent | null;
  responseFeedback: string | null;
}

/** يتحقق من شروط الإتمام ويقيّم الاستجابة دون كتابة. يرمي ApiError عند عدم الأهلية. */
export function previewStep(db: EduMasterDatabase, studentId: unknown, planId: unknown, stepId: unknown, input: StepInput): StepPreview {
  const plan = requireOwnedPlan(db, studentId, planId);
  if (plan.status === "completed" || plan.status === "verified" || plan.status === "verification_failed") {
    throw new ApiError("هذه الخطة منتهية الخطوات.", 409);
  }
  const { step, index } = locateStep(plan, stepId);
  if (step.completed) {
    return { accepted: true, message: null, response: step.response ?? null, responseScore: step.responseScore ?? null, responseFeedback: null };
  }
  if (plan.steps.slice(0, index).some((item) => !item.completed)) {
    throw new ApiError("أكمل الخطوات السابقة أولاً بالترتيب.", 409);
  }

  const planConcept = findConcept(db, plan.conceptId);
  const stepConcept = db.concepts.find((item) => item.id === step.conceptId) ?? planConcept;
  if (!conceptInScope(db, planConcept) || !conceptInScope(db, stepConcept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);

  if (step.kind === "check_question") {
    const choice = input.choice;
    if (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= stepConcept.checkQuestion.options.length) {
      throw new ApiError("اختر إجابة من الخيارات المعروضة", 400);
    }
    if (choice !== stepConcept.checkQuestion.answerIndex) {
      const pages = [...new Set(stepConcept.keyPoints.map((point) => point.page))].sort((a, b) => a - b);
      return {
        accepted: false,
        message: `ليست الإجابة الصحيحة. راجع الصفحة ${pages.join("، ")} من المحاضرة ثم حاول مرة أخرى.`,
        response: null,
        responseScore: null,
        responseFeedback: null,
      };
    }
    return { accepted: true, message: null, response: null, responseScore: null, responseFeedback: null };
  }

  const requires = step.content?.requiresResponse ?? RESPONSE_KIND[step.kind] !== undefined;
  if (!requires) return { accepted: true, message: null, response: null, responseScore: null, responseFeedback: null };

  const response = typeof input.response === "string" ? input.response.trim() : "";
  if (countWords(response) < RESPONSE_MIN_WORDS) {
    throw new ApiError(`اكتب استجابتك في ${RESPONSE_MIN_WORDS} كلمة على الأقل ليُقيِّمها مرشد.`, 400);
  }
  if (response.length > RESPONSE_MAX_CHARS) throw new ApiError(`الاستجابة أطول من ${RESPONSE_MAX_CHARS} حرف`, 413);

  const kind = RESPONSE_KIND[step.kind];
  const prerequisite = resolvePrerequisite(db, planConcept);
  const evaluation = evaluateSemantically({
    concept: stepConcept,
    studentTexts: [response],
    kind,
    prerequisiteTitles: prerequisite ? [prerequisite.title] : [],
  });
  return { accepted: true, message: null, response, responseScore: evaluation.score, responseFeedback: evaluation.feedback };
}

/** يعلّم الخطوة مكتملة ويحدّث حالة الخطة (assigned → in_progress → completed). */
export function applyStep(
  draft: EduMasterDatabase,
  studentId: ID,
  planId: ID,
  stepId: ID,
  preview: StepPreview,
  now: Date,
): RemedialPlan {
  const plan = requireOwnedPlan(draft, studentId, planId);
  if (plan.status === "completed" || plan.status === "verified" || plan.status === "verification_failed") {
    throw new ApiError("هذه الخطة منتهية الخطوات.", 409);
  }
  const { step, index } = locateStep(plan, stepId);
  if (step.completed) return plan;
  if (plan.steps.slice(0, index).some((item) => !item.completed)) {
    throw new ApiError("أكمل الخطوات السابقة أولاً بالترتيب.", 409);
  }
  step.completed = true;
  step.completedAt = now.toISOString();
  if (preview.response !== null) {
    step.response = preview.response;
    step.responseScore = preview.responseScore;
  }
  const done = plan.steps.filter((item) => item.completed).length;
  if (done === plan.steps.length) {
    plan.status = "completed";
    plan.completedAt = now.toISOString();
  } else {
    plan.status = "in_progress";
  }
  return plan;
}

/** يملأ محتوى الخطوات الناقص محلياً (خطط بيانات الانطلاق القديمة). */
export function fillPlanContent(draft: EduMasterDatabase, planId: ID): boolean {
  const plan = draft.remedialPlans.find((item) => item.id === planId);
  return plan ? ensurePlanContent(draft, plan) : false;
}

/** خطة جديدة لنفس التشخيص بعد فشل التحقق. */
export function retryPlan(draft: EduMasterDatabase, studentId: ID, planId: ID, now: Date): RemedialPlan {
  const failed = requireOwnedPlan(draft, studentId, planId);
  if (failed.status !== "verification_failed") throw new ApiError("لا يُعاد إسناد خطة إلا بعد فشل التحقق.", 409);
  if (findOpenPlan(draft, failed.studentId, failed.conceptId)) throw new ApiError("لديك خطة علاجية مفتوحة بالفعل.", 409);
  const diagnosis = draft.diagnoses.find((item) => item.id === failed.diagnosisId);
  if (!diagnosis) throw new ApiError("تشخيص الخطة غير موجود", 409);
  const concept: Concept = findConcept(draft, failed.conceptId);
  if (!conceptInScope(draft, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  const rounds = draft.remedialPlans.filter((plan) => plan.studentId === failed.studentId && plan.conceptId === failed.conceptId).length;
  const plan = buildRemedialPlan({
    id: newId("plan"),
    db: draft,
    concept,
    diagnosis,
    sectionId: failed.sectionId,
    now,
    round: rounds + 1,
  });
  draft.remedialPlans.push(plan);
  return plan;
}
