/**
 * الاستطلاعات المباشرة: يرسلها المدرس إلى مجموعته أثناء المحاضرة، يصوّت الطلبة من واجهتهم (صوت واحد لكل طالب، ويمكنه
 * تغييره ما دام الاستطلاع مفتوحاً)، وتصل النتائج والنسب لحظياً للمدرس. مشاركة النتائج مع الطلبة اختيارية يتحكم بها المدرس.
 * المدرس يرى الأعداد والنسب فقط، لا من صوّت لماذا (الاستطلاع مجهول من جهة العرض)، بينما يُحفظ معرّف الطالب لمنع التكرار.
 */

import { randomBytes } from "node:crypto";

import { assertWritableSection } from "@/lib/groupState";
import { ownedSection } from "@/lib/liveQuiz";
import { notifyStudents } from "@/lib/messages";
import { ApiError } from "@/lib/mutate";
import { POLL_KEEP_PER_SECTION, POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, POLL_OPTION_MAX, POLL_QUESTION_MAX } from "@/lib/pollLimits";
import type { EduMasterDatabase, ID, Poll, PollOption } from "@/types/edumaster";

function cleanText(value: unknown, max: number, label: string): string {
  if (typeof value !== "string") throw new ApiError(`${label} مطلوب`, 400);
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) throw new ApiError(`${label} مطلوب`, 400);
  if (text.length > max) throw new ApiError(`${label} طويل: ${max} حرفاً كحد أقصى`, 400);
  if (/[<>]/.test(text)) throw new ApiError(`${label} يحوي رموزاً غير مسموحة`, 400);
  return text;
}

export function parsePollInput(raw: { question: unknown; options: unknown }): { question: string; options: PollOption[] } {
  const question = cleanText(raw.question, POLL_QUESTION_MAX, "نص السؤال");
  if (!Array.isArray(raw.options)) throw new ApiError("الخيارات مطلوبة", 400);
  const texts = raw.options.map((item) => cleanText(item, POLL_OPTION_MAX, "نص الخيار"));
  const unique = new Set(texts.map((text) => text.toLowerCase()));
  if (unique.size !== texts.length) throw new ApiError("الخيارات يجب ألا تتكرر", 400);
  if (texts.length < POLL_MIN_OPTIONS) throw new ApiError(`أضف ${POLL_MIN_OPTIONS} خيارات على الأقل`, 400);
  if (texts.length > POLL_MAX_OPTIONS) throw new ApiError(`الحد الأقصى ${POLL_MAX_OPTIONS} خيارات`, 400);
  return { question, options: texts.map((text, index) => ({ id: `o${index + 1}`, text })) };
}

function ownedPoll(draft: Pick<EduMasterDatabase, "polls">, pollId: string, teacherId: ID): Poll {
  const poll = draft.polls.find((item) => item.id === pollId);
  if (!poll) throw new ApiError("الاستطلاع غير موجود", 404);
  if (poll.teacherId !== teacherId) throw new ApiError("هذا الاستطلاع ليس لمجموعتك", 403, { code: "not_your_group" });
  return poll;
}

/** ينشئ استطلاعاً ويطلقه فوراً لطلبة المجموعة (استطلاع مفتوح واحد فقط لكل مجموعة). */
export function createPoll(
  draft: EduMasterDatabase,
  teacherId: ID,
  input: { sectionId: unknown; question: unknown; options: unknown; shareResults?: boolean },
  now: Date = new Date(),
): Poll {
  const section = ownedSection(draft, input.sectionId, teacherId);
  const parsed = parsePollInput(input);
  const open = draft.polls.find((item) => item.sectionId === section.id && item.status === "open");
  if (open) throw new ApiError(`يوجد استطلاع مفتوح («${open.question}»). أغلقه أولاً ثم أرسل الجديد`, 409, { code: "poll_already_open" });
  const poll: Poll = {
    id: `poll-${randomBytes(5).toString("hex")}`,
    sectionId: section.id,
    teacherId,
    question: parsed.question,
    options: parsed.options,
    status: "open",
    shareResults: input.shareResults === true,
    votes: [],
    createdAt: now.toISOString(),
    closedAt: null,
  };
  draft.polls.push(poll);
  /* نُبقي أحدث N استطلاعاً لكل مجموعة. */
  const mine = draft.polls.filter((item) => item.sectionId === section.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const drop = new Set(mine.slice(POLL_KEEP_PER_SECTION).map((item) => item.id));
  if (drop.size > 0) draft.polls = draft.polls.filter((item) => !drop.has(item.id));
  notifyStudents(
    draft,
    {
      section,
      studentIds: section.studentIds,
      kind: "poll_launched",
      title: `استطلاع مباشر: ${poll.question}`,
      message: "أرسل المدرس استطلاعاً سريعاً. افتح صفحة «الاستطلاعات» وصوّت الآن.",
      senderUserId: null,
      dedupe: false,
    },
    now,
  );
  return poll;
}

export function closePoll(draft: EduMasterDatabase, pollId: string, teacherId: ID, now: Date = new Date()): Poll {
  const poll = ownedPoll(draft, pollId, teacherId);
  if (poll.status === "closed") return poll;
  poll.status = "closed";
  poll.closedAt = now.toISOString();
  return poll;
}

export function setPollSharing(draft: EduMasterDatabase, pollId: string, teacherId: ID, share: boolean): Poll {
  const poll = ownedPoll(draft, pollId, teacherId);
  poll.shareResults = share;
  return poll;
}

export function deletePoll(draft: EduMasterDatabase, pollId: string, teacherId: ID): void {
  ownedPoll(draft, pollId, teacherId);
  draft.polls = draft.polls.filter((item) => item.id !== pollId);
}

/** تصويت طالب (أو تغيير صوته) في استطلاع مفتوح لمجموعته. */
export function castVote(draft: EduMasterDatabase, studentId: ID, pollId: string, optionId: unknown, now: Date = new Date()): Poll {
  const poll = draft.polls.find((item) => item.id === pollId);
  const section = poll ? draft.sections.find((item) => item.id === poll.sectionId) : undefined;
  if (!poll || !section || !section.studentIds.includes(studentId)) throw new ApiError("الاستطلاع غير موجود", 404);
  assertWritableSection(section);
  if (poll.status !== "open") throw new ApiError("أُغلق هذا الاستطلاع", 409, { code: "poll_closed" });
  if (typeof optionId !== "string" || !poll.options.some((option) => option.id === optionId)) throw new ApiError("خيار غير صالح", 400);
  const existing = poll.votes.find((vote) => vote.studentId === studentId);
  if (existing) {
    existing.optionId = optionId;
    existing.votedAt = now.toISOString();
  } else {
    poll.votes.push({ studentId, optionId, votedAt: now.toISOString() });
  }
  return poll;
}

/* ───────── العرض ───────── */

export interface PollOptionResult {
  id: string;
  text: string;
  votes: number;
  percent: number;
}

export interface TeacherPollView {
  id: string;
  sectionId: string;
  sectionName: string;
  question: string;
  status: "open" | "closed";
  shareResults: boolean;
  createdAt: string;
  closedAt: string | null;
  totalVotes: number;
  eligible: number;
  /** نسبة المشاركة من طلبة المجموعة. */
  participation: number;
  options: PollOptionResult[];
}

function tally(poll: Poll): { options: PollOptionResult[]; total: number } {
  const total = poll.votes.length;
  const options = poll.options.map((option) => {
    const votes = poll.votes.filter((vote) => vote.optionId === option.id).length;
    return { id: option.id, text: option.text, votes, percent: total === 0 ? 0 : Math.round((votes / total) * 100) };
  });
  return { options, total };
}

export function buildTeacherPollView(db: EduMasterDatabase, poll: Poll): TeacherPollView {
  const section = db.sections.find((item) => item.id === poll.sectionId);
  const { options, total } = tally(poll);
  const eligible = section?.studentIds.length ?? 0;
  return {
    id: poll.id,
    sectionId: poll.sectionId,
    sectionName: section?.name?.trim() || section?.code || "",
    question: poll.question,
    status: poll.status,
    shareResults: poll.shareResults,
    createdAt: poll.createdAt,
    closedAt: poll.closedAt,
    totalVotes: total,
    eligible,
    participation: eligible === 0 ? 0 : Math.round((total / eligible) * 100),
    options,
  };
}

export interface StudentPollView {
  id: string;
  sectionId: string;
  sectionName: string;
  question: string;
  status: "open" | "closed";
  createdAt: string;
  options: Array<{ id: string; text: string }>;
  myOptionId: string | null;
  /** النتائج تظهر فقط إن شاركها المدرس. */
  results: { totalVotes: number; options: PollOptionResult[] } | null;
}

export function buildStudentPollView(db: EduMasterDatabase, poll: Poll, studentId: ID): StudentPollView {
  const section = db.sections.find((item) => item.id === poll.sectionId);
  const { options, total } = tally(poll);
  return {
    id: poll.id,
    sectionId: poll.sectionId,
    sectionName: section?.name?.trim() || section?.code || "",
    question: poll.question,
    status: poll.status,
    createdAt: poll.createdAt,
    options: poll.options.map((option) => ({ id: option.id, text: option.text })),
    myOptionId: poll.votes.find((vote) => vote.studentId === studentId)?.optionId ?? null,
    results: poll.shareResults ? { totalVotes: total, options } : null,
  };
}
