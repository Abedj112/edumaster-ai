/**
 * الملف الشخصي وصورة البروفايل (المخطط 6).
 *
 * - الصورة تُخزَّن كـ data URL مضغوطة في `UserAccount.avatar` (≤ 120k حرفاً ≈ 90KB) وتُقدَّم عبر
 *   `/api/profile/avatar/:userId` (لا تُضمَّن في استجابات الجلسة كي لا تتضخم).
 * - يُتحقَّق من الصيغة ومن البايتات السحرية (JPEG/PNG/WebP فعلاً) فلا تمرّ SVG ولا ملفات مُقنَّعة.
 * - رؤية صورة مستخدم آخر مقصورة على من يتفاعل معه داخل المنصة (مدرس ↔ طلبة مجموعته)، وضمان الجودة للجميع.
 */

import { avatarUrlFor } from "@/lib/avatarUrl";
import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, UserAccount } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

export const AVATAR_MAX_CHARS = 120_000;
const AVATAR_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export interface DecodedAvatar {
  mime: "image/jpeg" | "image/png" | "image/webp";
  bytes: Buffer;
}

/** يفكّ data URL ويتحقق من أن البايتات تطابق الصيغة المعلنة. يعيد null إن لم تصلح. */
export function decodeAvatar(dataUrl: string): DecodedAvatar | null {
  const match = AVATAR_PATTERN.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] as DecodedAvatar["mime"];
  const bytes = Buffer.from(match[2] ?? "", "base64");
  if (bytes.length < 12) return null;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  const ok = (mime === "image/jpeg" && isJpeg) || (mime === "image/png" && isPng) || (mime === "image/webp" && isWebp);
  return ok ? { mime, bytes } : null;
}

/** null = إزالة الصورة؛ نص = data URL صالح؛ غير ذلك يرمي 400/413. */
export function cleanAvatar(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new ApiError("الصورة غير صالحة", 400);
  if (value.length > AVATAR_MAX_CHARS) throw new ApiError("الصورة كبيرة جداً. اختر صورة أصغر", 413);
  if (!decodeAvatar(value)) throw new ApiError("صيغة الصورة غير مدعومة (JPG أو PNG أو WebP فقط)", 400);
  return value;
}

/** هل يحق للمشاهد (مستخدم مسجَّل) رؤية صورة المستخدم المستهدف؟ */
export function canViewAvatar(db: EduMasterDatabase, viewer: UserAccount, target: UserAccount): boolean {
  if (viewer.id === target.id || viewer.role === "qa_admin") return true;
  if (isTeacherRole(viewer.role) && target.role === "student") {
    return db.sections.some((section) => section.teacherId === viewer.teacherId && section.studentIds.includes(target.studentId ?? "\u0000"));
  }
  if (viewer.role === "student" && isTeacherRole(target.role)) {
    return db.sections.some((section) => section.teacherId === target.teacherId && section.studentIds.includes(viewer.studentId ?? "\u0000"));
  }
  return false;
}

export interface ProfileView {
  id: string;
  displayName: string;
  email: string;
  role: UserAccount["role"];
  roleLabel: string;
  studentNumber: string | null;
  avatarUrl: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  /** بيانات أساسية حسب الدور تُعرض في نافذة الملف. */
  details: Array<{ label: string; value: string }>;
}

const ROLE_LABELS: Record<UserAccount["role"], string> = { student: "طالب", instructor: "مدرس مساق", dept_head: "رئيس القسم", qa_admin: "ضمان الجودة" };

export function buildProfile(db: EduMasterDatabase, user: UserAccount): ProfileView {
  const details: ProfileView["details"] = [];
  if (user.role === "student") {
    const sections = db.sections.filter((section) => section.studentIds.includes(user.studentId ?? "\u0000"));
    if (user.studentNumber) details.push({ label: "الرقم الجامعي", value: user.studentNumber });
    const departmentNames = [...new Set(sections.map((section) => db.departments.find((d) => d.id === db.courses.find((c) => c.id === section.courseId)?.departmentId)?.name).filter((name): name is string => Boolean(name)))];
    if (departmentNames.length > 0) details.push({ label: "القسم", value: departmentNames.join("، ") });
    details.push({ label: "عدد المجموعات", value: String(sections.length) });
    if (sections.length > 0) {
      details.push({
        label: "مجموعاتي",
        value: sections.map((section) => `${section.name?.trim() || section.code} (${section.courseCode?.trim() || db.courses.find((c) => c.id === section.courseId)?.code || ""})`).join("، "),
      });
    }
  } else if (isTeacherRole(user.role)) {
    const teacher = db.teachers.find((item) => item.id === user.teacherId);
    const sections = db.sections.filter((section) => section.teacherId === user.teacherId);
    const department = teacher ? db.departments.find((item) => item.id === teacher.departmentId) : undefined;
    if (department) details.push({ label: "القسم", value: department.name });
    details.push({ label: "عدد المجموعات", value: String(sections.length) });
    details.push({ label: "إجمالي الطلبة", value: String(new Set(sections.flatMap((section) => section.studentIds)).size) });
  } else {
    const department = db.departments.find((item) => item.id === user.departmentId);
    if (department) details.push({ label: "القسم المشرف عليه", value: department.name });
  }
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    studentNumber: user.studentNumber,
    avatarUrl: avatarUrlFor(user),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    details,
  };
}
