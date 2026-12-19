import { describe, it, expect, afterEach, vi } from "vitest";
import { whatsappFeatureEngine } from "../src/services/whatsappFeatureEngine";
import { semanticIntentEngine } from "../src/services/semanticIntentEngine";
import { intentClassifierService, IntentContext } from "../src/services/intentClassifierService";
import { jioSaavnService } from "../src/services/jioSaavnService";

describe("Music Audio Delivery Fix (WhatsApp & Telegram)", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("downloads full JioSaavn audio even when user does not type 'preview'", async () => {
    vi.spyOn(jioSaavnService, "searchSong").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      count: 1,
      songs: [
        {
          id: "tn_1",
          songName: "Tere Naam",
          albumName: "Tere Naam",
          artistName: "Udit Narayan, Alka Yagnik",
          albumArt500: "https://example.com/art.jpg",
          albumArt150: "https://example.com/art150.jpg",
          audio320kbps: "https://aac.saavncdn.com/473/sample_320.mp4",
          audio160kbps: "https://aac.saavncdn.com/473/sample_160.mp4",
          audio96kbps: "https://aac.saavncdn.com/473/sample_96.mp4",
          hasLyrics: false,
        },
      ],
      message: "ok",
    });

    const fakeMp4 = Buffer.alloc(120_000, 1);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("saavncdn.com")) {
        return new Response(fakeMp4, { status: 200 });
      }
      if (url.includes("itunes.apple.com")) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      return new Response("", { status: 404 });
    }) as any;

    const res = await whatsappFeatureEngine.searchMusicWithLyrics("Tere Naam", "Boss", "chat1");
    expect(res.audioBuffer).not.toBeNull();
    expect(res.audioBuffer?.length).toBe(120_000);
    expect(res.trackTitle).toBe("Tere Naam");
    expect(res.replyText).toContain("FRIDAY FULL SONG PLAYER");
  });

  it("dispatches audio via sendAudioFn in semanticIntentEngine and sets audioSent: true", async () => {
    vi.spyOn(whatsappFeatureEngine, "searchMusicWithLyrics").mockResolvedValue({
      replyText: "🎵 Tere Naam",
      trackTitle: "Tere Naam",
      artistName: "Udit Narayan",
      ytUrl: "https://youtube.com/results?search_query=Tere+Naam",
      spotifyUrl: "https://open.spotify.com/search/Tere%20Naam",
      previewAudioUrl: "https://aac.saavncdn.com/473/sample_160.mp4",
      audioBuffer: Buffer.alloc(80_000, 2),
      isPreviewRequested: true,
    });

    const sendAudioFn = vi.fn(async () => ({ success: true }));
    const result = await semanticIntentEngine.executeTool(
      "search_or_play_music",
      { songQuery: "Tere Naam" },
      {
        channel: "telegram",
        senderName: "Boss",
        chatId: "999",
        isOwner: true,
        sendAudioFn,
      }
    );

    expect(sendAudioFn).toHaveBeenCalledTimes(1);
    expect(result.audioSent).toBe(true);
    expect(result.message).toContain("ALREADY SENT");
  });

  it("classifies 'Tere Naam gaana bhejo' as play_music in offline fallback", async () => {
    const ctx: IntentContext = {
      platform: "whatsapp",
      isGroup: false,
      isOwner: true,
      senderName: "DK",
      senderPhone: "919315570187",
      timeOfDay: "12:00 PM",
      userTimezone: "Asia/Kolkata",
    };

    const res = await intentClassifierService.classifyIntent("Tere Naam gaana bhejo", ctx);
    expect(res.action).toBe("play_music");
    expect(res.parameters.songQuery.toLowerCase()).toContain("tere naam");
  });

  it("supports zero-download URL-first mode for Telegram without downloading bytes into RAM", async () => {
    vi.spyOn(jioSaavnService, "searchSong").mockResolvedValue({
      success: true,
      query: "Tere Naam",
      count: 1,
      songs: [
        {
          id: "tn_url",
          songName: "Tere Naam",
          albumName: "Tere Naam",
          artistName: "Udit Narayan, Alka Yagnik",
          albumArt500: "https://example.com/art.jpg",
          albumArt150: "https://example.com/art150.jpg",
          audio320kbps: "https://aac.saavncdn.com/473/sample_320.mp4",
          audio160kbps: "https://aac.saavncdn.com/473/sample_160.mp4",
          audio96kbps: "https://aac.saavncdn.com/473/sample_96.mp4",
          hasLyrics: false,
        },
      ],
      message: "ok",
    });

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 }));
    globalThis.fetch = fetchSpy as any;

    const res = await whatsappFeatureEngine.searchMusicWithLyrics("Tere Naam", "Boss", "tg1", {
      skipBufferDownload: true,
    });

    expect(res.audioBuffer).toBeNull();
    expect(res.previewAudioUrl).toBe("https://aac.saavncdn.com/473/sample_160.mp4");
    expect(res.replyText).toContain("FRIDAY FULL SONG PLAYER");
    // Ensure saavncdn.com was NOT downloaded by Friday server
    const saavnFetched = fetchSpy.mock.calls.some((c: any[]) => String(c[0]).includes("saavncdn.com"));
    expect(saavnFetched).toBe(false);
  });
});
