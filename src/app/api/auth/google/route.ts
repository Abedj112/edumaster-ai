/**
 * GET /api/auth/google[?next=/مسار&code=كود-دعوة]
 * يبدأ الدخول/التسجيل عبر Google: يتحقق من كود الدعوة (إن وُجد)، يضع بذرة الحالة في ملف ارتباط قصير العمر
 * ثم يحوّل المتصفح إلى صفحة موافقة Google. الأخطاء تعود إلى /login?error=… برسائل مفهومة.
 */

import { NextResponse, type NextRequest } from "next/server";

import { findSectionByCode } from "@/lib/groups";
import { OAUTH_NONCE_COOKIE, buildGoogleAuthUrl, createLoginState, googleLoginConfigured, safeNextPath } from "@/lib/googleAuth";
import { clientKey } from "@/lib/http";
import { purposeLink } from "@/lib/loginLanding";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function toLogin(error: string, extra: Record<string, string> = {}): NextResponse {
  const query = new URLSearchParams({ error, ...extra });
  return new NextResponse(null, { status: 302, headers: { Location: `/login?${query.toString()}`, "Cache-Control": "no-store" } });
}

function isHttps(request: NextRequest): boolean {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return forwarded ? forwarded === "https" : request.nextUrl.protocol === "https:";
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!googleLoginConfigured()) return toLogin("not_configured");
  const limit = checkRateLimit(`google-start:${clientKey(request)}`, 30, 10 * 60_000);
  if (!limit.allowed) return toLogin("rate_limited");

  const params = request.nextUrl.searchParams;
  const invite = params.get("code")?.trim() || null;
  /* الدخول يفتح «كل المجموعات» دائماً: لا يُحمَّل في الحالة إلا رابط غرض (QR الحضور، دعوة الانضمام). */
  const next = purposeLink(safeNextPath(params.get("next")));

  if (invite) {
    const db = await getDatabase();
    if (!findSectionByCode(db, invite)) return toLogin("invalid_code");
  }

  const { state, nonce } = createLoginState({ next, invite });
  const response = new NextResponse(null, {
    status: 302,
    headers: { Location: buildGoogleAuthUrl(request, state), "Cache-Control": "no-store" },
  });
  response.cookies.set({
    name: OAUTH_NONCE_COOKIE,
    value: nonce,
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    path: "/api/auth/google",
    maxAge: 10 * 60,
  });
  return response;
}
