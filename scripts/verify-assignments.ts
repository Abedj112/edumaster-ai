/**
 * فحص نظام «الواجبات» والرفع المجزَّأ (Chunked Upload) على PostgreSQL حقيقي (PGlite) أو بالتخزين المحلي (--fs):
 *  ① حدود الرفع: 50MB للمحاضرة والملف المرجعي، 25MB لتسليم الطالب، الجزء ≤ 3MB، وأنواع الملفات المسموحة.
 *  ② الرفع المجزَّأ: ملف أكبر من 4.5MB (حدّ Vercel) يُرفع أجزاءً ويُجمَّع، ورفض الأجزاء الناقصة/المخالفة وتبعية الرفع لصاحبه.
 *  ③ صلاحيات واجهات الواجبات: 401 بلا جلسة، الطالب لا ينشئ، ضمان الجودة بلا وصول، مدرس آخر لا يكتب، رئيس القسم قراءة فقط.
 *  ④ دورة الواجب: إنشاء بملف مرجعي ≥ 5MB، التسليم في الوقت، الاستبدال، المتأخر، الإغلاق، التقييم، الإشعارات، الحذف النهائي والأرشفة.
 *  ⑤ الملفات: التنزيل بصلاحياته، المعاينة المقيَّدة، رفض امتداد لا يطابق المحتوى، وتنظيف الأجزاء بعد النجاح.
 *  ⑥ المحاضرة عبر الرفع المجزَّأ (uploadId) تتجاوز 4MB، وحذف المجموعة يزيل الواجبات والملفات مع الأرشفة، والسلامة سليمة دائماً.
 * التشغيل: npm run verify:assignments
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const fsMode = process.argv.includes("--fs");
process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-assignments-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "7c1d9f3a7c2e4a6c8e0b2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f0a2d";
for (const key of ["EDUMASTER_STORAGE", "DATABASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "VERCEL", "EDUMASTER_MAX_UPLOAD_MB", "NEXT_PUBLIC_MAX_UPLOAD_MB"]) delete process.env[key];
if (fsMode) process.env.EDUMASTER_STORAGE = "file";

const MB = 1024 * 1024;
let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 600)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

function makePdf(lines: string[], padBytes = 0): Uint8Array {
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
  const head = new TextEncoder().encode(body);
  if (padBytes <= 0) return head;
  /* حشو تعليقي بعد %%EOF يرفع الحجم فوق حدّ Vercel دون تغيير محتوى الصفحات. */
  const out = new Uint8Array(head.length + padBytes);
  out.set(head, 0);
  out.fill(0x25, head.length, head.length + padBytes - 1);
  out[out.length - 1] = 0x0a;
  return out;
}

function makeZip(size: number): Buffer {
  const bytes = Buffer.alloc(size);
  randomBytes(Math.min(size, 65536)).copy(bytes, 0);
  bytes[0] = 0x50;
  bytes[1] = 0x4b;
  bytes[2] = 0x03;
  bytes[3] = 0x04;
  return bytes;
}

function makePng(): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const { validateDatabase } = await import("../src/lib/integrity");
  const limits = await import("../src/lib/uploadLimits");
  const uploads = await import("../src/lib/uploads");
  const files = await import("../src/lib/assignmentFiles");
  const nav = await import("../src/lib/navigation");
  const uploadsRoute = await import("../src/app/api/uploads/[id]/route");
  const listRoute = await import("../src/app/api/assignments/route");
  const itemRoute = await import("../src/app/api/assignments/[id]/route");
  const submitRoute = await import("../src/app/api/assignments/[id]/submit/route");
  const gradeRoute = await import("../src/app/api/assignments/[id]/submissions/[submissionId]/route");
  const summaryRoute = await import("../src/app/api/assignments/summary/route");
  const fileRoute = await import("../src/app/api/assignment-files/[fileId]/route");
  const lectureUpload = await import("../src/app/api/lectures/upload/route");
  const groupRoute = await import("../src/app/api/groups/[id]/route");

  let client: Awaited<ReturnType<typeof import("./pglite-client").createPgliteClient>> | null = null;
  if (!fsMode) {
    const { createPgliteClient } = await import("./pglite-client");
    client = await createPgliteClient();
    await storage.useSqlClientForTests(client);
  }
  await storage.getDatabase();
  console.log(fsMode ? "الوضع: ملفات محلية (--fs)" : "الوضع: PostgreSQL (PGlite)");

  const db0 = await storage.updateDatabase((draft) => {
    const base = draft.users.find((user) => user.id === "usr-demo-sami")!;
    draft.users.push({ ...structuredClone(base), id: "usr-other-teacher", email: "other.teacher@hebron.edu", teacherId: "tch-huda" });
    draft.users.push({ ...structuredClone(base), id: "usr-dept-head", email: "head.assign@hebron.edu", role: "dept_head", teacherId: "tch-raed" });
  });
  const sami = db0.users.find((user) => user.id === "usr-demo-sami")!;
  const layan = db0.users.find((user) => user.id === "usr-demo-layan")!;
  const other = db0.users.find((user) => user.id === "usr-other-teacher")!;
  const head = db0.users.find((user) => user.id === "usr-dept-head")!;
  const qa = db0.users.find((user) => user.role === "qa_admin")!;
  const mySection = db0.sections.find((item) => item.teacherId === sami.teacherId && item.studentIds.includes(layan.studentId ?? ""))!;
  const outsiderUser = db0.users.find((user) => user.role === "student" && user.id !== layan.id && user.studentId !== null && !mySection.studentIds.includes(user.studentId))!;
  const otherSection = db0.sections.find((item) => item.teacherId !== sami.teacherId && !item.deletedAt)!;
  check("جُهِّز مدرس ومدرس آخر ورئيس قسم وضمان جودة وطالبان", !!sami && !!other && !!head && !!qa && !!layan && !!outsiderUser && !!mySection && !!otherSection);

  const headersFor = (user: typeof sami, ip: string, extra: Record<string, string> = {}) => ({
    host: "localhost:3000",
    origin: "http://localhost:3000",
    cookie: `${auth.SESSION_COOKIE}=${auth.createSessionToken(user).token}`,
    "x-forwarded-for": ip,
    ...extra,
  });
  const teacherH = headersFor(sami, "10.80.0.1");
  const studentH = headersFor(layan, "10.80.0.2");
  const otherH = headersFor(other, "10.80.0.3");
  const headH = headersFor(head, "10.80.0.4");
  const qaH = headersFor(qa, "10.80.0.5");
  const outsiderH = headersFor(outsiderUser, "10.80.0.6");
  const anon = { host: "localhost:3000", origin: "http://localhost:3000", "x-forwarded-for": "10.80.0.9" };
  const errorCount = async (): Promise<number> => validateDatabase(await storage.getDatabase()).errors;

  const newId = (): string => `up${randomBytes(12).toString("hex")}`;
  const queryOf = (purpose: string, name: string, size: number, mime: string): string => `purpose=${purpose}&name=${encodeURIComponent(name)}&mime=${encodeURIComponent(mime)}&size=${size}&count=${limits.chunkCountFor(size)}`;
  const putChunk = (id: string, purpose: string, name: string, size: number, mime: string, index: number, body: Uint8Array, headers: Record<string, string>) =>
    uploadsRoute.PUT(new NextRequest(`http://localhost:3000/api/uploads/${id}?${queryOf(purpose, name, size, mime)}&index=${index}`, { method: "PUT", headers: { ...headers, "content-type": "application/octet-stream" }, body: body as BodyInit }), { params: Promise.resolve({ id }) });
  const finalize = (id: string, purpose: string, name: string, size: number, mime: string, headers: Record<string, string>) =>
    uploadsRoute.POST(new NextRequest(`http://localhost:3000/api/uploads/${id}?${queryOf(purpose, name, size, mime)}`, { method: "POST", headers }), { params: Promise.resolve({ id }) });
  const cancel = (id: string, purpose: string, headers: Record<string, string>) =>
    uploadsRoute.DELETE(new NextRequest(`http://localhost:3000/api/uploads/${id}?purpose=${purpose}`, { method: "DELETE", headers }), { params: Promise.resolve({ id }) });

  /** يرفع ملفاً كاملاً أجزاءً (≤ 3MB) ويُنهي الرفع؛ يعيد uploadId. */
  const uploadWhole = async (purpose: string, name: string, bytes: Uint8Array, mime: string, headers: Record<string, string>): Promise<string> => {
    const id = newId();
    const count = limits.chunkCountFor(bytes.length);
    for (let index = 0; index < count; index += 1) {
      const slice = bytes.subarray(index * limits.UPLOAD_CHUNK_BYTES, Math.min(bytes.length, (index + 1) * limits.UPLOAD_CHUNK_BYTES));
      const response = await putChunk(id, purpose, name, bytes.length, mime, index, slice, headers);
      if (response.status !== 200) throw new Error(`فشل الجزء ${index} من ${name}: ${response.status} ${await response.text()}`);
    }
    const done = await finalize(id, purpose, name, bytes.length, mime, headers);
    if (done.status !== 200) throw new Error(`فشل إنهاء الرفع ${name}: ${done.status} ${await done.text()}`);
    return id;
  };

  const call = async (promise: Promise<Response>): Promise<{ status: number; json: Record<string, any> }> => {
    const response = await promise;
    let parsed: Record<string, any> = {};
    try {
      parsed = (await response.clone().json()) as Record<string, any>;
      const details = parsed.details as Record<string, any> | undefined;
      if (details && typeof details === "object") {
        if (parsed.code === undefined && details.code !== undefined) parsed.code = details.code;
        if (parsed.info === undefined && details.info !== undefined) parsed.info = details.info;
      }
    } catch {
      parsed = {};
    }
    return { status: response.status, json: parsed };
  };
  const listAs = (headers: Record<string, string>, query = "") => call(listRoute.GET(new NextRequest(`http://localhost:3000/api/assignments${query}`, { headers })));
  const createAs = (headers: Record<string, string>, body: Record<string, unknown>) =>
    call(listRoute.POST(new NextRequest("http://localhost:3000/api/assignments", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) })));
  const detailAs = (headers: Record<string, string>, id: string) => call(itemRoute.GET(new NextRequest(`http://localhost:3000/api/assignments/${id}`, { headers }), { params: Promise.resolve({ id }) }));
  const patchAs = (headers: Record<string, string>, id: string, action: string) =>
    call(itemRoute.PATCH(new NextRequest(`http://localhost:3000/api/assignments/${id}`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ action }) }), { params: Promise.resolve({ id }) }));
  const deleteAs = (headers: Record<string, string>, id: string) => call(itemRoute.DELETE(new NextRequest(`http://localhost:3000/api/assignments/${id}`, { method: "DELETE", headers }), { params: Promise.resolve({ id }) }));
  const submitAs = (headers: Record<string, string>, id: string, body: Record<string, unknown>) =>
    call(submitRoute.POST(new NextRequest(`http://localhost:3000/api/assignments/${id}/submit`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) }));
  const gradeAs = (headers: Record<string, string>, id: string, submissionId: string, body: Record<string, unknown>) =>
    call(gradeRoute.PATCH(new NextRequest(`http://localhost:3000/api/assignments/${id}/submissions/${submissionId}`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id, submissionId }) }));
  const fileAs = (headers: Record<string, string>, fileId: string, inline = false) =>
    fileRoute.GET(new NextRequest(`http://localhost:3000/api/assignment-files/${fileId}${inline ? "?inline=1" : ""}`, { headers }), { params: Promise.resolve({ fileId }) });
  const summaryAs = (headers: Record<string, string>, query = "") => call(summaryRoute.GET(new NextRequest(`http://localhost:3000/api/assignments/summary${query}`, { headers })));

  /* ───────────────────────── ① الحدود ───────────────────────── */
  section("① حدود الرفع: 50MB للمحاضرة والمرجع، 25MB لتسليم الطالب، الجزء 3MB");
  check("حدّ المحاضرة 50MB", limits.UPLOAD_LIMIT_MB.lecture === 50 && limits.LECTURE_UPLOAD_MAX_MB === 50);
  check("حدّ الملف المرجعي 50MB", limits.UPLOAD_LIMIT_MB.assignment_reference === 50);
  check("حدّ تسليم الطالب 25MB", limits.UPLOAD_LIMIT_MB.assignment_submission === 25 && limits.ASSIGNMENT_UPLOAD_MAX_MB === 25);
  check("الجزء 3MB وأقل من حدّ Vercel (4.5MB)", limits.UPLOAD_CHUNK_BYTES === 3 * MB && limits.UPLOAD_CHUNK_BYTES < 4.5 * MB);
  check("عدد الأجزاء: 50MB ⇒ 17، 7.5MB ⇒ 3، 1 بايت ⇒ 1", limits.chunkCountFor(50 * MB) === 17 && limits.chunkCountFor(7.5 * MB) === 3 && limits.chunkCountFor(1) === 1);
  check("رسالة الخطأ تذكر الحدّ بالأرقام", limits.uploadOversizeMessage("assignment_submission", 26 * MB).includes("25MB") && limits.uploadOversizeMessage("lecture", 51 * MB).includes("50MB"));
  check("امتدادات التسليم: pdf/docx/pptx/zip/صور فقط", ["pdf", "docx", "pptx", "zip", "png", "jpg", "jpeg", "webp"].every((ext) => limits.allowedExtensionsFor("assignment_submission").includes(ext)) && !limits.allowedExtensionsFor("assignment_submission").includes("exe") && !limits.allowedExtensionsFor("assignment_submission").includes("html"));

  const tooBig = await call(putChunk(newId(), "assignment_submission", "big.zip", 26 * MB, "application/zip", 0, new Uint8Array(10), studentH));
  check("تسليم يعلن 26MB ⇒ 413 too_large برسالة 25MB", tooBig.status === 413 && tooBig.json.code === "too_large" && String(tooBig.json.error).includes("25MB"), tooBig);
  const lectureBig = await call(putChunk(newId(), "lecture", "big.pdf", 51 * MB, "application/pdf", 0, new Uint8Array(10), teacherH));
  check("محاضرة تعلن 51MB ⇒ 413 برسالة 50MB", lectureBig.status === 413 && String(lectureBig.json.error).includes("50MB"), lectureBig);
  const refBig = await call(putChunk(newId(), "assignment_reference", "ref.pdf", 51 * MB, "application/pdf", 0, new Uint8Array(10), teacherH));
  check("ملف مرجعي 51MB ⇒ 413", refBig.status === 413, refBig);
  const bigChunk = await call(putChunk(newId(), "assignment_submission", "x.zip", 8 * MB, "application/zip", 0, new Uint8Array(3 * MB + 5000), studentH));
  check("جزء أكبر من 3MB ⇒ 413", bigChunk.status === 413, bigChunk);
  const badExt = await call(putChunk(newId(), "assignment_submission", "virus.exe", 100, "application/octet-stream", 0, new Uint8Array(100), studentH));
  check("امتداد غير مسموح ⇒ 415 bad_extension", badExt.status === 415 && badExt.json.code === "bad_extension", badExt);
  const badCount = await call(uploadsRoute.PUT(new NextRequest(`http://localhost:3000/api/uploads/${newId()}?purpose=assignment_submission&name=a.zip&mime=application/zip&size=${7 * MB}&count=1&index=0`, { method: "PUT", headers: studentH, body: new Uint8Array(100) }), { params: Promise.resolve({ id: newId() }) }));
  check("عدد أجزاء لا يطابق الحجم ⇒ 400", badCount.status === 400, badCount);
  const badId = await call(putChunk("short", "assignment_submission", "a.zip", 100, "application/zip", 0, new Uint8Array(100), studentH));
  check("معرّف رفع غير صالح ⇒ 400", badId.status === 400 && badId.json.code === "invalid_upload_id", badId);
  const badPurpose = await call(putChunk(newId(), "whatever", "a.zip", 100, "application/zip", 0, new Uint8Array(100), studentH));
  check("غرض غير معروف ⇒ 400", badPurpose.status === 400 && badPurpose.json.code === "invalid_purpose", badPurpose);

  section("② الرفع المجزَّأ: ملف 7.5MB (أكبر من حدّ Vercel) يُجمَّع على الخادم");
  check("الرفع بلا جلسة ⇒ 401", (await call(putChunk(newId(), "assignment_submission", "a.zip", 100, "application/zip", 0, new Uint8Array(100), anon))).status === 401);
  check("الطالب لا يرفع بغرض المحاضرة ⇒ 403", (await call(putChunk(newId(), "lecture", "a.pdf", 100, "application/pdf", 0, new Uint8Array(100), studentH))).status === 403);
  check("المدرس لا يرفع بغرض تسليم طالب ⇒ 403", (await call(putChunk(newId(), "assignment_submission", "a.zip", 100, "application/zip", 0, new Uint8Array(100), teacherH))).status === 403);
  check("ضمان الجودة لا يرفع ⇒ 403", (await call(putChunk(newId(), "lecture", "a.pdf", 100, "application/pdf", 0, new Uint8Array(100), qaH))).status === 403);

  const zip = makeZip(7 * MB + 512 * 1024);
  const zipId = newId();
  const sizes = [limits.UPLOAD_CHUNK_BYTES, limits.UPLOAD_CHUNK_BYTES, zip.length - 2 * limits.UPLOAD_CHUNK_BYTES];
  const wrongSize = await call(putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 0, zip.subarray(0, 1000), studentH));
  check("جزء بحجم لا يطابق التقسيم ⇒ 400 invalid_chunk_size", wrongSize.status === 400 && wrongSize.json.code === "invalid_chunk_size", wrongSize);
  const first = await call(putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 0, zip.subarray(0, sizes[0]), studentH));
  check("الجزء الأول مقبول ويُبلَّغ بالتقدّم (1 من 3)", first.status === 200 && first.json.received === 1 && first.json.chunkCount === 3 && first.json.complete === false, first);
  const early = await call(finalize(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", studentH));
  check("الإنهاء قبل اكتمال الأجزاء ⇒ 409 upload_incomplete مع الناقص", early.status === 409 && early.json.code === "upload_incomplete" && JSON.stringify(early.json.details?.missing ?? []).includes("1"), early);
  const stolen = await call(putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 1, zip.subarray(sizes[0], sizes[0] + sizes[1]), outsiderH));
  check("طالب آخر لا يستطيع الكتابة في رفع غيره ⇒ 403", stolen.status === 403, stolen);
  const retry = await call(putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 0, zip.subarray(0, sizes[0]), studentH));
  check("إعادة إرسال نفس الجزء آمنة (idempotent)", retry.status === 200 && retry.json.received === 1, retry);
  await putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 1, zip.subarray(sizes[0], sizes[0] + sizes[1]), studentH);
  const last = await call(putChunk(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", 2, zip.subarray(sizes[0] + sizes[1]), studentH));
  check("آخر جزء ⇒ complete=true", last.status === 200 && last.json.complete === true, last);
  const mismatch = await call(finalize(zipId, "assignment_submission", "work.zip", zip.length + 1, "application/zip", studentH));
  check("إنهاء ببيانات لا تطابق ⇒ 4xx", mismatch.status >= 400 && mismatch.status < 500, mismatch);
  const fin = await call(finalize(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", studentH));
  check("الإنهاء بعد اكتمال الأجزاء ⇒ 200 بحجم الملف الكامل", fin.status === 200 && fin.json.size === zip.length && fin.json.uploadId === zipId, fin);
  const assembled = await uploads.assembleUpload(zipId, layan.id, "assignment_submission");
  check("التجميع على الخادم يطابق الملف الأصلي بايتاً ببايت", assembled.bytes.length === zip.length && Buffer.compare(assembled.bytes, zip) === 0);
  let wrongOwner = "";
  try {
    await uploads.assembleUpload(zipId, outsiderUser.id, "assignment_submission");
  } catch (error) {
    wrongOwner = error instanceof uploads.UploadError ? error.code : String(error);
  }
  check("لا يجمّع رفعَ غيره (upload_forbidden)", wrongOwner === "upload_forbidden", wrongOwner);
  let wrongPurpose = "";
  try {
    await uploads.assembleUpload(zipId, layan.id, "lecture");
  } catch (error) {
    wrongPurpose = error instanceof uploads.UploadError ? error.code : String(error);
  }
  check("لا يُستهلك الرفع بغرض مختلف (upload_purpose)", wrongPurpose === "upload_purpose", wrongPurpose);
  const cancelled = await call(cancel(zipId, "assignment_submission", studentH));
  check("إلغاء الرفع يحذف الأجزاء", cancelled.status === 200 && (await uploads.uploadStatus(zipId, layan.id)) === null, cancelled);
  const gone = await call(finalize(zipId, "assignment_submission", "work.zip", zip.length, "application/zip", studentH));
  check("الإنهاء بعد الإلغاء ⇒ 404 upload_missing", gone.status === 404 && gone.json.code === "upload_missing", gone);
  if (client) {
    const rows = (await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_upload_chunks WHERE upload_id = $1", [zipId])).rows[0]!.n;
    check("جدول الأجزاء في PostgreSQL خالٍ بعد الإلغاء", rows === 0, rows);
  }

  /* ───────────────────────── ③ الصلاحيات ───────────────────────── */
  section("③ صلاحيات واجهات الواجبات");
  const body = { sectionId: mySection.id, title: "تمرين الأشجار", description: "حلّ التمارين 1-5", maxGrade: 10 };
  check("قائمة بلا جلسة ⇒ 401", (await listAs(anon)).status === 401);
  check("إنشاء بلا جلسة ⇒ 401", (await createAs(anon, body)).status === 401);
  check("الطالب لا ينشئ واجباً ⇒ 403", (await createAs(studentH, body)).status === 403);
  check("ضمان الجودة لا يصل إلى الواجبات ⇒ 403", (await listAs(qaH)).status === 403 && (await createAs(qaH, body)).status === 403);
  check("مدرس آخر لا ينشئ في مجموعة ليست له ⇒ 403/404", [403, 404].includes((await createAs(otherH, body)).status));
  check("رئيس القسم لا ينشئ في مجموعة مدرس آخر ⇒ 403/404", [403, 404].includes((await createAs(headH, body)).status));
  check("عنوان فارغ ⇒ 400", (await createAs(teacherH, { ...body, title: "  " })).status === 400);
  check("عنوان يحوي وسوماً ⇒ 400", (await createAs(teacherH, { ...body, title: "<script>x</script>" })).status === 400);
  check("درجة عظمى صفر ⇒ 400", (await createAs(teacherH, { ...body, maxGrade: 0 })).status === 400);
  check("موعد نهائي في الماضي ⇒ 400", (await createAs(teacherH, { ...body, dueAt: new Date(Date.now() - 3600_000).toISOString() })).status === 400);
  check("مجموعة غير موجودة ⇒ 4xx", (await createAs(teacherH, { ...body, sectionId: "sec-none" })).status >= 400);

  /* ───────────────────────── ④ دورة الواجب ───────────────────────── */
  section("④ إنشاء واجب بملف مرجعي كبير (≥ 5MB) ثم التسليم والتقييم");
  const refBytes = makePdf(["Reference sheet for the assignment about binary trees and traversal orders."], 5 * MB);
  check("الملف المرجعي أكبر من حدّ جسم Vercel", refBytes.length > 4.5 * MB, refBytes.length);
  const refUpload = await uploadWhole("assignment_reference", "reference.pdf", refBytes, "application/pdf", teacherH);
  const dueFuture = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const created = await createAs(teacherH, { ...body, dueAt: dueFuture, uploadId: refUpload });
  const assignment = created.json.assignment as { id: string; attachment: { fileId: string; sizeBytes: number; name: string } | null; status: string; maxGrade: number; dueAt: string | null };
  check("إنشاء الواجب ⇒ 201 مفتوح بدرجة عظمى 10 وموعد", created.status === 201 && assignment?.status === "open" && assignment.maxGrade === 10 && assignment.dueAt === dueFuture, created);
  check("الملف المرجعي محفوظ بحجمه الكامل", assignment?.attachment?.sizeBytes === refBytes.length && assignment.attachment.name === "reference.pdf", assignment?.attachment);
  check("أجزاء الرفع المرجعي نُظّفت بعد النجاح", (await uploads.uploadStatus(refUpload, sami.id)) === null);
  const stored = assignment?.attachment ? await files.readAssignmentFile(assignment.attachment.fileId) : null;
  check("البايتات المخزَّنة تطابق الملف المرفوع", stored !== null && stored.bytes.length === refBytes.length && Buffer.compare(stored.bytes, Buffer.from(refBytes)) === 0);
  if (client) {
    const row = (await client.raw.query<{ size_bytes: number; assignment_id: string }>("SELECT size_bytes, assignment_id FROM edumaster_assignment_files WHERE file_id = $1", [assignment.attachment!.fileId])).rows[0];
    check("الملف في جدول edumaster_assignment_files مرتبط بالواجب", !!row && Number(row.size_bytes) === refBytes.length && row.assignment_id === assignment.id, row);
  }
  check("السلامة سليمة بعد الإنشاء", (await errorCount()) === 0);

  const noFileCreate = await createAs(teacherH, { sectionId: mySection.id, title: "واجب بلا ملف ولا موعد" });
  check("واجب بلا ملف ولا موعد (الدرجة الافتراضية 10) ⇒ 201", noFileCreate.status === 201 && noFileCreate.json.assignment.attachment === null && noFileCreate.json.assignment.dueAt === null && noFileCreate.json.assignment.maxGrade === 10, noFileCreate);
  const hundred = await createAs(teacherH, { sectionId: mySection.id, title: "اختبار من 100", maxGrade: 100 });
  check("درجة عظمى 100 مسموحة", hundred.status === 201 && hundred.json.assignment.maxGrade === 100, hundred);

  const notified = (await storage.getDatabase()).notifications.filter((item) => item.kind === "assignment" && item.studentId === layan.studentId);
  check("وصل الطالب إشعار «واجب» عند النشر", notified.length >= 1, notified.length);

  const teacherList = await listAs(teacherH, `?sectionId=${mySection.id}`);
  check("قائمة المدرس تعرض واجباته مع عدّاد التسليم", teacherList.status === 200 && teacherList.json.assignments.some((item: { id: string; submittedCount: number }) => item.id === assignment.id && item.submittedCount === 0), teacherList);
  const otherList = await listAs(otherH, `?sectionId=${mySection.id}`);
  check("مدرس آخر لا يرى واجبات ليست له", otherList.status === 200 && otherList.json.assignments.length === 0, otherList);
  const headList = await listAs(headH);
  const headItem = headList.json.assignments?.find((item: { id: string }) => item.id === assignment.id);
  check("رئيس القسم يرى واجبات مدرسي قسمه للقراءة فقط (editable=false)", headList.status === 200 && !!headItem && headItem.editable === false, headList);
  const headDetail = await detailAs(headH, assignment.id);
  check("رئيس القسم يفتح تفاصيل الواجب (قراءة)", headDetail.status === 200 && headDetail.json.assignment.editable === false, headDetail);
  check("رئيس القسم لا يغلق الواجب ⇒ 403", (await patchAs(headH, assignment.id, "close")).status === 403);
  check("رئيس القسم لا يحذف الواجب ⇒ 403", (await deleteAs(headH, assignment.id)).status === 403);
  check("مدرس آخر لا يفتح تفاصيل الواجب ⇒ 403/404", [403, 404].includes((await detailAs(otherH, assignment.id)).status));
  check("مدرس آخر لا يغلق الواجب ⇒ 403/404", [403, 404].includes((await patchAs(otherH, assignment.id, "close")).status));
  check("مدرس آخر لا يحذف الواجب ⇒ 403/404", [403, 404].includes((await deleteAs(otherH, assignment.id)).status));
  check("طالب خارج المجموعة لا يرى الواجب في قائمته", !(await listAs(outsiderH)).json.assignments.some((item: { id: string }) => item.id === assignment.id));
  check("طالب خارج المجموعة لا يفتح التفاصيل ⇒ 403/404", [403, 404].includes((await detailAs(outsiderH, assignment.id)).status));
  check("الطالب لا يفتح واجهة المدرس التفصيلية ⇒ 403", (await detailAs(studentH, assignment.id)).status === 403);

  const studentList = await listAs(studentH, `?sectionId=${mySection.id}`);
  const studentItem = studentList.json.assignments?.find((item: { id: string }) => item.id === assignment.id);
  check("الطالب يرى الواجب بحالة «لم يُسلَّم بعد» وملف الدكتور", studentList.status === 200 && studentItem?.state === "not_submitted" && !!studentItem.attachment && studentItem.canSubmit === true, studentItem);
  const badge = await summaryAs(studentH, `?sectionId=${mySection.id}`);
  check("شارة الطالب تعدّ المفتوح غير المسلَّم (≥ 3)", badge.status === 200 && badge.json.count >= 3, badge);
  const teacherBadge = await summaryAs(teacherH, `?sectionId=${mySection.id}`);
  check("شارة المدرس تعدّ الواجبات المفتوحة (≥ 3)", teacherBadge.status === 200 && teacherBadge.json.count >= 3, teacherBadge);
  check("الملخص بلا جلسة ⇒ 401", (await summaryAs(anon)).status === 401);

  section("التسليم والاستبدال والتأخّر");
  check("تسليم بلا جلسة ⇒ 401", (await submitAs(anon, assignment.id, { note: "x" })).status === 401);
  check("المدرس لا يسلّم ⇒ 403", (await submitAs(teacherH, assignment.id, {})).status === 403);
  check("طالب خارج المجموعة لا يسلّم ⇒ 403/404", [403, 404].includes((await submitAs(outsiderH, assignment.id, { uploadId: "none-none-none-none" })).status));
  const noFile = await submitAs(studentH, assignment.id, { note: "بلا ملف" });
  check("أول تسليم يتطلب ملفاً ⇒ 400 file_required", noFile.status === 400 && noFile.json.code === "file_required", noFile);
  const fakeExt = await uploadWhole("assignment_submission", "fake.pdf", Buffer.from("this is not a pdf file at all"), "application/pdf", studentH);
  const fake = await submitAs(studentH, assignment.id, { uploadId: fakeExt });
  check("محتوى لا يطابق الامتداد ⇒ 415 content_mismatch", fake.status === 415 && fake.json.code === "content_mismatch", fake);
  check("لم يُنشأ تسليم من الرفض", (await storage.getDatabase()).assignmentSubmissions.length === 0);
  const strangerUpload = await uploadWhole("assignment_submission", "mine.zip", makeZip(2000), "application/zip", outsiderH);
  const useOthers = await submitAs(studentH, assignment.id, { uploadId: strangerUpload });
  check("لا يستهلك الطالب رفع طالب آخر ⇒ 403", useOthers.status === 403, useOthers);

  const zipUpload = await uploadWhole("assignment_submission", "work.zip", zip, "application/zip", studentH);
  const firstSubmit = await submitAs(studentH, assignment.id, { uploadId: zipUpload, note: "تسليمي الأول" });
  const subView = firstSubmit.json.assignment as { state: string; submission: { id: string; late: boolean; file: { sizeBytes: number; name: string }; note: string } | null };
  check("التسليم الأول ⇒ 201 «تم التسليم» في الوقت بحجم 7.5MB", firstSubmit.status === 201 && subView.state === "submitted" && subView.submission?.late === false && subView.submission.file.sizeBytes === zip.length && subView.submission.note === "تسليمي الأول", firstSubmit);
  check("أجزاء التسليم نُظّفت بعد النجاح", (await uploads.uploadStatus(zipUpload, layan.id)) === null);
  const submissionId = subView.submission!.id;
  const submissionFileId = ((await storage.getDatabase()).assignmentSubmissions.find((item) => item.id === submissionId)!.file as { fileId: string }).fileId;

  const png = makePng();
  const replaceUpload = await uploadWhole("assignment_submission", "fixed.png", png, "image/png", studentH);
  const replaced = await submitAs(studentH, assignment.id, { uploadId: replaceUpload, note: "نسخة معدّلة" });
  check("الاستبدال قبل الموعد ⇒ 200 بالملف والملاحظة الجديدين", replaced.status === 200 && replaced.json.assignment.submission.file.name === "fixed.png" && replaced.json.assignment.submission.note === "نسخة معدّلة" && replaced.json.created === false, replaced);
  check("تسليم واحد فقط للطالب", (await storage.getDatabase()).assignmentSubmissions.filter((item) => item.assignmentId === assignment.id && item.studentId === layan.studentId).length === 1);
  check("الملف القديم حُذف من التخزين بعد الاستبدال", (await files.readAssignmentFile(submissionFileId)) === null);
  const noteOnly = await submitAs(studentH, assignment.id, { note: "ملاحظة فقط" });
  check("تعديل الملاحظة بلا ملف جديد ⇒ 200 والملف باقٍ", noteOnly.status === 200 && noteOnly.json.assignment.submission.file.name === "fixed.png" && noteOnly.json.assignment.submission.note === "ملاحظة فقط", noteOnly);

  const afterSubmit = await detailAs(teacherH, assignment.id);
  const row = afterSubmit.json.assignment.rows.find((item: { studentId: string }) => item.studentId === layan.studentId);
  check("المدرس يرى التسليم: اسم الطالب، وقت التسليم، «في الوقت»، الملف", afterSubmit.status === 200 && !!row?.submission && row.submission.late === false && !!row.submission.updatedAt && row.submission.file.name === "fixed.png" && !!row.studentName, row);
  check("عدّاد الواجب في القائمة يصبح 1", (await listAs(teacherH, `?sectionId=${mySection.id}`)).json.assignments.find((item: { id: string }) => item.id === assignment.id).submittedCount === 1);

  section("⑤ الملفات: التنزيل بالصلاحيات والمعاينة المقيَّدة");
  const currentFileId = ((await storage.getDatabase()).assignmentSubmissions.find((item) => item.id === submissionId)!.file as { fileId: string }).fileId;
  const dl = await fileAs(teacherH, currentFileId);
  check("المدرس ينزّل ملف الطالب (attachment + nosniff)", dl.status === 200 && /^attachment/.test(dl.headers.get("content-disposition") ?? "") && dl.headers.get("x-content-type-options") === "nosniff" && dl.headers.get("content-type") === "image/png");
  const pv = await fileAs(teacherH, currentFileId, true);
  check("معاينة الصورة inline مع CSP sandbox", pv.status === 200 && /^inline/.test(pv.headers.get("content-disposition") ?? "") && /sandbox/.test(pv.headers.get("content-security-policy") ?? ""));
  check("الطالب صاحب التسليم ينزّل ملفه", (await fileAs(studentH, currentFileId)).status === 200);
  check("طالب آخر لا ينزّل ملف زميله ⇒ 404", (await fileAs(outsiderH, currentFileId)).status === 404);
  check("مدرس آخر لا ينزّل ملف التسليم ⇒ 404", (await fileAs(otherH, currentFileId)).status === 404);
  check("ضمان الجودة لا ينزّل ⇒ 403", (await fileAs(qaH, currentFileId)).status === 403);
  check("بلا جلسة ⇒ 401", (await fileAs(anon, currentFileId)).status === 401);
  check("رئيس القسم ينزّل (قراءة قسمه)", (await fileAs(headH, currentFileId)).status === 200);
  const refDl = await fileAs(studentH, assignment.attachment!.fileId);
  check("الطالب ينزّل ملف الدكتور المرجعي بحجمه الكامل", refDl.status === 200 && Number(refDl.headers.get("content-length")) === refBytes.length);
  check("طالب خارج المجموعة لا ينزّل ملف الدكتور ⇒ 404", (await fileAs(outsiderH, assignment.attachment!.fileId)).status === 404);
  check("معرّف ملف غير صالح ⇒ 404", (await fileAs(teacherH, "../../etc/passwd")).status === 404);
  const zipPreview = await fileAs(teacherH, assignment.attachment!.fileId, true);
  check("PDF يُعاين inline", zipPreview.status === 200 && /^inline/.test(zipPreview.headers.get("content-disposition") ?? ""));

  section("التقييم والإغلاق والموعد");
  check("تقييم بلا جلسة ⇒ 401", (await gradeAs(anon, assignment.id, submissionId, { grade: 5 })).status === 401);
  check("الطالب لا يقيّم نفسه ⇒ 403", (await gradeAs(studentH, assignment.id, submissionId, { grade: 10 })).status === 403);
  check("مدرس آخر لا يقيّم ⇒ 403/404", [403, 404].includes((await gradeAs(otherH, assignment.id, submissionId, { grade: 5 })).status));
  check("رئيس القسم لا يقيّم (قراءة فقط) ⇒ 403", (await gradeAs(headH, assignment.id, submissionId, { grade: 5 })).status === 403);
  check("درجة أكبر من العظمى ⇒ 400", (await gradeAs(teacherH, assignment.id, submissionId, { grade: 11 })).status === 400);
  check("درجة سالبة ⇒ 400", (await gradeAs(teacherH, assignment.id, submissionId, { grade: -1 })).status === 400);
  const graded = await gradeAs(teacherH, assignment.id, submissionId, { grade: 8.5, feedback: "عمل ممتاز، انتبه للتعقيد الزمني" });
  const gradedRow = graded.json.assignment?.rows?.find((item: { studentId: string }) => item.studentId === layan.studentId);
  check("التقييم يُحفظ فوراً (8.5 + ملاحظة)", graded.status === 200 && gradedRow?.submission?.grade === 8.5 && gradedRow.submission.feedback.includes("تعقيد"), gradedRow);
  const gradeNote = (await storage.getDatabase()).notifications.filter((item) => item.kind === "assignment" && item.studentId === layan.studentId && item.title.includes("تقييم"));
  check("وصل الطالب إشعار بالتقييم", gradeNote.length === 1 && gradeNote[0]!.message.includes("8.5"), gradeNote.length);
  const studentGraded = (await listAs(studentH, `?sectionId=${mySection.id}`)).json.assignments.find((item: { id: string }) => item.id === assignment.id);
  check("الطالب يرى «تم التقييم» والدرجة والملاحظة", studentGraded.state === "graded" && studentGraded.submission.grade === 8.5 && studentGraded.submission.feedback.includes("ممتاز"), studentGraded);
  check("لا استبدال بعد التقييم ⇒ 409 already_graded", (await submitAs(studentH, assignment.id, { uploadId: await uploadWhole("assignment_submission", "again.zip", makeZip(1500), "application/zip", studentH) })).json.code === "already_graded");
  const clear = await gradeAs(teacherH, assignment.id, submissionId, { grade: null, feedback: "" });
  check("إلغاء الدرجة (null) يعيد الحالة «تم التسليم»", clear.status === 200 && clear.json.assignment.rows.find((item: { studentId: string }) => item.studentId === layan.studentId).submission.grade === null);

  const closed = await patchAs(teacherH, assignment.id, "close");
  check("المدرس يغلق الواجب ⇒ closed", closed.status === 200, closed);
  const afterClose = (await listAs(studentH, `?sectionId=${mySection.id}`)).json.assignments.find((item: { id: string }) => item.id === assignment.id);
  check("الطالب يرى «مغلق» ولا يستطيع التسليم", afterClose.status === "closed" && afterClose.canSubmit === false, afterClose);
  check("تسليم لواجب مغلق ⇒ 409 assignment_closed", (await submitAs(studentH, assignment.id, { uploadId: await uploadWhole("assignment_submission", "late.zip", makeZip(1500), "application/zip", studentH) })).json.code === "assignment_closed");
  check("المدرس يعيد فتح الواجب", (await patchAs(teacherH, assignment.id, "reopen")).status === 200);

  /* موعد منقضٍ: الاستبدال ممنوع والتسليم الأول مسموح ويُوسَم متأخراً. */
  await storage.updateDatabase((draft) => {
    const item = draft.assignments.find((entry) => entry.id === assignment.id)!;
    item.dueAt = new Date(Date.now() - 3600_000).toISOString();
  });
  const pastReplace = await submitAs(studentH, assignment.id, { uploadId: await uploadWhole("assignment_submission", "afterdue.zip", makeZip(1500), "application/zip", studentH) });
  check("الاستبدال بعد الموعد ⇒ 409 deadline_passed", pastReplace.status === 409 && pastReplace.json.code === "deadline_passed", pastReplace);

  const lateAssignment = await createAs(teacherH, { sectionId: mySection.id, title: "واجب سيتأخر", dueAt: new Date(Date.now() + 60_000).toISOString() });
  const lateId = lateAssignment.json.assignment.id as string;
  await storage.updateDatabase((draft) => {
    draft.assignments.find((entry) => entry.id === lateId)!.dueAt = new Date(Date.now() - 600_000).toISOString();
  });
  const lateSubmit = await submitAs(studentH, lateId, { uploadId: await uploadWhole("assignment_submission", "late.zip", makeZip(1500), "application/zip", studentH) });
  check("أول تسليم بعد الموعد مقبول ويُوسَم «متأخر»", lateSubmit.status === 201 && lateSubmit.json.assignment.state === "late" && lateSubmit.json.assignment.submission.late === true, lateSubmit);
  const lateDetail = await detailAs(teacherH, lateId);
  check("المدرس يرى شارة «متأخر» وعدّاد المتأخرين", lateDetail.json.assignment.rows.find((item: { studentId: string }) => item.studentId === layan.studentId).submission.late === true && lateDetail.json.assignment.lateCount === 1, lateDetail.json.assignment?.lateCount);
  check("السلامة سليمة بعد دورة التسليم", (await errorCount()) === 0);

  /* ───────────────────────── ⑥ المحاضرة والحذف ───────────────────────── */
  section("⑥ محاضرة 7MB عبر الرفع المجزَّأ، والحذف النهائي والأرشفة");
  const lecturePdf = makePdf(["Chunked lecture explains hash tables, collisions, load factors and open addressing strategies in detail.", "Separate chaining stores colliding keys in linked buckets while open addressing probes for free slots."], 7 * MB);
  check("ملف المحاضرة أكبر من 4.5MB", lecturePdf.length > 4.5 * MB);
  const lectureUploadId = await uploadWhole("lecture", "chunked-lecture.pdf", lecturePdf, "application/pdf", teacherH);
  const form = new FormData();
  form.set("uploadId", lectureUploadId);
  form.set("courseId", mySection.courseId);
  const lectureRes = await call(lectureUpload.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headersFor(sami, "10.80.1.1"), body: form })));
  check("رفع المحاضرة بـ uploadId ⇒ 201", lectureRes.status === 201 && !!lectureRes.json.lecture?.id, lectureRes);
  check("أجزاء المحاضرة نُظّفت بعد النجاح", (await uploads.uploadStatus(lectureUploadId, sami.id)) === null);
  const strangerLecture = new FormData();
  strangerLecture.set("uploadId", await uploadWhole("lecture", "other.pdf", makePdf(["Another lecture about sorting algorithms and their complexity."]), "application/pdf", teacherH));
  strangerLecture.set("courseId", mySection.courseId);
  const stolenLecture = await call(lectureUpload.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headersFor(other, "10.80.1.2"), body: strangerLecture })));
  check("مدرس آخر لا يستهلك رفع غيره ⇒ 4xx", stolenLecture.status >= 400 && stolenLecture.status < 500, stolenLecture);
  const noUpload = new FormData();
  noUpload.set("uploadId", "nonexistent-upload-id-123");
  noUpload.set("courseId", mySection.courseId);
  check("uploadId غير موجود ⇒ 404", (await call(lectureUpload.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headersFor(sami, "10.80.1.3"), body: noUpload })))).status === 404);

  const doomed = await createAs(teacherH, { sectionId: mySection.id, title: "واجب للحذف", uploadId: await uploadWhole("assignment_reference", "doomed.zip", makeZip(4 * MB), "application/zip", teacherH) });
  const doomedId = doomed.json.assignment.id as string;
  const doomedRef = doomed.json.assignment.attachment.fileId as string;
  await submitAs(studentH, doomedId, { uploadId: await uploadWhole("assignment_submission", "doomed-sub.zip", makeZip(2 * MB), "application/zip", studentH) });
  const doomedSubFile = ((await storage.getDatabase()).assignmentSubmissions.find((item) => item.assignmentId === doomedId)!.file as { fileId: string }).fileId;
  check("للواجب ملفان مخزَّنان قبل الحذف", (await files.readAssignmentFile(doomedRef)) !== null && (await files.readAssignmentFile(doomedSubFile)) !== null);
  check("حذف بلا جلسة ⇒ 401", (await deleteAs(anon, doomedId)).status === 401);
  check("الطالب لا يحذف ⇒ 403", (await deleteAs(studentH, doomedId)).status === 403);
  check("واجب غير موجود ⇒ 404", (await deleteAs(teacherH, "asg-nonexistent")).status === 404);
  const archiveBefore = client ? Number((await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'assignment-delete'")).rows[0]!.n) : 0;
  const removed = await deleteAs(teacherH, doomedId);
  check("الحذف النهائي ⇒ 200", removed.status === 200, removed);
  const dbAfter = await storage.getDatabase();
  check("اختفى الواجب وتسليماته من القاعدة", !dbAfter.assignments.some((item) => item.id === doomedId) && !dbAfter.assignmentSubmissions.some((item) => item.assignmentId === doomedId));
  check("حُذف الملفان (المرجعي والتسليم) من التخزين", (await files.readAssignmentFile(doomedRef)) === null && (await files.readAssignmentFile(doomedSubFile)) === null);
  if (client) {
    const archiveAfter = Number((await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_archive WHERE kind = 'assignment-delete'")).rows[0]!.n);
    check("سُجِّلت نسخة وصفية في الأرشيف قبل الحذف", archiveAfter === archiveBefore + 1, { archiveBefore, archiveAfter });
    const leftover = (await client.raw.query<{ n: number }>("SELECT count(*)::int AS n FROM edumaster_assignment_files WHERE assignment_id = $1", [doomedId])).rows[0]!.n;
    check("لا ملفات يتيمة في جدول الملفات", leftover === 0, leftover);
  }
  check("الحذف مرة ثانية ⇒ 404", (await deleteAs(teacherH, doomedId)).status === 404);
  check("السلامة سليمة بعد الحذف", (await errorCount()) === 0);

  /* حذف مجموعة مؤرشفة يزيل واجباتها وملفاتها. */
  const groupAssignment = await createAs(teacherH, { sectionId: mySection.id, title: "واجب ضمن مجموعة ستُحذف", uploadId: await uploadWhole("assignment_reference", "grp.zip", makeZip(3500), "application/zip", teacherH) });
  const groupRef = groupAssignment.json.assignment.attachment.fileId as string;
  const groupAction = (action: string, extra: Record<string, unknown> = {}) =>
    call(groupRoute.PATCH(new NextRequest(`http://localhost:3000/api/groups/${mySection.id}`, { method: "PATCH", headers: { ...teacherH, "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) }), { params: Promise.resolve({ id: mySection.id }) }));
  const archived = await groupAction("archive");
  check("أرشفة المجموعة ⇒ 200", archived.status === 200, archived);
  const archivedCreate = await createAs(teacherH, { sectionId: mySection.id, title: "في مجموعة مؤرشفة" });
  check("لا إنشاء واجب في مجموعة مؤرشفة ⇒ 409", archivedCreate.status === 409, archivedCreate);
  const archivedSubmit = await submitAs(studentH, lateId, { note: "تعديل" });
  check("لا تسليم في مجموعة مؤرشفة ⇒ 409", archivedSubmit.status === 409, archivedSubmit);
  const deletedGroup = await groupAction("delete", { confirm: mySection.code });
  check("حذف المجموعة المؤرشفة ⇒ 200", deletedGroup.status === 200, deletedGroup);
  const dbGroup = await storage.getDatabase();
  check("لا واجبات ولا تسليمات للمجموعة المحذوفة", !dbGroup.assignments.some((item) => item.sectionId === mySection.id) && !dbGroup.assignmentSubmissions.some((item) => item.sectionId === mySection.id));
  check("حُذف الملف المرجعي للمجموعة من التخزين", (await files.readAssignmentFile(groupRef)) === null);
  check("السلامة سليمة بعد حذف المجموعة", (await errorCount()) === 0);

  section("سلامة القاعدة: قواعد الواجبات والتسليمات");
  const integrityBase = await storage.getDatabase();
  const baseErrors = validateDatabase(integrityBase).errors;
  const probe = await createAs(teacherH, { sectionId: otherSection.id, title: "مجموعة ليست لي" });
  check("لا ينشئ المدرس في مجموعة غيره ⇒ 403/404", [403, 404].includes(probe.status), probe);
  const sampleStudent = integrityBase.students[0]!;
  const sampleSection = integrityBase.sections.find((item) => !item.deletedAt)!;
  const makeSub = (over: Record<string, unknown>) => ({ id: "sub-x", assignmentId: "asg-missing", sectionId: sampleSection.id, studentId: sampleStudent.id, file: null, note: "", submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), late: false, grade: null, feedback: "", gradedAt: null, ...over });
  const orphan = structuredClone(integrityBase);
  orphan.assignmentSubmissions.push(makeSub({}) as never);
  check("السلامة ترفض تسليماً لواجب غير موجود", validateDatabase(orphan).errors > baseErrors);
  const overGrade = structuredClone(integrityBase);
  overGrade.assignments.push({ id: "asg-int", sectionId: sampleSection.id, courseId: sampleSection.courseId, teacherId: sampleSection.teacherId, title: "اختبار السلامة", description: "", dueAt: null, maxGrade: 10, attachment: null, status: "open", createdAt: new Date().toISOString(), closedAt: null });
  const okSub = structuredClone(overGrade);
  okSub.assignmentSubmissions.push(makeSub({ assignmentId: "asg-int", grade: 9, gradedAt: new Date().toISOString() }) as never);
  check("السلامة تقبل تسليماً سليماً بدرجة ضمن النطاق", validateDatabase(okSub).errors === baseErrors);
  overGrade.assignmentSubmissions.push(makeSub({ assignmentId: "asg-int", grade: 11, gradedAt: new Date().toISOString() }) as never);
  check("السلامة ترفض درجة فوق الدرجة العظمى", validateDatabase(overGrade).errors > baseErrors);
  const dup = structuredClone(okSub);
  dup.assignmentSubmissions.push(makeSub({ id: "sub-y", assignmentId: "asg-int", grade: 3 }) as never);
  check("السلامة ترفض تسليمين للطالب نفسه في واجب واحد", validateDatabase(dup).errors > baseErrors);

  section("التنقل: تبويب «الواجبات» للمدرس والطالب");
  check("«الواجبات» ضمن تبويبات المدرس والطالب", (nav.TEACHER_TABS as readonly string[]).includes("assignments") && (nav.STUDENT_TABS as readonly string[]).includes("assignments") && nav.ASSIGNMENTS_LABEL === "الواجبات");

  console.log(`\n${failed === 0 ? "✅" : "❌"} ${passed} نجح، ${failed} فشل`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
