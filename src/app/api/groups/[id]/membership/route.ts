/**
 * PATCH /api/groups/:id/membership  { action: "hide" | "unhide" }   (الطالب العضو فقط)
 *   يخفي المجموعة من قائمة الطالب الشخصية (أرشفة شخصية) أو يعيدها. لا يغيّر شيئاً في المجموعة نفسها ولا عند غيره.
 *   الحذف النهائي للمجموعة للمدرس وحده (PATCH /api/groups/:id).
 */

import { membershipBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { setStudentHidden } from "@/lib/groupLifecycle";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "حسابك غير مرتبط بسجل طالب");
  const studentId = guard.principal.user.studentId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value) || (body.value.action !== "hide" && body.value.action !== "unhide")) return fail(400, "الإجراء غير صالح (hide|unhide)");
  const gate = parseBody(body.value, membershipBody);
  if (!gate.ok) return gate.response;
  const hidden = body.value.action === "hide";
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate((draft) => setStudentHidden(draft, studentId, id, hidden), { recomputeQa: false });
    return json({ ok: true, hidden });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث قائمتك");
  }
}
