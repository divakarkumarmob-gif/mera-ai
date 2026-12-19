import { describe, it, expect, afterEach, vi } from "vitest";
import {
  isAllowedYouTubeUrl,
  isAllowedMediaUrl,
  getAllowedMediaPlatform,
  extractInstagramUrl,
  extractFacebookUrl,
  extractYouTubeWatchUrl,
  extractYouTubeSearchQuery,
  extractSpotifyUrl,
  extractSongTitleFromCardText,
  parseVideoDownloadCommand,
  resolveVideoTarget,
  detectExplicitYouTubeAction,
  parseYouTubeChoiceFollowUp,
  handleYouTubeLinkInteraction,
  clearPendingYouTubeChoice,
  getPendingYouTubeChoice,
  cleanSongQueryFromVideoTitle,
  resolvePromptCallbackUrl,
} from "../src/services/videoDownloadService";
import { youtubeService } from "../src/services/youtubeService";
import { youtubeMusicService } from "../src/services/youtubeMusicService";
import { whatsappFeatureEngine } from "../src/services/whatsappFeatureEngine";
import { jioSaavnService } from "../src/services/jioSaavnService";
import { intentClassifierService, IntentContext } from "../src/services/intentClassifierService";
import { semanticIntentEngine } from "../src/services/semanticIntentEngine";

describe("Video Download Service & Music Platform Links", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("validates YouTube hosts strictly against SSRF", () => {
    expect(isAllowedYouTubeUrl("https://www.youtube.com/watch?v=M5bSNRks9as")).toBe(true);
    expect(isAllowedYouTubeUrl("https://youtu.be/M5bSNRks9as")).toBe(true);
    expect(isAllowedYouTubeUrl("https://m.youtube.com/watch?v=M5bSNRks9as")).toBe(true);
    expect(isAllowedYouTubeUrl("https://music.youtube.com/watch?v=M5bSNRks9as")).toBe(true);

    expect(isAllowedYouTubeUrl("https://youtube.com.evil.com/watch?v=abc")).toBe(false);
    expect(isAllowedYouTubeUrl("http://127.0.0.1:8080/watch?v=abc")).toBe(false);
    expect(isAllowedYouTubeUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedYouTubeUrl("file:///etc/passwd")).toBe(false);
  });

  it("extracts watch URLs, search URLs, Spotify URLs, and quoted card titles", () => {
    expect(extractYouTubeWatchUrl("Check https://youtu.be/M5bSNRks9as.")).toBe(
      "https://www.youtube.com/watch?v=M5bSNRks9as"
    );
    expect(
      extractYouTubeSearchQuery(
        "YouTube: https://www.youtube.com/results?search_query=Tere+Naam+official+song"
      )
    ).toBe("Tere Naam official song");
    expect(extractSpotifyUrl("Spotify: https://open.spotify.com/search/Tere%20Naam")).toBe(
      "https://open.spotify.com/search/Tere%20Naam"
    );
    expect(
      extractSongTitleFromCardText(
        "🎵 *FRIDAY FULL SONG PLAYER*\n🎶 *Music:* Tere Naam\n🎤 *Artist:* Udit Narayan"
      )
    ).toBe("Tere Naam Udit Narayan");
  });

  it("recognizes Hindi/English video download commands and ignores document downloads", () => {
    expect(parseVideoDownloadCommand("download")).toEqual({ matched: true, queryOrUrl: "" });
    expect(parseVideoDownloadCommand("download karo")).toEqual({ matched: true, queryOrUrl: "" });
    expect(parseVideoDownloadCommand("video download")).toEqual({ matched: true, queryOrUrl: "" });
    expect(parseVideoDownloadCommand("pura video download karo")).toEqual({ matched: true, queryOrUrl: "" });

    expect(parseVideoDownloadCommand("download Tere Naam")).toEqual({
      matched: true,
      queryOrUrl: "Tere Naam",
    });
    expect(
      parseVideoDownloadCommand("download https://www.youtube.com/watch?v=M5bSNRks9as")
    ).toEqual({
      matched: true,
      queryOrUrl: "https://www.youtube.com/watch?v=M5bSNRks9as",
    });
    expect(
      parseVideoDownloadCommand(
        "ye video bhejo",
        "🎵 *FRIDAY FULL SONG PLAYER*\n▶️ *YouTube:* https://www.youtube.com/watch?v=M5bSNRks9as"
      )
    ).toEqual({ matched: true, queryOrUrl: "" });

    expect(parseVideoDownloadCommand("download my resume pdf").matched).toBe(false);
    expect(parseVideoDownloadCommand("download neet admit card").matched).toBe(false);
    expect(parseVideoDownloadCommand("hello how are you").matched).toBe(false);
  });

  it("resolves target from direct YouTube link, Spotify search link, and lastSong fallback", async () => {
    const searchSpy = vi.spyOn(youtubeMusicService, "searchTracks").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      results: [
        {
          songName: "Tere Naam",
          artistName: "Udit Narayan",
          albumName: "Tere Naam",
          duration: "4:20",
          durationSeconds: 260,
          videoId: "M5bSNRks9as",
          thumbnailUrl: "",
          youtubeUrl: "https://www.youtube.com/watch?v=M5bSNRks9as",
          youtubeMusicUrl: "https://music.youtube.com/watch?v=M5bSNRks9as",
          streamUrl: "",
          audioUrl: "",
        },
      ],
      topTrack: {
        songName: "Tere Naam",
        artistName: "Udit Narayan",
        albumName: "Tere Naam",
        duration: "4:20",
        durationSeconds: 260,
        videoId: "M5bSNRks9as",
        thumbnailUrl: "",
        youtubeUrl: "https://www.youtube.com/watch?v=M5bSNRks9as",
        youtubeMusicUrl: "https://music.youtube.com/watch?v=M5bSNRks9as",
        streamUrl: "",
        audioUrl: "",
      },
      message: "ok",
    });

    const direct = await resolveVideoTarget("https://youtu.be/M5bSNRks9as");
    expect(direct.target?.youtubeUrl).toBe("https://www.youtube.com/watch?v=M5bSNRks9as");
    expect(direct.target?.videoId).toBe("M5bSNRks9as");

    const fromSpotify = await resolveVideoTarget("https://open.spotify.com/search/Tere%20Naam");
    expect(searchSpy).toHaveBeenCalledWith("Tere Naam", 1);
    expect(fromSpotify.target?.youtubeUrl).toBe("https://www.youtube.com/watch?v=M5bSNRks9as");

    const fromLastSong = await resolveVideoTarget("", {
      lastSong: {
        title: "Tere Naam",
        artist: "Udit Narayan",
        ytUrl: "https://www.youtube.com/results?search_query=Tere+Naam",
        spotifyUrl: "https://open.spotify.com/search/Tere%20Naam",
      },
    });
    expect(fromLastSong.target?.youtubeUrl).toBe("https://www.youtube.com/watch?v=M5bSNRks9as");

    const missing = await resolveVideoTarget("", { lastSong: null });
    expect(missing.target).toBeUndefined();
    expect(missing.error).toContain("download Tere Naam");
  });

  it("always includes YouTube and Spotify links + download hint in full song music cards", async () => {
    vi.spyOn(jioSaavnService, "searchSong").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      count: 1,
      songs: [
        {
          id: "tn_1",
          songName: "Tere Naam",
          albumName: "Tere Naam",
          artistName: "Udit Narayan",
          albumArt500: "",
          albumArt150: "",
          audio320kbps: "https://aac.saavncdn.com/473/sample_320.mp4",
          audio160kbps: "https://aac.saavncdn.com/473/sample_160.mp4",
          audio96kbps: "https://aac.saavncdn.com/473/sample_96.mp4",
          hasLyrics: false,
        },
      ],
      message: "ok",
    });

    vi.spyOn(youtubeMusicService, "searchTracks").mockResolvedValue({
      success: true,
      query: "Tere Naam Udit Narayan",
      results: [],
      topTrack: {
        songName: "Tere Naam",
        artistName: "Udit Narayan",
        albumName: "",
        duration: "4:20",
        durationSeconds: 260,
        videoId: "M5bSNRks9as",
        thumbnailUrl: "",
        youtubeUrl: "https://www.youtube.com/watch?v=M5bSNRks9as",
        youtubeMusicUrl: "https://music.youtube.com/watch?v=M5bSNRks9as",
        streamUrl: "",
        audioUrl: "",
      },
      message: "ok",
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("saavncdn.com")) {
        return new Response(Buffer.alloc(50_000, 1), { status: 200 });
      }
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as any;

    const res = await whatsappFeatureEngine.searchMusicWithLyrics("Tere Naam", "Boss", "chat_dl_1", {
      skipBufferDownload: true,
    });

    expect(res.ytUrl).toBe("https://www.youtube.com/watch?v=M5bSNRks9as");
    expect(res.spotifyUrl).toContain("open.spotify.com");
    expect(res.replyText).toContain("https://www.youtube.com/watch?v=M5bSNRks9as");
    expect(res.replyText).toContain("open.spotify.com");
    expect(res.replyText.toLowerCase()).toContain("download");
  });

  it("registers download_youtube_video tool and offline fallback intent", async () => {
    const declarations = semanticIntentEngine.getBossFunctionDeclarations();
    expect(declarations.some((d: any) => d.name === "download_youtube_video")).toBe(true);

    const ctx: IntentContext = {
      platform: "telegram",
      isGroup: false,
      isOwner: true,
      senderName: "DK",
      senderPhone: "919315570187",
      timeOfDay: "12:00 PM",
      userTimezone: "Asia/Kolkata",
    };

    const res = await intentClassifierService.classifyIntent("download", ctx);
    expect(res.action).toBe("download_youtube_video");
  });

  it("prompts Summary / Download as Music / Download as Video for any bare YouTube link and executes follow-ups", async () => {
    const chatId = "yt_choice_test_chat";
    clearPendingYouTubeChoice(chatId);

    vi.spyOn(youtubeService, "getVideoMetadata").mockResolvedValue({
      title: "Sample Lecture Video",
      authorName: "Tech Channel",
      thumbnailUrl: "https://img.youtube.com/vi/OMoU0Pfibc4/hqdefault.jpg",
    });

    const sentTexts: string[] = [];
    let promptedMeta: any = null;

    // 1. Bare YouTube link should ask instead of auto-summarizing or auto-downloading
    const handledLink = await handleYouTubeLinkInteraction({
      chatId,
      text: "https://youtu.be/OMoU0Pfibc4",
      channels: {
        sendText: async (t) => { sentTexts.push(t); },
        sendAudio: async () => {},
        sendVideo: async () => {},
        sendPromptCard: async (promptText, meta) => {
          sentTexts.push(promptText);
          promptedMeta = meta;
        },
      },
    });

    expect(handledLink).toBe(true);
    expect(promptedMeta?.videoId).toBe("OMoU0Pfibc4");
    expect(getPendingYouTubeChoice(chatId)?.youtubeUrl).toBe("https://www.youtube.com/watch?v=OMoU0Pfibc4");
    expect(sentTexts[0]).toContain("Summary");
    expect(sentTexts[0]).toContain("Download as Music");
    expect(sentTexts[0]).toContain("Download as Video");

    // 2. Follow-up "1" or "summary" runs analyzeVideo and sends summary card
    const analyzeSpy = vi.spyOn(youtubeService, "analyzeVideo").mockResolvedValue({
      videoId: "OMoU0Pfibc4",
      title: "Sample Lecture Video",
      channelName: "Tech Channel",
      hasTranscript: true,
      totalCues: 12,
      summary: "Quick summary of the video.",
      keyTakeaways: ["Key point A"],
      chapters: [
        { startSeconds: 0, startFormatted: "00:00", timestampUrl: "https://youtu.be/OMoU0Pfibc4?t=0", title: "Intro", summary: "Opening" },
      ],
    });

    const handledSummary = await handleYouTubeLinkInteraction({
      chatId,
      text: "summary batauu",
      channels: {
        sendText: async (t) => { sentTexts.push(t); },
        sendAudio: async () => {},
        sendVideo: async () => {},
      },
    });

    expect(handledSummary).toBe(true);
    expect(analyzeSpy).toHaveBeenCalledWith("OMoU0Pfibc4");
    expect(sentTexts.some((t) => t.includes("Quick summary of the video."))).toBe(true);

    // 3. Explicit follow-up parsers work without false positives when no prompt exists
    expect(parseYouTubeChoiceFollowUp("download as music", false)?.action).toBe("music");
    expect(parseYouTubeChoiceFollowUp("music", false)).toBeNull();
    expect(parseYouTubeChoiceFollowUp("2", false)).toBeNull();
    expect(parseYouTubeChoiceFollowUp("2", true)?.action).toBe("music");
    expect(parseYouTubeChoiceFollowUp("3", true)?.action).toBe("video");
    expect(parseVideoDownloadCommand("download as music").matched).toBe(false);
    expect(detectExplicitYouTubeAction("https://youtu.be/OMoU0Pfibc4 download as music")).toBe("music");
    expect(detectExplicitYouTubeAction("https://youtu.be/OMoU0Pfibc4")).toBeNull();
  });

  it("supports Instagram and Facebook links with strict SSRF host validation", async () => {
    expect(getAllowedMediaPlatform("https://www.instagram.com/reel/C8xyz123/")).toBe("instagram");
    expect(getAllowedMediaPlatform("https://instagr.am/reel/Abc123")).toBe("instagram");
    expect(getAllowedMediaPlatform("https://www.facebook.com/share/r/12345abc/")).toBe("facebook");
    expect(getAllowedMediaPlatform("https://fb.watch/s0m3ReEl/")).toBe("facebook");

    expect(isAllowedMediaUrl("https://instagram.com.evil.com/reel/abc")).toBe(false);
    expect(isAllowedMediaUrl("https://l.facebook.com/l.php?u=http://127.0.0.1")).toBe(false);
    expect(isAllowedMediaUrl("https://169.254.169.254/reel/1")).toBe(false);

    expect(extractInstagramUrl("Dekho ye https://www.instagram.com/reel/C8xyz123/?igsh=abc!")).toBe(
      "https://www.instagram.com/reel/C8xyz123/?igsh=abc"
    );
    expect(extractFacebookUrl("Check https://fb.watch/s0m3ReEl/.")).toBe("https://fb.watch/s0m3ReEl/");
    expect(extractFacebookUrl("Reel https://www.facebook.com/reel/987654321")).toBe(
      "https://www.facebook.com/reel/987654321"
    );

    expect(parseVideoDownloadCommand("download https://www.instagram.com/reel/C8xyz123/")).toEqual({
      matched: true,
      queryOrUrl: "https://www.instagram.com/reel/C8xyz123/",
    });
    expect(parseVideoDownloadCommand("download https://fb.watch/s0m3ReEl/")).toEqual({
      matched: true,
      queryOrUrl: "https://fb.watch/s0m3ReEl/",
    });

    const igTarget = await resolveVideoTarget("https://www.instagram.com/reel/C8xyz123/");
    expect(igTarget.target?.platform).toBe("instagram");
    expect(igTarget.target?.youtubeUrl).toBe("https://www.instagram.com/reel/C8xyz123/");

    const fbTarget = await resolveVideoTarget("https://www.facebook.com/share/r/12345abc/");
    expect(fbTarget.target?.platform).toBe("facebook");
    expect(fbTarget.target?.youtubeUrl).toBe("https://www.facebook.com/share/r/12345abc/");
  });

  it("cleans noisy YouTube video titles for JioSaavn audio fallback and prevents wrong iTunes overwrite", async () => {
    const cleaned = cleanSongQueryFromVideoTitle(
      "Teri Mitti - Full Audio | Kesari | Akshay Kumar & Parineeti Chopra | Arko | B Praak| Manoj Muntashir"
    );
    expect(cleaned.primarySong).toBe("Teri Mitti");
    expect(cleaned.fullQuery).toBe("Teri Mitti Kesari");

    // Simulate iTunes returning a wrong track while JioSaavn returns the exact requested song
    vi.spyOn(jioSaavnService, "searchSong").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      count: 1,
      songs: [
        {
          id: "tn_exact",
          songName: "Tere Naam",
          albumName: "Tere Naam",
          artistName: "Udit Narayan, Alka Yagnik",
          albumArt500: "",
          albumArt150: "",
          audio320kbps: "https://aac.saavncdn.com/473/9f426a097d7ea98fa7f5aeb243a5c613_320.mp4",
          audio160kbps: "https://aac.saavncdn.com/473/9f426a097d7ea98fa7f5aeb243a5c613_160.mp4",
          audio96kbps: "https://aac.saavncdn.com/473/9f426a097d7ea98fa7f5aeb243a5c613_96.mp4",
          hasLyrics: false,
        },
      ],
      message: "ok",
    });

    vi.spyOn(youtubeMusicService, "searchTracks").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      results: [],
      topTrack: {
        songName: "Tere Naam",
        artistName: "Udit Narayan",
        albumName: "",
        duration: "4:20",
        durationSeconds: 260,
        videoId: "M5bSNRks9as",
        thumbnailUrl: "",
        youtubeUrl: "https://www.youtube.com/watch?v=M5bSNRks9as",
        youtubeMusicUrl: "https://music.youtube.com/watch?v=M5bSNRks9as",
        streamUrl: "",
        audioUrl: "",
      },
      message: "ok",
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("itunes.apple.com")) {
        return new Response(
          JSON.stringify({
            results: [{ trackName: "Tere Bina", artistName: "Other", previewUrl: "https://wrong.example/terebina.m4a" }],
          }),
          { status: 200 }
        );
      }
      return new Response("", { status: 404 });
    }) as any;

    const res = await whatsappFeatureEngine.searchMusicWithLyrics("Tere Naam song sunao", "Boss", "c_fix", {
      skipBufferDownload: true,
    });
    expect(res.trackTitle).toBe("Tere Naam");
    expect(res.previewAudioUrl).toContain("9f426a097d7ea98fa7f5aeb243a5c613");
    expect(res.previewAudioUrl).not.toContain("wrong.example");
  });

  it("prompts all 3 choices (Summary, Download as Music, Download as Video) for bare Instagram and Facebook links", async () => {
    // Instagram bare link
    const igChat = "ig_prompt_chat";
    clearPendingYouTubeChoice(igChat);
    const igPrompts: string[] = [];
    let igMeta: any = null;

    const igHandled = await handleYouTubeLinkInteraction({
      chatId: igChat,
      text: "https://www.instagram.com/reel/C8xyz123/",
      channels: {
        sendText: async (t) => { igPrompts.push(t); },
        sendAudio: async () => {},
        sendVideo: async () => {},
        sendPromptCard: async (t, meta) => {
          igPrompts.push(t);
          igMeta = meta;
        },
      },
    });

    expect(igHandled).toBe(true);
    expect(igPrompts[0]).toContain("Instagram Link Detected");
    expect(igPrompts[0]).toContain("Summary");
    expect(igPrompts[0]).toContain("Download as Music");
    expect(igPrompts[0]).toContain("Download as Video");
    expect(Buffer.byteLength(`yt_choice:summary:${igMeta.videoId}`)).toBeLessThanOrEqual(64);
    expect(resolvePromptCallbackUrl(igChat, igMeta.videoId)).toBe("https://www.instagram.com/reel/C8xyz123/");

    // Facebook bare link
    const fbChat = "fb_prompt_chat";
    clearPendingYouTubeChoice(fbChat);
    const fbPrompts: string[] = [];
    let fbMeta: any = null;

    const fbHandled = await handleYouTubeLinkInteraction({
      chatId: fbChat,
      text: "https://fb.watch/s0m3ReEl/",
      channels: {
        sendText: async (t) => { fbPrompts.push(t); },
        sendAudio: async () => {},
        sendVideo: async () => {},
        sendPromptCard: async (t, meta) => {
          fbPrompts.push(t);
          fbMeta = meta;
        },
      },
    });

    expect(fbHandled).toBe(true);
    expect(fbPrompts[0]).toContain("Facebook Link Detected");
    expect(fbPrompts[0]).toContain("Summary");
    expect(fbPrompts[0]).toContain("Download as Music");
    expect(fbPrompts[0]).toContain("Download as Video");
    expect(Buffer.byteLength(`yt_choice:video:${fbMeta.videoId}`)).toBeLessThanOrEqual(64);
    expect(resolvePromptCallbackUrl(fbChat, fbMeta.videoId)).toBe("https://fb.watch/s0m3ReEl/");
  });
});
