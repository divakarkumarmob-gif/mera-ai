import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { publicAppNewsService } from "../src/services/publicAppNewsService";
import { newsService } from "../src/services/newsService";

const SAMPLE_DISTRICT_HTML = `
<html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "WebPage",
  "mainEntity": {
    "@type": "ItemList",
    "numberOfItems": 2,
    "itemListElement": [
      {
        "@type": "ListItem",
        "position": 1,
        "url": "https://public.app/video/sp_patna001",
        "name": "पटना: गंगा पथ पर नई ट्रैफिक व्यवस्था लागू"
      },
      {
        "@type": "ListItem",
        "position": 2,
        "url": "https://public.app/video/sp_patna002",
        "name": "बाढ़: धान खरीदी केंद्र का उद्घाटन"
      }
    ]
  }
}
</script>
</head><body></body></html>
`;

const SAMPLE_RSC_STATE_HTML = `
<html><body>
<script>self.__next_f.push([1,"39:[\\"$\$\\",\\"$L4f\\",null,{\\"initialNews\\":[{\\"id\\":\\"sp_bihar001\\",\\"card_obj\\":{\\"id\\":\\"sp_bihar001\\",\\"title\\":\\"शेखपुरा: जिला अध्यक्ष का स्वागत समारोह\\",\\"share_image\\":\\"https://media-public.pix.in/img1.jpg\\",\\"by_line_with_link\\":\\"Sheikhpura | Dec 18, 2026\\"}}]}]"])</script>
</body></html>
`;

const SAMPLE_STORY_HTML = `
<html><head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "VideoObject",
  "contentUrl": "https://media-public.pix.in/public/videos/v1/vid_patna001.mp4",
  "thumbnailUrl": ["https://media-public.pix.in/public/images/thumb.webp"],
  "datePublished": "2026-12-18T16:00:00.000Z",
  "inLanguage": "hi",
  "author": { "@type": "Person", "name": "reporter_patna" }
}
</script>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "NewsArticle",
  "headline": "पटना: गंगा पथ पर नई ट्रैफिक व्यवस्था लागू",
  "articleBody": "पटना में आज सुबह से गंगा पथ पर नई यातायात व्यवस्था लागू कर दी गई है।",
  "datePublished": "2026-12-18T16:00:00.000Z",
  "contentLocation": {
    "@type": "Place",
    "address": { "addressLocality": "Patna", "addressRegion": "Bihar", "addressCountry": "IN" }
  }
}
</script>
</head></html>
`;

const SAMPLE_SITEMAP_NEWS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
  <url>
    <loc>https://public.app/video/sp_live01</loc>
    <news:news>
      <news:publication><news:name>Public App News</news:name><news:language>hi</news:language></news:publication>
      <news:publication_date>2026-12-18T16:15:00.000Z</news:publication_date>
      <news:title>गया: बोधगया में पर्यटन सीजन को लेकर सुरक्षा बढ़ी</news:title>
    </news:news>
  </url>
  <url>
    <loc>https://public.app/video/sp_live02</loc>
    <news:news>
      <news:publication><news:name>Public App News</news:name><news:language>hi</news:language></news:publication>
      <news:publication_date>2026-12-18T16:18:00.000Z</news:publication_date>
      <news:title>रांची: मौसम विभाग ने जारी किया शीतलहर अलर्ट</news:title>
    </news:news>
  </url>
</urlset>`;

const SAMPLE_DISTRICT_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://public.app/district/news-in-patna</loc></url>
  <url><loc>https://public.app/district/news-in-gaya</loc></url>
  <url><loc>https://public.app/district/news-in-ranchi</loc></url>
  <url><loc>https://public.app/district/news-in-mumbai</loc></url>
</urlset>`;

const SAMPLE_GOOGLE_NEWS_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>India wins Test match in dramatic finish</title>
    <link>https://news.google.com/articles/123</link>
    <pubDate>Fri, 18 Dec 2026 15:00:00 GMT</pubDate>
    <source url="https://ndtv.com">NDTV</source>
  </item>
</channel></rss>`;

describe("PublicAppNewsService & NewsService Multi-Location Integration", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    publicAppNewsService.resetCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe("1. Natural Language Query & Multi-Location Parsing", () => {
    it("extracts X, Y, Z locations and detects non-temporary default save intent", () => {
      const parsed = publicAppNewsService.parseNewsQuery("Mujhe Patna, Gaya aur Ranchi ki news do");
      expect(parsed.mode).toBe("fetch");
      expect(parsed.locations).toEqual(["Patna", "Gaya", "Ranchi"]);
      expect(parsed.isTemporary).toBe(false);
      expect(parsed.wantsVideo).toBe(false);
    });

    it("detects temporary one-time query without overwriting saved defaults", () => {
      const parsed = publicAppNewsService.parseNewsQuery("Sirf abhi Mumbai ki news dikhao");
      expect(parsed.locations).toEqual(["Mumbai"]);
      expect(parsed.isTemporary).toBe(true);
    });

    it("detects explicit video request flag", () => {
      const parsed = publicAppNewsService.parseNewsQuery("Patna ki local news video bhejo");
      expect(parsed.locations).toEqual(["Patna"]);
      expect(parsed.wantsVideo).toBe(true);
      expect(parsed.wantsPublicApp).toBe(true);
    });

    it("detects clear/reset location command and add location command", () => {
      const clearParsed = publicAppNewsService.parseNewsQuery("saved news location hata do");
      expect(clearParsed.mode).toBe("clear");

      const addParsed = publicAppNewsService.parseNewsQuery("Begusarai bhi jod do news location me");
      expect(addParsed.mode).toBe("add");
      expect(addParsed.locations).toEqual(["Begusarai"]);
    });

    it("does not misclassify category queries like sports as locations", () => {
      const parsed = publicAppNewsService.parseNewsQuery("aaj ki sports news batao");
      expect(parsed.locations).toEqual([]);
      expect(parsed.nonLocationTopic).toBe("sports");
    });
  });

  describe("2. HTML, Sitemap XML & JSON-LD Parsing", () => {
    it("parses Schema.org ItemList JSON-LD from district page", () => {
      const stories = publicAppNewsService.parsePageHtml(SAMPLE_DISTRICT_HTML, "Patna");
      expect(stories).toHaveLength(2);
      expect(stories[0].id).toBe("sp_patna001");
      expect(stories[0].title).toContain("गंगा पथ");
      expect(stories[0].sourceEngine).toBe("public_app");
      expect(stories[0].sourceStamp).toBe("Public App");
    });

    it("parses Next.js RSC initialNews payload from state page", () => {
      const stories = publicAppNewsService.parsePageHtml(SAMPLE_RSC_STATE_HTML, "Bihar");
      expect(stories).toHaveLength(1);
      expect(stories[0].id).toBe("sp_bihar001");
      expect(stories[0].link).toBe("https://public.app/video/sp_bihar001");
      expect(stories[0].imageUrl).toBe("https://media-public.pix.in/img1.jpg");
    });

    it("parses Google News XML sitemap sorted newest-first and filters by keyword", () => {
      const all = publicAppNewsService.parseNewsSitemapXml(SAMPLE_SITEMAP_NEWS_XML);
      expect(all).toHaveLength(2);
      expect(all[0].id).toBe("sp_live02"); // 16:18 > 16:15

      const filtered = publicAppNewsService.parseNewsSitemapXml(SAMPLE_SITEMAP_NEWS_XML, "Gaya");
      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe("sp_live01");
    });
  });

  describe("3. End-to-End Routing, Default Saving, Source Stamps & Existing Engine Preservation", () => {
    beforeEach(() => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/district/sitemap.xml")) {
          return new Response(SAMPLE_DISTRICT_SITEMAP, { status: 200 });
        }
        if (url.includes("/state/sitemap.xml") || url.includes("/city/sitemap.xml") || url.includes("/tag/sitemap.xml")) {
          return new Response("<urlset></urlset>", { status: 200 });
        }
        if (url.includes("/district/news-in-patna")) {
          return new Response(SAMPLE_DISTRICT_HTML, { status: 200 });
        }
        if (url.includes("/district/news-in-mumbai")) {
          return new Response(
            SAMPLE_DISTRICT_HTML.replace("sp_patna001", "sp_mum001").replace("पटना:", "मुंबई:"),
            { status: 200 }
          );
        }
        if (url.includes("/video/sp_")) {
          return new Response(SAMPLE_STORY_HTML, { status: 200 });
        }
        if (url.includes("/news/sitemap-news.xml")) {
          return new Response(SAMPLE_SITEMAP_NEWS_XML, { status: 200 });
        }
        if (url.includes("news.google.com/rss")) {
          return new Response(SAMPLE_GOOGLE_NEWS_RSS, { status: 200 });
        }
        return new Response("", { status: 404 });
      }) as any;
    });

    it("auto-saves X, Y, Z locations, reuses them on generic query, and preserves them during temporary query", async () => {
      // 1. User specifies Patna, Gaya, Ranchi -> auto-saved as defaults
      const res1 = await newsService.getLatestNews("Mujhe Patna, Gaya aur Ranchi ki news do", undefined, "in", "en", 5);
      expect(res1.success).toBe(true);
      expect(res1.sourceEngine).toBe("public_app");
      expect(res1.savedLocations).toEqual(["Patna", "Gaya", "Ranchi"]);
      expect(res1.articles[0].sourceStamp).toBe("Public App");
      expect(res1.message).toContain("Source: Public App");

      // 2. Subsequent generic query uses saved defaults
      const res2 = await newsService.getLatestNews("aaj ki khabar do", undefined, "in", "en", 5);
      expect(res2.success).toBe(true);
      expect(res2.sourceEngine).toBe("public_app");
      expect(res2.savedLocations).toEqual(["Patna", "Gaya", "Ranchi"]);

      // 3. Temporary query fetches Mumbai without overwriting saved defaults
      const resTemp = await newsService.getLatestNews("Sirf abhi Mumbai ki news dikhao", undefined, "in", "en", 3);
      expect(resTemp.success).toBe(true);
      expect(resTemp.articles.some((a) => a.title.includes("मुंबई"))).toBe(true);
      const prefsAfterTemp = await publicAppNewsService.getPreferences();
      expect(prefsAfterTemp.defaultLocations).toEqual(["Patna", "Gaya", "Ranchi"]);

      // 4. Clear saved locations resets defaults
      const resClear = await newsService.getLatestNews("saved news location hata do");
      expect(resClear.success).toBe(true);
      expect(resClear.savedLocations).toEqual([]);
    });

    it("preserves existing Google News engine for category queries with Google News source stamp", async () => {
      const res = await newsService.getLatestNews("aaj ki sports news batao", undefined, "in", "en", 5);
      expect(res.success).toBe(true);
      expect(res.sourceEngine).toBe("google_news_live");
      expect(res.articles[0].sourceStamp).toBe("Google News • NDTV");
      expect(res.message).toContain("Source: Google News • NDTV");
    });

    it("supports hybrid mode merging Public App local + Google News national with distinct stamps", async () => {
      await publicAppNewsService.setDefaultLocations(["Patna"], "test");
      const res = await newsService.getLatestNews("local and national dono news do", undefined, "in", "en", 4);
      expect(res.success).toBe(true);
      expect(res.sourceEngine).toBe("hybrid");
      const stamps = res.articles.map((a) => a.sourceStamp);
      expect(stamps).toContain("Public App");
      expect(stamps).toContain("Google News • NDTV");
    });

    it("extracts mp4 videoUrl only when video is requested", async () => {
      const res = await newsService.getLatestNews("Patna ki news video bhejo", undefined, "in", "en", 3);
      expect(res.success).toBe(true);
      expect(res.wantsVideo).toBe(true);
      expect(res.articles[0].videoUrl).toBe("https://media-public.pix.in/public/videos/v1/vid_patna001.mp4");
    });
  });
});
