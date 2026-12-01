/**
 * فحص ميزات الإصدارين 1.3.0 و1.4.0: بيانات المساق، صورة البروفايل، الأسئلة المجهولة (للمدرس وحده)، Excel التراكمي وإشعار الغياب،
 * الرسائل والإشعارات، حارس الكويز، السجل الدائم غير القابل للحذف (ختم + إلحاق فقط)، البث اللحظي SSE، ورسائل الطالب للمدرس. يستدعي معالجات الـ API مباشرة. التشغيل: npm run verify:features
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-features-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-features-secret-0123456789abcdef";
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
  bytes: Buffer;
  headers: Headers;
  cookie: string | null;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const ExcelJS = (await import("exceljs")).default;
  type XRow = import("exceljs").Row;

  const demoRoute = await import("../src/app/api/auth/demo/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");
  const profileRoute = await import("../src/app/api/profile/route");
  const avatarRoute = await import("../src/app/api/profile/avatar/[userId]/route");
  const anonRoute = await import("../src/app/api/anon-questions/route");
  const anonItemRoute = await import("../src/app/api/anon-questions/[id]/route");
  const attendanceRoute = await import("../src/app/api/attendance/route");
  const messagesRoute = await import("../src/app/api/messages/route");
  const replyRoute = await import("../src/app/api/messages/reply/route");
  const notificationsRoute = await import("../src/app/api/notifications/route");
  const quizRoute = await import("../src/app/api/live-quiz/route");
  const quizItemRoute = await import("../src/app/api/live-quiz/[id]/route");
  const answerRoute = await import("../src/app/api/live-quiz/[id]/answer/route");
  const violationRoute = await import("../src/app/api/live-quiz/[id]/violation/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { body?: unknown; cookie?: string | null; context?: unknown } = {}): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.2.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const request = new NextRequest(`http://localhost:3000${url}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
    const response = await (handler as (r: unknown, c?: unknown) => Promise<Response>)(request, options.context);
    const bytes = Buffer.from(await response.arrayBuffer());
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(bytes.toString("utf8")) as Record<string, any>;
    } catch {
      parsed = {};
    }
    const setCookie = response.headers.getSetCookie().find((line) => line.startsWith(`${auth.SESSION_COOKIE}=`));
    return { status: response.status, json: parsed, bytes, headers: response.headers, cookie: setCookie ? decodeURIComponent(setCookie.split(";")[0]!.split("=")[1] ?? "") : null };
  }
  const ctx = (id: string): unknown => ({ params: Promise.resolve({ id }) });
  const ctxUser = (userId: string): unknown => ({ params: Promise.resolve({ userId }) });
  async function demo(accountId: string): Promise<string> {
    return (await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId } })).cookie as string;
  }

  const sami = await demo("usr-demo-sami");
  const muna = await demo("usr-demo-muna");
  const layan = await demo("usr-demo-layan");
  const sara = await demo("usr-demo-sara");
  const ahmad = await demo("usr-demo-ahmad");

  const groups = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: sami });
  const g = groups.json.groups[0] as { id: string };
  const dbStart = await storage.getDatabase();
  const section0 = dbStart.sections.find((s) => s.id === g.id)!;
  const layanStudent = dbStart.users.find((u) => u.id === "usr-demo-layan")!.studentId!;
  const saraStudent = dbStart.users.find((u) => u.id === "usr-demo-sara")!.studentId!;

  /* ═════ 1) المساق: اسم ورقم ═════ */
  section("1) اسم المساق ورقمه يدوياً");
  const course = dbStart.courses.find((c) => c.id === section0.courseId)!;
  const created = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseId: course.id, name: "شعبة الفحص", courseName: "هياكل بيانات متقدمة", courseCode: "cs 3301" } });
  check("إنشاء مجموعة باسم ورقم مساق يدويَّين ⇒ 201", created.status === 201, created.json);
  const newGroup = created.json.group as { id: string; courseName: string; courseCode: string; inviteCode: string } | undefined;
  check("تُحفظ وتُعاد مُنظَّفة (الرقم بحروف كبيرة وكود الانضمام يبدأ به)", newGroup?.courseName === "هياكل بيانات متقدمة" && newGroup?.courseCode === "CS 3301" && /^CS3301-/.test(newGroup?.inviteCode ?? ""), newGroup);
  const noName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseId: course.id, name: "x", courseCode: "CS1" } });
  check("غياب اسم المساق ⇒ 400 (رقم المساق يُولَّد تلقائياً فغيابه مقبول، ويُفحص في verify:navigation)", noName.status === 400, noName.status);
  const detail = await call(groupRoute.GET, "GET", `/api/groups/${newGroup!.id}`, { cookie: sami, context: ctx(newGroup!.id) });
  check("تفاصيل المجموعة للمدرس تعرض اسم ورقم المساق", detail.json.group.courseName === "هياكل بيانات متقدمة" && /^CS/.test(detail.json.group.courseCode));
  await storage.updateDatabase((draft) => {
    const s = draft.sections.find((x) => x.id === newGroup!.id)!;
    const student = draft.students.find((x) => x.id === layanStudent)!;
    s.studentIds.push(student.id);
    student.sectionIds.push(s.id);
  });
  const studentGroups = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: layan });
  check("الطالب يرى اسم ورقم المساق في مجموعته", studentGroups.json.groups.some((x: { id: string; courseName: string }) => x.id === newGroup!.id && x.courseName === "هياكل بيانات متقدمة"));
  await storage.updateDatabase((draft) => {
    const s = draft.sections.find((x) => x.id === newGroup!.id)!;
    s.studentIds = s.studentIds.filter((id) => id !== layanStudent);
    const student = draft.students.find((x) => x.id === layanStudent)!;
    student.sectionIds = student.sectionIds.filter((id) => id !== s.id);
  });

  /* ═════ 2) الملف الشخصي والصورة ═════ */
  section("2) الملف الشخصي وصورة البروفايل");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
  const pngUrl = `data:image/png;base64,${png.toString("base64")}`;
  const prof = await call(profileRoute.GET, "GET", "/api/profile", { cookie: layan });
  check("GET /api/profile يعيد البيانات الأساسية بلا صورة", prof.status === 200 && Boolean(prof.json.profile.displayName) && prof.json.profile.avatarUrl === null, prof.json);
  const setAvatar = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: pngUrl } });
  check("رفع صورة صالحة ⇒ 200 مع رابط للصورة", setAvatar.status === 200, setAvatar.json);
  const badSvg = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" } });
  const fake = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: `data:image/png;base64,${Buffer.from("this is not an image at all").toString("base64")}` } });
  const huge = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: `data:image/png;base64,${"A".repeat(130_000)}` } });
  const ext = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: "https://evil.example/a.png" } });
  check("SVG 400 · بايتات مزيفة 400 · حجم كبير 413 · رابط خارجي 400", badSvg.status === 400 && fake.status === 400 && huge.status === 413 && ext.status === 400, [badSvg.status, fake.status, huge.status, ext.status]);
  const me = await call(profileRoute.GET, "GET", "/api/profile", { cookie: layan });
  const avatarUrl = me.json.profile.avatarUrl as string;
  check("الملف الشخصي يعرض رابط الصورة بعد الرفع", typeof avatarUrl === "string" && avatarUrl.includes("/api/profile/avatar/usr-demo-layan"), avatarUrl);
  const bytesOwn = await call(avatarRoute.GET, "GET", "/api/profile/avatar/usr-demo-layan", { cookie: layan, context: ctxUser("usr-demo-layan") });
  check("صاحب الصورة يقرؤها بنوعها الصحيح ومع nosniff", bytesOwn.status === 200 && bytesOwn.headers.get("content-type") === "image/png" && bytesOwn.headers.get("x-content-type-options") === "nosniff" && bytesOwn.bytes.equals(png));
  const bytesTeacher = await call(avatarRoute.GET, "GET", "/api/profile/avatar/usr-demo-layan", { cookie: sami, context: ctxUser("usr-demo-layan") });
  const bytesQa = await call(avatarRoute.GET, "GET", "/api/profile/avatar/usr-demo-layan", { cookie: muna, context: ctxUser("usr-demo-layan") });
  const bytesPeerOther = await call(avatarRoute.GET, "GET", "/api/profile/avatar/usr-demo-layan", { cookie: ahmad, context: ctxUser("usr-demo-layan") });
  const bytesAnon = await call(avatarRoute.GET, "GET", "/api/profile/avatar/usr-demo-layan", { context: ctxUser("usr-demo-layan") });
  check("مدرس طالبها يراها · ضمان الجودة يراها · طالب من مجموعة أخرى 403/404 · بلا تسجيل 401", bytesTeacher.status === 200 && bytesQa.status === 200 && [403, 404].includes(bytesPeerOther.status) && bytesAnon.status === 401, [bytesTeacher.status, bytesQa.status, bytesPeerOther.status, bytesAnon.status]);
  const members = await call(groupRoute.GET, "GET", `/api/groups/${g.id}`, { cookie: sami, context: ctx(g.id) });
  check("صورة الطالب تظهر لمدرسه في قائمة الأعضاء", members.json.members.some((m: { id: string; avatarUrl: string | null }) => m.id === layanStudent && Boolean(m.avatarUrl)));
  const sessionPayload = await call(profileRoute.GET, "GET", "/api/profile", { cookie: layan });
  check("الصورة لا تُضمَّن في الجلسة (رابط فقط)", !JSON.stringify(sessionPayload.json).includes("base64"));
  const removeAvatar = await call(profileRoute.PATCH, "PATCH", "/api/profile", { cookie: layan, body: { avatar: null } });
  check("إزالة الصورة ⇒ 200 وتعود بلا رابط", removeAvatar.status === 200 && (await call(profileRoute.GET, "GET", "/api/profile", { cookie: layan })).json.profile.avatarUrl === null);

  /* ═════ 3) الأسئلة المجهولة ═════ */
  section("3) الأسئلة المجهولة");
  const ask = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: layan, body: { sectionId: g.id, text: "هل يمكن إعادة شرح الطابور الدائري؟" } });
  check("الطالب يرسل سؤالاً مجهولاً ⇒ 201", ask.status === 201, ask.json);
  const tList = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami });
  check("يظهر فوراً عند المدرس مع عدّاد الجديد", tList.status === 200 && tList.json.questions.length === 1 && tList.json.newCount === 1 && tList.json.questions[0].text.includes("الطابور"));
  const dbAfterAsk = await storage.getDatabase();
  const stored = JSON.stringify(dbAfterAsk.anonQuestions);
  check("لا أثر لهوية الكاتب في التخزين ولا في ما يراه المدرس", !stored.includes(layanStudent) && !stored.includes("layan") && !stored.includes("usr-demo") && !/studentId|authorId|userId/.test(stored) && !/studentId|authorId|userId/.test(JSON.stringify(tList.json)), stored);
  const peerFeed = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sara });
  const ownFeed = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: layan });
  check("لا يرى أي طالب الأسئلة (لا الزميل ولا الكاتب) ⇒ 403", peerFeed.status === 403 && ownFeed.status === 403 && !JSON.stringify(peerFeed.json).includes("الطابور"), [peerFeed.status, ownFeed.status]);
  check("حذف الأسئلة متاح لمسار المدرس فقط (يُختبر تفصيلاً في قسم الحذف أدناه)", typeof (anonRoute as Record<string, unknown>).DELETE === "function");
  const outsider = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: ahmad, body: { sectionId: g.id, text: "سؤال من خارج المجموعة" } });
  const teacherAsk = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: sami, body: { sectionId: g.id, text: "سؤال من المدرس" } });
  const shortText = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: sara, body: { sectionId: g.id, text: "؟" } });
  const htmlText = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: sara, body: { sectionId: g.id, text: "<script>alert(1)</script>" } });
  check("من خارج المجموعة 403/404 · المدرس لا يسأل 403 · نص قصير 400 · وسوم 400", [403, 404].includes(outsider.status) && teacherAsk.status === 403 && shortText.status === 400 && htmlText.status === 400, [outsider.status, teacherAsk.status, shortText.status, htmlText.status]);
  const munaList = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: muna });
  check("ضمان الجودة لا يصل إلى الأسئلة (403)", munaList.status === 403, munaList.status);
  const qid = ask.json.question.id as string;
  const answered = await call(anonItemRoute.PATCH, "PATCH", `/api/anon-questions/${qid}`, { cookie: sami, body: { status: "answered" }, context: ctx(qid) });
  const studentPatch = await call(anonItemRoute.PATCH, "PATCH", `/api/anon-questions/${qid}`, { cookie: layan, body: { status: "dismissed" }, context: ctx(qid) });
  check("المدرس يعلّمه «تمت الإجابة» · الطالب لا يغيّر الحالة 403", answered.status === 200 && studentPatch.status === 403, [answered.status, studentPatch.status]);
  let limited = 0;
  for (let i = 0; i < 6; i += 1) {
    const r = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: sara, body: { sectionId: g.id, text: `سؤال رقم ${i + 10} للاختبار` } });
    if (r.status === 429) limited += 1;
  }
  check("حد المعدل يمنع الإغراق (429) دون تخزين هوية", limited > 0);
  check("القاعدة سليمة بعد الأسئلة", integrity.validateDatabase(await storage.getDatabase()).errors === 0);

  /* ═════ 4) الحضور: Excel التراكمي وإشعار الغياب ═════ */
  section("4) الحضور: Excel التراكمي + إشعار الغياب");
  const roster = section0.studentIds;
  const [s1, s2, s3] = [layanStudent, saraStudent, roster.find((id) => id !== layanStudent && id !== saraStudent)!];
  const day = (offset: number): string => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  const save = (date: string, marks: Array<{ studentId: string; status: string }>) => call(attendanceRoute.PUT, "PUT", "/api/attendance", { cookie: sami, body: { sectionId: g.id, date, title: `محاضرة ${date}`, marks } });
  const a1 = await save(day(3), [{ studentId: s1, status: "present" }, { studentId: s2, status: "absent" }, { studentId: s3, status: "late" }]);
  check("حفظ كشف المحاضرة الأولى", a1.status === 200, a1.json);
  const a2 = await save(day(2), [{ studentId: s1, status: "late" }, { studentId: s2, status: "absent" }, { studentId: s3, status: "present" }]);
  const a3 = await save(day(1), [{ studentId: s1, status: "absent" }, { studentId: s2, status: "present" }, { studentId: s3, status: "present" }]);
  check("حفظ الكشفين التاليين", a2.status === 200 && a3.status === 200);
  check("إحصاء الغياب التراكمي: المتأخر يُحسب غياباً", (() => {
    const stats = a3.json.stats.students as Array<{ studentId: string; absences: number; late: number }>;
    const get = (id: string) => stats.find((x) => x.studentId === id)!;
    return a3.json.stats.lectureCount === 3 && get(s1).absences === 2 && get(s1).late === 1 && get(s2).absences === 2 && get(s3).absences === 1;
  })(), a3.json.stats);

  const xlsx = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${g.id}&format=xlsx`, { cookie: sami });
  check("تصدير Excel ⇒ 200 بنوع xlsx", xlsx.status === 200 && (xlsx.headers.get("content-type") ?? "").includes("spreadsheetml") && xlsx.bytes.subarray(0, 2).toString() === "PK");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(xlsx.bytes as unknown as ArrayBuffer);
  const sheet = book.getWorksheet("الحضور التراكمي")!;
  check("الورقة من اليمين لليسار", sheet.views[0]?.rightToLeft === true);
  const header = sheet.getRow(2).values as unknown[];
  const dateHeaders = header.filter((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value));
  check("عمود لكل محاضرة بتاريخها (3 أعمدة بترتيب زمني)", dateHeaders.length === 3 && [...dateHeaders].map((x) => String(x).slice(0, 10)).join() === [day(3), day(2), day(1)].join(), dateHeaders);
  const rowOf = (id: string) => {
    const student = dbStart.students.find((x) => x.id === id)!;
    for (let r = 3; r <= sheet.rowCount; r += 1) if (sheet.getRow(r).getCell(2).value === student.name) return sheet.getRow(r);
    return null;
  };
  const r1 = rowOf(s1)!;
  const cellText = (row: XRow, col: number): string => String(row.getCell(col).value ?? "");
  check("المتأخر يظهر «غائب» في Excel (لا «متأخر» في أي خلية)", cellText(r1, 4) === "حاضر" && cellText(r1, 5) === "غائب" && cellText(r1, 6) === "غائب");
  let anyLate = false;
  sheet.eachRow((row) => row.eachCell((cell) => { if (String(cell.value).includes("متأخر") && row.number > 2) anyLate = true; }));
  check("لا توجد كلمة «متأخر» في خلايا الطلبة", !anyLate);
  const absCell = r1.getCell(7).value as { formula?: string; result?: number };
  check("عمود عدد مرات الغياب بمعادلة COUNTIF ونتيجتها صحيحة (2)", typeof absCell === "object" && Boolean(absCell.formula?.includes("COUNTIF")) && absCell.result === 2, absCell);
  const summary = book.getWorksheet("ملخص الغياب")!;
  check("ورقة الملخص مرتبة تنازلياً بالغياب", Number(summary.getRow(2).getCell(3).value) >= Number(summary.getRow(3).getCell(3).value));
  /* تحديث نفس الملف: كشف رابع يضيف عموداً جديداً */
  await save(day(0), [{ studentId: s1, status: "present" }, { studentId: s2, status: "present" }, { studentId: s3, status: "absent" }]);
  const xlsx2 = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${g.id}&format=xlsx`, { cookie: sami });
  const book2 = new ExcelJS.Workbook();
  await book2.xlsx.load(xlsx2.bytes as unknown as ArrayBuffer);
  const header2 = (book2.getWorksheet("الحضور التراكمي")!.getRow(2).values as unknown[]).filter((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value));
  check("كل محاضرة جديدة تضيف عموداً في الملف نفسه (4 أعمدة، الاسم ثابت)", header2.length === 4 && xlsx2.headers.get("content-disposition") === xlsx.headers.get("content-disposition"));
  const qaX = await call(attendanceRoute.GET, "GET", `/api/attendance?sectionId=${g.id}&format=xlsx`, { cookie: layan });
  check("الطالب لا يصدّر الملف (403)", qaX.status === 403);

  /* إشعار الغياب */
  const dbAtt = await storage.getDatabase();
  const absenceNotes = dbAtt.notifications.filter((n) => n.kind === "absence");
  const layanNotes = absenceNotes.filter((n) => n.studentId === s1);
  check("إشعار «تم تسجيل غيابك في هذه المحاضرة» للغائب فقط (ليس للمتأخر ولا الحاضر)", absenceNotes.some((n) => n.studentId === s2 && n.title === "تم تسجيل غيابك في هذه المحاضرة") && !absenceNotes.some((n) => n.studentId === s1 && n.createdAt && n.message.includes(day(3))) && layanNotes.length === 1, absenceNotes.map((n) => [n.studentId, n.message.slice(0, 40)]));
  const sample = absenceNotes.find((n) => n.studentId === s2)!;
  check("نص الإشعار يتضمن اسم المساق والتاريخ", sample.message.includes(course.name.slice(0, 5)) || sample.message.includes(course.code) , sample.message);
  check("نص الإشعار يتضمن تاريخ المحاضرة", sample.message.includes(day(3)) || sample.message.includes(day(2)), sample.message);
  const beforeCount = (await storage.getDatabase()).notifications.filter((n) => n.kind === "absence").length;
  await save(day(0), [{ studentId: s1, status: "present" }, { studentId: s2, status: "present" }, { studentId: s3, status: "absent" }]);
  const afterCount = (await storage.getDatabase()).notifications.filter((n) => n.kind === "absence").length;
  check("إعادة حفظ نفس الكشف لا تكرّر إشعار الغياب", beforeCount === afterCount, [beforeCount, afterCount]);
  const inLog = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami });
  check("إشعارات الغياب التلقائية لا تظهر في «سجل الرسائل» (مراسلات المدرس فقط)", inLog.status === 200 && !inLog.json.items.some((i: { kind: string }) => i.kind === "absence"));
  const teacherCenter = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sami });
  check("ولا تظهر في مركز إشعارات المدرس (وارد الطلبة فقط)", teacherCenter.status === 200 && !teacherCenter.json.notifications.some((n: { kind: string }) => n.kind === "absence"));
  const layanInbox = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sara });
  check("الغائب يستلم الإشعار في صندوقه", layanInbox.json.notifications.some((n: { kind: string; title: string }) => n.kind === "absence" && n.title === "تم تسجيل غيابك في هذه المحاضرة"));

  /* ═════ 5) الرسائل والإشعارات ═════ */
  section("5) الرسائل والإشعارات بين المدرس والطالب");
  const send = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: g.id, studentIds: [s1], title: "تذكير بالتسليم", body: "يرجى تسليم الواجب قبل الخميس." } });
  check("المدرس يرسل رسالة لطالب محدد ⇒ 201 بمستلم واحد", send.status === 201 && send.json.recipients === 1, send.json);
  const l1 = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  const note = l1.json.notifications.find((n: { kind: string; title: string }) => n.kind === "message" && n.title === "تذكير بالتسليم");
  const s2Inbox = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sara });
  check("الطالب المُرسَل إليه يستلمها وغيره لا", Boolean(note) && !s2Inbox.json.notifications.some((n: { title: string }) => n.title === "تذكير بالتسليم"));
  const toAll = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: g.id, title: "للجميع", body: "رسالة لكل المجموعة" } });
  check("إرسال لكل المجموعة", toAll.status === 201 && toAll.json.recipients === roster.length, [toAll.json.recipients, roster.length]);
  const foreign = dbStart.sections.find((s) => s.teacherId !== section0.teacherId)!;
  const badSend = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: foreign.id, title: "x", body: "y" } });
  const badStudent = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: g.id, studentIds: ["stu-not-here"], title: "x", body: "y" } });
  const studentSend = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: layan, body: { sectionId: g.id, title: "x", body: "y" } });
  const emptyTitle = await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: g.id, title: "  ", body: "y" } });
  check("مجموعة غيره 403 · طالب خارج المجموعة 400 · الطالب لا يرسل 403 · عنوان فارغ 400", badSend.status === 403 && badStudent.status === 400 && studentSend.status === 403 && emptyTitle.status === 400, [badSend.status, badStudent.status, studentSend.status, emptyTitle.status]);
  const reply = await call(replyRoute.POST, "POST", "/api/messages/reply", { cookie: layan, body: { messageId: note.messageId, text: "تم، شكراً دكتور." } });
  const strangerReply = await call(replyRoute.POST, "POST", "/api/messages/reply", { cookie: sara, body: { messageId: note.messageId, text: "ليست لي" } });
  check("الطالب يردّ على رسالته ⇒ 201 · غيره لا يردّ عليها", reply.status === 201 && strangerReply.status >= 400, [reply.status, strangerReply.status]);
  const log2 = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami });
  const item = log2.json.items.find((i: { id: string }) => i.id === note.messageId);
  check("الرد يظهر في سجل المدرس مع عدّاد غير المقروء", Boolean(item) && item.replies.length === 1 && log2.json.unreadReplies >= 1, item);
  const mark = await call(messagesRoute.PATCH, "PATCH", "/api/messages", { cookie: sami, body: { all: true } });
  const log3 = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami });
  check("تعليم الردود مقروءة", mark.status === 200 && log3.json.unreadReplies === 0);
  await call(notificationsRoute.POST, "POST", "/api/notifications", { cookie: layan, body: { id: note.id } });
  const log4 = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami });
  check("عدّاد «اطّلع» يرتفع عند قراءة الطالب", log4.json.items.find((i: { id: string }) => i.id === note.messageId).readCount === 1);
  const otherTeacherLog = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: muna });
  check("ضمان الجودة لا يدخل سجل الرسائل (403)", otherTeacherLog.status === 403);

  /* إشعارات تلقائية: كويز + تحديث المجموعة */
  const questions = [{ text: "2+2؟", options: ["3", "4"], correctIndex: 1 }, { text: "FIFO؟", options: ["مكدس", "طابور"], correctIndex: 1 }];
  const quizCreate = await call(quizRoute.POST, "POST", "/api/live-quiz", { cookie: sami, body: { sectionId: g.id, title: "كويز الحارس", questions, launch: true } });
  const quizId = quizCreate.json.quiz?.id as string;
  check("إطلاق كويز ⇒ 201", quizCreate.status === 201 && quizCreate.json.quiz.status === "live", quizCreate.json);
  const inbox2 = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  check("إطلاق الكويز يُشعر الطلبة تلقائياً ولا يظهر في «سجل الرسائل» عند المدرس", inbox2.json.notifications.some((n: { kind: string }) => n.kind === "quiz_launched") && !(await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami })).json.items.some((i: { kind: string }) => i.kind === "quiz_launched"));
  const upd = await call(groupRoute.PATCH, "PATCH", `/api/groups/${g.id}`, { cookie: sami, body: { action: "update", courseName: "هياكل بيانات 2" }, context: ctx(g.id) });
  const inbox3 = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sara });
  check("تعديل بيانات المساق يُشعر الطلبة (group_update)", upd.status === 200 && inbox3.json.notifications.some((n: { kind: string }) => n.kind === "group_update"), upd.json.error);

  /* ═════ 6) حارس الكويز ═════ */
  section("6) منع مغادرة صفحة الكويز");
  const stamp = (offsetMs: number) => offsetMs;
  void stamp;
  const quizLib = await import("../src/lib/liveQuiz");
  const v1 = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: layan, context: ctx(quizId) });
  check("أول مغادرة ⇒ تُسجَّل (1 من 3) دون قفل", v1.status === 200 && v1.json.recorded === true && v1.json.count === 1 && v1.json.locked === false && v1.json.quiz.violations === 1 && v1.json.quiz.maxViolations === quizLib.QUIZ_MAX_VIOLATIONS, v1.json);
  const v1b = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: layan, context: ctx(quizId) });
  check("حدثان متتاليان (blur + visibilitychange) يُحسبان مخالفة واحدة", v1b.json.recorded === false && v1b.json.count === 1, v1b.json);
  /* نؤخر آخر مخالفة صناعياً كي نتجاوز مهلة الدمج */
  async function age(studentId: string): Promise<void> {
    await storage.updateDatabase((draft) => {
      const quiz = draft.liveQuizzes.find((q) => q.id === quizId)!;
      for (const v of quiz.violations ?? []) if (v.studentId === studentId) v.lastAt = new Date(Date.now() - 60_000).toISOString();
    });
  }
  await age(s1);
  const v2 = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: layan, context: ctx(quizId) });
  check("المغادرة الثانية ⇒ 2 من 3", v2.json.count === 2 && v2.json.locked === false && v2.json.remaining === 1, v2.json);
  const answerBefore = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  check("ما زال بإمكانه الإجابة قبل بلوغ الحد", answerBefore.status === 200);
  await age(s1);
  const v3 = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: layan, context: ctx(quizId) });
  check("المغادرة الثالثة ⇒ يُقفل الكويز عليه", v3.json.count === 3 && v3.json.locked === true && v3.json.quiz.locked === true, v3.json);
  const answerAfter = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: layan, body: { questionId: "q2", choice: 1 }, context: ctx(quizId) });
  check("بعد القفل تُرفض إجاباته (403 quiz_locked)", answerAfter.status === 403 && answerAfter.json.details?.code === "quiz_locked", answerAfter.json);
  const saraAnswer = await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q1", choice: 1 }, context: ctx(quizId) });
  check("القفل خاص بالطالب المخالف فقط", saraAnswer.status === 200);
  /* من أنهى الكويز لا يُعاقَب بعدها */
  await call(answerRoute.POST, "POST", `/api/live-quiz/${quizId}/answer`, { cookie: sara, body: { questionId: "q2", choice: 1 }, context: ctx(quizId) });
  const vFinished = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: sara, context: ctx(quizId) });
  check("من أنهى كل الأسئلة لا تُسجَّل عليه مغادرة بعد ذلك", vFinished.status === 200 && vFinished.json.recorded === false && vFinished.json.count === 0, vFinished.json);
  const vOutsider = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: ahmad, context: ctx(quizId) });
  const vTeacher = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: sami, context: ctx(quizId) });
  check("طالب من خارج المجموعة 404 · المدرس 403", vOutsider.status === 404 && vTeacher.status === 403, [vOutsider.status, vTeacher.status]);
  const teacherView = await call(quizRoute.GET, "GET", `/api/live-quiz?sectionId=${g.id}`, { cookie: sami });
  const tq = teacherView.json.quizzes.find((q: { id: string }) => q.id === quizId);
  const violator = tq.students.find((x: { id: string }) => x.id === s1);
  check("المدرس يرى عدد المخالفات وحالة القفل لكل طالب", Boolean(violator) && violator.violations === 3 && violator.locked === true && tq.violators === 1, violator);
  const studentSees = await call(quizRoute.GET, "GET", "/api/live-quiz", { cookie: layan });
  check("الطالب المقفول يرى حالته ولا يرى إجابات صحيحة لأسئلة لم يُجب عنها", studentSees.json.live[0].locked === true && studentSees.json.live[0].questions[1].correctIndex === null);
  await call(quizItemRoute.PATCH, "PATCH", `/api/live-quiz/${quizId}`, { cookie: sami, body: { action: "close" }, context: ctx(quizId) });
  const vClosed = await call(violationRoute.POST, "POST", `/api/live-quiz/${quizId}/violation`, { cookie: sara, context: ctx(quizId) });
  check("بعد إنهاء الكويز لا تُسجَّل مخالفات (409)", vClosed.status === 409, vClosed.status);

  /* ═════ 7) سجل دائم + لحظي + رسائل الطالب ═════ */
  section("7) رسائل الطالب للمدرس · السجل الدائم · البث اللحظي");
  const directRoute = await import("../src/app/api/messages/direct/route");
  const eventsRoute = await import("../src/app/api/events/route");
  const seal = await import("../src/lib/messageSeal");
  const appendOnly = await import("../src/lib/appendOnly");
  const realtime = await import("../src/lib/realtime");

  /* قناة SSE */
  async function openStream(cookie: string): Promise<{ read: () => Promise<string>; close: () => void; status: number }> {
    const controller = new AbortController();
    const request = new NextRequest("http://localhost:3000/api/events", { method: "GET", headers: { host: "localhost:3000", cookie: `${auth.SESSION_COOKIE}=${cookie}` }, signal: controller.signal });
    const response = await (eventsRoute.GET as (r: unknown) => Promise<Response>)(request);
    if (!response.body) return { read: async () => "", close: () => controller.abort(), status: response.status };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    return {
      status: response.status,
      close: () => controller.abort(),
      read: async () => {
        const timeout = new Promise<string>((resolve) => setTimeout(() => resolve("__timeout__"), 3000));
        const chunk = reader.read().then((r) => (r.done ? "__closed__" : decoder.decode(r.value)));
        return Promise.race([chunk, timeout]);
      },
    };
  }
  const anonStream = await openStream(sami);
  const firstChunk = await anonStream.read();
  check("قناة SSE للمدرس تفتح ⇒ 200 وأول بيانات «connected»", anonStream.status === 200 && firstChunk.includes("connected"), firstChunk);
  const unauth = await (eventsRoute.GET as (r: unknown) => Promise<Response>)(new NextRequest("http://localhost:3000/api/events", { method: "GET", headers: { host: "localhost:3000" } }));
  const qaStreamReq = await (eventsRoute.GET as (r: unknown) => Promise<Response>)(new NextRequest("http://localhost:3000/api/events", { method: "GET", headers: { host: "localhost:3000", cookie: `${auth.SESSION_COOKIE}=${muna}` } }));
  check("بلا تسجيل 401 · ضمان الجودة 403", unauth.status === 401 && qaStreamReq.status === 403, [unauth.status, qaStreamReq.status]);

  await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: layan, body: { sectionId: g.id, text: "سؤال لحظي أثناء المحاضرة؟" } });
  const anonEvent = await anonStream.read();
  check("السؤال المجهول يصل المدرس لحظياً عبر SSE بلا أي هوية", anonEvent.includes("event: realtime") && anonEvent.includes('"type":"anon_question"') && !anonEvent.includes(layanStudent) && !/layan|لَيان|studentId|userId/i.test(anonEvent), anonEvent);

  const direct = await call(directRoute.POST, "POST", "/api/messages/direct", { cookie: layan, body: { sectionId: g.id, text: "دكتور، لدي استفسار عن موعد التسليم." } });
  check("الطالب يرسل رسالة مباشرة للمدرس ⇒ 201", direct.status === 201 && direct.json.message.text.includes("استفسار"), direct.json);
  const msgEvent = await anonStream.read();
  check("الرسالة تصل المدرس لحظياً (student_message) باسم المرسل", msgEvent.includes('"type":"student_message"') && msgEvent.includes('"from"'), msgEvent);
  anonStream.close();

  const inboxLog = await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami });
  const inboxItem = inboxLog.json.inbox.find((x: { text: string }) => x.text.includes("استفسار"));
  check("تظهر في «الواردة» عند المدرس بغير مقروءة وبالمرسِل", Boolean(inboxItem) && inboxItem.read === false && inboxItem.isReply === false && Boolean(inboxItem.studentName), inboxLog.json.inbox);
  const saraNotes = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sara });
  const layanNotes2 = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  check("لا يراها زميل الطالب أبداً · ويراها الكاتب في «المرسلة»", !JSON.stringify(saraNotes.json).includes("استفسار") && layanNotes2.json.sent.some((x: { text: string }) => x.text.includes("استفسار")));
  const directOutsider = await call(directRoute.POST, "POST", "/api/messages/direct", { cookie: ahmad, body: { sectionId: g.id, text: "من خارج المجموعة" } });
  const directTeacher = await call(directRoute.POST, "POST", "/api/messages/direct", { cookie: sami, body: { sectionId: g.id, text: "المدرس لا يستعمل هذا المسار" } });
  const directEmpty = await call(directRoute.POST, "POST", "/api/messages/direct", { cookie: layan, body: { sectionId: g.id, text: "   " } });
  const directHtml = await call(directRoute.POST, "POST", "/api/messages/direct", { cookie: layan, body: { sectionId: g.id, text: "<img src=x onerror=alert(1)>" } });
  check("من خارج المجموعة 403 · المدرس 403 · نص فارغ 400 · وسوم 400", directOutsider.status === 403 && directTeacher.status === 403 && directEmpty.status === 400 && directHtml.status === 400, [directOutsider.status, directTeacher.status, directEmpty.status, directHtml.status]);
  const markInbox = await call(messagesRoute.PATCH, "PATCH", "/api/messages", { cookie: sami, body: { ids: [inboxItem.id] } });
  check("المدرس يعلّم الواردة مقروءة", markInbox.status === 200 && (await call(messagesRoute.GET, "GET", `/api/messages?sectionId=${g.id}`, { cookie: sami })).json.inbox.find((x: { id: string }) => x.id === inboxItem.id).read === true);

  /* قناة الطالب: إشعار المدرس يصله لحظياً */
  const studentStream = await openStream(layan);
  await studentStream.read();
  await call(messagesRoute.POST, "POST", "/api/messages", { cookie: sami, body: { sectionId: g.id, studentIds: [layanStudent], title: "إشعار لحظي", body: "اختبار البث للطالب" } });
  const studentEvent = await studentStream.read();
  check("إشعار المدرس يصل الطالب لحظياً عبر SSE", studentEvent.includes('"type":"notification"') && studentEvent.includes("إشعار لحظي"), studentEvent);
  studentStream.close();
  check("لا اشتراكات معلّقة بعد إغلاق القنوات", realtime.subscriberCount() === 0, realtime.subscriberCount());

  /* الختم والسلسلة */
  const dbSealed = await storage.getDatabase();
  check("كل الرسائل مختومة بسلسلة سليمة", dbSealed.messages.length > 5 && dbSealed.messages.every((m) => typeof m.hash === "string" && m.hash.length === 64) && seal.verifySeals(dbSealed).length === 0, seal.verifySeals(dbSealed).slice(0, 2));
  const tampered = structuredClone(dbSealed);
  tampered.messages[2]!.body = "نص معدَّل خفية";
  const removedMid = structuredClone(dbSealed);
  removedMid.messages.splice(2, 1);
  const anonTampered = structuredClone(dbSealed);
  anonTampered.anonQuestions[0]!.text = "نص سؤال معدَّل";
  check("تعديل رسالة أو حذفها أو تعديل سؤال يكسر الختم ويكتشفه فحص السلامة", seal.verifySeals(tampered).length > 0 && seal.verifySeals(removedMid).length > 0 && seal.verifySeals(anonTampered).length > 0 && integrity.validateDatabase(tampered).errors > 0);

  /* منع الحذف والتعديل في طبقة التخزين */
  async function rejects(fn: (d: Awaited<ReturnType<typeof storage.getDatabase>>) => void): Promise<boolean> {
    try {
      await storage.updateDatabase((draft) => fn(draft));
      return false;
    } catch (error) {
      return String((error as Error).message).includes("غير قابل للحذف");
    }
  }
  const beforeCounts = { m: dbSealed.messages.length, a: dbSealed.anonQuestions.length, n: dbSealed.notifications.length };
  check("حذف رسالة عبر التخزين مرفوض", await rejects((d) => void d.messages.pop()));
  check("حذف رسالة من الوسط مرفوض", await rejects((d) => void d.messages.splice(1, 1)));
  check("تعديل نص رسالة مرفوض", await rejects((d) => void (d.messages[0]!.body = "x")));
  check("حذف سؤال مجهول مرفوض", await rejects((d) => void d.anonQuestions.pop()));
  check("تعديل نص سؤال مجهول مرفوض", await rejects((d) => void (d.anonQuestions[0]!.text = "معدّل")));
  check("حذف إشعار مرفوض", await rejects((d) => void d.notifications.pop()));
  check("إلغاء قراءة إشعار مرفوض", await rejects((d) => { const n = d.notifications.find((x) => x.readAt !== null)!; n.readAt = null; }));
  check("إفراغ المصفوفات مرفوض", await rejects((d) => { d.messages = []; d.anonQuestions = []; d.notifications = []; }));
  const afterReject = await storage.getDatabase();
  check("لم يتغير شيء بعد كل المحاولات المرفوضة", afterReject.messages.length === beforeCounts.m && afterReject.anonQuestions.length === beforeCounts.a && afterReject.notifications.length === beforeCounts.n);
  const okStatus = await storage.updateDatabase((d) => { d.anonQuestions[0]!.status = "dismissed"; d.messages[0]!.readByTeacherAt = new Date().toISOString(); });
  check("المسموح فقط: تغيير الحالة التشغيلية (حالة السؤال، وقت القراءة)", okStatus.anonQuestions[0]!.status === "dismissed");
  check("خوارزمية الحارس تكتشف الحذف مباشرة", appendOnly.appendOnlyViolations(afterReject, { ...afterReject, messages: afterReject.messages.slice(1) }).length > 0);
  /* الاستيراد/الاستبدال لا يمسح السجل */
  const replaced = await storage.replaceDatabase({ ...structuredClone(afterReject), messages: [], anonQuestions: [], notifications: [] });
  check("استيراد قاعدة بسجل فارغ لا يمسح الرسائل والأسئلة والإشعارات", replaced.messages.length === beforeCounts.m && replaced.anonQuestions.length === beforeCounts.a && replaced.notifications.length === beforeCounts.n);
  /* لا مسارات حذف في API الرسائل */
  const msgRoutes = messagesRoute as Record<string, unknown>;
  check("لا توجد دالة DELETE في مسارات الرسائل والرد والرسائل المبادَرة (سجل المراسلات المختوم)، بينما للإشعارات (صاحبها فقط) وللأسئلة المجهولة (مدرس المجموعة فقط) حذف مصرَّح يُفحَص في verify:notifications وفي قسم الحذف أدناه", msgRoutes.DELETE === undefined && (replyRoute as Record<string, unknown>).DELETE === undefined && (directRoute as Record<string, unknown>).DELETE === undefined && typeof (anonItemRoute as Record<string, unknown>).DELETE === "function" && typeof (notificationsRoute as Record<string, unknown>).DELETE === "function");
  const srcFiles = ["src/lib/messages.ts", "src/lib/anonQuestions.ts"].map((f) => fs.readFileSync(path.join(process.cwd(), f), "utf8")).join("\n");
  check("لا دالة حذف/تقليم في منطق الرسائل والأسئلة", !/clearHandled|trimLog|trimNotifications|trimSection|deleteMessage|removeMessage/.test(srcFiles));
  const logo = fs.readFileSync(path.join(process.cwd(), "public/hebron-university-logo.png"));
  check("شعار جامعة الخليل موجود (PNG صالح)", logo.subarray(1, 4).toString() === "PNG" && logo.length > 1000);

  /* ═════ أسئلة المحاضرة: حذف نهائي من المدرس مع أرشفة ═════ */
  section("أسئلة المحاضرة: حذف نهائي (سؤال واحد وحذف الكل) مع أرشفة");
  const anonDeleteRoute = anonItemRoute as Record<string, unknown>;
  check("مسار حذف الأسئلة موجود الآن (DELETE على القائمة وعلى العنصر)", typeof (anonRoute as Record<string, unknown>).DELETE === "function" && typeof anonDeleteRoute.DELETE === "function");
  const anonBefore = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami });
  const anonIds = (anonBefore.json.questions as Array<{ id: string }>).map((q) => q.id);
  check("يوجد أسئلة متراكمة للاختبار", anonIds.length >= 2, anonIds.length);
  const victim = anonIds[0]!;
  const stranger = dbStart.sections.find((s) => s.teacherId !== section0.teacherId);
  const delAnon = (id: string, cookie: string | null) => call(anonItemRoute.DELETE as never, "DELETE", `/api/anon-questions/${id}`, { cookie, context: ctx(id) });
  check("بلا جلسة ⇒ 401 · طالب ⇒ 403 · ضمان الجودة ⇒ 403 (حذف سؤال)", (await delAnon(victim, null)).status === 401 && (await delAnon(victim, layan)).status === 403 && (await delAnon(victim, muna)).status === 403);
  check("طالب/جودة لا يحذفون الكل ⇒ 403", (await call(anonRoute.DELETE as never, "DELETE", `/api/anon-questions?sectionId=${g.id}`, { cookie: layan })).status === 403 && (await call(anonRoute.DELETE as never, "DELETE", `/api/anon-questions?sectionId=${g.id}`, { cookie: muna })).status === 403);
  check("لم يُحذف شيء بعد المحاولات المرفوضة", (await storage.getDatabase()).anonQuestions.length === anonIds.length);
  check("معرّف غير موجود ⇒ 404 · معرّف ملغّم ⇒ رفض", (await delAnon("anq-does-not-exist", sami)).status === 404 && [400, 404].includes((await delAnon("a b/../c", sami)).status));
  check("حذف الكل بلا sectionId ⇒ 400", (await call(anonRoute.DELETE as never, "DELETE", "/api/anon-questions", { cookie: sami })).status === 400);
  if (stranger) check("حذف أسئلة مجموعة ليست للمدرس ⇒ 403 (not_your_group)", (await call(anonRoute.DELETE as never, "DELETE", `/api/anon-questions?sectionId=${stranger.id}`, { cookie: sami })).status === 403);
  const wrongPermit = await storage.updateDatabase((d) => void (d.anonQuestions = d.anonQuestions.filter((q) => q.id !== victim)), { removableAnonQuestionIds: new Set(["anq-someone-else"]) }).then(() => null, (error: unknown) => String((error as Error).message));
  check("التصريح بمعرّف آخر لا يفتح حذف هذا السؤال (الحارس يرفض)", !!wrongPermit && wrongPermit.includes("غير قابل للحذف"), wrongPermit);
  const archiveDir0 = path.join(dataDir, "message-archive");
  const archivedFiles = (prefix: string): string[] => (fs.existsSync(archiveDir0) ? fs.readdirSync(archiveDir0).filter((name) => name.startsWith(prefix)) : []);
  const one = await delAnon(victim, sami);
  check("المدرس يحذف سؤالاً واحداً ⇒ 200 وdeleted=1", one.status === 200 && one.json.deleted === 1 && typeof one.json.newCount === "number", one.json);
  const afterOne = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami });
  check("اختفى السؤال وحده ولا يعود للظهور", afterOne.json.questions.length === anonIds.length - 1 && !afterOne.json.questions.some((q: { id: string }) => q.id === victim) && !(await storage.getDatabase()).anonQuestions.some((q) => q.id === victim));
  const anonArchive = archivedFiles("deleted-anon-questions-");
  const archivedOne = anonArchive.length === 1 ? (JSON.parse(fs.readFileSync(path.join(archiveDir0, anonArchive[0]!), "utf8")) as { anonQuestions: Array<{ id: string }> }) : { anonQuestions: [] };
  check("أُرشفت نسخة من السؤال قبل حذفه", archivedOne.anonQuestions.length === 1 && archivedOne.anonQuestions[0]!.id === victim, anonArchive);
  check("حذفه مرة ثانية ⇒ 404", (await delAnon(victim, sami)).status === 404);
  check("السلامة نظيفة بعد حذف سؤال (لا فشل ختم ولا حارس)", integrity.validateDatabase(await storage.getDatabase()).errors === 0);
  const all = await call(anonRoute.DELETE as never, "DELETE", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami });
  check("«حذف الكل» ⇒ 200 وdeleted = عدد المتبقي", all.status === 200 && all.json.deleted === anonIds.length - 1 && all.json.newCount === 0, all.json);
  const afterAll = await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami });
  check("قائمة الأسئلة فارغة في الواجهة وفي القاعدة", afterAll.json.questions.length === 0 && (await storage.getDatabase()).anonQuestions.filter((q) => q.sectionId === g.id).length === 0);
  const archivedAllFiles = archivedFiles("deleted-anon-questions-");
  const archivedAll = archivedAllFiles.flatMap((name) => (JSON.parse(fs.readFileSync(path.join(archiveDir0, name), "utf8")) as { anonQuestions: Array<{ id: string }> }).anonQuestions.map((q) => q.id));
  check("أُرشفت نسخ كل المحذوف (واحد + الباقي)", archivedAll.length === anonIds.length && anonIds.every((id) => archivedAll.includes(id)), archivedAll);
  check("حذف الكل مرة ثانية آمن (deleted=0)", (await call(anonRoute.DELETE as never, "DELETE", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami })).json.deleted === 0);
  check("إشعارات الطلبة ورسائلهم لم تتأثر بحذف الأسئلة", (await storage.getDatabase()).messages.length > 0);
  const freshQ = await call(anonRoute.POST, "POST", "/api/anon-questions", { cookie: layan, body: { sectionId: g.id, text: "سؤال جديد بعد حذف كل الأسئلة" } });
  check("سؤال جديد بعد الحذف الكامل يصل ويظهر عند المدرس", freshQ.status === 201 && (await call(anonRoute.GET, "GET", `/api/anon-questions?sectionId=${g.id}`, { cookie: sami })).json.questions.length === 1);

  section("الواجبات والرفع المجزَّأ: الحدود والواجهات");
  const readSrc = (file: string): string => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  const limitsLib = await import("../src/lib/uploadLimits");
  const sourcesSrc = readSrc("src/components/teacher/SourcesPanel.tsx");
  const clientSrc = readSrc("src/lib/uploadClient.ts");
  const lectureRouteSrc = readSrc("src/app/api/lectures/upload/route.ts");
  const uploadsRouteSrc = readSrc("src/app/api/uploads/[id]/route.ts");
  check("حدود الرفع: محاضرة 50MB، ملف مرجعي 50MB، تسليم 25MB، جزء 3MB", limitsLib.UPLOAD_LIMIT_MB.lecture === 50 && limitsLib.UPLOAD_LIMIT_MB.assignment_reference === 50 && limitsLib.UPLOAD_LIMIT_MB.assignment_submission === 25 && limitsLib.UPLOAD_CHUNK_MB === 3);
  check("رفع المحاضرة في الواجهة مجزَّأ بنسبة مئوية ويرسل uploadId (لا multipart كبير)", sourcesSrc.includes("uploadFileChunked") && sourcesSrc.includes("UploadProgress") && sourcesSrc.includes("uploadId") && sourcesSrc.includes("LECTURE_UPLOAD_MAX_MB"));
  check("عميل الرفع: أجزاء متتابعة، تقدّم ≤ 99 حتى الإنهاء، إعادة محاولة، تحقق من الحجم والامتداد قبل الإرسال", clientSrc.includes("UPLOAD_CHUNK_BYTES") && clientSrc.includes("onProgress") && clientSrc.includes("validateUploadFile") && /attempt/i.test(clientSrc) && clientSrc.includes("Math.min(99"));
  check("مسار رفع المحاضرة يقبل uploadId ويبقى 413 للحجم الزائد برسالة الحدّ 50MB", lectureRouteSrc.includes("uploadId") && lectureRouteSrc.includes("assembleUpload") && lectureRouteSrc.includes("uploadLimitBytes") && lectureRouteSrc.includes("413"));
  check("مسار /api/uploads محمي بـ requireRole ويحدّ الجزء بـ 3MB ومعدّل الإرسال", uploadsRouteSrc.includes("requireRole") && uploadsRouteSrc.includes("UPLOAD_CHUNK_BYTES") && uploadsRouteSrc.includes("checkRateLimit"));
  check("README وCLAUDE.md يوثّقان الواجبات والرفع المجزَّأ والحدود", /الواجبات/.test(readSrc("README.md")) && /50MB/.test(readSrc("README.md")) && /25MB/.test(readSrc("README.md")) && /assignments/i.test(readSrc("CLAUDE.md")) && /uploads/i.test(readSrc("CLAUDE.md")));

  section("سلامة القاعدة");
  const finalDb = await storage.getDatabase();
  const report = integrity.validateDatabase(finalDb);
  check("لا أخطاء في فحص السلامة بعد كل العمليات", report.errors === 0, report.issues?.filter((i: { severity: string }) => i.severity === "error").slice(0, 3));

  /* إعادة التهيئة الشاملة تحتفظ بأرشيف دائم للسجل قبل المسح */
  const countBefore = finalDb.messages.length;
  await storage.resetDatabase();
  const archiveDir = path.join(dataDir, "message-archive");
  const archives = fs.existsSync(archiveDir) ? fs.readdirSync(archiveDir).filter((name) => name.startsWith("archive-")) : [];
  const archived = archives.length > 0 ? (JSON.parse(fs.readFileSync(path.join(archiveDir, archives[0]!), "utf8")) as { messages: unknown[] }) : { messages: [] };
  check("إعادة التهيئة تكتب أرشيفاً دائماً بكل الرسائل قبل المسح", archives.length === 1 && archived.messages.length === countBefore, [archives.length, archived.messages.length, countBefore]);

  console.log(`\nالنتيجة: ${passed} نجح، ${failed} فشل`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
