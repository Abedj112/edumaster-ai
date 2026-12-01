/**
 * الواجبات.
 *   GET  /api/assignments?sectionId=   الطالب: واجبات مجموعاته مع حالة تسليمه · المدرس: واجباته (ورئيس القسم يرى واجبات مدرسي قسمه للقراءة فقط)
 *   POST /api/assignments              (مدرس المجموعة) { sectionId, title, description?, dueAt?, maxGrade?, uploadId? }
 *                                      uploadId = رفع مجزَّأ مكتمل (≤ 50MB) لملف مرجعي اختياري من الدكتور
 */

import { assignmentCreateBody, assignmentListQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { assignmentAccess } from "@/lib/assignmentAccess";
import { contentMatchesExtension, deleteAssignmentFile, mimeForFileName, newAssignmentFileId, saveAssignmentFile } from "@/lib/assignmentFiles";
import { buildStudentAssignments, buildTeacherAssignmentItem, countPendingForStudent, createAssignment, newAssignmentId, parseAssignmentInput } from "@/lib/assignments";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { UploadError, assembleUpload, discardUpload, parseUploadId } from "@/lib/uploads";
import { getDatabase } from "@/lib/db/storage";
import type { AssignmentFileRef } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, assignmentListQuery);
  if (!query.ok) return query.response;
  const sectionFilter = query.data.sectionId ?? null;
  const { principal, db } = guard;

  if (principal.kind === "user" && principal.user.role === "student") {
    const studentId = principal.user.studentId;
    if (!studentId) return fail(403, "حساب الطالب غير مرتبط بسجل طالب");
    const items = buildStudentAssignments(db, studentId).filter((item) => !sectionFilter || item.sectionId === sectionFilter);
    return json({ ok: true, assignments: items, pending: countPendingForStudent(db, studentId) });
  }

  const viewerTeacherId = principal.kind === "user" ? principal.user.teacherId : null;
  const visible = db.assignments
    .filter((assignment) => (!sectionFilter || assignment.sectionId === sectionFilter) && assignmentAccess(db, principal, assignment) !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return json({ ok: true, assignments: visible.map((assignment) => buildTeacherAssignmentItem(db, assignment, viewerTeacherId)) });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "إنشاء الواجب لحساب المدرس فقط");
  const user = guard.principal.user;
  const teacherId = user.teacherId as string;
  const limit = checkRateLimit(`assignment-create:${user.id}`, 60, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أنشأت واجبات كثيرة خلال وقت قصير، حاول لاحقاً");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, assignmentCreateBody);
  if (!gate.ok) return gate.response;
  const values = gate.data;
  const now = new Date();

  const assignmentId = newAssignmentId();
  let attachment: AssignmentFileRef | null = null;
  let savedFileId: string | null = null;
  let chunkedUploadId: string | null = null;
  try {
    /* تحقق المدخلات والملكية قبل أي كتابة للبايتات. */
    parseAssignmentInput(guard.db, teacherId, values, now);
    if (values.uploadId) {
      chunkedUploadId = parseUploadId(values.uploadId);
      const assembled = await assembleUpload(chunkedUploadId, user.id, "assignment_reference");
      if (!contentMatchesExtension(assembled.meta.fileName, assembled.bytes)) throw new ApiError("محتوى الملف لا يطابق امتداده", 415, { code: "content_mismatch" });
      savedFileId = newAssignmentFileId();
      const mime = mimeForFileName(assembled.meta.fileName);
      await saveAssignmentFile(savedFileId, assignmentId, mime, assembled.bytes);
      attachment = { fileId: savedFileId, name: assembled.meta.fileName, mime, sizeBytes: assembled.bytes.length };
    }
    const { value } = await guardedUpdate((draft) => structuredClone(createAssignment(draft, teacherId, assignmentId, values, attachment, user.id, now)), { recomputeQa: false });
    if (chunkedUploadId) await discardUpload(chunkedUploadId);
    const fresh = await getDatabase();
    return json({ ok: true, assignment: buildTeacherAssignmentItem(fresh, value, teacherId) }, 201);
  } catch (error) {
    if (savedFileId) await deleteAssignmentFile(savedFileId);
    if (error instanceof UploadError) return fail(error.status, error.message, { code: error.code, ...(error.details ? { info: error.details } : {}) });
    return errorResponse(error, "تعذّر إنشاء الواجب");
  }
}
