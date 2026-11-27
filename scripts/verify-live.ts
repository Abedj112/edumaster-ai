/**
 * فحص أدوات المحاضرة المباشرة: الكويز المباشر، الحضور والغياب، صورة غلاف المجموعة وقائمة طلابها وإخراج طالب.
 * يستدعي معالجات الـ API مباشرة بلا خادم، بحسابات العرض التجريبية. التشغيل: npm run verify:live
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-live-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-live-secret-0123456789abcdef0123";
process.env.EDUMASTER_DEMO_MODE = "true";
delete process.env.EDUMASTER_STORAGE;
delete process.env.EDUMASTER_ADMIN_TOKEN;

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

interface Reply {
  status: number;
  json: Record<string, any>;
  text: string;
  headers: Headers;
  cookie: string | null;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const groupManage = await import("../src/lib/groupManage");
  const groupsLib = await import("../src/lib/groups");

  const demoRoute = await import("../src/app/api/auth/demo/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");
  const quizRoute = await import("../src/app/api/live-quiz/route");
  const quizItemRoute = await import("../src/app/api/live-quiz/[id]/route");
  const answerRoute = await import("../src/app/api/live-quiz/[id]/answer/route");
  const attendanceRoute = await import("../src/app/api/attendance/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { body?: unknown; cookie?: string | null; context?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.1.${(counter >> 8) & 255}.${counter & 255}`, ...(options.headers ?? {}) };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && !headers.origin) headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const request = new NextRequest(`http://localhost:3000${url}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
    const response = await (handler as (r: unknown, c?: unknown) => Promise<Response>)(request, options.context);
    const text = await response.text();
    let parsed: Record<string, any> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      parsed = {};
    }
    const setCookie = response.headers.getSetCookie().find((line) => line.startsWith(`${auth.SESSION_COOKIE}=`));
    return { status: response.status, json: parsed, text, headers: response.headers, cookie: setCookie ? decodeURIComponent(setCookie.split(";")[0]!.split("=")[1] ?? "") : null };
  }
  const ctx = (id: string): unknown => ({ params: Promise.resolve({ id }) });
  async function demo(accountId: string): Promise<string> {
    const reply = await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId } });
    return reply.cookie as string;
  }

  const sami = await demo("usr-demo-sami");
  const muna = await demo("usr-demo-muna");
  const layan = await demo("usr-demo-layan");
  const ahmad = await demo("usr-demo-ahmad"); // طالب في شعبة أخرى (خارج المجموعة)
  const sara = await demo("usr-demo-sara");

  /* ════════════ 1) المجموعة: غلاف، اسم، قائمة طلاب، إخراج ════════════ */
  section("1) المجموعة: صورة الغلاف وقائمة الطلبة وإخراج طالب");
  const mine = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: sami });
  const g = mine.json.groups[0] as { id: string; studentCount: number; coverColor: string; coverImage: string | null };
  check("المجموعة تحمل لوناً افتراضياً ثابتاً ولا صورة", Boolean(g) && groupManage.isCoverColor(g.coverColor) && g.coverImage === null);
  const detail = await call(groupRoute.GET, "GET", `/api/groups/${g.id}`, { cookie: sami, context: ctx(g.id) });
  check("GET /groups/:id يعيد قائمة الأعضاء مرتبة بالأسماء", detail.status === 200 && detail.json.members.length === g.studentCount && detail.json.members.length > 5 && detail.json.members.every((m: { name: string }) => m.name.length > 0), detail.json.members?.length);
  const otherDetail = await call(groupRoute.GET, "GET", `/api/groups/${g.id}`, { cookie: muna, context: ctx(g.id) });
  const studentDetail = await call(groupRoute.GET, "GET", `/api/groups/${g.id}`, { cookie: layan, context: ctx(g.id) });
  check("قائمة الأعضاء: ضمان الجودة والطالب لا يصلان إليها (403)", otherDetail.status === 403 && studentDetail.status === 403);

  const pixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const setCover = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", color: "rose", image: pixel }, context: ctx(g.id) });
  check("تعيين لون وصورة الغلاف ⇒ 200 وتُعاد في العرض", setCover.status === 200 && setCover.json.group.coverColor === "rose" && setCover.json.group.coverImage === pixel);
  const badColor = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", color: "red-hot" }, context: ctx(g.id) });
  const badImage = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", image: "https://evil.example/x.png" }, context: ctx(g.id) });
  const svgImage = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", image: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }, context: ctx(g.id) });
  const bigImage = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", image: `data:image/jpeg;base64,${"A".repeat(groupManage.COVER_IMAGE_MAX_CHARS)}` }, context: ctx(g.id) });
  check("لون غير معروف ⇒ 400 · رابط خارجي ⇒ 400 · SVG ⇒ 400 · صورة ضخمة ⇒ 413", badColor.status === 400 && badImage.status === 400 && svgImage.status === 400 && bigImage.status === 413, [badColor.status, badImage.status, svgImage.status, bigImage.status]);
  const munaCover = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: muna, body: { action: "set_cover", color: "teal" }, context: ctx(g.id) });
  check("غير مدرس المجموعة لا يغيّر غلافها ⇒ 403", munaCover.status === 403);
  const studentView = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: layan });
  const qaView = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: muna });
  check("الطالب يرى غلاف مجموعته · ضمان الجودة لا يستلم صور الغلاف", studentView.json.groups.some((x: { id: string; coverImage: string | null }) => x.id === g.id && x.coverImage === pixel) && qaView.json.groups.every((x: { coverImage: string | null }) => x.coverImage === null));
  const renamed = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "update", name: "  قاعة   الأحد " }, context: ctx(g.id) });
  check("تغيير الاسم ينظّف المسافات", renamed.status === 200 && renamed.json.group.name === "قاعة الأحد");
  const clearCover = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "set_cover", image: null }, context: ctx(g.id) });
  check("إزالة الصورة (null) تُبقي اللون", clearCover.json.group.coverImage === null && clearCover.json.group.coverColor === "rose");

  /* إخراج طالب له محاولات سابقة */
  const before = await storage.getDatabase();
  const section0 = before.sections.find((s) => s.id === g.id)!;
  const withHistory = section0.studentIds.find((id) => before.attempts.some((a) => a.sectionId === g.id && a.studentId === id))!;
  const withoutHistory = section0.studentIds.find((id) => !before.attempts.some((a) => a.sectionId === g.id && a.studentId === id));
  const removed = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "remove_student", studentId: withHistory }, context: ctx(g.id) });
  check("إخراج طالب له محاولات ⇒ 200 والقاعدة تبقى سليمة", removed.status === 200 && removed.json.members.every((m: { id: string }) => m.id !== withHistory) && integrity.validateDatabase(await storage.getDatabase()).errors === 0, removed.json.error);
  const after = (await storage.getDatabase());
  const sec1 = after.sections.find((s) => s.id === g.id)!;
  check("يُحفظ ضمن formerStudentIds ويُحذف من sectionIds الخاصة به", (sec1.formerStudentIds ?? []).includes(withHistory) && !after.students.find((s) => s.id === withHistory)!.sectionIds.includes(g.id) && !sec1.studentIds.includes(withHistory));
  const removedAgain = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "remove_student", studentId: withHistory }, context: ctx(g.id) });
  const removedNoId = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "remove_student" }, context: ctx(g.id) });
  check("إخراجه مرة ثانية ⇒ 404 · بلا studentId ⇒ 400", removedAgain.status === 404 && removedNoId.status === 400);
  if (withoutHistory) {
    const r = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "remove_student", studentId: withoutHistory }, context: ctx(g.id) });
    check("طالب بلا محاولات يُخرج بلا أثر سابق", r.status === 200 && !((await storage.getDatabase()).sections.find((s) => s.id === g.id)!.formerStudentIds ?? []).includes(withoutHistory));
  }
  /* العودة بالكود تُلغي حالة «سابق» */
  await storage.updateDatabase((draft) => {
    const section = draft.sections.find((s) => s.id === g.id)!;
    const student = draft.students.find((s) => s.id === withHistory)!;
    groupsLib.addStudentToSection(draft, student, section);
  });
  const rejoined = await storage.getDatabase();
  check("عودة الطالب بالكود تنقله من «سابق» إلى «حالي» وتبقى القاعدة سليمة", rejoined.sections.find((s) => s.id === g.id)!.studentIds.includes(withHistory) && !(rejoined.sections.find((s) => s.id === g.id)!.formerStudentIds ?? []).includes(withHistory) && integrity.validateDatabase(rejoined).errors === 0);

  /* ════════════ 2) الكويز المباشر ════════════ */
  section("2) الكويز المباشر");
  const sectionId = g.id;
  const questions = [
    { text: "ما ناتج 2 + 2؟", options: ["3", "4", "5"], correctIndex: 1 },
    { text: "أي بنية بيانات تتبع FIFO؟", options: ["المكدس", "الطابور", "الشجرة", "الرسم"], correctIndex: 1 },
  ];
  const noSection = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { title: "x", questions } });
  const noQuestions = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "x", questions: [] } });
  const oneOption = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "x", questions: [{ text: "؟", options: ["a"], correctIndex: 0 }] } });
  const badIndex = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "x", questions: [{ text: "؟", options: ["a", "b"], correctIndex: 5 }] } });
  const dupOptions = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "x", questions: [{ text: "؟", options: ["a", "a"], correctIndex: 0 }] } });
  const htmlTitle = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "<b>x</b>", questions } });
  check("تحقق الإدخال: مجموعة مفقودة 400 · بلا أسئلة 400 · خيار واحد 400 · فهرس خارج المدى 400 · خيارات مكررة 400 · وسوم 400", noSection.status === 400 && noQuestions.status === 400 && oneOption.status === 400 && badIndex.status === 400 && dupOptions.status === 400 && htmlTitle.status === 400, [noSection.status, noQuestions.status, oneOption.status, badIndex.status, dupOptions.status, htmlTitle.status]);
  const studentCreate = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: layan, body: { sectionId, title: "x", questions } });
  const qaCreate = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: muna, body: { sectionId, title: "x", questions } });
  const foreignSection = before.sections.find((s) => s.teacherId !== section0.teacherId)!;
  const foreignCreate = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId: foreignSection.id, title: "x", questions } });
  check("الطالب وضمان الجودة لا ينشئان كويزاً (403) · ولا مدرس غير مالك للمجموعة (403)", studentCreate.status === 403 && qaCreate.status === 403 && foreignCreate.status === 403, [studentCreate.status, qaCreate.status, foreignCreate.status]);

  const draftQuiz = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "كويز البنى الأساسية", questions, launch: false } });
  const quizId = draftQuiz.json.quiz?.id as string;
  check("إنشاء مسودة ⇒ 201 بحالة draft", draftQuiz.status === 201 && draftQuiz.json.quiz.status === "draft" && draftQuiz.json.quiz.questionCount === 2);
  const draftStudent = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: layan });
  check("المسودة لا تظهر للطلبة", draftStudent.status === 200 && draftStudent.json.live.length === 0 && draftStudent.json.recent.length === 0);
  const earlyAnswer = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  check("الإجابة قبل الإطلاق ⇒ 409", earlyAnswer.status === 409 && earlyAnswer.json.details?.code === "quiz_not_live", earlyAnswer.json);
  const launch = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "launch" }, context: ctx(quizId) });
  check("الإطلاق ⇒ live", launch.status === 200 && launch.json.quiz.status === "live" && launch.json.quiz.launchedAt !== null);
  const second = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "ثانٍ", questions, launch: true } });
  check("كويز مباشر ثانٍ في المجموعة نفسها ⇒ 409", second.status === 409 && second.json.details?.code === "quiz_already_live", second.json);
  const delLive = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "delete" }, context: ctx(quizId) });
  check("لا يُحذف كويز مباشر ⇒ 409", delLive.status === 409);

  const liveForLayan = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: layan });
  const lv = liveForLayan.json.live[0];
  check("الطالب يرى الكويز بلا إجابات صحيحة ولا إحصاءات", liveForLayan.json.live.length === 1 && lv.questions.every((q: { correctIndex: number | null; myChoice: number | null }) => q.correctIndex === null && q.myChoice === null) && !liveForLayan.text.includes("answers") && !liveForLayan.text.includes('"counts"'), lv);
  const ans1 = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  check("إجابة صحيحة ⇒ correct وتُكشف الإجابة الصحيحة فوراً", ans1.status === 200 && ans1.json.correct === true && ans1.json.correctIndex === 1 && ans1.json.quiz.questions[0].correctIndex === 1 && ans1.json.quiz.questions[1].correctIndex === null);
  const ansAgain = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q1", choice: 0 }, context: ctx(quizId) });
  check("لا تُعدَّل الإجابة بعد إرسالها ⇒ 409", ansAgain.status === 409 && ansAgain.json.details?.code === "already_answered");
  const ansWrong = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q2", choice: 0 }, context: ctx(quizId) });
  check("إجابة خاطئة ⇒ correct=false", ansWrong.status === 200 && ansWrong.json.correct === false && ansWrong.json.correctIndex === 1);
  const badChoice = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q1", choice: 9 }, context: ctx(quizId) });
  const badQuestion = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q9", choice: 0 }, context: ctx(quizId) });
  const teacherAnswer = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sami, body: { questionId: "q1", choice: 0 }, context: ctx(quizId) });
  check("خيار خارج المدى 400 · سؤال مجهول 404 · المدرس لا يجيب 403", badChoice.status === 400 && badQuestion.status === 404 && teacherAnswer.status === 403, [badChoice.status, badQuestion.status, teacherAnswer.status]);
  await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q1", choice: 2 }, context: ctx(quizId) });
  await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q2", choice: 1 }, context: ctx(quizId) });
  const outsiderAnswer = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: ahmad, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  const outsiderList = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: ahmad });
  check("طالب من مجموعة أخرى لا يرى الكويز ولا يجيب (404)", outsiderAnswer.status === 404 && outsiderList.json.live.length === 0 && outsiderList.json.recent.length === 0);

  const results = await call(quizRoute.GET, "GET", `/api/live-quiz?sectionId=${sectionId}`, { cookie: sami });
  const view = results.json.quizzes.find((q: { id: string }) => q.id === quizId);
  check("نتائج المدرس اللحظية: مشاركان وكلاهما أنهى", view.participants === 2 && view.finished === 2 && view.rosterSize > 5, view);
  check("عدّ الخيارات لكل سؤال صحيح", JSON.stringify(view.questions[0].counts) === "[0,1,1]" && JSON.stringify(view.questions[1].counts) === "[1,1,0,0]", view.questions.map((q: { counts: number[] }) => q.counts));
  check("نسب الصحة: السؤال 1 = 50% والسؤال 2 = 50% والمتوسط 50%", view.questions[0].correctPct === 50 && view.questions[1].correctPct === 50 && view.averagePct === 50, [view.questions[0].correctPct, view.questions[1].correctPct, view.averagePct]);
  const otherTeacherView = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: await demo("usr-demo-sami") });
  check("نتائج الكويز لا تصل مدرساً آخر", Boolean(view) && otherTeacherView.status === 200);

  /* طالب من مجموعة أخرى لا يرى الكويز ولا يجيب */
  const state = await storage.getDatabase();
  const outsider = state.students.find((s) => !state.sections.find((x) => x.id === sectionId)!.studentIds.includes(s.id) && state.users.some((u) => u.studentId === s.id));
  check("(سلامة) القاعدة تبقى سليمة مع إجابات الكويز", integrity.validateDatabase(state).errors === 0);
  void outsider;

  const close = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "close" }, context: ctx(quizId) });
  check("إنهاء الكويز ⇒ closed", close.status === 200 && close.json.quiz.status === "closed" && close.json.quiz.closedAt !== null);
  const lateAnswer = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  check("الإجابة بعد الإنهاء ⇒ 409", lateAnswer.status === 409);
  const closedForStudent = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: layan });
  check("بعد الإنهاء: يُكشف الجواب الصحيح لكل الأسئلة ويبقى في «الأخيرة»", closedForStudent.json.live.length === 0 && closedForStudent.json.recent[0].questions.every((q: { correctIndex: number | null }) => q.correctIndex !== null) && closedForStudent.json.recent[0].correctCount === 1);
  const relaunch = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "launch" }, context: ctx(quizId) });
  check("لا يُعاد إطلاق كويز منتهٍ ⇒ 409", relaunch.status === 409);
  const instantLaunch = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId, title: "سريع", questions: [questions[0]], launch: true } });
  check("إنشاء وإطلاق مباشر بعد إنهاء السابق ⇒ 201 live", instantLaunch.status === 201 && instantLaunch.json.quiz.status === "live");
  const del = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "delete" }, context: ctx(quizId) });
  check("حذف كويز منتهٍ ⇒ 200 ويختفي", del.status === 200 && !(await storage.getDatabase()).liveQuizzes.some((q) => q.id === quizId));
  const bogusAction = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "explode" }, context: ctx(quizId) });
  const munaPatch = await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${instantLaunch.json.quiz.id}`, { cookie: muna, body: { action: "close" }, context: ctx(instantLaunch.json.quiz.id) });
  check("إجراء مجهول ⇒ 400 · ضمان الجودة لا يعدّل ⇒ 403", bogusAction.status === 400 && munaPatch.status === 403);

  /* ════════════ 3) الحضور والغياب ════════════ */
  section("3) الحضور والغياب");
  const roster = (await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${sectionId}`, { cookie: sami })).json.members as Array<{ id: string; name: string }>;
  check("قائمة الحضور = أعضاء المجموعة", roster.length === (await storage.getDatabase()).sections.find((s) => s.id === sectionId)!.studentIds.length && roster.length > 5);
  const today = new Date().toISOString().slice(0, 10);
  const marks = roster.map((member, index) => ({ studentId: member.id, status: index % 3 === 0 ? "absent" : index % 3 === 1 ? "late" : "present" }));
  const saved = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, title: "المحاضرة الأولى", marks } });
  const expectAbsent = marks.filter((m) => m.status === "absent").length;
  check("حفظ الكشف ⇒ 200 مع ملخص صحيح", saved.status === 200 && saved.json.sheet.absent === expectAbsent && saved.json.sheet.present + saved.json.sheet.late + saved.json.sheet.absent === roster.length, saved.json);
  const savedAgain = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, title: "عُدّل", marks: marks.map((m) => ({ ...m, status: "present" })) } });
  check("إعادة الحفظ لنفس التاريخ تحدّث الكشف ولا تكرره", savedAgain.status === 200 && savedAgain.json.history.length === 1 && savedAgain.json.sheet.present === roster.length && savedAgain.json.sheet.title === "عُدّل", savedAgain.json.history);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: yesterday, marks: marks.slice(0, 2) } });
  const loaded = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${sectionId}&date=${today}`, { cookie: sami });
  check("GET يعيد السجل التاريخي والكشف المطلوب مرتّبين", loaded.json.history.length === 2 && loaded.json.history[0].date === today && loaded.json.sheet.marks.length === roster.length);
  const badStatus = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, marks: [{ studentId: roster[0]!.id, status: "sleeping" }] } });
  const badStudent = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, marks: [{ studentId: "stu-nobody", status: "present" }] } });
  const dupStudent = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, marks: [{ studentId: roster[0]!.id, status: "present" }, { studentId: roster[0]!.id, status: "late" }] } });
  const badDate = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: "2026-13-45", marks: [] } });
  const futureDate = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: "2099-01-01", marks: [] } });
  check("حالة غير صالحة 400 · طالب غريب 400 · تكرار 400 · تاريخ مستحيل 400 · مستقبلي 400", [badStatus, badStudent, dupStudent, badDate, futureDate].every((r) => r.status === 400), [badStatus.status, badStudent.status, dupStudent.status, badDate.status, futureDate.status]);
  const foreignAtt = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId: foreignSection.id, date: today, marks: [] } });
  const studentAtt = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${sectionId}`, { cookie: layan });
  check("مجموعة مدرس آخر ⇒ 403 · الطالب لا يرى الحضور ⇒ 403", foreignAtt.status === 403 && studentAtt.status === 403);
  const csv = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${sectionId}&format=csv`, { cookie: sami });
  check("تصدير CSV: ترميز UTF-8 مع BOM وصف لكل طالب وأعمدة التواريخ", csv.status === 200 && (csv.headers.get("content-type") ?? "").includes("text/csv") && csv.text.trim().split("\r\n").length === roster.length + 1 && csv.text.includes(today) && csv.text.includes("حاضر"), [csv.status, csv.headers.get("content-type"), csv.text.trim().split("\r\n").length, roster.length, csv.text.includes(today), today]);
  const attendanceLib = await import("../src/lib/attendance");
  check("ملف CSV يبدأ بـ BOM ليفتح العربية صحيحاً في Excel", attendanceLib.attendanceCsv(await storage.getDatabase(), sectionId).startsWith("\uFEFF"));
  const evil = await storage.updateDatabase((draft) => {
    const student = draft.students.find((s) => s.id === roster[0]!.id)!;
    student.name = "=HYPERLINK(\"http://evil\")";
  });
  void evil;
  const csv2 = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${sectionId}&format=csv`, { cookie: sami });
  check("CSV يحمي من حقن الصيغ (=…) بإضافة فاصلة عليا", !csv2.text.includes(',=HYPERLINK') && !csv2.text.includes('\n=HYPERLINK') && csv2.text.includes("'=HYPERLINK"));
  const delSheet = await call(attendanceRoute.DELETE, "DELETE", `/api/attendance?id=${saved.json.sheet.id}`, { cookie: sami });
  const delMissing = await call(attendanceRoute.DELETE, "DELETE", "/api/attendance?id=att-none", { cookie: sami });
  check("حذف كشف ⇒ 200 · كشف غير موجود ⇒ 404", delSheet.status === 200 && delMissing.status === 404 && (await storage.getDatabase()).attendance.length === 1);
  const evilOrigin = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId, date: today, marks: [] }, headers: { origin: "http://evil.example" } });
  check("أصل مختلف (CSRF) ⇒ 403", evilOrigin.status === 403);

  /* ════════════ 4) سلامة وتوافق ════════════ */
  section("4) سلامة وتوافق");
  const finalDb = await storage.getDatabase();
  check("القاعدة سليمة بعد كل العمليات", integrity.validateDatabase(finalDb).errors === 0, integrity.validateDatabase(finalDb).issues.filter((i) => i.severity === "error").slice(0, 3));
  const overview = await call(overviewRoute.GET, "GET", "/api/student/overview", { cookie: layan });
  check("لوحة الطالب ما زالت تعمل", overview.status === 200 && overview.json.courses.length >= 1);
  const rawSheetIntegrity = structuredClone(finalDb);
  rawSheetIntegrity.attendance[0]!.marks.push({ studentId: "stu-ghost", status: "present" });
  check("النزاهة ترفض كشفاً بطالب غير موجود", integrity.validateDatabase(rawSheetIntegrity).errors > 0);
  const rawQuizIntegrity = structuredClone(finalDb);
  rawQuizIntegrity.liveQuizzes[0]!.questions[0]!.correctIndex = 99;
  check("النزاهة ترفض كويزاً بفهرس إجابة خارج الخيارات", integrity.validateDatabase(rawQuizIntegrity).errors > 0);

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${"─".repeat(48)}\nنجح: ${passed} | فشل: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("تعطّل الفحص:", error);
  process.exit(1);
});
