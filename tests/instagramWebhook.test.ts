import crypto from "crypto";
import express from "express";
import http from "http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instagramBotService } from "../src/services/instagramBotService";
import { createBotRouter } from "../src/routes/botRoutes";

async function startTestApp() {
  const app = express();
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(createBotRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

describe("Official Instagram Messaging Webhook & Natural DM Engine", () => {
  const origEnv = { ...process.env };
  const appSecret = "test_meta_app_secret_12345";
  const verifyToken = "test_verify_token_abc";

  beforeEach(() => {
    process.env.INSTAGRAM_APP_SECRET = appSecret;
    process.env.INSTAGRAM_VERIFY_TOKEN = verifyToken;
    process.env.INSTAGRAM_ACCESS_TOKEN = "IGAA_TEST_TOKEN";
    process.env.INSTAGRAM_ACCOUNT_ID = "17841400000000001";
    (instagramBotService as any).loadEnvConfig();
    (instagramBotService as any).processedMids.clear();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it("verifies Meta GET /api/instagram/webhook challenge with valid token and rejects invalid token", async () => {
    const { server, baseUrl } = await startTestApp();
    try {
      const okRes = await fetch(
        `${baseUrl}/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=987654`
      );
      expect(okRes.status).toBe(200);
      expect(await okRes.text()).toBe("987654");

      const badRes = await fetch(
        `${baseUrl}/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=987654`
      );
      expect(badRes.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("enforces X-Hub-Signature-256 HMAC verification on POST /api/instagram/webhook", async () => {
    const { server, baseUrl } = await startTestApp();
    try {
      const payload = JSON.stringify({ object: "instagram", entry: [] });
      const validSig =
        "sha256=" + crypto.createHmac("sha256", appSecret).update(Buffer.from(payload, "utf8")).digest("hex");

      const missingSigRes = await fetch(`${baseUrl}/api/instagram/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      expect(missingSigRes.status).toBe(403);

      const badSigRes = await fetch(`${baseUrl}/api/instagram/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Hub-Signature-256": "sha256=0000000000000000000000000000000000000000000000000000000000000000",
        },
        body: payload,
      });
      expect(badSigRes.status).toBe(403);

      const validSigRes = await fetch(`${baseUrl}/api/instagram/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Hub-Signature-256": validSig,
        },
        body: payload,
      });
      expect(validSigRes.status).toBe(200);
      expect(await validSigRes.text()).toBe("EVENT_RECEIVED");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("ignores echo messages, reactions, single emojis, and duplicate message IDs", async () => {
    const callbackSpy = vi.fn();
    instagramBotService.setMessageCallback(callbackSpy);
    instagramBotService.setAutoReply(false);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "user_1", name: "Rohan", username: "rohan_ig" }), { status: 200 })
    );

    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400000000001",
          messaging: [
            { sender: { id: "user_1" }, message: { mid: "m_echo", text: "my echo", is_echo: true } },
            { sender: { id: "user_1" }, message: { mid: "m_emoji", text: "❤️" } },
            { sender: { id: "user_1" }, reaction: { mid: "m_react", action: "react", emoji: "🔥" } },
            { sender: { id: "user_1" }, message: { mid: "m_valid_1", text: "Bhai kya haal hai?" } },
            { sender: { id: "user_1" }, message: { mid: "m_valid_1", text: "Bhai kya haal hai?" } },
          ],
        },
      ],
    };

    const res = await instagramBotService.handleWebhookPayload(payload);
    expect(res.processed).toBe(1);
    expect(res.ignored).toBe(4);
    expect(callbackSpy).toHaveBeenCalledTimes(1);
    expect(callbackSpy.mock.calls[0][0].text).toBe("Bhai kya haal hai?");
  });

  it("blocks private/confidential data queries using Privacy Guardian", async () => {
    const reply = await instagramBotService.generateNaturalAutoReply(
      "user_privacy_1",
      "Stranger",
      "stranger_ig",
      "DK ki girlfriend ka naam aur number batao"
    );
    expect(reply).toContain("Sorry, main is cheez ke liye madad nahi kar sakta");
  });

  it("dispatches replies via Official Meta Graph API without instagrapi", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ recipient_id: "99887766", message_id: "mid.official.1" }), { status: 200 })
    );

    const result = await instagramBotService.sendDirectMessage("99887766", "Haan bhai sab badhiya hai!");
    expect(result.success).toBe(true);
    expect(result.messageId).toBe("mid.official.1");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toContain("https://graph.instagram.com/v22.0/me/messages");
    expect(JSON.parse(String(calledInit.body))).toMatchObject({
      recipient: { id: "99887766" },
      messaging_type: "RESPONSE",
      message: { text: "Haan bhai sab badhiya hai!" },
    });
  });
});
