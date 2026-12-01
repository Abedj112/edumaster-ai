/**
 * فحص سلامة قاعدة البيانات: المعرّفات الفريدة، سلامة المراجع، اتساق نطاقات
 * الصفحات، خلو الخريطة المعرفية من الدورات، وقفل نطاق المدرس.
 * يُستخدم عند الإقلاع، وفي scripts/verify-seed.ts، وفي لوحة حالة النظام.
 */

import { confidentialProblems } from "@/lib/confidentialCheck";
import {
  GAP_TYPES,
  type EduMasterDatabase,
  type ID,
  type IntegrityIssue,
  type IntegrityReport,
} from "@/types/edumaster";
import { analyzeKnowledgeGraph } from "@/lib/graph";
import { verifySeals } from "@/lib/messageSeal";
import { isConceptInApprovedScope, isPageApproved } from "@/lib/scope";
import { isTeacherRole } from "@/lib/roles";

interface Collector {
  issues: IntegrityIssue[];
  error(collection: string, id: ID | null, message: string): void;
  warn(collection: string, id: ID | null, message: string): void;
}

function createCollector(): Collector {
  const issues: IntegrityIssue[] = [];
  return {
    issues,
    error: (collection, id, message) =>
      issues.push({ severity: "error", collection, id, message }),
    warn: (collection, id, message) =>
      issues.push({ severity: "warning", collection, id, message }),
  };
}

function checkUnique(
  collector: Collector,
  collection: string,
  items: ReadonlyArray<{ id: ID }>,
): Set<ID> {
  const seen = new Set<ID>();
  for (const item of items) {
    if (seen.has(item.id)) collector.error(collection, item.id, "معرّف مكرّر");
    seen.add(item.id);
  }
  return seen;
}

export function validateDatabase(db: EduMasterDatabase, now: Date = new Date()): IntegrityReport {
  const c = createCollector();

  const collegeIds = checkUnique(c, "colleges", db.colleges);
  const departmentIds = checkUnique(c, "departments", db.departments);
  const teacherIds = checkUnique(c, "teachers", db.teachers);
  const studentIds = checkUnique(c, "students", db.students);
  const courseIds = checkUnique(c, "courses", db.courses);
  const sectionIds = checkUnique(c, "sections", db.sections);
  const lectureIds = checkUnique(c, "lectures", db.lectures);
  const chunkIds = checkUnique(c, "chunks", db.chunks);
  const conceptIds = checkUnique(c, "concepts", db.concepts);
  const questionIds = checkUnique(c, "questions", db.questions);
  const attemptIds = checkUnique(c, "attempts", db.attempts);
  const diagnosisIds = checkUnique(c, "diagnoses", db.diagnoses);
  const planIds = checkUnique(c, "remedialPlans", db.remedialPlans);
  checkUnique(c, "sessions", db.sessions);
  checkUnique(c, "mastery", db.mastery);
  checkUnique(c, "verifications", db.verifications);

  const courseById = new Map(db.courses.map((course) => [course.id, course]));
  const lectureById = new Map(db.lectures.map((lecture) => [lecture.id, lecture]));
  const conceptById = new Map(db.concepts.map((concept) => [concept.id, concept]));
  const chunkById = new Map(db.chunks.map((chunk) => [chunk.id, chunk]));
  const sectionById = new Map(db.sections.map((section) => [section.id, section]));
  const questionById = new Map(db.questions.map((question) => [question.id, question]));

  /* ───── البنية الأكاديمية ───── */
  for (const department of db.departments) {
    if (!collegeIds.has(department.collegeId))
      c.error("departments", department.id, `كلية غير موجودة: ${department.collegeId}`);
  }
  for (const teacher of db.teachers) {
    if (!departmentIds.has(teacher.departmentId))
      c.error("teachers", teacher.id, `قسم غير موجود: ${teacher.departmentId}`);
  }

  for (const course of db.courses) {
    if (!departmentIds.has(course.departmentId))
      c.error("courses", course.id, `قسم غير موجود: ${course.departmentId}`);

    const cloIds = new Set<ID>();
    let weightSum = 0;
    for (const clo of course.clos) {
      if (cloIds.has(clo.id)) c.error("courses", course.id, `CLO مكرّر: ${clo.id}`);
      cloIds.add(clo.id);
      weightSum += clo.weight;
      if (clo.courseId !== course.id)
        c.error("courses", course.id, `CLO ${clo.id} يتبع مساقاً آخر`);
    }
    /* مساق أنشأه مدرس بلا مخرجات تعلم بعد (clos فارغة) مقبول؛ وإن وُجدت مخرجات فمجموع أوزانها 1. */
    if (course.clos.length > 0 && Math.abs(weightSum - 1) > 0.001)
      c.error("courses", course.id, `مجموع أوزان المخرجات ${weightSum.toFixed(3)} بدلاً من 1`);

    const maxPage = Math.max(
      0,
      ...db.lectures.filter((l) => l.courseId === course.id).map((l) => l.endPage),
    );
    if (course.totalPages !== maxPage)
      c.error("courses", course.id, `totalPages=${course.totalPages} لكن آخر صفحة محاضرة=${maxPage}`);
  }

  const studentSectionLinks = new Map<ID, ID[]>();
  for (const section of db.sections) {
    if (!courseIds.has(section.courseId))
      c.error("sections", section.id, `مساق غير موجود: ${section.courseId}`);
    if (!teacherIds.has(section.teacherId))
      c.error("sections", section.id, `مدرس غير موجود: ${section.teacherId}`);
    if (section.studentIds.length > section.capacity)
      c.error("sections", section.id, "عدد الطلبة يتجاوز السعة");
    for (const studentId of section.studentIds) {
      if (!studentIds.has(studentId))
        c.error("sections", section.id, `طالب غير موجود: ${studentId}`);
      studentSectionLinks.set(studentId, [...(studentSectionLinks.get(studentId) ?? []), section.id]);
    }
    for (const studentId of section.formerStudentIds ?? []) {
      if (!studentIds.has(studentId)) c.error("sections", section.id, `طالب سابق غير موجود: ${studentId}`);
      if (section.studentIds.includes(studentId)) c.error("sections", section.id, `طالب في القائمتين الحالية والسابقة: ${studentId}`);
    }
  }
  for (const student of db.students) {
    const linked = studentSectionLinks.get(student.id) ?? [];
    const declared = [...student.sectionIds].sort().join(",");
    if (declared !== [...linked].sort().join(","))
      c.error("students", student.id, "sectionIds لا يطابق قوائم الشعب");
  }

  /* ───── المحاضرات والمقاطع ───── */
  const lecturesByCourse = new Map<ID, typeof db.lectures>();
  for (const lecture of db.lectures) {
    if (!courseIds.has(lecture.courseId)) {
      c.error("lectures", lecture.id, `مساق غير موجود: ${lecture.courseId}`);
      continue;
    }
    lecturesByCourse.set(lecture.courseId, [...(lecturesByCourse.get(lecture.courseId) ?? []), lecture]);
    if (lecture.startPage > lecture.endPage)
      c.error("lectures", lecture.id, "startPage أكبر من endPage");
    const range = lecture.approvedPageRange;
    if (range) {
      if (range.from < lecture.startPage || range.to > lecture.endPage || range.from > range.to)
        c.error("lectures", lecture.id, "النطاق المعتمد خارج حدود المحاضرة");
      if (!lecture.approvedBy || !lecture.approvedAt)
        c.error("lectures", lecture.id, "نطاق معتمد بلا معتمِد أو تاريخ");
    }
    const chunkCount = db.chunks.filter((chunk) => chunk.lectureId === lecture.id).length;
    if (chunkCount !== lecture.chunkCount)
      c.error("lectures", lecture.id, `chunkCount=${lecture.chunkCount} لكن الفعلي ${chunkCount}`);
  }
  for (const [courseId, lectures] of lecturesByCourse) {
    const sorted = [...lectures].sort((a, b) => a.startPage - b.startPage);
    /* الترقيم تراكمي ولا تتداخل المحاضرات؛ أما الفجوة فمسموحة لأن حذف محاضرة من الوسط يُبقي أرقام الباقيات كما هي (يرجع إليها الطلبة والاستشهادات). */
    sorted.forEach((lecture, index) => {
      const previous = sorted[index - 1];
      if (previous && lecture.startPage <= previous.endPage)
        c.error("lectures", lecture.id, `تداخل في الصفحات مع ${previous.id} (مساق ${courseId})`);
      if (!previous && lecture.startPage < 1)
        c.error("lectures", lecture.id, "أول محاضرة يجب ألا تبدأ قبل الصفحة 1");
    });
  }

  for (const chunk of db.chunks) {
    const lecture = lectureById.get(chunk.lectureId);
    if (!lecture) {
      c.error("chunks", chunk.id, `محاضرة غير موجودة: ${chunk.lectureId}`);
      continue;
    }
    if (lecture.courseId !== chunk.courseId)
      c.error("chunks", chunk.id, "المقطع ومحاضرته في مساقين مختلفين");
    if (chunk.page < lecture.startPage || chunk.page > lecture.endPage)
      c.error("chunks", chunk.id, `الصفحة ${chunk.page} خارج حدود ${lecture.id}`);
    for (const conceptId of chunk.conceptIds) {
      if (!conceptIds.has(conceptId))
        c.error("chunks", chunk.id, `مفهوم غير موجود: ${conceptId}`);
    }
  }

  /* ───── المفاهيم والخريطة المعرفية ───── */
  for (const concept of db.concepts) {
    const course = courseById.get(concept.courseId);
    const lecture = lectureById.get(concept.lectureId);
    if (!course) {
      c.error("concepts", concept.id, `مساق غير موجود: ${concept.courseId}`);
      continue;
    }
    if (!lecture || lecture.courseId !== concept.courseId) {
      c.error("concepts", concept.id, `محاضرة غير صالحة: ${concept.lectureId}`);
      continue;
    }
    if (concept.page < lecture.startPage || concept.page > lecture.endPage)
      c.error("concepts", concept.id, "صفحة المفهوم خارج حدود محاضرته");
    if (concept.chapter !== lecture.chapter)
      c.warn("concepts", concept.id, "عنوان الفصل لا يطابق عنوان المحاضرة");

    for (const cloId of concept.cloIds) {
      if (!course.clos.some((clo) => clo.id === cloId))
        c.error("concepts", concept.id, `CLO غير موجود في المساق: ${cloId}`);
    }
    if (concept.cloIds.length === 0) c.error("concepts", concept.id, "مفهوم بلا مخرج تعلم");

    for (const prerequisiteId of concept.prerequisites) {
      const prerequisite = conceptById.get(prerequisiteId);
      if (!prerequisite) c.error("concepts", concept.id, `متطلب غير موجود: ${prerequisiteId}`);
      else if (prerequisite.courseId !== concept.courseId)
        c.error("concepts", concept.id, `متطلب من مساق آخر: ${prerequisiteId}`);
      if (prerequisiteId === concept.id) c.error("concepts", concept.id, "مفهوم يعتمد على نفسه");
    }

    for (const point of concept.keyPoints) {
      const chunk = chunkById.get(point.chunkId);
      if (!chunk) {
        c.error("concepts", concept.id, `مقطع غير موجود للنقطة ${point.id}`);
        continue;
      }
      if (chunk.page !== point.page)
        c.error("concepts", concept.id, `صفحة النقطة ${point.id} لا تطابق مقطعها`);
      if (point.page < lecture.startPage || point.page > lecture.endPage)
        c.error("concepts", concept.id, `صفحة النقطة ${point.id} خارج محاضرتها`);
    }
    if (concept.checkQuestion.answerIndex >= concept.checkQuestion.options.length)
      c.error("concepts", concept.id, "answerIndex خارج الخيارات");
  }

  const graph = analyzeKnowledgeGraph(db.concepts);
  if (!graph.isAcyclic)
    c.error("concepts", null, `الخريطة المعرفية تحتوي دورة: ${graph.cyclicConceptIds.join(", ")}`);

  for (const course of db.courses) {
    for (const clo of course.clos) {
      if (!db.concepts.some((concept) => concept.cloIds.includes(clo.id)))
        c.warn("courses", course.id, `مخرج ${clo.code} بلا مفاهيم تقيسه`);
    }
  }

  /* ───── الأسئلة ───── */
  for (const question of db.questions) {
    const concept = conceptById.get(question.conceptId);
    if (!concept) {
      c.error("questions", question.id, `مفهوم غير موجود: ${question.conceptId}`);
      continue;
    }
    if (concept.courseId !== question.courseId)
      c.error("questions", question.id, "السؤال ومفهومه في مساقين مختلفين");
    if (!concept.cloIds.includes(question.cloId))
      c.error("questions", question.id, "cloId لا يطابق مخرجات المفهوم");
    if (question.approved !== (question.reviewStatus === "approved"))
      c.error("questions", question.id, "approved لا يطابق reviewStatus");
    if (question.published && !question.approved)
      c.error("questions", question.id, "سؤال منشور بلا اعتماد المدرس");
    if (question.published && !isConceptInApprovedScope(concept, db.lectures))
      c.error("questions", question.id, "سؤال منشور خارج النطاق المعتمد");
    if (question.reviewStatus !== "pending" && !question.reviewedBy)
      c.error("questions", question.id, "مراجَع بلا مراجِع");
    const weightSum = question.rubric.reduce((sum, item) => sum + item.weight, 0);
    if (question.rubric.length > 0 && Math.abs(weightSum - 1) > 0.01)
      c.error("questions", question.id, `مجموع أوزان المعيار ${weightSum.toFixed(3)}`);
    for (const chunkId of question.sourceChunkIds) {
      if (!chunkIds.has(chunkId)) c.error("questions", question.id, `مقطع غير موجود: ${chunkId}`);
    }
  }

  /* ───── تعلّم الطالب ───── */
  const mastered = new Set<string>();
  for (const record of db.mastery) {
    if (!studentIds.has(record.studentId))
      c.error("mastery", record.id, `طالب غير موجود: ${record.studentId}`);
    if (record.id !== `${record.studentId}:${record.conceptId}`)
      c.error("mastery", record.id, "المعرّف لا يطابق studentId:conceptId");
    const concept = conceptById.get(record.conceptId);
    if (!concept) c.error("mastery", record.id, `مفهوم غير موجود: ${record.conceptId}`);
    else if (!isConceptInApprovedScope(concept, db.lectures))
      c.error("mastery", record.id, "إتقان مسجَّل لمفهوم خارج النطاق المعتمد");
    mastered.add(record.id);
  }

  for (const attempt of db.attempts) {
    if (!studentIds.has(attempt.studentId))
      c.error("attempts", attempt.id, `طالب غير موجود: ${attempt.studentId}`);
    const section = sectionById.get(attempt.sectionId);
    if (!section) c.error("attempts", attempt.id, `شعبة غير موجودة: ${attempt.sectionId}`);
    else if (!section.studentIds.includes(attempt.studentId) && !(section.formerStudentIds ?? []).includes(attempt.studentId))
      c.error("attempts", attempt.id, "الطالب غير مسجّل في شعبة المحاولة");
    const question = questionById.get(attempt.questionId);
    if (!question) c.error("attempts", attempt.id, `سؤال غير موجود: ${attempt.questionId}`);
    else {
      if (question.conceptId !== attempt.conceptId || question.kind !== attempt.kind)
        c.error("attempts", attempt.id, "المحاولة لا تطابق مفهوم/نوع سؤالها");
    }
    const concept = conceptById.get(attempt.conceptId);
    if (concept) {
      for (const pointId of [...attempt.matchedKeyPointIds, ...attempt.missingKeyPointIds]) {
        if (!concept.keyPoints.some((point) => point.id === pointId))
          c.error("attempts", attempt.id, `نقطة رئيسة غير تابعة للمفهوم: ${pointId}`);
      }
    }
    if (attempt.score < 0 || attempt.score > 100)
      c.error("attempts", attempt.id, "الدرجة خارج 0–100");
    if (new Date(attempt.submittedAt).getTime() > now.getTime() + 60_000)
      c.error("attempts", attempt.id, "تاريخ تسليم في المستقبل");
    if (!mastered.has(`${attempt.studentId}:${attempt.conceptId}`))
      c.error("attempts", attempt.id, "محاولة بلا سجل إتقان");
  }

  for (const session of db.sessions) {
    const concept = conceptById.get(session.conceptId);
    if (!concept) {
      c.error("sessions", session.id, `مفهوم غير موجود: ${session.conceptId}`);
      continue;
    }
    if (!isConceptInApprovedScope(concept, db.lectures))
      c.error("sessions", session.id, "جلسة على مفهوم خارج النطاق المعتمد");
    if (!studentIds.has(session.studentId))
      c.error("sessions", session.id, `طالب غير موجود: ${session.studentId}`);
  }

  /* ───── التشخيص والعلاج وإعادة التحقق ───── */
  for (const diagnosis of db.diagnoses) {
    if (!studentIds.has(diagnosis.studentId))
      c.error("diagnoses", diagnosis.id, `طالب غير موجود: ${diagnosis.studentId}`);
    if (!conceptIds.has(diagnosis.conceptId))
      c.error("diagnoses", diagnosis.id, `مفهوم غير موجود: ${diagnosis.conceptId}`);
    if (!GAP_TYPES.includes(diagnosis.primaryGap))
      c.error("diagnoses", diagnosis.id, "primaryGap غير صالح");
    if (diagnosis.secondaryGaps.includes(diagnosis.primaryGap))
      c.error("diagnoses", diagnosis.id, "primaryGap مكرّر ضمن secondaryGaps");
    if (diagnosis.confidence < 0 || diagnosis.confidence > 1)
      c.error("diagnoses", diagnosis.id, "confidence خارج 0–1");
    if (!mastered.has(`${diagnosis.studentId}:${diagnosis.conceptId}`))
      c.error("diagnoses", diagnosis.id, "تشخيص بلا سجل إتقان");
  }

  const verificationById = new Map(db.verifications.map((v) => [v.id, v]));
  for (const plan of db.remedialPlans) {
    if (!diagnosisIds.has(plan.diagnosisId))
      c.error("remedialPlans", plan.id, `تشخيص غير موجود: ${plan.diagnosisId}`);
    if (!studentIds.has(plan.studentId))
      c.error("remedialPlans", plan.id, `طالب غير موجود: ${plan.studentId}`);
    if (plan.steps.length === 0) c.error("remedialPlans", plan.id, "خطة بلا خطوات");
    const done = plan.steps.filter((step) => step.completed).length;
    if (plan.status === "assigned" && done > 0)
      c.error("remedialPlans", plan.id, "خطة مُسندة وفيها خطوات مكتملة");
    if (plan.status === "in_progress" && (done === 0 || done === plan.steps.length))
      c.error("remedialPlans", plan.id, "حالة in_progress لا تطابق الخطوات");
    if (
      (plan.status === "completed" ||
        plan.status === "verified" ||
        plan.status === "verification_failed") &&
      done !== plan.steps.length
    )
      c.error("remedialPlans", plan.id, "خطة منتهية فيها خطوات غير مكتملة");
    if (plan.status === "verified" || plan.status === "verification_failed") {
      const verification = plan.verificationId ? verificationById.get(plan.verificationId) : undefined;
      if (!verification) c.error("remedialPlans", plan.id, "خطة متحقَّق منها بلا نتيجة تحقق");
      else if (verification.passed !== (plan.status === "verified"))
        c.error("remedialPlans", plan.id, "نتيجة التحقق لا تطابق حالة الخطة");
    }
  }

  for (const verification of db.verifications) {
    if (!planIds.has(verification.planId))
      c.error("verifications", verification.id, `خطة غير موجودة: ${verification.planId}`);
    if (verification.delta !== verification.after.score - verification.before.score)
      c.error("verifications", verification.id, "delta لا يساوي الفرق بين بعد وقبل");
    for (const id of [...verification.before.attemptIds, ...verification.after.attemptIds]) {
      if (!attemptIds.has(id)) c.error("verifications", verification.id, `محاولة غير موجودة: ${id}`);
    }
  }

  /* ───── حسابات الدخول والأدوار ───── */
  const userIds = checkUnique(c, "users", db.users);
  const emailSeen = new Set<string>();
  const numberSeen = new Set<string>();
  const studentAccountOwner = new Set<ID>();
  for (const user of db.users) {
    const email = user.email.trim().toLowerCase();
    if (email !== user.email) c.error("users", user.id, "البريد يجب أن يكون بأحرف صغيرة بلا مسافات");
    if (emailSeen.has(email)) c.error("users", user.id, `بريد مكرّر: ${email}`);
    emailSeen.add(email);
    if (user.role === "student") {
      const student = db.students.find((item) => item.id === user.studentId);
      if (!student) c.error("users", user.id, `طالب غير موجود: ${user.studentId ?? "null"}`);
      else {
        if ((student.studentNumber || null) !== (user.studentNumber || null))
          c.error("users", user.id, "الرقم الجامعي للحساب لا يطابق سجل الطالب");
        if (studentAccountOwner.has(student.id)) c.error("users", user.id, "أكثر من حساب لنفس الطالب");
        studentAccountOwner.add(student.id);
      }
      if (user.studentNumber) {
        if (numberSeen.has(user.studentNumber)) c.error("users", user.id, `رقم جامعي مكرّر: ${user.studentNumber}`);
        numberSeen.add(user.studentNumber);
      }
    } else if (isTeacherRole(user.role)) {
      if (!user.teacherId || !teacherIds.has(user.teacherId))
        c.error("users", user.id, `مدرس غير موجود: ${user.teacherId ?? "null"}`);
    } else if (!user.departmentId || !departmentIds.has(user.departmentId)) {
      c.error("users", user.id, `قسم غير موجود: ${user.departmentId ?? "null"}`);
    }
    if (!user.demo && user.passwordHash === "" && !user.googleSub) c.error("users", user.id, "حساب فعلي بلا كلمة مرور ولا ربط بحساب Google");
    if (user.passwordHash !== "" && !user.passwordHash.startsWith("scrypt$"))
      c.error("users", user.id, "صيغة تجزئة كلمة المرور غير معروفة");
  }
  /* ───── التنبيهات وسجل Classroom (المرحلة 6) ───── */
  checkUnique(c, "notifications", db.notifications);
  for (const note of db.notifications) {
    if (!studentIds.has(note.studentId)) c.error("notifications", note.id, `طالب غير موجود: ${note.studentId}`);
    if (!sectionIds.has(note.sectionId)) c.error("notifications", note.id, `شعبة غير موجودة: ${note.sectionId}`);
    if (!courseIds.has(note.courseId)) c.error("notifications", note.id, `مساق غير موجود: ${note.courseId}`);
    /* الإشعار سجل «إلحاق فقط»: قد يشير إلى مفهوم حُذفت محاضرته لاحقاً، وهذا أثر تاريخي مقبول (واجهة الطالب تتجاهله). */
  }
  checkUnique(c, "classroomSyncs", db.classroomSyncs);
  for (const log of db.classroomSyncs) {
    if (log.sectionId !== null && !sectionIds.has(log.sectionId))
      c.error("classroomSyncs", log.id, `شعبة غير موجودة: ${log.sectionId}`);
    if (log.courseId !== null && !courseIds.has(log.courseId))
      c.error("classroomSyncs", log.id, `مساق غير موجود: ${log.courseId}`);
  }
  /* ───── الاستطلاعات المباشرة ───── */
  checkUnique(c, "polls", db.polls);
  for (const poll of db.polls) {
    const section = sectionById.get(poll.sectionId);
    if (!section) c.error("polls", poll.id, `شعبة غير موجودة: ${poll.sectionId}`);
    else if (section.teacherId !== poll.teacherId) c.error("polls", poll.id, "مدرس الاستطلاع لا يطابق مدرس الشعبة");
    if (poll.options.length < 2) c.error("polls", poll.id, "استطلاع بأقل من خيارين");
    const optionIds = new Set(poll.options.map((option) => option.id));
    if (optionIds.size !== poll.options.length) c.error("polls", poll.id, "معرّف خيار مكرر");
    const voters = new Set<ID>();
    for (const vote of poll.votes) {
      if (voters.has(vote.studentId)) c.error("polls", poll.id, `صوتان لنفس الطالب: ${vote.studentId}`);
      voters.add(vote.studentId);
      if (!optionIds.has(vote.optionId)) c.error("polls", poll.id, `صوت لخيار غير موجود: ${vote.optionId}`);
      if (section && !section.studentIds.includes(vote.studentId) && !(section.formerStudentIds ?? []).includes(vote.studentId)) c.error("polls", poll.id, `صوت من خارج المجموعة: ${vote.studentId}`);
    }
  }
  const openBySection = new Map<ID, number>();
  for (const poll of db.polls) if (poll.status === "open") openBySection.set(poll.sectionId, (openBySection.get(poll.sectionId) ?? 0) + 1);
  for (const [sectionId, count] of openBySection) if (count > 1) c.error("polls", null, `أكثر من استطلاع مفتوح في الشعبة ${sectionId}`);
  /* ───── الواجبات وتسليماتها ───── */
  checkUnique(c, "assignments", db.assignments);
  checkUnique(c, "assignmentSubmissions", db.assignmentSubmissions);
  const assignmentById = new Map(db.assignments.map((item) => [item.id, item] as const));
  for (const assignment of db.assignments) {
    const section = sectionById.get(assignment.sectionId);
    if (!section) c.error("assignments", assignment.id, `شعبة غير موجودة: ${assignment.sectionId}`);
    else {
      if (section.teacherId !== assignment.teacherId) c.error("assignments", assignment.id, "مدرس الواجب لا يطابق مدرس الشعبة");
      if (section.courseId !== assignment.courseId) c.error("assignments", assignment.id, "مساق الواجب لا يطابق مساق الشعبة");
    }
    if (!(assignment.maxGrade > 0)) c.error("assignments", assignment.id, "الدرجة العظمى يجب أن تكون موجبة");
    if (assignment.status !== "open" && assignment.status !== "closed") c.error("assignments", assignment.id, `حالة غير معروفة: ${String(assignment.status)}`);
  }
  const submissionKeys = new Set<string>();
  for (const submission of db.assignmentSubmissions) {
    const assignment = assignmentById.get(submission.assignmentId);
    if (!assignment) {
      c.error("assignmentSubmissions", submission.id, `واجب غير موجود: ${submission.assignmentId}`);
      continue;
    }
    if (assignment.sectionId !== submission.sectionId) c.error("assignmentSubmissions", submission.id, "شعبة التسليم لا تطابق شعبة الواجب");
    if (!studentIds.has(submission.studentId)) c.error("assignmentSubmissions", submission.id, `طالب غير موجود: ${submission.studentId}`);
    const key = `${submission.assignmentId}:${submission.studentId}`;
    if (submissionKeys.has(key)) c.error("assignmentSubmissions", submission.id, `تسليمان لنفس الطالب في الواجب ${submission.assignmentId}`);
    submissionKeys.add(key);
    if (submission.grade !== null && (submission.grade < 0 || submission.grade > assignment.maxGrade)) c.error("assignmentSubmissions", submission.id, "الدرجة خارج النطاق");
  }
  /* ───── الكويز المباشر والحضور ───── */
  checkUnique(c, "liveQuizzes", db.liveQuizzes);
  const liveBySection = new Map<ID, number>();
  for (const quiz of db.liveQuizzes) {
    const section = sectionById.get(quiz.sectionId);
    if (!section) c.error("liveQuizzes", quiz.id, `شعبة غير موجودة: ${quiz.sectionId}`);
    else if (section.teacherId !== quiz.teacherId) c.error("liveQuizzes", quiz.id, "مدرس الكويز لا يطابق مدرس الشعبة");
    if (quiz.questions.length < 1) c.error("liveQuizzes", quiz.id, "كويز بلا أسئلة");
    const questionIds = new Set<ID>();
    for (const question of quiz.questions) {
      if (questionIds.has(question.id)) c.error("liveQuizzes", quiz.id, `سؤال مكرر: ${question.id}`);
      questionIds.add(question.id);
      if (question.options.length < 2) c.error("liveQuizzes", quiz.id, `سؤال بأقل من خيارين: ${question.id}`);
      if (!Number.isInteger(question.correctIndex) || question.correctIndex < 0 || question.correctIndex >= question.options.length)
        c.error("liveQuizzes", quiz.id, `فهرس الإجابة الصحيحة خارج الخيارات: ${question.id}`);
    }
    const answered = new Set<string>();
    for (const answer of quiz.answers) {
      const key = `${answer.studentId}:${answer.questionId}`;
      if (answered.has(key)) c.error("liveQuizzes", quiz.id, `إجابتان لنفس السؤال: ${key}`);
      answered.add(key);
      if (!studentIds.has(answer.studentId)) c.error("liveQuizzes", quiz.id, `طالب غير موجود: ${answer.studentId}`);
      if (!questionIds.has(answer.questionId)) c.error("liveQuizzes", quiz.id, `إجابة لسؤال غير موجود: ${answer.questionId}`);
    }
    for (const violation of quiz.violations ?? []) {
      if (!studentIds.has(violation.studentId)) c.error("liveQuizzes", quiz.id, `مخالفة لطالب غير موجود: ${violation.studentId}`);
      if (!Number.isInteger(violation.count) || violation.count < 0) c.error("liveQuizzes", quiz.id, "عدد مخالفات غير صالح");
    }
    if (quiz.status === "live") liveBySection.set(quiz.sectionId, (liveBySection.get(quiz.sectionId) ?? 0) + 1);
  }
  for (const [sectionId, count] of liveBySection) {
    if (count > 1) c.error("liveQuizzes", null, `أكثر من كويز مباشر في الشعبة ${sectionId}`);
  }
  checkUnique(c, "attendance", db.attendance);
  const attendanceKeys = new Set<string>();
  for (const sheet of db.attendance) {
    const section = sectionById.get(sheet.sectionId);
    if (!section) c.error("attendance", sheet.id, `شعبة غير موجودة: ${sheet.sectionId}`);
    else if (section.teacherId !== sheet.teacherId) c.error("attendance", sheet.id, "مدرس الكشف لا يطابق مدرس الشعبة");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sheet.date)) c.error("attendance", sheet.id, "تاريخ غير صالح");
    const key = `${sheet.sectionId}:${sheet.date}`;
    if (attendanceKeys.has(key)) c.error("attendance", sheet.id, "أكثر من كشف لنفس الشعبة والتاريخ");
    attendanceKeys.add(key);
    const marked = new Set<ID>();
    for (const mark of sheet.marks) {
      if (marked.has(mark.studentId)) c.error("attendance", sheet.id, `طالب مكرر في الكشف: ${mark.studentId}`);
      marked.add(mark.studentId);
      if (!studentIds.has(mark.studentId)) c.error("attendance", sheet.id, `طالب غير موجود: ${mark.studentId}`);
    }
  }
  /* ───── الأسئلة المجهولة والرسائل (المخطط 6) ───── */
  checkUnique(c, "anonQuestions", db.anonQuestions);
  for (const question of db.anonQuestions) {
    if (!sectionById.has(question.sectionId)) c.error("anonQuestions", question.id, `شعبة غير موجودة: ${question.sectionId}`);
    if (question.text.trim().length === 0) c.error("anonQuestions", question.id, "سؤال فارغ");
    /* ضمان عدم تسرّب الهوية: السؤال المجهول لا يحمل أي حقل يشير إلى طالب. */
    if ("studentId" in question || "authorId" in question) c.error("anonQuestions", question.id, "السؤال المجهول يحمل معرّف طالب");
  }
  for (const problem of confidentialProblems(db)) c.error("confidentialMessages", problem.id, problem.message);
  checkUnique(c, "messages", db.messages);
  const messageIds = new Set(db.messages.map((message) => message.id));
  for (const message of db.messages) {
    const section = sectionById.get(message.sectionId);
    if (!section) c.error("messages", message.id, `شعبة غير موجودة: ${message.sectionId}`);
    else if (section.teacherId !== message.teacherId) c.error("messages", message.id, "مدرس الرسالة لا يطابق مدرس الشعبة");
    for (const id of message.studentIds) if (!studentIds.has(id)) c.error("messages", message.id, `طالب غير موجود: ${id}`);
    if (message.direction === "in" && message.studentIds.length !== 1) c.error("messages", message.id, "الرد الوارد يجب أن يحمل طالباً واحداً");
    if (message.parentId !== null && !messageIds.has(message.parentId)) c.error("messages", message.id, `رسالة أصل غير موجودة: ${message.parentId}`);
    if (message.direction === "in" && message.kind !== "reply" && message.kind !== "direct") c.error("messages", message.id, "نوع غير صالح لرسالة واردة");
    if (message.kind === "direct" && message.parentId !== null) c.error("messages", message.id, "الرسالة المبادَرة لا تحمل رسالة أصل");
  }
  for (const problem of verifySeals(db)) c.error(problem.collection, problem.id, problem.message);
  for (const note of db.notifications) {
    if (note.messageId && !messageIds.has(note.messageId)) c.error("notifications", note.id, `رسالة غير موجودة: ${note.messageId}`);
  }
  checkUnique(c, "classroomLinks", db.classroomLinks);
  for (const link of db.classroomLinks) {
    if (!userIds.has(link.userId)) c.error("classroomLinks", link.id, `حساب غير موجود: ${link.userId}`);
  }

  /* ───── ضمان الجودة ───── */
  for (const analytics of db.qa.departments) {
    if (!departmentIds.has(analytics.departmentId))
      c.error("qa.departments", analytics.id, `قسم غير موجود: ${analytics.departmentId}`);
    for (const summary of analytics.courses) {
      if (!courseIds.has(summary.courseId))
        c.error("qa.departments", analytics.id, `مساق غير موجود: ${summary.courseId}`);
    }
    const risk = analytics.departmentRisk;
    if (risk.confidenceInterval.lower > risk.riskScore || risk.confidenceInterval.upper < risk.riskScore)
      c.error("qa.departments", analytics.id, "خطر القسم خارج فترة الثقة");
  }
  for (const analytics of db.qa.colleges) {
    if (!collegeIds.has(analytics.collegeId))
      c.error("qa.colleges", analytics.id, `كلية غير موجودة: ${analytics.collegeId}`);
  }

  const errors = c.issues.filter((issue) => issue.severity === "error").length;
  return {
    ok: errors === 0,
    checkedAt: now.toISOString(),
    errors,
    warnings: c.issues.length - errors,
    issues: c.issues,
  };
}
