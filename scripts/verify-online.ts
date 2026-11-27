/**
 * فحص المحاضرة الإلكترونية (Google Meet): تحقق الرابط، الصلاحيات، إخفاء الرابط عن الطالب قبل البث،
 * إشعار الطلبة عند البدء، الأرشفة (قراءة فقط)، وسلامة القاعدة.  التشغيل: npm run verify:online
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-online-"));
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
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
  }
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const online = await import("../src/lib/onlineLecture");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const route = await import("../src/app/api/online-lecture/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");
  const notificationsRoute = await import("../src/app/api/notifications/route");

  /* EDUMASTER_TEST_DB=pglite ⇒ نفس الفحوص على PostgreSQL حقيقي (PGlite) بدل ملف JSON. */
  if (process.env.EDUMASTER_TEST_DB === "pglite") {
    const { createPgliteClient } = await import("./pglite-client");
    await storage.useSqlClientForTests(await createPgliteClient());
    console.log("(الخلفية: PostgreSQL عبر PGlite)");
  }

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { cookie?: string | null; body?: unknown; id?: string } = {}): Promise<{ status: number; json: any }> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.5.${(counter >> 8) & 255}.${counter & 255}` };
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
    return { status: response.status, json };
  }
  async function login(accountId: string): Promise<string> {
    counter += 1;
    const response = await demoRoute.POST(new NextRequest("http://localhost:3000/api/auth/demo", { method: "POST", headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.4.${counter & 255}.1` }, body: JSON.stringify({ accountId }) }) as never);
    const line = response.headers.getSetCookie().find((item) => item.startsWith(`${auth.SESSION_COOKIE}=`)) as string;
    return decodeURIComponent(line.split(";")[0]!.split("=")[1]!);
  }

  console.log("1) تحقق رابط Google Meet");
  const bad = ["", "   ", 5, "http://meet.google.com/abc-defg-hij", "https://meet.google.com.evil.com/abc-defg-hij", "https://evil.com/meet.google.com/abc-defg-hij", "https://meet.google.com@evil.com/abc-defg-hij", "https://meet.google.com/abc-defg-hij/extra", "https://meet.google.com/", "https://meet.google.com/ABC-defg-hij", "https://zoom.us/j/123456789", "javascript:alert(1)", "https://meet.google.com:8443/abc-defg-hij", "https://user:pw@meet.google.com/abc-defg-hij", "https://meet.google.com/abc defg hij"];
  const rejected = bad.filter((value) => {
    try {
      online.parseMeetUrl(value);
      return false;
    } catch {
      return true;
    }
  });
  check("الروابط الخبيثة أو غير Meet كلها مرفوضة", rejected.length === bad.length, bad.filter((value) => !rejected.includes(value)));
  check("الرابط الصالح يُطبَّع بلا معاملات ولا هاش", online.parseMeetUrl("https://meet.google.com/abc-defg-hij?authuser=1&pli=1#x") === "https://meet.google.com/abc-defg-hij" && online.parseMeetUrl("meet.google.com/abc-defg-hij") === "https://meet.google.com/abc-defg-hij" && online.parseMeetUrl("https://meet.google.com/lookup/abcd1234") === "https://meet.google.com/lookup/abcd1234");

  const teacher = await login("usr-demo-sami");
  const layan = await login("usr-demo-layan");
  const qa = await login("usr-demo-muna");
  const db0 = await storage.getDatabase();
  const teacherId = db0.users.find((user) => user.id === "usr-demo-sami")!.teacherId!;
  const layanId = db0.users.find((user) => user.id === "usr-demo-layan")!.studentId!;
  const mine = db0.sections.find((item) => item.teacherId === teacherId && item.studentIds.includes(layanId))!;
  const other = db0.sections.find((item) => !item.studentIds.includes(layanId));

  console.log("\n2) الصلاحيات");
  const anon = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`);
  const qaGet = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: qa });
  check("بلا دخول ⇒ 401 · ضمان جودة ⇒ 403", anon.status === 401 && qaGet.status === 403, [anon.status, qaGet.status]);
  const studentSave = await call(route.POST, "POST", "/api/online-lecture", { cookie: layan, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij" } });
  const anonSave = await call(route.POST, "POST", "/api/online-lecture", { body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij" } });
  check("الطالب لا يحفظ رابطاً ⇒ 403 · بلا دخول ⇒ 401", studentSave.status === 403 && anonSave.status === 401, [studentSave.status, anonSave.status]);
  if (other) {
    const nonMember = await call(route.GET, "GET", `/api/online-lecture?sectionId=${other.id}`, { cookie: layan });
    check("طالب غير عضو في المجموعة ⇒ 404 (لا تسريب)", nonMember.status === 404, nonMember.status);
    if (other.teacherId !== teacherId) {
      const notMine = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: other.id, meetUrl: "https://meet.google.com/abc-defg-hij" } });
      check("مدرس لا يعدّل مجموعة غيره ⇒ 403", notMine.status === 403, notMine.status);
    }
  }

  console.log("\n3) دورة الحياة");
  const empty = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: teacher });
  check("البداية: لا محاضرة إلكترونية", empty.status === 200 && empty.json.lecture === null && empty.json.canManage === true && empty.json.writable === true, empty.json);
  const startEarly = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  check("البدء قبل حفظ الرابط ⇒ 409", startEarly.status === 409 && startEarly.json.details?.code === "no_online_lecture", startEarly.json);
  const evil = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com.evil.com/abc-defg-hij" } });
  const badTitle = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij", title: "<img src=x>" } });
  const badDate = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij", scheduledAt: "2001-01-01T00:00:00Z" } });
  check("رابط مضيف مزيف ⇒ 400 · عنوان بوسوم ⇒ 400 · موعد قديم جداً ⇒ 400", evil.status === 400 && badTitle.status === 400 && badDate.status === 400, [evil.status, badTitle.status, badDate.status]);
  const badAction = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "nope", sectionId: mine.id } });
  check("إجراء غير معروف ⇒ 400", badAction.status === 400, badAction.status);

  const when = new Date(Date.now() + 3 * 3600_000).toISOString();
  const saved = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij?authuser=0", title: "مراجعة الوحدة الأولى", scheduledAt: when } });
  check("الحفظ ⇒ مجدولة والرابط مُطبَّع", saved.status === 200 && saved.json.lecture?.status === "scheduled" && saved.json.lecture.meetUrl === "https://meet.google.com/abc-defg-hij" && saved.json.lecture.title === "مراجعة الوحدة الأولى", saved.json);

  const studentBefore = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: layan });
  check("الطالب يرى الحالة «مجدولة» بلا رابط Meet", studentBefore.status === 200 && studentBefore.json.lecture?.status === "scheduled" && studentBefore.json.lecture.meetUrl === null && !JSON.stringify(studentBefore.json).includes("meet.google.com") && studentBefore.json.canManage === false, studentBefore.json);

  const notesBefore = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  const started = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  check("البدء ⇒ جارية", started.status === 200 && started.json.lecture?.status === "live", started.json);
  const studentLive = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: layan });
  check("أثناء البث الطالب يرى رابط Meet المُطبَّع", studentLive.json.lecture?.status === "live" && studentLive.json.lecture.meetUrl === "https://meet.google.com/abc-defg-hij", studentLive.json);
  const notesAfter = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  const added = (notesAfter.json.notifications ?? []).filter((item: any) => item.kind === "online_lecture");
  check("بدء المحاضرة أرسل إشعاراً شخصياً للطالب (بلا الرابط داخل النص)", (notesAfter.json.notifications?.length ?? 0) > (notesBefore.json.notifications?.length ?? 0) && added.length >= 1 && !JSON.stringify(added).includes("meet.google.com"), added);
  const again = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  const notesAgain = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  check("البدء المتكرر لا يكرر الإشعار", again.status === 200 && (notesAgain.json.notifications ?? []).length === (notesAfter.json.notifications ?? []).length);
  const resave = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/xyz-abcd-efg" } });
  check("تعديل الرابط أثناء البث يبقيها جارية", resave.json.lecture?.status === "live" && resave.json.lecture.meetUrl.endsWith("xyz-abcd-efg"), resave.json);

  const view = online.buildOnlineLectureView({ meetUrl: "https://meet.google.com/abc-defg-hij", title: "t", scheduledAt: null, status: "live", startedAt: new Date(Date.now() - 9 * 3600_000).toISOString(), endedAt: null, updatedAt: new Date().toISOString() }, false);
  check("الجارية بعد 8 ساعات تُعرض منتهية بلا رابط للطالب", view?.status === "ended" && view.meetUrl === null);

  const ended = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "end", sectionId: mine.id } });
  const studentEnded = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: layan });
  check("الإنهاء ⇒ منتهية والطالب لا يرى الرابط", ended.json.lecture?.status === "ended" && studentEnded.json.lecture?.status === "ended" && studentEnded.json.lecture.meetUrl === null, studentEnded.json);

  console.log("\n4) الأرشفة والحذف");
  await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "save", sectionId: mine.id, meetUrl: "https://meet.google.com/abc-defg-hij" } });
  const arch = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "archive" } });
  check("أرشفة المجموعة تنجح", arch.status === 200, arch.json);
  const writeArchived = await call(route.POST, "POST", "/api/online-lecture", { cookie: teacher, body: { action: "start", sectionId: mine.id } });
  const readArchived = await call(route.GET, "GET", `/api/online-lecture?sectionId=${mine.id}`, { cookie: teacher });
  check("المؤرشفة: الكتابة 409 والقراءة تعمل (writable=false)", writeArchived.status === 409 && readArchived.status === 200 && readArchived.json.writable === false, [writeArchived.status, readArchived.status]);
  const del = await call(groupRoute.PATCH, "PATCH", `/api/groups/${mine.id}`, { cookie: teacher, id: mine.id, body: { action: "delete", confirm: mine.name ?? mine.code } });
  const afterDelete = await storage.getDatabase();
  const gone = afterDelete.sections.find((item) => item.id === mine.id);
  check("الحذف النهائي يزيل الرابط من السجل", del.status === 200 && !gone?.onlineLecture, del.json);

  const validation = integrity.validateDatabase(afterDelete);
  check("سلامة القاعدة: 0 أخطاء", validation.errors === 0, validation);

  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
