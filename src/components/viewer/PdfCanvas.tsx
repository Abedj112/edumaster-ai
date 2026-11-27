"use client";

/**
 * عارض PDF داخل المنصة (pdf.js) يرسم صفحة واحدة على canvas بعرض الحاوية. يُحمَّل كسولاً (next/dynamic) ولا يدخل الحزمة الأولى.
 * يدعم التكبير، والانتقال بين الصفحات (يتحكم به الأب)، وإعادة الرسم عند تغيّر العرض أو كثافة الشاشة. أي فشل ⇒ onFailed ليعرض الأب النص المفهرس بدلاً منه.
 *
 * العربية والخطوط: يمرَّر إلى pdf.js خرائط الترميز (cMapUrl + cMapPacked) والخطوط القياسية (standardFontDataUrl) وملفات wasm/ICC
 * من /pdfjs/ — وهي تُنسخ من node_modules إلى public/pdfjs تلقائياً (scripts/copy-pdfjs-assets.mjs عبر postinstall/prebuild).
 * اتجاه النص: الـcanvas يرث direction من الصفحة (RTL في المنصة) فيرسم fillText الحروف بترتيب معكوس ومتداخل فتظهر العربية منفصلة؛
 * لذلك يُثبَّت اتجاه الـcanvas على LTR (كما يفعل عارض pdf.js الرسمي) وتبقى الصفحة نفسها RTL.
 * الحدّة: يُرسم الـcanvas بدقة الشاشة الفعلية (window.devicePixelRatio) مع بقاء العرض المنطقي عبر CSS، وبأبعاد مضبوطة على
 * البكسلات الفيزيائية كي لا يعيد المتصفح تحجيم الصورة (وهو سبب الضبابية)، مع سقف لمساحة الـcanvas يحمي ذاكرة الجوال.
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

/** مجلد أصول pdf.js المنسوخة إلى public/pdfjs. */
const ASSET_BASE = "/pdfjs/";
/** ملف يُستعمل لفحص وجود الأصول مرة واحدة لكل جلسة (يظهر تحذير في الـconsole إن غاب). */
const ASSET_PROBE = `${ASSET_BASE}standard_fonts/LiberationSans-Regular.ttf`;
/** أقصى مساحة canvas بالبكسل (حدّ Safari على iOS ≈ 16.7 مليون) وأقصى بعد منفرد. */
const MAX_CANVAS_PIXELS = 16_777_216;
const MAX_CANVAS_SIDE = 16_384;

let assetsChecked = false;
function probeAssets(): void {
  if (assetsChecked) return;
  assetsChecked = true;
  void fetch(ASSET_PROBE, { method: "HEAD", credentials: "same-origin" })
    .then((response) => {
      if (!response.ok) console.warn(`[EduMaster] أصول pdf.js غير موجودة (${ASSET_PROBE} ⇒ ${response.status}): ستظهر الحروف العربية منفصلة. شغّل «npm run pdfjs:assets» وأعد النشر.`);
    })
    .catch(() => undefined);
}

/** كثافة بكسلات الشاشة الحالية، وتُحدَّث عند تغيّر تكبير المتصفح أو نقل النافذة بين شاشتين. */
function useDevicePixelRatio(): number {
  const [ratio, setRatio] = useState(1);
  useEffect(() => {
    let media: MediaQueryList | null = null;
    const read = (): number => Math.max(1, window.devicePixelRatio || 1);
    const onChange = (): void => {
      setRatio(read());
      bind();
    };
    const bind = (): void => {
      media?.removeEventListener("change", onChange);
      media = window.matchMedia(`(resolution: ${read()}dppx)`);
      media.addEventListener("change", onChange);
    };
    setRatio(read());
    bind();
    return () => media?.removeEventListener("change", onChange);
  }, []);
  return ratio;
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
  const pixelRatio = useDevicePixelRatio();
  const loadedCb = useRef(onLoaded);
  const failedCb = useRef(onFailed);
  loadedCb.current = onLoaded;
  failedCb.current = onFailed;

  /* تحميل المستند مرة لكل رابط. */
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    probeAssets();
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const task = pdfjs.getDocument({
          url,
          withCredentials: true,
          cMapUrl: `${ASSET_BASE}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
          wasmUrl: `${ASSET_BASE}wasm/`,
          iccUrl: `${ASSET_BASE}iccs/`,
        });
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

  /* رسم الصفحة الحالية بدقة الشاشة الفعلية. */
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
        const viewport = target.getViewport({ scale: (width / base.width) * zoom });

        /* مقياس الإخراج = كثافة الشاشة، مخفَّضاً عند تجاوز سقف الذاكرة (تكبير كبير على شاشة عالية الكثافة). */
        let outputScale = pixelRatio;
        outputScale = Math.min(outputScale, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)), MAX_CANVAS_SIDE / viewport.width, MAX_CANVAS_SIDE / viewport.height);
        outputScale = Math.max(1, outputScale);

        /* أبعاد الـcanvas بالبكسلات الفيزيائية الصحيحة، والعرض المنطقي = البكسلات ÷ المقياس تماماً (تطابق 1:1 مع الشاشة بلا تحجيم عند الكثافة الكاملة). */
        const pixelWidth = Math.max(1, Math.round(viewport.width * outputScale));
        const pixelHeight = Math.max(1, Math.round(viewport.height * outputScale));
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        canvas.style.width = `${pixelWidth / outputScale}px`;
        canvas.style.height = `${pixelHeight / outputScale}px`;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("canvas غير مدعوم");
        task = target.render({ canvasContext: context, viewport, transform: [pixelWidth / viewport.width, 0, 0, pixelHeight / viewport.height, 0, 0] });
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
  }, [ready, page, zoom, width, pixelRatio]);

  return (
    <div ref={wrapRef} className="relative w-full overflow-auto" data-testid="pdf-canvas-wrap">
      {!ready || rendering ? (
        <div className="absolute start-3 top-3 z-10 flex items-center gap-2 rounded-lg bg-white/90 px-3 py-1.5 text-xs text-ink-600 shadow" role="status">
          <Spinner className="h-3.5 w-3.5" /> جارٍ الرسم…
        </div>
      ) : null}
      <canvas ref={canvasRef} dir="ltr" style={{ direction: "ltr" }} className="ltr mx-auto block max-w-none rounded-lg bg-white shadow-card" aria-label={`الصفحة ${page}`} data-testid="pdf-canvas" />
    </div>
  );
}
