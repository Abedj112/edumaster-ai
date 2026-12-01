"use client";

/** شريط تقدّم الرفع بنسبة مئوية (متاح للقارئات الشاشية عبر role=progressbar). */
export default function UploadProgress({ percent, label, testId = "upload-progress" }: { percent: number; label?: string; testId?: string }) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink-700">
        <span>{label ?? "جارٍ رفع الملف…"}</span>
        <span className="ltr tabular-nums" data-testid={`${testId}-value`}>
          {value}%
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label ?? "تقدّم الرفع"}>
        <div className="h-full rounded-full bg-gradient-to-l from-brand-500 to-brand-700 transition-[width] duration-200 ease-out" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}
