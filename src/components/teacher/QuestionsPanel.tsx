"use client";

import { Check, CheckCheck, Lock, Pencil, RotateCcw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import RagEvidence from "@/components/RagEvidence";
import { readResult, useSession } from "@/components/session/SessionProvider";
import type { Bootstrap, BootstrapCourse, QuestionRow } from "@/components/teacher/types";
import { Button, Field, INPUT_CLASS, Spinner, useToast } from "@/components/ui";
import { BLOOM_LABELS, DIFFICULTY_LABELS, QUESTION_KIND_LABELS, REVIEW_STATUS_LABELS } from "@/lib/labels";
import { BLOOM_LEVELS, QUESTION_KINDS, REVIEW_STATUSES, type QuestionKind } from "@/types/edumaster";

const PAGE_SIZE = 40;

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-700 text-white",
  approved: "bg-emerald-700 text-white",
  rejected: "bg-red-700 text-white",
};

interface GenerateResponse {
  created: Array<{ id: string }>;
  engine: "ai" | "offline";
  provider: string | null;
  model: string | null;
  warnings: string[];
}

export default function QuestionsPanel({
  data,
  course,
  onChanged,
}: {
  data: Bootstrap;
  course: BootstrapCourse;
  onChanged: () => Promise<void>;
}) {
  const { apiFetch, writeBlocker } = useSession();
  const toast = useToast();
  const [rows, setRows] = useState<QuestionRow[] | null>(null);
  const [lectureFilter, setLectureFilter] = useState("");
  const [bloomFilter, setBloomFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const lectures = useMemo(() => data.lectures.filter((lecture) => lecture.courseId === course.id), [data, course.id]);

  const load = useCallback(async (): Promise<void> => {
    const response = await apiFetch(`/api/questions?courseId=${encodeURIComponent(course.id)}`);
    const result = await readResult<{ items: QuestionRow[] }>(response);
    if (result.ok && result.data) setRows(result.data.items);
    else toast.error(result.error ?? "تعذّر تحميل بنك الأسئلة");
  }, [apiFetch, course.id, toast]);

  useEffect(() => {
    setRows(null);
    setSelected(new Set());
    setVisible(PAGE_SIZE);
    void load();
  }, [load]);

  const filtered = useMemo(
    () =>
      (rows ?? []).filter(
        (row) =>
          (!lectureFilter || row.lectureId === lectureFilter) &&
          (!bloomFilter || row.bloomLevel === bloomFilter) &&
          (!statusFilter || row.reviewStatus === statusFilter),
      ),
    [rows, lectureFilter, bloomFilter, statusFilter],
  );

  const counts = useMemo(() => {
    const all = rows ?? [];
    return {
      total: all.length,
      pending: all.filter((row) => row.reviewStatus === "pending").length,
      approved: all.filter((row) => row.approved).length,
      published: all.filter((row) => row.published).length,
    };
  }, [rows]);

  async function act(row: QuestionRow, action: "approve" | "unapprove" | "reject" | "edit", text?: string): Promise<void> {
    setBusyId(row.id);
    try {
      const response = await apiFetch(`/api/questions/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, text }),
      });
      const result = await readResult<{ question: QuestionRow }>(response);
      if (!result.ok) {
        toast.error(result.error ?? "تعذّر تنفيذ الإجراء");
        return;
      }
      const messages = {
        approve: row.inScope ? "اعتُمد السؤال ونُشر للطلبة" : "اعتُمد السؤال (سيُنشر عند اعتماد نطاق صفحاته)",
        unapprove: "أُلغي اعتماد السؤال",
        reject: "رُفض السؤال",
        edit: "حُفظ التعديل — يلزم اعتماد السؤال من جديد",
      };
      toast.success(messages[action]);
      if (action === "edit") setEditing(null);
      await Promise.all([load(), onChanged()]);
    } finally {
      setBusyId(null);
    }
  }

  async function bulk(action: "approve" | "unapprove"): Promise<void> {
    const ids = filtered.filter((row) => selected.has(row.id)).map((row) => row.id);
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const response = await apiFetch("/api/questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ids.slice(0, 200), action }),
      });
      const result = await readResult<{ updated: number }>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر تنفيذ الإجراء الجماعي");
        return;
      }
      toast.success(action === "approve" ? `اعتُمد ${result.data.updated} سؤالاً` : `أُلغي اعتماد ${result.data.updated} سؤالاً`);
      setSelected(new Set());
      await Promise.all([load(), onChanged()]);
    } finally {
      setBulkBusy(false);
    }
  }

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const shown = filtered.slice(0, visible);
  const allShownSelected = shown.length > 0 && shown.every((row) => selected.has(row.id));

  return (
    <div className="space-y-6">
      <GeneratePanel rows={rows ?? []} onGenerated={async () => void (await Promise.all([load(), onChanged()]))} />

      <section aria-labelledby="bank-title">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="bank-title" className="text-lg font-extrabold text-ink-900">
            بنك الأسئلة ({filtered.length} من {counts.total})
          </h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="chip bg-amber-700 text-white">{counts.pending} بانتظار الاعتماد</span>
            <span className="chip bg-emerald-700 text-white">{counts.approved} معتمد</span>
            <span className="chip bg-brand-700 text-white">{counts.published} منشور للطلبة</span>
          </div>
        </div>

        <div className="card mb-3 grid gap-3 p-4 sm:grid-cols-3">
          <Field label="المحاضرة">
            <select className={INPUT_CLASS} value={lectureFilter} onChange={(event) => { setLectureFilter(event.target.value); setVisible(PAGE_SIZE); }}>
              <option value="">كل المحاضرات</option>
              {lectures.map((lecture) => (
                <option key={lecture.id} value={lecture.id}>
                  {lecture.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="مستوى بلوم">
            <select className={INPUT_CLASS} value={bloomFilter} onChange={(event) => { setBloomFilter(event.target.value); setVisible(PAGE_SIZE); }}>
              <option value="">كل المستويات</option>
              {BLOOM_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {BLOOM_LABELS[level]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="حالة الاعتماد">
            <select className={INPUT_CLASS} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setVisible(PAGE_SIZE); }}>
              <option value="">كل الحالات</option>
              {REVIEW_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {REVIEW_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={allShownSelected}
              onChange={() => setSelected(allShownSelected ? new Set() : new Set(shown.map((row) => row.id)))}
              className="h-4 w-4 rounded border-ink-300"
            />
            تحديد المعروض ({selected.size})
          </label>
          <Button small tone="success" busy={bulkBusy} disabled={selected.size === 0 || writeBlocker !== null} onClick={() => void bulk("approve")}>
            <CheckCheck className="h-3.5 w-3.5" aria-hidden />
            اعتماد المحدد
          </Button>
          <Button small tone="secondary" busy={bulkBusy} disabled={selected.size === 0 || writeBlocker !== null} onClick={() => void bulk("unapprove")}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            إلغاء اعتماد المحدد
          </Button>
        </div>

        {rows === null ? (
          <p className="card flex items-center justify-center gap-2 p-8 text-ink-500" role="status">
            <Spinner /> جارٍ التحميل…
          </p>
        ) : shown.length === 0 ? (
          <p className="card p-8 text-center text-ink-500">لا توجد أسئلة مطابقة للمرشحات.</p>
        ) : (
          <ul className="space-y-3">
            {shown.map((row) => (
              <li key={row.id} className="card p-4">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                    aria-label={`تحديد السؤال: ${row.text.slice(0, 40)}`}
                    className="mt-1.5 h-4 w-4 shrink-0 rounded border-ink-300"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className={`chip ${STATUS_STYLES[row.reviewStatus] ?? ""}`}>{REVIEW_STATUS_LABELS[row.reviewStatus]}</span>
                      {row.published ? <span className="chip bg-brand-700 text-white">منشور</span> : null}
                      {!row.inScope ? (
                        <span className="chip bg-ink-600 text-white">
                          <Lock className="h-3 w-3" aria-hidden />
                          خارج النطاق المعتمد
                        </span>
                      ) : null}
                      <span className="chip bg-ink-100 text-ink-700">{BLOOM_LABELS[row.bloomLevel]}</span>
                      <span className="chip bg-ink-100 text-ink-700">{QUESTION_KIND_LABELS[row.kind]}</span>
                      <span className="chip bg-ink-100 text-ink-700">{DIFFICULTY_LABELS[row.difficulty]}</span>
                      {row.generatedBy === "teacher" ? <span className="chip bg-violet-700 text-white">عدّله المدرس</span> : null}
                    </div>

                    {editing?.id === row.id ? (
                      <div>
                        <textarea
                          value={editing.text}
                          onChange={(event) => setEditing({ id: row.id, text: event.target.value })}
                          rows={3}
                          maxLength={600}
                          className={`${INPUT_CLASS} leading-7`}
                          aria-label="نص السؤال"
                        />
                        <div className="mt-2 flex gap-2">
                          <Button small tone="primary" busy={busyId === row.id} disabled={writeBlocker !== null || editing.text.trim().length < 12} onClick={() => void act(row, "edit", editing.text)}>
                            <Check className="h-3.5 w-3.5" aria-hidden />
                            حفظ
                          </Button>
                          <Button small tone="ghost" onClick={() => setEditing(null)}>
                            <X className="h-3.5 w-3.5" aria-hidden />
                            إلغاء
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="font-semibold leading-7 text-ink-900">{row.text}</p>
                    )}

                    <p className="mt-1.5 text-xs text-ink-500">
                      {row.conceptTitle} • {row.lectureTitle} • ص. <span className="ltr">{row.sourcePages.join("، ")}</span>
                    </p>
                    <RagEvidence
                      className="mt-2"
                      citations={row.citations}
                      rag={row.rag}
                      request={{ questionId: row.id, topK: 4 }}
                      title="أدلة RAG: الصفحات التي يستند إليها السؤال"
                    />
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                    {row.approved ? (
                      <Button small tone="secondary" busy={busyId === row.id} disabled={writeBlocker !== null} onClick={() => void act(row, "unapprove")}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                        إلغاء الاعتماد
                      </Button>
                    ) : (
                      <Button small tone="success" busy={busyId === row.id} disabled={writeBlocker !== null} onClick={() => void act(row, "approve")}>
                        <Check className="h-3.5 w-3.5" aria-hidden />
                        اعتماد
                      </Button>
                    )}
                    {row.reviewStatus !== "rejected" ? (
                      <Button small tone="ghost" disabled={busyId === row.id || writeBlocker !== null} onClick={() => void act(row, "reject")}>
                        <X className="h-3.5 w-3.5" aria-hidden />
                        رفض
                      </Button>
                    ) : null}
                    <Button small tone="ghost" disabled={writeBlocker !== null} onClick={() => setEditing({ id: row.id, text: row.text })}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      تعديل
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {filtered.length > visible ? (
          <div className="mt-4 text-center">
            <Button onClick={() => setVisible((value) => value + PAGE_SIZE)}>عرض المزيد ({filtered.length - visible} متبقٍ)</Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function GeneratePanel({ rows, onGenerated }: { rows: QuestionRow[]; onGenerated: () => Promise<void> }) {
  const { apiFetch, writeBlocker, info } = useSession();
  const toast = useToast();
  const [conceptId, setConceptId] = useState("");
  const [kinds, setKinds] = useState<Set<QuestionKind>>(new Set(QUESTION_KINDS));
  const [perKind, setPerKind] = useState(1);
  const [busy, setBusy] = useState(false);

  const concepts = useMemo(() => {
    const map = new Map<string, { id: string; title: string; lecture: string; inScope: boolean }>();
    for (const row of rows) {
      if (!map.has(row.conceptId)) map.set(row.conceptId, { id: row.conceptId, title: row.conceptTitle, lecture: row.lectureTitle, inScope: row.inScope });
    }
    return [...map.values()];
  }, [rows]);
  const eligible = concepts.filter((concept) => concept.inScope);
  const blocked = concepts.length - eligible.length;

  useEffect(() => {
    if (!eligible.some((concept) => concept.id === conceptId)) setConceptId(eligible[0]?.id ?? "");
  }, [eligible, conceptId]);

  async function generate(): Promise<void> {
    setBusy(true);
    try {
      const response = await apiFetch("/api/ai/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conceptId, kinds: [...kinds], perKind }),
      });
      const result = await readResult<GenerateResponse>(response);
      if (!result.ok || !result.data) {
        toast.error(result.error ?? "تعذّر توليد الأسئلة");
        return;
      }
      const engine = result.data.engine === "ai" ? `بالنموذج ${result.data.provider}` : "بالمحرك المحلي";
      toast.success(`وُلّد ${result.data.created.length} سؤالاً مسودّة ${engine} — بانتظار اعتمادك`);
      for (const warning of result.data.warnings.slice(0, 2)) toast.info(warning);
      await onGenerated();
    } finally {
      setBusy(false);
    }
  }

  function toggleKind(kind: QuestionKind): void {
    setKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }

  return (
    <section className="card p-5" aria-labelledby="gen-title">
      <h2 id="gen-title" className="mb-1 flex items-center gap-2 text-lg font-extrabold text-ink-900">
        <Sparkles className="h-5 w-5 text-violet-600" aria-hidden />
        توليد أسئلة إضافية من النطاق المعتمد
      </h2>
      <p className="mb-4 text-sm text-ink-500">
        يقتصر التوليد على مفاهيم تقع كل نقاطها داخل الصفحات التي اعتمدتها
        {blocked > 0 ? ` (${blocked} مفهوماً خارج النطاق غير متاح)` : ""}. الناتج مسودّات غير معتمدة.
        {info?.ai.mode === "ai" ? ` المحرك: ${info.ai.activeProvider}.` : " المحرك: المحلي الذكي (أضف مفتاحاً من الإعدادات لنموذج حقيقي)."}
      </p>
      {eligible.length === 0 ? (
        <p className="rounded-lg bg-amber-700 p-3 text-sm text-white">لا توجد مفاهيم داخل نطاق معتمد في هذا المساق. اعتمد نطاق إحدى المحاضرات أولاً من تبويب المحاضرات.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1.4fr_auto_auto] lg:items-end">
          <Field label="المفهوم">
            <select className={INPUT_CLASS} value={conceptId} onChange={(event) => setConceptId(event.target.value)}>
              {eligible.map((concept) => (
                <option key={concept.id} value={concept.id}>
                  {concept.title} — {concept.lecture}
                </option>
              ))}
            </select>
          </Field>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-ink-700">أنواع الأسئلة</legend>
            <div className="flex flex-wrap gap-3 pt-1.5">
              {QUESTION_KINDS.map((kind) => (
                <label key={kind} className="flex items-center gap-1.5 text-sm text-ink-700">
                  <input type="checkbox" checked={kinds.has(kind)} onChange={() => toggleKind(kind)} className="h-4 w-4 rounded border-ink-300" />
                  {QUESTION_KIND_LABELS[kind]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="لكل نوع">
            <select className={INPUT_CLASS} value={perKind} onChange={(event) => setPerKind(Number(event.target.value))}>
              {[1, 2, 3].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </Field>
          <Button tone="primary" busy={busy} disabled={!conceptId || kinds.size === 0 || writeBlocker !== null} title={writeBlocker ?? undefined} onClick={() => void generate()}>
            <Sparkles className="h-4 w-4" aria-hidden />
            توليد
          </Button>
        </div>
      )}
    </section>
  );
}
