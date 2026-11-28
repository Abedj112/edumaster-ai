/**
 * تسجيل الحضور بمسح الرمز (الطالب العضو فقط).
 *  GET  /api/attendance/scan?sessionId=…      → معلومات الجلسة لصفحة المسح (اسم المجموعة، العنوان، مفتوحة؟).
 *  POST /api/attendance/scan { sessionId, token } → يسجّل الحضور (أو «متأخر» بعد المهلة)؛ الرمز يتجدد كل 15 ثانية، ويُقبل رمز الشريحة السابقة خلال ثانيتين من التبديل.
 * محاولات الخطأ مقيَّدة بمعدل لمنع تخمين الرمز.
 */

import { attendanceScanBody, sessionIdQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { isSessionOpen, scan } from "@/lib/attendanceQr";
import { requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sessionIdQuery);
  if (!query.ok) return query.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "حسابك غير مرتبط بسجل طالب");
  const studentId = guard.principal.user.studentId;
  const id = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = guard.db.attendanceSessions.find((item) => item.id === id);
  const section = session ? guard.db.sections.find((item) => item.id === session.sectionId) : undefined;
  if (!session || !section || !section.studentIds.includes(studentId)) return fail(404, "جلسة الحضور غير متاحة لك", { code: "session_unavailable" });
  return json({ ok: true, info: { groupName: section.name?.trim() || section.code, courseName: section.courseName?.trim() || guard.db.courses.find((item) => item.id === section.courseId)?.name || "", title: session.title, date: session.date, open: isSessionOpen(session) && !section.archivedAt } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "حسابك غير مرتبط بسجل طالب");
  const studentId = guard.principal.user.studentId;
  const limit = checkRateLimit(`att-scan:${guard.principal.user.id}:${clientKey(request)}`, 20, 60_000);
  if (!limit.allowed) return fail(429, "محاولات كثيرة، انتظر قليلاً ثم صوّر الرمز الحالي");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, attendanceScanBody);
  if (!gate.ok) return gate.response;
  const { sessionId, token } = body.value;
  try {
    const { value } = await guardedUpdate((draft) => scan(draft, studentId, sessionId, token), { recomputeQa: false });
    return json({ ok: true, result: value });
  } catch (error) {
    return errorResponse(error, "تعذّر تسجيل حضورك");
  }
}
