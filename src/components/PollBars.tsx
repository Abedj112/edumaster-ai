"use client";

import type { PollOptionResult } from "@/lib/polls";

/** أشرطة نتائج الاستطلاع (عدد + نسبة) — مشتركة بين لوحة المدرس وواجهة الطالب. */
export default function PollBars({ options, highlightId = null }: { options: readonly PollOptionResult[]; highlightId?: string | null }) {
  const top = Math.max(0, ...options.map((option) => option.votes));
  return (
    <ul className="space-y-2" aria-label="نتائج الاستطلاع">
      {options.map((option) => {
        const leading = top > 0 && option.votes === top;
        return (
          <li key={option.id}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className={`min-w-0 break-words ${leading ? "font-extrabold text-ink-900" : "font-semibold text-ink-700"}`}>
                {option.text}
                {highlightId === option.id ? <span className="chip ms-2 bg-brand-700 text-white">صوتك</span> : null}
              </span>
              <span className="ltr shrink-0 text-xs font-bold text-ink-600">
                {option.votes} · {option.percent}%
              </span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={option.percent} aria-valuemin={0} aria-valuemax={100} aria-label={option.text}>
              <div className={`h-full rounded-full transition-[width] duration-500 ${leading ? "bg-brand-600" : "bg-sky-300"}`} style={{ width: `${option.percent}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
