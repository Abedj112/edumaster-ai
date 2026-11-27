/**
 * محرك الخريطة المعرفية التفاعلية (المرحلة 6).
 *
 * دوال خالصة على نسخة القاعدة، تُنتج عرضاً جاهزاً للواجهة:
 *  - عرض الطالب: لون كل عقدة من حالة إتقانه هو (متقن / يحتاج تعزيزاً / متعثر / غير مفتوح)،
 *    ومسارات سببية (Root-Cause Path) تربط فجوة في متطلب سابق بالتعثر في مفهوم لاحق.
 *  - عرض المدرس وضمان الجودة: نسب الإتقان الجماعية، وعقد الاختناق (أكثر من 30% متعثرين).
 *
 * الخصوصية: عرض الطالب لا يحمل إلا بياناته؛ والعرض الجماعي أرقام مجمّعة بلا أسماء.
 * تقييد من يرى أي مساق/شعبة يتم هنا (لا في الواجهة) بحسب دور المشاهد.
 */

import type { Principal } from "@/lib/auth";
import { PARTIAL_THRESHOLD, MASTERY_THRESHOLD } from "@/lib/diagnosis";
import { analyzeKnowledgeGraph } from "@/lib/graph";
import { GAP_TYPE_INFO } from "@/lib/labels";
import { findOpenPlan } from "@/lib/nour";
import { average, roundTo } from "@/lib/random";
import { isPageApproved } from "@/lib/scope";
import { conceptInScope } from "@/lib/aiScope";
import type {
  Concept,
  EduMasterDatabase,
  GapDiagnosis,
  ID,
  MasteryRecord,
  Percent,
  UserRole,
} from "@/types/edumaster";
import type {
  KnowledgeMapView,
  MapCourseOption,
  MapEdge,
  MapGroupState,
  MapNode,
  MapNodeLink,
  MapSectionOption,
  MapStudentState,
  MapTone,
  RootCausePath,
} from "@/types/knowledgeMap";
import { isTeacherRole } from "@/lib/roles";

/** عقدة الاختناق: نسبة المتعثرين من المُقيَّمين أعلى من هذه القيمة. */
export const BOTTLENECK_RATE = 0.3;
/** الاختناق الحاد: نصف المُقيَّمين أو أكثر متعثرون. */
export const SEVERE_RATE = 0.5;
/** أقل عدد مُقيَّمين لاعتماد النسبة (يمنع ضجيج العيّنات الصغيرة). */
export const BOTTLENECK_MIN_SAMPLE = 3;

export interface MapViewer {
  role: UserRole;
  /** للطالب: سجله. */
  studentId: ID | null;
  /** للمدرس: سجله. */
  teacherId: ID | null;
}

/** المشاهد من هوية الطلب: رمز البرمجة يرى كضمان الجودة (قراءة كل شيء). */
export function viewerOf(principal: Principal): MapViewer {
  if (principal.kind === "token") return { role: "qa_admin", studentId: null, teacherId: null };
  const { user } = principal;
  return { role: user.role, studentId: user.studentId, teacherId: user.teacherId };
}

export interface MapRequest {
  courseId?: string | null;
  sectionId?: string | null;
}

/* ════════════════════ حالة الإتقان واللون ════════════════════ */

/** تشخيص غير محلول لطالب في مفهوم (الأحدث أولاً). */
export function openDiagnosisOf(db: EduMasterDatabase, studentId: ID, conceptId: ID): GapDiagnosis | null {
  const open = db.diagnoses
    .filter((item) => item.studentId === studentId && item.conceptId === conceptId && !item.resolved)
    .sort((a, b) => b.diagnosedAt.localeCompare(a.diagnosedAt));
  return open[0] ?? null;
}

/** هل الطالب متعثر في المفهوم؟ فجوة مقاسة، أو تشخيص لم يُحَل بعد. */
export function isStrugglingIn(db: EduMasterDatabase, record: MasteryRecord | undefined, studentId: ID, conceptId: ID): boolean {
  if (record?.status === "gap") return true;
  return openDiagnosisOf(db, studentId, conceptId) !== null;
}

/** لون عقدة طالب واحد. غير المقيَّم أو الخارج عن النطاق ⇒ غير مفتوح بعد. */
export function studentToneOf(db: EduMasterDatabase, studentId: ID, concept: Concept): MapTone {
  const record = db.mastery.find((item) => item.id === `${studentId}:${concept.id}`);
  const assessed = record !== undefined && record.status !== "unassessed";
  if (!assessed && openDiagnosisOf(db, studentId, concept.id) === null) return "unopened";
  if (isStrugglingIn(db, record, studentId, concept.id)) return "struggling";
  if (record?.status === "mastered") return "mastered";
  return "reinforce";
}

/**
 * لون العقدة في العرض الجماعي من متوسط الإتقان فقط (≥80 أخضر، 50–79 كهرماني، دون 50 أحمر).
 * الاختناق طبقة مستقلة (حلقة وشارة) لا تغيّر اللون، حتى لا تصير كل العقد حمراء حين يعمّ التعثر.
 */
export function groupToneOf(group: Pick<MapGroupState, "assessed" | "average">): MapTone {
  if (group.assessed === 0) return "unopened";
  if (group.average < PARTIAL_THRESHOLD) return "struggling";
  if (group.average >= MASTERY_THRESHOLD) return "mastered";
  return "reinforce";
}

export function bottleneckSeverityOf(assessed: number, rate: number): MapGroupState["bottleneckSeverity"] {
  if (assessed < BOTTLENECK_MIN_SAMPLE || rate <= BOTTLENECK_RATE) return "none";
  return rate >= SEVERE_RATE ? "severe" : "bottleneck";
}

/* ════════════════════ التخطيط الطبقي ════════════════════ */

export interface LayoutResult {
  /** رقم العمود لكل مفهوم (طول أطول سلسلة متطلبات قبله). */
  col: Map<ID, number>;
  /** رقم الصف داخل العمود. */
  row: Map<ID, number>;
  columns: number;
  rows: number;
}

/**
 * تخطيط طبقي: العمود = عمق المتطلبات، والترتيب داخل العمود بمتوسط مواقع المتطلبات (barycenter)
 * عبر عدة مسحات لتقليل تقاطع الحواف. حتمي: نفس الدخل ⇒ نفس الخريطة.
 */
export function layoutLayers(concepts: readonly Concept[]): LayoutResult {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  const depth = new Map<ID, number>();
  const visiting = new Set<ID>();
  const depthOf = (id: ID): number => {
    const cached = depth.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let best = 0;
    for (const prerequisite of byId.get(id)?.prerequisites ?? []) {
      if (byId.has(prerequisite)) best = Math.max(best, depthOf(prerequisite) + 1);
    }
    visiting.delete(id);
    depth.set(id, best);
    return best;
  };
  for (const concept of concepts) depthOf(concept.id);

  const columns = Math.max(0, ...concepts.map((concept) => depth.get(concept.id) ?? 0)) + 1;
  const layers: ID[][] = Array.from({ length: columns }, () => []);
  for (const concept of concepts) layers[depth.get(concept.id) ?? 0]?.push(concept.id);

  const dependentsOf = new Map<ID, ID[]>();
  for (const concept of concepts) {
    for (const prerequisite of concept.prerequisites) {
      if (!byId.has(prerequisite)) continue;
      const list = dependentsOf.get(prerequisite) ?? [];
      list.push(concept.id);
      dependentsOf.set(prerequisite, list);
    }
  }

  const position = new Map<ID, number>();
  const refresh = () => {
    for (const layer of layers) layer.forEach((id, index) => position.set(id, index));
  };
  refresh();

  const sortBy = (layer: ID[], neighbours: (id: ID) => ID[]) => {
    const keyOf = new Map<ID, number>();
    layer.forEach((id, index) => {
      const near = neighbours(id).map((other) => position.get(other)).filter((value): value is number => value !== undefined);
      keyOf.set(id, near.length === 0 ? index : average(near));
    });
    layer.sort((a, b) => (keyOf.get(a) ?? 0) - (keyOf.get(b) ?? 0) || a.localeCompare(b));
  };

  for (let sweep = 0; sweep < 6; sweep++) {
    for (let index = 1; index < layers.length; index++) {
      sortBy(layers[index] as ID[], (id) => byId.get(id)?.prerequisites ?? []);
      refresh();
    }
    for (let index = layers.length - 2; index >= 0; index--) {
      sortBy(layers[index] as ID[], (id) => dependentsOf.get(id) ?? []);
      refresh();
    }
  }

  const col = new Map<ID, number>();
  const row = new Map<ID, number>();
  layers.forEach((layer, columnIndex) => {
    layer.forEach((id, rowIndex) => {
      col.set(id, columnIndex);
      row.set(id, rowIndex);
    });
  });
  return { col, row, columns, rows: Math.max(1, ...layers.map((layer) => layer.length)) };
}

/* ════════════════════ المسار السببي ════════════════════ */

/**
 * يبحث عن المسار السببي لتعثر طالب في مفهوم: سلسلة متطلبات سابقة غير متقنة
 * (تحتاج تعزيزاً أو متعثرة) تنتهي بالمفهوم المتعثر. الجذر المرجَّح هو أضعف
 * متطلب «أول» في السلسلة (لا متطلب غير متقن خلفه). يعيد null إن كانت متطلباته كلها متقنة.
 */
export function findRootCausePath(
  concepts: readonly Concept[],
  toneOf: (conceptId: ID) => MapTone,
  scoreOf: (conceptId: ID) => Percent | null,
  targetId: ID,
): { nodeIds: ID[]; rootId: ID } | null {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  const isWeak = (id: ID): boolean => {
    const tone = toneOf(id);
    return tone === "struggling" || tone === "reinforce";
  };
  const weakPrerequisites = (id: ID): ID[] => (byId.get(id)?.prerequisites ?? []).filter((item) => byId.has(item) && isWeak(item));

  /* كل المتطلبات الضعيفة المتصلة بالهدف عبر سلاسل ضعيفة، مع مسار أقصر لكل منها. */
  const parentToward = new Map<ID, ID>();
  const queue: ID[] = [targetId];
  const seen = new Set<ID>([targetId]);
  const roots: ID[] = [];
  while (queue.length > 0) {
    const current = queue.shift() as ID;
    const weak = weakPrerequisites(current);
    if (weak.length === 0 && current !== targetId) roots.push(current);
    for (const next of weak) {
      if (seen.has(next)) continue;
      seen.add(next);
      parentToward.set(next, current);
      queue.push(next);
    }
  }
  if (roots.length === 0) return null;

  const rank = (id: ID): number => scoreOf(id) ?? 100;
  const depthFromTarget = (id: ID): number => {
    let steps = 0;
    let cursor: ID | undefined = id;
    while (cursor !== undefined && cursor !== targetId) {
      cursor = parentToward.get(cursor);
      steps += 1;
    }
    return steps;
  };
  const rootId = [...roots].sort((a, b) => rank(a) - rank(b) || depthFromTarget(b) - depthFromTarget(a) || a.localeCompare(b))[0] as ID;

  const nodeIds: ID[] = [];
  let cursor: ID | undefined = rootId;
  while (cursor !== undefined) {
    nodeIds.push(cursor);
    if (cursor === targetId) break;
    cursor = parentToward.get(cursor);
  }
  return { nodeIds, rootId };
}

function explainPath(titleOf: (id: ID) => string, scoreOf: (id: ID) => Percent | null, nodeIds: readonly ID[]): string {
  const root = nodeIds[0] as ID;
  const target = nodeIds[nodeIds.length - 1] as ID;
  const score = (id: ID): string => {
    const value = scoreOf(id);
    return value === null ? "" : ` (${Math.round(value)}%)`;
  };
  if (nodeIds.length === 2) {
    return `ضعف في المتطلب السابق «${titleOf(root)}»${score(root)} انعكس مباشرة على «${titleOf(target)}»${score(target)}.`;
  }
  const middle = nodeIds.slice(1, -1).map((id) => `«${titleOf(id)}»${score(id)}`);
  return `بدأ الضعف في «${titleOf(root)}»${score(root)} ثم انتقل أثره عبر ${middle.join(" ← ")} حتى ظهر تعثراً في «${titleOf(target)}»${score(target)}.`;
}

/* ════════════════════ العقد الجماعية ════════════════════ */

/** كل المفاهيم اللاحقة (مباشرة وغير مباشرة). */
export function downstreamOf(concepts: readonly Concept[], conceptId: ID): ID[] {
  const dependents = new Map<ID, ID[]>();
  for (const concept of concepts) {
    for (const prerequisite of concept.prerequisites) {
      const list = dependents.get(prerequisite) ?? [];
      list.push(concept.id);
      dependents.set(prerequisite, list);
    }
  }
  const seen = new Set<ID>();
  const stack = [...(dependents.get(conceptId) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop() as ID;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(dependents.get(current) ?? []));
  }
  return [...seen];
}

export function groupStateFor(
  db: EduMasterDatabase,
  concepts: readonly Concept[],
  concept: Concept,
  studentIds: ReadonlySet<ID>,
): MapGroupState {
  const records = db.mastery.filter(
    (item) => item.conceptId === concept.id && studentIds.has(item.studentId) && item.status !== "unassessed",
  );
  const assessedIds = new Set(records.map((item) => item.studentId));
  let struggling = 0;
  let mastered = 0;
  let partial = 0;
  for (const record of records) {
    if (isStrugglingIn(db, record, record.studentId, concept.id)) struggling += 1;
    else if (record.status === "mastered") mastered += 1;
    else partial += 1;
  }
  /* تشخيص مفتوح لطالب بلا سجل إتقان يُحسب متعثراً أيضاً (لكنه مُقيَّم). */
  for (const diagnosis of db.diagnoses) {
    if (diagnosis.conceptId !== concept.id || diagnosis.resolved || !studentIds.has(diagnosis.studentId)) continue;
    if (!assessedIds.has(diagnosis.studentId)) {
      assessedIds.add(diagnosis.studentId);
      struggling += 1;
    }
  }
  const assessed = assessedIds.size;
  const rate = assessed === 0 ? 0 : struggling / assessed;
  const severity = bottleneckSeverityOf(assessed, rate);
  return {
    enrolled: studentIds.size,
    assessed,
    average: roundTo(records.length === 0 ? 0 : average(records.map((item) => item.bestScore)), 1),
    mastered,
    partial,
    struggling,
    strugglingRate: roundTo(rate, 3),
    isBottleneck: severity !== "none",
    bottleneckSeverity: severity,
    downstreamCount: downstreamOf(concepts, concept.id).length,
  };
}

/* ════════════════════ بناء العرض ════════════════════ */

function sectionsVisibleTo(db: EduMasterDatabase, viewer: MapViewer) {
  if (viewer.role === "student") return db.sections.filter((section) => section.studentIds.includes(viewer.studentId ?? ""));
  if (isTeacherRole(viewer.role)) return db.sections.filter((section) => section.teacherId === viewer.teacherId);
  return db.sections;
}

function publishedQuestionExists(db: EduMasterDatabase, conceptId: ID): boolean {
  return db.questions.some((question) => question.conceptId === conceptId && question.approved && question.published);
}

function studentStateFor(db: EduMasterDatabase, studentId: ID, concept: Concept): MapStudentState {
  const record = db.mastery.find((item) => item.id === `${studentId}:${concept.id}`);
  const diagnosis = openDiagnosisOf(db, studentId, concept.id);
  const plan = findOpenPlan(db, studentId, concept.id);
  const inScope = conceptInScope(db, concept);
  const hasQuestions = publishedQuestionExists(db, concept.id);
  const startable = inScope && hasQuestions;
  const assessed = record !== undefined && record.status !== "unassessed";
  return {
    status: record?.status ?? "unassessed",
    score: assessed ? roundTo(record.bestScore, 1) : null,
    lastScore: assessed ? roundTo(record.lastScore, 1) : null,
    attempts: record?.attempts ?? 0,
    diagnosis: diagnosis
      ? {
          gapType: diagnosis.primaryGap,
          label: GAP_TYPE_INFO[diagnosis.primaryGap].label,
          reason: diagnosis.reason ?? GAP_TYPE_INFO[diagnosis.primaryGap].description,
          pages: diagnosis.pages ?? [],
        }
      : null,
    openPlanId: plan?.id ?? null,
    openPlanStatus: plan?.status ?? null,
    startable,
    blockedReason: startable
      ? null
      : !inScope
        ? "هذا المفهوم خارج الصفحات التي اعتمدها المدرس بعد."
        : "لا توجد أسئلة معتمدة منشورة لهذا المفهوم بعد.",
  };
}

function pagesOf(concept: Concept): number[] {
  return [...new Set([concept.page, ...concept.keyPoints.map((point) => point.page)])].sort((a, b) => a - b);
}

/**
 * يبني عرض الخريطة لمشاهد معيّن. يعيد null إن لم يكن له أي مساق.
 * الطالب لا يرى إلا مساقاته وإتقانه هو؛ المدرس مساقاته وطلبة شعبه؛ ضمان الجودة كل شيء.
 */
export function buildKnowledgeMapView(db: EduMasterDatabase, viewer: MapViewer, request: MapRequest = {}): KnowledgeMapView | null {
  const visibleSections = sectionsVisibleTo(db, viewer);
  const courseIds = [...new Set(visibleSections.map((section) => section.courseId))];
  const courses: MapCourseOption[] = db.courses
    .filter((course) => courseIds.includes(course.id))
    .map((course) => ({ id: course.id, code: course.code, name: course.name }));
  const course = courses.find((item) => item.id === request.courseId) ?? courses[0];
  if (!course) return null;
  const courseRecord = db.courses.find((item) => item.id === course.id);
  if (!courseRecord) return null;

  const mode = viewer.role === "student" ? "student" : "staff";
  const courseSections = visibleSections.filter((section) => section.courseId === course.id);
  const sections: MapSectionOption[] =
    mode === "student"
      ? []
      : courseSections.map((section) => ({
          id: section.id,
          code: section.code,
          teacherName: db.teachers.find((teacher) => teacher.id === section.teacherId)?.name ?? "",
          students: section.studentIds.length,
        }));
  const sectionId = mode === "staff" && sections.some((item) => item.id === request.sectionId) ? (request.sectionId ?? null) : null;

  const studentIds = new Set<ID>(
    mode === "student"
      ? [viewer.studentId ?? ""]
      : courseSections.filter((section) => sectionId === null || section.id === sectionId).flatMap((section) => section.studentIds),
  );

  const concepts = db.concepts.filter((concept) => concept.courseId === course.id);
  const conceptById = new Map(concepts.map((concept) => [concept.id, concept]));
  const graphInfo = analyzeKnowledgeGraph(concepts);
  const layout = layoutLayers(concepts);
  const lectureById = new Map(db.lectures.map((lecture) => [lecture.id, lecture]));

  const studentStates = new Map<ID, MapStudentState>();
  const groupStates = new Map<ID, MapGroupState>();
  const tones = new Map<ID, MapTone>();
  for (const concept of concepts) {
    if (mode === "student") {
      const studentId = viewer.studentId ?? "";
      studentStates.set(concept.id, studentStateFor(db, studentId, concept));
      tones.set(concept.id, studentToneOf(db, studentId, concept));
    } else {
      const group = groupStateFor(db, concepts, concept, studentIds);
      groupStates.set(concept.id, group);
      tones.set(concept.id, groupToneOf(group));
    }
  }

  const linkOf = (id: ID): MapNodeLink => ({ id, title: conceptById.get(id)?.title ?? id, tone: tones.get(id) ?? "unopened" });

  const nodes: MapNode[] = concepts.map((concept) => {
    const lecture = lectureById.get(concept.lectureId);
    const pages = pagesOf(concept);
    const node: MapNode = {
      id: concept.id,
      title: concept.title,
      chapter: concept.chapter,
      lectureId: concept.lectureId,
      lectureTitle: lecture?.title ?? "",
      page: concept.page,
      pages,
      approvedPages: pages.filter((page) => isPageApproved(db.lectures, concept.courseId, page)),
      approvedRange: lecture?.approvedPageRange ?? null,
      inScope: conceptInScope(db, concept),
      bloomLevel: concept.bloomLevel,
      difficulty: concept.difficulty,
      definition: concept.simpleExplanation,
      keyPoints: concept.keyPoints.map((point) => ({ label: point.label, page: point.page })),
      clos: concept.cloIds
        .map((id) => courseRecord.clos.find((clo) => clo.id === id))
        .filter((clo): clo is NonNullable<typeof clo> => clo !== undefined)
        .map((clo) => ({ id: clo.id, code: clo.code, text: clo.text, bloomLevel: clo.bloomLevel })),
      prerequisites: concept.prerequisites.filter((id) => conceptById.has(id)).map(linkOf),
      dependents: concepts.filter((other) => other.prerequisites.includes(concept.id)).map((other) => linkOf(other.id)),
      tone: tones.get(concept.id) ?? "unopened",
      col: layout.col.get(concept.id) ?? 0,
      row: layout.row.get(concept.id) ?? 0,
    };
    const student = studentStates.get(concept.id);
    if (student) node.student = student;
    const group = groupStates.get(concept.id);
    if (group) node.group = group;
    return node;
  });

  const edges: MapEdge[] = concepts.flatMap((concept) =>
    concept.prerequisites.filter((id) => conceptById.has(id)).map((id) => ({ from: id, to: concept.id })),
  );

  /* المسارات السببية: لكل مفهوم يتعثر فيه الطالب وله متطلب ضعيف. */
  const rootCausePaths: RootCausePath[] = [];
  if (mode === "student") {
    const toneOf = (id: ID): MapTone => tones.get(id) ?? "unopened";
    const scoreOf = (id: ID): Percent | null => studentStates.get(id)?.score ?? null;
    const titleOf = (id: ID): string => conceptById.get(id)?.title ?? id;
    for (const concept of concepts) {
      if (toneOf(concept.id) !== "struggling") continue;
      const found = findRootCausePath(concepts, toneOf, scoreOf, concept.id);
      if (!found) continue;
      rootCausePaths.push({
        targetId: concept.id,
        rootId: found.rootId,
        nodeIds: found.nodeIds,
        scores: found.nodeIds.map(scoreOf),
        explanation: explainPath(titleOf, scoreOf, found.nodeIds),
      });
    }
  }

  const bottleneckIds = nodes
    .filter((node) => node.group?.isBottleneck)
    .sort((a, b) => (b.group?.strugglingRate ?? 0) - (a.group?.strugglingRate ?? 0) || (b.group?.downstreamCount ?? 0) - (a.group?.downstreamCount ?? 0))
    .map((node) => node.id);

  const byTone: Record<MapTone, number> = { mastered: 0, reinforce: 0, struggling: 0, unopened: 0 };
  for (const node of nodes) byTone[node.tone] += 1;

  return {
    mode,
    course,
    courses,
    sections,
    sectionId,
    nodes,
    edges,
    columns: layout.columns,
    rows: layout.rows,
    rootCausePaths,
    bottleneckIds,
    summary: {
      concepts: graphInfo.conceptCount,
      edges: graphInfo.edgeCount,
      isAcyclic: graphInfo.isAcyclic,
      byTone,
      bottlenecks: bottleneckIds.length,
      studentsInScope: mode === "student" ? 1 : studentIds.size,
    },
    thresholds: {
      bottleneckRate: BOTTLENECK_RATE,
      severeRate: SEVERE_RATE,
      minSample: BOTTLENECK_MIN_SAMPLE,
      masteredFrom: MASTERY_THRESHOLD,
      partialFrom: PARTIAL_THRESHOLD,
    },
  };
}
