/** حالة المجموعة (نشطة/مؤرشفة/محذوفة) وحارس الكتابة. وحدة صغيرة بلا اعتماديات ثقيلة لتفادي الدوران بين الملفات. */

import { ApiError } from "@/lib/mutate";
import type { Section } from "@/types/edumaster";

export type GroupLifecycleStatus = "active" | "archived" | "deleted";

export function sectionStatus(section: Pick<Section, "archivedAt" | "deletedAt">): GroupLifecycleStatus {
  if (section.deletedAt) return "deleted";
  return section.archivedAt ? "archived" : "active";
}

export function isActiveSection(section: Pick<Section, "archivedAt" | "deletedAt">): boolean {
  return sectionStatus(section) === "active";
}

/** يضمن أن المجموعة نشطة لعملية كتابة؛ المؤرشفة للقراءة فقط (409) والمحذوفة غير موجودة (404). */
export function assertWritableSection<T extends Pick<Section, "archivedAt" | "deletedAt">>(section: T): T {
  const status = sectionStatus(section);
  if (status === "deleted") throw new ApiError("المجموعة غير موجودة", 404);
  if (status === "archived") throw new ApiError("هذه المجموعة مؤرشفة (للقراءة فقط). استعدها من الأرشيف أولاً", 409, { code: "group_archived" });
  return section;
}
