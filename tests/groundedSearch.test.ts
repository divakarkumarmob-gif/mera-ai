import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const searchState = vi.hoisted(() => ({
  geminiCalls: 0,
  shouldGeminiFail: false,
  mockGeminiResponse: {
    text: "TypeScript 5.8 adds improved narrowed return types and direct Node stripping flags.",
    candidates: [
      {
        groundingMetadata: {
          groundingChunks: [
            { web: { title: "TypeScript Docs", uri: "https://www.typescriptlang.org/docs/" } },
            { web: { title: "Duplicate URL", uri: "https://www.typescriptlang.org/docs/" } },
            { web: { title: "TS Release Notes", uri: "https://devblogs.microsoft.com/typescript/" } },
          ],
        },
      },
    ],
  },
}));

vi.mock("../src/services/geminiKeyPoolService", () => ({
  geminiKeyPoolService: {
    getAllClients: () =>
      searchState.shouldGeminiFail
        ? []
        : [
            {
              keyIndex: 0,
              client: {
                models: {
                  generateContent: async () => {
                    searchState.geminiCalls++;
                    return searchState.mockGeminiResponse;
                  },
                },
              },
            },
          ],
    hasAvailableKey: () => !searchState.shouldGeminiFail,
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = () => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => ({ empty: true, docs: [], forEach: () => {} }),
      doc: () => ({ collection: () => makeQuery(), get: async () => ({ exists: false, data: () => undefined }), set: async () => {} }),
    };
    return q;
  };
  return { db: { collection: () => makeQuery() }, isFirebaseConfigured: false, firebaseInitError: null };
});

describe("Fast Grounded Web Search & Citations", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    searchState.geminiCalls = 0;
    searchState.shouldGeminiFail = false;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("uses pooled Gemini key, deduplicates grounding citation URLs, and serves cached repeats without extra API calls", async () => {
    const { webCrawlerService } = await import("../src/services/webCrawlerService");

    const first = await webCrawlerService.searchWebSafe("TypeScript 5.8 release notes");
    expect(first.success).toBe(true);
    expect(first.answer).toContain("TypeScript 5.8");
    expect(first.sources.length).toBe(2);
    expect(first.citationsText).toContain("https://www.typescriptlang.org/docs/");
    expect(first.message).toContain("🔗 *Sources:*");
    expect(searchState.geminiCalls).toBe(1);

    const second = await webCrawlerService.searchWebSafe("typescript 5.8 release notes");
    expect(second.success).toBe(true);
    expect(searchState.geminiCalls).toBe(1); // Cache hit
  });

  it("falls back to fast HTTP web lookup when Gemini Search Grounding is unavailable, and returns honest failure when offline", async () => {
    const { webCrawlerService } = await import("../src/services/webCrawlerService");
    searchState.shouldGeminiFail = true;

    globalThis.fetch = vi.fn(async (url: any) => {
      const s = String(url);
      if (s.includes("duckduckgo.com")) {
        return {
          ok: true,
          json: async () => ({
            Heading: "Patna",
            AbstractText: "Patna is the capital and largest city of Bihar, India.",
            AbstractURL: "https://en.wikipedia.org/wiki/Patna",
          }),
        } as any;
      }
      return { ok: false } as any;
    }) as any;

    const fallbackRes = await webCrawlerService.searchWebSafe("Patna capital history");
    expect(fallbackRes.success).toBe(true);
    expect(fallbackRes.modelUsed).toBe("http_web_fallback");
    expect(fallbackRes.answer).toContain("capital and largest city of Bihar");
    expect(fallbackRes.sources.some((s) => s.url.includes("wikipedia.org/wiki/Patna"))).toBe(true);

    // Offline failure: must return success=false honestly instead of fake success
    globalThis.fetch = vi.fn(async () => ({ ok: false })) as any;
    const failRes = await webCrawlerService.searchWebSafe("completely uncached failing query xyz123");
    expect(failRes.success).toBe(false);
    expect(failRes.message).toContain("nahi ho paye");
  });

  it("wires semanticIntentEngine search_web through grounded searchWebSafe with citations", async () => {
    const { semanticIntentEngine } = await import("../src/services/semanticIntentEngine");
    const toolRes = await semanticIntentEngine.executeTool(
      "search_web",
      { query: "latest Node.js LTS features" },
      { channel: "telegram", senderName: "Boss", chatId: 1 }
    );

    expect(toolRes.success).toBe(true);
    expect(toolRes.sources.length).toBe(2);
    expect(toolRes.message).toContain("https://devblogs.microsoft.com/typescript/");
  });
});
