"use client";

import { ArrowLeft, BookMarked, CheckCircle2, ChevronDown, ChevronUp, CircleHelp, Lightbulb, Lock, RefreshCw, Route, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import RagEvidence from "@/components/RagEvidence";
import { readResult, useSession } from "@/components/session/SessionProvider";
import BeforeAfterCard from "@/components/student/BeforeAfterCard";
import DiagnosisCard from "@/components/student/DiagnosisCard";
import { EngineBadge, MasteryBar, PageChips, postJson } from "@/components/student/parts";
import VerificationPanel from "@/components/student/VerificationPanel";
import { Button, Spinner, useToast } from "@/components/ui";
import { REMEDIAL_STATUS_LABELS } from "@/lib/labels";
import { RESPONSE_MAX_CHARS, RESPONSE_MIN_WORDS, countWords } from "@/lib/limits";
import type { PlanStepView, PlanView } from "@/types/student";

interface Props {
  studentId: string;
  planId: string;
  onChanged: () => void;
  onBack: () => void;
  onOpenPlan: (planId: string) => void;
}

interface StepFeedback {
  score: number | null;
  text: string;
}

export default function RemedialPanel({ studentId, planId, onChanged, onBack, onOpenPlan }: Props) {
  const { apiFetch, info } = useSession();
  const toast = useToast();
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [personalizing, setPersonalizing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [hintsShown, setHintsShown] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<Record<string, StepFeedback>>({});
  const [openDone, setOpenDone] = useState<Record<string, boolean>>({});
  const [showDiagnosis, setShowDiagnosis] = useState(false);
  const personalizedFor = useRef<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch(`/api/student/remedial?studentId=${encodeURIComponent(studentId)}&planId=${encodeURIComponent(planId)}`);
      const result = await readResult<{ plan: PlanView }>(response);
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الخطة العلاجية");
      setPlan(result.data.plan);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل الخطة العلاجية");
    } finally {
      setLoading(false);
    }
  }, [apiFetch, studentId, planId]);

  useEffect(() => {
    setPlan(null);
    setDrafts({});
    setChoices({});
    setHintsShown({});
    setFeedback({});
    setOpenDone({});
    setShowDiagnosis(false);
    void load();
  }, [load]);

  const personalize = useCallback(
    async (silent: boolean): Promise<void> => {
      setPersonalizing(true);
      try {
        const response = await postJson(apiFetch, "/api/student/remedial", { action: "personalize", studentId, planId });
        const result = await readResult<{ plan: PlanView; upgraded: boolean; warnings: string[] }>(response);
        if (!result.ok || !result.data) {
          if (!silent) toast.error(result.error ?? "تعذّر تخصيص المحتوى");
          return;
        }
        setPlan(result.data.plan);
        if (result.data.upgraded) toast.success("خُصِّص محتوى الخطة بالذكاء الاصطناعي");
        else if (!silent) toast.info(result.data.warnings[0] ?? "المحتوى المحلي كافٍ ولا ترقية متاحة الآن");
      } finally {
        setPersonalizing(false);
      }
    },
    [apiFetch, studentId, planId, toast],
  );

  /* ترقية المحتوى تلقائياً مرة واحدة لكل خطة عندما يكون الذكاء الاصطناعي مفعّلاً */
  useEffect(() => {
    if (!plan || info?.ai.mode !== "ai" || personalizedFor.current === plan.id) return;
    if (plan.status === "verified" || plan.status === "verification_failed") return;
    if (plan.steps.every((step) => step.content?.engine === "ai")) return;
    personalizedFor.current = plan.id;
    void personalize(true);
  }, [plan, info?.ai.mode, personalize]);

  async function completeStep(step: PlanStepView, payload: { response?: string; choice?: number }): Promise<void> {
    setBusyStep(step.id);
    try {
      const response = await postJson(apiFetch, "/api/student/remedial", {
        action: "complete_step",
        studentId,
        planId,
        stepId: step.id,
        ...payload,
      });
      const result = await readResult<{
        accepted: boolean;
        message?: string;
        plan: PlanView;
        responseScore?: number | null;
        responseFeedback?: string | null;
      }>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر حفظ الخطوة");
        return;
      }
      setPlan(result.data.plan);
      if (!result.data.accepted) {
        setFeedback((prev) => ({ ...prev, [step.id]: { score: null, text: result.data?.message ?? "لم تُقبل الخطوة" } }));
        return;
      }
      if (typeof result.data.responseScore === "number" || result.data.responseFeedback) {
        setFeedback((prev) => ({
          ...prev,
          [step.id]: { score: result.data?.responseScore ?? null, text: result.data?.responseFeedback ?? "" },
        }));
      } else {
        setFeedback((prev) => {
          const next = { ...prev };
          delete next[step.id];
          return next;
        });
      }
      toast.success("أُنجزت الخطوة");
      onChanged();
    } finally {
      setBusyStep(null);
    }
  }

  async function retry(): Promise<void> {
    setRetrying(true);
    try {
      const response = await postJson(apiFetch, "/api/student/remedial", { action: "retry", studentId, planId });
      const result = await readResult<{ plan: PlanView }>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر إنشاء خطة جديدة");
        return;
      }
      toast.success("أُنشئت خطة جديدة لنفس الفجوة");
      onChanged();
      onOpenPlan(result.data.plan.id);
    } finally {
      setRetrying(false);
    }
  }

  if (loading) {
    return (
      <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ تجهيز مسارك العلاجي…
      </p>
    );
  }
  if (error || !plan) {
    return (
      <div className="card p-6" role="alert">
        <p className="text-red-700">{error ?? "الخطة غير متاحة"}</p>
        <Button className="mt-3" onClick={onBack}>
          رجوع
        </Button>
      </div>
    );
  }

  const finished = plan.status === "verified" || plan.status === "verification_failed";
  const currentIndex = plan.steps.findIndex((step) => !step.completed);
  const percent = plan.progress.total === 0 ? 0 : Math.round((plan.progress.done / plan.progress.total) * 100);
  const color = plan.diagnosis?.color ?? "#4f46e5";

  return (
    <div className="space-y-4" data-testid="remedial-panel">
      <header className="card p-4" style={{ borderTopWidth: 4, borderTopColor: color }}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <button type="button" onClick={onBack} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5 -scale-x-100" aria-hidden />
              رجوع إلى المفاهيم
            </button>
            <h2 className="flex items-center gap-2 text-xl font-extrabold text-ink-900">
              <Route className="h-5 w-5" style={{ color }} aria-hidden />
              مسارك العلاجي: {plan.conceptTitle}
            </h2>
            <p className="mt-1 text-sm text-ink-600">
              الفجوة: <strong style={{ color }}>{plan.gapLabel}</strong>
              {plan.round > 1 ? <span className="chip ms-2 bg-amber-700 text-white">المحاولة {plan.round}</span> : null}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <span className={`chip ${plan.status === "verified" ? "bg-emerald-700 text-white" : plan.status === "verification_failed" ? "bg-amber-700 text-white" : "bg-brand-700 text-white"}`}>
              {REMEDIAL_STATUS_LABELS[plan.status]}
            </span>
            {!finished && info?.ai.mode === "ai" ? (
              <Button small busy={personalizing} onClick={() => void personalize(false)} data-testid="personalize-btn">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                خصّص بالذكاء الاصطناعي
              </Button>
            ) : null}
          </div>
        </div>
        <div className="mt-3 max-w-md">
          <MasteryBar value={percent} target={100} label={`تقدّم الخطة (${plan.progress.done}/${plan.progress.total})`} />
        </div>
        {plan.diagnosis ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setShowDiagnosis((value) => !value)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-ink-600 hover:text-ink-900"
              aria-expanded={showDiagnosis}
            >
              {showDiagnosis ? <ChevronUp className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
              {showDiagnosis ? "إخفاء التشخيص" : "عرض التشخيص الذي بُنيت عليه الخطة"}
            </button>
          </div>
        ) : null}
      </header>

      {showDiagnosis && plan.diagnosis ? <DiagnosisCard diagnosis={plan.diagnosis} /> : null}

      {plan.verification ? <BeforeAfterCard verification={plan.verification} /> : null}

      {plan.status === "verification_failed" ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-amber-900/50 bg-gradient-to-br from-amber-600 via-amber-700 to-orange-900 p-4 text-white">
          <div>
            <p className="font-extrabold text-white">لا بأس — ما زالت الفجوة تحتاج جولة أخرى</p>
            <p className="text-sm text-white/90">سنبني لك خطة جديدة لنفس التشخيص تركّز على ما لم يثبت، ثم تُعيد التحقق بأسئلة جديدة.</p>
          </div>
          <Button tone="primary" busy={retrying} onClick={() => void retry()} data-testid="retry-plan">
            <RefreshCw className="h-4 w-4" aria-hidden />
            خطة علاجية جديدة
          </Button>
        </div>
      ) : null}

      {plan.status === "verified" ? (
        <div className="flex justify-end">
          <Button tone="primary" onClick={onBack}>
            عودة إلى المفاهيم
          </Button>
        </div>
      ) : null}

      <ol className="space-y-3" aria-label="خطوات المسار العلاجي">
        {plan.steps.map((step, index) => {
          const isCurrent = !finished && index === currentIndex;
          const expanded = isCurrent || openDone[step.id] === true;
          return (
            <StepCard
              key={step.id}
              step={step}
              index={index}
              isCurrent={isCurrent}
              expanded={expanded}
              onToggle={() => setOpenDone((prev) => ({ ...prev, [step.id]: !prev[step.id] }))}
              draft={drafts[step.id] ?? ""}
              onDraft={(value) => setDrafts((prev) => ({ ...prev, [step.id]: value }))}
              choice={choices[step.id] ?? null}
              onChoice={(value) => setChoices((prev) => ({ ...prev, [step.id]: value }))}
              hintsShown={hintsShown[step.id] ?? 0}
              onHint={() => setHintsShown((prev) => ({ ...prev, [step.id]: (prev[step.id] ?? 0) + 1 }))}
              feedback={feedback[step.id] ?? null}
              busy={busyStep === step.id}
              disabled={busyStep !== null}
              onComplete={(payload) => void completeStep(step, payload)}
            />
          );
        })}
      </ol>

      {plan.canVerify && !plan.verification ? (
        <VerificationPanel
          studentId={studentId}
          plan={plan}
          onDone={(next) => {
            setPlan(next);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

interface StepCardProps {
  step: PlanStepView;
  index: number;
  isCurrent: boolean;
  expanded: boolean;
  onToggle: () => void;
  draft: string;
  onDraft: (value: string) => void;
  choice: number | null;
  onChoice: (value: number) => void;
  hintsShown: number;
  onHint: () => void;
  feedback: StepFeedback | null;
  busy: boolean;
  disabled: boolean;
  onComplete: (payload: { response?: string; choice?: number }) => void;
}

function StepCard({ step, index, isCurrent, expanded, onToggle, draft, onDraft, choice, onChoice, hintsShown, onHint, feedback, busy, disabled, onComplete }: StepCardProps) {
  const content = step.content;
  const needsResponse = content?.requiresResponse === true && step.kind !== "check_question";
  const isCheck = step.kind === "check_question";
  const words = countWords(draft);
  const solutionVisible = step.completed || (needsResponse && words >= RESPONSE_MIN_WORDS && feedback !== null);

  return (
    <li
      className={`card overflow-hidden ${isCurrent ? "ring-2 ring-brand-300" : ""} ${step.locked ? "opacity-70" : ""}`}
      aria-current={isCurrent ? "step" : undefined}
      data-testid={`step-${step.order}`}
      data-state={step.completed ? "done" : isCurrent ? "current" : "locked"}
    >
      <button
        type="button"
        onClick={step.completed ? onToggle : undefined}
        disabled={!step.completed}
        className="flex w-full items-center gap-3 p-3 text-start disabled:cursor-default"
        aria-expanded={expanded}
      >
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold ${
            step.completed ? "bg-emerald-700 text-white" : isCurrent ? "bg-brand-600 text-white" : "bg-ink-600 text-white"
          }`}
        >
          {step.completed ? <CheckCircle2 className="h-5 w-5" aria-label="مكتملة" /> : step.locked ? <Lock className="h-4 w-4" aria-label="مقفلة" /> : index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold text-ink-900">{step.title}</span>
          <span className="block text-xs text-ink-500">
            {step.kindLabel} • نحو {step.estimatedMinutes} دقائق
            {step.responseScore !== null ? <> • درجة استجابتك <span className="ltr">{step.responseScore}%</span></> : null}
          </span>
        </span>
        {step.completed ? (expanded ? <ChevronUp className="h-4 w-4 text-ink-400" aria-hidden /> : <ChevronDown className="h-4 w-4 text-ink-400" aria-hidden />) : null}
      </button>

      {expanded && content ? (
        <div className="space-y-3 border-t border-ink-100 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <EngineBadge engine={content.engine} />
            <PageChips pages={content.pages} />
          </div>
          <p className="text-sm text-ink-600">{step.description}</p>

          <p className="whitespace-pre-line rounded-xl bg-ink-50 p-3 text-sm leading-8 text-ink-900" data-testid="step-body">
            {content.body}
          </p>
          <RagEvidence citations={content.citations} rag={content.rag} title="أدلة RAG: من أين جاء هذا النشاط في المحاضرة" />

          {content.analogy ? (
            <figure className="rounded-xl border border-violet-900/50 bg-gradient-to-br from-violet-600 to-violet-900 p-3 text-white" aria-label="تشبيه بصري">
              <figcaption className="mb-1 flex items-center gap-1.5 text-xs font-bold text-white">
                <BookMarked className="h-3.5 w-3.5" aria-hidden />
                تشبيه بصري
              </figcaption>
              <p className="text-sm leading-7 text-white">{content.analogy}</p>
            </figure>
          ) : null}

          {content.bullets.length > 0 ? (
            <ol className="space-y-2" aria-label="تسلسل الأفكار">
              {content.bullets.map((bullet, bulletIndex) => (
                <li key={`${bulletIndex}-${bullet}`} className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">{bulletIndex + 1}</span>
                  <span className="rounded-lg bg-gradient-to-br from-brand-600 to-brand-800 px-3 py-1.5 text-sm leading-7 text-white">{bullet}</span>
                </li>
              ))}
            </ol>
          ) : null}

          {content.rows.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-ink-200">
              <table className="w-full text-sm">
                <caption className="sr-only">خريطة الربط بين المفاهيم</caption>
                <thead className="bg-ink-50 text-xs text-ink-500">
                  <tr>
                    <th className="px-3 py-2 text-start font-bold">المفهوم</th>
                    <th className="px-3 py-2 text-center font-bold">العلاقة</th>
                    <th className="px-3 py-2 text-start font-bold">المفهوم المرتبط</th>
                  </tr>
                </thead>
                <tbody>
                  {content.rows.map((row, rowIndex) => (
                    <tr key={`${rowIndex}-${row.left}`} className="border-t border-ink-100">
                      <td className="px-3 py-2 font-semibold text-ink-900">{row.left}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="chip bg-amber-700 text-white">⟵ {row.relation} ⟶</span>
                      </td>
                      <td className="px-3 py-2 font-semibold text-ink-900">{row.right}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {isCurrent && content.hints.length > 0 ? (
            <div>
              {content.hints.slice(0, hintsShown).map((hint, hintIndex) => (
                <p key={`${hintIndex}-${hint}`} className="mb-1.5 flex items-start gap-2 rounded-lg bg-amber-700 p-2.5 text-sm text-white">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {hint}
                </p>
              ))}
              {hintsShown < content.hints.length ? (
                <Button small onClick={onHint} data-testid="step-hint">
                  <Lightbulb className="h-3.5 w-3.5" aria-hidden />
                  تلميح تدريجي ({hintsShown}/{content.hints.length})
                </Button>
              ) : null}
            </div>
          ) : null}

          {!isCurrent && content.hints.length > 0 && step.completed ? (
            <ul className="list-disc space-y-1 ps-5 text-sm text-ink-700">
              {content.hints.map((hint) => (
                <li key={hint}>{hint}</li>
              ))}
            </ul>
          ) : null}

          {/* ───── استجابة الطالب ───── */}
          {needsResponse && isCurrent ? (
            <div>
              <label className="mb-1 block text-xs font-bold text-ink-600" htmlFor={`resp-${step.id}`}>
                استجابتك (لا تقل عن {RESPONSE_MIN_WORDS} كلمة)
              </label>
              <textarea
                id={`resp-${step.id}`}
                className="w-full resize-y rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm leading-7 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200"
                rows={5}
                maxLength={RESPONSE_MAX_CHARS}
                value={draft}
                disabled={disabled}
                onChange={(event) => onDraft(event.target.value)}
                placeholder="اكتب بأسلوبك، مستنداً إلى ما قرأته أعلاه…"
                data-testid="step-response"
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className={`text-xs ${words >= RESPONSE_MIN_WORDS ? "text-emerald-600" : "text-ink-500"}`}>
                  <span className="ltr">{words}</span> / {RESPONSE_MIN_WORDS} كلمة
                </span>
                <Button tone="primary" busy={busy} disabled={disabled || words < RESPONSE_MIN_WORDS} onClick={() => onComplete({ response: draft })} data-testid="step-submit">
                  سلّم الاستجابة
                </Button>
              </div>
            </div>
          ) : null}

          {/* ───── سؤال التحقق ───── */}
          {isCheck && isCurrent ? (
            <fieldset>
              <legend className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink-800">
                <CircleHelp className="h-4 w-4 text-brand-600" aria-hidden />
                اختر الإجابة الأدق
              </legend>
              <div className="space-y-2">
                {content.options.map((option, optionIndex) => (
                  <label
                    key={`${optionIndex}-${option}`}
                    className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ${choice === optionIndex ? "border-brand-500 bg-brand-50" : "border-ink-200 hover:bg-ink-50"}`}
                  >
                    <input
                      type="radio"
                      name={`choice-${step.id}`}
                      className="mt-1"
                      checked={choice === optionIndex}
                      disabled={disabled}
                      onChange={() => onChoice(optionIndex)}
                    />
                    <span>{option}</span>
                  </label>
                ))}
              </div>
              <div className="mt-2 flex justify-end">
                <Button tone="primary" busy={busy} disabled={disabled || choice === null} onClick={() => choice !== null && onComplete({ choice })} data-testid="step-check">
                  تأكيد الإجابة
                </Button>
              </div>
            </fieldset>
          ) : null}

          {!needsResponse && !isCheck && isCurrent ? (
            <div className="flex justify-end">
              <Button tone="primary" busy={busy} disabled={disabled} onClick={() => onComplete({})} data-testid="step-read">
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                قرأتُ وفهمتُ — التالي
              </Button>
            </div>
          ) : null}

          {feedback ? (
            <div
              className={`rounded-lg p-3 text-sm leading-7 ${feedback.score === null ? "bg-red-700 text-white" : "bg-emerald-700 text-white"}`}
              role="status"
              data-testid="step-feedback"
            >
              {feedback.score !== null ? (
                <p className="mb-1 font-bold">
                  درجة استجابتك: <span className="ltr">{feedback.score}%</span>
                </p>
              ) : null}
              {feedback.text}
            </div>
          ) : null}

          {content.solution && (step.completed || solutionVisible) ? (
            <details className="rounded-lg border border-emerald-300 border-t-4 border-t-emerald-700 bg-white p-3" open={step.completed}>
              <summary className="cursor-pointer text-sm font-bold text-emerald-800">مخطط الحل المرجعي</summary>
              <p className="mt-2 whitespace-pre-line text-sm leading-7 text-emerald-900">{content.solution}</p>
            </details>
          ) : null}

          {step.completed && step.response ? (
            <details className="rounded-lg border border-ink-200 p-3">
              <summary className="cursor-pointer text-sm font-bold text-ink-700">استجابتي المحفوظة</summary>
              <p className="mt-2 whitespace-pre-line text-sm leading-7 text-ink-700">{step.response}</p>
            </details>
          ) : null}
        </div>
      ) : null}

      {expanded && !content ? (
        <p className="flex items-center gap-2 border-t border-ink-100 p-4 text-sm text-ink-500" role="status">
          <Spinner className="h-4 w-4" /> جارٍ تجهيز محتوى الخطوة…
        </p>
      ) : null}
    </li>
  );
}
