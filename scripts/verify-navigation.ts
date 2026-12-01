/**
 * فحص تعديلات التنقل والمساقات:
 *  1) الدخول يفتح «كل المجموعات» دائماً: لا استعادة لآخر مسار/مجموعة/تبويب (landingPathFor / purposeLink / loginUrl / مسار بدء Google)،
 *     مع بقاء روابط الغرض (QR الحضور، دعوة الانضمام) وتنظيف مفاتيح التنقل المحفوظة في المتصفح دون المساس بالتفضيلات.
 *  2) رقم المساق (course.code) يُولَّد تلقائياً بصيغة CRS-NNNN فريدة ومتسلسلة، عبر POST /api/groups وعبر الدالة مباشرة.
 *  3) تسلسل العناوين: اسم المساق عنوان رئيسي وتحته اسم المجموعة (بنية الملفات)، وغياب الشريط العلوي «كل المجموعات».
 * يستدعي معالجات الـ API مباشرة. التشغيل: npm run verify:navigation
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-navigation-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-navigation-secret-0123456789abcdef";
process.env.EDUMASTER_DEMO_MODE = "true";
process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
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

/** تخزين وهمي بواجهة Storage لفحص تنظيف مفاتيح التنقل. */
class MemoryStorage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return Array.from(this.map.keys()).sort();
  }
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const groupsLib = await import("../src/lib/groups");
  const landing = await import("../src/lib/loginLanding");
  const navState = await import("../src/lib/navState");
  const tabGuard = await import("../src/lib/tabGuard");
  const googleAuth = await import("../src/lib/googleAuth");
  const integrity = await import("../src/lib/integrity");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const joinRoute = await import("../src/app/api/groups/join/route");
  const googleStart = await import("../src/app/api/auth/google/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { body?: unknown; cookie?: string | null } = {}): Promise<{ status: number; json: Record<string, any>; cookie: string | null; location: string | null; setCookies: string[] }> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.9.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const request = new NextRequest(`http://localhost:3000${url}`, { method, headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) });
    const response = await (handler as (r: unknown) => Promise<Response>)(request);
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(await response.text()) as Record<string, any>;
    } catch {
      parsed = {};
    }
    const setCookies = response.headers.getSetCookie();
    const sessionLine = setCookies.find((line) => line.startsWith(`${auth.SESSION_COOKIE}=`));
    return { status: response.status, json: parsed, cookie: sessionLine ? decodeURIComponent(sessionLine.split(";")[0]!.split("=")[1] ?? "") : null, location: response.headers.get("location"), setCookies };
  }
  async function demo(accountId: string): Promise<string> {
    return (await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId } })).cookie as string;
  }

  /* ═════ 1) الدخول يفتح «كل المجموعات» دائماً ═════ */
  section("1) وجهة ما بعد الدخول: كل المجموعات دائماً");
  const deep = ["/student?g=sec-ds-1&tab=polls", "/student?tab=quiz", "/student?concept=c1&plan=p1", "/knowledge-map", "/qa", "/teacher?tab=plans&g=sec-ds-1", "/teacher?tab=groups", "/teacher"];
  check("طالب: أي مسار/مجموعة/تبويب محفوظ ⇒ /student", ["/student?g=sec-ds-1&tab=polls", "/student?tab=quiz", "/student?concept=c1&plan=p1", "/knowledge-map", "/teacher?tab=plans"].every((next) => landing.landingPathFor("student", next) === "/student"));
  check("مدرس: أي مسار/مجموعة/تبويب محفوظ ⇒ /teacher", deep.every((next) => landing.landingPathFor("instructor", next) === "/teacher"));
  check("رئيس القسم ⇒ /teacher وضمان الجودة ⇒ /qa (الصفحة الرئيسة لدوره)", landing.landingPathFor("dept_head", "/teacher?g=x&tab=students") === "/teacher" && landing.landingPathFor("qa_admin", "/teacher?tab=plans") === "/qa" && landing.landingPathFor("qa_admin", null) === "/qa");
  check("بلا next ⇒ مركز الدور", landing.landingPathFor("student") === "/student" && landing.landingPathFor("instructor", null) === "/teacher" && landing.landingPathFor("instructor", "") === "/teacher");
  check("رابط غرض: QR الحضور يبقى للطالب فقط", landing.landingPathFor("student", "/student/attend?s=ses1&t=tok2") === "/student/attend?s=ses1&t=tok2" && landing.landingPathFor("instructor", "/student/attend?s=ses1&t=tok2") === "/teacher");
  check("رابط غرض: دعوة الانضمام (?code= فقط) تبقى للطالب", landing.landingPathFor("student", "/student?code=CS201-AB12CD") === "/student?code=CS201-AB12CD" && landing.landingPathFor("instructor", "/student?code=CS201-AB12CD") === "/teacher");
  check("الدعوة مع مجموعة أو تبويب ليست رابط غرض ⇒ المركز", landing.landingPathFor("student", "/student?code=AB12CD&g=sec-1") === "/student" && landing.landingPathFor("student", "/student?code=AB12CD&tab=polls") === "/student" && landing.landingPathFor("student", "/student?code=") === "/student");
  check("مسار مشابه للغرض لا يُقبل (/student/attendance-x ، /student/attend/x)", landing.purposeLink("/student/attendance-x") === null && landing.purposeLink("/student/attend/x") === null && landing.purposeLink("//evil.example/student/attend") === null && landing.purposeLink("https://evil.example") === null);

  check("loginUrl بلا next أو بآخر مجموعة ⇒ /login نظيف", landing.loginUrl(null) === "/login" && landing.loginUrl("/student?g=sec-1&tab=polls") === "/login" && landing.loginUrl("/teacher?tab=plans") === "/login" && landing.loginUrl("/") === "/login");
  check("loginUrl لرابط غرض يحمل next مشفَّراً", landing.loginUrl("/student/attend?s=a&t=b") === "/login?next=%2Fstudent%2Fattend%3Fs%3Da%26t%3Db", landing.loginUrl("/student/attend?s=a&t=b"));
  check("حارس التبويب الجديد: السبب فقط بلا آخر صفحة", tabGuard.loginUrlForNewTab("/student", "?g=sec-ds-1&tab=polls") === "/login?reason=new-tab" && tabGuard.loginUrlForNewTab("/teacher", "") === "/login?reason=new-tab");

  const sami = await demo("usr-demo-sami");
  const startWith = async (next: string): Promise<{ nx: string | null }> => {
    const started = await call(googleStart.GET, "GET", `/api/auth/google?next=${encodeURIComponent(next)}`);
    const state = new URL(started.location ?? "http://invalid").searchParams.get("state") ?? "";
    const nonceLine = started.setCookies.find((line) => line.startsWith(`${googleAuth.OAUTH_NONCE_COOKIE}=`)) ?? "";
    const nonce = decodeURIComponent(nonceLine.split(";")[0]!.split("=")[1] ?? "");
    return { nx: googleAuth.verifyLoginState(state, nonce)?.nx ?? null };
  };
  check("بدء Google بآخر مجموعة وتبويب ⇒ الحالة بلا وجهة (nx=null)", (await startWith("/student?g=sec-ds-1&tab=polls")).nx === null && (await startWith("/teacher?tab=plans")).nx === null && (await startWith("/knowledge-map")).nx === null);
  check("بدء Google برابط الحضور ⇒ الوجهة محفوظة", (await startWith("/student/attend?s=ses1&t=tok2")).nx === "/student/attend?s=ses1&t=tok2");
  check("بدء Google بدعوة انضمام ⇒ الوجهة محفوظة", (await startWith("/student?code=CS201-AB12CD")).nx === "/student?code=CS201-AB12CD");

  section("1ب) تنظيف حالة التنقل المحفوظة في المتصفح");
  const keepKeys = ["edumaster.tab", "edumaster.sidebar.collapsed", "edumaster.ai.meta", "edumaster.ai.key", "edumaster-sound", "edumaster.theme"];
  const navKeys = ["edumaster.last.path", "edumaster.lastGroup", "edumaster.group.selected", "edumaster.nav.tab", "edumaster.resume", "edumaster.workspace.g", "edumaster:last-route"];
  check("مفاتيح التنقل تُعرَّف، والتفضيلات وعلامة حارس التبويب لا", navKeys.every((key) => navState.isNavStateKey(key)) && keepKeys.every((key) => !navState.isNavStateKey(key)), navKeys.filter((key) => !navState.isNavStateKey(key)).concat(keepKeys.filter((key) => navState.isNavStateKey(key))));
  const fakeSession = new MemoryStorage();
  const fakeLocal = new MemoryStorage();
  for (const key of [...keepKeys, ...navKeys]) {
    fakeSession.setItem(key, "x");
    fakeLocal.setItem(key, "y");
  }
  (globalThis as Record<string, unknown>).window = { sessionStorage: fakeSession, localStorage: fakeLocal };
  const removed = navState.clearSavedNavigation();
  check("المسح يزيل كل مفاتيح التنقل من التخزينين ويبقي البقية", removed === navKeys.length * 2 && fakeSession.keys().join("|") === [...keepKeys].sort().join("|") && fakeLocal.keys().join("|") === [...keepKeys].sort().join("|"), [removed, fakeSession.keys(), fakeLocal.keys()]);
  check("مسح ثانٍ بلا مفاتيح ⇒ 0 بلا خطأ", navState.clearSavedNavigation() === 0);
  (globalThis as Record<string, unknown>).window = {
    get sessionStorage(): Storage {
      throw new Error("denied");
    },
    get localStorage(): Storage {
      throw new Error("denied");
    },
  };
  check("تخزين ممنوع (وضع خاص صارم) ⇒ لا ينهار", navState.clearSavedNavigation() === 0);
  delete (globalThis as Record<string, unknown>).window;

  /* ═════ 2) رقم المساق تلقائي ═════ */
  section("2) رقم المساق (course.code) يُولَّد تلقائياً: CRS-NNNN");
  check("قاعدة بلا رموز CRS ⇒ CRS-1001", groupsLib.generateCourseCode({ courses: [], sections: [] }) === "CRS-1001");
  check("التالي بعد أكبر رقم مستعمل (مساق أو شعبة، حتى المحذوفة منطقياً) ⇒ لا تكرار", groupsLib.generateCourseCode({ courses: [{ code: "CRS-1007" } as never, { code: "CS201" } as never], sections: [{ courseCode: "crs-1012", deletedAt: "2026-01-01T00:00:00Z" } as never, { courseCode: "CRS-12AB" } as never] }) === "CRS-1013");
  check("رموز لا تطابق الصيغة تُهمَل (CS201، CRS-، CRS-X)", groupsLib.generateCourseCode({ courses: [{ code: "CS201" } as never, { code: "CRS-" } as never, { code: "CRS-X9" } as never], sections: [] }) === "CRS-1001");

  const before = await storage.getDatabase();
  check("بيانات العرض لا تحوي رموز CRS مسبقاً", !before.courses.some((course) => /^CRS-\d+$/.test(course.code)));
  const NAME_A = "برمجة تطبيقات الويب";
  const first = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: NAME_A, name: "شعبة أحد ثلاثاء خميس" } });
  const g1 = first.json.group as { id: string; code: string; courseCode: string; courseName: string; name: string; inviteCode: string } | undefined;
  check("إنشاء مجموعة باسم المساق فقط (بلا رقم) ⇒ 201", first.status === 201 && g1 !== undefined, first.json);
  check("الرقم المولَّد CRS-1001 ويُعاد في استجابة المجموعة", g1?.courseCode === "CRS-1001" && g1.courseName === NAME_A && g1.name === "شعبة أحد ثلاثاء خميس", g1);
  check("رمز الشعبة وكود الانضمام يبنيان على الرمز المولَّد", g1?.code === "CRS-1001-G1" && /^CRS1001-[A-Z0-9]{6}$/.test(g1?.inviteCode ?? ""), [g1?.code, g1?.inviteCode]);
  let db = await storage.getDatabase();
  const course1 = db.courses.find((course) => course.code === "CRS-1001");
  check("المساق نُخزِّن برمزه المولَّد وبمخرج تعلم عام", course1?.name === NAME_A && (course1?.clos.length ?? 0) === 1, course1);

  const second = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: "نظم التشغيل", name: "شعبة الاثنين" } });
  check("مساق آخر ⇒ CRS-1002 (تسلسل فريد)", second.status === 201 && second.json.group.courseCode === "CRS-1002", second.json.group);

  const again = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: `  ${NAME_A.replace(" ", "   ")} `, name: "شعبة ثانية" } });
  db = await storage.getDatabase();
  check("مجموعة ثانية لنفس اسم المساق تعيد استعمال المساق وتبقي رمزه CRS-1001", again.status === 201 && again.json.group.courseCode === "CRS-1001" && db.courses.filter((course) => course.code === "CRS-1001").length === 1, again.json.group);
  check("الشعبة الثانية برمز شعبة وكود انضمام مختلفين", again.json.group.code === "CRS-1001-G2" && again.json.group.inviteCode !== g1?.inviteCode, [again.json.group.code, again.json.group.inviteCode]);

  const burst = await Promise.all(Array.from({ length: 6 }, (_, index) => call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: `مساق متزامن ${index + 1}`, name: `ش${index + 1}` } })));
  const burstCodes = burst.map((reply) => reply.json.group?.courseCode as string | undefined);
  check("6 إنشاءات متزامنة ⇒ 201 ورموز فريدة (لا تكرار)", burst.every((reply) => reply.status === 201) && new Set(burstCodes).size === 6 && burstCodes.every((code) => /^CRS-\d{4,}$/.test(code ?? "")), burstCodes);
  db = await storage.getDatabase();
  const crsCodes = db.courses.map((course) => course.code).filter((code) => /^CRS-\d+$/.test(code));
  check("كل رموز المساقات المولَّدة فريدة في القاعدة", new Set(crsCodes).size === crsCodes.length, crsCodes);
  check("القاعدة سليمة بعد الإنشاءات", integrity.validateDatabase(db).errors === 0, integrity.validateDatabase(db).issues.filter((issue) => issue.severity === "error").slice(0, 3));

  const noName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { name: "x" } });
  const htmlName = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: "<b>x</b>" } });
  check("اسم المساق مطلوب ونظيف: غيابه أو وسوم HTML ⇒ 400", noName.status === 400 && htmlName.status === 400, [noName.status, htmlName.status]);

  const legacy = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: "قواعد بيانات قديمة", courseCode: "cs 340" } });
  check("عميل API قديم يرسل رقماً يدوياً ما زال يعمل (يُنظَّف) ولا يستهلك تسلسل CRS", legacy.status === 201 && legacy.json.group.courseCode === "CS 340", legacy.json.group);
  const next = await call(groupsRoute.POST, "POST", "/api/groups", { cookie: sami, body: { courseName: "مساق بعد اليدوي" } });
  const lastBurst = Math.max(...burstCodes.map((code) => Number((code ?? "").slice(4))));
  check("التسلسل يتابع بعد الرمز اليدوي بلا قفزة", next.status === 201 && next.json.group.courseCode === `CRS-${lastBurst + 1}`, [next.json.group?.courseCode, lastBurst]);

  const layan = await demo("usr-demo-layan");
  const joined = await call(joinRoute.POST, "POST", "/api/groups/join", { cookie: layan, body: { code: g1?.inviteCode ?? "" } });
  const mine = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: layan });
  const seen = (mine.json.groups as Array<{ id: string; courseCode: string; courseName: string; name: string }>).find((item) => item.id === g1?.id);
  check("الطالب يرى اسم المساق والمجموعة ورقم المساق المولَّد", (joined.status === 200 || joined.status === 201) && seen?.courseCode === "CRS-1001" && seen.courseName === NAME_A && seen.name === "شعبة أحد ثلاثاء خميس", [joined.status, seen]);

  /* ═════ 3) الواجهة: تسلسل العناوين وغياب الشريط العلوي ═════ */
  section("3) الواجهة (بنية المصدر): المساق عنوان رئيسي وتحته المجموعة، بلا شريط علوي «كل المجموعات»");
  const read = (file: string): string => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  const card = read("src/components/hub/GroupCard.tsx");
  const header = read("src/components/hub/GroupHeader.tsx");
  const shell = read("src/components/AppShell.tsx");
  const widgets = read("src/components/FloatingWidgets.tsx");
  const panel = read("src/components/teacher/GroupsPanel.tsx");
  check("GroupCard: عنوان المساق (course) قبل اسم المجموعة (name) وهو h3 الرئيسي", card.indexOf('data-testid="group-card-course"') > 0 && card.indexOf('data-testid="group-card-name"') > card.indexOf('data-testid="group-card-course"') && /<h3[^>]*data-testid="group-card-course"[^>]*>\s*<span className="truncate">\{group\.courseName/.test(card));
  check("GroupHeader: اسم المساق أولاً بخط أكبر ثم اسم المجموعة", header.indexOf('data-testid="group-header-course"') > 0 && header.indexOf('data-testid="group-header-name"') > header.indexOf('data-testid="group-header-course"') && (header.split("\n").find((line) => line.includes("group-header-course")) ?? "").includes("text-xl"));
  check("GroupHeader بلا زر «كل المجموعات» في الحالة العادية (الرابط الوحيد في حالة المجموعة غير المتاحة)", (header.match(/<Link /g) ?? []).length === 1 && header.indexOf("<Link ") < header.indexOf("group-header-course"));
  check("GroupsPanel: عنوان المساق ثم سطر اسم المجموعة، ولا حقل لرقم المساق في النموذج", panel.indexOf('data-testid="group-course-title"') > 0 && panel.indexOf('data-testid="group-name-line"') > panel.indexOf('data-testid="group-course-title"') && !panel.includes('data-testid="course-code-input"') && panel.includes('data-testid="course-code-auto"'));
  check("AppShell بلا الشريط العلوي: لا back-to-hub ولا عنوان صفحة ولا زر طيّ في ترويسة", !shell.includes("back-to-hub") && !shell.includes("pageTitleFor") && !shell.includes("pinnedBars") && !shell.includes("ShellControlsContext"));
  check("زر الطيّ داخل الشريط الجانبي، وزر القائمة للهاتف في الويدجات العائمة", /data-testid="sidebar-toggle"/.test(shell) && widgets.includes('data-testid="widget-menu"') && widgets.includes("md:hidden"));
  check("الإشعارات وGemini (وزر القائمة) في الشريط العلوي الثابت أعلى اليمين لا أسفل اليسار", shell.includes('data-testid="top-strip"') && /sticky top-0/.test(shell.slice(shell.indexOf('data-testid="top-strip"') - 220, shell.indexOf('data-testid="top-strip"'))) && !widgets.includes("fixed bottom-5 left-5") && widgets.includes("gap-2") && widgets.includes("pointer-events-auto"));
  check("القائمة الجانبية تحتفظ بعنصر «كل المجموعات» للمدرس والطالب", (await import("../src/lib/navigation")).navFor("student")[0]!.items[0]!.label === "كل المجموعات" && (await import("../src/lib/navigation")).navFor("instructor")[0]!.items[0]!.label === "كل المجموعات");
  check("نموذج الإنشاء لا يرسل رقم المساق", !read("src/components/hub/CreateGroupDialog.tsx").includes("courseCode: courseCode") && !panel.includes("courseCode: courseCode"));
  check("حراس الدخول يستعملون loginUrl (لا next بآخر مجموعة)", read("src/lib/pageGuard.ts").includes("loginUrl(nextPath)") && read("src/components/session/RouteGuard.tsx").includes("loginUrl(") && read("src/app/login/page.tsx").includes("landingPathFor("));
  check("الخروج وصفحة الدخول ينظّفان حالة التنقل", read("src/components/session/SessionProvider.tsx").includes("clearSavedNavigation()") && read("src/components/auth/LoginView.tsx").includes("clearSavedNavigation()"));

  /* تبويب «الواجبات»: التنقل والشارة وواجهتا المدرس والطالب */
  const navLib = await import("../src/lib/navigation");
  const teacherItems = navLib.navFor("instructor").flatMap((group) => group.items);
  const studentItems = navLib.navFor("student").flatMap((group) => group.items);
  const headItems = navLib.navFor("dept_head").flatMap((group) => group.items);
  check("«الواجبات» في قائمة المدرس ورئيس القسم والطالب بأيقونة assignments", [teacherItems, headItems, studentItems].every((items) => items.some((item) => item.label === "الواجبات" && item.icon === "assignments")));
  check("«الواجبات» غير موجودة لضمان الجودة", !navLib.navFor("qa_admin").flatMap((group) => group.items).some((item) => item.label === "الواجبات"));
  check("رابط تبويب الواجبات يحمل المجموعة والتبويب (?tab=assignments)", [teacherItems, studentItems].every((items) => (items.find((item) => item.label === "الواجبات")?.tab ?? "") === "assignments"));
  const appShell = read("src/components/AppShell.tsx");
  const assignmentsPanel = read("src/components/teacher/AssignmentsPanel.tsx");
  const assignmentsStudent = read("src/components/student/AssignmentsStudent.tsx");
  const teacherApp = read("src/components/teacher/TeacherApp.tsx");
  const studentAppSrc = read("src/components/student/StudentApp.tsx");
  check("AppShell: أيقونة الواجبات وشارة data-testid=assignments-badge تُحدَّث من /api/assignments/summary", appShell.includes("NotebookPen") && appShell.includes('data-testid="assignments-badge"') && appShell.includes("useAssignmentBadge") && read("src/components/useAssignmentBadge.ts").includes("/api/assignments/summary"));
  check("TeacherApp وStudentApp يعرضان لوحة الواجبات في تبويب assignments", teacherApp.includes("AssignmentsPanel") && teacherApp.includes('tab === "assignments"') && studentAppSrc.includes("AssignmentsStudent") && studentAppSrc.includes('tab === "assignments"'));
  check("واجهة المدرس: إنشاء/إغلاق/حذف بتأكيد/تسليمات/درجة/ملاحظة/متأخر/في الوقت", ["assignment-new", "assignment-create", "assignment-title", "assignment-due", "assignment-max-grade", "assignment-ref-file", "assignment-delete-confirm", "grade-input-", "feedback-input-", "submission-state-"].every((id) => assignmentsPanel.includes(id)) && assignmentsPanel.includes("في الوقت") && assignmentsPanel.includes("متأخر") && assignmentsPanel.includes("حذف نهائي") && assignmentsPanel.includes("onBlur"));
  check("واجهة المدرس: الملف المرجعي عبر الرفع المجزَّأ مع شريط تقدّم ونسبة", assignmentsPanel.includes("uploadFileChunked") && assignmentsPanel.includes("UploadProgress") && assignmentsPanel.includes("assignment_reference"));
  check("واجهة الطالب: الحالات الأربع، نموذج التسليم، شريط التقدّم، الدرجة والملاحظة، التبويب متجاوب", assignmentsStudent.includes("STUDENT_STATE_LABELS") && assignmentsStudent.includes("uploadFileChunked") && assignmentsStudent.includes("UploadProgress") && assignmentsStudent.includes("student-grade-") && assignmentsStudent.includes("lg:grid-cols-2") && assignmentsStudent.includes("assignment_submission"));
  const stateLabels = (await import("../src/lib/assignmentLimits")).STUDENT_STATE_LABELS;
  check("نصوص الحالات: لم يُسلَّم بعد / تم التسليم ✓ / متأخر / تم التقييم", stateLabels.not_submitted === "لم يُسلَّم بعد" && stateLabels.submitted === "تم التسليم ✓" && stateLabels.late === "متأخر" && stateLabels.graded === "تم التقييم");

  /* وضع التركيز بملء الشاشة للمحادثة والكتابة (جلسة مرشد + المساعد الدراسي) */
  const focus = read("src/components/FocusShell.tsx");
  const parts = read("src/components/ChatParts.tsx");
  const nour = read("src/components/student/NourSessionPanel.tsx");
  const studentApp = read("src/components/student/StudentApp.tsx");
  const assistant = read("src/components/viewer/StudyAssistant.tsx");
  const viewer = read("src/components/viewer/DocumentViewer.tsx");
  check("FocusShell: fixed inset z-50 بارتفاع 100dvh عبر Portal ومربوط بـ visualViewport وبشريط h-12", focus.includes("fixed inset-x-0 top-0 z-50") && focus.includes("h-[100dvh]") && focus.includes("createPortal") && focus.includes("window.visualViewport") && focus.includes("h-12 shrink-0") && focus.includes("justify-between") && focus.includes("border-b"));
  check("شريط التركيز: «رجوع للمفاهيم» واسم المفهوم وشارة الحالة فقط", focus.includes('backLabel = "رجوع للمفاهيم"') && focus.includes('data-testid="focus-back"') && focus.includes('data-testid="focus-title"') && nour.includes("<FocusShell") && nour.includes("badge={badge}") && nour.includes("onBack={onBack}"));
  check("جلسة مرشد كلها داخل FocusShell (التحميل والبدء والمحادثة) وتُعاد حالة الجلسة من الخادم عند الرجوع", (nour.match(/shell\(/g) ?? []).length >= 3 && nour.includes("/api/student/session?studentId=") && nour.includes("DRAFTS"));
  check("StudentApp يمرّر onBack ولا يرسم زر الرجوع القديم فوق جلسة التركيز", studentApp.includes("onBack={() => setView({ kind: \"idle\" })}") && !/\{backToList\}\s*<NourSessionPanel/.test(studentApp));
  check("ChatComposer: textarea يتمدد 60→160px بخط 16px وEnter يرسل وShift+Enter سطر جديد وsafe-area وزر إرسال ≥48px", parts.includes("min-h-[60px]") && parts.includes("max-h-[160px]") && parts.includes("text-base") && parts.includes("event.shiftKey") && parts.includes("env(safe-area-inset-bottom)") && parts.includes("min-h-[48px] min-w-[48px]") && parts.includes('enterKeyHint="send"') && parts.includes("useLayoutEffect"));
  check("فقاعات المحادثة: عرض 92% على الهاتف وخط 15px وleading-relaxed وتمرير تلقائي لأسفل", nour.includes("max-w-[92%]") && parts.includes("text-[15px] leading-relaxed") && nour.includes("scrollTop = list.scrollHeight") && nour.includes("space-y-3.5") && nour.includes("overflow-y-auto"));
  check("المساعد الدراسي يستعمل ChatComposer ويطلب وضع التركيز عند onFocus مع شريط رجوع للشرائح", assistant.includes("<ChatComposer") && assistant.includes("onFocusModeChange?.(true)") && assistant.includes('backLabel="رجوع للشرائح"') && assistant.includes("<FocusBar"));
  check("القارئ: وضع تركيز المساعد fixed z-50 بارتفاع visualViewport ويخفي الترويسة والمستند وشريط التبويب", viewer.includes("fixed inset-x-0 top-0 z-50 h-[100dvh]") && viewer.includes("useVisualViewportBox(isMobile || aiFocus)") && viewer.includes("focusing ? \"hidden\" : \"flex\"") && viewer.includes("!keyboardOpen && !focusing"));

  /* السرعة: بث SSE لجلسة المفاهيم + Groq/Gemini المباشر + التسخين + سياق مصغّر */
  const streamRoute = read("src/app/api/student/session/stream/route.ts");
  const warmRoute = read("src/app/api/health/warm/route.ts");
  const nourStreamSrc = read("src/lib/nourStream.ts");
  const nourClient = read("src/lib/nourStreamClient.ts");
  const engineSrc = read("src/lib/aiEngine.ts");
  const studyEngineSrc = read("src/lib/studyEngine.ts");
  const sessionRoute = read("src/app/api/student/session/route.ts");
  const overviewRoute = read("src/app/api/student/overview/route.ts");
  const studyRouteSrc = read("src/app/api/ai/study/route.ts");
  check("مسار بث جلسة المفاهيم: text/event-stream بلا تخزين مؤقت، وafter() يبقي الحفظ حيّاً بعد الرد", streamRoute.includes("text/event-stream") && streamRoute.includes("no-store, no-transform") && streamRoute.includes("x-accel-buffering") && /after\(\(\) => work\)/.test(streamRoute) && streamRoute.includes("requireRole") && streamRoute.includes("awaitSessionWrite"));
  check("المسار لا يمرّر مفتاح الطالب الخاص إلى Groq (allowGroq من مصدر المفتاح)", streamRoute.includes('.source !== "request"') && streamRoute.includes("allowGroq"));
  check("بث مرشد: يفصل النص (delta) عن التقييم (done) ويحفظ بعد الرد دون حجب، ويحفظ قبل done فقط عند انتهاء الجلسة", nourStreamSrc.includes('type: "delta"') && nourStreamSrc.includes('type: "done"') && nourStreamSrc.includes("trackSessionWrite") && nourStreamSrc.includes("streamFastChat") && nourStreamSrc.includes('"nourChat"') && nourStreamSrc.includes("outcome.ended") && nourStreamSrc.includes("evaluateWithRag"));
  check("عميل البث يرسل POST ويحلّل SSE (لا EventSource) ويعلن الانقطاع بلا done", nourClient.includes("/api/student/session/stream") && nourClient.includes("parseSseBlock") && !nourClient.includes("EventSource") && nourClient.includes("انقطع البث"));
  check("NourSessionPanel: شرح الطالب يظهر فوراً، ورد مرشد يُبثّ كلمة كلمة، والتحديث النهائي من done", nour.includes("streamNourTurn") && nour.includes('data-testid="pending-student"') && nour.includes('data-testid="pending-nour"') && nour.includes('data-streaming="true"') && nour.includes("requestAnimationFrame") && nour.includes("onDone") && !nour.includes("مرشد يفكّر في شرحك"));
  check("التسخين: GET /api/health/warm عام ومحدود المعدّل ويُرجع {ok:true}، ويُستدعى عند فتح «دراستي» وعند اختيار مفهوم/التركيز على الكتابة", warmRoute.includes("pingDatabase") && warmRoute.includes("checkRateLimit") && warmRoute.includes("json({ ok: true })") && studentApp.includes("warmServer()") && nour.includes("warmServer") && nour.includes("onFocus={warmServer}"));
  check("المحادثة السريعة: Groq أولاً عند GROQ_API_KEY مع رجوع فوري إلى Gemini flash-lite (thinkingBudget=0) في المحادثتين", engineSrc.includes("export async function* streamFastChat") && engineSrc.includes("groqEnabled()") && studyEngineSrc.includes("streamFastChat") && studyRouteSrc.includes("allowGroq") && read("src/lib/aiRoles.ts").includes("CHAT_MAX_TOKENS = 600") && read("src/lib/aiRoles.ts").includes("CHAT_HISTORY_MESSAGES = 6"));
  check("الجلسة والنظرة العامة تنتظران أي كتابة معلّقة قبل القراءة (لا بيانات قديمة بعد البث)", sessionRoute.includes("awaitSessionWrite") && overviewRoute.includes("awaitSessionWrite") && read("src/lib/sessionWrites.ts").includes("awaitSessionWrite"));
  check("المساعد الدراسي يرسل آخر 6 رسائل فقط كسجل، والخادم يقصّها", assistant.includes("buildStudyHistory") && studyRouteSrc.includes("history") && read("src/lib/schemas.ts").includes("history: z.array"));
  check("README وCLAUDE.md يوثّقان GROQ_API_KEY ومسار البث ومسار warm", read("README.md").includes("GROQ_API_KEY") && read("README.md").includes("/api/health/warm") && read("CLAUDE.md").includes("GROQ_API_KEY") && read("CLAUDE.md").includes("session/stream"));

  console.log(`\nالنتيجة: ${passed} نجح، ${failed} فشل`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
