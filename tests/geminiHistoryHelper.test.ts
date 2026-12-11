import { describe, it, expect } from "vitest";
import {
  buildGeminiChatHistory,
  executeParallelGeminiFunctionCalls,
  summarizeParallelToolResults,
} from "../src/utils/geminiHistoryHelper";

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

  it("executes multiple tool calls concurrently, isolates errors, and normalizes primitive responses", async () => {
    const startOrder: string[] = [];
    const executed = await executeParallelGeminiFunctionCalls(
      [
        { name: "get_weather", args: { city: "Patna" } },
        { name: "set_reminder", args: { title: "Tea", timeString: "6 PM" } },
        { name: "failing_tool", args: {} },
        { name: "primitive_tool", args: {} },
      ],
      async (call) => {
        startOrder.push(call.name);
        if (call.name === "failing_tool") {
          throw new Error("Simulated timeout");
        }
        if (call.name === "primitive_tool") {
          return "OK_STRING";
        }
        await new Promise((r) => setTimeout(r, call.name === "get_weather" ? 25 : 5));
        return { success: true, message: `${call.name} completed` };
      }
    );

    expect(startOrder).toEqual(["get_weather", "set_reminder", "failing_tool", "primitive_tool"]);
    expect(executed.parts.length).toBe(4);
    expect(executed.parts[0].functionResponse.name).toBe("get_weather");
    expect(executed.parts[1].functionResponse.name).toBe("set_reminder");
    expect(executed.parts[2].functionResponse.response).toEqual({
      success: false,
      error: "Simulated timeout",
    });
    expect(executed.parts[3].functionResponse.response).toEqual({ result: "OK_STRING" });

    const summary = summarizeParallelToolResults(executed.results);
    expect(summary).toContain("get_weather completed");
    expect(summary).toContain("set_reminder completed");
  });
});
