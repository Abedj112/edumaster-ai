/**
 * فحص الحلقة المغلقة الكاملة للطالب عبر معالجات المسارات الحقيقية (بلا خادم):
 * محاضرة معتمدة ← حوار متعدد الجولات مع «مرشد» ← تشخيص رباعي الأبعاد مع استشهاد بالصفحات ←
 * خطة علاجية مخصصة ← أسئلة تحقق جديدة غير مكررة ← فرق الإتقان قبل/بعد ← تحديث درجة الخطر وفترة الثقة.
 * يعمل على بيانات العرض في مجلد مؤقت. التشغيل: npm run verify:cycle
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.EDUMASTER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "edumaster-cycle-"));
process.env.EDUMASTER_SEED = "demo";
process.env.EDUMASTER_SESSION_SECRET = "9f2c4b7a1e8d3f6a0b5c9d2e7f1a4b8c3d6e9f0a2b5c8d1e4f7a0b3c6d9e2f5a";
for (const key of ["EDUMASTER_STORAGE", "EDUMASTER_ADMIN_TOKEN", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]) delete process.env[key];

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

async function main(): Promise<void> {
  const { NextRequest } = await import("next/server");
  const auth = await import("../src/lib/auth");
  const storage = await import("../src/lib/db/storage");
  const demoRoute = await import("../src/app/api/auth/demo/route");
  const sessionRoute = await import("../src/app/api/student/session/route");
  const remedialRoute = await import("../src/app/api/student/remedial/route");
  const verificationRoute = await import("../src/app/api/student/verification/route");
  const overviewRoute = await import("../src/app/api/student/overview/route");
  const qaRoute = await import("../src/app/api/qa/route");
  const mapRoute = await import("../src/app/api/knowledge-map/route");

  let counter = 0;
  async function call(handler: unknown, method: string, url: string, cookie: string, body?: unknown): Promise<{ status: number; json: any }> {
    counter += 1;
    const headers: Record<string, string> = { host: "localhost:3000", cookie: `${auth.SESSION_COOKIE}=${cookie}`, "x-forwarded-for": `10.7.${counter >> 8 & 255}.${counter & 255}` };
    const init: Record<string, unknown> = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    if (method !== "GET") headers.origin = "http://localhost:3000";
    const response = await (handler as (r: unknown, c: unknown) => Promise<Response>)(new NextRequest(`http://localhost:3000${url}`, init as never), { params: Promise.resolve({}) });
    let json: any = {};
    try {
      json = JSON.parse(await response.text());
    } catch {
      json = {};
    }
    return { status: response.status, json };
  }
  async function login(accountId: string): Promise<string> {
    counter += 1;
    const response = await demoRoute.POST(new NextRequest("http://localhost:3000/api/auth/demo", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-forwarded-for": `10.6.${counter & 255}.1` },
      body: JSON.stringify({ accountId }),
    }) as never);
    const line = response.headers.getSetCookie().find((item) => item.startsWith(`${auth.SESSION_COOKIE}=`)) as string;
    return decodeURIComponent(line.split(";")[0]!.split("=")[1]!);
  }

  const student = await login("usr-demo-layan");
  const qa = await login("usr-demo-muna");
  const db0 = await storage.getDatabase();
  const studentId = "stu-layan";

  section("1) اختيار مفهوم معتمد بلا خطة مفتوحة");
  const student0 = db0.students.find((item) => item.id === studentId)!;
  const section0 = db0.sections.find((item) => student0.sectionIds.includes(item.id)) ?? db0.sections[0]!;
  const open = new Set(db0.remedialPlans.filter((plan) => plan.studentId === studentId && !["verified", "verification_failed"].includes(plan.status)).map((plan) => plan.conceptId));
  const candidates = db0.concepts.filter((concept) => concept.courseId === section0.courseId && !open.has(concept.id));
  check("يوجد مفهوم مرشّح", candidates.length > 0, { section: section0.id });

  let concept = candidates[0]!;
  let started: { status: number; json: any } | null = null;
  for (const candidate of candidates) {
    const attempt = await call(sessionRoute.POST, "POST", "/api/student/session", student, { action: "start", conceptId: candidate.id });
    if (attempt.status >= 200 && attempt.status < 300) {
      concept = candidate;
      started = attempt;
      break;
    }
  }
  check("بدء جلسة مرشد على مفهوم ضمن النطاق المعتمد", started !== null, started?.json);
  if (!started) return;
  const sessionId: string = (started.json.view?.session?.id ?? started.json.session?.id) as string;
  check("الجلسة تحمل معرّفاً", typeof sessionId === "string" && sessionId.length > 0);
  const approvedIds = new Set(db0.questions.filter((question) => question.approved).map((question) => question.id));
  const firstQuestion = started.json.view?.session?.messages?.find((message: any) => message.from === "nour");
  check("سؤال مرشد الأول موجود", Boolean(firstQuestion), started.json.view?.session?.messages);
  const sessionQuestionIds: string[] = (started.json.view?.session?.questionIds ?? started.json.view?.stages?.map((stage: any) => stage.questionId) ?? []).filter(Boolean);
  check("كل أسئلة الجلسة معتمدة (approved:true)", sessionQuestionIds.every((id) => approvedIds.has(id)), sessionQuestionIds);

  section("2) حوار متعدد الجولات (إجابات ضعيفة ثم إنهاء)");
  const weak = ["لا أعرف بالضبط، أظن أنه شيء له علاقة بالبيانات", "ربما هو نفس الفكرة السابقة لكن لا أتذكر التفاصيل", "لست متأكداً من كيفية تطبيقه في مثال عملي أو تحليله", "لا أستطيع الربط بينه وبين المفاهيم الأخرى في المحاضرة"];
  let rounds = 0;
  let lastView: any = started.json.view;
  for (const text of weak) {
    const reply = await call(sessionRoute.POST, "POST", "/api/student/session", student, { action: "answer", sessionId, text });
    if (reply.status !== 200) {
      check(`الجولة ${rounds + 1} تُقبل`, reply.status === 409, reply.json);
      break;
    }
    rounds += 1;
    lastView = reply.json.view ?? lastView;
    const quoted = JSON.stringify(reply.json);
    check(`الجولة ${rounds}: لا NaN/Infinity في الرد`, !/NaN|Infinity/.test(quoted));
    if (lastView?.session?.status && lastView.session.status !== "active") break;
  }
  check("تمت جولة حوار واحدة على الأقل", rounds >= 1, rounds);
  if (lastView?.session?.status === "active") {
    const ended = await call(sessionRoute.POST, "POST", "/api/student/session", student, { action: "end", sessionId });
    check("الإنهاء المبكر يُنتج تشخيصاً", ended.status === 200, ended.json);
    lastView = ended.json.view ?? lastView;
  }

  section("3) التشخيص الرباعي مع استشهاد بالصفحات");
  const final = await call(sessionRoute.GET, "GET", `/api/student/session?sessionId=${sessionId}`, student);
  const diagnosis = final.json.view?.diagnosis ?? final.json.diagnosis ?? lastView?.diagnosis;
  check("التشخيص موجود بعد انتهاء الجلسة", Boolean(diagnosis), Object.keys(final.json.view ?? final.json));
  if (diagnosis) {
    const dims = diagnosis.dimensions ?? diagnosis.evidence ?? [];
    const kinds = new Set(dims.map((item: any) => item.dimension ?? item.gap));
    check("تغطية الأبعاد الأربعة (concept_misunderstanding/weak_linking/weak_application/analysis_difficulty) أو ما قُيِّم منها", kinds.size >= 1 && [...kinds].every((kind) => ["concept_misunderstanding", "weak_linking", "weak_application", "analysis_difficulty"].includes(kind as string)), [...kinds]);
    const scores = dims.map((item: any) => item.score).filter((value: unknown) => value !== null && value !== undefined);
    check("درجات الأبعاد أعداد محدودة 0–100", scores.every((value: number) => Number.isFinite(value) && value >= 0 && value <= 100), scores);
    const cited = JSON.stringify(diagnosis);
    check("التشخيص يحيل إلى صفحات من المحاضرة (page)", /page|صفحة|الصفحة/.test(cited), cited.slice(0, 300));
    const approvedRange = concept.keyPoints.map((point) => point.page);
    const pagesInDiagnosis = [...cited.matchAll(/"page"\s*:\s*(\d+)/g)].map((match) => Number(match[1]));
    check("الصفحات المستشهد بها ضمن صفحات المفهوم المعتمدة", pagesInDiagnosis.every((page) => approvedRange.includes(page)), { pagesInDiagnosis, approvedRange });
  }

  section("4) الخطة العلاجية المخصصة");
  const dbAfter = await storage.getDatabase();
  const plan = dbAfter.remedialPlans.find((item) => item.studentId === studentId && item.conceptId === concept.id && !["verified", "verification_failed"].includes(item.status));
  check("أُنشئت خطة علاجية للمفهوم", Boolean(plan));
  if (!plan) return;
  const planView = await call(remedialRoute.GET, "GET", `/api/student/remedial?planId=${plan.id}`, student);
  check("الخطة تُقرأ وفيها خطوات بمحتوى", planView.status === 200 && (planView.json.plan?.steps ?? []).length > 0 && planView.json.plan.steps.every((step: any) => step.content), planView.json);
  const stepIds = (planView.json.plan?.steps ?? []).map((step: any) => step.id);
  check("خطوات الخطة بلا تكرار", new Set(stepIds).size === stepIds.length);

  const early = await call(verificationRoute.POST, "POST", "/api/student/verification", student, { action: "start", planId: plan.id });
  check("التحقق قبل إكمال الخطوات مرفوض (409/400)", [400, 409].includes(early.status), early.status);

  for (let guard = 0; guard < 20; guard += 1) {
    const current = (await call(remedialRoute.GET, "GET", `/api/student/remedial?planId=${plan.id}`, student)).json.plan;
    const next = (current?.steps ?? []).find((step: any) => !step.completed);
    if (!next) break;
    const fullConcept = dbAfter.concepts.find((item) => item.id === next.conceptId) ?? concept;
    const payload: Record<string, unknown> = { action: "complete_step", planId: plan.id, stepId: next.id };
    if (next.kind === "check_question") payload.choice = fullConcept.checkQuestion.answerIndex;
    else payload.response = `${fullConcept.title}: ${fullConcept.keyPoints.map((point) => point.text).join(" ")}`.slice(0, 1500);
    const done = await call(remedialRoute.POST, "POST", "/api/student/remedial", student, payload);
    if (done.status !== 200 || done.json.accepted === false) {
      check(`الخطوة ${next.id} تُقبل`, false, done.json);
      break;
    }
  }
  const planDone = (await call(remedialRoute.GET, "GET", `/api/student/remedial?planId=${plan.id}`, student)).json.plan;
  check("اكتملت كل الخطوات وحالة الخطة completed", planDone?.steps?.every((step: any) => step.completed) && planDone.status === "completed", planDone?.status);

  section("5) إعادة التحقق بأسئلة جديدة وقياس الأثر");
  const dbBefore = await storage.getDatabase();
  const priorQuestionIds = new Set(dbBefore.attempts.filter((attempt) => attempt.studentId === studentId && attempt.conceptId === concept.id && attempt.phase !== "verification").map((attempt) => attempt.questionId));
  const masteryBefore = dbBefore.mastery.find((record) => record.studentId === studentId && record.conceptId === concept.id)?.lastScore ?? null;
  const start = await call(verificationRoute.POST, "POST", "/api/student/verification", student, { action: "start", planId: plan.id });
  if (start.status === 409) {
    check("غياب أسئلة تحقق جديدة معتمدة ⇒ 409 وإشعار المدرس (لا يُعرض سؤال غير معتمد)", Boolean(start.json.waitingForTeacher), start.json);
    const drafts = (await storage.getDatabase()).questions.filter((question) => !question.approved);
    check("أُنشئت مسودات صيغ جديدة بانتظار الاعتماد", drafts.length > 0);
  } else {
    check("بدء التحقق ينجح", start.status === 200, start.json);
    const questions: any[] = start.json.questions ?? [];
    check("أسئلة التحقق غير مكررة مع أسئلة الحوار", questions.every((question) => !priorQuestionIds.has(question.questionId)), questions.map((question) => question.questionId));
    check("كلها معتمدة ومن بنك الأسئلة", questions.length > 0 && questions.every((question) => dbBefore.questions.find((item) => item.id === question.questionId)?.approved === true));
    const answers = questions.map((question) => ({ questionId: question.questionId, answer: `${concept.title}: ${concept.keyPoints.map((point) => point.text).join(" ")} مثال تطبيقي وربط بالمفاهيم السابقة وتحليل للسبب والنتيجة.`.slice(0, 1800), durationSec: 90 }));
    const submitted = await call(verificationRoute.POST, "POST", "/api/student/verification", student, { action: "submit", planId: plan.id, answers });
    check("إرسال إجابات التحقق ينجح", submitted.status === 200, submitted.json);
    const result = submitted.json.verification;
    if (result) {
      check("قبل/بعد/دلتا محدودة وبلا NaN", [result.before?.score, result.after?.score, result.delta].every((value: unknown) => Number.isFinite(value as number)), result);
      check("delta = after − before", Math.abs(result.delta - (result.after.score - result.before.score)) < 0.51, result);
      const dbDone = await storage.getDatabase();
      const masteryAfter = dbDone.mastery.find((record) => record.studentId === studentId && record.conceptId === concept.id)?.lastScore ?? null;
      check("سجل الإتقان يعكس درجة «بعد» من التحقق", masteryAfter !== null && Math.abs(masteryAfter - result.after.score) < 1, { masteryBefore, masteryAfter, after: result.after.score });
      const again = await call(verificationRoute.POST, "POST", "/api/student/verification", student, { action: "submit", planId: plan.id, answers });
      check("إعادة إرسال التحقق لخطة منتهية مرفوضة", again.status >= 400, again.status);
    }
  }

  section("6) الخريطة المعرفية ولوحة الجودة بعد الدورة");
  const overview = await call(overviewRoute.GET, "GET", "/api/student/overview", student);
  check("نظرة الطالب بلا NaN", overview.status === 200 && !/NaN|Infinity/.test(JSON.stringify(overview.json)));
  const map = await call(mapRoute.GET, "GET", "/api/knowledge-map", student);
  check("الخريطة المعرفية للطالب بلا NaN", map.status === 200 && !/NaN|Infinity/.test(JSON.stringify(map.json)), map.status);
  const dash = await call(qaRoute.GET, "GET", "/api/qa", qa);
  check("لوحة الجودة تُبنى", dash.status === 200, dash.status);
  const risk: any[] = dash.json.risk ?? [];
  check("riskScore محدود 0–1 وفترة الثقة منطقية", risk.length > 0 && risk.every((row) => Number.isFinite(row.riskScore) && row.riskScore >= 0 && row.riskScore <= 1 && row.confidenceInterval.lower <= row.riskScore + 1e-9 && row.confidenceInterval.upper >= row.riskScore - 1e-9 && row.confidenceInterval.lower >= 0 && row.confidenceInterval.upper <= 1), risk.slice(0, 2));
  check("لوحة الجودة بلا NaN/Infinity", !/NaN|Infinity/.test(JSON.stringify(dash.json)));

  console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
