/**
 * GET /api/lectures?courseId=  — قائمة محاضرات مساق للعرض في «المحاضرات والمواد».
 *   المدرس/ضمان الجودة: كل محاضرات المساق (إن كان له حق القراءة).
 *   الطالب: المحاضرات المعتمدة لمساق مجموعته فقط.
 * لا تحمل أي نص؛ النص عبر /api/lectures/:id/pages والأصل عبر /api/lectures/:id/file.
 */

import { parseQuery } from "@/lib/validation";
import { courseQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { lectureRights } from "@/lib/lectureAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface LectureListItem {
  id: string;
  order: number;
  title: string;
  chapter: string;
  format: string;
  fileName: string;
  pages: number;
  hasOriginal: boolean;
  approved: boolean;
  uploadedAt: string;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, courseQuery);
  if (!query.ok) return query.response;
  const courseId = request.nextUrl.searchParams.get("courseId");
  if (!courseId) return fail(400, "courseId مطلوب");
  const lectures: LectureListItem[] = [];
  for (const lecture of guard.db.lectures.filter((item) => item.courseId === courseId).sort((a, b) => a.order - b.order)) {
    const rights = lectureRights(guard, lecture);
    if (!rights.text) continue;
    const from = Math.max(lecture.startPage, rights.range?.from ?? lecture.startPage);
    const to = Math.min(lecture.endPage, rights.range?.to ?? lecture.endPage);
    lectures.push({
      id: lecture.id,
      order: lecture.order,
      title: lecture.title,
      chapter: lecture.chapter,
      format: lecture.format,
      fileName: lecture.fileName,
      pages: Math.max(0, to - from + 1),
      hasOriginal: Boolean(lecture.hasOriginal) && rights.original,
      approved: lecture.approvedPageRange !== null,
      uploadedAt: lecture.uploadedAt,
    });
  }
  return json({ ok: true, lectures });
}
