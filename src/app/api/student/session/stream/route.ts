/**
 * POST /api/student/session/stream  { studentId?, sessionId, text }
 * دور «مرشد» ببثّ فوري (Server‑Sent Events على جسم الاستجابة):
 *   event: meta   {mode: "stream"|"wait", engine, provider, model}   ← فوراً: تظهر فقاعة مرشد وحالة «يكتب…»
 *   event: delta  {text}                                              ← أجزاء ردّ مرشد فور توليدها (كلمةً كلمة)
 *   event: done   {evaluation, nour, stageDone, ended, view, finalText, replaced, revision, …}
 *   event: error  {status, message}                                   ← بعد بدء البث فقط (قبله تُرجع أخطاء HTTP عادية)
 *
 * - النص يُبَثّ أولاً من أسرع مزوّد (Groq إن وُجد GROQ_API_KEY ولم يُرسل الطالب مفتاحه، وإلا gemini-2.5-flash-lite بلا تفكير)،
 *   والتقييم الدلالي الكامل (RAG + المصفوفة الرباعية) والإتقان يعملان بالتوازي ويصلان في done.
 * - الحفظ في القاعدة بعد الرد: after() يُبقي الدالة حيّة حتى تنتهي الكتابة، ويُسجَّل في sessionWrites ليسبق أي طلب لاحق للجلسة.
 * - إغلاق الطالب للصفحة يلغي بثّ الرد فقط؛ التقييم والحفظ يكتملان فلا يضيع شرحه.
 * - الصلاحيات والشروط نفسها كمسار /api/student/session (طالب فقط، جلسته فقط، نطاق معتمد، أسئلة معتمدة، حدّ الأدوار).
 */

import { after, type NextRequest } from "next/server";

import { resolveStudentTarget } from "@/lib/access";
import { AiError, aiOverrideFromRequest, resolveAiConfig } from "@/lib/aiEngine";
import { requireRole } from "@/lib/auth";
import { getDatabase } from "@/lib/db/storage";
import { logServerError, publicAiMessage } from "@/lib/errorSafety";
import { clientKey, fail, isRecord, readJsonBody } from "@/lib/http";
import { errorResponse } from "@/lib/mutate";
import { prepareTurn } from "@/lib/nour";
import { runNourTurn, type NourStreamEvent } from "@/lib/nourStream";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { studentSessionBody } from "@/lib/schemas";
import { awaitSessionWrite } from "@/lib/sessionWrites";
import { parseBody } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

const encoder = new TextEncoder();

function frame(event: NourStreamEvent): Uint8Array {
  const { type, ...data } = event;
  const payload = type === "done" ? event.payload : data;
  return encoder.encode(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
}

export async function POST(request: NextRequest): Promise<Response> {
  const limit = checkRateLimit(`student-session:${clientKey(request)}`, 90, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, studentSessionBody);
  if (!gate.ok) return gate.response;
  const value = body.value;
  const target = resolveStudentTarget(guard, typeof value.studentId === "string" ? value.studentId : null, "write");
  if (!target.ok) return target.response;
  if (typeof value.sessionId !== "string" || typeof value.text !== "string") return fail(400, "أرسل sessionId وtext");

  let turn;
  let snapshot;
  try {
    /* الدور السابق قد يكون يُحفَظ في الخلفية الآن: ننتظره (فورياً عادةً) ثم نقرأ لقطة حديثة إن لزم. */
    snapshot = (await awaitSessionWrite(value.sessionId)) ? await getDatabase() : guard.db;
    turn = prepareTurn(snapshot, target.studentId, value.sessionId, value.text);
  } catch (error) {
    return errorResponse(error, "تعذّر تجهيز الدور");
  }

  const override = aiOverrideFromRequest(request);
  const allowGroq = resolveAiConfig(override).source !== "request";
  const abort = new AbortController();
  let closed = false;
  let work: Promise<void> = Promise.resolve();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: NourStreamEvent): void => {
        if (closed) return;
        try {
          controller.enqueue(frame(event));
        } catch {
          closed = true;
        }
      };
      const close = (): void => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          /* أُغلق من جهة المتصفح */
        }
      };
      work = (async (): Promise<void> => {
        let persisted: Promise<void> = Promise.resolve();
        try {
          const result = await runNourTurn({
            snapshot,
            turn,
            studentId: target.studentId,
            text: value.text as string,
            override,
            allowGroq,
            now: new Date(),
            signal: abort.signal,
            emit,
          });
          persisted = result.persisted;
        } catch (error) {
          logServerError("فشل دور نور المتدفق", error);
          emit({ type: "error", status: 500, message: error instanceof AiError ? publicAiMessage(error) : "تعذّر إكمال الدور، حاول مجدداً" });
        } finally {
          close();
        }
        await persisted;
      })();
    },
    cancel() {
      closed = true;
      abort.abort();
    },
  });

  /* يُبقي الدالة حيّة بعد إغلاق البث إلى أن يُحفَظ الدور في القاعدة (Vercel/Next). */
  try {
    after(() => work);
  } catch {
    /* خارج نطاق طلب Next (سكربتات الفحص): العمل جارٍ أصلاً ويُنتظر داخلياً */
  }

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
