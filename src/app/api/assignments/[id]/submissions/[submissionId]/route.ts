/**
 * PATCH /api/assignments/:id/submissions/:submissionId  (المدرس المالك فقط) { grade: number | null, feedback?: string }
 *   يحفظ الدرجة (0..الدرجة العظمى) وملاحظة المدرس فوراً، ويخطر الطالب عند وضع درجة جديدة.
 */

import { assignmentGradeBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { buildTeacherAssignmentDetail, gradeSubmission } from "@/lib/assignments";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string; submissionId: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "التقييم لحساب المدرس فقط");
  const user = guard.principal.user;
  const teacherId = user.teacherId as string;
  const limit = checkRateLimit(`assignment-grade:${user.id}`, 1200, 60 * 60_000);
  if (!limit.allowed) return fail(429, "حفظت تقييمات كثيرة خلال وقت قصير، حاول لاحقاً");
  const { id, submissionId } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const subCheck = parseIdParam(submissionId);
  if (!subCheck.ok) return subCheck.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, assignmentGradeBody);
  if (!gate.ok) return gate.response;
  try {
    await guardedUpdate(
      (draft) => {
        const submission = draft.assignmentSubmissions.find((item) => item.id === submissionId);
        if (!submission || submission.assignmentId !== id) throw new ApiError("التسليم غير موجود", 404);
        gradeSubmission(draft, submissionId, teacherId, { grade: gate.data.grade, feedback: gate.data.feedback ?? "" }, user.id);
      },
      { recomputeQa: false },
    );
    const fresh = await getDatabase();
    const assignment = fresh.assignments.find((item) => item.id === id);
    if (!assignment) return fail(404, "الواجب غير موجود");
    return json({ ok: true, assignment: buildTeacherAssignmentDetail(fresh, assignment, teacherId) });
  } catch (error) {
    return errorResponse(error, "تعذّر حفظ التقييم");
  }
}
