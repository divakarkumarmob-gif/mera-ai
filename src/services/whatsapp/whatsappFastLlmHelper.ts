import { GoogleGenAI } from "@google/genai";
import { geminiKeyPoolService, getMessengerGeminiClient } from "../geminiKeyPoolService";

export interface FastLlmOptions {
  prompt: string;
  systemInstruction?: string;
  history?: Array<{ role: "user" | "model"; text: string }>;
  safetySettings?: any;
  models: readonly string[];
  tier?: "live" | "messenger" | "intent" | "fallback";
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  taskLabel?: string;
}

function isRateLimitError(err: any): boolean {
  const msg = String(err?.message || err || "");
  return (
    err?.status === 429 ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    /rate\s*limit|quota/i.test(msg)
  );
}

function isModelUnavailableError(err: any): boolean {
  const msg = String(err?.message || err || "");
  return (
    err?.status === 404 ||
    msg.includes("404") ||
    /not\s*found|not\s*supported|unknown\s*model|invalid\s*model/i.test(msg)
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Generates a fast text reply using multi-key failover and strict per-attempt timeouts
 * so concurrent Boss traffic never starves or stalls Contacts/Unknown replies.
 */
export async function generateFastWhatsAppReply(options: FastLlmOptions): Promise<string | null> {
  const {
    prompt,
    systemInstruction,
    history,
    safetySettings,
    models,
    tier = "messenger",
    timeoutMs = 8000,
    maxOutputTokens = 220,
    temperature = 0.82,
    taskLabel = "WhatsAppFastReply",
  } = options;

  let candidates: Array<{ client: GoogleGenAI; apiKey: string; keyIndex: number }> = [];
  try {
    candidates = geminiKeyPoolService
      .getTierCandidateClients(tier)
      .filter((c) => Boolean(c.apiKey && c.apiKey.length > 10));
  } catch {
    candidates = [];
  }

  if (candidates.length === 0) {
    try {
      const client = getMessengerGeminiClient();
      candidates = [{ client, apiKey: "", keyIndex: -1 }];
    } catch {
      return null;
    }
  }

  const contents = [
    ...(history || []).slice(-12).map((h) => ({
      role: h.role === "user" ? "user" : "model",
      parts: [{ text: h.text }],
    })),
    { role: "user", parts: [{ text: prompt }] },
  ];

  for (const model of models) {
    // Try candidate keys for this model before moving to the next model
    const maxKeysForModel = Math.min(4, candidates.length);
    for (let kIdx = 0; kIdx < maxKeysForModel; kIdx++) {
      const candidate = candidates[kIdx];
      try {
        const response = await withTimeout(
          candidate.client.models.generateContent({
            model,
            contents,
            config: {
              ...(systemInstruction ? { systemInstruction } : {}),
              ...(safetySettings ? { safetySettings } : {}),
              maxOutputTokens,
              temperature,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
          timeoutMs,
          `${taskLabel}:${model}`
        );

        const reply = response?.text?.trim();
        if (reply) {
          if (candidate.keyIndex >= 0) {
            geminiKeyPoolService.recordSuccess(candidate.keyIndex);
          }
          return reply;
        }
      } catch (err: any) {
        const errMsg = String(err?.message || err);
        console.warn(`[${taskLabel}] Model ${model} (key #${candidate.keyIndex + 1}) error: ${errMsg}`);

        if (isRateLimitError(err)) {
          if (candidate.keyIndex >= 0) {
            geminiKeyPoolService.recordRateLimitError(candidate.keyIndex);
          }
          // Try next healthy API key for this model
          continue;
        }

        if (candidate.keyIndex >= 0) {
          geminiKeyPoolService.recordGenericError(candidate.keyIndex);
        }

        // If the model itself isn't valid/supported, skip trying other keys with this model
        if (isModelUnavailableError(err)) {
          break;
        }
      }
    }
  }

  return null;
}
