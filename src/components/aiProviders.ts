/** مزوّدو الذكاء الاصطناعي في الواجهة. Gemini أولاً (الافتراضي)، ثم Anthropic وOpenAI كبدائل. */

export type AiProviderId = "gemini" | "anthropic" | "openai";

export interface AiProviderTab {
  id: AiProviderId;
  label: string;
  /** مثال لاسم نموذج المزوّد (placeholder). */
  modelHint: string;
  keyHint: string;
}

export const AI_PROVIDER_TABS: readonly AiProviderTab[] = [
  { id: "gemini", label: "Google Gemini", modelHint: "gemini-3.8-flash", keyHint: "AIza…" },
  { id: "anthropic", label: "Anthropic (Claude)", modelHint: "claude-sonnet-5-5", keyHint: "sk-ant-…" },
  { id: "openai", label: "OpenAI (GPT)", modelHint: "gpt-4o-mini", keyHint: "sk-…" },
];

export const DEFAULT_AI_PROVIDER_ID: AiProviderId = "gemini";

export const GEMINI_AI_STUDIO_URL = "https://aistudio.google.com/apikey";

export interface GeminiModelOption {
  value: string;
  label: string;
}

/** نماذج Gemini العميقة (توليد الأسئلة، حوار مرشد، التقييم، التشخيص). */
export const GEMINI_DEEP_OPTIONS: readonly GeminiModelOption[] = [
  { value: "gemini-3.8-flash", label: "gemini-3.8-flash — الافتراضي (عميق)" },
  { value: "gemini-3.7-flash", label: "gemini-3.7-flash" },
  { value: "gemini-3.6-flash", label: "gemini-3.6-flash" },
  { value: "gemini-3.5-flash", label: "gemini-3.5-flash" },
  { value: "gemini-2.5-pro", label: "gemini-2.5-pro — أعمق وأبطأ" },
  { value: "gemini-2.5-flash", label: "gemini-2.5-flash — احتياطي مستقر" },
];

/** نماذج Gemini السريعة (استخراج المفاهيم، التلميحات، التلخيص). */
export const GEMINI_FAST_OPTIONS: readonly GeminiModelOption[] = [
  { value: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite — الافتراضي (سريع)" },
  { value: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite" },
  { value: "gemini-2.5-flash-lite", label: "gemini-2.5-flash-lite — احتياطي مستقر" },
];

export const GEMINI_DEEP_DEFAULT_ID = "gemini-3.8-flash";
export const GEMINI_FAST_DEFAULT_ID = "gemini-3.5-flash-lite";
