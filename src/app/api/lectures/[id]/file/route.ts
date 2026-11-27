/**
 * GET /api/lectures/:id/file — الملف الأصلي للمحاضرة لعرضه داخل المنصة.
 * محمي بالجلسة والصلاحية (مدرس المساق/ضمان الجودة، أو طالب في مجموعة المساق والمحاضرة معتمدة بكامل صفحاتها)،
 * ويُقدَّم بـ nosniff وCSP مقيِّدة حتى لا يُنفَّذ أي محتوى نشط.
 */

import { parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail } from "@/lib/http";
import { lectureRights } from "@/lib/lectureAccess";
import { FILE_MIME, readLectureFile } from "@/lib/lectureFiles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse | Response> {
  const guard = await requireRole(request, ["student", "instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const lecture = guard.db.lectures.find((item) => item.id === id);
  if (!lecture) return fail(404, "المحاضرة غير موجودة");
  const rights = lectureRights(guard, lecture);
  if (!rights.original) return fail(403, "لا تملك صلاحية عرض الملف الأصلي لهذه المحاضرة");
  const bytes = lecture.hasOriginal ? await readLectureFile(lecture.id) : null;
  if (!bytes) return fail(404, "الملف الأصلي غير محفوظ لهذه المحاضرة");

  const safeName = lecture.fileName.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "lecture";
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": FILE_MIME[lecture.format],
      "Content-Length": String(bytes.length),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, max-age=300",
    },
  });
}
