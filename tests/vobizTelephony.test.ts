import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import { createTelephonyRouter } from "../src/routes/telephonyRoutes";
import { escapeXml, normalizeIndianE164, isSafeRemoteAudioUrl, vobizService } from "../src/services/vobizService";
import { voiceBridgeService } from "../src/services/voiceBridgeService";
import { contactsService } from "../src/services/contactsService";
import { memoryEngine } from "../src/services/memoryEngine";

describe("Vobiz AI Call Assistant & Telephony Integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});
  });

  it("normalizes Indian phone numbers to E.164 format", () => {
    expect(normalizeIndianE164("9876543210")).toBe("+919876543210");
    expect(normalizeIndianE164("09876543210")).toBe("+919876543210");
    expect(normalizeIndianE164("+91 98765-43210")).toBe("+919876543210");
    expect(normalizeIndianE164("919876543210")).toBe("+919876543210");
  });

  it("escapes XML special characters to prevent VobizXML injection", () => {
    expect(escapeXml(`Hello & <script>"test"</script> 'ok'`)).toBe(
      "Hello &amp; &lt;script&gt;&quot;test&quot;&lt;/script&gt; &apos;ok&apos;"
    );
  });

  it("blocks localhost and private network URLs in remote audio fetch guard (SSRF protection)", () => {
    expect(isSafeRemoteAudioUrl("https://media.vobiz.ai/rec/123.wav")).toBe(true);
    expect(isSafeRemoteAudioUrl("http://127.0.0.1:8080/secret")).toBe(false);
    expect(isSafeRemoteAudioUrl("http://localhost:3000/internal")).toBe(false);
    expect(isSafeRemoteAudioUrl("http://192.168.1.10/audio.wav")).toBe(false);
    expect(isSafeRemoteAudioUrl("file:///etc/passwd")).toBe(false);
  });

  it("generates conditional call forwarding MMI codes for Indian carriers", () => {
    const codes = vobizService.getCallForwardingCodes("08047123456");
    expect(codes.targetNumber).toBe("+918047123456");
    expect(codes.whenUnanswered).toBe("**61*+918047123456#");
    expect(codes.whenUnreachable).toBe("**62*+918047123456#");
    expect(codes.whenBusy).toBe("**67*+918047123456#");
    expect(codes.deactivateAll).toBe("##002#");
  });

  it("masks authToken in public config while preserving saved token on masked update", () => {
    vobizService.saveConfig({
      authId: "MA_TEST_ID",
      authToken: "super_secret_token_123",
      virtualNumber: "+918047123456",
    });

    const pub = vobizService.getPublicConfig();
    expect(pub.authId).toBe("MA_TEST_ID");
    expect(pub.hasAuthToken).toBe(true);
    expect(pub.authToken).toBe("••••••••");
    expect(pub.authToken).not.toContain("super_secret_token_123");

    // Saving config with masked placeholder must not overwrite real token
    vobizService.saveConfig({ authToken: "••••••••", bossName: "Divakar" });
    expect(vobizService.getConfig().authToken).toBe("super_secret_token_123");
  });

  it("registers all Vobiz telephony routes and removes Exotel routes", () => {
    const router = createTelephonyRouter();
    const paths = new Set<string>();
    for (const layer of (router as any).stack || []) {
      if (layer.route?.path) {
        if (Array.isArray(layer.route.path)) {
          layer.route.path.forEach((p: string) => paths.add(p));
        } else {
          paths.add(layer.route.path);
        }
      }
    }

    expect(paths.has("/api/vobiz/incoming-call")).toBe(true);
    expect(paths.has("/api/vobiz/answer")).toBe(true);
    expect(paths.has("/api/vobiz/process-speech")).toBe(true);
    expect(paths.has("/api/vobiz/call-status")).toBe(true);
    expect(paths.has("/api/vobiz/audio/:audioId")).toBe(true);
    expect(paths.has("/api/vobiz/config")).toBe(true);
    expect(paths.has("/api/vobiz/make-call")).toBe(true);
    expect(paths.has("/api/vobiz/call-logs")).toBe(true);
    expect(paths.has("/api/vobiz/call-logs/clear")).toBe(true);

    expect(paths.has("/api/exotel/incoming-call")).toBe(false);
    expect(paths.has("/api/exotel/make-call")).toBe(false);
  });

  it("handles inbound forwarded call, resolves saved contact name, and returns valid VobizXML with Gather", async () => {
    vi.spyOn(contactsService, "getAllContacts").mockResolvedValue([
      {
        id: "c1",
        name: "Rahul",
        phone: "919111222333",
        dateAdded: "2026-01-01",
        timestamp: 1,
      },
    ]);
    vi.spyOn(voiceBridgeService, "generateSpeech").mockResolvedValue({
      buffer: Buffer.from("fake-mp3"),
      mimeType: "audio/mpeg",
    });

    const { xml, session } = await vobizService.handleIncomingCall({
      callUuid: "uuid_test_1",
      from: "+919111222333",
      to: "+918047123456",
      forwardedFrom: "+919999888777",
      baseUrl: "https://example.onrender.com",
    });

    expect(session.callerName).toBe("Rahul");
    expect(session.isBossCaller).toBe(false);
    expect(session.turns[0].text).toContain("Rahul");
    expect(xml).toContain("<Response>");
    expect(xml).toContain("<Play>https://example.onrender.com/api/vobiz/audio/");
    expect(xml).toContain('<Gather action="https://example.onrender.com/api/vobiz/process-speech?callUuid=uuid_test_1"');
    expect(xml).toContain('inputType="dtmf speech"');
  });

  it("does not query personalVault memories for external callers and handles Gather speech turns", async () => {
    const memorySpy = vi.spyOn(memoryEngine, "getMemories");
    vi.spyOn(voiceBridgeService, "generateSpeech").mockRejectedValue(new Error("TTS skip"));

    const { xml, fridayReply, session } = await vobizService.handleSpeechInput({
      callUuid: "uuid_test_1",
      speech: "Unko bolna sham 5 baje call kar lein",
      baseUrl: "https://example.onrender.com",
    });

    expect(memorySpy).not.toHaveBeenCalled();
    expect(fridayReply.length).toBeGreaterThan(0);
    expect(session.turns.some((t) => t.speaker === "caller" && t.text.includes("5 baje"))).toBe(true);
    expect(xml).toContain("<Speak voice=\"WOMAN\" language=\"hi-IN\">");
    expect(xml).toContain("<Gather ");
  });

  it("uses customMessage when initiating an outbound call and plays it on answer", async () => {
    vobizService.saveConfig({
      authId: "MA_TEST_ID",
      authToken: "secret_tok",
      virtualNumber: "+918047123456",
    });

    let capturedAnswerUrl = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: any, init: any) => {
        const body = JSON.parse(init.body);
        capturedAnswerUrl = body.answer_url;
        return new Response(JSON.stringify({ request_uuid: "req_123", message: "call fired" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }) as any
    );

    const outRes = await vobizService.makeOutboundCall({
      to: "9876500001",
      customMessage: "Kal subah 10 baje office meeting hai.",
      baseUrl: "https://example.onrender.com",
    });

    expect(outRes.success).toBe(true);
    expect(capturedAnswerUrl).toContain("sessionRef=");

    const urlObj = new URL(capturedAnswerUrl);
    const sessionRef = urlObj.searchParams.get("sessionRef") || undefined;

    vi.spyOn(voiceBridgeService, "generateSpeech").mockRejectedValue(new Error("skip"));
    const { xml, session } = await vobizService.handleIncomingCall({
      callUuid: "uuid_out_1",
      from: "+918047123456",
      to: "+919876500001",
      direction: "outbound",
      sessionRef,
      baseUrl: "https://example.onrender.com",
    });

    expect(session.direction).toBe("outbound");
    expect(session.turns[0].text).toBe("Kal subah 10 baje office meeting hai.");
    expect(xml).toContain("Kal subah 10 baje office meeting hai.");
  });
});
