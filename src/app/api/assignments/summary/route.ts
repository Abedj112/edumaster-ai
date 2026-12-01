/**
 * GET /api/assignments/summary?sectionId=   عدّاد شارة تبويب «الواجبات» (خفيف: رقم واحد بلا قوائم)
 *   المدرس: الواجبات المفتوحة في مجموعاته النشطة · الطالب: المفتوحة التي لم يسلّمها بعد.
 */

import { assignmentListQuery } from "@/lib/schemas";
import { parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { countActiveAssignments, countPendingForStudent } from "@/lib/assignments";
import { requireRole } from "@/lib/auth";
import { fail, json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, assignmentListQuery);
  if (!query.ok) return query.response;
  const sectionId = query.data.sectionId ?? null;
  const { principal, db } = guard;
  if (principal.kind !== "user") return json({ ok: true, count: 0 });
  if (principal.user.role === "student") {
    const studentId = principal.user.studentId;
    if (!studentId) return fail(403, "حساب الطالب غير مرتبط بسجل طالب");
    if (sectionId) {
      const submitted = new Set(db.assignmentSubmissions.filter((item) => item.studentId === studentId).map((item) => item.assignmentId));
      const section = db.sections.find((item) => item.id === sectionId && !item.archivedAt && !item.deletedAt && item.studentIds.includes(studentId));
      const count = section ? db.assignments.filter((item) => item.sectionId === sectionId && item.status === "open" && !submitted.has(item.id)).length : 0;
      return json({ ok: true, count });
    }
    return json({ ok: true, count: countPendingForStudent(db, studentId) });
  }
  const teacherId = principal.user.teacherId;
  if (sectionId) {
    const section = db.sections.find((item) => item.id === sectionId && item.teacherId === teacherId && !item.archivedAt && !item.deletedAt);
    return json({ ok: true, count: section ? db.assignments.filter((item) => item.sectionId === sectionId && item.status === "open").length : 0 });
  }
  return json({ ok: true, count: countActiveAssignments(db, teacherId) });
}
