/**
 * عميل بثّ دور «مرشد» (جهة المتصفح): يقرأ text/event-stream من POST /api/student/session/stream عبر ReadableStream.
 * الأحداث: meta (وضع البث)، delta (أجزاء الرد)، done (التقييم + العرض المحفوظ)، error (بعد بدء البث).
 * أخطاء HTTP قبل البث (401/403/409/413/429…) تُرمى كـ NourStreamError برسالة عربية جاهزة (+ details إن وُجدت).
 */

import type { NourDonePayload } from "@/lib/nourStream";
import { parseSseBlock } from "@/lib/studyStream";

export interface NourStreamMeta {
  mode: "stream" | "wait";
  engine: "ai" | "offline";
  provider: string | null;
  model: string | null;
}

export interface NourStreamRequest {
  studentId: string;
  sessionId: string;
  text: string;
}

export interface NourStreamHandlers {
  onMeta: (meta: NourStreamMeta) => void;
  onDelta: (text: string) => void;
  onDone: (payload: NourDonePayload) => void;
  /** خطأ بعد بدء البث (انقطاع، أو فشل تطبيق الدور). */
  onError: (message: string, status: number) => void;
}

export class NourStreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "NourStreamError";
  }
}

async function httpError(response: Response): Promise<NourStreamError> {
  try {
    const payload = (await response.json()) as { error?: string; details?: unknown };
    if (payload.error) return new NourStreamError(payload.error, response.status, payload.details);
  } catch {
    /* ليس JSON */
  }
  return new NourStreamError(`تعذّر الاتصال بمرشد (${response.status})`, response.status);
}

export async function streamNourTurn(
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>,
  request: NourStreamRequest,
  handlers: NourStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch("/api/student/session/stream", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify({ action: "answer", ...request }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await httpError(response);
  if (!response.body) throw new NourStreamError("المتصفح لا يدعم قراءة البث", 0);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;

  const dispatch = (block: string): void => {
    const parsed = parseSseBlock(block);
    if (!parsed) return;
    const data = parsed.data as Record<string, unknown>;
    if (parsed.event === "meta") handlers.onMeta(data as unknown as NourStreamMeta);
    else if (parsed.event === "delta" && typeof data.text === "string") handlers.onDelta(data.text);
    else if (parsed.event === "done") {
      finished = true;
      handlers.onDone(data as unknown as NourDonePayload);
    } else if (parsed.event === "error") {
      finished = true;
      handlers.onError(typeof data.message === "string" ? data.message : "انقطع رد مرشد", typeof data.status === "number" ? data.status : 500);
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
  if (!finished) handlers.onError("انقطع البث قبل اكتمال الرد", 0);
}
