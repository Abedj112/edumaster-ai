/**
 * GET   /api/profile                 ← الملف الشخصي للمستخدم الحالي (بيانات أساسية + رابط الصورة).
 * PATCH /api/profile { avatar }      ← تحديث صورة البروفايل: data URL مضغوطة (JPG/PNG/WebP) أو null للإزالة.
 * للطالب والمدرس وضمان الجودة؛ كل مستخدم يعدّل ملفه هو فقط.
 */

import { profileBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireAuth } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { buildProfile, cleanAvatar } from "@/lib/profile";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "الملف الشخصي لحساب مستخدم فقط");
  return json({ ok: true, profile: buildProfile(guard.db, guard.principal.user) });
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "الملف الشخصي لحساب مستخدم فقط");
  const userId = guard.principal.user.id;
  const limit = checkRateLimit(`profile:${userId}:${clientKey(request)}`, 20, 10 * 60_000);
  if (!limit.allowed) return fail(429, "محاولات كثيرة لتغيير الصورة، حاول بعد قليل");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value) || !("avatar" in body.value)) return fail(400, "أرسل avatar (data URL أو null)");
  const gate = parseBody(body.value, profileBody);
  if (!gate.ok) return gate.response;

  try {
    const avatar = cleanAvatar(body.value.avatar);
    await guardedUpdate(
      (draft) => {
        const user = draft.users.find((item) => item.id === userId);
        if (!user) return;
        if (avatar === null) {
          delete user.avatar;
          delete user.avatarUpdatedAt;
        } else {
          user.avatar = avatar;
          user.avatarUpdatedAt = new Date().toISOString();
        }
      },
      { recomputeQa: false },
    );
    const fresh = await getDatabase();
    const user = fresh.users.find((item) => item.id === userId);
    return json({ ok: true, profile: user ? buildProfile(fresh, user) : null });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث الصورة");
  }
}
