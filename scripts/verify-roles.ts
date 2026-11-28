/**
 * فحص الإصدار 3.0: أدوار البريد المؤسسي (EDUMASTER_UNIVERSITY_DOMAIN)، تفعيل رئيس القسم بالرمز السري،
 * والرسائل السرية (عزل الأدوار + إخفاء الهوية الكامل + السجل الدائم). يعمل على قاعدة فارغة (إنتاج حقيقي بلا بيانات عرض).
 * التشغيل: npm run verify:roles
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-roles-"));
process.env.EDUMASTER_SESSION_SECRET = "9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a";
process.env.EDUMASTER_UNIVERSITY_DOMAIN = "hebron.edu";
process.env.EDUMASTER_DEPT_HEAD_CODE = "Hebron-Head-2026!x";
process.env.EDUMASTER_DEPT_HEAD_EMAILS = "listed.head@hebron.edu";
process.env.EDUMASTER_INSTRUCTOR_EMAILS = "outsider.teacher@gmail.com";
process.env.EDUMASTER_QA_EMAILS = "quality@hebron.edu";
process.env.EDUMASTER_ADMIN_TOKEN = "roles-admin-token-7c1f9a3e5b2d8f40";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_SEED", "EDUMASTER_DEMO_MODE", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[key];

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
  const google = await import("../src/lib/googleAuth");
  const integrity = await import("../src/lib/integrity");
  const { confidentialProblems, LEGACY_ANONYMOUS_NAME } = await import("../src/lib/confidentialCheck");
  const roles = await import("../src/lib/roles");
  const activateRoute = await import("../src/app/api/auth/dept-head/route");
  const confRoute = await import("../src/app/api/messages/confidential/route");
  const confItemRoute = await import("../src/app/api/messages/confidential/[id]/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { cookie?: string | null; bearer?: string; body?: unknown; id?: string; ip?: string } = {}): Promise<{ status: number; json: any; headers: Headers }> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": options.ip ?? `10.7.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
    const init: Record<string, unknown> = { method, headers };
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    if (method !== "GET") headers.origin = "http://localhost:3000";
    const response = await (handler as (r: unknown, c: unknown) => Promise<Response>)(new NextRequest(`http://localhost:3000${url}`, init as never), { params: Promise.resolve({ id: options.id ?? "" }) });
    let json: any = {};
    try {
      json = JSON.parse(await response.text());
    } catch {
      json = {};
    }
    return { status: response.status, json, headers: response.headers };
  }
  const cookieOf = (response: { headers: Headers }): string | null => {
    const line = response.headers.getSetCookie().find((item) => item.startsWith(`${auth.SESSION_COOKIE}=`));
    return line ? decodeURIComponent(line.split(";")[0]!.split("=")[1]!) : null;
  };

  async function googleSignIn(email: string, name: string, sub: string) {
    let result: ReturnType<typeof google.signInWithGoogleProfile> | null = null;
    await storage.updateDatabase((draft) => {
      result = google.signInWithGoogleProfile(draft, { sub, email, emailVerified: true, name }, { invite: null });
    });
    const outcome = result as unknown as ReturnType<typeof google.signInWithGoogleProfile>;
    const user = (await storage.getDatabase()).users.find((item) => item.id === outcome.user.id)!;
    return { user, token: auth.createSessionToken(user).token };
  }

  section("① الأدوار حسب النطاق المؤسسي");
  check("hebron.edu ⇒ مدرس", google.roleForNewEmail("a.teacher@hebron.edu") === "instructor");
  check("المطابقة غير حساسة للحالة (HEBRON.edu)", google.roleForNewEmail("A@HEBRON.EDU") === "instructor");
  check("نطاق فرعي student.hebron.edu ⇒ طالب", google.roleForNewEmail("s@student.hebron.edu") === "student");
  check("نطاق مشابه evilhebron.edu ⇒ طالب", google.roleForNewEmail("s@evilhebron.edu") === "student");
  check("hebron.edu.evil.com ⇒ طالب", google.roleForNewEmail("s@hebron.edu.evil.com") === "student");
  check("gmail ⇒ طالب", google.roleForNewEmail("someone@gmail.com") === "student");
  check("EDUMASTER_DEPT_HEAD_EMAILS ⇒ رئيس قسم", google.roleForNewEmail("listed.head@hebron.edu") === "dept_head");
  check("EDUMASTER_INSTRUCTOR_EMAILS خارج النطاق ⇒ مدرس", google.roleForNewEmail("outsider.teacher@gmail.com") === "instructor");
  check("EDUMASTER_QA_EMAILS ⇒ ضمان جودة", google.roleForNewEmail("quality@hebron.edu") === "qa_admin");
  check("isTeacherRole: مدرس ورئيس قسم فقط", roles.isTeacherRole("instructor") && roles.isTeacherRole("dept_head") && !roles.isTeacherRole("student") && !roles.isTeacherRole("qa_admin"));
  check("roleAllowed: رئيس القسم يجتاز بوابة المدرس والعكس لا", roles.roleAllowed("dept_head", ["instructor"]) && !roles.roleAllowed("instructor", ["dept_head"]));

  section("② إنشاء الحسابات عند دخول Google");
  const teacher = await googleSignIn("teacher.one@hebron.edu", "د. مدرس أول", "g-teacher-1");
  const student = await googleSignIn("student.one@gmail.com", "طالب أول", "g-student-1");
  const student2 = await googleSignIn("student.two@student.hebron.edu", "طالب ثانٍ", "g-student-2");
  const listed = await googleSignIn("listed.head@hebron.edu", "د. رئيس مُدرج", "g-head-1");
  const outsider = await googleSignIn("outsider.teacher@gmail.com", "مدرس خارجي", "g-outsider-1");
  const student3 = await googleSignIn("student.three@gmail.com", "طالب ثالث", "g-student-3");
  const qa = await googleSignIn("quality@hebron.edu", "ضمان الجودة", "g-qa-1");
  check("مدرس hebron.edu أُنشئ بدور instructor وسجل مدرس", teacher.user.role === "instructor" && Boolean(teacher.user.teacherId));
  check("gmail أُنشئ طالباً بسجل طالب", student.user.role === "student" && Boolean(student.user.studentId));
  check("student.hebron.edu أُنشئ طالباً", student2.user.role === "student");
  check("البريد المُدرج أُنشئ رئيس قسم مباشرة وبسجل مدرس", listed.user.role === "dept_head" && Boolean(listed.user.teacherId));
  check("مدرس خارجي مُدرج أُنشئ instructor", outsider.user.role === "instructor");
  check("ضمان الجودة أُنشئ qa_admin", qa.user.role === "qa_admin");

  section("③ تفعيل صلاحية رئيس القسم");
  const me = async (token: string) => auth.toAuthUser((await auth.userFromToken(token)) as never, await storage.getDatabase());
  check("زر التفعيل يظهر لمدرس hebron.edu فقط", (await me(teacher.token)).canActivateDeptHead === true && (await me(outsider.token)).canActivateDeptHead === false && (await me(student.token)).canActivateDeptHead === false && (await me(listed.token)).canActivateDeptHead === false);
  const noAuth = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { body: { code: "x" } });
  check("بلا جلسة ⇒ 401", noAuth.status === 401);
  const asStudent = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: student.token, body: { code: "Hebron-Head-2026!x" } });
  check("الطالب ⇒ 403", asStudent.status === 403);
  const asOutsider = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: outsider.token, body: { code: "Hebron-Head-2026!x" } });
  check("مدرس خارج نطاق الجامعة ⇒ 403 not_eligible", asOutsider.status === 403 && asOutsider.json?.details?.code === "not_eligible");
  const wrong = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: teacher.token, body: { code: "wrong-code-123" } });
  check("رمز خاطئ ⇒ 403 وبلا ترقية", wrong.status === 403 && (await storage.getDatabase()).users.find((u) => u.id === teacher.user.id)?.role === "instructor");
  const shorter = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: teacher.token, body: { code: "H" } });
  check("رمز بطول مختلف ⇒ 403 (بلا استثناء timingSafeEqual)", shorter.status === 403);
  const extra = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: teacher.token, body: { code: "Hebron-Head-2026!x", role: "qa_admin" } });
  check("حقول زائدة مرفوضة (zod strict) ⇒ 400", extra.status === 400);
  const rateIp = "10.99.0.1";
  let limited = 0;
  for (let i = 0; i < 12; i += 1) {
    const r = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: outsider.token, body: { code: `bad-${i}` }, ip: rateIp });
    if (r.status === 429) limited += 1;
  }
  check("تحديد المعدل يوقف تخمين الرمز (429)", limited > 0);
  const ok = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: teacher.token, body: { code: "Hebron-Head-2026!x" } });
  const newToken = cookieOf(ok);
  check("الرمز الصحيح ⇒ 200 ودور dept_head", ok.status === 200 && ok.json?.user?.role === "dept_head", ok.json);
  check("رُقّي الحساب في القاعدة", (await storage.getDatabase()).users.find((u) => u.id === teacher.user.id)?.role === "dept_head");
  check("الجلسة أُعيد توقيعها فوراً بالدور الجديد", newToken !== null && (await auth.userFromToken(newToken))?.role === "dept_head");
  check("كوكي الجلسة HttpOnly وSameSite=Lax", ok.headers.getSetCookie().some((line) => /HttpOnly/i.test(line) && /SameSite=lax/i.test(line)));
  check("الجلسة القديمة (instructor) لم تعد صالحة", (await auth.userFromToken(teacher.token)) === null);
  const again = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: newToken, body: { code: "Hebron-Head-2026!x" } });
  check("إعادة التفعيل لرئيس قسم ⇒ 409", again.status === 409);
  const head = { user: (await storage.getDatabase()).users.find((u) => u.id === teacher.user.id)!, token: newToken as string };

  section("④ الرسائل الخاصة «اسأل بسرية» — معرَّفة بالاسم وعزل الأدوار");
  const subject = "ملاحظة حساسة عن مساق";
  const body = "هذه رسالة سرية طويلة بما يكفي لتتجاوز الحد الأدنى للنص ويقرؤها رئيس القسم فقط.";
  const sent = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student.token, body: { subject, text: body } });
  check("إرسال باسم الطالب ⇒ 201 بلا إيصال ولا علم مجهول", sent.status === 201 && !("ticket" in sent.json) && !("isAnonymous" in sent.json.message), sent.json);
  const named = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student2.token, body: { subject: "رسالة باسمي", text: "رسالة باسم الطالب الثاني لرئيس القسم مع التفاصيل الكاملة" } });
  check("طالب آخر يرسل ⇒ 201", named.status === 201);
  const legacyFlag = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student3.token, body: { subject: "من متصفح قديم", text: "رسالة من صفحة قديمة ما زالت ترسل anonymous=false", anonymous: false } });
  check("متصفح قديم يرسل anonymous=false ⇒ 201 (يُتجاهل الحقل)", legacyFlag.status === 201 && !("isAnonymous" in legacyFlag.json.message), legacyFlag.json);
  const toTeacherSend = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: outsider.token, body: { subject, text: body } });
  check("المدرس لا يرسل رسائل سرية ⇒ 403", toTeacherSend.status === 403);
  const anonTry = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student.token, body: { subject, text: body, anonymous: true } });
  check("الإرسال المجهول مرفوض ⇒ 400 anonymous_removed", anonTry.status === 400 && anonTry.json.details?.code === "anonymous_removed", anonTry.json);
  const strictExtra = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student.token, body: { subject, text: body, studentId: "x" } });
  check("حقول زائدة (studentId) مرفوضة ⇒ 400", strictExtra.status === 400);
  const burstStudent = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student.token, body: { subject, text: body } });
  check("حد المعدل للإرسال (429) بعد محاولات متتالية", burstStudent.status === 429);
  const shortText = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student3.token, body: { subject, text: "قصير" } });
  check("نص قصير ⇒ 400", shortText.status === 400);
  const htmlText = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student3.token, body: { subject, text: "<script>alert(1)</script> نص طويل بما يكفي" } });
  check("رموز HTML مرفوضة ⇒ 400", htmlText.status === 400);
  check("مسار تتبّع الإيصالات المجهولة حُذف", !fs.existsSync(path.join(process.cwd(), "src/app/api/messages/confidential/track/route.ts")));

  for (const [label, who] of [["مدرس عادي", outsider.token], ["ضمان الجودة", qa.token]] as const) {
    const list = await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: who });
    check(`${label}: قراءة الصندوق ⇒ 403`, list.status === 403 && !JSON.stringify(list.json).includes(subject));
  }
  const teacherPatch = await call(confItemRoute.PATCH, "PATCH", "/api/messages/confidential/x", { cookie: outsider.token, body: { action: "read" } });
  check("المدرس العادي: PATCH ⇒ 403", teacherPatch.status === 403);
  const adminList = await call(confRoute.GET, "GET", "/api/messages/confidential", { bearer: process.env.EDUMASTER_ADMIN_TOKEN });
  check("رمز الإدارة البرمجي ⇒ 403 على الرسائل السرية", adminList.status === 403);
  const studentList = await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: student.token });
  check("الطالب لا يقرأ الصندوق ⇒ 403 (لا يرى رسائل زملائه)", studentList.status === 403);
  const noAuthList = await call(confRoute.GET, "GET", "/api/messages/confidential");
  check("بلا جلسة ⇒ 401", noAuthList.status === 401);

  const inbox = await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: head.token });
  check("رئيس القسم يقرأ الصندوق (3 رسائل جديدة)", inbox.status === 200 && inbox.json.messages.length === 3 && inbox.json.newCount === 3, inbox.json);
  const deskNames = inbox.json.messages.map((m: any) => m.studentName).sort();
  check("اسم كل طالب ظاهر دائماً لرئيس القسم", deskNames.join("|") === ["طالب أول", "طالب ثالث", "طالب ثانٍ"].sort().join("|"), deskNames);
  check("لا أثر لـ «مجهول» في عرض رئيس القسم (isAnonymous / senderLabel / ticketHash)", inbox.json.messages.every((m: any) => !("isAnonymous" in m) && !("senderLabel" in m) && !("ticketHash" in m)) && !JSON.stringify(inbox.json).includes("مجهول"));
  check("عرض رئيس القسم لا يكشف studentId الداخلي", !JSON.stringify(inbox.json).includes("studentId"));

  section("⑤ الهوية محفوظة في القاعدة، وحقول الإرسال المجهول محذوفة");
  const dbNow = await storage.getDatabase();
  const stored = dbNow.confidentialMessages.find((m) => m.subject === subject)!;
  check("studentId والاسم محفوظان للرسالة", stored.studentId === student.user.studentId && stored.studentName === "طالب أول", stored);
  check("لا حقلا isAnonymous ولا ticketHash في أي رسالة", dbNow.confidentialMessages.every((m) => !("isAnonymous" in m) && !("ticketHash" in m)));
  check("فحص السلامة نظيف", integrity.validateDatabase(dbNow).errors === 0, integrity.validateDatabase(dbNow).issues.filter((i) => i.severity === "error").slice(0, 3));
  const tamperedNoId = structuredClone(dbNow);
  tamperedNoId.confidentialMessages.find((m) => m.subject === subject)!.studentId = null;
  check("فحص السلامة يرفض رسالة بلا هوية طالب", integrity.validateDatabase(tamperedNoId).errors > 0);
  const tamperedFlag = structuredClone(dbNow) as unknown as { confidentialMessages: Array<Record<string, unknown>> };
  tamperedFlag.confidentialMessages[0]!.isAnonymous = true;
  check("فحص السلامة يرفض بقاء حقل isAnonymous", confidentialProblems(tamperedFlag as never).length > 0);

  section("⑥ الرد والمتابعة");
  const read = await call(confItemRoute.PATCH, "PATCH", `/api/messages/confidential/${stored.id}`, { cookie: head.token, id: stored.id, body: { action: "read" } });
  check("تعليم مقروءة", read.status === 200 && read.json.message.status === "read");
  const replied = await call(confItemRoute.PATCH, "PATCH", `/api/messages/confidential/${stored.id}`, { cookie: head.token, id: stored.id, body: { action: "reply", text: "وصلتني رسالتك وسأتابع الموضوع." } });
  check("الرد ⇒ answered", replied.status === 200 && replied.json.message.status === "answered" && replied.json.message.replies.length === 1);
  check("عرض رئيس القسم بعد الرد يبقي اسم الطالب", replied.json.message.studentName === "طالب أول");
  const badAction = await call(confItemRoute.PATCH, "PATCH", `/api/messages/confidential/${stored.id}`, { cookie: head.token, id: stored.id, body: { action: "delete" } });
  check("لا إجراء حذف ⇒ 400", badAction.status === 400);
  const badId = await call(confItemRoute.PATCH, "PATCH", "/api/messages/confidential/../../etc", { cookie: head.token, id: "../../etc", body: { action: "read" } });
  check("معرّف غير صالح ⇒ 404", badId.status === 404);
  const mine = await call(confRoute.GET, "GET", "/api/messages/confidential?mine=1", { cookie: student.token });
  check("رسائلي: الطالب يرى رسالته وردّ رئيس القسم في حسابه", mine.status === 200 && mine.json.messages.length === 1 && mine.json.messages[0].subject === subject && mine.json.messages[0].replies.length === 1 && mine.json.messages[0].status === "answered" && !("isAnonymous" in mine.json.messages[0]), mine.json);
  const mine2 = await call(confRoute.GET, "GET", "/api/messages/confidential?mine=1", { cookie: student2.token });
  check("رسائلي: الطالب الآخر يرى رسالته فقط (لا يرى رسائل زملائه)", mine2.status === 200 && mine2.json.messages.length === 1 && mine2.json.messages[0].subject === "رسالة باسمي" && !JSON.stringify(mine2.json).includes(subject));

  section("⑦ السجل الدائم (إلحاق فقط)");
  let rejectedDelete = false;
  try {
    await storage.updateDatabase((draft) => {
      draft.confidentialMessages.pop();
    });
  } catch {
    rejectedDelete = true;
  }
  check("حذف رسالة سرية مرفوض", rejectedDelete);
  let rejectedEdit = false;
  try {
    await storage.updateDatabase((draft) => {
      draft.confidentialMessages[0]!.text = "نص معدَّل بعد الإرسال لا يجوز";
    });
  } catch {
    rejectedEdit = true;
  }
  check("تعديل نص رسالة سرية مرفوض", rejectedEdit);
  let rejectedReplyEdit = false;
  try {
    await storage.updateDatabase((draft) => {
      const target = draft.confidentialMessages.find((m) => m.replies.length > 0)!;
      target.replies[0]!.text = "رد معدَّل";
    });
  } catch {
    rejectedReplyEdit = true;
  }
  check("تعديل رد سابق مرفوض", rejectedReplyEdit);
  const afterAll = await storage.getDatabase();
  check("الرسائل سليمة بعد المحاولات", afterAll.confidentialMessages.length === 3 && afterAll.confidentialMessages.some((m) => m.text === body));

  section("⑧ ترحيل المخطط 8 ← 9 ← 10");
  const legacy = structuredClone(afterAll) as unknown as Record<string, any>;
  delete legacy.confidentialMessages;
  legacy.meta.schemaVersion = 8;
  const migrated = storage.migrateStored(legacy);
  check("ترحيل المخطط 8 يضيف confidentialMessages فارغة ويصل إلى 10", migrated !== null && Array.isArray(migrated.confidentialMessages) && migrated.confidentialMessages.length === 0 && migrated.meta.schemaVersion === 10);
  const v9 = structuredClone(afterAll) as unknown as Record<string, any>;
  v9.meta.schemaVersion = 9;
  const old = { subject: "قديمة", text: "رسالة مجهولة قديمة قبل إلغاء الإرسال المجهول", status: "new", replies: [], createdAt: "2026-01-01T10:00:00.000Z", updatedAt: "2026-01-01T10:00:00.000Z" };
  v9.confidentialMessages = [
    { id: "cfm-aaaaaaaaaaaa", isAnonymous: true, studentId: null, studentName: null, studentNumber: null, ticketHash: "h".repeat(43), ...old },
    { id: "cfm-bbbbbbbbbbbb", isAnonymous: false, studentId: "stu-x", studentName: "طالب قديم مسمّى", studentNumber: "2024001", ticketHash: null, ...old, subject: "مسمّاة قديمة" },
  ];
  const migrated10 = storage.migrateStored(v9);
  const m10 = migrated10?.confidentialMessages ?? [];
  check("ترحيل 9 ← 10: تُحذف isAnonymous وticketHash من كل الرسائل", migrated10 !== null && migrated10.meta.schemaVersion === 10 && m10.length === 2 && m10.every((m) => !("isAnonymous" in m) && !("ticketHash" in m)), m10);
  check("المجهولة القديمة تبقى باسم عام بلا هوية، والمسمّاة تحتفظ باسمها ورقمها", m10[0]?.studentName === LEGACY_ANONYMOUS_NAME && m10[0]?.studentId === null && m10[1]?.studentName === "طالب قديم مسمّى" && m10[1]?.studentNumber === "2024001" && m10[1]?.studentId === "stu-x");
  check("سلامة الرسائل بعد الترحيل نظيفة (المجهولة القديمة مسموحة باسمها العام فقط)", confidentialProblems({ confidentialMessages: m10 }).length === 0, confidentialProblems({ confidentialMessages: m10 }));

  section("⑨ الرمز الافتراضي 1234 وتجاوزه بمتغير البيئة");
  const saved = process.env.EDUMASTER_DEPT_HEAD_CODE;
  delete process.env.EDUMASTER_DEPT_HEAD_CODE;
  const fresh = await googleSignIn("teacher.two@hebron.edu", "د. مدرس ثانٍ", "g-teacher-2");
  check("بلا متغير بيئة يظهر الزر (الرمز الافتراضي مفعَّل)", (await me(fresh.token)).canActivateDeptHead === true);
  const wrongDefault = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: fresh.token, body: { code: "anything-goes-here" } });
  check("رمز خاطئ ⇒ 403 bad_code ولا ترقية", wrongDefault.status === 403 && wrongDefault.json.details?.code === "bad_code" && (await storage.getDatabase()).users.find((u) => u.id === fresh.user.id)?.role === "instructor", [wrongDefault.status, wrongDefault.json]);
  const near = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: fresh.token, body: { code: "12345" } });
  check("12345 و123 ليسا 1234 ⇒ 403", near.status === 403 && (await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: fresh.token, body: { code: "123" } })).status === 403);
  const accepted = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: fresh.token, body: { code: "1234" } });
  check("الرمز 1234 يُقبل ⇒ 200 وبلا خطأ 503", accepted.status === 200 && accepted.json.ok === true && accepted.json.user?.role === "dept_head" && accepted.json.redirect === "/teacher", [accepted.status, accepted.json]);
  check("الحساب صار dept_head في القاعدة", (await storage.getDatabase()).users.find((u) => u.id === fresh.user.id)?.role === "dept_head");

  process.env.EDUMASTER_DEPT_HEAD_CODE = "   ";
  const blank = await googleSignIn("teacher.blank@hebron.edu", "د. مدرس فارغ", "g-teacher-blank");
  const blankOk = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: blank.token, body: { code: "1234" } });
  check("متغير بيئة فارغ/مسافات ⇒ يبقى الافتراضي 1234 مقبولاً", blankOk.status === 200 && blankOk.json.user?.role === "dept_head", [blankOk.status, blankOk.json]);

  process.env.EDUMASTER_DEPT_HEAD_CODE = "5678";
  const custom = await googleSignIn("teacher.three@hebron.edu", "د. مدرس ثالث", "g-teacher-3");
  const oldDefault = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: custom.token, body: { code: "1234" } });
  check("عند ضبط المتغير على 5678: 1234 لم يعد مقبولاً", oldDefault.status === 403 && oldDefault.json.details?.code === "bad_code", [oldDefault.status, oldDefault.json]);
  const customOk = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: custom.token, body: { code: "5678" } });
  check("والرمز المضبوط 5678 (قصير) مقبول بلا حد أدنى للطول", customOk.status === 200 && customOk.json.user?.role === "dept_head", [customOk.status, customOk.json]);

  process.env.EDUMASTER_DEPT_HEAD_CODE = "1234";
  const explicit = await googleSignIn("teacher.four@hebron.edu", "د. مدرس رابع", "g-teacher-4");
  const explicitOk = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: explicit.token, body: { code: "1234" } });
  check("ضبط EDUMASTER_DEPT_HEAD_CODE=1234 صراحةً يعمل (لا يُرفض كقيمة ضعيفة)", explicitOk.status === 200 && explicitOk.json.user?.role === "dept_head", [explicitOk.status, explicitOk.json]);

  if (saved === undefined) delete process.env.EDUMASTER_DEPT_HEAD_CODE;
  else process.env.EDUMASTER_DEPT_HEAD_CODE = saved;

  console.log(`\nالنتيجة: ${passed} نجحت، ${failed} فشلت`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
