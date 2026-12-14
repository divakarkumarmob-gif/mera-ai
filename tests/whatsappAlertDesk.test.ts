import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { whatsappAlertDeskService, WhatsAppAlertDeskService } from "../src/services/whatsapp/whatsappAlertDeskService";
import { geminiKeyPoolService } from "../src/services/geminiKeyPoolService";
import { whatsappHistoryEngine } from "../src/services/whatsapp/whatsappHistoryEngine";

describe("WhatsApp Alert Desk Service Suite", () => {
  it("should format and forward media with metadata stamp to desk group", async () => {
    let sentPayload: any = null;
    let targetJid: string = "";

    const mockSock = {
      groupFetchAllParticipating: vi.fn().mockResolvedValue({
        "120363012345678901@g.us": { subject: "Friday Desk 🛡️" }
      }),
      sendMessage: vi.fn().mockImplementation((jid, content) => {
        targetJid = jid;
        sentPayload = content;
        return Promise.resolve({ key: { id: "mock_sent_msg_123" } });
      })
    };

    const dummyBuffer = Buffer.from("fake_image_content");
    const res = await whatsappAlertDeskService.forwardMediaToDesk(mockSock, {
      senderName: "Amit Sharma",
      senderPhone: "919876543210",
      sourceName: "Coding Group",
      userNote: "ye photo dk ko bhej dena, homework hai",
      mediaBuffer: dummyBuffer,
      mediaType: "photo",
      mimeType: "image/jpeg"
    });

    expect(res.success).toBe(true);
    expect(targetJid).toContain("@g.us");
    expect(sentPayload).toBeDefined();
    expect(sentPayload.image).toEqual(dummyBuffer);
    expect(sentPayload.caption).toContain("Forwarded Media for Boss DK");
    expect(sentPayload.caption).toContain("Amit Sharma");
    expect(sentPayload.caption).toContain("919876543210");
    expect(sentPayload.caption).toContain("Coding Group");
    expect(sentPayload.caption).toContain("ye photo dk ko bhej dena, homework hai");
    expect(sentPayload.caption).toContain("Forwarded by Friday Assistant");
  });

  it("should relay outsider 1-on-1 message to desk group", async () => {
    let sentText: string = "";

    const mockSock = {
      groupFetchAllParticipating: vi.fn().mockResolvedValue({
        "120363012345678901@g.us": { subject: "Friday Desk 🛡️" }
      }),
      sendMessage: vi.fn().mockImplementation((jid, content) => {
        sentText = content.text;
        return Promise.resolve({ key: { id: "mock_sent_text_456" } });
      })
    };

    const relayed = await whatsappAlertDeskService.relayOutsiderMessageToDesk(mockSock, {
      senderName: "Rohit Verma",
      senderPhone: "919123456789",
      text: "Hello DK sir, are you free today?"
    });

    expect(relayed).toBe(true);
    expect(sentText).toContain("New Message Alert");
    expect(sentText).toContain("Rohit Verma");
    expect(sentText).toContain("919123456789");
    expect(sentText).toContain("Direct 1-on-1 Chat");
    expect(sentText).toContain("Hello DK sir, are you free today?");
  });

  it("should natively forward media (zero-download) directly using Baileys forward with stamp", async () => {
    let forwardPayload: any = null;
    let targetJid: string = "";

    const mockSock = {
      groupFetchAllParticipating: vi.fn().mockResolvedValue({
        "120363012345678901@g.us": { subject: "Friday Desk 🛡️" }
      }),
      sendMessage: vi.fn().mockImplementation((jid, content) => {
        targetJid = jid;
        forwardPayload = content;
        return Promise.resolve({ key: { id: "mock_sent_fwd_789" } });
      })
    };

    const mockRawMessage = {
      key: { id: "msg_abc_123", remoteJid: "group123@g.us" },
      message: {
        imageMessage: {
          url: "https://mmg.whatsapp.net/v/t62.7118-24/...",
          caption: "original caption",
          mimetype: "image/jpeg",
          fileSha256: Buffer.from("sha256")
        }
      }
    };

    const res = await whatsappAlertDeskService.forwardMediaToDesk(mockSock, {
      senderName: "Pooja Singh",
      senderPhone: "919988776655",
      sourceName: "College Friends",
      userNote: "ye photo boss ko bhej do urgently",
      rawMessage: mockRawMessage,
      mediaType: "photo"
    });

    expect(res.success).toBe(true);
    expect(targetJid).toContain("@g.us");
    expect(forwardPayload).toBeDefined();
    expect(forwardPayload.forward).toBeDefined();
    expect(forwardPayload.force).toBe(true);
    // Stamp must be injected into the forwarded message caption directly
    expect(forwardPayload.forward.message.imageMessage.caption).toContain("Forwarded Media for Boss DK");
    expect(forwardPayload.forward.message.imageMessage.caption).toContain("Pooja Singh");
    expect(forwardPayload.forward.message.imageMessage.caption).toContain("College Friends");
    expect(forwardPayload.forward.message.imageMessage.caption).toContain("ye photo boss ko bhej do urgently");
  });
});

describe("WhatsApp Alert Desk 10-Minute Idle Session Summary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    whatsappAlertDeskService.resetSummarySessionsForTest();
  });

  afterEach(() => {
    whatsappAlertDeskService.resetSummarySessionsForTest();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not send per-message alerts; sends one summary 10 mins after user stops chatting, strictly from current session", async () => {
    const sentMessages: Array<{ jid: string; text: string }> = [];
    const mockSock = {
      groupFetchAllParticipating: vi.fn().mockResolvedValue({
        "120363012345678901@g.us": { subject: "Friday Desk 🛡️" },
      }),
      sendMessage: vi.fn().mockImplementation((jid: string, content: any) => {
        sentMessages.push({ jid, text: content.text });
        return Promise.resolve({ key: { id: `desk_sum_${sentMessages.length}` } });
      }),
    };

    // Seed old historical message in whatsappHistoryEngine that MUST NEVER leak into the new session summary
    whatsappHistoryEngine.unshiftMessage({
      id: "old_hist_1",
      senderPhone: "919111222333",
      senderName: "Karan",
      senderDisplayName: "Karan",
      replyJid: "919111222333@s.whatsapp.net",
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "OLD_HISTORY_FROM_YESTERDAY_DO_NOT_INCLUDE",
      timestamp: Date.now() - 24 * 60 * 60 * 1000,
      dateStr: "Yesterday",
      isRead: true,
    });

    const capturedLlmPrompts: string[] = [];
    const mockLlm: any = {
      models: {
        generateContent: vi.fn().mockImplementation(async ({ contents }: any) => {
          capturedLlmPrompts.push(contents?.[0]?.parts?.[0]?.text || "");
          return { text: "• Karan ne aaj ke meeting time aur assignment ke baare me pucha.\n• Friday ne bataya ki Boss shaam ko check karenge." };
        }),
      },
    };
    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      { client: mockLlm, apiKey: "desk_key", keyIndex: 0 },
    ]);

    // t = 0: User starts messaging
    whatsappAlertDeskService.recordUserMessageForDeskSummary(mockSock, {
      senderName: "Karan",
      senderPhone: "919111222333",
      replyJid: "919111222333@s.whatsapp.net",
      text: "Hi Friday, aaj meeting kitne baje hai?",
    });
    whatsappAlertDeskService.recordBotReplyForDeskSummary(
      "919111222333@s.whatsapp.net",
      "Boss shaam ko update denge."
    );

    // Must NOT send immediately
    expect(sentMessages.length).toBe(0);

    // t = 6 mins: User sends follow-up -> timer resets for another 10 mins
    await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
    expect(sentMessages.length).toBe(0);

    whatsappAlertDeskService.recordUserMessageForDeskSummary(mockSock, {
      senderName: "Karan",
      senderPhone: "919111222333",
      replyJid: "919111222333@s.whatsapp.net",
      text: "Aur mera assignment DK ko dikha dena.",
    });

    // t = 10 mins (only 4 mins since last msg): STILL must not send
    await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
    expect(sentMessages.length).toBe(0);

    // Advance remaining 6 mins (10 mins total since last user message)
    await vi.advanceTimersByTimeAsync(6 * 60 * 1000 + 50);

    expect(sentMessages.length).toBe(1);
    expect(sentMessages[0].jid).toBe("120363012345678901@g.us");
    expect(sentMessages[0].text).toContain("Chat Session Summary");
    expect(sentMessages[0].text).toContain("Karan");
    expect(sentMessages[0].text).toContain("2 msgs");
    expect(capturedLlmPrompts[0]).toContain("Hi Friday, aaj meeting kitne baje hai?");
    expect(capturedLlmPrompts[0]).toContain("Aur mera assignment DK ko dikha dena.");
    expect(capturedLlmPrompts[0]).toContain("Boss shaam ko update denge.");
    expect(capturedLlmPrompts[0]).not.toContain("OLD_HISTORY_FROM_YESTERDAY_DO_NOT_INCLUDE");

    // New session later must NOT include first session's messages
    whatsappAlertDeskService.recordUserMessageForDeskSummary(mockSock, {
      senderName: "Karan",
      senderPhone: "919111222333",
      replyJid: "919111222333@s.whatsapp.net",
      text: "Naya session message: Kal milte hain",
    });
    await vi.advanceTimersByTimeAsync(WhatsAppAlertDeskService.IDLE_SUMMARY_DELAY_MS + 50);

    expect(sentMessages.length).toBe(2);
    expect(capturedLlmPrompts[1]).toContain("Naya session message: Kal milte hain");
    expect(capturedLlmPrompts[1]).not.toContain("aaj meeting kitne baje hai?");
  });
});
