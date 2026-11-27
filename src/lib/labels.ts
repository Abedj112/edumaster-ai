/**
 * التسميات العربية لكل القيم المعدودة (Enums) في النظام.
 * الواجهة تعرض هذه التسميات، أما التخزين فيحفظ المفاتيح الإنجليزية.
 */

import type {
  BloomLevel,
  Difficulty,
  GapType,
  MasteryStatus,
  QuestionKind,
  RemedialPlanStatus,
  RemedialStepKind,
  ReviewStatus,
  RiskLevel,
  LearnerProfile,
} from "@/types/edumaster";

export const BLOOM_LABELS: Record<BloomLevel, string> = {
  remember: "التذكر",
  understand: "الفهم",
  apply: "التطبيق",
  analyze: "التحليل",
  evaluate: "التقييم",
  create: "الإنشاء",
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: "سهل",
  medium: "متوسط",
  hard: "صعب",
};

export const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  conceptual: "مفاهيمي",
  linking: "ربط",
  applied: "تطبيقي",
  analytical: "تحليلي",
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "بانتظار الاعتماد",
  approved: "معتمد",
  rejected: "مرفوض",
};

export const MASTERY_LABELS: Record<MasteryStatus, string> = {
  mastered: "متقن",
  partial: "فهم جزئي",
  gap: "فجوة تعلّم",
  unassessed: "لم يُقيَّم",
};

export interface GapTypeInfo {
  label: string;
  description: string;
  /** لون التمييز (HEX) المتوافق مع tailwind.config.ts. */
  color: string;
  /** نوع السؤال الذي يقيس هذا البُعد. */
  measuredBy: QuestionKind;
}

export const GAP_TYPE_INFO: Record<GapType, GapTypeInfo> = {
  concept_misunderstanding: {
    label: "عدم فهم المفهوم",
    description: "لا يستطيع الطالب شرح الفكرة الأساسية بأسلوبه.",
    color: "#ef4444",
    measuredBy: "conceptual",
  },
  weak_linking: {
    label: "ضعف الربط",
    description: "يفهم الفكرة منفردة لكنه لا يربطها بالمفاهيم السابقة.",
    color: "#f59e0b",
    measuredBy: "linking",
  },
  weak_application: {
    label: "ضعف التطبيق",
    description: "يعرف النظرية لكنه يتعثر عند استخدامها في مسألة أو مثال.",
    color: "#8b5cf6",
    measuredBy: "applied",
  },
  analysis_difficulty: {
    label: "صعوبة التحليل",
    description: "يتعثر في المقارنة والتعليل وتفسير الأسباب.",
    color: "#0891b2",
    measuredBy: "analytical",
  },
};

export const REMEDIAL_STEP_LABELS: Record<RemedialStepKind, string> = {
  prerequisite_review: "مراجعة المتطلب السابق",
  simple_explanation: "شرح مبسّط",
  worked_example: "مثال محلول",
  linking_map: "خريطة الربط",
  practice_task: "مهمة تطبيقية",
  analysis_task: "مهمة تحليلية",
  check_question: "سؤال تحقق",
};

export const REMEDIAL_STATUS_LABELS: Record<RemedialPlanStatus, string> = {
  assigned: "مُسندة",
  in_progress: "قيد التنفيذ",
  completed: "مكتملة",
  verified: "تم التحقق",
  verification_failed: "لم ينجح التحقق",
};

export const RISK_LABELS: Record<RiskLevel, string> = {
  low: "منخفض",
  moderate: "متوسط",
  high: "مرتفع",
  critical: "حرج",
};

export const LEARNER_PROFILE_LABELS: Record<LearnerProfile, string> = {
  mastered: "متقن",
  core_gap: "متعثر في مفهوم أساسي",
  application_gap: "متعثر في التطبيق",
  developing: "قيد التطوّر",
};
