/** عرض أنواع الإشعارات في الواجهة (تسمية + نغمة لونية من نغمات المنصة الحالية). */
import type { Tone } from "@/components/cards";
import type { NotificationKind } from "@/types/edumaster";

export const KIND_LABELS: Record<NotificationKind, string> = {
  remedial_alert: "تنبيه علاجي",
  lecture_update: "مادة/محاضرة",
  quiz_launched: "كويز",
  poll_launched: "استطلاع",
  group_update: "تحديث المجموعة",
  absence: "غياب",
  message: "رسالة",
  online_lecture: "محاضرة إلكترونية",
  assignment: "واجب",
};

export const KIND_TONES: Record<NotificationKind, Tone> = {
  remedial_alert: "amber",
  lecture_update: "sky",
  quiz_launched: "violet",
  poll_launched: "teal",
  group_update: "teal",
  absence: "rose",
  message: "emerald",
  online_lecture: "rose",
  assignment: "amber",
};
