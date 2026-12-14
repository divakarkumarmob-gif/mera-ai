import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { whatsappIntelligenceService } from "../src/services/whatsapp/whatsappIntelligenceService";
import { whatsappBotService } from "../src/services/whatsappBotService";
import { contactsService } from "../src/services/contactsService";
import { semanticIntentEngine } from "../src/services/semanticIntentEngine";
import { fridayFunctionDeclarations } from "../src/live/liveToolDeclarations";

describe("WhatsApp Status Viewer (All Contacts) & Boss Status Appreciation", () => {
  const prevOwner = process.env.OWNER_WHATSAPP_NUMBER;

  beforeEach(() => {
    vi.useFakeTimers();
    process.env.OWNER_WHATSAPP_NUMBER = "919315570187";
    (whatsappIntelligenceService as any).statusStories = [];
    (whatsappIntelligenceService as any).notifiedBossStatusIds = new Set<string>();
    vi.spyOn(whatsappIntelligenceService as any, "saveCachedStories").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (prevOwner === undefined) delete process.env.OWNER_WHATSAPP_NUMBER;
    else process.env.OWNER_WHATSAPP_NUMBER = prevOwner;
  });

  it("captures and marks 100% of contacts' (saved & unsaved) and Boss's live WhatsApp statuses as viewed", async () => {
    const readStatusKeys: any[] = [];
    const mockSock = {
      user: { id: "919999000001@s.whatsapp.net" },
      readMessages: vi.fn(async (keys: any[]) => {
        readStatusKeys.push(...keys);
      }),
    };
    (whatsappBotService as any).sock = mockSock;
    vi.spyOn(whatsappBotService, "isSocketConnected").mockReturnValue(true);
    vi.spyOn(contactsService, "findContact").mockImplementation(async (q: string) => {
      if (q.includes("919811111111")) return { name: "Amit", phone: "919811111111" } as any;
      return null;
    });
    vi.spyOn(whatsappBotService, "sendHumanLikeMessage").mockResolvedValue({ key: { id: "sent-review" } });

    // Unsaved number + saved contact + Boss status (even with Math.random() = 0.99, unsaved MUST be viewed!)
    vi.spyOn(Math, "random").mockReturnValue(0.99);

    await whatsappIntelligenceService.recordStatusStory({
      key: { id: "st-unsaved", remoteJid: "status@broadcast", participant: "919822222222@s.whatsapp.net", fromMe: false },
      pushName: "Rohan Unsaved",
      message: { conversation: "Subah ki chai aur code!" },
    });

    await whatsappIntelligenceService.recordStatusStory({
      key: { id: "st-saved", remoteJid: "status@broadcast", participant: "919811111111@s.whatsapp.net", fromMe: false },
      message: { ephemeralMessage: { message: { extendedTextMessage: { text: "Gym done today!" } } } },
    });

    await whatsappIntelligenceService.recordStatusStory({
      key: { id: "st-boss", remoteJid: "status@broadcast", participant: "919315570187@s.whatsapp.net", fromMe: false },
      pushName: "Boss",
      message: { conversation: "Naya AI project launch ho raha hai 🚀" },
    });

    await vi.advanceTimersByTimeAsync(25_000);

    expect(readStatusKeys.length).toBe(3);
    expect(readStatusKeys.map((k) => k.id).sort()).toEqual(["st-boss", "st-saved", "st-unsaved"]);

    const stories = await whatsappIntelligenceService.getRecentStatusStories(10);
    expect(stories.length).toBe(3);
    expect(stories.every((s) => s.viewed === true)).toBe(true);
    expect(stories.find((s) => s.id === "st-unsaved")?.senderName).toBe("Rohan Unsaved");
    expect(stories.find((s) => s.id === "st-saved")?.senderName).toBe("Amit");
  });

  it("proactively reviews Boss's status and sends a genuine Hinglish appreciation once without duplicate spam", async () => {
    (whatsappBotService as any).sock = {
      user: { id: "919999000001@s.whatsapp.net" },
      readMessages: vi.fn(async () => {}),
    };
    vi.spyOn(whatsappBotService, "isSocketConnected").mockReturnValue(true);
    const sendSpy = vi
      .spyOn(whatsappBotService, "sendHumanLikeMessage")
      .mockResolvedValue({ key: { id: "boss-review-msg" } });

    await whatsappIntelligenceService.recordStatusStory({
      key: { id: "st-boss-unique", remoteJid: "status@broadcast", participant: "919315570187@s.whatsapp.net", fromMe: false },
      message: { extendedTextMessage: { text: "Hard work beats talent when talent doesn't work hard." } },
    });

    await vi.advanceTimersByTimeAsync(10_000);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [targetJid, sentText] = sendSpy.mock.calls[0];
    expect(targetJid).toBe("919315570187@s.whatsapp.net");
    expect(sentText).toContain("Hard work beats talent");
    expect(sentText.toLowerCase()).toMatch(/accha|classy|solid|status/);

    // Duplicate call for same status ID should NOT re-send
    const bossStory = (await whatsappIntelligenceService.getRecentStatusStories(5, "boss"))[0];
    const secondTry = await whatsappIntelligenceService.notifyBossAboutBossStatus(bossStory);
    expect(secondTry.sent).toBe(false);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores expired (>24h) synced statuses and returns full status summary + Boss review via tool & Live Voice declaration", async () => {
    const expiredTsSec = Math.floor((Date.now() - 25 * 60 * 60 * 1000) / 1000);
    await whatsappIntelligenceService.recordStatusStory(
      {
        key: { id: "st-expired", remoteJid: "status@broadcast", participant: "919833333333@s.whatsapp.net" },
        messageTimestamp: expiredTsSec,
        message: { conversation: "Old expired story" },
      },
      { fromHistorySync: true }
    );

    const recentTsSec = Math.floor((Date.now() - 2 * 60 * 60 * 1000) / 1000);
    await whatsappIntelligenceService.recordStatusStory(
      {
        key: { id: "st-recent-sync", remoteJid: "status@broadcast", participant: "919833333333@s.whatsapp.net" },
        messageTimestamp: recentTsSec,
        pushName: "Priya",
        message: { conversation: "Evening coffee at India Gate" },
      },
      { fromHistorySync: true }
    );

    await whatsappIntelligenceService.recordStatusStory(
      {
        key: { id: "st-boss-sync", remoteJid: "status@broadcast", participant: "919315570187@s.whatsapp.net", fromMe: true },
        messageTimestamp: recentTsSec,
        message: { conversation: "Weekend build mode ON!" },
      },
      { fromHistorySync: true }
    );

    const toolRes = await semanticIntentEngine.executeTool(
      "get_recent_whatsapp_statuses",
      { filterContactOrPhone: "all", limit: 20 },
      { channel: "whatsapp", senderName: "Boss", chatId: "919315570187@s.whatsapp.net", isOwner: true }
    );

    expect(toolRes.totalStatusStoriesCount).toBe(2);
    expect(toolRes.formattedReport).toContain("Priya");
    expect(toolRes.formattedReport).toContain("Evening coffee");
    expect(toolRes.bossReview).toContain("Weekend build mode ON!");
    expect(fridayFunctionDeclarations.some((t) => t.name === "get_recent_whatsapp_statuses")).toBe(true);
  });
});
