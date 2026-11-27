/**
 * الخطط العلاجية المقترحة للمدرس (مدرس المجموعة فقط).
 *  GET  /api/teacher/plans?sectionId=…   → خطط المجموعة + ملخص ما حُلِّل (قراءة فقط، متاحة للمجموعة المؤرشفة).
 *  POST /api/teacher/plans { action, … }
 *       generate { sectionId, useAi? }          → يحلّل الأداء ويقترح خططاً جديدة (لا يصل شيء للطلبة).
 *       edit     { planId, title?, summary?, teacherNote?, actions?, targetStudentIds? }
 *       approve | dismiss | reopen { planId }
 *       apply    { planId }                      → يرسل إشعاراً شخصياً لكل طالب مستهدف ويغلق الخطة.
 * كل عملية تتحقق أن الخطة/المجموعة ملك هذا المدرس؛ المجموعة المؤرشفة أو المحذوفة لا تقبل الكتابة.
 */

import { teacherPlanBody, sectionQuery } from "@/lib/schemas";
import { parseBody, parseQuery } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { resolveAiConfig } from "@/lib/aiEngine";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { assertWritableSection } from "@/lib/groupState";
import { ownedSection } from "@/lib/liveQuiz";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { getDatabase } from "@/lib/db/storage";
import { analyzeSection, applyPlan, approvePlan, buildPlanViews, buildRuleDrafts, describeInsights, dismissPlan, editPlan, refineWithAi, reopenPlan, storeDrafts } from "@/lib/teacherPlans";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const query = parseQuery(request, sectionQuery);
  if (!query.ok) return query.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الخطط العلاجية لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  try {
    const section = ownedSection(guard.db, request.nextUrl.searchParams.get("sectionId"), teacherId, { allowArchived: true });
    const plans = guard.db.teacherPlans.filter((plan) => plan.sectionId === section.id && plan.teacherId === teacherId);
    const insights = describeInsights(analyzeSection(guard.db, section));
    return json({ ok: true, plans: buildPlanViews(guard.db, plans), insights, aiAvailable: resolveAiConfig().config !== null, writable: !section.archivedAt });
  } catch (error) {
    return errorResponse(error, "تعذّر تحميل الخطط");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user" || !guard.principal.user.teacherId) return fail(403, "الخطط العلاجية لحساب المدرس فقط");
  const teacherId = guard.principal.user.teacherId;
  const senderUserId = guard.principal.user.id;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, teacherPlanBody);
  if (!gate.ok) return gate.response;
  const values = body.value;
  try {
    switch (values.action) {
      case "generate": {
        /* الملكية والكتابة تُفحص قبل أي استدعاء للنموذج. */
        const current = await getDatabase();
        const section = ownedSection(current, values.sectionId, teacherId);
        assertWritableSection(section);
        const insights = analyzeSection(current, section);
        const baseDrafts = buildRuleDrafts(current, insights);
        if (baseDrafts.length === 0) {
          return json({ ok: true, created: [], reason: describeInsights(insights).hasData ? "no_issues" : "no_data" });
        }
        const config = values.useAi === false ? null : resolveAiConfig().config;
        const refined = await refineWithAi(baseDrafts, config);
        const { value } = await guardedUpdate((draft) => {
          const target = ownedSection(draft, section.id, teacherId);
          assertWritableSection(target);
          return structuredClone(storeDrafts(draft, teacherId, target, refined.drafts, refined.used ? "ai" : "rules"));
        }, { recomputeQa: false });
        const fresh = await getDatabase();
        return json({ ok: true, created: buildPlanViews(fresh, value), source: refined.used ? "ai" : "rules", note: refined.note }, 201);
      }
      case "edit": {
        const { value } = await guardedUpdate((draft) => structuredClone(editPlan(draft, teacherId, values.planId, { title: values.title, summary: values.summary, teacherNote: values.teacherNote, actions: values.actions, targetStudentIds: values.targetStudentIds })), { recomputeQa: false });
        const fresh = await getDatabase();
        return json({ ok: true, plan: buildPlanViews(fresh, [value])[0] });
      }
      case "approve":
      case "dismiss":
      case "reopen": {
        const operation = values.action === "approve" ? approvePlan : values.action === "dismiss" ? dismissPlan : reopenPlan;
        const { value } = await guardedUpdate((draft) => structuredClone(operation(draft, teacherId, values.planId)), { recomputeQa: false });
        const fresh = await getDatabase();
        return json({ ok: true, plan: buildPlanViews(fresh, [value])[0] });
      }
      case "apply": {
        const { value } = await guardedUpdate((draft) => structuredClone(applyPlan(draft, teacherId, senderUserId, values.planId)), { recomputeQa: false });
        const fresh = await getDatabase();
        return json({ ok: true, plan: buildPlanViews(fresh, [value.plan])[0], notified: value.notified });
      }
      default:
        return fail(400, "الإجراء غير صالح (generate|edit|approve|dismiss|reopen|apply)");
    }
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ العملية");
  }
}
