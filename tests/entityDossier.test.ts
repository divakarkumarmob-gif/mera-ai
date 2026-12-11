import { describe, it, expect, vi, beforeEach } from "vitest";

const dossierState = vi.hoisted(() => ({
  contacts: [
    { id: "c_rahul", name: "Rahul Verma", phone: "919876543210", relation: "Childhood Best Friend", dateAdded: "01 Jan 2025", timestamp: 1000 },
  ],
}));

vi.mock("../src/services/contactsService", () => ({
  contactsService: {
    getAllContacts: async () => dossierState.contacts,
  },
}));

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
      }),
    };
    return q;
  };
  return { db: { collection: () => makeQuery() }, isFirebaseConfigured: false, firebaseInitError: null };
});

describe("Entity & Project Dossiers (Smart Context Cards)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("aggregates contact info, facts, knowledge graph, meetings, and cross-channel mentions into a single dossier card", async () => {
    const { entityDossierService } = await import("../src/services/entityDossierService");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    const { semanticKnowledgeGraphEngine } = await import("../src/services/semanticKnowledgeGraphEngine");
    const { calendarEventService } = await import("../src/services/calendarEventService");

    await unifiedMemoryService.addAtomicFact("Rahul Verma Ranchi se hai aur Rust seekh raha hai", "relationship", "whatsapp", 0.95);
    await semanticKnowledgeGraphEngine.addOrUpdateRelationship("Boss DK", "Rahul Verma", "college_roommate", {
      sourceType: "person",
      targetType: "person",
    });
    await calendarEventService.scheduleMeeting("Coffee with Rahul", "6:00 PM", 30, "Boring Road");
    unifiedMemoryService.recordCrossChannelTurn("telegram", "Boss", "Rahul ko bike trip ke baare me puchhna hai");

    const card = await entityDossierService.getEntityDossier("Rahul");
    expect(card.found).toBe(true);
    expect(card.entityName).toBe("Rahul Verma");
    expect(card.entityType).toBe("person");
    expect(card.relation).toBe("Childhood Best Friend");
    expect(card.keyFacts.some((f) => f.includes("Rust"))).toBe(true);
    expect(card.graphLinks.some((g) => g.includes("college_roommate"))).toBe(true);
    expect(card.pendingCommitments.some((c) => c.includes("Coffee with Rahul"))).toBe(true);
    expect(card.recentMentions.some((m) => m.includes("bike trip"))).toBe(true);
    expect(card.formattedCard).toContain("🗂️ *Rahul Verma*");
  });

  it("auto-compiles relevant entity dossiers for user queries and surfaces them in cognitive recall & tool executors", async () => {
    const { entityDossierService } = await import("../src/services/entityDossierService");
    const { cognitiveMemoryOrchestrator } = await import("../src/services/subagents/cognitiveMemoryOrchestrator");
    const { semanticIntentEngine } = await import("../src/services/semanticIntentEngine");
    const { dispatchLiveToolCall } = await import("../src/live/liveToolDispatcher");

    const block = await entityDossierService.compileRelevantDossiersForQuery("Rahul se aaj kya baat karni thi?");
    expect(block).toContain("[SMART ENTITY & PROJECT DOSSIERS]");
    expect(block).toContain("Rahul Verma");

    const unrelated = await entityDossierService.compileRelevantDossiersForQuery("Aaj ka mausam kaisa hai?");
    expect(unrelated).toBe("");

    const recalled = await cognitiveMemoryOrchestrator.recallMemoriesWithContext("Rahul ka number aur recent update batao");
    expect(recalled.contextPrompt).toContain("Rahul Verma");

    const tgRes = await semanticIntentEngine.executeTool(
      "get_entity_dossier",
      { entityName: "Rahul" },
      { channel: "telegram", senderName: "Boss", chatId: 1 }
    );
    expect(tgRes.success).toBe(true);
    expect(tgRes.message).toContain("Childhood Best Friend");

    const liveRes = await dispatchLiveToolCall(
      { name: "get_entity_dossier", args: { entityName: "Rahul" } },
      {
        sessionId: "test_live",
        clientWs: { send: () => {}, readyState: 1 },
        safeSend: () => {},
        connectedClients: new Set(),
        getBaileysEnabled: () => false,
        setBaileysEnabled: () => {},
      }
    );
    expect(liveRes.success).toBe(true);
    expect(liveRes.dossier.phone).toBe("919876543210");
  });
});
