/**
 * POST /api/ai/study  { lectureId, page, kind: "explain"|"summarize"|"questions"|"ask", question? }
 * المساعد الدراسي المتدفق (Server‑Sent Events على جسم الاستجابة):
 *   event: meta   {source: "ai"|"local"|"cache", model, cached, pages[], chars, truncated, warnings[]}
 *   event: delta  {text}                      ← أجزاء الإجابة فور وصولها
 *   event: done   {chars, ms, cached, finishReason}
 *   event: error  {message}                   ← بعد بدء البث فقط (قبله تُرجع أخطاء HTTP عادية)
 *
 * - الصلاحية: طالب عضو في مساق المحاضرة ضمن نطاقه المعتمد، أو مدرس/مشرف يقرأ المساق. الصفحة محلية للمحاضرة (1…).
 * - قفل النطاق: النص المُرسَل للنموذج مأخوذ من الصفحات المسموح بها فقط (صفحة الطالب الحالية ±1 + مقاطع ذات صلة منها).
 * - سياق صغير بحدود أحرف صريحة (studyContext) + كاش لـ شرح/تلخيص/أسئلة (studyCache) + thinkingBudget=0 (دور tutor).
 * - لا يعمل أثناء كويز مباشر مفتوح لقسم الطالب (نزاهة الاختبار): 423.
 * - مسار فائق السرعة: إن ضُبط GROQ_API_KEY في الخادم يبدأ الرد من Groq (ولا يُستعمل إن أرسل الطالب مفتاحه الخاص)، وأي خطأ قبل أول جزء
 *   يرجع فوراً إلى Gemini (gemini-2.5-flash-lite أولاً مباشرة بلا تفكير)؛ و«اسأل» تستلم آخر 6 رسائل من المحادثة.
 * - ترويسات المفتاح الاختيارية: x-ai-provider / x-ai-key / x-ai-model / x-ai-fast-model. المفتاح لا يُخزَّن ولا يُسجَّل.
 * - إلغاء الطلب من المتصفح يلغي استدعاء المزوّد (signal).
 */

import { type NextRequest } from "next/server";

import { aiOverrideFromRequest, resolveAiConfig } from "@/lib/aiEngine";
import { requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, readJsonBody } from "@/lib/http";
import { lectureRights } from "@/lib/lectureAccess";
import { checkRateLimit } from "@/lib/rateLimit";
import { aiStudyBody } from "@/lib/schemas";
import { STUDY_LIMITS, buildLocalPages, sliceStudyContext, type ChatHistoryTurn, type StudyKind } from "@/lib/studyContext";
import { runStudy } from "@/lib/studyEngine";
import { parseBody } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const encoder = new TextEncoder();

function frame(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function POST(request: NextRequest): Promise<Response> {
  /* الجلسة وقراءة الجسم عمليتا إدخال/إخراج مستقلتان: تعملان معاً بدل الانتظار المتسلسل.
     بقية التحققات (حد المعدل، النطاق المعتمد، الكويز المباشر، الصفحة) حسابات ذاكرة فورية على القاعدة المحمَّلة. */
  const [guard, body] = await Promise.all([requireRole(request, ["student", "instructor"]), readJsonBody(request)]);
  if (!guard.ok) return guard.response;

  const who = guard.principal.kind === "user" ? guard.principal.user.id : clientKey(request);
  const burst = checkRateLimit(`ai-study:${who}`, 30, 60_000);
  const hourly = checkRateLimit(`ai-study-hour:${who}`, 300, 60 * 60_000);
  if (!burst.allowed || !hourly.allowed) return fail(429, `طلبات كثيرة للمساعد الدراسي، حاول بعد ${Math.max(burst.retryAfterSeconds, hourly.retryAfterSeconds)} ثانية`);

  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, aiStudyBody);
  if (!gate.ok) return gate.response;
  const { lectureId, page, kind } = gate.data as { lectureId: string; page: number; kind: StudyKind; question?: string };
  const history = kind === "ask" ? ((gate.data as { history?: ChatHistoryTurn[] }).history ?? []).slice(-STUDY_LIMITS.historyMessages) : [];
  const question = (gate.data as { question?: string }).question?.replace(/\s+/g, " ").trim();
  if (kind === "ask" && (!question || question.length < 2)) return fail(400, "اكتب سؤالك أولاً (حرفان على الأقل)");

  const db = guard.db;
  const lecture = db.lectures.find((item) => item.id === lectureId);
  if (!lecture) return fail(404, "المحاضرة غير موجودة");
  const rights = lectureRights(guard, lecture);
  if (!rights.text) return fail(403, "لا تملك صلاحية عرض هذه المحاضرة");

  if (guard.principal.kind === "user" && guard.principal.user.role === "student") {
    const studentId = guard.principal.user.studentId;
    const inQuiz = db.liveQuizzes.some((quiz) => quiz.status === "live" && db.sections.some((section) => section.id === quiz.sectionId && studentId !== null && section.studentIds.includes(studentId)));
    if (inQuiz) return fail(423, "المساعد الدراسي متوقف أثناء الكويز المباشر", { code: "quiz_live" });
  }

  const pages = buildLocalPages(db.chunks, lecture, rights.range);
  if (!pages.some((entry) => entry.page === page)) return fail(404, "هذه الصفحة خارج النطاق المتاح لك أو لا نص فيها");

  const ctx = sliceStudyContext({ pages, current: page, kind, ...(question ? { question: question.slice(0, STUDY_LIMITS.questionChars) } : {}) });
  const resolved = resolveAiConfig(aiOverrideFromRequest(request));
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of runStudy({ config: resolved.config, kind, page, ...(question ? { question } : {}), ...(history.length > 0 ? { history } : {}), ctx, lectureId: lecture.id, signal: abort.signal, warning: resolved.warning, allowGroq: resolved.source !== "request" })) {
          if (event.type === "delta") controller.enqueue(frame("delta", { text: event.text }));
          else if (event.type === "meta") {
            const { type: _type, ...meta } = event;
            controller.enqueue(frame("meta", meta));
          } else {
            const { type: _type, ...done } = event;
            controller.enqueue(frame("done", done));
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          const message = error instanceof Error ? error.message : "تعذّر إكمال الإجابة";
          controller.enqueue(frame("error", { message: message.slice(0, 240) }));
        }
      } finally {
        try {
          controller.close();
        } catch {
          /* أُغلق من جهة المتصفح */
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
