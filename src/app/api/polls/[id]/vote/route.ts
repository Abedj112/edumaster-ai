/**
 * POST /api/polls/:id/vote  { optionId }  (طالب المجموعة فقط)
 * صوت واحد لكل طالب؛ يمكنه تغييره ما دام الاستطلاع مفتوحاً.
 */

import { pollVoteBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { buildStudentPollView, castVote } from "@/lib/polls";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "التصويت لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  const limit = checkRateLimit(`poll-vote:${studentId}`, 60, 60_000);
  if (!limit.allowed) return fail(429, "محاولات تصويت كثيرة، انتظر لحظة");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, pollVoteBody);
  if (!gate.ok) return gate.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate((draft) => castVote(draft, studentId, id, (body.value as Record<string, unknown>).optionId), { recomputeQa: false });
    const fresh = await getDatabase();
    const poll = fresh.polls.find((item) => item.id === id);
    return poll ? json({ ok: true, poll: buildStudentPollView(fresh, poll, studentId) }) : fail(404, "الاستطلاع غير موجود");
  } catch (error) {
    return errorResponse(error, "تعذّر حفظ صوتك");
  }
}
