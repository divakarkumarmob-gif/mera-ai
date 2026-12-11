import { toolsEngine, ReminderItem } from "./toolsEngine";
import { notifyBossOnWhatsAppAndTelegram } from "./crossChannelNotifyService";

// ---------------------------------------------------------------------------
// Reminder scheduler — the missing piece from Bug #8.
//
// toolsEngine.addReminder() only ever wrote a document to Firestore; nothing
// ever checked whether a reminder's due time had passed, so reminders never
// actually fired. This service polls Firestore every 30s for due-but-not-
// completed reminders and delivers them:
//   1. Via WhatsApp to DK's own number (OWNER_WHATSAPP_NUMBER env var), if
//      the WhatsApp bot is connected.
//   2. Via a WebSocket push to any currently-connected live-voice clients,
//      so the app UI can show/speak the reminder if it's open.
// Either way, the reminder is marked completed so it doesn't fire twice.
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 30 * 1000;

type NotifyClientsFn = (reminder: ReminderItem) => void;

class ReminderScheduler {
  private intervalHandle: NodeJS.Timeout | null = null;
  private notifyClients: NotifyClientsFn | null = null;
  private isChecking = false;

  /** Called once from server.ts, passing a function to push a reminder to any connected live clients. */
  public start(notifyClients: NotifyClientsFn) {
    this.notifyClients = notifyClients;
    if (this.intervalHandle) return; // already started
    this.intervalHandle = setInterval(() => this.checkDueReminders(), POLL_INTERVAL_MS);
    // Also do an immediate check on startup, in case reminders became due
    // while the server was down/restarting.
    this.checkDueReminders();
    console.log(`[ReminderScheduler] Started — polling every ${POLL_INTERVAL_MS / 1000}s.`);
  }

  public stop() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  private async checkDueReminders() {
    if (this.isChecking) return; // avoid overlapping polls if one run is slow
    this.isChecking = true;
    try {
      const due = await toolsEngine.getDueReminders();
      for (const reminder of due) {
        await this.fireReminder(reminder);
      }
    } catch (e) {
      console.error("[ReminderScheduler] Error checking due reminders:", e);
    } finally {
      this.isChecking = false;
    }
  }

  private async fireReminder(reminder: ReminderItem) {
    console.log(`[ReminderScheduler] Firing reminder: "${reminder.title}"`);

    // 1. Push to any connected live-voice clients so the open app can show/speak it.
    try {
      this.notifyClients?.(reminder);
    } catch (e) {
      console.error("[ReminderScheduler] Failed to notify connected clients:", e);
    }

    // 2. Deliver simultaneously via WhatsApp + Telegram with dynamic owner lookup and plain-text fallback
    const message = `⏰ *Alarm / Reminder:* ${reminder.title}${reminder.timeString ? ` _(${reminder.timeString})_` : ""}`;
    const delivery = await notifyBossOnWhatsAppAndTelegram(message);
    if (delivery.whatsapp.sent) {
      console.log(`[ReminderScheduler] Reminder delivered via ${delivery.whatsapp.detail || "WhatsApp"}`);
    } else {
      console.warn(`[ReminderScheduler] WhatsApp delivery skipped/failed: ${delivery.whatsapp.detail}`);
    }
    if (delivery.telegram.sent) {
      console.log("[ReminderScheduler] Reminder also delivered via Telegram.");
    } else {
      console.warn(`[ReminderScheduler] Telegram delivery skipped/failed: ${delivery.telegram.detail}`);
    }


    // Mark completed either way, so it never fires twice. If both delivery
    // paths failed (app closed + WhatsApp not connected), the reminder is
    // still visible in the /api/reminders list with its original due time.
    await toolsEngine.markReminderCompleted(reminder.id);
  }
}

export const reminderScheduler = new ReminderScheduler();
