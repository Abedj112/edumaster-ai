/**
 * أدوات الخريطة المعرفية: المفاهيم عقد، والمتطلبات السابقة حواف موجّهة
 * من المتطلب إلى المفهوم الذي يعتمد عليه. يجب أن تكون الخريطة بلا دورات.
 */

import type { Concept, ID } from "@/types/edumaster";

export interface KnowledgeGraphInfo {
  conceptCount: number;
  edgeCount: number;
  isAcyclic: boolean;
  /** ترتيب طوبولوجي (المتطلبات قبل التابعين)، فارغ إذا وُجدت دورة. */
  topologicalOrder: ID[];
  /** معرّفات المفاهيم العالقة في دورة (إن وُجدت). */
  cyclicConceptIds: ID[];
}

export function analyzeKnowledgeGraph(concepts: readonly Concept[]): KnowledgeGraphInfo {
  const known = new Set(concepts.map((concept) => concept.id));
  const indegree = new Map<ID, number>();
  const dependents = new Map<ID, ID[]>();
  let edgeCount = 0;

  for (const concept of concepts) {
    indegree.set(concept.id, 0);
    dependents.set(concept.id, []);
  }

  for (const concept of concepts) {
    for (const prerequisiteId of concept.prerequisites) {
      if (!known.has(prerequisiteId)) continue;
      edgeCount += 1;
      indegree.set(concept.id, (indegree.get(concept.id) ?? 0) + 1);
      dependents.get(prerequisiteId)?.push(concept.id);
    }
  }

  const queue: ID[] = concepts
    .filter((concept) => (indegree.get(concept.id) ?? 0) === 0)
    .map((concept) => concept.id);
  const order: ID[] = [];

  while (queue.length > 0) {
    const current = queue.shift() as ID;
    order.push(current);
    for (const next of dependents.get(current) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }

  const isAcyclic = order.length === concepts.length;
  const orderedSet = new Set(order);
  return {
    conceptCount: concepts.length,
    edgeCount,
    isAcyclic,
    topologicalOrder: isAcyclic ? order : [],
    cyclicConceptIds: isAcyclic
      ? []
      : concepts.filter((concept) => !orderedSet.has(concept.id)).map((concept) => concept.id),
  };
}

/** المفاهيم التي تعتمد مباشرةً على مفهوم معيّن. */
export function directDependents(concepts: readonly Concept[], conceptId: ID): Concept[] {
  return concepts.filter((concept) => concept.prerequisites.includes(conceptId));
}

/** كل المتطلبات السابقة (مباشرة وغير مباشرة) لمفهوم معيّن. */
export function allPrerequisites(concepts: readonly Concept[], conceptId: ID): Concept[] {
  const byId = new Map(concepts.map((concept) => [concept.id, concept]));
  const seen = new Set<ID>();
  const stack: ID[] = [...(byId.get(conceptId)?.prerequisites ?? [])];

  while (stack.length > 0) {
    const current = stack.pop() as ID;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(byId.get(current)?.prerequisites ?? []));
  }

  return [...seen].map((id) => byId.get(id)).filter((c): c is Concept => c !== undefined);
}
