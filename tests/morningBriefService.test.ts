import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { morningBriefService } from "../src/services/morningBriefService";
import { weatherService } from "../src/services/weatherService";
import { newsService } from "../src/services/newsService";
import { publicAppUtilitiesService } from "../src/services/publicAppUtilitiesService";
import { publicAppNewsService } from "../src/services/publicAppNewsService";
import { intentClassifierService, IntentContext } from "../src/services/intentClassifierService";

describe("MorningBriefService — 5:00 AM Daily Digest", () => {
  beforeEach(() => {
    publicAppNewsService.resetCacheForTests();
    publicAppUtilitiesService.resetCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes today's festival and next upcoming festival with countdown accurately", () => {
    const infoNormal = morningBriefService.getFestivalInfo(
      "2026-12-19",
      "पंचांग के अनुसार आज कोई व्रत या त्यौहार नहीं है।"
    );
    expect(infoNormal.todayFestival).toContain("Normal Day");
    expect(infoNormal.nextFestival?.name).toBe("Christmas Day");
    expect(infoNormal.nextFestival?.daysRemaining).toBe(6);

    const infoChristmas = morningBriefService.getFestivalInfo("2026-12-25");
    expect(infoChristmas.todayFestival).toContain("Christmas Day");
    expect(infoChristmas.nextFestival?.name).toBe("New Year's Eve");
    expect(infoChristmas.nextFestival?.daysRemaining).toBe(6);
  });

  it("generates a cleanly arranged Morning Brief with all 7 requested sections", async () => {
    vi.spyOn(publicAppNewsService, "getPreferences").mockResolvedValue({
      defaultLocations: ["Patna"],
      resolvedSlugs: { Patna: "/district/news-in-patna" },
      updatedAt: "",
    });
    vi.spyOn(weatherService, "getForecast").mockResolvedValue({
      success: true,
      location: { name: "Patna", region: "Bihar", country: "India", localtime: "2026-12-19 05:00" },
      current: { temp_c: 14, feelslike_c: 13, humidity: 72, wind_kph: 8, condition: { text: "Mist" } },
      forecast: [
        {
          date: "2026-12-19",
          maxTempC: 23,
          minTempC: 11,
          avgTempC: 17,
          condition: "Clear",
          rainChancePct: 5,
          snowChancePct: 0,
          willItRain: false,
          willItSnow: false,
          uv: 4,
          sunrise: "06:22 AM",
          sunset: "05:04 PM",
          moonrise: "",
          moonset: "",
          moonPhase: "",
          hourly: [],
        },
      ],
      message: "",
    });
    vi.spyOn(weatherService, "getCurrentWeather").mockResolvedValue({
      success: true,
      location: { name: "Patna", region: "Bihar", country: "India", lat: 25.6, lon: 85.1, tz_id: "Asia/Kolkata", localtime: "2026-12-19 05:00" },
      current: {
        temp_c: 14,
        temp_f: 57,
        is_day: 0,
        condition: { text: "Cool & Misty", icon: "", code: 1030 },
        wind_kph: 8,
        wind_dir: "W",
        pressure_mb: 1015,
        precip_mm: 0,
        humidity: 72,
        cloud: 20,
        feelslike_c: 13,
        vis_km: 4,
        uv: 1,
        gust_kph: 10,
      },
      message: "",
    });
    vi.spyOn(newsService, "getLatestNews").mockImplementation(async (q?: string) => {
      if (q && /education/i.test(q)) {
        return {
          success: true,
          totalResults: 2,
          articles: [
            { title: "CBSE Board Exam 2027 Timetable Released", link: "https://example.com/e1", source: "Hindustan Times", pubDate: "Today", sourceStamp: "Google News • Hindustan Times" },
            { title: "NEET UG Registration Window Opens Soon", link: "https://example.com/e2", source: "NDTV", pubDate: "Today", sourceStamp: "Google News • NDTV" },
          ],
          sourceEngine: "google_news_live",
          message: "",
        };
      }
      return {
        success: true,
        totalResults: 5,
        articles: [
          { title: "पटना: गंगा पथ फेज 2 का निरीक्षण", link: "https://public.app/video/sp_1", source: "Public App", pubDate: "Today", location: "Patna", sourceStamp: "Public App" },
          { title: "India GDP growth forecast upgraded", link: "https://example.com/n2", source: "Mint", pubDate: "Today", sourceStamp: "Google News • Mint" },
          { title: "ISRO Gaganyaan pad abort test update", link: "https://example.com/n3", source: "The Hindu", pubDate: "Today", sourceStamp: "Google News • The Hindu" },
          { title: "Bihar winter train schedule announced", link: "https://public.app/video/sp_4", source: "Public App", pubDate: "Today", location: "Patna", sourceStamp: "Public App" },
          { title: "India vs Australia Test preview", link: "https://example.com/n5", source: "ESPN", pubDate: "Today", sourceStamp: "Google News • ESPN" },
        ],
        sourceEngine: "hybrid",
        message: "",
      };
    });
    vi.spyOn(publicAppUtilitiesService, "getPanchang").mockResolvedValue({
      success: true,
      utility: "panchang",
      location: "Patna",
      title: "पटना पंचांग",
      url: "https://public.app/panchang/bihar/patna",
      sourceEngine: "public_app",
      sourceStamp: "Public App",
      data: { summary: "25, मार्गशीर्ष शुक्ल पक्ष, दशमी 2083 विक्रम सम्वत" },
      message: "",
    });

    const brief = await morningBriefService.generateMorningBrief({
      overrideNow: new Date("2026-12-19T05:00:00+05:30"),
    });

    expect(brief.success).toBe(true);
    expect(brief.city).toBe("Patna");
    expect(brief.topNews).toHaveLength(5);
    expect(brief.educationNews).toHaveLength(2);
    expect(brief.message).toContain("GOOD MORNING BOSS");
    expect(brief.message).toContain("05:00 AM IST");
    expect(brief.message).toContain("19 December 2026");
    expect(brief.message).toContain("Saturday (शनिवार)");
    expect(brief.message).toContain("WEATHER (PATNA)");
    expect(brief.message).toContain("14°C");
    expect(brief.message).toContain("FESTIVAL UPDATE");
    expect(brief.message).toContain("Christmas Day");
    expect(brief.message).toContain("TOP 5 NEWS");
    expect(brief.message).toContain("Source: Public App");
    expect(brief.message).toContain("EDUCATION & EXAM NEWS");
    expect(brief.message).toContain("CBSE Board Exam");
    expect(brief.message).toContain("AAJ KA MOTIVATION");
  });

  it("routes morning brief WhatsApp/chat phrases to get_morning_brief", async () => {
    const ctx: IntentContext = {
      platform: "whatsapp",
      isGroup: false,
      isOwner: true,
      senderName: "DK",
      senderPhone: "919315570187",
      timeOfDay: "05:00 AM",
      userTimezone: "Asia/Kolkata",
    };

    const res = await intentClassifierService.classifyIntent("subah 5 baje wala morning brief dikhao", ctx);
    expect(res.action).toBe("get_morning_brief");
  });
});
