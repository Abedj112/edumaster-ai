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
