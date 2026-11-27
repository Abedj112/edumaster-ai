/**
 * أشكال الاستجابات الموجَّهة لواجهة الطالب (المرحلة 3).
 * أنواع فقط، تُستورد من الخادم والعميل معاً دون جلب أي كود تنفيذي.
 */

import type {
  BloomLevel,
  Citation,
  Difficulty,
  GapEvidence,
  GapType,
  ID,
  MasteryStatus,
  NourSession,
  PageRange,
  Percent,
  QuestionKind,
  RagMeta,
  RemedialContent,
  RemedialPlanStatus,
  RemedialStepKind,
  SessionOutcome,
  UnitInterval,
} from "@/types/edumaster";

export interface StudentRosterItem {
  id: ID;
  name: string;
  studentNumber: string;
  sectionId: ID;
  sectionCode: string;
  courseId: ID;
  courseCode: string;
}

export interface ConceptCard {
  id: ID;
  title: string;
  chapter: string;
  page: number;
  pages: number[];
  bloomLevel: BloomLevel;
  difficulty: Difficulty;
  cloCodes: string[];
  questionKinds: QuestionKind[];
  /** هل لهذا المفهوم أسئلة معتمدة ومنشورة؟ إن كانت false يظهر المفهوم «قيد اعتماد الأسئلة» ولا تبدأ عليه جلسة. */
  questionsReady: boolean;
  mastery: { status: MasteryStatus; score: Percent; kindScores: Partial<Record<QuestionKind, Percent>> } | null;
  openPlanId: ID | null;
  openPlanStatus: RemedialPlanStatus | null;
  activeSessionId: ID | null;
}

export interface LectureCard {
  id: ID;
  title: string;
  chapter: string;
  startPage: number;
  endPage: number;
  approvedPageRange: PageRange;
  concepts: ConceptCard[];
}

export interface CourseCard {
  id: ID;
  code: string;
  name: string;
  color: string;
  sectionId: ID;
  sectionCode: string;
  lectures: LectureCard[];
}

export interface PlanSummary {
  id: ID;
  conceptId: ID;
  conceptTitle: string;
  gapType: GapType;
  status: RemedialPlanStatus;
  done: number;
  total: number;
  round: number;
  assignedAt: string;
}

export interface StudentStats {
  concepts: number;
  mastered: number;
  partial: number;
  gap: number;
  unassessed: number;
  average: Percent;
}

export interface StudentOverview {
  student: { id: ID; name: string; studentNumber: string };
  courses: CourseCard[];
  plans: PlanSummary[];
  stats: StudentStats;
}

/* ───────── جلسة مرشد ───────── */

export interface StageView {
  kind: QuestionKind;
  questionId: ID;
  questionText: string;
  bloomLevel: BloomLevel;
  rounds: number;
  maxRounds: number;
  score: Percent | null;
  done: boolean;
  active: boolean;
}

export interface KeyPointView {
  id: ID;
  label: string;
  page: number;
  status: "matched" | "missing" | "pending";
}

export interface GroundingView {
  lectureTitle: string;
  approvedRange: PageRange | null;
  pages: number[];
  chunks: Array<{ page: number; label: string }>;
}

export interface SessionMasteryView {
  previous: Percent | null;
  current: Percent;
  target: Percent;
  perKind: Record<QuestionKind, Percent | null>;
}

export interface DimensionView {
  gap: GapType;
  label: string;
  kind: QuestionKind;
  score: Percent | null;
  weak: boolean;
}

export interface DiagnosisView {
  id: ID;
  conceptId: ID;
  conceptTitle: string;
  primaryGap: GapType;
  label: string;
  description: string;
  color: string;
  secondary: Array<{ gap: GapType; label: string; score: Percent | null }>;
  dimensions: DimensionView[];
  confidence: UnitInterval;
  reason: string;
  quote: string | null;
  pages: number[];
  missingLabels: string[];
  lectureTitle: string;
  resolved: boolean;
  diagnosedAt: string;
  evidence: GapEvidence[];
  /** استشهادات من الصفحات المعتمدة تسند التشخيص (المرحلة 4). */
  citations: Citation[];
  rag: RagMeta | null;
}

export interface SessionView {
  session: NourSession;
  concept: { id: ID; title: string; chapter: string; page: number };
  outcome: SessionOutcome;
  active: boolean;
  stages: StageView[];
  stageIndex: number;
  keyPoints: KeyPointView[];
  grounding: GroundingView;
  mastery: SessionMasteryView;
  limits: { hintsLeft: number; turnsLeft: number };
  diagnosis: DiagnosisView | null;
  plan: PlanView | null;
}

/* ───────── المسار العلاجي والتحقق ───────── */

export interface PlanStepView {
  id: ID;
  order: number;
  kind: RemedialStepKind;
  kindLabel: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  completed: boolean;
  completedAt: string | null;
  locked: boolean;
  content: RemedialContent | null;
  response: string | null;
  responseScore: Percent | null;
}

export interface VerificationDimensionView {
  gap: GapType;
  label: string;
  kind: QuestionKind;
  before: Percent | null;
  after: Percent;
  feedback: string;
}

export interface VerificationView {
  id: ID;
  planId: ID;
  conceptId: ID;
  conceptTitle: string;
  before: { score: Percent; status: MasteryStatus };
  after: { score: Percent; status: MasteryStatus };
  delta: number;
  improved: boolean;
  passed: boolean;
  gapResolved: boolean;
  retestMean: Percent | null;
  verifiedAt: string;
  dimensions: VerificationDimensionView[];
}

export interface PlanView {
  id: ID;
  conceptId: ID;
  conceptTitle: string;
  gapType: GapType;
  gapLabel: string;
  status: RemedialPlanStatus;
  round: number;
  assignedAt: string;
  dueAt: string;
  progress: { done: number; total: number };
  steps: PlanStepView[];
  canVerify: boolean;
  diagnosis: DiagnosisView | null;
  verification: VerificationView | null;
  /** عند وجود أسئلة تحقق بانتظار اعتماد المدرس. */
  contentPending: boolean;
}

export interface VerificationQuestionView {
  questionId: ID;
  kind: QuestionKind;
  gap: GapType;
  gapLabel: string;
  text: string;
  bloomLevel: BloomLevel;
  cloId: ID;
  cloCode: string;
  sourcePages: number[];
  before: Percent | null;
}

export interface VerificationStart {
  planId: ID;
  conceptTitle: string;
  questions: VerificationQuestionView[];
}
