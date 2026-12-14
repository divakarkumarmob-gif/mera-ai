import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { googleAuthService } from "../src/services/googleAuthService";
import { GoogleSyncService, googleSyncService } from "../src/services/googleSyncService";
import { createApiRouter } from "../src/routes/apiRoutes";
import { fridayFunctionDeclarations } from "../src/live/liveToolDeclarations";
import { BOSS_ECOSYSTEM_TOOL_DECLARATIONS, semanticIntentEngine } from "../src/services/semanticIntentEngine";
import { whatsappBotService } from "../src/services/whatsappBotService";

describe("Unified Google Ecosystem Sync", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    delete process.env.GOOGLE_REFRESH_TOKEN;
  });

  afterEach(async () => {
    await googleAuthService.disconnect();
    process.env = { ...originalEnv };
  });

  it("signs and verifies OAuth CSRF state tokens and rejects tampered tokens", () => {
    const state = googleAuthService.createSignedState("/settings");
    const valid = googleAuthService.verifySignedState(state);
    expect(valid.valid).toBe(true);
    expect(valid.returnTo).toBe("/settings");

    const tampered = state.slice(0, -4) + "XXXX";
    expect(googleAuthService.verifySignedState(tampered).valid).toBe(false);
    expect(googleAuthService.verifySignedState("invalid-state").valid).toBe(false);
  });

  it("reports missing env vars cleanly when OAuth credentials are absent", () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    const res = googleAuthService.generateAuthUrl("http://localhost:3000/api/google/auth/callback");
    expect(res.ok).toBe(false);
    expect(res.missingEnvVars).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  });

  it("generates an OAuth URL with all ecosystem scopes when configured", () => {
    const res = googleAuthService.generateAuthUrl("http://localhost:3000/api/google/auth/callback");
    expect(res.ok).toBe(true);
    expect(res.authUrl).toContain("accounts.google.com");
    expect(res.authUrl).toContain("calendar");
    expect(res.authUrl).toContain("contacts");
    expect(res.authUrl).toContain("tasks");
    expect(res.authUrl).toContain("youtube.readonly");
    expect(res.authUrl).toContain("gmail.readonly");
  });

  it("stores and clears refresh tokens in memory without leaking raw secrets in status", async () => {
    await googleAuthService.saveRefreshToken("1//0g-secret-refresh-token", {
      email: "boss@example.com",
      name: "Boss DK",
    });

    const status = await googleAuthService.getStatus();
    expect(status.connected).toBe(true);
    expect(status.email).toBe("boss@example.com");
    expect(JSON.stringify(status)).not.toContain("1//0g-secret-refresh-token");

    await googleAuthService.disconnect();
    const afterDisconnect = await googleAuthService.getStatus();
    expect(afterDisconnect.connected).toBe(false);
  });

  it("extracts real UPI/Bank/Order debits from Gmail receipts while ignoring OTPs and refunds", () => {
    const upi = GoogleSyncService.extractExpenseFromEmail(
      "Alert: Rs. 249.00 debited from your HDFC Bank A/C",
      "HDFC Bank Alerts <alerts@hdfcbank.net>",
      "Rs. 249.00 debited via UPI to Zomato on 14-12-2026."
    );
    expect(upi).not.toBeNull();
    expect(upi?.amount).toBe(249);
    expect(upi?.categoryHint).toBe("Food & Dining");

    const order = GoogleSyncService.extractExpenseFromEmail(
      "Your Amazon.in order confirmed - Total ₹1,499",
      "Amazon <auto-confirm@amazon.in>",
      "Payment of ₹1,499 completed."
    );
    expect(order).not.toBeNull();
    expect(order?.amount).toBe(1499);
    expect(order?.categoryHint).toBe("Shopping & Groceries");

    const otp = GoogleSyncService.extractExpenseFromEmail(
      "OTP 482910 for Rs. 5000 transaction",
      "alerts@sbi.co.in",
      "Your One Time Password is 482910."
    );
    expect(otp).toBeNull();

    const refund = GoogleSyncService.extractExpenseFromEmail(
      "Refunded ₹350.00 to your account",
      "Swiggy <noreply@swiggy.in>",
      "Your order amount ₹350.00 has been refunded."
    );
    expect(refund).toBeNull();
  });

  it("saves, lists, and deletes Google Maps places cleanly", async () => {
    const saved = await googleSyncService.saveMapPlace("Coaching Center", "Allen Career Institute Kota", "Study");
    expect(saved.success).toBe(true);
    expect(saved.place.googleMapsUrl).toContain("google.com/maps");

    const list = await googleSyncService.getSavedMapPlaces();
    expect(list.some((p) => p.label === "Coaching Center")).toBe(true);

    const removed = await googleSyncService.deleteMapPlace("Coaching Center");
    expect(removed).toBe(true);
  });

  it("registers all Google sync REST endpoints and AI Live tool declarations", () => {
    const router = createApiRouter({
      getBaileysEnabled: () => true,
      setBaileysEnabled: () => {},
      getActiveConnectionsCount: () => 0,
    });

    const paths = new Set<string>();
    const walk = (stack: any[]) => {
      for (const layer of stack || []) {
        if (layer.route?.path) paths.add(layer.route.path);
        if (layer.handle?.stack) walk(layer.handle.stack);
      }
    };
    walk(router.stack);

    expect(paths.has("/api/google/status")).toBe(true);
    expect(paths.has("/api/google/auth/url")).toBe(true);
    expect(paths.has("/api/google/auth/callback")).toBe(true);
    expect(paths.has("/api/google/disconnect")).toBe(true);
    expect(paths.has("/api/google/sync")).toBe(true);
    expect(paths.has("/api/google/youtube/library")).toBe(true);
    expect(paths.has("/api/google/places")).toBe(true);

    const toolNames = new Set(fridayFunctionDeclarations.map((d) => d.name));
    expect(toolNames.has("get_google_sync_status")).toBe(true);
    expect(toolNames.has("sync_google_ecosystem")).toBe(true);
    expect(toolNames.has("cancel_meeting")).toBe(true);
    expect(toolNames.has("get_youtube_account_library")).toBe(true);
    expect(toolNames.has("sync_gmail_expenses_to_tracker")).toBe(true);
    expect(toolNames.has("save_google_map_place")).toBe(true);
    expect(toolNames.has("get_saved_map_places")).toBe(true);
  });

  it("exposes all Boss WhatsApp ecosystem & master control tools with strict owner guard", async () => {
    const bossDecls = semanticIntentEngine.getBossFunctionDeclarations();
    const names = bossDecls.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);

    for (const decl of BOSS_ECOSYSTEM_TOOL_DECLARATIONS) {
      expect(names).toContain(decl.name);
    }

    // Non-owner must be blocked from Boss-only actions
    const denied = await semanticIntentEngine.executeTool(
      "get_google_connect_link",
      {},
      { channel: "whatsapp", senderName: "Stranger", chatId: "910000000000@s.whatsapp.net", isOwner: false }
    );
    expect(denied.success).toBe(false);
    expect(denied.message).toContain("Unauthorized");

    const deniedControl = await semanticIntentEngine.executeTool(
      "control_app_services",
      { action: "baileys_off" },
      { channel: "whatsapp", senderName: "Stranger", chatId: "910000000000@s.whatsapp.net", isOwner: false }
    );
    expect(deniedControl.success).toBe(false);

    // Owner can generate Google OAuth link, inspect system health, and save/delete map places
    const bossCtx = {
      channel: "whatsapp" as const,
      senderName: "Boss DK",
      chatId: "919315570187@s.whatsapp.net",
      isOwner: true,
    };
    const linkRes = await semanticIntentEngine.executeTool("get_google_connect_link", {}, bossCtx);
    expect(linkRes.success).toBe(true);
    expect(linkRes.authUrl).toContain("accounts.google.com");

    const healthRes = await semanticIntentEngine.executeTool("get_system_health_status", {}, bossCtx);
    expect(healthRes.success).toBe(true);
    expect(healthRes.message).toContain("FRIDAY MASTER CONTROL");

    const dir = whatsappBotService.getMasterAllCommandsCard();
    expect(dir).toContain("/gconnect");
    expect(dir).toContain("/gsync");
    expect(dir).toContain("/gmail");
    expect(dir).toContain("/expenses");
    expect(dir).toContain("/status");
  });
});
