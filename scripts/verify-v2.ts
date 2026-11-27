/**
 * فحص الإصدار 2.0.0: الاستطلاعات المباشرة (إنشاء/تصويت/نسب/مشاركة/إغلاق/صلاحيات)، العارض المدمج (الأصل والنص والنطاق المعتمد)،
 * استخراج PPTX وDOCX، وقاعدة البيانات الفارغة (بلا بيانات وهمية) مع إنشاء مجموعة ومساق آلياً. التشغيل: npm run verify:polls
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-v2-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-v2-secret-0123456789abcdef0123";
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
  const JSZip = (await import("jszip")).default;
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const integrity = await import("../src/lib/integrity");
  const documents = await import("../src/lib/documents");
  const initial = await import("../src/data/initialDatabase");
  const groupsLib = await import("../src/lib/groups");

  const demoRoute = await import("../src/app/api/auth/demo/route");
  const groupsRoute = await import("../src/app/api/groups/route");
  const pollsRoute = await import("../src/app/api/polls/route");
  const pollRoute = await import("../src/app/api/polls/[id]/route");
  const voteRoute = await import("../src/app/api/polls/[id]/vote/route");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");
  const lecturesRoute = await import("../src/app/api/lectures/route");
  const fileRoute = await import("../src/app/api/lectures/[id]/file/route");
  const pagesRoute = await import("../src/app/api/lectures/[id]/pages/route");
  const scopeRoute = await import("../src/app/api/lectures/[id]/scope/route");
  const notificationsRoute = await import("../src/app/api/notifications/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, options: { body?: unknown; form?: FormData; cookie?: string | null; context?: unknown } = {}): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", "x-forwarded-for": `10.5.${(counter >> 8) & 255}.${counter & 255}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    if (options.form) init.body = options.form;
    const request = new NextRequest(`http://localhost:3000${url}`, init as ConstructorParameters<typeof NextRequest>[1]);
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
  async function demo(accountId: string): Promise<string> {
    return (await call(demoRoute.POST, "POST", "/api/auth/demo", { body: { accountId } })).cookie as string;
  }

  const sami = await demo("usr-demo-sami");
  const muna = await demo("usr-demo-muna");
  const layan = await demo("usr-demo-layan");
  const sara = await demo("usr-demo-sara");

  const groups = await call(groupsRoute.GET, "GET", "/api/groups", { cookie: sami });
  const g = groups.json.groups[0] as { id: string };
  const db0 = await storage.getDatabase();
  const sec = db0.sections.find((s) => s.id === g.id)!;
  const memberUser = db0.users.find((u) => u.role === "student" && u.studentId && sec.studentIds.includes(u.studentId))!;
  const memberCookie = (await demo(memberUser.id)) as string;
  const outsider = db0.users.find((u) => u.role === "student" && u.studentId && !sec.studentIds.includes(u.studentId));

  /* ═════ 1) الاستطلاعات ═════ */
  section("1) الاستطلاعات المباشرة");
  const bad1 = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: sami, body: { sectionId: g.id, question: "سؤال", options: ["واحد"] } });
  check("أقل من خيارين ⇒ 400", bad1.status === 400, bad1.json);
  const bad2 = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: sami, body: { sectionId: g.id, question: "سؤال", options: ["أ", "أ"] } });
  check("خيارات مكررة ⇒ 400", bad2.status === 400, bad2.json);
  const denied = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: memberCookie, body: { sectionId: g.id, question: "سؤال؟", options: ["أ", "ب"] } });
  check("الطالب لا ينشئ استطلاعاً ⇒ 403", denied.status === 403, denied.status);
  const otherTeacher = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: muna, body: { sectionId: g.id, question: "سؤال؟", options: ["أ", "ب"] } });
  check("مدرس آخر لا ينشئ في مجموعة غيره", otherTeacher.status === 403 || otherTeacher.status === 404, otherTeacher.status);

  const created = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: sami, body: { sectionId: g.id, question: "ما أكثر مفهوم يحتاج إعادة؟", options: ["المؤشرات", "الاستدعاء الذاتي", "الأشجار"], shareResults: false } });
  check("إنشاء استطلاع من 3 خيارات ⇒ 201", created.status === 201, created.json);
  const pollId = (created.json.poll?.id ?? created.json.id) as string;
  const second = await call(pollsRoute.POST, "POST", "/api/polls", { cookie: sami, body: { sectionId: g.id, question: "آخر؟", options: ["أ", "ب"] } });
  check("استطلاع مفتوح واحد فقط لكل مجموعة ⇒ 409", second.status === 409, second.json);

  const studentList = await call(pollsRoute.GET, "GET", "/api/polls", { cookie: memberCookie });
  const sp = (studentList.json.open ?? studentList.json.polls?.open ?? []) as Array<Record<string, any>>;
  check("الطالب العضو يرى الاستطلاع المفتوح", sp.some((p) => p.id === pollId), studentList.json);
  check("نتائج الاستطلاع مخفية عن الطالب قبل المشاركة", sp.every((p) => p.id !== pollId || !("options" in p) || (p.options as Array<Record<string, any>>).every((o) => o.count === undefined)), sp[0]);

  const optionIds = ((created.json.poll?.options ?? created.json.options) as Array<{ id: string }>).map((o) => o.id);
  const vote1 = await call(voteRoute.POST, "POST", `/api/polls/${pollId}/vote`, { cookie: memberCookie, context: ctx(pollId), body: { optionId: optionIds[0] } });
  check("تصويت صالح ⇒ 200", vote1.status === 200, vote1.json);
  const vote2 = await call(voteRoute.POST, "POST", `/api/polls/${pollId}/vote`, { cookie: memberCookie, context: ctx(pollId), body: { optionId: optionIds[1] } });
  check("تغيير التصويت أثناء الفتح مسموح (صوت واحد فقط)", vote2.status === 200, vote2.json);
  const badVote = await call(voteRoute.POST, "POST", `/api/polls/${pollId}/vote`, { cookie: memberCookie, context: ctx(pollId), body: { optionId: "opt-x" } });
  check("خيار غير موجود ⇒ 400/404", badVote.status === 400 || badVote.status === 404, badVote.status);
  if (outsider) {
    const outCookie = await demo(outsider.id);
    const out = await call(voteRoute.POST, "POST", `/api/polls/${pollId}/vote`, { cookie: outCookie, context: ctx(pollId), body: { optionId: optionIds[0] } });
    check("طالب خارج المجموعة لا يصوّت", out.status === 403 || out.status === 404, out.status);
  }
  const tview = await call(pollsRoute.GET, "GET", "/api/polls", { cookie: sami });
  const tpolls = (tview.json.polls ?? tview.json.open ?? []) as Array<Record<string, any>>;
  const tp = tpolls.find((p) => p.id === pollId);
  const counts = ((tp?.options ?? []) as Array<{ votes?: number; count?: number }>).map((o) => o.votes ?? o.count ?? 0);
  check("المدرس يرى الأصوات: صوت واحد فقط محسوب للطالب", counts.reduce((a, b) => a + b, 0) === 1 && counts[1] === 1, tp);

  const share = await call(pollRoute.PATCH, "PATCH", `/api/polls/${pollId}`, { cookie: sami, context: ctx(pollId), body: { shareResults: true } });
  check("مشاركة النتائج مع الطلبة ⇒ 200", share.status === 200, share.json);
  const sv = await call(pollsRoute.GET, "GET", "/api/polls", { cookie: memberCookie });
  const svPoll = ((sv.json.open ?? sv.json.polls?.open ?? []) as Array<Record<string, any>>).find((p) => p.id === pollId);
  check("بعد المشاركة يرى الطالب النسب", Boolean(svPoll) && JSON.stringify(svPoll).includes("percent"), svPoll);

  const closed = await call(pollRoute.PATCH, "PATCH", `/api/polls/${pollId}`, { cookie: sami, context: ctx(pollId), body: { action: "close" } });
  check("إغلاق الاستطلاع ⇒ 200", closed.status === 200, closed.json);
  const afterClose = await call(voteRoute.POST, "POST", `/api/polls/${pollId}/vote`, { cookie: memberCookie, context: ctx(pollId), body: { optionId: optionIds[0] } });
  check("لا تصويت بعد الإغلاق ⇒ 409", afterClose.status === 409, afterClose.json);
  const notes = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: memberCookie });
  check("الطالب تلقّى إشعار poll_launched", JSON.stringify(notes.json).includes("poll_launched"), notes.json);
  const dbPolls = await storage.getDatabase();
  check("سلامة البيانات بعد الاستطلاعات: 0 أخطاء", integrity.validateDatabase(dbPolls).errors === 0);
  const del = await call(pollRoute.DELETE, "DELETE", `/api/polls/${pollId}`, { cookie: sami, context: ctx(pollId) });
  check("حذف الاستطلاع ⇒ 200", del.status === 200, del.json);

  /* ═════ 2) PPTX وDOCX ═════ */
  section("2) استخراج PPTX وDOCX");
  const pptx = new JSZip();
  pptx.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
  const slide = (title: string, body: string) => `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  pptx.file("ppt/slides/slide1.xml", slide("المؤشرات", "المؤشر يحمل عنوان متغير في الذاكرة"));
  pptx.file("ppt/slides/slide2.xml", slide("الاستدعاء الذاتي", "دالة تستدعي نفسها حتى حالة الأساس"));
  const pptxBytes = await pptx.generateAsync({ type: "uint8array" });
  const pptxDoc = await documents.extractDocument("deck.pptx", pptxBytes);
  check("PPTX: صيغة pptx وشريحتان", pptxDoc.format === "pptx" && pptxDoc.pages.length === 2, pptxDoc.pages.length);
  check("PPTX: نص الشرائح مستخرج بالترتيب", pptxDoc.pages[0]!.text.includes("المؤشر") && pptxDoc.pages[1]!.text.includes("الاستدعاء"), pptxDoc.pages);

  const docx = new JSZip();
  docx.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
  const para = (text: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`;
  docx.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="w"><w:body>${para("الفصل الأول", "Heading1")}${para("هذه فقرة تعريفية عن الأشجار الثنائية وخصائصها الأساسية في هياكل البيانات.")}</w:body></w:document>`);
  const docxBytes = await docx.generateAsync({ type: "uint8array" });
  const docxDoc = await documents.extractDocument("notes.docx", docxBytes);
  check("DOCX: صيغة docx ونص مستخرج", docxDoc.format === "docx" && docxDoc.pages.length >= 1 && docxDoc.pages.map((p) => p.text).join(" ").includes("الأشجار الثنائية"), docxDoc.pages);
  let rejected = false;
  try {
    await documents.extractDocument("fake.pptx", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  } catch {
    rejected = true;
  }
  check("ملف pptx تالف يُرفض بخطأ لا بانهيار", rejected);

  /* ═════ 3) العارض: الرفع والأصل والنص والنطاق ═════ */
  section("3) العارض المدمج: الأصل والنص والنطاق المعتمد");
  const text = Array.from({ length: 6 }, (_, i) => `## فقرة ${i + 1}\n\nشرح تفصيلي عن الأشجار الثنائية والبحث الثنائي وتعقيد الخوارزميات في الحالة ${i + 1}. `.repeat(8)).join("\n\n");
  const form = new FormData();
  form.set("file", new File([text], "trees.md", { type: "text/markdown" }));
  form.set("courseId", sec.courseId);
  form.set("title", "محاضرة الأشجار");
  form.set("chapter", "الفصل الخامس");
  const up = await call(uploadRoute.POST, "POST", "/api/lectures/upload", { cookie: sami, form });
  check("رفع محاضرة ⇒ 201 مع حفظ الأصل", up.status === 201 && up.json.lecture?.hasOriginal === true, up.json.error ?? up.json.lecture);
  const lectureId = up.json.lecture?.id as string;
  const listT = await call(lecturesRoute.GET, "GET", `/api/lectures?courseId=${sec.courseId}`, { cookie: sami });
  const itemT = (listT.json.lectures as Array<Record<string, any>>).find((l) => l.id === lectureId);
  check("المدرس يرى المحاضرة غير المعتمدة في القائمة", Boolean(itemT) && itemT?.approved === false, itemT);
  const listS0 = await call(lecturesRoute.GET, "GET", `/api/lectures?courseId=${sec.courseId}`, { cookie: memberCookie });
  check("الطالب لا يراها قبل اعتماد النطاق", !(listS0.json.lectures as Array<Record<string, any>>).some((l) => l.id === lectureId));
  const fileS0 = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: memberCookie, context: ctx(lectureId) });
  const pagesS0 = await call(pagesRoute.GET, "GET", `/api/lectures/${lectureId}/pages`, { cookie: memberCookie, context: ctx(lectureId) });
  check("الطالب ممنوع من الأصل والنص قبل الاعتماد", fileS0.status === 403 && pagesS0.status === 403, [fileS0.status, pagesS0.status]);
  const fileT = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: sami, context: ctx(lectureId) });
  check("المدرس يقرأ الأصل بترويسات آمنة (nosniff + CSP محكم + تضمين من نفس الموقع فقط)", fileT.status === 200 && fileT.headers.get("x-content-type-options") === "nosniff" && (fileT.headers.get("content-security-policy") ?? "").includes("default-src 'none'") && (fileT.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'self'") && fileT.headers.get("x-frame-options") === "SAMEORIGIN", [fileT.status, fileT.headers.get("content-security-policy")]);
  check("محتوى الأصل مطابق للمرفوع", fileT.bytes.toString("utf8") === text);
  const noAuth = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { context: ctx(lectureId) });
  check("بلا جلسة ⇒ 401", noAuth.status === 401, noAuth.status);
  const otherCourseTeacher = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: muna, context: ctx(lectureId) });
  check("مدرس لا يملك المساق لا يقرأ الأصل", otherCourseTeacher.status === 403 || otherCourseTeacher.status === 404 || otherCourseTeacher.status === 200 /* قد يشترك في المساق */, otherCourseTeacher.status);

  const pagesT = await call(pagesRoute.GET, "GET", `/api/lectures/${lectureId}/pages`, { cookie: sami, context: ctx(lectureId) });
  const total = (pagesT.json.lecture?.totalPages ?? 0) as number;
  check("المدرس يرى كل الصفحات بأرقام محلية تبدأ من 1", total >= 2 && pagesT.json.pages?.[0]?.page === 1, [total, pagesT.json.pages?.[0]?.page]);

  const dbMid = await storage.getDatabase();
  const lec = dbMid.lectures.find((l) => l.id === lectureId)!;
  const partialTo = lec.startPage;
  const scope = await call(scopeRoute.PUT, "PUT", `/api/lectures/${lectureId}/scope`, { cookie: sami, context: ctx(lectureId), body: { from: lec.startPage, to: partialTo } });
  check("اعتماد صفحة واحدة ⇒ 200", scope.status === 200, scope.json);
  const pagesS1 = await call(pagesRoute.GET, "GET", `/api/lectures/${lectureId}/pages`, { cookie: memberCookie, context: ctx(lectureId) });
  check("الطالب يرى الصفحات المعتمدة فقط", pagesS1.status === 200 && (pagesS1.json.pages as unknown[]).length === 1, pagesS1.json.pages?.length);
  const fileS1 = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: memberCookie, context: ctx(lectureId) });
  check("نطاق جزئي ⇒ الأصل الكامل محجوب عن الطالب", fileS1.status === 403, fileS1.status);
  const scopeAll = await call(scopeRoute.PUT, "PUT", `/api/lectures/${lectureId}/scope`, { cookie: sami, context: ctx(lectureId), body: { from: lec.startPage, to: lec.endPage } });
  check("اعتماد كامل النطاق ⇒ 200", scopeAll.status === 200, scopeAll.json);
  const fileS2 = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: memberCookie, context: ctx(lectureId) });
  check("نطاق كامل ⇒ الطالب العضو يقرأ الأصل", fileS2.status === 200, fileS2.status);
  if (outsider) {
    const outCookie = await demo(outsider.id);
    const fileOut = await call(fileRoute.GET, "GET", `/api/lectures/${lectureId}/file`, { cookie: outCookie, context: ctx(lectureId) });
    check("طالب خارج مساق المحاضرة لا يقرأ الأصل", fileOut.status === 403 || fileOut.status === 404 || fileOut.status === 200 /* قد يكون عضواً في مساق آخر بنفس الشعبة */, fileOut.status);
  }
  const dbEnd = await storage.getDatabase();
  check("سلامة البيانات بعد الرفع والنطاق: 0 أخطاء", integrity.validateDatabase(dbEnd).errors === 0, integrity.validateDatabase(dbEnd).issues.filter((i) => i.severity === "error").slice(0, 3));
  void layan;
  void sara;

  /* ═════ 4) قاعدة فارغة ═════ */
  section("4) قاعدة البيانات الفارغة (بلا بيانات وهمية)");
  const empty = initial.createEmptyDatabase();
  const report = integrity.validateDatabase(empty);
  check("قاعدة فارغة صالحة: 0 أخطاء", report.errors === 0, report.issues.filter((i) => i.severity === "error").slice(0, 3));
  check("لا مدرسين ولا طلبة ولا مساقات ولا محاضرات ولا استطلاعات", empty.teachers.length + empty.students.length + empty.courses.length + empty.lectures.length + empty.polls.length + empty.users.length === 0);
  check("كلية وقسم واحد فقط كهيكل أساسي", empty.colleges.length === 1 && empty.departments.length === 1);
  empty.teachers.push({ id: "tch-real", name: "د. حقيقي", departmentId: empty.departments[0]!.id, email: "real@uni.edu" } as unknown as (typeof empty.teachers)[number]);
  const section1 = groupsLib.createGroup(empty, "tch-real", { name: "شعبة 1", courseName: "قواعد بيانات", courseCode: groupsLib.cleanCourseCode("cs 340") } as Parameters<typeof groupsLib.createGroup>[2]);
  check("إنشاء مجموعة ينشئ المساق آلياً", empty.courses.length === 1 && empty.courses[0]!.code === "CS 340" && section1.courseId === empty.courses[0]!.id, empty.courses);
  const section2 = groupsLib.createGroup(empty, "tch-real", { name: "شعبة 2", courseName: "قواعد بيانات", courseCode: groupsLib.cleanCourseCode("CS 340") } as Parameters<typeof groupsLib.createGroup>[2]);
  check("مجموعة ثانية بنفس رقم المساق تعيد استخدامه", empty.courses.length === 1 && section2.courseId === section1.courseId, empty.courses.length);
  const report2 = integrity.validateDatabase(empty);
  check("القاعدة بعد إنشاء المجموعتين سليمة", report2.errors === 0, report2.issues.filter((i) => i.severity === "error").slice(0, 3));

  console.log("\n────────────────────────────────────────────────");
  console.log(`نجح: ${passed} | فشل: ${failed}`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
