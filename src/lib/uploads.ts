/**
 * مخزن الرفع المجزَّأ (Chunked Upload): يتجاوز حدّ جسم الطلب في Vercel (~4.5MB) بإرسال الملف أجزاءً كل جزء ≤ 3MB،
 * ثم يجمّعها المسار المستقبِل (رفع محاضرة أو تسليم واجب) في بايتات واحدة.
 *
 * الأجزاء تُحفظ في مخزن مشترك بين نسخ الخادم كي يجد أي نسخة أجزاء نسخة أخرى:
 *  - وضع PostgreSQL: جدول edumaster_upload_chunks (BYTEA).
 *  - وضع الملف المحلي: <dataDir>/upload-chunks/<uploadId>/ (meta.json + <index>.part).
 *  - إن كان القرص للقراءة فقط (وضع الذاكرة): Map داخل العملية (يعمل على نسخة واحدة فقط).
 * الأجزاء المهجورة تُنظَّف تلقائياً بعد 6 ساعات عند كل كتابة جزء جديد.
 *
 * الملكية: كل رفع يخص المستخدم الذي بدأه؛ لا يستطيع غيره كتابة جزء فيه أو إنهاءه أو استهلاكه.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import { getDataDir, getPgStoreForFiles } from "@/lib/db/storage";
import { isBlockedFileName, sanitizeFileName, verifyUploadContent, type UploadContentVerdict } from "@/lib/fileSafety";
import {
  UPLOAD_CHUNK_BYTES,
  UPLOAD_PURPOSES,
  allowedExtensionsFor,
  chunkCountFor,
  extensionMessage,
  fileExtension,
  uploadLimitBytes,
  uploadOversizeMessage,
  type UploadPurpose,
} from "@/lib/uploadLimits";

export const UPLOAD_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const STALE_MS = 6 * 60 * 60 * 1000;

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

export interface UploadMeta {
  uploadId: string;
  userId: string;
  purpose: UploadPurpose;
  fileName: string;
  mime: string;
  totalSize: number;
  chunkCount: number;
}

export interface UploadStatus {
  meta: UploadMeta;
  /** فهارس الأجزاء المستلمة (مرتَّبة). */
  received: number[];
  /** مجموع بايتات الأجزاء المستلمة. */
  receivedBytes: number;
  complete: boolean;
}

export interface AssembledUpload {
  meta: UploadMeta;
  bytes: Buffer;
}

interface ChunkInfo {
  index: number;
  size: number;
}

interface Backend {
  put(meta: UploadMeta, index: number, bytes: Uint8Array): Promise<void>;
  /** الوصف والأجزاء المستلمة، أو null إن لم يوجد أي جزء. */
  list(uploadId: string): Promise<{ meta: UploadMeta; chunks: ChunkInfo[] } | null>;
  read(uploadId: string, indexes: readonly number[]): Promise<Buffer[]>;
  remove(uploadId: string): Promise<void>;
}

/* ───────── PostgreSQL ───────── */

function pgBackend(pg: NonNullable<Awaited<ReturnType<typeof getPgStoreForFiles>>>): Backend {
  return {
    async put(meta, index, bytes) {
      await pg.putUploadChunk({ uploadId: meta.uploadId, index, userId: meta.userId, purpose: meta.purpose, fileName: meta.fileName, mime: meta.mime, totalSize: meta.totalSize, chunkCount: meta.chunkCount, bytes });
    },
    async list(uploadId) {
      const rows = await pg.listUploadChunks(uploadId);
      const first = rows[0];
      if (!first || !isPurpose(first.purpose)) return null;
      return {
        meta: { uploadId, userId: first.userId, purpose: first.purpose, fileName: first.fileName, mime: first.mime, totalSize: first.totalSize, chunkCount: first.chunkCount },
        chunks: rows.map((row) => ({ index: row.index, size: row.size })),
      };
    },
    async read(uploadId) {
      return pg.readUploadChunks(uploadId);
    },
    async remove(uploadId) {
      await pg.deleteUploadChunks(uploadId);
    },
  };
}

/* ───────── قرص محلي ───────── */

const UPLOAD_DIR = "upload-chunks";

function uploadDir(uploadId: string): string {
  return path.join(getDataDir(), UPLOAD_DIR, uploadId);
}

async function purgeStaleDirs(): Promise<void> {
  const base = path.join(getDataDir(), UPLOAD_DIR);
  let names: string[];
  try {
    names = await fs.readdir(base);
  } catch {
    return;
  }
  const limit = Date.now() - STALE_MS;
  for (const name of names) {
    const dir = path.join(base, name);
    const stat = await fs.stat(dir).catch(() => null);
    if (stat && stat.mtimeMs < limit) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const fsBackend: Backend = {
  async put(meta, index, bytes) {
    const dir = uploadDir(meta.uploadId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "meta.json"), JSON.stringify(meta), "utf8");
    await fs.writeFile(path.join(dir, `${index}.part`), bytes);
    void purgeStaleDirs();
  },
  async list(uploadId) {
    const dir = uploadDir(uploadId);
    let metaText: string;
    try {
      metaText = await fs.readFile(path.join(dir, "meta.json"), "utf8");
    } catch {
      return null;
    }
    const meta = JSON.parse(metaText) as UploadMeta;
    const names = await fs.readdir(dir);
    const chunks: ChunkInfo[] = [];
    for (const name of names) {
      const match = /^(\d{1,4})\.part$/.exec(name);
      if (!match) continue;
      const stat = await fs.stat(path.join(dir, name));
      chunks.push({ index: Number(match[1]), size: stat.size });
    }
    chunks.sort((a, b) => a.index - b.index);
    return { meta, chunks };
  },
  async read(uploadId, indexes) {
    const dir = uploadDir(uploadId);
    return Promise.all(indexes.map((index) => fs.readFile(path.join(dir, `${index}.part`))));
  },
  async remove(uploadId) {
    await fs.rm(uploadDir(uploadId), { recursive: true, force: true });
  },
};

/* ───────── ذاكرة العملية ───────── */

interface MemoryUpload {
  meta: UploadMeta;
  chunks: Map<number, Buffer>;
  touchedAt: number;
}

const memoryUploads = ((globalThis as { __edumasterUploads?: Map<string, MemoryUpload> }).__edumasterUploads ??= new Map());

const memoryBackend: Backend = {
  async put(meta, index, bytes) {
    const now = Date.now();
    for (const [id, upload] of memoryUploads) if (now - upload.touchedAt > STALE_MS) memoryUploads.delete(id);
    const entry = memoryUploads.get(meta.uploadId) ?? { meta, chunks: new Map<number, Buffer>(), touchedAt: now };
    entry.touchedAt = now;
    entry.chunks.set(index, Buffer.from(bytes));
    memoryUploads.set(meta.uploadId, entry);
  },
  async list(uploadId) {
    const entry = memoryUploads.get(uploadId);
    if (!entry) return null;
    return { meta: entry.meta, chunks: [...entry.chunks.entries()].map(([index, data]) => ({ index, size: data.length })).sort((a, b) => a.index - b.index) };
  },
  async read(uploadId, indexes) {
    const entry = memoryUploads.get(uploadId);
    return indexes.map((index) => entry?.chunks.get(index) ?? Buffer.alloc(0));
  },
  async remove(uploadId) {
    memoryUploads.delete(uploadId);
  },
};

let diskWritable: boolean | null = null;

async function probeDisk(): Promise<boolean> {
  if (diskWritable !== null) return diskWritable;
  try {
    const dir = path.join(getDataDir(), UPLOAD_DIR);
    await fs.mkdir(dir, { recursive: true });
    const probe = path.join(dir, `.probe-${process.pid}`);
    await fs.writeFile(probe, "ok");
    await fs.rm(probe, { force: true });
    diskWritable = true;
  } catch {
    diskWritable = false;
  }
  return diskWritable;
}

async function backend(): Promise<Backend> {
  const pg = await getPgStoreForFiles();
  if (pg) return pgBackend(pg);
  return (await probeDisk()) ? fsBackend : memoryBackend;
}

/** لاختبارات الأتمتة: يعيد فحص قابلية الكتابة على القرص. */
export function resetUploadBackendForTests(): void {
  diskWritable = null;
  memoryUploads.clear();
}

/* ───────── التحقق ───────── */

function isPurpose(value: string): value is UploadPurpose {
  return (UPLOAD_PURPOSES as readonly string[]).includes(value);
}

export function parsePurpose(value: unknown): UploadPurpose {
  if (typeof value !== "string" || !isPurpose(value)) throw new UploadError("غرض الرفع غير صالح", 400, "invalid_purpose");
  return value;
}

/**
 * يرفض الرفع المحظور أو النشط (HTML/SVG/سكربت/تنفيذي) فور اكتشافه. تطابق التوقيع مع الامتداد (content_mismatch)
 * يفحصه مستهلك الملف نفسه (المحاضرة/الواجب) برسالته وكوده الخاصين، فلا يُرفض هنا.
 */
function rejectUnsafeUpload(verdict: UploadContentVerdict): void {
  if (verdict.ok || verdict.code === "content_mismatch") return;
  const code = verdict.code === "blocked_extension" ? "bad_extension" : (verdict.code ?? "bad_content");
  throw new UploadError(verdict.message ?? "ملف غير مقبول", 415, code);
}

export function parseUploadId(value: unknown): string {
  if (typeof value !== "string" || !UPLOAD_ID_PATTERN.test(value)) throw new UploadError("معرّف الرفع غير صالح", 400, "invalid_upload_id");
  return value;
}

/** يتحقق من وصف الرفع (الاسم والحجم والعدد والامتداد) قبل قبول أي جزء. */
export function validateMeta(input: { uploadId: string; userId: string; purpose: UploadPurpose; fileName: unknown; mime: unknown; totalSize: unknown; chunkCount: unknown }): UploadMeta {
  const fileName = typeof input.fileName === "string" ? sanitizeFileName(input.fileName, "") : "";
  if (!fileName) throw new UploadError("اسم الملف مطلوب", 400, "invalid_name");
  if (isBlockedFileName(fileName)) throw new UploadError("نوع الملف محظور لأسباب أمنية (HTML/SVG/السكربت/التنفيذية)", 415, "bad_extension");
  const totalSize = Number(input.totalSize);
  if (!Number.isInteger(totalSize) || totalSize < 1) throw new UploadError("الملف فارغ", 422, "empty");
  if (totalSize > uploadLimitBytes(input.purpose)) throw new UploadError(uploadOversizeMessage(input.purpose, totalSize), 413, "too_large");
  const chunkCount = Number(input.chunkCount);
  if (!Number.isInteger(chunkCount) || chunkCount !== chunkCountFor(totalSize)) throw new UploadError("عدد الأجزاء لا يطابق حجم الملف", 400, "invalid_chunk_count");
  if (!allowedExtensionsFor(input.purpose).includes(fileExtension(fileName))) throw new UploadError(extensionMessage(input.purpose), 415, "bad_extension");
  const mime = typeof input.mime === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(input.mime) ? input.mime.slice(0, 120) : "application/octet-stream";
  return { uploadId: input.uploadId, userId: input.userId, purpose: input.purpose, fileName, mime, totalSize, chunkCount };
}

function sameUpload(a: UploadMeta, b: UploadMeta): boolean {
  return a.userId === b.userId && a.purpose === b.purpose && a.fileName === b.fileName && a.totalSize === b.totalSize && a.chunkCount === b.chunkCount;
}

/* ───────── العمليات ───────── */

/** يحفظ جزءاً واحداً (≤ 3MB). تكرار نفس الفهرس يستبدل الجزء (إعادة محاولة آمنة). */
export async function saveChunk(meta: UploadMeta, index: number, bytes: Uint8Array): Promise<UploadStatus> {
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunkCount) throw new UploadError("فهرس الجزء خارج النطاق", 400, "invalid_index");
  if (bytes.length === 0) throw new UploadError("الجزء فارغ", 422, "empty_chunk");
  if (bytes.length > UPLOAD_CHUNK_BYTES) throw new UploadError("الجزء أكبر من 3MB", 413, "chunk_too_large");
  const isLast = index === meta.chunkCount - 1;
  const expected = isLast ? meta.totalSize - UPLOAD_CHUNK_BYTES * (meta.chunkCount - 1) : UPLOAD_CHUNK_BYTES;
  if (bytes.length !== expected) throw new UploadError("حجم الجزء لا يطابق التقسيم المعلن", 400, "invalid_chunk_size");
  /* الجزء الأول يحمل توقيع الملف: يُرفض المتنكّر/النشط مبكراً قبل استقبال بقية الأجزاء. */
  if (index === 0) {
    const verdict = verifyUploadContent(meta.fileName, bytes.subarray(0, Math.min(bytes.length, 4096)), allowedExtensionsFor(meta.purpose));
    rejectUnsafeUpload(verdict);
  }
  const store = await backend();
  const existing = await store.list(meta.uploadId);
  if (existing && existing.meta.userId !== meta.userId) throw new UploadError("معرّف الرفع مستخدم", 403, "upload_forbidden");
  if (existing && !sameUpload(existing.meta, meta)) throw new UploadError("بيانات الرفع تغيّرت أثناء الإرسال؛ ابدأ رفعاً جديداً", 409, "upload_mismatch");
  await store.put(meta, index, bytes);
  const status = await uploadStatus(meta.uploadId, meta.userId);
  if (!status) throw new UploadError("تعذّر حفظ الجزء", 500, "chunk_lost");
  return status;
}

/** حالة رفع المستخدم (null إن لم يوجد). يرمي 403 إن كان الرفع لغيره. */
export async function uploadStatus(uploadId: string, userId: string): Promise<UploadStatus | null> {
  const store = await backend();
  const found = await store.list(uploadId);
  if (!found) return null;
  if (found.meta.userId !== userId) throw new UploadError("هذا الرفع ليس لك", 403, "upload_forbidden");
  const received = found.chunks.map((chunk) => chunk.index);
  const receivedBytes = found.chunks.reduce((sum, chunk) => sum + chunk.size, 0);
  const complete = received.length === found.meta.chunkCount && received.every((value, position) => value === position) && receivedBytes === found.meta.totalSize;
  return { meta: found.meta, received, receivedBytes, complete };
}

/** يجمّع الأجزاء في بايتات واحدة بعد التحقق من الملكية والغرض والاكتمال. لا يحذفها (استدعِ discardUpload بعد النجاح). */
export async function assembleUpload(uploadId: string, userId: string, purpose: UploadPurpose): Promise<AssembledUpload> {
  const status = await uploadStatus(uploadId, userId);
  if (!status) throw new UploadError("الرفع غير موجود أو انتهت صلاحيته؛ أعد رفع الملف", 404, "upload_missing");
  if (status.meta.purpose !== purpose) throw new UploadError("هذا الرفع لا يخص هذه العملية", 409, "upload_purpose");
  if (!status.complete) {
    const missing = Array.from({ length: status.meta.chunkCount }, (_, index) => index).filter((index) => !status.received.includes(index));
    throw new UploadError("الرفع غير مكتمل؛ أعد إرسال الأجزاء الناقصة", 409, "upload_incomplete", { missing });
  }
  const store = await backend();
  const parts = await store.read(uploadId, status.received);
  const bytes = Buffer.concat(parts);
  if (bytes.length !== status.meta.totalSize) throw new UploadError("الملف المجمَّع لا يطابق الحجم المعلن؛ أعد الرفع", 422, "assembled_mismatch");
  const verdict = verifyUploadContent(status.meta.fileName, bytes.subarray(0, Math.min(bytes.length, 4096)), allowedExtensionsFor(status.meta.purpose));
  rejectUnsafeUpload(verdict);
  return { meta: status.meta, bytes };
}

export async function discardUpload(uploadId: string): Promise<void> {
  if (!UPLOAD_ID_PATTERN.test(uploadId)) return;
  try {
    const store = await backend();
    await store.remove(uploadId);
  } catch (error) {
    console.error("[EduMaster] تعذّر حذف أجزاء الرفع:", error instanceof Error ? error.message : String(error));
  }
}
