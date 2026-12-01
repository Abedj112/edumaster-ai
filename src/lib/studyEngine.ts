/**
 * محرك المساعد الدراسي المتدفق: يبني الطلب من السياق المقصوص، يخدم الكاش فوراً، ويبثّ إجابة النموذج
 * جزءاً جزءاً (مع thinkingBudget=0 من دور «tutor»)، ويرجع إلى المحرك المحلي عند غياب المفتاح أو فشل الاستدعاء
 * قبل وصول أول جزء. بعد وصول أول جزء لا يُعاد الاستدعاء ويُرمى الخطأ للمسار ليرسل حدث `error`.
 *
 * لا يلمس قاعدة البيانات ولا يعرف شيئاً عن المستخدم: يعمل على سياق جاهز مأخوذ من النطاق المعتمد فقط.
 */

import { logServerError, publicAiMessage } from "@/lib/errorSafety";
import { surfaceKeywords } from "@/lib/contentAnalysis";
import { streamFastChat, type AiConfig } from "@/lib/aiEngine";
import { effectiveChatModel } from "@/lib/aiModels";
import { roleRequest } from "@/lib/aiRoles";
import { groqEnabled, groqModel } from "@/lib/groq";
import { STUDY_LIMITS, neutralizeTags, type ChatHistoryTurn, type StudyContext, type StudyKind } from "@/lib/studyContext";
import { getStudyCache, isCacheableKind, putStudyCache, studyCacheKey } from "@/lib/studyCache";
import { TfIdfModel, contentStems, cosine, splitSentences, truncate } from "@/lib/text";

export const STUDY_KIND_LABELS: Record<StudyKind, string> = {
  explain: "شرح",
  summarize: "تلخيص",
  questions: "أسئلة تدريبية",
  ask: "سؤال",
};

export const NOT_FOUND_ANSWER = "لم أجد ذلك في الصفحات المتاحة لك.";

/** آخر رسائل المحادثة (حتى 6) كنص بيانات مختصر: لفهم الأسئلة المتتابعة فقط، لا مصدر للمعلومات. */
export function historyBlock(history: readonly ChatHistoryTurn[] | undefined): string {
  const recent = (history ?? []).slice(-STUDY_LIMITS.historyMessages);
  const lines = recent
    .map((turn) => ({ turn, text: neutralizeTags(turn.text).replace(/\s+/g, " ").trim().slice(0, STUDY_LIMITS.historyChars) }))
    .filter((entry) => entry.text.length > 0)
    .map((entry) => `${entry.turn.role === "user" ? "الطالب" : "المساعد"}: ${entry.text}`);
  return lines.length > 0 ? `\n\n<history>\n${lines.join("\n")}\n</history>` : "";
}

/** نص الطلب للنموذج: التعليمات خارج <data>، والسياق وسؤال الطالب بيانات داخل وسوم. */
export function studyPrompt(kind: StudyKind, ctx: StudyContext, page: number, question?: string, history?: readonly ChatHistoryTurn[]): string {
  const task: Record<StudyKind, string> = {
    explain: `اشرح محتوى الصفحة ${page} في 4 إلى 6 نقاط قصيرة (لا تتجاوز 110 كلمات): الفكرة الرئيسة أولاً ثم أهم التفاصيل، ومثال من النص إن وُجد.`,
    summarize: `لخّص الصفحة ${page} في 3 إلى 5 نقاط قصيرة جداً بمصطلحات المحاضرة، بلا إضافة من خارج النص.`,
    questions: `ضع 4 أسئلة تدريبية قصيرة (فهم، تطبيق، تعليل) على الصفحة ${page}، ولكل سؤال تلميح من بضع كلمات لا يكشف الإجابة. رقّم الأسئلة.`,
    ask: "أجب عن سؤال الطالب بجملتين إلى أربع نقاط قصيرة من النص فقط، واذكر رقم الصفحة التي استندت إليها. إن وُجد <history> فهو آخر رسائل المحادثة لفهم الأسئلة المتتابعة فقط وليس مصدراً للمعلومات.",
  };
  const asked = kind === "ask" && question ? `\n\n<question>\n${neutralizeTags(question).slice(0, STUDY_LIMITS.questionChars)}\n</question>` : "";
  const past = kind === "ask" ? historyBlock(history) : "";
  return `${task[kind]}\nالصفحة الحالية التي يقرؤها الطالب هي الصفحة ${page}.${asked}${past}\n\n<data>\n${ctx.text}\n</data>`;
}

/* ═══════════ المحرك المحلي (احتياطي بلا نموذج) ═══════════ */

function centralSentences(text: string, limit: number): string[] {
  const sentences = splitSentences(text, 25);
  if (sentences.length === 0) {
    const clean = truncate(text, 280);
    return clean ? [clean] : [];
  }
  if (sentences.length <= limit) return sentences;
  const tokens = sentences.map((sentence) => contentStems(sentence));
  const model = new TfIdfModel(tokens);
  const vectors = tokens.map((list) => model.vector(list));
  const centroid = new Map<string, number>();
  for (const vector of vectors) for (const [term, weight] of vector) centroid.set(term, (centroid.get(term) ?? 0) + weight);
  const scored = vectors.map((vector, index) => ({ index, score: cosine(vector, centroid) + (index === 0 ? 0.05 : 0) }));
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((entry) => sentences[entry.index] as string);
}

function keywordsOf(text: string, limit: number): string[] {
  const tokens = contentStems(text);
  if (tokens.length === 0) return [];
  const model = new TfIdfModel([tokens]);
  return surfaceKeywords(text, model, limit);
}

/** إجابة محلية حتمية مقتبسة من السياق نفسه (بلا أي توليد). */
export function offlineStudyText(kind: StudyKind, ctx: StudyContext, page: number, question?: string): string {
  const pageText = ctx.current || ctx.text;
  if (kind === "ask") {
    const queryTokens = contentStems(question ?? "");
    const pool = [...splitSentences(ctx.current, 25), ...splitSentences(ctx.previous, 25), ...splitSentences(ctx.next, 25), ...ctx.passages.flatMap((passage) => splitSentences(passage.text, 25))];
    if (queryTokens.length === 0 || pool.length === 0) return NOT_FOUND_ANSWER;
    const tokens = pool.map((sentence) => contentStems(sentence));
    const model = new TfIdfModel([queryTokens, ...tokens]);
    const queryVector = model.vector(queryTokens);
    const top = pool
      .map((sentence, index) => ({ sentence, score: cosine(queryVector, model.vector(tokens[index] ?? [])), index }))
      .filter((entry) => entry.score >= STUDY_LIMITS.minRelevance)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 3)
      .sort((a, b) => a.index - b.index);
    if (top.length === 0) return NOT_FOUND_ANSWER;
    return `أقرب ما ورد في المحاضرة لسؤالك (من المحرك المحلي):\n${top.map((entry) => `- ${entry.sentence}`).join("\n")}`;
  }
  if (kind === "summarize") {
    const bullets = centralSentences(pageText, 5);
    return bullets.length > 0 ? `**ملخص الصفحة ${page}** (من المحرك المحلي):\n${bullets.map((sentence) => `- ${sentence}`).join("\n")}` : "لا يوجد نص كافٍ في هذه الصفحة للتلخيص.";
  }
  if (kind === "questions") {
    const terms = keywordsOf(pageText, 4);
    if (terms.length === 0) return "لا يوجد نص كافٍ في هذه الصفحة لوضع أسئلة.";
    const hintOf = (term: string): string => {
      const sentence = splitSentences(pageText, 25).find((item) => item.includes(term));
      const lead = sentence ? sentence.split(/\s+/).slice(0, 4).join(" ") : term;
      return `تلميح: راجع الجملة التي تبدأ بـ «${lead}…».`;
    };
    const [first, second, third, fourth] = terms;
    const questions = [
      `ما المقصود بـ «${first}» كما ورد في الصفحة ${page}؟`,
      second ? `اشرح بأسلوبك دور «${second}» ولماذا يهمّ؟` : `أعطِ مثالاً تطبيقياً على «${first}».`,
      second ? `ما العلاقة بين «${first}» و«${second}»؟` : `لماذا نحتاج إلى «${first}»؟`,
      third ? `كيف تُطبّق «${third}» في موقف عملي؟` : fourth ? `ما أثر «${fourth}»؟` : `لخّص الفكرة الرئيسة للصفحة بجملتين.`,
    ];
    const hints = [first, second ?? first, second ?? first, third ?? fourth ?? first];
    return `**أسئلة تدريبية على الصفحة ${page}** (من المحرك المحلي):\n${questions.map((question, index) => `${index + 1}. ${question}\n   ${hintOf(hints[index] as string)}`).join("\n")}`;
  }
  const bullets = centralSentences(pageText, 4);
  const terms = keywordsOf(pageText, 5);
  if (bullets.length === 0) return "لا يوجد نص كافٍ في هذه الصفحة للشرح.";
  return `**شرح مبسّط للصفحة ${page}** (من المحرك المحلي دون نموذج ذكاء):\n${bullets.map((sentence) => `- ${sentence}`).join("\n")}${terms.length > 0 ? `\n**المصطلحات الأساسية:** ${terms.join("، ")}` : ""}`;
}

/* ═══════════ التنفيذ المتدفق ═══════════ */

export type StudyStreamEvent =
  | {
      type: "meta";
      source: "ai" | "local" | "cache";
      model: string | null;
      provider: string | null;
      cached: boolean;
      pages: number[];
      chars: number;
      truncated: boolean;
      warnings: string[];
    }
  | { type: "delta"; text: string }
  | { type: "done"; chars: number; ms: number; cached: boolean; finishReason: string | null };

export interface RunStudyInput {
  config: AiConfig | null;
  kind: StudyKind;
  /** الصفحة المحلية الحالية. */
  page: number;
  question?: string;
  ctx: StudyContext;
  lectureId: string;
  signal?: AbortSignal;
  /** تحذير جاهز من حل الإعدادات (مثل مفتاح غير صالح من الواجهة). */
  warning?: string | null;
  /** آخر رسائل المحادثة (لـ«اسأل» فقط): تُقصّ إلى 6 رسائل. */
  history?: readonly ChatHistoryTurn[];
  /** هل يُسمح بمسار Groq الفائق السرعة؟ (لا إذا أرسل الطالب مفتاحه الخاص فيُحترم مزوّده). */
  allowGroq?: boolean;
}

const LOCAL_CHUNK = 48;

function* chunked(text: string): Generator<string> {
  for (let at = 0; at < text.length; at += LOCAL_CHUNK) yield text.slice(at, at + LOCAL_CHUNK);
}

export async function* runStudy(input: RunStudyInput): AsyncGenerator<StudyStreamEvent> {
  const started = Date.now();
  const { ctx, kind } = input;
  const base = { pages: ctx.pages, chars: ctx.chars, truncated: ctx.truncated };
  const warnings: string[] = input.warning ? [input.warning] : [];

  const cacheKey = isCacheableKind(kind) ? studyCacheKey(input.lectureId, input.page, kind, ctx.fingerprint) : null;
  if (cacheKey) {
    const hit = getStudyCache(cacheKey);
    if (hit) {
      yield { type: "meta", source: "cache", model: hit.model, provider: hit.provider, cached: true, ...base, warnings };
      yield { type: "delta", text: hit.text };
      yield { type: "done", chars: hit.text.length, ms: Date.now() - started, cached: true, finishReason: "STOP" };
      return;
    }
  }

  const local = function* (reason: string | null): Generator<StudyStreamEvent> {
    const text = offlineStudyText(kind, ctx, input.page, input.question);
    yield { type: "meta", source: "local", model: null, provider: null, cached: false, ...base, warnings: reason ? [...warnings, reason] : warnings };
    for (const piece of chunked(text)) yield { type: "delta", text: piece };
    yield { type: "done", chars: text.length, ms: Date.now() - started, cached: false, finishReason: "LOCAL" };
  };

  const useGroq = input.allowGroq !== false && groqEnabled();
  if (!input.config && !useGroq) {
    yield* local("لا يوجد مفتاح ذكاء اصطناعي مفعّل؛ عُرضت إجابة المحرك المحلي المقتبسة من المحاضرة.");
    return;
  }

  const request = { ...roleRequest("tutor", studyPrompt(kind, ctx, input.page, input.question, input.history)), ...(input.signal ? { signal: input.signal } : {}) };
  let full = "";
  let announced = false;
  let finishReason: string | null = null;
  let model = "";
  /* حدث meta فوري قبل انتظار أول جزء من النموذج: تظهر الشارة وحالة «جارٍ التحضير» للطالب من أول بايت،
     ويُرسَل meta مُحدَّث لاحقاً فقط إن اختلف النموذج الفعلي (رجوع عند 404) . */
  const config = input.config;
  const expectedProvider = useGroq ? "groq" : (config?.provider ?? null);
  const expected = useGroq ? groqModel() : config?.provider === "gemini" ? effectiveChatModel(config.baseUrl, config.fastModel) : (config?.fastModel ?? null);
  yield { type: "meta", source: "ai", model: expected, provider: expectedProvider, cached: false, ...base, warnings };
  let actualProvider = expectedProvider;
  try {
    for await (const event of streamFastChat(config, request, { allowGroq: input.allowGroq !== false })) {
      if (event.type === "start") {
        announced = true;
        model = event.model;
        const provider = event.provider ?? config?.provider ?? null;
        actualProvider = provider;
        const extra = event.fellBackFrom ? [`النموذج ${event.fellBackFrom} غير متاح؛ استُخدم ${event.model}.`] : [];
        if (extra.length > 0 || event.model !== expected || provider !== expectedProvider) yield { type: "meta", source: "ai", model: event.model, provider, cached: false, ...base, warnings: [...warnings, ...extra] };
      } else if (event.type === "delta") {
        full += event.text;
        yield { type: "delta", text: event.text };
      } else {
        finishReason = event.finishReason;
      }
    }
  } catch (error) {
    if (input.signal?.aborted) return;
    if (!announced && full === "") {
      logServerError("فشل استدعاء نموذج المساعد الدراسي", error);
      yield* local(`تعذّر استدعاء النموذج (${publicAiMessage(error)}) فعُرضت إجابة المحرك المحلي.`);
      return;
    }
    throw error;
  }

  if (cacheKey && full.trim().length >= 20 && finishReason !== "MAX_TOKENS" && finishReason !== "SAFETY") {
    putStudyCache(cacheKey, { text: full, model, provider: actualProvider ?? "unknown" });
  }
  yield { type: "done", chars: full.length, ms: Date.now() - started, cached: false, finishReason };
}
