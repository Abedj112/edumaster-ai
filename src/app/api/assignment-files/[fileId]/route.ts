/**
 * GET /api/assignment-files/:fileId[?inline=1]   تنزيل/معاينة ملف واجب بعد التحقق من الصلاحية:
 *   - ملف الدكتور المرجعي: طلبة مجموعة الواجب، مدرسه، ورئيس قسمه (قراءة).
 *   - ملف تسليم: الطالب صاحبه، مدرس الواجب، ورئيس القسم (قراءة).
 * نوع المحتوى يُشتقّ من امتداد معتمد؛ المعاينة داخل المتصفح لـ PDF والصور فقط وبقيود CSP، وغيرها تنزيل.
 */

import { NextResponse, type NextRequest } from "next/server";

import { assignmentAccess, submissionAccess } from "@/lib/assignmentAccess";
import { isAssignmentFileId, isInlineViewable, mimeForFileName, readAssignmentFile } from "@/lib/assignmentFiles";
import { requireRole } from "@/lib/auth";
import { fail } from "@/lib/http";
import type { AssignmentFileRef } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function contentDisposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function GET(request: NextRequest, context: { params: Promise<{ fileId: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor"]);
  if (!guard.ok) return guard.response;
  const { fileId } = await context.params;
  if (!isAssignmentFileId(fileId)) return fail(404, "الملف غير موجود");
  const { db, principal } = guard;

  let ref: AssignmentFileRef | null = null;
  const reference = db.assignments.find((item) => item.attachment?.fileId === fileId);
  if (reference) {
    if (assignmentAccess(db, principal, reference) === null) return fail(404, "الملف غير موجود");
    ref = reference.attachment;
  } else {
    const submission = db.assignmentSubmissions.find((item) => item.file?.fileId === fileId);
    const assignment = submission ? db.assignments.find((item) => item.id === submission.assignmentId) : undefined;
    if (!submission || !assignment || submissionAccess(db, principal, assignment, submission) === null) return fail(404, "الملف غير موجود");
    ref = submission.file;
  }
  if (!ref) return fail(404, "الملف غير موجود");

  const stored = await readAssignmentFile(fileId);
  if (!stored) return fail(404, "ملف الواجب غير متاح (قد يكون حُذف من التخزين)");
  const wantsInline = request.nextUrl.searchParams.get("inline") === "1" && isInlineViewable(ref.name);
  const headers: Record<string, string> = {
    "Content-Type": mimeForFileName(ref.name),
    "Content-Disposition": contentDisposition(wantsInline ? "inline" : "attachment", ref.name),
    "Content-Length": String(stored.bytes.length),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (wantsInline) headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";
  return new NextResponse(new Uint8Array(stored.bytes), { status: 200, headers });
}
