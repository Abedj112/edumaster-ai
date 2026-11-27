/**
 * المحاضرة الإلكترونية عبر Google Meet (مجموعة واحدة ⇒ محاضرة إلكترونية حالية واحدة).
 *
 * - الرابط يُقبل فقط إن كان https على المضيف الدقيق meet.google.com وبمسار اجتماع صالح (abc-defg-hij أو lookup/…)،
 *   ويُخزَّن مُطبَّعاً (بلا معاملات ولا هاش) فلا يمكن حفظ رابط تصيّد أو مضيف مشابه الشكل.
 * - لا يرى الطالب الرابط إلا والمحاضرة «جارية»؛ المجدولة والمنتهية تُعرضان بحالتهما بلا رابط.
 * - بدء المحاضرة يرسل إشعاراً شخصياً لكل الطلبة (يصلهم لحظياً بنغمة)، وتُغلق تلقائياً عرضاً بعد 8 ساعات.
 * - المجموعة المؤرشفة للقراءة فقط (409 عند أي تعديل).
 */

import { ownedSection } from "@/lib/liveQuiz";
import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import type { EduMasterDatabase, ID, OnlineLecture, OnlineLectureStatus, Section } from "@/types/edumaster";

export const ONLINE_TITLE_MAX = 80;
export const ONLINE_TITLE_DEFAULT = "المحاضرة الإلكترونية";
/** أقصى مدة عرض للمحاضرة «الجارية» قبل اعتبارها منتهية (لمن نسي الإنهاء). */
export const ONLINE_LIVE_MAX_MS = 8 * 3600_000;

const MEET_CODE = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
const MEET_LOOKUP = /^\/lookup\/[A-Za-z0-9_-]{4,40}$/;

/** يتحقق من رابط Meet ويعيده مُطبَّعاً؛ يرمي ApiError 400 إن لم يكن رابط اجتماع Google Meet صالحاً. */
export function parseMeetUrl(raw: unknown): string {
  if (typeof raw !== "string") throw new ApiError("رابط Google Meet مطلوب", 400);
  let text = raw.trim();
  if (!text) throw new ApiError("رابط Google Meet مطلوب", 400);
  if (text.length > 200 || /\s/.test(text)) throw new ApiError("رابط Google Meet غير صالح", 400);
  if (/^meet\.google\.com\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ApiError("رابط Google Meet غير صالح", 400);
  }
  if (url.protocol !== "https:" || url.hostname !== "meet.google.com" || url.username || url.password || url.port) {
    throw new ApiError("الرابط يجب أن يكون من meet.google.com (https) فقط", 400, { code: "not_meet_url" });
  }
  if (!MEET_CODE.test(url.pathname) && !MEET_LOOKUP.test(url.pathname)) {
    throw new ApiError("هذا ليس رابط اجتماع Meet صالحاً. الشكل المعتاد: https://meet.google.com/abc-defg-hij", 400, { code: "not_meet_url" });
  }
  return `https://meet.google.com${url.pathname}`;
}

function cleanTitle(value: unknown): string {
  if (value === undefined || value === null || value === "") return ONLINE_TITLE_DEFAULT;
  if (typeof value !== "string") throw new ApiError("عنوان المحاضرة غير صالح", 400);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length > ONLINE_TITLE_MAX) throw new ApiError(`العنوان طويل: ${ONLINE_TITLE_MAX} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError("العنوان يحوي رموزاً غير مسموحة", 400);
  return text || ONLINE_TITLE_DEFAULT;
}

function cleanSchedule(value: unknown, now: Date): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError("موعد المحاضرة غير صالح", 400);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new ApiError("موعد المحاضرة غير صالح", 400);
  if (ms < now.getTime() - 24 * 3600_000 || ms > now.getTime() + 366 * 24 * 3600_000) throw new ApiError("موعد المحاضرة يجب أن يكون خلال السنة القادمة", 400);
  return new Date(ms).toISOString();
}

export function saveOnlineLecture(draft: EduMasterDatabase, teacherId: ID, input: { sectionId: unknown; meetUrl: unknown; title?: unknown; scheduledAt?: unknown }, now: Date = new Date()): Section {
  const section = ownedSection(draft, input.sectionId, teacherId);
  const meetUrl = parseMeetUrl(input.meetUrl);
  const previous = section.onlineLecture;
  const live = previous?.status === "live";
  section.onlineLecture = {
    meetUrl,
    title: cleanTitle(input.title),
    scheduledAt: cleanSchedule(input.scheduledAt, now),
    status: live ? "live" : "scheduled",
    startedAt: live ? (previous?.startedAt ?? now.toISOString()) : null,
    endedAt: null,
    updatedAt: now.toISOString(),
  };
  return section;
}

export function startOnlineLecture(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown, senderUserId: ID | null, now: Date = new Date()): Section {
  const section = ownedSection(draft, sectionId, teacherId);
  const lecture = section.onlineLecture;
  if (!lecture) throw new ApiError("احفظ رابط Google Meet أولاً", 409, { code: "no_online_lecture" });
  if (lecture.status === "live") return section;
  lecture.status = "live";
  lecture.startedAt = now.toISOString();
  lecture.endedAt = null;
  lecture.updatedAt = now.toISOString();
  notifyStudents(
    draft,
    {
      section,
      studentIds: section.studentIds,
      kind: "online_lecture",
      title: lecture.title === ONLINE_TITLE_DEFAULT ? "بدأت المحاضرة الإلكترونية" : `بدأت المحاضرة الإلكترونية: ${lecture.title}`,
      message: `بدأ المدرس المحاضرة الإلكترونية في مجموعة «${section.name ?? section.code}». افتح «المحاضرة الإلكترونية» من القائمة وادخل الآن.`,
      senderUserId,
      dedupe: false,
    },
    now,
  );
  return section;
}

export function endOnlineLecture(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown, now: Date = new Date()): Section {
  const section = ownedSection(draft, sectionId, teacherId);
  const lecture = section.onlineLecture;
  if (!lecture) throw new ApiError("لا توجد محاضرة إلكترونية لهذه المجموعة", 404);
  if (lecture.status !== "ended") {
    lecture.status = "ended";
    lecture.endedAt = now.toISOString();
    lecture.updatedAt = now.toISOString();
  }
  return section;
}

export function clearOnlineLecture(draft: EduMasterDatabase, teacherId: ID, sectionId: unknown): Section {
  const section = ownedSection(draft, sectionId, teacherId);
  delete section.onlineLecture;
  return section;
}

export interface OnlineLectureView {
  title: string;
  status: OnlineLectureStatus;
  scheduledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  /** يظهر للمدرس دائماً، وللطالب أثناء البث فقط. */
  meetUrl: string | null;
}

/** الحالة الفعلية للعرض: الجارية التي تجاوزت 8 ساعات تُعرض منتهية. */
export function effectiveStatus(lecture: OnlineLecture, nowMs: number = Date.now()): OnlineLectureStatus {
  if (lecture.status === "live" && lecture.startedAt && nowMs - Date.parse(lecture.startedAt) > ONLINE_LIVE_MAX_MS) return "ended";
  return lecture.status;
}

export function buildOnlineLectureView(lecture: OnlineLecture | undefined, forTeacher: boolean, nowMs: number = Date.now()): OnlineLectureView | null {
  if (!lecture) return null;
  const status = effectiveStatus(lecture, nowMs);
  return {
    title: lecture.title,
    status,
    scheduledAt: lecture.scheduledAt,
    startedAt: lecture.startedAt,
    endedAt: lecture.endedAt,
    meetUrl: forTeacher || status === "live" ? lecture.meetUrl : null,
  };
}
