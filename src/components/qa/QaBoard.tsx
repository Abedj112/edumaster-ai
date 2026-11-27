"use client";

import { AlertTriangle, BellRing, CheckCircle2, Download, FileText, Send, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";

import { Button, useToast } from "@/components/ui";
import { CLO_STATUS_LABELS, type CloStatus } from "@/lib/qaShared";
import type { QaDashboard, RiskRow } from "@/lib/qaReport";
import { RISK_LABELS } from "@/lib/labels";
import type { RiskLevel } from "@/types/edumaster";

const STATUS_COLOR: Record<CloStatus, string> = {
  achieved: "#10b981",
  follow_up: "#f59e0b",
  intervention: "#ef4444",
};

const STATUS_CHIP: Record<CloStatus, string> = {
  achieved: "bg-emerald-700 text-white",
  follow_up: "bg-amber-700 text-white",
  intervention: "bg-red-700 text-white",
};

const RISK_CHIP: Record<RiskLevel, string> = {
  low: "bg-emerald-700 text-white",
  moderate: "bg-amber-700 text-white",
  high: "bg-orange-700 text-white",
  critical: "bg-red-700 text-white",
};

const AXIS_STYLE = { fontSize: 12, fill: "#64748b" } as const;
const TOOLTIP_STYLE = { borderRadius: 12, border: "1px solid #e2e8f0", fontFamily: "inherit", direction: "rtl" } as const;

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

function Kpi({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId: string }) {
  return (
    <div className="card p-4" data-testid={testId}>
      <p className="text-xs font-semibold text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-ink-900 ltr">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-ink-500">{hint}</p> : null}
    </div>
  );
}

function AxisTitle({ index, title, hint }: { index: number; title: string; hint: string }) {
  return (
    <header className="mb-3 mt-10">
      <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-brand-600 text-sm text-white">{index}</span>
        {title}
      </h2>
      <p className="mt-1 text-sm text-ink-500">{hint}</p>
    </header>
  );
}

/* ───────────────────── 1) تحقق المخرجات ───────────────────── */

function CloAxis({ dashboard }: { dashboard: QaDashboard }) {
  const chartData = dashboard.clo.map((cell) => ({
    key: `${cell.sectionId}:${cell.cloId}`,
    name: `${cell.courseCode} · ${cell.cloCode}`,
    attainment: Math.round(cell.attainment),
    status: cell.status,
    section: cell.sectionCode,
  }));
  const sections = dashboard.sections;
  const clos = dashboard.clo;

  return (
    <section aria-labelledby="qa-axis-clo">
      <AxisTitle
        index={1}
        title="مقارنة الشعب وتحقق مخرجات التعلم"
        hint={`محقَّق ≥ ${dashboard.thresholds.achievedFrom}% • يحتاج متابعة ${dashboard.thresholds.followUpFrom}–${dashboard.thresholds.achievedFrom - 1}% • يتطلب تدخلاً < ${dashboard.thresholds.followUpFrom}%`}
      />
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="card p-5 lg:col-span-3" data-testid="qa-clo-chart">
          <h3 className="text-base font-bold text-ink-900">نسبة تحقق كل مخرج (٪) لكل شعبة</h3>
          <div className="mt-2 h-72 w-full ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 12, right: 8, bottom: 8, left: -12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={AXIS_STYLE} interval={0} />
                <YAxis domain={[0, 100]} tick={AXIS_STYLE} />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value, _name, item) => [`${String(value)}%`, `${item.payload.section} — ${CLO_STATUS_LABELS[item.payload.status as CloStatus]}`]}
                />
                <ReferenceLine y={dashboard.thresholds.achievedFrom} stroke="#10b981" strokeDasharray="5 4" label={{ value: `${dashboard.thresholds.achievedFrom}%`, fill: "#059669", fontSize: 11, position: "right" }} />
                <ReferenceLine y={dashboard.thresholds.followUpFrom} stroke="#f59e0b" strokeDasharray="5 4" label={{ value: `${dashboard.thresholds.followUpFrom}%`, fill: "#b45309", fontSize: 11, position: "right" }} />
                <Bar dataKey="attainment" name="نسبة التحقق" radius={[6, 6, 0, 0]}>
                  {chartData.map((datum) => (
                    <Cell key={datum.key} fill={STATUS_COLOR[datum.status]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-2 flex flex-wrap gap-3 text-xs text-ink-600" aria-label="دليل الألوان">
            {(Object.keys(STATUS_COLOR) as CloStatus[]).map((status) => (
              <li key={status} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: STATUS_COLOR[status] }} />
                {CLO_STATUS_LABELS[status]}
              </li>
            ))}
          </ul>
        </div>

        <div className="card overflow-x-auto p-0 lg:col-span-2">
          <table className="w-full text-sm" data-testid="qa-clo-table">
            <caption className="sr-only">تحقق مخرجات التعلم لكل شعبة</caption>
            <thead className="bg-ink-50 text-xs text-ink-600">
              <tr>
                <th scope="col" className="p-3 text-start">الشعبة</th>
                <th scope="col" className="p-3 text-start">المخرج</th>
                <th scope="col" className="p-3 text-start">التحقق</th>
                <th scope="col" className="p-3 text-start">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {clos.map((cell) => (
                <tr key={`${cell.sectionId}:${cell.cloId}`} className="border-t border-ink-100" data-testid={`qa-clo-cell-${cell.sectionId}-${cell.cloId}`}>
                  <th scope="row" className="p-3 text-start font-bold text-ink-900">{cell.sectionCode}</th>
                  <td className="p-3 text-ink-700" title={cell.cloText}>
                    <span className="font-semibold">{cell.cloCode}</span>
                    <span className="block max-w-[14rem] truncate text-xs text-ink-500">{cell.cloText}</span>
                  </td>
                  <td className="p-3 ltr font-semibold text-ink-900">{Math.round(cell.attainment)}%</td>
                  <td className="p-3">
                    <span className={`chip ${STATUS_CHIP[cell.status]}`}>{CLO_STATUS_LABELS[cell.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card mt-4 overflow-x-auto" data-testid="qa-section-table">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="sr-only">مقارنة الشعب الدراسية</caption>
          <thead className="bg-ink-50 text-xs text-ink-600">
            <tr>
              <th scope="col" className="p-3 text-start">الشعبة</th>
              <th scope="col" className="p-3 text-start">المدرس</th>
              <th scope="col" className="p-3 text-start">الطلبة</th>
              <th scope="col" className="p-3 text-start">متوسط الإتقان</th>
              <th scope="col" className="p-3 text-start">مفاهيم متقنة</th>
              <th scope="col" className="p-3 text-start">مفاهيم بفجوة</th>
              <th scope="col" className="p-3 text-start">معرّضون للتعثر</th>
              <th scope="col" className="p-3 text-start">خطط مفتوحة</th>
            </tr>
          </thead>
          <tbody>
            {sections.map((row) => (
              <tr key={row.sectionId} className="border-t border-ink-100">
                <th scope="row" className="p-3 text-start font-bold text-ink-900">
                  {row.courseCode} · {row.sectionCode}
                  <span className="block text-xs font-normal text-ink-500">{row.courseName}</span>
                </th>
                <td className="p-3 text-ink-700">{row.teacherName}</td>
                <td className="p-3 ltr text-ink-700">{row.assessedStudents}/{row.enrolled}</td>
                <td className="p-3 ltr font-semibold text-ink-900">{Math.round(row.averageMastery)}%</td>
                <td className="p-3 ltr text-emerald-700">{Math.round(row.masteredShare)}%</td>
                <td className="p-3 ltr text-red-700">{Math.round(row.gapShare)}%</td>
                <td className="p-3 ltr">{row.atRiskStudents}</td>
                <td className="p-3 ltr">{row.openRemedialPlans}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ───────────────────── 2) التنبؤ بالتعثر ───────────────────── */

const INITIAL_ROWS = 10;

function RiskAxis({ dashboard }: { dashboard: QaDashboard }) {
  const toast = useToast();
  const [rows, setRows] = useState<RiskRow[]>(dashboard.risk);
  const [onlyAtRisk, setOnlyAtRisk] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = useMemo(() => (onlyAtRisk ? rows.filter((row) => row.atRisk) : rows), [rows, onlyAtRisk]);
  const shown = showAll ? visible : visible.slice(0, INITIAL_ROWS);

  async function sendAlert(row: RiskRow): Promise<void> {
    setBusyId(row.studentId);
    try {
      const response = await fetch("/api/qa/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: row.studentId }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; notification?: { createdAt: string } };
      if (!response.ok || !data.ok || !data.notification) {
        toast.error(data.error ?? "تعذّر إرسال التنبيه");
        return;
      }
      const sentAt = data.notification.createdAt;
      setRows((current) =>
        current.map((item) =>
          item.studentId === row.studentId
            ? { ...item, alertCount: item.alertCount + 1, lastAlertAt: sentAt, lastAlertRead: false }
            : item,
        ),
      );
      toast.success(`أُرسل التنبيه العلاجي إلى ${row.studentName}`);
    } catch {
      toast.error("تعذّر الاتصال بالخادم");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="qa-axis-risk">
      <AxisTitle
        index={2}
        title="محرك التنبؤ بالتعثر"
        hint={`مرتبة بدرجة الخطر مع فترة الثقة 95% وعدم اليقين، والعوامل السببية. حد «معرَّض للتعثر» ${Math.round(dashboard.thresholds.atRisk * 100)}% • النموذج ${dashboard.riskModelVersion}`}
      />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="inline-flex items-center gap-2 font-semibold text-ink-700">
          <input type="checkbox" checked={onlyAtRisk} onChange={(event) => setOnlyAtRisk(event.target.checked)} data-testid="qa-risk-only-at-risk" />
          المعرَّضون للتعثر فقط
        </label>
        <span className="text-ink-500">
          {visible.length} طالباً{visible.length > shown.length ? ` — يُعرض ${shown.length}` : ""}
        </span>
      </div>

      <ol className="space-y-3" data-testid="qa-risk-list">
        {shown.map((row, index) => (
          <li key={row.studentId} className="card p-4" data-testid={`qa-risk-row-${row.studentId}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-ink-100 text-xs font-bold text-ink-700">{index + 1}</span>
                  <strong className="text-ink-900">{row.studentName}</strong>
                  <span className="text-xs text-ink-500 ltr">{row.studentNumber}</span>
                  <span className="chip bg-ink-100 text-ink-700">{row.sectionCode}</span>
                  <span className={`chip ${RISK_CHIP[row.riskLevel]}`}>خطر {RISK_LABELS[row.riskLevel]}</span>
                </p>
                <p className="mt-1 text-xs text-ink-500">
                  {row.weakestConceptTitle ? (
                    <>
                      أضعف مفهوم: <strong className="text-ink-700">{row.weakestConceptTitle}</strong> ({row.weakestScore}%)
                    </>
                  ) : (
                    "لا مفاهيم مُقيَّمة بعد"
                  )}
                  {row.openPlanId ? " • لديه خطة علاجية مفتوحة" : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-end">
                  <p className="text-2xl font-extrabold text-ink-900 ltr" data-testid={`qa-risk-score-${row.studentId}`}>{pct(row.riskScore)}</p>
                  <p className="text-xs text-ink-500">
                    CI 95%: <span className="ltr">{pct(row.confidenceInterval.lower)} – {pct(row.confidenceInterval.upper)}</span>
                  </p>
                  <p className="text-xs text-ink-500">عدم اليقين ±<span className="ltr">{row.uncertainty.toFixed(1)}%</span></p>
                </div>
                <Button
                  tone={row.alertCount > 0 && !row.lastAlertRead ? "secondary" : "primary"}
                  small
                  busy={busyId === row.studentId}
                  onClick={() => void sendAlert(row)}
                  data-testid={`qa-send-alert-${row.studentId}`}
                  aria-label={`إرسال تنبيه علاجي إلى ${row.studentName}`}
                >
                  {row.alertCount > 0 ? <BellRing className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                  {row.alertCount > 0 ? `أُرسل ${row.alertCount} • أعد الإرسال` : "إرسال تنبيه علاجي"}
                </Button>
              </div>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-ink-100" role="img" aria-label={`خطر التعثر ${pct(row.riskScore)}`}>
              <div
                className={`h-full ${row.riskLevel === "critical" ? "bg-red-500" : row.riskLevel === "high" ? "bg-orange-500" : row.riskLevel === "moderate" ? "bg-amber-400" : "bg-emerald-500"}`}
                style={{ width: `${Math.min(100, row.riskScore * 100)}%` }}
              />
            </div>

            <ul className="mt-3 grid gap-2 sm:grid-cols-3" aria-label="العوامل السببية">
              {row.factors.map((factor) => (
                <li
                  key={factor.key}
                  data-testid={`qa-factor-${row.studentId}-${factor.key}`}
                  data-active={factor.active ? "true" : "false"}
                  className={`rounded-lg border p-2 text-xs ${factor.active ? "border-red-200 bg-red-700 text-white" : "border-ink-200 bg-ink-50 text-ink-500"}`}
                >
                  <span className="flex items-center gap-1 font-bold">
                    {factor.active ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    {factor.label}
                  </span>
                  <span className="mt-0.5 block">{factor.detail}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="card p-6 text-center text-sm text-ink-500">لا طلبة ضمن هذا التصنيف.</li>
        ) : null}
      </ol>

      {visible.length > INITIAL_ROWS ? (
        <div className="mt-3 text-center">
          <Button small onClick={() => setShowAll((value) => !value)} data-testid="qa-risk-toggle-all">
            {showAll ? "عرض الأعلى خطراً فقط" : `عرض كل الطلبة (${visible.length})`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/* ───────────────────── 3) الأثر العلاجي والتصدير ───────────────────── */

function ImpactAxis({ dashboard }: { dashboard: QaDashboard }) {
  const { impact } = dashboard;
  const chartData = [...impact.bySection, impact.total].map((row) => ({
    name: row.label,
    before: Math.round(row.meanBefore),
    after: Math.round(row.meanAfter),
  }));

  return (
    <section aria-labelledby="qa-axis-impact" data-testid="qa-impact">
      <AxisTitle
        index={3}
        title="أثر المسارات العلاجية وتقارير الاعتماد"
        hint="متوسط الإتقان قبل المسار العلاجي وبعد إعادة التحقق، مع تصدير حقيقي لبيانات الاعتماد."
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi testId="qa-impact-before" label="متوسط الإتقان قبل" value={`${impact.total.meanBefore}%`} hint={`${impact.total.verifications} إعادة تحقق`} />
        <Kpi testId="qa-impact-after" label="متوسط الإتقان بعد" value={`${impact.total.meanAfter}%`} />
        <Kpi testId="qa-impact-delta" label="الفرق" value={`${impact.total.meanDelta > 0 ? "+" : ""}${impact.total.meanDelta}`} hint="نقطة مئوية" />
        <Kpi testId="qa-impact-pass" label="نسبة نجاح إعادة التحقق" value={`${impact.total.passRate}%`} hint={`${impact.total.passed} من ${impact.total.verifications}`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <div className="card p-5 lg:col-span-2">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink-900">
            <TrendingUp className="h-4 w-4 text-brand-600" /> قبل وبعد
          </h3>
          <div className="mt-2 h-64 w-full ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 8, left: -16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={AXIS_STYLE} interval={0} />
                <YAxis domain={[0, 100]} tick={AXIS_STYLE} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="before" name="قبل المسار" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                <Bar dataKey="after" name="بعد إعادة التحقق" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card overflow-x-auto p-0 lg:col-span-3">
          <table className="w-full min-w-[560px] text-sm" data-testid="qa-impact-table">
            <caption className="sr-only">إعادات التحقق بعد المسارات العلاجية</caption>
            <thead className="bg-ink-50 text-xs text-ink-600">
              <tr>
                <th scope="col" className="p-3 text-start">الطالب</th>
                <th scope="col" className="p-3 text-start">المفهوم</th>
                <th scope="col" className="p-3 text-start">قبل</th>
                <th scope="col" className="p-3 text-start">بعد</th>
                <th scope="col" className="p-3 text-start">النتيجة</th>
              </tr>
            </thead>
            <tbody>
              {impact.details.slice(0, 12).map((detail) => (
                <tr key={detail.verificationId} className="border-t border-ink-100">
                  <th scope="row" className="p-3 text-start font-semibold text-ink-900">
                    {detail.studentName}
                    <span className="block text-xs font-normal text-ink-500">{detail.sectionCode}</span>
                  </th>
                  <td className="p-3 text-ink-700">{detail.conceptTitle}</td>
                  <td className="p-3 ltr">{detail.before}%</td>
                  <td className="p-3 ltr font-semibold text-ink-900">{detail.after}% <span className={detail.delta >= 0 ? "text-emerald-700" : "text-red-700"}>({detail.delta >= 0 ? "+" : ""}{detail.delta})</span></td>
                  <td className="p-3">
                    <span className={`chip ${detail.passed ? "bg-emerald-700 text-white" : "bg-red-700 text-white"}`}>{detail.passed ? "نجح" : "لم ينجح"}</span>
                  </td>
                </tr>
              ))}
              {impact.details.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-ink-500">لا إعادات تحقق مسجَّلة بعد.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        <a
          href="/api/qa/export?format=csv"
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          data-testid="qa-export-csv"
          download
        >
          <Download className="h-4 w-4" /> تصدير CSV
        </a>
        <a
          href="/qa/report"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-ink-50"
          data-testid="qa-print-report"
        >
          <FileText className="h-4 w-4" /> تقرير الاعتماد (طباعة / PDF)
        </a>
      </div>
    </section>
  );
}

export default function QaBoard({ dashboard }: { dashboard: QaDashboard }) {
  const { kpis } = dashboard;
  return (
    <div data-testid="qa-board">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="qa-kpis">
        <Kpi testId="qa-kpi-students" label="الطلبة في النطاق" value={String(kpis.students)} hint={`${kpis.assessedStudents} مُقيَّم`} />
        <Kpi testId="qa-kpi-mastery" label="متوسط الإتقان" value={`${Math.round(kpis.averageMastery)}%`} />
        <Kpi testId="qa-kpi-at-risk" label="معرَّضون للتعثر" value={String(kpis.atRiskStudents)} />
        <Kpi testId="qa-kpi-clo" label="مخرجات محققة" value={`${kpis.cloAchieved}/${kpis.cloTotal}`} hint={`${kpis.cloFollowUp} متابعة • ${kpis.cloIntervention} تدخل`} />
        <Kpi testId="qa-kpi-alerts" label="تنبيهات علاجية مرسلة" value={String(kpis.alertsSent)} />
      </div>
      <CloAxis dashboard={dashboard} />
      <RiskAxis dashboard={dashboard} />
      <ImpactAxis dashboard={dashboard} />
    </div>
  );
}
