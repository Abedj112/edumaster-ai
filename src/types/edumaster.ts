/**
 * EduMaster AI — نماذج البيانات المركزية (المرحلة 1)
 *
 * هذا الملف هو المرجع الوحيد لأشكال البيانات في المشروع كله:
 * الواجهة، مسارات الـ API، طبقة التخزين، وبيانات الانطلاق.
 *
 * التقسيم:
 *   1) الأساسيات المشتركة (معرّفات، تواريخ، بلوم)
 *   2) البنية الأكاديمية (كلية، قسم، مساق، شعبة، مخرجات تعلم)
 *   3) المحتوى (محاضرات، مقاطع صفحات، مفاهيم، نقاط رئيسة)
 *   4) التقييم (بنك الأسئلة واعتماد المدرس)
 *   5) تعلّم الطالب (جلسات مرشد، محاولات، إتقان)
 *   6) التشخيص الرباعي، الخطة العلاجية، إعادة التحقق
 *   8) ضمان الجودة والتنبؤ بالتعثر
 *   9) جذر قاعدة البيانات (db.json) وحالة النظام
 */

/* ════════════════════════════════════════════════════════════
 * 1) الأساسيات المشتركة
 * ════════════════════════════════════════════════════════════ */

/** معرّف نصي فريد داخل مجموعته (مثل "ds-bigo" أو "stu-layan"). */
export type ID = string;

/** تاريخ ووقت بصيغة ISO-8601 (مثل 2026-11-25T01:19:00.000Z). */
export type ISODateString = string;

/** نسبة مئوية من 0 إلى 100. */
export type Percent = number;

/** رقم من 0 إلى 1 (احتمالات، نسب تغطية). */
export type UnitInterval = number;

/** مستويات تصنيف بلوم المعدّلة، من الأدنى إلى الأعلى. */
export const BLOOM_LEVELS = [
  "remember",
  "understand",
  "apply",
  "analyze",
  "evaluate",
  "create",
] as const;

/** مستوى بلوم: التذكر، الفهم، التطبيق، التحليل، التقييم، الإنشاء. */
export type BloomLevel = (typeof BLOOM_LEVELS)[number];

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

/** نطاق صفحات مغلق من الطرفين: from ≤ page ≤ to. */
export interface PageRange {
  from: number;
  to: number;
}

/* ════════════════════════════════════════════════════════════
 * 2) البنية الأكاديمية
 * ════════════════════════════════════════════════════════════ */

export interface College {
  id: ID;
  name: string;
  nameEn: string;
  deanName: string;
}

export interface Department {
  id: ID;
  collegeId: ID;
  name: string;
  nameEn: string;
  headName: string;
}

export interface Teacher {
  id: ID;
  name: string;
  shortName: string;
  title: string;
  email: string;
  phone: string;
  departmentId: ID;
}

/**
 * نمط الطالب في بيانات الانطلاق (يُستعمل لتوليد حالات واقعية،
 * وفي الإنتاج يُحسب من نتائج التشخيص بدلاً من أن يُخزَّن يدوياً).
 *  - mastered:        متقن
 *  - core_gap:        متعثر في مفهوم أساسي
 *  - application_gap: متعثر في التطبيق
 *  - developing:      في مرحلة التطوّر (أداء متوسط)
 */
export const LEARNER_PROFILES = [
  "mastered",
  "core_gap",
  "application_gap",
  "developing",
] as const;
export type LearnerProfile = (typeof LEARNER_PROFILES)[number];

export interface Student {
  id: ID;
  name: string;
  email: string;
  studentNumber: string;
  sectionIds: ID[];
  enrolledAt: ISODateString;
  learnerProfile: LearnerProfile;
  /** مصدر السجل إن لم يُنشأ داخل المنصة (استيراد من Google Classroom). */
  source?: "classroom";
  /** معرّف الطالب في النظام الخارجي (مثل userId في Classroom) لمنع الاستيراد المكرّر. */
  externalId?: string;
  /** مجموعات أخفاها/أرشفها الطالب من قائمته الشخصية (لا يتأثر بها المدرس ولا سجلاته). */
  hiddenSectionIds?: ID[];
}

/** مخرج تعلم المساق (CLO). */
export interface CLO {
  id: ID;
  courseId: ID;
  /** مثل "CLO3" */
  code: string;
  text: string;
  bloomLevel: BloomLevel;
  /** وزن المخرج داخل المساق (مجموع أوزان مخرجات المساق = 1). */
  weight: UnitInterval;
  /** نسبة التحقق المستهدفة لاعتبار المخرج محققاً (مثل 70). */
  targetAttainment: Percent;
}

/** مساق دراسي (مثل CS201). المفاهيم والمخرجات والمحاضرات تتبع المساق. */
export interface Course {
  id: ID;
  code: string;
  name: string;
  nameEn: string;
  description: string;
  departmentId: ID;
  credits: number;
  /** مثل "الفصل الأول 2026/2027" */
  term: string;
  /** لون تمييز المساق في الواجهة (HEX). */
  color: string;
  clos: CLO[];
  /** مجموع صفحات المحاضرات (= آخر endPage بين محاضرات المساق). */
  totalPages: number;
  createdAt: ISODateString;
}

/** شعبة دراسية: مجموعة طلبة يدرّسها مدرس واحد لمساق معيّن. */
/** حالات المحاضرة الإلكترونية: مجدولة (الرابط محفوظ ولم تبدأ)، جارية، منتهية. */
export const ONLINE_LECTURE_STATUSES = ["scheduled", "live", "ended"] as const;
export type OnlineLectureStatus = (typeof ONLINE_LECTURE_STATUSES)[number];

/** محاضرة إلكترونية عبر Google Meet: الرابط يُطبَّع ويُتحقَّق منه (meet.google.com فقط) ولا يراه الطالب إلا أثناء البث. */
export interface OnlineLecture {
  meetUrl: string;
  title: string;
  scheduledAt: ISODateString | null;
  status: OnlineLectureStatus;
  startedAt: ISODateString | null;
  endedAt: ISODateString | null;
  updatedAt: ISODateString;
}

export interface Section {
  id: ID;
  courseId: ID;
  /** مثل "CS201-S1" */
  code: string;
  /** كود الانضمام الذي يزوّد به المدرس طلبته (مثل "CS201-7K3P"). */
  groupCode: string;
  /** اسم المجموعة كما يضعه المدرس (اختياري؛ الواجهة تعرض `code` إن غاب). */
  name?: string;
  /** هل الانضمام بالكود مفتوح؟ غيابه يعني مفتوحاً (الشعب القديمة). */
  inviteEnabled?: boolean;
  /** اسم المساق كما كتبه المدرس يدوياً عند إنشاء المجموعة (يُعرض بدل اسم المساق القياسي إن وُجد). */
  courseName?: string;
  /** رقم/رمز المساق كما كتبه المدرس يدوياً (يُعرض بدل رمز المساق القياسي إن وُجد). */
  courseCode?: string;
  /** لون بطاقة المجموعة (مفتاح من GROUP_COVER_COLORS) عند غياب صورة الغلاف. */
  coverColor?: string;
  /** صورة غلاف المجموعة كـ data URL مضغوطة (jpeg/png/webp، ≤ 150KB). */
  coverImage?: string;
  /** طلبة أُخرجوا من المجموعة وبقيت محاولاتهم السابقة محفوظة (لا تُحسب ضمن القوائم والتحليلات). */
  formerStudentIds?: ID[];
  /** أُرشفت المجموعة (نهاية الفصل): للقراءة فقط ومخفية من القوائم النشطة؛ تُستعاد بإزالة هذا الحقل. */
  archivedAt?: ISODateString;
  /** حساب المدرس الذي أرشفها. */
  archivedBy?: ID;
  /** حُذفت المجموعة نهائياً: يبقى سجل هيكلي فارغ (بلا أعضاء ولا كود ولا غلاف) حفاظاً على السجل الدائم للرسائل. */
  deletedAt?: ISODateString;
  /** المحاضرة الإلكترونية الحالية للمجموعة (رابط Google Meet وحالتها). غيابها = لا محاضرة إلكترونية. */
  onlineLecture?: OnlineLecture;
  teacherId: ID;
  term: string;
  capacity: number;
  studentIds: ID[];
  meetingTimes: string;
  room: string;
  createdAt: ISODateString;
}

/* ════════════════════════════════════════════════════════════
 * 3) المحتوى: محاضرات، مقاطع، مفاهيم
 * ════════════════════════════════════════════════════════════ */

export const DOCUMENT_FORMATS = ["pdf", "pptx", "docx", "txt", "md"] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const INDEXING_STATUSES = [
  "uploading",
  "indexing",
  "ready",
  "failed",
] as const;
export type IndexingStatus = (typeof INDEXING_STATUSES)[number];

/**
 * محاضرة (ملف مرفوع من المدرس). ترقيم الصفحات تراكمي على مستوى المساق:
 * كل محاضرة تشغل المدى [startPage, endPage] ولا تتداخل مع غيرها.
 *
 * قفل النطاق: approvedPageRange هو الجزء الذي اعتمده المدرس للطلبة
 * داخل هذه المحاضرة (null = لم تُعتمد بعد، فلا يُسأل الطالب عنها).
 */
export interface Lecture {
  id: ID;
  courseId: ID;
  /** ترتيب المحاضرة داخل المساق، يبدأ من 1. */
  order: number;
  title: string;
  /** مثل "الفصل 2: المكدس والطابور" */
  chapter: string;
  fileName: string;
  format: DocumentFormat;
  sizeKB: number;
  startPage: number;
  endPage: number;
  indexingStatus: IndexingStatus;
  chunkCount: number;
  approvedPageRange: PageRange | null;
  approvedBy: ID | null;
  approvedAt: ISODateString | null;
  uploadedAt: ISODateString;
  /** نتيجة التحليل الآلي عند رفع المحاضرة عبر المنصة (غير موجود لبيانات الانطلاق). */
  analysis?: LectureAnalysis | null;
  /** هل حُفظ الملف الأصلي على الخادم لعرضه داخل المنصة (PDF/نص)؟ */
  hasOriginal?: boolean;
}

/** كيف حُلّلت المحاضرة المرفوعة: محرك الذكاء أم المحلل المحلي. */
export interface LectureAnalysis {
  engine: "ai" | "offline";
  /** anthropic | openai | gemini عند engine = ai، وإلا null. */
  provider: string | null;
  model: string | null;
  pageCount: number;
  conceptCount: number;
  questionCount: number;
  /** تنبيهات المعالجة (مثل الرجوع للمحلل المحلي أو صفحات فارغة). */
  warnings: string[];
  analyzedAt: ISODateString;
}

/**
 * مقطع نصي مرتبط برقم صفحة — وحدة الاسترجاع في RAG.
 * التقييم الدلالي يستند إلى هذه المقاطع فقط ضمن الصفحات المعتمدة.
 */
/**
 * اقتباس موثَّق من المحاضرة (المرحلة 4): يُستخرج دائماً من مقاطع النطاق المعتمد عبر محرك RAG
 * ولا يُكتب بيد النموذج، فلا يمكن أن يشير إلى نص غير موجود في الصفحات المعتمدة.
 */
export interface Citation {
  /** معرّف المقطع الأصلي (PageChunk) الذي اقتُطع منه المقطع الفرعي. */
  chunkId: ID;
  pageNumber: number;
  /** رقم الفقرة داخل الصفحة (يبدأ من 1). */
  paragraph: number;
  snippet: string;
  /** درجة الصلة المدمجة 0–1 (BM25 العربي + التشابه الدلالي عند توفر التضمينات). */
  relevanceScore: UnitInterval;
}

/** المحرك الذي أنتج الاسترجاع: هجين (تضمينات Gemini + BM25) أو محلي (BM25 عربي). */
export interface RagMeta {
  mode: "hybrid" | "lexical";
  /** نص الشارة المعروضة: "Gemini 2.5 Flash + Embeddings" أو "Local Semantic RAG". */
  label: string;
  embeddingModel: string | null;
  generationModel: string | null;
}

export interface PageChunk {
  id: ID;
  courseId: ID;
  lectureId: ID;
  /** رقم الصفحة التراكمي على مستوى المساق. */
  page: number;
  /** ترتيب المقطع داخل الصفحة. */
  order: number;
  text: string;
  keywords: string[];
  conceptIds: ID[];
  tokenEstimate: number;
  /** متجه التضمين (يُملأ في مرحلة RAG)، وقيمته null الآن. */
  embedding: number[] | null;
}

/** نقطة رئيسة داخل المفهوم — وحدة القياس الدلالي لشرح الطالب لـ«مرشد». */
export interface KeyPoint {
  id: ID;
  label: string;
  text: string;
  /** كلمات مفتاحية (مُطبَّعة بلا تشكيل وبلا همزات). */
  keywords: string[];
  page: number;
  /** سؤال استكشافي يطرحه «مرشد» إذا لم يُغطَّ هذا الجزء. */
  probe: string;
  /** المقطع المصدر لهذه النقطة. */
  chunkId: ID;
}

export interface CheckQuestion {
  prompt: string;
  options: string[];
  answerIndex: number;
}

/**
 * مفهوم قابل للتعليم والتقييم، ويشكّل عقدة في الخريطة المعرفية.
 * prerequisites: مصفوفة معرّفات المفاهيم السابقة (حواف الخريطة).
 */
export interface Concept {
  id: ID;
  courseId: ID;
  lectureId: ID;
  title: string;
  chapter: string;
  /** صفحة بداية المفهوم. */
  page: number;
  cloIds: ID[];
  bloomLevel: BloomLevel;
  difficulty: Difficulty;
  prerequisites: ID[];
  keyPoints: KeyPoint[];
  /** السؤال الذي يفتتح به «مرشد» الجلسة. */
  studentQuestion: string;
  simpleExplanation: string;
  example: string;
  checkQuestion: CheckQuestion;
}

/* ════════════════════════════════════════════════════════════
 * 4) التقييم: بنك الأسئلة واعتماد المدرس
 * ════════════════════════════════════════════════════════════ */

/**
 * نوع السؤال، ويقابل أبعاد التشخيص الرباعي:
 *  - conceptual: فهم المفهوم نفسه
 *  - linking:    ربط المفهوم بغيره (المتطلبات السابقة)
 *  - applied:    تطبيق المفهوم في موقف عملي
 *  - analytical: تحليل ومقارنة وتفسير
 */
export const QUESTION_KINDS = [
  "conceptual",
  "linking",
  "applied",
  "analytical",
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface RubricCriterion {
  keyPointId: ID;
  /** وزن المعيار داخل السؤال (مجموع الأوزان = 1). */
  weight: UnitInterval;
  description: string;
}

export interface Question {
  id: ID;
  courseId: ID;
  conceptId: ID;
  cloId: ID;
  bloomLevel: BloomLevel;
  kind: QuestionKind;
  difficulty: Difficulty;
  text: string;
  /** الإجابة النموذجية المشتقة من المقاطع المعتمدة. */
  modelAnswer: string;
  rubric: RubricCriterion[];
  sourcePages: number[];
  sourceChunkIds: ID[];
  generatedBy: "ai" | "teacher";
  /** true فقط عندما يكون reviewStatus = "approved". */
  approved: boolean;
  reviewStatus: ReviewStatus;
  reviewedBy: ID | null;
  reviewedAt: ISODateString | null;
  reviewNote: string | null;
  /** يُنشر للطلبة فقط بعد الاعتماد. */
  published: boolean;
  createdAt: ISODateString;
  /** اقتباسات من الصفحات المعتمدة تسند السؤال (تُحسب عند التوليد، وتُجلب عند الطلب لغيره). */
  citations?: Citation[];
  rag?: RagMeta;
}

/* ════════════════════════════════════════════════════════════
 * 5) تعلّم الطالب: جلسات «مرشد»، محاولات، إتقان
 * ════════════════════════════════════════════════════════════ */

/** تقييم نقطة رئيسة واحدة داخل شرح الطالب. */
export interface PointAssessment {
  keyPointId: ID;
  label: string;
  /** درجة التغطية 0–1. */
  score: UnitInterval;
  status: "matched" | "partial" | "missing";
  /** الجملة التي استند إليها التقييم من كلام الطالب (إن وُجدت). */
  evidence: string | null;
}

/** نتيجة تقييم شرح الطالب دلالياً (محرك الذكاء أو المحرك المحلي). */
export interface AnswerEvaluation {
  engine: "ai" | "offline";
  provider: string | null;
  model: string | null;
  /** الدرجة النهائية 0–100. */
  score: Percent;
  coverage: UnitInterval;
  /** مدى استيعاب «مرشد» للشرح 0–100. */
  comprehension: Percent;
  matchedKeyPointIds: ID[];
  partialKeyPointIds: ID[];
  missingKeyPointIds: ID[];
  points: PointAssessment[];
  hasExample: boolean;
  hasReasoning: boolean;
  words: number;
  /** عناوين المفاهيم/النقاط الغائبة عن الشرح. */
  missingConcepts: string[];
  /** ملاحظة تربوية موجّهة للطالب. */
  feedback: string;
  /** السؤال الاستكشافي التالي الذي يطرحه «مرشد». */
  nextProbe: string | null;
  warnings: string[];
  /** مصفوفة التقييم الرباعية الموزونة (المرحلة 4). */
  rubric?: RubricScores;
  /** المقاطع المسترجعة من الصفحات المعتمدة التي استند إليها التقييم. */
  citations?: Citation[];
  rag?: RagMeta;
}

/** معايير التقييم الدلالي الأربعة (0–100) وأوزانها بحسب نوع السؤال. */
export interface RubricScores {
  /** الدقة المفاهيمية: تطابق شرح الطالب مع محتوى الصفحات المعتمدة. */
  accuracy: Percent;
  /** الربط بالمتطلبات السابقة؛ null إن لم يكن للمفهوم متطلب داخل النطاق. */
  prerequisiteLinking: Percent | null;
  /** التمثيل التطبيقي: جودة المثال العملي. */
  application: Percent;
  /** التعليل السببي: وضوح «لماذا وكيف». */
  causal: Percent;
  weights: { accuracy: number; prerequisiteLinking: number; application: number; causal: number };
  /** المجموع الموزون قبل السقوف التربوية. */
  total: Percent;
}

export const MASTERY_STATUSES = [
  "mastered",
  "partial",
  "gap",
  "unassessed",
] as const;
export type MasteryStatus = (typeof MASTERY_STATUSES)[number];

export interface NourMessage {
  id: ID;
  from: "nour" | "student";
  text: string;
  at: ISODateString;
  /** اقتباسات المحاضرة التي يستند إليها رد «مرشد» (المرحلة 4). */
  citations?: Citation[];
  rag?: RagMeta;
}

export const SESSION_OUTCOMES = [
  "active",
  "mastered",
  "partial",
  "gap",
  "surrendered",
] as const;
export type SessionOutcome = (typeof SESSION_OUTCOMES)[number];

/** مرحلة داخل جلسة مرشد: سؤال معتمد واحد يقيس بُعداً واحداً من أبعاد التشخيص. */
export interface SessionStage {
  kind: QuestionKind;
  questionId: ID;
  /** عدد جولات الشرح التي أرسلها الطالب في هذه المرحلة. */
  rounds: number;
  /** نصوص الطالب في هذه المرحلة (تُقيَّم مجتمعةً). */
  answers: string[];
  /** آخر درجة تراكمية (null قبل أول إجابة). */
  score: Percent | null;
  done: boolean;
  attemptId: ID | null;
  matchedKeyPointIds: ID[];
  missingKeyPointIds: ID[];
  hasExample: boolean;
  hasReasoning: boolean;
}

/** جلسة «علّم التلميذ مرشد» (Teachable Agent). */
export interface NourSession {
  id: ID;
  studentId: ID;
  sectionId: ID;
  conceptId: ID;
  startedAt: ISODateString;
  endedAt: ISODateString | null;
  messages: NourMessage[];
  explanationScore: Percent;
  comprehension: Percent;
  matchedKeyPointIds: ID[];
  missingKeyPointIds: ID[];
  hintsUsed: number;
  outcome: SessionOutcome;
  /** مراحل الحوار (تُضاف في المرحلة 3؛ غائبة في جلسات بيانات الانطلاق القديمة). */
  stages?: SessionStage[];
  /** فهرس المرحلة الحالية داخل stages. */
  stageIndex?: number;
  /** التشخيص الناتج عن الجلسة إن وُجدت فجوة. */
  diagnosisId?: ID | null;
  /** إتقان الطالب للمفهوم قبل بدء الجلسة (null إن لم يُقَس سابقاً). */
  previousMastery?: Percent | null;
  /** المتطلبات الضعيفة التي فحصها مرشد بسؤال استقصائي في هذه الجلسة (مرة لكل متطلب). */
  prerequisiteProbed?: ID[];
}

export type AttemptPhase = "assessment" | "verification";

/** محاولة إجابة طالب عن سؤال معتمد، بعد التقييم الدلالي. */
export interface ConceptAttempt {
  id: ID;
  studentId: ID;
  sectionId: ID;
  conceptId: ID;
  questionId: ID;
  kind: QuestionKind;
  phase: AttemptPhase;
  answerText: string;
  score: Percent;
  /** نسبة النقاط الرئيسة المغطاة. */
  coverage: UnitInterval;
  matchedKeyPointIds: ID[];
  missingKeyPointIds: ID[];
  hasExample: boolean;
  hasReasoning: boolean;
  durationSec: number;
  submittedAt: ISODateString;
  /** الجلسة التي أنتجت المحاولة (للمحاولات القادمة من حوار مرشد). */
  sessionId?: ID | null;
}

/** حالة إتقان طالب لمفهوم واحد (معرّفها studentId:conceptId). */
export interface MasteryRecord {
  id: ID;
  studentId: ID;
  courseId: ID;
  conceptId: ID;
  status: MasteryStatus;
  bestScore: Percent;
  lastScore: Percent;
  attempts: number;
  /** متوسط درجات كل نوع سؤال (للأنواع التي أُجيب عنها فقط). */
  kindScores: Partial<Record<QuestionKind, Percent>>;
  updatedAt: ISODateString;
}

/* ════════════════════════════════════════════════════════════
 * 6) التشخيص الرباعي، الخطة العلاجية، إعادة التحقق
 * ════════════════════════════════════════════════════════════ */

/**
 * التشخيص الرباعي للفجوات:
 *  - concept_misunderstanding: عدم فهم المفهوم
 *  - weak_linking:             ضعف الربط
 *  - weak_application:         ضعف التطبيق
 *  - analysis_difficulty:      صعوبة التحليل
 */
export const GAP_TYPES = [
  "concept_misunderstanding",
  "weak_linking",
  "weak_application",
  "analysis_difficulty",
] as const;
export type GapType = (typeof GAP_TYPES)[number];

export interface GapEvidence {
  dimension: GapType;
  score: Percent;
  threshold: Percent;
  questionId: ID | null;
  note: string;
}

export interface GapDiagnosis {
  id: ID;
  studentId: ID;
  sectionId: ID;
  conceptId: ID;
  cloId: ID;
  primaryGap: GapType;
  secondaryGaps: GapType[];
  /** درجة كل بُعد (null إذا لم يُقَس بعد). */
  dimensionScores: Record<GapType, Percent | null>;
  confidence: UnitInterval;
  evidence: GapEvidence[];
  diagnosedAt: ISODateString;
  /** true بعد نجاح إعادة التحقق. */
  resolved: boolean;
  /** السبب المستخلص من إجابة الطالب نفسها (المرحلة 3). */
  reason?: string;
  /** صفحات المحاضرة المرتبطة بالفجوة. */
  pages?: number[];
  /** عناوين النقاط التي لم يغطّها الطالب. */
  missingLabels?: string[];
  /** مقتطف من كلام الطالب استند إليه التشخيص. */
  quote?: string | null;
  /** اقتباسات الصفحات المعتمدة التي تسند التشخيص (المرحلة 4). */
  citations?: Citation[];
  rag?: RagMeta;
}

export const REMEDIAL_STEP_KINDS = [
  "prerequisite_review",
  "simple_explanation",
  "worked_example",
  "linking_map",
  "practice_task",
  "analysis_task",
  "check_question",
] as const;
export type RemedialStepKind = (typeof REMEDIAL_STEP_KINDS)[number];

/** صف في خريطة الربط: مفهوم ← علاقة ← مفهوم. */
export interface RemedialLinkRow {
  left: string;
  relation: string;
  right: string;
}

/** محتوى النشاط العلاجي المخصَّص بحسب نوع الفجوة (المرحلة 3). */
export interface RemedialContent {
  engine: "ai" | "offline";
  /** النص الرئيس: شرح مبسّط أو سيناريو أو نص المسألة. */
  body: string;
  /** تشبيه بصري (لعدم فهم المفهوم). */
  analogy: string | null;
  /** نقاط أو خطوات مرتّبة تُعرض كمخطط. */
  bullets: string[];
  /** صفوف خريطة الربط (لضعف الربط). */
  rows: RemedialLinkRow[];
  /** أسئلة موجِّهة (دراسة حالة) أو تلميحات تدريجية (تدريب موجَّه). */
  hints: string[];
  /** مخطط الحل يُكشف بعد محاولة الطالب. */
  solution: string | null;
  /** خيارات سؤال التحقق (بلا الإجابة الصحيحة). */
  options: string[];
  /** صفحات المحاضرة المرجعية. */
  pages: number[];
  /** هل يلزم الطالب كتابة استجابة لإتمام الخطوة؟ */
  requiresResponse: boolean;
  /** اقتباسات الصفحات المعتمدة التي يستند إليها النشاط (المرحلة 4). */
  citations?: Citation[];
  rag?: RagMeta;
}

export interface RemedialStep {
  id: ID;
  order: number;
  kind: RemedialStepKind;
  title: string;
  description: string;
  /** المفهوم المقصود بالخطوة (قد يكون مفهوماً سابقاً). */
  conceptId: ID;
  estimatedMinutes: number;
  completed: boolean;
  completedAt: ISODateString | null;
  /** المحتوى المخصَّص (يُولَّد عند فتح الخطة إن غاب). */
  content?: RemedialContent;
  /** استجابة الطالب للمهمة التطبيقية/التحليلية/الربطية. */
  response?: string | null;
  /** درجة المحرك على الاستجابة (0–100). */
  responseScore?: Percent | null;
}

export const REMEDIAL_PLAN_STATUSES = [
  "assigned",
  "in_progress",
  "completed",
  "verified",
  "verification_failed",
] as const;
export type RemedialPlanStatus = (typeof REMEDIAL_PLAN_STATUSES)[number];

/** المسار العلاجي المخصّص بحسب نوع الفجوة. */
export interface RemedialPlan {
  id: ID;
  studentId: ID;
  sectionId: ID;
  conceptId: ID;
  diagnosisId: ID;
  gapType: GapType;
  steps: RemedialStep[];
  status: RemedialPlanStatus;
  assignedBy: ID | null;
  assignedAt: ISODateString;
  dueAt: ISODateString;
  completedAt: ISODateString | null;
  verificationId: ID | null;
  /** رقم المحاولة العلاجية لنفس التشخيص (1 للأولى). */
  round?: number;
}

export interface VerificationSnapshot {
  score: Percent;
  status: MasteryStatus;
  takenAt: ISODateString;
  attemptIds: ID[];
}

/** نتيجة إعادة التحقق بعد إتمام الخطة العلاجية: قبل / بعد. */
export interface VerificationResult {
  id: ID;
  planId: ID;
  studentId: ID;
  conceptId: ID;
  before: VerificationSnapshot;
  after: VerificationSnapshot;
  /** after.score - before.score */
  delta: number;
  improved: boolean;
  /** نجح إذا بلغت الدرجة حد الإتقان. */
  passed: boolean;
  gapResolved: boolean;
  verifiedAt: ISODateString;
  /** تفصيل الأبعاد المُعاد اختبارها: قبل/بعد (المرحلة 3). */
  dimensions?: VerificationDimension[];
}

export interface VerificationDimension {
  gap: GapType;
  kind: QuestionKind;
  questionId: ID;
  before: Percent | null;
  after: Percent;
  /** ملاحظة المحرك على إجابة إعادة التحقق. */
  feedback: string;
}

/* ════════════════════════════════════════════════════════════
 * 8) ضمان الجودة والتنبؤ بالتعثر
 * ════════════════════════════════════════════════════════════ */

export const RISK_LEVELS = ["low", "moderate", "high", "critical"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export interface ConfidenceInterval {
  lower: UnitInterval;
  upper: UnitInterval;
  /** مستوى الثقة (مثل 0.95). */
  level: number;
}

export interface RiskDriver {
  key: string;
  label: string;
  /** أثر العامل على الخطر؛ موجب = يرفع الخطر، سالب = يخفضه. */
  contribution: number;
  /** شرح رقمي مختصر للعامل من بيانات الطالب (المرحلة 6)، مثل «3 مفاهيم بفجوة تطبيق». */
  detail?: string;
}

/** مؤشر التنبؤ بالتعثر مع فترة الثقة ونسبة عدم اليقين. */
export interface StruggleRisk {
  /** احتمال التعثر من 0 إلى 1. */
  riskScore: UnitInterval;
  riskLevel: RiskLevel;
  confidenceInterval: ConfidenceInterval;
  /** نسبة عدم اليقين: نصف عرض فترة الثقة بالنقاط المئوية (± %). */
  uncertainty: Percent;
  drivers: RiskDriver[];
  /** أفق التنبؤ بالأسابيع. */
  horizonWeeks: number;
  /** حجم العيّنة التي بُني عليها التقدير. */
  sampleSize: number;
  modelVersion: string;
  calculatedAt: ISODateString;
}

export interface TrendPoint {
  label: string;
  value: number;
}

export interface StudentRiskProfile {
  studentId: ID;
  sectionId: ID;
  courseId: ID;
  risk: StruggleRisk;
  masteredConcepts: number;
  gapConcepts: number;
  openRemedialPlans: number;
  lastActivityAt: ISODateString;
}

export interface CLOAttainment {
  cloId: ID;
  courseId: ID;
  attainment: Percent;
  target: Percent;
  met: boolean;
  studentsAssessed: number;
  studentsBelowTarget: number;
}

export type GapDistribution = Record<GapType, number>;

export interface CourseQASummary {
  courseId: ID;
  sectionIds: ID[];
  enrolled: number;
  assessedStudents: number;
  averageMastery: Percent;
  cloAttainment: CLOAttainment[];
  gapDistribution: GapDistribution;
  weakestConceptIds: ID[];
  courseRisk: StruggleRisk;
  remedialCompletionRate: Percent;
  verificationSuccessRate: Percent;
}

export type RecommendationSeverity = "info" | "warning" | "critical";
export type RecommendationScope = "course" | "department" | "college";

export interface QARecommendation {
  id: ID;
  severity: RecommendationSeverity;
  scope: RecommendationScope;
  targetId: ID;
  title: string;
  rationale: string;
  suggestedAction: string;
}

/** تحليلات ضمان الجودة على مستوى القسم. */
export interface DepartmentQAAnalytics {
  id: ID;
  departmentId: ID;
  term: string;
  generatedAt: ISODateString;
  courses: CourseQASummary[];
  enrolledStudents: number;
  averageMastery: Percent;
  /** نسبة المخرجات التي بلغت هدفها من إجمالي مخرجات القسم. */
  cloAttainmentRate: Percent;
  gapDistribution: GapDistribution;
  atRiskStudents: StudentRiskProfile[];
  departmentRisk: StruggleRisk;
  trend: TrendPoint[];
  recommendations: QARecommendation[];
}

export interface DepartmentSnapshot {
  departmentId: ID;
  name: string;
  enrolledStudents: number;
  averageMastery: Percent;
  cloAttainmentRate: Percent;
  atRiskCount: number;
  risk: StruggleRisk;
}

/** تحليلات ضمان الجودة على مستوى الكلية. */
export interface CollegeQAAnalytics {
  id: ID;
  collegeId: ID;
  term: string;
  generatedAt: ISODateString;
  departments: DepartmentSnapshot[];
  enrolledStudents: number;
  averageMastery: Percent;
  cloAttainmentRate: Percent;
  gapDistribution: GapDistribution;
  collegeRisk: StruggleRisk;
  trend: TrendPoint[];
  recommendations: QARecommendation[];
}

export interface QualityAssuranceData {
  departments: DepartmentQAAnalytics[];
  colleges: CollegeQAAnalytics[];
}

/* ════════════════════════════════════════════════════════════
 * 9) جذر قاعدة البيانات وحالة النظام
 * ════════════════════════════════════════════════════════════ */

export interface DatabaseMeta {
  /** يزيد عند أي تغيير في بنية db.json يتطلب ترحيلاً. */
  schemaVersion: number;
  appVersion: string;
  seededAt: ISODateString;
  updatedAt: ISODateString;
  /** عدّاد يزيد مع كل عملية كتابة. */
  revision: number;
}

/* ════════════════════ المستخدمون والأدوار (المرحلة 5) ════════════════════ */

/**
 * الأدوار الثلاثة:
 *  - student:    طالب — لوحته وجلسات مرشد وتشخيصه وخططه فقط.
 *  - instructor: مدرس مساق — محاضراته ونطاق صفحاته وأسئلته وتقدم طلبة شعبه.
 *  - dept_head:  رئيس قسم — مدرس بصلاحيات إضافية: يقرأ الرسائل السرية للطلبة ويرد عليها (لا يصل إليها المدرس العادي).
 *  - qa_admin:   ضمان الجودة — لوحة القسم والكلية، تحقق CLOs، مقارنة الشعب (قراءة فقط).
 */
export const USER_ROLES = ["student", "instructor", "dept_head", "qa_admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** حساب دخول. كلمة المرور لا تُخزَّن إلا مجزّأة (scrypt)؛ والحساب التجريبي بلا كلمة مرور (hash فارغ). */
export interface UserAccount {
  id: ID;
  role: UserRole;
  /** بالأحرف الصغيرة، فريد. */
  email: string;
  /** للطلبة: الرقم الجامعي (فريد). */
  studentNumber: string | null;
  displayName: string;
  /** ربط الحساب بسجل الطالب (role=student). */
  studentId: ID | null;
  /** ربط الحساب بسجل المدرس (role=instructor أو dept_head). */
  teacherId: ID | null;
  /** القسم الذي يشرف عليه الحساب (role=qa_admin). */
  departmentId: ID | null;
  /** صيغة: scrypt$N$r$p$salt$hash — أو "" لحساب العرض بلا كلمة مرور. */
  passwordHash: string;
  /** المعرّف الثابت لحساب Google (claim `sub`) بعد أول دخول عبره؛ يُفضَّل على البريد للمطابقة. */
  googleSub?: string;
  /** صورة الملف الشخصي كـ data URL مضغوطة (jpeg/png/webp)؛ تُقدَّم عبر /api/profile/avatar ولا تُضمَّن في استجابات الجلسة. */
  avatar?: string;
  /** وقت آخر تغيير للصورة (لكسر الكاش في المتصفح). */
  avatarUpdatedAt?: ISODateString;
  /** حساب عرض تجريبي (الدخول السريع فقط، ويُرفض إن لم يُفعَّل وضع العرض). */
  demo: boolean;
  disabled: boolean;
  createdAt: ISODateString;
  lastLoginAt: ISODateString | null;
}


/* ════════════════════ أدوات المحاضرة المباشرة: كويز مباشر وحضور وغياب ════════════════════ */

/** سؤال مجهول الهوية من طالب أثناء المحاضرة. لا يُخزَّن فيه أي معرّف للطالب عمداً. */
export const ANON_QUESTION_STATUSES = ["new", "answered", "dismissed"] as const;
export type AnonQuestionStatus = (typeof ANON_QUESTION_STATUSES)[number];

export interface AnonQuestion {
  id: ID;
  sectionId: ID;
  text: string;
  status: AnonQuestionStatus;
  createdAt: ISODateString;
  handledAt: ISODateString | null;
  /** ختم SHA-256 على (id, sectionId, text, createdAt) يكشف أي تعديل لاحق على نص السؤال. بلا أي معرّف للكاتب. */
  hash?: string;
}

/** سجل رسائل المدرس (صادرة إلى طلبة) وردود الطلبة (واردة). كل إشعار طالب مرتبط بسجل منها عبر messageId. */
export interface TeacherMessage {
  id: ID;
  sectionId: ID;
  courseId: ID;
  /** out: من المدرس إلى طلبة · in: رسالة/رد من طالب إلى المدرس. */
  direction: "out" | "in";
  /** reply: رد على رسالة · direct: رسالة مبادَرة من طالب إلى مدرسه. */
  kind: NotificationKind | "reply" | "direct";
  /** المدرس صاحب السجل (مرسِل الرسائل الصادرة، ومستلم الواردة). */
  teacherId: ID;
  /** out: المستلمون · in: الطالب المرسِل وحده. */
  studentIds: ID[];
  /** حساب المرسِل (المدرس للصادر، الطالب للوارد). */
  senderUserId: ID | null;
  senderName: string;
  title: string;
  body: string;
  /** رد على رسالة سابقة (in فقط). */
  parentId: ID | null;
  createdAt: ISODateString;
  /** وقت اطلاع المدرس على الرد (in فقط؛ null = غير مقروء). */
  readByTeacherAt: ISODateString | null;
  /**
   * وقت حذف المدرس لهذا الوارد من «مركز الإشعارات» (in فقط؛ غائب/null = ظاهر). الحذف إخفاءٌ من مركز الإشعارات بعد أرشفة نسخة منه؛
   * الرسالة نفسها تبقى في «سجل الرسائل» وعند الطالب لأن السجل مختوم وإلحاق فقط. الحقل تشغيلي ولا يدخل في الختم.
   */
  teacherClearedAt?: ISODateString | null;
  /** سلسلة تجزئة غير قابلة للتعديل: hash = SHA-256(prevHash + الحقول الثابتة). حذف أو تعديل أي رسالة يكسر السلسلة. */
  prevHash?: string | null;
  hash?: string;
}

export const GROUP_COVER_COLORS = ["sky", "emerald", "amber", "rose", "violet", "teal"] as const;
export type GroupCoverColor = (typeof GROUP_COVER_COLORS)[number];

export const LIVE_QUIZ_STATUSES = ["draft", "live", "closed"] as const;
export type LiveQuizStatus = (typeof LIVE_QUIZ_STATUSES)[number];

export interface LiveQuizQuestion {
  id: ID;
  text: string;
  /** 2–5 خيارات. */
  options: string[];
  /** فهرس الخيار الصحيح. */
  correctIndex: number;
}

export interface LiveQuizAnswer {
  studentId: ID;
  questionId: ID;
  /** فهرس الخيار الذي اختاره الطالب. */
  choice: number;
  correct: boolean;
  answeredAt: ISODateString;
}

/** محاولات مغادرة صفحة الكويز لطالب أثناء الاختبار؛ بعد الحد الأقصى يُقفل الكويز عليه. */
export interface LiveQuizViolation {
  studentId: ID;
  count: number;
  lastAt: ISODateString;
  locked: boolean;
}

/** كويز مباشر تنشئه المدرّسة لمجموعتها أثناء المحاضرة؛ إجابة واحدة نهائية لكل طالب في كل سؤال. */
export interface LiveQuiz {
  id: ID;
  sectionId: ID;
  courseId: ID;
  teacherId: ID;
  title: string;
  questions: LiveQuizQuestion[];
  status: LiveQuizStatus;
  answers: LiveQuizAnswer[];
  /** مخالفات مغادرة الصفحة (المخطط 6)؛ غيابها يعني لا مخالفات. */
  violations?: LiveQuizViolation[];
  createdAt: ISODateString;
  launchedAt: ISODateString | null;
  closedAt: ISODateString | null;
}

export const ATTENDANCE_STATUSES = ["present", "absent", "late"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface AttendanceMark {
  studentId: ID;
  status: AttendanceStatus;
  /** كيف سُجِّلت الحالة: يدوياً من المدرس أو بمسح رمز QR (غيابه ⇒ يدوي). */
  method?: "manual" | "qr";
  /** وقت المسح الفعلي عند التسجيل بـ QR. */
  scannedAt?: ISODateString;
}

/**
 * جلسة حضور بـ QR: يفتحها المدرس في بداية المحاضرة فيتجدد الرمز كل 15 ثانية (يُشتق من سر الخادم والشريحة الزمنية ولا يُخزَّن).
 * من يمسح بعد `lateAfterMinutes` من البدء يُسجَّل متأخراً (والمتأخر يُحسب غائباً في Excel التراكمي).
 */
export interface AttendanceSession {
  id: ID;
  sectionId: ID;
  courseId: ID;
  teacherId: ID;
  /** تاريخ الكشف الذي تكتب فيه الجلسة (YYYY-MM-DD). */
  date: string;
  title: string;
  startedAt: ISODateString;
  /** null ⇒ الجلسة مفتوحة. */
  endedAt: ISODateString | null;
  /** بعد هذه الدقائق من البدء يُسجَّل من يمسح «متأخراً». */
  lateAfterMinutes: number;
  /** عدد المسحات الناجحة (للعرض السريع). */
  scanCount: number;
}

/** كشف حضور محاضرة واحدة لمجموعة في يوم معيّن (واحد لكل مجموعة لكل تاريخ). */
export interface AttendanceSheet {
  id: ID;
  sectionId: ID;
  courseId: ID;
  teacherId: ID;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  marks: AttendanceMark[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

/* ════════════════════ خطط المدرس العلاجية المقترحة (المخطط 8) ════════════════════ */

export const TEACHER_PLAN_STATUSES = ["suggested", "approved", "applied", "dismissed"] as const;
export type TeacherPlanStatus = (typeof TEACHER_PLAN_STATUSES)[number];

export const TEACHER_PLAN_ACTION_KINDS = ["reteach", "practice", "outreach", "attendance_followup", "quiz_review"] as const;
export type TeacherPlanActionKind = (typeof TEACHER_PLAN_ACTION_KINDS)[number];

/** إجراء عملي واحد ضمن خطة المدرس (يعدّله المدرس قبل الاعتماد). */
export interface TeacherPlanAction {
  id: ID;
  kind: TeacherPlanActionKind;
  title: string;
  detail: string;
}

/** دليل رقمي يشرح لماذا اقتُرحت الخطة (من أداء الطلبة والكويزات والغياب). */
export interface TeacherPlanEvidence {
  label: string;
  value: string;
}

/**
 * خطة علاجية يقترحها الذكاء الاصطناعي للمدرس نفسه لمجموعة معيّنة.
 * اقتراح ← (تعديل) ← اعتماد ← تطبيق (إشعار الطلبة المستهدفين) أو إهمال. لا يصل أي شيء للطلبة قبل التطبيق.
 */
export interface TeacherPlan {
  id: ID;
  teacherId: ID;
  sectionId: ID;
  courseId: ID;
  status: TeacherPlanStatus;
  /** من أنتج النص: نموذج الذكاء أو القواعد المحلية الاحتياطية. */
  source: "ai" | "rules";
  title: string;
  summary: string;
  focusConceptIds: ID[];
  targetStudentIds: ID[];
  actions: TeacherPlanAction[];
  evidence: TeacherPlanEvidence[];
  teacherNote: string;
  /** بصمة البيانات وقت التوليد لمنع تكرار اقتراح مطابق. */
  fingerprint: string;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  editedAt: ISODateString | null;
  approvedAt: ISODateString | null;
  appliedAt: ISODateString | null;
  appliedCount: number;
  dismissedAt: ISODateString | null;
}

/* ════════════════════ التنبيهات والتكامل (المرحلة 6) ════════════════════ */

/** أنواع الإشعارات الموجَّهة للطالب: العلاجي القديم + إشعارات أنشطة المدرس + الغياب + الرسائل الشخصية. */
export const NOTIFICATION_KINDS = ["remedial_alert", "lecture_update", "quiz_launched", "poll_launched", "group_update", "absence", "message", "online_lecture", "assignment"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** إشعار موجَّه لطالب (علاجي من المدرس/الجودة، أو تحديث مساق، أو غياب، أو رسالة شخصية) يظهر في لوحة الطالب. */
export interface StudentNotification {
  id: ID;
  studentId: ID;
  sectionId: ID;
  courseId: ID;
  /** المفهوم الأهم الذي يخصه التنبيه (أضعف مفهوم مفتوح). */
  conceptId: ID | null;
  /** الخطة العلاجية المفتوحة المرتبطة إن وُجدت. */
  planId: ID | null;
  kind: NotificationKind;
  /** الرسالة/السجل الأصلي في سجل المدرس (المخطط 6) إن وُجد. */
  messageId?: ID | null;
  title: string;
  message: string;
  /** اسم المرسِل كما يراه الطالب. */
  senderName: string;
  /** حساب المرسِل (null عند الإرسال برمز البرمجة). */
  senderUserId: ID | null;
  /** خطر التعثر وقت الإرسال (0–1). */
  riskScore: UnitInterval;
  createdAt: ISODateString;
  readAt: ISODateString | null;
}

export type ClassroomProviderKind = "google" | "bridge";
export type ClassroomSyncAction = "import_students" | "import_lecture";

/** سجل عملية مزامنة مع Google Classroom (أو الجسر التفاعلي). */
export interface ClassroomSyncLog {
  id: ID;
  userId: ID | null;
  actorName: string;
  provider: ClassroomProviderKind;
  action: ClassroomSyncAction;
  classroomCourseId: string;
  classroomCourseName: string;
  /** معرّف العنصر المستورد في Classroom (مادة المحاضرة) لمنع الاستيراد المكرّر. */
  externalRef: string | null;
  sectionId: ID | null;
  courseId: ID | null;
  lectureId: ID | null;
  /** طلبة/محاضرات أُنشئت. */
  created: number;
  /** طلبة موجودون مسبقاً رُبطوا ولم يُكرَّروا. */
  matched: number;
  skipped: number;
  message: string;
  at: ISODateString;
}

/** ربط حساب مدرس بحساب Google (الرموز مشفّرة AES-256-GCM، ولا تظهر في أي استجابة). */
export interface ClassroomLink {
  id: ID;
  userId: ID;
  googleEmail: string | null;
  /** iv.tag.cipher بصيغة base64url. */
  tokenCipher: string;
  scope: string;
  accessExpiresAt: ISODateString;
  connectedAt: ISODateString;
}

/** كل ما يُحفظ في .data/db.json. */
/** خيار في استطلاع مباشر. */
export interface PollOption {
  id: ID;
  text: string;
}

/** صوت طالب واحد (صوت واحد لكل طالب؛ يمكنه تغييره ما دام الاستطلاع مفتوحاً). */
export interface PollVote {
  studentId: ID;
  optionId: ID;
  votedAt: ISODateString;
}

/** استطلاع مباشر يرسله المدرس إلى مجموعته أثناء المحاضرة (المخطط 7). */
export interface Poll {
  id: ID;
  sectionId: ID;
  teacherId: ID;
  question: string;
  options: PollOption[];
  status: "open" | "closed";
  /** هل يرى الطلبة النتائج والنسب؟ (يتحكم به المدرس في أي وقت). */
  shareResults: boolean;
  votes: PollVote[];
  createdAt: ISODateString;
  closedAt: ISODateString | null;
}

export interface EduMasterDatabase {
  meta: DatabaseMeta;
  colleges: College[];
  departments: Department[];
  teachers: Teacher[];
  students: Student[];
  courses: Course[];
  sections: Section[];
  lectures: Lecture[];
  chunks: PageChunk[];
  concepts: Concept[];
  questions: Question[];
  sessions: NourSession[];
  attempts: ConceptAttempt[];
  mastery: MasteryRecord[];
  diagnoses: GapDiagnosis[];
  remedialPlans: RemedialPlan[];
  verifications: VerificationResult[];
  /** حسابات الدخول (لا تُعرض عبر /api/state ولا تُعدَّل عبر PATCH). */
  users: UserAccount[];
  /** تنبيهات علاجية موجَّهة للطلبة (المرحلة 6). */
  notifications: StudentNotification[];
  /** سجل مزامنات Google Classroom (المرحلة 6). */
  classroomSyncs: ClassroomSyncLog[];
  /** روابط OAuth لحسابات المدرسين (سرّية؛ لا تُعرض ولا تُستبدل عبر الاستيراد). */
  classroomLinks: ClassroomLink[];
  /** الكويزات المباشرة داخل المحاضرة (المخطط 5). */
  liveQuizzes: LiveQuiz[];
  /** كشوف الحضور والغياب (المخطط 5). */
  attendance: AttendanceSheet[];
  /** الأسئلة المجهولة أثناء المحاضرة (المخطط 6). */
  anonQuestions: AnonQuestion[];
  /** سجل رسائل المدرس وردود الطلبة (المخطط 6). */
  messages: TeacherMessage[];
  /** الاستطلاعات المباشرة (المخطط 7). */
  polls: Poll[];
  /** جلسات الحضور بـ QR (المخطط 8). */
  attendanceSessions: AttendanceSession[];
  /** الخطط العلاجية المقترحة للمدرسين (المخطط 8). */
  teacherPlans: TeacherPlan[];
  /** رسائل الطلبة السرية إلى رئيس القسم فقط (المخطط 9)، معرَّفة بالاسم؛ ورسائل المخطط 9 المجهولة بقيت بالاسم العام القديم (المخطط 10). */
  confidentialMessages: ConfidentialMessage[];
  /** الواجبات التي ينشئها المدرس لمجموعته (المخطط 11). */
  assignments: Assignment[];
  /** تسليمات الطلبة للواجبات (المخطط 11)؛ بايتات الملفات في جدول مستقل لا في القاعدة JSON. */
  assignmentSubmissions: AssignmentSubmission[];
  qa: QualityAssuranceData;
}

/* ════════════════════ الواجبات (المخطط 11) ════════════════════ */

/** ملف مرفق (مرجع المدرس أو تسليم الطالب): البايتات تُحفظ خارج السجل (BYTEA أو قرص)، والسجل يحمل بياناته الوصفية فقط. */
export interface AssignmentFileRef {
  /** معرّف الملف في مخزن الملفات. */
  fileId: ID;
  name: string;
  mime: string;
  sizeBytes: number;
}

/** واجب ينشئه مدرس المجموعة؛ يظهر لطلبتها فقط. */
export interface Assignment {
  id: ID;
  sectionId: ID;
  courseId: ID;
  teacherId: ID;
  title: string;
  /** التعليمات (اختيارية؛ نص عادي). */
  description: string;
  /** الموعد النهائي (اختياري). null = بلا موعد. */
  dueAt: ISODateString | null;
  maxGrade: number;
  /** ملف مرجعي من الدكتور (اختياري). */
  attachment: AssignmentFileRef | null;
  /** open: يقبل التسليم · closed: أغلقه المدرس. */
  status: "open" | "closed";
  createdAt: ISODateString;
  closedAt: ISODateString | null;
}

/** تسليم طالب لواجب (تسليم واحد لكل طالب؛ يستبدل الطالب ملفه ما دام الواجب مفتوحاً وغير مقيَّم). */
export interface AssignmentSubmission {
  id: ID;
  assignmentId: ID;
  /** مكرَّر من الواجب لتمكين فهارس/سياسات الوصول على مستوى المجموعة. */
  sectionId: ID;
  studentId: ID;
  file: AssignmentFileRef | null;
  note: string;
  submittedAt: ISODateString;
  /** يبقى تاريخ التسليم الأول؛ يتغيّر هذا عند الاستبدال. */
  updatedAt: ISODateString;
  /** سُلّم بعد الموعد النهائي (يُحتسب وقت التسليم/الاستبدال ولا يتغير بعد ذلك). */
  late: boolean;
  grade: number | null;
  feedback: string;
  gradedAt: ISODateString | null;
}

/* ════════════════════ الرسائل السرية إلى رئيس القسم (المخطط 9) ════════════════════ */

export const CONFIDENTIAL_STATUSES = ["new", "read", "answered"] as const;
export type ConfidentialStatus = (typeof CONFIDENTIAL_STATUSES)[number];

export interface ConfidentialReply {
  id: ID;
  text: string;
  createdAt: ISODateString;
}

/**
 * رسالة خاصة («اسأل بسرية») من طالب إلى رئيس القسم، معرَّفة بالاسم دائماً: لا يراها بقية الطلبة ولا مدرسو المساقات،
 * ويرى رئيس القسم اسم الطالب ورقمه الجامعي في كل رسالة. لا يوجد إرسال مجهول (أُلغي في المخطط 10).
 * `studentId = null` لا يحدث إلا في رسائل قديمة أُرسلت مجهولةً قبل المخطط 10 ورُحِّلت باسم عام (راجع LEGACY_ANONYMOUS_NAME).
 */
export interface ConfidentialMessage {
  id: ID;
  studentId: ID | null;
  studentName: string;
  studentNumber: string | null;
  subject: string;
  text: string;
  status: ConfidentialStatus;
  replies: ConfidentialReply[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

/** أسماء المجموعات القابلة للتعديل عبر PATCH (كلها مصفوفات بمعرّف id). */
export const COLLECTION_NAMES = [
  "colleges",
  "departments",
  "teachers",
  "students",
  "courses",
  "sections",
  "lectures",
  "chunks",
  "concepts",
  "questions",
  "sessions",
  "attempts",
  "mastery",
  "diagnoses",
  "remedialPlans",
  "verifications",
] as const;
export type CollectionName = (typeof COLLECTION_NAMES)[number];

export interface IntegrityIssue {
  severity: "error" | "warning";
  collection: string;
  id: ID | null;
  message: string;
}

export interface IntegrityReport {
  ok: boolean;
  checkedAt: ISODateString;
  errors: number;
  warnings: number;
  issues: IntegrityIssue[];
}

export interface CollectionCount {
  name: CollectionName | "qa.departments" | "qa.colleges";
  count: number;
}

/** ملخص حالة النظام الذي يعيده GET /api/state. */
export interface SystemStatus {
  app: string;
  version: string;
  status: "ok" | "degraded";
  schemaVersion: number;
  revision: number;
  seededAt: ISODateString;
  updatedAt: ISODateString;
  storage: {
    dataFile: string;
    sizeBytes: number;
    /** false عندما يعمل النظام من الذاكرة لأن نظام الملفات للقراءة فقط. */
    persistent: boolean;
    mode: "file" | "memory" | "postgres";
    /** سبب التحويل إلى الذاكرة إن حدث. */
    fallbackReason: string | null;
    /** تحذير إنتاجي (ذاكرة/قرص محلي بلا PostgreSQL) أو null. */
    warning?: string | null;
  };
  counts: CollectionCount[];
  knowledgeGraph: {
    concepts: number;
    prerequisiteEdges: number;
    isAcyclic: boolean;
  };
  integrity: IntegrityReport;
}
