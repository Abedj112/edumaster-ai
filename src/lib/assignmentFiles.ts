/**
 * حفظ ملفات الواجبات (المرجع من الدكتور وتسليمات الطلبة) خارج سجلات JSON:
 *  - وضع PostgreSQL: جدول edumaster_assignment_files (BYTEA).
 *  - وضع الملف المحلي: <dataDir>/assignment-files/<fileId>.bin (خارج الجذر العام).
 *  - إن كان القرص للقراءة فقط (وضع الذاكرة): Map داخل العملية، يتوافق مع بقية القاعدة التي تعمل في الذاكرة حينها.
 * لا تُخدَم الملفات إلا عبر GET /api/assignment-files/:fileId بعد التحقق من الصلاحية.
 * نوع المحتوى يُشتقّ من الامتداد المعتمد (لا من ما يرسله العميل) ويُفحص توقيع البايتات الأولى لرفض الملفات المتنكّرة.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

import { getDataDir, getPgStoreForFiles } from "@/lib/db/storage";
import { fileExtension } from "@/lib/uploadLimits";

const SAFE_ID = /^af-[a-f0-9]{12}$/;

export function newAssignmentFileId(): string {
  return `af-${randomBytes(6).toString("hex")}`;
}

export function isAssignmentFileId(value: string): boolean {
  return SAFE_ID.test(value);
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  doc: "application/msword",
  ppt: "application/vnd.ms-powerpoint",
  xls: "application/vnd.ms-excel",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
};

/** أنواع تُعرَض داخل المتصفح (معاينة)؛ كل ما عداها يُنزَّل فقط. */
const INLINE_EXTENSIONS = new Set(["pdf", "png", "jpg", "jpeg", "webp"]);

export function mimeForFileName(name: string): string {
  return MIME_BY_EXT[fileExtension(name)] ?? "application/octet-stream";
}

export function isInlineViewable(name: string): boolean {
  return INLINE_EXTENSIONS.has(fileExtension(name));
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** يتحقق أن البايتات تطابق الامتداد المعلن (توقيعات الملفات المعروفة؛ النصوص بلا بايتات صفرية). */
export function contentMatchesExtension(fileName: string, bytes: Uint8Array): boolean {
  const ext = fileExtension(fileName);
  if (bytes.length === 0) return false;
  switch (ext) {
    case "pdf":
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46]);
    case "docx":
    case "pptx":
    case "xlsx":
    case "zip":
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]);
    case "doc":
    case "ppt":
    case "xls":
      return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0]);
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "webp":
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    case "txt":
    case "md":
      return !bytes.subarray(0, Math.min(bytes.length, 4096)).includes(0);
    default:
      return false;
  }
}

const memoryFiles = ((globalThis as { __edumasterAssignmentFiles?: Map<string, { mime: string; bytes: Buffer }> }).__edumasterAssignmentFiles ??= new Map());

function fileFor(fileId: string): string | null {
  if (!SAFE_ID.test(fileId)) return null;
  return path.join(getDataDir(), "assignment-files", `${fileId}.bin`);
}

/** يحفظ الملف؛ يرمي عند الفشل (المستدعي لا يحفظ السجل بلا ملف). */
export async function saveAssignmentFile(fileId: string, assignmentId: string, mime: string, bytes: Uint8Array): Promise<void> {
  if (!SAFE_ID.test(fileId)) throw new Error("معرّف ملف غير صالح");
  const pg = await getPgStoreForFiles();
  if (pg) {
    await pg.putAssignmentFile(fileId, assignmentId, mime, bytes);
    return;
  }
  const file = fileFor(fileId);
  if (file) {
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, bytes);
      return;
    } catch {
      /* قرص للقراءة فقط: ننتقل إلى الذاكرة */
    }
  }
  memoryFiles.set(fileId, { mime, bytes: Buffer.from(bytes) });
}

export async function readAssignmentFile(fileId: string): Promise<{ mime: string; bytes: Buffer } | null> {
  if (!SAFE_ID.test(fileId)) return null;
  const pg = await getPgStoreForFiles();
  if (pg) return pg.getAssignmentFile(fileId);
  const cached = memoryFiles.get(fileId);
  if (cached) return cached;
  const file = fileFor(fileId);
  if (!file) return null;
  try {
    return { mime: "application/octet-stream", bytes: await fs.readFile(file) };
  } catch {
    return null;
  }
}

/** يحذف ملفاً (أفضل جهد؛ الفشل يُسجَّل ولا يوقف العملية). */
export async function deleteAssignmentFile(fileId: string): Promise<void> {
  if (!SAFE_ID.test(fileId)) return;
  memoryFiles.delete(fileId);
  try {
    const pg = await getPgStoreForFiles();
    if (pg) await pg.deleteAssignmentFile(fileId);
  } catch (error) {
    console.error("[EduMaster] تعذّر حذف ملف واجب من قاعدة البيانات:", error instanceof Error ? error.message : String(error));
  }
  const file = fileFor(fileId);
  if (file) await fs.rm(file, { force: true }).catch(() => undefined);
}

export async function deleteAssignmentFiles(fileIds: readonly string[]): Promise<void> {
  for (const fileId of fileIds) await deleteAssignmentFile(fileId);
}
