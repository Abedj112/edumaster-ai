/**
 * GET /api/teacher/bootstrap?courseId=
 * كل ما تحتاجه شاشة المدرس في طلب واحد: المدرسون والمساقات والشعب والمحاضرات
 * (مع إحصاءات المفاهيم والأسئلة).
 * المدرس يرى مساقاته وشعبه فقط؛ ضمان الجودة يرى الكل للقراءة؛ الطالب ⇒ 403.
 */

import { parseQuery } from "@/lib/validation";
import { courseQuery } from "@/lib/schemas";
import { NextResponse, type NextRequest } from "next/server";

import { visibleCourseIds, visibleSectionIds } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { errorMessage, fail, json } from "@/lib/http";
import { isConceptInApprovedScope } from "@/lib/scope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, courseQuery);
  if (!query.ok) return query.response;
  try {
    const courseId = request.nextUrl.searchParams.get("courseId");
    const db = guard.db;
    const courses = visibleCourseIds(guard);
    const sections = visibleSectionIds(guard);

    const conceptsByLecture = new Map<string, number>();
    const inScopeByLecture = new Map<string, number>();
    for (const concept of db.concepts) {
      conceptsByLecture.set(concept.lectureId, (conceptsByLecture.get(concept.lectureId) ?? 0) + 1);
      if (isConceptInApprovedScope(concept, db.lectures)) {
        inScopeByLecture.set(concept.lectureId, (inScopeByLecture.get(concept.lectureId) ?? 0) + 1);
      }
    }
    const lectureOfConcept = new Map(db.concepts.map((concept) => [concept.id, concept.lectureId]));

    const stats = new Map<string, { total: number; approved: number; pending: number; rejected: number; published: number }>();
    for (const question of db.questions) {
      const lectureId = lectureOfConcept.get(question.conceptId);
      if (!lectureId) continue;
      const entry = stats.get(lectureId) ?? { total: 0, approved: 0, pending: 0, rejected: 0, published: 0 };
      entry.total += 1;
      if (question.approved) entry.approved += 1;
      if (question.reviewStatus === "pending") entry.pending += 1;
      if (question.reviewStatus === "rejected") entry.rejected += 1;
      if (question.published) entry.published += 1;
      stats.set(lectureId, entry);
    }

    const lectures = db.lectures
      .filter((lecture) => courses.has(lecture.courseId) && (!courseId || lecture.courseId === courseId))
      .sort((a, b) => a.courseId.localeCompare(b.courseId) || a.order - b.order)
      .map((lecture) => ({
        ...lecture,
        conceptCount: conceptsByLecture.get(lecture.id) ?? 0,
        conceptsInScope: inScopeByLecture.get(lecture.id) ?? 0,
        questions: stats.get(lecture.id) ?? { total: 0, approved: 0, pending: 0, rejected: 0, published: 0 },
      }));

    return json({
      revision: db.meta.revision,
      teachers: db.teachers.filter((teacher) => db.sections.some((section) => sections.has(section.id) && section.teacherId === teacher.id)).map((teacher) => ({ id: teacher.id, name: teacher.name, shortName: teacher.shortName })),
      courses: db.courses.filter((course) => courses.has(course.id)).map((course) => ({
        id: course.id,
        code: course.code,
        name: course.name,
        color: course.color,
        totalPages: course.totalPages,
        clos: course.clos.map((clo) => ({ id: clo.id, code: clo.code, text: clo.text, bloomLevel: clo.bloomLevel })),
      })),
      sections: db.sections.filter((section) => sections.has(section.id)).map((section) => ({
        id: section.id,
        code: section.code,
        courseId: section.courseId,
        teacherId: section.teacherId,
        studentCount: section.studentIds.length,
      })),
      lectures,
    });
  } catch (error) {
    return fail(500, "تعذّر تحميل بيانات المدرس", errorMessage(error));
  }
}
