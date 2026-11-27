/**
 * GET /api/events — بثّ أحداث لحظية (Server-Sent Events) للمدرس والطالب.
 *  - المدرس: سؤال مجهول جديد، رسالة/رد جديد من طالب.
 *  - الطالب: إشعار شخصي جديد (رسالة، مادة، كويز، تحديث مجموعة، غياب).
 * تُنشر الأحداث بعد نجاح الحفظ فقط، وتحمل عدداً وعنواناً بلا أي هوية لكاتب السؤال المجهول.
 * يعيد المتصفح الاتصال تلقائياً عند الانقطاع، والواجهة تبقى تستطلع بفاصل أبطأ احتياطاً.
 */

import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail } from "@/lib/http";
import { subscribe, type RealtimeEvent } from "@/lib/realtime";
import { isTeacherRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";

const HEARTBEAT_MS = 20_000;

export async function GET(request: NextRequest): Promise<NextResponse | Response> {
  const guard = await requireRole(request, ["instructor", "student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "البث لحساب مستخدم فقط");
  const user = guard.principal.user;
  const key = user.teacherId && isTeacherRole(user.role) ? `teacher:${user.teacherId}` : user.studentId ? `student:${user.studentId}` : null;
  if (!key) return fail(403, "الحساب غير مرتبط بسجل");

  const encoder = new TextEncoder();
  let cleanup: () => void = () => undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string): void => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      send("retry: 3000\n: connected\n\n");
      const unsubscribe = subscribe(key, (event: RealtimeEvent) => send(`event: realtime\ndata: ${JSON.stringify(event)}\n\n`));
      const timer = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      let closed = false;
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* أُغلق مسبقاً */
        }
      };
      request.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
