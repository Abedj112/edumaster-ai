/**
 * POST /api/auth/dept-head — { code } — تفعيل صلاحية رئيس القسم.
 * الشروط: جلسة مدرس (instructor) ببريد النطاق المؤسسي، والرمز يطابق EDUMASTER_DEPT_HEAD_CODE على الخادم.
 * عند النجاح: يُرقّى الحساب إلى dept_head في القاعدة وتُعاد الجلسة موقَّعة بالدور الجديد في الاستجابة نفسها.
 * محدَّد المعدل لكل عميل ولكل حساب؛ رسالة الفشل واحدة لكل الأسباب بعد التحقق من الأهلية.
 */

import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isSameOrigin, requireRole, setSessionCookie, toAuthUser } from "@/lib/auth";
import { canActivateDeptHead, deptHeadCodeConfigured, verifyDeptHeadCode } from "@/lib/deptHead";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { clientKey, fail, json, readJsonBody } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({ code: z.string().min(1).max(200) }).strict();

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  const byClient = checkRateLimit(`dept-head:${clientKey(request)}`, 10, 15 * 60_000);
  if (!byClient.allowed) return fail(429, "محاولات كثيرة، حاول بعد دقائق");

  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "التفعيل متاح لحساب مدرس فقط");
  const user = guard.principal.user;
  if (user.role !== "instructor") return fail(409, "الحساب رئيس قسم بالفعل", { code: "already_dept_head" });

  const byUser = checkRateLimit(`dept-head-user:${user.id}`, 5, 15 * 60_000);
  if (!byUser.allowed) return fail(429, "محاولات كثيرة لهذا الحساب، حاول بعد دقائق");

  if (!deptHeadCodeConfigured()) return fail(503, "تفعيل رئيس القسم غير مهيّأ على الخادم", { code: "not_configured" });
  if (!canActivateDeptHead(user)) return fail(403, "هذه الصلاحية متاحة لبريد الجامعة المؤسسي فقط", { code: "not_eligible" });

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return fail(400, "أدخل الرمز السري");
  if (!verifyDeptHeadCode(parsed.data.code.trim())) return fail(403, "الرمز السري غير صحيح", { code: "bad_code" });

  await updateDatabase((draft) => {
    const target = draft.users.find((item) => item.id === user.id);
    if (target && target.role === "instructor") target.role = "dept_head";
  });
  const fresh = await getDatabase();
  const promoted = fresh.users.find((item) => item.id === user.id);
  if (!promoted || promoted.role !== "dept_head") return fail(500, "تعذّر حفظ الترقية، حاول مجدداً");
  const response = json({ ok: true, user: toAuthUser(promoted, fresh), redirect: ROLE_HOME[promoted.role] });
  return setSessionCookie(response, request, promoted);
}
