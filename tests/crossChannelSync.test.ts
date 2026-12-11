import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  waSent: [] as Array<{ phone: string; message: string }>,
  tgSent: [] as Array<{ chatId: number | string; message: string }>,
  calendarGetCalls: 0,
  reminderGetCalls: 0,
  calendarDocs: [] as Array<Record<string, any>>,
  reminderDocs: [] as Array<Record<string, any>>,
}));

vi.mock("../src/services/whatsappService", () => ({
  sendWhatsAppUnified: async (phone: string, message: string) => {
    state.waSent.push({ phone, message });
    return { success: true, via: "mock_wa" };
  },
}));

vi.mock("../src/services/telegramBotService", () => ({
  telegramBotService: {
    getOwnerOrLatestChatId: async () => 123456789,
    sendMessage: async (chatId: number | string, message: string) => {
      state.tgSent.push({ chatId, message });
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
  instagramBotService: {
    init: async () => {},
  },
}));

vi.mock("../src/services/whatsapp/whatsappHistoryEngine", () => ({
  whatsappHistoryEngine: {
    getRecentBossContext: async () => [
      {
        senderPhone: "919999999999",
        senderName: "Boss DK",
        text: "WhatsApp par check kar raha hoon",
        dateStr: "08:30 PM",
        timestamp: 1000,
      },
    ],
  },
}));

vi.mock("../src/services/liveCircadianSessionService", () => ({
  liveCircadianSessionService: {
    getRecentDialogueTurns: async () => [],
  },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = (rowsRef: () => Array<Record<string, any>>, onGet?: () => void) => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => {
        onGet?.();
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
        collection: () => makeQuery(() => []),
        get: async () => {
          onGet?.();
          const found = rowsRef().find((r) => r.id === id);
          return { exists: !!found, id, data: () => (found ? { ...found } : undefined) };
        },
        set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
          const rows = rowsRef();
          const idx = rows.findIndex((r) => r.id === id);
          if (idx >= 0) {
            rows[idx] = opts?.merge ? { ...rows[idx], ...data } : { id, ...data };
          } else {
            rows.unshift({ id, ...data });
          }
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

  return {
    db: {
      collection: (name: string) => {
        if (name === "calendar_events") return makeQuery(() => state.calendarDocs, () => state.calendarGetCalls++);
        if (name === "reminders") return makeQuery(() => state.reminderDocs, () => state.reminderGetCalls++);
        return makeQuery(() => []);
      },
    },
    isFirebaseConfigured: true,
    firebaseInitError: null,
  };
});

describe("Cross-Channel Sync (Live Voice <-> WhatsApp <-> Telegram)", () => {
  beforeEach(() => {
    state.waSent = [];
    state.tgSent = [];
    state.calendarGetCalls = 0;
    state.reminderGetCalls = 0;
    process.env.OWNER_WHATSAPP_NUMBER = "919999999999";
  });

  it("parses IST natural time accurately independent of host OS timezone", async () => {
    const { parseIstNaturalTime } = await import("../src/services/crossChannelNotifyService");
    // Base: 2026-12-11T10:00:00.000Z = 2026-12-11 15:30 IST
    const baseNow = Date.UTC(2026, 11, 11, 10, 0, 0);
    const at5pm = parseIstNaturalTime("5:00 PM", { now: baseNow });
    // 5:00 PM IST = 11:30:00 UTC (+90 minutes from 10:00 UTC)
    expect(at5pm).toBe(Date.UTC(2026, 11, 11, 11, 30, 0));

    const in20m = parseIstNaturalTime("in 20 minutes", { now: baseNow });
    expect(in20m).toBe(baseNow + 20 * 60 * 1000);
  });

  it("shares Live Voice, WhatsApp, Telegram turns + meetings + alarms in unified working memory", async () => {
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    const { calendarEventService } = await import("../src/services/calendarEventService");
    const { toolsEngine } = await import("../src/services/toolsEngine");

    unifiedMemoryService.recordCrossChannelTurn("live_voice", "Boss", "Aaj shaam 6 baje investor meeting hai");
    unifiedMemoryService.recordCrossChannelTurn("telegram", "Boss", "Telegram par PDF check kar lena");

    await calendarEventService.scheduleMeeting("Investor Pitch", "6:00 PM", 45, "Google Meet", "live_voice");
    await toolsEngine.addReminder("Take Vitamin D", "in 15 minutes", 15, "live_voice");

    const prompt = await unifiedMemoryService.getCrossPlatformWorkingMemoryPrompt();
    expect(prompt).toContain("[LIVE VOICE |");
    expect(prompt).toContain("investor meeting");
    expect(prompt).toContain("[TELEGRAM |");
    expect(prompt).toContain("Telegram par PDF");
    expect(prompt).toContain("[WHATSAPP |");
    expect(prompt).toContain("Investor Pitch");
    expect(prompt).toContain("Take Vitamin D");
  });

  it("notifies both WhatsApp and Telegram immediately when alarm or meeting is set from Live Voice", async () => {
    const { toolsEngine } = await import("../src/services/toolsEngine");
    const { calendarEventService } = await import("../src/services/calendarEventService");

    await toolsEngine.addReminder("Wake up for Flight", "6:00 AM", 0, "live_voice");
    await calendarEventService.scheduleMeeting("Board Sync", "11:00 AM", 30, "Zoom", "live_voice");

    await vi.waitFor(
      () => {
        expect(state.waSent.map((m) => m.message).join("\n---\n")).toContain("Wake up for Flight");
        expect(state.tgSent.map((m) => m.message).join("\n---\n")).toContain("Wake up for Flight");
        expect(state.waSent.map((m) => m.message).join("\n---\n")).toContain("Board Sync");
        expect(state.tgSent.map((m) => m.message).join("\n---\n")).toContain("Board Sync");
      },
      { timeout: 1500 }
    );
  });

  it("delivers due reminders to Live UI WebSocket, WhatsApp, and Telegram when ReminderScheduler fires", async () => {
    const { toolsEngine } = await import("../src/services/toolsEngine");
    const { reminderScheduler } = await import("../src/services/reminderScheduler");

    // Add an already-due reminder (-10 seconds from now)
    const pastTime = Date.now() - 10_000;
    const dueItem = await toolsEngine.addReminder("Drink Water Alarm", "now", 0);
    dueItem.dueTimestamp = pastTime;

    const livePushes: string[] = [];
    reminderScheduler.start((rem) => livePushes.push(rem.title));
    await new Promise((r) => setTimeout(r, 60));
    reminderScheduler.stop();

    expect(livePushes).toContain("Drink Water Alarm");
    expect(state.waSent.some((m) => m.message.includes("Drink Water Alarm"))).toBe(true);
    expect(state.tgSent.some((m) => m.message.includes("Drink Water Alarm"))).toBe(true);
  });

  it("caches calendar meetings in RAM and exposes meeting/reminder tools in semanticIntentEngine", async () => {
    const { calendarEventService } = await import("../src/services/calendarEventService");
    const { semanticIntentEngine } = await import("../src/services/semanticIntentEngine");

    await calendarEventService.getUpcomingMeetings();
    const callsAfterFirst = state.calendarGetCalls;
    await calendarEventService.getUpcomingMeetings();
    await calendarEventService.getUpcomingMeetings();
    expect(state.calendarGetCalls).toBe(callsAfterFirst);

    const names = semanticIntentEngine.getBossFunctionDeclarations().map((d: any) => d.name);
    expect(names).toContain("schedule_meeting");
    expect(names).toContain("get_upcoming_meetings");
    expect(names).toContain("get_reminders");
  });

  it("emits live cross-channel events and supports get_latest_cross_channel_activity tool mid-call", async () => {
    const { unifiedMemoryService } = await import("../src/services/unifiedMemoryService");
    const { fridayFunctionDeclarations } = await import("../src/live/liveToolDeclarations");
    const { dispatchLiveToolCall } = await import("../src/live/liveToolDispatcher");

    expect(fridayFunctionDeclarations.some((d: any) => d.name === "get_latest_cross_channel_activity")).toBe(true);

    const received: string[] = [];
    const unsubscribe = unifiedMemoryService.onCrossChannelTurn((entry) => {
      received.push(`${entry.channel}:${entry.text}`);
    });

    unifiedMemoryService.recordCrossChannelTurn("whatsapp", "Boss", "Mid-call WhatsApp update: flight 8 PM ko hai");
    unifiedMemoryService.recordCrossChannelTurn("telegram", "Boss", "Telegram update: hotel confirm ho gaya");
    unsubscribe();
    unifiedMemoryService.recordCrossChannelTurn("whatsapp", "Boss", "After unsubscribe");

    expect(received).toContain("whatsapp:Mid-call WhatsApp update: flight 8 PM ko hai");
    expect(received).toContain("telegram:Telegram update: hotel confirm ho gaya");
    expect(received.some((x) => x.includes("After unsubscribe"))).toBe(false);

    const res = await dispatchLiveToolCall(
      { name: "get_latest_cross_channel_activity", args: { channelFilter: "whatsapp", limit: 5 } },
      {
        sessionId: "test_live",
        clientWs: { send: () => {}, readyState: 1 },
        safeSend: () => {},
        connectedClients: new Set(),
        getBaileysEnabled: () => false,
        setBaileysEnabled: () => {},
      }
    );

    expect(res.success).toBe(true);
    expect(res.recentActivity.some((a: any) => a.text.includes("flight 8 PM"))).toBe(true);
    expect(res.recentActivity.every((a: any) => a.channel === "whatsapp")).toBe(true);
  });
});
