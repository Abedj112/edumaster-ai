/**
 * فحص رفع PDF واستخراج النص (متوافق مع Vercel):
 *  ① حدّ الحجم (4MB على Vercel، 15MB محلياً، EDUMASTER_MAX_UPLOAD_MB) وبرسائل عربية واضحة.
 *  ② المحرك المحلي، والأخطاء المصنّفة (تالف / ممسوح ضوئياً)، والاحتياط عبر Gemini بـ inlineData (application/pdf).
 *  ③ مسار الرفع كاملاً: PDF بلا نص ⇒ Gemini ⇒ حفظ المحاضرة في القاعدة (ملف/PGlite حسب البيئة).
 * التشغيل: npm run verify:pdf
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-pdf-"));
process.env.EDUMASTER_SESSION_SECRET = "7d3a9c1e5b8f2a4d6c0e9b1f3a5d7c2e4b6f8a0c1d3e5f7a9b2c4d6e8f0a1b3c";
process.env.EDUMASTER_UNIVERSITY_DOMAIN = "hebron.edu";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_SEED", "EDUMASTER_DEMO_MODE", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "VERCEL", "EDUMASTER_MAX_UPLOAD_MB", "NEXT_PUBLIC_MAX_UPLOAD_MB"]) delete process.env[key];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail?: unknown): void {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`  ✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}`}`);
  }
}
function section(title: string): void {
  console.log(`\n${title}`);
}

/** PDF صغير صالح بصفحة واحدة؛ lines فارغة ⇒ صفحة بلا نص (تحاكي ملفاً ممسوحاً ضوئياً). */
function makePdf(lines: string[]): Uint8Array {
  const stream = lines.length === 0 ? "" : `BT /F1 12 Tf 50 750 Td ${lines.map((line) => `(${line}) Tj 0 -16 Td`).join(" ")} ET`;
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

interface Captured {
  mimeType: string | null;
  base64: string | null;
  responseMimeType: string | null;
  url: string;
}

async function main(): Promise<void> {
  const limits = await import("../src/lib/uploadLimits");
  const documents = await import("../src/lib/documents");
  const engine = await import("../src/lib/aiEngine");

  section("① حدّ الحجم");
  check("الافتراضي خارج Vercel = 15MB", limits.resolveMaxUploadMb({}) === 15);
  check("على Vercel = 4MB (حد الدوال ~4.5MB)", limits.resolveMaxUploadMb({ VERCEL: "1" }) === 4);
  check("EDUMASTER_MAX_UPLOAD_MB يتجاوز الافتراضي ويُقيَّد بـ50", limits.resolveMaxUploadMb({ VERCEL: "1", EDUMASTER_MAX_UPLOAD_MB: "9" }) === 9 && limits.resolveMaxUploadMb({ EDUMASTER_MAX_UPLOAD_MB: "500" }) === 50);
  check("قيمة غير صالحة تُهمَل", limits.resolveMaxUploadMb({ EDUMASTER_MAX_UPLOAD_MB: "abc" }) === 15);
  check("NEXT_PUBLIC_MAX_UPLOAD_MB (الواجهة) له الأولوية", limits.resolveMaxUploadMb({ NEXT_PUBLIC_MAX_UPLOAD_MB: "4", EDUMASTER_MAX_UPLOAD_MB: "20" }) === 4);
  const message = limits.oversizeMessage(6 * 1024 * 1024, 4);
  check("رسالة الحجم عربية وتذكر الحجم والحد والحل", message.includes("6.0MB") && message.includes("4MB") && message.includes("قسّمه"), message);
  const big = new Uint8Array(limits.MAX_UPLOAD_BYTES + 10);
  big.set([0x25, 0x50, 0x44, 0x46]);
  const oversize = await documents.extractDocument("big.pdf", big).catch((error) => error);
  check("ملف أكبر من الحد ⇒ DocumentError 413 برسالة عربية", oversize instanceof documents.DocumentError && oversize.status === 413 && oversize.code === "size" && /MB/.test(oversize.message), String(oversize?.message));

  section("② المحرك المحلي والأخطاء المصنّفة");
  const good = makePdf(["Stacks are LIFO structures and queues are FIFO structures.", "Linked lists store nodes connected by pointers in memory."]);
  const local = await documents.extractDocument("good.pdf", good, "application/pdf");
  check("PDF نصي يُقرأ محلياً", local.format === "pdf" && local.pages.length === 1 && /LIFO/.test(local.pages[0]!.text), local.pages[0]?.text);
  const corrupt = new TextEncoder().encode("%PDF-1.4\nهذا ليس ملف PDF حقيقياً ولا يحوي بنية صالحة\n%%EOF");
  let fallbackCalls = 0;
  const corruptError = await documents.extractDocument("bad.pdf", corrupt, "application/pdf", { pdfFallback: async () => { fallbackCalls += 1; return null; } }).catch((error) => error);
  check("ملف تالف ⇒ 422 برسالة «تالف» ودون استدعاء الاحتياط", corruptError instanceof documents.DocumentError && corruptError.status === 422 && /تالف/.test(corruptError.message) && fallbackCalls === 0, { m: String(corruptError?.message), fallbackCalls });
  const notPdf = await documents.extractDocument("x.pdf", new TextEncoder().encode("plain text pretending"), "application/pdf").catch((error) => error);
  check("ملف بامتداد pdf لكنه ليس PDF ⇒ 415", notPdf instanceof documents.DocumentError && notPdf.status === 415);
  const empty = await documents.extractDocument("e.pdf", new Uint8Array(0)).catch((error) => error);
  check("ملف فارغ ⇒ 422", empty instanceof documents.DocumentError && empty.status === 422);
  const scanned = makePdf([]);
  const noFallback = await documents.extractDocument("scan.pdf", scanned, "application/pdf").catch((error) => error);
  check("PDF ممسوح بلا مفتاح Gemini ⇒ 422 ويذكر GEMINI_API_KEY", noFallback instanceof documents.DocumentError && noFallback.status === 422 && noFallback.code === "scanned" && /GEMINI_API_KEY/.test(noFallback.message), String(noFallback?.message));

  section("③ الاحتياط عبر Gemini (inlineData / application/pdf)");
  const transcript = "=== صفحة 1 ===\n# مقدمة في هياكل البيانات\nالمكدس بنية تتبع مبدأ آخر داخل أول خارج LIFO وتستخدم في استدعاء الدوال.\n=== صفحة ٢ ===\nالطابور بنية تتبع مبدأ أول داخل أول خارج FIFO وتستخدم في جدولة المهام.";
  const captured: Captured[] = [];
  let mode: "ok" | "truncated" | "error" = "ok";
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      let body: any = {};
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
      const parts = body?.contents?.[0]?.parts ?? [];
      const inline = parts.find((part: any) => part.inlineData)?.inlineData;
      if (inline) {
        captured.push({ mimeType: inline.mimeType ?? null, base64: inline.data ?? null, responseMimeType: body?.generationConfig?.responseMimeType ?? null, url: request.url ?? "" });
        if (mode === "error") {
          response.writeHead(500, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { message: "boom" } }));
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: transcript }] }, finishReason: mode === "truncated" ? "MAX_TOKENS" : "STOP" }] }));
        return;
      }
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "غير مدعوم في هذا الاختبار" } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GEMINI_BASE_URL = baseUrl;
  process.env.GEMINI_API_KEY = "AIzaPdfTestKey1234567890";

  check("splitPdfTranscript يقسّم بعلامات الصفحات (وأرقام عربية)", engine.splitPdfTranscript(transcript).length === 2 && engine.splitPdfTranscript(transcript)[1]!.text.startsWith("الطابور"));
  check("splitPdfTranscript لنص بلا علامات ⇒ صفحة واحدة", engine.splitPdfTranscript("نص بلا علامات صفحات").length === 1);

  const direct = await engine.extractPdfTextWithGemini(scanned);
  check("extractPdfTextWithGemini يرسل application/pdf وbase64 مطابقاً دون responseMimeType=json", captured.length === 1 && captured[0]!.mimeType === "application/pdf" && captured[0]!.base64 === Buffer.from(scanned).toString("base64") && captured[0]!.responseMimeType === null, captured[0]);
  check("الاستجابة تُقسَّم إلى صفحتين وغير مبتورة", direct !== null && direct.pages.length === 2 && direct.truncated === false);
  check("بلا مفتاح ⇒ null", await (async () => { const saved = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY; const result = await engine.extractPdfTextWithGemini(scanned, null, { ...process.env }); process.env.GEMINI_API_KEY = saved; return result === null; })());

  const viaFallback = await documents.extractDocument("scan.pdf", scanned, "application/pdf", { pdfFallback: (bytes) => engine.extractPdfTextWithGemini(bytes) });
  check("ممسوح ⇒ يُستخرج بالاحتياط مع تحذير يذكر Gemini", viaFallback.pages.length === 2 && viaFallback.warnings.some((warning) => /Gemini/.test(warning)), viaFallback.warnings);
  check("العنوان المكتشف من نص Gemini", viaFallback.detectedTitle === "مقدمة في هياكل البيانات", viaFallback.detectedTitle);
  mode = "truncated";
  const truncatedDoc = await documents.extractDocument("scan.pdf", scanned, "application/pdf", { pdfFallback: (bytes) => engine.extractPdfTextWithGemini(bytes) });
  check("بتر الخرج ⇒ تحذير بقسمة الملف", truncatedDoc.warnings.some((warning) => /قسّم الملف/.test(warning)), truncatedDoc.warnings);
  mode = "error";
  const failedFallback = await documents.extractDocument("scan.pdf", scanned, "application/pdf", { pdfFallback: (bytes) => engine.extractPdfTextWithGemini(bytes) }).catch((error) => error);
  check("فشل Gemini ⇒ 502 برسالة عربية واضحة", failedFallback instanceof documents.DocumentError && failedFallback.status === 502 && /Gemini/.test(failedFallback.message), String(failedFallback?.message));
  mode = "ok";

  section("④ مسار الرفع /api/lectures/upload");
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const google = await import("../src/lib/googleAuth");
  const groupsRoute = await import("../src/app/api/groups/route");
  const uploadRoute = await import("../src/app/api/lectures/upload/route");

  let userId = "";
  await storage.updateDatabase((draft) => {
    userId = google.signInWithGoogleProfile(draft, { sub: "g-pdf-teacher", email: "pdf.teacher@hebron.edu", emailVerified: true, name: "مدرس PDF" }, { invite: null }).user.id;
  });
  const token = auth.createSessionToken((await storage.getDatabase()).users.find((user) => user.id === userId)!).token;
  const headers = (extra: Record<string, string> = {}) => ({ host: "localhost:3000", origin: "http://localhost:3000", cookie: `${auth.SESSION_COOKIE}=${token}`, "x-forwarded-for": "10.50.0.1", ...extra });
  const created = await groupsRoute.POST(new NextRequest("http://localhost:3000/api/groups", { method: "POST", headers: { ...headers(), "content-type": "application/json" }, body: JSON.stringify({ name: "A", courseName: "هياكل البيانات", courseCode: "CS201" }) }));
  const group = (await created.json()) as { group?: { courseId: string } };
  const courseId = group.group?.courseId ?? "";
  check("أُنشئت مجموعة ومساق للاختبار", created.status === 201 && courseId !== "", created.status);

  const upload = async (bytes: Uint8Array, name: string, extraHeaders: Record<string, string> = {}) => {
    const form = new FormData();
    form.set("file", new File([bytes as BlobPart], name, { type: "application/pdf" }));
    form.set("courseId", courseId);
    const response = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headers(extraHeaders), body: form }));
    return { status: response.status, json: (await response.json()) as any };
  };

  const text = await upload(good, "good.pdf");
  check("رفع PDF نصي ⇒ 201 ومحاضرة محفوظة بصفحات", text.status === 201 && text.json.lecture?.format === "pdf" && text.json.lecture?.endPage >= 1, { s: text.status, e: text.json.error });
  const savedLecture = (await storage.getDatabase()).lectures.find((lecture) => lecture.id === text.json.lecture?.id);
  check("المحاضرة موجودة في القاعدة بعد الرفع", Boolean(savedLecture) && savedLecture!.fileName === "good.pdf");
  const sizeBefore = (await storage.getDatabase()).lectures.length;

  const scannedUpload = await upload(scanned, "scan.pdf");
  check("رفع PDF ممسوح (بلا نص) ⇒ 201 عبر Gemini", scannedUpload.status === 201 && (scannedUpload.json.warnings ?? []).some((warning: string) => /Gemini/.test(warning)), { s: scannedUpload.status, e: scannedUpload.json.error, w: scannedUpload.json.warnings });
  check("المحاضرة الممسوحة حُفظت في القاعدة بصفحاتها", (await storage.getDatabase()).lectures.length === sizeBefore + 1);

  const tooBig = await upload(big, "huge.pdf");
  check("ملف أكبر من الحد ⇒ 413 برسالة عربية ولا يُحفظ", tooBig.status === 413 && /MB/.test(String(tooBig.json.error)) && (await storage.getDatabase()).lectures.length === sizeBefore + 1, { s: tooBig.status, e: tooBig.json.error });
  const declared = await uploadRoute.POST(new NextRequest("http://localhost:3000/api/lectures/upload", { method: "POST", headers: headers({ "content-length": String(limits.MAX_UPLOAD_BYTES + 5 * 1024 * 1024), "content-type": "multipart/form-data; boundary=x" }), body: "--x--" }));
  check("content-length أكبر من الحد ⇒ 413 قبل قراءة الجسم", declared.status === 413);
  const corruptUpload = await upload(corrupt, "bad.pdf");
  check("رفع PDF تالف ⇒ 422 برسالة «تالف»", corruptUpload.status === 422 && /تالف/.test(String(corruptUpload.json.error)), { s: corruptUpload.status, e: corruptUpload.json.error });

  server.close();
  console.log(`\nالنتيجة: ${passed} نجح، ${failed} فشل`);
  fs.rmSync(process.env.EDUMASTER_DATA_DIR!, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
