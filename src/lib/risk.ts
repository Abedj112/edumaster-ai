/**
 * نموذج التنبؤ بالتعثر (النسخة القاعدية، قابلة للتفسير).
 *
 * انحدار لوجستي بمعاملات ثابتة على ثمانية مؤشرات من سجل الطالب
 * (خمسة أساسية + تكرار فجوة التطبيق، تراجع مستوى الأداء، تعثر في متطلب سابق)،
 * مع فترة ثقة بطريقة دلتا على مقياس اللوجيت، ونسبة عدم اليقين = نصف عرض الفترة.
 * أما التجميع على مستوى المساق والقسم والكلية فيعتمد المتوسط مع فترة ثقة طبيعية.
 * تُستبدل المعاملات بنموذج مُدرَّب في المرحلة 5 دون تغيير شكل المخرجات.
 */

import type {
  ConfidenceInterval,
  RiskDriver,
  RiskLevel,
  StruggleRisk,
} from "@/types/edumaster";
import { average, clamp, roundTo } from "@/lib/random";

export const RISK_MODEL_VERSION = "baseline-logit-1.1";
export const RISK_HORIZON_WEEKS = 4;
const Z_95 = 1.96;

export interface RiskFeatures {
  /** متوسط درجات المفاهيم المقيّمة 0–100. */
  meanScore: number;
  /** أدنى درجة مفهوم 0–100. */
  minScore: number;
  /** نسبة المفاهيم في حالة «فجوة» 0–1. */
  gapRate: number;
  /** نسبة الخطط العلاجية غير المكتملة من إجمالي الخطط 0–1. */
  openPlanRate: number;
  /** نسبة إعادات التحقق الفاشلة 0–1. */
  failedVerificationRate: number;
  /** تكرار فجوة التطبيق عبر المفاهيم 0–1 (مفهومان فأكثر يرفعانه). */
  applicationGapRepeat?: number;
  /** تراجع مستوى الأداء: هبوط متوسط آخر المحاولات عن سابقتها 0–1 (30 نقطة = 1). */
  comprehensionDecline?: number;
  /** تعثر في مفهوم متطلبه السابق متعثر أيضاً 0–1 (مفهومان فأكثر = 1). */
  prerequisiteStruggle?: number;
  /** حقائق خام لصياغة شرح العوامل. */
  facts?: RiskFacts;
}

export interface RiskFacts {
  applicationGapConcepts: number;
  recentMean: number | null;
  earlierMean: number | null;
  prerequisiteStruggleConcepts: number;
}

export function riskLevelOf(score: number): RiskLevel {
  if (score < 0.2) return "low";
  if (score < 0.45) return "moderate";
  if (score < 0.7) return "high";
  return "critical";
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function logit(p: number): number {
  const bounded = clamp(p, 1e-6, 1 - 1e-6);
  return Math.log(bounded / (1 - bounded));
}

const INTERCEPT = -2.6;

function contributionsOf(features: RiskFeatures): RiskDriver[] {
  const facts = features.facts;
  const applicationRepeat = features.applicationGapRepeat ?? 0;
  const decline = features.comprehensionDecline ?? 0;
  const prerequisite = features.prerequisiteStruggle ?? 0;
  const drivers: RiskDriver[] = [
    {
      key: "meanScore",
      label: "انخفاض متوسط الدرجات",
      contribution: roundTo(4.4 * ((70 - features.meanScore) / 70), 2),
      detail: `متوسط الدرجات ${Math.round(features.meanScore)}%`,
    },
    {
      key: "gapRate",
      label: "نسبة المفاهيم في حالة فجوة",
      contribution: roundTo(1.6 * features.gapRate, 2),
      detail: `${Math.round(features.gapRate * 100)}% من المفاهيم بفجوة تعلّم`,
    },
    {
      key: "minScore",
      label: "أضعف مفهوم",
      contribution: roundTo(0.8 * Math.max(-0.5, (60 - features.minScore) / 60), 2),
      detail: `أدنى درجة ${Math.round(features.minScore)}%`,
    },
    {
      key: "openPlanRate",
      label: "خطط علاجية غير مكتملة",
      contribution: roundTo(0.9 * features.openPlanRate, 2),
      detail: `${Math.round(features.openPlanRate * 100)}% من خططه العلاجية لم تكتمل`,
    },
    {
      key: "failedVerificationRate",
      label: "إعادات تحقق لم تنجح",
      contribution: roundTo(0.7 * features.failedVerificationRate, 2),
      detail: `${Math.round(features.failedVerificationRate * 100)}% من إعادات التحقق لم تنجح`,
    },
    {
      key: "applicationGapRepeat",
      label: "تكرار فجوة التطبيق",
      contribution: roundTo(0.9 * applicationRepeat, 2),
      detail: `فجوة تطبيق في ${facts?.applicationGapConcepts ?? 0} مفاهيم`,
    },
    {
      key: "comprehensionDecline",
      label: "تراجع مستوى الأداء",
      contribution: roundTo(1.1 * decline, 2),
      detail:
        facts?.recentMean !== null && facts?.recentMean !== undefined && facts.earlierMean !== null && facts.earlierMean !== undefined
          ? `آخر المحاولات ${Math.round(facts.recentMean)}% مقابل ${Math.round(facts.earlierMean)}% قبلها`
          : "لا بيانات كافية",
    },
    {
      key: "prerequisiteStruggle",
      label: "تعثر في متطلب سابق",
      contribution: roundTo(0.9 * prerequisite, 2),
      detail: `${facts?.prerequisiteStruggleConcepts ?? 0} مفاهيم متعثر فيها ومتطلباتها متعثرة أيضاً`,
    },
  ];
  return drivers;
}

/** يقدّر خطر تعثر طالب واحد. sampleSize = عدد المحاولات التي بُني عليها التقدير. */
export function estimateStruggleRisk(
  features: RiskFeatures,
  sampleSize: number,
  now: Date,
): StruggleRisk {
  const drivers = contributionsOf(features);
  const z = INTERCEPT + drivers.reduce((sum, driver) => sum + driver.contribution, 0);
  const p = sigmoid(z);

  const variance = Math.max(p * (1 - p), 0.08);
  const standardError = Math.sqrt(1 / (Math.max(sampleSize, 1) * variance));
  const interval: ConfidenceInterval = {
    lower: roundTo(sigmoid(z - Z_95 * standardError), 3),
    upper: roundTo(sigmoid(z + Z_95 * standardError), 3),
    level: 0.95,
  };

  return {
    riskScore: roundTo(p, 3),
    riskLevel: riskLevelOf(p),
    confidenceInterval: interval,
    uncertainty: roundTo(((interval.upper - interval.lower) / 2) * 100, 1),
    drivers: drivers.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    horizonWeeks: RISK_HORIZON_WEEKS,
    sampleSize,
    modelVersion: RISK_MODEL_VERSION,
    calculatedAt: now.toISOString(),
  };
}

/** يجمّع مخاطر عدة طلبة (مساق/قسم/كلية) في تقدير واحد مع فترة ثقة طبيعية. */
export function aggregateStruggleRisk(
  risks: readonly StruggleRisk[],
  now: Date,
): StruggleRisk {
  const n = risks.length;
  if (n === 0) {
    return {
      riskScore: 0,
      riskLevel: "low",
      confidenceInterval: { lower: 0, upper: 0, level: 0.95 },
      uncertainty: 0,
      drivers: [],
      horizonWeeks: RISK_HORIZON_WEEKS,
      sampleSize: 0,
      modelVersion: RISK_MODEL_VERSION,
      calculatedAt: now.toISOString(),
    };
  }

  const scores = risks.map((risk) => risk.riskScore);
  const mean = average(scores);
  const variance = n > 1 ? average(scores.map((s) => (s - mean) ** 2)) * (n / (n - 1)) : 0.04;
  const halfWidth = Z_95 * Math.sqrt(variance / n);

  const driverTotals = new Map<string, { label: string; sum: number }>();
  for (const risk of risks) {
    for (const driver of risk.drivers) {
      const entry = driverTotals.get(driver.key) ?? { label: driver.label, sum: 0 };
      entry.sum += driver.contribution;
      driverTotals.set(driver.key, entry);
    }
  }
  const drivers: RiskDriver[] = [...driverTotals.entries()]
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      contribution: roundTo(entry.sum / n, 2),
    }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return {
    riskScore: roundTo(mean, 3),
    riskLevel: riskLevelOf(mean),
    confidenceInterval: {
      lower: roundTo(clamp(mean - halfWidth, 0, 1), 3),
      upper: roundTo(clamp(mean + halfWidth, 0, 1), 3),
      level: 0.95,
    },
    uncertainty: roundTo(halfWidth * 100, 1),
    drivers,
    horizonWeeks: RISK_HORIZON_WEEKS,
    sampleSize: n,
    modelVersion: RISK_MODEL_VERSION,
    calculatedAt: now.toISOString(),
  };
}

/** الطالب «معرّض للتعثر» إذا بلغ خطره العتبة المتوسطة-العالية. */
export const AT_RISK_THRESHOLD = 0.45;
