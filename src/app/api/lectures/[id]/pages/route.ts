/**
 * GET /api/lectures/:id/pages — النص المفهرس لكل صفحة/شريحة (للعارض عندما لا يتوفر الأصل أو لعرض النص).
 * للطالب: ضمن النطاق المعتمد فقط. الأرقام محلية للمحاضرة (تبدأ من 1).
 */

import { parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { lectureRights } from "@/lib/lectureAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["student", "instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const lecture = guard.db.lectures.find((item) => item.id === id);
  if (!lecture) return fail(404, "المحاضرة غير موجودة");
  const rights = lectureRights(guard, lecture);
  if (!rights.text) return fail(403, "لا تملك صلاحية عرض هذه المحاضرة");

  const from = Math.max(lecture.startPage, rights.range?.from ?? lecture.startPage);
  const to = Math.min(lecture.endPage, rights.range?.to ?? lecture.endPage);
  const byPage = new Map<number, string[]>();
  for (const chunk of guard.db.chunks.filter((item) => item.lectureId === lecture.id && item.page >= from && item.page <= to).sort((a, b) => a.page - b.page || a.order - b.order)) {
    const list = byPage.get(chunk.page) ?? [];
    list.push(chunk.text);
    byPage.set(chunk.page, list);
  }
  const pages = [...byPage.entries()].map(([page, texts]) => ({ page: page - lecture.startPage + 1, text: texts.join("\n\n") }));
  return json({
    ok: true,
    lecture: { id: lecture.id, title: lecture.title, chapter: lecture.chapter, format: lecture.format, hasOriginal: Boolean(lecture.hasOriginal) && rights.original, totalPages: lecture.endPage - lecture.startPage + 1 },
    pages,
  });
}
