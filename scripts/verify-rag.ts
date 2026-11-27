/**
 * فحص المرحلة 4: بنية Gemini أولاً، محلّل الأسماء، المخرجات المنظَّمة، RAG الواعي بالصفحات،
 * المصفوفة الرباعية، وقاعدة «المتطلب الضعيف أولاً» في جلسات مرشد.
 * يعمل بالكامل دون شبكة: يشغّل خادم Gemini تجريبياً محلياً.
 * التشغيل: npm run verify:rag
 */

import { createSeedDatabase } from "../src/data/seedData";
import { startMockGemini } from "./mock-gemini";

const KEY = "AIzaSyMockKey-1234567890";
let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = ""): void {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? `  — ${detail}` : ""}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

async function main(): Promise<void> {
  const mock = await startMockGemini(0, { unavailableModels: ["gemini-3.8-flash"] });
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.AI_PROVIDER;
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_FAST_MODEL;
  process.env.GEMINI_BASE_URL = mock.url;
  process.env.GEMINI_API_KEY = KEY;

  const models = await import("../src/lib/aiModels");
  const engine = await import("../src/lib/aiEngine");
  const rag = await import("../src/lib/ragEngine");
  const ragEval = await import("../src/lib/ragEvaluate");
  const scope = await import("../src/lib/aiScope");
  const scopeLib = await import("../src/lib/scope");
  const nour = await import("../src/lib/nour");
  const nourAi = await import("../src/lib/nourAi");
  const schema = await import("../src/lib/aiSchema");

  /* ───── 1) المزوّد الافتراضي ───── */
  section("1) Gemini هو المزوّد الافتراضي");
  check("ترتيب المزوّدين: gemini أولاً", engine.AI_PROVIDERS[0] === "gemini");
  const onlyOpenAi = engine.resolveAiConfig(null, { OPENAI_API_KEY: "sk-test-1234567890", GEMINI_API_KEY: "AIzaSyKey-1234567890" } as unknown as NodeJS.ProcessEnv);
  check("مع مفتاحين بلا AI_PROVIDER يُختار gemini", onlyOpenAi.config?.provider === "gemini");
  const envPrefersOpenAi = engine.resolveAiConfig(null, { AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-1234567890", GEMINI_API_KEY: "AIzaSyKey-1234567890" } as unknown as NodeJS.ProcessEnv);
  check("AI_PROVIDER=openai يُحترم", envPrefersOpenAi.config?.provider === "openai");
  const defaults = engine.resolveAiConfig(null, { GEMINI_API_KEY: "AIzaSyKey-1234567890" } as unknown as NodeJS.ProcessEnv).config;
  check("الافتراضيان المستقران: العميق gemini-3.8-flash والسريع gemini-3.5-flash-lite", defaults?.model === "gemini-3.8-flash" && defaults?.fastModel === "gemini-3.5-flash-lite", `${defaults?.model}/${defaults?.fastModel}`);
  const none = engine.resolveAiConfig(null, {} as unknown as NodeJS.ProcessEnv);
  check("بلا مفتاح: المحرك المحلي", none.config === null);

  /* ───── 2) محلّل الأسماء ───── */
  section("2) Model Alias Resolver");
  const p25 = models.planGeminiModel("gemini-3.8-flash", "deep");
  check("gemini-3.8-flash اسم صالح يُجرَّب أولاً بلا توجيه", !p25.redirected && p25.candidates[0] === "gemini-3.8-flash", p25.candidates.join(","));
  check("سلسلة الرجوع العميقة: 3.8 ثم 3.7 ثم 3.6 ثم 3.5 ثم 2.5-flash (الاحتياطي المحفوظ)", p25.candidates.join(",") === "gemini-3.8-flash,gemini-3.7-flash,gemini-3.6-flash,gemini-3.5-flash,gemini-2.5-flash", p25.candidates.join(","));
  const pLite = models.planGeminiModel("gemini-3.5-flash-lite", "fast");
  check("سلسلة الرجوع السريعة تنتهي بـ 2.5-flash-lite ثم 2.5-flash", pLite.candidates.join(",") === "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash-lite,gemini-2.5-flash", pLite.candidates.join(","));
  const p25flash = models.planGeminiModel("gemini-2.5-flash", "deep");
  check("gemini-2.5-flash يبقى اسماً صالحاً يُجرَّب كما هو ثم السلسلة", !p25flash.redirected && p25flash.candidates[0] === "gemini-2.5-flash" && p25flash.candidates[1] === "gemini-3.8-flash", p25flash.candidates.join(","));
  check("gemini-3.5-flash-lite افتراضي سريع بلا توجيه", !pLite.redirected && pLite.candidates[0] === "gemini-3.5-flash-lite", pLite.candidates.join(","));
  const pEmpty = models.planGeminiModel("", "deep");
  check("الاسم الفارغ يعود للافتراضي المستقر", pEmpty.candidates[0] === "gemini-3.8-flash");
  const pPro = models.planGeminiModel("gemini-2.5-pro", "deep");
  check("gemini-2.5-pro مخصص يُجرَّب كما هو ثم السلسلة", !pPro.redirected && pPro.candidates[0] === "gemini-2.5-pro" && pPro.candidates[1] === "gemini-3.8-flash", pPro.candidates.join(","));
  check("gemini-pro و-latest و1.5 و2.0 تُعدّ أسماء متقاعدة/عامة", models.isLegacyGeminiAlias("gemini-pro") && models.isLegacyGeminiAlias("gemini-flash-latest") && models.isLegacyGeminiAlias("models/gemini-1.5-pro") && models.isLegacyGeminiAlias("gemini-2.0-flash"));
  check("gemini-2.5-* ليست أسماء متقاعدة", !models.isLegacyGeminiAlias("gemini-2.5-flash") && !models.isLegacyGeminiAlias("gemini-2.5-flash-lite") && !models.isLegacyGeminiAlias("gemini-2.5-pro"));
  const pOld = models.planGeminiModel("gemini-1.5-flash", "deep");
  check("gemini-1.5-flash يُوجَّه للسلسلة ويبقى آخر محاولة", pOld.redirected && pOld.candidates[0] === "gemini-3.8-flash" && pOld.candidates[pOld.candidates.length - 1] === "gemini-1.5-flash", pOld.candidates.join(","));
  const pOldLite = models.planGeminiModel("gemini-1.5-flash-8b-lite", "deep");
  check("اسم lite متقاعد يُوجَّه للسلسلة السريعة", pOldLite.redirected && pOldLite.candidates[0] === "gemini-3.5-flash-lite", pOldLite.candidates.join(","));
  const pCustom = models.planGeminiModel("gemini-3.6-flash", "deep");
  check("اسم مخصص حديث يُجرَّب كما هو أولاً", !pCustom.redirected && pCustom.candidates[0] === "gemini-3.6-flash");
  check("اسم العرض", models.prettyModelName("gemini-3.8-flash") === "Gemini 3.8 Flash" && models.prettyModelName("gemini-3.5-flash-lite") === "Gemini 3.5 Flash Lite");

  /* ───── 3) الاستدعاء: systemInstruction + Structured Outputs + الحرارة + الرجوع ───── */
  section("3) استدعاء Gemini (v1beta) والرجوع عند 404");
  const config = engine.resolveAiConfig(null).config;
  if (!config) throw new Error("لم يُحلّ إعداد Gemini");
  const evalCall = await engine.callRole(config, "evaluator", "- [k1] نقطة\nقيّم شرح الطالب", schema.EVALUATION_SCHEMA);
  check("النموذج gemini-3.8-flash أعاد 404 (متقاعد) فانتقل للتالي", evalCall.model === "gemini-3.7-flash" && evalCall.fellBackFrom === "gemini-3.8-flash", `${evalCall.model} <- ${evalCall.fellBackFrom}`);
  const first404 = mock.log.filter((entry) => entry.kind === "generate" && entry.model === "gemini-3.8-flash" && entry.status === 404).length;
  check("جُرّب الافتراضي 3.8 مرة واحدة فقط ثم نجح 3.7", first404 === 1 && mock.log.some((entry) => entry.model === "gemini-3.7-flash" && entry.status === 200));
  await engine.callRole(config, "evaluator", "- [k1] نقطة\nقيّم شرح الطالب", schema.EVALUATION_SCHEMA);
  const total404 = mock.log.filter((entry) => entry.model === "gemini-3.8-flash").length;
  check("النموذج العامل محفوظ فلا تتكرر محاولات 404", total404 === 1, `محاولات 3.8 = ${total404}`);
  const last = mock.log.filter((entry) => entry.kind === "generate" && entry.status === 200 && entry.role === "evaluator").pop();
  check("systemInstruction مرسَل", last?.hasSystemInstruction === true);
  check("responseMimeType = application/json", last?.mimeType === "application/json");
  check("responseSchema مرسَل بأنواع كبيرة (OBJECT/STRING…)", last?.schemaType === "OBJECT" && last?.schemaHasUppercaseTypes === true);
  check("حرارة المقيّم 0.2", last?.temperature === 0.2, String(last?.temperature));
  check("المفتاح عبر ترويسة x-goog-api-key", last?.apiKeyHeader === true);
  await engine.callRole(config, "nour", "اسأل", schema.NOUR_REPLY_SCHEMA);
  const nourEntry = mock.log.filter((entry) => entry.role === "nour" && entry.status === 200).pop();
  check("حرارة مرشد 0.6", nourEntry?.temperature === 0.6, String(nourEntry?.temperature));
  await engine.callRole(config, "extractor", "استخرج", schema.EXTRACTION_SCHEMA);
  const fastEntry = mock.log.filter((entry) => entry.role === "extractor" && entry.status === 200).pop();
  check("الاستخراج يستخدم النموذج السريع gemini-3.5-flash-lite", fastEntry?.model === "gemini-3.5-flash-lite", fastEntry?.model);
  await engine.callRole(config, "questioner", "أنواع الأسئلة المطلوبة", schema.QUESTIONS_SCHEMA);
  const qEntry = mock.log.filter((entry) => entry.role === "questioner" && entry.status === 200).pop();
  check("توليد الأسئلة يستخدم النموذج العميق (بعد الرجوع)", qEntry?.model === "gemini-3.7-flash", qEntry?.model);

  const retiredConfig = { ...config, model: "gemini-1.5-pro", fastModel: "gemini-flash-lite-latest" };
  const retiredCall = await engine.callRole(retiredConfig, "hinter", "تلميح", schema.PING_SCHEMA);
  check("اسم متقاعد/عام للسريع يُوجَّه فلا يصل 404 للمستخدم", retiredCall.text.includes("ok") && retiredCall.model === "gemini-3.5-flash-lite", retiredCall.model);
  check("الاسم المتقاعد لم يُرسَل للمزوّد أصلاً", !mock.log.some((entry) => entry.model === "gemini-flash-lite-latest" || entry.model === "gemini-1.5-pro"));

  const healthy = await startMockGemini(0, { unavailableModels: [] });
  const healthyConfig = { ...config, baseUrl: healthy.url };
  const direct = await engine.callRole(healthyConfig, "evaluator", "- [k1] نقطة", schema.EVALUATION_SCHEMA);
  check("مفتاح حقيقي: الافتراضي gemini-3.8-flash يتصل مباشرة دون 404", direct.model === "gemini-3.8-flash" && direct.fellBackFrom === null, `${direct.model} <- ${direct.fellBackFrom}`);
  const directFast = await engine.callRole(healthyConfig, "extractor", "استخرج", schema.EXTRACTION_SCHEMA);
  check("السريع gemini-3.5-flash-lite يتصل مباشرة", directFast.model === "gemini-3.5-flash-lite" && directFast.fellBackFrom === null, directFast.model);
  check("صفر طلبات 404 على الخادم السليم", healthy.log.every((entry) => entry.status === 200), healthy.log.map((entry) => `${entry.model}:${entry.status}`).join(" "));
  const proConfig = { ...healthyConfig, model: "gemini-2.5-pro" };
  const proCall = await engine.callRole(proConfig, "evaluator", "- [k1] نقطة", schema.EVALUATION_SCHEMA);
  check("حقل النموذج المخصص gemini-2.5-pro يُحترم", proCall.model === "gemini-2.5-pro" && proCall.fellBackFrom === null, proCall.model);
  const healthyPing = await engine.pingModel(healthyConfig);
  check("ping على خادم سليم: عميق 3.8-flash وسريع 3.5-flash-lite بلا رجوع", healthyPing.model === "gemini-3.8-flash" && healthyPing.fellBackFrom === null && healthyPing.fastModel === "gemini-3.5-flash-lite", `${healthyPing.model}/${healthyPing.fastModel}`);
  await healthy.close();

  const rejecting = await startMockGemini(0, { unavailableModels: [], rejectSchemaModels: ["gemini-3.8-flash"] });
  const rejectConfig = { ...config, baseUrl: rejecting.url };
  const retried = await engine.callRole(rejectConfig, "evaluator", "- [k1] نقطة", schema.EVALUATION_SCHEMA);
  check("رفض responseSchema ⇒ إعادة المحاولة بلا مخطط", retried.structured === false && retried.model === "gemini-3.8-flash");
  await rejecting.close();

  const ping = await engine.pingModel(config);
  check("اختبار الاتصال يعيد زمناً بالمللي ثانية ونموذجاً سريعاً", ping.latencyMs >= 0 && ping.fastModel === "gemini-3.5-flash-lite" && ping.fastLatencyMs !== null);
  check("اختبار الاتصال يفحص النموذج العميق (لا السريع) ويبلّغ عن الرجوع", ping.model === "gemini-3.7-flash" && ping.fellBackFrom === "gemini-3.8-flash", `${ping.model} ← ${ping.fellBackFrom}`);
  const embedPing = await rag.pingEmbeddings(null);
  check("اختبار التضمين", embedPing?.ok === true && embedPing.model === "gemini-embedding-001" && embedPing.latencyMs !== null);

  /* ───── 4) RAG: النطاق والاسترجاع ───── */
  section("4) RAG واعٍ بالصفحات داخل النطاق المعتمد");
  const db = createSeedDatabase(new Date());
  const inScope = db.concepts.filter((concept) => scope.conceptInScope(db, concept));
  const outScope = db.concepts.filter((concept) => !scope.conceptInScope(db, concept));
  check("بيانات الانطلاق فيها مفاهيم داخل وخارج النطاق", inScope.length > 0 && outScope.length > 0, `${inScope.length}/${outScope.length}`);

  const blocked = await rag.retrieve(db, { query: "أي شيء", conceptId: outScope[0]?.id ?? "" });
  check("مفهوم خارج النطاق ⇒ out_of_scope بلا نتائج", blocked.ok === false && blocked.reason === "out_of_scope" && blocked.hits.length === 0);

  const courseId = inScope[0]?.courseId ?? "";
  const wide = await rag.retrieve(db, { query: "مصفوفة قائمة عقدة مؤشر الذاكرة", courseId, topK: 12, minRelevance: 0 });
  const allApproved = wide.hits.every((hit) => scopeLib.isPageApproved(db.lectures, courseId, hit.pageNumber));
  check("كل مقتطف من صفحة معتمدة فقط (استعلام على مستوى المساق)", wide.hits.length > 0 && allApproved);
  const chunkById = new Map(db.chunks.map((chunk) => [chunk.id, chunk]));
  check("المقتطفات حرفية من نص المقطع الأصلي", wide.hits.every((hit) => (chunkById.get(hit.chunkId)?.text ?? "").replace(/\s+/g, " ").includes(hit.snippet.replace(/…$/, "").slice(0, 40))));

  const restricted = createSeedDatabase(new Date());
  for (const lecture of restricted.lectures) if (lecture.courseId === courseId) lecture.approvedPageRange = { from: lecture.startPage, to: lecture.startPage };
  rag.clearRagCaches();
  const narrow = await rag.retrieve(restricted, { query: "مصفوفة قائمة عقدة مؤشر الذاكرة", courseId, topK: 12, minRelevance: 0 });
  check("تضييق النطاق يمنع الصفحات المستبعدة", narrow.hits.every((hit) => scopeLib.isPageApproved(restricted.lectures, courseId, hit.pageNumber)));

  const target = db.concepts.find((concept) => concept.id === "ds-queue") ?? inScope[0];
  if (!target) throw new Error("لا مفهوم للاختبار");
  const anchor = rag.conceptAnchor(db, target);
  rag.clearRagCaches();
  const mockEmbedBefore = mock.log.filter((entry) => entry.kind === "embed").length;
  const hybrid = await rag.retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: target.id });
  const embedCalls = mock.log.filter((entry) => entry.kind === "embed").length - mockEmbedBefore;
  check("الوضع هجين (BM25 + تضمين)", hybrid.rag.mode === "hybrid" && hybrid.rag.embeddingModel === "gemini-embedding-001", hybrid.rag.mode);
  check("شارة المحرك: Gemini 3.7 Flash + Embeddings (النموذج الفعلي بعد الرجوع)", hybrid.rag.label === "Gemini 3.7 Flash + Embeddings", hybrid.rag.label);
  check("تضمين المقاطع RETRIEVAL_DOCUMENT والاستعلام RETRIEVAL_QUERY", mock.log.some((entry) => entry.kind === "embed" && entry.taskType === "RETRIEVAL_DOCUMENT") && mock.log.some((entry) => entry.kind === "embed" && entry.taskType === "RETRIEVAL_QUERY"));
  check("طلبات التضمين دفعات (≤100)", mock.log.filter((entry) => entry.kind === "embed").every((entry) => entry.batchSize <= 100));
  check("استشهادات حقيقية: صفحة + فقرة + مقتطف + نسبة", hybrid.citations.length > 0 && hybrid.citations.every((citation) => citation.pageNumber > 0 && citation.paragraph > 0 && citation.snippet.length > 10 && citation.relevanceScore > 0 && citation.relevanceScore <= 1));
  const again = await rag.retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: target.id });
  const embedCallsAfter = mock.log.filter((entry) => entry.kind === "embed").length - mockEmbedBefore;
  check("كاش التضمين: الاستعلام المكرر بلا طلبات تضمين جديدة", embedCallsAfter === embedCalls && again.rag.mode === "hybrid", `${embedCalls} -> ${embedCallsAfter}`);

  rag.clearRagCaches();
  const offlineKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const lexical = await rag.retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: target.id });
  check("بلا مفتاح: Local Semantic RAG (BM25 + توسيع المتطلبات)", lexical.rag.mode === "lexical" && lexical.rag.label === "Local Semantic RAG" && lexical.hits.length > 0);
  const prerequisite = db.concepts.find((concept) => concept.id === target.prerequisites[0]);
  const withExpansion = rag.retrieveLexical(db, { query: target.title, conceptId: target.id, topK: 12, minRelevance: 0.05 });
  const prerequisiteLecture = prerequisite?.lectureId;
  check("توسيع الاستعلام بالمتطلبات السابقة يجلب مقاطع المتطلب", prerequisiteLecture !== undefined && withExpansion.hits.some((hit) => hit.lectureId === prerequisiteLecture), withExpansion.hits.map((hit) => `${hit.lectureId}:${hit.pageNumber}`).join(" "));
  const nonsense = rag.retrieveLexical(db, { query: "الطقس جميل والسماء صافية والبحر هادئ", conceptId: target.id });
  check("استعلام خارج الموضوع لا يعيد مقاطع ذات صلة", nonsense.hits.length === 0, String(nonsense.hits.length));
  process.env.GEMINI_API_KEY = offlineKey;

  rag.clearRagCaches();
  const failing = await startMockGemini(0, { unavailableModels: [], failEmbeddings: true });
  const failOverride = { provider: "gemini", apiKey: KEY, model: null, fastModel: null };
  const savedBase = process.env.GEMINI_BASE_URL;
  process.env.GEMINI_BASE_URL = failing.url;
  const degraded = await rag.retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: target.id }, failOverride);
  check("فشل التضمين ⇒ رجوع صامت إلى BM25 مع تحذير", degraded.rag.mode === "lexical" && degraded.hits.length > 0 && degraded.warnings.length > 0);
  const breakerCalls = failing.log.filter((entry) => entry.kind === "embed").length;
  await rag.retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: target.id }, failOverride);
  check("قاطع الدارة يمنع إعادة الاتصال فوراً", failing.log.filter((entry) => entry.kind === "embed").length === breakerCalls);
  process.env.GEMINI_BASE_URL = savedBase;
  await failing.close();
  rag.clearRagCaches();

  /* ───── 5) المصفوفة الرباعية ───── */
  section("5) التقييم الدلالي بالمصفوفة الرباعية");
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  let fullOk = 0;
  let vagueOk = 0;
  let offOk = 0;
  const worst: string[] = [];
  for (const concept of inScope) {
    const prereq = concept.prerequisites.map((id) => db.concepts.find((item) => item.id === id)?.title).filter(Boolean)[0];
    const full = `${concept.keyPoints.map((point) => point.text).join(" ")} ${prereq ? `وهذا يعتمد على ${prereq} ويحتاج إليه.` : ""} مثال: لو كان لدينا 5 عناصر فإن الوصول يتم مباشرة بالفهرس. وذلك لأن العناصر مخزنة بشكل متجاور، لذلك يكون الزمن ثابتاً.`;
    const vague = "هو شيء مهم في البرمجة وأظنه مفيد جداً في الحاسوب";
    const off = "الطقس جميل اليوم وسأذهب إلى السوق لشراء الخضار والفواكه الطازجة مع العائلة";
    const fullEval = await ragEval.evaluateWithRag(db, { concept, studentTexts: [full], kind: "conceptual" });
    const vagueEval = await ragEval.evaluateWithRag(db, { concept, studentTexts: [vague], kind: "conceptual" });
    const offEval = await ragEval.evaluateWithRag(db, { concept, studentTexts: [off], kind: "conceptual" });
    if (fullEval.score >= 80) fullOk += 1;
    else worst.push(`${concept.id}:${fullEval.score}`);
    if (vagueEval.score < 30) vagueOk += 1;
    if (offEval.score < 15) offOk += 1;
  }
  check(`إجابة وافية (نقاط+مثال+تعليل) ≥ 80 في كل المفاهيم`, fullOk === inScope.length, `${fullOk}/${inScope.length} ${worst.join(" ")}`);
  check("إجابة غامضة < 30", vagueOk === inScope.length, `${vagueOk}/${inScope.length}`);
  check("إجابة خارج الموضوع < 15", offOk === inScope.length, `${offOk}/${inScope.length}`);

  const linkConcept = db.concepts.find((concept) => concept.id === "ds-queue");
  if (!linkConcept) throw new Error("ds-queue غير موجود");
  const pointsOnly = "الطابور بنية خطية تُضاف العناصر إليه من النهاية وتُحذف من البداية فيخرج أول عنصر دخل أولاً. مثال: 3 عناصر في صف انتظار. لأن الترتيب يهم.";
  const linkNo = await ragEval.evaluateWithRag(db, { concept: linkConcept, studentTexts: [pointsOnly], kind: "linking" });
  const linkYes = await ragEval.evaluateWithRag(db, { concept: linkConcept, studentTexts: [`${pointsOnly} وهذا يعتمد على المكدس ويحتاج إلى فهمه أولاً.`], kind: "linking" });
  check("سؤال الربط بلا ذكر المتطلب مسقوف (≤68)", linkNo.score <= 68, String(linkNo.score));
  check("ذكر المتطلب صراحة يرفع الدرجة وبُعد الربط", linkYes.score > linkNo.score && (linkYes.rubric?.prerequisiteLinking ?? 0) > (linkNo.rubric?.prerequisiteLinking ?? 0), `${linkNo.score} -> ${linkYes.score}`);
  const rubric = linkYes.rubric;
  check("أربعة معايير وأوزان مجموعها 1", !!rubric && Math.abs(rubric.weights.accuracy + rubric.weights.prerequisiteLinking + rubric.weights.application + rubric.weights.causal - 1) < 0.001);
  check("التقييم يعيد citations ووصف المحرك", (linkYes.citations?.length ?? 0) > 0 && linkYes.rag?.label === "Local Semantic RAG");
  const noPrereq = db.concepts.find((concept) => concept.id === "ds-array");
  if (noPrereq) {
    const e = await ragEval.evaluateWithRag(db, { concept: noPrereq, studentTexts: [noPrereq.keyPoints.map((point) => point.text).join(" ")], kind: "conceptual" });
    check("مفهوم بلا متطلب: معيار الربط null ووزنه 0", e.rubric?.prerequisiteLinking === null && e.rubric.weights.prerequisiteLinking === 0);
  }
  process.env.GEMINI_API_KEY = savedKey;

  /* ───── 6) مسار التقييم عبر Gemini (مخرجات منظَّمة) ───── */
  section("6) تقييم بالنموذج + المصفوفة (Gemini Live)");
  rag.clearRagCaches();
  const aiEval = await ragEval.evaluateWithRag(db, { concept: linkConcept, studentTexts: [`${pointsOnly} وهذا يعتمد على المكدس.`], kind: "linking" });
  check("المحرك ai والنموذج المُجيب مسجّل", aiEval.engine === "ai" && aiEval.provider === "gemini" && aiEval.model === "gemini-3.7-flash", `${aiEval.engine}/${aiEval.model}`);
  check("المصفوفة الرباعية مدموجة مع تقدير النموذج", aiEval.rubric !== undefined && aiEval.rubric.weights.prerequisiteLinking > 0);
  check("الدرجة محصورة بسقوف تربوية", aiEval.score >= 0 && aiEval.score <= 100);
  check("استشهادات + شارة هجينة", (aiEval.citations?.length ?? 0) > 0 && aiEval.rag?.mode === "hybrid", aiEval.rag?.label);

  /* ───── 7) مرشد: المتطلب الضعيف أولاً + الاستشهادات ───── */
  section("7) مرشد: فحص المتطلب الضعيف أولاً");
  const sim = createSeedDatabase(new Date());
  const studentId = "stu-sara";
  const queue = sim.concepts.find((concept) => concept.id === "ds-queue");
  if (!queue) throw new Error("ds-queue غير موجود في المحاكاة");
  sim.sessions = sim.sessions.filter((item) => !(item.studentId === studentId && item.conceptId === queue.id));
  sim.remedialPlans = sim.remedialPlans.filter((item) => !(item.studentId === studentId && item.conceptId === queue.id));
  const stackMastery = sim.mastery.find((item) => item.studentId === studentId && item.conceptId === "ds-stack");
  if (!stackMastery) throw new Error("سجل إتقان ds-stack غير موجود");
  stackMastery.lastScore = 41;
  stackMastery.status = "gap";

  const now = new Date();
  const started = nour.startSession(sim, studentId, queue.id, now);
  const opening = started.session.messages[0];
  check("رسالة مرشد الأولى تحمل استشهادات من الصفحات المعتمدة", (opening?.citations?.length ?? 0) > 0 && opening?.rag?.mode === "lexical");
  const turn1 = nour.prepareTurn(sim, studentId, started.session.id, "هو شيء مهم في البرمجة ولا أعرف تفاصيله");
  const ev1 = await ragEval.evaluateWithRag(sim, { concept: turn1.concept, studentTexts: turn1.studentTexts, kind: turn1.stage.kind });
  const prepared1 = await nourAi.prepareTurnExtras(sim, turn1, ev1, null);
  check("ردّ مرشد صيغ بنموذج Gemini العميق", prepared1.nour.engine === "ai" && typeof prepared1.extras.nourReply === "string", prepared1.warnings.join(" | "));
  check("استشهادات هجينة لردّ مرشد", (prepared1.extras.citations?.length ?? 0) > 0 && prepared1.extras.rag?.mode === "hybrid");
  nour.applyTurn(sim, studentId, started.session.id, "هو شيء مهم في البرمجة ولا أعرف تفاصيله", ev1, started.session.messages.length, 20, now, prepared1.extras);
  const session = sim.sessions.find((item) => item.id === started.session.id);
  const probe1 = session?.messages[session.messages.length - 1];
  check("مرشد يسأل أولاً عن المتطلب الضعيف (المكدس) قبل متابعة الفجوة", (session?.prerequisiteProbed ?? []).includes("ds-stack"), JSON.stringify(session?.prerequisiteProbed));
  check("رسالة السؤال تحمل استشهادات الصفحات", (probe1?.citations?.length ?? 0) > 0);

  const turn2 = nour.prepareTurn(sim, studentId, started.session.id, "لا أعرف أيضاً");
  const plan2 = nour.previewProbe(sim, turn2, ev1);
  check("لا يُكرَّر سؤال المتطلب في الجلسة نفسها", plan2 === null || plan2.prerequisite === null);

  const noWeak = createSeedDatabase(new Date());
  const q2 = noWeak.concepts.find((concept) => concept.id === "ds-queue");
  if (!q2) throw new Error("ds-queue");
  noWeak.sessions = noWeak.sessions.filter((item) => !(item.studentId === studentId && item.conceptId === q2.id));
  noWeak.remedialPlans = noWeak.remedialPlans.filter((item) => !(item.studentId === studentId && item.conceptId === q2.id));
  const started2 = nour.startSession(noWeak, studentId, q2.id, now);
  const t = nour.prepareTurn(noWeak, studentId, started2.session.id, "شيء مهم");
  const e = await ragEval.evaluateWithRag(noWeak, { concept: t.concept, studentTexts: t.studentTexts, kind: t.stage.kind });
  const plan = nour.previewProbe(noWeak, t, e);
  check("متطلب متقن (91٪) لا يُسأل عنه أولاً", plan !== null && plan.prerequisite === null);

  /* ───── 8) تشخيص وخطة علاجية بالاستشهادات ───── */
  section("8) التشخيص والمسار العلاجي بالاستشهادات");
  const diagDb = createSeedDatabase(new Date());
  const d = diagDb.concepts.find((concept) => concept.id === "ds-bigo");
  if (!d) throw new Error("ds-bigo");
  diagDb.sessions = diagDb.sessions.filter((item) => !(item.studentId === "stu-sara" && item.conceptId === d.id));
  diagDb.remedialPlans = diagDb.remedialPlans.filter((item) => !(item.studentId === "stu-sara" && item.conceptId === d.id));
  const s = nour.startSession(diagDb, "stu-sara", d.id, now);
  let guard = 0;
  let lastOutcome = { ended: false, diagnosis: null as unknown, plan: null as unknown };
  while (!lastOutcome.ended && guard < 12) {
    guard += 1;
    const text = "لا أعرف كيف أشرح هذا الموضوع بصراحة";
    const tt = nour.prepareTurn(diagDb, "stu-sara", s.session.id, text);
    const ee = await ragEval.evaluateWithRag(diagDb, { concept: tt.concept, studentTexts: tt.studentTexts, kind: tt.stage.kind });
    const pp = await nourAi.prepareTurnExtras(diagDb, tt, ee, null);
    lastOutcome = nour.applyTurn(diagDb, "stu-sara", s.session.id, text, ee, tt.session.messages.length, 15, now, pp.extras) as typeof lastOutcome;
  }
  const dx = diagDb.diagnoses.filter((item) => item.studentId === "stu-sara" && item.conceptId === d.id).pop();
  check("الجلسة انتهت بتشخيص", lastOutcome.ended && !!dx);
  check("التشخيص يحمل citations و rag", (dx?.citations?.length ?? 0) > 0 && !!dx?.rag, JSON.stringify(dx?.citations?.length));
  const plan3 = diagDb.remedialPlans.filter((item) => item.studentId === "stu-sara" && item.conceptId === d.id).pop();
  check("كل خطوة علاجية تحمل citations", !!plan3 && plan3.steps.length > 0 && plan3.steps.every((step) => (step.content?.citations?.length ?? 0) > 0), String(plan3?.steps.map((step) => step.content?.citations?.length).join(",")));
  const closing = diagDb.sessions.find((item) => item.id === s.session.id)?.messages.at(-1);
  check("رسالة مرشد الختامية تحمل citations", (closing?.citations?.length ?? 0) > 0);

  await mock.close();
  console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
