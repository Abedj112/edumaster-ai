/**
 * فحص تنظيف النصوص قبل PostgreSQL / Neon (sanitizePostgresText):
 *  ① الدالة نفسها: \u0000 وأنصاف أزواج Unicode المنفردة والتسلسل النصي «\u0000» تُزال، والعربية والرموز التعبيرية الصحيحة تبقى.
 *  ② السبب الجذري: PostgreSQL الحقيقي (PGlite) يرفض الإدخال الخام بـ «unsupported Unicode escape sequence».
 *  ③ الاستخراج: TXT/Markdown وPDF (محلي وعبر Gemini) لا يخرج منها محرف مرفوض.
 *  ④ مسار الرفع كاملاً (استخراج ⇒ تحليل ⇒ commitIngest ⇒ حفظ) بنصوص ملوّثة في كل حقل ينجح على PostgreSQL ويُخزَّن نظيفاً.
 *  ⑤ شبكة الأمان في طبقة الكتابة (pgStore) تحمي أي سجل ملوّث يصلها مباشرة، بما في ذلك الأرشيف والمعرّفات.
 * التشغيل: npm run verify:sanitize
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-sanitize-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "5e1b7d3a9c2f4e6a8b0d1c3e5f7a9b2d4c6e8f0a1b3d5c7e9f2a4b6c8d0e1f3a";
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

const NUL = "\u0000";
const HIGH = "\ud83d";
const LOW = "\ude00";
const BAD = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|\\u0000/i;
const hasBad = (value: unknown): boolean => BAD.test(JSON.stringify(value));

/** PDF صغير صالح بصفحة واحدة؛ lines فارغة ⇒ بلا نص (يحاكي ملفاً ممسوحاً). */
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

async function rejects(task: Promise<unknown>): Promise<string | null> {
  try {
    await task;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function main(): Promise<void> {
  const { sanitizePostgresText, sanitizePostgresValue, stringifyForPostgres } = await import("../src/lib/postgresText");
  const documents = await import("../src/lib/documents");
  const storage = await import("../src/lib/db/storage");
  const ingest = await import("../src/lib/ingest");
  const engine = await import("../src/lib/aiEngine");
  const { createPgliteClient } = await import("./pglite-client");

  section("① sanitizePostgresText");
  check("يزيل المحرف الصفري", sanitizePostgresText(`نص${NUL}عربي`) === "نصعربي");
  check("يزيل عدة محارف صفرية متتالية ومتفرقة", sanitizePostgresText(`${NUL}${NUL}a${NUL}b${NUL}`) === "ab");
  check("يزيل نصف الزوج العالي المنفرد (U+D800…U+DBFF)", sanitizePostgresText(`a${HIGH}b`) === "ab");
  check("يزيل نصف الزوج المنخفض المنفرد (U+DC00…U+DFFF)", sanitizePostgresText(`a${LOW}b`) === "ab");
  check("يزيل نصف الزوج في أول النص وآخره", sanitizePostgresText(`${LOW}x${HIGH}`) === "x");
  check("يزيل التسلسل النصي الحرفي \\u0000", sanitizePostgresText("قبل\\u0000بعد") === "قبلبعد");
  check("يزيل التسلسل النصي بأي حالة أحرف وبشرطات مكررة", sanitizePostgresText("a\\U0000b\\\\u0000c") === "abc");
  check("الرمز التعبيري الصحيح (زوج كامل) يبقى", sanitizePostgresText(`سلام ${HIGH}${LOW} عالم`) === `سلام ${HIGH}${LOW} عالم`);
  check("زوج صحيح بجانب نصف منفرد: يبقى الزوج ويسقط المنفرد", sanitizePostgresText(`${HIGH}${LOW}${LOW}`) === `${HIGH}${LOW}`);
  check("نصف عالٍ ثم صفر ثم نصف منخفض ⇒ لا يبقى شيء ملوّث", !hasBad(sanitizePostgresText(`${HIGH}${NUL}${LOW}`)));
  const clean = "محاضرة 1: Data Structures — هياكل البيانات ✓ 😀";
  check("النص النظيف يُعاد كما هو (المرجع نفسه)", sanitizePostgresText(clean) === clean);
  check("العربية بالتشكيل والأرقام الهندية لا تتغير", sanitizePostgresText("الْحَمْدُ ١٢٣٤٥") === "الْحَمْدُ ١٢٣٤٥");
  check("نص فارغ", sanitizePostgresText("") === "");

  const dirty = { title: `عنوان${NUL}`, nested: { [`key${NUL}`]: [`a${HIGH}`, 1, null, true, { deep: `x\\u0000y` }] }, n: 5 };
  const cleaned = sanitizePostgresValue(dirty);
  check("sanitizePostgresValue ينظّف القيم والمفاتيح والمصفوفات المتداخلة", !hasBad(cleaned) && cleaned.title === "عنوان" && (cleaned.nested as Record<string, unknown>)["key"] !== undefined, cleaned);
  check("الأصل لا يُعدَّل", dirty.title === `عنوان${NUL}`);
  const cleanObject = { a: ["x", { b: "y" }], c: 1 };
  check("الكائن النظيف يعاد بالمرجع نفسه", sanitizePostgresValue(cleanObject) === cleanObject);
  const cyclic: Record<string, unknown> = { name: `a${NUL}` };
  cyclic.self = cyclic;
  check("الدوران في الكائن لا يسبب تكراراً لا نهائياً", (() => { try { return sanitizePostgresValue(cyclic).name === "a"; } catch { return false; } })());

  const json = stringifyForPostgres({ t: `س${NUL}ص`, u: `a${HIGH}`, v: "ok", [`k${NUL}`]: 1 });
  check("stringifyForPostgres: لا \\u0000 ولا نصف زوج في الناتج", !BAD.test(json) && JSON.parse(json).t === "سص" && JSON.parse(json).v === "ok", json);
  check("stringifyForPostgres: المسار السريع يطابق JSON.stringify للنص النظيف", stringifyForPostgres({ a: "مرحبا", b: [1, 2] }) === JSON.stringify({ a: "مرحبا", b: [1, 2] }));

  section("② السبب الجذري على PostgreSQL حقيقي (PGlite)");
  const probeClient = await createPgliteClient();
  await probeClient.raw.exec("CREATE TABLE probe (id text, data jsonb)");
  const insert = (jsonText: string): Promise<unknown> => probeClient.raw.query("INSERT INTO probe SELECT i, d::jsonb FROM unnest($1::text[], $2::text[]) AS x(i,d)", [["1"], [jsonText]]);
  const rawNul = await rejects(insert(JSON.stringify({ text: `نص${NUL}عربي` })));
  check("الإدخال الخام لـ \\u0000 يفشل بنفس خطأ Neon", rawNul !== null && /unsupported Unicode escape sequence/.test(rawNul), rawNul);
  const rawLone = await rejects(insert(JSON.stringify({ text: `a${HIGH}b` })));
  check("الإدخال الخام لنصف زوج منفرد يفشل أيضاً", rawLone !== null, rawLone);
  check("المنظَّف بـ stringifyForPostgres يُدخَل بنجاح", (await rejects(insert(stringifyForPostgres({ text: `نص${NUL}عربي${HIGH}\\u0000` })))) === null);
  const stored = await probeClient.raw.query<{ data: { text: string } }>("SELECT data FROM probe");
  check("القيمة المخزَّنة نظيفة وعربيتها سليمة", stored.rows[0]?.data.text === "نصعربي", stored.rows);
  await probeClient.end();

  section("③ الاستخراج: لا محرف مرفوض من أي صيغة");
  /* ملاحظة: TextEncoder يحوّل أنصاف الأزواج المنفردة إلى U+FFFD الصالح؛ لذلك تُختبر هنا النصوص بصيغة نص JS (Gemini) لا بايتات. */
  const dirtyText = [
    `# عنوان المحاضرة${NUL}: الهياكل`,
    "",
    `الشجرة الثنائية هي بنية بيانات هرمية${NUL} لكل عقدة فيها ابنان على الأكثر${LOW}، وتُستعمل في البحث السريع والفرز وبناء الفهارس.`,
    "",
    `Binary trees${NUL} store hierarchical data${HIGH}. Each node has at most two children, enabling O(log n) search on balanced trees.\\u0000`,
    "",
    `ترتيب الزيارة الأوسط (inorder) يعيد العناصر مرتبة تصاعدياً عندما تكون الشجرة شجرة بحث ثنائية صحيحة.${NUL}${NUL}`,
  ].join("\n");
  const txt = await documents.extractDocument("lecture.md", new TextEncoder().encode(dirtyText));
  check("Markdown: الصفحات والعنوان والتحذيرات نظيفة", !hasBad(txt.pages) && !hasBad(txt.detectedTitle) && !hasBad(txt.warnings), txt.detectedTitle);
  check("Markdown: العنوان المُستنتج سليم بعد التنظيف", txt.detectedTitle === "عنوان المحاضرة: الهياكل", txt.detectedTitle);
  check("Markdown: المحتوى الصحيح محفوظ", txt.pages.map((page) => page.text).join("\n").includes("Binary trees store hierarchical data"));

  const rawBytes = new Uint8Array([...new TextEncoder().encode("الشجرة الثنائية بنية بيانات هرمية تُستعمل في البحث. "), 0, 0, ...new TextEncoder().encode("Binary search trees keep elements ordered for fast lookup. "), 0, ...new TextEncoder().encode("تكرار الجملة لضمان الطول الكافي للتحليل والفهرسة في المنصة التعليمية.")]);
  const rawTxt = await documents.extractDocument("binary.txt", rawBytes);
  check("TXT يحوي بايتات صفرية خام: الناتج نظيف", !hasBad(rawTxt.pages), rawTxt.pages.map((page) => page.text.length));

  const pdfWithNul = await documents.extractDocument("with-nul.pdf", makePdf([`Binary trees${"\\000"} are hierarchical data structures used for fast search and sorting operations.`, "Each node has at most two children and the tree keeps its elements ordered for lookup."]));
  check("PDF محلي فيه \\000 في النص: الناتج نظيف", !hasBad(pdfWithNul.pages) && pdfWithNul.pages.map((page) => page.text).join(" ").includes("hierarchical"), pdfWithNul.pages);

  const viaGemini = await documents.extractDocument("scanned.pdf", makePdf([]), "application/pdf", {
    pdfFallback: async () => ({
      model: "mock-gemini",
      truncated: false,
      pages: [
        { page: 1, text: `الشجرة الثنائية${NUL} بنية بيانات هرمية${HIGH} تُستعمل في البحث والفرز السريع وبناء الفهارس في قواعد البيانات.\\u0000` },
        { page: 2, text: `Binary trees${NUL} keep their elements ordered${LOW} so lookups take logarithmic time on balanced trees.` },
      ],
    }),
  });
  check("PDF ممسوح عبر Gemini بنص ملوّث: الناتج نظيف", !hasBad(viaGemini.pages) && !hasBad(viaGemini.warnings) && viaGemini.pages.length === 2, viaGemini.pages);

  section("④ مسار الرفع كاملاً على PostgreSQL: استخراج ⇒ تحليل ⇒ commitIngest ⇒ حفظ");
  const client = await createPgliteClient();
  await storage.useSqlClientForTests(client);
  const db0 = await storage.getDatabase();
  const course = db0.courses[0]!;
  const before = { lectures: db0.lectures.length, chunks: db0.chunks.length, concepts: db0.concepts.length, questions: db0.questions.length };

  const info = { fileName: `dirty${NUL}-lecture.md`, sizeBytes: dirtyText.length, title: `عنوان مخصص${NUL}${HIGH}`, chapter: `الفصل الأول${LOW}` };
  const snapshot = await storage.getDatabase();
  const plan = ingest.planIngest(snapshot, course.id, { ...info, fileName: sanitizePostgresText(info.fileName), title: sanitizePostgresText(info.title), chapter: sanitizePostgresText(info.chapter) }, txt.detectedTitle);
  const result = await engine.extractConceptsHybrid({
    courseId: plan.courseId,
    courseName: plan.courseName,
    lectureId: plan.lectureId,
    chapter: plan.chapter,
    pages: ingest.cumulativePages(plan, txt),
    clos: plan.clos,
    existingConcepts: plan.existingConcepts,
    conceptIdPrefix: plan.conceptIdPrefix,
  });
  check("التحليل المحلي أنتج مفاهيم ومقاطع", result.concepts.length > 0 && result.chunks.length > 0, { concepts: result.concepts.length, chunks: result.chunks.length });

  /* ملوّثات متعمّدة في مخرجات التحليل نفسها (كما قد يفعل مزوّد الذكاء الاصطناعي). */
  const contaminated = structuredClone(result);
  contaminated.warnings.push(`تحذير${NUL}`);
  contaminated.concepts[0]!.title = `${contaminated.concepts[0]!.title}${NUL}${HIGH}`;
  contaminated.concepts[0]!.studentQuestion = `ما هي الشجرة الثنائية؟${LOW}`;
  contaminated.concepts[0]!.keyPoints[0] = { ...contaminated.concepts[0]!.keyPoints[0]!, text: `نقطة رئيسية${NUL} مهمة\\u0000` };
  contaminated.chunks[0]!.text = `${contaminated.chunks[0]!.text}${NUL}${HIGH}`;
  contaminated.chunks[0]!.keywords = [...contaminated.chunks[0]!.keywords, `كلمة${NUL}`];

  const rawFailure = await rejects(client.raw.query("INSERT INTO edumaster_records (collection, id, data) VALUES ('probe', 'x', $1::jsonb)", [JSON.stringify(contaminated.concepts[0])]));
  check("بيانات التحليل الملوّثة تفشل لو كُتبت خاماً (إثبات أن الحالة حقيقية)", rawFailure !== null && /unsupported Unicode escape sequence|invalid input syntax/.test(rawFailure), rawFailure);

  let summary: Awaited<ReturnType<typeof ingest.commitIngest>> | null = null;
  const failure = await rejects(
    storage.updateDatabase((draft) => {
      summary = ingest.commitIngest(draft, plan, txt, { fileName: `dirty${NUL}-lecture.md`, sizeBytes: dirtyText.length, title: plan.title, chapter: plan.chapter }, contaminated, new Date());
    }),
  );
  check("commitIngest + الحفظ على PostgreSQL ينجحان بلا خطأ", failure === null, failure);
  const done = summary as Awaited<ReturnType<typeof ingest.commitIngest>> | null;
  check("المحاضرة وسجلاتها أُضيفت", !!done && done.chunkCount === result.chunks.length && done.conceptCount === result.concepts.length && done.questionCount > 0, done && { chunks: done.chunkCount, concepts: done.conceptCount, questions: done.questionCount });
  check("سجلات commitIngest المُضافة نظيفة قبل الكتابة", !!done && !hasBad(done.lecture) && !hasBad(done.warnings));

  const db1 = await storage.getDatabase();
  const lecture = db1.lectures.find((item) => item.id === plan.lectureId);
  check("العدّادات زادت: محاضرة ومقاطع ومفاهيم وأسئلة", db1.lectures.length === before.lectures + 1 && db1.chunks.length === before.chunks + result.chunks.length && db1.concepts.length === before.concepts + result.concepts.length && db1.questions.length > before.questions);
  check("اسم الملف في سجل المحاضرة نظيف", !!lecture && lecture.fileName === "dirty-lecture.md", lecture?.fileName);
  const rows = await client.raw.query<{ collection: string; data: unknown }>("SELECT collection, data FROM edumaster_records WHERE collection IN ('lectures','chunks','concepts','questions')");
  check("لا محرف مرفوض في أي صف مخزَّن من المجموعات الأربع", rows.rows.length > 0 && rows.rows.every((row) => !hasBad(row.data)));
  const concept = db1.concepts.find((item) => item.id === contaminated.concepts[0]!.id);
  check("المفهوم الملوّث حُفظ بعنوان نظيف وبقي محتواه", !!concept && concept.title === result.concepts[0]!.title && concept.studentQuestion === "ما هي الشجرة الثنائية؟", concept?.title);
  const reread = new (await import("../src/lib/db/pgStore")).PgStore(client);
  const reloaded = await reread.load();
  check("إعادة التحميل من القاعدة تعمل وتعيد المحاضرة", !!reloaded && reloaded.lectures.some((item) => item.id === plan.lectureId));

  section("⑤ شبكة الأمان في طبقة الكتابة (pgStore)");
  const direct = await rejects(
    storage.updateDatabase((draft) => {
      draft.polls.push({ id: `poll${NUL}-dirty`, question: `سؤال${NUL}${HIGH}`, options: [`خيار${LOW}`, `\\u0000`], [`extra${NUL}`]: "x" } as never);
    }),
  );
  check("سجل ملوّث يصل pgStore مباشرة ينجح حفظه", direct === null, direct);
  const poll = await client.raw.query<{ id: string; data: { question: string; options: string[] } }>("SELECT id, data FROM edumaster_records WHERE collection='polls'");
  check("المعرّف والمحتوى المخزَّنان نظيفان", poll.rows.length === 1 && poll.rows[0]!.id === "poll-dirty" && poll.rows[0]!.data.question === "سؤال" && poll.rows[0]!.data.options.every((option) => !hasBad(option)), poll.rows);
  const again = await rejects(storage.updateDatabase((draft) => {
    draft.polls = draft.polls.filter((item) => !item.id.includes("dirty"));
  }));
  check("حذف السجل الملوّث (المعرّف بعد التنظيف) يعمل", again === null && (await client.raw.query("SELECT 1 FROM edumaster_records WHERE collection='polls'")).rows.length === 0, again);
  const store = storage.currentPgStore()!;
  const archiveFailure = await rejects(store.archive("sanitize-test", { text: `أرشيف${NUL}${HIGH}`, list: [`\\u0000`] }));
  const archived = await client.raw.query<{ data: { text: string } }>("SELECT data FROM edumaster_archive WHERE kind='sanitize-test'");
  check("الأرشيف (JSONB) ينظَّف أيضاً", archiveFailure === null && archived.rows[0]?.data.text === "أرشيف", archiveFailure ?? archived.rows);

  const integrity = await import("../src/lib/integrity");
  check("سلامة القاعدة بعد كل ذلك: 0 أخطاء", integrity.validateDatabase(await storage.getDatabase()).errors === 0);
  await client.end();

  console.log(`\nالنتيجة: ${passed} نجح · ${failed} فشل`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
