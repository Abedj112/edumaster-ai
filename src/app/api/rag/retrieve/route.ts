/**
 * POST /api/rag/retrieve
 *   { query?, conceptId?, questionId?, lectureId?, courseId?, topK? (1..12) }
 * استرجاع هجين واعٍ بالصفحات (BM25 عربي + تضمينات Gemini عند توفر المفتاح) من الصفحات
 * التي اعتمدها المدرس فقط. يعيد مقتطفات حرفية مع رقم الصفحة والفقرة ودرجة التطابق.
 *
 * - مفهوم خارج النطاق المعتمد → 409.
 * - questionId لسؤال غير منشور → يتطلب صلاحية المدرس.
 * - لا يُرجَع أي مفتاح أبداً. ترويسات المفتاح الاختيارية: x-ai-provider / x-ai-key.
 *
 * GET /api/rag/retrieve → وصف المحرك (الوضع الحالي ونموذج التضمين).
 */

import { ragRetrieveBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { aiOverrideFromRequest, resolveGeminiCredentials } from "@/lib/aiEngine";
import { OUT_OF_SCOPE_MESSAGE } from "@/lib/aiScope";
import { requireAuth } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody, serverError } from "@/lib/http";
import { canReadCourseText } from "@/lib/lectureAccess";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { conceptAnchor, retrieve } from "@/lib/ragEngine";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_QUERY_CHARS = 1500;

function optionalString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value.trim() : undefined;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  const auth = resolveGeminiCredentials(aiOverrideFromRequest(request));
  return json({
    ok: true,
    mode: auth ? "hybrid" : "lexical",
    embeddingModel: auth ? auth.embeddingModel : null,
    label: auth ? "Gemini Embeddings + BM25" : "Local Semantic RAG",
    scope: "approvedPageRange",
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;
  const limit = checkRateLimit(`rag-retrieve:${clientKey(request)}`, 60, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, ragRetrieveBody);
  if (!gate.ok) return gate.response;
  const { query, conceptId, questionId, lectureId, courseId, topK } = body.value;

  const queryText = optionalString(query);
  const conceptValue = optionalString(conceptId);
  const questionValue = optionalString(questionId);
  const lectureValue = optionalString(lectureId);
  const courseValue = optionalString(courseId);
  if ([queryText, conceptValue, questionValue, lectureValue, courseValue].some((value) => value === undefined)) {
    return fail(400, "الحقول النصية غير صالحة");
  }
  if (queryText && queryText.length > MAX_QUERY_CHARS) return fail(400, `الاستعلام أطول من ${MAX_QUERY_CHARS} حرفاً`);
  const k = topK === undefined ? 4 : Number(topK);
  if (!Number.isInteger(k) || k < 1 || k > 12) return fail(400, "topK يجب أن يكون بين 1 و12");

  try {
    const db = guard.db;
    let resolvedConcept = conceptValue ?? null;
    let resolvedQuery = queryText ?? "";
    let expansion: string[] = [];

    if (questionValue) {
      const question = db.questions.find((item) => item.id === questionValue);
      if (!question) return fail(404, "السؤال غير موجود");
      if (!canReadCourseText(guard, question.courseId)) return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
      if (!question.published && guard.principal.kind === "user" && guard.principal.user.role === "student") {
        return fail(403, "السؤال غير منشور بعد", { code: "unpublished" });
      }
      resolvedConcept = question.conceptId;
      const labels = question.rubric.map((criterion) => criterion.description).join(" ");
      resolvedQuery = `${resolvedQuery} ${question.text} ${labels}`.trim();
    }

    if (resolvedConcept) {
      const concept = db.concepts.find((item) => item.id === resolvedConcept);
      if (!concept) return fail(404, "المفهوم غير موجود");
      const anchor = conceptAnchor(db, concept);
      if (!resolvedQuery) resolvedQuery = anchor.query;
      expansion = anchor.expansion;
    }

    if (!resolvedQuery) return fail(400, "أرسل query أو conceptId أو questionId");

    /* منع IDOR: كل معرّف مُرسَل (سؤال/مفهوم/محاضرة/مساق) يجب أن يتبع مساقاً يحقّ للطالب أو المدرس قراءته. */
    const courseIds = new Set<string>();
    if (questionValue) {
      const owner = db.questions.find((item) => item.id === questionValue);
      if (owner) courseIds.add(owner.courseId);
    }
    if (resolvedConcept) {
      const owner = db.concepts.find((item) => item.id === resolvedConcept);
      if (owner) courseIds.add(owner.courseId);
    }
    if (lectureValue) {
      const owner = db.lectures.find((item) => item.id === lectureValue);
      if (!owner) return fail(404, "المحاضرة غير موجودة");
      courseIds.add(owner.courseId);
    }
    if (courseValue) courseIds.add(courseValue);
    for (const courseId of courseIds) {
      if (!canReadCourseText(guard, courseId)) return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
    }

    const result = await retrieve(
      db,
      { query: resolvedQuery, expansion, conceptId: resolvedConcept, lectureId: lectureValue, courseId: courseValue, topK: k },
      aiOverrideFromRequest(request),
    );
    if (!result.ok) {
      if (result.reason === "out_of_scope") return fail(409, OUT_OF_SCOPE_MESSAGE);
      if (result.reason === "concept_not_found") return fail(404, "المفهوم غير موجود");
      if (result.reason === "lecture_not_found") return fail(404, "المحاضرة غير موجودة");
      return fail(400, "حدّد conceptId أو lectureId أو courseId أو questionId");
    }

    return json({
      ok: true,
      rag: result.rag,
      citations: result.citations,
      hits: result.hits.map((hit) => ({
        chunkId: hit.chunkId,
        lectureId: hit.lectureId,
        pageNumber: hit.pageNumber,
        paragraph: hit.paragraph,
        snippet: hit.snippet,
        relevanceScore: hit.relevanceScore,
        lexicalScore: hit.lexicalScore,
        denseScore: hit.denseScore,
      })),
      scope: result.scope,
      warnings: result.warnings,
    });
  } catch (error) {
    return serverError(500, "تعذّر الاسترجاع", error);
  }
}
