"use client";

import { Microscope, Quote } from "lucide-react";

import RagEvidence from "@/components/RagEvidence";
import { PageChips } from "@/components/student/parts";
import { DIMENSION_WEAK_THRESHOLD } from "@/lib/diagnosis";
import type { DiagnosisView } from "@/types/student";

/** بطاقة التشخيص المعرفي الرباعي: نوع الفجوة، السبب من إجابة الطالب، وإحالة إلى صفحات المحاضرة. */
export default function DiagnosisCard({ diagnosis }: { diagnosis: DiagnosisView }) {
  return (
    <section
      className="card overflow-hidden"
      style={{ borderTopWidth: 4, borderTopColor: diagnosis.color }}
      aria-labelledby={`diag-${diagnosis.id}`}
      data-testid="diagnosis-card"
    >
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-500">
              <Microscope className="h-4 w-4" aria-hidden />
              التشخيص المعرفي — {diagnosis.conceptTitle}
            </p>
            <h3 id={`diag-${diagnosis.id}`} className="mt-1 text-xl font-extrabold" style={{ color: diagnosis.color }}>
              {diagnosis.label}
            </h3>
            <p className="mt-1 text-sm text-ink-600">{diagnosis.description}</p>
          </div>
          <div className="text-end text-xs text-ink-500">
            <p>
              ثقة التشخيص <strong className="ltr text-ink-800">{Math.round(diagnosis.confidence * 100)}%</strong>
            </p>
            {diagnosis.resolved ? <span className="chip mt-1 bg-emerald-700 text-white">أُغلقت الفجوة</span> : null}
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-ink-50 p-4">
          <p className="text-xs font-bold text-ink-500">لماذا؟ — من إجابتك أنت</p>
          <p className="mt-1 text-sm font-semibold leading-7 text-ink-900">{diagnosis.reason}</p>
          {diagnosis.quote ? (
            <blockquote className="mt-2 flex items-start gap-2 border-s-2 border-ink-300 ps-3 text-sm italic text-ink-600">
              <Quote className="mt-1 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{diagnosis.quote}</span>
            </blockquote>
          ) : null}
        </div>

        <RagEvidence className="mt-3" citations={diagnosis.citations} rag={diagnosis.rag} title="أدلة RAG: مقاطع المحاضرة التي يستند إليها التشخيص" />

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="font-semibold text-ink-700">ارجع إلى:</span>
          <PageChips pages={diagnosis.pages} lecture={diagnosis.lectureTitle} />
        </div>
        {diagnosis.missingLabels.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {diagnosis.missingLabels.map((label) => (
              <span key={label} className="chip bg-red-700 text-white">
                ناقص: {label}
              </span>
            ))}
          </div>
        ) : null}

        <div className="mt-5 grid gap-3 sm:grid-cols-2" aria-label="أبعاد التشخيص الأربعة">
          {diagnosis.dimensions.map((dimension) => {
            const score = dimension.score;
            const isPrimary = dimension.gap === diagnosis.primaryGap;
            return (
              <div key={dimension.gap} className={`rounded-lg border p-2.5 ${isPrimary ? "border-ink-400 bg-white" : "border-ink-200"}`}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink-800">
                    {dimension.label}
                    {isPrimary ? <span className="ms-1 text-[10px] font-bold text-ink-500">(الرئيسة)</span> : null}
                  </span>
                  <span className={`ltr font-bold ${dimension.weak ? "text-red-600" : score === null ? "text-ink-400" : "text-emerald-600"}`}>
                    {score === null ? "لم يُقَس" : `${score}%`}
                  </span>
                </div>
                <div className="relative h-2 rounded-full bg-ink-100">
                  {score !== null ? (
                    <div
                      className="absolute inset-y-0 start-0 rounded-full"
                      style={{ width: `${score}%`, backgroundColor: dimension.weak ? "#ef4444" : "#10b981" }}
                    />
                  ) : null}
                  <div
                    className="absolute -inset-y-0.5 w-0.5 bg-ink-600/60"
                    style={{ insetInlineStart: `${DIMENSION_WEAK_THRESHOLD}%` }}
                    title={`حد الضعف ${DIMENSION_WEAK_THRESHOLD}%`}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-ink-500">الخط الرأسي = حد الضعف ({DIMENSION_WEAK_THRESHOLD}%). الأبعاد دون الحد هي ما يعالجه المسار.</p>
      </div>
    </section>
  );
}

