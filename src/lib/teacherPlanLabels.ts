/** تسميات الخطط العلاجية الآمنة للمتصفح (بلا استيراد من الخادم). */
import type { TeacherPlanActionKind } from "@/types/edumaster";

export const ACTION_KIND_LABELS: Record<TeacherPlanActionKind, string> = {
  reteach: "إعادة شرح",
  practice: "تدريب للطلبة",
  outreach: "تواصل مع الطلبة",
  attendance_followup: "متابعة الغياب",
  quiz_review: "مراجعة الكويز",
};
