/**
 * /api/student/verification — إعادة التحقق المغلقة وقياس الأثر قبل/بعد.
 *
 *  POST { action: "start",  studentId, planId }
 *       يعيد أسئلة جديدة لم يُسأل عنها الطالب (نفس CLO ونفس مستوى بلوم لكل بُعد ضعيف).
 *       إن لم يوجد سؤال معتمد غير مستخدم لبُعد ما → 409 وتُنشأ مسودة صيغة بانتظار اعتماد المدرس.
 *  POST { action: "submit", studentId, planId, answers: [{ questionId, answer, durationSec? }] }
 *       يقيّم الإجابات دلالياً، يسجّل محاولات phase=verification، يحدّث الإتقان فوراً، ويعيد نتيجة قبل/بعد.
 *
 * الصلاحيات: للطالب صاحب الخطة فقط (طلب بمعرّف طالب آخر ⇒ 403؛ المدرس وضمان الجودة لا ينفّذان التحقق).
 * شرط البدء: كل خطوات الخطة مكتملة (status=completed). لا يُعرض على الطالب سؤال غير معتمد أبداً.
 */

import { verificationBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { resolveStudentTarget } from "@/lib/access";
import { aiOverrideFromRequest } from "@/lib/aiEngine";
import { requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { MAX_STUDENT_CHARS, findConcept } from "@/lib/nour";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { evaluateWithRag } from "@/lib/ragEvaluate";
import { getDatabase } from "@/lib/db/storage";
import {
  buildPlanView,
  buildVerificationQuestions,
  buildVerificationView,
} from "@/lib/studentView";
import {
  applyVerification,
  draftPendingVariants,
  requireReadyPlan,
  selectVerificationQuestions,
  type VerificationAnswer,
} from "@/lib/verification";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-verification:${clientKey(request)}`, 30, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, verificationBody);
  if (!gate.ok) return gate.response;
  const value = body.value;
  const target = resolveStudentTarget(guard, typeof value.studentId === "string" ? value.studentId : null, "write");
  if (!target.ok) return target.response;
  const studentId = target.studentId;
  const planId = typeof value.planId === "string" ? value.planId : "";
  const now = new Date();

  try {
    const snapshot = await getDatabase();
    const { plan, diagnosis } = requireReadyPlan(snapshot, studentId, planId);
    const concept = findConcept(snapshot, plan.conceptId);
    const selection = selectVerificationQuestions(snapshot, plan, diagnosis);

    if (value.action === "start") {
      if (selection.missingKinds.length > 0) {
        const { value: created } = await guardedUpdate(
          (draft) => draftPendingVariants(draft, findConcept(draft, plan.conceptId), selection.missingKinds, now),
          { recomputeQa: true },
        );
        return fail(
          409,
          "لا توجد أسئلة تحقق جديدة معتمدة لبعض الأبعاد بعد؛ أُرسلت صيغ جديدة إلى المدرس لاعتمادها، ثم أعد المحاولة.",
          { waitingForTeacher: true, kinds: selection.missingKinds, draftsCreated: created },
        );
      }
      return json({
        ok: true,
        planId: plan.id,
        conceptTitle: concept.title,
        questions: buildVerificationQuestions(snapshot, plan, diagnosis),
      });
    }

    if (value.action !== "submit") return fail(400, "إجراء غير معروف (start|submit)");
    if (selection.missingKinds.length > 0) throw new ApiError("تغيّر بنك أسئلة التحقق؛ أعد فتح الاختبار.", 409);
    if (!Array.isArray(value.answers) || value.answers.length === 0) return fail(400, "answers مطلوبة");

    const raw: Array<{ questionId: string; answer: string; durationSec: number }> = [];
    for (const item of value.answers) {
      if (!isRecord(item) || typeof item.questionId !== "string" || typeof item.answer !== "string") {
        return fail(400, "كل إجابة يجب أن تحوي questionId وanswer");
      }
      const answer = item.answer.trim();
      if (answer.length === 0) return fail(400, "لا يمكن ترك إجابة فارغة");
      if (answer.length > MAX_STUDENT_CHARS) return fail(413, `الإجابة أطول من ${MAX_STUDENT_CHARS} حرف`);
      const duration = typeof item.durationSec === "number" && Number.isFinite(item.durationSec) ? item.durationSec : 60;
      raw.push({ questionId: item.questionId, answer, durationSec: Math.min(3600, Math.max(5, duration)) });
    }
    const expected = new Set(selection.items.map((item) => item.question.id));
    if (raw.length !== expected.size || raw.some((item) => !expected.has(item.questionId)) || new Set(raw.map((item) => item.questionId)).size !== raw.length) {
      return fail(400, "أجب عن كل أسئلة التحقق المعروضة فقط، مرة واحدة لكل سؤال");
    }

    const override = aiOverrideFromRequest(request);
    const answers: VerificationAnswer[] = await Promise.all(
      raw.map(async (item) => {
        const question = selection.items.find((entry) => entry.question.id === item.questionId)?.question;
        const evaluation = await evaluateWithRag(snapshot, {
          concept,
          studentTexts: [item.answer],
          ...(question ? { kind: question.kind } : {}),
          override,
        });
        return { questionId: item.questionId, answer: item.answer, evaluation, durationSec: item.durationSec };
      }),
    );

    const { value: result, revision } = await guardedUpdate((draft) => applyVerification(draft, studentId, planId, answers, now), {
      recomputeQa: true,
    });
    const db = await getDatabase();
    const planAfter = db.remedialPlans.find((item) => item.id === planId);
    return json({
      ok: true,
      revision,
      verification: buildVerificationView(db, result),
      plan: planAfter ? buildPlanView(db, planAfter) : null,
      evaluations: answers.map((item) => ({ questionId: item.questionId, evaluation: item.evaluation })),
    });
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ إعادة التحقق");
  }
}
