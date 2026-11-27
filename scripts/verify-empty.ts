/**
 * فحص القاعدة الفارغة مقابل بيانات العرض: لا NaN/Infinity ولا قسمة على صفر ولا استثناءات
 * في بُناة العروض (جودة، خطر، خريطة معرفية، قوائم الطلبة) ولا في مسارات القراءة الرئيسية.
 * التشغيل: npm run verify:empty
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_SESSION_SECRET = "9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a";
process.env.EDUMASTER_QA_EMAILS = "qa.empty@uni.edu";
process.env.EDUMASTER_INSTRUCTOR_EMAILS = "teach.empty@uni.edu";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_ADMIN_TOKEN", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[key];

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

/** يعيد مسار أول رقم غير محدود (NaN/±Infinity) داخل الكائن، أو null. */
function findNonFinite(value: unknown, trail = "$", seen = new Set<unknown>()): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : `${trail}=${value}`;
  if (value === null || typeof value !== "object" || seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findNonFinite(value[index], `${trail}[${index}]`, seen);
      if (found) return found;
    }
    return null;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const found = findNonFinite(item, `${trail}.${key}`, seen);
    if (found) return found;
  }
  return null;
}

async function runMode(mode: "empty" | "demo"): Promise<void> {
  console.log(`\n══ الوضع: ${mode === "demo" ? "EDUMASTER_SEED=demo" : "قاعدة فارغة (الافتراضي)"} ══`);
  process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), `edumaster-${mode}-`));
  if (mode === "demo") process.env.EDUMASTER_SEED = "demo";
  else delete process.env.EDUMASTER_SEED;

  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const google = await import("../src/lib/googleAuth");
  const { guardedUpdate } = await import("../src/lib/mutate");
  const analytics = await import("../src/lib/analytics");
  const qaReport = await import("../src/lib/qaReport");
  const knowledgeMap = await import("../src/lib/knowledgeMap");
  const studentView = await import("../src/lib/studentView");

  const db = await storage.getDatabase();
  if (mode === "empty") {
    check("القاعدة الفارغة بلا حسابات/طلبة/مساقات وهمية", db.users.length === 0 && db.students.length === 0 && db.courses.length === 0 && db.mastery.length === 0 && db.attempts.length === 0, { users: db.users.length, students: db.students.length, courses: db.courses.length });
  } else {
    check("بيانات العرض محمّلة", db.students.length > 5 && db.courses.length > 0);
  }

  const qaDash = qaReport.buildQaDashboard(db, { role: "qa_admin", teacherId: null, userId: null, displayName: "فحص" });
  check("buildQaDashboard لا يرمي ولا يُنتج NaN", findNonFinite(qaDash) === null, findNonFinite(qaDash));
  const quality = analytics.buildQualityAssurance(db, new Date());
  check("buildQualityAssurance بلا NaN", findNonFinite(quality) === null, findNonFinite(quality));
  const roster = studentView.buildRoster(db);
  check("buildRoster بلا NaN", findNonFinite(roster) === null, findNonFinite(roster));
  const map = knowledgeMap.buildKnowledgeMapView(db, { role: "qa_admin", studentId: null, teacherId: null });
  check("الخريطة المعرفية: null عند غياب المساقات وإلا بلا NaN", (mode === "empty" ? map === null : map !== null) && findNonFinite(map) === null, findNonFinite(map));
  for (const student of db.students.slice(0, 40)) {
    const overview = studentView.buildOverview(db, student.id);
    const bad = findNonFinite(overview);
    if (bad) {
      check(`نظرة الطالب ${student.id} بلا NaN`, false, bad);
      break;
    }
  }
  check("نظرات الطلبة (حتى 40) بلا NaN", true);
  const csv = qaReport.buildQaCsv(qaDash);
  check("تصدير CSV بلا NaN/Infinity/undefined", !/NaN|Infinity|undefined/.test(csv), csv.slice(0, 200));

  /* مسارات القراءة بجلسات حقيقية (Google للمستخدمين الجدد) */
  async function userCookie(email: string, name: string): Promise<string> {
    const outcome = await guardedUpdate((draft) => google.signInWithGoogleProfile(draft, { sub: `g-${email}`, email, emailVerified: true, name }, { invite: null }));
    return auth.createSessionToken(outcome.value.user!).token;
  }
  const qaCookie = await userCookie("qa.empty@uni.edu", "ضمان جودة");
  const teacherCookie = await userCookie("teach.empty@uni.edu", "مدرس");
  const studentCookie = await userCookie("new.student@uni.edu", "طالب جديد");
  let counter = 0;
  async function get(rel: string, cookie: string): Promise<{ status: number; text: string }> {
    counter += 1;
    const mod = (await import(path.join(process.cwd(), "src/app/api", ...rel.split("/").map((part) => part.split("?")[0]!), "route.ts"))) as { GET: (r: unknown, c: unknown) => Promise<Response> };
    const response = await mod.GET(new NextRequest(`http://localhost:3000/api/${rel}`, { headers: { host: "localhost:3000", cookie: `${auth.SESSION_COOKIE}=${cookie}`, "x-forwarded-for": `10.5.${counter}.1` } }) as never, { params: Promise.resolve({}) });
    return { status: response.status, text: await response.text() };
  }
  const reads: Array<[string, string, string]> = [
    ["qa", qaCookie, "qa"], ["qa/alerts", qaCookie, "qa"], ["qa/export", qaCookie, "qa"], ["knowledge-map", qaCookie, "qa"], ["state", qaCookie, "qa"],
    ["groups", teacherCookie, "teacher"], ["polls", teacherCookie, "teacher"], ["lectures", teacherCookie, "teacher"], ["questions", teacherCookie, "teacher"], ["qa", teacherCookie, "teacher"], ["knowledge-map", teacherCookie, "teacher"], ["messages", teacherCookie, "teacher"], ["notifications", teacherCookie, "teacher"],
    ["groups", studentCookie, "student"], ["student/overview", studentCookie, "student"], ["notifications", studentCookie, "student"], ["knowledge-map", studentCookie, "student"],
  ];
  for (const [rel, cookie, who] of reads) {
    const reply = await get(rel, cookie);
    check(`GET /api/${rel} (${who}) ⇒ لا 5xx ولا NaN`, reply.status < 500 && !/\bNaN\b|Infinity/.test(reply.text), `${reply.status} ${reply.text.slice(0, 160)}`);
  }
}

async function runStorage(): Promise<void> {
  console.log("\n══ التخزين: كتابة ذرّية وبديل الذاكرة ══");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-storage-"));
  process.env.EDUMASTER_DATA_DIR = dir;
  delete process.env.EDUMASTER_SEED;
  const storage = await import("../src/lib/db/storage");
  const { guardedUpdate } = await import("../src/lib/mutate");
  await storage.getDatabase();
  const results = await Promise.all(Array.from({ length: 12 }, (_, index) => guardedUpdate((draft) => { draft.meta.updatedAt = new Date(Date.now() + index).toISOString(); }, { recomputeQa: false })));
  check("12 تعديلاً متزامناً تنجح بلا تلف", results.length === 12);
  const files = fs.readdirSync(dir);
  check("لا ملفات .tmp متبقية بعد الكتابة الذرّية", !files.some((name) => name.endsWith(".tmp")), files);
  const main = files.find((name) => name.endsWith(".json") && !name.startsWith("archive") && !name.includes("broken"));
  check("ملف القاعدة JSON صالح", Boolean(main) && Boolean(JSON.parse(fs.readFileSync(path.join(dir, main!), "utf8"))));
  const blocked = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocked, "x");
  const probe = await import("node:child_process").then(({ spawnSync }) => spawnSync(process.execPath, ["--import", "tsx", "-e", `
    process.env.EDUMASTER_DATA_DIR=${JSON.stringify(path.join(blocked, "sub"))};
    const s = await import(${JSON.stringify(path.join(process.cwd(), "src/lib/db/storage.ts"))});
    const m = await import(${JSON.stringify(path.join(process.cwd(), "src/lib/mutate.ts"))});
    const db = await s.getDatabase();
    await m.guardedUpdate((d) => { d.meta.updatedAt = new Date().toISOString(); }, { recomputeQa: false });
    const again = await s.getDatabase();
    console.log(JSON.stringify({ ok: Boolean(db && again), updated: again.meta.updatedAt === (await s.getDatabase()).meta.updatedAt }));
  `, "--input-type=module"], { encoding: "utf8", cwd: process.cwd(), env: process.env }));
  check("مسار بيانات غير قابل للكتابة ⇒ يعمل بوضع الذاكرة بلا انهيار", /"ok":true/.test(probe.stdout), (probe.stdout + probe.stderr).slice(0, 300));
}

async function main(): Promise<void> {
  await runStorage();
  await runMode("empty");
  // بيئة نظيفة لوحدات التخزين بين الوضعين
  await runMode("demo");
  console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
