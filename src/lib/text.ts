/**
 * أدوات معالجة النصوص العربية والإنجليزية: تطبيع، تقطيع، تجذيع خفيف،
 * كلمات وقف، TF‑IDF وتشابه جيب التمام وتشابه n‑gram للحروف.
 * يعتمد عليها المحلل المحلي للمحاضرات والمقيّم الدلالي المحلي.
 */

import { normalizeArabic } from "@/lib/evaluation";

export { normalizeArabic };

const STOPWORDS_AR_RAW = [
  "في", "من", "على", "الى", "إلى", "عن", "مع", "هذا", "هذه", "ذلك", "تلك", "هو", "هي", "هم", "هما",
  "كان", "كانت", "يكون", "تكون", "يكونوا", "ان", "إن", "أن", "انه", "إنه", "انها", "إنها", "او", "أو",
  "ثم", "كل", "بعض", "قد", "لا", "لم", "لن", "ما", "ماذا", "الذي", "التي", "الذين", "اذا", "إذا",
  "حيث", "عند", "بين", "بعد", "قبل", "خلال", "كما", "مثل", "ايضا", "أيضا", "فقط", "هناك", "هنا",
  "اي", "أي", "اكثر", "أكثر", "اقل", "أقل", "جدا", "حتى", "لكن", "بل", "ذا", "نحن", "انا", "أنا",
  "انت", "أنت", "هل", "كيف", "لماذا", "متى", "اين", "أين", "عن", "منذ", "حول", "دون", "غير", "نفس",
  "يمكن", "يتم", "تم", "يجب", "لدى", "لها", "له", "لهم", "بها", "به", "بهم", "فيه", "فيها", "منه",
  "منها", "عليه", "عليها", "الا", "إلا", "كلا", "اما", "أما", "او", "لان", "لأن", "ولا", "وهو", "وهي",
  "و", "ف", "ب", "ك", "ل", "بان", "بأن", "ليس", "ليست", "يعني", "اذ", "إذ", "حين", "عندما", "بينما",
  "ضمن", "عبر", "لدي", "كذلك", "ذات", "ذو", "اللذان", "اللتان", "بحيث", "سوف", "الان", "الآن",
];

const STOPWORDS_EN_RAW = [
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "when", "while", "of", "at", "by", "for",
  "with", "about", "against", "between", "into", "through", "during", "before", "after", "above",
  "below", "to", "from", "up", "down", "in", "out", "on", "off", "over", "under", "again", "further",
  "once", "here", "there", "all", "any", "both", "each", "few", "more", "most", "other", "some",
  "such", "no", "nor", "not", "only", "own", "same", "so", "than", "too", "very", "can", "will",
  "just", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does",
  "did", "this", "that", "these", "those", "it", "its", "as", "we", "you", "they", "he", "she",
  "which", "who", "whom", "what", "how", "why", "also", "may", "might", "should", "would", "could",
];

export const STOPWORDS: ReadonlySet<string> = new Set(
  [...STOPWORDS_AR_RAW, ...STOPWORDS_EN_RAW].map((word) => normalizeArabic(word)),
);

const ARABIC_LETTER = /[ء-ي]/;
const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:[+#][\p{L}\p{N}]*)*/gu;

export function hasArabic(text: string): boolean {
  return ARABIC_LETTER.test(text);
}

export function countWords(text: string): number {
  return (text.match(TOKEN_PATTERN) ?? []).length;
}

/** رموز مطبَّعة (بلا تشكيل، حروف صغيرة)، بدون كلمات الوقف، بطول ≥ 2. */
export function tokenize(text: string): string[] {
  const normalized = normalizeArabic(text);
  const tokens = normalized.match(TOKEN_PATTERN) ?? [];
  return tokens.filter((token) => token.length >= 2 && !STOPWORDS.has(token));
}

const AR_PREFIXES = ["وبال", "وكال", "ولل", "وال", "بال", "كال", "فال", "لل", "ال", "و", "ب", "ك", "ف", "ل"];
const AR_SUFFIXES = ["ات", "ان", "ون", "ين", "ها", "هم", "هن", "كم", "نا", "ه", "ي", "ه", "ك", "ا"];

function stemArabic(token: string): string {
  let word = token;
  for (const prefix of AR_PREFIXES) {
    if (word.startsWith(prefix) && word.length - prefix.length >= 3) {
      word = word.slice(prefix.length);
      break;
    }
  }
  for (const suffix of AR_SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      word = word.slice(0, -suffix.length);
      break;
    }
  }
  return word;
}

function stemLatin(token: string): string {
  if (token.length <= 4) return token;
  for (const suffix of ["ing", "ed", "es", "ly", "s"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) return token.slice(0, -suffix.length);
  }
  return token;
}

/** تجذيع خفيف يوحّد الجمع والضمائر والسوابق الشائعة دون قاموس صرفي. */
export function stem(token: string): string {
  if (/^[a-z0-9+#]+$/.test(token)) return stemLatin(token);
  if (hasArabic(token)) return stemArabic(token);
  return token;
}

/** رموز مجذَّعة بلا كلمات وقف. */
export function contentStems(text: string): string[] {
  return tokenize(text).map(stem);
}

/** تقطيع إلى جمل (نقطة، علامات استفهام وتعجب، فاصلة منقوطة، سطر جديد). */
export function splitSentences(text: string, minLength = 20): string[] {
  const parts = text
    .replace(/\r/g, "")
    .split(/(?<=[.!?؟؛])\s+|\n+/u)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const sentences: string[] = [];
  for (const part of parts) {
    if (part.length >= minLength) sentences.push(part);
    else if (sentences.length > 0 && part.length > 0 && !/[.!?؟]$/.test(sentences[sentences.length - 1] ?? "")) {
      sentences[sentences.length - 1] = `${sentences[sentences.length - 1]} ${part}`;
    }
  }
  return sentences;
}

/* ════════════════════ TF‑IDF ════════════════════ */

export type Vector = Map<string, number>;

export class TfIdfModel {
  private readonly idf = new Map<string, number>();
  private readonly defaultIdf: number;

  constructor(documents: ReadonlyArray<readonly string[]>) {
    const total = Math.max(1, documents.length);
    const df = new Map<string, number>();
    for (const doc of documents) {
      for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
    }
    for (const [term, count] of df) {
      this.idf.set(term, Math.log(1 + total / count));
    }
    this.defaultIdf = Math.log(1 + total);
  }

  weight(term: string): number {
    return this.idf.get(term) ?? this.defaultIdf;
  }

  vector(tokens: readonly string[]): Vector {
    const tf = new Map<string, number>();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    const vector: Vector = new Map();
    for (const [term, count] of tf) vector.set(term, (1 + Math.log(count)) * this.weight(term));
    return vector;
  }

  /** أهم الحدود وزناً داخل وثيقة. */
  topTerms(tokens: readonly string[], limit: number): string[] {
    return [...this.vector(tokens).entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([term]) => term);
  }
}

export function cosine(a: Vector, b: Vector): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const value of a.values()) normA += value * value;
  for (const value of b.values()) normB += value * value;
  if (normA === 0 || normB === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [term, value] of small) {
    const other = large.get(term);
    if (other !== undefined) dot += value * other;
  }
  return dot / Math.sqrt(normA * normB);
}

/** نسبة وزن حدود المرجع المغطّاة في نص الطالب (تغطية موجَّهة وليست متماثلة). */
export function weightedCoverage(
  reference: readonly string[],
  candidate: ReadonlySet<string>,
  model: TfIdfModel,
): number {
  const unique = [...new Set(reference)];
  if (unique.length === 0) return 0;
  let total = 0;
  let covered = 0;
  for (const term of unique) {
    const weight = model.weight(term);
    total += weight;
    if (candidate.has(term) || hasPrefixMatch(term, candidate)) covered += weight;
  }
  return total === 0 ? 0 : covered / total;
}

function hasPrefixMatch(term: string, candidate: ReadonlySet<string>): boolean {
  if (term.length < 5) return false;
  const prefix = term.slice(0, Math.max(4, term.length - 2));
  for (const other of candidate) {
    if (other.length >= 4 && (other.startsWith(prefix) || prefix.startsWith(other.slice(0, Math.max(4, other.length - 2))))) {
      return true;
    }
  }
  return false;
}

/** تشابه Dice على ثلاثيات الحروف؛ يتسامح مع الأخطاء الإملائية والتصريف. */
export function diceSimilarity(a: string, b: string): number {
  const grams = (text: string): Map<string, number> => {
    const clean = normalizeArabic(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const map = new Map<string, number>();
    for (const word of clean.split(" ")) {
      if (word.length < 3) continue;
      const padded = ` ${word} `;
      for (let i = 0; i < padded.length - 2; i++) {
        const gram = padded.slice(i, i + 3);
        map.set(gram, (map.get(gram) ?? 0) + 1);
      }
    }
    return map;
  };
  const left = grams(a);
  const right = grams(b);
  let sizeLeft = 0;
  let sizeRight = 0;
  let shared = 0;
  for (const count of left.values()) sizeLeft += count;
  for (const count of right.values()) sizeRight += count;
  for (const [gram, count] of left) shared += Math.min(count, right.get(gram) ?? 0);
  return sizeLeft + sizeRight === 0 ? 0 : (2 * shared) / (sizeLeft + sizeRight);
}

/* ════════════════════ أدوات متنوعة ════════════════════ */

export function estimateTokens(text: string): number {
  return Math.ceil(countWords(text) * 1.4);
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trim()}…`;
}

export function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

export function slugify(text: string, fallback = "x"): string {
  const ascii = normalizeArabic(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return ascii || fallback;
}
