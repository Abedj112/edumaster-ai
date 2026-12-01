/**
 * عميل الرفع المجزَّأ (المتصفح فقط): يقسّم الملف إلى أجزاء ≤ 3MB ويرسلها تباعاً إلى /api/uploads/:id بـ XMLHttpRequest
 * (لأن fetch لا يعطي تقدّم الإرسال)، مع نسبة مئوية دقيقة وإعادة محاولة لكل جزء عند أخطاء الشبكة/الخادم المؤقتة،
 * ثم يستدعي إنهاء الرفع ويعيد معرّف الرفع الذي يُمرَّر لمسار الاستهلاك (رفع المحاضرة أو تسليم الواجب).
 * الحدود: 50MB للمحاضرة والملف المرجعي، 25MB لتسليم الطالب (انظر uploadLimits.ts).
 */

import { UPLOAD_CHUNK_BYTES, allowedExtensionsFor, chunkCountFor, extensionMessage, fileExtension, uploadLimitBytes, uploadOversizeMessage, type UploadPurpose } from "@/lib/uploadLimits";

export interface ChunkedUploadResult {
  uploadId: string;
  fileName: string;
  size: number;
  mime: string;
}

export interface ChunkedUploadOptions {
  file: File;
  purpose: UploadPurpose;
  /** نسبة التقدّم الكلية 0–100 (أعداد صحيحة). */
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export class ChunkedUploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ChunkedUploadError";
  }
}

const MAX_ATTEMPTS = 3;

/** يتحقق محلياً (حجم/امتداد/فراغ) قبل أي إرسال؛ يعيد رسالة الخطأ أو null. */
export function validateUploadFile(file: File, purpose: UploadPurpose): string | null {
  if (file.size === 0) return "الملف فارغ.";
  if (file.size > uploadLimitBytes(purpose)) return uploadOversizeMessage(purpose, file.size);
  if (!allowedExtensionsFor(purpose).includes(fileExtension(file.name))) return extensionMessage(purpose);
  return null;
}

function newUploadId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

function describe(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error) return parsed.error;
  } catch {
    /* ردّ ليس JSON (مثل 413 النصي من منصة الاستضافة) */
  }
  if (status === 401) return "انتهت الجلسة. سجّل الدخول من جديد ثم أعد المحاولة.";
  if (status === 413) return "رفض الخادم حجم الجزء. أعد المحاولة، وإن تكرر الخطأ فاتصل بالمسؤول.";
  if (status === 429) return "أرسلت أجزاء كثيرة بسرعة؛ انتظر قليلاً ثم أعد المحاولة.";
  return `تعذّر إرسال الملف (رمز ${status}).`;
}

function sendRequest(method: "PUT" | "POST" | "DELETE", url: string, body: Blob | null, onBytes: ((loaded: number) => void) | null, signal?: AbortSignal): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;
    if (body) xhr.setRequestHeader("content-type", "application/octet-stream");
    if (onBytes && xhr.upload) xhr.upload.onprogress = (event) => onBytes(event.lengthComputable ? event.loaded : 0);
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new ChunkedUploadError("انقطع الاتصال أثناء الرفع. تحقق من الإنترنت.", 0, true));
    xhr.ontimeout = () => reject(new ChunkedUploadError("انتهت مهلة الرفع.", 0, true));
    xhr.onabort = () => reject(new ChunkedUploadError("أُلغي الرفع.", 0, false));
    xhr.timeout = 120_000;
    if (signal) {
      if (signal.aborted) {
        reject(new ChunkedUploadError("أُلغي الرفع.", 0, false));
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(body);
  });
}

function query(options: { purpose: UploadPurpose; file: File; mime: string }, index?: number): string {
  const params = new URLSearchParams({ purpose: options.purpose, name: options.file.name, mime: options.mime, size: String(options.file.size), count: String(chunkCountFor(options.file.size)) });
  if (index !== undefined) params.set("index", String(index));
  return params.toString();
}

/** يرفع الملف مجزَّأً ويعيد معرّف الرفع بعد التحقق من اكتمال الأجزاء على الخادم. */
export async function uploadFileChunked(options: ChunkedUploadOptions): Promise<ChunkedUploadResult> {
  const { file, purpose, onProgress, signal } = options;
  const invalid = validateUploadFile(file, purpose);
  if (invalid) throw new ChunkedUploadError(invalid, 400, false);

  const uploadId = newUploadId();
  const mime = file.type && /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : "application/octet-stream";
  const count = chunkCountFor(file.size);
  const base = `/api/uploads/${encodeURIComponent(uploadId)}`;
  const info = { purpose, file, mime };
  let confirmed = 0;
  let lastPercent = -1;
  const report = (loadedInChunk: number): void => {
    /* لا نبلّغ 100% قبل نجاح الإنهاء على الخادم، فنحجز آخر نقطة مئوية للخطوة الأخيرة. */
    const percent = Math.min(99, Math.floor(((confirmed + loadedInChunk) / file.size) * 100));
    if (percent !== lastPercent) {
      lastPercent = percent;
      onProgress?.(percent);
    }
  };
  report(0);

  try {
    for (let index = 0; index < count; index += 1) {
      const start = index * UPLOAD_CHUNK_BYTES;
      const part = file.slice(start, Math.min(file.size, start + UPLOAD_CHUNK_BYTES));
      let attempt = 0;
      for (;;) {
        attempt += 1;
        try {
          const response = await sendRequest("PUT", `${base}?${query(info, index)}`, part, (loaded) => report(Math.min(loaded, part.size)), signal);
          if (response.status >= 200 && response.status < 300) break;
          const message = describe(response.status, response.text);
          throw new ChunkedUploadError(message, response.status, response.status >= 500);
        } catch (error) {
          const failure = error instanceof ChunkedUploadError ? error : new ChunkedUploadError("تعذّر إرسال الجزء.", 0, true);
          if (!failure.retryable || attempt >= MAX_ATTEMPTS || signal?.aborted) throw failure;
          await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
        }
      }
      confirmed += part.size;
      report(0);
    }

    const done = await sendRequest("POST", `${base}?${query(info)}`, null, null, signal);
    if (done.status < 200 || done.status >= 300) throw new ChunkedUploadError(describe(done.status, done.text), done.status, false);
    onProgress?.(100);
    return { uploadId, fileName: file.name, size: file.size, mime };
  } catch (error) {
    /* فشل أو إلغاء: نحاول حذف الأجزاء المتروكة (أفضل جهد؛ والتنظيف الدوري يتكفل بالباقي). */
    void sendRequest("DELETE", `${base}?${query(info)}`, null, null).catch(() => undefined);
    throw error instanceof ChunkedUploadError ? error : new ChunkedUploadError("تعذّر رفع الملف.", 0, false);
  }
}

/** يحذف رفعاً مكتملاً لم يُستهلك (إلغاء المستخدم قبل الإرسال النهائي). */
export async function discardChunkedUpload(uploadId: string, purpose: UploadPurpose): Promise<void> {
  await sendRequest("DELETE", `/api/uploads/${encodeURIComponent(uploadId)}?purpose=${purpose}`, null, null).catch(() => undefined);
}
