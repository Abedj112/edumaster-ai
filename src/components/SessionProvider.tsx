"use client";

/**
 * جلسة الواجهة: المستخدم المسجَّل (من ملف ارتباط HttpOnly لا تقرؤه الواجهة) وإعدادات الذكاء الاصطناعي.
 * - الهوية والدور من GET /api/session؛ عند 401 تُصبح info = null ويوجّه الحارس إلى /login.
 * - مفتاح الذكاء يُحفظ في sessionStorage فقط (يزول بإغلاق التبويب)، وبقية الإعدادات في localStorage.
 * - apiFetch يرسل ملف الارتباط تلقائياً ويضيف ترويسات x-ai-*؛ وأي 401 يمسح الجلسة محلياً.
 */

import { DEFAULT_AI_PROVIDER_ID, type AiProviderId } from "@/components/aiProviders";
import { clearSavedNavigation } from "@/lib/navState";
import type { AuthUser } from "@/types/auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  envConfigured: boolean;
  defaultModel: string;
  defaultFastModel: string;
}

export interface AiInfo {
  mode: "ai" | "offline";
  source: "request" | "env" | "none";
  activeProvider: string | null;
  activeModel: string | null;
  activeFastModel: string | null;
  preferredProvider: AiProviderId;
  geminiDefaults: { deep: string; fast: string; embedding: string };
  providers: AiProviderInfo[];
  warning: string | null;
}

export interface SessionInfo {
  version: string;
  via: "session" | "token";
  user: AuthUser | null;
  /** هل يستطيع إدارة التدريس (مدرس أو رمز برمجي)؟ */
  canTeach: boolean;
  demoEnabled: boolean;
  ai: AiInfo;
  storage: { mode: "file" | "memory" | "postgres"; persistent: boolean; fallbackReason: string | null; warning?: string | null };
}

export interface AiSettings {
  provider: AiProviderId;
  apiKey: string;
  /** النموذج العميق (فارغ = الافتراضي من الخادم). */
  model: string;
  /** النموذج السريع (Gemini فقط؛ فارغ = الافتراضي). */
  fastModel: string;
}

interface SessionContextValue {
  info: SessionInfo | null;
  /** المستخدم الحالي (null قبل الدخول أو عند الرمز البرمجي). */
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  ai: AiSettings;
  setAi: (settings: AiSettings) => void;
  refresh: () => Promise<void>;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** يُنهي الجلسة على الخادم ثم يمسحها محلياً. */
  logout: () => Promise<void>;
  /** سبب منع إجراءات التدريس (للمدرس فقط)؛ null إن كانت متاحة. */
  writeBlocker: string | null;
}

const AI_META_KEY = "edumaster.ai.meta";
const AI_KEY_KEY = "edumaster.ai.key";

const SessionContext = createContext<SessionContextValue | null>(null);

function readStorage(storage: Storage | undefined, key: string): string {
  try {
    return storage?.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(storage: Storage | undefined, key: string, value: string): void {
  try {
    if (!storage) return;
    if (value) storage.setItem(key, value);
    else storage.removeItem(key);
  } catch {
    /* التخزين غير متاح (وضع خاص): نكتفي بالذاكرة */
  }
}

function buildHeaders(ai: AiSettings, extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (ai.apiKey.trim()) {
    headers.set("x-ai-key", ai.apiKey.trim());
    headers.set("x-ai-provider", ai.provider);
    if (ai.model.trim()) headers.set("x-ai-model", ai.model.trim());
    if (ai.provider === "gemini" && ai.fastModel.trim()) headers.set("x-ai-fast-model", ai.fastModel.trim());
  }
  return headers;
}

/** ترويسات الذكاء الاصطناعي فقط (للاختبارات المباشرة قبل الحفظ). */
export function aiHeaders(settings: AiSettings): Headers {
  return buildHeaders(settings);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ai, setAiState] = useState<AiSettings>({ provider: DEFAULT_AI_PROVIDER_ID, apiKey: "", model: "", fastModel: "" });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const metaRaw = readStorage(window.localStorage, AI_META_KEY);
    const apiKey = readStorage(window.sessionStorage, AI_KEY_KEY);
    let provider: AiSettings["provider"] = DEFAULT_AI_PROVIDER_ID;
    let model = "";
    let fastModel = "";
    try {
      const meta = JSON.parse(metaRaw || "{}") as { provider?: string; model?: string; fastModel?: string };
      if (meta.provider === "anthropic" || meta.provider === "openai" || meta.provider === "gemini") provider = meta.provider;
      if (typeof meta.model === "string") model = meta.model.slice(0, 80);
      if (typeof meta.fastModel === "string") fastModel = meta.fastModel.slice(0, 80);
    } catch {
      /* تجاهل */
    }
    setAiState({ provider, apiKey, model, fastModel });
    setReady(true);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/session", {
        cache: "no-store",
        credentials: "same-origin",
        headers: buildHeaders(ai),
      });
      if (response.status === 401) {
        setInfo(null);
        setError(null);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setInfo((await response.json()) as SessionInfo);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  }, [ai]);

  useEffect(() => {
    if (ready) void refresh();
  }, [ready, refresh]);

  const setAi = useCallback((next: AiSettings) => {
    const clean: AiSettings = {
      provider: next.provider,
      apiKey: next.apiKey.trim(),
      model: next.model.trim(),
      fastModel: next.fastModel.trim(),
    };
    setAiState(clean);
    writeStorage(window.sessionStorage, AI_KEY_KEY, clean.apiKey);
    writeStorage(
      window.localStorage,
      AI_META_KEY,
      JSON.stringify({ provider: clean.provider, model: clean.model, fastModel: clean.fastModel }),
    );
  }, []);

  const apiFetch = useCallback(
    async (input: string, init: RequestInit = {}) => {
      const response = await fetch(input, {
        ...init,
        cache: "no-store",
        credentials: "same-origin",
        headers: buildHeaders(ai, init.headers),
      });
      if (response.status === 401 && !input.startsWith("/api/auth/")) setInfo(null);
      return response;
    },
    [ai],
  );

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", cache: "no-store" });
    } finally {
      try {
        window.sessionStorage.removeItem("edumaster.tab");
      } catch {
        /* غير متاح */
      }
      /* لا تبقى أي حالة تنقّل (آخر صفحة/مجموعة/تبويب) تستعيدها الجلسة التالية. */
      clearSavedNavigation();
      setInfo(null);
    }
  }, []);

  const writeBlocker = useMemo<string | null>(() => {
    if (!info) return "سجّل الدخول للمتابعة.";
    if (info.canTeach) return null;
    if (info.user?.role === "qa_admin") return "حساب ضمان الجودة للقراءة فقط: لا يمكنه تعديل المحاضرات أو الأسئلة.";
    return "هذه الإجراءات خاصة بالمدرس.";
  }, [info]);

  const user = info?.user ?? null;

  const value = useMemo<SessionContextValue>(
    () => ({ info, user, loading, error, ai, setAi, refresh, apiFetch, logout, writeBlocker }),
    [info, user, loading, error, ai, setAi, refresh, apiFetch, logout, writeBlocker],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession يجب أن يُستخدم داخل SessionProvider");
  return value;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

/** يحلّل استجابة JSON من الواجهة الخلفية بشكل آمن. */
/** رسالة عربية لرموز الحالة التي يردّ بها الخادم/المنصة بنص عادي (لا JSON)، مثل 413 من Vercel. */
function httpStatusMessage(status: number): string {
  if (status === 413) return "حجم الطلب أكبر من المسموح على الخادم (حد Vercel نحو 4MB). صغّر الملف أو قسّمه.";
  if (status === 504 || status === 502) return "انتهت مهلة معالجة الخادم قبل اكتمال الطلب. جرّب ملفاً أصغر أو أعد المحاولة.";
  if (status === 503) return "الخدمة غير متاحة مؤقتاً. أعد المحاولة بعد قليل.";
  if (status === 429) return "طلبات كثيرة خلال وقت قصير. انتظر قليلاً ثم أعد المحاولة.";
  return `خطأ ${status}`;
}

export async function readResult<T>(response: Response): Promise<ApiResult<T>> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
  const error = typeof record?.error === "string" ? record.error : null;
  return {
    ok: response.ok && record?.ok !== false,
    status: response.status,
    data: (record as T | null) ?? null,
    error: response.ok ? error : (error ?? httpStatusMessage(response.status)),
  };
}
