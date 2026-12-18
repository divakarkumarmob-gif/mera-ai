import { publicAppNewsService, PublicAppStory } from "./publicAppNewsService";

export type NewsEngineType = "newsdata_io" | "google_news_live" | "newsapi_org" | "public_app" | "hybrid";

export interface NewsArticle {
  title: string;
  link: string;
  source: string;
  sourceIcon?: string;
  pubDate: string;
  description?: string;
  content?: string;
  imageUrl?: string;
  videoUrl?: string;
  location?: string;
  sourceEngine?: NewsEngineType;
  sourceStamp?: string;
  category?: string[];
  country?: string[];
  language?: string;
  sentiment?: "positive" | "negative" | "neutral" | string;
  sentimentStats?: {
    positive?: number;
    neutral?: number;
    negative?: number;
  };
}

export interface NewsResult {
  success: boolean;
  totalResults: number;
  category?: string;
  topic?: string;
  articles: NewsArticle[];
  sourceEngine: NewsEngineType;
  savedLocations?: string[];
  wantsVideo?: boolean;
  nextPage?: string;
  message: string;
}

export interface CryptoNewsResult {
  success: boolean;
  coin?: string;
  articles: NewsArticle[];
  message: string;
}

export interface NewsSourcesResult {
  success: boolean;
  totalSources: number;
  sources: {
    id: string;
    name: string;
    url: string;
    category?: string;
    country?: string;
    language?: string;
  }[];
  message: string;
}

export class NewsService {
  private baseUrl = "https://newsdata.io/api/1";

  private getApiKey(): string | undefined {
    return (
      process.env.NEWSDATA_API_KEY ||
      process.env.NEWS_DATA_API_KEY ||
      process.env.NEWSDATA_KEY ||
      process.env.NEWS_API_KEY
    );
  }

  /**
   * Formats normalized news articles with explicit per-item source stamps.
   */
  private formatNewsMessage(
    heading: string,
    articles: NewsArticle[],
    maxDisplay: number = 6,
    bannerNote?: string
  ): string {
    let msg = bannerNote ? `${bannerNote}\n\n${heading}\n\n` : `${heading}\n\n`;
    articles.slice(0, maxDisplay).forEach((a, idx) => {
      const stamp = a.sourceStamp || this.buildSourceStamp(a.sourceEngine, a.source, a.location);
      const metaParts = [
        a.location ? `📍 ${a.location}` : null,
        a.pubDate ? `⏱️ ${a.pubDate}` : null,
        `🏷️ Source: ${stamp}`,
      ].filter(Boolean);
      msg += `${idx + 1}. **${a.title}**\n   ${metaParts.join(" | ")}\n`;
      if (a.link) {
        msg += `   🔗 ${a.link}\n`;
      }
    });
    return msg.trim();
  }

  private buildSourceStamp(engine?: NewsEngineType, publisher?: string, location?: string): string {
    if (engine === "public_app") {
      return location ? `Public App (${location})` : "Public App";
    }
    if (engine === "newsdata_io") {
      return publisher ? `NewsData.io • ${publisher}` : "NewsData.io";
    }
    if (engine === "newsapi_org") {
      return publisher ? `NewsAPI.org • ${publisher}` : "NewsAPI.org";
    }
    return publisher && publisher !== "Google News" ? `Google News • ${publisher}` : "Google News";
  }

  private mapPublicStoryToArticle(s: PublicAppStory): NewsArticle {
    return {
      title: s.title,
      link: s.link,
      source: s.source,
      pubDate: s.pubDate,
      description: s.description,
      imageUrl: s.imageUrl,
      videoUrl: s.videoUrl,
      location: s.location,
      language: s.language,
      sourceEngine: "public_app",
      sourceStamp: s.sourceStamp || "Public App",
      sentiment: "neutral",
    };
  }

  /**
   * 1. Real-Time Latest Breaking News (Multi-Engine: Auto / Public App / Google News / NewsData.io / NewsAPI.org)
   */
  public async getLatestNews(
    topicOrQuery?: string,
    category?: string,
    country: string = "in",
    language: string = "en",
    count: number = 10,
    engine: "auto" | "newsdata" | "newsapi" | "google" | "public_app" | "hybrid" = "auto",
    options?: { channel?: string; skipAutoSave?: boolean }
  ): Promise<NewsResult> {
    let rawQ = (topicOrQuery || "").trim();
    let selectedEngine = engine;

    // Detect voice/chat engine shortcuts:
    if (/\bnews\s*4\b|\bpublic\s*app\b|\bpublicapp\b/i.test(rawQ)) {
      if (selectedEngine === "auto") selectedEngine = "public_app";
      rawQ = rawQ.replace(/\bnews\s*4\b|\bpublic\s*app\b|\bpublicapp\b/gi, "").trim();
    } else if (/\bnews\s*2\b|newsdata/i.test(rawQ)) {
      selectedEngine = "newsdata";
      rawQ = rawQ.replace(/\bnews\s*2\b|newsdata(\.io)?/gi, "").trim();
    } else if (/\bnews\s*3\b|newsapi/i.test(rawQ)) {
      selectedEngine = "newsapi";
      rawQ = rawQ.replace(/\bnews\s*3\b|newsapi(\.org)?/gi, "").trim();
    } else if (/\bnews\s*1\b|google\s*news/i.test(rawQ)) {
      selectedEngine = "google";
      rawQ = rawQ.replace(/\bnews\s*1\b|google\s*news/gi, "").trim();
    }

    const cleanQuery = rawQ || undefined;
    const cat = category || this.detectCategory(cleanQuery);
    const requestedCount = Math.min(Math.max(count || 10, 1), 15);
    const channel = options?.channel || "chat";

    if (selectedEngine === "newsdata") {
      return this.getNewsDataLatest(cleanQuery, cat, country, language, requestedCount);
    }
    if (selectedEngine === "newsapi") {
      return this.getNewsApiOrgLatest(cleanQuery, cat, country, requestedCount);
    }
    if (selectedEngine === "google") {
      return this.getGoogleNewsFallback(cleanQuery, cat, requestedCount);
    }

    // Parse multi-location X, Y, Z preferences & Public App intent
    const parsed = publicAppNewsService.parseNewsQuery(topicOrQuery);

    if (parsed.mode === "clear") {
      await publicAppNewsService.clearDefaultLocations(channel);
      return {
        success: true,
        totalResults: 0,
        articles: [],
        sourceEngine: "public_app",
        savedLocations: [],
        message: "✅ Saved default news locations hata diye gaye hain. Ab default all-India news aayegi.",
      };
    }

    if (parsed.mode === "show") {
      const prefs = await publicAppNewsService.getPreferences();
      const locsText =
        prefs.defaultLocations.length > 0
          ? prefs.defaultLocations.join(", ")
          : "Koi specific jagah saved nahi hai (Pan-India default active hai).";
      return {
        success: true,
        totalResults: 0,
        articles: [],
        sourceEngine: "public_app",
        savedLocations: prefs.defaultLocations,
        message: `📍 **Saved Default News Locations:** ${locsText}`,
      };
    }

    // If explicit X, Y, Z locations were provided
    if (parsed.locations.length > 0 && (selectedEngine === "auto" || selectedEngine === "public_app" || selectedEngine === "hybrid")) {
      let activeLocations = parsed.locations;
      let bannerNote: string | undefined;

      if (parsed.mode === "add" && !options?.skipAutoSave) {
        const updated = await publicAppNewsService.addDefaultLocations(parsed.locations, channel);
        activeLocations = updated.defaultLocations;
        bannerNote = `✅ **Default locations me joda gaya:** ${activeLocations.join(", ")}`;
      } else if (!parsed.isTemporary && !options?.skipAutoSave) {
        const updated = await publicAppNewsService.setDefaultLocations(parsed.locations, channel);
        activeLocations = updated.defaultLocations;
        bannerNote = `✅ **Default news locations saved:** ${activeLocations.join(", ")}`;
      } else if (parsed.isTemporary) {
        const saved = await publicAppNewsService.getPreferences();
        bannerNote =
          saved.defaultLocations.length > 0
            ? `⚡ **One-time lookup (${activeLocations.join(", ")})** — aapke saved defaults (${saved.defaultLocations.join(", ")}) safe hain.`
            : undefined;
      }

      const stories = await publicAppNewsService.fetchMultiLocationNews(
        activeLocations,
        requestedCount,
        parsed.wantsVideo
      );

      if (stories.length > 0) {
        const articles = stories.map((s) => this.mapPublicStoryToArticle(s));
        return {
          success: true,
          totalResults: articles.length,
          topic: activeLocations.join(", "),
          articles,
          sourceEngine: "public_app",
          savedLocations: activeLocations,
          wantsVideo: parsed.wantsVideo,
          message: this.formatNewsMessage(
            `📰 **Local News (${activeLocations.join(" • ")}) — Public App:**`,
            articles,
            Math.min(requestedCount, 8),
            bannerNote
          ),
        };
      }

      // Fallback to Google News with city query if Public App returned empty
      const fallbackQ = activeLocations.join(" OR ");
      const gFallback = await this.getGoogleNewsFallback(fallbackQ, undefined, requestedCount);
      if (gFallback.success && gFallback.articles.length > 0) {
        gFallback.savedLocations = activeLocations;
        gFallback.wantsVideo = parsed.wantsVideo;
        if (bannerNote) gFallback.message = `${bannerNote}\n\n${gFallback.message}`;
        return gFallback;
      }
    }

    // No explicit locations in query: check saved defaults / explicit public_app / hybrid request
    const savedPrefs = await publicAppNewsService.getPreferences();
    const hasSavedLocs = savedPrefs.defaultLocations.length > 0;

    if (selectedEngine === "hybrid" || (parsed.wantsMixed && hasSavedLocs)) {
      const localCount = Math.max(2, Math.ceil(requestedCount / 2));
      const natCount = Math.max(2, requestedCount - localCount);
      const [localStories, natRes] = await Promise.all([
        hasSavedLocs
          ? publicAppNewsService.fetchMultiLocationNews(savedPrefs.defaultLocations, localCount, parsed.wantsVideo)
          : publicAppNewsService.fetchLatestBreakingNews(localCount, parsed.wantsVideo ? 3 : 2),
        this.getGoogleNewsFallback(undefined, cat, natCount),
      ]);
      const combined: NewsArticle[] = [
        ...localStories.map((s) => this.mapPublicStoryToArticle(s)),
        ...(natRes.articles || []),
      ].slice(0, requestedCount);

      if (combined.length > 0) {
        return {
          success: true,
          totalResults: combined.length,
          topic: hasSavedLocs ? savedPrefs.defaultLocations.join(", ") : "India",
          articles: combined,
          sourceEngine: "hybrid",
          savedLocations: savedPrefs.defaultLocations,
          wantsVideo: parsed.wantsVideo,
          message: this.formatNewsMessage(
            `📰 **Local (${hasSavedLocs ? savedPrefs.defaultLocations.join(", ") : "Public App"}) + National Headlines:**`,
            combined,
            Math.min(requestedCount, 8)
          ),
        };
      }
    }

    if (
      selectedEngine === "public_app" ||
      (selectedEngine === "auto" && !cat && (parsed.wantsPublicApp || (parsed.isGeneric && hasSavedLocs)))
    ) {
      const stories = hasSavedLocs
        ? await publicAppNewsService.fetchMultiLocationNews(savedPrefs.defaultLocations, requestedCount, parsed.wantsVideo)
        : await publicAppNewsService.fetchLatestBreakingNews(
            requestedCount,
            parsed.wantsVideo ? 3 : 2,
            parsed.nonLocationTopic
          );

      if (stories.length > 0) {
        const articles = stories.map((s) => this.mapPublicStoryToArticle(s));
        const locHeader = hasSavedLocs ? savedPrefs.defaultLocations.join(" • ") : "India Breaking";
        return {
          success: true,
          totalResults: articles.length,
          topic: locHeader,
          articles,
          sourceEngine: "public_app",
          savedLocations: savedPrefs.defaultLocations,
          wantsVideo: parsed.wantsVideo,
          message: this.formatNewsMessage(
            `📰 **Live Local News (${locHeader}) — Public App:**`,
            articles,
            Math.min(requestedCount, 8)
          ),
        };
      }
    }

    // Default existing pipeline: Google News Live Stream -> NewsData.io -> NewsAPI.org
    const gRes = await this.getGoogleNewsFallback(cleanQuery, cat, requestedCount);
    if (gRes.success && gRes.articles.length > 0) {
      gRes.savedLocations = savedPrefs.defaultLocations;
      gRes.wantsVideo = parsed.wantsVideo;
      return gRes;
    }

    const ndRes = await this.getNewsDataLatest(cleanQuery, cat, country, language, requestedCount);
    if (ndRes.success && ndRes.articles.length > 0) return ndRes;

    const naRes = await this.getNewsApiOrgLatest(cleanQuery, cat, country, requestedCount);
    if (naRes.success && naRes.articles.length > 0) return naRes;

    return gRes;
  }

  /**
   * Directly fetch from NewsData.io API (Fallback #2)
   */
  public async getNewsDataLatest(
    topicOrQuery?: string,
    category?: string,
    country: string = "in",
    language: string = "en",
    count: number = 10
  ): Promise<NewsResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return {
        success: false,
        totalResults: 0,
        articles: [],
        sourceEngine: "newsdata_io",
        message: "NEWSDATA_API_KEY environment variable set nahi hai. Kripya .env me NEWSDATA_API_KEY provide karein.",
      };
    }

    const requestedCount = Math.min(Math.max(count || 10, 1), 15);
    const cat = category || this.detectCategory(topicOrQuery);

    try {
      const params = new URLSearchParams({
        apikey: apiKey,
        country: country || "in",
        language: language || "en",
      });

      if (cat && cat !== "all" && cat !== "top") {
        params.set("category", cat);
      }

      if (topicOrQuery && !this.isGenericQuery(topicOrQuery)) {
        params.set("q", topicOrQuery);
      }

      const url = `${this.baseUrl}/latest?${params.toString()}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });

      if (res.ok) {
        const data = await res.json();
        if (data.status === "success" && Array.isArray(data.results)) {
          const articles: NewsArticle[] = data.results.slice(0, requestedCount).map((r: any) => {
            const pub = r.source_id || r.source_name || "NewsData";
            return {
              title: r.title,
              link: r.link,
              source: pub,
              sourceIcon: r.source_icon,
              pubDate: r.pubDate,
              description: r.description,
              imageUrl: r.image_url,
              sourceEngine: "newsdata_io",
              sourceStamp: this.buildSourceStamp("newsdata_io", pub),
              category: r.category,
              country: r.country,
              language: r.language,
              sentiment: r.sentiment || "neutral",
              sentimentStats: r.sentiment_stats,
            };
          });

          const msg = this.formatNewsMessage(
            `📰 **NewsData.io Direct Headlines${cat ? ` (${cat.toUpperCase()})` : ""}:**`,
            articles,
            5
          );

          return {
            success: true,
            totalResults: data.totalResults || articles.length,
            category: cat,
            topic: topicOrQuery,
            articles,
            sourceEngine: "newsdata_io",
            nextPage: data.nextPage,
            message: msg.trim(),
          };
        }
      }
    } catch (e: any) {
      return {
        success: false,
        totalResults: 0,
        articles: [],
        sourceEngine: "newsdata_io",
        message: `NewsData.io fetch error: ${e?.message || e}`,
      };
    }

    return {
      success: false,
      totalResults: 0,
      articles: [],
      sourceEngine: "newsdata_io",
      message: "NewsData.io se articles nahi mil sake.",
    };
  }

  /**
   * Directly fetch from NewsAPI.org API (Fallback #3)
   */
  public async getNewsApiOrgLatest(
    topicOrQuery?: string,
    category?: string,
    country: string = "in",
    count: number = 10
  ): Promise<NewsResult> {
    const apiKey = process.env.NEWS_API_KEY || process.env.NEWSAPI_KEY || process.env.NEWSAPI_API_KEY;
    if (!apiKey) {
      return {
        success: false,
        totalResults: 0,
        articles: [],
        sourceEngine: "newsapi_org",
        message: "NEWS_API_KEY environment variable set nahi hai. Kripya .env me NEWS_API_KEY provide karein.",
      };
    }

    const requestedCount = Math.min(Math.max(count || 10, 1), 15);
    const cat = category || this.detectCategory(topicOrQuery);

    try {
      const params = new URLSearchParams({
        apiKey: apiKey,
        country: country || "in",
        pageSize: String(requestedCount),
      });

      if (cat && cat !== "all" && cat !== "top") {
        params.set("category", cat);
      }

      if (topicOrQuery && !this.isGenericQuery(topicOrQuery)) {
        params.set("q", topicOrQuery);
      }

      const url = `https://newsapi.org/v2/top-headlines?${params.toString()}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });

      if (res.ok) {
        const data = await res.json();
        if (data.status === "ok" && Array.isArray(data.articles)) {
          const articles: NewsArticle[] = data.articles.slice(0, requestedCount).map((r: any) => {
            const pub = r.source?.name || "NewsAPI.org";
            return {
              title: r.title,
              link: r.url,
              source: pub,
              pubDate: r.publishedAt,
              description: r.description,
              imageUrl: r.urlToImage,
              sourceEngine: "newsapi_org",
              sourceStamp: this.buildSourceStamp("newsapi_org", pub),
              sentiment: "neutral",
            };
          });

          const msg = this.formatNewsMessage(
            `📰 **NewsAPI.org Direct Headlines${cat ? ` (${cat.toUpperCase()})` : ""}:**`,
            articles,
            5
          );

          return {
            success: true,
            totalResults: data.totalResults || articles.length,
            category: cat,
            topic: topicOrQuery,
            articles,
            sourceEngine: "newsapi_org",
            message: msg.trim(),
          };
        }
      }
    } catch (e: any) {
      return {
        success: false,
        totalResults: 0,
        articles: [],
        sourceEngine: "newsapi_org",
        message: `NewsAPI.org fetch error: ${e?.message || e}`,
      };
    }

    return {
      success: false,
      totalResults: 0,
      articles: [],
      sourceEngine: "newsapi_org",
      message: "NewsAPI.org se articles nahi mil sake.",
    };
  }

  /**
   * 2. Dedicated Crypto & Blockchain Real-Time News Stream
   */
  public async getCryptoNews(coinOrQuery: string = "Bitcoin", count: number = 8): Promise<CryptoNewsResult> {
    const apiKey = this.getApiKey();
    const q = coinOrQuery.trim() || "crypto";

    if (apiKey) {
      try {
        const params = new URLSearchParams({
          apikey: apiKey,
          q: q,
          language: "en",
        });

        const url = `${this.baseUrl}/crypto?${params.toString()}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(5000) });

        if (res.ok) {
          const data = await res.json();
          if (data.status === "success" && Array.isArray(data.results)) {
            const articles: NewsArticle[] = data.results.slice(0, count).map((r: any) => ({
              title: r.title,
              link: r.link,
              source: r.source_id || "CryptoNews",
              sourceIcon: r.source_icon,
              pubDate: r.pubDate,
              description: r.description,
              imageUrl: r.image_url,
              sentiment: r.sentiment || "neutral",
            }));

            let msg = `🪙 **Live Crypto & Blockchain News (${q}):**\n\n`;
            articles.slice(0, 5).forEach((a, idx) => {
              msg += `${idx + 1}. **${a.title}** (${a.source})\n`;
            });

            return {
              success: true,
              coin: q,
              articles,
              message: msg.trim(),
            };
          }
        }
      } catch (e) {}
    }

    // Google News Crypto Fallback
    const fallback = await this.getGoogleNewsFallback(`${q} cryptocurrency crypto`, "business", count);
    return {
      success: fallback.success,
      coin: q,
      articles: fallback.articles,
      message: fallback.message,
    };
  }

  /**
   * 3. Historical & Archive News Search
   */
  public async getArchiveNews(
    query: string,
    fromDate?: string,
    toDate?: string,
    country: string = "in"
  ): Promise<NewsResult> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      return this.getGoogleNewsFallback(query, undefined, 8);
    }

    try {
      const params = new URLSearchParams({
        apikey: apiKey,
        q: query,
        country: country || "in",
      });

      if (fromDate) params.set("from_date", fromDate);
      if (toDate) params.set("to_date", toDate);

      const url = `${this.baseUrl}/archive?${params.toString()}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });

      if (res.ok) {
        const data = await res.json();
        const articles: NewsArticle[] = (data.results || []).slice(0, 10).map((r: any) => ({
          title: r.title,
          link: r.link,
          source: r.source_id || "Archive",
          pubDate: r.pubDate,
          description: r.description,
        }));

        return {
          success: true,
          totalResults: data.totalResults || articles.length,
          topic: query,
          articles,
          sourceEngine: "newsdata_io",
          message: `📜 Found ${articles.length} historical news records for "${query}".`,
        };
      }
    } catch (e) {}

    return this.getGoogleNewsFallback(query, undefined, 8);
  }

  /**
   * 4. Directory of Verified News Sources
   */
  public async getNewsSources(country: string = "in", category?: string): Promise<NewsSourcesResult> {
    const apiKey = this.getApiKey();
    if (apiKey) {
      try {
        const params = new URLSearchParams({ apikey: apiKey, country: country || "in" });
        if (category) params.set("category", category);

        const url = `${this.baseUrl}/sources?${params.toString()}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
        if (res.ok) {
          const data = await res.json();
          const sources = (data.results || []).slice(0, 15).map((s: any) => ({
            id: s.id,
            name: s.name,
            url: s.url,
            category: s.category,
            country: s.country,
            language: s.language,
          }));

          let msg = `🏛️ **Verified Indian News Sources:**\n`;
          sources.slice(0, 8).forEach((s: any) => (msg += `• **${s.name}** (${s.url})\n`));

          return {
            success: true,
            totalSources: data.totalResults || sources.length,
            sources,
            message: msg,
          };
        }
      } catch (e) {}
    }

    return {
      success: true,
      totalSources: 6,
      sources: [
        { id: "ndtv", name: "NDTV News", url: "https://ndtv.com", country: "in" },
        { id: "toi", name: "Times of India", url: "https://timesofindia.indiatimes.com", country: "in" },
        { id: "thehindu", name: "The Hindu", url: "https://thehindu.com", country: "in" },
        { id: "indianexpress", name: "Indian Express", url: "https://indianexpress.com", country: "in" },
        { id: "aajtak", name: "Aaj Tak", url: "https://aajtak.in", country: "in" },
        { id: "hindustantimes", name: "Hindustan Times", url: "https://hindustantimes.com", country: "in" },
      ],
      message: `🏛️ Verified Sources: NDTV, Times of India, The Hindu, Indian Express, Aaj Tak, Hindustan Times.`,
    };
  }

  // ── Helper Detectors & Google News Live Fallback ───────────────────────────
  private detectCategory(query?: string): string | undefined {
    if (!query) return undefined;
    const q = query.toLowerCase();
    if (/\b(politics|rajneeti|rajniti|election|bjp|congress)\b/i.test(q)) return "politics";
    if (/\b(tech|technology|ai|apple|google)\b/i.test(q)) return "technology";
    if (/\b(business|finance|stock|market|economy|ipo)\b/i.test(q)) return "business";
    if (/\b(entertainment|bollywood|movie|cinema|actor)\b/i.test(q)) return "entertainment";
    if (/\b(sports|cricket|football|ipl|match)\b/i.test(q)) return "sports";
    if (/\b(science|isro|nasa|space)\b/i.test(q)) return "science";
    if (/\b(health|medical|doctor|corona)\b/i.test(q)) return "health";
    if (/\b(world|international|global|america|russia)\b/i.test(q)) return "world";
    return undefined;
  }

  private isGenericQuery(q: string): boolean {
    const clean = q.toLowerCase().trim();
    return ["top", "top 10", "latest", "news", "aaj ki khabar", "breaking news", "india", "khabar"].includes(clean);
  }

  private async getGoogleNewsFallback(query?: string, category?: string, count = 10): Promise<NewsResult> {
    try {
      let rssUrl = "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en";
      const cat = category || this.detectCategory(query);

      if (cat === "politics") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/POLITICS?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "world") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "business") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "technology") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "entertainment") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "sports") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/SPORTS?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "science") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (cat === "health") {
        rssUrl = "https://news.google.com/rss/headlines/section/topic/HEALTH?hl=en-IN&gl=IN&ceid=IN:en";
      } else if (query && !this.isGenericQuery(query)) {
        rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
      }

      const res = await fetch(rssUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
        signal: AbortSignal.timeout(5000),
      });

      const xml = await res.text();
      const articles: NewsArticle[] = [];
      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      let match;

      while ((match = itemRegex.exec(xml)) !== null && articles.length < count) {
        const itemContent = match[1];
        const rawTitle = itemContent.match(/<title>(.*?)<\/title>/)?.[1]?.replace(/<!\[CDATA\[(.*?)\]\]>/g, "$1") || "";
        const source = itemContent.match(/<source[^>]*>(.*?)<\/source>/)?.[1]?.replace(/<!\[CDATA\[(.*?)\]\]>/g, "$1") || "Google News";
        const link = itemContent.match(/<link>(.*?)<\/link>/)?.[1] || "";
        const pubDate = itemContent.match(/<pubDate>(.*?)<\/pubDate>/)?.[1] || "";

        if (rawTitle) {
          const cleanTitle = rawTitle
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">");

          articles.push({
            title: cleanTitle,
            source,
            link,
            pubDate,
            sourceEngine: "google_news_live",
            sourceStamp: this.buildSourceStamp("google_news_live", source),
            sentiment: "neutral",
          });
        }
      }

      const msg = this.formatNewsMessage(
        `📰 **Latest Breaking News${cat ? ` (${cat.toUpperCase()})` : ""}:**`,
        articles,
        5
      );

      return {
        success: true,
        totalResults: articles.length,
        category: cat,
        topic: query,
        articles,
        sourceEngine: "google_news_live",
        message: msg.trim(),
      };
    } catch (e: any) {
      return {
        success: false,
        totalResults: 0,
        articles: [],
        sourceEngine: "google_news_live",
        message: `News fetch error: ${e?.message || e}`,
      };
    }
  }
}

export const newsService = new NewsService();
