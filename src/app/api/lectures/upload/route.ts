/**
 * POST /api/lectures/upload  (multipart/form-data)
 *   file      ملف PDF أو PPTX أو DOCX أو TXT أو Markdown (حتى 15MB)
 *   courseId  معرّف المساق
 *   title?    عنوان المحاضرة (وإلا يُستنتج من الملف)
 *   chapter?  اسم الفصل
 *
 * يستخرج النص الحقيقي لكل صفحة، يرقّمها تراكمياً على مستوى المساق، يحلل المفاهيم
 * (بالذكاء الاصطناعي إن توفر مفتاح وإلا محلياً)، ويولّد أسئلة مسودّة غير معتمدة.
 * ترويسات اختيارية للمفتاح: x-ai-provider / x-ai-key / x-ai-model (لا تُخزَّن).
 */

import { uploadFields } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import { aiOverrideFromRequest, extractConceptsHybrid, extractPdfTextWithGemini } from "@/lib/aiEngine";
import { denyCourseWrite } from "@/lib/access";
import { requireRole } from "@/lib/auth";
import { DocumentError, MAX_UPLOAD_BYTES, extractDocument } from "@/lib/documents";
import { oversizeMessage } from "@/lib/uploadLimits";
import { errorMessage, fail, json, clientKey } from "@/lib/http";
import { notifyCourseStudents } from "@/lib/messages";
import { IngestError, commitIngest, cumulativePages, planIngest, type IngestFileInfo, type IngestSummary } from "@/lib/ingest";
import { validateDatabase } from "@/lib/integrity";
import { deleteLectureFile, saveLectureFile } from "@/lib/lectureFiles";
import { sanitizePostgresText, sanitizePostgresValue } from "@/lib/postgresText";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDatabase, updateDatabase } from "@/lib/db/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

class RejectedUpload extends Error {
  constructor(
    message: string,
    readonly details: unknown,
  ) {
    super(message);
  }
}

function formString(form: FormData, name: string): string {
  const value = form.get(name);
  /* حقول النموذج تُنظَّف من \u0000 وأنصاف أزواج Unicode قبل أن تصل إلى عنوان المحاضرة أو أي استعلام. */
  return typeof value === "string" ? sanitizePostgresText(value).trim() : "";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;

  const limit = checkRateLimit(`upload:${clientKey(request)}`, 12, 60_000);
  if (!limit.allowed) return fail(429, `طلبات رفع كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_BYTES + 512 * 1024) {
    return fail(413, oversizeMessage(declared), { code: "too_large" });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "الطلب يجب أن يكون multipart/form-data");
  }

  const file = form.get("file");
  if (!(file instanceof File)) return fail(400, "الحقل file مطلوب (ملف PDF أو TXT أو MD)");
  const fields = parseBody({ courseId: formString(form, "courseId"), title: formString(form, "title"), chapter: formString(form, "chapter") }, uploadFields);
  if (!fields.ok) return fields.response;
  const courseId = fields.data.courseId;
  const forbidden = denyCourseWrite(guard, courseId);
  if (forbidden) return forbidden;
  if (file.size > MAX_UPLOAD_BYTES) {
    return fail(413, oversizeMessage(file.size), { code: "too_large" });
  }

  let lectureIdForCleanup: string | null = null;
  let stage: "extract" | "analyze" | "save" = "extract";
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const override = aiOverrideFromRequest(request);
    const doc = sanitizePostgresValue(
      await extractDocument(file.name || "lecture", bytes, file.type || undefined, {
        pdfFallback: (pdfBytes) => extractPdfTextWithGemini(pdfBytes, override),
      }),
    );
    stage = "analyze";

    const info: IngestFileInfo = {
      fileName: sanitizePostgresText(file.name || "").trim() || "lecture",
      sizeBytes: file.size,
      title: formString(form, "title") || null,
      chapter: formString(form, "chapter") || null,
    };

    const snapshot = await getDatabase();
    const plan = planIngest(snapshot, courseId, info, doc.detectedTitle);
    /* الأصل يُحفظ أولاً ليظهر في العارض؛ يُحذف إن فشل حفظ المحاضرة. */
    const storedOriginal = await saveLectureFile(plan.lectureId, bytes, doc.format);
    info.storedOriginal = storedOriginal;
    lectureIdForCleanup = storedOriginal ? plan.lectureId : null;

    /* مخرجات الذكاء الاصطناعي (مفاهيم، مقاطع، أسئلة مقترحة) قد تحمل محارف مرفوضة في PostgreSQL فتُنظَّف قبل commitIngest. */
    const result = sanitizePostgresValue(
      await extractConceptsHybrid(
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
      ),
    );

    let summary: IngestSummary | null = null;
    stage = "save";
    const saved = await updateDatabase((draft) => {
      const baselineErrors = validateDatabase(draft).errors;
      summary = commitIngest(draft, plan, doc, info, result, new Date());
      /* إشعار طلبة المدرس في هذا المساق بالمادة الجديدة (تظهر في سجله أيضاً). */
      if (guard.principal.kind === "user") {
        const added = (summary as IngestSummary).lecture;
        notifyCourseStudents(draft, {
          teacherId: guard.principal.user.teacherId,
          courseId,
          kind: "lecture_update",
          title: `مادة جديدة: ${added.title}`,
          message: `أضاف المدرس مادة جديدة إلى المساق: «${added.title}»${added.chapter ? ` (${added.chapter})` : ""}. ستظهر لك مفاهيمها بعد أن يعتمد المدرس نطاق صفحاتها.`,
          senderUserId: guard.principal.user.id,
        });
      }
      const report = validateDatabase(draft);
      if (report.errors > baselineErrors) {
        throw new RejectedUpload("المحاضرة المحلَّلة تكسر سلامة البيانات فلم تُحفظ", {
          errors: report.issues.filter((issue) => issue.severity === "error").slice(0, 20),
        });
      }
    });

    if (!summary) return fail(500, "فشل غير متوقع أثناء الحفظ");
    const done: IngestSummary = summary;
    return json(
      {
        ok: true,
        revision: saved.meta.revision,
        lecture: done.lecture,
        conceptCount: done.conceptCount,
        questionCount: done.questionCount,
        chunkCount: done.chunkCount,
        engine: done.lecture.analysis?.engine ?? result.engine,
        warnings: done.warnings,
        scopeNote: "المحاضرة مرفوعة لكن نطاقها غير معتمد بعد: اعتمد نطاق الصفحات ليظهر محتواها للطلبة.",
      },
      201,
    );
  } catch (error) {
    if (lectureIdForCleanup) await deleteLectureFile(lectureIdForCleanup);
    if (error instanceof DocumentError) return fail(error.status, error.message);
    if (error instanceof IngestError) return fail(error.status, error.message);
    if (error instanceof RejectedUpload) return fail(422, error.message, error.details);
    console.error(`[EduMaster] فشل رفع المحاضرة (مرحلة: ${stage}):`, errorMessage(error));
    if (stage === "save") return fail(503, "تعذّر حفظ المحاضرة في قاعدة البيانات (تحقق من اتصال DATABASE_URL ثم أعد المحاولة).", errorMessage(error));
    if (stage === "extract") return fail(500, "تعذّرت قراءة الملف على الخادم. أعد المحاولة، أو ارفعه بصيغة أخرى (TXT/Markdown).", errorMessage(error));
    return fail(500, "فشل تحليل المحاضرة بعد قراءتها. أعد المحاولة بعد قليل.", errorMessage(error));
  }
}
