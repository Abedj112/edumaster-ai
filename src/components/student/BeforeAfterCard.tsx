"use client";

import { ArrowDownRight, ArrowUpRight, CircleCheck, CircleX, Minus } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { MasteryBar, StatusChip, masteryColor } from "@/components/student/parts";
import { QUESTION_KIND_LABELS } from "@/lib/labels";
import type { VerificationView } from "@/types/student";

/** بطاقة الأثر: إتقان المفهوم قبل/بعد إعادة التحقق، وتفصيل الأبعاد المُعاد اختبارها. */
export default function BeforeAfterCard({ verification }: { verification: VerificationView }) {
  const { before, after, delta, passed } = verification;
  const trend = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const data = verification.dimensions.map((dimension) => ({
    name: dimension.label,
    قبل: dimension.before ?? 0,
    بعد: dimension.after,
  }));

  return (
    <section className="card overflow-hidden" aria-labelledby={`ba-${verification.id}`} data-testid="before-after-card">
      <div className={`flex items-start gap-3 p-4 ${passed ? "bg-white border-s-4 border-s-emerald-700" : "bg-white border-s-4 border-s-amber-700"}`}>
        {passed ? (
          <CircleCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-hidden />
        ) : (
          <CircleX className="mt-0.5 h-6 w-6 shrink-0 text-amber-600" aria-hidden />
        )}
        <div>
          <h3 id={`ba-${verification.id}`} className={`text-lg font-extrabold ${passed ? "text-emerald-800" : "text-amber-800"}`}>
            {passed ? "أُغلقت الفجوة — نجحت إعادة التحقق" : "لم تُغلق الفجوة بعد"}
          </h3>
          <p className="text-sm text-ink-700">
            «{verification.conceptTitle}»
            {verification.retestMean !== null ? (
              <>
                {" "}
                — متوسط الأبعاد المُعاد اختبارها <strong className="ltr">{verification.retestMean}%</strong> (يلزم 80% وكل بُعد ≥ 60%)
              </>
            ) : null}
          </p>
        </div>
      </div>

      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <div>
          <p className="mb-1 text-xs font-bold text-ink-500">قبل</p>
          <p className="ltr text-3xl font-extrabold" style={{ color: masteryColor(before.score) }}>
            {before.score}%
          </p>
          <StatusChip status={before.status} />
          <div className="mt-2">
            <MasteryBar value={before.score} />
          </div>
        </div>
        <div className="flex flex-col items-center text-center" aria-label={`التغير ${delta}`}>
          {trend === "up" ? (
            <ArrowUpRight className="h-8 w-8 text-emerald-600" aria-hidden />
          ) : trend === "down" ? (
            <ArrowDownRight className="h-8 w-8 text-red-600" aria-hidden />
          ) : (
            <Minus className="h-8 w-8 text-ink-400" aria-hidden />
          )}
          <span className={`ltr text-lg font-extrabold ${trend === "up" ? "text-emerald-600" : trend === "down" ? "text-red-600" : "text-ink-500"}`}>
            {delta > 0 ? `+${delta}` : delta}
          </span>
          <span className="text-[11px] text-ink-500">نقطة</span>
        </div>
        <div>
          <p className="mb-1 text-xs font-bold text-ink-500">بعد</p>
          <p className="ltr text-3xl font-extrabold" style={{ color: masteryColor(after.score) }}>
            {after.score}%
          </p>
          <StatusChip status={after.status} />
          <div className="mt-2">
            <MasteryBar value={after.score} previous={before.score} />
          </div>
        </div>
      </div>

      {data.length > 0 ? (
        <div className="border-t border-ink-100 p-4">
          <p className="mb-2 text-xs font-bold text-ink-500">الأبعاد المُعاد اختبارها (قبل / بعد)</p>
          <div className="h-56 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: "#475569" }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "#64748b" }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine y={80} stroke="#0f172a" strokeDasharray="4 4" label={{ value: "إتقان 80", fontSize: 11, fill: "#0f172a", position: "insideTopRight" }} />
                <Bar dataKey="قبل" fill="#94a3b8" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="بعد" fill={passed ? "#10b981" : "#f59e0b"} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-3 space-y-2">
            {verification.dimensions.map((dimension) => (
              <li key={dimension.gap} className="rounded-lg bg-ink-50 p-2.5 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-ink-900">
                  {dimension.label}
                  <span className="chip bg-white text-ink-600">{QUESTION_KIND_LABELS[dimension.kind]}</span>
                  <span className="ltr text-xs text-ink-500">
                    {dimension.before === null ? "—" : `${dimension.before}%`} ← {dimension.after}%
                  </span>
                </p>
                {dimension.feedback ? <p className="mt-1 text-xs leading-6 text-ink-600">{dimension.feedback}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
