/**
 * محرك الاسترجاع الهجين الواعي بالصفحات (Page-Grounded Hybrid RAG).
 *
 * - النطاق: لا يُسترجَع إلا من مقاطع صفحات اعتمدها المدرس (approvedPageRange) — لا استثناء.
 * - الفهرسة: تقطيع المقاطع إلى مقاطع فرعية متداخلة (≈320 حرفاً، جملة واحدة تداخل) بأرقام الصفحة والفقرة،
 *   مع تطبيع عربي للفهرسة فقط؛ النص الأصلي هو ما يُعرض ويُقتبس.
 * - الاسترجاع:
 *     • BM25 عربي (جذوع + تطبيع) مع توسيع الاستعلام بعناوين المتطلبات السابقة للمفهوم.
 *     • كثيف: تضمينات gemini-embedding-001 (REST batchEmbedContents) بكاش داخل الذاكرة.
 *     • دمج: 0.4×معجمي + 0.6×كثيف. وعند غياب المفتاح/فشل الشبكة: BM25 + التوسيع فقط (Local Semantic RAG).
 * - الاستشهادات (Citations) تُستخرج دائماً من النص المسترجَع على الخادم، ولا تُؤخذ من مخرجات النموذج أبداً.
 */

import { logServerError, publicAiMessage } from "@/lib/errorSafety";
import {
  AiError,
  resolveAiConfig,
  resolveGeminiCredentials,
  type AiOverride,
  type GeminiCredentials,
} from "@/lib/aiEngine";
import { effectiveGeminiModel, prettyModelName } from "@/lib/aiModels";
import { conceptInScope } from "@/lib/aiScope";
import { clamp, roundTo } from "@/lib/random";
import { isPageApproved } from "@/lib/scope";
import { contentStems, splitSentences, truncate } from "@/lib/text";
import type { Citation, Concept, EduMasterDatabase, ID, PageChunk, RagMeta } from "@/types/edumaster";

/* ════════════════════ التقطيع الفرعي ════════════════════ */

const SUB_TARGET_CHARS = 320;
const SUB_MAX_CHARS = 520;

export interface SubChunk {
  id: string;
  chunkId: ID;
  courseId: ID;
  lectureId: ID;
  page: number;
  /** رقم الفقرة داخل الصفحة (يبدأ من 1). */
  paragraph: number;
  /** النص الأصلي (للعرض والاقتباس). */
  text: string;
  conceptIds: ID[];
  /** جذوع الفهرسة بعد التطبيع العربي. */
  stems: string[];
  tf: ReadonlyMap<string, number>;
}

interface CachedChunk {
  /** عدد الفقرات في المقطع الأم. */
  blocks: number;
  parts: Array<{ localParagraph: number; text: string; stems: string[]; tf: Map<string, number> }>;
}

const MAX_CHUNK_CACHE = 4000;
const chunkCache = new Map<string, CachedChunk>();

/** تجزئة 53 بتاً سريعة (cyrb53) لمفاتيح الكاش. */
export function hashText(input: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function termFrequency(stems: readonly string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const term of stems) tf.set(term, (tf.get(term) ?? 0) + 1);
  return tf;
}

/** نوافذ متداخلة داخل فقرة واحدة: تنتهي النافذة عند ~320 حرفاً وتُعيد الجملة الأخيرة في التالية. */
function windowsOf(block: string): string[] {
  const clean = block.replace(/\s+/g, " ").trim();
  if (clean.length <= SUB_MAX_CHARS) return clean ? [clean] : [];
  const sentences = splitSentences(clean, 1);
  if (sentences.length <= 1) {
    const out: string[] = [];
    for (let start = 0; start < clean.length; start += SUB_TARGET_CHARS - 60) out.push(clean.slice(start, start + SUB_TARGET_CHARS + 60));
    return out;
  }
  const windows: string[] = [];
  let current: string[] = [];
  let size = 0;
  for (const sentence of sentences) {
    if (current.length > 0 && size + sentence.length > SUB_TARGET_CHARS) {
      windows.push(current.join(" "));
      const overlap = current[current.length - 1] ?? "";
      current = overlap && overlap.length < SUB_TARGET_CHARS ? [overlap] : [];
      size = current.reduce((total, item) => total + item.length, 0);
    }
    current.push(sentence);
    size += sentence.length;
  }
  if (current.length > 0) {
    const last = current.join(" ");
    if (windows.length === 0 || windows[windows.length - 1] !== last) windows.push(last);
  }
  return windows;
}

function cacheChunk(chunk: PageChunk): CachedChunk {
  const key = `${chunk.id}:${chunk.text.length}:${hashText(chunk.text)}`;
  const cached = chunkCache.get(key);
  if (cached) return cached;

  const blocks = chunk.text
    .split(/\n+/)
    .map((block) => block.trim())
    .filter(Boolean);
  const parts: CachedChunk["parts"] = [];
  blocks.forEach((block, blockIndex) => {
    for (const text of windowsOf(block)) {
      const stems = contentStems(text);
      parts.push({ localParagraph: blockIndex, text, stems, tf: termFrequency(stems) });
    }
  });
  const entry: CachedChunk = { blocks: Math.max(1, blocks.length), parts };
  if (chunkCache.size >= MAX_CHUNK_CACHE) {
    const oldest = chunkCache.keys().next().value;
    if (oldest !== undefined) chunkCache.delete(oldest);
  }
  chunkCache.set(key, entry);
  return entry;
}

/** يبني المقاطع الفرعية لمجموعة مقاطع (مرتّبة بالصفحة ثم الترتيب) مع أرقام الفقرات داخل الصفحة. */
export function buildSubChunks(chunks: readonly PageChunk[]): SubChunk[] {
  const sorted = [...chunks].sort((a, b) => a.page - b.page || a.order - b.order);
  const paragraphBase = new Map<number, number>();
  const out: SubChunk[] = [];
  for (const chunk of sorted) {
    const entry = cacheChunk(chunk);
    const base = paragraphBase.get(chunk.page) ?? 0;
    paragraphBase.set(chunk.page, base + entry.blocks);
    entry.parts.forEach((part, index) => {
      out.push({
        id: `${chunk.id}#${index + 1}`,
        chunkId: chunk.id,
        courseId: chunk.courseId,
        lectureId: chunk.lectureId,
        page: chunk.page,
        paragraph: base + part.localParagraph + 1,
        text: part.text,
        conceptIds: chunk.conceptIds,
        stems: part.stems,
        tf: part.tf,
      });
    });
  }
  return out;
}

/* ════════════════════ النطاق ════════════════════ */

export interface RagParams {
  query: string;
  /** عبارات توسيع تُوزن بنصف وزن الاستعلام (عناوين المتطلبات، أسماء النقاط). */
  expansion?: readonly string[];
  conceptId?: ID | null;
  lectureId?: ID | null;
  courseId?: ID | null;
  topK?: number;
  minRelevance?: number;
}

export interface ScopeResolution {
  ok: boolean;
  reason: "ok" | "no_target" | "concept_not_found" | "out_of_scope" | "lecture_not_found";
  courseId: ID | null;
  chunks: PageChunk[];
  concept: Concept | null;
  /** عناوين المفاهيم السابقة داخل النطاق (لتوسيع الاستعلام). */
  prerequisiteTitles: string[];
}

function approvedChunks(db: EduMasterDatabase, courseId: ID, lectureIds: ReadonlySet<ID> | null): PageChunk[] {
  return db.chunks.filter(
    (chunk) =>
      chunk.courseId === courseId &&
      (lectureIds === null || lectureIds.has(chunk.lectureId)) &&
      isPageApproved(db.lectures, chunk.courseId, chunk.page),
  );
}

/** يحدد مجموعة المقاطع المسموح الاسترجاع منها. الصفحات غير المعتمدة لا تدخل أبداً. */
export function resolveScope(db: EduMasterDatabase, params: Pick<RagParams, "conceptId" | "lectureId" | "courseId">): ScopeResolution {
  const empty = (reason: ScopeResolution["reason"]): ScopeResolution => ({
    ok: false,
    reason,
    courseId: null,
    chunks: [],
    concept: null,
    prerequisiteTitles: [],
  });

  if (params.conceptId) {
    const concept = db.concepts.find((item) => item.id === params.conceptId);
    if (!concept) return empty("concept_not_found");
    if (!conceptInScope(db, concept)) return { ...empty("out_of_scope"), courseId: concept.courseId, concept };
    const prerequisites = concept.prerequisites
      .map((id) => db.concepts.find((item) => item.id === id))
      .filter((item): item is Concept => item !== undefined && conceptInScope(db, item));
    const lectureIds = new Set<ID>([concept.lectureId, ...prerequisites.map((item) => item.lectureId)]);
    return {
      ok: true,
      reason: "ok",
      courseId: concept.courseId,
      chunks: approvedChunks(db, concept.courseId, lectureIds),
      concept,
      prerequisiteTitles: prerequisites.map((item) => item.title),
    };
  }
  if (params.lectureId) {
    const lecture = db.lectures.find((item) => item.id === params.lectureId);
    if (!lecture) return empty("lecture_not_found");
    return {
      ok: true,
      reason: "ok",
      courseId: lecture.courseId,
      chunks: approvedChunks(db, lecture.courseId, new Set([lecture.id])),
      concept: null,
      prerequisiteTitles: [],
    };
  }
  if (params.courseId) {
    return {
      ok: true,
      reason: "ok",
      courseId: params.courseId,
      chunks: approvedChunks(db, params.courseId, null),
      concept: null,
      prerequisiteTitles: [],
    };
  }
  return empty("no_target");
}

/* ════════════════════ BM25 عربي ════════════════════ */

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const EXPANSION_WEIGHT = 0.5;

interface LexicalScore {
  raw: number;
  /** 0..1 مقيّس وموزون بالتغطية. */
  score: number;
}

export function weightedQueryTerms(query: string, expansion: readonly string[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const term of contentStems(query)) weights.set(term, 1);
  for (const phrase of expansion) {
    for (const term of contentStems(phrase)) {
      if (!weights.has(term)) weights.set(term, EXPANSION_WEIGHT);
    }
  }
  return weights;
}

function lexicalScores(docs: readonly SubChunk[], terms: ReadonlyMap<string, number>): LexicalScore[] {
  const count = docs.length;
  if (count === 0 || terms.size === 0) return docs.map(() => ({ raw: 0, score: 0 }));

  const averageLength = docs.reduce((total, doc) => total + doc.stems.length, 0) / count || 1;
  const documentFrequency = new Map<string, number>();
  for (const term of terms.keys()) {
    let df = 0;
    for (const doc of docs) if (doc.tf.has(term)) df += 1;
    documentFrequency.set(term, df);
  }
  const idf = new Map<string, number>();
  let totalIdfWeight = 0;
  for (const [term, weight] of terms) {
    const df = documentFrequency.get(term) ?? 0;
    if (df === 0) continue; // مصطلحات لا وجود لها في المحاضرة لا تُحتسب ضد التغطية
    const value = Math.log(1 + (count - df + 0.5) / (df + 0.5));
    idf.set(term, value);
    totalIdfWeight += value * weight;
  }
  if (totalIdfWeight === 0) return docs.map(() => ({ raw: 0, score: 0 }));
  // لا بد أن يظهر مصطلح واحد على الأقل من الاستعلام الأصلي (لا التوسيع) في المحاضرة؛ وإلا فالاستعلام خارج الموضوع.
  let primaryInCorpus = false;
  for (const [term, weight] of terms) if (weight >= 1 && idf.has(term)) primaryInCorpus = true;
  if (!primaryInCorpus) return docs.map(() => ({ raw: 0, score: 0 }));

  const raws = docs.map((doc) => {
    let raw = 0;
    let presentWeight = 0;
    for (const [term, weight] of terms) {
      const termIdf = idf.get(term);
      if (termIdf === undefined) continue;
      const frequency = doc.tf.get(term) ?? 0;
      if (frequency === 0) continue;
      const lengthNorm = 1 - BM25_B + BM25_B * (doc.stems.length / averageLength);
      raw += weight * termIdf * ((frequency * (BM25_K1 + 1)) / (frequency + BM25_K1 * lengthNorm));
      presentWeight += termIdf * weight;
    }
    return { raw, coverage: presentWeight / totalIdfWeight };
  });
  const maxRaw = Math.max(...raws.map((item) => item.raw), 0);
  return raws.map((item) => {
    const normalized = maxRaw > 0 ? item.raw / maxRaw : 0;
    return { raw: item.raw, score: clamp(item.coverage * (0.55 + 0.45 * normalized) * 1.35, 0, 1) };
  });
}

/* ════════════════════ التضمينات ════════════════════ */

const EMBED_DIMENSIONS = 768;
const EMBED_BATCH = 100;
const EMBED_TIMEOUT_MS = 15_000;
const EMBED_CACHE_LIMIT = 6000;
const BREAKER_MS = 60_000;
const MAX_DENSE_DOCS = 400;

const embeddingCache = new Map<string, Float32Array>();
const breakerUntil = new Map<string, number>();

function breakerKey(auth: GeminiCredentials): string {
  return `${auth.baseUrl}|${auth.apiKey.slice(-6)}|${auth.embeddingModel}`;
}

function normalizeVector(values: readonly number[]): Float32Array {
  const out = new Float32Array(values.length);
  let norm = 0;
  for (const value of values) norm += value * value;
  const length = Math.sqrt(norm) || 1;
  for (let index = 0; index < values.length; index += 1) out[index] = (values[index] ?? 0) / length;
  return out;
}

function dot(a: Float32Array, b: Float32Array): number {
  const length = Math.min(a.length, b.length);
  let total = 0;
  for (let index = 0; index < length; index += 1) total += (a[index] ?? 0) * (b[index] ?? 0);
  return total;
}

function cacheEmbedding(key: string, vector: Float32Array): void {
  if (embeddingCache.size >= EMBED_CACHE_LIMIT) {
    const oldest = embeddingCache.keys().next().value;
    if (oldest !== undefined) embeddingCache.delete(oldest);
  }
  embeddingCache.set(key, vector);
}

interface EmbedResponse {
  embeddings?: Array<{ values?: number[] }>;
}

async function embedBatch(auth: GeminiCredentials, texts: readonly string[], taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY"): Promise<Float32Array[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMBED_TIMEOUT_MS);
  try {
    const response = await fetch(`${auth.baseUrl}/v1beta/models/${encodeURIComponent(auth.embeddingModel)}:batchEmbedContents`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": auth.apiKey },
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: `models/${auth.embeddingModel}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: EMBED_DIMENSIONS,
        })),
      }),
      signal: controller.signal,
    });
    const raw = await response.text();
    if (!response.ok) {
      const safe = raw.split(auth.apiKey).join("***").replace(/\s+/g, " ");
      throw new AiError(`رفض Gemini طلب التضمين (${response.status}): ${truncate(safe, 160)}`, response.status);
    }
    const parsed = JSON.parse(raw) as EmbedResponse;
    const vectors = (parsed.embeddings ?? []).map((item) => normalizeVector(item.values ?? []));
    if (vectors.length !== texts.length || vectors.some((vector) => vector.length === 0)) {
      throw new AiError("استجابة التضمين غير مكتملة");
    }
    return vectors;
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (error instanceof Error && error.name === "AbortError") throw new AiError("انتهت مهلة طلب التضمين");
    throw new AiError(`تعذّر الاتصال بخدمة التضمين: ${error instanceof Error ? truncate(error.message, 120) : "خطأ غير معروف"}`);
  } finally {
    clearTimeout(timer);
  }
}

/** يضمّن النصوص مع كاش بالمحتوى؛ الدفعات ≤100. */
async function embedWithCache(
  auth: GeminiCredentials,
  texts: readonly string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
): Promise<Float32Array[]> {
  const keys = texts.map((text) => `${auth.embeddingModel}|${taskType}|${hashText(text)}`);
  const result: Array<Float32Array | null> = keys.map((key) => embeddingCache.get(key) ?? null);
  const missing: number[] = [];
  result.forEach((vector, index) => {
    if (!vector) missing.push(index);
  });
  for (let start = 0; start < missing.length; start += EMBED_BATCH) {
    const indices = missing.slice(start, start + EMBED_BATCH);
    const vectors = await embedBatch(auth, indices.map((index) => texts[index] ?? ""), taskType);
    indices.forEach((textIndex, position) => {
      const vector = vectors[position];
      const key = keys[textIndex];
      if (vector && key) {
        cacheEmbedding(key, vector);
        result[textIndex] = vector;
      }
    });
  }
  return result.map((vector) => vector ?? new Float32Array(0));
}

export function clearRagCaches(): void {
  chunkCache.clear();
  embeddingCache.clear();
  breakerUntil.clear();
}

export interface EmbeddingPing {
  ok: boolean;
  model: string;
  latencyMs: number | null;
  message: string | null;
}

/** اختبار تضمين فعلي (يتجاوز الكاش ولا يتأثر بقاطع الدارة). */
export async function pingEmbeddings(override?: AiOverride | null): Promise<EmbeddingPing | null> {
  const auth = resolveGeminiCredentials(override);
  if (!auth) return null;
  const started = Date.now();
  try {
    await embedBatch(auth, ["اختبار اتصال التضمين"], "RETRIEVAL_QUERY");
    breakerUntil.delete(breakerKey(auth));
    return { ok: true, model: auth.embeddingModel, latencyMs: Date.now() - started, message: null };
  } catch (error) {
    return { ok: false, model: auth.embeddingModel, latencyMs: null, message: publicAiMessage(error) };
  }
}

/* ════════════════════ الاسترجاع ════════════════════ */

export interface RetrievedHit {
  chunkId: ID;
  subId: string;
  pageNumber: number;
  paragraph: number;
  lectureId: ID;
  /** مقتطف حرفي من النص الأصلي. */
  snippet: string;
  relevanceScore: number;
  lexicalScore: number;
  denseScore: number | null;
  conceptIds: ID[];
  /** النص الكامل للمقطع الفرعي (لتغذية المقيّم). */
  text: string;
}

export interface RetrievalResult {
  ok: boolean;
  reason: ScopeResolution["reason"];
  hits: RetrievedHit[];
  citations: Citation[];
  rag: RagMeta;
  warnings: string[];
  scope: { courseId: ID | null; chunkCount: number; subChunkCount: number };
}

const DEFAULT_TOP_K = 4;
const DEFAULT_MIN_RELEVANCE = 0.15;
const MAX_TOP_K = 12;
const SNIPPET_CHARS = 240;

/** أفضل جملة في المقطع تطابق الاستعلام (مقتطف حرفي، مع الجملة التالية إن بقي مجال). */
export function extractSnippet(text: string, queryTerms: ReadonlySet<string>): string {
  const sentences = splitSentences(text, 1);
  if (sentences.length <= 1) return truncate(text, SNIPPET_CHARS);
  let bestIndex = 0;
  let bestScore = -1;
  sentences.forEach((sentence, index) => {
    const stems = new Set(contentStems(sentence));
    let hits = 0;
    for (const term of queryTerms) if (stems.has(term)) hits += 1;
    if (hits > bestScore) {
      bestScore = hits;
      bestIndex = index;
    }
  });
  let snippet = sentences[bestIndex] ?? text;
  const following = sentences[bestIndex + 1];
  if (following && snippet.length + following.length + 1 <= SNIPPET_CHARS) snippet = `${snippet} ${following}`;
  return truncate(snippet, SNIPPET_CHARS);
}

function ragLabel(mode: RagMeta["mode"], generationModel: string | null): string {
  if (mode === "lexical") return "Local Semantic RAG";
  return generationModel ? `${prettyModelName(generationModel)} + Embeddings` : "Gemini Embeddings + BM25";
}

function generationModelFor(override?: AiOverride | null): string | null {
  const resolved = resolveAiConfig(override);
  if (!resolved.config) return null;
  if (resolved.config.provider !== "gemini") return resolved.config.model;
  return effectiveGeminiModel(resolved.config.baseUrl, resolved.config.model, "deep");
}

function emptyResult(scope: ScopeResolution, warnings: string[] = []): RetrievalResult {
  return {
    ok: scope.ok,
    reason: scope.reason,
    hits: [],
    citations: [],
    rag: { mode: "lexical", label: ragLabel("lexical", null), embeddingModel: null, generationModel: null },
    warnings,
    scope: { courseId: scope.courseId, chunkCount: scope.chunks.length, subChunkCount: 0 },
  };
}

interface Candidate {
  doc: SubChunk;
  lexical: number;
  dense: number | null;
}

function toHits(candidates: readonly Candidate[], fused: readonly number[], terms: ReadonlySet<string>, topK: number, minRelevance: number): RetrievedHit[] {
  const ranked = candidates
    .map((candidate, index) => ({ candidate, relevance: fused[index] ?? 0 }))
    .filter((item) => item.relevance >= minRelevance)
    .sort((a, b) => b.relevance - a.relevance || a.candidate.doc.page - b.candidate.doc.page)
    .slice(0, topK);
  return ranked.map(({ candidate, relevance }) => ({
    chunkId: candidate.doc.chunkId,
    subId: candidate.doc.id,
    pageNumber: candidate.doc.page,
    paragraph: candidate.doc.paragraph,
    lectureId: candidate.doc.lectureId,
    snippet: extractSnippet(candidate.doc.text, terms),
    relevanceScore: roundTo(clamp(relevance, 0, 1), 3),
    lexicalScore: roundTo(candidate.lexical, 3),
    denseScore: candidate.dense === null ? null : roundTo(candidate.dense, 3),
    conceptIds: candidate.doc.conceptIds,
    text: candidate.doc.text,
  }));
}

function finish(
  scope: ScopeResolution,
  subCount: number,
  hits: RetrievedHit[],
  mode: RagMeta["mode"],
  embeddingModel: string | null,
  generationModel: string | null,
  warnings: string[],
): RetrievalResult {
  return {
    ok: true,
    reason: "ok",
    hits,
    citations: toCitations(hits),
    rag: { mode, label: ragLabel(mode, generationModel), embeddingModel, generationModel },
    warnings,
    scope: { courseId: scope.courseId, chunkCount: scope.chunks.length, subChunkCount: subCount },
  };
}

function prepare(db: EduMasterDatabase, params: RagParams): {
  scope: ScopeResolution;
  docs: SubChunk[];
  terms: Map<string, number>;
  topK: number;
  minRelevance: number;
} {
  const scope = resolveScope(db, params);
  const docs = scope.ok ? buildSubChunks(scope.chunks) : [];
  const expansion = [...(params.expansion ?? []), ...scope.prerequisiteTitles];
  return {
    scope,
    docs,
    terms: weightedQueryTerms(params.query, expansion),
    topK: clamp(Math.round(params.topK ?? DEFAULT_TOP_K), 1, MAX_TOP_K),
    minRelevance: clamp(params.minRelevance ?? DEFAULT_MIN_RELEVANCE, 0, 1),
  };
}

/** استرجاع معجمي متزامن (BM25 + توسيع المتطلبات) — يصلح داخل mutators القاعدة. */
export function retrieveLexical(db: EduMasterDatabase, params: RagParams): RetrievalResult {
  const { scope, docs, terms, topK, minRelevance } = prepare(db, params);
  if (!scope.ok) return emptyResult(scope);
  if (docs.length === 0) return finish(scope, 0, [], "lexical", null, null, ["لا توجد مقاطع ضمن الصفحات المعتمدة."]);
  const scores = lexicalScores(docs, terms);
  const candidates: Candidate[] = docs.map((doc, index) => ({ doc, lexical: scores[index]?.score ?? 0, dense: null }));
  const fused = candidates.map((candidate) => candidate.lexical);
  const hits = toHits(candidates, fused, new Set(terms.keys()), topK, minRelevance);
  return finish(scope, docs.length, hits, "lexical", null, null, []);
}

/** استرجاع هجين غير متزامن: BM25 + تضمينات Gemini عند توفر المفتاح، وإلا يرجع للمعجمي دون أعطال. */
export async function retrieve(db: EduMasterDatabase, params: RagParams, override?: AiOverride | null): Promise<RetrievalResult> {
  const { scope, docs, terms, topK, minRelevance } = prepare(db, params);
  if (!scope.ok) return emptyResult(scope);
  if (docs.length === 0) return finish(scope, 0, [], "lexical", null, null, ["لا توجد مقاطع ضمن الصفحات المعتمدة."]);

  const scores = lexicalScores(docs, terms);
  const lexicalCandidates: Candidate[] = docs.map((doc, index) => ({ doc, lexical: scores[index]?.score ?? 0, dense: null }));
  const termSet = new Set(terms.keys());
  const fallback = (warnings: string[]): RetrievalResult =>
    finish(scope, docs.length, toHits(lexicalCandidates, lexicalCandidates.map((item) => item.lexical), termSet, topK, minRelevance), "lexical", null, null, warnings);

  const auth = resolveGeminiCredentials(override);
  if (!auth) return fallback([]);
  const key = breakerKey(auth);
  if ((breakerUntil.get(key) ?? 0) > Date.now()) return fallback(["خدمة التضمين متوقفة مؤقتاً؛ استُخدم BM25 المحلي."]);

  // المقاطع المرشّحة للتضمين: كلها إن كانت قليلة، وإلا الأعلى معجمياً.
  const order = lexicalCandidates.map((_, index) => index).sort((a, b) => (lexicalCandidates[b]?.lexical ?? 0) - (lexicalCandidates[a]?.lexical ?? 0));
  const denseIndices = order.slice(0, MAX_DENSE_DOCS);

  try {
    const queryText = [params.query, ...(params.expansion ?? []), ...scope.prerequisiteTitles].join(" ").trim();
    const [queryVector] = await embedWithCache(auth, [truncate(queryText, 2000)], "RETRIEVAL_QUERY");
    const docVectors = await embedWithCache(auth, denseIndices.map((index) => docs[index]?.text ?? ""), "RETRIEVAL_DOCUMENT");
    if (!queryVector || queryVector.length === 0) throw new AiError("متجه الاستعلام فارغ");

    const denseByIndex = new Map<number, number>();
    denseIndices.forEach((docIndex, position) => {
      const vector = docVectors[position];
      if (!vector || vector.length === 0) return;
      denseByIndex.set(docIndex, clamp((dot(queryVector, vector) - 0.35) / 0.45, 0, 1));
    });
    const candidates: Candidate[] = lexicalCandidates.map((candidate, index) => ({
      ...candidate,
      dense: denseByIndex.get(index) ?? null,
    }));
    const fused = candidates.map((candidate) =>
      candidate.dense === null ? candidate.lexical : 0.4 * candidate.lexical + 0.6 * candidate.dense,
    );
    const hits = toHits(candidates, fused, termSet, topK, minRelevance);
    return finish(scope, docs.length, hits, "hybrid", auth.embeddingModel, generationModelFor(override), []);
  } catch (error) {
    breakerUntil.set(key, Date.now() + BREAKER_MS);
    logServerError("فشل الاسترجاع الكثيف", error);
    return fallback([`تعذّر الاسترجاع الكثيف (${publicAiMessage(error)})؛ استُخدم BM25 المحلي.`]);
  }
}

/* ════════════════════ الاستشهادات ════════════════════ */

export function toCitations(hits: readonly RetrievedHit[], limit = 3): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const hit of hits) {
    const key = `${hit.chunkId}:${hit.paragraph}:${hit.snippet.slice(0, 40)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      chunkId: hit.chunkId,
      pageNumber: hit.pageNumber,
      paragraph: hit.paragraph,
      snippet: hit.snippet,
      relevanceScore: hit.relevanceScore,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** استعلام «مرساة» للمفهوم: العنوان + عناوين النقاط الرئيسة، مع عناوين المتطلبات كتوسيع. */
export function conceptAnchor(db: EduMasterDatabase, concept: Concept): { query: string; expansion: string[] } {
  const prerequisites = concept.prerequisites
    .map((id) => db.concepts.find((item) => item.id === id))
    .filter((item): item is Concept => item !== undefined && conceptInScope(db, item));
  return {
    query: `${concept.title} ${concept.keyPoints.map((point) => point.label).join(" ")}`,
    expansion: [...prerequisites.map((item) => item.title), ...prerequisites.flatMap((item) => item.keyPoints.slice(0, 2).map((point) => point.label))],
  };
}

/** يدمج نتائج استرجاعات متعددة (الأعلى صلة لكل مقطع فرعي) ويعيد الأفضل. */
export function mergeHits(results: readonly RetrievalResult[], limit: number): RetrievedHit[] {
  const best = new Map<string, RetrievedHit>();
  for (const result of results) {
    for (const hit of result.hits) {
      const existing = best.get(hit.subId);
      if (!existing || hit.relevanceScore > existing.relevanceScore) best.set(hit.subId, hit);
    }
  }
  return [...best.values()].sort((a, b) => b.relevanceScore - a.relevanceScore || a.pageNumber - b.pageNumber).slice(0, limit);
}

/** وصف RAG لنتائج مدمجة: هجين إن كان أي استرجاع هجيناً. */
export function mergeRagMeta(results: readonly RetrievalResult[]): RagMeta {
  const hybrid = results.find((result) => result.rag.mode === "hybrid");
  return hybrid ? hybrid.rag : (results[0]?.rag ?? { mode: "lexical", label: ragLabel("lexical", null), embeddingModel: null, generationModel: null });
}

export interface Evidence {
  citations: Citation[];
  rag: RagMeta;
}

/** استشهادات محلية متزامنة (BM25 + توسيع المتطلبات) من الصفحات المعتمدة؛ تصلح داخل المعدِّلات المتزامنة. */
export function lexicalEvidence(db: EduMasterDatabase, concept: Concept, query: string, conceptId?: ID): Evidence {
  const anchor = conceptAnchor(db, concept);
  const result = retrieveLexical(db, { query, expansion: anchor.expansion, conceptId: conceptId ?? concept.id, topK: 3 });
  return { citations: result.citations, rag: result.rag };
}
