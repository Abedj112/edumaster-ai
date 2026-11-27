"use client";

import { CheckCircle2, ChevronLeft, CircleDashed, CircleX, Lightbulb, LogOut, PlayCircle, Send, ShieldCheck, Target, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import BotAvatar from "@/components/BotAvatar";
import RagEvidence from "@/components/RagEvidence";
import RubricBars from "@/components/RubricBars";
import { readResult, useSession } from "@/components/session/SessionProvider";
import DiagnosisCard from "@/components/student/DiagnosisCard";
import { EngineBadge, MasteryBar, PageChips, Panel, StatusChip, postJson } from "@/components/student/parts";
import { Button, Spinner, useToast } from "@/components/ui";
import { BLOOM_LABELS, QUESTION_KIND_LABELS } from "@/lib/labels";
import { MAX_STUDENT_CHARS } from "@/lib/limits";
import type { AnswerEvaluation } from "@/types/edumaster";
import type { ConceptCard, LectureCard, SessionView } from "@/types/student";

interface Props {
  studentId: string;
  concept: ConceptCard;
  lecture: LectureCard;
  onChanged: () => void;
  onOpenPlan: (planId: string) => void;
}

const OUTCOME_TEXT: Record<string, string> = {
  mastered: "أتقنت المفهوم",
  partial: "فهم جزئي",
  gap: "ظهرت فجوة",
  surrendered: "أنهيت الجلسة مبكراً",
};

export default function NourSessionPanel({ studentId, concept, lecture, onChanged, onOpenPlan }: Props) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [view, setView] = useState<SessionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"start" | "answer" | "hint" | "end" | null>(null);
  const [text, setText] = useState("");
  const [evaluation, setEvaluation] = useState<AnswerEvaluation | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);
  /* نبقي آخر apiFetch في مرجع كي لا تُعاد تهيئة الجلسة (فتختفي المحادثة) عند تغيّر إعدادات الذكاء فقط. */
  const apiRef = useRef(apiFetch);
  apiRef.current = apiFetch;
  /** هل المستخدم قرب أسفل المحادثة؟ نمرّر للأسفل تلقائياً فقط حينها حتى لا نقاطعه وهو يقرأ رسالة أقدم. */
  const stickRef = useRef(true);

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
    setText("");
    setConfirmEnd(false);
    void load();
  }, [load]);

  const messageCount = view?.session.messages.length ?? 0;
  useEffect(() => {
    const list = listRef.current;
    if (!list || !stickRef.current) return;
    /* بعد رسم الرسالة الجديدة (إطار واحد) لضمان قياس الارتفاع الصحيح. */
    const frame = window.requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messageCount, busy]);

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

  async function send(): Promise<void> {
    if (!view || text.trim().length === 0) return;
    const message = text;
    const result = await call<{ view: SessionView; evaluation: AnswerEvaluation; stageDone: boolean; ended: boolean }>("answer", {
      sessionId: view.session.id,
      text: message,
    });
    if (result) {
      setText("");
      setEvaluation(result.evaluation);
      if (result.ended) toast.info("انتهت الجلسة وظهرت نتيجتك");
    }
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

  if (loading) {
    return (
      <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ تحميل الجلسة…
      </p>
    );
  }

  /* ───── قبل البدء ───── */
  if (!view) {
    return (
      <section className="card p-5" aria-labelledby="nour-start-title" data-testid="session-start">
        <div className="flex items-start gap-3">
          <BotAvatar className="h-14 w-14" />
          <div className="min-w-0">
            <h2 id="nour-start-title" className="text-xl font-extrabold text-ink-900">
              علّم مرشد: {concept.title}
            </h2>
            <p className="mt-1 text-sm leading-7 text-ink-600">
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
          {concept.mastery ? <StatusChip status={concept.mastery.status} score={concept.mastery.score} /> : <span className="chip bg-ink-600 text-white">لم يُقَس بعد</span>}
        </div>

        {error ? (
          <p className="mt-3 rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end">
          <Button tone="primary" busy={busy === "start"} onClick={() => void start()} data-testid="start-session">
            <PlayCircle className="h-4 w-4" aria-hidden />
            ابدأ تعليم مرشد
          </Button>
        </div>
      </section>
    );
  }

  /* ───── الجلسة ───── */
  const active = view.active;
  const ended = !active;
  const currentStage = view.stages[view.stageIndex];
  const remainingChars = MAX_STUDENT_CHARS - text.length;

  return (
    <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]" data-testid="session-active">
      <section className="card flex h-[calc(100dvh-10rem)] max-h-[48rem] min-h-[26rem] min-w-0 flex-col overflow-hidden xl:sticky xl:top-16 xl:self-start" aria-labelledby="chat-title" data-testid="chat-box">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ink-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <BotAvatar className="h-9 w-9" mood={busy === "answer" ? "thinking" : "idle"} />
            <div>
              <h2 id="chat-title" className="text-sm font-extrabold text-ink-900">
                مرشد — {view.concept.title}
              </h2>
              <p className="text-xs text-ink-500">
                {currentStage && active ? `المرحلة ${view.stageIndex + 1}/${view.stages.length}: ${QUESTION_KIND_LABELS[currentStage.kind]}` : OUTCOME_TEXT[view.outcome]}
              </p>
            </div>
          </div>
          {active ? (
            <div className="flex items-center gap-2">
              <Button small onClick={() => void hint()} busy={busy === "hint"} disabled={view.limits.hintsLeft === 0 || busy !== null} data-testid="hint-btn">
                <Lightbulb className="h-3.5 w-3.5" aria-hidden />
                تلميح ({view.limits.hintsLeft})
              </Button>
              {confirmEnd ? (
                <>
                  <Button small tone="danger" busy={busy === "end"} onClick={() => void end()} data-testid="confirm-end">
                    تأكيد الإنهاء والتشخيص
                  </Button>
                  <Button small tone="ghost" onClick={() => setConfirmEnd(false)}>
                    تراجع
                  </Button>
                </>
              ) : (
                <Button small tone="ghost" onClick={() => setConfirmEnd(true)} data-testid="end-btn">
                  <LogOut className="h-3.5 w-3.5" aria-hidden />
                  أنهِ وشخّص
                </Button>
              )}
            </div>
          ) : null}
        </header>

        <ol
          ref={listRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4"
          aria-live="polite"
          data-testid="messages"
        >
          {view.session.messages.map((message) => (
            <li key={message.id} className={`flex gap-2 ${message.from === "student" ? "flex-row-reverse" : ""}`}>
              {message.from === "nour" ? (
                <BotAvatar className="mt-0.5 h-8 w-8" />
              ) : (
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-200 text-ink-700" aria-hidden>
                  <User className="h-4 w-4" />
                </span>
              )}
              <div className="flex min-w-0 max-w-[85%] flex-col gap-1.5">
                <p
                  className={`whitespace-pre-line break-words rounded-2xl px-3.5 py-2.5 text-sm leading-7 ${
                    message.from === "nour" ? "rounded-ss-sm bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-sm" : "rounded-se-sm bg-ink-800 text-white"
                  }`}
                  data-from={message.from}
                >
                  {message.text}
                </p>
                {message.from === "nour" && message.citations && message.citations.length > 0 ? (
                  <RagEvidence citations={message.citations} rag={message.rag} title="أدلة RAG من المحاضرة" />
                ) : null}
              </div>
            </li>
          ))}
          {busy === "answer" ? (
            <li className="flex items-center gap-2 text-xs text-ink-500" role="status">
              <BotAvatar className="h-8 w-8" mood="thinking" /> <Spinner className="h-3.5 w-3.5" /> مرشد يفكّر في شرحك…
            </li>
          ) : null}
        </ol>

        {active ? (
          <footer className="shrink-0 border-t border-ink-100 p-3">
            {error ? (
              <p className="mb-2 rounded-lg bg-red-700 p-2 text-xs text-white" role="alert">
                {error}
              </p>
            ) : null}
            <textarea
              className="max-h-40 w-full resize-none rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm leading-7 text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200"
              rows={3}
              maxLength={MAX_STUDENT_CHARS}
              value={text}
              disabled={busy !== null}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") void send();
              }}
              placeholder="اشرح لمرشد كأنك تعلّم تلميذاً لا يعرف الفكرة… أعطِ مثالاً وسبباً حيث يلزم."
              aria-label="شرحك لمرشد"
              data-testid="answer-input"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-xs text-ink-500">
                {remainingChars} حرفاً متبقياً • رسائل متبقية <span className="ltr">{view.limits.turnsLeft}</span> • Ctrl+Enter للإرسال
              </span>
              <Button tone="primary" busy={busy === "answer"} disabled={text.trim().length === 0 || busy !== null} onClick={() => void send()} data-testid="send-answer">
                <Send className="h-4 w-4 -scale-x-100" aria-hidden />
                أرسل لمرشد
              </Button>
            </div>
          </footer>
        ) : null}
      </section>

      <aside className="space-y-4" aria-label="تقدّمك في الجلسة">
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
                className={`flex items-center gap-2 rounded-lg border p-2 text-sm ${stage.active ? "border-brand-600 bg-brand-100" : "border-ink-200"}`}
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

      {ended ? (
        <div className="space-y-4 xl:col-span-2" data-testid="session-ended">
          <section className={`card p-4 ${view.outcome === "mastered" ? "bg-white border-s-4 border-s-emerald-700" : "bg-white border-s-4 border-s-amber-700"}`}>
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
              <Button tone="primary" onClick={() => onOpenPlan(view.plan?.id ?? "")} data-testid="open-plan">
                ابدأ المسار العلاجي
              </Button>
            </div>
          ) : null}
          <div className="flex justify-end">
            <Button
              onClick={() => {
                setView(null);
                setEvaluation(null);
                void load();
              }}
            >
              عودة إلى المفهوم
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
