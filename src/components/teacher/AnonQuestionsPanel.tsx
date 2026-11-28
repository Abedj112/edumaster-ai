"use client";

/**
 * أسئلة الطلبة المجهولة أثناء المحاضرة: تصل فوراً (استطلاع كل ~3 ثوانٍ) بلا أي اسم، ويعلّمها المدرس
 * «تمت الإجابة» أو «تجاهل»، أو يحذفها نهائياً (سؤالاً سؤالاً أو «حذف الكل» لمجموعته) بعد تأكيد سريع؛ تُؤرشَف نسخة قبل
 * الحذف ولا يعود السؤال للظهور. لا يوجد في بيانات السؤال ما يدل على كاتبه.
 */

import { CheckCheck, EyeOff, MessageCircleQuestion, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState, SectionTitle } from "@/components/cards";
import { DeleteAllButton, DeleteItemButton } from "@/components/DeleteControls";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { GroupPicker, GroupsGate, useTeacherGroups, pickInitialGroup, useGroupParam } from "@/components/teacher/useTeacherGroups";
import { Button, Spinner, useToast } from "@/components/ui";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { AnonQuestionView } from "@/lib/anonQuestions";
import { isRealtimeConnected } from "@/lib/realtimeClient";

type Filter = "new" | "answered" | "all";
const POLL_MS = 3000;

function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return "الآن";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `منذ ${minutes} د`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `منذ ${hours} س`;
  return new Intl.DateTimeFormat("ar", { day: "numeric", month: "short" }).format(new Date(iso));
}

export default function AnonQuestionsPanel() {
  const { apiFetch } = useSession();
  const toast = useToast();
  const { groups, error: groupsError } = useTeacherGroups();
  const preferredGroup = useGroupParam();
  const [sectionId, setSectionId] = useState("");
  const [questions, setQuestions] = useState<AnonQuestionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("new");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const knownIds = useRef<Set<string> | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (groups && groups.length > 0 && !groups.some((group) => group.id === sectionId)) setSectionId(pickInitialGroup(groups, preferredGroup));
  }, [groups, sectionId, preferredGroup]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    const mine = ++seq.current;
    try {
      const result = await readResult<{ questions: AnonQuestionView[] }>(await apiFetch(`/api/anon-questions?sectionId=${encodeURIComponent(sectionId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الأسئلة");
      const incoming = result.data.questions;
      if (knownIds.current) {
        const arrived = incoming.filter((item) => !knownIds.current!.has(item.id) && item.status === "new");
        if (arrived.length > 0) {
          setFresh((current) => new Set([...current, ...arrived.map((item) => item.id)]));
          /* مع اتصال SSE يعرض RealtimeNotifier التنبيه الفوري؛ هذا احتياط عند انقطاعه فقط. */
          if (!isRealtimeConnected()) toast.info(arrived.length === 1 ? "وصلك سؤال جديد من أحد الطلبة" : `وصلتك ${arrived.length} أسئلة جديدة`);
        }
      }
      knownIds.current = new Set(incoming.map((item) => item.id));
      setQuestions(incoming);
      setError(null);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الأسئلة");
    }
  }, [apiFetch, sectionId, toast]);

  useEffect(() => {
    setQuestions(null);
    setFresh(new Set());
    knownIds.current = null;
    void load();
  }, [load]);

  useRealtimeRefresh(() => void load(), ["anon_question"]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const setStatus = async (id: string, status: "new" | "answered" | "dismissed") => {
    setQuestions((current) => (current ? current.map((item) => (item.id === id ? { ...item, status } : item)) : current));
    setFresh((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    try {
      const result = await readResult<unknown>(await apiFetch(`/api/anon-questions/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) }));
      if (!result.ok) toast.error(result.error ?? "تعذّر تحديث السؤال");
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    }
    void load();
  };

  const deleteOne = async (id: string): Promise<void> => {
    try {
      const result = await readResult<{ deleted: number }>(await apiFetch(`/api/anon-questions/${encodeURIComponent(id)}`, { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف السؤال");
        return;
      }
      setQuestions((current) => (current ? current.filter((item) => item.id !== id) : current));
      knownIds.current?.delete(id);
      toast.success("حُذف السؤال نهائياً");
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    }
    void load();
  };

  const deleteAll = async (): Promise<void> => {
    try {
      const result = await readResult<{ deleted: number }>(await apiFetch(`/api/anon-questions?sectionId=${encodeURIComponent(sectionId)}`, { method: "DELETE" }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر حذف الأسئلة");
        return;
      }
      setQuestions([]);
      setFresh(new Set());
      knownIds.current = new Set();
      toast.success(`حُذفت ${result.data?.deleted ?? 0} سؤالاً نهائياً`);
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    }
    void load();
  };

  const counts = useMemo(() => {
    const list = questions ?? [];
    return { new: list.filter((item) => item.status === "new").length, answered: list.filter((item) => item.status === "answered").length, all: list.length, handled: list.filter((item) => item.status !== "new").length };
  }, [questions]);
  const visible = useMemo(() => {
    const list = questions ?? [];
    if (filter === "new") return list.filter((item) => item.status === "new").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (filter === "answered") return list.filter((item) => item.status === "answered");
    return list;
  }, [questions, filter]);

  if (!groups || groups.length === 0) return <GroupsGate groups={groups} error={groupsError} />;

  const FILTERS: Array<{ key: Filter; label: string; count: number }> = [
    { key: "new", label: "جديدة", count: counts.new },
    { key: "answered", label: "تمت الإجابة", count: counts.answered },
    { key: "all", label: "الكل", count: counts.all },
  ];

  return (
    <div className="space-y-5" data-testid="anon-panel">
      <GroupPicker groups={groups} value={sectionId} onChange={setSectionId} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-3">
        <p className="flex items-center gap-2 text-sm text-sky-950">
          <EyeOff className="h-4 w-4 shrink-0" aria-hidden />
          الأسئلة هنا مجهولة تماماً: لا اسم ولا هوية، ولا يوجد ما يربط السؤال بطالب.
        </p>
        <span className="chip bg-white text-ink-700" role="status">
          <span className="relative me-1 flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
          </span>
          تحديث مباشر
        </span>
      </div>

      <section aria-label="قائمة الأسئلة">
        <SectionTitle
          icon={MessageCircleQuestion}
          title={`الأسئلة (${counts.all})`}
          hint="يمكنك تعليم السؤال أو حذفه نهائياً؛ المحذوف لا يعود للظهور (تُحفظ نسخة أرشيفية في النظام)."
        />
        <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist" aria-label="تصفية الأسئلة">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={`rounded-xl border px-3 py-1.5 text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${filter === item.key ? "border-sky-500 bg-sky-700 text-white" : "border-ink-200 bg-white text-ink-700 hover:bg-ink-50"}`}
              data-testid={`anon-filter-${item.key}`}
            >
              {item.label} <span className="ltr">({item.count})</span>
            </button>
          ))}
          <span className="flex-1" />
          <DeleteAllButton count={counts.all} question="حذف كل أسئلة هذه المجموعة نهائياً؟" label="حذف الكل" testId="anon-delete-all" onConfirm={deleteAll} />
        </div>

        {error && !questions ? (
          <p className="rounded-lg bg-red-700 p-3 text-sm text-white" role="alert">
            {error}
          </p>
        ) : questions === null ? (
          <p className="flex items-center justify-center gap-2 p-6 text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={MessageCircleQuestion}
            tone="sky"
            title={filter === "new" ? "لا أسئلة جديدة الآن" : "لا توجد أسئلة هنا"}
            text="عندما يرسل أحد طلبتك سؤالاً مجهولاً سيظهر هنا فوراً، دون اسمه."
          />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {visible.map((question) => {
              const isNew = question.status === "new";
              const justArrived = fresh.has(question.id);
              return (
                <li
                  key={question.id}
                  className={`flex flex-col gap-3 rounded-2xl border p-4 ${isNew ? "border-amber-300 border-s-4 border-s-amber-700 bg-white" : question.status === "answered" ? "border-emerald-300 border-s-4 border-s-emerald-700 bg-white" : "border-ink-200 bg-ink-50"} ${justArrived ? "ring-2 ring-amber-400" : ""}`}
                  data-testid="anon-question"
                >
                  <p className="whitespace-pre-line text-base font-bold leading-7 text-ink-900">{question.text}</p>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs text-ink-600">
                      {justArrived ? <span className="chip bg-amber-700 text-white">جديد</span> : null}
                      {question.status === "answered" ? <span className="chip bg-emerald-700 text-white">تمت الإجابة</span> : question.status === "dismissed" ? <span className="chip bg-ink-600 text-white">تم التجاهل</span> : null}
                      {timeAgo(question.createdAt, now)}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {isNew ? (
                        <>
                          <Button small tone="success" onClick={() => void setStatus(question.id, "answered")} data-testid="anon-answered">
                            <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                            تمت الإجابة
                          </Button>
                          <Button small tone="ghost" onClick={() => void setStatus(question.id, "dismissed")}>
                            تجاهل
                          </Button>
                        </>
                      ) : (
                        <Button small onClick={() => void setStatus(question.id, "new")}>
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                          إعادة كجديد
                        </Button>
                      )}
                      <DeleteItemButton testId="anon-delete" onConfirm={() => deleteOne(question.id)} />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
