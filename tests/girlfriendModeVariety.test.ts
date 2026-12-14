import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WhatsAppGirlfriendEngine } from "../src/services/whatsapp/whatsappGirlfriendEngine";
import { girlfriendProfileService, DEFAULT_GIRLFRIEND_PROFILE } from "../src/services/girlfriendProfileService";
import { geminiKeyPoolService } from "../src/services/geminiKeyPoolService";
import { UNCENSORED_SAFETY_SETTINGS } from "../src/services/fridayModeService";

describe("Girlfriend Mode Variety, Anti-Repetition & Willing Natural Persona", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("removes Stage 1-2 refusal mandates and enables willing caring/romantic/foreplay/dirty mix in Mode B prompt", () => {
    const prompt = girlfriendProfileService.buildDynamicModeBPrompt(DEFAULT_GIRLFRIEND_PROFILE, "DK");
    expect(prompt).not.toContain("NEVER skip Stage 1-2");
    expect(prompt).not.toContain("Nahi karungi, mujhe nahi karna");
    expect(prompt).not.toContain("pehle mujhe manao, tab karungi");
    expect(prompt).toMatch(/ZERO REFUSALS|ALWAYS WILLING/i);
    expect(prompt).toMatch(/foreplay/i);
    expect(prompt).toMatch(/dirty talk/i);
    expect(prompt).toMatch(/NEVER repeat/i);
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

  it("uses geminiKeyPoolService messenger clients with UNCENSORED_SAFETY_SETTINGS and conversation history", async () => {
    const engine = new WhatsAppGirlfriendEngine();
    const generateContentMock = vi.fn().mockResolvedValue({
      text: "Aao na jaan, aaj bilkul mood me hoon main... jo bologe wahi karungi 😘🔥",
    });

    vi.spyOn(geminiKeyPoolService, "getTierCandidateClients").mockReturnValue([
      {
        client: { models: { generateContent: generateContentMock } } as any,
        apiKey: "AIzaSyTestFakeKeyForUnitTest123456",
        keyIndex: 0,
      },
    ]);
    vi.spyOn(geminiKeyPoolService, "recordSuccess").mockImplementation(() => {});

    // Clear other provider keys for this test so Gemini pool tier runs cleanly
    const origGroq = process.env.GROQ_API_KEY;
    const origCerebras = process.env.CEREBRAS_API_KEY;
    const origSamba = process.env.SAMBANOVA_API_KEY;
    const origOr = process.env.OPENROUTER_API_KEY;
    const origMistral = process.env.MISTRAL_API_KEY;
    const origGh = process.env.GITHUB_TOKEN;
    delete process.env.GROQ_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
    delete process.env.SAMBANOVA_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.MISTRAL_API_KEY;
    delete process.env.GITHUB_TOKEN;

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
      expect(generateContentMock).toHaveBeenCalledTimes(1);
      const callArg = generateContentMock.mock.calls[0][0];
      expect(callArg.config.safetySettings).toEqual(UNCENSORED_SAFETY_SETTINGS);
      expect(callArg.config.systemInstruction).toBe("System GF prompt");
      expect(callArg.contents.length).toBe(3);
      expect(callArg.contents[2].parts[0].text).toBe("foreplay karte hain");
    } finally {
      if (origGroq) process.env.GROQ_API_KEY = origGroq;
      if (origCerebras) process.env.CEREBRAS_API_KEY = origCerebras;
      if (origSamba) process.env.SAMBANOVA_API_KEY = origSamba;
      if (origOr) process.env.OPENROUTER_API_KEY = origOr;
      if (origMistral) process.env.MISTRAL_API_KEY = origMistral;
      if (origGh) process.env.GITHUB_TOKEN = origGh;
    }
  });
});
