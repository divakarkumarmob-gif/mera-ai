import { db } from "./firebaseAdmin";

const PUBLIC_APP_ORIGIN = "https://public.app";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const SITEMAP_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FEED_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const STORY_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_REQUEST_TIMEOUT_MS = 8000;

export interface PublicAppStory {
  id: string;
  title: string;
  link: string;
  description?: string;
  pubDate: string;
  imageUrl?: string;
  videoUrl?: string;
  language?: string;
  location?: string;
  author?: string;
  source: string;
  sourceEngine: "public_app";
  sourceStamp: string;
}

export interface NewsLocationPreferences {
  defaultLocations: string[];
  resolvedSlugs: Record<string, string>;
  updatedAt: string;
  updatedVia?: string;
}

export interface ParsedNewsQuery {
  mode: "set" | "add" | "clear" | "show" | "fetch";
  locations: string[];
  isTemporary: boolean;
  wantsVideo: boolean;
  wantsPublicApp: boolean;
  wantsMixed: boolean;
  isGeneric: boolean;
  nonLocationTopic?: string;
}

interface SlugDirectory {
  /** Normalized key (e.g. "patna", "bihar", "east champaran") -> relative path (e.g. "/district/news-in-patna") */
  slugMap: Map<string, { path: string; label: string; kind: "district" | "state" | "city" | "tag" }>;
  loadedAt: number;
}

const STATE_ALIASES: Record<string, string> = {
  up: "uttar pradesh",
  mp: "madhya pradesh",
  cg: "chhattisgarh",
  wb: "west bengal",
  hp: "himachal pradesh",
  uk: "uttarakhand",
  ap: "andhra pradesh",
  tn: "tamil nadu",
  jk: "jammu and kashmir",
  bengaluru: "bangalore",
  gurugram: "gurgaon",
  prayagraj: "allahabad",
  varanasi: "banaras",
};

const NON_LOCATION_CATEGORIES = new Set([
  "top",
  "top 10",
  "latest",
  "breaking",
  "breaking news",
  "news",
  "local",
  "local news",
  "khabar",
  "samachar",
  "aaj ki khabar",
  "taaza khabar",
  "public",
  "public app",
  "publicapp",
  "india",
  "national",
  "world",
  "international",
  "global",
  "politics",
  "rajneeti",
  "rajniti",
  "election",
  "tech",
  "technology",
  "ai",
  "business",
  "finance",
  "stock",
  "market",
  "economy",
  "ipo",
  "sports",
  "cricket",
  "football",
  "ipl",
  "entertainment",
  "bollywood",
  "movie",
  "cinema",
  "science",
  "isro",
  "nasa",
  "health",
  "medical",
  "crypto",
  "bitcoin",
  "viral",
  "crime",
  "aaj",
  "kal",
  "abhi",
  "bhi",
  "dono",
  "both",
  "sab",
  "all",
  "today",
  "yesterday",
  "taaza",
  "taza",
  "sunao",
  "batao",
  "dikhao",
  "bhejo",
]);

const LATIN_TO_DEVANAGARI_HINTS: Record<string, string[]> = {
  patna: ["पटना"],
  gaya: ["गया", "बोधगया"],
  ranchi: ["रांची", "राँची"],
  delhi: ["दिल्ली"],
  mumbai: ["मुंबई"],
  bihar: ["बिहार"],
  lucknow: ["लखनऊ"],
  jaipur: ["जयपुर"],
  bhopal: ["भोपाल"],
  indore: ["इंदौर"],
  varanasi: ["वाराणसी", "बनारस"],
  prayagraj: ["प्रयागराज"],
  kanpur: ["कानपुर"],
  agra: ["आगरा"],
  meerut: ["मेरठ"],
  noida: ["नोएडा"],
  ghaziabad: ["गाज़ियाबाद", "गाजियाबाद"],
  muzaffarpur: ["मुजफ्फरपुर"],
  darbhanga: ["दरभंगा"],
  bhagalpur: ["भागलपुर"],
  begusarai: ["बेगूसराय"],
  munger: ["मुंगेर"],
  sheikhpura: ["शेखपुरा"],
};

function normalizeKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/^news-in-/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function isSafePublicAppUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === "https:" && u.hostname === "public.app";
  } catch {
    return false;
  }
}

function sanitizeHttpsUrl(urlStr?: string): string | undefined {
  if (!urlStr || typeof urlStr !== "string") return undefined;
  try {
    const u = new URL(urlStr.trim());
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function extractStoryIdFromUrl(urlStr: string): string {
  const m = urlStr.match(/\/(?:video|news|post)\/([a-zA-Z0-9_-]+)/);
  return m?.[1] || urlStr;
}

class PublicAppNewsService {
  private directory: SlugDirectory = { slugMap: new Map(), loadedAt: 0 };
  private feedCache = new Map<string, { stories: PublicAppStory[]; cachedAt: number }>();
  private storyCache = new Map<string, { detail: Partial<PublicAppStory>; cachedAt: number }>();
  private prefsHydrated = false;
  private prefs: NewsLocationPreferences = {
    defaultLocations: [],
    resolvedSlugs: {},
    updatedAt: "",
  };

  /**
   * Loads saved multi-location news preferences from Turso/Firestore (with in-memory mirror).
   */
  public async getPreferences(): Promise<NewsLocationPreferences> {
    if (this.prefsHydrated) {
      return { ...this.prefs, defaultLocations: [...this.prefs.defaultLocations], resolvedSlugs: { ...this.prefs.resolvedSlugs } };
    }
    try {
      if (db) {
        const snap = await db.collection("systemState").doc("newsPreferences").get();
        if (snap.exists) {
          const data = snap.data() || {};
          const locs = Array.isArray(data.defaultLocations)
            ? data.defaultLocations.map((l: any) => String(l).trim()).filter(Boolean)
            : [];
          const slugs =
            data.resolvedSlugs && typeof data.resolvedSlugs === "object"
              ? { ...(data.resolvedSlugs as Record<string, string>) }
              : {};
          this.prefs = {
            defaultLocations: locs,
            resolvedSlugs: slugs,
            updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
            updatedVia: typeof data.updatedVia === "string" ? data.updatedVia : undefined,
          };
        }
      }
    } catch (e: any) {
      console.warn("[PublicAppNews] Failed to hydrate newsPreferences:", e?.message || e);
    }
    this.prefsHydrated = true;
    return { ...this.prefs, defaultLocations: [...this.prefs.defaultLocations], resolvedSlugs: { ...this.prefs.resolvedSlugs } };
  }

  private async persistPreferences(): Promise<void> {
    try {
      if (db) {
        await db.collection("systemState").doc("newsPreferences").set(this.prefs, { merge: true });
      }
    } catch (e: any) {
      console.warn("[PublicAppNews] Failed to persist newsPreferences:", e?.message || e);
    }
  }

  /**
   * Replaces saved default locations (X, Y, Z) and resolves their Public App slugs.
   */
  public async setDefaultLocations(
    locations: string[],
    updatedVia: string = "chat"
  ): Promise<NewsLocationPreferences> {
    await this.getPreferences();
    const cleaned = this.dedupeLocations(locations);
    const resolvedSlugs: Record<string, string> = {};
    for (const loc of cleaned) {
      const resolved = await this.resolveLocationPath(loc);
      if (resolved) resolvedSlugs[loc] = resolved.path;
    }

    this.prefs = {
      defaultLocations: cleaned,
      resolvedSlugs,
      updatedAt: new Date().toISOString(),
      updatedVia,
    };
    this.prefsHydrated = true;
    await this.persistPreferences();
    return this.getPreferences();
  }

  /**
   * Appends new locations to existing saved default locations without duplicates.
   */
  public async addDefaultLocations(
    locations: string[],
    updatedVia: string = "chat"
  ): Promise<NewsLocationPreferences> {
    const current = await this.getPreferences();
    return this.setDefaultLocations([...current.defaultLocations, ...locations], updatedVia);
  }

  /**
   * Clears saved default locations (resets to pan-India default).
   */
  public async clearDefaultLocations(updatedVia: string = "chat"): Promise<NewsLocationPreferences> {
    await this.getPreferences();
    this.prefs = {
      defaultLocations: [],
      resolvedSlugs: {},
      updatedAt: new Date().toISOString(),
      updatedVia,
    };
    this.prefsHydrated = true;
    await this.persistPreferences();
    return this.getPreferences();
  }

  private dedupeLocations(locations: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of locations) {
      const norm = normalizeKey(raw);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push(titleCase(norm));
    }
    return out.slice(0, 8);
  }

  /**
   * Parses natural-language Hinglish/English news requests into structured intent + X,Y,Z locations.
   */
  public parseNewsQuery(rawInput?: string): ParsedNewsQuery {
    const text = (rawInput || "").trim();
    const lower = text.toLowerCase();

    const wantsVideo = /\b(video|videos|clip|clips|mp4|reel|reels|watch)\b/i.test(lower);
    const wantsPublicApp = /\b(public\s*app|publicapp|local|zila|jila|district|gaon|gaav|shehar|mohalla)\b/i.test(lower);
    const wantsMixed = /\b(dono|both|local\s*(?:and|aur|\+)\s*national|national\s*(?:and|aur|\+)\s*local)\b/i.test(lower);
    const isTemporary =
      /\b(sirf\s*abhi|sirf\s*ek\s*baar|ek\s*baar|only\s*once|just\s*once|temporary|temp|bina\s*save|mat\s*save|don'?t\s*save)\b/i.test(
        lower
      );

    // Check explicit clear / show saved locations
    if (
      /\b(clear|reset|remove|delete|hata|hatao|bhool)\b/i.test(lower) &&
      /\b(location|locations|jagah|city|cities|district|default|saved)\b/i.test(lower)
    ) {
      return {
        mode: "clear",
        locations: [],
        isTemporary: false,
        wantsVideo,
        wantsPublicApp: true,
        wantsMixed,
        isGeneric: false,
      };
    }

    if (
      /\b(show|check|kya\s*hai|kaun\s*si|list|current|saved)\b/i.test(lower) &&
      /\b(location|locations|jagah|city|cities|district|default)\b/i.test(lower) &&
      !/\b(news|khabar|samachar|headlines|do|batao|dikhao|bhejo)\b/i.test(lower)
    ) {
      return {
        mode: "show",
        locations: [],
        isTemporary: false,
        wantsVideo,
        wantsPublicApp: true,
        wantsMixed,
        isGeneric: false,
      };
    }

    const isAdd =
      /\b(add|jod|jodo|shamil|include|aur\s*bhi|saath\s*me)\b/i.test(lower) &&
      /\b(location|jagah|city|district|news|khabar)\b/i.test(lower);
    const isExplicitSet =
      /\b(set|save|change|badal|badlo|update|fix|default)\b/i.test(lower) &&
      /\b(location|locations|jagah|city|cities|district|default|news|khabar)\b/i.test(lower);

    const locations = this.extractLocationsFromText(text);

    let mode: ParsedNewsQuery["mode"] = "fetch";
    if (isAdd && locations.length > 0) mode = "add";
    else if (isExplicitSet && locations.length > 0) mode = "set";

    // Detect if query is a pure category/topic (tech, sports, crypto, etc.) with no location
    let nonLocationTopic: string | undefined;
    if (locations.length === 0) {
      const cleanedTopic = lower
        .replace(
          /\b(public\s*app|publicapp|local|news|khabar|khabre|samachar|headlines|top\s*10|latest|aaj\s*ki|aaj|kal|taaza|taza|batao|dikhao|bhejo|sunao|do|de\s*do|video|clip|se|ki|ka|ke|me|mein|bhi|dono|both|national)\b/gi,
          " "
        )
        .replace(/\s+/g, " ")
        .trim();
      if (cleanedTopic && !NON_LOCATION_CATEGORIES.has(cleanedTopic)) {
        nonLocationTopic = cleanedTopic;
      } else if (
        /\b(sports|cricket|ipl|tech|technology|business|market|stock|crypto|bitcoin|entertainment|bollywood|science|health|world|international|politics|rajniti|rajneeti)\b/i.test(
          lower
        )
      ) {
        const m = lower.match(
          /\b(sports|cricket|ipl|tech|technology|business|market|stock|crypto|bitcoin|entertainment|bollywood|science|health|world|international|politics|rajniti|rajneeti)\b/i
        );
        nonLocationTopic = m?.[1];
      }
    }

    const isGeneric = locations.length === 0 && !nonLocationTopic;

    return {
      mode,
      locations,
      isTemporary,
      wantsVideo,
      wantsPublicApp,
      wantsMixed,
      isGeneric,
      nonLocationTopic,
    };
  }

  /**
   * Extracts one or more city/district/state names from text like "Patna, Gaya aur Ranchi ki news do".
   */
  public extractLocationsFromText(rawText: string): string[] {
    if (!rawText) return [];
    let working = rawText
      // Strip command prefixes & suffixes
      .replace(/^(?:friday|hey\s+friday|hi|hello|bhai|boss)[,\s]+/i, "")
      .replace(
        /\b(sirf\s*abhi(?:\s*ke\s*liye)?|abhi\s*ke\s*liye|sirf\s*ek\s*baar|ek\s*baar|only\s*once|just\s*once|temporary|temp|bina\s*save\s*kiye?|mat\s*save\s*karo)\b/gi,
        " "
      )
      .replace(
        /\b(public\s*app|publicapp|news|khabar|khabre|samachar|headlines|breaking|latest|top\s*\d*|update|updates|video|videos|clip|clips|mp4|reel|reels|local|national|zila|jila|district|state|location|locations|jagah|city|cities|default|set|save|saved|change|badal|badlo|jod|jodo|add|shamil|include|karo|kar\s*do|karein|batao|bataiye|dikhao|dikhaye|sunao|bhejo|do|de\s*do|chahiye|chahie|mujhe|mujhko|mere|apne|ab\s*se|ab|aaj|kal|today|yesterday|taaza|taza|bhi|dono|both|sirf|keval|only|just|hamesha|saath|please|pls|ki|ka|ke|se|me|mein|par|for|from|in|of|to|the)\b/gi,
        ","
      );

    // Split by commas, "aur", "and", "&", "+", "/"
    const parts = working
      .split(/[,&+/|]+|\b(?:aur|and|or|ya|or)\b/i)
      .map((p) => normalizeKey(p))
      .filter((p) => p.length >= 2 && !NON_LOCATION_CATEGORIES.has(p));

    // Also resolve against known directory keys if a phrase has trailing words
    const results: string[] = [];
    for (const part of parts) {
      // Ignore pure numbers like "10" or "5"
      if (/^\d+$/.test(part)) continue;
      // Limit single location token length to reasonable place names (1-3 words)
      const words = part.split(/\s+/).filter(Boolean);
      if (words.length >= 1 && words.length <= 3) {
        results.push(titleCase(part));
      }
    }

    return this.dedupeLocations(results);
  }

  private async fetchText(url: string, timeoutMs = MAX_REQUEST_TIMEOUT_MS): Promise<string | null> {
    if (!isSafePublicAppUrl(url)) return null;
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": DEFAULT_USER_AGENT,
          "Accept-Language": "hi-IN,hi;q=0.9,en-IN;q=0.8,en;q=0.7",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      return await res.text();
    } catch {
      return null;
    }
  }

  /**
   * Loads and caches Public App's district/state/city/tag sitemaps for accurate slug lookup.
   */
  public async ensureDirectoryLoaded(forceRefresh = false): Promise<SlugDirectory> {
    if (!forceRefresh && this.directory.loadedAt > 0 && Date.now() - this.directory.loadedAt < SITEMAP_CACHE_TTL_MS) {
      return this.directory;
    }

    const sitemaps: Array<{ url: string; kind: "district" | "state" | "city" | "tag" }> = [
      { url: `${PUBLIC_APP_ORIGIN}/district/sitemap.xml`, kind: "district" },
      { url: `${PUBLIC_APP_ORIGIN}/state/sitemap.xml`, kind: "state" },
      { url: `${PUBLIC_APP_ORIGIN}/city/sitemap.xml`, kind: "city" },
      { url: `${PUBLIC_APP_ORIGIN}/tag/sitemap.xml`, kind: "tag" },
    ];

    const newMap = new Map<string, { path: string; label: string; kind: "district" | "state" | "city" | "tag" }>();

    const fetched = await Promise.allSettled(sitemaps.map((s) => this.fetchText(s.url, 6000)));
    fetched.forEach((res, idx) => {
      if (res.status !== "fulfilled" || !res.value) return;
      const kind = sitemaps[idx].kind;
      const xml = res.value;
      const locs = xml.matchAll(/<loc>(https:\/\/public\.app(\/[^<]+))<\/loc>/g);
      for (const m of locs) {
        const relPath = m[2];
        const rawSlug = relPath.split("/").pop() || "";
        const norm = normalizeKey(rawSlug);
        if (!norm) continue;
        // Prefer district/state over city/tag when keys collide
        const existing = newMap.get(norm);
        if (!existing || (existing.kind === "tag" && kind !== "tag")) {
          newMap.set(norm, { path: relPath, label: titleCase(norm), kind });
        }
      }
    });

    if (newMap.size > 0) {
      this.directory = { slugMap: newMap, loadedAt: Date.now() };
    }
    return this.directory;
  }

  /**
   * Resolves a user-supplied place name (e.g. "Patna", "Bihar", "UP") to a validated public.app path.
   */
  public async resolveLocationPath(
    locationName: string
  ): Promise<{ path: string; label: string; kind: "district" | "state" | "city" | "tag" } | null> {
    const rawNorm = normalizeKey(locationName);
    if (!rawNorm) return null;
    const norm = STATE_ALIASES[rawNorm] || rawNorm;

    const dir = await this.ensureDirectoryLoaded();
    if (dir.slugMap.has(norm)) {
      return dir.slugMap.get(norm)!;
    }

    // Partial/prefix match inside directory
    for (const [key, val] of dir.slugMap.entries()) {
      if (key === norm || key.includes(norm) || (norm.length >= 4 && norm.includes(key))) {
        return val;
      }
    }

    // Safe fallback slug probe if sitemap could not be loaded (e.g. offline/restricted environment)
    const safeSlug = norm.replace(/[^a-z0-9\s-]/g, "").replace(/\s+/g, "-");
    if (!safeSlug) return null;
    return {
      path: `/district/news-in-${safeSlug}`,
      label: titleCase(norm),
      kind: "district",
    };
  }

  /**
   * Parses Schema.org JSON-LD blocks + Next.js RSC `initialNews` cards from a Public App page HTML.
   */
  public parsePageHtml(html: string, locationLabel?: string): PublicAppStory[] {
    const stories: PublicAppStory[] = [];
    const seenIds = new Set<string>();

    // 1. Parse JSON-LD ItemList (used heavily on /district/news-in-* and /city/news-in-*)
    const ldScripts = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    for (const m of ldScripts) {
      try {
        const parsed = JSON.parse(m[1]);
        const list = parsed?.mainEntity?.itemListElement;
        if (Array.isArray(list)) {
          for (const item of list) {
            const url = sanitizeHttpsUrl(item?.url);
            const title = typeof item?.name === "string" ? item.name.trim() : "";
            if (!url || !title || !isSafePublicAppUrl(url)) continue;
            const id = extractStoryIdFromUrl(url);
            if (seenIds.has(id)) continue;
            seenIds.add(id);
            stories.push({
              id,
              title,
              link: url,
              pubDate: new Date().toISOString(),
              location: locationLabel,
              source: locationLabel ? `Public App (${locationLabel})` : "Public App",
              sourceEngine: "public_app",
              sourceStamp: "Public App",
            });
          }
        }
      } catch {
        // Ignore malformed JSON-LD block
      }
    }

    // 2. Parse Next.js RSC payload (`self.__next_f.push`) for `initialNews` / `card_obj`
    const nextFMatches = html.matchAll(/self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g);
    for (const m of nextFMatches) {
      let decoded = m[1];
      try {
        decoded = JSON.parse('"' + m[1] + '"');
      } catch {
        // Use raw escaped slice if partial
      }

      const cardStarts = [...decoded.matchAll(/"id":"(sp_[a-zA-Z0-9]+)","card_obj":\{/g)];
      for (let i = 0; i < cardStarts.length; i++) {
        const startIdx = cardStarts[i].index ?? 0;
        const endIdx = i + 1 < cardStarts.length ? (cardStarts[i + 1].index ?? startIdx + 1500) : startIdx + 1500;
        const slice = decoded.slice(startIdx, Math.min(endIdx, startIdx + 1500));
        const id = cardStarts[i][1];
        if (!id || seenIds.has(id)) continue;

        const titleMatch = slice.match(/"title":"((?:[^"\\]|\\.)*)"/);
        const rawTitle = (titleMatch?.[1] || "").replace(/\\"/g, '"').trim();
        if (!rawTitle) continue;

        const shareImg = slice.match(/"share_image":"((?:[^"\\]|\\.)*)"/)?.[1];
        const thumbImg = slice.match(/"thumbnail_url":"((?:[^"\\]|\\.)*)"/)?.[1];
        const imageUrl = sanitizeHttpsUrl(shareImg || thumbImg);

        const byLine = (slice.match(/"by_line_with_link":"((?:[^"\\]|\\.)*)"/)?.[1] || "").replace(/\\"/g, '"').trim();
        const locFromByLine = byLine.split("|")[0]?.trim() || locationLabel;
        const dateFromByLine = byLine.split("|")[1]?.trim() || new Date().toISOString();

        seenIds.add(id);
        stories.push({
          id,
          title: rawTitle,
          link: `${PUBLIC_APP_ORIGIN}/video/${id}`,
          pubDate: dateFromByLine,
          imageUrl,
          location: locFromByLine,
          source: locFromByLine ? `Public App (${locFromByLine})` : "Public App",
          sourceEngine: "public_app",
          sourceStamp: "Public App",
        });
      }
    }

    return stories;
  }

  /**
   * Parses Google News XML sitemap (`https://public.app/news/sitemap-news.xml`) for real-time pan-India breaking stories.
   */
  public parseNewsSitemapXml(xml: string, keywordFilter?: string): PublicAppStory[] {
    const stories: PublicAppStory[] = [];
    const filterNorm = keywordFilter ? normalizeKey(keywordFilter) : "";
    const urlBlocks = xml.matchAll(/<url>([\s\S]*?)<\/url>/g);

    for (const block of urlBlocks) {
      const inner = block[1];
      const loc = inner.match(/<loc>(https:\/\/public\.app\/[^<]+)<\/loc>/)?.[1]?.trim();
      const rawTitle = inner.match(/<news:title>([\s\S]*?)<\/news:title>/)?.[1];
      const pubDate =
        inner.match(/<news:publication_date>([^<]+)<\/news:publication_date>/)?.[1]?.trim() ||
        inner.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ||
        "";
      const language = inner.match(/<news:language>([^<]+)<\/news:language>/)?.[1]?.trim() || "hi";

      if (!loc || !rawTitle || !isSafePublicAppUrl(loc)) continue;
      const title = decodeXmlEntities(rawTitle);
      if (!title) continue;

      if (filterNorm) {
        const normTitle = normalizeKey(title);
        const hintTokens = LATIN_TO_DEVANAGARI_HINTS[filterNorm] || [];
        const matches = normTitle.includes(filterNorm) || hintTokens.some((h) => title.includes(h));
        if (!matches) continue;
      }

      const cityPrefix = title.includes(":") ? title.split(":")[0].trim() : undefined;
      const id = extractStoryIdFromUrl(loc);
      stories.push({
        id,
        title,
        link: loc,
        pubDate,
        language,
        location: cityPrefix && cityPrefix.length <= 30 ? cityPrefix : undefined,
        source: cityPrefix && cityPrefix.length <= 30 ? `Public App (${cityPrefix})` : "Public App",
        sourceEngine: "public_app",
        sourceStamp: "Public App",
      });
    }

    // Sort newest first
    stories.sort((a, b) => (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
    return stories;
  }

  /**
   * Fetches full story details (articleBody, .mp4 video contentUrl, thumbnailUrl, exact location) from JSON-LD.
   */
  public async enrichStoryDetail(storyUrl: string): Promise<Partial<PublicAppStory>> {
    if (!isSafePublicAppUrl(storyUrl)) return {};
    const cached = this.storyCache.get(storyUrl);
    if (cached && Date.now() - cached.cachedAt < STORY_CACHE_TTL_MS) {
      return cached.detail;
    }

    const html = await this.fetchText(storyUrl, 5000);
    if (!html) return {};

    const detail: Partial<PublicAppStory> = {};
    const ldScripts = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    for (const m of ldScripts) {
      try {
        const obj = JSON.parse(m[1]);
        const type = obj?.["@type"];
        if (type === "VideoObject") {
          detail.videoUrl = sanitizeHttpsUrl(obj.contentUrl) || detail.videoUrl;
          const thumb = Array.isArray(obj.thumbnailUrl) ? obj.thumbnailUrl[0] : obj.thumbnailUrl;
          detail.imageUrl = sanitizeHttpsUrl(thumb) || detail.imageUrl;
          detail.pubDate = obj.datePublished || obj.uploadDate || detail.pubDate;
          detail.description = detail.description || obj.description;
          detail.language = obj.inLanguage || detail.language;
          if (obj.author?.name) detail.author = String(obj.author.name);
        } else if (type === "NewsArticle") {
          detail.description = obj.articleBody || detail.description;
          const img = Array.isArray(obj.image) ? obj.image[0] : obj.image;
          detail.imageUrl = sanitizeHttpsUrl(img) || detail.imageUrl;
          detail.pubDate = obj.datePublished || detail.pubDate;
          detail.language = obj.inLanguage || detail.language;
          if (obj.author?.name) detail.author = String(obj.author.name);
          const locality = obj.contentLocation?.address?.addressLocality || obj.contentLocation?.name;
          const region = obj.contentLocation?.address?.addressRegion;
          if (locality || region) {
            detail.location = [locality, region].filter(Boolean).join(", ");
          }
        }
      } catch {
        // Ignore malformed JSON-LD
      }
    }

    this.storyCache.set(storyUrl, { detail, cachedAt: Date.now() });
    return detail;
  }

  /**
   * Fetches latest stories for a single location (cached 3m), with automatic sitemap-news fallback.
   */
  public async fetchLocationNews(locationName: string, limit = 5, enrichTop = 3): Promise<PublicAppStory[]> {
    const resolved = await this.resolveLocationPath(locationName);
    const cacheKey = resolved ? resolved.path : `kw:${normalizeKey(locationName)}`;

    let stories: PublicAppStory[] | null = null;
    const cached = this.feedCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < FEED_CACHE_TTL_MS) {
      stories = cached.stories;
    }

    if (!stories) {
      if (resolved) {
        const html = await this.fetchText(`${PUBLIC_APP_ORIGIN}${resolved.path}`);
        if (html) {
          stories = this.parsePageHtml(html, resolved.label);
        }
      }

      if (!stories || stories.length === 0) {
        const xml = await this.fetchText(`${PUBLIC_APP_ORIGIN}/news/sitemap-news.xml`);
        if (xml) {
          stories = this.parseNewsSitemapXml(xml, locationName);
        }
      }

      stories = stories || [];
      if (stories.length > 0) {
        this.feedCache.set(cacheKey, { stories, cachedAt: Date.now() });
      }
    }

    const sliced = stories.slice(0, limit).map((s) => ({ ...s }));
    if (enrichTop > 0 && sliced.length > 0) {
      const toEnrich = sliced.slice(0, Math.min(enrichTop, sliced.length));
      const details = await Promise.allSettled(toEnrich.map((s) => this.enrichStoryDetail(s.link)));
      details.forEach((d, idx) => {
        if (d.status === "fulfilled" && d.value) {
          Object.assign(sliced[idx], {
            description: d.value.description || sliced[idx].description,
            videoUrl: d.value.videoUrl || sliced[idx].videoUrl,
            imageUrl: d.value.imageUrl || sliced[idx].imageUrl,
            pubDate: d.value.pubDate || sliced[idx].pubDate,
            location: d.value.location || sliced[idx].location,
            author: d.value.author || sliced[idx].author,
            language: d.value.language || sliced[idx].language,
          });
        }
      });
    }

    return sliced;
  }

  /**
   * Fetches pan-India live breaking stories directly from `sitemap-news.xml`.
   */
  public async fetchLatestBreakingNews(limit = 10, enrichTop = 3, keywordFilter?: string): Promise<PublicAppStory[]> {
    const cacheKey = `breaking:${normalizeKey(keywordFilter || "all")}`;
    let stories: PublicAppStory[] | null = null;
    const cached = this.feedCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < FEED_CACHE_TTL_MS) {
      stories = cached.stories;
    }

    if (!stories) {
      const xml = await this.fetchText(`${PUBLIC_APP_ORIGIN}/news/sitemap-news.xml`);
      stories = xml ? this.parseNewsSitemapXml(xml, keywordFilter) : [];
      if (stories.length > 0) {
        this.feedCache.set(cacheKey, { stories, cachedAt: Date.now() });
      }
    }

    const sliced = stories.slice(0, limit).map((s) => ({ ...s }));
    if (enrichTop > 0 && sliced.length > 0) {
      const toEnrich = sliced.slice(0, Math.min(enrichTop, sliced.length));
      const details = await Promise.allSettled(toEnrich.map((s) => this.enrichStoryDetail(s.link)));
      details.forEach((d, idx) => {
        if (d.status === "fulfilled" && d.value) {
          Object.assign(sliced[idx], {
            description: d.value.description || sliced[idx].description,
            videoUrl: d.value.videoUrl || sliced[idx].videoUrl,
            imageUrl: d.value.imageUrl || sliced[idx].imageUrl,
            location: d.value.location || sliced[idx].location,
            author: d.value.author || sliced[idx].author,
          });
        }
      });
    }
    return sliced;
  }

  /**
   * Fetches and interleaves stories across multiple X, Y, Z locations evenly.
   */
  public async fetchMultiLocationNews(
    locations: string[],
    totalLimit = 10,
    enrichVideos = false
  ): Promise<PublicAppStory[]> {
    const cleanLocs = this.dedupeLocations(locations);
    if (cleanLocs.length === 0) {
      return this.fetchLatestBreakingNews(totalLimit, enrichVideos ? 3 : 2);
    }

    const perLocLimit = Math.max(2, Math.ceil(totalLimit / cleanLocs.length) + 1);
    const enrichPerLoc = enrichVideos ? 2 : 1;

    const results = await Promise.allSettled(
      cleanLocs.map((loc) => this.fetchLocationNews(loc, perLocLimit, enrichPerLoc))
    );

    // Round-robin merge across X, Y, Z so every location is represented
    const buckets: PublicAppStory[][] = results.map((r) => (r.status === "fulfilled" ? r.value : []));
    const merged: PublicAppStory[] = [];
    const seen = new Set<string>();
    let round = 0;

    while (merged.length < totalLimit) {
      let addedInRound = false;
      for (const bucket of buckets) {
        if (round < bucket.length && merged.length < totalLimit) {
          const item = bucket[round];
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
          addedInRound = true;
        }
      }
      if (!addedInRound) break;
      round++;
    }

    return merged;
  }

  /**
   * Clears in-memory caches (useful for testing).
   */
  public resetCacheForTests(): void {
    this.directory = { slugMap: new Map(), loadedAt: 0 };
    this.feedCache.clear();
    this.storyCache.clear();
    this.prefsHydrated = false;
    this.prefs = { defaultLocations: [], resolvedSlugs: {}, updatedAt: "" };
  }
}

export const publicAppNewsService = new PublicAppNewsService();
