import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import youtubedl from "youtube-dl-exec";
import { youtubeMusicService } from "./youtubeMusicService";
import { youtubeService } from "./youtubeService";
import { whatsappFeatureEngine } from "./whatsappFeatureEngine";

const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "music.youtube.com",
]);

const ALLOWED_INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
]);

const ALLOWED_FACEBOOK_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "fb.watch",
  "www.fb.watch",
]);

export type SocialMediaPlatform = "youtube" | "instagram" | "facebook";

const NON_VIDEO_DOWNLOAD_NOUNS =
  /\b(pdf|docx?|xlsx?|csv|pptx?|apk|exe|msi|zip|rar|tar|gz|image|photo|pic|wallpaper|resume|cv|admit\s*card|hall\s*ticket|certificate|bill|receipt|invoice|report|screenshot|form|syllabus|timetable|notice)\b/i;

export interface ResolvedVideoTarget {
  youtubeUrl: string;
  videoId: string;
  title: string;
  artist: string;
  spotifyUrl: string;
  platform?: SocialMediaPlatform;
}

export interface VideoDownloadResult {
  success: boolean;
  videoBuffer?: Buffer;
  youtubeUrl?: string;
  spotifyUrl?: string;
  videoId?: string;
  title?: string;
  artist?: string;
  fileSizeMB?: number;
  message: string;
}

export interface AudioDownloadResult {
  success: boolean;
  audioBuffer?: Buffer;
  mimeType?: string;
  youtubeUrl?: string;
  spotifyUrl?: string;
  videoId?: string;
  title?: string;
  artist?: string;
  fileSizeMB?: number;
  message: string;
}

export type YouTubeLinkAction = "summary" | "music" | "video";

export interface PendingYouTubeChoice {
  videoId: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  timestamp: number;
}

export interface YouTubeChannelCallbacks {
  sendText: (text: string) => Promise<any>;
  sendAudio: (audioBuffer: Buffer, caption: string, title?: string, artist?: string, mimeType?: string) => Promise<any>;
  sendVideo: (videoBuffer: Buffer, caption: string) => Promise<any>;
  sendStatus?: (kind: "typing" | "upload_audio" | "upload_video") => Promise<any>;
  sendPromptCard?: (promptText: string, meta: PendingYouTubeChoice) => Promise<any>;
}

const PENDING_YT_TTL_MS = 15 * 60 * 1000;
const pendingYouTubeChoiceMap = new Map<string, PendingYouTubeChoice>();
const promptIdToUrlMap = new Map<string, string>();

export function resolvePromptCallbackUrl(chatId: string, promptKey: string): string {
  const fromKeyMap = promptIdToUrlMap.get(promptKey);
  if (fromKeyMap && isAllowedMediaUrl(fromKeyMap)) return fromKeyMap;

  const pending = getPendingYouTubeChoice(chatId);
  if (pending && (pending.videoId === promptKey || !promptKey) && isAllowedMediaUrl(pending.youtubeUrl)) {
    return pending.youtubeUrl;
  }

  return `https://www.youtube.com/watch?v=${promptKey}`;
}

function buildCompactPromptKey(platform: SocialMediaPlatform, rawUrl: string): string {
  if (platform === "youtube") {
    return youtubeService.extractVideoId(rawUrl) || `yt_${crypto.createHash("sha1").update(rawUrl).digest("hex").slice(0, 8)}`;
  }
  const prefix = platform === "instagram" ? "ig" : "fb";
  return `${prefix}_${crypto.createHash("sha1").update(rawUrl).digest("hex").slice(0, 10)}`;
}

export interface LastSongSnapshot {
  title: string;
  artist?: string;
  ytUrl?: string;
  spotifyUrl?: string;
}

function getFfmpegBinaryPath(): string | undefined {
  try {
    const req = createRequire(
      typeof __filename === "string" && __filename.length > 0
        ? __filename
        : path.join(process.cwd(), "package.json")
    );
    const resolved = req("ffmpeg-static");
    if (typeof resolved === "string" && resolved.length > 0 && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // Fall back to direct node_modules binary path
  }
  const directBin = path.join(
    process.cwd(),
    "node_modules",
    "ffmpeg-static",
    process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"
  );
  return fs.existsSync(directBin) ? directBin : undefined;
}

export function getAllowedMediaPlatform(rawUrl: string): SocialMediaPlatform | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_YOUTUBE_HOSTS.has(host)) return "youtube";
    if (ALLOWED_INSTAGRAM_HOSTS.has(host)) return "instagram";
    if (ALLOWED_FACEBOOK_HOSTS.has(host)) return "facebook";
    return null;
  } catch {
    return null;
  }
}

export function isAllowedYouTubeUrl(rawUrl: string): boolean {
  return getAllowedMediaPlatform(rawUrl) === "youtube";
}

export function isAllowedMediaUrl(rawUrl: string): boolean {
  return getAllowedMediaPlatform(rawUrl) !== null;
}

export function extractInstagramUrl(text?: string): string | null {
  if (!text) return null;
  const match = text.match(
    /https?:\/\/(?:www\.|m\.)?(?:instagram\.com\/(?:reel|reels|p|tv|stories|share)\/[^\s<>()]+|instagr\.am\/(?:reel|p|tv)\/[^\s<>()]+)/i
  );
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?]+$/, "");
  return getAllowedMediaPlatform(candidate) === "instagram" ? candidate : null;
}

export function extractFacebookUrl(text?: string): string | null {
  if (!text) return null;
  const match = text.match(
    /https?:\/\/(?:(?:www\.|m\.|web\.)?facebook\.com\/(?:reel|reels|watch\/?\?|share\/[rvp]\/|story\.php\?|video\.php\?|[^\s<>()]+?\/(?:videos|reel|posts)\/)[^\s<>()]*|(?:www\.)?fb\.watch\/[^\s<>()]+)/i
  );
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?]+$/, "");
  return getAllowedMediaPlatform(candidate) === "facebook" ? candidate : null;
}

export function extractSocialMediaUrl(
  text?: string
): { url: string; platform: SocialMediaPlatform } | null {
  const yt = extractYouTubeWatchUrl(text);
  if (yt) return { url: yt, platform: "youtube" };
  const ig = extractInstagramUrl(text);
  if (ig) return { url: ig, platform: "instagram" };
  const fb = extractFacebookUrl(text);
  if (fb) return { url: fb, platform: "facebook" };
  return null;
}

export function extractYouTubeWatchUrl(text?: string): string | null {
  if (!text) return null;
  const match = text.match(
    /https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?[^\s<>()]+|shorts\/[\w-]+[^\s<>()]*)|youtu\.be\/[\w-]+[^\s<>()]*)/i
  );
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?]+$/, "");
  if (!isAllowedYouTubeUrl(candidate)) return null;
  const id = youtubeService.extractVideoId(candidate);
  if (!id) return null;
  return `https://www.youtube.com/watch?v=${id}`;
}

export function extractYouTubeSearchQuery(text?: string): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/results\?[^\s<>()]+/i);
  if (!match) return null;
  try {
    const u = new URL(match[0].replace(/[),.;]+$/, ""));
    if (!isAllowedYouTubeUrl(u.toString())) return null;
    const q = u.searchParams.get("search_query")?.trim();
    return q || null;
  } catch {
    return null;
  }
}

export function extractSpotifyUrl(text?: string): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/open\.spotify\.com\/[^\s<>()]+/i);
  if (!match) return null;
  return match[0].replace(/[),.;]+$/, "");
}

function extractQueryFromSpotifyUrl(spotifyUrl: string): string | null {
  try {
    const u = new URL(spotifyUrl);
    if (u.hostname.toLowerCase() !== "open.spotify.com") return null;
    const searchPrefix = "/search/";
    if (u.pathname.startsWith(searchPrefix)) {
      const encoded = u.pathname.slice(searchPrefix.length).split("/")[0];
      return encoded ? decodeURIComponent(encoded).trim() : null;
    }
  } catch {
    return null;
  }
  return null;
}

async function resolveSpotifyTrackTitle(spotifyUrl: string): Promise<string | null> {
  const fromSearch = extractQueryFromSpotifyUrl(spotifyUrl);
  if (fromSearch) return fromSearch;

  try {
    const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string; author_name?: string };
    const title = [data.title, data.author_name].filter(Boolean).join(" ").trim();
    return title || null;
  } catch {
    return null;
  }
}

export function extractSongTitleFromCardText(text?: string): string | null {
  if (!text) return null;
  const musicMatch = text.match(/\*?Music:\*?\s*([^\n\r]+)/i);
  const artistMatch = text.match(/\*(?:Artist|Singer(?:\(s\))?):\*?\s*([^\n\r]+)/i);
  if (!musicMatch) return null;
  const title = musicMatch[1].trim();
  const artist = artistMatch?.[1]?.trim();
  if (!title) return null;
  return artist && artist.toLowerCase() !== "artist" && artist.toLowerCase() !== "popular track"
    ? `${title} ${artist}`
    : title;
}

export function parseVideoDownloadCommand(
  rawText: string,
  quotedText?: string
): { matched: boolean; queryOrUrl: string } {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return { matched: false, queryOrUrl: "" };

  const normalized = trimmed
    .toLowerCase()
    .replace(/[!.,?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Do not treat explicit audio/music-only download requests as video downloads
  if (
    /\b(?:as\s+(?:music|audio)|audio\s+download|download\s+audio|music\s+download|download\s+music|mp3|m4a)\b/i.test(
      normalized
    )
  ) {
    return { matched: false, queryOrUrl: "" };
  }

  // Direct short command: "download", "download karo", "video download", "pura video download karo", etc.
  const exactFollowUpRegex =
    /^(?:@(?:friday|download|video)\s+)?(?:(?:please|pls|bhai|yaar|friday)\s+)?(?:(?:full|pura|poora|complete|iska|is\s+ka|ye|yeh|isko|this|that)\s+)?(?:(?:youtube|yt|song|music|gana|gaana)\s+)?(?:video\s+)?download(?:\s+(?:karo|kro|kar|kr|kardo|kar\s+do|bhejo|do|please|pls|karna|video))?$/i;
  if (exactFollowUpRegex.test(normalized)) {
    return { matched: true, queryOrUrl: "" };
  }

  // Quoted-reply triggers when replying to a song/music/video card: "isko video me bhejo", "ye video bhejo", "video bhejo"
  const isMusicQuoted =
    !!quotedText &&
    (/youtube\.com|youtu\.be|open\.spotify\.com/i.test(quotedText) ||
      /FRIDAY\s+(?:FULL\s+SONG\s+PLAYER|AUDIO\s+PREVIEW|AI\s+SONG\s+RADAR|TOP\s+5\s+PLAYLIST|MUSIC\s+DISCOVERY)/i.test(
        quotedText
      ));
  if (
    isMusicQuoted &&
    /^(?:(?:isko|ye|yeh|is\s+song\s+ka|iska)\s+)?(?:full\s+|pura\s+|poora\s+)?video\s+(?:bhejo|do|chahiye|send|karo)$/i.test(
      normalized
    )
  ) {
    return { matched: true, queryOrUrl: "" };
  }

  // Explicit YouTube / Instagram / Facebook / Spotify URL combined with download intent
  const urlInText =
    extractYouTubeWatchUrl(trimmed) ||
    extractInstagramUrl(trimmed) ||
    extractFacebookUrl(trimmed) ||
    extractSpotifyUrl(trimmed);
  if (urlInText && /\b(download|dl|video|mp4|bhejo|nikalo|save)\b/i.test(normalized)) {
    return { matched: true, queryOrUrl: urlInText };
  }

  // Parameterized commands: "download video <song>", "video download <song>", "download song <song>", "download <song> video"
  const explicitVideoPrefix = trimmed.match(
    /^(?:@(?:download|video)\s+)?(?:(?:download\s+(?:the\s+)?(?:full\s+|pura\s+|poora\s+)?(?:youtube\s+|yt\s+)?(?:video|song|gaana|gana))|(?:video\s+download(?:\s+(?:karo|kar|of|for))?))\s+(.+)$/i
  );
  if (explicitVideoPrefix?.[1]) {
    const target = explicitVideoPrefix[1].replace(/\s+(?:karo|kr|kar|please|pls)$/i, "").trim();
    if (target && !NON_VIDEO_DOWNLOAD_NOUNS.test(target)) {
      return { matched: true, queryOrUrl: target };
    }
  }

  const suffixVideoDownload = trimmed.match(
    /^(.+?)\s+(?:ka\s+)?(?:full\s+|pura\s+|poora\s+)?video\s+download(?:\s+(?:karo|kr|kar|bhejo))?$/i
  );
  if (suffixVideoDownload?.[1] && !NON_VIDEO_DOWNLOAD_NOUNS.test(suffixVideoDownload[1])) {
    return { matched: true, queryOrUrl: suffixVideoDownload[1].trim() };
  }

  // Generic "download <query>" (guard against non-video downloads like pdf/admit card/resume)
  const genericDownloadPrefix = trimmed.match(/^download\s+(.+)$/i);
  if (genericDownloadPrefix?.[1]) {
    const arg = genericDownloadPrefix[1]
      .replace(/\s+(?:video|song|karo|kr|kar|please|pls)$/i, "")
      .trim();
    if (arg && !NON_VIDEO_DOWNLOAD_NOUNS.test(trimmed)) {
      return { matched: true, queryOrUrl: arg };
    }
  }

  return { matched: false, queryOrUrl: "" };
}

async function resolveSearchToTarget(
  query: string,
  fallbackSpotifyUrl?: string
): Promise<ResolvedVideoTarget | null> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return null;

  const { topTrack } = await youtubeMusicService.searchTracks(cleanQuery, 1);
  if (!topTrack?.videoId || !topTrack.youtubeUrl) return null;

  const normalizedYt = `https://www.youtube.com/watch?v=${topTrack.videoId}`;
  if (!isAllowedYouTubeUrl(normalizedYt)) return null;

  const title = topTrack.songName || cleanQuery;
  const artist = topTrack.artistName || "";
  const spotifyUrl =
    fallbackSpotifyUrl ||
    `https://open.spotify.com/search/${encodeURIComponent(`${title} ${artist}`.trim())}`;

  return {
    youtubeUrl: normalizedYt,
    videoId: topTrack.videoId,
    title,
    artist,
    spotifyUrl,
  };
}

export async function resolveVideoTarget(
  queryOrUrl: string,
  options?: {
    chatId?: string;
    quotedText?: string;
    lastSong?: LastSongSnapshot | null;
  }
): Promise<{ target?: ResolvedVideoTarget; error?: string }> {
  const trimmedInput = (queryOrUrl || "").trim();
  const quoted = options?.quotedText || "";

  // 1. Direct Instagram / Facebook Reel or Video URL in query or quoted reply
  const directSocialUrl =
    extractInstagramUrl(trimmedInput) ||
    extractFacebookUrl(trimmedInput) ||
    extractInstagramUrl(quoted) ||
    extractFacebookUrl(quoted);
  if (directSocialUrl) {
    const platform = getAllowedMediaPlatform(directSocialUrl) || "instagram";
    const slugMatch = directSocialUrl.match(/\/(?:reel|reels|p|tv|videos|share\/[rvp])\/([a-zA-Z0-9_-]+)/i);
    const idSlug = slugMatch?.[1] || String(Date.now());
    const label = platform === "instagram" ? "Instagram Reel / Video" : "Facebook Video";
    return {
      target: {
        youtubeUrl: directSocialUrl,
        videoId: `${platform}_${idSlug}`,
        title: label,
        artist: platform === "instagram" ? "Instagram" : "Facebook",
        spotifyUrl: "",
        platform,
      },
    };
  }

  // 2. Direct YouTube watch URL in query or quoted reply
  const directWatchUrl = extractYouTubeWatchUrl(trimmedInput) || extractYouTubeWatchUrl(quoted);
  if (directWatchUrl) {
    const videoId = youtubeService.extractVideoId(directWatchUrl) || "";
    let title = "YouTube Video";
    let artist = "";
    try {
      const meta = await Promise.race([
        youtubeService.getVideoMetadata(videoId),
        new Promise<null>((r) => setTimeout(() => r(null), 2500)),
      ]);
      if (meta?.title) title = meta.title;
      if (meta?.authorName) artist = meta.authorName;
    } catch {
      // Non-fatal: continue with direct videoId
    }
    return {
      target: {
        youtubeUrl: directWatchUrl,
        videoId,
        title,
        artist,
        spotifyUrl:
          title !== "YouTube Video"
            ? `https://open.spotify.com/search/${encodeURIComponent(title)}`
            : "https://open.spotify.com",
        platform: "youtube",
      },
    };
  }

  // 2. YouTube search URL in input or quoted reply
  const ytSearchQuery = extractYouTubeSearchQuery(trimmedInput) || extractYouTubeSearchQuery(quoted);
  if (ytSearchQuery) {
    const resolved = await resolveSearchToTarget(ytSearchQuery);
    if (resolved) return { target: resolved };
  }

  // 3. Spotify URL in input or quoted reply
  const spotifyUrl = extractSpotifyUrl(trimmedInput) || extractSpotifyUrl(quoted);
  if (spotifyUrl) {
    const spotifyQuery = await resolveSpotifyTrackTitle(spotifyUrl);
    if (spotifyQuery) {
      const resolved = await resolveSearchToTarget(spotifyQuery, spotifyUrl);
      if (resolved) return { target: resolved };
    }
  }

  // 4. Explicit text query (e.g. "download Tere Naam")
  if (trimmedInput) {
    const resolved = await resolveSearchToTarget(trimmedInput);
    if (resolved) return { target: resolved };
    return {
      error: `❌ "${trimmedInput}" ke liye downloadable YouTube video nahi mila. Kripya exact song name ya YouTube link bhejein.`,
    };
  }

  // 5. Follow-up from chat's last song memory
  const lastSong =
    options?.lastSong !== undefined
      ? options.lastSong
      : options?.chatId
        ? whatsappFeatureEngine.getLastSong(options.chatId)
        : null;

  if (lastSong) {
    const cachedWatch = extractYouTubeWatchUrl(lastSong.ytUrl);
    if (cachedWatch) {
      const videoId = youtubeService.extractVideoId(cachedWatch) || "";
      return {
        target: {
          youtubeUrl: cachedWatch,
          videoId,
          title: lastSong.title,
          artist: lastSong.artist || "",
          spotifyUrl:
            lastSong.spotifyUrl ||
            `https://open.spotify.com/search/${encodeURIComponent(`${lastSong.title} ${lastSong.artist || ""}`.trim())}`,
        },
      };
    }

    const lastQuery = `${lastSong.title} ${lastSong.artist || ""}`.trim();
    const resolved = await resolveSearchToTarget(lastQuery, lastSong.spotifyUrl);
    if (resolved) {
      return {
        target: {
          ...resolved,
          title: resolved.title || lastSong.title,
          artist: resolved.artist || lastSong.artist || "",
        },
      };
    }
  }

  // 6. Quoted card text extraction fallback
  const quotedTitle = extractSongTitleFromCardText(quoted);
  if (quotedTitle) {
    const resolved = await resolveSearchToTarget(quotedTitle);
    if (resolved) return { target: resolved };
  }

  return {
    error:
      "ℹ️ Koi recent song ya YouTube link nahi mila!\nPehle koi gaana mangwayein (e.g. `Tere Naam`) ya seedha likhein:\n• `download Tere Naam`\n• `download <youtube link>`",
  };
}

async function prepareOptionalCookieFile(
  tmpDir: string,
  platform: SocialMediaPlatform
): Promise<string | undefined> {
  if (platform !== "youtube") return undefined;
  const b64 = (process.env.YOUTUBE_COOKIES_B64 || "").trim();
  const raw = (process.env.YOUTUBE_COOKIES || "").trim();
  let cookieContent = "";
  if (b64) {
    try {
      cookieContent = Buffer.from(b64, "base64").toString("utf8").trim();
    } catch {
      cookieContent = "";
    }
  } else if (raw) {
    cookieContent = raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw;
  }
  if (!cookieContent) return undefined;
  const cookiePath = path.join(tmpDir, "yt_cookies.txt");
  await fs.promises.writeFile(cookiePath, cookieContent, { mode: 0o600 });
  return cookiePath;
}

export function cleanSongQueryFromVideoTitle(rawTitle: string): { fullQuery: string; primarySong: string } {
  const parts = String(rawTitle || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .split("|")
    .map((p) =>
      p
        .replace(
          /\b(?:full\s*(?:audio|video|song)|official\s*(?:video|audio|music\s*video|teaser|trailer)|lyrical\s*(?:video)?|with\s*lyrics|4k|hd|8k|1080p|uhd|status|shorts)\b/gi,
          " "
        )
        .replace(/[-–—]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((p) => p.length >= 2);

  const primarySong = parts[0] || "";
  const fullQuery = parts.slice(0, 2).join(" ").trim() || primarySong;
  return { fullQuery, primarySong };
}

async function runYtDlpDownloadToTempDir(
  youtubeUrl: string,
  tmpDir: string,
  fileStem: string,
  format: string,
  extraOptions: Record<string, any>,
  maxSizeMB: number,
  timeoutMs: number,
  cookiePath?: string
): Promise<{ buffer: Buffer; ext: string } | null> {
  const ffmpegLocation = getFfmpegBinaryPath();
  const options: Record<string, any> = {
    output: path.join(tmpDir, `${fileStem}.%(ext)s`),
    format,
    noCheckCertificates: true,
    noWarnings: true,
    noPlaylist: true,
    maxFilesize: `${maxSizeMB}M`,
    ...extraOptions,
  };
  if (ffmpegLocation) {
    options.ffmpegLocation = ffmpegLocation;
  }
  if (cookiePath) {
    options.cookies = cookiePath;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      youtubedl(youtubeUrl, options as any),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Media download timed out")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const entries = await fs.promises.readdir(tmpDir);
  const mediaFiles = entries.filter(
    (f) => f !== "yt_cookies.txt" && !f.endsWith(".part") && !f.endsWith(".ytdl") && !/\.f\d+\./.test(f)
  );
  const chosenFile =
    mediaFiles[0] || entries.find((f) => f !== "yt_cookies.txt" && !f.endsWith(".part") && !f.endsWith(".ytdl"));
  if (!chosenFile) return null;

  const fullPath = path.join(tmpDir, chosenFile);
  const stat = await fs.promises.stat(fullPath);
  if (stat.size <= 10_000 || stat.size > maxSizeMB * 1024 * 1024) {
    return null;
  }
  const buffer = await fs.promises.readFile(fullPath);
  const ext = path.extname(chosenFile).replace(/^\./, "").toLowerCase();
  return { buffer, ext };
}

async function clearTempMediaFiles(dir: string): Promise<void> {
  const entries = await fs.promises.readdir(dir).catch(() => []);
  await Promise.all(
    entries
      .filter((e) => e !== "yt_cookies.txt")
      .map((e) => fs.promises.rm(path.join(dir, e), { force: true }).catch(() => {}))
  );
}

export async function downloadVideoBuffer(
  queryOrUrl: string,
  options?: {
    chatId?: string;
    quotedText?: string;
    lastSong?: LastSongSnapshot | null;
    maxSizeMB?: number;
    timeoutMs?: number;
  }
): Promise<VideoDownloadResult> {
  const maxSizeMB = Math.min(Math.max(options?.maxSizeMB ?? 45, 5), 50);
  const timeoutMs = options?.timeoutMs ?? 90_000;

  const { target, error } = await resolveVideoTarget(queryOrUrl, {
    chatId: options?.chatId,
    quotedText: options?.quotedText,
    lastSong: options?.lastSong,
  });

  if (!target) {
    return { success: false, message: error || "❌ Video target resolve nahi ho saka." };
  }

  if (!isAllowedMediaUrl(target.youtubeUrl)) {
    return { success: false, message: "❌ Sirf valid YouTube, Instagram ya Facebook URLs hi download kiye ja sakte hain." };
  }

  const platform = target.platform || getAllowedMediaPlatform(target.youtubeUrl) || "youtube";
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "friday-vid-"));
  const fileStem = target.videoId || "video";
  const hasFfmpeg = Boolean(getFfmpegBinaryPath());
  const formatPlans =
    platform === "instagram" || platform === "facebook"
      ? hasFfmpeg
        ? [
            "bestvideo[vcodec^=avc1][height<=720][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4][height<=720]/best[ext=mp4]/bestvideo[height<=720]+bestaudio/best",
            "bestvideo[height<=480]+bestaudio/best[height<=480]/worst[ext=mp4]/best",
          ]
        : ["best[vcodec!=none][acodec!=none][ext=mp4]/best[vcodec!=none][acodec!=none]/best"]
      : hasFfmpeg
        ? [
            "bestvideo[vcodec^=avc1][height<=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][vcodec!=none][acodec!=none]/18",
            "bestvideo[vcodec^=avc1][height<=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=360]+bestaudio/18/best[vcodec!=none][acodec!=none]",
          ]
        : ["18/best[vcodec!=none][acodec!=none][ext=mp4]/best[vcodec!=none][acodec!=none]"];

  try {
    const cookiePath = await prepareOptionalCookieFile(tmpDir, platform);
    const clientAttempts: Array<Record<string, any>> =
      platform === "youtube"
        ? [{}, { extractorArgs: "youtube:player_client=tv" }, { extractorArgs: "youtube:player_client=mweb,ios" }]
        : [{}];

    let downloaded: { buffer: Buffer; ext: string } | null = null;
    let lastErr: unknown = null;

    outer: for (const fmt of formatPlans) {
      for (const clientOpts of clientAttempts) {
        try {
          await clearTempMediaFiles(tmpDir);
          downloaded = await runYtDlpDownloadToTempDir(
            target.youtubeUrl,
            tmpDir,
            fileStem,
            fmt,
            { mergeOutputFormat: "mp4", ...clientOpts },
            maxSizeMB,
            timeoutMs,
            cookiePath
          );
          if (downloaded) break outer;
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err || "");
          // Only retry alternate player_clients on bot/403/format issues
          if (!/not a bot|Sign in|403|Forbidden|Requested format is not available|reloaded/i.test(msg)) {
            break;
          }
        }
      }
    }

    if (!downloaded) {
      const errMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || "");
      const sizeHint = /max-filesize|File is larger/i.test(errMsg)
        ? ` Video size ${maxSizeMB}MB WhatsApp/Telegram bot limit se zyada hai.`
        : "";
      const ytBotHint =
        platform === "youtube" && /not a bot|Sign in to confirm|cookies/i.test(errMsg)
          ? " YouTube ne cloud server IP par bot check lagaya hai. Full MP4 download ke liye Render Env me `YOUTUBE_COOKIES` (ya `YOUTUBE_COOKIES_B64`) set karein — ya song audio ke liye `music` reply karein."
          : "";
      const privateHint =
        (platform === "instagram" || platform === "facebook") &&
        /login|cookies|private|sign in|authentication|No video formats|There is no video/i.test(errMsg)
          ? " Ye post private/login-protected ho sakti hai ya isme downloadable video nahi hai (sirf public Reels/Videos download hote hain)."
          : "";
      const linksLine =
        platform === "youtube"
          ? `▶️ YouTube: ${target.youtubeUrl}\n🟢 Spotify: ${target.spotifyUrl}`
          : `🔗 Link: ${target.youtubeUrl}`;
      return {
        success: false,
        youtubeUrl: target.youtubeUrl,
        spotifyUrl: target.spotifyUrl,
        videoId: target.videoId,
        title: target.title,
        artist: target.artist,
        message: `⚠️ "${target.title}" ka video download nahi ho paya.${sizeHint}${ytBotHint}${privateHint}\n${linksLine}`,
      };
    }

    const fileSizeMB = Number((downloaded.buffer.byteLength / (1024 * 1024)).toFixed(2));
    const captionHeader =
      platform === "instagram"
        ? `📸 *Instagram Video*`
        : platform === "facebook"
          ? `📘 *Facebook Video*`
          : `🎬 *${target.title}*${target.artist ? ` — ${target.artist}` : ""}`;
    const captionLinks =
      platform === "youtube"
        ? `▶️ *YouTube:* ${target.youtubeUrl}\n🟢 *Spotify:* ${target.spotifyUrl}`
        : `🔗 *Source:* ${target.youtubeUrl}\n💡 _Sirf audio chahiye to reply karein:_ *"download as music"*`;
    return {
      success: true,
      videoBuffer: downloaded.buffer,
      youtubeUrl: target.youtubeUrl,
      spotifyUrl: target.spotifyUrl,
      videoId: target.videoId,
      title: target.title,
      artist: target.artist,
      fileSizeMB,
      message: `${captionHeader}\n📦 *Size:* ${fileSizeMB} MB\n${captionLinks}`,
    };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function downloadAudioBuffer(
  queryOrUrl: string,
  options?: {
    chatId?: string;
    quotedText?: string;
    lastSong?: LastSongSnapshot | null;
    maxSizeMB?: number;
    timeoutMs?: number;
  }
): Promise<AudioDownloadResult> {
  const maxSizeMB = Math.min(Math.max(options?.maxSizeMB ?? 45, 5), 50);
  const timeoutMs = options?.timeoutMs ?? 90_000;

  const { target, error } = await resolveVideoTarget(queryOrUrl, {
    chatId: options?.chatId,
    quotedText: options?.quotedText,
    lastSong: options?.lastSong,
  });

  if (!target) {
    return { success: false, message: error || "❌ Audio target resolve nahi ho saka." };
  }

  if (!isAllowedMediaUrl(target.youtubeUrl)) {
    return { success: false, message: "❌ Sirf valid YouTube, Instagram ya Facebook URLs hi download kiye ja sakte hain." };
  }

  const platform = target.platform || getAllowedMediaPlatform(target.youtubeUrl) || "youtube";

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "friday-aud-"));
  const fileStem = target.videoId || "audio";
  const hasFfmpeg = Boolean(getFfmpegBinaryPath());

  const plans: Array<{ format: string; extra: Record<string, any> }> = [
    { format: "140/bestaudio[ext=m4a]/bestaudio[ext=mp4]", extra: {} },
    ...(hasFfmpeg
      ? [{ format: "bestaudio/best", extra: { extractAudio: true, audioFormat: "mp3", audioQuality: 2 } }]
      : []),
  ];

  try {
    const cookiePath = await prepareOptionalCookieFile(tmpDir, platform);
    const clientAttempts: Array<Record<string, any>> =
      platform === "youtube"
        ? [{}, { extractorArgs: "youtube:player_client=tv" }, { extractorArgs: "youtube:player_client=mweb,ios" }]
        : [{}];

    let downloaded: { buffer: Buffer; ext: string } | null = null;
    let lastErr: unknown = null;

    outerAud: for (const plan of plans) {
      for (const clientOpts of clientAttempts) {
        try {
          await clearTempMediaFiles(tmpDir);
          downloaded = await runYtDlpDownloadToTempDir(
            target.youtubeUrl,
            tmpDir,
            fileStem,
            plan.format,
            { ...plan.extra, ...clientOpts },
            maxSizeMB,
            timeoutMs,
            cookiePath
          );
          if (downloaded) break outerAud;
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err || "");
          if (!/not a bot|Sign in|403|Forbidden|Requested format is not available|reloaded/i.test(msg)) {
            break;
          }
        }
      }
    }

    // Cloud fallback: when YouTube blocks yt-dlp with bot-check/403, try resolving the matching full studio track via JioSaavn!
    if (!downloaded && platform === "youtube" && target.title && target.title !== "YouTube Video") {
      const { fullQuery, primarySong } = cleanSongQueryFromVideoTitle(target.title);
      if (primarySong.length >= 3) {
        try {
          const jioRes = await whatsappFeatureEngine.fetchJioSaavnFullSongAudio(fullQuery, primarySong);
          if (
            jioRes.audioBuffer &&
            jioRes.audioBuffer.length > 50_000 &&
            (!jioRes.songTitle || whatsappFeatureEngine.isLikelySongMatch(jioRes.songTitle, primarySong))
          ) {
            const jioSizeMB = Number((jioRes.audioBuffer.byteLength / (1024 * 1024)).toFixed(2));
            return {
              success: true,
              audioBuffer: jioRes.audioBuffer,
              mimeType: "audio/mp4",
              youtubeUrl: target.youtubeUrl,
              spotifyUrl: target.spotifyUrl,
              videoId: target.videoId,
              title: jioRes.songTitle || primarySong,
              artist: jioRes.artist || target.artist,
              fileSizeMB: jioSizeMB,
              message: `🎵 *${jioRes.songTitle || primarySong}*${jioRes.artist ? ` — ${jioRes.artist}` : ""}\n📦 *Audio Size:* ${jioSizeMB} MB _(HD Audio Fallback)_\n▶️ *YouTube:* ${target.youtubeUrl}\n🟢 *Spotify:* ${target.spotifyUrl}`,
            };
          }
        } catch {
          // Proceed to concise failure message
        }
      }
    }

    if (!downloaded) {
      const errMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || "");
      const botHint =
        platform === "youtube" && /not a bot|Sign in to confirm|cookies/i.test(errMsg)
          ? " YouTube ne cloud IP par bot check lagaya hai (Render Env me `YOUTUBE_COOKIES` set karne par direct YT audio chalega)."
          : ` (${errMsg || "unknown error"})`;
      return {
        success: false,
        youtubeUrl: target.youtubeUrl,
        spotifyUrl: target.spotifyUrl,
        videoId: target.videoId,
        title: target.title,
        artist: target.artist,
        message: `⚠️ "${target.title}" ka audio download nahi ho paya.${botHint}\n▶️ YouTube: ${target.youtubeUrl}`,
      };
    }

    const fileSizeMB = Number((downloaded.buffer.byteLength / (1024 * 1024)).toFixed(2));
    const mimeType = downloaded.ext === "mp3" ? "audio/mpeg" : "audio/mp4";
    const audioLinksLine =
      platform === "youtube"
        ? `▶️ *YouTube:* ${target.youtubeUrl}\n🟢 *Spotify:* ${target.spotifyUrl}`
        : `🔗 *Source:* ${target.youtubeUrl}`;
    return {
      success: true,
      audioBuffer: downloaded.buffer,
      mimeType,
      youtubeUrl: target.youtubeUrl,
      spotifyUrl: target.spotifyUrl,
      videoId: target.videoId,
      title: target.title,
      artist: target.artist,
      fileSizeMB,
      message: `🎵 *${target.title}*${target.artist ? ` — ${target.artist}` : ""}\n📦 *Audio Size:* ${fileSizeMB} MB\n${audioLinksLine}`,
    };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function setPendingYouTubeChoice(chatId: string, choice: Omit<PendingYouTubeChoice, "timestamp">): void {
  if (!chatId) return;
  pendingYouTubeChoiceMap.set(chatId, { ...choice, timestamp: Date.now() });
  if (choice.videoId && choice.youtubeUrl) {
    if (promptIdToUrlMap.size >= 200) {
      const oldestKey = promptIdToUrlMap.keys().next().value;
      if (oldestKey) promptIdToUrlMap.delete(oldestKey);
    }
    promptIdToUrlMap.set(choice.videoId, choice.youtubeUrl);
  }
}

export function getPendingYouTubeChoice(chatId: string): PendingYouTubeChoice | null {
  if (!chatId) return null;
  const entry = pendingYouTubeChoiceMap.get(chatId);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > PENDING_YT_TTL_MS) {
    pendingYouTubeChoiceMap.delete(chatId);
    return null;
  }
  return entry;
}

export function clearPendingYouTubeChoice(chatId: string): void {
  if (!chatId) return;
  pendingYouTubeChoiceMap.delete(chatId);
}

export function detectExplicitYouTubeAction(text: string): YouTubeLinkAction | null {
  const withoutUrl = (text || "").replace(/https?:\/\/\S+/gi, " ").trim().toLowerCase();
  if (!withoutUrl) return null;

  if (
    /\b(summary|summarize|summarise|explain|highlights?|keypoints?|key\s*points?|timestamps?|transcript|tldr|batao|batauu|samjhao|kya\s+hai\s+isme|overview)\b/i.test(
      withoutUrl
    )
  ) {
    return "summary";
  }

  if (/\b(music|audio|mp3|m4a|gaana|gana|song|sound\s*only)\b/i.test(withoutUrl)) {
    return "music";
  }

  if (/\b(video|mp4|download|dl|save|nikalo)\b/i.test(withoutUrl)) {
    return "video";
  }

  return null;
}

export function parseYouTubeChoiceFollowUp(
  rawText: string,
  hasPendingOrQuoted: boolean
): { action: YouTubeLinkAction; explicitTarget?: string } | null {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return null;

  const normalized = trimmed
    .toLowerCase()
    .replace(/[!.,?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Explicit "download as music ..." or "download audio ..." works with or without pending prompt
  const explicitMusicMatch = trimmed.match(
    /^(?:(?:download|dl)\s+(?:as\s+)?(?:music|audio|mp3)|(?:music|audio)\s+download(?:\s+(?:karo|kar|of|for))?)(?:\s+(.+))?$/i
  );
  if (explicitMusicMatch) {
    const arg = explicitMusicMatch[1]?.replace(/\s+(?:karo|kr|kar|please|pls)$/i, "").trim();
    if (!arg || !NON_VIDEO_DOWNLOAD_NOUNS.test(arg)) {
      return { action: "music", explicitTarget: arg || undefined };
    }
  }

  if (!hasPendingOrQuoted) return null;

  if (
    /^(?:1|option\s*1|first|pehle|pahle|summary|summarize|summarise|summary\s+(?:batao|batauu|bataiye|do|bhejo|chahiye|karo)|explain|timestamps?|transcript|tldr|batao|batauu|samjhao)$/i.test(
      normalized
    )
  ) {
    return { action: "summary" };
  }

  if (
    /^(?:2|option\s*2|second|dusra|doosra|(?:as\s+)?(?:music|audio|mp3|m4a|gaana|gana|song)|(?:music|audio|gaana|gana|song)\s+(?:me\s+)?(?:download\s+)?(?:karo|bhejo|do|chahiye)|download\s+(?:as\s+)?(?:music|audio|mp3|song)|audio\s+only|sirf\s+audio)$/i.test(
      normalized
    )
  ) {
    return { action: "music" };
  }

  if (
    /^(?:3|option\s*3|third|teesra|(?:as\s+)?(?:video|mp4)|(?:full\s+|pura\s+|poora\s+)?(?:video|mp4)\s+(?:me\s+)?(?:download\s+)?(?:karo|bhejo|do|chahiye)|download(?:\s+(?:as\s+)?video|\s+karo|\s+kr|\s+kar|\s+please|\s+pls)?)$/i.test(
      normalized
    )
  ) {
    return { action: "video" };
  }

  return null;
}

export function buildYouTubeChoicePrompt(meta: {
  youtubeUrl: string;
  title?: string;
  channelName?: string;
  platform?: SocialMediaPlatform;
}): string {
  const platform = meta.platform || getAllowedMediaPlatform(meta.youtubeUrl) || "youtube";
  const headerBadge =
    platform === "instagram"
      ? "📸 *Instagram Link Detected!*"
      : platform === "facebook"
        ? "📘 *Facebook Link Detected!*"
        : "🎬 *YouTube Link Detected!*";
  const genericTitles = new Set(["YouTube Video", "Instagram Video", "Instagram Reel / Video", "Facebook Video"]);
  const titleLine = meta.title && !genericTitles.has(meta.title) ? `📌 *Title:* ${meta.title}\n` : "";
  const channelLine = meta.channelName ? `👤 *Creator:* ${meta.channelName}\n` : "";
  const summaryLabel =
    platform === "youtube"
      ? "Video ki summary & timestamps bataun"
      : "Reel/Video ki summary bataun";
  return `${headerBadge}
━━━━━━━━━━━━━━━━━━━━━━
${titleLine}${channelLine}🔗 ${meta.youtubeUrl}
━━━━━━━━━━━━━━━━━━━━━━
Kya karoon Boss? Reply karein:
1️⃣ *Summary* — ${summaryLabel} (\`summary\` ya \`1\`)
2️⃣ *Download as Music* — Sirf Audio/MP3 song bhejun (\`music\` ya \`2\`)
3️⃣ *Download as Video* — Full MP4 video bhejun (\`video\` ya \`3\`)`;
}

export function formatYouTubeSummaryCard(analysis: {
  title: string;
  channelName: string;
  hasTranscript: boolean;
  totalCues: number;
  summary: string;
  keyTakeaways?: string[];
  chapters?: Array<{ startFormatted: string; timestampUrl: string; title: string; summary: string }>;
  videoId: string;
}): string {
  let card = `🎬 *YouTube Video Intelligence:* *${analysis.title}*\n`;
  card += `• 👤 Channel: *${analysis.channelName}*\n`;
  card += `• 📝 Subtitles / Timed Cues: *${analysis.hasTranscript ? `✅ ${analysis.totalCues} cues extracted` : "⚠️ Auto estimated"}*\n\n`;
  card += `📌 *Executive Summary:*\n${analysis.summary}\n\n`;

  if (analysis.keyTakeaways && analysis.keyTakeaways.length > 0) {
    card += `💡 *Key Takeaways & Lessons:*\n`;
    analysis.keyTakeaways.forEach((t) => {
      card += `• ${t}\n`;
    });
    card += `\n`;
  }

  if (analysis.chapters && analysis.chapters.length > 0) {
    card += `⏱️ *Timeline & Chapters:*\n`;
    analysis.chapters.slice(0, 8).forEach((ch) => {
      card += `• [${ch.startFormatted}](${ch.timestampUrl}) — *${ch.title}*\n  _${ch.summary}_\n`;
    });
    card += `\n`;
  }

  card += `💡 _Audio ya Video chahiye to type karein:_ *"music"* _ya_ *"video"*\n`;
  card += `👉 _Kisi topic par sawal poochhne ke liye likhein:_ \`yt ask ${analysis.videoId} <sawal>\``;
  return card;
}

async function summarizeSocialMediaVideo(
  mediaUrl: string,
  platform: "instagram" | "facebook",
  chatId: string
): Promise<string> {
  const label = platform === "instagram" ? "Instagram" : "Facebook";
  const badge = platform === "instagram" ? "📸" : "📘";

  let title = "";
  let uploader = "";
  let description = "";

  // 1. Try yt-dlp metadata extraction first (captions/description/creator)
  try {
    const info: any = await Promise.race([
      youtubedl(mediaUrl, {
        dumpSingleJson: true,
        skipDownload: true,
        noCheckCertificates: true,
        noWarnings: true,
        noPlaylist: true,
      } as any),
      new Promise<null>((r) => setTimeout(() => r(null), 12000)),
    ]);
    if (info) {
      title = String(info.title || "").trim();
      uploader = String(info.uploader || info.channel || info.creator || "").trim();
      description = String(info.description || "").trim();
    }
  } catch {
    // Fall through to OpenGraph HTML meta extraction
  }

  // 2. Fallback OpenGraph meta tags on allowlisted IG/FB page
  if (!description && isAllowedMediaUrl(mediaUrl)) {
    try {
      const pageRes = await fetch(mediaUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
          Accept: "text/html",
        },
        signal: AbortSignal.timeout(5000),
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const ogTitle =
          html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ||
          "";
        const ogDesc =
          html.match(/<meta[^>]+property=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["'](?:og:description|description)["']/i)?.[1] ||
          "";
        if (!title && ogTitle) title = ogTitle.trim();
        if (!description && ogDesc) description = ogDesc.trim();
      }
    } catch {
      // Non-fatal
    }
  }

  // 3. Download short clip/audio for multimodal Gemini analysis when text caption is missing/short
  let multimodalBuffer: Buffer | null = null;
  let multimodalMime = "video/mp4";
  const apiKey = process.env.GEMINI_API_KEY;
  if (apiKey && description.length < 40) {
    const vid = await downloadVideoBuffer(mediaUrl, { chatId, maxSizeMB: 15, timeoutMs: 35_000 });
    if (vid.success && vid.videoBuffer && vid.videoBuffer.byteLength <= 15 * 1024 * 1024) {
      multimodalBuffer = vid.videoBuffer;
      multimodalMime = "video/mp4";
    } else {
      const aud = await downloadAudioBuffer(mediaUrl, { chatId, maxSizeMB: 15, timeoutMs: 30_000 });
      if (aud.success && aud.audioBuffer && aud.audioBuffer.byteLength <= 15 * 1024 * 1024) {
        multimodalBuffer = aud.audioBuffer;
        multimodalMime = aud.mimeType || "audio/mp4";
      }
    }
  }

  if (apiKey && (description.length >= 15 || title.length >= 15 || multimodalBuffer)) {
    try {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey });
      const parts: any[] = [];
      if (multimodalBuffer) {
        parts.push({
          inlineData: {
            mimeType: multimodalMime,
            data: multimodalBuffer.toString("base64"),
          },
        });
      }
      parts.push({
        text: `Summarize this ${label} Reel/Video concisely in clear Hinglish (Hindi + English) for Boss DK.
Platform: ${label}
Creator: ${uploader || "Unknown"}
Title: ${title || "N/A"}
Caption/Description: ${description || "N/A"}

Format cleanly:
- **Summary:** (2-4 crisp bullet points/lines explaining what is shown or said in the video)
- **Key Takeaways / Vibe:** (1-2 actionable points)`,
      });

      const aiRes = await Promise.race([
        ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: parts,
        }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Summary timeout")), 25_000)),
      ]);
      const aiSummary = aiRes.text?.trim();
      if (aiSummary) {
        return `${badge} *${label} Summary*\n━━━━━━━━━━━━━━━━━━━━━━\n${uploader ? `👤 *Creator:* ${uploader}\n` : ""}${title ? `📌 *Title:* ${title}\n` : ""}\n${aiSummary}\n\n🔗 ${mediaUrl}\n💡 _Audio ya Video download chahiye to reply karein:_ *"music"* _ya_ *"video"*`;
      }
    } catch {
      // Fall back to plain caption card below
    }
  }

  if (title || description) {
    return `${badge} *${label} Summary*\n━━━━━━━━━━━━━━━━━━━━━━\n${uploader ? `👤 *Creator:* ${uploader}\n` : ""}${title ? `📌 *Title:* ${title}\n` : ""}${description ? `\n📝 *Caption / Details:*\n${description.slice(0, 800)}\n` : ""}\n🔗 ${mediaUrl}\n💡 _Audio ya Video download chahiye to reply karein:_ *"music"* _ya_ *"video"*`;
  }

  return `⚠️ Is ${label} link ki summary extract nahi ho payi (shayad ye private post hai ya login-walled hai).\n🔗 ${mediaUrl}\n💡 _Video try karne ke liye reply karein:_ *"video"* _ya_ *"music"*`;
}

export async function executeYouTubeChoiceAction(params: {
  chatId: string;
  action: YouTubeLinkAction;
  youtubeUrl: string;
  videoId?: string;
  channels: YouTubeChannelCallbacks;
}): Promise<void> {
  const { chatId, action, youtubeUrl, channels } = params;
  const platform = getAllowedMediaPlatform(youtubeUrl) || "youtube";
  const resolvedVideoId =
    platform === "youtube" ? youtubeService.extractVideoId(youtubeUrl) || params.videoId || "" : params.videoId || "";

  if (action === "summary") {
    await channels.sendStatus?.("typing").catch(() => {});
    if (platform === "instagram" || platform === "facebook") {
      const label = platform === "instagram" ? "Instagram" : "Facebook";
      await channels.sendText(
        `${platform === "instagram" ? "📸" : "📘"} *${label} Reel/Video analyze karke summary bana rahi hoon...* ⚡`
      );
      try {
        const card = await summarizeSocialMediaVideo(youtubeUrl, platform, chatId);
        await channels.sendText(card);
      } catch (err: any) {
        await channels.sendText(`❌ ${label} summary failed: ${err?.message || err}`);
      }
      return;
    }

    if (!resolvedVideoId) {
      await channels.sendText("❌ Valid YouTube video ID nahi mila.");
      return;
    }
    await channels.sendText("🎬 *YouTube Video summary & timestamps nikal rahi hoon...* ⚡");
    try {
      const analysis = await youtubeService.analyzeVideo(resolvedVideoId);
      const card = formatYouTubeSummaryCard(analysis);
      await channels.sendText(card);
    } catch (err: any) {
      await channels.sendText(`❌ YouTube summary failed: ${err?.message || err}`);
    }
    return;
  }

  if (action === "music") {
    const label = platform === "instagram" ? "Instagram" : platform === "facebook" ? "Facebook" : "YouTube";
    await channels.sendStatus?.("upload_audio").catch(() => {});
    await channels.sendText(`🎵 *${label} se audio/music download kar rahi hoon...* ⏳`);
    const audRes = await downloadAudioBuffer(youtubeUrl, { chatId });
    if (audRes.success && audRes.audioBuffer) {
      await channels.sendAudio(
        audRes.audioBuffer,
        audRes.message,
        audRes.title,
        audRes.artist,
        audRes.mimeType
      );
    } else {
      await channels.sendText(audRes.message);
    }
    return;
  }

  const label = platform === "instagram" ? "Instagram" : platform === "facebook" ? "Facebook" : "YouTube";
  await channels.sendStatus?.("upload_video").catch(() => {});
  await channels.sendText(`🎬 *${label} Full MP4 video download kar rahi hoon...* ⏳ _(10-20 seconds)_`);
  const vidRes = await downloadVideoBuffer(youtubeUrl, { chatId });
  if (vidRes.success && vidRes.videoBuffer) {
    await channels.sendVideo(vidRes.videoBuffer, vidRes.message);
  } else {
    await channels.sendText(vidRes.message);
  }
}

export async function handleYouTubeLinkInteraction(params: {
  chatId: string;
  text: string;
  quotedText?: string;
  channels: YouTubeChannelCallbacks;
}): Promise<boolean> {
  const { chatId, text, quotedText, channels } = params;
  const trimmed = (text || "").trim();
  if (!trimmed) return false;

  if (/^(media\s*search|vault\s*search|user\s*a|user\s*b|yt\s*ask|youtube\s*ask|ask\s*yt)\b/i.test(trimmed)) {
    return false;
  }

  const pending = getPendingYouTubeChoice(chatId);
  const quotedYtUrl = extractYouTubeWatchUrl(quotedText);
  const detectedLink = extractSocialMediaUrl(trimmed);

  // Case 1: Any YouTube, Instagram, or Facebook link -> ask Summary vs Download as Music vs Download as Video (unless explicit action given)
  if (detectedLink) {
    const { url: mediaUrl, platform } = detectedLink;
    const promptKey = buildCompactPromptKey(platform, mediaUrl);
    const explicitAction = detectExplicitYouTubeAction(trimmed);

    if (explicitAction) {
      setPendingYouTubeChoice(chatId, {
        videoId: promptKey,
        youtubeUrl: mediaUrl,
        title: platform === "youtube" ? "YouTube Video" : platform === "instagram" ? "Instagram Video" : "Facebook Video",
        channelName: "",
      });
      await executeYouTubeChoiceAction({
        chatId,
        action: explicitAction,
        youtubeUrl: mediaUrl,
        videoId: promptKey,
        channels,
      });
      return true;
    }

    // Bare link -> fetch quick YouTube metadata when available, save pending choice, ask user with 3 options!
    let title = "";
    let channelName = "";
    if (platform === "youtube") {
      try {
        const meta = await Promise.race([
          youtubeService.getVideoMetadata(promptKey),
          new Promise<null>((r) => setTimeout(() => r(null), 2000)),
        ]);
        if (meta?.title) title = meta.title;
        if (meta?.authorName) channelName = meta.authorName;
      } catch {
        // Non-fatal metadata timeout
      }
    }

    const choiceState: PendingYouTubeChoice = {
      videoId: promptKey,
      youtubeUrl: mediaUrl,
      title,
      channelName,
      timestamp: Date.now(),
    };
    setPendingYouTubeChoice(chatId, choiceState);

    const promptText = buildYouTubeChoicePrompt({ youtubeUrl: mediaUrl, title, channelName, platform });
    if (channels.sendPromptCard) {
      await channels.sendPromptCard(promptText, choiceState);
    } else {
      await channels.sendText(promptText);
    }
    return true;
  }

  // Case 2: Follow-up reply ("summary"/"1", "music"/"2", "video"/"3", or explicit "download as music ...")
  const quotedSocialUrl =
    quotedYtUrl || extractInstagramUrl(quotedText) || extractFacebookUrl(quotedText);
  const isPromptQuoted =
    !!quotedSocialUrl ||
    !!(
      quotedText &&
      /YouTube Link Detected|Instagram Link Detected|Facebook Link Detected|Summary.*Download as Music.*Download as Video|YouTube Video Intelligence|Instagram Summary|Facebook Summary|Instagram Video|Facebook Video/is.test(
        quotedText
      )
    );
  const followUp = parseYouTubeChoiceFollowUp(trimmed, Boolean(pending || isPromptQuoted));
  if (!followUp) return false;

  // If user searched a newer song via @song AFTER the link prompt and just types "download", prefer the newer song
  if (followUp.action === "video" && /^download\b/i.test(trimmed) && pending && !isPromptQuoted) {
    const lastSong = whatsappFeatureEngine.getLastSong(chatId);
    if (lastSong && lastSong.timestamp > pending.timestamp) {
      return false;
    }
  }

  if (followUp.action === "music" && followUp.explicitTarget) {
    await channels.sendStatus?.("upload_audio").catch(() => {});
    await channels.sendText("🎵 *Audio/Music download kar rahi hoon...* ⏳");
    const audRes = await downloadAudioBuffer(followUp.explicitTarget, {
      chatId,
      quotedText,
    });
    if (audRes.success && audRes.audioBuffer) {
      await channels.sendAudio(
        audRes.audioBuffer,
        audRes.message,
        audRes.title,
        audRes.artist,
        audRes.mimeType
      );
    } else {
      await channels.sendText(audRes.message);
    }
    return true;
  }

  const targetUrl = quotedSocialUrl || pending?.youtubeUrl;
  if (!targetUrl) {
    if (followUp.action === "music") {
      await executeYouTubeChoiceAction({
        chatId,
        action: "music",
        youtubeUrl: "",
        channels,
      });
      return true;
    }
    return false;
  }

  await executeYouTubeChoiceAction({
    chatId,
    action: followUp.action,
    youtubeUrl: targetUrl,
    videoId: pending?.videoId || youtubeService.extractVideoId(targetUrl) || "",
    channels,
  });
  return true;
}
