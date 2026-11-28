/**
 * جلسة الحضور بـ QR (مدرس المجموعة فقط).
 *  GET  /api/attendance/session?sectionId=…   → الجلسة المفتوحة (أو آخر جلسة) مع قائمة الحاضرين، ورمز QR الحالي إن كانت مفتوحة.
 *  POST /api/attendance/session { action:"start", sectionId, title?, lateAfterMinutes? }  → يفتح جلسة (رمزها يتجدد كل 15 ثانية).
 *       /api/attendance/session { action:"end", sessionId, markAbsent? }                → ينهي الجلسة ويسجّل من لم يمسح غائباً
                                                                                       (markAbsent:false = التبديل إلى وضع التعبئة اليدوية: يغلق الجلسة بلا تسجيل غياب).
 * الرمز يُشتق من سر الخادم ولا يُخزَّن؛ كل استدعاء GET يعيد الرمز الحالي ومدة بقائه.
 */

import { attendanceSessionBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { buildSessionView, currentToken, endSession, isSessionOpen, scanUrl, startSession } from "@/lib/attendanceQr";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody, requestOrigin } from "@/lib/http";
import { ownedSection } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الحضور بـ QR لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  try {
    const section = ownedSection(guard.db, request.nextUrl.searchParams.get("sectionId"), teacherId, { allowArchived: true });
    const sessions = guard.db.attendanceSessions.filter((item) => item.sectionId === section.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const session = sessions.find((item) => isSessionOpen(item)) ?? sessions[0] ?? null;
    if (!session) return json({ ok: true, session: null, qr: null });
    const view = buildSessionView(guard.db, session);
    const qr = view.open ? { ...currentToken(session.id), url: "" } : null;
    if (qr) qr.url = scanUrl(requestOrigin(request), session.id, qr.token);
    return json({ ok: true, session: view, qr: qr ? { url: qr.url, expiresInMs: qr.expiresInMs, periodMs: qr.periodMs, slot: qr.slot } : null, serverNow: Date.now() });
  } catch (error) {
    return errorResponse(error, "تعذّر تحميل جلسة الحضور");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الحضور بـ QR لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, attendanceSessionBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    if (values.action === "start") {
      const { value } = await guardedUpdate((draft) => structuredClone(startSession(draft, teacherId, { sectionId: values.sectionId, title: values.title, lateAfterMinutes: values.lateAfterMinutes })), { recomputeQa: false });
      const fresh = await getDatabase();
      return json({ ok: true, session: buildSessionView(fresh, value) }, 201);
    }
    if (values.action === "end") {
      const { value } = await guardedUpdate((draft) => structuredClone(endSession(draft, teacherId, values.sessionId, new Date(), { markAbsent: values.markAbsent !== false })), { recomputeQa: false });
      const fresh = await getDatabase();
      return json({ ok: true, session: buildSessionView(fresh, value) });
    }
    return fail(400, "الإجراء غير صالح (start|end)");
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ العملية");
  }
}
