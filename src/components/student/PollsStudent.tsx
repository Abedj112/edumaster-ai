"use client";

/**
 * الاستطلاعات المباشرة من جهة الطالب: يظهر الاستطلاع فور إرسال المدرس له، يصوّت بنقرة (ويستطيع تغيير صوته ما دام مفتوحاً)،
 * وترى النتائج والنسب إن قرر المدرس مشاركتها. التحديث لحظي عبر SSE مع استطلاع احتياطي هادئ.
 */

import { BarChart3, CheckCircle2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { EmptyState } from "@/components/cards";
import PollBars from "@/components/PollBars";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import type { StudentPollView } from "@/lib/polls";

export interface PollsState {
  open: StudentPollView[];
  recent: StudentPollView[];
}

/** حالة استطلاعات الطالب. `fast` يسرّع الاستطلاع الاحتياطي عندما يكون القسم مفتوحاً. */
export function useStudentPolls(fast: boolean): { state: PollsState | null; error: string | null; reload: () => Promise<void>; replace: (poll: StudentPollView) => void } {
  const { apiFetch, user } = useSession();
  const [state, setState] = useState<PollsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const enabled = user?.role === "student";

  const reload = useCallback(async () => {
    if (!enabled) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<PollsState>(await apiFetch("/api/polls"));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الاستطلاعات");
      setState({ open: result.data.open, recent: result.data.recent });
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الاستطلاعات");
    }
  }, [apiFetch, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useRealtimeRefresh(() => void reload(), ["notification", "poll_update"]);

  useVisiblePolling(() => void reload(), fast ? 4000 : 15_000, enabled);

  const replace = useCallback((poll: StudentPollView) => {
    setState((current) => (current ? { ...current, open: current.open.map((item) => (item.id === poll.id ? poll : item)) } : current));
  }, []);

  return { state, error, reload, replace };
}

function PollCard({ poll, onVoted }: { poll: StudentPollView; onVoted: (poll: StudentPollView) => void }) {
  const { apiFetch } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const isOpen = poll.status === "open";

  const vote = async (optionId: string) => {
    if (!isOpen || busy || poll.myOptionId === optionId) return;
    setBusy(optionId);
    /* يظهر اختيارك فوراً؛ النتائج الرسمية تصل مع رد الخادم، ويُسترجَع الاختيار القديم إن فشل الحفظ. */
    onVoted({ ...poll, myOptionId: optionId });
    try {
      const result = await readResult<{ poll: StudentPollView }>(await apiFetch(`/api/polls/${encodeURIComponent(poll.id)}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ optionId }) }));
      if (!result.ok || !result.data) {
        onVoted(poll);
        return toast.error(result.error ?? "تعذّر حفظ صوتك");
      }
      onVoted(result.data.poll);
      toast.success(poll.myOptionId ? "تم تغيير صوتك" : "تم تسجيل صوتك");
    } catch {
      onVoted(poll);
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={`card p-5 ${isOpen ? "border-2 border-emerald-300" : ""}`} aria-label={`استطلاع: ${poll.question}`} data-testid="student-poll">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`chip ${isOpen ? "bg-emerald-700 text-white" : "bg-ink-600 text-white"}`}>{isOpen ? "مفتوح للتصويت" : "مغلق"}</span>
        {poll.sectionName ? <span className="text-ink-500">{poll.sectionName}</span> : null}
      </div>
      <h3 className="mt-2 break-words text-lg font-extrabold text-ink-900">{poll.question}</h3>

      {poll.results && (!isOpen || poll.myOptionId) ? (
        <div className="mt-4">
          <PollBars options={poll.results.options} highlightId={poll.myOptionId} />
          <p className="mt-2 text-xs text-ink-500">
            إجمالي الأصوات: <span className="ltr">{poll.results.totalVotes}</span>
          </p>
        </div>
      ) : null}

      {isOpen && !(poll.results && poll.myOptionId) ? (
        <ul className="mt-4 space-y-2" role="radiogroup" aria-label="خيارات الاستطلاع">
          {poll.options.map((option) => {
            const mine = poll.myOptionId === option.id;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mine}
                  disabled={busy !== null}
                  onClick={() => void vote(option.id)}
                  className={`flex w-full items-center gap-3 rounded-xl border-2 px-4 py-3 text-start text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:opacity-70 ${
                    mine ? "border-brand-500 bg-brand-700 text-white" : "border-ink-200 bg-white text-ink-800 hover:border-brand-300 hover:bg-sky-50"
                  }`}
                  data-testid={`poll-choice-${option.id}`}
                >
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${mine ? "border-brand-600 bg-brand-600 text-white" : "border-ink-300"}`}>
                    {busy === option.id ? <Spinner className="h-3 w-3" /> : mine ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : null}
                  </span>
                  <span className="min-w-0 break-words">{option.text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {isOpen && poll.myOptionId && !poll.results ? (
        <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-emerald-700" role="status">
          <CheckCircle2 className="h-4 w-4" aria-hidden />
          سُجّل صوتك. يمكنك تغييره ما دام الاستطلاع مفتوحاً.
        </p>
      ) : null}
      {!isOpen && !poll.results ? <p className="mt-3 text-sm text-ink-500">أُغلق الاستطلاع ولم يشارك المدرس نتائجه.</p> : null}
    </section>
  );
}

export default function PollsStudent({ polls }: { polls: ReturnType<typeof useStudentPolls> }) {
  const { state, error, replace } = polls;
  if (!state) {
    return error ? (
      <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
        {error}
      </p>
    ) : (
      <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ التحميل…
      </p>
    );
  }
  if (state.open.length === 0 && state.recent.length === 0) {
    return <EmptyState icon={BarChart3} tone="teal" title="لا توجد استطلاعات الآن" text="عندما يرسل المدرس استطلاعاً أثناء المحاضرة سيظهر هنا فوراً وستصلك نغمة تنبيه." />;
  }
  return (
    <div className="space-y-4" data-testid="student-polls">
      {state.open.map((poll) => (
        <PollCard key={poll.id} poll={poll} onVoted={replace} />
      ))}
      {state.recent.length > 0 ? (
        <>
          <h3 className="pt-2 text-sm font-bold text-ink-500">استطلاعات سابقة</h3>
          {state.recent.map((poll) => (
            <PollCard key={poll.id} poll={poll} onVoted={replace} />
          ))}
        </>
      ) : null}
    </div>
  );
}
