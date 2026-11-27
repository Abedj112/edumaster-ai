/**
 * التحقق المركزي بـ zod لكل مدخلات الـ API (الجسم، معاملات الاستعلام، معرّفات المسار) قبل أي منطق أو وصول للقاعدة.
 * هذه هي البوابة الأولى (الشكل والنوع والحدود القصوى)؛ المدققات الدلالية الخاصة بكل مجال تبقى خلفها كطبقة ثانية.
 * الأخطاء موحَّدة: 400 + رسالة عربية قصيرة، دون أي أثر لتفاصيل داخلية.
 */

import type { NextRequest, NextResponse } from "next/server";
import { z, type ZodTypeAny } from "zod";

import { fail } from "@/lib/http";

/** معرّف سجل: أحرف لاتينية وأرقام و . _ : @ - فقط (يمنع المسارات والرموز الخاصة). */
export const ID_PATTERN = /^[A-Za-z0-9_.:@-]{1,120}$/;
export const idString = z.string().regex(ID_PATTERN, "معرّف غير صالح");
export const optionalId = idString.optional();
export const boundedText = (max: number) => z.string().max(max);
export const optionalText = (max: number) => z.string().max(max).optional();

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

function describe(error: z.ZodError): string {
  const issue = error.issues[0];
  const field = issue && issue.path.length > 0 ? String(issue.path[0]) : null;
  return field ? `قيمة غير صالحة للحقل «${field}»` : "بيانات الطلب غير صالحة";
}

/** يتحقق من قيمة (جسم JSON) مقابل مخطط؛ الحقول غير المعرَّفة تُسقَط. */
export function parseBody<S extends ZodTypeAny>(value: unknown, schema: S): Parsed<z.infer<S>> {
  const result = schema.safeParse(value);
  if (!result.success) return { ok: false, response: fail(400, describe(result.error), { code: "invalid_input" }) };
  return { ok: true, data: result.data as z.infer<S> };
}

/** يتحقق من معاملات الاستعلام (القيمة الأولى لكل مفتاح). */
export function parseQuery<S extends ZodTypeAny>(request: NextRequest | Request, schema: S): Parsed<z.infer<S>> {
  const url = request instanceof Request ? new URL(request.url) : (request as NextRequest).nextUrl;
  const raw: Record<string, string> = {};
  for (const key of new Set(url.searchParams.keys())) raw[key] = url.searchParams.get(key) ?? "";
  const result = schema.safeParse(raw);
  if (!result.success) return { ok: false, response: fail(400, describe(result.error), { code: "invalid_input" }) };
  return { ok: true, data: result.data as z.infer<S> };
}

/** يتحقق من معرّف في مسار الطلب (/x/[id]). */
export function parseIdParam(id: unknown): Parsed<string> {
  const result = idString.safeParse(id);
  if (!result.success) return { ok: false, response: fail(404, "العنصر غير موجود") };
  return { ok: true, data: result.data };
}
