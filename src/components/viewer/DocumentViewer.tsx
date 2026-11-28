"use client";

/**
 * العارض المدمج للمحاضرات والشرائح والمواد (للمدرس والطالب). يعرض PDF بثلاث طرق: (١) عارض المتصفح الأصلي داخل <object> على الشاشات
 * الكبيرة — محرك المتصفح يرسم الخطوط العربية متصلة تماماً؛ (٢) عارض المنصة (pdf.js على canvas، dir=ltr) بديلاً تلقائياً للهواتف
 * أو عند تعذّر العرض المدمج؛ (٣) النص المفهرس صفحةً صفحة لأي صيغة أخرى (PPTX/DOCX/TXT/MD) أو عند فشل الأصل.
 * زر «تحميل PDF» ظاهر دائماً في الشريط، وللمدرس تنبيه صغير إن كانت المحاضرة قديمة بلا ملف أصلي محفوظ. أثناء العرض تبقى لوحة جانبية بجانب المحتوى
 * (للمدرس: أسئلة الطلبة المجهولة لحظياً مرتبة؛ للطالب: الاستطلاع المفتوح وخانة «اسأل بسرية») دون أن تخفي المحتوى.
 * يعمل بملء الشاشة مع اللوحة الجانبية، وتنقّل بلوحة المفاتيح (← التالي / → السابق في الواجهة العربية).
 */

import { ArrowRight, ChevronLeft, ChevronRight, Download, FileText, Maximize2, Minimize2, MessageCircleQuestion, Minus, PanelLeftClose, Plus, Presentation, Sparkles, TriangleAlert } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import AnonAskBox from "@/components/student/AnonAskBox";
import PollsStudent, { useStudentPolls } from "@/components/student/PollsStudent";
import { Button, Spinner } from "@/components/ui";
import AnonSidePanel from "@/components/viewer/AnonSidePanel";
import StudyAssistant from "@/components/viewer/StudyAssistant";
import type { LectureListItem } from "@/app/api/lectures/route";

const PdfCanvas = dynamic(() => import("@/components/viewer/PdfCanvas"), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
      <Spinner className="h-5 w-5" /> جارٍ تحميل العارض…
    </div>
  ),
});

interface TextPage {
  page: number;
  text: string;
}

type ViewMode = "native" | "original" | "text";

/** هل يصلح عارض المتصفح الأصلي؟ شاشة كبيرة بمؤشر دقيق ومتصفح يعرض PDF مدمجاً (الهواتف تستعمل عارض المنصة). */
function nativePdfSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const desktop = window.matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine)").matches;
  return desktop && (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled === true;
}

const FORMAT_LABEL: Record<string, string> = { pdf: "PDF", pptx: "عرض تقديمي", docx: "مستند Word", txt: "نص", md: "نص Markdown" };

/** يحوّل نص الصفحة المفهرس إلى فقرات وعناوين بسيطة (## عنوان) بلا HTML خام. */
function PageText({ text, slide }: { text: string; slide: boolean }) {
  const blocks = useMemo(() => text.split(/\n{2,}/).filter((block) => block.trim()), [text]);
  return (
    <div className={slide ? "space-y-4" : "space-y-3"}>
      {blocks.map((block, index) => {
        const lines = block.split("\n");
        return (
          <div key={index} className="space-y-1.5">
            {lines.map((line, at) => {
              const heading = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
              if (heading) {
                const big = (heading[1] ?? "").length <= 2;
                return (
                  <p key={at} className={`${big ? (slide ? "text-3xl" : "text-xl") : "text-lg"} font-extrabold leading-snug text-ink-900`}>
                    {heading[2]}
                  </p>
                );
              }
              return (
                <p key={at} className={`${slide ? "text-xl" : "text-base"} whitespace-pre-wrap break-words leading-8 text-ink-800`}>
                  {line}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export default function DocumentViewer({ lecture, sectionId, role, onClose }: { lecture: LectureListItem; sectionId: string | null; role: "teacher" | "student"; onClose: () => void }) {
  const { apiFetch } = useSession();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pages, setPages] = useState<TextPage[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const hasPdf = lecture.format === "pdf" && lecture.hasOriginal;
  const [nativeAvailable] = useState<boolean>(() => hasPdf && nativePdfSupported());
  const [nativeFailed, setNativeFailed] = useState(false);
  const [mode, setMode] = useState<ViewMode>(hasPdf ? (nativeAvailable ? "native" : "original") : "text");
  const [pdfPages, setPdfPages] = useState(0);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [side, setSide] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const [sideTab, setSideTab] = useState<"main" | "study">("main");
  const [manualPage, setManualPage] = useState(1);
  const polls = useStudentPolls(role === "student");

  /* عند الفتح نُحضر العارض إلى أعلى الشاشة ليظهر كاملاً بما فيه اللوحة الجانبية. */
  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: "start" });
  }, []);

  const fileUrl = `/api/lectures/${encodeURIComponent(lecture.id)}/file`;

  /* فحص مسبق للملف الأصلي قبل تضمينه في عارض المتصفح (HEAD بلا تنزيل)؛ أي فشل ⇒ ننتقل تلقائياً إلى عارض المنصة. */
  useEffect(() => {
    if (mode !== "native") return undefined;
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(fileUrl, { method: "HEAD", credentials: "same-origin" });
        const type = response.headers.get("content-type") ?? "";
        if (alive && (!response.ok || !type.includes("application/pdf"))) throw new Error(`HTTP ${response.status}`);
      } catch (reason) {
        if (!alive) return;
        console.warn("[EduMaster] تعذّر العرض المدمج للمتصفح، سيُستخدم عارض المنصة:", reason);
        setNativeFailed(true);
        setMode("original");
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, fileUrl]);

  /* النص المفهرس: يُجلب عند الحاجة (وضع النص أو سقوط عارض الأصل). */
  const needText = mode === "text";
  useEffect(() => {
    if (!needText || pages) return undefined;
    let alive = true;
    void (async () => {
      try {
        const result = await readResult<{ pages: TextPage[] }>(await apiFetch(`/api/lectures/${encodeURIComponent(lecture.id)}/pages`));
        if (!alive) return;
        if (!result.ok || !result.data) throw new Error(result.error ?? "تعذّر تحميل المحتوى");
        setPages(result.data.pages);
      } catch (reason) {
        if (alive) setLoadError(reason instanceof Error ? reason.message : "تعذّر تحميل المحتوى");
      }
    })();
    return () => {
      alive = false;
    };
  }, [needText, pages, apiFetch, lecture.id]);

  const total = mode === "original" ? pdfPages : mode === "native" ? 0 : (pages?.length ?? 0);
  const clamp = useCallback((value: number) => Math.min(Math.max(1, value), Math.max(1, total)), [total]);
  useEffect(() => setPage((current) => clamp(current)), [clamp]);

  const go = useCallback((delta: number) => setPage((current) => clamp(current + delta)), [clamp]);

  /* لوحة المفاتيح: في الواجهة العربية السهم الأيسر = التالي. لا نعترض الكتابة داخل الحقول. */
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (event.key === "ArrowLeft" || event.key === "PageDown") go(1);
      else if (event.key === "ArrowRight" || event.key === "PageUp") go(-1);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [go]);

  useEffect(() => {
    const onChange = (): void => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      /* المتصفح يمنع ملء الشاشة: نتجاهل */
    }
  };

  const slide = lecture.format === "pptx";
  const current = mode === "text" ? (pages?.[page - 1] ?? null) : null;
  const hasMain = role === "teacher" ? Boolean(sectionId) : true;
  /* المساعد الدراسي متاح للطالب والمدرس؛ اللوحة الجانبية تظهر دائماً وفيها تبويبان عند وجود اللوحة الأصلية. */
  const hasSide = true;
  const SideIcon = role === "teacher" ? MessageCircleQuestion : MessageCircleQuestion;
  const activeTab: "main" | "study" = hasMain ? sideTab : "study";
  /* رقم الصفحة المحلي الذي يُرسَل للمساعد: في النص المفهرس رقم الصفحة المخزَّن (قد يبدأ من >1 ضمن نطاق الطالب)، وفي عارض المتصفح الأصلي يُدخله المستخدم يدوياً. */
  const nativeView = mode === "native";
  const studyPage = nativeView ? manualPage : mode === "text" ? (pages?.[page - 1]?.page ?? page) : page;
  const studyMax = nativeView ? lecture.pages : mode === "text" ? Math.max(...(pages?.map((entry) => entry.page) ?? [0]), 0) : total;

  return (
    <div ref={rootRef} className={`flex flex-col bg-ink-50 ${fullscreen ? "h-dvh p-3" : "h-[calc(100dvh-4.5rem)] min-h-[28rem] scroll-mt-16 rounded-2xl border border-ink-200"}`} data-testid="doc-viewer">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-200 bg-white px-3 py-2 sm:rounded-t-2xl">
        <div className="flex min-w-0 basis-full items-center gap-2 sm:basis-0 sm:flex-1">
          <Button small onClick={onClose} aria-label="رجوع إلى القائمة">
            <ArrowRight className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">القائمة</span>
          </Button>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-extrabold text-ink-900">
              {slide ? <Presentation className="h-4 w-4 shrink-0 text-brand-600" aria-hidden /> : <FileText className="h-4 w-4 shrink-0 text-brand-600" aria-hidden />}
              <span className="truncate">{lecture.title}</span>
            </p>
            <p className="truncate text-[11px] text-ink-500">
              {FORMAT_LABEL[lecture.format] ?? lecture.format}
              {lecture.chapter ? ` · ${lecture.chapter}` : ""}
            </p>
          </div>
        </div>

        {hasPdf ? (
          <div className="inline-flex overflow-hidden rounded-lg border border-ink-200 text-xs font-bold" role="group" aria-label="طريقة العرض">
            {nativeAvailable && !nativeFailed ? (
              <button type="button" onClick={() => setMode("native")} aria-pressed={mode === "native"} data-testid="mode-native" className={`px-2.5 py-1.5 ${mode === "native" ? "bg-brand-600 text-white" : "bg-white text-ink-700 hover:bg-ink-50"}`}>
                المتصفح
              </button>
            ) : null}
            <button type="button" onClick={() => setMode("original")} aria-pressed={mode === "original"} data-testid="mode-canvas" className={`px-2.5 py-1.5 ${mode === "original" ? "bg-brand-600 text-white" : "bg-white text-ink-700 hover:bg-ink-50"}`}>
              الصفحات
            </button>
            <button type="button" onClick={() => setMode("text")} aria-pressed={mode === "text"} data-testid="mode-text" className={`px-2.5 py-1.5 ${mode === "text" ? "bg-brand-600 text-white" : "bg-white text-ink-700 hover:bg-ink-50"}`}>
              النص
            </button>
          </div>
        ) : null}

        {mode === "original" ? (
          <div className="inline-flex items-center gap-1" role="group" aria-label="التكبير">
            <Button small onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.25).toFixed(2)))} aria-label="تصغير">
              <Minus className="h-4 w-4" aria-hidden />
            </Button>
            <span className="ltr w-11 text-center text-xs font-bold text-ink-600">{Math.round(zoom * 100)}%</span>
            <Button small onClick={() => setZoom((value) => Math.min(3, +(value + 0.25).toFixed(2)))} aria-label="تكبير">
              <Plus className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        ) : null}

        {mode !== "native" ? (
        <div className="inline-flex items-center gap-1" role="group" aria-label="التنقل بين الصفحات">
          <Button small onClick={() => go(-1)} disabled={page <= 1} aria-label="السابق" data-testid="viewer-prev">
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
          <span className="ltr min-w-14 text-center text-xs font-bold text-ink-700" data-testid="viewer-page">
            {total > 0 ? `${page} / ${total}` : "—"}
          </span>
          <Button small onClick={() => go(1)} disabled={page >= total} aria-label="التالي" data-testid="viewer-next">
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        ) : null}

        {lecture.hasOriginal ? (
          <a
            href={fileUrl}
            download={lecture.fileName}
            title="تنزيل الملف الأصلي أو فتحه في عارض جهازك"
            data-testid="viewer-download"
            className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-bold text-ink-700 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            <span>{lecture.format === "pdf" ? "تحميل PDF" : "تحميل الأصل"}</span>
          </a>
        ) : null}
        <Button small onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "إنهاء ملء الشاشة" : "ملء الشاشة"} data-testid="viewer-fullscreen">
          {fullscreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
        </Button>
        {hasSide ? (
          <Button small tone={side ? "primary" : "secondary"} onClick={() => setSide((value) => !value)} aria-pressed={side} aria-label={role === "teacher" ? "لوحة أسئلة الطلبة في المحاضرة" : "لوحة الأسئلة والاستطلاع"} data-testid="viewer-side-toggle">
            {side ? <PanelLeftClose className="h-4 w-4" aria-hidden /> : <SideIcon className="h-4 w-4" aria-hidden />}
            {role === "teacher" && newCount > 0 ? <span className="ltr rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{newCount}</span> : null}
          </Button>
        ) : null}
      </div>

      {role === "teacher" && !lecture.hasOriginal ? (
        <p className="flex items-start gap-2 border-b border-amber-300 bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-950" role="note" data-testid="no-original-note">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            هذه المحاضرة نسخة قديمة بلا {lecture.format === "pdf" ? "ملف PDF أصلي" : "ملف أصلي"} محفوظ (رُفعت قبل التحديث)، فيُعرض النص المستخرج فقط. أعد رفع الملف من «+ رفع مصدر / محاضرة جديدة» ليظهر الأصل للطلبة وللمدرس، ثم احذف النسخة القديمة.
          </span>
        </p>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-0 lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 sm:p-4" data-testid="viewer-content">
          {mode === "native" ? (
            <object data={`${fileUrl}#toolbar=1&navpanes=0&view=FitH`} type="application/pdf" aria-label={`الملف الأصلي: ${lecture.title}`} className="block h-full min-h-[28rem] w-full rounded-lg border border-ink-200 bg-white" data-testid="native-pdf">
              <div className="space-y-3 p-6 text-center text-sm text-ink-700">
                <p>متصفحك لا يعرض ملفات PDF داخل الصفحة.</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button small tone="primary" onClick={() => setMode("original")}>
                    استخدم عارض المنصة
                  </Button>
                  <a href={fileUrl} download={lecture.fileName} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-bold text-ink-700 hover:bg-ink-50">
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    تحميل PDF
                  </a>
                </div>
              </div>
            </object>
          ) : mode === "original" ? (
            <PdfCanvas
              url={fileUrl}
              page={page}
              zoom={zoom}
              onLoaded={setPdfPages}
              onFailed={() => {
                setMode("text");
              }}
            />
          ) : loadError ? (
            <p className="rounded-lg bg-red-700 p-4 text-sm text-white" role="alert">
              {loadError}
            </p>
          ) : !pages ? (
            <p className="flex items-center justify-center gap-2 p-10 text-ink-500" role="status">
              <Spinner /> جارٍ التحميل…
            </p>
          ) : !current ? (
            <p className="p-10 text-center text-ink-500">لا يوجد محتوى لهذه الصفحة.</p>
          ) : (
            <article
              className={`mx-auto w-full rounded-2xl bg-white shadow-card ${slide ? "flex min-h-[20rem] max-w-4xl flex-col justify-center border-t-8 border-brand-500 p-6 sm:p-10" : "max-w-3xl p-5 sm:p-8"}`}
              aria-label={`${slide ? "الشريحة" : "الصفحة"} ${page}`}
              data-testid="viewer-text-page"
            >
              <PageText text={current.text} slide={slide} />
            </article>
          )}
        </div>

        {hasSide && side ? (
          <aside className="flex max-h-[45dvh] min-h-0 w-full shrink-0 flex-col border-t border-ink-200 bg-white lg:max-h-none lg:w-80 lg:border-s lg:border-t-0" aria-label={role === "teacher" ? "أسئلة الطلبة والمساعد الدراسي" : "الأسئلة والاستطلاع والمساعد الدراسي"} data-testid="viewer-side">
            {hasMain ? (
              <div className="grid grid-cols-2 border-b border-ink-200 text-xs font-bold" role="tablist" aria-label="أقسام اللوحة الجانبية">
                <button type="button" role="tab" aria-selected={activeTab === "main"} onClick={() => setSideTab("main")} data-testid="side-tab-main" className={`flex items-center justify-center gap-1 px-2 py-2 ${activeTab === "main" ? "border-b-2 border-brand-600 bg-brand-50 text-brand-900" : "text-ink-700 hover:bg-ink-50"}`}>
                  <MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden /> {role === "teacher" ? "أسئلة الطلبة" : "الأسئلة"}
                  {role === "teacher" && newCount > 0 ? <span className="ltr rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{newCount}</span> : null}
                </button>
                <button type="button" role="tab" aria-selected={activeTab === "study"} onClick={() => setSideTab("study")} data-testid="side-tab-study" className={`flex items-center justify-center gap-1 px-2 py-2 ${activeTab === "study" ? "border-b-2 border-brand-600 bg-brand-50 text-brand-900" : "text-ink-700 hover:bg-ink-50"}`}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden /> المساعد
                </button>
              </div>
            ) : null}
            {/* اللوحتان تبقيان مركّبتين وتُخفى غير النشطة: عدّاد أسئلة الطلبة يستمر والمساعد لا يفقد إجابته عند التبديل. */}
            <div className={`min-h-0 flex-1 ${activeTab === "study" ? "" : "hidden"}`} data-testid="side-study">
              <StudyAssistant lectureId={lecture.id} page={studyPage} maxPage={studyMax} pageEditable={nativeView} onPageChange={setManualPage} />
            </div>
            {hasMain ? (
              <div className={`min-h-0 flex-1 flex-col ${activeTab === "main" ? "flex" : "hidden"}`} data-testid="side-main">
                {role === "teacher" && sectionId ? (
                  <AnonSidePanel sectionId={sectionId} onCount={setNewCount} />
                ) : (
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    {(polls.state?.open.length ?? 0) > 0 ? <PollsStudent polls={{ ...polls, state: polls.state ? { open: polls.state.open, recent: [] } : null }} /> : null}
                    <AnonAskBox compact />
                  </div>
                )}
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
