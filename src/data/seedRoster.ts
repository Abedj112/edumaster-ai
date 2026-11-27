import type {
  ID,
  LearnerProfile,
  RemedialPlanStatus,
} from "@/types/edumaster";

/**
 * قوائم الأسماء وحالات الطلبة المرجعية (Anchors) لبيانات الانطلاق.
 *
 * الحالات التسع تغطي ثلاثة أنماط في كل شعبة:
 *   متقن  |  متعثر في مفهوم أساسي  |  متعثر في التطبيق
 * ولكل حالة درجات مفصّلة وجلسة شرح مع «مرشد» وحالة خطة علاجية واقعية.
 * أما بقية الطلبة فتُولَّد حتمياً في seedData.ts لإكمال أعداد الشعب.
 */

export const FEMALE_FIRST_NAMES = [
  "لينا", "ميار", "تالا", "رهف", "ريم", "جنى", "شهد", "إسراء", "آلاء", "مرح",
  "بيان", "دعاء", "رغد", "سلمى", "جمانة", "حنين", "روان", "ملاك", "ياسمين", "أسيل",
  "ديما", "هديل", "تسنيم", "رؤى", "سجى", "لجين", "نغم", "سندس", "إيمان", "فرح",
] as const;

export const MALE_FIRST_NAMES = [
  "محمود", "إبراهيم", "سامر", "باسل", "عدي", "زياد", "مؤمن", "أنس", "حمزة", "ليث",
  "راشد", "ثائر", "نادر", "وسيم", "معتز", "بكر", "جهاد", "عبد الله", "مصعب", "فادي",
  "هاني", "صهيب", "قصي", "أسامة", "رامي", "إياد", "جميل", "بشار", "علاء", "ماهر",
] as const;

export const FAMILY_NAMES = [
  "أبو ميالة", "الحموري", "العملة", "الطروة", "المحتسب", "زعتر", "اسعيفان", "الرجبي",
  "شاهين", "عمرو", "جابر", "أبو عيشة", "القاضي", "الهيموني", "المسالمة", "الشويكي",
  "الأطرش", "غنيمات", "دعنا", "الدويك", "أبو حديد", "النجار", "التميمي", "الحروب",
  "سلهب", "الكرمي", "زلوم", "عدوي", "الجعبة", "القيسي", "أبو شخيدم", "الفاخوري",
  "الصيرفي", "قفيشة", "بدر", "المحمد", "الأشهب", "رباح", "النمورة", "الدجاني",
] as const;

export interface SessionScriptTurn {
  from: "student" | "nour";
  text: string;
}

export interface SessionScript {
  conceptId: ID;
  /** بعد رسالة «مرشد» الافتتاحية (تُولَّد تلقائياً من سؤال المفهوم). */
  turns: SessionScriptTurn[];
  surrendered?: boolean;
  hintsUsed: number;
  daysAgo: number;
}

/** درجات الأنواع الأربعة بالترتيب: [مفاهيمي، ربط، تطبيقي، تحليلي]. */
export type KindScoreTuple = readonly [number, number, number, number];

export interface AnchorSpec {
  id: ID;
  name: string;
  studentNumber: string;
  sectionId: ID;
  profile: LearnerProfile;
  scores: Record<ID, KindScoreTuple>;
  /** الخطط العلاجية الصريحة (مفهوم ← حالة الخطة). */
  planOutcomes: Record<ID, RemedialPlanStatus>;
  /** الدرجة بعد إعادة التحقق للخطط ذات الحالة verified أو verification_failed. */
  verificationAfter: Record<ID, number>;
  session: SessionScript;
}

export const ANCHORS: AnchorSpec[] = [
  /* ─────────────── هياكل البيانات والخوارزميات (CS201) ─────────────── */
  {
    id: "stu-sara",
    name: "سارة الجعبري",
    studentNumber: "202410031",
    sectionId: "sec-ds-1",
    profile: "mastered",
    scores: {
      "ds-array": [92, 88, 90, 85],
      "ds-bigo": [90, 86, 88, 84],
      "ds-stack": [95, 90, 92, 88],
      "ds-queue": [93, 89, 91, 86],
      "ds-recursion": [88, 84, 85, 80],
    },
    planOutcomes: {},
    verificationAfter: {},
    session: {
      conceptId: "ds-queue",
      hintsUsed: 0,
      daysAgo: 9,
      turns: [
        {
          from: "student",
          text: "الطابور يعمل بمبدأ FIFO أي أول من يدخل أول من يخرج، فالإضافة من الخلف rear والإزالة من الأمام front، مثل طابور الانتظار أمام الشباك. والفرق عن المكدس أن المكدس يخدم الأحدث أولاً بينما الطابور يخدم الأقدم أولاً، لذلك هو عادل في الترتيب.",
        },
        {
          from: "nour",
          text: "فهمت فكرة FIFO! 😃 لكن ما أسماء عمليتي الإضافة والإزالة؟ وكيف نجعلهما سريعتين؟",
        },
        {
          from: "student",
          text: "عملية enqueue تضيف في الخلف وdequeue تزيل من الأمام، وكلاهما O(1) عند استخدام قائمة مترابطة أو مصفوفة دائرية. ويُستخدم الطابور مثلاً في جدولة المهام داخل نظام التشغيل وفي طابور الطباعة لأن الطلبات تُخدَم بحسب وقت وصولها.",
        },
        {
          from: "nour",
          text: "الآن فهمت تماماً يا معلّمة! 🎉 شرحك واضح ومترابط ومعه أمثلة، وأستطيع أن أشرحها لزميل آخر.",
        },
      ],
    },
  },
  {
    id: "stu-layan",
    name: "ليان عودة",
    studentNumber: "202410117",
    sectionId: "sec-ds-1",
    profile: "core_gap",
    scores: {
      "ds-array": [80, 72, 68, 64],
      "ds-bigo": [32, 40, 28, 22],
      "ds-stack": [74, 66, 62, 60],
      "ds-queue": [72, 64, 61, 60],
      "ds-recursion": [70, 38, 60, 55],
    },
    planOutcomes: { "ds-bigo": "verified", "ds-recursion": "in_progress" },
    verificationAfter: { "ds-bigo": 82 },
    session: {
      conceptId: "ds-bigo",
      hintsUsed: 2,
      daysAgo: 24,
      surrendered: true,
      turns: [
        {
          from: "student",
          text: "Big-O هو الوقت الذي تستغرقه الخوارزمية بالثواني، والخوارزمية الأسرع هي التي تنتهي قبل.",
        },
        {
          from: "nour",
          text: "همم… لو شغّلنا الخوارزمية نفسها على جهازين مختلفين، فهل سيظهر الزمن نفسه بالثواني؟ 🤔",
        },
        {
          from: "student",
          text: "لا أعرف، ربما الجهاز الأسرع أفضل.",
        },
        {
          from: "nour",
          text: "يبدو أن الفكرة صعبة قليلاً علينا الاثنين 😅 لا بأس! اضغطي «استسلام» لنراجعها معاً من المحاضرة ثم نعيد المحاولة.",
        },
      ],
    },
  },
  {
    id: "stu-mohammad",
    name: "محمد النتشة",
    studentNumber: "202410245",
    sectionId: "sec-ds-1",
    profile: "application_gap",
    scores: {
      "ds-array": [86, 80, 62, 60],
      "ds-bigo": [82, 74, 58, 64],
      "ds-stack": [88, 84, 40, 58],
      "ds-queue": [86, 82, 44, 55],
      "ds-recursion": [75, 66, 42, 50],
    },
    planOutcomes: {
      "ds-stack": "in_progress",
      "ds-queue": "assigned",
      "ds-recursion": "assigned",
    },
    verificationAfter: {},
    session: {
      conceptId: "ds-stack",
      hintsUsed: 1,
      daysAgo: 15,
      turns: [
        {
          from: "student",
          text: "المكدس يعمل بمبدأ LIFO أي آخر من يدخل أول من يخرج، ولا نصل إلا إلى العنصر في القمة top، وعملياته push وpop وpeek وكلها بزمن O(1).",
        },
        {
          from: "nour",
          text: "فهمت المبدأ والعمليات 👍 لكن أين تلاحظ المكدس في برنامج تستخدمه يومياً؟ وماذا يحدث لو أجرينا pop على مكدس فارغ؟",
        },
        {
          from: "student",
          text: "مثلاً زر التراجع Undo في المحررات يستخدم المكدس. أما المكدس الفارغ فلا أذكر ماذا يحدث بالضبط.",
        },
        {
          from: "nour",
          text: "ممتاز بالنسبة للتراجع! 🙂 ما زلت محتاراً في الجزء الأخير، وسأحتاج مثالاً عملياً أحلّه معك لاحقاً.",
        },
      ],
    },
  },

  /* ─────────────── نظم قواعد البيانات (CS220) ─────────────── */
  {
    id: "stu-rana",
    name: "رنا أبو سنينة",
    studentNumber: "202320058",
    sectionId: "sec-db-1",
    profile: "mastered",
    scores: {
      "db-er": [90, 86, 88, 84],
      "db-keys": [94, 90, 92, 88],
      "db-norm": [88, 85, 86, 82],
      "db-join": [92, 88, 90, 86],
      "db-index": [86, 82, 84, 80],
    },
    planOutcomes: {},
    verificationAfter: {},
    session: {
      conceptId: "db-keys",
      hintsUsed: 0,
      daysAgo: 12,
      turns: [
        {
          from: "student",
          text: "المفتاح الأساسي يعرّف كل صف بشكل فريد ولا يقبل التكرار ولا NULL، والمفتاح الأجنبي عمود يشير إلى المفتاح الأساسي في جدول آخر ليربط الجدولين. ويضمن المفتاح الأجنبي السلامة المرجعية، فلا نستطيع مثلاً تسجيل student_id=99 إذا لم يوجد طالب بهذا الرقم، لأن الجدول لا يقبل إشارة إلى سجل غير موجود.",
        },
        {
          from: "nour",
          text: "رائع! 🤩 ربطتِ الفكرة بمثال وسبب، وهذا ما كنت أحتاجه. جاهز للمقارنة مع الإجابة النموذجية من المحاضرة؟",
        },
      ],
    },
  },
  {
    id: "stu-ahmad",
    name: "أحمد القواسمي",
    studentNumber: "202320174",
    sectionId: "sec-db-1",
    profile: "core_gap",
    scores: {
      "db-er": [65, 62, 60, 61],
      "db-keys": [30, 38, 25, 20],
      "db-norm": [35, 30, 28, 22],
      "db-join": [42, 36, 30, 25],
      "db-index": [58, 50, 46, 40],
    },
    planOutcomes: {
      "db-keys": "verification_failed",
      "db-norm": "in_progress",
      "db-join": "assigned",
      "db-index": "assigned",
    },
    verificationAfter: { "db-keys": 49 },
    session: {
      conceptId: "db-keys",
      hintsUsed: 3,
      daysAgo: 20,
      surrendered: true,
      turns: [
        {
          from: "student",
          text: "المفتاح الأساسي هو أول عمود في الجدول، والأجنبي هو عمود إضافي.",
        },
        {
          from: "nour",
          text: "همم… ولكن ماذا يحدث لو تكررت قيمة المفتاح الأساسي في صفين؟ 🤔",
        },
        {
          from: "student",
          text: "لا أعرف الفرق بينهما بالضبط.",
        },
        {
          from: "nour",
          text: "لا بأس 😅 سنراجع الفكرة معاً من الصفحات المعتمدة ثم نعيد المحاولة.",
        },
      ],
    },
  },
  {
    id: "stu-yousef",
    name: "يوسف الشريف",
    studentNumber: "202320219",
    sectionId: "sec-db-1",
    profile: "application_gap",
    scores: {
      "db-er": [84, 78, 66, 62],
      "db-keys": [88, 84, 72, 70],
      "db-norm": [80, 74, 58, 64],
      "db-join": [84, 80, 38, 52],
      "db-index": [80, 74, 45, 55],
    },
    planOutcomes: { "db-join": "in_progress", "db-index": "assigned" },
    verificationAfter: {},
    session: {
      conceptId: "db-join",
      hintsUsed: 1,
      daysAgo: 8,
      turns: [
        {
          from: "student",
          text: "INNER JOIN يُرجع الصفوف المتطابقة فقط في الجدولين، وLEFT JOIN يُرجع كل صفوف الجدول الأيسر.",
        },
        {
          from: "nour",
          text: "فهمت الفرق بين النوعين 👍 كيف نكتب استعلاماً يعرض كل العملاء حتى من لم يطلب شيئاً؟",
        },
        {
          from: "student",
          text: "أستخدم LEFT JOIN لكن لا أذكر كيف أكتب باقي الجملة.",
        },
        {
          from: "nour",
          text: "اتضحت الصورة نظرياً 🙂 لكني أحتاج مثالاً مكتوباً لأتأكد أنني فهمت فعلاً.",
        },
      ],
    },
  },

  /* ─────────────── مبادئ التعلم الآلي (CS340) ─────────────── */
  {
    id: "stu-heba",
    name: "هبة دودين",
    studentNumber: "202230012",
    sectionId: "sec-ml-1",
    profile: "mastered",
    scores: {
      "ml-super": [94, 90, 92, 88],
      "ml-over": [92, 88, 90, 86],
      "ml-split": [88, 84, 86, 82],
      "ml-bias": [86, 82, 84, 80],
      "ml-gd": [90, 86, 88, 84],
    },
    planOutcomes: {},
    verificationAfter: {},
    session: {
      conceptId: "ml-over",
      hintsUsed: 0,
      daysAgo: 6,
      turns: [
        {
          from: "student",
          text: "فرط التعلّم يحدث حين يحفظ النموذج بيانات التدريب بما فيها الضوضاء بدل تعلّم النمط العام، فيفشل في التعميم على بيانات جديدة، مثل طالب حفظ أسئلة الأعوام السابقة. نكتشفه إذا كانت دقة التدريب عالية جداً ودقة الاختبار أقل منها بوضوح. ونعالجه بزيادة البيانات والتنظيم والإيقاف المبكر لأن ذلك يمنع الحفظ.",
        },
        {
          from: "nour",
          text: "الآن فهمت تماماً! 🎉 شرحك واضح ومترابط، وأستطيع أن أشرحها لزميل آخر.",
        },
      ],
    },
  },
  {
    id: "stu-omar",
    name: "عمر الزعتري",
    studentNumber: "202230106",
    sectionId: "sec-ml-1",
    profile: "core_gap",
    scores: {
      "ml-super": [70, 62, 60, 60],
      "ml-over": [34, 40, 30, 22],
      "ml-split": [45, 38, 35, 30],
      "ml-bias": [40, 36, 30, 26],
      "ml-gd": [58, 50, 40, 38],
    },
    planOutcomes: {
      "ml-over": "completed",
      "ml-split": "assigned",
      "ml-bias": "assigned",
      "ml-gd": "in_progress",
    },
    verificationAfter: {},
    session: {
      conceptId: "ml-over",
      hintsUsed: 2,
      daysAgo: 18,
      surrendered: true,
      turns: [
        {
          from: "student",
          text: "فرط التعلّم يعني أن النموذج تعلّم أكثر من اللازم وصار ممتازاً، فدقته عالية دائماً.",
        },
        {
          from: "nour",
          text: "لكن لماذا يقولون إن نموذجاً دقته 99% قد يكون سيئاً؟ 🤔",
        },
        {
          from: "student",
          text: "لا أفهم، 99% رقم رائع.",
        },
        {
          from: "nour",
          text: "يبدو أن الفكرة صعبة قليلاً 😅 سنراجعها معاً من المحاضرة ثم نعيد المحاولة.",
        },
      ],
    },
  },
  {
    id: "stu-dana",
    name: "دانة حمدان",
    studentNumber: "202230188",
    sectionId: "sec-ml-1",
    profile: "application_gap",
    scores: {
      "ml-super": [88, 84, 72, 68],
      "ml-over": [80, 74, 60, 66],
      "ml-split": [78, 72, 50, 56],
      "ml-bias": [78, 72, 66, 44],
      "ml-gd": [86, 80, 36, 48],
    },
    planOutcomes: { "ml-gd": "in_progress", "ml-bias": "verified" },
    verificationAfter: { "ml-bias": 84 },
    session: {
      conceptId: "ml-gd",
      hintsUsed: 1,
      daysAgo: 11,
      turns: [
        {
          from: "student",
          text: "الانحدار التدريجي خوارزمية تحسين تحدّث الأوزان لتقليل الخسارة، ونتحرك عكس اتجاه التدرج، ومعدل التعلم يحدد حجم الخطوة.",
        },
        {
          from: "nour",
          text: "فهمت الفكرة العامة 👍 لو كانت الخسارة (w−3)² وبدأنا من w = 0 ومعدل التعلم 0.1، كم تصبح w بعد خطوة واحدة؟",
        },
        {
          from: "student",
          text: "لا أعرف كيف أحسبها.",
        },
        {
          from: "nour",
          text: "اتضحت الصورة نظرياً 🙂 لكن أحتاج أن نحسبها معاً خطوة بخطوة لأتأكد أنني فهمت فعلاً.",
        },
      ],
    },
  },
];
