/** POST /api/auth/logout — ينهي الجلسة ويمسح ملف الارتباط (يعمل حتى بلا جلسة). */

import type { NextRequest, NextResponse } from "next/server";

import { clearSessionCookie, isSameOrigin } from "@/lib/auth";
import { fail, json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  return clearSessionCookie(json({ ok: true }), request);
}
