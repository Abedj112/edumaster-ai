/**
 * GET    /api/assignments/:id   تفاصيل الواجب مع تسليمات الطلبة (المدرس المالك، أو رئيس القسم للقراءة فقط)
 * PATCH  /api/assignments/:id   { action: "close" | "reopen" }   (المدرس المالك فقط)
 * DELETE /api/assignments/:id   حذف نهائي للواجب وتسليماته وملفاته (المدرس المالك فقط؛ تُؤرشَف بياناته الوصفية قبل الحذف)
 */

import { assignmentPatchBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { assignmentAccess } from "@/lib/assignmentAccess";
import { deleteAssignmentFiles } from "@/lib/assignmentFiles";
import { archiveSnapshot, buildTeacherAssignmentDetail, deleteAssignment, setAssignmentStatus } from "@/lib/assignments";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { getDatabase, type ArchivePayload } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Context): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const assignment = guard.db.assignments.find((item) => item.id === id);
  if (!assignment || assignmentAccess(guard.db, guard.principal, assignment) === null) return fail(404, "الواجب غير موجود");
  const viewer = guard.principal.kind === "user" ? guard.principal.user.teacherId : null;
  return json({ ok: true, assignment: buildTeacherAssignmentDetail(guard.db, assignment, viewer) });
}

export async function PATCH(request: NextRequest, context: Context): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, assignmentPatchBody);
  if (!gate.ok) return gate.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  try {
    await guardedUpdate((draft) => setAssignmentStatus(draft, id, teacherId, gate.data.action === "close" ? "closed" : "open"), { recomputeQa: false });
    const fresh = await getDatabase();
    const assignment = fresh.assignments.find((item) => item.id === id);
    if (!assignment) return fail(404, "الواجب غير موجود");
    return json({ ok: true, assignment: buildTeacherAssignmentDetail(fresh, assignment, teacherId) });
  } catch (error) {
    return errorResponse(error, "تعذّر تحديث الواجب");
  }
}

export async function DELETE(request: NextRequest, context: Context): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const archives = new Map<string, ArchivePayload>();
  try {
    const { value } = await guardedUpdate(
      (draft) => {
        const removed = deleteAssignment(draft, id, teacherId);
        archives.set(`assignment-${id}`, { kind: "assignment-delete", reason: "teacher-deleted-assignment", data: archiveSnapshot(removed) });
        return { fileIds: removed.fileIds, submissions: removed.submissions.length };
      },
      { recomputeQa: false, archivePayloads: archives },
    );
    /* الملفات تُحذف بعد نجاح الحفظ (والأرشيف الوصفي كُتب قبله). */
    await deleteAssignmentFiles(value.fileIds);
    return json({ ok: true, deleted: true, removedSubmissions: value.submissions });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف الواجب");
  }
}
