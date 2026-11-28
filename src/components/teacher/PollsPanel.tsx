"use client";

/**
 * الاستطلاعات المباشرة (المدرس): يكتب سؤالاً بعدة خيارات ويرسله لطلبة المجموعة أثناء المحاضرة، ثم يتابع الأعداد والنسب
 * لحظةً بلحظة (تحديث فوري عبر SSE + استطلاع احتياطي). يقرر المدرس إن كان الطلبة يرون النتائج، ويغلق الاستطلاع متى شاء.
 */

import { BarChart3, Eye, EyeOff, Plus, Send, Square, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { EmptyState, SectionTitle } from "@/components/cards";
import PollBars from "@/components/PollBars";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, pickInitialGroup, useGroupParam, useTeacherGroups } from "@/components/teacher/useTeacherGroups";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import { POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, POLL_OPTION_MAX, POLL_QUESTION_MAX } from "@/lib/pollLimits";
import type { TeacherPollView } from "@/lib/polls";

const POLL_MS = 4000;

export default function PollsPanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [polls, setPolls] = useState<TeacherPollView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<{ polls: TeacherPollView[] }>(await apiFetch(`/api/polls?sectionId=${encodeURIComponent(sectionId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الاستطلاعات");
      setPolls(result.data.polls);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الاستطلاعات");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setPolls(null);
    void load();
  }, [load]);

  useRealtimeRefresh(() => void load(), ["poll_vote"]);

  useVisiblePolling(() => void load(), POLL_MS);

  const active = polls?.find((poll) => poll.status === "open") ?? null;
  const history = (polls ?? []).filter((poll) => poll.status === "closed");

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = options.map((option) => option.trim()).filter(Boolean);
    if (!question.trim()) return toast.error("اكتب سؤال الاستطلاع");
    if (cleaned.length < POLL_MIN_OPTIONS) return toast.error(`أضف ${POLL_MIN_OPTIONS} خيارات على الأقل`);
    setBusy("create");
    try {
      const result = await readResult<{ poll: TeacherPollView }>(
        await apiFetch("/api/polls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sectionId, question: question.trim(), options: cleaned, shareResults: share }) }),
      );
      if (!result.ok) return toast.error(result.error ?? "تعذّر إرسال الاستطلاع");
      toast.success("أُرسل الاستطلاع لطلبة المجموعة");
      setQuestion("");
      setOptions(["", ""]);
      await load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(null);
    }
  };

  const patch = async (poll: TeacherPollView, body: Record<string, unknown>, key: string) => {
    setBusy(`${key}:${poll.id}`);
    /* تحديث فوري في الواجهة قبل وصول رد الخادم؛ يُسترجَع عند الفشل ثم يُصالَح بـ load(). */
    const before = polls;
    setPolls((current) =>
      current
        ? current.map((item) =>
            item.id === poll.id
              ? { ...item, ...(body.action === "close" ? { status: "closed" as const, closedAt: new Date().toISOString() } : {}), ...(typeof body.shareResults === "boolean" ? { shareResults: body.shareResults } : {}) }
              : item,
          )
        : current,
    );
    try {
      const result = await readResult<unknown>(await apiFetch(`/api/polls/${encodeURIComponent(poll.id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر تحديث الاستطلاع");
        setPolls(before);
      }
      await load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
      setPolls(before);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (poll: TeacherPollView) => {
    setBusy(`delete:${poll.id}`);
    const before = polls;
    setPolls((current) => (current ? current.filter((item) => item.id !== poll.id) : current));
    try {
      const result = await readResult<unknown>(await apiFetch(`/api/polls/${encodeURIComponent(poll.id)}`, { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف الاستطلاع");
        setPolls(before);
      }
      await load();
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
      setPolls(before);
    } finally {
      setBusy(null);
    }
  };

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  return (
    <div className="space-y-6" data-testid="polls-panel">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />
      {error ? (
        <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
          {error}
        </p>
      ) : null}

      {active ? (
        <section className="card border-2 border-emerald-300 p-5" aria-labelledby="active-poll" data-testid="poll-active">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-xs font-bold text-emerald-700">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
                </span>
                استطلاع مباشر — النتائج تتحدث لحظياً
              </p>
              <h2 id="active-poll" className="mt-1 break-words text-xl font-extrabold text-ink-900">
                {active.question}
              </h2>
            </div>
            <span className="chip bg-ink-100 text-ink-700" data-testid="poll-participation">
              صوّت <span className="ltr mx-1">{active.totalVotes}</span> من <span className="ltr mx-1">{active.eligible}</span> ({active.participation}%)
            </span>
          </div>
          <div className="mt-4">
            <PollBars options={active.options} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button small tone="secondary" busy={busy === `share:${active.id}`} onClick={() => void patch(active, { shareResults: !active.shareResults }, "share")} data-testid="poll-share-toggle">
              {active.shareResults ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}
              {active.shareResults ? "إخفاء النتائج عن الطلبة" : "إظهار النتائج للطلبة"}
            </Button>
            <Button small tone="danger" busy={busy === `close:${active.id}`} onClick={() => void patch(active, { action: "close" }, "close")} data-testid="poll-close">
              <Square className="h-3.5 w-3.5" aria-hidden />
              إغلاق الاستطلاع
            </Button>
            <span className="text-xs text-ink-500">{active.shareResults ? "الطلبة يرون النتائج الآن." : "النتائج ظاهرة لك وحدك."}</span>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-4 sm:p-5" aria-labelledby="new-poll">
          <h2 id="new-poll" className="flex items-center gap-2 text-base font-extrabold text-sky-950">
            <Plus className="h-4 w-4 text-sky-700" aria-hidden /> استطلاع جديد
          </h2>
          <p className="mt-1 text-sm text-ink-600">اطرح سؤالاً بعدة خيارات؛ يصل لطلبتك فوراً ويصوّتون من واجهتهم.</p>
          <form className="mt-4 space-y-3" onSubmit={(event) => void send(event)} noValidate>
            <Field label="السؤال">
              <input value={question} onChange={(event) => setQuestion(event.target.value)} className={INPUT_CLASS} maxLength={POLL_QUESTION_MAX} placeholder="مثال: ما مدى وضوح فكرة المكدس؟" data-testid="poll-question" />
            </Field>
            <div className="space-y-2">
              <p className="text-sm font-semibold text-ink-700">الخيارات</p>
              {options.map((option, index) => (
                <div key={index} className="flex items-center gap-2">
                  <span className="ltr w-5 shrink-0 text-center text-xs font-bold text-ink-400">{index + 1}</span>
                  <input
                    value={option}
                    onChange={(event) => setOptions((current) => current.map((item, at) => (at === index ? event.target.value : item)))}
                    className={INPUT_CLASS}
                    maxLength={POLL_OPTION_MAX}
                    placeholder={`الخيار ${index + 1}`}
                    aria-label={`الخيار ${index + 1}`}
                    data-testid={`poll-option-${index}`}
                  />
                  {options.length > POLL_MIN_OPTIONS ? (
                    <button type="button" onClick={() => setOptions((current) => current.filter((_, at) => at !== index))} className="rounded-lg p-2 text-ink-400 hover:bg-white hover:text-rose-600" aria-label={`حذف الخيار ${index + 1}`}>
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  ) : null}
                </div>
              ))}
              {options.length < POLL_MAX_OPTIONS ? (
                <Button small tone="ghost" onClick={() => setOptions((current) => [...current, ""])}>
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  إضافة خيار
                </Button>
              ) : null}
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} className="h-4 w-4 rounded border-ink-300" />
              إظهار النتائج للطلبة أثناء التصويت (يمكنك تغيير ذلك لاحقاً)
            </label>
            <Button type="submit" tone="primary" busy={busy === "create"} data-testid="poll-send">
              <Send className="h-4 w-4" aria-hidden />
              إرسال للطلبة
            </Button>
          </form>
        </section>
      )}

      <section aria-label="الاستطلاعات السابقة">
        <SectionTitle icon={BarChart3} title={`الاستطلاعات السابقة (${history.length})`} />
        {polls === null ? (
          <p className="card flex items-center gap-2 p-4 text-sm text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : history.length === 0 ? (
          <EmptyState icon={BarChart3} tone="teal" title="لا توجد استطلاعات سابقة" text="ستظهر هنا نتائج الاستطلاعات بعد إغلاقها." />
        ) : (
          <ul className="space-y-3">
            {history.map((poll) => (
              <li key={poll.id} className="card p-4" data-testid="poll-history-item">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 break-words font-bold text-ink-900">{poll.question}</p>
                  <div className="flex items-center gap-2">
                    <span className="chip ltr bg-ink-600 text-white">{poll.totalVotes}/{poll.eligible}</span>
                    <button type="button" onClick={() => void remove(poll)} className="rounded-lg p-1.5 text-ink-400 hover:bg-rose-50 hover:text-rose-600" aria-label="حذف الاستطلاع" disabled={busy === `delete:${poll.id}`}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>
                <div className="mt-3">
                  <PollBars options={poll.options} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
