/**
 * سجل رسائل المدرس وإشعاراته الشخصية للطلبة.
 *  GET   /api/messages[?sectionId=]       ← السجل (الأحدث أولاً) مع عدد المستلمين/المطّلعين وردود الطلبة + عدد الردود غير المقروءة.
 *  POST  /api/messages { sectionId, studentIds?, title, body }  ← رسالة شخصية إلى كل المجموعة أو طلاب محددين.
 *  PATCH /api/messages { ids?: string[], all?: true }            ← تعليم ردود الطلبة كمقروءة.
 * للمدرس فقط؛ لا يرى إلا سجل مجموعاته.
 */

import { messageMarkBody, messageSendBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { buildMessageLog, markRepliesRead, sendTeacherMessage } from "@/lib/messages";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  const teacherId = guard.principal.kind === "user" ? guard.principal.user.teacherId : null;
  const sectionId = request.nextUrl.searchParams.get("sectionId");
  if (sectionId && teacherId && !guard.db.sections.some((section) => section.id === sectionId && section.teacherId === teacherId)) {
    return fail(403, "هذه المجموعة ليست مجموعتك", { code: "not_your_group" });
  }
  return json({ ok: true, ...buildMessageLog(guard.db, teacherId, sectionId) });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الإرسال لحساب المدرس فقط");
  const { teacherId, id: userId } = { teacherId: guard.principal.user.teacherId, id: guard.principal.user.id };
  const limit = checkRateLimit(`message-send:${userId}`, 30, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أرسلت رسائل كثيرة خلال وقت قصير، حاول لاحقاً");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, messageSendBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate((draft) => sendTeacherMessage(draft, teacherId, userId, { sectionId: values.sectionId, studentIds: values.studentIds, title: values.title, body: values.body }), { recomputeQa: false });
    const fresh = await getDatabase();
    return json({ ok: true, recipients: value.recipients, ...buildMessageLog(fresh, teacherId, value.message.sectionId) }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال الرسالة");
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "التعليم لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, messageMarkBody);
  if (!gate.ok) return gate.response;
  const all = body.value.all === true;
  const ids = Array.isArray(body.value.ids) && body.value.ids.every((id) => typeof id === "string") ? (body.value.ids as string[]) : [];
  if (!all && ids.length === 0) return fail(400, "أرسل ids أو all=true");
  try {
    const { value } = await guardedUpdate((draft) => markRepliesRead(draft, teacherId, all ? "all" : ids), { recomputeQa: false });
    return json({ ok: true, updated: value });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث الردود");
  }
}
