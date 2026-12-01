/**
 * غلاف موحّد لتعديلات القاعدة من مسارات المدرس:
 * يقارن أخطاء السلامة قبل/بعد التعديل ويرفض (422) أي تعديل يزيدها،
 * ويعيد حساب لوحة الجودة بعد كل تعديل ناجح.
 */

import type { NextResponse } from "next/server";

import type { EduMasterDatabase } from "@/types/edumaster";
import { buildQualityAssurance } from "@/lib/analytics";
import { errorMessage, fail } from "@/lib/http";
import { validateDatabase } from "@/lib/integrity";
import { updateDatabase, type UpdateOptions } from "@/lib/db/storage";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function guardedUpdate<T>(
  mutator: (draft: EduMasterDatabase) => T,
  options: { recomputeQa?: boolean } & UpdateOptions = {},
): Promise<{ value: T; revision: number }> {
  let value: T | undefined;
  const { recomputeQa, removableNotificationIds, archiveTeacherClearedIds, removableAnonQuestionIds, removableConfidentialIds, archivePayloads } = options;
  const saved = await updateDatabase((draft) => {
    const baseline = validateDatabase(draft).errors;
    value = mutator(draft);
    if (recomputeQa !== false) draft.qa = buildQualityAssurance(draft, new Date());
    const report = validateDatabase(draft);
    if (report.errors > baseline) {
      throw new ApiError("التعديل يكسر سلامة البيانات فلم يُحفظ", 422, {
        errors: report.issues.filter((issue) => issue.severity === "error").slice(0, 15),
      });
    }
  }, { removableNotificationIds, archiveTeacherClearedIds, removableAnonQuestionIds, removableConfidentialIds, archivePayloads });
  return { value: value as T, revision: saved.meta.revision };
}

export function errorResponse(error: unknown, fallback: string): NextResponse {
  if (error instanceof ApiError) return fail(error.status, error.message, error.details);
  return fail(500, fallback, errorMessage(error));
}
