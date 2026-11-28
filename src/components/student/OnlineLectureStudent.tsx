"use client";

/**
 * «المحاضرة الإلكترونية» للطالب: حالة المحاضرة بوضوح، وزر «ادخل Google Meet» يظهر أثناء البث فقط (يفتح في تبويب جديد).
 * تتحدّث الصفحة فور وصول إشعار بدء المحاضرة (حدث لحظي) وتستطلع كل 10 ثوانٍ احتياطاً.
 */

import { ExternalLink, Info, Video } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/cards";
import OnlineLectureCard from "@/components/OnlineLectureCard";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Spinner } from "@/components/ui";
import { useGroups } from "@/components/useGroups";
import { useRealtimeRefresh } from "@/components/useRealtimeRefresh";
import { useVisiblePolling } from "@/components/useVisiblePolling";
import type { OnlineLectureView } from "@/lib/onlineLecture";
import { GROUP_PARAM } from "@/lib/navigation";

const POLL_MS = 10_000;

export default function OnlineLectureStudent() {
  const { apiFetch } = useSession();
  const { groups } = useGroups();
  const preferred = useSearchParams().get(GROUP_PARAM);
  const [sectionId, setSectionId] = useState("");
  const [lecture, setLecture] = useState<OnlineLectureView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!groups) return;
    setSectionId((current) => (groups.some((group) => group.id === current) ? current : (groups.find((group) => group.id === preferred)?.id ?? groups[0]?.id ?? "")));
  }, [groups, preferred]);

  const load = useCallback(async () => {
    if (!sectionId) return;
    try {
      const result = await readResult<{ lecture: OnlineLectureView | null }>(await apiFetch(`/api/online-lecture?sectionId=${encodeURIComponent(sectionId)}`));
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل المحاضرة الإلكترونية");
      setLecture(result.data.lecture);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل المحاضرة الإلكترونية");
    } finally {
      setLoaded(true);
    }
  }, [apiFetch, sectionId]);

  useEffect(() => {
    setLoaded(false);
    void load();
  }, [load]);
  useVisiblePolling(() => void load(), POLL_MS);
  useRealtimeRefresh(() => void load(), ["notification"]);

  if (groups === null) {
    return (
      <p className="flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ التحميل…
      </p>
    );
  }
  if (groups.length === 0) {
    return <EmptyState icon={Video} tone="rose" title="لا توجد مجموعة بعد" text="انضم إلى مجموعة بكود الدكتور لتظهر محاضراتها الإلكترونية هنا." actionLabel="كل المجموعات" actionHref="/student" />;
  }
  const group = groups.find((item) => item.id === sectionId);

  return (
    <div className="space-y-4" data-testid="online-student">
      {groups.length > 1 && group ? (
        <label className="block text-sm">
          <span className="mb-1 block font-semibold text-ink-700">المجموعة</span>
          <select value={sectionId} onChange={(event) => setSectionId(event.target.value)} className="min-w-56 rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-200">
            {groups.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} — {item.courseCode}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {error ? (
        <p className="card p-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : !loaded ? (
        <p className="flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
          <Spinner /> جارٍ التحميل…
        </p>
      ) : (
        <OnlineLectureCard lecture={lecture} hint="سيضيف المدرس رابط المحاضرة هنا، وسيصلك إشعار وصوت عند بدئها.">
          {lecture?.status === "live" && lecture.meetUrl ? (
            <a
              href={lecture.meetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-base font-extrabold text-rose-800 shadow-lg transition hover:-translate-y-0.5 hover:bg-rose-50 hover:shadow-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-white/60"
              data-testid="join-meet"
            >
              <Video className="h-5 w-5" aria-hidden /> ادخل Google Meet <ExternalLink className="h-4 w-4 opacity-80" aria-hidden />
            </a>
          ) : null}
        </OnlineLectureCard>
      )}

      <p className="flex items-start gap-2 rounded-xl bg-white/70 p-3 text-xs leading-6 text-ink-600 ring-1 ring-ink-200">
        <Info className="mt-1 h-3.5 w-3.5 shrink-0" aria-hidden />
        يفتح Google Meet في تبويب جديد (جوجل لا تسمح بتضمين الاجتماع داخل موقع آخر). ادخل بحساب Google الخاص بك، وأبقِ هذا التبويب مفتوحاً لتصلك الكويزات والاستطلاعات.
      </p>
    </div>
  );
}
