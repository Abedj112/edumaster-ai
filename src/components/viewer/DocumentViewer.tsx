"use client";

/**
 * قارئ المحاضرات والشرائح والمواد (للطالب والمدرس) بتصميم هادئ يركّز على المحتوى.
 * - شريط علوي موحّد وبسيط: رجوع، عنوان المحاضرة، مؤشر «صفحة 3 من 15» مع سابق/تالٍ، وقائمة «المزيد ⋯» تجمع كل الأدوات الثانوية
 *   (طريقة العرض، التكبير، التحميل، ملء الشاشة، إظهار/إخفاء لوحة المساعد) بدل نثرها على الشاشة.
 * - الحاسوب (من 768px): المستند على خلفية رمادية هادئة وبجانبه لوحة بيضاء عريضة (480px افتراضياً، 600px عند التوسيع، أو مطويّة)
 *   فيها تبويبان: «مساعد AI» و«أسئلة المحاضرة».
 * - الهاتف (< 768px): قسم واحد بملء الشاشة وشريط تبويب سفلي ثابت بثلاثة أزرار كبيرة: «الشرائح» و«مساعد AI» و«أسئلة المحاضرة»،
 *   ويتبع ارتفاع النافذة المرئي (visualViewport) فلا يختفي مربع الكتابة خلف لوحة المفاتيح.
 * - عرض PDF بثلاث طرق: عارض المتصفح الأصلي (شاشات كبيرة)، عارض المنصة (pdf.js)، أو النص المفهرس لأي صيغة أخرى أو عند فشل الأصل.
 * - وضع تركيز المساعد: عند التركيز على مربع كتابة المساعد (حاسوب أو هاتف) يتحوّل القارئ كله إلى واجهة ملء الشاشة (fixed inset-0 z-50) تختفي فيها
 *   ترويسة القارئ والمستند وشريط التبويب والويدجات العلوية، ويبقى المساعد وحده بارتفاع الشاشة المرئي (visualViewport)؛ «رجوع للشرائح» أو Escape يعيدان العرض.
 * - للمدرس: أسئلة الطلبة المجهولة لحظياً في «أسئلة المحاضرة»؛ للطالب: الاستطلاع المفتوح وخانة «اسأل بسرية». تنقّل بلوحة المفاتيح (← التالي / → السابق).
 */

import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FoldHorizontal,
  Maximize2,
  MessageCircleQuestion,
  Minimize2,
  Minus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation,
  Sparkles,
  TriangleAlert,
  UnfoldHorizontal,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useBodyScrollLock, useVisualViewportBox } from "@/components/FocusShell";
import { readResult, useSession } from "@/components/session/SessionProvider";
import AnonAskBox from "@/components/student/AnonAskBox";
import PollsStudent, { useStudentPolls } from "@/components/student/PollsStudent";
import { Spinner } from "@/components/ui";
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
type MobileSection = "doc" | "ai" | "qa";

/** ارتفاع الشريط العلوي الثابت في AppShell (h-14) الذي تبدأ تحته مساحة القراءة على الهاتف. */
const TOP_STRIP_PX = 56;
const MOBILE_QUERY = "(max-width: 767px)";

function subscribeMobile(callback: () => void): () => void {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function useIsMobile(): boolean {
  return useSyncExternalStore(subscribeMobile, () => window.matchMedia(MOBILE_QUERY).matches, () => false);
}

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

const iconButton =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-800 transition hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-40";

const menuItem = "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-bold text-ink-800 hover:bg-ink-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400";

export default function DocumentViewer({
  lecture,
  sectionId,
  role,
  onClose,
  immersive = false,
}: {
  lecture: LectureListItem;
  sectionId: string | null;
  role: "teacher" | "student";
  onClose: () => void;
  /** وضع القراءة الكامل للطالب: تحت الشريط العلوي مباشرة بكامل الارتفاع بلا ترويسات التطبيق. */
  immersive?: boolean;
}) {
  const { apiFetch } = useSession();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const isMobile = useIsMobile();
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
  const [wide, setWide] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const [sideTab, setSideTab] = useState<"main" | "study">("study");
  const [section, setSection] = useState<MobileSection>("doc");
  const [manualPage, setManualPage] = useState(1);
  const [aiFocus, setAiFocus] = useState(false);
  const polls = useStudentPolls(role === "student");

  /* عند الفتح نُحضر القارئ إلى أعلى الشاشة ليظهر كاملاً. */
  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: "start" });
  }, []);

  /* الارتفاع المرئي الفعلي (يتقلص مع لوحة مفاتيح الهاتف) على الهاتف وفي وضع تركيز المساعد. */
  const viewport = useVisualViewportBox(isMobile || aiFocus);
  const focusing = aiFocus && !fullscreen;
  useBodyScrollLock(focusing);

  /* Escape يخرج من وضع تركيز المساعد. */
  useEffect(() => {
    if (!aiFocus) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setAiFocus(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [aiFocus]);
  const keyboardOpen = isMobile && viewport !== null && typeof window !== "undefined" && viewport.height < window.innerHeight - 140;

  /* قائمة «المزيد»: تُغلق بالنقر خارجها أو Escape. */
  useEffect(() => {
    if (!moreOpen) return undefined;
    const onDown = (event: MouseEvent | TouchEvent): void => {
      if (moreRef.current && event.target instanceof Node && !moreRef.current.contains(event.target)) setMoreOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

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
    setMoreOpen(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      /* المتصفح يمنع ملء الشاشة: نتجاهل */
    }
  };

  const chooseMode = (next: ViewMode): void => {
    setMode(next);
    setMoreOpen(false);
  };

  const slide = lecture.format === "pptx";
  const current = mode === "text" ? (pages?.[page - 1] ?? null) : null;
  const hasMain = role === "teacher" ? Boolean(sectionId) : true;
  const mainLabel = role === "teacher" ? "أسئلة الطلبة" : "أسئلة المحاضرة";
  const activeTab: "main" | "study" = isMobile ? (section === "qa" && hasMain ? "main" : "study") : hasMain ? sideTab : "study";
  const showDoc = isMobile ? section === "doc" : true;
  const showSide = isMobile ? section !== "doc" : side;
  /* رقم الصفحة المحلي الذي يُرسَل للمساعد: في النص المفهرس رقم الصفحة المخزَّن (قد يبدأ من >1 ضمن نطاق الطالب)، وفي عارض المتصفح الأصلي يُدخله المستخدم يدوياً. */
  const nativeView = mode === "native";
  const studyPage = nativeView ? manualPage : mode === "text" ? (pages?.[page - 1]?.page ?? page) : page;
  const studyMax = nativeView ? lecture.pages : mode === "text" ? Math.max(...(pages?.map((entry) => entry.page) ?? [0]), 0) : total;

  const rootClass = fullscreen
    ? "h-dvh"
    : focusing
      ? "fixed inset-x-0 top-0 z-50 h-[100dvh]"
      : isMobile
        ? "fixed inset-x-0 bottom-0 z-30"
        : immersive
          ? "h-[calc(100dvh-3.5rem)] min-h-[28rem] scroll-mt-14"
          : "h-[calc(100dvh-4.5rem)] min-h-[28rem] scroll-mt-16 rounded-2xl border border-ink-200";
  const rootStyle = focusing
    ? viewport
      ? { top: viewport.top, height: viewport.height, bottom: "auto" }
      : undefined
    : isMobile && !fullscreen
      ? keyboardOpen && viewport
        ? { top: viewport.top, height: viewport.height, bottom: "auto" }
        : viewport
          ? { top: TOP_STRIP_PX, height: Math.max(240, viewport.height - TOP_STRIP_PX), bottom: "auto" }
          : { top: TOP_STRIP_PX }
      : undefined;

  const sideWidth = wide ? "min(600px, 52vw)" : "min(480px, 38vw)";

  const mobileTabs: Array<{ id: MobileSection; label: string; icon: typeof FileText; badge?: number }> = [
    { id: "doc", label: "الشرائح", icon: slide ? Presentation : FileText },
    { id: "ai", label: "مساعد AI", icon: Sparkles },
    ...(hasMain ? [{ id: "qa" as const, label: "أسئلة المحاضرة", icon: MessageCircleQuestion, badge: role === "teacher" ? newCount : 0 }] : []),
  ];

  return (
    <div ref={rootRef} className={`flex flex-col overflow-hidden bg-ink-100 ${rootClass}`} style={rootStyle} data-testid="doc-viewer" data-mobile={isMobile ? "1" : "0"}>
      {/* ───── الشريط العلوي الموحّد ───── */}
      <header className={`relative z-20 h-14 shrink-0 items-center gap-2 border-b border-ink-200 bg-white px-2 sm:px-3 ${focusing ? "hidden" : "flex"}`} data-testid="viewer-bar">
        <button type="button" onClick={onClose} className={iconButton} aria-label="رجوع إلى القائمة" title="رجوع" data-testid="viewer-back">
          <ArrowRight className="h-5 w-5" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 truncate text-sm font-extrabold text-ink-900 sm:text-base" title={lecture.title} data-testid="viewer-title">
          {lecture.title}
        </h2>

        {mode !== "native" ? (
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="التنقل بين الصفحات">
            <button type="button" onClick={() => go(-1)} disabled={page <= 1} className={iconButton} aria-label="السابق" data-testid="viewer-prev">
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
            <span className="min-w-[4.5rem] text-center text-xs font-extrabold text-ink-800 sm:min-w-[6rem] sm:text-sm" aria-live="polite" data-testid="viewer-page">
              {total > 0 ? (
                <>
                  <span className="hidden sm:inline">صفحة </span>
                  <span className="ltr inline-block">{page}</span> من <span className="ltr inline-block">{total}</span>
                </>
              ) : (
                "—"
              )}
            </span>
            <button type="button" onClick={() => go(1)} disabled={page >= total} className={iconButton} aria-label="التالي" data-testid="viewer-next">
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
          </div>
        ) : null}

        {/* المزيد ⋯ */}
        <div ref={moreRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMoreOpen((value) => !value)}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            className={`${iconButton} relative w-auto gap-1 px-2.5 text-sm font-bold`}
            data-testid="viewer-more"
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden />
            <span className="hidden md:inline">المزيد</span>
            {role === "teacher" && newCount > 0 ? <span className="absolute -end-1 -top-1 h-3 w-3 rounded-full bg-rose-600 ring-2 ring-white" aria-hidden /> : null}
          </button>
          {moreOpen ? (
            <div role="menu" aria-label="المزيد" className="absolute end-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1rem)] space-y-1 rounded-2xl border border-ink-200 bg-white p-2 shadow-xl" data-testid="viewer-more-menu">
              <p className="px-3 py-1 text-xs text-ink-500">
                {FORMAT_LABEL[lecture.format] ?? lecture.format}
                {lecture.chapter ? ` · ${lecture.chapter}` : ""}
                {lecture.pages > 0 ? ` · ${lecture.pages} ${slide ? "شريحة" : "صفحة"}` : ""}
              </p>

              {hasPdf ? (
                <div role="group" aria-label="طريقة العرض" className="space-y-0.5 border-t border-ink-100 pt-1">
                  <p className="px-3 py-1 text-xs font-extrabold text-ink-600">طريقة العرض</p>
                  {nativeAvailable && !nativeFailed ? (
                    <button type="button" role="menuitemradio" aria-checked={mode === "native"} onClick={() => chooseMode("native")} className={`${menuItem} ${mode === "native" ? "bg-brand-50 text-brand-900" : ""}`} data-testid="mode-native">
                      عارض المتصفح
                    </button>
                  ) : null}
                  <button type="button" role="menuitemradio" aria-checked={mode === "original"} onClick={() => chooseMode("original")} className={`${menuItem} ${mode === "original" ? "bg-brand-50 text-brand-900" : ""}`} data-testid="mode-canvas">
                    الصفحات الأصلية
                  </button>
                  <button type="button" role="menuitemradio" aria-checked={mode === "text"} onClick={() => chooseMode("text")} className={`${menuItem} ${mode === "text" ? "bg-brand-50 text-brand-900" : ""}`} data-testid="mode-text">
                    النص المستخرج
                  </button>
                </div>
              ) : null}

              {mode === "original" ? (
                <div className="flex items-center justify-between gap-2 border-t border-ink-100 px-3 py-2" role="group" aria-label="التكبير">
                  <span className="text-sm font-bold text-ink-800">التكبير</span>
                  <span className="inline-flex items-center gap-1">
                    <button type="button" className={iconButton} onClick={() => setZoom((value) => Math.max(0.5, +(value - 0.25).toFixed(2)))} aria-label="تصغير">
                      <Minus className="h-4 w-4" aria-hidden />
                    </button>
                    <span className="ltr w-12 text-center text-xs font-bold text-ink-700">{Math.round(zoom * 100)}%</span>
                    <button type="button" className={iconButton} onClick={() => setZoom((value) => Math.min(3, +(value + 0.25).toFixed(2)))} aria-label="تكبير">
                      <Plus className="h-4 w-4" aria-hidden />
                    </button>
                  </span>
                </div>
              ) : null}

              <div className="space-y-0.5 border-t border-ink-100 pt-1">
                {lecture.hasOriginal ? (
                  <a href={fileUrl} download={lecture.fileName} role="menuitem" onClick={() => setMoreOpen(false)} className={menuItem} data-testid="viewer-download" title="تنزيل الملف الأصلي أو فتحه في عارض جهازك">
                    <Download className="h-4 w-4 shrink-0" aria-hidden />
                    {lecture.format === "pdf" ? "تحميل PDF" : "تحميل الأصل"}
                  </a>
                ) : null}
                <button type="button" role="menuitem" onClick={() => void toggleFullscreen()} className={menuItem} data-testid="viewer-fullscreen">
                  {fullscreen ? <Minimize2 className="h-4 w-4 shrink-0" aria-hidden /> : <Maximize2 className="h-4 w-4 shrink-0" aria-hidden />}
                  {fullscreen ? "إنهاء ملء الشاشة" : "ملء الشاشة"}
                </button>
                {!isMobile ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSide((value) => !value);
                      setMoreOpen(false);
                    }}
                    className={menuItem}
                    aria-pressed={side}
                    data-testid="viewer-side-toggle"
                  >
                    {side ? <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden /> : <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden />}
                    {side ? "إخفاء لوحة المساعد" : "إظهار لوحة المساعد"}
                    {role === "teacher" && newCount > 0 ? <span className="ltr ms-auto rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{newCount}</span> : null}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </header>

      {role === "teacher" && !lecture.hasOriginal && !focusing ? (
        <p className="flex items-start gap-2 border-b border-amber-300 bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-950" role="note" data-testid="no-original-note">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            هذه المحاضرة نسخة قديمة بلا {lecture.format === "pdf" ? "ملف PDF أصلي" : "ملف أصلي"} محفوظ (رُفعت قبل التحديث)، فيُعرض النص المستخرج فقط. أعد رفع الملف من «+ رفع مصدر / محاضرة جديدة» ليظهر الأصل للطلبة وللمدرس، ثم احذف النسخة القديمة.
          </span>
        </p>
      ) : null}

      {/* ───── المحتوى: المستند + اللوحة الجانبية ───── */}
      <div className="flex min-h-0 flex-1">
        <div className={`relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-ink-100 p-3 sm:p-6 ${showDoc && !focusing ? "" : "hidden"}`} data-testid="viewer-content">
          {mode === "native" ? (
            <object data={`${fileUrl}#toolbar=1&navpanes=0&view=FitH`} type="application/pdf" aria-label={`الملف الأصلي: ${lecture.title}`} className="block h-full min-h-[28rem] w-full rounded-lg border border-ink-200 bg-white" data-testid="native-pdf">
              <div className="space-y-3 p-6 text-center text-sm text-ink-700">
                <p>متصفحك لا يعرض ملفات PDF داخل الصفحة.</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" onClick={() => setMode("original")} className="rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white hover:bg-brand-700">
                    استخدم عارض المنصة
                  </button>
                  <a href={fileUrl} download={lecture.fileName} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-2.5 py-2 text-xs font-bold text-ink-700 hover:bg-ink-50">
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
              className={`mx-auto w-full rounded-xl bg-white shadow-sm ring-1 ring-ink-200 ${slide ? "flex min-h-[20rem] max-w-4xl flex-col justify-center border-t-8 border-brand-500 p-6 sm:p-10" : "max-w-3xl p-5 sm:p-10"}`}
              aria-label={`${slide ? "الشريحة" : "الصفحة"} ${page}`}
              data-testid="viewer-text-page"
            >
              <PageText text={current.text} slide={slide} />
            </article>
          )}
          {!isMobile && !side ? (
            <button
              type="button"
              onClick={() => setSide(true)}
              className="fixed bottom-5 end-5 z-30 inline-flex h-11 items-center gap-2 rounded-full bg-brand-700 px-4 text-sm font-extrabold text-white shadow-lift hover:bg-brand-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
              data-testid="viewer-side-open"
            >
              <Sparkles className="h-4 w-4" aria-hidden /> مساعد AI
              {role === "teacher" && newCount > 0 ? <span className="ltr rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{newCount}</span> : null}
            </button>
          ) : null}
        </div>

        <aside
          className={`flex min-h-0 flex-col bg-white ${showSide || focusing ? "" : "hidden"} ${isMobile || focusing ? "w-full" : "shrink-0 border-s border-ink-200 transition-[width] duration-200"}`}
          style={isMobile || focusing ? (focusing ? { width: "100%" } : undefined) : { width: sideWidth, minWidth: 320 }}
          aria-label={role === "teacher" ? "أسئلة الطلبة والمساعد الدراسي" : "المساعد الدراسي وأسئلة المحاضرة"}
          data-testid="viewer-side"
          data-wide={wide ? "1" : "0"}
        >
          {!isMobile && !focusing ? (
            <div className="flex items-stretch border-b border-ink-200" data-testid="side-header">
              {hasMain ? (
                <div className="grid min-w-0 flex-1 grid-cols-2 text-sm font-extrabold" role="tablist" aria-label="أقسام اللوحة الجانبية">
                  <button type="button" role="tab" aria-selected={activeTab === "study"} onClick={() => setSideTab("study")} data-testid="side-tab-study" className={`flex items-center justify-center gap-1.5 px-2 py-3 ${activeTab === "study" ? "border-b-2 border-brand-600 bg-brand-50 text-brand-900" : "text-ink-700 hover:bg-ink-50"}`}>
                    <Sparkles className="h-4 w-4" aria-hidden /> مساعد AI
                  </button>
                  <button type="button" role="tab" aria-selected={activeTab === "main"} onClick={() => setSideTab("main")} data-testid="side-tab-main" className={`flex items-center justify-center gap-1.5 px-2 py-3 ${activeTab === "main" ? "border-b-2 border-brand-600 bg-brand-50 text-brand-900" : "text-ink-700 hover:bg-ink-50"}`}>
                    <MessageCircleQuestion className="h-4 w-4" aria-hidden /> {mainLabel}
                    {role === "teacher" && newCount > 0 ? <span className="ltr rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{newCount}</span> : null}
                  </button>
                </div>
              ) : (
                <p className="flex min-w-0 flex-1 items-center gap-1.5 px-3 py-3 text-sm font-extrabold text-ink-900">
                  <Sparkles className="h-4 w-4 text-brand-600" aria-hidden /> مساعد AI
                </p>
              )}
              <div className="flex items-center gap-1 border-s border-ink-100 px-1.5">
                <button type="button" onClick={() => setWide((value) => !value)} className={iconButton} aria-label={wide ? "تصغير عرض اللوحة" : "توسيع اللوحة"} title={wide ? "تصغير اللوحة" : "توسيع اللوحة"} aria-pressed={wide} data-testid="side-expand">
                  {wide ? <FoldHorizontal className="h-4 w-4" aria-hidden /> : <UnfoldHorizontal className="h-4 w-4" aria-hidden />}
                </button>
                <button type="button" onClick={() => setSide(false)} className={iconButton} aria-label="طيّ اللوحة" title="طيّ اللوحة" data-testid="side-collapse">
                  <PanelLeftClose className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </div>
          ) : null}

          {/* اللوحتان تبقيان مركّبتين وتُخفى غير النشطة: عدّاد أسئلة الطلبة يستمر والمساعد لا يفقد محادثته عند التبديل. */}
          <div className={`min-h-0 flex-1 ${activeTab === "study" ? "" : "hidden"}`} data-testid="side-study">
            <StudyAssistant lectureId={lecture.id} page={studyPage} maxPage={studyMax} pageEditable={nativeView} onPageChange={setManualPage} focusMode={focusing} onFocusModeChange={setAiFocus} />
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
      </div>

      {/* ───── الهاتف: شريط تبويب سفلي ثابت بثلاثة أزرار كبيرة ───── */}
      {isMobile && !keyboardOpen && !focusing ? (
        <nav className="grid shrink-0 border-t border-ink-200 bg-white pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${mobileTabs.length}, minmax(0, 1fr))` }} role="tablist" aria-label="أقسام القارئ" data-testid="mobile-tabs">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(tab.id)}
                data-testid={`m-tab-${tab.id}`}
                className={`relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-extrabold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400 ${active ? "bg-brand-50 text-brand-900 shadow-[inset_0_3px_0_0] shadow-brand-600" : "text-ink-700 active:bg-ink-50"}`}
              >
                <Icon className="h-6 w-6" aria-hidden />
                {tab.label}
                {tab.badge ? <span className="ltr absolute end-3 top-2 rounded-full bg-rose-600 px-1.5 text-[10px] text-white">{tab.badge}</span> : null}
              </button>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
