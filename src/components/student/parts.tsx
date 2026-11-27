"use client";

import { BookOpen, Sparkles } from "lucide-react";

import type { MasteryStatus, Percent } from "@/types/edumaster";
import { MASTERY_LABELS } from "@/lib/labels";

export function masteryColor(score: Percent): string {
  if (score >= 80) return "#10b981";
  if (score >= 50) return "#f59e0b";
  return "#ef4444";
}

/* على الأسطح الفاتحة: شارة صلبة غامقة بنص أبيض. وعلى البطاقات الغامقة: شارة بيضاء بنص غامق ليبقى التباين عالياً. */
const STATUS_STYLES: Record<MasteryStatus, string> = {
  mastered: "bg-emerald-700 text-white",
  partial: "bg-amber-700 text-white",
  gap: "bg-red-700 text-white",
  unassessed: "bg-ink-600 text-white",
};

const STATUS_STYLES_ON_DARK: Record<MasteryStatus, string> = {
  mastered: "bg-white text-emerald-800",
  partial: "bg-white text-amber-800",
  gap: "bg-white text-red-800",
  unassessed: "bg-white text-ink-700",
};

export function StatusChip({ status, score, onDark = false }: { status: MasteryStatus; score?: Percent | null; onDark?: boolean }) {
  return (
    <span className={`chip shadow-sm ${(onDark ? STATUS_STYLES_ON_DARK : STATUS_STYLES)[status]}`}>
      {MASTERY_LABELS[status]}
      {typeof score === "number" ? <span className="ltr"> {score}%</span> : null}
    </span>
  );
}

/** شريط إتقان بخط الهدف (80) وعلامة الإتقان السابق. */
export function MasteryBar({
  value,
  previous,
  target = 80,
  label,
  height = "h-3",
}: {
  value: Percent;
  previous?: Percent | null;
  target?: Percent;
  label?: string;
  height?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div>
      {label ? (
        <div className="mb-1 flex items-center justify-between text-xs">
          <span className="font-semibold text-ink-700">{label}</span>
          <span className="ltr font-bold" style={{ color: masteryColor(clamped) }}>
            {clamped}%
          </span>
        </div>
      ) : null}
      <div
        className={`relative ${height} w-full rounded-full bg-ink-200/90 ring-1 ring-inset ring-black/5`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-label={label ?? "مستوى الإتقان"}
      >
        <div
          className="absolute inset-y-0 start-0 rounded-full transition-all duration-700"
          style={{ width: `${clamped}%`, backgroundColor: masteryColor(clamped) }}
        />
        <div className="absolute -inset-y-1 w-0.5 bg-ink-700/70" style={{ insetInlineStart: `${target}%` }} title={`حد الإتقان ${target}%`} />
        {typeof previous === "number" ? (
          <div
            className="absolute -inset-y-1 w-1 rounded bg-brand-600"
            style={{ insetInlineStart: `${Math.max(0, Math.min(100, previous))}%` }}
            title={`إتقانك السابق ${previous}%`}
          />
        ) : null}
      </div>
    </div>
  );
}

export function PageChips({ pages, lecture }: { pages: readonly number[]; lecture?: string }) {
  if (pages.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <BookOpen className="h-3.5 w-3.5 text-brand-600" aria-hidden />
      {lecture ? <span className="text-xs text-ink-600">{lecture}</span> : null}
      {pages.map((page) => (
        <span key={page} className="chip ltr bg-brand-700 text-white">
          ص. {page}
        </span>
      ))}
    </span>
  );
}

export function EngineBadge({ engine, provider }: { engine: "ai" | "offline"; provider?: string | null }) {
  return engine === "ai" ? (
    <span className="chip bg-violet-700 text-white">
      <Sparkles className="h-3 w-3" aria-hidden />
      ذكاء اصطناعي{provider ? `: ${provider}` : ""}
    </span>
  ) : (
    <span className="chip bg-ink-600 text-white">محرك محلي</span>
  );
}

export function Panel({ title, icon, children, className = "" }: { title?: string; icon?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card p-4 ${className}`}>
      {title ? (
        <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-ink-900">
          {icon}
          {title}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

export async function postJson(
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>,
  path: string,
  body: unknown,
): Promise<Response> {
  return apiFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
