/**
 * منع تسرّب الأسرار وتفاصيل البنية في الأخطاء: كل نص يغادر الخادم (استجابات JSON، أحداث SSE، تحذيرات الاسترجاع) يمرّ من هنا،
 * وكل خطأ داخلي يُسجَّل في الخادم فقط (بعد المسح) ويُعاد للعميل برسالة عامة مع مرجع قصير للمتابعة.
 * وحدة بلا اعتماديات على بقية المشروع (تُستورد من أي ملف دون دوائر).
 */

import { randomBytes } from "node:crypto";

const REDACTED = "***";
const SENSITIVE_ENV_NAME = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|DATABASE_URL|POSTGRES|CONNECTION|DEPT_HEAD_CODE|CREDENTIAL)/i;

/** أنماط مفاتيح ومعرّفات حساسة معروفة تُمسَح حتى لو لم تكن في البيئة (مثلاً مفتاح أرسله المستخدم في ترويسة). */
const SECRET_PATTERNS: readonly RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /gsk_[A-Za-z0-9]{16,}/g,
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /ya29\.[0-9A-Za-z_-]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
  /postgres(?:ql)?:\/\/[^\s'"<>]+/gi,
  /([?&](?:key|api[_-]?key|apikey|token|access_token|secret)=)[^&\s'"<>]+/gi,
  /\b[a-f0-9]{40,}\b/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** قيم المتغيرات البيئية الحساسة الحالية (≥ 8 أحرف) لمسحها حرفياً من أي نص. */
function sensitiveEnvValues(): string[] {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(process.env)) {
    if (!value || value.length < 8 || !SENSITIVE_ENV_NAME.test(name)) continue;
    values.add(value);
  }
  return [...values].sort((a, b) => b.length - a.length);
}

/** يمسح الأسرار (قيم البيئة الحساسة وأنماط المفاتيح وسلاسل الاتصال) من نص. */
export function scrubSecrets(text: string): string {
  let out = text;
  for (const value of sensitiveEnvValues()) out = out.replace(new RegExp(escapeRegExp(value), "g"), REDACTED);
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match, prefix: unknown) => (typeof prefix === "string" && prefix.length > 0 && match.startsWith(prefix) ? `${prefix}${REDACTED}` : REDACTED));
  }
  return out;
}

/** نص خطأ آمن للسجل الخادمي: ممسوح الأسرار، سطر واحد، مقصوص. */
export function safeErrorText(error: unknown, max = 400): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "خطأ غير معروف";
  const flat = scrubSecrets(raw).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** يسجّل الخطأ في الخادم فقط (لا يصل للعميل). */
export function logServerError(label: string, error: unknown): void {
  console.error(`[EduMaster] ${label}:`, safeErrorText(error));
}

/** مرجع قصير يربط استجابة العميل بسطر السجل الخادمي. */
export function errorReference(): string {
  return randomBytes(4).toString("hex");
}

function statusOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && Number.isFinite(status) ? status : null;
}

/**
 * رسالة عامة لأخطاء مزوّد الذكاء الاصطناعي تُعرض للمستخدم: لا نص من المزوّد ولا مفاتيح ولا عناوين داخلية،
 * فقط تصنيف مفهوم (حصة/مهلة/إعداد/عطل). التفاصيل الكاملة تُسجَّل في الخادم عبر logServerError.
 */
export function publicAiMessage(error: unknown): string {
  const status = statusOf(error);
  const message = error instanceof Error ? error.message : "";
  if ((error instanceof Error && error.name === "AbortError") || /مهلة|timeout|timed out/i.test(message)) return "انتهت مهلة الاتصال بمزوّد الذكاء، حاول مجدداً";
  if (status === 429) return "مزوّد الذكاء مشغول أو بلغت الحصة المتاحة، حاول بعد قليل";
  if (status === 401 || status === 403) return "تعذّر الاتصال بمزوّد الذكاء (تحقق من إعداد المفتاح مع مسؤول النظام)";
  if (status !== null && status >= 500) return "مزوّد الذكاء غير متاح حالياً، حاول بعد قليل";
  if (status !== null && status >= 400) return `رفض مزوّد الذكاء الطلب (${status})`;
  return "تعذّر إكمال الطلب بالذكاء الاصطناعي، حاول مجدداً";
}
