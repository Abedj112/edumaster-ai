/**
 * POST /api/ai/generate  { conceptId, kinds?: QuestionKind[], perKind?: 1..3 }
 * يولّد أسئلة إضافية لمفهوم داخل النطاق المعتمد فقط (409 خلاف ذلك).
 * الأسئلة تُحفظ كمسودّات غير معتمدة (approved:false) وتنتظر اعتماد المدرس.
 * ترويسات اختيارية للمفتاح: x-ai-provider / x-ai-key / x-ai-model / x-ai-fast-model.
 * كل سؤال مولَّد يُحفظ مع citations (صفحة/فقرة/مقتطف/نسبة تطابق) مسترجعة من الصفحات المعتمدة.
 */

import { aiGenerateBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { QUESTION_KINDS, type Question, type QuestionKind } from "@/types/edumaster";
import { aiOverrideFromRequest, generateQuestionsHybrid } from "@/lib/aiEngine";
import { OUT_OF_SCOPE_MESSAGE, approvedContextChunks, conceptInScope } from "@/lib/aiScope";
import { denyCourseWrite } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { materializeQuestion } from "@/lib/questionDrafts";
import { conceptAnchor, retrieve } from "@/lib/ragEngine";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

function isKind(value: unknown): value is QuestionKind {
  return typeof value === "string" && (QUESTION_KINDS as readonly string[]).includes(value);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const limit = checkRateLimit(`ai-generate:${clientKey(request)}`, 20, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, aiGenerateBody);
  if (!gate.ok) return gate.response;
  const { conceptId, kinds, perKind } = body.value;

  if (typeof conceptId !== "string" || !conceptId) return fail(400, "conceptId مطلوب");
  let chosenKinds: QuestionKind[] = [...QUESTION_KINDS];
  if (kinds !== undefined) {
    if (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every(isKind)) return fail(400, "kinds غير صالحة");
    chosenKinds = [...new Set(kinds)];
  }
  const count = perKind === undefined ? 1 : Number(perKind);
  if (!Number.isInteger(count) || count < 1 || count > 3) return fail(400, "perKind يجب أن يكون بين 1 و3");

  try {
    const db = await getDatabase();
    const concept = db.concepts.find((item) => item.id === conceptId);
    if (!concept) return fail(404, "المفهوم غير موجود");
    const forbidden = denyCourseWrite(guard, concept.courseId);
    if (forbidden) return forbidden;
    if (!conceptInScope(db, concept)) return fail(409, OUT_OF_SCOPE_MESSAGE);

    const contextChunks = approvedContextChunks(db, concept);
    if (contextChunks.length === 0) return fail(409, "لا نص معتمد لهذا المفهوم");

    const result = await generateQuestionsHybrid(
      {
        concept,
        pool: db.concepts.filter((item) => item.courseId === concept.courseId),
        contextChunks,
        kinds: chosenKinds,
        perKind: count,
        existingQuestions: db.questions.filter((question) => question.conceptId === concept.id),
      },
      aiOverrideFromRequest(request),
    );
    if (result.drafts.length === 0) {
      return json({ ok: true, created: [], engine: result.engine, provider: result.provider, model: result.model, warnings: [...result.warnings, "لم تُنتج أسئلة جديدة."] });
    }

    // استشهادات حقيقية لكل سؤال مولَّد: استرجاع هجين من الصفحات المعتمدة (يُحسب قبل التعديل المتزامن).
    const override = aiOverrideFromRequest(request);
    const anchor = conceptAnchor(db, concept);
    const evidence = await Promise.all(
      result.drafts.map((item) =>
        retrieve(
          db,
          { query: `${item.text} ${item.rubricPoints.map((point) => point.label).join(" ")}`, expansion: anchor.expansion, conceptId: concept.id, topK: 3 },
          override,
        ),
      ),
    );

    const { value: created, revision } = await guardedUpdate((draft) => {
      const fresh = draft.concepts.find((item) => item.id === conceptId);
      if (!fresh || !conceptInScope(draft, fresh)) throw new ApiError(OUT_OF_SCOPE_MESSAGE, 409);
      const usedIds = new Set(draft.questions.map((question) => question.id));
      const now = new Date().toISOString();
      const added: Question[] = [];
      for (const [index, item] of result.drafts.entries()) {
        let n = draft.questions.filter((question) => question.conceptId === fresh.id && question.kind === item.kind).length + 1;
        while (usedIds.has(`${fresh.id}-q-${item.kind}-${n}`)) n += 1;
        const id = `${fresh.id}-q-${item.kind}-${n}`;
        usedIds.add(id);
        const question = materializeQuestion({ id, concept: fresh, draft: item, generatedBy: "ai", createdAt: now });
        const found = evidence[index];
        if (found && found.citations.length > 0) {
          question.citations = found.citations;
          question.rag = found.rag;
        }
        draft.questions.push(question);
        added.push(question);
      }
      return added;
    });

    return json(
      {
        ok: true,
        revision,
        created,
        engine: result.engine,
        provider: result.provider,
        model: result.model,
        warnings: result.warnings,
      },
      201,
    );
  } catch (error) {
    return errorResponse(error, "تعذّر توليد الأسئلة");
  }
}
