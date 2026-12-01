/**
 * POST /api/ai/evaluate  { conceptId? | questionId?, answer: string, kind? }
 * تقييم دلالي رباعي المعايير لشرح الطالب مقابل نقاط المفهوم ومقاطع مسترجعة من الصفحات المعتمدة (RAG)،
 * ويعيد citations (صفحة/فقرة/مقتطف/نسبة تطابق) ووصف محرك الاسترجاع.
 * مقفل بالنطاق: مفهوم خارج النطاق المعتمد → 409. لا يكتب في القاعدة.
 * ترويسات اختيارية للمفتاح: x-ai-provider / x-ai-key / x-ai-model.
 */

import { aiEvaluateBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { QUESTION_KINDS, type QuestionKind } from "@/types/edumaster";
import { aiOverrideFromRequest } from "@/lib/aiEngine";
import { OUT_OF_SCOPE_MESSAGE, conceptInScope } from "@/lib/aiScope";
import { requireAuth } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody, serverError } from "@/lib/http";
import { canReadCourseText } from "@/lib/lectureAccess";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { evaluateWithRag } from "@/lib/ragEvaluate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

const MAX_ANSWER_CHARS = 4000;

function isKind(value: unknown): value is QuestionKind {
  return typeof value === "string" && (QUESTION_KINDS as readonly string[]).includes(value);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;
  const limit = checkRateLimit(`ai-evaluate:${clientKey(request)}`, 40, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, aiEvaluateBody);
  if (!gate.ok) return gate.response;
  const { conceptId, questionId, answer, kind } = body.value;

  if (typeof answer !== "string" || answer.trim().length === 0) return fail(400, "answer مطلوب (نص شرح الطالب)");
  if (answer.length > MAX_ANSWER_CHARS) return fail(413, `الإجابة أطول من ${MAX_ANSWER_CHARS} حرف`);
  if (kind !== undefined && !isKind(kind)) return fail(400, "kind غير صالح");
  if (typeof conceptId !== "string" && typeof questionId !== "string") return fail(400, "أرسل conceptId أو questionId");

  try {
    const db = guard.db;
    let resolvedKind: QuestionKind | undefined = kind;
    let targetConceptId = typeof conceptId === "string" ? conceptId : "";

    if (typeof questionId === "string") {
      const question = db.questions.find((item) => item.id === questionId);
      if (!question) return fail(404, "السؤال غير موجود");
      if (!canReadCourseText(guard, question.courseId)) return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
      if (!question.published) return fail(409, "السؤال غير منشور (لم يعتمده المدرس أو خارج النطاق)");
      targetConceptId = question.conceptId;
      resolvedKind = question.kind;
    }

    const concept = db.concepts.find((item) => item.id === targetConceptId);
    if (!concept) return fail(404, "المفهوم غير موجود");
    if (!canReadCourseText(guard, concept.courseId)) return fail(403, "هذا المساق ليس ضمن مساقاتك", { code: "not_your_course" });
    if (!conceptInScope(db, concept)) return fail(409, OUT_OF_SCOPE_MESSAGE);

    const evaluation = await evaluateWithRag(db, {
      concept,
      studentTexts: [answer],
      ...(resolvedKind ? { kind: resolvedKind } : {}),
      override: aiOverrideFromRequest(request),
    });
    return json({ ok: true, conceptId: concept.id, kind: resolvedKind ?? null, evaluation });
  } catch (error) {
    return serverError(500, "تعذّر تقييم الإجابة", error);
  }
}
