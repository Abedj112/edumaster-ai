import type { RubricScores } from "@/types/edumaster";

const ROWS: ReadonlyArray<{ key: "accuracy" | "prerequisiteLinking" | "application" | "causal"; label: string }> = [
  { key: "accuracy", label: "الدقة المفاهيمية" },
  { key: "prerequisiteLinking", label: "الربط بالمتطلبات" },
  { key: "application", label: "التمثيل التطبيقي" },
  { key: "causal", label: "التعليل السببي" },
];

function tone(value: number): string {
  if (value >= 80) return "bg-emerald-500";
  if (value >= 60) return "bg-amber-500";
  return "bg-red-400";
}

/** أشرطة المصفوفة الرباعية للتقييم الدلالي مع وزن كل معيار. */
export default function RubricBars({ rubric }: { rubric: RubricScores }) {
  return (
    <ul className="mt-2 space-y-1.5" aria-label="معايير التقييم الأربعة" data-testid="rubric">
      {ROWS.map((row) => {
        const value = rubric[row.key];
        const weight = Math.round(rubric.weights[row.key] * 100);
        return (
          <li key={row.key} className="text-xs">
            <div className="mb-0.5 flex items-center justify-between text-ink-700">
              <span className="font-semibold">
                {row.label} <span className="font-normal text-ink-400">({weight}٪)</span>
              </span>
              <span className="ltr font-bold">{value === null ? "—" : value}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-100" aria-hidden>
              {value === null ? null : <div className={`h-full ${tone(value)}`} style={{ width: `${value}%` }} />}
            </div>
            {value === null ? <p className="mt-0.5 text-[11px] text-ink-400">لا متطلب سابق داخل النطاق لهذا المفهوم.</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
