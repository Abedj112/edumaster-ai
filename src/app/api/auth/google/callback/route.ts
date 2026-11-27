/**
 * GET /api/auth/google/callback?code=…&state=…
 * يكمل الدخول عبر Google: يتحقق من الحالة، يجلب الملف الشخصي، يجد الحساب أو ينشئه (طالب افتراضياً)،
 * ينضم إلى المجموعة إن وُجد كود دعوة، ويفتح جلسة المنصة ثم يحوّل إلى الصفحة الرئيسة للدور.
 */

import { NextResponse, type NextRequest } from "next/server";

import { setSessionCookie } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { landingPathFor } from "@/lib/loginLanding";
import {
  GoogleAuthError,
  OAUTH_NONCE_COOKIE,
  fetchGoogleProfile,
  googleLoginConfigured,
  googleRedirectUri,
  signInWithGoogleProfile,
  verifyLoginState,
  type GoogleSignInResult,
} from "@/lib/googleAuth";
import { clientKey } from "@/lib/http";
import { ApiError, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function redirect(location: string): NextResponse {
  return new NextResponse(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

function toLogin(error: string): NextResponse {
  return redirect(`/login?${new URLSearchParams({ error }).toString()}`);
}

function clearNonce(response: NextResponse): NextResponse {
  response.cookies.set({ name: OAUTH_NONCE_COOKIE, value: "", httpOnly: true, sameSite: "lax", path: "/api/auth/google", maxAge: 0 });
  return response;
}

/** الوجهة بعد الدخول: «كل المجموعات» دائماً، إلا رابط غرض (QR الحضور، دعوة الانضمام) يخص دور المستخدم. */
function destination(result: GoogleSignInResult, next: string | null): string {
  const home = ROLE_HOME[result.user.role];
  const base = landingPathFor(result.user.role, next);
  if (result.user.role !== "student" || !result.join) return base;
  const query = new URLSearchParams(result.join.ok ? { joined: result.join.alreadyMember ? "already" : "1", group: result.join.groupName } : { joinError: result.join.code });
  const target = base.startsWith("/student") && !base.startsWith("/student/attend") ? base : home;
  return `${target}${target.includes("?") ? "&" : "?"}${query.toString()}`;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!googleLoginConfigured()) return toLogin("not_configured");
  const limit = checkRateLimit(`google-callback:${clientKey(request)}`, 40, 10 * 60_000);
  if (!limit.allowed) return clearNonce(toLogin("rate_limited"));

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return clearNonce(toLogin("denied"));
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return clearNonce(toLogin("bad_state"));
  const payload = verifyLoginState(state, request.cookies.get(OAUTH_NONCE_COOKIE)?.value);
  if (!payload) return clearNonce(toLogin("bad_state"));

  try {
    const profile = await fetchGoogleProfile(code, googleRedirectUri(request));
    const { value } = await guardedUpdate((draft) => signInWithGoogleProfile(draft, profile, { invite: payload.iv }));
    const response = redirect(destination(value, payload.nx));
    setSessionCookie(response, request, value.user);
    return clearNonce(response);
  } catch (error) {
    if (error instanceof GoogleAuthError) return clearNonce(toLogin(error.code));
    if (error instanceof ApiError) return clearNonce(toLogin("server_error"));
    return clearNonce(toLogin("server_error"));
  }
}
