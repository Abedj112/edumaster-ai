/**
 * المجموعات (الشعب) وأكواد الانضمام.
 *
 * - المدرس ينشئ مجموعة لمساق من مساقات قسمه فيولَّد لها كود انضمام عشوائي (`Section.groupCode`).
 * - الطالب ينضم بكتابة الكود (أو بفتح رابط الدعوة)؛ لا اختيار يدوي للشعبة.
 * - المقارنة بين الأكواد تتجاهل حالة الأحرف والفواصل والمسافات والأرقام العربية.
 *
 * دوال هذا الملف تعمل على نسخة القاعدة المعدَّلة (draft) ولا ترمي إلا `ApiError`، فتُستعمل داخل `guardedUpdate`.
 */

import { randomBytes, randomInt } from "node:crypto";

import { normalizeDigits } from "@/lib/auth";
import { assertWritableSection } from "@/lib/groupState";
import { ApiError } from "@/lib/mutate";
import type { Course, EduMasterDatabase, ID, Section, Student, Teacher } from "@/types/edumaster";

/** أحرف بلا لبس بصري (بلا I وO وL و0 و1). */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_SUFFIX_LENGTH = 6;

export const GROUP_NAME_MAX = 60;
export const GROUP_CAPACITY_DEFAULT = 100;
export const GROUP_CAPACITY_MAX = 500;

/** يطبّع الكود لمقارنة: أرقام لاتينية، أحرف كبيرة، وبلا أي رمز غير حرف/رقم. */
export function groupCodeKey(raw: string): string {
  return normalizeDigits(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** صيغة العرض القياسية: بادئة المساق ثم الجزء العشوائي (نحافظ على ما خُزّن كما هو). */
export function formatGroupCode(code: string): string {
  return code.trim().toUpperCase();
}

export function findSectionByCode(db: Pick<EduMasterDatabase, "sections">, raw: string): Section | null {
  const key = groupCodeKey(raw);
  if (key.length < 6) return null;
  return db.sections.find((section) => groupCodeKey(section.groupCode) === key) ?? null;
}

function randomSuffix(): string {
  let out = "";
  for (let index = 0; index < CODE_SUFFIX_LENGTH; index += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** كود جديد فريد على مستوى كل المجموعات: `<رمز المساق>-<6 رموز عشوائية>`. */
export function generateGroupCode(db: Pick<EduMasterDatabase, "sections">, course: Pick<Course, "code">): string {
  const prefix = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "GRP";
  const taken = new Set(db.sections.map((section) => groupCodeKey(section.groupCode)));
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = `${prefix}-${randomSuffix()}`;
    if (!taken.has(groupCodeKey(candidate))) return candidate;
  }
  throw new ApiError("تعذّر توليد كود فريد، حاول مرة أخرى", 500);
}

/** المساقات التي يحق للمدرس إنشاء مجموعات فيها: مساقات قسمه، إضافة إلى ما يدرّسه فعلاً. */
export function creatableCourses(db: EduMasterDatabase, teacher: Teacher | undefined): Course[] {
  if (!teacher) return [];
  const own = new Set(db.sections.filter((section) => section.teacherId === teacher.id).map((section) => section.courseId));
  return db.courses.filter((course) => course.departmentId === teacher.departmentId || own.has(course.id));
}

export const COURSE_NAME_MAX = 80;
export const COURSE_CODE_MAX = 20;

/** بادئة رمز المساق المولَّد تلقائياً وأول رقم في التسلسل (CRS-1001، CRS-1002…). */
export const COURSE_CODE_PREFIX = "CRS";
export const COURSE_CODE_FIRST = 1001;
const GENERATED_COURSE_CODE = /^CRS-(\d{1,9})$/;

export interface CreateGroupInput {
  /** اختياري: مساق موجود. وإلا يُنشأ المساق من courseName (ويُولَّد رمزه تلقائياً). */
  courseId?: string;
  name?: string;
  capacity?: number;
  /** اسم المساق كما يكتبه المدرس (يُعرض للمدرس والطلبة). */
  courseName?: string;
  /**
   * اختياري ولا تُرسله الواجهة: رمز المساق يُولَّد تلقائياً بصيغة `CRS-NNNN` عند غيابه.
   * يبقى مقبولاً هنا لعملاء الـ API القدامى فقط، وإن وُجد يمرّ بالتنظيف نفسه.
   */
  courseCode?: string;
}

/**
 * الرمز التالي في تسلسل `CRS-NNNN`: أكبر رقم مستعمل في رموز المساقات ورموز الشعب المعروضة (بما فيها المحذوفة منطقياً
 * حتى لا يُعاد رمز استُعمل من قبل) + 1، ولا يقل عن 1001. التوليد يتم داخل `guardedUpdate`: عند تزاحم كاتبَين تُعاد المحاولة
 * على نسخة أحدث فيحصل كلٌّ على رمز مختلف.
 */
export function generateCourseCode(db: Pick<EduMasterDatabase, "courses" | "sections">): string {
  let highest = COURSE_CODE_FIRST - 1;
  const consider = (code: string | undefined): void => {
    const match = GENERATED_COURSE_CODE.exec((code ?? "").trim().toUpperCase());
    if (!match) return;
    const value = Number(match[1]);
    if (Number.isSafeInteger(value) && value > highest) highest = value;
  };
  for (const course of db.courses) consider(course.code);
  for (const section of db.sections) consider(section.courseCode);
  return `${COURSE_CODE_PREFIX}-${highest + 1}`;
}

/** مفتاح مقارنة اسم المساق (يتجاهل المسافات المتكررة وحالة الأحرف اللاتينية). */
function courseNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** اسم المساق اليدوي: نص عادي 2–80 حرفاً بلا رموز HTML. `undefined`/"" ⇒ غير مُدخَل. */
export function cleanCourseName(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ApiError("اسم المساق غير صالح", 400);
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length === 0) return undefined;
  if (name.length < 2) throw new ApiError("اسم المساق قصير جداً", 400);
  if (name.length > COURSE_NAME_MAX) throw new ApiError(`اسم المساق طويل: ${COURSE_NAME_MAX} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(name)) throw new ApiError("اسم المساق يحوي رموزاً غير مسموحة", 400);
  return name;
}

/** رقم/رمز المساق اليدوي: أحرف وأرقام (عربية/لاتينية) وشرطة ونقطة ومسافة، حتى 20 حرفاً. الأرقام العربية تُحوَّل إلى لاتينية. */
export function cleanCourseCode(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ApiError("رقم المساق غير صالح", 400);
  const code = normalizeDigits(value).replace(/\s+/g, " ").trim();
  if (code.length === 0) return undefined;
  if (code.length > COURSE_CODE_MAX) throw new ApiError(`رقم المساق طويل: ${COURSE_CODE_MAX} حرفاً كحد أقصى`, 400);
  if (!/^[A-Za-z0-9\u0600-\u06FF][A-Za-z0-9\u0600-\u06FF\-_. ]*$/.test(code)) throw new ApiError("رقم المساق يقبل أحرفاً وأرقاماً وشرطة فقط", 400);
  return code.toUpperCase();
}

export function cleanGroupName(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ApiError("اسم المجموعة غير صالح", 400);
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length === 0) return undefined;
  if (name.length > GROUP_NAME_MAX) throw new ApiError(`اسم المجموعة طويل: ${GROUP_NAME_MAX} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(name)) throw new ApiError("اسم المجموعة يحوي رموزاً غير مسموحة", 400);
  return name;
}

export function cleanCapacity(value: unknown): number {
  if (value === undefined || value === null || value === "") return GROUP_CAPACITY_DEFAULT;
  const capacity = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > GROUP_CAPACITY_MAX) {
    throw new ApiError(`سعة المجموعة من 1 إلى ${GROUP_CAPACITY_MAX}`, 400);
  }
  return capacity;
}

/** مفتاح مقارنة رمز المساق (يتجاهل المسافات والشرطات وحالة الأحرف). */
function courseKey(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9\u0600-\u06FF]/g, "");
}

/**
 * يجد مساق المدرس أو ينشئه: لا توجد مساقات جاهزة في المنصة، فكل مساق يولد من اسم يكتبه المدرس، ورمزه يُولَّد تلقائياً (CRS-NNNN).
 * إن كتب المدرس اسم مساق موجود في قسمه (مثلاً مجموعة ثانية لنفس المساق) يُعاد استعماله بدل إنشاء مكرّر،
 * وكذلك إن أرسل عميل قديم رمزاً يدوياً لمساق موجود.
 */
function resolveOrCreateCourse(draft: EduMasterDatabase, teacher: Teacher, input: CreateGroupInput, now: Date): Course {
  if (input.courseId) {
    const course = creatableCourses(draft, teacher).find((item) => item.id === input.courseId);
    if (!course) throw new ApiError("لا يمكنك إنشاء مجموعة في هذا المساق", 403);
    return course;
  }
  if (!input.courseName) throw new ApiError("اكتب اسم المساق لإنشاء المجموعة", 400);
  const creatable = creatableCourses(draft, teacher);
  const manualKey = input.courseCode ? courseKey(input.courseCode) : null;
  const nameKey = courseNameKey(input.courseName);
  const existing = manualKey ? creatable.find((item) => courseKey(item.code) === manualKey) : creatable.find((item) => courseNameKey(item.name) === nameKey);
  if (existing) return existing;
  const generated = generateCourseCode(draft);
  const taken = manualKey ? draft.courses.find((item) => courseKey(item.code) === manualKey) : undefined;
  const courseId = `crs-${randomBytes(5).toString("hex")}`;
  const course: Course = {
    id: courseId,
    code: input.courseCode ?? generated,
    name: input.courseName,
    nameEn: "",
    description: "",
    departmentId: teacher.departmentId,
    credits: 3,
    term: "",
    color: "#2563eb",
    /* مخرج تعلم عام واحد (وزنه 1) ليعمل التحليل وقياس الإتقان؛ يستطيع المدرس لاحقاً تفصيله. */
    clos: [{ id: `${courseId}-clo1`, courseId, code: "CLO1", text: `إتقان المفاهيم الأساسية لمساق ${input.courseName}`, bloomLevel: "understand", weight: 1, targetAttainment: 70 }],
    totalPages: 0,
    createdAt: now.toISOString(),
  };
  if (taken) course.code = `${input.courseCode}-${randomBytes(2).toString("hex").toUpperCase()}`;
  draft.courses.push(course);
  return course;
}

/** رقم المساق الذي يُعرض ويُخزَّن في الشعبة: المكتوب يدوياً (عملاء قدامى) وإلا رمز المساق نفسه. */
function shownCourseCode(input: CreateGroupInput, course: Course): string {
  return input.courseCode ?? course.code;
}

/** ينشئ مجموعة (شعبة) جديدة لمدرس، وينشئ مساقها إن لم يكن موجوداً. */
export function createGroup(draft: EduMasterDatabase, teacherId: ID, input: CreateGroupInput, now: Date = new Date()): Section {
  const teacher = draft.teachers.find((item) => item.id === teacherId);
  if (!teacher) throw new ApiError("حساب المدرس غير مرتبط بسجل مدرس", 403);
  const course = resolveOrCreateCourse(draft, teacher, input, now);

  const sameCourse = draft.sections.filter((section) => section.courseId === course.id);
  /* رمز المساق (المولَّد تلقائياً، أو اليدوي لعملاء الـ API القدامى) هو أساس رمز الشعبة وكود الانضمام. */
  const shownCode = shownCourseCode(input, course);
  let ordinal = sameCourse.length + 1;
  const codes = new Set(draft.sections.map((section) => section.code));
  while (codes.has(`${shownCode}-G${ordinal}`)) ordinal += 1;

  const section: Section = {
    id: `sec-${course.id}-${randomBytes(4).toString("hex")}`,
    courseId: course.id,
    code: `${shownCode}-G${ordinal}`,
    groupCode: generateGroupCode(draft, { code: shownCode }),
    name: input.name,
    ...(input.courseName ? { courseName: input.courseName } : {}),
    courseCode: shownCode,
    inviteEnabled: true,
    teacherId: teacher.id,
    term: sameCourse[0]?.term ?? course.term,
    capacity: input.capacity ?? GROUP_CAPACITY_DEFAULT,
    studentIds: [],
    meetingTimes: "",
    room: "",
    createdAt: now.toISOString(),
  };
  draft.sections.push(section);
  return section;
}

export interface JoinOutcome {
  section: Section;
  alreadyMember: boolean;
}

/** يضم طالباً إلى المجموعة صاحبة الكود. */
export function joinByCode(draft: EduMasterDatabase, studentId: ID, rawCode: string): JoinOutcome {
  const section = findSectionByCode(draft, rawCode);
  if (!section) throw new ApiError("كود الانضمام غير صحيح. تأكد منه مع الدكتور وحاول مرة أخرى", 404, { code: "invalid_code" });
  const student = draft.students.find((item) => item.id === studentId);
  if (!student) throw new ApiError("حساب الطالب غير مرتبط بسجل طالب", 403);
  return addStudentToSection(draft, student, section);
}

export function addStudentToSection(draft: EduMasterDatabase, student: Student, section: Section): JoinOutcome {
  if (section.deletedAt) throw new ApiError("كود الانضمام غير صحيح. تأكد منه مع الدكتور وحاول مرة أخرى", 404, { code: "invalid_code" });
  if (section.studentIds.includes(student.id)) return { section, alreadyMember: true };
  assertWritableSection(section);
  if (section.inviteEnabled === false) throw new ApiError("الانضمام إلى هذه المجموعة متوقف حالياً. اطلب من الدكتور فتحه", 403, { code: "invite_closed" });
  if (section.studentIds.length >= section.capacity) throw new ApiError("المجموعة ممتلئة. تواصل مع الدكتور", 409, { code: "group_full" });
  const sibling = draft.sections.find((item) => item.courseId === section.courseId && item.id !== section.id && item.studentIds.includes(student.id));
  if (sibling) {
    throw new ApiError(
      `أنت منضم بالفعل إلى مجموعة أخرى في هذا المساق (${sibling.name ?? sibling.code}). تواصل مع الدكتور إن أردت الانتقال`,
      409,
      { code: "already_in_course" },
    );
  }
  section.studentIds.push(student.id);
  if (!student.sectionIds.includes(section.id)) student.sectionIds.push(section.id);
  if (section.formerStudentIds?.includes(student.id)) {
    section.formerStudentIds = section.formerStudentIds.filter((id) => id !== student.id);
    if (section.formerStudentIds.length === 0) delete section.formerStudentIds;
  }
  return { section, alreadyMember: false };
}
