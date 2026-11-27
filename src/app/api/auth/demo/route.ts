/**
 * الدخول السريع بحسابات العرض التجريبي.
 *  GET  → { enabled, accounts[] } (قائمة البطاقات؛ فارغة إن كان وضع العرض مغلقاً)
 *  POST → { accountId } يفتح جلسة بحساب العرض بلا كلمة مرور، ويُرفض (403) إن لم يُفعَّل EDUMASTER_DEMO_MODE=true.
 */

import { demoLoginBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import type { NextRequest, NextResponse } from "next/server";

import { isDemoEnabled, isSameOrigin, setSessionCookie, toAuthUser } from "@/lib/auth";
import { DEMO_CARDS, ROLE_HOME } from "@/lib/demoAccounts";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";
import type { DemoAccountView } from "@/types/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  if (!isDemoEnabled()) return json({ ok: true, enabled: false, accounts: [] });
  const db = await getDatabase();
  const accounts: DemoAccountView[] = DEMO_CARDS.filter((card) => db.users.some((user) => user.id === card.userId && user.demo && !user.disabled)).map(
    (card) => ({ userId: card.userId, title: card.title, caption: card.caption, role: card.role }),
  );
  return json({ ok: true, enabled: true, accounts });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isDemoEnabled()) return fail(403, "الدخول السريع معطّل: فعّل EDUMASTER_DEMO_MODE=true للعرض التجريبي", { code: "demo_disabled" });
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  const limit = checkRateLimit(`demo-login:${clientKey(request)}`, 40, 60_000);
  if (!limit.allowed) return fail(429, "محاولات كثيرة، حاول بعد قليل");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value) || typeof body.value.accountId !== "string") return fail(400, "accountId مطلوب");
  const gate = parseBody(body.value, demoLoginBody);
  if (!gate.ok) return gate.response;
  const accountId = body.value.accountId;

  const db = await getDatabase();
  const user = db.users.find((item) => item.id === accountId && item.demo && !item.disabled);
  if (!user) return fail(404, "حساب العرض غير موجود");

  const stamp = new Date().toISOString();
  await updateDatabase((draft) => {
    const target = draft.users.find((item) => item.id === user.id);
    if (target) target.lastLoginAt = stamp;
  });
  const fresh = await getDatabase();
  const response = json({ ok: true, user: toAuthUser(user, fresh), redirect: ROLE_HOME[user.role] });
  return setSessionCookie(response, request, user);
}
