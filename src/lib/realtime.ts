/**
 * قناة أحداث لحظية داخل العملية (للبث عبر SSE): مشتركون حسب مفتاح `teacher:<id>` أو `student:<id>`.
 * تُنشر الأحداث من طبقة التخزين بعد نجاح الكتابة فقط، فلا يرى العميل حدثاً لم يُحفظ بعد.
 * الأحداث لا تحمل أي معرّف للطالب في الأسئلة المجهولة. تعمل ضمن عملية Node واحدة (انظر README).
 */

import type { EduMasterDatabase } from "@/types/edumaster";

export type RealtimeEvent =
  | { type: "anon_question"; sectionId: string; count: number; at: string }
  | { type: "student_message"; sectionId: string; from: string; count: number; at: string }
  | { type: "notification"; kind: string; title: string; count: number; at: string }
  /** أصوات جديدة في استطلاع (للمدرس): تحديث صامت بلا تنبيه مرئي. */
  | { type: "poll_vote"; sectionId: string; pollId: string; votes: number; at: string }
  /** تغيّر حالة استطلاع أو مشاركة نتائجه (للطلبة): تحديث صامت. */
  | { type: "poll_update"; sectionId: string; pollId: string; at: string }
  /** مسح طالب لرمز الحضور (للمدرس): تحديث صامت لقائمة الحاضرين لحظةً بلحظة. */
  | { type: "attendance_scan"; sectionId: string; scanned: number; at: string }
  /** رسالة سرية جديدة (لرئيس القسم فقط): عدّاد بلا أي هوية، حتى للرسائل غير المجهولة. */
  | { type: "confidential_message"; count: number; at: string };

type Listener = (event: RealtimeEvent) => void;
const registry = ((globalThis as { __edumasterRealtime?: Map<string, Set<Listener>> }).__edumasterRealtime ??= new Map());

export function subscribe(key: string, listener: Listener): () => void {
  let set = registry.get(key);
  if (!set) registry.set(key, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) registry.delete(key);
  };
}

export function publish(key: string, event: RealtimeEvent): void {
  for (const listener of registry.get(key) ?? []) {
    try {
      listener(event);
    } catch {
      /* مشترك معطّل لا يوقف البقية */
    }
  }
}

export function subscriberCount(): number {
  let total = 0;
  for (const set of registry.values()) total += set.size;
  return total;
}

/** يقارن حالتين (قبل/بعد كتابة ناجحة) وينشر أحداث السجلات المُلحَقة الجديدة (الإلحاق فقط ⇒ الجديد في الذيل). */
export function publishDiff(before: EduMasterDatabase, after: EduMasterDatabase): void {
  if (registry.size === 0) return;
  const at = new Date().toISOString();
  const teacherOf = new Map(after.sections.map((section) => [section.id, section.teacherId] as const));

  const newAnon = after.anonQuestions.slice(before.anonQuestions.length);
  const perTeacherAnon = new Map<string, { sectionId: string; count: number }>();
  for (const question of newAnon) {
    const teacherId = teacherOf.get(question.sectionId);
    if (!teacherId) continue;
    const entry = perTeacherAnon.get(teacherId) ?? { sectionId: question.sectionId, count: 0 };
    entry.count += 1;
    perTeacherAnon.set(teacherId, entry);
  }
  for (const [teacherId, entry] of perTeacherAnon) publish(`teacher:${teacherId}`, { type: "anon_question", sectionId: entry.sectionId, count: entry.count, at });

  const incoming = after.messages.slice(before.messages.length).filter((message) => message.direction === "in");
  const perTeacherMessage = new Map<string, { sectionId: string; from: string; count: number }>();
  for (const message of incoming) {
    const entry = perTeacherMessage.get(message.teacherId) ?? { sectionId: message.sectionId, from: message.senderName, count: 0 };
    entry.count += 1;
    perTeacherMessage.set(message.teacherId, entry);
  }
  for (const [teacherId, entry] of perTeacherMessage) publish(`teacher:${teacherId}`, { type: "student_message", sectionId: entry.sectionId, from: entry.from, count: entry.count, at });

  const newConfidential = after.confidentialMessages.length - before.confidentialMessages.length;
  if (newConfidential > 0) {
    for (const head of after.users) {
      if (head.role === "dept_head" && head.teacherId) publish(`teacher:${head.teacherId}`, { type: "confidential_message", count: newConfidential, at });
    }
  }

  const perStudent = new Map<string, { kind: string; title: string; count: number }>();
  for (const note of after.notifications.slice(before.notifications.length)) {
    const entry = perStudent.get(note.studentId) ?? { kind: note.kind, title: note.title, count: 0 };
    entry.count += 1;
    perStudent.set(note.studentId, entry);
  }
  for (const [studentId, entry] of perStudent) publish(`student:${studentId}`, { type: "notification", kind: entry.kind, title: entry.title, count: entry.count, at });

  /* الاستطلاعات: صوت جديد ⇒ المدرس (صامت)؛ إطلاق/إغلاق/مشاركة النتائج ⇒ طلبة المجموعة (صامت؛ الإطلاق له إشعار مرئي منفصل). */
  const beforePolls = new Map(before.polls.map((poll) => [poll.id, poll] as const));
  for (const poll of after.polls) {
    const prev = beforePolls.get(poll.id);
    if (prev && prev.votes.length !== poll.votes.length) publish(`teacher:${poll.teacherId}`, { type: "poll_vote", sectionId: poll.sectionId, pollId: poll.id, votes: poll.votes.length, at });
    if (!prev || prev.status !== poll.status || prev.shareResults !== poll.shareResults || (prev.votes.length !== poll.votes.length && poll.shareResults)) {
      const section = after.sections.find((item) => item.id === poll.sectionId);
      for (const studentId of section?.studentIds ?? []) publish(`student:${studentId}`, { type: "poll_update", sectionId: poll.sectionId, pollId: poll.id, at });
    }
  }

  /* الحضور بـ QR: زيادة عدد المسحات في كشف ⇒ المدرس صاحب المجموعة (صامت). */
  const beforeSheets = new Map(before.attendance.map((sheet) => [sheet.id, sheet] as const));
  for (const sheet of after.attendance) {
    const scanned = sheet.marks.filter((mark) => mark.scannedAt).length;
    const prev = beforeSheets.get(sheet.id);
    if (scanned > 0 && scanned !== (prev?.marks.filter((mark) => mark.scannedAt).length ?? 0)) publish(`teacher:${sheet.teacherId}`, { type: "attendance_scan", sectionId: sheet.sectionId, scanned, at });
  }
}
