/**
 * أشكال بيانات الخريطة المعرفية التفاعلية (المرحلة 6).
 * أنواع فقط: تُستورد من الخادم والعميل دون جلب أي كود تنفيذي.
 */

import type {
  BloomLevel,
  Difficulty,
  GapType,
  ID,
  MasteryStatus,
  PageRange,
  Percent,
  RemedialPlanStatus,
} from "@/types/edumaster";

/** لون العقدة في عرض الطالب: متقن / يحتاج تعزيزاً / متعثر / غير مفتوح بعد. */
export type MapTone = "mastered" | "reinforce" | "struggling" | "unopened";

export type MapMode = "student" | "staff";

export interface MapNodeLink {
  id: ID;
  title: string;
  tone: MapTone;
}

export interface MapNodeClo {
  id: ID;
  code: string;
  text: string;
  bloomLevel: BloomLevel;
}

export interface MapNodeKeyPoint {
  label: string;
  page: number;
}

/** وضع الطالب: حالته هو فقط في هذا المفهوم. */
export interface MapStudentState {
  status: MasteryStatus;
  /** أفضل درجة (null إذا لم يُقيَّم بعد). */
  score: Percent | null;
  lastScore: Percent | null;
  attempts: number;
  diagnosis: {
    gapType: GapType;
    label: string;
    reason: string;
    pages: number[];
  } | null;
  openPlanId: ID | null;
  openPlanStatus: RemedialPlanStatus | null;
  /** هل يمكن بدء جلسة مع مرشد لهذا المفهوم الآن؟ */
  startable: boolean;
  /** سبب تعذّر البدء إن وُجد. */
  blockedReason: string | null;
}

/** وضع المدرس وضمان الجودة: أرقام جماعية بلا أسماء طلبة. */
export interface MapGroupState {
  enrolled: number;
  assessed: number;
  /** متوسط أفضل درجة بين من قُيّموا. */
  average: Percent;
  mastered: number;
  partial: number;
  struggling: number;
  /** نسبة المتعثرين من المُقيَّمين (0–1). */
  strugglingRate: number;
  isBottleneck: boolean;
  /** none: ≤30% · bottleneck: أكثر من 30% · severe: 50% فأكثر. */
  bottleneckSeverity: "none" | "bottleneck" | "severe";
  /** عدد المفاهيم اللاحقة (مباشرة وغير مباشرة) التي تعتمد على هذا المفهوم. */
  downstreamCount: number;
}

export interface MapNode {
  id: ID;
  title: string;
  chapter: string;
  lectureId: ID;
  lectureTitle: string;
  page: number;
  /** كل صفحات المفهوم (مدخله ونقاطه الرئيسة). */
  pages: number[];
  /** الصفحات المعتمدة منها فقط. */
  approvedPages: number[];
  approvedRange: PageRange | null;
  inScope: boolean;
  bloomLevel: BloomLevel;
  difficulty: Difficulty;
  /** تعريف المفهوم المبسّط. */
  definition: string;
  keyPoints: MapNodeKeyPoint[];
  clos: MapNodeClo[];
  prerequisites: MapNodeLink[];
  dependents: MapNodeLink[];
  tone: MapTone;
  /** رقم العمود (0 = لا متطلبات) والصف داخل العمود، من التخطيط الطبقي. */
  col: number;
  row: number;
  student?: MapStudentState;
  group?: MapGroupState;
}

export interface MapEdge {
  from: ID;
  to: ID;
}

/** مسار سببي: من المتطلب الجذري الضعيف إلى المفهوم المتعثر فيه. */
export interface RootCausePath {
  targetId: ID;
  rootId: ID;
  /** من الجذر إلى الهدف (يشمل الطرفين). */
  nodeIds: ID[];
  /** درجة كل عقدة على المسار بالترتيب نفسه (null إذا لم تُقيَّم). */
  scores: Array<Percent | null>;
  explanation: string;
}

export interface MapCourseOption {
  id: ID;
  code: string;
  name: string;
}

export interface MapSectionOption {
  id: ID;
  code: string;
  teacherName: string;
  students: number;
}

export interface MapSummary {
  concepts: number;
  edges: number;
  isAcyclic: boolean;
  /** عدد العقد حسب اللون (عرض الطالب) أو حسب متوسط الإتقان (عرض المدرس). */
  byTone: Record<MapTone, number>;
  bottlenecks: number;
  /** عدد الطلبة الذين تُحسب الأرقام الجماعية عليهم. */
  studentsInScope: number;
}

export interface KnowledgeMapView {
  mode: MapMode;
  course: MapCourseOption;
  courses: MapCourseOption[];
  sections: MapSectionOption[];
  sectionId: ID | null;
  nodes: MapNode[];
  edges: MapEdge[];
  columns: number;
  rows: number;
  rootCausePaths: RootCausePath[];
  bottleneckIds: ID[];
  summary: MapSummary;
  thresholds: {
    /** يُعدّ المفهوم عقدة اختناق إذا تجاوزت نسبة المتعثرين هذه القيمة. */
    bottleneckRate: number;
    /** نسبة الاختناق الحاد. */
    severeRate: number;
    /** أقل عدد مُقيَّمين لاعتماد النسبة. */
    minSample: number;
    masteredFrom: Percent;
    partialFrom: Percent;
  };
}
