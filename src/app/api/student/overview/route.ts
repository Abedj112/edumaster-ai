/**
 * GET /api/student/overview  (يتطلب تسجيل الدخول)
 *   الطالب               → نظرته هو فقط (طلب طالب آخر ⇒ 403)
 *   المدرس/ضمان الجودة   → بلا معامل: قائمة الطلبة ضمن نطاقهم؛ ?studentId=<id>: نظرة طالب ضمن النطاق
 *   نظرة الطالب: مساقاته ومحاضراته المعتمدة ومفاهيمه المؤهلة وإتقانه
 *                          وخططه العلاجية والبثوث المباشرة المتاحة لشعبه.
 *
 * مقفل بالنطاق: لا تظهر إلا المحاضرات ذات النطاق المعتمد والمفاهيم الداخلة فيه
 * ولها أسئلة معتمدة ومنشورة.
 */

import { parseQuery } from "@/lib/validation";
import { studentQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { resolveStudentTarget, teacherSectionIds } from "@/lib/access";
import { requireAuth } from "@/lib/auth";
import { getDatabase } from "@/lib/db/storage";
import { clientKey, errorMessage, fail, json } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { awaitSessionWrite } from "@/lib/sessionWrites";
import { buildOverview, buildRoster } from "@/lib/studentView";
import { isTeacherRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-overview:${clientKey(request)}`, 180, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, studentQuery);
  if (!query.ok) return query.response;
  try {
    const requested = request.nextUrl.searchParams.get("studentId");
    /* دور مرشد الأخير يُحفَظ في الخلفية بعد بثّه: لا نعرض لقطة إتقان قديمة قبل انتهاء كتابته. */
    const db = (await awaitSessionWrite()) ? await getDatabase() : guard.db;
    const isStudent = guard.principal.kind === "user" && guard.principal.user.role === "student";
    if (!requested && !isStudent) {
      let students = buildRoster(db);
      if (guard.principal.kind === "user" && isTeacherRole(guard.principal.user.role)) {
        const mine = teacherSectionIds(db, guard.principal.user.teacherId);
        const allowed = new Set(db.students.filter((student) => student.sectionIds.some((id) => mine.has(id))).map((student) => student.id));
        students = students.filter((student) => allowed.has(student.id));
      }
      return json({ ok: true, total: students.length, students });
    }
    const target = resolveStudentTarget(guard, requested, "read");
    if (!target.ok) return target.response;
    const studentId = target.studentId;
    const overview = buildOverview(db, studentId);
    if (!overview) return fail(404, "الطالب غير موجود");
    return json({ ok: true, revision: db.meta.revision, ...overview });
  } catch (error) {
    return fail(500, "تعذّر تحميل بيانات الطالب", errorMessage(error));
  }
}
