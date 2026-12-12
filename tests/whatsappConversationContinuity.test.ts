import { describe, it, expect } from "vitest";
import { baileysLiveStore } from "../src/services/whatsapp/baileysLiveStore";
import { whatsappHistoryEngine } from "../src/services/whatsapp/whatsappHistoryEngine";
import { whatsappGroupSuperPowersEngine } from "../src/services/whatsapp/whatsappGroupSuperPowersEngine";
import { truthVerificationCheckerEngine } from "../src/services/truthVerificationCheckerEngine";
import { buildGeminiChatHistory } from "../src/utils/geminiHistoryHelper";
import type { IncomingMessage } from "../src/services/whatsapp/whatsappTypes";

describe("WhatsApp Conversation Continuity & Anti-Hijack Regression Suite", () => {
  it("never intercepts 1-on-1 DM follow-ups via whatsappGroupSuperPowersEngine", async () => {
    const bossJid = "919315570187@s.whatsapp.net";
    const messages = [
      "ma rahul se milne jaa raha hu",
      "mil kar aa gaye",
      "kisse mila name batoo",
    ];

    for (const text of messages) {
      const res = await whatsappGroupSuperPowersEngine.detectAndResolveNaturalCommand(
        null,
        bossJid,
        "Direct Chat",
        text,
        "DK (Boss)",
        "919315570187",
        bossJid,
        {},
        null,
        true
      );
      expect(res.handled).toBe(false);
    }
  });

  it("does not trigger truth-audit false positives on normal 'kahan' or meeting follow-up queries", () => {
    expect(truthVerificationCheckerEngine.isTruthChallenge("ma rahul se milne jaa raha hu")).toBe(false);
    expect(truthVerificationCheckerEngine.isTruthChallenge("mil kar aa gaye")).toBe(false);
    expect(truthVerificationCheckerEngine.isTruthChallenge("kisse mila name batoo")).toBe(false);
    expect(truthVerificationCheckerEngine.isTruthChallenge("main kahan gaya tha")).toBe(false);
    expect(truthVerificationCheckerEngine.isTruthChallenge("tum jhoot bol rahe ho")).toBe(true);
    expect(truthVerificationCheckerEngine.isTruthChallenge("kahan se mila ye data")).toBe(true);
  });

  it("preserves exact chronological order when recordOutgoing receives historical timestamps", () => {
    const jid = "919777666555@s.whatsapp.net";
    const now = Date.now();
    const t0 = now - 15 * 60 * 1000;
    const t1 = now - 14 * 60 * 1000;
    const t2 = now - 4 * 60 * 1000;
    const t3 = now - 3 * 60 * 1000;

    // Simulate out-of-order Firestore backfill (newest first) followed by older replies
    baileysLiveStore.recordIncoming({
      id: "cont_u2",
      senderPhone: "919777666555",
      senderName: "DK (Boss)",
      senderDisplayName: "DK",
      replyJid: jid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "mil kar aa gaye",
      timestamp: t2,
      dateStr: "Aaj",
      isRead: true,
    });
    baileysLiveStore.recordOutgoing(jid, "Bahut badhiya Boss!", "Friday", true, "cont_b2", t3);
    baileysLiveStore.recordIncoming({
      id: "cont_u1",
      senderPhone: "919777666555",
      senderName: "DK (Boss)",
      senderDisplayName: "DK",
      replyJid: jid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "ma rahul se milne jaa raha hu",
      timestamp: t0,
      dateStr: "Aaj",
      isRead: true,
    });
    baileysLiveStore.recordOutgoing(jid, "Theek hai Boss, Rahul se mil kar aaiye!", "Friday", true, "cont_b1", t1);

    const live = baileysLiveStore.getLiveMessages(jid, 10);
    expect(live).not.toBeNull();
    expect(live!.map((m) => m.text)).toEqual([
      "ma rahul se milne jaa raha hu",
      "Theek hai Boss, Rahul se mil kar aaiye!",
      "mil kar aa gaye",
      "Bahut badhiya Boss!",
    ]);
    expect(live![1].senderPhone).toBe("bot");
    expect(live![3].senderPhone).toBe("bot");
  });

  it("does not match unrelated contacts like 'Ramesh' when looking up 'me'", () => {
    const rameshJid = "919666555444@s.whatsapp.net";
    baileysLiveStore.recordIncoming({
      id: "ramesh_noise_1",
      senderPhone: "919666555444",
      senderName: "Ramesh Kumar",
      senderDisplayName: "Ramesh",
      replyJid: rameshJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "Random message from Ramesh",
      timestamp: Date.now(),
      dateStr: "Abhi",
      isRead: false,
    });

    expect(baileysLiveStore.getLiveMessages("me", 5)).toBeNull();
  });

  it("recalls full multi-turn Boss context across 10-minute gap without leaking other contacts' bot replies", async () => {
    const bossJid = "919555444333@s.whatsapp.net";
    const otherContactJid = "919111222333@s.whatsapp.net";
    const now = Date.now();

    const olderUserMsg: IncomingMessage = {
      id: "boss_hist_1",
      senderPhone: "919555444333",
      senderName: "DK (Boss)",
      senderDisplayName: "DK (Boss)",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "ma rahul se milne jaa raha hu",
      timestamp: now - 12 * 60 * 1000,
      dateStr: "12 mins ago",
      isRead: true,
    };

    const olderBotMsg: IncomingMessage = {
      id: "boss_hist_2",
      senderPhone: "bot",
      senderName: "Friday",
      senderDisplayName: "Friday",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "Ji Boss, Rahul se milkar aaiye!",
      timestamp: now - 11 * 60 * 1000,
      dateStr: "11 mins ago",
      isRead: true,
    };

    const otherBotReply: IncomingMessage = {
      id: "other_bot_1",
      senderPhone: "bot",
      senderName: "Friday",
      senderDisplayName: "Friday",
      replyJid: otherContactJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "Unrelated reply to another contact",
      timestamp: now - 5 * 60 * 1000,
      dateStr: "5 mins ago",
      isRead: true,
    };

    const recentUserMsg: IncomingMessage = {
      id: "boss_hist_3",
      senderPhone: "919555444333",
      senderName: "DK (Boss)",
      senderDisplayName: "DK (Boss)",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "mil kar aa gaye",
      timestamp: now - 2 * 60 * 1000,
      dateStr: "2 mins ago",
      isRead: true,
    };

    const recentBotMsg: IncomingMessage = {
      id: "boss_hist_4",
      senderPhone: "bot",
      senderName: "Friday",
      senderDisplayName: "Friday",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "Welcome back Boss! Kaisi rahi meeting?",
      timestamp: now - 1 * 60 * 1000,
      dateStr: "1 min ago",
      isRead: true,
    };

    const currentQuery: IncomingMessage = {
      id: "boss_hist_5",
      senderPhone: "919555444333",
      senderName: "DK (Boss)",
      senderDisplayName: "DK (Boss)",
      replyJid: bossJid,
      groupId: null,
      groupName: null,
      isGroup: false,
      isUnknownContact: false,
      text: "kisse mila name batoo",
      timestamp: now,
      dateStr: "Abhi",
      isRead: false,
    };

    // Put only the latest 2 into baileysLiveStore, and older ones into messageCache
    // (simulating partial live store after restart while cache/Firestore still has older messages)
    (whatsappHistoryEngine as any).messageCache.unshift(
      olderUserMsg,
      olderBotMsg,
      otherBotReply,
      recentUserMsg,
      recentBotMsg,
      currentQuery
    );
    baileysLiveStore.recordIncoming(recentUserMsg);
    baileysLiveStore.recordOutgoing(bossJid, recentBotMsg.text, "Friday", true, recentBotMsg.id, recentBotMsg.timestamp);
    baileysLiveStore.recordIncoming(currentQuery);

    const ctx = await whatsappHistoryEngine.getRecentBossContext(bossJid, 10);
    const texts = ctx.map((m) => m.text);

    expect(texts).toContain("ma rahul se milne jaa raha hu");
    expect(texts).toContain("mil kar aa gaye");
    expect(texts).not.toContain("Unrelated reply to another contact");

    const built = buildGeminiChatHistory(
      ctx.map((m) => ({
        isBot: m.senderPhone === "bot" || /^(?:friday|bot)/i.test(m.senderName || ""),
        text: m.text,
        timestamp: m.timestamp,
      })),
      "kisse mila name batoo",
      16
    );

    expect(built.history.length).toBe(4);
    expect(built.history[0].role).toBe("user");
    expect(built.history[0].parts[0].text).toBe("ma rahul se milne jaa raha hu");
    expect(built.history[1].role).toBe("model");
    expect(built.history[2].role).toBe("user");
    expect(built.history[2].parts[0].text).toBe("mil kar aa gaye");
    expect(built.history[3].role).toBe("model");
    expect(built.trailingUserText).toBe("");
  });
});
