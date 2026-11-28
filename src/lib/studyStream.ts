/**
 * عميل بث المساعد الدراسي (جهة المتصفح): يقرأ استجابة text/event-stream من POST /api/ai/study
 * عبر ReadableStream (EventSource لا يدعم POST). كل حدث يصل إلى المعالج فور اكتمال إطاره.
 * أخطاء HTTP قبل بدء البث (401/403/404/423/429…) تُرمى كاستثناء برسالة عربية جاهزة.
 */

export type StudyKindClient = "explain" | "summarize" | "questions" | "ask";

export interface StudyMeta {
  source: "ai" | "local" | "cache";
  model: string | null;
  provider: string | null;
  cached: boolean;
  pages: number[];
  chars: number;
  truncated: boolean;
  warnings: string[];
}

export interface StudyDone {
  chars: number;
  ms: number;
  cached: boolean;
  finishReason: string | null;
}

export interface StudyHistoryItem {
  role: "user" | "assistant";
  text: string;
}

export interface StudyRequest {
  lectureId: string;
  page: number;
  kind: StudyKindClient;
  question?: string;
  /** آخر رسائل المحادثة (حتى 6) لـ«اسأل» فقط؛ يقصّها الخادم أيضاً. */
  history?: StudyHistoryItem[];
}

/** عدد آخر الرسائل المرسلة كسجل (يطابق حد الخادم). */
export const STUDY_HISTORY_MAX = 6;

/** يبني سجل آخر رسائل المحادثة (سؤال/جواب) من الرسائل المكتملة فقط، بنصوص مقصوصة. */
export function buildStudyHistory(
  messages: ReadonlyArray<{ question: string | null; kindLabel: string; text: string; status: string }>,
): StudyHistoryItem[] {
  const items: StudyHistoryItem[] = [];
  for (const message of messages) {
    if (message.status !== "done" || message.text.trim().length === 0) continue;
    items.push({ role: "user", text: (message.question ?? message.kindLabel).slice(0, 400) });
    items.push({ role: "assistant", text: message.text.slice(0, 400) });
  }
  return items.slice(-STUDY_HISTORY_MAX);
}

export interface StudyHandlers {
  onMeta: (meta: StudyMeta) => void;
  onDelta: (text: string) => void;
  onDone: (done: StudyDone) => void;
  /** خطأ بعد بدء البث (انقطاع منتصف الإجابة). */
  onError: (message: string) => void;
}

/** يفكّ كتلة SSE واحدة إلى (اسم الحدث، بيانات JSON). */
export function parseSseBlock(block: string): { event: string; data: unknown } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (dataLines.length === 0) return null;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) };
  } catch {
    return null;
  }
}

async function errorMessageOf(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string };
    if (payload.error) return payload.error;
  } catch {
    /* ليس JSON */
  }
  return `تعذّر الاتصال بالمساعد الدراسي (${response.status})`;
}

export async function streamStudy(
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>,
  request: StudyRequest,
  handlers: StudyHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch("/api/ai/study", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(request),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error(await errorMessageOf(response));
  if (!response.body) throw new Error("المتصفح لا يدعم قراءة البث");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;

  const dispatch = (block: string): void => {
    const parsed = parseSseBlock(block);
    if (!parsed) return;
    const data = parsed.data as Record<string, unknown>;
    if (parsed.event === "meta") handlers.onMeta(data as unknown as StudyMeta);
    else if (parsed.event === "delta" && typeof data.text === "string") handlers.onDelta(data.text);
    else if (parsed.event === "done") {
      finished = true;
      handlers.onDone(data as unknown as StudyDone);
    } else if (parsed.event === "error") {
      finished = true;
      handlers.onError(typeof data.message === "string" ? data.message : "انقطعت الإجابة");
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let at = buffer.indexOf("\n\n");
    while (at >= 0) {
      dispatch(buffer.slice(0, at));
      buffer = buffer.slice(at + 2);
      at = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) dispatch(buffer);
  if (!finished) handlers.onError("انقطع البث قبل اكتمال الإجابة");
}
