/**
 * الكويز المباشر داخل المحاضرة: المدرس ينشئ أسئلة اختيار من متعدد لمجموعته ويطلقها، فيجيب الطلبة فوراً
 * وتظهر النتائج للمدرس لحظياً. إجابة واحدة نهائية لكل طالب في كل سؤال، وكويز مباشر واحد فقط لكل مجموعة.
 */

import { randomBytes } from "node:crypto";

import { notifyStudents } from "@/lib/messages";
import { assertWritableSection } from "@/lib/groupState";
import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, ID, LiveQuiz, LiveQuizAnswer, LiveQuizQuestion, Section } from "@/types/edumaster";

export const QUIZ_MAX_QUESTIONS = 10;
export const QUIZ_TITLE_MAX = 80;
export const QUIZ_QUESTION_MAX = 300;
export const QUIZ_OPTION_MAX = 120;
export const QUIZ_MIN_OPTIONS = 2;
export const QUIZ_MAX_OPTIONS = 5;
/** أقصى عدد كويزات محفوظة لكل مجموعة (الأقدم المغلق يُحذف تلقائياً). */
export const QUIZ_KEEP_PER_SECTION = 30;

function cleanText(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length === 0) throw new ApiError(`${label} مطلوب`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

/** يتحقق من أسئلة الكويز القادمة من الواجهة ويعيد نسخة نظيفة بمعرّفات جديدة. */
export function parseQuizInput(raw: { title: unknown; questions: unknown }): { title: string; questions: LiveQuizQuestion[] } {
  const title = cleanText(raw.title, QUIZ_TITLE_MAX, "عنوان الكويز");
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) throw new ApiError("أضف سؤالاً واحداً على الأقل", 400);
  if (raw.questions.length > QUIZ_MAX_QUESTIONS) throw new ApiError(`الحد الأقصى ${QUIZ_MAX_QUESTIONS} أسئلة في الكويز الواحد`, 400);
  const questions = raw.questions.map((item, index): LiveQuizQuestion => {
    if (typeof item !== "object" || item === null) throw new ApiError(`السؤال ${index + 1} غير صالح`, 400);
    const record = item as Record<string, unknown>;
    const text = cleanText(record.text, QUIZ_QUESTION_MAX, `نص السؤال ${index + 1}`);
    if (!Array.isArray(record.options)) throw new ApiError(`خيارات السؤال ${index + 1} مطلوبة`, 400);
    const options = record.options.map((option, optionIndex) => cleanText(option, QUIZ_OPTION_MAX, `الخيار ${optionIndex + 1} في السؤال ${index + 1}`));
    if (options.length < QUIZ_MIN_OPTIONS || options.length > QUIZ_MAX_OPTIONS) {
      throw new ApiError(`السؤال ${index + 1}: من ${QUIZ_MIN_OPTIONS} إلى ${QUIZ_MAX_OPTIONS} خيارات`, 400);
    }
    if (new Set(options).size !== options.length) throw new ApiError(`السؤال ${index + 1}: الخيارات يجب أن تكون مختلفة`, 400);
    const correctIndex = record.correctIndex;
    if (typeof correctIndex !== "number" || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      throw new ApiError(`السؤال ${index + 1}: حدّد الإجابة الصحيحة`, 400);
    }
    return { id: `q${index + 1}`, text, options, correctIndex };
  });
  return { title, questions };
}

export function ownedSection(draft: Pick<EduMasterDatabase, "sections">, sectionId: unknown, teacherId: ID, options: { allowArchived?: boolean } = {}): Section {
  const section = typeof sectionId === "string" ? draft.sections.find((item) => item.id === sectionId) : undefined;
  if (!section || section.deletedAt) throw new ApiError("المجموعة غير موجودة", 404);
  if (section.teacherId !== teacherId) throw new ApiError("هذه المجموعة ليست مجموعتك", 403, { code: "not_your_group" });
  /* المجموعة المؤرشفة للقراءة فقط: أي كتابة (كويز، استطلاع، حضور…) تُرفض بـ 409. */
  if (!options.allowArchived) assertWritableSection(section);
  return section;
}

function ownedQuiz(draft: Pick<EduMasterDatabase, "liveQuizzes">, quizId: string, teacherId: ID): LiveQuiz {
  const quiz = draft.liveQuizzes.find((item) => item.id === quizId);
  if (!quiz) throw new ApiError("الكويز غير موجود", 404);
  if (quiz.teacherId !== teacherId) throw new ApiError("هذا الكويز ليس لمجموعتك", 403, { code: "not_your_group" });
  return quiz;
}

function assertNoLive(draft: Pick<EduMasterDatabase, "liveQuizzes">, sectionId: ID, exceptId: ID | null): void {
  const live = draft.liveQuizzes.find((item) => item.sectionId === sectionId && item.status === "live" && item.id !== exceptId);
  if (live) throw new ApiError(`يوجد كويز مباشر قيد التشغيل («${live.title}»). أنهِه أولاً ثم أطلق الجديد`, 409, { code: "quiz_already_live" });
}

/** إشعار طلبة المجموعة بأن كويزاً مباشراً انطلق (يظهر أيضاً في سجل المدرس). */
function announceQuiz(draft: EduMasterDatabase, section: Section, quiz: LiveQuiz): void {
  notifyStudents(draft, {
    section,
    studentIds: section.studentIds,
    kind: "quiz_launched",
    title: `كويز مباشر الآن: ${quiz.title}`,
    message: `أطلق المدرس كويزاً مباشراً (${quiz.questions.length} ${quiz.questions.length === 1 ? "سؤال" : "أسئلة"}). افتح صفحة «كويز المحاضرة» وأجب الآن؛ لا تغادر الصفحة أثناء الاختبار.`,
    senderUserId: null,
  });
}

export function createLiveQuiz(
  draft: EduMasterDatabase,
  teacherId: ID,
  input: { sectionId: unknown; title: unknown; questions: unknown; launch: boolean },
  now: Date = new Date(),
): LiveQuiz {
  const section = ownedSection(draft, input.sectionId, teacherId);
  const parsed = parseQuizInput(input);
  if (input.launch) assertNoLive(draft, section.id, null);
  const quiz: LiveQuiz = {
    id: `quiz-${randomBytes(5).toString("hex")}`,
    sectionId: section.id,
    courseId: section.courseId,
    teacherId,
    title: parsed.title,
    questions: parsed.questions,
    status: input.launch ? "live" : "draft",
    answers: [],
    createdAt: now.toISOString(),
    launchedAt: input.launch ? now.toISOString() : null,
    closedAt: null,
  };
  draft.liveQuizzes.push(quiz);
  if (quiz.status === "live") announceQuiz(draft, section, quiz);
  /* نُبقي آخر QUIZ_KEEP_PER_SECTION كويزاً للمجموعة (لا يُحذف المباشر ولا المسودات). */
  const closed = draft.liveQuizzes.filter((item) => item.sectionId === section.id && item.status === "closed").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const excess = closed.slice(Math.max(0, QUIZ_KEEP_PER_SECTION - 1));
  if (excess.length > 0) draft.liveQuizzes = draft.liveQuizzes.filter((item) => !excess.includes(item));
  return quiz;
}

export function launchQuiz(draft: EduMasterDatabase, quizId: string, teacherId: ID, now: Date = new Date()): LiveQuiz {
  const quiz = ownedQuiz(draft, quizId, teacherId);
  if (quiz.status === "live") return quiz;
  if (quiz.status === "closed") throw new ApiError("الكويز منتهٍ. انسخه كويزاً جديداً لإعادة إطلاقه", 409);
  assertNoLive(draft, quiz.sectionId, quiz.id);
  quiz.status = "live";
  quiz.launchedAt = now.toISOString();
  const section = draft.sections.find((item) => item.id === quiz.sectionId);
  if (section) announceQuiz(draft, section, quiz);
  return quiz;
}

export function closeQuiz(draft: EduMasterDatabase, quizId: string, teacherId: ID, now: Date = new Date()): LiveQuiz {
  const quiz = ownedQuiz(draft, quizId, teacherId);
  if (quiz.status === "closed") return quiz;
  if (quiz.status === "draft") throw new ApiError("الكويز لم يُطلق بعد", 409);
  quiz.status = "closed";
  quiz.closedAt = now.toISOString();
  return quiz;
}

export function deleteQuiz(draft: EduMasterDatabase, quizId: string, teacherId: ID): void {
  const quiz = ownedQuiz(draft, quizId, teacherId);
  if (quiz.status === "live") throw new ApiError("أنهِ الكويز المباشر قبل حذفه", 409);
  draft.liveQuizzes = draft.liveQuizzes.filter((item) => item.id !== quiz.id);
}

/** عدد مرات مغادرة صفحة الكويز المسموح بها قبل قفل الكويز على الطالب (المخالفة الأخيرة تقفل). */
export const QUIZ_MAX_VIOLATIONS = 3;
/** أي مخالفتين أقرب من هذه المدة تُعدّان حدثاً واحداً (تبديل تبويب يطلق blur وvisibilitychange معاً). */
const VIOLATION_DEBOUNCE_MS = 2000;

export interface ViolationResult {
  count: number;
  locked: boolean;
  remaining: number;
  /** false عند تجاهل التسجيل (حدث مكرر أو الطالب أنهى الكويز). */
  recorded: boolean;
}

/** يسجّل مغادرة الطالب لصفحة الكويز؛ عند بلوغ الحد يُقفل الكويز عليه ولا تُقبل إجاباته بعد ذلك. */
export function recordViolation(draft: EduMasterDatabase, studentId: ID, quizId: string, now: Date = new Date()): ViolationResult {
  const quiz = draft.liveQuizzes.find((item) => item.id === quizId);
  const section = quiz ? draft.sections.find((item) => item.id === quiz.sectionId) : undefined;
  if (!quiz || !section || !section.studentIds.includes(studentId)) throw new ApiError("هذا الكويز غير متاح لك", 404);
  assertWritableSection(section);
  if (quiz.status !== "live") throw new ApiError("الكويز ليس مباشراً", 409, { code: "quiz_not_live" });
  const list = (quiz.violations ??= []);
  let entry = list.find((item) => item.studentId === studentId);
  const finished = quiz.answers.filter((item) => item.studentId === studentId).length >= quiz.questions.length;
  if (finished) return { count: entry?.count ?? 0, locked: entry?.locked ?? false, remaining: Math.max(0, QUIZ_MAX_VIOLATIONS - (entry?.count ?? 0)), recorded: false };
  if (!entry) {
    entry = { studentId, count: 0, lastAt: now.toISOString(), locked: false };
    list.push(entry);
  } else if (entry.locked || now.getTime() - Date.parse(entry.lastAt) < VIOLATION_DEBOUNCE_MS) {
    return { count: entry.count, locked: entry.locked, remaining: Math.max(0, QUIZ_MAX_VIOLATIONS - entry.count), recorded: false };
  }
  entry.count += 1;
  entry.lastAt = now.toISOString();
  if (entry.count >= QUIZ_MAX_VIOLATIONS) entry.locked = true;
  return { count: entry.count, locked: entry.locked, remaining: Math.max(0, QUIZ_MAX_VIOLATIONS - entry.count), recorded: true };
}

/** إجابة طالب: نهائية، ومشروطة بأن يكون الكويز مباشراً والطالب عضواً في المجموعة. */
export function submitAnswer(
  draft: EduMasterDatabase,
  studentId: ID,
  quizId: string,
  questionId: unknown,
  choice: unknown,
  now: Date = new Date(),
): { answer: LiveQuizAnswer; correctIndex: number } {
  const quiz = draft.liveQuizzes.find((item) => item.id === quizId);
  const section = quiz ? draft.sections.find((item) => item.id === quiz.sectionId) : undefined;
  if (!quiz || !section || !section.studentIds.includes(studentId)) throw new ApiError("هذا الكويز غير متاح لك", 404);
  assertWritableSection(section);
  if (quiz.status !== "live") throw new ApiError(quiz.status === "closed" ? "انتهى الكويز" : "الكويز لم يبدأ بعد", 409, { code: "quiz_not_live" });
  if (quiz.violations?.some((item) => item.studentId === studentId && item.locked)) {
    throw new ApiError("أُقفل الكويز عليك بسبب مغادرة الصفحة أثناء الاختبار", 403, { code: "quiz_locked" });
  }
  const question = typeof questionId === "string" ? quiz.questions.find((item) => item.id === questionId) : undefined;
  if (!question) throw new ApiError("السؤال غير موجود", 404);
  if (typeof choice !== "number" || !Number.isInteger(choice) || choice < 0 || choice >= question.options.length) {
    throw new ApiError("اختر أحد الخيارات", 400);
  }
  if (quiz.answers.some((item) => item.studentId === studentId && item.questionId === question.id)) {
    throw new ApiError("أجبت عن هذا السؤال من قبل", 409, { code: "already_answered" });
  }
  const answer: LiveQuizAnswer = { studentId, questionId: question.id, choice, correct: choice === question.correctIndex, answeredAt: now.toISOString() };
  quiz.answers.push(answer);
  return { answer, correctIndex: question.correctIndex };
}

/* ───────────────────────── العروض ───────────────────────── */

export interface QuizQuestionResult {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
  /** عدد من اختار كل خيار. */
  counts: number[];
  answered: number;
  correct: number;
  /** نسبة الإجابات الصحيحة بين من أجاب (0–100). */
  correctPct: number;
}

export interface TeacherQuizView {
  id: string;
  sectionId: string;
  sectionName: string;
  title: string;
  status: LiveQuiz["status"];
  createdAt: string;
  launchedAt: string | null;
  closedAt: string | null;
  questionCount: number;
  /** حجم المجموعة الآن. */
  rosterSize: number;
  /** من أجاب عن سؤال واحد على الأقل. */
  participants: number;
  /** من أنهى كل الأسئلة. */
  finished: number;
  /** متوسط نسبة النجاح بين المشاركين (0–100). */
  averagePct: number;
  questions: QuizQuestionResult[];
  students: Array<{ id: string; name: string; answered: number; correct: number; violations: number; locked: boolean }>;
  /** عدد من غادر الصفحة مرة على الأقل. */
  violators: number;
}

export function buildTeacherQuizView(db: EduMasterDatabase, quiz: LiveQuiz): TeacherQuizView {
  const section = db.sections.find((item) => item.id === quiz.sectionId);
  const questions = quiz.questions.map((question): QuizQuestionResult => {
    const answers = quiz.answers.filter((item) => item.questionId === question.id);
    const counts = question.options.map((_, index) => answers.filter((item) => item.choice === index).length);
    const correct = answers.filter((item) => item.correct).length;
    return {
      id: question.id,
      text: question.text,
      options: question.options,
      correctIndex: question.correctIndex,
      counts,
      answered: answers.length,
      correct,
      correctPct: answers.length > 0 ? Math.round((correct / answers.length) * 100) : 0,
    };
  });
  const byStudent = new Map<ID, { answered: number; correct: number }>();
  for (const answer of quiz.answers) {
    const entry = byStudent.get(answer.studentId) ?? { answered: 0, correct: 0 };
    entry.answered += 1;
    if (answer.correct) entry.correct += 1;
    byStudent.set(answer.studentId, entry);
  }
  const violationOf = new Map((quiz.violations ?? []).map((item) => [item.studentId, item] as const));
  for (const id of violationOf.keys()) if (!byStudent.has(id)) byStudent.set(id, { answered: 0, correct: 0 });
  const students = [...byStudent.entries()]
    .map(([id, stats]) => ({ id, name: db.students.find((student) => student.id === id)?.name ?? "—", ...stats, violations: violationOf.get(id)?.count ?? 0, locked: violationOf.get(id)?.locked ?? false }))
    .sort((a, b) => b.correct - a.correct || a.name.localeCompare(b.name, "ar"));
  const total = quiz.questions.length;
  const answeredStudents = students.filter((item) => item.answered > 0);
  const averagePct = answeredStudents.length > 0 ? Math.round((answeredStudents.reduce((sum, item) => sum + item.correct / total, 0) / answeredStudents.length) * 100) : 0;
  return {
    id: quiz.id,
    sectionId: quiz.sectionId,
    sectionName: section?.name?.trim() || section?.code || "",
    title: quiz.title,
    status: quiz.status,
    createdAt: quiz.createdAt,
    launchedAt: quiz.launchedAt,
    closedAt: quiz.closedAt,
    questionCount: total,
    rosterSize: section?.studentIds.length ?? 0,
    participants: answeredStudents.length,
    violators: students.filter((item) => item.violations > 0).length,
    finished: students.filter((item) => item.answered >= total).length,
    averagePct,
    questions,
    students,
  };
}

export interface StudentQuizView {
  id: string;
  sectionId: string;
  sectionName: string;
  title: string;
  status: "live" | "closed";
  questions: Array<{
    id: string;
    text: string;
    options: string[];
    /** اختيار الطالب أو null إن لم يُجب. */
    myChoice: number | null;
    /** يُكشف بعد إجابة الطالب أو بعد انتهاء الكويز فقط. */
    correctIndex: number | null;
    correct: boolean | null;
  }>;
  answeredCount: number;
  correctCount: number;
  /** مرات مغادرة الصفحة المسجَّلة على هذا الطالب، والحد الأقصى، وهل أُقفل عليه الكويز. */
  violations: number;
  maxViolations: number;
  locked: boolean;
}

export function buildStudentQuizView(db: EduMasterDatabase, quiz: LiveQuiz, studentId: ID): StudentQuizView {
  const section = db.sections.find((item) => item.id === quiz.sectionId);
  const mine = quiz.answers.filter((item) => item.studentId === studentId);
  const closed = quiz.status === "closed";
  const violation = quiz.violations?.find((item) => item.studentId === studentId);
  return {
    id: quiz.id,
    sectionId: quiz.sectionId,
    sectionName: section?.name?.trim() || section?.code || "",
    title: quiz.title,
    status: closed ? "closed" : "live",
    questions: quiz.questions.map((question) => {
      const answer = mine.find((item) => item.questionId === question.id);
      const reveal = Boolean(answer) || closed;
      return {
        id: question.id,
        text: question.text,
        options: question.options,
        myChoice: answer?.choice ?? null,
        correctIndex: reveal ? question.correctIndex : null,
        correct: answer ? answer.correct : null,
      };
    }),
    answeredCount: mine.length,
    correctCount: mine.filter((item) => item.correct).length,
    violations: violation?.count ?? 0,
    maxViolations: QUIZ_MAX_VIOLATIONS,
    locked: violation?.locked ?? false,
  };
}
