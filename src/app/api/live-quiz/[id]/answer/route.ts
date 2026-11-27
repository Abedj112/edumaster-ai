/**
 * POST /api/live-quiz/:id/answer  { questionId, choice }  (طالب المجموعة فقط)
 * إجابة نهائية؛ تُعاد الإجابة الصحيحة فوراً مع النتيجة (تغذية راجعة لحظية).
 */

import { liveQuizAnswerBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { buildStudentQuizView, submitAnswer } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الإجابة لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  const limit = checkRateLimit(`quiz-answer:${studentId}`, 120, 60_000);
  if (!limit.allowed) return fail(429, "إجابات كثيرة بسرعة، انتظر لحظة");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, liveQuizAnswerBody);
  if (!gate.ok) return gate.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    const { value } = await guardedUpdate((draft) => submitAnswer(draft, studentId, id, body.value && (body.value as Record<string, unknown>).questionId, (body.value as Record<string, unknown>).choice), { recomputeQa: false });
    const fresh = await getDatabase();
    const quiz = fresh.liveQuizzes.find((item) => item.id === id);
    return json({ ok: true, correct: value.answer.correct, correctIndex: value.correctIndex, quiz: quiz ? buildStudentQuizView(fresh, quiz, studentId) : null });
  } catch (error) {
    return errorResponse(error, "تعذّر حفظ إجابتك");
  }
}
