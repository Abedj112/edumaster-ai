/**
 * PUT /api/lectures/:id/scope   { from, to, teacherId? }  أو  { clear: true }
 * يعتمد نطاق الصفحات المسموح للطلبة بها (قفل النطاق).
 * عند الاعتماد تُنشر تلقائياً الأسئلة المعتمدة التي صار مفهومها داخل النطاق،
 * وعند التقليص يُوقف نشر ما خرج منه. التقليص دون محتوى عليه سجلات طلبة يُرفض (422).
 */

import { scopeBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { courseIdOfLecture, denyCourseWrite } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { notifyCourseStudents } from "@/lib/messages";
import { applyScope } from "@/lib/teacherActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, scopeBody);
  if (!gate.ok) return gate.response;

  const { id } = await context.params;

  const idCheck = parseIdParam(id);

  if (!idCheck.ok) return idCheck.response;
  const lectureCourse = courseIdOfLecture(guard.db, id);
  if (!lectureCourse) return fail(404, "المحاضرة غير موجودة");
  const forbidden = denyCourseWrite(guard, lectureCourse);
  if (forbidden) return forbidden;
  const value = body.value;
  let range: { from: number; to: number } | null;
  if (value.clear === true) {
    range = null;
  } else if (typeof value.from === "number" && typeof value.to === "number") {
    range = { from: value.from, to: value.to };
  } else {
    return fail(400, "أرسل { from, to } أو { clear: true }");
  }

  try {
    const { value: result, revision } = await guardedUpdate((draft) => {
      const applied = applyScope(draft, id, { range, teacherId: guard.principal.kind === "user" ? guard.principal.user.teacherId : value.teacherId }, new Date());
      if (guard.principal.kind === "user") {
        notifyCourseStudents(draft, {
          teacherId: guard.principal.user.teacherId,
          courseId: lectureCourse,
          kind: "lecture_update",
          title: range ? `تحديث نطاق: ${applied.lecture.title}` : `إيقاف نطاق: ${applied.lecture.title}`,
          message: range
            ? `اعتمد المدرس صفحات ${range.from}–${range.to} من «${applied.lecture.title}» للتعلّم. راجع مفاهيمها الآن في «دراستي».`
            : `أوقف المدرس نطاق «${applied.lecture.title}» مؤقتاً؛ لن تظهر مفاهيمها حتى يُعاد اعتماده.`,
          senderUserId: guard.principal.user.id,
        });
      }
      return applied;
    });
    return json({
      ok: true,
      revision,
      lecture: result.lecture,
      published: result.published,
      unpublished: result.unpublished,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      return fail(
        422,
        "لا يمكن تقليص النطاق: يوجد محتوى خارجه عليه سجلات طلبة أو أسئلة منشورة. أزل ارتباطها أو أبقِ النطاق كما هو.",
        error.details,
      );
    }
    return errorResponse(error, "تعذّر حفظ النطاق");
  }
}
