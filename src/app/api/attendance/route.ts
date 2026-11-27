/**
 * GET    /api/attendance?sectionId=…[&date=YYYY-MM-DD][&format=csv|xlsx]   (مدرس المجموعة)
 *        → القائمة الحالية للطلبة + ملخص الكشوف السابقة + كشف التاريخ المطلوب + إحصاء الغياب التراكمي لكل طالب.
 *        format=csv يحمّل الجدول، وformat=xlsx يحمّل ملف Excel التراكمي (عمود لكل محاضرة، والمتأخر = غائب).
 * PUT    /api/attendance  { sectionId, date, title?, marks:[{studentId,status}] }  → حفظ/تحديث كشف اليوم.
 * DELETE /api/attendance?id=…                                            → حذف كشف.
 */

import { attendanceSaveBody, idQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { absenceStats, attendanceCsv, deleteAttendance, hasOpenQrSession, saveAttendance, summarizeSheet } from "@/lib/attendance";
import { buildCumulativeWorkbook } from "@/lib/attendanceXlsx";
import { requireRole } from "@/lib/auth";
import { buildGroupMembers } from "@/lib/groupViews";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ownedSection } from "@/lib/liveQuiz";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const teacherId = guard.principal.kind === "user" ? guard.principal.user.teacherId : null;
  const params = request.nextUrl.searchParams;
  const sectionId = params.get("sectionId") ?? "";
  try {
    const section = teacherId ? ownedSection(guard.db, sectionId, teacherId, { allowArchived: true }) : guard.db.sections.find((item) => item.id === sectionId);
    if (!section) return fail(404, "المجموعة غير موجودة");
    if (params.get("format") === "csv") {
      const name = encodeURIComponent(`attendance-${section.code}.csv`);
      return new NextResponse(attendanceCsv(guard.db, section.id), {
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename*=UTF-8''${name}`, "Cache-Control": "no-store" },
      });
    }
    if (params.get("format") === "xlsx") {
      const workbook = await buildCumulativeWorkbook(guard.db, section.id);
      return new NextResponse(new Uint8Array(workbook.buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="attendance.xlsx"; filename*=UTF-8''${encodeURIComponent(workbook.fileName)}`,
          "Cache-Control": "no-store",
        },
      });
    }
    const sheets = guard.db.attendance.filter((item) => item.sectionId === section.id).sort((a, b) => b.date.localeCompare(a.date));
    const date = params.get("date");
    const current = date ? sheets.find((item) => item.date === date) : undefined;
    return json({
      ok: true,
      members: buildGroupMembers(guard.db, section),
      history: sheets.map(summarizeSheet),
      stats: absenceStats(guard.db, section.id),
      /** وضع QR مفعّل (جلسة مفتوحة): التعبئة اليدوية مقفلة. */
      qrOpen: hasOpenQrSession(guard.db, section.id),
      sheet: current ? { ...summarizeSheet(current), marks: current.marks } : null,
    });
  } catch (error) {
    return errorResponse(error, "تعذّر تحميل الحضور");
  }
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "تسجيل الحضور لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, attendanceSaveBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value } = await guardedUpdate((draft) => structuredClone(saveAttendance(draft, teacherId, { sectionId: values.sectionId, date: values.date, title: values.title, marks: values.marks })), { recomputeQa: false });
    const fresh = await getDatabase();
    const history = fresh.attendance.filter((item) => item.sectionId === value.sectionId).sort((a, b) => b.date.localeCompare(a.date)).map(summarizeSheet);
    return json({ ok: true, sheet: { ...summarizeSheet(value), marks: value.marks }, history, stats: absenceStats(fresh, value.sectionId) });
  } catch (error) {
    return errorResponse(error, "تعذّر حفظ الحضور");
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, idQuery);
  if (!query.ok) return query.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "حذف الحضور لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!id) return fail(400, "حدّد الكشف");
  try {
    await guardedUpdate((draft) => {
      if (!draft.attendance.some((item) => item.id === id)) throw new ApiError("الكشف غير موجود", 404);
      deleteAttendance(draft, teacherId, id);
    }, { recomputeQa: false });
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الكشف");
  }
}
