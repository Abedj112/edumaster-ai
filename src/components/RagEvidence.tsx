"use client";

/**
 * درج «أدلة RAG» القابل للطي: يعرض المقاطع التي استُرجعت من الصفحات المعتمدة وسندت
 * الرد/التشخيص/السؤال، مع رقم الصفحة والفقرة ونسبة التطابق الدلالي وشارة المحرك
 * (Gemini 2.5 Flash + Embeddings أو Local Semantic RAG).
 * يقبل استشهادات جاهزة (من الخادم) أو طلباً كسولاً إلى /api/rag/retrieve عند أول فتح.
 */

import { BookOpenCheck, ChevronDown, Cpu, Database } from "lucide-react";
import { useCallback, useId, useState } from "react";

import { readResult, useSession } from "@/components/session/SessionProvider";
import type { Citation, RagMeta } from "@/types/edumaster";

export interface RagRequest {
  conceptId?: string;
  questionId?: string;
  query?: string;
  topK?: number;
}

interface RetrievePayload {
  rag: RagMeta;
  citations: Citation[];
  warnings?: string[];
}

export function EngineChip({ rag }: { rag: RagMeta | null | undefined }) {
  const hybrid = rag?.mode === "hybrid";
  return (
    <span
      className={`chip ltr ${hybrid ? "bg-violet-700 text-white" : "bg-ink-600 text-white"}`}
      title={hybrid ? "استرجاع هجين: BM25 + تضمينات Gemini" : "استرجاع محلي: BM25 عربي + توسيع المتطلبات"}
    >
      {hybrid ? <Cpu className="h-3 w-3" aria-hidden /> : <Database className="h-3 w-3" aria-hidden />}
      {rag?.label ?? "Local Semantic RAG"}
    </span>
  );
}

function percent(score: number): number {
  return Math.round(Math.min(1, Math.max(0, score)) * 100);
}

function barTone(value: number): string {
  if (value >= 65) return "bg-emerald-500";
  if (value >= 40) return "bg-amber-500";
  return "bg-ink-300";
}

export default function RagEvidence({
  citations,
  rag,
  request = null,
  title = "أدلة RAG",
  defaultOpen = false,
  className = "",
}: {
  citations?: readonly Citation[] | null;
  rag?: RagMeta | null;
  request?: RagRequest | null;
  title?: string;
  defaultOpen?: boolean;
  className?: string;
}) {
  const { apiFetch } = useSession();
  const regionId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState<RetrievePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = citations && citations.length > 0 ? { citations: [...citations], rag: rag ?? null } : loaded ? { citations: loaded.citations, rag: loaded.rag } : null;
  const requestKey = request ? JSON.stringify(request) : "";

  const load = useCallback(async (): Promise<void> => {
    if (!request) return;
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch("/api/rag/retrieve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      const result = await readResult<RetrievePayload>(response);
      if (result.ok && result.data) setLoaded(result.data);
      else setError(result.error ?? "تعذّر جلب الأدلة");
    } catch {
      setError("تعذّر جلب الأدلة");
    } finally {
      setLoading(false);
    }
    // requestKey يمثّل محتوى request
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch, requestKey]);

  function toggle(): void {
    const next = !open;
    setOpen(next);
    if (next && !ready && request && !loading) void load();
  }

  const count = ready?.citations.length ?? 0;
  if (!request && (!citations || citations.length === 0)) return null;

  return (
    <div className={`rounded-lg border border-ink-200 bg-ink-50/60 text-start ${className}`}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={regionId}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-100/70"
      >
        <BookOpenCheck className="h-3.5 w-3.5 text-brand-600" aria-hidden />
        <span>{title}</span>
        {count > 0 ? <span className="rounded-full bg-white px-1.5 text-[11px] text-ink-600">{count}</span> : null}
        <span className="ms-auto flex items-center gap-2">
          {ready ? <EngineChip rag={ready.rag} /> : null}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </span>
      </button>
      {open ? (
        <div id={regionId} className="border-t border-ink-200 px-3 py-2">
          {loading ? <p className="text-xs text-ink-500">جارٍ استرجاع المقاطع من الصفحات المعتمدة…</p> : null}
          {error ? <p className="text-xs text-red-700">{error}</p> : null}
          {ready && ready.citations.length === 0 ? <p className="text-xs text-ink-500">لا مقاطع ذات صلة ضمن الصفحات المعتمدة.</p> : null}
          {ready && ready.citations.length > 0 ? (
            <ul className="space-y-2">
              {ready.citations.map((citation) => {
                const value = percent(citation.relevanceScore);
                return (
                  <li key={`${citation.chunkId}-${citation.paragraph}-${citation.snippet.slice(0, 16)}`} className="rounded-md bg-white p-2 ring-1 ring-ink-100">
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="chip bg-brand-700 text-white">ص. {citation.pageNumber}</span>
                      <span className="chip bg-ink-600 text-white">فقرة {citation.paragraph}</span>
                      <span className="ms-auto flex items-center gap-1.5 text-ink-600">
                        تطابق دلالي
                        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink-100" aria-hidden>
                          <span className={`block h-full ${barTone(value)}`} style={{ width: `${value}%` }} />
                        </span>
                        <strong className="ltr w-9 text-ink-800">{value}%</strong>
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-ink-700">«{citation.snippet}»</p>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {loaded?.warnings && loaded.warnings.length > 0 ? <p className="mt-2 text-[11px] text-amber-700">{loaded.warnings[0]}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
