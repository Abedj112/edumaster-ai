import type { Metadata } from "next";

import StudentApp from "@/components/student/StudentApp";
import { requirePageUser } from "@/lib/pageGuard";

export const metadata: Metadata = { title: "الطالب والتلميذ مرشد" };

export const dynamic = "force-dynamic";

export default async function StudentPage({ searchParams }: { searchParams: Promise<{ concept?: string; plan?: string; code?: string; tab?: string; joined?: string; group?: string; joinError?: string; g?: string }> }) {
  const { concept, plan, code, tab, joined, group, joinError, g } = await searchParams;
  // حارس خادم: بلا جلسة ⇒ /login مع الحفاظ على رمز الدعوة (code) عند وجوده.
  await requirePageUser(["student", "instructor", "qa_admin"], code ? `/student?code=${encodeURIComponent(code.trim().slice(0, 40))}` : "/student");
  /* مساحة الدراسة (مجموعة/قسم/رابط عميق) تبدأ من أعلى الصفحة مباشرة لتلتصق الشريطان الأخضران بمستوى التنقل العلوي. */
  const workspace = Boolean(g || tab || concept || plan);
  return (
    <main className={`mx-auto max-w-7xl px-4 sm:px-6 ${workspace ? "pb-5 sm:pb-6" : "py-5 sm:py-6"}`}>
      <StudentApp
        initialConceptId={concept ?? null}
        initialPlanId={plan ?? null}
        initialCode={code?.trim().slice(0, 40) || null}
        initialTab={tab ?? null}
        groupId={g?.slice(0, 80) || null}
        notice={{ joined: joined ?? null, group: group?.slice(0, 80) ?? null, joinError: joinError ?? null }}
      />
    </main>
  );
}
