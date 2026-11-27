"use client";

/**
 * الكويز المباشر من جهة الطالب: يظهر فور إطلاق المدرس له، وتأتي التغذية الراجعة لحظة اختيار الإجابة
 * (صحيحة/خاطئة مع الجواب الصحيح). الإجابة نهائية. بعد الإنهاء تُكشف كل الأجوبة ويبقى الكويز في «الأخيرة».
 */

import { CheckCircle2, ShieldAlert, Trophy, XCircle, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { EmptyState, ToneCard, toneAt, TONE_STYLES } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { postJson } from "@/components/student/parts";
import { Button, Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { setExamActive } from "@/lib/examGuard";
import type { StudentQuizView } from "@/lib/liveQuiz";

import { useStudentQuizzes } from "@/components/student/useStudentQuizzes";

export { useStudentQuizzes };

type GuardNotice = { kind: "left" | "blocked" | "locked"; count: number; remaining: number } | null;

/**
 * حارس الاختبار: أثناء كويز مباشر لم ينهِه الطالب ولم يُقفل عليه:
 *  - visibilitychange/blur/pagehide ⇒ تُسجَّل «مغادرة» فوراً على الخادم (حدث واحد لكل غياب، ويُقفل الكويز بعد الحد).
 *  - beforeunload ⇒ نافذة تأكيد المتصفح؛ popstate (زر الرجوع) ⇒ نبقى في الصفحة؛ النقر على أي رابط خارج الكويز ⇒ يُمنع.
 * المتصفح لا يسمح بمنع تبديل التبويب نفسه؛ لذلك نكتشفه ونعالجه بالتسجيل والتحذير والقفل.
 */
function useExamGuard(quiz: StudentQuizView, onUpdate: (quiz: StudentQuizView) => void): { notice: GuardNotice; dismiss: () => void } {
  const { apiFetch } = useSession();
  const [notice, setNotice] = useState<GuardNotice>(null);
  const armed = quiz.status === "live" && quiz.answeredCount < quiz.questions.length && !quiz.locked;
  const quizId = quiz.id;
  const awayRef = useRef(false);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    if (!armed) return undefined;
    setExamActive(true);

    const report = async (): Promise<void> => {
      try {
        const result = await readResult<{ count: number; locked: boolean; remaining: number; recorded: boolean; quiz: StudentQuizView | null }>(await postJson(apiFetch, `/api/live-quiz/${encodeURIComponent(quizId)}/violation`, {}));
        if (!result.ok || !result.data) return;
        if (result.data.quiz) onUpdateRef.current(result.data.quiz);
        if (result.data.recorded || result.data.locked) setNotice({ kind: result.data.locked ? "locked" : "left", count: result.data.count, remaining: result.data.remaining });
      } catch {
        /* تعذّر الاتصال: سيُسجَّل الأمر عند أول مخالفة قادمة */
      }
    };
    const leave = (): void => {
      if (awayRef.current) return;
      awayRef.current = true;
      void report();
    };
    const back = (): void => {
      awayRef.current = false;
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") leave();
      else back();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = "";
    };
    /* زر الرجوع: ندفع حالة إضافية ثم نعيدها عند popstate كي نبقى في الصفحة. */
    window.history.pushState({ examGuard: true }, "", window.location.href);
    const onPopState = (): void => {
      window.history.pushState({ examGuard: true }, "", window.location.href);
      setNotice((current) => current ?? { kind: "blocked", count: 0, remaining: 0 });
    };
    const onClickCapture = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin === window.location.origin && url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      setNotice({ kind: "blocked", count: 0, remaining: 0 });
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", leave);
    window.addEventListener("pagehide", leave);
    window.addEventListener("focus", back);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onClickCapture, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", leave);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("focus", back);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("click", onClickCapture, true);
      setExamActive(false);
      awayRef.current = false;
    };
  }, [armed, apiFetch, quizId]);

  const dismiss = useCallback(() => setNotice(null), []);
  return { notice, dismiss };
}

function ExamNotice({ notice, max, onDismiss }: { notice: NonNullable<GuardNotice>; max: number; onDismiss: () => void }) {
  const locked = notice.kind === "locked";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-900/60 p-4" role="alertdialog" aria-modal="true" aria-labelledby="exam-notice-title" data-testid="exam-notice">
      <div className={`w-full max-w-md rounded-2xl border p-5 text-center shadow-xl ${locked ? "border-rose-300 border-s-4 border-s-rose-700 bg-white" : "border-amber-300 border-s-4 border-s-amber-700 bg-white"}`}>
        <ShieldAlert className={`mx-auto h-10 w-10 ${locked ? "text-rose-600" : "text-amber-600"}`} aria-hidden />
        <h3 id="exam-notice-title" className="mt-2 text-lg font-extrabold text-ink-900">
          {locked ? "أُقفل الكويز عليك" : "الخروج من صفحة الكويز غير مسموح أثناء الاختبار"}
        </h3>
        <p className="mt-2 text-sm leading-7 text-ink-800">
          {notice.kind === "left"
            ? `تم تسجيل مغادرتك للصفحة (${notice.count} من ${max}). تبقّى لك ${notice.remaining} ${notice.remaining === 1 ? "محاولة" : "محاولات"} قبل أن يُقفل الكويز عليك، وسيرى المدرس هذه المخالفة.`
            : notice.kind === "locked"
              ? `تجاوزت الحد المسموح (${max} مغادرات) فلم يعد بإمكانك الإجابة عن بقية الأسئلة. تواصل مع مدرسك إن كان ذلك بسبب خطأ.`
              : "لا يمكنك التنقل أو الرجوع حتى تنهي الكويز. أكمل إجاباتك ثم تنقّل بحرية."}
        </p>
        <div className="mt-4 flex justify-center">
          <Button tone="primary" onClick={onDismiss} data-testid="exam-notice-close">
            {locked ? "فهمت" : "العودة إلى الكويز"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function QuizCard({ quiz, onAnswered }: { quiz: StudentQuizView; onAnswered: (quiz: StudentQuizView) => void }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [submitting, setSubmitting] = useState<string | null>(null);
  const closed = quiz.status === "closed";
  const total = quiz.questions.length;
  const finished = quiz.answeredCount >= total;
  const guard = useExamGuard(quiz, onAnswered);
  const locked = quiz.locked && !closed;

  const answer = async (questionId: string, choice: number) => {
    if (locked) return;
    setSubmitting(`${questionId}:${choice}`);
    try {
      const result = await readResult<{ correct: boolean; quiz: StudentQuizView | null }>(await postJson(apiFetch, `/api/live-quiz/${encodeURIComponent(quiz.id)}/answer`, { questionId, choice }));
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر حفظ إجابتك");
        return;
      }
      if (result.data.quiz) onAnswered(result.data.quiz);
      if (result.data.correct) toast.success("إجابة صحيحة! أحسنت");
      else toast.info("إجابة غير صحيحة — انظر الجواب الصحيح");
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <article className={`rounded-2xl border p-4 sm:p-5 ${closed ? "border-ink-200 bg-white" : "border-emerald-300 border-s-4 border-s-emerald-700 bg-white"}`} data-testid={`student-quiz-${quiz.id}`}>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          {closed ? null : (
            <p className="mb-1 flex items-center gap-2 text-sm font-bold text-emerald-800">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
              </span>
              كويز مباشر — {quiz.sectionName}
            </p>
          )}
          <h3 className="text-xl font-extrabold text-ink-900">{quiz.title}</h3>
        </div>
        <span className="chip bg-white text-ink-700">
          أجبت <span className="ltr">{quiz.answeredCount}/{total}</span>
        </span>
      </header>

      {!closed && !finished && !locked ? (
        <p className="mb-4 flex items-start gap-2 rounded-xl border border-amber-900 bg-amber-700 p-2.5 text-xs font-semibold leading-6 text-white" data-testid="exam-rules">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            ابقَ في هذه الصفحة حتى تنهي الكويز: مغادرتها (تبديل تبويب/نافذة) تُسجَّل ويراها المدرس، وبعد {quiz.maxViolations} مغادرات يُقفل الكويز عليك.
            {quiz.violations > 0 ? ` المسجَّل عليك الآن: ${quiz.violations}.` : ""}
          </span>
        </p>
      ) : null}
      {locked ? (
        <p className="mb-4 flex items-start gap-2 rounded-xl border border-rose-900 bg-rose-700 p-2.5 text-sm font-bold text-white" role="alert" data-testid="exam-locked">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          أُقفل الكويز عليك بسبب مغادرة الصفحة أكثر من المسموح. لا يمكنك الإجابة عن بقية الأسئلة.
        </p>
      ) : null}
      {guard.notice ? <ExamNotice notice={guard.notice} max={quiz.maxViolations} onDismiss={guard.dismiss} /> : null}

      <div className="space-y-5">
        {quiz.questions.map((question, qIndex) => {
          const answered = question.myChoice !== null;
          return (
            <section key={question.id} aria-label={`السؤال ${qIndex + 1}`}>
              <p className="mb-2 text-base font-extrabold leading-7 text-ink-900">
                {qIndex + 1}. {question.text}
              </p>
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {question.options.map((option, oIndex) => {
                  const mine = question.myChoice === oIndex;
                  const isCorrect = question.correctIndex === oIndex;
                  let tone = toneAt(oIndex);
                  let selected = false;
                  if (answered || closed) {
                    if (isCorrect) tone = "emerald";
                    else if (mine) tone = "rose";
                    selected = mine || isCorrect;
                  }
                  const busy = submitting === `${question.id}:${oIndex}`;
                  return (
                    <li key={oIndex}>
                      <ToneCard
                        tone={tone}
                        title={
                          <span className="flex items-center gap-2">
                            {answered || closed ? (isCorrect ? <CheckCircle2 className="h-5 w-5 shrink-0 text-white" aria-label="الإجابة الصحيحة" /> : mine ? <XCircle className="h-5 w-5 shrink-0 text-white" aria-label="إجابتك" /> : null) : null}
                            <span>{option}</span>
                            {busy ? <Spinner className="h-4 w-4" /> : null}
                          </span>
                        }
                        selected={selected}
                        disabled={answered || closed || locked || submitting !== null}
                        onClick={() => void answer(question.id, oIndex)}
                        testId={`quiz-option-${qIndex}-${oIndex}`}
                      />
                    </li>
                  );
                })}
              </ul>
              {answered ? (
                <p className={`mt-2 text-sm font-bold ${question.correct ? "text-emerald-700" : "text-rose-700"}`} aria-live="polite">
                  {question.correct ? "صحيح ✓" : "غير صحيح — الجواب الصحيح مظلَّل بالأخضر"}
                </p>
              ) : closed ? (
                <p className="mt-2 text-sm text-ink-500">لم تُجب عن هذا السؤال.</p>
              ) : null}
            </section>
          );
        })}
      </div>

      {finished || closed ? (
        <footer className={`mt-5 flex items-center gap-3 rounded-xl p-3 ${TONE_STYLES[quiz.correctCount === total ? "emerald" : "sky"].card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")}`} aria-live="polite">
          <Trophy className="h-6 w-6 shrink-0 text-amber-300" aria-hidden />
          <p className="text-sm font-bold text-white">
            نتيجتك: <span className="ltr">{quiz.correctCount}/{total}</span>
            {closed ? " — انتهى الكويز." : " — أنهيت الأسئلة! بانتظار إنهاء المدرس للكويز."}
          </p>
        </footer>
      ) : null}
    </article>
  );
}

export default function LiveQuizStudent({ quizzes }: { quizzes: ReturnType<typeof useStudentQuizzes> }) {
  const { state, error, replace } = quizzes;
  if (error && !state) {
    return (
      <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
        {error}
      </p>
    );
  }
  if (!state) {
    return (
      <p className="flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ التحميل…
      </p>
    );
  }
  return (
    <div className="space-y-6" data-testid="student-quiz">
      {state.live.length === 0 ? (
        <EmptyState icon={Zap} tone="amber" title="لا يوجد كويز مباشر الآن" text="عندما يطلق المدرس كويزاً أثناء المحاضرة سيظهر هنا تلقائياً، لا تحتاج لتحديث الصفحة." />
      ) : (
        state.live.map((quiz) => <QuizCard key={quiz.id} quiz={quiz} onAnswered={replace} />)
      )}
      {state.recent.length > 0 ? (
        <section aria-label="كويزات سابقة">
          <h3 className="mb-3 text-base font-extrabold text-ink-900">كويزات سابقة</h3>
          <div className="space-y-4">
            {state.recent.map((quiz) => (
              <details key={quiz.id} className="rounded-2xl border border-ink-200 bg-white p-3">
                <summary className="cursor-pointer text-sm font-bold text-ink-900">
                  {quiz.title} <span className="ltr text-ink-500">· {quiz.correctCount}/{quiz.questions.length}</span>
                </summary>
                <div className="mt-3">
                  <QuizCard quiz={quiz} onAnswered={replace} />
                </div>
              </details>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
