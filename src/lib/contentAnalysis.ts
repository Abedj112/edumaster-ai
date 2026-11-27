/**
 * المحلل المحلي للمحاضرات (Smart Offline): يحوّل صفحات نصية إلى
 *   - مقاطع PageChunk مرتبطة برقم الصفحة التراكمي (وحدة RAG)،
 *   - مفاهيم Concept بنقاط رئيسة، مستوى بلوم، صعوبة، ربط بمخرجات التعلم (CLO)،
 *     ومتطلبات سابقة من المفاهيم الموجودة في المساق.
 *
 * لا يحتاج أي مفتاح أو اتصال. كل المخرجات حتمية لنفس المدخلات.
 * يُستخدم أيضاً كاحتياطي عند فشل محرك الذكاء في aiEngine.ts.
 */

import type {
  BloomLevel,
  CLO,
  Concept,
  Difficulty,
  ID,
  KeyPoint,
  PageChunk,
} from "@/types/edumaster";
import { hashString } from "@/lib/random";
import {
  TfIdfModel,
  contentStems,
  cosine,
  countWords,
  estimateTokens,
  normalizeArabic,
  splitSentences,
  stem,
  tokenize,
  truncate,
  uniqueBy,
} from "@/lib/text";

/* ════════════════════ الأنواع ════════════════════ */

export interface AnalysisPage {
  /** رقم الصفحة التراكمي على مستوى المساق. */
  page: number;
  text: string;
}

export interface AnalysisInput {
  courseId: ID;
  lectureId: ID;
  chapter: string;
  pages: readonly AnalysisPage[];
  clos: readonly CLO[];
  /** مفاهيم المساق الموجودة قبل هذه المحاضرة (لاستنتاج المتطلبات وبناء المشتتات). */
  existingConcepts: readonly Concept[];
  /** بادئة معرّفات المفاهيم الجديدة، مثل "ds-u6". */
  conceptIdPrefix: string;
  /** رقم أول مفهوم جديد (الافتراضي 1)؛ يُستخدم عند دمج مفاهيم محرك الذكاء مع المحلي. */
  conceptIndexStart?: number;
}

export interface AnalysisOutput {
  chunks: PageChunk[];
  concepts: Concept[];
  warnings: string[];
}

interface Paragraph {
  page: number;
  text: string;
  heading: { level: number; title: string } | null;
}

interface Section {
  title: string;
  startPage: number;
  paragraphs: Paragraph[];
}

/* ════════════════════ العناوين والفقرات ════════════════════ */

const CHAPTER_WORD = /^(?:الفصل|الباب|الوحدة|المحور|الدرس|المحاضرة|chapter|section|unit|lecture|part|module)\b/i;
const NUMBERED_HEADING = /^(\d+(?:\.\d+){0,3})[.)\-:]?\s+(\S.*)$/;
const BULLET = /^[-*•▪◦]\s+|^\d+[)\-]\s+/;
const TERMINAL = /[.!؟?،؛:;,]$/;

function parseHeading(line: string): { level: number; title: string } | null {
  const trimmed = line.trim();
  const markdown = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
  if (markdown) return { level: (markdown[1] ?? "#").length, title: (markdown[2] ?? "").trim() };

  if (trimmed.length > 90 || trimmed.includes("\n")) return null;
  if (CHAPTER_WORD.test(trimmed) && !/[.!؟?]$/.test(trimmed)) return { level: 1, title: trimmed };

  const numbered = NUMBERED_HEADING.exec(trimmed);
  if (numbered && !/[.!؟?،؛]$/.test(trimmed) && countWords(trimmed) <= 12) {
    return { level: Math.min(4, (numbered[1] ?? "1").split(".").length + 1), title: (numbered[2] ?? "").trim() };
  }
  return null;
}

function looksLikePlainHeading(text: string, next: string | undefined): boolean {
  if (text.includes("\n") || text.length > 70 || text.length < 4) return false;
  if (TERMINAL.test(text) || BULLET.test(text)) return false;
  if (!next || next.length < 70) return false;
  return countWords(text) <= 8;
}

function toParagraphs(pages: readonly AnalysisPage[]): Paragraph[] {
  const result: Paragraph[] = [];
  for (const page of pages) {
    const blocks = page.text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
    blocks.forEach((block, index) => {
      const lines = block.split("\n");
      const first = lines[0] ?? "";
      const headingFirst = parseHeading(first);
      if (headingFirst && lines.length > 1) {
        result.push({ page: page.page, text: first, heading: headingFirst });
        const rest = lines.slice(1).join("\n").trim();
        if (rest) result.push({ page: page.page, text: rest, heading: null });
        return;
      }
      const heading = parseHeading(block);
      if (heading) {
        result.push({ page: page.page, text: block, heading });
        return;
      }
      if (looksLikePlainHeading(block, blocks[index + 1])) {
        result.push({ page: page.page, text: block, heading: { level: 2, title: block } });
        return;
      }
      result.push({ page: page.page, text: block, heading: null });
    });
  }
  return result;
}

/* ════════════════════ المقاطع (RAG) ════════════════════ */

const CHUNK_TARGET = 900;
const CHUNK_MIN = 220;

function stripHeadingMarks(text: string): string {
  return text.replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/\s*#+\s*$/gm, "");
}

export function buildPageChunks(args: {
  courseId: ID;
  lectureId: ID;
  pages: readonly AnalysisPage[];
}): PageChunk[] {
  const drafts: Array<{ page: number; order: number; text: string }> = [];

  for (const page of args.pages) {
    const paragraphs = stripHeadingMarks(page.text)
      .split(/\n{2,}/)
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const pieces: string[] = [];
    for (const paragraph of paragraphs) {
      if (paragraph.length <= CHUNK_TARGET * 1.3) {
        pieces.push(paragraph);
        continue;
      }
      let current = "";
      for (const sentence of paragraph.split(/(?<=[.!?؟؛])\s+/u)) {
        if (current !== "" && (current + " " + sentence).length > CHUNK_TARGET) {
          pieces.push(current);
          current = sentence;
        } else {
          current = current === "" ? sentence : `${current} ${sentence}`;
        }
      }
      if (current !== "") pieces.push(current);
    }

    const merged: string[] = [];
    for (const piece of pieces) {
      const last = merged[merged.length - 1];
      if (last !== undefined && (last.length < CHUNK_MIN || piece.length < CHUNK_MIN) && last.length + piece.length < CHUNK_TARGET) {
        merged[merged.length - 1] = `${last} ${piece}`;
      } else {
        merged.push(piece);
      }
    }
    merged.forEach((text, index) => drafts.push({ page: page.page, order: index + 1, text }));
  }

  const model = new TfIdfModel(drafts.map((draft) => contentStems(draft.text)));
  return drafts.map((draft) => ({
    id: `${args.lectureId}-p${draft.page}-c${draft.order}`,
    courseId: args.courseId,
    lectureId: args.lectureId,
    page: draft.page,
    order: draft.order,
    text: draft.text,
    keywords: surfaceKeywords(draft.text, model, 6),
    conceptIds: [],
    tokenEstimate: estimateTokens(draft.text),
    embedding: null,
  }));
}

/** كلمات سطحية مطبَّعة (بدون «ال» التعريف) لأعلى الحدود وزناً، بترتيب ظهورها. */
export function surfaceKeywords(text: string, model: TfIdfModel, limit: number): string[] {
  const tokens = tokenize(text);
  const scored = new Map<string, { surface: string; weight: number; first: number }>();
  tokens.forEach((token, index) => {
    const base = stem(token);
    const surface = /^ال.{3,}/.test(token) ? token.slice(2) : token;
    const weight = model.weight(base);
    const existing = scored.get(base);
    if (!existing) scored.set(base, { surface, weight, first: index });
    else existing.weight += weight * 0.35;
  });
  return [...scored.values()]
    .sort((a, b) => b.weight - a.weight || a.first - b.first)
    .slice(0, limit)
    .map((entry) => entry.surface);
}

/* ════════════════════ تقسيم المحاضرة إلى أقسام ════════════════════ */

const MAX_CONCEPTS = 10;
const MIN_SECTION_CHARS = 260;

function headingSections(paragraphs: Paragraph[]): Section[] | null {
  const headings = paragraphs.filter((paragraph) => paragraph.heading);
  if (headings.length === 0) return null;

  const levels = [...new Set(headings.map((paragraph) => paragraph.heading?.level ?? 1))].sort((a, b) => a - b);
  let usable = levels;
  const topLevel = levels[0] ?? 1;
  const topCount = headings.filter((paragraph) => paragraph.heading?.level === topLevel).length;
  // عنوان واحد في الأعلى مع عناوين أدنى: هو عنوان المحاضرة لا مفهوم.
  if (levels.length >= 2 && topCount === 1) usable = levels.slice(1);
  const conceptLevel = usable[0] ?? topLevel;

  const sections: Section[] = [];
  let current: Section | null = null;
  for (const paragraph of paragraphs) {
    const level = paragraph.heading?.level;
    if (paragraph.heading && level !== undefined && level <= conceptLevel && level >= conceptLevel) {
      current = { title: paragraph.heading.title, startPage: paragraph.page, paragraphs: [] };
      sections.push(current);
      continue;
    }
    if (paragraph.heading && level !== undefined && level < conceptLevel) {
      current = null; // عنوان المحاضرة/الفصل: يفصل ولا يُحسب مفهوماً
      continue;
    }
    const body: Paragraph = paragraph.heading
      ? { ...paragraph, text: paragraph.heading.title, heading: null }
      : paragraph;
    if (current === null) {
      current = { title: "", startPage: paragraph.page, paragraphs: [] };
      sections.push(current);
    }
    current.paragraphs.push(body);
  }
  return sections;
}

function topicSections(paragraphs: Paragraph[], model: TfIdfModel): Section[] {
  const body = paragraphs.map((paragraph) => ({
    ...paragraph,
    text: paragraph.heading ? paragraph.heading.title : paragraph.text,
    heading: null,
  }));
  const vectors = body.map((paragraph) => model.vector(contentStems(paragraph.text)));
  const sections: Section[] = [];
  let current: Section = { title: "", startPage: body[0]?.page ?? 1, paragraphs: [] };
  let size = 0;

  body.forEach((paragraph, index) => {
    const previous = vectors[index - 1];
    const here = vectors[index];
    const similarity = previous && here ? cosine(previous, here) : 1;
    if (current.paragraphs.length > 0 && ((size >= 900 && similarity < 0.07) || size >= 3200)) {
      sections.push(current);
      current = { title: "", startPage: paragraph.page, paragraphs: [] };
      size = 0;
    }
    current.paragraphs.push(paragraph);
    size += paragraph.text.length;
  });
  if (current.paragraphs.length > 0) sections.push(current);
  return sections;
}

function sectionText(section: Section): string {
  return section.paragraphs.map((paragraph) => paragraph.text).join("\n");
}

function mergeSections(sections: Section[]): Section[] {
  let merged = sections.filter((section) => section.paragraphs.length > 0);

  // ادمج الأقسام القصيرة في السابق (أو في التالي إن كان أولها).
  let changed = true;
  while (changed && merged.length > 1) {
    changed = false;
    for (let i = 0; i < merged.length; i++) {
      const section = merged[i];
      if (!section || sectionText(section).length >= MIN_SECTION_CHARS) continue;
      const target = i > 0 ? merged[i - 1] : merged[i + 1];
      if (!target) continue;
      if (i > 0) {
        target.paragraphs.push(...(section.title ? [{ page: section.startPage, text: section.title, heading: null }] : []), ...section.paragraphs);
      } else {
        target.paragraphs.unshift(...section.paragraphs);
        if (section.title && !target.title) target.title = section.title;
        target.startPage = section.startPage;
      }
      merged.splice(i, 1);
      changed = true;
      break;
    }
  }

  // اختصر العدد: ادمج أقصر قسمين متجاورين حتى لا يتجاوز الحد.
  while (merged.length > MAX_CONCEPTS) {
    let bestIndex = 0;
    let bestSize = Number.POSITIVE_INFINITY;
    for (let i = 0; i < merged.length - 1; i++) {
      const size = sectionText(merged[i] as Section).length + sectionText(merged[i + 1] as Section).length;
      if (size < bestSize) {
        bestSize = size;
        bestIndex = i;
      }
    }
    const left = merged[bestIndex] as Section;
    const right = merged[bestIndex + 1] as Section;
    left.paragraphs.push(...(right.title ? [{ page: right.startPage, text: right.title, heading: null }] : []), ...right.paragraphs);
    merged.splice(bestIndex + 1, 1);
  }
  merged = merged.filter((section) => section.paragraphs.length > 0);
  return merged;
}

/* ════════════════════ بلوم والصعوبة ════════════════════ */

const BLOOM_CUES: Record<BloomLevel, RegExp> = {
  remember: /(تعريف|يعرف|تعرف|يسمي|تسمي|يقصد|اذكر|عدد|مصطلح|define|definition|list|term|called|known as)/g,
  understand: /(يشرح|يوضح|يفسر|يعني|توضيح|شرح|وصف|يلخص|explain|describe|summar|means|overview)/g,
  apply: /(تطبيق|يطبق|احسب|نفذ|استخدم|خطوات|خوارزميه|كود|برمجه|معادله|مثال محلول|apply|implement|compute|calculate|algorithm|code|procedure|steps|sql|query)/g,
  analyze: /(قارن|مقارنه|الفرق بين|يحلل|تحليل|بينما|في المقابل|مقابل|compare|versus|\bvs\b|analy|trade-?off|difference|contrast)/g,
  evaluate: /(يقيم|تقييم|افضل|مفاضله|يبرر|معيار|معايير|اختيار المناسب|evaluate|assess|justify|criteria|best|choose|select)/g,
  create: /(يصمم|تصميم|ابن|بناء نموذج|يطور|خطه|يبتكر|design|create|develop|construct|build|plan|propose)/g,
};

export function detectBloom(text: string): { level: BloomLevel; strength: number } {
  const normalized = normalizeArabic(text);
  let best: BloomLevel = "understand";
  let bestCount = 0;
  const counts = {} as Record<BloomLevel, number>;
  for (const level of Object.keys(BLOOM_CUES) as BloomLevel[]) {
    const count = (normalized.match(BLOOM_CUES[level]) ?? []).length;
    counts[level] = count;
    // الأفعال الأعلى معرفياً تُرجَّح قليلاً عند التعادل.
    const weight = level === "remember" ? 0.8 : level === "understand" ? 0.9 : 1;
    if (count * weight > bestCount) {
      best = level;
      bestCount = count * weight;
    }
  }
  return { level: best, strength: bestCount };
}

export function detectDifficulty(text: string, model: TfIdfModel): Difficulty {
  const sentences = splitSentences(text, 8);
  const stems = contentStems(text);
  if (sentences.length === 0 || stems.length === 0) return "medium";

  const averageLength = sentences.reduce((sum, sentence) => sum + countWords(sentence), 0) / sentences.length;
  const weights = [...new Set(stems)].map((term) => model.weight(term)).sort((a, b) => a - b);
  const medianWeight = weights[Math.floor(weights.length / 2)] ?? 1;
  const rareRatio = weights.filter((weight) => weight > medianWeight * 1.25).length / weights.length;
  const technical = /(\d|[=<>(){}[\]]|o\(|sql|select)/i.test(text) ? 1 : 0;

  const score = 0.5 * Math.min(1, averageLength / 28) + 0.3 * rareRatio + 0.2 * technical;
  if (score >= 0.62) return "hard";
  if (score < 0.4) return "easy";
  return "medium";
}

/* ════════════════════ ربط المخرجات (CLO) ════════════════════ */

export function matchClos(
  text: string,
  bloom: BloomLevel,
  clos: readonly CLO[],
  model: TfIdfModel,
): { cloIds: ID[]; bloom: BloomLevel; score: number } {
  if (clos.length === 0) return { cloIds: [], bloom, score: 0 };
  const conceptVector = model.vector(contentStems(text));
  const ranked = clos
    .map((clo) => {
      const similarity = cosine(conceptVector, model.vector(contentStems(clo.text)));
      return { clo, similarity, total: similarity + (clo.bloomLevel === bloom ? 0.1 : 0) };
    })
    .sort((a, b) => b.total - a.total);

  const best = ranked[0];
  if (!best) return { cloIds: [], bloom, score: 0 };

  if (best.similarity < 0.02) {
    const sameBloom = clos.find((clo) => clo.bloomLevel === bloom) ?? clos[0];
    return { cloIds: sameBloom ? [sameBloom.id] : [], bloom, score: 0 };
  }

  const picked = [best.clo.id];
  const second = ranked[1];
  if (second && second.similarity >= 0.1 && second.total >= best.total * 0.8) picked.push(second.clo.id);
  return { cloIds: picked, bloom, score: best.similarity };
}

/* ════════════════════ النقاط الرئيسة ════════════════════ */

const DEFINITION_PATTERN =
  /(\sهو\s|\sهي\s|\sهما\s|يعرف|تعرف|يسمي|تسمي|يقصد|يعني|عباره عن|نوع من|\bis a\b|\bis an\b|\brefers? to\b|defined as|\bmeans\b|\bare\b)/;
const EXAMPLE_MARKER = /(مثال|مثلا|لنفترض|تخيل|فرضا|for example|for instance|e\.g|suppose)/;

interface SentenceCandidate {
  text: string;
  page: number;
  paragraphIndex: number;
  indexInParagraph: number;
  stems: string[];
}

function cleanSentence(sentence: string): string {
  return sentence.replace(BULLET, "").replace(/\s+/g, " ").trim();
}

function shorten(sentence: string, max: number): string {
  if (sentence.length <= max) return sentence;
  const cut = sentence.slice(0, max);
  const clause = Math.max(cut.lastIndexOf("،"), cut.lastIndexOf(","), cut.lastIndexOf(";"), cut.lastIndexOf("؛"));
  if (clause > max * 0.55) return `${cut.slice(0, clause).trim()}.`;
  return truncate(sentence, max);
}

function collectSentences(section: Section): SentenceCandidate[] {
  const candidates: SentenceCandidate[] = [];
  section.paragraphs.forEach((paragraph, paragraphIndex) => {
    splitSentences(paragraph.text, 22).forEach((raw, indexInParagraph) => {
      const text = cleanSentence(raw);
      if (text.length < 22) return;
      candidates.push({ text, page: paragraph.page, paragraphIndex, indexInParagraph, stems: contentStems(text) });
    });
  });
  return candidates;
}

function scoreSentence(candidate: SentenceCandidate, model: TfIdfModel, titleStems: ReadonlySet<string>): number {
  const unique = [...new Set(candidate.stems)];
  if (unique.length === 0) return 0;
  const weightSum = unique.reduce((sum, term) => sum + model.weight(term), 0);
  let score = weightSum / Math.sqrt(unique.length + 4);

  const normalized = normalizeArabic(candidate.text);
  if (DEFINITION_PATTERN.test(` ${normalized} `)) score *= 1.35;
  if (candidate.indexInParagraph === 0) score *= 1.15;
  if (candidate.paragraphIndex === 0) score *= 1.1;
  if (unique.some((term) => titleStems.has(term))) score *= 1.1;
  if (EXAMPLE_MARKER.test(normalized)) score *= 0.75;
  if (candidate.text.length < 35) score *= 0.7;
  if (candidate.text.length > 300) score *= 0.8;
  return score;
}

function makeLabel(text: string, model: TfIdfModel, conceptTitle: string): string {
  const normalized = normalizeArabic(text);
  const definition = /^(.{3,40}?)\s(?:هو|هي|هما|يعرف|تعرف|يسمي|تسمي|يعني|عباره عن|is|are|refers to|means)\s/i.exec(normalized);
  if (definition) {
    const subjectWords = countWords(definition[1] ?? "") || 3;
    const subject = text.split(/\s+/).slice(0, subjectWords).join(" ").replace(/[^\p{L}\p{N}+#\s]/gu, "").trim();
    if (subject.length >= 3 && subject.length <= 40) return subject;
  }

  const words = text
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}+#]/gu, ""))
    .filter(Boolean);
  const isContent = (word: string): boolean => tokenize(word).length > 0 && normalizeArabic(word).length >= 3;
  const weightOf = (word: string): number => {
    const token = tokenize(word)[0];
    return token ? model.weight(stem(token)) : 0;
  };

  let bestIndex = -1;
  let bestWeight = 0;
  words.forEach((word, index) => {
    if (!isContent(word) || normalizeArabic(word).length < 4) return;
    const weight = weightOf(word);
    if (weight > bestWeight) {
      bestWeight = weight;
      bestIndex = index;
    }
  });
  if (bestIndex < 0) return truncate(conceptTitle, 40);

  const next = words[bestIndex + 1];
  const previous = words[bestIndex - 1];
  const phrase =
    next && isContent(next)
      ? [words[bestIndex], next]
      : previous && isContent(previous)
        ? [previous, words[bestIndex]]
        : [words[bestIndex]];
  const label = phrase.join(" ").trim();
  return label.length >= 3 ? truncate(label, 40) : truncate(conceptTitle, 40);
}

const PROBE_TEMPLATES: ReadonlyArray<(label: string) => string> = [
  (label) => `هل يمكنك أن توضح لي «${label}» بكلماتك؟`,
  (label) => `لم أفهم «${label}» جيداً؛ كيف يعمل ولماذا هو مهم؟`,
  (label) => `ما الذي يميّز «${label}»؟ هل لديك مثال يوضحه؟`,
];

function selectKeyPoints(
  candidates: readonly SentenceCandidate[],
  model: TfIdfModel,
  titleStems: ReadonlySet<string>,
  want: number,
): SentenceCandidate[] {
  const ranked = candidates
    .map((candidate) => ({ candidate, score: scoreSentence(candidate, model, titleStems) }))
    .sort((a, b) => b.score - a.score);

  const chosen: SentenceCandidate[] = [];
  for (const { candidate } of ranked) {
    if (chosen.length >= want) break;
    const vector = model.vector(candidate.stems);
    const redundant = chosen.some((other) => cosine(vector, model.vector(other.stems)) > 0.6);
    if (!redundant) chosen.push(candidate);
  }
  return chosen.sort((a, b) => a.page - b.page || a.paragraphIndex - b.paragraphIndex || a.indexInParagraph - b.indexInParagraph);
}

/** يجد المقطع الذي يحوي الجملة (أو أقرب مقطع في نفس الصفحة). */
export function findChunkForText(chunks: readonly PageChunk[], page: number, text: string): PageChunk | null {
  const samePage = chunks.filter((chunk) => chunk.page === page);
  if (samePage.length === 0) return null;
  const needle = normalizeArabic(text).replace(/\s+/g, " ").slice(0, 60);
  const direct = samePage.find((chunk) => normalizeArabic(chunk.text).replace(/\s+/g, " ").includes(needle));
  if (direct) return direct;
  const stems = new Set(contentStems(text));
  let best = samePage[0] ?? null;
  let bestOverlap = -1;
  for (const chunk of samePage) {
    const overlap = contentStems(chunk.text).filter((term) => stems.has(term)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = chunk;
    }
  }
  return best;
}

/* ════════════════════ المتطلبات والأسئلة التمهيدية ════════════════════ */

export function inferPrerequisites(
  text: string,
  pool: readonly Concept[],
  limit = 2,
): ID[] {
  const stems = new Set(contentStems(text));
  const scored = pool
    .map((concept) => {
      const titleStems = [...new Set(contentStems(concept.title).filter((term) => term.length >= 3))];
      if (titleStems.length === 0) return { id: concept.id, coverage: 0 };
      const hits = titleStems.filter((term) => stems.has(term)).length;
      return { id: concept.id, coverage: hits / titleStems.length };
    })
    .filter((entry) => entry.coverage >= 0.5)
    .sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id));
  return scored.slice(0, limit).map((entry) => entry.id);
}

export function buildCheckQuestion(
  title: string,
  correct: string,
  distractorPool: readonly string[],
  seed: string,
): Concept["checkQuestion"] {
  const correctText = shorten(correct, 150);
  const distractors = uniqueBy(
    distractorPool.map((text) => shorten(text, 150)).filter((text) => text !== correctText),
    (text) => text,
  ).slice(0, 3);

  const generic = [
    `«${title}» لا يُذكر في هذه المحاضرة إطلاقاً.`,
    `لا توجد أي علاقة بين النقاط التي وردت في «${title}».`,
    `يتعارض «${title}» مع كل ما ورد في بقية المحاضرة.`,
  ];
  for (const text of generic) {
    if (distractors.length >= 3) break;
    distractors.push(text);
  }

  const answerIndex = hashString(seed) % (distractors.length + 1);
  const options = [...distractors];
  options.splice(answerIndex, 0, correctText);
  return { prompt: `أي العبارات التالية صحيحة عن «${title}»؟`, options, answerIndex };
}

function pickExample(section: Section): string | null {
  const sentences = collectSentences(section);
  for (let i = 0; i < sentences.length; i++) {
    const sentence = sentences[i];
    if (!sentence || !EXAMPLE_MARKER.test(normalizeArabic(sentence.text))) continue;
    const next = sentences[i + 1];
    const combined = sentence.text.length < 70 || /[:：]$/.test(sentence.text) ? `${sentence.text} ${next?.text ?? ""}` : sentence.text;
    return shorten(combined.trim(), 280);
  }
  return null;
}

/* ════════════════════ العنوان عند غياب العناوين ════════════════════ */

function inferTitle(section: Section, model: TfIdfModel): string {
  const text = sectionText(section);
  const tokens = tokenize(text);
  const counts = new Map<string, { surface: string; count: number }>();
  for (const token of tokens) {
    const base = stem(token);
    const surface = /^ال.{3,}/.test(token) ? token : token;
    const entry = counts.get(base);
    if (entry) entry.count += 1;
    else counts.set(base, { surface, count: 1 });
  }
  const top = [...counts.entries()]
    .map(([base, entry]) => ({ ...entry, weight: entry.count * model.weight(base) }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 2)
    .map((entry) => entry.surface);
  return top.length === 0 ? "موضوع عام" : top.join(" و");
}

/* ════════════════════ المحلل الرئيس ════════════════════ */

export function analyzeLectureOffline(input: AnalysisInput): AnalysisOutput {
  const warnings: string[] = [];
  const pages = input.pages.filter((page) => page.text.trim().length > 0);
  const chunks = buildPageChunks({ courseId: input.courseId, lectureId: input.lectureId, pages });
  if (pages.length === 0) {
    return { chunks, concepts: [], warnings: ["لا توجد صفحات نصية قابلة للتحليل."] };
  }

  const paragraphs = toParagraphs(pages);
  const bodyModel = new TfIdfModel(paragraphs.map((paragraph) => contentStems(paragraph.text)));

  let sections = headingSections(paragraphs);
  if (sections === null || sections.filter((section) => section.paragraphs.length > 0).length === 0) {
    sections = topicSections(paragraphs, bodyModel);
    warnings.push("لم تُكتشف عناوين واضحة؛ قُسّمت المحاضرة إلى مفاهيم حسب تغيّر الموضوع.");
  }
  let finalSections = mergeSections(sections);
  if (finalSections.length === 1 && finalSections[0] && sectionText(finalSections[0]).length > 3600) {
    finalSections = mergeSections(topicSections(paragraphs, bodyModel));
  }

  const sectionTokens = finalSections.map((section) => contentStems(sectionText(section)));
  const cloStems = input.clos.map((clo) => contentStems(clo.text));
  const model = new TfIdfModel([...sectionTokens, ...cloStems, ...input.existingConcepts.map((concept) => contentStems(`${concept.title} ${concept.keyPoints.map((point) => point.text).join(" ")}`))]);
  const sentenceModel = new TfIdfModel(finalSections.flatMap((section) => collectSentences(section).map((sentence) => sentence.stems)).concat(sectionTokens));

  const concepts: Concept[] = [];
  const allKeyTexts: string[] = [];
  const draftKeyTexts: string[][] = [];
  let withoutExample = 0;

  finalSections.forEach((section, index) => {
    const text = sectionText(section);
    const title = (section.title || inferTitle(section, model)).replace(/^[\d.\s)\-:]+/, "").trim() || inferTitle(section, model);
    const titleStems = new Set(contentStems(title));
    const candidates = collectSentences(section);
    const wantPoints = Math.min(5, Math.max(3, Math.ceil(candidates.length / 4)));
    let selected = selectKeyPoints(candidates, sentenceModel, titleStems, wantPoints);

    if (selected.length === 0) {
      const fallbackText = shorten(cleanSentence(text), 260);
      const page = section.paragraphs[0]?.page ?? section.startPage;
      selected = [{ text: fallbackText, page, paragraphIndex: 0, indexInParagraph: 0, stems: contentStems(fallbackText) }];
      warnings.push(`القسم «${truncate(title, 30)}» قصير جداً فاعتُمدت جملة واحدة كنقطة رئيسة.`);
    }

    const conceptId = `${input.conceptIdPrefix}-${(input.conceptIndexStart ?? 1) + index}`;
    const keyPoints: KeyPoint[] = selected.map((candidate, pointIndex) => {
      const chunk = findChunkForText(chunks, candidate.page, candidate.text);
      const pointText = shorten(candidate.text, 260);
      const label = makeLabel(pointText, sentenceModel, title);
      return {
        id: `${conceptId}-p${pointIndex + 1}`,
        label,
        text: pointText,
        keywords: surfaceKeywords(pointText, sentenceModel, 6),
        page: candidate.page,
        probe: (PROBE_TEMPLATES[pointIndex % PROBE_TEMPLATES.length] ?? PROBE_TEMPLATES[0] as (label: string) => string)(label),
        chunkId: chunk?.id ?? `${input.lectureId}-p${candidate.page}-c1`,
      };
    });

    const bloomDetected = detectBloom(text);
    const clo = matchClos(text, bloomDetected.level, input.clos, model);
    const cloBloom = input.clos.find((item) => item.id === clo.cloIds[0])?.bloomLevel;
    const bloomLevel: BloomLevel = bloomDetected.strength >= 2 || !cloBloom ? bloomDetected.level : cloBloom;

    const pool = [...input.existingConcepts, ...concepts];
    const prerequisites = inferPrerequisites(text, pool);

    const example = pickExample(section);
    if (!example) withoutExample += 1;
    const definitional = keyPoints.find((point) => DEFINITION_PATTERN.test(` ${normalizeArabic(point.text)} `));
    const firstPoint = keyPoints[0] as KeyPoint;

    const concept: Concept = {
      id: conceptId,
      courseId: input.courseId,
      lectureId: input.lectureId,
      title: truncate(title, 80),
      chapter: input.chapter,
      page: Math.min(section.startPage, ...keyPoints.map((point) => point.page)),
      cloIds: clo.cloIds,
      bloomLevel,
      difficulty: detectDifficulty(text, sentenceModel),
      prerequisites,
      keyPoints,
      studentQuestion: `يا معلّم، لم أفهم «${truncate(title, 60)}» في المحاضرة. هل تشرحه لي بأبسط ما يمكن؟`,
      simpleExplanation: (definitional ?? firstPoint).text,
      example: example ?? `لم تذكر المحاضرة مثالاً صريحاً لهذا المفهوم؛ استند إلى النقاط الرئيسة (ص. ${firstPoint.page}) لبناء مثال.`,
      checkQuestion: { prompt: "", options: [], answerIndex: 0 },
    };
    concepts.push(concept);
    draftKeyTexts.push(keyPoints.map((point) => point.text));
    allKeyTexts.push(...keyPoints.map((point) => point.text));
  });

  // أسئلة التحقق: المشتتات من نقاط مفاهيم أخرى (المحاضرة أولاً ثم المساق).
  const courseTexts = input.existingConcepts.flatMap((concept) => concept.keyPoints.map((point) => point.text));
  concepts.forEach((concept, index) => {
    const own = draftKeyTexts[index] ?? [];
    const others = draftKeyTexts.flatMap((texts, other) => (other === index ? [] : texts.slice(0, 1)));
    const pool = [...others, ...draftKeyTexts.flatMap((texts, other) => (other === index ? [] : texts.slice(1))), ...courseTexts].filter(
      (text) => !own.includes(text),
    );
    concept.checkQuestion = buildCheckQuestion(concept.title, concept.simpleExplanation, pool, `${concept.id}:check`);
  });

  // اربط المقاطع بالمفاهيم.
  for (const concept of concepts) {
    const chunkIds = new Set(concept.keyPoints.map((point) => point.chunkId));
    for (const chunk of chunks) {
      if (chunkIds.has(chunk.id)) chunk.conceptIds = [...new Set([...chunk.conceptIds, concept.id])];
    }
  }

  if (withoutExample > 0) {
    warnings.push(`${withoutExample} مفهوم بلا مثال صريح في المحاضرة؛ ينصح بمراجعته قبل اعتماد أسئلة التطبيق.`);
  }
  return { chunks, concepts, warnings };
}
