/**
 * /api/integrations/classroom  (للمدرسين فقط)
 *
 * GET                       ← حالة التكامل: الوضع (google | bridge)، مساقات Classroom، شعبك، آخر مزامنة، السجل.
 * GET ?course=<classroomId> ← معاينة قائمة الطلبة ومواد المحاضرات لمساق Classroom.
 * GET ?action=connect       ← بدء ربط Google (وضع google فقط): إعادة توجيه إلى شاشة موافقة Google.
 * POST { action: "import_students", classroomCourseId, sectionId }
 * POST { action: "import_lecture",  classroomCourseId, materialId, courseId }   ← مسودة محاضرة (نطاقها غير معتمد)
 * POST { action: "disconnect" }                                                 ← إلغاء ربط Google وحذف رموزه
 *
 * الوضع google يتطلب GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET؛ وإلا يعمل «الجسر التفاعلي» بكتالوج ثابت.
 */

import { classroomBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { aiOverrideFromRequest, extractConceptsHybrid } from "@/lib/aiEngine";
import { denyCourseWrite, teacherSectionIds, visibleSectionIds } from "@/lib/access";
import { requireRole, type Principal } from "@/lib/auth";
import {
  ClassroomError,
  accessTokenFor,
  bridgeProvider,
  buildAuthUrl,
  classroomMode,
  googleProvider,
  importStudentsInto,
  lastSyncAt,
  type ClassroomProvider,
} from "@/lib/classroom";
import type { ExtractedDocument } from "@/lib/documents";
import { fail, isRecord, json, readJsonBody } from "@/lib/http";
import { IngestError, commitIngest, cumulativePages, planIngest } from "@/lib/ingest";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import { newId } from "@/lib/nour";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";
import type { ClassroomSyncLog, EduMasterDatabase, ID } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

const MAX_LOGS = 200;
const VISIBLE_LOGS = 20;

function userIdOf(principal: Principal): ID | null {
  return principal.kind === "user" ? principal.user.id : null;
}

function actorNameOf(principal: Principal): string {
  return principal.kind === "user" ? principal.user.displayName : "رمز الإدارة";
}

function mySections(db: EduMasterDatabase, principal: Principal): Set<ID> {
  if (principal.kind === "token") return new Set(db.sections.map((section) => section.id));
  return teacherSectionIds(db, principal.user.teacherId);
}

function pushLog(draft: EduMasterDatabase, log: ClassroomSyncLog): void {
  draft.classroomSyncs.push(log);
  if (draft.classroomSyncs.length > MAX_LOGS) draft.classroomSyncs.splice(0, draft.classroomSyncs.length - MAX_LOGS);
}

function visibleLogs(db: EduMasterDatabase, principal: Principal): ClassroomSyncLog[] {
  const sections = mySections(db, principal);
  const me = userIdOf(principal);
  return db.classroomSyncs
    .filter((log) => (me !== null && log.userId === me) || (log.sectionId !== null && sections.has(log.sectionId)) || principal.kind === "token")
    .sort((a, b) => b.at.localeCompare(a.at));
}

type ProviderResult =
  | { ok: true; provider: ClassroomProvider; connected: boolean; googleEmail: string | null }
  | { ok: false; needsConnect: boolean; message: string; status: number };

async function resolveProvider(db: EduMasterDatabase, principal: Principal): Promise<ProviderResult> {
  if (classroomMode() === "off") return { ok: false, needsConnect: false, message: "تكامل Google Classroom غير مفعّل على هذا الخادم (يلزم ضبط GOOGLE_CLIENT_ID وGOOGLE_CLIENT_SECRET)", status: 409 };
  if (classroomMode() === "bridge") return { ok: true, provider: bridgeProvider(), connected: true, googleEmail: null };
  const me = userIdOf(principal);
  const link = me ? db.classroomLinks.find((item) => item.userId === me) : undefined;
  if (!link) return { ok: false, needsConnect: true, message: "اربط حساب Google لعرض مساقات Classroom", status: 409 };
  try {
    const { accessToken, update } = await accessTokenFor(link);
    if (update) {
      await updateDatabase((draft) => {
        const stored = draft.classroomLinks.find((item) => item.id === link.id);
        if (stored) {
          stored.tokenCipher = update.tokenCipher;
          stored.accessExpiresAt = update.accessExpiresAt;
        }
      });
    }
    return { ok: true, provider: googleProvider(accessToken), connected: true, googleEmail: link.googleEmail };
  } catch (error) {
    if (error instanceof ClassroomError) return { ok: false, needsConnect: error.status === 409 || error.status === 403, message: error.message, status: error.status };
    throw error;
  }
}

function sectionsView(db: EduMasterDatabase, ids: ReadonlySet<ID>) {
  return db.sections
    .filter((section) => ids.has(section.id))
    .map((section) => {
      const course = db.courses.find((item) => item.id === section.courseId);
      return {
        id: section.id,
        code: section.code,
        courseId: section.courseId,
        courseCode: course?.code ?? "",
        courseName: course?.name ?? "",
        enrolled: section.studentIds.length,
        capacity: section.capacity,
      };
    });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const { db, principal } = guard;
  const params = request.nextUrl.searchParams;
  const action = params.get("action");

  if (action === "connect") {
    const me = userIdOf(principal);
    if (classroomMode() !== "google") return fail(400, "ربط Google غير مُفعَّل: لا توجد مفاتيح GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET");
    if (!me) return fail(403, "الربط يتطلب حساب مدرس");
    return new NextResponse(null, { status: 302, headers: { Location: buildAuthUrl(request, me), "Cache-Control": "no-store" } });
  }

  const resolved = await resolveProvider(db, principal);
  const base = {
    mode: classroomMode(),
    googleConfigured: classroomMode() === "google",
    sections: sectionsView(db, mySections(db, principal)),
    courseOptions: db.courses
      .filter((course) => db.sections.some((section) => section.courseId === course.id && mySections(db, principal).has(section.id)))
      .map((course) => ({ id: course.id, code: course.code, name: course.name })),
    logs: visibleLogs(db, principal).slice(0, VISIBLE_LOGS),
    lastSyncAt: lastSyncAt(visibleLogs(db, principal)),
  };

  const courseParam = params.get("course");
  if (courseParam) {
    if (!resolved.ok) return fail(resolved.status, resolved.message);
    try {
      const [students, materials] = await Promise.all([resolved.provider.listStudents(courseParam), resolved.provider.listMaterials(courseParam)]);
      return json({
        students,
        materials: materials.map((item) => ({ id: item.id, title: item.title, description: item.description, pages: item.pages.length, updatedAt: item.updatedAt })),
      });
    } catch (error) {
      if (error instanceof ClassroomError) return fail(error.status, error.message);
      return fail(500, "تعذّر قراءة بيانات Classroom");
    }
  }

  if (!resolved.ok) {
    return json({ ...base, connected: false, needsConnect: resolved.needsConnect, courses: [], providerError: resolved.needsConnect ? null : resolved.message, connectUrl: "/api/integrations/classroom?action=connect" });
  }
  try {
    const courses = await resolved.provider.listCourses();
    return json({ ...base, connected: true, needsConnect: false, googleEmail: resolved.googleEmail, courses, providerError: null });
  } catch (error) {
    const message = error instanceof ClassroomError ? error.message : "تعذّر قراءة مساقات Classroom";
    return json({ ...base, connected: true, needsConnect: false, googleEmail: resolved.googleEmail, courses: [], providerError: message });
  }
}

function requiredString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const { db, principal } = guard;

  const limit = checkRateLimit(`classroom:${userIdOf(principal) ?? "token"}`, 30, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "جسم الطلب يجب أن يكون كائناً");
  const gate = parseBody(body.value, classroomBody);
  if (!gate.ok) return gate.response;
  const action = requiredString(body.value.action);

  if (action === "disconnect") {
    const me = userIdOf(principal);
    if (!me) return fail(403, "يتطلب حساب مدرس");
    await updateDatabase((draft) => {
      draft.classroomLinks = draft.classroomLinks.filter((link) => link.userId !== me);
    });
    return json({ ok: true });
  }

  if (action !== "import_students" && action !== "import_lecture") return fail(400, "action غير معروف (import_students | import_lecture | disconnect)");
  const classroomCourseId = requiredString(body.value.classroomCourseId);
  if (!classroomCourseId) return fail(400, "الحقل classroomCourseId مطلوب");

  const resolved = await resolveProvider(db, principal);
  if (!resolved.ok) return fail(resolved.status, resolved.message, { needsConnect: resolved.needsConnect });
  const provider = resolved.provider;

  try {
    const catalog = await provider.listCourses();
    const classroomCourse = catalog.find((course) => course.id === classroomCourseId);
    const classroomCourseName = classroomCourse?.name ?? classroomCourseId;

    if (action === "import_students") {
      const sectionId = requiredString(body.value.sectionId);
      if (!sectionId) return fail(400, "الحقل sectionId مطلوب");
      if (!visibleSectionIds(guard).has(sectionId)) return fail(403, "هذه الشعبة ليست من شعبك");
      const roster = await provider.listStudents(classroomCourseId);
      if (roster.length === 0) return fail(422, "قائمة الطلبة في Classroom فارغة");

      const saved = await guardedUpdate((draft) => {
        const now = new Date();
        const result = importStudentsInto(draft, sectionId, roster, now);
        const section = draft.sections.find((item) => item.id === sectionId);
        const log: ClassroomSyncLog = {
          id: newId("sync"),
          userId: userIdOf(principal),
          actorName: actorNameOf(principal),
          provider: provider.kind,
          action: "import_students",
          classroomCourseId,
          classroomCourseName,
          externalRef: null,
          sectionId,
          courseId: section?.courseId ?? null,
          lectureId: null,
          created: result.created,
          matched: result.matched,
          skipped: result.skipped,
          message: `استيراد ${roster.length} طالباً: ${result.created} جديد، ${result.matched} مطابَق، ${result.skipped} متجاوَز`,
          at: now.toISOString(),
        };
        pushLog(draft, log);
        return { result, log };
      });
      return json({ ok: true, ...saved.value.result, log: saved.value.log, revision: saved.revision }, 201);
    }

    /* ───── import_lecture ───── */
    const materialId = requiredString(body.value.materialId);
    const courseId = requiredString(body.value.courseId);
    if (!materialId) return fail(400, "الحقل materialId مطلوب");
    if (!courseId) return fail(400, "الحقل courseId مطلوب (مساق EduMaster الهدف)");
    const forbidden = denyCourseWrite(guard, courseId);
    if (forbidden) return forbidden;

    const already = db.classroomSyncs.find(
      (log) =>
        log.action === "import_lecture" &&
        log.classroomCourseId === classroomCourseId &&
        log.externalRef === materialId &&
        log.lectureId !== null &&
        db.lectures.some((lecture) => lecture.id === log.lectureId),
    );
    if (already) return fail(409, "هذه المادة مستوردة سابقاً كمحاضرة؛ احذف المحاضرة أولاً إن أردت إعادة الاستيراد");

    const materials = await provider.listMaterials(classroomCourseId);
    const material = materials.find((item) => item.id === materialId);
    if (!material) return fail(404, "المادة غير موجودة في هذا المساق");
    const pages = material.pages.map((text) => text.trim()).filter((text) => text.length > 0);
    if (pages.length === 0) return fail(422, "المادة بلا نص قابل للاستيراد (الملفات المرفقة من Drive لا تُقرأ)");

    const doc: ExtractedDocument = {
      format: "md",
      pages: pages.map((text, index) => ({ page: index + 1, text })),
      warnings: [`مستوردة من Classroom: «${classroomCourseName}» (${provider.kind === "bridge" ? "الجسر التفاعلي" : "Google"})`],
      detectedTitle: material.title,
    };
    const info = {
      fileName: `classroom-${material.id}.md`.slice(0, 120),
      sizeBytes: Buffer.byteLength(pages.join("\n\n"), "utf8"),
      title: material.title,
      chapter: null,
    };
    const snapshot = await getDatabase();
    const plan = planIngest(snapshot, courseId, info, doc.detectedTitle);
    const extraction = await extractConceptsHybrid(
      {
        courseId: plan.courseId,
        courseName: plan.courseName,
        lectureId: plan.lectureId,
        chapter: plan.chapter,
        pages: cumulativePages(plan, doc),
        clos: plan.clos,
        existingConcepts: plan.existingConcepts,
        conceptIdPrefix: plan.conceptIdPrefix,
      },
      aiOverrideFromRequest(request),
    );

    const saved = await guardedUpdate((draft) => {
      const now = new Date();
      const summary = commitIngest(draft, plan, doc, info, extraction, now);
      const log: ClassroomSyncLog = {
        id: newId("sync"),
        userId: userIdOf(principal),
        actorName: actorNameOf(principal),
        provider: provider.kind,
        action: "import_lecture",
        classroomCourseId,
        classroomCourseName,
        externalRef: materialId,
        sectionId: null,
        courseId,
        lectureId: summary.lecture.id,
        created: 1,
        matched: 0,
        skipped: 0,
        message: `مسودة محاضرة «${summary.lecture.title}»: ${summary.conceptCount} مفاهيم، ${summary.questionCount} سؤالاً مسودّة`,
        at: now.toISOString(),
      };
      pushLog(draft, log);
      return { summary, log };
    });
    return json(
      {
        ok: true,
        lecture: saved.value.summary.lecture,
        conceptCount: saved.value.summary.conceptCount,
        questionCount: saved.value.summary.questionCount,
        engine: saved.value.summary.lecture.analysis?.engine ?? extraction.engine,
        log: saved.value.log,
        revision: saved.revision,
        scopeNote: "المحاضرة مسودّة: اعتمد نطاق الصفحات والأسئلة من تبويب المحاضرات ليراها الطلبة.",
      },
      201,
    );
  } catch (error) {
    if (error instanceof ClassroomError) return fail(error.status, error.message);
    if (error instanceof IngestError) return fail(error.status, error.message);
    if (error instanceof ApiError) return fail(error.status, error.message, error.details);
    return errorResponse(error, "فشلت المزامنة مع Classroom");
  }
}
