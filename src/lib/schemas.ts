/**
 * مخططات zod لكل مسار API يقرأ مدخلات. تُستورد من المسارات وتُختبر في scripts/verify-validation.ts.
 * قاعدة: أنواع صارمة وحدود قصوى معقولة؛ الحقول المجهولة تُسقَط (لا تُمرَّر إلى المنطق).
 */

import { z } from "zod";

import { COLLECTION_NAMES, QUESTION_KINDS } from "@/types/edumaster";
import { boundedText, idString, optionalId, optionalText } from "@/lib/validation";

const text = (max: number) => boundedText(max);
const optNum = z.number().finite().optional();

/* ───────── الجسم ───────── */

export const loginBody = z
  .object({ identifier: optionalText(160), email: optionalText(160), password: text(256) })
  .refine((value) => Boolean((value.identifier ?? value.email ?? "").trim()), { message: "identifier" });
export const demoLoginBody = z.strictObject({ accountId: idString });

export const aiEvaluateBody = z.strictObject({ conceptId: optionalId, questionId: optionalId, answer: text(20_000).min(1), kind: z.enum(QUESTION_KINDS).optional() });
export const AI_STUDY_KINDS = ["explain", "summarize", "questions", "ask"] as const;
export const aiStudyBody = z.strictObject({
  lectureId: idString,
  page: z.number().int().min(1).max(5000),
  kind: z.enum(AI_STUDY_KINDS),
  question: optionalText(400),
  /** آخر رسائل المحادثة لـ«اسأل» (تُقصّ على الخادم إلى 6). */
  history: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) })).max(12).optional(),
});
export const aiGenerateBody = z.strictObject({ conceptId: idString, kinds: z.array(z.enum(QUESTION_KINDS)).min(1).max(8).optional(), perKind: z.number().int().min(1).max(3).optional() });

export const anonStatusBody = z.strictObject({ status: text(20) });
export const anonSendBody = z.strictObject({ sectionId: idString, text: text(2000) });

export const attendanceSaveBody = z.strictObject({
  sectionId: idString,
  date: text(40),
  title: optionalText(300),
  marks: z.array(z.strictObject({ studentId: idString, status: optionalText(20) })).max(2000),
});
export const attendanceScanBody = z.strictObject({ sessionId: idString, token: text(400).min(1) });
export const attendanceSessionBody = z.strictObject({
  action: z.enum(["start", "end"]),
  sectionId: optionalId,
  sessionId: optionalId,
  title: optionalText(300),
  lateAfterMinutes: z.number().finite().min(0).max(1000).nullable().optional(),
  markAbsent: z.boolean().optional(),
});

export const membershipBody = z.strictObject({ action: z.enum(["hide", "unhide"]) });
export const groupCreateBody = z.strictObject({
  courseId: optionalText(120),
  name: optionalText(300),
  capacity: z.union([z.number().finite(), text(20)]).optional().nullable(),
  courseName: optionalText(300),
  courseCode: optionalText(60),
});
export const groupPatchBody = z.strictObject({
  action: optionalText(40),
  confirm: z.union([text(300), z.boolean()]).optional(),
  enabled: z.boolean().optional(),
  color: optionalText(60),
  image: z.union([text(230_000), z.null()]).optional(),
  studentId: optionalId,
  name: optionalText(300),
  courseName: optionalText(300),
  courseCode: optionalText(60),
  capacity: z.union([z.number().finite(), text(20)]).optional().nullable(),
});
export const groupJoinBody = z.strictObject({ code: text(200).min(1) });

export const classroomBody = z.strictObject({
  action: text(40),
  classroomCourseId: optionalText(200),
  sectionId: optionalText(120),
  materialId: optionalText(200),
  courseId: optionalText(200),
});

export const scopeBody = z.strictObject({ clear: z.boolean().optional(), from: optNum, to: optNum, teacherId: optionalText(120) });

export const liveQuizAnswerBody = z.strictObject({ questionId: idString, choice: z.number().int().min(0).max(50) });
export const liveQuizActionBody = z.strictObject({ action: z.enum(["launch", "close", "delete"]) });
export const liveQuizCreateBody = z.strictObject({ sectionId: idString, title: optionalText(300), questions: z.array(z.unknown()).min(1).max(50), launch: z.boolean().optional() });

export const messageDirectBody = z.strictObject({ sectionId: idString, text: text(5000), title: optionalText(300) });
export const messageReplyBody = z.strictObject({ messageId: idString, text: text(5000) });
export const messageSendBody = z.strictObject({ sectionId: idString, studentIds: z.array(idString).max(2000).optional(), title: optionalText(300), body: text(8000) });
export const messageMarkBody = z.strictObject({ all: z.boolean().optional(), ids: z.array(idString).max(2000).optional() });
export const notificationsBody = z.strictObject({ id: optionalId, all: z.boolean().optional() });

export const onlineLectureBody = z.strictObject({
  action: z.enum(["save", "start", "end", "clear"]),
  sectionId: idString,
  meetUrl: optionalText(600),
  title: optionalText(300),
  scheduledAt: z.union([text(60), z.null()]).optional(),
});

export const pollCreateBody = z.strictObject({ sectionId: idString, question: text(1000), options: z.array(text(500)).min(2).max(12), shareResults: z.boolean().optional() });
export const pollPatchBody = z.strictObject({ action: optionalText(20), shareResults: z.boolean().optional() });
export const pollVoteBody = z.strictObject({ optionId: text(120).min(1) });

const numberOrText = z.union([z.number().finite(), text(20)]);
export const assignmentCreateBody = z.strictObject({
  sectionId: idString,
  title: text(400),
  description: z.union([text(8000), z.null()]).optional(),
  dueAt: z.union([text(40), z.null()]).optional(),
  maxGrade: z.union([numberOrText, z.null()]).optional(),
  /** معرّف رفع مجزَّأ مكتمل لملف الدكتور المرجعي (اختياري). */
  uploadId: z.union([text(64), z.null()]).optional(),
});
export const assignmentPatchBody = z.strictObject({ action: z.enum(["close", "reopen"]) });
export const assignmentSubmitBody = z.strictObject({ uploadId: z.union([text(64), z.null()]).optional(), note: z.union([text(4000), z.null()]).optional() });
export const assignmentGradeBody = z.strictObject({ grade: z.union([numberOrText, z.null()]), feedback: z.union([text(4000), z.null()]).optional() });
export const assignmentListQuery = z.object({ sectionId: optionalId });

/** الحد الفعلي للصورة 120_000 حرف (AVATAR_MAX_CHARS) ويُفرض مجدداً داخل profile.ts؛ هنا سقف أمان لحجم الطلب (أكبر قليلاً ليعيد profile.ts الرمز 413 الواضح بدل 400). */
export const profileBody = z.strictObject({ avatar: z.union([text(200_000), z.null()]) });

export const qaAlertBody = z.strictObject({ studentId: idString, message: optionalText(5000) });
export const questionPatchBody = z.strictObject({ action: text(30), text: optionalText(8000), modelAnswer: optionalText(8000), note: optionalText(2000), teacherId: optionalText(120) });
export const questionBulkBody = z.strictObject({ ids: z.array(idString).min(1).max(1000), action: text(30), teacherId: optionalText(120), note: optionalText(2000) });

export const ragRetrieveBody = z.strictObject({
  query: optionalText(4000),
  conceptId: optionalId,
  questionId: optionalId,
  lectureId: optionalId,
  courseId: optionalId,
  topK: z.number().finite().min(1).max(50).optional(),
});

export const stateResetBody = z.strictObject({ action: z.literal("reset") });
export const statePatchBody = z.strictObject({
  collection: z.enum(COLLECTION_NAMES),
  upsert: z.array(z.object({ id: idString }).passthrough()).max(500).optional(),
  remove: z.array(idString).max(500).optional(),
});

export const remedialBody = z.strictObject({ studentId: optionalId, planId: optionalId, action: optionalText(40), stepId: optionalId, choice: z.union([z.number().int().min(0).max(50), text(500)]).optional(), response: optionalText(8000) });
export const studentSessionBody = z.strictObject({ studentId: optionalId, action: optionalText(40), conceptId: optionalId, sessionId: optionalId, text: optionalText(8000) });
export const verificationBody = z.strictObject({ studentId: optionalId, planId: optionalId, action: optionalText(40), answers: z.array(z.unknown()).max(200).optional() });

export const teacherPlanBody = z.strictObject({
  action: z.enum(["generate", "edit", "approve", "dismiss", "reopen", "apply"]),
  sectionId: optionalId,
  planId: optionalId,
  useAi: z.boolean().optional(),
  title: optionalText(500),
  summary: optionalText(5000),
  teacherNote: optionalText(5000),
  targetStudentIds: z.array(idString).max(2000).optional(),
  actions: z.array(z.strictObject({ id: z.union([idString, z.null()]).optional(), kind: text(40), title: text(500), detail: text(5000) })).max(50).optional(),
});

/* ───────── الاستعلام ───────── */

const flag = z.enum(["true", "false", "1", "0"]);
export const sectionQuery = z.object({ sectionId: idString.optional() });
export const idQuery = z.object({ id: idString.optional() });
export const sessionIdQuery = z.object({ sessionId: idString.optional() });
export const courseQuery = z.object({ courseId: idString.optional() });
export const studentQuery = z.object({ studentId: idString.optional() });
export const lectureDetailQuery = z.object({ pages: flag.optional() });
export const qaExportQuery = z.object({ format: text(20).optional() });
export const knowledgeMapQuery = z.object({ course: idString.optional(), section: idString.optional() });
export const mineQuery = z.object({ mine: z.enum(["1", "0"]).optional() });
export const uploadFields = z.object({ courseId: idString, title: optionalText(300), chapter: optionalText(200) });
