/**
 * GET /api/knowledge-map?course=<id>&section=<id>
 *
 * عرض الخريطة المعرفية بحسب دور الجلسة (الخادم هو من يقرر ما يُرى):
 *  - طالب: مساقاته وحالة إتقانه هو فقط + المسارات السببية.
 *  - مدرس: مساقاته، أرقام جماعية لشعبه (بلا أسماء) + عقد الاختناق.
 *  - ضمان الجودة (أو الرمز): كل المساقات والشعب، ويقبل ?section= للمقارنة.
 */

import { knowledgeMapQuery } from "@/lib/schemas";
import { parseQuery } from "@/lib/validation";
import type { NextRequest, NextResponse } from "next/server";

import { requireRole } from "@/lib/auth";
import { errorMessage, fail, json } from "@/lib/http";
import { buildKnowledgeMapView, viewerOf } from "@/lib/knowledgeMap";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, knowledgeMapQuery);
  if (!query.ok) return query.response;
  try {
    const params = request.nextUrl.searchParams;
    const view = buildKnowledgeMapView(guard.db, viewerOf(guard.principal), {
      courseId: params.get("course"),
      sectionId: params.get("section"),
    });
    if (!view) return fail(404, "لا توجد مساقات متاحة لك في الخريطة المعرفية");
    return json(view);
  } catch (error) {
    return fail(500, "تعذّر بناء الخريطة المعرفية", errorMessage(error));
  }
}
