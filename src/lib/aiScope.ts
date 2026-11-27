/**
 * قفل النطاق لمسارات الذكاء الاصطناعي: لا يُولَّد سؤال ولا يُقيَّم شرح إلا
 * من نص المقاطع المعتمدة من المدرس لمفهوم داخل النطاق المعتمد.
 */

import type { Concept, EduMasterDatabase, PageChunk } from "@/types/edumaster";
import { isConceptInApprovedScope, isPageApproved } from "@/lib/scope";

export function conceptInScope(db: EduMasterDatabase, concept: Concept): boolean {
  return isConceptInApprovedScope(concept, db.lectures);
}

/** مقاطع النطاق المعتمد التي تخص صفحات المفهوم (مرجع التوليد والتقييم). */
export function approvedContextChunks(db: EduMasterDatabase, concept: Concept): PageChunk[] {
  const pages = new Set(concept.keyPoints.map((point) => point.page));
  pages.add(concept.page);
  const keyChunkIds = new Set(concept.keyPoints.map((point) => point.chunkId));
  return db.chunks
    .filter(
      (chunk) =>
        chunk.courseId === concept.courseId &&
        (keyChunkIds.has(chunk.id) || pages.has(chunk.page)) &&
        isPageApproved(db.lectures, chunk.courseId, chunk.page),
    )
    .sort((a, b) => a.page - b.page || a.order - b.order);
}

export const OUT_OF_SCOPE_MESSAGE =
  "هذا المفهوم خارج الصفحات التي اعتمدها المدرس؛ لا يمكن التوليد أو التقييم عليه قبل اعتماد نطاقه.";
