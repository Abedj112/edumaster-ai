/** مساعدات مشتركة لمسارات الـ API (استجابات JSON وقراءة الجسم). */

import { NextResponse, type NextRequest } from "next/server";

import { errorReference, logServerError, scrubSecrets } from "@/lib/errorSafety";

export const MAX_JSON_BYTES = 40 * 1024 * 1024;

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, error: string, details?: unknown): NextResponse {
  return json({ ok: false, error, ...(details === undefined ? {} : { details }) }, status);
}

/** نص الخطأ بعد مسح الأسرار. للسجلات الخادمية فقط؛ لا يُعاد إلى العميل (استعمل serverError). */
export function errorMessage(error: unknown): string {
  return scrubSecrets(error instanceof Error ? error.message : String(error));
}

/**
 * خطأ داخلي غير متوقع: يُسجَّل تفصيله (ممسوح الأسرار) في الخادم فقط، والعميل يتلقى رسالة عامة ومرجعاً قصيراً
 * بدل نص الاستثناء الأصلي (قد يكشف مفاتيح أو مسارات أو بنية قاعدة البيانات).
 */
export function serverError(status: number, message: string, error: unknown): NextResponse {
  const ref = errorReference();
  logServerError(`${message} [ref ${ref}]`, error);
  return fail(status, message, { code: "server_error", ref });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type JsonBody = { ok: true; value: unknown } | { ok: false; response: NextResponse };

export async function readJsonBody(request: NextRequest | Request): Promise<JsonBody> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_JSON_BYTES) {
    return { ok: false, response: fail(413, "حجم الطلب أكبر من المسموح") };
  }
  try {
    return { ok: true, value: (await request.json()) as unknown };
  } catch {
    return { ok: false, response: fail(400, "جسم الطلب ليس JSON صالحاً") };
  }
}

const CLIENT_ADDRESS = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * مفتاح العميل لحدود المعدل. يُفضَّل ما يضعه الوكيل الموثوق ولا يستطيع المتصفح تزويره (x-vercel-forwarded-for ثم x-real-ip)،
 * ثم أول قيمة في x-forwarded-for. القيمة تُفحص كعنوان IP صالح (وإلا تُهمل) فلا يستطيع مهاجم إغراق الجدول بمفاتيح عشوائية طويلة.
 */
export function clientKey(request: NextRequest | Request): string {
  const candidates = [
    request.headers.get("x-vercel-forwarded-for"),
    request.headers.get("x-real-ip"),
    request.headers.get("x-forwarded-for")?.split(",")[0],
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && CLIENT_ADDRESS.test(value)) return value.toLowerCase();
  }
  return "local";
}

/** أصل الطلب (البروتوكول + المضيف) خلف الوكلاء: يُستعمل لبناء روابط مطلقة مثل رابط مسح QR. */
export function requestOrigin(request: Request): string {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || "localhost:3000";
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
