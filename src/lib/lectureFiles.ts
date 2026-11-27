/**
 * حفظ الملف الأصلي للمحاضرة (PDF/PPTX/DOCX/TXT/MD) ليعرضه «العارض» داخل المنصة.
 * الملفات تُحفظ في `<dataDir>/lecture-files/<lectureId>.bin` خارج الجذر العام، ولا تُخدَم إلا عبر
 * `/api/lectures/:id/file` بعد التحقق من الصلاحية (مدرس المساق، ضمان الجودة، أو طالب في مجموعة المساق والمحاضرة معتمدة).
 * في وضع التخزين بالذاكرة لا يُحفظ شيء (العارض يعرض النص المفهرس بدل الأصل).
 */

import { promises as fs } from "node:fs";
import path from "node:path";

import { getDataDir } from "@/lib/db/storage";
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

/** يحفظ الأصل؛ يعيد false إن تعذّر (لا يوقف الرفع). */
export async function saveLectureFile(lectureId: string, bytes: Uint8Array): Promise<boolean> {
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
  const file = fileFor(lectureId);
  if (!file) return null;
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}

export async function deleteLectureFile(lectureId: string): Promise<void> {
  const file = fileFor(lectureId);
  if (file) await fs.rm(file, { force: true }).catch(() => undefined);
}
