"use client";

import { ClipboardCheck, Hourglass, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import { PageChips, Panel, postJson } from "@/components/student/parts";
import { Button, useToast } from "@/components/ui";
import { BLOOM_LABELS, QUESTION_KIND_LABELS } from "@/lib/labels";
import { MAX_STUDENT_CHARS, countWords } from "@/lib/limits";
import type { PlanView, VerificationQuestionView, VerificationStart } from "@/types/student";

interface Props {
  studentId: string;
  plan: PlanView;
  onDone: (plan: PlanView) => void;
}

interface Waiting {
  message: string;
  kinds: string[];
}

const MIN_ANSWER_WORDS = 8;

/**
 * اختبار إعادة التحقق المغلقة: أسئلة جديدة لم يُسأل عنها الطالب (نفس CLO ونفس مستوى بلوم)،
 * تُقيَّم دلالياً ويُحدَّث الإتقان فور التسليم.
 */
export default function VerificationPanel({ studentId, plan, onDone }: Props) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [questions, setQuestions] = useState<VerificationQuestionView[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"start" | "submit" | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [error, setError] = useState<string | null>(null);
  const startedAt = useRef<number>(0);

  async function start(): Promise<void> {
    setBusy("start");
    setError(null);
    setWaiting(null);
    try {
      const response = await postJson(apiFetch, "/api/student/verification", { action: "start", studentId, planId: plan.id });
      const result = await readResult<VerificationStart & { details?: { waitingForTeacher?: boolean; kinds?: string[] } }>(response);
      if (result.status === 409 && result.data?.details?.waitingForTeacher) {
        setWaiting({ message: result.error ?? "بانتظار اعتماد المدرس لأسئلة جديدة", kinds: result.data.details.kinds ?? [] });
        return;
      }
      if (!result.ok || !result.data) {
        setError(result.error ?? "تعذّر بدء اختبار التحقق");
        return;
      }
      setQuestions(result.data.questions);
      setAnswers({});
      startedAt.current = Date.now();
    } finally {
      setBusy(null);
    }
  }

  async function submit(): Promise<void> {
    if (!questions) return;
    setBusy("submit");
    setError(null);
    try {
      const elapsed = Math.max(5, Math.round((Date.now() - startedAt.current) / 1000));
      const perQuestion = Math.max(5, Math.round(elapsed / questions.length));
      const response = await postJson(apiFetch, "/api/student/verification", {
        action: "submit",
        studentId,
        planId: plan.id,
        answers: questions.map((question) => ({
          questionId: question.questionId,
          answer: answers[question.questionId] ?? "",
          durationSec: perQuestion,
        })),
      });
      const result = await readResult<{ plan: PlanView | null }>(response);
      if (!result.ok || !result.data?.plan) {
        setError(result.error ?? "تعذّر تسليم الاختبار");
        toast.error(result.error ?? "تعذّر تسليم الاختبار");
        return;
      }
      toast.success("حُدِّث إتقانك — شاهد النتيجة قبل/بعد");
      setQuestions(null);
      onDone(result.data.plan);
    } finally {
      setBusy(null);
    }
  }

  const ready = questions !== null && questions.every((question) => countWords(answers[question.questionId] ?? "") >= MIN_ANSWER_WORDS);

  return (
    <Panel title="إعادة التحقق: هل أُغلقت الفجوة؟" icon={<ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden />} className="border-emerald-300">
      <div data-testid="verification-panel">
        {!questions ? (
          <div>
            <p className="text-sm leading-7 text-ink-700">
              أنجزت كل خطوات المسار. الآن اختبار قصير بأسئلة <strong>جديدة لم تُسأل عنها من قبل</strong> وتقيس نفس المخرج التعليمي ونفس مستوى بلوم. يُحدَّث إتقانك فور التسليم ويظهر الفرق قبل/بعد.
            </p>
            {waiting ? (
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-700 p-3 text-sm text-white" role="status" data-testid="verification-waiting">
                <Hourglass className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>
                  {waiting.message}
                  {waiting.kinds.length > 0 ? (
                    <>
                      {" "}
                      (الأبعاد: {waiting.kinds.map((kind) => QUESTION_KIND_LABELS[kind as keyof typeof QUESTION_KIND_LABELS] ?? kind).join("، ")})
                    </>
                  ) : null}
                </span>
              </p>
            ) : null}
            {error ? (
              <p className="mt-3 rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
                {error}
              </p>
            ) : null}
            <div className="mt-4 flex justify-end">
              <Button tone="success" busy={busy === "start"} onClick={() => void start()} data-testid="start-verification">
                <ClipboardCheck className="h-4 w-4" aria-hidden />
                {waiting ? "حاول مجدداً" : "ابدأ اختبار التحقق"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {questions.map((question, index) => {
              const text = answers[question.questionId] ?? "";
              const words = countWords(text);
              return (
                <div key={question.questionId} className="rounded-xl border border-ink-200 p-3" data-testid={`vq-${index + 1}`}>
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="chip bg-ink-800 text-white">سؤال {index + 1}</span>
                    <span className="chip bg-brand-700 text-white">{QUESTION_KIND_LABELS[question.kind]}</span>
                    <span className="chip bg-white text-ink-700 ring-1 ring-ink-200">{BLOOM_LABELS[question.bloomLevel]}</span>
                    <span className="chip bg-white text-ink-700 ring-1 ring-ink-200">{question.cloCode}</span>
                    {question.before !== null ? <span className="chip bg-red-700 text-white">قبل: <span className="ltr">{question.before}%</span></span> : null}
                    <PageChips pages={question.sourcePages} />
                  </div>
                  <p className="text-sm font-semibold leading-7 text-ink-900">{question.text}</p>
                  <textarea
                    className="mt-2 w-full resize-y rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm leading-7 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    rows={4}
                    maxLength={MAX_STUDENT_CHARS}
                    value={text}
                    disabled={busy !== null}
                    onChange={(event) => setAnswers((prev) => ({ ...prev, [question.questionId]: event.target.value }))}
                    placeholder="اكتب إجابتك بأسلوبك…"
                    aria-label={`إجابة السؤال ${index + 1}`}
                    data-testid={`vq-answer-${index + 1}`}
                  />
                  <p className={`mt-1 text-xs ${words >= MIN_ANSWER_WORDS ? "text-emerald-600" : "text-ink-500"}`}>
                    <span className="ltr">{words}</span> / {MIN_ANSWER_WORDS} كلمة على الأقل
                  </p>
                </div>
              );
            })}
            {error ? (
              <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button tone="ghost" disabled={busy !== null} onClick={() => setQuestions(null)}>
                إلغاء
              </Button>
              <Button tone="success" busy={busy === "submit"} disabled={!ready || busy !== null} onClick={() => void submit()} data-testid="submit-verification">
                سلّم واعرف أثر المسار
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
