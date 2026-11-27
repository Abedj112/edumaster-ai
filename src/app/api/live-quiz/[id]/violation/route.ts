/**
 * POST /api/live-quiz/:id/violation  (طالب المجموعة فقط)
 * يسجّل أن الطالب غادر صفحة الكويز أثناء الاختبار (تبديل تبويب/نافذة أو محاولة خروج).
 * بعد QUIZ_MAX_VIOLATIONS مخالفات يُقفل الكويز عليه ولا تُقبل إجاباته. لا يحمل الطلب أي بيانات من العميل.
 */

import { parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { buildStudentQuizView, recordViolation } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "التسجيل لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  const limit = checkRateLimit(`quiz-violation:${studentId}`, 60, 60_000);
  if (!limit.allowed) return fail(429, "طلبات كثيرة بسرعة");
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    const { value } = await guardedUpdate((draft) => recordViolation(draft, studentId, id), { recomputeQa: false });
    const fresh = await getDatabase();
    const quiz = fresh.liveQuizzes.find((item) => item.id === id);
    return json({ ok: true, ...value, quiz: quiz ? buildStudentQuizView(fresh, quiz, studentId) : null });
  } catch (error) {
    return errorResponse(error, "تعذّر تسجيل المخالفة");
  }
}
