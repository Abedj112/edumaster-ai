/**
 * GET /api/profile/avatar/:userId ← بايتات صورة البروفايل (يتطلب تسجيل الدخول، ومقصور على من يتفاعل معه).
 * يُقدَّم بترويسات تمنع تفسير المحتوى كغير صورة، ويُخزَّن مؤقتاً عند المتصفح فقط (الرابط يحمل ?v= لكسر الكاش).
 */

import { NextResponse, type NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth";
import { fail } from "@/lib/http";
import { canViewAvatar, decodeAvatar } from "@/lib/profile";
import { parseIdParam } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ userId: string }> }): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "غير مسموح");
  const { userId } = await context.params;
  const idCheck = parseIdParam(userId);
  if (!idCheck.ok) return idCheck.response;
  const target = guard.db.users.find((user) => user.id === userId);
  if (!target?.avatar || !canViewAvatar(guard.db, guard.principal.user, target)) return fail(404, "لا توجد صورة");
  const decoded = decodeAvatar(target.avatar);
  if (!decoded) return fail(404, "لا توجد صورة");
  return new NextResponse(new Uint8Array(decoded.bytes), {
    status: 200,
    headers: {
      "Content-Type": decoded.mime,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
