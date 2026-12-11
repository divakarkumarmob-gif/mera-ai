import { describe, it, expect } from "vitest";
import { buildGeminiChatHistory } from "../src/utils/geminiHistoryHelper";

describe("buildGeminiChatHistory (WhatsApp & Telegram Multi-Turn Context)", () => {
  it("strips duplicate trailing current user turn and preserves alternating user/model history", () => {
    const { history, trailingUserText } = buildGeminiChatHistory(
      [
        { isBot: false, text: "Kal Patna jana hai", timestamp: 1000 },
        { isBot: true, text: "Badhiya Boss, kitne baje ki train hai?", timestamp: 2000 },
        { isBot: false, text: "5 bje wali", timestamp: 3000 },
        { isBot: true, text: "Note kar liya, 5 PM ki train.", timestamp: 4000 },
        // Current incoming message already saved in live store before AI call:
        { isBot: false, text: "uska PNR status kaise check hoga?", timestamp: 5000 },
      ],
      "uska PNR status kaise check hoga?"
    );

    expect(trailingUserText).toBe("");
    expect(history).toEqual([
      { role: "user", parts: [{ text: "Kal Patna jana hai" }] },
      { role: "model", parts: [{ text: "Badhiya Boss, kitne baje ki train hai?" }] },
      { role: "user", parts: [{ text: "5 bje wali" }] },
      { role: "model", parts: [{ text: "Note kar liya, 5 PM ki train." }] },
    ]);
  });

  it("merges consecutive same-role turns, drops leading model turns, and captures trailing unreplied user text", () => {
    const { history, trailingUserText } = buildGeminiChatHistory(
      [
        { isBot: true, text: "Old greeting" },
        { isBot: false, text: "First msg" },
        { isBot: false, text: "Second msg" },
        { isBot: true, text: "Bot reply 1" },
        { isBot: true, text: "Bot reply 2" },
        { isBot: false, text: "Unreplied follow-up" },
        { isBot: false, text: "Current question" },
      ],
      "Current question"
    );

    expect(history).toEqual([
      { role: "user", parts: [{ text: "First msg\nSecond msg" }] },
      { role: "model", parts: [{ text: "Bot reply 1\nBot reply 2" }] },
    ]);
    expect(trailingUserText).toBe("Unreplied follow-up");
  });

  it("bounds history to maxTurns while keeping valid user-start and model-end pairs", () => {
    const turns = [];
    for (let i = 1; i <= 10; i++) {
      turns.push({ isBot: false, text: `User ${i}` });
      turns.push({ isBot: true, text: `Model ${i}` });
    }

    const { history, olderContextSummary } = buildGeminiChatHistory(turns, "User 11", 6);
    expect(history.length).toBe(6);
    expect(history[0].role).toBe("user");
    expect(history[0].parts[0].text).toBe("User 8");
    expect(history[history.length - 1].role).toBe("model");
    expect(history[history.length - 1].parts[0].text).toBe("Model 10");
    expect(olderContextSummary).toContain("User 1");
    expect(olderContextSummary).toContain("Model 7");
    expect(olderContextSummary).not.toContain("User 8");
  });
});
