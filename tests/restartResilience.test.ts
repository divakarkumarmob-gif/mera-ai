import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  automationsDocs: [] as Array<Record<string, any>>,
  systemStateDocs: new Map<string, Record<string, any>>(),
  waSent: [] as Array<{ phone: string; text: string }>,
  tgSent: [] as Array<{ chatId: number | string; text: string }>,
  weatherCalls: 0,
}));

vi.mock("../src/services/whatsappService", () => ({
  sendWhatsAppUnified: async (phone: string, text: string) => {
    state.waSent.push({ phone, text });
    return { success: true, via: "mock_wa" };
  },
}));

vi.mock("../src/services/whatsappBotService", () => ({
  whatsappBotService: {
    sendMessage: async (phone: string, text: string) => {
      state.waSent.push({ phone, text });
      return { success: true };
    },
  },
}));

vi.mock("../src/services/telegramBotService", () => ({
  telegramBotService: {
    sendMessage: async (chatId: number | string, text: string) => {
      state.tgSent.push({ chatId, text });
      return { success: true };
    },
  },
}));

vi.mock("../src/services/telegramMemoryBotService", () => ({
  telegramMemoryBotService: {
    isBotActive: () => false,
    safeSendMessage: async () => {},
  },
}));

vi.mock("../src/services/weatherService", () => ({
  weatherService: {
    getCurrentWeather: async (city = "Patna") => {
      state.weatherCalls++;
      return { success: true, message: `Sunny in ${city}, 28C` };
    },
  },
}));

vi.mock("../src/services/newsService", () => ({
  newsService: {
    getLatestNews: async () => ({ articles: [] }),
  },
}));

vi.mock("../src/services/geminiKeyPoolService", () => ({
  geminiKeyPoolService: { hasAvailableKey: () => false },
}));

vi.mock("../src/services/unifiedMemoryService", () => ({
  unifiedMemoryService: {
    listAllFacts: async () => [],
    runNightlyConsolidation: async () => {},
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeAutomationsQuery = () => {
    const q: any = {
      where: () => q,
      get: async () => ({
        empty: state.automationsDocs.length === 0,
        docs: state.automationsDocs.map((d) => ({ id: d.id, data: () => ({ ...d }) })),
      }),
      doc: (id: string) => ({
        set: async (data: Record<string, any>) => {
          const idx = state.automationsDocs.findIndex((d) => d.id === id);
          if (idx >= 0) state.automationsDocs[idx] = { ...data, id };
          else state.automationsDocs.push({ ...data, id });
        },
        update: async (patch: Record<string, any>) => {
          const idx = state.automationsDocs.findIndex((d) => d.id === id);
          if (idx >= 0) state.automationsDocs[idx] = { ...state.automationsDocs[idx], ...patch };
        },
      }),
    };
    return q;
  };

  const makeSystemStateQuery = () => ({
    doc: (id: string) => ({
      get: async () => {
        const found = state.systemStateDocs.get(id);
        return { exists: !!found, data: () => (found ? { ...found } : undefined) };
      },
      set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
        const existing = state.systemStateDocs.get(id) || {};
        state.systemStateDocs.set(id, opts?.merge ? { ...existing, ...data } : { ...data });
      },
    }),
  });

  const makeEmptyQuery = () => {
    const q: any = {
      where: () => q,
      orderBy: () => q,
      limit: () => q,
      get: async () => ({ empty: true, docs: [], forEach: () => {} }),
      doc: () => ({
        collection: () => makeEmptyQuery(),
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
        update: async () => {},
      }),
    };
    return q;
  };

  return {
    db: {
      collection: (name: string) => {
        if (name === "scheduledAutomations") return makeAutomationsQuery();
        if (name === "systemState") return makeSystemStateQuery();
        return makeEmptyQuery();
      },
    },
    isFirebaseConfigured: true,
    firebaseInitError: null,
  };
});

describe("Restart & Redeploy Resilience", () => {
  beforeEach(() => {
    state.automationsDocs = [];
    state.systemStateDocs.clear();
    state.waSent = [];
    state.tgSent = [];
    state.weatherCalls = 0;
    process.env.OWNER_WHATSAPP_NUMBER = "919999999999";
    process.env.TELEGRAM_OWNER_CHAT_ID = "123456";
  });

  it("catches up missed cron tasks within 30 mins after redeploy without double-firing or firing newly created past-hour tasks", async () => {
    // Task 1: Created yesterday for 06:00 AM daily -> missed during 06:00 redeploy, server recovers at 06:14 AM IST
    const yesterdayEpoch = Date.parse("2026-04-11T10:00:00+05:30");
    state.automationsDocs.push({
      id: "cron_morning_weather",
      type: "recurring_cron",
      title: "Morning Weather",
      targetHour: 6,
      targetMinute: 0,
      timeString: "6:00 AM",
      frequency: "daily",
      actionType: "weather_update",
      city: "Patna",
      status: "active",
      createdAt: yesterdayEpoch,
      updatedAt: yesterdayEpoch,
    });

    // Task 2: Created TODAY at 06:10 AM for 06:00 AM -> must NOT falsely catch up today
    state.automationsDocs.push({
      id: "cron_newly_added_past_hour",
      type: "recurring_cron",
      title: "Newly Created 6 AM Weather",
      targetHour: 6,
      targetMinute: 0,
      timeString: "6:00 AM",
      frequency: "daily",
      actionType: "weather_update",
      city: "Delhi",
      status: "active",
      createdAt: Date.parse("2026-04-12T06:10:00+05:30"),
      updatedAt: Date.parse("2026-04-12T06:10:00+05:30"),
    });

    const { scheduledAutomationService } = await import("../src/services/scheduledAutomationService");

    // Server boots and runs check at 06:14 AM IST on 2026-04-12
    const recoveryNow = new Date("2026-04-12T06:14:00+05:30");
    await scheduledAutomationService.checkDueAutomations(recoveryNow);

    expect(state.weatherCalls).toBe(1);
    expect(state.waSent.length).toBe(1);
    expect(state.waSent[0].text).toContain("Patna");

    // Second tick 1 minute later must NOT double-fire
    await scheduledAutomationService.checkDueAutomations(new Date("2026-04-12T06:15:00+05:30"));
    expect(state.weatherCalls).toBe(1);
    expect(state.waSent.length).toBe(1);
  });

  it("persists morning briefing state across simulated server restarts so briefing is never duplicated", async () => {
    const { proactiveExecutiveService } = await import("../src/services/proactiveExecutiveService");
    proactiveExecutiveService.resetDaemonStateForTest();

    // 08:05 AM IST on 2026-04-12 -> sends morning briefing once and persists state
    const morningTime = new Date("2026-04-12T08:05:00+05:30");
    await proactiveExecutiveService.cronTick(morningTime);

    expect(state.waSent.length).toBe(1);
    expect(state.tgSent.length).toBe(1);
    expect(state.systemStateDocs.get("proactiveExecutive")?.lastBriefingDateStr).toBe("2026-04-12");

    // Simulate server restart at 08:10 AM IST (RAM wiped, re-hydrates from DB)
    proactiveExecutiveService.resetDaemonStateForTest();
    await proactiveExecutiveService.cronTick(new Date("2026-04-12T08:10:00+05:30"));

    // Still only 1 morning briefing sent today!
    expect(state.waSent.length).toBe(1);
    expect(state.tgSent.length).toBe(1);
  });

  it("notifies about unanswered messages at most once every 24 hours even across restarts", async () => {
    const { proactiveExecutiveService } = await import("../src/services/proactiveExecutiveService");
    proactiveExecutiveService.resetDaemonStateForTest();

    const checkSpy = vi
      .spyOn(proactiveExecutiveService, "checkPendingUnansweredMessages")
      .mockResolvedValue({
        count: 1,
        alerts: [
          {
            platform: "WhatsApp",
            senderName: "Rahul",
            senderId: "919876543210",
            messageText: "Bhai notes bhejna",
            timestamp: Date.parse("2026-04-12T06:00:00+05:30"),
            hoursWaiting: 4,
            priority: "high",
          },
        ],
        formattedSummary: "1 pending message from Rahul",
      });

    try {
      // Day 1 at 10:00 AM IST -> sends 1st alert
      await proactiveExecutiveService.cronTick(new Date("2026-04-12T10:00:00+05:30"));
      expect(state.waSent.length).toBe(1);

      // 2 hours later, 11 hours later, and next morning 09:00 AM (23h later) after simulated restart -> still NO second alert!
      await proactiveExecutiveService.cronTick(new Date("2026-04-12T12:00:00+05:30"));
      await proactiveExecutiveService.cronTick(new Date("2026-04-12T21:00:00+05:30"));
      proactiveExecutiveService.resetDaemonStateForTest();
      await proactiveExecutiveService.cronTick(new Date("2026-04-13T09:00:00+05:30"));
      expect(state.waSent.length).toBe(1);

      // Exactly 24 hours later (Day 2 10:00 AM IST) -> allows the next daily alert
      await proactiveExecutiveService.cronTick(new Date("2026-04-13T10:00:00+05:30"));
      expect(state.waSent.length).toBe(2);
    } finally {
      checkSpy.mockRestore();
    }
  });
});
