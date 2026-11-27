/**
 * فحص المصادقة والصلاحيات (المرحلة 5) — يستدعي معالجات الـ API مباشرة بلا خادم HTTP.
 *   - التجزئة (scrypt) والتوقيع (HMAC-SHA256) وخصائص ملف الارتباط
 *   - تسجيل الدخول بكلمة المرور (للحسابات التي ينشئها المسؤول بالسكربت) والخروج والحسابات التجريبية
 *     (الدخول وإنشاء الحساب عبر Google وأكواد المجموعات في verify-groups.ts)
 *   - حماية المسارات بالأدوار الثلاثة + الرمز البرمجي + الطلبات المجهولة
 *   - عزل بيانات الطلبة (لا وصول لبيانات طالب آخر) وملكية المدرس لمساقاته
 * التشغيل: npm run verify:auth  (يعمل على مجلد بيانات مؤقت ولا يلمس .data)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-auth-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-auth-secret-0123456789abcdef";
process.env.EDUMASTER_ADMIN_TOKEN = "verify-admin-token-123456";
process.env.EDUMASTER_DEMO_MODE = "true";
delete process.env.EDUMASTER_STORAGE;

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
  json: Record<string, unknown>;
  cookie: string | null;
  setCookie: string | null;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const permissions = await import("../src/lib/permissions");

  const login = await import("../src/app/api/auth/login/route");
  const logout = await import("../src/app/api/auth/logout/route");
  const me = await import("../src/app/api/auth/me/route");
  const demo = await import("../src/app/api/auth/demo/route");
  const sessionRoute = await import("../src/app/api/session/route");
  const stateRoute = await import("../src/app/api/state/route");
  const bootstrapRoute = await import("../src/app/api/teacher/bootstrap/route");
  const studentsRoute = await import("../src/app/api/teacher/students/route");
  const questionsRoute = await import("../src/app/api/questions/route");
  const scopeRoute = await import("../src/app/api/lectures/[id]/scope/route");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");
  const generateRoute = await import("../src/app/api/ai/generate/route");
  const statusRoute = await import("../src/app/api/ai/status/route");
  const evaluateRoute = await import("../src/app/api/ai/evaluate/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");
  const nourRoute = await import("../src/app/api/student/session/route");
  const remedialRoute = await import("../src/app/api/student/remedial/route");
  const verificationRoute = await import("../src/app/api/student/verification/route");

  let counter = 0;
  async function call(
    handler: (request: InstanceType<typeof NextRequest>, context?: never) => Promise<Response>,
    method: string,
    url: string,
    options: { body?: unknown; cookie?: string | null; headers?: Record<string, string>; ip?: string; context?: unknown } = {},
  ): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = {
      host: "localhost:3000",
      "x-forwarded-for": options.ip ?? `10.${(counter >> 8) & 255}.${counter & 255}.7`,
      ...(options.headers ?? {}),
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && !headers.origin) headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const request = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const response = await (handler as (r: unknown, c?: unknown) => Promise<Response>)(request, options.context);
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw: text };
    }
    const setCookie = response.headers.get("set-cookie");
    const match = setCookie?.match(new RegExp(`${auth.SESSION_COOKIE}=([^;]*)`));
    return { status: response.status, json: parsed, cookie: match?.[1] ? decodeURIComponent(match[1]) : null, setCookie };
  }
  const ctx = (id: string): unknown => ({ params: Promise.resolve({ id }) });

  /* ════════════ 1) التجزئة والتوقيع ════════════ */
  section("1) تجزئة كلمات المرور والتوقيع");
  const hashA = await auth.hashPassword("Passw0rd-Test");
  const hashB = await auth.hashPassword("Passw0rd-Test");
  check("التجزئة بصيغة scrypt$N$r$p$salt$hash", /^scrypt\$16384\$8\$1\$[\w-]+\$[\w-]+$/.test(hashA), hashA);
  check("ملح عشوائي: تجزئتان لنفس الكلمة مختلفتان", hashA !== hashB);
  check("لا تحوي التجزئة كلمة المرور نصاً", !hashA.includes("Passw0rd"));
  check("verifyPassword: الكلمة الصحيحة", await auth.verifyPassword("Passw0rd-Test", hashA));
  check("verifyPassword: كلمة خاطئة", !(await auth.verifyPassword("passw0rd-test", hashA)));
  check("verifyPassword: تجزئة تالفة/فارغة ترفض", !(await auth.verifyPassword("x", "")) && !(await auth.verifyPassword("x", "scrypt$1$1$1$a$b")));
  check("سياسة كلمة المرور: قصيرة", auth.validatePassword("a1") !== null);
  check("سياسة كلمة المرور: بلا رقم", auth.validatePassword("abcdefghij") !== null);
  check("سياسة كلمة المرور: بلا حرف", auth.validatePassword("1234567890") !== null);
  check("سياسة كلمة المرور: مقبولة", auth.validatePassword("Strong-Pass-9") === null);
  check("الأرقام العربية تُطبَّع إلى لاتينية", auth.normalizeDigits("٢٠٢٣٠٠٠١") === "20230001");

  const db0 = await storage.getDatabase();
  const layanUser = db0.users.find((user) => user.id === "usr-demo-layan");
  const samiUser = db0.users.find((user) => user.id === "usr-demo-sami");
  const munaUser = db0.users.find((user) => user.id === "usr-demo-muna");
  if (!layanUser || !samiUser || !munaUser) throw new Error("حسابات العرض غير موجودة في بيانات الانطلاق");
  check("حسابات العرض بلا تجزئة كلمة مرور", db0.users.filter((user) => user.demo).every((user) => user.passwordHash === ""));
  check("ثلاثة أدوار موجودة في الحسابات", ["student", "instructor", "qa_admin"].every((role) => db0.users.some((user) => user.role === role)));

  const goodToken = auth.createSessionToken(layanUser).token;
  check("رمز الجلسة صالح", auth.verifySessionToken(goodToken) !== null);
  const [payloadPart, sigPart] = goodToken.split(".") as [string, string];
  const forged = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Record<string, unknown>;
  forged.role = "instructor";
  const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sigPart}`;
  check("رمز بحمولة معدَّلة (رفع الدور) مرفوض", auth.verifySessionToken(forgedToken) === null);
  check("رمز بتوقيع مبتور مرفوض", auth.verifySessionToken(`${payloadPart}.${sigPart.slice(0, -2)}`) === null);
  check("رمز بلا توقيع مرفوض", auth.verifySessionToken(payloadPart) === null);
  check("رمز منتهي الصلاحية مرفوض", auth.verifySessionToken(auth.createSessionToken(layanUser, Date.now() - 40 * 86_400_000).token) === null);
  check("userFromToken يعيد صاحب الرمز", (await auth.userFromToken(goodToken))?.id === layanUser.id);
  check("userFromToken يرفض رمزاً مزوَّراً", (await auth.userFromToken(forgedToken)) === null);

  /* ════════════ 2) حسابات يُنشئها المسؤول (كلمة مرور) ════════════ */
  section("2) حسابات الطلبة المُنشأة بالسكربت (كما يفعل npm run user:create)");
  /** يحاكي create-user.ts: سجل طالب + حساب بتجزئة scrypt + عضوية في شعبة. */
  async function provisionStudent(spec: { name: string; number: string; email: string; sectionId: string; password: string }): Promise<void> {
    const hash = await auth.hashPassword(spec.password);
    const email = auth.normalizeEmail(spec.email);
    const number = auth.normalizeDigits(spec.number);
    await storage.updateDatabase((draft) => {
      const section = draft.sections.find((item) => item.id === spec.sectionId);
      if (!section) throw new Error("شعبة غير موجودة");
      const studentId = `stu-${number}`;
      draft.students.push({ id: studentId, name: spec.name, email, studentNumber: number, sectionIds: [section.id], enrolledAt: new Date().toISOString(), learnerProfile: "developing" });
      section.studentIds.push(studentId);
      draft.users.push({
        id: `usr-${number}`,
        role: "student",
        email,
        studentNumber: number,
        displayName: spec.name,
        studentId,
        teacherId: null,
        departmentId: null,
        passwordHash: hash,
        demo: false,
        disabled: false,
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      });
    });
  }

  const newStudent = { fullName: "نور الدين حداد", studentNumber: "٢٠٢٥١٢٣٤٥", email: "Noor.Haddad@Uni.edu", sectionId: "sec-ds-1", password: "Secure-Pass-77" };
  await provisionStudent({ name: newStudent.fullName, number: newStudent.studentNumber, email: newStudent.email, sectionId: newStudent.sectionId, password: newStudent.password });
  const after = await storage.getDatabase();
  const createdUser = after.users.find((user) => user.email === "noor.haddad@uni.edu");
  check("الحساب محفوظ بالبريد مطبَّعاً (أحرف صغيرة)", createdUser !== undefined);
  check("الرقم الجامعي العربي حُفظ لاتينياً", createdUser?.studentNumber === "202512345", createdUser?.studentNumber);
  check("كلمة المرور مجزَّأة (scrypt) لا نصية", Boolean(createdUser?.passwordHash.startsWith("scrypt$")) && !JSON.stringify(after.users).includes("Secure-Pass-77"));
  check("القاعدة سليمة بعد إنشاء الحساب", (await import("../src/lib/integrity")).validateDatabase(after).errors === 0);

  /* ════════════ 3) الدخول والخروج ════════════ */
  section("3) تسجيل الدخول والخروج");
  const byEmail = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "noor.haddad@uni.edu", password: newStudent.password } });
  check("دخول بالبريد ⇒ 200", byEmail.status === 200 && byEmail.cookie !== null, byEmail.json);
  const byEmailCaps = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "  Noor.Haddad@UNI.edu ", password: newStudent.password } });
  check("البريد غير حساس لحالة الأحرف والمسافات", byEmailCaps.status === 200);
  const byNumber = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "٢٠٢٥١٢٣٤٥", password: newStudent.password } });
  check("دخول بالرقم الجامعي (حتى بأرقام عربية) ⇒ 200", byNumber.status === 200, byNumber.json);
  check("ملف الارتباط: HttpOnly", /HttpOnly/i.test(byEmail.setCookie ?? ""), byEmail.setCookie);
  check("ملف الارتباط: SameSite=Lax", /SameSite=lax/i.test(byEmail.setCookie ?? ""), byEmail.setCookie);
  check("ملف الارتباط: Path=/", /Path=\//i.test(byEmail.setCookie ?? ""));
  check("لا Secure على HTTP العادي", !/;\s*Secure/i.test(byEmail.setCookie ?? ""));
  check("الاستجابة بلا تجزئة", !JSON.stringify(byEmail.json).includes("scrypt$") && !JSON.stringify(byEmail.json).includes("passwordHash"));
  check("الاستجابة تذكر الدور والتوجيه", (byEmail.json.user as { role?: string } | undefined)?.role === "student" && byEmail.json.redirect === "/student");
  const wrongPassword = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "noor.haddad@uni.edu", password: "Wrong-Pass-1" } });
  const unknownUser = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "ghost@uni.edu", password: "Wrong-Pass-1" } });
  check("كلمة مرور خاطئة ⇒ 401", wrongPassword.status === 401 && wrongPassword.cookie === null);
  check("مستخدم غير موجود ⇒ 401 بنفس الرسالة (لا تعداد حسابات)", unknownUser.status === 401 && unknownUser.json.error === wrongPassword.json.error);
  const demoByPassword = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "usr-demo-layan", password: "" } });
  const demoByEmail = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: layanUser.email, password: "anything1" } });
  check("حساب العرض لا يُفتح بكلمة مرور ⇒ 401", demoByPassword.status === 400 || demoByPassword.status === 401);
  check("حساب العرض عبر البريد وأي كلمة ⇒ 401", demoByEmail.status === 401);
  check("جسم فارغ ⇒ 400", (await call(login.POST as never, "POST", "/api/auth/login", { body: {} })).status === 400);
  check("أصل مختلف في الدخول ⇒ 403", (await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "a@b.co", password: "x" }, headers: { origin: "http://evil.example" } })).status === 403);

  const noorCookie = byEmail.cookie as string;
  const meOk = await call(me.GET as never, "GET", "/api/auth/me", { cookie: noorCookie });
  const meUser = meOk.json.user as { role: string; permissions: Array<{ code: string }>; studentId: string } | undefined;
  check("GET /api/auth/me ⇒ المستخدم والدور", meOk.status === 200 && meUser?.role === "student");
  check("me يعرض صلاحيات الطالب فقط", Boolean(meUser?.permissions.some((item) => item.code === "learn:nour")) && !meUser?.permissions.some((item) => item.code === "manage:lectures"));
  check("me لا يسرّب التجزئة", !JSON.stringify(meOk.json).includes("scrypt$") && !JSON.stringify(meOk.json).includes("passwordHash"));
  check("me بلا جلسة ⇒ 401", (await call(me.GET as never, "GET", "/api/auth/me")).status === 401);
  const tamperedCookie = `${noorCookie.slice(0, -3)}${noorCookie.endsWith("AAA") ? "BBB" : "AAA"}`;
  check("ملف ارتباط معدَّل ⇒ 401", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: tamperedCookie })).status === 401);
  const out = await call(logout.POST as never, "POST", "/api/auth/logout", { cookie: noorCookie });
  check("logout يمسح الملف (Max-Age=0)", out.status === 200 && /Max-Age=0/i.test(out.setCookie ?? ""), out.setCookie);
  check("logout يحتفظ بخصائص HttpOnly", /HttpOnly/i.test(out.setCookie ?? ""));
  check("بعد الخروج بلا ملف ⇒ 401", (await call(me.GET as never, "GET", "/api/auth/me")).status === 401);

  const limitedIp = "192.0.2.99";
  let limited = 0;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const reply = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "brute@uni.edu", password: "Wrong-Pass-1" }, ip: limitedIp });
    if (reply.status === 429) limited += 1;
  }
  check("تحديد المعدل يقطع المحاولات المتكررة (429)", limited >= 1, limited);

  /* ════════════ 4) الحسابات التجريبية ════════════ */
  section("4) الدخول السريع بالحسابات التجريبية");
  const demoList = await call(demo.GET as never, "GET", "/api/auth/demo");
  const accounts = (demoList.json.accounts ?? []) as Array<{ userId: string; role: string }>;
  check("خمس بطاقات: ثلاثة طلبة + مدرس + ضمان جودة", accounts.length === 5 && accounts.filter((item) => item.role === "student").length === 3);
  check("البطاقات تضم ليان وأحمد وسامي ومنى", ["usr-demo-layan", "usr-demo-ahmad", "usr-demo-sami", "usr-demo-muna"].every((id) => accounts.some((item) => item.userId === id)));

  async function demoLogin(userId: string): Promise<string> {
    const reply = await call(demo.POST as never, "POST", "/api/auth/demo", { body: { accountId: userId } });
    if (reply.status !== 200 || !reply.cookie) throw new Error(`فشل الدخول التجريبي ${userId}: ${JSON.stringify(reply.json)}`);
    return reply.cookie;
  }
  const layan = await demoLogin("usr-demo-layan");
  const ahmad = await demoLogin("usr-demo-ahmad");
  const sami = await demoLogin("usr-demo-sami");
  const muna = await demoLogin("usr-demo-muna");
  const noor = (await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "noor.haddad@uni.edu", password: newStudent.password } })).cookie as string;
  const roleOf = async (cookie: string): Promise<string> => ((await call(me.GET as never, "GET", "/api/auth/me", { cookie })).json.user as { role: string }).role;
  check("ليان ⇒ student", (await roleOf(layan)) === "student");
  check("أحمد ⇒ student", (await roleOf(ahmad)) === "student");
  check("د. سامي ⇒ instructor", (await roleOf(sami)) === "instructor");
  check("منى ⇒ qa_admin", (await roleOf(muna)) === "qa_admin");
  check("حساب عرض غير موجود ⇒ 404", (await call(demo.POST as never, "POST", "/api/auth/demo", { body: { accountId: "usr-nope" } })).status === 404);
  check("الدخول التجريبي بحساب حقيقي مرفوض ⇒ 404", (await call(demo.POST as never, "POST", "/api/auth/demo", { body: { accountId: createdUser?.id ?? "x" } })).status === 404);

  /* ════════════ 5) الطلبات المجهولة ════════════ */
  section("5) بلا هوية ⇒ 401");
  const anonymous: Array<[string, Promise<Reply>]> = [
    ["GET /api/session", call(sessionRoute.GET as never, "GET", "/api/session")],
    ["GET /api/state", call(stateRoute.GET as never, "GET", "/api/state")],
    ["POST /api/state (reset)", call(stateRoute.POST as never, "POST", "/api/state", { body: { action: "reset" } })],
    ["PUT /api/state", call(stateRoute.PUT as never, "PUT", "/api/state", { body: {} })],
    ["PATCH /api/state", call(stateRoute.PATCH as never, "PATCH", "/api/state", { body: { collection: "lectures", remove: ["x"] } })],
    ["GET /api/teacher/bootstrap", call(bootstrapRoute.GET as never, "GET", "/api/teacher/bootstrap")],
    ["GET /api/teacher/students", call(studentsRoute.GET as never, "GET", "/api/teacher/students")],
    ["GET /api/questions", call(questionsRoute.GET as never, "GET", "/api/questions")],
    ["POST /api/questions", call(questionsRoute.POST as never, "POST", "/api/questions", { body: { ids: ["q"], action: "approve" } })],
    ["PUT /api/lectures/:id/scope", call(scopeRoute.PUT as never, "PUT", "/api/lectures/lec-ds-1/scope", { body: { clear: true }, context: ctx("lec-ds-1") })],
    ["POST /api/lectures/upload", call(uploadRoute.POST as never, "POST", "/api/lectures/upload", { body: {} })],
    ["POST /api/ai/generate", call(generateRoute.POST as never, "POST", "/api/ai/generate", { body: { conceptId: "x" } })],
    ["POST /api/ai/status", call(statusRoute.POST as never, "POST", "/api/ai/status", { body: {} })],
    ["POST /api/ai/evaluate", call(evaluateRoute.POST as never, "POST", "/api/ai/evaluate", { body: { conceptId: "x", answer: "y" } })],
    ["GET /api/student/overview", call(overviewRoute.GET as never, "GET", "/api/student/overview")],
    ["GET /api/student/session", call(nourRoute.GET as never, "GET", "/api/student/session?studentId=stu-layan&conceptId=x")],
    ["POST /api/student/session", call(nourRoute.POST as never, "POST", "/api/student/session", { body: { action: "start", studentId: "stu-layan", conceptId: "x" } })],
    ["GET /api/student/remedial", call(remedialRoute.GET as never, "GET", "/api/student/remedial?studentId=stu-layan&planId=x")],
    ["POST /api/student/verification", call(verificationRoute.POST as never, "POST", "/api/student/verification", { body: { action: "start", studentId: "stu-layan", planId: "x" } })],
  ];
  for (const [name, pending] of anonymous) {
    const reply = await pending;
    check(`${name} ⇒ 401`, reply.status === 401, reply.status);
  }
  const wrongToken = await call(stateRoute.GET as never, "GET", "/api/state?view=full", { headers: { authorization: "Bearer not-the-token" } });
  check("رمز برمجي خاطئ ⇒ 401", wrongToken.status === 401);

  /* ════════════ 6) الطالب ⇒ لا صلاحيات تدريس ════════════ */
  section("6) الطالب لا يصل إلى مسارات المدرس/الإدارة");
  const dbNow = await storage.getDatabase();
  const dsLecture = dbNow.lectures.find((lecture) => lecture.courseId === "course-ds" || lecture.courseId.includes("ds")) ?? dbNow.lectures[0];
  const otherLecture = dbNow.lectures.find((lecture) => dbNow.sections.some((section) => section.courseId === lecture.courseId && section.teacherId !== "tch-sami"));
  const ownLecture = dbNow.lectures.find((lecture) => dbNow.sections.some((section) => section.courseId === lecture.courseId && section.teacherId === "tch-sami") && lecture.approvedPageRange);
  if (!dsLecture || !otherLecture || !ownLecture?.approvedPageRange) throw new Error("لم تُوجد محاضرات كافية في بيانات الانطلاق");
  const ownRange = ownLecture.approvedPageRange;
  const someQuestion = dbNow.questions.find((question) => question.courseId === ownLecture.courseId);
  const otherQuestion = dbNow.questions.find((question) => question.courseId === otherLecture.courseId);
  const ownConcept = dbNow.concepts.find((concept) => concept.lectureId === ownLecture.id);
  const otherConcept = dbNow.concepts.find((concept) => concept.lectureId === otherLecture.id);
  if (!someQuestion || !otherQuestion || !ownConcept || !otherConcept) throw new Error("بيانات الأسئلة/المفاهيم ناقصة");

  const studentDenied: Array<[string, Promise<Reply>]> = [
    ["GET /api/teacher/bootstrap", call(bootstrapRoute.GET as never, "GET", "/api/teacher/bootstrap", { cookie: layan })],
    ["GET /api/teacher/students", call(studentsRoute.GET as never, "GET", "/api/teacher/students", { cookie: layan })],
    ["GET /api/questions (نماذج الإجابات)", call(questionsRoute.GET as never, "GET", "/api/questions", { cookie: layan })],
    ["POST /api/questions", call(questionsRoute.POST as never, "POST", "/api/questions", { cookie: layan, body: { ids: [someQuestion.id], action: "approve" } })],
    ["PUT scope", call(scopeRoute.PUT as never, "PUT", `/api/lectures/${ownLecture.id}/scope`, { cookie: layan, body: { from: ownRange.from, to: ownRange.to }, context: ctx(ownLecture.id) })],
    ["POST upload", call(uploadRoute.POST as never, "POST", "/api/lectures/upload", { cookie: layan, body: {} })],
    ["POST ai/generate", call(generateRoute.POST as never, "POST", "/api/ai/generate", { cookie: layan, body: { conceptId: ownConcept.id } })],
    ["POST ai/status", call(statusRoute.POST as never, "POST", "/api/ai/status", { cookie: layan, body: {} })],
    ["GET state summary", call(stateRoute.GET as never, "GET", "/api/state", { cookie: layan })],
    ["GET state full", call(stateRoute.GET as never, "GET", "/api/state?view=full", { cookie: layan })],
    ["POST state reset", call(stateRoute.POST as never, "POST", "/api/state", { cookie: layan, body: { action: "reset" } })],
    ["PUT state", call(stateRoute.PUT as never, "PUT", "/api/state", { cookie: layan, body: {} })],
    ["PATCH state", call(stateRoute.PATCH as never, "PATCH", "/api/state", { cookie: layan, body: { collection: "lectures", remove: [ownLecture.id] } })],
  ];
  for (const [name, pending] of studentDenied) {
    const reply = await pending;
    check(`الطالب: ${name} ⇒ 403`, reply.status === 403, reply.status);
  }
  const unpublished = dbNow.questions.find((question) => !question.published);
  if (unpublished) {
    const retrieve = await import("../src/app/api/rag/retrieve/route");
    const reply = await call(retrieve.POST as never, "POST", "/api/rag/retrieve", { cookie: layan, body: { questionId: unpublished.id } });
    check("الطالب لا يسترجع بسؤال غير منشور ⇒ 403", reply.status === 403, reply.status);
  }

  /* ════════════ 7) المدرس ════════════ */
  section("7) المدرس: مساقاته وشعبه فقط");
  const boot = await call(bootstrapRoute.GET as never, "GET", "/api/teacher/bootstrap", { cookie: sami });
  const bootCourses = (boot.json.courses ?? []) as Array<{ id: string }>;
  const bootLectures = (boot.json.lectures ?? []) as Array<{ courseId: string }>;
  const samiCourses = new Set(dbNow.sections.filter((section) => section.teacherId === "tch-sami").map((section) => section.courseId));
  check("bootstrap للمدرس ⇒ 200", boot.status === 200);
  check("المساقات المعروضة هي مساقاته فقط", bootCourses.length === samiCourses.size && bootCourses.every((course) => samiCourses.has(course.id)), bootCourses);
  check("المحاضرات المعروضة من مساقاته فقط", bootLectures.length > 0 && bootLectures.every((lecture) => samiCourses.has(lecture.courseId)));
  const lectureRoute = await import("../src/app/api/lectures/[id]/route");
  check("GET /api/lectures/:id للطالب ⇒ 403 (النص الخام للمدرس فقط)", (await call(lectureRoute.GET as never, "GET", `/api/lectures/${ownLecture.id}`, { cookie: layan, context: ctx(ownLecture.id) })).status === 403);
  check("GET /api/lectures/:id بلا هوية ⇒ 401", (await call(lectureRoute.GET as never, "GET", `/api/lectures/${ownLecture.id}`, { context: ctx(ownLecture.id) })).status === 401);
  check("GET /api/lectures/:id لمحاضرة مساقه ⇒ 200", (await call(lectureRoute.GET as never, "GET", `/api/lectures/${ownLecture.id}`, { cookie: sami, context: ctx(ownLecture.id) })).status === 200);
  check("GET /api/lectures/:id لمحاضرة مساق غيره ⇒ 403", (await call(lectureRoute.GET as never, "GET", `/api/lectures/${otherLecture.id}`, { cookie: sami, context: ctx(otherLecture.id) })).status === 403);
  check("GET /api/lectures/:id لضمان الجودة ⇒ 200", (await call(lectureRoute.GET as never, "GET", `/api/lectures/${otherLecture.id}`, { cookie: muna, context: ctx(otherLecture.id) })).status === 200);
  const qList = await call(questionsRoute.GET as never, "GET", "/api/questions", { cookie: sami });
  const qItems = (qList.json.items ?? []) as Array<{ courseId: string }>;
  check("بنك الأسئلة ⇒ أسئلة مساقاته فقط", qList.status === 200 && qItems.length > 0 && qItems.every((item) => samiCourses.has(item.courseId)));
  check("GET /api/questions/:id لسؤال مساق غيره ⇒ 403", await (async () => {
    const route = await import("../src/app/api/questions/[id]/route");
    return (await call(route.GET as never, "GET", `/api/questions/${otherQuestion.id}`, { cookie: sami, context: ctx(otherQuestion.id) })).status === 403;
  })());
  const scopeOwn = await call(scopeRoute.PUT as never, "PUT", `/api/lectures/${ownLecture.id}/scope`, { cookie: sami, body: { from: ownRange.from, to: ownRange.to }, context: ctx(ownLecture.id) });
  check("اعتماد نطاق محاضرة مساقه ⇒ 200 (بلا إدخال رمز يدوي)", scopeOwn.status === 200, scopeOwn.json);
  const scopeOther = await call(scopeRoute.PUT as never, "PUT", `/api/lectures/${otherLecture.id}/scope`, { cookie: sami, body: { from: 1, to: 2 }, context: ctx(otherLecture.id) });
  check("اعتماد نطاق محاضرة مساق غيره ⇒ 403", scopeOther.status === 403, scopeOther.status);
  const scopeMissing = await call(scopeRoute.PUT as never, "PUT", "/api/lectures/lec-none/scope", { cookie: sami, body: { clear: true }, context: ctx("lec-none") });
  check("محاضرة غير موجودة ⇒ 404", scopeMissing.status === 404);
  const approveOther = await call(questionsRoute.POST as never, "POST", "/api/questions", { cookie: sami, body: { ids: [otherQuestion.id], action: "approve" } });
  check("اعتماد سؤال مساق غيره ⇒ 403", approveOther.status === 403, approveOther.status);
  const approveOwn = await call(questionsRoute.POST as never, "POST", "/api/questions", { cookie: sami, body: { ids: [someQuestion.id], action: someQuestion.approved ? "approve" : "approve" } });
  check("اعتماد سؤال مساقه ⇒ 200", approveOwn.status === 200, approveOwn.json);
  const genOther = await call(generateRoute.POST as never, "POST", "/api/ai/generate", { cookie: sami, body: { conceptId: otherConcept.id } });
  check("توليد أسئلة لمفهوم مساق غيره ⇒ 403", genOther.status === 403, genOther.status);
  const genOwn = await call(generateRoute.POST as never, "POST", "/api/ai/generate", { cookie: sami, body: {} });
  check("ai/generate بالمدرس يتجاوز الحارس (400 لنقص conceptId)", genOwn.status === 400, genOwn.status);
  const stateSummaryInstructor = await call(stateRoute.GET as never, "GET", "/api/state", { cookie: sami });
  check("المدرس يقرأ ملخص الحالة", stateSummaryInstructor.status === 200);
  check("المدرس لا يقرأ view=full ولا qa ⇒ 403", (await call(stateRoute.GET as never, "GET", "/api/state?view=full", { cookie: sami })).status === 403 && (await call(stateRoute.GET as never, "GET", "/api/state?view=qa", { cookie: sami })).status === 403);
  const patchOther = await call(stateRoute.PATCH as never, "PATCH", "/api/state", { cookie: sami, body: { collection: "lectures", remove: [otherLecture.id] } });
  check("PATCH يحذف محاضرة مساق غيره ⇒ 403", patchOther.status === 403, patchOther.status);
  const patchStudents = await call(stateRoute.PATCH as never, "PATCH", "/api/state", { cookie: sami, body: { collection: "students", remove: ["stu-layan"] } });
  check("PATCH على مجموعة الطلبة ⇒ 403", patchStudents.status === 403, patchStudents.status);
  check("الدخول بجلسة مدرس + أصل مختلف على PATCH ⇒ 403 (CSRF)", (await call(stateRoute.PATCH as never, "PATCH", "/api/state", { cookie: sami, body: { collection: "lectures", remove: [ownLecture.id] }, headers: { origin: "http://evil.example" } })).status === 403);
  const studentsList = await call(studentsRoute.GET as never, "GET", "/api/teacher/students", { cookie: sami });
  const progressRows = (studentsList.json.students ?? []) as Array<{ studentId: string; sectionId: string }>;
  const samiSections = new Set(dbNow.sections.filter((section) => section.teacherId === "tch-sami").map((section) => section.id));
  check("تقدم الطلبة ⇒ 200", studentsList.status === 200 && progressRows.length > 0);
  check("تقدم الطلبة: طلبة شعبه فقط", progressRows.every((row) => samiSections.has(row.sectionId)));
  check("أحمد (شعبة أخرى) غير ظاهر للمدرس", !progressRows.some((row) => row.studentId === "stu-ahmad"));
  check("ليان ظاهرة للمدرس", progressRows.some((row) => row.studentId === "stu-layan"));
  check("تقدم الطلبة بلا نصوص إجابات", !/answerText|messages/.test(JSON.stringify(studentsList.json)));
  check("شعبة غير شعبه ⇒ 403", (await call(studentsRoute.GET as never, "GET", "/api/teacher/students?sectionId=sec-db-1", { cookie: sami })).status === 403);

  /* ════════════ 8) ضمان الجودة ════════════ */
  section("8) ضمان الجودة: قراءة شاملة بلا كتابة");
  const qaState = await call(stateRoute.GET as never, "GET", "/api/state?view=full", { cookie: muna });
  check("ضمان الجودة يقرأ view=full", qaState.status === 200);
  check("view=full لا يحوي users أبداً", !("users" in qaState.json) && !JSON.stringify(qaState.json).includes("scrypt$"));
  check("collection=users غير مسموح ⇒ 400", (await call(stateRoute.GET as never, "GET", "/api/state?view=collection&name=users", { cookie: muna })).status === 400);
  check("ضمان الجودة يقرأ view=qa", (await call(stateRoute.GET as never, "GET", "/api/state?view=qa", { cookie: muna })).status === 200);
  const qaBoot = await call(bootstrapRoute.GET as never, "GET", "/api/teacher/bootstrap", { cookie: muna });
  check("ضمان الجودة يرى كل المساقات للقراءة", qaBoot.status === 200 && ((qaBoot.json.courses ?? []) as unknown[]).length === dbNow.courses.length);
  const qaProgress = await call(studentsRoute.GET as never, "GET", "/api/teacher/students", { cookie: muna });
  check("مقارنة الشعب لكل الشعب", qaProgress.status === 200 && ((qaProgress.json.sections ?? []) as unknown[]).length === dbNow.sections.length);
  check("ضمان الجودة لا يعتمد نطاقاً ⇒ 403", (await call(scopeRoute.PUT as never, "PUT", `/api/lectures/${ownLecture.id}/scope`, { cookie: muna, body: { from: ownRange.from, to: ownRange.to }, context: ctx(ownLecture.id) })).status === 403);
  check("ضمان الجودة لا يعتمد أسئلة ⇒ 403", (await call(questionsRoute.POST as never, "POST", "/api/questions", { cookie: muna, body: { ids: [someQuestion.id], action: "approve" } })).status === 403);
  check("ضمان الجودة لا يرفع محاضرات ⇒ 403", (await call(uploadRoute.POST as never, "POST", "/api/lectures/upload", { cookie: muna, body: {} })).status === 403);
  check("ضمان الجودة لا يولّد أسئلة ⇒ 403", (await call(generateRoute.POST as never, "POST", "/api/ai/generate", { cookie: muna, body: { conceptId: ownConcept.id } })).status === 403);
  check("ضمان الجودة لا يعدّل بيانات التدريس بـ PATCH ⇒ 403", (await call(stateRoute.PATCH as never, "PATCH", "/api/state", { cookie: muna, body: { collection: "lectures", remove: [ownLecture.id] } })).status === 403);
  check("المدرس العادي لا يملك reset ولا PUT ⇒ 403 (تحصين المرحلة 6)", (await call(stateRoute.POST as never, "POST", "/api/state", { cookie: sami, body: { action: "reset" } })).status === 403 && (await call(stateRoute.PUT as never, "PUT", "/api/state", { cookie: sami, body: {} })).status === 403);
  check("ضمان الجودة يجتاز بوابة PUT (جسم فارغ ⇒ 400 لا 403)", (await call(stateRoute.PUT as never, "PUT", "/api/state", { cookie: muna, body: {} })).status === 400);
  check("ضمان الجودة بأصل مختلف على reset ⇒ 403 (CSRF)", (await call(stateRoute.POST as never, "POST", "/api/state", { cookie: muna, body: { action: "reset" }, headers: { origin: "http://evil.example" } })).status === 403);

  /* ════════════ 9) عزل بيانات الطلبة ════════════ */
  section("9) عزل بيانات الطلبة");
  const layanOverview = await call(overviewRoute.GET as never, "GET", "/api/student/overview", { cookie: layan });
  check("الطالب يقرأ نظرته بلا معامل ⇒ 200 (هويته من الجلسة)", layanOverview.status === 200 && (layanOverview.json.student as { id?: string } | undefined)?.id === "stu-layan", layanOverview.json.student);
  check("الطالب لا يتلقى قائمة الطلبة", !("students" in layanOverview.json));
  check("الطالب يقرأ نظرته بمعرّفه ⇒ 200", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-layan", { cookie: layan })).status === 200);
  check("ليان ⇢ نظرة أحمد ⇒ 403", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-ahmad", { cookie: layan })).status === 403);
  check("أحمد ⇢ نظرة ليان ⇒ 403", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-layan", { cookie: ahmad })).status === 403);
  check("طالب جديد ⇢ نظرة ليان ⇒ 403", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-layan", { cookie: noor })).status === 403);
  const noorOverview = await call(overviewRoute.GET as never, "GET", "/api/student/overview", { cookie: noor });
  check("الطالب المسجَّل حديثاً يرى بياناته (فارغة من الإتقان)", noorOverview.status === 200 && (noorOverview.json.stats as { mastered: number } | undefined)?.mastered === 0, noorOverview.json.stats);
  check("المدرس يقرأ نظرة طالب في شعبته", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-layan", { cookie: sami })).status === 200);
  check("المدرس ⇢ طالب من شعبة غيره ⇒ 403", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-ahmad", { cookie: sami })).status === 403);
  const samiRoster = await call(overviewRoute.GET as never, "GET", "/api/student/overview", { cookie: sami });
  const rosterIds = ((samiRoster.json.students ?? []) as Array<{ id: string }>).map((student) => student.id);
  check("قائمة طلبة المدرس مقيَّدة بشعبه", rosterIds.includes("stu-layan") && !rosterIds.includes("stu-ahmad"), rosterIds);
  check("ضمان الجودة يقرأ أي طالب", (await call(overviewRoute.GET as never, "GET", "/api/student/overview?studentId=stu-ahmad", { cookie: muna })).status === 200);

  const layanConcept = dbNow.concepts.find((concept) => dbNow.sessions.some((session) => session.studentId === "stu-layan" && session.conceptId === concept.id));
  const layanSession = dbNow.sessions.find((session) => session.studentId === "stu-layan");
  const ahmadSession = dbNow.sessions.find((session) => session.studentId === "stu-ahmad");
  if (layanSession && ahmadSession) {
    check("ليان تقرأ جلستها ⇒ 200", (await call(nourRoute.GET as never, "GET", `/api/student/session?sessionId=${layanSession.id}`, { cookie: layan })).status === 200);
    check("ليان ⇢ جلسة أحمد بمعرّفه ⇒ 403", (await call(nourRoute.GET as never, "GET", `/api/student/session?sessionId=${ahmadSession.id}&studentId=stu-ahmad`, { cookie: layan })).status === 403);
    const guess = await call(nourRoute.GET as never, "GET", `/api/student/session?sessionId=${ahmadSession.id}`, { cookie: layan });
    check("ليان ⇢ جلسة أحمد بتخمين المعرّف بلا studentId ⇒ لا تُسرَّب", guess.status !== 200 && !JSON.stringify(guess.json).includes("stu-ahmad"), guess.status);
    check("المدرس لا يقرأ جلسة طالب خارج شعبه", (await call(nourRoute.GET as never, "GET", `/api/student/session?sessionId=${ahmadSession.id}&studentId=stu-ahmad`, { cookie: sami })).status === 403);
  }
  check("ليان ⇢ بدء جلسة باسم أحمد ⇒ 403", (await call(nourRoute.POST as never, "POST", "/api/student/session", { cookie: layan, body: { action: "start", studentId: "stu-ahmad", conceptId: ownConcept.id } })).status === 403);
  check("المدرس لا يبدأ جلسة طالب ⇒ 403", (await call(nourRoute.POST as never, "POST", "/api/student/session", { cookie: sami, body: { action: "start", studentId: "stu-layan", conceptId: ownConcept.id } })).status === 403);
  check("ضمان الجودة لا يبدأ جلسة طالب ⇒ 403", (await call(nourRoute.POST as never, "POST", "/api/student/session", { cookie: muna, body: { action: "start", studentId: "stu-layan", conceptId: ownConcept.id } })).status === 403);
  const ahmadPlan = dbNow.remedialPlans.find((plan) => plan.studentId === "stu-ahmad");
  const layanPlan = dbNow.remedialPlans.find((plan) => plan.studentId === "stu-layan");
  if (ahmadPlan && layanPlan) {
    check("ليان تقرأ خطتها ⇒ 200", (await call(remedialRoute.GET as never, "GET", `/api/student/remedial?planId=${layanPlan.id}`, { cookie: layan })).status === 200);
    check("ليان ⇢ خطة أحمد ⇒ 403", (await call(remedialRoute.GET as never, "GET", `/api/student/remedial?planId=${ahmadPlan.id}&studentId=stu-ahmad`, { cookie: layan })).status === 403);
    const planGuess = await call(remedialRoute.GET as never, "GET", `/api/student/remedial?planId=${ahmadPlan.id}`, { cookie: layan });
    check("ليان ⇢ خطة أحمد بتخمين المعرّف بلا studentId ⇒ رفض", planGuess.status >= 400 && !JSON.stringify(planGuess.json).includes("stu-ahmad"), planGuess.status);
    check("ليان ⇢ إكمال خطوة في خطة أحمد ⇒ 403", (await call(remedialRoute.POST as never, "POST", "/api/student/remedial", { cookie: layan, body: { action: "retry", studentId: "stu-ahmad", planId: ahmadPlan.id } })).status === 403);
    check("المدرس يقرأ خطة طالب في شعبته", (await call(remedialRoute.GET as never, "GET", `/api/student/remedial?planId=${layanPlan.id}&studentId=stu-layan`, { cookie: sami })).status === 200);
    check("ليان ⇢ إعادة التحقق باسم أحمد ⇒ 403", (await call(verificationRoute.POST as never, "POST", "/api/student/verification", { cookie: layan, body: { action: "start", studentId: "stu-ahmad", planId: ahmadPlan.id } })).status === 403);
    const verifyGuess = await call(verificationRoute.POST as never, "POST", "/api/student/verification", { cookie: layan, body: { action: "start", planId: ahmadPlan.id } });
    check("ليان ⇢ التحقق بخطة أحمد بلا studentId ⇒ رفض", verifyGuess.status >= 400 && !JSON.stringify(verifyGuess.json).includes("stu-ahmad"), verifyGuess.status);
  }
  void layanConcept;

  check("ai/evaluate يتطلب هوية ويقبل الطالب", (await call(evaluateRoute.POST as never, "POST", "/api/ai/evaluate", { cookie: layan, body: { answer: "" } })).status === 400);

  /* ════════════ 10) الرمز البرمجي ════════════ */
  section("10) الرمز البرمجي (وصول خارجي)");
  const tokenHeaders = { authorization: `Bearer ${process.env.EDUMASTER_ADMIN_TOKEN}` };
  const tokenFull = await call(stateRoute.GET as never, "GET", "/api/state?view=full", { headers: tokenHeaders });
  check("الرمز يقرأ view=full ⇒ 200", tokenFull.status === 200 && !("users" in tokenFull.json));
  check("الرمز عبر x-admin-token يعمل أيضاً", (await call(stateRoute.GET as never, "GET", "/api/state", { headers: { "x-admin-token": process.env.EDUMASTER_ADMIN_TOKEN ?? "" } })).status === 200);
  const tokenScope = await call(scopeRoute.PUT as never, "PUT", `/api/lectures/${otherLecture.id}/scope`, { headers: tokenHeaders, body: otherLecture.approvedPageRange ? { from: otherLecture.approvedPageRange.from, to: otherLecture.approvedPageRange.to } : { clear: true }, context: ctx(otherLecture.id) });
  check("الرمز يعتمد نطاق أي مساق ⇒ 200", tokenScope.status === 200, tokenScope.json);
  check("الرمز يجتاز بوابة PUT (جسم فارغ ⇒ 400 لا 403)", (await call(stateRoute.PUT as never, "PUT", "/api/state", { headers: tokenHeaders, body: {} })).status === 400);
  const tokenMe = await call(me.GET as never, "GET", "/api/auth/me", { headers: tokenHeaders });
  check("me بالرمز ⇒ via=token بلا مستخدم", tokenMe.status === 200 && tokenMe.json.via === "token" && tokenMe.json.user === null);
  const tokenSession = await call(sessionRoute.GET as never, "GET", "/api/session", { headers: tokenHeaders });
  check("session بالرمز ⇒ canTeach", tokenSession.status === 200 && tokenSession.json.canTeach === true);
  const samiSession = await call(sessionRoute.GET as never, "GET", "/api/session", { cookie: sami });
  const layanSessionInfo = await call(sessionRoute.GET as never, "GET", "/api/session", { cookie: layan });
  check("session للمدرس: canTeach=true", samiSession.json.canTeach === true);
  check("session للطالب: canTeach=false", layanSessionInfo.json.canTeach === false);
  check("session لا يسرّب أسراراً", !/scrypt\$|verify-admin-token|verify-auth-secret|passwordHash/.test(JSON.stringify([samiSession.json, layanSessionInfo.json, tokenSession.json])));

  /* ════════════ 11) إبطال الجلسات ════════════ */
  section("11) إبطال الجلسات");
  await provisionStudent({ name: "بكر خليل", number: "300000100", email: "bakr@uni.edu", sectionId: "sec-db-1", password: "Bakr-Pass-100" });
  const bobCookie = (await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "bakr@uni.edu", password: "Bakr-Pass-100" } })).cookie as string;
  check("جلسة المسجَّل الجديد تعمل", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: bobCookie })).status === 200);
  const forgedUid = auth.createSessionToken({ ...layanUser, id: "usr-deleted" }).token;
  check("جلسة لمستخدم غير موجود ⇒ 401", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: forgedUid })).status === 401);
  await storage.updateDatabase((draft) => {
    const user = draft.users.find((item) => item.email === "bakr@uni.edu");
    if (user) user.passwordHash = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86);
  });
  check("تغيير كلمة المرور يُبطل الجلسات القديمة", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: bobCookie })).status === 401);
  await provisionStudent({ name: "كرمة سعيد", number: "300000101", email: "karma@uni.edu", sectionId: "sec-db-1", password: "Karma-Pass-101" });
  const carol = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "karma@uni.edu", password: "Karma-Pass-101" } });
  await storage.updateDatabase((draft) => {
    const user = draft.users.find((item) => item.email === "karma@uni.edu");
    if (user) user.disabled = true;
  });
  check("تعطيل الحساب يُبطل جلسته فوراً", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: carol.cookie })).status === 401);
  check("الحساب المعطَّل لا يدخل", (await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "karma@uni.edu", password: "Karma-Pass-101" } })).status === 401);

  /* وضع العرض مغلق (إنتاج) */
  const nodeEnv = process.env.NODE_ENV;
  const mutableEnv = process.env as Record<string, string | undefined>;
  mutableEnv.NODE_ENV = "production";
  mutableEnv.EDUMASTER_DEMO_MODE = "false";
  const demoOff = await call(demo.POST as never, "POST", "/api/auth/demo", { body: { accountId: "usr-demo-layan" } });
  const demoListOff = await call(demo.GET as never, "GET", "/api/auth/demo");
  const oldDemoCookie = await call(me.GET as never, "GET", "/api/auth/me", { cookie: layan });
  check("إنتاج بلا EDUMASTER_DEMO_MODE: الدخول السريع ⇒ 403", demoOff.status === 403);
  check("إنتاج: قائمة البطاقات فارغة", demoListOff.json.enabled === false && ((demoListOff.json.accounts ?? []) as unknown[]).length === 0);
  check("إنتاج: جلسة تجريبية قديمة لا تعمل ⇒ 401", oldDemoCookie.status === 401);
  const realInProd = await call(me.GET as never, "GET", "/api/auth/me", { cookie: noor });
  check("إنتاج: الحسابات الحقيقية تعمل بشكل طبيعي", realInProd.status === 200);
  const secureCookie = await call(login.POST as never, "POST", "/api/auth/login", { body: { identifier: "noor.haddad@uni.edu", password: newStudent.password }, headers: { "x-forwarded-proto": "https" } });
  check("خلف HTTPS: يُضاف Secure لملف الارتباط", /;\s*Secure/i.test(secureCookie.setCookie ?? ""), secureCookie.setCookie);
  if (nodeEnv === undefined) delete mutableEnv.NODE_ENV;
  else mutableEnv.NODE_ENV = nodeEnv;
  mutableEnv.EDUMASTER_DEMO_MODE = "true";

  /* ════════════ 12) صلاحيات الواجهة ════════════ */
  section("12) خريطة الصلاحيات والمسارات");
  check("الطالب: /student مسموح و/teacher و/qa ممنوعان", permissions.rolesForPath("/student")?.includes("student") === true && permissions.rolesForPath("/teacher")?.includes("student") === false && permissions.rolesForPath("/qa")?.includes("student") === false);
  check("المدرس: /teacher و/qa مسموحان (شعبه فقط) و/student ممنوع", permissions.rolesForPath("/teacher")?.includes("instructor") === true && permissions.rolesForPath("/qa")?.includes("instructor") === true && permissions.rolesForPath("/qa/report")?.includes("instructor") === true && permissions.rolesForPath("/student")?.includes("instructor") === false);
  check("ضمان الجودة: /qa و/teacher (قراءة) مسموحان", permissions.rolesForPath("/qa")?.includes("qa_admin") === true && permissions.rolesForPath("/teacher")?.includes("qa_admin") === true);
  const navigation = await import("../src/lib/navigation");
  const navPaths = (role: "student" | "instructor" | "qa_admin"): string[] => navigation.navFor(role).flatMap((group) => group.items.map((item) => item.path));
  check("روابط الشريط الجانبي مقيَّدة بالدور (الطالب لا يرى /teacher و/qa، والمدرس لا يرى /student)", navPaths("student").every((p) => ["/student", "/knowledge-map"].includes(p)) && !navPaths("instructor").includes("/student") && navPaths("instructor").includes("/teacher") && !navPaths("instructor").includes("/") && navPaths("qa_admin").includes("/"));
  check("كويز مباشر والحضور والغياب للمدرس فقط (لا يظهران لضمان الجودة)", navigation.navFor("instructor").some((g) => g.items.some((i) => i.tab === "quiz")) && navigation.navFor("instructor").some((g) => g.items.some((i) => i.tab === "attendance")) && !navigation.navFor("qa_admin").some((g) => g.items.some((i) => i.tab === "quiz" || i.tab === "attendance")));

  /* ════════════ 13) إعادة الضبط ════════════ */
  section("13) إعادة الضبط (ضمان الجودة فقط)");
  const registeredBefore = (await storage.getDatabase()).users.filter((user) => !user.demo).length;
  const resetResponse = await call(stateRoute.POST as never, "POST", "/api/state", { cookie: muna, body: { action: "reset" } });
  check("ضمان الجودة ينفّذ reset ⇒ 200", resetResponse.status === 200, resetResponse.json);
  const afterReset = await storage.getDatabase();
  check("بعد reset تبقى حسابات العرض وتُمسح حسابات التسجيل", afterReset.users.length > 0 && afterReset.users.every((user) => user.demo) && registeredBefore > 0);
  check("جلسة ضمان الجودة (حساب عرض) تبقى صالحة بعد reset", (await call(me.GET as never, "GET", "/api/auth/me", { cookie: muna })).status === 200);

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${"─".repeat(48)}\nنجح: ${passed} | فشل: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("تعطّل الفحص:", error);
  process.exit(1);
});
