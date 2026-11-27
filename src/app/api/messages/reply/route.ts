/**
 * POST /api/messages/reply { messageId, text }  (الطالب) → ردّ على رسالة وصلته من المدرس؛ يظهر في سجل المدرس.
 */

import { messageReplyBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { postStudentReply } from "@/lib/messages";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الرد لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  const userId = guard.principal.user.id;
  const limit = checkRateLimit(`message-reply:${userId}`, 20, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أرسلت ردوداً كثيرة خلال وقت قصير، حاول لاحقاً");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, messageReplyBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate((draft) => postStudentReply(draft, studentId, userId, { messageId: values.messageId, text: values.text }), { recomputeQa: false });
    return json({ ok: true, reply: { id: value.id, parentId: value.parentId, text: value.body, createdAt: value.createdAt } }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال الرد");
  }
}
