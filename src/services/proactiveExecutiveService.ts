/**
 * proactiveExecutiveService.ts
 *
 * Industrial Proactive Autonomous Executive Engine:
 * 1. ⚡ Unanswered Messages Sentinel (Detects important unreplied messages & drafts replies)
 * 2. 📅 Commitment & Event Auto-Detector (Extracts promises, times & dates from casual chat)
 * 3. ☀️ Chief-of-Staff Morning Briefing Generator (Aggregates daily schedule, top unread, and tasks)
 */

import { geminiKeyPoolService } from "./geminiKeyPoolService";
import { db } from "./firebaseAdmin";
import { contactsService } from "./contactsService";
import { accurateTimeService } from "./accurateTimeService";

export interface UnrepliedMessageAlert {
  senderName: string;
  senderPhone?: string;
  chatId?: number | string;
  channel: "whatsapp" | "telegram";
  messageText: string;
  elapsedHours: number;
  timeStr: string;
  suggestedDraftReply: string;
}

export interface DetectedCommitment {
  id: string;
  title: string;
  detectedDateTimeStr: string;
  timestampTarget?: number;
  confidence: number;
  extractedFromText: string;
  sender: string;
}

class ProactiveExecutiveService {
  /**
   * Helper to identify if a phone, JID, name, or chatId belongs to Boss DK or Friday Bot.
   * This guarantees Boss's own 1-on-1 chat with Friday is NEVER treated as an unanswered contact!
   */
  public isBossOrSelfChat(
    phoneOrJid: string = "",
    name: string = "",
    chatId?: string | number
  ): boolean {
    // 1. Check Telegram Chat ID
    const bossTgChatIds = [
      process.env.TELEGRAM_OWNER_CHAT_ID,
      process.env.TELEGRAM_BOSS_CHAT_ID,
      process.env.BOSS_TELEGRAM_CHAT_ID,
      process.env.TELEGRAM_OWNER_ID,
      process.env.TELEGRAM_CHAT_ID,
    ]
      .filter(Boolean)
      .map((id) => String(id).trim());

    if (chatId && bossTgChatIds.includes(String(chatId).trim())) {
      return true;
    }

    // 2. Check Boss & Dedicated Bot Phone Numbers (by full string and last 10 digits)
    const bossNumbers = [
      process.env.BOSS_WHATSAPP_PHONE,
      process.env.WHATSAPP_OWNER_NUMBER,
      process.env.WHATSAPP_BOSS_PHONE,
      process.env.OWNER_WHATSAPP_NUMBER,
      process.env.BOSS_WHATSAPP_NUMBER,
      process.env.OWNER_PHONE,
      process.env.BOSS_PHONE,
      process.env.EMERGENCY_CONTACT_PHONE,
      process.env.WHATSAPP_BOT_PHONE,
      process.env.DEDICATED_WHATSAPP_PHONE,
      "919315570187",
      "9315570187",
    ]
      .filter(Boolean)
      .map((p) => String(p).replace(/\D/g, ""))
      .filter((p) => p.length >= 10);

    const cleanDigits = (phoneOrJid || "").replace(/\D/g, "");
    const last10 = cleanDigits.slice(-10);

    if (last10.length === 10) {
      for (const bn of bossNumbers) {
        if (cleanDigits === bn || bn.endsWith(last10) || last10 === bn.slice(-10)) {
          return true;
        }
      }
    }

    // 3. Check Special Sender Identifiers
    const norm = (phoneOrJid || "").toLowerCase().trim();
    if (norm === "me" || norm === "bot" || norm === "self" || norm.includes("broadcast") || norm.includes("status@")) {
      return true;
    }

    // 4. Check Names / Display Names
    const lowerName = (name || "").toLowerCase().trim();
    if (
      lowerName === "boss" ||
      lowerName === "dk" ||
      lowerName.includes("boss dk") ||
      lowerName.includes("divakar") ||
      lowerName.includes("friday")
    ) {
      return true;
    }

    return false;
  }

  /**
   * Scans recent WhatsApp and Telegram message logs for high-priority messages from EXTERNAL contacts that Boss hasn't replied to.
   * Strictly filters out Boss's own chats with Friday, and checks whether Boss or Friday has already replied to each contact.
   */
  public async checkPendingUnansweredMessages(thresholdHours = 3): Promise<{
    count: number;
    alerts: UnrepliedMessageAlert[];
    formattedSummary: string;
  }> {
    const alerts: UnrepliedMessageAlert[] = [];
    const now = Date.now();
    const cutoffTs = now - thresholdHours * 60 * 60 * 1000;
    const maxLookback = now - 48 * 60 * 60 * 1000;

    try {
      // 1. Scan WhatsApp Inbox (fetch recent 120 messages)
      const waSnap = await db.collection("whatsapp_inbox")
        .orderBy("timestamp", "desc")
        .limit(120)
        .get();

      if (!waSnap.empty) {
        // Group messages by external contact conversation
        const contactChats = new Map<string, any[]>();

        for (const doc of waSnap.docs) {
          const data = doc.data();
          if (data.isGroup) continue;

          const replyJid = String(data.replyJid || "");
          const senderPhone = String(data.senderPhone || "");
          const senderName = String(data.senderName || "");

          // Strictly ignore Boss's own 1-on-1 chat with Friday!
          if (this.isBossOrSelfChat(replyJid, senderName) || this.isBossOrSelfChat(senderPhone, senderName)) {
            continue;
          }

          // Use the external contact's normalized JID/phone as the conversation key
          const chatKey = replyJid.endsWith("@s.whatsapp.net") ? replyJid : senderPhone.replace(/\D/g, "");
          if (!chatKey) continue;

          if (!contactChats.has(chatKey)) {
            contactChats.set(chatKey, []);
          }
          contactChats.get(chatKey)!.push(data);
        }

        // For each external contact's chat, inspect the latest message state
        for (const [chatKey, msgs] of contactChats.entries()) {
          // Sort messages by timestamp descending (newest first)
          msgs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          const latestMsg = msgs[0];
          if (!latestMsg) continue;

          const isLatestFromBossOrBot =
            latestMsg.senderPhone === "me" ||
            latestMsg.senderPhone === "bot" ||
            !!latestMsg.botReply ||
            this.isBossOrSelfChat(latestMsg.senderPhone, latestMsg.senderName);

          // If the latest message in this chat was sent by Boss or Friday, Boss already replied!
          if (isLatestFromBossOrBot) {
            continue;
          }

          // The latest message is an incoming message from the contact
          const msgTs = typeof latestMsg.timestamp === "number" ? latestMsg.timestamp : 0;
          if (msgTs < maxLookback || msgTs > cutoffTs) {
            // Either older than 48h or fresher than thresholdHours (e.g. 3h)
            continue;
          }

          const text = String(latestMsg.text || "").trim();
          if (text.length <= 3) continue;

          const sName = String(latestMsg.senderName || latestMsg.senderDisplayName || chatKey);
          const elapsed = Math.round((now - msgTs) / (1000 * 60 * 60));
          const draft = await this.generateQuickSuggestedDraft(sName, text);

          alerts.push({
            senderName: sName,
            senderPhone: latestMsg.senderPhone || chatKey.replace(/\D/g, ""),
            channel: "whatsapp",
            messageText: text,
            elapsedHours: elapsed,
            timeStr: latestMsg.dateStr || `${elapsed}h ago`,
            suggestedDraftReply: draft,
          });
        }
      }

      // 2. Scan Telegram Logs (fetch recent 80 messages)
      const tgSnap = await db.collection("telegramMessageLogs")
        .orderBy("createdAt", "desc")
        .limit(80)
        .get();

      if (!tgSnap.empty) {
        const tgChats = new Map<string, any[]>();

        for (const doc of tgSnap.docs) {
          const data = doc.data();
          if (data.isGroup || data.chatType === "group" || data.chatType === "supergroup") continue;

          const chatId = data.chatId ? String(data.chatId) : "";
          const sName = String(data.senderName || data.username || "");

          // Strictly ignore Boss's own chat with the Telegram Bot!
          if (this.isBossOrSelfChat("", sName, chatId)) {
            continue;
          }

          if (!chatId) continue;
          if (!tgChats.has(chatId)) {
            tgChats.set(chatId, []);
          }
          tgChats.get(chatId)!.push(data);
        }

        for (const [chatId, msgs] of tgChats.entries()) {
          msgs.sort((a, b) => (b.createdAt || b.timestamp || 0) - (a.createdAt || a.timestamp || 0));
          const latestMsg = msgs[0];
          if (!latestMsg) continue;

          const isLatestReplied =
            !!latestMsg.botReply ||
            latestMsg.isOutgoing ||
            this.isBossOrSelfChat("", latestMsg.senderName, chatId);

          if (isLatestReplied) {
            continue;
          }

          const msgTs = typeof (latestMsg.createdAt || latestMsg.timestamp) === "number"
            ? (latestMsg.createdAt || latestMsg.timestamp)
            : 0;
          if (msgTs < maxLookback || msgTs > cutoffTs) {
            continue;
          }

          const text = String(latestMsg.text || "").trim();
          if (text.length <= 3) continue;

          const sName = String(latestMsg.senderName || latestMsg.username || `Telegram User ${chatId}`);
          const elapsed = Math.round((now - msgTs) / (1000 * 60 * 60));
          const draft = await this.generateQuickSuggestedDraft(sName, text);

          alerts.push({
            senderName: sName,
            chatId,
            channel: "telegram",
            messageText: text,
            elapsedHours: elapsed,
            timeStr: latestMsg.timeStr || `${elapsed}h ago`,
            suggestedDraftReply: draft,
          });
        }
      }
    } catch (e) {
      console.warn("[ProactiveExecutive] Unanswered message scan warning:", e);
    }

    if (alerts.length === 0) {
      return {
        count: 0,
        alerts: [],
        formattedSummary: "✅ *Sab Up-to-Date Hai:* Pichle 48 ghante me koi high-priority unanswered message pending nahi hai!",
      };
    }

    const divider = "━━━━━━━━━━━━━━━━━━━━━━━━━━━━";
    let summary = `📬 *Unanswered Messages Sentinel*\n${divider}\n*${alerts.length} Pending Repl${alerts.length === 1 ? "y" : "ies"} — Action Required!*\n${divider}\n\n`;

    alerts.slice(0, 5).forEach((a, i) => {
      const channelBadge = a.channel === "whatsapp" ? "💬 WhatsApp" : "✈️ Telegram";
      const timeLabel = a.elapsedHours >= 24
        ? `${Math.round(a.elapsedHours / 24)} din pehle`
        : `${a.elapsedHours}h pehle`;

      summary += `*${i + 1}.* 👤 *${a.senderName}*\n`;
      summary += `   📡 ${channelBadge}   🕐 ${timeLabel}\n`;
      summary += `   💬 _"${a.messageText.slice(0, 120).replace(/\n/g, " ")}"_\n`;
      summary += `   ──────────────────────────\n`;
      summary += `   💡 *Suggested Reply:*\n`;
      summary += `   _"${a.suggestedDraftReply}"_\n`;
      summary += `\n`;
    });

    summary += `${divider}\n`;
    summary += `_💡 Tip: Bol sakte hain — *"[Naam] ko suggested reply bhej do"*_`;

    return {
      count: alerts.length,
      alerts,
      formattedSummary: summary.trim(),
    };
  }

  private async generateQuickSuggestedDraft(senderName: string, messageText: string): Promise<string> {
    if (geminiKeyPoolService.hasAvailableKey()) {
      try {
        const { client } = geminiKeyPoolService.getOptimalClient({ priority: "background" });
        const res = await client.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: `You are Friday AI, executive assistant to Boss DK.
Draft a polite, natural, concise 1-sentence WhatsApp reply on Boss's behalf to ${senderName} who sent:
"${messageText}"
Respond with ONLY the suggested 1-sentence reply in natural Hinglish or English.`,
        });
        const reply = res.text?.trim();
        if (reply) return reply.replace(/^["']|["']$/g, "");
      } catch {}
    }

    const isQuestion = messageText.includes("?") || /kahan|kab|kaise|kyun|batao|aana|milte/i.test(messageText);
    if (isQuestion) {
      return `Haanji ${senderName}! Main abhi dekh kar confirm karta hoon thodi der me.`;
    }
    return `Noted ${senderName}! Thanks, main jaldi hi connect karta hoon.`;
  }

  /**
   * Scans text for commitments, promises, and future events.
   */
  public async detectCommitmentsAndEvents(messageText: string, senderName = "Boss"): Promise<DetectedCommitment | null> {
    const clean = (messageText || "").trim();
    if (clean.length < 8) return null;

    const timeKeywords = /(?:aaj|kal|parso|sunday|monday|tuesday|wednesday|thursday|friday|saturday|sham|subah|raat|baje|pm|am|\d{1,2}:\d{2})/i;
    const actionKeywords = /(?:milte|jaana|jana|call|meeting|exam|assignment|party|train|flight|doctor|gym|payment)/i;

    if (!timeKeywords.test(clean) || !actionKeywords.test(clean)) {
      return null;
    }

    if (!geminiKeyPoolService.hasAvailableKey()) return null;

    try {
      const { client } = geminiKeyPoolService.getOptimalClient({ priority: "background" });
      const prompt = `Analyze this message and detect if there is an explicit promise, commitment, or scheduled event:
Message: "${clean}"

If an event is present, return JSON:
{
  "hasEvent": true,
  "title": "Short title, e.g. Meeting with Rahul",
  "detectedDateTimeStr": "Date and time extracted, e.g. Tomorrow 5:00 PM",
  "confidence": 0.95
}
Otherwise return {"hasEvent": false}`;

      const res = await client.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: prompt,
        config: { responseMimeType: "application/json" },
      });

      if (res.text) {
        const parsed = JSON.parse(res.text);
        if (parsed.hasEvent && parsed.title) {
          return {
            id: "commit_" + Date.now(),
            title: parsed.title,
            detectedDateTimeStr: parsed.detectedDateTimeStr || "Soon",
            confidence: parsed.confidence || 0.9,
            extractedFromText: clean,
            sender: senderName,
          };
        }
      }
    } catch {}

    return null;
  }

  /**
   * Generates a dynamic AI Chief-of-Staff Morning Briefing synthesized with Gemini.
   */
  public async generateChiefOfStaffMorningBriefing(nowMs: number = accurateTimeService.now().getTime()): Promise<string> {
    const todayStr = new Date(nowMs).toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });

    const canIncludeUnanswered =
      nowMs - this.lastUnansweredAlertTs >= ProactiveExecutiveService.UNANSWERED_ALERT_COOLDOWN_MS;
    const pendingCheck = canIncludeUnanswered
      ? await this.checkPendingUnansweredMessages(3)
      : { count: 0, alerts: [], formattedSummary: "" };
    if (canIncludeUnanswered && pendingCheck.count > 0) {
      this.lastUnansweredAlertTs = nowMs;
      this.lastUnansweredCheckTs = nowMs;
    }
    const { unifiedMemoryService } = await import("./unifiedMemoryService");
    const facts = await unifiedMemoryService.listAllFacts();
    const topFacts = facts.slice(0, 5).map((f) => `- [${f.category}] ${f.fact}`).join("\n");

    let dynamicBody = `👑 *Boss Divakar Kumar (DK), Good Morning!*\nAapka personal AI intelligence suite 100% active aur synced hai.`;

    if (geminiKeyPoolService.hasAvailableKey()) {
      try {
        const { client } = geminiKeyPoolService.getOptimalClient({ priority: "background" });
        const prompt = `You are Friday, Boss DK's (Divakar Kumar) personal Chief of Staff AI companion.
Generate an empowering, sharp, energetic morning executive briefing for today (${todayStr}).
Context:
- Boss's Key Memories & Goals:
${topFacts || "Focus on personal growth and high leverage tech projects."}
- Pending Unreplied Messages: ${pendingCheck.count} pending messages.

Format with crisp emoji bullet points, action items, and a powerful punchy daily motivation line for Boss.`;

        const res = await client.models.generateContent({
          model: "gemini-3.5-flash",
          contents: prompt,
        });
        if (res.text) dynamicBody = res.text.trim();
      } catch (err: any) {
        console.warn("[ProactiveExecutive] Morning briefing AI synthesis warning:", err?.message || err);
      }
    }

    return `☀️ *FRIDAY CHIEF-OF-STAFF MORNING BRIEFING* ⚡\n📅 *${todayStr}*\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n${dynamicBody}\n\n${pendingCheck.count > 0 ? `${pendingCheck.formattedSummary}\n\n` : ""}`;
  }

  // ── 4. 24/7 AUTOMATED BACKGROUND CRON DAEMON (RENDER READY) ───────────────
  private static readonly UNANSWERED_ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
  private static readonly UNANSWERED_SCAN_INTERVAL_MS = 60 * 60 * 1000;
  private cronIntervalTimer: any = null;
  private lastBriefingDateStr: string = "";
  private lastNightlyCleanupDateStr: string = "";
  private lastUnansweredAlertTs: number = 0;
  private lastUnansweredCheckTs: number = 0;
  private isStateHydrated: boolean = false;
  private stateHydratePromise: Promise<void> | null = null;

  private async ensureStateHydrated(): Promise<void> {
    if (this.isStateHydrated) return;
    if (this.stateHydratePromise) return this.stateHydratePromise;

    this.stateHydratePromise = (async () => {
      try {
        const snap = await db.collection("systemState").doc("proactiveExecutive").get();
        if (snap.exists) {
          const d = snap.data() || {};
          if (typeof d.lastBriefingDateStr === "string") this.lastBriefingDateStr = d.lastBriefingDateStr;
          if (typeof d.lastNightlyCleanupDateStr === "string") this.lastNightlyCleanupDateStr = d.lastNightlyCleanupDateStr;
          if (typeof d.lastUnansweredAlertTs === "number") this.lastUnansweredAlertTs = d.lastUnansweredAlertTs;
        }
        this.isStateHydrated = true;
      } catch {
        this.isStateHydrated = true;
      } finally {
        this.stateHydratePromise = null;
      }
    })();

    return this.stateHydratePromise;
  }

  private async persistDaemonState(): Promise<void> {
    try {
      await db.collection("systemState").doc("proactiveExecutive").set(
        {
          lastBriefingDateStr: this.lastBriefingDateStr,
          lastNightlyCleanupDateStr: this.lastNightlyCleanupDateStr,
          lastUnansweredAlertTs: this.lastUnansweredAlertTs,
          updatedAt: accurateTimeService.now().getTime(),
        },
        { merge: true }
      );
    } catch {}
  }

  public resetDaemonStateForTest(): void {
    this.lastBriefingDateStr = "";
    this.lastNightlyCleanupDateStr = "";
    this.lastUnansweredAlertTs = 0;
    this.lastUnansweredCheckTs = 0;
    this.isStateHydrated = false;
    this.stateHydratePromise = null;
  }

  public startBackgroundExecutiveCronDaemon(): void {
    if (this.cronIntervalTimer) return;

    console.log("[ProactiveExecutive] ⏰ Initializing 24/7 Automated Executive Cron Daemon...");

    // Tick every 60 seconds
    this.cronIntervalTimer = setInterval(async () => {
      try {
        await this.cronTick();
      } catch (err: any) {
        console.warn("[ProactiveExecutive] Cron tick warning:", err?.message || err);
      }
    }, 60 * 1000);

    // Initial warm-up tick after 15 seconds
    setTimeout(() => {
      this.cronTick().catch(() => {});
    }, 15000);
  }

  public async cronTick(now: Date = accurateTimeService.now()): Promise<void> {
    await this.ensureStateHydrated();
    // Use IST timezone (Asia/Kolkata)
    const istTimeStr = now.toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour12: false });
    const istDateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
    const hour = parseInt(istTimeStr.split(":")[0], 10);
    const minute = parseInt(istTimeStr.split(":")[1], 10);
    let stateChanged = false;

    // 1. Morning Briefing Push: 8:00 AM to 8:20 AM IST (persisted so restarts never duplicate)
    if (hour === 8 && minute <= 20 && this.lastBriefingDateStr !== istDateStr) {
      this.lastBriefingDateStr = istDateStr;
      stateChanged = true;
      console.log(`[ProactiveExecutive] ☀️ Triggering automated morning briefing for ${istDateStr}...`);
      const briefingText = await this.generateChiefOfStaffMorningBriefing(now.getTime());

      // Broadcast to WhatsApp and Telegram
      await this.broadcastToBoss(briefingText);
    }

    // 1b. Nightly Memory Consolidation & Duplicate Auto-Cleanup: 03:05 AM to 03:20 AM IST
    if (hour === 3 && minute >= 5 && minute <= 20 && this.lastNightlyCleanupDateStr !== istDateStr) {
      this.lastNightlyCleanupDateStr = istDateStr;
      stateChanged = true;
      try {
        const { unifiedMemoryService } = await import("./unifiedMemoryService");
        await unifiedMemoryService.runNightlyConsolidation();
      } catch (err: any) {
        console.warn("[ProactiveExecutive] Nightly memory cleanup warning:", err?.message || err);
      }
    }

    // 2. Daily Unanswered Messages Sentinel (At most once every 24 hours, between 9 AM and 10 PM IST)
    const nowTs = now.getTime();
    if (
      hour >= 9 &&
      hour <= 22 &&
      nowTs - this.lastUnansweredAlertTs >= ProactiveExecutiveService.UNANSWERED_ALERT_COOLDOWN_MS &&
      nowTs - this.lastUnansweredCheckTs >= ProactiveExecutiveService.UNANSWERED_SCAN_INTERVAL_MS
    ) {
      this.lastUnansweredCheckTs = nowTs;
      const res = await this.checkPendingUnansweredMessages(3);
      if (res.count > 0) {
        this.lastUnansweredAlertTs = nowTs;
        stateChanged = true;
        console.log(`[ProactiveExecutive] 📬 Unanswered messages detected (${res.count} pending). Sending 24h sentinel alert...`);
        await this.broadcastToBoss(`⚠️ *Unanswered Messages Reminder:*\n\n${res.formattedSummary}`);
      }
    }

    if (stateChanged) {
      await this.persistDaemonState();
    }
  }

  private async broadcastToBoss(text: string): Promise<void> {
    try {
      // 1. Send via Telegram Memory Bot / Telegram Bot
      const { telegramMemoryBotService } = await import("./telegramMemoryBotService");
      const { telegramBotService } = await import("./telegramBotService");
      const bossTgChatId =
        process.env.TELEGRAM_OWNER_CHAT_ID ||
        process.env.TELEGRAM_BOSS_CHAT_ID ||
        process.env.BOSS_TELEGRAM_CHAT_ID ||
        process.env.TELEGRAM_OWNER_ID ||
        process.env.TELEGRAM_CHAT_ID;

      if (bossTgChatId) {
        if (telegramMemoryBotService.isBotActive()) {
          await telegramMemoryBotService.safeSendMessage(bossTgChatId, text, { parse_mode: "Markdown" });
        } else {
          await telegramBotService.sendMessage(bossTgChatId, text);
        }
      }

      // 2. Send via WhatsApp to Boss
      const { whatsappBotService } = await import("./whatsappBotService");
      const bossWaPhone =
        process.env.BOSS_WHATSAPP_PHONE ||
        process.env.OWNER_WHATSAPP_NUMBER ||
        process.env.WHATSAPP_OWNER_NUMBER ||
        process.env.WHATSAPP_BOSS_PHONE ||
        "me";
      if (bossWaPhone && bossWaPhone !== "me") {
        await whatsappBotService.sendMessage(bossWaPhone, text);
      }
    } catch (err: any) {
      console.warn("[ProactiveExecutive] Broadcast warning:", err?.message || err);
    }
  }
}

export const proactiveExecutiveService = new ProactiveExecutiveService();

