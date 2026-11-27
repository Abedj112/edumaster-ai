/**
 * PATCH /api/live-quiz/:id  { action: "launch" | "close" | "delete" }  (مدرس الكويز فقط)
 */

import { liveQuizActionBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { buildTeacherQuizView, closeQuiz, deleteQuiz, launchQuiz } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ACTIONS = ["launch", "close", "delete"] as const;

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "تعديل الكويز لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, liveQuizActionBody);
  if (!gate.ok) return gate.response;
  const action = body.value.action;
  if (typeof action !== "string" || !(ACTIONS as readonly string[]).includes(action)) return fail(400, `الإجراء غير صالح (${ACTIONS.join("|")})`);
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate(
      (draft) => {
        if (action === "launch") launchQuiz(draft, id, teacherId);
        else if (action === "close") closeQuiz(draft, id, teacherId);
        else deleteQuiz(draft, id, teacherId);
      },
      { recomputeQa: false },
    );
    const fresh = await getDatabase();
    const quiz = fresh.liveQuizzes.find((item) => item.id === id);
    return json({ ok: true, quiz: quiz ? buildTeacherQuizView(fresh, quiz) : null });
  } catch (error) {
    return errorResponse(error, "تعذّر تعديل الكويز");
  }
}
