"use client";

/**
 * «المصادر التعليمية» (للطالب): قائمة محاضرات المجموعة مصنّفة بحسب الفصل، وفتح أي منها في العارض المدمج.
 * المدرس يرى كل ما رفعه (مع حالة الاعتماد) ويفتحه للعرض أمام الطلبة مع لوحة أسئلتهم؛ الطالب يرى المعتمد فقط.
 */

import IconTile from "@/components/IconTile";
import { FileText, Library, Presentation, Upload } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";

import { EmptyState, SectionTitle } from "@/components/cards";
import { readResult, useSession } from "@/components/session/SessionProvider";
import { Button, Spinner } from "@/components/ui";
import { useGroups } from "@/components/useGroups";
import type { LectureListItem } from "@/app/api/lectures/route";
import { GROUP_PARAM } from "@/lib/navigation";

const DocumentViewer = dynamic(() => import("@/components/viewer/DocumentViewer"), {
  loading: () => (
    <div className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
      <Spinner className="h-5 w-5" /> جارٍ تحميل العارض…
    </div>
  ),
});

const FORMAT_LABEL: Record<string, string> = { pdf: "PDF", pptx: "عرض", docx: "Word", txt: "نص", md: "Markdown" };

export default function LibraryPanel({ course, groupId, role, onReadingChange }: { course: { id: string; code: string; name: string }; groupId: string | null; role: "teacher" | "student"; /** يُبلَّغ بفتح/إغلاق القارئ ليُخفي التطبيق الشريطين العلويين (وضع القراءة الهادئ). */ onReadingChange?: (reading: boolean) => void }) {
  const { apiFetch } = useSession();
  const { groups } = useGroups();
  const [lectures, setLectures] = useState<LectureListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLectures(null);
    setOpenId(null);
    void (async () => {
      try {
        const result = await readResult<{ lectures: LectureListItem[] }>(await apiFetch(`/api/lectures?courseId=${encodeURIComponent(course.id)}`));
        if (!alive) return;
        if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل المحاضرات");
        setLectures(result.data.lectures);
        setError(null);
      } catch (reason) {
        if (alive) setError(reason instanceof Error ? reason.message : "تعذّر تحميل المحاضرات");
      }
    })();
    return () => {
      alive = false;
    };
  }, [apiFetch, course.id]);

  /* مجموعة الأسئلة الجانبية: مجموعة المساحة، وإلا أول مجموعة بمساق العرض. */
  const sectionId = useMemo(() => {
    if (!groups) return null;
    return groups.find((group) => group.id === groupId)?.id ?? groups.find((group) => group.courseId === course.id)?.id ?? null;
  }, [groups, groupId, course.id]);

  const byChapter = useMemo(() => {
    const map = new Map<string, LectureListItem[]>();
    for (const lecture of lectures ?? []) {
      const key = lecture.chapter.trim() || "محاضرات المساق";
      map.set(key, [...(map.get(key) ?? []), lecture]);
    }
    return [...map.entries()];
  }, [lectures]);

  const open = lectures?.find((lecture) => lecture.id === openId) ?? null;
  const isReading = open !== null;
  useEffect(() => {
    onReadingChange?.(isReading);
    return () => onReadingChange?.(false);
  }, [isReading, onReadingChange]);
  if (open) return <DocumentViewer lecture={open} sectionId={sectionId} role={role} onClose={() => setOpenId(null)} immersive={role === "student"} />;

  if (error && !lectures) {
    return (
      <p className="rounded-lg bg-red-700 p-4 text-sm text-white" role="alert">
        {error}
      </p>
    );
  }
  if (!lectures) {
    return (
      <p className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
        <Spinner className="h-5 w-5" /> جارٍ تحميل المحاضرات…
      </p>
    );
  }
  if (lectures.length === 0) {
    return role === "teacher" ? (
      <EmptyState icon={Library} tone="sky" title="لا توجد محاضرات في هذا المساق بعد" text="ارفع أول محاضرة (PDF أو PPTX أو DOCX أو نص) لتعرضها هنا داخل المنصة أمام طلبتك." actionLabel="رفع محاضرة" actionHref={`/teacher?tab=library${groupId ? `&${GROUP_PARAM}=${encodeURIComponent(groupId)}` : ""}`} />
    ) : (
      <EmptyState icon={Library} tone="sky" title="لا توجد محاضرات معتمدة بعد" text="تظهر هنا المحاضرات التي يعتمدها المدرس لمجموعتك. عُد لاحقاً." />
    );
  }

  return (
    <div className="space-y-6" data-testid="library-panel">
      {role === "teacher" ? (
        <div className="flex justify-end">
          <Link href={`/teacher?tab=library${groupId ? `&${GROUP_PARAM}=${encodeURIComponent(groupId)}` : ""}`} className="inline-flex items-center gap-1.5 rounded-xl border border-ink-200 bg-white px-4 py-2 text-sm font-bold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <Upload className="h-4 w-4" aria-hidden />
            رفع محاضرة جديدة
          </Link>
        </div>
      ) : null}
      {byChapter.map(([chapter, items]) => (
        <section key={chapter} aria-label={chapter}>
          <SectionTitle icon={Library} title={chapter} hint={`${items.length} ${items.length === 1 ? "مادة" : "مواد"}`} />
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((lecture) => {
              const Icon = lecture.format === "pptx" ? Presentation : FileText;
              return (
                <li key={lecture.id} className="card flex flex-col gap-3 p-4" data-testid={`library-item-${lecture.id}`}>
                  <div className="flex items-start gap-3">
                    <IconTile icon={Icon} tone="sky" size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-extrabold leading-6 text-ink-900">{lecture.title}</p>
                      <p className="mt-0.5 text-xs text-ink-500">
                        <span className="chip me-1 bg-ink-600 text-white">{FORMAT_LABEL[lecture.format] ?? lecture.format}</span>
                        <span className="ltr">{lecture.pages}</span> {lecture.format === "pptx" ? "شريحة" : "صفحة"}
                        {role === "teacher" && !lecture.approved ? <span className="chip ms-1 bg-amber-700 text-white">غير معتمدة</span> : null}
                      </p>
                    </div>
                  </div>
                  <Button tone="primary" className="mt-auto w-full" onClick={() => setOpenId(lecture.id)} data-testid={`open-${lecture.id}`}>
                    {role === "teacher" ? "عرض للطلبة" : "فتح"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
