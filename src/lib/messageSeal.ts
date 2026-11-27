/**
 * ختم الرسائل والأسئلة (سجل غير قابل للتعديل/الحذف):
 *  - كل رسالة تحمل `hash` = SHA-256 لحقولها الثابتة + `prevHash` (تجزئة الرسالة السابقة في السجل) ⇒ سلسلة.
 *    أي حذف أو تعديل لنص/مستلم/وقت رسالة يكسر السلسلة ويكشفه فحص السلامة.
 *  - كل سؤال مجهول يحمل `hash` على (id, sectionId, text, createdAt) فقط؛ لا يدخل فيه أي معرّف لكاتبه.
 * الحقول المتغيرة عمداً (حالة السؤال، وقت قراءة المدرس) لا تدخل في الختم.
 */

import { createHash } from "node:crypto";

import type { AnonQuestion, EduMasterDatabase, TeacherMessage } from "@/types/edumaster";

function sha(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function messageDigest(message: TeacherMessage, prevHash: string | null): string {
  return sha([prevHash, message.id, message.sectionId, message.courseId, message.direction, message.kind, message.teacherId, message.studentIds, message.senderUserId, message.senderName, message.title, message.body, message.parentId, message.createdAt]);
}

export function anonDigest(question: Pick<AnonQuestion, "id" | "sectionId" | "text" | "createdAt">): string {
  return sha([question.id, question.sectionId, question.text, question.createdAt]);
}

/** الإلحاق الوحيد المسموح به للرسائل: يختم الرسالة ويربطها بآخر تجزئة في السجل. */
export function appendMessage(draft: Pick<EduMasterDatabase, "messages">, message: TeacherMessage): TeacherMessage {
  let prev: string | null = null;
  for (let index = draft.messages.length - 1; index >= 0; index -= 1) {
    const hash = draft.messages[index]!.hash;
    if (hash) {
      prev = hash;
      break;
    }
  }
  message.prevHash = prev;
  message.hash = messageDigest(message, prev);
  draft.messages.push(message);
  return message;
}

export function appendAnon(draft: Pick<EduMasterDatabase, "anonQuestions">, question: AnonQuestion): AnonQuestion {
  question.hash = anonDigest(question);
  draft.anonQuestions.push(question);
  return question;
}

/** يفحص السلسلة: كل رسالة مختومة تطابق تجزئتها ومرتبطة بسابقتها. يعيد وصف أول كسر لكل رسالة. */
export function verifySeals(db: Pick<EduMasterDatabase, "messages" | "anonQuestions">): Array<{ collection: "messages" | "anonQuestions"; id: string; message: string }> {
  const problems: Array<{ collection: "messages" | "anonQuestions"; id: string; message: string }> = [];
  let prev: string | null = null;
  for (const message of db.messages) {
    if (!message.hash) continue; // سجلات قديمة قبل الختم
    if ((message.prevHash ?? null) !== prev) problems.push({ collection: "messages", id: message.id, message: "انقطعت سلسلة الرسائل (حذف أو إعادة ترتيب)" });
    else if (messageDigest(message, message.prevHash ?? null) !== message.hash) problems.push({ collection: "messages", id: message.id, message: "تغيّر محتوى رسالة مختومة" });
    prev = message.hash;
  }
  for (const question of db.anonQuestions) {
    if (question.hash && anonDigest(question) !== question.hash) problems.push({ collection: "anonQuestions", id: question.id, message: "تغيّر نص سؤال مختوم" });
  }
  return problems;
}
