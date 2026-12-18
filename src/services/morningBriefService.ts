import { accurateTimeService } from "./accurateTimeService";
import { weatherService } from "./weatherService";
import { newsService, NewsArticle } from "./newsService";
import { publicAppNewsService } from "./publicAppNewsService";
import { publicAppUtilitiesService } from "./publicAppUtilitiesService";

export interface FestivalEntry {
  date: string; // YYYY-MM-DD (IST)
  name: string;
  emoji: string;
  note?: string;
}

export interface MorningBriefResult {
  success: boolean;
  generatedAtIst: string;
  dateStr: string;
  dayName: string;
  city: string;
  todayFestival: string;
  nextFestival: { name: string; date: string; dayName: string; daysRemaining: number; emoji: string } | null;
  topNews: NewsArticle[];
  educationNews: NewsArticle[];
  motivation: string;
  message: string;
}

/**
 * Curated Indian National & Major Festival Calendar (IST dates, 2026 - 2027).
 * Combined at runtime with live Public App Panchang Vrat/Tyohar extraction.
 */
const INDIAN_FESTIVALS: FestivalEntry[] = [
  // Late 2026
  { date: "2026-12-25", name: "Christmas Day", emoji: "🎄" },
  { date: "2026-12-31", name: "New Year's Eve", emoji: "✨" },
  // 2027
  { date: "2027-01-01", name: "New Year's Day", emoji: "🎆" },
  { date: "2027-01-13", name: "Lohri", emoji: "🔥" },
  { date: "2027-01-14", name: "Makar Sankranti / Pongal", emoji: "🪁" },
  { date: "2027-01-26", name: "Republic Day", emoji: "🇮🇳" },
  { date: "2027-02-11", name: "Vasant Panchami (Saraswati Puja)", emoji: "🌼" },
  { date: "2027-03-06", name: "Maha Shivaratri", emoji: "🔱" },
  { date: "2027-03-10", name: "Eid-ul-Fitr (Tentative)", emoji: "🌙" },
  { date: "2027-03-21", name: "Holika Dahan", emoji: "🔥" },
  { date: "2027-03-22", name: "Holi", emoji: "🎨" },
  { date: "2027-03-26", name: "Good Friday", emoji: "✝️" },
  { date: "2027-04-14", name: "Ambedkar Jayanti / Baisakhi", emoji: "🕯️" },
  { date: "2027-04-15", name: "Ram Navami", emoji: "🏹" },
  { date: "2027-04-19", name: "Mahavir Jayanti", emoji: "☸️" },
  { date: "2027-05-09", name: "Akshaya Tritiya", emoji: "🪙" },
  { date: "2027-05-17", name: "Eid-ul-Adha / Bakrid (Tentative)", emoji: "🌙" },
  { date: "2027-05-20", name: "Buddha Purnima", emoji: "🪷" },
  { date: "2027-07-06", name: "Jagannath Rath Yatra", emoji: "🛕" },
  { date: "2027-08-15", name: "Independence Day", emoji: "🇮🇳" },
  { date: "2027-08-17", name: "Raksha Bandhan", emoji: "🧵" },
  { date: "2027-08-25", name: "Krishna Janmashtami", emoji: "🦚" },
  { date: "2027-09-04", name: "Ganesh Chaturthi", emoji: "🐘" },
  { date: "2027-09-12", name: "Onam", emoji: "🌺" },
  { date: "2027-10-01", name: "Sharad Navratri Begins", emoji: "🪔" },
  { date: "2027-10-02", name: "Gandhi Jayanti", emoji: "🕊️" },
  { date: "2027-10-10", name: "Dussehra (Vijayadashami)", emoji: "🏹" },
  { date: "2027-10-18", name: "Karwa Chauth", emoji: "🌕" },
  { date: "2027-10-27", name: "Dhanteras", emoji: "🪙" },
  { date: "2027-10-29", name: "Diwali (Deepavali)", emoji: "🪔" },
  { date: "2027-10-31", name: "Bhai Dooj", emoji: "🙏" },
  { date: "2027-11-04", name: "Chhath Puja", emoji: "☀️" },
  { date: "2027-11-14", name: "Guru Nanak Jayanti / Children's Day", emoji: "✨" },
  { date: "2027-12-25", name: "Christmas Day", emoji: "🎄" },
];

const HINDI_WEEKDAYS: Record<string, string> = {
  Sunday: "रविवार",
  Monday: "सोमवार",
  Tuesday: "मंगलवार",
  Wednesday: "बुधवार",
  Thursday: "गुरुवार",
  Friday: "शुक्रवार",
  Saturday: "शनिवार",
};

const MORNING_MOTIVATIONS: string[] = [
  "Subah 5 baje uthna sirf aadat nahi, jeetne walon ka silent advantage hai. Aaj ka ek focused kadam kal ka bada badlav banega!",
  "Bada sapna dekhna asaan hai, par subah jaldi uthkar uspe kaam karna asli power hai. Aaj apna best version dikhao!",
  "Consistency har talent ko hara deti hai. Chhota hi sahi, par aaj apna target zaroor complete karo!",
  "Jo waqt ki qadr subah se karta hai, waqt uski qadr poori zindagi karta hai. Utho, focus karo, aur aage badho!",
  "Mushkilein sirf unhi ke raaste me aati hain jo kuch bada karne nikle hote hain. Aaj rukna nahi hai!",
  "Kal ki chinta chhodo, aaj ke 24 ghante tumhare haath me hain — inhe apni mehnat se yaadgar banao!",
  "Discipline wo pul hai jo aapke goals aur success ko jodta hai. Shubh prabhat, shuruat abhi se karo!",
  "Jab duniya so rahi hoti hai, tab aapki subah ki tayari aapko sabse aage khada kar deti hai. Keep pushing!",
  "Har naya din ek nayi shuruat lekar aata hai. Apni energy sahi jagah lagao aur aaj kuch solid achieve karo!",
  "Kamyaabi ek din me nahi milti, par roz ki imaandar mehnat ek din kamyaabi zaroor ban jati hai!",
];

function diffDaysIst(fromYmd: string, toYmd: string): number {
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000));
}

function formatReadableDateIst(ymd: string): { formatted: string; weekdayEn: string; weekdayHi: string } {
  const dt = new Date(`${ymd}T06:00:00+05:30`);
  const formatted = dt.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const weekdayEn = dt.toLocaleDateString("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
  });
  return {
    formatted,
    weekdayEn,
    weekdayHi: HINDI_WEEKDAYS[weekdayEn] || "",
  };
}

class MorningBriefService {
  /**
   * Resolves today's festival (Calendar + Live Panchang) and next upcoming festival from IST date.
   */
  public getFestivalInfo(
    todayYmd: string,
    panchangSummary?: string
  ): {
    todayFestival: string;
    nextFestival: { name: string; date: string; dayName: string; daysRemaining: number; emoji: string } | null;
  } {
    const todayCal = INDIAN_FESTIVALS.find((f) => f.date === todayYmd);

    // Check if Panchang reported a specific Vrat/Tyohar today
    let panchangFest: string | null = null;
    if (panchangSummary) {
      const noFest = /कोई व्रत या त्यौहार नहीं|no.*festival/i.test(panchangSummary);
      if (!noFest) {
        const vratMatch = panchangSummary.match(/दैनिक उपवास और त्यौहार\s*([^\n।]{3,100})/i);
        const extracted = vratMatch?.[1]?.trim() || panchangSummary.trim();
        if (extracted && !/^\d+,\s*[\p{L}\p{M}\s]+पक्ष/u.test(extracted)) {
          panchangFest = extracted.slice(0, 100);
        }
      }
    }

    let todayFestival = "Aaj koi mukhya tyohar nahi hai (Normal Day)";
    if (todayCal && panchangFest) {
      todayFestival = `${todayCal.emoji} ${todayCal.name} (${panchangFest})`;
    } else if (todayCal) {
      todayFestival = `${todayCal.emoji} ${todayCal.name}`;
    } else if (panchangFest) {
      todayFestival = `🪔 ${panchangFest} (Panchang)`;
    }

    const upcoming = INDIAN_FESTIVALS.filter((f) => f.date > todayYmd).sort((a, b) => a.date.localeCompare(b.date))[0];
    let nextFestival: MorningBriefResult["nextFestival"] = null;
    if (upcoming) {
      const info = formatReadableDateIst(upcoming.date);
      nextFestival = {
        name: upcoming.name,
        date: info.formatted,
        dayName: `${info.weekdayEn}${info.weekdayHi ? ` (${info.weekdayHi})` : ""}`,
        daysRemaining: diffDaysIst(todayYmd, upcoming.date),
        emoji: upcoming.emoji,
      };
    }

    return { todayFestival, nextFestival };
  }

  private pickMotivation(todayYmd: string): string {
    const daySeed = Number(todayYmd.replace(/-/g, "")) || Date.now();
    return MORNING_MOTIVATIONS[daySeed % MORNING_MOTIVATIONS.length];
  }

  /**
   * Builds the complete 5:00 AM IST Morning Brief (Time, Date, Day, Weather, Top 5 News, Education News, Festivals, Motivation).
   */
  public async generateMorningBrief(options?: {
    city?: string;
    overrideNow?: Date;
  }): Promise<MorningBriefResult> {
    const now = options?.overrideNow ?? (await accurateTimeService.ensureSyncedNow());
    const todayYmd = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
    const timeIst = now.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const dateMeta = formatReadableDateIst(todayYmd);

    const prefs = await publicAppNewsService.getPreferences().catch(() => ({
      defaultLocations: [],
      resolvedSlugs: {},
      updatedAt: "",
    }));
    const savedLocs = prefs.defaultLocations || [];
    const city = (options?.city || savedLocs[0] || "Patna").trim();

    // Fetch Weather, Top 5 News, Education News, and Panchang in parallel
    const [forecastRes, currentWeatherRes, topNewsRes, eduNewsRes, panchangRes] = await Promise.allSettled([
      weatherService.getForecast(city, 1),
      weatherService.getCurrentWeather(city),
      savedLocs.length > 0
        ? newsService.getLatestNews("local and national dono", undefined, "in", "en", 5, "hybrid", {
            channel: "morning_brief",
            skipAutoSave: true,
          })
        : newsService.getLatestNews("India breaking top news", undefined, "in", "en", 5, "auto", {
            channel: "morning_brief",
            skipAutoSave: true,
          }),
      newsService.getLatestNews(
        "India education exam result board university NEET JEE UPSC scholarship",
        undefined,
        "in",
        "en",
        4,
        "google",
        { channel: "morning_brief", skipAutoSave: true }
      ),
      publicAppUtilitiesService.getPanchang(city),
    ]);

    // 1. Weather Block
    let weatherBlock = `• ${city}: Mausam data abhi uplabdh nahi hai.`;
    const forecast = forecastRes.status === "fulfilled" && forecastRes.value?.success ? forecastRes.value : null;
    const current = currentWeatherRes.status === "fulfilled" && currentWeatherRes.value?.success ? currentWeatherRes.value : null;

    if (current || forecast) {
      const todayFc = forecast?.forecast?.[0];
      const tempNow = current?.current?.temp_c ?? forecast?.current?.temp_c;
      const feels = current?.current?.feelslike_c ?? forecast?.current?.feelslike_c;
      const cond = current?.current?.condition?.text || todayFc?.condition || "Clear";
      const humidity = current?.current?.humidity ?? forecast?.current?.humidity;
      const wind = current?.current?.wind_kph ?? forecast?.current?.wind_kph;

      const weatherLines: string[] = [];
      if (tempNow !== undefined) {
        weatherLines.push(
          `• *Temp:* ${tempNow}°C${feels !== undefined ? ` (Feels ${feels}°C)` : ""}${
            todayFc ? ` | Min ${todayFc.minTempC}°C / Max ${todayFc.maxTempC}°C` : ""
          }`
        );
      }
      weatherLines.push(`• *Condition:* ${cond}${todayFc ? ` | Rain Chance: ${todayFc.rainChancePct}%` : ""}`);
      if (humidity !== undefined || wind !== undefined) {
        weatherLines.push(
          `• ${humidity !== undefined ? `Humidity: ${humidity}%` : ""}${
            humidity !== undefined && wind !== undefined ? " | " : ""
          }${wind !== undefined ? `Wind: ${wind} km/h` : ""}`
        );
      }
      if (todayFc?.sunrise || todayFc?.sunset) {
        weatherLines.push(`• 🌅 Sunrise: ${todayFc.sunrise || "-"} | 🌇 Sunset: ${todayFc.sunset || "-"}`);
      }
      weatherBlock = weatherLines.join("\n");
    }

    // 2. Festival & Panchang Block
    const panchangData = panchangRes.status === "fulfilled" && panchangRes.value?.success ? panchangRes.value : null;
    const festivalInfo = this.getFestivalInfo(
      todayYmd,
      panchangData?.data?.festivalNote || panchangData?.data?.summary
    );

    // 3. Top 5 News Block
    let topNews: NewsArticle[] = [];
    if (topNewsRes.status === "fulfilled" && topNewsRes.value?.success) {
      topNews = (topNewsRes.value.articles || []).slice(0, 5);
    }

    // 4. Education News Block (fallback query if niche query returns empty)
    let educationNews: NewsArticle[] = [];
    if (eduNewsRes.status === "fulfilled" && eduNewsRes.value?.success) {
      educationNews = (eduNewsRes.value.articles || []).slice(0, 4);
    }
    if (educationNews.length === 0) {
      const eduFallback = await newsService
        .getLatestNews("education exam result India", undefined, "in", "en", 4, "google", {
          channel: "morning_brief",
          skipAutoSave: true,
        })
        .catch(() => null);
      if (eduFallback?.success) {
        educationNews = (eduFallback.articles || []).slice(0, 4);
      }
    }

    // 5. Motivation
    const motivation = this.pickMotivation(todayYmd);

    // Build cleanly arranged WhatsApp/Telegram Brief
    const lines: string[] = [];
    lines.push(`☀️ *GOOD MORNING BOSS!* ⚡`);
    lines.push(`━━━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`🕰️ *Time:* ${timeIst.toUpperCase()} IST`);
    lines.push(`📅 *Date:* ${dateMeta.formatted}`);
    lines.push(`📆 *Day:* ${dateMeta.weekdayEn}${dateMeta.weekdayHi ? ` (${dateMeta.weekdayHi})` : ""}`);
    if (panchangData?.data?.summary) {
      const rawSummary = String(panchangData.data.summary).trim();
      const shortTithi = rawSummary.length > 115 ? `${rawSummary.slice(0, 112).replace(/\s+\S*$/, "")}...` : rawSummary;
      lines.push(`🕉️ *Panchang:* ${shortTithi}`);
    }

    lines.push(``);
    lines.push(`🌤️ *WEATHER (${city.toUpperCase()})*`);
    lines.push(weatherBlock);

    lines.push(``);
    lines.push(`🎉 *FESTIVAL UPDATE*`);
    lines.push(`• *Aaj:* ${festivalInfo.todayFestival}`);
    if (festivalInfo.nextFestival) {
      const nf = festivalInfo.nextFestival;
      const countdown = nf.daysRemaining === 1 ? "Kal hai!" : `${nf.daysRemaining} din baaki`;
      lines.push(`• *Next Festival:* ${nf.emoji} ${nf.name} — ${nf.date} (${nf.dayName}) • _${countdown}_`);
    }

    lines.push(``);
    const newsScopeLabel = savedLocs.length > 0 ? ` (${savedLocs.join(", ")} + India)` : "";
    lines.push(`📰 *TOP 5 NEWS${newsScopeLabel}*`);
    if (topNews.length > 0) {
      topNews.forEach((a, i) => {
        const stamp = a.sourceStamp || a.source || "Google News";
        lines.push(`*${i + 1}.* ${a.title}`);
        lines.push(`   ${a.location ? `📍 ${a.location} | ` : ""}🏷️ _Source: ${stamp}_`);
      });
    } else {
      lines.push(`• Aaj ki top headlines abhi fetch nahi ho sakin.`);
    }

    lines.push(``);
    lines.push(`🎓 *EDUCATION & EXAM NEWS*`);
    if (educationNews.length > 0) {
      educationNews.forEach((a, i) => {
        const stamp = a.sourceStamp || a.source || "Google News";
        lines.push(`*${i + 1}.* ${a.title}`);
        lines.push(`   🏷️ _Source: ${stamp}_`);
      });
    } else {
      lines.push(`• Education updates abhi uplabdh nahi hain.`);
    }

    lines.push(``);
    lines.push(`🔥 *AAJ KA MOTIVATION*`);
    lines.push(`_"${motivation}"_`);
    lines.push(`━━━━━━━━━━━━━━━━━━━━━━`);
    lines.push(`_Friday AI 5:00 AM Daily Brief_ ⚡`);

    return {
      success: true,
      generatedAtIst: `${timeIst.toUpperCase()} IST`,
      dateStr: dateMeta.formatted,
      dayName: `${dateMeta.weekdayEn}${dateMeta.weekdayHi ? ` (${dateMeta.weekdayHi})` : ""}`,
      city,
      todayFestival: festivalInfo.todayFestival,
      nextFestival: festivalInfo.nextFestival,
      topNews,
      educationNews,
      motivation,
      message: lines.join("\n"),
    };
  }
}

export const morningBriefService = new MorningBriefService();
