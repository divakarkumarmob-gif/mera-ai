import { publicAppNewsService } from "./publicAppNewsService";

const PUBLIC_APP_ORIGIN = "https://public.app";
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const SITEMAP_TTL_MS = 24 * 60 * 60 * 1000;
const UTILITY_CACHE_TTL_MS = 15 * 60 * 1000;

export type PublicAppUtilityType =
  | "fuel"
  | "gold_silver"
  | "mandi"
  | "panchang"
  | "rashifal"
  | "electricity"
  | "jobs"
  | "schemes";

export interface PublicAppUtilityResult {
  success: boolean;
  utility: PublicAppUtilityType;
  location?: string;
  title: string;
  url: string;
  sourceEngine: "public_app";
  sourceStamp: string;
  data: Record<string, any>;
  message: string;
}

const RASHI_MAP: Record<string, { slug: string; hi: string; en: string }> = {
  aries: { slug: "aries", hi: "मेष", en: "Aries" },
  mesh: { slug: "aries", hi: "मेष", en: "Aries" },
  mesha: { slug: "aries", hi: "मेष", en: "Aries" },
  मेष: { slug: "aries", hi: "मेष", en: "Aries" },
  taurus: { slug: "taurus", hi: "वृषभ", en: "Taurus" },
  vrishabh: { slug: "taurus", hi: "वृषभ", en: "Taurus" },
  vrishabha: { slug: "taurus", hi: "वृषभ", en: "Taurus" },
  वृषभ: { slug: "taurus", hi: "वृषभ", en: "Taurus" },
  gemini: { slug: "gemini", hi: "मिथुन", en: "Gemini" },
  mithun: { slug: "gemini", hi: "मिथुन", en: "Gemini" },
  मिथुन: { slug: "gemini", hi: "मिथुन", en: "Gemini" },
  cancer: { slug: "cancer", hi: "कर्क", en: "Cancer" },
  kark: { slug: "cancer", hi: "कर्क", en: "Cancer" },
  karka: { slug: "cancer", hi: "कर्क", en: "Cancer" },
  कर्क: { slug: "cancer", hi: "कर्क", en: "Cancer" },
  leo: { slug: "leo", hi: "सिंह", en: "Leo" },
  singh: { slug: "leo", hi: "सिंह", en: "Leo" },
  simha: { slug: "leo", hi: "सिंह", en: "Leo" },
  सिंह: { slug: "leo", hi: "सिंह", en: "Leo" },
  virgo: { slug: "virgo", hi: "कन्या", en: "Virgo" },
  kanya: { slug: "virgo", hi: "कन्या", en: "Virgo" },
  कन्या: { slug: "virgo", hi: "कन्या", en: "Virgo" },
  libra: { slug: "libra", hi: "तुला", en: "Libra" },
  tula: { slug: "libra", hi: "तुला", en: "Libra" },
  तुला: { slug: "libra", hi: "तुला", en: "Libra" },
  scorpio: { slug: "scorpio", hi: "वृश्चिक", en: "Scorpio" },
  vrishchik: { slug: "scorpio", hi: "वृश्चिक", en: "Scorpio" },
  वृश्चिक: { slug: "scorpio", hi: "वृश्चिक", en: "Scorpio" },
  sagittarius: { slug: "sagittarius", hi: "धनु", en: "Sagittarius" },
  dhanu: { slug: "sagittarius", hi: "धनु", en: "Sagittarius" },
  धनु: { slug: "sagittarius", hi: "धनु", en: "Sagittarius" },
  capricorn: { slug: "capricorn", hi: "मकर", en: "Capricorn" },
  makar: { slug: "capricorn", hi: "मकर", en: "Capricorn" },
  मकर: { slug: "capricorn", hi: "मकर", en: "Capricorn" },
  aquarius: { slug: "aquarius", hi: "कुंभ", en: "Aquarius" },
  kumbh: { slug: "aquarius", hi: "कुंभ", en: "Aquarius" },
  kumbha: { slug: "aquarius", hi: "कुंभ", en: "Aquarius" },
  कुंभ: { slug: "aquarius", hi: "कुंभ", en: "Aquarius" },
  pisces: { slug: "pisces", hi: "मीन", en: "Pisces" },
  meen: { slug: "pisces", hi: "मीन", en: "Pisces" },
  meena: { slug: "pisces", hi: "मीन", en: "Pisces" },
  मीन: { slug: "pisces", hi: "मीन", en: "Pisces" },
};

const COMMODITY_HINTS: Record<string, string> = {
  alu: "potato",
  aloo: "potato",
  pyaz: "onion",
  pyaj: "onion",
  tamatar: "tomato",
  seb: "apple",
  kela: "banana",
  aam: "mango",
  chawal: "rice",
  gehun: "wheat",
  gehu: "wheat",
  gobhi: "cauliflower",
  bhindi: "bhindi",
  adrak: "ginger",
  lahsun: "garlic",
  mirch: "chilli",
  murga: "chicken",
  anda: "egg",
};

function isSafePublicAppUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === "https:" && u.hostname === "public.app";
  } catch {
    return false;
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function htmlToCleanText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withoutScripts).replace(/\s+/g, " ").trim();
}

function extractJsonLdList(html: string): any[] {
  const out: any[] = [];
  const matches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of matches) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // ignore malformed block
    }
  }
  return out;
}

function normToken(s: string): string {
  return s
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

class PublicAppUtilitiesService {
  private sitemapCache = new Map<string, { urls: string[]; loadedAt: number }>();
  private resultCache = new Map<string, { value: PublicAppUtilityResult; cachedAt: number }>();

  private async fetchText(url: string, timeoutMs = 8000): Promise<string | null> {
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

  private async getSitemapUrls(sitemapPath: string): Promise<string[]> {
    const cached = this.sitemapCache.get(sitemapPath);
    if (cached && Date.now() - cached.loadedAt < SITEMAP_TTL_MS) {
      return cached.urls;
    }
    const xml = await this.fetchText(`${PUBLIC_APP_ORIGIN}${sitemapPath}`, 9000);
    if (!xml) return [];
    const urls: string[] = [];
    const matches = xml.matchAll(/<loc>(https:\/\/public\.app[^<]+)<\/loc>/g);
    for (const m of matches) {
      if (isSafePublicAppUrl(m[1])) urls.push(m[1]);
    }
    if (urls.length > 0) {
      this.sitemapCache.set(sitemapPath, { urls, loadedAt: Date.now() });
    }
    return urls;
  }

  private async resolveDefaultLocation(location?: string): Promise<string> {
    const trimmed = (location || "").trim();
    if (trimmed) return trimmed;
    const prefs = await publicAppNewsService.getPreferences();
    return prefs.defaultLocations[0] || "Patna";
  }

  private findBestSitemapUrl(urls: string[], location: string, requiredPrefix?: string): string | null {
    const locSlug = normToken(location).replace(/\s+/g, "-");
    const locPlain = normToken(location);
    const pool = requiredPrefix ? urls.filter((u) => u.includes(requiredPrefix)) : urls;
    if (pool.length === 0) return null;

    // 1. Exact trailing segment or city segment match (prefer deepest/most specific latest date)
    const exactMatches = pool.filter((u) => {
      const parts = u.replace(PUBLIC_APP_ORIGIN, "").split("/").filter(Boolean);
      return parts.some((p) => p.toLowerCase() === locSlug || normToken(p) === locPlain);
    });
    if (exactMatches.length > 0) {
      // Sort descending so newest date URLs (e.g. 2026-12-18) come first
      exactMatches.sort((a, b) => b.localeCompare(a));
      return exactMatches[0];
    }

    // 2. Partial substring match
    const partial = pool.filter((u) => u.toLowerCase().includes(locSlug));
    if (partial.length > 0) {
      partial.sort((a, b) => b.localeCompare(a));
      return partial[0];
    }

    return null;
  }

  /**
   * 1. District-wise Petrol / Diesel / CNG / LPG Prices
   */
  public async getFuelRates(
    location?: string,
    fuelType: "petrol" | "diesel" | "cng" | "lpg" | "all" = "petrol"
  ): Promise<PublicAppUtilityResult> {
    const loc = await this.resolveDefaultLocation(location);
    const slugMap: Record<string, string> = {
      petrol: "petrol_prices",
      diesel: "diesel_prices",
      cng: "cng_prices",
      lpg: "lpg_prices",
    };
    const fuelSlug = slugMap[fuelType === "all" ? "petrol" : fuelType] || "petrol_prices";
    const cacheKey = `fuel:${fuelSlug}:${normToken(loc)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/fuel/sitemap.xml");
    const targetUrl =
      this.findBestSitemapUrl(urls, loc, `/fuel/${fuelSlug}/`) ||
      `${PUBLIC_APP_ORIGIN}/fuel/${fuelSlug}/${normToken(loc).replace(/\s+/g, "-")}`;

    const html = await this.fetchText(targetUrl);
    if (!html) {
      return {
        success: false,
        utility: "fuel",
        location: loc,
        title: `Fuel Price (${loc})`,
        url: targetUrl,
        sourceEngine: "public_app",
        sourceStamp: "Public App",
        data: {},
        message: `${loc} ke liye Public App fuel rate fetch nahi ho paya.`,
      };
    }

    const clean = htmlToCleanText(html);
    const ldList = extractJsonLdList(html);
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const priceMatch =
      clean.match(/Today's price\s*₹\s*([0-9.,]+)\s*per\s*([a-zA-Z]+)/i) ||
      clean.match(/₹\s*([0-9.,]+)\s*(?:per|प्रति)\s*(?:litre|लीटर|kg|cylinder)/i);
    const dailyChange = clean.match(/Daily Change\s*([+-]?[0-9.]+%)/i)?.[1];
    const weeklyChange = clean.match(/Weekly Change\s*([+-]?[0-9.]+%)/i)?.[1];
    const insight = clean.match(/Today's fuel price insight\s*(.{20,240})/i)?.[1]?.trim();

    const priceStr = priceMatch ? `₹${priceMatch[1]} / ${priceMatch[2] || "litre"}` : undefined;
    const fuelLabel = fuelType === "all" ? "Petrol" : fuelType.toUpperCase();
    const title = webPage.name || `${fuelLabel} Price in ${loc}`;

    const lines = [
      `⛽ **${title}**`,
      priceStr ? `• **Rate:** ${priceStr}` : "• District page par latest rate available hai",
      dailyChange ? `• **Daily Change:** ${dailyChange}${weeklyChange ? ` | **Weekly:** ${weeklyChange}` : ""}` : null,
      insight ? `• **Insight:** ${insight}` : null,
      `📍 ${loc} | 🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ].filter(Boolean);

    const result: PublicAppUtilityResult = {
      success: Boolean(priceStr || webPage.name),
      utility: "fuel",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { price: priceStr, dailyChange, weeklyChange, insight, fuelType: fuelLabel },
      message: lines.join("\n"),
    };
    if (result.success) this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 2. District-wise Gold & Silver Rates
   */
  public async getGoldSilverRates(
    location?: string,
    metal: "gold" | "silver" | "both" = "gold"
  ): Promise<PublicAppUtilityResult> {
    const loc = await this.resolveDefaultLocation(location);
    const metalSlug = metal === "silver" ? "silver-price" : "gold-price";
    const cacheKey = `metal:${metalSlug}:${normToken(loc)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/gold-silver-prices/sitemap.xml");
    const targetUrl =
      this.findBestSitemapUrl(urls, loc, `/gold-silver-prices/${metalSlug}/`) ||
      `${PUBLIC_APP_ORIGIN}/gold-silver-prices/${metalSlug}/${normToken(loc).replace(/\s+/g, "-")}`;

    const html = await this.fetchText(targetUrl);
    if (!html) {
      return {
        success: false,
        utility: "gold_silver",
        location: loc,
        title: `Gold/Silver Price (${loc})`,
        url: targetUrl,
        sourceEngine: "public_app",
        sourceStamp: "Public App",
        data: {},
        message: `${loc} ke liye Public App gold/silver rate fetch nahi ho paya.`,
      };
    }

    const clean = htmlToCleanText(html);
    const ldList = extractJsonLdList(html);
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const rateMatch =
      clean.match(/([0-9,]{4,9}(?:\.[0-9]+)?)\s*₹\s*\/\s*(10gm|kg|1gm|gram)/i) ||
      clean.match(/₹\s*([0-9,]{4,9}(?:\.[0-9]+)?)\s*(?:\/|per)\s*(10\s*gm|10\s*gram|kg)/i);
    const unit = rateMatch?.[2] || (metal === "silver" ? "kg" : "10gm");
    const priceStr = rateMatch ? `₹${rateMatch[1]} / ${unit}` : undefined;
    const title = webPage.name || `${metal === "silver" ? "Silver" : "Gold"} Rate in ${loc}`;

    const lines = [
      `🪙 **${title}**`,
      priceStr ? `• **Rate:** ${priceStr}` : null,
      webPage.description ? `• ${webPage.description}` : null,
      `📍 ${loc} | 🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ].filter(Boolean);

    const result: PublicAppUtilityResult = {
      success: Boolean(priceStr || webPage.name),
      utility: "gold_silver",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { price: priceStr, metal, description: webPage.description },
      message: lines.join("\n"),
    };
    if (result.success) this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 3. Mandi / Commodity Rates (Fruits, Vegetables, Grains, Poultry)
   */
  public async getCommodityMandiPrice(itemQuery: string, location?: string): Promise<PublicAppUtilityResult> {
    const rawItem = normToken(itemQuery || "potato");
    const mappedItem = COMMODITY_HINTS[rawItem] || rawItem;
    const itemSlug = mappedItem.replace(/\s+/g, "_");
    const loc = location ? await this.resolveDefaultLocation(location) : undefined;
    const cacheKey = `mandi:${itemSlug}:${loc ? normToken(loc) : "india"}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/commodities/sitemap.xml");
    let targetUrl: string | null = null;
    if (loc) {
      const locSlug = normToken(loc).replace(/\s+/g, "-");
      targetUrl =
        urls.find((u) => u.includes(itemSlug) && u.toLowerCase().includes(locSlug)) ||
        urls.find((u) => u.includes(itemSlug)) ||
        null;
    } else {
      targetUrl = urls.find((u) => u.includes(itemSlug)) || null;
    }
    targetUrl = targetUrl || `${PUBLIC_APP_ORIGIN}/commodities`;

    const html = await this.fetchText(targetUrl);
    const clean = html ? htmlToCleanText(html) : "";
    const ldList = html ? extractJsonLdList(html) : [];
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const priceMatch = clean.match(/₹\s*([0-9,]+(?:\.[0-9]+)?)\s*(?:\/|per)\s*(kg|quintal|dozen|piece)/i);

    const title = webPage.name || `Mandi Rate: ${itemQuery}`;
    const lines = [
      `🥬 **${title}**`,
      priceMatch ? `• **Rate:** ₹${priceMatch[1]} / ${priceMatch[2]}` : null,
      webPage.description ? `• ${webPage.description}` : null,
      `${loc ? `📍 ${loc} | ` : ""}🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ].filter(Boolean);

    const result: PublicAppUtilityResult = {
      success: Boolean(html),
      utility: "mandi",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { item: itemQuery, price: priceMatch ? `₹${priceMatch[1]}/${priceMatch[2]}` : undefined },
      message: lines.join("\n"),
    };
    if (result.success) this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 4. Daily Panchang (Tithi, Nakshatra, Muhurat)
   */
  public async getPanchang(location?: string): Promise<PublicAppUtilityResult> {
    const loc = await this.resolveDefaultLocation(location);
    const cacheKey = `panchang:${normToken(loc)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/panchang/sitemap.xml");
    const targetUrl = this.findBestSitemapUrl(urls, loc) || `${PUBLIC_APP_ORIGIN}/panchang`;
    const html = await this.fetchText(targetUrl);
    if (!html) {
      return {
        success: false,
        utility: "panchang",
        location: loc,
        title: `Panchang (${loc})`,
        url: targetUrl,
        sourceEngine: "public_app",
        sourceStamp: "Public App",
        data: {},
        message: `${loc} ka Panchang fetch nahi ho paya.`,
      };
    }

    const clean = htmlToCleanText(html);
    const ldList = extractJsonLdList(html);
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const samvatSnippet = clean.match(/(\d+,\s*[\p{L}\p{M}\s]+पक्ष[^।]{0,120}?)(?=दैनिक उपवास|$)/u)?.[1]?.trim();
    const vratRaw = clean.match(/दैनिक उपवास और त्यौहार\s*([^।]{3,150})/u)?.[1]?.trim();
    const title = webPage.name || `आज का पंचांग (${loc})`;

    const lines = [
      `🕉️ **${title}**`,
      samvatSnippet ? `• ${samvatSnippet}` : webPage.description ? `• ${webPage.description}` : null,
      vratRaw ? `• **व्रत/त्यौहार:** ${vratRaw}` : null,
      `📍 ${loc} | 🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ].filter(Boolean);

    const result: PublicAppUtilityResult = {
      success: true,
      utility: "panchang",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { summary: samvatSnippet || webPage.description, festivalNote: vratRaw },
      message: lines.join("\n"),
    };
    this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 5. Daily Rashifal (Hindi Horoscope for all 12 Zodiac Signs)
   */
  public async getRashifal(signInput: string): Promise<PublicAppUtilityResult> {
    const norm = normToken(signInput || "aries");
    const rashi = RASHI_MAP[norm] || RASHI_MAP[signInput.trim()] || { slug: "aries", hi: "मेष", en: "Aries" };
    const cacheKey = `rashifal:${rashi.slug}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const targetUrl = `${PUBLIC_APP_ORIGIN}/rashifal/${rashi.slug}`;
    const html = await this.fetchText(targetUrl);
    if (!html) {
      return {
        success: false,
        utility: "rashifal",
        title: `${rashi.hi} (${rashi.en}) राशिफल`,
        url: targetUrl,
        sourceEngine: "public_app",
        sourceStamp: "Public App",
        data: {},
        message: `${rashi.hi} राशिफल fetch nahi ho paya.`,
      };
    }

    const clean = htmlToCleanText(html);
    const ldList = extractJsonLdList(html);
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const luckyNumber = clean.match(/भाग्यशाली अंक:\s*([^\s]+)/)?.[1];
    const luckyColor = clean.match(/भाग्यशाली रंग:\s*([^\s]+)/)?.[1];
    const description = String(webPage.description || "").replace(/\s+/g, " ").trim();
    const title = webPage.name || `${rashi.hi} (${rashi.en}) राशिफल`;

    const lines = [
      `🔮 **${title}**`,
      luckyNumber || luckyColor
        ? `• **शुभ अंक:** ${luckyNumber || "-"} | **शुभ रंग:** ${luckyColor || "-"}`
        : null,
      description ? `• ${description}` : null,
      `🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ].filter(Boolean);

    const result: PublicAppUtilityResult = {
      success: true,
      utility: "rashifal",
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { sign: rashi.en, signHi: rashi.hi, luckyNumber, luckyColor, description },
      message: lines.join("\n"),
    };
    this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 6. District-wise Electricity Outage / Bijli Updates
   */
  public async getElectricityUpdates(location?: string): Promise<PublicAppUtilityResult> {
    const loc = await this.resolveDefaultLocation(location);
    const cacheKey = `elec:${normToken(loc)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/electricity-updates/sitemap.xml");
    const targetUrl = this.findBestSitemapUrl(urls, loc) || `${PUBLIC_APP_ORIGIN}/electricity-updates`;
    const html = await this.fetchText(targetUrl);
    if (!html) {
      return {
        success: false,
        utility: "electricity",
        location: loc,
        title: `Electricity Updates (${loc})`,
        url: targetUrl,
        sourceEngine: "public_app",
        sourceStamp: "Public App",
        data: {},
        message: `${loc} ke liye bijli outage updates fetch nahi ho paye.`,
      };
    }

    const clean = htmlToCleanText(html);
    const ldList = extractJsonLdList(html);
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const noOutage = /No electricity outage updates available/i.test(clean);
    const summary = noOutage
      ? "Aaj is district ke liye koi scheduled power cut update report nahi hai."
      : webPage.description || "District electricity outage updates available hain.";
    const title = webPage.name || `Electricity Updates (${loc})`;

    const lines = [
      `⚡ **${title}**`,
      `• ${summary}`,
      `📍 ${loc} | 🏷️ Source: Public App`,
      `🔗 ${targetUrl}`,
    ];

    const result: PublicAppUtilityResult = {
      success: true,
      utility: "electricity",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { summary, hasOutage: !noOutage },
      message: lines.join("\n"),
    };
    this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 7. District-wise Jobs (Private & Govt)
   */
  public async getDistrictJobs(location?: string): Promise<PublicAppUtilityResult> {
    const loc = await this.resolveDefaultLocation(location);
    const cacheKey = `jobs:${normToken(loc)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/jobs/sitemap.xml");
    const targetUrl = this.findBestSitemapUrl(urls, loc) || `${PUBLIC_APP_ORIGIN}/jobs`;
    const html = await this.fetchText(targetUrl);
    const ldList = html ? extractJsonLdList(html) : [];
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const title = webPage.name || `Jobs in ${loc}`;

    const result: PublicAppUtilityResult = {
      success: Boolean(html),
      utility: "jobs",
      location: loc,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { description: webPage.description },
      message: [
        `💼 **${title}**`,
        webPage.description ? `• ${webPage.description}` : null,
        `📍 ${loc} | 🏷️ Source: Public App`,
        `🔗 ${targetUrl}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
    if (result.success) this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * 8. Government Schemes Directory (Central & State)
   */
  public async getGovtSchemes(stateOrScope?: string): Promise<PublicAppUtilityResult> {
    const scope = (stateOrScope || "central").trim();
    const cacheKey = `schemes:${normToken(scope)}`;
    const cached = this.resultCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < UTILITY_CACHE_TTL_MS) return cached.value;

    const urls = await this.getSitemapUrls("/government-schemes/sitemap.xml");
    const targetUrl = this.findBestSitemapUrl(urls, scope) || `${PUBLIC_APP_ORIGIN}/government-schemes/central`;
    const html = await this.fetchText(targetUrl);
    const ldList = html ? extractJsonLdList(html) : [];
    const webPage = ldList.find((x) => x?.["@type"] === "WebPage") || {};
    const clean = html ? htmlToCleanText(html) : "";
    const deptMatches = [...clean.matchAll(/([A-Za-z0-9 &]+?)\s+(\d+)\s+schemes/gi)]
      .slice(0, 5)
      .map((m) => `${m[1].trim()} (${m[2]} schemes)`);

    const title = webPage.name || `Government Schemes (${scope})`;
    const result: PublicAppUtilityResult = {
      success: Boolean(html),
      utility: "schemes",
      location: scope,
      title,
      url: targetUrl,
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { departments: deptMatches },
      message: [
        `🏛️ **${title}**`,
        deptMatches.length > 0 ? deptMatches.map((d) => `• ${d}`).join("\n") : webPage.description || null,
        `🏷️ Source: Public App`,
        `🔗 ${targetUrl}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
    if (result.success) this.resultCache.set(cacheKey, { value: result, cachedAt: Date.now() });
    return result;
  }

  /**
   * Unified Dispatcher across all 8 Public App utilities.
   */
  public async queryUtility(
    utilityType: PublicAppUtilityType | string,
    locationOrQuery?: string,
    subType?: string
  ): Promise<PublicAppUtilityResult> {
    const t = String(utilityType || "").toLowerCase().trim();
    if (/fuel|petrol|diesel|cng|lpg/.test(t)) {
      const ft = subType
        ? /diesel/i.test(subType)
          ? "diesel"
          : /cng/i.test(subType)
            ? "cng"
            : /lpg|gas/i.test(subType)
              ? "lpg"
              : "petrol"
        : /diesel/.test(t)
          ? "diesel"
          : /cng/.test(t)
            ? "cng"
            : /lpg|gas/.test(t)
              ? "lpg"
              : "petrol";
      return this.getFuelRates(locationOrQuery, ft);
    }
    if (/gold|silver|sona|chandi|bullion/.test(t)) {
      const metal = subType
        ? /silver|chandi/i.test(subType)
          ? "silver"
          : "gold"
        : /^silver$|chandi/i.test(t)
          ? "silver"
          : "gold";
      return this.getGoldSilverRates(locationOrQuery, metal);
    }
    if (/mandi|commodit|sabzi|vegetable|fruit|grain/.test(t)) {
      return this.getCommodityMandiPrice(subType || locationOrQuery || "potato", subType ? locationOrQuery : undefined);
    }
    if (/panchang|tithi|muhurat|nakshatra/.test(t)) {
      return this.getPanchang(locationOrQuery);
    }
    if (/rashifal|horoscope|zodiac|rashi/.test(t)) {
      return this.getRashifal(locationOrQuery || subType || "aries");
    }
    if (/electric|bijli|power|outage/.test(t)) {
      return this.getElectricityUpdates(locationOrQuery);
    }
    if (/job|vacancy|naukri|rozgar/.test(t)) {
      return this.getDistrictJobs(locationOrQuery);
    }
    if (/scheme|yojana/.test(t)) {
      return this.getGovtSchemes(locationOrQuery);
    }
    return this.getFuelRates(locationOrQuery, "petrol");
  }

  public resetCacheForTests(): void {
    this.sitemapCache.clear();
    this.resultCache.clear();
  }
}

export const publicAppUtilitiesService = new PublicAppUtilitiesService();
