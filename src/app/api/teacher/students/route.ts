/**
 * GET /api/teacher/students[?sectionId=]
 * تقدم الطلبة: المدرس يرى طلبة شعبه فقط؛ ضمان الجودة يرى الكل (قراءة)؛ الطالب ⇒ 403.
 * يُرجع صفوف التقدم ومقارنة الشعب (لا نصوص إجابات ولا حوارات).
 */

import { parseQuery } from "@/lib/validation";
import { sectionQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { visibleSectionIds } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { errorMessage, fail, json } from "@/lib/http";
import { buildProgressRows, buildSectionComparison } from "@/lib/progress";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  try {
    const visible = visibleSectionIds(guard);
    const wanted = request.nextUrl.searchParams.get("sectionId");
    if (wanted && !visible.has(wanted)) return fail(403, "هذه الشعبة ليست ضمن نطاقك", { code: "not_your_section" });
    const scope = wanted ? new Set([wanted]) : visible;
    const students = buildProgressRows(guard.db, scope);
    return json({
      ok: true,
      total: students.length,
      students,
      sections: buildSectionComparison(guard.db, scope),
    });
  } catch (error) {
    return fail(500, "تعذّر تحميل تقدم الطلبة", errorMessage(error));
  }
}
