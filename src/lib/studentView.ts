/**
 * بناة العروض (Views) لواجهة الطالب: تجمع من القاعدة ما يحتاجه الطالب فقط،
 * وتحترم قفل النطاق (محاضرات معتمدة، مفاهيم داخل النطاق، أسئلة معتمدة ومنشورة).
 * لا تُرجع أبداً الإجابات الصحيحة لأسئلة التحقق ولا نصاً خارج الصفحات المعتمدة.
 */

import {
  GAP_TYPES,
  QUESTION_KINDS,
  type Citation,
  type Concept,
  type EduMasterDatabase,
  type GapDiagnosis,
  type ID,
  type MasteryStatus,
  type NourSession,
  type Percent,
  type QuestionKind,
  type RagMeta,
  type RemedialPlan,
  type VerificationResult,
} from "@/types/edumaster";
import type {
  ConceptCard,
  CourseCard,
  DiagnosisView,
  DimensionView,
  GroundingView,
  KeyPointView,
  PlanStepView,
  PlanSummary,
  PlanView,
  SessionView,
  StageView,
  StudentOverview,
  StudentRosterItem,
  VerificationDimensionView,
  VerificationQuestionView,
  VerificationView,
} from "@/types/student";
import { approvedContextChunks, conceptInScope } from "@/lib/aiScope";
import { DIMENSION_WEAK_THRESHOLD, MASTERY_THRESHOLD } from "@/lib/diagnosis";
import { GAP_TYPE_INFO, REMEDIAL_STEP_LABELS } from "@/lib/labels";
import {
  MAX_HINTS,
  MAX_ROUNDS,
  MAX_SESSION_TURNS,
  explainGap,
  findOpenPlan,
  latestAttempt,
  liveMasteryScore,
} from "@/lib/nour";
import { lexicalEvidence } from "@/lib/ragEngine";
import { average, roundTo } from "@/lib/random";
import { isPageInRange } from "@/lib/scope";
import { truncate } from "@/lib/text";
import { selectVerificationQuestions, VERIFICATION_PASS_MEAN } from "@/lib/verification";

/* ════════════════════ الطلبة والنظرة العامة ════════════════════ */

export function buildRoster(db: EduMasterDatabase): StudentRosterItem[] {
  const items: StudentRosterItem[] = [];
  for (const section of db.sections) {
    const course = db.courses.find((item) => item.id === section.courseId);
    for (const studentId of section.studentIds) {
      const student = db.students.find((item) => item.id === studentId);
      if (!student) continue;
      items.push({
        id: student.id,
        name: student.name,
        studentNumber: student.studentNumber,
        sectionId: section.id,
        sectionCode: section.code,
        courseId: section.courseId,
        courseCode: course?.code ?? "",
      });
    }
  }
  return items;
}

function conceptPages(concept: Concept): number[] {
  return [...new Set([concept.page, ...concept.keyPoints.map((point) => point.page)])].sort((a, b) => a - b);
}

function publishedKinds(db: EduMasterDatabase, conceptId: ID): QuestionKind[] {
  const kinds = new Set<QuestionKind>();
  for (const question of db.questions) {
    if (question.conceptId === conceptId && question.approved && question.published) kinds.add(question.kind);
  }
  return QUESTION_KINDS.filter((kind) => kinds.has(kind));
}

export function buildOverview(db: EduMasterDatabase, studentId: ID): StudentOverview | null {
  const student = db.students.find((item) => item.id === studentId);
  if (!student) return null;

  const sections = db.sections.filter((section) => section.studentIds.includes(student.id));
  const courses: CourseCard[] = [];
  for (const section of sections) {
    const course = db.courses.find((item) => item.id === section.courseId);
    if (!course) continue;
    const lectures = db.lectures
      .filter((lecture) => lecture.courseId === course.id && lecture.approvedPageRange !== null)
      .sort((a, b) => a.order - b.order)
      .map((lecture) => {
        const concepts: ConceptCard[] = db.concepts
          .filter((concept) => concept.lectureId === lecture.id && conceptInScope(db, concept))
          .map((concept) => {
            const kinds = publishedKinds(db, concept.id);
            const record = db.mastery.find((item) => item.id === `${student.id}:${concept.id}`);
            const plan = findOpenPlan(db, student.id, concept.id);
            const active = db.sessions.find(
              (item) => item.studentId === student.id && item.conceptId === concept.id && item.outcome === "active",
            );
            const card: ConceptCard = {
              id: concept.id,
              title: concept.title,
              chapter: concept.chapter,
              page: concept.page,
              pages: conceptPages(concept),
              bloomLevel: concept.bloomLevel,
              difficulty: concept.difficulty,
              cloCodes: concept.cloIds
                .map((id) => course.clos.find((clo) => clo.id === id)?.code)
                .filter((code): code is string => typeof code === "string"),
              questionKinds: kinds,
              questionsReady: kinds.length > 0,
              mastery: record ? { status: record.status, score: record.lastScore, kindScores: record.kindScores } : null,
              openPlanId: plan?.id ?? null,
              openPlanStatus: plan?.status ?? null,
              activeSessionId: active?.id ?? null,
            };
            return { concept, card };
          })
          /* المفهوم داخل النطاق المعتمد يظهر دائماً؛ إن لم تُعتمد أسئلته بعد يُعرض «قيد اعتماد الأسئلة» ولا يمكن بدء جلسة عليه (questionsReady=false). */
          .sort((a, b) => a.concept.page - b.concept.page)
          .map((item) => item.card);
        return {
          id: lecture.id,
          title: lecture.title,
          chapter: lecture.chapter,
          startPage: lecture.startPage,
          endPage: lecture.endPage,
          approvedPageRange: lecture.approvedPageRange as NonNullable<typeof lecture.approvedPageRange>,
          concepts,
        };
      });
    /* كل محاضرة قُفل نطاقها (approvedPageRange) تظهر للطالب مباشرة، حتى لو كانت أسئلتها ما زالت مسودة. */
    courses.push({
      id: course.id,
      code: section.courseCode?.trim() || course.code,
      name: section.courseName?.trim() || course.name,
      color: course.color,
      sectionId: section.id,
      sectionCode: section.code,
      lectures,
    });
  }

  /* الإحصاءات تعدّ المفاهيم القابلة للقياس فقط (أسئلتها معتمدة ومنشورة)، فلا تُضخَّم بمفاهيم لم تُجهَّز بعد. */
  const allCards = courses.flatMap((course) => course.lectures.flatMap((lecture) => lecture.concepts)).filter((card) => card.questionsReady);
  const counts: Record<MasteryStatus, number> = { mastered: 0, partial: 0, gap: 0, unassessed: 0 };
  for (const card of allCards) counts[card.mastery?.status ?? "unassessed"] += 1;
  const measured = allCards.filter((card) => card.mastery !== null);

  const plans: PlanSummary[] = db.remedialPlans
    .filter((plan) => plan.studentId === student.id)
    .sort((a, b) => b.assignedAt.localeCompare(a.assignedAt))
    .map((plan) => ({
      id: plan.id,
      conceptId: plan.conceptId,
      conceptTitle: db.concepts.find((item) => item.id === plan.conceptId)?.title ?? plan.conceptId,
      gapType: plan.gapType,
      status: plan.status,
      done: plan.steps.filter((step) => step.completed).length,
      total: plan.steps.length,
      round: plan.round ?? 1,
      assignedAt: plan.assignedAt,
    }));

  return {
    student: { id: student.id, name: student.name, studentNumber: student.studentNumber },
    courses,
    plans,
    stats: {
      concepts: allCards.length,
      mastered: counts.mastered,
      partial: counts.partial,
      gap: counts.gap,
      unassessed: counts.unassessed,
      average: measured.length === 0 ? 0 : roundTo(average(measured.map((card) => card.mastery?.score ?? 0)), 0),
    },
  };
}

/* ════════════════════ التشخيص ════════════════════ */

export function buildDiagnosisView(db: EduMasterDatabase, diagnosis: GapDiagnosis): DiagnosisView {
  const concept = db.concepts.find((item) => item.id === diagnosis.conceptId);
  const lecture = concept ? db.lectures.find((item) => item.id === concept.lectureId) : undefined;
  const info = GAP_TYPE_INFO[diagnosis.primaryGap];
  const primaryKind = info.measuredBy;
  const fallback =
    diagnosis.reason === undefined && concept
      ? explainGap(db, diagnosis.primaryGap, concept, latestAttempt(db, diagnosis.studentId, concept.id, primaryKind))
      : null;

  const dimensions: DimensionView[] = GAP_TYPES.map((gap) => {
    const score = diagnosis.dimensionScores[gap];
    return {
      gap,
      label: GAP_TYPE_INFO[gap].label,
      kind: GAP_TYPE_INFO[gap].measuredBy,
      score,
      weak: score !== null && score < DIMENSION_WEAK_THRESHOLD,
    };
  });

  return {
    id: diagnosis.id,
    conceptId: diagnosis.conceptId,
    conceptTitle: concept?.title ?? diagnosis.conceptId,
    primaryGap: diagnosis.primaryGap,
    label: info.label,
    description: info.description,
    color: info.color,
    secondary: diagnosis.secondaryGaps.map((gap) => ({
      gap,
      label: GAP_TYPE_INFO[gap].label,
      score: diagnosis.dimensionScores[gap],
    })),
    dimensions,
    confidence: diagnosis.confidence,
    reason: diagnosis.reason ?? fallback?.reason ?? info.description,
    quote: diagnosis.quote !== undefined ? diagnosis.quote : (fallback?.quote ?? null),
    pages: diagnosis.pages ?? fallback?.pages ?? (concept ? [concept.page] : []),
    missingLabels: diagnosis.missingLabels ?? fallback?.missingLabels ?? [],
    lectureTitle: lecture?.title ?? "",
    resolved: diagnosis.resolved,
    diagnosedAt: diagnosis.diagnosedAt,
    evidence: diagnosis.evidence,
    ...diagnosisEvidenceView(db, diagnosis, concept),
  };
}

/** استشهادات التشخيص المخزَّنة، أو استرجاع محلي عند الطلب لتشخيصات بيانات الانطلاق. */
function diagnosisEvidenceView(
  db: EduMasterDatabase,
  diagnosis: GapDiagnosis,
  concept: Concept | undefined,
): { citations: Citation[]; rag: RagMeta | null } {
  if (diagnosis.citations && diagnosis.citations.length > 0) return { citations: diagnosis.citations, rag: diagnosis.rag ?? null };
  if (!concept || !conceptInScope(db, concept)) return { citations: [], rag: null };
  const labels = diagnosis.missingLabels ?? [];
  const points = concept.keyPoints.filter((point) => labels.includes(point.label));
  const query = [concept.title, ...(points.length > 0 ? points : concept.keyPoints.slice(0, 2)).map((point) => `${point.label} ${point.text}`)].join(" ");
  const evidence = lexicalEvidence(db, concept, query);
  return { citations: evidence.citations, rag: evidence.citations.length > 0 ? evidence.rag : null };
}

/* ════════════════════ الخطة والتحقق ════════════════════ */

export function buildVerificationView(db: EduMasterDatabase, result: VerificationResult): VerificationView {
  const concept = db.concepts.find((item) => item.id === result.conceptId);
  const dimensions: VerificationDimensionView[] = (result.dimensions ?? []).map((dimension) => ({
    gap: dimension.gap,
    label: GAP_TYPE_INFO[dimension.gap].label,
    kind: dimension.kind,
    before: dimension.before,
    after: dimension.after,
    feedback: dimension.feedback,
  }));
  return {
    id: result.id,
    planId: result.planId,
    conceptId: result.conceptId,
    conceptTitle: concept?.title ?? result.conceptId,
    before: { score: result.before.score, status: result.before.status },
    after: { score: result.after.score, status: result.after.status },
    delta: result.delta,
    improved: result.improved,
    passed: result.passed,
    gapResolved: result.gapResolved,
    retestMean: dimensions.length > 0 ? roundTo(average(dimensions.map((item) => item.after)), 0) : null,
    verifiedAt: result.verifiedAt,
    dimensions,
  };
}

export function buildPlanView(db: EduMasterDatabase, plan: RemedialPlan): PlanView {
  const concept = db.concepts.find((item) => item.id === plan.conceptId);
  const diagnosis = db.diagnoses.find((item) => item.id === plan.diagnosisId);
  const verification = plan.verificationId ? db.verifications.find((item) => item.id === plan.verificationId) : undefined;
  const done = plan.steps.filter((step) => step.completed).length;

  const steps: PlanStepView[] = plan.steps.map((step, index) => ({
    id: step.id,
    order: step.order,
    kind: step.kind,
    kindLabel: REMEDIAL_STEP_LABELS[step.kind],
    title: step.title,
    description: step.description,
    estimatedMinutes: step.estimatedMinutes,
    completed: step.completed,
    completedAt: step.completedAt,
    locked: !step.completed && index > done,
    content: step.content ?? null,
    response: step.response ?? null,
    responseScore: step.responseScore ?? null,
  }));

  let contentPending = false;
  if (plan.status === "completed" && diagnosis) {
    const selection = selectVerificationQuestions(db, plan, diagnosis);
    contentPending = selection.missingKinds.length > 0;
  }

  return {
    id: plan.id,
    conceptId: plan.conceptId,
    conceptTitle: concept?.title ?? plan.conceptId,
    gapType: plan.gapType,
    gapLabel: GAP_TYPE_INFO[plan.gapType].label,
    status: plan.status,
    round: plan.round ?? 1,
    assignedAt: plan.assignedAt,
    dueAt: plan.dueAt,
    progress: { done, total: plan.steps.length },
    steps,
    canVerify: plan.status === "completed",
    diagnosis: diagnosis ? buildDiagnosisView(db, diagnosis) : null,
    verification: verification ? buildVerificationView(db, verification) : null,
    contentPending,
  };
}

export function buildVerificationQuestions(db: EduMasterDatabase, plan: RemedialPlan, diagnosis: GapDiagnosis): VerificationQuestionView[] {
  const course = db.courses.find((item) => item.id === db.concepts.find((concept) => concept.id === plan.conceptId)?.courseId);
  const selection = selectVerificationQuestions(db, plan, diagnosis);
  return selection.items.map((item) => ({
    questionId: item.question.id,
    kind: item.kind,
    gap: item.gap,
    gapLabel: GAP_TYPE_INFO[item.gap].label,
    text: item.question.text,
    bloomLevel: item.question.bloomLevel,
    cloId: item.question.cloId,
    cloCode: course?.clos.find((clo) => clo.id === item.question.cloId)?.code ?? item.question.cloId,
    sourcePages: item.question.sourcePages,
    before: item.before,
  }));
}

/* ════════════════════ جلسة مرشد ════════════════════ */

function groundingFor(db: EduMasterDatabase, concept: Concept): GroundingView {
  const lecture = db.lectures.find((item) => item.id === concept.lectureId);
  const chunks = approvedContextChunks(db, concept).map((chunk) => ({
    page: chunk.page,
    label: truncate(chunk.text, 70),
  }));
  return {
    lectureTitle: lecture?.title ?? "",
    approvedRange: lecture?.approvedPageRange ?? null,
    pages: conceptPages(concept).filter((page) => lecture ? isPageInRange(page, lecture.approvedPageRange) : false),
    chunks,
  };
}

export function buildSessionView(db: EduMasterDatabase, session: NourSession): SessionView {
  const concept = db.concepts.find((item) => item.id === session.conceptId) as Concept;
  const stages = session.stages ?? [];
  const index = session.stageIndex ?? 0;
  const active = session.outcome === "active";

  const stageViews: StageView[] = stages.map((stage, position) => {
    const question = db.questions.find((item) => item.id === stage.questionId);
    return {
      kind: stage.kind,
      questionId: stage.questionId,
      questionText: question?.text ?? "",
      bloomLevel: question?.bloomLevel ?? "understand",
      rounds: stage.rounds,
      maxRounds: MAX_ROUNDS[stage.kind],
      score: stage.score,
      done: stage.done,
      active: active && position === index,
    };
  });

  const current = stages[index];
  const matched = new Set(current?.matchedKeyPointIds ?? session.matchedKeyPointIds);
  const missing = new Set(current?.missingKeyPointIds ?? session.missingKeyPointIds);
  const answered = (current?.rounds ?? 0) > 0;
  const keyPoints: KeyPointView[] = concept.keyPoints.map((point) => ({
    id: point.id,
    label: point.label,
    page: point.page,
    status: !answered ? "pending" : matched.has(point.id) ? "matched" : missing.has(point.id) ? "missing" : "pending",
  }));

  const perKind = { conceptual: null, linking: null, applied: null, analytical: null } as Record<QuestionKind, Percent | null>;
  for (const stage of stages) perKind[stage.kind] = stage.score;

  const diagnosis = session.diagnosisId ? db.diagnoses.find((item) => item.id === session.diagnosisId) : undefined;
  const plan = diagnosis ? db.remedialPlans.find((item) => item.diagnosisId === diagnosis.id) : undefined;

  return {
    session,
    concept: { id: concept.id, title: concept.title, chapter: concept.chapter, page: concept.page },
    outcome: session.outcome,
    active,
    stages: stageViews,
    stageIndex: index,
    keyPoints,
    grounding: groundingFor(db, concept),
    mastery: {
      previous: session.previousMastery ?? null,
      current: liveMasteryScore(session),
      target: MASTERY_THRESHOLD,
      perKind,
    },
    limits: {
      hintsLeft: Math.max(0, MAX_HINTS - session.hintsUsed),
      turnsLeft: Math.max(0, MAX_SESSION_TURNS - session.messages.filter((message) => message.from === "student").length),
    },
    diagnosis: diagnosis ? buildDiagnosisView(db, diagnosis) : null,
    plan: plan ? buildPlanView(db, plan) : null,
  };
}

export { VERIFICATION_PASS_MEAN };
