export interface ChatHistoryInputTurn {
  isBot: boolean;
  text: string;
  timestamp?: number;
}

export interface GeminiContentTurn {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

export interface BuiltGeminiHistory {
  history: GeminiContentTurn[];
  trailingUserText: string;
  olderContextSummary: string;
}

/**
 * Compresses older turns beyond the active sliding window into a compact
 * ChatGPT-style rolling summary so long conversations never lose earlier context.
 */
function buildOlderTurnsSummary(turns: GeminiContentTurn[], maxChars = 1200): string {
  if (!turns || turns.length === 0) return "";
  const lines: string[] = [];
  for (const t of turns) {
    const label = t.role === "model" ? "Friday" : "User";
    const snippet = (t.parts[0]?.text || "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (snippet) lines.push(`• ${label}: "${snippet}"`);
  }
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  return joined.slice(-maxChars);
}

/**
 * Converts recent chat turns into a valid alternating Gemini `history` array
 * (starting with "user" and ending with "model") while capturing any trailing
 * unreplied user turns and compressing older overflow turns into a rolling summary.
 */
export function buildGeminiChatHistory(
  turns: ChatHistoryInputTurn[],
  currentUserText?: string,
  maxTurns = 16
): BuiltGeminiHistory {
  const cleaned = (turns || [])
    .filter((t) => t && typeof t.text === "string" && t.text.trim().length > 0)
    .map((t) => ({
      role: (t.isBot ? "model" : "user") as "user" | "model",
      text: t.text.trim(),
      timestamp: t.timestamp || 0,
    }));

  // Drop the trailing turn if it duplicates the current incoming user message
  const trimmedCurrent = (currentUserText || "").trim();
  if (
    trimmedCurrent &&
    cleaned.length > 0 &&
    cleaned[cleaned.length - 1].role === "user" &&
    cleaned[cleaned.length - 1].text === trimmedCurrent
  ) {
    cleaned.pop();
  }

  // Merge consecutive turns from the same role so roles strictly alternate
  const merged: GeminiContentTurn[] = [];
  for (const item of cleaned) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text += `\n${item.text}`;
    } else {
      merged.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }

  // Gemini chat history must start with a "user" turn
  while (merged.length > 0 && merged[0].role !== "user") {
    merged.shift();
  }

  // Gemini chat history before sendMessage() must end with a "model" turn
  let trailingUserText = "";
  if (merged.length > 0 && merged[merged.length - 1].role === "user") {
    const lastUser = merged.pop()!;
    trailingUserText = lastUser.parts[0].text;
  }

  // Bound active history window to maxTurns and summarize overflow turns
  const evenLimit = Math.max(2, maxTurns - (maxTurns % 2));
  let bounded = merged;
  let olderContextSummary = "";
  if (merged.length > evenLimit) {
    const cutIdx = merged.length - evenLimit;
    olderContextSummary = buildOlderTurnsSummary(merged.slice(0, cutIdx));
    bounded = merged.slice(cutIdx);
  }
  while (bounded.length > 0 && bounded[0].role !== "user") {
    bounded.shift();
  }

  return { history: bounded, trailingUserText, olderContextSummary };
}

export interface GeminiFunctionCallItem {
  id?: string;
  name?: string;
  args?: Record<string, any>;
}

/**
 * Executes all Gemini functionCalls in a turn concurrently, returning formatted
 * `functionResponse` parts in matching order with isolated per-call error handling.
 */
export async function executeParallelGeminiFunctionCalls<T extends GeminiFunctionCallItem>(
  functionCalls: T[],
  runner: (call: T & { name: string }) => Promise<any>
): Promise<{
  parts: Array<{ functionResponse: { name: string; response: Record<string, any> } }>;
  results: Array<{ id?: string; name: string; response: Record<string, any> }>;
}> {
  const results = await Promise.all(
    functionCalls.map(async (call) => {
      const safeName = call.name || "unknown_tool";
      try {
        const raw = await runner({ ...call, name: safeName });
        const normalized =
          raw !== undefined && raw !== null && typeof raw === "object"
            ? raw
            : { result: raw };
        return {
          id: call.id,
          name: safeName,
          response: normalized as Record<string, any>,
        };
      } catch (err: any) {
        return {
          id: call.id,
          name: safeName,
          response: { success: false, error: err?.message || String(err) },
        };
      }
    })
  );

  return {
    parts: results.map((r) => ({
      functionResponse: {
        name: r.name,
        response: r.response,
      },
    })),
    results,
  };
}

export function summarizeParallelToolResults(
  results: Array<{ name: string; response: Record<string, any> }>
): string {
  return results
    .map((r) => r.response?.bossReply || r.response?.message || r.response?.formattedCard || r.response?.summary || "")
    .filter((s) => typeof s === "string" && s.trim().length > 0)
    .join("\n\n");
}
