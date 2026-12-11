import { describe, it, expect, vi, beforeEach } from "vitest";
import { encryptData } from "../src/utils/cryptoVault";

const testState = vi.hoisted(() => ({
  memoryGetCalls: 0,
  vaultDocs: [
    {
      id: "vault_old_1",
      category: "pets_and_hobbies",
      exactFact: "",
      date: "12 Jan 2025",
      timestamp: 1736640000000,
    },
    {
      id: "vault_old_2",
      category: "plans_and_travel",
      exactFact: "",
      date: "03 Feb 2025",
      timestamp: 1738540800000,
    },
  ] as Array<Record<string, any>>,
  pinnedDocs: [
    {
      id: "pin_old_1",
      fact: "",
      date: "10 Mar 2025",
      timestamp: 1741564800000,
    },
  ] as Array<Record<string, any>>,
  atomicFacts: [] as Array<Record<string, any>>,
  vectorDocs: [] as Array<Record<string, any>>,
  sessionDocs: [
    {
      id: "sess_old_1",
      dateStr: "15 Apr 2025",
      summary: "Boss discussed building the autonomous Sentinel trading bot on AWS Mumbai.",
      startTime: 1744675200000,
    },
  ] as Array<Record<string, any>>,
}));

vi.mock("../src/services/whatsappService", () => ({
  sendWhatsAppUnified: async () => ({ success: true, via: "mock" }),
}));

vi.mock("../src/services/telegramMemoryBotService", () => ({
  telegramMemoryBotService: {
    hydrateFactsFromTelegramCloud: async () => [],
    backupFactToTelegramCloud: async () => false,
  },
}));

vi.mock("../src/services/contactsService", () => ({
  contactsService: {
    getAllContacts: async () => [],
  },
}));

vi.mock("../src/services/whatsapp/whatsappHistoryEngine", () => ({
  whatsappHistoryEngine: {
    getRecentBossContext: async () => [],
  },
}));

vi.mock("../src/services/instagramBotService", () => ({
  instagramBotService: {
    init: async () => {},
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = (rowsRef: () => Array<Record<string, any>>) => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => {
        testState.memoryGetCalls++;
        const rows = rowsRef();
        return {
          empty: rows.length === 0,
          docs: rows.map((r) => ({ id: r.id, ref: { id: r.id }, data: () => ({ ...r }) })),
          forEach: (cb: (d: any) => void) =>
            rows.forEach((r) => cb({ id: r.id, ref: { id: r.id }, data: () => ({ ...r }) })),
        };
      },
      doc: (id: string) => ({
        id,
        get: async () => {
          testState.memoryGetCalls++;
          const found = rowsRef().find((r) => r.id === id);
          return { exists: !!found, id, data: () => (found ? { ...found } : undefined) };
        },
        set: async (data: Record<string, any>) => {
          const rows = rowsRef();
          const idx = rows.findIndex((r) => r.id === id);
          if (idx >= 0) rows[idx] = { id, ...data };
          else rows.unshift({ id, ...data });
        },
        delete: async () => {
          const rows = rowsRef();
          const idx = rows.findIndex((r) => r.id === id);
          if (idx >= 0) rows.splice(idx, 1);
        },
      }),
    };
    return q;
  };

  const mockDb: any = {
    batch: () => ({
      delete: () => {},
      commit: async () => {},
    }),
    collection: (name: string) => {
      if (name === "sessions") {
        return makeQuery(() => testState.sessionDocs);
      }
      if (name === "memory") {
        return {
          doc: (docId: string) => ({
            get: async () => {
              testState.memoryGetCalls++;
              return { exists: false, id: docId, data: () => undefined };
            },
            set: async () => {},
            collection: (sub: string) => {
              if (docId === "personalVault" && sub === "entries") return makeQuery(() => testState.vaultDocs);
              if (docId === "pinnedMemories" && sub === "entries") return makeQuery(() => testState.pinnedDocs);
              if (docId === "sessions" && sub === "entries") return makeQuery(() => testState.sessionDocs);
              if (docId === "unified_facts" && sub === "entries") return makeQuery(() => testState.atomicFacts);
              if (docId === "vector_store" && sub === "entries") return makeQuery(() => testState.vectorDocs);
              return makeQuery(() => []);
            },
          }),
        };
      }
      return makeQuery(() => []);
    },
  };

  return {
    db: mockDb,
    isFirebaseConfigured: true,
    firebaseInitError: null,
  };
});

describe("Lifelong Personal Memory Engine", () => {
  beforeEach(() => {
    testState.vaultDocs[0].exactFact = encryptData("Boss has a Golden Retriever named Bruno adopted in Patna");
    testState.vaultDocs[1].exactFact = encryptData("Boss wants to visit Ladakh on his Himalayan bike in July");
    testState.pinnedDocs[0].fact = encryptData("Boss favorite late night snack is masala Maggi with extra butter");
    testState.sessionDocs[0].summary = encryptData("Boss discussed building the autonomous Sentinel trading bot on AWS Mumbai.");
    testState.memoryGetCalls = 0;
  });

  it("hydrates memoryEngine caches once and serves subsequent recalls with zero Firestore reads", async () => {
    const { memoryEngine } = await import("../src/services/memoryEngine");

    const first = await memoryEngine.getCachedVaultAndPinned();
    expect(first.vault.some((v) => v.exactFact.includes("Bruno"))).toBe(true);
    expect(first.pinned.some((p) => p.fact.includes("Maggi"))).toBe(true);

    const readsAfterHydration = testState.memoryGetCalls;
    expect(readsAfterHydration).toBeGreaterThan(0);

    const second = await memoryEngine.getCachedVaultAndPinned();
    const prompt1 = await memoryEngine.compileLeanMemoryPrompt();
    const prompt2 = await memoryEngine.compileLeanMemoryPrompt();

    expect(second.vault.length).toBe(first.vault.length);
    expect(prompt1).toContain("Bruno");
    expect(prompt2).toBe(prompt1);
    expect(testState.memoryGetCalls).toBe(readsAfterHydration);
  });

  it("supports hybrid keyword + vector recall for old archived memories", async () => {
    const { vectorMemoryService } = await import("../src/services/vectorMemoryService");

    await vectorMemoryService.archiveToVectorStore({
      originalText: "Mera college roll number BTECH-2021-409 tha aur hostel room 312 tha",
      summary: "Boss college roll number is BTECH-2021-409 and hostel room 312",
      sourceType: "session_dialogue",
      dateRangeStr: "05 Jan 2024",
      startTimestamp: 1704412800000,
      endTimestamp: 1704412800000,
      metadata: { keywords: ["college", "roll number", "hostel"] },
    });

    const res = await vectorMemoryService.searchSemanticMemory("mera hostel room aur roll number kya tha", 5, 0.22);
    expect(res.totalMatches).toBeGreaterThan(0);
    expect(res.results.some((r) => r.summary.includes("BTECH-2021-409"))).toBe(true);
  });

  it("exposes more than 12 facts in unifiedMemoryService working memory prompt", async () => {
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    for (let i = 1; i <= 20; i++) {
      await unifiedMemoryService.addAtomicFact(`Durable life milestone number ${i}`, "personal_detail", "telegram", 0.95);
    }

    const workingPrompt = await unifiedMemoryService.getCrossPlatformWorkingMemoryPrompt();
    expect(workingPrompt).toContain("Durable life milestone number 20");
    expect(workingPrompt).toContain("Durable life milestone number 1");
  });

  it("recalls old facts, atomic vault entries, and past sessions in cognitiveMemoryOrchestrator with zero Firestore reads", async () => {
    const { cognitiveMemoryOrchestrator } = await import("../src/services/subagents/cognitiveMemoryOrchestrator");
    const { memoryEngine } = await import("../src/services/memoryEngine");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");

    await unifiedMemoryService.addAtomicFact("Boss ka childhood best friend Amit Ranchi me rehta hai", "relationship", "whatsapp", 0.95);
    await memoryEngine.getCachedVaultAndPinned();
    await memoryEngine.getCachedSessionSummaries();
    const readsBeforeRecall = testState.memoryGetCalls;

    const dogRecall = await cognitiveMemoryOrchestrator.recallMemoriesWithContext("Bruno ke liye kya khana laun?");
    expect(dogRecall.contextPrompt).toContain("Golden Retriever");

    const friendRecall = await cognitiveMemoryOrchestrator.recallMemoriesWithContext("Amit kahan rehta hai?");
    expect(friendRecall.contextPrompt).toContain("Ranchi");

    const sessionRecall = await cognitiveMemoryOrchestrator.recallMemoriesWithContext("Sentinel trading bot ke baare me yaad hai?");
    expect(sessionRecall.contextPrompt).toContain("AWS Mumbai");

    // Zero extra Firestore reads during all three recall queries
    expect(testState.memoryGetCalls).toBe(readsBeforeRecall);
  });

  it("removes superseded facts cleanly via removeMatchingFacts", async () => {
    const { memoryEngine } = await import("../src/services/memoryEngine");
    await memoryEngine.addPersonalVaultFact("personal_preferences", "Boss drinks green tea every morning");

    const before = await memoryEngine.getCachedVaultAndPinned();
    expect(before.vault.some((v) => v.exactFact.includes("green tea"))).toBe(true);

    const removed = await memoryEngine.removeMatchingFacts("green tea");
    expect(removed).toBeGreaterThanOrEqual(1);

    const after = await memoryEngine.getCachedVaultAndPinned();
    expect(after.vault.some((v) => v.exactFact.includes("green tea"))).toBe(false);
  });
});
