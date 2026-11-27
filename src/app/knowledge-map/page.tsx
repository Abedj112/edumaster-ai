import { Network } from "lucide-react";
import type { Metadata } from "next";

import KnowledgeGraph from "@/components/knowledge/KnowledgeGraph";
import { buildKnowledgeMapView, type MapViewer } from "@/lib/knowledgeMap";
import { requirePageUser } from "@/lib/pageGuard";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "الخريطة المعرفية" };

export default async function KnowledgeMapPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string; section?: string; focus?: string }>;
}) {
  const { course, section, focus } = await searchParams;
  const user = await requirePageUser(["student", "instructor", "qa_admin"], "/knowledge-map");
  const db = await getDatabase();
  const viewer: MapViewer = { role: user.role, studentId: user.studentId, teacherId: user.teacherId };
  const view = buildKnowledgeMapView(db, viewer, { courseId: course ?? null, sectionId: section ?? null });

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex items-start gap-3">
        <div className="rounded-2xl bg-brand-600 p-3 text-white shadow-card">
          <Network className="h-6 w-6" aria-hidden />
        </div>
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900">الخريطة المعرفية التفاعلية</h1>
          <p className="text-sm leading-6 text-ink-500">
            {user.role === "student"
              ? "عقد المفاهيم ملوّنة بحسب إتقانك أنت، مع المسار السببي الذي يربط تعثرك بفجوة في مفهوم سابق."
              : "نسبة الإتقان الجماعية لكل مفهوم، مع إبراز عقد الاختناق التي يتعثر فيها أكثر من 30% من الطلبة."}
          </p>
        </div>
      </div>
      {view ? (
        <KnowledgeGraph view={view} initialSelectedId={focus ?? null} />
      ) : (
        <div className="card p-6 text-ink-600">لا توجد مساقات متاحة لك في الخريطة المعرفية.</div>
      )}
    </main>
  );
}
