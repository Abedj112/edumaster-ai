"use client";

/**
 * نافذة إعدادات المنصة: صلاحية المدرس + محرك الذكاء الاصطناعي.
 * Gemini هو التبويب الافتراضي (مفتاح Google AI Studio المجاني)، مع Anthropic وOpenAI كبدائل.
 * زر «اختبار الاتصال بـ Gemini» يقيس زمن الاستجابة بالمللي ثانية ويعرض الحالة:
 *   Gemini Live (أخضر) أو Offline Smart Engine (كهرماني).
 */

import { CheckCircle2, ExternalLink, Gauge, KeyRound, Sparkles, WifiOff, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import {
  AI_PROVIDER_TABS,
  GEMINI_AI_STUDIO_URL,
  GEMINI_DEEP_DEFAULT_ID,
  GEMINI_DEEP_OPTIONS,
  GEMINI_FAST_DEFAULT_ID,
  GEMINI_FAST_OPTIONS,
  type AiProviderId,
  type GeminiModelOption,
} from "@/components/aiProviders";
import { aiHeaders, readResult, useSession, type AiSettings } from "@/components/session/SessionProvider";
import { Button, Field, INPUT_CLASS, useToast } from "@/components/ui";

interface PingPayload {
  ok: boolean;
  mode: "ai" | "offline";
  status?: string;
  provider?: string;
  model?: string;
  requestedModel?: string;
  fellBackFrom?: string | null;
  latencyMs?: number;
  fastModel?: string | null;
  fastLatencyMs?: number | null;
  structuredOutputs?: boolean;
  embeddings?: { ok: boolean; model: string; latencyMs: number | null; message: string | null } | null;
  message?: string;
}

const CUSTOM = "__custom__";

function ModelPicker({
  label,
  hint,
  value,
  defaultValue,
  options,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  defaultValue: string;
  options: readonly GeminiModelOption[];
  onChange: (value: string) => void;
}) {
  const known = options.some((option) => option.value === value);
  const custom = value !== "" && !known;
  const [customMode, setCustomMode] = useState(custom);
  const selectValue = customMode || custom ? CUSTOM : value || defaultValue;

  return (
    <div>
      <Field label={label} hint={hint}>
        <select
          className={`${INPUT_CLASS} ltr`}
          value={selectValue}
          onChange={(event) => {
            if (event.target.value === CUSTOM) {
              setCustomMode(true);
              onChange(custom ? value : "");
            } else {
              setCustomMode(false);
              onChange(event.target.value === defaultValue ? "" : event.target.value);
            }
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          <option value={CUSTOM}>اسم مخصص…</option>
        </select>
      </Field>
      {customMode || custom ? (
        <input
          aria-label={`${label} — اسم مخصص`}
          className={`${INPUT_CLASS} ltr mt-2`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="مثال: gemini-2.5-pro"
          maxLength={80}
        />
      ) : null}
    </div>
  );
}

export default function AiSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { info, user, ai, setAi, refresh } = useSession();
  const toast = useToast();
  const titleId = useId();
  const [draft, setDraft] = useState<AiSettings>(ai);
  const [testing, setTesting] = useState(false);
  const [ping, setPing] = useState<PingPayload | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(ai);
      setPing(null);
    }
  }, [open, ai]);

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  const provider = draft.provider;
  const tab = AI_PROVIDER_TABS.find((item) => item.id === provider) ?? AI_PROVIDER_TABS[0];
  const providerInfo = info?.ai.providers.find((item) => item.id === provider);
  const serverKey = providerInfo?.envConfigured === true;
  const testLabel = provider === "gemini" ? "اختبار الاتصال بـ Gemini" : `اختبار الاتصال بـ ${tab?.label ?? ""}`;

  function selectProvider(next: AiProviderId): void {
    setDraft({ ...draft, provider: next, model: "", fastModel: "" });
    setPing(null);
  }

  function save(): void {
    setAi(draft);
    toast.success("حُفظت الإعدادات لهذه الجلسة");
    onClose();
    window.setTimeout(() => void refresh(), 50);
  }

  async function testConnection(): Promise<void> {
    setTesting(true);
    setPing(null);
    try {
      setAi(draft);
      const headers = aiHeaders(draft);
      const response = await fetch("/api/ai/status", { method: "POST", headers, cache: "no-store", credentials: "same-origin" });
      const result = await readResult<PingPayload>(response);
      if (!result.data) {
        toast.error(result.error ?? "تعذّر الاختبار");
      } else {
        setPing(result.data);
      }
      void refresh();
    } finally {
      setTesting(false);
    }
  }

  const live = ping?.ok === true && ping.mode === "ai";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/50 p-4 sm:items-center" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="card w-full max-w-2xl bg-white p-5 shadow-xl sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="flex items-center gap-2 text-lg font-extrabold text-ink-900">
            <Sparkles className="h-5 w-5 text-violet-600" aria-hidden />
            إعدادات المنصة والذكاء الاصطناعي
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} className="rounded-lg p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700" aria-label="إغلاق">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <section aria-labelledby={`${titleId}-account`} className="mb-5">
          <h3 id={`${titleId}-account`} className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink-800">
            <KeyRound className="h-4 w-4" aria-hidden />
            حسابك وصلاحياتك
          </h3>
          {user ? (
            <div className="rounded-lg bg-ink-50 p-3 text-sm text-ink-700">
              <p>
                <strong className="text-ink-900">{user.displayName}</strong> · {user.roleLabel}
                {user.demo ? <span className="chip ms-2 bg-amber-700 text-white">حساب تجريبي</span> : null}
              </p>
              <ul className="mt-2 list-inside list-disc space-y-0.5 text-xs text-ink-600">
                {user.permissions.map((permission) => (
                  <li key={permission.code}>{permission.label}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="rounded-lg bg-ink-50 p-3 text-sm text-ink-700">
              تعمل هذه الجلسة بالرمز البرمجي (<code className="ltr rounded bg-white px-1">EDUMASTER_ADMIN_TOKEN</code>) بصلاحية كاملة.
            </p>
          )}
        </section>

        <section aria-labelledby={`${titleId}-ai`}>
          <h3 id={`${titleId}-ai`} className="mb-2 text-sm font-bold text-ink-800">
            محرك الذكاء الاصطناعي
          </h3>
          <div role="tablist" aria-label="مزوّد الذكاء الاصطناعي" className="mb-3 flex gap-1 rounded-xl bg-ink-100 p-1">
            {AI_PROVIDER_TABS.map((item) => (
              <button
                key={item.id}
                id={`${titleId}-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={provider === item.id}
                aria-controls={`${titleId}-panel`}
                onClick={() => selectProvider(item.id)}
                className={`flex-1 rounded-lg px-2 py-1.5 text-sm font-semibold transition-colors ${provider === item.id ? "bg-white text-brand-700 shadow-sm" : "text-ink-600 hover:text-ink-900"}`}
              >
                {item.label}
                {item.id === "gemini" ? <span className="ms-1 text-[10px] font-bold text-emerald-600">افتراضي</span> : null}
              </button>
            ))}
          </div>

          <div id={`${titleId}-panel`} role="tabpanel" aria-labelledby={`${titleId}-tab-${provider}`} className="space-y-3">
            {provider === "gemini" ? (
              <p className="rounded-lg bg-violet-700 p-3 text-sm leading-relaxed text-white">
                يعمل Gemini بمفتاح <strong>مجاني</strong> من Google AI Studio (الطبقة المجانية تكفي للتجربة والعرض).
                أنشئ المفتاح ثم الصقه هنا؛ يُحفظ في ذاكرة التبويب فقط ولا يُخزَّن على الخادم.
                <a href={GEMINI_AI_STUDIO_URL} target="_blank" rel="noopener noreferrer" className="ltr ms-2 inline-flex items-center gap-1 font-semibold underline">
                  aistudio.google.com/apikey
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              </p>
            ) : (
              <p className="rounded-lg bg-ink-50 p-3 text-sm text-ink-600">بديل ثانوي: يُستخدم عند اختيارك له صراحةً أو إن لم يتوفر مفتاح Gemini.</p>
            )}

            <p className="text-xs text-ink-500">
              {info?.ai.source === "env" && serverKey
                ? `للخادم مفتاح ${tab?.label ?? ""} مضبوط؛ يمكنك تركه فارغاً أو تجاوزه بمفتاحك.`
                : "بلا أي مفتاح يعمل المحرك المحلي الذكي (BM25 عربي + تحليل دلالي) دون أعطال."}
            </p>

            <Field label="مفتاح API" hint="يُرسَل في ترويسة الطلب فقط.">
              <input type="password" autoComplete="off" className={`${INPUT_CLASS} ltr`} value={draft.apiKey} onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })} placeholder={tab?.keyHint ?? ""} />
            </Field>

            {provider === "gemini" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <ModelPicker
                  label="النموذج العميق"
                  hint="توليد الأسئلة، حوار مرشد، التقييم، التشخيص."
                  value={draft.model}
                  defaultValue={GEMINI_DEEP_DEFAULT_ID}
                  options={GEMINI_DEEP_OPTIONS}
                  onChange={(value) => setDraft({ ...draft, model: value })}
                />
                <ModelPicker
                  label="النموذج السريع"
                  hint="استخراج المفاهيم، التلميحات، التلخيص."
                  value={draft.fastModel}
                  defaultValue={GEMINI_FAST_DEFAULT_ID}
                  options={GEMINI_FAST_OPTIONS}
                  onChange={(value) => setDraft({ ...draft, fastModel: value })}
                />
                <p className="text-xs leading-relaxed text-ink-500 sm:col-span-2">
                  الافتراضيان (gemini-3.8-flash / gemini-3.5-flash-lite) مع بقاء gemini-2.5-flash ضمن سلسلة الرجوع التلقائية. الأسماء المتقاعدة أو العامة (gemini-1.5-*، gemini-2.0-*، gemini-flash، *-latest) تُوجَّه تلقائياً إلى نموذج حالي، وإن لم يُعثر على النموذج المختار (404)
                  ينتقل الاستدعاء تلقائياً إلى التالي دون أعطال. التضمينات: <code className="ltr">{info?.ai.geminiDefaults.embedding ?? "gemini-embedding-001"}</code>.
                </p>
              </div>
            ) : (
              <Field label="النموذج (اختياري)">
                <input className={`${INPUT_CLASS} ltr`} value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.target.value })} placeholder={tab?.modelHint ?? ""} maxLength={80} />
              </Field>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button tone="secondary" small busy={testing} disabled={!info?.canTeach} title={info?.canTeach ? undefined : "اختبار الاتصال متاح للمدرس فقط"} onClick={() => void testConnection()}>
                <Gauge className="h-3.5 w-3.5" aria-hidden />
                {testLabel}
              </Button>
              <Button tone="ghost" small onClick={() => setDraft({ ...draft, apiKey: "", model: "", fastModel: "" })} disabled={!draft.apiKey && !draft.model && !draft.fastModel}>
                مسح
              </Button>
            </div>

            {ping ? (
              <div role="status" className={`rounded-xl border p-3 text-sm ${live ? "border-emerald-300 border-s-4 border-s-emerald-700 bg-white" : "border-amber-300 border-s-4 border-s-amber-700 bg-white"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`chip ${live ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"}`}>
                    {live ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> : <WifiOff className="h-3.5 w-3.5" aria-hidden />}
                    {live ? (ping.status ?? "Gemini Live") : "Offline Smart Engine"}
                  </span>
                  {live && typeof ping.latencyMs === "number" ? <span className="ltr text-xs font-semibold text-emerald-800">{ping.latencyMs}ms</span> : null}
                </div>
                {live ? (
                  <ul className="ltr mt-2 space-y-1 text-start text-xs text-ink-700">
                    <li>
                      deep: <strong>{ping.model}</strong> — {ping.latencyMs}ms
                      {ping.fellBackFrom ? <span className="text-amber-700"> (fallback from {ping.fellBackFrom})</span> : null}
                    </li>
                    {ping.fastModel ? (
                      <li>
                        fast: <strong>{ping.fastModel}</strong> — {ping.fastLatencyMs}ms
                      </li>
                    ) : null}
                    {ping.embeddings ? (
                      <li>
                        embeddings: <strong>{ping.embeddings.model}</strong> — {ping.embeddings.ok ? `${ping.embeddings.latencyMs}ms` : `failed (${ping.embeddings.message ?? "error"})`}
                      </li>
                    ) : null}
                    <li>structured outputs: {ping.structuredOutputs ? "responseSchema ✓" : "JSON mode"}</li>
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-amber-900">{ping.message ?? "لا اتصال بالنموذج؛ يعمل المحرك المحلي الذكي (BM25 + تقييم دلالي) دون أعطال."}</p>
                )}
              </div>
            ) : null}
          </div>
        </section>

        <div className="mt-5 flex justify-end gap-2">
          <Button tone="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button tone="primary" onClick={save}>
            حفظ الإعدادات
          </Button>
        </div>
      </div>
    </div>
  );
}
