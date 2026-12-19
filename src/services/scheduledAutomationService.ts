/**
 * Scheduled Automation Service for Friday AI
 * 
 * Handles automated cron routines and timed outbound contact messages:
 * 1. Recurring Morning & Daily Updates:
 *    - "subah 6 bje weather update bhejna" (Daily at 06:00 AM IST)
 *    - "6:10 me top 10 news bhejna" (Daily at 06:10 AM IST)
 *    - Custom days: "har monday ko", "weekdays par", "weekends par"
 * 2. Timed Outbound WhatsApp Contact Dispatch:
 *    - "5 bje ram ko msg karna, chlo ghumne" (Sends WhatsApp message to Ram at 5:00 PM / 17:00 IST)
 */

import { db } from "./firebaseAdmin";
import { weatherService } from "./weatherService";
import { newsService } from "./newsService";
import { contactsService } from "./contactsService";
import { sendWhatsAppUnified } from "./whatsappService";
import { accurateTimeService } from "./accurateTimeService";

export interface ScheduledTask {
  id: string;
  type: "recurring_cron" | "one_time_message";
  title: string;
  targetHour: number; // 0 - 23 (IST)
  targetMinute: number; // 0 - 59
  timeString: string; // e.g. "06:00 AM", "06:10 AM", "05:00 PM"
  frequency: "daily" | "weekdays" | "weekends" | "once" | string; // e.g. "monday", "tuesday,thursday"
  actionType: "weather_update" | "news_briefing" | "morning_5am_brief" | "ai_workflow" | "whatsapp_contact_message" | "custom_prompt";
  targetContactName?: string;
  targetPhone?: string;
  messageBody?: string;
  city?: string;
  lastRunDate?: string; // YYYY-MM-DD
  status: "active" | "completed" | "cancelled";
  createdAt: number;
  updatedAt: number;
}

const automationsCol = () => db.collection("scheduledAutomations");

class ScheduledAutomationService {
  private inMemoryTasks: Map<string, ScheduledTask> = new Map();
  private intervalHandle: NodeJS.Timeout | null = null;
  private isChecking = false;
  private isInitialized = false;
  private initPromise: Promise<void>;

  constructor() {
    this.initPromise = this.init();
  }

  public async ensureInitialized(): Promise<void> {
    if (this.isInitialized) return;
    await this.initPromise;
  }

  private async init(): Promise<void> {
    try {
      const snap = await automationsCol().where("status", "==", "active").get();
      if (!snap.empty) {
        for (const doc of snap.docs) {
          const task = { id: doc.id, ...(doc.data() as any) } as ScheduledTask;
          this.inMemoryTasks.set(task.id, task);
        }
      }
      this.isInitialized = true;
      console.log(`[ScheduledAutomationService] Loaded ${this.inMemoryTasks.size} active automations from Firestore.`);
    } catch (e: any) {
      console.warn("[ScheduledAutomationService] Firestore init warning:", e?.message || e);
      this.isInitialized = true;
    }
  }

  /**
   * Starts the background scheduler loop (checks every 30s).
   */
  public start(): void {
    if (this.intervalHandle) return;
    this.ensureDefaultMorning5AmBrief().catch((e) =>
      console.warn("[ScheduledAutomationService] 5 AM brief auto-seed warning:", e?.message || e)
    );
    this.intervalHandle = setInterval(() => this.checkDueAutomations(), 30 * 1000);
    this.checkDueAutomations();
    console.log("[ScheduledAutomationService] Background runner active (polling every 30s).");
  }

  /**
   * Ensures the default daily 05:00 AM IST Morning Brief exists unless explicitly cancelled by Boss.
   */
  public async ensureDefaultMorning5AmBrief(): Promise<ScheduledTask | null> {
    await this.ensureInitialized();
    const existingActive = Array.from(this.inMemoryTasks.values()).find(
      (t) => t.status === "active" && t.actionType === "morning_5am_brief"
    );
    if (existingActive) return existingActive;

    const defaultId = "default_morning_5am_brief";
    try {
      const docSnap = await automationsCol().doc(defaultId).get();
      if (docSnap.exists) {
        const data = docSnap.data() as ScheduledTask;
        if (data?.status === "cancelled") {
          return null;
        }
        if (data?.status === "active") {
          this.inMemoryTasks.set(defaultId, { ...data, id: defaultId });
          return this.inMemoryTasks.get(defaultId)!;
        }
      }
    } catch {
      // Proceed to create in-memory / DB if doc lookup unavailable
    }

    const nowMs = Date.now();
    const task: ScheduledTask = {
      id: defaultId,
      type: "recurring_cron",
      title: "5:00 AM Daily Morning Brief (Time, Date, Weather, News, Education, Festivals, Motivation)",
      targetHour: 5,
      targetMinute: 0,
      timeString: "5:00 AM",
      frequency: "daily",
      actionType: "morning_5am_brief",
      status: "active",
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    this.inMemoryTasks.set(defaultId, task);
    await automationsCol().doc(defaultId).set(task).catch(() => {});
    console.log("[ScheduledAutomationService] ☀️ Auto-scheduled daily 05:00 AM IST Morning Brief.");
    return task;
  }

  public stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /**
   * Helper: Parses natural time string to IST hour & minute.
   * Examples: "6:00 AM", "6:10 am", "6 baje", "subah 6 bje", "shaam 6 bje", "5 bje", "17:00", "5:00 PM", "raat 9 baje"
   */
  public parseTimeString(timeStr: string): { hour: number; minute: number; formatted: string } | null {
    const raw = (timeStr || "").toLowerCase().trim();
    if (!raw) return null;

    let isPM =
      raw.includes("pm") ||
      raw.includes("shaam") ||
      raw.includes("sham") ||
      raw.includes("evening") ||
      raw.includes("raat") ||
      raw.includes("night") ||
      raw.includes("dopahar") ||
      raw.includes("afternoon");
    const isAM =
      raw.includes("am") ||
      raw.includes("subah") ||
      raw.includes("pratah") ||
      raw.includes("morning") ||
      raw.includes("bhor");

    // Match HH:MM (e.g., "6:00", "18:00", "06:10")
    const colonMatch = raw.match(/(\d{1,2})[:.](\d{2})/);
    if (colonMatch) {
      let h = parseInt(colonMatch[1], 10);
      const m = parseInt(colonMatch[2], 10);
      if (isPM && h < 12) h += 12;
      if (isAM && h === 12) h = 0;
      const formatted = `${h % 12 === 0 ? 12 : h % 12}:${m < 10 ? "0" + m : m} ${h >= 12 ? "PM" : "AM"}`;
      return { hour: h, minute: m, formatted };
    }

    // Match single hour (e.g., "6 baje", "6 bje", "shaam 6", "6pm", "6 am", "18 baje")
    const singleHourMatch = raw.match(/(\d{1,2})\s*(?:baje|bje|am|pm|o'clock|hr|hrs)?/);
    if (singleHourMatch) {
      let h = parseInt(singleHourMatch[1], 10);
      // If 24-hour format provided (e.g. 18, 19, 20)
      if (h >= 13 && h <= 23) {
        const formatted = `${h % 12 === 0 ? 12 : h % 12}:00 PM`;
        return { hour: h, minute: 0, formatted };
      }
      // Heuristic: if no AM/PM specified, numbers 1-7 in context of "shaam", "ghumne", or "msg" usually mean PM
      if (!isAM && !isPM) {
        if (h >= 1 && h <= 7 && (raw.includes("ghumne") || raw.includes("shaam") || raw.includes("milte") || raw.includes("kaha ho"))) {
          isPM = true;
        } else if (h >= 1 && h <= 5 && !raw.includes("subah")) {
          isPM = true;
        }
      }
      if (isPM && h < 12) h += 12;
      if (isAM && h === 12) h = 0;
      const formatted = `${h % 12 === 0 ? 12 : h % 12}:00 ${h >= 12 ? "PM" : "AM"}`;
      return { hour: h, minute: 0, formatted };
    }

    return null;
  }

  /**
   * Creates a recurring automated cron task for Boss (e.g. 6 AM weather, 6:10 AM top news, 6 PM 'kahan ho boss').
   */
  public async createCronTask(opts: {
    title: string;
    timeString: string;
    frequency?: string; // "daily", "weekdays", "weekends", "monday", etc.
    actionType: "weather_update" | "news_briefing" | "morning_5am_brief" | "ai_workflow" | "custom_prompt";
    city?: string;
    messageBody?: string;
  }): Promise<{ success: boolean; message: string; task?: ScheduledTask }> {
    const parsedTime = this.parseTimeString(opts.timeString);
    if (!parsedTime) {
      return { success: false, message: `Time format samajh nahi aaya: "${opts.timeString}". Kripya '6:00 PM', 'shaam 6 bje' ya '6:10 AM' specify karein.` };
    }

    // Replace any existing active task at the exact same hour & minute if it was a one-time reminder or custom prompt
    for (const [existingId, existingTask] of this.inMemoryTasks.entries()) {
      if (
        existingTask.status === "active" &&
        existingTask.targetHour === parsedTime.hour &&
        existingTask.targetMinute === parsedTime.minute &&
        (opts.frequency === "once" || existingTask.frequency === "once" || existingTask.actionType === "custom_prompt")
      ) {
        existingTask.status = "cancelled";
        await automationsCol().doc(existingId).update({ status: "cancelled", updatedAt: Date.now() }).catch(() => {});
        this.inMemoryTasks.delete(existingId);
        console.log(`[ScheduledAutomationService] Auto-resolved schedule conflict at ${parsedTime.formatted} ("${existingTask.title}" replaced by "${opts.title}")`);
      }
    }

      const syncedNow = (await accurateTimeService.ensureSyncedNow()).getTime();
      const id = `cron_${syncedNow}_${Math.random().toString(36).substring(2, 6)}`;
      const task: ScheduledTask = {
        id,
        type: "recurring_cron",
        title: opts.title || `${parsedTime.formatted} ${opts.actionType.replace("_", " ")}`,
        targetHour: parsedTime.hour,
        targetMinute: parsedTime.minute,
        timeString: parsedTime.formatted,
        frequency: (opts.frequency || "daily").toLowerCase(),
        actionType: opts.actionType,
        city: opts.city || "Patna",
        messageBody: opts.messageBody,
        status: "active",
        createdAt: syncedNow,
        updatedAt: syncedNow,
      };

    try {
      await automationsCol().doc(id).set(task);
      this.inMemoryTasks.set(id, task);
      return {
        success: true,
        message: `✅ Scheduled! Har ${task.frequency === "daily" ? "roz" : task.frequency} *${task.timeString} IST* par Friday aapko automatically *${task.title}* WhatsApp par send kar degi! ⚡`,
        task,
      };
    } catch (e: any) {
      return { success: false, message: `Failed to save scheduled task: ${e?.message || e}` };
    }
  }

  /**
   * Schedules a one-off or recurring WhatsApp message to be sent to a contact (e.g. "5 bje ram ko msg karna, chlo ghumne").
   */
  public async scheduleContactMessage(opts: {
    contactNameOrPhone: string;
    messageBody: string;
    timeString: string;
    frequency?: string;
  }): Promise<{ success: boolean; message: string; task?: ScheduledTask }> {
    const parsedTime = this.parseTimeString(opts.timeString);
    if (!parsedTime) {
      return { success: false, message: `Time format samajh nahi aaya: "${opts.timeString}". Kripya '5:00 PM' ya '17:00' specify karein.` };
    }

    // Resolve contact name or phone
    const contact = await contactsService.findContact(opts.contactNameOrPhone);
    const resolvedName = contact ? contact.name : opts.contactNameOrPhone;
    const resolvedPhone = contact ? contact.phone : String(opts.contactNameOrPhone).replace(/\D/g, "");

    if (!resolvedPhone) {
      return {
        success: false,
        message: `Contact "${opts.contactNameOrPhone}" ka phone number nahi mila. Kripya pehle save karein ya phone number bolein.`,
      };
    }

    const syncedNow = (await accurateTimeService.ensureSyncedNow()).getTime();
    const id = `msg_${syncedNow}_${Math.random().toString(36).substring(2, 6)}`;
    const task: ScheduledTask = {
      id,
      type: opts.frequency && opts.frequency !== "once" ? "recurring_cron" : "one_time_message",
      title: `Message to ${resolvedName} at ${parsedTime.formatted}`,
      targetHour: parsedTime.hour,
      targetMinute: parsedTime.minute,
      timeString: parsedTime.formatted,
      frequency: (opts.frequency || "once").toLowerCase(),
      actionType: "whatsapp_contact_message",
      targetContactName: resolvedName,
      targetPhone: resolvedPhone,
      messageBody: opts.messageBody,
      status: "active",
      createdAt: syncedNow,
      updatedAt: syncedNow,
    };

    try {
      await automationsCol().doc(id).set(task);
      this.inMemoryTasks.set(id, task);
      return {
        success: true,
        message: `✅ Scheduled! Friday *${task.timeString} IST* par *${resolvedName}* (+${resolvedPhone}) ko message bhej degi:\n\n💬 _"${opts.messageBody}"_`,
        task,
      };
    } catch (e: any) {
      return { success: false, message: `Failed to schedule contact message: ${e?.message || e}` };
    }
  }

  /**
   * Lists all active scheduled tasks and contact messages.
   */
  public async listAutomations(): Promise<ScheduledTask[]> {
    await this.ensureInitialized();
    return Array.from(this.inMemoryTasks.values()).filter((t) => t.status === "active");
  }

  /**
   * Cancels/deletes a scheduled automation by ID or query.
   */
  public async cancelAutomation(idOrQuery: string): Promise<{ success: boolean; message: string }> {
    await this.ensureInitialized();
    const q = idOrQuery.toLowerCase().trim();
    for (const [id, task] of this.inMemoryTasks.entries()) {
      if (id === q || task.title.toLowerCase().includes(q) || task.targetContactName?.toLowerCase().includes(q)) {
        task.status = "cancelled";
        task.updatedAt = Date.now();
        await automationsCol().doc(id).update({ status: "cancelled", updatedAt: Date.now() }).catch(() => {});
        this.inMemoryTasks.delete(id);
        return { success: true, message: `Scheduled automation "${task.title}" successfully cancel kar di gayi.` };
      }
    }
    return { success: false, message: `Koi matching scheduled task nahi mila: "${idOrQuery}".` };
  }

  /**
   * Background Checker: Evaluates active tasks every 30s against current IST clock,
   * including a 30-minute catch-up window in case the server restarted/redeployed at the target minute.
   */
  public async checkDueAutomations(overrideNow?: Date): Promise<void> {
    if (this.isChecking) return;
    this.isChecking = true;

    try {
      await this.ensureInitialized();
      const now = overrideNow ?? (await accurateTimeService.ensureSyncedNow());
      const istString = now.toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour12: false });
      const istDate = new Date(istString);
      const currentHour = istDate.getHours();
      const currentMinute = istDate.getMinutes();
      const nowMinutes = currentHour * 60 + currentMinute;
      const todayDateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // "YYYY-MM-DD"
      const dayName = now.toLocaleDateString("en-US", { timeZone: "Asia/Kolkata", weekday: "long" }).toLowerCase();

      for (const task of Array.from(this.inMemoryTasks.values())) {
        if (task.status !== "active") continue;
        if (task.lastRunDate === todayDateStr) continue;
        if (!this.matchesFrequency(task.frequency, dayName)) continue;

        const targetMinutes = task.targetHour * 60 + task.targetMinute;
        const minutesSinceTarget = nowMinutes - targetMinutes;
        const isExactMinute = minutesSinceTarget === 0;
        const isWithinCatchupWindow = minutesSinceTarget > 0 && minutesSinceTarget <= 30;

        if (!isExactMinute && !isWithinCatchupWindow) continue;

        // Prevent newly created tasks (created AFTER today's target minute) from falsely catching up today
        const hh = String(task.targetHour).padStart(2, "0");
        const mm = String(task.targetMinute).padStart(2, "0");
        const scheduledTodayEpoch = Date.parse(`${todayDateStr}T${hh}:${mm}:00+05:30`);
        if (isWithinCatchupWindow && Number.isFinite(scheduledTodayEpoch) && task.createdAt > scheduledTodayEpoch + 60_000) {
          continue;
        }

        // Guard in-memory immediately before async dispatch so overlapping runs cannot double-fire
        task.lastRunDate = todayDateStr;
        console.log(
          `[ScheduledAutomationService] Executing automation${isWithinCatchupWindow ? " (redeploy catch-up)" : ""}: "${task.title}" (Type: ${task.actionType})`
        );
        await this.executeTask(task, todayDateStr);
      }
    } catch (err) {
      console.error("[ScheduledAutomationService] Error during poll execution:", err);
    } finally {
      this.isChecking = false;
    }
  }

  private matchesFrequency(freq: string, currentDay: string): boolean {
    const f = (freq || "daily").toLowerCase();
    if (f === "daily" || f === "once" || f === "everyday") return true;
    if (f === "weekdays" && !["saturday", "sunday"].includes(currentDay)) return true;
    if (f === "weekends" && ["saturday", "sunday"].includes(currentDay)) return true;
    if (f.includes(currentDay) || currentDay.startsWith(f.slice(0, 3))) return true;
    return false;
  }

  /**
   * Executes the exact scheduled action.
   */
  private async executeTask(task: ScheduledTask, todayDateStr: string): Promise<void> {
    const ownerPhone = process.env.OWNER_WHATSAPP_NUMBER || process.env.BOT_OWNER_NUMBER;

    try {
      if (task.actionType === "weather_update") {
        const city = task.city || "Patna";
        const weatherRes = await weatherService.getCurrentWeather(city);
        const header = `🌤️ *Daily Weather Update (${city})* — _${task.timeString}_`;
        const weatherText = `${header}\n\n${weatherRes.message || "Weather update fetched successfully."}\n\n_Have a great time, Boss!_ ⚡`;

        if (ownerPhone) {
          await sendWhatsAppUnified(ownerPhone, weatherText);
        }
      } else if (task.actionType === "news_briefing") {
        const { publicAppNewsService } = await import("./publicAppNewsService");
        const prefs = await publicAppNewsService.getPreferences();
        const hasSavedLocs = prefs.defaultLocations.length > 0;
        const newsRes = hasSavedLocs
          ? await newsService.getLatestNews("local and national dono", undefined, "in", "en", 10, "hybrid", {
              channel: "scheduler",
              skipAutoSave: true,
            })
          : await newsService.getLatestNews("India top news breaking", undefined, "in", "en", 10, "auto", {
              channel: "scheduler",
              skipAutoSave: true,
            });
        const articles = (newsRes.articles || []).slice(0, 10);
        const locLabel = hasSavedLocs ? ` (${prefs.defaultLocations.join(", ")})` : "";
        let newsText = `📰 *Top 10 News Headlines${locLabel}* — _${task.timeString}_\n\n`;
        if (articles.length > 0) {
          articles.forEach((a: any, idx: number) => {
            const stamp = a.sourceStamp || a.source || "Google News";
            newsText += `*${idx + 1}.* ${a.title || a.headline}\n`;
            newsText += `   ${a.location ? `📍 ${a.location} | ` : ""}🏷️ _Source: ${stamp}_\n`;
          });
        } else {
          newsText += newsRes.message || "Daily news briefing.";
        }
        newsText += `\n_Friday AI Intelligence Brief_ ⚡`;

        if (ownerPhone) {
          await sendWhatsAppUnified(ownerPhone, newsText);
        }
      } else if (task.actionType === "morning_5am_brief") {
        const { morningBriefService } = await import("./morningBriefService");
        const { notifyBossOnWhatsAppAndTelegram } = await import("./crossChannelNotifyService");
        const brief = await morningBriefService.generateMorningBrief({
          city: task.city && task.city !== "Patna" ? task.city : undefined,
        });
        await notifyBossOnWhatsAppAndTelegram(brief.message);
      } else if (task.actionType === "ai_workflow") {
        const { dynamicWorkflowService } = await import("./dynamicWorkflowService");
        const { notifyBossOnWhatsAppAndTelegram } = await import("./crossChannelNotifyService");
        const res = await dynamicWorkflowService.runInstruction(task.messageBody || task.title);
        if (res.output) {
          await notifyBossOnWhatsAppAndTelegram(res.output);
        }
      } else if (task.actionType === "custom_prompt") {
        // Dynamic custom message, check-in greeting (e.g. "Kahan ho boss?", custom weather combo, etc.)
        let dispatchText = task.messageBody || "Boss, aapka daily scheduled check-in time ho gaya hai! Kahan ho Boss? 😊⚡";
        
        // If message asks for weather as well, augment with weather
        const bodyLower = (task.messageBody || "").toLowerCase();
        if (bodyLower.includes("weather") || bodyLower.includes("mausam")) {
          try {
            const city = task.city || "Patna";
            const weatherRes = await weatherService.getCurrentWeather(city);
            dispatchText = `🌤️ *Daily Weather & Check-In (${city})* — _${task.timeString}_\n\n${weatherRes.message || ""}\n\n💬 _"${task.messageBody}"_\n\n_Kahan ho Boss? Sab theek chal raha hai na?_ ✨`;
          } catch {}
        } else {
          const header = `⏰ *Scheduled Check-In / Reminder* — _${task.timeString}_`;
          dispatchText = `${header}\n\n💬 ${task.messageBody}\n\n_Friday AI Always by your side, Boss!_ ⚡`;
        }

        if (ownerPhone) {
          await sendWhatsAppUnified(ownerPhone, dispatchText);
        }
      } else if (task.actionType === "whatsapp_contact_message") {
        if (task.targetPhone && task.messageBody) {
          const { whatsappBotService } = await import("./whatsappBotService");
          await whatsappBotService.sendMessage(task.targetPhone, task.messageBody);

          // Confirm execution to Boss
          if (ownerPhone) {
            const confirmText = `✅ *[Scheduled Message Delivered]*\nBoss, aapka schedule kiya gaya message *${task.targetContactName || task.targetPhone}* (+${task.targetPhone}) ko deliver kar diya gaya:\n\n💬 _"${task.messageBody}"_`;
            await sendWhatsAppUnified(ownerPhone, confirmText);
          }
        }
      }

      // Mark run
      task.lastRunDate = todayDateStr;
      if (task.type === "one_time_message" || task.frequency === "once") {
        task.status = "completed";
        this.inMemoryTasks.delete(task.id);
      }

      await automationsCol().doc(task.id).update({
        lastRunDate: todayDateStr,
        status: task.status,
        updatedAt: Date.now(),
      });
    } catch (execErr) {
      console.error(`[ScheduledAutomationService] Failed to execute task ${task.id}:`, execErr);
    }
  }
}

export const scheduledAutomationService = new ScheduledAutomationService();
