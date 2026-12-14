import { DEFAULT_GEMINI_MODEL_CHAIN, geminiKeyPoolService } from "./geminiKeyPoolService";

export type NcertMedium = "en" | "hi" | "ur";

export interface NcertBookEntry {
  classLevel: number; // 1..12
  subject: string;
  title: string;
  medium: NcertMedium;
  bookCode: string;
  totalChapters: number;
  part?: number;
}

export interface NcertQueryOptions {
  classLevel?: number;
  subject?: string;
  bookTitle?: string;
  medium?: NcertMedium;
  chapter?: number;
  pageNumber?: number;
  question?: string;
}

export interface NcertLookupResult {
  success: boolean;
  source: "official_ncert_pdf" | "grounded_search" | "catalog_only";
  book?: NcertBookEntry;
  chapter?: number;
  pageNumber?: number;
  pdfUrl?: string;
  readerUrl?: string;
  fileName?: string;
  pdfBuffer?: Buffer;
  answer: string;
  message: string;
}

/**
 * Verified core NCERT catalog (Classes 6-12 popular textbooks) used as offline/instant fallback.
 * Full Class 1-12 catalog is dynamically parsed and merged from https://ncert.nic.in/textbook.php.
 */
export const CORE_NCERT_CATALOG: NcertBookEntry[] = [
  // Class 12
  { classLevel: 12, subject: "Biology", title: "Biology (Class XII)", medium: "en", bookCode: "lebo1", totalChapters: 13 },
  { classLevel: 12, subject: "Physics", title: "Physics Part I (Class XII)", medium: "en", bookCode: "leph1", totalChapters: 8, part: 1 },
  { classLevel: 12, subject: "Physics", title: "Physics Part II (Class XII)", medium: "en", bookCode: "leph2", totalChapters: 6, part: 2 },
  { classLevel: 12, subject: "Chemistry", title: "Chemistry Part I (Class XII)", medium: "en", bookCode: "lech1", totalChapters: 5, part: 1 },
  { classLevel: 12, subject: "Chemistry", title: "Chemistry Part II (Class XII)", medium: "en", bookCode: "lech2", totalChapters: 5, part: 2 },
  { classLevel: 12, subject: "Mathematics", title: "Mathematics Part I (Class XII)", medium: "en", bookCode: "lemh1", totalChapters: 6, part: 1 },
  { classLevel: 12, subject: "Mathematics", title: "Mathematics Part II (Class XII)", medium: "en", bookCode: "lemh2", totalChapters: 7, part: 2 },
  { classLevel: 12, subject: "Biology", title: "Jeev Vigyan (Class XII Hindi)", medium: "hi", bookCode: "lhbo1", totalChapters: 13 },
  { classLevel: 12, subject: "Physics", title: "Bhautiki Bhag 1 (Class XII Hindi)", medium: "hi", bookCode: "lhph1", totalChapters: 8, part: 1 },
  { classLevel: 12, subject: "Chemistry", title: "Rasayan Vigyan Bhag 1 (Class XII Hindi)", medium: "hi", bookCode: "lhch1", totalChapters: 5, part: 1 },

  // Class 11
  { classLevel: 11, subject: "Biology", title: "Biology (Class XI)", medium: "en", bookCode: "kebo1", totalChapters: 19 },
  { classLevel: 11, subject: "Physics", title: "Physics Part I (Class XI)", medium: "en", bookCode: "keph1", totalChapters: 7, part: 1 },
  { classLevel: 11, subject: "Physics", title: "Physics Part II (Class XI)", medium: "en", bookCode: "keph2", totalChapters: 7, part: 2 },
  { classLevel: 11, subject: "Chemistry", title: "Chemistry Part I (Class XI)", medium: "en", bookCode: "kech1", totalChapters: 6, part: 1 },
  { classLevel: 11, subject: "Chemistry", title: "Chemistry Part II (Class XI)", medium: "en", bookCode: "kech2", totalChapters: 3, part: 2 },
  { classLevel: 11, subject: "Mathematics", title: "Mathematics (Class XI)", medium: "en", bookCode: "kemh1", totalChapters: 14 },
  { classLevel: 11, subject: "Biology", title: "Jeev Vigyan (Class XI Hindi)", medium: "hi", bookCode: "khbo1", totalChapters: 19 },

  // Class 10
  { classLevel: 10, subject: "Science", title: "Science (Class X)", medium: "en", bookCode: "jesc1", totalChapters: 13 },
  { classLevel: 10, subject: "Mathematics", title: "Mathematics (Class X)", medium: "en", bookCode: "jemh1", totalChapters: 14 },
  { classLevel: 10, subject: "Science", title: "Vigyan (Class X Hindi)", medium: "hi", bookCode: "jhsc1", totalChapters: 13 },
  { classLevel: 10, subject: "Social Science", title: "India and the Contemporary World II (History)", medium: "en", bookCode: "jess3", totalChapters: 5 },
  { classLevel: 10, subject: "Social Science", title: "Contemporary India II (Geography)", medium: "en", bookCode: "jess1", totalChapters: 7 },
  { classLevel: 10, subject: "Social Science", title: "Democratic Politics II (Civics)", medium: "en", bookCode: "jess4", totalChapters: 5 },
  { classLevel: 10, subject: "Social Science", title: "Understanding Economic Development (Economics)", medium: "en", bookCode: "jess2", totalChapters: 5 },

  // Class 9
  { classLevel: 9, subject: "Science", title: "Science (Class IX)", medium: "en", bookCode: "iesc1", totalChapters: 12 },
  { classLevel: 9, subject: "Mathematics", title: "Mathematics (Class IX)", medium: "en", bookCode: "iemh1", totalChapters: 12 },
  { classLevel: 9, subject: "Science", title: "Vigyan (Class IX Hindi)", medium: "hi", bookCode: "ihsc1", totalChapters: 12 },
  { classLevel: 9, subject: "Social Science", title: "Contemporary India I (Geography)", medium: "en", bookCode: "iess1", totalChapters: 6 },

  // Class 8
  { classLevel: 8, subject: "Science", title: "Science (Class VIII)", medium: "en", bookCode: "hesc1", totalChapters: 13 },
  { classLevel: 8, subject: "Mathematics", title: "Mathematics (Class VIII)", medium: "en", bookCode: "hemh1", totalChapters: 13 },

  // Class 7
  { classLevel: 7, subject: "Science", title: "Science (Class VII)", medium: "en", bookCode: "gesc1", totalChapters: 13 },
  { classLevel: 7, subject: "Mathematics", title: "Mathematics (Class VII)", medium: "en", bookCode: "gemh1", totalChapters: 13 },

  // Class 6
  { classLevel: 6, subject: "Science", title: "Curiosity Science (Class VI)", medium: "en", bookCode: "fecu1", totalChapters: 12 },
  { classLevel: 6, subject: "Mathematics", title: "Ganita Prakash (Class VI)", medium: "en", bookCode: "fegp1", totalChapters: 10 },
];

const CLASS_LETTER_TO_NUM: Record<string, number> = {
  a: 1,
  b: 2,
  c: 3,
  d: 4,
  e: 5,
  f: 6,
  g: 7,
  h: 8,
  i: 9,
  j: 10,
  k: 11,
  l: 12,
};

const SUBJECT_ALIASES: Array<[RegExp, string]> = [
  [/\b(bio|biology|jeev\s*vigyan|botany|zoology)\b/i, "biology"],
  [/\b(phy|physics|bhautiki)\b/i, "physics"],
  [/\b(chem|chemistry|rasayan)\b/i, "chemistry"],
  [/\b(math|maths|mathematics|ganit)\b/i, "mathematics"],
  [/\b(sci|science|vigyan|curiosity)\b/i, "science"],
  [/\b(sst|social\s*science|history|geography|civics|polity|economics|samajik)\b/i, "social science"],
  [/\b(eng|english)\b/i, "english"],
  [/\b(hindi)\b/i, "hindi"],
  [/\b(evs|environmental)\b/i, "environmental"],
];

export class NcertTextbookService {
  private liveCatalog: NcertBookEntry[] = [...CORE_NCERT_CATALOG];
  private lastCatalogFetchAt = 0;
  private readonly CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
  private chapterPdfCache = new Map<string, { buffer: Buffer; fetchedAt: number }>();
  private readonly MAX_CACHED_PDFS = 10;

  /**
   * Parses book entries (`textbook.php?<code>=0-<chapters>` or JS `bookTitle`/`bookCode` lines)
   * from NCERT's official textbook.php page.
   */
  public static parseCatalogFromHtml(html: string): NcertBookEntry[] {
    if (!html) return [];
    const results: NcertBookEntry[] = [];
    const seen = new Set<string>();

    // Pattern 1: textbook.php?lebo1=0-13 or similar links/JS assignments
    const linkRegex = /textbook\.php\?([a-z]{4}\d)=0-(\d{1,2})/gi;
    let m: RegExpExecArray | null;
    while ((m = linkRegex.exec(html)) !== null) {
      const bookCode = m[1].toLowerCase();
      const totalChapters = Math.max(1, parseInt(m[2], 10) || 10);
      if (seen.has(bookCode)) continue;
      seen.add(bookCode);

      const classLevel = CLASS_LETTER_TO_NUM[bookCode[0]] || 0;
      if (classLevel < 1 || classLevel > 12) continue;

      const medChar = bookCode[1];
      const medium: NcertMedium = medChar === "h" ? "hi" : medChar === "u" ? "ur" : "en";
      const subjCode = bookCode.slice(2, 4);
      const subjectMap: Record<string, string> = {
        bo: "Biology",
        ph: "Physics",
        ch: "Chemistry",
        mh: "Mathematics",
        gp: "Mathematics",
        sc: "Science",
        cu: "Science",
        ss: "Social Science",
        en: "English",
        pr: "English",
        fl: "English",
        vt: "English",
        hn: "Hindi",
        ap: "Environmental Studies",
        ec: "Economics",
        ac: "Accountancy",
        bs: "Business Studies",
        ps: "Political Science",
        hs: "History",
        gy: "Geography",
      };
      const partNum = parseInt(bookCode[4], 10);
      const subject = subjectMap[subjCode] || subjCode.toUpperCase();

      results.push({
        classLevel,
        subject,
        title: `${subject}${partNum > 1 ? ` Part ${partNum}` : ""} (Class ${classLevel})`,
        medium,
        bookCode,
        totalChapters,
        part: partNum >= 1 ? partNum : undefined,
      });
    }

    // Pattern 2: JS option blocks: text="Biology"; value="textbook.php?lebo1=0-13" or similar
    const jsOptionRegex = /["']([^"']{3,70})["'][^;\n]{0,80}textbook\.php\?([a-z]{4}\d)=0-(\d{1,2})/gi;
    while ((m = jsOptionRegex.exec(html)) !== null) {
      const label = m[1].trim();
      const bookCode = m[2].toLowerCase();
      const totalChapters = Math.max(1, parseInt(m[3], 10) || 10);
      const existing = results.find((r) => r.bookCode === bookCode);
      if (existing && label && !label.includes("<")) {
        existing.title = label;
      } else if (!existing) {
        const classLevel = CLASS_LETTER_TO_NUM[bookCode[0]] || 0;
        if (classLevel >= 1 && classLevel <= 12) {
          const medChar = bookCode[1];
          results.push({
            classLevel,
            subject: label,
            title: label,
            medium: medChar === "h" ? "hi" : medChar === "u" ? "ur" : "en",
            bookCode,
            totalChapters,
          });
        }
      }
    }

    return results;
  }

  public async ensureCatalogLoaded(): Promise<NcertBookEntry[]> {
    if (Date.now() - this.lastCatalogFetchAt < this.CATALOG_TTL_MS && this.liveCatalog.length > CORE_NCERT_CATALOG.length) {
      return this.liveCatalog;
    }

    this.lastCatalogFetchAt = Date.now();
    try {
      const res = await fetch("https://ncert.nic.in/textbook.php", {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; FridayAI/1.0)" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const html = await res.text();
        const parsed = NcertTextbookService.parseCatalogFromHtml(html);
        if (parsed.length > 0) {
          const byCode = new Map<string, NcertBookEntry>();
          for (const entry of parsed) byCode.set(entry.bookCode, entry);
          // Core verified catalog overrides generic subject names with crisp titles
          for (const core of CORE_NCERT_CATALOG) byCode.set(core.bookCode, core);
          this.liveCatalog = Array.from(byCode.values());
        }
      }
    } catch {
      // Keep CORE_NCERT_CATALOG fallback silently
    }

    return this.liveCatalog;
  }

  public static normalizeSubject(raw?: string): string {
    const clean = String(raw || "").trim().toLowerCase();
    for (const [re, canonical] of SUBJECT_ALIASES) {
      if (re.test(clean)) return canonical;
    }
    return clean;
  }

  /**
   * Parses natural Hinglish/English queries like:
   * "Class 12 biology chapter 3 page 5 par kya hai"
   * "11th chem ch 2 part 2"
   */
  public static parseNaturalNcertQuery(text: string): NcertQueryOptions {
    const q = String(text || "").trim();
    const classMatch =
      q.match(/\b(?:class|std|kaksha)\s*[-:]?\s*(\d{1,2})\b/i) ||
      q.match(/\b(\d{1,2})(?:th|st|nd|rd)\b/i);
    const classLevel = classMatch ? Math.min(12, Math.max(1, parseInt(classMatch[1], 10))) : undefined;

    const chapMatch = q.match(/\b(?:chapter|chap|ch|adhyaya?|lesson|unit)\s*[-:#]?\s*(\d{1,2})\b/i);
    const chapter = chapMatch ? parseInt(chapMatch[1], 10) : undefined;

    const pageMatch = q.match(/\b(?:page|pg|p\.?|prishth)\s*(?:no\.?|number)?\s*[-:#]?\s*(\d{1,3})\b/i);
    const pageNumber = pageMatch ? parseInt(pageMatch[1], 10) : undefined;

    const medium: NcertMedium = /\b(hindi\s*medium|hindi\s*me)\b/i.test(q)
      ? "hi"
      : /\b(urdu\s*medium)\b/i.test(q)
        ? "ur"
        : "en";

    const subject = NcertTextbookService.normalizeSubject(q);
    return {
      classLevel,
      subject: subject !== q.toLowerCase() ? subject : undefined,
      medium,
      chapter,
      pageNumber,
      question: q,
    };
  }

  public async resolveBook(options: NcertQueryOptions): Promise<NcertBookEntry | null> {
    const catalog = await this.ensureCatalogLoaded();
    const medium = options.medium || "en";
    const normSubj = NcertTextbookService.normalizeSubject(options.subject || options.bookTitle || options.question);
    const wantPart2 = /\b(?:part\s*2|part\s*ii|bhag\s*2|vol\s*2)\b/i.test(
      `${options.bookTitle || ""} ${options.subject || ""} ${options.question || ""}`
    );

    const candidates = catalog.filter((b) => {
      if (options.classLevel && b.classLevel !== options.classLevel) return false;
      if (b.medium !== medium) return false;
      const bSubj = b.subject.toLowerCase();
      const bTitle = b.title.toLowerCase();
      if (normSubj && !bSubj.includes(normSubj) && !bTitle.includes(normSubj)) return false;
      return true;
    });

    if (candidates.length === 0) return null;

    if (wantPart2) {
      const part2 = candidates.find((c) => c.part === 2 || /part\s*ii|part\s*2|bhag\s*2/i.test(c.title));
      if (part2) return part2;
    }

    if (options.bookTitle) {
      const bt = options.bookTitle.toLowerCase();
      const exactTitle = candidates.find((c) => c.title.toLowerCase().includes(bt));
      if (exactTitle) return exactTitle;
    }

    // If chapter exceeds Part 1's chapters in split textbooks (e.g. Physics Ch 9 -> Part 2 Ch 1)
    return candidates[0];
  }

  public buildChapterUrls(bookCode: string, chapter: number, totalChapters = 15): { pdfUrl: string; readerUrl: string; fileName: string } {
    const chap2 = String(Math.max(0, chapter)).padStart(2, "0");
    return {
      pdfUrl: `https://ncert.nic.in/textbook/pdf/${bookCode}${chap2}.pdf`,
      readerUrl: `https://ncert.nic.in/textbook.php?${bookCode}=${chapter}-${totalChapters}`,
      fileName: `ncert-${bookCode}-ch${chap2}.pdf`,
    };
  }

  public async fetchOfficialChapterPdf(bookCode: string, chapter: number): Promise<Buffer | null> {
    const chap2 = String(Math.max(0, chapter)).padStart(2, "0");
    const cacheKey = `${bookCode}_${chap2}`;
    const cached = this.chapterPdfCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < 6 * 60 * 60 * 1000) {
      return cached.buffer;
    }

    const { pdfUrl } = this.buildChapterUrls(bookCode, chapter);
    try {
      const res = await fetch(pdfUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; FridayAI/1.0)" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100 || buf.subarray(0, 4).toString("utf8") !== "%PDF") {
        return null;
      }

      if (this.chapterPdfCache.size >= this.MAX_CACHED_PDFS) {
        const oldestKey = this.chapterPdfCache.keys().next().value;
        if (oldestKey) this.chapterPdfCache.delete(oldestKey);
      }
      this.chapterPdfCache.set(cacheKey, { buffer: buf, fetchedAt: Date.now() });
      return buf;
    } catch {
      return null;
    }
  }

  /**
   * Full-page / full-chapter NCERT Textbook intelligence engine:
   * 1. Resolves official NCERT book code across Classes 1-12.
   * 2. Downloads the real NCERT chapter PDF and reads the requested page/topic via Gemini PDF Vision.
   * 3. Falls back cleanly to Google Search grounded on ncert.nic.in if live PDF fetch is unavailable.
   */
  public async queryTextbook(rawOptions: NcertQueryOptions | string): Promise<NcertLookupResult> {
    const parsedFromText =
      typeof rawOptions === "string"
        ? NcertTextbookService.parseNaturalNcertQuery(rawOptions)
        : {
            ...NcertTextbookService.parseNaturalNcertQuery(rawOptions.question || ""),
            ...rawOptions,
          };

    const book = await this.resolveBook(parsedFromText);
    const chapter = parsedFromText.chapter || 1;
    const pageNumber = parsedFromText.pageNumber;
    const userQuestion = (parsedFromText.question || "").trim();

    if (book) {
      const { pdfUrl, readerUrl, fileName } = this.buildChapterUrls(book.bookCode, chapter, book.totalChapters);
      const pdfBuffer = await this.fetchOfficialChapterPdf(book.bookCode, chapter);

      if (pdfBuffer) {
        try {
          const { visionMemoryService } = await import("./visionMemoryService");
          const promptQuestion = pageNumber
            ? `Read PAGE ${pageNumber} of this official NCERT textbook chapter (${book.title}, Chapter ${chapter}) completely and accurately.
Extract and explain:
1. Main headings & subheadings on Page ${pageNumber}
2. Exact NCERT concepts, definitions, formulas, highlighted boxes, and tables on Page ${pageNumber}
3. Diagrams/figures shown on Page ${pageNumber}
${userQuestion ? `\nAlso directly answer the student's question: "${userQuestion}"` : ""}`
            : `Read this official NCERT textbook chapter (${book.title}, Chapter ${chapter}) thoroughly and provide a clear, line-by-line NCERT breakdown (headings, key definitions, formulas, diagrams, boxes, and examples).
${userQuestion ? `\nFocus on answering the student's question accurately from NCERT: "${userQuestion}"` : ""}`;

          const aiAnswer = await visionMemoryService.answerQuestionOnMedia({
            buffer: pdfBuffer,
            mimeType: "application/pdf",
            fileName,
            question: promptQuestion,
            chatId: `ncert_${book.bookCode}_${chapter}`,
          });

          if (aiAnswer && !aiAnswer.startsWith("⚠️")) {
            return {
              success: true,
              source: "official_ncert_pdf",
              book,
              chapter,
              pageNumber,
              pdfUrl,
              readerUrl,
              fileName,
              pdfBuffer,
              answer: aiAnswer,
              message: `📚 *${book.title} — Chapter ${chapter}${pageNumber ? ` (Page ${pageNumber})` : ""}*\n🔗 Official PDF: ${pdfUrl}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${aiAnswer}`,
            };
          }
        } catch (err: any) {
          console.warn("[NcertService] PDF vision read warning:", err?.message || err);
        }

        // Even if Gemini key is unavailable, we still have the real official NCERT PDF buffer + link!
        return {
          success: true,
          source: "official_ncert_pdf",
          book,
          chapter,
          pageNumber,
          pdfUrl,
          readerUrl,
          fileName,
          pdfBuffer,
          answer: `Official NCERT PDF (${fileName}) fetched from ncert.nic.in.`,
          message: `📚 *${book.title} — Chapter ${chapter}* ka official NCERT PDF mil gaya hai!\n🔗 *PDF:* ${pdfUrl}\n📖 *Reader:* ${readerUrl}`,
        };
      }

      // Live ncert.nic.in fetch failed -> try grounded Google Search scoped to NCERT
      const grounded = await this.groundedNcertSearch(
        `${book.title} Chapter ${chapter}${pageNumber ? ` Page ${pageNumber}` : ""} ${userQuestion}`,
        pdfUrl
      );
      if (grounded) {
        return {
          success: true,
          source: "grounded_search",
          book,
          chapter,
          pageNumber,
          pdfUrl,
          readerUrl,
          fileName,
          answer: grounded,
          message: `📚 *${book.title} — Chapter ${chapter}${pageNumber ? ` (Page ${pageNumber})` : ""}*\n🔗 Official NCERT PDF: ${pdfUrl}\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${grounded}`,
        };
      }

      return {
        success: true,
        source: "catalog_only",
        book,
        chapter,
        pageNumber,
        pdfUrl,
        readerUrl,
        fileName,
        answer: `Official NCERT link: ${pdfUrl}`,
        message: `📚 *${book.title} — Chapter ${chapter}*\n🔗 *Official NCERT PDF:* ${pdfUrl}\n📖 *Online Reader:* ${readerUrl}\n_(Live PDF download is network-unavailable right now; link se direct khol sakte hain.)_`,
      };
    }

    // No exact book resolved -> use Google Search grounded on ncert.nic.in
    const fallbackQuery = userQuestion || `${parsedFromText.classLevel ? `Class ${parsedFromText.classLevel} ` : ""}${parsedFromText.subject || "NCERT"}`;
    const grounded = await this.groundedNcertSearch(fallbackQuery);
    if (grounded) {
      return {
        success: true,
        source: "grounded_search",
        chapter: parsedFromText.chapter,
        pageNumber,
        answer: grounded,
        message: `📚 *NCERT Textbook Knowledge:*\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n${grounded}\n\n🔗 Official Portal: https://ncert.nic.in/textbook.php`,
      };
    }

    return {
      success: false,
      source: "catalog_only",
      answer: "NCERT portal se live data fetch nahi ho paya.",
      message:
        "📚 Boss, exact NCERT book/page fetch karne ke liye Class, Subject aur Chapter number batayein (jaise: `/ncert 12 biology ch 2 page 5`). Official portal: https://ncert.nic.in/textbook.php",
    };
  }

  private async groundedNcertSearch(query: string, referencePdfUrl?: string): Promise<string | null> {
    if (!geminiKeyPoolService.hasAvailableKey()) return null;
    try {
      const { client } = geminiKeyPoolService.getOptimalClient({ priority: "background" });
      const prompt = `You are an Indian NCERT Textbook expert (Classes 1 to 12).
Answer accurately using NCERT textbook curriculum and facts (site:ncert.nic.in).
Query: "${query}"
${referencePdfUrl ? `Official NCERT Reference URL: ${referencePdfUrl}` : ""}

Provide clear, structured NCERT notes/explanation in Hinglish/English with exact NCERT concepts, formulas, definitions, and page/section structure where known.`;
      for (const model of DEFAULT_GEMINI_MODEL_CHAIN.slice(0, 2)) {
        try {
          const res = await client.models.generateContent({
            model,
            contents: prompt,
            config: { tools: [{ googleSearch: {} }] },
          });
          if (res.text && res.text.trim().length > 20) {
            return res.text.trim();
          }
        } catch {}
      }
    } catch {}
    return null;
  }
}

export const ncertTextbookService = new NcertTextbookService();
