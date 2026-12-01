import {
  QUESTION_KINDS,
  type BloomLevel,
  type CLO,
  type College,
  type Concept,
  type Course,
  type Department,
  type DocumentFormat,
  type EduMasterDatabase,
  type ID,
  type KeyPoint,
  type Lecture,
  type PageChunk,
  type PageRange,
  type Question,
  type QuestionKind,
  type ReviewStatus,
  type RubricCriterion,
  type Section,
  type Teacher,
} from "@/types/edumaster";
import { CONCEPT_SEEDS } from "@/data/seedConcepts";
import { buildLearning, buildRoster } from "@/data/seedLearning";
import { createSeedUsers } from "@/data/seedUsers";
import { SECTION_SPECS } from "@/data/seedSections";
import { buildQualityAssurance } from "@/lib/analytics";
import { isoDaysAgo, isoPlusMinutes } from "@/lib/dates";
import { draftContextFor, draftQuestion as draftVariantQuestion, materializeQuestion } from "@/lib/questionDrafts";
import { isConceptInApprovedScope } from "@/lib/scope";
import { createRng, roundTo } from "@/lib/random";

/**
 * بيانات الانطلاق الكاملة لـ EduMaster AI (المرحلة 1).
 *
 * تُنتَج حتمياً (نفس الناتج في كل مرة) وتُحفظ في .data/db.json عند أول تشغيل:
 *   • كلية واحدة وقسم واحد و3 مدرسين
 *   • 3 مساقات و3 شعب دراسية (42 + 36 + 28 طالباً)
 *   • 6 مخرجات تعلم لكل مساق (18 مخرجاً)
 *   • 20 مفهوماً بـ 21 حافة متطلبات سابقة، و13 محاضرة، و70 مقطع صفحة
 *   • بنك أسئلة بأربعة أنواع لكل مفهوم (80 سؤالاً أساسياً + 57 صيغة معتمدة ومنشورة لإعادة التحقق = 137) بحالات اعتماد مختلفة
 *   • محاولات وإتقان وتشخيص رباعي وخطط علاجية وإعادة تحقق
 *   • تحليلات جودة للقسم والكلية محسوبة من البيانات نفسها
 */

export const SCHEMA_VERSION = 11;
export const APP_VERSION = "3.0.0";
export const SEED_TERM = "الفصل الأول 2026/2027";

/* ════════════════════ الكلية والقسم والمدرسون ════════════════════ */

export const COLLEGE_ID: ID = "col-it";
export const DEPARTMENT_ID: ID = "dep-cs";

const COLLEGES: College[] = [
  {
    id: COLLEGE_ID,
    name: "كلية تكنولوجيا المعلومات",
    nameEn: "Faculty of Information Technology",
    deanName: "أ. د. سامي العلمي",
  },
];

const DEPARTMENTS: Department[] = [
  {
    id: DEPARTMENT_ID,
    collegeId: COLLEGE_ID,
    name: "قسم علوم الحاسوب",
    nameEn: "Department of Computer Science",
    headName: "أ. د. منى الخطيب",
  },
];

const TEACHERS: Teacher[] = [
  {
    id: "tch-sami",
    name: "د. سامي المصري",
    shortName: "د. سامي",
    title: "أستاذ مساعد",
    email: "s.masri@uni.edu",
    phone: "+970 59 123 4567",
    departmentId: DEPARTMENT_ID,
  },
  {
    id: "tch-huda",
    name: "د. هدى النجار",
    shortName: "د. هدى",
    title: "أستاذ مشارك",
    email: "h.najjar@uni.edu",
    phone: "+970 59 234 5678",
    departmentId: DEPARTMENT_ID,
  },
  {
    id: "tch-raed",
    name: "د. رائد السعدي",
    shortName: "د. رائد",
    title: "أستاذ مساعد",
    email: "r.saadi@uni.edu",
    phone: "+970 59 345 6789",
    departmentId: DEPARTMENT_ID,
  },
];

const TEACHER_BY_COURSE: Record<ID, ID> = {
  ds: "tch-sami",
  db: "tch-huda",
  ml: "tch-raed",
};

/* ════════════════════ المساقات ومخرجات التعلم ════════════════════ */

type CloSpec = readonly [BloomLevel, string];

interface CourseSpec {
  id: ID;
  code: string;
  name: string;
  nameEn: string;
  description: string;
  color: string;
  createdDaysAgo: number;
  clos: readonly CloSpec[];
}

const CLO_WEIGHTS = [0.2, 0.2, 0.15, 0.15, 0.15, 0.15] as const;

const COURSE_SPECS: readonly CourseSpec[] = [
  {
    id: "ds",
    code: "CS201",
    name: "هياكل البيانات والخوارزميات",
    nameEn: "Data Structures and Algorithms",
    description:
      "يتناول المساق البنى الخطية واللاخطية وتحليل تعقيد الخوارزميات، ويدرّب الطالب على تصميم حلول فعّالة باستخدام المكدس والطابور والأشجار وجداول التجزئة وخوارزميات الترتيب.",
    color: "#2563eb",
    createdDaysAgo: 70,
    clos: [
      ["understand", "يميّز الطالب بين البنى الخطية واللاخطية ويختار المناسب منها لمسألة معينة."],
      ["analyze", "يحلّل الطالب تعقيد الخوارزميات زمنياً ومكانياً باستخدام Big-O."],
      ["apply", "يطبّق الطالب المكدس والطابور في حل مسائل برمجية."],
      ["create", "يصمّم الطالب بنى بحث فعّالة باستخدام الأشجار وجداول التجزئة."],
      ["evaluate", "يقيّم الطالب ملاءمة خوارزميات الترتيب المختلفة لحجم البيانات وطبيعتها."],
      ["analyze", "يتتبّع الطالب تنفيذ الدوال العودية ويفسّر سلوك مكدس الاستدعاءات."],
    ],
  },
  {
    id: "db",
    code: "CS220",
    name: "نظم قواعد البيانات",
    nameEn: "Database Systems",
    description:
      "يؤسس المساق للنموذج العلائقي وتصميم الجداول والتطبيع ولغة SQL والفهارس والمعاملات، مع التركيز على بناء مخططات سليمة وكتابة استعلامات فعّالة.",
    color: "#7c3aed",
    createdDaysAgo: 70,
    clos: [
      ["create", "يصمّم الطالب مخطط جداول علائقية سليمة بمفاتيح أساسية وأجنبية."],
      ["apply", "يطبّق الطالب قواعد التطبيع حتى الصيغة الثالثة."],
      ["apply", "يكتب الطالب استعلامات SQL تتضمن ربط الجداول والتجميع."],
      ["understand", "يفسّر الطالب خصائص المعاملات ACID وأثرها على سلامة البيانات."],
      ["evaluate", "يقيّم الطالب أثر الفهارس على أداء الاستعلامات ويختار الفهرس المناسب."],
      ["analyze", "يحلّل الطالب متطلبات نظام معيّن ويستخرج منها الكيانات والعلاقات في مخطط ER."],
    ],
  },
  {
    id: "ml",
    code: "CS340",
    name: "مبادئ التعلم الآلي",
    nameEn: "Principles of Machine Learning",
    description:
      "يقدّم المساق أنماط التعلم الآلي وتقييم النماذج والتحسين بالانحدار التدريجي وتقسيم البيانات والتحقق المتقاطع والتحيّز والتباين ومقاييس الأداء.",
    color: "#0891b2",
    createdDaysAgo: 40,
    clos: [
      ["understand", "يفرّق الطالب بين أنماط التعلم الآلي الرئيسة ويعطي مثالاً على كل منها."],
      ["analyze", "يشخّص الطالب فرط التعلّم ويقترح طرق علاجه."],
      ["apply", "يطبّق الطالب خوارزمية الانحدار التدريجي يدوياً على دالة بسيطة."],
      ["evaluate", "يقيّم الطالب أداء النماذج باختيار المقياس المناسب للسياق."],
      ["analyze", "يفسّر الطالب مفهوم التحيّز والتباين ويربطه بقلة التعلّم وفرط التعلّم."],
      ["create", "يصمّم الطالب خطة تقسيم بيانات وتحقق متقاطع لتقييم نموذج بصورة موثوقة."],
    ],
  },
];

function buildClos(spec: CourseSpec): CLO[] {
  return spec.clos.map(([bloomLevel, text], index) => ({
    id: `${spec.id}-clo${index + 1}`,
    courseId: spec.id,
    code: `CLO${index + 1}`,
    text,
    bloomLevel,
    weight: CLO_WEIGHTS[index] ?? 0,
    targetAttainment: bloomLevel === "create" || bloomLevel === "evaluate" ? 65 : 70,
  }));
}

/* ════════════════════ المحاضرات ════════════════════ */

interface LectureSpec {
  id: ID;
  courseId: ID;
  title: string;
  chapter: string;
  fileName: string;
  format: DocumentFormat;
  sizeKB: number;
  startPage: number;
  endPage: number;
  uploadedDaysAgo: number;
  /** النطاق الذي اعتمده المدرس (null = لم يُعتمد بعد). */
  approved: PageRange | null;
  approvedDaysAgo: number;
}

const LECTURE_SPECS: readonly LectureSpec[] = [
  // هياكل البيانات — اعتُمد الفصلان 1 و2 (والثاني جزئياً حتى الصفحة 30)
  {
    id: "ds-l1", courseId: "ds", title: "البنى الخطية", chapter: "الفصل 1: البنى الخطية",
    fileName: "الفصل 1 – البنى الخطية.pdf", format: "pdf", sizeKB: 2840,
    startPage: 1, endPage: 18, uploadedDaysAgo: 60,
    approved: { from: 1, to: 18 }, approvedDaysAgo: 55,
  },
  {
    id: "ds-l2", courseId: "ds", title: "المكدس والطابور", chapter: "الفصل 2: المكدس والطابور",
    fileName: "الفصل 2 – المكدس والطابور.pptx", format: "pptx", sizeKB: 5120,
    startPage: 19, endPage: 34, uploadedDaysAgo: 52,
    approved: { from: 19, to: 30 }, approvedDaysAgo: 40,
  },
  {
    id: "ds-l3", courseId: "ds", title: "الأشجار", chapter: "الفصل 3: الأشجار",
    fileName: "الفصل 3 – الأشجار.pdf", format: "pdf", sizeKB: 3310,
    startPage: 35, endPage: 52, uploadedDaysAgo: 44,
    approved: null, approvedDaysAgo: 0,
  },
  {
    id: "ds-l4", courseId: "ds", title: "التجزئة", chapter: "الفصل 4: التجزئة",
    fileName: "الفصل 4 – التجزئة.docx", format: "docx", sizeKB: 980,
    startPage: 53, endPage: 66, uploadedDaysAgo: 30,
    approved: null, approvedDaysAgo: 0,
  },
  {
    id: "ds-l5", courseId: "ds", title: "الترتيب والبحث", chapter: "الفصل 5: الترتيب والبحث",
    fileName: "الفصل 5 – الترتيب والبحث.pdf", format: "pdf", sizeKB: 2650,
    startPage: 67, endPage: 80, uploadedDaysAgo: 12,
    approved: null, approvedDaysAgo: 0,
  },
  // قواعد البيانات — اعتُمدت ثلاثة فصول (الثالث جزئياً حتى الصفحة 30)
  {
    id: "db-l1", courseId: "db", title: "النموذج العلائقي", chapter: "الفصل 1: النموذج العلائقي",
    fileName: "الفصل 1 – النموذج العلائقي.pdf", format: "pdf", sizeKB: 1900,
    startPage: 1, endPage: 12, uploadedDaysAgo: 58,
    approved: { from: 1, to: 12 }, approvedDaysAgo: 52,
  },
  {
    id: "db-l2", courseId: "db", title: "تصميم الجداول", chapter: "الفصل 2: تصميم الجداول",
    fileName: "الفصل 2 – تصميم الجداول.pdf", format: "pdf", sizeKB: 2300,
    startPage: 13, endPage: 21, uploadedDaysAgo: 50,
    approved: { from: 13, to: 21 }, approvedDaysAgo: 42,
  },
  {
    id: "db-l3", courseId: "db", title: "لغة SQL", chapter: "الفصل 3: لغة SQL",
    fileName: "الفصل 3 – لغة SQL.pptx", format: "pptx", sizeKB: 6400,
    startPage: 22, endPage: 34, uploadedDaysAgo: 41,
    approved: { from: 22, to: 30 }, approvedDaysAgo: 30,
  },
  {
    id: "db-l4", courseId: "db", title: "المعاملات", chapter: "الفصل 5: المعاملات",
    fileName: "الفصل 5 – المعاملات.docx", format: "docx", sizeKB: 1100,
    startPage: 35, endPage: 48, uploadedDaysAgo: 20,
    approved: null, approvedDaysAgo: 0,
  },
  // التعلم الآلي — اعتُمدت ثلاثة فصول (الثالث جزئياً حتى الصفحة 26)
  {
    id: "ml-l1", courseId: "ml", title: "مقدمة في التعلم الآلي", chapter: "الفصل 1: مقدمة",
    fileName: "الفصل 1 – مقدمة في التعلم الآلي.pdf", format: "pdf", sizeKB: 1500,
    startPage: 1, endPage: 10, uploadedDaysAgo: 35,
    approved: { from: 1, to: 10 }, approvedDaysAgo: 30,
  },
  {
    id: "ml-l2", courseId: "ml", title: "تقييم النماذج", chapter: "الفصل 2: تقييم النماذج",
    fileName: "الفصل 2 – تقييم النماذج.pdf", format: "pdf", sizeKB: 2100,
    startPage: 11, endPage: 18, uploadedDaysAgo: 28,
    approved: { from: 11, to: 18 }, approvedDaysAgo: 22,
  },
  {
    id: "ml-l3", courseId: "ml", title: "التحسين", chapter: "الفصل 3: التحسين",
    fileName: "الفصل 3 – التحسين.pptx", format: "pptx", sizeKB: 4800,
    startPage: 19, endPage: 29, uploadedDaysAgo: 15,
    approved: { from: 19, to: 26 }, approvedDaysAgo: 10,
  },
  {
    id: "ml-l4", courseId: "ml", title: "المقاييس", chapter: "الفصل 4: المقاييس",
    fileName: "الفصل 4 – المقاييس.docx", format: "docx", sizeKB: 900,
    startPage: 30, endPage: 40, uploadedDaysAgo: 6,
    approved: null, approvedDaysAgo: 0,
  },
];

function buildChunks(concepts: readonly Concept[]): PageChunk[] {
  const chunks: PageChunk[] = [];
  const perPageCount = new Map<string, number>();

  for (const concept of concepts) {
    for (const point of concept.keyPoints) {
      const pageKey = `${concept.courseId}:${point.page}`;
      const order = (perPageCount.get(pageKey) ?? 0) + 1;
      perPageCount.set(pageKey, order);

      chunks.push({
        id: point.chunkId,
        courseId: concept.courseId,
        lectureId: concept.lectureId,
        page: point.page,
        order,
        text: point.text,
        keywords: point.keywords,
        conceptIds: [concept.id],
        tokenEstimate: Math.ceil(point.text.split(/\s+/).filter(Boolean).length * 1.4),
        embedding: null,
      });
    }
  }
  return chunks;
}

function buildLectures(now: Date, chunks: readonly PageChunk[]): Lecture[] {
  const counts = new Map<ID, number>();
  for (const chunk of chunks) {
    counts.set(chunk.lectureId, (counts.get(chunk.lectureId) ?? 0) + 1);
  }

  const orderInCourse = new Map<ID, number>();
  return LECTURE_SPECS.map((spec) => {
    const order = (orderInCourse.get(spec.courseId) ?? 0) + 1;
    orderInCourse.set(spec.courseId, order);
    const teacherId = TEACHER_BY_COURSE[spec.courseId] ?? null;

    return {
      id: spec.id,
      courseId: spec.courseId,
      order,
      title: spec.title,
      chapter: spec.chapter,
      fileName: spec.fileName,
      format: spec.format,
      sizeKB: spec.sizeKB,
      startPage: spec.startPage,
      endPage: spec.endPage,
      indexingStatus: "ready",
      chunkCount: counts.get(spec.id) ?? 0,
      approvedPageRange: spec.approved,
      approvedBy: spec.approved ? teacherId : null,
      approvedAt: spec.approved ? isoDaysAgo(now, spec.approvedDaysAgo) : null,
      uploadedAt: isoDaysAgo(now, spec.uploadedDaysAgo),
    };
  });
}

function buildCourses(now: Date, lectures: readonly Lecture[]): Course[] {
  return COURSE_SPECS.map((spec) => ({
    id: spec.id,
    code: spec.code,
    name: spec.name,
    nameEn: spec.nameEn,
    description: spec.description,
    departmentId: DEPARTMENT_ID,
    credits: 3,
    term: SEED_TERM,
    color: spec.color,
    clos: buildClos(spec),
    totalPages: Math.max(
      ...lectures.filter((lecture) => lecture.courseId === spec.id).map((l) => l.endPage),
    ),
    createdAt: isoDaysAgo(now, spec.createdDaysAgo),
  }));
}

/* ════════════════════ الشعب الدراسية ════════════════════ */

function buildSections(
  now: Date,
  studentIdsBySection: ReadonlyMap<ID, ID[]>,
): Section[] {
  return SECTION_SPECS.map((spec) => ({
    id: spec.id,
    courseId: spec.courseId,
    code: spec.code,
    groupCode: spec.groupCode,
    teacherId: spec.teacherId,
    term: SEED_TERM,
    capacity: spec.capacity,
    studentIds: studentIdsBySection.get(spec.id) ?? [],
    meetingTimes: spec.meetingTimes,
    room: spec.room,
    createdAt: isoDaysAgo(now, spec.createdDaysAgo),
  }));
}

/* ════════════════════ بنك الأسئلة ════════════════════ */

/** أسئلة داخل النطاق المعتمد لكنها ما زالت بانتظار اعتماد المدرس (مولَّدة حديثاً). */
const PENDING_IN_SCOPE = new Set<string>([
  "ds-recursion:analytical",
  "db-index:linking",
  "ml-bias:applied",
]);

/** أسئلة خارج النطاق جهّزها المدرس مسبقاً (معتمدة لكنها غير منشورة). */
const APPROVED_AHEAD = new Set<string>(["ds-bst:conceptual", "ds-bst:applied"]);

const REJECTED_NOTES: Readonly<Record<string, string>> = {
  "ds-hash:analytical": "الصياغة غامضة وتحتاج إلى تحديد حالتي المقارنة بوضوح.",
  "db-acid:applied": "السؤال يتطلب معرفة بمفاهيم من فصل لاحق خارج النطاق الحالي.",
};

const KIND_BLOOM: Record<QuestionKind, BloomLevel> = {
  conceptual: "understand",
  linking: "analyze",
  applied: "apply",
  analytical: "analyze",
};

function weights(count: number): number[] {
  const base = roundTo(1 / count, 3);
  const result = Array.from({ length: count }, () => base);
  const sumExceptLast = result.slice(0, -1).reduce((sum, w) => sum + w, 0);
  result[count - 1] = roundTo(1 - sumExceptLast, 3);
  return result;
}

function rubricFrom(points: readonly KeyPoint[], verb: string): RubricCriterion[] {
  const w = weights(points.length);
  return points.map((point, index) => ({
    keyPointId: point.id,
    weight: w[index] ?? 0,
    description: `${verb}: ${point.label}`,
  }));
}

interface QuestionDraft {
  text: string;
  modelAnswer: string;
  rubricPoints: KeyPoint[];
  rubricVerb: string;
}

function draftQuestion(
  kind: QuestionKind,
  concept: Concept,
  prerequisite: Concept | undefined,
  dependent: Concept | undefined,
): QuestionDraft {
  const [first, second] = concept.keyPoints;
  const firstPoint = first as KeyPoint;
  const secondPoint = (second ?? first) as KeyPoint;

  switch (kind) {
    case "conceptual":
      return {
        text: `اشرح بأسلوبك الخاص: «${concept.title}». ما الفكرة الأساسية ولماذا هي مهمة؟`,
        modelAnswer: concept.keyPoints.map((point) => point.text).join(" "),
        rubricPoints: concept.keyPoints,
        rubricVerb: "يشرح",
      };
    case "linking":
      if (prerequisite) {
        const prerequisitePoint = prerequisite.keyPoints[0] as KeyPoint;
        return {
          text: `اربط بين «${concept.title}» و«${prerequisite.title}»: كيف يعتمد فهمك للأول على الثاني؟ وماذا يختلّ لو لم تفهم الثاني؟`,
          modelAnswer: `${firstPoint.text} وهو يبني على «${prerequisite.title}»: ${prerequisitePoint.text}`,
          rubricPoints: [firstPoint, secondPoint, prerequisitePoint],
          rubricVerb: "يربط",
        };
      }
      if (dependent) {
        const dependentPoint = dependent.keyPoints[0] as KeyPoint;
        return {
          text: `اربط «${concept.title}» بالمفهوم الذي يبني عليه وهو «${dependent.title}»: لماذا يلزم فهم الأول قبل الثاني؟`,
          modelAnswer: `${firstPoint.text} ويعتمد عليه «${dependent.title}»: ${dependentPoint.text}`,
          rubricPoints: [firstPoint, secondPoint],
          rubricVerb: "يربط",
        };
      }
      return {
        text: `اربط بين نقاط «${concept.title}» ببعضها وبيّن كيف تتكامل في صورة واحدة.`,
        modelAnswer: `${firstPoint.text} ${secondPoint.text}`,
        rubricPoints: [firstPoint, secondPoint],
        rubricVerb: "يربط",
      };
    case "applied":
      return {
        text: `باستخدام مثال عملي من اختيارك، وضّح كيف تُطبَّق فكرة «${concept.title}» في حل مسألة حقيقية.`,
        modelAnswer: concept.example,
        rubricPoints: concept.keyPoints.slice(-2),
        rubricVerb: "يطبّق",
      };
    case "analytical":
      return {
        text: `قارن بين حالتين تتغير فيهما نتيجة «${concept.title}» وفسّر سبب الاختلاف مستنداً إلى المحاضرة (ص. ${concept.page}).`,
        modelAnswer: `${firstPoint.text} ${secondPoint.text} ولهذا تختلف النتيجة باختلاف الحالة.`,
        rubricPoints: [firstPoint, secondPoint],
        rubricVerb: "يعلّل",
      };
  }
}

function difficultyFor(kind: QuestionKind, concept: Concept): Question["difficulty"] {
  if (kind === "analytical") return "hard";
  if (kind === "conceptual") return concept.difficulty === "easy" ? "easy" : "medium";
  if (kind === "applied" && concept.difficulty === "hard") return "hard";
  return "medium";
}

function buildQuestions(
  now: Date,
  concepts: readonly Concept[],
  lectures: readonly Lecture[],
): Question[] {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  const questions: Question[] = [];

  concepts.forEach((concept, conceptIndex) => {
    const inScope = isConceptInApprovedScope(concept, lectures);
    const teacherId = TEACHER_BY_COURSE[concept.courseId] ?? null;
    const prerequisite = concept.prerequisites[0] ? byId.get(concept.prerequisites[0]) : undefined;
    const dependent = concepts.find((other) => other.prerequisites.includes(concept.id));

    for (const kind of QUESTION_KINDS) {
      const key = `${concept.id}:${kind}`;
      let reviewStatus: ReviewStatus = "pending";
      let published = false;
      let reviewNote: string | null = null;

      if (inScope && !PENDING_IN_SCOPE.has(key)) {
        reviewStatus = "approved";
        published = true;
      } else if (!inScope && APPROVED_AHEAD.has(key)) {
        reviewStatus = "approved";
      } else if (REJECTED_NOTES[key]) {
        reviewStatus = "rejected";
        reviewNote = REJECTED_NOTES[key] ?? null;
      }

      const draft = draftQuestion(kind, concept, prerequisite, dependent);
      const rubric = rubricFrom(draft.rubricPoints, draft.rubricVerb);
      const reviewed = reviewStatus !== "pending";
      const createdDaysAgo = 38 - (conceptIndex % 7);

      questions.push({
        id: `${concept.id}-q-${kind}`,
        courseId: concept.courseId,
        conceptId: concept.id,
        cloId: concept.cloIds[0] as ID,
        bloomLevel: KIND_BLOOM[kind],
        kind,
        difficulty: difficultyFor(kind, concept),
        text: draft.text,
        modelAnswer: draft.modelAnswer,
        rubric,
        sourcePages: [...new Set(draft.rubricPoints.map((point) => point.page))].sort((a, b) => a - b),
        sourceChunkIds: [...new Set(draft.rubricPoints.map((point) => point.chunkId))],
        generatedBy: kind === "applied" && concept.courseId === "db" ? "teacher" : "ai",
        approved: reviewStatus === "approved",
        reviewStatus,
        reviewedBy: reviewed ? teacherId : null,
        reviewedAt: reviewed ? isoDaysAgo(now, createdDaysAgo - 2) : null,
        reviewNote,
        published,
        createdAt: isoDaysAgo(now, createdDaysAgo),
      });
    }

    /*
     * صيغة ثانية معتمدة لكل نوع (نفس المخرج CLO ونفس مستوى بلوم): هي بنك «إعادة التحقق»
     * كي لا يُسأل الطالب بعد المسار العلاجي السؤال نفسه الذي أخفق فيه.
     */
    if (inScope) {
      const pool = concepts.filter((item) => item.courseId === concept.courseId);
      const verificationDaysAgo = 30 - (conceptIndex % 5);
      for (const kind of QUESTION_KINDS) {
        if (PENDING_IN_SCOPE.has(`${concept.id}:${kind}`)) continue;
        const draft = draftVariantQuestion(kind, concept, draftContextFor(concept, pool, 1));
        const variant = materializeQuestion({
          id: `${concept.id}-q-${kind}-2`,
          concept,
          draft,
          generatedBy: "ai",
          createdAt: isoDaysAgo(now, verificationDaysAgo),
        });
        questions.push({
          ...variant,
          approved: true,
          reviewStatus: "approved",
          reviewedBy: teacherId,
          reviewedAt: isoDaysAgo(now, verificationDaysAgo - 1),
          published: true,
        });
      }
    }
  });

  return questions;
}

/* ════════════════════ التجميع النهائي ════════════════════ */

/**
 * ينشئ قاعدة بيانات الانطلاق كاملة.
 * @param now وقت الاعتماد المرجعي لكل التواريخ (الافتراضي: الآن). مرّر تاريخاً
 *            ثابتاً في الاختبارات للحصول على ناتج متطابق تماماً.
 */
export function createSeedDatabase(now: Date = new Date()): EduMasterDatabase {
  const concepts = CONCEPT_SEEDS;
  const chunks = buildChunks(concepts);
  const lectures = buildLectures(now, chunks);
  const courses = buildCourses(now, lectures);
  const questions = buildQuestions(now, concepts, lectures);

  const roster = buildRoster(now);
  const sections = buildSections(now, roster.studentIdsBySection);

  const learning = buildLearning({
    now,
    concepts,
    courses,
    lectures,
    sections,
    students: roster.students,
    questions,
    teacherByCourse: TEACHER_BY_COURSE,
  });

  const database: EduMasterDatabase = {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      appVersion: APP_VERSION,
      seededAt: now.toISOString(),
      updatedAt: now.toISOString(),
      revision: 1,
    },
    colleges: COLLEGES,
    departments: DEPARTMENTS,
    teachers: TEACHERS,
    students: roster.students,
    courses,
    sections,
    lectures,
    chunks,
    concepts: [...concepts],
    questions,
    sessions: learning.sessions,
    attempts: learning.attempts,
    mastery: learning.mastery,
    diagnoses: learning.diagnoses,
    remedialPlans: learning.remedialPlans,
    verifications: learning.verifications,
    users: [],
    notifications: [],
    classroomSyncs: [],
    classroomLinks: [],
    liveQuizzes: [],
    attendance: [],
    anonQuestions: [],
    messages: [],
    polls: [],
    attendanceSessions: [],
    teacherPlans: [],
    confidentialMessages: [],
    assignments: [],
    assignmentSubmissions: [],
    qa: { departments: [], colleges: [] },
  };

  database.users = createSeedUsers(database, now);
  database.qa = buildQualityAssurance(database, now);
  return database;
}
