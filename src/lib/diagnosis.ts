/**
 * التشخيص الرباعي للفجوات (النسخة القاعدية).
 *
 * كل نوع سؤال يقيس بُعداً واحداً من أبعاد الفجوة:
 *   conceptual → عدم فهم المفهوم
 *   linking    → ضعف الربط
 *   applied    → ضعف التطبيق
 *   analytical → صعوبة التحليل
 *
 * القاعدة: يُعتبر البُعد ضعيفاً إذا قلّت درجته عن DIMENSION_WEAK_THRESHOLD.
 * وإذا ضعف الفهم المفاهيمي فهو السبب الجذري الأول لأن بقية الأبعاد تبنى عليه،
 * وإلا يكون البُعد الأضعف هو التشخيص الرئيس. تُوسَّع هذه القاعدة في المرحلة 3.
 */

import {
  GAP_TYPES,
  type GapEvidence,
  type GapType,
  type MasteryStatus,
  type Percent,
  type QuestionKind,
  type UnitInterval,
} from "@/types/edumaster";
import { GAP_TYPE_INFO } from "@/lib/labels";
import { clamp, roundTo } from "@/lib/random";

/** عتبة ضعف البُعد الواحد. */
export const DIMENSION_WEAK_THRESHOLD: Percent = 60;
/** درجة الإتقان. */
export const MASTERY_THRESHOLD: Percent = 80;
/** أدنى درجة للفهم الجزئي. */
export const PARTIAL_THRESHOLD: Percent = 50;

export function classifyMastery(score: Percent): MasteryStatus {
  if (score >= MASTERY_THRESHOLD) return "mastered";
  if (score >= PARTIAL_THRESHOLD) return "partial";
  return "gap";
}

export type KindScores = Partial<Record<QuestionKind, Percent>>;

export interface DiagnosisOutcome {
  primaryGap: GapType;
  secondaryGaps: GapType[];
  dimensionScores: Record<GapType, Percent | null>;
  confidence: UnitInterval;
  evidence: GapEvidence[];
}

const GAP_NOTES: Record<GapType, string> = {
  concept_misunderstanding: "لم يغطِّ شرحه النقاط الأساسية للمفهوم.",
  weak_linking: "لم يربط المفهوم بالمفاهيم السابقة التي يعتمد عليها.",
  weak_application: "تعثّر عند تطبيق المفهوم في موقف عملي.",
  analysis_difficulty: "تعثّر في المقارنة وتعليل سبب اختلاف النتائج.",
};

/** يحوّل درجات أنواع الأسئلة إلى درجات أبعاد التشخيص. */
export function dimensionScoresFromKinds(
  kindScores: KindScores,
): Record<GapType, Percent | null> {
  const result = {} as Record<GapType, Percent | null>;
  for (const gap of GAP_TYPES) {
    const score = kindScores[GAP_TYPE_INFO[gap].measuredBy];
    result[gap] = typeof score === "number" ? score : null;
  }
  return result;
}

/**
 * يشخّص الفجوة لمفهوم واحد. يعيد null إذا لم يوجد بُعد ضعيف.
 * questionIds: معرّفات الأسئلة التي بُني عليها كل نوع (للأدلة).
 */
export function diagnoseGap(
  kindScores: KindScores,
  questionIds: Partial<Record<QuestionKind, string>> = {},
): DiagnosisOutcome | null {
  const dimensionScores = dimensionScoresFromKinds(kindScores);

  const weak = GAP_TYPES.filter((gap) => {
    const score = dimensionScores[gap];
    return score !== null && score < DIMENSION_WEAK_THRESHOLD;
  });
  if (weak.length === 0) return null;

  const scoreOf = (gap: GapType): number => dimensionScores[gap] ?? 100;
  const byWeakness = [...weak].sort((a, b) => scoreOf(a) - scoreOf(b));

  const primaryGap: GapType = weak.includes("concept_misunderstanding")
    ? "concept_misunderstanding"
    : (byWeakness[0] as GapType);
  const secondaryGaps = byWeakness.filter((gap) => gap !== primaryGap);

  const measuredDimensions = GAP_TYPES.filter((gap) => dimensionScores[gap] !== null).length;
  const margin = (DIMENSION_WEAK_THRESHOLD - scoreOf(primaryGap)) / DIMENSION_WEAK_THRESHOLD;
  const confidence = roundTo(
    clamp(0.5 + 0.4 * margin + 0.07 * (measuredDimensions - 1), 0.5, 0.98),
    2,
  );

  const evidence: GapEvidence[] = [primaryGap, ...secondaryGaps].map((gap) => {
    const measuredBy = GAP_TYPE_INFO[gap].measuredBy;
    return {
      dimension: gap,
      score: scoreOf(gap),
      threshold: DIMENSION_WEAK_THRESHOLD,
      questionId: questionIds[measuredBy] ?? null,
      note: GAP_NOTES[gap],
    };
  });

  return { primaryGap, secondaryGaps, dimensionScores, confidence, evidence };
}
