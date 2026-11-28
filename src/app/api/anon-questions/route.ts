/**
 * الأسئلة المجهولة أثناء المحاضرة.
 *  GET  /api/anon-questions?sectionId=   المدرس فقط → أسئلة مجموعته كاملة (الأحدث أولاً) + عدد الجديد. لا يراها أي طالب.
 *  POST /api/anon-questions { sectionId, text }  (الطالب) → يرسل سؤالاً مجهولاً؛ لا يُخزَّن أي معرّف له.
 *  DELETE /api/anon-questions?sectionId=  المدرس فقط → حذف نهائي لكل أسئلة تلك المجموعة (تُؤرشَف نسخة قبل الحذف).
 *  حذف سؤال واحد: DELETE /api/anon-questions/[id].
 */

import { anonSendBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { deleteAnonQuestionsOfSection, submitAnonQuestion, toAnonView } from "@/lib/anonQuestions";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  const { principal, db } = guard;
  const sectionId = request.nextUrl.searchParams.get("sectionId");
  const teacherId = principal.kind === "user" ? principal.user.teacherId : null;
  const own = new Set(db.sections.filter((section) => teacherId === null || section.teacherId === teacherId).map((section) => section.id));
  if (sectionId && !own.has(sectionId)) return fail(403, "هذه المجموعة ليست مجموعتك", { code: "not_your_group" });
  const questions = db.anonQuestions
    .filter((item) => own.has(item.sectionId) && (!sectionId || item.sectionId === sectionId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return json({ ok: true, questions: questions.map(toAnonView), newCount: questions.filter((item) => item.status === "new").length });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الحذف لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  const sectionId = request.nextUrl.searchParams.get("sectionId");
  if (!sectionId) return fail(400, "حدّد المجموعة (sectionId) لحذف أسئلتها");
  try {
    const removable = new Set<string>();
    const { value, revision } = await guardedUpdate((draft) => deleteAnonQuestionsOfSection(draft, sectionId, teacherId, removable), { recomputeQa: false, removableAnonQuestionIds: removable });
    return json({ ok: true, deleted: value, newCount: 0, revision });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الأسئلة");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الإرسال لحساب الطالب فقط");
  const studentId = guard.principal.user.studentId;
  /* حد المعدل في الذاكرة بمفتاح الحساب؛ لا يُكتب في القاعدة فلا يربط السؤال بكاتبه. */
  const burst = checkRateLimit(`anon-q:${guard.principal.user.id}`, 4, 60_000);
  const hourly = checkRateLimit(`anon-q-hour:${guard.principal.user.id}`, 30, 60 * 60_000);
  if (!burst.allowed || !hourly.allowed) return fail(429, "أرسلت أسئلة كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, anonSendBody);
  if (!gate.ok) return gate.response;
  try {
    const { value } = await guardedUpdate((draft) => toAnonView(submitAnonQuestion(draft, studentId, body.value && (body.value as Record<string, unknown>).sectionId, (body.value as Record<string, unknown>).text)), { recomputeQa: false });
    return json({ ok: true, question: value }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال السؤال");
  }
}
