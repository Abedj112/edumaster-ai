import type { Metadata } from "next";

import PrintButton from "@/components/qa/PrintButton";
import { RISK_LABELS } from "@/lib/labels";
import { requirePageUser } from "@/lib/pageGuard";
import { CLO_STATUS_LABELS, buildQaDashboard, qaViewerOf } from "@/lib/qaReport";
import { getDatabase } from "@/lib/db/storage";
import type { RiskLevel } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "تقرير الاعتماد — ضمان الجودة" };

const RISK_ORDER: readonly RiskLevel[] = ["critical", "high", "moderate", "low"];

export default async function QaReportPage() {
  const user = await requirePageUser(["qa_admin", "instructor"], "/qa/report");
  const db = await getDatabase();
  const now = new Date();
  const report = buildQaDashboard(db, qaViewerOf({ kind: "user", user }), now);
  const { impact, kpis } = report;
  const levelCounts = new Map<RiskLevel, number>();
  for (const row of report.risk) levelCounts.set(row.riskLevel, (levelCounts.get(row.riskLevel) ?? 0) + 1);
  const dateText = now.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });

  return (
    <main className="mx-auto max-w-4xl bg-white px-6 py-8 print:max-w-none print:px-0 print:py-0" data-testid="qa-report">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3 border-b border-ink-200 pb-4">
        <div>
          <p className="text-xs font-semibold text-brand-700">EduMaster AI — تقرير الاعتماد الأكاديمي</p>
          <h1 className="mt-1 text-2xl font-extrabold text-ink-900">تحقق مخرجات التعلم وأثر المسارات العلاجية</h1>
          <p className="mt-1 text-sm text-ink-600">النطاق: {report.scope.label}</p>
          <p className="text-sm text-ink-600">
            تاريخ الإصدار: {dateText} • أعدّه: {user.displayName}
          </p>
        </div>
        <PrintButton />
      </div>

      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-2 text-lg font-extrabold text-ink-900">1. الملخص التنفيذي</h2>
        <ul className="grid gap-2 text-sm text-ink-800 sm:grid-cols-2">
          <li>الطلبة في النطاق: <strong>{kpis.students}</strong> (المُقيَّمون {kpis.assessedStudents})</li>
          <li>متوسط الإتقان: <strong>{Math.round(kpis.averageMastery)}%</strong></li>
          <li>مخرجات محققة: <strong>{kpis.cloAchieved}</strong> من {kpis.cloTotal} • تحتاج متابعة {kpis.cloFollowUp} • تتطلب تدخلاً {kpis.cloIntervention}</li>
          <li>طلبة معرَّضون للتعثر: <strong>{kpis.atRiskStudents}</strong> • تنبيهات علاجية مرسلة: {kpis.alertsSent}</li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-extrabold text-ink-900">2. تحقق مخرجات التعلم (CLO) لكل شعبة</h2>
        <p className="mb-2 text-xs text-ink-500">
          محقَّق ≥ {report.thresholds.achievedFrom}% • يحتاج متابعة {report.thresholds.followUpFrom}–{report.thresholds.achievedFrom - 1}% • يتطلب تدخلاً &lt; {report.thresholds.followUpFrom}%.
          النسبة = متوسط آخر درجة لكل طالب في مفاهيم المخرج.
        </p>
        <table className="w-full border-collapse text-sm" data-testid="qa-report-clo">
          <thead>
            <tr className="bg-ink-100 text-xs text-ink-700">
              <th className="border border-ink-200 p-2 text-start">الشعبة</th>
              <th className="border border-ink-200 p-2 text-start">المخرج</th>
              <th className="border border-ink-200 p-2 text-start">التحقق</th>
              <th className="border border-ink-200 p-2 text-start">المستهدف</th>
              <th className="border border-ink-200 p-2 text-start">دون المستهدف</th>
              <th className="border border-ink-200 p-2 text-start">الحالة</th>
            </tr>
          </thead>
          <tbody>
            {report.clo.map((cell) => (
              <tr key={`${cell.sectionId}:${cell.cloId}`} className="break-inside-avoid">
                <td className="border border-ink-200 p-2 font-semibold">{cell.sectionCode}</td>
                <td className="border border-ink-200 p-2">
                  <strong>{cell.cloCode}</strong> — {cell.cloText}
                </td>
                <td className="border border-ink-200 p-2 ltr">{Math.round(cell.attainment)}%</td>
                <td className="border border-ink-200 p-2 ltr">{cell.target}%</td>
                <td className="border border-ink-200 p-2 ltr">{cell.studentsBelowTarget}/{cell.studentsAssessed}</td>
                <td className="border border-ink-200 p-2 font-semibold">{CLO_STATUS_LABELS[cell.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-2 text-lg font-extrabold text-ink-900">3. أثر المسارات العلاجية (قبل / بعد)</h2>
        <table className="w-full border-collapse text-sm" data-testid="qa-report-impact">
          <thead>
            <tr className="bg-ink-100 text-xs text-ink-700">
              <th className="border border-ink-200 p-2 text-start">الشعبة</th>
              <th className="border border-ink-200 p-2 text-start">إعادات التحقق</th>
              <th className="border border-ink-200 p-2 text-start">متوسط الإتقان قبل</th>
              <th className="border border-ink-200 p-2 text-start">متوسط الإتقان بعد</th>
              <th className="border border-ink-200 p-2 text-start">الفرق</th>
              <th className="border border-ink-200 p-2 text-start">نسبة النجاح</th>
            </tr>
          </thead>
          <tbody>
            {[...impact.bySection, impact.total].map((row) => (
              <tr key={row.key} className={row.key === "all" ? "bg-ink-50 font-bold" : ""}>
                <td className="border border-ink-200 p-2">{row.label}</td>
                <td className="border border-ink-200 p-2 ltr">{row.verifications}</td>
                <td className="border border-ink-200 p-2 ltr">{row.meanBefore}%</td>
                <td className="border border-ink-200 p-2 ltr">{row.meanAfter}%</td>
                <td className="border border-ink-200 p-2 ltr">{row.meanDelta > 0 ? "+" : ""}{row.meanDelta}</td>
                <td className="border border-ink-200 p-2 ltr">{row.passRate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-ink-500">
          خطط علاجية مفتوحة: {impact.openPlans} • خطط تم التحقق منها: {impact.completedPlans} • إعادات تحقق لم تنجح: {impact.failedVerifications}.
        </p>
      </section>

      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-2 text-lg font-extrabold text-ink-900">4. توزيع خطر التعثر</h2>
        <ul className="flex flex-wrap gap-3 text-sm">
          {RISK_ORDER.map((level) => (
            <li key={level} className="rounded-lg border border-ink-200 px-3 py-1.5">
              {RISK_LABELS[level]}: <strong>{levelCounts.get(level) ?? 0}</strong>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-ink-500">
          نموذج التنبؤ: {report.riskModelVersion} (انحدار لوجستي قابل للتفسير بفترة ثقة 95%). التقرير يعرض أعداداً مجمَّعة بلا أسماء طلبة.
        </p>
      </section>

      <footer className="border-t border-ink-200 pt-3 text-xs text-ink-500">
        أُنشئ تلقائياً من بيانات EduMaster AI بتاريخ {now.toISOString()}.
      </footer>
    </main>
  );
}
