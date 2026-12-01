/**
 * GET  /api/ai/status  → المزوّد الفعّال (من البيئة أو من ترويسات الطلب) وتوفر كل مزوّد.
 * POST /api/ai/status  → اختبار اتصال فعلي بالنموذج العميق والسريع والتضمين (يتطلب صلاحية الكتابة)،
 *                         ويعيد زمن الاستجابة بالمللي ثانية وحالة المحرك:
 *                         «Gemini Live» (متصل) أو «Offline Smart Engine» (المحرك المحلي).
 * لا يُرجَع أي مفتاح أبداً.
 */

import { NextResponse, type NextRequest } from "next/server";

import {
  AI_PROVIDER_LABELS,
  AiError,
  aiOverrideFromRequest,
  describeAvailability,
  pingModel,
  resolveAiConfig,
} from "@/lib/aiEngine";
import { requireAuth, requireRole } from "@/lib/auth";
import { publicAiMessage } from "@/lib/errorSafety";
import { clientKey, fail, json } from "@/lib/http";
import { checkRateLimit } from "@/lib/rateLimit";
import { pingEmbeddings } from "@/lib/ragEngine";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  const override = aiOverrideFromRequest(request);
  const resolved = resolveAiConfig(override);
  return json({ ...describeAvailability(override), warning: resolved.warning });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await requireRole(request, ["instructor"]);
  if (!guard.ok) return guard.response;
  const limit = checkRateLimit(`ai-status:${clientKey(request)}`, 8, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const override = aiOverrideFromRequest(request);
  const resolved = resolveAiConfig(override);
  if (!resolved.config) {
    return json({
      ok: false,
      mode: "offline",
      status: "Offline Smart Engine",
      message: resolved.warning ?? "لا يوجد مفتاح ذكاء اصطناعي؛ يعمل المحرك المحلي الذكي دون أعطال.",
    });
  }
  const config = resolved.config;
  try {
    const ping = await pingModel(config);
    const embeddings = await pingEmbeddings(override);
    return json({
      ok: true,
      mode: "ai",
      status: config.provider === "gemini" ? "Gemini Live" : `${AI_PROVIDER_LABELS[config.provider]} Live`,
      provider: config.provider,
      model: ping.model,
      requestedModel: config.model,
      fellBackFrom: ping.fellBackFrom,
      latencyMs: ping.latencyMs,
      fastModel: ping.fastModel,
      fastLatencyMs: ping.fastLatencyMs,
      structuredOutputs: ping.structured,
      embeddings: embeddings
        ? { ok: embeddings.ok, model: embeddings.model, latencyMs: embeddings.latencyMs, message: embeddings.message }
        : null,
    });
  } catch (error) {
    return json({
      ok: false,
      mode: "ai",
      status: "Offline Smart Engine",
      provider: config.provider,
      model: config.model,
      message: error instanceof AiError ? publicAiMessage(error) : "فشل اختبار الاتصال",
    });
  }
}
