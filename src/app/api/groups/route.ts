/**
 * GET  /api/groups
 *   المدرس      → مجموعاته مع أكواد الانضمام + المساقات التي يحق له إنشاء مجموعة فيها.
 *   الطالب      → المجموعات المنضم إليها (بلا أكواد).
 *   ضمان الجودة → كل المجموعات للقراءة (بلا أكواد).
 * POST /api/groups  { courseName, name?, capacity?, courseId? }  (المدرس فقط) → ينشئ مجموعة ويولّد كود انضمام.
 *   courseName: اسم المساق كما يكتبه المدرس. رقم المساق (course.code) يُولَّد تلقائياً بصيغة CRS-NNNN فريدة، ويُعاد في
 *   استجابة المجموعة (courseCode). إن وُجد في قسمه مساق بالاسم نفسه يُعاد استعماله (مجموعة ثانية لنفس المساق) فيبقى رمزه.
 *   courseCode اختياري ولا تُرسله الواجهة (يُقبل لعملاء الـ API القدامى فقط). courseId اختياري (مساق موجود).
 */

import { groupCreateBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { requireAuth, requireRole } from "@/lib/auth";
import { clientKey, errorMessage, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { cleanCapacity, cleanCourseCode, cleanCourseName, cleanGroupName, createGroup, creatableCourses } from "@/lib/groups";
import { buildGroupViews } from "@/lib/groupViews";
import { errorResponse, guardedUpdate } from "@/lib/mutate";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase } from "@/lib/db/storage";
import { isTeacherRole } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  try {
    const { principal, db } = guard;
    if (principal.kind === "token") return json({ ok: true, groups: buildGroupViews(db, db.sections.filter((section) => !section.deletedAt), true), creatableCourses: [] });
    const user = principal.user;
    if (user.role === "student") {
      const mine = db.sections.filter((section) => !section.deletedAt && section.studentIds.includes(user.studentId ?? ""));
      const hidden = new Set(db.students.find((item) => item.id === user.studentId)?.hiddenSectionIds ?? []);
      return json({ ok: true, groups: buildGroupViews(db, mine, false, true, hidden), creatableCourses: [] });
    }
    if (isTeacherRole(user.role)) {
      const teacher = db.teachers.find((item) => item.id === user.teacherId);
      const mine = db.sections.filter((section) => section.teacherId === user.teacherId && !section.deletedAt);
      return json({
        ok: true,
        groups: buildGroupViews(db, mine, true),
        creatableCourses: creatableCourses(db, teacher).map((course) => ({ id: course.id, code: course.code, name: course.name })),
      });
    }
    return json({ ok: true, groups: buildGroupViews(db, db.sections.filter((section) => !section.deletedAt), false), creatableCourses: [] });
  } catch (error) {
    return fail(500, "تعذّر تحميل المجموعات", errorMessage(error));
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  if (guard.principal.kind !== "user") return fail(403, "إنشاء المجموعات لحساب المدرس فقط");
  const limit = checkRateLimit(`group-create:${guard.principal.user.id}:${clientKey(request)}`, 30, 60 * 60_000);
  if (!limit.allowed) return fail(429, "أنشأت مجموعات كثيرة خلال وقت قصير، حاول لاحقاً");

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, groupCreateBody);
  if (!gate.ok) return gate.response;
  const courseId = typeof body.value.courseId === "string" && body.value.courseId ? body.value.courseId : undefined;
  const teacherId = guard.principal.user.teacherId;
  if (!teacherId) return fail(403, "حسابك غير مرتبط بسجل مدرس");

  try {
    const name = cleanGroupName(body.value.name);
    const capacity = cleanCapacity(body.value.capacity);
    const courseName = cleanCourseName(body.value.courseName);
    const courseCode = cleanCourseCode(body.value.courseCode);
    if (!courseName) return fail(400, "اكتب اسم المساق");
    const { value, revision } = await guardedUpdate((draft) => structuredClone(createGroup(draft, teacherId, { ...(courseId ? { courseId } : {}), name, capacity, courseName, courseCode })));
    const fresh = await getDatabase();
    return json({ ok: true, revision, group: buildGroupViews(fresh, [value], true)[0] }, 201);
  } catch (error) {
    return errorResponse(error, "تعذّر إنشاء المجموعة");
  }
}
