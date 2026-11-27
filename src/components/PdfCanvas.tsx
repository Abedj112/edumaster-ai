"use client";

/**
 * عارض PDF داخل المنصة (pdf.js) يرسم صفحة واحدة على canvas بعرض الحاوية. يُحمَّل كسولاً (next/dynamic) ولا يدخل الحزمة الأولى.
 * يدعم التكبير، والانتقال بين الصفحات (يتحكم به الأب)، وإعادة الرسم عند تغيّر العرض. أي فشل ⇒ onFailed ليعرض الأب النص المفهرس بدلاً منه.
 */

import { useEffect, useRef, useState } from "react";

import { Spinner } from "@/components/ui";

interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}
interface PdfPage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number }; transform?: number[] }): { promise: Promise<void>; cancel(): void };
}

export default function PdfCanvas({
  url,
  page,
  zoom,
  onLoaded,
  onFailed,
}: {
  url: string;
  page: number;
  zoom: number;
  onLoaded: (pages: number) => void;
  onFailed: (reason: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const docRef = useRef<PdfDocument | null>(null);
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(0);
  const [rendering, setRendering] = useState(false);
  const loadedCb = useRef(onLoaded);
  const failedCb = useRef(onFailed);
  loadedCb.current = onLoaded;
  failedCb.current = onFailed;

  /* تحميل المستند مرة لكل رابط. */
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const task = pdfjs.getDocument({ url, withCredentials: true, standardFontDataUrl: "/pdfjs/standard_fonts/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true });
        const doc = (await task.promise) as unknown as PdfDocument;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        docRef.current = doc;
        loadedCb.current(doc.numPages);
        setReady(true);
      } catch (error) {
        if (!cancelled) {
          console.warn("[EduMaster] تعذّر فتح الـPDF الأصلي، سيُعرض النص المفهرس:", error);
          failedCb.current(error instanceof Error ? error.message : "تعذّر فتح الملف");
        }
      }
    })();
    return () => {
      cancelled = true;
      const doc = docRef.current;
      docRef.current = null;
      if (doc) void doc.destroy();
    };
  }, [url]);

  /* عرض الحاوية (يُراقَب لإعادة الرسم عند تغيير حجم النافذة أو اللوحة الجانبية). */
  useEffect(() => {
    const element = wrapRef.current;
    if (!element || typeof ResizeObserver === "undefined") return undefined;
    let timer = 0;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWidth((current) => (Math.abs(current - next) > 2 ? next : current)), 80);
    });
    observer.observe(element);
    setWidth(Math.round(element.getBoundingClientRect().width));
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  /* رسم الصفحة الحالية. */
  useEffect(() => {
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!ready || !doc || !canvas || width < 50) return undefined;
    let cancelled = false;
    let task: { promise: Promise<void>; cancel(): void } | null = null;
    setRendering(true);
    void (async () => {
      try {
        const target = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
        if (cancelled) return;
        const base = target.getViewport({ scale: 1 });
        const scale = (width / base.width) * zoom;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = target.getViewport({ scale });
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("canvas غير مدعوم");
        task = target.render({ canvasContext: context, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await task.promise;
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        if (!cancelled && name !== "RenderingCancelledException") failedCb.current(error instanceof Error ? error.message : "تعذّر رسم الصفحة");
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [ready, page, zoom, width]);

  return (
    <div ref={wrapRef} className="relative w-full overflow-auto" data-testid="pdf-canvas-wrap">
      {!ready || rendering ? (
        <div className="absolute start-3 top-3 z-10 flex items-center gap-2 rounded-lg bg-white/90 px-3 py-1.5 text-xs text-ink-600 shadow" role="status">
          <Spinner className="h-3.5 w-3.5" /> جارٍ الرسم…
        </div>
      ) : null}
      <canvas ref={canvasRef} className="mx-auto block max-w-none rounded-lg bg-white shadow-card" aria-label={`الصفحة ${page}`} />
    </div>
  );
}
