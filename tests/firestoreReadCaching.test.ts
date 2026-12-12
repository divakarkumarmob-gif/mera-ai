import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  codeAgentGetCalls: 0,
  codeAgentDocGetCalls: 0,
  dreamLogsGetCalls: 0,
  gfIntimacyGetCalls: 0,
  waInboxGetCalls: 0,
  tgLogsGetCalls: 0,
  docs: [
    {
      id: "req_1",
      instruction: "Fix caching",
      problemTitle: "Fix caching",
      type: "feature",
      createdBy: "DK",
      status: "pending_approval",
      createdAt: 2000,
      updatedAt: 2000,
      logs: [],
    },
    {
      id: "req_2",
      instruction: "Older task",
      problemTitle: "Older task",
      type: "feature",
      createdBy: "DK",
      status: "completed",
      createdAt: 1000,
      updatedAt: 1000,
      logs: [],
    },
  ],
  dreamLogs: [
    {
      id: "dream_1",
      dateStr: "11 Dec 2026",
      coreLearnings: ["Cache reads"],
      mistakesFixed: [],
      personalityEvolutionSummary: "Optimized",
      timestamp: 5000,
    },
  ],
}));

vi.mock("../src/services/whatsappService", () => ({
  sendWhatsAppUnified: async () => ({ success: true, via: "mock" }),
}));

vi.mock("../src/services/instagramBotService", () => ({
  instagramBotService: {
    getStatus: () => ({ isLoggedIn: false }),
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeCodeAgentQuery = () => ({
    orderBy: () => makeCodeAgentQuery(),
    limit: () => makeCodeAgentQuery(),
    where: () => makeCodeAgentQuery(),
    get: async () => {
      state.codeAgentGetCalls++;
      return {
        empty: state.docs.length === 0,
        docs: state.docs.map((d) => ({ id: d.id, data: () => ({ ...d }) })),
      };
    },
  });

  const makeEmptyCollection = (onGet?: () => void) => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => {
        onGet?.();
        return { empty: true, docs: [], forEach: () => {} };
      },
      doc: (id: string) => ({
        get: async () => {
          onGet?.();
          return { exists: false, id, data: () => undefined };
        },
        set: async () => {},
        delete: async () => {},
        collection: () => makeEmptyCollection(onGet),
      }),
    };
    return q;
  };

  const mockDb = {
    collection: (name: string) => {
      if (name === "codeAgentRequests") {
        return {
          ...makeCodeAgentQuery(),
          doc: (id: string) => ({
            get: async () => {
              state.codeAgentDocGetCalls++;
              const found = state.docs.find((d) => d.id === id);
              return { exists: !!found, id, data: () => (found ? { ...found } : undefined) };
            },
            set: async () => {},
            delete: async () => {
              state.docs = state.docs.filter((d) => d.id !== id);
            },
          }),
        };
      }
      if (name === "memory") {
        return {
          doc: (docId: string) => {
            if (docId === "dream_consolidation") {
              return {
                collection: () => ({
                  orderBy: () => ({
                    limit: () => ({
                      get: async () => {
                        state.dreamLogsGetCalls++;
                        return {
                          empty: state.dreamLogs.length === 0,
                          docs: state.dreamLogs.map((d) => ({ id: d.id, data: () => ({ ...d }) })),
                        };
                      },
                    }),
                  }),
                  doc: () => ({ set: async () => {} }),
                }),
              };
            }
            return {
              get: async () => ({ exists: false, data: () => undefined }),
              set: async () => {},
              collection: () => makeEmptyCollection(),
            };
          },
        };
      }
      if (name === "gf_intimacy_profiles") {
        return {
          ...makeEmptyCollection(() => {
            state.gfIntimacyGetCalls++;
          }),
          get: async () => {
            state.gfIntimacyGetCalls++;
            return {
              empty: false,
              docs: [
                {
                  id: "919999999999@s.whatsapp.net",
                  data: () => ({
                    jid: "919999999999@s.whatsapp.net",
                    sceneCount: 2,
                    lastSceneAt: Date.now() - 2 * 60 * 60 * 1000,
                    updatedAt: Date.now() - 2 * 60 * 60 * 1000,
                    likes: [],
                    kinks: [],
                    limits: [],
                    positions: [],
                    petNames: [],
                    lastSceneSummary: "",
                    lastScene: null,
                    sceneHistory: [],
                  }),
                },
              ],
            };
          },
        };
      }
      if (name === "whatsapp_inbox") {
        return makeEmptyCollection(() => {
          state.waInboxGetCalls++;
        });
      }
      if (name === "telegramMessageLogs") {
        return makeEmptyCollection(() => {
          state.tgLogsGetCalls++;
        });
      }
      return makeEmptyCollection();
    },
    doc: () => ({
      get: async () => ({ exists: false, data: () => undefined }),
      set: async () => {},
    }),
    batch: () => ({
      delete: () => {},
      commit: async () => {},
    }),
  };

  return {
    db: mockDb,
    FieldValue: { serverTimestamp: () => Date.now() },
    default: { apps: [{}], firestore: () => mockDb },
  };
});

describe("Firestore Read Caching (Quota Protection)", () => {
  beforeEach(() => {
    state.codeAgentGetCalls = 0;
    state.codeAgentDocGetCalls = 0;
    state.dreamLogsGetCalls = 0;
    state.gfIntimacyGetCalls = 0;
    state.waInboxGetCalls = 0;
    state.tgLogsGetCalls = 0;
  });

  it("caches codeAgentService reads across repeated polling calls", async () => {
    const { codeAgentService } = await import("../src/services/codeAgentService");

    // Repeated polling (simulates 10 polls from CodeAgentPage)
    for (let i = 0; i < 10; i++) {
      const list = await codeAgentService.getRequests();
      expect(list.length).toBe(2);
    }
    expect(state.codeAgentGetCalls).toBe(1);

    // getRequest & getPendingRequest should serve from RAM cache with 0 extra reads
    const req = await codeAgentService.getRequest("req_1");
    expect(req?.id).toBe("req_1");
    const pending = await codeAgentService.getPendingRequest();
    expect(pending?.id).toBe("req_1");
    expect(state.codeAgentGetCalls).toBe(1);
    expect(state.codeAgentDocGetCalls).toBe(0);

    // addLog should update cache without calling docRef.get()
    await codeAgentService.addLog("req_1", "Test log", "info", "test");
    expect(state.codeAgentDocGetCalls).toBe(0);
    const updatedReq = await codeAgentService.getRequest("req_1");
    expect(updatedReq?.logs?.length).toBe(1);

    // deleteTask should remove from cache immediately without triggering re-query
    await codeAgentService.deleteTask("req_2");
    const afterDelete = await codeAgentService.getRequests();
    expect(afterDelete.map((r) => r.id)).toEqual(["req_1"]);
    expect(state.codeAgentGetCalls).toBe(1);
  });

  it("caches frontierCognitionService.getRecentDreamLogs across repeated dashboard polls", async () => {
    const { frontierCognitionService } = await import("../src/services/frontierCognitionService");

    for (let i = 0; i < 10; i++) {
      const logs = await frontierCognitionService.getRecentDreamLogs();
      expect(logs.length).toBe(1);
      expect(logs[0].id).toBe("dream_1");
    }

    // Hydrated once in init(), zero extra reads on subsequent polls
    expect(state.dreamLogsGetCalls).toBe(1);
  });

  it("caches gf_intimacy_profiles across repeated nudge/recap candidate scans", async () => {
    const { girlfriendProfileService } = await import("../src/services/girlfriendProfileService");

    for (let i = 0; i < 10; i++) {
      const nightCandidates = await girlfriendProfileService.listIntimacyNudgeCandidates();
      const morningCandidates = await girlfriendProfileService.listMorningRecapCandidates();
      expect(nightCandidates.length).toBe(1);
      expect(morningCandidates.length).toBe(1);
    }

    const prof = await girlfriendProfileService.getIntimacyProfile("919999999999@s.whatsapp.net");
    expect(prof.sceneCount).toBe(2);
    expect(state.gfIntimacyGetCalls).toBe(1);
  });

  it("enforces 1-hour cooldown in proactiveExecutiveService.cronTick even when res.count === 0", async () => {
    const { proactiveExecutiveService } = await import("../src/services/proactiveExecutiveService");

    // Force an IST 10:00 AM Date safely >= 2h after constructor's lastUnansweredAlertTs
    const futureDay10AmIst = new Date("2026-12-15T04:30:00.000Z");

    for (let m = 0; m < 10; m++) {
      await proactiveExecutiveService.cronTick(new Date(futureDay10AmIst.getTime() + m * 60 * 1000));
    }

    // Only 1 check during the entire 10-minute span, NOT 10 checks
    expect(state.waInboxGetCalls).toBe(1);
    expect(state.tgLogsGetCalls).toBe(1);

    // 61 minutes later (11:01 AM IST), next hourly check runs once
    await proactiveExecutiveService.cronTick(new Date(futureDay10AmIst.getTime() + 61 * 60 * 1000));
    expect(state.waInboxGetCalls).toBe(2);
    expect(state.tgLogsGetCalls).toBe(2);
  });

  it("tracks active GF sessions in RAM before running background nudge scans", async () => {
    const { WhatsAppGirlfriendEngine } = await import("../src/services/whatsapp/whatsappGirlfriendEngine");
    const engine = new WhatsAppGirlfriendEngine();
    expect(engine.hasActiveGirlfriendSession()).toBe(false);

    await engine.startGirlfriendMode(
      "919999999999@s.whatsapp.net",
      "@gf 10m",
      {},
      "Boss",
      async () => {}
    );
    expect(engine.hasActiveGirlfriendSession()).toBe(true);
    await engine.stopGirlfriendMode("919999999999@s.whatsapp.net", null, false);
    expect(engine.hasActiveGirlfriendSession()).toBe(false);

    const { telegramBotService } = await import("../src/services/telegramBotService");
    expect(telegramBotService.hasActiveGirlfriendSession()).toBe(false);
    telegramBotService.startGirlfriendMode(123456, 10);
    expect(telegramBotService.hasActiveGirlfriendSession()).toBe(true);
    telegramBotService.stopGirlfriendMode(123456);
    expect(telegramBotService.hasActiveGirlfriendSession()).toBe(false);
  });
});
