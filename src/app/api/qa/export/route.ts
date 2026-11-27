/**
 * GET /api/qa/export?format=csv
 * تصدير حقيقي لبيانات ضمان الجودة ضمن نطاق الجلسة (CSV بـ BOM ليفتح في Excel بالعربية).
 * التقرير القابل للطباعة/PDF صفحة مستقلة: /qa/report.
 */

import { parseQuery } from "@/lib/validation";
import { qaExportQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { errorMessage, fail } from "@/lib/http";
import { buildQaCsv, buildQaDashboard, qaViewerOf } from "@/lib/qaReport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, qaExportQuery);
  if (!query.ok) return query.response;
  const format = request.nextUrl.searchParams.get("format") ?? "csv";
  if (format !== "csv") return fail(400, "الصيغة المدعومة: csv (للتقرير القابل للطباعة افتح /qa/report)");
  try {
    const now = new Date();
    const csv = buildQaCsv(buildQaDashboard(guard.db, qaViewerOf(guard.principal), now));
    const stamp = now.toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="edumaster-qa-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return fail(500, "تعذّر إنشاء ملف CSV", errorMessage(error));
  }
}
