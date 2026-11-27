/**
 * GET /api/session
 * يصف الجلسة الحالية للواجهة: المستخدم ودوره وصلاحياته، وهل يستطيع إدارة التدريس،
 * وحالة محرك الذكاء (من البيئة أو ترويسات x-ai-*) ونمط التخزين.
 * يتطلب تسجيل الدخول (401 بلا جلسة). لا يُرجِع أي رمز أو مفتاح أو تجزئة.
 */

import { NextResponse, type NextRequest } from "next/server";

import { aiOverrideFromRequest, describeAvailability, resolveAiConfig } from "@/lib/aiEngine";
import { isDemoEnabled, requireAuth, toAuthUser } from "@/lib/auth";
import { json } from "@/lib/http";
import { getStorageInfo } from "@/lib/db/storage";
import { APP_VERSION } from "@/data/seedData";
import { isTeacherRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;

  const override = aiOverrideFromRequest(request);
  const resolved = resolveAiConfig(override);
  const principal = guard.principal;
  const user = principal.kind === "user" ? toAuthUser(principal.user, guard.db) : null;

  return json({
    version: APP_VERSION,
    via: principal.kind === "token" ? "token" : "session",
    user,
    canTeach: principal.kind === "token" || isTeacherRole(principal.user.role),
    demoEnabled: isDemoEnabled(),
    ai: { ...describeAvailability(override), warning: resolved.warning },
    storage: getStorageInfo(),
  });
}
