/**
 * GET /api/health/warm — تسخين صامت خفيف جداً قبل أن يضغط الطالب «إرسال».
 * يُستدعى في الخلفية عند فتح تبويبة «دراستي» أو اختيار مفهوم فيوقظ دالة Vercel وحساب Neon (SELECT 1)،
 * ثم يحمّل لقطة القاعدة في ذاكرة الدالة بعد إرسال الرد (after) فيجد أول بث جلسةً دافئة.
 *
 * مسار عام عمداً (لا يُرجع أي بيانات ولا يكشف حالة التخزين): يردّ {ok:true} فقط، ومحدود المعدّل لكل عميل.
 */

import { after, type NextRequest } from "next/server";

import { getDatabase, pingDatabase } from "@/lib/db/storage";
import { clientKey, fail, json } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(request: NextRequest): Promise<Response> {
  const limit = checkRateLimit(`health-warm:${clientKey(request)}`, 30, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);
  try {
    await pingDatabase();
  } catch {
    return json({ ok: false }, 503);
  }
  const loadSnapshot = async (): Promise<void> => {
    try {
      await getDatabase();
    } catch {
      /* التسخين اختياري: أي فشل يظهر لاحقاً في الطلب الفعلي */
    }
  };
  try {
    after(loadSnapshot);
  } catch {
    /* خارج نطاق طلب Next (سكربتات الفحص): نبدأ التحميل دون انتظار */
    void loadSnapshot();
  }
  return json({ ok: true });
}
