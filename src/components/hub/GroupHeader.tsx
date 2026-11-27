"use client";

/** رأس مساحة المجموعة: الاسم والمساق والعدد مع رابط العودة إلى مركز المجموعات. يعمل للمدرس والطالب. */

import { ArrowRight, Users } from "lucide-react";
import Link from "next/link";

import { TONE_STYLES, type Tone } from "@/components/cards";
import { SidebarToggleOnDark } from "@/components/ShellContext";
import { useGroups } from "@/components/useGroups";
import type { GroupView } from "@/lib/groupViews";

export function useGroupById(groupId: string | null): { group: GroupView | null; loading: boolean } {
  const { groups } = useGroups();
  if (!groupId) return { group: null, loading: false };
  if (!groups) return { group: null, loading: true };
  return { group: groups.find((item) => item.id === groupId) ?? null, loading: false };
}

/**
 * `pinned`: الشريط يُعرض كأول شريط مثبّت في أعلى الصفحة (مساحة الطالب): يحمل زر الشريط الجانبي ولا يترك هامشاً سفلياً
 * (يتولى الحاوية المثبّتة التباعد).
 */
export default function GroupHeader({ groupId, hubHref, pinned = false }: { groupId: string; hubHref: string; pinned?: boolean }) {
  const { group, loading } = useGroupById(groupId);
  if (loading) return <div className={`${pinned ? "" : "mb-4 "}h-14 animate-pulse rounded-2xl bg-ink-100`} aria-hidden />;
  if (!group) {
    return (
      <div className={`${pinned ? "" : "mb-4 "}flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-900 bg-gradient-to-br from-amber-600 to-orange-900 p-3 text-sm text-white`} role="alert">
        هذه المجموعة غير متاحة لحسابك.
        <Link href={hubHref} className="inline-flex items-center gap-1 font-bold text-white hover:underline">
          <ArrowRight className="h-4 w-4" aria-hidden />
          كل المجموعات
        </Link>
      </div>
    );
  }
  const style = TONE_STYLES[group.coverColor as Tone];
  return (
    <div className={`${pinned ? "" : "mb-4 "}flex flex-wrap items-center gap-3 rounded-2xl border p-3 shadow-lift ${style.card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")}`} data-testid="group-header">
      {pinned ? <SidebarToggleOnDark /> : null}
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white ring-1 ring-inset ring-white/40" aria-hidden>
        <Users className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`truncate text-base font-extrabold ${style.title}`}>{group.name}</p>
        <p className="truncate text-xs text-white/85">
          <span className="ltr inline-block font-semibold">{group.courseCode}</span> — {group.courseName} · <span className="ltr">{group.studentCount}</span> طالباً
        </p>
      </div>
      <Link href={hubHref} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-ink-800 shadow-sm hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        كل المجموعات
      </Link>
    </div>
  );
}
