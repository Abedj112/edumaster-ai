/**
 * /api/student/remedial — المسار العلاجي المخصَّص.
 *
 *  GET  ?planId=&studentId=                         الخطة بكل خطواتها ومحتواها (يُستكمل المحتوى الناقص محلياً)
 *  POST { action: "complete_step", studentId, planId, stepId, response?, choice? }
 *         - خطوات الاستجابة (ربط/تدريب/تحليل): response ≥ 12 كلمة، يقيّمها المحرك المحلي فوراً.
 *         - سؤال التحقق: choice (فهرس الخيار)؛ الخاطئ لا يُكمل الخطوة ولا يكتب شيئاً.
 *       { action: "personalize", studentId, planId }   رفع جودة المحتوى بنموذج لغة (إن توفر مفتاح) دون كسر المحلي
 *       { action: "retry",       studentId, planId }   خطة جديدة لنفس التشخيص بعد فشل التحقق
 *
 * الصلاحيات: الخطة لصاحبها فقط (الطالب)؛ المدرس يقرأ خطط طلبة شعبه وضمان الجودة يقرأ؛ الكتابة للطالب نفسه.
 * الخطوات تُنجَز بالترتيب. مقفل بالنطاق: لا تُستخدم إلا مفاهيم داخل الصفحات المعتمدة.
 */

import { remedialBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { resolveStudentTarget } from "@/lib/access";
import { aiOverrideFromRequest } from "@/lib/aiEngine";
import { requireAuth, requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { findStudent, latestAttempt } from "@/lib/nour";
import { personalizePlanWithAi } from "@/lib/remedial";
import { applyStep, fillPlanContent, previewStep, requireOwnedPlan, retryPlan } from "@/lib/remedialFlow";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { GAP_TYPE_INFO } from "@/lib/labels";
import { getDatabase } from "@/lib/db/storage";
import { buildPlanView } from "@/lib/studentView";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-remedial-get:${clientKey(request)}`, 240, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  try {
    const params = request.nextUrl.searchParams;
    const target = resolveStudentTarget(guard, params.get("studentId"), "read");
    if (!target.ok) return target.response;
    let db = await getDatabase();
    const plan = requireOwnedPlan(db, target.studentId, params.get("planId"));
    if (plan.steps.some((step) => !step.content)) {
      await guardedUpdate((draft) => fillPlanContent(draft, plan.id), { recomputeQa: false });
      db = await getDatabase();
    }
    const fresh = requireOwnedPlan(db, plan.studentId, plan.id);
    return json({ ok: true, revision: db.meta.revision, plan: buildPlanView(db, fresh) });
  } catch (error) {
    return errorResponse(error, "تعذّر تحميل الخطة العلاجية");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-remedial:${clientKey(request)}`, 90, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, remedialBody);
  if (!gate.ok) return gate.response;
  const value = body.value;
  const target = resolveStudentTarget(guard, typeof value.studentId === "string" ? value.studentId : null, "write");
  if (!target.ok) return target.response;
  const studentId = target.studentId;
  const planId = typeof value.planId === "string" ? value.planId : "";
  const now = new Date();

  try {
    switch (value.action) {
      case "complete_step": {
        const snapshot = await getDatabase();
        const preview = previewStep(snapshot, studentId, planId, value.stepId, { response: value.response, choice: value.choice });
        if (!preview.accepted) {
          const plan = requireOwnedPlan(snapshot, studentId, planId);
          return json({ ok: true, accepted: false, message: preview.message, plan: buildPlanView(snapshot, plan) });
        }
        const { revision } = await guardedUpdate(
          (draft) => applyStep(draft, studentId, planId, String(value.stepId), preview, now),
          { recomputeQa: false },
        );
        const db = await getDatabase();
        const plan = requireOwnedPlan(db, studentId, planId);
        return json({
          ok: true,
          accepted: true,
          revision,
          responseScore: preview.responseScore,
          responseFeedback: preview.responseFeedback,
          plan: buildPlanView(db, plan),
        });
      }

      case "personalize": {
        let db = await getDatabase();
        const plan = requireOwnedPlan(db, studentId, planId);
        if (plan.steps.some((step) => !step.content)) {
          await guardedUpdate((draft) => fillPlanContent(draft, plan.id), { recomputeQa: false });
          db = await getDatabase();
        }
        const fresh = requireOwnedPlan(db, studentId, planId);
        const diagnosis = db.diagnoses.find((item) => item.id === fresh.diagnosisId);
        if (!diagnosis) throw new ApiError("تشخيص الخطة غير موجود", 409);
        if (fresh.status === "verified" || fresh.status === "verification_failed") {
          return json({ ok: true, upgraded: false, warnings: ["الخطة منتهية؛ لا حاجة لتخصيص جديد."], plan: buildPlanView(db, fresh) });
        }
        if (fresh.steps.every((step) => step.content?.engine === "ai")) {
          return json({ ok: true, upgraded: false, warnings: [], plan: buildPlanView(db, fresh) });
        }

        const kind = GAP_TYPE_INFO[diagnosis.primaryGap].measuredBy;
        const answer = latestAttempt(db, studentId, fresh.conceptId, kind)?.answerText ?? "";
        const { result, contents } = await personalizePlanWithAi(db, fresh, diagnosis, answer, aiOverrideFromRequest(request));
        if (!result.upgraded) {
          return json({ ok: true, upgraded: false, warnings: result.warnings, plan: buildPlanView(db, fresh) });
        }
        const { revision } = await guardedUpdate((draft) => {
          const target = requireOwnedPlan(draft, studentId, planId);
          for (const step of target.steps) {
            const next = contents.get(step.id);
            if (next && !step.completed) step.content = next;
          }
        }, { recomputeQa: false });
        const after = await getDatabase();
        return json({
          ok: true,
          revision,
          upgraded: true,
          provider: result.provider,
          model: result.model,
          warnings: result.warnings,
          plan: buildPlanView(after, requireOwnedPlan(after, studentId, planId)),
        });
      }

      case "retry": {
        const { value: created, revision } = await guardedUpdate(
          (draft) => retryPlan(draft, findStudent(draft, studentId).id, planId, now),
          { recomputeQa: false },
        );
        const db = await getDatabase();
        const plan = requireOwnedPlan(db, studentId, created.id);
        return json({ ok: true, revision, plan: buildPlanView(db, plan) }, 201);
      }

      default:
        return fail(400, "إجراء غير معروف (complete_step|personalize|retry)");
    }
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ إجراء الخطة العلاجية");
  }
}
