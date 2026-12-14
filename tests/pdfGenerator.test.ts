import { describe, it, expect } from "vitest";
import { generatePurePdfBuffer, pdfGeneratorService } from "../src/services/pdfGeneratorService";
import { semanticIntentEngine, BOSS_ECOSYSTEM_TOOL_DECLARATIONS } from "../src/services/semanticIntentEngine";
import { fridayFunctionDeclarations } from "../src/live/liveToolDeclarations";

describe("PDF Creation & WhatsApp/Telegram Delivery", () => {
  it("generates a valid multi-page PDF 1.4 binary with xref and EOF markers", () => {
    const longContent = Array.from({ length: 65 }, (_, i) => `Line ${i + 1}: Newton's laws explain inertia, acceleration (F = ma), and action-reaction pairs.`).join("\n");
    const buf = generatePurePdfBuffer("Physics Study Notes", longContent);
    const pdfStr = buf.toString("utf8");

    expect(pdfStr.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfStr).toContain("/Type /Catalog");
    expect(pdfStr).toMatch(/\/Count [2-9]\d*/); // multi-page PDF
    expect(pdfStr).toContain("xref");
    expect(pdfStr.trim().endsWith("%%EOF")).toBe(true);
  });

  it("creates a named PDF via pdfGeneratorService and dispatches on WhatsApp & Telegram", async () => {
    const sentDocs: Array<{ channel: string; target: string; fileName: string; size: number }> = [];

    const waRes = await semanticIntentEngine.executeTool(
      "create_and_send_pdf",
      {
        title: "Organic Chemistry Revision",
        topicOrContent: "Alkanes, Alkenes, Alkynes, and Resonance Stability summary.",
        useAiExpansion: false,
      },
      {
        channel: "whatsapp",
        senderName: "Boss DK",
        chatId: "919315570187@s.whatsapp.net",
        isOwner: true,
        sendDocumentFn: async (target, doc, fileName) => {
          sentDocs.push({ channel: "whatsapp", target, fileName, size: doc.length });
          return { success: true };
        },
      }
    );

    expect(waRes.success).toBe(true);
    expect(waRes.fileName).toBe("organic-chemistry-revision.pdf");
    expect(sentDocs[0].channel).toBe("whatsapp");
    expect(sentDocs[0].size).toBeGreaterThan(200);

    const tgRes = await semanticIntentEngine.executeTool(
      "create_and_send_pdf",
      {
        title: "Telegram Notes",
        topicOrContent: "Quick biology checklist for NEET.",
        useAiExpansion: false,
      },
      {
        channel: "telegram",
        senderName: "Boss DK",
        chatId: 123456,
        isOwner: true,
        sendDocumentFn: async (target, doc, fileName) => {
          sentDocs.push({ channel: "telegram", target, fileName, size: doc.length });
          return { success: true };
        },
      }
    );

    expect(tgRes.success).toBe(true);
    expect(tgRes.fileName).toBe("telegram-notes.pdf");
    expect(sentDocs[1].channel).toBe("telegram");

    // Verify tool declarations & non-owner restriction
    expect(BOSS_ECOSYSTEM_TOOL_DECLARATIONS.some((d) => d.name === "create_and_send_pdf")).toBe(true);
    expect(fridayFunctionDeclarations.some((d) => d.name === "create_and_send_pdf")).toBe(true);

    const denied = await semanticIntentEngine.executeTool(
      "create_and_send_pdf",
      { topicOrContent: "Test" },
      { channel: "whatsapp", senderName: "Guest", chatId: "91000@s.whatsapp.net", isOwner: false }
    );
    expect(denied.success).toBe(false);

    const directPdf = await pdfGeneratorService.createPdf({
      title: "Direct Test",
      topicOrContent: "Line 1\nLine 2",
      useAiExpansion: false,
      preferPurePdf: true,
    });
    expect(directPdf.engine).toBe("pure_pdf");
    expect(directPdf.buffer.toString("utf8").startsWith("%PDF-1.4")).toBe(true);
  });
});
