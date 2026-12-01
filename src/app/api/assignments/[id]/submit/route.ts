/**
 * POST /api/assignments/:id/submit  (طالب في مجموعة الواجب) { uploadId?, note? }
 *   uploadId = رفع مجزَّأ مكتمل (≤ 25MB: PDF/DOCX/PPTX/ZIP/صور). أول تسليم يتطلب ملفاً؛ الاستبدال أو تعديل الملاحظة مسموحان
 *   قبل الموعد النهائي ما دام الواجب مفتوحاً وغير مقيَّم. التسليم بعد الموعد يُوسَم «متأخر».
 */

import { assignmentSubmitBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { contentMatchesExtension, deleteAssignmentFile, mimeForFileName, newAssignmentFileId, saveAssignmentFile } from "@/lib/assignmentFiles";
import { assertCanSubmit, buildStudentAssignments, submitAssignment } from "@/lib/assignments";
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

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.studentId) return fail(403, "التسليم لحساب الطالب فقط");
  const user = guard.principal.user;
  const studentId = user.studentId as string;
  const limit = checkRateLimit(`assignment-submit:${user.id}`, 60, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أرسلت تسليمات كثيرة خلال وقت قصير، حاول لاحقاً");

  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, assignmentSubmitBody);
  if (!gate.ok) return gate.response;
  const values = gate.data;
  const now = new Date();

  let file: AssignmentFileRef | null = null;
  let savedFileId: string | null = null;
  let chunkedUploadId: string | null = null;
  try {
    /* أهلية الطالب (عضوية، مجموعة نشطة، واجب مفتوح، لم يُقيَّم، لم ينقضِ موعد الاستبدال) قبل حفظ أي بايتات. */
    const { existing } = assertCanSubmit(guard.db, studentId, id, now);
    if (!existing && !values.uploadId) throw new ApiError("ارفع ملف التسليم", 400, { code: "file_required" });
    if (values.uploadId) {
      chunkedUploadId = parseUploadId(values.uploadId);
      const assembled = await assembleUpload(chunkedUploadId, user.id, "assignment_submission");
      if (!contentMatchesExtension(assembled.meta.fileName, assembled.bytes)) throw new ApiError("محتوى الملف لا يطابق امتداده", 415, { code: "content_mismatch" });
      savedFileId = newAssignmentFileId();
      const mime = mimeForFileName(assembled.meta.fileName);
      await saveAssignmentFile(savedFileId, id, mime, assembled.bytes);
      file = { fileId: savedFileId, name: assembled.meta.fileName, mime, sizeBytes: assembled.bytes.length };
    }
    const { value } = await guardedUpdate((draft) => ({ ...submitAssignment(draft, studentId, id, { file, note: values.note ?? "" }, now) }), { recomputeQa: false });
    if (value.replacedFileId) await deleteAssignmentFile(value.replacedFileId);
    if (chunkedUploadId) await discardUpload(chunkedUploadId);
    const fresh = await getDatabase();
    const item = buildStudentAssignments(fresh, studentId, now).find((entry) => entry.id === id) ?? null;
    return json({ ok: true, created: value.created, assignment: item }, value.created ? 201 : 200);
  } catch (error) {
    if (savedFileId) await deleteAssignmentFile(savedFileId);
    if (error instanceof UploadError) return fail(error.status, error.message, { code: error.code, ...(error.details ? { info: error.details } : {}) });
    return errorResponse(error, "تعذّر تسليم الواجب");
  }
}
