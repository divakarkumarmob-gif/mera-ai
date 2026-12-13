import { describe, it, expect, vi } from "vitest";
import {
  NeetLiveTestService,
  NeetLiveTestSession,
  RESULT_DELAY_MS,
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
    // Physics (1-45): 40 correct, 5 wrong => 160 - 5 = 155
    // Chemistry (46-90): 30 correct, 10 wrong, 5 left => 120 - 10 = 110
    // Biology (91-180): 80 correct, 0 wrong, 10 left => 320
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
    expect(report.totalMarks).toBe(150 * 4 - 15); // 585
    expect(report.subjects[0]).toMatchObject({ subject: "Physics", marks: 155, maxMarks: 180 });
    expect(report.subjects[1]).toMatchObject({ subject: "Chemistry", marks: 110, maxMarks: 180 });
    expect(report.subjects[2]).toMatchObject({ subject: "Biology", marks: 320, maxMarks: 360 });
    expect(report.wrongQuestions.length).toBe(15);
  });

  it("sanitizes invalid question numbers and choices", () => {
    const clean = sanitizeSubmittedAnswers({
      "1": 2,
      "180": 4,
      "0": 1,
      "181": 2,
      "5": 9,
      foo: "3",
    });
    expect(clean).toEqual({ "1": 2, "180": 4 });
  });

  it("hides score until 30 minutes after submit, rejects double-submit, and sends WhatsApp scorecard at +30m", async () => {
    const store = new Map<string, NeetLiveTestSession>();
    let clockMs = Date.UTC(2026, 11, 13, 14, 0, 0);
    const sendWhatsAppText = vi.fn(async () => ({ success: true, message: "sent" }));

    const testItem = ALLEN_NEET_TESTS_CATALOG[0];
    const testKey = ALLEN_NEET_ANSWER_KEYS[testItem.id];

    const service = new NeetLiveTestService({
      catalog: [testItem],
      answerKeys: { [testItem.id]: testKey },
      now: () => clockMs,
      getOwnerPhone: () => "919999999999",
      isWhatsAppConnected: () => true,
      saveSession: async (s) => {
        store.set(s.sessionId, JSON.parse(JSON.stringify(s)));
      },
      loadSession: async (id) => store.get(id) ?? null,
      loadPendingResultSessions: async () =>
        Array.from(store.values()).filter((s) => !s.resultSent),
      sendWhatsAppText,
    });

    const { session, url } = await service.createTestSession(testItem.id);
    expect(url).toContain(`/neet-test/${session.sessionId}`);

    // Before submit: no score exposed
    const viewOpen = await service.getPublicSessionView(session.sessionId);
    expect(viewOpen?.status).toBe("open");
    expect(viewOpen?.scoreReport).toBeNull();

    // Submit with 2 correct, 1 wrong
    const submitRes = await service.submitTestSession(session.sessionId, {
      "1": Number(testKey[0]),
      "2": Number(testKey[1]),
      "3": Number(testKey[2]) === 1 ? 2 : 1,
    });
    expect(submitRes.ok).toBe(true);
    expect(submitRes.resultDueAt).toBe(clockMs + RESULT_DELAY_MS);

    // Reject duplicate submit
    const dupRes = await service.submitTestSession(session.sessionId, { "1": 1 });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.status).toBe(409);

    // At +29 mins: result NOT sent yet and still hidden in public view
    clockMs += 29 * 60 * 1000;
    expect(await service.processDueResults(clockMs)).toBe(0);
    expect(sendWhatsAppText).not.toHaveBeenCalled();
    expect((await service.getPublicSessionView(session.sessionId))?.scoreReport).toBeNull();

    // At +30 mins: WhatsApp scorecard delivered once
    clockMs += 60 * 1000;
    expect(await service.processDueResults(clockMs)).toBe(1);
    expect(sendWhatsAppText).toHaveBeenCalledTimes(1);
    const waText = sendWhatsAppText.mock.calls[0][1];
    expect(waText).toContain("NEET TEST RESULT SCORECARD");
    expect(waText).toContain("*7 / 720*"); // 2*4 - 1 = 7

    // Subsequent poll does not duplicate WhatsApp message
    expect(await service.processDueResults(clockMs + 60_000)).toBe(0);
    expect(sendWhatsAppText).toHaveBeenCalledTimes(1);

    // Public view now reveals scorecard too
    const finalView = await service.getPublicSessionView(session.sessionId);
    expect(finalView?.resultSent).toBe(true);
    expect(finalView?.scoreReport?.totalMarks).toBe(7);
  });
});
