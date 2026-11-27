/**
 * GET  /api/questions?courseId=&lectureId=&conceptId=&bloom=&status=pending|approved|rejected&published=true|false
 *      بنك الأسئلة مع عنوان المفهوم والمحاضرة وحالة النطاق.
 * POST /api/questions  { ids: string[], action: approve|unapprove|reject, teacherId? }
 *      إجراء جماعي (حتى 200 سؤال).
 */

import { questionBulkBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { BLOOM_LEVELS, REVIEW_STATUSES } from "@/types/edumaster";
import { canManageCourse, visibleCourseIds } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { errorMessage, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { isConceptInApprovedScope } from "@/lib/scope";
import { getDatabase } from "@/lib/db/storage";
import { applyQuestionAction, isQuestionAction } from "@/lib/teacherActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor", "qa_admin"]);
  if (!guard.ok) return guard.response;
  try {
    const params = request.nextUrl.searchParams;
    const db = guard.db;
    const visible = visibleCourseIds(guard);
    const courseId = params.get("courseId");
    const lectureId = params.get("lectureId");
    const conceptId = params.get("conceptId");
    const bloom = params.get("bloom");
    const status = params.get("status");
    const published = params.get("published");

    if (bloom && !(BLOOM_LEVELS as readonly string[]).includes(bloom)) return fail(400, "مستوى بلوم غير صالح");
    if (status && !(REVIEW_STATUSES as readonly string[]).includes(status)) return fail(400, "حالة المراجعة غير صالحة");

    const conceptById = new Map(db.concepts.map((concept) => [concept.id, concept]));
    const lectureById = new Map(db.lectures.map((lecture) => [lecture.id, lecture]));

    const items = db.questions
      .filter((question) => {
        const concept = conceptById.get(question.conceptId);
        if (!concept) return false;
        if (!visible.has(question.courseId)) return false;
        if (courseId && question.courseId !== courseId) return false;
        if (lectureId && concept.lectureId !== lectureId) return false;
        if (conceptId && question.conceptId !== conceptId) return false;
        if (bloom && question.bloomLevel !== bloom) return false;
        if (status && question.reviewStatus !== status) return false;
        if (published === "true" && !question.published) return false;
        if (published === "false" && question.published) return false;
        return true;
      })
      .map((question) => {
        const concept = conceptById.get(question.conceptId);
        const lecture = concept ? lectureById.get(concept.lectureId) : undefined;
        return {
          ...question,
          conceptTitle: concept?.title ?? "",
          lectureId: concept?.lectureId ?? "",
          lectureTitle: lecture?.title ?? "",
          inScope: concept ? isConceptInApprovedScope(concept, db.lectures) : false,
        };
      });

    return json({ total: items.length, items });
  } catch (error) {
    return fail(500, "تعذّر قراءة بنك الأسئلة", errorMessage(error));
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, questionBulkBody);
  if (!gate.ok) return gate.response;
  const { ids, action, teacherId, note } = body.value;

  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every((id) => typeof id === "string")) {
    return fail(400, "ids يجب أن تكون قائمة (1–200) من المعرّفات");
  }
  if (!isQuestionAction(action) || action === "edit") return fail(400, "الإجراء الجماعي: approve أو unapprove أو reject");

  const actingTeacher = guard.principal.kind === "user" ? guard.principal.user.teacherId : teacherId;
  try {
    const wanted = new Set(ids as string[]);
    const { value, revision } = await guardedUpdate((draft) => {
      const targets = draft.questions.filter((question) => wanted.has(question.id));
      if (targets.length === 0) throw new ApiError("لم يُعثر على أي سؤال من المعرّفات المرسلة", 404);
      if (targets.some((question) => !canManageCourse(guard, question.courseId))) {
        throw new ApiError("بعض الأسئلة ليست ضمن مساقاتك", 403);
      }
      const now = new Date();
      for (const question of targets) applyQuestionAction(draft, question, { action, teacherId: actingTeacher, note }, now);
      return { updated: targets.length, missing: wanted.size - targets.length };
    });
    return json({ ok: true, revision, ...value });
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ الإجراء الجماعي");
  }
}
