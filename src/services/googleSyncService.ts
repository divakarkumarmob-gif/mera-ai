import { google } from "googleapis";
import { db } from "./firebaseAdmin";
import { googleAuthService, type GoogleConnectionStatus } from "./googleAuthService";
import { formatIstTime } from "./crossChannelNotifyService";

export type GoogleSyncDomain = "calendar" | "contacts" | "tasks" | "youtube" | "gmail_expenses" | "maps_places";

export interface DomainSyncSummary {
  ok: boolean;
  pulled: number;
  pushed: number;
  skipped?: number;
  message: string;
}

export interface FullGoogleSyncReport {
  success: boolean;
  connected: boolean;
  syncedAt: number;
  syncedAtIst: string;
  domains: Partial<Record<GoogleSyncDomain, DomainSyncSummary>>;
  message: string;
}

export interface SavedMapPlace {
  id: string;
  label: string;
  address: string;
  category: string;
  lat?: number;
  lng?: number;
  placeId?: string;
  googleMapsUrl: string;
  updatedAt: number;
}

export interface YouTubePlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
  url: string;
  thumbnailUrl?: string;
}

export interface YouTubeVideoSummary {
  videoId: string;
  title: string;
  channelTitle: string;
  url: string;
  thumbnailUrl?: string;
}

export interface YouTubeChannelSummary {
  channelId: string;
  title: string;
  url: string;
  thumbnailUrl?: string;
}

export interface YouTubeAccountLibrary {
  syncedAt: number;
  playlists: YouTubePlaylistSummary[];
  likedVideos: YouTubeVideoSummary[];
  subscriptions: YouTubeChannelSummary[];
}

export interface ParsedEmailExpense {
  amount: number;
  merchant: string;
  categoryHint?: string;
  isDebit: boolean;
}

const SYNC_META_COLLECTION = () => db.collection("google_sync_state");
const SAVED_PLACES_COLLECTION = () => db.collection("google_saved_places");
const SYNCED_EMAIL_EXPENSES_COLLECTION = () => db.collection("synced_gmail_expenses");

export class GoogleSyncService {
  private lastFullSyncAt = 0;
  private lastReport: FullGoogleSyncReport | null = null;
  private syncInFlight: Promise<FullGoogleSyncReport> | null = null;

  private youtubeLibraryCache: YouTubeAccountLibrary | null = null;
  private savedPlacesCache = new Map<string, SavedMapPlace>();
  private placesHydrated = false;
  private syncedEmailIdsCache = new Set<string>();
  private syncedEmailsHydrated = false;

  // ── Pure Gmail/UPI Receipt Parser (Wallet / GPay / Bank Sync) ────────────
  public static extractExpenseFromEmail(subject: string, from: string, bodyOrSnippet: string): ParsedEmailExpense | null {
    const combined = `${subject} ${bodyOrSnippet}`.replace(/\s+/g, " ").trim();
    const lower = combined.toLowerCase();
    const fromLower = (from || "").toLowerCase();

    // Reject OTPs, failed transactions, credits/refunds, promotional offers
    if (
      /\b(otp|one time password|verification code|failed|declined|reversed|refunded|cashback credited|credited to|received rs|deposited)\b/i.test(
        lower
      )
    ) {
      return null;
    }

    const looksTransactional =
      /\b(debited|paid|payment of|spent|txn|transaction|upi|gpay|google pay|phonepe|paytm|order confirmed|order total|invoice|receipt)\b/i.test(
        lower
      ) || /(bank|hdfc|sbi|icici|axis|kotak|upi|paytm|phonepe|google|amazon|flipkart|zomato|swiggy|uber|ola)/i.test(fromLower);

    if (!looksTransactional) return null;

    // Match INR amount patterns: ₹450, Rs. 450.00, INR 1,299
    const amountMatch = combined.match(/(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
    if (!amountMatch) return null;

    const amount = Number(amountMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 500_000) return null;

    // Extract merchant / recipient name
    let merchant = "";
    const toMatch = combined.match(/\b(?:to|at|towards|paid to|merchant)\s+([A-Za-z0-9 &._-]{2,35})/i);
    if (toMatch?.[1]) {
      merchant = toMatch[1].replace(/\b(?:on|via|using|ref|upi)\b.*$/i, "").trim();
    }
    if (!merchant) {
      const senderClean = from.replace(/<[^>]+>/g, "").replace(/["']/g, "").trim();
      merchant = senderClean || "Bank / UPI Payment";
    }

    let categoryHint: string | undefined;
    if (/(zomato|swiggy|blinkit|zepto|restaurant|cafe)/i.test(combined)) categoryHint = "Food & Dining";
    else if (/(uber|ola|rapido|irctc|metro|petrol|fuel)/i.test(combined)) categoryHint = "Travel & Fuel";
    else if (/(amazon|flipkart|myntra|meesho)/i.test(combined)) categoryHint = "Shopping & Groceries";
    else if (/(jio|airtel|vi|electricity|broadband|netflix|spotify|google play)/i.test(combined))
      categoryHint = "Bills & Utilities";

    return {
      amount: Math.round(amount * 100) / 100,
      merchant,
      categoryHint,
      isDebit: true,
    };
  }

  // ── 1. Google Calendar 2-Way Sync ────────────────────────────────────────
  public async pushCalendarEvent(event: {
    id: string;
    title: string;
    eventTimestamp: number;
    durationMinutes: number;
    locationOrLink?: string;
    notes?: string;
    googleEventId?: string;
  }): Promise<{ googleEventId?: string; htmlLink?: string } | null> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) return null;

    try {
      const calendar = google.calendar({ version: "v3", auth });
      const startMs = event.eventTimestamp || Date.now();
      const durationMs = Math.max(5, Number(event.durationMinutes) || 30) * 60_000;
      const resource = {
        summary: event.title,
        location: event.locationOrLink || undefined,
        description: event.notes
          ? `${event.notes}\n\n[Synced with FRIDAY AI • ID: ${event.id}]`
          : `[Synced with FRIDAY AI • ID: ${event.id}]`,
        start: {
          dateTime: new Date(startMs).toISOString(),
          timeZone: "Asia/Kolkata",
        },
        end: {
          dateTime: new Date(startMs + durationMs).toISOString(),
          timeZone: "Asia/Kolkata",
        },
      };

      if (event.googleEventId) {
        const res = await calendar.events.patch({
          calendarId: "primary",
          eventId: event.googleEventId,
          requestBody: resource,
        });
        return { googleEventId: res.data.id || event.googleEventId, htmlLink: res.data.htmlLink || undefined };
      }

      const res = await calendar.events.insert({
        calendarId: "primary",
        requestBody: resource,
      });
      return { googleEventId: res.data.id || undefined, htmlLink: res.data.htmlLink || undefined };
    } catch (err: any) {
      console.warn("[GoogleSync] Calendar push warning:", err?.message || err);
      return null;
    }
  }

  public async deleteCalendarEvent(googleEventId: string): Promise<boolean> {
    if (!googleEventId) return false;
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) return false;

    try {
      const calendar = google.calendar({ version: "v3", auth });
      await calendar.events.delete({ calendarId: "primary", eventId: googleEventId });
      return true;
    } catch (err: any) {
      const code = err?.code || err?.response?.status;
      if (code === 404 || code === 410) return true;
      console.warn("[GoogleSync] Calendar delete warning:", err?.message || err);
      return false;
    }
  }

  public async syncCalendar(): Promise<DomainSyncSummary> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) {
      return { ok: false, pulled: 0, pushed: 0, message: "Google account connected nahi hai." };
    }

    const { calendarEventService } = await import("./calendarEventService");
    const calendar = google.calendar({ version: "v3", auth });
    const now = Date.now();
    const timeMin = new Date(now - 60 * 60_000).toISOString();
    const timeMax = new Date(now + 30 * 24 * 60 * 60_000).toISOString();

    let pulled = 0;
    let pushed = 0;

    try {
      const listRes = await calendar.events.list({
        calendarId: "primary",
        timeMin,
        timeMax,
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 50,
      });

      const remoteEvents = (listRes.data.items || []).filter((e) => e.status !== "cancelled");
      const localRes = await calendarEventService.getUpcomingMeetings();
      const localEvents = localRes.events || [];

      for (const remote of remoteEvents) {
        if (!remote.id || !remote.summary) continue;
        const startStr = remote.start?.dateTime || remote.start?.date;
        if (!startStr) continue;
        const startMs = new Date(startStr).getTime();
        if (!Number.isFinite(startMs)) continue;
        const endStr = remote.end?.dateTime || remote.end?.date;
        const endMs = endStr ? new Date(endStr).getTime() : startMs + 30 * 60_000;
        const durationMinutes = Math.max(15, Math.round((endMs - startMs) / 60_000));

        const alreadyLocal = localEvents.find(
          (l) =>
            l.googleEventId === remote.id ||
            (l.title.toLowerCase() === remote.summary!.trim().toLowerCase() &&
              Math.abs((l.eventTimestamp || 0) - startMs) < 5 * 60_000)
        );

        if (!alreadyLocal) {
          await calendarEventService.upsertFromGoogle({
            googleEventId: remote.id,
            title: remote.summary.trim(),
            eventTimestamp: startMs,
            timeString: formatIstTime(startMs),
            durationMinutes,
            locationOrLink: remote.location || remote.hangoutLink || undefined,
            notes: remote.description || undefined,
          });
          pulled++;
        } else if (!alreadyLocal.googleEventId) {
          await calendarEventService.attachGoogleEventId(alreadyLocal.id, remote.id);
        }
      }

      // Push any local upcoming events not yet on Google Calendar
      const refreshedLocal = (await calendarEventService.getUpcomingMeetings()).events || [];
      for (const local of refreshedLocal) {
        if (!local.googleEventId && !local.isCompleted) {
          const res = await this.pushCalendarEvent(local);
          if (res?.googleEventId) {
            await calendarEventService.attachGoogleEventId(local.id, res.googleEventId);
            pushed++;
          }
        }
      }

      return {
        ok: true,
        pulled,
        pushed,
        message: `Google Calendar synced (Pulled: ${pulled}, Pushed: ${pushed}).`,
      };
    } catch (err: any) {
      console.warn("[GoogleSync] Calendar sync error:", err?.message || err);
      return { ok: false, pulled, pushed, message: `Calendar sync error: ${err?.message || "unknown"}` };
    }
  }

  // ── 2. Google Contacts (People API) 2-Way Sync ───────────────────────────
  public async pushContact(contact: {
    id: string;
    name: string;
    phone: string;
    relation?: string;
    email?: string;
    googleResourceName?: string;
  }): Promise<string | null> {
    if (!contact || contact.id === "owner_default" || contact.id === "temp") return null;
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) return null;

    try {
      const people = google.people({ version: "v1", auth });
      const formattedPhone = contact.phone
        ? contact.phone.startsWith("+")
          ? contact.phone
          : `+${contact.phone}`
        : undefined;

      const requestBody: any = {
        names: [{ givenName: contact.name }],
        phoneNumbers: formattedPhone ? [{ value: formattedPhone, type: "mobile" }] : undefined,
        emailAddresses: contact.email ? [{ value: contact.email, type: "home" }] : undefined,
        biographies: contact.relation
          ? [{ value: `Relation: ${contact.relation} (Synced with FRIDAY AI)`, contentType: "TEXT_PLAIN" }]
          : undefined,
      };

      if (contact.googleResourceName) {
        const existing = await people.people.get({
          resourceName: contact.googleResourceName,
          personFields: "metadata",
        });
        const etag = existing.data.etag;
        const updated = await people.people.updateContact({
          resourceName: contact.googleResourceName,
          updatePersonFields: "names,phoneNumbers,emailAddresses,biographies",
          requestBody: { ...requestBody, etag },
        });
        return updated.data.resourceName || contact.googleResourceName;
      }

      const created = await people.people.createContact({ requestBody });
      return created.data.resourceName || null;
    } catch (err: any) {
      console.warn("[GoogleSync] Contact push warning:", err?.message || err);
      return null;
    }
  }

  public async deleteGoogleContact(googleResourceName: string): Promise<boolean> {
    if (!googleResourceName) return false;
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) return false;

    try {
      const people = google.people({ version: "v1", auth });
      await people.people.deleteContact({ resourceName: googleResourceName });
      return true;
    } catch (err: any) {
      const code = err?.code || err?.response?.status;
      if (code === 404) return true;
      console.warn("[GoogleSync] Contact delete warning:", err?.message || err);
      return false;
    }
  }

  public async syncContacts(): Promise<DomainSyncSummary> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) {
      return { ok: false, pulled: 0, pushed: 0, message: "Google account connected nahi hai." };
    }

    const { contactsService } = await import("./contactsService");
    const people = google.people({ version: "v1", auth });
    let pulled = 0;
    let pushed = 0;

    try {
      const res = await people.people.connections.list({
        resourceName: "people/me",
        pageSize: 200,
        personFields: "names,phoneNumbers,emailAddresses,biographies",
      });

      const connections = res.data.connections || [];
      const localContacts = await contactsService.getAllContacts(true);

      for (const person of connections) {
        const resourceName = person.resourceName || undefined;
        const displayName = person.names?.[0]?.displayName?.trim();
        const rawPhone = person.phoneNumbers?.[0]?.value?.trim() || "";
        const email = person.emailAddresses?.[0]?.value?.trim();
        const bio = person.biographies?.[0]?.value || "";
        const relMatch = bio.match(/Relation:\s*([^\n(]+)/i);
        const relation = relMatch?.[1]?.trim();

        if (!displayName || !rawPhone) continue;
        const digits10 = rawPhone.replace(/\D/g, "").slice(-10);
        if (digits10.length < 7) continue;

        const existingLocal = localContacts.find(
          (c) =>
            (resourceName && c.googleResourceName === resourceName) ||
            (digits10.length === 10 && c.phone.replace(/\D/g, "").slice(-10) === digits10)
        );

        if (!existingLocal) {
          await contactsService.upsertFromGoogle({
            name: displayName,
            phone: rawPhone,
            relation,
            email,
            googleResourceName: resourceName,
          });
          pulled++;
        } else if (resourceName && !existingLocal.googleResourceName) {
          await contactsService.attachGoogleMetadata(existingLocal.id, {
            googleResourceName: resourceName,
            email: existingLocal.email || email,
          });
        }
      }

      // Push local unsynced contacts to Google Contacts
      const refreshed = await contactsService.getAllContacts();
      for (const local of refreshed) {
        if (!local.googleResourceName && local.id !== "owner_default" && local.id !== "temp" && local.phone) {
          const resourceName = await this.pushContact(local);
          if (resourceName) {
            await contactsService.attachGoogleMetadata(local.id, { googleResourceName: resourceName });
            pushed++;
          }
        }
      }

      return {
        ok: true,
        pulled,
        pushed,
        message: `Google Contacts synced (Pulled: ${pulled}, Pushed: ${pushed}).`,
      };
    } catch (err: any) {
      console.warn("[GoogleSync] Contacts sync error:", err?.message || err);
      return { ok: false, pulled, pushed, message: `Contacts sync error: ${err?.message || "unknown"}` };
    }
  }

  // ── 3. Google Tasks <-> Reminders 2-Way Sync ─────────────────────────────
  public async pushTaskReminder(reminder: {
    id: string;
    title: string;
    dueTimestamp: number;
    isCompleted: boolean;
    googleTaskId?: string;
  }): Promise<string | null> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) return null;

    try {
      const tasks = google.tasks({ version: "v1", auth });
      const requestBody: any = {
        title: reminder.title,
        notes: `[FRIDAY AI Reminder • ID: ${reminder.id}]`,
        due: reminder.dueTimestamp ? new Date(reminder.dueTimestamp).toISOString() : undefined,
        status: reminder.isCompleted ? "completed" : "needsAction",
      };

      if (reminder.googleTaskId) {
        const res = await tasks.tasks.patch({
          tasklist: "@default",
          task: reminder.googleTaskId,
          requestBody,
        });
        return res.data.id || reminder.googleTaskId;
      }

      const res = await tasks.tasks.insert({
        tasklist: "@default",
        requestBody,
      });
      return res.data.id || null;
    } catch (err: any) {
      console.warn("[GoogleSync] Google Tasks push warning:", err?.message || err);
      return null;
    }
  }

  public async syncTasks(): Promise<DomainSyncSummary> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) {
      return { ok: false, pulled: 0, pushed: 0, message: "Google account connected nahi hai." };
    }

    const { toolsEngine } = await import("./toolsEngine");
    const tasks = google.tasks({ version: "v1", auth });
    let pulled = 0;
    let pushed = 0;

    try {
      const res = await tasks.tasks.list({
        tasklist: "@default",
        showCompleted: false,
        maxResults: 50,
      });

      const remoteTasks = res.data.items || [];
      const localReminders = await toolsEngine.getReminders();

      for (const task of remoteTasks) {
        if (!task.id || !task.title) continue;
        const already = localReminders.find(
          (r) => r.googleTaskId === task.id || r.title.toLowerCase() === task.title!.trim().toLowerCase()
        );
        if (!already) {
          const dueMs = task.due ? new Date(task.due).getTime() : Date.now() + 60 * 60_000;
          await toolsEngine.upsertReminderFromGoogle({
            googleTaskId: task.id,
            title: task.title.trim(),
            dueTimestamp: Number.isFinite(dueMs) ? dueMs : Date.now() + 60 * 60_000,
          });
          pulled++;
        } else if (!already.googleTaskId) {
          await toolsEngine.attachGoogleTaskId(already.id, task.id);
        }
      }

      const refreshed = await toolsEngine.getReminders();
      for (const rem of refreshed) {
        if (!rem.isCompleted && !rem.googleTaskId) {
          const taskId = await this.pushTaskReminder(rem);
          if (taskId) {
            await toolsEngine.attachGoogleTaskId(rem.id, taskId);
            pushed++;
          }
        }
      }

      return {
        ok: true,
        pulled,
        pushed,
        message: `Google Tasks synced (Pulled: ${pulled}, Pushed: ${pushed}).`,
      };
    } catch (err: any) {
      console.warn("[GoogleSync] Tasks sync error:", err?.message || err);
      return { ok: false, pulled, pushed, message: `Tasks sync error: ${err?.message || "unknown"}` };
    }
  }

  // ── 4. YouTube Personal Library Sync ─────────────────────────────────────
  public async syncYouTubeLibrary(): Promise<{ summary: DomainSyncSummary; library: YouTubeAccountLibrary | null }> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) {
      return {
        summary: { ok: false, pulled: 0, pushed: 0, message: "Google account connected nahi hai." },
        library: null,
      };
    }

    const yt = google.youtube({ version: "v3", auth });
    const playlists: YouTubePlaylistSummary[] = [];
    const likedVideos: YouTubeVideoSummary[] = [];
    const subscriptions: YouTubeChannelSummary[] = [];

    try {
      const [plRes, likedRes, subRes] = await Promise.allSettled([
        yt.playlists.list({ part: ["snippet", "contentDetails"], mine: true, maxResults: 25 }),
        yt.playlistItems.list({ part: ["snippet"], playlistId: "LL", maxResults: 25 }),
        yt.subscriptions.list({ part: ["snippet"], mine: true, maxResults: 25 }),
      ]);

      if (plRes.status === "fulfilled") {
        for (const item of plRes.value.data.items || []) {
          if (!item.id || !item.snippet?.title) continue;
          playlists.push({
            id: item.id,
            title: item.snippet.title,
            itemCount: item.contentDetails?.itemCount || 0,
            url: `https://www.youtube.com/playlist?list=${item.id}`,
            thumbnailUrl: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || undefined,
          });
        }
      }

      if (likedRes.status === "fulfilled") {
        for (const item of likedRes.value.data.items || []) {
          const videoId = item.snippet?.resourceId?.videoId;
          if (!videoId || !item.snippet?.title) continue;
          likedVideos.push({
            videoId,
            title: item.snippet.title,
            channelTitle: item.snippet.videoOwnerChannelTitle || "YouTube",
            url: `https://www.youtube.com/watch?v=${videoId}`,
            thumbnailUrl: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url || undefined,
          });
        }
      }

      if (subRes.status === "fulfilled") {
        for (const item of subRes.value.data.items || []) {
          const channelId = item.snippet?.resourceId?.channelId;
          if (!channelId || !item.snippet?.title) continue;
          subscriptions.push({
            channelId,
            title: item.snippet.title,
            url: `https://www.youtube.com/channel/${channelId}`,
            thumbnailUrl: item.snippet.thumbnails?.default?.url || undefined,
          });
        }
      }

      const library: YouTubeAccountLibrary = {
        syncedAt: Date.now(),
        playlists,
        likedVideos,
        subscriptions,
      };
      this.youtubeLibraryCache = library;

      try {
        if (db) {
          await SYNC_META_COLLECTION().doc("youtube_library").set(library);
        }
      } catch {}

      const totalPulled = playlists.length + likedVideos.length + subscriptions.length;
      return {
        summary: {
          ok: true,
          pulled: totalPulled,
          pushed: 0,
          message: `YouTube synced (${playlists.length} playlists, ${likedVideos.length} liked videos, ${subscriptions.length} subscriptions).`,
        },
        library,
      };
    } catch (err: any) {
      console.warn("[GoogleSync] YouTube sync error:", err?.message || err);
      return {
        summary: { ok: false, pulled: 0, pushed: 0, message: `YouTube sync error: ${err?.message || "unknown"}` },
        library: this.youtubeLibraryCache,
      };
    }
  }

  public async getYouTubeLibrary(forceRefresh = false): Promise<YouTubeAccountLibrary | null> {
    if (!forceRefresh && this.youtubeLibraryCache) {
      return this.youtubeLibraryCache;
    }
    try {
      if (db && !forceRefresh) {
        const doc = await SYNC_META_COLLECTION().doc("youtube_library").get();
        if (doc.exists) {
          this.youtubeLibraryCache = doc.data() as YouTubeAccountLibrary;
          return this.youtubeLibraryCache;
        }
      }
    } catch {}
    const res = await this.syncYouTubeLibrary();
    return res.library;
  }

  // ── 5. Gmail UPI/Bank Receipt -> Expense Tracker Sync (Wallet Bridge) ────
  private async ensureSyncedEmailsHydrated(): Promise<void> {
    if (this.syncedEmailsHydrated) return;
    try {
      if (db) {
        const snap = await SYNCED_EMAIL_EXPENSES_COLLECTION().limit(500).get();
        snap.docs.forEach((d) => this.syncedEmailIdsCache.add(d.id));
      }
      this.syncedEmailsHydrated = true;
    } catch {
      this.syncedEmailsHydrated = true;
    }
  }

  public async syncGmailExpenses(): Promise<DomainSyncSummary> {
    const auth = await googleAuthService.getOAuthClient();
    if (!auth) {
      return { ok: false, pulled: 0, pushed: 0, message: "Google account connected nahi hai." };
    }

    await this.ensureSyncedEmailsHydrated();
    const { expenseTrackerService } = await import("./expenseTrackerService");
    const gmail = google.gmail({ version: "v1", auth });

    let pulled = 0;
    let skipped = 0;

    try {
      const listRes = await gmail.users.messages.list({
        userId: "me",
        q: 'newer_than:7d (debited OR "payment of" OR upi OR gpay OR paytm OR phonepe OR "order confirmed" OR zomato OR swiggy OR amazon OR flipkart)',
        maxResults: 20,
      });

      const refs = listRes.data.messages || [];
      for (const ref of refs) {
        if (!ref.id) continue;
        if (this.syncedEmailIdsCache.has(ref.id)) {
          skipped++;
          continue;
        }

        const msg = await gmail.users.messages.get({
          userId: "me",
          id: ref.id,
          format: "metadata",
          metadataHeaders: ["Subject", "From", "Date"],
        });

        const headers = msg.data.payload?.headers || [];
        const subject = headers.find((h) => h.name === "Subject")?.value || "";
        const from = headers.find((h) => h.name === "From")?.value || "";
        const snippet = msg.data.snippet || "";

        const parsed = GoogleSyncService.extractExpenseFromEmail(subject, from, snippet);
        this.syncedEmailIdsCache.add(ref.id);
        try {
          if (db) {
            await SYNCED_EMAIL_EXPENSES_COLLECTION().doc(ref.id).set({
              messageId: ref.id,
              syncedAt: Date.now(),
              matched: Boolean(parsed),
            });
          }
        } catch {}

        if (parsed) {
          await expenseTrackerService.addExpense(parsed.amount, `${parsed.merchant} (Gmail Receipt)`, parsed.categoryHint);
          pulled++;
        } else {
          skipped++;
        }
      }

      return {
        ok: true,
        pulled,
        pushed: 0,
        skipped,
        message: `Gmail Payment/UPI Receipts synced (${pulled} new expenses logged, ${skipped} skipped).`,
      };
    } catch (err: any) {
      console.warn("[GoogleSync] Gmail expense sync error:", err?.message || err);
      return { ok: false, pulled, pushed: 0, skipped, message: `Gmail expense sync error: ${err?.message || "unknown"}` };
    }
  }

  // ── 6. Google Maps Saved Places Mirror ───────────────────────────────────
  private async ensurePlacesHydrated(): Promise<void> {
    if (this.placesHydrated) return;
    try {
      if (db) {
        const snap = await SAVED_PLACES_COLLECTION().get();
        snap.docs.forEach((d) => {
          const item = d.data() as SavedMapPlace;
          if (item?.id) this.savedPlacesCache.set(item.id, item);
        });
      }
      this.placesHydrated = true;
    } catch {
      this.placesHydrated = true;
    }
  }

  public async saveMapPlace(
    label: string,
    addressOrQuery: string,
    category = "Saved"
  ): Promise<{ success: boolean; place: SavedMapPlace; message: string }> {
    await this.ensurePlacesHydrated();
    const cleanLabel = (label || "").trim();
    const cleanAddr = (addressOrQuery || "").trim();
    if (!cleanLabel || !cleanAddr) {
      throw new Error("Place ka label aur address dono zaroori hain.");
    }

    let formattedAddress = cleanAddr;
    let lat: number | undefined;
    let lng: number | undefined;
    let placeId: string | undefined;
    let googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanAddr)}`;

    try {
      const { googleMapsService } = await import("./googleMapsService");
      const geo = await googleMapsService.geocodeAddress(cleanAddr);
      if (geo.success) {
        formattedAddress = geo.formattedAddress || cleanAddr;
        lat = geo.lat;
        lng = geo.lng;
        placeId = geo.placeId;
        googleMapsUrl = geo.googleMapsUrl || googleMapsUrl;
      }
    } catch {}

    const id = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `place_${Date.now()}`;
    const place: SavedMapPlace = {
      id,
      label: cleanLabel,
      address: formattedAddress,
      category: category.trim() || "Saved",
      lat,
      lng,
      placeId,
      googleMapsUrl,
      updatedAt: Date.now(),
    };

    this.savedPlacesCache.set(id, place);
    try {
      if (db) {
        await SAVED_PLACES_COLLECTION().doc(id).set(place);
      }
    } catch (err: any) {
      console.warn("[GoogleSync] Saved place DB write warning:", err?.message || err);
    }

    return {
      success: true,
      place,
      message: `Boss, "${cleanLabel}" (${formattedAddress}) saved places me sync ho gaya hai! Maps link: ${googleMapsUrl}`,
    };
  }

  public async getSavedMapPlaces(): Promise<SavedMapPlace[]> {
    await this.ensurePlacesHydrated();
    return Array.from(this.savedPlacesCache.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public async deleteMapPlace(labelOrId: string): Promise<boolean> {
    await this.ensurePlacesHydrated();
    const target = (labelOrId || "").toLowerCase().trim();
    let matchedId: string | null = null;
    for (const [id, place] of this.savedPlacesCache.entries()) {
      if (id.toLowerCase() === target || place.label.toLowerCase() === target) {
        matchedId = id;
        break;
      }
    }
    if (!matchedId) return false;

    this.savedPlacesCache.delete(matchedId);
    try {
      if (db) await SAVED_PLACES_COLLECTION().doc(matchedId).delete();
    } catch {}
    return true;
  }

  // ── Master Full Sync Orchestrator ────────────────────────────────────────
  public async syncAll(domains?: GoogleSyncDomain[]): Promise<FullGoogleSyncReport> {
    if (this.syncInFlight) return this.syncInFlight;

    this.syncInFlight = (async () => {
      try {
        const status = await googleAuthService.getStatus();
        const now = Date.now();
        if (!status.connected) {
          const report: FullGoogleSyncReport = {
            success: false,
            connected: false,
            syncedAt: now,
            syncedAtIst: formatIstTime(now),
            domains: {},
            message: status.oauthConfigured
              ? "Google account abhi connect nahi hai. Settings me 'Connect Google Account' par click karein."
              : `Google OAuth configure nahi hai (.env me ${status.missingEnvVars.join(", ")} set karein).`,
          };
          this.lastReport = report;
          return report;
        }

        const requested = new Set<GoogleSyncDomain>(
          domains?.length ? domains : ["calendar", "contacts", "tasks", "youtube", "gmail_expenses"]
        );

        const domainReports: Partial<Record<GoogleSyncDomain, DomainSyncSummary>> = {};
        const jobs: Array<Promise<void>> = [];

        if (requested.has("calendar")) {
          jobs.push(
            this.syncCalendar().then((r) => {
              domainReports.calendar = r;
            })
          );
        }
        if (requested.has("contacts")) {
          jobs.push(
            this.syncContacts().then((r) => {
              domainReports.contacts = r;
            })
          );
        }
        if (requested.has("tasks")) {
          jobs.push(
            this.syncTasks().then((r) => {
              domainReports.tasks = r;
            })
          );
        }
        if (requested.has("youtube")) {
          jobs.push(
            this.syncYouTubeLibrary().then((r) => {
              domainReports.youtube = r.summary;
            })
          );
        }
        if (requested.has("gmail_expenses")) {
          jobs.push(
            this.syncGmailExpenses().then((r) => {
              domainReports.gmail_expenses = r;
            })
          );
        }
        if (requested.has("maps_places")) {
          jobs.push(
            this.getSavedMapPlaces().then((places) => {
              domainReports.maps_places = {
                ok: true,
                pulled: places.length,
                pushed: 0,
                message: `${places.length} saved places synced.`,
              };
            })
          );
        }

        await Promise.allSettled(jobs);

        this.lastFullSyncAt = now;
        const okCount = Object.values(domainReports).filter((d) => d?.ok).length;
        const totalCount = Object.keys(domainReports).length;

        const summaryLines = Object.entries(domainReports)
          .map(([k, v]) => `${k}: ${v?.message}`)
          .join(" | ");

        const report: FullGoogleSyncReport = {
          success: okCount > 0,
          connected: true,
          syncedAt: now,
          syncedAtIst: formatIstTime(now),
          domains: domainReports,
          message: `Google Ecosystem Sync complete (${okCount}/${totalCount} modules ok). ${summaryLines}`,
        };

        this.lastReport = report;
        try {
          if (db) {
            await SYNC_META_COLLECTION().doc("last_report").set({
              syncedAt: report.syncedAt,
              syncedAtIst: report.syncedAtIst,
              domains: report.domains,
            });
          }
        } catch {}

        return report;
      } finally {
        this.syncInFlight = null;
      }
    })();

    return this.syncInFlight;
  }

  public async syncIfDue(minIntervalMs = 15 * 60_000): Promise<FullGoogleSyncReport | null> {
    if (Date.now() - this.lastFullSyncAt < minIntervalMs) return null;
    const status = await googleAuthService.getStatus();
    if (!status.connected) return null;
    return this.syncAll();
  }

  public async getFullStatus(): Promise<{
    auth: GoogleConnectionStatus;
    lastSyncAt: number;
    lastReport: FullGoogleSyncReport | null;
    savedPlacesCount: number;
    youtubeSynced: boolean;
    limitations: {
      wallet: string;
      maps: string;
    };
  }> {
    const auth = await googleAuthService.getStatus();
    await this.ensurePlacesHydrated();
    return {
      auth,
      lastSyncAt: this.lastFullSyncAt,
      lastReport: this.lastReport,
      savedPlacesCount: this.savedPlacesCache.size,
      youtubeSynced: Boolean(this.youtubeLibraryCache),
      limitations: {
        wallet:
          "Google Wallet personal UPI/card API provide nahi karta; iski jagah Gmail ke bank/UPI/order receipts auto-sync hote hain.",
        maps:
          "Google Maps personal Timeline API public nahi hai; saved places & APK GPS live location sync active hain.",
      },
    };
  }
}

export const googleSyncService = new GoogleSyncService();
