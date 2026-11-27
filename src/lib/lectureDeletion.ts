/**
 * حذف محاضرة بالكامل (حذف متتالٍ داخل نسخة القاعدة المعدَّلة؛ لا يُكتب شيء إن رمت الدالة استثناءً):
 *   المحاضرة ومقاطع صفحاتها ومفاهيمها وأسئلتها، وكل ما يتفرع عن مفاهيمها من سجلات تعلّم الطلبة
 *   (جلسات «مرشد» والمحاولات والإتقان والتشخيص والخطط العلاجية ونتائج إعادة التحقق).
 * ما يُبقى عمداً:
 *   • الإشعارات وسجل الرسائل والأسئلة المجهولة: سجلات «إلحاق فقط» لا يجوز حذفها أو تعديلها (lib/appendOnly)؛ يبقى فيها معرّف
 *     المفهوم كأثر تاريخي، وواجهة الطالب تتجاهل ما لم يعد موجوداً، وفحص السلامة لا يعدّه خطأً.
 *   • سجل مزامنات Classroom (تاريخ) — يسمح استيراد المادة نفسها من جديد بعد حذف محاضرتها.
 * ما يُصحَّح في بقية المحاضرات: المتطلبات التي كانت تشير إلى مفاهيم محذوفة، ومعرّفات المفاهيم في المقاطع وخطط المدرس المقترحة،
 *   وأسئلة «الربط» التي استندت إلى مقاطع أو نقاط من المحاضرة المحذوفة (تُزال المراجع المحذوفة وتُعاد موازنة أوزان المعيار لتبقى 1؛
 *   تبقى هذه الأسئلة ومحاولات الطلبة عليها كما هي، وعلى المدرس مراجعة نصها إن ذكر مفهوماً حُذف).
 * أرقام الصفحات التراكمية لبقية المحاضرات لا تتغير (يرجع إليها الطلبة والاستشهادات)، فقد تنشأ فجوة في الترقيم؛
 * وآخر صفحة في المساق (totalPages) تُعاد لتساوي آخر صفحة باقية.
 */

import type { EduMasterDatabase, ID } from "@/types/edumaster";
import { buildQualityAssurance } from "@/lib/analytics";
import { ApiError } from "@/lib/mutate";

export interface LectureDeletionSummary {
  lectureId: ID;
  title: string;
  courseId: ID;
  chunks: number;
  concepts: number;
  questions: number;
  sessions: number;
  attempts: number;
  mastery: number;
  diagnoses: number;
  remedialPlans: number;
  verifications: number;
  /** أسئلة في محاضرات أخرى أُزيلت منها مراجع إلى المحاضرة المحذوفة (أسئلة الربط). */
  adjustedQuestions: number;
  /** آخر صفحة في المساق بعد الحذف. */
  totalPages: number;
}

export function deleteLectureCascade(draft: EduMasterDatabase, lectureId: ID, now: Date): LectureDeletionSummary {
  const lecture = draft.lectures.find((item) => item.id === lectureId);
  if (!lecture) throw new ApiError("المحاضرة غير موجودة", 404);

  const conceptIds = new Set(draft.concepts.filter((concept) => concept.lectureId === lectureId).map((concept) => concept.id));
  const diagnosisIds = new Set(draft.diagnoses.filter((diagnosis) => conceptIds.has(diagnosis.conceptId)).map((diagnosis) => diagnosis.id));
  const planIds = new Set(draft.remedialPlans.filter((plan) => diagnosisIds.has(plan.diagnosisId) || conceptIds.has(plan.conceptId)).map((plan) => plan.id));
  const attemptIds = new Set(draft.attempts.filter((attempt) => conceptIds.has(attempt.conceptId)).map((attempt) => attempt.id));
  const verificationIds = new Set(
    draft.verifications
      .filter((verification) => planIds.has(verification.planId) || [...verification.before.attemptIds, ...verification.after.attemptIds].some((id) => attemptIds.has(id)))
      .map((verification) => verification.id),
  );
  const chunkIds = new Set(draft.chunks.filter((chunk) => chunk.lectureId === lectureId).map((chunk) => chunk.id));
  const keyPointIds = new Set(draft.concepts.filter((concept) => conceptIds.has(concept.id)).flatMap((concept) => concept.keyPoints.map((point) => point.id)));

  const before = {
    chunks: draft.chunks.length,
    questions: draft.questions.length,
    sessions: draft.sessions.length,
    attempts: draft.attempts.length,
    mastery: draft.mastery.length,
    diagnoses: draft.diagnoses.length,
    remedialPlans: draft.remedialPlans.length,
    verifications: draft.verifications.length,
  };

  draft.verifications = draft.verifications.filter((item) => !verificationIds.has(item.id));
  draft.remedialPlans = draft.remedialPlans.filter((item) => !planIds.has(item.id));
  draft.diagnoses = draft.diagnoses.filter((item) => !diagnosisIds.has(item.id));
  draft.attempts = draft.attempts.filter((item) => !attemptIds.has(item.id));
  draft.sessions = draft.sessions.filter((item) => !conceptIds.has(item.conceptId));
  draft.mastery = draft.mastery.filter((item) => !conceptIds.has(item.conceptId));
  draft.questions = draft.questions.filter((item) => !conceptIds.has(item.conceptId));
  draft.chunks = draft.chunks.filter((item) => item.lectureId !== lectureId);
  draft.concepts = draft.concepts.filter((item) => !conceptIds.has(item.id));
  draft.lectures = draft.lectures.filter((item) => item.id !== lectureId);

  for (const concept of draft.concepts) {
    if (concept.prerequisites.some((id) => conceptIds.has(id))) concept.prerequisites = concept.prerequisites.filter((id) => !conceptIds.has(id));
  }
  for (const chunk of draft.chunks) {
    if (chunk.conceptIds.some((id) => conceptIds.has(id))) chunk.conceptIds = chunk.conceptIds.filter((id) => !conceptIds.has(id));
  }
  for (const plan of draft.teacherPlans) {
    if (plan.focusConceptIds.some((id) => conceptIds.has(id))) plan.focusConceptIds = plan.focusConceptIds.filter((id) => !conceptIds.has(id));
  }

  let adjustedQuestions = 0;
  for (const question of draft.questions) {
    const touchesChunks = question.sourceChunkIds.some((id) => chunkIds.has(id));
    const touchesPoints = question.rubric.some((item) => keyPointIds.has(item.keyPointId));
    const touchesCitations = (question.citations ?? []).some((item) => chunkIds.has(item.chunkId));
    if (!touchesChunks && !touchesPoints && !touchesCitations) continue;
    question.sourceChunkIds = question.sourceChunkIds.filter((id) => !chunkIds.has(id));
    question.sourcePages = question.sourcePages.filter((page) => page < lecture.startPage || page > lecture.endPage);
    if (question.citations) question.citations = question.citations.filter((item) => !chunkIds.has(item.chunkId));
    if (touchesPoints) {
      const kept = question.rubric.filter((item) => !keyPointIds.has(item.keyPointId));
      const total = kept.reduce((sum, item) => sum + item.weight, 0);
      if (kept.length > 0 && total > 0) {
        const scaled = kept.map((item) => Math.round((item.weight / total) * 1000) / 1000);
        const sumExceptLast = scaled.slice(0, -1).reduce((sum, weight) => sum + weight, 0);
        scaled[scaled.length - 1] = Math.round((1 - sumExceptLast) * 1000) / 1000;
        question.rubric = kept.map((item, index) => ({ ...item, weight: scaled[index] ?? item.weight }));
      }
    }
    adjustedQuestions += 1;
  }

  const course = draft.courses.find((item) => item.id === lecture.courseId);
  const totalPages = Math.max(0, ...draft.lectures.filter((item) => item.courseId === lecture.courseId).map((item) => item.endPage));
  if (course) course.totalPages = totalPages;
  draft.qa = buildQualityAssurance(draft, now);

  return {
    lectureId,
    title: lecture.title,
    courseId: lecture.courseId,
    chunks: before.chunks - draft.chunks.length,
    concepts: conceptIds.size,
    questions: before.questions - draft.questions.length,
    sessions: before.sessions - draft.sessions.length,
    attempts: before.attempts - draft.attempts.length,
    mastery: before.mastery - draft.mastery.length,
    diagnoses: before.diagnoses - draft.diagnoses.length,
    remedialPlans: before.remedialPlans - draft.remedialPlans.length,
    verifications: before.verifications - draft.verifications.length,
    adjustedQuestions,
    totalPages,
  };
}
