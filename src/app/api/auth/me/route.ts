/**
 * GET /api/auth/me — المستخدم الحالي ودوره وصلاحياته.
 * 401 بلا جلسة. رمز البرمجة الصحيح يعيد via:"token" بلا مستخدم.
 */

import type { NextRequest, NextResponse } from "next/server";

import { isDemoEnabled, resolvePrincipal, toAuthUser } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const db = await getDatabase();
  const principal = await resolvePrincipal(request, db);
  if (!principal) return fail(401, "غير مسجَّل الدخول", { code: "unauthenticated", demoEnabled: isDemoEnabled() });
  if (principal.kind === "token") return json({ ok: true, via: "token", user: null, demoEnabled: isDemoEnabled() });
  return json({ ok: true, via: "session", user: toAuthUser(principal.user, db), demoEnabled: isDemoEnabled() });
}
