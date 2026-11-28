/**
 * GET    /api/notifications   ← الطالب: إشعاراته (الأحدث أولاً) + غير المقروء + ردوده · المدرس: وارد الطلبة الظاهر في مركز إشعاراته.
 * POST   /api/notifications   { id?: string, all?: boolean } ← تعليم كمقروء.
 * DELETE /api/notifications   ← الطالب: حذف كل إشعاراته هو (تُؤرشَف نسخة قبل الحذف) · المدرس: إخفاء كل وارده من المركز
 *                               (تُؤرشَف نسخة قبل الإخفاء، وتبقى الرسائل في «سجل الرسائل» المختوم).
 * كل مستخدم يرى ويعدّل ما يخصه فقط. حذف إشعار واحد: DELETE /api/notifications/[id].
 */

import { notificationsBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { isTeacherRole } from "@/lib/roles";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { clearTeacherNotifications, markRepliesRead, studentReplies, studentSent } from "@/lib/messages";
import { studentFeed, teacherFeed, unreadCount } from "@/lib/notificationFeed";
import { errorResponse, guardedUpdate } from "@/lib/mutate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function studentIdOf(principal: Awaited<ReturnType<typeof requireRole>> & { ok: true }): string | null {
  return principal.principal.kind === "user" ? principal.principal.user.studentId : null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind === "user" && isTeacherRole(guard.principal.user.role)) {
    const notifications = teacherFeed(guard.db, guard.principal.user.teacherId);
    return json({ notifications, unread: unreadCount(notifications), replies: [], sent: [], role: "instructor" });
  }
  const studentId = studentIdOf(guard);
  if (!studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");
  const notifications = studentFeed(guard.db, studentId);
  return json({ notifications, unread: unreadCount(notifications), replies: studentReplies(guard.db, studentId), sent: studentSent(guard.db, studentId), role: "student" });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const isTeacher = guard.principal.kind === "user" && isTeacherRole(guard.principal.user.role);
  const studentId = isTeacher ? null : studentIdOf(guard);
  if (!isTeacher && !studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "جسم الطلب يجب أن يكون كائناً");
  const gate = parseBody(body.value, notificationsBody);
  if (!gate.ok) return gate.response;
  const id = typeof body.value.id === "string" ? body.value.id : null;
  const all = body.value.all === true;
  if (!id && !all) return fail(400, "أرسل id أو all=true");

  if (isTeacher) {
    const teacherId = guard.principal.kind === "user" ? guard.principal.user.teacherId : null;
    if (!teacherId) return fail(403, "التعليم لحساب المدرس فقط");
    try {
      const result = await guardedUpdate((draft) => markRepliesRead(draft, teacherId, all ? "all" : [id as string]), { recomputeQa: false });
      return json({ ok: true, updated: result.value });
    } catch (error) {
      return errorResponse(error, "تعذّر تحديث الإشعارات");
    }
  }

  try {
    const result = await guardedUpdate(
      (draft) => {
        const stamp = new Date().toISOString();
        let changed = 0;
        for (const note of draft.notifications) {
          if (note.studentId !== studentId || note.readAt !== null) continue;
          if (all || note.id === id) {
            note.readAt = stamp;
            changed += 1;
          }
        }
        return changed;
      },
      { recomputeQa: false },
    );
    if (id && result.value === 0 && !all) {
      const exists = guard.db.notifications.some((note) => note.id === id && note.studentId === studentId);
      if (!exists) return fail(404, "التنبيه غير موجود");
    }
    return json({ ok: true, updated: result.value });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث التنبيه");
  }
}

/**
 * حذف كل إشعارات الحساب الحالي. الطالب: تُؤرشَف نسخة منها في Neon ثم تُحذف.
 * المدرس/رئيس القسم: يُخفى كل واردٍ له من المركز بعد أرشفة نسخة منه (الرسائل تبقى في السجل المختوم).
 * يعود العدّاد المحدَّث (دائماً 0 بعد الحذف الكامل).
 */
export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind === "user" && isTeacherRole(guard.principal.user.role)) {
    const teacherId = guard.principal.user.teacherId;
    if (!teacherId) return fail(403, "الحساب غير مرتبط بسجل مدرس");
    try {
      const archived = new Set<string>();
      const result = await guardedUpdate((draft) => clearTeacherNotifications(draft, teacherId, "all", archived), { recomputeQa: false, archiveTeacherClearedIds: archived });
      return json({ ok: true, deleted: result.value, unread: 0, revision: result.revision });
    } catch (error) {
      return errorResponse(error, "تعذّر حذف الإشعارات");
    }
  }
  const studentId = studentIdOf(guard);
  if (!studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");
  try {
    const removable = new Set<string>();
    const result = await guardedUpdate(
      (draft) => {
        const keep = [];
        for (const note of draft.notifications) {
          if (note.studentId === studentId) removable.add(note.id);
          else keep.push(note);
        }
        draft.notifications = keep;
        return removable.size;
      },
      { recomputeQa: false, removableNotificationIds: removable },
    );
    return json({ ok: true, deleted: result.value, unread: 0, revision: result.revision });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الإشعارات");
  }
}
