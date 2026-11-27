/**
 * حفظ الملف الأصلي للمحاضرة (PDF/PPTX/DOCX/TXT/MD) ليعرضه «العارض» داخل المنصة.
 *  - وضع PostgreSQL (Neon على Vercel): بايتات خاماً في جدول `edumaster_lecture_files` (BYTEA)، لأن قرص Vercel للقراءة فقط.
 *  - وضع الملف المحلي: `<dataDir>/lecture-files/<lectureId>.bin` خارج الجذر العام.
 * في الحالتين لا يُخدَم الملف إلا عبر `GET /api/lectures/:id/file` بعد التحقق من الصلاحية (مدرس المساق، ضمان الجودة، أو طالب
 * في مجموعة المساق والمحاضرة معتمدة). في وضع الذاكرة لا يُحفظ شيء (العارض يعرض النص المفهرس بدل الأصل).
 * النص المستخرج يبقى في القاعدة لعمل الذكاء الاصطناعي بصرف النظر عن حفظ الأصل.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import { getDataDir, getPgStoreForFiles } from "@/lib/db/storage";
import type { DocumentFormat } from "@/types/edumaster";

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export const FILE_MIME: Record<DocumentFormat, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
};

function fileFor(lectureId: string): string | null {
  if (!SAFE_ID.test(lectureId)) return null;
  return path.join(getDataDir(), "lecture-files", `${lectureId}.bin`);
}

/** يحفظ الأصل؛ يعيد false إن تعذّر (لا يوقف الرفع، والمستدعي يحذّر المدرس). */
export async function saveLectureFile(lectureId: string, bytes: Uint8Array, format: DocumentFormat): Promise<boolean> {
  if (!SAFE_ID.test(lectureId)) return false;
  try {
    const pg = await getPgStoreForFiles();
    if (pg) {
      await pg.putLectureFile(lectureId, FILE_MIME[format], bytes);
      return true;
    }
  } catch (error) {
    console.error("[EduMaster] تعذّر حفظ الملف الأصلي في قاعدة البيانات:", error instanceof Error ? error.message : String(error));
    return false;
  }
  const file = fileFor(lectureId);
  if (!file) return false;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
    return true;
  } catch {
    return false;
  }
}

export async function readLectureFile(lectureId: string): Promise<Buffer | null> {
  if (!SAFE_ID.test(lectureId)) return null;
  try {
    const pg = await getPgStoreForFiles();
    if (pg) {
      const stored = await pg.getLectureFile(lectureId);
      if (stored) return stored.bytes;
    }
  } catch (error) {
    console.error("[EduMaster] تعذّرت قراءة الملف الأصلي من قاعدة البيانات:", error instanceof Error ? error.message : String(error));
    return null;
  }
  const file = fileFor(lectureId);
  if (!file) return null;
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}

/** يحذف الأصل من قاعدة البيانات (وضع PostgreSQL) ومن القرص إن وُجد. يُرجع false إن تعذّر الحذف من القاعدة (سبب في السجل). */
export async function deleteLectureFile(lectureId: string): Promise<boolean> {
  if (!SAFE_ID.test(lectureId)) return true;
  let removed = true;
  try {
    const pg = await getPgStoreForFiles();
    if (pg) await pg.deleteLectureFile(lectureId);
  } catch (error) {
    removed = false;
    console.error("[EduMaster] تعذّر حذف الملف الأصلي من قاعدة البيانات:", error instanceof Error ? error.message : String(error));
  }
  const file = fileFor(lectureId);
  if (file) await fs.rm(file, { force: true }).catch(() => undefined);
  return removed;
}
