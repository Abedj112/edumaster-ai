/**
 * GET /api/integrations/classroom/callback?code=…&state=…
 * رد Google بعد الموافقة: يتحقق من الحالة الموقَّعة (مرتبطة بجلسة المدرس نفسه)، يبدّل الشفرة برموز،
 * يخزّنها مشفَّرة AES-256-GCM ويعيد التوجيه إلى لوحة المدرس.
 */

import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { ClassroomError, classroomMode, exchangeCode, redirectUriFor, verifyOAuthState } from "@/lib/classroom";
import { newId } from "@/lib/nour";
import { updateDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function back(status: "connected" | "error", reason?: string): NextResponse {
  const query = new URLSearchParams({ classroom: status });
  if (reason) query.set("reason", reason);
  return new NextResponse(null, { status: 302, headers: { Location: `/teacher?${query.toString()}`, "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (classroomMode() !== "google") return back("error", "not_configured");
  if (guard.principal.kind !== "user") return back("error", "no_user");

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return back("error", "denied");
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return back("error", "missing_params");
  const user = guard.principal.user;
  if (!verifyOAuthState(state, user.id)) return back("error", "bad_state");

  try {
    const tokens = await exchangeCode(code, redirectUriFor(request));
    await updateDatabase((draft) => {
      draft.classroomLinks = draft.classroomLinks.filter((link) => link.userId !== user.id);
      draft.classroomLinks.push({
        id: newId("gcl"),
        userId: user.id,
        googleEmail: tokens.googleEmail,
        tokenCipher: tokens.tokenCipher,
        scope: tokens.scope,
        accessExpiresAt: tokens.accessExpiresAt,
        connectedAt: new Date().toISOString(),
      });
    });
    return back("connected");
  } catch (error) {
    return back("error", error instanceof ClassroomError ? "exchange_failed" : "server_error");
  }
}
