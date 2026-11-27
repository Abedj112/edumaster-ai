/**
 * PATCH /api/anon-questions/:id { status: "new"|"answered"|"dismissed" } (المدرس فقط) → يعلّم السؤال.
 */

import { anonStatusBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { setAnonStatus, toAnonView } from "@/lib/anonQuestions";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "التعليم لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, anonStatusBody);
  if (!gate.ok) return gate.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    const { value } = await guardedUpdate((draft) => toAnonView(setAnonStatus(draft, id, (body.value as Record<string, unknown>).status, teacherId)), { recomputeQa: false });
    return json({ ok: true, question: value });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث السؤال");
  }
}
