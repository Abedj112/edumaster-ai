/**
 * استيعاب المحاضرة: يحوّل مستنداً مستخرَجاً + نتيجة تحليل المفاهيم إلى سجلات
 * قاعدة البيانات (محاضرة، مقاطع، مفاهيم، أسئلة مسودّة غير معتمدة)
 * مع الحفاظ على الترقيم التراكمي لصفحات المساق وقيود السلامة.
 */

import type {
  CLO,
  Concept,
  Course,
  EduMasterDatabase,
  ID,
  Lecture,
  LectureAnalysis,
  PageChunk,
  Question,
} from "@/types/edumaster";
import type { AnalysisPage } from "@/lib/contentAnalysis";
import type { ExtractedDocument } from "@/lib/documents";
import type { ExtractConceptsResult } from "@/lib/aiEngine";
import { buildQualityAssurance } from "@/lib/analytics";
import { sanitizePostgresValue } from "@/lib/postgresText";
import { draftQuestionSet } from "@/lib/questionDrafts";
import { truncate } from "@/lib/text";

export class IngestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface IngestPlan {
  courseId: ID;
  courseName: string;
  clos: CLO[];
  existingConcepts: Concept[];
  /** عدد صفحات المساق وقت التخطيط؛ يجب ألا يتغير حتى لحظة الحفظ. */
  baseTotalPages: number;
  startPage: number;
  order: number;
  lectureId: ID;
  conceptIdPrefix: string;
  title: string;
  chapter: string;
}

export interface IngestFileInfo {
  fileName: string;
  sizeBytes: number;
  title?: string | null;
  chapter?: string | null;
  /** هل حُفظ الملف الأصلي على الخادم لعرضه داخل المنصة؟ */
  storedOriginal?: boolean;
}

function fileStem(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]{1,5}$/, "");
  return base.replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
}

export function planIngest(
  db: EduMasterDatabase,
  courseId: ID,
  file: IngestFileInfo,
  detectedTitle: string | null,
): IngestPlan {
  const course = db.courses.find((item) => item.id === courseId);
  if (!course) throw new IngestError("المساق غير موجود", 404);

  const lectures = db.lectures.filter((lecture) => lecture.courseId === courseId);
  const order = lectures.reduce((max, lecture) => Math.max(max, lecture.order), 0) + 1;
  const usedLectureIds = new Set(db.lectures.map((lecture) => lecture.id));
  let lectureNumber = order;
  while (usedLectureIds.has(`${courseId}-l${lectureNumber}`)) lectureNumber += 1;
  const lectureId = `${courseId}-l${lectureNumber}`;

  let prefixNumber = lectureNumber;
  const hasPrefix = (prefix: string): boolean => db.concepts.some((concept) => concept.id.startsWith(`${prefix}-`));
  while (hasPrefix(`${courseId}-u${prefixNumber}`)) prefixNumber += 1;

  const title = truncate(file.title?.trim() || detectedTitle?.trim() || fileStem(file.fileName) || `محاضرة ${order}`, 90);
  const chapter = truncate(file.chapter?.trim() || `الفصل ${order}: ${title}`, 120);

  return {
    courseId,
    courseName: course.name,
    clos: course.clos,
    existingConcepts: db.concepts.filter((concept) => concept.courseId === courseId),
    baseTotalPages: course.totalPages,
    startPage: course.totalPages + 1,
    order,
    lectureId,
    conceptIdPrefix: `${courseId}-u${prefixNumber}`,
    title,
    chapter,
  };
}

/** صفحات المستند بأرقامها التراكمية على مستوى المساق. */
export function cumulativePages(plan: IngestPlan, doc: ExtractedDocument): AnalysisPage[] {
  return doc.pages.map((page) => ({ page: plan.baseTotalPages + page.page, text: page.text }));
}

export interface IngestSummary {
  lecture: Lecture;
  conceptCount: number;
  questionCount: number;
  chunkCount: number;
  warnings: string[];
}

export function commitIngest(
  draft: EduMasterDatabase,
  plan: IngestPlan,
  doc: ExtractedDocument,
  file: IngestFileInfo,
  result: ExtractConceptsResult,
  now: Date,
): IngestSummary {
  const course = draft.courses.find((item) => item.id === plan.courseId) as Course | undefined;
  if (!course) throw new IngestError("المساق لم يعد موجوداً", 404);
  if (course.totalPages !== plan.baseTotalPages) {
    throw new IngestError("تغيّر المساق أثناء المعالجة (رُفعت محاضرة أخرى). أعد المحاولة.", 409);
  }
  if (draft.lectures.some((lecture) => lecture.id === plan.lectureId)) {
    throw new IngestError("تعارض في معرّف المحاضرة. أعد المحاولة.", 409);
  }
  if (result.chunks.length === 0) throw new IngestError("لم يُستخرج أي نص قابل للفهرسة", 422);

  const endPage = plan.baseTotalPages + doc.pages.length;
  const nowIso = now.toISOString();

  const baseName = file.fileName.replace(/^.*[\\/]/, "");
  const sizeKB = Math.max(1, Math.round(file.sizeBytes / 1024));
  const duplicate = draft.lectures.find(
    (item) => item.courseId === plan.courseId && item.fileName === baseName && item.sizeKB === sizeKB,
  );
  const duplicateWarnings = duplicate
    ? [`يوجد في المساق محاضرة بنفس اسم الملف وحجمه («${duplicate.title}»): قد يكون هذا الرفع مكرراً، فراجع المفاهيم قبل الاعتماد.`]
    : [];

  /* PostgreSQL يرفض \u0000 وأنصاف أزواج Unicode المنفردة: كل ما يُضاف إلى القاعدة هنا يُنظَّف قبل الحفظ (عنوان المحاضرة والمفاهيم والأسئلة والمقاطع). */
  const analysis: LectureAnalysis = sanitizePostgresValue({
    engine: result.engine,
    provider: result.provider,
    model: result.model,
    pageCount: doc.pages.length,
    conceptCount: result.concepts.length,
    questionCount: 0,
    warnings: [...duplicateWarnings, ...doc.warnings, ...result.warnings].slice(0, 20),
    analyzedAt: nowIso,
  });

  const lecture: Lecture = sanitizePostgresValue({
    id: plan.lectureId,
    courseId: plan.courseId,
    order: plan.order,
    title: plan.title,
    chapter: plan.chapter,
    fileName: file.fileName.replace(/^.*[\\/]/, "").slice(0, 160),
    format: doc.format,
    sizeKB,
    startPage: plan.startPage,
    endPage,
    indexingStatus: "ready",
    chunkCount: result.chunks.length,
    approvedPageRange: null,
    approvedBy: null,
    approvedAt: null,
    uploadedAt: nowIso,
    analysis,
    ...(file.storedOriginal ? { hasOriginal: true } : {}),
  });

  const chunks: PageChunk[] = sanitizePostgresValue(result.chunks.map((chunk) => ({ ...chunk })));
  const concepts: Concept[] = sanitizePostgresValue(result.concepts);
  const pool = [...plan.existingConcepts, ...concepts];
  const questions: Question[] = sanitizePostgresValue(
    concepts.flatMap((concept) => draftQuestionSet(concept, pool, nowIso, "ai")),
  );
  lecture.analysis = { ...analysis, questionCount: questions.length };

  draft.lectures.push(lecture);
  draft.chunks.push(...chunks);
  draft.concepts.push(...concepts);
  draft.questions.push(...questions);
  course.totalPages = endPage;
  draft.qa = buildQualityAssurance(draft, now);

  return {
    lecture,
    conceptCount: result.concepts.length,
    questionCount: questions.length,
    chunkCount: chunks.length,
    warnings: lecture.analysis.warnings,
  };
}
