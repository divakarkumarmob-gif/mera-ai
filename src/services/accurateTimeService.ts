/**
 * AccurateTimeService
 *
 * Keeps Friday's clock synchronized with true internet UTC time (compensating for
 * wrong local PC/server system clocks) and formats date, day, and time accurately
 * for Asia/Kolkata (IST) or any requested city/IANA timezone.
 */

export interface AccurateDateTimeInfo {
  success: boolean;
  currentTime: string;      // e.g. "07:30:15 pm"
  currentTimeShort: string; // e.g. "07:30 pm"
  currentDate: string;      // e.g. "Sunday, 12 April 2026"
  dayOfWeek: string;        // e.g. "Sunday"
  isoDate: string;          // e.g. "2026-04-12"
  year: number;             // e.g. 2026
  timezone: string;         // IANA timezone e.g. "Asia/Kolkata"
  resolvedPlace?: string;
  timeSource: "internet_synced" | "system_clock";
  offsetMs: number;
  timestamp: number;        // accurate epoch ms
  message: string;
}

const CITY_TIMEZONE_ALIASES: Record<string, { timeZone: string; label: string }> = {
  ist: { timeZone: "Asia/Kolkata", label: "India (IST)" },
  india: { timeZone: "Asia/Kolkata", label: "India (IST)" },
  delhi: { timeZone: "Asia/Kolkata", label: "New Delhi, India" },
  "new delhi": { timeZone: "Asia/Kolkata", label: "New Delhi, India" },
  mumbai: { timeZone: "Asia/Kolkata", label: "Mumbai, India" },
  kolkata: { timeZone: "Asia/Kolkata", label: "Kolkata, India" },
  patna: { timeZone: "Asia/Kolkata", label: "Patna, India" },
  bangalore: { timeZone: "Asia/Kolkata", label: "Bengaluru, India" },
  bengaluru: { timeZone: "Asia/Kolkata", label: "Bengaluru, India" },
  hyderabad: { timeZone: "Asia/Kolkata", label: "Hyderabad, India" },
  chennai: { timeZone: "Asia/Kolkata", label: "Chennai, India" },
  pune: { timeZone: "Asia/Kolkata", label: "Pune, India" },
  jaipur: { timeZone: "Asia/Kolkata", label: "Jaipur, India" },
  lucknow: { timeZone: "Asia/Kolkata", label: "Lucknow, India" },
  utc: { timeZone: "UTC", label: "UTC" },
  gmt: { timeZone: "UTC", label: "GMT / UTC" },
  london: { timeZone: "Europe/London", label: "London, UK" },
  uk: { timeZone: "Europe/London", label: "United Kingdom" },
  dubai: { timeZone: "Asia/Dubai", label: "Dubai, UAE" },
  uae: { timeZone: "Asia/Dubai", label: "UAE" },
  "new york": { timeZone: "America/New_York", label: "New York, USA" },
  nyc: { timeZone: "America/New_York", label: "New York, USA" },
  est: { timeZone: "America/New_York", label: "US Eastern" },
  edt: { timeZone: "America/New_York", label: "US Eastern" },
  "los angeles": { timeZone: "America/Los_Angeles", label: "Los Angeles, USA" },
  pst: { timeZone: "America/Los_Angeles", label: "US Pacific" },
  pdt: { timeZone: "America/Los_Angeles", label: "US Pacific" },
  tokyo: { timeZone: "Asia/Tokyo", label: "Tokyo, Japan" },
  japan: { timeZone: "Asia/Tokyo", label: "Japan" },
  singapore: { timeZone: "Asia/Singapore", label: "Singapore" },
  sydney: { timeZone: "Australia/Sydney", label: "Sydney, Australia" },
  paris: { timeZone: "Europe/Paris", label: "Paris, France" },
  berlin: { timeZone: "Europe/Berlin", label: "Berlin, Germany" },
  toronto: { timeZone: "America/Toronto", label: "Toronto, Canada" },
  kathmandu: { timeZone: "Asia/Kathmandu", label: "Kathmandu, Nepal" },
  nepal: { timeZone: "Asia/Kathmandu", label: "Nepal" },
  dhaka: { timeZone: "Asia/Dhaka", label: "Dhaka, Bangladesh" },
  riyadh: { timeZone: "Asia/Riyadh", label: "Riyadh, Saudi Arabia" },
};

const SYNC_INTERVAL_MS = 15 * 60 * 1000; // Re-sync every 15 minutes
const FAILURE_RETRY_COOLDOWN_MS = 60 * 1000; // Avoid hammering network if offline
const SYNC_TIMEOUT_MS = 2500;

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string" || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

class AccurateTimeService {
  private clockOffsetMs = 0;
  private isSynced = false;
  private lastSyncedAt = 0;
  private lastSyncAttemptAt = 0;
  private lastSource = "system_clock";
  private inFlightSync: Promise<boolean> | null = null;
  private refreshTimer: NodeJS.Timeout | null = null;

  /**
   * Starts periodic background internet clock synchronization.
   */
  public startAutoSync(): void {
    if (this.refreshTimer) return;
    this.syncNow().catch(() => {});
    this.refreshTimer = setInterval(() => {
      this.syncNow().catch(() => {});
    }, SYNC_INTERVAL_MS);
    if (typeof this.refreshTimer.unref === "function") {
      this.refreshTimer.unref();
    }
  }

  /**
   * Stops periodic background sync (useful for tests/cleanup).
   */
  public stopAutoSync(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /**
   * Resets internal sync state (primarily for unit tests).
   */
  public resetForTest(): void {
    this.clockOffsetMs = 0;
    this.isSynced = false;
    this.lastSyncedAt = 0;
    this.lastSyncAttemptAt = 0;
    this.lastSource = "system_clock";
    this.inFlightSync = null;
  }

  /**
   * Returns a Date adjusted by the last known internet clock offset.
   */
  public now(): Date {
    return new Date(Date.now() + this.clockOffsetMs);
  }

  /**
   * Ensures clock has been synced recently (within 15 min), otherwise performs a fast sync.
   * Never throws; falls back safely to previous offset / local system clock if offline.
   */
  public async ensureSyncedNow(force = false): Promise<Date> {
    const nowWall = Date.now();
    const isStale = !this.isSynced || nowWall - this.lastSyncedAt > SYNC_INTERVAL_MS;
    const inFailureCooldown = !this.isSynced && this.lastSyncAttemptAt > 0 && nowWall - this.lastSyncAttemptAt < FAILURE_RETRY_COOLDOWN_MS;
    if (force || (isStale && !inFailureCooldown)) {
      await this.syncNow();
    }
    return this.now();
  }

  /**
   * Synchronizes clockOffsetMs against reliable internet UTC sources.
   * Deduplicates concurrent sync calls.
   */
  public async syncNow(): Promise<boolean> {
    if (this.inFlightSync) return this.inFlightSync;

    this.inFlightSync = (async () => {
      this.lastSyncAttemptAt = Date.now();
      try {
        const probes: Array<() => Promise<{ epochMs: number; source: string } | null>> = [
          () => this.probeHttpDateHeader("https://www.google.com", "google_http_date"),
          () => this.probeHttpDateHeader("https://www.cloudflare.com", "cloudflare_http_date"),
          () => this.probeTimeApiIo(),
          () => this.probeWorldTimeApi(),
        ];

        // Race all probes concurrently and accept the first valid timestamp so latency stays minimal (~100-300ms)
        const result = await this.firstValidProbe(probes);
        if (result) {
          const offset = result.epochMs - Date.now();
          this.clockOffsetMs = offset;
          this.isSynced = true;
          this.lastSyncedAt = Date.now();
          this.lastSource = result.source;
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        this.inFlightSync = null;
      }
    })();

    return this.inFlightSync;
  }

  private async firstValidProbe(
    probes: Array<() => Promise<{ epochMs: number; source: string } | null>>
  ): Promise<{ epochMs: number; source: string } | null> {
    return new Promise((resolve) => {
      let pending = probes.length;
      let resolved = false;
      if (pending === 0) {
        resolve(null);
        return;
      }

      for (const runProbe of probes) {
        runProbe()
          .then((res) => {
            if (!resolved && res && Number.isFinite(res.epochMs)) {
              resolved = true;
              resolve(res);
            }
          })
          .catch(() => {})
          .finally(() => {
            pending--;
            if (pending === 0 && !resolved) {
              resolve(null);
            }
          });
      }
    });
  }

  private async probeHttpDateHeader(
    url: string,
    source: string
  ): Promise<{ epochMs: number; source: string } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
    try {
      const t0 = Date.now();
      const res = await globalThis.fetch(url, {
        method: "HEAD",
        cache: "no-store",
        signal: controller.signal,
      });
      const t1 = Date.now();
      const dateHeader = res.headers?.get("date");
      if (!dateHeader) return null;
      const parsedMs = Date.parse(dateHeader);
      if (!Number.isFinite(parsedMs) || parsedMs < 1577836800000) return null; // Sanity check >= 2020-01-01
      // HTTP Date header is whole-second truncated; add 500ms avg + half RTT for closer alignment
      const halfRtt = Math.max(0, Math.min(1000, Math.floor((t1 - t0) / 2)));
      return { epochMs: parsedMs + 500 + halfRtt, source };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeTimeApiIo(): Promise<{ epochMs: number; source: string } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
    try {
      const t0 = Date.now();
      const res = await globalThis.fetch("https://timeapi.io/api/time/current/zone?timeZone=UTC", {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      const t1 = Date.now();
      if (!res.ok) return null;
      const data: any = await res.json();
      const dt = data?.dateTime ? Date.parse(String(data.dateTime).endsWith("Z") ? data.dateTime : `${data.dateTime}Z`) : NaN;
      if (!Number.isFinite(dt) || dt < 1577836800000) return null;
      const halfRtt = Math.max(0, Math.min(1000, Math.floor((t1 - t0) / 2)));
      return { epochMs: dt + halfRtt, source: "timeapi.io" };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeWorldTimeApi(): Promise<{ epochMs: number; source: string } | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
    try {
      const t0 = Date.now();
      const res = await globalThis.fetch("https://worldtimeapi.org/api/timezone/Etc/UTC", {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      const t1 = Date.now();
      if (!res.ok) return null;
      const data: any = await res.json();
      const ms =
        typeof data?.unixtime === "number"
          ? data.unixtime * 1000
          : data?.utc_datetime
            ? Date.parse(data.utc_datetime)
            : NaN;
      if (!Number.isFinite(ms) || ms < 1577836800000) return null;
      const halfRtt = Math.max(0, Math.min(1000, Math.floor((t1 - t0) / 2)));
      return { epochMs: ms + halfRtt, source: "worldtimeapi.org" };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Resolves a city, alias, or IANA timezone string to a valid IANA timezone.
   */
  public async resolveTimeZone(
    timezoneOrCity?: string
  ): Promise<{ timeZone: string; resolvedPlace?: string }> {
    const raw = (timezoneOrCity || "").trim().slice(0, 80);
    if (!raw) {
      return { timeZone: "Asia/Kolkata", resolvedPlace: "India (IST)" };
    }

    const lower = raw.toLowerCase();
    if (CITY_TIMEZONE_ALIASES[lower]) {
      return CITY_TIMEZONE_ALIASES[lower];
    }

    if (isValidIanaTimeZone(raw)) {
      return { timeZone: raw };
    }

    // Geocode unknown city names via Open-Meteo geocoding API
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);
    try {
      const res = await globalThis.fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(raw)}&count=1&language=en&format=json`,
        { signal: controller.signal }
      );
      if (res.ok) {
        const geo: any = await res.json();
        const loc = geo?.results?.[0];
        if (loc?.timezone && isValidIanaTimeZone(loc.timezone)) {
          const placeLabel = [loc.name, loc.country].filter(Boolean).join(", ");
          return { timeZone: loc.timezone, resolvedPlace: placeLabel || raw };
        }
      }
    } catch {
      // Fall back to IST below
    } finally {
      clearTimeout(timer);
    }

    return { timeZone: "Asia/Kolkata", resolvedPlace: "India (IST)" };
  }

  /**
   * Formats any Date cleanly in the target IANA timezone without local-OS-timezone leakage.
   */
  public formatDateTime(
    date: Date,
    timeZone = "Asia/Kolkata",
    resolvedPlace?: string
  ): AccurateDateTimeInfo {
    const tz = isValidIanaTimeZone(timeZone) ? timeZone : "Asia/Kolkata";

    const currentTime = date.toLocaleTimeString("en-IN", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });
    const currentTimeShort = date.toLocaleTimeString("en-IN", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const currentDate = date.toLocaleDateString("en-IN", {
      timeZone: tz,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const dayOfWeek = date.toLocaleDateString("en-IN", {
      timeZone: tz,
      weekday: "long",
    });
    const isoDate = date.toLocaleDateString("en-CA", {
      timeZone: tz,
    });
    const yearStr = date.toLocaleDateString("en-US", {
      timeZone: tz,
      year: "numeric",
    });
    const year = parseInt(yearStr, 10) || date.getUTCFullYear();

    const tzLabel = tz === "Asia/Kolkata" ? "Asia/Kolkata (Indian Standard Time)" : tz;
    const placePrefix = resolvedPlace && tz !== "Asia/Kolkata" ? `${resolvedPlace} (${tz}) mein ` : "";

    return {
      success: true,
      currentTime,
      currentTimeShort,
      currentDate,
      dayOfWeek,
      isoDate,
      year,
      timezone: tzLabel,
      resolvedPlace,
      timeSource: this.isSynced ? "internet_synced" : "system_clock",
      offsetMs: this.clockOffsetMs,
      timestamp: date.getTime(),
      message: `Boss, ${placePrefix}abhi theek ${currentTime} ho rahe hain, aaj ${currentDate} hai.`,
    };
  }

  /**
   * Syncs with internet time (if stale/unsynced) and returns accurate date/day/time.
   */
  public async getAccurateDateTime(timezoneOrCity?: string): Promise<AccurateDateTimeInfo> {
    const [accurateNow, resolved] = await Promise.all([
      this.ensureSyncedNow(),
      this.resolveTimeZone(timezoneOrCity),
    ]);
    return this.formatDateTime(accurateNow, resolved.timeZone, resolved.resolvedPlace);
  }

  /**
   * Builds a live-synced temporal grounding prompt block matching Boss's clock,
   * for use across Unknown, Contacts, Groups, Girlfriend Mode, and Instagram prompts.
   */
  public async getLiveTemporalPromptBlock(timezoneOrCity?: string): Promise<{
    istInfo: AccurateDateTimeInfo;
    requestedInfo?: AccurateDateTimeInfo;
    promptBlock: string;
  }> {
    const istInfo = await this.getAccurateDateTime("Asia/Kolkata");
    let requestedInfo: AccurateDateTimeInfo | undefined;

    if (timezoneOrCity && timezoneOrCity.trim()) {
      const candidate = await this.getAccurateDateTime(timezoneOrCity.trim());
      if (!candidate.timezone.includes("Asia/Kolkata")) {
        requestedInfo = candidate;
      }
    }

    const lines = [
      `REAL-TIME TEMPORAL GROUNDING (IST — ${istInfo.timeSource === "internet_synced" ? "INTERNET SYNCED" : "SYSTEM CLOCK"}):`,
      `• CURRENT TIME (IST): ${istInfo.currentTime} | DATE: ${istInfo.currentDate} | DAY: ${istInfo.dayOfWeek} | YEAR: ${istInfo.year} | Timezone: Asia/Kolkata`,
    ];
    if (requestedInfo) {
      lines.push(
        `• REQUESTED LOCATION TIME (${requestedInfo.resolvedPlace || requestedInfo.timezone}): ${requestedInfo.currentTime} | DATE: ${requestedInfo.currentDate} | DAY: ${requestedInfo.dayOfWeek} | Timezone: ${requestedInfo.timezone}`
      );
    }
    lines.push(
      `• Always answer any question about current time, date, day, or year strictly using this live synced clock above. Never guess or fabricate a time.`
    );

    return {
      istInfo,
      requestedInfo,
      promptBlock: lines.join("\n"),
    };
  }

  public getSyncStatus(): {
    isSynced: boolean;
    offsetMs: number;
    lastSyncedAt: number;
    source: string;
  } {
    return {
      isSynced: this.isSynced,
      offsetMs: this.clockOffsetMs,
      lastSyncedAt: this.lastSyncedAt,
      source: this.lastSource,
    };
  }
}

export const accurateTimeService = new AccurateTimeService();
