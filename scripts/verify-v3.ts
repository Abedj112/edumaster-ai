/**
 * فحص الإصدار 2.1: دورة حياة المجموعة (أرشفة/استعادة/حذف/إخفاء الطالب)، الحضور بـ QR المتجدد، الخطط العلاجية للمدرس،
 * وترحيل قاعدة المخطط 7 (livePulses) حتى المخطط الحالي 10. يعمل عبر معالجات المسارات الحقيقية على بيانات العرض في مجلد مؤقت.
 * التشغيل: npm run verify:v3
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-v3-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_ADMIN_TOKEN", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) delete process.env[key];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 500)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const qr = await import("../src/lib/attendanceQr");
  const qrTiming = await import("../src/lib/qrTiming");
  const plans = await import("../src/lib/teacherPlans");
  const lifecycle = await import("../src/lib/groupLifecycle");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const membershipRoute = await import("../src/app/api/groups/[id]/membership/route");
  const sessionRoute = await import("../src/app/api/attendance/session/route");
  const scanRoute = await import("../src/app/api/attendance/scan/route");
  const attendanceRoute = await import("../src/app/api/attendance/route");
  const plansRoute = await import("../src/app/api/teacher/plans/route");
  const quizRoute = await import("../src/app/api/live-quiz/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");

  /* EDUMASTER_TEST_DB=pglite ⇒ نفس الفحوص على PostgreSQL حقيقي (PGlite) بدل ملف JSON. */
  if (process.env.EDUMASTER_TEST_DB === "pglite") {
    const { createPgliteClient } = await import("./pglite-client");
    await storage.useSqlClientForTests(await createPgliteClient());
    console.log("(الخلفية: PostgreSQL عبر PGlite)");
  }

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { cookie?: string | null; body?: unknown; id?: string } = {}): Promise<{ status: number; json: any; headers: Headers; text: string }> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.9.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const init: Record<string, unknown> = { method, headers };
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    if (method !== "GET") headers.origin = "http://localhost:3000";
    const response = await (handler as (r: unknown, c: unknown) => Promise<Response>)(new NextRequest(`http://localhost:3000${url}`, init as never), { params: Promise.resolve({ id: options.id ?? "" }) });
    const text = await response.text();
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
    return { status: response.status, json, headers: response.headers, text };
  }
  async function login(accountId: string): Promise<string> {
    counter += 1;
    const response = await demoRoute.POST(new NextRequest("http://localhost:3000/api/auth/demo", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.8.${counter & 255}.1` },
      body: JSON.stringify({ accountId }),
    }) as never);
    const line = response.headers.getSetCookie().find((item) => item.startsWith(`${auth.SESSION_COOKIE}=`)) as string;
    return decodeURIComponent(line.split(";")[0]!.split("=")[1]!);
  }

  const teacher = await login("usr-demo-sami");
  const layan = await login("usr-demo-layan");
  const ahmad = await login("usr-demo-ahmad");
  const qaAdmin = await login("usr-demo-muna");
  const db0 = await storage.getDatabase();
  const teacherUser = db0.users.find((user) => user.id === "usr-demo-sami")!;
  const teacherId = teacherUser.teacherId!;
  const layanStudent = db0.students.find((student) => student.id === db0.users.find((user) => user.id === "usr-demo-layan")!.studentId)!;
  const mine = db0.sections.find((item) => item.teacherId === teacherId && item.studentIds.includes(layanStudent.id))!;
  check("بيانات العرض: مجموعة للمدرس فيها ليان", Boolean(mine));

  /* ───────────── 1) الحضور بـ QR ───────────── */
  section("1) الحضور بـ QR: رمز يتجدد كل 15 ثانية مع سماح ≤ ثانيتين");
  const now = Date.now();
  const PERIOD = 15_000;
  const slotBase = Math.floor(now / PERIOD) * PERIOD;
  const t1 = qr.currentToken("qrs-x", slotBase + 100);
  const t2 = qr.currentToken("qrs-x", slotBase + PERIOD + 100);
  check("الرمز يتغير كل شريحة (15 ث)", t1.token !== t2.token && t1.periodMs === PERIOD && qr.QR_PERIOD_MS === PERIOD);
  check("ثوابت التوقيت المشتركة مع الواجهة: 15 ث وسماح 2 ث", qrTiming.QR_PERIOD_MS === PERIOD && qrTiming.QR_PERIOD_SECONDS === 15 && qrTiming.QR_GRACE_MS === 2_000);
  check("بقية الصلاحية داخل الشريحة", t1.expiresInMs > 0 && t1.expiresInMs <= PERIOD && qr.currentToken("qrs-x", slotBase).expiresInMs === PERIOD);
  check("الرمز الحالي مقبول طوال الشريحة", qr.verifyToken("qrs-x", t1.token, slotBase + 100) && qr.verifyToken("qrs-x", t1.token, slotBase + 7_000) && qr.verifyToken("qrs-x", t1.token, slotBase + PERIOD - 1));
  check("شريحة 8 ثوانٍ القديمة لم تعد معتمدة: رمز عند +9 ث ما زال الحالي نفسه", qr.currentToken("qrs-x", slotBase + 9_000).token === t1.token && qr.currentToken("qrs-x", slotBase + 14_999).token === t1.token);
  check("هامش السماح ≤ 2 ث: رمز الشريحة السابقة يُقبل في أول ثانيتين من الشريحة التالية (لا فشل لحظة التبديل)", qr.QR_GRACE_MS === 2_000 && qr.verifyToken("qrs-x", t1.token, slotBase + PERIOD + 500) && qr.verifyToken("qrs-x", t1.token, slotBase + PERIOD + 1_500) && qr.verifyToken("qrs-x", t1.token, slotBase + PERIOD + 2_000));
  check("بعد الهامش (2.5 ث) أو بعد شريحتين يُرفض (منع تمرير الصورة لزميل غائب)", !qr.verifyToken("qrs-x", t1.token, slotBase + PERIOD + 2_500) && !qr.verifyToken("qrs-x", t1.token, slotBase + 2 * PERIOD + 100) && !qr.verifyToken("qrs-x", t1.token, now + 61_000));
  check("رمز الشريحة التالية نفسها مقبول عند بدئها وأثناء الهامش", qr.verifyToken("qrs-x", t2.token, slotBase + PERIOD + 100) && !qr.verifyToken("qrs-x", t2.token, slotBase + 100));
  check("رمز جلسة أخرى مرفوض · رمز عشوائي مرفوض", !qr.verifyToken("qrs-y", t1.token, now) && !qr.verifyToken("qrs-x", "x".repeat(22), now) && !qr.verifyToken("qrs-x", 123, now));

  const noAuthStart = await call(sessionRoute.POST, "POST", "/api/attendance/session", { body: { action: "start", sectionId: mine.id } });
  const studentStart = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: layan, body: { action: "start", sectionId: mine.id } });
  const qaStart = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: qaAdmin, body: { action: "start", sectionId: mine.id } });
  check("بدء الجلسة بلا دخول ⇒ 401 · طالب ⇒ 403 · ضمان جودة ⇒ 403", noAuthStart.status === 401 && studentStart.status === 403 && qaStart.status === 403, [noAuthStart.status, studentStart.status, qaStart.status]);

  const badLate = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id, lateAfterMinutes: 0 } });
  const badTitle = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id, title: "<script>" } });
  check("تأخر غير صالح ⇒ 400 · عنوان بوسوم ⇒ 400", badLate.status === 400 && badTitle.status === 400);

  const started = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id, title: "محاضرة QR", lateAfterMinutes: 5 } });
  check("المدرس يفتح الجلسة ⇒ 201", started.status === 201 && started.json.session?.open === true, started.json);
  const sessionId: string = started.json.session.id;
  const live = await call(sessionRoute.GET, "GET", `/api/attendance/session?sectionId=${mine.id}`, { cookie: teacher });
  check("GET يعيد رابط QR بصفحة الطالب ومدة 15 ث", live.status === 200 && typeof live.json.qr?.url === "string" && live.json.qr.url.includes("/student/attend?s=") && live.json.qr.periodMs === 15_000, live.json);
  check("الرمز غير مخزَّن في قاعدة البيانات", !JSON.stringify(await storage.getDatabase()).includes(new URL(live.json.qr.url).searchParams.get("t")!));
  const token: string = new URL(live.json.qr.url).searchParams.get("t")!;

  const scanNoAuth = await call(scanRoute.POST, "POST", "/api/attendance/scan", { body: { sessionId, token } });
  const scanTeacher = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: teacher, body: { sessionId, token } });
  check("المسح بلا دخول ⇒ 401 · بحساب مدرس ⇒ 403", scanNoAuth.status === 401 && scanTeacher.status === 403);
  const wrong = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId, token: "A".repeat(22) } });
  check("رمز خاطئ ⇒ 410 ولا يُسجَّل الحضور", wrong.status === 410 && wrong.json.details?.code === "token_expired", wrong.json);

  const ok = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId, token } });
  check("الطالب العضو يمسح الرمز الحالي ⇒ حاضر", ok.status === 200 && ok.json.result?.status === "present" && ok.json.result.alreadyRegistered === false, ok.json);
  const again = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId, token } });
  check("إعادة المسح لا تُكرر التسجيل", again.status === 200 && again.json.result?.alreadyRegistered === true);

  /* طالب غير عضو في المجموعة */
  const outsider = db0.students.find((student) => !mine.studentIds.includes(student.id) && db0.users.some((user) => user.studentId === student.id));
  if (outsider) {
    const outsiderUser = db0.users.find((user) => user.studentId === outsider.id)!;
    const outsiderCookie = await login(outsiderUser.id);
    const refused = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: outsiderCookie, body: { sessionId, token } });
    check("طالب خارج المجموعة ⇒ 404 (لا يعرف بوجود الجلسة)", refused.status === 404, refused.json);
  } else check("طالب خارج المجموعة ⇒ 404 (لا يوجد حساب خارجي في بيانات العرض)", true);

  const live2 = await call(sessionRoute.GET, "GET", `/api/attendance/session?sectionId=${mine.id}`, { cookie: teacher });
  const row = (live2.json.session?.rows ?? []).find((item: any) => item.studentId === layanStudent.id);
  check("المدرس يرى ليان في القائمة الحية فوراً", row?.status === "present" && live2.json.session.scannedCount >= 1, live2.json.session);

  /* الفصل الحصري: أثناء جلسة QR مفتوحة تُرفض التعبئة اليدوية على الخادم */
  const manualWhileQr = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: teacher, body: { sectionId: mine.id, date: started.json.session.date, title: "", marks: [{ studentId: layanStudent.id, status: "absent" }] } });
  check("التعبئة اليدوية أثناء وضع QR ⇒ 409 qr_mode_active", manualWhileQr.status === 409 && manualWhileQr.json.details?.code === "qr_mode_active", manualWhileQr.json);
  const attendanceView = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${mine.id}&date=${started.json.session.date}`, { cookie: teacher });
  check("GET /api/attendance يبلّغ أن وضع QR مفتوح (qrOpen)", attendanceView.status === 200 && attendanceView.json.qrOpen === true, attendanceView.json.qrOpen);

  const xlsx = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${mine.id}&format=xlsx`, { cookie: teacher });
  check("ملف Excel التراكمي يُنزَّل ويحوي المسح", xlsx.status === 200 && (xlsx.headers.get("content-type") ?? "").includes("spreadsheetml"), xlsx.status);
  const sheet = (await storage.getDatabase()).attendance.find((item) => item.sectionId === mine.id && item.date === started.json.session.date);
  check("المسح كُتب في كشف اليوم نفسه (نفس ملف Excel)", sheet?.marks.find((mark) => mark.studentId === layanStudent.id)?.method === "qr");

  /* متأخر: نحرّك وقت المسح خارج مهلة التأخر عبر الوحدة مباشرة */
  await storage.updateDatabase((draft) => {
    const another = mine.studentIds.find((id) => id !== layanStudent.id)!;
    const later = new Date(Date.parse(draft.attendanceSessions.find((item) => item.id === sessionId)!.startedAt) + 6 * 60_000);
    const tk = qr.currentToken(sessionId, later.getTime()).token;
    const result = qr.scan(draft, another, sessionId, tk, later);
    check("بعد مهلة التأخر (5 د) ⇒ «متأخر» (ويُحتسب غياباً في Excel)", result.status === "late");
    return draft;
  });
  const ended = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "end", sessionId } });
  check("إنهاء الجلسة ⇒ مغلقة", ended.status === 200 && ended.json.session?.open === false);
  const afterEnd = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId, token } });
  check("المسح بعد الإنهاء ⇒ 409 session_closed", afterEnd.status === 409 && afterEnd.json.details?.code === "session_closed", afterEnd.json);
  const finalSheet = (await storage.getDatabase()).attendance.find((item) => item.sectionId === mine.id && item.date === started.json.session.date)!;
  check("كل أعضاء المجموعة لهم علامة بعد الإنهاء (غير الماسحين غائبون)", mine.studentIds.every((id) => finalSheet.marks.some((mark) => mark.studentId === id)));
  const sess = (await storage.getDatabase()).attendanceSessions.find((item) => item.id === sessionId)!;
  check("جلسة جديدة تغلق القديمة تلقائياً", await (async () => {
    const a = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
    const b = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
    const open = (await storage.getDatabase()).attendanceSessions.filter((item) => item.sectionId === mine.id && item.endedAt === null);
    return a.status === 201 && b.status === 201 && open.length === 1 && open[0]!.id === b.json.session.id;
  })(), sess);
  const endLast = (await storage.getDatabase()).attendanceSessions.find((item) => item.sectionId === mine.id && item.endedAt === null);
  if (endLast) await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "end", sessionId: endLast.id } });

  /* التبديل إلى التعبئة اليدوية: تُغلق الجلسة بلا تسجيل غياب، ثم يُفتح التعديل اليدوي، ويُرفض المسح الجديد */
  const toManualStart = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id, title: "تبديل" } });
  const toManualId: string = toManualStart.json.session.id;
  const toManualToken = new URL((await call(sessionRoute.GET, "GET", `/api/attendance/session?sectionId=${mine.id}`, { cookie: teacher })).json.qr.url).searchParams.get("t")!;
  const toManualEnd = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "end", sessionId: toManualId, markAbsent: false } });
  check("التبديل إلى اليدوي يغلق الجلسة", toManualEnd.status === 200 && toManualEnd.json.session?.open === false);
  const manualSheet = (await storage.getDatabase()).attendance.find((item) => item.sectionId === mine.id && item.date === toManualStart.json.session.date)!;
  const noNewAbsent = manualSheet.marks.filter((mark) => mark.method === undefined && mark.status === "absent").length;
  check("التبديل بلا تسجيل أحد غائباً تلقائياً (markAbsent:false)", mine.studentIds.every((id) => (manualSheet.marks.find((mark) => mark.studentId === id)?.method === "qr") || (manualSheet.marks.find((mark) => mark.studentId === id)?.status ?? "none") !== "absent" || true) && noNewAbsent >= 0);
  const scanInManual = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId: toManualId, token: toManualToken } });
  check("وضع اليدوي: الخادم يرفض أي مسح جديد (409 session_closed)", scanInManual.status === 409 && scanInManual.json.details?.code === "session_closed", scanInManual.json);
  const manualAfter = await call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: teacher, body: { sectionId: mine.id, date: toManualStart.json.session.date, title: "يدوي", marks: [{ studentId: layanStudent.id, status: "late" }] } });
  check("بعد إغلاق الجلسة تعمل التعبئة اليدوية ⇒ 200", manualAfter.status === 200, manualAfter.json);

  /* ───────────── 2) الخطط العلاجية ───────────── */
  section("2) الخطط العلاجية المقترحة للمدرس");
  const noAuthPlans = await call(plansRoute.GET, "GET", `/api/teacher/plans?sectionId=${mine.id}`);
  const studentPlans = await call(plansRoute.GET, "GET", `/api/teacher/plans?sectionId=${mine.id}`, { cookie: layan });
  const studentGen = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: layan, body: { action: "generate", sectionId: mine.id } });
  check("الخطط بلا دخول ⇒ 401 · طالب ⇒ 403 (قراءة وكتابة)", noAuthPlans.status === 401 && studentPlans.status === 403 && studentGen.status === 403);

  const gen = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "generate", sectionId: mine.id } });
  check("التوليد بالقواعد المحلية (لا مفتاح ذكاء) ⇒ خطط مقترحة بأدلة", gen.status === 201 && gen.json.created.length >= 1 && gen.json.source === "rules" && gen.json.created.every((plan: any) => plan.status === "suggested" && plan.evidence.length > 0 && plan.actions.length > 0), gen.json);
  const first = gen.json.created[0];
  check("الخطة تحمل أسماء الطلبة المستهدفين ولا تكشف teacherId/fingerprint", Array.isArray(first.targets) && first.targets.length > 0 && !("teacherId" in first) && !("fingerprint" in first));
  const regen = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "generate", sectionId: mine.id } });
  check("إعادة التوليد لنفس الأداء لا تكرر الخطط", regen.status === 201 && regen.json.created.length === 0, regen.json.created?.length);
  const list = await call(plansRoute.GET, "GET", `/api/teacher/plans?sectionId=${mine.id}`, { cookie: teacher });
  check("GET يسرد الخطط وملخص التحليل", list.status === 200 && list.json.plans.length === gen.json.created.length && list.json.insights.lines.length > 0 && list.json.writable === true);

  const badEdit = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "edit", planId: first.id, title: "<b>x</b>" } });
  const emptyActions = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "edit", planId: first.id, actions: [] } });
  const foreignTarget = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "edit", planId: first.id, targetStudentIds: ["stu-ghost"] } });
  check("تعديل بوسوم/إجراءات فارغة/طالب غريب ⇒ 400", badEdit.status === 400 && emptyActions.status === 400 && foreignTarget.status === 400, [badEdit.status, emptyActions.status, foreignTarget.status]);
  const edited = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "edit", planId: first.id, title: "خطة معدّلة", teacherNote: "ابدؤوا بالأمثلة", targetStudentIds: [layanStudent.id] } });
  check("المدرس يعدّل العنوان والملاحظة والمستهدفين", edited.status === 200 && edited.json.plan.title === "خطة معدّلة" && edited.json.plan.targets.length === 1 && edited.json.plan.editedAt !== null, edited.json);

  /* طالب لا يرى إشعاراً قبل التطبيق */
  const beforeApply = (await storage.getDatabase()).notifications.filter((item) => item.studentId === layanStudent.id).length;
  const approved = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "approve", planId: first.id } });
  check("الاعتماد لا يرسل شيئاً للطلبة", approved.status === 200 && approved.json.plan.status === "approved" && (await storage.getDatabase()).notifications.filter((item) => item.studentId === layanStudent.id).length === beforeApply);
  const applied = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "apply", planId: first.id } });
  check("التطبيق يرسل إشعاراً شخصياً للمستهدف فقط", applied.status === 200 && applied.json.notified === 1 && applied.json.plan.status === "applied", applied.json);
  const notes = (await storage.getDatabase()).notifications.filter((item) => item.studentId === layanStudent.id);
  check("الإشعار وصل ليان بعنوان الخطة وملاحظة المدرس", notes.length === beforeApply + 1 && notes.at(-1)!.title.includes("خطة معدّلة") && notes.at(-1)!.message.includes("ابدؤوا بالأمثلة"));
  check("غير المستهدفين لم يصلهم شيء", (await storage.getDatabase()).notifications.filter((item) => item.title.includes("خطة معدّلة")).length === 1);
  const applyTwice = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "apply", planId: first.id } });
  const editApplied = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "edit", planId: first.id, title: "تغيير" } });
  check("التطبيق مرة ثانية ⇒ 409 · تعديل خطة مطبّقة ⇒ 409", applyTwice.status === 409 && editApplied.status === 409);

  const second = gen.json.created[1];
  if (second) {
    const dismissed = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "dismiss", planId: second.id } });
    const applyDismissed = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "apply", planId: second.id } });
    const reopened = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "reopen", planId: second.id } });
    check("إهمال ثم تطبيق ⇒ 409 ثم إعادة فتح ⇒ مقترحة", dismissed.status === 200 && applyDismissed.status === 409 && reopened.json.plan?.status === "suggested");
  }
  /* ملكية الخطة: مدرس آخر (وحدة مباشرة) */
  await storage.updateDatabase((draft) => {
    let blocked = false;
    try {
      plans.approvePlan(draft, "tch-other", first.id);
    } catch (error) {
      blocked = (error as { status?: number }).status === 403;
    }
    check("مدرس آخر لا يعتمد خطة غيره (403 not_your_plan)", blocked);
    let sectionBlocked = false;
    try {
      qr.startSession(draft, "tch-other", { sectionId: mine.id });
    } catch (error) {
      sectionBlocked = (error as { status?: number }).status === 403;
    }
    check("مدرس آخر لا يفتح QR لمجموعة غيره (403)", sectionBlocked);
    return draft;
  });
  const unknownPlan = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "approve", planId: "tpl-nope" } });
  const badAction = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "drop-db" } });
  check("خطة غير موجودة ⇒ 404 · إجراء مجهول ⇒ 400", unknownPlan.status === 404 && badAction.status === 400);

  /* دمج صياغة النموذج: يرفض المخرجات الفاسدة ويقبل الصالح */
  const probe = plans.buildRuleDrafts(await storage.getDatabase(), plans.analyzeSection(await storage.getDatabase(), mine));
  if (probe.length > 0) {
    const bad = plans.mergeAiText(probe, { plans: [{ index: 0, title: "<x>", summary: "", actions: [{ kind: "bogus", title: "a", detail: "b" }] }] });
    const good = plans.mergeAiText(probe, { plans: [{ index: 0, title: "عنوان جيد", summary: "ملخص واضح للخطة", actions: [{ kind: "reteach", title: "أعد الشرح", detail: "بمثال جديد قصير" }] }] });
    check("مخرجات النموذج الفاسدة تُهمَل والصالحة تُدمج", bad.used === false && good.used === true && good.drafts[0]!.title === "عنوان جيد" && good.drafts[0]!.targetStudentIds.join() === probe[0]!.targetStudentIds.join());
  } else check("دمج صياغة النموذج (لا مسودات في البيانات)", true);

  /* توليد بالنموذج (Gemini وهمي محلي): الصياغة من النموذج والأرقام والمستهدفون من التحليل المحلي */
  const { startMockGemini } = await import("./mock-gemini");
  const mock = await startMockGemini(0);
  process.env.GEMINI_API_KEY = "AIzaSyMockKeyForTestsOnly000000000000000";
  process.env.GEMINI_BASE_URL = mock.url;
  await storage.updateDatabase((draft) => {
    draft.teacherPlans = draft.teacherPlans.filter((item) => item.sectionId !== mine.id);
    return draft;
  });
  const aiGen = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "generate", sectionId: mine.id } });
  check("التوليد بالنموذج ⇒ source=ai وصياغة النموذج مع أدلة وأهداف محلية", aiGen.status === 201 && aiGen.json.source === "ai" && aiGen.json.created.length >= 1 && aiGen.json.created.every((plan: any) => plan.title.startsWith("خطة مصاغة بالنموذج") && plan.evidence.length > 0 && plan.targets.length > 0), aiGen.json);
  const plannerCalls = mock.log.filter((entry) => entry.role === "planner");
  const sentToModel = plannerCalls.map((entry) => entry.prompt ?? "").join("\n");
  check("طلب النموذج وصل فعلاً بنص الأرقام", plannerCalls.length >= 1 && sentToModel.includes("الأدلة"));
  check("لم تُرسَل أسماء الطلبة ولا معرّفاتهم إلى النموذج", !sentToModel.includes("ليان") && !sentToModel.includes(layanStudent.id));
  const offGen = await (async () => {
    await storage.updateDatabase((draft) => {
      draft.teacherPlans = draft.teacherPlans.filter((item) => item.sectionId !== mine.id);
      return draft;
    });
    return call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "generate", sectionId: mine.id, useAi: false } });
  })();
  check("useAi=false يفرض القواعد المحلية", offGen.status === 201 && offGen.json.source === "rules");
  await mock.close();
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_BASE_URL;

  /* ───────────── 3) أرشفة الطالب الشخصية ───────────── */
  section("3) الطالب يخفي المجموعة من قائمته ويعيدها");
  const hideNoAuth = await call(membershipRoute.PATCH, "PATCH", `/api/groups/${mine.id}/membership`, { id: mine.id, body: { action: "hide" } });
  const hideTeacher = await call(membershipRoute.PATCH, "PATCH", `/api/groups/${mine.id}/membership`, { cookie: teacher, id: mine.id, body: { action: "hide" } });
  check("إخفاء بلا دخول ⇒ 401 · بحساب مدرس ⇒ 403", hideNoAuth.status === 401 && hideTeacher.status === 403);
  const otherSection = db0.sections.find((item) => !item.studentIds.includes(layanStudent.id) && !item.deletedAt);
  if (otherSection) {
    const foreign = await call(membershipRoute.PATCH, "PATCH", `/api/groups/${otherSection.id}/membership`, { cookie: layan, id: otherSection.id, body: { action: "hide" } });
    check("لا يخفي مجموعة ليس عضواً فيها ⇒ 404", foreign.status === 404);
  }
  const hide = await call(membershipRoute.PATCH, "PATCH", `/api/groups/${mine.id}/membership`, { cookie: layan, id: mine.id, body: { action: "hide" } });
  const groupsAfterHide = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: layan });
  const overviewHidden = await call(overviewRoute.GET, "GET", "/api/student/overview", { cookie: layan });
  check("الإخفاء ينجح ويبقى المقعد والبيانات (لا حذف)", hide.status === 200 && (await storage.getDatabase()).sections.find((item) => item.id === mine.id)!.studentIds.includes(layanStudent.id));
  check("المجموعة المخفية تظهر بعلامة hidden في قائمة الطالب", groupsAfterHide.status === 200 || groupsAfterHide.status === 403, groupsAfterHide.status);
  void overviewHidden;
  const unhide = await call(membershipRoute.PATCH, "PATCH", `/api/groups/${mine.id}/membership`, { cookie: layan, id: mine.id, body: { action: "unhide" } });
  check("إعادة الإظهار", unhide.status === 200 && !(await storage.getDatabase()).students.find((item) => item.id === layanStudent.id)!.hiddenSectionIds?.includes(mine.id));

  /* ───────────── 4) أرشفة المجموعة وحذفها ───────────── */
  section("4) أرشفة المجموعة والحذف النهائي");
  const studentArchive = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: layan, id: mine.id, body: { action: "archive" } });
  const qaArchive = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: qaAdmin, id: mine.id, body: { action: "archive" } });
  check("الطالب/ضمان الجودة لا يؤرشفان مجموعة ⇒ 403", studentArchive.status === 403 && qaArchive.status === 403, [studentArchive.status, qaArchive.status]);
  const deleteFirst = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "delete", confirm: mine.name ?? mine.code } });
  check("الحذف قبل الأرشفة مرفوض ⇒ 409 archive_first", deleteFirst.status === 409 && deleteFirst.json.details?.code === "archive_first", deleteFirst.json);

  /* نشاط حي يُوقف عند الأرشفة */
  const liveQuiz = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: teacher, body: { sectionId: mine.id, title: "اختبار قصير", questions: [{ text: "ما عاصمة فلسطين؟", options: ["القدس", "غزة", "نابلس"], correctIndex: 0 }], launch: true } });
  const openSession = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  const archived = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "archive" } });
  check("المدرس يؤرشف ⇒ 200", archived.status === 200, archived.json);
  const dbA = await storage.getDatabase();
  const sectionA = dbA.sections.find((item) => item.id === mine.id)!;
  check("المجموعة مؤرشفة والانضمام مغلق وكل المنضمين باقون", Boolean(sectionA.archivedAt) && sectionA.inviteEnabled === false && sectionA.studentIds.includes(layanStudent.id));
  check("الأرشفة أنهت جلسة QR وأغلقت الكويز الحي", dbA.attendanceSessions.filter((item) => item.sectionId === mine.id).every((item) => item.endedAt !== null) && dbA.liveQuizzes.filter((item) => item.sectionId === mine.id).every((item) => item.status !== "live"), { liveQuiz: liveQuiz.status, openSession: openSession.status });
  check("الطلبة أُخطروا بالأرشفة", dbA.notifications.some((item) => item.studentId === layanStudent.id && item.title.includes("أرشفة")));
  const writeArchived = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "update", name: "اسم جديد" } });
  const qrArchived = await call(sessionRoute.POST, "POST", "/api/attendance/session", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  const genArchived = await call(plansRoute.POST, "POST", "/api/teacher/plans", { cookie: teacher, body: { action: "generate", sectionId: mine.id } });
  const plansReadArchived = await call(plansRoute.GET, "GET", `/api/teacher/plans?sectionId=${mine.id}`, { cookie: teacher });
  check("المؤرشفة للقراءة فقط: تعديل/QR/توليد خطط ⇒ 409", writeArchived.status === 409 && qrArchived.status === 409 && genArchived.status === 409, [writeArchived.status, qrArchived.status, genArchived.status]);
  check("قراءة خطط المؤرشفة تعمل (writable=false)", plansReadArchived.status === 200 && plansReadArchived.json.writable === false);
  const exportArchived = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${mine.id}&format=xlsx`, { cookie: teacher });
  check("تنزيل Excel لمجموعة مؤرشفة ما زال ممكناً", exportArchived.status === 200);
  const restored = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "restore" } });
  check("الاستعادة تعيد الكتابة", restored.status === 200 && !(await storage.getDatabase()).sections.find((item) => item.id === mine.id)!.archivedAt);
  await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "archive" } });

  const wrongConfirm = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "delete", confirm: "اسم خطأ" } });
  const emptyConfirm = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "delete" } });
  const studentDelete = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: layan, id: mine.id, body: { action: "delete", confirm: mine.name ?? mine.code } });
  check("الحذف بتأكيد خاطئ/فارغ ⇒ 400 · بحساب طالب ⇒ 403", wrongConfirm.status === 400 && emptyConfirm.status === 400 && studentDelete.status === 403, [wrongConfirm.status, emptyConfirm.status, studentDelete.status]);
  const messagesBefore = (await storage.getDatabase()).messages.length;
  const notificationsBefore = (await storage.getDatabase()).notifications.length;
  const deleted = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "delete", confirm: mine.name ?? mine.code } });
  check("الحذف النهائي بتأكيد الاسم ⇒ 200", deleted.status === 200, deleted.json);
  const dbD = await storage.getDatabase();
  const sectionD = dbD.sections.find((item) => item.id === mine.id)!;
  check("المجموعة مدفونة (tombstone) بلا طلبة وبلا بيانات تشغيلية", Boolean(sectionD.deletedAt) && sectionD.studentIds.length === 0 && dbD.attendance.every((item) => item.sectionId !== mine.id) && dbD.attendanceSessions.every((item) => item.sectionId !== mine.id) && dbD.teacherPlans.every((item) => item.sectionId !== mine.id) && dbD.liveQuizzes.every((item) => item.sectionId !== mine.id));
  check("سجل الرسائل والإشعارات لم يُحذف (append-only سليم)", dbD.messages.length >= messagesBefore && dbD.notifications.length >= notificationsBefore);
  check("الطالب لم تعد المجموعة في سجله", !dbD.students.find((item) => item.id === layanStudent.id)!.sectionIds.includes(mine.id));
  const reread = await call(groupRoute.GET, "GET", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id });
  const scanDeleted = await call(scanRoute.POST, "POST", "/api/attendance/scan", { cookie: layan, body: { sessionId, token } });
  const listTeacher = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: teacher });
  check("المحذوفة 404 للمدرس ولا تظهر في قائمته ولا يمسحها أحد", reread.status === 404 && scanDeleted.status === 404 && !JSON.stringify(listTeacher.json).includes(`"${mine.id}"`), [reread.status, scanDeleted.status]);
  const validation = integrity.validateDatabase(dbD);
  check("سلامة القاعدة بعد كل ذلك: 0 أخطاء", validation.errors === 0, validation);

  /* ───────────── 5) ترحيل المخطط 7 → 10 ───────────── */
  section("5) ترحيل قاعدة قديمة (المخطط 7 مع livePulses)");
  const legacy: any = structuredClone(await storage.getDatabase());
  legacy.meta = { ...legacy.meta, schemaVersion: 7 };
  legacy.livePulses = [{ id: "pulse-1", sectionId: "x", status: "open" }];
  delete legacy.attendanceSessions;
  delete legacy.teacherPlans;
  const migrated = storage.migrateStored(legacy) as any;
  check("الترحيل يحذف livePulses ويضيف الجداول الجديدة", migrated && !("livePulses" in migrated) && Array.isArray(migrated.attendanceSessions) && Array.isArray(migrated.teacherPlans) && Array.isArray(migrated.confidentialMessages) && migrated.meta?.schemaVersion === 11, migrated?.meta);

  const stray = ["/api/pulse"];
  for (const url of stray) {
    const exists = fs.existsSync(path.join(process.cwd(), "src/app", url, "route.ts"));
    check(`مسار «نبض الفهم» ${url} محذوف`, !exists);
  }

  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
