/**
 * تقييم دلالي مُسنَد بالاسترجاع: يسترجع مقاطع من الصفحات المعتمدة (نص إجابة الطالب + مرساة المفهوم)
 * ويمرّرها مرجعاً للمقيّم الرباعي، ثم يلحق الاستشهادات الحقيقية ووصف المحرك بالنتيجة.
 */

import type { AnswerEvaluation, Concept, EduMasterDatabase, QuestionKind } from "@/types/edumaster";
import { evaluateHybrid, type AiOverride } from "@/lib/aiEngine";
import { approvedContextChunks, conceptInScope } from "@/lib/aiScope";
import { conceptAnchor, mergeHits, mergeRagMeta, retrieve, toCitations, type RetrievalResult } from "@/lib/ragEngine";
import { truncate } from "@/lib/text";

export interface RagEvaluateInput {
  concept: Concept;
  studentTexts: readonly string[];
  kind?: QuestionKind;
  override?: AiOverride | null;
  /** عدد المقاطع المرجعية التي تُمرَّر للمقيّم. */
  contextLimit?: number;
}

const DEFAULT_CONTEXT_LIMIT = 6;
const MIN_HITS_FOR_CONTEXT = 2;

export function prerequisiteTitlesOf(db: EduMasterDatabase, concept: Concept): string[] {
  return concept.prerequisites
    .map((id) => db.concepts.find((item) => item.id === id))
    .filter((item): item is Concept => item !== undefined && conceptInScope(db, item))
    .map((item) => item.title);
}

export async function evaluateWithRag(db: EduMasterDatabase, input: RagEvaluateInput): Promise<AnswerEvaluation> {
  const { concept } = input;
  const answer = input.studentTexts.join(" ").trim();
  const anchor = conceptAnchor(db, concept);

  /* الاسترجاعان مستقلان (تضمين الاستعلام شبكياً): يعملان معاً بدل الانتظار المتسلسل لخفض زمن التقييم. */
  const retrievals: RetrievalResult[] = await Promise.all([
    ...(answer ? [retrieve(db, { query: truncate(answer, 1500), expansion: anchor.expansion, conceptId: concept.id, topK: 4 }, input.override)] : []),
    retrieve(db, { query: anchor.query, expansion: anchor.expansion, conceptId: concept.id, topK: 4 }, input.override),
  ]);

  const hits = mergeHits(retrievals, input.contextLimit ?? DEFAULT_CONTEXT_LIMIT);
  const contextTexts =
    hits.length >= MIN_HITS_FOR_CONTEXT
      ? hits.map((hit) => hit.text)
      : approvedContextChunks(db, concept).map((chunk) => chunk.text);

  const evaluation = await evaluateHybrid(
    {
      concept,
      contextTexts,
      studentTexts: input.studentTexts,
      ...(input.kind ? { kind: input.kind } : {}),
      prerequisiteTitles: prerequisiteTitlesOf(db, concept),
    },
    input.override,
  );

  const retrievalWarnings = retrievals.flatMap((result) => result.warnings);
  return {
    ...evaluation,
    warnings: [...new Set([...evaluation.warnings, ...retrievalWarnings])],
    citations: toCitations(hits, 3),
    rag: mergeRagMeta(retrievals),
  };
}
