/**
 * أيقونة داخل إطار موحَّد: مربع بحواف ناعمة بتدرّج لوني غني وأيقونة بيضاء وظل خفيف ولمعة علوية.
 * كل أيقونات التطبيق (الشريط الجانبي، عناوين الأقسام، البطاقات، الحالات الفارغة) تمر من هنا ليبقى الشكل واحداً:
 * نفس الاستدارة، نفس سماكة الخط، ونفس نسبة الأيقونة إلى الإطار في كل حجم.
 */

import type { LucideIcon } from "lucide-react";

export type TileTone = "sky" | "emerald" | "amber" | "rose" | "violet" | "teal" | "slate";
export type TileSize = "xs" | "sm" | "md" | "lg";
/** solid = تدرّج غامق غني (الافتراضي)، glass = زجاج أبيض شفاف للاستعمال فوق بطاقة غامقة. */
export type TileVariant = "solid" | "glass";

/* الأصناف حرفية كي يلتقطها Tailwind عند البناء. */
const TONES: Record<TileTone, string> = {
  sky: "bg-gradient-to-br from-sky-600 to-sky-900 text-white shadow-sky-900/40",
  emerald: "bg-gradient-to-br from-emerald-600 to-emerald-900 text-white shadow-emerald-900/40",
  amber: "bg-gradient-to-br from-amber-600 to-orange-800 text-white shadow-amber-900/40",
  rose: "bg-gradient-to-br from-rose-600 to-rose-900 text-white shadow-rose-900/40",
  violet: "bg-gradient-to-br from-violet-600 to-violet-900 text-white shadow-violet-900/40",
  teal: "bg-gradient-to-br from-brand-500 to-brand-800 text-white shadow-brand-900/40",
  slate: "bg-gradient-to-br from-ink-600 to-ink-800 text-white shadow-ink-900/35",
};

const GLASS = "bg-white/20 text-white shadow-black/20 ring-white/40";

const SIZES: Record<TileSize, { frame: string; icon: string }> = {
  xs: { frame: "h-7 w-7 rounded-lg", icon: "h-4 w-4" },
  sm: { frame: "h-9 w-9 rounded-xl", icon: "h-[18px] w-[18px]" },
  md: { frame: "h-11 w-11 rounded-xl", icon: "h-5 w-5" },
  lg: { frame: "h-14 w-14 rounded-2xl", icon: "h-7 w-7" },
};

export default function IconTile({ icon: Icon, tone = "slate", size = "md", variant = "solid", className = "" }: { icon: LucideIcon; tone?: TileTone; size?: TileSize; variant?: TileVariant; className?: string }) {
  const dimensions = SIZES[size];
  return (
    <span className={`inline-flex shrink-0 items-center justify-center shadow-md ring-1 ring-inset ${variant === "glass" ? "" : "ring-white/30"} ${dimensions.frame} ${variant === "glass" ? GLASS : TONES[tone]} ${className}`} aria-hidden>
      <Icon className={dimensions.icon} strokeWidth={1.9} />
    </span>
  );
}
