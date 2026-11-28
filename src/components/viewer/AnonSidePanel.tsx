"use client";

/**
 * لوحة جانبية بأسئلة الطلبة المجهولة أثناء عرض المحاضرة (للمدرس): مرتّبة من الأقدم إلى الأحدث، تصل لحظياً (SSE + استطلاع
 * احتياطي) ويعلّمها المدرس «أُجيب» أو «تجاهل» بنقرة، أو يحذفها نهائياً (سؤالاً أو «حذف الكل») بتأكيد سريع. بلا أي اسم أو هوية. تعمل بجانب المحتوى بلا إخفائه.
 */

import { CheckCheck, EyeOff, MessageCircleQuestion } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DeleteAllButton, DeleteItemButton } from "@/components/DeleteControls";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import type { AnonQuestionView } from "@/lib/anonQuestions";

const POLL_MS = 4000;

function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return "الآن";
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `منذ ${minutes} د` : `منذ ${Math.round(minutes / 60)} س`;
}

export default function AnonSidePanel({ sectionId, onCount }: { sectionId: string; onCount?: (newCount: number) => void }) {
  const { apiFetch } = useSession();
  const [questions, setQuestions] = useState<AnonQuestionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seq = useRef(0);
  const countCb = useRef(onCount);
  countCb.current = onCount;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const result = await readResult<{ questions: AnonQuestionView[] }>(await apiFetch(`/api/anon-questions?sectionId=${encodeURIComponent(sectionId)}`));
      if (mine !== seq.current) return;
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل الأسئلة");
      setQuestions(result.data.questions);
      setError(null);
      countCb.current?.(result.data.questions.filter((item) => item.status === "new").length);
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : "تعذّر تحميل الأسئلة");
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setQuestions(null);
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

  const mark = async (id: string, status: "answered" | "dismissed") => {
    setQuestions((current) => (current ? current.map((item) => (item.id === id ? { ...item, status } : item)) : current));
    try {
      await apiFetch(`/api/anon-questions/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
    } finally {
      void load();
    }
  };

  const deleteOne = async (id: string): Promise<void> => {
    try {
      const response = await apiFetch(`/api/anon-questions/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (response.ok) setQuestions((current) => (current ? current.filter((item) => item.id !== id) : current));
    } finally {
      void load();
    }
  };

  const deleteAll = async (): Promise<void> => {
    try {
      const response = await apiFetch(`/api/anon-questions?sectionId=${encodeURIComponent(sectionId)}`, { method: "DELETE" });
      if (response.ok) setQuestions([]);
    } finally {
      void load();
    }
  };

  const pending = useMemo(() => (questions ?? []).filter((item) => item.status === "new").sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [questions]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="side-questions">
      <div className="flex items-center justify-between gap-2 border-b border-ink-200 px-3 py-2.5">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink-900">
          <MessageCircleQuestion className="h-4 w-4 text-brand-600" aria-hidden />
          أسئلة الطلبة في المحاضرة
        </h3>
        <span className="chip bg-brand-700 text-white" role="status" aria-live="polite">
          <span className="ltr">{pending.length}</span> جديد
        </span>
      </div>
      <p className="flex items-center gap-1.5 border-b border-ink-100 px-3 py-1.5 text-[11px] text-ink-500">
        <EyeOff className="h-3 w-3 shrink-0" aria-hidden />
        مجهولة تماماً — تصلك لحظياً ومرتبة بالأقدم أولاً.
      </p>
      {questions && questions.length > 0 ? (
        <div className="flex justify-end border-b border-ink-100 px-3 py-1.5">
          <DeleteAllButton count={questions.length} question="حذف كل أسئلة المجموعة نهائياً؟" label="حذف الكل" testId="side-delete-all" onConfirm={deleteAll} />
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && !questions ? (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {questions && pending.length === 0 ? <p className="py-6 text-center text-sm text-ink-500">لا توجد أسئلة جديدة الآن.</p> : null}
        <ol className="space-y-2">
          {pending.map((question, index) => (
            <li key={question.id} className="rounded-xl border border-sky-300 border-t-4 border-t-sky-700 bg-white p-3" data-testid="side-question">
              <div className="mb-1 flex items-center justify-between text-[11px] text-ink-500">
                <span className="ltr font-bold">#{index + 1}</span>
                <span>{ago(question.createdAt, now)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-900">{question.text}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => void mark(question.id, "answered")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                  أُجيب
                </button>
                <button type="button" onClick={() => void mark(question.id, "dismissed")} className="rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-xs font-bold text-ink-600 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
                  تجاهل
                </button>
                <DeleteItemButton testId="side-delete" label="حذف" onConfirm={() => deleteOne(question.id)} />
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
