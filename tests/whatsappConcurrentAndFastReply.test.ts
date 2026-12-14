import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { whatsappIdentityAgent } from "../src/services/whatsapp/whatsappIdentityAgent";
import { whatsappTieredRouterAgent } from "../src/services/whatsapp/whatsappTieredRouterAgent";
import { whatsappIntentRouterAgent } from "../src/services/whatsapp/whatsappIntentRouterAgent";
import { whatsappUnknownAssistantEngine } from "../src/services/whatsapp/whatsappUnknownAssistantEngine";
import { whatsappContactsHumanEngine } from "../src/services/whatsapp/whatsappContactsHumanEngine";
import { contactsService } from "../src/services/contactsService";
import { geminiKeyPoolService } from "../src/services/geminiKeyPoolService";
import { humanBotFirewallService } from "../src/services/humanBotFirewallService";
import { baileysLiveStore } from "../src/services/whatsapp/baileysLiveStore";
import { WhatsAppChatQueueEngine } from "../src/services/whatsapp/whatsappChatQueueEngine";
import { accurateTimeService } from "../src/services/accurateTimeService";

describe("Concurrent Boss + Contact + Unknown WhatsApp Replies & Fast Reply Optimization", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("never misclassifies an unknown sender with pushName 'DK' or 'Boss' as BOSS and never drops their reply", async () => {
    const id1 = await whatsappIdentityAgent.resolveIdentity(
      "917777888899",
      "DK",
      "917777888899@s.whatsapp.net",
      false
    );
    expect(id1.isOwner).toBe(false);
    expect(id1.role).toBe("UNKNOWN");
    expect(id1.personaType).toBe("DK_ASSISTANT");

    const id2 = await whatsappIdentityAgent.resolveIdentity(
      "917777888898",
      "Boss",
      "917777888898@s.whatsapp.net",
      false
    );
    expect(id2.isOwner).toBe(false);
    expect(id2.role).toBe("UNKNOWN");

    // Even with an unresolved phone (empty digits), untrusted pushName 'DK' must never escalate to BOSS
    const id3 = await whatsappIdentityAgent.resolveIdentity(
      "",
      "DK",
      "99999999999999@lid",
      false
    );
    expect(id3.isOwner).toBe(false);
    expect(id3.role).toBe("UNKNOWN");
  });

  it("does not misidentify an unknown phone number as a saved contact just because pushName matches", async () => {
    await contactsService.saveContact("Rahul", "919333444555", "friend");

    const unknownWithSamePushName = await whatsappIdentityAgent.resolveIdentity(
      "918888777666",
      "Rahul",
      "918888777666@s.whatsapp.net",
      false
    );
    expect(unknownWithSamePushName.isKnownContact).toBe(false);
    expect(unknownWithSamePushName.role).toBe("UNKNOWN");
    expect(unknownWithSamePushName.personaType).toBe("DK_ASSISTANT");
  });

  it("fails over cleanly across API keys when Boss traffic triggers 429 on primary key", async () => {
    const rateLimitedClient: any = {
      models: {
        generateContent: vi.fn().mockRejectedValue(Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 })),
      },
    };
    const healthyClient: any = {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: "Namaste! Main DK ka assistant hoon, bataiye kya madad kar sakta hoon?",
        }),
      },
    };

    const tierSpy = vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      { client: rateLimitedClient, apiKey: "key_busy", keyIndex: 0 },
      { client: healthyClient, apiKey: "key_healthy", keyIndex: 1 },
    ]);

    const res = await whatsappTieredRouterAgent.processIncomingMessage(
      "Hello, DK available hain kya?",
      "917000111222",
      "Stranger",
      "917000111222@s.whatsapp.net",
      false,
      {}
    );

    expect(res.handled).toBe(true);
    expect(res.executedBy).toBe("UNKNOWN_ASSISTANT_ENGINE");
    expect(res.replyText).toContain("DK ka assistant");
    expect(rateLimitedClient.models.generateContent).toHaveBeenCalled();
    expect(healthyClient.models.generateContent).toHaveBeenCalled();
    tierSpy.mockRestore();
  });

  it("handles concurrent Boss, Saved Contact, and Unknown messages simultaneously without blocking Unknown", async () => {
    const queue = new WhatsAppChatQueueEngine();
    const replies: Array<{ jid: string; text: string; atMs: number }> = [];

    const mockClient: any = {
      models: {
        generateContent: vi.fn().mockImplementation(async ({ contents }: any) => {
          const promptText = contents?.[0]?.parts?.[0]?.text || "";
          if (promptText.includes("DK ka Assistant")) {
            return { text: "Namaste! Main DK ka assistant hoon, kaise madad karoon?" };
          }
          return { text: "Haan bhai, DK thoda busy hai, thodi der me call karega!" };
        }),
      },
    };

    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      { client: mockClient, apiKey: "key_ok", keyIndex: 0 },
    ]);
    await contactsService.saveContact("Aman", "919111222334", "friend");

    const bossJid = "919315570187@s.whatsapp.net";
    const contactJid = "919111222334@s.whatsapp.net";
    const unknownJid = "917777111222@s.whatsapp.net";

    let releaseBoss!: () => void;
    const bossGate = new Promise<void>((resolve) => {
      releaseBoss = resolve;
    });

    const start = Date.now();

    // Boss starts a slow AI turn
    queue.enqueue(
      bossJid,
      {
        text: "Analyze all files",
        messageKey: { id: "b1" },
        senderName: "Boss",
        senderPhone: "919315570187",
        isFromOwner: true,
        isGroup: false,
        timestamp: start,
      },
      async () => {
        await bossGate;
        replies.push({ jid: bossJid, text: "Boss done", atMs: Date.now() - start });
      },
      50
    );

    // Contact & Unknown send messages at the exact same time with fast debounce
    queue.enqueue(
      contactJid,
      {
        text: "Bhai kahan hai DK?",
        messageKey: { id: "c1" },
        senderName: "Aman",
        senderPhone: "919111222334",
        isFromOwner: false,
        isGroup: false,
        timestamp: start,
      },
      async (batch) => {
        const res = await whatsappTieredRouterAgent.processIncomingMessage(
          batch.combinedText,
          batch.senderPhone,
          batch.senderName,
          contactJid,
          false,
          batch.latestMessageKey
        );
        replies.push({ jid: contactJid, text: res.replyText, atMs: Date.now() - start });
      },
      50
    );

    queue.enqueue(
      unknownJid,
      {
        text: "Hello sir, urgent kaam tha",
        messageKey: { id: "u1" },
        senderName: "Unknown",
        senderPhone: "917777111222",
        isFromOwner: false,
        isGroup: false,
        timestamp: start,
      },
      async (batch) => {
        const res = await whatsappTieredRouterAgent.processIncomingMessage(
          batch.combinedText,
          batch.senderPhone,
          batch.senderName,
          unknownJid,
          false,
          batch.latestMessageKey
        );
        replies.push({ jid: unknownJid, text: res.replyText, atMs: Date.now() - start });
      },
      50
    );

    // Wait briefly — Contact and Unknown MUST both finish BEFORE Boss finishes!
    await new Promise((r) => setTimeout(r, 250));

    expect(replies.some((r) => r.jid === contactJid)).toBe(true);
    expect(replies.some((r) => r.jid === unknownJid)).toBe(true);
    expect(replies.some((r) => r.jid === bossJid)).toBe(false);

    releaseBoss();
    await new Promise((r) => setTimeout(r, 50));
    expect(replies.some((r) => r.jid === bossJid)).toBe(true);

    queue.destroy();
  });

  it("isolates non-Boss memory queries to the sender's own chat thread without leaking Boss messages", async () => {
    const bossJid = "919315570187@s.whatsapp.net";
    const unknownJid = "12345678901234@lid";

    baileysLiveStore.recordIncoming({
      id: "boss_secret_1",
      senderPhone: "919315570187",
      senderName: "DK (Boss)",
      senderDisplayName: "DK",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "Mera secret bank pin 9876 hai",
      timestamp: Date.now(),
      dateStr: "Abhi",
      isRead: true,
    });

    const unknownIdentity = await whatsappIdentityAgent.resolveIdentity("", "Guest", unknownJid, false);
    const route = await whatsappIntentRouterAgent.routeIntent(
      "yaad hai pichli baar kya baat hui thi?",
      unknownIdentity,
      unknownJid
    );

    expect(route.intent).toBe("MEMORY_QUERY");
    expect(route.memoryContext || "").not.toContain("9876");
    expect(route.memoryContext || "").not.toContain("secret bank pin");
  });

  it("delivers crisp fastReply typing simulation under 1 second for Contacts & Unknown", async () => {
    vi.useFakeTimers();
    const events: Array<{ event: string; atMs: number }> = [];
    const mockSock = {
      sendPresenceUpdate: async (status: string) => {
        events.push({ event: `presence:${status}`, atMs: Date.now() });
      },
      readMessages: async () => {
        events.push({ event: "readMessages", atMs: Date.now() });
      },
    };

    const startTime = Date.now();
    const p = humanBotFirewallService.simulateWhatsAppHumanTyping(
      mockSock,
      "917777111222@s.whatsapp.net",
      [{ id: "fast-u1" }],
      "Hello",
      "Namaste! Kaise madad kar sakta hoon?",
      { fastReply: true }
    );

    await vi.advanceTimersByTimeAsync(1000);
    await p;

    const composingEvt = events.find((e) => e.event === "presence:composing");
    const pausedEvt = events.find((e) => e.event === "presence:paused");
    expect(composingEvt).toBeDefined();
    expect(pausedEvt).toBeDefined();
    expect(pausedEvt!.atMs - startTime).toBeLessThan(1000);
    humanBotFirewallService.cancelScheduledOffline();
  });

  it("returns crisp assistant & human fallbacks cleanly when all LLM clients fail", async () => {
    const failingClient: any = {
      models: {
        generateContent: vi.fn().mockRejectedValue(new Error("Network error")),
      },
    };
    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      { client: failingClient, apiKey: "bad", keyIndex: 0 },
    ]);

    const unknownIdentity = await whatsappIdentityAgent.resolveIdentity("917000000001", "Guest", "917000000001@s.whatsapp.net", false);
    const unknownRoute = await whatsappIntentRouterAgent.routeIntent("Hello", unknownIdentity, "917000000001@s.whatsapp.net");
    const unknownReply = await whatsappUnknownAssistantEngine.generateAssistantReply("Hello", unknownIdentity, unknownRoute, "917000000001@s.whatsapp.net");
    expect(unknownReply).toContain("DK ka assistant");

    await contactsService.saveContact("Dost", "917000000002", "friend");
    const contactIdentity = await whatsappIdentityAgent.resolveIdentity("917000000002", "Dost", "917000000002@s.whatsapp.net", false);
    const contactRoute = await whatsappIntentRouterAgent.routeIntent("Hello", contactIdentity, "917000000002@s.whatsapp.net");
    const contactReply = await whatsappContactsHumanEngine.generateHumanReply("Hello", contactIdentity, contactRoute, "917000000002@s.whatsapp.net");
    expect(contactReply).toContain("DK abhi thoda busy hai");
  });

  it("injects the exact internet-synced live IST clock (matching Boss) into Unknown and Contact prompts even when local PC clock is wrong", async () => {
    const originalFetch = globalThis.fetch;
    accurateTimeService.stopAutoSync();
    accurateTimeService.resetForTest();

    // Skewed local clock (Dec 14, 2026) while true internet UTC is Apr 12, 2026 14:00:00 GMT (07:30 pm IST, Sunday)
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-14T14:50:00Z"));
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.com")) {
        return new Response(null, {
          status: 200,
          headers: { date: "Sun, 12 Apr 2026 14:00:00 GMT" },
        });
      }
      throw new Error("Offline");
    }) as any;

    const capturedPrompts: string[] = [];
    const mockClient: any = {
      models: {
        generateContent: vi.fn().mockImplementation(async ({ contents }: any) => {
          const text = contents?.[0]?.parts?.[0]?.text || "";
          capturedPrompts.push(text);
          return { text: "Abhi 07:30 pm IST ho rahe hain." };
        }),
      },
    };
    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      { client: mockClient, apiKey: "key_sync_test", keyIndex: 0 },
    ]);

    try {
      // 1. Unknown asks current time
      const unknownRes = await whatsappTieredRouterAgent.processIncomingMessage(
        "Abhi kitne baje hain?",
        "917888999000",
        "Guest",
        "917888999000@s.whatsapp.net",
        false,
        {}
      );
      expect(unknownRes.handled).toBe(true);
      expect(capturedPrompts[0]).toContain("INTERNET SYNCED");
      expect(capturedPrompts[0]).toMatch(/07:30:/i);
      expect(capturedPrompts[0]).toContain("12 April 2026");
      expect(capturedPrompts[0]).toContain("Sunday");

      // 2. Saved contact asks time in Dubai
      await contactsService.saveContact("Neha", "917888999001", "friend");
      const contactRes = await whatsappTieredRouterAgent.processIncomingMessage(
        "Dubai me abhi kya time hai?",
        "917888999001",
        "Neha",
        "917888999001@s.whatsapp.net",
        false,
        {}
      );
      expect(contactRes.handled).toBe(true);
      expect(contactRes.route?.intent).toBe("TIME_QUERY");
      expect(capturedPrompts[1]).toContain("INTERNET SYNCED");
      expect(capturedPrompts[1]).toContain("Dubai");
      expect(capturedPrompts[1]).toMatch(/06:00:/i); // 14:00 UTC = 18:00 (06:00 pm) Dubai (UTC+4)
    } finally {
      accurateTimeService.stopAutoSync();
      accurateTimeService.resetForTest();
      globalThis.fetch = originalFetch;
    }
  });
});
