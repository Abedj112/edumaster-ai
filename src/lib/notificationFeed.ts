/**
 * عرض موحّد للإشعارات في «مركز الإشعارات» (الويدج العائم أسفل اليسار) لكل الأدوار:
 *  - الطالب: إشعاراته الشخصية (علاجي، مادة، كويز، غياب، رسالة…) وهي قابلة للحذف (يؤرشف الخادم نسخة قبل الحذف).
 *  - المدرس: ما يصله من الطلبة (رسائلهم وردودهم) من سجل المراسلات؛ هذا السجل «إلحاق فقط» ثابت الختم فلا يُحذف،
 *    ويُعلَّم مقروءاً فقط (deletable=false).
 * دوال خالصة بلا أي كتابة.
 */

import type { EduMasterDatabase, ID, NotificationKind, StudentNotification } from "@/types/edumaster";

export interface NotificationItem {
  id: ID;
  title: string;
  message: string;
  /** اسم المساق (أو المجموعة) المرتبط بالإشعار. */
  courseName: string;
  senderName: string;
  kind: NotificationKind;
  createdAt: string;
  readAt: string | null;
  conceptId: ID | null;
  planId: ID | null;
  /** هل يستطيع صاحبه حذفه؟ (إشعارات الطالب: نعم · سجل مراسلات المدرس: لا). */
  deletable: boolean;
}

function courseNameOf(db: EduMasterDatabase, courseId: ID): string {
  const course = db.courses.find((item) => item.id === courseId);
  return course ? course.name : "";
}

function newestFirst(a: { createdAt: string }, b: { createdAt: string }): number {
  return b.createdAt.localeCompare(a.createdAt);
}

/** إشعار الطالب كاملاً (الواجهات القديمة تعتمد على messageId وغيره) + اسم المساق وعلم القابلية للحذف. */
export type StudentFeedItem = StudentNotification & { courseName: string; deletable: true };

export function studentFeed(db: EduMasterDatabase, studentId: ID): StudentFeedItem[] {
  return db.notifications
    .filter((note) => note.studentId === studentId)
    .map((note): StudentFeedItem => ({ ...note, courseName: courseNameOf(db, note.courseId), deletable: true }))
    .sort(newestFirst);
}

/** `teacherId = null` (رمز البرمجة) يرى كل الوارد؛ وإلا وارد هذا المدرس فقط. */
export function teacherFeed(db: EduMasterDatabase, teacherId: ID | null): NotificationItem[] {
  return db.messages
    .filter((message) => message.direction === "in" && (teacherId === null || message.teacherId === teacherId))
    .map(
      (message): NotificationItem => ({
        id: message.id,
        title: message.title,
        message: message.body,
        courseName: courseNameOf(db, message.courseId),
        senderName: message.senderName,
        kind: "message",
        createdAt: message.createdAt,
        readAt: message.readByTeacherAt,
        conceptId: null,
        planId: null,
        deletable: false,
      }),
    )
    .sort(newestFirst);
}

export function unreadCount(items: ReadonlyArray<{ readAt: string | null }>): number {
  return items.filter((item) => item.readAt === null).length;
}
