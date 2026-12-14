import { db } from "./firebaseAdmin";
import { toolsEngine } from "./toolsEngine";
import { formatIstTime, notifyBossOnWhatsAppAndTelegram, parseIstNaturalTime } from "./crossChannelNotifyService";
import { accurateTimeService } from "./accurateTimeService";

export interface CalendarEventItem {
  id: string;
  title: string;
  timeString: string;
  eventTimestamp: number;
  durationMinutes: number;
  locationOrLink?: string;
  notes?: string;
  isCompleted: boolean;
  createdAt: string;
  googleEventId?: string;
  googleHtmlLink?: string;
}

const calendarCollection = () => db.collection("calendar_events");

class CalendarEventService {
  // In-memory cache & hydration state so repeated prompt builds never burn Firestore reads
  private inMemoryEvents: Map<string, CalendarEventItem> = new Map();
  private isEventsHydrated = false;
  private lastEventsHydrateAttemptAt = 0;
  private eventsHydratePromise: Promise<void> | null = null;

  /**
   * Intelligently parses conversational or structured time strings into a valid future IST timestamp.
   */
  private parseTimeStringToTimestamp(timeStr: string, now = accurateTimeService.now().getTime()): number {
    return parseIstNaturalTime(timeStr, { defaultFallbackMinutes: 120, now });
  }

  private async ensureEventsHydrated(): Promise<void> {
    if (this.isEventsHydrated) return;
    if (this.eventsHydratePromise) return this.eventsHydratePromise;
    if (Date.now() - this.lastEventsHydrateAttemptAt < 60_000) return;

    this.lastEventsHydrateAttemptAt = Date.now();
    this.eventsHydratePromise = (async () => {
      try {
        const snap = await calendarCollection()
          .where("isCompleted", "==", false)
          .get();
        snap.docs.forEach((d) => {
          const item = d.data() as CalendarEventItem;
          this.inMemoryEvents.set(item.id || d.id, { ...item, id: item.id || d.id });
        });
        this.isEventsHydrated = true;
      } catch (err: any) {
        console.warn("[CalendarEvent] Firestore fetch error, using in-memory store:", err?.message || err);
      } finally {
        this.eventsHydratePromise = null;
      }
    })();

    return this.eventsHydratePromise;
  }

  /**
   * Schedules a meeting or calendar event with automatic proactive reminder + cross-channel sync.
   */
  public async scheduleMeeting(
    title: string,
    timeString: string,
    durationMinutes = 30,
    locationOrLink?: string,
    sourceChannel?: "live_voice" | "whatsapp" | "telegram"
  ): Promise<{ success: boolean; event: CalendarEventItem; message: string }> {
    const syncedDate = await accurateTimeService.ensureSyncedNow();
    const now = syncedDate.getTime();
    const id = "evt_" + Math.random().toString(36).substring(2, 9);
    const cleanTitle = (title || "Meeting").trim();
    const rawTime = (timeString || "Soon").trim();

    // Intelligently parse event timestamp in IST
    const eventTimestamp = this.parseTimeStringToTimestamp(rawTime, now);
    const cleanTime = rawTime.toLowerCase() === "soon" ? formatIstTime(eventTimestamp) : rawTime;
    const diffMinutes = Math.max(1, Math.round((eventTimestamp - now) / 60000));

    const event: CalendarEventItem = {
      id,
      title: cleanTitle,
      timeString: cleanTime,
      eventTimestamp,
      durationMinutes,
      locationOrLink: locationOrLink?.trim(),
      isCompleted: false,
      createdAt: new Date(now).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
    };

    // Cache locally
    this.inMemoryEvents.set(id, event);

    // Save to Firestore with graceful offline handling
    try {
      await calendarCollection().doc(id).set(event);
    } catch (e: any) {
      console.warn("[CalendarEvent] Firestore save warning (using memory cache):", e?.message || e);
    }

    // Proactively register reminder with reminder engine (10 mins before meeting)
    try {
      const reminderOffsetMinutes = Math.max(1, diffMinutes - 10);
      await toolsEngine.addReminder(
        `Meeting Alert: "${cleanTitle}" at ${cleanTime}`,
        cleanTime,
        reminderOffsetMinutes
      );
    } catch (remErr) {
      console.warn("[CalendarEvent] Could not schedule auto-reminder:", remErr);
    }

    // Cross-channel broadcast so Live, WA, and TG all know immediately
    if (sourceChannel) {
      const sourceLabel =
        sourceChannel === "live_voice" ? "Live Voice" : sourceChannel === "whatsapp" ? "WhatsApp" : "Telegram";
      const notifyMsg = `📅 *Meeting Scheduled (${sourceLabel}):*\n📌 *${cleanTitle}*\n🕒 *Time:* ${cleanTime} (${durationMinutes} mins)${event.locationOrLink ? `\n📍 *Where:* ${event.locationOrLink}` : ""}`;
      notifyBossOnWhatsAppAndTelegram(notifyMsg, {
        skipWhatsApp: sourceChannel === "whatsapp",
        skipTelegram: sourceChannel === "telegram",
      }).catch((notifyErr: any) => {
        console.warn("[CalendarEvent] Cross-channel notify warning:", notifyErr?.message || notifyErr);
      });

      import("./unifiedMemoryService")
        .then(({ unifiedMemoryService }) =>
          unifiedMemoryService.recordCrossChannelTurn(
            sourceChannel,
            "Friday",
            `Scheduled meeting "${cleanTitle}" for ${cleanTime} (${durationMinutes} mins)`
          )
        )
        .catch(() => {});
    }

    // Background 2-way push to Google Calendar (if connected)
    import("./googleSyncService")
      .then(async ({ googleSyncService }) => {
        const gRes = await googleSyncService.pushCalendarEvent(event);
        if (gRes?.googleEventId) {
          await this.attachGoogleEventId(id, gRes.googleEventId, gRes.htmlLink);
        }
      })
      .catch(() => {});

    const message = `Boss, meeting schedule ho gayi: "${cleanTitle}" [Time: ${cleanTime}, Duration: ${durationMinutes} mins]! Main meeting se pehle aapko alert de dungi.`;

    return {
      success: true,
      event,
      message,
    };
  }

  /**
   * Returns all upcoming non-completed meetings sorted by timestamp (RAM cached).
   */
  public async getUpcomingMeetings(): Promise<{ success: boolean; events: CalendarEventItem[]; message: string }> {
    await this.ensureEventsHydrated();
    const events = Array.from(this.inMemoryEvents.values())
      .filter((e) => !e.isCompleted)
      .sort((a, b) => (a.eventTimestamp || 0) - (b.eventTimestamp || 0));

    if (events.length === 0) {
      return {
        success: true,
        events: [],
        message: "Boss, filhal koi upcoming meeting schedule nahi hai.",
      };
    }

    const message = `Boss, aapki ${events.length} upcoming meetings hain: ${events
      .map((e) => `"${e.title}" (${e.timeString})`)
      .join(", ")}.`;

    return {
      success: true,
      events,
      message,
    };
  }

  /**
   * Cancels a meeting by ID or partial title match.
   */
  public async cancelMeeting(idOrTitle: string): Promise<{ success: boolean; message: string }> {
    const target = idOrTitle.toLowerCase().trim();
    let foundId: string | null = null;

    // Check in memory cache
    let deletedGoogleEventId: string | undefined;
    for (const [id, e] of this.inMemoryEvents.entries()) {
      if (id.toLowerCase() === target || e.title.toLowerCase().includes(target)) {
        foundId = id;
        deletedGoogleEventId = e.googleEventId;
        e.isCompleted = true;
        break;
      }
    }

    try {
      if (foundId) {
        await calendarCollection().doc(foundId).delete();
      } else {
        const snap = await calendarCollection().get();
        for (const doc of snap.docs) {
          const data = doc.data() as CalendarEventItem;
          if (doc.id.toLowerCase() === target || data.title?.toLowerCase().includes(target)) {
            deletedGoogleEventId = data.googleEventId;
            await doc.ref.delete();
            foundId = doc.id;
            break;
          }
        }
      }
    } catch (e: any) {
      console.warn("[CalendarEvent] Firestore delete error:", e?.message || e);
    }

    if (foundId) {
      this.inMemoryEvents.delete(foundId);
      if (deletedGoogleEventId) {
        import("./googleSyncService")
          .then(({ googleSyncService }) => googleSyncService.deleteCalendarEvent(deletedGoogleEventId!))
          .catch(() => {});
      }
      return { success: true, message: `Meeting successfully cancel kar di gayi hai.` };
    }

    return { success: false, message: `Meeting "${idOrTitle}" nahi mili.` };
  }

  public async attachGoogleEventId(id: string, googleEventId: string, googleHtmlLink?: string): Promise<void> {
    const existing = this.inMemoryEvents.get(id);
    if (existing) {
      existing.googleEventId = googleEventId;
      if (googleHtmlLink) existing.googleHtmlLink = googleHtmlLink;
      this.inMemoryEvents.set(id, existing);
    }
    try {
      await calendarCollection().doc(id).set(
        { googleEventId, ...(googleHtmlLink ? { googleHtmlLink } : {}) },
        { merge: true }
      );
    } catch {}
  }

  public async upsertFromGoogle(input: {
    googleEventId: string;
    title: string;
    eventTimestamp: number;
    timeString: string;
    durationMinutes: number;
    locationOrLink?: string;
    notes?: string;
  }): Promise<CalendarEventItem> {
    await this.ensureEventsHydrated();
    for (const [id, existing] of this.inMemoryEvents.entries()) {
      if (existing.googleEventId === input.googleEventId) {
        const updated: CalendarEventItem = {
          ...existing,
          title: input.title,
          eventTimestamp: input.eventTimestamp,
          timeString: input.timeString,
          durationMinutes: input.durationMinutes,
          locationOrLink: input.locationOrLink ?? existing.locationOrLink,
          notes: input.notes ?? existing.notes,
        };
        this.inMemoryEvents.set(id, updated);
        try {
          await calendarCollection().doc(id).set(updated, { merge: true });
        } catch {}
        return updated;
      }
    }

    const id = `gcal_${input.googleEventId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || Math.random().toString(36).substring(2, 9)}`;
    const item: CalendarEventItem = {
      id,
      title: input.title,
      timeString: input.timeString,
      eventTimestamp: input.eventTimestamp,
      durationMinutes: input.durationMinutes,
      locationOrLink: input.locationOrLink,
      notes: input.notes,
      isCompleted: false,
      createdAt: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      googleEventId: input.googleEventId,
    };
    this.inMemoryEvents.set(id, item);
    try {
      await calendarCollection().doc(id).set(item);
    } catch {}
    return item;
  }

  /**
   * Marks a meeting as completed.
   */
  public async markMeetingCompleted(idOrTitle: string): Promise<boolean> {
    const target = idOrTitle.toLowerCase().trim();
    for (const [id, e] of this.inMemoryEvents.entries()) {
      if (id.toLowerCase() === target || e.title.toLowerCase().includes(target)) {
        e.isCompleted = true;
        try {
          await calendarCollection().doc(id).set({ isCompleted: true }, { merge: true });
        } catch {}
        return true;
      }
    }
    return false;
  }
}

export const calendarEventService = new CalendarEventService();
