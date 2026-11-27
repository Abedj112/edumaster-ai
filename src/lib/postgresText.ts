/**
 * تنظيف النصوص قبل كتابتها في PostgreSQL / Neon.
 *
 * PostgreSQL يرفض في حقول TEXT وJSONB:
 *   - المحرف الصفري U+0000 («unsupported Unicode escape sequence»)،
 *   - أنصاف أزواج Unicode المنفردة U+D800…U+DFFF بلا شريكها («invalid input syntax for type json»).
 * ينتج الاثنان عادةً من استخراج نص PDF (خطوط بلا ToUnicode، حشو ثنائي، قصّ يشطر زوج الرموز التعبيرية).
 *
 * هذا الملف بلا اعتماديات (يعمل على الخادم والعميل) ويُستعمل في ثلاث طبقات:
 *   1) الاستخراج (documents.ts)  2) الاستيعاب (ingest.ts / route الرفع)  3) طبقة الكتابة نفسها (pgStore.ts) كشبكة أمان لكل استعلام.
 */

/** المحرف الصفري. */
const NUL_CHAR = /\u0000/g;

/** التسلسل النصي الحرفي «\u0000» (شرطة مائلة عكسية ثم u0000)، وقد يتكرر قبله الشرطات. */
const TEXTUAL_NUL = /\\+u0000/gi;

/** نصف زوج عالٍ بلا تالٍ منخفض، أو نصف زوج منخفض بلا سابق عالٍ. الأزواج الصحيحة (الرموز التعبيرية…) تبقى كما هي. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** فحص سريع للنص: هل فيه ما يستلزم التنظيف؟ */
const UNSAFE_TEXT_PROBE = /[\u0000\uD800-\uDFFF]|\\u0000/i;

/**
 * فحص سريع لنص JSON المُسلسَل: المحرف الصفري يُكتب فيه `\u0000`، والنصف المنفرد `\udXXX`،
 * والتسلسل النصي الحرفي `\\u0000` (يحتوي أيضاً `\u0000` كجزء منه).
 */
const UNSAFE_JSON_PROBE = /\\u0000|\\u[dD][89a-fA-F][0-9a-fA-F]{2}/;

/**
 * يزيل من النص كل ما يرفضه PostgreSQL:
 *   • المحارف الصفرية \u0000،
 *   • أنصاف أزواج Unicode المنفردة (U+D800 إلى U+DFFF غير المكتملة)،
 *   • التسلسل النصي الحرفي «\u0000».
 * لا يمس أي محرف آخر (العربية والإنجليزية والرموز التعبيرية الصحيحة تبقى كما هي).
 */
export function sanitizePostgresText(input: string): string {
  if (!UNSAFE_TEXT_PROBE.test(input)) return input;
  return input.replace(NUL_CHAR, "").replace(TEXTUAL_NUL, "").replace(LONE_SURROGATE, "");
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function sanitizeNode(value: unknown, active: WeakSet<object>): unknown {
  if (typeof value === "string") return sanitizePostgresText(value);
  if (value === null || typeof value !== "object") return value;
  if (active.has(value)) return value;
  active.add(value);
  try {
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const cleaned = sanitizeNode(item, active);
        if (cleaned !== item) changed = true;
        return cleaned;
      });
      return changed ? next : value;
    }
    if (!isPlainObject(value)) return value;
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const cleanKey = sanitizePostgresText(key);
      const cleaned = sanitizeNode(item, active);
      if (cleanKey !== key || cleaned !== item) changed = true;
      next[cleanKey] = cleaned;
    }
    return changed ? next : value;
  } finally {
    active.delete(value);
  }
}

/**
 * ينظّف أي بنية بيانات JSON (نصوص، مصفوفات، كائنات بسيطة) تنظيفاً عميقاً: القيم النصية ومفاتيح الكائنات معاً.
 * يعيد المرجع نفسه إن لم يتغير شيء، وإلا نسخة منظّفة (الأصل لا يُعدَّل).
 */
export function sanitizePostgresValue<T>(value: T): T {
  return sanitizeNode(value, new WeakSet<object>()) as T;
}

/**
 * يحوّل قيمة إلى نص JSON آمن للإدخال في أعمدة JSONB (`$n::jsonb`).
 * المسار السريع: التسلسل العادي ثم فحص واحد للنص الناتج؛ وعند وجود محرف مرفوض تُحلَّل القيمة وتُنظَّف عميقاً ثم تُسلسَل من جديد.
 */
export function stringifyForPostgres(value: unknown): string {
  const plain = JSON.stringify(value);
  if (plain === undefined) return "null";
  if (!UNSAFE_JSON_PROBE.test(plain)) return plain;
  return JSON.stringify(sanitizePostgresValue(JSON.parse(plain) as unknown)) ?? "null";
}
