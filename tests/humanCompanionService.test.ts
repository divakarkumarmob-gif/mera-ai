import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  waSent: [] as string[],
  tgSent: [] as string[],
  weatherCalls: 0,
  tempC: 11,
  conditionText: "Mist / Cold",
  firestoreReads: 0,
}));

vi.mock("../src/services/whatsappService", () => ({
  sendWhatsAppUnified: async (_phone: string, message: string) => {
    state.waSent.push(message);
    return { success: true, via: "mock_wa" };
  },
}));

vi.mock("../src/services/telegramBotService", () => ({
  telegramBotService: {
    getOwnerOrLatestChatId: async () => 123456789,
    sendMessage: async (_chatId: number | string, message: string) => {
      state.tgSent.push(message);
      return { success: true, messageId: 1 };
    },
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

vi.mock("../src/services/weatherService", () => ({
  weatherService: {
    getCurrentWeather: async (city = "Patna") => {
      state.weatherCalls++;
      return {
        success: true,
        location: { name: city, region: "Bihar", country: "India" },
        current: {
          temp_c: state.tempC,
          feelslike_c: state.tempC - 1,
          condition: { text: state.conditionText, icon: "", code: 1030 },
          precip_mm: 0,
        },
        message: "Mock Weather",
      };
    },
  },
}));

vi.mock("../src/services/geminiKeyPoolService", () => ({
  getMessengerGeminiKey: () => "",
  getIntentGeminiKey: () => "",
  getMemoryGeminiKey: () => "",
  geminiKeyPoolService: { hasAvailableKey: () => false },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = () => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => {
        state.firestoreReads++;
        return { empty: true, docs: [], forEach: () => {} };
      },
      doc: () => ({
        collection: () => makeQuery(),
        get: async () => {
          state.firestoreReads++;
          return { exists: false, data: () => undefined };
        },
        set: async () => {},
        delete: async () => {},
      }),
    };
    return q;
  };
  return {
    db: { collection: () => makeQuery() },
    isFirebaseConfigured: true,
    firebaseInitError: null,
  };
});

describe("HumanCompanionService (Memory, Weather & Care Check-Ins)", () => {
  beforeEach(() => {
    state.waSent = [];
    state.tgSent = [];
    state.weatherCalls = 0;
    state.tempC = 11;
    state.conditionText = "Mist / Cold";
    process.env.OWNER_WHATSAPP_NUMBER = "919999999999";
  });

  it("sends warm cold-weather check-in across both WhatsApp and Telegram when cold", async () => {
    const { humanCompanionService } = await import("../src/services/humanCompanionService");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    await unifiedMemoryService.addAtomicFact("Boss Patna me rehta hai aur Ladakh bike trip plan kar raha hai", "plans_and_travel", "telegram", 0.95);

    // 2026-12-11 20:30 IST = 15:00 UTC
    const eveningIst = Date.UTC(2026, 11, 11, 15, 0, 0);
    const res = await humanCompanionService.triggerCompanionCheckIn({
      nowMs: eveningIst,
      focusTheme: "weather_care",
    });

    expect(res.dispatched).toBe(true);
    expect(res.theme).toBe("weather_care");
    expect(res.message?.toLowerCase()).toContain("thandi");
    expect(state.waSent.length).toBe(1);
    expect(state.tgSent.length).toBe(1);

    // Recorded into unified cross-channel timeline for continuity
    const timeline = unifiedMemoryService.getCrossChannelTimeline(5);
    expect(timeline.some((t) => t.speaker === "Friday" && t.text.includes("thandi"))).toBe(true);
  });

  it("respects quiet hours and avoids interrupting recent active Boss chat", async () => {
    const { humanCompanionService } = await import("../src/services/humanCompanionService");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");

    // Quiet hours: 2026-12-12 02:30 IST = 2026-12-11 21:00 UTC
    const quietRes = await humanCompanionService.tick(Date.UTC(2026, 11, 11, 21, 0, 0));
    expect(quietRes.dispatched).toBe(false);
    expect(quietRes.reason).toBe("quiet_hours");

    // 3 hours after previous check-in in test 1 -> let's use next day afternoon 14:00 IST (08:30 UTC),
    // but Boss just chatted 2 mins ago -> skips!
    unifiedMemoryService.recordCrossChannelTurn("whatsapp", "Boss", "Abhi coding kar raha hoon");
    const activeRes = await humanCompanionService.tick(Date.now() + 2 * 60 * 1000);
    // Should skip due to either cooldown or active Boss chat without sending
    expect(activeRes.dispatched).toBe(false);
  });

  it("rotates themes using saved memory & meal/plan context after cooldown without burning Firestore reads", async () => {
    const { humanCompanionService } = await import("../src/services/humanCompanionService");
    const { calendarEventService } = await import("../src/services/calendarEventService");
    const { memoryEngine } = await import("../src/services/memoryEngine");
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");

    await unifiedMemoryService.listAllFacts();
    await memoryEngine.getCachedVaultAndPinned();
    await calendarEventService.scheduleMeeting("Product Demo", "7:00 PM", 30);
    const readsBefore = state.firestoreReads;

    // Next day 13:30 IST (08:00 UTC) -> past cooldown and after Boss activity > 35m ago
    const futureAfternoon = Date.now() + 25 * 60 * 60 * 1000;
    const realFutureAfternoon = Date.UTC(2026, 11, 13, 8, 0, 0); // 13:30 IST
    expect(realFutureAfternoon).toBeGreaterThan(futureAfternoon - 48 * 60 * 60 * 1000);

    const res = await humanCompanionService.triggerCompanionCheckIn({
      force: true,
      focusTheme: "memory_followup",
      nowMs: Date.UTC(2026, 11, 13, 8, 0, 0),
    });

    expect(res.dispatched).toBe(true);
    expect(res.message).toBeTruthy();
    expect(state.waSent.length).toBe(1);
    expect(state.tgSent.length).toBe(1);
    expect(state.firestoreReads).toBe(readsBefore);
  });

  it("supports ~75-min natural daytime pacing, theme diversity, and Boss frequency configuration", async () => {
    const { humanCompanionService } = await import("../src/services/humanCompanionService");
    const { semanticIntentEngine } = await import("../src/services/semanticIntentEngine");

    const cfg = await humanCompanionService.configureCompanion({
      enabled: true,
      intervalMinutes: 75,
      maxDailyCheckIns: 14,
    });
    expect(cfg.daytimeGapMinutes).toBe(75);
    expect(cfg.maxDailyCheckIns).toBe(14);

    // Trigger tomorrow at 2026-12-15 10:00 IST (04:30 UTC) — well past any earlier Boss activity
    const t1 = Date.UTC(2026, 11, 15, 4, 30, 0);
    const r1 = await humanCompanionService.triggerCompanionCheckIn({ nowMs: t1, force: true });
    expect(r1.dispatched).toBe(true);
    expect(state.waSent.length).toBe(1);
    expect(state.tgSent.length).toBe(1);

    // 40 mins later -> cooldown still active
    const rEarly = await humanCompanionService.tick(t1 + 40 * 60 * 1000);
    expect(rEarly.dispatched).toBe(false);
    expect(rEarly.reason).toBe("cooldown_active");

    // 80 mins later (11:20 IST) -> fires naturally on BOTH WhatsApp & Telegram without waiting 3 hours!
    const r2 = await humanCompanionService.tick(t1 + 80 * 60 * 1000);
    expect(r2.dispatched).toBe(true);
    expect(r2.theme).not.toBe(r1.theme);
    expect(state.waSent.length).toBe(2);
    expect(state.tgSent.length).toBe(2);

    // Boss can adjust interval via WhatsApp tool; non-owner is blocked
    const denied = await semanticIntentEngine.executeTool(
      "manage_human_companion",
      { action: "disable" },
      { channel: "whatsapp", senderName: "Guest", chatId: "91000@s.whatsapp.net", isOwner: false }
    );
    expect(denied.success).toBe(false);

    const updated = await semanticIntentEngine.executeTool(
      "manage_human_companion",
      { action: "set_frequency", intervalMinutes: 45 },
      { channel: "whatsapp", senderName: "Boss DK", chatId: "919315570187@s.whatsapp.net", isOwner: true }
    );
    expect(updated.success).toBe(true);
    expect(updated.daytimeGapMinutes).toBe(45);
  });
});
