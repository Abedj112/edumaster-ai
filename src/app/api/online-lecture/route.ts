/**
 * المحاضرة الإلكترونية (Google Meet) لمجموعة.
 *  GET  /api/online-lecture?sectionId=…   المدرس (صاحب المجموعة) والطالب (عضو فيها): الحالة. الطالب لا يرى الرابط إلا أثناء البث.
 *  POST /api/online-lecture  (المدرس فقط)
 *       { action:"save",  sectionId, meetUrl, title?, scheduledAt? }  حفظ/تعديل الرابط (يُتحقَّق أنه من meet.google.com)
 *       { action:"start", sectionId }  بدء البث + إشعار الطلبة     { action:"end", sectionId }  إنهاء     { action:"clear", sectionId }  حذف
 */

import { onlineLectureBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ownedSection } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { buildOnlineLectureView, clearOnlineLecture, endOnlineLecture, saveOnlineLecture, startOnlineLecture } from "@/lib/onlineLecture";
import { checkRateLimit } from "@/lib/rateLimit";
import { sectionStatus } from "@/lib/groupState";
import { isTeacherRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "student"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  if (guard.principal.kind !== "user") return fail(403, "المحاضرة الإلكترونية لحساب مستخدم فقط");
  const user = guard.principal.user;
  const sectionId = request.nextUrl.searchParams.get("sectionId");
  try {
    if (isTeacherRole(user.role)) {
      if (!user.teacherId) return fail(403, "الحساب غير مرتبط بمدرس");
      const section = ownedSection(guard.db, sectionId, user.teacherId, { allowArchived: true });
      return json({ ok: true, lecture: buildOnlineLectureView(section.onlineLecture, true), canManage: true, writable: sectionStatus(section) === "active" });
    }
    const studentId = user.studentId ?? "";
    const section = typeof sectionId === "string" ? guard.db.sections.find((item) => item.id === sectionId) : undefined;
    if (!section || section.deletedAt || !section.studentIds.includes(studentId)) return fail(404, "المجموعة غير موجودة");
    return json({ ok: true, lecture: buildOnlineLectureView(section.onlineLecture, false), canManage: false, writable: false });
  } catch (error) {
    return errorResponse(error, "تعذّر تحميل المحاضرة الإلكترونية");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "المحاضرة الإلكترونية لحساب المدرس فقط");
  const user = guard.principal.user;
  const teacherId = user.teacherId as string;
  const limit = checkRateLimit(`online-lecture:${user.id}`, 60, 10 * 60_000);
  if (!limit.allowed) return fail(429, "محاولات كثيرة خلال وقت قصير، حاول بعد قليل");
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, onlineLectureBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    const { value: section } = await guardedUpdate(
      (draft) => {
        switch (values.action) {
          case "save":
            return structuredClone(saveOnlineLecture(draft, teacherId, { sectionId: values.sectionId, meetUrl: values.meetUrl, title: values.title, scheduledAt: values.scheduledAt }));
          case "start":
            return structuredClone(startOnlineLecture(draft, teacherId, values.sectionId, user.id));
          case "end":
            return structuredClone(endOnlineLecture(draft, teacherId, values.sectionId));
          case "clear":
            return structuredClone(clearOnlineLecture(draft, teacherId, values.sectionId));
          default:
            throw Object.assign(new Error("invalid"), { invalidAction: true });
        }
      },
      { recomputeQa: false },
    );
    return json({ ok: true, lecture: buildOnlineLectureView(section.onlineLecture, true) });
  } catch (error) {
    if (error instanceof Error && (error as { invalidAction?: boolean }).invalidAction) return fail(400, "الإجراء غير صالح (save|start|end|clear)");
    return errorResponse(error, "تعذّر تنفيذ العملية");
  }
}
