/**
 * POST /api/groups/join  { code }   (الطالب فقط)
 * ينضم الطالب المسجَّل إلى المجموعة صاحبة كود الدعوة. التكرار آمن (alreadyMember).
 * أخطاء: 404 كود غير صحيح · 403 الانضمام متوقف · 409 مجموعة ممتلئة أو منضم لمجموعة أخرى في المساق نفسه · 429 محاولات كثيرة.
 */

import { groupJoinBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { joinByCode } from "@/lib/groups";
import { buildGroupViews } from "@/lib/groupViews";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "الانضمام لحسابات الطلبة فقط");
  const user = guard.principal.user;
  const limit = checkRateLimit(`group-join:${user.id}`, 12, 10 * 60_000);
  if (!limit.allowed) return fail(429, `محاولات كثيرة، حاول بعد ${Math.ceil(limit.retryAfterSeconds / 60)} دقيقة`);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value) || typeof body.value.code !== "string" || body.value.code.trim() === "") return fail(400, "اكتب كود الانضمام");
  const gate = parseBody(body.value, groupJoinBody);
  if (!gate.ok) return gate.response;
  if (body.value.code.length > 40) return fail(404, "كود الانضمام غير صحيح", { code: "invalid_code" });
  const code = body.value.code;
  const studentId = user.studentId as string;

  try {
    const { value } = await guardedUpdate((draft) => {
      const outcome = joinByCode(draft, studentId, code);
      return { sectionId: outcome.section.id, alreadyMember: outcome.alreadyMember };
    });
    const db = await getDatabase();
    const section = db.sections.find((item) => item.id === value.sectionId);
    return json({ ok: true, alreadyMember: value.alreadyMember, group: section ? buildGroupViews(db, [section], false)[0] : null });
  } catch (error) {
    return errorResponse(error, "تعذّر الانضمام إلى المجموعة");
  }
}
