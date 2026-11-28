"use client";

/**
 * المساعد الدراسي داخل عارض المحاضرة: شرح الصفحة الحالية، تلخيصها، أسئلة تدريبية عليها، أو سؤال حر.
 * الإجابة تُبَثّ من الخادم (SSE) وتظهر فور وصولها كلمةً كلمة؛ تُجمَّع الأجزاء وتُرسَم مرة لكل إطار (requestAnimationFrame)
 * فلا يُعاد رسم الواجهة مع كل جزء. شرح/تلخيص/أسئلة تُحفظ أيضاً في ذاكرة الصفحة (لكل محاضرة + صفحة + نوع) فتظهر فوراً
 * عند إعادة طلب الصفحة نفسها بلا أي استدعاء، ويُلغى الطلب الجاري عند تغيير الصفحة أو إغلاق العارض.
 * أثناء كويز جارٍ يُعطَّل المساعد (نزاهة الاختبار) كما يُخفى زر Gemini.
 */

import { BookOpenCheck, FileQuestion, ListChecks, Send, Sparkles, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useSession } from "@/components/session/SessionProvider";
import { Button, Spinner } from "@/components/ui";
import { isExamActive, subscribeExam } from "@/lib/examGuard";
import { streamStudy, type StudyKindClient, type StudyMeta } from "@/lib/studyStream";

const KIND_LABEL: Record<StudyKindClient, string> = {
  explain: "شرح الصفحة",
  summarize: "ملخص الصفحة",
  questions: "أسئلة تدريبية",
  ask: "إجابة سؤالك",
};

const CLIENT_CACHE_TTL_MS = 30 * 60_000;
const CLIENT_CACHE_MAX = 60;

interface CachedAnswer {
  text: string;
  meta: StudyMeta | null;
  at: number;
}

/** ذاكرة الصفحة على جهة المتصفح (تعيش ما دامت الصفحة مفتوحة). */
const answerCache = new Map<string, CachedAnswer>();

function cacheGet(key: string): CachedAnswer | null {
  const hit = answerCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CLIENT_CACHE_TTL_MS) {
    answerCache.delete(key);
    return null;
  }
  return hit;
}

function cachePut(key: string, value: CachedAnswer): void {
  answerCache.delete(key);
  answerCache.set(key, value);
  while (answerCache.size > CLIENT_CACHE_MAX) {
    const oldest = answerCache.keys().next();
    if (oldest.done) break;
    answerCache.delete(oldest.value);
  }
}

/** عرض نص خفيف: قوائم «-» وأرقام و**خط عريض**، بلا HTML خام. */
function LiteText({ text }: { text: string }) {
  const lines = useMemo(() => text.replace(/\r/g, "").split("\n"), [text]);
  return (
    <div className="space-y-1.5 text-sm leading-7 text-ink-800">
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
            <p key={index} className="flex gap-2 ps-1">
              <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
              <span className="min-w-0 break-words">{parts}</span>
            </p>
          );
        }
        if (numbered) {
          return (
            <p key={index} className="flex gap-2 ps-1">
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

export default function StudyAssistant({ lectureId, page, maxPage, pageEditable = false, onPageChange }: StudyAssistantProps) {
  const { apiFetch } = useSession();
  const examActive = useSyncExternalStore(subscribeExam, isExamActive, () => false);
  const [kind, setKind] = useState<StudyKindClient | null>(null);
  const [shownPage, setShownPage] = useState(page);
  const [text, setText] = useState("");
  const [meta, setMeta] = useState<StudyMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const pendingRef = useRef("");
  const frameRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    frameRef.current = null;
    const chunk = pendingRef.current;
    if (!chunk) return;
    pendingRef.current = "";
    setText((current) => current + chunk);
  }, []);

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

  /* تغيير الصفحة أو المحاضرة يلغي الطلب الجاري ويصفّر العرض؛ الإغلاق يلغيه كذلك. */
  useEffect(() => {
    cancel();
    setBusy(false);
    setStreaming(false);
    setKind(null);
    setText("");
    setMeta(null);
    setError(null);
    setShownPage(page);
  }, [lectureId, page, cancel]);
  useEffect(() => cancel, [cancel]);

  const run = useCallback(
    async (next: StudyKindClient, asked?: string) => {
      if (page < 1 || (maxPage > 0 && page > maxPage)) {
        setError("اختر رقم صفحة صحيحاً أولاً.");
        return;
      }
      cancel();
      setKind(next);
      setShownPage(page);
      setError(null);
      setMeta(null);
      setText("");
      const cacheKey = next === "ask" ? null : `${lectureId}|${page}|${next}`;
      const hit = cacheKey ? cacheGet(cacheKey) : null;
      if (hit) {
        setText(hit.text);
        setMeta(hit.meta ? { ...hit.meta, source: "cache", cached: true } : null);
        setBusy(false);
        setStreaming(false);
        return;
      }
      const controller = new AbortController();
      controllerRef.current = controller;
      setBusy(true);
      setStreaming(true);
      let collected = "";
      let lastMeta: StudyMeta | null = null;
      let failed = false;
      try {
        await streamStudy(
          apiFetch,
          { lectureId, page, kind: next, ...(asked ? { question: asked } : {}) },
          {
            onMeta: (value) => {
              lastMeta = value;
              setMeta(value);
            },
            onDelta: (chunk) => {
              collected += chunk;
              setBusy(false);
              queueDelta(chunk);
            },
            onDone: () => undefined,
            onError: (message) => {
              failed = true;
              setError(message);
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
        if (rest) setText((current) => current + rest);
        const metaFinal = lastMeta as StudyMeta | null;
        if (cacheKey && !failed && metaFinal?.source !== "local" && collected.trim().length >= 20) cachePut(cacheKey, { text: collected, meta: metaFinal, at: Date.now() });
      } catch (reason) {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "تعذّر الاتصال بالمساعد الدراسي");
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          setBusy(false);
          setStreaming(false);
        }
      }
    },
    [apiFetch, cancel, lectureId, maxPage, page, queueDelta],
  );

  const stop = (): void => {
    cancel();
    setBusy(false);
    setStreaming(false);
  };

  const submitQuestion = (): void => {
    const value = question.trim();
    if (value.length < 2) return;
    void run("ask", value);
  };

  const badge = meta ? (meta.source === "cache" || meta.cached ? "فوري من الذاكرة" : meta.source === "local" ? "المحرك المحلي" : "الذكاء الاصطناعي") : null;
  const working = busy || streaming;

  if (examActive) {
    return (
      <p className="m-3 rounded-lg border border-amber-300 bg-amber-100 p-3 text-xs font-bold text-amber-950" role="status" data-testid="study-locked">
        المساعد الدراسي متوقف أثناء الكويز المباشر.
      </p>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="study-panel">
      <div className="space-y-2 border-b border-ink-200 p-3">
        <p className="flex items-center gap-1.5 text-sm font-extrabold text-ink-900">
          <Sparkles className="h-4 w-4 text-brand-600" aria-hidden /> المساعد الدراسي
        </p>
        {pageEditable ? (
          <label className="flex items-center gap-2 text-xs font-bold text-ink-700">
            رقم الصفحة
            <input
              type="number"
              min={1}
              {...(maxPage > 0 ? { max: maxPage } : {})}
              value={page}
              onChange={(event) => onPageChange?.(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
              className="ltr w-20 rounded-lg border border-ink-300 bg-white px-2 py-1 text-center text-sm"
              data-testid="study-page-input"
            />
            {maxPage > 0 ? <span className="ltr text-ink-500">/ {maxPage}</span> : null}
          </label>
        ) : (
          <p className="text-xs text-ink-600">
            الصفحة الحالية: <span className="ltr font-extrabold text-ink-900" data-testid="study-page">{page}</span>
          </p>
        )}
        <div className="grid grid-cols-3 gap-1.5">
          <Button small tone={kind === "explain" ? "primary" : "secondary"} onClick={() => void run("explain")} disabled={working} data-testid="study-explain">
            <BookOpenCheck className="h-3.5 w-3.5" aria-hidden /> اشرح
          </Button>
          <Button small tone={kind === "summarize" ? "primary" : "secondary"} onClick={() => void run("summarize")} disabled={working} data-testid="study-summarize">
            <ListChecks className="h-3.5 w-3.5" aria-hidden /> لخّص
          </Button>
          <Button small tone={kind === "questions" ? "primary" : "secondary"} onClick={() => void run("questions")} disabled={working} data-testid="study-questions">
            <FileQuestion className="h-3.5 w-3.5" aria-hidden /> أسئلة
          </Button>
        </div>
        <form
          className="flex items-center gap-1.5"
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
            className="min-w-0 flex-1 rounded-lg border border-ink-300 bg-white px-2.5 py-1.5 text-sm placeholder:text-ink-500 disabled:opacity-60"
            data-testid="study-ask-input"
          />
          <Button small tone="primary" type="submit" disabled={working || question.trim().length < 2} aria-label="إرسال السؤال" data-testid="study-ask-send">
            <Send className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden />
          </Button>
        </form>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3" aria-live="polite" aria-busy={working} data-testid="study-output">
        {!kind ? (
          <p className="text-xs leading-6 text-ink-600">اختر «اشرح» أو «لخّص» أو «أسئلة» للصفحة الحالية، أو اكتب سؤالك. تُبنى الإجابة من الصفحات المتاحة لك فقط.</p>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-extrabold text-ink-900">
                {KIND_LABEL[kind]} <span className="ltr text-ink-500">· ص {shownPage}</span>
              </p>
              {badge ? (
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${meta?.source === "cache" ? "bg-emerald-100 text-emerald-900" : meta?.source === "local" ? "bg-amber-100 text-amber-900" : "bg-brand-100 text-brand-900"}`} data-testid="study-badge">
                  {badge}
                </span>
              ) : null}
              {working ? (
                <Button small onClick={stop} aria-label="إيقاف الإجابة" data-testid="study-stop">
                  <Square className="h-3 w-3" aria-hidden /> إيقاف
                </Button>
              ) : null}
            </div>
            {busy && !text ? (
              <p className="flex items-center gap-2 text-xs text-ink-600" role="status">
                <Spinner className="h-3.5 w-3.5" /> جارٍ التحضير…
              </p>
            ) : null}
            {text ? (
              <div data-testid="study-answer">
                <LiteText text={text} />
                {streaming ? <span className="ms-1 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-brand-600 align-middle" aria-hidden /> : null}
              </div>
            ) : null}
            {meta?.warnings.map((warning) => (
              <p key={warning} className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] leading-5 text-amber-950" data-testid="study-warning">
                {warning}
              </p>
            ))}
            {meta && meta.pages.length > 0 ? <p className="text-[10px] text-ink-500">المصدر: صفحات {meta.pages.join("، ")} من هذه المحاضرة.</p> : null}
            {error ? (
              <p className="rounded-lg bg-red-700 p-2 text-xs font-bold text-white" role="alert" data-testid="study-error">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
