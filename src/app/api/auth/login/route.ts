/**
 * POST /api/auth/login — { identifier (بريد أو رقم جامعي), password }.
 * يفتح جلسة (ملف ارتباط HttpOnly موقَّع). رسالة الفشل واحدة لكل الأسباب (منع تعداد الحسابات)،
 * مع تحديد معدل لكل عميل ولكل معرّف، وزمن تحقق متقارب سواء وُجد الحساب أم لا.
 */

import { loginBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import type { NextRequest, NextResponse } from "next/server";

import { checkCredentials, findUserByIdentifier, isSameOrigin, setSessionCookie, toAuthUser } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FAILURE = "بيانات الدخول غير صحيحة";

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  const byClient = checkRateLimit(`login:${clientKey(request)}`, 20, 60_000);
  if (!byClient.allowed) return fail(429, "محاولات دخول كثيرة، حاول بعد قليل");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, loginBody);
  if (!gate.ok) return gate.response;
  const identifier = typeof body.value.identifier === "string" ? body.value.identifier : typeof body.value.email === "string" ? body.value.email : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (!identifier.trim() || !password) return fail(400, "أدخل البريد أو الرقم الجامعي وكلمة المرور");
  if (identifier.length > 160 || password.length > 256) return fail(400, FAILURE);

  const byIdentifier = checkRateLimit(`login-id:${identifier.trim().toLowerCase()}`, 8, 10 * 60_000);
  if (!byIdentifier.allowed) return fail(429, "محاولات كثيرة لهذا الحساب، حاول بعد دقائق");

  const db = await getDatabase();
  const user = findUserByIdentifier(db, identifier);
  const valid = await checkCredentials(user, password);
  if (!valid || !user) return fail(401, FAILURE);

  const stamp = new Date().toISOString();
  await updateDatabase((draft) => {
    const target = draft.users.find((item) => item.id === user.id);
    if (target) target.lastLoginAt = stamp;
  });
  const fresh = await getDatabase();
  const response = json({ ok: true, user: toAuthUser(user, fresh), redirect: ROLE_HOME[user.role] });
  return setSessionCookie(response, request, user);
}
