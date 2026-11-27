import { Activity, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import QaBoard from "@/components/qa/QaBoard";
import StatusCharts, { type CourseBar, type GapSlice } from "@/components/StatusCharts";
import { GAP_TYPE_INFO, MASTERY_LABELS, REMEDIAL_STATUS_LABELS, RISK_LABELS } from "@/lib/labels";
import { requirePageUser } from "@/lib/pageGuard";
import { buildQaDashboard, qaViewerOf } from "@/lib/qaReport";
import { getDatabase } from "@/lib/db/storage";
import { GAP_TYPES, type RiskLevel } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "ضمان الجودة والتنبؤ بالتعثر" };

const RISK_STYLES: Record<RiskLevel, string> = {
  low: "bg-emerald-700 text-white",
  moderate: "bg-amber-700 text-white",
  high: "bg-orange-700 text-white",
  critical: "bg-red-700 text-white",
};

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="mb-3 mt-8 flex items-center gap-2 text-lg font-extrabold text-ink-900">
      <span className="text-brand-600">{icon}</span>
      {children}
    </h2>
  );
}

export default async function QaPage() {
  const user = await requirePageUser(["qa_admin", "instructor"], "/qa");
  const db = await getDatabase();
  const dashboard = buildQaDashboard(db, qaViewerOf({ kind: "user", user }));
  const isQaAdmin = user.role === "qa_admin";
  const courseById = new Map(db.courses.map((course) => [course.id, course]));
  const departmentQa = db.qa.departments[0];
  const collegeQa = db.qa.colleges[0];

  const gapSlices: GapSlice[] = GAP_TYPES.map((type) => ({
    name: GAP_TYPE_INFO[type].label,
    value: departmentQa?.gapDistribution[type] ?? 0,
    color: GAP_TYPE_INFO[type].color,
  }));

  const courseBars: CourseBar[] =
    departmentQa?.courses.map((summary) => {
      const course = courseById.get(summary.courseId);
      const met = summary.cloAttainment.filter((item) => item.met).length;
      return {
        name: course?.code ?? summary.courseId,
        mastery: Math.round(summary.averageMastery),
        attainment: summary.cloAttainment.length === 0 ? 0 : Math.round((met / summary.cloAttainment.length) * 100),
      };
    }) ?? [];

  const masteryCounts = {
    mastered: db.mastery.filter((record) => record.status === "mastered").length,
    partial: db.mastery.filter((record) => record.status === "partial").length,
    gap: db.mastery.filter((record) => record.status === "gap").length,
  };
  const planCounts = new Map<string, number>();
  for (const plan of db.remedialPlans) planCounts.set(plan.status, (planCounts.get(plan.status) ?? 0) + 1);

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900">لوحة ضمان الجودة والتنبؤ بالتعثر</h1>
          <p className="text-sm text-ink-500" data-testid="qa-scope">النطاق: {dashboard.scope.label}</p>
        </div>
      </div>

      <div className="mt-4">
        <QaBoard dashboard={dashboard} />
      </div>

      {isQaAdmin ? (
        <>
          {/* ───── الإتقان والفجوات (القسم) ───── */}
          <SectionTitle icon={<Activity className="h-5 w-5" />}>الإتقان والفجوات على مستوى القسم</SectionTitle>
          <StatusCharts gaps={gapSlices} courses={courseBars} trend={departmentQa?.trend ?? []} />
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <span className="chip bg-emerald-700 text-white">{MASTERY_LABELS.mastered}: {masteryCounts.mastered}</span>
            <span className="chip bg-amber-700 text-white">{MASTERY_LABELS.partial}: {masteryCounts.partial}</span>
            <span className="chip bg-red-700 text-white">{MASTERY_LABELS.gap}: {masteryCounts.gap}</span>
            {Array.from(planCounts.entries()).map(([key, count]) => (
              <span key={key} className="chip bg-ink-100 text-ink-700">
                {REMEDIAL_STATUS_LABELS[key as keyof typeof REMEDIAL_STATUS_LABELS] ?? key}: {count}
              </span>
            ))}
          </div>

          {/* ───── خطر القسم والكلية ───── */}
          <SectionTitle icon={<ShieldAlert className="h-5 w-5" />}>خطر التعثر على مستوى القسم والكلية</SectionTitle>
          <div className="grid gap-4 lg:grid-cols-2">
            {departmentQa ? (
              <article className="card p-5">
                <h3 className="font-bold text-ink-900">على مستوى القسم</h3>
                <RiskBlock
                  level={departmentQa.departmentRisk.riskLevel}
                  score={departmentQa.departmentRisk.riskScore}
                  lower={departmentQa.departmentRisk.confidenceInterval.lower}
                  upper={departmentQa.departmentRisk.confidenceInterval.upper}
                  uncertainty={departmentQa.departmentRisk.uncertainty}
                  sampleSize={departmentQa.departmentRisk.sampleSize}
                />
                <p className="mt-3 text-sm text-ink-600">
                  طلبة معرّضون للتعثر: <strong>{departmentQa.atRiskStudents.length}</strong> من {departmentQa.enrolledStudents}
                </p>
              </article>
            ) : null}
            {collegeQa ? (
              <article className="card p-5">
                <h3 className="font-bold text-ink-900">على مستوى الكلية</h3>
                <RiskBlock
                  level={collegeQa.collegeRisk.riskLevel}
                  score={collegeQa.collegeRisk.riskScore}
                  lower={collegeQa.collegeRisk.confidenceInterval.lower}
                  upper={collegeQa.collegeRisk.confidenceInterval.upper}
                  uncertainty={collegeQa.collegeRisk.uncertainty}
                  sampleSize={collegeQa.collegeRisk.sampleSize}
                />
                <p className="mt-3 text-sm text-ink-600">
                  متوسط الإتقان: <strong className="ltr">{Math.round(collegeQa.averageMastery)}%</strong> • تحقق المخرجات:{" "}
                  <strong className="ltr">{Math.round(collegeQa.cloAttainmentRate)}%</strong>
                </p>
              </article>
            ) : null}
          </div>

          {departmentQa && departmentQa.recommendations.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {departmentQa.recommendations.slice(0, 5).map((item) => (
                <li key={item.id} className="card flex flex-col gap-1 p-4 text-sm">
                  <div className="flex items-center gap-2">
                    <span
                      className={`chip ${item.severity === "critical" ? "bg-red-700 text-white" : item.severity === "warning" ? "bg-amber-700 text-white" : "bg-brand-700 text-white"}`}
                    >
                      {item.severity === "critical" ? "حرج" : item.severity === "warning" ? "تنبيه" : "معلومة"}
                    </span>
                    <strong className="text-ink-900">{item.title}</strong>
                  </div>
                  <p className="text-ink-600">{item.rationale}</p>
                  <p className="text-ink-800">← {item.suggestedAction}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </main>
  );
}

function RiskBlock(props: {
  level: RiskLevel;
  score: number;
  lower: number;
  upper: number;
  uncertainty: number;
  sampleSize: number;
}) {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  return (
    <div className="mt-3">
      <div className="flex items-center gap-3">
        <span className="text-3xl font-extrabold text-ink-900 ltr">{pct(props.score)}</span>
        <span className={`chip ${RISK_STYLES[props.level]}`}>خطر {RISK_LABELS[props.level]}</span>
      </div>
      <p className="mt-1 text-xs text-ink-500">
        فترة الثقة 95٪: <span className="ltr">{pct(props.lower)} – {pct(props.upper)}</span> • عدم اليقين ±
        <span className="ltr">{props.uncertainty.toFixed(1)}%</span> • العيّنة {props.sampleSize}
      </p>
    </div>
  );
}
