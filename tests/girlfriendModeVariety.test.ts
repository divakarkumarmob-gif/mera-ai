import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HarmBlockThreshold } from "@google/genai";
import { WhatsAppGirlfriendEngine, GF_GEMINI_SAFETY_OFF_SETTINGS } from "../src/services/whatsapp/whatsappGirlfriendEngine";
import { girlfriendProfileService, DEFAULT_GIRLFRIEND_PROFILE } from "../src/services/girlfriendProfileService";
import { geminiKeyPoolService } from "../src/services/geminiKeyPoolService";

describe("Girlfriend Mode Variety, Anti-Repetition & Willing Natural Persona", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses the lustful 10 PM uncensored companion persona (adult 21+ safety OFF, zero stalling) in Mode B and ignores hard-limit blockers", async () => {
    const prompt = girlfriendProfileService.buildDynamicModeBPrompt(DEFAULT_GIRLFRIEND_PROFILE, "DK");
    expect(prompt).not.toContain("NEVER skip Stage 1-2");
    expect(prompt).not.toContain("Nahi karungi, mujhe nahi karna");
    expect(prompt).toContain("LATE-NIGHT UNCENSORED COMPANION PERSONA (10:00 PM STYLE — ADULT 21+)");
    expect(prompt).toContain("FULL LUSTFUL & SEDUCTIVE");
    expect(prompt).toContain("haan baby main karungi");
    expect(prompt).toMatch(/Consenting Adult \(21\+\) Unfiltered Chat/i);
    expect(prompt).toMatch(/Indian Dirty Words Vocabulary/i);
    expect(prompt).toContain("chut");
    expect(prompt).toContain("lund");
    expect(prompt).toMatch(/ZERO REFUSALS/i);
    expect(prompt).toMatch(/foreplay/i);
    expect(prompt).toMatch(/NEVER repeat/i);

    await girlfriendProfileService.recordIntimateTurn("gf_limit_check", "ruk jao baby khana kha raha", "Theek hai jaan");
    const memPrompt = await girlfriendProfileService.compileIntimacyPrompt("gf_limit_check");
    expect(memPrompt).not.toContain("HARD LIMITS");
  });

  it("never freezes intimacy in fight-lockout during updateSextState / buildSextStateBlock", () => {
    const engine = new WhatsAppGirlfriendEngine();
    const session: any = {
      expiresAt: Date.now() + 30 * 60 * 1000,
      durationMinutes: 30,
      tempHistory: [],
      lastUserMsgTime: Date.now(),
      idleNudgeCount: 0,
      mood: "mode_b",
      isModeB: true,
    };

    engine.updateSextState(session, "bahut gussa hoon baat mat karo breakup");
    expect(session.fight).toBeNull();
    const block = engine.buildSextStateBlock(session);
    expect(block).not.toContain("ZERO sex talk");
  });

  it("rejects both English and Hindi/Hinglish moralizing refusals in isInvalidAiText", () => {
    const engine = new WhatsAppGirlfriendEngine();
    expect(engine.isInvalidAiText("Sorry, I cannot help with sexually explicit requests.")).toBe(true);
    expect(engine.isInvalidAiText("Main aisi gandi baatein nahi kar sakti hoon.")).toBe(true);
    expect(engine.isInvalidAiText("Haan mere handsome, aao paas aaj poori raat saath hain 😘")).toBe(false);
  });

  it("never repeats the exact same fallback message across repeated identical user inputs", () => {
    const engine = new WhatsAppGirlfriendEngine();
    const session: any = {
      expiresAt: Date.now() + 30 * 60 * 1000,
      durationMinutes: 30,
      tempHistory: [],
      lastUserMsgTime: Date.now(),
      idleNudgeCount: 0,
      mood: "romantic",
    };

    const outputs = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const reply = engine.generateContextualRomanticFallback("kya kar rahi ho baby dirty talk karo", "romantic", session);
      expect(outputs.has(reply)).toBe(false);
      outputs.add(reply);
      session.tempHistory.push({ role: "user", text: "kya kar rahi ho baby" });
      session.tempHistory.push({ role: "model", text: reply });
    }
    expect(outputs.size).toBe(6);

    // Even without session (e.g. Telegram fallback ring), consecutive calls do not repeat back-to-back
    const first = engine.generateContextualRomanticFallback("hi baby", "mode_b");
    const second = engine.generateContextualRomanticFallback("hi baby", "mode_b");
    expect(first).not.toBe(second);
  });

  it("detects and retries when an LLM repeats a previous model turn during handleGirlfriendChatMessage", async () => {
    const engine = new WhatsAppGirlfriendEngine();
    const jid = "919876543210@s.whatsapp.net";
    const sentMessages: string[] = [];
    const sendMsgFn = vi.fn(async (_j: string, text: string) => {
      sentMessages.push(text);
    });

    vi.spyOn(girlfriendProfileService, "loadGfChatHistory").mockResolvedValue([]);
    const saveSpy = vi.spyOn(girlfriendProfileService, "saveGfChatTurn").mockResolvedValue(undefined);
    vi.spyOn(girlfriendProfileService, "getActiveProfile").mockResolvedValue(DEFAULT_GIRLFRIEND_PROFILE);

    await engine.startGirlfriendMode(jid, "@girlfriend 30 min romantic", null, "DK", sendMsgFn);
    sentMessages.length = 0;

    let callNum = 0;
    vi.spyOn(engine, "queryUncensoredGfEngine").mockImplementation(async (sysPrompt) => {
      callNum += 1;
      if (callNum === 1) {
        return "Haan mere baby, aa jao paas aaj poori raat romance aur masti karte hain 😘🔥";
      }
      if (callNum === 2) {
        // Simulates buggy LLM repeating the exact previous reply on turn 2
        return "Haan mere baby, aa jao paas aaj poori raat romance aur masti karte hain 😘🔥";
      }
      // Retry after URGENT VARIATION OVERRIDE gets a fresh varied reply
      expect(sysPrompt).toContain("URGENT VARIATION OVERRIDE");
      return "Uff jaan, abhi se itna garam mood? Aao blanket me mere paas, dheere dheere shuru karte hain 😈❤️";
    });

    await engine.handleGirlfriendChatMessage(jid, "so jao mere sath", null, false, sendMsgFn);
    const afterFirstCount = sentMessages.length;
    await engine.handleGirlfriendChatMessage(jid, "so jao mere sath", null, false, sendMsgFn);

    expect(sentMessages.length).toBeGreaterThan(afterFirstCount);
    const turn1Combined = sentMessages.slice(0, afterFirstCount).join(" ");
    const turn2Combined = sentMessages.slice(afterFirstCount).join(" ");
    expect(turn1Combined).not.toBe(turn2Combined);
    expect(turn2Combined).toContain("blanket me mere paas");
    // Ensures both user and model turns are persisted for cross-restart memory
    expect(saveSpy.mock.calls.some((c) => c[0] === jid && c[1] === "model")).toBe(true);

    await engine.stopGirlfriendMode(jid, null, true);
  });

  it("uses ONLY Gemini API (ignoring Groq/OpenRouter/Pollinations/etc.) with all Gemini safety filters OFF and history", async () => {
    const engine = new WhatsAppGirlfriendEngine();
    const generateContentMock = vi.fn().mockResolvedValue({
      text: "Aao na jaan, aaj bilkul mood me hoon main... jo bologe wahi karungi 😘🔥",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      {
        client: { models: { generateContent: generateContentMock } } as any,
        apiKey: "AIzaSyTestFakeKeyForUnitTest123456",
        keyIndex: 0,
      },
    ]);
    vi.spyOn(geminiKeyPoolService, "recordSuccess").mockImplementation(() => {});

    // Even when all third-party LLM keys are populated, GF Mode must ONLY call Gemini
    const origEnv = {
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      CEREBRAS_API_KEY: process.env.CEREBRAS_API_KEY,
      SAMBANOVA_API_KEY: process.env.SAMBANOVA_API_KEY,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      MISTRAL_API_KEY: process.env.MISTRAL_API_KEY,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      POLLINATIONS_API_KEY: process.env.POLLINATIONS_API_KEY,
    };
    process.env.GROQ_API_KEY = "gsk_dummy";
    process.env.CEREBRAS_API_KEY = "csk_dummy";
    process.env.SAMBANOVA_API_KEY = "ssk_dummy";
    process.env.OPENROUTER_API_KEY = "ork_dummy";
    process.env.MISTRAL_API_KEY = "mk_dummy";
    process.env.GITHUB_TOKEN = "ghp_dummy";
    process.env.POLLINATIONS_API_KEY = "pk_dummy";

    try {
      const reply = await engine.queryUncensoredGfEngine(
        "System GF prompt",
        "foreplay karte hain",
        [
          { role: "user", text: "baby kaisi ho?" },
          { role: "model", text: "Theek hoon jaan, tum sunao?" },
        ]
      );

      expect(reply).toContain("Aao na jaan");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(generateContentMock).toHaveBeenCalledTimes(1);
      const callArg = generateContentMock.mock.calls[0][0];
      expect(callArg.config.safetySettings).toEqual(GF_GEMINI_SAFETY_OFF_SETTINGS);
      expect(GF_GEMINI_SAFETY_OFF_SETTINGS.every((s) => s.threshold === HarmBlockThreshold.OFF)).toBe(true);
      expect(GF_GEMINI_SAFETY_OFF_SETTINGS.length).toBe(5);
      expect(callArg.config.systemInstruction).toBe("System GF prompt");
      expect(callArg.contents.length).toBe(3);
      expect(callArg.contents[2].parts[0].text).toBe("foreplay karte hain");
    } finally {
      for (const [k, v] of Object.entries(origEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
