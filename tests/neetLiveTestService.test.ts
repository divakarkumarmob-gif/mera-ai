import { describe, it, expect, vi } from "vitest";
import {
  NeetLiveTestService,
  NeetLiveTestSession,
  NeetMistakeVaultEntry,
  RESULT_DELAY_MS,
  MISTAKE_DRILL_DELAY_MS,
  scoreNeetAnswers,
  sanitizeSubmittedAnswers,
} from "../src/services/neetLiveTestService";
import { ALLEN_NEET_TESTS_CATALOG } from "../src/services/allenNeetTestsCatalog";
import { ALLEN_NEET_ANSWER_KEYS } from "../src/services/allenNeetAnswerKeys";

describe("NeetLiveTestService", () => {
  it("contains valid 180-question answer keys for all 23 Allen NEET tests", () => {
    expect(ALLEN_NEET_TESTS_CATALOG.length).toBe(23);
    for (const test of ALLEN_NEET_TESTS_CATALOG) {
      const key = ALLEN_NEET_ANSWER_KEYS[test.id];
      expect(key, `Missing answer key for ${test.id}`).toBeDefined();
      expect(key).toMatch(/^[1-4]{180}$/);
    }
  });

  it("scores NEET answers accurately (+4 correct, -1 wrong, 0 unattempted, max 720)", () => {
    const key = "1".repeat(180);
    const answers: Record<string, number> = {};
    for (let q = 1; q <= 40; q++) answers[String(q)] = 1;
    for (let q = 41; q <= 45; q++) answers[String(q)] = 2;
    for (let q = 46; q <= 75; q++) answers[String(q)] = 1;
    for (let q = 76; q <= 85; q++) answers[String(q)] = 3;
    for (let q = 91; q <= 170; q++) answers[String(q)] = 1;

    const report = scoreNeetAnswers(key, answers);
    expect(report.totalQuestions).toBe(180);
    expect(report.maxMarks).toBe(720);
    expect(report.correct).toBe(150);
    expect(report.wrong).toBe(15);
    expect(report.unattempted).toBe(15);
    expect(report.totalMarks).toBe(585);
    expect(report.subjects[0]).toMatchObject({ subject: "Physics", marks: 155, maxMarks: 180 });
    expect(report.subjects[1]).toMatchObject({ subject: "Chemistry", marks: 110, maxMarks: 180 });
    expect(report.subjects[2]).toMatchObject({ subject: "Biology", marks: 320, maxMarks: 360 });
    expect(report.wrongQuestions.length).toBe(15);
  });

  it("sanitizes invalid question numbers and choices", () => {
    expect(
      sanitizeSubmittedAnswers({ "1": 2, "180": 4, "0": 1, "181": 2, "5": 9, foo: "3" })
    ).toEqual({ "1": 2, "180": 4 });
  });

  it("tracks time spent, delivers 30-min scorecard + trend + 7-day mistake vault drill, and builds /neet-stats", async () => {
    const store = new Map<string, NeetLiveTestSession>();
    const vaultStore = new Map<string, NeetMistakeVaultEntry>();
    let clockMs = Date.UTC(2026, 11, 13, 14, 0, 0);
    const sendWhatsAppText = vi.fn(async () => ({ success: true, message: "sent" }));

    const test1 = ALLEN_NEET_TESTS_CATALOG[0];
    const key1 = ALLEN_NEET_ANSWER_KEYS[test1.id];
    const test2 = ALLEN_NEET_TESTS_CATALOG[1];
    const key2 = ALLEN_NEET_ANSWER_KEYS[test2.id];

    const service = new NeetLiveTestService({
      catalog: [test1, test2],
      answerKeys: { [test1.id]: key1, [test2.id]: key2 },
      now: () => clockMs,
      getOwnerPhone: () => "919999999999",
      isWhatsAppConnected: () => true,
      saveSession: async (s) => {
        store.set(s.sessionId, JSON.parse(JSON.stringify(s)));
      },
      loadSession: async (id) => store.get(id) ?? null,
      loadPendingResultSessions: async () =>
        Array.from(store.values()).filter((s) => !s.resultSent),
      loadSubmittedSessions: async () =>
        Array.from(store.values()).filter((s) => s.status === "submitted"),
      saveMistakeVaultEntry: async (e) => {
        vaultStore.set(e.sessionId, JSON.parse(JSON.stringify(e)));
      },
      loadPendingMistakeVault: async () =>
        Array.from(vaultStore.values()).filter((e) => !e.sent),
      sendWhatsAppText,
    });

    const { session: s1, url } = await service.createTestSession(test1.id);
    expect(url).toContain(`/neet-test/${s1.sessionId}`);

    const sub1 = await service.submitTestSession(
      s1.sessionId,
      {
        "1": Number(key1[0]),
        "2": Number(key1[1]),
        "3": Number(key1[2]) === 1 ? 2 : 1,
      },
      { timeSpentSeconds: { Physics: 2400, Chemistry: 1800, Biology: 3600 }, autoSubmitted: true }
    );
    expect(sub1.ok).toBe(true);
    expect(sub1.resultDueAt).toBe(clockMs + RESULT_DELAY_MS);
    expect(vaultStore.get(s1.sessionId)?.wrongQuestions.length).toBe(1);

    // Reject duplicate submit
    const dupRes = await service.submitTestSession(s1.sessionId, { "1": 1 });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.status).toBe(409);

    // At +29 mins: result NOT sent yet
    clockMs += 29 * 60 * 1000;
    expect(await service.processDueResults(clockMs)).toBe(0);

    // At +30 mins: WhatsApp scorecard delivered once
    clockMs += 60 * 1000;
    expect(await service.processDueResults(clockMs)).toBe(1);
    expect(sendWhatsAppText.mock.calls[0][1]).toContain("*7 / 720*");
    expect(sendWhatsAppText.mock.calls[0][1]).toContain("Phy 40m | Chem 30m | Bio 60m");
    expect(sendWhatsAppText.mock.calls[0][1]).toContain("Auto-Submitted at 3h");

    // Second test improves score (+5 marks) -> trend line appears
    const { session: s2 } = await service.createTestSession(test2.id);
    await service.submitTestSession(s2.sessionId, {
      "1": Number(key2[0]),
      "2": Number(key2[1]),
      "3": Number(key2[2]),
    });
    clockMs += RESULT_DELAY_MS;
    expect(await service.processDueResults(clockMs)).toBe(1);
    expect(sendWhatsAppText.mock.calls[1][1]).toContain("*Trend vs Last Test:* *+5 marks*");

    // Advance 7 days from Test 1 submission -> 7-day Mistake Vault Drill triggers once
    clockMs = (s1.submittedAt || clockMs) + MISTAKE_DRILL_DELAY_MS + 1000;
    expect(await service.processDueResults(clockMs)).toBe(1);
    expect(sendWhatsAppText.mock.calls[2][1]).toContain("7-DAY MISTAKE VAULT REVISION DRILL");
    expect(await service.processDueResults(clockMs + 60_000)).toBe(0);

    // Stats dashboard snapshot & HTML render cleanly
    const stats = await service.getStatsSnapshot();
    expect(stats.testsTaken).toBe(2);
    expect(stats.bestMarks).toBe(12);
    const dashHtml = service.renderStatsDashboardHtml(stats);
    expect(dashHtml).toContain("NEET Prep Analytics");
    expect(dashHtml).toContain("12/720");
  });
});
