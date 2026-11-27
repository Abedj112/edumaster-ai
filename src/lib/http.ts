/** مساعدات مشتركة لمسارات الـ API (استجابات JSON وقراءة الجسم). */

import { NextResponse, type NextRequest } from "next/server";

export const MAX_JSON_BYTES = 40 * 1024 * 1024;

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, error: string, details?: unknown): NextResponse {
  return json({ ok: false, error, ...(details === undefined ? {} : { details }) }, status);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export function clientKey(request: NextRequest | Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "local";
}

/** أصل الطلب (البروتوكول + المضيف) خلف الوكلاء: يُستعمل لبناء روابط مطلقة مثل رابط مسح QR. */
export function requestOrigin(request: Request): string {
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || "localhost:3000";
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
