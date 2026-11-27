/**
 * قفل نطاق الصفحات المعتمد من المدرس.
 *
 * القاعدة: لا يُسأل الطالب ولا يُقيَّم إلا في مفاهيم تقع كل نقاطها الرئيسة
 * داخل الصفحات المعتمدة (approvedPageRange) في محاضراتها.
 */

import type { Concept, ID, Lecture, PageRange } from "@/types/edumaster";

export function isPageInRange(page: number, range: PageRange | null): boolean {
  return range !== null && page >= range.from && page <= range.to;
}

/** هل الصفحة معتمدة في إحدى محاضرات المساق؟ */
export function isPageApproved(
  lectures: readonly Lecture[],
  courseId: ID,
  page: number,
): boolean {
  return lectures.some(
    (lecture) =>
      lecture.courseId === courseId &&
      page >= lecture.startPage &&
      page <= lecture.endPage &&
      isPageInRange(page, lecture.approvedPageRange),
  );
}

/** هل المفهوم داخل النطاق المعتمد؟ (كل نقاطه الرئيسة ومدخله داخل الصفحات المعتمدة) */
export function isConceptInApprovedScope(
  concept: Pick<Concept, "courseId" | "page" | "keyPoints">,
  lectures: readonly Lecture[],
): boolean {
  if (!isPageApproved(lectures, concept.courseId, concept.page)) return false;
  return concept.keyPoints.every((point) =>
    isPageApproved(lectures, concept.courseId, point.page),
  );
}

export function getApprovedConcepts(
  concepts: readonly Concept[],
  lectures: readonly Lecture[],
  courseId?: ID,
): Concept[] {
  return concepts.filter(
    (concept) =>
      (courseId === undefined || concept.courseId === courseId) &&
      isConceptInApprovedScope(concept, lectures),
  );
}

/** ملخّص نطاق مساق: عدد الصفحات المعتمدة من إجمالي الصفحات. */
export function summarizeScope(
  lectures: readonly Lecture[],
  courseId: ID,
): { approvedPages: number; totalPages: number } {
  let approvedPages = 0;
  let totalPages = 0;
  for (const lecture of lectures) {
    if (lecture.courseId !== courseId) continue;
    totalPages += lecture.endPage - lecture.startPage + 1;
    if (lecture.approvedPageRange) {
      approvedPages += lecture.approvedPageRange.to - lecture.approvedPageRange.from + 1;
    }
  }
  return { approvedPages, totalPages };
}
