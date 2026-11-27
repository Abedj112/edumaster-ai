/**
 * GET /api/lectures/:id
 *   المحاضرة + صفحاتها المستخرجة (نص كل صفحة) + مفاهيمها وعدد أسئلتها.
 *   ?pages=false لتخطي نص الصفحات.
 * الصلاحيات: المدرس لمساقاته، وضمان الجودة للقراءة، والرمز؛ الطالب ⇒ 403
 * (الطالب لا يقرأ النص الخام؛ يصله المحتوى المعتمد فقط عبر جلسات مرشد).
 *
 * DELETE /api/lectures/:id
 *   حذف المحاضرة نهائياً: صفحاتها (المقاطع) ومفاهيمها وأسئلتها وسجلات تعلّم الطلبة المرتبطة بمفاهيمها
 *   (lib/lectureDeletion)، ثم ملفها الأصلي الثنائي من edumaster_lecture_files (أو القرص محلياً).
 *   الصلاحية: مدرس المساق المالك أو الرمز؛ ضمان الجودة للقراءة فقط ⇒ 403.
 */

import { parseQuery, parseIdParam } from "@/lib/validation";
import { lectureDetailQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { courseIdOfLecture, denyCourseRead, denyCourseWrite } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { errorMessage, fail, json } from "@/lib/http";
import { deleteLectureCascade } from "@/lib/lectureDeletion";
import { deleteLectureFile } from "@/lib/lectureFiles";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { isConceptInApprovedScope } from "@/lib/scope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, lectureDetailQuery);
  if (!query.ok) return query.response;
  try {
    const { id } = await context.params;
    const idCheck = parseIdParam(id);
    if (!idCheck.ok) return idCheck.response;
    const db = guard.db;
    const lecture = db.lectures.find((item) => item.id === id);
    if (!lecture) return fail(404, "المحاضرة غير موجودة");
    const forbidden = denyCourseRead(guard, lecture.courseId);
    if (forbidden) return forbidden;

    const withPages = request.nextUrl.searchParams.get("pages") !== "false";
    const chunks = db.chunks.filter((chunk) => chunk.lectureId === id).sort((a, b) => a.page - b.page || a.order - b.order);

    const pages = new Map<number, string[]>();
    for (const chunk of chunks) {
      const list = pages.get(chunk.page) ?? [];
      list.push(chunk.text);
      pages.set(chunk.page, list);
    }

    const concepts = db.concepts
      .filter((concept) => concept.lectureId === id)
      .map((concept) => {
        const questions = db.questions.filter((question) => question.conceptId === concept.id);
        return {
          id: concept.id,
          title: concept.title,
          page: concept.page,
          bloomLevel: concept.bloomLevel,
          difficulty: concept.difficulty,
          cloIds: concept.cloIds,
          keyPointCount: concept.keyPoints.length,
          pages: [...new Set(concept.keyPoints.map((point) => point.page))].sort((a, b) => a - b),
          inScope: isConceptInApprovedScope(concept, db.lectures),
          questionCount: questions.length,
          approvedCount: questions.filter((question) => question.approved).length,
        };
      });

    return json({
      lecture,
      pages: withPages
        ? [...pages.entries()].map(([page, texts]) => ({ page, text: texts.join("\n\n") }))
        : [],
      concepts,
    });
  } catch (error) {
    return fail(500, "تعذّر قراءة المحاضرة", errorMessage(error));
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const courseId = courseIdOfLecture(guard.db, id);
  if (!courseId) return fail(404, "المحاضرة غير موجودة");
  const forbidden = denyCourseWrite(guard, courseId);
  if (forbidden) return forbidden;

  try {
    const { value: summary, revision } = await guardedUpdate((draft) => deleteLectureCascade(draft, id, new Date()));
    /* الملف الثنائي يُحذف بعد نجاح حذف السجلات؛ فشله لا يُرجع المحاضرة (بايتات يتيمة فقط) ويُسجَّل للمتابعة. */
    let originalDeleted = true;
    try {
      originalDeleted = await deleteLectureFile(id);
    } catch (error) {
      originalDeleted = false;
      console.error("[EduMaster] تعذّر حذف الملف الأصلي للمحاضرة المحذوفة", id, error);
    }
    return json({ ok: true, revision, deleted: summary, originalDeleted });
  } catch (error) {
    return errorResponse(error, "تعذّر حذف المحاضرة");
  }
}
