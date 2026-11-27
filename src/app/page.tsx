import {
  Activity,
  BrainCircuit,
  CheckCircle2,
  Database,
  GraduationCap,
  Lock,
  Network,
  ShieldAlert,
  Users,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import HebronLogo from "@/components/HebronLogo";
import { requirePageUser } from "@/lib/pageGuard";
import { summarizeScope } from "@/lib/scope";
import { buildSystemStatus, getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";

const COLLECTION_LABELS: Record<string, string> = {
  colleges: "الكليات",
  departments: "الأقسام",
  teachers: "المدرسون",
  students: "الطلبة",
  courses: "المساقات",
  sections: "الشعب",
  lectures: "المحاضرات",
  chunks: "مقاطع الصفحات (RAG)",
  concepts: "المفاهيم",
  questions: "الأسئلة",
  sessions: "جلسات مرشد",
  attempts: "المحاولات",
  mastery: "سجلات الإتقان",
  diagnoses: "تشخيصات الفجوات",
  remedialPlans: "الخطط العلاجية",
  verifications: "نتائج إعادة التحقق",
  "qa.departments": "تحليلات الأقسام",
  "qa.colleges": "تحليلات الكلية",
};

const nf = new Intl.NumberFormat("en-US");

function Kpi({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint?: string }) {
  return (
    <div className="card flex items-start gap-3 p-4">
      <div className="rounded-xl bg-brand-700 p-2.5 text-white">{icon}</div>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-ink-500">{label}</div>
        <div className="text-2xl font-extrabold text-ink-900 ltr">{value}</div>
        {hint ? <div className="text-xs text-ink-500">{hint}</div> : null}
      </div>
    </div>
  );
}

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="mb-3 mt-8 flex items-center gap-2 text-lg font-extrabold text-ink-900">
      <span className="text-brand-600">{icon}</span>
      {children}
    </h2>
  );
}

export default async function HomePage() {
  await requirePageUser(["instructor", "qa_admin"], "/");
  const db = await getDatabase();
  const status = await buildSystemStatus(db);

  const approvedQuestions = db.questions.filter((question) => question.approved).length;
  const publishedQuestions = db.questions.filter((question) => question.published).length;
  const healthy = status.status === "ok";

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* ───── الترويسة ───── */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-brand-600 p-3 text-white shadow-card">
            <BrainCircuit className="h-7 w-7" aria-hidden />
          </div>
          <HebronLogo className="h-14 w-14" />
          <div>
            <h1 className="text-2xl font-extrabold text-ink-900">
              EduMaster <span className="text-brand-600">AI</span>
            </h1>
            <p className="text-sm text-ink-500">نظرة عامة على المنصة وحالة البيانات</p>
          </div>
        </div>
        <div
          className={`chip ${healthy ? "bg-emerald-700 text-white" : "bg-red-700 text-white"}`}
          role="status"
        >
          {healthy ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <ShieldAlert className="h-4 w-4" aria-hidden />}
          {healthy ? "النظام سليم — لا أخطاء سلامة" : `يوجد ${status.integrity.errors} خطأ سلامة`}
        </div>
      </header>

      {/* ───── المؤشرات ───── */}
      <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="مؤشرات عامة">
        <Kpi icon={<Users className="h-5 w-5" />} label="الطلبة" value={nf.format(db.students.length)} hint={`${db.sections.length} شعب في ${db.courses.length} مساقات`} />
        <Kpi icon={<Network className="h-5 w-5" />} label="المفاهيم في الخريطة" value={nf.format(status.knowledgeGraph.concepts)} hint={`${status.knowledgeGraph.prerequisiteEdges} علاقة متطلب • ${status.knowledgeGraph.isAcyclic ? "بلا دورات" : "فيها دورة!"}`} />
        <Kpi icon={<GraduationCap className="h-5 w-5" />} label="الأسئلة" value={nf.format(db.questions.length)} hint={`${approvedQuestions} معتمدة • ${publishedQuestions} منشورة للطلبة`} />
        <Kpi icon={<Database className="h-5 w-5" />} label="المحاولات المسجلة" value={nf.format(db.attempts.length)} hint={`رقم مراجعة القاعدة: ${status.revision}`} />
      </section>

      {/* ───── الانتقال السريع ───── */}
      <SectionTitle icon={<BrainCircuit className="h-5 w-5" />}>الأقسام الرئيسية</SectionTitle>
      <nav className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="أقسام المنصة">
        {[
          { href: "/teacher", title: "لوحة المدرس", text: "رفع المحاضرات، قفل النطاق، اعتماد الأسئلة، ." },
          { href: "/student", title: "الطالب والتلميذ مرشد", text: "جرّب التقييم الدلالي لشرحك على الأسئلة المنشورة." },
          { href: "/knowledge-map", title: "الخريطة المعرفية", text: "مفاهيم المساق وعلاقات المتطلبات وحالة النطاق." },
          { href: "/qa", title: "ضمان الجودة", text: "الفجوات الأربع، تحقق المخرجات، والتنبؤ بالتعثر." },
        ].map((item) => (
          <Link key={item.href} href={item.href} className="card block p-4 transition-colors hover:border-brand-300 hover:bg-brand-50/40">
            <strong className="text-ink-900">{item.title}</strong>
            <p className="mt-1 text-sm text-ink-600">{item.text}</p>
          </Link>
        ))}
      </nav>

      {/* ───── قفل النطاق ───── */}
      <SectionTitle icon={<Lock className="h-5 w-5" />}>قفل نطاق الصفحات المعتمد من المدرس</SectionTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        {db.courses.map((course) => {
          const scope = summarizeScope(db.lectures, course.id);
          const percent = scope.totalPages === 0 ? 0 : Math.round((scope.approvedPages / scope.totalPages) * 100);
          return (
            <article key={course.id} className="card p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-ink-900">{course.name}</h3>
                <span className="chip bg-ink-100 text-ink-700 ltr">{course.code}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden>
                <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: course.color }} />
              </div>
              <p className="mt-1 text-xs text-ink-500">
                {scope.approvedPages} من {scope.totalPages} صفحة معتمدة ({percent}٪)
              </p>
              <ul className="mt-3 space-y-1.5 text-sm">
                {db.lectures
                  .filter((lecture) => lecture.courseId === course.id)
                  .map((lecture) => (
                    <li key={lecture.id} className="flex items-center justify-between gap-2">
                      <span className="truncate text-ink-700">{lecture.title}</span>
                      {lecture.approvedPageRange ? (
                        <span className="chip shrink-0 bg-emerald-700 text-white ltr">
                          p.{lecture.approvedPageRange.from}–{lecture.approvedPageRange.to}
                        </span>
                      ) : (
                        <span className="chip shrink-0 bg-ink-600 text-white">غير معتمدة</span>
                      )}
                    </li>
                  ))}
              </ul>
            </article>
          );
        })}
      </div>

      {/* ───── حالة التخزين والمجموعات ───── */}
      <SectionTitle icon={<Database className="h-5 w-5" />}>حالة التخزين والمجموعات</SectionTitle>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 p-4 text-sm text-ink-600">
          <span>
            الملف: <code className="ltr rounded bg-ink-100 px-1.5 py-0.5">{status.storage.dataFile}</code>
          </span>
          <span>
            الحجم: <strong className="ltr">{nf.format(Math.round(status.storage.sizeBytes / 1024))} KB</strong>
          </span>
          <span>
            المخطط: <strong className="ltr">v{status.schemaVersion}</strong> • التطبيق <strong className="ltr">{status.version}</strong>
          </span>
        </div>
        <dl className="grid gap-px bg-ink-100 sm:grid-cols-2 lg:grid-cols-4">
          {status.counts.map((entry) => (
            <div key={entry.name} className="flex items-center justify-between bg-white px-4 py-2.5 text-sm">
              <dt className="text-ink-600">{COLLECTION_LABELS[entry.name] ?? entry.name}</dt>
              <dd className="font-bold text-ink-900 ltr">{nf.format(entry.count)}</dd>
            </div>
          ))}
        </dl>
      </div>

      <footer className="mt-10 border-t border-ink-200 pt-4 text-center text-xs text-ink-500">
        EduMaster AI • المرحلة الثانية: الاستيعاب، المحرك الهجين، ولوحة المدرس. واجهة الطالب الكاملة مع «مرشد» في المرحلة التالية.
      </footer>
    </main>
  );
}
