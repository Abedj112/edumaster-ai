/**
 * قصّ السياق الذكي للمساعد الدراسي (Smart Context Slicing).
 *
 * بدل إرسال كامل نص المحاضرة مع كل سؤال، يُبنى سياق صغير بحدود أحرف صريحة:
 *   ١) الصفحة الحالية (الأولوية الأولى) — حتى `currentPageChars`؛
 *   ٢) الصفحة السابقة والتالية — حتى `neighborPageChars` لكل منهما؛
 *   ٣) أكثر المقاطع صلة بسؤال الطالب (أو بموضوع الصفحة عند «اشرح») من باقي الصفحات المتاحة له —
 *      حتى `maxPassages` مقطعاً، كلٌّ منها حتى `passageChars`، بترتيب TF‑IDF/جيب التمام؛
 *   ٤) سقف كلي `totalChars`؛ عند تجاوزه تُقصّ المقاطع ذات الصلة أولاً ثم الجيران، ولا تُقصّ الصفحة الحالية.
 *
 * الدالة تعمل على صفحات «مسموح بها» فقط (الخادم يمرّر الصفحات ضمن نطاق الطالب المعتمد)، فلا يتسرب نص خارج النطاق.
 * أرقام الصفحات محلية للمحاضرة (تبدأ من 1) كما يعرضها العارض.
 */

import { neutralizePromptText } from "@/lib/promptSafety";
import { createHash } from "node:crypto";

import { TfIdfModel, contentStems, cosine } from "@/lib/text";

export const STUDY_LIMITS = {
  /** أقصى طول لنص الصفحة الحالية. */
  currentPageChars: 6000,
  /** أقصى طول لكل من الصفحة السابقة والتالية. */
  neighborPageChars: 2000,
  /** أقصى طول للمقطع الواحد ذي الصلة. */
  passageChars: 700,
  /** أقصى عدد للمقاطع ذات الصلة في «اسأل». */
  maxPassagesAsk: 3,
  /** أقصى عدد للمقاطع ذات الصلة في «اشرح». */
  maxPassagesExplain: 2,
  /** السقف الكلي للسياق المرسل إلى النموذج. */
  totalChars: 11_000,
  /** أقصى طول لسؤال الطالب. */
  questionChars: 400,
  /** أدنى درجة تشابه لقبول مقطع كذي صلة. */
  minRelevance: 0.08,
  /** عدد آخر رسائل المحادثة التي تُرسَل لـ«اسأل» لفهم الأسئلة المتتابعة. */
  historyMessages: 6,
  /** أقصى طول لنص الرسالة الواحدة من السجل. */
  historyChars: 400,
} as const;

/** رسالة من سجل المحادثة (سؤال الطالب أو جواب المساعد) كما يرسلها المتصفح. */
export interface ChatHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface StudyPage {
  /** رقم الصفحة المحلي للمحاضرة (يبدأ من 1). */
  page: number;
  text: string;
}

export type StudyKind = "explain" | "summarize" | "questions" | "ask";

export interface StudyPassage {
  page: number;
  text: string;
  score: number;
}

export interface StudyContext {
  /** النص الجاهز للإدراج داخل وسم <data>. */
  text: string;
  /** الصفحات التي أسهمت في السياق (مرتبة). */
  pages: number[];
  current: string;
  previous: string;
  next: string;
  passages: StudyPassage[];
  chars: number;
  /** هل قُصّ شيء بسبب الحدود؟ */
  truncated: boolean;
  /** بصمة المحتوى: تتغير عند أي تغيير في النص المُرسَل (تُستخدم في مفتاح الكاش). */
  fingerprint: string;
}

/** يمنع المحتوى من إغلاق وسم <data> أو فتح وسم جديد داخل النص (حقن تعليمات). */
export function neutralizeTags(text: string): string {
  return neutralizePromptText(text);
}

/** قصّ عند حدّ فقرة/جملة/كلمة بدل منتصف الكلمة، مع الحفاظ على فواصل الأسطر. */
export function clipText(text: string, max: number): { text: string; clipped: boolean } {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= max) return { text: clean, clipped: false };
  const cut = clean.slice(0, max);
  const floor = Math.floor(max * 0.6);
  const boundary = Math.max(cut.lastIndexOf("\n\n"), cut.lastIndexOf(". "), cut.lastIndexOf("؟ "), cut.lastIndexOf("؛ "), cut.lastIndexOf("\n"));
  const space = cut.lastIndexOf(" ");
  const at = boundary >= floor ? boundary + 1 : space >= floor ? space : max;
  return { text: `${cut.slice(0, at).trim()}…`, clipped: true };
}

interface Paragraph {
  page: number;
  text: string;
  tokens: string[];
}

function paragraphsOf(pages: readonly StudyPage[], skip: ReadonlySet<number>): Paragraph[] {
  const result: Paragraph[] = [];
  for (const entry of pages) {
    if (skip.has(entry.page)) continue;
    const parts = entry.text
      .split(/\n{2,}/)
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter((part) => part.length >= 30);
    for (const part of parts) {
      const tokens = contentStems(part);
      if (tokens.length >= 3) result.push({ page: entry.page, text: part, tokens });
    }
  }
  return result;
}

/** أكثر المقاطع صلة بنص الاستعلام من الصفحات غير المشمولة أصلاً، بحد أقصى `limit`. */
export function relevantPassages(pages: readonly StudyPage[], skip: ReadonlySet<number>, query: string, limit: number): StudyPassage[] {
  if (limit <= 0) return [];
  const queryTokens = contentStems(query);
  if (queryTokens.length === 0) return [];
  const candidates = paragraphsOf(pages, skip);
  if (candidates.length === 0) return [];
  const model = new TfIdfModel([queryTokens, ...candidates.map((item) => item.tokens)]);
  const queryVector = model.vector(queryTokens);
  const scored = candidates
    .map((item) => ({ item, score: cosine(queryVector, model.vector(item.tokens)) }))
    .filter((entry) => entry.score >= STUDY_LIMITS.minRelevance)
    .sort((a, b) => b.score - a.score || a.item.page - b.item.page);
  const picked: StudyPassage[] = [];
  const seen = new Set<string>();
  for (const entry of scored) {
    const key = entry.item.text.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ page: entry.item.page, text: clipText(entry.item.text, STUDY_LIMITS.passageChars).text, score: Math.round(entry.score * 1000) / 1000 });
    if (picked.length >= limit) break;
  }
  return picked.sort((a, b) => a.page - b.page);
}

export interface SliceInput {
  pages: readonly StudyPage[];
  /** الصفحة الحالية (محلية). */
  current: number;
  kind: StudyKind;
  question?: string;
}

function section(title: string, body: string): string {
  return body ? `=== ${title} ===\n${neutralizeTags(body)}` : "";
}

export function sliceStudyContext(input: SliceInput): StudyContext {
  const byPage = new Map(input.pages.map((entry) => [entry.page, entry.text] as const));
  const currentRaw = byPage.get(input.current) ?? "";
  let truncated = false;

  const take = (raw: string, max: number): string => {
    const clipped = clipText(raw, max);
    if (clipped.clipped) truncated = true;
    return clipped.text;
  };

  const current = take(currentRaw, STUDY_LIMITS.currentPageChars);
  let previous = byPage.has(input.current - 1) ? take(byPage.get(input.current - 1) ?? "", STUDY_LIMITS.neighborPageChars) : "";
  let next = byPage.has(input.current + 1) ? take(byPage.get(input.current + 1) ?? "", STUDY_LIMITS.neighborPageChars) : "";

  const covered = new Set<number>([input.current, input.current - 1, input.current + 1]);
  const limit = input.kind === "ask" ? STUDY_LIMITS.maxPassagesAsk : input.kind === "explain" ? STUDY_LIMITS.maxPassagesExplain : 0;
  const query = input.kind === "ask" ? (input.question ?? "").slice(0, STUDY_LIMITS.questionChars) : currentRaw.slice(0, 1500);
  let passages = relevantPassages(input.pages, covered, query, limit);

  const render = (): string =>
    [
      section(`الصفحة الحالية (${input.current})`, current),
      section(`الصفحة السابقة (${input.current - 1})`, previous),
      section(`الصفحة التالية (${input.current + 1})`, next),
      ...passages.map((passage) => section(`مقطع ذو صلة من الصفحة ${passage.page}`, passage.text)),
    ]
      .filter(Boolean)
      .join("\n\n");

  let text = render();
  /* السقف الكلي: نُسقط الأقل أولوية أولاً (مقاطع الصلة من الأقل درجة، ثم التالية، ثم السابقة). الحالية لا تُمَس. */
  while (text.length > STUDY_LIMITS.totalChars) {
    truncated = true;
    if (passages.length > 0) {
      const weakest = passages.reduce((low, item) => (item.score < low.score ? item : low), passages[0] as StudyPassage);
      passages = passages.filter((item) => item !== weakest);
    } else if (next) next = "";
    else if (previous) previous = "";
    else break;
    text = render();
  }

  const pages = [...new Set([input.current, ...(previous ? [input.current - 1] : []), ...(next ? [input.current + 1] : []), ...passages.map((item) => item.page)])]
    .filter((page) => byPage.has(page))
    .sort((a, b) => a - b);

  return {
    text,
    pages,
    current,
    previous,
    next,
    passages,
    chars: text.length,
    truncated,
    fingerprint: createHash("sha256").update(text).digest("hex").slice(0, 16),
  };
}

/** صفحات المحاضرة بأرقام محلية من مقاطع المحاضرة ضمن [from, to] (أرقام تراكمية على مستوى المساق). */
export function buildLocalPages(
  chunks: ReadonlyArray<{ lectureId: string; page: number; order: number; text: string }>,
  lecture: { id: string; startPage: number; endPage: number },
  range: { from: number; to: number } | null,
): StudyPage[] {
  const from = Math.max(lecture.startPage, range?.from ?? lecture.startPage);
  const to = Math.min(lecture.endPage, range?.to ?? lecture.endPage);
  const byPage = new Map<number, string[]>();
  for (const chunk of chunks
    .filter((item) => item.lectureId === lecture.id && item.page >= from && item.page <= to)
    .sort((a, b) => a.page - b.page || a.order - b.order)) {
    const list = byPage.get(chunk.page) ?? [];
    list.push(chunk.text);
    byPage.set(chunk.page, list);
  }
  return [...byPage.entries()].map(([page, texts]) => ({ page: page - lecture.startPage + 1, text: texts.join("\n\n") }));
}
