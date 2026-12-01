/**
 * الرفع المجزَّأ (يتجاوز حدّ جسم الطلب في Vercel ~4.5MB؛ كل جزء ≤ 3MB):
 *   PUT    /api/uploads/:id?purpose=&name=&mime=&size=&count=&index=   جسم خام (application/octet-stream) = جزء واحد
 *   POST   /api/uploads/:id?purpose=&name=&mime=&size=&count=          إنهاء الرفع والتحقق من اكتمال الأجزاء
 *   DELETE /api/uploads/:id                                            إلغاء الرفع وحذف أجزائه
 * purpose: lecture | assignment_reference (مدرس/رئيس قسم) · assignment_submission (طالب). المعرّف يولّده العميل (UUID) ويملكه المستخدم.
 * الحدود: 50MB للمحاضرة والملف المرجعي، 25MB لتسليم الطالب. الملف المكتمل يُستهلك بالمعرّف في مسار الرفع/التسليم.
 */

import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { UPLOAD_CHUNK_BYTES, type UploadPurpose } from "@/lib/uploadLimits";
import { UploadError, discardUpload, parsePurpose, parseUploadId, saveChunk, uploadStatus, validateMeta, type UploadMeta } from "@/lib/uploads";
import type { Guard } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

type Context = { params: Promise<{ id: string }> };

function uploadFail(error: unknown): NextResponse {
  if (error instanceof UploadError) return fail(error.status, error.message, { code: error.code, ...(error.details ? { info: error.details } : {}) });
  console.error("[EduMaster] خطأ في الرفع المجزَّأ:", error instanceof Error ? error.message : String(error));
  return fail(503, "تعذّر حفظ الجزء في مخزن الرفع. أعد المحاولة.");
}

/** المدرس/رئيس القسم يرفعان المحاضرات والملف المرجعي؛ الطالب يرفع تسليماته فقط. */
function purposeAllowed(guard: Extract<Guard, { ok: true }>, purpose: UploadPurpose): boolean {
  if (guard.principal.kind !== "user") return false;
  const role = guard.principal.user.role;
  if (purpose === "assignment_submission") return role === "student";
  return role === "instructor" || role === "dept_head";
}

async function authorize(request: NextRequest, context: Context): Promise<{ ok: true; userId: string; uploadId: string; purpose: UploadPurpose; query: URLSearchParams } | { ok: false; response: NextResponse }> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard;
  if (guard.principal.kind !== "user") return { ok: false, response: fail(403, "الرفع لحسابات المستخدمين فقط") };
  try {
    const { id } = await context.params;
    const uploadId = parseUploadId(id);
    const query = request.nextUrl.searchParams;
    const purpose = parsePurpose(query.get("purpose"));
    if (!purposeAllowed(guard, purpose)) return { ok: false, response: fail(403, "هذا النوع من الرفع غير متاح لحسابك", { code: "forbidden" }) };
    return { ok: true, userId: guard.principal.user.id, uploadId, purpose, query };
  } catch (error) {
    return { ok: false, response: uploadFail(error) };
  }
}

function metaFrom(auth: { userId: string; uploadId: string; purpose: UploadPurpose; query: URLSearchParams }): UploadMeta {
  return validateMeta({ uploadId: auth.uploadId, userId: auth.userId, purpose: auth.purpose, fileName: auth.query.get("name"), mime: auth.query.get("mime"), totalSize: auth.query.get("size"), chunkCount: auth.query.get("count") });
}

export async function PUT(request: NextRequest, context: Context): Promise<NextResponse> {
  const auth = await authorize(request, context);
  if (!auth.ok) return auth.response;
  const limit = checkRateLimit(`upload-chunk:${auth.userId}`, 240, 60_000);
  if (!limit.allowed) return fail(429, `أرسلت أجزاء كثيرة بسرعة، حاول بعد ${limit.retryAfterSeconds} ثانية`);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > UPLOAD_CHUNK_BYTES + 4096) return fail(413, "الجزء أكبر من 3MB", { code: "chunk_too_large" });
  try {
    const meta = metaFrom(auth);
    const index = Number(auth.query.get("index"));
    const bytes = new Uint8Array(await request.arrayBuffer());
    const status = await saveChunk(meta, index, bytes);
    return json({ ok: true, index, received: status.received.length, chunkCount: meta.chunkCount, complete: status.complete });
  } catch (error) {
    return uploadFail(error);
  }
}

export async function POST(request: NextRequest, context: Context): Promise<NextResponse> {
  const auth = await authorize(request, context);
  if (!auth.ok) return auth.response;
  try {
    const meta = metaFrom(auth);
    const status = await uploadStatus(auth.uploadId, auth.userId);
    if (!status) return fail(404, "الرفع غير موجود أو انتهت صلاحيته؛ أعد رفع الملف", { code: "upload_missing" });
    if (status.meta.totalSize !== meta.totalSize || status.meta.chunkCount !== meta.chunkCount || status.meta.purpose !== meta.purpose) return fail(409, "بيانات الرفع لا تطابق ما أُرسل", { code: "upload_mismatch" });
    if (!status.complete) {
      const missing = Array.from({ length: meta.chunkCount }, (_, index) => index).filter((index) => !status.received.includes(index));
      return fail(409, "الرفع غير مكتمل؛ أعد إرسال الأجزاء الناقصة", { code: "upload_incomplete", missing });
    }
    return json({ ok: true, uploadId: auth.uploadId, fileName: status.meta.fileName, size: status.meta.totalSize, mime: status.meta.mime, chunkCount: status.meta.chunkCount });
  } catch (error) {
    return uploadFail(error);
  }
}

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  const auth = await authorize(request, context);
  if (!auth.ok) return auth.response;
  try {
    const status = await uploadStatus(auth.uploadId, auth.userId);
    if (status) await discardUpload(auth.uploadId);
    return json({ ok: true });
  } catch (error) {
    return uploadFail(error);
  }
}
