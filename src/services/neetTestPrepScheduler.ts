/**
 * NEET Test Prep 3-Day Cycle Scheduler
 *
 * Automates NEET test preparation for Boss on WhatsApp:
 *  - Day 0: Downloads the next uncompleted test's Syllabus PDF via Telegram Bot API,
 *           splits its Physics/Chemistry/Biology chapters into a 3-day plan, and
 *           sends the Syllabus PDF + 3-day roadmap to Boss on WhatsApp.
 *  - Day 1 & Day 2 (08:00 PM IST): Sends concise evening micro check-ins with today's target.
 *  - Day +3 (09:00 AM IST): Sends that test's Question Paper & Solution PDF + Live OMR link,
 *           marks the test ID as completed (never repeated), and schedules the next test.
 *  - Supports Boss WhatsApp control commands: @neet status | next | skip | pause | resume | stats
 */

import { db } from "./firebaseAdmin";
import { accurateTimeService } from "./accurateTimeService";
import { IST_OFFSET_MS } from "./crossChannelNotifyService";
import { whatsappBotService } from "./whatsappBotService";
import { geminiKeyPoolService } from "./geminiKeyPoolService";
import { ALLEN_NEET_TESTS_CATALOG } from "./allenNeetTestsCatalog";
import { getPublicBackendBaseUrl, neetLiveTestService } from "./neetLiveTestService";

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

export interface NeetThreeDayPlan {
  day1: string;
  day2: string;
  day3: string;
  checkInsSent: string[];
}

export interface NeetPrepCycleState {
  completedTestIds: string[];
  activeTestId: string | null;
  phase: "awaiting_syllabus" | "awaiting_test_paper" | "completed_all";
  paused?: boolean;
  syllabusSentAt: number | null;
  syllabusSentDateIst: string | null;
  nextTestDueDateIst: string | null;
  nextSyllabusDueDateIst: string | null;
  lastTestPaperSentAt: number | null;
  activePlan?: NeetThreeDayPlan | null;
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
  extractThreeDayPlan: (pdfBuffer: Buffer, test: NeetTestCatalogItem) => Promise<NeetThreeDayPlan>;
  sendWhatsAppText: (phone: string, text: string) => Promise<{ success: boolean; message: string }>;
  sendWhatsAppPdf: (
    phone: string,
    buffer: Buffer,
    fileName: string,
    caption: string
  ) => Promise<{ success: boolean; message: string }>;
  createLiveTestSession: (testId: string) => Promise<{ url: string }>;
  processDueLiveResults: (nowMs: number) => Promise<number>;
  getStatsSummary: () => Promise<{
    testsTaken: number;
    averageMarks: number;
    bestMarks: number;
    averageAccuracy: number;
  }>;
}

const POLL_INTERVAL_MS = 60 * 1000;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const SEND_HOUR_IST = 9; // 09:00 AM IST
const CHECKIN_HOUR_IST = 20; // 08:00 PM IST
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
    paused: false,
    syllabusSentAt: null,
    syllabusSentDateIst: null,
    nextTestDueDateIst: null,
    nextSyllabusDueDateIst: null,
    lastTestPaperSentAt: null,
    activePlan: null,
    updatedAt: nowMs,
  };
}

export function buildFallbackThreeDayPlan(test: NeetTestCatalogItem): NeetThreeDayPlan {
  return {
    day1: `Physics + Biology Part 1 (${test.title} syllabus PDF)`,
    day2: `Chemistry + Biology Part 2 (${test.title} syllabus PDF)`,
    day3: `Formula & NCERT Quick Revision + Solved Examples`,
    checkInsSent: [],
  };
}

async function extractThreeDayPlanWithGemini(
  pdfBuffer: Buffer,
  test: NeetTestCatalogItem
): Promise<NeetThreeDayPlan> {
  const fallback = buildFallbackThreeDayPlan(test);
  if (!geminiKeyPoolService.hasAvailableKey()) return fallback;

  try {
    const alloc = geminiKeyPoolService.getClient({ priority: "background" });
    const prompt =
      `You are a NEET UG study planner. Read this Allen test syllabus PDF and split the Physics, Chemistry, and Biology chapters evenly into a crisp 3-day study plan. ` +
      `Return ONLY raw JSON (no markdown fences) with exact keys {"day1":"...","day2":"...","day3":"..."}. Each value should be under 110 characters naming the actual chapters.`;

    const response = await alloc.client.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            { inlineData: { mimeType: "application/pdf", data: pdfBuffer.toString("base64") } },
          ],
        },
      ],
    });
    geminiKeyPoolService.recordSuccess(alloc.keyIndex);

    const rawText = (response.text || "").trim().replace(/^```json\s*|\s*```$/g, "");
    const parsed = JSON.parse(rawText);
    if (
      parsed &&
      typeof parsed.day1 === "string" &&
      typeof parsed.day2 === "string" &&
      typeof parsed.day3 === "string"
    ) {
      return {
        day1: parsed.day1.slice(0, 140),
        day2: parsed.day2.slice(0, 140),
        day3: parsed.day3.slice(0, 140),
        checkInsSent: [],
      };
    }
  } catch (err) {
    console.warn("[NeetTestPrepScheduler] Syllabus Gemini split fallback:", sanitizeLogError(err));
  }
  return fallback;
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
      extractThreeDayPlan: extractThreeDayPlanWithGemini,
      sendWhatsAppText: (phone, text) => whatsappBotService.sendMessage(phone, text),
      sendWhatsAppPdf: (phone, buffer, fileName, caption) =>
        whatsappBotService.sendDocumentMessage(phone, buffer, fileName, caption, "application/pdf"),
      createLiveTestSession: (testId) => neetLiveTestService.createTestSession(testId),
      processDueLiveResults: (nowMs) => neetLiveTestService.processDueResults(nowMs),
      getStatsSummary: () => neetLiveTestService.getStatsSnapshot(),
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

  private async maybeSendMicroCheckIn(
    state: NeetPrepCycleState,
    activeTest: NeetTestCatalogItem,
    todayIst: string,
    hourIst: number,
    ownerPhone: string,
    nowMs: number
  ): Promise<boolean> {
    if (!state.syllabusSentDateIst || state.paused) return false;

    const day1Date = addDaysToIsoDate(state.syllabusSentDateIst, 1);
    const day2Date = addDaysToIsoDate(state.syllabusSentDateIst, 2);
    const sentList = state.activePlan?.checkInsSent || [];

    let checkInKey: "day1" | "day2" | null = null;
    if (todayIst === day1Date && hourIst >= CHECKIN_HOUR_IST && !sentList.includes("day1")) {
      checkInKey = "day1";
    } else if (todayIst === day2Date && hourIst >= CHECKIN_HOUR_IST && !sentList.includes("day2")) {
      checkInKey = "day2";
    }
    if (!checkInKey) return false;

    const plan = state.activePlan || buildFallbackThreeDayPlan(activeTest);
    const targetText = checkInKey === "day1" ? plan.day1 : plan.day2;
    const msg =
      checkInKey === "day1"
        ? `📚 *NEET Prep — Day 1 Check-in* ⏳\n\nTest: *${activeTest.title}*\n🎯 *Aaj ka Target:* ${targetText}\n\nKitna complete hua Boss? Kal Day 2 ke baad parsao test hai! 💪`
        : `⚡ *NEET Prep — Day 2 Check-in (Kal Test Hai!)* 🎯\n\nTest: *${activeTest.title}*\n🎯 *Aaj ka Target:* ${targetText}\n\nKal subah *09:00 AM IST* par Question Paper + Live OMR link aayega. Last revision tight rakhein Boss! 🔥`;

    const res = await this.deps.sendWhatsAppText(ownerPhone, msg);
    if (!res.success) return false;

    const nextPlan: NeetThreeDayPlan = {
      ...plan,
      checkInsSent: [...sentList, checkInKey],
    };
    await this.persistState({
      ...state,
      activePlan: nextPlan,
      updatedAt: nowMs,
    });
    return true;
  }

  public async tick(options: { forceNow?: boolean } = {}): Promise<{ action: string; testId?: string }> {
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

    if (!options.forceNow && this.lastFailureAt > 0 && nowMs - this.lastFailureAt < FAILURE_BACKOFF_MS) {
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
      if (state.paused && !options.forceNow) {
        return { action: "paused" };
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
            activePlan: null,
            updatedAt: nowMs,
          };
          await this.persistState(recovered);
          return { action: "recovered_invalid_active" };
        }

        if (!options.forceNow && !isIstScheduleDue(todayIst, hourIst, state.nextTestDueDateIst, SEND_HOUR_IST)) {
          const sentCheckIn = await this.maybeSendMicroCheckIn(
            state,
            activeTest,
            todayIst,
            hourIst,
            ownerPhone,
            nowMs
          );
          return { action: sentCheckIn ? "sent_checkin" : "waiting_test_day", testId: activeTest.id };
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
          paused: false,
          syllabusSentAt: state.syllabusSentAt,
          syllabusSentDateIst: state.syllabusSentDateIst,
          nextTestDueDateIst: null,
          nextSyllabusDueDateIst: hasRemaining ? addDaysToIsoDate(todayIst, 1) : null,
          lastTestPaperSentAt: nowMs,
          activePlan: null,
          updatedAt: nowMs,
        };
        await this.persistState(nextState);
        this.lastFailureAt = 0;
        console.log(`[NeetTestPrepScheduler] Sent Question Paper & Solution PDF for ${activeTest.folder}`);
        return { action: "sent_test_paper", testId: activeTest.id };
      }

      // Phase: awaiting_syllabus
      if (
        !options.forceNow &&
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
          activePlan: null,
          updatedAt: nowMs,
        };
        await this.persistState(doneState);
        return { action: "completed_all" };
      }

      const syllabusBuffer = await this.deps.fetchTelegramFile(token, nextTest.syllabusFileId);
      const plan = await this.deps.extractThreeDayPlan(syllabusBuffer, nextTest);
      const testDueDate = addDaysToIsoDate(todayIst, PREPARATION_DAYS);
      const caption =
        `📘 *NEET Prep — Naya 3-Day Target!* 🔥\n\n` +
        `Test: *${nextTest.title}* _(${nextTest.date} | ${nextTest.mode})_\n` +
        `🗓️ *3-Day Split:*\n` +
        `• *Day 1:* ${plan.day1}\n` +
        `• *Day 2:* ${plan.day2}\n` +
        `• *Day 3:* ${plan.day3}\n\n` +
        `⏳ *${testDueDate}* (09:00 AM IST) ko iska Question Paper + Live OMR Link WhatsApp par aayega! 🚀`;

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
        paused: false,
        syllabusSentAt: nowMs,
        syllabusSentDateIst: todayIst,
        nextTestDueDateIst: testDueDate,
        nextSyllabusDueDateIst: null,
        lastTestPaperSentAt: state.lastTestPaperSentAt,
        activePlan: plan,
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

  public async handleBossCommand(rawText: string): Promise<{ handled: boolean; replyText?: string }> {
    const trimmed = (rawText || "").trim();
    const match = trimmed.match(/^(?:@neet|\/neet)(?:\s+(.*))?$/i);
    if (!match) return { handled: false };

    const arg = (match[1] || "status").trim().toLowerCase();
    const nowMs = this.deps.now();
    const state = await this.ensureState(nowMs);
    const totalTests = this.deps.catalog.length;
    const completedCount = state.completedTestIds.length;

    if (arg === "help") {
      return {
        handled: true,
        replyText:
          `🎯 *NEET Prep Bot Commands:*\n` +
          `• \`@neet status\` — Current test & schedule status\n` +
          `• \`@neet next\` — Abhi agla Syllabus ya Test PDF bhejein\n` +
          `• \`@neet skip\` — Current test skip karke next par badhein\n` +
          `• \`@neet pause\` / \`@neet resume\` — 3-day cycle pause/resume karein\n` +
          `• \`@neet stats\` — Score summary & live graph dashboard`,
      };
    }

    if (arg === "pause") {
      await this.persistState({ ...state, paused: true, updatedAt: nowMs });
      return {
        handled: true,
        replyText: `⏸️ *NEET Prep Cycle Paused.* Jab resume karna ho toh \`@neet resume\` likh dein. _(Pending 30-min results phir bhi aate rahenge!)_`,
      };
    }

    if (arg === "resume") {
      await this.persistState({ ...state, paused: false, updatedAt: nowMs });
      return {
        handled: true,
        replyText: `▶️ *NEET Prep Cycle Resumed!* Schedule wapas active ho gaya hai.`,
      };
    }

    if (arg === "skip") {
      const completedSet = new Set(state.completedTestIds);
      const targetId =
        state.activeTestId || this.deps.catalog.find((t) => !completedSet.has(t.id))?.id || null;
      if (!targetId) {
        return { handled: true, replyText: `✅ Sabhi ${totalTests} tests pehle hi complete ho chuke hain!` };
      }
      completedSet.add(targetId);
      const hasRemaining = this.deps.catalog.some((t) => !completedSet.has(t.id));
      await this.persistState({
        ...state,
        completedTestIds: Array.from(completedSet),
        activeTestId: null,
        phase: hasRemaining ? "awaiting_syllabus" : "completed_all",
        nextTestDueDateIst: null,
        nextSyllabusDueDateIst: null,
        activePlan: null,
        updatedAt: nowMs,
      });
      return {
        handled: true,
        replyText: `⏭️ Test skipped (${completedSet.size}/${totalTests} done). Agle test ka syllabus bhejne ke liye \`@neet next\` likhein!`,
      };
    }

    if (arg === "next") {
      const res = await this.tick({ forceNow: true });
      if (res.action === "sent_syllabus" || res.action === "sent_test_paper") {
        return { handled: true, replyText: `✅ Done! (${res.action}: ${res.testId})` };
      }
      return {
        handled: true,
        replyText: `ℹ️ Action result: *${res.action}*${res.testId ? ` (${res.testId})` : ""}`,
      };
    }

    if (arg === "stats") {
      const stats = await this.deps.getStatsSummary();
      const statsUrl = `${getPublicBackendBaseUrl()}/neet-stats`;
      return {
        handled: true,
        replyText:
          `📊 *NEET Prep Stats Summary:*\n` +
          `• Tests Attempted: *${stats.testsTaken}*\n` +
          `• Average Score: *${stats.averageMarks} / 720*\n` +
          `• Best Score: *${stats.bestMarks} / 720*\n` +
          `• Avg Accuracy: *${stats.averageAccuracy}%*\n` +
          `• Syllabus Progress: *${completedCount} / ${totalTests}*\n\n` +
          `🔗 *Live Trend Dashboard:* ${statsUrl}`,
      };
    }

    // Default: status
    const activeTest = state.activeTestId
      ? this.deps.catalog.find((t) => t.id === state.activeTestId)
      : null;
    const statsUrl = `${getPublicBackendBaseUrl()}/neet-stats`;
    return {
      handled: true,
      replyText:
        `🎯 *NEET Prep Status*\n` +
        `• Progress: *${completedCount} / ${totalTests}* tests completed\n` +
        `• Cycle State: *${state.paused ? "PAUSED" : state.phase}*\n` +
        (activeTest
          ? `• Active Test: *${activeTest.title}* (${activeTest.date})\n• Test PDF Due: *${state.nextTestDueDateIst || "Today"}* (09:00 AM IST)\n`
          : state.nextSyllabusDueDateIst
            ? `• Next Syllabus Due: *${state.nextSyllabusDueDateIst}* (09:00 AM IST)\n`
            : ``) +
        `• Dashboard: ${statsUrl}\n\n` +
        `_Commands: \`@neet next\`, \`@neet skip\`, \`@neet pause\`, \`@neet stats\`_`,
    };
  }
}

export const neetTestPrepScheduler = new NeetTestPrepScheduler();
