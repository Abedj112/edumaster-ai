/**
 * قفل النزاهة الخادمي أثناء كويز مباشر: طالب في قسم لديه كويز «live» لا يستطيع استدعاء أي مسار ذكاء اصطناعي أو استرجاع نصوص
 * (المساعد الدراسي، التقييم الدلالي، RAG، جلسة نور، التحقق، العلاج). القفل يُفرَض هنا على الخادم فيسري حتى على curl/Postman
 * ولا يعتمد على واجهة المتصفح. الاستجابة 423 مع code=quiz_live.
 */

import type { NextResponse } from "next/server";

import type { Access } from "@/lib/access";
import { fail } from "@/lib/http";
import type { EduMasterDatabase, ID } from "@/types/edumaster";

/** هل في أحد أقسام الطالب كويز مباشر مفتوح الآن؟ */
export function studentHasLiveQuiz(db: EduMasterDatabase, studentId: ID | null): boolean {
  if (!studentId) return false;
  return db.liveQuizzes.some(
    (quiz) => quiz.status === "live" && db.sections.some((section) => section.id === quiz.sectionId && !section.deletedAt && section.studentIds.includes(studentId)),
  );
}

export const QUIZ_LOCK_MESSAGE = "هذه الخدمة متوقفة أثناء الكويز المباشر";

/** يعيد استجابة 423 إن كان الطالب داخل كويز مباشر؛ وإلا null. المدرس والرمز البرمجي لا يتأثران. */
export function denyDuringLiveQuiz(access: Access, message: string = QUIZ_LOCK_MESSAGE): NextResponse | null {
  const { principal, db } = access;
  if (principal.kind !== "user" || principal.user.role !== "student") return null;
  if (!studentHasLiveQuiz(db, principal.user.studentId)) return null;
  return fail(423, message, { code: "quiz_live" });
}
