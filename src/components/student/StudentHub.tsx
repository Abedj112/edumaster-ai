"use client";

/**
 * مركز مجموعات الطالب (أول شاشة بعد الدخول): صفوف المجموعات النشطة وقنواتها، والانضمام بالكود.
 * بعد نهاية الفصل: المجموعة التي يؤرشفها المدرس تنتقل إلى «الأرشيف» (قراءة فقط)، ويستطيع الطالب إزالة أي مجموعة
 * من قائمته الشخصية (إخفاء) واسترجاعها لاحقاً؛ الإخفاء لا يحذف شيئاً ولا يؤثر على غيره.
 */

import { Archive, EyeOff, GraduationCap, Undo2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/cards";
import GroupCard from "@/components/hub/GroupCard";
import { readResult, useSession } from "@/components/session/SessionProvider";
import GroupsBar, { type JoinNotice } from "@/components/student/GroupsBar";
import { Button, Spinner, useToast } from "@/components/ui";
import { invalidateGroups, useGroups } from "@/components/useGroups";
import type { GroupView } from "@/lib/groupViews";

/** بطاقة الطالب بلا صف قنوات: البطاقة كلها تفتح «دراستي» داخل المجموعة. */
const NO_CHANNELS: readonly never[] = [];

export default function StudentHub({ initialCode, notice }: { initialCode: string | null; notice: JoinNotice }) {
  const { user, apiFetch } = useSession();
  const toast = useToast();
  const { groups, error, reload } = useGroups();
  const [busy, setBusy] = useState<string | null>(null);

  const active = (groups ?? []).filter((group) => group.status !== "archived" && !group.hidden);
  const archived = (groups ?? []).filter((group) => group.status === "archived" && !group.hidden);
  const hidden = (groups ?? []).filter((group) => group.hidden);
  const none = groups !== null && groups.length === 0;

  const setHidden = async (group: GroupView, action: "hide" | "unhide") => {
    setBusy(group.id);
    try {
      const result = await readResult<{ hidden: boolean }>(await apiFetch(`/api/groups/${encodeURIComponent(group.id)}/membership`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }));
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر تحديث قائمتك");
        return;
      }
      toast.success(action === "hide" ? "أُزيلت من قائمتك. تجدها في «المخفية» وتستطيع إعادتها" : "عادت المجموعة إلى قائمتك");
      invalidateGroups();
      await reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="student-hub">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900 sm:text-3xl">أهلاً {user?.displayName}</h1>
          <p className="mt-1 text-sm text-ink-500">{none ? "ابدأ بالانضمام إلى مجموعة دكتورك." : "اختر مجموعة لتفتح محاضراتها واستطلاعاتها وأدواتها."}</p>
        </div>
      </div>

      <GroupsBar initialCode={initialCode} notice={notice} onJoined={() => undefined} hubMode />

      {error && !groups ? (
        <p className="card p-4 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {!groups && !error ? (
        <p className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
          <Spinner className="h-5 w-5" /> جارٍ تحميل مجموعاتك…
        </p>
      ) : null}

      {none ? <EmptyState icon={GraduationCap} tone="violet" title="لم تنضم إلى مجموعة بعد" text="اكتب كود الانضمام الذي أعطاك إياه الدكتور، وستظهر هنا مجموعتك بمحاضراتها وأدواتها فوراً." /> : null}
      {groups && groups.length > 0 && active.length === 0 ? <p className="card p-4 text-sm text-ink-600">لا توجد مجموعات نشطة في قائمتك حالياً.</p> : null}

      {active.length > 0 ? (
        <ul className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-200 bg-white" aria-label="مجموعاتي">
          {active.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              base="/student"
              channels={NO_CHANNELS}
              actions={
                <Button tone="ghost" small busy={busy === group.id} onClick={() => void setHidden(group, "hide")} aria-label={`إزالة ${group.name} من قائمتي`} data-testid={`hide-${group.id}`}>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden /> إخفاء
                </Button>
              }
            />
          ))}
        </ul>
      ) : null}

      {archived.length > 0 ? (
        <details className="rounded-2xl border border-ink-200 bg-white" data-testid="student-archive" open={active.length === 0}>
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 text-sm font-bold text-ink-700 [&::-webkit-details-marker]:hidden">
            <Archive className="h-4 w-4 text-ink-400" aria-hidden /> الأرشيف — مجموعات انتهى فصلها ({archived.length})
          </summary>
          <ul className="divide-y divide-ink-100 border-t border-ink-100" aria-label="المجموعات المؤرشفة">
            {archived.map((group) => (
              <GroupCard
                key={group.id}
                group={group}
                base="/student"
                channels={NO_CHANNELS}
                actions={
                  <Button tone="ghost" small busy={busy === group.id} onClick={() => void setHidden(group, "hide")} aria-label={`إزالة ${group.name} من قائمتي`} data-testid={`hide-${group.id}`}>
                    <EyeOff className="h-3.5 w-3.5" aria-hidden /> إزالة من قائمتي
                  </Button>
                }
              />
            ))}
          </ul>
        </details>
      ) : null}

      {hidden.length > 0 ? (
        <details className="rounded-2xl border border-ink-200 bg-white" data-testid="student-hidden">
          <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 text-sm font-bold text-ink-700 [&::-webkit-details-marker]:hidden">
            <EyeOff className="h-4 w-4 text-ink-400" aria-hidden /> المخفية من قائمتي ({hidden.length})
          </summary>
          <ul className="divide-y divide-ink-100 border-t border-ink-100">
            {hidden.map((group) => (
              <li key={group.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-ink-800">{group.courseName || group.courseCode}</p>
                  <p className="truncate text-xs font-semibold text-ink-600">{group.name}</p>
                  <p className="truncate text-xs text-ink-500">
                    <span className="ltr">{group.courseCode}</span>
                    {group.status === "archived" ? " · مؤرشفة" : ""}
                  </p>
                </div>
                <Button small busy={busy === group.id} onClick={() => void setHidden(group, "unhide")} data-testid={`unhide-${group.id}`}>
                  <Undo2 className="h-3.5 w-3.5" aria-hidden /> إعادة إلى قائمتي
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <p className="text-xs text-ink-500">
        إخفاء مجموعة من قائمتك لا يحذف بياناتها ولا يؤثر على زملائك. <Link href="/knowledge-map" className="font-semibold text-brand-700 hover:underline">الخريطة المعرفية</Link>
      </p>
    </div>
  );
}
