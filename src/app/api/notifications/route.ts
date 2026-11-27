/**
 * GET  /api/notifications           ← إشعارات الطالب الحالي (الأحدث أولاً) + عدد غير المقروء + ردوده على رسائل المدرس.
 * POST /api/notifications           { id?: string, all?: boolean } ← تعليم كمقروء.
 * للطلبة فقط، وكل طالب يرى تنبيهاته هو فقط.
 */

import { notificationsBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { studentReplies, studentSent } from "@/lib/messages";
import { errorResponse, guardedUpdate } from "@/lib/mutate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function studentIdOf(principal: Awaited<ReturnType<typeof requireRole>> & { ok: true }): string | null {
  return principal.principal.kind === "user" ? principal.principal.user.studentId : null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const studentId = studentIdOf(guard);
  if (!studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");
  const notifications = guard.db.notifications
    .filter((note) => note.studentId === studentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return json({ notifications, unread: notifications.filter((note) => note.readAt === null).length, replies: studentReplies(guard.db, studentId), sent: studentSent(guard.db, studentId) });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const studentId = studentIdOf(guard);
  if (!studentId) return fail(403, "الحساب غير مرتبط بسجل طالب");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "جسم الطلب يجب أن يكون كائناً");
  const gate = parseBody(body.value, notificationsBody);
  if (!gate.ok) return gate.response;
  const id = typeof body.value.id === "string" ? body.value.id : null;
  const all = body.value.all === true;
  if (!id && !all) return fail(400, "أرسل id أو all=true");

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
