import express from "express";
import { createServer as createViteServer } from "vite";
import * as path from "path";
import * as fs from "fs";
import http from "http";
import { WebSocketServer } from "ws";
import dotenv from "dotenv";

dotenv.config();

// ── Global Process Crash Sentinel (Prevents Render Server 502 / Status 1 Crashes) ──
process.on("uncaughtException", (err) => {
  console.error("[Fatal Server Shield] Uncaught Exception caught:", err?.message || err);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("[Fatal Server Shield] Unhandled Promise Rejection at:", promise, "reason:", reason);
});

import cors from "cors";
import rateLimit from "express-rate-limit";
import { GoogleGenAI, Modality, StartSensitivity, EndSensitivity } from "@google/genai";
import { memoryEngine } from "./src/services/memoryEngine";
import { reminderScheduler } from "./src/services/reminderScheduler";
import { dailyUpdateReminderScheduler } from "./src/services/dailyUpdateReminderScheduler";
import { whatsappBotService } from "./src/services/whatsappBotService";
import { codeAgentService } from "./src/services/codeAgentService";
import { saveMessage } from "./src/services/historyService";
import { voiceBiometricsService } from "./src/services/voiceBiometricsService";
import { telegramBotService } from "./src/services/telegramBotService";
import { instagramBotService } from "./src/services/instagramBotService";
import { backgroundTasksService } from "./src/services/backgroundTasksService";
import { appSecurityService } from "./src/services/appSecurityService";
import { telegramSecurityBotService } from "./src/services/telegramSecurityBotService";
import { serverFirewallService } from "./src/services/serverFirewallService";
import { scheduledAutomationService } from "./src/services/scheduledAutomationService";
import { fridayStudyService } from "./src/services/fridayStudyService";
import { neetTestPrepScheduler } from "./src/services/neetTestPrepScheduler";
import { neetNtaSyncService } from "./src/services/neetNtaSyncService";
import { neetLiveTestService } from "./src/services/neetLiveTestService";
import { buildGeminiChatHistory } from "./src/utils/geminiHistoryHelper";
import { freeFireGamingService } from "./src/services/freeFireGamingService";
import { telegramMemoryBotService } from "./src/services/telegramMemoryBotService";
import { proactiveExecutiveService } from "./src/services/proactiveExecutiveService";
import { humanCompanionService } from "./src/services/humanCompanionService";

import { animationRoutineService } from "./src/services/animationRoutineService";
import { accurateTimeService } from "./src/services/accurateTimeService";

// Clean modular live AI & route subsystems
import { fridayFunctionDeclarations } from "./src/live/liveToolDeclarations";
import { dispatchLiveToolCall } from "./src/live/liveToolDispatcher";
import { buildLiveSystemInstruction } from "./src/live/liveSystemPrompt";
import { createApiRouter } from "./src/routes/apiRoutes";

import { geminiKeyPoolService } from "./src/services/geminiKeyPoolService";
import { liveCircadianSessionService } from "./src/services/liveCircadianSessionService";

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

// ── Global Baileys (unofficial WA) toggle (Default ON for maximum responsiveness) ──
let baileysEnabled: boolean = true;

// Clean GoogleGenAI client from Predictive Key Pool (handles comma-separated multi-keys properly)
const ai = geminiKeyPoolService.getPrimaryClient();
liveCircadianSessionService.setAiClient(ai);

// ---------------------------------------------------------------------------
// Express Master Server Application
// ---------------------------------------------------------------------------
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(
    express.json({
      limit: "10mb",
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: "10mb" }));

  // ── Explicit CORS for Capacitor APK (capacitor://localhost origin) ─────────
  // Must be BEFORE the global cors() middleware for location routes to work from APK!
  app.use("/api/location", (req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type,Authorization,x-app-key-token");
    if (req.method === "OPTIONS") { res.sendStatus(200); return; }
    next();
  });

  const allowedOrigins = (process.env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "x-app-key-token"],
      credentials: true,
    })
  );

  // ── Industrial-Grade Server Firewall & Attack Sentinel (DPI + Anti-Exploit) ──
  app.use(serverFirewallService.createMiddleware());

  const limiter = rateLimit({ windowMs: 60 * 1000, max: 120 });
  app.use("/api/", limiter);

  // ── Zero-Trust Anti-Tamper Security Middleware ────────────────────────────
  app.use(async (req, res, next) => {
    const reqPath = req.path;
    const clientIp = (req.headers["x-forwarded-for"] as string)?.split(",")[0].trim() || req.socket.remoteAddress || "127.0.0.1";
    const userAgent = (req.headers["user-agent"] as string) || "Unknown Device";

    // Immediate block for IPs with 3 failed password attempts
    if (appSecurityService.isIpBlocked(clientIp)) {
      return res.status(403).json({
        ok: false, error: "ACCESS_BLOCKED", message: "Access Blocked: 3 failed attempts ke baad aapka device/IP block kar diya gaya hai. Boss ko unblock karne ke liye kahein.", });
    }

    if (
      reqPath.startsWith("/api/app-key/") ||
      reqPath === "/api/google/auth/callback" ||
      reqPath.startsWith("/api/gaming/freefire/helper/download") ||
      reqPath.startsWith("/api/instagram/webhook") ||
      reqPath.startsWith("/api/telegram/webhook") ||
      reqPath.startsWith("/api/vobiz/incoming-call") ||
      reqPath.startsWith("/api/vobiz/answer") ||
      reqPath.startsWith("/api/vobiz/process-speech") ||
      reqPath.startsWith("/api/vobiz/call-status") ||
      reqPath.startsWith("/api/vobiz/audio/") ||
      reqPath.startsWith("/api/location/") ||
      reqPath.startsWith("/api/neet-test/") ||
      reqPath === "/api/neet-stats" ||
      reqPath === "/health" ||
      reqPath === "/api/health" ||
      !reqPath.startsWith("/api/")
    ) {
      return next();
    }

    const authHeader =
      (req.headers["x-app-key-token"] as string) ||
      (req.headers["authorization"] ? req.headers["authorization"].replace(/^Bearer\s+/i, "") : null) ||
      (req.query["token"] as string);

    const isUltraSensitive =
      reqPath.includes("/memory/export/") ||
      reqPath.includes("/memory/import/") ||
      reqPath.includes("/memory/clear") ||
      reqPath.includes("/reset-all-data");

    if (!authHeader || !appSecurityService.verifySessionToken(authHeader)) {
      if (isUltraSensitive) {
        await appSecurityService.blockClient(
          clientIp, userAgent, `Direct unauthorized attack/probe on sensitive endpoint: ${reqPath}`
        );
        return res.status(403).json({
          ok: false, error: "ACCESS_BLOCKED_IMMEDIATE", message: "Critical Intrusion: Direct unauthorized probe on protected endpoint. Your IP & Device have been permanently blocked.", });
      }

      return res.status(401).json({
        ok: false, error: "ACCESS_LOCKED", message: "Unauthorized: Valid cryptographically signed App Access Key required. Client code bypass is strictly blocked.", });
    }

    next();
  });

  // ── Live NEET OMR Web Test Routes (Public via unguessable sessionId) ────
  app.get("/neet-test/:sessionId", async (req, res) => {
    try {
      const view = await neetLiveTestService.getPublicSessionView(req.params.sessionId);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(view ? 200 : 404).send(neetLiveTestService.renderTestPageHtml(view));
    } catch {
      res.status(500).send("Failed to load NEET test session.");
    }
  });

  app.get("/api/neet-test/:sessionId", async (req, res) => {
    try {
      const view = await neetLiveTestService.getPublicSessionView(req.params.sessionId);
      if (!view) return res.status(404).json({ ok: false, error: "Session not found" });
      return res.json({ ok: true, session: view });
    } catch {
      return res.status(500).json({ ok: false, error: "Failed to load session" });
    }
  });

  app.post("/api/neet-test/:sessionId/submit", async (req, res) => {
    try {
      const result = await neetLiveTestService.submitTestSession(req.params.sessionId, req.body?.answers, {
        timeSpentSeconds: req.body?.timeSpentSeconds,
        autoSubmitted: req.body?.autoSubmitted,
      });
      return res.status(result.status).json(result);
    } catch {
      return res.status(500).json({ ok: false, error: "Failed to submit test" });
    }
  });

  app.get("/neet-stats", async (_req, res) => {
    try {
      const stats = await neetLiveTestService.getStatsSnapshot();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(200).send(neetLiveTestService.renderStatsDashboardHtml(stats));
    } catch {
      res.status(500).send("Failed to load NEET stats dashboard.");
    }
  });

  app.get("/api/neet-stats", async (_req, res) => {
    try {
      const stats = await neetLiveTestService.getStatsSnapshot();
      return res.json({ ok: true, stats });
    } catch {
      return res.status(500).json({ ok: false, error: "Failed to load stats" });
    }
  });

  // ── Register Modularized REST API Router ──────────────────────────────────
  app.use(createApiRouter({
    getBaileysEnabled: () => baileysEnabled, setBaileysEnabled: (v) => { baileysEnabled = v; }, getActiveConnectionsCount: () => connectedClients.size, }));

  // ── Vite Dev Server / Production Static Serving / Backend-Only Mode ───────
  const isBackendOnly = process.env.BACKEND_ONLY === "true";
  const distPath = path.resolve("dist");
  const indexHtmlPath = path.resolve(distPath, "index.html");
  let vite: any;
  if (!isProduction && !isBackendOnly) {
    vite = await createViteServer({
      server: { middlewareMode: true }, appType: "spa", });
    app.use(vite.middlewares);
  } else if (!isBackendOnly && fs.existsSync(indexHtmlPath)) {
    // ── 1-Year cache for heavy 3D assets (FBX/GLB) — instant on repeat visits ──
    app.use((req, res, next) => {
      if (/\.(fbx|glb|gltf)$/i.test(req.path)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
      next();
    });
    app.use(express.static(distPath, { index: false }));
    app.get("*", (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  } else {
    // Backend-only mode (e.g. Render backend + Vercel frontend)
    app.get("/", (_req, res) => {
      res.json({
        ok: true,
        service: "friday-backend",
        mode: "backend-only",
        health: "/health",
      });
    });
    app.use((req, res) => {
      res.status(404).json({
        ok: false,
        error: "NOT_FOUND",
        message: `Endpoint not found: ${req.method} ${req.path}`,
      });
    });
  }


  // ── HTTP & WebSocket Server Setup ─────────────────────────────────────────
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: "/live" });
  telegramSecurityBotService.setConnectionTracker(() => wss.clients.size);

  const connectedClients = new Set<any>();

  // ── Free Fire Reverse WebSocket Bridge (Mobile Data 4G/5G Instant Action Delivery) ──
  freeFireGamingService.setWebSocketBroadcaster((payload) => {
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  // ── Real-time App Security Killswitch & Force Logout Broadcaster ──────────
  appSecurityService.setBroadcastCallback((event) => {
    const payload = JSON.stringify(event);
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  // ── Real-time 3D Avatar Animation Routines Broadcaster (Firestore Synced) ──
  animationRoutineService.setWebSocketBroadcaster((payload) => {
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  // ── Background Schedulers & Real-time Event Broadcasters ──────────────────
  reminderScheduler.start((reminder) => {
    const payload = JSON.stringify({ type: "reminder_alert", task: reminder.title, time: reminder.timeString });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  dailyUpdateReminderScheduler.start();
  scheduledAutomationService.start();
  fridayStudyService.start();
  neetTestPrepScheduler.start();
  neetNtaSyncService.start();

  backgroundTasksService.onTaskChange((task) => {
    const payload = JSON.stringify({ type: "background_task_event", task });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  whatsappBotService.setMessageCallback((msg) => {
    const payload = JSON.stringify({
      type: "whatsapp_incoming",
      sender: msg.senderName,
      msgContent: msg.text,
      time: msg.dateStr,
      isGroup: msg.isGroup,
      groupName: msg.groupName,
    });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }

    const ownerPhones = [
      process.env.OWNER_WHATSAPP_NUMBER,
      process.env.BOSS_WHATSAPP_PHONE,
      process.env.BOSS_WHATSAPP_NUMBER,
      process.env.WHATSAPP_OWNER_NUMBER,
      process.env.WHATSAPP_BOSS_PHONE,
    ].filter(Boolean).map((p) => (p || "").replace(/\D/g, "")).filter(Boolean);

    const senderDigits = (msg.senderPhone || "").replace(/\D/g, "");
    const isOwner = ownerPhones.some((p) => p && (senderDigits === p || senderDigits.endsWith(p) || p.endsWith(senderDigits)));
    if (!msg.isGroup && isOwner && !msg.consumedByDailyUpdate) {
      codeAgentService.handleWhatsAppApprovalReply(msg.text).catch((e) =>
        console.error("[Server] Failed to handle WhatsApp approval reply:", e)
      );
    }
  });

  whatsappBotService.setCallTriggerCallback((callData) => {
    const payload = JSON.stringify({
      type: "trigger_incoming_call", callerName: callData.callerName, isOwner: callData.isOwner, callId: callData.callId, });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });



  telegramBotService.start().catch((err) =>
    console.error("[Server] Telegram Bot start error:", err)
  );

  telegramSecurityBotService.start().catch((err) =>
    console.error("[Server] Telegram Security Bot start error:", err)
  );

  telegramBotService.setMessageCallback((msg) => {
    const payload = JSON.stringify({
      type: "telegram_incoming", sender: msg.sender, time: msg.time, chatId: msg.chatId, });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  instagramBotService.setMessageCallback((msg) => {
    const payload = JSON.stringify({
      type: "instagram_incoming", sender: msg.sender, msgContent: msg.text, time: msg.time, igid: msg.igid, });
    for (const client of connectedClients) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  });

  // Track open Gemini Live Audio sessions so incoming WhatsApp/Telegram turns sync mid-call silently
  const activeLiveGeminiSessions = new Set<any>();
  import("./src/services/unifiedMemoryService")
    .then(({ unifiedMemoryService }) => {
      unifiedMemoryService.onCrossChannelTurn((entry) => {
        const wsPayload = JSON.stringify({ type: "cross_channel_sync_update", turn: entry });
        for (const client of connectedClients) {
          if (client.readyState === client.OPEN) {
            try { client.send(wsPayload); } catch {}
          }
        }
        if (entry.channel === "live_voice" || activeLiveGeminiSessions.size === 0) return;
        const channelLabel = entry.channel === "whatsapp" ? "WHATSAPP" : "TELEGRAM";
        const silentNote =
          `[LIVE BACKGROUND SYNC — DO NOT SPEAK NOW UNLESS BOSS ASKS]: ` +
          `${channelLabel} (${entry.timeStr}) | ${entry.speaker}: ${JSON.stringify(entry.text)}`;
        for (const liveSess of Array.from(activeLiveGeminiSessions)) {
          try {
            liveSess.sendClientContent({
              turns: [{ role: "user", parts: [{ text: silentNote }] }],
              turnComplete: false,
            });
          } catch {
            activeLiveGeminiSessions.delete(liveSess);
          }
        }
      });
    })
    .catch(() => {});

  // ---------------------------------------------------------------------------
  // WebSocket Live AI Connection Handler (Gemini Live Session)
  // ---------------------------------------------------------------------------
  wss.on("connection", (clientWs, req) => {
    const wsClientIp =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0].trim() ||
      req.socket.remoteAddress ||
      "127.0.0.1";

    if (appSecurityService.isIpBlocked(wsClientIp)) {
      console.warn(`[Server] Blocked IP attempted WebSocket connection: ${wsClientIp}`);
      try {
        clientWs.send(JSON.stringify({ error: "ACCESS_BLOCKED", message: "Your IP is blocked." }));
        clientWs.close(4003, "ACCESS_BLOCKED");
      } catch {}
      return;
    }

    console.log("[Server] Client connected to live session");

    let isAuthorized = false;
    try {
      const parsedUrl = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
      const queryToken = parsedUrl.searchParams.get("token");
      if (queryToken && appSecurityService.verifySessionToken(queryToken)) {
        isAuthorized = true;
      }
    } catch {}

    const safeSend = (payload: string) => {
      try {
        if (clientWs.readyState === 1 /* OPEN */) clientWs.send(payload);
      } catch (e: any) {
        if (!/ECONNRESET|EPIPE|closed|not opened/i.test(e?.message || "")) {
          console.error("[Server] safeSend error:", e?.message);
        }
      }
    };

    const promoteAuthorizedSocket = () => {
      connectedClients.add(clientWs);
      try {
        const initialRoutines = animationRoutineService.getRoutines();
        safeSend(JSON.stringify({ type: "sync_animation_routines", routines: initialRoutines }));
      } catch (e) {
        console.warn("[Server] Initial routine sync error:", e);
      }
    };

    if (isAuthorized) {
      promoteAuthorizedSocket();
    }

    const authTimeout = setTimeout(() => {
      if (!isAuthorized) {
        console.warn("[Server] Closing unauthorized WebSocket (Auth Timeout 10s)");
        try {
          clientWs.send(JSON.stringify({ error: "ACCESS_LOCKED", message: "Authentication timeout. App Access Key required." }));
          clientWs.close(4001, "UNAUTHORIZED_TIMEOUT");
        } catch {}
      }
    }, 10000);

    let currentSession: any;
    let currentSessionToken = 0;
    // Continuous 24-hour Live Gemini session anchored at 03:00 AM IST
    liveCircadianSessionService.checkAndRotateCircadianCycle(ai).catch(() => {});
    const sessionId = liveCircadianSessionService.getCurrentLiveSessionId();

    let isReconnecting = false;
    let isInitializingSession = false;
    let hasEverConnected = false;
    let reconnectAttempts = 0;
    const MAX_RECONNECT_ATTEMPTS = 3;
    let lastVoice = "Aoede";
    let lastThinkingLevel = "high";
    let lastAccurateMode = false;
    let lastAnswerLength: string | undefined;
    let lastGoogleSearchMode = true;

    const createSession = async (
      voice: string, thinkingLevel: string, accurateMode: boolean, answerLength: string, googleSearchMode: boolean = true
    ) => {
      const effectiveThinking = accurateMode ? "high" : (thinkingLevel || "low");
      const systemInstruction = await buildLiveSystemInstruction({
        thinkingLevel: effectiveThinking, accurateMode, answerLength, googleSearchMode, voiceName: voice || "Aoede", });


      let inputTranscriptBuffer = "";
      let outputTranscriptBuffer = "";
      let thisSessionRef: any;

      const flushTranscripts = (checkNewSessionCmd = true) => {
        const userText = inputTranscriptBuffer.trim();
        const aiText = outputTranscriptBuffer.trim();
        inputTranscriptBuffer = "";
        outputTranscriptBuffer = "";

        if (userText) {
          saveMessage("user", userText).catch((e) => console.error("[Server] Failed to save user message:", e));
          liveCircadianSessionService.recordLiveMessage("user", userText);
          if (checkNewSessionCmd && liveCircadianSessionService.isExplicitNewSessionCommand(userText)) {
            console.log(`[Server] 🗣️ Boss explicitly spoke 'new session' command via microphone.`);
            liveCircadianSessionService.forceNewSession(ai).catch((e) => console.warn("[Server] Force new session error:", e));
          }
        }
        if (aiText) {
          saveMessage("ai", aiText).catch((e) => console.error("[Server] Failed to save AI message:", e));
          liveCircadianSessionService.recordLiveMessage("ai", aiText);
          backgroundTasksService.markTaskNotified("all");
        }
        if (userText || aiText) {
          memoryEngine
            .maybeAutoExtract(liveCircadianSessionService.getCurrentLiveSessionId(), ai, 4)
            .catch((e) => console.warn("[Server] Periodic memory extraction failed:", e));
          import("./src/services/unifiedMemoryService")
            .then(({ unifiedMemoryService }) => {
              if (userText) {
                unifiedMemoryService.recordCrossChannelTurn("live_voice", "Boss", userText);
                unifiedMemoryService.observeAndExtractFacts("Boss DK", userText, "live_ui", true);
              }
              if (aiText) {
                unifiedMemoryService.recordCrossChannelTurn("live_voice", "Friday", aiText);
              }
            })
            .catch(() => {});
          if (userText) {
            import("./src/services/chatGptMemoryEngine")
              .then(({ chatGptMemoryEngine }) => chatGptMemoryEngine.learnFromMessageTurn("Boss DK", userText, aiText, "web"))
              .catch(() => {});
            import("./src/services/aiAdvancedLearningService")
              .then(({ aiAdvancedLearningService }) =>
                aiAdvancedLearningService.observeAndLearnBossCorrection(userText, aiText, "live_voice")
              )
              .catch(() => {});
          }
        }
      };

      const liveModelsToTry = [
        "gemini-2.5-flash-native-audio-preview-12-2025",
        "gemini-3.1-flash-live-preview",
        "gemini-3.6-flash-native-audio-dialog",
        "gemini-2.5-flash-live-preview",
        "gemini-2.0-flash-live-001",
        "gemini-3.5-flash-lite-exp",
      ];

      let newSession: any = null;
      let lastLiveError: any = null;

      const poolClients = geminiKeyPoolService.getAllClients();
      const clientCandidates = poolClients.length > 0
        ? poolClients
        : [{ client: ai, apiKey: geminiKeyPoolService.getPrimaryApiKey(), keyIndex: 0 }];

      for (const clientItem of clientCandidates) {
        for (const modelCandidate of liveModelsToTry) {
          try {
            console.log(`[Server] Connecting to Gemini Live with model: ${modelCandidate} on Key #${clientItem.keyIndex + 1} (session=${sessionId})`);
            let isSpeakingNotified = false;
            newSession = await clientItem.client.live.connect({
            model: modelCandidate,
            callbacks: {
              onopen: () => {
                console.log(`[Server] 🟢 Gemini Live session opened with ${modelCandidate} (session=${sessionId})`);
              },
              onerror: (err: any) => {
                console.error(`[Server] Gemini Live session ERROR on ${modelCandidate} (session=${sessionId}):`, err?.message || err);
                flushTranscripts(false);
                if (currentSession === thisSessionRef) {
                  currentSession = undefined;
                  autoReconnect().catch((e) => console.error("[Server] Auto-reconnect catch in onerror:", e));
                }
              },
              onclose: (evt: any) => {
                console.warn(`[Server] Gemini Live session CLOSED on ${modelCandidate} (session=${sessionId}) code=${evt?.code} reason=${evt?.reason || "n/a"}`);
                flushTranscripts(false);
                if (currentSession === thisSessionRef) {
                  currentSession = undefined;
                  autoReconnect().catch((e) => console.error("[Server] Auto-reconnect catch in onclose:", e));
                }
              },
              onmessage: async (message: any) => {
                const parts = message.serverContent?.modelTurn?.parts || [];
                let hasAudio = false;
                for (const part of parts) {
                  if (part.inlineData?.data) {
                    hasAudio = true;
                    if (!isSpeakingNotified) {
                      isSpeakingNotified = true;
                      safeSend(JSON.stringify({ type: "speaking" }));
                    }
                    safeSend(JSON.stringify({ audio: part.inlineData.data }));
                  }
                }

                const transcript = message.serverContent?.outputTranscription?.text;
                const inputTranscript = message.serverContent?.inputTranscription?.text;

                const isThinkingFrame =
                  !hasAudio && !transcript && !inputTranscript &&
                  message.serverContent?.modelTurn !== undefined &&
                  !message.serverContent?.turnComplete;

                if (isThinkingFrame) safeSend(JSON.stringify({ type: "thinking" }));
                if (transcript) {
                  safeSend(JSON.stringify({ text: transcript }));
                  outputTranscriptBuffer += transcript;
                }
                if (inputTranscript) inputTranscriptBuffer += inputTranscript;
                if (message.serverContent?.interrupted) {
                  isSpeakingNotified = false;
                  flushTranscripts(false);
                  safeSend(JSON.stringify({ interrupted: true }));
                }
                if (message.serverContent?.turnComplete) {
                  isSpeakingNotified = false;
                  safeSend(JSON.stringify({ turnComplete: true }));
                  flushTranscripts(true);
                }

                // Handle Gemini Live Function Calling concurrently via Clean Modular Dispatcher (with 20s timeout guard)
                if (message.toolCall?.functionCalls) {
                  const functionResponses = await Promise.all(
                    message.toolCall.functionCalls.map(async (call: any) => {
                      let toolOutput: any;
                      try {
                        toolOutput = await Promise.race([
                          dispatchLiveToolCall(call, {
                            sessionId,
                            clientWs,
                            safeSend,
                            connectedClients,
                            getBaileysEnabled: () => baileysEnabled,
                            setBaileysEnabled: (v) => { baileysEnabled = v; },
                          }),
                          new Promise<any>((_, reject) =>
                            setTimeout(() => reject(new Error(`Tool '${call.name}' timed out after 20s`)), 20000)
                          ),
                        ]);
                      } catch (toolErr: any) {
                        toolOutput = { success: false, error: toolErr?.message || String(toolErr) };
                      }
                      if ((call.name === "generate_ai_photo" || call.name === "edit_ai_photo") && toolOutput?.success) {
                        memoryEngine.recordMessage(
                          sessionId,
                          "ai",
                          `[SYSTEM STATE]: Photo was generated and is visible in the dashboard left popup. WhatsApp sent: ${toolOutput.whatsappSent}. Confirmation: "${toolOutput.message}"`
                        );
                      }
                      return { id: call.id, name: call.name, response: { output: toolOutput } };
                    })
                  );

                  try {
                    if (currentSession) currentSession.sendToolResponse({ functionResponses });
                  } catch (err) {
                    console.error("[Friday Tools] Failed to send tool response:", err);
                  }
                }
              },
            },
            config: {
              responseModalities: [Modality.AUDIO],
              outputAudioTranscription: {},
              inputAudioTranscription: {},
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice || "Aoede" } } },
              thinkingConfig: { thinkingLevel: (["low", "medium", "high"].includes(effectiveThinking) ? effectiveThinking : "high") as any },
              realtimeInputConfig: {
                automaticActivityDetection: {
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                  silenceDurationMs: 600,
                  prefixPaddingMs: 160,
                },
              },
              tools: [
                ...(googleSearchMode ? [{ googleSearch: {} }] : []),
                { functionDeclarations: fridayFunctionDeclarations },
              ],
              systemInstruction,
            },
          });

          // Successfully established live connection with this candidate & key
          geminiKeyPoolService.recordSuccess(clientItem.keyIndex);

          // Prefill recent spoken/text dialogue turns so reconnects never lose the last few minutes of context
          try {
            const recentTurns = await liveCircadianSessionService.getRecentDialogueTurns(12);
            const { history: liveHistory, trailingUserText } = buildGeminiChatHistory(
              recentTurns.map((t) => ({
                isBot: t.sender === "ai",
                text: t.text,
                timestamp: t.timestamp,
              })),
              undefined,
              12
            );
            const turnsToPrefill = trailingUserText
              ? [...liveHistory, { role: "user" as const, parts: [{ text: trailingUserText }] }]
              : liveHistory;
            if (turnsToPrefill.length > 0) {
              newSession.sendClientContent({
                turns: turnsToPrefill,
                turnComplete: false,
              });
              console.log(`[Server] 🧠 Prefilled ${turnsToPrefill.length} recent turns into Gemini Live session.`);
            }
          } catch (prefillErr: any) {
            console.warn("[Server] Failed to prefill live turns:", prefillErr?.message || prefillErr);
          }

          break;
        } catch (err: any) {
          console.warn(`[Server] Live model ${modelCandidate} (Key #${clientItem.keyIndex + 1}) error: ${err?.message || err}`);
          if (String(err?.message || err).includes("429") || String(err?.message || err).includes("RESOURCE_EXHAUSTED")) {
            geminiKeyPoolService.recordRateLimitError(clientItem.keyIndex);
          } else {
            geminiKeyPoolService.recordGenericError(clientItem.keyIndex);
          }
          lastLiveError = err;
        }
      }
      if (newSession) break;
    }

      if (!newSession) {
        throw lastLiveError || new Error("Failed to connect to any Gemini Live Audio models");
      }

      thisSessionRef = newSession;
      return newSession;
    };

    let pendingImages: any[] = [];
    let pendingTexts: string[] = [];
    const processImageInput = async (parsedData: any) => {
      if (!currentSession) return;
      try {
        currentSession.sendRealtimeInput({
          video: { data: parsedData.image, mimeType: parsedData.mimeType || "image/jpeg" },
        });
        clientWs.send(JSON.stringify({ imageAck: true, imageId: parsedData.imageId }));
        currentSession.sendClientContent({
          turns: [
            {
              role: "user",
              parts: [{ text: `[System note: the user attached an image${parsedData.caption ? ` with caption "${parsedData.caption}"` : ""}. Look at it and respond helpfully.]` }],
            },
          ],
          turnComplete: true,
        });
      } catch (err) {
        console.error("Failed to forward image to Gemini Live session:", err);
        clientWs.send(JSON.stringify({ imageAck: false, imageId: parsedData.imageId, error: "image_forward_failed" }));
      }
    };

    const autoReconnect = async () => {
      if (isReconnecting || isInitializingSession || clientWs.readyState !== 1) return;
      if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
        console.warn(`[Server] Max reconnect attempts (${MAX_RECONNECT_ATTEMPTS}) reached for session=${sessionId}.`);
        safeSend(JSON.stringify({ error: "session_reconnect_failed", message: "Boss, connection dobara nahi ban saki. Page refresh karo." }));
        return;
      }
      isReconnecting = true;
      reconnectAttempts++;
      const delayMs = Math.min(4000, 1000 * Math.pow(1.5, reconnectAttempts - 1));
      safeSend(JSON.stringify({ type: "session_reconnecting", attempt: reconnectAttempts }));
      await new Promise((r) => setTimeout(r, delayMs));
      try {
        if (currentSession) {
          activeLiveGeminiSessions.delete(currentSession);
          try { await currentSession.close(); } catch {}
          currentSession = undefined;
        }
        const newSession = await createSession(
          lastVoice, lastThinkingLevel, lastAccurateMode,
          lastAnswerLength, lastGoogleSearchMode
        );
        currentSession = newSession;
        activeLiveGeminiSessions.add(currentSession);
        hasEverConnected = true;
        isReconnecting = false;
        reconnectAttempts = 0;
        safeSend(JSON.stringify({ type: "session_reconnected" }));
        console.log(`[Server] Auto-reconnect successful for session=${sessionId}.`);
      } catch (err: any) {
        console.error(`[Server] Auto-reconnect attempt ${reconnectAttempts} failed:`, err?.message || err);
        isReconnecting = false;
        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS && clientWs.readyState === 1) {
          setTimeout(autoReconnect, 1000);
        } else {
          currentSession = undefined;
          safeSend(JSON.stringify({ error: "session_reconnect_failed", message: "Boss, connection dobara nahi ban saki. Page refresh karo." }));
        }
      }
    };

    clientWs.on("message", async (data) => {
      let parsedData: any;
      try {
        parsedData = JSON.parse(data.toString());
      } catch {
        return;
      }

      if (parsedData.type === "auth") {
        const token = typeof parsedData.token === "string" ? parsedData.token.trim() : "";
        const isAndroidHelper = parsedData.clientType === "android_helper" || parsedData.isAndroidHelper === true;
        const activeKey = await appSecurityService.getAppKey().catch(() => null);
        const keyRequired = Boolean(activeKey) || appSecurityService.isAppKeyRequired();
        const matchesAppKey = !!(activeKey && token && token === activeKey);
        const isValidToken =
          !keyRequired ||
          (token && appSecurityService.verifySessionToken(token)) ||
          matchesAppKey;

        if (isValidToken) {
          isAuthorized = true;
          if (authTimeout) clearTimeout(authTimeout);
          promoteAuthorizedSocket();
          safeSend(JSON.stringify({ type: "auth_ack", ok: true }));

          // If this client is the Android Native Helper (Accessibility Service)
          if (isAndroidHelper) {
            freeFireGamingService.registerAndroidHelper(clientWs, {
              deviceName: parsedData.deviceName || "Android Phone",
              model: parsedData.model || "Mobile Handset",
            });
            safeSend(JSON.stringify({ type: "android_helper_registered", ok: true, timestamp: Date.now() }));
          }
          return;
        } else {
          console.warn("[Server] WebSocket auth failed: Invalid App Key Token");
          safeSend(JSON.stringify({ error: "ACCESS_LOCKED", message: "Invalid App Key Token." }));
          try { clientWs.close(4001, "UNAUTHORIZED_APP_KEY"); } catch {}
          return;
        }
      }

      if (parsedData.type === "register_android_helper") {
        const token = typeof parsedData.token === "string" ? parsedData.token.trim() : "";
        const activeKey = await appSecurityService.getAppKey().catch(() => null);
        const keyRequired = Boolean(activeKey) || appSecurityService.isAppKeyRequired();
        const canAuthorize =
          isAuthorized ||
          !keyRequired ||
          (token && (appSecurityService.verifySessionToken(token) || (activeKey && token === activeKey)));

        if (!canAuthorize) {
          console.warn("[Server] Blocked unauthenticated register_android_helper attempt");
          safeSend(JSON.stringify({ error: "ACCESS_LOCKED", message: "Valid App Key or session token required." }));
          try { clientWs.close(4001, "UNAUTHORIZED_APP_KEY"); } catch {}
          return;
        }

        if (!isAuthorized) {
          isAuthorized = true;
          if (authTimeout) clearTimeout(authTimeout);
          promoteAuthorizedSocket();
        }
        freeFireGamingService.registerAndroidHelper(clientWs, {
          deviceName: parsedData.deviceName || "Android Phone (Accessibility)",
          model: parsedData.model || "Android 11+ Handset",
        });
        safeSend(JSON.stringify({ type: "auth_ack", ok: true }));
        safeSend(JSON.stringify({ type: "android_helper_registered", ok: true, timestamp: Date.now() }));
        return;
      }

      // Ping / Pong keep-alive handler (works even during pre-auth / idle connection)
      if (parsedData.type === "ping") {
        safeSend(JSON.stringify({ type: "pong", timestamp: Date.now() }));
        return;
      }

      if (!isAuthorized) {
        console.warn("[Server] WebSocket command blocked: Session is not authorized");
        safeSend(JSON.stringify({ error: "ACCESS_LOCKED", message: "App Key authentication required." }));
        return;
      }

      if (parsedData.type === "init") {
        const voice = parsedData.voice || "Aoede";
        const thinkingLevel = parsedData.thinkingLevel || "high";
        const accurateMode = !!parsedData.accurateMode;
        const answerLength = parsedData.answerLength;
        const googleSearchMode = parsedData.googleSearchMode !== undefined ? !!parsedData.googleSearchMode : true;

        // If a Gemini Live session is already warm and active with matching config, acknowledge instantly!
        if (currentSession &&
            lastVoice === voice &&
            lastThinkingLevel === thinkingLevel &&
            lastAccurateMode === accurateMode &&
            lastAnswerLength === answerLength &&
            lastGoogleSearchMode === googleSearchMode) {
          console.log(`[Server] ⚡ Gemini Live session already active & pre-warmed (session=${sessionId}). Returning instant init_ack.`);
          safeSend(JSON.stringify({ type: "init_ack" }));
          return;
        }

        if (isInitializingSession) {
          console.log(`[Server] Session initialization already in progress (session=${sessionId}), ignoring duplicate init.`);
          return;
        }
        isInitializingSession = true;
        console.log(`[Server] init received (session=${sessionId}), (re)creating Gemini Live session...`);
        lastVoice = voice;
        lastThinkingLevel = thinkingLevel;
        lastAccurateMode = accurateMode;
        lastAnswerLength = answerLength;
        lastGoogleSearchMode = googleSearchMode;

        try {
          if (currentSession) {
            const oldSession = currentSession;
            currentSession = undefined;
            try { await oldSession.close(); } catch {}
          }
          const myToken = ++currentSessionToken;
          const newSession = await createSession(
            parsedData.voice,
            parsedData.thinkingLevel,
            !!parsedData.accurateMode,
            parsedData.answerLength,
            !!parsedData.googleSearchMode
          );

          if (myToken !== currentSessionToken) {
            console.warn("[Server] Discarding stale Gemini Live session from a superseded init request.");
            try { (newSession as any).close(); } catch {}
            isInitializingSession = false;
            return;
          }

          currentSession = newSession;
          activeLiveGeminiSessions.add(currentSession);
          hasEverConnected = true;
          isInitializingSession = false;
          isReconnecting = false;
          reconnectAttempts = 0;
          safeSend(JSON.stringify({ type: "init_ack" }));

          if (pendingImages.length > 0) {
            const queued = [...pendingImages];
            pendingImages = [];
            for (const imgMsg of queued) await processImageInput(imgMsg);
          }
          if (pendingTexts.length > 0) {
            const queuedTexts = [...pendingTexts];
            pendingTexts = [];
            for (const qText of queuedTexts) {
              currentSession.sendClientContent({
                turns: [{ role: "user", parts: [{ text: qText }] }],
                turnComplete: true,
              });
            }
          }
        } catch (err: any) {
          console.error("Failed to create Gemini Live session:", err);
          currentSession = undefined;
          isInitializingSession = false;
          safeSend(JSON.stringify({ error: "session_init_failed", message: err?.message || String(err) }));
        }
        return;
      }

      if (!currentSession) {
        if (parsedData.image) {
          pendingImages.push(parsedData);
          return;
        }
        if (parsedData.type === "chat_message" || (parsedData.text && !parsedData.type)) {
          if (parsedData.text) pendingTexts.push(parsedData.text);
          if (!isInitializingSession && hasEverConnected && !isReconnecting) {
            autoReconnect().catch((e) => console.error("[Server] Auto-reconnect catch in message router:", e));
          }
          return;
        }
        if (isInitializingSession) return;
        if (hasEverConnected && !isReconnecting) autoReconnect().catch((e) => console.error("[Server] Auto-reconnect catch in message router:", e));
        return;
      }

      try {
        if (parsedData.audio) {
          currentSession.sendRealtimeInput({
            audio: { data: parsedData.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (parsedData.type === "audio_stream_end") {
          console.log(`[Server] audio_stream_end received from client (session=${sessionId}) — flushing turn to Gemini.`);
          try {
            currentSession.sendRealtimeInput({ audioStreamEnd: true });
          } catch (e) {
            console.error("[Server] Failed to send audioStreamEnd:", e);
          }
        } else if (parsedData.type === "chat_message" || (parsedData.text && !parsedData.type)) {
          const userQuery = parsedData.text;
          console.log(`[Server] Forwarding voice text query to Gemini Live (session=${sessionId}): "${userQuery}"`);
          if (userQuery && typeof userQuery === "string" && userQuery.trim()) {
            const cleanQuery = userQuery.trim();
            saveMessage("user", cleanQuery).catch((e) => console.error("[Server] Failed to save user text query:", e));
            liveCircadianSessionService.recordLiveMessage("user", cleanQuery);
            import("./src/services/unifiedMemoryService")
              .then(({ unifiedMemoryService }) => {
                unifiedMemoryService.recordCrossChannelTurn("live_voice", "Boss", cleanQuery);
                unifiedMemoryService.observeAndExtractFacts("Boss DK", cleanQuery, "live_ui", true);
              })
              .catch(() => {});
            import("./src/services/aiAdvancedLearningService")
              .then(({ aiAdvancedLearningService }) =>
                aiAdvancedLearningService.observeAndLearnBossCorrection(cleanQuery, undefined, "live_voice")
              )
              .catch(() => {});

            // Boss Mandate: Check if Boss explicitly typed 'new session' / 'naya session'
            if (liveCircadianSessionService.isExplicitNewSessionCommand(userQuery)) {
              console.log(`[Server] ⌨️ Boss explicitly typed 'new session' command in live interface.`);
              liveCircadianSessionService.forceNewSession(ai).catch((e) => console.warn("[Server] Force new session error:", e));
              safeSend(JSON.stringify({ text: "Boss, naya live session start ho gaya hai! Pichli baatein memory me safely archive ho chuki hain. Kahiye, ab kya hukum hai? ⚡" }));
            }
          }
          currentSession.sendClientContent({
            turns: [
              {
                role: "user",
                parts: [{ text: userQuery }],
              },
            ],
            turnComplete: true,
          });
        } else if (parsedData.image) {
          await processImageInput(parsedData);
        }
      } catch (err) {
        console.error("Error processing client input:", err);
      }
    });

    clientWs.on("close", () => {
      console.log(`[Server] Client disconnected from live stream (circadian_session=${sessionId})`);
      connectedClients.delete(clientWs);
      freeFireGamingService.unregisterAndroidHelper(clientWs);
      if (authTimeout) clearTimeout(authTimeout);
      if (currentSession) {
        activeLiveGeminiSessions.delete(currentSession);
        try { currentSession.close(); } catch {}
        currentSession = undefined;
      }
      // NOTE: We do NOT finalize/wipe the circadian session on socket disconnect!
      // Today's conversation session stays active across disconnects & page reloads until 03:00 AM IST.
      // At 03:00 AM IST, liveCircadianSessionService automatically finalizes, summarizes, and archives
      // the previous day's session while keeping permanent memories in the Vault completely intact.
    });
  });

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] Friday Clean Architecture Server running on http://0.0.0.0:${PORT}`);

    // ── Boot Internet Clock Sync & 24/7 Automated Daemons ──
    accurateTimeService.startAutoSync();
    proactiveExecutiveService.startBackgroundExecutiveCronDaemon();
    humanCompanionService.start();

    // ── Initialize Dedicated Telegram Memory Vault Bot (#3) ─────────────────
    telegramMemoryBotService.init().catch((err) => {
      console.warn("[Server] Telegram Memory Bot init warning:", err?.message || err);
    });
  });
}

startServer().catch((err) => {
  console.error("[Server] Fatal initialization error:", err);
  process.exit(1);
});
