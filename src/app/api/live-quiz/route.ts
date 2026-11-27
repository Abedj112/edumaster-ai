/**
 * GET  /api/live-quiz[?sectionId=]
 *   المدرس → كويزات مجموعاته مع النتائج اللحظية (التفاصيل الكاملة بما فيها الإجابات الصحيحة).
 *   الطالب → الكويز المباشر لمجموعاته وآخر كويزات منتهية (الإجابة الصحيحة لا تظهر إلا بعد إجابته أو انتهاء الكويز).
 * POST /api/live-quiz  { sectionId, title, questions:[{text, options[], correctIndex}], launch? }  (المدرس فقط)
 */

import { liveQuizCreateBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { buildStudentQuizView, buildTeacherQuizView, createLiveQuiz } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CLOSED_FOR_STUDENT = 5;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  const { principal, db } = guard;
  const sectionFilter = request.nextUrl.searchParams.get("sectionId");

  if (principal.kind === "user" && principal.user.role === "student") {
    const studentId = principal.user.studentId ?? "";
    const mine = new Set(db.sections.filter((section) => section.studentIds.includes(studentId)).map((section) => section.id));
    const visible = db.liveQuizzes.filter((quiz) => mine.has(quiz.sectionId) && quiz.status !== "draft");
    const live = visible.filter((quiz) => quiz.status === "live");
    const closed = visible
      .filter((quiz) => quiz.status === "closed")
      .sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""))
      .slice(0, CLOSED_FOR_STUDENT);
    return json({ ok: true, live: live.map((quiz) => buildStudentQuizView(db, quiz, studentId)), recent: closed.map((quiz) => buildStudentQuizView(db, quiz, studentId)) });
  }

  const teacherId = principal.kind === "user" ? principal.user.teacherId : null;
  const quizzes = db.liveQuizzes
    .filter((quiz) => (teacherId === null ? true : quiz.teacherId === teacherId) && (!sectionFilter || quiz.sectionId === sectionFilter))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return json({ ok: true, quizzes: quizzes.map((quiz) => buildTeacherQuizView(db, quiz)) });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "إنشاء الكويز لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const limit = checkRateLimit(`quiz-create:${guard.principal.user.id}`, 40, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أنشأت كويزات كثيرة خلال وقت قصير، حاول لاحقاً");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, liveQuizCreateBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate(
      (draft) => structuredClone(createLiveQuiz(draft, teacherId, { sectionId: values.sectionId, title: values.title, questions: values.questions, launch: values.launch === true })),
      { recomputeQa: false },
    );
    const fresh = await getDatabase();
    return json({ ok: true, quiz: buildTeacherQuizView(fresh, value) }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إنشاء الكويز");
  }
}
