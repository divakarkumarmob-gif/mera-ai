/**
 * NEET Test Prep 3-Day Cycle Scheduler
 *
 * Automates NEET test preparation for Boss on WhatsApp:
 *  - Day 0: Downloads the next uncompleted test's Syllabus PDF via Telegram Bot API
 *           and sends it to Boss (OWNER_WHATSAPP_NUMBER) on WhatsApp.
 *  - Day +3 (09:00 AM IST): Sends that test's Question Paper & Solution PDF on WhatsApp,
 *           marks the test ID as completed (never repeated), and schedules the next
 *           uncompleted test's Syllabus for the following morning (09:00 AM IST).
 *
 * State is persisted in Firestore/Turso (`neet_test_prep/boss_cycle`) so Render
 * restarts or free-tier sleeps never repeat or lose progress.
 */

import { db } from "./firebaseAdmin";
import { accurateTimeService } from "./accurateTimeService";
import { IST_OFFSET_MS } from "./crossChannelNotifyService";
import { whatsappBotService } from "./whatsappBotService";
import { ALLEN_NEET_TESTS_CATALOG } from "./allenNeetTestsCatalog";
import { neetLiveTestService } from "./neetLiveTestService";

export interface NeetTestCatalogItem {
  id: string;
  date: string;
  title: string;
  mode: string;
  folder: string;
  syllabusFileName: string;
  syllabusFileId: string;
  solutionFileName: string;
  solutionFileId: string;
}

export interface NeetPrepCycleState {
  completedTestIds: string[];
  activeTestId: string | null;
  phase: "awaiting_syllabus" | "awaiting_test_paper" | "completed_all";
  syllabusSentAt: number | null;
  syllabusSentDateIst: string | null;
  nextTestDueDateIst: string | null;
  nextSyllabusDueDateIst: string | null;
  lastTestPaperSentAt: number | null;
  updatedAt: number;
}

export interface NeetSchedulerDeps {
  catalog: NeetTestCatalogItem[];
  now: () => number;
  getToken: () => string;
  getOwnerPhone: () => string;
  isWhatsAppConnected: () => boolean;
  loadState: () => Promise<NeetPrepCycleState | null>;
  saveState: (state: NeetPrepCycleState) => Promise<void>;
  fetchTelegramFile: (token: string, fileId: string) => Promise<Buffer>;
  sendWhatsAppPdf: (
    phone: string,
    buffer: Buffer,
    fileName: string,
    caption: string
  ) => Promise<{ success: boolean; message: string }>;
  createLiveTestSession: (testId: string) => Promise<{ url: string }>;
  processDueLiveResults: (nowMs: number) => Promise<number>;
}

const POLL_INTERVAL_MS = 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const SEND_HOUR_IST = 9; // 09:00 AM IST
const PREPARATION_DAYS = 3;
const DOC_COLLECTION = "neet_test_prep";
const DOC_ID = "boss_cycle";

export function getIstDateParts(epochMs: number): { dateStr: string; hour: number; minute: number } {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${y}-${m}-${d}`,
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function isIstScheduleDue(
  todayIst: string,
  hourIst: number,
  targetDateIst: string | null,
  targetHourIst: number = SEND_HOUR_IST
): boolean {
  if (!targetDateIst) return true;
  if (todayIst > targetDateIst) return true;
  if (todayIst === targetDateIst && hourIst >= targetHourIst) return true;
  return false;
}

export function createDefaultNeetPrepState(nowMs: number): NeetPrepCycleState {
  return {
    completedTestIds: [],
    activeTestId: null,
    phase: "awaiting_syllabus",
    syllabusSentAt: null,
    syllabusSentDateIst: null,
    nextTestDueDateIst: null,
    nextSyllabusDueDateIst: null,
    lastTestPaperSentAt: null,
    updatedAt: nowMs,
  };
}

function sanitizeLogError(err: unknown, token?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return token ? raw.split(token).join("[REDACTED]") : raw;
}

async function downloadPdfFromTelegram(token: string, fileId: string): Promise<Buffer> {
  const metaRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId }),
    signal: AbortSignal.timeout(30_000),
  });
  const metaJson: any = await metaRes.json();
  if (!metaJson?.ok || !metaJson?.result?.file_path) {
    throw new Error(`Telegram getFile failed: ${metaJson?.description || metaRes.status}`);
  }

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${token}/${metaJson.result.file_path}`,
    { signal: AbortSignal.timeout(120_000) }
  );
  if (!fileRes.ok) {
    throw new Error(`Telegram file download failed: HTTP ${fileRes.status}`);
  }
  const buf = Buffer.from(await fileRes.arrayBuffer());
  if (buf.length < 100) {
    throw new Error(`Downloaded PDF buffer is unexpectedly small (${buf.length} bytes)`);
  }
  return buf;
}

export class NeetTestPrepScheduler {
  private intervalHandle: NodeJS.Timeout | null = null;
  private isChecking = false;
  private cachedState: NeetPrepCycleState | null = null;
  private lastFailureAt = 0;
  private readonly deps: NeetSchedulerDeps;

  constructor(customDeps?: Partial<NeetSchedulerDeps>) {
    this.deps = {
      catalog: ALLEN_NEET_TESTS_CATALOG,
      now: () => accurateTimeService.now().getTime(),
      getToken: () => (process.env.TG_BOT_FILES_TOKEN || "").trim(),
      getOwnerPhone: () =>
        (
          process.env.OWNER_WHATSAPP_NUMBER ||
          process.env.BOSS_WHATSAPP_NUMBER ||
          process.env.OWNER_PHONE ||
          ""
        )
          .replace(/\D/g, "")
          .trim(),
      isWhatsAppConnected: () => whatsappBotService.getStatus().isConnected,
      loadState: async () => {
        const snap = await db.collection(DOC_COLLECTION).doc(DOC_ID).get();
        return snap.exists ? ((snap.data() as any) as NeetPrepCycleState) : null;
      },
      saveState: async (state: NeetPrepCycleState) => {
        await db.collection(DOC_COLLECTION).doc(DOC_ID).set(state, { merge: false });
      },
      fetchTelegramFile: downloadPdfFromTelegram,
      sendWhatsAppPdf: (phone, buffer, fileName, caption) =>
        whatsappBotService.sendDocumentMessage(phone, buffer, fileName, caption, "application/pdf"),
      createLiveTestSession: (testId) => neetLiveTestService.createTestSession(testId),
      processDueLiveResults: (nowMs) => neetLiveTestService.processDueResults(nowMs),
      ...customDeps,
    };
  }

  public start(): void {
    if (this.intervalHandle) return;
    this.intervalHandle = setInterval(() => {
      void this.tick();
    }, POLL_INTERVAL_MS);
    setTimeout(() => {
      void this.tick();
    }, 15_000);
    console.log("[NeetTestPrepScheduler] Started — polling every 60s for 3-day NEET prep cycle.");
  }

  public stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  public getCachedState(): NeetPrepCycleState | null {
    return this.cachedState;
  }

  private async ensureState(nowMs: number): Promise<NeetPrepCycleState> {
    if (this.cachedState) return this.cachedState;
    try {
      const loaded = await this.deps.loadState();
      if (loaded && Array.isArray(loaded.completedTestIds)) {
        this.cachedState = loaded;
        return loaded;
      }
    } catch (err) {
      console.warn("[NeetTestPrepScheduler] Failed to load state from DB:", sanitizeLogError(err));
    }
    const fresh = createDefaultNeetPrepState(nowMs);
    this.cachedState = fresh;
    return fresh;
  }

  private async persistState(state: NeetPrepCycleState): Promise<void> {
    this.cachedState = state;
    await this.deps.saveState(state);
  }

  public async tick(): Promise<{ action: string; testId?: string }> {
    if (this.isChecking) return { action: "busy" };
    const nowMs = this.deps.now();

    const ownerPhone = this.deps.getOwnerPhone();
    if (ownerPhone && this.deps.isWhatsAppConnected()) {
      try {
        await this.deps.processDueLiveResults(nowMs);
      } catch (err) {
        console.warn("[NeetTestPrepScheduler] Live test result check warning:", sanitizeLogError(err));
      }
    }

    if (this.lastFailureAt > 0 && nowMs - this.lastFailureAt < FAILURE_BACKOFF_MS) {
      return { action: "backoff" };
    }

    const token = this.deps.getToken();
    if (!token || !ownerPhone || !this.deps.isWhatsAppConnected()) {
      return { action: "not_ready" };
    }

    if (this.deps.catalog.length === 0) {
      return { action: "empty_catalog" };
    }

    this.isChecking = true;
    try {
      const state = await this.ensureState(nowMs);
      if (state.phase === "completed_all") {
        return { action: "completed_all" };
      }

      const { dateStr: todayIst, hour: hourIst } = getIstDateParts(nowMs);
      const completedSet = new Set(state.completedTestIds);

      if (state.phase === "awaiting_test_paper" && state.activeTestId) {
        const activeTest = this.deps.catalog.find(
          (t) => t.id === state.activeTestId && !completedSet.has(t.id)
        );
        if (!activeTest) {
          const recovered: NeetPrepCycleState = {
            ...state,
            activeTestId: null,
            phase: "awaiting_syllabus",
            nextTestDueDateIst: null,
            updatedAt: nowMs,
          };
          await this.persistState(recovered);
          return { action: "recovered_invalid_active" };
        }

        if (!isIstScheduleDue(todayIst, hourIst, state.nextTestDueDateIst, SEND_HOUR_IST)) {
          return { action: "waiting_test_day", testId: activeTest.id };
        }

        const pdfBuffer = await this.deps.fetchTelegramFile(token, activeTest.solutionFileId);
        let liveLinkLine = "";
        try {
          const liveSession = await this.deps.createLiveTestSession(activeTest.id);
          liveLinkLine =
            `\n\n🔗 *Live Test Link (NEET OMR):*\n${liveSession.url}\n` +
            `_(Is link par jaakar test dein — submit karne ke 30 min baad NEET scorecard WhatsApp par mil jayega!)_`;
        } catch (err) {
          console.warn("[NeetTestPrepScheduler] Failed to create live test session:", sanitizeLogError(err));
        }
        const caption =
          `📝 *NEET Prep — Test Day!* 🎯\n\n` +
          `*${activeTest.title}* _(${activeTest.date} | ${activeTest.mode})_\n` +
          `3 din ki taiyari complete! Ab yeh Question Paper & Solution PDF solve karein.` +
          liveLinkLine +
          `\n\nAgla test syllabus kal subah 09:00 AM IST par aayega. All the best Boss! 💪`;

        const sendRes = await this.deps.sendWhatsAppPdf(
          ownerPhone,
          pdfBuffer,
          activeTest.solutionFileName,
          caption
        );
        if (!sendRes.success) {
          this.lastFailureAt = nowMs;
          console.warn(`[NeetTestPrepScheduler] WhatsApp test PDF send failed: ${sendRes.message}`);
          return { action: "send_failed", testId: activeTest.id };
        }

        completedSet.add(activeTest.id);
        const nextCompletedIds = Array.from(completedSet);
        const hasRemaining = this.deps.catalog.some((t) => !completedSet.has(t.id));

        const nextState: NeetPrepCycleState = {
          completedTestIds: nextCompletedIds,
          activeTestId: null,
          phase: hasRemaining ? "awaiting_syllabus" : "completed_all",
          syllabusSentAt: state.syllabusSentAt,
          syllabusSentDateIst: state.syllabusSentDateIst,
          nextTestDueDateIst: null,
          nextSyllabusDueDateIst: hasRemaining ? addDaysToIsoDate(todayIst, 1) : null,
          lastTestPaperSentAt: nowMs,
          updatedAt: nowMs,
        };
        await this.persistState(nextState);
        this.lastFailureAt = 0;
        console.log(`[NeetTestPrepScheduler] Sent Question Paper & Solution PDF for ${activeTest.folder}`);
        return { action: "sent_test_paper", testId: activeTest.id };
      }

      // Phase: awaiting_syllabus
      if (
        state.nextSyllabusDueDateIst &&
        !isIstScheduleDue(todayIst, hourIst, state.nextSyllabusDueDateIst, SEND_HOUR_IST)
      ) {
        return { action: "waiting_next_syllabus_day" };
      }

      const nextTest = this.deps.catalog.find((t) => !completedSet.has(t.id));
      if (!nextTest) {
        const doneState: NeetPrepCycleState = {
          ...state,
          activeTestId: null,
          phase: "completed_all",
          nextSyllabusDueDateIst: null,
          updatedAt: nowMs,
        };
        await this.persistState(doneState);
        return { action: "completed_all" };
      }

      const syllabusBuffer = await this.deps.fetchTelegramFile(token, nextTest.syllabusFileId);
      const testDueDate = addDaysToIsoDate(todayIst, PREPARATION_DAYS);
      const caption =
        `📘 *NEET Prep — Naya 3-Day Target!* 🔥\n\n` +
        `Test: *${nextTest.title}* _(${nextTest.date} | ${nextTest.mode})_\n` +
        `⏳ Agle *3 din* is syllabus ki taiyari karein — *${testDueDate}* (09:00 AM IST) ko iska Question Paper & Solution PDF WhatsApp par bhej diya jayega! 🚀`;

      const sendRes = await this.deps.sendWhatsAppPdf(
        ownerPhone,
        syllabusBuffer,
        nextTest.syllabusFileName,
        caption
      );
      if (!sendRes.success) {
        this.lastFailureAt = nowMs;
        console.warn(`[NeetTestPrepScheduler] WhatsApp syllabus PDF send failed: ${sendRes.message}`);
        return { action: "send_failed", testId: nextTest.id };
      }

      const updatedState: NeetPrepCycleState = {
        completedTestIds: state.completedTestIds,
        activeTestId: nextTest.id,
        phase: "awaiting_test_paper",
        syllabusSentAt: nowMs,
        syllabusSentDateIst: todayIst,
        nextTestDueDateIst: testDueDate,
        nextSyllabusDueDateIst: null,
        lastTestPaperSentAt: state.lastTestPaperSentAt,
        updatedAt: nowMs,
      };
      await this.persistState(updatedState);
      this.lastFailureAt = 0;
      console.log(
        `[NeetTestPrepScheduler] Sent Syllabus PDF for ${nextTest.folder} (test PDF due ${testDueDate})`
      );
      return { action: "sent_syllabus", testId: nextTest.id };
    } catch (err) {
      this.lastFailureAt = nowMs;
      console.warn("[NeetTestPrepScheduler] Tick error:", sanitizeLogError(err, token));
      return { action: "error" };
    } finally {
      this.isChecking = false;
    }
  }
}

export const neetTestPrepScheduler = new NeetTestPrepScheduler();
