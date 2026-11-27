"use client";

/** بطاقة حالة المحاضرة الإلكترونية (مشتركة بين المدرس والطالب): لون واضح لكل حالة ونقطة نابضة أثناء البث. */

import { CalendarClock, CircleSlash, Video, VideoOff } from "lucide-react";
import type { ReactNode } from "react";

import type { OnlineLectureView } from "@/lib/onlineLecture";

const WHEN = new Intl.DateTimeFormat("ar", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

export function whenLabel(value: string | null): string {
  return value ? WHEN.format(new Date(value)) : "";
}

const STATUS = {
  live: { label: "المحاضرة جارية الآن", tone: "border-rose-900/50 bg-gradient-to-br from-rose-600 via-rose-800 to-rose-950", dot: "bg-white", icon: Video, iconTone: "bg-white/20 ring-1 ring-inset ring-white/40" },
  scheduled: { label: "محاضرة مجدولة", tone: "border-amber-900/50 bg-gradient-to-br from-amber-600 via-amber-700 to-orange-900", dot: "bg-white", icon: CalendarClock, iconTone: "bg-white/20 ring-1 ring-inset ring-white/40" },
  ended: { label: "انتهت المحاضرة", tone: "border-ink-900/50 bg-gradient-to-br from-ink-600 via-ink-700 to-ink-900", dot: "bg-white/70", icon: VideoOff, iconTone: "bg-white/20 ring-1 ring-inset ring-white/40" },
  none: { label: "لا توجد محاضرة إلكترونية", tone: "border-brand-900/50 bg-gradient-to-br from-brand-500 via-brand-700 to-brand-900", dot: "bg-white/70", icon: CircleSlash, iconTone: "bg-white/20 ring-1 ring-inset ring-white/40" },
} as const;

export default function OnlineLectureCard({ lecture, children, hint }: { lecture: OnlineLectureView | null; children?: ReactNode; hint?: string }) {
  const key = lecture ? lecture.status : "none";
  const style = STATUS[key];
  const Icon = style.icon;
  return (
    <section className={`rounded-3xl border-2 p-5 text-white shadow-lift sm:p-6 ${style.tone}`} aria-live="polite" data-testid="online-card" data-status={key}>
      <div className="flex flex-wrap items-center gap-4">
        <span className={`inline-flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg ${style.iconTone}`} aria-hidden>
          <Icon className="h-8 w-8" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-extrabold text-white/90">
            <span className="relative inline-flex h-3 w-3">
              {key === "live" ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" /> : null}
              <span className={`relative inline-flex h-3 w-3 rounded-full ${style.dot}`} />
            </span>
            {style.label}
          </p>
          <h2 className="mt-1 truncate text-2xl font-extrabold text-white">{lecture ? lecture.title : "لم يُحدَّد موعد بعد"}</h2>
          <p className="mt-0.5 text-sm text-white/85">
            {lecture?.status === "live" && lecture.startedAt ? `بدأت ${whenLabel(lecture.startedAt)}` : null}
            {lecture?.status === "scheduled" ? (lecture.scheduledAt ? `الموعد: ${whenLabel(lecture.scheduledAt)}` : "لم يُحدَّد موعد؛ سيبدأها المدرس عندما يكون جاهزاً") : null}
            {lecture?.status === "ended" && lecture.endedAt ? `انتهت ${whenLabel(lecture.endedAt)}` : null}
            {!lecture ? (hint ?? "") : null}
          </p>
        </div>
        {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
      </div>
    </section>
  );
}
