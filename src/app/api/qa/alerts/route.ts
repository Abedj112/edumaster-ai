/**
 * POST /api/qa/alerts   { studentId: string, message?: string }
 * يرسل «تنبيهاً علاجياً» موجَّهاً لطالب ضمن نطاق المُرسِل (مدير الجودة: الكل، المدرس: طلبة شعبه).
 * النص الافتراضي يُصاغ من العوامل السببية الفعلية للطالب. يُمنع تكرار تنبيه لم يُقرأ بعد عن نفس المفهوم (409).
 * GET /api/qa/alerts  ← تنبيهات النطاق (الأحدث أولاً) للعرض في لوحة الجودة.
 */

import { qaAlertBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { newId } from "@/lib/nour";
import { buildQaDashboard, composeAlertMessage, qaSectionScope, qaViewerOf } from "@/lib/qaReport";
import { checkRateLimit } from "@/lib/rateLimit";
import type { StudentNotification } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_MESSAGE_LENGTH = 600;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const scope = qaSectionScope(guard.db, qaViewerOf(guard.principal));
  const names = new Map(guard.db.students.map((student) => [student.id, student.name]));
  const alerts = guard.db.notifications
    .filter((note) => scope.has(note.sectionId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 100)
    .map((note) => ({ ...note, studentName: names.get(note.studentId) ?? note.studentId }));
  return json({ alerts });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "جسم الطلب يجب أن يكون كائناً");
  const gate = parseBody(body.value, qaAlertBody);
  if (!gate.ok) return gate.response;
  const studentId = typeof body.value.studentId === "string" ? body.value.studentId.trim() : "";
  if (!studentId) return fail(400, "الحقل studentId مطلوب");
  const rawMessage = body.value.message;
  if (rawMessage !== undefined && typeof rawMessage !== "string") return fail(400, "الحقل message يجب أن يكون نصاً");
  const custom = typeof rawMessage === "string" ? rawMessage.trim() : "";
  if (custom.length > MAX_MESSAGE_LENGTH) return fail(400, `الرسالة أطول من ${MAX_MESSAGE_LENGTH} حرفاً`);

  const viewer = qaViewerOf(guard.principal);
  const limitKey = `qa-alert:${viewer.userId ?? "token"}`;
  const limit = checkRateLimit(limitKey, 30, 60_000);
  if (!limit.allowed) return fail(429, `تنبيهات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const dashboard = buildQaDashboard(guard.db, viewer);
  const row = dashboard.risk.find((item) => item.studentId === studentId);
  if (!row) return fail(403, "هذا الطالب خارج نطاق صلاحياتك");

  const duplicate = guard.db.notifications.find(
    (note) =>
      note.studentId === studentId &&
      note.kind === "remedial_alert" &&
      note.readAt === null &&
      note.conceptId === row.weakestConceptId,
  );
  if (duplicate) return fail(409, "يوجد تنبيه علاجي سابق لنفس المفهوم لم يقرأه الطالب بعد");

  try {
    const composed = composeAlertMessage(row);
    const created = await guardedUpdate((draft) => {
      const note: StudentNotification = {
        id: newId("ntf"),
        studentId,
        sectionId: row.sectionId,
        courseId: row.courseId,
        conceptId: row.weakestConceptId,
        planId: row.openPlanId,
        kind: "remedial_alert",
        title: composed.title,
        message: custom.length > 0 ? custom : composed.message,
        senderName: viewer.role === "qa_admin" ? "ضمان الجودة" : viewer.displayName,
        senderUserId: viewer.userId,
        riskScore: row.riskScore,
        createdAt: new Date().toISOString(),
        readAt: null,
      };
      draft.notifications.push(note);
      return note;
    });
    return json({ ok: true, notification: created.value, revision: created.revision }, 201);
  } catch (error) {
    if (error instanceof ApiError) return fail(error.status, error.message, error.details);
    return errorResponse(error, "تعذّر إرسال التنبيه");
  }
}
