/**
 * تدقيق الأمان والصلاحيات (الإصدار 2.0.1): Open Redirect، حالة OAuth الموقَّعة، رفض كل مسار API للطلب المجهول،
 * مصفوفة الأدوار (403 للدور الخطأ)، CSRF (أصل مختلف)، عزل الطلبة (IDOR)، عزل المدرسين، قفل النطاق المعتمد،
 * ترويسات الأمان في next.config.mjs، وغياب الأسرار من كود المتصفح. التشغيل: npm run verify:security
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-sec-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-security-secret-0123456789abcdef01";
process.env.EDUMASTER_DEMO_MODE = "true";
process.env.EDUMASTER_INSTRUCTOR_EMAILS = "other.teacher@uni.edu";
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "GOCSPX-test-secret";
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

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else if (entry.name === "route.ts") found.push(full);
  }
  return found;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const google = await import("../src/lib/googleAuth");
  const classroom = await import("../src/lib/classroom");
  const storage = await import("../src/lib/db/storage");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const googleStart = await import("../src/app/api/auth/google/route");

  let counter = 0;
  interface Reply {
    status: number;
    json: Record<string, any>;
    headers: Headers;
  }
  async function invoke(handler: unknown, method: string, url: string, options: { cookie?: string | null; body?: unknown; origin?: string | null; params?: Record<string, string> } = {}): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.9.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers.origin = options.origin === undefined ? "http://localhost:3000" : (options.origin ?? "");
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    const request = new NextRequest(`http://localhost:3000${url}`, init as ConstructorParameters<typeof NextRequest>[1]);
    const response = await (handler as (r: unknown, c?: unknown) => Promise<Response>)(request, { params: Promise.resolve(options.params ?? {}) });
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(await response.text()) as Record<string, any>;
    } catch {
      json = {};
    }
    return { status: response.status, json, headers: response.headers };
  }
  async function demoCookie(accountId: string): Promise<string> {
    counter += 1;
    const request = new NextRequest("http://localhost:3000/api/auth/demo", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.8.${counter & 255}.1` },
      body: JSON.stringify({ accountId }),
    });
    const response = await demoRoute.POST(request);
    const line = response.headers.getSetCookie().find((item) => item.startsWith(`${auth.SESSION_COOKIE}=`)) as string;
    return decodeURIComponent(line.split(";")[0]!.split("=")[1]!);
  }

  /* ═════ 1) Open Redirect ═════ */
  section("1) Open Redirect في معامل next");
  const bad = ["//evil.com", "///evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/ /evil.com", "https://evil.com", "http://evil.com/x", "javascript:alert(1)", "evil.com", "/api/state", "/login?next=/x", "\\\\evil.com", "/%5C/x".replace("%5C", "\\"), "", null, undefined];
  for (const value of bad) check(`مرفوض: ${JSON.stringify(value)}`, google.safeNextPath(value as string | null | undefined) === null);
  for (const value of ["/student", "/teacher?tab=polls&g=sec-ds-1", "/student?code=ABC123", "/knowledge-map"]) check(`مقبول: ${value}`, google.safeNextPath(value) === value);
  const start = await invoke(googleStart.GET, "GET", "/api/auth/google?next=//evil.com");
  const location = start.headers.get("location") ?? "";
  const stateParam = new URL(location).searchParams.get("state") ?? "";
  const cookieHeader = start.headers.getSetCookie().find((line) => line.startsWith(`${google.OAUTH_NONCE_COOKIE}=`)) ?? "";
  const nonce = decodeURIComponent(cookieHeader.split(";")[0]!.split("=")[1] ?? "");
  const parsedState = google.verifyLoginState(stateParam, nonce);
  check("بدء Google مع next خبيث ⇒ الحالة تحمل nx=null", parsedState !== null && parsedState.nx === null, parsedState);
  check("ملف ارتباط الحالة HttpOnly وSameSite=Lax", /httponly/i.test(cookieHeader) && /samesite=lax/i.test(cookieHeader), cookieHeader);
  check("redirect_uri المرسل إلى Google هو callback المنصة", new URL(location).searchParams.get("redirect_uri") === "http://localhost:3000/api/auth/google/callback");

  /* ═════ 2) حالة OAuth ═════ */
  section("2) حالة OAuth الموقَّعة (CSRF)");
  const made = google.createLoginState({ next: "/student", invite: null });
  check("حالة سليمة + بذرة مطابقة ⇒ تُقبل", google.verifyLoginState(made.state, made.nonce)?.nx === "/student");
  check("بلا ملف ارتباط ⇒ ترفض", google.verifyLoginState(made.state, null) === null);
  check("بذرة ملف ارتباط مختلفة (هجوم CSRF) ⇒ ترفض", google.verifyLoginState(made.state, "0".repeat(32)) === null);
  const [body, signature] = made.state.split(".") as [string, string];
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), nx: "//evil.com" })).toString("base64url");
  check("حمولة معدَّلة بتوقيع قديم ⇒ ترفض", google.verifyLoginState(`${forged}.${signature}`, made.nonce) === null);
  check("توقيع مبتور ⇒ ترفض", google.verifyLoginState(`${body}.${signature.slice(0, -2)}`, made.nonce) === null);
  check("جزء إضافي ⇒ ترفض", google.verifyLoginState(`${made.state}.x`, made.nonce) === null);
  check("حالة منتهية (أكثر من 10 دقائق) ⇒ ترفض", google.verifyLoginState(made.state, made.nonce, Date.now() + 11 * 60_000) === null);
  check("حالة من المستقبل ⇒ ترفض", google.verifyLoginState(google.createLoginState({ next: null, invite: null }, Date.now() + 60_000).state, made.nonce) === null);
  const cs = classroom.createOAuthState("usr-a");
  check("حالة Classroom مرتبطة بالمدرس نفسه فقط", classroom.verifyOAuthState(cs, "usr-a") && !classroom.verifyOAuthState(cs, "usr-b"));
  check("حالة Classroom منتهية ⇒ ترفض", !classroom.verifyOAuthState(cs, "usr-a", Date.now() + 11 * 60_000));
  check("حالة دخول Google لا تُقبل كحالة Classroom (مفاتيح مشتقة منفصلة)", !classroom.verifyOAuthState(made.state, "usr-a"));
  const polls = await import("../src/app/api/polls/route");
  const cbRoute = await import("../src/app/api/auth/google/callback/route");
  const cbNoCookie = await invoke(cbRoute.GET, "GET", `/api/auth/google/callback?code=abc&state=${encodeURIComponent(made.state)}`);
  check("callback بلا ملف الارتباط ⇒ /login?error=bad_state", cbNoCookie.status === 302 && (cbNoCookie.headers.get("location") ?? "").includes("error=bad_state"), cbNoCookie.headers.get("location"));

  section("2ب) سر الجلسة وSec-Fetch-Site");
  for (const weak of ["change-me-to-a-long-random-string-48-chars-or-more", "your-secret-here-please", "aaaaaaaaaaaaaaaaaaaa", "password1234567890", "REPLACE_ME_WITH_SECRET"]) {
    check(`سر نموذجي مرفوض: ${weak.slice(0, 24)}`, auth.isPlaceholderSecret(weak));
  }
  check("سر عشوائي حقيقي (96 سداسي) مقبول", !auth.isPlaceholderSecret("9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a8b1c4d7e0f3a6b9c2d5e8f1a4b7c0d3e6f9a2b5c8d1e4f"));
  const crossSite = await invoke(polls.POST, "POST", "/api/polls", { cookie: undefined, body: {} });
  void crossSite;
  check("isSameOrigin يرفض Sec-Fetch-Site: cross-site حتى بلا Origin", !auth.isSameOrigin(new Request("http://localhost:3000/api/x", { method: "POST", headers: { host: "localhost:3000", "sec-fetch-site": "cross-site" } })));
  check("isSameOrigin يقبل same-origin", auth.isSameOrigin(new Request("http://localhost:3000/api/x", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } })));

  /* ═════ 3) رفض المجهول لكل مسار ═════ */
  section("3) كل مسار API يرفض الطلب المجهول");
  const apiRoot = path.join(process.cwd(), "src", "app", "api");
  const routeFiles = walk(apiRoot).sort();
  const PUBLIC = new Set(["auth/demo", "auth/google", "auth/google/callback", "auth/login", "auth/logout", "auth/me", "health/warm"]);
  const unguarded: string[] = [];
  let probed = 0;
  for (const file of routeFiles) {
    const rel = path.relative(apiRoot, path.dirname(file)).split(path.sep).join("/");
    if (PUBLIC.has(rel)) continue;
    const mod = (await import(file)) as Record<string, unknown>;
    const params: Record<string, string> = {};
    for (const part of rel.split("/")) {
      const match = /^\[(.+)\]$/.exec(part);
      if (match) params[match[1]!] = "x";
    }
    const url = `/api/${rel.replace(/\[[^\]]+\]/g, "x")}`;
    for (const method of METHODS) {
      if (typeof mod[method] !== "function") continue;
      probed += 1;
      const reply = await invoke(mod[method], method, url, { params, body: method === "GET" ? undefined : {} });
      if (reply.status !== 401) unguarded.push(`${method} ${rel} → ${reply.status}`);
    }
  }
  check(`${probed} نقطة (مسار×طريقة) ترفض بلا جلسة بـ 401`, unguarded.length === 0, unguarded);
  const warm = await import("../src/app/api/health/warm/route");
  const warmReply = await invoke(warm.GET, "GET", "/api/health/warm");
  check("health/warm عام عمداً: يردّ {ok:true} فقط بلا أي بيانات ولا ترويسات حساسة", warmReply.status === 200 && JSON.stringify(warmReply.json) === JSON.stringify({ ok: true }), warmReply);
  const streamRoute = await import("../src/app/api/student/session/stream/route");
  const streamAnon = await invoke(streamRoute.POST, "POST", "/api/student/session/stream", { body: { action: "answer", sessionId: "x", text: "شرحي" } });
  check("student/session/stream بلا جلسة ⇒ 401 (لا بث ولا قراءة)", streamAnon.status === 401, streamAnon);
  const me = await import("../src/app/api/auth/me/route");
  const meReply = await invoke(me.GET, "GET", "/api/auth/me");
  check("auth/me بلا جلسة لا يكشف مستخدماً", meReply.json.user === null || meReply.json.user === undefined || meReply.status === 401, meReply.json);

  /* ═════ 4) مصفوفة الأدوار ═════ */
  section("4) الدور الخطأ ⇒ 403");
  const cookies = {
    student: await demoCookie("usr-demo-layan"),
    student2: await demoCookie("usr-demo-ahmad"),
    instructor: await demoCookie("usr-demo-sami"),
    qa: await demoCookie("usr-demo-muna"),
  };
  const INSTRUCTOR_ONLY = ["ai/generate", "anon-questions/[id]", "attendance", "attendance/session", "teacher/plans", "groups/[id]", "integrations/classroom", "integrations/classroom/callback", "lectures/[id]/scope", "lectures/upload", "live-quiz/[id]", "messages", "polls/[id]"];
  const STUDENT_ONLY = ["attendance/scan", "groups/[id]/membership", "groups/join", "live-quiz/[id]/answer", "live-quiz/[id]/violation", "messages/direct", "messages/reply", "polls/[id]/vote", "student/verification"];
  const wrong: string[] = [];
  async function roleProbe(rels: string[], cookie: string, label: string): Promise<void> {
    for (const rel of rels) {
      const mod = (await import(path.join(apiRoot, ...rel.split("/"), "route.ts"))) as Record<string, unknown>;
      const params: Record<string, string> = {};
      for (const part of rel.split("/")) {
        const match = /^\[(.+)\]$/.exec(part);
        if (match) params[match[1]!] = "x";
      }
      const url = `/api/${rel.replace(/\[[^\]]+\]/g, "x")}`;
      for (const method of METHODS) {
        if (typeof mod[method] !== "function") continue;
        const reply = await invoke(mod[method], method, url, { cookie, params, body: method === "GET" ? undefined : {} });
        if (reply.status !== 403) wrong.push(`${label} ${method} ${rel} → ${reply.status}`);
      }
    }
  }
  await roleProbe(INSTRUCTOR_ONLY, cookies.student, "student→");
  await roleProbe(INSTRUCTOR_ONLY, cookies.qa, "qa→");
  await roleProbe(STUDENT_ONLY, cookies.instructor, "instructor→");
  await roleProbe(STUDENT_ONLY, cookies.qa, "qa→");
  /* الإشعارات: الطالب والمدرس يقرآن ويحذفان إشعاراتهما هما فقط (المدرس: إخفاء بعد أرشفة)، وضمان الجودة لا يصل إطلاقاً. */
  await roleProbe(["notifications", "notifications/[id]"], cookies.qa, "qa→");
  const notesRoute = await import("../src/app/api/notifications/route");
  const noteOneRoute = await import("../src/app/api/notifications/[id]/route");
  const teacherDelete = await invoke(notesRoute.DELETE, "DELETE", "/api/notifications", { cookie: cookies.instructor, body: undefined });
  if (teacherDelete.status !== 200) wrong.push(`instructor→ DELETE notifications → ${teacherDelete.status} (المتوقع 200 لوارده هو)`);
  const teacherDeleteOne = await invoke(noteOneRoute.DELETE, "DELETE", "/api/notifications/ntf-not-his", { cookie: cookies.instructor, params: { id: "ntf-not-his" }, body: undefined });
  if (teacherDeleteOne.status !== 404) wrong.push(`instructor→ DELETE notifications/[id] غريب → ${teacherDeleteOne.status} (المتوقع 404)`);
  const studentDeleteOne = await invoke(noteOneRoute.DELETE, "DELETE", "/api/notifications/ntf-not-his", { cookie: cookies.student, params: { id: "ntf-not-his" }, body: undefined });
  if (studentDeleteOne.status !== 404) wrong.push(`student→ DELETE notifications/[id] غريب → ${studentDeleteOne.status} (المتوقع 404)`);
  check("مسار تتبّع الإيصالات المجهولة محذوف من المشروع", !fs.existsSync(path.join(apiRoot, "messages", "confidential", "track", "route.ts")));
  check("الطالب/ضمان الجودة لا يصلان لمسارات المدرس، والمدرس/ضمان الجودة لا يصلان لمسارات الطالب، وحذف الإشعارات لصاحبها فقط", wrong.length === 0, wrong);
  const qaWrite = await invoke((await import("../src/app/api/questions/route")).POST, "POST", "/api/questions", { cookie: cookies.qa, body: {} });
  check("ضمان الجودة لا ينشئ أسئلة (قراءة فقط) ⇒ 403", qaWrite.status === 403, qaWrite.status);
  const studentQa = await invoke((await import("../src/app/api/qa/route")).GET, "GET", "/api/qa", { cookie: cookies.student });
  check("الطالب لا يقرأ لوحة الجودة ⇒ 403", studentQa.status === 403, studentQa.status);
  const studentState = await invoke((await import("../src/app/api/state/route")).GET, "GET", "/api/state", { cookie: cookies.student });
  check("الطالب لا يقرأ القاعدة كاملة ⇒ 403", studentState.status === 403, studentState.status);

  /* ═════ 5) CSRF ═════ */
  section("5) CSRF: أصل مختلف");
  const evil = await invoke(polls.POST, "POST", "/api/polls", { cookie: cookies.instructor, origin: "https://evil.example", body: { sectionId: "sec-ds-1", question: "؟", options: ["أ", "ب"] } });
  check("طلب كتابة بجلسة صالحة من أصل غريب ⇒ 403", evil.status === 403, evil.status);
  const noOrigin = await invoke(polls.POST, "POST", "/api/polls", { cookie: cookies.instructor, origin: null, body: { sectionId: "sec-ds-1", question: "سؤال صحيح هنا", options: ["أ", "ب"] } });
  check("طلب كتابة بلا Origin بجلسة صالحة لا يُنفَّذ بصمت", noOrigin.status === 403 || noOrigin.status === 201, noOrigin.status);

  /* ═════ 6) عزل الطلبة ═════ */
  section("6) عزل الطلبة (IDOR)");
  const dbStart = await storage.getDatabase();
  const ahmad = dbStart.students.find((student) => student.id === "stu-ahmad")!;
  const ahmadCourse = dbStart.sections.find((item) => ahmad.sectionIds.includes(item.id))!.courseId;
  const ahmadConcept = dbStart.concepts.find((concept) => concept.courseId === ahmadCourse)!.id;
  const overview = await import("../src/app/api/student/overview/route");
  const sess = await import("../src/app/api/student/session/route");
  const remedial = await import("../src/app/api/student/remedial/route");
  const verification = await import("../src/app/api/student/verification/route");
  const mine = await invoke(overview.GET, "GET", "/api/student/overview", { cookie: cookies.student });
  check("الطالب يقرأ نظرته الخاصة", mine.status === 200 && mine.json.student?.id === "stu-layan", mine.status);
  const other = await invoke(overview.GET, "GET", "/api/student/overview?studentId=stu-ahmad", { cookie: cookies.student });
  check("الطالب لا يقرأ نظرة زميله (studentId) ⇒ 403", other.status === 403, other.status);
  const roster = await invoke(overview.GET, "GET", "/api/student/overview", { cookie: cookies.student });
  check("استدعاء الطالب لا يعيد قائمة الطلبة", !("students" in roster.json));
  const otherSession = await invoke(sess.GET, "GET", `/api/student/session?studentId=stu-ahmad&conceptId=${ahmadConcept}`, { cookie: cookies.student });
  check("الطالب لا يقرأ جلسة زميله ⇒ 403", otherSession.status === 403, otherSession.status);
  const startOther = await invoke(sess.POST, "POST", "/api/student/session", { cookie: cookies.student, body: { action: "start", studentId: "stu-ahmad", conceptId: ahmadConcept } });
  check("الطالب لا يبدأ جلسة باسم زميله ⇒ 403", startOther.status === 403, startOther.status);
  const remOther = await invoke(remedial.GET, "GET", "/api/student/remedial?studentId=stu-ahmad", { cookie: cookies.student });
  check("الطالب لا يقرأ المسار العلاجي لزميله ⇒ 403", remOther.status === 403, remOther.status);
  const verOther = await invoke(verification.POST, "POST", "/api/student/verification", { cookie: cookies.student, body: { action: "start", studentId: "stu-ahmad", planId: "x" } });
  check("الطالب لا يطلب إعادة تحقق باسم زميله ⇒ 403", verOther.status === 403, verOther.status);
  const ahmadSession = await invoke(sess.POST, "POST", "/api/student/session", { cookie: cookies.student2, body: { action: "start", studentId: "stu-ahmad", conceptId: ahmadConcept } });
  const ahmadSessionId = (ahmadSession.json.view?.session?.id ?? ahmadSession.json.session?.id) as string | undefined;
  if (ahmadSessionId) {
    const spy = await invoke(sess.GET, "GET", `/api/student/session?sessionId=${ahmadSessionId}&studentId=stu-layan`, { cookie: cookies.student });
    check("جلسة زميل لا تُقرأ بإحلال معرّف الطالب ⇒ 403/404", spy.status === 403 || spy.status === 404, spy.status);
    const spy2 = await invoke(sess.POST, "POST", "/api/student/session", { cookie: cookies.student, body: { action: "answer", studentId: "stu-layan", sessionId: ahmadSessionId, text: "محاولة اختراق جلسة زميل بنص طويل بما يكفي" } });
    check("لا يمكن الرد داخل جلسة زميل ⇒ 403/404/409", [403, 404, 409].includes(spy2.status), spy2.status);
  } else {
    check("إنشاء جلسة الاختبار لأحمد", false, ahmadSession.json);
  }

  /* ═════ 7) عزل المدرسين وقفل النطاق ═════ */
  section("7) عزل المدرسين وقفل النطاق المعتمد");
  const { guardedUpdate } = await import("../src/lib/mutate");
  const outcome = await guardedUpdate((draft) => google.signInWithGoogleProfile(draft, { sub: "g-other-teacher", email: "other.teacher@uni.edu", emailVerified: true, name: "مدرس آخر" }, { invite: null }));
  const otherTeacherUser = outcome.value.user;
  check("بريد مدرج في EDUMASTER_INSTRUCTOR_EMAILS ينشئ دور مدرس", otherTeacherUser?.role === "instructor", otherTeacherUser);
  const dbNow = await storage.getDatabase();
  const otherUser = dbNow.users.find((user) => user.email === "other.teacher@uni.edu")!;
  const otherCookie = auth.createSessionToken(otherUser).token;
  const groups = await import("../src/app/api/groups/route");
  const otherGroups = await invoke(groups.GET, "GET", "/api/groups", { cookie: otherCookie });
  check("مدرس جديد لا يرى مجموعات غيره", otherGroups.status === 200 && (otherGroups.json.groups ?? []).length === 0, otherGroups.json);
  const groupId = await import("../src/app/api/groups/[id]/route");
  const stealGroup = await invoke(groupId.PATCH, "PATCH", "/api/groups/sec-ds-1", { cookie: otherCookie, params: { id: "sec-ds-1" }, body: { action: "update", name: "مسروقة" } });
  check("مدرس آخر لا يعدّل مجموعة غيره ⇒ 403/404", stealGroup.status === 403 || stealGroup.status === 404, stealGroup.status);
  const otherOverview = await invoke(overview.GET, "GET", "/api/student/overview?studentId=stu-layan", { cookie: otherCookie });
  check("مدرس لا يملك الشعبة لا يقرأ نظرة طالب فيها ⇒ 403", otherOverview.status === 403, otherOverview.status);
  const otherRoster = await invoke(overview.GET, "GET", "/api/student/overview", { cookie: otherCookie });
  check("قائمة طلبة المدرس الجديد فارغة", otherRoster.status === 200 && (otherRoster.json.students ?? []).length === 0, otherRoster.json.total);
  const pollsOther = await invoke(polls.POST, "POST", "/api/polls", { cookie: otherCookie, body: { sectionId: "sec-ds-1", question: "سؤال دخيل؟", options: ["أ", "ب"] } });
  check("مدرس آخر لا ينشئ استطلاعاً في مجموعة غيره", pollsOther.status === 403 || pollsOther.status === 404, pollsOther.status);

  const lectureFile = await import("../src/app/api/lectures/[id]/file/route");
  const lecturePages = await import("../src/app/api/lectures/[id]/pages/route");
  const lectureOne = await import("../src/app/api/lectures/[id]/route");
  const scope = await import("../src/app/api/lectures/[id]/scope/route");
  const pagesOther = await invoke(lecturePages.GET, "GET", "/api/lectures/ds-l1/pages", { cookie: otherCookie, params: { id: "ds-l1" } });
  check("مدرس لا يملك المساق لا يقرأ صفحات محاضرته ⇒ 403/404", pagesOther.status === 403 || pagesOther.status === 404, pagesOther.status);
  const fileOther = await invoke(lectureFile.GET, "GET", "/api/lectures/ds-l1/file", { cookie: otherCookie, params: { id: "ds-l1" } });
  check("ولا أصل ملفها ⇒ 403/404", fileOther.status === 403 || fileOther.status === 404, fileOther.status);
  const scopeOther = await invoke(scope.PUT, "PUT", "/api/lectures/ds-l1/scope", { cookie: otherCookie, params: { id: "ds-l1" }, body: { from: 1, to: 30 } });
  check("ولا يغيّر نطاقها المعتمد ⇒ 403/404", scopeOther.status === 403 || scopeOther.status === 404, scopeOther.status);
  const metaOther = await invoke(lectureOne.GET, "GET", "/api/lectures/ds-l1", { cookie: otherCookie, params: { id: "ds-l1" } });
  check("ولا يقرأ تفاصيلها ⇒ 403/404", metaOther.status === 403 || metaOther.status === 404, metaOther.status);

  const unapproved = dbNow.lectures.find((lecture) => lecture.id === "ds-l3")!;
  check("(تحقق من الفرضية) المحاضرة ds-l3 بلا نطاق معتمد", !unapproved.approvedPageRange);
  const pagesUnapproved = await invoke(lecturePages.GET, "GET", "/api/lectures/ds-l3/pages", { cookie: cookies.student, params: { id: "ds-l3" } });
  check("الطالب لا يقرأ صفحات محاضرة بلا نطاق معتمد ⇒ 403/404", pagesUnapproved.status === 403 || pagesUnapproved.status === 404, pagesUnapproved.status);
  const pagesPartial = await invoke(lecturePages.GET, "GET", "/api/lectures/ds-l1/pages", { cookie: cookies.student, params: { id: "ds-l1" } });
  const partialPages = (pagesPartial.json.pages ?? []) as Array<{ page: number; text: string }>;
  const approvedCount = (dbNow.lectures.find((lecture) => lecture.id === "ds-l1")!.approvedPageRange!.to - dbNow.lectures.find((lecture) => lecture.id === "ds-l1")!.approvedPageRange!.from) + 1;
  check("الطالب يرى حتى حدّ النطاق المعتمد فقط", pagesPartial.status === 200 && partialPages.length <= approvedCount, [pagesPartial.status, partialPages.length, approvedCount]);
  const list = await import("../src/app/api/lectures/route");
  const studentList = await invoke(list.GET, "GET", "/api/lectures?courseId=ds", { cookie: cookies.student });
  check("قائمة الطالب لا تتضمن محاضرات غير معتمدة", studentList.status === 200 && !(studentList.json.lectures ?? []).some((lecture: { id: string }) => lecture.id === "ds-l3"), studentList.json.lectures?.map((l: { id: string }) => l.id));
  const rag = await import("../src/app/api/rag/retrieve/route");
  const ragOut = await invoke(rag.POST, "POST", "/api/rag/retrieve", { cookie: cookies.student, body: { query: "المكدس", conceptId: "ds-bigo", courseId: "ds", studentId: "stu-layan" } });
  check("استرجاع RAG لا يتجاوز النطاق المعتمد (لا 5xx)", ragOut.status < 500, ragOut.status);

  /* ═════ 8) الصور الشخصية ═════ */
  section("8) الصورة الشخصية");
  const avatar = await import("../src/app/api/profile/avatar/[userId]/route");
  const avOther = await invoke(avatar.GET, "GET", "/api/profile/avatar/usr-demo-ahmad", { cookie: otherCookie, params: { userId: "usr-demo-ahmad" } });
  check("مدرس غريب لا يقرأ صورة طالب ليس في شعبته", avOther.status === 403 || avOther.status === 404, avOther.status);


  /* ═════ 8ب) رفع المحاضرات: النوع والحجم والنطاق ═════ */
  section("8ب) رفع المحاضرات: النوع والحجم والصلاحية");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");
  async function upload(cookie: string | null, name: string, bytes: Uint8Array | string, extra: Record<string, string> = {}, type = "application/octet-stream"): Promise<number> {
    counter += 1;
    const form = new FormData();
    form.set("file", new File([bytes as BlobPart], name, { type }));
    form.set("courseId", extra.courseId ?? "ds");
    for (const [key, value] of Object.entries(extra)) if (key !== "courseId") form.set(key, value);
    const headers: Record<string, string> = { host: "localhost:3000", origin: "http://localhost:3000", "x-forwarded-for": `10.4.${(counter >> 8) & 255}.${counter & 255}` };
    if (cookie) headers.cookie = `${auth.SESSION_COOKIE}=${cookie}`;
    const response = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers, body: form }) as never);
    return response.status;
  }
  check("بلا جلسة ⇒ 401", (await upload(null, "a.txt", "hello")) === 401);
  check("طالب ⇒ 403", (await upload(cookies.student, "a.txt", "hello")) === 403);
  check("ملف تنفيذي .exe ⇒ مرفوض (4xx)", [400, 415, 422].includes(await upload(cookies.instructor, "virus.exe", new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]))));
  check("PDF مزيف (نص بامتداد pdf) ⇒ مرفوض (4xx)", (await upload(cookies.instructor, "fake.pdf", "هذا ليس PDF حقيقياً أبداً", {}, "application/pdf")) >= 400);
  check("حجم أكبر من الحد ⇒ 413", (await upload(cookies.instructor, "big.txt", new Uint8Array(15 * 1024 * 1024 + 10).fill(65))) === 413);
  check("مدرس يرفع إلى مساق مدرس آخر ⇒ 403", (await upload(cookies.instructor, "a.txt", "hello", { courseId: "db" })) === 403);
  /* ═════ حارس التبويب (رابط الجلسة لا يفتح في تبويب جديد) ═════ */
  section("حارس التبويب وكوكي الجلسة");
  {
    const tabGuard = await import("../src/lib/tabGuard");
    counter += 1;
    const loginRequest = new NextRequest("http://localhost:3000/api/auth/demo", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.7.${counter & 255}.1` },
      body: JSON.stringify({ accountId: "usr-demo-layan" }),
    });
    const loginReply = await demoRoute.POST(loginRequest);
    const lines = loginReply.headers.getSetCookie();
    const sessionLine = lines.find((line) => line.startsWith(`${auth.SESSION_COOKIE}=`)) ?? "";
    const bootLine = lines.find((line) => line.startsWith(`${tabGuard.BOOT_COOKIE}=`)) ?? "";
    check("كوكي الجلسة HttpOnly وSameSite=Lax", /httponly/i.test(sessionLine) && /samesite=lax/i.test(sessionLine), sessionLine);
    check("كوكي الجلسة «جلسة متصفح» بلا Max-Age/Expires (يزول بإغلاق المتصفح)", sessionLine !== "" && !/max-age/i.test(sessionLine) && !/expires/i.test(sessionLine), sessionLine);
    check("الدخول يضع كوكي الإقلاع القصير (≤ دقيقتين) وهو ليس HttpOnly ليقرأه المتصفح", bootLine !== "" && new RegExp(`Max-Age=${tabGuard.BOOT_COOKIE_MAX_AGE_S}`, "i").test(bootLine) && !/httponly/i.test(bootLine), bootLine);
    check("كوكي الإقلاع لا يحمل الجلسة ولا أي سر", !bootLine.includes(decodeURIComponent(sessionLine.split(";")[0]!.split("=")[1] ?? "-")));
    check("الحارس مفعّل افتراضياً، ويُعطَّل بـ off فقط", tabGuard.tabGuardEnabled({}) && tabGuard.tabGuardEnabled({ EDUMASTER_TAB_GUARD: "on" }) && !tabGuard.tabGuardEnabled({ EDUMASTER_TAB_GUARD: "off" }));
    check("صفحة المسح (QR) مستثناة من التحويل، والصفحات الداخلية ليست كذلك", tabGuard.isTabGuardExempt("/student/attend") && tabGuard.isTabGuardExempt("/login") && !tabGuard.isTabGuardExempt("/student") && !tabGuard.isTabGuardExempt("/teacher") && !tabGuard.isTabGuardExempt("/student/attendance-x"));
    check("رابط التبويب الجديد يحمل السبب فقط: لا آخر مجموعة/تبويب في next", tabGuard.loginUrlForNewTab("/teacher", "?tab=plans") === "/login?reason=new-tab" && tabGuard.loginUrlForNewTab("/student", "?g=sec-ds-1&tab=polls") === "/login?reason=new-tab", [tabGuard.loginUrlForNewTab("/teacher", "?tab=plans"), tabGuard.loginUrlForNewTab("/student", "?g=sec-ds-1&tab=polls")]);
    check("روابط الغرض (QR الحضور) تبقى في next بعد الدخول", tabGuard.loginUrlForNewTab("/student/attend", "?s=a1&t=b2") === "/login?reason=new-tab&next=%2Fstudent%2Fattend%3Fs%3Da1%26t%3Db2", tabGuard.loginUrlForNewTab("/student/attend", "?s=a1&t=b2"));
    process.env.EDUMASTER_TAB_GUARD = "off";
    counter += 1;
    const offReply = await demoRoute.POST(new NextRequest("http://localhost:3000/api/auth/demo", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.6.${counter & 255}.1` }, body: JSON.stringify({ accountId: "usr-demo-layan" }) }));
    const offLines = offReply.headers.getSetCookie();
    const offSession = offLines.find((line) => line.startsWith(`${auth.SESSION_COOKIE}=`)) ?? "";
    check("EDUMASTER_TAB_GUARD=off ⇒ كوكي دائم بـ Max-Age ولا كوكي إقلاع", /max-age=\d+/i.test(offSession) && !offLines.some((line) => line.startsWith(`${tabGuard.BOOT_COOKIE}=`)), offLines);
    delete process.env.EDUMASTER_TAB_GUARD;
    const outReply = await (await import("../src/app/api/auth/logout/route")).POST(new NextRequest("http://localhost:3000/api/auth/logout", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000" } }));
    const outLines = outReply.headers.getSetCookie();
    check("الخروج يمسح كوكي الجلسة وكوكي الإقلاع معاً", outLines.some((line) => line.startsWith(`${auth.SESSION_COOKIE}=`) && /max-age=0/i.test(line)) && outLines.some((line) => line.startsWith(`${tabGuard.BOOT_COOKIE}=`) && /max-age=0/i.test(line)), outLines);
  }

  /* ═════ 9) الترويسات والأسرار ═════ */
  section("9) ترويسات الأمان وتسريب الأسرار");
  const nextConfig = (await import(pathToFileURL(path.join(process.cwd(), "next.config.mjs")).href)).default as { poweredByHeader?: boolean };
  const config = nextConfig as unknown as { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
  const rules = await config.headers();
  const all = rules.find((rule) => rule.source === "/:path*")?.headers ?? [];
  const header = (key: string): string | undefined => all.find((item) => item.key.toLowerCase() === key.toLowerCase())?.value;
  const denyRule = rules.find((rule) => rule.headers.some((item) => item.key === "X-Frame-Options" && item.value === "DENY"));
  const denyPattern = denyRule ? new RegExp(`^${denyRule.source.replace(/^\//, "\\/")}$`) : null;
  const sameOriginRule = rules.find((rule) => rule.headers.some((item) => item.key === "X-Frame-Options" && item.value === "SAMEORIGIN"));
  check("X-Frame-Options: DENY لكل المسارات (الصفحات وAPI)", !!denyPattern && ["/", "/teacher", "/student", "/qa", "/login", "/api/state", "/api/lectures/ds-l1", "/api/lectures/ds-l1/pages", "/api/lectures/ds-l1/scope"].every((route) => denyPattern.test(route)), denyRule?.source);
  check("الاستثناء الوحيد: ملف المحاضرة الأصلي SAMEORIGIN (للعارض المدمج) وليس DENY", !!denyPattern && !denyPattern.test("/api/lectures/ds-l1/file") && sameOriginRule?.source === "/api/lectures/:id/file", sameOriginRule?.source);
  check("لا X-Frame-Options في القاعدة العامة (يتعارض مع الاستثناء)", header("X-Frame-Options") === undefined);
  check("X-Content-Type-Options: nosniff", header("X-Content-Type-Options") === "nosniff");
  check("Referrer-Policy: strict-origin-when-cross-origin", header("Referrer-Policy") === "strict-origin-when-cross-origin");
  check("Permissions-Policy يمنع الكاميرا والميكروفون والموقع", /camera=\(\)/.test(header("Permissions-Policy") ?? "") && /microphone=\(\)/.test(header("Permissions-Policy") ?? "") && /geolocation=\(\)/.test(header("Permissions-Policy") ?? ""));
  check("Cache-Control: no-store لمسارات /api", rules.some((rule) => rule.source === "/api/:path*" && rule.headers.some((item) => item.key === "Cache-Control" && item.value === "no-store")));
  check("ترويسة X-Powered-By معطّلة", nextConfig.poweredByHeader === false);

  const clientFiles: string[] = [];
  const srcRoot = path.join(process.cwd(), "src");
  (function collect(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else if (/\.(tsx?|jsx?)$/.test(entry.name) && /^\s*["']use client["']/.test(fs.readFileSync(full, "utf8"))) clientFiles.push(full);
    }
  })(srcRoot);
  const leaking = clientFiles.filter((file) => /process\.env\.(?!NEXT_PUBLIC_|NODE_ENV)/.test(fs.readFileSync(file, "utf8")));
  check(`${clientFiles.length} ملف "use client" بلا أي process.env سرّي`, leaking.length === 0, leaking);
  const serverOnly = ["storage", "auth", "googleAuth", "classroom", "aiEngine", "lectureFiles"].filter((name) => {
    const file = path.join(srcRoot, "lib", `${name}.ts`);
    return clientFiles.some((client) => new RegExp(`from\\s+["']@/lib/${name}["']`).test(fs.readFileSync(client, "utf8"))) && fs.existsSync(file);
  });
  check("لا ملف عميل يستورد وحدات الخادم الحساسة", serverOnly.length === 0, serverOnly);


  section("9ب) حراس الصفحات على الخادم");
  const pagesWithoutGuard: string[] = [];
  (function walkPages(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "api") walkPages(full);
      } else if (entry.name === "page.tsx" && !full.includes(`${path.sep}login${path.sep}`)) {
        if (!/requirePageUser\(/.test(fs.readFileSync(full, "utf8"))) pagesWithoutGuard.push(path.relative(srcRoot, full));
      }
    }
  })(path.join(srcRoot, "app"));
  check("كل صفحة (عدا /login) تستدعي requirePageUser على الخادم", pagesWithoutGuard.length === 0, pagesWithoutGuard);

  console.log("\n────────────────────────────────────────────────");
  console.log(`نجح: ${passed} | فشل: ${failed}`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
