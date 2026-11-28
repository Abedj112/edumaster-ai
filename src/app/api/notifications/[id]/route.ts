/**
 * DELETE /api/notifications/:id ← حذف إشعار واحد يخص الحساب الحالي وحده (تُؤرشَف نسخة منه في Neon قبل الحذف).
 *   الطالب: حذف فعلي لإشعاره · المدرس/رئيس القسم: إخفاء وارد الطالب من المركز بعد أرشفته (تبقى الرسالة في «سجل الرسائل» المختوم).
 * يعيد العدّاد المحدَّث (`unread`) ليتحدّث الويدج فوراً دون إعادة تحميل.
 * إشعار حساب آخر ⇒ 404 (لا يُكشف وجوده).
 */

import { parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { isTeacherRole } from "@/lib/roles";
import { fail, json } from "@/lib/http";
import { clearTeacherNotifications } from "@/lib/messages";
import { teacherFeed, unreadCount } from "@/lib/notificationFeed";
import { errorResponse, guardedUpdate } from "@/lib/mutate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;

  if (guard.principal.kind === "user" && isTeacherRole(guard.principal.user.role)) {
    const teacherId = guard.principal.user.teacherId;
    if (!teacherId) return fail(403, "الحساب غير مرتبط بسجل مدرس");
    if (!teacherFeed(guard.db, teacherId).some((item) => item.id === id)) return fail(404, "الإشعار غير موجود");
    try {
      const archived = new Set<string>();
      const result = await guardedUpdate(
        (draft) => {
          const deleted = clearTeacherNotifications(draft, teacherId, [id], archived);
          return { deleted, unread: unreadCount(teacherFeed(draft, teacherId)) };
        },
        { recomputeQa: false, archiveTeacherClearedIds: archived },
      );
      if (result.value.deleted === 0) return fail(404, "الإشعار غير موجود");
      return json({ ok: true, deleted: result.value.deleted, unread: result.value.unread, revision: result.revision });
    } catch (error) {
      return errorResponse(error, "تعذّر حذف الإشعار");
    }
  }

  const studentId = guard.principal.kind === "user" ? guard.principal.user.studentId : null;
  if (!studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");

  if (!guard.db.notifications.some((note) => note.id === id && note.studentId === studentId)) return fail(404, "الإشعار غير موجود");

  try {
    const removable = new Set<string>();
    const result = await guardedUpdate(
      (draft) => {
        const target = draft.notifications.find((note) => note.id === id && note.studentId === studentId);
        if (!target) return { deleted: 0, unread: draft.notifications.filter((note) => note.studentId === studentId && note.readAt === null).length };
        removable.add(target.id);
        draft.notifications = draft.notifications.filter((note) => note.id !== target.id);
        return { deleted: 1, unread: draft.notifications.filter((note) => note.studentId === studentId && note.readAt === null).length };
      },
      { recomputeQa: false, removableNotificationIds: removable },
    );
    if (result.value.deleted === 0) return fail(404, "الإشعار غير موجود");
    return json({ ok: true, deleted: result.value.deleted, unread: result.value.unread, revision: result.revision });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الإشعار");
  }
}
