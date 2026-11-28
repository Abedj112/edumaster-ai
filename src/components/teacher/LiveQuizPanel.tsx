"use client";

/**
 * الكويز المباشر: أنشئ أسئلة اختيار من متعدد، أطلقها لمجموعتك أثناء المحاضرة، وتابع الإجابات لحظةً بلحظة
 * (عدّ لكل خيار، نسبة الصحة لكل سؤال، متوسط النجاح، ومن شارك). التحديث تلقائي كل ثلاث ثوانٍ أثناء البث.
 */

import { CheckCircle2, Copy, Play, Plus, Radio, Square, Trash2, X, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState, SectionTitle, TONE_STYLES, ToneSurface } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, useTeacherGroups, pickInitialGroup, useGroupParam } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import type { QuizQuestionResult, TeacherQuizView } from "@/lib/liveQuiz";
import { useVisiblePolling } from "@/components/useVisiblePolling";

interface DraftQuestion {
  key: number;
  text: string;
  options: string[];
  correct: number | null;
}

let keyCounter = 0;
function blankQuestion(): DraftQuestion {
  keyCounter += 1;
  return { key: keyCounter, text: "", options: ["", "", "", ""], correct: null };
}

const LIVE_POLL_MS = 3000;
const IDLE_POLL_MS = 12_000;

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(iso));
}

function OptionBars({ question }: { question: QuizQuestionResult }) {
  const max = Math.max(1, question.answered);
  return (
    <ul className="space-y-1.5">
      {question.options.map((option, index) => {
        const count = question.counts[index] ?? 0;
        const pct = Math.round((count / max) * 100);
        const correct = index === question.correctIndex;
        return (
          <li key={`${question.id}-${index}`} className="relative overflow-hidden rounded-lg border border-ink-200 bg-white">
            <span className={`absolute inset-y-0 start-0 transition-all duration-500 ${correct ? "bg-emerald-300" : "bg-sky-200"}`} style={{ width: `${pct}%` }} aria-hidden />
            <span className="relative flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-1.5 font-semibold text-ink-900">
                {correct ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-label="الإجابة الصحيحة" /> : null}
                <span className="truncate">{option}</span>
              </span>
              <span className="ltr shrink-0 text-xs font-bold text-ink-700">
                {count} · {pct}%
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ResultsView({ quiz, onClose, closing }: { quiz: TeacherQuizView; onClose?: () => void; closing?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const live = quiz.status === "live";
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <ToneSurface tone="sky" className="p-3 text-center">
          <p className="text-xs font-semibold text-white/85">شارك</p>
          <p className="ltr text-2xl font-extrabold text-white" data-testid="quiz-participants">
            {quiz.participants}/{quiz.rosterSize}
          </p>
        </ToneSurface>
        <ToneSurface tone="violet" className="p-3 text-center">
          <p className="text-xs font-semibold text-white/85">أنهوا كل الأسئلة</p>
          <p className="ltr text-2xl font-extrabold text-white">
            {quiz.finished}/{quiz.rosterSize}
          </p>
        </ToneSurface>
        <ToneSurface tone={quiz.averagePct >= 70 ? "emerald" : quiz.averagePct >= 40 ? "amber" : "rose"} className="p-3 text-center">
          <p className="text-xs font-semibold text-white/85">متوسط الفهم / النجاح</p>
          <p className="ltr text-2xl font-extrabold text-white" data-testid="quiz-average">
            {quiz.averagePct}%
          </p>
        </ToneSurface>
      </div>

      {quiz.questions.map((question, index) => (
        <section key={question.id} className="rounded-xl border border-ink-200 bg-white p-3" aria-label={`نتيجة السؤال ${index + 1}`}>
          <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
            <p className="font-bold text-ink-900">
              {index + 1}. {question.text}
            </p>
            <span className={`chip ${question.correctPct >= 70 ? "bg-emerald-700 text-white" : question.correctPct >= 40 ? "bg-amber-700 text-white" : "bg-rose-700 text-white"}`}>
              {question.answered === 0 ? "بلا إجابات بعد" : `صحيح ${question.correctPct}% · أجاب ${question.answered}`}
            </span>
          </div>
          <OptionBars question={question} />
        </section>
      ))}

      {quiz.students.length > 0 ? (
        <details className="rounded-xl border border-ink-200 bg-white p-3">
          <summary className="cursor-pointer text-sm font-bold text-ink-800">نتائج الطلبة ({quiz.students.length})</summary>
          <ul className="mt-2 divide-y divide-ink-100 text-sm">
            {quiz.students.map((student) => (
              <li key={student.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold text-ink-900">{student.name}</span>
                  {student.violations > 0 ? (
                    <span className={`chip shrink-0 ${student.locked ? "bg-rose-700 text-white" : "bg-amber-700 text-white"}`} data-testid="quiz-violation-chip">
                      {student.locked ? "أُقفل عليه" : "غادر الصفحة"} ×{student.violations}
                    </span>
                  ) : null}
                </span>
                <span className="ltr text-xs text-ink-600">
                  {student.correct}/{quiz.questionCount} صحيحة
                  {student.answered < quiz.questionCount ? ` · أجاب ${student.answered}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {live && onClose ? (
        <div className="flex justify-end">
          {confirm ? (
            <span className="flex items-center gap-2">
              <Button tone="danger" busy={closing} onClick={onClose}>
                <Square className="h-4 w-4" aria-hidden />
                تأكيد إنهاء الكويز
              </Button>
              <Button onClick={() => setConfirm(false)}>إلغاء</Button>
            </span>
          ) : (
            <Button tone="danger" onClick={() => setConfirm(true)} data-testid="quiz-close">
              <Square className="h-4 w-4" aria-hidden />
              إنهاء الكويز وكشف الإجابات للطلبة
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function LiveQuizPanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [quizzes, setQuizzes] = useState<TeacherQuizView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<DraftQuestion[]>(() => [blankQuestion()]);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<{ quizzes: TeacherQuizView[] }>(await apiFetch(`/api/live-quiz?sectionId=${encodeURIComponent(sectionId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الكويزات");
      setQuizzes(result.data.quizzes);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الكويزات");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setQuizzes(null);
    setExpanded(null);
    void load();
  }, [load]);

  const liveQuiz = useMemo(() => quizzes?.find((quiz) => quiz.status === "live") ?? null, [quizzes]);

  useVisiblePolling(() => void load(), liveQuiz ? LIVE_POLL_MS : IDLE_POLL_MS);

  const send = async (key: string, url: string, method: "POST" | "PATCH", body: unknown, success: string): Promise<boolean> => {
    setBusy(key);
    try {
      const result = await readResult<{ quiz: TeacherQuizView | null }>(await apiFetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر تنفيذ الإجراء");
        return false;
      }
      toast.success(success);
      /* يُطبَّق الكويز العائد فوراً (إطلاق/إغلاق يظهر بلا انتظار جولة جلب ثانية) ثم تُصالَح القائمة بـ load(). */
      const returned = result.data?.quiz ?? null;
      if (returned) setQuizzes((current) => (current ? (current.some((item) => item.id === returned.id) ? current.map((item) => (item.id === returned.id ? returned : item)) : [returned, ...current]) : current));
      await load();
      return true;
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const buildPayload = (): { title: string; questions: Array<{ text: string; options: string[]; correctIndex: number }> } | null => {
    if (!title.trim()) {
      toast.error("اكتب عنواناً للكويز");
      return null;
    }
    const out: Array<{ text: string; options: string[]; correctIndex: number }> = [];
    for (const [index, question] of questions.entries()) {
      if (!question.text.trim()) {
        toast.error(`اكتب نص السؤال ${index + 1}`);
        return null;
      }
      const filled = question.options.map((option, optionIndex) => ({ option: option.trim(), optionIndex })).filter((item) => item.option);
      if (filled.length < 2) {
        toast.error(`السؤال ${index + 1}: أدخل خيارين على الأقل`);
        return null;
      }
      const correctIndex = filled.findIndex((item) => item.optionIndex === question.correct);
      if (correctIndex < 0) {
        toast.error(`السؤال ${index + 1}: حدّد الإجابة الصحيحة`);
        return null;
      }
      out.push({ text: question.text.trim(), options: filled.map((item) => item.option), correctIndex });
    }
    return { title: title.trim(), questions: out };
  };

  const create = async (launch: boolean) => {
    const payload = buildPayload();
    if (!payload) return;
    const ok = await send(launch ? "launch" : "draft", "/api/live-quiz", "POST", { sectionId, ...payload, launch }, launch ? "انطلق الكويز! الطلبة يرونه الآن" : "تم حفظ الكويز كمسودة");
    if (ok) {
      setTitle("");
      setQuestions([blankQuestion()]);
      setBuilderOpen(false);
    }
  };

  const duplicate = (quiz: TeacherQuizView) => {
    setTitle(`${quiz.title} (نسخة)`);
    setQuestions(
      quiz.questions.map((question) => {
        keyCounter += 1;
        const options = [...question.options];
        while (options.length < 4) options.push("");
        return { key: keyCounter, text: question.text, options, correct: question.correctIndex };
      }),
    );
    setBuilderOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const updateQuestion = (key: number, patch: Partial<DraftQuestion>) => setQuestions((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  const others = (quizzes ?? []).filter((quiz) => quiz.status !== "live");
  const showBuilder = builderOpen || (quizzes !== null && quizzes.length === 0);

  return (
    <div className="space-y-6" data-testid="live-quiz-panel">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      {error && !quizzes ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}
      {quizzes === null && !error ? (
        <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
          <Spinner /> جارٍ التحميل…
        </p>
      ) : null}

      {liveQuiz ? (
        <section className="rounded-2xl border-2 border-emerald-300 border-t-4 border-t-emerald-700 bg-white p-4" aria-label="الكويز المباشر الجاري">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-800">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
                </span>
                مباشر الآن — تتحدّث النتائج تلقائياً
              </p>
              <h2 className="text-xl font-extrabold text-ink-900">{liveQuiz.title}</h2>
            </div>
            <span className="chip bg-white text-ink-700">
              <Radio className="h-3.5 w-3.5" aria-hidden />
              بدأ {formatTime(liveQuiz.launchedAt)}
            </span>
          </div>
          <ResultsView quiz={liveQuiz} closing={busy === `close:${liveQuiz.id}`} onClose={() => void send(`close:${liveQuiz.id}`, `/api/live-quiz/${liveQuiz.id}`, "PATCH", { action: "close" }, "انتهى الكويز وكُشفت الإجابات للطلبة")} />
        </section>
      ) : null}

      <section aria-labelledby="quiz-builder-title">
        <SectionTitle
          icon={Zap}
          title="كويز جديد"
          hint={liveQuiz ? "يوجد كويز مباشر الآن؛ أنهِه أولاً لتتمكن من إطلاق كويز آخر، أو احفظ الجديد كمسودة." : "أسئلة اختيار من متعدد، وإجابة صحيحة واحدة لكل سؤال."}
          action={
            showBuilder && quizzes && quizzes.length > 0 ? (
              <Button small onClick={() => setBuilderOpen(false)}>
                <X className="h-3.5 w-3.5" aria-hidden />
                إخفاء
              </Button>
            ) : undefined
          }
        />
        {!showBuilder ? (
          <Button tone="primary" onClick={() => setBuilderOpen(true)} data-testid="quiz-new">
            <Plus className="h-4 w-4" aria-hidden />
            إنشاء كويز جديد
          </Button>
        ) : (
          <div className="space-y-4 rounded-2xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-4">
            <Field label="عنوان الكويز">
              <input value={title} onChange={(event) => setTitle(event.target.value)} className={INPUT_CLASS} placeholder="مثال: مراجعة سريعة — الطوابير" maxLength={80} data-testid="quiz-title" />
            </Field>

            {questions.map((question, qIndex) => (
              <fieldset key={question.key} className="rounded-xl border border-ink-200 bg-white p-3">
                <legend className="px-1 text-sm font-extrabold text-ink-800">السؤال {qIndex + 1}</legend>
                <div className="space-y-2">
                  <input
                    value={question.text}
                    onChange={(event) => updateQuestion(question.key, { text: event.target.value })}
                    className={INPUT_CLASS}
                    placeholder="نص السؤال"
                    maxLength={300}
                    aria-label={`نص السؤال ${qIndex + 1}`}
                    data-testid={`quiz-q-${qIndex}`}
                  />
                  <p className="text-xs text-ink-500">اختر دائرة الإجابة الصحيحة بجانب الخيار.</p>
                  {question.options.map((option, oIndex) => (
                    <div key={oIndex} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`correct-${question.key}`}
                        checked={question.correct === oIndex}
                        onChange={() => updateQuestion(question.key, { correct: oIndex })}
                        className="h-5 w-5 shrink-0 accent-emerald-600"
                        aria-label={`الخيار ${oIndex + 1} هو الإجابة الصحيحة`}
                      />
                      <input
                        value={option}
                        onChange={(event) => updateQuestion(question.key, { options: question.options.map((item, index) => (index === oIndex ? event.target.value : item)) })}
                        className={INPUT_CLASS}
                        placeholder={`الخيار ${oIndex + 1}${oIndex >= 2 ? " (اختياري)" : ""}`}
                        maxLength={120}
                        aria-label={`الخيار ${oIndex + 1} في السؤال ${qIndex + 1}`}
                      />
                    </div>
                  ))}
                  {questions.length > 1 ? (
                    <div className="flex justify-end">
                      <Button small tone="ghost" onClick={() => setQuestions((current) => current.filter((item) => item.key !== question.key))}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        حذف السؤال
                      </Button>
                    </div>
                  ) : null}
                </div>
              </fieldset>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button disabled={questions.length >= 10} onClick={() => setQuestions((current) => [...current, blankQuestion()])}>
                <Plus className="h-4 w-4" aria-hidden />
                إضافة سؤال ({questions.length}/10)
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button busy={busy === "draft"} onClick={() => void create(false)}>
                  حفظ كمسودة
                </Button>
                <Button tone="success" busy={busy === "launch"} disabled={Boolean(liveQuiz)} onClick={() => void create(true)} data-testid="quiz-launch">
                  <Play className="h-4 w-4" aria-hidden />
                  إطلاق الآن للطلبة
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="quiz-history-title">
        <SectionTitle title={`كويزات المجموعة (${others.length})`} />
        {quizzes !== null && others.length === 0 ? (
          <EmptyState icon={Zap} tone="amber" title="لا توجد كويزات سابقة" text="أنشئ أول كويز وأطلقه أثناء المحاضرة لترى مستوى الفهم فوراً." actionLabel={showBuilder ? undefined : "إنشاء كويز"} onAction={showBuilder ? undefined : () => setBuilderOpen(true)} />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {others.map((quiz) => {
              const open = expanded === quiz.id;
              const tone = quiz.status === "draft" ? "amber" : "sky";
              return (
                <li key={quiz.id} className={`rounded-2xl border p-4 ${TONE_STYLES[tone].card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")} ${open ? "md:col-span-2" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-extrabold text-white">{quiz.title}</h3>
                      <p className="text-xs text-white/85">
                        {quiz.questionCount} أسئلة · {quiz.status === "draft" ? "مسودة" : `انتهى ${formatTime(quiz.closedAt)}`}
                      </p>
                    </div>
                    {quiz.status === "closed" ? <span className="chip bg-white text-ink-800">متوسط {quiz.averagePct}% · شارك {quiz.participants}</span> : <span className="chip bg-white text-amber-800">لم يُطلق</span>}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {quiz.status === "draft" ? (
                      <Button small tone="success" disabled={Boolean(liveQuiz)} busy={busy === `launch:${quiz.id}`} onClick={() => void send(`launch:${quiz.id}`, `/api/live-quiz/${quiz.id}`, "PATCH", { action: "launch" }, "انطلق الكويز! الطلبة يرونه الآن")}>
                        <Play className="h-3.5 w-3.5" aria-hidden />
                        إطلاق
                      </Button>
                    ) : (
                      <Button small onClick={() => setExpanded(open ? null : quiz.id)} aria-expanded={open}>
                        {open ? "إخفاء النتائج" : "عرض النتائج"}
                      </Button>
                    )}
                    <Button small onClick={() => duplicate(quiz)}>
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                      استخدامه كقالب
                    </Button>
                    <Button small tone="ghost" busy={busy === `delete:${quiz.id}`} onClick={() => void send(`delete:${quiz.id}`, `/api/live-quiz/${quiz.id}`, "PATCH", { action: "delete" }, "تم حذف الكويز")}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      حذف
                    </Button>
                  </div>
                  {open ? (
                    <div className="mt-4">
                      <ResultsView quiz={quiz} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
