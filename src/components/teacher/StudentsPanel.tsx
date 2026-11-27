"use client";

import { AlertTriangle, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import type { BootstrapCourse } from "@/components/teacher/types";
import { Spinner } from "@/components/ui";
import { RISK_LABELS } from "@/lib/labels";
import type { SectionComparisonRow, StudentProgressRow } from "@/lib/progress";

interface StudentsPayload {
  total: number;
  students: StudentProgressRow[];
  sections: SectionComparisonRow[];
}

const RISK_STYLE: Record<string, string> = {
  low: "bg-emerald-700 text-white",
  moderate: "bg-amber-700 text-white",
  high: "bg-orange-700 text-white",
  critical: "bg-red-700 text-white",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("ar", { dateStyle: "medium" }).format(new Date(value));
  } catch {
    return value.slice(0, 10);
  }
}

/** تقدم طلبة شعب المدرس (ضمان الجودة يرى الكل للقراءة): الإتقان والفجوات والخطط والتعثر المتوقع. */
export default function StudentsPanel({ course }: { course: BootstrapCourse }) {
  const { apiFetch } = useSession();
  const [data, setData] = useState<StudentsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState("");

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch("/api/teacher/students");
      const result = await readResult<StudentsPayload>(response);
      if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل تقدم الطلبة");
      setData(result.data);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل تقدم الطلبة");
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const sections = useMemo(() => (data?.sections ?? []).filter((item) => item.courseId === course.id), [data, course.id]);
  const rows = useMemo(
    () => (data?.students ?? []).filter((row) => row.courseId === course.id && (!sectionId || row.sectionId === sectionId)),
    [data, course.id, sectionId],
  );

  if (error && !data) {
    return (
      <p className="card flex items-center gap-2 p-5 text-red-700" role="alert">
        <AlertTriangle className="h-4 w-4" aria-hidden /> {error}
      </p>
    );
  }
  if (!data) {
    return (
      <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
        <Spinner /> جارٍ تحميل تقدم الطلبة…
      </p>
    );
  }

  return (
    <div className="space-y-4" data-testid="students-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
          <Users className="h-5 w-5 text-brand-600" aria-hidden />
          تقدم الطلبة — {course.code}
        </h2>
        {sections.length > 1 ? (
          <label className="text-sm">
            <span className="sr-only">الشعبة</span>
            <select value={sectionId} onChange={(event) => setSectionId(event.target.value)} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-sm">
              <option value="">كل الشعب</option>
              {sections.map((item) => (
                <option key={item.sectionId} value={item.sectionId}>
                  شعبة {item.sectionCode} ({item.enrolled})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {sections.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sections.map((item) => (
            <li key={item.sectionId} className="card p-4 text-sm">
              <p className="font-bold text-ink-900">شعبة {item.sectionCode}</p>
              <p className="mt-1 text-xs text-ink-500">
                طلبة مقيَّمون <span className="ltr">{item.assessedStudents}/{item.enrolled}</span> · معرّضون للتعثر <span className="ltr">{item.atRiskStudents}</span> · خطط مفتوحة <span className="ltr">{item.openRemedialPlans}</span>
              </p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" role="img" aria-label={`متوسط الإتقان ${Math.round(item.averageMastery)}%`}>
                <div className="h-full bg-brand-600" style={{ width: `${Math.min(100, item.averageMastery)}%` }} />
              </div>
              <p className="mt-1 text-xs text-ink-600">
                متوسط الإتقان <strong className="ltr">{Math.round(item.averageMastery)}%</strong>
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <caption className="sr-only">تقدم طلبة الشعب</caption>
          <thead className="bg-ink-50 text-xs text-ink-600">
            <tr>
              <th scope="col" className="p-3 text-start">الطالب</th>
              <th scope="col" className="p-3 text-start">الشعبة</th>
              <th scope="col" className="p-3 text-start">متقَن / جزئي / فجوة</th>
              <th scope="col" className="p-3 text-start">متوسط الإتقان</th>
              <th scope="col" className="p-3 text-start">أبرز فجوة</th>
              <th scope="col" className="p-3 text-start">خطط مفتوحة</th>
              <th scope="col" className="p-3 text-start">خطر التعثر</th>
              <th scope="col" className="p-3 text-start">آخر نشاط</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-ink-500">لا يوجد طلبة مسجّلون في هذا المساق ضمن شعبك بعد.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={`${row.studentId}:${row.sectionId}`} className="border-t border-ink-100">
                  <th scope="row" className="p-3 text-start font-bold text-ink-900">
                    {row.name}
                    <span className="ltr block text-xs font-normal text-ink-500">{row.studentNumber}</span>
                  </th>
                  <td className="p-3 text-ink-700">{row.sectionCode}</td>
                  <td className="p-3 ltr">
                    <span className="text-emerald-700">{row.masteredConcepts}</span> / <span className="text-amber-700">{row.partialConcepts}</span> / <span className="text-red-700">{row.gapConcepts}</span>
                  </td>
                  <td className="p-3 ltr font-semibold text-ink-900">{row.assessedConcepts === 0 ? "—" : `${Math.round(row.averageMastery)}%`}</td>
                  <td className="p-3 text-ink-700">{row.topGap?.label ?? "—"}</td>
                  <td className="p-3 ltr">{row.openRemedialPlans}</td>
                  <td className="p-3">
                    {row.riskLevel ? <span className={`chip ${RISK_STYLE[row.riskLevel] ?? ""}`}>{RISK_LABELS[row.riskLevel]}</span> : <span className="text-ink-400">—</span>}
                  </td>
                  <td className="p-3 text-xs text-ink-600">{formatDate(row.lastActivityAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-500">تظهر هنا مؤشرات التقدم فقط؛ نصوص إجابات الطلبة وحواراتهم مع مرشد خاصة بكل طالب ولا تُعرض.</p>
    </div>
  );
}
