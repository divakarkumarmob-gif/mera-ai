import { describe, it, expect, vi } from "vitest";
import {
  NeetTestPrepScheduler,
  NeetTestCatalogItem,
  NeetPrepCycleState,
  getIstDateParts,
  addDaysToIsoDate,
  isIstScheduleDue,
} from "../src/services/neetTestPrepScheduler";

function makeIstEpoch(isoDate: string, hour: number, minute = 0): number {
  const [y, m, d] = isoDate.split("-").map((n) => parseInt(n, 10));
  // IST = UTC + 5:30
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

  it("sends Syllabus on Day 0, waits 3 days, sends Question Paper on Day +3, advances without repeating", async () => {
    let persisted: NeetPrepCycleState | null = null;
    let clockMs = makeIstEpoch("2026-12-13", 19, 30);

    const fetchTelegramFile = vi.fn(async (_token: string, fileId: string) =>
      Buffer.from(`%PDF-1.4 mock-${fileId}`)
    );
    const sendWhatsAppPdf = vi.fn(async () => ({ success: true, message: "sent" }));
    const createLiveTestSession = vi.fn(async (testId: string) => ({
      url: `https://example.onrender.com/neet-test/sess_${testId}`,
    }));
    const processDueLiveResults = vi.fn(async () => 0);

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
      fetchTelegramFile,
      sendWhatsAppPdf,
      createLiveTestSession,
      processDueLiveResults,
    });

    // Day 0: Sends Test 1 Syllabus immediately
    const r1 = await scheduler.tick();
    expect(r1).toEqual({ action: "sent_syllabus", testId: "test_1" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(1);
    expect(sendWhatsAppPdf.mock.calls[0][2]).toBe(SAMPLE_CATALOG[0].syllabusFileName);
    expect(persisted!.nextTestDueDateIst).toBe("2026-12-16");
    expect(persisted!.completedTestIds).toEqual([]);

    // Day +2: Still waiting
    clockMs = makeIstEpoch("2026-12-15", 10, 0);
    const r2 = await scheduler.tick();
    expect(r2).toEqual({ action: "waiting_test_day", testId: "test_1" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(1);

    // Day +3 before 09:00 AM IST: Still waiting
    clockMs = makeIstEpoch("2026-12-16", 8, 30);
    const r3 = await scheduler.tick();
    expect(r3).toEqual({ action: "waiting_test_day", testId: "test_1" });

    // Day +3 at 09:00 AM IST: Sends Test 1 Question Paper & Solution PDF
    clockMs = makeIstEpoch("2026-12-16", 9, 0);
    const r4 = await scheduler.tick();
    expect(r4).toEqual({ action: "sent_test_paper", testId: "test_1" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(2);
    expect(sendWhatsAppPdf.mock.calls[1][2]).toBe(SAMPLE_CATALOG[0].solutionFileName);
    expect(sendWhatsAppPdf.mock.calls[1][3]).toContain("https://example.onrender.com/neet-test/sess_test_1");
    expect(persisted!.completedTestIds).toEqual(["test_1"]);
    expect(persisted!.nextSyllabusDueDateIst).toBe("2026-12-17");

    // Same day (Day +3 afternoon): waits until next morning for Test 2 Syllabus
    clockMs = makeIstEpoch("2026-12-16", 15, 0);
    expect(await scheduler.tick()).toEqual({ action: "waiting_next_syllabus_day" });

    // Simulate Render restart (new scheduler instance loading persisted DB state)
    const restarted = new NeetTestPrepScheduler({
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
      sendWhatsAppPdf,
      createLiveTestSession,
      processDueLiveResults,
    });

    // Day +4 at 09:00 AM IST: Sends Test 2 Syllabus (never repeats test_1)
    clockMs = makeIstEpoch("2026-12-17", 9, 5);
    const r5 = await restarted.tick();
    expect(r5).toEqual({ action: "sent_syllabus", testId: "test_2" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(3);
    expect(sendWhatsAppPdf.mock.calls[2][2]).toBe(SAMPLE_CATALOG[1].syllabusFileName);

    // Day +7: Sends Test 2 Question Paper -> marks all completed
    clockMs = makeIstEpoch("2026-12-20", 9, 0);
    const r6 = await restarted.tick();
    expect(r6).toEqual({ action: "sent_test_paper", testId: "test_2" });
    expect(persisted!.completedTestIds).toEqual(["test_1", "test_2"]);
    expect(persisted!.phase).toBe("completed_all");

    // Subsequent ticks never re-send anything
    clockMs = makeIstEpoch("2026-12-25", 9, 0);
    expect(await restarted.tick()).toEqual({ action: "completed_all" });
    expect(sendWhatsAppPdf).toHaveBeenCalledTimes(4);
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
      sendWhatsAppPdf: async () =>
        shouldFail
          ? { success: false, message: "socket closed" }
          : { success: true, message: "ok" },
      createLiveTestSession: async (testId) => ({ url: `https://example.onrender.com/neet-test/${testId}` }),
      processDueLiveResults: async () => 0,
    });

    const failRes = await scheduler.tick();
    expect(failRes).toEqual({ action: "send_failed", testId: "test_1" });
    expect(persisted).toBeNull();

    // Immediate retry hits 5-min backoff
    clockMs += 60_000;
    expect(await scheduler.tick()).toEqual({ action: "backoff" });

    // After 5 mins, recovers and sends Test 1 Syllabus
    shouldFail = false;
    clockMs += 5 * 60_000;
    expect(await scheduler.tick()).toEqual({ action: "sent_syllabus", testId: "test_1" });
    expect(persisted!.activeTestId).toBe("test_1");
  });
});
