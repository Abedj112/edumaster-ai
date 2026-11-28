/**
 * Groq كمسار فائق السرعة للمحادثات التفاعلية القصيرة (جلسة المفاهيم والمساعد الدراسي) عبر واجهة OpenAI المتوافقة ببث SSE.
 *
 * - يُفعَّل بوجود GROQ_API_KEY في الخادم فقط (لا يُقبل مفتاح Groq من الواجهة). النموذج: GROQ_MODEL
 *   (الافتراضي llama-3.3-70b-versatile؛ للحد الأقصى من السرعة اضبط llama-3.1-8b-instant). GROQ_BASE_URL للاختبارات.
 * - أي فشل قبل أول جزء (مفتاح مرفوض، 429، مهلة اتصال، انقطاع) يُفتح له قاطع دائرة قصير (30 ثانية) فتذهب الطلبات التالية
 *   إلى Gemini فوراً بلا أي انتظار؛ ويتولى المستدعي الرجوع الفوري لـ Gemini لنفس الطلب.
 * - بعد وصول أول جزء لا يُعاد الطلب أبداً (لا تكرار نص على الطالب)؛ يُرمى الخطأ كما هو.
 * - المفتاح لا يُسجَّل ولا يظهر في رسائل الأخطاء.
 */

export const GROQ_DEFAULT_MODEL = "llama-3.3-70b-versatile";
export const GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai";

/** مهلة الخمول لأول جزء ولما بعده: Groq أسرع من 0.5 ثانية عادةً، فالتأخر الطويل يعني عطلاً يستحق الرجوع إلى Gemini. */
export const GROQ_FIRST_CHUNK_MS = 6_000;
export const GROQ_IDLE_MS = 15_000;
const BREAKER_MS = 30_000;

export class GroqError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "GroqError";
  }
}

export interface GroqChatRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature: number;
  signal?: AbortSignal;
}

export type GroqPart = { type: "delta"; text: string } | { type: "end"; finishReason: string | null };

export function groqApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.GROQ_API_KEY?.trim() ?? "";
}

export function groqModel(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.GROQ_MODEL?.trim();
  return value && /^[A-Za-z0-9_\-.:/]{1,80}$/.test(value) ? value : GROQ_DEFAULT_MODEL;
}

export function groqBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.GROQ_BASE_URL?.trim() || GROQ_DEFAULT_BASE_URL).replace(/\/+$/, "");
}

let breakerUntil = 0;

/** هل المسار متاح الآن؟ (المفتاح موجود ولا يوجد قاطع دائرة مفتوح). */
export function groqEnabled(env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): boolean {
  return groqApiKey(env) !== "" && breakerUntil <= now;
}

export function tripGroqBreaker(now: number = Date.now()): void {
  breakerUntil = now + BREAKER_MS;
}

export function resetGroqBreaker(): void {
  breakerUntil = 0;
}

function scrub(text: string, key: string): string {
  const safe = key ? text.split(key).join("***") : text;
  return safe.replace(/\s+/g, " ").slice(0, 200);
}

interface GroqChunk {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
  error?: { message?: string; code?: number | string };
}

/** يفكّ كتلة SSE واحدة (سطور data:) إلى جزء نصي أو نهاية؛ [DONE] ⇒ null. */
export function parseGroqBlock(block: string): { text: string; finishReason: string | null } | null {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data || data === "[DONE]") return null;
  let payload: GroqChunk;
  try {
    payload = JSON.parse(data) as GroqChunk;
  } catch {
    return null;
  }
  if (payload.error) throw new GroqError(`رفض Groq الطلب أثناء البث: ${payload.error.message ?? "خطأ غير معروف"}`);
  const choice = payload.choices?.[0];
  return { text: choice?.delta?.content ?? "", finishReason: choice?.finish_reason ?? null };
}

/** يبثّ ردّ Groq: أجزاء نصية فور وصولها ثم حدث نهاية. أي خطأ يُرمى كـ GroqError (والقاطع يُفتح قبل أول جزء). */
export async function* streamGroq(request: GroqChatRequest, env: NodeJS.ProcessEnv = process.env): AsyncGenerator<GroqPart> {
  const key = groqApiKey(env);
  if (!key) throw new GroqError("GROQ_API_KEY غير مضبوط");
  const controller = new AbortController();
  let timedOut = false;
  let received = false;
  const arm = (ms: number): ReturnType<typeof setTimeout> =>
    setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ms);
  let timer = arm(GROQ_FIRST_CHUNK_MS);
  const onAbort = (): void => controller.abort();
  request.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(`${groqBaseUrl(env)}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: groqModel(env),
        stream: true,
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const raw = await response.text();
      throw new GroqError(`رفض Groq الطلب (${response.status}): ${scrub(raw, key)}`, response.status);
    }
    if (!response.body) throw new GroqError("استجابة Groq بلا جسم قابل للبث");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finishReason: string | null = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = arm(GROQ_IDLE_MS);
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let at = buffer.indexOf("\n\n");
      while (at >= 0) {
        const part = parseGroqBlock(buffer.slice(0, at));
        buffer = buffer.slice(at + 2);
        if (part) {
          if (part.finishReason) finishReason = part.finishReason;
          if (part.text) {
            received = true;
            yield { type: "delta", text: part.text };
          }
        }
        at = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const tail = parseGroqBlock(buffer);
      if (tail) {
        if (tail.finishReason) finishReason = tail.finishReason;
        if (tail.text) {
          received = true;
          yield { type: "delta", text: tail.text };
        }
      }
    }
    if (!received) throw new GroqError("استجابة Groq فارغة");
    yield { type: "end", finishReason };
  } catch (error) {
    if (!received && request.signal?.aborted !== true) tripGroqBreaker();
    if (error instanceof GroqError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      if (timedOut) throw new GroqError("انتهت مهلة الاتصال بـ Groq");
      throw error;
    }
    throw new GroqError(`تعذّر الاتصال بـ Groq: ${scrub(error instanceof Error ? error.message : String(error), key)}`);
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", onAbort);
    controller.abort();
  }
}
