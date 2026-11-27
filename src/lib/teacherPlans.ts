/**
 * الخطط العلاجية المقترحة للمدرس نفسه (بالذكاء الاصطناعي مع بديل قواعدي محلي).
 *
 * التدفق: تحليل أداء مجموعة المدرس (إتقان المفاهيم + تشخيص الفجوات + نتائج الكويزات + الغياب) ← صياغة مقترحات
 * بأدلة رقمية ← (اختياري) تحسين الصياغة بنموذج Gemini دون إرسال أسماء أو معرّفات طلبة ← يعدّلها المدرس ويعتمدها
 * ويطبّقها فتصل الطلبة المستهدفين كإشعارات شخصية. لا يصل شيء للطلبة قبل التطبيق، ولا تُكتب خطة لمجموعة غير مملوكة للمدرس.
 */

import { createHash, randomBytes } from "node:crypto";

import { callModelDetailed, parseJsonLoose, type AiConfig } from "@/lib/aiEngine";
import { S, type JsonSchema } from "@/lib/aiSchema";
import { assertWritableSection } from "@/lib/groupState";
import { ownedSection } from "@/lib/liveQuiz";
import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import {
  GAP_TYPES,
  TEACHER_PLAN_ACTION_KINDS,
  type EduMasterDatabase,
  type GapType,
  type ID,
  type Section,
  type TeacherPlan,
  type TeacherPlanAction,
  type TeacherPlanActionKind,
  type TeacherPlanEvidence,
} from "@/types/edumaster";

export const PLAN_TITLE_MAX = 120;
export const PLAN_SUMMARY_MAX = 500;
export const PLAN_NOTE_MAX = 600;
export const PLAN_ACTION_TITLE_MAX = 120;
export const PLAN_ACTION_DETAIL_MAX = 400;
export const PLAN_ACTIONS_MAX = 6;
/** أقصى عدد خطط تُقترح في المرة الواحدة. */
export const PLANS_PER_RUN = 4;
/** الحد الأقصى للخطط المحفوظة لكل مجموعة (الأقدم المعالَجة تُحذف أولاً). */
export const PLANS_KEEP_PER_SECTION = 40;

export { ACTION_KIND_LABELS } from "@/lib/teacherPlanLabels";

const GAP_ADVICE: Record<GapType, { label: string; tip: string }> = {
  concept_misunderstanding: { label: "سوء فهم المفهوم", tip: "ابدأ بتعريف مبسّط ثم مثال ومثال مضاد يوضّح الخطأ الشائع." },
  weak_linking: { label: "ضعف الربط بالمفاهيم السابقة", tip: "ارسم خريطة قصيرة تربط المفهوم بمتطلباته السابقة قبل الشرح." },
  weak_application: { label: "ضعف التطبيق", tip: "حُلّ مثالين تطبيقيين خطوة بخطوة ثم اطلب من الطلبة مثالاً ثالثاً بأنفسهم." },
  analysis_difficulty: { label: "صعوبة التحليل", tip: "درّبهم على تحليل السبب والنتيجة بأسئلة «لماذا» و«ماذا لو» على حالة واحدة." },
};

const PCT = (value: number): string => `${Math.round(value)}%`;

/* ════════════════════ التحليل ════════════════════ */

export interface ConceptInsight {
  conceptId: ID;
  title: string;
  assessed: number;
  belowIds: ID[];
  average: number;
  gaps: Record<GapType, number>;
  pages: number[];
}

export interface SectionInsights {
  sectionId: ID;
  courseId: ID;
  memberCount: number;
  concepts: ConceptInsight[];
  /** طلبة دون الإتقان في مفهومين فأكثر (أو لديهم فجوتان مفتوحتان) مرتَّبون بالأشد تعثراً. */
  struggling: Array<{ studentId: ID; belowCount: number; concepts: ID[] }>;
  quiz: {
    quizCount: number;
    answers: number;
    accuracy: number | null;
    weakQuestions: Array<{ quizTitle: string; text: string; accuracy: number; answers: number; missedBy: ID[] }>;
    weakStudentIds: ID[];
  };
  attendance: { lectures: number; atRisk: Array<{ studentId: ID; absences: number }>; averageRate: number | null };
}

const BELOW = 60;

export function analyzeSection(db: EduMasterDatabase, section: Section): SectionInsights {
  const members = new Set(section.studentIds);
  const conceptById = new Map(db.concepts.map((concept) => [concept.id, concept] as const));

  /* المفاهيم: من تقل درجته الأخيرة عن 60 أو حالته «فجوة». */
  const perConcept = new Map<ID, { scores: number[]; below: Set<ID> }>();
  for (const record of db.mastery) {
    if (record.courseId !== section.courseId || !members.has(record.studentId) || record.status === "unassessed") continue;
    const entry = perConcept.get(record.conceptId) ?? { scores: [], below: new Set<ID>() };
    entry.scores.push(record.lastScore);
    if (record.lastScore < BELOW || record.status === "gap") entry.below.add(record.studentId);
    perConcept.set(record.conceptId, entry);
  }
  const concepts: ConceptInsight[] = [];
  for (const [conceptId, entry] of perConcept) {
    const concept = conceptById.get(conceptId);
    if (!concept) continue;
    const gaps = Object.fromEntries(GAP_TYPES.map((gap) => [gap, 0])) as Record<GapType, number>;
    const pages = new Set<number>();
    for (const diagnosis of db.diagnoses) {
      if (diagnosis.conceptId !== conceptId || diagnosis.resolved || !members.has(diagnosis.studentId)) continue;
      gaps[diagnosis.primaryGap] += 1;
      for (const page of diagnosis.pages ?? []) pages.add(page);
    }
    concepts.push({
      conceptId,
      title: concept.title,
      assessed: entry.scores.length,
      belowIds: [...entry.below],
      average: entry.scores.reduce((sum, value) => sum + value, 0) / entry.scores.length,
      gaps,
      pages: [...pages].sort((a, b) => a - b).slice(0, 6),
    });
  }
  concepts.sort((a, b) => b.belowIds.length - a.belowIds.length || a.average - b.average);
  const belowByStudent = new Map<ID, ID[]>();
  for (const concept of concepts) for (const studentId of concept.belowIds) belowByStudent.set(studentId, [...(belowByStudent.get(studentId) ?? []), concept.conceptId]);
  const struggling = [...belowByStudent]
    .filter(([, list]) => list.length >= 2)
    .map(([studentId, list]) => ({ studentId, belowCount: list.length, concepts: list }))
    .sort((a, b) => b.belowCount - a.belowCount);

  /* الكويزات: دقة كل سؤال وكل طالب. */
  const quizzes = db.liveQuizzes.filter((quiz) => quiz.sectionId === section.id && quiz.status !== "draft");
  const perStudent = new Map<ID, { right: number; total: number }>();
  const weakQuestions: SectionInsights["quiz"]["weakQuestions"] = [];
  let totalAnswers = 0;
  let totalRight = 0;
  for (const quiz of quizzes) {
    for (const question of quiz.questions) {
      const answers = quiz.answers.filter((answer) => answer.questionId === question.id && members.has(answer.studentId));
      if (answers.length === 0) continue;
      const right = answers.filter((answer) => answer.correct).length;
      totalAnswers += answers.length;
      totalRight += right;
      for (const answer of answers) {
        const stat = perStudent.get(answer.studentId) ?? { right: 0, total: 0 };
        stat.total += 1;
        if (answer.correct) stat.right += 1;
        perStudent.set(answer.studentId, stat);
      }
      const accuracy = (right / answers.length) * 100;
      if (answers.length >= 3 && accuracy < 50) weakQuestions.push({ quizTitle: quiz.title, text: question.text, accuracy, answers: answers.length, missedBy: answers.filter((answer) => !answer.correct).map((answer) => answer.studentId) });
    }
  }
  weakQuestions.sort((a, b) => a.accuracy - b.accuracy || b.answers - a.answers);
  const weakStudentIds = [...perStudent].filter(([, stat]) => stat.total >= 4 && stat.right / stat.total < 0.5).map(([id]) => id);

  /* الغياب: الغائب والمتأخر كلاهما غياب (قاعدة Excel). */
  const sheets = db.attendance.filter((sheet) => sheet.sectionId === section.id);
  const absences = new Map<ID, number>();
  let presentMarks = 0;
  let totalMarks = 0;
  for (const sheet of sheets) {
    for (const mark of sheet.marks) {
      if (!members.has(mark.studentId)) continue;
      totalMarks += 1;
      if (mark.status === "present") presentMarks += 1;
      else absences.set(mark.studentId, (absences.get(mark.studentId) ?? 0) + 1);
    }
  }
  const atRisk = [...absences]
    .filter(([, count]) => count >= 2 && count / Math.max(sheets.length, 1) >= 0.25)
    .map(([studentId, count]) => ({ studentId, absences: count }))
    .sort((a, b) => b.absences - a.absences);

  return {
    sectionId: section.id,
    courseId: section.courseId,
    memberCount: section.studentIds.length,
    concepts,
    struggling,
    quiz: { quizCount: quizzes.length, answers: totalAnswers, accuracy: totalAnswers > 0 ? (totalRight / totalAnswers) * 100 : null, weakQuestions: weakQuestions.slice(0, 5), weakStudentIds },
    attendance: { lectures: sheets.length, atRisk, averageRate: totalMarks > 0 ? (presentMarks / totalMarks) * 100 : null },
  };
}

/* ════════════════════ المقترحات القواعدية ════════════════════ */

export interface PlanDraft {
  theme: string;
  title: string;
  summary: string;
  focusConceptIds: ID[];
  targetStudentIds: ID[];
  actions: Array<Pick<TeacherPlanAction, "kind" | "title" | "detail">>;
  evidence: TeacherPlanEvidence[];
}

export function buildRuleDrafts(db: EduMasterDatabase, insights: SectionInsights): PlanDraft[] {
  const drafts: PlanDraft[] = [];
  const minBelow = Math.max(2, Math.ceil(insights.memberCount * 0.25));

  for (const concept of insights.concepts.filter((item) => item.belowIds.length >= 2 && (item.belowIds.length >= minBelow || item.average < 60)).slice(0, 2)) {
    const dominant = (Object.entries(concept.gaps) as Array<[GapType, number]>).sort((a, b) => b[1] - a[1])[0];
    const advice = dominant && dominant[1] > 0 ? GAP_ADVICE[dominant[0]] : null;
    const pages = concept.pages.length > 0 ? ` (ص. ${concept.pages.join("، ")})` : "";
    drafts.push({
      theme: `concept:${concept.conceptId}`,
      title: `إعادة شرح «${concept.title}»`,
      summary: `${concept.belowIds.length} من ${concept.assessed} طلبة مُقيَّمين دون مستوى الإتقان في «${concept.title}»${advice ? `، وأبرز فجوة: ${advice.label}` : ""}. يُقترح تخصيص وقت قصير لإعادة الشرح ثم تدريب علاجي.`,
      focusConceptIds: [concept.conceptId],
      targetStudentIds: concept.belowIds,
      actions: [
        { kind: "reteach", title: `أعد شرح «${concept.title}» في أول 10 دقائق من المحاضرة القادمة`, detail: `${advice?.tip ?? "اعرض المفهوم بمثال جديد ثم اطلب من الطلبة تلخيصه بكلماتهم."}${pages}` },
        { kind: "practice", title: "كلّف الطلبة المستهدفين بتدريب علاجي قصير", detail: `اطلب من كل طالب ينقصه المفهوم إتمام خطته العلاجية في «مرشد» ثم إعادة التحقق قبل المحاضرة التالية.` },
        { kind: "outreach", title: "تواصل مع من لم يتحسن بعد التدريب", detail: "راسل من لم تنجح إعادة تحققه برسالة شخصية تعرض عليه موعداً للمراجعة." },
      ],
      evidence: [
        { label: "طلبة دون الإتقان", value: `${concept.belowIds.length} من ${concept.assessed}` },
        { label: "متوسط درجات المفهوم", value: PCT(concept.average) },
        ...(dominant && dominant[1] > 0 ? [{ label: "أكثر الفجوات تكراراً", value: `${GAP_ADVICE[dominant[0]].label} (${dominant[1]})` }] : []),
      ],
    });
  }

  if (insights.struggling.length > 0) {
    const titles = (ids: ID[]): string => ids.slice(0, 3).map((id) => `«${db.concepts.find((concept) => concept.id === id)?.title ?? id}»`).join("، ");
    const worst = insights.struggling[0]!;
    drafts.push({
      theme: "support",
      title: "دعم فردي للطلبة الأكثر تعثراً",
      summary: `${insights.struggling.length} طلبة دون مستوى الإتقان في مفهومين أو أكثر. هؤلاء لا تكفيهم إعادة شرح جماعية؛ يفيدهم تواصل شخصي ومسار علاجي مركّز.`,
      focusConceptIds: [...new Set(insights.struggling.flatMap((item) => item.concepts))].slice(0, 4),
      targetStudentIds: insights.struggling.map((item) => item.studentId),
      actions: [
        { kind: "outreach", title: "راسل كل طالب برسالة شخصية تحدد له مفاهيمه الأضعف", detail: `أكثرهم تعثراً متعثر في ${worst.belowCount} مفاهيم، منها ${titles(worst.concepts)}.` },
        { kind: "practice", title: "اطلب إتمام الخطة العلاجية في «مرشد» خلال أسبوع", detail: "ثم راجع نتائج إعادة التحقق في لوحة المجموعة." },
        { kind: "reteach", title: "خصّص ساعة مكتبية قصيرة للمجموعة المتعثرة", detail: "اجعلها بعد المحاضرة مباشرة ليسهل الحضور." },
      ],
      evidence: [
        { label: "طلبة متعثرون في مفهومين فأكثر", value: `${insights.struggling.length} من ${insights.memberCount}` },
        { label: "أكبر عدد مفاهيم متعثر فيها طالب", value: String(worst.belowCount) },
      ],
    });
  }

  if (insights.quiz.weakQuestions.length > 0) {
    const targets = new Set<ID>(insights.quiz.weakStudentIds);
    for (const question of insights.quiz.weakQuestions) for (const id of question.missedBy) targets.add(id);
    drafts.push({
      theme: "quiz",
      title: "مراجعة الأسئلة الأضعف في الكويزات",
      summary: `${insights.quiz.weakQuestions.length} أسئلة في الكويزات أجاب عنها أقل من نصف الطلبة بشكل صحيح${insights.quiz.accuracy !== null ? ` (الدقة العامة ${PCT(insights.quiz.accuracy)})` : ""}. راجعها مع المجموعة بدل المرور السريع عليها.`,
      focusConceptIds: [],
      targetStudentIds: [...targets],
      actions: [
        { kind: "quiz_review", title: "اعرض أضعف الأسئلة ونقاش الخيار الصحيح", detail: insights.quiz.weakQuestions.slice(0, 3).map((question) => `«${question.text.slice(0, 70)}» (${PCT(question.accuracy)})`).join(" · ") },
        { kind: "practice", title: "أعد طرح سؤالين مشابهين كاستطلاع سريع", detail: "استخدم الاستطلاع المباشر لقياس التحسن فوراً بعد المراجعة." },
      ],
      evidence: [
        { label: "أسئلة ضعيفة (<50%)", value: String(insights.quiz.weakQuestions.length) },
        { label: "إجابات محلَّلة", value: String(insights.quiz.answers) },
        ...(insights.quiz.weakStudentIds.length > 0 ? [{ label: "طلبة بدقة أقل من 50%", value: String(insights.quiz.weakStudentIds.length) }] : []),
      ],
    });
  }

  if (insights.attendance.atRisk.length > 0) {
    drafts.push({
      theme: "attendance",
      title: "متابعة الطلبة المتغيّبين",
      summary: `${insights.attendance.atRisk.length} طلبة تجاوز غيابهم (مع المتأخر) ربع المحاضرات المسجَّلة${insights.attendance.averageRate !== null ? `، ومتوسط الحضور في المجموعة ${PCT(insights.attendance.averageRate)}` : ""}. التواصل المبكر يمنع تراكم الفجوات.`,
      focusConceptIds: [],
      targetStudentIds: insights.attendance.atRisk.map((item) => item.studentId),
      actions: [
        { kind: "attendance_followup", title: "راسل كل طالب متغيّب برسالة فردية", detail: "اسأل عن السبب واعرض عليه المادة الفائتة وملخص المحاضرات التي لم يحضرها." },
        { kind: "outreach", title: "حدد موعد مراجعة قصير لمن غاب أكثر من ثلاث محاضرات", detail: "اجعل المراجعة قبل الاختبار القادم بوقت كافٍ." },
      ],
      evidence: [
        { label: "طلبة معرّضون بسبب الغياب", value: String(insights.attendance.atRisk.length) },
        { label: "المحاضرات المسجَّلة", value: String(insights.attendance.lectures) },
        { label: "أكثر غياب لطالب", value: String(insights.attendance.atRisk[0]?.absences ?? 0) },
      ],
    });
  }
  void db;
  return drafts.slice(0, PLANS_PER_RUN);
}

/* ════════════════════ تحسين الصياغة بالنموذج (بلا بيانات شخصية) ════════════════════ */

const PLANNER_SYSTEM =
  "أنت مستشار تدريس جامعي يساعد مدرساً على علاج ضعف مجموعته. تصلك مقترحات خطط مبنية على أرقام فعلية. " +
  "أعد صياغة كل خطة بالعربية الواضحة والعملية دون اختلاق أرقام أو أسماء، وبلا أي معلومة شخصية عن طالب. " +
  "اجعل كل إجراء قابلاً للتنفيذ خلال محاضرة أو أسبوع. أجب بصيغة JSON فقط وفق المخطط.";

const PLANNER_SCHEMA: JsonSchema = S.obj({
  plans: S.arr(
    S.obj({
      index: S.int("رقم الخطة كما وصلك"),
      title: S.str("عنوان قصير"),
      summary: S.str("ملخص من جملتين"),
      actions: S.arr(S.obj({ kind: S.oneOf(TEACHER_PLAN_ACTION_KINDS), title: S.str(), detail: S.str() }), { minItems: 1, maxItems: PLAN_ACTIONS_MAX }),
    }),
    { minItems: 1, maxItems: PLANS_PER_RUN },
  ),
});

function cleanLine(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return text.length >= 2 ? text.slice(0, max) : null;
}

/** يدمج صياغة النموذج في المسودات بعد التحقق الصارم؛ أي خلل في عنصر يُبقي صياغته القواعدية. */
export function mergeAiText(drafts: PlanDraft[], payload: unknown): { drafts: PlanDraft[]; used: boolean } {
  const list = (payload as { plans?: unknown })?.plans;
  if (!Array.isArray(list)) return { drafts, used: false };
  let used = false;
  const merged = drafts.map((draft, index) => {
    const item = list.find((entry) => typeof entry === "object" && entry !== null && (entry as { index?: unknown }).index === index) as Record<string, unknown> | undefined;
    if (!item) return draft;
    const title = cleanLine(item.title, PLAN_TITLE_MAX);
    const summary = cleanLine(item.summary, PLAN_SUMMARY_MAX);
    const actions = Array.isArray(item.actions)
      ? item.actions
          .map((raw) => {
            const entry = raw as Record<string, unknown>;
            const kind = (TEACHER_PLAN_ACTION_KINDS as readonly string[]).includes(entry.kind as string) ? (entry.kind as TeacherPlanActionKind) : null;
            const actionTitle = cleanLine(entry.title, PLAN_ACTION_TITLE_MAX);
            const detail = cleanLine(entry.detail, PLAN_ACTION_DETAIL_MAX);
            return kind && actionTitle && detail ? { kind, title: actionTitle, detail } : null;
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .slice(0, PLAN_ACTIONS_MAX)
      : [];
    if (!title || !summary || actions.length === 0) return draft;
    used = true;
    return { ...draft, title, summary, actions };
  });
  return { drafts: merged, used };
}

export async function refineWithAi(drafts: PlanDraft[], config: AiConfig | null): Promise<{ drafts: PlanDraft[]; used: boolean; note: string | null }> {
  if (!config || drafts.length === 0) return { drafts, used: false, note: null };
  const prompt = drafts
    .map((draft, index) => `#${index} ${draft.title}\nالملخص: ${draft.summary}\nالأدلة: ${draft.evidence.map((item) => `${item.label}=${item.value}`).join("، ")}\nالإجراءات الحالية:\n${draft.actions.map((action) => `- (${action.kind}) ${action.title}: ${action.detail}`).join("\n")}`)
    .join("\n\n");
  try {
    const result = await callModelDetailed(config, { system: PLANNER_SYSTEM, user: prompt, schema: PLANNER_SCHEMA, tier: "deep", temperature: 0.3, maxTokens: 2200, timeoutMs: 25_000 });
    const merged = mergeAiText(drafts, parseJsonLoose(result.text));
    return { ...merged, note: merged.used ? null : "تعذّر قراءة رد النموذج فاستُخدمت الصياغة المحلية." };
  } catch {
    return { drafts, used: false, note: "تعذّر الاتصال بالنموذج فاستُخدمت الصياغة المحلية." };
  }
}

/* ════════════════════ التخزين ════════════════════ */

function fingerprintOf(draft: PlanDraft, sectionId: ID): string {
  const basis = JSON.stringify([sectionId, draft.theme, [...draft.targetStudentIds].sort(), draft.evidence.map((item) => item.value)]);
  return createHash("sha256").update(basis).digest("hex").slice(0, 20);
}

/** يضيف المسودات كخطط «مقترحة» (يتجاوز المكرر الذي لم يُهمَل، ويستبدل المقترح القديم لنفس المحور). */
export function storeDrafts(draft: EduMasterDatabase, teacherId: ID, section: Section, drafts: PlanDraft[], source: "ai" | "rules", now: Date = new Date()): TeacherPlan[] {
  const stamp = now.toISOString();
  const created: TeacherPlan[] = [];
  for (const item of drafts) {
    const fingerprint = `${item.theme}|${fingerprintOf(item, section.id)}`;
    /* نفس الأدلة والمستهدفين سبق اقتراحها (ولم تُهمَل) ⇒ لا تكرار. */
    if (draft.teacherPlans.some((plan) => plan.sectionId === section.id && plan.fingerprint === fingerprint && plan.status !== "dismissed")) continue;
    /* مقترح قديم لنفس المحور لم يُعدَّل ولم يُعتمد ⇒ يُستبدل بالأحدث (ما عدّله المدرس يُحفظ). */
    draft.teacherPlans = draft.teacherPlans.filter((plan) => !(plan.sectionId === section.id && plan.status === "suggested" && plan.editedAt === null && planTheme(plan) === item.theme));
    const plan: TeacherPlan = {
      id: `tpl-${randomBytes(6).toString("hex")}`,
      teacherId,
      sectionId: section.id,
      courseId: section.courseId,
      status: "suggested",
      source,
      title: item.title.slice(0, PLAN_TITLE_MAX),
      summary: item.summary.slice(0, PLAN_SUMMARY_MAX),
      focusConceptIds: item.focusConceptIds,
      targetStudentIds: item.targetStudentIds.filter((id) => section.studentIds.includes(id)),
      actions: item.actions.slice(0, PLAN_ACTIONS_MAX).map((action) => ({ id: `act-${randomBytes(4).toString("hex")}`, kind: action.kind, title: action.title.slice(0, PLAN_ACTION_TITLE_MAX), detail: action.detail.slice(0, PLAN_ACTION_DETAIL_MAX) })),
      evidence: item.evidence,
      teacherNote: "",
      fingerprint,
      createdAt: stamp,
      updatedAt: stamp,
      editedAt: null,
      approvedAt: null,
      appliedAt: null,
      appliedCount: 0,
      dismissedAt: null,
    };
    draft.teacherPlans.push(plan);
    created.push(plan);
  }
  /* سقف الحفظ: تُحذف الأقدم من المنتهية (مطبَّقة/مهملة) فقط. */
  const mine = draft.teacherPlans.filter((plan) => plan.sectionId === section.id);
  if (mine.length > PLANS_KEEP_PER_SECTION) {
    const removable = mine.filter((plan) => plan.status === "applied" || plan.status === "dismissed").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, mine.length - PLANS_KEEP_PER_SECTION);
    const drop = new Set(removable.map((plan) => plan.id));
    draft.teacherPlans = draft.teacherPlans.filter((plan) => !drop.has(plan.id));
  }
  return created;
}

function planTheme(plan: TeacherPlan): string {
  return plan.fingerprint.split("|")[0] ?? "";
}

/* ════════════════════ تعديل الخطة واعتمادها وتطبيقها ════════════════════ */

function ownedPlan(draft: EduMasterDatabase, teacherId: ID, planId: unknown): TeacherPlan {
  const plan = typeof planId === "string" ? draft.teacherPlans.find((item) => item.id === planId) : undefined;
  if (!plan) throw new ApiError("الخطة غير موجودة", 404);
  if (plan.teacherId !== teacherId) throw new ApiError("هذه الخطة ليست لك", 403, { code: "not_your_plan" });
  return plan;
}

function strictText(value: unknown, max: number, label: string, min = 1): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
  if (text.length < min) throw new ApiError(`${label} مطلوب`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

export interface PlanEdit {
  title?: unknown;
  summary?: unknown;
  teacherNote?: unknown;
  actions?: unknown;
  targetStudentIds?: unknown;
}

/** تعديل المدرس للخطة قبل التطبيق (العنوان، الملخص، ملاحظته، الإجراءات، المستهدفون). */
export function editPlan(draft: EduMasterDatabase, teacherId: ID, planId: unknown, edit: PlanEdit, now: Date = new Date()): TeacherPlan {
  const plan = ownedPlan(draft, teacherId, planId);
  if (plan.status === "applied") throw new ApiError("طُبِّقت هذه الخطة ولا يمكن تعديلها", 409, { code: "plan_applied" });
  const section = draft.sections.find((item) => item.id === plan.sectionId);
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  assertWritableSection(section);
  if (edit.title !== undefined) plan.title = strictText(edit.title, PLAN_TITLE_MAX, "عنوان الخطة", 3);
  if (edit.summary !== undefined) plan.summary = strictText(edit.summary, PLAN_SUMMARY_MAX, "ملخص الخطة", 3);
  if (edit.teacherNote !== undefined) plan.teacherNote = edit.teacherNote === "" || edit.teacherNote === null ? "" : strictText(edit.teacherNote, PLAN_NOTE_MAX, "الملاحظة");
  if (edit.actions !== undefined) {
    if (!Array.isArray(edit.actions) || edit.actions.length === 0 || edit.actions.length > PLAN_ACTIONS_MAX) throw new ApiError(`الإجراءات من 1 إلى ${PLAN_ACTIONS_MAX}`, 400);
    plan.actions = edit.actions.map((raw) => {
      if (typeof raw !== "object" || raw === null) throw new ApiError("إجراء غير صالح", 400);
      const entry = raw as Record<string, unknown>;
      if (!(TEACHER_PLAN_ACTION_KINDS as readonly string[]).includes(entry.kind as string)) throw new ApiError("نوع الإجراء غير صالح", 400);
      const previous = typeof entry.id === "string" ? plan.actions.find((action) => action.id === entry.id) : undefined;
      return { id: previous?.id ?? `act-${randomBytes(4).toString("hex")}`, kind: entry.kind as TeacherPlanActionKind, title: strictText(entry.title, PLAN_ACTION_TITLE_MAX, "عنوان الإجراء", 2), detail: strictText(entry.detail, PLAN_ACTION_DETAIL_MAX, "تفاصيل الإجراء", 2) };
    });
  }
  if (edit.targetStudentIds !== undefined) {
    if (!Array.isArray(edit.targetStudentIds) || !edit.targetStudentIds.every((id) => typeof id === "string")) throw new ApiError("قائمة الطلبة المستهدفين غير صالحة", 400);
    const ids = [...new Set(edit.targetStudentIds as string[])];
    if (ids.some((id) => !section.studentIds.includes(id))) throw new ApiError("بعض الطلبة ليسوا في المجموعة", 400);
    plan.targetStudentIds = ids;
  }
  plan.editedAt = now.toISOString();
  plan.updatedAt = plan.editedAt;
  if (plan.status === "approved") plan.status = "suggested";
  plan.approvedAt = plan.status === "suggested" ? null : plan.approvedAt;
  return plan;
}

export function approvePlan(draft: EduMasterDatabase, teacherId: ID, planId: unknown, now: Date = new Date()): TeacherPlan {
  const plan = ownedPlan(draft, teacherId, planId);
  if (plan.status === "applied") throw new ApiError("طُبِّقت هذه الخطة بالفعل", 409, { code: "plan_applied" });
  if (plan.status === "dismissed") throw new ApiError("أُهملت هذه الخطة؛ أعد فتحها أولاً", 409, { code: "plan_dismissed" });
  plan.status = "approved";
  plan.approvedAt = now.toISOString();
  plan.updatedAt = plan.approvedAt;
  return plan;
}

export function dismissPlan(draft: EduMasterDatabase, teacherId: ID, planId: unknown, now: Date = new Date()): TeacherPlan {
  const plan = ownedPlan(draft, teacherId, planId);
  if (plan.status === "applied") throw new ApiError("طُبِّقت هذه الخطة ولا يمكن إهمالها", 409, { code: "plan_applied" });
  plan.status = "dismissed";
  plan.dismissedAt = now.toISOString();
  plan.updatedAt = plan.dismissedAt;
  return plan;
}

export function reopenPlan(draft: EduMasterDatabase, teacherId: ID, planId: unknown, now: Date = new Date()): TeacherPlan {
  const plan = ownedPlan(draft, teacherId, planId);
  if (plan.status !== "dismissed") throw new ApiError("الخطة ليست مُهمَلة", 409);
  plan.status = "suggested";
  plan.dismissedAt = null;
  plan.updatedAt = now.toISOString();
  return plan;
}

/** نص الإشعار الشخصي: ملخص الخطة + مفاهيم الطالب الأضعف المرتبطة بها + إجراءات التدريب/التواصل الموجّهة له. */
function studentMessage(db: EduMasterDatabase, plan: TeacherPlan, studentId: ID): string {
  const weak = plan.focusConceptIds
    .map((conceptId) => db.mastery.find((record) => record.studentId === studentId && record.conceptId === conceptId))
    .filter((record): record is NonNullable<typeof record> => Boolean(record) && (record!.lastScore < BELOW || record!.status === "gap"))
    .map((record) => db.concepts.find((concept) => concept.id === record.conceptId)?.title)
    .filter((title): title is string => Boolean(title));
  const lines = [plan.summary];
  if (weak.length > 0) lines.push(`المفاهيم التي نوصيك بمراجعتها: ${weak.map((title) => `«${title}»`).join("، ")}.`);
  const mine = plan.actions.filter((action) => action.kind === "practice" || action.kind === "outreach");
  if (mine.length > 0) lines.push(mine.map((action) => `• ${action.title}`).join("\n"));
  if (plan.teacherNote) lines.push(`ملاحظة المدرس: ${plan.teacherNote}`);
  return lines.join("\n\n").slice(0, 950);
}

/** تطبيق الخطة: إشعار شخصي لكل طالب مستهدف (يعتمدها ضمناً إن لم تُعتمد). لا يتم إلا مرة واحدة. */
export function applyPlan(draft: EduMasterDatabase, teacherId: ID, senderUserId: ID | null, planId: unknown, now: Date = new Date()): { plan: TeacherPlan; notified: number } {
  const plan = ownedPlan(draft, teacherId, planId);
  if (plan.status === "applied") throw new ApiError("طُبِّقت هذه الخطة بالفعل", 409, { code: "plan_applied" });
  if (plan.status === "dismissed") throw new ApiError("أُهملت هذه الخطة؛ أعد فتحها أولاً", 409, { code: "plan_dismissed" });
  const section = ownedSection(draft, plan.sectionId, teacherId);
  const targets = plan.targetStudentIds.filter((id) => section.studentIds.includes(id));
  if (targets.length === 0) throw new ApiError("لا يوجد طلبة مستهدفون في الخطة. اختر طالباً واحداً على الأقل", 400, { code: "no_targets" });
  const perStudent: Record<ID, string> = {};
  for (const id of targets) perStudent[id] = studentMessage(draft, plan, id);
  const record = notifyStudents(draft, { section, studentIds: targets, kind: "message", title: `خطة علاجية من مدرّسك: ${plan.title}`.slice(0, 100), message: `أطلق المدرس خطة «${plan.title}» لـ ${targets.length} من الطلبة.`, senderUserId, dedupe: false, perStudent }, now);
  plan.status = "applied";
  plan.approvedAt = plan.approvedAt ?? now.toISOString();
  plan.appliedAt = now.toISOString();
  plan.appliedCount = record?.studentIds.length ?? targets.length;
  plan.updatedAt = plan.appliedAt;
  return { plan, notified: plan.appliedCount };
}

/* ════════════════════ العرض ════════════════════ */

export interface TeacherPlanView extends Omit<TeacherPlan, "teacherId" | "fingerprint"> {
  focusConcepts: Array<{ id: ID; title: string }>;
  targets: Array<{ id: ID; name: string }>;
}

export function buildPlanViews(db: EduMasterDatabase, plans: readonly TeacherPlan[]): TeacherPlanView[] {
  const order: Record<string, number> = { suggested: 0, approved: 1, applied: 2, dismissed: 3 };
  return [...plans]
    .sort((a, b) => order[a.status]! - order[b.status]! || b.createdAt.localeCompare(a.createdAt))
    .map((plan) => {
      const { teacherId: _teacherId, fingerprint: _fingerprint, ...rest } = plan;
      void _teacherId;
      void _fingerprint;
      return {
        ...rest,
        focusConcepts: plan.focusConceptIds.map((id) => ({ id, title: db.concepts.find((concept) => concept.id === id)?.title ?? id })),
        targets: plan.targetStudentIds.map((id) => ({ id, name: db.students.find((student) => student.id === id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name, "ar")),
      };
    });
}

export function describeInsights(insights: SectionInsights): { hasData: boolean; lines: string[] } {
  const lines: string[] = [];
  lines.push(`${insights.memberCount} طلبة في المجموعة`);
  if (insights.struggling.length > 0) lines.push(`${insights.struggling.length} طلبة متعثرون في أكثر من مفهوم`);
  lines.push(insights.concepts.length > 0 ? `${insights.concepts.length} مفاهيم لها تقييمات` : "لا تقييمات مفاهيم بعد");
  lines.push(insights.quiz.answers > 0 ? `${insights.quiz.answers} إجابات كويز${insights.quiz.accuracy !== null ? ` بدقة ${PCT(insights.quiz.accuracy)}` : ""}` : "لا كويزات مجاب عنها بعد");
  lines.push(insights.attendance.lectures > 0 ? `${insights.attendance.lectures} محاضرات مسجَّلة الحضور` : "لا حضور مسجَّل بعد");
  return { hasData: insights.concepts.length > 0 || insights.quiz.answers > 0 || insights.attendance.lectures > 0, lines };
}
