"use client";

import { useEffect, useRef } from "react";

/**
 * استطلاع دوري يتوقف تماماً عندما تكون نافذة المتصفح في الخلفية (document.visibilityState === "hidden"):
 * لا مؤقت يعمل ولا طلب يُرسَل. عند العودة إلى النافذة يُنفَّذ `callback` فوراً (لتعويض ما فات)
 * ثم يستأنف الدورة بالفاصل نفسه. الأحداث اللحظية (SSE) لا تتأثر.
 *
 * - `intervalMs = null` أو `enabled = false` يوقف الاستطلاع كلياً.
 * - `callback` يُقرأ من آخر عرض (لا حاجة لتثبيته بـ useCallback ولا يُعاد ضبط المؤقت بتغيّره).
 */
export function useVisiblePolling(callback: () => void, intervalMs: number | null, enabled = true): void {
  const latest = useRef(callback);
  latest.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs === null) return undefined;
    let timer: number | null = null;

    const stop = (): void => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const start = (): void => {
      if (timer === null) timer = window.setInterval(() => latest.current(), intervalMs);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") {
        latest.current();
        start();
      } else {
        stop();
      }
    };

    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, intervalMs]);
}
