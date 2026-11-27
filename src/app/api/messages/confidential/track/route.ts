/**
 * POST /api/messages/confidential/track — { ticket } — الطالب يتابع رسالته المجهولة بإيصالها.
 * الجواب نفسه (404) لأي إيصال غير معروف، والمحاولات محدودة لمنع التخمين.
 */

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireRole } from "@/lib/auth";
import { findByTicket, toStudentView, TICKET_PREFIX } from "@/lib/confidential";
import { clientKey, fail, json, readJsonBody } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({ ticket: z.string().trim().min(8).max(64) }).strict();

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "المتابعة لحساب الطالب فقط");
  const byUser = checkRateLimit(`confidential-track:${guard.principal.user.id}`, 10, 10 * 60_000);
  const byClient = checkRateLimit(`confidential-track-ip:${clientKey(request)}`, 30, 10 * 60_000);
  if (!byUser.allowed || !byClient.allowed) return fail(429, "محاولات كثيرة، حاول بعد دقائق");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success || !parsed.data.ticket.toUpperCase().startsWith(TICKET_PREFIX)) return fail(404, "لا توجد رسالة بهذا الإيصال");
  const message = findByTicket(guard.db, parsed.data.ticket);
  if (!message) return fail(404, "لا توجد رسالة بهذا الإيصال");
  return json({ ok: true, message: toStudentView(message) });
}
