import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WhatsAppChatQueueEngine } from "../src/services/whatsapp/whatsappChatQueueEngine";
import { humanBotFirewallService, HumanBotFirewallService } from "../src/services/humanBotFirewallService";

describe("WhatsApp Multi-Message Batch Read & 3-5 Min Online Presence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    humanBotFirewallService.cancelScheduledOffline();
  });

  afterEach(() => {
    humanBotFirewallService.cancelScheduledOffline();
    vi.useRealTimers();
  });

  it("aggregates multiple rapid incoming messages into one batch with all messageKeys preserved", async () => {
    const queue = new WhatsAppChatQueueEngine();
    const batches: any[] = [];
    const jid = "919315570187@s.whatsapp.net";

    const k1 = { id: "m1", remoteJid: jid };
    const k2 = { id: "m2", remoteJid: jid };
    const k3 = { id: "m3", remoteJid: jid };

    const cb = async (b: any) => {
      batches.push(b);
    };

    queue.enqueue(jid, { text: "Hii", messageKey: k1, senderName: "Boss", senderPhone: "919315570187", isFromOwner: true, isGroup: false, timestamp: 1000 }, cb);
    queue.enqueue(jid, { text: "Kaise ho", messageKey: k2, senderName: "Boss", senderPhone: "919315570187", isFromOwner: true, isGroup: false, timestamp: 1500 }, cb);
    queue.enqueue(jid, { text: "Aaj ka update do", messageKey: k3, senderName: "Boss", senderPhone: "919315570187", isFromOwner: true, isGroup: false, timestamp: 2000 }, cb);

    expect(queue.hasAnyActiveChatQueue()).toBe(true);

    await vi.advanceTimersByTimeAsync(WhatsAppChatQueueEngine.DEFAULT_DEBOUNCE_MS + 50);

    expect(batches.length).toBe(1);
    expect(batches[0].messageCount).toBe(3);
    expect(batches[0].combinedText).toBe("Hii\nKaise ho\nAaj ka update do");
    expect(batches[0].messageKeys).toEqual([k1, k2, k3]);
    expect(queue.hasAnyActiveChatQueue()).toBe(false);

    queue.destroy();
  });

  it("marks ALL batched messages as read at once and stays online for 3-5 minutes after user stops messaging", async () => {
    const presenceLog: Array<{ status: string; jid?: string }> = [];
    const readCalls: any[][] = [];

    const mockSock = {
      sendPresenceUpdate: async (status: string, jid?: string) => {
        presenceLog.push({ status, jid });
      },
      readMessages: async (keys: any[]) => {
        readCalls.push(keys);
      },
    };

    // Spy sleep to resolve instantaneously in timer test
    const sleepSpy = vi.spyOn(humanBotFirewallService as any, "sleep").mockResolvedValue(undefined);
    const jid = "919315570187@s.whatsapp.net";
    const keys = [{ id: "k1" }, { id: "k2" }, { id: "k3" }];

    await humanBotFirewallService.simulateWhatsAppHumanTyping(
      mockSock,
      jid,
      keys,
      "msg1\nmsg2\nmsg3",
      "Ji Boss, teeno baatein dekh li!"
    );

    // All 3 message keys marked as read in a single readMessages call
    expect(readCalls.length).toBe(1);
    expect(readCalls[0]).toEqual(keys);

    // Should be ONLINE right after reply, and STILL online at 60s (old 15s bug fixed!)
    expect(humanBotFirewallService.isOnlineSessionActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(presenceLog.some((p) => p.status === "unavailable")).toBe(false);
    expect(humanBotFirewallService.isOnlineSessionActive()).toBe(true);

    // User sends another message at 2 mins -> touchUserActivity resets the 3-5 min countdown!
    await vi.advanceTimersByTimeAsync(60_000);
    humanBotFirewallService.touchUserActivity(mockSock);
    await vi.advanceTimersByTimeAsync(120_000); // 2 mins after last touch (4 mins total since first reply)
    expect(presenceLog.some((p) => p.status === "unavailable")).toBe(false);
    expect(humanBotFirewallService.isOnlineSessionActive()).toBe(true);

    // Advance past max 5-min idle window without further messages -> goes OFFLINE naturally
    await vi.advanceTimersByTimeAsync(HumanBotFirewallService.NATURAL_IDLE_OFFLINE_MAX_MS + 1000);
    expect(presenceLog.some((p) => p.status === "unavailable")).toBe(true);
    expect(humanBotFirewallService.isOnlineSessionActive()).toBe(false);

    sleepSpy.mockRestore();
  });

  it("replies quickly without 10-15s offline stall while ALWAYS showing 2-3s of composing (typing...) first", async () => {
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
    const typingPromise = humanBotFirewallService.simulateWhatsAppHumanTyping(
      mockSock,
      "919315570187@s.whatsapp.net",
      [{ id: "fast-1" }],
      "Live cricket score batao",
      "Ji Boss! India 245/3 (38.2 ov) par khel raha hai."
    );

    // Advance fake timers enough for fast read + 2-3s composing -> paused
    await vi.advanceTimersByTimeAsync(4000);
    await typingPromise;

    const composingEvt = events.find((e) => e.event === "presence:composing");
    const pausedEvt = events.find((e) => e.event === "presence:paused");
    expect(composingEvt).toBeDefined();
    expect(pausedEvt).toBeDefined();

    // Composing must start almost immediately (< 500ms, no 10-15s offline sleep!)
    expect(composingEvt!.atMs - startTime).toBeLessThan(500);

    // Visible "typing..." duration must be strictly 2s - 3s (2000ms - 3000ms)
    const visibleTypingDuration = pausedEvt!.atMs - composingEvt!.atMs;
    expect(visibleTypingDuration).toBeGreaterThanOrEqual(HumanBotFirewallService.WHATSAPP_TYPING_MIN_MS);
    expect(visibleTypingDuration).toBeLessThanOrEqual(HumanBotFirewallService.WHATSAPP_TYPING_MAX_MS);
  });
});
