/**
 * فحص تخزين الملف الأصلي في Neon (BYTEA) وعرضه، وظهور المحاضرة للطالب بمجرد قفل النطاق:
 *  ① ترحيل 3: جدول edumaster_lecture_files مع RLS FORCE ولا صلاحية لدور القراءة المقيَّد.
 *  ② PgStore: ذهاب وإياب ثنائي دقيق (كل قيم البايت، 4MB)، واستبدال، وحذف.
 *  ③ مسار الرفع في وضع PostgreSQL: الأصل يُحفظ في القاعدة لا على القرص، والنص المستخرج يبقى للذكاء الاصطناعي.
 *  ④ GET /api/lectures/:id/file: الصلاحيات (مدرس / طالب بنطاق كامل / طالب بنطاق جزئي / غريب / بلا جلسة) والترويسات.
 *  ⑤ «دراستي»: المحاضرة التي قُفل نطاقها تظهر للطالب حتى لو أسئلتها مسودة (قيد اعتماد الأسئلة) بلا جلسة، وتُفتح باعتماد سؤال.
 * التشغيل: npm run verify:original
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-original-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "3c9e1a7b5d2f4e6a8c0b1d3f5a7c9e2b4d6f8a0c1e3b5d7f9a2c4e6b8d0f1a3c";
for (const key of ["EDUMASTER_STORAGE", "DATABASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "VERCEL", "EDUMASTER_MAX_UPLOAD_MB"]) delete process.env[key];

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
  const { PgStore } = await import("../src/lib/db/pgStore");
  const { MIGRATIONS } = await import("../src/lib/db/pgSchema");
  const { createPgliteClient } = await import("./pglite-client");
  const lectureFiles = await import("../src/lib/lectureFiles");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");
  const fileRoute = await import("../src/app/api/lectures/[id]/file/route");
  const scopeRoute = await import("../src/app/api/lectures/[id]/scope/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");
  const sessionRoute = await import("../src/app/api/student/session/route");
  type OverviewJson = { courses: Array<{ id: string; lectures: Array<{ id: string; concepts: Array<{ id: string; questionsReady: boolean; questionKinds: string[] }> }> }>; stats: { concepts: number } };

  const client = await createPgliteClient();
  await storage.useSqlClientForTests(client);
  const db0 = await storage.getDatabase();
  const dataDir = process.env.EDUMASTER_DATA_DIR!;

  section("① ترحيل 3: جدول الملفات الأصلية");
  const migrations = await client.raw.query<{ version: number }>("SELECT version FROM edumaster_migrations ORDER BY version");
  check("الترحيلات 1 و2 و3 و4 مسجّلة", migrations.rows.map((row) => row.version).join(",") === "1,2,3,4" && MIGRATIONS.length === 4, migrations.rows);
  const columns = await client.raw.query<{ column_name: string; data_type: string }>("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'edumaster_lecture_files' ORDER BY ordinal_position");
  check("الأعمدة: lecture_id وmime وsize_bytes وdata من نوع bytea", columns.rows.map((row) => `${row.column_name}:${row.data_type}`).join(",") === "lecture_id:text,mime:text,size_bytes:integer,data:bytea,created_at:timestamp with time zone", columns.rows);
  const flags = await client.raw.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'edumaster_lecture_files'");
  check("RLS مفعّل وFORCE على الجدول", flags.rows[0]?.relrowsecurity === true && flags.rows[0]?.relforcerowsecurity === true, flags.rows);
  const readerAccess = await client.raw.query<{ ok: boolean }>("SELECT has_table_privilege('edumaster_reader', 'edumaster_lecture_files', 'SELECT') AS ok");
  check("دور القراءة المقيَّد لا يملك صلاحية على الملفات", readerAccess.rows[0]?.ok === false, readerAccess.rows);
  const appPolicy = await client.raw.query("SELECT 1 FROM pg_policies WHERE tablename = 'edumaster_lecture_files' AND policyname = 'app_all'");
  check("سياسة app_all لدور الخادم", appPolicy.rows.length === 1);
  const readsDb = await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_records WHERE collection = 'edumaster_lecture_files'");
  check("الجدول مستقل: البايتات لا تدخل edumaster_records", readsDb.rows[0]?.n === 0);

  section("② PgStore: ذهاب وإياب ثنائي");
  const store = storage.currentPgStore() as InstanceType<typeof PgStore>;
  const everyByte = new Uint8Array(256).map((_, index) => index);
  await store.putLectureFile("bin-all-bytes", "application/pdf", everyByte);
  const readBack = await store.getLectureFile("bin-all-bytes");
  check("كل قيم البايت 0…255 تعود كما هي (بما فيها 0x00)", !!readBack && Buffer.compare(readBack.bytes, Buffer.from(everyByte)) === 0 && readBack.mime === "application/pdf");
  const big = new Uint8Array(crypto.randomBytes(4 * 1024 * 1024));
  await store.putLectureFile("bin-big", "application/pdf", big);
  const bigBack = await store.getLectureFile("bin-big");
  check("ملف 4MB عشوائي يعود مطابقاً بايتاً ببايت", !!bigBack && bigBack.bytes.length === big.length && Buffer.compare(bigBack.bytes, Buffer.from(big)) === 0);
  const sizeRow = await client.raw.query<{ size_bytes: number }>("SELECT size_bytes FROM edumaster_lecture_files WHERE lecture_id = 'bin-big'");
  check("size_bytes يطابق الحجم", sizeRow.rows[0]?.size_bytes === big.length);
  await store.putLectureFile("bin-all-bytes", "text/plain; charset=utf-8", new Uint8Array([1, 2, 3]));
  const replaced = await store.getLectureFile("bin-all-bytes");
  check("الكتابة فوق الموجود تستبدل المحتوى والنوع", !!replaced && replaced.bytes.length === 3 && replaced.mime.startsWith("text/plain"));
  await store.deleteLectureFile("bin-all-bytes");
  await store.deleteLectureFile("bin-big");
  check("الحذف يزيل الصف، وقراءة غير الموجود ⇒ null", (await store.getLectureFile("bin-all-bytes")) === null && (await store.getLectureFile("never-existed")) === null);
  check("saveLectureFile/readLectureFile في وضع postgres (بلا قرص)", (await lectureFiles.saveLectureFile("lib-check-1", everyByte, "pdf")) === true && Buffer.compare((await lectureFiles.readLectureFile("lib-check-1")) ?? Buffer.alloc(0), Buffer.from(everyByte)) === 0 && !fs.existsSync(path.join(dataDir, "lecture-files", "lib-check-1.bin")));
  await lectureFiles.deleteLectureFile("lib-check-1");
  check("deleteLectureFile يحذف من القاعدة", (await lectureFiles.readLectureFile("lib-check-1")) === null);
  check("معرّف غير آمن مرفوض", (await lectureFiles.saveLectureFile("../etc/passwd", everyByte, "pdf")) === false && (await lectureFiles.readLectureFile("../etc/passwd")) === null);

  section("③ مسار الرفع في وضع PostgreSQL");
  const sami = db0.users.find((user) => user.id === "usr-demo-sami")!;
  const layan = db0.users.find((user) => user.id === "usr-demo-layan")!;
  const section0 = db0.sections.find((item) => item.teacherId === sami.teacherId && item.studentIds.includes(layan.studentId ?? ""))!;
  const courseId = section0.courseId;
  const stranger = db0.users.find((user) => user.role === "student" && user.studentId && !db0.sections.some((item) => item.courseId === courseId && item.studentIds.includes(user.studentId as string)))!;
  check("جهّزنا مدرساً وطالباً في مجموعته وطالباً غريباً عن المساق", !!sami && !!layan && !!section0 && !!stranger);

  const cookieFor = (user: typeof sami, ip: string) => ({ host: "localhost:3000", origin: "http://localhost:3000", cookie: `${auth.SESSION_COOKIE}=${auth.createSessionToken(user).token}`, "x-forwarded-for": ip });
  const teacherHeaders = cookieFor(sami, "10.60.0.1");
  const studentHeaders = cookieFor(layan, "10.60.0.2");
  const strangerHeaders = cookieFor(stranger, "10.60.0.3");

  const pdf = makePdf(["Binary trees store hierarchical data and support fast search operations.", "Each node has at most two children and keeps its elements ordered for lookup."]);
  const form = new FormData();
  form.set("file", new File([pdf as BlobPart], "trees.pdf", { type: "application/pdf" }));
  form.set("courseId", courseId);
  const uploaded = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: teacherHeaders, body: form }));
  const uploadedJson = (await uploaded.json()) as { lecture?: { id: string; hasOriginal?: boolean; startPage: number; endPage: number }; originalStored?: boolean; warnings?: string[]; error?: string };
  const lectureId = uploadedJson.lecture?.id ?? "";
  check("رفع PDF ⇒ 201 مع originalStored=true وhasOriginal", uploaded.status === 201 && uploadedJson.originalStored === true && uploadedJson.lecture?.hasOriginal === true, { s: uploaded.status, e: uploadedJson.error });
  check("لا تحذير «تعذّر حفظ الملف الأصلي»", !(uploadedJson.warnings ?? []).some((warning) => /الملف الأصلي/.test(warning)));
  const stored = await client.raw.query<{ mime: string; size_bytes: number; data: Uint8Array }>("SELECT mime, size_bytes, data FROM edumaster_lecture_files WHERE lecture_id = $1", [lectureId]);
  check("الأصل مخزَّن في Neon: النوع والحجم والبايتات مطابقة للملف المرفوع", stored.rows.length === 1 && stored.rows[0]!.mime === "application/pdf" && stored.rows[0]!.size_bytes === pdf.length && Buffer.compare(Buffer.from(stored.rows[0]!.data), Buffer.from(pdf)) === 0);
  check("لا نسخة على القرص (Vercel للقراءة فقط)", !fs.existsSync(path.join(dataDir, "lecture-files", `${lectureId}.bin`)));
  const dbAfter = await storage.getDatabase();
  const lecture = dbAfter.lectures.find((item) => item.id === lectureId)!;
  check("النص المستخرج بقي في القاعدة (مقاطع + مفاهيم) للذكاء الاصطناعي", dbAfter.chunks.some((chunk) => chunk.lectureId === lectureId && chunk.text.includes("Binary trees")) && dbAfter.concepts.some((concept) => concept.lectureId === lectureId));

  section("④ GET /api/lectures/:id/file");
  const getFile = (headers: Record<string, string> | null, id = lectureId) => fileRoute.GET(new NextRequest(`http://localhost:3000/api/lectures/${id}/file`, { headers: headers ?? { host: "localhost:3000" } }), { params: Promise.resolve({ id }) });
  const asTeacher = await getFile(teacherHeaders);
  const teacherBytes = Buffer.from(await asTeacher.arrayBuffer());
  check("المدرس ⇒ 200 وContent-Type: application/pdf", asTeacher.status === 200 && asTeacher.headers.get("content-type") === "application/pdf", { s: asTeacher.status, t: asTeacher.headers.get("content-type") });
  check("الجسم مطابق للـPDF الأصلي بايتاً ببايت وContent-Length صحيح", Buffer.compare(teacherBytes, Buffer.from(pdf)) === 0 && asTeacher.headers.get("content-length") === String(pdf.length));
  check("ترويسات الأمان: nosniff وCSP وinline", asTeacher.headers.get("x-content-type-options") === "nosniff" && /default-src 'none'/.test(asTeacher.headers.get("content-security-policy") ?? "") && /^inline/.test(asTeacher.headers.get("content-disposition") ?? ""));
  check("بلا جلسة ⇒ 401", (await getFile(null)).status === 401);
  check("طالب في المساق قبل اعتماد النطاق ⇒ 403", (await getFile(studentHeaders)).status === 403);
  check("طالب غريب عن المساق ⇒ 403", (await getFile(strangerHeaders)).status === 403);
  check("محاضرة غير موجودة ⇒ 404", (await getFile(teacherHeaders, "no-such-lecture")).status === 404);

  const putScope = (from: number, to: number) =>
    scopeRoute.PUT(new NextRequest(`http://localhost:3000/api/lectures/${lectureId}/scope`, { method: "PUT", headers: { ...teacherHeaders, "content-type": "application/json" }, body: JSON.stringify({ from, to }) }), { params: Promise.resolve({ id: lectureId }) });
  const overviewOf = async (headers: Record<string, string>): Promise<OverviewJson> => (await (await overviewRoute.GET(new NextRequest("http://localhost:3000/api/student/overview", { headers }))).json()) as OverviewJson;
  const findLecture = (overview: OverviewJson) => overview.courses.flatMap((course) => course.lectures).find((item) => item.id === lectureId);

  section("⑤ «دراستي»: ظهور المحاضرة بمجرد قفل النطاق");
  const beforeScope = await overviewOf(studentHeaders);
  check("قبل قفل النطاق: المحاضرة لا تظهر للطالب", findLecture(beforeScope) === undefined);
  const statsBefore = beforeScope.stats.concepts;

  const scoped = await putScope(lecture.startPage, lecture.endPage);
  check("قفل النطاق ⇒ 200", scoped.status === 200, scoped.status);
  const lectureConceptIds = new Set(dbAfter.concepts.filter((concept) => concept.lectureId === lectureId).map((concept) => concept.id));
  const draftQuestions = (await storage.getDatabase()).questions.filter((question) => lectureConceptIds.has(question.conceptId));
  check("أسئلة المحاضرة مسودة (غير معتمدة) كما في الواقع", draftQuestions.length > 0 && draftQuestions.every((question) => question.approved === false), draftQuestions.map((question) => question.approved));
  const afterScope = await overviewOf(studentHeaders);
  const shown = findLecture(afterScope);
  check("بعد قفل النطاق: المحاضرة تظهر للطالب رغم أن كل أسئلتها مسودة", !!shown && shown.concepts.length > 0, shown);
  check("كل مفاهيمها questionsReady=false وبلا أنواع أسئلة", !!shown && shown.concepts.every((concept) => concept.questionsReady === false && concept.questionKinds.length === 0));
  check("إحصاءات الطالب لا تتضخم بمفاهيم غير جاهزة", afterScope.stats.concepts === statsBefore, { before: statsBefore, after: afterScope.stats.concepts });

  const pendingConcept = shown!.concepts[0]!;
  const startAttempt = await sessionRoute.POST(new NextRequest("http://localhost:3000/api/student/session", { method: "POST", headers: { ...studentHeaders, "content-type": "application/json" }, body: JSON.stringify({ action: "start", studentId: layan.studentId, conceptId: pendingConcept.id }) }));
  const startJson = (await startAttempt.json()) as { error?: string };
  check("بدء جلسة على مفهوم أسئلته مسودة ⇒ 409 برسالة «ينتظر اعتماد المدرس»", startAttempt.status === 409 && /اعتماد المدرس/.test(String(startJson.error)), { s: startAttempt.status, e: startJson.error });

  const target = draftQuestions.find((question) => question.conceptId === pendingConcept.id)!;
  await storage.updateDatabase((draft) => {
    const question = draft.questions.find((item) => item.id === target.id)!;
    question.approved = true;
    question.published = true;
  });
  const afterApprove = await overviewOf(studentHeaders);
  const readyConcept = findLecture(afterApprove)?.concepts.find((concept) => concept.id === pendingConcept.id);
  check("باعتماد سؤال يصبح المفهوم جاهزاً (questionsReady=true) وله نوع سؤال", !!readyConcept && readyConcept.questionsReady === true && readyConcept.questionKinds.length === 1, readyConcept);
  check("المفاهيم الأخرى ما زالت قيد الاعتماد", (findLecture(afterApprove)?.concepts ?? []).filter((concept) => concept.id !== pendingConcept.id).every((concept) => concept.questionsReady === false));
  check("الإحصاءات تعدّ المفهوم الجاهز فقط (+1)", afterApprove.stats.concepts === statsBefore + 1, { before: statsBefore, after: afterApprove.stats.concepts });

  const asStudent = await getFile(studentHeaders);
  check("الطالب بعد اعتماد النطاق كاملاً ⇒ 200 والـPDF مطابق", asStudent.status === 200 && Buffer.compare(Buffer.from(await asStudent.arrayBuffer()), Buffer.from(pdf)) === 0, asStudent.status);
  check("الطالب الغريب ما زال ممنوعاً بعد اعتماد النطاق ⇒ 403", (await getFile(strangerHeaders)).status === 403);

  section("⑥ نطاق جزئي: الطالب لا يرى الأصل الكامل");
  const multi = ["الصفحة الأولى: مقدمة في هياكل البيانات وأهميتها في البرمجة الحديثة وكيف تؤثر على الأداء والذاكرة وسرعة التنفيذ في التطبيقات الكبيرة.", "\f", "الصفحة الثانية: الشجرة الثنائية بنية هرمية لكل عقدة فيها ابنان على الأكثر وتُستعمل في البحث والفرز وبناء الفهارس في قواعد البيانات.", "\f", "الصفحة الثالثة: ترتيب الزيارة الأوسط يعيد العناصر مرتبة تصاعدياً عندما تكون الشجرة شجرة بحث ثنائية صحيحة ومتوازنة."].join("\n");
  const mdForm = new FormData();
  mdForm.set("file", new File([new TextEncoder().encode(multi) as BlobPart], "multi.md", { type: "text/markdown" }));
  mdForm.set("courseId", courseId);
  const mdUpload = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: cookieFor(sami, "10.60.0.4"), body: mdForm }));
  const mdJson = (await mdUpload.json()) as { lecture?: { id: string; startPage: number; endPage: number }; error?: string };
  const mdLecture = mdJson.lecture!;
  check("رفع Markdown متعدد الصفحات ⇒ 201 وأصله في القاعدة", mdUpload.status === 201 && mdLecture.endPage > mdLecture.startPage && (await store.getLectureFile(mdLecture.id)) !== null, { s: mdUpload.status, e: mdJson.error });
  const mdScope = await scopeRoute.PUT(new NextRequest(`http://localhost:3000/api/lectures/${mdLecture.id}/scope`, { method: "PUT", headers: { ...teacherHeaders, "content-type": "application/json" }, body: JSON.stringify({ from: mdLecture.startPage, to: mdLecture.startPage }) }), { params: Promise.resolve({ id: mdLecture.id }) });
  check("اعتماد صفحة واحدة فقط ⇒ 200", mdScope.status === 200, mdScope.status);
  check("الطالب بنطاق جزئي ⇒ 403 على الأصل الكامل (يرى النص المعتمد فقط)", (await getFile(studentHeaders, mdLecture.id)).status === 403);
  check("المدرس يرى الأصل كاملاً ⇒ 200 text/plain", await (async () => { const response = await getFile(teacherHeaders, mdLecture.id); return response.status === 200 && /^text\/plain/.test(response.headers.get("content-type") ?? ""); })());

  section("⑦ فشل حفظ الأصل لا يوقف الرفع ويُحذَّر منه");
  const realPut = store.putLectureFile.bind(store);
  store.putLectureFile = async () => {
    throw new Error("simulated failure");
  };
  const failForm = new FormData();
  failForm.set("file", new File([makePdf(["Another lecture about queues and stacks used in operating systems and compilers."]) as BlobPart], "queues.pdf", { type: "application/pdf" }));
  failForm.set("courseId", courseId);
  const originalError = console.error;
  console.error = () => undefined;
  const failedStore = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: cookieFor(sami, "10.60.0.5"), body: failForm }));
  console.error = originalError;
  const failedJson = (await failedStore.json()) as { lecture?: { id: string; hasOriginal?: boolean }; originalStored?: boolean; warnings?: string[] };
  store.putLectureFile = realPut;
  check("فشل تخزين الأصل ⇒ الرفع ينجح 201 والنص محفوظ", failedStore.status === 201 && failedJson.lecture?.hasOriginal !== true && failedJson.originalStored === false);
  check("ويظهر تحذير عربي للمدرس", (failedJson.warnings ?? []).some((warning) => /تعذّر حفظ الملف الأصلي/.test(warning)), failedJson.warnings);
  check("والطلب على الملف ⇒ 404 (يعرض العارض النص)", (await getFile(teacherHeaders, failedJson.lecture?.id ?? "x")).status === 404);

  await client.end();
  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
