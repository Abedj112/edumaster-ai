/**
 * PATCH  /api/polls/:id  { action:"close" } أو { shareResults: boolean }  (مدرس المجموعة فقط)
 * DELETE /api/polls/:id                                                   (مدرس المجموعة فقط)
 */

import { pollPatchBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { buildTeacherPollView, closePoll, deletePoll, setPollSharing } from "@/lib/polls";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, pollPatchBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate(
      (draft) => {
        if (typeof values.shareResults === "boolean") setPollSharing(draft, id, teacherId, values.shareResults);
        if (values.action === "close") closePoll(draft, id, teacherId);
        else if (typeof values.shareResults !== "boolean") throw new Error("action غير معروف");
      },
      { recomputeQa: false },
    );
    const fresh = await getDatabase();
    const poll = fresh.polls.find((item) => item.id === id);
    return poll ? json({ ok: true, poll: buildTeacherPollView(fresh, poll) }) : fail(404, "الاستطلاع غير موجود");
  } catch (error) {
    if (error instanceof Error && error.message === "action غير معروف") return fail(400, "action غير معروف (close | shareResults)");
    return errorResponse(error, "تعذّر تحديث الاستطلاع");
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate((draft) => deletePoll(draft, id, teacherId), { recomputeQa: false });
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الاستطلاع");
  }
}
