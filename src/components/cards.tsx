"use client";

/**
 * نظام البطاقات الملونة الغامقة: بطاقات مربعة أو مستطيلة كبيرة سهلة النقر،
 * بتدرّجات عميقة غنية (على غرار زر «فتح») ونص أبيض عالي التباين، ترتفع قليلاً عند المرور وتتوهّج بحلقة وعلامة صح عند التحديد.
 */

import { CheckCircle2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import IconTile from "@/components/IconTile";

export const TONES = ["sky", "emerald", "amber", "rose", "violet", "teal"] as const;
export type Tone = (typeof TONES)[number];

interface ToneStyle {
  /** خلفية البطاقة وحدودها وحالة المرور. */
  card: string;
  /** حالة التحديد. */
  selected: string;
  /** دائرة الأيقونة. */
  icon: string;
  /** نص العنوان. */
  title: string;
  /** لون ثانوي (مؤشرات، حدود تفاصيل). */
  accent: string;
  /** تدرّج غلاف المجموعة. */
  gradient: string;
  /** عينة اللون في أداة الاختيار. */
  swatch: string;
}

/* كل الأصناف حرفية كي يلتقطها Tailwind عند البناء.
   الألوان غامقة غنية على غرار زر «فتح»: تدرّج من لون عميق إلى أعمق، نص أبيض، وأيقونة زجاجية بيضاء. */
export const TONE_STYLES: Record<Tone, ToneStyle> = {
  sky: {
    card: "border-sky-900/50 bg-gradient-to-br from-sky-600 via-sky-700 to-sky-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-sky-600 via-sky-700 to-sky-900 text-white ring-4 ring-sky-400/70 shadow-lift",
    icon: "bg-sky-700 text-white",
    title: "text-white",
    accent: "text-sky-800",
    gradient: "from-sky-600 via-sky-700 to-sky-900",
    swatch: "bg-sky-700",
  },
  emerald: {
    card: "border-emerald-900/50 bg-gradient-to-br from-emerald-600 via-emerald-700 to-emerald-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-emerald-600 via-emerald-700 to-emerald-900 text-white ring-4 ring-emerald-400/70 shadow-lift",
    icon: "bg-emerald-700 text-white",
    title: "text-white",
    accent: "text-emerald-800",
    gradient: "from-emerald-600 via-emerald-700 to-emerald-900",
    swatch: "bg-emerald-700",
  },
  amber: {
    card: "border-amber-900/50 bg-gradient-to-br from-amber-600 via-amber-700 to-orange-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-amber-600 via-amber-700 to-orange-900 text-white ring-4 ring-amber-400/70 shadow-lift",
    icon: "bg-amber-700 text-white",
    title: "text-white",
    accent: "text-amber-800",
    gradient: "from-amber-600 via-amber-700 to-orange-900",
    swatch: "bg-amber-700",
  },
  rose: {
    card: "border-rose-900/50 bg-gradient-to-br from-rose-600 via-rose-700 to-rose-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-rose-600 via-rose-700 to-rose-900 text-white ring-4 ring-rose-400/70 shadow-lift",
    icon: "bg-rose-700 text-white",
    title: "text-white",
    accent: "text-rose-800",
    gradient: "from-rose-600 via-rose-700 to-rose-900",
    swatch: "bg-rose-700",
  },
  violet: {
    card: "border-violet-900/50 bg-gradient-to-br from-violet-600 via-violet-700 to-violet-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-violet-600 via-violet-700 to-violet-900 text-white ring-4 ring-violet-400/70 shadow-lift",
    icon: "bg-violet-700 text-white",
    title: "text-white",
    accent: "text-violet-800",
    gradient: "from-violet-600 via-violet-700 to-violet-900",
    swatch: "bg-violet-700",
  },
  teal: {
    card: "border-brand-900/50 bg-gradient-to-br from-brand-500 via-brand-700 to-brand-900 text-white hover:-translate-y-0.5 hover:brightness-110 hover:shadow-lift",
    selected: "border-white bg-gradient-to-br from-brand-500 via-brand-700 to-brand-900 text-white ring-4 ring-brand-400/70 shadow-lift",
    icon: "bg-brand-700 text-white",
    title: "text-white",
    accent: "text-brand-800",
    gradient: "from-brand-500 via-brand-700 to-brand-900",
    swatch: "bg-brand-700",
  },
};

export function toneAt(index: number): Tone {
  return TONES[((index % TONES.length) + TONES.length) % TONES.length] ?? "sky";
}

export function isTone(value: unknown): value is Tone {
  return typeof value === "string" && (TONES as readonly string[]).includes(value);
}

/** شبكة بطاقات متجاوبة: عمود واحد على الهاتف، عمودان على الأجهزة اللوحية، ثلاثة على الشاشات الواسعة. */
export function CardGrid({ children, className = "", cols = "default" }: { children: ReactNode; className?: string; cols?: "default" | "wide" | "narrow" }) {
  const layout =
    cols === "wide" ? "grid-cols-1 sm:grid-cols-2" : cols === "narrow" ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3";
  return <ul className={`grid gap-4 ${layout} ${className}`}>{children}</ul>;
}

interface ToneCardProps {
  tone: Tone;
  icon?: LucideIcon;
  title: ReactNode;
  subtitle?: ReactNode;
  /** شريط/شارات أسفل العنوان. */
  meta?: ReactNode;
  /** عناصر أسفل البطاقة (شريط تقدم مثلاً). */
  footer?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  href?: string;
  /** الحجم: large للبطاقات الرئيسية (اختيار المفهوم)، regular للعادية. */
  size?: "regular" | "large";
  testId?: string;
  ariaLabel?: string;
}

/** بطاقة ملوّنة قابلة للنقر (زر أو رابط) بحجم يسهل الضغط عليه. */
export function ToneCard({ tone, icon: Icon, title, subtitle, meta, footer, selected = false, disabled = false, onClick, href, size = "regular", testId, ariaLabel }: ToneCardProps) {
  const style = TONE_STYLES[tone];
  const base = `group relative flex h-full w-full flex-col gap-3 rounded-2xl border-2 p-4 text-start shadow-lift transition duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-300 ${
    size === "large" ? "min-h-[9.5rem] sm:p-5" : "min-h-[6.5rem]"
  } ${selected ? style.selected : style.card} ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer active:scale-[0.99]"}`;
  const content = (
    <>
      <span className="flex items-start gap-3">
        {Icon ? <IconTile icon={Icon} tone={tone} variant="glass" size={size === "large" ? "lg" : "md"} /> : null}
        <span className="min-w-0 flex-1">
          <span className={`block break-words font-extrabold leading-6 ${size === "large" ? "text-lg" : "text-base"} ${style.title}`}>{title}</span>
          {subtitle ? <span className="mt-0.5 block text-sm leading-6 text-white/85">{subtitle}</span> : null}
        </span>
      </span>
      {selected ? <CheckCircle2 className="absolute end-3 top-3 h-5 w-5 text-white drop-shadow" aria-hidden /> : null}
      {meta ? <span className="flex flex-wrap items-center gap-1.5">{meta}</span> : null}
      {footer ? <span className="mt-auto block">{footer}</span> : null}
    </>
  );
  if (href && !disabled) {
    return (
      <Link href={href} className={base} data-testid={testId} aria-label={ariaLabel} aria-current={selected ? "page" : undefined}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={base} aria-pressed={selected} data-testid={testId} aria-label={ariaLabel}>
      {content}
    </button>
  );
}

/** حاوية بطاقة ملوّنة غير قابلة للنقر (عرض معلومات + أزرار داخلها). */
export function ToneSurface({ tone, children, className = "" }: { tone: Tone; children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border shadow-card ${TONE_STYLES[tone].card.split(" ").filter((c) => !c.startsWith("hover:")).join(" ")} ${className}`}>{children}</div>;
}

export function SectionTitle({ icon: Icon, title, hint, action }: { icon?: LucideIcon; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="flex items-center gap-2.5 text-lg font-extrabold text-ink-900">
          {Icon ? <IconTile icon={Icon} tone="teal" size="sm" /> : null}
          {title}
        </h2>
        {hint ? <p className="mt-0.5 text-sm text-ink-500">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** حالة فارغة ودّية بزر إجراء واضح. */
export function EmptyState({
  icon: Icon,
  title,
  text,
  actionLabel,
  onAction,
  actionHref,
  tone = "sky",
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionHref?: string;
  tone?: Tone;
}) {
  const buttonClass = "mt-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-b from-brand-500 to-brand-700 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-brand-900/25 transition hover:-translate-y-0.5 hover:shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400";
  return (
    <div className="rounded-3xl border-2 border-dashed border-ink-300 bg-white/70 px-5 py-10 text-center" role="status">
      <IconTile icon={Icon} tone={tone} size="lg" className="mx-auto" />
      <p className="mt-3 text-lg font-extrabold text-ink-900">{title}</p>
      {text ? <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-ink-600">{text}</p> : null}
      {actionLabel && actionHref ? (
        <Link href={actionHref} className={buttonClass}>
          {actionLabel}
        </Link>
      ) : null}
      {actionLabel && onAction && !actionHref ? (
        <button type="button" onClick={onAction} className={buttonClass}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
