/**
 * تتبّع كتابات جلسات «مرشد» غير الحاجبة: بعد أن يُبَثّ رد مرشد ويُرسل حدث done يُحفَظ الدور في القاعدة في الخلفية (after()).
 * أي طلب لاحق على الجلسة نفسها (إجابة، تلميح، إنهاء، قراءة) ينتظر أولاً انتهاء الكتابة المعلّقة إن وُجدت،
 * فلا يقرأ لقطة قديمة تفتقد الدور السابق. الانتظار فوري (لا شيء معلّق) في الحالة المعتادة.
 */

const pending = new Map<string, Promise<void>>();

/** أقصى انتظار لكتابة معلّقة قبل المتابعة (ثوانٍ قليلة تكفي لكتابة Postgres). */
const MAX_WAIT_MS = 15_000;

/** يسجّل كتابة جارية لجلسة؛ تُزال تلقائياً عند انتهائها (نجاحاً أو فشلاً). */
export function trackSessionWrite(sessionId: string, write: Promise<unknown>): void {
  const tracked = write.then(
    () => undefined,
    () => undefined,
  );
  pending.set(sessionId, tracked);
  void tracked.then(() => {
    if (pending.get(sessionId) === tracked) pending.delete(sessionId);
  });
}

/**
 * ينتظر الكتابة المعلّقة للجلسة المحددة، أو كل الكتابات المعلّقة إن لم يُعطَ معرّف نصّي (قراءة بالمفهوم لا تعرف معرّف الجلسة).
 * يعيد true إن وُجدت كتابة معلّقة (فلقطة القاعدة المقروءة قبلها قديمة ويجب إعادة قراءتها).
 */
export async function awaitSessionWrite(sessionId?: unknown): Promise<boolean> {
  const writes = typeof sessionId === "string" ? [pending.get(sessionId)].filter((write): write is Promise<void> => write !== undefined) : [...pending.values()];
  if (writes.length === 0) return false;
  await Promise.race([Promise.all(writes), new Promise<void>((resolve) => setTimeout(resolve, MAX_WAIT_MS))]);
  return true;
}

/** عدد الكتابات المعلّقة الآن (للاختبارات والتشخيص). */
export function pendingSessionWrites(): number {
  return pending.size;
}
