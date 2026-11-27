/** شكل المجموعة المعروض للواجهة (الكود يُضمَّن لمدرس المجموعة فقط). */

import { avatarUrlFor } from "@/lib/avatarUrl";
import { defaultCoverColor, isCoverColor } from "@/lib/groupManage";
import type { EduMasterDatabase, GroupCoverColor, Section } from "@/types/edumaster";
import { isTeacherRole } from "@/lib/roles";

export interface GroupView {
  id: string;
  code: string;
  name: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  teacherName: string;
  /** صورة بروفايل المدرس إن وضعها. */
  teacherAvatarUrl: string | null;
  studentCount: number;
  capacity: number;
  inviteEnabled: boolean;
  createdAt: string;
  /** كود الانضمام — null لغير مدرس المجموعة. */
  inviteCode: string | null;
  /** لون البطاقة (دائماً موجود) وصورة الغلاف إن وُضعت (تُضمَّن لمدرس المجموعة وطلبتها فقط). */
  coverColor: GroupCoverColor;
  coverImage: string | null;
  /** دورة الحياة: نشطة أو مؤرشفة (للقراءة فقط). المحذوفة لا تُعرض أبداً. */
  status: "active" | "archived";
  archivedAt: string | null;
  /** للطالب: هل أخفى هذه المجموعة من قائمته الشخصية؟ */
  hidden: boolean;
}

/** عضو في المجموعة كما يراه مدرسها. */
export interface GroupMember {
  id: string;
  name: string;
  studentNumber: string;
  email: string;
  /** صورة بروفايل الطالب إن وضعها (رابط محمي بالتحقق من الصلاحية). */
  avatarUrl: string | null;
}

export function buildGroupViews(db: EduMasterDatabase, sections: readonly Section[], includeCode: boolean, includeCover: boolean = includeCode, hiddenIds: ReadonlySet<string> = new Set()): GroupView[] {
  return sections
    .filter((section) => !section.deletedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((section) => {
      const course = db.courses.find((item) => item.id === section.courseId);
      const teacher = db.teachers.find((item) => item.id === section.teacherId);
      return {
        id: section.id,
        code: section.code,
        name: section.name?.trim() || section.code,
        courseId: section.courseId,
        courseCode: section.courseCode?.trim() || course?.code || "",
        courseName: section.courseName?.trim() || course?.name || "",
        teacherName: teacher?.name ?? "",
        teacherAvatarUrl: avatarUrlFor(db.users.find((user) => user.teacherId === section.teacherId && isTeacherRole(user.role)) ?? { id: "", avatar: undefined, avatarUpdatedAt: undefined }),
        studentCount: section.studentIds.length,
        capacity: section.capacity,
        inviteEnabled: section.inviteEnabled !== false,
        createdAt: section.createdAt,
        inviteCode: includeCode ? section.groupCode : null,
        coverColor: isCoverColor(section.coverColor) ? section.coverColor : defaultCoverColor(section.id),
        coverImage: includeCover ? (section.coverImage ?? null) : null,
        status: section.archivedAt ? "archived" : "active",
        archivedAt: section.archivedAt ?? null,
        hidden: hiddenIds.has(section.id),
      };
    });
}

/** قائمة أعضاء المجموعة مرتبة بالاسم (لمدرسها فقط). */
export function buildGroupMembers(db: EduMasterDatabase, section: Section): GroupMember[] {
  return section.studentIds
    .map((id) => db.students.find((student) => student.id === id))
    .filter((student): student is NonNullable<typeof student> => Boolean(student))
    .map((student) => ({
      id: student.id,
      name: student.name,
      studentNumber: student.studentNumber,
      email: student.email,
      avatarUrl: avatarUrlFor(db.users.find((user) => user.studentId === student.id && user.role === "student") ?? { id: "", avatar: undefined, avatarUpdatedAt: undefined }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}
