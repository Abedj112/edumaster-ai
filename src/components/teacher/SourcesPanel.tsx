"use client";

/**
 * «المصادر التعليمية»: قسم واحد يجمع (المحاضرات والمواد + رفع المحاضرات + تحديد النطاق المعتمد).
 *  • زر علوي «+ رفع مصدر / محاضرة جديدة» يفتح نافذة رفع (PDF / TXT / MD).
 *  • بطاقة مبسّطة لكل محاضرة: عنوانها وحالتها، قفل/حفظ نطاق الصفحات المعتمد بنقرة واحدة (approvedPageRange)،
 *    فتحها للعرض أمام الطلبة، ومعاينة المحتوى المستخرج والمفاهيم وحالة أسئلتها.
 */

import { CheckCircle2, ChevronDown, ChevronUp, Eye, FileUp, FileText, Library, Lock, LockOpen, Plus, Presentation, Sparkles, TriangleAlert } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EmptyState } from "@/components/cards";
import IconTile from "@/components/IconTile";
import { readResult, useSession } from "@/components/session/SessionProvider";
import type { Bootstrap, BootstrapCourse, BootstrapLecture, LectureDetail } from "@/components/teacher/types";
import { Button, Field, INPUT_CLASS, Modal, Spinner, useToast } from "@/components/ui";
import { useGroups } from "@/components/useGroups";
import type { LectureListItem } from "@/app/api/lectures/route";
import { BLOOM_LABELS, DIFFICULTY_LABELS } from "@/lib/labels";

const DocumentViewer = dynamic(() => import("@/components/viewer/DocumentViewer"), {
  loading: () => (
    <div className="card flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
      <Spinner className="h-5 w-5" /> جارٍ تحميل العارض…
    </div>
  ),
});

interface UploadResponse {
  lecture: BootstrapLecture;
  conceptCount: number;
  questionCount: number;
  chunkCount: number;
  engine: "ai" | "offline";
  warnings: string[];
  scopeNote: string;
}

/* 4MB على Vercel (حد الدوال ~4.5MB) و15MB خلاف ذلك؛ يأتي من next.config.mjs. */
const MAX_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? "15") || 15;

export default function SourcesPanel({ data, course, groupId, onChanged }: { data: Bootstrap; course: BootstrapCourse; groupId: string | null; onChanged: () => Promise<void> }) {
  const { apiFetch, writeBlocker } = useSession();
  const { groups } = useGroups();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewable, setViewable] = useState<LectureListItem[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const lectures = useMemo(() => data.lectures.filter((lecture) => lecture.courseId === course.id).sort((a, b) => a.order - b.order), [data.lectures, course.id]);

  /* قائمة العرض (صيغة العارض) تُجلب مرة لكل تغيّر في المحاضرات؛ فشلها لا يمنع إدارة النطاق. */
  const lectureKey = lectures.map((lecture) => `${lecture.id}:${lecture.approvedPageRange?.from ?? 0}-${lecture.approvedPageRange?.to ?? 0}`).join("|");
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const result = await readResult<{ lectures: LectureListItem[] }>(await apiFetch(`/api/lectures?courseId=${encodeURIComponent(course.id)}`));
        if (alive && result.ok && result.data) setViewable(result.data.lectures);
      } catch {
        /* العرض اختياري */
      }
    })();
    return () => {
      alive = false;
    };
  }, [apiFetch, course.id, lectureKey]);

  const sectionId = useMemo(() => {
    if (!groups) return null;
    return groups.find((group) => group.id === groupId)?.id ?? groups.find((group) => group.courseId === course.id)?.id ?? null;
  }, [groups, groupId, course.id]);

  const open = viewable.find((item) => item.id === openId) ?? null;
  if (open) return <DocumentViewer lecture={open} sectionId={sectionId} role="teacher" onClose={() => setOpenId(null)} />;

  return (
    <div className="space-y-5" data-testid="sources-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-600">
          {lectures.length === 0 ? "لا توجد مصادر بعد." : `${lectures.length} ${lectures.length === 1 ? "مصدر" : "مصادر"} في ${course.name} — ${course.totalPages} صفحة.`} اقفل نطاق كل محاضرة ليتعلّم التلميذ مرشد منه فقط.
        </p>
        <Button tone="primary" onClick={() => setUploadOpen(true)} disabled={writeBlocker !== null} title={writeBlocker ?? undefined} data-testid="upload-source">
          <Plus className="h-4 w-4" aria-hidden />
          رفع مصدر / محاضرة جديدة
        </Button>
      </div>

      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} course={course} onUploaded={onChanged} />

      {lectures.length === 0 ? (
        <EmptyState icon={Library} tone="sky" title="لا توجد مصادر في هذا المساق بعد" text="ارفع أول محاضرة (PDF أو TXT أو Markdown) لتُستخرج مفاهيمها وتُولَّد أسئلتها المسودّة، ثم اقفل النطاق المعتمد." actionLabel="رفع مصدر / محاضرة جديدة" onAction={() => setUploadOpen(true)} />
      ) : (
        <ul className="grid gap-4">
          {lectures.map((lecture) => (
            <li key={lecture.id}>
              <SourceCard lecture={lecture} canView={viewable.some((item) => item.id === lecture.id)} onView={() => setOpenId(lecture.id)} onChanged={onChanged} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function UploadModal({ open, onClose, course, onUploaded }: { open: boolean; onClose: () => void; course: BootstrapCourse; onUploaded: () => Promise<void> }) {
  const { apiFetch, writeBlocker } = useSession();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [chapter, setChapter] = useState("");
  const [uploading, setUploading] = useState(false);
  const [last, setLast] = useState<UploadResponse | null>(null);

  const close = useCallback(() => {
    if (uploading) return;
    setLast(null);
    onClose();
  }, [uploading, onClose]);

  async function upload(): Promise<void> {
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) {
      toast.error(`حجم الملف (${(file.size / 1024 / 1024).toFixed(1)}MB) يتجاوز الحد المسموح ${MAX_MB}MB. اضغط الـPDF أو قسّمه إلى أجزاء أصغر.`);
      return;
    }
    if (file.size === 0) {
      toast.error("الملف فارغ.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("courseId", course.id);
      if (title.trim()) form.set("title", title.trim());
      if (chapter.trim()) form.set("chapter", chapter.trim());
      let response: Response;
      try {
        response = await apiFetch("/api/lectures/upload", { method: "POST", body: form });
      } catch {
        toast.error("تعذّر الاتصال بالخادم أثناء الرفع. تحقق من الإنترنت وأعد المحاولة.");
        return;
      }
      const result = await readResult<UploadResponse>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "فشل رفع المحاضرة");
        return;
      }
      setLast(result.data);
      toast.success(`رُفعت «${result.data.lecture.title}»: ${result.data.conceptCount} مفاهيم و${result.data.questionCount} سؤالاً مسودّة`);
      setFile(null);
      setTitle("");
      setChapter("");
      if (fileRef.current) fileRef.current.value = "";
      await onUploaded();
    } finally {
      setUploading(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title={`رفع مصدر إلى ${course.name}`} wide>
      <p className="mb-4 text-sm text-ink-600">
        PDF أو TXT أو Markdown (حتى {MAX_MB}MB). يُستخرج النص الحقيقي لكل صفحة ويُرقَّم تراكمياً بعد صفحة {course.totalPages}، ثم تُستخرج المفاهيم وتُولَّد أسئلة مسودّة <strong>غير معتمدة</strong>.
      </p>
      <div className="space-y-3">
        <Field label="الملف">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className={`${INPUT_CLASS} file:me-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1 file:text-sm file:font-semibold file:text-white`}
            data-testid="upload-file"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="عنوان المحاضرة (اختياري)">
            <input className={INPUT_CLASS} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={90} placeholder="يُستنتج من الملف" />
          </Field>
          <Field label="الفصل (اختياري)">
            <input className={INPUT_CLASS} value={chapter} onChange={(event) => setChapter(event.target.value)} maxLength={120} placeholder="مثل: الفصل 7: الأشجار" />
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button onClick={close} disabled={uploading}>
            إغلاق
          </Button>
          <Button tone="primary" busy={uploading} disabled={!file || writeBlocker !== null} onClick={() => void upload()} title={writeBlocker ?? undefined} data-testid="upload-submit">
            <FileUp className="h-4 w-4" aria-hidden />
            رفع وتحليل
          </Button>
        </div>
      </div>
      {uploading ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-600" role="status">
          <Spinner /> جارٍ استخراج النص وتحليل المفاهيم… قد يستغرق ذلك دقيقة مع نموذج الذكاء.
        </p>
      ) : null}
      {last ? (
        <div className="mt-4 rounded-xl border border-emerald-900 bg-gradient-to-br from-emerald-600 to-emerald-900 p-4 text-sm text-white" role="status">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4" aria-hidden />
            «{last.lecture.title}» — ص. {last.lecture.startPage}–{last.lecture.endPage}
            <span className="chip bg-white text-emerald-800">{last.engine === "ai" ? "حلّله الذكاء الاصطناعي" : "حلّله المحرك المحلي"}</span>
          </div>
          <p className="mt-1">
            {last.chunkCount} مقطعاً • {last.conceptCount} مفاهيم • {last.questionCount} سؤالاً مسودّة. {last.scopeNote}
          </p>
          {last.warnings.length > 0 ? (
            <ul className="mt-2 list-disc ps-5 text-amber-100">
              {last.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function SourceCard({ lecture, canView, onView, onChanged }: { lecture: BootstrapLecture; canView: boolean; onView: () => void; onChanged: () => Promise<void> }) {
  const { apiFetch, writeBlocker } = useSession();
  const toast = useToast();
  const range = lecture.approvedPageRange;
  const [from, setFrom] = useState(String(range?.from ?? lecture.startPage));
  const [to, setTo] = useState(String(range?.to ?? lecture.endPage));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<LectureDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  /* مزامنة الحقول مع النطاق المحفوظ بعد إعادة التحميل. */
  useEffect(() => {
    setFrom(String(lecture.approvedPageRange?.from ?? lecture.startPage));
    setTo(String(lecture.approvedPageRange?.to ?? lecture.endPage));
  }, [lecture.approvedPageRange?.from, lecture.approvedPageRange?.to, lecture.startPage, lecture.endPage]);

  const fromNumber = Number(from);
  const toNumber = Number(to);
  const valid = Number.isInteger(fromNumber) && Number.isInteger(toNumber) && fromNumber >= lecture.startPage && toNumber <= lecture.endPage && fromNumber <= toNumber;
  const dirty = !range || range.from !== fromNumber || range.to !== toNumber;
  const locked = Boolean(range) && !dirty;
  const approvedPages = range ? range.to - range.from + 1 : 0;
  const totalPages = lecture.endPage - lecture.startPage + 1;
  const stats = lecture.questions;
  const Icon = lecture.format === "pptx" ? Presentation : FileText;

  async function saveScope(body: Record<string, unknown>, success: string): Promise<void> {
    setBusy(true);
    try {
      const result = await readResult<{ published: number; unpublished: number }>(
        await apiFetch(`/api/lectures/${lecture.id}/scope`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      );
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر حفظ النطاق");
        return;
      }
      const extra = result.data.published > 0 ? ` • نُشر ${result.data.published} سؤالاً معتمداً` : result.data.unpublished > 0 ? ` • أُوقف نشر ${result.data.unpublished} سؤالاً` : "";
      toast.success(success + extra);
      setDetail(null);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function toggleOpen(): Promise<void> {
    const next = !open;
    setOpen(next);
    if (next && !detail) {
      setLoadingDetail(true);
      try {
        const result = await readResult<LectureDetail>(await apiFetch(`/api/lectures/${lecture.id}`));
        if (result.ok && result.data) setDetail(result.data);
        else toast.error(result.error ?? "تعذّر تحميل المعاينة");
      } finally {
        setLoadingDetail(false);
      }
    }
  }

  return (
    <article className="card overflow-hidden" data-testid={`source-${lecture.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="flex min-w-0 flex-1 items-start gap-3 basis-64">
          <IconTile icon={Icon} tone="sky" size="md" />
          <div className="min-w-0">
            <h3 className="break-words text-base font-extrabold leading-6 text-ink-900">{lecture.title}</h3>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
              <span className="chip bg-ink-600 text-white ltr uppercase">{lecture.format}</span>
              {lecture.analysis ? (
                <span className={`chip ${lecture.analysis.engine === "ai" ? "bg-violet-700 text-white" : "bg-ink-600 text-white"}`}>
                  <Sparkles className="h-3 w-3" aria-hidden />
                  {lecture.analysis.engine === "ai" ? "ذكاء اصطناعي" : "محرك محلي"}
                </span>
              ) : null}
              <span>
                ص. <span className="ltr">{lecture.startPage}–{lecture.endPage}</span> ({totalPages})
              </span>
              <span>• {lecture.conceptCount} مفهوم</span>
              <span>• {stats.approved} معتمد / {stats.pending} بانتظار</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {range ? (
            <span className="chip bg-emerald-600 text-white" data-testid={`scope-chip-${lecture.id}`}>
              <Lock className="h-3 w-3" aria-hidden />
              مقفل: ص. <span className="ltr">{range.from}–{range.to}</span> ({approvedPages}/{totalPages})
            </span>
          ) : (
            <span className="chip bg-amber-500 text-slate-950" data-testid={`scope-chip-${lecture.id}`}>
              <LockOpen className="h-3 w-3" aria-hidden />
              غير معتمد — مخفي عن الطلبة
            </span>
          )}
          {canView ? (
            <Button small tone="primary" onClick={onView} data-testid={`open-${lecture.id}`}>
              <Eye className="h-3.5 w-3.5" aria-hidden />
              عرض للطلبة
            </Button>
          ) : null}
        </div>
      </div>

      <div className="border-t border-ink-100 bg-ink-50 px-4 py-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="من صفحة">
            <input type="number" className={`${INPUT_CLASS} ltr w-24`} value={from} min={lecture.startPage} max={lecture.endPage} onChange={(event) => setFrom(event.target.value)} aria-label="من صفحة" />
          </Field>
          <Field label="إلى صفحة">
            <input type="number" className={`${INPUT_CLASS} ltr w-24`} value={to} min={lecture.startPage} max={lecture.endPage} onChange={(event) => setTo(event.target.value)} aria-label="إلى صفحة" />
          </Field>
          <Button
            small
            onClick={() => {
              setFrom(String(lecture.startPage));
              setTo(String(lecture.endPage));
            }}
            disabled={busy}
          >
            كل الصفحات
          </Button>
          <Button
            tone="success"
            busy={busy}
            disabled={!valid || locked || writeBlocker !== null}
            title={writeBlocker ?? undefined}
            onClick={() => void saveScope({ from: fromNumber, to: toNumber }, `اعتُمد النطاق ص. ${fromNumber}–${toNumber}`)}
            data-testid={`lock-${lecture.id}`}
          >
            <Lock className="h-4 w-4" aria-hidden />
            {locked ? "النطاق محفوظ" : range ? "حفظ النطاق الجديد" : "قفل النطاق"}
          </Button>
          {range ? (
            <Button small tone="ghost" disabled={busy || writeBlocker !== null} onClick={() => void saveScope({ clear: true }, "أُلغي اعتماد النطاق")}>
              فك القفل
            </Button>
          ) : null}
        </div>
        {!valid ? (
          <p className="mt-2 flex items-center gap-1 text-xs text-red-700" role="alert">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
            النطاق يجب أن يقع بين {lecture.startPage} و{lecture.endPage} وأن تكون البداية قبل النهاية.
          </p>
        ) : null}
      </div>

      {lecture.analysis && lecture.analysis.warnings.length > 0 ? (
        <ul className="border-t border-ink-100 bg-gradient-to-br from-amber-600 to-orange-900 px-4 py-3 text-xs text-white">
          {lecture.analysis.warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-1.5">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {warning}
            </li>
          ))}
        </ul>
      ) : null}

      <button type="button" onClick={() => void toggleOpen()} aria-expanded={open} className="flex w-full items-center justify-between border-t border-ink-100 px-4 py-2.5 text-sm font-bold text-brand-800 hover:bg-ink-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
        معاينة المحتوى المستخرج والمفاهيم والأسئلة
        {open ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
      </button>

      {open ? (
        <div className="border-t border-ink-100 p-4">
          {loadingDetail || !detail ? (
            <p className="flex items-center gap-2 text-sm text-ink-500">
              <Spinner /> جارٍ التحميل…
            </p>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
              <div>
                <h4 className="mb-2 text-sm font-bold text-ink-800">النص المستخرج لكل صفحة</h4>
                <div className="max-h-96 space-y-3 overflow-y-auto pe-1">
                  {detail.pages.map((page) => {
                    const inDraft = valid && page.page >= fromNumber && page.page <= toNumber;
                    return (
                      <section key={page.page} className={`rounded-lg border bg-white p-3 text-sm ${inDraft ? "border-emerald-300 border-s-4 border-s-emerald-700" : "border-ink-200"}`}>
                        <div className="mb-1 flex items-center justify-between text-xs font-bold text-ink-500">
                          <span>
                            صفحة <span className="ltr">{page.page}</span>
                          </span>
                          <span className={inDraft ? "text-emerald-700" : "text-ink-400"}>{inDraft ? "ضمن النطاق" : "خارج النطاق"}</span>
                        </div>
                        <p className="whitespace-pre-wrap leading-7 text-ink-700">{page.text}</p>
                      </section>
                    );
                  })}
                </div>
              </div>
              <div>
                <h4 className="mb-2 text-sm font-bold text-ink-800">المفاهيم وأسئلتها</h4>
                <ul className="space-y-2">
                  {detail.concepts.map((concept) => (
                    <li key={concept.id} className="rounded-lg border border-ink-200 bg-white p-3 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-ink-900">{concept.title}</strong>
                        <span className={`chip shrink-0 ${concept.inScope ? "bg-emerald-600 text-white" : "bg-ink-600 text-white"}`}>{concept.inScope ? "ضمن النطاق" : "خارج النطاق"}</span>
                      </div>
                      <p className="mt-1 text-xs text-ink-500">
                        {BLOOM_LABELS[concept.bloomLevel]} • {DIFFICULTY_LABELS[concept.difficulty]} • ص. <span className="ltr">{concept.pages.join("، ")}</span> • {concept.keyPointCount} نقاط
                      </p>
                      <p className="mt-1 text-xs text-ink-500">
                        {concept.questionCount} أسئلة ({concept.approvedCount} معتمدة)
                      </p>
                    </li>
                  ))}
                  {detail.concepts.length === 0 ? <li className="rounded-lg border border-dashed border-ink-200 p-3 text-center text-xs text-ink-500">لا مفاهيم مستخرجة.</li> : null}
                </ul>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}
