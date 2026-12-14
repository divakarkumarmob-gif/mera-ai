import { describe, it, expect, vi, afterEach } from "vitest";
import { HumanBrowserService, humanBrowserService } from "../src/services/humanBrowserService";
import { semanticIntentEngine, BOSS_ECOSYSTEM_TOOL_DECLARATIONS } from "../src/services/semanticIntentEngine";
import { fridayFunctionDeclarations } from "../src/live/liveToolDeclarations";
import { geminiKeyPoolService } from "../src/services/geminiKeyPoolService";
import { publicApisService } from "../src/services/publicApisService";

describe("Autonomous Chromium Live Web Research Engine", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks private, loopback, metadata, intranet, and non-HTTP(S) URLs via SSRF guard", () => {
    expect(HumanBrowserService.isSafePublicHttpUrl("https://www.cricbuzz.com/live-cricket-scores")).toBe(true);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://espncricinfo.com/live-cricket-score")).toBe(true);

    // Unsafe / SSRF targets
    expect(HumanBrowserService.isSafePublicHttpUrl("http://localhost:3000/api")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://127.0.0.1:8080/admin")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://192.168.1.1")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://10.0.0.5/secret")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://172.16.0.10")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://[::1]:5000")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("http://metadata.internal/token")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("file:///etc/passwd")).toBe(false);
    expect(HumanBrowserService.isSafePublicHttpUrl("javascript:alert(1)")).toBe(false);
  });

  it("prioritizes authoritative domain URLs for cricket and blocks SSRF links in organic results", () => {
    const picked = HumanBrowserService.pickBestWebsiteUrl("India vs Australia live cricket score", [
      { title: "Local Exploit", snippet: "bad", link: "http://127.0.0.1:9000/leak" },
      { title: "Google Search", snippet: "google", link: "https://www.google.com/search?q=ind+vs+aus" },
      { title: "Random Blog", snippet: "some opinion", link: "https://randomcricketblog.example.com/post" },
      {
        title: "IND vs AUS Live Score | Cricbuzz",
        snippet: "India 245/3 in 38.2 overs",
        link: "https://www.cricbuzz.com/live-cricket-scores/12345/ind-vs-aus",
      },
    ]);

    expect(picked).toBe("https://www.cricbuzz.com/live-cricket-scores/12345/ind-vs-aus");
  });

  it("searches, opens the top safe website in Chromium, extracts live text, and summarizes with source URL", async () => {
    const searchSpy = vi.spyOn(humanBrowserService, "searchGoogleAndInspect").mockResolvedValue({
      success: true,
      url: "https://www.google.com/search?q=ind+vs+aus",
      title: "Google Search",
      summary: "Google SERP",
      extractedData: {
        directAnswer: "IND 245/3 (38.2 ov)",
        organicResults: [
          { title: "Unsafe", snippet: "local", link: "http://169.254.169.254/latest/meta-data" },
          {
            title: "India vs Australia Live Cricket Score",
            snippet: "IND 245/3 vs AUS",
            link: "https://www.cricbuzz.com/live-cricket-scores/ind-vs-aus",
          },
        ],
      },
    });

    const browseSpy = vi.spyOn(humanBrowserService, "browseUrl").mockResolvedValue({
      success: true,
      url: "https://www.cricbuzz.com/live-cricket-scores/ind-vs-aus",
      title: "India vs Australia Live Score - Cricbuzz",
      summary:
        "India 245/3 in 38.2 overs. Virat Kohli 92*(78), Shubman Gill 64(55). India need 45 runs in 70 balls to win at MCG.",
    });

    vi.spyOn(geminiKeyPoolService, "executeWithRetry").mockResolvedValue(
      "🏏 *IND vs AUS Live Score:* India 245/3 (38.2 ov) — Kohli 92*, Gill 64. Jeet ke liye 70 balls me 45 runs chahiye.\n\n🔗 Source: https://www.cricbuzz.com/live-cricket-scores/ind-vs-aus"
    );

    const res = await humanBrowserService.searchAndSummarizeLiveWebsite("India vs Australia live cricket score");

    expect(res.success).toBe(true);
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(browseSpy).toHaveBeenCalledWith(
      "https://www.cricbuzz.com/live-cricket-scores/ind-vs-aus",
      expect.objectContaining({ extractText: true })
    );
    expect(res.openedUrl).toBe("https://www.cricbuzz.com/live-cricket-scores/ind-vs-aus");
    expect(res.summary).toContain("245/3");
    expect(res.summary).toContain("cricbuzz.com");
  });

  it("falls back automatically to Chromium live web research inside get_cricket_scores when cricket API has no active matches", async () => {
    vi.spyOn(publicApisService, "getCricketScores").mockResolvedValue({
      success: true,
      count: 0,
      matches: [],
      message: "Abhi koi major live match active nahi hai.",
    });

    const liveResearchSpy = vi
      .spyOn(humanBrowserService, "searchAndSummarizeLiveWebsite")
      .mockResolvedValue({
        success: true,
        url: "https://www.espncricinfo.com/live-cricket-score",
        openedUrl: "https://www.espncricinfo.com/live-cricket-score",
        title: "IPL Live Score",
        summary: "🏏 MI 184/4 (18.0 ov) vs CSK on ESPNcricinfo\n🔗 Source: https://www.espncricinfo.com/live-cricket-score",
      });

    const toolRes = await semanticIntentEngine.executeTool(
      "get_cricket_scores",
      { teamOrQuery: "MI vs CSK" },
      { channel: "whatsapp", senderName: "Boss", chatId: "919999999999@s.whatsapp.net", isOwner: true }
    );

    expect(liveResearchSpy).toHaveBeenCalledTimes(1);
    expect(toolRes.success).toBe(true);
    expect(toolRes.source).toBe("chromium_live_web");
    expect(toolRes.message).toContain("MI 184/4");
  });

  it("registers chromium_live_web_research in Boss ecosystem tools & Live declarations and enforces owner guard", async () => {
    expect(BOSS_ECOSYSTEM_TOOL_DECLARATIONS.some((t) => t.name === "chromium_live_web_research")).toBe(true);
    expect(fridayFunctionDeclarations.some((t) => t.name === "chromium_live_web_research")).toBe(true);

    const blocked = await semanticIntentEngine.executeTool(
      "chromium_live_web_research",
      { query: "latest nifty score" },
      { channel: "whatsapp", senderName: "Stranger", chatId: "910000000000@s.whatsapp.net", isOwner: false }
    );
    expect(blocked.success).toBe(false);
    expect(blocked.message).toContain("Unauthorized");
  });
});
