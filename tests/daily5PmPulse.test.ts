import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  systemStateDocs: new Map<string, Record<string, any>>(),
  waSent: [] as Array<{ phone: string; text: string }>,
  tgSent: [] as Array<{ chatId: number | string; text: string }>,
}));

vi.mock("../src/services/whatsappBotService", () => ({
  whatsappBotService: {
    sendMessage: async (phone: string, text: string) => {
      state.waSent.push({ phone, text });
      return { success: true };
    },
    getMasterAllCommandsCard: () => "/daily5",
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

vi.mock("../src/services/newsService", () => ({
  newsService: {
    getLatestNews: async () => ({
      success: true,
      articles: [
        { title: "Headline One", source: "PTI" },
        { title: "Headline Two", source: "ANI" },
        { title: "Headline Three", source: "HT" },
        { title: "Headline Four", source: "TOI" },
        { title: "Headline Five", source: "IE" },
        { title: "Headline Six Should Be Trimmed", source: "Extra" },
      ],
    }),
  },
}));

vi.mock("../src/services/geminiKeyPoolService", () => ({
  geminiKeyPoolService: { hasAvailableKey: () => false },
}));

vi.mock("../src/services/unifiedMemoryService", () => ({
  unifiedMemoryService: {
    listAllFacts: async () => [
      { id: "f1", category: "goals", fact: "Boss is preparing for NEET 2027 mock tests" },
      { id: "f2", category: "travel", fact: "Boss planned a bike trip to Ladakh with friends" },
    ],
    getCrossChannelTimeline: () => [],
    recordCrossChannelTurn: () => {},
    runNightlyConsolidation: async () => {},
  },
}));

vi.mock("../src/services/memoryEngine", () => ({
  memoryEngine: {
    getCachedVaultAndPinned: async () => ({ vault: [], pinned: [] }),
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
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
        if (name === "systemState") return makeSystemStateQuery();
        return makeEmptyQuery();
      },
    },
    FieldValue: {},
  };
});

import { proactiveExecutiveService } from "../src/services/proactiveExecutiveService";
import { semanticIntentEngine } from "../src/services/semanticIntentEngine";

describe("Daily 5 PM Pulse (Day, Festival, Top 5 News, Purani Baatein)", () => {
  beforeEach(() => {
    state.systemStateDocs.clear();
    state.waSent.length = 0;
    state.tgSent.length = 0;
    process.env.BOSS_WHATSAPP_PHONE = "919315570187";
    process.env.BOSS_TELEGRAM_CHAT_ID = "123456";
    proactiveExecutiveService.resetDaemonStateForTest();
  });

  it("includes IST day, festival, top 5 news headlines, and rotating old-memory questions", async () => {
    // 2026-12-25 17:00 IST -> Christmas Day (Friday)
    const xmas5Pm = new Date("2026-12-25T17:00:00+05:30").getTime();
    const msg1 = await proactiveExecutiveService.generateDaily5PmPulse(xmas5Pm);

    expect(msg1).toContain("Friday");
    expect(msg1).toContain("Christmas Day");
    expect(msg1).toContain("Headline One");
    expect(msg1).toContain("Headline Five");
    expect(msg1).not.toContain("Headline Six Should Be Trimmed");
    expect(msg1).toContain("NEET 2027");

    // Next call rotates to the second old memory
    const dec14_5Pm = new Date("2026-12-14T17:00:00+05:30").getTime();
    const msg2 = await proactiveExecutiveService.generateDaily5PmPulse(dec14_5Pm);
    expect(msg2).toContain("Monday");
    expect(msg2).toContain("Christmas Day"); // upcoming festival
    expect(msg2).toContain("Ladakh");
  });

  it("triggers automatically once per day at 5:00 PM IST and survives simulated restarts without duplicating", async () => {
    // 4:59 PM IST -> should NOT fire
    await proactiveExecutiveService.cronTick(new Date("2026-12-14T16:59:00+05:30"));
    expect(state.waSent.length).toBe(0);

    // 5:02 PM IST -> fires once
    await proactiveExecutiveService.cronTick(new Date("2026-12-14T17:02:00+05:30"));
    expect(state.waSent.length).toBe(1);
    expect(state.waSent[0].text).toContain("FRIDAY DAILY 5:00 PM PULSE");

    // 5:10 PM IST same day after simulated restart -> does NOT duplicate
    proactiveExecutiveService.resetDaemonStateForTest();
    await proactiveExecutiveService.cronTick(new Date("2026-12-14T17:10:00+05:30"));
    expect(state.waSent.length).toBe(1);

    // Next day 5:01 PM IST -> fires again
    await proactiveExecutiveService.cronTick(new Date("2026-12-15T17:01:00+05:30"));
    expect(state.waSent.length).toBe(2);
  });

  it("allows Boss to switch schedule time or pause from WhatsApp while blocking non-owners", async () => {
    const denied = await semanticIntentEngine.executeTool(
      "manage_daily_5pm_digest",
      { action: "disable" },
      { channel: "whatsapp", senderName: "Stranger", chatId: "910000000000@s.whatsapp.net", isOwner: false }
    );
    expect(denied.success).toBe(false);

    const setAm = await semanticIntentEngine.executeTool(
      "manage_daily_5pm_digest",
      { action: "set_time", timeString: "5:00 AM" },
      { channel: "whatsapp", senderName: "Boss DK", chatId: "919315570187@s.whatsapp.net", isOwner: true }
    );
    expect(setAm.success).toBe(true);
    expect(setAm.formattedTime).toBe("5:00 AM IST");

    // Now 5:01 AM IST should fire
    await proactiveExecutiveService.cronTick(new Date("2026-12-16T05:01:00+05:30"));
    expect(state.waSent.length).toBe(1);
  });
});
