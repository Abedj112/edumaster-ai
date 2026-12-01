/**
 * استخراج النص من ملفات المحاضرات (PDF / TXT / Markdown) مقسّماً حسب الصفحات.
 *
 * - PDF: يُقرأ بـ pdf.js عبر unpdf، ثم تُعاد سطور كل صفحة من مواضع العناصر
 *   (وليس من ترتيب الدفق)، وهذا يصلح ملفات PDF العربية التي تخرج بأشكال العرض
 *   المعكوسة (مثل ملفات Chrome/Skia). الخطوط الأكبر من متن الصفحة تُحوَّل إلى
 *   عناوين Markdown ليستفيد منها محلل المفاهيم.
 * - PPTX: كل شريحة صفحة (نص الشريحة وملاحظات المتحدث) · DOCX: نص المستند مقسّماً بفقرات متوازنة (عبر jszip بلا تبعيات إضافية).
 * - TXT/MD: يُقسَّم بعلامات صفحات صريحة (form feed، «--- صفحة 3 ---»، `<!-- page 3 -->`)
 *   أو تلقائياً بفقرات متوازنة قبل العناوين حيثما أمكن.
 * - الترقيم هنا محلي (يبدأ من 1)؛ الترقيم التراكمي على مستوى المساق يطبّقه ingest.ts.
 */

import { dangerousLeadingContent, isBlockedFileName, lastExtension } from "@/lib/fileSafety";
import JSZip from "jszip";

import { sanitizePostgresText } from "@/lib/postgresText";
import { MAX_UPLOAD_BYTES, oversizeMessage } from "@/lib/uploadLimits";
import type { DocumentFormat } from "@/types/edumaster";

/** حدّ حجم الملف (4MB على Vercel، 15MB خلاف ذلك، أو EDUMASTER_MAX_UPLOAD_MB). */
export { MAX_UPLOAD_BYTES };
export const MAX_PAGES = 400;
const TARGET_PAGE_CHARS = 1800;
const MAX_PAGE_CHARS = 2800;

export interface ExtractedPage {
  /** رقم الصفحة داخل الملف نفسه (1…n). */
  page: number;
  text: string;
}

export interface ExtractedDocument {
  format: DocumentFormat;
  pages: ExtractedPage[];
  warnings: string[];
  /** أول عنوان رئيس وجد في المستند (إن وُجد). */
  detectedTitle: string | null;
}

/** نتيجة استخراج PDF عبر مزوّد خارجي (Gemini) عند فشل المحرك المحلي أو كون الملف ممسوحاً ضوئياً. */
export interface PdfFallbackResult {
  pages: Array<{ page: number; text: string }>;
  model: string;
  truncated: boolean;
}
export type PdfFallback = (bytes: Uint8Array) => Promise<PdfFallbackResult | null>;

export interface ExtractOptions {
  pdfFallback?: PdfFallback;
  /** حدّ بايتات مخصَّص (الرفع المجزَّأ يسمح بـ 50MB)؛ الافتراضي MAX_UPLOAD_BYTES للرفع المباشر. */
  maxBytes?: number;
}

export type DocumentErrorCode = "password" | "corrupt" | "pages" | "scanned" | "engine" | "size" | "format" | "empty";

export class DocumentError extends Error {
  constructor(
    message: string,
    readonly status: number = 422,
    readonly code?: DocumentErrorCode,
  ) {
    super(message);
  }
}

/* ════════════════════ اكتشاف الصيغة ════════════════════ */

export function detectFormat(fileName: string, mime: string | undefined, bytes: Uint8Array): DocumentFormat {
  /* القرار للامتداد الفعلي والبايتات؛ نوع MIME الذي يعلنه العميل لا يُعتمد أبداً لقبول صيغة (يمنع html/svg بغطاء text/plain). */
  if (isBlockedFileName(fileName)) {
    throw new DocumentError("نوع الملف محظور لأسباب أمنية (ملفات HTML/SVG/السكربت/التنفيذية لا تُقبل).", 415, "format");
  }
  const ext = lastExtension(fileName);
  const isPdfMagic =
    bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  const isZipMagic = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (ext === "pdf" || (ext === "" && (isPdfMagic || mime === "application/pdf"))) {
    if (!isPdfMagic) throw new DocumentError("الملف يدّعي أنه PDF لكن محتواه ليس PDF صالحاً (قد يكون تالفاً أو بامتداد خاطئ).", 415, "format");
    return "pdf";
  }
  if (ext === "pptx") {
    if (!isZipMagic) throw new DocumentError("الملف يدّعي أنه PPTX لكن محتواه ليس عرضاً صالحاً", 415);
    return "pptx";
  }
  if (ext === "docx") {
    if (!isZipMagic) throw new DocumentError("الملف يدّعي أنه DOCX لكن محتواه ليس مستنداً صالحاً", 415);
    return "docx";
  }
  if (ext === "md" || ext === "markdown" || ext === "txt") {
    if (dangerousLeadingContent(bytes)) throw new DocumentError("الملف النصي يبدأ بوسوم نشطة (HTML/SVG/XML) أو محتوى تنفيذي ولا يُقبل.", 415, "format");
    return ext === "txt" ? "txt" : "md";
  }
  throw new DocumentError("الصيغة غير مدعومة؛ المسموح: PDF أو PPTX أو DOCX أو TXT أو Markdown (.md)", 415);
}

/* ════════════════════ التنظيف المشترك ════════════════════ */

function cleanText(input: string): string {
  /* أول خطوة: إزالة \u0000 وأنصاف أزواج Unicode المنفردة (PostgreSQL يرفضها في TEXT وJSONB) قبل أي معالجة أخرى. */
  return sanitizePostgresText(input)
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[​-‍⁠‪-‮⁦-⁩]/g, "")
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

/** يحذف الترويسات والتذييلات المتكررة في أغلب الصفحات وأرقام الصفحات المفردة. */
function stripRepeatedLines(pages: ExtractedPage[]): ExtractedPage[] {
  const signature = (line: string): string => line.trim().replace(/[0-9٠-٩]+/g, "#").toLowerCase();
  const counts = new Map<string, number>();
  for (const page of pages) {
    const seen = new Set<string>();
    for (const line of page.text.split("\n")) {
      const key = signature(line);
      if (key.length === 0 || key.length > 90) continue;
      seen.add(key);
    }
    for (const key of seen) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const repeatThreshold = Math.max(3, Math.ceil(pages.length * 0.6));
  return pages.map((page) => ({
    page: page.page,
    text: page.text
      .split("\n")
      .filter((line) => {
        const trimmed = line.trim();
        if (/^[-–—\s]*[0-9٠-٩]{1,4}[-–—\s]*$/.test(trimmed)) return false;
        if (pages.length >= 4 && (counts.get(signature(line)) ?? 0) >= repeatThreshold && trimmed.length <= 90) {
          return false;
        }
        return true;
      })
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  }));
}

/* ════════════════════ PDF ════════════════════ */

interface RawItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfLine {
  y: number;
  height: number;
  items: RawItem[];
}

const ARABIC_RANGE = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

function itemKind(text: string): "ar" | "lt" | "ne" {
  if (ARABIC_RANGE.test(text)) return "ar";
  return /[A-Za-z0-9]/.test(text) ? "lt" : "ne";
}

/** يبني نص سطر واحد بترتيب منطقي من مواضع العناصر (عربي من اليمين، لاتيني من اليسار). */
function buildLineText(items: RawItem[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const arabicCount = sorted.filter((item) => itemKind(item.str) === "ar").length;
  const latinCount = sorted.filter((item) => itemKind(item.str) === "lt").length;
  const rtl = arabicCount > 0 && arabicCount >= latinCount;

  interface Block {
    kind: "ar" | "lt";
    items: RawItem[];
  }
  const blocks: Block[] = [];
  for (const item of sorted) {
    const kind = itemKind(item.str);
    const last = blocks[blocks.length - 1];
    if (kind === "ne") {
      if (last) last.items.push(item);
      else blocks.push({ kind: "ar", items: [item] });
      continue;
    }
    if (last && last.kind === kind) last.items.push(item);
    else blocks.push({ kind, items: [item] });
  }

  const ordered = rtl ? [...blocks].reverse() : blocks;
  let output = "";
  for (const [blockIndex, block] of ordered.entries()) {
    const reverseInside = rtl && block.kind === "ar";
    const sequence = reverseInside ? [...block.items].reverse() : block.items;
    let previous: RawItem | null = null;
    for (const item of sequence) {
      const needsSeparator = !/\s$/.test(output) && !/^\s/.test(item.str) && output !== "";
      if (previous === null) {
        if (blockIndex > 0 && needsSeparator) output += " ";
      } else {
        const gap = reverseInside
          ? previous.x - (item.x + item.width)
          : item.x - (previous.x + previous.width);
        if (gap > Math.max(1, item.height * 0.2) && needsSeparator) output += " ";
      }
      output += item.str;
      previous = item;
    }
  }

  return output
    .normalize("NFKC")
    .replace(/\s+([ً-ْ])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function groupIntoLines(items: RawItem[]): PdfLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y);
  const lines: PdfLine[] = [];
  for (const item of sorted) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= Math.max(3, candidate.height * 0.45));
    if (line) {
      line.items.push(item);
      line.height = Math.max(line.height, item.height);
    } else {
      lines.push({ y: item.y, height: item.height, items: [item] });
    }
  }
  return lines.sort((a, b) => b.y - a.y);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const CORRUPT_PDF = /invalid pdf|no pdf header|bad xref|missing pdf|unexpected end|format error/i;

function classifyPdfOpenError(error: unknown): DocumentError {
  const name = error instanceof Error ? error.name : "";
  const reason = error instanceof Error ? error.message : String(error);
  if (name === "PasswordException" || /password/i.test(reason)) {
    return new DocumentError("الملف محمي بكلمة مرور. أزل الحماية منه ثم ارفعه من جديد.", 422, "password");
  }
  if (name === "InvalidPDFException" || name === "MissingPDFException" || CORRUPT_PDF.test(reason)) {
    return new DocumentError("ملف PDF تالف أو غير صالح للقراءة. أعد حفظه أو تصديره بصيغة PDF من البرنامج الأصلي ثم ارفعه من جديد.", 422, "corrupt");
  }
  console.error("[EduMaster] فشل محرك قراءة PDF المحلي:", reason);
  return new DocumentError("تعذّر تشغيل محرك قراءة PDF على الخادم.", 500, "engine");
}

async function extractPdfLocal(bytes: Uint8Array): Promise<ExtractedDocument> {
  const warnings: string[] = [];

  let pdf;
  try {
    const { getDocumentProxy } = await import("unpdf");
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    throw classifyPdfOpenError(error);
  }

  const totalPages = pdf.numPages;
  if (totalPages > MAX_PAGES) {
    throw new DocumentError(`عدد الصفحات ${totalPages} يتجاوز الحد الأقصى ${MAX_PAGES}`, 413, "pages");
  }

  interface RawPage {
    lines: PdfLine[];
    texts: string[];
  }
  const rawPages: RawPage[] = [];
  const bodyHeights: number[] = [];
  let sawPresentationForms = false;

  for (let number = 1; number <= totalPages; number++) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    const items: RawItem[] = [];
    for (const entry of content.items) {
      if (!("str" in entry) || typeof entry.str !== "string" || entry.str === "") continue;
      if (/[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(entry.str)) sawPresentationForms = true;
      const transform = entry.transform as number[];
      items.push({
        str: entry.str,
        x: transform[4] ?? 0,
        y: transform[5] ?? 0,
        width: entry.width ?? 0,
        height: Math.abs(transform[3] ?? 0) || entry.height || 10,
      });
    }
    const lines = groupIntoLines(items);
    const texts = lines.map((line) => buildLineText(line.items));
    lines.forEach((line, index) => {
      const length = (texts[index] ?? "").length;
      for (let i = 0; i < Math.min(length, 60); i += 10) bodyHeights.push(line.height);
    });
    rawPages.push({ lines, texts });
  }

  const bodyHeight = median(bodyHeights) || 10;
  const pages: ExtractedPage[] = rawPages.map((raw, index) => {
    const spacing = median(
      raw.lines.slice(1).map((line, i) => Math.abs((raw.lines[i]?.y ?? 0) - line.y)).filter((gap) => gap > 0),
    ) || bodyHeight * 1.3;

    const output: string[] = [];
    let paragraph: string[] = [];
    const flush = (): void => {
      if (paragraph.length > 0) output.push(paragraph.join(" "));
      paragraph = [];
    };

    raw.lines.forEach((line, lineIndex) => {
      const text = (raw.texts[lineIndex] ?? "").trim();
      if (text === "") return;
      const previousLine = raw.lines[lineIndex - 1];
      const gap = previousLine ? Math.abs(previousLine.y - line.y) : 0;
      const ratio = line.height / bodyHeight;
      const isHeading = ratio >= 1.15 && text.length <= 120;

      if (isHeading) {
        flush();
        const level = ratio >= 1.5 ? "#" : ratio >= 1.3 ? "##" : "###";
        output.push(`${level} ${text}`);
        return;
      }
      if (gap > spacing * 1.55) flush();
      paragraph.push(text);
    });
    flush();
    return { page: index + 1, text: output.join("\n\n") };
  });

  const cleaned = stripRepeatedLines(pages);
  const totalChars = cleaned.reduce((sum, page) => sum + page.text.length, 0);
  if (totalChars < 40) {
    throw new DocumentError(
      "لم يُعثر على نص قابل للاستخراج في الـPDF (غالباً ملف ممسوح ضوئياً).",
      422,
      "scanned",
    );
  }

  const emptyPages = cleaned.filter((page) => page.text.length === 0).length;
  if (emptyPages > 0) warnings.push(`${emptyPages} صفحة بلا نص (صور أو صفحات فارغة) وقد تُستبعد من التحليل.`);
  if (sawPresentationForms) {
    warnings.push("وُجدت أشكال عرض عربية في الـPDF وجرى تطبيعها وإعادة ترتيب السطور؛ راجع معاينة الصفحات للتأكد.");
  }

  return finalize("pdf", cleaned, warnings);
}

/** يحوّل خرج مزوّد خارجي (Gemini) إلى مستند مستخرج بنفس شكل المحرك المحلي. */
function documentFromFallback(result: PdfFallbackResult, reasonNote: string): ExtractedDocument {
  const pages = result.pages
    .map((page) => ({ page: page.page, text: cleanText(page.text) }))
    .filter((page) => page.text !== "")
    .map((page, index) => ({ page: index + 1, text: page.text }));
  const totalChars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (totalChars < 40) {
    throw new DocumentError("لم يتمكن Gemini من استخراج نص قابل للاستخدام من هذا الـPDF. جرّب ملفاً أوضح أو ارفعه كـTXT/Markdown.", 422, "scanned");
  }
  if (pages.length > MAX_PAGES) throw new DocumentError(`عدد الصفحات ${pages.length} يتجاوز الحد الأقصى ${MAX_PAGES}`, 413, "pages");
  const warnings = [`استُخرج نص الـPDF بواسطة Gemini (${result.model}) ${reasonNote}؛ راجع النص المستخرج للتأكد من دقته.`];
  if (result.truncated) {
    warnings.push("بلغ الاستخراج حدّ طول الخرج فقد تنقص نهاية المستند؛ قسّم الملف إلى أجزاء أصغر وارفعها تباعاً لضمان اكتماله.");
  }
  return finalize("pdf", pages, warnings);
}

/**
 * PDF: المحرك المحلي (unpdf/pdf.js) أولاً. إن تعذّر تشغيله على الخادم أو كان الملف ممسوحاً ضوئياً (بلا نص)
 * وتوفّر مفتاح Gemini، يُرسَل الملف إلى Gemini كـ inlineData لاستخراج النص (مع OCR). كلمة المرور والتلف وكثرة الصفحات أخطاء نهائية.
 */
async function extractPdf(bytes: Uint8Array, options: ExtractOptions): Promise<ExtractedDocument> {
  let failure: DocumentError;
  try {
    return await extractPdfLocal(bytes);
  } catch (error) {
    if (error instanceof DocumentError) failure = error;
    else {
      console.error("[EduMaster] خطأ غير متوقع أثناء قراءة PDF:", error instanceof Error ? error.message : String(error));
      failure = new DocumentError("تعذّر تشغيل محرك قراءة PDF على الخادم.", 500, "engine");
    }
  }
  if (failure.code !== "scanned" && failure.code !== "engine") throw failure;

  const note = failure.code === "scanned" ? "عبر OCR لأن الملف ممسوح ضوئياً بلا نص" : "لأن محرك القراءة المحلي لم يعمل في هذه البيئة";
  if (options.pdfFallback) {
    try {
      const fallback = await options.pdfFallback(bytes);
      if (fallback) return documentFromFallback(fallback, note);
    } catch (error) {
      if (error instanceof DocumentError) throw error;
      console.error("[EduMaster] فشل استخراج PDF عبر Gemini:", error instanceof Error ? error.message : String(error));
      throw new DocumentError(
        failure.code === "scanned"
          ? "الـPDF ممسوح ضوئياً وفشلت قراءته بالـOCR عبر Gemini (تحقق من المفتاح أو الحصة أو حجم الملف ثم أعد المحاولة)."
          : "تعذّرت قراءة الـPDF: فشل المحرك المحلي وكذلك الاستخراج عبر Gemini. أعد المحاولة بعد قليل أو ارفع الملف كـTXT/Markdown.",
        502,
        failure.code,
      );
    }
  }
  if (failure.code === "scanned") {
    throw new DocumentError(
      "لم يُعثر على نص في الـPDF (غالباً ممسوح ضوئياً). فعّل GEMINI_API_KEY ليُقرأ بالـOCR، أو حوّله إلى نص وارفعه كـTXT/Markdown.",
      422,
      "scanned",
    );
  }
  throw new DocumentError(
    "تعذّر تشغيل محرك قراءة PDF على الخادم ولا يتوفر مفتاح Gemini للاحتياط. أضف GEMINI_API_KEY في إعدادات Vercel، أو ارفع المحاضرة كـTXT/Markdown.",
    500,
    "engine",
  );
}

/* ════════════════════ TXT / Markdown ════════════════════ */

const PAGE_MARKER =
  /^\s*(?:[-=*_]{2,}\s*)?(?:page|صفحة|ص)\s*[:.\-]?\s*[0-9٠-٩]+\s*(?:[-=*_]{2,})?\s*$|^\s*<!--\s*page\s*[:\-]?\s*\d+\s*-->\s*$|^\s*\\newpage\s*$/i;
const HEADING_LINE = /^\s{0,3}#{1,6}\s+\S/;

function splitByMarkers(text: string): string[] | null {
  if (text.includes("\f")) {
    const parts = text.split("\f").map((part) => part.trim()).filter(Boolean);
    return parts.length > 1 ? parts : null;
  }
  const lines = text.split("\n");
  if (!lines.some((line) => PAGE_MARKER.test(line))) return null;
  const pages: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (PAGE_MARKER.test(line)) {
      if (current.join("").trim() !== "") pages.push(current.join("\n").trim());
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.join("").trim() !== "") pages.push(current.join("\n").trim());
  return pages.length > 0 ? pages : null;
}

function splitLongParagraph(paragraph: string): string[] {
  if (paragraph.length <= MAX_PAGE_CHARS) return [paragraph];
  const sentences = paragraph.split(/(?<=[.!?؟؛])\s+/u);
  const parts: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + " " + sentence).length > TARGET_PAGE_CHARS && current !== "") {
      parts.push(current.trim());
      current = sentence;
    } else {
      current = current === "" ? sentence : `${current} ${sentence}`;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts.flatMap((part) =>
    part.length > MAX_PAGE_CHARS
      ? (part.match(new RegExp(`[\\s\\S]{1,${MAX_PAGE_CHARS}}`, "g")) ?? [part])
      : [part],
  );
}

function autoPaginate(text: string): string[] {
  const rawParagraphs = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const paragraphs = rawParagraphs.flatMap(splitLongParagraph);
  const pages: string[] = [];
  let current: string[] = [];
  let size = 0;

  const flush = (): void => {
    if (current.length > 0) pages.push(current.join("\n\n"));
    current = [];
    size = 0;
  };

  for (const paragraph of paragraphs) {
    const startsWithHeading = HEADING_LINE.test(paragraph);
    if (current.length > 0 && startsWithHeading && size >= TARGET_PAGE_CHARS * 0.45) flush();
    else if (current.length > 0 && size + paragraph.length > MAX_PAGE_CHARS) flush();
    current.push(paragraph);
    size += paragraph.length;
    if (size >= TARGET_PAGE_CHARS) flush();
  }
  flush();
  return pages;
}

function extractPlainText(format: "txt" | "md", bytes: Uint8Array): ExtractedDocument {
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    decoded = new TextDecoder("windows-1256").decode(bytes);
  }
  const text = cleanText(decoded);
  if (text.length < 40) {
    throw new DocumentError("الملف فارغ أو قصير جداً للتحليل (أقل من 40 حرفاً)", 422);
  }

  const warnings: string[] = [];
  let parts = splitByMarkers(text);
  if (parts === null) {
    parts = autoPaginate(text);
    warnings.push("لا توجد علامات صفحات في الملف؛ قُسّم النص تلقائياً إلى صفحات متوازنة.");
  }
  if (parts.length > MAX_PAGES) {
    throw new DocumentError(`عدد الصفحات ${parts.length} يتجاوز الحد الأقصى ${MAX_PAGES}`, 413);
  }

  const pages = parts.map((part, index) => ({ page: index + 1, text: part }));
  return finalize(format, pages, warnings);
}

/* ════════════════════ PPTX / DOCX ════════════════════ */

const MAX_UNZIPPED_BYTES = 80 * 1024 * 1024;

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&");
}

/** نص كل فقرة (<a:p> أو <w:p>) من XML: يجمع عناصر النص ويحوّل علامات الأسطر. */
function paragraphsOf(xml: string, paragraphTag: "a:p" | "w:p", textTag: "a:t" | "w:t"): string[] {
  const paragraphRe = new RegExp(`<${paragraphTag}[ >][\\s\\S]*?</${paragraphTag}>`, "g");
  const textRe = new RegExp(`<${textTag}(?: [^>]*)?>([\\s\\S]*?)</${textTag}>|<(?:a:br|w:br)\\s*/?>|<w:tab\\s*/?>`, "g");
  const out: string[] = [];
  for (const paragraph of xml.match(paragraphRe) ?? []) {
    let line = "";
    for (const match of paragraph.matchAll(textRe)) {
      if (match[1] !== undefined) line += decodeXml(match[1]);
      else line += match[0].includes("tab") ? "\t" : "\n";
    }
    const text = line.replace(/[ \t]+/g, " ").trim();
    if (text) out.push(text);
  }
  return out;
}

async function openZip(bytes: Uint8Array, label: string): Promise<JSZip> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    let total = 0;
    for (const entry of Object.values(zip.files)) {
      const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
      total += size;
      if (total > MAX_UNZIPPED_BYTES) throw new DocumentError("حجم الملف بعد فك الضغط كبير جداً", 413);
    }
    return zip;
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    throw new DocumentError(`تعذّرت قراءة ملف ${label}: الملف تالف أو غير صالح`, 422);
  }
}

async function extractPptx(bytes: Uint8Array): Promise<ExtractedDocument> {
  const zip = await openZip(bytes, "PPTX");
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/slide(\d+)\.xml/.exec(a)?.[1]) - Number(/slide(\d+)\.xml/.exec(b)?.[1]));
  if (slideNames.length === 0) throw new DocumentError("لا توجد شرائح في هذا العرض", 422);
  if (slideNames.length > MAX_PAGES) throw new DocumentError(`عدد الشرائح ${slideNames.length} يتجاوز الحد الأقصى ${MAX_PAGES}`, 413);

  const pages: ExtractedPage[] = [];
  for (const [index, name] of slideNames.entries()) {
    const number = /slide(\d+)\.xml/.exec(name)?.[1];
    const slideXml = await (zip.file(name) as JSZip.JSZipObject).async("string");
    const lines = paragraphsOf(slideXml, "a:p", "a:t");
    const notesXml = await zip.file(`ppt/notesSlides/notesSlide${number}.xml`)?.async("string");
    const notes = notesXml ? paragraphsOf(notesXml, "a:p", "a:t").filter((line) => !/^\d+$/.test(line)) : [];
    const [first, ...rest] = lines;
    const body = [first ? `## ${first}` : "", ...rest, ...(notes.length > 0 ? ["", "ملاحظات المتحدث:", ...notes] : [])].filter((line, at, all) => line !== "" || all[at - 1] !== "").join("\n");
    pages.push({ page: index + 1, text: body.trim() });
  }
  const filled = pages.filter((page) => page.text.length > 0);
  if (filled.length === 0) throw new DocumentError("لا يحوي العرض نصاً قابلاً للقراءة (صور فقط؟)", 422);
  const warnings: string[] = [];
  if (filled.length < pages.length) warnings.push(`${pages.length - filled.length} شريحة بلا نص (صور أو رسوم فقط) لن تُفهرس.`);
  return finalize("pptx", pages.map((page) => (page.text ? page : { page: page.page, text: `(شريحة ${page.page}: بلا نص)` })), warnings);
}

async function extractDocx(bytes: Uint8Array): Promise<ExtractedDocument> {
  const zip = await openZip(bytes, "DOCX");
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new DocumentError("مستند DOCX غير صالح: لا يوجد word/document.xml", 422);
  const lines = paragraphsOf(xml, "w:p", "w:t");
  const text = cleanText(lines.join("\n\n"));
  if (text.length < 40) throw new DocumentError("المستند فارغ أو قصير جداً للتحليل (أقل من 40 حرفاً)", 422);
  const parts = autoPaginate(text);
  if (parts.length > MAX_PAGES) throw new DocumentError(`عدد الصفحات ${parts.length} يتجاوز الحد الأقصى ${MAX_PAGES}`, 413);
  return finalize("docx", parts.map((part, index) => ({ page: index + 1, text: part })), ["قُسّم نص مستند Word تلقائياً إلى صفحات متوازنة."]);
}

/* ════════════════════ الواجهة ════════════════════ */

function finalize(format: DocumentFormat, rawPages: ExtractedPage[], rawWarnings: string[]): ExtractedDocument {
  /* شبكة أمان أخيرة لكل الصيغ (PDF/PPTX/DOCX/TXT/MD): لا يخرج من الاستخراج نص فيه محارف يرفضها PostgreSQL. */
  const pages = rawPages.map((page) => ({ page: page.page, text: sanitizePostgresText(page.text) }));
  const warnings = rawWarnings.map((warning) => sanitizePostgresText(warning));
  const firstHeading = pages
    .flatMap((page) => page.text.split("\n"))
    .map((line) => /^\s{0,3}#{1,2}\s+(.+?)\s*#*\s*$/.exec(line)?.[1]?.trim() ?? null)
    .find((value): value is string => value !== null && value.length > 0);
  return { format, pages, warnings, detectedTitle: firstHeading ? sanitizePostgresText(firstHeading) : null };
}

export async function extractDocument(
  fileName: string,
  bytes: Uint8Array,
  mime?: string,
  options: ExtractOptions = {},
): Promise<ExtractedDocument> {
  if (bytes.length === 0) throw new DocumentError("الملف فارغ", 422, "empty");
  const limitBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;
  if (bytes.length > limitBytes) throw new DocumentError(oversizeMessage(bytes.length, Math.floor(limitBytes / (1024 * 1024))), 413, "size");
  const format = detectFormat(fileName, mime, bytes);
  if (format === "pdf") return extractPdf(bytes, options);
  if (format === "pptx") return extractPptx(bytes);
  if (format === "docx") return extractDocx(bytes);
  if (format === "md" || format === "txt") return extractPlainText(format, bytes);
  throw new DocumentError("الصيغة غير مدعومة", 415);
}
