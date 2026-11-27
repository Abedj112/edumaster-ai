/**
 * المقيّم الدلالي المحلي (Smart Offline Fallback).
 *
 * يعمل دون أي مفتاح أو اتصال، ويتجاوز مطابقة الكلمات المفتاحية الحرفية بـ:
 *  1) تجذيع خفيف وتطبيع عربي يوحّد الصيغ (جمع، ضمائر، سوابق).
 *  2) تغطية موزونة بـ TF‑IDF لحدود كل نقطة رئيسة (الحد النادر أثقل من الشائع)،
 *     محسوبة على كامل مقاطع النطاق المعتمد لا على النقاط وحدها.
 *  3) تشابه Dice على ثلاثيات الحروف لالتقاط الأخطاء الإملائية والتصريف.
 *  4) كشف التعليل (روابط سببية) والأمثلة العملية (كلمات المثال، الأرقام، الشيفرة).
 *  5) شروط حسب نوع السؤال: التطبيقي يحتاج مثالاً، والتحليلي يحتاج تعليلاً،
 *     والربطي يحتاج ذكر المتطلب السابق.
 *  6) ملاحظة تربوية بالعربية تسمّي ما غاب وتقترح سؤال مرشد التالي.
 */

import type {
  AnswerEvaluation,
  Concept,
  KeyPoint,
  PointAssessment,
  QuestionKind,
} from "@/types/edumaster";
import { clamp, roundTo } from "@/lib/random";
import {
  applyRubricCaps,
  groundingSupport,
  scoreAccuracy,
  scoreApplication,
  scoreCausal,
  prerequisiteLinkingDetail,
  weightedRubric,
} from "@/lib/rubric";
import {
  TfIdfModel,
  contentStems,
  countWords,
  diceSimilarity,
  normalizeArabic,
  splitSentences,
  truncate,
  weightedCoverage,
} from "@/lib/text";

export interface SemanticInput {
  concept: Pick<Concept, "id" | "title" | "keyPoints">;
  /** نصوص مقاطع النطاق المعتمد (تُستخدم لوزن الحدود، لا للحكم المباشر). */
  contextTexts?: readonly string[];
  studentTexts: readonly string[];
  kind?: QuestionKind;
  /** عناوين المتطلبات السابقة (لسؤال الربط). */
  prerequisiteTitles?: readonly string[];
}

const EXAMPLE_PATTERN =
  /(مثال|مثلا|لنفترض|تخيل|كما في|فرضا|for example|for instance|e\.g|such as|suppose|imagine|let's say)/;
const REASONING_PATTERNS: readonly RegExp[] = [
  /(^|\s)(و|ف)?(لان|لانه|لانها|لانهم|بسبب|لذلك|لهذا|بالتالي|نتيجه ل|مما يعني|ما يعني|اذن|ولهذا|حتي ان|حتي لا|بحيث)/,
  /(because|therefore|thus|hence|since|so that|which means|as a result|due to)/,
  /(^|\s)اذا .{2,60}(فان|ف|سوف|يصبح|يؤدي)/,
  /\bif\b.{2,60}\bthen\b/,
];
const UNSURE_PATTERN = /(لا اعرف|لا اتذكر|لست متاكد|مش عارف|لا ادري|not sure|i don't know|no idea)/;
const NUMERIC_EXAMPLE = /(\d+\s*[+\-*/=<>]\s*\d+|\b\d+\s*(عنصر|عقده|ثانيه|مره|طالب|صف|عمود|مفتاح|مليون|الف)|\w+\s*\(.*\))/;

const MATCHED_THRESHOLD = 0.5;
const PARTIAL_THRESHOLD = 0.28;

function keywordScore(point: KeyPoint, normalizedText: string, studentStems: ReadonlySet<string>): number {
  const keywords = point.keywords
    .map((keyword) => normalizeArabic(keyword))
    .filter((keyword) => keyword.length >= 2);
  if (keywords.length === 0) return 0;
  let hits = 0;
  for (const keyword of keywords) {
    if (normalizedText.includes(keyword)) hits += 1;
    else if (contentStems(keyword).some((stemmed) => studentStems.has(stemmed))) hits += 0.8;
  }
  const needed = Math.max(1.5, Math.min(3, keywords.length * 0.5));
  return clamp(hits / needed, 0, 1);
}

function bestEvidence(
  point: KeyPoint,
  sentences: readonly string[],
  model: TfIdfModel,
): { sentence: string | null; dice: number } {
  const reference = new Set(contentStems(`${point.label} ${point.text}`));
  let best: string | null = null;
  let bestScore = 0;
  let bestDice = 0;
  for (const sentence of sentences) {
    const stems = new Set(contentStems(sentence));
    const overlap = weightedCoverage([...reference], stems, model);
    const dice = diceSimilarity(sentence, `${point.label} ${point.text}`);
    const combined = overlap * 0.7 + dice * 0.3;
    if (combined > bestScore) {
      bestScore = combined;
      best = sentence;
      bestDice = dice;
    }
  }
  return { sentence: bestScore > 0.12 ? best : null, dice: bestDice };
}

export function evaluateSemantically(input: SemanticInput): AnswerEvaluation {
  const { concept, studentTexts } = input;
  const joined = studentTexts.join(" . ");
  const normalized = normalizeArabic(joined);
  const words = countWords(joined);
  const sentences = splitSentences(joined, 8);
  const studentStems = new Set(contentStems(joined));
  const points = concept.keyPoints;

  const corpus = [
    ...points.map((point) => contentStems(`${point.label} ${point.text}`)),
    ...(input.contextTexts ?? []).map((text) => contentStems(text)),
  ];
  const model = new TfIdfModel(corpus);

  const assessments: PointAssessment[] = points.map((point) => {
    const referenceStems = contentStems(`${point.label} ${point.text}`);
    const keywordStems = point.keywords.flatMap((keyword) => contentStems(keyword));
    const coverage = weightedCoverage([...referenceStems, ...keywordStems, ...keywordStems], studentStems, model);
    const keyword = keywordScore(point, normalized, studentStems);
    const evidence = bestEvidence(point, sentences.length > 0 ? sentences : [joined], model);

    const blended =
      0.5 * Math.min(1, coverage / 0.55) +
      0.3 * keyword +
      0.2 * Math.min(1, evidence.dice / 0.45);
    const score = roundTo(clamp(Math.max(blended, keyword * 0.75), 0, 1), 3);

    const status: PointAssessment["status"] =
      score >= MATCHED_THRESHOLD ? "matched" : score >= PARTIAL_THRESHOLD ? "partial" : "missing";
    return {
      keyPointId: point.id,
      label: point.label,
      score,
      status,
      evidence: status === "missing" ? null : evidence.sentence ? truncate(evidence.sentence, 160) : null,
    };
  });

  const matchedIds = assessments.filter((item) => item.status === "matched").map((item) => item.keyPointId);
  const partialIds = assessments.filter((item) => item.status === "partial").map((item) => item.keyPointId);
  const missingIds = assessments.filter((item) => item.status === "missing").map((item) => item.keyPointId);
  const total = points.length;
  const weighted = assessments.reduce(
    (sum, item) => sum + (item.status === "matched" ? 1 : item.status === "partial" ? 0.5 : 0),
    0,
  );
  const coverage = total === 0 ? 0 : weighted / total;

  const hasExample = EXAMPLE_PATTERN.test(normalized) || NUMERIC_EXAMPLE.test(normalized);
  const hasReasoning = REASONING_PATTERNS.some((pattern) => pattern.test(normalized));
  const unsure = UNSURE_PATTERN.test(normalized);
  const lengthFactor = total === 0 ? 0 : Math.min(1, words / (total * 11));

  // ── المصفوفة الرباعية ──
  const conceptStems = new Set(contentStems(`${concept.title} ${points.map((point) => point.label).join(" ")}`));
  const exampleSentences = sentences.filter((sentence) => {
    const text = normalizeArabic(sentence);
    return EXAMPLE_PATTERN.test(text) || NUMERIC_EXAMPLE.test(text);
  });
  const reasoningSentences = sentences.filter((sentence) => {
    const text = normalizeArabic(sentence);
    return REASONING_PATTERNS.some((pattern) => pattern.test(text));
  });
  const prerequisiteTitles = input.prerequisiteTitles ?? [];
  const linking = prerequisiteLinkingDetail({ prerequisiteTitles, studentStems, sentences });
  const rubric = weightedRubric(
    {
      accuracy: scoreAccuracy(coverage, groundingSupport(studentStems, input.contextTexts ?? [])),
      prerequisiteLinking: linking.score,
      application: scoreApplication({ hasExample, exampleSentences, conceptStems }),
      causal: scoreCausal({ hasReasoning, reasoningSentences, conceptStems }),
    },
    input.kind,
  );

  const prerequisiteMentioned = input.kind === "linking" && prerequisiteTitles.length > 0 ? linking.mentioned : undefined;
  const capped = applyRubricCaps(rubric.total, {
    words,
    hasMatchedOrPartial: matchedIds.length > 0 || partialIds.length > 0,
    hasMatched: matchedIds.length > 0,
    unsureLowCoverage: unsure && coverage < 0.5,
    kind: input.kind,
    hasExample,
    hasReasoning,
    prerequisiteMentioned,
  });
  const warnings = capped.warnings;
  const score = capped.score;
  const comprehension = Math.round(
    clamp(coverage * 62 + (hasExample ? 18 : 0) + (hasReasoning ? 15 : 0) + lengthFactor * 5, 0, 100),
  );

  const missingLabels = assessments.filter((item) => item.status === "missing").map((item) => item.label);
  const partialLabels = assessments.filter((item) => item.status === "partial").map((item) => item.label);
  const firstGap = assessments.find((item) => item.status === "missing") ?? assessments.find((item) => item.status === "partial");
  const nextProbe = firstGap ? (points.find((point) => point.id === firstGap.keyPointId)?.probe ?? null) : null;

  return {
    engine: "offline",
    provider: null,
    model: null,
    score,
    coverage: roundTo(coverage, 3),
    comprehension,
    matchedKeyPointIds: matchedIds,
    partialKeyPointIds: partialIds,
    missingKeyPointIds: missingIds,
    points: assessments,
    hasExample,
    hasReasoning,
    words,
    missingConcepts: missingLabels,
    feedback: composeFeedback({
      title: concept.title,
      score,
      missingLabels,
      partialLabels,
      hasExample,
      hasReasoning,
      unsure,
      words,
    }),
    nextProbe,
    warnings,
    rubric,
  };
}

function joinLabels(labels: readonly string[]): string {
  const quoted = labels.map((label) => `«${label}»`);
  if (quoted.length <= 1) return quoted.join("");
  return `${quoted.slice(0, -1).join("، ")} و${quoted[quoted.length - 1]}`;
}

function composeFeedback(args: {
  title: string;
  score: number;
  missingLabels: readonly string[];
  partialLabels: readonly string[];
  hasExample: boolean;
  hasReasoning: boolean;
  unsure: boolean;
  words: number;
}): string {
  const parts: string[] = [];
  if (args.words < 5) return `شرحك قصير جداً؛ حاول أن تشرح «${args.title}» بجمل كاملة بأسلوبك.`;
  if (args.unsure) parts.push("لا بأس إن لم تكن متأكداً، لنحاول معاً خطوة خطوة.");
  if (args.score >= 80) parts.push(`شرح ممتاز لـ«${args.title}»؛ غطّيت معظم النقاط المطلوبة.`);
  else if (args.score >= 50) parts.push(`شرح جيد لكنه غير مكتمل لـ«${args.title}».`);
  else parts.push(`ما زال شرح «${args.title}» يحتاج إلى بناء من الأساس.`);
  if (args.partialLabels.length > 0) parts.push(`لمستَ ${joinLabels(args.partialLabels)} دون تفصيل كافٍ.`);
  if (args.missingLabels.length > 0) parts.push(`لم يظهر في شرحك: ${joinLabels(args.missingLabels)}.`);
  if (!args.hasExample) parts.push("أضف مثالاً عملياً يوضح الفكرة.");
  if (!args.hasReasoning) parts.push("اشرح السبب (لماذا؟) وليس الوصف فقط.");
  return parts.join(" ");
}
