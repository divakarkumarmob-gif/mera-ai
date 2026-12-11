import { describe, it, expect, vi, beforeEach } from "vitest";

const tgState = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; body: any }>,
  nextMessageId: 500,
  failMarkdownOnEditOnce: false,
}));

vi.mock("../src/services/instagramBotService", () => ({
  instagramBotService: { init: async () => {} },
}));

vi.mock("../src/services/firebaseAdmin", () => {
  const makeQuery = () => {
    const q: any = {
      orderBy: () => q,
      limit: () => q,
      where: () => q,
      get: async () => ({ empty: true, docs: [], forEach: () => {} }),
      doc: () => ({
        collection: () => makeQuery(),
        get: async () => ({ exists: false, data: () => undefined }),
        set: async () => {},
      }),
    };
    return q;
  };
  return {
    db: { collection: () => makeQuery() },
    isFirebaseConfigured: false,
    firebaseInitError: null,
  };
});

describe("Telegram Progressive Live Status & editMessageText Streaming", () => {
  beforeEach(() => {
    tgState.calls = [];
    tgState.nextMessageId = 500;
    tgState.failMarkdownOnEditOnce = false;
  });

  it("sends fast replies directly without creating a placeholder bubble", async () => {
    const { telegramBotService } = await import("../src/services/telegramBotService");
    (telegramBotService as any).token = "test_token";
    (telegramBotService as any).callApi = async (method: string, body: any) => {
      tgState.calls.push({ method, body });
      if (method === "sendMessage") return { message_id: ++tgState.nextMessageId };
      return true;
    };

    const reply = await telegramBotService.replyWithProgressiveStream(
      999,
      async () => "Haan Boss, sab theek hai!",
      { placeholderDelayMs: 300 }
    );

    expect(reply).toBe("Haan Boss, sab theek hai!");
    const sendCalls = tgState.calls.filter((c) => c.method === "sendMessage");
    const editCalls = tgState.calls.filter((c) => c.method === "editMessageText");
    expect(sendCalls.length).toBe(1);
    expect(sendCalls[0].body.text).toBe("Haan Boss, sab theek hai!");
    expect(editCalls.length).toBe(0);
  });

  it("shows live multi-tool progress and replaces placeholder in-place via editMessageText", async () => {
    const { telegramBotService } = await import("../src/services/telegramBotService");
    (telegramBotService as any).token = "test_token";
    (telegramBotService as any).callApi = async (method: string, body: any) => {
      tgState.calls.push({ method, body });
      if (method === "sendMessage") return { message_id: ++tgState.nextMessageId };
      return true;
    };

    const reply = await telegramBotService.replyWithProgressiveStream(
      999,
      async (onProgress) => {
        onProgress(["get_weather", "get_upcoming_meetings"]);
        await new Promise((r) => setTimeout(r, 40));
        return "Patna me 14°C thandi hai aur shaam 6 baje meeting hai Boss!";
      },
      { placeholderDelayMs: 20, minEditGapMs: 10 }
    );

    expect(reply).toContain("Patna me 14°C");
    const sendCalls = tgState.calls.filter((c) => c.method === "sendMessage");
    const editCalls = tgState.calls.filter((c) => c.method === "editMessageText");
    expect(sendCalls.length).toBe(1);
    expect(sendCalls[0].body.text).toContain("Ek saath 2 kaam kar rahi hoon");
    expect(editCalls.length).toBe(1);
    expect(editCalls[0].body.message_id).toBe(501);
    expect(editCalls[0].body.text).toContain("Patna me 14°C");
  });

  it("falls back to plain text on editMessageText Markdown failure and handles very long replies via sendMessage chunks", async () => {
    const { telegramBotService } = await import("../src/services/telegramBotService");
    (telegramBotService as any).token = "test_token";
    (telegramBotService as any).callApi = async (method: string, body: any) => {
      tgState.calls.push({ method, body });
      if (method === "editMessageText" && tgState.failMarkdownOnEditOnce && body.parse_mode === "Markdown") {
        tgState.failMarkdownOnEditOnce = false;
        throw new Error("Bad Request: can't parse entities");
      }
      if (method === "sendMessage") return { message_id: ++tgState.nextMessageId };
      return true;
    };

    tgState.failMarkdownOnEditOnce = true;
    const editRes = await telegramBotService.editMessageText(999, 77, "Unclosed *markdown_link [test](https://example.com)");
    expect(editRes.success).toBe(true);
    expect(tgState.calls.some((c) => c.method === "editMessageText" && !c.body.parse_mode)).toBe(true);

    tgState.calls = [];
    const hugeReply = "Word ".repeat(950); // > 4000 chars
    await telegramBotService.replyWithProgressiveStream(
      999,
      async (onProgress) => {
        onProgress(["search_memory"]);
        await new Promise((r) => setTimeout(r, 30));
        return hugeReply;
      },
      { placeholderDelayMs: 10 }
    );

    expect(tgState.calls.some((c) => c.method === "deleteMessage" && c.body.message_id === 501)).toBe(true);
    const sendCalls = tgState.calls.filter((c) => c.method === "sendMessage");
    expect(sendCalls.length).toBeGreaterThanOrEqual(2);
  });
});
