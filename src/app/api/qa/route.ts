/**
 * GET /api/qa
 * لوحة ضمان الجودة بحسب نطاق الجلسة: مدير الجودة (أو الرمز) يرى كل الشعب،
 * والمدرس يرى شعبه فقط. الطالب مرفوض (403).
 */

import type { NextRequest, NextResponse } from "next/server";

import { requireRole } from "@/lib/auth";
import { errorMessage, fail, json } from "@/lib/http";
import { buildQaDashboard, qaViewerOf } from "@/lib/qaReport";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  try {
    return json(buildQaDashboard(guard.db, qaViewerOf(guard.principal)));
  } catch (error) {
    return fail(500, "تعذّر بناء لوحة ضمان الجودة", errorMessage(error));
  }
}
