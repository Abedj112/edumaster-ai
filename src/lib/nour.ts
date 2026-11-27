/**
 * محرك جلسات «التلميذ الافتراضي مرشد» (Teachable Agent) — المرحلة 3.
 *
 * الحوار متعدد المراحل؛ كل مرحلة سؤال معتمد منشور يقيس بُعداً واحداً من أبعاد التشخيص:
 *   conceptual → linking → applied → analytical
 * في كل مرحلة يشرح الطالب لمرشد، فيقيّم المحرك الدلالي شرحه مقابل نقاط المفهوم، ثم
 * يردّ مرشد بسؤال استقصائي يستهدف النقطة الناقصة (أو يطلب مثالاً/تعليلاً). تنتهي المرحلة
 * عند بلوغ حد الإتقان أو استنفاد الجولات، فتُسجَّل محاولة ويُحدَّث الإتقان.
 *
 * قاعدة السبب الجذري: إن ضعف الفهم المفاهيمي (<60) تنتهي الجلسة فوراً ويُشخَّص الطالب
 * (لا معنى لاختبار التطبيق والتحليل قبل فهم الفكرة).
 *
 * المرحلة 4: قاعدة «المتطلب الضعيف أولاً» (يسأل مرشد عن متطلب سابق سُجّل ضعفه قبل متابعة الفجوة)،
 * وكل رسالة من مرشد تحمل استشهادات (صفحة/فقرة/مقتطف/نسبة تطابق) مستخرجة من الصفحات المعتمدة.
 *
 * كل الدوال هنا تعدّل `draft` المُمرَّر داخل guardedUpdate؛ لا تقرأ القرص ولا تستدعي نموذجاً
 * (ردّ مرشد المصاغ بالنموذج وأدلّته المسترجعة بالتضمين تُحسب في المسار قبل التعديل وتُمرَّر في TurnExtras).
 */

import { randomUUID } from "node:crypto";

import {
  GAP_TYPES,
  QUESTION_KINDS,
  type AnswerEvaluation,
  type Citation,
  type Concept,
  type ConceptAttempt,
  type EduMasterDatabase,
  type GapDiagnosis,
  type GapType,
  type ID,
  type MasteryRecord,
  type NourMessage,
  type NourSession,
  type Percent,
  type Question,
  type QuestionKind,
  type RagMeta,
  type RemedialPlan,
  type SessionOutcome,
  type SessionStage,
  type Student,
} from "@/types/edumaster";
import { conceptInScope, OUT_OF_SCOPE_MESSAGE } from "@/lib/aiScope";
import { MAX_STUDENT_CHARS } from "@/lib/limits";
import {
  DIMENSION_WEAK_THRESHOLD,
  MASTERY_THRESHOLD,
  classifyMastery,
  diagnoseGap,
  type KindScores,
} from "@/lib/diagnosis";
import { GAP_TYPE_INFO, QUESTION_KIND_LABELS } from "@/lib/labels";
import { ApiError } from "@/lib/mutate";
import { lexicalEvidence, type Evidence } from "@/lib/ragEngine";
import { average, roundTo } from "@/lib/random";
import { buildRemedialPlan, resolvePrerequisite } from "@/lib/remedial";
import { splitSentences, truncate } from "@/lib/text";

/* ════════════════════ ثوابت ════════════════════ */

export { MAX_STUDENT_CHARS };
export const MAX_SESSION_TURNS = 24;
export const MAX_HINTS = 3;
/** ترتيب المراحل: الفهم أولاً لأنه السبب الجذري لبقية الأبعاد. */
export const STAGE_ORDER: readonly QuestionKind[] = QUESTION_KINDS;
export const MAX_ROUNDS: Record<QuestionKind, number> = {
  conceptual: 3,
  linking: 2,
  applied: 2,
  analytical: 2,
};

const STAGE_INTRO: Record<QuestionKind, string> = {
  conceptual: "لنبدأ بالأساس.",
  linking: "شكراً، بدأت أتصوّر الفكرة. لكنني لا أرى كيف ترتبط بما قبلها.",
  applied: "رائع! الآن أريد أن أرى الفكرة وهي تعمل.",
  analytical: "سؤال أخير يحيّرني: أريد أن أفهم السبب لا الوصف فقط.",
};

export function newId(prefix: string): ID {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/* ════════════════════ بحث وتحقق ════════════════════ */

export function findStudent(db: EduMasterDatabase, studentId: unknown): Student {
  const student = typeof studentId === "string" ? db.students.find((item) => item.id === studentId) : undefined;
  if (!student) throw new ApiError("الطالب غير موجود", 404);
  return student;
}

export function findConcept(db: EduMasterDatabase, conceptId: unknown): Concept {
  const concept = typeof conceptId === "string" ? db.concepts.find((item) => item.id === conceptId) : undefined;
  if (!concept) throw new ApiError("المفهوم غير موجود", 404);
  return concept;
}

/** شعبة الطالب في مساق المفهوم. */
export function findStudentSection(db: EduMasterDatabase, studentId: ID, courseId: ID): ID {
  const section = db.sections.find((item) => item.courseId === courseId && item.studentIds.includes(studentId));
  if (!section) throw new ApiError("الطالب غير مسجّل في مساق هذا المفهوم", 403);
  return section.id;
}

const OPEN_PLAN_STATUSES = new Set(["assigned", "in_progress", "completed"]);

/** الخطة العلاجية المفتوحة (لم يُتحقَّق منها بعد) لطالب ومفهوم. */
export function findOpenPlan(db: EduMasterDatabase, studentId: ID, conceptId: ID): RemedialPlan | undefined {
  return db.remedialPlans.find(
    (plan) => plan.studentId === studentId && plan.conceptId === conceptId && OPEN_PLAN_STATUSES.has(plan.status),
  );
}

/** السؤال المعتمد المنشور الأول (بترتيب المعرّف) لنوع معيّن؛ الصيغ اللاحقة محجوزة لإعادة التحقق. */
export function sessionQuestion(db: EduMasterDatabase, conceptId: ID, kind: QuestionKind): Question | undefined {
  return db.questions
    .filter((q) => q.conceptId === conceptId && q.kind === kind && q.approved && q.published)
    .sort((a, b) => a.id.localeCompare(b.id))[0];
}

export function buildStages(db: EduMasterDatabase, concept: Concept): SessionStage[] {
  const stages: SessionStage[] = [];
  for (const kind of STAGE_ORDER) {
    const question = sessionQuestion(db, concept.id, kind);
    if (!question) continue;
    stages.push({
      kind,
      questionId: question.id,
      rounds: 0,
      answers: [],
      score: null,
      done: false,
      attemptId: null,
      matchedKeyPointIds: [],
      missingKeyPointIds: [],
      hasExample: false,
      hasReasoning: false,
    });
  }
  return stages;
}

export function getSession(db: EduMasterDatabase, sessionId: unknown, studentId: ID): NourSession {
  const session = typeof sessionId === "string" ? db.sessions.find((item) => item.id === sessionId) : undefined;
  if (!session) throw new ApiError("الجلسة غير موجودة", 404);
  if (session.studentId !== studentId) throw new ApiError("هذه الجلسة تخص طالباً آخر", 403);
  return session;
}

export function currentStage(session: NourSession): SessionStage | null {
  const stages = session.stages ?? [];
  const stage = stages[session.stageIndex ?? 0];
  return stage ?? null;
}

/* ════════════════════ رسائل مرشد ════════════════════ */

function message(from: NourMessage["from"], text: string, now: Date, session: NourSession, evidence?: Evidence): NourMessage {
  return {
    id: `${session.id}-m${session.messages.length + 1}`,
    from,
    text,
    at: now.toISOString(),
    ...(evidence && evidence.citations.length > 0 ? { citations: evidence.citations, rag: evidence.rag } : {}),
  };
}

/** ما تُحضره المسارات (التضمين/النموذج) مسبقاً لرد مرشد قبل التعديل المتزامن. */
export interface TurnExtras {
  /** ردّ مرشد بصياغة النموذج (يُستبدل به نص السؤال الاستقصائي المحلي إن صلح). */
  nourReply?: string | null;
  citations?: Citation[];
  rag?: RagMeta;
}

function sanitizeReply(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < 8 || text.length > 600) return null;
  return text;
}

function labelsOf(concept: Concept, ids: readonly ID[]): string[] {
  return concept.keyPoints.filter((point) => ids.includes(point.id)).map((point) => point.label);
}

function stageQuestionMessage(concept: Concept, stage: SessionStage, question: Question | undefined, first: boolean): string {
  const prefix = first ? "مرحباً يا معلّمي! أنا مرشد، تلميذك الافتراضي. سأسألك وأنت علّمني.\n" : "";
  if (stage.kind === "conceptual" && first) return `${prefix}${concept.studentQuestion}`;
  const body = question?.text ?? concept.studentQuestion;
  return `${prefix}${STAGE_INTRO[stage.kind]}\n${body}`;
}

interface ProbeInput {
  concept: Concept;
  stage: SessionStage;
  evaluation: AnswerEvaluation;
  prerequisiteTitles: readonly string[];
}

interface ProbeText {
  text: string;
  /** ما يدور حوله السؤال (لاسترجاع الاستشهادات). */
  focus: string;
}

/** سؤال مرشد الاستقصائي: يستهدف أهم نقص (مثال/تعليل/متطلب/نقطة ناقصة). */
function composeProbe(input: ProbeInput): ProbeText {
  const { concept, stage, evaluation, prerequisiteTitles } = input;
  const matched = labelsOf(concept, evaluation.matchedKeyPointIds);
  const candidates = [
    ...concept.keyPoints.filter((point) => evaluation.missingKeyPointIds.includes(point.id)),
    ...concept.keyPoints.filter((point) => evaluation.partialKeyPointIds.includes(point.id)),
  ];
  // نتنقّل بين النقاط الناقصة من جولة لأخرى كي لا يكرّر مرشد السؤال نفسه.
  const missingPoint = candidates.length > 0 ? candidates[Math.max(0, stage.rounds - 1) % candidates.length] : undefined;
  const understood = matched.length > 0 ? `فهمت منك: ${matched.slice(0, 2).join("، ")}. ` : "";
  const pointFocus = missingPoint ? `${missingPoint.label} ${missingPoint.text}` : concept.title;

  let ask: string;
  let focus = pointFocus;
  if (stage.kind === "applied" && !evaluation.hasExample) {
    ask = "هل تعطيني مثالاً عملياً بأرقام صغيرة لأتخيّل كيف يُطبَّق؟";
    focus = `${concept.title} مثال تطبيق ${pointFocus}`;
  } else if (stage.kind === "analytical" && !evaluation.hasReasoning) {
    ask = "وما السبب؟ أخبرني لماذا تختلف النتيجة، وابدأ بـ«لأن».";
    focus = `${concept.title} سبب لأن ${pointFocus}`;
  } else if (
    stage.kind === "linking" &&
    prerequisiteTitles.length > 0 &&
    evaluation.warnings.some((warning) => warning.includes("المتطلب"))
  ) {
    ask = `وكيف يرتبط هذا بـ«${prerequisiteTitles[0]}» تحديداً؟ ماذا يختلّ لو لم أفهمه؟`;
    focus = `${concept.title} ${prerequisiteTitles[0]}`;
  } else if (evaluation.engine === "ai" && evaluation.nextProbe && stage.rounds <= 1) {
    ask = evaluation.nextProbe;
  } else if (missingPoint) {
    ask = `${missingPoint.probe} (لأنني ما زلت محتاراً في «${missingPoint.label}»، ص. ${missingPoint.page})`;
  } else if (evaluation.nextProbe) {
    ask = evaluation.nextProbe;
  } else {
    ask = "هل تعيد الشرح بكلماتك مع مثال يوضّح الفكرة؟";
  }
  return { text: `${understood}${ask}`, focus };
}

/** متطلب سابق داخل النطاق سُجّل ضعف الطالب فيه (<60) ولم يُسأل عنه في هذه الجلسة. */
function weakPrerequisite(db: EduMasterDatabase, session: NourSession, concept: Concept): Concept | null {
  const probed = new Set(session.prerequisiteProbed ?? []);
  for (const id of concept.prerequisites) {
    const candidate = db.concepts.find((item) => item.id === id);
    if (!candidate || probed.has(candidate.id) || !conceptInScope(db, candidate)) continue;
    const record = findMastery(db, session.studentId, candidate.id);
    if (record && record.lastScore < DIMENSION_WEAK_THRESHOLD) return candidate;
  }
  return null;
}

export interface ProbePlan {
  text: string;
  focus: string;
  /** المتطلب الضعيف الذي يُسأل عنه أولاً (إن وُجد). */
  prerequisite: Concept | null;
}

/**
 * تخطيط سؤال مرشد بعد جواب الطالب. قاعدة المتطلب الضعيف أولاً: إن كان للمفهوم متطلب سابق مسجَّل
 * ضعفه عند هذا الطالب يسأل مرشد عنه قبل متابعة نقاط المفهوم نفسه (مرة واحدة لكل متطلب في الجلسة).
 * دالة نقية: تُستدعى في المسار (معاينة لصياغة النموذج) وفي applyTurn بالمدخلات نفسها.
 */
export function planProbe(db: EduMasterDatabase, session: NourSession, concept: Concept, stage: SessionStage, evaluation: AnswerEvaluation): ProbePlan {
  const prerequisite = weakPrerequisite(db, session, concept);
  if (prerequisite) {
    const point = prerequisite.keyPoints[0];
    const ask = point ? `${point.probe} (ص. ${point.page})` : "هل تذكّرني به باختصار؟";
    return {
      text: `قبل أن نكمل، تذكّرتُ أن «${prerequisite.title}» أساسٌ لهذه الفكرة، وقد لاحظتُ أنه ما زال يصعب علينا. ${ask}`,
      focus: point ? `${prerequisite.title} ${point.label} ${point.text}` : prerequisite.title,
      prerequisite,
    };
  }
  const probe = composeProbe({ concept, stage, evaluation, prerequisiteTitles: draftPrerequisiteTitles(db, concept) });
  return { text: probe.text, focus: probe.focus, prerequisite: null };
}

/** معاينة السؤال التالي قبل التعديل (null إذا ستنتقل المرحلة أو تنتهي بدل السؤال الاستقصائي). */
export function previewProbe(db: EduMasterDatabase, turn: TurnContext, evaluation: AnswerEvaluation): ProbePlan | null {
  const stage: SessionStage = { ...turn.stage, rounds: turn.stage.rounds + 1 };
  if (evaluation.score >= MASTERY_THRESHOLD || stage.rounds >= MAX_ROUNDS[stage.kind]) return null;
  return planProbe(db, turn.session, turn.concept, stage, evaluation);
}

function nextStageMessage(concept: Concept, db: EduMasterDatabase, stage: SessionStage, score: Percent): string {
  const question = db.questions.find((item) => item.id === stage.questionId);
  return `${score >= MASTERY_THRESHOLD ? "ممتاز، فهمت هذه الجزئية!" : "حسناً، سنكمل."}\n${stageQuestionMessage(concept, stage, question, false)}`;
}

/* ════════════════════ المحاولات والإتقان ════════════════════ */

export interface AttemptInput {
  sessionId: ID | null;
  student: Student;
  sectionId: ID;
  concept: Concept;
  question: Question;
  phase: ConceptAttempt["phase"];
  answerText: string;
  evaluation: AnswerEvaluation;
  durationSec: number;
  now: Date;
}

export function recordAttempt(draft: EduMasterDatabase, input: AttemptInput): ConceptAttempt {
  const { student, sectionId, concept, question, evaluation, now } = input;
  const attempt: ConceptAttempt = {
    id: newId("att"),
    studentId: student.id,
    sectionId,
    conceptId: concept.id,
    questionId: question.id,
    kind: question.kind,
    phase: input.phase,
    answerText: input.answerText.slice(0, 4000),
    score: evaluation.score,
    coverage: evaluation.coverage,
    matchedKeyPointIds: [...evaluation.matchedKeyPointIds],
    missingKeyPointIds: [...evaluation.missingKeyPointIds],
    hasExample: evaluation.hasExample,
    hasReasoning: evaluation.hasReasoning,
    durationSec: Math.max(1, Math.round(input.durationSec)),
    submittedAt: now.toISOString(),
    sessionId: input.sessionId,
  };
  draft.attempts.push(attempt);
  return attempt;
}

export function masteryId(studentId: ID, conceptId: ID): ID {
  return `${studentId}:${conceptId}`;
}

export function findMastery(db: EduMasterDatabase, studentId: ID, conceptId: ID): MasteryRecord | undefined {
  const id = masteryId(studentId, conceptId);
  return db.mastery.find((record) => record.id === id);
}

export interface MasteryUpdate {
  student: Student;
  concept: Concept;
  kind: QuestionKind;
  score: Percent;
  now: Date;
  /** عند true لا تنخفض درجة النوع (إعادة تحقق لم تنجح لا تُنقص الإتقان المسجَّل). */
  keepBest?: boolean;
}

/** يحدّث سجل الإتقان (ينشئه عند الغياب): درجة النوع، المتوسط العام، الحالة، عدد المحاولات. */
export function upsertMastery(draft: EduMasterDatabase, update: MasteryUpdate): MasteryRecord {
  const { student, concept, kind, score, now } = update;
  const id = masteryId(student.id, concept.id);
  let record = draft.mastery.find((item) => item.id === id);
  if (!record) {
    record = {
      id,
      studentId: student.id,
      courseId: concept.courseId,
      conceptId: concept.id,
      status: "unassessed",
      bestScore: 0,
      lastScore: 0,
      attempts: 0,
      kindScores: {},
      updatedAt: now.toISOString(),
    };
    draft.mastery.push(record);
  }
  const previous = record.kindScores[kind];
  record.kindScores[kind] = update.keepBest && typeof previous === "number" ? Math.max(previous, score) : score;
  const mean = Math.round(average(Object.values(record.kindScores) as number[]));
  record.lastScore = mean;
  record.bestScore = Math.max(record.bestScore, mean);
  record.status = classifyMastery(mean);
  record.attempts += 1;
  record.updatedAt = now.toISOString();
  return record;
}

/** آخر محاولة تقييم لطالب ومفهوم ونوع. */
export function latestAttempt(
  db: EduMasterDatabase,
  studentId: ID,
  conceptId: ID,
  kind: QuestionKind,
  phase?: ConceptAttempt["phase"],
): ConceptAttempt | undefined {
  let best: ConceptAttempt | undefined;
  for (const attempt of db.attempts) {
    if (attempt.studentId !== studentId || attempt.conceptId !== conceptId || attempt.kind !== kind) continue;
    if (phase && attempt.phase !== phase) continue;
    if (!best || attempt.submittedAt >= best.submittedAt) best = attempt;
  }
  return best;
}

/* ════════════════════ التشخيص ════════════════════ */

function pageText(pages: readonly number[]): string {
  return pages.length === 1 ? `الصفحة ${pages[0]}` : `الصفحات ${pages.join("، ")}`;
}

function quoteFrom(text: string): string | null {
  const sentences = splitSentences(text, 8);
  const pool = sentences.length > 0 ? sentences : [text];
  const best = [...pool].sort((a, b) => b.length - a.length)[0];
  if (!best || best.trim().split(/\s+/).length < 4) return null;
  return truncate(best, 140);
}

interface ReasonParts {
  reason: string;
  pages: number[];
  missingLabels: string[];
  quote: string | null;
}

/** السبب المستخلص من إجابة الطالب نفسها مع الإحالة إلى صفحات المحاضرة. */
export function explainGap(
  db: EduMasterDatabase,
  gap: GapType,
  concept: Concept,
  attempt: ConceptAttempt | undefined,
): ReasonParts {
  const matched = new Set(attempt?.matchedKeyPointIds ?? []);
  const explicitMissing = new Set(attempt?.missingKeyPointIds ?? []);
  const missingPoints = concept.keyPoints.filter((point) =>
    attempt ? explicitMissing.has(point.id) || !matched.has(point.id) : true,
  );
  const labels = missingPoints.map((point) => point.label);
  const pages = [...new Set(missingPoints.map((point) => point.page))].sort((a, b) => a - b);
  const refPages = pages.length > 0 ? pages : [concept.page];
  const lecture = db.lectures.find((item) => item.id === concept.lectureId);
  const where = `${lecture ? `«${lecture.title}» — ` : ""}${pageText(refPages)}`;
  const quote = attempt ? quoteFrom(attempt.answerText) : null;
  const shown = labels.slice(0, 3).map((label) => `«${label}»`).join("، ");
  const prerequisite = resolvePrerequisite(db, concept);

  let reason: string;
  switch (gap) {
    case "concept_misunderstanding":
      reason = shown
        ? `لم يغطِّ شرحك النقاط الأساسية: ${shown}. راجعها في ${where}.`
        : `لم يُظهر شرحك الفكرة الأساسية لـ«${concept.title}». راجع ${where}.`;
      break;
    case "weak_linking":
      reason = prerequisite
        ? `شرحك لم يربط «${concept.title}» بالمتطلب السابق «${prerequisite.title}»${shown ? ` ولم يغطِّ ${shown}` : ""}. الصلة موضّحة في ${where}.`
        : `شرحك لم يربط أجزاء «${concept.title}» ببعضها${shown ? ` (غاب ${shown})` : ""}. راجع ${where}.`;
      break;
    case "weak_application":
      reason = attempt && !attempt.hasExample
        ? `شرحت الفكرة نظرياً دون مثال عملي يطبّقها${shown ? ` ولم تتناول ${shown}` : ""}. انظر المثال في ${where}.`
        : `تطبيقك لم يغطِّ ${shown || "خطوات الفكرة العملية"}. راجع ${where}.`;
      break;
    case "analysis_difficulty":
      reason = attempt && !attempt.hasReasoning
        ? `وصفتَ النتيجة دون تعليل سبب اختلافها (لا «لأن/بسبب»)${shown ? `، وغاب ${shown}` : ""}. الأسباب مفصّلة في ${where}.`
        : `تعليلك لم يغطِّ ${shown || "أسباب الاختلاف"}. راجع ${where}.`;
      break;
  }
  return { reason, pages: refPages, missingLabels: labels, quote };
}

/** استشهادات التشخيص: مقاطع الصفحات المعتمدة التي تغطي النقاط الناقصة (أو المتطلب لفجوة الربط). */
function diagnosisEvidence(
  db: EduMasterDatabase,
  concept: Concept,
  missingLabels: readonly string[],
  gap: GapType,
): { citations: Citation[]; rag: RagMeta } | Record<string, never> {
  const prerequisite = gap === "weak_linking" ? resolvePrerequisite(db, concept) : null;
  const points = concept.keyPoints.filter((point) => missingLabels.includes(point.label));
  const query = [concept.title, prerequisite?.title ?? "", ...points.map((point) => `${point.label} ${point.text}`)].join(" ").trim();
  const evidence = lexicalEvidence(db, concept, query);
  return evidence.citations.length > 0 ? evidence : {};
}

export interface DiagnosisResult {
  diagnosis: GapDiagnosis;
  plan: RemedialPlan;
}

/** يشخّص الفجوة من درجات الأنواع ويُنشئ التشخيص والخطة العلاجية. يعيد null إن لم تُوجد فجوة. */
export function diagnoseAndPlan(
  draft: EduMasterDatabase,
  student: Student,
  sectionId: ID,
  concept: Concept,
  record: MasteryRecord,
  questionIds: Partial<Record<QuestionKind, ID>>,
  now: Date,
): DiagnosisResult | null {
  const outcome = diagnoseGap(record.kindScores as KindScores, questionIds);
  if (!outcome) return null;

  const primaryKind = GAP_TYPE_INFO[outcome.primaryGap].measuredBy;
  const attempt = latestAttempt(draft, student.id, concept.id, primaryKind);
  const parts = explainGap(draft, outcome.primaryGap, concept, attempt);

  const diagnosis: GapDiagnosis = {
    id: newId("dx"),
    studentId: student.id,
    sectionId,
    conceptId: concept.id,
    cloId: concept.cloIds[0] as ID,
    primaryGap: outcome.primaryGap,
    secondaryGaps: outcome.secondaryGaps,
    dimensionScores: outcome.dimensionScores,
    confidence: outcome.confidence,
    evidence: outcome.evidence,
    diagnosedAt: now.toISOString(),
    resolved: false,
    reason: parts.reason,
    pages: parts.pages,
    missingLabels: parts.missingLabels,
    quote: parts.quote,
    ...diagnosisEvidence(draft, concept, parts.missingLabels, outcome.primaryGap),
  };
  const previousRounds = draft.remedialPlans.filter(
    (plan) => plan.studentId === student.id && plan.conceptId === concept.id,
  ).length;
  const plan = buildRemedialPlan({
    id: newId("plan"),
    db: draft,
    concept,
    diagnosis,
    sectionId,
    now,
    round: previousRounds + 1,
  });
  draft.diagnoses.push(diagnosis);
  draft.remedialPlans.push(plan);
  return { diagnosis, plan };
}

/* ════════════════════ دورة الجلسة ════════════════════ */

export function startSession(
  draft: EduMasterDatabase,
  studentId: unknown,
  conceptId: unknown,
  now: Date,
): { session: NourSession; resumed: boolean } {
  const student = findStudent(draft, studentId);
  const concept = findConcept(draft, conceptId);
  if (!conceptInScope(draft, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  const sectionId = findStudentSection(draft, student.id, concept.courseId);

  const active = draft.sessions.find(
    (item) => item.studentId === student.id && item.conceptId === concept.id && item.outcome === "active",
  );
  if (active) return { session: active, resumed: true };

  const plan = findOpenPlan(draft, student.id, concept.id);
  if (plan) {
    throw new ApiError("لديك مساراً علاجياً مفتوحاً لهذا المفهوم؛ أكمله ثم أعد التحقق قبل جلسة جديدة.", 409, {
      planId: plan.id,
    });
  }

  const stages = buildStages(draft, concept);
  if (stages.length === 0) {
    throw new ApiError("لا توجد أسئلة معتمدة ومنشورة لهذا المفهوم بعد؛ ينتظر اعتماد المدرس.", 409);
  }

  const previous = findMastery(draft, student.id, concept.id);
  const first = stages[0] as SessionStage;
  const session: NourSession = {
    id: newId("ses"),
    studentId: student.id,
    sectionId,
    conceptId: concept.id,
    startedAt: now.toISOString(),
    endedAt: null,
    messages: [],
    explanationScore: 0,
    comprehension: 0,
    matchedKeyPointIds: [],
    missingKeyPointIds: concept.keyPoints.map((point) => point.id),
    hintsUsed: 0,
    outcome: "active",
    stages,
    stageIndex: 0,
    diagnosisId: null,
    previousMastery: previous ? previous.lastScore : null,
  };
  const firstQuestion = draft.questions.find((item) => item.id === first.questionId);
  session.messages.push(
    message(
      "nour",
      stageQuestionMessage(concept, first, firstQuestion, true),
      now,
      session,
      lexicalEvidence(draft, concept, `${concept.title} ${firstQuestion?.text ?? concept.studentQuestion}`),
    ),
  );
  session.prerequisiteProbed = [];
  draft.sessions.push(session);
  return { session, resumed: false };
}

export interface TurnContext {
  session: NourSession;
  concept: Concept;
  stage: SessionStage;
  question: Question;
  studentTexts: string[];
  prerequisiteTitles: string[];
}

/** يتحقق من صلاحية الدور ويجهّز مدخلات التقييم (قبل استدعاء النموذج). */
export function prepareTurn(db: EduMasterDatabase, studentId: unknown, sessionId: unknown, text: unknown): TurnContext {
  const student = findStudent(db, studentId);
  const session = getSession(db, sessionId, student.id);
  if (session.outcome !== "active") throw new ApiError("انتهت هذه الجلسة", 409);
  if (typeof text !== "string" || text.trim().length === 0) throw new ApiError("اكتب شرحك أولاً", 400);
  if (text.length > MAX_STUDENT_CHARS) throw new ApiError(`الرسالة أطول من ${MAX_STUDENT_CHARS} حرف`, 413);
  const turns = session.messages.filter((item) => item.from === "student").length;
  if (turns >= MAX_SESSION_TURNS) throw new ApiError("بلغت الحد الأقصى لعدد الرسائل في الجلسة؛ أنهِها لعرض النتيجة.", 409);

  const concept = findConcept(db, session.conceptId);
  if (!conceptInScope(db, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  const stage = currentStage(session);
  if (!stage) throw new ApiError("لا توجد مرحلة نشطة في الجلسة", 409);
  const question = db.questions.find((item) => item.id === stage.questionId);
  if (!question || !question.approved || !question.published) {
    throw new ApiError("سُحب اعتماد سؤال هذه المرحلة؛ أنهِ الجلسة وابدأ من جديد.", 409);
  }
  const prerequisiteTitles = concept.prerequisites
    .map((id) => db.concepts.find((item) => item.id === id))
    .filter((item): item is Concept => item !== undefined && conceptInScope(db, item))
    .map((item) => item.title);
  return { session, concept, stage, question, studentTexts: [...stage.answers, text.trim()], prerequisiteTitles };
}

function outcomeFromMastery(record: MasteryRecord | undefined, completedAll: boolean): SessionOutcome {
  if (!record) return "surrendered";
  if (!completedAll && record.status !== "gap") return "surrendered";
  return record.status === "mastered" ? "mastered" : record.status === "partial" ? "partial" : "gap";
}

interface FinishInput {
  draft: EduMasterDatabase;
  session: NourSession;
  concept: Concept;
  student: Student;
  now: Date;
  completedAll: boolean;
  durationSec: number;
  /** توقف عند فشل الفهم المفاهيمي: النتيجة فجوة بغضّ النظر عن متوسط الأبعاد الأخرى. */
  rootCause?: boolean;
}

function finishSession(input: FinishInput): DiagnosisResult | null {
  const { draft, session, concept, student, now } = input;
  const record = findMastery(draft, student.id, concept.id);
  session.endedAt = now.toISOString();
  session.outcome = input.rootCause ? "gap" : outcomeFromMastery(record, input.completedAll);
  const conceptual = (session.stages ?? []).find((stage) => stage.kind === "conceptual" && stage.score !== null);
  session.explanationScore = conceptual?.score ?? record?.lastScore ?? 0;

  if (!record) return null;
  const questionIds: Partial<Record<QuestionKind, ID>> = {};
  for (const stage of session.stages ?? []) if (stage.done) questionIds[stage.kind] = stage.questionId;
  const result = diagnoseAndPlan(draft, student, session.sectionId, concept, record, questionIds, now);
  if (result) session.diagnosisId = result.diagnosis.id;
  return result;
}

function completeStage(
  draft: EduMasterDatabase,
  session: NourSession,
  stage: SessionStage,
  concept: Concept,
  student: Student,
  question: Question,
  evaluation: AnswerEvaluation,
  durationSec: number,
  now: Date,
): void {
  const attempt = recordAttempt(draft, {
    sessionId: session.id,
    student,
    sectionId: session.sectionId,
    concept,
    question,
    phase: "assessment",
    answerText: stage.answers.join("\n"),
    evaluation,
    durationSec,
    now,
  });
  stage.attemptId = attempt.id;
  stage.done = true;
  upsertMastery(draft, { student, concept, kind: stage.kind, score: evaluation.score, now });
}

export interface TurnOutcome {
  stageDone: boolean;
  ended: boolean;
  diagnosis: GapDiagnosis | null;
  plan: RemedialPlan | null;
}

/** يطبّق دور الطالب بعد التقييم: رسالتان (طالب/مرشد)، تقدّم المرحلة، محاولة، إتقان، تشخيص. */
export function applyTurn(
  draft: EduMasterDatabase,
  studentId: ID,
  sessionId: ID,
  text: string,
  evaluation: AnswerEvaluation,
  expectedMessages: number,
  durationSec: number,
  now: Date,
  extras: TurnExtras = {},
): TurnOutcome {
  const student = findStudent(draft, studentId);
  const session = getSession(draft, sessionId, student.id);
  if (session.outcome !== "active") throw new ApiError("انتهت هذه الجلسة", 409);
  if (session.messages.length !== expectedMessages) throw new ApiError("تغيّرت الجلسة أثناء التقييم؛ أعد المحاولة.", 409);
  const concept = findConcept(draft, session.conceptId);
  if (!conceptInScope(draft, concept)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
  const stage = currentStage(session);
  if (!stage) throw new ApiError("لا توجد مرحلة نشطة في الجلسة", 409);
  const question = draft.questions.find((item) => item.id === stage.questionId);
  if (!question || !question.approved || !question.published) throw new ApiError("سُحب اعتماد سؤال هذه المرحلة", 409);

  session.messages.push(message("student", text.trim(), now, session));
  stage.answers.push(text.trim());
  stage.rounds += 1;
  stage.score = evaluation.score;
  stage.matchedKeyPointIds = [...evaluation.matchedKeyPointIds];
  stage.missingKeyPointIds = [...evaluation.missingKeyPointIds];
  stage.hasExample = evaluation.hasExample;
  stage.hasReasoning = evaluation.hasReasoning;
  session.comprehension = evaluation.comprehension;
  session.matchedKeyPointIds = [...evaluation.matchedKeyPointIds];
  session.missingKeyPointIds = [...evaluation.missingKeyPointIds];
  session.explanationScore = stage.kind === "conceptual" ? evaluation.score : session.explanationScore;

  const passed = evaluation.score >= MASTERY_THRESHOLD;
  const exhausted = stage.rounds >= MAX_ROUNDS[stage.kind];

  if (!passed && !exhausted) {
    const plan = planProbe(draft, session, concept, stage, evaluation);
    if (plan.prerequisite) session.prerequisiteProbed = [...(session.prerequisiteProbed ?? []), plan.prerequisite.id];
    const evidence: Evidence =
      extras.citations && extras.citations.length > 0 && extras.rag
        ? { citations: extras.citations, rag: extras.rag }
        : lexicalEvidence(draft, concept, plan.focus, plan.prerequisite?.id);
    session.messages.push(message("nour", sanitizeReply(extras.nourReply) ?? plan.text, now, session, evidence));
    return { stageDone: false, ended: false, diagnosis: null, plan: null };
  }

  completeStage(draft, session, stage, concept, student, question, evaluation, durationSec, now);
  const stages = session.stages ?? [];
  const nextIndex = (session.stageIndex ?? 0) + 1;
  const rootCauseStop = stage.kind === "conceptual" && evaluation.score < DIMENSION_WEAK_THRESHOLD;
  const finished = nextIndex >= stages.length || rootCauseStop;

  if (!finished) {
    session.stageIndex = nextIndex;
    const next = stages[nextIndex] as SessionStage;
    const nextQuestion = draft.questions.find((item) => item.id === next.questionId);
    session.messages.push(
      message(
        "nour",
        nextStageMessage(concept, draft, next, evaluation.score),
        now,
        session,
        lexicalEvidence(draft, concept, `${concept.title} ${nextQuestion?.text ?? ""}`),
      ),
    );
    return { stageDone: true, ended: false, diagnosis: null, plan: null };
  }

  const result = finishSession({ draft, session, concept, student, now, completedAll: nextIndex >= stages.length, durationSec, rootCause: rootCauseStop });
  session.messages.push(
    message(
      "nour",
      closingMessage(draft, session, concept, result?.diagnosis ?? null, rootCauseStop),
      now,
      session,
      closingEvidence(draft, concept, result?.diagnosis ?? null),
    ),
  );
  return { stageDone: true, ended: true, diagnosis: result?.diagnosis ?? null, plan: result?.plan ?? null };
}

function draftPrerequisiteTitles(db: EduMasterDatabase, concept: Concept): string[] {
  return concept.prerequisites
    .map((id) => db.concepts.find((item) => item.id === id))
    .filter((item): item is Concept => item !== undefined && conceptInScope(db, item))
    .map((item) => item.title);
}

function closingEvidence(db: EduMasterDatabase, concept: Concept, diagnosis: GapDiagnosis | null): Evidence {
  const focus = diagnosis && diagnosis.missingLabels && diagnosis.missingLabels.length > 0 ? diagnosis.missingLabels.join(" ") : "";
  return lexicalEvidence(db, concept, `${concept.title} ${focus}`.trim());
}

function closingMessage(
  db: EduMasterDatabase,
  session: NourSession,
  concept: Concept,
  diagnosis: GapDiagnosis | null,
  rootCauseStop: boolean,
): string {
  const record = findMastery(db, session.studentId, concept.id);
  const score = record ? record.lastScore : 0;
  if (diagnosis) {
    const info = GAP_TYPE_INFO[diagnosis.primaryGap];
    const lead = rootCauseStop
      ? "لاحظت أن الفكرة الأساسية ما زالت غير واضحة لي، فلا داعي لمتابعة بقية الأسئلة الآن."
      : "شكراً على صبرك معي.";
    return `${lead} شخّصتُ أن الصعوبة في «${info.label}». جهّزتُ لك مساراً علاجياً قصيراً، وبعده نعيد التحقق بأسئلة جديدة. إتقانك الحالي ${score}٪.`;
  }
  if (record && record.status === "mastered") {
    return `شكراً يا معلّمي! بفضل شرحك أتقنتُ «${concept.title}». نتيجة الجلسة ${score}٪ — لا توجد فجوة تحتاج علاجاً.`;
  }
  return `شكراً يا معلّمي، صار فهمي لـ«${concept.title}» جيداً (${score}٪) لكنه لم يبلغ الإتقان بعد، ولا توجد فجوة واضحة تحتاج مساراً علاجياً. أعد الجلسة متى شئت لرفع النتيجة.`;
}

/** تلميح: يحيل الطالب إلى صفحة النقطة الناقصة دون كشف نصها. */
export function applyHint(draft: EduMasterDatabase, studentId: ID, sessionId: ID, now: Date): string {
  const student = findStudent(draft, studentId);
  const session = getSession(draft, sessionId, student.id);
  if (session.outcome !== "active") throw new ApiError("انتهت هذه الجلسة", 409);
  if (session.hintsUsed >= MAX_HINTS) throw new ApiError(`استهلكت التلميحات الثلاثة`, 409);
  const concept = findConcept(draft, session.conceptId);
  const stage = currentStage(session);
  const matched = new Set(stage?.matchedKeyPointIds ?? []);
  const point =
    concept.keyPoints.find((item) => stage?.missingKeyPointIds.includes(item.id)) ??
    concept.keyPoints.find((item) => !matched.has(item.id)) ??
    concept.keyPoints[0];
  if (!point) throw new ApiError("لا توجد نقاط للتلميح", 409);
  session.hintsUsed += 1;
  const text = `تلميح ${session.hintsUsed}/${MAX_HINTS}: راجع الصفحة ${point.page} — لعلها تتحدث عن «${point.label}».`;
  session.messages.push(message("nour", text, now, session, lexicalEvidence(draft, concept, `${point.label} ${point.text}`)));
  return text;
}

/** إنهاء مبكر: تُسجَّل المرحلة النشطة إن كُتبت فيها إجابة، ثم يُشخَّص الطالب. */
export function applyEnd(
  draft: EduMasterDatabase,
  studentId: ID,
  sessionId: ID,
  evaluation: AnswerEvaluation | null,
  durationSec: number,
  now: Date,
): TurnOutcome {
  const student = findStudent(draft, studentId);
  const session = getSession(draft, sessionId, student.id);
  if (session.outcome !== "active") throw new ApiError("انتهت هذه الجلسة", 409);
  const concept = findConcept(draft, session.conceptId);
  const stage = currentStage(session);

  if (stage && !stage.done && stage.answers.length > 0 && evaluation) {
    const question = draft.questions.find((item) => item.id === stage.questionId);
    if (question) completeStage(draft, session, stage, concept, student, question, evaluation, durationSec, now);
  }
  const stages = session.stages ?? [];
  const completedAll = stages.length > 0 && stages.every((item) => item.done);
  const result = finishSession({ draft, session, concept, student, now, completedAll, durationSec });
  if (!findMastery(draft, student.id, concept.id)) {
    session.outcome = "surrendered";
  }
  session.messages.push(
    message(
      "nour",
      closingMessage(draft, session, concept, result?.diagnosis ?? null, false),
      now,
      session,
      closingEvidence(draft, concept, result?.diagnosis ?? null),
    ),
  );
  return { stageDone: true, ended: true, diagnosis: result?.diagnosis ?? null, plan: result?.plan ?? null };
}

/** المرحلة النشطة لتقييم الإنهاء المبكر (إن وُجدت إجابات). */
export function pendingStageTexts(session: NourSession): { stage: SessionStage; texts: string[] } | null {
  const stage = currentStage(session);
  if (!stage || stage.done || stage.answers.length === 0) return null;
  return { stage, texts: [...stage.answers] };
}

/** متوسط درجات المراحل (المكتملة والجارية) كتقدير حي للإتقان داخل الجلسة. */
export function liveMasteryScore(session: NourSession): number {
  const scores = (session.stages ?? []).map((stage) => stage.score).filter((score): score is number => score !== null);
  return scores.length === 0 ? 0 : roundTo(average(scores), 0);
}

export function isGapType(value: unknown): value is GapType {
  return typeof value === "string" && (GAP_TYPES as readonly string[]).includes(value);
}

export function kindLabel(kind: QuestionKind): string {
  return QUESTION_KIND_LABELS[kind];
}
