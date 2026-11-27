import type { Metadata } from "next";

import TeacherApp from "@/components/teacher/TeacherApp";
import { requirePageUser } from "@/lib/pageGuard";

export const metadata: Metadata = { title: "لوحة المدرس" };

export const dynamic = "force-dynamic";

export default async function TeacherPage({ searchParams }: { searchParams: Promise<{ tab?: string; g?: string }> }) {
  const { tab, g } = await searchParams;
  // حارس خادم: بلا جلسة ⇒ /login؛ الطالب ⇒ صفحته. (المدرس يكتب، وضمان الجودة يقرأ فقط.)
  await requirePageUser(["instructor", "qa_admin"], tab ? `/teacher?tab=${encodeURIComponent(tab.slice(0, 30))}` : "/teacher");
  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-6">
      <TeacherApp initialTab={tab ?? null} groupId={g?.slice(0, 80) || null} />
    </main>
  );
}
