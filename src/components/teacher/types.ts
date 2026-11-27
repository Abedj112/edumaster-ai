import type { BloomLevel, Citation, Difficulty, LectureAnalysis, PageRange, QuestionKind, RagMeta, ReviewStatus } from "@/types/edumaster";

export interface BootstrapCourse {
  id: string;
  code: string;
  name: string;
  color: string;
  totalPages: number;
  clos: Array<{ id: string; code: string; text: string; bloomLevel: BloomLevel }>;
}

export interface BootstrapSection {
  id: string;
  code: string;
  courseId: string;
  teacherId: string;
  studentCount: number;
}

export interface LectureQuestionStats {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  published: number;
}

export interface BootstrapLecture {
  id: string;
  courseId: string;
  order: number;
  title: string;
  chapter: string;
  fileName: string;
  format: string;
  sizeKB: number;
  startPage: number;
  endPage: number;
  chunkCount: number;
  approvedPageRange: PageRange | null;
  approvedBy: string | null;
  approvedAt: string | null;
  uploadedAt: string;
  analysis?: LectureAnalysis | null;
  conceptCount: number;
  conceptsInScope: number;
  questions: LectureQuestionStats;
}

export interface Bootstrap {
  revision: number;
  teachers: Array<{ id: string; name: string; shortName: string }>;
  courses: BootstrapCourse[];
  sections: BootstrapSection[];
  lectures: BootstrapLecture[];
}

export interface QuestionRow {
  id: string;
  courseId: string;
  conceptId: string;
  conceptTitle: string;
  lectureId: string;
  lectureTitle: string;
  bloomLevel: BloomLevel;
  kind: QuestionKind;
  difficulty: Difficulty;
  text: string;
  modelAnswer: string;
  sourcePages: number[];
  generatedBy: "ai" | "teacher";
  approved: boolean;
  reviewStatus: ReviewStatus;
  published: boolean;
  inScope: boolean;
  /** مقاطع الصفحات المعتمدة التي سُنِد إليها السؤال عند توليده (المرحلة 4). */
  citations?: Citation[];
  rag?: RagMeta;
}

export interface LectureDetail {
  lecture: BootstrapLecture;
  pages: Array<{ page: number; text: string }>;
  concepts: Array<{
    id: string;
    title: string;
    page: number;
    bloomLevel: BloomLevel;
    difficulty: Difficulty;
    cloIds: string[];
    keyPointCount: number;
    pages: number[];
    inScope: boolean;
    questionCount: number;
    approvedCount: number;
  }>;
}

