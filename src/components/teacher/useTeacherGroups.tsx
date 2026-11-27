"use client";

import { Users } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { EmptyState, TONE_STYLES, type Tone } from "@/components/cards";
import { useGroups } from "@/components/useGroups";
import { Spinner } from "@/components/ui";
import type { GroupView } from "@/lib/groupViews";
import { GROUP_PARAM } from "@/lib/navigation";

/** مجموعة المساحة الحالية من الرابط (?g=) إن وُجدت. */
export function useGroupParam(): string | null {
  return useSearchParams().get(GROUP_PARAM);
}

/** المجموعة الابتدائية للوحة: مجموعة الرابط إن كانت ضمن القائمة وإلا الأولى. */
export function pickInitialGroup(groups: readonly GroupView[], preferred: string | null): string {
  return groups.find((group) => group.id === preferred)?.id ?? groups[0]?.id ?? "";
}

/** مجموعات المدرس (للكويز والحضور) من المخزن المشترك. */
export function useTeacherGroups(): { groups: GroupView[] | null; error: string | null; reload: () => Promise<void> } {
  return useGroups();
}

/** حالات التحميل/الخطأ/عدم وجود مجموعات؛ تعيد null عندما تتوفر مجموعات ويمكن المتابعة. */
export function GroupsGate({ groups, error }: { groups: GroupView[] | null; error: string | null }) {
  if (error && !groups) {
    return (
      <div className="card p-5 text-sm text-red-700" role="alert">
        {error}
      </div>
    );
  }
  if (!groups) {
    return (
      <div className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ التحميل…
      </div>
    );
  }
  if (groups.length === 0) {
    return <EmptyState icon={Users} tone="violet" title="أنشئ مجموعة أولاً" text="هذه الأداة تعمل على مجموعة من طلابك. أنشئ مجموعة وشارك كودها ليبدأ الطلاب بالانضمام." actionLabel="إنشاء مجموعة" actionHref="/teacher?tab=groups" />;
  }
  return null;
}

/** اختيار المجموعة كبطاقات صغيرة ملونة. */
export function GroupPicker({ groups, value, onChange }: { groups: GroupView[]; value: string; onChange: (id: string) => void }) {
  const locked = useGroupParam();
  const lockedGroup = locked ? groups.find((group) => group.id === locked) : undefined;
  if (groups.length === 1 || lockedGroup) {
    const only = lockedGroup ?? groups[0]!;
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-ink-600">المجموعة:</span>
        <span className={`chip ${TONE_STYLES[only.coverColor as Tone].icon}`}>{only.name}</span>
        <span className="text-xs text-ink-500">{only.courseCode}</span>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="اختر المجموعة">
      {groups.map((group) => {
        const style = TONE_STYLES[group.coverColor as Tone];
        const active = group.id === value;
        return (
          <button
            key={group.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(group.id)}
            className={`rounded-xl border px-3 py-2 text-start text-sm font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${active ? style.selected : style.card}`}
          >
            <span className="block">{group.name}</span>
            <span className="block text-[11px] font-normal text-white/85">
              {group.courseCode} · <span className="ltr">{group.studentCount}</span> طالباً
            </span>
          </button>
        );
      })}
    </div>
  );
}
