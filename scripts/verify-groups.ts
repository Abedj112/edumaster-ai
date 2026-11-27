/**
 * فحص الدخول عبر Google ونظام المجموعات وأكواد الانضمام — يستدعي معالجات الـ API مباشرة بلا خادم HTTP،
 * ويحاكي خوادم Google بحقن fetch (بلا شبكة).
 *   1) بدء الدخول (حالة موقَّعة + بذرة بملف الارتباط) والعودة (التحقق من الحالة، بريد موثَّق، نطاقات، أدوار)
 *   2) إنشاء حساب الطالب بلا أي اختيار شعبة، والانضمام بالكود عند أول دخول
 *   3) المدرس: إنشاء مجموعة وتوليد الكود، تجديده، إيقافه، حدود الملكية
 *   4) الطالب: الانضمام بالكود (أخطاء واضحة، سعة، مجموعة أخرى في المساق نفسه، تحديد المعدل)
 *   5) سلامة البيانات ولوحة الجودة مع مجموعة فارغة
 * التشغيل: npm run verify:groups  (مجلد بيانات مؤقت)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-groups-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-groups-secret-0123456789abcdef";
process.env.EDUMASTER_ADMIN_TOKEN = "verify-groups-token-123456";
process.env.EDUMASTER_DEMO_MODE = "true";
process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.EDUMASTER_INSTRUCTOR_EMAILS = "new.doctor@uni.edu, @faculty.uni.edu";
process.env.EDUMASTER_QA_EMAILS = "new.qa@uni.edu";
delete process.env.EDUMASTER_STORAGE;
delete process.env.EDUMASTER_ALLOWED_EMAIL_DOMAINS;
delete process.env.GOOGLE_AUTH_REDIRECT_URI;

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
  location: string | null;
  cookies: Record<string, string>;
  setCookies: string[];
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const googleAuth = await import("../src/lib/googleAuth");
  const groupsLib = await import("../src/lib/groups");
  const analytics = await import("../src/lib/analytics");

  const startRoute = await import("../src/app/api/auth/google/route");
  const callbackRoute = await import("../src/app/api/auth/google/callback/route");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const meRoute = await import("../src/app/api/auth/me/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");
  const joinRoute = await import("../src/app/api/groups/join/route");
  const bootstrapRoute = await import("../src/app/api/teacher/bootstrap/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");
  const lecturesRoute = await import("../src/app/api/lectures/upload/route");

  let counter = 0;
  async function call(
    handler: unknown,
    method: string,
    url: string,
    options: { body?: unknown; cookie?: string | null; extraCookies?: Record<string, string>; headers?: Record<string, string>; ip?: string; context?: unknown } = {},
  ): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = {
      host: "localhost:3000",
      "x-forwarded-for": options.ip ?? `10.${(counter >> 8) & 255}.${counter & 255}.9`,
      ...(options.headers ?? {}),
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && !headers.origin) headers.origin = "http://localhost:3000";
    const cookieParts: string[] = [];
    if (options.cookie) cookieParts.push(`${auth.SESSION_COOKIE}=${options.cookie}`);
    for (const [name, value] of Object.entries(options.extraCookies ?? {})) cookieParts.push(`${name}=${value}`);
    if (cookieParts.length > 0) headers.cookie = cookieParts.join("; ");
    const request = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const response = await (handler as (r: unknown, c?: unknown) => Promise<Response>)(request, options.context);
    const text = await response.text();
    let json: Record<string, any> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      json = { raw: text };
    }
    const setCookies = response.headers.getSetCookie();
    const cookies: Record<string, string> = {};
    for (const line of setCookies) {
      const [pair] = line.split(";");
      const index = pair?.indexOf("=") ?? -1;
      if (pair && index > 0) cookies[pair.slice(0, index)] = decodeURIComponent(pair.slice(index + 1));
    }
    return { status: response.status, json, location: response.headers.get("location"), cookies, setCookies };
  }
  const ctx = (id: string): unknown => ({ params: Promise.resolve({ id }) });

  /* ───── محاكاة خوادم Google ───── */
  const profiles = new Map<string, { sub: string; email: string; email_verified: boolean | string; name: string }>();
  const googleRequests: Array<{ url: string; body: string; auth: string | null }> = [];
  googleAuth.setGoogleAuthFetch((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : "";
    googleRequests.push({ url, body, auth: headers.get("authorization") });
    if (url === "https://oauth2.googleapis.com/token") {
      const code = new URLSearchParams(body).get("code") ?? "";
      if (!profiles.has(code)) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      return new Response(JSON.stringify({ access_token: `at-${code}`, token_type: "Bearer" }), { status: 200 });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      const code = (headers.get("authorization") ?? "").replace("Bearer at-", "");
      const profile = profiles.get(code);
      return profile ? new Response(JSON.stringify(profile), { status: 200 }) : new Response("{}", { status: 401 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch);

  /** يؤدي رحلة الدخول كاملة: بدء ← Google ← عودة. */
  async function googleLogin(
    profile: { sub: string; email: string; name: string; verified?: boolean | string },
    options: { invite?: string; next?: string; tamperState?: boolean; dropNonce?: boolean; ip?: string } = {},
  ): Promise<{ start: Reply; callback: Reply; session: string | null }> {
    const query = new URLSearchParams();
    if (options.invite) query.set("code", options.invite);
    if (options.next) query.set("next", options.next);
    const start = await call(startRoute.GET, "GET", `/api/auth/google${query.size ? `?${query}` : ""}`, { ip: options.ip });
    if (start.status !== 302 || !start.location?.startsWith("https://accounts.google.com/")) return { start, callback: start, session: null };
    const target = new URL(start.location);
    const code = `code-${profile.sub}-${counter}`;
    profiles.set(code, { sub: profile.sub, email: profile.email, email_verified: profile.verified ?? true, name: profile.name });
    const state = options.tamperState ? `${target.searchParams.get("state")}x` : (target.searchParams.get("state") ?? "");
    const callback = await call(callbackRoute.GET, "GET", `/api/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`, {
      extraCookies: options.dropNonce ? {} : { [googleAuth.OAUTH_NONCE_COOKIE]: start.cookies[googleAuth.OAUTH_NONCE_COOKIE] ?? "" },
      ip: options.ip,
    });
    return { start, callback, session: callback.cookies[auth.SESSION_COOKIE] || null };
  }

  /* ════════════ 1) بدء الدخول والعودة ════════════ */
  section("1) الدخول عبر Google: الحالة الموقَّعة والتحقق");
  const started = await call(startRoute.GET, "GET", "/api/auth/google?next=/student");
  const startUrl = new URL(started.location ?? "http://invalid");
  check("البدء يحوّل إلى accounts.google.com", started.status === 302 && startUrl.host === "accounts.google.com");
  check("المعاملات: client_id وredirect_uri وscope", startUrl.searchParams.get("client_id") === process.env.GOOGLE_CLIENT_ID && startUrl.searchParams.get("redirect_uri") === "http://localhost:3000/api/auth/google/callback" && startUrl.searchParams.get("scope") === "openid email profile");
  check("select_account ليختار المستخدم حسابه", startUrl.searchParams.get("prompt") === "select_account");
  check("بذرة الحالة في ملف ارتباط HttpOnly محصور بمسار المصادقة", started.setCookies.some((line) => line.startsWith(`${googleAuth.OAUTH_NONCE_COOKIE}=`) && /HttpOnly/i.test(line) && /Path=\/api\/auth\/google/i.test(line)));
  check("الدخول لا يطلب أذونات Classroom", !startUrl.searchParams.get("scope")?.includes("classroom"));

  const forwarded = await call(startRoute.GET, "GET", "/api/auth/google", { headers: { "x-forwarded-proto": "https", "x-forwarded-host": "app.example.edu" } });
  check("خلف وكيل HTTPS: redirect_uri بعنوان الموقع العام وملف الارتباط Secure", new URL(forwarded.location ?? "http://x").searchParams.get("redirect_uri") === "https://app.example.edu/api/auth/google/callback" && forwarded.setCookies.some((line) => /;\s*Secure/i.test(line)));
  const evilNext = await call(startRoute.GET, "GET", "/api/auth/google?next=//evil.example/x");
  const evilState = googleAuth.verifyLoginState(new URL(evilNext.location ?? "http://x").searchParams.get("state") ?? "", evilNext.cookies[googleAuth.OAUTH_NONCE_COOKIE]);
  check("next خارجي يُهمَل (منع إعادة التوجيه المفتوحة)", evilState !== null && evilState.nx === null);
  check("next داخلي لصفحات API ممنوع", googleAuth.safeNextPath("/api/state") === null && googleAuth.safeNextPath("/student") === "/student" && googleAuth.safeNextPath("/\\evil") === null);

  const ahmed = await googleLogin({ sub: "g-ahmed", email: "Ahmed.Student@Gmail.com", name: "أحمد سالم" });
  check("العودة الناجحة تحوّل إلى صفحة الطالب وتفتح جلسة", ahmed.callback.status === 302 && ahmed.callback.location === "/student" && ahmed.session !== null, ahmed.callback.location);
  check("ملف جلسة المنصة HttpOnly + SameSite=Lax", ahmed.callback.setCookies.some((line) => line.startsWith(`${auth.SESSION_COOKIE}=`) && /HttpOnly/i.test(line) && /SameSite=lax/i.test(line)));
  check("بذرة الحالة تُمسح بعد العودة", ahmed.callback.setCookies.some((line) => line.startsWith(`${googleAuth.OAUTH_NONCE_COOKIE}=;`) || /Max-Age=0/i.test(line)));
  check("تبديل الشفرة بالسر الصحيح", googleRequests.some((req) => req.url.endsWith("/token") && req.body.includes("client_secret=test-client-secret") && req.body.includes("grant_type=authorization_code")));
  let db = await storage.getDatabase();
  const ahmedUser = db.users.find((user) => user.email === "ahmed.student@gmail.com");
  check("حساب جديد: طالب بالبريد مطبَّعاً وبلا كلمة مرور", ahmedUser?.role === "student" && ahmedUser.passwordHash === "" && ahmedUser.googleSub === "g-ahmed" && !ahmedUser.demo);
  const ahmedStudent = db.students.find((student) => student.id === ahmedUser?.studentId);
  check("سجل الطالب أُنشئ بلا شعبة (لا اختيار يدوي للشعبة)", ahmedStudent !== undefined && ahmedStudent.sectionIds.length === 0 && ahmedStudent.name === "أحمد سالم");
  check("القاعدة سليمة بعد إنشاء حساب Google", integrity.validateDatabase(db).errors === 0, integrity.validateDatabase(db).issues.filter((i) => i.severity === "error").slice(0, 3));
  const me = await call(meRoute.GET, "GET", "/api/auth/me", { cookie: ahmed.session });
  check("me: الدور student والاستجابة بلا أسرار", me.status === 200 && me.json.user?.role === "student" && !JSON.stringify(me.json).includes("g-ahmed"));

  const again = await googleLogin({ sub: "g-ahmed", email: "ahmed.student@gmail.com", name: "اسم مختلف" });
  db = await storage.getDatabase();
  check("الدخول الثاني لا ينشئ حساباً مكرراً", again.callback.status === 302 && db.users.filter((user) => user.googleSub === "g-ahmed").length === 1 && db.students.filter((s) => s.email === "ahmed.student@gmail.com").length === 1);
  check("الدخول الثاني بالمعرّف الثابت sub حتى لو تغيّر الاسم", db.users.find((user) => user.googleSub === "g-ahmed")?.displayName === "أحمد سالم");

  const badState = await googleLogin({ sub: "g-x1", email: "x1@gmail.com", name: "س ص" }, { tamperState: true });
  check("حالة معدَّلة ⇒ /login?error=bad_state", badState.callback.location === "/login?error=bad_state" && badState.session === null, badState.callback.location);
  const noNonce = await googleLogin({ sub: "g-x2", email: "x2@gmail.com", name: "س ص" }, { dropNonce: true });
  check("بلا بذرة الملف (متصفح آخر) ⇒ bad_state (منع login-CSRF)", noNonce.callback.location === "/login?error=bad_state" && noNonce.session === null);
  const noUser = (await storage.getDatabase()).users.some((user) => user.email === "x1@gmail.com" || user.email === "x2@gmail.com");
  check("المحاولات المرفوضة لا تنشئ حسابات", !noUser);
  const unverified = await googleLogin({ sub: "g-un", email: "unverified@gmail.com", name: "غير موثق", verified: false });
  check("بريد غير موثَّق ⇒ error=unverified بلا حساب", unverified.callback.location === "/login?error=unverified" && !(await storage.getDatabase()).users.some((user) => user.email === "unverified@gmail.com"));
  const verifiedString = await googleLogin({ sub: "g-str", email: "strtrue@gmail.com", name: "نص صحيح", verified: "true" });
  check("email_verified كنص \"true\" مقبول", verifiedString.session !== null);
  const denied = await call(callbackRoute.GET, "GET", "/api/auth/google/callback?error=access_denied&state=x");
  check("رفض المستخدم في Google ⇒ error=denied", denied.location === "/login?error=denied");
  const missing = await call(callbackRoute.GET, "GET", "/api/auth/google/callback");
  check("بلا معاملات ⇒ bad_state", missing.location === "/login?error=bad_state");
  const startState = new URL((await call(startRoute.GET, "GET", "/api/auth/google")).location ?? "http://x").searchParams.get("state") ?? "";
  const expired = googleAuth.verifyLoginState(startState, "nonce", Date.now());
  check("حالة بلا بذرة مطابقة مرفوضة", expired === null);
  const stale = googleAuth.createLoginState({ next: null, invite: null }, Date.now() - 11 * 60_000);
  check("حالة أقدم من 10 دقائق مرفوضة", googleAuth.verifyLoginState(stale.state, stale.nonce) === null);
  const fresh = googleAuth.createLoginState({ next: "/student", invite: "AB-12" });
  check("حالة صالحة تُقبل وتحمل next والكود", googleAuth.verifyLoginState(fresh.state, fresh.nonce)?.nx === "/student" && googleAuth.verifyLoginState(fresh.state, fresh.nonce)?.iv === "AB-12");
  profiles.set("bad-code", { sub: "g-bc", email: "bc@gmail.com", email_verified: true, name: "ب ج" });
  profiles.delete("bad-code");
  const rejectedCode = await call(startRoute.GET, "GET", "/api/auth/google");
  const rejectedState = new URL(rejectedCode.location ?? "http://x").searchParams.get("state") ?? "";
  const exchangeFail = await call(callbackRoute.GET, "GET", `/api/auth/google/callback?code=bad-code&state=${encodeURIComponent(rejectedState)}`, { extraCookies: { [googleAuth.OAUTH_NONCE_COOKIE]: rejectedCode.cookies[googleAuth.OAUTH_NONCE_COOKIE] ?? "" } });
  check("رفض Google للشفرة ⇒ error=exchange_failed بلا انهيار", exchangeFail.location === "/login?error=exchange_failed", exchangeFail.location);

  /* ───── الأدوار والنطاقات ───── */
  section("2) الأدوار: طالب افتراضياً، والمدرس/الجودة بقائمة المسؤول فقط");
  const doctor = await googleLogin({ sub: "g-doc", email: "New.Doctor@uni.edu", name: "د. ليلى حمدان" });
  db = await storage.getDatabase();
  const doctorUser = db.users.find((user) => user.email === "new.doctor@uni.edu");
  check("بريد في EDUMASTER_INSTRUCTOR_EMAILS ⇒ مدرس ويحوَّل إلى /teacher", doctorUser?.role === "instructor" && doctor.callback.location === "/teacher", doctor.callback.location);
  const doctorTeacher = db.teachers.find((teacher) => teacher.id === doctorUser?.teacherId);
  check("أُنشئ له سجل مدرس في قسم موجود", Boolean(doctorTeacher) && db.departments.some((department) => department.id === doctorTeacher?.departmentId));
  const domainDoctor = await googleLogin({ sub: "g-dom", email: "someone@faculty.uni.edu", name: "د. سمير" });
  check("نطاق @faculty.uni.edu في قائمة المدرسين", (await storage.getDatabase()).users.find((user) => user.email === "someone@faculty.uni.edu")?.role === "instructor" && domainDoctor.session !== null);
  const qa = await googleLogin({ sub: "g-qa", email: "new.qa@uni.edu", name: "أ. نادية" });
  check("بريد في EDUMASTER_QA_EMAILS ⇒ ضمان الجودة ويحوَّل إلى /qa", (await storage.getDatabase()).users.find((user) => user.email === "new.qa@uni.edu")?.role === "qa_admin" && qa.callback.location === "/qa");
  check("بريد عادي لا يصبح مدرساً أبداً", db.users.find((user) => user.email === "ahmed.student@gmail.com")?.role === "student");
  check("نطاق قريب الشبه ليس في القائمة (uni.edu.evil.com)", googleAuth.roleForNewEmail("a@faculty.uni.edu.evil.com") === "student" && googleAuth.roleForNewEmail("a@xfaculty.uni.edu") === "student");

  const demoHijack = await googleLogin({ sub: "g-hj", email: (await storage.getDatabase()).users.find((user) => user.id === "usr-demo-sami")?.email ?? "", name: "منتحل" });
  db = await storage.getDatabase();
  check("بريد حساب تجريبي لا يُطابَق ولا يُكرَّر ⇒ error=conflict", demoHijack.callback.location === "/login?error=conflict" && demoHijack.session === null && db.users.find((user) => user.id === "usr-demo-sami")?.googleSub === undefined && !db.users.some((user) => user.googleSub === "g-hj"));

  process.env.EDUMASTER_ALLOWED_EMAIL_DOMAINS = "uni.edu";
  const outsider = await googleLogin({ sub: "g-out", email: "outsider@gmail.com", name: "غريب" });
  const insider = await googleLogin({ sub: "g-in", email: "student1@uni.edu", name: "طالب داخلي" });
  check("EDUMASTER_ALLOWED_EMAIL_DOMAINS يمنع النطاقات الأخرى", outsider.callback.location === "/login?error=domain_not_allowed" && outsider.session === null);
  check("…ويقبل النطاق المسموح", insider.session !== null);
  check("…ويضيف تلميح hd لـ Google عند نطاق واحد", new URL((await call(startRoute.GET, "GET", "/api/auth/google")).location ?? "http://x").searchParams.get("hd") === "uni.edu");
  delete process.env.EDUMASTER_ALLOWED_EMAIL_DOMAINS;

  await storage.updateDatabase((draft) => {
    const user = draft.users.find((item) => item.googleSub === "g-in");
    if (user) user.disabled = true;
  });
  const disabled = await googleLogin({ sub: "g-in", email: "student1@uni.edu", name: "طالب داخلي" });
  check("الحساب المعطَّل لا يدخل ⇒ error=disabled", disabled.callback.location === "/login?error=disabled" && disabled.session === null);
  const conflictLogin = await googleLogin({ sub: "g-other-sub", email: "ahmed.student@gmail.com", name: "منتحل" });
  check("بريد مرتبط بمعرّف Google آخر ⇒ error=conflict", conflictLogin.callback.location === "/login?error=conflict" && conflictLogin.session === null);

  /* ════════════ 3) المدرس: إنشاء المجموعات ════════════ */
  section("3) المدرس: إنشاء مجموعة وتوليد كود الانضمام");
  const doctorCookie = doctor.session as string;
  const doctorGroups0 = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: doctorCookie });
  check("مدرس جديد: لا مجموعات، وله مساقات قسمه لإنشاء مجموعات", doctorGroups0.status === 200 && doctorGroups0.json.groups.length === 0 && doctorGroups0.json.creatableCourses.length >= 1, doctorGroups0.json);
  const bootstrap0 = await call(bootstrapRoute.GET, "GET", "/api/teacher/bootstrap", { cookie: doctorCookie });
  check("مدرس بلا مجموعات: لوحته تعمل (0 مساق) بلا خطأ", bootstrap0.status === 200 && bootstrap0.json.courses.length === 0 && bootstrap0.json.sections.length === 0);

  const courseId = doctorGroups0.json.creatableCourses[0].id as string;
  const COURSE_FIELDS = { courseName: "  هياكل   البيانات (يدوي) ", courseCode: "cs-٢٠١" };
  const created = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS, name: "  شعبة   الأحد  " } });
  const group = created.json.group as { id: string; inviteCode: string; name: string; courseCode: string; studentCount: number; capacity: number; inviteEnabled: boolean };
  check("إنشاء مجموعة ⇒ 201 مع كود", created.status === 201 && Boolean(group?.inviteCode), created.json);
  check("الكود بصيغة <رمز المساق>-<6 رموز بلا لبس>", /^[A-Z0-9]+-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(group.inviteCode), group.inviteCode);
  check("الاسم نُظِّف من المسافات الزائدة", group.name === "شعبة الأحد");
  check("المجموعة فارغة ومفتوحة بسعة افتراضية", group.studentCount === 0 && group.inviteEnabled === true && group.capacity === groupsLib.GROUP_CAPACITY_DEFAULT);
  db = await storage.getDatabase();
  const newSection = db.sections.find((item) => item.id === group.id);
  check("الشعبة محفوظة باسم المدرس ومساقه", newSection?.teacherId === doctorUser?.teacherId && newSection?.courseId === courseId && newSection?.studentIds.length === 0);
  check("رمز الشعبة فريد ومنفصل عن الكود", Boolean(newSection) && db.sections.filter((item) => item.code === newSection?.code).length === 1);
  check("القاعدة سليمة بعد إنشاء مجموعة فارغة", integrity.validateDatabase(db).errors === 0, integrity.validateDatabase(db).issues.filter((i) => i.severity === "error").slice(0, 3));
  let qaOk = true;
  try {
    const built = analytics.buildQualityAssurance(db, new Date());
    qaOk = JSON.stringify(built).indexOf("NaN") < 0 && JSON.stringify(built).indexOf("Infinity") < 0;
  } catch {
    qaOk = false;
  }
  check("لوحة الجودة تتحمل مجموعة فارغة (لا NaN ولا استثناء)", qaOk);
  const bootstrap1 = await call(bootstrapRoute.GET, "GET", "/api/teacher/bootstrap", { cookie: doctorCookie });
  check("بعد الإنشاء يظهر المساق في لوحة المدرس", bootstrap1.json.courses.some((course: { id: string }) => course.id === courseId) && bootstrap1.json.sections.length === 1);

  const noCourse = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: {} });
  const badCourse = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId: "course-nope", ...COURSE_FIELDS } });
  const badName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS, name: "x".repeat(200) } });
  const badCap = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS, capacity: 100000 } });
  const htmlName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS, name: "<script>x</script>" } });
  check("بلا مساق ⇒ 400 · مساق غير موجود ⇒ 403", noCourse.status === 400 && badCourse.status === 403);
  check("اسم طويل أو يحوي وسوماً أو سعة خارج الحد ⇒ 400", badName.status === 400 && htmlName.status === 400 && badCap.status === 400);
  const noCourseName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, courseCode: "CS1" } });
  const htmlCourse = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, courseName: "<b>x</b>", courseCode: "CS1" } });
  const weirdCode = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, courseName: "مساق", courseCode: "CS#1;" } });
  /* رقم المساق صار يُولَّد تلقائياً (CRS-NNNN) فغيابه ليس خطأ (يُفحص في verify:navigation)؛ اسم المساق يبقى مطلوباً. */
  check("اسم المساق مفقود ⇒ 400 · رموز HTML أو رقم يدوي غير صالح ⇒ 400", noCourseName.status === 400 && htmlCourse.status === 400 && weirdCode.status === 400);
  check("اسم المساق ورقمه اليدويان محفوظان منظَّفين (مسافات + أرقام عربية ⇒ لاتينية + أحرف كبيرة)", newSection?.courseName === "هياكل البيانات (يدوي)" && newSection?.courseCode === "CS-201", [newSection?.courseName, newSection?.courseCode]);
  check("رمز الشعبة وكود الانضمام يبدآن برمز المساق اليدوي", (newSection?.code ?? "").startsWith("CS-201-G") && group.inviteCode.startsWith("CS201-"), [newSection?.code, group.inviteCode]);
  check("عرض المجموعة يحمل اسم المساق ورقمه اليدويين", created.json.group.courseCode === "CS-201" && created.json.group.courseName === "هياكل البيانات (يدوي)");
  const second = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS, capacity: 2 } });
  check("مجموعة ثانية بكود مختلف ورمز شعبة مختلف", second.status === 201 && second.json.group.inviteCode !== group.inviteCode && second.json.group.code !== created.json.group.code, second.json);
  const evilOrigin = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId }, headers: { origin: "http://evil.example" } });
  check("أصل مختلف (CSRF) ⇒ 403", evilOrigin.status === 403);

  /* الأدوار على المجموعات */
  const studentCreate = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: ahmed.session, body: { courseId } });
  const anonCreate = await call(groupsRoute.POST, "POST", "/api/groups", { body: { courseId } });
  check("الطالب لا ينشئ مجموعة ⇒ 403 · مجهول ⇒ 401", studentCreate.status === 403 && anonCreate.status === 401);
  const sami = (await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId: "usr-demo-sami" } })).cookies[auth.SESSION_COOKIE] as string;
  const muna = (await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId: "usr-demo-muna" } })).cookies[auth.SESSION_COOKIE] as string;
  const samiGroups = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: sami });
  check("د. سامي يرى مجموعاته فقط (لا مجموعة د. ليلى)", samiGroups.json.groups.length === 1 && !samiGroups.json.groups.some((g: { id: string }) => g.id === group.id));
  const samiPatch = await call(groupRoute.PATCH, "PATCH", `/api/groups/${group.id}`, { cookie: sami, body: { action: "regenerate_code" }, context: ctx(group.id) });
  check("مدرس آخر لا يعدّل مجموعتك ⇒ 403", samiPatch.status === 403, samiPatch.json);
  const munaGroups = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: muna });
  check("ضمان الجودة يقرأ كل المجموعات بلا أكواد انضمام", munaGroups.status === 200 && munaGroups.json.groups.length >= 5 && munaGroups.json.groups.every((g: { inviteCode: string | null }) => g.inviteCode === null));
  const munaPatch = await call(groupRoute.PATCH, "PATCH", `/api/groups/${group.id}`, { cookie: muna, body: { action: "set_invite", enabled: false }, context: ctx(group.id) });
  check("ضمان الجودة لا يعدّل المجموعات ⇒ 403", munaPatch.status === 403);
  const ahmedGroups0 = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: ahmed.session });
  check("الطالب يرى مجموعاته فقط وبلا أكواد", ahmedGroups0.status === 200 && ahmedGroups0.json.groups.length === 0);

  /* ════════════ 4) الطالب: الانضمام بالكود ════════════ */
  section("4) الطالب: الانضمام بالكود");
  const overviewEmpty = await call(overviewRoute.GET, "GET", "/api/student/overview", { cookie: ahmed.session });
  check("طالب بلا مجموعة: لوحته تعمل بلا مساقات", overviewEmpty.status === 200 && overviewEmpty.json.courses.length === 0, overviewEmpty.json);

  const wrong = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: ahmed.session, body: { code: "NOPE-AAAAAA" } });
  const empty = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: ahmed.session, body: { code: "  " } });
  check("كود خاطئ ⇒ 404 برسالة مفهومة · فارغ ⇒ 400", wrong.status === 404 && /غير صحيح/.test(wrong.json.error) && empty.status === 400);
  const messy = ` ${group.inviteCode.toLowerCase().replace("-", " - ")} `;
  const joined = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: ahmed.session, body: { code: messy } });
  check("الانضمام ينجح ولو بأحرف صغيرة ومسافات وفواصل مختلفة", joined.status === 200 && joined.json.alreadyMember === false && joined.json.group?.id === group.id, joined.json);
  check("استجابة الانضمام لا تكشف كود المجموعة", joined.json.group?.inviteCode === null);
  db = await storage.getDatabase();
  check("الطالب في قائمة الشعبة والشعبة في سجله", db.sections.find((item) => item.id === group.id)?.studentIds.includes(ahmedStudent?.id ?? "") === true && db.students.find((item) => item.id === ahmedStudent?.id)?.sectionIds.includes(group.id) === true);
  const studentGroupsView = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: ahmed.session });
  const mine = (studentGroupsView.json.groups as Array<{ id: string; courseCode: string; courseName: string }>).find((item) => item.id === group.id);
  check("الطالب المنضم يرى اسم المساق ورقمه اليدويين", mine?.courseCode === "CS-201" && mine?.courseName === "هياكل البيانات (يدوي)", mine);
  const joinedAgain = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: ahmed.session, body: { code: group.inviteCode } });
  check("التكرار آمن: alreadyMember بلا ازدواج", joinedAgain.status === 200 && joinedAgain.json.alreadyMember === true && (await storage.getDatabase()).sections.find((item) => item.id === group.id)?.studentIds.filter((id) => id === ahmedStudent?.id).length === 1);
  check("القاعدة سليمة بعد الانضمام", integrity.validateDatabase(await storage.getDatabase()).errors === 0);
  const ahmedGroups1 = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: ahmed.session });
  check("«مجموعاتي» تعرضها للطالب", ahmedGroups1.json.groups.length === 1 && ahmedGroups1.json.groups[0].id === group.id);
  const doctorGroups1 = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: doctorCookie });
  check("المدرس يرى العدد محدَّثاً", doctorGroups1.json.groups.find((g: { id: string }) => g.id === group.id)?.studentCount === 1);

  const instructorJoin = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: doctorCookie, body: { code: group.inviteCode } });
  check("المدرس لا ينضم كطالب ⇒ 403", instructorJoin.status === 403);
  const anonJoin = await call(joinRoute.POST, "POST", "/api/groups/join", { body: { code: group.inviteCode } });
  check("مجهول ⇒ 401", anonJoin.status === 401);

  const sameCourse = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: doctorCookie, body: { courseId, ...COURSE_FIELDS } });
  const otherCode = sameCourse.json.group.inviteCode as string;
  const dup = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: ahmed.session, body: { code: otherCode } });
  check("لا ينضم لمجموعة ثانية في المساق نفسه ⇒ 409", dup.status === 409 && dup.json.details?.code === "already_in_course", dup.json);

  /* إيقاف/فتح/تجديد */
  const closed = await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "set_invite", enabled: false }, context: ctx(second.json.group.id) });
  check("إيقاف الانضمام ⇒ 200 والحالة مغلقة", closed.status === 200 && closed.json.group.inviteEnabled === false);
  const sara = await googleLogin({ sub: "g-sara", email: "sara.k@gmail.com", name: "سارة خليل" });
  const joinClosed = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: sara.session, body: { code: second.json.group.inviteCode } });
  check("كود مجموعة موقوفة ⇒ 403 برسالة مفهومة", joinClosed.status === 403 && joinClosed.json.details?.code === "invite_closed", joinClosed.json);
  await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "set_invite", enabled: true }, context: ctx(second.json.group.id) });
  const joinSecond = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: sara.session, body: { code: second.json.group.inviteCode } });
  check("بعد إعادة الفتح ينضم ⇒ 200", joinSecond.status === 200);
  const bad = await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "set_invite", enabled: "yes" }, context: ctx(second.json.group.id) });
  const unknownAction = await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "explode" }, context: ctx(second.json.group.id) });
  const missingGroup = await call(groupRoute.PATCH, "PATCH", "/api/groups/sec-none", { cookie: doctorCookie, body: { action: "regenerate_code" }, context: ctx("sec-none") });
  check("enabled غير منطقي ⇒ 400 · إجراء مجهول ⇒ 400 · مجموعة غير موجودة ⇒ 404", bad.status === 400 && unknownAction.status === 400 && missingGroup.status === 404);

  const maya = await googleLogin({ sub: "g-maya", email: "maya@gmail.com", name: "مايا نصر" });
  const lia = await googleLogin({ sub: "g-lia", email: "lia@gmail.com", name: "ليا نصر" });
  const fullJoin = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: maya.session, body: { code: second.json.group.inviteCode } });
  check("سعة المجموعة (2) تُحترم ⇒ ينضم الثاني", fullJoin.status === 200);
  const overflow = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: lia.session, body: { code: second.json.group.inviteCode } });
  check("ممتلئة ⇒ 409", overflow.status === 409 && overflow.json.details?.code === "group_full", overflow.json);
  const relabel = await call(groupRoute.PATCH, "PATCH", `/api/groups/${group.id}`, { cookie: doctorCookie, body: { action: "update", courseName: "هياكل بيانات متقدمة", courseCode: "cs 301" }, context: ctx(group.id) });
  check("تعديل اسم المساق ورقمه بعد الإنشاء", relabel.status === 200 && relabel.json.group.courseName === "هياكل بيانات متقدمة" && relabel.json.group.courseCode === "CS 301", relabel.json);
  const relabelBad = await call(groupRoute.PATCH, "PATCH", `/api/groups/${group.id}`, { cookie: doctorCookie, body: { action: "update", courseName: "" }, context: ctx(group.id) });
  check("اسم مساق فارغ عند التعديل ⇒ 400", relabelBad.status === 400);
  const shrink = await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "update", capacity: 1 }, context: ctx(second.json.group.id) });
  const grow = await call(groupRoute.PATCH, "PATCH", `/api/groups/${second.json.group.id}`, { cookie: doctorCookie, body: { action: "update", capacity: 5, name: "الشعبة المسائية" }, context: ctx(second.json.group.id) });
  check("لا تقل السعة عن عدد الطلبة الحاليين ⇒ 400", shrink.status === 400);
  check("رفع السعة وتغيير الاسم ⇒ 200", grow.status === 200 && grow.json.group.capacity === 5 && grow.json.group.name === "الشعبة المسائية");
  const liaRetry = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: lia.session, body: { code: second.json.group.inviteCode } });
  check("بعد رفع السعة ينضم المنتظر", liaRetry.status === 200);

  const oldCode = group.inviteCode;
  const regen = await call(groupRoute.PATCH, "PATCH", `/api/groups/${group.id}`, { cookie: doctorCookie, body: { action: "regenerate_code" }, context: ctx(group.id) });
  check("كود جديد يختلف عن القديم", regen.status === 200 && regen.json.group.inviteCode !== oldCode && /^[A-Z0-9]+-[A-Z0-9]{6}$/.test(regen.json.group.inviteCode));
  const zed = await googleLogin({ sub: "g-zed", email: "zed@gmail.com", name: "زيد علي" });
  const oldCodeJoin = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: zed.session, body: { code: oldCode } });
  const newCodeJoin = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: zed.session, body: { code: regen.json.group.inviteCode } });
  check("الكود القديم يتوقف والجديد يعمل", oldCodeJoin.status === 404 && newCodeJoin.status === 200);
  check("المنضمون سابقاً يبقون بعد تجديد الكود", (await storage.getDatabase()).sections.find((item) => item.id === group.id)?.studentIds.includes(ahmedStudent?.id ?? "") === true);

  /* الانضمام بكود أثناء أول دخول */
  const nora = await googleLogin({ sub: "g-nora", email: "nora@gmail.com", name: "نورا يوسف" }, { invite: regen.json.group.inviteCode });
  db = await storage.getDatabase();
  const noraStudent = db.students.find((student) => student.email === "nora@gmail.com");
  check("كود الدعوة في الدخول الأول ⇒ حساب جديد + انضمام فوري", nora.callback.status === 302 && noraStudent?.sectionIds.includes(group.id) === true && /^\/student\?joined=1&group=/.test(nora.callback.location ?? ""), nora.callback.location);
  const wrongStart = await call(startRoute.GET, "GET", "/api/auth/google?code=ZZZZ-999999");
  check("كود دعوة خاطئ يُرفض قبل التحويل إلى Google ⇒ error=invalid_code", wrongStart.location === "/login?error=invalid_code" && wrongStart.status === 302);
  await storage.updateDatabase((draft) => {
    const target = draft.sections.find((item) => item.id === second.json.group.id);
    if (target) target.inviteEnabled = false;
  });
  const closedInvite = await googleLogin({ sub: "g-closed", email: "closed@gmail.com", name: "مغلق جداً" }, { invite: second.json.group.inviteCode });
  check("دعوة موقوفة: يُنشأ الحساب ويُبلَّغ بالسبب (joinError)", closedInvite.session !== null && /joinError=invite_closed/.test(closedInvite.callback.location ?? ""), closedInvite.callback.location);
  const existingJoin = await googleLogin({ sub: "g-zed", email: "zed@gmail.com", name: "زيد علي" }, { invite: regen.json.group.inviteCode });
  check("طالب موجود يدخل برابط دعوة مجموعته ⇒ already", /joined=already/.test(existingJoin.callback.location ?? ""), existingJoin.callback.location);
  const withNext = await googleLogin({ sub: "g-zed", email: "zed@gmail.com", name: "زيد علي" }, { next: "/knowledge-map" });
  check("الدخول يفتح «كل المجموعات» دائماً: next لآخر صفحة لا يُستعاد", withNext.callback.location === "/student", withNext.callback.location);
  const withDeepNext = await googleLogin({ sub: "g-zed", email: "zed@gmail.com", name: "زيد علي" }, { next: "/student?g=sec-x&tab=polls" });
  check("آخر مجموعة وتبويب (?g=&tab=) لا يُستعادان بعد الدخول", withDeepNext.callback.location === "/student", withDeepNext.callback.location);

  /* تحديد المعدل */
  let limited = 0;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const reply = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: zed.session, body: { code: `GUESS-${attempt}XXXXX` } });
    if (reply.status === 429) limited += 1;
  }
  check("تخمين الأكواد محدود المعدل (429)", limited >= 1, limited);

  /* ════════════ 5) رحلة المدرس الجديد إلى المحاضرات ════════════ */
  section("5) المدرس الجديد يصل إلى بيانات مساقه بصلاحياته فقط");
  const upload = await call(lecturesRoute.POST, "POST", "/api/lectures/upload", { cookie: sara.session });
  check("الطالب لا يرفع محاضرات ⇒ 403", upload.status === 403);
  const unknownCourseBootstrap = await call(bootstrapRoute.GET, "GET", "/api/teacher/bootstrap", { cookie: sara.session });
  check("الطالب لا يفتح لوحة المدرس ⇒ 403", unknownCourseBootstrap.status === 403);

  /* ════════════ 6) سلامة نهائية ════════════ */
  section("6) السلامة النهائية");
  db = await storage.getDatabase();
  const finalReport = integrity.validateDatabase(db);
  check("القاعدة سليمة بعد كل العمليات", finalReport.errors === 0, finalReport.issues.filter((i) => i.severity === "error").slice(0, 3));
  check("كل حسابات Google بلا تجزئة كلمة مرور وبـ googleSub", db.users.filter((user) => user.googleSub).every((user) => user.passwordHash === ""));
  const codes = db.sections.map((item) => groupsLib.groupCodeKey(item.groupCode));
  check("أكواد المجموعات فريدة عالمياً", new Set(codes).size === codes.length);
  check("لا أثر لحقول كلمة المرور في أي استجابة", !JSON.stringify([created.json, joined.json, doctorGroups1.json]).includes("passwordHash"));
  check("normalizeDigits في الأكواد: أرقام عربية = لاتينية", groupsLib.groupCodeKey("cs٢٠١-ab") === "CS201AB");

  googleAuth.setGoogleAuthFetch(null);
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${"─".repeat(48)}\nنجح: ${passed} | فشل: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("تعطّل الفحص:", error);
  process.exit(1);
});
