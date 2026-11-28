"use client";

/**
 * جلسة «مرشد» (التلميذ الافتراضي) بوضع التركيز بملء الشاشة: بمجرد اختيار الطالب مفهوماً تتحوّل الجلسة كلها (بطاقة البدء ثم المحادثة)
 * إلى واجهة تغطي الشاشة (FocusShell) فتختفي بطاقات المفاهيم والشريط العام والويدجات مؤقتاً.
 * - شريط علوي واحد (h-12): «رجوع للمفاهيم» + اسم المفهوم + شارة التقدّم (نضغطها لإظهار تفاصيل التقدّم على الشاشات الصغيرة).
 * - حالة المحادثة محفوظة على الخادم (الرجوع ثم الدخول يستأنف الجلسة نفسها) ومسودة الكتابة تُحفظ في الذاكرة لكل مفهوم.
 * - قائمة الرسائل تتمرر تلقائياً لأسفل مع كل رسالة جديدة ما لم يكن الطالب يقرأ رسالة أقدم؛ شريط الكتابة مثبّت أسفل الشاشة.
 * - رد مرشد يُبَثّ فوراً (SSE) كلمةً كلمة بعد ثوانٍ قليلة من الإرسال؛ شرح الطالب يظهر لحظة الإرسال، والتقييم والإتقان يصلان في حدث done،
 *   والحفظ في القاعدة يجري في الخلفية على الخادم. التسخين الصامت (/api/health/warm) عند فتح المفهوم والتركيز على صندوق الكتابة.
 * - من 1024px تظهر لوحة التقدّم (الإتقان، المراحل، النقاط، التأريض، تحليل آخر شرح) بجانب المحادثة، وتحتها المحادثة بعرض مريح (max-w-3xl).
 */

import { CheckCircle2, ChevronLeft, CircleDashed, CircleX, Lightbulb, LogOut, PlayCircle, ShieldCheck, Target, User, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import BotAvatar from "@/components/BotAvatar";
import { ChatComposer, ChatText } from "@/components/ChatParts";
import FocusShell from "@/components/FocusShell";
import RagEvidence from "@/components/RagEvidence";
import RubricBars from "@/components/RubricBars";
import { readResult, useSession } from "@/components/session/SessionProvider";
import DiagnosisCard from "@/components/student/DiagnosisCard";
import { EngineBadge, MasteryBar, PageChips, Panel, StatusChip, postJson } from "@/components/student/parts";
import { Button, Spinner, useToast } from "@/components/ui";
import { BLOOM_LABELS, QUESTION_KIND_LABELS } from "@/lib/labels";
import { NourStreamError, streamNourTurn } from "@/lib/nourStreamClient";
import { warmServer } from "@/lib/warm";
import { MAX_STUDENT_CHARS } from "@/lib/limits";
import type { NourDonePayload } from "@/lib/nourStream";
import type { AnswerEvaluation } from "@/types/edumaster";
import type { ConceptCard, LectureCard, SessionView } from "@/types/student";

interface Props {
  studentId: string;
  concept: ConceptCard;
  lecture: LectureCard;
  onChanged: () => void;
  onOpenPlan: (planId: string) => void;
  /** «رجوع للمفاهيم»: يخرج من وضع التركيز إلى قائمة المفاهيم. */
  onBack: () => void;
}

const OUTCOME_TEXT: Record<string, string> = {
  mastered: "أتقنت المفهوم",
  partial: "فهم جزئي",
  gap: "ظهرت فجوة",
  surrendered: "أنهيت الجلسة مبكراً",
};

/** مسودات الكتابة لكل (طالب، مفهوم) — تبقى عند الرجوع للمفاهيم ثم العودة. */
const DRAFTS = new Map<string, string>();

export default function NourSessionPanel({ studentId, concept, lecture, onChanged, onOpenPlan, onBack }: Props) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const draftKey = `${studentId}:${concept.id}`;
  const [view, setView] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"start" | "answer" | "hint" | "end" | null>(null);
  const [text, setText] = useState(() => DRAFTS.get(draftKey) ?? "");
  const [evaluation, setEvaluation] = useState<AnswerEvaluation | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progressOpen, setProgressOpen] = useState(false);
  /** دور قيد البث: شرح الطالب (يظهر فوراً) + نص مرشد المتراكم (يظهر كلمةً كلمة) + وضع الخادم (stream/wait). */
  const [pending, setPending] = useState<{ student: string; nour: string; mode: "stream" | "wait" | null } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const deltaRef = useRef("");
  const frameRef = useRef<number | null>(null);
  /* نبقي آخر apiFetch في مرجع كي لا تُعاد تهيئة الجلسة (فتختفي المحادثة) عند تغيّر إعدادات الذكاء فقط. */
  const apiRef = useRef(apiFetch);
  apiRef.current = apiFetch;
  /** هل المستخدم قرب أسفل المحادثة؟ نمرّر للأسفل تلقائياً فقط حينها حتى لا نقاطعه وهو يقرأ رسالة أقدم. */
  const stickRef = useRef(true);

  const updateText = useCallback(
    (value: string): void => {
      setText(value);
      if (value) DRAFTS.set(draftKey, value);
      else DRAFTS.delete(draftKey);
    },
    [draftKey],
  );

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiRef.current(`/api/student/session?studentId=${encodeURIComponent(studentId)}&conceptId=${encodeURIComponent(concept.id)}`);
      const result = await readResult<{ view: SessionView | null }>(response);
      if (!result.ok) throw new Error(result.error ?? "تعذّر تحميل الجلسة");
      setView(result.data?.view ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الجلسة");
    } finally {
      setLoading(false);
    }
  }, [studentId, concept.id]);

  useEffect(() => {
    setView(null);
    setEvaluation(null);
    setText(DRAFTS.get(draftKey) ?? "");
    setConfirmEnd(false);
    setProgressOpen(false);
    void load();
  }, [load, draftKey]);

  /* اختيار المفهوم = تسخين صامت لـ Vercel وNeon قبل أن يضغط الطالب «إرسال»؛ وإغلاق الشاشة يوقف قراءة البث فقط (الدور يُحفَظ في الخادم). */
  useEffect(() => {
    warmServer();
    return () => {
      abortRef.current?.abort();
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const messageCount = view?.session.messages.length ?? 0;
  const pendingLength = pending ? pending.nour.length + 1 : 0;
  useEffect(() => {
    const list = listRef.current;
    if (!list || !stickRef.current) return;
    /* بعد رسم الرسالة الجديدة (إطار واحد) لضمان قياس الارتفاع الصحيح. */
    const frame = window.requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messageCount, busy, loading, evaluation, pendingLength]);

  async function call<T extends { view: SessionView }>(action: "start" | "answer" | "hint" | "end", body: Record<string, unknown>): Promise<T | null> {
    setBusy(action);
    setError(null);
    try {
      stickRef.current = true;
      const response = await postJson(apiRef.current, "/api/student/session", { action, studentId, ...body });
      const result = await readResult<T>(response);
      if (!result.ok || !result.data) {
        const message = result.error ?? "تعذّر تنفيذ الإجراء";
        setError(message);
        toast.error(message);
        const planId = (result.data as { details?: { planId?: string } } | null)?.details?.planId;
        if (planId && concept.openPlanId === null) onOpenPlan(planId);
        return null;
      }
      setView(result.data.view);
      onChanged();
      return result.data;
    } finally {
      setBusy(null);
    }
  }

  async function start(): Promise<void> {
    await call("start", { conceptId: concept.id });
  }

  /** يجمّع أجزاء البث ويرسمها مرة لكل إطار (requestAnimationFrame) فلا يُعاد الرسم لكل حرف. */
  function queueDelta(chunk: string): void {
    deltaRef.current += chunk;
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const piece = deltaRef.current;
      deltaRef.current = "";
      if (piece) setPending((current) => (current ? { ...current, nour: current.nour + piece } : current));
    });
  }

  function dropDeltaQueue(): void {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    deltaRef.current = "";
  }

  /** بعد فشل البث: يعيد قراءة الجلسة (الخادم ينتظر أي حفظ معلّق) ويعيد عدد الرسائل المحفوظة. */
  async function resync(): Promise<number | null> {
    try {
      const response = await apiRef.current(`/api/student/session?studentId=${encodeURIComponent(studentId)}&conceptId=${encodeURIComponent(concept.id)}`);
      const result = await readResult<{ view: SessionView | null }>(response);
      if (!result.ok || !result.data?.view) return null;
      setView(result.data.view);
      return result.data.view.session.messages.length;
    } catch {
      return null;
    }
  }

  async function send(): Promise<void> {
    if (!view || busy !== null || text.trim().length === 0) return;
    const message = text;
    const sessionId = view.session.id;
    const before = view.session.messages.length;
    const controller = new AbortController();
    abortRef.current = controller;
    stickRef.current = true;
    setBusy("answer");
    setError(null);
    setPending({ student: message.trim(), nour: "", mode: null });
    updateText("");
    let done: NourDonePayload | null = null;
    let failure: string | null = null;
    let planId: string | undefined;
    try {
      await streamNourTurn(
        apiRef.current,
        { studentId, sessionId, text: message },
        {
          onMeta: (meta) => setPending((current) => (current ? { ...current, mode: meta.mode } : current)),
          onDelta: queueDelta,
          onDone: (payload) => {
            done = payload;
          },
          onError: (reason) => {
            failure = reason;
          },
        },
        controller.signal,
      );
    } catch (reason) {
      if (controller.signal.aborted) return;
      failure = reason instanceof Error ? reason.message : "تعذّر إرسال شرحك";
      if (reason instanceof NourStreamError) planId = (reason.details as { planId?: string } | undefined)?.planId;
    } finally {
      dropDeltaQueue();
      if (abortRef.current === controller) abortRef.current = null;
    }

    const finished = done as NourDonePayload | null;
    if (finished) {
      setView(finished.view);
      setEvaluation(finished.evaluation);
      setPending(null);
      setBusy(null);
      onChanged();
      if (finished.ended) toast.info("انتهت الجلسة وظهرت نتيجتك");
      return;
    }

    /* فشل البث: قد يكون الدور حُفظ فعلاً (انقطاع بعد القبول) فنعيد قراءة الجلسة قبل أن نعيد المسودة. */
    const saved = await resync();
    setPending(null);
    setBusy(null);
    if (saved === null || saved <= before) setText((current) => (current.length === 0 ? message : current));
    if (saved === null || saved <= before) DRAFTS.set(draftKey, message);
    else onChanged();
    const reason = failure ?? "تعذّر إرسال شرحك";
    setError(reason);
    toast.error(reason);
    if (planId && concept.openPlanId === null) onOpenPlan(planId);
  }

  async function hint(): Promise<void> {
    if (!view) return;
    await call("hint", { sessionId: view.session.id });
  }

  async function end(): Promise<void> {
    if (!view) return;
    setConfirmEnd(false);
    await call("end", { sessionId: view.session.id });
  }

  /* ───── شارة الشريط العلوي ───── */
  const badge = !view ? (
    concept.mastery ? (
      <StatusChip status={concept.mastery.status} score={concept.mastery.score} />
    ) : (
      <span className="chip shrink-0 bg-ink-600 text-white">لم يُقَس بعد</span>
    )
  ) : (
    <button
      type="button"
      onClick={() => setProgressOpen((value) => !value)}
      aria-expanded={progressOpen}
      aria-controls="progress-panel"
      className="chip shrink-0 bg-brand-100 text-brand-900 ring-1 ring-brand-300 transition hover:bg-brand-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      data-testid="progress-toggle"
    >
      {view.active && view.stages[view.stageIndex] ? `المرحلة ${view.stageIndex + 1}/${view.stages.length}` : (OUTCOME_TEXT[view.outcome] ?? "انتهت")}
      <span className="ltr font-extrabold">{view.mastery.current}%</span>
    </button>
  );

  const shell = (children: ReactNode) => (
    <FocusShell title={concept.title} badge={badge} onBack={onBack} backLabel="رجوع للمفاهيم">
      {children}
    </FocusShell>
  );

  if (loading) {
    return shell(
      <p className="flex flex-1 items-center justify-center gap-2 text-ink-500" role="status">
        <Spinner /> جارٍ تحميل الجلسة…
      </p>,
    );
  }

  /* ───── قبل البدء ───── */
  if (!view) {
    return shell(
      <>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5">
          <section className="mx-auto w-full max-w-3xl" aria-labelledby="nour-start-title" data-testid="session-start">
            <div className="flex items-start gap-3">
              <BotAvatar className="h-14 w-14" />
              <div className="min-w-0">
                <h2 id="nour-start-title" className="text-xl font-extrabold text-ink-900">
                  علّم مرشد: {concept.title}
                </h2>
                <p className="mt-1 text-[15px] leading-relaxed text-ink-600">
                  مرشد تلميذ فضولي لا يعرف هذا المفهوم. اشرح له بكلماتك، وسيسألك أسئلة استقصائية، ويقيس المحرك الدلالي فهمك مقابل نص المحاضرة المعتمد فقط.
                </p>
              </div>
            </div>

            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-xl bg-ink-50 p-3">
                <dt className="mb-1 flex items-center gap-1.5 text-xs font-bold text-ink-500">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                  النطاق المعتمد من المدرس
                </dt>
                <dd className="space-y-1">
                  <p className="text-ink-800">
                    «{lecture.title}» — الصفحات <span className="ltr font-bold">{lecture.approvedPageRange.from}–{lecture.approvedPageRange.to}</span>
                  </p>
                  <PageChips pages={concept.pages} />
                </dd>
              </div>
              <div className="rounded-xl bg-ink-50 p-3">
                <dt className="mb-1 text-xs font-bold text-ink-500">مراحل الحوار (أسئلة المدرس المعتمدة)</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {concept.questionKinds.map((kind) => (
                    <span key={kind} className="chip bg-white text-ink-700">
                      {QUESTION_KIND_LABELS[kind]}
                    </span>
                  ))}
                </dd>
              </div>
            </dl>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-600">
              <span className="chip bg-brand-700 text-white">{BLOOM_LABELS[concept.bloomLevel]}</span>
              {concept.cloCodes.map((code) => (
                <span key={code} className="chip bg-white text-ink-700 ring-1 ring-ink-200">
                  {code}
                </span>
              ))}
            </div>

            {error ? (
              <p className="mt-3 rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        </div>
        <div className="shrink-0 border-t border-ink-200 bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
          <div className="mx-auto flex w-full max-w-3xl justify-end">
            <Button tone="primary" busy={busy === "start"} onClick={() => void start()} className="min-h-[48px] w-full text-base sm:w-auto sm:px-8" data-testid="start-session">
              <PlayCircle className="h-5 w-5" aria-hidden />
              ابدأ تعليم مرشد
            </Button>
          </div>
        </div>
      </>,
    );
  }

  /* ───── الجلسة ───── */
  const active = view.active;
  const ended = !active;
  const currentStage = view.stages[view.stageIndex];
  const remainingChars = MAX_STUDENT_CHARS - text.length;

  const quick = active ? (
    <div className="flex items-center gap-2 overflow-x-auto" role="group" aria-label="مساعدة سريعة">
      <Button small onClick={() => void hint()} busy={busy === "hint"} disabled={view.limits.hintsLeft === 0 || busy !== null} className="min-h-[40px] shrink-0 rounded-full px-4 text-sm" data-testid="hint-btn">
        <Lightbulb className="h-4 w-4" aria-hidden />
        تلميح ({view.limits.hintsLeft})
      </Button>
      {confirmEnd ? (
        <>
          <Button small tone="danger" busy={busy === "end"} onClick={() => void end()} className="min-h-[40px] shrink-0 rounded-full px-4 text-sm" data-testid="confirm-end">
            تأكيد الإنهاء والتشخيص
          </Button>
          <Button small tone="ghost" onClick={() => setConfirmEnd(false)} className="min-h-[40px] shrink-0 rounded-full px-4 text-sm">
            تراجع
          </Button>
        </>
      ) : (
        <Button small tone="ghost" onClick={() => setConfirmEnd(true)} className="min-h-[40px] shrink-0 rounded-full px-4 text-sm" data-testid="end-btn">
          <LogOut className="h-4 w-4" aria-hidden />
          أنهِ وشخّص
        </Button>
      )}
    </div>
  ) : undefined;

  const progress = (
    <aside
      id="progress-panel"
      className={
        progressOpen
          ? "absolute inset-0 z-10 space-y-4 overflow-y-auto overscroll-contain bg-white p-4 lg:static lg:inset-auto lg:z-auto lg:w-80 lg:shrink-0 lg:border-s lg:border-ink-200 lg:bg-ink-50/50"
          : "hidden space-y-4 lg:block lg:w-80 lg:shrink-0 lg:overflow-y-auto lg:overscroll-contain lg:border-s lg:border-ink-200 lg:bg-ink-50/50 lg:p-4"
      }
      aria-label="تقدّمك في الجلسة"
      data-testid="progress-panel"
    >
      <button
        type="button"
        onClick={() => setProgressOpen(false)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-3 text-sm font-bold text-ink-800 lg:hidden"
        data-testid="progress-close"
      >
        <X className="h-4 w-4" aria-hidden />
        العودة للمحادثة
      </button>

      <Panel title="إتقانك المباشر في الجلسة" icon={<Target className="h-4 w-4 text-brand-600" aria-hidden />}>
        <div data-testid="live-mastery">
          <MasteryBar value={view.mastery.current} previous={view.mastery.previous} target={view.mastery.target} label="متوسط أبعاد هذه الجلسة" height="h-4" />
          <p className="mt-2 text-[11px] leading-5 text-ink-500">
            الخط الأسود = حد الإتقان ({view.mastery.target}%){view.mastery.previous !== null ? <> • الخط الأزرق = إتقانك قبل الجلسة ({view.mastery.previous}%)</> : null}
          </p>
        </div>
        <ol className="mt-3 space-y-2">
          {view.stages.map((stage, index) => (
            <li
              key={stage.questionId}
              className={`flex items-center gap-2 rounded-lg border p-2 text-sm ${stage.active ? "border-brand-600 bg-brand-100" : "border-ink-200 bg-white"}`}
              aria-current={stage.active ? "step" : undefined}
            >
              {stage.done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-label="مكتملة" />
              ) : stage.active ? (
                <ChevronLeft className="h-4 w-4 shrink-0 text-brand-600" aria-label="الحالية" />
              ) : (
                <CircleDashed className="h-4 w-4 shrink-0 text-ink-300" aria-label="قادمة" />
              )}
              <span className="flex-1 font-semibold text-ink-800">
                {index + 1}. {QUESTION_KIND_LABELS[stage.kind]}
              </span>
              <span className="text-[11px] text-ink-500">
                جولة {stage.rounds}/{stage.maxRounds}
              </span>
              <span className="ltr w-10 text-end text-xs font-bold text-ink-700">{stage.score === null ? "—" : `${stage.score}%`}</span>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title="النقاط الرئيسة للمفهوم" icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />}>
        <ul className="space-y-1.5">
          {view.keyPoints.map((point) => (
            <li key={point.id} className="flex items-start gap-2 text-sm">
              {point.status === "matched" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="مغطّاة" />
              ) : point.status === "missing" ? (
                <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-label="ناقصة" />
              ) : (
                <CircleDashed className="mt-0.5 h-4 w-4 shrink-0 text-ink-300" aria-label="لم تُقيَّم بعد" />
              )}
              <span className={point.status === "missing" ? "text-ink-900" : "text-ink-700"}>
                {point.label} <span className="ltr text-[11px] text-ink-400">ص. {point.page}</span>
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="مرشد يستند إلى الصفحات المعتمدة فقط" icon={<ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden />}>
        <div data-testid="grounding">
          <p className="mb-1.5 text-sm text-ink-700">
            «{view.grounding.lectureTitle}»
            {view.grounding.approvedRange ? (
              <>
                {" "}
                — نطاق المدرس <span className="ltr font-bold">{view.grounding.approvedRange.from}–{view.grounding.approvedRange.to}</span>
              </>
            ) : null}
          </p>
          <PageChips pages={view.grounding.pages} />
          <p className="mt-2 text-[11px] leading-5 text-ink-500">لا يُسأل الحوار ولا يُقيَّم شرحك بنص خارج هذه الصفحات.</p>
        </div>
      </Panel>

      {evaluation ? (
        <Panel title="تحليل آخر شرح" className="border-brand-200">
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="chip bg-ink-800 text-white">
              الدرجة <span className="ltr">{evaluation.score}</span>
            </span>
            <EngineBadge engine={evaluation.engine} provider={evaluation.provider} />
            <span className={`chip ${evaluation.hasExample ? "bg-emerald-700 text-white" : "bg-ink-600 text-white"}`}>{evaluation.hasExample ? "فيه مثال" : "بلا مثال"}</span>
            <span className={`chip ${evaluation.hasReasoning ? "bg-emerald-700 text-white" : "bg-ink-600 text-white"}`}>{evaluation.hasReasoning ? "فيه تعليل" : "بلا تعليل"}</span>
          </div>
          <p className="rounded-lg bg-ink-50 p-2.5 text-sm leading-7 text-ink-800">{evaluation.feedback}</p>
          {evaluation.rubric ? <RubricBars rubric={evaluation.rubric} /> : null}
          {evaluation.citations && evaluation.citations.length > 0 ? (
            <RagEvidence className="mt-2" citations={evaluation.citations} rag={evaluation.rag} title="أدلة RAG لهذا التقييم" />
          ) : null}
          {evaluation.warnings.length > 0 ? (
            <ul className="mt-2 list-disc ps-5 text-xs text-amber-700">
              {evaluation.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}
    </aside>
  );

  return shell(
    <div className="relative flex min-h-0 flex-1" data-testid="session-active">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={`محادثة مرشد — ${view.concept.title}`} data-testid="chat-box">
        <div
          ref={listRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
          aria-live="polite"
          data-testid="messages"
        >
          <div className="mx-auto w-full max-w-3xl">
            <p className="mb-3 text-center text-xs text-ink-500" data-testid="stage-line">
              {currentStage && active ? `المرحلة ${view.stageIndex + 1}/${view.stages.length}: ${QUESTION_KIND_LABELS[currentStage.kind]}` : OUTCOME_TEXT[view.outcome]}
            </p>
            <ol className="space-y-3.5">
              {view.session.messages.map((message) => (
                <li key={message.id} className={`flex gap-2 ${message.from === "student" ? "flex-row-reverse" : ""}`}>
                  {message.from === "nour" ? (
                    <BotAvatar className="mt-0.5 h-8 w-8 shrink-0" />
                  ) : (
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-200 text-ink-700" aria-hidden>
                      <User className="h-4 w-4" />
                    </span>
                  )}
                  <div className={`flex min-w-0 max-w-[92%] flex-col gap-1.5 sm:max-w-[85%] ${message.from === "student" ? "items-end" : ""}`}>
                    {message.from === "nour" ? (
                      <div className="rounded-2xl rounded-ss-sm border border-brand-200 bg-brand-50 px-4 py-3 shadow-sm" data-from="nour">
                        <ChatText text={message.text} />
                      </div>
                    ) : (
                      <div className="whitespace-pre-line break-words rounded-2xl rounded-se-sm bg-brand-800 px-4 py-3 text-[15px] font-medium leading-relaxed text-white shadow-sm" data-from="student">
                        {message.text}
                      </div>
                    )}
                    {message.from === "nour" && message.citations && message.citations.length > 0 ? (
                      <RagEvidence citations={message.citations} rag={message.rag} title="أدلة RAG من المحاضرة" />
                    ) : null}
                  </div>
                </li>
              ))}
              {pending ? (
                <>
                  <li className="flex flex-row-reverse gap-2" data-testid="pending-student">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-200 text-ink-700" aria-hidden>
                      <User className="h-4 w-4" />
                    </span>
                    <div className="flex min-w-0 max-w-[92%] flex-col items-end gap-1.5 sm:max-w-[85%]">
                      <div className="whitespace-pre-line break-words rounded-2xl rounded-se-sm bg-brand-800 px-4 py-3 text-[15px] font-medium leading-relaxed text-white shadow-sm" data-from="student">
                        {pending.student}
                      </div>
                    </div>
                  </li>
                  <li className="flex gap-2" data-testid="pending-nour" data-streaming="true">
                    <BotAvatar className="mt-0.5 h-8 w-8 shrink-0" mood={pending.nour ? "idle" : "thinking"} />
                    <div className="flex min-w-0 max-w-[92%] flex-col gap-1.5 sm:max-w-[85%]">
                      <div className="rounded-2xl rounded-ss-sm border border-brand-200 bg-brand-50 px-4 py-3 shadow-sm" data-from="nour" role="status">
                        {pending.nour ? (
                          <>
                            <ChatText text={pending.nour} />
                            <span className="ms-1 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-brand-600 align-middle" aria-hidden />
                          </>
                        ) : (
                          <span className="flex items-center gap-2 text-sm text-ink-600" data-testid="nour-typing">
                            <Spinner className="h-4 w-4" /> {pending.mode === "wait" ? "مرشد يراجع شرحك…" : "مرشد يكتب…"}
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                </>
              ) : null}
              {evaluation && active ? (
                <li className="lg:hidden" data-testid="inline-eval">
                  <button
                    type="button"
                    onClick={() => setProgressOpen(true)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-ink-200 bg-white px-3 text-start text-sm font-bold text-ink-800"
                  >
                    <span>
                      تحليل آخر شرح: الدرجة <span className="ltr">{evaluation.score}</span>
                    </span>
                    <span className="text-xs text-brand-700">التفاصيل</span>
                  </button>
                </li>
              ) : null}
            </ol>

            {ended ? (
              <div className="mt-5 space-y-4" data-testid="session-ended">
                <section className={`card p-4 ${view.outcome === "mastered" ? "border-s-4 border-s-emerald-700 bg-white" : "border-s-4 border-s-amber-700 bg-white"}`}>
                  <h3 className="text-lg font-extrabold text-ink-900">نتيجة الجلسة: {OUTCOME_TEXT[view.outcome]}</h3>
                  <div className="mt-2 max-w-md">
                    <MasteryBar value={view.mastery.current} previous={view.mastery.previous} target={view.mastery.target} label="إتقان الجلسة" />
                  </div>
                </section>
                {view.diagnosis ? <DiagnosisCard diagnosis={view.diagnosis} /> : null}
                {view.plan ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-900/50 bg-gradient-to-br from-brand-500 via-brand-700 to-brand-900 p-4 text-white shadow-lift">
                    <div>
                      <p className="font-extrabold text-white">جهّز لك مرشد مساراً علاجياً مخصصاً لـ«{view.plan.gapLabel}»</p>
                      <p className="text-sm text-white/90">
                        {view.plan.progress.total} خطوات قصيرة، ثم اختبار إعادة تحقق بأسئلة جديدة يقيس الأثر قبل/بعد.
                      </p>
                    </div>
                    <Button tone="primary" onClick={() => onOpenPlan(view.plan?.id ?? "")} className="min-h-[44px]" data-testid="open-plan">
                      ابدأ المسار العلاجي
                    </Button>
                  </div>
                ) : null}
                <div className="flex flex-wrap justify-end gap-2 pb-2">
                  <Button
                    className="min-h-[44px]"
                    onClick={() => {
                      setView(null);
                      setEvaluation(null);
                      void load();
                    }}
                  >
                    عودة إلى المفهوم
                  </Button>
                  <Button tone="primary" className="min-h-[44px]" onClick={onBack} data-testid="back-to-concepts">
                    رجوع للمفاهيم
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {active ? (
          <ChatComposer
            value={text}
            onChange={updateText}
            onSend={() => void send()}
            placeholder="اشرح لمرشد كأنك تعلّم تلميذاً لا يعرف الفكرة… أعطِ مثالاً وسبباً حيث يلزم."
            ariaLabel="شرحك لمرشد"
            maxLength={MAX_STUDENT_CHARS}
            onFocus={warmServer}
            sendDisabled={busy !== null}
            busySend={busy === "answer"}
            inputTestId="answer-input"
            sendTestId="send-answer"
            sendLabel="أرسل لمرشد"
            quick={quick}
            notice={
              error ? (
                <p className="rounded-lg bg-red-700 p-2 text-xs text-white" role="alert">
                  {error}
                </p>
              ) : undefined
            }
            hint={
              <>
                {remainingChars < 300 ? <>{remainingChars} حرفاً متبقياً • </> : null}رسائل متبقية <span className="ltr">{view.limits.turnsLeft}</span> • Enter للإرسال و Shift+Enter لسطر جديد
              </>
            }
          />
        ) : null}
      </section>

      {progress}
    </div>,
  );
}
