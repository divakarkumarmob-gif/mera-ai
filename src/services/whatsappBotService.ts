import * as BaileysModule from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import { useFirestoreAuthState } from "./whatsappAuthState";
import { db } from "./firebaseAdmin";
import { contactsService } from "./contactsService";
import { dailyUpdateService } from "./dailyUpdateService";
import { humanBotFirewallService } from "./humanBotFirewallService";
import { intentClassifierService, ClassifiedIntent, IntentContext } from "./intentClassifierService";
import { dialogueStateTrackerService } from "./dialogueStateTrackerService";
import { visionMemoryService } from "./visionMemoryService";

// Sub-engine imports
import type { QuotedMessageContext, IncomingMessage, WhatsAppStatus } from "./whatsapp/whatsappTypes";
import { whatsappHistoryEngine } from "./whatsapp/whatsappHistoryEngine";
import { baileysLiveStore } from "./whatsapp/baileysLiveStore";
import { whatsappGirlfriendEngine } from "./whatsapp/whatsappGirlfriendEngine";
import { whatsappBossAiEngine } from "./whatsapp/whatsappBossAiEngine";
import { whatsappAutoReplyEngine } from "./whatsapp/whatsappAutoReplyEngine";
import { whatsappMediaRouter } from "./whatsapp/whatsappMediaRouter";
import { whatsappGroupSafetyEngine } from "./whatsapp/whatsappGroupSafetyEngine";
import { whatsappGroupSuperPowersEngine } from "./whatsapp/whatsappGroupSuperPowersEngine";
import { whatsappSessionHealthEngine } from "./whatsapp/whatsappSessionHealthEngine";
import { whatsappMetaAiBridgeEngine } from "./whatsapp/whatsappMetaAiBridgeEngine";
import { girlfriendProfileService } from "./girlfriendProfileService";
import { whatsappAlertDeskService } from "./whatsapp/whatsappAlertDeskService";
import { fridayStudyService } from "./fridayStudyService";
import { neetTestPrepScheduler } from "./neetTestPrepScheduler";
import { whatsappChatQueueEngine } from "./whatsapp/whatsappChatQueueEngine";
import { whatsappTieredRouterAgent } from "./whatsapp/whatsappTieredRouterAgent";
import { accurateTimeService } from "./accurateTimeService";

export type { QuotedMessageContext, IncomingMessage, WhatsAppStatus };

export interface TargetGirlfriendCommandResult {
  isTargetCommand: boolean;
  isInvalidTarget?: boolean;
  action: "start" | "stop";
  targetRaw: string;
  cleanPhone: string;
  targetJid: string;
  durationMinutes: number;
  mood: "romantic" | "sassy" | "caring" | "naughty" | "cute" | "mix" | "mode_b";
  isModeB: boolean;
  contactName?: string;
  isSelf: boolean;
}

// Resolve Baileys exports safely across CJS/ESM bundling
const baileys: any = BaileysModule;
const makeWASocket = baileys.default?.default || baileys.default || baileys.makeWASocket || baileys;
const DisconnectReason = baileys.DisconnectReason || baileys.default?.DisconnectReason;
const fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion || baileys.default?.fetchLatestBaileysVersion;
const Browsers = baileys.Browsers || baileys.default?.Browsers;

type WASocket = any;

const sessionMetaDoc = () => db.collection("whatsapp_auth").doc("session").collection("meta").doc("phone_meta");

class WhatsAppBotService {
  private sock: WASocket | null = null;
  private isConnected = false;
  private pairingCode: string | null = null;
  private qrCodeDataUrl: string | null = null;
  private dedicatedPhone: string | null = null;
  private clearAuthFn: (() => Promise<void>) | null = null;
  private reconnectTimer: any = null;
  private keepAliveTimer: any = null;
  private scheduledMessageTimer: any = null;
  private pairingCodeMode = false;

  private groupNameCache: Map<string, string> = new Map();
  private messageCallback: ((msg: IncomingMessage) => void) | null = null;
  private callTriggerCallback: ((data: { callerName: string; isOwner: boolean; callId: string }) => void) | null = null;
  private autoReplyEnabled = true;
  private baileysEnabled = true;
  private botSentMessageIds: Set<string> = new Set();
  private trackSentMessageId(id?: string | null) {
    if (!id) return;
    this.botSentMessageIds.add(id);
    if (this.botSentMessageIds.size > 500) {
      const oldest = Array.from(this.botSentMessageIds).slice(0, 100);
      oldest.forEach((mid) => this.botSentMessageIds.delete(mid));
    }
  }
  private recentActiveJids: Set<string> = new Set();
  private pendingBatchReadKeys: Map<string, any[]> = new Map();
  private pendingVoiceDebounce: Map<
    string,
    {
      timer: NodeJS.Timeout;
      senderName: string;
      senderPhone: string;
      transcribed: string;
      replyJid: string;
      messageKey: any;
      quotedMessage?: QuotedMessageContext | null;
    }
  > = new Map();

  private nightNudgeTimer: any = null;

  constructor() {
    accurateTimeService.startAutoSync();
    this.restorePhoneFromFirestore().then(() => {
      this.initSocket().catch((err) => {
        console.log("[WhatsAppBot] Init standby:", err?.message || err);
      });
    });
    this.startGirlfriendNightNudgeLoop();
  }

  // ── Late-night Mode-B proactive nudge (23:00–01:30 IST, proven intimate chats only) ──
  // Wo khud ping karti hai jab tum soye nahi: max 1/night/chat, active chat ko interrupt nahi.

  private startGirlfriendNightNudgeLoop(): void {
    if (this.nightNudgeTimer) return;
    this.nightNudgeTimer = setInterval(() => {
      this.runGirlfriendNightNudgePass().catch(() => {});
      this.runMorningRecapPass().catch(() => {});
    }, 15 * 60 * 1000);
  }

  // ── Morning-after recap (08:00–09:30 IST): kal raat ka recap + aaj raat ka tease ──

  private async runMorningRecapPass(): Promise<void> {
    try {
      if (!this.isConnected || !this.sock) return;
      const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const h = ist.getHours();
      const m = ist.getMinutes();
      const inWindow = (h === 8) || (h === 9 && m <= 30);
      if (!inWindow) return;

      const { whatsappGirlfriendEngine } = await import("./whatsapp/whatsappGirlfriendEngine");
      // Skip candidate lookup altogether if no WhatsApp chat has GF mode active
      if (!whatsappGirlfriendEngine.hasActiveGirlfriendSession()) return;

      const { girlfriendProfileService } = await import("./girlfriendProfileService");
      const candidates = await girlfriendProfileService.listMorningRecapCandidates();
      // WhatsApp jids only (Telegram numeric chatIds are handled by telegramBotService),
      // AND only chats with GF mode ACTIVE right now — normal mode me kuch nahi jayega.
      const mine = candidates
        .filter((c) => String(c.jid || "").includes("@"))
        .filter((c) => {
          try {
            return whatsappGirlfriendEngine.isGirlfriendModeActive(c.jid);
          } catch {
            return false;
          }
        })
        .slice(0, 5);
      if (mine.length === 0) return;

      const todayKey = ist.toDateString();
      for (const c of mine) {
        try {
          const pos = c.lastScene?.position;
          const line = pos
            ? `Good morning baby 🥰 kal raat... ${pos} wala part best tha 😳❤️ poori body meetha dard kar rahi... aaj raat phir? 😏`
            : `Good morning baby 🥰 kal raat kya scene tha... abhi tak nasha hai 😳❤️ aaj raat phir se? 😏`;
          await this.sendHumanLikeMessage(c.jid, line);
          await girlfriendProfileService.markMorningRecapped(c.jid, todayKey);
        } catch {}
      }
    } catch {}
  }

  private async runGirlfriendNightNudgePass(): Promise<void> {
    try {
      if (!this.isConnected || !this.sock) return;
      const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const h = ist.getHours();
      const m = ist.getMinutes();
      const inWindow = h === 23 || h === 0 || (h === 1 && m <= 30);
      if (!inWindow) return;

      const { whatsappGirlfriendEngine } = await import("./whatsapp/whatsappGirlfriendEngine");
      // Skip candidate lookup altogether if no WhatsApp chat has GF mode active
      if (!whatsappGirlfriendEngine.hasActiveGirlfriendSession()) return;

      const { girlfriendProfileService } = await import("./girlfriendProfileService");
      const candidates = await girlfriendProfileService.listIntimacyNudgeCandidates();
      // WhatsApp jids only (Telegram numeric chatIds are handled by telegramBotService),
      // AND only chats with GF mode ACTIVE right now — normal mode me kuch nahi jayega.
      const waOnly = candidates
        .filter((c) => String(c.jid || "").includes("@"))
        .filter((c) => {
          try {
            return whatsappGirlfriendEngine.isGirlfriendModeActive(c.jid);
          } catch {
            return false;
          }
        });
      if (waOnly.length === 0) return;

      const todayKey = ist.toDateString();
      const pool = [
        "soye nahi abhi tak baby? 😏 mujhe neend nahi aa rahi... tumhari yaad aa rahi 🥺",
        "Baby... bistar thanda pad raha hai... tum hote to garam ho jata 😳🔥",
        "Itni raat ko jaag rahe ho? 😏 mere khayal aa rahe hain na... sach batao 🙈",
        "Neend ud gayi meri... tumhari baahon ki aadat ho gayi hai 😔 paas aa jao na 🥺",
      ];
      for (const c of waOnly.slice(0, 5)) {
        try {
          let line = pool[Math.floor(Math.random() * pool.length)];
          if (c.positions.length > 0 && Math.random() < 0.4) {
            line = `yaad hai pichhli baar... ${c.positions[c.positions.length - 1]} wala mood 😏... phir se man kar raha... soye ho ya jaag rahe? 🙈`;
          }
          await this.sendHumanLikeMessage(c.jid, line);
          await girlfriendProfileService.markNightNudged(c.jid, todayKey);
        } catch {}
      }
    } catch {}
  }

  // ── Firestore Phone Persistence ───────────────────────────────────────────

  private async restorePhoneFromFirestore() {
    try {
      const snap = await sessionMetaDoc().get();
      if (snap.exists && (snap.data() as any)?.phone) {
        this.dedicatedPhone = (snap.data() as any).phone;
        console.log(`[WhatsAppBot] Restored saved phone: +${this.dedicatedPhone}`);
      }
    } catch (e) {
      console.warn("[WhatsAppBot] Could not restore saved phone:", e);
    }
  }

  private async savePhoneToFirestore(phone: string) {
    try {
      await sessionMetaDoc().set({ phone, savedAt: Date.now() });
    } catch (e) {
      console.warn("[WhatsAppBot] Could not save phone to Firestore:", e);
    }
  }

  public isSocketConnected(): boolean {
    return this.isConnected;
  }

  // ── Keep-Alive & Schedulers ───────────────────────────────────────────────

  private startKeepAlive() {
    this.stopKeepAlive();
    
    // Natural Gaussian jittered keep-alive ticker (6 to 16 minutes with Box-Muller distribution)
    const scheduleNextKeepAlive = () => {
      const randomIntervalMs = humanBotFirewallService.gaussianRandom(
        10 * 60 * 1000,
        2 * 60 * 1000,
        6 * 60 * 1000,
        16 * 60 * 1000
      );
      this.keepAliveTimer = setTimeout(async () => {
        if (this.sock && this.isConnected) {
          try {
            // 24/7 Active keep-alive presence handling (Sleep mode disabled)
            if (
              whatsappGirlfriendEngine.hasActiveGirlfriendOnline() ||
              humanBotFirewallService.isOnlineSessionActive() ||
              whatsappChatQueueEngine.hasAnyActiveChatQueue()
            ) {
              await this.sock.sendPresenceUpdate("available");
            } else {
              // 24/7 Inbound Entropy: 35% chance to simulate a natural quick human browsing session
              if (Math.random() < 0.35) {
                await humanBotFirewallService.simulateWhatsAppInboundEntropy(this.sock, Array.from(this.recentActiveJids));
              } else {
                await this.sock.sendPresenceUpdate("unavailable");
              }
            }
          } catch (e) {
            console.warn("[WhatsAppBot] Keep-alive ping failed, scheduling safe reconnect:", (e as any)?.message);
            this.isConnected = false;
            this.scheduleReconnect(5000);
          }
        }
        if (this.isConnected) {
          scheduleNextKeepAlive();
        }
      }, randomIntervalMs);
    };

    scheduleNextKeepAlive();
    console.log("[WhatsAppBot] Realistic Human Circadian Keep-Alive active (Gaussian 6-16m intervals with 24/7 Inbound Entropy - Sleep mode disabled).");
  }

  private stopKeepAlive() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private startScheduledMessagesTicker() {
    this.stopScheduledMessagesTicker();
    this.scheduledMessageTimer = setInterval(async () => {
      if (!this.isConnected || !this.sock) return;
      try {
        const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
        await whatsappFeatureEngine.processPendingScheduledMessages((phone, text) =>
          this.sendMessage(phone, text)
        );
        // Midnight Birthday Auto-Wishes Trigger
        await whatsappGroupSuperPowersEngine.checkAndTriggerMidnightBirthdays(this.sock);

        // 03:00 AM IST WhatsApp Circadian Session Reset Trigger (for users active in last 24h)
        const { whatsappCircadianSessionService } = await import("./whatsapp/whatsappCircadianSessionService");
        await whatsappCircadianSessionService.checkAndTriggerCircadianReset();
        await whatsappCircadianSessionService.checkAndTriggerSundayNudge();
      } catch (err) {
        console.warn("[WhatsAppBot] Scheduled message ticker error:", err);
      }
    }, 30 * 1000);
    console.log("[WhatsAppBot] Scheduled messages background ticker active (30s interval).");
  }

  private stopScheduledMessagesTicker() {
    if (this.scheduledMessageTimer) {
      clearInterval(this.scheduledMessageTimer);
      this.scheduledMessageTimer = null;
    }
  }

  private scheduleReconnect(delayMs: number) {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      console.log("[WhatsAppBot] Reconnecting...");
      await this.initSocket();
    }, delayMs);
  }

  // ── Callbacks & History Delegation ────────────────────────────────────────

  public setMessageCallback(cb: (msg: IncomingMessage) => void) {
    this.messageCallback = cb;
  }

  public setCallTriggerCallback(cb: (data: { callerName: string; isOwner: boolean; callId: string }) => void) {
    this.callTriggerCallback = cb;
    whatsappBossAiEngine.setCallTriggerCallback(cb);
  }

  public recordIncomingMessage(msg: IncomingMessage) {
    baileysLiveStore.recordIncoming(msg);
    whatsappHistoryEngine.recordIncomingMessage(msg);
  }

  public async getMessages(params: {
    messageType?: "personal" | "group" | "all";
    senderName?: string;
    groupName?: string;
    dateFilter?: string;
    limit?: number;
  } = {}): Promise<IncomingMessage[]> {
    return whatsappHistoryEngine.getMessages(params);
  }

  public async searchWhatsAppHistory(
    query: string,
    options?: { contact?: string; daysBack?: number; limit?: number }
  ) {
    return whatsappHistoryEngine.searchWhatsAppHistory(query, options);
  }

  public async getConversationSummaryAndHistory(
    targetQuery?: string,
    limit = 30,
    daysBack = 7
  ) {
    return whatsappHistoryEngine.getConversationSummaryAndHistory(targetQuery, limit, daysBack);
  }

  // ── Girlfriend Mode Delegation ────────────────────────────────────────────

  public isGirlfriendModeActive(jid: string): boolean {
    return whatsappGirlfriendEngine.isGirlfriendModeActive(jid);
  }

  public parseGirlfriendDuration(text: string): number {
    return whatsappGirlfriendEngine.parseGirlfriendDuration(text);
  }

  public async startGirlfriendMode(jid: string, rawText: string, messageKey: any, senderName: string): Promise<void> {
    return whatsappGirlfriendEngine.startGirlfriendMode(
      jid,
      rawText,
      messageKey,
      senderName,
      (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
      this.sock
    );
  }

  public async stopGirlfriendMode(jid: string, messageKey: any, isManual: boolean = true): Promise<void> {
    return whatsappGirlfriendEngine.stopGirlfriendMode(
      jid,
      messageKey,
      isManual,
      (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
      this.sock
    );
  }

  /**
   * Parses commands where Boss targets Girlfriend Mode at another phone number or contact
   * e.g. "gf mode on for 9876543210", 'gf mode on for "mobile no"', "gf mode off for 9876543210", etc.
   */
  public async parseTargetGirlfriendCommand(rawText: string): Promise<TargetGirlfriendCommandResult | null> {
    const text = (rawText || "").trim();
    if (!text) return null;

    // Must explicitly request Virtual Girlfriend Mode / Mode B or exiting/stopping GF mode.
    // Never hijack sentences where Boss simply mentions his real girlfriend (e.g. "meri gf is number se msg karegi, respect se baat karna").
    const hasExplicitGfModeKeyword =
      /\b(?:@?gf\s+mode|@?girlfriend\s+mode|girl\s*friend\s+mode|virtual\s+(?:gf|girlfriend|girl\s*friend)|mode\s*b|mode_b)\b/i.test(text) ||
      /^(?:@gf|\/gf|@girlfriend|\/girlfriend)\b/i.test(text) ||
      /\b(?:gf|girlfriend)\s+(?:mode|on|start|chalu|activate|banao|off|stop|band|deactivate|roleplay)\b/i.test(text);
    const hasNormalTargetKeyword = /\b(?:normal\s*mode|exit\s*gf|stop\s*gf|stop\s*girlfriend|exit\s*girlfriend)\b/i.test(text);

    if (!hasExplicitGfModeKeyword && !hasNormalTargetKeyword) {
      return null;
    }

    // Determine Action: stop or start
    const isStop = /\b(?:off|stop|exit|normal|deactivate|band|disable|close|cancel|remove)\b/i.test(text);
    const action: "start" | "stop" = isStop ? "stop" : "start";

    let rawTarget = "";

    // 1. Quoted string: "9876543210" or '9876543210' or "mobile no"
    const quoteMatch = text.match(/["'“]([^"'”]+)["'”]/);
    if (quoteMatch && quoteMatch[1]?.trim()) {
      rawTarget = quoteMatch[1].trim();
    }

    // 2. Look for target following for / to / ke liye / par / pe
    if (!rawTarget) {
      const prepMatch = text.match(/(?:for|to|ke\s*liye|par|pe)\s+["'“]?([+0-9a-zA-Z_\s\-()]+?)["'”]?(?:\s+(?:on|off|start|stop|mode_b|mode\s*b|uncensored|\d+\s*(?:min|mins|minute|minutes|m|hr|hours?|ghante?))|$)/i);
      if (prepMatch && prepMatch[1]?.trim()) {
        rawTarget = prepMatch[1].trim();
      }
    }

    // 3. Target before ke liye: e.g. "9876543210 ke liye gf mode on"
    if (!rawTarget) {
      const beforeKeLiye = text.match(/^["'“]?([+0-9a-zA-Z_\s\-()]+?)["'”]?\s+ke\s*liye\b/i);
      if (beforeKeLiye && beforeKeLiye[1]?.trim()) {
        rawTarget = beforeKeLiye[1].trim();
      }
    }

    // 4. Raw phone number (10 to 15 digits)
    if (!rawTarget) {
      const phoneMatch = text.match(/(?:\+?\d[\d\s\-]{8,14}\d)/);
      if (phoneMatch && phoneMatch[0]?.trim()) {
        rawTarget = phoneMatch[0].trim();
      }
    }

    // 5. Target immediately following gf mode / girlfriend mode
    if (!rawTarget) {
      const afterGf = text.match(/(?:gf\s*mode|girlfriend\s*mode)\s+(?:on\s+)?["'“]?([+0-9a-zA-Z_]+)["'”]?/i);
      if (afterGf && afterGf[1]?.trim()) {
        const candidate = afterGf[1].trim().toLowerCase();
        if (!["on", "off", "start", "stop", "mode_b", "mode", "b", "normal", "romantic", "uncensored"].includes(candidate)) {
          rawTarget = afterGf[1].trim();
        }
      }
    }

    // If no target was found anywhere, this is NOT a targeted command
    if (!rawTarget) {
      return null;
    }

    const targetCleanLower = rawTarget.toLowerCase().trim();

    // Check if target is explicitly Self / Boss
    const selfAliases = ["me", "myself", "self", "boss", "dk", "divakar", "mera", "mere", "mere liye", "apne liye", "apne"];
    if (selfAliases.includes(targetCleanLower)) {
      return {
        isTargetCommand: false,
        action,
        targetRaw: rawTarget,
        cleanPhone: "",
        targetJid: "",
        durationMinutes: 60,
        mood: "romantic",
        isModeB: false,
        isSelf: true,
      };
    }

    // Check if rawTarget is a literal placeholder like "mobile no" or "mobile number" or "number"
    const isPlaceholder = /^(?:mobile\s*no|mobile\s*number|phone\s*no|phone\s*number|number|target\s*no|target\s*number|xxx+|target)$/i.test(targetCleanLower);
    if (isPlaceholder) {
      return {
        isTargetCommand: true,
        isInvalidTarget: true,
        action,
        targetRaw: rawTarget,
        cleanPhone: "",
        targetJid: "",
        durationMinutes: 60,
        mood: "romantic",
        isModeB: false,
        isSelf: false,
      };
    }

    let cleanPhone = rawTarget.replace(/\D/g, "");
    cleanPhone = cleanPhone.replace(/^0+/, "");
    let contactName: string | undefined = undefined;

    const { contactsService } = await import("./contactsService");
    if (cleanPhone.length >= 10) {
      if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
      const contact = await contactsService.findContact(cleanPhone);
      if (contact) contactName = contact.name;
    } else {
      // Try resolving as contact name (e.g. "Priya")
      const contact = await contactsService.findContact(rawTarget);
      if (contact && contact.phone) {
        contactName = contact.name;
        cleanPhone = contact.phone.replace(/\D/g, "").replace(/^0+/, "");
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
      } else {
        // Target was specified (e.g. after 'for'), but neither a valid phone number nor saved contact was found
        return {
          isTargetCommand: true,
          isInvalidTarget: true,
          action,
          targetRaw: rawTarget,
          cleanPhone: "",
          targetJid: "",
          durationMinutes: 60,
          mood: "romantic",
          isModeB: false,
          isSelf: false,
        };
      }
    }

    // Check if cleanPhone is Boss DK's own number
    if (this.isOwnerSender(cleanPhone, "")) {
      return {
        isTargetCommand: false,
        action,
        targetRaw: rawTarget,
        cleanPhone,
        targetJid: `${cleanPhone}@s.whatsapp.net`,
        durationMinutes: 60,
        mood: "romantic",
        isModeB: false,
        isSelf: true,
      };
    }

    // Strip target from text before parsing duration and mood
    const textWithoutTarget = text.replace(rawTarget, "").replace(/["'“”]/g, "");

    // Parse duration
    let durationMinutes = 60;
    const hrMatch = textWithoutTarget.match(/(\d+(?:\.\d+)?)\s*(?:hour|hours|hr|hrs|h|ghante|ghanta)\b/i);
    if (hrMatch) {
      durationMinutes = Math.max(1, Math.min(180, Math.round(parseFloat(hrMatch[1]) * 60)));
    } else {
      const minMatch = textWithoutTarget.match(/(\d+)\s*(?:min|mins|minute|minutes|m)\b/i);
      if (minMatch) {
        durationMinutes = Math.max(1, Math.min(180, parseInt(minMatch[1], 10)));
      }
    }

    // Parse mood & Mode B
    const isModeB = /\b(mode\s*b|mode_b|uncensored|open\s*talk|nsfw)\b/i.test(text);
    const parsedMood = whatsappGirlfriendEngine.parseGirlfriendMood(textWithoutTarget);
    const mood = isModeB ? "mode_b" : (parsedMood || "romantic");
    const targetJid = `${cleanPhone}@s.whatsapp.net`;

    return {
      isTargetCommand: true,
      action,
      targetRaw: rawTarget,
      cleanPhone,
      targetJid,
      durationMinutes,
      mood,
      isModeB,
      contactName,
      isSelf: false,
    };
  }

  public async executeTargetGirlfriendCommand(
    cmd: TargetGirlfriendCommandResult,
    replyJid: string,
    rawText: string,
    messageKey: any
  ): Promise<{ success: boolean; message: string; bossReply: string }> {
    const { cleanPhone, targetJid, contactName, durationMinutes, mood, isModeB, action } = cmd;

    if (action === "stop") {
      const wasActive = this.isGirlfriendModeActive(targetJid);
      await this.stopGirlfriendMode(targetJid, null, true);

      const bossReply =
        `🌸 *Virtual Girlfriend Mode Stopped for Contact!* 🫡✨\n\n` +
        `• 📱 *Target:* \`+${cleanPhone}\`${contactName ? ` (${contactName})` : ""}\n` +
        `• 🔄 *Status:* ${wasActive ? "GF mode successfully turned OFF" : "Target was not in GF mode (already normal)"}\n\n` +
        `_Boss, aapka apna Friday Assistant normal mode me active hai._ 👍`;

      if (replyJid) {
        await this.sendHumanLikeMessage(replyJid, bossReply, rawText, messageKey);
      }
      return { success: true, message: `GF mode stopped for +${cleanPhone}`, bossReply };
    }

    // Action === "start"
    // 1. Grant whitelist access in girlfriendProfileService
    try {
      await girlfriendProfileService.grantAccess(cleanPhone);
    } catch (e) {
      console.warn("[WhatsAppBot] Failed to grant gf access for target:", e);
    }

    // 2. Resolve WhatsApp registered JID if socket is connected
    let finalTargetJid = targetJid;
    if (this.sock) {
      try {
        const [exists] = await this.sock.onWhatsApp(targetJid);
        if (exists && exists.jid) {
          finalTargetJid = exists.jid;
        }
      } catch {}
    }

    // 3. Start Girlfriend Mode on targetJid
    const startCmdText = `@girlfriend ${isModeB ? "mode_b" : mood} ${durationMinutes}`;
    let greetingDelivered = false;
    try {
      await this.startGirlfriendMode(
        finalTargetJid,
        startCmdText,
        null,
        contactName || "Baby"
      );
      greetingDelivered = true;
    } catch (startErr) {
      console.warn("[WhatsAppBot] Error starting GF mode on targetJid:", startErr);
    }

    // 4. Send Confirmation to Boss DK (replyJid)
    const bossReply =
      `✅ *Virtual Girlfriend Mode Activated for Contact!* 💖✨\n\n` +
      `• 📱 *Target Number:* \`+${cleanPhone}\`${contactName ? ` (${contactName})` : ""}\n` +
      `• ⏱️ *Duration:* ${durationMinutes} Minutes\n` +
      `• 🎭 *Mood:* ${isModeB ? "MODE B (100% Uncensored / Open Talk)" : mood.toUpperCase()}\n` +
      `• 🔓 *Authorization:* Auto-whitelisted in Girlfriend Access Control\n` +
      `• 📩 *Activation Greeting:* ${greetingDelivered ? "Delivered to target contact" : "Mode armed (will reply on contact's next message)"}\n\n` +
      `_Boss, ab jab bhi +${cleanPhone} message karegi/karega, Friday unse Virtual Girlfriend persona me baat karegi._\n\n` +
      `🌸 *Notice:* _Aapka apna Friday Assistant 100% normal mode me hi hai — aap par koi GF mode activate nahi hua hai._ 🫡`;

    if (replyJid) {
      await this.sendHumanLikeMessage(replyJid, bossReply, rawText, messageKey);
    }
    return { success: true, message: `GF mode started for +${cleanPhone}`, bossReply };
  }

  public async handleGirlfriendChatMessage(
    jid: string,
    rawText: string,
    messageKey: any,
    isVoiceInput: boolean = false
  ): Promise<void> {
    return whatsappGirlfriendEngine.handleGirlfriendChatMessage(
      jid,
      rawText,
      messageKey,
      isVoiceInput,
      (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
      (j, b, k, m) => this.sendVoiceMessage(j, b, k, m),
      (j, img, cap, k) => this.sendPhotoMessage(j, img, cap, k),
      (j, gif, cap, k) => this.sendGifMessage(j, gif, cap, k),
      this.sock,
      (j, v, cap, k) => this.sendVideoMessage(j, v, cap, k)
    );
  }

  public getSocket() {
    return this.sock;
  }

  public extractQuotedContext(msg: any): QuotedMessageContext | null {
    return whatsappMediaRouter.extractQuotedContext(msg);
  }

  public detectPhotoEditIntent(text: string) {
    return whatsappMediaRouter.detectPhotoEditIntent(text);
  }

  public async handleQuotedMediaSummary(
    replyJid: string,
    rawText: string,
    quotedMessage: QuotedMessageContext,
    messageKey: any,
    isVoiceInput: boolean = false
  ): Promise<boolean> {
    return whatsappMediaRouter.handleQuotedMediaSummary(
      replyJid,
      rawText,
      quotedMessage,
      messageKey,
      this.sock,
      (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
      (j, c, k, fb) => this.sendSafeMediaMessage(j, c, k, fb),
      (j, b, k, m) => this.sendVoiceMessage(j, b, k, m),
      isVoiceInput
    );
  }

  // ── Limits Delegation ─────────────────────────────────────────────────────

  public async getContactReplyLimit(phone: string): Promise<number> {
    return whatsappAutoReplyEngine.getContactReplyLimit(phone);
  }

  public async setContactReplyLimit(contactNameOrPhone: string, newLimit: number) {
    return whatsappAutoReplyEngine.setContactReplyLimit(contactNameOrPhone, newLimit);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  public isOwnerSender(
    senderPhone: string,
    _senderDisplayName = "",
    _senderJid = "",
    contact?: any
  ): boolean {
    const envNumbers = [
      process.env.BOSS_WHATSAPP_PHONE,
      process.env.WHATSAPP_OWNER_NUMBER,
      process.env.WHATSAPP_BOSS_PHONE,
      process.env.OWNER_WHATSAPP_NUMBER,
      process.env.BOSS_WHATSAPP_NUMBER,
      process.env.OWNER_PHONE,
      process.env.BOSS_PHONE,
      process.env.EMERGENCY_CONTACT_PHONE,
    ].filter(Boolean) as string[];

    const cleanSender = (senderPhone || "").replace(/\D/g, "");
    const last10Sender = cleanSender.slice(-10);

    // 1. Strict Phone Number Matching against configured Boss/Owner numbers
    if (last10Sender.length === 10) {
      for (const envNum of envNumbers) {
        const cleanEnv = envNum.replace(/\D/g, "");
        if (!cleanEnv) continue;
        if (cleanSender === cleanEnv) return true;
        const last10Env = cleanEnv.slice(-10);
        if (last10Env.length === 10 && last10Sender === last10Env) {
          return true;
        }
      }
    }

    // 2. Verified database contact with explicit owner/boss relation
    if (contact && last10Sender.length === 10) {
      const rel = (contact.relation || "").toLowerCase().trim();
      if (rel === "owner" || rel === "boss" || rel === "self") return true;
    }

    // CRITICAL SECURITY FIX: Never authenticate Boss by user-controlled pushName/displayName!
    return false;
  }

  private async getGroupName(groupJid: string): Promise<string> {
    if (this.groupNameCache.has(groupJid)) return this.groupNameCache.get(groupJid)!;
    try {
      const meta = await this.sock?.groupMetadata(groupJid);
      const name = meta?.subject || groupJid;
      this.groupNameCache.set(groupJid, name);
      return name;
    } catch {
      return groupJid;
    }
  }

  public unwrapRealMessage(message: any): any {
    if (!message) return null;
    let m = message;
    while (
      m?.ephemeralMessage?.message ||
      m?.viewOnceMessage?.message ||
      m?.viewOnceMessageV2?.message ||
      m?.documentWithCaptionMessage?.message
    ) {
      m =
        m.ephemeralMessage?.message ||
        m.viewOnceMessage?.message ||
        m.viewOnceMessageV2?.message ||
        m.documentWithCaptionMessage?.message;
    }
    return m;
  }

  private extractMessageText(msg: any): string {
    const rawM = msg.message;
    if (!rawM) return "";
    const m = this.unwrapRealMessage(rawM);
    if (!m) return "";
    return (
      m.conversation ||
      m.extendedTextMessage?.text ||
      m.imageMessage?.caption ||
      m.videoMessage?.caption ||
      m.documentMessage?.caption ||
      (m.stickerMessage ? "[Sticker]" : "") ||
      (m.audioMessage ? "[Voice Message]" : "") ||
      (m.imageMessage ? "[Image]" : "") ||
      (m.videoMessage ? "[Video]" : "") ||
      (m.documentMessage ? "[Document]" : "") ||
      (m.contactMessage ? `[Contact: ${m.contactMessage.displayName}]` : "") ||
      // -- Live Location (real-time streaming, shared with timer) --
      (m.liveLocationMessage
        ? `[LiveLocation: Lat ${m.liveLocationMessage.degreesLatitude?.toFixed(6)}, Long ${m.liveLocationMessage.degreesLongitude?.toFixed(6)}, Accuracy: ${Math.round(m.liveLocationMessage.accuracyInMeters || 0)}m, Duration: ${Math.round((m.liveLocationMessage.durationInSeconds || 0) / 60)}min${m.liveLocationMessage.caption ? `, Caption: ${m.liveLocationMessage.caption}` : ""}]`
        : "") ||
      // -- Static Location pin (one-time share) --
      (m.locationMessage
        ? `[Location: Lat ${m.locationMessage.degreesLatitude?.toFixed(6)}, Long ${m.locationMessage.degreesLongitude?.toFixed(6)}${m.locationMessage.name ? `, Place: ${m.locationMessage.name}` : ""}${m.locationMessage.address ? `, Address: ${m.locationMessage.address}` : ""}]`
        : "") ||
      (m.reactionMessage ? `[Reaction: ${m.reactionMessage.text}]` : "") ||
      ""
    );
  }

  // ── Real-Time WhatsApp Call Monitor & Boss Alert Engine ───────────────────
  private recentCallAlerts = new Map<string, number>();

  private async handleIncomingCalls(calls: any[]) {
    if (!Array.isArray(calls) || calls.length === 0) return;

    for (const call of calls) {
      try {
        const callId = String(call.id || "");
        const status = String(call.status || "").toLowerCase();

        // Only alert on incoming ringing/offer state
        if (status !== "offer" && status !== "ringing") continue;

        // Deduplicate call alerts within 45 seconds per callId
        const lastAlert = this.recentCallAlerts.get(callId) || 0;
        if (Date.now() - lastAlert < 45000) continue;
        this.recentCallAlerts.set(callId, Date.now());

        const rawFrom = String(call.from || "");
        const cleanPhone = rawFrom.replace(/\D/g, "");
        if (!cleanPhone) continue;

        // If caller is Boss himself, do not alert Boss
        if (this.isOwnerSender(cleanPhone, "")) continue;

        const isVideo = !!call.isVideo;
        const callTypeStr = isVideo ? "📹 WhatsApp Video Call" : "📞 WhatsApp Voice Call";
        const timeStr = accurateTimeService.now().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

        // Lookup saved contact details
        const { contactsService } = await import("./contactsService");
        const contact = await contactsService.findContact(cleanPhone);
        const callerDisplayName = contact ? `${contact.name}${contact.relation ? ` (${contact.relation})` : ""}` : `+${cleanPhone}`;

        // Get Boss's primary WhatsApp number
        const ownerPhone =
          process.env.WHATSAPP_OWNER_PHONE ||
          process.env.BOSS_WHATSAPP_PHONE ||
          process.env.WHATSAPP_OWNER_NUMBER ||
          process.env.WHATSAPP_BOSS_PHONE ||
          process.env.OWNER_WHATSAPP_NUMBER ||
          process.env.BOSS_WHATSAPP_NUMBER ||
          process.env.OWNER_PHONE ||
          process.env.BOSS_PHONE;

        if (!ownerPhone) continue;

        const alertText =
          `🚨 *INCOMING WHATSAPP CALL ALERT* 📞⚡\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `Boss, aapke WhatsApp number par call aa raha hai!\n\n` +
          `👤 *Caller:* *${callerDisplayName}*\n` +
          `📱 *Number:* \`+${cleanPhone}\`\n` +
          `📞 *Type:* ${callTypeStr}\n` +
          `⏰ *Time:* ${timeStr}\n\n` +
          `_Friday Real-Time Call Monitor Active_ ✨`;

        const { sendWhatsAppUnified } = await import("./whatsappService");
        await sendWhatsAppUnified(ownerPhone, alertText, { channel: "whatsapp2" });
        console.log(`[WhatsAppBot] 📞 Incoming call from ${callerDisplayName} (+${cleanPhone}) alerted to Boss WhatsApp.`);
      } catch (callErr) {
        console.warn("[WhatsAppBot] Error handling incoming call alert:", callErr);
      }
    }
  }

  // ── Session-Idle Chat Summary Relay to Friday Desk ────────────────────────
  public async alertOwnerIncomingMessage(
    senderName: string,
    senderPhone: string,
    messageText: string,
    replyJid?: string
  ): Promise<void> {
    try {
      const cleanSender = (senderPhone || "").replace(/\D/g, "");
      if (!cleanSender && !replyJid) return;

      // Do not record if the sender is Boss himself or the bot's own number
      if (this.dedicatedPhone && cleanSender && cleanSender.slice(-10) === this.dedicatedPhone.replace(/\D/g, "").slice(-10)) return;
      if (cleanSender && this.isOwnerSender(cleanSender, senderName)) return;

      if (this.sock && this.isConnected) {
        whatsappAlertDeskService.recordUserMessageForDeskSummary(this.sock, {
          senderName,
          senderPhone: cleanSender,
          text: messageText,
          replyJid,
          isGroup: false,
          onSentId: (id) => this.trackSentMessageId(id),
        });
      }
    } catch (err) {
      console.warn("[WhatsAppBot] Failed to record incoming message for Desk summary:", err);
    }
  }

  // ── Baileys Message Listener ──────────────────────────────────────────────

  private setupMessageListener() {
    if (!this.sock) return;

    // ── Inject live socket into WhatsApp History Engine for direct WA fetch ──
    // This enables Layer 2 (Baileys live fetch) in getRecentContactContext()
    whatsappHistoryEngine.setSocket(this.sock);

    // ── Listen for WhatsApp History Sync from Phone ──
    this.sock.ev.on("messaging-history.set", async ({ chats, contacts, messages }: any) => {
      try {
        console.log(`[WhatsAppBot] 📥 WhatsApp Phone History Synced: ${chats?.length || 0} chats, ${contacts?.length || 0} contacts, ${messages?.length || 0} messages.`);
        if (contacts && contacts.length > 0) {
          for (const c of contacts) {
            const id = c.id || "";
            const name = c.name || c.notify;
            if (id && name) {
              const phone = id.split("@")[0].replace(/\D/g, "");
              if (phone) {
                contactsService.saveContact(name, phone).catch(() => {});
              }
            }
          }
        }
        if (messages && messages.length > 0) {
          for (const m of messages) {
            try {
              const remoteJid = m.key?.remoteJid || "";
              if (remoteJid === "status@broadcast") {
                try {
                  const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
                  whatsappIntelligenceService.recordStatusStory(m, { fromHistorySync: true }).catch(() => {});
                } catch {}
                continue;
              }
              if (!remoteJid || remoteJid.includes("broadcast")) continue;
              const text = this.extractMessageText(m);
              if (!text) continue;
              const isFromMe = !!m.key?.fromMe;
              const ts = m.messageTimestamp ? Number(m.messageTimestamp) * 1000 : Date.now();
              if (isFromMe) {
                baileysLiveStore.recordOutgoing(remoteJid, text, "Aap (DK)", false, m.key?.id);
              } else {
                const senderPhone = (m.key?.participant || remoteJid).split("@")[0].replace(/\D/g, "");
                const incoming: IncomingMessage = {
                  id: m.key?.id || `sync_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                  senderPhone,
                  senderName: m.pushName || `+${senderPhone}`,
                  senderDisplayName: m.pushName || `+${senderPhone}`,
                  replyJid: remoteJid,
                  groupId: remoteJid.endsWith("@g.us") ? remoteJid : null,
                  groupName: null,
                  isGroup: remoteJid.endsWith("@g.us"),
                  isUnknownContact: false,
                  text,
                  timestamp: ts,
                  dateStr: baileysLiveStore.formatFriendlyIST(ts).formattedBadge,
                  isRead: true,
                };
                baileysLiveStore.recordIncoming(incoming);
                whatsappHistoryEngine.unshiftMessage(incoming);
              }
            } catch {}
          }
        }
      } catch (histErr) {
        console.warn("[WhatsAppBot] Error processing messaging-history.set:", histErr);
      }
    });

    this.sock.ev.on("messages.upsert", async ({ messages, type }: any) => {
      if (type !== "notify" && type !== "append") return;
      if (!Array.isArray(messages) || messages.length === 0) return;

      await Promise.allSettled(
        messages.map(async (msg: any) => {
          try {
            const remoteJid: string = msg.key?.remoteJid || "";
            if (!remoteJid) return;

          if (!remoteJid.includes("broadcast") && !remoteJid.includes("@broadcast")) {
            this.recentActiveJids.add(remoteJid);
            if (this.recentActiveJids.size > 25) {
              const oldest = this.recentActiveJids.values().next().value;
              if (oldest) this.recentActiveJids.delete(oldest);
            }
          }

          // ── Safe WhatsApp 24-Hour Status (Story) Sniffer Hook ──
          if (remoteJid === "status@broadcast") {
            try {
              const { whatsappIntelligenceService } = require("./whatsapp/whatsappIntelligenceService");
              whatsappIntelligenceService.recordStatusStory(msg);
            } catch {}
            return;
          }

          // -- WhatsApp Location / LiveLocation -> Firestore Bridge -------------
          // Whenever someone shares a live location or pin on WhatsApp,
          // store it in device_locations so Friday can answer "X kahan hai?"
          const _rawLocMsg = msg.message;
          const _locPayload = _rawLocMsg?.liveLocationMessage || _rawLocMsg?.locationMessage;
          if (_locPayload && _locPayload.degreesLatitude && _locPayload.degreesLongitude) {
            try {
              const _senderJidRaw = msg.key?.fromMe ? (this.dedicatedPhone ? `${this.dedicatedPhone}@s.whatsapp.net` : remoteJid) : (remoteJid.endsWith("@g.us") ? (msg.key?.participant || remoteJid) : remoteJid);
              const _senderPhone = _senderJidRaw.split("@")[0].split(":")[0].replace(/\D/g, "");
              const _senderLabel = msg.pushName || (msg.key?.fromMe ? "Boss (DK)" : `+${_senderPhone}`);
              const _isLive = !!_rawLocMsg?.liveLocationMessage;
              const { deviceLocationTrackerService } = await import("./deviceLocationTrackerService");
              await deviceLocationTrackerService.receivePing({  
                deviceId: `wa_${_senderPhone}`,
                label: _senderLabel,
                lat: _locPayload.degreesLatitude,
                lon: _locPayload.degreesLongitude,
                accuracy: _locPayload.accuracyInMeters || 0,
              });
              console.log(`[WhatsAppBot] 📍 ${_isLive ? "Live" : "Static"} location from ${_senderLabel} stored -> Firestore (${_locPayload.degreesLatitude.toFixed(4)}, ${_locPayload.degreesLongitude.toFixed(4)})`);
            } catch (_locErr: any) {
              console.warn("[WhatsAppBot] Location bridge error:", _locErr?.message);
            }
          }

          const text = this.extractMessageText(msg);
          if (!text) return;

          const isGroup = remoteJid.endsWith("@g.us");
          const isFromMe = !!msg.key?.fromMe;
          const isBotSelfEcho = isFromMe && !!msg.key?.id && this.botSentMessageIds.has(msg.key.id);

          // ── GLOBAL REACTION INTERCEPTOR & SILENCE GUARD ──
          // Reactions (👍, ❤️, 😂, etc.) are non-verbal metadata, NEVER chat messages.
          const isReactionMsg = !!msg.message?.reactionMessage || text.startsWith("[Reaction:") || text.startsWith("[reaction:") || /^\[Reaction/i.test(text);
          const isSingleReactionEmoji = /^(👍|👎|❤️|🔥|👏|🙏|😂|😍|🎉|👌|💯|⚡|😎|✨|💪|🙌|🤝|💖|😊|🥺|😢|😭|🕊️|💀|🗿|👀)$/u.test(text.trim());

          if (isReactionMsg || isSingleReactionEmoji) {
            const reactionEmoji = msg.message?.reactionMessage?.text || text.trim();
            const targetKeyId = msg.message?.reactionMessage?.key?.id;
            if (reactionEmoji && targetKeyId) {
              const cachedMsg = whatsappHistoryEngine.findCachedMessage((m) => m.id === targetKeyId);
              const targetText = cachedMsg?.botReply || cachedMsg?.text || "[Message]";
              const isBossReact = isFromMe || this.isOwnerSender(remoteJid.replace(/\D/g, ""), msg.pushName || "");
              import("./aiAdvancedLearningService").then(({ aiAdvancedLearningService }) => {
                aiAdvancedLearningService.processEmojiReaction(reactionEmoji, targetText, msg.pushName || "Boss", isBossReact).catch(() => {});
              });
            }
            // CRITICAL: Drop immediately so reactions never enter history or trigger AI replies!
            return;
          }

          // ── WhatsApp Native Inbuilt Meta AI Interception ──
          if (whatsappMetaAiBridgeEngine.isMetaAiMessage(remoteJid)) {
            const downloadFn = async (targetMsg: any) => {
              const dl = baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage;
              if (dl) {
                return await dl(targetMsg, "buffer", {}, { reuploadRequest: this.sock?.updateMediaMessage });
              }
              return Buffer.alloc(0);
            };
            const handled = await whatsappMetaAiBridgeEngine.handleIncomingMetaAiMessage(this.sock, msg, downloadFn);
            if (handled) return;
          }

          if (isFromMe) {
            const ts = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
            const outgoing: IncomingMessage = {
              id: msg.key.id || Math.random().toString(36).substring(2, 9),
              senderPhone: "me",
              senderName: "DK (Boss)",
              senderDisplayName: "Me",
              replyJid: remoteJid,
              groupId: isGroup ? remoteJid : null,
              groupName: isGroup ? await this.getGroupName(remoteJid) : null,
              isGroup,
              isUnknownContact: false,
              text,
              timestamp: ts,
              dateStr: new Date(ts).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              }),
              isRead: true,
            };
            if (!whatsappGirlfriendEngine.isGirlfriendModeActive(remoteJid)) {
              baileysLiveStore.recordOutgoing(remoteJid, text, "Aap (DK)", false, outgoing.id);
              whatsappHistoryEngine.unshiftMessage(outgoing);
              whatsappHistoryEngine.saveToFirestore(outgoing).catch(() => {});
            }

            // Shadow Style Learning: passively observe Boss's genuine communication patterns
            if (!isBotSelfEcho && text && !text.startsWith("[")) {
              import("./aiAdvancedLearningService").then(({ aiAdvancedLearningService }) => {
                aiAdvancedLearningService.observeBossChattingStyle(text, remoteJid).catch(() => {});
              });
            }

            if (isBotSelfEcho) return;
            if (!isGroup) return;
          }

          const senderJid: string = isGroup
            ? (msg.key.participant || msg.key.participantAlt || remoteJid)
            : remoteJid;

          const isParticipantLid = senderJid.endsWith("@lid");
          const candidateAlt = isGroup ? (msg as any).key?.participantAlt : (msg as any).key?.remoteJidAlt;
          const realPhoneJid: string | undefined =
            (msg as any).key?.senderPn ||
            (msg as any).key?.participantPn ||
            (candidateAlt && !String(candidateAlt).endsWith("@lid") ? candidateAlt : undefined) ||
            (!isParticipantLid ? senderJid : undefined);

          const ownerPhone = (process.env.OWNER_WHATSAPP_NUMBER || "").replace(/\D/g, "");
          let senderPhone = (realPhoneJid || senderJid || "")
            .split("@")[0]
            .split(":")[0]
            .replace(/\D/g, "");

          if (isFromMe) {
            senderPhone = ownerPhone || this.dedicatedPhone || "me";
          }

          const senderDisplayName: string = isFromMe
            ? "DK (Boss)"
            : (msg.pushName || (senderPhone ? `+${senderPhone}` : "Unknown"));

          const replyJid: string = isGroup
            ? remoteJid
            : realPhoneJid && !String(realPhoneJid).endsWith("@lid") && senderPhone.length >= 7
            ? `${senderPhone}@s.whatsapp.net`
            : senderJid;

          let groupName: string | null = null;
          if (isGroup) groupName = await this.getGroupName(remoteJid);

          let senderContact: any = null;
          try {
            senderContact = await contactsService.findContact(senderPhone);
          } catch {}

          const isSenderOwner = isFromMe || this.isOwnerSender(senderPhone, senderDisplayName, senderJid, senderContact);
          const isFromOwner = !isGroup && isSenderOwner;

          let senderName = senderDisplayName;
          let isUnknownContact = !isFromMe && !isSenderOwner;
          if (isSenderOwner) {
            senderName = "DK (Boss)";
            isUnknownContact = false;
          } else if (senderContact && senderContact.id !== "temp") {
            senderName = senderContact.name;
            isUnknownContact = false;
          }

          const ts = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
          const quotedMessage = this.extractQuotedContext(msg);

          const incoming: IncomingMessage = {
            id: msg.key.id || Math.random().toString(36).substring(2, 9),
            senderPhone,
            senderName,
            senderDisplayName,
            replyJid,
            groupId: isGroup ? remoteJid : null,
            groupName,
            isGroup,
            isUnknownContact,
            text,
            timestamp: ts,
            dateStr: new Date(ts).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            }),
            isRead: false,
            quotedMessage,
          };

          baileysLiveStore.recordIncoming(incoming);
          whatsappHistoryEngine.unshiftMessage(incoming);
          whatsappHistoryEngine.saveToFirestore(incoming).catch(() => {});

          // If this is a historical sync append, record into memory and skip auto-replies
          if (type === "append") {
            return;
          }

          // ── GROUP COLLECTIVE LEARNING & AUTO-MODERATION ─────────────────────
          if (isGroup) {
            const { groupCollectiveLearningService } = await import("./groupCollectiveLearningService");
            groupCollectiveLearningService.learnFromGroupMessage("whatsapp", remoteJid, groupName || "WhatsApp Group", senderPhone, senderName, text).catch(() => {});
          }

          if (isGroup && this.sock) {
            // 1. Check if user is issuing a safety command (@block safe, @block safe on/off, etc.)
            if (whatsappGroupSafetyEngine.isSafetyCommand(text)) {
              try {
                const safetyRes = await whatsappGroupSafetyEngine.handleSafetyCommand(
                  this.sock,
                  remoteJid,
                  groupName || "WhatsApp Group",
                  text,
                  senderName,
                  senderPhone,
                  msg.key,
                  quotedMessage,
                  isSenderOwner
                );
                if (safetyRes.handled && safetyRes.replyText) {
                  await this.sendHumanLikeMessage(remoteJid, safetyRes.replyText, text, msg.key);
                  return;
                }
              } catch (safetyCmdErr) {
                console.warn("[WhatsAppBot] Group safety command error:", safetyCmdErr);
              }
            }
          }

          // ── FRIDAY STUDY FOR NEET (Groups containing "study", approved groups, activation & @study commands) ──
          if (isGroup && this.sock) {
            const isStudy =
              (groupName && fridayStudyService.isStudyGroupName(groupName)) ||
              fridayStudyService.isApprovedStudyGroup(remoteJid);
            const isStudyActivation = fridayStudyService.isStudyGroupActivationRequest(text);
            const isStudyCmd =
              text.toLowerCase().startsWith("@study") ||
              text.toLowerCase().startsWith("/study");

            if (isStudy || isStudyActivation || isStudyCmd) {
              try {
                const studyRes = await fridayStudyService.handleStudyGroupMessage({
                  sock: this.sock,
                  groupJid: remoteJid,
                  groupName: groupName || "Study Group",
                  text,
                  senderName,
                  senderPhone,
                  senderJid,
                  isOwner: isSenderOwner,
                });
                if (studyRes.handled && studyRes.replyText) {
                  await this.sendHumanLikeMessage(remoteJid, studyRes.replyText, text, msg.key);
                  return;
                }
              } catch (studyErr) {
                console.warn("[WhatsAppBot] Friday Study group handler error:", studyErr);
              }
            }
          }

          // ── SUPER POWER COMMANDS (@song, @hum, @shazam, @reel, @bgm, @groupchart, @quiz, @judge, etc.) ──
          if (this.sock && whatsappGroupSuperPowersEngine.isSuperPowerCommand(text)) {
            try {
              const powerRes = await whatsappGroupSuperPowersEngine.handleSuperPowerCommand(
                this.sock,
                replyJid,
                groupName || "Direct Chat",
                text,
                senderName,
                senderPhone,
                senderJid,
                msg.key,
                quotedMessage,
                isSenderOwner
              );
              if (powerRes.handled && powerRes.replyText) {
                if (powerRes.mentions && powerRes.mentions.length > 0) {
                  await this.sock.sendMessage(replyJid, { text: this.formatWhatsAppMarkdown(powerRes.replyText), mentions: powerRes.mentions });
                } else {
                  await this.sendHumanLikeMessage(replyJid, powerRes.replyText, text, msg.key);
                }
                return;
              }
            } catch (powerErr) {
              console.warn("[WhatsAppBot] Super Power command error:", powerErr);
            }
          }

          // ── NATURAL LANGUAGE COMMAND INTENT RESOLVER & MUSIC FOLLOW-UPS (GROUPS ONLY) ──
          // 1-on-1 DMs are handled by handleOwnerWhatsAppMessage (Boss AI) or whatsappTieredRouterAgent (Contacts/Unknown).
          if (this.sock && isGroup) {
            try {
              const naturalRes = await whatsappGroupSuperPowersEngine.detectAndResolveNaturalCommand(
                this.sock,
                replyJid,
                groupName || "Direct Chat",
                text,
                senderName,
                senderPhone,
                senderJid,
                msg.key,
                quotedMessage,
                isSenderOwner
              );
              if (naturalRes.handled && naturalRes.replyText) {
                if (naturalRes.mentions && naturalRes.mentions.length > 0) {
                  await this.sock.sendMessage(replyJid, { text: this.formatWhatsAppMarkdown(naturalRes.replyText), mentions: naturalRes.mentions });
                } else {
                  await this.sendHumanLikeMessage(replyJid, naturalRes.replyText, text, msg.key);
                }
                return;
              }
            } catch (naturalErr) {
              console.warn("[WhatsAppBot] Natural command resolution error:", naturalErr);
            }
          }

          if (isGroup && this.sock) {
            // 2. Check if message contains Gandi Gaali / Profanity / Abusive words or NSFW media
            const hasMediaCheck = !!(
              msg.message?.imageMessage ||
              msg.message?.documentMessage ||
              msg.message?.videoMessage ||
              msg.message?.audioMessage
            );
            const mediaCaption =
              msg.message?.imageMessage?.caption ||
              msg.message?.documentMessage?.caption ||
              msg.message?.videoMessage?.caption ||
              "";
            const fileName = msg.message?.documentMessage?.fileName || "";

            try {
              const modResult = await whatsappGroupSafetyEngine.inspectAndModerateGroupMessage({
                sock: this.sock,
                groupJid: remoteJid,
                groupName: groupName || "WhatsApp Group",
                senderName,
                senderPhone,
                senderJid,
                text,
                messageKey: msg.key,
                hasMedia: hasMediaCheck,
                mediaCaption,
                fileName,
                dedicatedPhone: this.dedicatedPhone,
                isOwner: isSenderOwner,
              });

              if (modResult.intercepted) {
                // Offending message detected and moderated (deleted/warned)! Skip further processing.
                console.log(`[WhatsAppBot] Moderated offensive message in ${groupName || remoteJid} from +${senderPhone} (deleted: ${modResult.deleted})`);
                return;
              }
            } catch (modErr) {
              console.warn("[WhatsAppBot] Group safety moderation error:", modErr);
            }
          }

          if (text && text.trim().length > 5) {
            import("./humanComprehensionEngine")
              .then(({ humanComprehensionEngine }) => humanComprehensionEngine.autoDetectAndSaveLifeEvents(senderPhone, senderName, text))
              .catch(() => {});
          }

          // Contact Card auto-saving
          if (isFromOwner && (msg.message?.contactMessage || msg.message?.contactsArrayMessage)) {
            try {
              const contactMsg = msg.message?.contactMessage;
              const contactsArray = msg.message?.contactsArrayMessage?.contacts;
              const contactsToSave: Array<{ name: string; phone: string }> = [];

              if (contactMsg) {
                const name = contactMsg.displayName || "Contact";
                const vcard = contactMsg.vcard || "";
                const waidMatch = vcard.match(/waid=(\d+)/i);
                const telMatch = vcard.match(/TEL[^:]*:(.+)/i);
                const phone = waidMatch ? waidMatch[1] : (telMatch ? telMatch[1].replace(/\D/g, "") : "");
                if (phone) contactsToSave.push({ name, phone });
              }

              if (contactsArray && Array.isArray(contactsArray)) {
                for (const c of contactsArray) {
                  const name = c.displayName || "Contact";
                  const vcard = c.vcard || "";
                  const waidMatch = vcard.match(/waid=(\d+)/i);
                  const telMatch = vcard.match(/TEL[^:]*:(.+)/i);
                  const phone = waidMatch ? waidMatch[1] : (telMatch ? telMatch[1].replace(/\D/g, "") : "");
                  if (phone) contactsToSave.push({ name, phone });
                }
              }

              if (contactsToSave.length > 0) {
                const savedLines: string[] = [];
                for (const c of contactsToSave) {
                  const entry = await contactsService.saveContact(c.name, c.phone);
                  savedLines.push(`• 👤 *${entry.name}*: \`+${entry.phone}\``);
                }
                await this.sendHumanLikeMessage(
                  replyJid,
                  `📇 *Contact${contactsToSave.length > 1 ? "s" : ""} Successfully Saved!* ✅\n\n${savedLines.join("\n")}\n\n_Boss, ye contact maine permanent contacts book me save kar liya hai! Ab aap jab bhi bolenge (jaise "${contactsToSave[0].name} ko msg kar do..."), to main direct **WhatsApp 2** se message bhej dungi!_ 👍`,
                  "",
                  msg.key
                );
                return;
              }
            } catch (contactErr) {
              console.error("[WhatsAppBot] Contact card saving error:", contactErr);
            }
          }

          // Media Processing (Unwrap ephemeral/view-once wrappers so chat photos/docs are never missed)
          const realM = this.unwrapRealMessage(msg.message);
          const hasMedia = !!(
            realM?.imageMessage ||
            realM?.documentMessage ||
            realM?.videoMessage ||
            realM?.audioMessage
          );

          if (hasMedia) {
            try {
              const downloadFn = baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage;
              if (downloadFn) {
                let buffer: Buffer;
                try {
                  buffer = await downloadFn(msg, "buffer", {}, { reuploadRequest: this.sock?.updateMediaMessage });
                } catch {
                  // Fallback for wrapped messages
                  buffer = await downloadFn({ key: msg.key, message: realM }, "buffer", {}, { reuploadRequest: this.sock?.updateMediaMessage });
                }
                if (buffer && buffer.length > 0) {
                  const isVoice = !!realM?.audioMessage;
                  const isPhoto = !!realM?.imageMessage;
                  const isDoc = !!realM?.documentMessage;
                  const isVideo = !!realM?.videoMessage;
                  const mimeType =
                    realM?.imageMessage?.mimetype ||
                    realM?.documentMessage?.mimetype ||
                    realM?.videoMessage?.mimetype ||
                    realM?.audioMessage?.mimetype ||
                    (isVideo ? "video/mp4" : isVoice ? "audio/ogg" : isDoc ? "application/pdf" : "image/jpeg");
                  const caption =
                    realM?.imageMessage?.caption ||
                    realM?.documentMessage?.caption ||
                    realM?.videoMessage?.caption ||
                    "";
                  const fileName = realM?.documentMessage?.fileName;

                  // ── Safe Media Vault Ingestion for Boss Forwarding ──
                  try {
                    const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
                    whatsappIntelligenceService.recordReceivedMedia({
                      jid: replyJid,
                      senderPhone,
                      senderName,
                      type: isVideo ? "video" : isPhoto ? "photo" : isDoc ? "document" : "voice",
                      mimeType,
                      buffer,
                      caption,
                      fileName,
                      timestamp: Date.now(),
                    });
                  } catch {}

                  whatsappAlertDeskService.recordRawMedia(
                    replyJid,
                    { key: msg.key, message: realM || msg.message },
                    isVideo ? "video" : isPhoto ? "photo" : isDoc ? "document" : "voice",
                    caption,
                    fileName
                  );

                  const { visionMemoryService } = await import("./visionMemoryService");

                  if (isVoice) {
                    try {
                      const { voiceBridgeService } = await import("./voiceBridgeService");
                      const transcribed = await voiceBridgeService.transcribeAudio(buffer, mimeType, fileName || "voice.ogg");
                      if (transcribed && transcribed.trim()) {
                        // 0. AI Shazam & Humming Song Identifier (Voice Note with song/humming request)
                        const isHummingOrSongVoice =
                          /\b(?:ye\s*kaun\s*sa\s*(?:gana|gaana|song)|kaun\s*sa\s*(?:gana|gaana|song)|song\s*identify|shazam|humming|gunguna|gana\s*pehchano|gaana\s*batao|song\s*dhundo|konsa\s*gana)\b/i.test(transcribed);
                        if (isHummingOrSongVoice) {
                          try {
                            const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
                            const humRes = await whatsappFeatureEngine.identifySongFromHumming(buffer, mimeType, senderName, replyJid);
                            if (humRes.audioBuffer && this.sock) {
                              await this.sock.sendMessage(replyJid, {
                                audio: humRes.audioBuffer,
                                mimetype: "audio/mp4",
                                ptt: false,
                              });
                            }
                            await this.sendHumanLikeMessage(replyJid, humRes.replyText, transcribed, msg.key);
                            return;
                          } catch (humErr) {
                            console.warn("[WhatsAppBot] Voice humming song error:", humErr);
                          }
                        }

                        // 1. Group Voice Handling (Profanity Filter + Wake Word "Friday" + @voicenote Auto-Transcribe)
                        if (isGroup) {
                          // A. Spoken Profanity / Gaali Check in Voice Note
                          const isSafetyOn = await whatsappGroupSafetyEngine.isGroupSafetyEnabled(replyJid);
                          const profCheck = whatsappGroupSafetyEngine.detectProfanity(transcribed);

                          if (profCheck.isProfane && isSafetyOn) {
                            const isAdm = await whatsappGroupSafetyEngine.isBotAdmin(this.sock, replyJid, this.dedicatedPhone);
                            if (isAdm) {
                              await whatsappGroupSafetyEngine.deleteMessage(this.sock, replyJid, msg.key, senderPhone);
                            }
                            const strikes = await whatsappGroupSafetyEngine.recordStrike(replyJid, senderPhone);
                            if (strikes >= 3 && isAdm) {
                              await whatsappGroupSafetyEngine.kickMember(this.sock, replyJid, msg.key.participant || msg.key.remoteJid || senderJid);
                              await this.sendHumanLikeMessage(
                                replyJid,
                                `🚨 *@block safe AUTO-KICK ALERT!* ⚡\n\n👤 *Member:* @${senderPhone}\n🚫 *Audio Violation:* Voice Note me abusive/gandi gaali payi gayi.\n🥊 *Strike Count:* 3/3 (Max Reached)\n⛔ *Action:* Member ko group se permanently remove kar diya gaya hai.`,
                                "",
                                msg.key
                              );
                            } else {
                              await this.sendHumanLikeMessage(
                                replyJid,
                                `⚠️ *@block safe VOICE ABUSE DETECTED!* ⚡\n\n👤 *Sender:* @${senderPhone}\n🚫 *Audio Violation:* Voice Note me gandi gaali payi gayi.\n🗑️ *Action:* ${isAdm ? "Voice message delete kar diya gaya hai." : "Kripya group me shishtachar banaye rakhein."}\n🥊 *Strike:* ${strikes}/3 Warning. (3 strikes par auto-kick ho jayenge)`,
                                "",
                                msg.key
                              );
                            }
                            return;
                          }

                          // B. Spoken "Friday" Wake-word / Mention Detection
                          const isSpokenFridayMention = /\b(?:@?friday|fridaay|fryday|fraiday|frieday)\b/i.test(transcribed);
                          if (isSpokenFridayMention) {
                            if (isSenderOwner) {
                              await this.handleOwnerWhatsAppMessage(
                                senderName,
                                senderPhone,
                                transcribed,
                                replyJid,
                                msg.key,
                                quotedMessage,
                                true
                              );
                            } else {
                              await whatsappAutoReplyEngine.handleGroupMentionAutoReply(
                                senderName,
                                senderPhone,
                                transcribed,
                                replyJid,
                                groupName || "Group",
                                msg.key,
                                quotedMessage,
                                (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
                                (j, img, cap, k) => this.sendPhotoMessage(j, img, cap, k),
                                this.getGroupSafeCommandsCard(),
                                (j, rT, q, k) => this.handleQuotedMediaSummary(j, rT, q, k, true),
                                (j, b, k, m) => this.sendVoiceMessage(j, b, k, m),
                                true
                              );
                            }
                            return;
                          }

                          // C. Group Auto-Transcribe Mode (@voicenote on)
                          const isAutoTranscribe = await whatsappGroupSafetyEngine.isAutoTranscribeVoiceEnabled(replyJid);
                          if (isAutoTranscribe) {
                            await this.sendHumanLikeMessage(
                              replyJid,
                              `🎙️ *Voice Note Transcribed (@${senderPhone || senderName}):*\n_"${transcribed}"_`,
                              "",
                              msg.key
                            );
                            return;
                          }
                        } else if (isFromOwner) {
                          // 2. Owner 1-on-1 Chat Voice Debounce
                          const existingPending = this.pendingVoiceDebounce.get(replyJid);
                          let finalTranscribed = transcribed;
                          if (existingPending) {
                            clearTimeout(existingPending.timer);
                            finalTranscribed = `${existingPending.transcribed} ${transcribed}`;
                          }

                          // Register transcribed voice note in visionMemoryService so Friday AI has chat voice note memory!
                          visionMemoryService
                            .processIncomingMedia(
                              buffer,
                              mimeType,
                              senderName,
                              finalTranscribed,
                              fileName || "voice_note.ogg",
                              replyJid
                            )
                            .catch(() => {});

                          // Update whatsappIntelligenceService media record with transcription
                          try {
                            const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
                            whatsappIntelligenceService.recordReceivedMedia({
                              jid: replyJid,
                              senderPhone,
                              senderName,
                              type: "voice",
                              mimeType,
                              buffer,
                              caption: finalTranscribed,
                              fileName: fileName || "voice_note.ogg",
                              timestamp: Date.now(),
                            });
                          } catch {}

                          // 5-second buffer: wait 5s to see if user sends follow-up text or requests transcription
                          const timer = setTimeout(async () => {
                            const pending = this.pendingVoiceDebounce.get(replyJid);
                            this.pendingVoiceDebounce.delete(replyJid);
                            if (!pending) return;

                            const wantsTranscriptNotice = /\b(transcript|transcribe|likh\s*ke|text|text\s*bhi|likho|transcript\s*\+\s*voice|voice\s*\+\s*transcript|dono)\b/i.test(pending.transcribed);
                            if (wantsTranscriptNotice) {
                              await this.sendHumanLikeMessage(pending.replyJid, `🎙️ *Aapki Aawaz (Transcription):*\n_"${pending.transcribed}"_`, "", pending.messageKey);
                            }

                            await this.handleOwnerWhatsAppMessage(
                              pending.senderName,
                              pending.senderPhone,
                              pending.transcribed,
                              pending.replyJid,
                              pending.messageKey,
                              pending.quotedMessage,
                              true
                            );
                          }, 5000);

                          this.pendingVoiceDebounce.set(replyJid, {
                            timer,
                            senderName,
                            senderPhone,
                            transcribed: finalTranscribed,
                            replyJid,
                            messageKey: msg.key,
                            quotedMessage,
                          });
                          return;
                        } else {
                          // Non-owner 1-on-1 voice note: register into visionMemoryService and intelligence service with transcribed text
                          visionMemoryService
                            .processIncomingMedia(
                              buffer,
                              mimeType,
                              senderName,
                              transcribed,
                              fileName || "voice_note.ogg",
                              replyJid
                            )
                            .catch(() => {});
                          try {
                            const { whatsappIntelligenceService } = await import("./whatsapp/whatsappIntelligenceService");
                            whatsappIntelligenceService.recordReceivedMedia({
                              jid: replyJid,
                              senderPhone,
                              senderName,
                              type: "voice",
                              mimeType,
                              buffer,
                              caption: transcribed,
                              fileName: fileName || "voice_note.ogg",
                              timestamp: Date.now(),
                            });
                          } catch {}

                          // Check if non-owner quoted a message with voice (e.g. swipe to read)
                          if (quotedMessage && quotedMessage.isReply) {
                            try {
                              const handled = await this.handleQuotedMediaSummary(replyJid, transcribed, quotedMessage, msg.key, true);
                              if (handled) return;
                            } catch (qErr) {
                              console.warn("[WhatsAppBot] Non-owner quoted voice error:", qErr);
                            }
                          }

                          // Non-owner voice reply: Always respond in voice using Google Gemini TTS!
                          this.alertOwnerIncomingMessage(senderName, senderPhone, `[Voice Note]: ${transcribed}`, replyJid).catch(() => {});
                          if (this.autoReplyEnabled && this.sock && this.isConnected) {
                            try {
                              const replyText = await whatsappAutoReplyEngine.generateSmartAutoReply(
                                senderName,
                                senderPhone,
                                transcribed,
                                true,
                                undefined,
                                quotedMessage
                              );

                              if (replyText && replyText.trim()) {
                                whatsappAlertDeskService.recordBotReplyForDeskSummary(replyJid, replyText);
                                const { voiceBridgeService } = await import("./voiceBridgeService");
                                const targetVoice = await voiceBridgeService.getBossGlobalVoice();
                                const speechRes = await voiceBridgeService.generateSpeech(
                                  replyText,
                                  targetVoice,
                                  { isBoss: false, userPrompt: transcribed }
                                );
                                if (speechRes && speechRes.buffer.length > 0) {
                                  await this.sendVoiceMessage(replyJid, speechRes.buffer, msg.key, speechRes.mimeType);
                                } else {
                                  await this.sendHumanLikeMessage(replyJid, replyText, transcribed, msg.key);
                                }
                              }
                            } catch (replyErr) {
                              console.warn("[WhatsAppBot] Non-owner voice auto-reply error:", replyErr);
                            }
                          }
                          return;
                        }
                      }
                    } catch (sttErr) {
                      console.error("[WhatsAppBot] STT error on voice note:", sttErr);
                    }
                  }

                  if (isPhoto) {
                    whatsappMediaRouter.recordChatPhoto(replyJid, buffer, mimeType);
                    const cap = (caption || "").trim();

                    const isSummaryRequested =
                      (isFromOwner && !isGroup) ||
                      /\b(summary|summarize|summarise|friday\s*summary|analysis|analyze|analyse|photo\s*analyze|ocr|dekho|check|batao|kya\s*hai|padho|scan|explain|routine|schedule|time\s*table|timetable|remind|reminder)\b/i.test(cap) ||
                      cap.startsWith("@summary") ||
                      cap.startsWith("/summary") ||
                      cap.startsWith("@friday");

                    if (isSummaryRequested) {
                      await this.sendHumanLikeMessage(replyJid, "👁️ *Photo analyze & summarize ho rahi hai...* ⚡", "", msg.key);
                      const summaryRes = await visionMemoryService.generateMediaSummary(buffer, "image/jpeg", cap, undefined, replyJid);
                      await this.sendHumanLikeMessage(replyJid, summaryRes, "", msg.key);
                      return;
                    }
                  }

                  if (isDoc) {
                    const cap = (caption || "").trim();
                    const isDocSummaryReq =
                      (isFromOwner && !isGroup) ||
                      /\b(summary|summarize|summarise|friday\s*summary|analysis|analyze|analyse|padho|check|batao|kya\s*hai|explain|solve|mcq|questions?|syllabus|topics?|notes?|translate|pdf|routine|schedule|time\s*table|timetable|remind|reminder)\b/i.test(cap) ||
                      cap.startsWith("@friday") ||
                      cap.startsWith("@summary") ||
                      cap.startsWith("/summary");
                    if (isDocSummaryReq) {
                      await this.sendHumanLikeMessage(replyJid, `📄 *Document / PDF (${fileName || "file"}) analyze & summarize ho raha hai...* ⚡`, "", msg.key);
                      const summaryRes = await visionMemoryService.generateMediaSummary(buffer, mimeType, cap, fileName, replyJid);
                      await this.sendHumanLikeMessage(replyJid, summaryRes, "", msg.key);
                      return;
                    }
                  }

                  if (isVideo && isFromOwner) {
                    await this.sendHumanLikeMessage(replyJid, "🎬 *Video analyze & summarize ho rahi hai...* ⚡", "", msg.key);
                    const summaryRes = await visionMemoryService.generateMediaSummary(buffer, "video/mp4", caption, fileName, replyJid);
                    await this.sendHumanLikeMessage(replyJid, summaryRes, "", msg.key);
                    return;
                  }

                  const analyzed = await visionMemoryService.processIncomingMedia(
                    buffer,
                    mimeType,
                    senderName,
                    caption,
                    fileName,
                    replyJid
                  );
                  if (analyzed.shortSummary) {
                    incoming.text = `${incoming.text} | AI Summary: ${analyzed.shortSummary}`;
                    whatsappHistoryEngine.saveToFirestore(incoming).catch(() => {});
                  }

                  // ── Forward Media to Alert Desk if requested in caption ──
                  const cleanCap = (caption || "").trim().toLowerCase();
                  const isForwardMediaReq =
                    !isSenderOwner &&
                    /\b(?:bhej\s*(?:dena|do|dijiye|de)|forward|send\s*(?:kar|karo|do|karna)|de\s*dena)\b/i.test(cleanCap) &&
                    /\b(?:boss|dk|divakar|owner|unko|unhe|sir|isko|ye)\b/i.test(cleanCap);

                  if (isForwardMediaReq && this.sock) {
                    await whatsappAlertDeskService.forwardMediaToDesk(this.sock, {
                      senderName,
                      senderPhone,
                      sourceName: isGroup ? (groupName || "WhatsApp Group") : "Direct 1-on-1 Chat",
                      userNote: caption,
                      timestamp: ts,
                      rawMessage: { key: msg.key, message: realM || msg.message },
                      mediaBuffer: buffer,
                      mimeType,
                      mediaType: isVideo ? "video" : isPhoto ? "photo" : isDoc ? "document" : "voice",
                      fileName,
                      contextDescription: analyzed.shortSummary || analyzed.analysis,
                    });

                    const mediaWord = isVideo ? "video" : isPhoto ? "photo" : isDoc ? "document" : "media";
                    await this.sendHumanLikeMessage(
                      replyJid,
                      `Theek hai, maine ye ${mediaWord} Boss (DK) ke Desk par stamp ke saath forward kar diya hai 👍`,
                      caption,
                      msg.key
                    );
                    return;
                  }
                }
              }
            } catch (mediaErr) {
              console.warn("[WhatsAppBot] Media processing error:", mediaErr);
            }
            return;
          }

          let consumedByDailyUpdate = false;
          if (isFromOwner) {
            // Check if there is a pending voice note waiting in the 5-sec debounce buffer
            const pendingVoice = this.pendingVoiceDebounce.get(replyJid);
            if (pendingVoice) {
              clearTimeout(pendingVoice.timer);
              this.pendingVoiceDebounce.delete(replyJid);

              const isFollowUpRequestingVoice = /\b(voice|audio|speak|bolo|sunao|bol\s*kar|bol\s*ke|aawaz|voice\s*note)\b/i.test(text);
              const isFollowUpRequestingTranscript = /\b(transcript|transcribe|likh\s*ke|text|text\s*bhi|likho|dono|both|transcript\s*\+\s*voice|voice\s*\+\s*transcript|write)\b/i.test(text);

              if (isFollowUpRequestingTranscript) {
                await this.sendHumanLikeMessage(replyJid, `🎙️ *Aapki Aawaz (Transcription):*\n_"${pendingVoice.transcribed}"_`, "", pendingVoice.messageKey);
              }

              const combinedText = `${pendingVoice.transcribed} [User follow-up: ${text}]`;
              this.handleOwnerWhatsAppMessage(
                senderName,
                senderPhone,
                combinedText,
                replyJid,
                msg.key,
                quotedMessage || pendingVoice.quotedMessage,
                !isFollowUpRequestingTranscript || isFollowUpRequestingVoice
              ).catch((e) => console.error("[WhatsAppBot] Follow-up voice handling error:", e));
              return;
            }

            // 1. Voice PIN
            try {
              const { voiceBiometricsService } = await import("./voiceBiometricsService");
              const pinRes = await voiceBiometricsService.handleWhatsAppVoicePinMessage(text, senderName, "whatsapp");
              if (pinRes.handled && pinRes.replyText) {
                consumedByDailyUpdate = true;
                if (this.sock && this.isConnected) {
                  await this.sendHumanLikeMessage(replyJid, pinRes.replyText, text, msg.key);
                }
              }
            } catch {}

            // 1.1 App Access Key
            if (!consumedByDailyUpdate) {
              try {
                const { appSecurityService } = await import("./appSecurityService");
                const keyRes = await appSecurityService.handleOwnerAppKeyMessage(text, isFromOwner, senderName, "whatsapp");
                if (keyRes.handled && keyRes.replyText) {
                  consumedByDailyUpdate = true;
                  if (this.sock && this.isConnected) {
                    await this.sendHumanLikeMessage(replyJid, keyRes.replyText, text, msg.key);
                  }
                }
              } catch {}
            }

            // 2. Answering forwarded question
            if (!consumedByDailyUpdate) {
              try {
                consumedByDailyUpdate = await this.tryForwardOwnerReplyToPendingSender(text);
              } catch {}
            }

            // 3. MASTER BOSS FRIDAY ASSISTANT (Batch Debounced & Queued)
            if (!consumedByDailyUpdate && this.sock && this.isConnected) {
              humanBotFirewallService.touchUserActivity(this.sock);
              whatsappChatQueueEngine.enqueue(
                replyJid,
                {
                  text,
                  messageKey: msg.key,
                  quotedMessage,
                  senderName,
                  senderPhone,
                  isFromOwner: true,
                  isGroup: false,
                  timestamp: Date.now(),
                },
                async (batch) => {
                  this.pendingBatchReadKeys.set(replyJid, batch.messageKeys);
                  try {
                    await this.handleOwnerWhatsAppMessage(
                      batch.senderName,
                      batch.senderPhone,
                      batch.combinedText,
                      replyJid,
                      batch.latestMessageKey,
                      batch.quotedMessage
                    ).catch((e) => console.error("[WhatsAppBot] Owner Master Friday error:", e));
                  } finally {
                    this.pendingBatchReadKeys.delete(replyJid);
                  }
                }
              );
            }
          } else if (!isGroup && this.autoReplyEnabled && this.sock && this.isConnected) {
            // 1-on-1 Personal Chats (Fast debounce + isolated per-chat queue)
            const FAST_NON_OWNER_DEBOUNCE_MS = 250;
            humanBotFirewallService.touchUserActivity(this.sock);
            whatsappChatQueueEngine.enqueue(
              replyJid,
              {
                text,
                messageKey: msg.key,
                quotedMessage,
                senderName,
                senderPhone,
                isFromOwner: false,
                isGroup: false,
                timestamp: Date.now(),
              },
              async (batch) => {
                this.pendingBatchReadKeys.set(replyJid, batch.messageKeys);
                try {
                // Buffer into Friday Desk 10-minute idle session summary (never spam per-message alerts)
                this.alertOwnerIncomingMessage(batch.senderName, batch.senderPhone, batch.combinedText, replyJid).catch(() => {});

                // 0. Quoted Reply Interceptor (Swipe-to-transcribe on Voice Note or swipe-to-read)
                if (batch.quotedMessage && batch.quotedMessage.isReply) {
                  try {
                    const handledQuoted = await this.handleQuotedMediaSummary(
                      replyJid,
                      batch.combinedText,
                      batch.quotedMessage,
                      batch.latestMessageKey,
                      false
                    );
                    if (handledQuoted) return;
                  } catch (qErr) {
                    console.warn("[WhatsAppBot] Non-owner quoted message handling error:", qErr);
                  }
                }

                // 1. Check if Girlfriend mode is active for this chat
                if (this.isGirlfriendModeActive(replyJid)) {
                  await this.handleGirlfriendChatMessage(replyJid, batch.combinedText, batch.latestMessageKey, false);
                  return;
                }

                // 2. Check if explicit Girlfriend activation command or Profile command
                const isGfActivation =
                  /^(?:@girlfriend|\/girlfriend|@gf|\/gf|girlfriend\s*mode|gf\s*mode|virtual\s*girlfriend)\b/i.test(batch.combinedText) ||
                  /^(?:girlfriend|gf)\s+(?:mode|on|start|chalu|activate|banao)\b/i.test(batch.combinedText) ||
                  /^(?:girlfriend|gf)$/i.test(batch.combinedText.trim());
                const isProfileCmd = girlfriendProfileService.isProfileCommand(batch.combinedText) || girlfriendProfileService.isOnboardingActive(replyJid);

                if (isGfActivation || isProfileCmd) {
                  const isAllowed = girlfriendProfileService.isAuthorized(batch.senderPhone, false);
                  if (!isAllowed) {
                    await this.sendHumanLikeMessage(
                      replyJid,
                      `⚠️ *Access Restricted:* Virtual Girlfriend Mode & Profile Management sirf Boss (DK) ke liye authorized hai.\n\n_Agar aapko access chahiye to Boss DK se unke WhatsApp par request karein:_ \`pass allow all to ${batch.senderPhone}\``,
                      batch.combinedText,
                      batch.latestMessageKey,
                      { fastReply: true }
                    );
                    return;
                  }
                  if (isProfileCmd) {
                    if (girlfriendProfileService.isOnboardingActive(replyJid)) {
                      const onboardRes = await girlfriendProfileService.handleOnboardingTurn(replyJid, batch.combinedText, "whatsapp");
                      if (onboardRes.handled) {
                        await this.sendHumanLikeMessage(replyJid, onboardRes.replyText, batch.combinedText, batch.latestMessageKey, { fastReply: true });
                        if (onboardRes.isComplete && !this.isGirlfriendModeActive(replyJid)) {
                          await this.startGirlfriendMode(replyJid, "@girlfriend mode_b 60", batch.latestMessageKey, batch.senderName);
                        }
                        return;
                      }
                    }
                    const cmdRes = await girlfriendProfileService.handleProfileCommand(batch.combinedText, replyJid, "whatsapp");
                    if (cmdRes.handled) {
                      await this.sendHumanLikeMessage(replyJid, cmdRes.replyText, batch.combinedText, batch.latestMessageKey, { fastReply: true });
                      return;
                    }
                  }
                  if (isGfActivation) {
                    await this.startGirlfriendMode(replyJid, batch.combinedText, batch.latestMessageKey, batch.senderName);
                    return;
                  }
                }

                // 3. Process via Sub-Agent Pipeline:
                // Identity -> Privacy Guardian -> Intent & Memory -> (Contacts Human / Unknown Assistant)
                let replyText = "";
                try {
                  const pipelineResult = await whatsappTieredRouterAgent.processIncomingMessage(
                    batch.combinedText,
                    batch.senderPhone,
                    batch.senderName,
                    replyJid,
                    false,
                    batch.latestMessageKey,
                    batch.quotedMessage,
                    senderContact
                  );
                  if (pipelineResult.handled && pipelineResult.replyText) {
                    replyText = pipelineResult.replyText;
                  }
                } catch (pipeErr) {
                  console.error(`[WhatsAppBot] TieredRouter error for ${replyJid}:`, pipeErr);
                }

                // Never silently drop a non-owner message if pipeline returned unhandled or failed
                if (!replyText) {
                  replyText = isUnknownContact
                    ? "Namaste! Main DK ka assistant hoon. DK abhi available nahi hain, par aap apna naam aur kaam bata dijiye, main unko note kara dunga 👍"
                    : "Arey, DK abhi thoda busy hai kisi kaam me. Jaise hi free hoga baat karta hai 👍";
                }

                await this.sendHumanLikeMessage(
                  replyJid,
                  replyText,
                  batch.combinedText,
                  batch.latestMessageKey,
                  { fastReply: true }
                );
                } finally {
                  this.pendingBatchReadKeys.delete(replyJid);
                }
              },
              FAST_NON_OWNER_DEBOUNCE_MS
            );
          } else if (!isGroup && !isSenderOwner && this.sock && this.isConnected) {
            // Auto-reply disabled: still record into Friday Desk 10-minute idle summary!
            this.alertOwnerIncomingMessage(senderName, senderPhone, text, replyJid).catch(() => {});
          } else if (isGroup && this.autoReplyEnabled && this.sock && this.isConnected) {
            // Group Mentions or Friday Desk Direct Owner Commands
            const botJid = this.sock?.user?.id || "";
            const isMentioned = whatsappAutoReplyEngine.isBotMentionedInGroup(msg, text, botJid, this.dedicatedPhone, quotedMessage);
            const isDeskGroup = whatsappAlertDeskService.isDeskGroup(remoteJid);

            if (isMentioned || (isDeskGroup && isSenderOwner)) {
              humanBotFirewallService.touchUserActivity(this.sock);
              whatsappChatQueueEngine.enqueue(
                remoteJid,
                {
                  text,
                  messageKey: msg.key,
                  quotedMessage,
                  senderName,
                  senderPhone,
                  isFromOwner: isSenderOwner,
                  isGroup: true,
                  timestamp: Date.now(),
                },
                async (batch) => {
                  this.pendingBatchReadKeys.set(remoteJid, batch.messageKeys);
                  try {
                    if (batch.isFromOwner) {
                      await this.handleOwnerWhatsAppMessage(
                        batch.senderName,
                        batch.senderPhone,
                        batch.combinedText,
                        remoteJid,
                        batch.latestMessageKey,
                        batch.quotedMessage
                      ).catch((e) => console.error("[WhatsAppBot] Group Boss Friday error:", e));
                    } else {
                      await whatsappAutoReplyEngine.handleGroupMentionAutoReply(
                        batch.senderName,
                        batch.senderPhone,
                        batch.combinedText,
                        remoteJid,
                        groupName || "Group",
                        batch.latestMessageKey,
                        batch.quotedMessage,
                        (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
                        (j, img, cap, k) => this.sendPhotoMessage(j, img, cap, k),
                        this.getGroupSafeCommandsCard(),
                        (j, rT, q, k) => this.handleQuotedMediaSummary(j, rT, q, k)
                      ).catch((e) => console.error("[WhatsAppBot] Group Mention AI error:", e));
                    }
                  } finally {
                    this.pendingBatchReadKeys.delete(remoteJid);
                  }
                }
              );
            }
          }

          if (this.messageCallback) this.messageCallback({ ...incoming, consumedByDailyUpdate });
        } catch (e) {
          console.error("[WhatsAppBot] Error processing message:", e);
        }
      })
      );
    });
  }

  // ── Master Owner Message Handler ──────────────────────────────────────────

  private async handleOwnerWhatsAppMessage(
    senderName: string,
    senderPhone: string,
    text: string,
    replyJid: string,
    messageKey: any,
    quotedMessage?: QuotedMessageContext | null,
    isVoiceInput: boolean = false
  ): Promise<void> {
    const rawText = (text || "").trim();
    if (!rawText) return;

    // CRITICAL: Drop reaction messages and single reaction emojis
    const isSingleReactionEmoji = /^(👍|👎|❤️|🔥|👏|🙏|😂|😍|🎉|👌|💯|⚡|😎|✨|💪|🙌|🤝|💖|😊|🥺|😢|😭|🕊️|💀|🗿|👀)$/u.test(rawText);
    if (rawText.startsWith("[Reaction:") || rawText.startsWith("[reaction:") || /^\[Reaction/i.test(rawText) || isSingleReactionEmoji) {
      console.log(`[WhatsAppBot] Dropping reaction/acknowledgement emoji in handleOwnerWhatsAppMessage: "${rawText}"`);
      return;
    }

    // ── GIRLFRIEND ACCESS GRANT / REVOKE (Boss Only) ──
    if (girlfriendProfileService.isAccessGrantCommand(rawText)) {
      const grantRes = await girlfriendProfileService.handleAccessGrantCommand(rawText, true);
      if (grantRes.handled) {
        await this.sendHumanLikeMessage(replyJid, grantRes.replyText, rawText, messageKey);
        return;
      }
    }

    // ── GIRLFRIEND PROFILE ONBOARDING & COMMANDS ──
    if (girlfriendProfileService.isOnboardingActive(replyJid)) {
      const onboardRes = await girlfriendProfileService.handleOnboardingTurn(replyJid, rawText, "whatsapp");
      if (onboardRes.handled) {
        await this.sendHumanLikeMessage(replyJid, onboardRes.replyText, rawText, messageKey);
        if (onboardRes.isComplete && !this.isGirlfriendModeActive(replyJid)) {
          await this.startGirlfriendMode(replyJid, "@girlfriend mode_b 60", messageKey, senderName);
        }
        return;
      }
    }

    if (girlfriendProfileService.isProfileCommand(rawText)) {
      const cmdRes = await girlfriendProfileService.handleProfileCommand(rawText, replyJid, "whatsapp");
      if (cmdRes.handled) {
        await this.sendHumanLikeMessage(replyJid, cmdRes.replyText, rawText, messageKey);
        if (/^(?:switch\s*to|active|select|switch|profile\s*switch|\/switch)\s+/i.test(rawText)) {
          if (!this.isGirlfriendModeActive(replyJid)) {
            await this.startGirlfriendMode(replyJid, "@girlfriend mode_b 60", messageKey, senderName);
          }
        }
        return;
      }
    }

    // ── TARGETED GIRLFRIEND MODE ROUTING (Boss toggling GF mode for another number/contact) ──
    const targetGfCmd = await this.parseTargetGirlfriendCommand(rawText);
    if (targetGfCmd) {
      if (targetGfCmd.isTargetCommand && !targetGfCmd.isSelf) {
        // If Boss was previously stuck in GF mode, auto-clear it so Boss is restored to normal!
        if (this.isGirlfriendModeActive(replyJid)) {
          await this.stopGirlfriendMode(replyJid, null, false);
        }
        await this.executeTargetGirlfriendCommand(targetGfCmd, replyJid, rawText, messageKey);
        return;
      } else if (targetGfCmd.isTargetCommand && targetGfCmd.isInvalidTarget) {
        if (this.isGirlfriendModeActive(replyJid)) {
          await this.stopGirlfriendMode(replyJid, null, false);
        }
        await this.sendHumanLikeMessage(
          replyJid,
          `⚠️ *Invalid Target Number:*\n\nBoss, girlfriend mode enable/disable karne ke liye valid mobile number ya contact name mention karein.\n\n*Format:* \`gf mode on for 9876543210\` ya \`gf mode on for "9876543210"\`\n_Aapka apna Friday normal mode me hi hai._ 🫡`,
          rawText,
          messageKey
        );
        return;
      }
    }

    // ── VIRTUAL GIRLFRIEND MODE ROUTING ──
    const isGfActivationIntent =
      /^(?:@girlfriend|\/girlfriend|@gf|\/gf|girlfriend\s*mode|gf\s*mode|virtual\s*girlfriend|mode\s*b|mode_b)\b/i.test(rawText) ||
      /^(?:girlfriend|gf)\s+(?:mode|on|start|chalu|activate|banao)\b/i.test(rawText) ||
      /^(?:girlfriend|gf)$/i.test(rawText.trim());

    const isGfStopIntent =
      /^(?:@normal|\/normal|normal\s*mode|normal|@stop\s*gf|@stop\s*girlfriend|stop\s*girlfriend|stop\s*gf|exit\s*girlfriend|exit\s*gf)$/i.test(rawText);

    if (isGfActivationIntent) {
      // Already in GF mode → NEVER restart (restart wipes mood/timer/sext-state = "mode bhoolna" glitch).
      // Explicit different mood? Switch in place. Otherwise treat as normal GF chat line.
      if (this.isGirlfriendModeActive(replyJid)) {
        const wanted = whatsappGirlfriendEngine.parseExplicitMoodSelection(rawText);
        const current = whatsappGirlfriendEngine.getGirlfriendMood(replyJid);
        if (wanted && current && wanted !== current) {
          whatsappGirlfriendEngine.switchGirlfriendMood(replyJid, wanted);
          await this.sendHumanLikeMessage(replyJid, `Thik hai baby... ab main ${wanted === "mode_b" ? "poori open wali" : wanted} mood me hoon 😘`, rawText, messageKey);
          return;
        }
        await this.handleGirlfriendChatMessage(replyJid, rawText, messageKey, isVoiceInput);
        return;
      }
      await this.startGirlfriendMode(replyJid, rawText, messageKey, senderName);
      return;
    }

    if (isGfStopIntent) {
      await this.stopGirlfriendMode(replyJid, messageKey, true);
      return;
    }

    if (this.isGirlfriendModeActive(replyJid)) {
      // Sliding expiry: chatting extends session so mode never flips mid-conversation
      try {
        whatsappGirlfriendEngine.extendGirlfriendSession(
          replyJid,
          30 * 60 * 1000,
          (j, t, inT, k) => this.sendHumanLikeMessage(j, t, inT, k),
          this.sock
        );
      } catch {}
      await this.handleGirlfriendChatMessage(replyJid, rawText, messageKey, isVoiceInput);
      return;
    }

    // ── FRIDAY STUDY APPROVAL INTERCEPTOR (Boss Approves/Rejects Study Group) ──
    const cleanBossCmd = rawText.trim().toLowerCase();
    const isExplicitStudyMention = /\b(study|padhai|group)\b/i.test(cleanBossCmd);
    const isQuotingStudyPrompt = quotedMessage?.text ? /\b(study|backlog|neet|routine|approve)\b/i.test(quotedMessage.text) : false;
    const isStudyApproveCmd =
      /^(?:approve\s+study|approve\s+group|approved|study\s+approved?)$/i.test(cleanBossCmd) ||
      ((isExplicitStudyMention || isQuotingStudyPrompt) && /^(?:approve|haa|haan|yes)$/i.test(cleanBossCmd)) ||
      /^approve$/i.test(cleanBossCmd);
    const isStudyRejectCmd =
      /^(?:reject\s+study|reject\s+group|rejected|study\s+rejected?)$/i.test(cleanBossCmd) ||
      ((isExplicitStudyMention || isQuotingStudyPrompt) && /^(?:reject|nahi|no|mat\s+karo)$/i.test(cleanBossCmd)) ||
      /^reject$/i.test(cleanBossCmd);

    if ((isStudyApproveCmd || isStudyRejectCmd) && fridayStudyService.hasPendingApproval()) {
      try {
        if (isStudyApproveCmd) {
          const res = await fridayStudyService.approveStudyGroup();
          if (res && res.success) {
            await this.sendHumanLikeMessage(replyJid, res.bossConfirmation, rawText, messageKey);
            if (this.sock && res.groupJid) {
              try {
                await this.sock.sendMessage(res.groupJid, { text: res.announcement });
              } catch (grpErr) {
                console.warn("[WhatsAppBot] Failed to send announcement to study group:", grpErr);
              }
            }
            return;
          }
        } else {
          const res = await fridayStudyService.rejectStudyGroup();
          if (res) {
            await this.sendHumanLikeMessage(replyJid, res.bossConfirmation, rawText, messageKey);
            if (this.sock && res.groupJid) {
              try {
                await this.sock.sendMessage(res.groupJid, { text: res.announcement });
              } catch {}
            }
            return;
          }
        }
      } catch (apprErr) {
        console.warn("[WhatsAppBot] Study group approval error:", apprErr);
      }
    }

    // ── FRIDAY STUDY DIRECT INTERCEPTOR (Boss 1-on-1 Study Control) ─────────
    if (rawText.toLowerCase().startsWith("@study") || rawText.toLowerCase().startsWith("/study")) {
      try {
        const studyRes = await fridayStudyService.handleStudyGroupMessage({
          sock: this.sock,
          groupJid: replyJid,
          groupName: "Boss Direct Study",
          text: rawText,
          senderName,
          senderPhone,
          senderJid: replyJid,
          isOwner: true,
        });
        if (studyRes.handled && studyRes.replyText) {
          await this.sendHumanLikeMessage(replyJid, studyRes.replyText, rawText, messageKey);
          return;
        }
      } catch (studyErr) {
        console.warn("[WhatsAppBot] Friday Study Direct error:", studyErr);
      }
    }

    // ── NEET TEST PREP BOSS COMMANDS (@neet status|next|skip|pause|resume|stats) ──
    if (/^(?:@neet|\/neet)(?:\s|$)/i.test(rawText.trim())) {
      try {
        const neetRes = await neetTestPrepScheduler.handleBossCommand(rawText);
        if (neetRes.handled && neetRes.replyText) {
          await this.sendHumanLikeMessage(replyJid, neetRes.replyText, rawText, messageKey);
          return;
        }
      } catch (neetErr) {
        console.warn("[WhatsAppBot] NEET Prep command error:", neetErr);
      }
    }

    // ── WEBSITE VULNERABILITY SCAN (fast regex path — works even if LLM classifier is down) ──
    // Triggers: "find vulnerabilities in example.com", "find error in url xyz", "link scan karo ...", "website security check karo ..."
    try {
      const { parseWebsiteScanCommand, runWebsiteSecurityScan } = await import("./websiteSecurityCommands");
      const scanCmd = parseWebsiteScanCommand(rawText);
      if (scanCmd) {
        await this.sendHumanLikeMessage(replyJid, `🔍 *Scanning:* \`${scanCmd.target}\` (${scanCmd.mode} mode)... thoda rukiye ⚡`, rawText, messageKey);
        const replyText = await runWebsiteSecurityScan(scanCmd.target, scanCmd.mode);
        await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
        return;
      }
    } catch (scanErr: any) {
      console.warn("[WhatsAppBot] Website scan fast-path failed:", scanErr?.message || scanErr);
    }

    // ── YOUTUBE LINK MENU (Summary vs Download as Music vs Download as Video) + FOLLOW-UP ──
    try {
      const { handleYouTubeLinkInteraction } = await import("./videoDownloadService");
      const ytHandled = await handleYouTubeLinkInteraction({
        chatId: replyJid,
        text: rawText,
        quotedText: quotedMessage?.text,
        channels: {
          sendStatus: async (kind) => {
            if (!this.sock) return;
            const presence = kind === "typing" ? "composing" : "recording";
            await this.sock.sendPresenceUpdate(presence, replyJid).catch(() => {});
          },
          sendText: (msgText) => this.sendHumanLikeMessage(replyJid, msgText, rawText, messageKey),
          sendAudio: async (audioBuffer, caption) => {
            if (this.sock) {
              await this.sock.sendMessage(replyJid, {
                audio: audioBuffer,
                mimetype: "audio/mp4",
                ptt: false,
              });
            }
            await this.sendHumanLikeMessage(replyJid, caption, rawText, messageKey);
          },
          sendVideo: (videoBuffer, caption) =>
            this.sendVideoMessage(replyJid, videoBuffer, caption, messageKey),
        },
      });
      if (ytHandled) return;
    } catch (ytMenuErr: any) {
      console.warn("[WhatsAppBot] YouTube interactive handler error:", ytMenuErr?.message || ytMenuErr);
    }

    // ── FULL VIDEO DOWNLOAD FAST-PATH ("download", "video download", "download <url/song>") ──
    try {
      const { parseVideoDownloadCommand, downloadVideoBuffer } = await import("./videoDownloadService");
      const dlCmd = parseVideoDownloadCommand(rawText, quotedMessage?.text);
      if (dlCmd.matched) {
        await this.sendHumanLikeMessage(
          replyJid,
          "🎬 *Full video download kar rahi hoon Boss...* ⏳_(10-20 seconds)_",
          rawText,
          messageKey
        );
        const dlRes = await downloadVideoBuffer(dlCmd.queryOrUrl, {
          chatId: replyJid,
          quotedText: quotedMessage?.text,
        });
        if (dlRes.success && dlRes.videoBuffer) {
          await this.sendVideoMessage(replyJid, dlRes.videoBuffer, dlRes.message, messageKey);
        } else {
          await this.sendHumanLikeMessage(replyJid, dlRes.message, rawText, messageKey);
        }
        return;
      }
    } catch (dlErr: any) {
      console.warn("[WhatsAppBot] Video download fast-path error:", dlErr?.message || dlErr);
    }

    // 0. Quoted Swipe-to-Reply Media / Document / Photo Summary Engine (Priority Interceptor for Quoted Media)
    if (quotedMessage && quotedMessage.isReply) {
      try {
        const handledQuoted = await this.handleQuotedMediaSummary(replyJid, rawText, quotedMessage, messageKey, isVoiceInput);
        if (handledQuoted) return;
      } catch (recentMediaErr) {
        console.warn("[WhatsAppBot] Direct quoted media handler error:", recentMediaErr);
      }
    }

    // Record turn in Dialogue State Tracker & route directly to Single-Brain Boss AI (ChatGPT-style AUTO tools + full memory)
    dialogueStateTrackerService.recordUserTurn(replyJid, rawText);

    // 0.05 Recent Media Follow-Up Q&A
    const hasExplicitMediaRef = /\b(photo|image|picture|pic|pdf|doc|document|file|invoice|bill|receipt|poster|notice|screenshot|chart|slide|isme|is\s*pdf|iss\s*pdf|is\s*file|iss\s*file)\b/i.test(rawText);
    const isGroupOrChatHistoryInstruction =
      !hasExplicitMediaRef &&
      /\b(group|grup|chat|conversation|history|last\s*\d+|msg|message|messages|avengers|script)\b/i.test(rawText);

    if (!isGroupOrChatHistoryInstruction) {
      try {
        const { visionMemoryService } = await import("./visionMemoryService");
        const recentChatMedia = visionMemoryService.getChatMediaContext(replyJid);
        if (recentChatMedia && visionMemoryService.isMediaQuestionIntent(rawText)) {
          await this.sendHumanLikeMessage(replyJid, "🔍 *Recent file/photo me se dhoondh rahi hoon...* ⚡", rawText, messageKey);
          const ans = await visionMemoryService.answerQuestionOnMedia({
            question: rawText,
            chatId: replyJid,
          });
          if (ans && !ans.startsWith("⚠️")) {
            await this.sendHumanLikeMessage(replyJid, ans, rawText, messageKey);
            return;
          }
        }
      } catch (recentMediaErr) {
        console.warn("[WhatsAppBot] Direct recent media Q&A notice:", recentMediaErr);
      }
    }

    // 0.08 Direct Auto-Ring Calling Engine
    if (
      /^(?:@call|\/call|call\s*me|call\s*karo|mujhe\s*call\s*karo|friday\s*call\s*me|voice\s*call|live\s*call|call\s*lagao|baat\s*karni\s*hai\s*call\s*par)/i.test(rawText) ||
      rawText.toLowerCase() === "call"
    ) {
      const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
      const callCard = whatsappFeatureEngine.generateLiveVoiceCallCard("Boss DK", true);
      const callIdMatch = callCard.match(/callId=([a-zA-Z0-9_]+)/);
      const callId = callIdMatch ? callIdMatch[1] : `call_${Date.now()}`;

      if (this.callTriggerCallback) {
        this.callTriggerCallback({ callerName: "FRIDAY AI (Boss)", isOwner: true, callId });
      }

      await this.sendHumanLikeMessage(
        replyJid,
        `📞 *Boss DK, Friday aapke phone par direct call mila rahi hai...* ⚡\n\n🔔 *Phone par ghanti baj rahi hai! Phone screen par Green button swipe karke baat kijiye.*\n\n${callCard}`,
        rawText,
        messageKey
      );
      return;
    }

    // 0. Master All Commands Directory
    if (
      /^(?:@all\s*cmd|@allcmd|\/allcmd|all\s*cmd|friday\s*all\s*cmd|all\s*commands|@commands?|\/commands?|@help|\/help|help|commands?)$/i.test(rawText) ||
      /\b(all\s*cmd|friday\s*all\s*cmd|all\s*commands|sare\s*commands?)\b/i.test(rawText)
    ) {
      const cmdCard = this.getMasterAllCommandsCard();
      await this.sendHumanLikeMessage(replyJid, cmdCard, rawText, messageKey);
      return;
    }

    // 0.1 Perchance AI Photo Generator Handler (@hot images <prompt> / @perchance <prompt>)
    const perchanceMatch =
      rawText.match(/^(?:@hot\s*images?|@hotimages?|@perchance|\/hot\s*images?|\/hotimages?|\/perchance|@hot|\/hot)\s*[:=-]?\s*(.+)/i) ||
      (rawText.includes("@hot images") ? rawText.match(/@hot\s*images?\s+(.+)/i) : null) ||
      (rawText.includes("@perchance") ? rawText.match(/@perchance\s+(.+)/i) : null);

    if (perchanceMatch && perchanceMatch[1]?.trim()) {
      const prompt = perchanceMatch[1].trim();
      await this.sendHumanLikeMessage(
        replyJid,
        `🔥 *Perchance AI Photo Generator start ho gaya hai Boss DK!* ⚡\n\n📌 *Prompt:* _"${prompt}"_\n🌐 *Website:* https://perchance.org/ai-photo-generator\n⏳ _Browser background me website par prompt fill karke realistic HD photo generate kar raha hai... Kripya thoda wait karein (up to 3-5 min)._`,
        rawText,
        messageKey
      );

      try {
        const { perchanceService } = await import("./perchanceService");
        const res = await perchanceService.generateImage(prompt);

        if (res.success && res.buffer) {
          await this.sendPhotoMessage(
            replyJid,
            res.buffer,
            `✨ *Perchance AI Photo Generated!* 🔥\n\n📌 *Prompt:* _"${prompt}"_\n⏱️ *Time Taken:* ${((res.durationMs || 0) / 1000).toFixed(1)}s\n🌐 *Website:* https://perchance.org/ai-photo-generator\n🤖 *Engine:* Perchance AI Photo Generator (Realistic HD)`,
            messageKey
          );
          return;
        } else {
          await this.sendHumanLikeMessage(
            replyJid,
            `⚠️ *Perchance Photo Generation Failed:* ${res.error || "Generation error"}\nKripya thodi der baad dobara try karein.`,
            rawText,
            messageKey
          );
        }
      } catch (err: any) {
        console.error("[WhatsAppBot] Perchance generation error:", err);
        await this.sendHumanLikeMessage(
          replyJid,
          `⚠️ *Perchance Bot Error:* ${err?.message || "Execution error"}\nKripya thodi der baad dobara try karein.`,
          rawText,
          messageKey
        );
      }
      return;
    }

    // Execute Autonomous Boss AI with Tools
    try {
      const reply = await whatsappBossAiEngine.executeBossChatAI(
        senderName,
        rawText,
        quotedMessage,
        replyJid,
        messageKey,
        (j, img, cap, k) => this.sendPhotoMessage(j, img, cap, k),
        (j, b, k, m) => this.sendVoiceMessage(j, b, k, m),
        (j, v, cap, k, gif) => this.sendVideoMessage(j, v, cap, k, gif),
        this.sock
      );
      if (!reply || reply.trim().length === 0) {
        return;
      }
      dialogueStateTrackerService.recordBotTurn(replyJid, reply);

      const wantsVoice = isVoiceInput || /\b(voice|audio|speak|bolo|sunao|bol\s*kar|bol\s*ke|aawaz|voice\s*note)\b/i.test(rawText);
      const wantsTranscript = !isVoiceInput || /\b(transcript|text|likh\s*ke|likho|dono|both|transcript\s*\+\s*voice|voice\s*\+\s*transcript|write)\b/i.test(rawText);

      let voiceSent = false;
      if (wantsVoice) {
        try {
          const { voiceBridgeService } = await import("./voiceBridgeService");
          const targetVoice = await voiceBridgeService.getBossGlobalVoice();
          const speechRes = await voiceBridgeService.generateSpeech(reply, targetVoice, { isBoss: true, userPrompt: rawText });
          if (speechRes && speechRes.buffer.length > 0) {
            await this.sendVoiceMessage(replyJid, speechRes.buffer, messageKey, speechRes.mimeType);
            voiceSent = true;
          }
        } catch (vErr) {
          console.warn("[WhatsAppBot] Voice response TTS generation error:", vErr);
        }
      }

      // Send text if user asked for transcript, if not a voice input, or as fallback if voice sending failed
      if (wantsTranscript || !voiceSent) {
        await this.sendHumanLikeMessage(replyJid, reply, rawText, messageKey);
      } else if (voiceSent) {
        // Voice-only reply was sent without sendHumanLikeMessage; still record Friday's reply so chat history stays continuous
        const ts = Date.now();
        const voiceReplyMsg: IncomingMessage = {
          id: `voice_bot_${ts}_${Math.random().toString(36).slice(2, 7)}`,
          senderPhone: "bot",
          senderName: "Friday",
          senderDisplayName: "Friday",
          replyJid,
          groupId: replyJid.endsWith("@g.us") ? replyJid : null,
          groupName: null,
          isGroup: replyJid.endsWith("@g.us"),
          isUnknownContact: false,
          text: reply.trim(),
          timestamp: ts,
          dateStr: new Date(ts).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }),
          isRead: true,
        };
        baileysLiveStore.recordOutgoing(replyJid, reply.trim(), "Friday", true, voiceReplyMsg.id, ts);
        whatsappHistoryEngine.unshiftMessage(voiceReplyMsg);
        whatsappHistoryEngine.saveToFirestore(voiceReplyMsg).catch(() => {});
      }
    } catch (aiErr: any) {
      console.error("[WhatsAppBot] Error in executeBossChatAI:", aiErr);
      await this.sendHumanLikeMessage(replyJid, `Boss, main sun rahi hoon! Par kuch technical issue aaya: ${aiErr?.message || aiErr}`, rawText, messageKey);
    }
  }

  private async tryForwardOwnerReplyToPendingSender(text: string): Promise<boolean> {
    const awaiting = await dailyUpdateService.getQuestionsAwaitingDK();
    if (awaiting.length === 0) return false;

    const match = text.match(/^([a-zA-Z\u0900-\u097F]+)\s*[-:]\s*(.+)$/);
    let target: (typeof awaiting)[number] | undefined;
    let replyText: string;

    if (match) {
      const namePart = match[1].trim().toLowerCase();
      replyText = match[2].trim();
      target = awaiting.find((q) => q.senderName.toLowerCase().includes(namePart));
    } else if (awaiting.length === 1) {
      // Require explicit reply prefix (e.g. "reply: ...", "ans: ...", "unko bolo ...") so random Boss commands are never hijacked
      const explicitReplyMatch = text.match(/^(?:reply|ans|answer|unko\s*bolo|unhe\s*bolo|unko\s*bhejo)\s*[:=-]?\s*(.+)/i);
      if (explicitReplyMatch) {
        target = awaiting[0];
        replyText = explicitReplyMatch[1].trim();
      } else {
        return false;
      }
    } else {
      return false;
    }

    if (!target || !replyText) return false;

    try {
      if (this.sock) {
        await this.sendHumanLikeMessage(target.replyJid, replyText);
        console.log(`[WhatsAppBot] Forwarded DK's answer to ${target.senderName}: "${replyText}"`);
      }
      await dailyUpdateService.markAnswered(target.id);
      return true;
    } catch (e) {
      console.error(`[WhatsAppBot] Failed to forward DK's reply to ${target.senderName}:`, e);
      return false;
    }
  }

  // ── Socket Initialization & Lifecycle ─────────────────────────────────────

  public async initSocket(forPairingCode = false) {
    try {
      if (!makeWASocket || typeof makeWASocket !== "function") {
        console.warn("[WhatsAppBot] makeWASocket is not a function:", typeof makeWASocket);
        return;
      }
      this.stopKeepAlive();

      if (this.sock) {
        try {
          this.sock.ev.removeAllListeners?.();
          this.sock.end(undefined);
        } catch {}
        this.sock = null;
      }

      const { state, saveCreds, clearAuth } = await useFirestoreAuthState();
      this.clearAuthFn = clearAuth;
      const versionResult = await fetchLatestBaileysVersion?.();
      const version = versionResult?.version;
      const logger = pino({ level: "silent" }) as any;

      let proxyAgent: any = undefined;
      const proxyUrl = process.env.WHATSAPP_PROXY_URL || process.env.RESIDENTIAL_PROXY_URL || process.env.HTTPS_PROXY;
      if (proxyUrl) {
        try {
          if (proxyUrl.startsWith("socks")) {
            const socksModule: any = await (new Function('return import("socks-proxy-agent")'))().catch(() => null);
            if (socksModule?.SocksProxyAgent) {
              proxyAgent = new socksModule.SocksProxyAgent(proxyUrl);
              console.log("[WhatsAppBot] 🛡️ Residential SOCKS5 Proxy Tunnel active for WhatsApp Baileys.");
            }
          } else {
            const httpsModule: any = await (new Function('return import("https-proxy-agent")'))().catch(() => null);
            if (httpsModule?.HttpsProxyAgent) {
              proxyAgent = new httpsModule.HttpsProxyAgent(proxyUrl);
              console.log("[WhatsAppBot] 🛡️ Residential HTTPS Proxy Tunnel active for WhatsApp Baileys.");
            }
          }
        } catch (proxyErr) {
          console.warn("[WhatsAppBot] Notice initializing proxy, falling back to direct cloud stealth:", (proxyErr as any)?.message || proxyErr);
        }
      }

      this.sock = makeWASocket({
        version,
        auth: state,
        logger,
        printQRInTerminal: false,
        keepAliveIntervalMs: 25_000,
        connectTimeoutMs: 120_000,
        defaultQueryTimeoutMs: 120_000,
        browser: ["Windows", "Chrome", "133.0.6943.127"],
        syncFullHistory: false,
        ...(proxyAgent ? { agent: proxyAgent } : {}),
      });

      this.sock.ev.on("creds.update", saveCreds);
      this.setupMessageListener();

      this.sock.ev.on("group-participants.update", async (update: any) => {
        try {
          const groupName = await this.getGroupName(update.id);
          await whatsappGroupSafetyEngine.handleGroupParticipantsUpdate(this.sock, update, groupName);
        } catch (grpPartErr) {
          console.warn("[WhatsAppBot] Group participants update error:", grpPartErr);
        }
      });

      this.sock.ev.on("presence.update", (update: any) => {
        try {
          const { whatsappIntelligenceService } = require("./whatsapp/whatsappIntelligenceService");
          whatsappIntelligenceService.recordPresenceUpdate(update);
        } catch (presErr) {
          // Silent presence handle
        }
      });

      this.sock.ev.on("call", (calls: any[]) => {
        this.handleIncomingCalls(calls).catch((err) => {
          console.warn("[WhatsAppBot] Error in call event handler:", err);
        });
      });

      this.sock.ev.on("connection.update", async (update: any) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !this.pairingCodeMode) {
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr);
            this.pairingCode = null;
          } catch (err) {
            console.error("[WhatsAppBot] Error generating QR data URL:", err);
          }
        }

        if (connection === "close") {
          this.isConnected = false;
          this.pairingCode = null;
          this.qrCodeDataUrl = null;
          this.stopKeepAlive();
          this.stopScheduledMessagesTicker();
          fridayStudyService.stop();

          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

          console.log(`[WhatsAppBot] Connection closed (${statusCode}). Should reconnect: ${shouldReconnect}`);
          whatsappSessionHealthEngine.recordDisconnect(statusCode, (lastDisconnect?.error as any)?.message || `Code ${statusCode}`);

          if (statusCode === DisconnectReason.loggedOut) {
            this.dedicatedPhone = null;
            await sessionMetaDoc().delete().catch(() => {});
            if (this.clearAuthFn) {
              await this.clearAuthFn();
            }
          } else if (shouldReconnect) {
            this.scheduleReconnect(5000);
          }
        } else if (connection === "open") {
          this.isConnected = true;
          this.pairingCode = null;
          this.qrCodeDataUrl = null;
          this.pairingCodeMode = false;
          if (this.dedicatedPhone) this.savePhoneToFirestore(this.dedicatedPhone).catch(() => {});
          whatsappSessionHealthEngine.recordConnectionOpen();
          this.startKeepAlive();
          this.startScheduledMessagesTicker();
          fridayStudyService.start(this.sock);
          console.log("[WhatsAppBot] Connected! Natural Offline mode, Scheduled Ticker & Friday Study active.");
          whatsappAlertDeskService.getOrCreateAlertDeskGroup(this.sock).catch((deskErr) => {
            console.warn("[WhatsAppBot] Friday Alert Desk initialization notice:", deskErr);
          });
        }
      });
    } catch (err) {
      console.error("[WhatsAppBot] Error initializing socket:", err);
    }
  }

  public async requestPairingCode(phoneNumber: string): Promise<string> {
    let cleanPhone = phoneNumber.replace(/[\s\-\(\)\+]/g, "").trim();
    if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
    this.dedicatedPhone = cleanPhone;
    this.pairingCodeMode = true;

    if (this.isConnected) {
      this.pairingCodeMode = false;
      return "ALREADY_CONNECTED";
    }

    try {
      if (this.sock) { this.sock.end(undefined); this.sock = null; }
    } catch {}
    this.stopKeepAlive();

    await this.initSocket(true);
    await new Promise((resolve) => setTimeout(resolve, 2500));

    if (!this.sock) {
      this.pairingCodeMode = false;
      throw new Error("WhatsApp socket not ready after init. Try again.");
    }

    let lastErr: any;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const code = await this.sock.requestPairingCode(cleanPhone);
        if (!code) throw new Error("Empty code returned");
        this.pairingCode = code;
        console.log(`[WhatsAppBot] Pairing code [attempt ${attempt}] for +${cleanPhone}: ${code}`);
        return code;
      } catch (err: any) {
        lastErr = err;
        console.warn(`[WhatsAppBot] requestPairingCode attempt ${attempt} failed: ${err?.message || err}`);
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1500));
      }
    }

    this.pairingCodeMode = false;
    throw new Error(lastErr?.message || "Failed to generate pairing code after 3 attempts.");
  }

  public async resetSession() {
    this.stopKeepAlive();
    this.isConnected = false;
    this.pairingCode = null;
    this.qrCodeDataUrl = null;
    this.pairingCodeMode = false;
    try {
      if (this.sock) { this.sock.end(undefined); this.sock = null; }
      if (this.clearAuthFn) await this.clearAuthFn();
      await sessionMetaDoc().delete().catch(() => {});
      this.dedicatedPhone = null;
    } catch (e) {
      console.error("[WhatsAppBot] Error during resetSession:", e);
    }
    await this.initSocket();
  }

  /**
   * Transforms markdown to clean WhatsApp markdown (*bold*, _italic_),
   * fixes squashed lines, removes markdown header hashes, converts links,
   * and ensures spacious readability on WhatsApp mobile.
   */
  public formatWhatsAppMarkdown(text: string): string {
    if (!text) return "";
    let clean = text;

    // 1. Convert markdown links [Label](URL) -> "Label: URL" (or just URL if label is identical or empty)
    clean = clean.replace(/\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g, (_match, label, url) => {
      const trimmedLabel = label.trim();
      const trimmedUrl = url.trim();
      if (!trimmedLabel || trimmedLabel.toLowerCase() === trimmedUrl.toLowerCase()) {
        return trimmedUrl;
      }
      return `${trimmedLabel}: ${trimmedUrl}`;
    });

    // 2. Convert double asterisks **bold** to WhatsApp single asterisk *bold*
    clean = clean.replace(/\*\*([^*]+)\*\*/g, "*$1*");

    // 3. Convert markdown header hashes at line starts (# Header -> *Header*)
    clean = clean.replace(/(?:^|\n)\s*#{1,6}\s*([^\n]+)/g, (_m, heading) => `\n\n*${heading.trim()}*\n`);

    // 4. Handle inline hashes (e.g. "...disabled. ### Method 1: ...")
    clean = clean.replace(/\s+#{1,6}\s*(Method\s+\d+[^.\n]+?)(?=\s+\d+\.|\s+If\s+|\s+When\s+|$)/gi, "\n\n*$1*\n");
    clean = clean.replace(/\s+#{1,6}\s+([A-Z][a-zA-Z0-9\s]{2,40}:)/g, "\n\n*$1*\n");

    // 5. Standardize dividers: ───, ---, === to WhatsApp divider ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    clean = clean.replace(/[─\-_=]{5,}/g, "\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");

    // 6. Ensure line break and empty line before *Method N:* or *Step N:*
    clean = clean.replace(/([^\n])\s+(\*(?:Method|Step|Option|Phase)\s+\d+[:\-][^*]*\*)/gi, "$1\n\n$2\n");

    // 7. Ensure line breaks before numbered steps if squashed (e.g. "...files: 1. Open Google... 2. Go to...")
    clean = clean.replace(/([^\n])\s+(\d+\.\s+[A-Z])/g, "$1\n$2");

    // 8. Ensure line breaks before bullet points if squashed
    clean = clean.replace(/([^\n])\s+([•\-\*]\s+[A-Z])/g, "$1\n$2");

    // 9. Separate introductory title if squashed with body: e.g. "📌 *Title* Intro text..."
    clean = clean.replace(/(📌\s*\*[^*]+\*)\s+([A-Z])/g, "$1\n\n$2");

    // 10. Collapse excessive empty newlines (more than 2) to maximum 2
    clean = clean.replace(/\n{3,}/g, "\n\n");

    return clean.trim();
  }

  // ── Outgoing Dispatches with Firewall ─────────────────────────────────────

  public async sendHumanLikeMessage(
    jid: string,
    text: string,
    incomingText?: string,
    messageKey?: any,
    options?: { fastReply?: boolean }
  ): Promise<any> {
    if (!this.sock) return null;

    // Safety Circuit-Breaker Check (Emergency 24-hour Auto Pause)
    if (whatsappSessionHealthEngine.isPaused()) {
      console.warn("[WhatsAppBot] 🛑 Outbound dispatch prevented: Emergency 24-Hour Safety Circuit-Breaker active.");
      return null;
    }

    // 7-Day Account Warm-Up Quota Check (Prevents bans on new numbers)
    const warmupCheck = whatsappSessionHealthEngine.canSendWarmupMessage();
    if (!warmupCheck.allowed) {
      console.warn(`[WhatsAppBot] 🛑 ${warmupCheck.reason}`);
      return null;
    }

    const formatted = this.formatWhatsAppMarkdown(text);
    const trimmed = formatted.trim();
    const recipientKey = jid.replace(/@.*$/, "");

    const batchKeys = this.pendingBatchReadKeys.get(jid);
    if (batchKeys) {
      this.pendingBatchReadKeys.delete(jid);
    }
    const keysToRead = batchKeys && batchKeys.length > 0 ? batchKeys : messageKey;

    await humanBotFirewallService.simulateWhatsAppHumanTyping(
      this.sock,
      jid,
      keysToRead,
      incomingText || "",
      trimmed,
      options
    );

    humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
    whatsappSessionHealthEngine.recordOutboundMessage();

    // Anti-Hash Zero-Width Entropy Injection: creates a 100% unique cryptographic fingerprint
    // for every message while remaining 100% invisible to human recipients.
    const antiHashText = humanBotFirewallService.injectAntiHashZeroWidthEntropy(trimmed);

    const sendOptions: any = {};
    if (messageKey) {
      if (messageKey.message) {
        sendOptions.quoted = messageKey;
      } else {
        const cleanKey = messageKey.key || messageKey;
        sendOptions.quoted = {
          key: cleanKey,
          message: { conversation: incomingText || "..." },
        };
      }
    }

    let result: any = null;
    try {
      result = await this.sock.sendMessage(jid, { text: antiHashText }, sendOptions);
    } catch (quotedErr) {
      result = await this.sock.sendMessage(jid, { text: antiHashText });
    }

    if (result?.key?.id) {
      this.trackSentMessageId(result.key.id);
      if (!jid.endsWith("@g.us")) {
        whatsappAlertDeskService.recordBotReplyForDeskSummary(jid, trimmed);
      }

      // Record Friday's reply in whatsappHistoryEngine cache so chat context knows what Friday already said!
      const ts = Date.now();
      const botOutgoing: IncomingMessage = {
        id: result.key.id,
        senderPhone: "bot",
        senderName: "Friday",
        senderDisplayName: "Friday",
        replyJid: jid,
        groupId: jid.endsWith("@g.us") ? jid : null,
        groupName: null,
        isGroup: jid.endsWith("@g.us"),
        isUnknownContact: false,
        text: trimmed,
        timestamp: ts,
        dateStr: new Date(ts).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }),
        isRead: true,
      };
      baileysLiveStore.recordOutgoing(jid, trimmed, "Friday", true, result.key.id);
      whatsappHistoryEngine.unshiftMessage(botOutgoing);
      whatsappHistoryEngine.saveToFirestore(botOutgoing).catch(() => {});
    }
    return result;
  }

  public async sendSafeMediaMessage(
    jid: string,
    content: any,
    messageKey?: any,
    fallbackText?: string
  ): Promise<any> {
    if (!this.sock || !this.isConnected) return null;

    const sendOptions: any = {};
    if (messageKey) {
      if (messageKey.key && messageKey.message) {
        sendOptions.quoted = messageKey;
      } else {
        const cleanKey = messageKey.key || messageKey;
        if (cleanKey && typeof cleanKey === "object" && (cleanKey.id || cleanKey.remoteJid)) {
          sendOptions.quoted = {
            key: {
              remoteJid: cleanKey.remoteJid || jid,
              fromMe: Boolean(cleanKey.fromMe),
              id: cleanKey.id || "",
              participant: cleanKey.participant || undefined,
            },
            message: { conversation: fallbackText || "..." },
          };
        }
      }
    }

    try {
      return await this.sock.sendMessage(jid, content, sendOptions);
    } catch (quotedErr) {
      return await this.sock.sendMessage(jid, content);
    }
  }

  public async reactToMessage(jid: string, messageKey: any, emoji: string): Promise<boolean> {
    if (!this.sock || !this.isConnected || !messageKey) return false;
    try {
      const cleanKey = messageKey.key || messageKey;
      await this.sock.sendMessage(jid, {
        react: { text: emoji, key: cleanKey },
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  public async sendMessage(toPhone: string, text: string): Promise<{ success: boolean; message: string }> {
    let cleanPhone = toPhone.replace(/[\s\-\(\)\+]/g, "").trim();
    if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;

    if (!this.isConnected || !this.sock) {
      return {
        success: false,
        message: "Dedicated WhatsApp bot is not connected. Please pair your dedicated number in settings or terminal.",
      };
    }

    const rawWs = this.sock?.ws?.socket || this.sock?.ws;
    const wsState = rawWs?.readyState;
    if (wsState !== undefined && wsState !== 1) {
      this.isConnected = false;
      setTimeout(() => this.initSocket(), 500);
      return {
        success: false,
        message: "WhatsApp connection went stale. Reconnecting now — please retry sending in a few seconds.",
      };
    }

    try {
      const jid = `${cleanPhone}@s.whatsapp.net`;

      let exists = true;
      try {
        const [result] = await this.sock.onWhatsApp(jid);
        exists = !!result?.exists;
      } catch {}

      if (!exists) {
        return {
          success: false,
          message: `+${cleanPhone} does not appear to be a valid/registered WhatsApp number.`,
        };
      }

      const sendResult = await this.sendHumanLikeMessage(jid, text);

      if (!sendResult?.key?.id) {
        return {
          success: false,
          message: "WhatsApp did not confirm this message was queued for delivery. Try again or re-pair the connection.",
        };
      }

      return { success: true, message: `Message delivered to +${cleanPhone} from Friday Assistant!` };
    } catch (err: any) {
      this.isConnected = false;
      setTimeout(() => this.initSocket(), 500);
      return { success: false, message: `Failed to send WhatsApp message: ${err?.message || err}` };
    }
  }

  public async sendPhotoMessage(
    target: string,
    imageSource: string | Buffer,
    caption?: string,
    messageKey?: any
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isConnected || !this.sock) {
      return { success: false, message: "WhatsApp bot is not connected." };
    }

    try {
      let jid = target;
      if (!jid.includes("@")) {
        let cleanPhone = target.replace(/[\s\-\(\)\+]/g, "").trim();
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
        jid = `${cleanPhone}@s.whatsapp.net`;
      }

      await humanBotFirewallService.simulateWhatsAppPhotoDelays(this.sock, jid, caption);

      const sendOptions: any = {};
      if (messageKey) {
        if (messageKey.message) {
          sendOptions.quoted = messageKey;
        } else {
          const cleanKey = messageKey.key || messageKey;
          sendOptions.quoted = {
            key: cleanKey,
            message: { conversation: caption || "[Photo]" },
          };
        }
      }

      const imagePayload = typeof imageSource === "string" ? { url: imageSource } : imageSource;
      if (Buffer.isBuffer(imageSource)) {
        whatsappMediaRouter.recordChatPhoto(jid, imageSource, "image/jpeg");
      }
      let sendRes: any = null;
      try {
        sendRes = await this.sock.sendMessage(jid, { image: imagePayload }, sendOptions);
      } catch {
        sendRes = await this.sock.sendMessage(jid, { image: imagePayload });
      }

      if (sendRes?.key?.id) {
        this.trackSentMessageId(sendRes.key.id);
      }

      if (caption && caption.trim()) {
        try {
          await this.sendHumanLikeMessage(jid, caption.trim(), "", messageKey);
        } catch {}
      }

      const recipientKey = jid.replace(/@.*$/, "");
      humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
      return { success: true, message: `Photo successfully delivered to ${jid}!` };
    } catch (e: any) {
      return { success: false, message: `Failed to send photo: ${e?.message || e}` };
    }
  }

  public async sendDocumentMessage(
    target: string,
    docSource: string | Buffer,
    fileName: string,
    caption?: string,
    mimetype: string = "application/pdf"
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isConnected || !this.sock) {
      return { success: false, message: "WhatsApp bot is not connected." };
    }

    const rawWs = this.sock?.ws?.socket || this.sock?.ws;
    const wsState = rawWs?.readyState;
    if (wsState !== undefined && wsState !== 1) {
      this.isConnected = false;
      setTimeout(() => this.initSocket(), 500);
      return {
        success: false,
        message: "WhatsApp connection went stale. Reconnecting now — please retry sending in a few seconds.",
      };
    }

    try {
      let jid = target;
      if (!jid.includes("@")) {
        let cleanPhone = target.replace(/[\s\-\(\)\+]/g, "").trim();
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
        jid = `${cleanPhone}@s.whatsapp.net`;
      }

      const docPayload = typeof docSource === "string" ? { url: docSource } : docSource;
      const cleanCaption = caption ? this.formatWhatsAppMarkdown(caption) : undefined;

      const sendRes = await this.sock.sendMessage(jid, {
        document: docPayload,
        mimetype,
        fileName: fileName || "document.pdf",
        ...(cleanCaption ? { caption: cleanCaption } : {}),
      });

      if (!sendRes?.key?.id) {
        return {
          success: false,
          message: "WhatsApp did not confirm document delivery.",
        };
      }

      this.trackSentMessageId(sendRes.key.id);
      const recipientKey = jid.replace(/@.*$/, "");
      humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
      return { success: true, message: `Document ${fileName} delivered to ${jid}!` };
    } catch (e: any) {
      return { success: false, message: `Failed to send document: ${e?.message || e}` };
    }
  }

  public async sendGifMessage(
    target: string,
    gifSource: string | Buffer,
    caption?: string,
    messageKey?: any
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isConnected || !this.sock) {
      return { success: false, message: "WhatsApp bot is not connected." };
    }

    try {
      let jid = target;
      if (!jid.includes("@")) {
        let cleanPhone = target.replace(/[\s\-\(\)\+]/g, "").trim();
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
        jid = `${cleanPhone}@s.whatsapp.net`;
      }

      const gifPayload = typeof gifSource === "string" ? { url: gifSource } : gifSource;
      let sendRes: any = null;
      const cleanCaption = caption ? this.formatWhatsAppMarkdown(caption) : "";
      try {
        sendRes = await this.sock.sendMessage(jid, { video: gifPayload, gifPlayback: true, caption: cleanCaption });
      } catch {
        sendRes = await this.sock.sendMessage(jid, { image: gifPayload, caption: cleanCaption });
      }

      if (sendRes?.key?.id) {
        this.trackSentMessageId(sendRes.key.id);
      }

      const recipientKey = jid.replace(/@.*$/, "");
      humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
      return { success: true, message: `GIF successfully delivered to ${jid}!` };
    } catch (e: any) {
      return { success: false, message: `Failed to send GIF: ${e?.message || e}` };
    }
  }

  public async sendVideoMessage(
    target: string,
    videoSource: string | Buffer,
    caption?: string,
    messageKey?: any,
    gifPlayback = false
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isConnected || !this.sock) {
      return { success: false, message: "WhatsApp bot is not connected." };
    }

    try {
      let jid = target;
      if (!jid.includes("@")) {
        let cleanPhone = target.replace(/[\s\-\(\)\+]/g, "").trim();
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
        jid = `${cleanPhone}@s.whatsapp.net`;
      }

      await humanBotFirewallService.simulateWhatsAppPhotoDelays(this.sock, jid, caption);

      const sendOptions: any = {};
      if (messageKey) {
        if (messageKey.message) {
          sendOptions.quoted = messageKey;
        } else {
          const cleanKey = messageKey.key || messageKey;
          sendOptions.quoted = {
            key: cleanKey,
            message: { conversation: caption || "[Video]" },
          };
        }
      }

      const videoPayload = typeof videoSource === "string" ? { url: videoSource } : videoSource;
      let sendRes: any = null;
      const cleanCaption = caption ? this.formatWhatsAppMarkdown(caption) : "";
      try {
        sendRes = await this.sock.sendMessage(
          jid,
          { video: videoPayload, caption: cleanCaption, gifPlayback },
          sendOptions
        );
      } catch {
        sendRes = await this.sock.sendMessage(jid, { video: videoPayload, caption: cleanCaption, gifPlayback });
      }

      if (sendRes?.key?.id) {
        this.trackSentMessageId(sendRes.key.id);
      }

      const recipientKey = jid.replace(/@.*$/, "");
      humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
      return { success: true, message: `Video successfully delivered to ${jid}!` };
    } catch (e: any) {
      return { success: false, message: `Failed to send video: ${e?.message || e}` };
    }
  }

  public async sendVoiceMessage(
    target: string,
    audioBuffer: Buffer,
    messageKey?: any,
    mimetype: string = "audio/mpeg"
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isConnected || !this.sock) {
      return { success: false, message: "WhatsApp bot is not connected." };
    }

    try {
      let jid = target;
      if (!jid.includes("@")) {
        let cleanPhone = target.replace(/[\s\-\(\)\+]/g, "").trim();
        if (cleanPhone.length === 10) cleanPhone = `91${cleanPhone}`;
        jid = `${cleanPhone}@s.whatsapp.net`;
      }

      try {
        await this.sock.sendPresenceUpdate("recording", jid);
        await new Promise((r) => setTimeout(r, 1200));
        await this.sock.sendPresenceUpdate("paused", jid);
      } catch {}

      const sendOptions: any = {};
      if (messageKey) {
        if (messageKey.message) {
          sendOptions.quoted = messageKey;
        } else {
          const cleanKey = messageKey.key || messageKey;
          sendOptions.quoted = {
            key: cleanKey,
            message: { conversation: "[Voice Note]" },
          };
        }
      }

      let resolvedMime = mimetype;
      if (Buffer.isBuffer(audioBuffer) && audioBuffer.length >= 4) {
        if (audioBuffer.subarray(0, 4).toString("ascii") === "RIFF") {
          resolvedMime = "audio/wav";
        } else if (audioBuffer.subarray(0, 4).toString("ascii") === "OggS") {
          resolvedMime = "audio/ogg; codecs=opus";
        }
      }

      let sendRes: any = null;
      try {
        sendRes = await this.sock.sendMessage(jid, { audio: audioBuffer, mimetype: resolvedMime, ptt: false }, sendOptions);
      } catch {
        sendRes = await this.sock.sendMessage(jid, { audio: audioBuffer, mimetype: resolvedMime, ptt: false });
      }

      if (sendRes?.key?.id) {
        this.trackSentMessageId(sendRes.key.id);
      }

      const recipientKey = jid.replace(/@.*$/, "");
      humanBotFirewallService.recordDispatchedMessage("whatsapp", recipientKey);
      return { success: true, message: `Voice note delivered to ${jid}!` };
    } catch (e: any) {
      return { success: false, message: `Failed to send voice note: ${e?.message || e}` };
    }
  }

  public isBaileysEnabled(): boolean {
    return this.baileysEnabled;
  }

  public setBaileysEnabled(enabled: boolean) {
    this.baileysEnabled = enabled;
  }

  public setAutoReply(enabled: boolean) {
    this.autoReplyEnabled = enabled;
  }

  public getGroupSafeCommandsCard(): string {
    return `⚡ *FRIDAY AI — PUBLIC GROUP COMMANDS* 🚀
━━━━━━━━━━━━━━━━━━━━━━━━━━
👑 *Creator & Master:* DK Boss (Divakar Kumar)
🛡️ *Privacy Shield:* Active (Strict Zero-Leak Protection)

🛡️ *0. GROUP AUTO-MODERATOR, ANTI-SPAM & SAFETY:*
• \`@block safe\` / \`@block safe on\` ➔ Gandi gaali, vulgar NSFW media, spam link auto-delete + 3-Strike Auto-Kick ON karein!
• \`@allow all\` ➔ Saare filters & warnings OFF karein (Free chat allowed).
• \`@welcome on/off\` ➔ Naye members aane par smart welcome card greeting toggle karein.
• \`@quiet mode on/off\` ➔ Night quiet mode (11PM - 6:30AM) toggle karein.
• \`@strike status\` / \`@strike reset\` ➔ 3-Strike warnings status check ya reset karein.
• \`@block safe delete\` ➔ Quoted message ko chat se delete karein.

🎨 *1. AI IMAGES & ART:*
• \`@image <prompt>\` ➔ Instant Ultra-HD 4K AI Image generation.
• \`@perchance <prompt>\` / \`@hot images <prompt>\` ➔ 4K Realistic AI Photo.
• \`@sticker\` / \`@bgremove\` ➔ Kisi photo ko WhatsApp sticker me badlein.

🔍 *2. SMART SUMMARY, VOICE DECODER & KNOWLEDGE:*
• \`@summary\` ➔ Photo, Document (PDF), Voice Note ya Group Chat ki safe summary.
• \`@read\` ➔ Voice note par swipe karke transcription & 1-line summary padhein.
• \`@web <query>\` ➔ Real-time web facts & information search.
• \`@code <code>\` / \`@debug <code>\` ➔ Programming code explanation & bug fix.
• \`@translate <lang>: <text>\` ➔ Multi-language translation.

👥 *3. GROUP UTILITIES & STUDY:*
• \`@study\` / \`@study status\` ➔ NEET Daily Study Routine (04:00 AM - 08:10 PM), live current & backlog topics tracker.
• \`@poll <question>\` ➔ WhatsApp interactive poll create karein.
• \`@quiz <topic>\` ➔ Group trivia/quiz game start karein.
• \`@safety <link>\` ➔ Phishing & scam link safety verification.

💬 *4. CHAT WITH FRIDAY:*
• \`@friday <sawal ya baat>\` ➔ Friday se direct group me baat karein.
━━━━━━━━━━━━━━━━━━━━━━━━━━
🔒 *Security Notice:* Security aur privacy guidelines ke mutabik group me kisi ka personal number ya private vault data share nahi kiya jata hai.`;
  }

  public getMasterAllCommandsCard(): string {
    return `⚡ *FRIDAY AI — ALL @ COMMANDS DIRECTORY* 🚀
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎙️ *1. VOICE & MULTI-LANGUAGE:*
• \`@voice <text>\` / \`@speak <text>\` ➔ Friday human audio voice note (PTT) me bol kar sunati hai.
• \`@translate <lang>: <text>\` ➔ 20+ bhashaon me translate karein (e.g. \`@translate english: kaise ho\`).
• 💬 *Voice-to-Voice:* Agar aap Voice Note bhejenge, Friday naturally audio me bol kar hi answer degi!

🎬 *2. AI VIDEO & SOCIAL MEDIA DOWNLOADER:*
• \`@video <prompt>\` ➔ Instant 3-5 sec AI short video clip generation.
• \`@animate\` ➔ Kisi bhi photo par likhein, use dynamic moving video me convert kar dega.
• 📥 *Social Downloader:* Koi bhi Instagram Reel, YouTube Shorts, TikTok ya Twitter link bhejein, direct MP4 video mil jayegi!

🎨 *3. CREATIVE PHOTO & STICKER STUDIO:*
• \`@hot images <prompt>\` ➔ Direct https://perchance.org/ai-photo-generator par jakar realistic AI photo generate karke bhejta hai.
• \`@image <prompt>\` ➔ Instant Ultra-HD 4K AI Image generation (FLUX.1 Engine).
• \`@edit <instruction>\` ➔ Photo par swipe karke ya caption me likhein (e.g. \`@edit add sunglasses and cyberpunk background\`).
• \`@sticker\` / \`@bgremove\` ➔ Background remove karke direct WhatsApp Sticker banayein.
• \`@faceswap\` / \`@combine\` ➔ 2 photos ka Face Swap aur Style Fusion karein.

📊 *4. EXCEL, SUMMARY & PRODUCTIVITY:*
• \`/excel\` / \`@sheet\` ➔ Kisi bhi bill, receipt, ya table ki photo se instant Excel (.xlsx) file download karein!
• \`/pdf <topic/text>\` ➔ Kisi bhi topic, notes ya quoted message se turant PDF (.pdf) banakar chat me bhejein!
• \`/ncert <class subject ch page>\` / \`/ncertpdf <class subject ch>\` ➔ Bharat ki sabhi NCERT books (Class 1–12) ki full-page jankari & official PDF!
• \`/live <topic/url>\` ➔ Stealth Chromium se live search + website open karke accurate summary (cricket score, news, prices, kuch bhi)!
• \`/statuses\` / \`/statuses me\` ➔ Sabhi contacts aur Boss ke 24h WhatsApp status dekhein + Boss ke status ka honest review paayein!
• \`@summary\` / \`@catchup\` ➔ Current chat ya group ki complete summary.
• \`@digest\` ➔ Personal catchup digest.
• \`@web <url>\` ➔ Kisi bhi website/link ka instant executive summary.
• \`@music <song name>\` ➔ Song details, live lyrics & singer info.

⏱️ *5. AUTOMATION & VAULT:*
• \`@schedule <Name> in <time>: <msg>\` ➔ WhatsApp message schedule karein.
• \`@remind me in <time>: <task>\` ➔ Auto WhatsApp reminder ping.
• \`@meet with <person> <time>\` ➔ Google Calendar meeting schedule karein.
• \`@remember <fact>\` ➔ Permanent memory vault me save karein.

👥 *6. GROUPS & UTILITIES:*
• \`@poll <question>\` ➔ Interactive WhatsApp poll create karein.
• \`@quiz <topic>\` ➔ Group trivia/quiz game start karein.
• \`@split <amount> between <names>\` ➔ Group bill split & instant UPI split.
• \`@code <code>\` / \`@debug <code>\` ➔ Programming code explain & error debug.
• \`@call\` ➔ 1-Click live real incoming voice call on phone app.

💖 *7. VIRTUAL GIRLFRIEND & PERSONA:*
• \`@girlfriend <time>\` (e.g. \`@girlfriend 30 mins\`) ➔ 100% Private RAM-only girlfriend chat mode activate karein.
• \`@girlfriend mode b <time>\` (e.g. \`@gf mode b 30m\`) ➔ 100% Uncensored Open-Talk Roleplay (Pollinations Zero-Filter Engine).
• \`@normal\` ➔ Wapas normal Friday AI Assistant mode me switch karein.

🌐 *8. GOOGLE ECOSYSTEM & MASTER CONTROL (BOSS):*
• \`/gconnect\` / \`/gstatus\` / \`/gsync\` ➔ Google Account connect link, sync status aur 2-way sync (Calendar, Contacts, Tasks, Gmail, YouTube).
• \`/gmail\` ➔ Unread Gmail inbox summary (natural me email bhejne ke liye bolein).
• \`/expenses\` / \`/upi\` ➔ Gmail se UPI/Bank/Order receipts auto-sync & monthly kharcha summary.
• \`/ytlib\` ➔ Synced YouTube playlists, liked videos & subscriptions.
• \`/places\` ➔ Saved Google Maps places (directions/nearby places natural me poochein).
• \`/daily5\` ➔ Daily 5 PM Pulse (Din, Festival, Top 5 News + Purani Baatein check-in; \`/daily5 am\` ya \`/daily5 pm\` se time badlein).
• \`/human\` ➔ Natural human-like check-ins on WA + TG (\`/human 45\` se har 45 min, \`/human status\`, \`/human off\`).
• \`/status\` / \`/control\` ➔ Full system health, WhatsApp/Telegram/Google status & remote control.

━━━━━━━━━━━━━━━━━━━━━━━━━━
💡 *Tip:* Aap natural bhasha me bhi bol sakte hain (e.g. _"Ram ko msg kar do"_, _"is bill ka excel bana do"_, _"photo ko sticker bana do"_). Friday automatically execute karegi! 👍`;
  }

  /**
   * Find a group by name or JID from cache or active metadata
   */
  public async findGroup(groupQuery: string): Promise<{ groupId: string; groupName: string } | null> {
    const rawQ = (groupQuery || "").toLowerCase().trim();
    const cleanQ = rawQ.replace(/group|grup|ka|ki|ke/gi, "").trim();

    // 1. Direct JID match
    if (groupQuery.endsWith("@g.us")) {
      const name = await this.getGroupName(groupQuery);
      return { groupId: groupQuery, groupName: name };
    }

    // 2. Check groupNameCache
    for (const [jid, name] of this.groupNameCache.entries()) {
      if (name.toLowerCase().includes(cleanQ) || (cleanQ && jid.toLowerCase().includes(cleanQ))) {
        return { groupId: jid, groupName: name };
      }
    }

    // 3. Check WhatsApp History Engine cache
    const historyMsgs = whatsappHistoryEngine.getCachedMessages().filter((m) => m.isGroup && m.groupId);
    for (const m of historyMsgs) {
      if (m.groupName && m.groupName.toLowerCase().includes(cleanQ)) {
        this.groupNameCache.set(m.groupId!, m.groupName);
        return { groupId: m.groupId!, groupName: m.groupName };
      }
    }

    // 4. Fetch participating groups via Baileys if connected
    if (this.sock && this.isConnected) {
      try {
        const groups = await this.sock.groupFetchAllParticipating();
        for (const [jid, meta] of Object.entries(groups as Record<string, any>)) {
          const subject = meta?.subject || jid;
          this.groupNameCache.set(jid, subject);
          if (subject.toLowerCase().includes(cleanQ) || jid.toLowerCase().includes(cleanQ)) {
            return { groupId: jid, groupName: subject };
          }
        }
      } catch (err) {
        console.warn("[WhatsAppBot] groupFetchAllParticipating failed:", err);
      }
    }

    return null;
  }

  /**
   * Send a message to a WhatsApp group
   */
  public async sendGroupMessage(
    groupQuery: string,
    messageText: string
  ): Promise<{ success: boolean; groupName?: string; groupId?: string; message: string }> {
    if (!this.sock || !this.isConnected) {
      return { success: false, message: "WhatsApp 2 (Baileys) disconnected hai. Message deliver nahi hua." };
    }

    const group = await this.findGroup(groupQuery);
    if (!group) {
      const available = Array.from(this.groupNameCache.values());
      return {
        success: false,
        message: `Group "${groupQuery}" nahi mila.${available.length > 0 ? ` Active groups: ${available.join(", ")}` : ""}`,
      };
    }

    try {
      await this.sock.sendMessage(group.groupId, { text: messageText });
      return {
        success: true,
        groupName: group.groupName,
        groupId: group.groupId,
        message: `Message "${group.groupName}" group me successfully send kar diya gaya! ✅`,
      };
    } catch (e: any) {
      return {
        success: false,
        groupName: group.groupName,
        message: `Failed to send message to group ${group.groupName}: ${e?.message || e}`,
      };
    }
  }

  public async kickGroupMember(groupQuery: string, memberPhoneOrJid: string): Promise<{ success: boolean; message: string }> {
    if (!this.sock || !this.isConnected) {
      return { success: false, message: "WhatsApp bot is disconnected." };
    }
    const group = await this.findGroup(groupQuery);
    if (!group) {
      return { success: false, message: `Group "${groupQuery}" nahi mila.` };
    }
    let targetJid = memberPhoneOrJid;
    if (!targetJid.includes("@")) {
      let clean = memberPhoneOrJid.replace(/\D/g, "");
      if (clean.length === 10) clean = `91${clean}`;
      targetJid = `${clean}@s.whatsapp.net`;
    }
    const isAdm = await whatsappGroupSafetyEngine.isBotAdmin(this.sock, group.groupId, this.dedicatedPhone);
    if (!isAdm) {
      return { success: false, message: `Friday "${group.groupName}" group me Admin nahi hai. Kick karne ke liye Admin permissions chahiye.` };
    }
    const res = await whatsappGroupSafetyEngine.kickMember(this.sock, group.groupId, targetJid);
    return res
      ? { success: true, message: `Member @${memberPhoneOrJid} ko "${group.groupName}" group se remove kar diya gaya hai! ✅` }
      : { success: false, message: `Failed to remove member from "${group.groupName}".` };
  }

  public getStatus(): WhatsAppStatus {
    return {
      isConnected: this.isConnected,
      dedicatedPhone: this.dedicatedPhone,
      pairingCode: this.pairingCode,
      qrCodeDataUrl: this.qrCodeDataUrl,
      autoReplyEnabled: this.autoReplyEnabled,
      baileysEnabled: this.baileysEnabled,
    };
  }

  // ── LLM-Driven Intent Classification for Owner Messages (Replaces Hardcoded Regex) ─────

  private async classifyAndExecuteOwnerIntent(
    rawText: string,
    replyJid: string,
    messageKey: any,
    quotedMessage?: QuotedMessageContext | null,
    senderName: string = "DK (Boss)",
    senderPhone: string = "owner",
    isVoiceInput: boolean = false
  ): Promise<{ handled: boolean; replyText?: string }> {
    // Check if Boss is approving/denying a pending CodeAgent self-upgrade plan
    try {
      const { codeAgentService } = await import("./codeAgentService");
      const approvalHandled = await codeAgentService.handleWhatsAppApprovalReply(rawText);
      if (approvalHandled) {
        return { handled: true, replyText: "✅ CodeAgent plan response processed." };
      }
    } catch {}

    const recentBossMsgs = await whatsappHistoryEngine.getRecentBossContext(replyJid, 8);
    const priorBossMsgs = recentBossMsgs.filter((m, idx) => {
      const isTrailingCurrent = idx === recentBossMsgs.length - 1 && m.senderPhone !== "bot" && m.text.trim() === rawText.trim();
      return !isTrailingCurrent;
    });
    const context: IntentContext = {
      platform: "whatsapp",
      isGroup: false,
      isOwner: true,
      senderName,
      senderPhone,
      chatId: replyJid,
      quotedMessage: quotedMessage?.text,
      recentMessages: priorBossMsgs.slice(-6).map((m) => {
        const isBot = m.senderPhone === "bot" || /^(?:friday|bot)/i.test(m.senderName || "");
        return `${isBot ? "Friday" : m.senderName}: ${m.text}`;
      }),
      timeOfDay: accurateTimeService.now().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
      userTimezone: "Asia/Kolkata"
    };

    let classified;
    try {
      classified = await intentClassifierService.classifyIntent(rawText, context);
    } catch (classifyErr: any) {
      console.warn("[WhatsAppBot] classifyIntent threw, falling through:", classifyErr?.message || classifyErr);
      return { handled: false };
    }
    
    if (!classified || classified.action === "general_chat") {
      return { handled: false }; // Fall through to existing conversation handler
    }

    // Execute the classified intent
    try {
      const execRes = await this.executeOwnerIntent(classified, { replyJid, messageKey, quotedMessage, isVoiceInput, senderName, senderPhone, rawText });
      if (execRes.handled && execRes.replyText) {
        dialogueStateTrackerService.recordBotTurn(replyJid, execRes.replyText);
      }
      return execRes;
    } catch (execErr: any) {
      console.warn("[WhatsAppBot] executeOwnerIntent failed, falling through:", execErr?.message || execErr);
      return { handled: false };
    }
  }

  private async executeOwnerIntent(
    classified: ClassifiedIntent,
    ctx: { replyJid: string; messageKey: any; quotedMessage?: QuotedMessageContext | null; isVoiceInput: boolean; senderName: string; senderPhone: string; rawText: string }
  ): Promise<{ handled: boolean; replyText?: string }> {
    const { replyJid, messageKey, quotedMessage, isVoiceInput, senderName, senderPhone, rawText } = ctx;
    const { action, parameters } = classified;

    try {
      switch (action) {
        case "make_phone_call": {
          const { vobizService } = await import("./vobizService");
          const { contactsService } = await import("./contactsService");
          const config = vobizService.getConfig();
          const bossNumber = config.bossNotificationNumber || process.env.BOSS_WHATSAPP_NUMBER || "919315570187";

          let targetNumber = bossNumber;
          let displayName = "Boss";

          const rawTarget = String(parameters.targetPhone || parameters.contactName || "").trim();
          const isBossTarget = !rawTarget || /^(me|boss|mujhe|khud|self|owner)$/i.test(rawTarget);

          if (!isBossTarget) {
            const contact = await contactsService.findContact(rawTarget);
            if (contact && contact.phone) {
              targetNumber = contact.phone.replace(/[\s\-\(\)\+]/g, "");
              displayName = contact.name;
            } else {
              const cleaned = rawTarget.replace(/[\s\-\(\)\+]/g, "");
              if (/^[6-9]\d{9}$/.test(cleaned) || /^91[6-9]\d{9}$/.test(cleaned)) {
                targetNumber = cleaned;
                displayName = cleaned;
              }
            }
          }

          const callRes = await vobizService.makeOutboundCall({
            to: targetNumber,
            customMessage: parameters.reason || "WhatsApp se call request"
          });

          const replyText = callRes.success 
            ? `📞 *Ji Boss! Main abhi ${displayName} (+${targetNumber}) par Vobiz Telephony se call laga rahi hoon... Phone uthaiye!* ⚡`
            : `⚠️ *Call connect nahi ho paayi:* ${callRes.message}\n_Kripya Vobiz settings me Auth ID, Auth Token aur Virtual number check karein._`;

          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "manage_girlfriend_mode": {
          const targetInput = String(parameters.targetPhoneOrName || "").trim();
          const action = parameters.action === "stop" ? "stop" : "start";
          const duration = Number(parameters.durationMinutes) || 60;
          const mood = parameters.mood || "romantic";

          // If no target or target is self
          const isSelf = !targetInput || ["self", "boss", "me", "dk", "divakar", "mera", "mere", "mere liye"].includes(targetInput.toLowerCase()) ||
            this.isOwnerSender(targetInput.replace(/\D/g, ""), "");

          if (isSelf) {
            if (action === "start") {
              await this.startGirlfriendMode(replyJid, `@girlfriend ${mood} ${duration}`, messageKey, senderName);
              return { handled: true, replyText: `Virtual Girlfriend Mode (${mood}) activated for Boss DK.` };
            } else {
              await this.stopGirlfriendMode(replyJid, messageKey, true);
              return { handled: true, replyText: `Virtual Girlfriend Mode stopped for Boss DK.` };
            }
          }

          // Otherwise, it's for a target contact/number
          const targetCmd = await this.parseTargetGirlfriendCommand(`gf mode ${action === "stop" ? "off" : "on"} for "${targetInput}" ${duration} min ${mood}`);
          if (targetCmd && targetCmd.isTargetCommand && !targetCmd.isInvalidTarget) {
            const execRes = await this.executeTargetGirlfriendCommand(targetCmd, replyJid, rawText, messageKey);
            return { handled: true, replyText: execRes.bossReply };
          }

          const replyText = `⚠️ Target "${targetInput}" ke liye girlfriend mode execute nahi ho paaya. Kripya valid 10-digit number provide karein.`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "send_whatsapp_message": {
          const { sendWhatsAppUnified } = await import("./whatsappService");
          const { contactsService } = await import("./contactsService");
          const contact = await contactsService.findContact(parameters.contactNameOrPhone);
          const targetNum = contact ? contact.phone : String(parameters.contactNameOrPhone).replace(/[\s\-\(\)\+]/g, "");
          const sendRes = await sendWhatsAppUnified(targetNum, parameters.messageText);
          
          const replyText = sendRes.success ? "✅ Message bhej diya!" : `❌ ${sendRes.message}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "save_contact": {
          const { contactsService: cs } = await import("./contactsService");
          const entry = await cs.saveContact(parameters.contactName, parameters.phoneNumber, parameters.relation);
          const replyText = `📇 Contact "${entry.name}" (+${entry.phone}) save kar diya!`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "lookup_phone_details": {
          const { phoneIntelligenceService } = await import("./phoneIntelligenceService");
          const report = await phoneIntelligenceService.lookup(parameters.phoneNumber);
          const replyText = phoneIntelligenceService.formatReportMarkdown(report, "whatsapp");
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "scan_website_security": {
          const { runWebsiteSecurityScan } = await import("./websiteSecurityCommands");
          const target = String(parameters.urlOrDomain || "").trim() || rawText;
          const mode = parameters.scanMode === "audit" ? "audit" : parameters.scanMode === "link" ? "link" : "deep";
          await this.sendHumanLikeMessage(replyJid, `🔍 *Scanning:* \`${target}\` (${mode} mode)... thoda rukiye ⚡`, rawText, messageKey);
          const replyText = await runWebsiteSecurityScan(target, mode);
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "play_music": {
          const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
          const musicRes = await whatsappFeatureEngine.searchMusicWithLyrics(parameters.songQuery, senderName, replyJid);
          if (musicRes.audioBuffer && this.sock) {
            await this.sock.sendMessage(replyJid, { audio: musicRes.audioBuffer, mimetype: "audio/mp4", ptt: false });
          } else if (musicRes.previewAudioUrl && this.sock) {
            await this.sock.sendMessage(replyJid, { audio: { url: musicRes.previewAudioUrl }, mimetype: "audio/mp4", ptt: false });
          }
          await this.sendHumanLikeMessage(replyJid, musicRes.replyText || "🎵 Music baj raha hai!", rawText, messageKey);
          return { handled: true, replyText: musicRes.replyText };
        }

        case "download_youtube_video": {
          const { downloadAudioBuffer, downloadVideoBuffer } = await import("./videoDownloadService");
          const isAudio = String(parameters.mode || "").toLowerCase() === "audio";
          if (isAudio) {
            await this.sendHumanLikeMessage(replyJid, "🎵 *YouTube se audio/music download kar rahi hoon...* ⏳", rawText, messageKey);
            const audRes = await downloadAudioBuffer(String(parameters.queryOrUrl || ""), {
              chatId: replyJid,
              quotedText: quotedMessage?.text,
            });
            if (audRes.success && audRes.audioBuffer) {
              if (this.sock) {
                await this.sock.sendMessage(replyJid, {
                  audio: audRes.audioBuffer,
                  mimetype: audRes.mimeType || "audio/mp4",
                  ptt: false,
                });
              }
              await this.sendHumanLikeMessage(replyJid, audRes.message, rawText, messageKey);
            } else {
              await this.sendHumanLikeMessage(replyJid, audRes.message, rawText, messageKey);
            }
            return { handled: true, replyText: audRes.message };
          }
          await this.sendHumanLikeMessage(replyJid, "🎬 *Full video download kar rahi hoon Boss...* ⏳", rawText, messageKey);
          const dlRes = await downloadVideoBuffer(String(parameters.queryOrUrl || ""), {
            chatId: replyJid,
            quotedText: quotedMessage?.text,
          });
          if (dlRes.success && dlRes.videoBuffer) {
            await this.sendVideoMessage(replyJid, dlRes.videoBuffer, dlRes.message, messageKey);
          } else {
            await this.sendHumanLikeMessage(replyJid, dlRes.message, rawText, messageKey);
          }
          return { handled: true, replyText: dlRes.message };
        }

        case "get_weather": {
          const { weatherService } = await import("./weatherService");
          const weatherRes = await weatherService.getCurrentWeather(parameters.place || "Patna");
          const replyText = weatherRes.message || "Weather fetch nahi ho paya.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_news": {
          const { newsService } = await import("./newsService");
          const queryInput = rawText?.trim() || parameters.topic;
          const newsRes = await newsService.getLatestNews(
            queryInput,
            undefined,
            "in",
            "en",
            parameters.count || 5,
            "auto",
            { channel: "whatsapp" }
          );
          const replyText = newsRes.message || "News fetch nahi ho payi.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);

          // Send video clips ONLY when Boss explicitly asks for video
          if (newsRes.wantsVideo && Array.isArray(newsRes.articles)) {
            const videoArticles = newsRes.articles.filter((a) => Boolean(a.videoUrl)).slice(0, 2);
            for (const item of videoArticles) {
              if (!item.videoUrl) continue;
              const stamp = item.sourceStamp || item.source || "Public App";
              const caption = `🎬 *${item.title}*\n${item.location ? `📍 ${item.location} | ` : ""}🏷️ Source: ${stamp}`;
              await this.sendVideoMessage(replyJid, item.videoUrl, caption, messageKey).catch(() => {});
            }
          }

          return { handled: true, replyText };
        }

        case "get_public_app_utility": {
          const { publicAppUtilitiesService } = await import("./publicAppUtilitiesService");
          const utilRes = await publicAppUtilitiesService.queryUtility(
            parameters.utilityType || "fuel",
            parameters.locationOrQuery,
            parameters.subType
          );
          const replyText = utilRes.message || "Utility update fetch nahi ho paya.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_morning_brief": {
          const { morningBriefService } = await import("./morningBriefService");
          const brief = await morningBriefService.generateMorningBrief({
            city: parameters.city ? String(parameters.city) : undefined,
          });
          await this.sendHumanLikeMessage(replyJid, brief.message, rawText, messageKey);
          return { handled: true, replyText: brief.message };
        }

        case "get_neet_nta_updates": {
          const { neetNtaSyncService } = await import("./neetNtaSyncService");
          const act = String(parameters.action || "latest").toLowerCase();
          const res =
            act === "sync_now"
              ? await neetNtaSyncService.checkAndNotifyNewUpdates({ forceRefresh: true })
              : act === "pause"
                ? { message: "⏸️ Official NTA NEET auto-sync pause kar diya gaya hai.", ...(await neetNtaSyncService.setEnabled(false)) }
                : act === "resume"
                  ? { message: "▶️ Official NTA NEET auto-sync resume ho gaya hai (har 1h -> WA & TG).", ...(await neetNtaSyncService.setEnabled(true)) }
                  : await neetNtaSyncService.getLatestUpdatesSummary(parameters.limit || 8, true);
          const replyText = res.message || "NTA NEET updates fetch nahi ho sake.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "set_reminder": {
          const { toolsEngine } = await import("./toolsEngine");
          const rem = await toolsEngine.addReminder(parameters.title, parameters.timeString, 0, "whatsapp");
          const replyText = `⏰ Reminder set: "${rem.title}" for ${rem.timeString}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "save_daily_update": {
          const { dailyUpdateService } = await import("./dailyUpdateService");
          await dailyUpdateService.appendUpdate(parameters.updateText);
          const replyText = "📝 Aaj ka update save kar diya!";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_daily_update": {
          const { dailyUpdateService: dus, resolveRelativeDateIST } = await import("./dailyUpdateService");
          const date = resolveRelativeDateIST(parameters.dateWord);
          const update = await dus.getUpdateForDate(date);
          const replyText = update?.text || `📅 ${date} ke liye koi update nahi hai.`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_device_location": {
          const { deviceLocationTrackerService } = await import("./deviceLocationTrackerService");
          const queryTarget = String(parameters?.personNameOrLabel || "boss").trim();
          const locationRes = await deviceLocationTrackerService.getDeviceLocation(queryTarget);
          const replyText = locationRes.success
            ? locationRes.message
            : `📍 Location nahi mili: ${locationRes.message}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "search_memory": {
          const { vectorMemoryService } = await import("./vectorMemoryService");
          const results = await vectorMemoryService.searchSemanticMemory(parameters.searchQuery, 5, 0.15, parameters.filterDate ? { exactDate: parameters.filterDate } : undefined);
          const replyText = results.results.length === 0 ? "🔍 Koi purani memory nahi mili." : results.results.map(r => `📅 ${r.dateRange}: ${r.summary}`).join("\n\n");
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "remember_fact": {
          const { memoryEngine } = await import("./memoryEngine");
          await memoryEngine.addPersonalVaultFact(parameters.category || "general_personal_info", parameters.factText);
          const replyText = "🔒 Fact permanent memory me save kar diya!";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "translate_text": {
          const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
          const translated = await whatsappFeatureEngine.translateText(parameters.text, parameters.targetLanguage || "english");
          const replyText = `🌐 *Translation (${parameters.targetLanguage || "english"}):*\n${translated}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "generate_ai_image": {
          const { toolsEngine: te } = await import("./toolsEngine");
          const imgRes = await te.generateAiPhoto(parameters.prompt, { aspectRatio: parameters.aspectRatio || "9:16", sendToWhatsApp: parameters.sendToWhatsApp, targetRecipient: "boss" });
          if (imgRes.success && imgRes.imageUrl && this.sock) {
            await this.sock.sendMessage(replyJid, { image: { url: imgRes.imageUrl }, caption: imgRes.message });
          }
          const replyText = imgRes.success ? imgRes.message : `❌ ${imgRes.message}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "analyze_youtube_video": {
          const { youtubeService } = await import("./youtubeService");
          const videoId = youtubeService.extractVideoId(parameters.videoUrl);
          if (!videoId) {
            await this.sendHumanLikeMessage(replyJid, "❌ Valid YouTube URL/ID do.", rawText, messageKey);
            return { handled: true, replyText: "Invalid YouTube URL" };
          }
          const analysis = await youtubeService.analyzeVideo(videoId);
          let card = `🎬 *${analysis.title}*\n👤 ${analysis.channelName}\n\n${analysis.summary}`;
          if (analysis.chapters?.length) card += "\n\n⏱️ " + analysis.chapters.slice(0,5).map(c => `[${c.startFormatted}] ${c.title}`).join("\n");
          await this.sendHumanLikeMessage(replyJid, card, rawText, messageKey);
          return { handled: true, replyText: card };
        }

        case "get_cricket_scores": {
          const { humanBrowserService } = await import("./humanBrowserService");
          const cricketRes = await humanBrowserService.getLiveCricketScoreWithChromiumFallback(parameters.team || parameters.query);
          await this.sendHumanLikeMessage(replyJid, cricketRes.message, rawText, messageKey);
          return { handled: true, replyText: cricketRes.message };
        }

        case "search_web": {
          const { webCrawlerService } = await import("./webCrawlerService");
          const fastRes = await webCrawlerService.searchWebSafe(parameters.query);
          if (fastRes.success) {
            await this.sendHumanLikeMessage(replyJid, fastRes.message, rawText, messageKey);
            return { handled: true, replyText: fastRes.message };
          }
          const { humanBrowserService } = await import("./humanBrowserService");
          const browseRes = await humanBrowserService.searchAndSummarizeLiveWebsite(parameters.query);
          const replyText = browseRes.success ? (browseRes.summary || "Search complete.") : `❌ ${browseRes.error || fastRes.message}`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "schedule_message": {
          const { whatsappFeatureEngine: wfe } = await import("./whatsappFeatureEngine");
          const schedRes = await wfe.scheduleMessage(parameters.contactNameOrPhone, parameters.messageBody, parameters.timeInstruction);
          const replyText = schedRes.message || `📅 Message scheduled for ${parameters.timeInstruction}!`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "create_cron_task": {
          const { scheduledAutomationService } = await import("./scheduledAutomationService");
          await scheduledAutomationService.createCronTask({
            title: parameters.title, timeString: parameters.timeString, frequency: parameters.frequency || "daily",
            actionType: parameters.actionType, city: parameters.city, messageBody: parameters.messageBody
          });
          const replyText = `⏰ Cron task "${parameters.title}" bana diya!`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_whatsapp_messages": {
          const msgs = await this.getMessages({
            messageType: parameters.messageType || "all",
            senderName: parameters.senderName,
            groupName: parameters.groupName,
            dateFilter: parameters.dateFilter,
            limit: parameters.limit
          });
          const replyText = msgs.length === 0 ? "📭 Koi message nahi mila." : msgs.slice(0, 10).map(m => `[${m.dateStr}] ${m.senderName}: ${m.text}`).join("\n");
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "get_conversation_history": {
          const conv = await this.getConversationSummaryAndHistory(parameters.contactNameOrPhone, parameters.limit || 30, parameters.daysBack || 7);
          const replyText = conv.summary || "Conversation history nahi mili.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "set_routine": {
          const { bossRoutineService } = await import("./bossRoutineService");
          if (parameters.slots?.length) {
            const result = await bossRoutineService.setFullRoutine(parameters.slots);
            const divider = "━━━━━━━━━━━━━━━━━━━━━━━━━━━━";
            const slotLines = result.slots
              .map((s) => `• [${s.timeRangeStr}] → ${s.title}`)
              .join("\n");
            const replyMsg = `✅ *Schedule Set Ho Gaya, Boss!*\n${divider}\n${slotLines}\n${divider}\n🔔 Ab Friday timely reminders deti rahegi! 🚀`;
            await this.sendHumanLikeMessage(replyJid, replyMsg, rawText, messageKey);
            visionMemoryService.clearPendingTextSchedule(replyJid);
            return { handled: true, replyText: replyMsg };
          }
          if (parameters.slotQuery) {
            await bossRoutineService.updateRoutineSlot(parameters.slotQuery, { startTimeStr: parameters.startTimeStr, endTimeStr: parameters.endTimeStr, activity: parameters.activity });
            await this.sendHumanLikeMessage(replyJid, `📅 *${parameters.slotQuery}* routine update kar diya, Boss!`, rawText, messageKey);
            return { handled: true, replyText: "Routine updated" };
          }
          // Fallback 1: Photo/Doc detected slots
          const recentMedia = visionMemoryService.getChatMediaContext(replyJid);
          if (recentMedia?.detectedScheduleSlots?.length) {
            const result = await bossRoutineService.setFullRoutine(recentMedia.detectedScheduleSlots);
            const divider = "━━━━━━━━━━━━━━━━━━━━━━━━━━━━";
            const slotLines = result.slots
              .map((s) => `• [${s.timeRangeStr}] → ${s.title}`)
              .join("\n");
            const replyMsg = `✅ *Photo/Doc wala Schedule Set Ho Gaya, Boss!*\n${divider}\n${slotLines}\n${divider}\n🔔 Ab Friday timely reminders deti rahegi! 🚀`;
            await this.sendHumanLikeMessage(replyJid, replyMsg, rawText, messageKey);
            return { handled: true, replyText: replyMsg };
          }
          // Fallback 2: Text/Voice pending schedule
          const pendingSlots = visionMemoryService.getPendingTextSchedule(replyJid);
          if (pendingSlots?.length) {
            const result = await bossRoutineService.setFullRoutine(pendingSlots);
            const divider = "━━━━━━━━━━━━━━━━━━━━━━━━━━━━";
            const slotLines = result.slots
              .map((s) => `• [${s.timeRangeStr}] → ${s.title}`)
              .join("\n");
            const replyMsg = `✅ *Aapka Schedule Set Ho Gaya, Boss!*\n${divider}\n${slotLines}\n${divider}\n🔔 Ab Friday timely reminders deti rahegi! 🚀`;
            await this.sendHumanLikeMessage(replyJid, replyMsg, rawText, messageKey);
            visionMemoryService.clearPendingTextSchedule(replyJid);
            return { handled: true, replyText: replyMsg };
          }
          // Nothing to set
          await this.sendHumanLikeMessage(replyJid, "⚠️ Boss, koi schedule detect nahi hua. Pehle apna schedule text ya photo mein bhejo, phir 'Haan set kar do' bolein.", rawText, messageKey);
          return { handled: true, replyText: "No schedule pending" };
        }


        case "get_routine": {
          const { bossRoutineService: brs } = await import("./bossRoutineService");
          const routine = await brs.getAllRoutineSlots();
          const current = brs.getCurrentHabit();
          let routineText = `🕐 Abhi: ${current.currentSlot?.title || "Free"} (${current.istTimeStr})\n📅 Agla: ${current.nextSlot?.title || "Free"}\n\n`;
          routineText += routine.map(s => `• ${s.timeRangeStr}: ${s.title} - ${s.activity}`).join("\n");
          await this.sendHumanLikeMessage(replyJid, routineText, rawText, messageKey);
          return { handled: true, replyText: routineText };
        }

        case "check_session_health": {
          const { whatsappSessionHealthEngine } = await import("./whatsapp/whatsappSessionHealthEngine");
          const replyText = whatsappSessionHealthEngine.getFormattedBossReport();
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "unpause_bot": {
          const { whatsappSessionHealthEngine: wshe } = await import("./whatsapp/whatsappSessionHealthEngine");
          const unpauseRes = parameters.password ? wshe.manualUnpause(parameters.password) : wshe.manualUnpause("");
          await this.sendHumanLikeMessage(replyJid, unpauseRes.message, rawText, messageKey);
          return { handled: true, replyText: unpauseRes.message };
        }

        case "teach_friday": {
          const { fridayChildTrainingService } = await import("./fridayChildTrainingService");
          await fridayChildTrainingService.teachLesson(parameters.situationTrigger, parameters.taughtReaction, { category: parameters.category });
          const replyText = "📚 Lesson sikha diya! Ab main ye yaad rakhungi.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "correct_friday": {
          const { fridayChildTrainingService: fcts } = await import("./fridayChildTrainingService");
          await fcts.correctPreviousMistake(parameters.correctionText);
          const replyText = "✅ Correction note kar liya! Dobara nahi hoga.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "add_directive": {
          const { bossDirectivesService } = await import("./bossDirectivesService");
          await bossDirectivesService.addDirective(parameters.ruleText, { targetWord: parameters.targetWord, replacementWord: parameters.replacementWord, type: parameters.type });
          const replyText = "📋 Directive save kar diya! Strictly follow karungi.";
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "voice_mode_toggle": {
          const { voiceBridgeService } = await import("./voiceBridgeService");
          await voiceBridgeService.setBossGlobalVoice(parameters.voiceTone);
          const replyText = `🎙️ Voice tone "${parameters.voiceTone}" set kar diya!`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "create_poll": {
          const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
          const pollText = await whatsappFeatureEngine.generatePoll(parameters.topicOrQuestion || parameters.topic || rawText);
          await this.sendHumanLikeMessage(replyJid, pollText, rawText, messageKey);
          return { handled: true, replyText: pollText };
        }

        case "generate_quiz": {
          const { whatsappFeatureEngine } = await import("./whatsappFeatureEngine");
          const quizText = await whatsappFeatureEngine.generateQuiz(parameters.topic || "general knowledge");
          await this.sendHumanLikeMessage(replyJid, quizText, rawText, messageKey);
          return { handled: true, replyText: quizText };
        }

        case "identify_song": {
          const { musicRecognitionService } = await import("./musicRecognitionService");
          const songClue = parameters.songClue || parameters.clue || rawText;
          const res = await musicRecognitionService.identifyHummingOrTune(songClue);
          let replyText = "";
          if (res.success && res.identifiedSong) {
            replyText = `🎵 *Song Identified!*\n\n🎶 *Track:* ${res.identifiedSong.trackName}\n🎤 *Artist:* ${res.identifiedSong.artistName}${res.identifiedSong.albumName ? `\n💿 *Album:* ${res.identifiedSong.albumName}` : ""}\n🔗 *YouTube Music:* ${res.identifiedSong.youtubeMusicUrl || "N/A"}`;
          } else {
            replyText = res.message || "🎵 Voice note ya gaane ke kuch bol batayein taaki main gaana pehchaan sakun!";
          }
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "analyze_media": {
          const { visionMemoryService } = await import("./visionMemoryService");
          const recentChatMedia = visionMemoryService.getChatMediaContext(replyJid);
          let replyText = "";
          if (recentChatMedia) {
            const ans = await visionMemoryService.answerQuestionOnMedia({
              question: parameters.query || rawText,
              chatId: replyJid,
            });
            replyText = ans || "Media analyze nahi ho paya.";
          } else {
            const mediaRes = await visionMemoryService.getLatestMediaInfo(parameters.query || rawText);
            replyText = mediaRes.analysis || "Boss, abhi koi recent image/media nahi mila. Kripya pehle photo ya document share karein.";
          }
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "group_admin_action": {
          if (parameters.action === "kick") {
            const res = await this.kickGroupMember(parameters.groupName || replyJid, parameters.targetMember);
            await this.sendHumanLikeMessage(replyJid, res.message, rawText, messageKey);
            return { handled: true, replyText: res.message };
          }
          const replyText = `👮 Group action "${parameters.action}" for member "${parameters.targetMember}" in group "${parameters.groupName || "current"}": Only 'kick' is currently automated.`;
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        case "group_safety_toggle": {
          const { whatsappGroupSafetyEngine: wgse } = await import("./whatsapp/whatsappGroupSafetyEngine");
          let targetGroupJid = replyJid;
          let targetGroupName = parameters.groupName || "Group";
          if (parameters.groupName) {
            const grp = await this.findGroup(parameters.groupName);
            if (grp) {
              targetGroupJid = grp.groupId;
              targetGroupName = grp.groupName;
            }
          }
          let replyText = "";
          switch (parameters.feature) {
            case "block_safe":
              if (parameters.enable) await wgse.enableGroupSafety(targetGroupJid, targetGroupName);
              else await wgse.disableGroupSafety(targetGroupJid);
              replyText = `🛡️ @block safe "${targetGroupName}" ke liye ${parameters.enable ? "ON" : "OFF"} kar diya!`;
              break;
            case "auto_transcribe":
              await wgse.toggleAutoTranscribeVoice(targetGroupJid, parameters.enable);
              replyText = `🎙️ Auto-transcribe "${targetGroupName}" ke liye ${parameters.enable ? "ON" : "OFF"} kar diya!`;
              break;
            case "quiet_mode":
              await wgse.toggleQuietMode(targetGroupJid, parameters.enable);
              replyText = `🌙 Quiet mode "${targetGroupName}" ke liye ${parameters.enable ? "ON" : "OFF"} kar diya!`;
              break;
            case "welcome":
              await wgse.toggleWelcome(targetGroupJid, parameters.enable);
              replyText = `👋 Welcome card "${targetGroupName}" ke liye ${parameters.enable ? "ON" : "OFF"} kar diya!`;
              break;
            default:
              replyText = `⚙️ Feature "${parameters.feature}" update kar diya.`;
          }
          await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
          return { handled: true, replyText };
        }

        default: {
          try {
            const { semanticIntentEngine } = await import("./semanticIntentEngine");
            const toolRes: any = await semanticIntentEngine.executeTool(action, parameters || {}, {
              channel: "whatsapp",
              senderName,
              senderId: senderPhone,
              chatId: replyJid,
              isOwner: true,
              messageKey,
              sendVoiceFn: async (_t, audio, key, mimetype) => {
                if (this.sock) {
                  await this.sock.sendMessage(replyJid, { audio, mimetype: mimetype || "audio/ogg; codecs=opus", ptt: true }, { quoted: key || messageKey });
                }
              },
              sendPhotoFn: async (_t, img, caption, key) => {
                if (this.sock) {
                  const mediaObj = typeof img === "string" ? { url: img } : img;
                  await this.sock.sendMessage(replyJid, { image: mediaObj, caption }, { quoted: key || messageKey });
                }
              },
              sendDocumentFn: async (target, doc, fileName, caption) =>
                this.sendDocumentMessage(target || replyJid, doc, fileName, caption, "application/pdf"),
            });
            if (toolRes && toolRes.status !== "unknown_tool") {
              const replyText =
                toolRes.bossReply ||
                toolRes.message ||
                toolRes.formattedCard ||
                toolRes.summary ||
                (toolRes.error ? `⚠️ ${toolRes.error}` : "");
              if (replyText) {
                await this.sendHumanLikeMessage(replyJid, replyText, rawText, messageKey);
                return { handled: true, replyText };
              }
            }
          } catch (semanticErr: any) {
            console.warn(`[WhatsAppBot] Semantic tool fallback failed for ${action}:`, semanticErr?.message || semanticErr);
          }
          return { handled: false };
        }
      }
    } catch (error: any) {
      console.error(`[WhatsAppBot] Intent execution error for ${action}:`, error);
      const errorMsg = `⚠️ ${action} execute karne me dikkat aayi: ${error?.message || error}`;
      await this.sendHumanLikeMessage(replyJid, errorMsg, rawText, messageKey);
      return { handled: true, replyText: errorMsg };
    }
  }
}

export const whatsappBotService = new WhatsAppBotService();
