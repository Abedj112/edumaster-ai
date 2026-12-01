/**
 * حدّ حجم ملف المحاضرة — مشترك بين الخادم والواجهة (بلا أي استيراد من Node).
 *
 * على Vercel الدوال (Serverless Functions) ترفض أي طلب جسمه أكبر من ~4.5MB قبل وصوله إلى الكود، وتردّ 413 بنص عادي لا JSON؛
 * لذلك الحدّ الافتراضي هناك 4MB (يترك هامشاً لترويسات multipart)، وفي أي بيئة أخرى 15MB.
 * يُحسب الحدّ وقت البناء ويُدرَج في الواجهة عبر NEXT_PUBLIC_MAX_UPLOAD_MB (انظر next.config.mjs)،
 * ويمكن تجاوزه بـ EDUMASTER_MAX_UPLOAD_MB (بين 1 و50) عند استضافة لا تفرض حدّ جسم الطلب.
 */

const MB = 1024 * 1024;

export function resolveMaxUploadMb(env: Record<string, string | undefined> = process.env): number {
  const explicit = Number(env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? env.EDUMASTER_MAX_UPLOAD_MB);
  if (Number.isFinite(explicit) && explicit >= 1) return Math.min(Math.floor(explicit), 50);
  return env.VERCEL ? 4 : 15;
}

export const MAX_UPLOAD_MB = resolveMaxUploadMb();
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * MB;

/** رسالة موحَّدة لتجاوز الحجم (تذكر السبب والحلول). */
export function oversizeMessage(sizeBytes?: number, limitMb: number = MAX_UPLOAD_MB): string {
  const size = sizeBytes === undefined ? "" : ` (${(sizeBytes / MB).toFixed(1)}MB)`;
  return `حجم الملف${size} يتجاوز الحد المسموح ${limitMb}MB. ضغط الـPDF (تقليل جودة الصور) أو قسّمه إلى أجزاء أصغر ثم ارفع كل جزء كمصدر مستقل.`;
}

/* ───────── الرفع المجزَّأ (Chunked Upload) ─────────
 * حدّ جسم الطلب في Vercel ~4.5MB، فتُرسَل الملفات الكبيرة أجزاءً لا يتجاوز الجزء 3MB، ويجمّعها الخادم.
 * الحدود هنا مشتركة بين الواجهة والخادم ورسائل الخطأ: 50MB لمحاضرات الدكتور، و25MB لملفات الطلبة (التسليمات)،
 * و50MB للملف المرجعي الذي يرفقه الدكتور بالواجب. */

export const UPLOAD_CHUNK_MB = 3;
export const UPLOAD_CHUNK_BYTES = UPLOAD_CHUNK_MB * MB;

export const UPLOAD_PURPOSES = ["lecture", "assignment_reference", "assignment_submission"] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export const UPLOAD_LIMIT_MB: Record<UploadPurpose, number> = {
  lecture: 50,
  assignment_reference: 50,
  assignment_submission: 25,
};

export const LECTURE_UPLOAD_MAX_MB = UPLOAD_LIMIT_MB.lecture;
export const ASSIGNMENT_UPLOAD_MAX_MB = UPLOAD_LIMIT_MB.assignment_submission;

export function uploadLimitBytes(purpose: UploadPurpose): number {
  return UPLOAD_LIMIT_MB[purpose] * MB;
}

/** عدد الأجزاء اللازمة لحجم معيّن. */
export function chunkCountFor(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / UPLOAD_CHUNK_BYTES));
}

/** رسالة تجاوز الحجم للرفع المجزَّأ بحسب الغرض (واضحة للمستخدم). */
export function uploadOversizeMessage(purpose: UploadPurpose, sizeBytes?: number): string {
  const size = sizeBytes === undefined ? "" : ` (${(sizeBytes / MB).toFixed(1)}MB)`;
  const limit = UPLOAD_LIMIT_MB[purpose];
  const hint = purpose === "assignment_submission" ? "اضغط الملف أو قلّل جودة الصور ثم أعد المحاولة." : "ضغط الـPDF (تقليل جودة الصور) أو قسّمه إلى أجزاء أصغر ثم ارفع كل جزء كمصدر مستقل.";
  return `حجم الملف${size} يتجاوز الحد المسموح ${limit}MB. ${hint}`;
}

/** الامتدادات المقبولة لتسليمات الطلبة (PDF وWord وPowerPoint وZIP وصور). */
export const SUBMISSION_EXTENSIONS = ["pdf", "docx", "pptx", "zip", "png", "jpg", "jpeg", "webp"] as const;
/** الامتدادات المقبولة لملف الدكتور المرجعي بالواجب (تضيف نصوصاً ومستندات قديمة وجداول). */
export const REFERENCE_EXTENSIONS = [...SUBMISSION_EXTENSIONS, "doc", "ppt", "xls", "xlsx", "txt", "md"] as const;

export function fileExtension(name: string): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim().replace(/[. ]+$/, ""));
  return match ? match[1]!.toLowerCase() : "";
}

export function allowedExtensionsFor(purpose: UploadPurpose): readonly string[] {
  if (purpose === "assignment_submission") return SUBMISSION_EXTENSIONS;
  if (purpose === "assignment_reference") return REFERENCE_EXTENSIONS;
  return ["pdf", "pptx", "docx", "txt", "md"];
}

export function extensionMessage(purpose: UploadPurpose): string {
  return `نوع الملف غير مقبول. المسموح: ${allowedExtensionsFor(purpose).map((ext) => ext.toUpperCase()).join("، ")}.`;
}
