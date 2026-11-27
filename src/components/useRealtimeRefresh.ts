"use client";

import { useEffect, useRef } from "react";

import { REALTIME_DOM_EVENT, type RealtimeEvent } from "@/lib/realtimeClient";

/** يستدعي `reload` فور وصول حدث لحظي من الخادم (من الأنواع المطلوبة)، دون انتظار دورة الاستطلاع. */
export function useRealtimeRefresh(reload: () => void, types?: ReadonlyArray<RealtimeEvent["type"]>): void {
  const latest = useRef(reload);
  latest.current = reload;
  const key = types?.join(",") ?? "";
  useEffect(() => {
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<RealtimeEvent>).detail;
      if (!types || types.includes(detail.type)) latest.current();
    };
    window.addEventListener(REALTIME_DOM_EVENT, handler);
    return () => window.removeEventListener(REALTIME_DOM_EVENT, handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
