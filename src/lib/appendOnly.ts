/**
 * حارس «الإلحاق فقط» لسجل الرسائل والأسئلة والإشعارات والرسائل السرية: لا حذف ولا تعديل للمحتوى بعد الحفظ.
 * يُستدعى عند كل كتابة في طبقة التخزين، فلا يستطيع أي مسار حذف رسالة أو سؤال أو إشعار إلا عبر تصريح صريح بمعرّفاته.
 * المسموح فقط: إضافة سجلات جديدة، وتغيير الحقول التشغيلية (حالة السؤال، وقت اطلاع المدرس، readAt من null إلى قيمة،
 * وإخفاء المدرس لوارده من مركز الإشعارات teacherClearedAt بعد أرشفته).
 * الحذف النهائي مسموح لمعرّفات مصرَّح بها صراحةً فقط، عبر مسارات موثَّقة تؤرشف نسخة قبل الحذف:
 *  حذف الطالب لإشعاراته، وحذف المدرس لأسئلة مجموعاته المجهولة، وحذف رئيس القسم للرسائل السرية.
 */

import type { EduMasterDatabase } from "@/types/edumaster";

type Row = Record<string, unknown>;

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function check(label: string, before: readonly Row[], after: readonly Row[], mutable: readonly string[], problems: string[], removable: ReadonlySet<string> = new Set()): void {
  const removed = before.filter((row) => removable.has(row.id as string)).length;
  if (after.length < before.length - removed) problems.push(`${label}: انخفض عدد السجلات من ${before.length} إلى ${after.length}`);
  const next = new Map(after.map((row) => [row.id as string, row] as const));
  for (const row of before) {
    const id = row.id as string;
    const now = next.get(id);
    if (!now) {
      if (!removable.has(id)) problems.push(`${label}: سجل محذوف ${id}`);
      continue;
    }
    for (const key of new Set([...Object.keys(row), ...Object.keys(now)])) {
      if (mutable.includes(key)) continue;
      if (!same(row[key], now[key])) problems.push(`${label}: تعديل الحقل ${key} في ${id}`);
    }
  }
}

/**
 * الرسائل السرية: المسموح تغيير status وupdatedAt وإلحاق ردود جديدة؛ أما النص والعنوان والهوية وبصمة الإيصال
 * والردود القديمة فلا تتغير، ولا يُحذف أي سجل.
 */
function checkConfidential(before: readonly Row[], after: readonly Row[], problems: string[], removable: ReadonlySet<string> = new Set()): void {
  const removed = before.filter((row) => removable.has(row.id as string)).length;
  if (after.length < before.length - removed) problems.push(`confidentialMessages: انخفض عدد السجلات من ${before.length} إلى ${after.length}`);
  const next = new Map(after.map((row) => [row.id as string, row] as const));
  for (const row of before) {
    const id = row.id as string;
    const now = next.get(id);
    if (!now) {
      if (!removable.has(id)) problems.push(`confidentialMessages: سجل محذوف ${id}`);
      continue;
    }
    for (const key of new Set([...Object.keys(row), ...Object.keys(now)])) {
      if (key === "status" || key === "updatedAt" || key === "replies") continue;
      if (!same(row[key], now[key])) problems.push(`confidentialMessages: تعديل الحقل ${key} في ${id}`);
    }
    const oldReplies = (row.replies as unknown[]) ?? [];
    const newReplies = (now.replies as unknown[]) ?? [];
    if (newReplies.length < oldReplies.length || oldReplies.some((reply, index) => !same(reply, newReplies[index]))) {
      problems.push(`confidentialMessages: تعديل أو حذف رد في ${id}`);
    }
  }
}

/**
 * يعيد قائمة المخالفات (فارغة = سليم).
 * `removableNotificationIds`: المعرّفات المصرَّح بحذفها صراحةً (حذف الطالب لإشعاراته هو عبر مسار موثَّق يؤرشفها قبل الحذف)؛
 * أي حذف خارج هذه القائمة يبقى مخالفة، وكذلك أي تعديل لمحتوى إشعار باقٍ.
 * `removable.anonQuestions` / `removable.confidentialMessages`: معرّفات الأسئلة المجهولة والرسائل السرية المصرَّح بحذفها
 * (حذف المدرس/رئيس القسم عبر مساراتها الموثَّقة)؛ أي حذف خارجها يبقى مخالفة.
 */
export interface RemovableIds {
  anonQuestions?: ReadonlySet<string>;
  confidentialMessages?: ReadonlySet<string>;
}

export function appendOnlyViolations(
  before: EduMasterDatabase,
  after: EduMasterDatabase,
  removableNotificationIds: ReadonlySet<string> = new Set(),
  removable: RemovableIds = {},
): string[] {
  const problems: string[] = [];
  check("messages", before.messages as unknown as Row[], after.messages as unknown as Row[], ["readByTeacherAt", "teacherClearedAt"], problems);
  check("anonQuestions", before.anonQuestions as unknown as Row[], after.anonQuestions as unknown as Row[], ["status", "handledAt"], problems, removable.anonQuestions ?? new Set());
  check("notifications", before.notifications as unknown as Row[], after.notifications as unknown as Row[], ["readAt"], problems, removableNotificationIds);
  checkConfidential(before.confidentialMessages as unknown as Row[], after.confidentialMessages as unknown as Row[], problems, removable.confidentialMessages ?? new Set());
  const was = new Map(before.notifications.map((note) => [note.id, note.readAt] as const));
  for (const note of after.notifications) if (was.get(note.id) && note.readAt === null) problems.push(`notifications: إلغاء قراءة ${note.id}`);
  const cleared = new Map(before.messages.map((message) => [message.id, message.teacherClearedAt ?? null] as const));
  for (const message of after.messages) if (cleared.get(message.id) && !message.teacherClearedAt) problems.push(`messages: إعادة إظهار وارد محذوف من الإشعارات ${message.id}`);
  return problems;
}
