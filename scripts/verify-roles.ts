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
  check("ترحيل المخطط 8 يضيف confidentialMessages فارغة ويصل إلى 11", migrated !== null && Array.isArray(migrated.confidentialMessages) && migrated.confidentialMessages.length === 0 && migrated.meta.schemaVersion === 11);
  const v9 = structuredClone(afterAll) as unknown as Record<string, any>;
  v9.meta.schemaVersion = 9;
  const old = { subject: "قديمة", text: "رسالة مجهولة قديمة قبل إلغاء الإرسال المجهول", status: "new", replies: [], createdAt: "2026-01-01T10:00:00.000Z", updatedAt: "2026-01-01T10:00:00.000Z" };
  v9.confidentialMessages = [
    { id: "cfm-aaaaaaaaaaaa", isAnonymous: true, studentId: null, studentName: null, studentNumber: null, ticketHash: "h".repeat(43), ...old },
    { id: "cfm-bbbbbbbbbbbb", isAnonymous: false, studentId: "stu-x", studentName: "طالب قديم مسمّى", studentNumber: "2024001", ticketHash: null, ...old, subject: "مسمّاة قديمة" },
  ];
  const migrated10 = storage.migrateStored(v9);
  const m10 = migrated10?.confidentialMessages ?? [];
  check("ترحيل 9 ← 10: تُحذف isAnonymous وticketHash من كل الرسائل", migrated10 !== null && migrated10.meta.schemaVersion === 11 && m10.length === 2 && m10.every((m) => !("isAnonymous" in m) && !("ticketHash" in m)), m10);
  check("المجهولة القديمة تبقى باسم عام بلا هوية، والمسمّاة تحتفظ باسمها ورقمها", m10[0]?.studentName === LEGACY_ANONYMOUS_NAME && m10[0]?.studentId === null && m10[1]?.studentName === "طالب قديم مسمّى" && m10[1]?.studentNumber === "2024001" && m10[1]?.studentId === "stu-x");
  check("سلامة الرسائل بعد الترحيل نظيفة (المجهولة القديمة مسموحة باسمها العام فقط)", confidentialProblems({ confidentialMessages: m10 }).length === 0, confidentialProblems({ confidentialMessages: m10 }));

  section("⑨ رمز رئيس القسم: لا رمز افتراضي، قوة إلزامية، وقفل بعد التخمين");
  const saved = process.env.EDUMASTER_DEPT_HEAD_CODE;
  const deptHeadLib = await import("../src/lib/deptHead");
  const rateLimit = await import("../src/lib/rateLimit");
  rateLimit.resetRateLimitsForTests();
  const roleOf = async (id: string) => (await storage.getDatabase()).users.find((u) => u.id === id)?.role;
  const promote = (cookie: string, code: string, ip?: string) => call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie, body: { code }, ip });

  delete process.env.EDUMASTER_DEPT_HEAD_CODE;
  const fresh = await googleSignIn("teacher.two@hebron.edu", "د. مدرس ثانٍ", "g-teacher-2");
  check("بلا متغير بيئة لا يوجد رمز افتراضي: الحالة unset والترقية معطَّلة", deptHeadLib.deptHeadCodeStatus() === "unset" && deptHeadLib.isDeptHeadPromotionEnabled() === false);
  check("بلا متغير بيئة يُخفى الزر (canActivateDeptHead=false)", (await me(fresh.token)).canActivateDeptHead === false);
  const noEnv1234 = await promote(fresh.token, "1234");
  check("بلا متغير بيئة: الرمز 1234 لا يرقّي ⇒ 503 dept_head_disabled", noEnv1234.status === 503 && noEnv1234.json.details?.code === "dept_head_disabled" && (await roleOf(fresh.user.id)) === "instructor", [noEnv1234.status, noEnv1234.json]);
  check("verifyDeptHeadCode ترفض أي قيمة حين تكون الترقية معطَّلة", deptHeadLib.verifyDeptHeadCode("1234") === false && deptHeadLib.verifyDeptHeadCode("") === false);

  const weakValues: Array<[string, string]> = [
    ["1234", "رمز 1234 القديم"],
    ["5678", "رمز قصير 5678"],
    ["   ", "مسافات فقط"],
    ["Ab1!xyz", "أقصر من 10 رموز"],
    ["1234567890123", "أرقام فقط"],
    ["aaaaaaaaaaaaaa", "حرف مكرر"],
    ["ababababababab", "أقل من 5 رموز مختلفة"],
    ["change-me-please-now", "قيمة نموذجية change-me"],
    ["your-secret-code-2026", "قيمة نموذجية your-secret"],
    ["password-password1", "قيمة تبدأ بـ password"],
  ];
  for (const [weak, label] of weakValues) {
    process.env.EDUMASTER_DEPT_HEAD_CODE = weak;
    rateLimit.resetRateLimitsForTests();
    const status = deptHeadLib.deptHeadCodeStatus();
    const reply = await promote(fresh.token, weak.trim() || "x");
    const expected = weak.trim() === "" ? "unset" : "weak";
    check(`قيمة ضعيفة (${label}) تُعطِّل الترقية: ${status} ⇒ 503 ولا ترقية`, status === expected && reply.status === 503 && reply.json.details?.code === "dept_head_disabled" && (await roleOf(fresh.user.id)) === "instructor" && (await me(fresh.token)).canActivateDeptHead === false, [status, reply.status, reply.json]);
  }

  process.env.EDUMASTER_DEPT_HEAD_CODE = "Hebron-Head-2026!x";
  rateLimit.resetRateLimitsForTests();
  check("رمز قوي من البيئة ⇒ ready ويظهر الزر", deptHeadLib.deptHeadCodeStatus() === "ready" && (await me(fresh.token)).canActivateDeptHead === true);
  const wrongCode = await promote(fresh.token, "anything-goes-here");
  check("رمز خاطئ ⇒ 403 bad_code ولا ترقية", wrongCode.status === 403 && wrongCode.json.details?.code === "bad_code" && (await roleOf(fresh.user.id)) === "instructor", [wrongCode.status, wrongCode.json]);
  const near = await promote(fresh.token, "Hebron-Head-2026!");
  check("رمز قريب (ناقص حرف) ⇒ 403 · و1234 ⇒ 403", near.status === 403 && (await promote(fresh.token, "1234")).status === 403);
  const sloppy = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: fresh.token, body: { code: "Hebron-Head-2026!x", extra: true } });
  check("حقل زائد في الجسم (strict) ⇒ 400 ولا ترقية", sloppy.status === 400 && (await roleOf(fresh.user.id)) === "instructor", [sloppy.status, sloppy.json]);
  const accepted = await promote(fresh.token, "Hebron-Head-2026!x");
  check("الرمز الصحيح من البيئة ⇒ 200 وdept_head والتوجيه /teacher", accepted.status === 200 && accepted.json.ok === true && accepted.json.user?.role === "dept_head" && accepted.json.redirect === "/teacher", [accepted.status, accepted.json]);
  check("الحساب صار dept_head في القاعدة", (await roleOf(fresh.user.id)) === "dept_head");
  check("الرمز لا يظهر أبداً في أي استجابة (me/الترقية)", !JSON.stringify(accepted.json).includes("Hebron-Head-2026") && !JSON.stringify(await me(cookieOf(accepted) as string)).includes("Hebron-Head-2026"));

  const outsiderTry = await promote(outsider.token, "Hebron-Head-2026!x");
  check("بريد غير جامعي لا يُرقّى حتى بالرمز الصحيح ⇒ 403 not_eligible", outsiderTry.status === 403 && outsiderTry.json.details?.code === "not_eligible" && (await roleOf(outsider.user.id)) === "instructor", [outsiderTry.status, outsiderTry.json]);
  const studentTry = await promote(student.token, "Hebron-Head-2026!x");
  check("الطالب لا يرقّي نفسه حتى بالرمز الصحيح ⇒ 403", studentTry.status === 403 && (await roleOf(student.user.id)) === "student", studentTry.status);
  check("بلا جلسة ⇒ 401", (await call(activateRoute.POST, "POST", "/api/auth/dept-head", { body: { code: "Hebron-Head-2026!x" } })).status === 401);

  rateLimit.resetRateLimitsForTests();
  const guessed = await googleSignIn("teacher.guess@hebron.edu", "د. مخمّن", "g-teacher-guess");
  const guessStatuses: number[] = [];
  for (let i = 0; i < 5; i += 1) guessStatuses.push((await promote(guessed.token, `wrong-guess-${i}-xxxxxxxx`)).status);
  const lockedRight = await promote(guessed.token, "Hebron-Head-2026!x");
  check("5 محاولات فاشلة (403 ×5) ثم الرمز الصحيح يُرفض بالقفل 429 locked", guessStatuses.every((code) => code === 403) && lockedRight.status === 429 && lockedRight.json.details?.code === "locked" && (await roleOf(guessed.user.id)) === "instructor", [guessStatuses, lockedRight.status, lockedRight.json]);

  rateLimit.resetRateLimitsForTests();
  const sameIp = "203.0.113.77";
  const bruteA = await googleSignIn("teacher.brute.a@hebron.edu", "د. أ", "g-brute-a");
  const bruteB = await googleSignIn("teacher.brute.b@hebron.edu", "د. ب", "g-brute-b");
  const bruteStatuses: number[] = [];
  for (let i = 0; i < 4; i += 1) bruteStatuses.push((await promote(bruteA.token, `bad-guess-a-${i}-xxxxxx`, sameIp)).status);
  for (let i = 0; i < 4; i += 1) bruteStatuses.push((await promote(bruteB.token, `bad-guess-b-${i}-xxxxxx`, sameIp)).status);
  for (let i = 0; i < 2; i += 1) bruteStatuses.push((await promote(bruteB.token, `bad-guess-c-${i}-xxxxxx`, sameIp)).status);
  const ipLocked = await promote(bruteB.token, "Hebron-Head-2026!x", sameIp);
  check("تخمين من عنوان واحد عبر حسابين يقفل العنوان بعد 10 فشل ⇒ 429 حتى بالرمز الصحيح", ipLocked.status === 429 && (await roleOf(bruteB.user.id)) === "instructor", [bruteStatuses, ipLocked.status, ipLocked.json]);
  rateLimit.resetRateLimitsForTests();

  const evilOrigin = await activateRoute.POST(new NextRequest("http://localhost:3000/api/auth/dept-head", { method: "POST", headers: { host: "localhost:3000", origin: "https://evil.example", "content-type": "application/json", cookie: `${auth.SESSION_COOKIE}=${(await googleSignIn("teacher.csrf@hebron.edu", "د. CSRF", "g-teacher-csrf")).token}` }, body: JSON.stringify({ code: "Hebron-Head-2026!x" }) }));
  check("طلب ترقية من أصل غريب (CSRF) ⇒ 403 ولا ترقية", evilOrigin.status === 403 && (await storage.getDatabase()).users.find((u) => u.email === "teacher.csrf@hebron.edu")?.role === "instructor");

  if (saved === undefined) delete process.env.EDUMASTER_DEPT_HEAD_CODE;
  else process.env.EDUMASTER_DEPT_HEAD_CODE = saved;
  rateLimit.resetRateLimitsForTests();

  /* ═════ ⑩ حذف الرسائل السرية نهائياً (رئيس القسم) ═════ */
  section("⑩ حذف الرسائل السرية نهائياً مع أرشفة (رئيس القسم فقط)");
  const confDelItem = confItemRoute as Record<string, unknown>;
  check("مساران للحذف: على القائمة (الكل) وعلى العنصر", typeof (confRoute as Record<string, unknown>).DELETE === "function" && typeof confDelItem.DELETE === "function");
  const dbBeforeDel = await storage.getDatabase();
  const delIds = dbBeforeDel.confidentialMessages.map((m) => m.id);
  const victimId = delIds.find((id) => dbBeforeDel.confidentialMessages.find((m) => m.id === id)?.replies.length) ?? delIds[0]!;
  const delOne = (id: string, cookie: string | null, bearer?: string) => call(confDelItem.DELETE, "DELETE", `/api/messages/confidential/${id}`, { cookie, id, bearer });
  const delAll = (cookie: string | null) => call((confRoute as Record<string, unknown>).DELETE, "DELETE", "/api/messages/confidential", { cookie });
  check("بلا جلسة ⇒ 401 (حذف واحد وحذف الكل)", (await delOne(victimId, null)).status === 401 && (await delAll(null)).status === 401);
  for (const [label, who] of [["طالب", student.token], ["طالب آخر", student2.token], ["مدرس عادي", outsider.token], ["ضمان الجودة", qa.token]] as const) {
    check(`${label}: حذف رسالة سرية ⇒ 403 (واحد وكل الوارد)`, (await delOne(victimId, who)).status === 403 && (await delAll(who)).status === 403);
  }
  check("رمز الإدارة البرمجي ⇒ 403", (await delOne(victimId, null, process.env.EDUMASTER_ADMIN_TOKEN)).status === 403);
  check("لم يُحذف شيء بعد كل المحاولات المرفوضة", (await storage.getDatabase()).confidentialMessages.length === delIds.length);
  check("معرّف ملغّم ⇒ 404 · معرّف غير موجود ⇒ 404", (await delOne("../../etc", head.token)).status === 404 && (await delOne("cfm-000000000000", head.token)).status === 404);
  const wrongPermit = await storage.updateDatabase((draft) => void (draft.confidentialMessages = draft.confidentialMessages.filter((m) => m.id !== victimId)), { removableConfidentialIds: new Set(["cfm-ffffffffffff"]) }).then(() => null, (error: unknown) => String((error as Error).message));
  check("التصريح بمعرّف آخر لا يفتح حذف هذه الرسالة (الحارس يرفض)", !!wrongPermit && wrongPermit.includes("غير قابل للحذف"), wrongPermit);
  const noPermit = await storage.updateDatabase((draft) => void (draft.confidentialMessages = [])).then(() => null, (error: unknown) => String((error as Error).message));
  check("الحذف من الكود بلا تصريح ما زال مرفوضاً (الإلحاق فقط)", !!noPermit && noPermit.includes("غير قابل للحذف"), noPermit);

  const archiveDirRoles = path.join(process.env.EDUMASTER_DATA_DIR as string, "message-archive");
  const archivedConfidential = (): Array<{ id: string; text: string; replies: unknown[]; studentName: string }> =>
    (fs.existsSync(archiveDirRoles) ? fs.readdirSync(archiveDirRoles).filter((name) => name.startsWith("deleted-confidential-messages-")) : []).flatMap(
      (name) => (JSON.parse(fs.readFileSync(path.join(archiveDirRoles, name), "utf8")) as { confidentialMessages: Array<{ id: string; text: string; replies: unknown[]; studentName: string }> }).confidentialMessages,
    );
  const victimBefore = dbBeforeDel.confidentialMessages.find((m) => m.id === victimId)!;
  const one = await delOne(victimId, head.token);
  check("رئيس القسم يحذف رسالة واحدة ⇒ 200 وdeleted=1 مع عدّاد جديد", one.status === 200 && one.json.deleted === 1 && typeof one.json.newCount === "number", one.json);
  const inboxAfterOne = await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: head.token });
  check("اختفت من صندوقه وحدها ولا تعود", inboxAfterOne.json.messages.length === delIds.length - 1 && !inboxAfterOne.json.messages.some((m: { id: string }) => m.id === victimId));
  check("اختفت من «رسائلي» عند الطالب أيضاً", !(await call(confRoute.GET, "GET", "/api/messages/confidential?mine=1", { cookie: student.token })).json.messages.some((m: { id: string }) => m.id === victimId));
  const archivedOne = archivedConfidential();
  check("أُرشفت نسخة كاملة (النص والردود واسم الطالب) قبل الحذف", archivedOne.length === 1 && archivedOne[0]!.id === victimId && archivedOne[0]!.text === victimBefore.text && archivedOne[0]!.replies.length === victimBefore.replies.length && archivedOne[0]!.studentName === victimBefore.studentName, archivedOne);
  check("حذفها مرة ثانية ⇒ 404", (await delOne(victimId, head.token)).status === 404);
  check("فحص السلامة نظيف بعد الحذف", integrity.validateDatabase(await storage.getDatabase()).errors === 0);
  const allDel = await delAll(head.token);
  check("«حذف الكل» ⇒ 200 وdeleted = عدد المتبقي وnewCount=0", allDel.status === 200 && allDel.json.deleted === delIds.length - 1 && allDel.json.newCount === 0, allDel.json);
  const inboxAfterAll = await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: head.token });
  check("الوارد السري فارغ في الواجهة وفي القاعدة", inboxAfterAll.json.messages.length === 0 && (await storage.getDatabase()).confidentialMessages.length === 0);
  const archivedIds = archivedConfidential().map((m) => m.id);
  check("أُرشفت نسخ كل المحذوف", delIds.every((id) => archivedIds.includes(id)) && archivedIds.length === delIds.length, archivedIds);
  check("حذف الكل مرة ثانية آمن (deleted=0)", (await delAll(head.token)).json.deleted === 0);
  check("فحص السلامة نظيف بعد حذف الكل", integrity.validateDatabase(await storage.getDatabase()).errors === 0);
  const student4 = await googleSignIn("student.four@gmail.com", "طالب رابع", "g-student-4");
  const afterSend = await call(confRoute.POST, "POST", "/api/messages/confidential", { cookie: student4.token, body: { subject: "بعد الحذف", text: "رسالة جديدة بعد حذف كل الوارد السري للتحقق." } });
  check("رسالة جديدة بعد الحذف الكامل تصل وتظهر لرئيس القسم", afterSend.status === 201 && (await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: head.token })).json.messages.length === 1);

  /* ═════ ⑪ العودة من رئيس قسم إلى دكتور عادي بلا كود ═════ */
  section("⑪ العودة إلى دكتور عادي بلا كود (DELETE /api/auth/dept-head)");
  process.env.EDUMASTER_DEPT_HEAD_CODE = "Hebron-Head-2026!x";
  rateLimit.resetRateLimitsForTests();
  const revertCall = (cookie: string | null) => call(activateRoute.DELETE, "DELETE", "/api/auth/dept-head", { cookie });
  check("الزر يظهر لرئيس قسم حقيقي ببريد الجامعة فقط", (await me(listed.token)).canRevertDeptHead === true && (await me(outsider.token)).canRevertDeptHead === false && (await me(student.token)).canRevertDeptHead === false);
  check("بلا جلسة ⇒ 401", (await revertCall(null)).status === 401);
  check("مدرس عادي ⇒ 403 · طالب ⇒ 403 · ضمان الجودة ⇒ 403", (await revertCall(outsider.token)).status === 403 && (await revertCall(student.token)).status === 403 && (await revertCall(qa.token)).status === 403);
  const { NextRequest: Req } = await import("next/server");
  const evil = await activateRoute.DELETE(new Req("http://localhost:3000/api/auth/dept-head", { method: "DELETE", headers: { host: "localhost:3000", origin: "https://evil.example", cookie: `${auth.SESSION_COOKIE}=${listed.token}` } }));
  check("طلب من أصل غريب (CSRF) ⇒ 403 ولا تغيير", evil.status === 403 && (await storage.getDatabase()).users.find((u) => u.id === listed.user.id)?.role === "dept_head");
  await storage.updateDatabase((draft) => void (draft.users.find((u) => u.id === outsider.user.id)!.role = "dept_head"));
  const oddHead = await auth.userFromToken(auth.createSessionToken((await storage.getDatabase()).users.find((u) => u.id === outsider.user.id)!).token);
  const oddToken = auth.createSessionToken(oddHead!).token;
  const oddReply = await revertCall(oddToken);
  check("رئيس قسم ببريد غير جامعي لا يستطيع العودة (لن يقدر على إعادة التفعيل) ⇒ 403 not_revertible", oddReply.status === 403 && oddReply.json.details?.code === "not_revertible" && (await me(oddToken)).canRevertDeptHead === false, oddReply.json);
  await storage.updateDatabase((draft) => void (draft.users.find((u) => u.id === outsider.user.id)!.role = "instructor"));

  const headTeacherId = listed.user.teacherId;
  const reverted = await revertCall(listed.token);
  const revertedCookie = cookieOf(reverted);
  check("العودة ⇒ 200 والدور instructor والتوجيه /teacher", reverted.status === 200 && reverted.json.ok === true && reverted.json.user?.role === "instructor" && reverted.json.redirect === "/teacher", reverted.json);
  check("الدور في القاعدة instructor وسجل المدرس باقٍ", (await storage.getDatabase()).users.find((u) => u.id === listed.user.id)?.role === "instructor" && (await storage.getDatabase()).users.find((u) => u.id === listed.user.id)?.teacherId === headTeacherId);
  check("الجلسة أُعيد توقيعها فوراً بالدور الجديد (بلا خروج ودخول)", revertedCookie !== null && (await auth.userFromToken(revertedCookie))?.role === "instructor");
  check("كوكي الجلسة HttpOnly وSameSite=Lax", reverted.headers.getSetCookie().some((line) => /HttpOnly/i.test(line) && /SameSite=lax/i.test(line)));
  check("الجلسة القديمة (dept_head) لم تعد صالحة", (await auth.userFromToken(listed.token)) === null);
  check("فقد صلاحية الرسائل السرية فوراً (403)", (await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: revertedCookie })).status === 403 && (await call(confItemRoute.PATCH, "PATCH", "/api/messages/confidential/cfm-aaaaaaaaaaaa", { cookie: revertedCookie, body: { action: "read" } })).status === 403);
  check("وما زال مدرساً عادياً يصل مسارات المدرس (الأسئلة)", (await call(activateRoute.DELETE, "DELETE", "/api/auth/dept-head", { cookie: revertedCookie })).status === 403 && (await me(revertedCookie as string)).role === "instructor");
  check("وعادت إمكانية الترقية بالكود (canActivateDeptHead)", (await me(revertedCookie as string)).canActivateDeptHead === true && (await me(revertedCookie as string)).canRevertDeptHead === false);
  const reactivated = await call(activateRoute.POST, "POST", "/api/auth/dept-head", { cookie: revertedCookie, body: { code: "Hebron-Head-2026!x" } });
  check("الترقية مجدداً بالرمز ممكنة بعد العودة ⇒ 200 dept_head", reactivated.status === 200 && reactivated.json.user?.role === "dept_head", reactivated.json);
  const againCookie = cookieOf(reactivated);
  check("ويعود صندوق الرسائل السرية للعمل (200)", (await call(confRoute.GET, "GET", "/api/messages/confidential", { cookie: againCookie })).status === 200);
  const backAgain = await revertCall(againCookie);
  check("وتتكرر العودة بنجاح (دورة كاملة)", backAgain.status === 200 && backAgain.json.user?.role === "instructor");
  const relogin = await googleSignIn("listed.head@hebron.edu", "د. رئيس مُدرج", "g-head-1");
  check("بريد مُدرج في EDUMASTER_DEPT_HEAD_EMAILS يعود رئيس قسم عند دخول Google جديد (سلوك موثَّق)", relogin.user.role === "dept_head");

  /* ═════ ⑫ الواجبات: الأدوار والملكية وعضوية المجموعة ═════ */
  section("⑫ الواجبات: كل المسارات محمية بـ requireRole، والملكية والعضوية وقراءة رئيس القسم");
  const routeFiles = ["src/app/api/assignments/route.ts", "src/app/api/assignments/[id]/route.ts", "src/app/api/assignments/[id]/submit/route.ts", "src/app/api/assignments/[id]/submissions/[submissionId]/route.ts", "src/app/api/assignments/summary/route.ts", "src/app/api/assignment-files/[fileId]/route.ts", "src/app/api/uploads/[id]/route.ts"];
  check("كل مسارات الواجبات والرفع تبدأ بـ requireRole", routeFiles.every((file) => fs.readFileSync(path.join(process.cwd(), file), "utf8").includes("requireRole(")), routeFiles.filter((file) => !fs.readFileSync(path.join(process.cwd(), file), "utf8").includes("requireRole(")));
  const accessLib = await import("../src/lib/assignmentAccess");
  /* قاعدة تركيبية صغيرة: دالة الصلاحيات لا تقرأ إلا المدرسين والمجموعات (لا تعتمد على بيانات التجربة). */
  const synthetic = {
    teachers: [
      { id: "t-owner", departmentId: "dep-a" },
      { id: "t-peer", departmentId: "dep-a" },
      { id: "t-far", departmentId: "dep-b" },
    ],
    sections: [{ id: "sec-a", teacherId: "t-owner", studentIds: ["stu-1", "stu-2"], deletedAt: null }],
    users: [],
    assignments: [],
    assignmentSubmissions: [],
  };
  const asg = { id: "asg-roles-check", sectionId: "sec-a", courseId: "c", teacherId: "t-owner" } as never;
  const level = (role: string, extra: Record<string, unknown>, db: unknown = synthetic) => accessLib.assignmentAccess(db as never, { kind: "user", user: { id: "u", role, ...extra } } as never, asg);
  check("مدرس الواجب ⇒ owner", level("instructor", { teacherId: "t-owner", studentId: null }) === "owner");
  check("مدرس آخر بنفس القسم ⇒ لا وصول", level("instructor", { teacherId: "t-peer", studentId: null }) === null);
  check("رئيس القسم (نفس القسم) ⇒ department للقراءة", level("dept_head", { teacherId: "t-peer", studentId: null }) === "department");
  check("رئيس قسم من قسم آخر ⇒ لا وصول", level("dept_head", { teacherId: "t-far", studentId: null }) === null);
  check("طالب عضو في المجموعة ⇒ student", level("student", { studentId: "stu-1", teacherId: null }) === "student");
  check("طالب ليس في المجموعة ⇒ لا وصول", level("student", { studentId: "stu-9", teacherId: null }) === null);
  check("ضمان الجودة ⇒ لا وصول", level("qa_admin", { teacherId: null, studentId: null }) === null);
  check("رمز البرمجة (token) ⇒ department (قراءة)", accessLib.assignmentAccess(synthetic as never, { kind: "token" } as never, asg) === "department");
  check("مجموعة محذوفة (deletedAt) تُسقط وصول الطالب", level("student", { studentId: "stu-1", teacherId: null }, { ...synthetic, sections: [{ ...synthetic.sections[0], deletedAt: "2026-01-01T00:00:00.000Z" }] }) === null);
  const sub = { id: "sub-1", studentId: "stu-1" } as never;
  const subLevel = (role: string, extra: Record<string, unknown>) => accessLib.submissionAccess(synthetic as never, { kind: "user", user: { id: "u", role, ...extra } } as never, asg, sub);
  check("تسليم الطالب: صاحبه فقط من الطلبة، والمدرس owner، ورئيس القسم قراءة", subLevel("student", { studentId: "stu-1", teacherId: null }) === "student" && subLevel("student", { studentId: "stu-2", teacherId: null }) === null && subLevel("instructor", { teacherId: "t-owner", studentId: null }) === "owner" && subLevel("dept_head", { teacherId: "t-peer", studentId: null }) === "department");
  const sqlText = (await import("../src/lib/db/pgSchema")).fullSqlScript();
  check("جداول الواجبات والأجزاء server-only: بلا سياسة قراءة للدور المقيَّد (edumaster_reader)", !sqlText.split("\n").some((line) => /edumaster_reader/.test(line) && /assignment|upload_chunks/i.test(line)));
  check("جدول ملفات الواجبات وأجزاء الرفع بأمان RLS وFORCE", /ALTER TABLE edumaster_assignment_files ENABLE ROW LEVEL SECURITY/.test(sqlText) && /ALTER TABLE edumaster_upload_chunks FORCE ROW LEVEL SECURITY/.test(sqlText));

  console.log(`\nالنتيجة: ${passed} نجحت، ${failed} فشلت`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
