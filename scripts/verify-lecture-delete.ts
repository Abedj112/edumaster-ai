/**
 * فحص حذف المحاضرة (DELETE /api/lectures/:id) وترويسات العارض الأصلي، على PostgreSQL حقيقي (PGlite):
 *  ① ترويسات: ملف المحاضرة قابل للتضمين في نفس الموقع (SAMEORIGIN + frame-ancestors 'self' بلا sandbox)، وبقية المسارات DENY مع CSP للإطارات.
 *  ② الصلاحيات: بلا جلسة 401، طالب/ضمان جودة/مدرس مساق آخر 403، غير موجودة 404.
 *  ③ حذف محاضرة مرفوعة: المحاضرة ومقاطعها ومفاهيمها وأسئلتها وملفها الثنائي من edumaster_lecture_files، وتقلّص آخر صفحة في المساق.
 *  ④ حذف من الوسط: بقية المحاضرات بأرقامها، فجوة الترقيم مقبولة في السلامة، والرفع التالي يبدأ بعد آخر صفحة باقية.
 *  ⑤ حذف محاضرة عليها سجلات طلبة وإشعار: تُحذف سجلات الجلسات/المحاولات/الإتقان/التشخيص/الخطط، ويبقى الإشعار (إلحاق فقط) دون كسر السلامة،
 *    وتُنظَّف المتطلبات الخارجية، وتختفي من «دراستي» وملف العرض.
 * التشغيل: npm run verify:delete
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-delete-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "5b1d9f3a7c2e4a6c8e0b2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f0a2c";
for (const key of ["EDUMASTER_STORAGE", "DATABASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "VERCEL", "EDUMASTER_MAX_UPLOAD_MB"]) delete process.env[key];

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

function makePdf(lines: string[]): Uint8Array {
  const stream = `BT /F1 12 Tf 50 750 Td ${lines.map((line) => `(${line}) Tj 0 -16 Td`).join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefAt = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const { validateDatabase } = await import("../src/lib/integrity");
  const { createPgliteClient } = await import("./pglite-client");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");
  const lectureRoute = await import("../src/app/api/lectures/[id]/route");
  const fileRoute = await import("../src/app/api/lectures/[id]/file/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");
  const scopeRoute = await import("../src/app/api/lectures/[id]/scope/route");
  const nextConfig = (await import(pathToFileURL(path.resolve(__dirname, "../next.config.mjs")).href)).default as { headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };

  const client = await createPgliteClient();
  await storage.useSqlClientForTests(client);
  await storage.getDatabase();
  /* مدرس آخر لا يدرّس هذا المساق (بيانات التجربة لا تحوي حساباً له): يُنشأ حساب منسوخ من حساب سامي مربوط بمدرسة المساق الآخر. */
  const db0 = await storage.updateDatabase((draft) => {
    const base = draft.users.find((user) => user.id === "usr-demo-sami")!;
    draft.users.push({ ...structuredClone(base), id: "usr-other-teacher", email: "other.teacher@hebron.edu", teacherId: "tch-huda" });
  });

  const sami = db0.users.find((user) => user.id === "usr-demo-sami")!;
  const layan = db0.users.find((user) => user.id === "usr-demo-layan")!;
  const section0 = db0.sections.find((item) => item.teacherId === sami.teacherId && item.studentIds.includes(layan.studentId ?? ""))!;
  const courseId = section0.courseId;
  const otherTeacher = db0.users.find((user) => user.id === "usr-other-teacher")!;
  const qaUser = db0.users.find((user) => user.role === "qa_admin")!;
  const headersFor = (user: typeof sami, ip: string) => ({ host: "localhost:3000", origin: "http://localhost:3000", cookie: `${auth.SESSION_COOKIE}=${auth.createSessionToken(user).token}`, "x-forwarded-for": ip });
  const teacherH = headersFor(sami, "10.70.0.1");
  const studentH = headersFor(layan, "10.70.0.2");
  check("جهّزنا مدرس المساق ومدرساً آخر وضمان جودة وطالباً", !!sami && !!otherTeacher && !!qaUser && !!layan && !!section0);

  const del = (id: string, headers: Record<string, string> | null) =>
    lectureRoute.DELETE(new NextRequest(`http://localhost:3000/api/lectures/${id}`, { method: "DELETE", headers: headers ?? { host: "localhost:3000" } }), { params: Promise.resolve({ id }) });
  const getFile = (id: string, headers: Record<string, string>) => fileRoute.GET(new NextRequest(`http://localhost:3000/api/lectures/${id}/file`, { headers }), { params: Promise.resolve({ id }) });
  const upload = async (name: string, lines: string[], ip: string): Promise<{ id: string; startPage: number; endPage: number }> => {
    const form = new FormData();
    form.set("file", new File([makePdf(lines) as BlobPart], name, { type: "application/pdf" }));
    form.set("courseId", courseId);
    const response = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headersFor(sami, ip), body: form }));
    const json = (await response.json()) as { lecture?: { id: string; startPage: number; endPage: number }; error?: string };
    if (response.status !== 201 || !json.lecture) throw new Error(`فشل رفع ${name}: ${json.error ?? response.status}`);
    return json.lecture;
  };
  const errorCount = async (): Promise<number> => validateDatabase(await storage.getDatabase()).errors;
  const fileRow = async (id: string): Promise<number> => (await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_lecture_files WHERE lecture_id = $1", [id])).rows[0]!.n;

  section("① الترويسات: العارض الأصلي داخل نفس الموقع");
  const rules = await nextConfig.headers();
  const frameRule = rules.find((rule) => rule.source === "/api/lectures/:id/file");
  check("قاعدة خاصة بمسار الملف: X-Frame-Options: SAMEORIGIN", frameRule?.headers.some((header) => header.key === "X-Frame-Options" && header.value === "SAMEORIGIN") === true, frameRule);
  const denyRule = rules.find((rule) => rule.headers.some((header) => header.key === "X-Frame-Options" && header.value === "DENY"));
  check("بقية الصفحات DENY مع استثناء مسار الملف الأصلي", !!denyRule && denyRule.source.includes("api/lectures/[^/]+/file"), denyRule?.source);
  const csp = rules.flatMap((rule) => rule.headers).find((header) => header.key === "Content-Security-Policy");
  check("CSP الصفحات: frame-src و object-src لـ 'self' وblob:", !!csp && /frame-src 'self' blob:/.test(csp.value) && /object-src 'self' blob:/.test(csp.value), csp);
  const regex = new RegExp(`^${(denyRule?.source ?? "").replace(/^\//, "\\/")}$`);
  check("نمط DENY لا يطابق /api/lectures/ds-l1/file ويطابق غيره", !regex.test("/api/lectures/ds-l1/file") && regex.test("/teacher") && regex.test("/api/lectures/ds-l1/pages"));

  const first = await upload("alpha.pdf", ["Alpha lecture explains arrays and linked lists with their insertion and deletion costs in detail.", "Arrays use contiguous memory while linked lists store nodes with pointers to successors."], "10.70.1.1");
  const asTeacher = await getFile(first.id, teacherH);
  check("ملف المحاضرة: 200 application/pdf", asTeacher.status === 200 && asTeacher.headers.get("content-type") === "application/pdf", asTeacher.status);
  check("X-Frame-Options: SAMEORIGIN في الاستجابة", asTeacher.headers.get("x-frame-options") === "SAMEORIGIN");
  const fileCsp = asTeacher.headers.get("content-security-policy") ?? "";
  check("CSP الملف: frame-ancestors 'self' بلا sandbox (يعطّل عارض PDF)", /frame-ancestors 'self'/.test(fileCsp) && !/sandbox/.test(fileCsp) && /default-src 'none'/.test(fileCsp), fileCsp);
  check("nosniff وinline باقيان", asTeacher.headers.get("x-content-type-options") === "nosniff" && /^inline/.test(asTeacher.headers.get("content-disposition") ?? ""));

  section("② الصلاحيات");
  check("بلا جلسة ⇒ 401", (await del(first.id, null)).status === 401);
  check("طالب ⇒ 403", (await del(first.id, studentH)).status === 403);
  check("ضمان الجودة (قراءة فقط) ⇒ 403", (await del(first.id, headersFor(qaUser, "10.70.0.3"))).status === 403);
  check("مدرس مساق آخر ⇒ 403", (await del(first.id, headersFor(otherTeacher, "10.70.0.4"))).status === 403);
  check("محاضرة غير موجودة ⇒ 404", (await del("no-such-lecture", teacherH)).status === 404);
  check("معرّف غير صالح ⇒ 400", (await del("a b/../c", teacherH)).status >= 400);
  check("لم يُحذف شيء بعد محاولات مرفوضة", (await storage.getDatabase()).lectures.some((item) => item.id === first.id) && (await fileRow(first.id)) === 1);

  section("③ حذف محاضرة مرفوعة (الأخيرة في المساق)");
  const dbBefore = await storage.getDatabase();
  const courseBefore = dbBefore.courses.find((item) => item.id === courseId)!;
  check("آخر صفحة في المساق = نهاية المحاضرة المرفوعة", courseBefore.totalPages === first.endPage, { total: courseBefore.totalPages, end: first.endPage });
  const conceptsOfFirst = dbBefore.concepts.filter((item) => item.lectureId === first.id).map((item) => item.id);
  check("للمحاضرة مقاطع ومفاهيم وأسئلة وملف ثنائي", dbBefore.chunks.some((item) => item.lectureId === first.id) && conceptsOfFirst.length > 0 && dbBefore.questions.some((item) => conceptsOfFirst.includes(item.conceptId)) && (await fileRow(first.id)) === 1);
  const errorsBefore = await errorCount();
  const removed = await del(first.id, teacherH);
  const removedJson = (await removed.json()) as { ok?: boolean; originalDeleted?: boolean; deleted?: { concepts: number; questions: number; chunks: number; totalPages: number }; error?: string };
  check("DELETE ⇒ 200 مع ملخص وoriginalDeleted=true", removed.status === 200 && removedJson.ok === true && removedJson.originalDeleted === true && (removedJson.deleted?.concepts ?? 0) === conceptsOfFirst.length, removedJson);
  const dbAfter = await storage.getDatabase();
  check("المحاضرة ومقاطعها ومفاهيمها وأسئلتها حُذفت من القاعدة", !dbAfter.lectures.some((item) => item.id === first.id) && !dbAfter.chunks.some((item) => item.lectureId === first.id) && !dbAfter.concepts.some((item) => item.lectureId === first.id) && !dbAfter.questions.some((item) => conceptsOfFirst.includes(item.conceptId)));
  check("ملفها الثنائي حُذف من edumaster_lecture_files", (await fileRow(first.id)) === 0);
  check("الملف لم يعد يُخدَم (404)", (await getFile(first.id, teacherH)).status === 404);
  check("آخر صفحة في المساق عادت لما قبل الرفع", dbAfter.courses.find((item) => item.id === courseId)!.totalPages === first.startPage - 1, dbAfter.courses.find((item) => item.id === courseId)!.totalPages);
  check("سلامة البيانات لم تتدهور", (await errorCount()) <= errorsBefore, { before: errorsBefore, after: await errorCount() });
  check("حذف ثانٍ ⇒ 404", (await del(first.id, teacherH)).status === 404);

  section("④ حذف محاضرة من الوسط");
  const a = await upload("middle-a.pdf", ["Lecture A covers sorting algorithms such as merge sort and quick sort with complexity analysis."], "10.70.2.1");
  const b = await upload("middle-b.pdf", ["Lecture B covers hashing, collision resolution and load factors in hash tables used by databases."], "10.70.2.2");
  check("المحاضرتان متتاليتان", b.startPage === a.endPage + 1, { a, b });
  const errorsMid = await errorCount();
  const midDelete = await del(a.id, teacherH);
  check("حذف الأولى (وبعدها B) ⇒ 200", midDelete.status === 200, midDelete.status);
  const afterMid = await storage.getDatabase();
  const bAfter = afterMid.lectures.find((item) => item.id === b.id);
  check("B باقية بأرقام صفحاتها كما هي (الطلبة يرجعون إليها)", !!bAfter && bAfter.startPage === b.startPage && bAfter.endPage === b.endPage && afterMid.chunks.some((item) => item.lectureId === b.id && item.page === b.startPage));
  check("آخر صفحة في المساق = نهاية B", afterMid.courses.find((item) => item.id === courseId)!.totalPages === b.endPage);
  check("الفجوة في الترقيم لا تُحتسب خطأ سلامة", (await errorCount()) <= errorsMid, validateDatabase(afterMid).issues.filter((issue) => issue.severity === "error").slice(0, 3));
  check("ملف A حُذف وملف B باقٍ", (await fileRow(a.id)) === 0 && (await fileRow(b.id)) === 1);
  const c = await upload("after-gap.pdf", ["Lecture C covers graph traversal, breadth first search and depth first search with applications."], "10.70.2.3");
  check("الرفع التالي يبدأ بعد آخر صفحة باقية", c.startPage === b.endPage + 1, { c, b });
  await del(c.id, teacherH);
  await del(b.id, teacherH);

  section("⑤ محاضرة عليها سجلات طلبة وإشعار (من بيانات التجربة)");
  const seeded = dbBefore.lectures
    .filter((lecture) => lecture.courseId === courseId && lecture.id !== first.id)
    .map((lecture) => {
      const ids = new Set(dbBefore.concepts.filter((concept) => concept.lectureId === lecture.id).map((concept) => concept.id));
      return { lecture, ids, records: dbBefore.mastery.filter((item) => ids.has(item.conceptId)).length + dbBefore.attempts.filter((item) => ids.has(item.conceptId)).length + dbBefore.diagnoses.filter((item) => ids.has(item.conceptId)).length };
    })
    .sort((x, y) => y.records - x.records)[0]!;
  const target = seeded.lecture;
  const targetConceptIds = seeded.ids;
  check("وُجدت محاضرة تجريبية عليها سجلات تعلّم", seeded.records > 0 && targetConceptIds.size > 0, { id: target.id, records: seeded.records });
  const dependants = dbBefore.concepts.filter((concept) => !targetConceptIds.has(concept.id) && concept.prerequisites.some((id) => targetConceptIds.has(id))).length;
  const targetChunkIds = new Set(dbBefore.chunks.filter((chunk) => chunk.lectureId === target.id).map((chunk) => chunk.id));
  const dependantsLinking = dbBefore.questions.filter((question) => !targetConceptIds.has(question.conceptId) && question.sourceChunkIds.some((id) => targetChunkIds.has(id))).length;
  const targetConcept = [...targetConceptIds][0]!;
  await storage.updateDatabase((draft) => {
    const student = draft.students[0]!;
    draft.notifications.push({
      id: "note-delete-check",
      studentId: student.id,
      sectionId: section0.id,
      courseId,
      conceptId: targetConcept,
      planId: null,
      kind: "remedial",
      title: "تنبيه تجريبي",
      message: "إشعار يشير إلى مفهوم ستُحذف محاضرته",
      senderName: "اختبار",
      senderUserId: null,
      riskScore: 0.5,
      createdAt: new Date().toISOString(),
      readAt: null,
    } as never);
  });
  const dbSeed = await storage.getDatabase();
  const attemptsBefore = dbSeed.attempts.length;
  const errorsSeed = await errorCount();

  const overviewBefore = (await (await overviewRoute.GET(new NextRequest("http://localhost:3000/api/student/overview", { headers: studentH }))).json()) as { courses: Array<{ lectures: Array<{ id: string }> }> };
  await scopeRoute.PUT(new NextRequest(`http://localhost:3000/api/lectures/${target.id}/scope`, { method: "PUT", headers: { ...teacherH, "content-type": "application/json" }, body: JSON.stringify({ from: target.startPage, to: target.endPage }) }), { params: Promise.resolve({ id: target.id }) });
  const visibleBefore = (await (await overviewRoute.GET(new NextRequest("http://localhost:3000/api/student/overview", { headers: studentH }))).json()) as { courses: Array<{ lectures: Array<{ id: string }> }> };
  check("المحاضرة (بعد قفل نطاقها) ظاهرة للطالب قبل الحذف", visibleBefore.courses.flatMap((course) => course.lectures).some((item) => item.id === target.id), overviewBefore.courses.length);

  const notesBefore = (await storage.getDatabase()).notifications.length;
  const seededDelete = await del(target.id, teacherH);
  const seededJson = (await seededDelete.json()) as { deleted?: { mastery: number; attempts: number; diagnoses: number; sessions: number; adjustedQuestions: number }; error?: string; details?: unknown };
  check("DELETE ⇒ 200 رغم وجود سجلات طلبة وإشعار وأسئلة ربط تعتمد على مقاطعها", seededDelete.status === 200, { s: seededDelete.status, e: seededJson.error, d: seededJson.details });
  const dbEnd = await storage.getDatabase();
  check("حُذفت سجلات الإتقان والمحاولات والتشخيص والجلسات المرتبطة", !dbEnd.mastery.some((item) => targetConceptIds.has(item.conceptId)) && !dbEnd.attempts.some((item) => targetConceptIds.has(item.conceptId)) && !dbEnd.diagnoses.some((item) => targetConceptIds.has(item.conceptId)) && !dbEnd.sessions.some((item) => targetConceptIds.has(item.conceptId)));
  check("وعدد ما حُذف يطابق الملخص", (seededJson.deleted?.attempts ?? -1) === attemptsBefore - dbEnd.attempts.length, { reported: seededJson.deleted, before: attemptsBefore, after: dbEnd.attempts.length });
  const allChunkIds = new Set(dbEnd.chunks.map((chunk) => chunk.id));
  check("أسئلة الربط في المحاضرات الأخرى: لا مراجع مقاطع محذوفة، وأوزان المعيار ما زالت 1", dbEnd.questions.every((question) => question.sourceChunkIds.every((id) => allChunkIds.has(id)) && (question.rubric.length === 0 || Math.abs(question.rubric.reduce((sum, item) => sum + item.weight, 0) - 1) <= 0.01)));
  check("وأُحصيت الأسئلة المعدَّلة في الملخص", dependantsLinking === 0 || (seededJson.deleted?.adjustedQuestions ?? 0) > 0, { dependantsLinking, reported: seededJson.deleted?.adjustedQuestions });
  check("لا خطط علاجية أو تحقق يتيمة", dbEnd.remedialPlans.every((plan) => dbEnd.diagnoses.some((item) => item.id === plan.diagnosisId)) && dbEnd.verifications.every((item) => dbEnd.remedialPlans.some((plan) => plan.id === item.planId)));
  check("الإشعار (إلحاق فقط) باقٍ كما هو", dbEnd.notifications.length === notesBefore && dbEnd.notifications.some((item) => item.id === "note-delete-check" && item.conceptId === targetConcept));
  check("المتطلبات الخارجية المشيرة للمفاهيم المحذوفة نُظِّفت", dbEnd.concepts.every((concept) => concept.prerequisites.every((id) => dbEnd.concepts.some((item) => item.id === id))), { dependants });
  check("سلامة البيانات لم تتدهور (ولا خطأ بسبب الإشعار)", (await errorCount()) <= errorsSeed, validateDatabase(dbEnd).issues.filter((issue) => issue.severity === "error").slice(0, 3));
  const visibleAfter = (await (await overviewRoute.GET(new NextRequest("http://localhost:3000/api/student/overview", { headers: studentH }))).json()) as { courses: Array<{ lectures: Array<{ id: string }> }> };
  check("اختفت المحاضرة من «دراستي»", !visibleAfter.courses.flatMap((course) => course.lectures).some((item) => item.id === target.id));
  check("وملف عرضها لم يعد متاحاً للطالب", (await getFile(target.id, studentH)).status === 404);

  await client.end();
  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  fs.rmSync(process.env.EDUMASTER_DATA_DIR!, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
