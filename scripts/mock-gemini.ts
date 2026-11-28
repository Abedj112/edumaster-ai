/**
 * خادم Gemini تجريبي محلي لاختبار المحرك دون مفتاح حقيقي ودون شبكة.
 *
 * يحاكي:
 *   POST /v1beta/models/{model}:generateContent       (systemInstruction + generationConfig + responseSchema)
 *   POST /openai/v1/chat/completions                  (Groq المتوافق مع OpenAI، ببث SSE؛ GROQ_BASE_URL=<url>/openai)
 *   POST /v1beta/models/{model}:batchEmbedContents    (تضمينات حتمية 768 بُعداً)
 *   GET  /_debug/log                                   (سجل الطلبات للفحص)
 *
 * التشغيل المنفصل:  npx tsx scripts/mock-gemini.ts 4600
 * ثم:  GEMINI_BASE_URL=http://localhost:4600 GEMINI_API_KEY=AIzaMockKey123456 npm run dev
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export interface MockOptions {
  /** نماذج تُرجع 404 (تحاكي اسماً غير منشور أو متقاعداً). */
  unavailableModels?: readonly string[];
  /** نماذج ترفض responseSchema بخطأ 400. */
  rejectSchemaModels?: readonly string[];
  /** يُفشل طلبات التضمين بخطأ 500. */
  failEmbeddings?: boolean;
  /** تأخير مصطنع بالمللي ثانية. */
  latencyMs?: number;
  /** نماذج ترفض thinkingConfig بخطأ 400 (تحاكي نماذج لا تعمل إلا في وضع التفكير). */
  rejectThinkingModels?: readonly string[];
  /** فاصل زمني بين أجزاء البث (ms) لقياس أول جزء مقابل الاكتمال. الافتراضي 25. */
  streamDelayMs?: number;
  /** يُنهي البث بخطأ بعد هذا العدد من الأجزاء (لاختبار انقطاع منتصف الإجابة). */
  failStreamAfterChunks?: number;
  /** يجعل مسار Groq يردّ بهذه الحالة (مثل 429 أو 401) بدل البث. */
  groqStatus?: number;
  /** فاصل زمني بين أجزاء بث Groq (ms). الافتراضي 8. */
  groqDelayMs?: number;
}

export interface MockLogEntry {
  kind: "generate" | "embed" | "groq";
  model: string;
  status: number;
  role: string;
  temperature: number | null;
  maxOutputTokens: number | null;
  mimeType: string | null;
  hasSystemInstruction: boolean;
  schemaType: string | null;
  schemaHasUppercaseTypes: boolean;
  apiKeyHeader: boolean;
  batchSize: number;
  taskType: string | null;
  /** نص الطلب كما وصل (للتحقق من عدم تسريب بيانات شخصية). */
  prompt?: string;
  /** thinkingConfig.thinkingBudget كما وصل (null إن غاب). */
  thinkingBudget: number | null;
  /** هل كان الطلب بثاً (streamGenerateContent)؟ */
  streaming: boolean;
  /** نص التعليمات (systemInstruction) للتحقق من الدور. */
  system?: string;
}

const DIMS = 768;

function roleOf(system: string): string {
  if (system.includes("المساعد الدراسي")) return "tutor";
  if (system.includes("محلل محتوى")) return "extractor";
  if (system.includes("واضع أسئلة")) return "questioner";
  if (system.includes("مقيّم دلالي")) return "evaluator";
  if (system.includes("«مرشد»")) return "nour";
  if (system.includes("مصمّم مسار علاجي")) return "remedial";
  if (system.includes("مستشار تدريس جامعي")) return "planner";
  if (system.includes("مشخّص فجوات")) return "diagnostician";
  if (system.includes("تلميح")) return "hinter";
  if (system.includes("تلخيص")) return "summarizer";
  return "ping";
}

function hashToken(token: string): number {
  let hash = 2166136261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % DIMS;
}

/** تضمين حتمي: حقيبة كلمات مجزّأة (كلمات مشتركة ⇒ تشابه أعلى) ثم تطبيع وحدة. */
function embed(text: string): number[] {
  const vector = new Array<number>(DIMS).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[ً-ْ]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2)
    .map((token) => (token.startsWith("ال") && token.length > 4 ? token.slice(2) : token));
  for (const token of tokens) {
    const index = hashToken(token);
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const norm = Math.sqrt(vector.reduce((total, value) => total + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

function hasUppercaseTypes(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null) return false;
  const record = schema as Record<string, unknown>;
  const type = record.type;
  if (typeof type !== "string" || type !== type.toUpperCase()) return false;
  const properties = record.properties;
  if (typeof properties === "object" && properties !== null) {
    return Object.values(properties).every((child) => hasUppercaseTypes(child));
  }
  if (record.items) return hasUppercaseTypes(record.items);
  return true;
}

/** إجابة نصية حرة للمساعد الدراسي: كلمات كافية للبث على عدة أجزاء، وتحوي مقتطفاً من الطلب للتحقق من السياق. */
function tutorText(prompt: string): string {
  const page = /الصفحة (\d+)/.exec(prompt)?.[1] ?? "؟";
  const sample = (/=== الصفحة الحالية[^=]*===\n([^\n]{0,80})/.exec(prompt)?.[1] ?? "").trim();
  return `إجابة المساعد الدراسي التجريبية عن الصفحة ${page}. - النقطة الأولى هي ${sample}. - النقطة الثانية تتعلق بالمفهوم الرئيسي. - النقطة الثالثة تلخّص الفكرة بإيجاز.`;
}

/** رد مرشد المتدفق (نص حر لا JSON): يحوي سؤالاً واحداً ينتهي بـ«؟». */
function nourText(prompt: string): string {
  const understood = /ما فهمه مرشد من الطالب حتى الآن: ([^\n]{0,60})/.exec(prompt)?.[1] ?? "";
  return `يا معلّمي، فهمتُ منك ${understood.split("،")[0] ?? ""} لكنني ما زلت محتاراً. هل توضّح لي الفكرة الناقصة بمثال صغير؟`;
}

function answerFor(role: string, prompt: string): unknown {
  switch (role) {
    case "extractor":
      return {
        concepts: [
          {
            title: "تمثيل الرسم البياني",
            page: 82,
            bloomLevel: "analyze",
            difficulty: "medium",
            cloCodes: ["CLO1"],
            prerequisiteTitles: ["الطابور"],
            studentQuestion: "كيف نخزن الرسم في الذاكرة؟",
            simpleExplanation: "نخزن العقد والحواف بمصفوفة أو قائمة جوار.",
            example: "مثال: خريطة مدن.",
            keyPoints: [
              { label: "مصفوفة الجوار", text: "مصفوفة الجوار تخزن مصفوفة ثنائية الأبعاد بحجم n × n وتتيح التحقق بزمن O(1).", keywords: ["مصفوفة", "الجوار"], page: 82, probe: "كم تستهلك من الذاكرة؟" },
            ],
            checkQuestion: { prompt: "أيهما أوفر؟", options: ["مصفوفة الجوار", "قائمة الجوار", "كلاهما", "لا شيء"], answerIndex: 1 },
          },
        ],
      };
    case "questioner": {
      const ids = [...prompt.matchAll(/\[([^\]]+)\] \(ص/g)].map((match) => match[1]);
      return {
        questions: [
          { kind: "conceptual", text: "اشرح طريقتي تمثيل الرسم البياني وأيهما أوفر للرسوم المتفرقة؟", modelAnswer: "مصفوفة وقائمة.", keyPointIds: ids.slice(0, 2), bloomLevel: "understand", difficulty: "medium" },
        ],
      };
    }
    case "evaluator": {
      const ids = [...prompt.matchAll(/- \[([^\]]+)\] /g)].map((match) => match[1]);
      return {
        points: ids.map((id, index) => ({ keyPointId: id, status: index === 0 ? "matched" : "missing", evidence: index === 0 ? "كلام الطالب" : "" })),
        rubric: { accuracy: 70, prerequisiteLinking: 20, application: 80, causal: 40 },
        hasExample: true,
        hasReasoning: false,
        comprehension: 55,
        feedback: "جيد لكن ينقص الباقي.",
        nextProbe: "ماذا عن الباقي؟",
      };
    }
    case "nour":
      return { reply: "يا معلّمي، ما زلت محتاراً: هل توضّح لي الفكرة الناقصة بمثال صغير؟ (ص. من المحاضرة)" };
    case "remedial": {
      const ids = [...prompt.matchAll(/- id=(\S+) \|/g)].map((match) => match[1]);
      return {
        steps: ids.map((id) => ({ id, body: "نص علاجي مصاغ بالنموذج من المحاضرة.", analogy: null, bullets: ["نقطة أولى", "نقطة ثانية"], rows: [], hints: ["تلميح أول"], solution: null })),
      };
    }
    case "planner": {
      const indexes = [...prompt.matchAll(/^#(\d+) /gm)].map((match) => Number(match[1]));
      return {
        plans: indexes.map((index) => ({ index, title: `خطة مصاغة بالنموذج ${index}`, summary: "ملخص عملي مصاغ بالنموذج اعتماداً على الأرقام المرسلة.", actions: [{ kind: "reteach", title: "أعد الشرح بمثال جديد", detail: "خصّص عشر دقائق في بداية المحاضرة القادمة." }, { kind: "practice", title: "كلّف الطلبة بتدريب قصير", detail: "تدريب علاجي يُنجز قبل المحاضرة التالية." }] })),
      };
    }
    case "diagnostician":
      return { reason: "السبب مستند إلى إجابة الطالب والصفحات." };
    default:
      return { ok: true };
  }
}

export interface MockGemini {
  url: string;
  port: number;
  log: MockLogEntry[];
  options: MockOptions;
  close: () => Promise<void>;
}

export async function startMockGemini(port = 0, options: MockOptions = {}): Promise<MockGemini> {
  const log: MockLogEntry[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    request.on("end", () => {
      const respond = (status: number, body: unknown): void => {
        response.statusCode = status;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(body));
      };
      const finish = (): void => {
        const url = request.url ?? "";
        if (request.method === "GET" && url === "/_debug/log") return respond(200, log);
        if (request.method === "POST" && url === "/openai/v1/chat/completions") {
          let groqBody: { model?: string; stream?: boolean; max_tokens?: number; temperature?: number; messages?: Array<{ role: string; content: string }> };
          try {
            groqBody = JSON.parse(raw) as typeof groqBody;
          } catch {
            return respond(400, { error: { message: "Invalid JSON" } });
          }
          const system = groqBody.messages?.find((message) => message.role === "system")?.content ?? "";
          const prompt = groqBody.messages?.find((message) => message.role === "user")?.content ?? "";
          const role = roleOf(system);
          const authorized = typeof request.headers.authorization === "string" && request.headers.authorization.startsWith("Bearer ") && request.headers.authorization.length > 12;
          const status = !authorized ? 401 : (options.groqStatus ?? 200);
          log.push({
            kind: "groq", model: groqBody.model ?? "", status, role, temperature: typeof groqBody.temperature === "number" ? groqBody.temperature : null,
            maxOutputTokens: typeof groqBody.max_tokens === "number" ? groqBody.max_tokens : null, mimeType: null, hasSystemInstruction: system.length > 0,
            schemaType: null, schemaHasUppercaseTypes: false, apiKeyHeader: authorized, batchSize: 0, taskType: null, thinkingBudget: null,
            streaming: groqBody.stream === true, prompt, system,
          });
          if (status !== 200) return respond(status, { error: { message: status === 429 ? "Rate limit reached" : "Invalid API Key", type: "error" } });
          const full = role === "tutor" ? tutorText(prompt) : role === "nour" ? nourText(prompt) : "رد تجريبي من Groq؟";
          const words = full.split(/(?<=\s)/u);
          const parts: string[] = [];
          for (let at = 0; at < words.length; at += 2) parts.push(words.slice(at, at + 2).join(""));
          response.statusCode = 200;
          response.setHeader("content-type", "text/event-stream");
          response.setHeader("cache-control", "no-cache");
          const delay = options.groqDelayMs ?? 8;
          let sent = 0;
          const pump = (): void => {
            const part = parts[sent];
            if (part === undefined) {
              response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
              response.write("data: [DONE]\n\n");
              response.end();
              return;
            }
            sent += 1;
            response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part }, finish_reason: null }] })}\n\n`);
            setTimeout(pump, delay);
          };
          pump();
          return undefined;
        }
        const match = /^\/v1beta\/models\/([^:]+):(generateContent|streamGenerateContent|batchEmbedContents)(?:\?.*)?$/.exec(url);
        if (request.method !== "POST" || !match) return respond(404, { error: { code: 404, message: "not found" } });
        const model = decodeURIComponent(match[1] ?? "");
        const action = match[2];
        const apiKeyHeader = typeof request.headers["x-goog-api-key"] === "string" && request.headers["x-goog-api-key"].length > 5;
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return respond(400, { error: { code: 400, message: "Invalid JSON payload received." } });
        }

        if (action === "batchEmbedContents") {
          const requests = Array.isArray(body.requests) ? (body.requests as Array<Record<string, unknown>>) : [];
          const status = options.failEmbeddings ? 500 : 200;
          log.push({
            kind: "embed", model, status, role: "embed", temperature: null, maxOutputTokens: null, mimeType: null,
            hasSystemInstruction: false, schemaType: null, schemaHasUppercaseTypes: false, apiKeyHeader,
            batchSize: requests.length, taskType: typeof requests[0]?.taskType === "string" ? (requests[0]?.taskType as string) : null,
            thinkingBudget: null, streaming: false,
          });
          if (options.failEmbeddings) return respond(500, { error: { code: 500, message: "embedding backend down" } });
          const embeddings = requests.map((item) => {
            const content = item.content as { parts?: Array<{ text?: string }> } | undefined;
            return { values: embed(content?.parts?.[0]?.text ?? "") };
          });
          return respond(200, { embeddings });
        }

        const system = ((body.systemInstruction as { parts?: Array<{ text?: string }> } | undefined)?.parts?.[0]?.text) ?? "";
        const contents = body.contents as Array<{ parts?: Array<{ text?: string }> }> | undefined;
        const prompt = contents?.[0]?.parts?.[0]?.text ?? "";
        const config = (body.generationConfig as Record<string, unknown> | undefined) ?? {};
        const schema = config.responseSchema;
        const role = roleOf(system);
        const entry: MockLogEntry = {
          kind: "generate", model, status: 200, role,
          temperature: typeof config.temperature === "number" ? config.temperature : null,
          maxOutputTokens: typeof config.maxOutputTokens === "number" ? config.maxOutputTokens : null,
          mimeType: typeof config.responseMimeType === "string" ? config.responseMimeType : null,
          hasSystemInstruction: system.length > 0,
          schemaType: typeof (schema as { type?: unknown } | undefined)?.type === "string" ? ((schema as { type: string }).type) : null,
          schemaHasUppercaseTypes: hasUppercaseTypes(schema),
          apiKeyHeader, batchSize: 0, taskType: null,
          thinkingBudget: typeof (config.thinkingConfig as { thinkingBudget?: unknown } | undefined)?.thinkingBudget === "number" ? ((config.thinkingConfig as { thinkingBudget: number }).thinkingBudget) : null,
          streaming: action === "streamGenerateContent",
          system,
        };
        if ((options.unavailableModels ?? []).includes(model)) {
          entry.status = 404;
          log.push(entry);
          return respond(404, { error: { code: 404, message: `models/${model} is not found for API version v1beta, or is not supported for generateContent.`, status: "NOT_FOUND" } });
        }
        if (schema !== undefined && (options.rejectSchemaModels ?? []).includes(model)) {
          entry.status = 400;
          log.push(entry);
          return respond(400, { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseSchema" at generation_config', status: "INVALID_ARGUMENT" } });
        }
        if (config.thinkingConfig !== undefined && (options.rejectThinkingModels ?? []).includes(model)) {
          entry.status = 400;
          log.push(entry);
          return respond(400, { error: { code: 400, message: "Budget 0 is invalid. This model only works in thinking mode (thinking_config.thinking_budget).", status: "INVALID_ARGUMENT" } });
        }
        entry.prompt = prompt;
        log.push(entry);
        if (action === "streamGenerateContent") {
          const full = role === "tutor" ? tutorText(prompt) : role === "nour" ? nourText(prompt) : JSON.stringify(answerFor(role, prompt));
          const words = full.split(/(?<=\s)/u);
          const parts: string[] = [];
          for (let at = 0; at < words.length; at += 3) parts.push(words.slice(at, at + 3).join(""));
          response.statusCode = 200;
          response.setHeader("content-type", "text/event-stream");
          response.setHeader("cache-control", "no-cache");
          const delay = options.streamDelayMs ?? 25;
          let sent = 0;
          const pump = (): void => {
            if (options.failStreamAfterChunks !== undefined && sent >= options.failStreamAfterChunks) {
              response.write(`data: ${JSON.stringify({ error: { code: 500, message: "stream interrupted" } })}\r\n\r\n`);
              response.end();
              return;
            }
            const part = parts[sent];
            if (part === undefined) {
              response.end();
              return;
            }
            sent += 1;
            const last = sent >= parts.length;
            response.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: part }] }, ...(last ? { finishReason: "STOP" } : {}) }] })}\r\n\r\n`);
            setTimeout(pump, delay);
          };
          pump();
          return undefined;
        }
        const text = role === "tutor" ? tutorText(prompt) : JSON.stringify(answerFor(role, prompt));
        return respond(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
      };
      if (options.latencyMs && options.latencyMs > 0) setTimeout(finish, options.latencyMs);
      else finish();
    });
  });

  await new Promise<void>((resolve) => server.listen(port, resolve));
  const actual = (server.address() as AddressInfo).port;
  return {
    url: `http://localhost:${actual}`,
    port: actual,
    log,
    options,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const invokedDirectly = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (invokedDirectly) {
  const port = Number(process.argv[2] ?? "4600");
  void startMockGemini(port, { unavailableModels: ["gemini-3.8-flash"] }).then((mock) => {
    console.log(`Mock Gemini يعمل على ${mock.url} (النموذج gemini-3.8-flash يُرجع 404 عمداً لاختبار الرجوع)`);
  });
}
