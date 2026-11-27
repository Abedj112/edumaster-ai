/**
 * المقيّم المحلي (Baseline) لشرح الطالب لـ«مرشد».
 *
 * منقول من النموذج المرجعي edumaster-ai-demo.html، ويعتمد على مطابقة
 * الكلمات المفتاحية بعد تطبيع النص العربي. سيُستبدل في مرحلة RAG
 * بتقييم دلالي مرتبط بمقاطع المحاضرة، ويبقى هذا المقيّم احتياطياً
 * عند غياب الاتصال بنموذج اللغة.
 */

import type { Concept, KeyPoint, Percent, UnitInterval } from "@/types/edumaster";
import { clamp } from "@/lib/random";

const ARABIC_DIACRITICS = /[ً-ْٰـ]/g;
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** تطبيع النص العربي: إزالة التشكيل وتوحيد الألف والياء والتاء المربوطة والأرقام. */
export function normalizeArabic(input: string): string {
  return input
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)))
    .replace(/\s+/g, " ");
}

const EXAMPLE_PATTERN = /(مثال|مثلا|لنفترض|تخيل|كما في|فرضا|مثل )/;
const REASONING_PATTERN =
  /(^|\s)(و|ف)?(لان|لانه|لانها|بسبب|لذلك|لهذا|بالتالي|نتيجه|بحيث|حتي لا|حتي ان)/;

export interface ExplanationEvaluation {
  /** الدرجة النهائية 0–100. */
  score: Percent;
  /** نسبة النقاط الرئيسة المغطاة. */
  coverage: UnitInterval;
  matched: KeyPoint[];
  missing: KeyPoint[];
  /** مدى استيعاب «مرشد» للشرح 0–100. */
  comprehension: Percent;
  hasExample: boolean;
  hasReasoning: boolean;
  words: number;
}

/** يقيّم مجموع ما شرحه الطالب (مصفوفة رسائل) مقابل النقاط الرئيسة للمفهوم. */
export function evaluateExplanation(
  concept: Pick<Concept, "keyPoints">,
  studentTexts: readonly string[],
): ExplanationEvaluation {
  const joined = studentTexts.join(" . ");
  const normalized = `${normalizeArabic(joined)} `;
  const words = joined.trim().split(/\s+/).filter(Boolean).length;
  const total = concept.keyPoints.length;

  const matched = concept.keyPoints.filter((point) =>
    point.keywords.some((keyword) => {
      const normalizedKeyword = normalizeArabic(keyword);
      return normalizedKeyword.length >= 2 && normalized.includes(normalizedKeyword);
    }),
  );
  const matchedIds = new Set(matched.map((point) => point.id));
  const missing = concept.keyPoints.filter((point) => !matchedIds.has(point.id));

  const coverage = total === 0 ? 0 : matched.length / total;
  const hasExample = EXAMPLE_PATTERN.test(normalized);
  const hasReasoning = REASONING_PATTERN.test(normalized);
  const lengthFactor = total === 0 ? 0 : Math.min(1, words / (total * 11));

  let rawScore =
    coverage * 70 + lengthFactor * 12 + (hasExample ? 8 : 0) + (hasReasoning ? 10 : 0);
  if (matched.length === 0) rawScore = Math.min(rawScore, 14);
  if (words < 5) rawScore = Math.min(rawScore, 12);

  const score = Math.round(clamp(rawScore, 0, 100));
  const comprehension = Math.round(
    clamp(
      coverage * 60 + (hasExample ? 20 : 0) + (hasReasoning ? 15 : 0) + lengthFactor * 5,
      0,
      100,
    ),
  );

  return { score, coverage, matched, missing, comprehension, hasExample, hasReasoning, words };
}
