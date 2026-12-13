/**
 * FRIDAY AI — Vobiz Indian Cloud Telephony Service (+91 Virtual Number & Call Divert Assistant)
 * Handles Inbound / Conditionally-Forwarded Calls (Unanswered, Busy, Unreachable / Out-of-Network),
 * Multi-Turn Voice AI Receptionist Dialogues via VobizXML (<Play>, <Gather inputType="dtmf speech">, <Record>, <Speak>),
 * Real-Time Vobiz ASR + Groq/Gemini STT fallback + Gemini LLM + VoiceBridge TTS,
 * Outbound Calling via Vobiz REST API (api.vobiz.ai), Call Logs, and Instant WhatsApp/Telegram Alerts.
 */

import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import { voiceBridgeService } from "./voiceBridgeService";
import { sendWhatsAppUnified } from "./whatsappService";
import { telegramBotService } from "./telegramBotService";
import { memoryEngine } from "./memoryEngine";
import { contactsService } from "./contactsService";

export interface VobizConfig {
  authId: string;
  authToken: string;
  virtualNumber: string; // Vobiz DID / Virtual Number (e.g. "+918047123456")
  apiBaseUrl: string; // Default: "https://api.vobiz.ai"
  appId?: string; // Optional Vobiz Voice Application ID
  isLive: boolean;
  bossName?: string;
  bossNotificationNumber?: string; // Boss mobile / WhatsApp number for alerts
  unavailabilityReason?: "auto" | "busy" | "unreachable" | "no-answer";
  customGreeting?: string;
}

export interface VobizPublicConfig extends Omit<VobizConfig, "authToken"> {
  authToken: string; // Masked when returning over HTTP
  hasAuthToken: boolean;
}

export interface VobizCallTurn {
  speaker: "caller" | "friday";
  text: string;
  timestamp: number;
  audioUrl?: string;
}

export interface VobizCallSession {
  callUuid: string;
  from: string;
  to: string;
  forwardedFrom?: string;
  callerName?: string;
  isBossCaller?: boolean;
  startTime: number;
  endTime?: number;
  durationSecs: number;
  status: "ringing" | "in-progress" | "completed" | "failed" | "busy" | "no-answer";
  direction: "inbound" | "outbound";
  customOutboundMessage?: string;
  silenceCount: number;
  turns: VobizCallTurn[];
  summary?: string;
  actionItems?: string[];
  recordingUrl?: string;
  hangupCause?: string;
}

interface PendingOutboundContext {
  to: string;
  customMessage?: string;
  createdAt: number;
}

const MASKED_TOKEN_PLACEHOLDER = "••••••••";

export function escapeXml(unsafe: string): string {
  return String(unsafe || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function normalizeIndianE164(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return `+${digits}`;
}

export function isSafeRemoteAudioUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

class VobizService {
  private configPath = path.resolve(process.cwd(), "data", "vobiz_config.json");
  private logsPath = path.resolve(process.cwd(), "data", "vobiz_call_logs.json");
  private config: VobizConfig = {
    authId: process.env.VOBIZ_AUTH_ID || "",
    authToken: process.env.VOBIZ_AUTH_TOKEN || "",
    virtualNumber: process.env.VOBIZ_VIRTUAL_NUMBER || "",
    apiBaseUrl: process.env.VOBIZ_API_BASE_URL || "https://api.vobiz.ai",
    appId: process.env.VOBIZ_APP_ID || "",
    isLive: false,
    bossName: process.env.BOSS_NAME || "Divakar",
    bossNotificationNumber:
      process.env.BOSS_WHATSAPP_NUMBER ||
      process.env.OWNER_WHATSAPP_NUMBER ||
      process.env.BOSS_WHATSAPP_PHONE ||
      process.env.WHATSAPP_OWNER_NUMBER ||
      process.env.WHATSAPP_BOSS_PHONE ||
      "",
    unavailabilityReason: "auto",
    customGreeting: "",
  };

  private activeSessions = new Map<string, VobizCallSession>();
  private audioBufferStore = new Map<string, { buffer: Buffer; mimeType: string; createdAt: number }>();
  private pendingOutboundMap = new Map<string, PendingOutboundContext>();

  constructor() {
    this.ensureDataDir();
    this.loadConfig();
    this.cleanupExpiredEntriesPeriodically();
  }

  private ensureDataDir(): void {
    const dataDir = path.resolve(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
      } catch {}
    }
  }

  public getConfig(): VobizConfig {
    return { ...this.config };
  }

  public getPublicConfig(): VobizPublicConfig {
    const { authToken, ...rest } = this.config;
    return {
      ...rest,
      authToken: authToken ? MASKED_TOKEN_PLACEHOLDER : "",
      hasAuthToken: Boolean(authToken),
    };
  }

  public saveConfig(newConfig: Partial<VobizConfig>): { success: boolean; config: VobizPublicConfig } {
    const incomingToken = typeof newConfig.authToken === "string" ? newConfig.authToken.trim() : undefined;
    const resolvedToken =
      incomingToken && incomingToken !== MASKED_TOKEN_PLACEHOLDER
        ? incomingToken
        : this.config.authToken;

    const merged: VobizConfig = {
      ...this.config,
      ...newConfig,
      authId: (newConfig.authId ?? this.config.authId).trim(),
      authToken: resolvedToken,
      virtualNumber: (newConfig.virtualNumber ?? this.config.virtualNumber).trim(),
      apiBaseUrl: (newConfig.apiBaseUrl ?? this.config.apiBaseUrl ?? "https://api.vobiz.ai").trim().replace(/\/+$/, ""),
      bossName: (newConfig.bossName ?? this.config.bossName ?? "Divakar").trim(),
      bossNotificationNumber: (newConfig.bossNotificationNumber ?? this.config.bossNotificationNumber ?? "").trim(),
    };

    merged.isLive = Boolean(merged.authId && merged.authToken);
    this.config = merged;

    try {
      this.ensureDataDir();
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), "utf-8");
      console.log("[VobizService] Vobiz Telephony config updated successfully.");
    } catch (e) {
      console.warn("[VobizService] Failed to save config to disk:", e);
    }

    return { success: true, config: this.getPublicConfig() };
  }

  private loadConfig(): void {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, "utf-8");
        const parsed = JSON.parse(raw);
        this.config = {
          ...this.config,
          ...parsed,
          isLive: Boolean((parsed.authId ?? this.config.authId) && (parsed.authToken ?? this.config.authToken)),
        };
      } else {
        this.config.isLive = Boolean(this.config.authId && this.config.authToken);
      }
    } catch (e) {
      console.warn("[VobizService] Error reading config file:", e);
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DYNAMIC AUDIO BUFFER STORE (For Vobiz <Play> to stream Friday's voice)
  // ──────────────────────────────────────────────────────────────────────────
  public storeAudio(buffer: Buffer, mimeType: string = "audio/mpeg"): string {
    const ext = mimeType.includes("wav") ? "wav" : "mp3";
    const audioId = `friday_vobiz_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
    this.audioBufferStore.set(audioId, { buffer, mimeType, createdAt: Date.now() });
    return audioId;
  }

  public getAudio(audioId: string): { buffer: Buffer; mimeType: string } | null {
    if (!/^[a-zA-Z0-9_.-]+$/.test(audioId)) return null;
    const item = this.audioBufferStore.get(audioId);
    return item ? { buffer: item.buffer, mimeType: item.mimeType } : null;
  }

  private cleanupExpiredEntriesPeriodically(): void {
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [id, data] of this.audioBufferStore.entries()) {
        if (now - data.createdAt > 30 * 60 * 1000) {
          this.audioBufferStore.delete(id);
        }
      }
      for (const [ref, data] of this.pendingOutboundMap.entries()) {
        if (now - data.createdAt > 15 * 60 * 1000) {
          this.pendingOutboundMap.delete(ref);
        }
      }
    }, 10 * 60 * 1000);
    if (typeof timer.unref === "function") timer.unref();
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CALLER RESOLUTION & CONDITIONAL CALL FORWARDING HELPERS
  // ──────────────────────────────────────────────────────────────────────────
  private getLast10Digits(phone?: string): string {
    return String(phone || "").replace(/\D/g, "").slice(-10);
  }

  private isSamePhone(a?: string, b?: string): boolean {
    const a10 = this.getLast10Digits(a);
    const b10 = this.getLast10Digits(b);
    return a10.length === 10 && b10.length === 10 && a10 === b10;
  }

  private async resolveCallerIdentity(fromNumber: string): Promise<{ callerName?: string; isBossCaller: boolean }> {
    const bossNums = [
      this.config.bossNotificationNumber,
      process.env.BOSS_WHATSAPP_NUMBER,
      process.env.OWNER_WHATSAPP_NUMBER,
      process.env.BOSS_WHATSAPP_PHONE,
      process.env.WHATSAPP_OWNER_NUMBER,
      process.env.WHATSAPP_BOSS_PHONE,
    ].filter(Boolean) as string[];

    const isBossCaller = bossNums.some((b) => this.isSamePhone(fromNumber, b));
    if (isBossCaller) {
      return { callerName: this.config.bossName || "Boss", isBossCaller: true };
    }

    const from10 = this.getLast10Digits(fromNumber);
    if (from10.length === 10) {
      try {
        const contacts = await contactsService.getAllContacts().catch(() => []);
        const matched = contacts.find((c) => this.isSamePhone(c.phone, from10));
        if (matched?.name) {
          return { callerName: matched.name, isBossCaller: false };
        }
      } catch {}
    }

    return { callerName: undefined, isBossCaller: false };
  }

  private buildInitialGreeting(params: {
    direction: "inbound" | "outbound";
    callerName?: string;
    isBossCaller: boolean;
    customOutboundMessage?: string;
  }): string {
    const { direction, callerName, isBossCaller, customOutboundMessage } = params;
    const bossName = this.config.bossName || "Divakar";

    if (direction === "outbound") {
      if (customOutboundMessage && customOutboundMessage.trim()) {
        return customOutboundMessage.trim();
      }
      return callerName
        ? `नमस्ते ${callerName} जी! मैं ${bossName} की AI असिस्टेंट Friday बोल रही हूँ। बताइए अभी बात करने का सही समय है?`
        : `नमस्ते! मैं ${bossName} की AI असिस्टेंट Friday बोल रही हूँ। बताइए मैं आपकी क्या मदद कर सकती हूँ?`;
    }

    if (this.config.customGreeting && this.config.customGreeting.trim()) {
      return this.config.customGreeting.trim();
    }

    if (isBossCaller) {
      return `नमस्ते Boss! मैं Friday बोल रही हूँ। बताइए क्या काम है?`;
    }

    const namePrefix = callerName ? `नमस्ते ${callerName} जी! ` : "नमस्ते! ";
    const reason = this.config.unavailabilityReason || "auto";
    if (reason === "busy") {
      return `${namePrefix}Boss ${bossName} अभी दूसरी कॉल या मीटिंग में व्यस्त हैं। मैं उनकी AI असिस्टेंट Friday बोल रही हूँ। बताइए, उन्हें क्या ज़रूरी संदेश देना है?`;
    }
    if (reason === "unreachable") {
      return `${namePrefix}Boss ${bossName} का फ़ोन अभी नेटवर्क कवरेज से बाहर है। मैं उनकी AI असिस्टेंट Friday बोल रही हूँ। आप मुझे अपना संदेश बता दीजिए, मैं तुरंत उन तक पहुँचा दूँगी।`;
    }
    if (reason === "no-answer") {
      return `${namePrefix}Boss ${bossName} अभी कॉल रिसीव नहीं कर पाए। मैं उनकी AI असिस्टेंट Friday बोल रही हूँ। बताइए मैं आपकी क्या मदद कर सकती हूँ?`;
    }

    return `${namePrefix}Boss ${bossName} अभी कॉल नहीं उठा पा रहे हैं या नेटवर्क से बाहर हैं। मैं उनकी AI असिस्टेंट Friday बोल रही हूँ। बताइए क्या ज़रूरी बात है, मैं उन तक पहुँचा दूँगी?`;
  }

  private async synthesizeAudioUrl(text: string, baseUrl: string): Promise<string> {
    try {
      const speechPromise = voiceBridgeService.generateSpeech(text);
      const timeoutPromise = new Promise<null>((_, reject) =>
        setTimeout(() => reject(new Error("TTS Timeout")), 2500)
      );
      const speech: any = await Promise.race([speechPromise, timeoutPromise]);
      if (speech && speech.buffer) {
        const audioId = this.storeAudio(speech.buffer, speech.mimeType);
        return `${baseUrl.replace(/\/$/, "")}/api/vobiz/audio/${audioId}`;
      }
    } catch (err) {
      console.warn("[VobizService] TTS fallback to Vobiz <Speak>:", err);
    }
    return "";
  }

  private buildVobizTurnXml(params: {
    text: string;
    audioUrl: string;
    callbackUrl: string;
    shouldHangup: boolean;
  }): string {
    const { text, audioUrl, callbackUrl, shouldHangup } = params;
    const escapedCallback = escapeXml(callbackUrl);
    const escapedText = escapeXml(text);

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n`;
    if (audioUrl) {
      xml += `  <Play>${escapeXml(audioUrl)}</Play>\n`;
    } else {
      xml += `  <Speak voice="WOMAN" language="hi-IN">${escapedText}</Speak>\n`;
    }

    if (shouldHangup) {
      xml += `  <Hangup />\n`;
    } else {
      // Vobiz <Gather> supports real-time speech + DTMF with low latency
      xml += `  <Gather action="${escapedCallback}" method="POST" inputType="dtmf speech" language="hi-IN" speechEndTimeout="auto" executionTimeout="15" />\n`;
    }
    xml += `</Response>`;
    return xml;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 1. INBOUND / FORWARDED / OUTBOUND ANSWER WEBHOOK
  // ──────────────────────────────────────────────────────────────────────────
  public async handleIncomingCall(params: {
    callUuid: string;
    from: string;
    to: string;
    direction?: string;
    forwardedFrom?: string;
    sessionRef?: string;
    baseUrl: string;
  }): Promise<{ xml: string; session: VobizCallSession }> {
    const { callUuid, from, to, direction, forwardedFrom, sessionRef, baseUrl } = params;
    const pendingCtx = sessionRef ? this.pendingOutboundMap.get(sessionRef) : undefined;
    if (sessionRef && pendingCtx) {
      this.pendingOutboundMap.delete(sessionRef);
    }

    const resolvedDirection: "inbound" | "outbound" =
      pendingCtx || direction === "outbound" ? "outbound" : "inbound";
    const cleanFrom = from.replace(/[^\d+]/g, "") || "Unknown";
    const remoteParty = resolvedDirection === "outbound" ? (pendingCtx?.to || to) : cleanFrom;
    const identity = await this.resolveCallerIdentity(remoteParty);

    console.log(
      `[VobizService] ${resolvedDirection === "outbound" ? "Outbound" : "Inbound"} call on ${to} from: ${cleanFrom}${forwardedFrom ? ` (forwarded from ${forwardedFrom})` : ""} (CallUUID: ${callUuid})`
    );

    const session: VobizCallSession = {
      callUuid,
      from: cleanFrom,
      to,
      forwardedFrom: forwardedFrom || undefined,
      callerName: identity.callerName,
      isBossCaller: identity.isBossCaller,
      startTime: Date.now(),
      durationSecs: 0,
      status: "in-progress",
      direction: resolvedDirection,
      customOutboundMessage: pendingCtx?.customMessage,
      silenceCount: 0,
      turns: [],
    };
    this.activeSessions.set(callUuid, session);

    const greetingText = this.buildInitialGreeting({
      direction: resolvedDirection,
      callerName: identity.callerName,
      isBossCaller: identity.isBossCaller,
      customOutboundMessage: pendingCtx?.customMessage,
    });

    session.turns.push({
      speaker: "friday",
      text: greetingText,
      timestamp: Date.now(),
    });

    const effectiveBase = this.resolvePublicBaseUrl(baseUrl);
    const audioUrl = await this.synthesizeAudioUrl(greetingText, effectiveBase);
    const callbackUrl = `${effectiveBase}/api/vobiz/process-speech?callUuid=${encodeURIComponent(callUuid)}`;

    const xml = this.buildVobizTurnXml({
      text: greetingText,
      audioUrl,
      callbackUrl,
      shouldHangup: false,
    });

    return { xml, session };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 2. PROCESS CALLER SPEECH (Vobiz <Gather> Speech/Digits OR <Record> URL)
  // ──────────────────────────────────────────────────────────────────────────
  public async handleSpeechInput(params: {
    callUuid: string;
    speech?: string;
    digits?: string;
    recordingUrl?: string;
    baseUrl: string;
  }): Promise<{ xml: string; fridayReply: string; session: VobizCallSession }> {
    const { callUuid, speech, digits, recordingUrl, baseUrl } = params;
    let session = this.activeSessions.get(callUuid);

    if (!session) {
      session = {
        callUuid,
        from: "Unknown",
        to: this.config.virtualNumber || "Friday",
        startTime: Date.now(),
        durationSecs: 0,
        status: "in-progress",
        direction: "inbound",
        silenceCount: 0,
        turns: [],
      };
      this.activeSessions.set(callUuid, session);
    }

    const startTime = Date.now();
    let callerText = (speech || "").trim();

    // Fallback to recording download + Whisper/Gemini STT if Vobiz sent a RecordFile/RecordUrl
    if (!callerText && recordingUrl && isSafeRemoteAudioUrl(recordingUrl)) {
      try {
        console.log(`[VobizService] Fetching & transcribing recording: ${recordingUrl}`);
        const fetchController = new AbortController();
        const fetchTimeout = setTimeout(() => fetchController.abort(), 2000);
        const audioRes = await fetch(recordingUrl, { signal: fetchController.signal }).finally(() =>
          clearTimeout(fetchTimeout)
        );
        if (audioRes.ok) {
          const arrayBuf = await audioRes.arrayBuffer();
          const buffer = Buffer.from(arrayBuf);
          const mimeType = recordingUrl.toLowerCase().endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
          callerText = await voiceBridgeService.transcribeAudio(buffer, mimeType, "caller.wav");
        }
      } catch (err: any) {
        console.warn("[VobizService] STT fallback notice:", err?.message || err);
      }
    } else if (!callerText && digits) {
      callerText = `Caller pressed keypad digits: ${digits}`;
    }

    const effectiveBase = this.resolvePublicBaseUrl(baseUrl);
    const callbackUrl = `${effectiveBase}/api/vobiz/process-speech?callUuid=${encodeURIComponent(callUuid)}`;

    // Handle silence gracefully without dropping on first pause
    if (!callerText || !callerText.trim()) {
      session.silenceCount += 1;
      const silenceReply =
        session.silenceCount >= 2
          ? "लगता है आपकी आवाज़ नहीं आ पा रही है। आप मुझे WhatsApp पर मैसेज कर सकते हैं, मैं Boss तक पहुँचा दूँगी। धन्यवाद!"
          : "हैलो? क्या आप मेरी आवाज़ सुन पा रहे हैं? कृपया अपना नाम और संदेश बताइए।";

      session.turns.push({
        speaker: "friday",
        text: silenceReply,
        timestamp: Date.now(),
      });

      const audioUrl = await this.synthesizeAudioUrl(silenceReply, effectiveBase);
      const xml = this.buildVobizTurnXml({
        text: silenceReply,
        audioUrl,
        callbackUrl,
        shouldHangup: session.silenceCount >= 2,
      });

      return { xml, fridayReply: silenceReply, session };
    }

    session.silenceCount = 0;
    console.log(`[VobizService] Caller speech (${Date.now() - startTime}ms): "${callerText}"`);

    session.turns.push({
      speaker: "caller",
      text: callerText,
      timestamp: Date.now(),
      audioUrl: recordingUrl,
    });

    const fridayReply = await this.generateFridayVoiceResponse(callerText, session);
    console.log(`[VobizService] Friday reply (${Date.now() - startTime}ms): "${fridayReply}"`);

    session.turns.push({
      speaker: "friday",
      text: fridayReply,
      timestamp: Date.now(),
    });

    const audioUrl = await this.synthesizeAudioUrl(fridayReply, effectiveBase);
    const isGoodbye =
      /\b(bye|goodbye|alvida|shukriya|dhanyawad|thank you|thanks|rakhta hu|rakhti hu|baad me baat)\b/i.test(
        `${callerText} ${fridayReply}`
      );

    const xml = this.buildVobizTurnXml({
      text: fridayReply,
      audioUrl,
      callbackUrl,
      shouldHangup: isGoodbye || session.turns.length >= 20,
    });

    return { xml, fridayReply, session };
  }

  public static readonly MODEL_CHAIN = [
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.1-flash-lite",
  ];

  // ──────────────────────────────────────────────────────────────────────────
  // 3. FRIDAY AI VOICE RESPONSE (With Privacy Boundary for External Callers)
  // ──────────────────────────────────────────────────────────────────────────
  private async generateFridayVoiceResponse(userInput: string, session: VobizCallSession): Promise<string> {
    const { getFridayGeminiKey } = await import("./geminiKeyPoolService");
    const apiKey = getFridayGeminiKey();
    if (!apiKey || apiKey === "placeholder-gemini-key") {
      return "जी, मैंने आपकी बात नोट कर ली है। मैं Boss तक आपका संदेश पहुँचा दूँगी। क्या कुछ और कहना है?";
    }

    const bossName = this.config.bossName || "Divakar";
    const isBoss = Boolean(session.isBossCaller);

    try {
      // Security & Privacy: ONLY expose personalVault memories when Boss himself is calling.
      let memoryBlock = "";
      if (isBoss) {
        const memories: any = await memoryEngine.getMemories().catch(() => ({}));
        const snippet = [
          ...(memories.pinnedMemories || []),
          ...(memories.personalVault || []).slice(0, 5),
        ]
          .map((f: any) => `- ${typeof f === "string" ? f : f?.fact || f?.exactFact || JSON.stringify(f)}`)
          .join("\n");
        if (snippet) {
          memoryBlock = `\nBoss Memory:\n${snippet}\n`;
        }
      }

      const conversationHistory = session.turns
        .slice(-6)
        .map((t) => `${t.speaker === "caller" ? (isBoss ? "Boss" : session.callerName || "Caller") : "Friday"}: ${t.text}`)
        .join("\n");

      const roleInstructions = isBoss
        ? `You are FRIDAY, Boss ${bossName}'s loyal, high-tech AI assistant speaking directly with Boss on a phone call.`
        : `You are FRIDAY, Boss ${bossName}'s polite, smart AI call receptionist answering a call because ${bossName} is currently unavailable (busy, unanswered, or out of network coverage).
Caller identity: ${session.callerName ? `${session.callerName} (${session.from})` : session.from}.
Receptionist Duties:
- Be warm, natural, and respectful in Hindi/Hinglish.
- Ask for their name (if unknown), the purpose/urgency of the call, and if they want a callback.
- NEVER reveal private personal details, passwords, or private notes about ${bossName}.
- Confirm clearly that you will notify ${bossName} immediately on WhatsApp & Telegram.`;

      const systemPrompt = `${roleInstructions}
Spoken Voice Rules:
1. Speak in natural, conversational Hindi/Hinglish.
2. Keep replies crisp (1 to 2 sentences max) so voice telephony stays fast.
3. No emojis, asterisks, bullet points, or markdown formatting.
${memoryBlock}
Recent Dialogue:
${conversationHistory}

Caller just said: "${userInput}"

Friday's spoken response:`;

      const ai = new GoogleGenAI({ apiKey });
      for (const model of VobizService.MODEL_CHAIN) {
        try {
          const res = await ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ text: systemPrompt }] }],
            config: {
              maxOutputTokens: 75,
              temperature: 0.55,
            },
          });
          const reply = res.text?.trim();
          if (reply) {
            return reply.replace(/[*_#`~]/g, "").trim();
          }
        } catch (mErr: any) {
          console.warn(`[VobizService] Model ${model} notice:`, mErr?.message || mErr);
        }
      }

      return isBoss
        ? "जी Boss, मैंने आपकी बात समझ ली है। बताइए आगे क्या करना है?"
        : `जी, मैंने आपकी बात नोट कर ली है। मैं अभी ${bossName} को WhatsApp पर आपका मैसेज भेज दूँगी।`;
    } catch (e: any) {
      console.warn("[VobizService] LLM voice generation notice:", e?.message);
      return `जी, मैंने नोट कर लिया है। मैं ${bossName} को तुरंत बता दूँगी।`;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 4. HANGUP / STATUS CALLBACK & INSTANT WHATSAPP / TELEGRAM ALERT
  // ──────────────────────────────────────────────────────────────────────────
  public async handleCallStatus(params: {
    callUuid: string;
    status: string;
    duration?: number | string;
    recordingUrl?: string;
    hangupCause?: string;
    from?: string;
    to?: string;
  }): Promise<VobizCallSession | null> {
    const { callUuid, status, duration, recordingUrl, hangupCause, from, to } = params;
    let session = this.activeSessions.get(callUuid);

    if (!session) {
      const cleanFrom = (from || "Unknown").replace(/[^\d+]/g, "") || "Unknown";
      const identity = await this.resolveCallerIdentity(cleanFrom);
      session = {
        callUuid,
        from: cleanFrom,
        to: to || this.config.virtualNumber || "Friday",
        callerName: identity.callerName,
        isBossCaller: identity.isBossCaller,
        startTime: Date.now() - (Number(duration) || 0) * 1000,
        durationSecs: Number(duration) || 0,
        status: (status as any) || "completed",
        direction: "inbound",
        silenceCount: 0,
        turns: [],
      };
    }

    session.status = (status as any) || "completed";
    session.durationSecs = Number(duration) || session.durationSecs || Math.max(0, Math.round((Date.now() - session.startTime) / 1000));
    session.endTime = Date.now();
    if (recordingUrl) session.recordingUrl = recordingUrl;
    if (hangupCause) session.hangupCause = hangupCause;

    await this.summarizeAndNotifyBoss(session);
    this.saveCallLog(session);
    this.activeSessions.delete(callUuid);

    return session;
  }

  private async summarizeAndNotifyBoss(session: VobizCallSession): Promise<void> {
    const callerDisplay = session.callerName ? `${session.callerName} (${session.from})` : session.from || "Unknown Number";
    const duration = session.durationSecs > 0 ? `${session.durationSecs}s` : "Missed / Brief";

    const hasCallerSpeech = session.turns.some((t) => t.speaker === "caller");
    const transcript =
      session.turns.length > 0
        ? session.turns.map((t) => `• *${t.speaker === "caller" ? "Caller" : "Friday"}*: ${t.text}`).join("\n")
        : "_Caller disconnected before speaking._";

    let summaryLine = "";
    if (hasCallerSpeech) {
      summaryLine = await this.generatePostCallSummary(session);
      session.summary = summaryLine;
    }

    const alertMessage =
      `📞 *[VOBIZ CALL ASSISTANT] ${session.direction === "outbound" ? "Outbound Call Report" : "Missed / Diverted Call Handled!"}*\n\n` +
      `👤 *Caller:* ${callerDisplay}\n` +
      `⏱️ *Duration:* ${duration}\n` +
      `📅 *Time:* ${new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}\n` +
      (summaryLine ? `\n🧠 *AI Summary:*\n${summaryLine}\n` : "") +
      `\n📝 *Transcript:*\n${transcript}\n` +
      (session.recordingUrl ? `\n🎙️ *Recording:* ${session.recordingUrl}\n` : "");

    try {
      const bossNum =
        this.config.bossNotificationNumber ||
        process.env.BOSS_WHATSAPP_NUMBER ||
        process.env.OWNER_WHATSAPP_NUMBER ||
        process.env.BOSS_WHATSAPP_PHONE ||
        process.env.WHATSAPP_OWNER_NUMBER ||
        process.env.WHATSAPP_BOSS_PHONE;
      if (bossNum) {
        await sendWhatsAppUnified(bossNum, alertMessage);
        console.log(`[VobizService] Sent post-call alert to Boss on WhatsApp (${bossNum})`);
      }
    } catch (e) {
      console.warn("[VobizService] WhatsApp post-call notification notice:", e);
    }

    try {
      const rawTgId =
        process.env.BOSS_TELEGRAM_CHAT_ID ||
        process.env.TELEGRAM_OWNER_CHAT_ID ||
        process.env.TELEGRAM_BOSS_CHAT_ID ||
        process.env.OWNER_TELEGRAM_CHAT_ID;
      const bossTelegramId = Number(rawTgId) || 0;
      if (bossTelegramId) {
        await telegramBotService.sendMessage(bossTelegramId, alertMessage);
        console.log(`[VobizService] Sent post-call alert to Boss on Telegram`);
      }
    } catch (e) {
      console.warn("[VobizService] Telegram post-call notification notice:", e);
    }
  }

  private async generatePostCallSummary(session: VobizCallSession): Promise<string> {
    try {
      const { getFridayGeminiKey } = await import("./geminiKeyPoolService");
      const apiKey = getFridayGeminiKey();
      if (!apiKey || apiKey === "placeholder-gemini-key") return "";

      const dialogue = session.turns.map((t) => `${t.speaker}: ${t.text}`).join("\n");
      const ai = new GoogleGenAI({ apiKey });
      const res = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Summarize this phone call in 2 crisp Hinglish bullet points (Caller Purpose + Action Needed for Boss). No intro:\n${dialogue.slice(0, 1500)}`,
              },
            ],
          },
        ],
        config: { maxOutputTokens: 90, temperature: 0.3 },
      });
      return res.text?.trim() || "";
    } catch {
      return "";
    }
  }

  public resolvePublicBaseUrl(providedUrl?: string): string {
    if (providedUrl && providedUrl.startsWith("http") && !providedUrl.includes("localhost") && !providedUrl.includes("127.0.0.1")) {
      return providedUrl.replace(/\/$/, "");
    }
    const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
    if (renderUrl && renderUrl.startsWith("http")) {
      return renderUrl.replace(/\/$/, "");
    }
    if (process.env.RENDER_EXTERNAL_HOSTNAME?.trim()) {
      return `https://${process.env.RENDER_EXTERNAL_HOSTNAME.trim().replace(/\/$/, "")}`;
    }
    const appUrl = process.env.APP_BASE_URL?.trim() || process.env.PUBLIC_URL?.trim() || process.env.HOST_URL?.trim();
    if (appUrl && appUrl.startsWith("http")) {
      return appUrl.replace(/\/$/, "");
    }
    return "https://mera-ai-3496.onrender.com";
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 5. OUTBOUND CALL INITIATION VIA VOBIZ REST API
  // ──────────────────────────────────────────────────────────────────────────
  public async makeOutboundCall(params: {
    to: string;
    customMessage?: string;
    baseUrl?: string;
  }): Promise<{ success: boolean; callUuid?: string; message: string }> {
    const { to, customMessage, baseUrl } = params;
    const { authId, authToken, virtualNumber, apiBaseUrl } = this.config;

    if (!authId || !authToken) {
      return {
        success: false,
        message: "Vobiz credentials (Auth ID, Auth Token) missing in settings.",
      };
    }

    const formattedTo = normalizeIndianE164(to);
    const formattedFrom = normalizeIndianE164(virtualNumber);

    if (!formattedTo || formattedTo.length < 11) {
      return {
        success: false,
        message: "Valid recipient phone number is required.",
      };
    }

    if (!formattedFrom) {
      return {
        success: false,
        message: "Vobiz Virtual Number (Caller ID) missing in settings.",
      };
    }

    const effectiveBaseUrl = this.resolvePublicBaseUrl(baseUrl);
    const sessionRef = `out_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    if (customMessage && customMessage.trim()) {
      this.pendingOutboundMap.set(sessionRef, {
        to: formattedTo,
        customMessage: customMessage.trim(),
        createdAt: Date.now(),
      });
    }

    const answerUrl = `${effectiveBaseUrl}/api/vobiz/incoming-call?direction=outbound&sessionRef=${encodeURIComponent(sessionRef)}`;
    const hangupUrl = `${effectiveBaseUrl}/api/vobiz/call-status`;
    const cleanApiBase = (apiBaseUrl || "https://api.vobiz.ai").replace(/\/+$/, "");
    const endpoint = `${cleanApiBase}/api/v1/Account/${encodeURIComponent(authId)}/Call/`;

    try {
      console.log(`[VobizService] Dialing outbound call to ${formattedTo} from ${formattedFrom}`);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "X-Auth-ID": authId,
          "X-Auth-Token": authToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: formattedFrom,
          to: formattedTo,
          answer_url: answerUrl,
          answer_method: "POST",
          hangup_url: hangupUrl,
          hangup_method: "POST",
        }),
      });

      const resData: any = await response.json().catch(() => ({}));
      const callUuid = resData?.request_uuid || resData?.call_uuid || resData?.CallUUID || resData?.api_id;

      if (response.ok && (callUuid || resData?.message)) {
        console.log(`[VobizService] Outbound call triggered! CallUUID: ${callUuid || "pending"}`);
        return {
          success: true,
          callUuid: callUuid || sessionRef,
          message: `Call dialed successfully to ${formattedTo} via Vobiz.${callUuid ? ` CallUUID: ${callUuid}` : ""}`,
        };
      }

      const errMsg = resData?.error || resData?.message || `HTTP ${response.status}`;
      console.warn("[VobizService] Vobiz API outbound response:", errMsg);
      return { success: false, message: `Vobiz Notice: ${errMsg}` };
    } catch (e: any) {
      console.error("[VobizService] Outbound call network error:", e);
      return { success: false, message: e?.message || "Outbound call request failed" };
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 6. CONDITIONAL CALL FORWARDING (MMI CODES FOR INDIAN CARRIERS)
  // ──────────────────────────────────────────────────────────────────────────
  public getCallForwardingCodes(virtualNumberOverride?: string) {
    const raw = (virtualNumberOverride || this.config.virtualNumber || "").trim();
    const digits = raw.replace(/\D/g, "");
    const local10 = digits.length >= 10 ? digits.slice(-10) : digits;
    const dialTarget = local10 ? `+91${local10}` : "<VOBIZ_NUMBER>";

    return {
      targetNumber: dialTarget,
      whenUnanswered: `**61*${dialTarget}#`,
      whenUnreachable: `**62*${dialTarget}#`,
      whenBusy: `**67*${dialTarget}#`,
      allCalls: `**21*${dialTarget}#`,
      deactivateAll: "##002#",
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // 7. CALL LOGS & PERSISTENCE
  // ──────────────────────────────────────────────────────────────────────────
  private saveCallLog(session: VobizCallSession): void {
    try {
      this.ensureDataDir();
      let logs: VobizCallSession[] = [];
      if (fs.existsSync(this.logsPath)) {
        logs = JSON.parse(fs.readFileSync(this.logsPath, "utf-8"));
      }
      logs.unshift(session);
      if (logs.length > 200) logs = logs.slice(0, 200);
      fs.writeFileSync(this.logsPath, JSON.stringify(logs, null, 2), "utf-8");
    } catch (e) {
      console.warn("[VobizService] Failed to save call log to disk:", e);
    }
  }

  public getCallLogs(limit: number = 50): VobizCallSession[] {
    try {
      if (fs.existsSync(this.logsPath)) {
        const logs: VobizCallSession[] = JSON.parse(fs.readFileSync(this.logsPath, "utf-8"));
        return logs.slice(0, limit);
      }
    } catch (e) {
      console.warn("[VobizService] Error reading call logs:", e);
    }
    return [];
  }

  public clearCallLogs(): boolean {
    try {
      this.ensureDataDir();
      fs.writeFileSync(this.logsPath, JSON.stringify([], null, 2), "utf-8");
      return true;
    } catch {
      return false;
    }
  }
}

export const vobizService = new VobizService();
