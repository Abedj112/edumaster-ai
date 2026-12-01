/**
 * POST /api/auth/dept-head — { code } — تفعيل صلاحية رئيس القسم.
 * الشروط: جلسة مدرس (instructor) ببريد النطاق المؤسسي، والرمز يطابق قيمة EDUMASTER_DEPT_HEAD_CODE (سر خادمي فقط، لا رمز افتراضي).
 * إن لم يُضبط المتغير أو كانت قيمته ضعيفة (قصيرة/نموذجية) فالترقية معطَّلة بالكامل ⇒ 503 {code: "dept_head_disabled"}.
 * عند النجاح: يُرقّى الحساب إلى dept_head في القاعدة وتُعاد الجلسة موقَّعة بالدور الجديد في الاستجابة نفسها.
 * الحماية من التخمين: حدّ معدل لكل عميل ولكل حساب، وقفل 30 دقيقة بعد 5 محاولات فاشلة للحساب أو 10 للعميل
 * (العدّ بعد الفشل فقط). الأقفال في ذاكرة النسخة؛ على بنية متعددة النسخ أضف قاعدة WAF/Rate Limit على هذا المسار.
 *
 * DELETE /api/auth/dept-head — «العودة إلى دكتور عادي» بلا أي كود أو كلمة مرور.
 * الشروط: جلسة بدور dept_head لحساب حقيقي ببريد الجامعة (فيبقى بوسعه الترقية مجدداً بالرمز). عند النجاح: يعود الدور
 * في القاعدة إلى instructor وتُعاد الجلسة موقَّعة بالدور الجديد في الاستجابة نفسها، فتتحول الواجهة فوراً بلا خروج ودخول.
 * ملاحظة: بريد مُدرج في EDUMASTER_DEPT_HEAD_EMAILS يعود رئيس قسم عند أول دخول Google جديد.
 */

import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isSameOrigin, requireRole, setSessionCookie, toAuthUser } from "@/lib/auth";
import { canRevertDeptHead, isDeptHeadEligibleAccount, isDeptHeadPromotionEnabled, verifyDeptHeadCode } from "@/lib/deptHead";
import { ROLE_HOME } from "@/lib/demoAccounts";
import { clientKey, fail, json, readJsonBody } from "@/lib/http";
import { checkRateLimit, peekRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({ code: z.string().min(1).max(200) }).strict();

const FAILURE_WINDOW_MS = 30 * 60_000;
const USER_FAILURE_LIMIT = 5;
const CLIENT_FAILURE_LIMIT = 10;

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  const guard = await requireRole(request, ["dept_head"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "العودة متاحة لحساب رئيس قسم فقط");
  const user = guard.principal.user;
  if (user.role !== "dept_head") return fail(409, "الحساب ليس رئيس قسم", { code: "not_dept_head" });
  const limited = checkRateLimit(`dept-head-revert:${user.id}`, 20, 15 * 60_000);
  if (!limited.allowed) return fail(429, "محاولات كثيرة، حاول بعد دقائق");
  if (!canRevertDeptHead(user)) return fail(403, "لا يمكن العودة لأن هذا الحساب لا يستطيع إعادة التفعيل لاحقاً", { code: "not_revertible" });

  await updateDatabase((draft) => {
    const target = draft.users.find((item) => item.id === user.id);
    if (target && target.role === "dept_head") target.role = "instructor";
  });
  const fresh = await getDatabase();
  const reverted = fresh.users.find((item) => item.id === user.id);
  if (!reverted || reverted.role !== "instructor") return fail(500, "تعذّر حفظ التغيير، حاول مجدداً");
  const response = json({ ok: true, user: toAuthUser(reverted, fresh), redirect: ROLE_HOME[reverted.role] });
  return setSessionCookie(response, request, reverted);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!isSameOrigin(request)) return fail(403, "طلب مرفوض: الأصل لا يطابق الموقع");
  const client = clientKey(request);
  const byClient = checkRateLimit(`dept-head:${client}`, 10, 15 * 60_000);
  if (!byClient.allowed) return fail(429, "محاولات كثيرة، حاول بعد دقائق");
  if (!peekRateLimit(`dept-head-fail-ip:${client}`, CLIENT_FAILURE_LIMIT, FAILURE_WINDOW_MS).allowed) {
    return fail(429, "تم قفل المحاولات مؤقتاً بسبب تكرار الفشل", { code: "locked" });
  }

  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "التفعيل متاح لحساب مدرس فقط");
  const user = guard.principal.user;
  if (user.role !== "instructor") return fail(409, "الحساب رئيس قسم بالفعل", { code: "already_dept_head" });

  const lockKey = `dept-head-fail-user:${user.id}`;
  if (!peekRateLimit(lockKey, USER_FAILURE_LIMIT, FAILURE_WINDOW_MS).allowed) {
    return fail(429, "تم قفل المحاولات لهذا الحساب مؤقتاً بسبب تكرار الفشل", { code: "locked" });
  }
  const byUser = checkRateLimit(`dept-head-user:${user.id}`, 5, 15 * 60_000);
  if (!byUser.allowed) return fail(429, "محاولات كثيرة لهذا الحساب، حاول بعد دقائق");

  /* لا رمز افتراضي: إن لم يُضبط سرّ قوي في الخادم تُعطَّل الترقية بالكامل ولا تُقارن أي قيمة. */
  if (!isDeptHeadPromotionEnabled()) return fail(503, "تفعيل رئيس القسم غير متاح على هذا الخادم", { code: "dept_head_disabled" });
  if (!isDeptHeadEligibleAccount(user)) return fail(403, "هذه الصلاحية متاحة لبريد الجامعة المؤسسي فقط", { code: "not_eligible" });

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return fail(400, "أدخل الرمز السري");
  if (!verifyDeptHeadCode(parsed.data.code.trim())) {
    checkRateLimit(lockKey, USER_FAILURE_LIMIT, FAILURE_WINDOW_MS);
    checkRateLimit(`dept-head-fail-ip:${client}`, CLIENT_FAILURE_LIMIT, FAILURE_WINDOW_MS);
    return fail(403, "الرمز السري غير صحيح", { code: "bad_code" });
  }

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
