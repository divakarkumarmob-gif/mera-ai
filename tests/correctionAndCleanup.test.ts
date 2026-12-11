import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  llmMode: "behavior_rule" as "behavior_rule" | "fact_correction" | "none",
}));

vi.mock("../src/services/geminiKeyPoolService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/geminiKeyPoolService")>();
  return {
    ...actual,
    getMemoryGeminiKey: () => "mock_key",
    getIntentGeminiKey: () => "mock_key",
  };
});

vi.mock("@google/genai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@google/genai")>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = {
        generateContent: async () => {
          if (state.llmMode === "behavior_rule") {
            return {
              text: JSON.stringify({
                kind: "behavior_rule",
                ruleText: "Always reply briefly in bullet points without long paragraphs.",
              }),
            };
          }
          if (state.llmMode === "fact_correction") {
            return {
              text: JSON.stringify({
                kind: "fact_correction",
                overrideKeyword: "NEET",
                correctedFact: "Boss ka NEET exam 25 May ko hai",
              }),
            };
          }
          return { text: JSON.stringify({ kind: "none" }) };
        },
      };
    },
  };
});

vi.mock("firebase-admin/firestore", () => {
  const makeQuery = () => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => ({ empty: true, docs: [], forEach: () => {} }),
      doc: () => ({
        collection: () => makeQuery(),
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
        delete: async () => {},
      }),
    };
    return q;
  };
  return {
    getFirestore: () => ({
      collection: () => makeQuery(),
    }),
  };
});

vi.mock("../src/services/telegramMemoryBotService", () => ({
  telegramMemoryBotService: {
    hydrateFactsFromTelegramCloud: async () => [],
    backupFactToTelegramCloud: async () => false,
  },
}));

vi.mock("../src/services/instagramBotService", () => ({
  instagramBotService: { init: async () => {} },
}));

vi.mock("../src/services/whatsapp/whatsappHistoryEngine", () => ({
  whatsappHistoryEngine: {
    getRecentBossContext: async () => [],
    getMessages: async () => [],
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = () => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => ({ empty: true, docs: [], forEach: () => {} }),
      doc: () => ({
        collection: () => makeQuery(),
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
        delete: async () => {},
      }),
    };
    return q;
  };
  return {
    db: {
      batch: () => ({ delete: () => {}, commit: async () => {} }),
      collection: () => makeQuery(),
      doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }),
    },
    isFirebaseConfigured: false,
    firebaseInitError: null,
  };
});

describe("Instant Correction Learning & Nightly Memory Auto-Cleanup", () => {
  beforeEach(() => {
    state.llmMode = "behavior_rule";
  });

  it("locks conversational style corrections into BossDirectives & RLHF guardrails immediately", async () => {
    const { aiAdvancedLearningService } = await import("../src/services/aiAdvancedLearningService");
    const { bossDirectivesService } = await import("../src/services/bossDirectivesService");

    // Non-correction normal chatter is ignored at zero LLM cost
    const normal = await aiAdvancedLearningService.observeAndLearnBossCorrection("kal weather kaisa rahega Patna me");
    expect(normal.learned).toBe(false);

    // Style correction is automatically captured & persisted into directives + style prompt
    const learned = await aiAdvancedLearningService.observeAndLearnBossCorrection(
      "Friday, itna lamba mat likho, sirf bullet points me short reply do",
      "Here is a 5 paragraph essay...",
      "whatsapp"
    );

    expect(learned.learned).toBe(true);
    expect(learned.kind).toBe("behavior_rule");
    expect(learned.summary).toContain("bullet points");

    const directivesPrompt = await bossDirectivesService.compileDirectivesPrompt();
    expect(directivesPrompt).toContain("Always reply briefly in bullet points");

    const stylePrompt = await aiAdvancedLearningService.compileBossStylePrompt();
    expect(stylePrompt).toContain("Correction learned");
  });

  it("replaces outdated memory facts automatically when Boss corrects a wrong fact", async () => {
    const { aiAdvancedLearningService } = await import("../src/services/aiAdvancedLearningService");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");

    await unifiedMemoryService.addAtomicFact("Boss ka NEET exam 20 May ko hai", "schedule_or_goal", "telegram", 0.9);
    state.llmMode = "fact_correction";

    const res = await aiAdvancedLearningService.observeAndLearnBossCorrection(
      "nahi galat yaad rakha hai, mera NEET exam 25 May ko hai",
      "Aapka NEET exam 20 May ko hai",
      "telegram"
    );

    expect(res.learned).toBe(true);
    expect(res.kind).toBe("fact_correction");

    const allFacts = await unifiedMemoryService.listAllFacts();
    expect(allFacts.some((f) => f.fact.includes("20 May"))).toBe(false);
    expect(allFacts.some((f) => f.fact.includes("25 May"))).toBe(true);
  });

  it("deduplicates near-identical and exact facts during nightly cleanup consolidation", async () => {
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    const { memoryEngine } = await import("../src/services/memoryEngine");

    await unifiedMemoryService.addAtomicFact("Boss prefers black coffee in morning", "preference", "whatsapp", 0.9);
    await unifiedMemoryService.addAtomicFact("Boss prefers black coffee in the morning", "preference", "telegram", 0.95);
    await memoryEngine.addPinnedMemory("Boss loves Himalayan trekking trips");
    await memoryEngine.addPinnedMemory("Boss loves   Himalayan trekking trips!");

    const beforeCount = (await unifiedMemoryService.listAllFacts()).length;
    const stats = await unifiedMemoryService.cleanupDuplicateMemories();
    const afterCount = (await unifiedMemoryService.listAllFacts()).length;

    expect(stats.removedAtomic).toBeGreaterThanOrEqual(1);
    expect(stats.removedVaultPinned).toBeGreaterThanOrEqual(1);
    expect(afterCount).toBeLessThan(beforeCount);

    const consolidation = await unifiedMemoryService.runNightlyConsolidation();
    expect(consolidation.factsExtractedCount).toBe(afterCount);
  });
});
