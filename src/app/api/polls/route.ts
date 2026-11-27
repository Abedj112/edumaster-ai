/**
 * GET  /api/polls[?sectionId=]
 *   المدرس → استطلاعات مجموعاته مع الأعداد والنسب اللحظية (بلا هوية المصوِّتين).
 *   الطالب → استطلاعات مجموعاته (المفتوحة + آخر المغلقة)، والنتائج فقط إن شاركها المدرس.
 * POST /api/polls  { sectionId, question, options:[…], shareResults? }  (المدرس فقط) → ينشئ الاستطلاع ويرسله فوراً.
 */

import { pollCreateBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { buildStudentPollView, buildTeacherPollView, createPoll } from "@/lib/polls";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RECENT_CLOSED_FOR_STUDENT = 5;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  const { principal, db } = guard;
  const sectionFilter = request.nextUrl.searchParams.get("sectionId");

  if (principal.kind === "user" && principal.user.role === "student") {
    const studentId = principal.user.studentId ?? "";
    const mine = new Set(db.sections.filter((section) => section.studentIds.includes(studentId) && (!sectionFilter || section.id === sectionFilter)).map((section) => section.id));
    const visible = db.polls.filter((poll) => mine.has(poll.sectionId));
    const open = visible.filter((poll) => poll.status === "open").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const closed = visible
      .filter((poll) => poll.status === "closed")
      .sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""))
      .slice(0, RECENT_CLOSED_FOR_STUDENT);
    return json({ ok: true, open: open.map((poll) => buildStudentPollView(db, poll, studentId)), recent: closed.map((poll) => buildStudentPollView(db, poll, studentId)) });
  }

  const teacherId = principal.kind === "user" ? principal.user.teacherId : null;
  const polls = db.polls
    .filter((poll) => (teacherId === null ? true : poll.teacherId === teacherId) && (!sectionFilter || poll.sectionId === sectionFilter))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return json({ ok: true, polls: polls.map((poll) => buildTeacherPollView(db, poll)) });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "إرسال الاستطلاع لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const limit = checkRateLimit(`poll-create:${guard.principal.user.id}`, 60, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أرسلت استطلاعات كثيرة خلال وقت قصير، حاول لاحقاً");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, pollCreateBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate((draft) => structuredClone(createPoll(draft, teacherId, { sectionId: values.sectionId, question: values.question, options: values.options, shareResults: values.shareResults === true })), { recomputeQa: false });
    const fresh = await getDatabase();
    return json({ ok: true, poll: buildTeacherPollView(fresh, value) }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إرسال الاستطلاع");
  }
}
