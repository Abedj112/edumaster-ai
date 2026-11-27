/**
 * مصفوفة التقييم الدلالي الرباعية (Advanced Semantic Rubric) — دوال نقية بلا اعتماديات خادم:
 *   1) الدقة المفاهيمية      Conceptual Accuracy
 *   2) الربط بالمتطلبات      Prerequisite Linking
 *   3) التمثيل التطبيقي      Applied Exemplification
 *   4) التعليل السببي        Causal Reasoning
 *
 * الأوزان تتبع نوع السؤال (الفهم يثقّل الدقة، الربط يثقّل المتطلبات، التطبيق يثقّل المثال،
 * التحليل يثقّل التعليل). عند غياب متطلب داخل النطاق يُسقط معيار الربط وتُعاد معايرة الأوزان
 * بجدول مستقل (لا تطبيع آلي) كي لا يطغى معيار ثانوي على الدرجة.
 */

import type { QuestionKind, RubricScores } from "@/types/edumaster";
import { clamp, roundTo } from "@/lib/random";
import { contentStems, normalizeArabic } from "@/lib/text";

export type RubricWeights = RubricScores["weights"];
export type RubricKey = "accuracy" | "prerequisiteLinking" | "application" | "causal";

const WITH_PREREQUISITE: Record<QuestionKind | "general", RubricWeights> = {
  general: { accuracy: 0.55, prerequisiteLinking: 0.1, application: 0.15, causal: 0.2 },
  conceptual: { accuracy: 0.75, prerequisiteLinking: 0.1, application: 0.05, causal: 0.1 },
  linking: { accuracy: 0.35, prerequisiteLinking: 0.4, application: 0.05, causal: 0.2 },
  applied: { accuracy: 0.35, prerequisiteLinking: 0.05, application: 0.45, causal: 0.15 },
  analytical: { accuracy: 0.35, prerequisiteLinking: 0.05, application: 0.1, causal: 0.5 },
};

const WITHOUT_PREREQUISITE: Record<QuestionKind | "general", RubricWeights> = {
  general: { accuracy: 0.55, prerequisiteLinking: 0, application: 0.2, causal: 0.25 },
  conceptual: { accuracy: 0.83, prerequisiteLinking: 0, application: 0.06, causal: 0.11 },
  linking: { accuracy: 0.62, prerequisiteLinking: 0, application: 0.1, causal: 0.28 },
  applied: { accuracy: 0.37, prerequisiteLinking: 0, application: 0.48, causal: 0.15 },
  analytical: { accuracy: 0.37, prerequisiteLinking: 0, application: 0.1, causal: 0.53 },
};

export function rubricWeights(kind: QuestionKind | undefined, hasPrerequisites: boolean): RubricWeights {
  const table = hasPrerequisites ? WITH_PREREQUISITE : WITHOUT_PREREQUISITE;
  return { ...table[kind ?? "general"] };
}

export const RUBRIC_LABELS: Record<RubricKey, string> = {
  accuracy: "الدقة المفاهيمية",
  prerequisiteLinking: "الربط بالمتطلبات السابقة",
  application: "التمثيل التطبيقي",
  causal: "التعليل السببي",
};

const LINK_MARKERS =
  /(يعتمد|معتمد|مبني|مبنيه|يبني على|يحتاج|يتطلب|مرتبط|يرتبط|يستخدم|يستفيد|بدون|قبل|اساس|اساسي|اولا|depends|requires|builds on|based on|relies)/;
const NUMERIC_EXAMPLE = /(\d+\s*[+\-*/=<>]\s*\d+|\b\d+\s*(عنصر|عقده|ثانيه|مره|طالب|صف|عمود|مفتاح|مليون|الف)|\w+\s*\(.*\)|\[\s*\d+\s*\])/;

export interface ApplicationInput {
  hasExample: boolean;
  /** جمل الطالب المرشّحة كأمثلة (تحوي علامة مثال أو أرقاماً). */
  exampleSentences: readonly string[];
  conceptStems: ReadonlySet<string>;
}

/** جودة المثال: وجوده، تحديده (أرقام/شيفرة)، وارتباطه بمصطلحات المفهوم، واكتمال جملته. */
export function scoreApplication(input: ApplicationInput): number {
  if (!input.hasExample) return 0;
  let score = 55;
  const joined = input.exampleSentences.join(" ");
  if (NUMERIC_EXAMPLE.test(normalizeArabic(joined))) score += 20;
  const onTopic = input.exampleSentences.some((sentence) => contentStems(sentence).some((term) => input.conceptStems.has(term)));
  if (onTopic) score += 15;
  const longest = Math.max(0, ...input.exampleSentences.map((sentence) => sentence.trim().split(/\s+/).length));
  if (longest >= 8) score += 10;
  return clamp(score, 0, 100);
}

export interface CausalInput {
  hasReasoning: boolean;
  reasoningSentences: readonly string[];
  conceptStems: ReadonlySet<string>;
}

/** جودة التعليل: وجود رابط سببي، تعدده، ارتباطه بالمفهوم، واكتمال الجملة. */
export function scoreCausal(input: CausalInput): number {
  if (!input.hasReasoning) return 0;
  let score = 55;
  if (input.reasoningSentences.length >= 2) score += 15;
  const onTopic = input.reasoningSentences.some((sentence) => contentStems(sentence).some((term) => input.conceptStems.has(term)));
  if (onTopic) score += 20;
  const longest = Math.max(0, ...input.reasoningSentences.map((sentence) => sentence.trim().split(/\s+/).length));
  if (longest >= 7) score += 10;
  return clamp(score, 0, 100);
}

export interface PrerequisiteInput {
  prerequisiteTitles: readonly string[];
  studentStems: ReadonlySet<string>;
  sentences: readonly string[];
}

/**
 * جذوع عنوان مفهوم لقياس الذكر: العناوين ثنائية اللغة مثل «المكدس (Stack)» لا تُلزم الطالب بالمرادف
 * اللاتيني، فتُسقَط الجذوع اللاتينية إذا وُجدت جذوع عربية.
 */
export function titleStemsOf(title: string): string[] {
  const stems = contentStems(title);
  const arabic = stems.filter((term) => /[ء-ي]/.test(term));
  return arabic.length > 0 ? arabic : stems;
}

export interface PrerequisiteLinking {
  /** null إن لم توجد متطلبات داخل النطاق. */
  score: number | null;
  /** هل ذُكر متطلب واحد على الأقل صراحة (≥ نصف جذوع عنوانه)؟ */
  mentioned: boolean;
}

/** الربط بالمتطلبات: ذكر المتطلب (≤70) + جملة ربط صريحة (+30). */
export function prerequisiteLinkingDetail(input: PrerequisiteInput): PrerequisiteLinking {
  if (input.prerequisiteTitles.length === 0) return { score: null, mentioned: false };
  let best = 0;
  let linkedSentence = false;
  for (const title of input.prerequisiteTitles) {
    const stems = titleStemsOf(title);
    if (stems.length === 0) continue;
    const fraction = stems.filter((term) => input.studentStems.has(term)).length / stems.length;
    const mention = fraction >= 0.5 ? 70 : fraction >= 0.34 ? 40 : 0;
    if (mention > best) best = mention;
    if (mention > 0) {
      const set = new Set(stems);
      for (const sentence of input.sentences) {
        const normalized = normalizeArabic(sentence);
        if (LINK_MARKERS.test(normalized) && contentStems(sentence).some((term) => set.has(term))) linkedSentence = true;
      }
    }
  }
  if (best === 0) return { score: 0, mentioned: false };
  return { score: clamp(best + (linkedSentence ? 30 : 0), 0, 100), mentioned: best >= 70 };
}

/** null إن لم توجد متطلبات؛ وإلا 0–100 بحسب ذكر المتطلب وربطه صراحةً بالمفهوم. */
export function scorePrerequisiteLinking(input: PrerequisiteInput): number | null {
  return prerequisiteLinkingDetail(input).score;
}

/**
 * الدقة: التغطية الموزونة للنقاط الرئيسة، مع عامل «سند» يقيس نسبة مصطلحات الطالب التي
 * تظهر فعلاً في المقاطع المسترجعة من الصفحات المعتمدة (يعاقب الكلام الخارج عن المحاضرة).
 */
export function scoreAccuracy(coverage: number, support: number | null): number {
  const base = clamp(coverage, 0, 1) * 100;
  if (base === 0 || support === null) return Math.round(base);
  const supportFactor = clamp(support / 0.45, 0, 1) * 100;
  return Math.round(clamp(0.82 * base + 0.18 * supportFactor, 0, 100));
}

/** نسبة مصطلحات الطالب الجوهرية الموجودة في المقاطع المسترجعة (null بلا مقاطع). */
export function groundingSupport(studentStems: ReadonlySet<string>, retrievedTexts: readonly string[]): number | null {
  if (retrievedTexts.length === 0 || studentStems.size === 0) return null;
  const pool = new Set(retrievedTexts.flatMap((text) => contentStems(text)));
  let hits = 0;
  for (const term of studentStems) if (pool.has(term)) hits += 1;
  return roundTo(hits / studentStems.size, 3);
}

export interface RubricParts {
  accuracy: number;
  prerequisiteLinking: number | null;
  application: number;
  causal: number;
}

export function weightedRubric(parts: RubricParts, kind: QuestionKind | undefined): RubricScores {
  const weights = rubricWeights(kind, parts.prerequisiteLinking !== null);
  const total =
    parts.accuracy * weights.accuracy +
    (parts.prerequisiteLinking ?? 0) * weights.prerequisiteLinking +
    parts.application * weights.application +
    parts.causal * weights.causal;
  return {
    accuracy: Math.round(parts.accuracy),
    prerequisiteLinking: parts.prerequisiteLinking === null ? null : Math.round(parts.prerequisiteLinking),
    application: Math.round(parts.application),
    causal: Math.round(parts.causal),
    weights,
    total: Math.round(clamp(total, 0, 100)),
  };
}

export interface ModelRubric {
  accuracy?: number;
  prerequisiteLinking?: number;
  application?: number;
  causal?: number;
}

/** يمزج تقدير النموذج مع الحساب المحلي بالتساوي (يقيّد الفروق الشاذة بحد 35 نقطة). */
export function blendRubric(local: RubricScores, model: ModelRubric | null, kind: QuestionKind | undefined): RubricScores {
  if (!model) return local;
  const mix = (own: number, theirs: number | undefined): number => {
    if (typeof theirs !== "number" || !Number.isFinite(theirs)) return own;
    const bounded = clamp(theirs, 0, 100);
    const limited = clamp(bounded, own - 35, own + 35);
    return 0.5 * own + 0.5 * limited;
  };
  return weightedRubric(
    {
      accuracy: mix(local.accuracy, model.accuracy),
      prerequisiteLinking: local.prerequisiteLinking === null ? null : mix(local.prerequisiteLinking, model.prerequisiteLinking),
      application: mix(local.application, model.application),
      causal: mix(local.causal, model.causal),
    },
    kind,
  );
}

export interface CapInput {
  words: number;
  hasMatchedOrPartial: boolean;
  hasMatched: boolean;
  unsureLowCoverage: boolean;
  kind: QuestionKind | undefined;
  hasExample: boolean;
  hasReasoning: boolean;
  /** للأسئلة الربطية: هل ذُكر المتطلب السابق؟ (undefined = لا يُطبَّق). */
  prerequisiteMentioned?: boolean;
}

/** السقوف التربوية المشتركة بين المقيّم المحلي ومسار النموذج. */
export function applyRubricCaps(total: number, input: CapInput): { score: number; warnings: string[] } {
  const warnings: string[] = [];
  let raw = total;
  if (!input.hasMatchedOrPartial) raw = Math.min(raw, 12);
  else if (!input.hasMatched) raw = Math.min(raw, 45);
  if (input.words < 5) raw = Math.min(raw, 12);
  if (input.unsureLowCoverage) raw = Math.min(raw, 40);
  if (input.kind === "applied" && !input.hasExample) {
    raw = Math.min(raw, 68);
    warnings.push("السؤال تطبيقي لكن الإجابة بلا مثال عملي، فسُقفت الدرجة.");
  }
  if (input.kind === "analytical" && !input.hasReasoning) {
    raw = Math.min(raw, 68);
    warnings.push("السؤال تحليلي لكن الإجابة بلا تعليل، فسُقفت الدرجة.");
  }
  if (input.kind === "linking" && input.prerequisiteMentioned === false) {
    raw = Math.min(raw, 68);
    warnings.push("السؤال ربطي لكن الإجابة لا تذكر المتطلب السابق صراحة.");
  }
  return { score: Math.round(clamp(raw, 0, 100)), warnings };
}

/** أضعف معيار بين المعايير المقاسة (لتوجيه سؤال مرشد التالي). */
export function weakestCriterion(rubric: RubricScores): { key: RubricKey; score: number } {
  const entries: Array<[RubricKey, number]> = [
    ["accuracy", rubric.accuracy],
    ["application", rubric.application],
    ["causal", rubric.causal],
  ];
  if (rubric.prerequisiteLinking !== null) entries.push(["prerequisiteLinking", rubric.prerequisiteLinking]);
  const weighted = entries.map(([key, score]) => ({ key, score, gap: (100 - score) * rubric.weights[key] }));
  weighted.sort((a, b) => b.gap - a.gap);
  const first = weighted[0] ?? { key: "accuracy" as RubricKey, score: rubric.accuracy, gap: 0 };
  return { key: first.key, score: first.score };
}
