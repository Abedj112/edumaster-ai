import {
  QUESTION_KINDS,
  type ConceptAttempt,
  type Concept,
  type Course,
  type GapDiagnosis,
  type GapType,
  type ID,
  type KeyPoint,
  type Lecture,
  type LearnerProfile,
  type MasteryRecord,
  type NourMessage,
  type NourSession,
  type Question,
  type QuestionKind,
  type RemedialPlan,
  type RemedialPlanStatus,
  type RemedialStep,
  type RemedialStepKind,
  type Section,
  type SessionOutcome,
  type Student,
  type VerificationResult,
} from "@/types/edumaster";
import {
  ANCHORS,
  FAMILY_NAMES,
  FEMALE_FIRST_NAMES,
  MALE_FIRST_NAMES,
  type AnchorSpec,
} from "@/data/seedRoster";
import { SECTION_SPECS } from "@/data/seedSections";
import {
  capAtNow,
  isoDaysAgo,
  isoPlusDays,
  isoPlusMinutes,
} from "@/lib/dates";
import {
  classifyMastery,
  diagnoseGap,
  MASTERY_THRESHOLD,
  type KindScores,
} from "@/lib/diagnosis";
import { evaluateExplanation } from "@/lib/evaluation";
import { isConceptInApprovedScope } from "@/lib/scope";
import { average, clamp, createRng, roundTo, type Rng } from "@/lib/random";

/**
 * توليد الطلبة وسجلات التعلم لبيانات الانطلاق.
 * كل شيء حتمي: المعرّف نفسه يعطي الدرجات نفسها في كل تشغيل.
 */

/* ════════════════════ الطلبة ════════════════════ */

export interface RosterResult {
  students: Student[];
  studentIdsBySection: Map<ID, ID[]>;
}

const PROFILE_WEIGHTS: ReadonlyArray<readonly [LearnerProfile, number]> = [
  ["mastered", 0.2],
  ["developing", 0.5],
  ["core_gap", 0.15],
  ["application_gap", 0.15],
];

function pickProfile(rng: Rng): LearnerProfile {
  const roll = rng.next();
  let cumulative = 0;
  for (const [profile, weight] of PROFILE_WEIGHTS) {
    cumulative += weight;
    if (roll < cumulative) return profile;
  }
  return "developing";
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

export function buildRoster(now: Date): RosterResult {
  const rng = createRng("edumaster-roster-v1");
  const students: Student[] = [];
  const studentIdsBySection = new Map<ID, ID[]>();
  const usedNames = new Set<string>(ANCHORS.map((anchor) => anchor.name));
  const usedNumbers = new Set<string>(ANCHORS.map((anchor) => anchor.studentNumber));

  for (const spec of SECTION_SPECS) {
    const ids: ID[] = [];
    const enrolledDaysAgo = spec.createdDaysAgo - 1;

    for (const anchor of ANCHORS.filter((item) => item.sectionId === spec.id)) {
      ids.push(anchor.id);
      students.push({
        id: anchor.id,
        name: anchor.name,
        email: `s${anchor.studentNumber}@student.uni.edu`,
        studentNumber: anchor.studentNumber,
        sectionIds: [spec.id],
        enrolledAt: isoDaysAgo(now, enrolledDaysAgo),
        learnerProfile: anchor.profile,
      });
    }

    let serial = 0;
    while (ids.length < spec.enrolled) {
      const first = rng.chance(0.5)
        ? rng.pick(FEMALE_FIRST_NAMES)
        : rng.pick(MALE_FIRST_NAMES);
      const name = `${first} ${rng.pick(FAMILY_NAMES)}`;
      if (usedNames.has(name)) continue;
      usedNames.add(name);

      let studentNumber = "";
      do {
        const year = rng.pick(["2022", "2023", "2024"] as const);
        studentNumber = `${year}${spec.studentNumberDigit}${pad(rng.int(1, 9999), 4)}`;
      } while (usedNumbers.has(studentNumber));
      usedNumbers.add(studentNumber);

      serial += 1;
      const id = `stu-${spec.studentPrefix}-${pad(serial, 3)}`;
      ids.push(id);
      students.push({
        id,
        name,
        email: `s${studentNumber}@student.uni.edu`,
        studentNumber,
        sectionIds: [spec.id],
        enrolledAt: isoDaysAgo(now, enrolledDaysAgo, rng.int(0, 20)),
        learnerProfile: pickProfile(rng),
      });
    }

    studentIdsBySection.set(spec.id, ids);
  }

  return { students, studentIdsBySection };
}

/* ════════════════════ توليد الدرجات ════════════════════ */

type Tuple = [number, number, number, number];

interface SimulationContext {
  weakConcepts: ReadonlySet<ID>;
  conceptualByConcept: ReadonlyMap<ID, number>;
}

function simulateTuple(
  profile: LearnerProfile,
  concept: Concept,
  rng: Rng,
  context: SimulationContext,
  drift: number,
): Tuple {
  const difficultyAdjustment =
    concept.difficulty === "easy" ? 4 : concept.difficulty === "hard" ? -6 : 0;

  let base: number;
  let offsets: readonly [number, number, number, number];
  let sd: number;

  switch (profile) {
    case "mastered":
      base = 87 + difficultyAdjustment * 0.5;
      offsets = [2, 0, -1, -3];
      sd = 4;
      break;
    case "developing":
      base = 69 + difficultyAdjustment;
      offsets = [5, -1, -4, -7];
      sd = 8;
      break;
    case "core_gap":
      if (context.weakConcepts.has(concept.id)) {
        base = 36;
        offsets = [0, 3, -2, -6];
        sd = 8;
      } else {
        base = 63 + difficultyAdjustment;
        offsets = [4, -2, -4, -7];
        sd = 8;
      }
      break;
    case "application_gap":
      base = 77 + difficultyAdjustment;
      offsets = [6, 2, -30, -12];
      sd = 6;
      break;
  }

  const weakPrerequisite =
    profile !== "mastered" &&
    concept.prerequisites.some((id) => (context.conceptualByConcept.get(id) ?? 100) < 50);
  if (weakPrerequisite) base -= 8;

  const tuple = offsets.map((offset) =>
    clamp(Math.round(base + offset + drift + rng.normal(0, sd)), 6, 98),
  ) as Tuple;
  if (weakPrerequisite) tuple[1] = clamp(tuple[1] - 10, 6, 98);
  return tuple;
}

function pickMatchedKeyPoints(
  keyPoints: readonly KeyPoint[],
  score: number,
  rng: Rng,
): { matched: KeyPoint[]; missing: KeyPoint[]; coverage: number } {
  const total = keyPoints.length;
  const coverage = clamp(score / 100 + rng.normal(0, 0.07), 0, 1);
  const count = Math.round(coverage * total);
  const start = rng.int(0, Math.max(0, total - 1));
  const rotated = [...keyPoints.slice(start), ...keyPoints.slice(0, start)];
  const matchedIds = new Set(rotated.slice(0, count).map((point) => point.id));
  return {
    matched: keyPoints.filter((point) => matchedIds.has(point.id)),
    missing: keyPoints.filter((point) => !matchedIds.has(point.id)),
    coverage: total === 0 ? 0 : count / total,
  };
}

const LOW_SCORE_ANSWERS = [
  "لا أتذكر تفاصيل هذه الفكرة جيداً.",
  "لست متأكداً من الإجابة وأظنها مرتبطة بالموضوع العام فقط.",
  "أعرف أنها مهمة لكنني لا أستطيع شرحها بوضوح.",
] as const;

function composeAnswer(
  concept: Concept,
  kind: QuestionKind,
  score: number,
  matched: readonly KeyPoint[],
  rng: Rng,
): string {
  if (matched.length === 0) return rng.pick(LOW_SCORE_ANSWERS);
  const labels = matched.map((point) => point.label).join(" و");
  switch (kind) {
    case "conceptual":
      return `أفهم من «${concept.title}» ما يلي: ${labels}.`;
    case "linking":
      return `يرتبط «${concept.title}» بما سبقه من خلال: ${labels}.`;
    case "applied":
      return score >= 55
        ? `مثال عملي على «${concept.title}»: أطبّق ${labels} في مسألة واقعية.`
        : `أطبّق ${labels} لكنني لا أكتب مثالاً كاملاً.`;
    case "analytical":
      return score >= 58
        ? `تختلف النتيجة بين الحالتين بسبب ${labels}.`
        : `أرى فرقاً بين الحالتين متعلقاً بـ ${labels} دون تفسير كافٍ.`;
  }
}

/* ════════════════════ الخطط العلاجية ════════════════════ */

const STEP_TEMPLATES: Record<GapType, readonly RemedialStepKind[]> = {
  concept_misunderstanding: [
    "prerequisite_review",
    "simple_explanation",
    "worked_example",
    "check_question",
  ],
  weak_linking: ["linking_map", "prerequisite_review", "worked_example", "check_question"],
  weak_application: ["worked_example", "practice_task", "practice_task", "check_question"],
  analysis_difficulty: ["simple_explanation", "analysis_task", "analysis_task", "check_question"],
};

const STEP_MINUTES: Record<RemedialStepKind, number> = {
  prerequisite_review: 10,
  simple_explanation: 8,
  worked_example: 10,
  linking_map: 12,
  practice_task: 15,
  analysis_task: 15,
  check_question: 5,
};

function stepContent(
  kind: RemedialStepKind,
  concept: Concept,
  prerequisite: Concept | undefined,
  occurrence: number,
): { title: string; description: string; conceptId: ID } {
  switch (kind) {
    case "prerequisite_review":
      return {
        title: `مراجعة المتطلب: ${prerequisite?.title ?? concept.title}`,
        description: `راجع «${prerequisite?.title ?? concept.title}» قبل العودة إلى «${concept.title}»: ${(prerequisite ?? concept).simpleExplanation}`,
        conceptId: (prerequisite ?? concept).id,
      };
    case "simple_explanation":
      return {
        title: `شرح مبسّط: ${concept.title}`,
        description: concept.simpleExplanation,
        conceptId: concept.id,
      };
    case "worked_example":
      return {
        title: `مثال محلول: ${concept.title}`,
        description: concept.example,
        conceptId: concept.id,
      };
    case "linking_map":
      return {
        title: `خريطة الربط: ${concept.title}`,
        description: `ارسم خريطة تربط «${concept.title}» بالمفاهيم السابقة${prerequisite ? ` وأهمها «${prerequisite.title}»` : ""}، واكتب جملة واحدة لكل رابط.`,
        conceptId: concept.id,
      };
    case "practice_task":
      return {
        title: `مهمة تطبيقية ${occurrence}`,
        description:
          occurrence === 1
            ? `حلّ مسألة تطبيقية قصيرة على «${concept.title}» ثم قارن حلّك بالمثال المحلول.`
            : `صمّم مسألة مشابهة بنفسك على «${concept.title}» وحلّها خطوة بخطوة.`,
        conceptId: concept.id,
      };
    case "analysis_task":
      return {
        title: `مهمة تحليلية ${occurrence}`,
        description:
          occurrence === 1
            ? `قارن بين حالتين في «${concept.title}» وفسّر سبب اختلاف النتيجة.`
            : `اشرح ماذا يحدث لو تغيّر أحد شروط «${concept.title}»، وبرّر إجابتك من المحاضرة.`,
        conceptId: concept.id,
      };
    case "check_question":
      return {
        title: "سؤال تحقق",
        description: concept.checkQuestion.prompt,
        conceptId: concept.id,
      };
  }
}

function buildPlanSteps(
  gap: GapType,
  concept: Concept,
  prerequisite: Concept | undefined,
  status: RemedialPlanStatus,
  assignedAt: string,
  completedAt: string | null,
  rng: Rng,
  now: Date,
): RemedialStep[] {
  const kinds = STEP_TEMPLATES[gap].filter(
    (kind) => prerequisite !== undefined || (kind !== "prerequisite_review" && kind !== "linking_map"),
  );
  const finishedAll = status === "completed" || status === "verified" || status === "verification_failed";
  const doneCount = finishedAll
    ? kinds.length
    : status === "in_progress"
      ? rng.int(1, Math.max(1, kinds.length - 1))
      : 0;

  const spanDays = completedAt
    ? Math.max(1, (new Date(completedAt).getTime() - new Date(assignedAt).getTime()) / 86_400_000)
    : 6;

  const occurrences = new Map<RemedialStepKind, number>();
  return kinds.map((kind, index) => {
    const occurrence = (occurrences.get(kind) ?? 0) + 1;
    occurrences.set(kind, occurrence);
    const content = stepContent(kind, concept, prerequisite, occurrence);
    const completed = index < doneCount;
    const completedStepAt = completed
      ? capAtNow(isoPlusDays(assignedAt, (spanDays * (index + 1)) / kinds.length), now)
      : null;
    return {
      id: `${concept.id}-step-${index + 1}`,
      order: index + 1,
      kind,
      title: content.title,
      description: content.description,
      conceptId: content.conceptId,
      estimatedMinutes: STEP_MINUTES[kind],
      completed,
      completedAt: completedStepAt,
    };
  });
}

function pickPlanStatus(rng: Rng): RemedialPlanStatus {
  const roll = rng.next();
  if (roll < 0.3) return "assigned";
  if (roll < 0.58) return "in_progress";
  if (roll < 0.72) return "completed";
  if (roll < 0.9) return "verified";
  return "verification_failed";
}

/* ════════════════════ سجلات التعلم ════════════════════ */

export interface LearningInput {
  now: Date;
  concepts: readonly Concept[];
  courses: readonly Course[];
  lectures: readonly Lecture[];
  sections: readonly Section[];
  students: readonly Student[];
  questions: readonly Question[];
  teacherByCourse: Readonly<Record<ID, ID>>;
}

export interface LearningOutput {
  sessions: NourSession[];
  attempts: ConceptAttempt[];
  mastery: MasteryRecord[];
  diagnoses: GapDiagnosis[];
  remedialPlans: RemedialPlan[];
  verifications: VerificationResult[];
}

function buildNourSession(
  anchor: AnchorSpec,
  concept: Concept,
  sectionId: ID,
  now: Date,
): NourSession {
  const startedAt = isoDaysAgo(now, anchor.session.daysAgo, 3);
  const opening = `مرحباً يا معلّم 👋 أنا «مرشد» وسأكون تلميذك اليوم.\n${concept.studentQuestion}\n\n📚 المصدر: ${concept.chapter}`;

  const messages: NourMessage[] = [
    { id: `${anchor.id}-msg-1`, from: "nour", text: opening, at: startedAt },
    ...anchor.session.turns.map((turn, index) => ({
      id: `${anchor.id}-msg-${index + 2}`,
      from: turn.from,
      text: turn.text,
      at: isoPlusMinutes(startedAt, (index + 1) * 2),
    })),
  ];

  const studentTexts = anchor.session.turns
    .filter((turn) => turn.from === "student")
    .map((turn) => turn.text);
  const evaluation = evaluateExplanation(concept, studentTexts);

  const outcome: SessionOutcome = anchor.session.surrendered
    ? "surrendered"
    : (classifyMastery(evaluation.score) as SessionOutcome);

  return {
    id: `ses-${anchor.id}-${concept.id}`,
    studentId: anchor.id,
    sectionId,
    conceptId: concept.id,
    startedAt,
    endedAt: isoPlusMinutes(startedAt, messages.length * 2 + 2),
    messages,
    explanationScore: evaluation.score,
    comprehension: evaluation.comprehension,
    matchedKeyPointIds: evaluation.matched.map((point) => point.id),
    missingKeyPointIds: evaluation.missing.map((point) => point.id),
    hintsUsed: anchor.session.hintsUsed,
    outcome,
  };
}

export function buildLearning(input: LearningInput): LearningOutput {
  const { now, concepts, lectures, sections, students, questions, teacherByCourse } = input;

  const conceptById = new Map(concepts.map((concept) => [concept.id, concept]));
  const studentById = new Map(students.map((student) => [student.id, student]));
  const anchorById = new Map(ANCHORS.map((anchor) => [anchor.id, anchor]));

  const publishedQuestion = new Map<string, Question>();
  for (const question of questions) {
    const key = `${question.conceptId}:${question.kind}`;
    // الصيغة الأولى فقط: الصيغ اللاحقة محجوزة لإعادة التحقق ولا تدخل تاريخ المحاولات المرجعي.
    if (question.published && !publishedQuestion.has(key)) publishedQuestion.set(key, question);
  }

  const output: LearningOutput = {
    sessions: [],
    attempts: [],
    mastery: [],
    diagnoses: [],
    remedialPlans: [],
    verifications: [],
  };

  for (const section of sections) {
    const teacherId = teacherByCourse[section.courseId] ?? null;
    const scopeConcepts = concepts
      .filter(
        (concept) =>
          concept.courseId === section.courseId && isConceptInApprovedScope(concept, lectures),
      )
      .sort((a, b) => a.page - b.page);

    for (const studentId of section.studentIds) {
      const student = studentById.get(studentId);
      if (!student) continue;
      const anchor = anchorById.get(studentId);
      const rng = createRng(`learning:${studentId}`);

      /* المفاهيم الأساسية التي يتعثر فيها طالب «المفهوم الأساسي» (يُولَّدون فقط). */
      const weakConcepts = new Set<ID>();
      if (!anchor && student.learnerProfile === "core_gap") {
        const foundations = scopeConcepts.slice(0, 3);
        const weakCount = rng.chance(0.5) ? 2 : 1;
        for (let i = 0; i < weakCount && foundations.length > 0; i++) {
          weakConcepts.add((foundations[rng.int(0, foundations.length - 1)] as Concept).id);
        }
      }

      const conceptualByConcept = new Map<ID, number>();
      const kindScoresByConcept = new Map<ID, KindScores>();
      const questionIdsByConcept = new Map<ID, Partial<Record<QuestionKind, ID>>>();
      const attemptsByConcept = new Map<ID, ConceptAttempt[]>();

      scopeConcepts.forEach((concept, conceptIndex) => {
        const spread = Math.max(1, scopeConcepts.length - 1);
        const daysAgo = 33 - Math.round((conceptIndex / spread) * 28) + rng.int(0, 2);
        const drift = ((35 - daysAgo) / 35) * 6 - 3;

        const anchorScores = anchor?.scores[concept.id];
        const tuple: Tuple = anchorScores
          ? [anchorScores[0], anchorScores[1], anchorScores[2], anchorScores[3]]
          : simulateTuple(
              student.learnerProfile,
              concept,
              rng,
              { weakConcepts, conceptualByConcept },
              drift,
            );
        conceptualByConcept.set(concept.id, tuple[0]);

        const kindScores: KindScores = {};
        const questionIds: Partial<Record<QuestionKind, ID>> = {};
        const conceptAttempts: ConceptAttempt[] = [];

        QUESTION_KINDS.forEach((kind, kindIndex) => {
          const question = publishedQuestion.get(`${concept.id}:${kind}`);
          if (!question) return;
          const score = tuple[kindIndex] as number;
          const rubricPoints = concept.keyPoints;
          const { matched, missing, coverage } = pickMatchedKeyPoints(rubricPoints, score, rng);

          kindScores[kind] = score;
          questionIds[kind] = question.id;

          conceptAttempts.push({
            id: `att-${studentId}-${concept.id}-${kind}`,
            studentId,
            sectionId: section.id,
            conceptId: concept.id,
            questionId: question.id,
            kind,
            phase: "assessment",
            answerText: composeAnswer(concept, kind, score, matched, rng),
            score,
            coverage: roundTo(coverage, 2),
            matchedKeyPointIds: matched.map((point) => point.id),
            missingKeyPointIds: missing.map((point) => point.id),
            hasExample: kind === "applied" ? score >= 55 : score >= 72,
            hasReasoning: kind === "analytical" || kind === "linking" ? score >= 58 : score >= 68,
            durationSec: rng.int(45, 220) + (kind === "analytical" ? rng.int(40, 160) : 0),
            submittedAt: isoDaysAgo(now, daysAgo, rng.int(0, 23)),
          });
        });

        kindScoresByConcept.set(concept.id, kindScores);
        questionIdsByConcept.set(concept.id, questionIds);
        attemptsByConcept.set(concept.id, conceptAttempts);
      });

      /* ───── جلسة «مرشد» لحالات الطلبة المرجعية ───── */
      if (anchor) {
        const sessionConcept = conceptById.get(anchor.session.conceptId);
        if (sessionConcept) {
          output.sessions.push(buildNourSession(anchor, sessionConcept, section.id, now));
        }
      }

      /* ───── الإتقان والتشخيص والخطط ───── */
      for (const concept of scopeConcepts) {
        const conceptAttempts = attemptsByConcept.get(concept.id) ?? [];
        if (conceptAttempts.length === 0) continue;
        const kindScores = kindScoresByConcept.get(concept.id) ?? {};
        const questionIds = questionIdsByConcept.get(concept.id) ?? {};
        const scores = Object.values(kindScores) as number[];
        const meanScore = Math.round(average(scores));
        const latestAttemptAt = conceptAttempts.reduce(
          (latest, attempt) => (attempt.submittedAt > latest ? attempt.submittedAt : latest),
          conceptAttempts[0]?.submittedAt ?? now.toISOString(),
        );

        let record: MasteryRecord = {
          id: `${studentId}:${concept.id}`,
          studentId,
          courseId: concept.courseId,
          conceptId: concept.id,
          status: classifyMastery(meanScore),
          bestScore: meanScore,
          lastScore: meanScore,
          attempts: conceptAttempts.length,
          kindScores,
          updatedAt: latestAttemptAt,
        };

        output.attempts.push(...conceptAttempts);

        const outcome = diagnoseGap(kindScores, questionIds);
        if (!outcome) {
          output.mastery.push(record);
          continue;
        }

        const diagnosis: GapDiagnosis = {
          id: `diag-${studentId}-${concept.id}`,
          studentId,
          sectionId: section.id,
          conceptId: concept.id,
          cloId: concept.cloIds[0] as ID,
          primaryGap: outcome.primaryGap,
          secondaryGaps: outcome.secondaryGaps,
          dimensionScores: outcome.dimensionScores,
          confidence: outcome.confidence,
          evidence: outcome.evidence,
          diagnosedAt: isoPlusMinutes(latestAttemptAt, 20),
          resolved: false,
        };

        /* هل تُسند خطة علاجية؟ */
        const primaryScore = outcome.dimensionScores[outcome.primaryGap] ?? 100;
        let planStatus: RemedialPlanStatus | null = null;
        if (anchor) {
          planStatus = anchor.planOutcomes[concept.id] ?? null;
        } else if (primaryScore < 50 || record.status === "gap") {
          planStatus = pickPlanStatus(rng);
        }

        if (planStatus === null) {
          output.diagnoses.push(diagnosis);
          output.mastery.push(record);
          continue;
        }

        const prerequisite = concept.prerequisites[0]
          ? conceptById.get(concept.prerequisites[0])
          : undefined;
        const assignedAt = capAtNow(isoPlusDays(diagnosis.diagnosedAt, 1), now);
        const finished =
          planStatus === "completed" ||
          planStatus === "verified" ||
          planStatus === "verification_failed";
        const completedAt = finished
          ? capAtNow(isoPlusDays(assignedAt, rng.int(3, 9)), new Date(now.getTime() - 3_600_000))
          : null;

        const plan: RemedialPlan = {
          id: `plan-${studentId}-${concept.id}`,
          studentId,
          sectionId: section.id,
          conceptId: concept.id,
          diagnosisId: diagnosis.id,
          gapType: outcome.primaryGap,
          steps: buildPlanSteps(
            outcome.primaryGap,
            concept,
            prerequisite,
            planStatus,
            assignedAt,
            completedAt,
            rng,
            now,
          ),
          status: planStatus,
          assignedBy: teacherId,
          assignedAt,
          dueAt: isoPlusDays(assignedAt, 14),
          completedAt,
          verificationId: null,
        };

        /* ───── إعادة التحقق (قبل/بعد) ───── */
        if (planStatus === "verified" || planStatus === "verification_failed") {
          const passed = planStatus === "verified";
          const explicitAfter = anchor?.verificationAfter[concept.id];
          const afterScore =
            explicitAfter ??
            (passed
              ? clamp(Math.max(MASTERY_THRESHOLD, meanScore + rng.int(22, 38)), MASTERY_THRESHOLD, 97)
              : clamp(meanScore + rng.int(3, 16), 0, MASTERY_THRESHOLD - 1));

          const takenAt = capAtNow(
            isoPlusDays(completedAt ?? assignedAt, 1),
            new Date(now.getTime() - 1_800_000),
          );

          const weakestKinds = (Object.entries(kindScores) as Array<[QuestionKind, number]>)
            .sort((a, b) => a[1] - b[1])
            .slice(0, 2)
            .map(([kind]) => kind);

          const verificationAttempts: ConceptAttempt[] = [];
          for (const kind of weakestKinds) {
            const question = publishedQuestion.get(`${concept.id}:${kind}`);
            if (!question) continue;
            const score = clamp(afterScore + rng.int(-2, 2), 0, 100);
            const { matched, missing, coverage } = pickMatchedKeyPoints(concept.keyPoints, score, rng);
            verificationAttempts.push({
              id: `att-${studentId}-${concept.id}-${kind}-v`,
              studentId,
              sectionId: section.id,
              conceptId: concept.id,
              questionId: question.id,
              kind,
              phase: "verification",
              answerText: composeAnswer(concept, kind, score, matched, rng),
              score,
              coverage: roundTo(coverage, 2),
              matchedKeyPointIds: matched.map((point) => point.id),
              missingKeyPointIds: missing.map((point) => point.id),
              hasExample: kind === "applied" ? score >= 55 : score >= 72,
              hasReasoning: kind === "analytical" || kind === "linking" ? score >= 58 : score >= 68,
              durationSec: rng.int(90, 300),
              submittedAt: takenAt,
            });
            kindScores[kind] = score;
          }
          output.attempts.push(...verificationAttempts);

          const verification: VerificationResult = {
            id: `ver-${studentId}-${concept.id}`,
            planId: plan.id,
            studentId,
            conceptId: concept.id,
            before: {
              score: meanScore,
              status: classifyMastery(meanScore),
              takenAt: latestAttemptAt,
              attemptIds: conceptAttempts.map((attempt) => attempt.id),
            },
            after: {
              score: afterScore,
              status: classifyMastery(afterScore),
              takenAt,
              attemptIds: verificationAttempts.map((attempt) => attempt.id),
            },
            delta: afterScore - meanScore,
            improved: afterScore > meanScore,
            passed: afterScore >= MASTERY_THRESHOLD,
            gapResolved: afterScore >= MASTERY_THRESHOLD,
            verifiedAt: takenAt,
          };

          plan.verificationId = verification.id;
          diagnosis.resolved = verification.gapResolved;
          record = {
            ...record,
            status: classifyMastery(afterScore),
            bestScore: Math.max(record.bestScore, afterScore),
            lastScore: afterScore,
            attempts: record.attempts + verificationAttempts.length,
            kindScores,
            updatedAt: takenAt,
          };
          output.verifications.push(verification);
        }

        output.diagnoses.push(diagnosis);
        output.remedialPlans.push(plan);
        output.mastery.push(record);
      }

      /* كل خطة صريحة في حالة مرجعية يجب أن تقابل تشخيصاً فعلياً. */
      if (anchor) {
        for (const conceptId of Object.keys(anchor.planOutcomes)) {
          const exists = output.remedialPlans.some(
            (plan) => plan.id === `plan-${studentId}-${conceptId}`,
          );
          if (!exists) {
            throw new Error(
              `seed: الحالة المرجعية ${studentId} تطلب خطة علاجية لـ ${conceptId} دون تشخيص فجوة مقابل`,
            );
          }
        }
      }
    }
  }

  return output;
}
