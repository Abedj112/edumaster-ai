/**
 * نماذج Gemini: المستويات الافتراضية المستقرة، محلّل الأسماء المستعارة (Model Alias Resolver)،
 * وسلاسل الرجوع عند 404.
 *
 * - المستوى "deep": مهام عميقة (توليد الأسئلة، محاورة مرشد، التقييم الدلالي، التشخيص، الخطط العلاجية).
 * - المستوى "fast": مهام سريعة (استخراج المفاهيم، التلميحات، التلخيص).
 * - الافتراضيان (2026): العميق gemini-3.8-flash والسريع gemini-3.5-flash-lite (مدرجان في وثائق Gemini API).
 *   gemini-2.5-flash وgemini-2.5-flash-lite يبقيان في آخر سلسلة الرجوع فيعمل أي مفتاح بلا توقف إن لم يتح
 *   النموذج الأحدث لحسابه. الأسماء المخصصة (مثل gemini-2.5-pro) تُجرَّب كما هي أولاً.
 * - أسماء المستوى القديم أو العام (gemini-1.x، gemini-2.0، gemini-flash، gemini-pro، *-latest) تُوجَّه
 *   تلقائياً إلى سلسلة المستوى المناسب، ويبقى الاسم الأصلي آخر محاولة فقط.
 * - إن أعاد المزوّد 404 لنموذج (إيقاف، أو اسم لم يُتح بعد) ينتقل الاستدعاء تلقائياً إلى التالي في
 *   السلسلة ويُحفظ النموذج العامل في الذاكرة فلا تتكرر المحاولات الفاشلة.
 * - مسار المحادثة السريعة (planChatModel): gemini-2.5-flash-lite أولاً مباشرة ثم gemini-2.5-flash ثم الافتراضي الأحدث،
 *   وآخر نموذج ناجح محفوظ في متغير على مستوى الوحدة فلا تُعاد التجربة الفاشلة في الطلبات التالية.
 */

export type AiTier = "deep" | "fast";

export const GEMINI_DEEP_DEFAULT = "gemini-3.8-flash";
export const GEMINI_FAST_DEFAULT = "gemini-3.5-flash-lite";
/** آخر ملاذ مستقر في سلسلتي الرجوع. */
export const GEMINI_DEEP_LEGACY = "gemini-2.5-flash";
export const GEMINI_FAST_LEGACY = "gemini-2.5-flash-lite";
export const GEMINI_EMBEDDING_DEFAULT = "gemini-embedding-001";

/** ما يظهر في قائمة الاختيار بالإعدادات (غير حصري: يمكن إدخال اسم مخصص). */
export const GEMINI_MODEL_CHOICES: ReadonlyArray<{ id: string; label: string; tier: AiTier }> = [
  { id: GEMINI_DEEP_DEFAULT, label: "Gemini 3.8 Flash — المهام العميقة (افتراضي)", tier: "deep" },
  { id: GEMINI_FAST_DEFAULT, label: "Gemini 3.5 Flash-Lite — المهام السريعة (افتراضي)", tier: "fast" },
  { id: GEMINI_DEEP_LEGACY, label: "Gemini 2.5 Flash — احتياطي مستقر", tier: "deep" },
  { id: GEMINI_FAST_LEGACY, label: "Gemini 2.5 Flash-Lite — احتياطي مستقر", tier: "fast" },
];

/** سلاسل الرجوع بالترتيب: الأحدث الافتراضي أولاً ثم الأقدم فالأقدم وصولاً إلى 2.5 المستقر. */
const DEEP_CHAIN: readonly string[] = [GEMINI_DEEP_DEFAULT, "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", GEMINI_DEEP_LEGACY];
const FAST_CHAIN: readonly string[] = [GEMINI_FAST_DEFAULT, "gemini-3.1-flash-lite", GEMINI_FAST_LEGACY, GEMINI_DEEP_LEGACY];

const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,78}$/;

/** يطبّع اسم النموذج: بلا بادئة models/ وبحروف صغيرة. */
export function canonicalGeminiModel(raw: string): string {
  return raw.trim().replace(/^models\//i, "").toLowerCase();
}

export function isValidGeminiModelName(name: string): boolean {
  return MODEL_NAME_PATTERN.test(canonicalGeminiModel(name));
}

function isLiteName(name: string): boolean {
  return /(^|[-_.])lite($|[-_.])/.test(name);
}

/** اسم متقاعد أو عام يجب توجيهه إلى سلسلة المستوى الحالية (2.5 فما فوق أسماء صالحة بذاتها). */
export function isLegacyGeminiAlias(name: string): boolean {
  const canonical = canonicalGeminiModel(name);
  if (/^gemini-(1(\.\d+)?|2\.0)(-|$)/.test(canonical)) return true;
  if (/^gemini-(flash|pro|ultra)(-|$)/.test(canonical)) return true;
  if (/-latest$/.test(canonical)) return true;
  if (/^gemini-pro-vision$/.test(canonical)) return true;
  return false;
}

export interface GeminiModelPlan {
  /** الاسم كما أدخله المستخدم أو الإعداد (مطبَّع). */
  requested: string;
  tier: AiTier;
  /** هل وُجِّه الاسم لأنه قديم/عام؟ */
  redirected: boolean;
  /** قائمة المحاولات بالترتيب (بلا تكرار). */
  candidates: string[];
}

function dedupe(items: readonly string[]): string[] {
  return [...new Set(items)];
}

/**
 * يبني خطة النماذج لاسم مطلوب ومستوى. الأسماء القديمة/العامة تُوجَّه إلى السلسلة أولاً،
 * والأسماء الصالحة (الافتراضية أو المخصصة) تُجرَّب كما هي ثم تسلسل الرجوع.
 */
export function planGeminiModel(requestedRaw: string | null | undefined, tier: AiTier): GeminiModelPlan {
  const chain = tier === "fast" ? FAST_CHAIN : DEEP_CHAIN;
  const requested = canonicalGeminiModel(requestedRaw ?? "") || chain[0] || GEMINI_DEEP_DEFAULT;

  if (isLegacyGeminiAlias(requested)) {
    // الاسم قد يكون من المستوى الآخر (…lite لمهمة عميقة): نحترم نوعه في الاختيار الأول.
    const preferredChain = isLiteName(requested) ? FAST_CHAIN : DEEP_CHAIN;
    return {
      requested,
      tier,
      redirected: true,
      candidates: dedupe([...preferredChain, requested]),
    };
  }
  return {
    requested,
    tier,
    redirected: false,
    candidates: dedupe([requested, ...chain]),
  };
}

/* ───── ذاكرة النماذج العاملة ───── */

interface Working {
  model: string;
  at: number;
}
const WORKING_TTL_MS = 30 * 60_000;
const workingModels = new Map<string, Working>();

function memoKey(baseUrl: string, plan: GeminiModelPlan): string {
  return `${baseUrl}|${plan.tier}|${plan.requested}`;
}

export function rememberWorkingModel(baseUrl: string, plan: GeminiModelPlan, model: string): void {
  workingModels.set(memoKey(baseUrl, plan), { model, at: Date.now() });
}

export function recallWorkingModel(baseUrl: string, plan: GeminiModelPlan): string | null {
  const entry = workingModels.get(memoKey(baseUrl, plan));
  if (!entry) return null;
  if (Date.now() - entry.at > WORKING_TTL_MS) {
    workingModels.delete(memoKey(baseUrl, plan));
    return null;
  }
  return entry.model;
}

export function forgetWorkingModel(baseUrl: string, plan: GeminiModelPlan): void {
  workingModels.delete(memoKey(baseUrl, plan));
}

/** يرتّب المرشحين بحيث يتصدّرهم النموذج العامل المحفوظ (إن وُجد). */
export function orderedCandidates(baseUrl: string, plan: GeminiModelPlan): string[] {
  const recalled = recallWorkingModel(baseUrl, plan);
  if (!recalled) return plan.candidates;
  return dedupe([recalled, ...plan.candidates]);
}

/* ───── مسار المحادثة السريعة (جلسة المفاهيم + المساعد الدراسي) ───── */

/** النموذج الأول المباشر للمحادثات الدراسية السريعة (يمكن تغييره بـ GEMINI_CHAT_MODEL). */
export const GEMINI_CHAT_DEFAULT = GEMINI_FAST_LEGACY;

/** أدنى سلسلة رجوع للمحادثة: النموذجان المستقران أولاً ثم الافتراضي الأحدث، فلا يمر البدء البارد بسلسلة نماذج فاشلة. */
const CHAT_CHAIN: readonly string[] = [GEMINI_FAST_LEGACY, GEMINI_DEEP_LEGACY, GEMINI_FAST_DEFAULT];

/**
 * خطة نموذج المحادثة السريعة: gemini-2.5-flash-lite أولاً مباشرة (أو GEMINI_CHAT_MODEL)،
 * والنموذج المخصص صراحةً (غير الافتراضي العام ولا اسماً قديماً) يُجرَّب قبله.
 * لا تمر الطلبات بنماذج 3.x غير المتاحة لحسابات كثيرة إلا بعد فشل المستقرين.
 */
export function planChatModel(requestedRaw: string | null | undefined, env: NodeJS.ProcessEnv = process.env): GeminiModelPlan {
  const requested = canonicalGeminiModel(requestedRaw ?? "");
  const preferred = canonicalGeminiModel(env.GEMINI_CHAT_MODEL ?? "") || GEMINI_CHAT_DEFAULT;
  const custom = requested !== "" && requested !== GEMINI_FAST_DEFAULT && requested !== GEMINI_DEEP_DEFAULT && !isLegacyGeminiAlias(requested) && MODEL_NAME_PATTERN.test(requested);
  return {
    requested: `chat:${custom ? requested : preferred}`,
    tier: "fast",
    redirected: false,
    candidates: dedupe([...(custom ? [requested] : []), MODEL_NAME_PATTERN.test(preferred) ? preferred : GEMINI_CHAT_DEFAULT, ...CHAT_CHAIN]),
  };
}

/** النموذج المتوقع للمحادثة (للشارة) دون استدعاء: النموذج العامل المحفوظ في الوحدة أو أول مرشح. */
export function effectiveChatModel(baseUrl: string, requestedRaw: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const plan = planChatModel(requestedRaw, env);
  return recallWorkingModel(baseUrl, plan) ?? plan.candidates[0] ?? GEMINI_CHAT_DEFAULT;
}

/** النموذج الأقرب لما سيُستخدم فعلياً (للشارات) دون إجراء أي استدعاء. */
export function effectiveGeminiModel(baseUrl: string, requestedRaw: string | null | undefined, tier: AiTier): string {
  const plan = planGeminiModel(requestedRaw, tier);
  return recallWorkingModel(baseUrl, plan) ?? plan.candidates[0] ?? GEMINI_DEEP_DEFAULT;
}

/** اسم عرض مقروء: gemini-2.5-flash → "Gemini 2.5 Flash". */
export function prettyModelName(model: string): string {
  return canonicalGeminiModel(model)
    .split("-")
    .filter(Boolean)
    .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

/** هل رسالة الخطأ تعني أن اسم النموذج غير موجود/غير مدعوم (وليس خطأً آخر)؟ */
export function isModelNotFound(status: number | null, message: string): boolean {
  if (status === 404) return true;
  if (status === 400 && /(model).*(not found|not supported|unknown|invalid|does not exist)/i.test(message)) return true;
  return false;
}

/** هل يعني الخطأ أن النموذج لا يقبل ضبط ميزانية التفكير (مثل نماذج لا تعمل إلا في وضع التفكير)؟ */
export function isThinkingRejected(status: number | null, message: string): boolean {
  return status === 400 && /(thinking|thought)/i.test(message);
}

/** هل يعني الخطأ أن المزوّد لا يقبل responseSchema لهذا النموذج؟ */
export function isSchemaRejected(status: number | null, message: string): boolean {
  return status === 400 && /(response_?schema|response_?json_?schema|schema|unknown name|invalid json payload)/i.test(message);
}
