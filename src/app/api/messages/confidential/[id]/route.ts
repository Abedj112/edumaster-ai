/**
 * PATCH /api/messages/confidential/[id] — رئيس القسم فقط:
 *   { action: "read" }               يعلّم الرسالة مقروءة.
 *   { action: "reply", text }        يضيف رداً (يجده الطالب في «اسأل بسرية» بحسابه).
 * DELETE /api/messages/confidential/[id] — رئيس القسم فقط: حذف نهائي للرسالة بعد أرشفة نسخة كاملة منها.
 * المدرس العادي: 403.
 */

import { parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireRole } from "@/lib/auth";
import { deleteConfidential, markRead, replyTo, toDeskView } from "@/lib/confidential";
import { fail, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read") }).strict(),
  z.object({ action: z.literal("reply"), text: z.string().min(1).max(20_000) }).strict(),
]);

const idSchema = z.string().regex(/^cfm-[a-f0-9]{12}$/);

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["dept_head"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "الرسائل السرية لرئيس القسم فقط", { code: "forbidden" });
  const limited = checkRateLimit(`confidential-desk:${guard.principal.user.id}`, 60, 60_000);
  if (!limited.allowed) return fail(429, "طلبات كثيرة، حاول بعد قليل");
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  if (!idSchema.safeParse(id).success) return fail(404, "الرسالة غير موجودة");
  try {
    const removable = new Set<string>();
    const { value, revision } = await guardedUpdate(
      (draft) => {
        const deleted = deleteConfidential(draft, id, removable);
        return { deleted, newCount: draft.confidentialMessages.filter((item) => item.status === "new").length };
      },
      { recomputeQa: false, removableConfidentialIds: removable },
    );
    return json({ ok: true, deleted: value.deleted, newCount: value.newCount, revision });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الرسالة");
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["dept_head"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "الرسائل السرية لرئيس القسم فقط", { code: "forbidden" });
  const limited = checkRateLimit(`confidential-desk:${guard.principal.user.id}`, 60, 60_000);
  if (!limited.allowed) return fail(429, "طلبات كثيرة، حاول بعد قليل");

  const { id } = await context.params;

  const idCheck = parseIdParam(id);

  if (!idCheck.ok) return idCheck.response;
  if (!idSchema.safeParse(id).success) return fail(404, "الرسالة غير موجودة");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = patchSchema.safeParse(body.value);
  if (!parsed.success) return fail(400, "الإجراء غير صالح (read | reply)");
  try {
    const { value } = await guardedUpdate((draft) => (parsed.data.action === "read" ? markRead(draft, id) : replyTo(draft, id, parsed.data.text)), { recomputeQa: false });
    return json({ ok: true, message: toDeskView(value) });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث الرسالة");
  }
}
