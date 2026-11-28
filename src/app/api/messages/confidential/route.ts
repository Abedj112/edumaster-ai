/**
 * الرسائل الخاصة إلى رئيس القسم («اسأل بسرية»): معرَّفة بالاسم دائماً، ولا يوجد إرسال مجهول.
 *  GET  /api/messages/confidential           رئيس القسم فقط → كل الرسائل (الأحدث أولاً) باسم كل طالب ورقمه + عدد الجديد.
 *  GET  /api/messages/confidential?mine=1    الطالب → رسائله هو وردودها فقط.
 *  POST /api/messages/confidential           الطالب → { subject, text } ؛ تصل باسمه ورقمه الجامعي. { anonymous: true } ⇒ 400.
 *  DELETE /api/messages/confidential         رئيس القسم فقط → حذف نهائي لكل الوارد السري (تُؤرشَف نسخة كاملة قبل الحذف).
 *  حذف رسالة واحدة: DELETE /api/messages/confidential/[id].
 * المدرس العادي وضمان الجودة ورمز الإدارة البرمجي: 403 دائماً.
 */

import { parseQuery } from "@/lib/validation";
import { mineQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireRole } from "@/lib/auth";
import { deleteAllConfidential, messagesOfStudent, sendConfidential, toDeskView, toStudentView } from "@/lib/confidential";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/* `anonymous` يُقبل بقيمة false فقط (متصفحات قديمة مفتوحة)؛ true مرفوض صراحةً أدناه. */
const sendSchema = z
  .object({
    subject: z.string().min(1).max(400),
    text: z.string().min(1).max(20_000),
    anonymous: z.literal(false).optional(),
  })
  .strict();

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["dept_head", "student"]);
  if (!guard.ok) return guard.response;
  const { principal, db } = guard;
  if (principal.kind !== "user") return fail(403, "الرسائل السرية لرئيس القسم والطالب المرسِل فقط", { code: "forbidden" });
  const user = principal.user;

  if (user.role === "dept_head") {
    const messages = [...db.confidentialMessages].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json({ ok: true, messages: messages.map(toDeskView), newCount: messages.filter((item) => item.status === "new").length });
  }
  const query = parseQuery(request, mineQuery);
  if (!query.ok) return query.response;
  if (user.role === "student" && user.studentId && query.data.mine === "1") {
    return json({ ok: true, messages: messagesOfStudent(db, user.studentId).map(toStudentView) });
  }
  return fail(403, "هذه الرسائل لرئيس القسم وحده", { code: "forbidden" });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["dept_head"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "الرسائل السرية لرئيس القسم فقط", { code: "forbidden" });
  const limited = checkRateLimit(`confidential-desk:${guard.principal.user.id}`, 60, 60_000);
  if (!limited.allowed) return fail(429, "طلبات كثيرة، حاول بعد قليل");
  try {
    const removable = new Set<string>();
    const { value, revision } = await guardedUpdate((draft) => deleteAllConfidential(draft, removable), { recomputeQa: false, removableConfidentialIds: removable });
    return json({ ok: true, deleted: value, newCount: 0, revision });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الرسائل");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الإرسال لحساب الطالب فقط");
  const user = guard.principal.user;
  /* حدود المعدل في الذاكرة بمفتاح الحساب (لا تُكتب في القاعدة). */
  const burst = checkRateLimit(`confidential:${user.id}`, 3, 60_000);
  const hourly = checkRateLimit(`confidential-hour:${user.id}`, 12, 60 * 60_000);
  if (!burst.allowed || !hourly.allowed) return fail(429, "أرسلت رسائل كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (isRecord(body.value) && body.value.anonymous === true) return fail(400, "الإرسال المجهول غير متاح: تصل الرسالة باسمك ورقمك الجامعي إلى رئيس القسم وحده", { code: "anonymous_removed" });
  const parsed = sendSchema.safeParse(body.value);
  if (!parsed.success) return fail(400, "بيانات الرسالة غير صالحة (العنوان والنص مطلوبان)");
  try {
    const { value } = await guardedUpdate((draft) => sendConfidential(draft, user, { subject: parsed.data.subject, text: parsed.data.text }), { recomputeQa: false });
    return json({ ok: true, message: toStudentView(value.message) }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال الرسالة");
  }
}
