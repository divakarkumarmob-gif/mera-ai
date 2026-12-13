import zlib from "node:zlib";
import { describe, it, expect } from "vitest";
import { visionMemoryService } from "../src/services/visionMemoryService";
import { documentCopilotService } from "../src/services/documentCopilotService";

describe("Universal PDF Analysis Capabilities", () => {
  it("recognizes Hinglish PDF & document follow-up questions without falsely blocking 'batao'", () => {
    expect(visionMemoryService.isMediaQuestionIntent("is pdf me physics syllabus batao")).toBe(true);
    expect(visionMemoryService.isMediaQuestionIntent("is file me total kitna hai?")).toBe(true);
    expect(visionMemoryService.isMediaQuestionIntent("pdf me kya likha hai")).toBe(true);
    expect(visionMemoryService.isMediaQuestionIntent("isme dates batao")).toBe(true);
    expect(visionMemoryService.isMediaQuestionIntent("group history last 10 messages")).toBe(false);
  });

  it("extracts readable text from compressed PDF streams including UTF-16BE-spaced Allen PDFs", () => {
    const streamContent = "( P h y s i c s   S y l l a b u s :   O p t i c s   a n d   W a v e s )Tj"
      .split("")
      .join("\x00");
    const compressed = zlib.deflateSync(Buffer.from(streamContent, "latin1"));
    const mockPdf = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n", "latin1"),
      compressed,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);

    const extracted = visionMemoryService.extractBasicPdfText(mockPdf);
    expect(extracted).toContain("Physics");
    expect(extracted).toContain("Optics");
  });

  it("analyzes and answers questions via DocumentCopilotService fallback when offline", async () => {
    const analysis = await documentCopilotService.analyzeDocument(
      "Service Agreement. Client shall pay 5000 INR before deadline 20 Dec 2026.",
      "agreement.pdf"
    );
    expect(analysis.success).toBe(true);
    expect(analysis.documentType).toBe("contract");

    const qa = await documentCopilotService.queryDocument(
      "Physics Syllabus: Thermal Physics, Ray Optics, Semiconductors. Exam date is 13 Dec 2026.",
      "What is the Physics syllabus?"
    );
    expect(qa.success).toBe(true);
    expect(qa.answer).toContain("Thermal Physics");
  });
});
