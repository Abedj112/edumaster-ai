/**
 * إدارة المجموعة بعد إنشائها: صورة الغلاف واللون، وإخراج طالب من المجموعة مع حفظ سجلّه السابق سليماً.
 */

import { ApiError } from "@/lib/mutate";
import { GROUP_COVER_COLORS, type EduMasterDatabase, type GroupCoverColor, type ID, type Section } from "@/types/edumaster";

/** أقصى طول لنص data URL (≈ 160KB من الصورة). تضغطها الواجهة قبل الإرسال إلى ≈ 40KB. */
export const COVER_IMAGE_MAX_CHARS = 220_000;

const COVER_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function isCoverColor(value: unknown): value is GroupCoverColor {
  return typeof value === "string" && (GROUP_COVER_COLORS as readonly string[]).includes(value);
}

/** لون مستقر لمجموعة لم يختر لها المدرس لوناً. */
export function defaultCoverColor(sectionId: string): GroupCoverColor {
  let hash = 0;
  for (let index = 0; index < sectionId.length; index += 1) hash = (hash * 31 + sectionId.charCodeAt(index)) >>> 0;
  return GROUP_COVER_COLORS[hash % GROUP_COVER_COLORS.length] ?? "sky";
}

/** null = إزالة الصورة؛ نص = data URL صالح؛ غير ذلك يرمي 400. */
export function cleanCoverImage(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new ApiError("صورة الغلاف غير صالحة", 400);
  if (value.length > COVER_IMAGE_MAX_CHARS) throw new ApiError("صورة الغلاف كبيرة جداً. اختر صورة أصغر", 413);
  if (!COVER_PATTERN.test(value)) throw new ApiError("صيغة الصورة غير مدعومة (JPG أو PNG أو WebP فقط)", 400);
  return value;
}

export function applyCover(section: Section, input: { color?: unknown; image?: unknown }): void {
  if (input.color !== undefined) {
    if (!isCoverColor(input.color)) throw new ApiError(`لون غير صالح (${GROUP_COVER_COLORS.join("|")})`, 400);
    section.coverColor = input.color;
  }
  if (input.image !== undefined) {
    const image = cleanCoverImage(input.image);
    if (image === null) delete section.coverImage;
    else section.coverImage = image;
  }
}

/**
 * يُخرج الطالب من القائمة الحالية. إن كانت له محاولات في هذه الشعبة يُحفظ في formerStudentIds
 * كي يبقى سجلّه التعليمي سليماً (قاعدة سلامة المحاولات) دون أن يُحسب ضمن الشعبة.
 */
export function removeStudentFromGroup(draft: EduMasterDatabase, section: Section, studentId: ID): { name: string } {
  const index = section.studentIds.indexOf(studentId);
  const student = draft.students.find((item) => item.id === studentId);
  if (index < 0 || !student) throw new ApiError("هذا الطالب ليس في المجموعة", 404);
  section.studentIds.splice(index, 1);
  student.sectionIds = student.sectionIds.filter((id) => id !== section.id);
  if (draft.attempts.some((attempt) => attempt.sectionId === section.id && attempt.studentId === studentId)) {
    section.formerStudentIds = Array.from(new Set([...(section.formerStudentIds ?? []), studentId]));
  }
  return { name: student.name };
}
