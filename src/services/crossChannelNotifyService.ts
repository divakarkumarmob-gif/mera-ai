import { accurateTimeService } from "./accurateTimeService";

export const IST_OFFSET_MS = 330 * 60 * 1000;

export function formatIstTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatIstDateTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

/**
 * Parses Hindi/Hinglish/English natural time expressions anchored strictly to IST (UTC+5:30),
 * regardless of the host server's OS timezone (e.g. UTC on Render vs IST on Windows).
 */
export function parseIstNaturalTime(
  timeString: string,
  options: { durationMinutes?: number; defaultFallbackMinutes?: number; now?: number } = {}
): number {
  const now = options.now ?? accurateTimeService.now().getTime();
  const durationMinutes = options.durationMinutes ?? 0;
  const fallbackMs = (options.defaultFallbackMinutes ?? 60) * 60 * 1000;

  if (durationMinutes > 0) {
    return now + durationMinutes * 60 * 1000;
  }

  const ts = (timeString || "").toLowerCase().trim();
  if (!ts || ts === "soon" || ts === "abhi") {
    return now + fallbackMs;
  }

  // Relative "in X min / hr" or "X minute baad / ghante baad"
  const relMatch =
    ts.match(/\b(?:in\s+)?(\d+)\s*(minute|min|mins|minat|m\b|ghanta|ghante|hour|hours|hr|hrs|h\b)/i);
  if (relMatch) {
    const qty = parseInt(relMatch[1], 10);
    if (!Number.isNaN(qty) && qty > 0) {
      const unit = relMatch[2].toLowerCase();
      if (/hour|hr|ghant|^h$/.test(unit)) return now + qty * 60 * 60 * 1000;
      return now + qty * 60 * 1000;
    }
  }

  // Build IST calendar fields using UTC methods on shifted epoch so host TZ never skews hours
  const istShifted = new Date(now + IST_OFFSET_MS);
  const isTomorrow = /\b(kal|tomorrow|agle din|next day|kal subah|kal raat|kal dopahar|kal shaam)\b/.test(ts);
  const isDayAfter = /\b(parso|parso\s+subah|day after)\b/.test(ts);

  if (isTomorrow) istShifted.setUTCDate(istShifted.getUTCDate() + 1);
  else if (isDayAfter) istShifted.setUTCDate(istShifted.getUTCDate() + 2);

  const isMorning = /\b(subah|morning|sawere|saver)\b/.test(ts);
  const isAfternoon = /\b(dopahar|afternoon|duphar)\b/.test(ts);
  const isEvening = /\b(shaam|evening)\b/.test(ts);
  const isNight = /\b(raat|night|ratra)\b/.test(ts);

  const timeMatch =
    ts.match(/\b(\d{1,2}):(\d{2})\s*(am|pm|bje|baj|baje)?\b/i) ||
    ts.match(/\b(\d{1,2})\s*(am|pm|bje|baj|baje)\b/i) ||
    null;

  if (timeMatch) {
    let hour = parseInt(timeMatch[1], 10);
    const hasMinuteDigits = Boolean(timeMatch[2] && /^\d+$/.test(timeMatch[2]));
    const min = hasMinuteDigits ? parseInt(timeMatch[2], 10) : 0;
    const suffix = (hasMinuteDigits ? timeMatch[3] : timeMatch[2]) || "";
    const ampm = suffix.toLowerCase();

    if (/pm/.test(ampm) && hour < 12) hour += 12;
    else if (/am/.test(ampm) && hour === 12) hour = 0;
    else if (!ampm || /bje|baj/.test(ampm)) {
      if (isNight && hour < 12 && hour >= 6) hour += 12;
      else if (isEvening && hour < 12 && hour >= 5) hour += 12;
      else if (isAfternoon && hour < 12) hour += 12;
      else if (isMorning && hour === 12) hour = 0;
      else if (!isMorning && hour >= 1 && hour <= 5) hour += 12;
    }

    istShifted.setUTCHours(hour, min, 0, 0);
    let targetEpoch = istShifted.getTime() - IST_OFFSET_MS;

    if (!isTomorrow && !isDayAfter && targetEpoch <= now) {
      targetEpoch += 24 * 60 * 60 * 1000;
    }
    return targetEpoch;
  }

  return now + fallbackMs;
}

export interface CrossChannelDeliveryReport {
  whatsapp: { sent: boolean; detail?: string };
  telegram: { sent: boolean; detail?: string };
}

let waServicePromise: Promise<typeof import("./whatsappService")> | null = null;
let tgServicePromise: Promise<typeof import("./telegramBotService")> | null = null;

function loadWhatsAppService() {
  if (!waServicePromise) {
    waServicePromise = import("./whatsappService");
  }
  return waServicePromise;
}

function loadTelegramService() {
  if (!tgServicePromise) {
    tgServicePromise = import("./telegramBotService");
  }
  return tgServicePromise;
}

/**
 * Delivers an important alert/confirmation/alarm to Boss across BOTH WhatsApp and Telegram.
 * Uses memoized dynamic imports to avoid circular module dependencies and never throws.
 */
export async function notifyBossOnWhatsAppAndTelegram(
  message: string,
  options: { skipWhatsApp?: boolean; skipTelegram?: boolean } = {}
): Promise<CrossChannelDeliveryReport> {
  const report: CrossChannelDeliveryReport = {
    whatsapp: { sent: false },
    telegram: { sent: false },
  };
  const cleanMsg = (message || "").trim();
  if (!cleanMsg) return report;

  const tasks: Promise<void>[] = [];

  if (!options.skipWhatsApp) {
    tasks.push(
      (async () => {
        try {
          const ownerPhone = (
            process.env.OWNER_WHATSAPP_NUMBER ||
            process.env.BOSS_WHATSAPP_NUMBER ||
            process.env.OWNER_PHONE ||
            ""
          )
            .replace(/\D/g, "")
            .trim();
          if (!ownerPhone) {
            report.whatsapp.detail = "OWNER_WHATSAPP_NUMBER not set";
            return;
          }
          const { sendWhatsAppUnified } = await loadWhatsAppService();
          const res = await sendWhatsAppUnified(ownerPhone, cleanMsg);
          report.whatsapp.sent = Boolean(res?.success);
          report.whatsapp.detail = res?.via || res?.message;
        } catch (err: any) {
          report.whatsapp.detail = err?.message || String(err);
        }
      })()
    );
  }

  if (!options.skipTelegram) {
    tasks.push(
      (async () => {
        try {
          const { telegramBotService } = await loadTelegramService();
          const chatId = await telegramBotService.getOwnerOrLatestChatId();
          if (!chatId) {
            report.telegram.detail = "Telegram owner chatId not resolved";
            return;
          }
          const res = await telegramBotService.sendMessage(chatId, cleanMsg);
          report.telegram.sent = Boolean(res?.success);
          report.telegram.detail = res?.error || (res?.success ? "telegram" : "failed");
        } catch (err: any) {
          report.telegram.detail = err?.message || String(err);
        }
      })()
    );
  }

  await Promise.allSettled(tasks);
  return report;
}
