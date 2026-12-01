/**
 * PATCH /api/groups/:id  (مدرس المجموعة فقط)
 *   { action: "regenerate_code" }               → كود جديد (يُبطل القديم؛ لا يؤثر على المنضمين).
 *   { action: "set_invite", enabled: boolean }  → فتح/إيقاف الانضمام بالكود.
 *   { action: "update", name?, capacity?, courseName?, courseCode? } → تعديل الاسم/السعة/اسم المساق/رقمه (السعة لا تقل عن عدد الطلبة).
 *   { action: "set_cover", color?, image? }     → لون البطاقة وصورة الغلاف (data URL مضغوطة أو null للإزالة).
 *   { action: "remove_student", studentId }     → إخراج طالب من المجموعة (يبقى سجلّه السابق محفوظاً).
 *   { action: "archive" }                       → أرشفة المجموعة بعد نهاية الفصل (للقراءة فقط، تُوقف الأنشطة الحية وتُغلق الانضمام).
 *   { action: "restore" }                       → استعادة مجموعة مؤرشفة.
 *   { action: "delete", confirm }               → حذف نهائي لمجموعة مؤرشفة؛ confirm = اسم المجموعة حرفياً.
 * GET /api/groups/:id → المجموعة مع قائمة أسماء الطلبة المنضمين (مدرس المجموعة فقط).
 */

import { groupPatchBody } from "@/lib/schemas";
import { parseBody, parseIdParam } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireRole } from "@/lib/auth";
import { cleanCapacity, cleanCourseCode, cleanCourseName, cleanGroupName, generateGroupCode } from "@/lib/groups";
import { applyCover, removeStudentFromGroup } from "@/lib/groupManage";
import { archiveSection, deleteSection, restoreSection } from "@/lib/groupLifecycle";
import { buildGroupMembers, buildGroupViews } from "@/lib/groupViews";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { notifyStudents } from "@/lib/messages";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { deleteAssignmentFiles } from "@/lib/assignmentFiles";
import { archiveSnapshot } from "@/lib/assignments";
import { getDatabase, type ArchivePayload } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ACTIONS = ["regenerate_code", "set_invite", "update", "set_cover", "remove_student", "archive", "restore", "delete"] as const;
/** أفعال لا تصح على مجموعة مؤرشفة (للقراءة فقط) — الاستعادة والحذف وحدهما مسموحان. */
const LIFECYCLE_ACTIONS: readonly string[] = ["archive", "restore", "delete"];

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const idCheck = parseIdParam(id);
  if (!idCheck.ok) return idCheck.response;
  const section = guard.db.sections.find((item) => item.id === id);
  if (!section || section.deletedAt) return fail(404, "المجموعة غير موجودة");
  if (guard.principal.kind === "user" && section.teacherId !== guard.principal.user.teacherId) {
    return fail(403, "هذه المجموعة ليست مجموعتك", { code: "not_your_group" });
  }
  return json({ ok: true, group: buildGroupViews(guard.db, [section], true)[0], members: buildGroupMembers(guard.db, section) });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, groupPatchBody);
  if (!gate.ok) return gate.response;
  const action = body.value.action;
  if (typeof action !== "string" || !(ACTIONS as readonly string[]).includes(action)) {
    return fail(400, `الإجراء غير صالح (${ACTIONS.join("|")})`);
  }

  const { id } = await context.params;

  const idCheck = parseIdParam(id);

  if (!idCheck.ok) return idCheck.response;
  const existing = guard.db.sections.find((section) => section.id === id);
  if (!existing || existing.deletedAt) return fail(404, "المجموعة غير موجودة");
  if (guard.principal.kind === "user" && existing.teacherId !== guard.principal.user.teacherId) {
    return fail(403, "هذه المجموعة ليست مجموعتك", { code: "not_your_group" });
  }
  if (existing.archivedAt && !LIFECYCLE_ACTIONS.includes(action)) return fail(409, "هذه المجموعة مؤرشفة (للقراءة فقط). استعدها أولاً لتعديلها", { code: "group_archived" });
  const teacherId = existing.teacherId;
  const actorId = guard.principal.kind === "user" ? guard.principal.user.id : null;
  if (action === "delete") {
    try {
      const archives = new Map<string, ArchivePayload>();
      const { value } = await guardedUpdate(
        (draft) => {
          const result = deleteSection(draft, teacherId, id, (body.value as Record<string, unknown>).confirm);
          /* بيانات الواجبات الوصفية تُؤرشَف قبل الحذف النهائي؛ بايتات الملفات تُحذف بعد نجاح الحفظ. */
          for (const removed of result.removedAssignments) archives.set(`assignment-${removed.assignment.id}`, { kind: "assignment-delete", reason: "group-deleted", data: archiveSnapshot(removed) });
          return result;
        },
        { archivePayloads: archives },
      );
      await deleteAssignmentFiles(value.fileIds);
      return json({ ok: true, deleted: true, name: value.name });
    } catch (error) {
      return errorResponse(error, "تعذّر حذف المجموعة");
    }
  }

  try {
    await guardedUpdate((draft) => {
      const section = draft.sections.find((item) => item.id === id);
      if (!section) throw new ApiError("المجموعة غير موجودة", 404);
      if (action === "archive") {
        archiveSection(draft, teacherId, id, actorId);
      } else if (action === "restore") {
        restoreSection(draft, teacherId, id);
      } else if (action === "regenerate_code") {
        const course = draft.courses.find((item) => item.id === section.courseId);
        if (!course) throw new ApiError("مساق المجموعة غير موجود", 500);
        section.groupCode = generateGroupCode(draft, course);
      } else if (action === "set_invite") {
        if (typeof body.value === "object" && body.value !== null && typeof (body.value as Record<string, unknown>).enabled !== "boolean") {
          throw new ApiError("enabled يجب أن يكون true أو false", 400);
        }
        section.inviteEnabled = (body.value as Record<string, unknown>).enabled === true;
      } else if (action === "set_cover") {
        const values = body.value as Record<string, unknown>;
        applyCover(section, { color: values.color, image: values.image });
      } else if (action === "remove_student") {
        const studentId = (body.value as Record<string, unknown>).studentId;
        if (typeof studentId !== "string" || !studentId) throw new ApiError("حدّد الطالب", 400);
        removeStudentFromGroup(draft, section, studentId);
      } else {
        const values = body.value as Record<string, unknown>;
        const before = { name: section.name, courseName: section.courseName, courseCode: section.courseCode };
        if ("name" in values) section.name = cleanGroupName(values.name);
        if ("courseName" in values) {
          const courseName = cleanCourseName(values.courseName);
          if (!courseName) throw new ApiError("اسم المساق مطلوب", 400);
          section.courseName = courseName;
        }
        if ("courseCode" in values) {
          const courseCode = cleanCourseCode(values.courseCode);
          if (!courseCode) throw new ApiError("رقم المساق مطلوب", 400);
          section.courseCode = courseCode;
        }
        if ("capacity" in values) {
          const capacity = cleanCapacity(values.capacity);
          if (capacity < section.studentIds.length) throw new ApiError(`السعة لا تقل عن عدد الطلبة الحالي (${section.studentIds.length})`, 400);
          section.capacity = capacity;
        }
        const changes: string[] = [];
        if (section.name !== before.name) changes.push(`اسم المجموعة: «${section.name?.trim() || section.code}»`);
        if (section.courseName !== before.courseName) changes.push(`اسم المساق: «${section.courseName}»`);
        if (section.courseCode !== before.courseCode) changes.push(`رقم المساق: ${section.courseCode}`);
        if (changes.length > 0) {
          notifyStudents(draft, {
            section,
            studentIds: section.studentIds,
            kind: "group_update",
            title: "تحديث في بيانات مجموعتك",
            message: `حدّث المدرس بيانات المجموعة — ${changes.join("، ")}.`,
            senderUserId: guard.principal.kind === "user" ? guard.principal.user.id : null,
          });
        }
      }
    });
    const fresh = await getDatabase();
    const updated = fresh.sections.find((section) => section.id === id);
    return json({ ok: true, group: updated ? buildGroupViews(fresh, [updated], true)[0] : null, members: updated ? buildGroupMembers(fresh, updated) : [] });
  } catch (error) {
    return errorResponse(error, "تعذّر تعديل المجموعة");
  }
}
