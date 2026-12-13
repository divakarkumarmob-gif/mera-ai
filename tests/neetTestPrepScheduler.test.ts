import { describe, it, expect, vi } from "vitest";
import {
  NeetTestPrepScheduler,
  NeetTestCatalogItem,
  NeetPrepCycleState,
  buildFallbackThreeDayPlan,
  getIstDateParts,
  addDaysToIsoDate,
  isIstScheduleDue,
} from "../src/services/neetTestPrepScheduler";

function makeIstEpoch(isoDate: string, hour: number, minute = 0): number {
  const [y, m, d] = isoDate.split("-").map((n) => parseInt(n, 10));
  return Date.UTC(y, m - 1, d, hour, minute, 0) - 330 * 60 * 1000;
}

const SAMPLE_CATALOG: NeetTestCatalogItem[] = [
  {
    id: "test_1",
    date: "2026-06-28",
    title: "MINOR TEST 01",
    mode: "CBT",
    folder: "2026-06-28 - MINOR TEST 01 [CBT]",
    syllabusFileName: "2026-06-28 - MINOR TEST 01 [CBT] - Syllabus.pdf",
    syllabusFileId: "file_syl_1",
    solutionFileName: "2026-06-28 - MINOR TEST 01 [CBT] - Question Paper & Solution.pdf",
    solutionFileId: "file_sol_1",
  },
  {
    id: "test_2",
    date: "2026-07-12",
    title: "MINOR TEST",
    mode: "CBT",
    folder: "2026-07-12 - MINOR TEST [CBT]",
    syllabusFileName: "2026-07-12 - MINOR TEST [CBT] - Syllabus.pdf",
    syllabusFileId: "file_syl_2",
    solutionFileName: "2026-07-12 - MINOR TEST [CBT] - Question Paper & Solution.pdf",
    solutionFileId: "file_sol_2",
  },
];

describe("NeetTestPrepScheduler", () => {
  it("computes IST dates and 3-day offsets accurately regardless of host timezone", () => {
    const epoch = makeIstEpoch("2026-12-13", 9, 15);
    expect(getIstDateParts(epoch)).toEqual({ dateStr: "2026-12-13", hour: 9, minute: 15 });
    expect(addDaysToIsoDate("2026-12-13", 3)).toBe("2026-12-16");
    expect(addDaysToIsoDate("2026-12-30", 3)).toBe("2027-01-02");

    expect(isIstScheduleDue("2026-12-15", 23, "2026-12-16", 9)).toBe(false);
    expect(isIstScheduleDue("2026-12-16", 8, "2026-12-16", 9)).toBe(false);
    expect(isIstScheduleDue("2026-12-16", 9, "2026-12-16", 9)).toBe(true);
    expect(isIstScheduleDue("2026-12-17", 1, "2026-12-16", 9)).toBe(true);
  });

  it("sends Syllabus + 3-day split, Day 1-2 evening check-ins, Question Paper on Day +3, and never repeats", async () => {
    let persisted: NeetPrepCycleState | null = null;
    let clockMs = makeIstEpoch("2026-12-13", 19, 30);

    const fetchTelegramFile = vi.fn(async (_token: string, fileId: string) =>
      Buffer.from(`%PDF-1.4 mock-${fileId}`)
    );
    const sendWhatsAppPdf = vi.fn(async () => ({ success: true, message: "sent" }));
    const sendWhatsAppText = vi.fn(async () => ({ success: true, message: "sent" }));
    const createLiveTestSession = vi.fn(async (testId: string) => ({
      url: `https://example.onrender.com/neet-test/sess_${testId}`,
    }));
    const processDueLiveResults = vi.fn(async () => 0);

    const makeScheduler = () =>
      new NeetTestPrepScheduler({
        catalog: SAMPLE_CATALOG,
        now: () => clockMs,
        getToken: () => "mock_token",
        getOwnerPhone: () => "919999999999",
        isWhatsAppConnected: () => true,
        loadState: async () => persisted,
        saveState: async (s) => {
          persisted = JSON.parse(JSON.stringify(s));
        },
        fetchTelegramFile,
        extractThreeDayPlan: async (_buf, test) => buildFallbackThreeDayPlan(test),
        sendWhatsAppText,
        sendWhatsAppPdf,
        createLiveTestSession,
        processDueLiveResults,
        getStatsSummary: async () => ({ testsTaken: 0, averageMarks: 0, bestMarks: 0, averageAccuracy: 0 }),
      });

    const scheduler = makeScheduler();

    // Day 0: Sends Test 1 Syllabus + 3-day split immediately
    const r1 = await scheduler.tick();
    expect(r1).toEqual({ action: "sent_syllabus", testId: "test_1" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppPdf.mock.calls[0][3]).toContain("3-Day Split");
    expect(persisted!.nextTestDueDateIst).toBe("2026-12-16");

    // Day +1 at 20:00 IST: Sends Day 1 evening micro check-in once
    clockMs = makeIstEpoch("2026-12-14", 20, 5);
    expect(await scheduler.tick()).toEqual({ action: "sent_checkin", testId: "test_1" });
    expect(sendWhatsAppText).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppText.mock.calls[0][1]).toContain("Day 1 Check-in");
    expect(await scheduler.tick()).toEqual({ action: "waiting_test_day", testId: "test_1" });

    // Day +2 at 20:00 IST: Sends Day 2 evening micro check-in once
    clockMs = makeIstEpoch("2026-12-15", 20, 5);
    expect(await scheduler.tick()).toEqual({ action: "sent_checkin", testId: "test_1" });
    expect(sendWhatsAppText).toHaveBeenCalledTimes(2);
    expect(sendWhatsAppText.mock.calls[1][1]).toContain("Day 2 Check-in");

    // Day +3 before 09:00 AM IST: Still waiting
    clockMs = makeIstEpoch("2026-12-16", 8, 30);
    expect(await scheduler.tick()).toEqual({ action: "waiting_test_day", testId: "test_1" });

    // Day +3 at 09:00 AM IST: Sends Test 1 Question Paper + Live Link
    clockMs = makeIstEpoch("2026-12-16", 9, 0);
    const r4 = await scheduler.tick();
    expect(r4).toEqual({ action: "sent_test_paper", testId: "test_1" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(2);
    expect(sendWhatsAppPdf.mock.calls[1][3]).toContain("https://example.onrender.com/neet-test/sess_test_1");
    expect(persisted!.completedTestIds).toEqual(["test_1"]);
    expect(persisted!.nextSyllabusDueDateIst).toBe("2026-12-17");

    // Simulate Render restart
    const restarted = makeScheduler();
    clockMs = makeIstEpoch("2026-12-17", 9, 5);
    expect(await restarted.tick()).toEqual({ action: "sent_syllabus", testId: "test_2" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(3);

    clockMs = makeIstEpoch("2026-12-20", 9, 0);
    expect(await restarted.tick()).toEqual({ action: "sent_test_paper", testId: "test_2" });
    expect(persisted!.completedTestIds).toEqual(["test_1", "test_2"]);
    expect(persisted!.phase).toBe("completed_all");

    clockMs = makeIstEpoch("2026-12-25", 9, 0);
    expect(await restarted.tick()).toEqual({ action: "completed_all" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(4);
  });

  it("supports @neet Boss WhatsApp control commands (pause, resume, next, skip, status, stats)", async () => {
    let persisted: NeetPrepCycleState | null = null;
    const clockMs = makeIstEpoch("2026-12-13", 10, 0);
    const sendWhatsAppPdf = vi.fn(async () => ({ success: true, message: "sent" }));

    const scheduler = new NeetTestPrepScheduler({
      catalog: SAMPLE_CATALOG,
      now: () => clockMs,
      getToken: () => "mock_token",
      getOwnerPhone: () => "919999999999",
      isWhatsAppConnected: () => true,
      loadState: async () => persisted,
      saveState: async (s) => {
        persisted = JSON.parse(JSON.stringify(s));
      },
      fetchTelegramFile: async () => Buffer.from("%PDF-1.4 test"),
      extractThreeDayPlan: async (_buf, test) => buildFallbackThreeDayPlan(test),
      sendWhatsAppText: async () => ({ success: true, message: "ok" }),
      sendWhatsAppPdf,
      createLiveTestSession: async (testId) => ({ url: `https://example.onrender.com/neet-test/${testId}` }),
      processDueLiveResults: async () => 0,
      getStatsSummary: async () => ({ testsTaken: 2, averageMarks: 610, bestMarks: 640, averageAccuracy: 88.5 }),
    });

    const pauseRes = await scheduler.handleBossCommand("@neet pause");
    expect(pauseRes.handled).toBe(true);
    expect(persisted!.paused).toBe(true);
    expect(await scheduler.tick()).toEqual({ action: "paused" });

    const resumeRes = await scheduler.handleBossCommand("@neet resume");
    expect(resumeRes.handled).toBe(true);
    expect(persisted!.paused).toBe(false);

    // Force immediate syllabus dispatch with @neet next
    const nextRes = await scheduler.handleBossCommand("@neet next");
    expect(nextRes.replyText).toContain("sent_syllabus: test_1");

    const statusRes = await scheduler.handleBossCommand("@neet status");
    expect(statusRes.replyText).toContain("MINOR TEST 01");

    const skipRes = await scheduler.handleBossCommand("@neet skip");
    expect(skipRes.replyText).toContain("1/2 done");
    expect(persisted!.completedTestIds).toEqual(["test_1"]);

    const statsRes = await scheduler.handleBossCommand("@neet stats");
    expect(statsRes.replyText).toContain("610 / 720");
    expect(statsRes.replyText).toContain("/neet-stats");
  });

  it("does not advance state if WhatsApp send fails and retries after backoff", async () => {
    let persisted: NeetPrepCycleState | null = null;
    let clockMs = makeIstEpoch("2026-12-13", 10, 0);
    let shouldFail = true;

    const scheduler = new NeetTestPrepScheduler({
      catalog: SAMPLE_CATALOG,
      now: () => clockMs,
      getToken: () => "mock_token",
      getOwnerPhone: () => "919999999999",
      isWhatsAppConnected: () => true,
      loadState: async () => persisted,
      saveState: async (s) => {
        persisted = JSON.parse(JSON.stringify(s));
      },
      fetchTelegramFile: async () => Buffer.from("%PDF-1.4 test"),
      extractThreeDayPlan: async (_buf, test) => buildFallbackThreeDayPlan(test),
      sendWhatsAppText: async () => ({ success: true, message: "ok" }),
      sendWhatsAppPdf: async () =>
        shouldFail
          ? { success: false, message: "socket closed" }
          : { success: true, message: "ok" },
      createLiveTestSession: async (testId) => ({ url: `https://example.onrender.com/neet-test/${testId}` }),
      processDueLiveResults: async () => 0,
      getStatsSummary: async () => ({ testsTaken: 0, averageMarks: 0, bestMarks: 0, averageAccuracy: 0 }),
    });

    expect(await scheduler.tick()).toEqual({ action: "send_failed", testId: "test_1" });
    expect(persisted).toBeNull();

    clockMs += 60_000;
    expect(await scheduler.tick()).toEqual({ action: "backoff" });

    shouldFail = false;
    clockMs += 5 * 60_000;
    expect(await scheduler.tick()).toEqual({ action: "sent_syllabus", testId: "test_1" });
    expect(persisted!.activeTestId).toBe("test_1");
  });
});
