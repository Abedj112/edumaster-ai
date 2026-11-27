/**
 * مسودات الأسئلة المحلية (بلا ذكاء اصطناعي): قوالب عربية بصيغ متعددة لكل نوع،
 * تُبنى من النقاط الرئيسة للمفهوم وتُربط بأرقام الصفحات والمقاطع الدقيقة.
 * كل ما يخرج من هنا غير معتمد (approved: false) حتى يراجعه المدرس.
 */

import {
  QUESTION_KINDS,
  type BloomLevel,
  type Concept,
  type ID,
  type KeyPoint,
  type Question,
  type QuestionKind,
  type RubricCriterion,
} from "@/types/edumaster";
import { roundTo } from "@/lib/random";

export interface QuestionDraft {
  kind: QuestionKind;
  text: string;
  modelAnswer: string;
  rubricPoints: KeyPoint[];
  rubricVerb: string;
  bloomLevel?: BloomLevel;
  difficulty?: Question["difficulty"];
}

export interface DraftContext {
  prerequisite?: Concept;
  dependent?: Concept;
  sibling?: Concept;
  /** ترتيب الصيغة (0، 1، 2…) لتنويع الصياغة عند توليد أسئلة إضافية. */
  variant: number;
}

export const KIND_BLOOM: Record<QuestionKind, BloomLevel> = {
  conceptual: "understand",
  linking: "analyze",
  applied: "apply",
  analytical: "analyze",
};

export const VARIANT_COUNT = 3;

export function weights(count: number): number[] {
  if (count <= 0) return [];
  const base = roundTo(1 / count, 3);
  const result = Array.from({ length: count }, () => base);
  const sumExceptLast = result.slice(0, -1).reduce((sum, weight) => sum + weight, 0);
  result[count - 1] = roundTo(1 - sumExceptLast, 3);
  return result;
}

export function rubricFrom(points: readonly KeyPoint[], verb: string): RubricCriterion[] {
  const unique = points.filter((point, index) => points.findIndex((other) => other.id === point.id) === index);
  const w = weights(unique.length);
  return unique.map((point, index) => ({
    keyPointId: point.id,
    weight: w[index] ?? 0,
    description: `${verb}: ${point.label}`,
  }));
}

function pageLabel(points: readonly KeyPoint[]): string {
  const pages = [...new Set(points.map((point) => point.page))].sort((a, b) => a - b);
  if (pages.length === 0) return "";
  const first = pages[0] as number;
  const last = pages[pages.length - 1] as number;
  return first === last ? `ص. ${first}` : `ص. ${first}–${last}`;
}

function pick<T>(items: readonly T[], variant: number): T {
  return items[variant % items.length] as T;
}

export function draftQuestion(kind: QuestionKind, concept: Concept, context: DraftContext): QuestionDraft {
  const points = concept.keyPoints;
  const first = points[0] as KeyPoint;
  const second = (points[1] ?? first) as KeyPoint;
  const last = (points[points.length - 1] ?? first) as KeyPoint;
  const title = concept.title;
  const variant = context.variant;

  switch (kind) {
    case "conceptual": {
      const subsets: KeyPoint[][] = [points, points.slice(0, Math.min(3, points.length)), [first, last]];
      const rubricPoints = pick(subsets, variant);
      const text = pick(
        [
          `اشرح بأسلوبك الخاص: «${title}». ما الفكرة الأساسية ولماذا هي مهمة؟`,
          `كيف تشرح «${title}» لزميل لم يحضر المحاضرة؟ اذكر أهم نقطتين على الأقل.`,
          `ما التعريف الدقيق لـ«${title}» وما العناصر التي يقوم عليها أو يعتمد عليها؟`,
        ],
        variant,
      );
      return {
        kind,
        text: `${text} (${pageLabel(rubricPoints)})`,
        modelAnswer: rubricPoints.map((point) => point.text).join(" "),
        rubricPoints,
        rubricVerb: "يشرح",
      };
    }

    case "linking": {
      const prerequisitePoint = context.prerequisite?.keyPoints[0];
      if (context.prerequisite && prerequisitePoint) {
        const rubricPoints = [first, second, prerequisitePoint];
        const text = pick(
          [
            `اربط بين «${title}» و«${context.prerequisite.title}»: كيف يعتمد فهمك للأول على الثاني؟ وماذا يختل لو لم تفهم الثاني؟`,
            `ما الصلة بين «${context.prerequisite.title}» و«${title}»؟ وضّح بمثال كيف يبني الثاني على الأول.`,
            `لو نسي طالب «${context.prerequisite.title}»، أي أجزاء من «${title}» سيعجز عن فهمها؟ ولماذا؟`,
          ],
          variant,
        );
        return {
          kind,
          text: `${text} (${pageLabel(rubricPoints)})`,
          modelAnswer: `${first.text} وهو يبني على «${context.prerequisite.title}»: ${prerequisitePoint.text}`,
          rubricPoints,
          rubricVerb: "يربط",
        };
      }
      const other = context.dependent ?? context.sibling;
      const otherPoint = other?.keyPoints[0];
      if (other && otherPoint) {
        const rubricPoints = [first, second, otherPoint];
        const text = pick(
          [
            `اربط «${title}» بـ«${other.title}»: ما العلاقة بينهما ولماذا يفيد فهم أحدهما في الآخر؟`,
            `كيف يتكامل «${title}» مع «${other.title}» في صورة واحدة؟`,
            `أين يلتقي «${title}» و«${other.title}»؟ وأين يختلفان؟`,
          ],
          variant,
        );
        return {
          kind,
          text: `${text} (${pageLabel(rubricPoints)})`,
          modelAnswer: `${first.text} ويرتبط به «${other.title}»: ${otherPoint.text}`,
          rubricPoints,
          rubricVerb: "يربط",
        };
      }
      const rubricPoints = [first, second];
      return {
        kind,
        text: `اربط بين نقاط «${title}» ببعضها وبيّن كيف تتكامل في صورة واحدة. (${pageLabel(rubricPoints)})`,
        modelAnswer: `${first.text} ${second.text}`,
        rubricPoints,
        rubricVerb: "يربط",
      };
    }

    case "applied": {
      const rubricPoints = points.length > 1 ? points.slice(-2) : [first];
      const text = pick(
        [
          `باستخدام مثال عملي من اختيارك، وضّح كيف تُطبَّق فكرة «${title}» في حل مسألة حقيقية.`,
          `صِف موقفاً واقعياً يمكن أن تستخدم فيه «${title}»، وبيّن خطوات التطبيق.`,
          `لو طُلب منك حل مسألة تعتمد على «${title}»، كيف تبدأ؟ ولماذا تختار هذه الخطوات؟`,
        ],
        variant,
      );
      return {
        kind,
        text: `${text} (${pageLabel(rubricPoints)})`,
        modelAnswer: concept.example,
        rubricPoints,
        rubricVerb: "يطبّق",
      };
    }

    case "analytical": {
      const rubricPoints = [first, second];
      const text = pick(
        [
          `قارن بين حالتين تتغير فيهما نتيجة «${title}» وفسّر سبب الاختلاف مستنداً إلى المحاضرة.`,
          `ماذا يحدث لو تغيّر أحد شروط «${title}»؟ فسّر النتيجة مع التعليل.`,
          `ما أسباب أهمية «${title}»؟ وما حدود استخدامه أو نقاط ضعفه؟ علّل إجابتك.`,
        ],
        variant,
      );
      return {
        kind,
        text: `${text} (${pageLabel(rubricPoints)})`,
        modelAnswer: `${first.text} ${second.text} ولهذا تختلف النتيجة باختلاف الحالة.`,
        rubricPoints,
        rubricVerb: "يعلّل",
      };
    }
  }
}

export function difficultyFor(kind: QuestionKind, concept: Concept): Question["difficulty"] {
  if (kind === "analytical") return "hard";
  if (kind === "conceptual") return concept.difficulty === "easy" ? "easy" : "medium";
  if (kind === "applied" && concept.difficulty === "hard") return "hard";
  return "medium";
}

export function draftContextFor(concept: Concept, pool: readonly Concept[], variant: number): DraftContext {
  const byId = new Map(pool.map((item) => [item.id, item]));
  const prerequisite = concept.prerequisites.map((id) => byId.get(id)).find((item): item is Concept => Boolean(item));
  const dependent = pool.find((other) => other.id !== concept.id && other.prerequisites.includes(concept.id));
  const sibling = pool.find((other) => other.id !== concept.id && other.lectureId === concept.lectureId);
  return { prerequisite, dependent, sibling, variant };
}

export interface MaterializeOptions {
  id: ID;
  concept: Concept;
  draft: QuestionDraft;
  generatedBy: Question["generatedBy"];
  createdAt: string;
  /** يضبط على صفحات/مقاطع النقاط إن لم تُمرَّر صراحةً. */
  sourcePages?: number[];
  sourceChunkIds?: ID[];
}

/** يحوّل مسودة إلى سؤال غير معتمد وغير منشور (approved: false دائماً). */
export function materializeQuestion(options: MaterializeOptions): Question {
  const { concept, draft } = options;
  const rubric = rubricFrom(draft.rubricPoints, draft.rubricVerb);
  const rubricPointIds = new Set(rubric.map((item) => item.keyPointId));
  const used = concept.keyPoints.filter((point) => rubricPointIds.has(point.id));
  return {
    id: options.id,
    courseId: concept.courseId,
    conceptId: concept.id,
    cloId: concept.cloIds[0] as ID,
    bloomLevel: draft.bloomLevel ?? KIND_BLOOM[draft.kind],
    kind: draft.kind,
    difficulty: draft.difficulty ?? difficultyFor(draft.kind, concept),
    text: draft.text,
    modelAnswer: draft.modelAnswer,
    rubric,
    sourcePages:
      options.sourcePages ?? [...new Set(used.map((point) => point.page))].sort((a, b) => a - b),
    sourceChunkIds: options.sourceChunkIds ?? [...new Set(used.map((point) => point.chunkId))],
    generatedBy: options.generatedBy,
    approved: false,
    reviewStatus: "pending",
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    published: false,
    createdAt: options.createdAt,
  };
}

/** المسودة الأساسية الأربعة (نوع واحد لكل بعد تشخيصي) لمفهوم جديد. */
export function draftQuestionSet(
  concept: Concept,
  pool: readonly Concept[],
  createdAt: string,
  generatedBy: Question["generatedBy"] = "ai",
): Question[] {
  return QUESTION_KINDS.map((kind) =>
    materializeQuestion({
      id: `${concept.id}-q-${kind}`,
      concept,
      draft: draftQuestion(kind, concept, draftContextFor(concept, pool, 0)),
      generatedBy,
      createdAt,
    }),
  );
}
