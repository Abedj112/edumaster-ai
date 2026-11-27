/**
 * فحص طبقة التحقق (zod) والصلاحيات على مستوى الـ API على قاعدة فارغة:
 *  ① كل مسار محمي يرفض الطلب بلا جلسة (401) ويرفض الدور الخطأ (403) — بوابة RBAC الخادمية.
 *  ② المدخلات المشوّهة (أنواع خاطئة، معرّفات خبيثة، حقول ناقصة، استعلامات ملغّمة) تُرفض 400/404 قبل أي كتابة.
 *  ③ لا تتغير قاعدة البيانات بعد أي طلب مرفوض (بصمة كاملة قبل/بعد).
 * التشغيل: npm run verify:validation
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-validation-"));
process.env.EDUMASTER_SESSION_SECRET = "5b1e7c3a9d2f4e6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9f2a4b6c8d0e1f3a";
process.env.EDUMASTER_UNIVERSITY_DOMAIN = "hebron.edu";
process.env.EDUMASTER_ADMIN_TOKEN = "validation-admin-token-3d8f1a6c2e9b7045";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_SEED", "EDUMASTER_DEMO_MODE", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[key];
process.env.EDUMASTER_DEPT_HEAD_CODE = "Validation-Head-Code-2026!";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

type Handler = (request: unknown, context: unknown) => Promise<Response>;

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const google = await import("../src/lib/googleAuth");

  let counter = 0;
  async function call(handler: Handler | undefined, method: string, url: string, options: { token?: string | null; body?: unknown; raw?: string; id?: string } = {}): Promise<{ status: number; text: string }> {
    if (!handler) return { status: 405, text: "no handler" };
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.31.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.token) headers.cookie = `${auth.SESSION_COOKIE}=${options.token}`;
    const init: Record<string, unknown> = { method, headers };
    if (options.body !== undefined || options.raw !== undefined) {
      headers["content-type"] = "application/json";
      init.body = options.raw ?? JSON.stringify(options.body);
    }
    if (method !== "GET") headers.origin = "http://localhost:3000";
    try {
      const response = await handler(new NextRequest(`http://localhost:3000${url}`, init as never), { params: Promise.resolve({ id: options.id ?? "x", userId: options.id ?? "x" }) });
      return { status: response.status, text: await response.text() };
    } catch (error) {
      return { status: 599, text: String(error) };
    }
  }

  async function signIn(email: string, name: string, sub: string): Promise<string> {
    let userId = "";
    await storage.updateDatabase((draft) => {
      userId = google.signInWithGoogleProfile(draft, { sub, email, emailVerified: true, name }, { invite: null }).user.id;
    });
    const user = (await storage.getDatabase()).users.find((item) => item.id === userId)!;
    return auth.createSessionToken(user).token;
  }
  const teacher = await signIn("validation.teacher@hebron.edu", "مدرس التحقق", "g-val-teacher");
  const student = await signIn("validation.student@gmail.com", "طالب التحقق", "g-val-student");
  const student2 = await signIn("validation.student2@gmail.com", "طالب ثانٍ", "g-val-student-2");
  const qa = await signIn("validation.qa@hebron.edu", "جودة", "g-val-qa");
  await storage.updateDatabase((draft) => {
    const user = draft.users.find((item) => item.email === "validation.qa@hebron.edu");
    if (user) user.role = "qa_admin";
  });
  const qaToken = auth.createSessionToken((await storage.getDatabase()).users.find((item) => item.email === "validation.qa@hebron.edu")!).token;
  void qa;

  const fingerprint = async (): Promise<string> => crypto.createHash("sha256").update(JSON.stringify(await storage.getDatabase())).digest("hex");

  const load = async (route: string): Promise<Record<string, Handler>> => (await import(`../src/app/api/${route}/route`)) as Record<string, Handler>;

  /* ① بلا جلسة وبالدور الخطأ */
  section("① RBAC على كل مسار (بلا جلسة ⇒ 401، دور خاطئ ⇒ 403)");
  const PUBLIC = new Set(["auth/login:POST", "auth/google:GET", "auth/google/callback:GET", "auth/logout:POST", "auth/me:GET", "session:GET", "auth/demo:GET", "auth/demo:POST", "ai/status:GET", "integrations/classroom/callback:GET"]);
  const routes = [
    "ai/evaluate", "ai/generate", "ai/status", "anon-questions", "anon-questions/[id]", "attendance", "attendance/scan", "attendance/session", "auth/dept-head", "events", "groups", "groups/[id]",
    "groups/[id]/membership", "groups/join", "integrations/classroom", "knowledge-map", "lectures", "lectures/[id]", "lectures/[id]/file", "lectures/[id]/pages", "lectures/[id]/scope", "lectures/upload",
    "live-quiz", "live-quiz/[id]", "live-quiz/[id]/answer", "live-quiz/[id]/violation", "messages", "messages/confidential", "messages/confidential/[id]", "messages/confidential/track", "messages/direct",
    "messages/reply", "notifications", "online-lecture", "polls", "polls/[id]", "polls/[id]/vote", "profile", "profile/avatar/[userId]", "qa", "qa/alerts", "qa/export", "questions", "questions/[id]",
    "rag/retrieve", "state", "student/overview", "student/remedial", "student/session", "student/verification", "teacher/bootstrap", "teacher/plans", "teacher/students",
  ];
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
  const modules = new Map<string, Record<string, Handler>>();
  modules.set("auth/login", await load("auth/login"));
  for (const route of routes) modules.set(route, await load(route));
  let unauthChecked = 0;
  for (const [route, mod] of modules) {
    for (const method of METHODS) {
      if (typeof mod[method] !== "function" || PUBLIC.has(`${route}:${method}`)) continue;
      const url = `/api/${route.replace(/\[(\w+)\]/g, "x")}`;
      const result = await call(mod[method], method, url, method === "GET" || method === "DELETE" ? {} : { body: {} });
      unauthChecked += 1;
      check(`بلا جلسة ${method} ${route} ⇒ 401`, result.status === 401, result.status);
    }
  }
  console.log(`  فُحص ${unauthChecked} مساراً/طريقة بلا جلسة`);

  const TEACHER_ONLY: Array<[string, string]> = [
    ["anon-questions", "GET"], ["attendance", "GET"], ["attendance", "PUT"], ["attendance/session", "POST"], ["groups", "POST"], ["lectures/upload", "POST"], ["live-quiz", "POST"],
    ["online-lecture", "POST"], ["polls", "POST"], ["questions", "POST"], ["teacher/bootstrap", "GET"], ["teacher/plans", "POST"], ["teacher/students", "GET"], ["ai/generate", "POST"],
  ];
  for (const [route, method] of TEACHER_ONLY) {
    const mod = modules.get(route)!;
    const result = await call(mod[method], method, `/api/${route}`, { token: student, body: method === "GET" ? undefined : {} });
    check(`الطالب ⇒ 403 على ${method} ${route}`, result.status === 403, result.status);
  }
  for (const [route, method] of [["qa", "GET"], ["qa/export", "GET"], ["qa/alerts", "POST"]] as Array<[string, string]>) {
    const mod = modules.get(route)!;
    const asStudent = await call(mod[method], method, `/api/${route}`, { token: student, body: method === "GET" ? undefined : {} });
    check(`الطالب ⇒ 403 على ${method} ${route}`, asStudent.status === 403, asStudent.status);
  }
  const resetAsTeacher = await call(modules.get("state")!.POST, "POST", "/api/state", { token: teacher, body: { action: "reset" } });
  const resetAsStudent = await call(modules.get("state")!.POST, "POST", "/api/state", { token: student, body: { action: "reset" } });
  check("إعادة التهيئة (state POST) مقصورة على ضمان الجودة", resetAsTeacher.status === 403 && resetAsStudent.status === 403, { t: resetAsTeacher.status, s: resetAsStudent.status });
  const directAsTeacher = await call(modules.get("messages/direct")!.POST, "POST", "/api/messages/direct", { token: teacher, body: { sectionId: "s1", text: "x" } });
  check("messages/direct مقصورة على الطالب (المدرس ⇒ 403)", directAsTeacher.status === 403, directAsTeacher.status);
  void qaToken;

  /* ② مدخلات مشوّهة */
  section("② رفض المدخلات المشوّهة قبل المنطق (400/404) ودون تغيير القاعدة");
  const EVIL = "../../etc/passwd";
  const longText = "x".repeat(30_000);
  type Case = { route: string; method: string; token: string; body?: unknown; query?: string; id?: string; label: string };
  const cases: Case[] = [
    { route: "ai/evaluate", method: "POST", token: student, body: { answer: 123 }, label: "answer ليست نصاً" },
    { route: "ai/evaluate", method: "POST", token: student, body: { answer: longText }, label: "answer أطول من الحد" },
    { route: "ai/evaluate", method: "POST", token: student, body: { answer: "ok", conceptId: EVIL }, label: "conceptId ملغّم" },
    { route: "ai/evaluate", method: "POST", token: student, body: { answer: "ok", kind: "nonsense" }, label: "kind خارج القائمة" },
    { route: "ai/generate", method: "POST", token: teacher, body: { conceptId: 5 }, label: "conceptId رقم" },
    { route: "ai/generate", method: "POST", token: teacher, body: { conceptId: "c1", perKind: 99 }, label: "perKind خارج المدى" },
    { route: "anon-questions", method: "POST", token: student, body: { sectionId: EVIL, text: "؟" }, label: "sectionId ملغّم" },
    { route: "anon-questions", method: "POST", token: student, body: { sectionId: "s1", text: longText }, label: "نص طويل جداً" },
    { route: "anon-questions/[id]", method: "PATCH", token: teacher, body: { status: 7 }, label: "status رقم" },
    { route: "anon-questions/[id]", method: "PATCH", token: teacher, body: { status: "answered" }, id: "bad id!", label: "معرّف مسار خبيث" },
    { route: "attendance", method: "PUT", token: teacher, body: { sectionId: "s1", date: "2026-01-01", marks: "all" }, label: "marks ليست مصفوفة" },
    { route: "attendance", method: "PUT", token: teacher, body: { sectionId: {}, date: "2026-01-01", marks: [] }, label: "sectionId كائن" },
    { route: "attendance", method: "GET", token: teacher, query: `?id=${encodeURIComponent(EVIL)}`, label: "استعلام id ملغّم" },
    { route: "attendance/scan", method: "POST", token: student, body: { sessionId: "s", token: 1 }, label: "token رقم" },
    { route: "attendance/scan", method: "GET", token: student, query: "?sessionId=a%20b%3Cscript%3E", label: "sessionId ملغّم" },
    { route: "attendance/session", method: "POST", token: teacher, body: { action: "explode" }, label: "action خارج القائمة" },
    { route: "attendance/session", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
    { route: "auth/login", method: "POST", token: "", body: { identifier: 5, password: "x" }, label: "identifier رقم" },
    { route: "auth/login", method: "POST", token: "", body: { password: "x" }, label: "بلا identifier" },
    { route: "auth/dept-head", method: "POST", token: teacher, body: { code: 12345 }, label: "code رقم" },
    { route: "groups", method: "POST", token: teacher, body: { name: ["x"] }, label: "name مصفوفة" },
    { route: "groups/[id]", method: "PATCH", token: teacher, body: { action: "archive" }, id: "../x", label: "معرّف مجموعة خبيث" },
    { route: "groups/[id]", method: "PATCH", token: teacher, body: { action: 5 }, id: "g1", label: "action رقم" },
    { route: "groups/[id]/membership", method: "PATCH", token: student, body: { action: "delete" }, id: "g1", label: "action غير مسموح" },
    { route: "groups/join", method: "POST", token: student, body: { code: 9 }, label: "code رقم" },
    { route: "groups/join", method: "POST", token: student, body: {}, label: "بلا code" },
    { route: "integrations/classroom", method: "POST", token: teacher, body: { action: {} }, label: "action كائن" },
    { route: "lectures", method: "GET", token: teacher, query: `?courseId=${encodeURIComponent(EVIL)}`, label: "courseId ملغّم" },
    { route: "lectures/[id]", method: "GET", token: teacher, id: "a/b", label: "معرّف محاضرة ملغّم" },
    { route: "lectures/[id]", method: "GET", token: teacher, id: "l1", query: "?pages=maybe", label: "pages غير منطقي" },
    { route: "lectures/[id]/scope", method: "PUT", token: teacher, body: { from: "a" }, id: "l1", label: "from نص" },
    { route: "live-quiz", method: "POST", token: teacher, body: { sectionId: "s1", questions: [] }, label: "أسئلة فارغة" },
    { route: "live-quiz", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
    { route: "live-quiz/[id]", method: "PATCH", token: teacher, body: { action: "destroy" }, id: "q1", label: "action خارج القائمة" },
    { route: "live-quiz/[id]/answer", method: "POST", token: student, body: { questionId: "q", choice: "A" }, id: "q1", label: "choice نص" },
    { route: "messages/direct", method: "POST", token: student, body: { sectionId: "s1", text: 5 }, label: "text رقم" },
    { route: "messages/reply", method: "POST", token: student, body: { messageId: EVIL, text: "x" }, label: "messageId ملغّم" },
    { route: "messages", method: "POST", token: teacher, body: { sectionId: "s1", studentIds: "all", body: "x" }, label: "studentIds ليست مصفوفة" },
    { route: "messages", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
    { route: "messages/confidential", method: "POST", token: student, body: { subject: 1, text: "x" }, label: "subject رقم" },
    { route: "notifications", method: "POST", token: student, body: { id: { $ne: 1 } }, label: "id كائن (NoSQL-style)" },
    { route: "online-lecture", method: "POST", token: teacher, body: { action: "hack", sectionId: "s1" }, label: "action خارج القائمة" },
    { route: "online-lecture", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
    { route: "polls", method: "POST", token: teacher, body: { sectionId: "s1", question: "q", options: ["a"] }, label: "خيار واحد فقط" },
    { route: "polls/[id]", method: "PATCH", token: teacher, body: { action: 3 }, id: "p1", label: "action رقم" },
    { route: "polls/[id]/vote", method: "POST", token: student, body: { optionId: 3 }, id: "p1", label: "optionId رقم" },
    { route: "profile", method: "PATCH", token: student, body: { avatar: 5 }, label: "avatar رقم" },
    { route: "profile/avatar/[userId]", method: "GET", token: student, id: "../u", label: "userId ملغّم" },
    { route: "qa/alerts", method: "POST", token: qaToken, body: { studentId: 5 }, label: "studentId رقم" },
    { route: "questions", method: "POST", token: teacher, body: { ids: "all", action: "approve" }, label: "ids ليست مصفوفة" },
    { route: "questions/[id]", method: "PATCH", token: teacher, body: { action: 9 }, id: "q1", label: "action رقم" },
    { route: "rag/retrieve", method: "POST", token: teacher, body: { topK: 9999 }, label: "topK خارج المدى" },
    { route: "state", method: "POST", token: qaToken, body: { action: "wipe" }, label: "action غير reset" },
    { route: "student/overview", method: "GET", token: student, query: `?studentId=${encodeURIComponent(EVIL)}`, label: "studentId ملغّم" },
    { route: "student/remedial", method: "POST", token: student, body: { studentId: 5 }, label: "studentId رقم" },
    { route: "student/session", method: "POST", token: student, body: { text: {} }, label: "text كائن" },
    { route: "student/verification", method: "POST", token: student, body: { answers: "x" }, label: "answers ليست مصفوفة" },
    { route: "teacher/bootstrap", method: "GET", token: teacher, query: `?courseId=${encodeURIComponent(EVIL)}`, label: "courseId ملغّم" },
    { route: "teacher/plans", method: "POST", token: teacher, body: { action: "nuke" }, label: "action خارج القائمة" },
    { route: "teacher/plans", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
    { route: "teacher/students", method: "GET", token: teacher, query: `?sectionId=${encodeURIComponent(EVIL)}`, label: "sectionId ملغّم" },
  ];
  const before = await fingerprint();
  for (const item of cases) {
    const mod = modules.get(item.route)!;
    const url = `/api/${item.route.replace(/\[(\w+)\]/g, "x")}${item.query ?? ""}`;
    const result = await call(mod[item.method], item.method, url, { token: item.token || null, body: item.body, id: item.id });
    check(`${item.method} ${item.route}: ${item.label} ⇒ 400/404`, result.status === 400 || result.status === 404, result.status);
  }
  check("قاعدة البيانات لم تتغير بعد كل الطلبات المرفوضة", (await fingerprint()) === before);

  section("③ JSON تالف وأجسام ليست كائنات");
  for (const route of ["ai/evaluate", "anon-questions", "groups", "groups/join", "online-lecture", "polls", "questions"]) {
    const mod = modules.get(route)!;
    const token = route === "anon-questions" ? student2 : ["ai/evaluate", "groups/join"].includes(route) ? student : teacher;
    const broken = await call(mod.POST, "POST", `/api/${route}`, { token, raw: "{not json" });
    const arrayBody = await call(mod.POST, "POST", `/api/${route}`, { token, body: [1, 2, 3] });
    const nullBody = await call(mod.POST, "POST", `/api/${route}`, { token, raw: "null" });
    check(`${route}: JSON تالف ⇒ 400`, broken.status === 400, broken.status);
    check(`${route}: مصفوفة بدل كائن ⇒ 400`, arrayBody.status === 400, arrayBody.status);
    check(`${route}: null ⇒ 400`, nullBody.status === 400, nullBody.status);
  }
  check("القاعدة سليمة بعد JSON التالف", (await fingerprint()) === before);

  console.log(`\nالنتيجة: ${passed} نجح، ${failed} فشل`);
  fs.rmSync(process.env.EDUMASTER_DATA_DIR!, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
