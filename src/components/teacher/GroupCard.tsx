"use client";

/**
 * بطاقة مجموعة في «مركز المجموعات»: أيقونة بإطار (أو صورة المجموعة)، اسم المساق عنواناً رئيسياً وتحته اسم المجموعة/الشعبة،
 * ثم رقم المساق والمدرس، العدد، ثم «القنوات»
 * (اختصارات مباشرة إلى أدوات المجموعة، للمدرس فقط) وأزرار إضافية.
 * البطاقة كلها قابلة للنقر (مؤشر يد + تظليل عند التحويم) وتفتح مساحة المجموعة؛ أزرار الإجراءات (إخفاء/أرشفة…)
 * تمنع انتشار النقر (stopPropagation) فلا تفتح المجموعة.
 */

import { Archive, BarChart3, Video, BookOpen, CalendarCheck, FileText, MessageCircleQuestion, Users, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";

import Avatar from "@/components/Avatar";
import { type Tone } from "@/components/cards";
import IconTile from "@/components/IconTile";
import type { GroupView } from "@/lib/groupViews";
import { GROUP_PARAM } from "@/lib/navigation";

export interface Channel {
  tab: string;
  label: string;
  icon: LucideIcon;
}

/** قنوات المدرس: أدوات المحاضرة المباشرة. */
export const TEACHER_CHANNELS: readonly Channel[] = [
  { tab: "online", label: "محاضرة إلكترونية", icon: Video },
  { tab: "library", label: "المحاضرات", icon: FileText },
  { tab: "polls", label: "استطلاع", icon: BarChart3 },
  { tab: "quiz", label: "كويز", icon: Zap },
  { tab: "ask", label: "الأسئلة", icon: MessageCircleQuestion },
  { tab: "attendance", label: "الحضور", icon: CalendarCheck },
];

/** قنوات المجموعة المؤرشفة للمدرس: قراءة وتنزيل فقط. */
export const ARCHIVED_TEACHER_CHANNELS: readonly Channel[] = [
  { tab: "library", label: "المحاضرات", icon: FileText },
  { tab: "attendance", label: "الحضور وExcel", icon: CalendarCheck },
];

export function workspaceHref(base: "/teacher" | "/student", groupId: string, tab: string): string {
  return `${base}?${GROUP_PARAM}=${encodeURIComponent(groupId)}&tab=${tab}`;
}

export default function GroupCard({
  group,
  base,
  channels,
  footer,
  actions,
  highlight = false,
}: {
  group: GroupView;
  base: "/teacher" | "/student";
  channels: readonly Channel[];
  /** سطر إضافي أسفل الصف (مثل كود الانضمام). */
  footer?: ReactNode;
  /** أزرار على طرف الصف (إخفاء، أرشفة…). */
  actions?: ReactNode;
  highlight?: boolean;
}) {
  const tone = group.coverColor as Tone;
  const archived = group.status === "archived";
  const openTab = base === "/teacher" ? "library" : (channels[0]?.tab ?? "home");
  const href = workspaceHref(base, group.id, openTab);
  const router = useRouter();
  const open = (event: MouseEvent<HTMLLIElement>) => {
    /* النقر على رابط/زر/حقل داخل البطاقة له سلوكه الخاص ولا يفتح المجموعة مرتين. */
    if ((event.target as HTMLElement).closest("a,button,input,select,textarea,label,[data-no-card-click]")) return;
    router.push(href);
  };
  const stop = (event: MouseEvent | KeyboardEvent) => event.stopPropagation();
  return (
    <li
      className={`cursor-pointer p-4 transition-colors hover:bg-ink-100 focus-within:bg-ink-100 ${highlight ? "bg-white border-s-4 border-s-emerald-700" : ""}`}
      onClick={open}
      data-testid={`hub-group-${group.id}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Link href={href} className="shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400" aria-label={`فتح مجموعة ${group.name}`} tabIndex={-1}>
          {group.coverImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={group.coverImage} alt="" className="h-11 w-11 rounded-xl object-cover ring-1 ring-ink-200" loading="lazy" />
          ) : (
            <IconTile icon={archived ? Archive : BookOpen} tone={archived ? "slate" : tone} size="md" />
          )}
        </Link>

        <div className="min-w-0 flex-1 basis-56">
          <Link href={href} className="block focus:outline-none focus-visible:underline">
            <h3 className="flex items-center gap-2 truncate text-lg font-extrabold text-ink-900" data-testid="group-card-course">
              <span className="truncate">{group.courseName || group.courseCode}</span>
              {archived ? <span className="chip shrink-0 bg-ink-600 text-white">مؤرشفة</span> : null}
            </h3>
          </Link>
          <p className="truncate text-sm font-bold text-brand-800" data-testid="group-card-name">
            {group.name}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-ink-500">
            <span className="ltr font-semibold">{group.courseCode}</span>
            <span aria-hidden>·</span>
            {group.teacherAvatarUrl ? <Avatar url={group.teacherAvatarUrl} name={group.teacherName} className="h-4 w-4" /> : null}
            <span className="truncate">{group.teacherName}</span>
          </p>
        </div>

        <p className="flex items-center gap-1.5 text-sm text-ink-700" title="عدد الطلبة">
          <Users className="h-4 w-4 text-ink-400" aria-hidden />
          <span className="ltr font-semibold">{group.studentCount}</span>
        </p>

        {actions ? (
          <div className="flex items-center gap-2" onClick={stop} onKeyDown={stop} data-no-card-click>
            {actions}
          </div>
        ) : null}
      </div>

      {channels.length > 0 ? (
      <nav className="mt-3 flex flex-wrap gap-1.5 ps-[3.75rem]" aria-label={`قنوات ${group.name}`}>
        {channels.map((channel) => {
          const Icon = channel.icon;
          return (
            <Link
              key={channel.tab}
              href={workspaceHref(base, group.id, channel.tab)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-brand-500 to-brand-800 px-3 py-1.5 text-xs font-bold text-white shadow-sm shadow-brand-900/30 transition duration-150 hover:-translate-y-0.5 hover:brightness-110 hover:shadow-glow focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-300"
            >
              <Icon className="h-3.5 w-3.5 text-white" aria-hidden strokeWidth={1.9} />
              {channel.label}
            </Link>
          );
        })}
      </nav>
      ) : null}
      {footer ? (
        <div className="mt-3 ps-[3.75rem]" onClick={stop} data-no-card-click>
          {footer}
        </div>
      ) : null}
    </li>
  );
}
