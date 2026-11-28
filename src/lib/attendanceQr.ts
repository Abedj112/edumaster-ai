/**
 * الحضور بـ QR متجدد كل 15 ثانية.
 *
 * - الرمز = HMAC(سر مشتق من سر الخادم، معرّف الجلسة + رقم الشريحة الزمنية) ولا يُخزَّن أبداً: لا يمكن توقعه ولا تخمينه.
 * - الشريحة 15 ثانية؛ يُقبل رمز الشريحة الحالية، ورمز الشريحة السابقة فقط خلال هامش سماح لا يتجاوز ثانيتين من بدء الشريحة الحالية
 *   (لتأخر الشبكة وزمن المسح، فلا يفشل المسح لحظة التبديل). أقصى صلاحية فعلية إذن 17 ثانية: تصوير الرمز وإرساله لزميل خارج القاعة يفشل سريعاً.
 *   قيم التوقيت في `qrTiming.ts` (مشتركة مع واجهة المدرس).
 * - الفصل الحصري بين الوضعين: ما دامت جلسة QR مفتوحة يرفض الخادم التعديل اليدوي للكشف (409 qr_mode_active)،
 *   وحين لا توجد جلسة مفتوحة يرفض المسح (لا رمز صالح). التبديل إلى اليدوي يغلق الجلسة دون تسجيل أحد غائباً.
 * - المسح لا يتم إلا من حساب طالب عضو في المجموعة (جلسة دخول) ولمرة واحدة؛ المتأخر عن `lateAfterMinutes` يُسجَّل «متأخراً»
 *   (ويُحسب غائباً في Excel التراكمي). كل مسح يكتب في **كشف اليوم نفسه** (attendance) فيتحدّث ملف Excel التراكمي مباشرة.
 * - إنهاء الجلسة يسجّل من لم يمسح «غائباً» ويرسل إشعار الغياب المعتاد.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { deriveSecret } from "@/lib/auth";
import { SESSION_MAX_MS, saveAttendance } from "@/lib/attendance";
import { assertWritableSection } from "@/lib/groupState";
import { QR_GRACE_MS, QR_PERIOD_MS } from "@/lib/qrTiming";
import { ownedSection } from "@/lib/liveQuiz";
import { ApiError } from "@/lib/mutate";
import type { AttendanceMark, AttendanceSession, AttendanceSheet, AttendanceStatus, EduMasterDatabase, ID, Section } from "@/types/edumaster";

export { QR_GRACE_MS, QR_PERIOD_MS };
export const LATE_MINUTES_DEFAULT = 10;
export const LATE_MINUTES_MIN = 1;
export const LATE_MINUTES_MAX = 120;
export { SESSION_MAX_MS };

export function slotOf(timeMs: number): number {
  return Math.floor(timeMs / QR_PERIOD_MS);
}

function tokenFor(sessionId: string, slot: number): string {
  return createHmac("sha256", deriveSecret("attendance-qr")).update(`${sessionId}.${slot}`).digest("base64url").slice(0, 22);
}

/** الرمز الحالي وبقية صلاحيته بالمللي ثانية (يُعرض في QR). */
export function currentToken(sessionId: string, nowMs: number = Date.now()): { token: string; slot: number; expiresInMs: number; periodMs: number } {
  const slot = slotOf(nowMs);
  return { token: tokenFor(sessionId, slot), slot, expiresInMs: (slot + 1) * QR_PERIOD_MS - nowMs, periodMs: QR_PERIOD_MS };
}

export function verifyToken(sessionId: string, token: unknown, nowMs: number = Date.now()): boolean {
  if (typeof token !== "string" || token.length !== 22) return false;
  const slot = slotOf(nowMs);
  const given = Buffer.from(token);
  const matches = (candidate: number): boolean => {
    const expected = Buffer.from(tokenFor(sessionId, candidate));
    return expected.length === given.length && timingSafeEqual(expected, given);
  };
  /* نفحص الشريحتين دائماً (زمن ثابت)، ثم نطبّق قاعدة الهامش على السابقة: ≤ ثانيتين من بدء الشريحة الحالية. */
  const current = matches(slot);
  const previous = matches(slot - 1);
  const sinceSlotStart = nowMs - slot * QR_PERIOD_MS;
  return current || (previous && sinceSlotStart <= QR_GRACE_MS);
}

/** رابط المسح الذي يُرمَّز في QR (صفحة الطالب تتطلب تسجيل الدخول ثم تُسجّل الحضور). */
export function scanUrl(origin: string, sessionId: string, token: string): string {
  return `${origin}/student/attend?s=${encodeURIComponent(sessionId)}&t=${encodeURIComponent(token)}`;
}

export function isSessionOpen(session: AttendanceSession, nowMs: number = Date.now()): boolean {
  return session.endedAt === null && nowMs - Date.parse(session.startedAt) < SESSION_MAX_MS;
}

function cleanLate(value: unknown): number {
  if (value === undefined || value === null || value === "") return LATE_MINUTES_DEFAULT;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(number) || number < LATE_MINUTES_MIN || number > LATE_MINUTES_MAX) throw new ApiError(`دقائق التأخر بين ${LATE_MINUTES_MIN} و${LATE_MINUTES_MAX}`, 400);
  return number;
}

function cleanTitle(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ApiError("عنوان المحاضرة غير صالح", 400);
  const title = value.trim().replace(/\s+/g, " ");
  if (title.length > 80) throw new ApiError("عنوان المحاضرة طويل: 80 حرفاً كحد أقصى", 400);
  if (/[<>]/.test(title)) throw new ApiError("عنوان المحاضرة يحوي رموزاً غير مسموحة", 400);
  return title;
}

function sheetFor(draft: EduMasterDatabase, section: Section, date: string): AttendanceSheet | undefined {
  return draft.attendance.find((item) => item.sectionId === section.id && item.date === date);
}

/** يفتح جلسة QR: جلسة واحدة مفتوحة لكل مجموعة (الأقدم تُغلق)، ويُنشئ/يحدّث كشف اليوم بلا مساس بعلامات المدرس السابقة. */
export function startSession(
  draft: EduMasterDatabase,
  teacherId: ID,
  input: { sectionId: unknown; title?: unknown; lateAfterMinutes?: unknown; date?: unknown },
  now: Date = new Date(),
): AttendanceSession {
  const section = ownedSection(draft, input.sectionId, teacherId);
  const date = typeof input.date === "string" && input.date ? input.date : now.toISOString().slice(0, 10);
  const title = cleanTitle(input.title);
  const lateAfterMinutes = cleanLate(input.lateAfterMinutes);
  for (const open of draft.attendanceSessions) {
    if (open.sectionId === section.id && open.endedAt === null) open.endedAt = now.toISOString();
  }
  const existing = sheetFor(draft, section, date);
  /* saveAttendance يتحقق من التاريخ ويُنشئ الكشف ويحتفظ بعلامات المدرس السابقة ووسوم المسح كما هي. */
  saveAttendance(draft, teacherId, { sectionId: section.id, date, title: title || existing?.title || "", marks: (existing?.marks ?? []).filter((mark) => section.studentIds.includes(mark.studentId)).map((mark) => ({ studentId: mark.studentId, status: mark.status })) }, now, { bypassQrLock: true });
  const session: AttendanceSession = {
    id: `qrs-${randomBytes(6).toString("hex")}`,
    sectionId: section.id,
    courseId: section.courseId,
    teacherId,
    date,
    title: title || existing?.title || "",
    startedAt: now.toISOString(),
    endedAt: null,
    lateAfterMinutes,
    scanCount: 0,
  };
  draft.attendanceSessions.push(session);
  return session;
}

function ownedSession(draft: EduMasterDatabase, teacherId: ID, sessionId: unknown): AttendanceSession {
  const session = typeof sessionId === "string" ? draft.attendanceSessions.find((item) => item.id === sessionId) : undefined;
  if (!session) throw new ApiError("جلسة الحضور غير موجودة", 404);
  if (session.teacherId !== teacherId) throw new ApiError("هذه الجلسة ليست لمجموعتك", 403, { code: "not_your_group" });
  return session;
}

/**
 * ينهي الجلسة: من لم يمسح يُسجَّل غائباً (ما لم يحدد المدرس حالته يدوياً)، ويُرسَل إشعار الغياب.
 * `markAbsent:false` (التبديل إلى وضع التعبئة اليدوية): تُغلق الجلسة وتبقى علامات من مسح كما هي، ولا يُسجَّل أحد غائباً ولا يُشعَر أحد.
 */
export function endSession(draft: EduMasterDatabase, teacherId: ID, sessionId: unknown, now: Date = new Date(), options: { markAbsent?: boolean } = {}): AttendanceSession {
  const session = ownedSession(draft, teacherId, sessionId);
  if (session.endedAt !== null) return session;
  const section = draft.sections.find((item) => item.id === session.sectionId);
  if (!section) throw new ApiError("المجموعة غير موجودة", 404);
  const sheet = sheetFor(draft, section, session.date);
  if (sheet && options.markAbsent !== false) {
    const known = new Set(sheet.marks.map((mark) => mark.studentId));
    const marks = sheet.marks.filter((mark) => section.studentIds.includes(mark.studentId)).map((mark) => ({ studentId: mark.studentId, status: mark.status }));
    for (const studentId of section.studentIds) if (!known.has(studentId)) marks.push({ studentId, status: "absent" });
    saveAttendance(draft, teacherId, { sectionId: section.id, date: session.date, title: sheet.title, marks }, now, { bypassQrLock: true });
  }
  session.endedAt = now.toISOString();
  return session;
}

export interface ScanResult {
  status: AttendanceStatus;
  alreadyRegistered: boolean;
  sectionId: ID;
  date: string;
  title: string;
  scannedAt: string;
}

/** تسجيل طالب بمسح الرمز. يرمي أخطاء عربية واضحة: رمز منتهٍ، جلسة منتهية، ليس عضواً. */
export function scan(draft: EduMasterDatabase, studentId: ID, sessionId: unknown, token: unknown, now: Date = new Date()): ScanResult {
  const session = typeof sessionId === "string" ? draft.attendanceSessions.find((item) => item.id === sessionId) : undefined;
  const section = session ? draft.sections.find((item) => item.id === session.sectionId) : undefined;
  if (!session || !section || !section.studentIds.includes(studentId)) throw new ApiError("جلسة الحضور غير متاحة لك", 404, { code: "session_unavailable" });
  assertWritableSection(section);
  if (!isSessionOpen(session, now.getTime())) throw new ApiError("انتهت جلسة الحضور لهذه المحاضرة", 409, { code: "session_closed" });
  if (!verifyToken(session.id, token, now.getTime())) throw new ApiError("الرمز منتهي الصلاحية. صوّر الرمز الظاهر الآن على شاشة المدرس", 410, { code: "token_expired" });

  const sheet = sheetFor(draft, section, session.date);
  if (!sheet) throw new ApiError("كشف المحاضرة غير موجود", 404);
  const existing = sheet.marks.find((mark) => mark.studentId === studentId);
  if (existing && existing.status !== "absent") {
    return { status: existing.status, alreadyRegistered: true, sectionId: section.id, date: session.date, title: sheet.title, scannedAt: existing.scannedAt ?? sheet.updatedAt };
  }
  const minutes = (now.getTime() - Date.parse(session.startedAt)) / 60_000;
  const status: AttendanceStatus = minutes > session.lateAfterMinutes ? "late" : "present";
  const mark: AttendanceMark = { studentId, status, method: "qr", scannedAt: now.toISOString() };
  if (existing) Object.assign(existing, mark);
  else sheet.marks.push(mark);
  sheet.updatedAt = now.toISOString();
  session.scanCount = sheet.marks.filter((item) => item.method === "qr" && item.scannedAt && item.status !== "absent").length;
  return { status, alreadyRegistered: false, sectionId: section.id, date: session.date, title: sheet.title, scannedAt: mark.scannedAt as string };
}

export interface SessionScanRow {
  studentId: ID;
  name: string;
  studentNumber: string;
  status: AttendanceStatus;
  scannedAt: string | null;
  method: "manual" | "qr";
}

export interface SessionView {
  id: ID;
  sectionId: ID;
  date: string;
  title: string;
  startedAt: string;
  endedAt: string | null;
  open: boolean;
  lateAfterMinutes: number;
  memberCount: number;
  scannedCount: number;
  lateCount: number;
  rows: SessionScanRow[];
}

/** عرض الجلسة للمدرس: كل أعضاء المجموعة مع حالتهم الحالية في كشف اليوم (غير المسجّل يظهر «بانتظار المسح»). */
export function buildSessionView(db: EduMasterDatabase, session: AttendanceSession, nowMs: number = Date.now()): SessionView {
  const section = db.sections.find((item) => item.id === session.sectionId);
  const sheet = db.attendance.find((item) => item.sectionId === session.sectionId && item.date === session.date);
  const rows: SessionScanRow[] = [];
  for (const mark of sheet?.marks ?? []) {
    if (mark.status === "absent") continue;
    const student = db.students.find((item) => item.id === mark.studentId);
    if (!student) continue;
    rows.push({ studentId: student.id, name: student.name, studentNumber: student.studentNumber, status: mark.status, scannedAt: mark.scannedAt ?? null, method: mark.method === "qr" ? "qr" : "manual" });
  }
  rows.sort((a, b) => (b.scannedAt ?? "").localeCompare(a.scannedAt ?? "") || a.name.localeCompare(b.name, "ar"));
  const present = rows.filter((row) => row.status === "present" || row.status === "late");
  return {
    id: session.id,
    sectionId: session.sectionId,
    date: session.date,
    title: session.title,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    open: isSessionOpen(session, nowMs),
    lateAfterMinutes: session.lateAfterMinutes,
    memberCount: section?.studentIds.length ?? 0,
    scannedCount: present.length,
    lateCount: rows.filter((row) => row.status === "late").length,
    rows,
  };
}
