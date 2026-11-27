/**
 * GET   /api/questions/:id
 * PATCH /api/questions/:id  { action: approve|unapprove|reject|edit, text?, modelAnswer?, note?, teacherId? }
 *   - approve: يعتمد السؤال، ويُنشر فوراً إن كان مفهومه داخل النطاق المعتمد.
 *   - edit: يغيّر النص ويُلغي الاعتماد السابق (يلزم اعتماد جديد).
 */

import { questionPatchBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { denyCourseRead, denyCourseWrite } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { applyQuestionAction, isQuestionAction } from "@/lib/teacherActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const question = guard.db.questions.find((item) => item.id === id);
  if (!question) return fail(404, "السؤال غير موجود");
  const forbidden = denyCourseRead(guard, question.courseId);
  if (forbidden) return forbidden;
  return json({ question });
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, questionPatchBody);
  if (!gate.ok) return gate.response;
  const { action, text, modelAnswer, note, teacherId } = body.value;
  if (!isQuestionAction(action)) return fail(400, "الإجراء غير صالح (approve|unapprove|reject|edit)");

  const { id } = await context.params;

  const idCheck = parseIdParam(id);

  if (!idCheck.ok) return idCheck.response;
  const target = guard.db.questions.find((item) => item.id === id);
  if (!target) return fail(404, "السؤال غير موجود");
  const forbidden = denyCourseWrite(guard, target.courseId);
  if (forbidden) return forbidden;
  const actingTeacher = guard.principal.kind === "user" ? guard.principal.user.teacherId : teacherId;
  try {
    const { value, revision } = await guardedUpdate((draft) => {
      const question = draft.questions.find((item) => item.id === id);
      if (!question) throw new ApiError("السؤال غير موجود", 404);
      applyQuestionAction(draft, question, { action, text, modelAnswer, note, teacherId: actingTeacher }, new Date());
      return structuredClone(question);
    });
    return json({ ok: true, revision, question: value });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث السؤال");
  }
}
