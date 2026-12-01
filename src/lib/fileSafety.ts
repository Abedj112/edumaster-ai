/**
 * أمان الملفات المرفوعة والمُقدَّمة: وحدة نقية بلا اعتماديات على Node أو القاعدة (تستوردها كل مسارات الرفع والتنزيل).
 *
 *  - قائمة حظر صريحة للامتدادات التنفيذية والموسومة (html/svg/js/xml/exe/sh…) تُفحص على كل مقطع امتداد في الاسم
 *    (فيُرفض «x.html.pdf» و«x.php.jpg» أيضاً)، فوق قائمة السماح الخاصة بكل غرض رفع.
 *  - فحص «البايتات السحرية» الحقيقية: يجب أن يطابق مطلع الملف نوعه المعلن، ويُرفض أي ملف يبدأ بوسوم HTML/SVG/XML/سكربت
 *    أو بتوقيع تنفيذي (MZ/ELF/Mach-O/shebang) مهما كان امتداده.
 *  - تنظيف أسماء الملفات (مسارات، محارف تحكم، محارف اتجاه RTL المضلِّلة) وبناء Content-Disposition آمن.
 *  - ترويسات التقديم الإلزامية: nosniff + CSP صارم + منع التخزين المشترك.
 */

/** امتدادات مرفوضة دائماً حتى لو سمح بها غرض الرفع (محتوى نشط أو قابل للتنفيذ). */
export const BLOCKED_EXTENSIONS: ReadonlySet<string> = new Set([
  "html", "htm", "xhtml", "shtml", "mht", "mhtml", "svg", "svgz", "xml", "xsl", "xslt", "xsd", "rss", "atom",
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "jse", "wsf", "wsh", "vbs", "vbe", "hta", "htc",
  "exe", "dll", "msi", "msp", "scr", "com", "pif", "bat", "cmd", "lnk", "reg", "cpl", "sys", "drv", "ocx",
  "sh", "bash", "zsh", "csh", "ksh", "fish", "ps1", "psm1", "py", "pyc", "pl", "rb", "php", "phtml", "php3", "php4", "php5", "phar",
  "asp", "aspx", "jsp", "jspx", "cgi", "war", "jar", "class", "swf", "wasm", "apk", "ipa", "dmg", "pkg", "deb", "rpm", "iso", "bin", "elf", "so", "dylib",
]);

/** كل مقاطع الامتداد في الاسم بحروف صغيرة («a.tar.gz» ⇒ [«tar»، «gz»]). */
export function extensionSegments(fileName: string): string[] {
  const base = fileName.trim().split(/[\\/]/).pop() ?? "";
  const parts = base.replace(/[. ]+$/, "").split(".");
  return parts.slice(1).map((part) => part.trim().toLowerCase()).filter((part) => part.length > 0);
}

/** الامتداد الأخير (الفعلي) بحروف صغيرة أو "". */
export function lastExtension(fileName: string): string {
  const segments = extensionSegments(fileName);
  return segments.length > 0 ? segments[segments.length - 1]! : "";
}

/** هل في الاسم أي امتداد محظور (يشمل الامتدادات المزدوجة والمسافات/النقاط اللاحقة)؟ */
export function isBlockedFileName(fileName: string): boolean {
  return extensionSegments(fileName).some((segment) => BLOCKED_EXTENSIONS.has(segment));
}

/** اسم ملف آمن للتخزين والعرض: بلا مسارات ولا محارف تحكم ولا محارف اتجاه مضلِّلة ولا محارف محجوزة، بطول أقصى 120. */
export function sanitizeFileName(fileName: string, fallback = "file"): string {
  const base = (fileName.split(/[\\/]/).pop() ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .trim();
  if (!base) return fallback;
  if (base.length <= 120) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 9 ? base.slice(dot) : "";
  return `${base.slice(0, 120 - ext.length)}${ext}`;
}

/** Content-Disposition: attachment بصيغة آمنة (احتياطي ASCII + filename* بترميز UTF-8). */
export function attachmentDisposition(fileName: string, mode: "attachment" | "inline" = "attachment"): string {
  const safe = sanitizeFileName(fileName, "file");
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\;%]/g, "_");
  return `${mode}; filename="${ascii || "file"}"; filename*=UTF-8''${encodeURIComponent(safe).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/** ترويسات الأمان الإلزامية لكل استجابة تُقدِّم بايتات مرفوعة. */
export const DOWNLOAD_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "private, no-store",
};

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** يتجاوز BOM والمسافات في مطلع الملف ويعيد أول 64 محرفاً (ASCII) بحروف صغيرة لفحص الوسوم. */
function leadingText(bytes: Uint8Array): string {
  let start = 0;
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) start = 3;
  else if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) start = 2;
  const out: string[] = [];
  const limit = Math.min(bytes.length, start + 512);
  for (let index = start; index < limit && out.length < 64; index += 1) {
    const code = bytes[index]!;
    if (code === 0) continue;
    if (out.length === 0 && (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d)) continue;
    out.push(String.fromCharCode(code));
  }
  return out.join("").toLowerCase();
}

const MARKUP_START = /^<(?:!doctype|html|head|body|script|svg|\?xml|iframe|object|embed|meta|base|link|form|math|frameset|style|a\s|img\s|video|audio)/;

/** نوع المحتوى الخطِر الذي يبدأ به الملف (أو null): وسوم نشطة أو ملف تنفيذي. */
export function dangerousLeadingContent(bytes: Uint8Array): "markup" | "executable" | null {
  if (bytes.length >= 2 && startsWith(bytes, [0x4d, 0x5a])) return "executable";
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) return "executable";
  if (startsWith(bytes, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(bytes, [0xfe, 0xed, 0xfa, 0xcf]) || startsWith(bytes, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe])) return "executable";
  if (startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe])) return "executable";
  if (startsWith(bytes, [0x00, 0x61, 0x73, 0x6d])) return "executable";
  const text = leadingText(bytes);
  if (text.startsWith("#!")) return "executable";
  if (MARKUP_START.test(text)) return "markup";
  return null;
}

/** يتحقق أن البايتات تطابق الامتداد الأخير المعلن (توقيعات الملفات المعروفة؛ النصوص بلا بايتات صفرية). */
export function contentMatchesExtension(fileName: string, bytes: Uint8Array): boolean {
  const ext = lastExtension(fileName);
  if (bytes.length === 0) return false;
  switch (ext) {
    case "pdf":
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) || startsWith(bytes, [0x25, 0x50, 0x44, 0x46]);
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
    case "markdown":
      return !bytes.subarray(0, Math.min(bytes.length, 4096)).includes(0);
    default:
      return false;
  }
}

export interface UploadContentVerdict {
  ok: boolean;
  code?: "blocked_extension" | "bad_extension" | "content_mismatch" | "active_content";
  message?: string;
}

/**
 * الفحص الشامل لملف مرفوع (يُستدعى على أول جزء، وعلى الملف المجمَّع، وفي الرفع المباشر):
 * امتداد غير محظور وضمن قائمة السماح، وتوقيع بايتات يطابق الامتداد، ولا مطلع HTML/SVG/XML/سكربت/تنفيذي.
 * `bytes` قد يكون الجزء الأول فقط (أول 4KB تكفي للتوقيع).
 */
export function verifyUploadContent(fileName: string, bytes: Uint8Array, allowedExtensions: readonly string[]): UploadContentVerdict {
  if (isBlockedFileName(fileName)) return { ok: false, code: "blocked_extension", message: "نوع الملف محظور لأسباب أمنية" };
  const ext = lastExtension(fileName);
  if (!allowedExtensions.includes(ext)) return { ok: false, code: "bad_extension", message: "نوع الملف غير مقبول" };
  const danger = dangerousLeadingContent(bytes);
  if (danger) return { ok: false, code: "active_content", message: "الملف يحوي محتوى نشطاً أو تنفيذياً ولا يُقبل" };
  if (!contentMatchesExtension(fileName, bytes)) return { ok: false, code: "content_mismatch", message: "محتوى الملف لا يطابق امتداده" };
  return { ok: true };
}
