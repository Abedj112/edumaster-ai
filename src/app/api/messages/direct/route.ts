/**
 * POST /api/messages/direct { sectionId, text, title? }  (الطالب) → رسالة مبادَرة إلى مدرس مجموعته.
 * تصل إلى المدرس وحده (ولا يراها أي طالب آخر)، وتُحفظ في السجل الدائم غير القابل للحذف، وتُبَثّ للمدرس لحظياً.
 */

import { messageDirectBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { sendStudentMessage } from "@/lib/messages";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الإرسال لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  const userId = guard.principal.user.id;
  const burst = checkRateLimit(`message-direct:${userId}`, 6, 60_000);
  const hourly = checkRateLimit(`message-direct-hour:${userId}`, 40, 60 * 60_000);
  if (!burst.allowed || !hourly.allowed) return fail(429, "أرسلت رسائل كثيرة خلال وقت قصير، انتظر قليلاً");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, messageDirectBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate((draft) => structuredClone(sendStudentMessage(draft, studentId, userId, { sectionId: values.sectionId, text: values.text, title: values.title })), { recomputeQa: false });
    return json({ ok: true, message: { id: value.id, sectionId: value.sectionId, title: value.title, text: value.body, createdAt: value.createdAt } }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال الرسالة");
  }
}
