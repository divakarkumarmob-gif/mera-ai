import { describe, it, expect, vi, afterEach } from "vitest";
import { NcertTextbookService, ncertTextbookService } from "../src/services/ncertTextbookService";
import { semanticIntentEngine, BOSS_ECOSYSTEM_TOOL_DECLARATIONS } from "../src/services/semanticIntentEngine";
import { fridayFunctionDeclarations } from "../src/live/liveToolDeclarations";

describe("All-India NCERT Textbooks Full-Page Engine (Classes 1-12)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses official NCERT textbook.php HTML/JS catalog links across Classes 1-12", () => {
    const sampleHtml = `
      <a href="textbook.php?aemh1=0-13">Joyful Mathematics (Class 1)</a>
      <a href="textbook.php?fecu1=0-12">Curiosity Science (Class 6)</a>
      <a href="textbook.php?lebo1=0-13">Biology (Class 12)</a>
      <a href="textbook.php?lhph1=0-8">Bhautiki Bhag 1 (Class 12 Hindi)</a>
    `;

    const parsed = NcertTextbookService.parseCatalogFromHtml(sampleHtml);
    expect(parsed.length).toBe(4);
    expect(parsed[0].classLevel).toBe(1);
    expect(parsed[0].bookCode).toBe("aemh1");
    expect(parsed[1].classLevel).toBe(6);
    expect(parsed[2].classLevel).toBe(12);
    expect(parsed[2].subject).toBe("Biology");
    expect(parsed[3].medium).toBe("hi");
  });

  it("parses natural Hinglish/English NCERT class, subject, chapter, and page queries", () => {
    const q1 = NcertTextbookService.parseNaturalNcertQuery("Class 12 biology chapter 2 page 5 par kya hai");
    expect(q1.classLevel).toBe(12);
    expect(q1.subject).toBe("biology");
    expect(q1.chapter).toBe(2);
    expect(q1.pageNumber).toBe(5);

    const q2 = NcertTextbookService.parseNaturalNcertQuery("10th science ch 6 hindi medium");
    expect(q2.classLevel).toBe(10);
    expect(q2.subject).toBe("science");
    expect(q2.chapter).toBe(6);
    expect(q2.medium).toBe("hi");
  });

  it("resolves official NCERT PDF URLs and reads fetched NCERT chapter PDFs", async () => {
    const book = await ncertTextbookService.resolveBook({
      classLevel: 12,
      subject: "biology",
      chapter: 2,
    });
    expect(book?.bookCode).toBe("lebo1");

    const urls = ncertTextbookService.buildChapterUrls("lebo1", 2, 13);
    expect(urls.pdfUrl).toBe("https://ncert.nic.in/textbook/pdf/lebo102.pdf");
    expect(urls.readerUrl).toBe("https://ncert.nic.in/textbook.php?lebo1=2-13");

    // Mock official PDF download + Gemini Vision PDF reading
    const fetchSpy = vi.spyOn(ncertTextbookService, "fetchOfficialChapterPdf").mockResolvedValue(
      Buffer.from("%PDF-1.4 mock ncert chapter content")
    );
    const { visionMemoryService } = await import("../src/services/visionMemoryService");
    const visionSpy = vi.spyOn(visionMemoryService, "answerQuestionOnMedia").mockResolvedValue(
      "Page 5 (Class 12 Biology Ch 2): Microsporogenesis and structure of anther tapetum explained."
    );

    const res = await ncertTextbookService.queryTextbook("Class 12 biology chapter 2 page 5");
    expect(res.success).toBe(true);
    expect(res.source).toBe("official_ncert_pdf");
    expect(res.pdfUrl).toBe("https://ncert.nic.in/textbook/pdf/lebo102.pdf");
    expect(res.answer).toContain("Microsporogenesis");
    expect(fetchSpy).toHaveBeenCalledWith("lebo1", 2);
    expect(visionSpy).toHaveBeenCalled();
  });

  it("wires ncert_textbook_lookup into Boss WhatsApp/Telegram & Live tools with owner guard", async () => {
    expect(BOSS_ECOSYSTEM_TOOL_DECLARATIONS.some((d) => d.name === "ncert_textbook_lookup")).toBe(true);
    expect(fridayFunctionDeclarations.some((d) => d.name === "ncert_textbook_lookup")).toBe(true);

    const denied = await semanticIntentEngine.executeTool(
      "ncert_textbook_lookup",
      { query: "Class 12 biology chapter 1" },
      { channel: "whatsapp", senderName: "Guest", chatId: "91000@s.whatsapp.net", isOwner: false }
    );
    expect(denied.success).toBe(false);
  });
});
