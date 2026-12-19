import crypto from "crypto";
import { db } from "./firebaseAdmin";
import { notifyBossOnWhatsAppAndTelegram } from "./crossChannelNotifyService";

const NEET_NTA_URL = "https://neet.nta.nic.in/";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const DEFAULT_POLL_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const POLL_CHECK_TICK_MS = 5 * 60 * 1000; // check every 5m against persisted lastCheckedAt
const FETCH_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const MAX_SEEN_IDS = 350;

export type NeetNtaSection = "latest_news" | "public_notice" | "news_events" | "candidate_activity";

export interface NeetNtaItem {
  id: string;
  section: NeetNtaSection;
  title: string;
  url: string;
  isPdf: boolean;
  publishedHint?: string; // e.g. 2026-07-20 extracted from s3waas PDF path if present
  sourceStamp: string;
}

export interface NeetNtaSyncState {
  enabled: boolean;
  seededBaseline: boolean;
  seenIds: string[];
  lastCheckedAt: number;
  lastNotifiedAt: number;
  lastError?: string;
}

export interface NeetNtaCheckResult {
  success: boolean;
  totalItems: number;
  newItems: NeetNtaItem[];
  allItems: NeetNtaItem[];
  isBaselineSeed: boolean;
  notified: boolean;
  message: string;
}

const ALLOWED_HTTPS_HOSTS = new Set([
  "neet.nta.nic.in",
  "cdnbbsr.s3waas.gov.in",
  "examinationservices.nic.in",
  "cnr.nic.in",
  "nta.ac.in",
  "www.nta.ac.in",
]);

function decodeEntities(raw: string): string {
  return raw
    .replace(/&#8211;|&ndash;/gi, "–")
    .replace(/&#8212;|&mdash;/gi, "—")
    .replace(/&#038;|&amp;/gi, "&")
    .replace(/&#8217;|&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&#8220;|&#8221;|&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeAllowedUrl(rawUrl: string): string | null {
  try {
    const resolved = new URL(rawUrl.trim(), NEET_NTA_URL);
    if (resolved.protocol !== "https:") return null;
    if (!ALLOWED_HTTPS_HOSTS.has(resolved.hostname)) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractPublishedHint(url: string): string | undefined {
  // e.g. .../uploads/2026/07/20260720623209264.pdf -> 2026-07-20
  const m8 = url.match(/\/uploads\/(20\d{2})\/(\d{2})\/\1\2(\d{2})\d*\.pdf/i);
  if (m8) return `${m8[1]}-${m8[2]}-${m8[3]}`;
  const m6 = url.match(/\/uploads\/(20\d{2})\/(\d{2})\//i);
  if (m6) return `${m6[1]}-${m6[2]}`;
  return undefined;
}

function makeItemId(section: NeetNtaSection, url: string, title: string): string {
  return crypto
    .createHash("sha1")
    .update(`${section}|${url.trim()}|${title.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 16);
}

function sectionBadge(section: NeetNtaSection): string {
  switch (section) {
    case "latest_news":
      return "🆕 Latest News";
    case "public_notice":
      return "📢 Public Notice";
    case "news_events":
      return "🗓️ News & Events";
    case "candidate_activity":
      return "🎯 Candidate Activity";
  }
}

class NeetNtaSyncService {
  private intervalHandle: NodeJS.Timeout | null = null;
  private isPolling = false;
  private isHydrated = false;
  private cachedFetch: { items: NeetNtaItem[]; fetchedAt: number } | null = null;
  private state: NeetNtaSyncState = {
    enabled: true,
    seededBaseline: false,
    seenIds: [],
    lastCheckedAt: 0,
    lastNotifiedAt: 0,
  };

  private async ensureHydrated(): Promise<void> {
    if (this.isHydrated) return;
    try {
      if (db) {
        const snap = await db.collection("systemState").doc("neetNtaSync").get();
        if (snap.exists) {
          const d = snap.data() || {};
          this.state = {
            enabled: typeof d.enabled === "boolean" ? d.enabled : true,
            seededBaseline: Boolean(d.seededBaseline),
            seenIds: Array.isArray(d.seenIds) ? d.seenIds.map(String) : [],
            lastCheckedAt: typeof d.lastCheckedAt === "number" ? d.lastCheckedAt : 0,
            lastNotifiedAt: typeof d.lastNotifiedAt === "number" ? d.lastNotifiedAt : 0,
            lastError: typeof d.lastError === "string" ? d.lastError : undefined,
          };
        }
      }
    } catch (e: any) {
      console.warn("[NeetNtaSync] Failed to hydrate state:", e?.message || e);
    }
    this.isHydrated = true;
  }

  private async persistState(): Promise<void> {
    try {
      if (db) {
        await db
          .collection("systemState")
          .doc("neetNtaSync")
          .set(
            {
              ...this.state,
              seenIds: this.state.seenIds.slice(-MAX_SEEN_IDS),
              lastError: this.state.lastError || null,
            },
            { merge: true }
          );
      }
    } catch (e: any) {
      console.warn("[NeetNtaSync] Failed to persist state:", e?.message || e);
    }
  }

  /**
   * Starts automatic background polling of https://neet.nta.nic.in/ once every 1 hour.
   * Uses a 5-minute ticker against persisted `lastCheckedAt` so server restarts preserve the 1h cadence.
   */
  public start(): void {
    if (this.intervalHandle) return;
    const rawInterval = Number(process.env.NEET_NTA_SYNC_INTERVAL_MS || DEFAULT_POLL_INTERVAL_MS);
    const intervalMs = Number.isFinite(rawInterval) && rawInterval >= 60_000 ? rawInterval : DEFAULT_POLL_INTERVAL_MS;
    const tickMs = Math.min(POLL_CHECK_TICK_MS, intervalMs);

    const runIfDue = async () => {
      await this.ensureHydrated();
      if (!this.state.enabled) return;
      const elapsed = Date.now() - (this.state.lastCheckedAt || 0);
      if (this.state.lastCheckedAt > 0 && elapsed < intervalMs) {
        return;
      }
      await this.checkAndNotifyNewUpdates({ forceRefresh: true });
    };

    this.intervalHandle = setInterval(() => {
      runIfDue().catch((e) => console.warn("[NeetNtaSync] Scheduled 24h check warning:", e?.message || e));
    }, tickMs);

    // Non-blocking initial check shortly after boot (runs only if >= 24h since lastCheckedAt or first baseline)
    setTimeout(() => {
      runIfDue().catch((e) => console.warn("[NeetNtaSync] Initial boot check warning:", e?.message || e));
    }, 10_000);

    const hours = Math.round((intervalMs / (60 * 60 * 1000)) * 10) / 10;
    console.log(`[NeetNtaSync] 🩺 Official NTA NEET monitor active (polling every ${hours}h).`);
  }

  public stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /**
   * Extracts Latest News, Public Notices, News & Events, and Candidate Activity from neet.nta.nic.in HTML.
   */
  public parseHomepageHtml(html: string): NeetNtaItem[] {
    const items: NeetNtaItem[] = [];
    const seenKeys = new Set<string>();

    const pushAnchorBlock = (blockHtml: string, section: NeetNtaSection) => {
      const anchors = blockHtml.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
      for (const m of anchors) {
        const cleanUrl = sanitizeAllowedUrl(m[1]);
        const title = decodeEntities(m[2].replace(/<[^>]+>/g, " "));
        if (!cleanUrl || !title || title.length < 4) continue;
        if (/^(?:read\s*more|view\s*all|archive|skip\s*to)/i.test(title)) continue;

        const dedupKey = `${section}:${cleanUrl}:${title.toLowerCase()}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        items.push({
          id: makeItemId(section, cleanUrl, title),
          section,
          title,
          url: cleanUrl,
          isPdf: /\.pdf(?:$|\?)/i.test(cleanUrl),
          publishedHint: extractPublishedHint(cleanUrl),
          sourceStamp: "neet.nta.nic.in (NTA Official)",
        });
      }
    };

    // 1. LATEST NEWS ticker (<div class="news-ticker-horizontal ..."> ... <ul class="slides"> ... </ul>)
    const tickerBlock = html.match(/<div[^>]*class="[^"]*news-ticker-horizontal[^"]*"[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
    if (tickerBlock) {
      pushAnchorBlock(tickerBlock, "latest_news");
    }

    // 2. Public Notices tab panel
    const publicNoticesPanel =
      html.match(/id="1648449005032-46466f25-2ebe"[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1] ||
      html.match(/<span[^>]*class="vc_tta-title-text"[^>]*>\s*Public Notices\s*<\/span>[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
    if (publicNoticesPanel) {
      pushAnchorBlock(publicNoticesPanel, "public_notice");
    }

    // 3. News & Events tab panel
    const newsEventsPanel =
      html.match(/id="1648449005033-c29ea888-b26c"[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1] ||
      html.match(/<span[^>]*class="vc_tta-title-text"[^>]*>\s*News\s*&amp;\s*Events\s*<\/span>[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
    if (newsEventsPanel) {
      pushAnchorBlock(newsEventsPanel, "news_events");
    }

    // 4. Candidate Activity section
    const candidateBlock = html.match(/<h2[^>]*>\s*Candidate Activity\s*<\/h2>\s*<ul[^>]*>([\s\S]*?)<\/ul>/i)?.[1];
    if (candidateBlock) {
      pushAnchorBlock(candidateBlock, "candidate_activity");
    }

    // 5. Also capture key official portal/resource links (Information Bulletin, Syllabus, Registration/Application, Archive)
    const resourceAnchors = html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
    for (const m of resourceAnchors) {
      const cleanUrl = sanitizeAllowedUrl(m[1]);
      const title = decodeEntities(m[2].replace(/<[^>]+>/g, " "));
      if (!cleanUrl || !title || title.length < 4) continue;
      if (!/\b(?:registration|online\s*application|apply\s*now|information\s*bulletin|syllabus|admit\s*card|correction|city\s*intimation|score\s*card|candidate\s*login)\b/i.test(title)) {
        continue;
      }
      const isPortal = /examinationservices\.nic\.in|cnr\.nic\.in|registration|apply|login|admit|score/i.test(cleanUrl + " " + title);
      const section: NeetNtaSection = isPortal ? "candidate_activity" : "public_notice";
      const dedupKey = `${section}:${cleanUrl}:${title.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      // Avoid adding duplicate URL across same section
      if (items.some((x) => x.url === cleanUrl)) continue;
      seenKeys.add(dedupKey);
      items.push({
        id: makeItemId(section, cleanUrl, title),
        section,
        title,
        url: cleanUrl,
        isPdf: /\.pdf(?:$|\?)/i.test(cleanUrl),
        publishedHint: extractPublishedHint(cleanUrl),
        sourceStamp: "neet.nta.nic.in (NTA Official)",
      });
    }

    // 6. Fallback scan if theme markup changes in a future NTA update (still strictly allowlisted hosts)
    if (items.length === 0) {
      const allAnchors = html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
      for (const m of allAnchors) {
        const cleanUrl = sanitizeAllowedUrl(m[1]);
        const title = decodeEntities(m[2].replace(/<[^>]+>/g, " "));
        if (!cleanUrl || !title || title.length < 10) continue;
        const isNoticePdf = /\.pdf(?:$|\?)/i.test(cleanUrl) && /s3waas\.gov\.in/i.test(cleanUrl);
        const isCandidatePortal = /examinationservices\.nic\.in|cnr\.nic\.in/i.test(cleanUrl);
        if (!isNoticePdf && !isCandidatePortal) continue;

        const section: NeetNtaSection = isCandidatePortal ? "candidate_activity" : "public_notice";
        const dedupKey = `${section}:${cleanUrl}:${title.toLowerCase()}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        items.push({
          id: makeItemId(section, cleanUrl, title),
          section,
          title,
          url: cleanUrl,
          isPdf: /\.pdf(?:$|\?)/i.test(cleanUrl),
          publishedHint: extractPublishedHint(cleanUrl),
          sourceStamp: "neet.nta.nic.in (NTA Official)",
        });
      }
    }

    return items;
  }

  /**
   * Fetches and parses live updates from https://neet.nta.nic.in/.
   */
  public async fetchLiveUpdates(forceRefresh = false): Promise<NeetNtaItem[]> {
    if (!forceRefresh && this.cachedFetch && Date.now() - this.cachedFetch.fetchedAt < FETCH_CACHE_TTL_MS) {
      return this.cachedFetch.items;
    }

    const res = await fetch(NEET_NTA_URL, {
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from neet.nta.nic.in`);
    }

    const html = await res.text();
    const items = this.parseHomepageHtml(html);
    if (items.length > 0) {
      this.cachedFetch = { items, fetchedAt: Date.now() };
    }
    return items;
  }

  /**
   * Formats items into a clean WhatsApp/Telegram message with explicit source stamps + direct Registration/Candidate Portal links.
   */
  public formatItemsMessage(
    heading: string,
    items: NeetNtaItem[],
    maxItems = 8,
    footerNote?: string,
    allParsedItems?: NeetNtaItem[]
  ): string {
    const pool = allParsedItems && allParsedItems.length > 0 ? allParsedItems : items;
    const noticeAndNews = items.filter((i) => i.section !== "candidate_activity");
    const displayPrimary = (noticeAndNews.length > 0 ? noticeAndNews : items).slice(0, maxItems);

    const lines: string[] = [heading, `━━━━━━━━━━━━━━━━━━━━━━`];
    displayPrimary.forEach((item, idx) => {
      lines.push(`*${idx + 1}.* [${sectionBadge(item.section)}] ${item.title}`);
      lines.push(
        `   ${item.publishedHint ? `📅 ${item.publishedHint} | ` : ""}${item.isPdf ? "📄 PDF Notice | " : ""}🔗 ${item.url}`
      );
      lines.push(`   🏷️ _Source: ${item.sourceStamp}_`);
    });

    // Always include Registration / Candidate Login / Confirmation / Score Card / Bulletin / Syllabus Links
    const portalLinks = pool.filter(
      (i) =>
        i.section === "candidate_activity" ||
        /\b(?:registration|apply|information\s*bulletin|syllabus)\b/i.test(i.title)
    );
    const dedupPortals: NeetNtaItem[] = [];
    const seenPortalUrls = new Set<string>();
    for (const p of portalLinks) {
      if (seenPortalUrls.has(p.url)) continue;
      seenPortalUrls.add(p.url);
      dedupPortals.push(p);
    }

    lines.push(``);
    lines.push(`🔗 *IMPORTANT CANDIDATE & REGISTRATION LINKS:*`);
    if (dedupPortals.length > 0) {
      dedupPortals.slice(0, 8).forEach((p) => {
        lines.push(`• *${p.title}:* ${p.url}`);
      });
    }
    lines.push(`• *Official NEET Portal:* https://neet.nta.nic.in/`);
    lines.push(`• *All Public Notices:* https://neet.nta.nic.in/public-notices/`);

    if (footerNote) {
      lines.push(``);
      lines.push(footerNote);
    }
    return lines.join("\n");
  }

  /**
   * Checks neet.nta.nic.in for brand-new notices/updates and pushes them to BOTH WhatsApp & Telegram.
   */
  public async checkAndNotifyNewUpdates(options?: {
    forceRefresh?: boolean;
    notifyOnBaseline?: boolean;
  }): Promise<NeetNtaCheckResult> {
    if (this.isPolling) {
      return {
        success: true,
        totalItems: 0,
        newItems: [],
        allItems: [],
        isBaselineSeed: false,
        notified: false,
        message: "NEET NTA sync check already in progress.",
      };
    }

    this.isPolling = true;
    try {
      await this.ensureHydrated();
      if (!this.state.enabled && !options?.forceRefresh) {
        return {
          success: true,
          totalItems: 0,
          newItems: [],
          allItems: [],
          isBaselineSeed: false,
          notified: false,
          message: "NTA NEET live sync abhi paused hai.",
        };
      }

      const items = await this.fetchLiveUpdates(options?.forceRefresh ?? true);
      this.state.lastCheckedAt = Date.now();
      this.state.lastError = undefined;

      if (items.length === 0) {
        await this.persistState();
        return {
          success: false,
          totalItems: 0,
          newItems: [],
          allItems: [],
          isBaselineSeed: false,
          notified: false,
          message: "neet.nta.nic.in se abhi koi notices extract nahi ho sake.",
        };
      }

      const seenSet = new Set(this.state.seenIds);

      // First-time baseline seed: avoid flooding 25 old notices individually; send 1 concise baseline if requested
      if (!this.state.seededBaseline) {
        this.state.seededBaseline = true;
        this.state.seenIds = Array.from(new Set(items.map((i) => i.id))).slice(-MAX_SEEN_IDS);
        let notified = false;
        const msg = this.formatItemsMessage(
          `🩺 *NTA NEET Official Sync Activated!*`,
          items,
          6,
          `_Ab har 1 hour me neet.nta.nic.in auto-check hoga — aur koi bhi naya notice, registration link, admit card, answer key, ya result aane par turant WhatsApp aur Telegram par bhej dungi!_ ⚡`,
          items
        );

        if (options?.notifyOnBaseline !== false) {
          const delivery = await notifyBossOnWhatsAppAndTelegram(msg);
          notified = delivery.whatsapp.sent || delivery.telegram.sent;
          if (notified) this.state.lastNotifiedAt = Date.now();
        }
        await this.persistState();

        return {
          success: true,
          totalItems: items.length,
          newItems: items,
          allItems: items,
          isBaselineSeed: true,
          notified,
          message: msg,
        };
      }

      // Subsequent checks: detect strictly unseen updates
      const newItems = items.filter((item) => !seenSet.has(item.id));
      if (newItems.length === 0) {
        await this.persistState();
        return {
          success: true,
          totalItems: items.length,
          newItems: [],
          allItems: items,
          isBaselineSeed: false,
          notified: false,
          message: `✅ neet.nta.nic.in checked (${items.length} items) — abhi koi naya update nahi aaya hai.`,
        };
      }

      for (const item of newItems) {
        seenSet.add(item.id);
      }
      this.state.seenIds = Array.from(seenSet).slice(-MAX_SEEN_IDS);

      const alertMsg = this.formatItemsMessage(
        `🚨 *NEW NEET (NTA) OFFICIAL UPDATE!* (${newItems.length} New)`,
        newItems,
        8,
        `_Live from https://neet.nta.nic.in/ — Friday AI 1h NEET Monitor_ 🩺⚡`,
        items
      );
      const delivery = await notifyBossOnWhatsAppAndTelegram(alertMsg);
      const notified = delivery.whatsapp.sent || delivery.telegram.sent;
      if (notified) this.state.lastNotifiedAt = Date.now();
      await this.persistState();

      return {
        success: true,
        totalItems: items.length,
        newItems,
        allItems: items,
        isBaselineSeed: false,
        notified,
        message: alertMsg,
      };
    } catch (e: any) {
      this.state.lastError = e?.message || String(e);
      await this.persistState();
      return {
        success: false,
        totalItems: 0,
        newItems: [],
        allItems: [],
        isBaselineSeed: false,
        notified: false,
        message: `⚠️ neet.nta.nic.in sync error: ${this.state.lastError}`,
      };
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * Returns current latest official NEET notices & candidate links on demand.
   */
  public async getLatestUpdatesSummary(limit = 8, forceRefresh = false): Promise<{
    success: boolean;
    items: NeetNtaItem[];
    message: string;
  }> {
    try {
      const items = await this.fetchLiveUpdates(forceRefresh);
      if (items.length === 0) {
        return {
          success: false,
          items: [],
          message: "neet.nta.nic.in se abhi updates fetch nahi ho sake.",
        };
      }
      return {
        success: true,
        items: items.slice(0, limit),
        message: this.formatItemsMessage(
          `🩺 *NTA NEET Official Updates (neet.nta.nic.in)*`,
          items,
          limit,
          `_Auto-sync har 1 hour me WhatsApp & Telegram par active hai._ ⚡`,
          items
        ),
      };
    } catch (e: any) {
      return {
        success: false,
        items: [],
        message: `⚠️ neet.nta.nic.in fetch fail hua: ${e?.message || e}`,
      };
    }
  }

  public async setEnabled(enabled: boolean): Promise<NeetNtaSyncState> {
    await this.ensureHydrated();
    this.state.enabled = enabled;
    await this.persistState();
    return { ...this.state };
  }

  public async getStatus(): Promise<NeetNtaSyncState> {
    await this.ensureHydrated();
    return { ...this.state };
  }

  public resetForTests(): void {
    this.stop();
    this.isPolling = false;
    this.isHydrated = false;
    this.cachedFetch = null;
    this.state = {
      enabled: true,
      seededBaseline: false,
      seenIds: [],
      lastCheckedAt: 0,
      lastNotifiedAt: 0,
    };
  }
}

export const neetNtaSyncService = new NeetNtaSyncService();
