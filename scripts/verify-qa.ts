/**
 * فحص المرحلة 6 — الخريطة المعرفية، لوحة الجودة والتنبؤ، تكامل Classroom، الترحيل.
 * يستدعي المعالجات مباشرة بلا خادم HTTP، ويعمل على مجلد بيانات مؤقت ولا يلمس .data.
 * التشغيل: npm run verify:qa
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-qa-"));
process.env.EDUMASTER_DATA_DIR = dataDir;
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "verify-qa-secret-0123456789abcdef-xyz";
process.env.EDUMASTER_ADMIN_TOKEN = "verify-qa-admin-token-123456";
process.env.EDUMASTER_DEMO_MODE = "true";
delete process.env.EDUMASTER_STORAGE;
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
delete process.env.GOOGLE_REDIRECT_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;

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

interface Reply {
  status: number;
  json: Record<string, any>;
  text: string;
  headers: Headers;
  cookie: string | null;
}

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const seed = await import("../src/data/seedData");
  const integrity = await import("../src/lib/integrity");
  const km = await import("../src/lib/knowledgeMap");
  const qaShared = await import("../src/lib/qaShared");
  const qaReport = await import("../src/lib/qaReport");
  const analytics = await import("../src/lib/analytics");
  const risk = await import("../src/lib/risk");
  const classroom = await import("../src/lib/classroom");
  const secretBox = await import("../src/lib/secretBox");
  const permissions = await import("../src/lib/permissions");

  const mapRoute = await import("../src/app/api/knowledge-map/route");
  const qaRoute = await import("../src/app/api/qa/route");
  const alertsRoute = await import("../src/app/api/qa/alerts/route");
  const exportRoute = await import("../src/app/api/qa/export/route");
  const notificationsRoute = await import("../src/app/api/notifications/route");
  const classroomRoute = await import("../src/app/api/integrations/classroom/route");
  const callbackRoute = await import("../src/app/api/integrations/classroom/callback/route");
  const stateRoute = await import("../src/app/api/state/route");
  const googleAuth = await import("../src/lib/googleAuth");
  const loginRoute = await import("../src/app/api/auth/login/route");

  let counter = 0;
  async function call(
    handler: unknown,
    method: string,
    url: string,
    options: { body?: unknown; cookie?: string | null; headers?: Record<string, string> } = {},
  ): Promise<Reply> {
    counter += 1;
    const headers: Record<string, string> = {
      host: "localhost:3000",
      "x-forwarded-for": `10.9.${(counter >> 8) & 255}.${counter & 255}`,
      ...(options.headers ?? {}),
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && !headers.origin) headers.origin = "http://localhost:3000";
    if (options.cookie) headers.cookie = `${auth.SESSION_COOKIE}=${options.cookie}`;
    const request = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const response = await (handler as (r: unknown) => Promise<Response>)(request);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());
    let parsed: Record<string, any> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, any>) : {};
    } catch {
      parsed = {};
    }
    const setCookie = response.headers.get("set-cookie");
    const match = setCookie?.match(new RegExp(`${auth.SESSION_COOKIE}=([^;]*)`));
    return { status: response.status, json: parsed, text, headers: response.headers, cookie: match?.[1] ? decodeURIComponent(match[1]) : null };
  }

  const db0 = await storage.getDatabase();
  const userById = (id: string) => {
    const user = db0.users.find((item) => item.id === id);
    if (!user) throw new Error(`حساب غير موجود: ${id}`);
    return user;
  };
  const tokenFor = (id: string): string => auth.createSessionToken(userById(id)).token;
  const layan = tokenFor("usr-demo-layan");
  const ahmad = tokenFor("usr-demo-ahmad");
  const sami = tokenFor("usr-demo-sami");
  const muna = tokenFor("usr-demo-muna");
  const adminHeaders = { authorization: `Bearer ${process.env.EDUMASTER_ADMIN_TOKEN}` };

  /* ════════════ 1) الخريطة المعرفية: الحسابات ════════════ */
  section("1) الخريطة المعرفية — التخطيط والمسار السببي والاختناق");
  const dsConcepts = db0.concepts.filter((concept) => concept.courseId === "ds");
  const layout = km.layoutLayers(dsConcepts);
  check("التخطيط يغطي كل مفاهيم المساق (عمود وصف لكل مفهوم)", layout.col.size === dsConcepts.length && layout.row.size === dsConcepts.length && layout.columns > 1 && dsConcepts.every((c) => c.prerequisites.every((pre) => (layout.col.get(pre) ?? 99) < (layout.col.get(c.id) ?? -1))));
  check("بوابات الاختناق: النسبة 30% والحدّ الأدنى 3", km.BOTTLENECK_RATE === 0.3 && km.BOTTLENECK_MIN_SAMPLE === 3 && km.SEVERE_RATE === 0.5);
  check("severity: دون العيّنة الدنيا ⇒ none", km.bottleneckSeverityOf(2, 1) === "none");
  check("severity: 30% بالضبط ليست اختناقاً (أكثر من 30% فقط)", km.bottleneckSeverityOf(10, 0.3) === "none");
  check("severity: 31% ⇒ bottleneck", km.bottleneckSeverityOf(100, 0.31) === "bottleneck");
  check("severity: 50% ⇒ severe", km.bottleneckSeverityOf(10, 0.5) === "severe");
  check("لون جماعي: متوسط 80 ⇒ متقَن، 79 ⇒ تعزيز، 49 ⇒ متعثر، بلا مُقيَّمين ⇒ غير مفتوح",
    km.groupToneOf({ assessed: 5, average: 80 }) === "mastered" && km.groupToneOf({ assessed: 5, average: 79 }) === "reinforce" &&
    km.groupToneOf({ assessed: 5, average: 49 }) === "struggling" && km.groupToneOf({ assessed: 0, average: 0 }) === "unopened");

  const layanView = km.buildKnowledgeMapView(db0, { role: "student", studentId: "stu-layan", teacherId: null }, { courseId: "ds" });
  check("عرض الطالب: وضع student", layanView?.mode === "student");
  check("عرض الطالب: كل العقد بحالة الطالب بلا أرقام جماعية", Boolean(layanView?.nodes.every((node) => node.student !== undefined && node.group === undefined)));
  check("الرسم بلا دورات (DAG)", layanView?.summary.isAcyclic === true);
  const recursion = layanView?.nodes.find((node) => node.id === "ds-recursion");
  check("ds-recursion متعثرة عند ليان (تشخيص مفتوح)", recursion?.tone === "struggling" && recursion.student?.diagnosis !== null, recursion?.tone);
  check("ds-bigo متقنة (خضراء)", layanView?.nodes.find((node) => node.id === "ds-bigo")?.tone === "mastered");
  check("ds-array تحتاج تعزيزاً (كهرمانية)", layanView?.nodes.find((node) => node.id === "ds-array")?.tone === "reinforce");
  check("المفاهيم خارج النطاق (ds-bst) غير مفتوحة (رمادية) ولا يمكن بدؤها", layanView?.nodes.find((node) => node.id === "ds-bst")?.tone === "unopened" && layanView.nodes.find((node) => node.id === "ds-bst")?.student?.startable === false);
  check("خطة ليان المفتوحة تظهر على ds-recursion", recursion?.student?.openPlanId === "plan-stu-layan-ds-recursion");
  const path1 = layanView?.rootCausePaths.find((item) => item.targetId === "ds-recursion");
  check("مسار سببي لـ ds-recursion يبدأ بجذر ضعيف ويتصل بالهدف", Boolean(path1 && path1.nodeIds[path1.nodeIds.length - 1] === "ds-recursion" && path1.nodeIds.length >= 1 && path1.explanation.length > 0), path1);
  check("كل حواف المسار موجودة فعلاً في الرسم", Boolean(path1?.nodeIds.slice(1).every((id, index) => dsConcepts.find((c) => c.id === id)?.prerequisites.includes(path1.nodeIds[index] as string))));
  check("تعريف العقدة واللوحة الجانبية: تعريف + صفحات معتمدة + CLO + متطلبات + لاحقات",
    Boolean(recursion && recursion.definition.length > 5 && recursion.approvedPages.length > 0 && recursion.clos.length > 0 && recursion.prerequisites.length > 0 && recursion.dependents.length > 0));

  const samiView = km.buildKnowledgeMapView(db0, { role: "instructor", studentId: null, teacherId: "tch-sami" }, { courseId: "ds" });
  check("عرض المدرس: وضع staff ببيانات جماعية بلا حالة طالب", samiView?.mode === "staff" && Boolean(samiView.nodes.every((node) => node.group !== undefined && node.student === undefined)));
  check("عرض المدرس لا يحوي أسماء ولا معرّفات طلبة", !JSON.stringify(samiView).includes("stu-") && !JSON.stringify(samiView).includes("ليان"));
  // إعادة حساب مستقلة لنسبة التعثر والاختناق
  const dsStudents = new Set(db0.sections.filter((section) => section.courseId === "ds").flatMap((section) => section.studentIds));
  let bottleneckMismatch = 0;
  for (const node of samiView?.nodes ?? []) {
    const ids = new Set<string>();
    let struggling = 0;
    for (const record of db0.mastery) {
      if (record.conceptId !== node.id || !dsStudents.has(record.studentId) || record.status === "unassessed") continue;
      ids.add(record.studentId);
      const open = db0.diagnoses.some((d) => d.studentId === record.studentId && d.conceptId === node.id && !d.resolved);
      if (record.status === "gap" || open) struggling += 1;
    }
    for (const d of db0.diagnoses) {
      if (d.conceptId === node.id && !d.resolved && dsStudents.has(d.studentId) && !ids.has(d.studentId)) {
        ids.add(d.studentId);
        struggling += 1;
      }
    }
    const rate = ids.size === 0 ? 0 : struggling / ids.size;
    const expected = ids.size >= 3 && rate > 0.3;
    if (node.group?.isBottleneck !== expected || node.group.assessed !== ids.size || node.group.struggling !== struggling) bottleneckMismatch += 1;
  }
  check("الاختناق والأعداد الجماعية تطابق إعادة الحساب المستقلة لكل عقدة", bottleneckMismatch === 0, bottleneckMismatch);
  check("bottleneckIds متسقة مع علامات العقد", JSON.stringify([...(samiView?.bottleneckIds ?? [])].sort()) === JSON.stringify((samiView?.nodes ?? []).filter((n) => n.group?.isBottleneck).map((n) => n.id).sort()));
  check("المدرس لا يرى مساق مدرس آخر (db) في الخريطة", !(samiView?.courses ?? []).some((course) => course.id === "db"));

  const studentRoute = await call(mapRoute.GET, "GET", "/api/knowledge-map?course=ds", { cookie: layan });
  check("API الخريطة: الطالب 200 بعرض student", studentRoute.status === 200 && studentRoute.json.mode === "student");
  const anonMap = await call(mapRoute.GET, "GET", "/api/knowledge-map");
  check("API الخريطة: مجهول ⇒ 401", anonMap.status === 401);
  const instrMap = await call(mapRoute.GET, "GET", "/api/knowledge-map?course=ds", { cookie: sami });
  check("API الخريطة: المدرس staff", instrMap.status === 200 && instrMap.json.mode === "staff");
  const instrOther = await call(mapRoute.GET, "GET", "/api/knowledge-map?course=db", { cookie: sami });
  check("API الخريطة: مساق مدرس آخر لا يظهر لمدرس (يعيد مساقه فقط)", instrOther.status === 200 && instrOther.json.course?.id === "ds", instrOther.json.course);
  const qaMapAll = await call(mapRoute.GET, "GET", "/api/knowledge-map?course=db&section=sec-db-1", { cookie: muna });
  check("API الخريطة: ضمان الجودة يرى أي مساق/شعبة", qaMapAll.status === 200 && qaMapAll.json.course?.id === "db" && qaMapAll.json.sectionId === "sec-db-1");
  const ahmadMap = await call(mapRoute.GET, "GET", "/api/knowledge-map?course=ds", { cookie: ahmad });
  check("الطالب لا يرى مساقاً غير مسجَّل فيه", ahmadMap.status === 200 && ahmadMap.json.course?.id !== "ds", ahmadMap.json.course);

  /* ════════════ 2) لوحة الجودة والتنبؤ ════════════ */
  section("2) لوحة الجودة — مخرجات التعلم والتنبؤ والأثر العلاجي");
  check("عتبات المخرجات: 75/74.9/60/59.9", qaShared.cloStatusOf(75) === "achieved" && qaShared.cloStatusOf(74.9) === "follow_up" && qaShared.cloStatusOf(60) === "follow_up" && qaShared.cloStatusOf(59.9) === "intervention");
  const dashQa = qaReport.buildQaDashboard(db0, { role: "qa_admin", teacherId: null, userId: "usr-demo-muna", displayName: "منى" });
  const cloCount = db0.sections.reduce((sum, section) => sum + (db0.courses.find((course) => course.id === section.courseId)?.clos.length ?? 0), 0);
  check("خلية لكل شعبة×مخرج: 3 شعب × 6 مخرجات = 18", db0.sections.length === 3 && db0.courses.every((course) => course.clos.length === 6) && dashQa.clo.length === cloCount && cloCount === 18, `${dashQa.clo.length}/${cloCount}`);
  check("ثلاث شعب في المقارنة", dashQa.sections.length === 3);
  check("حالة كل مخرج تطابق العتبات", dashQa.clo.every((cell) => cell.status === (cell.studentsAssessed === 0 ? "intervention" : qaShared.cloStatusOf(cell.attainment))));
  let cloMismatch = 0;
  for (const cell of dashQa.clo) {
    const section = db0.sections.find((item) => item.id === cell.sectionId);
    const concepts = new Set(db0.concepts.filter((c) => c.courseId === cell.courseId && c.cloIds.includes(cell.cloId)).map((c) => c.id));
    const perStudent = new Map<string, number[]>();
    for (const record of db0.mastery) {
      if (!section?.studentIds.includes(record.studentId) || !concepts.has(record.conceptId)) continue;
      perStudent.set(record.studentId, [...(perStudent.get(record.studentId) ?? []), record.lastScore]);
    }
    const means = [...perStudent.values()].map((values) => values.reduce((a, b) => a + b, 0) / values.length);
    const expected = means.length === 0 ? 0 : means.reduce((a, b) => a + b, 0) / means.length;
    if (Math.abs(expected - cell.attainment) > 0.11 || means.length !== cell.studentsAssessed) cloMismatch += 1;
  }
  check("نسب تحقق المخرجات تطابق إعادة الحساب المستقلة", cloMismatch === 0, cloMismatch);
  const statuses = new Set(dashQa.clo.map((cell) => cell.status));
  check("البيانات التجريبية تُظهر أكثر من حالة (تمايز)", statuses.size >= 2, [...statuses]);

  const scores = dashQa.risk.map((row) => row.riskScore);
  check("قائمة التنبؤ مرتبة تنازلياً بدرجة الخطر", scores.every((value, index) => index === 0 || (scores[index - 1] as number) >= value));
  check("لكل طالب فترة ثقة تحوي الدرجة وعدم يقين موجب", dashQa.risk.every((row) => row.confidenceInterval.lower <= row.riskScore && row.confidenceInterval.upper >= row.riskScore && row.uncertainty > 0));
  check("لكل طالب العوامل السببية الثلاثة بالمفاتيح المطلوبة", dashQa.risk.every((row) => ["applicationGapRepeat", "comprehensionDecline", "prerequisiteStruggle"].every((key) => row.factors.some((f) => f.key === key))));
  check("العوامل الفعّالة لها شرح رقمي", dashQa.risk.filter((row) => row.atRisk).every((row) => row.factors.filter((f) => f.active).every((f) => f.detail.length > 0)));
  check("الأعلى خطراً هو أحمد (فشل التحقق وفجوات متعددة)", ["stu-ahmad"].includes(dashQa.risk[0]?.studentId ?? ""), dashQa.risk.slice(0, 3).map((r) => r.studentId));
  check("عدد المعرَّضين = من تجاوزوا حد 45%", dashQa.kpis.atRiskStudents === dashQa.risk.filter((row) => row.riskScore >= risk.AT_RISK_THRESHOLD).length);
  check("إصدار النموذج 1.1 بالعوامل الثمانية", dashQa.riskModelVersion === risk.RISK_MODEL_VERSION && risk.RISK_MODEL_VERSION.endsWith("1.1") && (dashQa.risk[0]?.topDrivers.length ?? 0) > 0);
  check("هبوط الفهم: أقل من 4 محاولات ⇒ 0", analytics.comprehensionDecline([{ score: 90, submittedAt: "2026-01-01" }, { score: 20, submittedAt: "2026-01-02" }]).value === 0);
  const drop = analytics.comprehensionDecline([90, 90, 90, 60, 60, 60].map((score, index) => ({ score, submittedAt: `2026-01-0${index + 1}` })));
  check("هبوط الفهم: 30 نقطة ⇒ 1", drop.value === 1 && drop.recentMean === 60 && drop.earlierMean === 90, drop);
  const rise = analytics.comprehensionDecline([50, 50, 50, 80, 80, 80].map((score, index) => ({ score, submittedAt: `2026-01-0${index + 1}` })));
  check("تحسّن الأداء لا يرفع الخطر (هبوط 0)", rise.value === 0);
  const base = { meanScore: 60, gapRate: 0.2, minScore: 40, openPlanRate: 0.2, failedVerificationRate: 0 };
  const lowRisk = risk.estimateStruggleRisk({ ...base, applicationGapRepeat: 0, comprehensionDecline: 0, prerequisiteStruggle: 0 }, 10, new Date());
  const highRisk = risk.estimateStruggleRisk({ ...base, applicationGapRepeat: 1, comprehensionDecline: 1, prerequisiteStruggle: 1 }, 10, new Date());
  check("العوامل الجديدة رتيبة: ترفع الخطر", highRisk.riskScore > lowRisk.riskScore, [lowRisk.riskScore, highRisk.riskScore]);

  const dashSami = qaReport.buildQaDashboard(db0, { role: "instructor", teacherId: "tch-sami", userId: "usr-demo-sami", displayName: "د. سامي" });
  check("المدرس يرى شعبته فقط (ds)", dashSami.sections.length === 1 && dashSami.sections[0]?.sectionId === "sec-ds-1" && dashSami.clo.every((cell) => cell.courseId === "ds"));
  check("قائمة تنبؤ المدرس لطلبة شعبته فقط", dashSami.risk.length > 0 && dashSami.risk.every((row) => row.sectionId === "sec-ds-1"));
  check("المدرس لا يرى أحمد (شعبة قواعد البيانات)", !dashSami.risk.some((row) => row.studentId === "stu-ahmad"));

  const verifs = db0.verifications;
  const meanBefore = verifs.reduce((sum, v) => sum + v.before.score, 0) / verifs.length;
  const meanAfter = verifs.reduce((sum, v) => sum + v.after.score, 0) / verifs.length;
  check("الأثر العلاجي: متوسط قبل/بعد يطابق إعادة الحساب", Math.abs(dashQa.impact.total.meanBefore - meanBefore) < 0.11 && Math.abs(dashQa.impact.total.meanAfter - meanAfter) < 0.11 && dashQa.impact.total.verifications === verifs.length);
  check("الأثر العلاجي: الفرق = بعد − قبل", Math.abs(dashQa.impact.total.meanDelta - (dashQa.impact.total.meanAfter - dashQa.impact.total.meanBefore)) < 0.11);

  // الصلاحيات
  const qaAnon = await call(qaRoute.GET, "GET", "/api/qa");
  const qaStudent = await call(qaRoute.GET, "GET", "/api/qa", { cookie: layan });
  const qaInstr = await call(qaRoute.GET, "GET", "/api/qa", { cookie: sami });
  const qaFull = await call(qaRoute.GET, "GET", "/api/qa", { cookie: muna });
  const qaToken = await call(qaRoute.GET, "GET", "/api/qa", { headers: adminHeaders });
  check("GET /api/qa: مجهول 401 والطالب 403", qaAnon.status === 401 && qaStudent.status === 403);
  check("GET /api/qa: المدرس نطاقه شعبته", qaInstr.status === 200 && qaInstr.json.sections.length === 1);
  check("GET /api/qa: الجودة والرمز يريان كل الشعب", qaFull.status === 200 && qaFull.json.sections.length === 3 && qaToken.status === 200 && qaToken.json.sections.length === 3);
  check("GET /api/qa لا يسرّب تجزئة كلمات المرور", !qaFull.text.includes("scrypt$") && !qaFull.text.includes("passwordHash"));

  // التصدير
  const csvQa = await call(exportRoute.GET, "GET", "/api/qa/export?format=csv", { cookie: muna });
  check("CSV: نوع المحتوى وترويسة التنزيل", csvQa.status === 200 && (csvQa.headers.get("content-type") ?? "").startsWith("text/csv") && /attachment; filename="edumaster-qa-\d{4}-\d{2}-\d{2}\.csv"/.test(csvQa.headers.get("content-disposition") ?? ""));
  check("CSV: BOM للعربية وأقسامه الثلاثة", csvQa.text.startsWith("﻿") && csvQa.text.includes("تحقق مخرجات التعلم") && csvQa.text.includes("التنبؤ بالتعثر") && csvQa.text.includes("أثر المسارات العلاجية"));
  check("CSV: صف لكل طالب في قائمة التنبؤ", dashQa.risk.every((row) => csvQa.text.includes(row.studentNumber)));
  check("CSV: صفوف المخرجات الستة موجودة", dashQa.clo.every((cell) => csvQa.text.includes(cell.cloText.replace(/"/g, '""')) || csvQa.text.includes(cell.cloCode)));
  const csvSami = await call(exportRoute.GET, "GET", "/api/qa/export", { cookie: sami });
  check("CSV المدرس: شعبته فقط", csvSami.status === 200 && !csvSami.text.includes("202320174") && csvSami.text.includes("CS201-S1"), csvSami.status);
  const csvBad = await call(exportRoute.GET, "GET", "/api/qa/export?format=pdf", { cookie: muna });
  const csvStudent = await call(exportRoute.GET, "GET", "/api/qa/export", { cookie: layan });
  const csvAnon = await call(exportRoute.GET, "GET", "/api/qa/export");
  check("التصدير: صيغة غير مدعومة 400، طالب 403، مجهول 401", csvBad.status === 400 && csvStudent.status === 403 && csvAnon.status === 401);
  const evilDb = structuredClone(db0);
  const evilStudent = evilDb.students.find((s) => s.id === "stu-ahmad");
  if (evilStudent) evilStudent.name = '=HYPERLINK("http://evil","x")';
  const evilCsv = qaReport.buildQaCsv(qaReport.buildQaDashboard(evilDb, { role: "qa_admin", teacherId: null, userId: null, displayName: "x" }));
  check("CSV: حقن الصيغ (=) يُحيَّد بعلامة اقتباس", evilCsv.includes(`"'=HYPERLINK(""http://evil"",""x"")"`) && !/(^|,)=HYPERLINK/m.test(evilCsv));

  check("مسار /qa و/qa/report مسموحان للمدرس وضمان الجودة فقط", ["/qa", "/qa/report"].every((p) => permissions.rolesForPath(p)?.includes("instructor") === true && permissions.rolesForPath(p)?.includes("qa_admin") === true && permissions.rolesForPath(p)?.includes("student") === false));
  check("ملفات الصفحات موجودة (/qa و/qa/report و/knowledge-map)", ["src/app/qa/page.tsx", "src/app/qa/report/page.tsx", "src/app/knowledge-map/page.tsx"].every((file) => fs.existsSync(path.join(process.cwd(), file))));

  /* ════════════ 3) التنبيهات العلاجية ════════════ */
  section("3) التنبيه العلاجي الموجَّه");
  const topInScope = dashSami.risk.find((row) => row.atRisk) ?? dashSami.risk[0];
  if (!topInScope) throw new Error("لا طلبة في شعبة المدرس");
  const noBody = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: {} });
  check("بلا studentId ⇒ 400", noBody.status === 400);
  const alertStudent = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: layan, body: { studentId: topInScope.studentId } });
  check("الطالب لا يرسل تنبيهات ⇒ 403", alertStudent.status === 403);
  const alertAnon = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { body: { studentId: topInScope.studentId } });
  check("مجهول ⇒ 401", alertAnon.status === 401);
  const alertOut = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: { studentId: "stu-ahmad" } });
  check("المدرس لا يرسل لطالب خارج شعبته ⇒ 403", alertOut.status === 403, alertOut.json);
  const csrf = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: { studentId: topInScope.studentId }, headers: { origin: "http://evil.example" } });
  check("أصل مختلف (CSRF) ⇒ 403", csrf.status === 403);
  const longMessage = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: { studentId: topInScope.studentId, message: "ا".repeat(601) } });
  check("رسالة أطول من 600 حرف ⇒ 400", longMessage.status === 400);
  const sent = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: { studentId: topInScope.studentId } });
  check("المدرس يرسل لطالب شعبته ⇒ 201", sent.status === 201 && sent.json.notification?.studentId === topInScope.studentId, sent.json);
  check("نص التنبيه مصوغ من العوامل الفعلية ويسمّي أضعف مفهوم", typeof sent.json.notification?.message === "string" && (topInScope.weakestConceptTitle === null || sent.json.notification.title.includes(topInScope.weakestConceptTitle)));
  check("المرسل مسجَّل باسم المدرس ومعرّف الحساب", sent.json.notification?.senderUserId === "usr-demo-sami" && sent.json.notification?.readAt === null);
  const dupe = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: sami, body: { studentId: topInScope.studentId } });
  check("تنبيه مكرر لنفس المفهوم لم يُقرأ ⇒ 409", dupe.status === 409);
  const qaSend = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: muna, body: { studentId: "stu-ahmad", message: "راجع خطتك العلاجية في المفاتيح." } });
  check("ضمان الجودة يرسل لأي طالب برسالة مخصَّصة", qaSend.status === 201 && qaSend.json.notification?.message === "راجع خطتك العلاجية في المفاتيح." && qaSend.json.notification?.senderName === "ضمان الجودة");
  const listed = await call(alertsRoute.GET, "GET", "/api/qa/alerts", { cookie: sami });
  check("قائمة تنبيهات المدرس: تنبيهاته ضمن شعبته فقط", listed.status === 200 && listed.json.alerts.length === 1 && listed.json.alerts[0].studentId === topInScope.studentId);

  const ahmadNotes = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: ahmad });
  check("الطالب يرى تنبيهه (غير مقروء)", ahmadNotes.status === 200 && ahmadNotes.json.unread === 1 && ahmadNotes.json.notifications[0].message.includes("المفاتيح"));
  const layanNotes = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: layan });
  check("طالب آخر لا يرى تنبيه أحمد", layanNotes.status === 200 && !layanNotes.text.includes("المفاتيح"));
  const notesInstr = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: sami });
  check("المدرس لا يرى تنبيهات الطلبة: وارده هو فقط (للقراءة، بلا حذف) ولا نص تنبيهاتهم", notesInstr.status === 200 && notesInstr.json.role === "instructor" && !notesInstr.text.includes("المفاتيح") && notesInstr.json.notifications.every((item: { deletable: boolean }) => item.deletable === false));
  const noteId = ahmadNotes.json.notifications[0].id as string;
  const markOther = await call(notificationsRoute.POST, "POST", "/api/notifications", { cookie: layan, body: { id: noteId } });
  const stillUnread = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: ahmad });
  check("طالب آخر لا يقرأ تنبيه غيره (يبقى غير مقروء)", stillUnread.json.unread === 1 && (markOther.status === 404 || markOther.json.updated === 0), markOther.status);
  const mark = await call(notificationsRoute.POST, "POST", "/api/notifications", { cookie: ahmad, body: { id: noteId } });
  const afterMark = await call(notificationsRoute.GET, "GET", "/api/notifications", { cookie: ahmad });
  check("تعليم كمقروء يعمل", mark.status === 200 && afterMark.json.unread === 0);
  const resend = await call(alertsRoute.POST, "POST", "/api/qa/alerts", { cookie: muna, body: { studentId: "stu-ahmad" } });
  check("بعد القراءة يمكن إرسال تنبيه جديد", resend.status === 201);
  const dashAfter = qaReport.buildQaDashboard(await storage.getDatabase(), { role: "qa_admin", teacherId: null, userId: null, displayName: "x" });
  check("لوحة الجودة تعكس عدّاد التنبيهات للطالب", dashAfter.risk.find((row) => row.studentId === "stu-ahmad")?.alertCount === 2 && dashAfter.kpis.alertsSent === 3);
  check("القاعدة سليمة بعد التنبيهات", integrity.validateDatabase(await storage.getDatabase()).errors === 0);

  /* ════════════ 4) Google Classroom — الجسر التفاعلي ════════════ */
  section("4) Google Classroom — الجسر التفاعلي (بلا مفاتيح)");
  check("الوضع bridge بلا مفاتيح", classroom.classroomMode() === "bridge");
  const clsAnon = await call(classroomRoute.GET, "GET", "/api/integrations/classroom");
  const clsStudent = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: layan });
  const clsQa = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: muna });
  check("الحالة: مجهول 401، طالب 403، ضمان الجودة 403 (للمدرسين فقط)", clsAnon.status === 401 && clsStudent.status === 403 && clsQa.status === 403);
  const status = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("الحالة: bridge، ثلاثة مساقات، شعبة المدرس فقط", status.status === 200 && status.json.mode === "bridge" && status.json.courses.length === 3 && status.json.sections.length === 1 && status.json.sections[0].id === "sec-ds-1", status.json);
  check("الحالة: بلا مزامنة سابقة", status.json.lastSyncAt === null && status.json.logs.length === 0);
  const preview = await call(classroomRoute.GET, "GET", "/api/integrations/classroom?course=gc-ds-b", { cookie: sami });
  check("معاينة المساق: طلبة ومواد", preview.status === 200 && preview.json.students.length === 4 && preview.json.materials.length === 2);
  const previewMissing = await call(classroomRoute.GET, "GET", "/api/integrations/classroom?course=nope", { cookie: sami });
  check("معاينة مساق غير موجود ⇒ 404", previewMissing.status === 404);
  const connectBridge = await call(classroomRoute.GET, "GET", "/api/integrations/classroom?action=connect", { cookie: sami });
  check("ربط Google بلا مفاتيح ⇒ 400", connectBridge.status === 400);

  const beforeStudents = await storage.getDatabase();
  const dsSectionBefore = beforeStudents.sections.find((s) => s.id === "sec-ds-1")?.studentIds.length ?? 0;
  const imp1 = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "gc-ds-b", sectionId: "sec-ds-1" } });
  check("استيراد الطلبة ⇒ 201: 3 جدد و1 مطابَق (سارة)", imp1.status === 201 && imp1.json.created === 3 && imp1.json.matched === 1 && imp1.json.skipped === 0, imp1.json);
  const afterImp = await storage.getDatabase();
  check("الشعبة زادت 3 والطلبة الجدد مصدرهم classroom", (afterImp.sections.find((s) => s.id === "sec-ds-1")?.studentIds.length ?? 0) === dsSectionBefore + 3 && afterImp.students.filter((s) => s.source === "classroom").length === 3);
  check("لا تكرار لسارة (مطابقة بالبريد)", afterImp.students.filter((s) => s.email === "s202410031@student.uni.edu").length === 1);
  check("القاعدة سليمة بعد الاستيراد", integrity.validateDatabase(afterImp).errors === 0);
  const imp2 = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "gc-ds-b", sectionId: "sec-ds-1" } });
  check("إعادة الاستيراد idempotent: 0 جدد و4 مطابَقين", imp2.status === 201 && imp2.json.created === 0 && imp2.json.matched === 4, imp2.json);
  const impOut = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "gc-db-evening", sectionId: "sec-db-1" } });
  check("استيراد إلى شعبة مدرس آخر ⇒ 403", impOut.status === 403);
  const impBadCourse = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "gc-none", sectionId: "sec-ds-1" } });
  check("مساق Classroom غير موجود ⇒ 404", impBadCourse.status === 404, impBadCourse.json);
  const impStudent = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: layan, body: { action: "import_students", classroomCourseId: "gc-ds-b", sectionId: "sec-ds-1" } });
  check("الطالب لا يستورد ⇒ 403", impStudent.status === 403);
  const impUnknown = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "explode" } });
  check("action غير معروف ⇒ 400", impUnknown.status === 400);
  const impCsrf = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, headers: { origin: "http://evil.example" }, body: { action: "import_students", classroomCourseId: "gc-ds-b", sectionId: "sec-ds-1" } });
  check("استيراد من أصل مختلف (CSRF) ⇒ 403", impCsrf.status === 403);

  // الشعبة ممتلئة: ds سعتها 45 وصارت 45
  const fullDs = await storage.getDatabase();
  check("شعبة DS ممتلئة بعد الاستيراد", (fullDs.sections.find((s) => s.id === "sec-ds-1")?.studentIds.length ?? 0) === (fullDs.sections.find((s) => s.id === "sec-ds-1")?.capacity ?? -1));

  const lecture1 = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "gc-ds-b", materialId: "gcm-ds-graphs", courseId: "ds" } });
  check("استيراد مسودة محاضرة ⇒ 201 بمفاهيم وأسئلة مسودّة", lecture1.status === 201 && lecture1.json.conceptCount > 0 && lecture1.json.questionCount > 0, lecture1.json);
  const newLecture = (await storage.getDatabase()).lectures.find((l) => l.id === lecture1.json.lecture?.id);
  check("المحاضرة المستوردة غير معتمدة النطاق (قفل النطاق محفوظ)", newLecture?.approvedPageRange === null && newLecture.approvedBy === null);
  const newConcepts = (await storage.getDatabase()).concepts.filter((c) => c.lectureId === newLecture?.id);
  check("مفاهيمها خارج النطاق فلا تظهر للطلبة", newConcepts.length > 0 && newConcepts.every((c) => !km.buildKnowledgeMapView(structuredClone(db0), { role: "student", studentId: "stu-layan", teacherId: null }, { courseId: "ds" })?.nodes.some((n) => n.id === c.id)));
  const newQuestions = (await storage.getDatabase()).questions.filter((q) => newConcepts.some((c) => c.id === q.conceptId));
  check("الأسئلة المولَّدة مسودّة غير معتمدة وغير منشورة", newQuestions.length > 0 && newQuestions.every((q) => !q.approved && !q.published));
  const lectureDup = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "gc-ds-b", materialId: "gcm-ds-graphs", courseId: "ds" } });
  check("استيراد المادة نفسها ثانية ⇒ 409", lectureDup.status === 409);
  const lectureForeign = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "gc-ds-b", materialId: "gcm-ds-heaps", courseId: "db" } });
  check("استيراد محاضرة إلى مساق مدرس آخر ⇒ 403", lectureForeign.status === 403);
  const lectureMissing = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "gc-ds-b", materialId: "nope", courseId: "ds" } });
  check("مادة غير موجودة ⇒ 404", lectureMissing.status === 404);
  const lecture2 = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "gc-ds-b", materialId: "gcm-ds-heaps", courseId: "ds" } });
  check("مادة ثانية ⇒ 201 وترقيم صفحات تراكمي متصل", lecture2.status === 201 && lecture2.json.lecture.startPage === lecture1.json.lecture.endPage + 1, [lecture1.json.lecture?.endPage, lecture2.json.lecture?.startPage]);

  const statusAfter = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("السجل: 4 عمليات (طلبة×2 ومحاضرتان) بالأحدث أولاً", statusAfter.json.logs.length === 4 && statusAfter.json.logs[0].at >= statusAfter.json.logs[3].at, statusAfter.json.logs.length);
  check("آخر مزامنة = أحدث سجل", statusAfter.json.lastSyncAt === statusAfter.json.logs[0].at);
  check("السجل يحوي المنفِّذ والمصدر والنتيجة", statusAfter.json.logs.every((log: any) => log.provider === "bridge" && log.actorName.length > 0 && log.message.length > 0));
  check("القاعدة سليمة بعد استيراد المحاضرات", integrity.validateDatabase(await storage.getDatabase()).errors === 0);

  // المطالبة بالسجل عند أول دخول عبر Google (بريد موثَّق يطابق سجلاً مستورداً بلا حساب)
  const importedBefore = (await storage.getDatabase()).students.find((s) => s.email === "yousef.sharif@classroom.demo.edu");
  const claimedResult = await storage.updateDatabase((draft) => {
    googleAuth.signInWithGoogleProfile(draft, { sub: "g-yousef", email: "yousef.sharif@classroom.demo.edu", emailVerified: true, name: "يوسف الشريف" }, { invite: null });
  });
  const afterClaim = claimedResult;
  const claimedStudent = afterClaim.students.find((s) => s.email === "yousef.sharif@classroom.demo.edu");
  check("الدخول بالبريد المستورد يطالب بالسجل نفسه (لا تكرار)", afterClaim.students.filter((s) => s.email === "yousef.sharif@classroom.demo.edu").length === 1 && claimedStudent?.id === importedBefore?.id);
  check("الحساب الجديد مرتبط بسجل Classroom ومعزول بالشعبة", afterClaim.users.find((u) => u.email === "yousef.sharif@classroom.demo.edu")?.studentId === claimedStudent?.id && claimedStudent?.sectionIds.length === 1);
  check("القاعدة سليمة بعد المطالبة", integrity.validateDatabase(afterClaim).errors === 0);
  let hijackBlocked = false;
  try {
    await storage.updateDatabase((draft) => {
      googleAuth.signInWithGoogleProfile(draft, { sub: "g-impostor", email: "yousef.sharif@classroom.demo.edu", emailVerified: true, name: "منتحل" }, { invite: null });
    });
  } catch (error) {
    hijackBlocked = error instanceof googleAuth.GoogleAuthError && error.code === "conflict";
  }
  check("لا يمكن لحساب Google آخر المطالبة بسجل محجوز", hijackBlocked);
  const dbGroupCode = afterClaim.sections.find((section) => section.id === "sec-db-1")?.groupCode ?? "";
  const dimaResult = await storage.updateDatabase((draft) => {
    googleAuth.signInWithGoogleProfile(draft, { sub: "g-dima", email: "dima.araqoub@classroom.demo.edu", emailVerified: true, name: "ديمة عراقوب" }, { invite: dbGroupCode });
  });
  const dimaStudent = dimaResult.students.find((s) => s.email === "dima.araqoub@classroom.demo.edu");
  check("المطالِب ينضم بالكود لمجموعة أخرى دون فقد شعبته", (dimaStudent?.sectionIds.length ?? 0) === 2 && dimaResult.sections.find((s) => s.id === "sec-db-1")?.studentIds.includes(dimaStudent?.id ?? "") === true);

  /* ════════════ 5) Google Classroom — OAuth حقيقي (مُحاكى) ════════════ */
  section("5) Google Classroom — OAuth والرموز (بمحاكاة خوادم Google)");
  process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
  process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  check("الوضع google عند وجود المفتاحين", classroom.classroomMode() === "google");

  const requests: Array<{ url: string; method: string; auth: string | null; body: string }> = [];
  let refreshCount = 0;
  const idToken = `h.${Buffer.from(JSON.stringify({ email: "Sami.Teacher@Uni.edu" })).toString("base64url")}.s`;
  classroom.setClassroomFetch((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization"), body });
    const reply = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code") {
        if (form.get("code") === "bad-code") return reply({ error: "invalid_grant", error_description: "Bad code" }, 400);
        return reply({ access_token: "ya29.ACCESS-ONE", refresh_token: "1//REFRESH-SECRET", expires_in: 3600, id_token: idToken });
      }
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "1//REFRESH-SECRET") {
        refreshCount += 1;
        return reply({ access_token: "ya29.ACCESS-TWO", expires_in: 3600 });
      }
      return reply({ error: "invalid_grant" }, 400);
    }
    if (url.startsWith("https://classroom.googleapis.com/v1/")) {
      const token = headers.get("authorization");
      if (token !== "Bearer ya29.ACCESS-ONE" && token !== "Bearer ya29.ACCESS-TWO") return reply({ error: "unauthorized" }, 401);
      if (url.includes("/courses?")) return reply({ courses: [{ id: "9001", name: "خوارزميات متقدمة", section: "A" }, { id: "9002", name: "شبكات الحاسوب" }] });
      if (url.includes("/students")) {
        return reply({
          students: [
            { userId: "u1", profile: { id: "u1", name: { fullName: "غسان عابدين" }, emailAddress: "Ghassan@School.edu" } },
            { userId: "u2", profile: { id: "u2", name: { fullName: "بلا بريد" } } },
            { userId: "u3", profile: { id: "u3", name: { fullName: "ربى حجازي" }, emailAddress: "ruba@school.edu" } },
          ],
        });
      }
      if (url.includes("/courseWorkMaterials")) {
        return reply({
          courseWorkMaterial: [
            { id: "m-heap", title: "الأكوام", description: "الكومة بنية بيانات شجرية.\n\nتحقق خاصية الكومة أن الأب أكبر من ابنيه في الكومة العظمى.\n\nالإدراج يتم برفع العنصر، والحذف بإنزال العنصر الأخير من الجذر.", updateTime: "2026-10-01T00:00:00Z" },
            { id: "m-empty", title: "ملف مرفق فقط" },
          ],
        });
      }
    }
    return reply({ error: "not_found" }, 404);
  }) as typeof fetch);

  const gStatus0 = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("google بلا ربط: needsConnect وبلا مساقات", gStatus0.status === 200 && gStatus0.json.mode === "google" && gStatus0.json.needsConnect === true && gStatus0.json.courses.length === 0 && String(gStatus0.json.connectUrl).includes("action=connect"), gStatus0.json);
  const gImportNoLink = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "9001", sectionId: "sec-ds-1" } });
  check("الاستيراد بلا ربط Google ⇒ 409 (needsConnect)", gImportNoLink.status === 409 && gImportNoLink.json.details?.needsConnect === true, gImportNoLink.json);

  const connect = await call(classroomRoute.GET, "GET", "/api/integrations/classroom?action=connect", { cookie: sami });
  const location = new URL(connect.headers.get("location") ?? "http://invalid/");
  check("action=connect ⇒ 302 إلى شاشة موافقة Google", connect.status === 302 && location.host === "accounts.google.com", connect.headers.get("location"));
  check("معاملات OAuth: client_id وcode وoffline وprompt وredirect_uri", location.searchParams.get("client_id") === process.env.GOOGLE_CLIENT_ID && location.searchParams.get("response_type") === "code" && location.searchParams.get("access_type") === "offline" && location.searchParams.get("prompt") === "consent" && location.searchParams.get("redirect_uri") === "http://localhost:3000/api/integrations/classroom/callback");
  const scopes = (location.searchParams.get("scope") ?? "").split(" ");
  check("الأذونات للقراءة فقط (لا كتابة على Classroom)", classroom.GOOGLE_SCOPES.every((s) => !/readonly|openid|email|profile\.emails/.test(s) === false) && scopes.includes("https://www.googleapis.com/auth/classroom.courses.readonly") && scopes.includes("https://www.googleapis.com/auth/classroom.rosters.readonly") && scopes.every((s) => !/classroom\.(coursework\.students|courses)$/.test(s)));
  const state = location.searchParams.get("state") ?? "";
  check("حالة OAuth موقَّعة ومرتبطة بالمدرس", classroom.verifyOAuthState(state, "usr-demo-sami") && !classroom.verifyOAuthState(state, "usr-demo-muna"));
  check("حالة OAuth: تعديلها أو انتهاؤها يُرفض", !classroom.verifyOAuthState(`${state}x`, "usr-demo-sami") && !classroom.verifyOAuthState(state, "usr-demo-sami", Date.now() + 11 * 60_000) && !classroom.verifyOAuthState("garbage", "usr-demo-sami"));
  check("الربط يرفضه الطالب", (await call(classroomRoute.GET, "GET", "/api/integrations/classroom?action=connect", { cookie: layan })).status === 403);

  const cbDenied = await call(callbackRoute.GET, "GET", "/api/integrations/classroom/callback?error=access_denied", { cookie: sami });
  check("رد Google بالرفض ⇒ عودة بخطأ denied", cbDenied.status === 302 && (cbDenied.headers.get("location") ?? "").includes("reason=denied"));
  const cbBad = await call(callbackRoute.GET, "GET", `/api/integrations/classroom/callback?code=abc&state=${encodeURIComponent(state)}tamper`, { cookie: sami });
  check("حالة معدَّلة ⇒ bad_state ولا تبديل شفرة", cbBad.status === 302 && (cbBad.headers.get("location") ?? "").includes("bad_state") && !requests.some((r) => r.url.includes("oauth2")));
  const otherState = classroom.createOAuthState("usr-demo-muna");
  const cbOther = await call(callbackRoute.GET, "GET", `/api/integrations/classroom/callback?code=abc&state=${encodeURIComponent(otherState)}`, { cookie: sami });
  check("حالة مدرس آخر ⇒ bad_state (لا ربط عبر جلسة غيرك)", (cbOther.headers.get("location") ?? "").includes("bad_state"));
  const cbStudent = await call(callbackRoute.GET, "GET", `/api/integrations/classroom/callback?code=abc&state=${encodeURIComponent(state)}`, { cookie: layan });
  check("callback للطالب ⇒ 403", cbStudent.status === 403);
  const cbBadCode = await call(callbackRoute.GET, "GET", `/api/integrations/classroom/callback?code=bad-code&state=${encodeURIComponent(classroom.createOAuthState("usr-demo-sami"))}`, { cookie: sami });
  check("رفض Google للشفرة ⇒ exchange_failed بلا ربط", (cbBadCode.headers.get("location") ?? "").includes("exchange_failed") && (await storage.getDatabase()).classroomLinks.length === 0);
  const cbOk = await call(callbackRoute.GET, "GET", `/api/integrations/classroom/callback?code=good-code&state=${encodeURIComponent(classroom.createOAuthState("usr-demo-sami"))}`, { cookie: sami });
  check("callback ناجح ⇒ عودة إلى /teacher?classroom=connected", cbOk.status === 302 && cbOk.headers.get("location") === "/teacher?classroom=connected", cbOk.headers.get("location"));
  const tokenReq = requests.find((r) => r.url.includes("oauth2") && r.body.includes("authorization_code"));
  check("تبديل الشفرة يرسل client_secret وredirect_uri وgrant_type", Boolean(tokenReq?.body.includes("client_secret=test-client-secret") && tokenReq.body.includes("grant_type=authorization_code") && tokenReq.body.includes(encodeURIComponent("http://localhost:3000/api/integrations/classroom/callback"))));
  const linkDb = await storage.getDatabase();
  const link = linkDb.classroomLinks[0];
  check("الربط محفوظ لحساب المدرس مع بريد Google (أحرف صغيرة)", linkDb.classroomLinks.length === 1 && link?.userId === "usr-demo-sami" && link.googleEmail === "sami.teacher@uni.edu", link);
  const dbFileText = fs.readFileSync(path.join(dataDir, "db.json"), "utf8");
  check("الرموز مشفَّرة: لا access ولا refresh نصاً في ملف القاعدة", !dbFileText.includes("ACCESS-ONE") && !dbFileText.includes("REFRESH-SECRET") && /"tokenCipher":\s*"[\w-]+\.[\w-]+\.[\w-]+"/.test(dbFileText));
  check("فك الرمز المشفَّر يعيد الرموز الأصلية", (secretBox.openSecret(link?.tokenCipher ?? "") ?? "").includes("REFRESH-SECRET"));
  const tampered = (link?.tokenCipher ?? "").split(".");
  tampered[2] = `${tampered[2]?.slice(0, -2)}AA`;
  check("العبث بالنص المشفَّر يُكتشف (GCM) ويعيد null", secretBox.openSecret(tampered.join(".")) === null && secretBox.openSecret("a.b") === null);
  const stateView = await call(stateRoute.GET, "GET", "/api/state?view=full", { cookie: muna });
  check("/api/state لا يكشف الروابط ولا الحسابات", stateView.status === 200 && !stateView.text.includes("tokenCipher") && !stateView.text.includes("classroomLinks") && !stateView.text.includes("passwordHash"));
  const stateText = await call(stateRoute.GET, "GET", "/api/state?view=collection&name=classroomLinks", { cookie: muna });
  check("مجموعة classroomLinks غير قابلة للقراءة عبر /api/state", stateText.status >= 400 || !stateText.text.includes("tokenCipher"), stateText.status);

  const gStatus1 = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("بعد الربط: مساقات Google وبريد الحساب", gStatus1.json.connected === true && gStatus1.json.courses.length === 2 && gStatus1.json.googleEmail === "sami.teacher@uni.edu" && gStatus1.json.courses[0].id === "9001", gStatus1.json);
  check("طلبات Classroom ترسل Bearer صحيحاً", requests.filter((r) => r.url.includes("classroom.googleapis.com")).every((r) => r.auth === "Bearer ya29.ACCESS-ONE"));
  const gPreview = await call(classroomRoute.GET, "GET", "/api/integrations/classroom?course=9001", { cookie: sami });
  check("معاينة Google: طلبة ومواد", gPreview.status === 200 && gPreview.json.students.length === 3 && gPreview.json.materials.length === 2 && gPreview.json.materials[0].pages >= 1, gPreview.json);
  const gImp = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "9001", sectionId: "sec-ds-1" } });
  check("استيراد Google: الشعبة ممتلئة فيُتجاوز الجدد ولا يتجاوز السعة", gImp.status === 201 && gImp.json.created === 0 && gImp.json.skipped >= 2, gImp.json);
  const dsAfterG = (await storage.getDatabase()).sections.find((s) => s.id === "sec-ds-1");
  check("السعة لم تُتجاوز", (dsAfterG?.studentIds.length ?? 0) <= (dsAfterG?.capacity ?? 0));
  await storage.updateDatabase((draft) => {
    const section = draft.sections.find((s) => s.id === "sec-ds-1");
    if (section) section.capacity += 5;
  });
  const gImp2 = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_students", classroomCourseId: "9001", sectionId: "sec-ds-1" } });
  const ghassan = (await storage.getDatabase()).students.find((s) => s.email === "ghassan@school.edu");
  check("بعد توسيع السعة: طالبان جديدان (بريد مُطبَّع) وتجاوز من بلا بريد", gImp2.status === 201 && gImp2.json.created === 2 && gImp2.json.skipped === 1 && ghassan?.externalId === "g-u1", gImp2.json);
  const gLec = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "9001", materialId: "m-heap", courseId: "ds" } });
  check("استيراد مادة Google كمسودة محاضرة", gLec.status === 201 && gLec.json.conceptCount > 0 && gLec.json.log.provider === "google", gLec.json);
  const gEmptyMat = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "import_lecture", classroomCourseId: "9001", materialId: "m-empty", courseId: "ds" } });
  check("مادة بلا نص (مرفق فقط) ⇒ 422", gEmptyMat.status === 422, gEmptyMat.json);

  // تجديد الرمز
  const refreshBefore = refreshCount;
  await storage.updateDatabase((draft) => {
    const stored = draft.classroomLinks[0];
    if (stored) stored.accessExpiresAt = new Date(Date.now() - 60_000).toISOString();
  });
  const gStatus2 = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("انتهاء رمز الوصول ⇒ تجديد تلقائي بالـ refresh_token", refreshCount === refreshBefore + 1 && gStatus2.json.courses.length === 2);
  const renewed = (await storage.getDatabase()).classroomLinks[0];
  check("الرمز المجدَّد محفوظ مشفَّراً وصلاحيته في المستقبل", (secretBox.openSecret(renewed?.tokenCipher ?? "") ?? "").includes("ACCESS-TWO") && new Date(renewed?.accessExpiresAt ?? 0).getTime() > Date.now() + 30 * 60_000);
  check("بعد التجديد تُرسَل الطلبات بالرمز الجديد", requests.filter((r) => r.url.includes("classroom.googleapis.com")).slice(-1)[0]?.auth === "Bearer ya29.ACCESS-TWO");
  const putAttempt = structuredClone(await storage.getDatabase()) as unknown as Record<string, unknown>;
  putAttempt.classroomLinks = [];
  const put = await call(stateRoute.PUT, "PUT", "/api/state", { cookie: muna, body: putAttempt });
  check("استبدال القاعدة بـ PUT لا يمسح روابط OAuth", put.status === 200 && (await storage.getDatabase()).classroomLinks.length === 1, put.status);
  const putInstr = await call(stateRoute.PUT, "PUT", "/api/state", { cookie: sami, body: putAttempt });
  check("PUT للمدرس ⇒ 403", putInstr.status === 403);

  // تعطّل Google
  classroom.setClassroomFetch((async () => new Response("{}", { status: 403 })) as typeof fetch);
  const gDenied = await call(classroomRoute.GET, "GET", "/api/integrations/classroom", { cookie: sami });
  check("رفض Google (403) ⇒ رسالة واضحة بلا انهيار", gDenied.status === 200 && gDenied.json.courses.length === 0 && String(gDenied.json.providerError).includes("Google"), gDenied.json);
  const disconnect = await call(classroomRoute.POST, "POST", "/api/integrations/classroom", { cookie: sami, body: { action: "disconnect" } });
  check("إلغاء الربط يحذف الرموز", disconnect.status === 200 && (await storage.getDatabase()).classroomLinks.length === 0);
  classroom.setClassroomFetch(null);
  check("paginateText تقسّم النص الطويل لصفحات ≤ 1800 حرف تقريباً", classroom.paginateText("عنوان", Array.from({ length: 12 }, (_, i) => `فقرة رقم ${i} ${"ن".repeat(400)}`).join("\n\n")).every((page, _i, all) => page.length <= 2300 && all.length > 1));
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  check("إزالة المفاتيح ⇒ عودة إلى الجسر", classroom.classroomMode() === "bridge");

  /* ════════════ 6) الترحيل والأمان ════════════ */
  section("6) ترحيل المخطط 3 → 5 والتقوية الأمنية");
  const legacy = JSON.parse(JSON.stringify(seed.createSeedDatabase(new Date("2026-03-01T00:00:00Z")))) as Record<string, any>;
  delete legacy.notifications;
  delete legacy.classroomSyncs;
  delete legacy.classroomLinks;
  delete legacy.liveQuizzes;
  delete legacy.attendance;
  delete legacy.anonQuestions;
  delete legacy.messages;
  legacy.meta.schemaVersion = 3;
  const migrated = storage.migrateStored(legacy);
  check("قاعدة بالمخطط 3 تُرحَّل إلى 11 بمصفوفات فارغة", migrated !== null && migrated.meta.schemaVersion === seed.SCHEMA_VERSION && seed.SCHEMA_VERSION === 11 && migrated.liveQuizzes.length === 0 && migrated.attendance.length === 0 && migrated.notifications.length === 0 && migrated.classroomSyncs.length === 0 && migrated.classroomLinks.length === 0);
  check("الترحيل يحفظ الحسابات وسائر البيانات", migrated !== null && migrated.users.length === legacy.users.length && migrated.students.length === legacy.students.length);
  check("القاعدة المرحَّلة سليمة", migrated !== null && integrity.validateDatabase(migrated).errors === 0);
  const legacyV2 = JSON.parse(JSON.stringify(seed.createSeedDatabase(new Date("2026-03-01T00:00:00Z")))) as Record<string, any>;
  delete legacyV2.notifications;
  delete legacyV2.classroomSyncs;
  delete legacyV2.classroomLinks;
  delete legacyV2.liveQuizzes;
  delete legacyV2.attendance;
  delete legacyV2.anonQuestions;
  delete legacyV2.messages;
  legacyV2.users = [];
  legacyV2.meta.schemaVersion = 2;
  const migratedV2 = storage.migrateStored(legacyV2);
  check("المخطط 2 يُرحَّل (حسابات العرض + مصفوفات المرحلة 6)", migratedV2 !== null && migratedV2.users.some((u: { demo?: boolean }) => u.demo === true) && Array.isArray(migratedV2.notifications) && migratedV2.meta.schemaVersion === seed.SCHEMA_VERSION);
  const legacyV4 = JSON.parse(JSON.stringify(seed.createSeedDatabase(new Date("2026-03-01T00:00:00Z")))) as Record<string, any>;
  delete legacyV4.liveQuizzes;
  delete legacyV4.attendance;
  delete legacyV4.anonQuestions;
  delete legacyV4.messages;
  legacyV4.meta.schemaVersion = 4;
  const migratedV4 = storage.migrateStored(legacyV4);
  check("المخطط 4 يُرحَّل إلى 6 (كويز مباشر وحضور فارغان) ويحفظ التنبيهات", migratedV4 !== null && migratedV4.liveQuizzes.length === 0 && migratedV4.attendance.length === 0 && migratedV4.meta.schemaVersion === seed.SCHEMA_VERSION && integrity.validateDatabase(migratedV4).errors === 0);
  const legacyV5 = JSON.parse(JSON.stringify(seed.createSeedDatabase(new Date("2026-03-01T00:00:00Z")))) as Record<string, any>;
  delete legacyV5.anonQuestions;
  delete legacyV5.messages;
  legacyV5.meta.schemaVersion = 5;
  const migratedV5 = storage.migrateStored(legacyV5);
  check("المخطط 5 يُرحَّل إلى 6 (أسئلة مجهولة ورسائل فارغتان)", migratedV5 !== null && migratedV5.anonQuestions.length === 0 && migratedV5.messages.length === 0 && migratedV5.meta.schemaVersion === seed.SCHEMA_VERSION && integrity.validateDatabase(migratedV5).errors === 0);
  legacy.meta.schemaVersion = 1;
  check("مخطط قديم جداً أو تالف ⇒ null (إعادة توليد)", storage.migrateStored(legacy) === null && storage.migrateStored({ meta: {} }) === null && storage.migrateStored(null) === null);
  check("تحقق الشكل يرفض قاعدة بلا مصفوفات المرحلة 6", !storage.isDatabaseShape(legacy) && storage.isDatabaseShape(seed.createSeedDatabase(new Date())));
  check("APP_VERSION مطابق لـ package.json", seed.APP_VERSION === JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")).version);

  const reset = await call(stateRoute.POST, "POST", "/api/state", { cookie: sami, body: { action: "reset" } });
  const resetStudent = await call(stateRoute.POST, "POST", "/api/state", { cookie: layan, body: { action: "reset" } });
  const resetAnon = await call(stateRoute.POST, "POST", "/api/state", { body: { action: "reset" } });
  check("reset: المدرس 403 والطالب 403 ومجهول 401", reset.status === 403 && resetStudent.status === 403 && resetAnon.status === 401, [reset.status, resetStudent.status, resetAnon.status]);
  const resetQa = await call(stateRoute.POST, "POST", "/api/state", { cookie: muna, body: { action: "reset" } });
  check("reset: ضمان الجودة 200 وتعود بيانات الانطلاق (بلا تنبيهات ولا روابط)", resetQa.status === 200 && (await storage.getDatabase()).notifications.length === 0 && (await storage.getDatabase()).classroomSyncs.length === 0);
  const resetToken = await call(stateRoute.POST, "POST", "/api/state", { headers: adminHeaders, body: { action: "reset" } });
  check("reset: رمز EDUMASTER_ADMIN_TOKEN 200", resetToken.status === 200);
  check("القاعدة بعد reset سليمة بالمخطط 6", integrity.validateDatabase(await storage.getDatabase()).errors === 0 && (await storage.getDatabase()).meta.schemaVersion === seed.SCHEMA_VERSION);
  const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
  check(".env.example يوثّق EDUMASTER_SESSION_SECRET وGOOGLE_CLIENT_ID/SECRET وEDUMASTER_ADMIN_TOKEN", ["EDUMASTER_SESSION_SECRET=", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "EDUMASTER_ADMIN_TOKEN="].every((key) => envExample.includes(key)));

  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${"─".repeat(48)}\nنجح: ${passed} | فشل: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
