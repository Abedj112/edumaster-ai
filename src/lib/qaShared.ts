/**
 * ثوابت وعتبات لوحة ضمان الجودة المشتركة بين الخادم والمتصفح (بلا أي استيراد من الخادم).
 */

/** محقَّق: ≥ 75%. */
export const CLO_ACHIEVED_FROM = 75;
/** يحتاج متابعة: 60–74%. وما دونه يتطلب تدخلاً. */
export const CLO_FOLLOW_UP_FROM = 60;

export type CloStatus = "achieved" | "follow_up" | "intervention";

export const CLO_STATUS_LABELS: Record<CloStatus, string> = {
  achieved: "محقَّق",
  follow_up: "يحتاج متابعة",
  intervention: "يتطلب تدخلاً",
};

export function cloStatusOf(attainment: number): CloStatus {
  if (attainment >= CLO_ACHIEVED_FROM) return "achieved";
  if (attainment >= CLO_FOLLOW_UP_FROM) return "follow_up";
  return "intervention";
}

