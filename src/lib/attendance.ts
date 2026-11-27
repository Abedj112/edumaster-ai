/**
 * الحضور والغياب: كشف واحد لكل مجموعة في كل تاريخ؛ المدرس يحدد حاضر / غائب / متأخر لكل طالب ويحفظ.
 */

import { randomBytes } from "node:crypto";

import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import { ownedSection } from "@/lib/liveQuiz";
import { ATTENDANCE_STATUSES, type AttendanceMark, type AttendanceSheet, type AttendanceStatus, type EduMasterDatabase, type ID, type Section } from "@/types/edumaster";

export const ATTENDANCE_TITLE_MAX = 80;
/** أقصى عمر لجلسة QR مفتوحة: تُغلق تلقائياً بعده حتى لو نسي المدرس إنهاءها. */
export const SESSION_MAX_MS = 6 * 3600_000;

/** هل لدى المجموعة جلسة QR مفتوحة الآن؟ (وضع QR يقفل التعبئة اليدوية). */
export function hasOpenQrSession(draft: EduMasterDatabase, sectionId: ID, nowMs: number = Date.now()): boolean {
  return draft.attendanceSessions.some((item) => item.sectionId === sectionId && item.endedAt === null && nowMs - Date.parse(item.startedAt) < SESSION_MAX_MS);
}

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = { present: "حاضر", absent: "غائب", late: "متأخر" };

export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === "string" && (ATTENDANCE_STATUSES as readonly string[]).includes(value);
}

/** تاريخ اليوم بتوقيت المستخدم يرسله المتصفح؛ نقبل أي تاريخ صالح حتى بعد غد بيوم لاختلاف المناطق الزمنية. */
export function parseAttendanceDate(value: unknown, now: Date = new Date()): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError("تاريخ المحاضرة غير صالح", 400);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new ApiError("تاريخ المحاضرة غير صالح", 400);
  if (parsed.getTime() > now.getTime() + 2 * 24 * 3600_000) throw new ApiError("لا يمكن تسجيل حضور لتاريخ مستقبلي", 400);
  if (parsed.getTime() < now.getTime() - 400 * 24 * 3600_000) throw new ApiError("التاريخ قديم جداً", 400);
  return value;
}

function cleanTitle(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ApiError("عنوان المحاضرة غير صالح", 400);
  const title = value.trim().replace(/\s+/g, " ");
  if (title.length > ATTENDANCE_TITLE_MAX) throw new ApiError(`عنوان المحاضرة طويل: ${ATTENDANCE_TITLE_MAX} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(title)) throw new ApiError("عنوان المحاضرة يحوي رموزاً غير مسموحة", 400);
  return title;
}

/** إنشاء أو تحديث كشف اليوم (upsert بالمجموعة والتاريخ). كل طالب يظهر مرة واحدة؛ من لم تُحدَّد حالته يبقى «غير مسجَّل». */
export function saveAttendance(
  draft: EduMasterDatabase,
  teacherId: ID,
  input: { sectionId: unknown; date: unknown; title: unknown; marks: unknown },
  now: Date = new Date(),
  options: { bypassQrLock?: boolean } = {},
): AttendanceSheet {
  const section = ownedSection(draft, input.sectionId, teacherId);
  /* الفصل الحصري بين الوضعين: لا تعبئة يدوية أثناء جلسة QR مفتوحة (الاستدعاءات الداخلية لبدء/إنهاء الجلسة تتجاوز القفل). */
  if (!options.bypassQrLock && hasOpenQrSession(draft, section.id, now.getTime())) {
    throw new ApiError("وضع الرمز السريع (QR) مفعّل لهذه المجموعة: التعبئة اليدوية مقفلة. بدّل إلى «التعبئة اليدوية» أو أنهِ الجلسة أولاً.", 409, { code: "qr_mode_active" });
  }
  const date = parseAttendanceDate(input.date, now);
  const title = cleanTitle(input.title);
  if (!Array.isArray(input.marks)) throw new ApiError("قائمة الحضور مطلوبة", 400);
  const members = new Set(section.studentIds);
  const seen = new Set<ID>();
  const marks: AttendanceMark[] = [];
  for (const raw of input.marks) {
    if (typeof raw !== "object" || raw === null) throw new ApiError("عنصر حضور غير صالح", 400);
    const { studentId, status } = raw as Record<string, unknown>;
    if (typeof studentId !== "string" || !members.has(studentId)) throw new ApiError("طالب ليس في هذه المجموعة", 400);
    if (!isAttendanceStatus(status)) throw new ApiError("حالة الحضور غير صالحة (present|absent|late)", 400);
    if (seen.has(studentId)) throw new ApiError("طالب مكرر في الكشف", 400);
    seen.add(studentId);
    marks.push({ studentId, status });
  }
  const existing = draft.attendance.find((item) => item.sectionId === section.id && item.date === date);
  /* من لم تتغير حالته يحتفظ بوسم المسح (method/scannedAt) كي لا يُمحى أثر الحضور بـ QR عند حفظ المدرس للكشف. */
  const prior = new Map((existing?.marks ?? []).map((mark) => [mark.studentId, mark] as const));
  for (let index = 0; index < marks.length; index += 1) {
    const before = prior.get(marks[index]!.studentId);
    if (before && before.status === marks[index]!.status) marks[index] = { ...before };
  }
  const previouslyAbsent = new Set((existing?.marks ?? []).filter((mark) => mark.status === "absent").map((mark) => mark.studentId));
  if (existing) {
    existing.title = title;
    existing.marks = marks;
    existing.updatedAt = now.toISOString();
    notifyAbsences(draft, section, existing, previouslyAbsent, now);
    return existing;
  }
  const sheet: AttendanceSheet = {
    id: `att-${randomBytes(5).toString("hex")}`,
    sectionId: section.id,
    courseId: section.courseId,
    teacherId,
    date,
    title,
    marks,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  draft.attendance.push(sheet);
  notifyAbsences(draft, section, sheet, previouslyAbsent, now);
  return sheet;
}

/** عدد المحاضرات التي غابها الطالب في المجموعة: الغائب والمتأخر كلاهما يُحسبان غياباً (قاعدة تقرير Excel). */
export function countAbsences(attendance: readonly AttendanceSheet[], sectionId: ID, studentId: ID): number {
  let total = 0;
  for (const sheet of attendance) {
    if (sheet.sectionId !== sectionId) continue;
    const status = sheet.marks.find((mark) => mark.studentId === studentId)?.status;
    if (status === "absent" || status === "late") total += 1;
  }
  return total;
}

/**
 * يُرسل لكل طالب سُجِّل غائباً (وكان غير غائب في الحفظ السابق لنفس الكشف) إشعاراً شخصياً:
 * «تم تسجيل غيابك في هذه المحاضرة» مع اسم المساق والتاريخ وإجمالي غياباته. التأخر وحده لا يُنتج إشعار غياب.
 */
function notifyAbsences(draft: EduMasterDatabase, section: Section, sheet: AttendanceSheet, previouslyAbsent: ReadonlySet<ID>, now: Date): void {
  const newlyAbsent = sheet.marks.filter((mark) => mark.status === "absent" && !previouslyAbsent.has(mark.studentId)).map((mark) => mark.studentId);
  if (newlyAbsent.length === 0) return;
  const course = draft.courses.find((item) => item.id === section.courseId);
  const courseName = section.courseName?.trim() || course?.name || "";
  const courseCode = section.courseCode?.trim() || course?.code || "";
  const label = [courseName, courseCode ? `(${courseCode})` : ""].filter(Boolean).join(" ");
  const perStudent: Record<ID, string> = {};
  for (const studentId of newlyAbsent) {
    const total = countAbsences(draft.attendance, section.id, studentId);
    perStudent[studentId] = `تم تسجيل غيابك في هذه المحاضرة — ${label} بتاريخ ${sheet.date}${sheet.title ? ` («${sheet.title}»)` : ""}. إجمالي محاضرات غيابك في هذا المساق: ${total}. إن كان في الأمر خطأ فتواصل مع المدرس.`;
  }
  notifyStudents(
    draft,
    {
      section,
      studentIds: newlyAbsent,
      kind: "absence",
      title: "تم تسجيل غيابك في هذه المحاضرة",
      message: `أُشعر ${newlyAbsent.length} ${newlyAbsent.length === 1 ? "طالب" : "طلاب"} بتسجيل غيابهم في ${label} بتاريخ ${sheet.date}.`,
      senderUserId: null,
      dedupe: false,
      perStudent,
    },
    now,
  );
}

export interface StudentAbsenceStat {
  studentId: ID;
  /** عدد المحاضرات المسجَّلة التي طُبِّق عليها كشف لهذا الطالب (حاضر/غائب/متأخر). */
  lectures: number;
  /** غياب تراكمي = غائب + متأخر. */
  absences: number;
  /** منها متأخر (للشفافية فقط). */
  late: number;
  present: number;
}

/** إحصاء الغياب التراكمي لكل طالب حالي في المجموعة عبر كل الكشوف المحفوظة. */
export function absenceStats(db: EduMasterDatabase, sectionId: ID): { lectureCount: number; students: StudentAbsenceStat[] } {
  const section = db.sections.find((item) => item.id === sectionId);
  const sheets = db.attendance.filter((item) => item.sectionId === sectionId);
  const students = (section?.studentIds ?? []).map((studentId): StudentAbsenceStat => {
    let present = 0;
    let absent = 0;
    let late = 0;
    for (const sheet of sheets) {
      const status = sheet.marks.find((mark) => mark.studentId === studentId)?.status;
      if (status === "present") present += 1;
      else if (status === "absent") absent += 1;
      else if (status === "late") late += 1;
    }
    return { studentId, lectures: present + absent + late, absences: absent + late, late, present };
  });
  return { lectureCount: sheets.length, students };
}

export function deleteAttendance(draft: EduMasterDatabase, teacherId: ID, sheetId: string): void {
  const sheet = draft.attendance.find((item) => item.id === sheetId);
  if (!sheet) throw new ApiError("الكشف غير موجود", 404);
  if (sheet.teacherId !== teacherId) throw new ApiError("هذا الكشف ليس لمجموعتك", 403, { code: "not_your_group" });
  draft.attendance = draft.attendance.filter((item) => item.id !== sheet.id);
}

export interface AttendanceSummary {
  id: string;
  date: string;
  title: string;
  present: number;
  absent: number;
  late: number;
  marked: number;
  updatedAt: string;
}

export function summarizeSheet(sheet: AttendanceSheet): AttendanceSummary {
  const count = (status: AttendanceStatus): number => sheet.marks.filter((mark) => mark.status === status).length;
  return { id: sheet.id, date: sheet.date, title: sheet.title, present: count("present"), absent: count("absent"), late: count("late"), marked: sheet.marks.length, updatedAt: sheet.updatedAt };
}

function csvCell(value: string | number): string {
  const text = String(value);
  /* حماية من حقن الصيغ في Excel: الخلايا التي تبدأ برموز الصيغ تُسبق بفاصلة عليا. */
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** ملف CSV: صف لكل طالب وعمود لكل تاريخ + إجماليات (بترميز UTF-8 مع BOM ليفتح بالعربية في Excel). */
export function attendanceCsv(db: EduMasterDatabase, sectionId: ID): string {
  const section = db.sections.find((item) => item.id === sectionId);
  if (!section) return "";
  const sheets = db.attendance.filter((item) => item.sectionId === sectionId).sort((a, b) => a.date.localeCompare(b.date));
  const header = ["الطالب", "الرقم الجامعي", "البريد", ...sheets.map((sheet) => (sheet.title ? `${sheet.date} (${sheet.title})` : sheet.date)), "حاضر", "غائب", "متأخر"];
  const rows = section.studentIds
    .map((id) => db.students.find((student) => student.id === id))
    .filter((student): student is NonNullable<typeof student> => Boolean(student))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"))
    .map((student) => {
      const statuses = sheets.map((sheet) => sheet.marks.find((mark) => mark.studentId === student.id)?.status ?? null);
      const total = (status: AttendanceStatus): number => statuses.filter((item) => item === status).length;
      return [student.name, student.studentNumber, student.email, ...statuses.map((item) => (item ? ATTENDANCE_LABELS[item] : "—")), total("present"), total("absent"), total("late")];
    });
  return `﻿${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
