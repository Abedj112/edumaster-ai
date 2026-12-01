/**
 * /api/state — حالة النظام وإدارة القاعدة.
 *
 *  GET   ?view=summary (افتراضي) | full | qa | collection&name=<collection>
 *  POST  { "action": "reset" }                       إعادة بيانات الانطلاق
 *  PUT   <EduMasterDatabase>                         استبدال القاعدة كاملة بعد التحقق
 *  PATCH { collection, upsert?: [], remove?: [] }    إضافة/تعديل/حذف عناصر مجموعة
 *
 * الصلاحيات (src/lib/auth.ts):
 *  - GET summary: مدرس/ضمان جودة · GET full|collection|qa: ضمان الجودة فقط (+ الرمز البرمجي)،
 *    وحسابات المستخدمين (users) لا تظهر في أي عرض أبداً.
 *  - POST reset وPUT (إجراءان هدّامان يمسّان كل الحسابات المسجَّلة): ضمان الجودة (qa_admin) أو
 *    رمز EDUMASTER_ADMIN_TOKEN فقط؛ المدرس العادي ⇒ 403 حتى لا يمسح حسابات الطلبة.
 *  - PATCH: مدرس ضمن مساقاته فقط (أو الرمز).
 */

import { stateResetBody, statePatchBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { buildQualityAssurance } from "@/lib/analytics";
import { requireRole } from "@/lib/auth";
import { canManageCourse, type Access } from "@/lib/access";
import { errorMessage, fail, isRecord, json, readJsonBody, serverError } from "@/lib/http";
import { validateDatabase } from "@/lib/integrity";
import {
  buildSystemStatus,
  replaceDatabase,
  resetDatabase,
  updateDatabase,
} from "@/lib/db/storage";
import { COLLECTION_NAMES, type CollectionName, type EduMasterDatabase } from "@/types/edumaster";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** مجموعات لا تظهر في أي عرض (حسابات وتوكنات وسرّيات): الرسائل السرية والخاصة، الإشعارات، الأسئلة المجهولة، تسليمات الطلبة، وملاحظات خطط المدرس. */
const PRIVATE_COLLECTIONS = ["users", "classroomLinks", "confidentialMessages", "messages", "notifications", "anonQuestions", "assignmentSubmissions", "teacherPlans"] as const;

/** المجموعات التي يحقّ للمدرس (ضمن مساقاته) تعديلها خاماً؛ الرمز البرمجي وحده يعدّل الباقي. */
const USER_PATCHABLE_COLLECTIONS: ReadonlySet<CollectionName> = new Set<CollectionName>(["lectures", "chunks", "concepts", "questions"]);

function isCollectionName(value: unknown): value is CollectionName {
  return typeof value === "string" && (COLLECTION_NAMES as readonly string[]).includes(value);
}

/* ════════════════════ GET ════════════════════ */

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const params = request.nextUrl.searchParams;
    const view = params.get("view") ?? "summary";
    const guard = await requireRole(request, view === "summary" ? ["instructor", "qa_admin"] : ["qa_admin"]);
    if (!guard.ok) return guard.response;
    const database = guard.db;

    if (view === "summary") {
      return json(await buildSystemStatus(database));
    }

    if (view === "full") {
      const publicView: Record<string, unknown> = { ...database };
      for (const name of PRIVATE_COLLECTIONS) delete publicView[name];
      return json(publicView);
    }

    if (view === "collection") {
      const name = params.get("name");
      if (!isCollectionName(name)) {
        return fail(400, "اسم المجموعة غير صالح", { allowed: COLLECTION_NAMES });
      }
      const items = database[name];
      const limit = Math.min(Math.max(Number(params.get("limit") ?? items.length) || items.length, 1), 5000);
      const offset = Math.max(Number(params.get("offset") ?? 0) || 0, 0);
      return json({ name, total: items.length, offset, limit, items: items.slice(offset, offset + limit) });
    }

    if (view === "qa") {
      return json(database.qa);
    }

    return fail(400, "قيمة view غير معروفة", { allowed: ["summary", "full", "collection", "qa"] });
  } catch (error) {
    return serverError(500, "تعذّرت قراءة الحالة", error);
  }
}

/* ════════════════════ POST ════════════════════ */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["qa_admin"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!parseBody(body.value, stateResetBody).ok) {
    return fail(400, 'الإجراء غير معروف؛ المتاح: { "action": "reset" }');
  }

  try {
    const database = await resetDatabase();
    return json({ ok: true, action: "reset", status: await buildSystemStatus(database) });
  } catch (error) {
    return serverError(500, "فشلت إعادة التهيئة", error);
  }
}

/* ════════════════════ PUT ════════════════════ */

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["qa_admin"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  try {
    const replaced = await replaceDatabase(body.value);
    const report = validateDatabase(replaced);
    return json({ ok: true, revision: replaced.meta.revision, integrity: report });
  } catch (error) {
    return fail(400, "تعذّر استبدال القاعدة", errorMessage(error));
  }
}

/* ════════════════════ PATCH ════════════════════ */

class RejectedPatch extends Error {
  constructor(
    message: string,
    readonly details: unknown,
  ) {
    super(message);
  }
}

class ForbiddenPatch extends Error {}

/** المساق الذي يتبع له عنصر في مجموعة (أو null إن لم تكن المجموعة مرتبطة بمساق). */
function courseOfItem(db: EduMasterDatabase, collection: CollectionName, item: unknown): string | null {
  if (!isRecord(item)) return null;
  switch (collection) {
    case "courses":
      return typeof item.id === "string" ? item.id : null;
    case "sections":
    case "lectures":
    case "chunks":
    case "concepts":
    case "questions":
      return typeof item.courseId === "string" ? item.courseId : null;
    default:
      return null;
  }
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  const gate = parseBody(body.value, statePatchBody);
  if (!gate.ok) return gate.response;
  const collection = gate.data.collection;
  const upsert = (gate.data.upsert ?? []) as Array<{ id: string } & Record<string, unknown>>;
  const remove = gate.data.remove ?? [];
  if (upsert.length === 0 && remove.length === 0) {
    return fail(400, "لا توجد عمليات: أرسل upsert أو remove");
  }
  /* منع الترقية الأفقية: المدرس لا يكتب خاماً في الشعب (قوائم الطلبة/المدرس) ولا المساقات؛ هذه تُدار عبر مساراتها المخصّصة. */
  if (guard.principal.kind === "user" && !USER_PATCHABLE_COLLECTIONS.has(collection)) {
    return fail(403, "هذه المجموعة لا تُعدَّل عبر هذا المسار", { code: "collection_forbidden" });
  }

  const stats = { inserted: 0, updated: 0, removed: 0 };

  try {
    const result = await updateDatabase((draft) => {
      stats.inserted = 0;
      stats.updated = 0;
      stats.removed = 0;
      const baselineErrors = validateDatabase(draft).errors;

      const target = draft[collection] as Array<{ id: string }>;
      if (guard.principal.kind === "user") {
        const access: Access = { principal: guard.principal, db: draft };
        const touched = [
          ...target.filter((item) => (remove as string[]).includes(item.id) || upsert.some((entry) => entry.id === item.id)),
          ...upsert,
        ];
        for (const item of touched) {
          if (!canManageCourse(access, courseOfItem(draft, collection, item))) {
            throw new ForbiddenPatch("تعديل مجموعة أو عنصر خارج مساقاتك غير مسموح");
          }
        }
      }
      const removeSet = new Set<string>(remove);
      for (let index = target.length - 1; index >= 0; index--) {
        const item = target[index];
        if (item && removeSet.has(item.id)) {
          target.splice(index, 1);
          stats.removed += 1;
        }
      }

      for (const item of upsert) {
        const position = target.findIndex((existing) => existing.id === item.id);
        if (position >= 0) {
          target[position] = item;
          stats.updated += 1;
        } else {
          target.push(item);
          stats.inserted += 1;
        }
      }

      draft.qa = buildQualityAssurance(draft, new Date());
      const report = validateDatabase(draft);
      if (report.errors > baselineErrors) {
        throw new RejectedPatch("التعديل يكسر سلامة البيانات فلم يُحفظ", {
          errors: report.issues.filter((issue) => issue.severity === "error").slice(0, 25),
        });
      }
    });

    return json({ ok: true, collection, revision: result.meta.revision, ...stats });
  } catch (error) {
    if (error instanceof RejectedPatch) return fail(422, error.message, error.details);
    if (error instanceof ForbiddenPatch) return fail(403, error.message, { code: "not_your_course" });
    return serverError(500, "فشل التعديل", error);
  }
}
