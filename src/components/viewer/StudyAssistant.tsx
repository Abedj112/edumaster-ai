"use client";

/**
 * المساعد الدراسي (محادثة) داخل قارئ المحاضرة: شرح الصفحة الحالية، تلخيصها، أسئلة متوقعة عليها، أو سؤال حر.
 * - الإجابة تُبَثّ من الخادم (SSE) وتظهر فور وصولها كلمةً كلمة؛ تُجمَّع الأجزاء وتُرسَم مرة لكل إطار (requestAnimationFrame).
 * - منطقة الرسائل تأخذ كل الارتفاع المتاح بخط 15px وتباعد مريح، وتبقى أزرار الاختصار ومربع الكتابة مثبّتة أسفل اللوحة
 *   (على الهاتف يراعي الارتفاع المرئي ولوحة المفاتيح عبر الحاوية الأم ويضيف هامش safe-area السفلي).
 * - كاش مزدوج للإجابات: ذاكرة الصفحة (Map) + sessionStorage (مفتاحه يتضمن معرّف المستخدم لئلا يتسرب نص بين حسابين في التبويب نفسه)،
 *   فيظهر الرد في 0ms عند التنقل بين الصفحات والعودة إليها، دون أي استدعاء. كاش الخادم إضافي.
 * - تغيير الصفحة أو إغلاق القارئ يلغي الطلب الجاري؛ أثناء كويز جارٍ يُعطَّل المساعد (نزاهة الاختبار).
 */

import { BookOpenCheck, FileQuestion, ListChecks, Send, Sparkles, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useSession } from "@/components/session/SessionProvider";
import { Spinner } from "@/components/ui";
import { isExamActive, subscribeExam } from "@/lib/examGuard";
import { streamStudy, type StudyKindClient, type StudyMeta } from "@/lib/studyStream";

const KIND_LABEL: Record<StudyKindClient, string> = {
  explain: "شرح الصفحة",
  summarize: "ملخص الصفحة",
  questions: "أسئلة متوقعة",
  ask: "سؤالك",
};

const CLIENT_CACHE_TTL_MS = 30 * 60_000;
const CLIENT_CACHE_MAX = 60;
const STORAGE_PREFIX = "edumaster.study.v1:";
const HISTORY_MAX = 30;

interface CachedAnswer {
  text: string;
  meta: StudyMeta | null;
  at: number;
}

/** ذاكرة الصفحة (تعيش ما دامت الصفحة مفتوحة) — الطبقة الأولى من الكاش. */
const answerCache = new Map<string, CachedAnswer>();

function isCachedAnswer(value: unknown): value is CachedAnswer {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.text === "string" && typeof record.at === "number" && (record.meta === null || typeof record.meta === "object");
}

function storageOf(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function cacheGet(key: string): CachedAnswer | null {
  const memory = answerCache.get(key);
  if (memory) {
    if (Date.now() - memory.at <= CLIENT_CACHE_TTL_MS) return memory;
    answerCache.delete(key);
  }
  const store = storageOf();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isCachedAnswer(parsed) || Date.now() - parsed.at > CLIENT_CACHE_TTL_MS) {
      store.removeItem(STORAGE_PREFIX + key);
      return null;
    }
    answerCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function pruneStorage(store: Storage): void {
  const entries: Array<{ key: string; at: number }> = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
    let at = 0;
    try {
      const parsed: unknown = JSON.parse(store.getItem(key) ?? "null");
      at = isCachedAnswer(parsed) ? parsed.at : 0;
    } catch {
      at = 0;
    }
    entries.push({ key, at });
  }
  if (entries.length <= CLIENT_CACHE_MAX) return;
  entries.sort((a, b) => a.at - b.at);
  for (const entry of entries.slice(0, entries.length - CLIENT_CACHE_MAX)) store.removeItem(entry.key);
}

function cachePut(key: string, value: CachedAnswer): void {
  answerCache.delete(key);
  answerCache.set(key, value);
  while (answerCache.size > CLIENT_CACHE_MAX) {
    const oldest = answerCache.keys().next();
    if (oldest.done) break;
    answerCache.delete(oldest.value);
  }
  const store = storageOf();
  if (!store) return;
  try {
    store.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    pruneStorage(store);
  } catch {
    /* الحصة ممتلئة أو التخزين ممنوع: تكفي ذاكرة الصفحة */
  }
}

/** بصمة قصيرة لنص السؤال (djb2) لاستعمالها في مفتاح الكاش. */
function shortHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

/** عرض نص خفيف: قوائم «-» وأرقام و**خط عريض**، بلا HTML خام. */
function LiteText({ text }: { text: string }) {
  const lines = useMemo(() => text.replace(/\r/g, "").split("\n"), [text]);
  return (
    <div className="space-y-2 text-[15px] leading-7 text-ink-900">
      {lines.map((line, index) => {
        const content = line.trim();
        if (!content) return null;
        const bullet = /^[-•*]\s+(.*)$/.exec(content);
        const numbered = /^(\d+)[.)]\s+(.*)$/.exec(content);
        const body = bullet?.[1] ?? numbered?.[2] ?? content;
        const parts = body.split(/(\*\*[^*]+\*\*)/g).map((part, at) =>
          part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={at}>{part.slice(2, -2)}</strong> : <span key={at}>{part}</span>,
        );
        if (bullet) {
          return (
            <p key={index} className="flex gap-2.5 ps-1">
              <span aria-hidden className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
              <span className="min-w-0 break-words">{parts}</span>
            </p>
          );
        }
        if (numbered) {
          return (
            <p key={index} className="flex gap-2.5 ps-1">
              <span className="ltr shrink-0 font-extrabold text-brand-700">{numbered[1]}.</span>
              <span className="min-w-0 break-words">{parts}</span>
            </p>
          );
        }
        return (
          <p key={index} className="break-words">
            {parts}
          </p>
        );
      })}
    </div>
  );
}

type MessageStatus = "streaming" | "done" | "stopped" | "error";

interface ChatMessage {
  id: number;
  kind: StudyKindClient;
  page: number;
  question: string | null;
  text: string;
  meta: StudyMeta | null;
  status: MessageStatus;
  error: string | null;
}

export interface StudyAssistantProps {
  lectureId: string;
  /** الصفحة المحلية الحالية. */
  page: number;
  /** أكبر رقم صفحة متاح (0 = غير معروف). */
  maxPage: number;
  /** يُظهر حقل رقم الصفحة (عارض المتصفح الأصلي لا يخبرنا بالصفحة الحالية). */
  pageEditable?: boolean;
  onPageChange?: (page: number) => void;
}

function badgeOf(meta: StudyMeta | null): { label: string; tone: string } | null {
  if (!meta) return null;
  if (meta.source === "cache" || meta.cached) return { label: "فوري من الذاكرة", tone: "bg-emerald-100 text-emerald-900" };
  if (meta.source === "local") return { label: "المحرك المحلي", tone: "bg-amber-100 text-amber-900" };
  return { label: "الذكاء الاصطناعي", tone: "bg-brand-100 text-brand-900" };
}

export default function StudyAssistant({ lectureId, page, maxPage, pageEditable = false, onPageChange }: StudyAssistantProps) {
  const { apiFetch, user } = useSession();
  const userId = user?.id ?? "anon";
  const examActive = useSyncExternalStore(subscribeExam, isExamActive, () => false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef<number | null>(null);
  const idRef = useRef(0);
  const pendingRef = useRef("");
  const frameRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);

  const working = messages.some((message) => message.status === "streaming");

  const patch = useCallback((id: number, change: (message: ChatMessage) => ChatMessage) => {
    setMessages((list) => list.map((message) => (message.id === id ? change(message) : message)));
  }, []);

  const flush = useCallback(() => {
    frameRef.current = null;
    const chunk = pendingRef.current;
    const id = activeIdRef.current;
    if (!chunk || id === null) return;
    pendingRef.current = "";
    patch(id, (message) => ({ ...message, text: message.text + chunk }));
  }, [patch]);

  const queueDelta = useCallback(
    (chunk: string) => {
      pendingRef.current += chunk;
      if (frameRef.current === null) frameRef.current = window.requestAnimationFrame(flush);
    },
    [flush],
  );

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    pendingRef.current = "";
  }, []);

  /* تغيير المحاضرة يمسح المحادثة؛ تغيير الصفحة يوقف الطلب الجاري فقط (تبقى الإجابات السابقة مع رقم صفحتها). */
  useEffect(() => {
    cancel();
    activeIdRef.current = null;
    setMessages([]);
    setNotice(null);
  }, [lectureId, cancel]);

  useEffect(() => {
    const id = activeIdRef.current;
    if (id !== null && controllerRef.current) {
      cancel();
      activeIdRef.current = null;
      setMessages((list) => list.flatMap((message) => (message.id === id ? (message.text ? [{ ...message, status: "stopped" as const }] : []) : [message])));
    }
    setNotice(null);
  }, [page, cancel]);

  useEffect(() => cancel, [cancel]);

  /* التمرير التلقائي للأسفل ما لم يتصفح المستخدم رسائل أقدم. */
  useEffect(() => {
    const box = scrollRef.current;
    if (box && stickRef.current) box.scrollTop = box.scrollHeight;
  }, [messages]);

  const onScroll = (): void => {
    const box = scrollRef.current;
    if (box) stickRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  };

  const run = useCallback(
    async (next: StudyKindClient, asked?: string) => {
      if (page < 1 || (maxPage > 0 && page > maxPage)) {
        setNotice("اختر رقم صفحة صحيحاً أولاً.");
        return;
      }
      setNotice(null);
      cancel();
      stickRef.current = true;
      const id = (idRef.current += 1);
      activeIdRef.current = id;
      const normalizedQuestion = asked ? asked.replace(/\s+/g, " ").trim().slice(0, 400) : null;
      const cacheKey = `${userId}|${lectureId}|${page}|${next}${normalizedQuestion ? `|${shortHash(normalizedQuestion.toLowerCase())}` : ""}`;
      const base: ChatMessage = { id, kind: next, page, question: normalizedQuestion, text: "", meta: null, status: "streaming", error: null };

      const hit = cacheGet(cacheKey);
      if (hit) {
        activeIdRef.current = null;
        const cachedMeta = hit.meta ? { ...hit.meta, source: "cache" as const, cached: true } : null;
        setMessages((list) => [...list, { ...base, text: hit.text, meta: cachedMeta, status: "done" as const }].slice(-HISTORY_MAX));
        return;
      }

      setMessages((list) => [...list, base].slice(-HISTORY_MAX));
      const controller = new AbortController();
      controllerRef.current = controller;
      let collected = "";
      let lastMeta: StudyMeta | null = null;
      let failed = false;
      try {
        await streamStudy(
          apiFetch,
          { lectureId, page, kind: next, ...(normalizedQuestion ? { question: normalizedQuestion } : {}) },
          {
            onMeta: (value) => {
              lastMeta = value;
              patch(id, (message) => ({ ...message, meta: value }));
            },
            onDelta: (chunk) => {
              collected += chunk;
              queueDelta(chunk);
            },
            onDone: () => undefined,
            onError: (message) => {
              failed = true;
              patch(id, (current) => ({ ...current, error: message }));
            },
          },
          controller.signal,
        );
        if (frameRef.current !== null) {
          window.cancelAnimationFrame(frameRef.current);
          frameRef.current = null;
        }
        const rest = pendingRef.current;
        pendingRef.current = "";
        if (rest) patch(id, (message) => ({ ...message, text: message.text + rest }));
        patch(id, (message) => ({ ...message, status: failed ? "error" : "done" }));
        const metaFinal = lastMeta as StudyMeta | null;
        if (!failed && metaFinal?.source !== "local" && collected.trim().length >= 20) cachePut(cacheKey, { text: collected, meta: metaFinal, at: Date.now() });
      } catch (reason) {
        if (controller.signal.aborted) return;
        patch(id, (message) => ({ ...message, status: "error", error: reason instanceof Error ? reason.message : "تعذّر الاتصال بالمساعد الدراسي" }));
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          activeIdRef.current = null;
        }
      }
    },
    [apiFetch, cancel, lectureId, maxPage, page, patch, queueDelta, userId],
  );

  const stop = (): void => {
    const id = activeIdRef.current;
    cancel();
    activeIdRef.current = null;
    if (id !== null) setMessages((list) => list.flatMap((message) => (message.id === id ? (message.text ? [{ ...message, status: "stopped" as const }] : []) : [message])));
  };

  const clear = (): void => {
    cancel();
    activeIdRef.current = null;
    setMessages([]);
    setNotice(null);
  };

  const submitQuestion = (): void => {
    const value = question.trim();
    if (value.length < 2 || working) return;
    setQuestion("");
    void run("ask", value);
  };

  if (examActive) {
    return (
      <p className="m-3 rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm font-bold text-amber-950" role="status" data-testid="study-locked">
        المساعد الدراسي متوقف أثناء الكويز المباشر.
      </p>
    );
  }

  const shortcuts: Array<{ kind: StudyKindClient; label: string; icon: typeof BookOpenCheck; testId: string }> = [
    { kind: "explain", label: "اشرح الصفحة", icon: BookOpenCheck, testId: "study-explain" },
    { kind: "summarize", label: "لخّص", icon: ListChecks, testId: "study-summarize" },
    { kind: "questions", label: "أسئلة متوقعة", icon: FileQuestion, testId: "study-questions" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-white" data-testid="study-panel">
      <div className="flex items-center gap-2 border-b border-ink-100 px-3 py-2">
        <Sparkles className="h-4 w-4 shrink-0 text-brand-600" aria-hidden />
        <p className="text-sm font-extrabold text-ink-900">المساعد الدراسي</p>
        <span className="flex-1" />
        {pageEditable ? (
          <label className="flex items-center gap-1.5 text-xs font-bold text-ink-700">
            الصفحة
            <input
              type="number"
              min={1}
              {...(maxPage > 0 ? { max: maxPage } : {})}
              value={page}
              onChange={(event) => onPageChange?.(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
              className="ltr h-8 w-16 rounded-lg border border-ink-300 bg-white px-2 text-center text-sm"
              data-testid="study-page-input"
            />
            {maxPage > 0 ? <span className="ltr text-ink-500">/ {maxPage}</span> : null}
          </label>
        ) : (
          <p className="text-xs text-ink-600">
            الصفحة <span className="ltr font-extrabold text-ink-900" data-testid="study-page">{page}</span>
          </p>
        )}
        {messages.length > 0 ? (
          <button type="button" onClick={clear} disabled={working} aria-label="مسح المحادثة" title="مسح المحادثة" className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:opacity-40" data-testid="study-clear">
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>

      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:min-h-[450px]" aria-live="polite" aria-busy={working} data-testid="study-output">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[10rem] flex-col items-center justify-center gap-3 px-4 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
              <Sparkles className="h-6 w-6" aria-hidden />
            </span>
            <p className="max-w-xs text-sm leading-7 text-ink-700">اطلب شرح الصفحة أو تلخيصها أو أسئلة متوقعة عليها، أو اكتب سؤالك. تُبنى الإجابة من الصفحات المتاحة لك فقط.</p>
          </div>
        ) : (
          <ol className="space-y-5">
            {messages.map((message) => {
              const badge = badgeOf(message.meta);
              const waiting = message.status === "streaming" && !message.text;
              return (
                <li key={message.id} className="space-y-2" data-testid="study-message">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex max-w-full items-center rounded-2xl bg-brand-700 px-3 py-1.5 text-sm font-bold leading-6 text-white">
                      <span className="break-words">{message.question ?? KIND_LABEL[message.kind]}</span>
                    </span>
                    <span className="ltr text-xs text-ink-500">ص {message.page}</span>
                  </p>
                  <div className="rounded-2xl rounded-ss-sm border border-ink-200 bg-ink-50 p-3.5">
                    {waiting ? (
                      <p className="flex items-center gap-2 text-sm text-ink-700" role="status">
                        <Spinner className="h-4 w-4" /> جارٍ التحضير…
                      </p>
                    ) : null}
                    {message.text ? (
                      <div data-testid="study-answer">
                        <LiteText text={message.text} />
                        {message.status === "streaming" ? <span className="ms-1 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-brand-600 align-middle" aria-hidden /> : null}
                      </div>
                    ) : null}
                    {message.status === "stopped" ? <p className="mt-2 text-xs font-bold text-ink-500">أُوقفت الإجابة.</p> : null}
                    {message.meta?.warnings.map((warning) => (
                      <p key={warning} className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs leading-5 text-amber-950" data-testid="study-warning">
                        {warning}
                      </p>
                    ))}
                    {message.error ? (
                      <p className="mt-2 rounded-lg bg-red-700 p-2.5 text-sm font-bold text-white" role="alert" data-testid="study-error">
                        {message.error}
                      </p>
                    ) : null}
                    {badge || (message.meta && message.meta.pages.length > 0) ? (
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-500">
                        {badge ? (
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${badge.tone}`} data-testid="study-badge">
                            {badge.label}
                          </span>
                        ) : null}
                        {message.meta && message.meta.pages.length > 0 ? <span>المصدر: صفحات {message.meta.pages.join("، ")}</span> : null}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="space-y-2 border-t border-ink-200 bg-white px-3 pb-3 pt-2.5">
        {notice ? (
          <p className="rounded-lg bg-amber-100 px-2.5 py-1.5 text-xs font-bold text-amber-950" role="status">
            {notice}
          </p>
        ) : null}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2" role="group" aria-label="اختصارات سريعة">
          {shortcuts.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.kind}
                type="button"
                onClick={() => void run(item.kind)}
                disabled={working}
                data-testid={item.testId}
                className="inline-flex h-10 min-w-0 items-center justify-center gap-1 rounded-full border border-brand-200 bg-brand-50 px-1.5 text-xs font-bold sm:gap-1.5 sm:px-3 sm:text-sm text-brand-900 transition hover:bg-brand-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submitQuestion();
          }}
        >
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value.slice(0, 400))}
            placeholder="اسأل عن هذه الصفحة…"
            aria-label="سؤالك للمساعد الدراسي"
            maxLength={400}
            disabled={working}
            enterKeyHint="send"
            className="h-11 min-w-0 flex-1 rounded-xl border border-ink-300 bg-white px-3 text-[15px] placeholder:text-ink-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:opacity-60"
            data-testid="study-ask-input"
          />
          {working ? (
            <button type="button" onClick={stop} aria-label="إيقاف الإجابة" title="إيقاف" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ink-800 text-white hover:bg-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" data-testid="study-stop">
              <Square className="h-4 w-4" aria-hidden />
            </button>
          ) : (
            <button type="submit" disabled={question.trim().length < 2} aria-label="إرسال السؤال" className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white transition hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-50" data-testid="study-ask-send">
              <Send className="h-4 w-4 rtl:-scale-x-100" aria-hidden />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
