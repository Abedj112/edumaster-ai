/**
 * تسخين صامت من المتصفح: يستدعي GET /api/health/warm في الخلفية (بلا انتظار ولا أي أثر في الواجهة)
 * عند فتح تبويبة «دراستي» أو اختيار مفهوم، فيكون Vercel وNeon دافئين قبل أن يضغط الطالب «إرسال».
 * لا يتكرر خلال WARM_TTL_MS (مدة أقصر من سبات Neon المعتاد).
 */

export const WARM_PATH = "/api/health/warm";
export const WARM_TTL_MS = 4 * 60_000;

let lastWarmAt = 0;

/** هل يستحق الطلب التسخين الآن؟ (دالة نقية للاختبار). */
export function shouldWarm(now: number, last: number, ttl: number = WARM_TTL_MS): boolean {
  return now - last >= ttl;
}

export function warmServer(): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (!shouldWarm(now, lastWarmAt)) return;
  lastWarmAt = now;
  try {
    void fetch(WARM_PATH, { method: "GET", cache: "no-store", keepalive: true }).then(
      (response) => {
        if (!response.ok) lastWarmAt = 0;
      },
      () => {
        lastWarmAt = 0;
      },
    );
  } catch {
    lastWarmAt = 0;
  }
}
