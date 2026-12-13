/**
 * NEET Live OMR Test Service, 30-Minute Result Dispatcher, Mistake Vault & Stats Dashboard
 *
 * Features:
 *  - Generates an unguessable live OMR test link for each NEET test sent to Boss.
 *  - Mobile-friendly 180-question NEET OMR UI with strict persistent 180-min timer,
 *    auto-submit at 00:00:00, and per-subject time-spent tracking.
 *  - Server-side official NEET UG marking (+4 / -1 / 0, max 720).
 *  - Delivers WhatsApp Scorecard 30 mins after submission with trend vs previous test.
 *  - Persists wrong questions in a Mistake Vault and sends a 7-day revision drill.
 *  - Renders `/neet-stats` interactive SVG trend dashboard.
 */

import crypto from "node:crypto";
import { db } from "./firebaseAdmin";
import { accurateTimeService } from "./accurateTimeService";
import { formatIstTime } from "./crossChannelNotifyService";
import { whatsappBotService } from "./whatsappBotService";
import { ALLEN_NEET_TESTS_CATALOG } from "./allenNeetTestsCatalog";
import { ALLEN_NEET_ANSWER_KEYS } from "./allenNeetAnswerKeys";
import type { NeetTestCatalogItem } from "./neetTestPrepScheduler";

export const RESULT_DELAY_MS = 30 * 60 * 1000;
export const MISTAKE_DRILL_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
const SESSIONS_COLLECTION = "neet_test_sessions";
const MISTAKE_VAULT_COLLECTION = "neet_mistake_vault";
const TOTAL_QUESTIONS = 180;
const EXAM_DURATION_SECONDS = 180 * 60;

export interface SubjectScoreBreakdown {
  subject: "Physics" | "Chemistry" | "Biology";
  range: string;
  totalQuestions: number;
  maxMarks: number;
  correct: number;
  wrong: number;
  unattempted: number;
  marks: number;
}

export interface WrongQuestionDetail {
  q: number;
  marked: number;
  correct: number;
}

export interface SubjectTimeSpent {
  Physics: number;
  Chemistry: number;
  Biology: number;
}

export interface NeetScoreReport {
  totalQuestions: number;
  maxMarks: number;
  totalMarks: number;
  correct: number;
  wrong: number;
  unattempted: number;
  accuracyPercent: number;
  subjects: SubjectScoreBreakdown[];
  wrongQuestions: WrongQuestionDetail[];
}

export interface NeetLiveTestSession {
  sessionId: string;
  testId: string;
  title: string;
  date: string;
  mode: string;
  status: "open" | "submitted";
  createdAt: number;
  submittedAt: number | null;
  resultDueAt: number | null;
  resultSent: boolean;
  resultSentAt: number | null;
  autoSubmitted?: boolean;
  timeSpentSeconds?: SubjectTimeSpent;
  answers: Record<string, number>;
  scoreReport: NeetScoreReport | null;
}

export interface NeetMistakeVaultEntry {
  sessionId: string;
  testId: string;
  title: string;
  date: string;
  wrongQuestions: WrongQuestionDetail[];
  unattemptedCount: number;
  createdAt: number;
  dueAt: number;
  sent: boolean;
  sentAt: number | null;
}

export interface NeetStatsSnapshot {
  testsTaken: number;
  averageMarks: number;
  bestMarks: number;
  averageAccuracy: number;
  subjectAverages: Array<{ subject: "Physics" | "Chemistry" | "Biology"; avgMarks: number; maxMarks: number }>;
  history: Array<{
    sessionId: string;
    testId: string;
    title: string;
    date: string;
    totalMarks: number;
    maxMarks: number;
    accuracyPercent: number;
    submittedAt: number;
    timeSpentSeconds?: SubjectTimeSpent;
  }>;
  pendingMistakeVaultCount: number;
}

export interface NeetLiveTestDeps {
  catalog: NeetTestCatalogItem[];
  answerKeys: Record<string, string>;
  now: () => number;
  getOwnerPhone: () => string;
  isWhatsAppConnected: () => boolean;
  saveSession: (session: NeetLiveTestSession) => Promise<void>;
  loadSession: (sessionId: string) => Promise<NeetLiveTestSession | null>;
  loadPendingResultSessions: () => Promise<NeetLiveTestSession[]>;
  loadSubmittedSessions: () => Promise<NeetLiveTestSession[]>;
  saveMistakeVaultEntry: (entry: NeetMistakeVaultEntry) => Promise<void>;
  loadPendingMistakeVault: () => Promise<NeetMistakeVaultEntry[]>;
  sendWhatsAppText: (phone: string, text: string) => Promise<{ success: boolean; message: string }>;
}

export function getPublicBackendBaseUrl(): string {
  const raw =
    process.env.PUBLIC_BACKEND_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    process.env.VITE_BACKEND_URL ||
    "https://mera-ai-3496.onrender.com";
  return raw.trim().replace(/\/+$/, "");
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getSubjectForQuestion(q: number): "Physics" | "Chemistry" | "Biology" {
  if (q <= 45) return "Physics";
  if (q <= 90) return "Chemistry";
  return "Biology";
}

function formatDurationMinutes(sec: number): string {
  const mins = Math.round(Math.max(0, sec) / 60);
  return `${mins}m`;
}

export function sanitizeSubmittedAnswers(raw: unknown): Record<string, number> {
  const clean: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;

  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const qNum = Number(k);
    const choice = Number(v);
    if (
      Number.isInteger(qNum) &&
      qNum >= 1 &&
      qNum <= TOTAL_QUESTIONS &&
      Number.isInteger(choice) &&
      choice >= 1 &&
      choice <= 4
    ) {
      clean[String(qNum)] = choice;
    }
  }
  return clean;
}

export function sanitizeTimeSpent(raw: unknown): SubjectTimeSpent | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const clamp = (val: unknown) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(EXAM_DURATION_SECONDS, Math.round(n));
  };
  return {
    Physics: clamp(r.Physics),
    Chemistry: clamp(r.Chemistry),
    Biology: clamp(r.Biology),
  };
}

export function scoreNeetAnswers(
  answerKey: string,
  submittedAnswers: Record<string, number>
): NeetScoreReport {
  if (!/^[1-4]{180}$/.test(answerKey)) {
    throw new Error("Invalid 180-question NEET answer key");
  }

  const subjectMap: Record<"Physics" | "Chemistry" | "Biology", SubjectScoreBreakdown> = {
    Physics: {
      subject: "Physics",
      range: "Q1–45",
      totalQuestions: 45,
      maxMarks: 180,
      correct: 0,
      wrong: 0,
      unattempted: 0,
      marks: 0,
    },
    Chemistry: {
      subject: "Chemistry",
      range: "Q46–90",
      totalQuestions: 45,
      maxMarks: 180,
      correct: 0,
      wrong: 0,
      unattempted: 0,
      marks: 0,
    },
    Biology: {
      subject: "Biology",
      range: "Q91–180",
      totalQuestions: 90,
      maxMarks: 360,
      correct: 0,
      wrong: 0,
      unattempted: 0,
      marks: 0,
    },
  };

  const wrongQuestions: WrongQuestionDetail[] = [];
  let correct = 0;
  let wrong = 0;
  let unattempted = 0;

  for (let q = 1; q <= TOTAL_QUESTIONS; q++) {
    const subj = subjectMap[getSubjectForQuestion(q)];
    const expected = Number(answerKey[q - 1]);
    const marked = submittedAnswers[String(q)];

    if (!marked) {
      unattempted++;
      subj.unattempted++;
    } else if (marked === expected) {
      correct++;
      subj.correct++;
      subj.marks += 4;
    } else {
      wrong++;
      subj.wrong++;
      subj.marks -= 1;
      wrongQuestions.push({ q, marked, correct: expected });
    }
  }

  const totalMarks = correct * 4 - wrong;
  const attempted = correct + wrong;
  const accuracyPercent = attempted > 0 ? Math.round((correct / attempted) * 1000) / 10 : 0;

  return {
    totalQuestions: TOTAL_QUESTIONS,
    maxMarks: TOTAL_QUESTIONS * 4,
    totalMarks,
    correct,
    wrong,
    unattempted,
    accuracyPercent,
    subjects: [subjectMap.Physics, subjectMap.Chemistry, subjectMap.Biology],
    wrongQuestions,
  };
}

export function formatNeetWhatsAppScorecard(
  session: NeetLiveTestSession,
  previousReport?: { prevMarks?: number; averageMarks?: number; statsUrl?: string }
): string {
  const report = session.scoreReport;
  if (!report) return "";

  const subjectLines = report.subjects
    .map(
      (s) =>
        `• *${s.subject}* (${s.range}): *${s.marks}/${s.maxMarks}* _(✅${s.correct} ❌${s.wrong} ⚪${s.unattempted})_`
    )
    .join("\n");

  const wrongPreview = report.wrongQuestions
    .slice(0, 20)
    .map((w) => `Q${w.q}(${w.marked}→${w.correct})`)
    .join(", ");
  const extraWrong =
    report.wrongQuestions.length > 20 ? ` +${report.wrongQuestions.length - 20} more` : "";

  let trendLine = "";
  if (typeof previousReport?.prevMarks === "number") {
    const delta = report.totalMarks - previousReport.prevMarks;
    const deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
    const emoji = delta > 0 ? "📈" : delta < 0 ? "📉" : "➡️";
    trendLine = `\n${emoji} *Trend vs Last Test:* *${deltaStr} marks* (Avg: ${previousReport.averageMarks ?? report.totalMarks}/720)`;
  }

  const timeLine = session.timeSpentSeconds
    ? `\n⏱️ *Time Split:* Phy ${formatDurationMinutes(session.timeSpentSeconds.Physics)} | Chem ${formatDurationMinutes(session.timeSpentSeconds.Chemistry)} | Bio ${formatDurationMinutes(session.timeSpentSeconds.Biology)}`
    : "";

  const statsFooter = previousReport?.statsUrl
    ? `\n📊 *Full Score Graph:* ${previousReport.statsUrl}`
    : "";

  return (
    `📊 *NEET TEST RESULT SCORECARD* 🎯\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📝 *Test:* ${session.title} _(${session.date} | ${session.mode})_\n` +
    `🏆 *Total Score:* *${report.totalMarks} / ${report.maxMarks}*${session.autoSubmitted ? " _(Auto-Submitted at 3h)_" : ""}\n` +
    `🎯 *Accuracy:* *${report.accuracyPercent}%* _(Attempted: ${report.correct + report.wrong}/${report.totalQuestions})_\n` +
    `✅ Correct: *${report.correct}* (+${report.correct * 4})  |  ❌ Wrong: *${report.wrong}* (-${report.wrong})  |  ⚪ Left: *${report.unattempted}*` +
    trendLine +
    timeLine +
    `\n\n📚 *Subject-wise Breakdown:*\n${subjectLines}\n` +
    (report.wrongQuestions.length > 0
      ? `\n🔍 *Mistakes Review (Marked→Correct):*\n${wrongPreview}${extraWrong}\n_(Saved to Mistake Vault — 7 din baad revision drill aayega!)_\n`
      : `\n🌟 *Zero Mistakes! Perfect Accuracy!* 🔥\n`) +
    statsFooter +
    `\n💡 _Marking Scheme: +4 Correct | -1 Wrong | 0 Unattempted_`
  );
}

export function formatMistakeDrillMessage(entry: NeetMistakeVaultEntry): string {
  const bySubject = {
    Physics: [] as WrongQuestionDetail[],
    Chemistry: [] as WrongQuestionDetail[],
    Biology: [] as WrongQuestionDetail[],
  };
  for (const w of entry.wrongQuestions) {
    bySubject[getSubjectForQuestion(w.q)].push(w);
  }

  const lines: string[] = [];
  for (const subj of ["Physics", "Chemistry", "Biology"] as const) {
    const items = bySubject[subj];
    if (items.length === 0) continue;
    const preview = items
      .slice(0, 15)
      .map((w) => `Q${w.q}(${w.marked}→${w.correct})`)
      .join(", ");
    const more = items.length > 15 ? ` +${items.length - 15} more` : "";
    lines.push(`• *${subj} (${items.length}):* ${preview}${more}`);
  }

  return (
    `🔁 *NEET 7-DAY MISTAKE VAULT REVISION DRILL* 🧠\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📝 *Test:* ${entry.title} _(${entry.date})_\n` +
    `Total Weak Questions: *${entry.wrongQuestions.length}* (Left: ${entry.unattemptedCount})\n\n` +
    `${lines.join("\n")}\n\n` +
    `📌 *Task:* Telegram group ya WhatsApp PDF khol kar aaj in ${entry.wrongQuestions.length} wrong questions ko bina solution dekhe dubara solve karein! 💪`
  );
}

export class NeetLiveTestService {
  private readonly sessionCache = new Map<string, NeetLiveTestSession>();
  private readonly mistakeVaultCache = new Map<string, NeetMistakeVaultEntry>();
  private hasLoadedFromDb = false;
  private isProcessingResults = false;
  private readonly deps: NeetLiveTestDeps;

  constructor(customDeps?: Partial<NeetLiveTestDeps>) {
    this.deps = {
      catalog: ALLEN_NEET_TESTS_CATALOG,
      answerKeys: ALLEN_NEET_ANSWER_KEYS,
      now: () => accurateTimeService.now().getTime(),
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
      saveSession: async (session) => {
        await db.collection(SESSIONS_COLLECTION).doc(session.sessionId).set(session, { merge: false });
      },
      loadSession: async (sessionId) => {
        const snap = await db.collection(SESSIONS_COLLECTION).doc(sessionId).get();
        return snap.exists ? ((snap.data() as any) as NeetLiveTestSession) : null;
      },
      loadPendingResultSessions: async () => {
        const snap = await db
          .collection(SESSIONS_COLLECTION)
          .where("resultSent", "==", false)
          .get();
        if (snap.empty) return [];
        return snap.docs.map((d) => d.data() as NeetLiveTestSession);
      },
      loadSubmittedSessions: async () => {
        const snap = await db
          .collection(SESSIONS_COLLECTION)
          .where("status", "==", "submitted")
          .get();
        if (snap.empty) return [];
        return snap.docs.map((d) => d.data() as NeetLiveTestSession);
      },
      saveMistakeVaultEntry: async (entry) => {
        await db.collection(MISTAKE_VAULT_COLLECTION).doc(entry.sessionId).set(entry, { merge: false });
      },
      loadPendingMistakeVault: async () => {
        const snap = await db
          .collection(MISTAKE_VAULT_COLLECTION)
          .where("sent", "==", false)
          .get();
        if (snap.empty) return [];
        return snap.docs.map((d) => d.data() as NeetMistakeVaultEntry);
      },
      sendWhatsAppText: (phone, text) => whatsappBotService.sendMessage(phone, text),
      ...customDeps,
    };
  }

  private async ensureDbLoaded(): Promise<void> {
    if (this.hasLoadedFromDb) return;
    try {
      const [pending, submitted, mistakes] = await Promise.all([
        this.deps.loadPendingResultSessions(),
        this.deps.loadSubmittedSessions(),
        this.deps.loadPendingMistakeVault(),
      ]);
      for (const s of [...submitted, ...pending]) {
        if (s?.sessionId) this.sessionCache.set(s.sessionId, s);
      }
      for (const m of mistakes) {
        if (m?.sessionId) this.mistakeVaultCache.set(m.sessionId, m);
      }
      this.hasLoadedFromDb = true;
    } catch (err) {
      console.warn("[NeetLiveTest] Failed to preload DB state:", err);
    }
  }

  public async createTestSession(testId: string): Promise<{ session: NeetLiveTestSession; url: string }> {
    const test = this.deps.catalog.find((t) => t.id === testId);
    if (!test) {
      throw new Error(`Unknown NEET test id: ${testId}`);
    }
    if (!this.deps.answerKeys[test.id]) {
      throw new Error(`Missing answer key for NEET test id: ${testId}`);
    }

    const nowMs = this.deps.now();
    const sessionId = crypto.randomBytes(24).toString("hex");
    const session: NeetLiveTestSession = {
      sessionId,
      testId: test.id,
      title: test.title,
      date: test.date,
      mode: test.mode,
      status: "open",
      createdAt: nowMs,
      submittedAt: null,
      resultDueAt: null,
      resultSent: false,
      resultSentAt: null,
      answers: {},
      scoreReport: null,
    };

    this.sessionCache.set(sessionId, session);
    await this.deps.saveSession(session);
    const url = `${getPublicBackendBaseUrl()}/neet-test/${sessionId}`;
    return { session, url };
  }

  public async getSession(sessionId: string): Promise<NeetLiveTestSession | null> {
    if (!/^[a-f0-9]{16,64}$/i.test(sessionId)) return null;
    const cached = this.sessionCache.get(sessionId);
    if (cached) return cached;
    try {
      const loaded = await this.deps.loadSession(sessionId);
      if (loaded) {
        this.sessionCache.set(sessionId, loaded);
      }
      return loaded;
    } catch {
      return null;
    }
  }

  public async getPublicSessionView(sessionId: string) {
    const session = await this.getSession(sessionId);
    if (!session) return null;

    const nowMs = this.deps.now();
    const canRevealScore =
      session.status === "submitted" &&
      (session.resultSent || (session.resultDueAt !== null && nowMs >= session.resultDueAt));

    return {
      sessionId: session.sessionId,
      testId: session.testId,
      title: session.title,
      date: session.date,
      mode: session.mode,
      status: session.status,
      totalQuestions: TOTAL_QUESTIONS,
      maxMarks: TOTAL_QUESTIONS * 4,
      durationMinutes: 180,
      submittedAt: session.submittedAt,
      resultDueAt: session.resultDueAt,
      resultDueIst: session.resultDueAt ? formatIstTime(session.resultDueAt) : null,
      resultSent: session.resultSent,
      autoSubmitted: Boolean(session.autoSubmitted),
      timeSpentSeconds: session.timeSpentSeconds || null,
      scoreReport: canRevealScore ? session.scoreReport : null,
    };
  }

  public async submitTestSession(
    sessionId: string,
    rawAnswers: unknown,
    options?: { timeSpentSeconds?: unknown; autoSubmitted?: unknown }
  ): Promise<{ ok: boolean; status: number; error?: string; resultDueAt?: number; resultDueIst?: string }> {
    const session = await this.getSession(sessionId);
    if (!session) {
      return { ok: false, status: 404, error: "Invalid or expired test session link." };
    }
    if (session.status === "submitted") {
      return { ok: false, status: 409, error: "This test has already been submitted." };
    }

    const answerKey = this.deps.answerKeys[session.testId];
    if (!answerKey) {
      return { ok: false, status: 500, error: "Answer key unavailable for this test." };
    }

    const cleanAnswers = sanitizeSubmittedAnswers(rawAnswers);
    const cleanTimeSpent = sanitizeTimeSpent(options?.timeSpentSeconds);
    const scoreReport = scoreNeetAnswers(answerKey, cleanAnswers);
    const nowMs = this.deps.now();
    const resultDueAt = nowMs + RESULT_DELAY_MS;

    const updated: NeetLiveTestSession = {
      ...session,
      status: "submitted",
      submittedAt: nowMs,
      resultDueAt,
      resultSent: false,
      autoSubmitted: Boolean(options?.autoSubmitted),
      ...(cleanTimeSpent ? { timeSpentSeconds: cleanTimeSpent } : {}),
      answers: cleanAnswers,
      scoreReport,
    };

    this.sessionCache.set(sessionId, updated);
    await this.deps.saveSession(updated);

    if (scoreReport.wrongQuestions.length > 0) {
      const vaultEntry: NeetMistakeVaultEntry = {
        sessionId: updated.sessionId,
        testId: updated.testId,
        title: updated.title,
        date: updated.date,
        wrongQuestions: scoreReport.wrongQuestions,
        unattemptedCount: scoreReport.unattempted,
        createdAt: nowMs,
        dueAt: nowMs + MISTAKE_DRILL_DELAY_MS,
        sent: false,
        sentAt: null,
      };
      this.mistakeVaultCache.set(vaultEntry.sessionId, vaultEntry);
      try {
        await this.deps.saveMistakeVaultEntry(vaultEntry);
      } catch (err) {
        console.warn("[NeetLiveTest] Failed to save mistake vault entry:", err);
      }
    }

    return {
      ok: true,
      status: 200,
      resultDueAt,
      resultDueIst: formatIstTime(resultDueAt),
    };
  }

  public async getStatsSnapshot(): Promise<NeetStatsSnapshot> {
    await this.ensureDbLoaded();
    const submitted = Array.from(this.sessionCache.values())
      .filter((s) => s.status === "submitted" && s.scoreReport)
      .sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));

    const history = submitted.map((s) => ({
      sessionId: s.sessionId,
      testId: s.testId,
      title: s.title,
      date: s.date,
      totalMarks: s.scoreReport!.totalMarks,
      maxMarks: s.scoreReport!.maxMarks,
      accuracyPercent: s.scoreReport!.accuracyPercent,
      submittedAt: s.submittedAt || s.createdAt,
      timeSpentSeconds: s.timeSpentSeconds,
    }));

    const testsTaken = history.length;
    const averageMarks =
      testsTaken > 0 ? Math.round(history.reduce((sum, h) => sum + h.totalMarks, 0) / testsTaken) : 0;
    const bestMarks = testsTaken > 0 ? Math.max(...history.map((h) => h.totalMarks)) : 0;
    const averageAccuracy =
      testsTaken > 0
        ? Math.round((history.reduce((sum, h) => sum + h.accuracyPercent, 0) / testsTaken) * 10) / 10
        : 0;

    const subjectAverages = (["Physics", "Chemistry", "Biology"] as const).map((subj, idx) => {
      const maxMarks = subj === "Biology" ? 360 : 180;
      const avgMarks =
        testsTaken > 0
          ? Math.round(
              submitted.reduce((sum, s) => sum + (s.scoreReport!.subjects[idx]?.marks || 0), 0) / testsTaken
            )
          : 0;
      return { subject: subj, avgMarks, maxMarks };
    });

    const pendingMistakeVaultCount = Array.from(this.mistakeVaultCache.values()).filter(
      (m) => !m.sent
    ).length;

    return {
      testsTaken,
      averageMarks,
      bestMarks,
      averageAccuracy,
      subjectAverages,
      history,
      pendingMistakeVaultCount,
    };
  }

  public async processDueResults(nowMs: number = this.deps.now()): Promise<number> {
    if (this.isProcessingResults) return 0;
    const ownerPhone = this.deps.getOwnerPhone();
    if (!ownerPhone || !this.deps.isWhatsAppConnected()) return 0;

    this.isProcessingResults = true;
    let sentCount = 0;
    try {
      await this.ensureDbLoaded();

      // Prior submitted & already-sent sessions for score-trend calculation
      const priorSent = Array.from(this.sessionCache.values())
        .filter((s) => s.status === "submitted" && s.resultSent && s.scoreReport)
        .sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0));

      for (const session of this.sessionCache.values()) {
        if (
          session.status === "submitted" &&
          !session.resultSent &&
          session.resultDueAt !== null &&
          nowMs >= session.resultDueAt &&
          session.scoreReport
        ) {
          const prevSession = priorSent.length > 0 ? priorSent[priorSent.length - 1] : undefined;
          const allSoFar = [...priorSent, session];
          const avgMarks = Math.round(
            allSoFar.reduce((sum, s) => sum + (s.scoreReport?.totalMarks || 0), 0) / allSoFar.length
          );
          const statsUrl = `${getPublicBackendBaseUrl()}/neet-stats`;

          const message = formatNeetWhatsAppScorecard(session, {
            prevMarks: prevSession?.scoreReport?.totalMarks,
            averageMarks: avgMarks,
            statsUrl,
          });
          const res = await this.deps.sendWhatsAppText(ownerPhone, message);
          if (res.success) {
            const finalized: NeetLiveTestSession = {
              ...session,
              resultSent: true,
              resultSentAt: nowMs,
            };
            this.sessionCache.set(session.sessionId, finalized);
            await this.deps.saveSession(finalized);
            priorSent.push(finalized);
            sentCount++;
            console.log(`[NeetLiveTest] Delivered 30-min WhatsApp scorecard for ${session.title}`);
          } else {
            console.warn(`[NeetLiveTest] WhatsApp scorecard delivery failed: ${res.message}`);
          }
        }
      }

      // Process 7-day Mistake Vault Revision Drills
      for (const entry of this.mistakeVaultCache.values()) {
        if (!entry.sent && nowMs >= entry.dueAt && entry.wrongQuestions.length > 0) {
          const drillMsg = formatMistakeDrillMessage(entry);
          const res = await this.deps.sendWhatsAppText(ownerPhone, drillMsg);
          if (res.success) {
            const updatedEntry: NeetMistakeVaultEntry = {
              ...entry,
              sent: true,
              sentAt: nowMs,
            };
            this.mistakeVaultCache.set(entry.sessionId, updatedEntry);
            await this.deps.saveMistakeVaultEntry(updatedEntry);
            sentCount++;
            console.log(`[NeetLiveTest] Delivered 7-day mistake drill for ${entry.title}`);
          }
        }
      }

      return sentCount;
    } finally {
      this.isProcessingResults = false;
    }
  }

  public renderStatsDashboardHtml(stats: NeetStatsSnapshot): string {
    const safeJson = JSON.stringify(stats).replace(/</g, "\\u003c");
    const rowsHtml =
      stats.history.length === 0
        ? `<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:24px">Abhi tak koi live test submit nahi hua hai.</td></tr>`
        : stats.history
            .slice()
            .reverse()
            .map(
              (h) =>
                `<tr><td><strong>${escapeHtml(h.title)}</strong><div style="font-size:12px;color:#94a3b8">${escapeHtml(h.date)}</div></td><td><strong>${h.totalMarks}/${h.maxMarks}</strong></td><td>${h.accuracyPercent}%</td><td>${
                  h.timeSpentSeconds
                    ? `${formatDurationMinutes(h.timeSpentSeconds.Physics)} / ${formatDurationMinutes(h.timeSpentSeconds.Chemistry)} / ${formatDurationMinutes(h.timeSpentSeconds.Biology)}`
                    : "—"
                }</td></tr>`
            )
            .join("");

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>NEET Prep Progress & Score Trend</title>
  <style>
    body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b1120;color:#f1f5f9;padding:20px 14px}
    .wrap{max-width:920px;margin:0 auto}
    h1{margin:0 0 6px;font-size:22px}
    .sub{color:#94a3b8;font-size:13px;margin-bottom:18px}
    .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}
    .card{background:#111a2e;border:1px solid #1e293b;border-radius:14px;padding:14px}
    .k-label{font-size:12px;color:#94a3b8}
    .k-val{font-size:26px;font-weight:800;color:#38bdf8;margin-top:4px}
    .subj-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:18px}
    .bar-bg{height:8px;background:#1e293b;border-radius:999px;overflow:hidden;margin-top:8px}
    .bar-fill{height:100%;background:#22c55e}
    table{width:100%;border-collapse:collapse;font-size:14px}
    th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #1e293b}
    th{color:#94a3b8;font-size:12px;text-transform:uppercase}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>📊 NEET Prep Analytics & Score Trend</h1>
    <div class="sub">Live score history, subject-wise averages, and active mistake vault tracker</div>

    <div class="kpis">
      <div class="card"><div class="k-label">Tests Completed</div><div class="k-val">${stats.testsTaken}</div></div>
      <div class="card"><div class="k-label">Average Score</div><div class="k-val">${stats.averageMarks}<span style="font-size:14px;color:#94a3b8">/720</span></div></div>
      <div class="card"><div class="k-label">Best Score</div><div class="k-val" style="color:#22c55e">${stats.bestMarks}<span style="font-size:14px;color:#94a3b8">/720</span></div></div>
      <div class="card"><div class="k-label">Avg Accuracy</div><div class="k-val">${stats.averageAccuracy}%</div></div>
    </div>

    <div class="card" style="margin-bottom:18px">
      <div class="k-label" style="margin-bottom:8px">Score Progression (/720)</div>
      <svg id="chart" viewBox="0 0 700 180" style="width:100%;height:180px;display:block"></svg>
    </div>

    <div class="subj-grid">
      ${stats.subjectAverages
        .map((s) => {
          const pct = s.maxMarks > 0 ? Math.max(0, Math.min(100, Math.round((s.avgMarks / s.maxMarks) * 100))) : 0;
          return `<div class="card"><div class="k-label">${s.subject} Avg</div><div style="font-size:20px;font-weight:700;margin-top:4px">${s.avgMarks} / ${s.maxMarks}</div><div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div></div>`;
        })
        .join("")}
    </div>

    <div class="card">
      <div class="k-label" style="margin-bottom:8px">Completed Tests (Pending 7-day Mistake Drills: ${stats.pendingMistakeVaultCount})</div>
      <table>
        <thead><tr><th>Test</th><th>Score</th><th>Accuracy</th><th>Time (P / C / B)</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  </div>
  <script>
    const STATS = ${safeJson};
    const svg = document.getElementById("chart");
    const hist = STATS.history || [];
    if (hist.length === 0) {
      svg.innerHTML = '<text x="350" y="95" text-anchor="middle" fill="#64748b" font-size="14">No tests submitted yet</text>';
    } else {
      const padL = 40, padR = 20, padT = 18, padB = 26, w = 700 - padL - padR, h = 180 - padT - padB;
      let out = '<line x1="' + padL + '" y1="' + (padT + h) + '" x2="' + (padL + w) + '" y2="' + (padT + h) + '" stroke="#334155"/>';
      const pts = hist.map((item, idx) => {
        const x = hist.length === 1 ? padL + w / 2 : padL + (idx / (hist.length - 1)) * w;
        const y = padT + h - (Math.max(0, item.totalMarks) / 720) * h;
        return { x, y, marks: item.totalMarks };
      });
      if (pts.length > 1) {
        out += '<polyline fill="none" stroke="#38bdf8" stroke-width="3" points="' + pts.map(p => p.x + ',' + p.y).join(' ') + '"/>';
      }
      pts.forEach((p, idx) => {
        out += '<circle cx="' + p.x + '" cy="' + p.y + '" r="5" fill="#22c55e"/>';
        out += '<text x="' + p.x + '" y="' + (p.y - 10) + '" text-anchor="middle" fill="#f8fafc" font-size="11" font-weight="700">' + p.marks + '</text>';
        out += '<text x="' + p.x + '" y="172" text-anchor="middle" fill="#94a3b8" font-size="10">T' + (idx + 1) + '</text>';
      });
      svg.innerHTML = out;
    }
  </script>
</body>
</html>`;
  }

  public renderTestPageHtml(session: Awaited<ReturnType<NeetLiveTestService["getPublicSessionView"]>>): string {
    if (!session) {
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test Not Found</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;max-width:420px;text-align:center}h1{margin:0 0 10px;font-size:20px}p{color:#94a3b8;margin:0}</style></head><body><div class="card"><h1>Test Link Invalid</h1><p>Yeh NEET test link invalid hai ya expire ho chuka hai.</p></div></body></html>`;
    }

    const safeMetaJson = JSON.stringify(session).replace(/</g, "\\u003c");
    const safeTitle = escapeHtml(session.title);
    const safeDate = escapeHtml(session.date);
    const safeMode = escapeHtml(session.mode);

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>NEET Live OMR — ${safeTitle}</title>
  <style>
    :root { --bg:#0b1120; --card:#111a2e; --border:#1e293b; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --green:#22c55e; --red:#ef4444; --warn:#f59e0b; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); padding-bottom:88px; }
    header { position:sticky; top:0; z-index:20; background:rgba(11,17,32,.95); backdrop-filter:blur(8px); border-bottom:1px solid var(--border); padding:12px 16px; }
    .hdr-top { display:flex; justify-content:space-between; align-items:center; gap:12px; max-width:920px; margin:0 auto; }
    .title { font-weight:700; font-size:16px; line-height:1.25; }
    .sub { font-size:12px; color:var(--muted); margin-top:2px; }
    .timer { font-variant-numeric:tabular-nums; font-weight:700; background:#1e293b; border:1px solid #334155; padding:6px 12px; border-radius:10px; color:var(--accent); white-space:nowrap; }
    .timer.warn { color:#fef3c7; background:#78350f; border-color:var(--warn); }
    .timer.crit { color:#fee2e2; background:#7f1d1d; border-color:var(--red); }
    .tabs { display:flex; gap:8px; overflow-x:auto; max-width:920px; margin:10px auto 0; padding-bottom:2px; }
    .tab { border:1px solid var(--border); background:var(--card); color:var(--muted); padding:6px 12px; border-radius:999px; font-size:13px; cursor:pointer; white-space:nowrap; }
    .tab.active { background:var(--accent); color:#082f49; border-color:var(--accent); font-weight:700; }
    main { max-width:920px; margin:14px auto; padding:0 12px; }
    .info-bar { display:flex; flex-wrap:wrap; gap:10px; justify-content:space-between; align-items:center; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:10px 14px; margin-bottom:12px; font-size:13px; color:var(--muted); }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(265px,1fr)); gap:10px; }
    .q-card { display:flex; align-items:center; justify-content:space-between; gap:10px; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:10px 12px; }
    .q-card.marked { border-color:rgba(56,189,248,.5); }
    .q-num { font-weight:700; font-size:14px; min-width:52px; }
    .q-sub { font-size:10px; color:var(--muted); display:block; font-weight:500; }
    .opts { display:flex; gap:8px; }
    .opt { width:36px; height:36px; border-radius:50%; border:1.5px solid #475569; background:transparent; color:var(--text); font-weight:700; font-size:14px; cursor:pointer; transition:.12s; }
    .opt.sel { background:var(--accent); color:#082f49; border-color:var(--accent); transform:scale(1.05); }
    footer { position:fixed; bottom:0; left:0; right:0; background:rgba(11,17,32,.97); border-top:1px solid var(--border); padding:12px 16px; z-index:20; }
    .ftr-in { max-width:920px; margin:0 auto; display:flex; justify-content:space-between; align-items:center; gap:12px; }
    .btn { background:var(--green); color:#052e16; border:none; border-radius:10px; padding:11px 20px; font-weight:800; font-size:15px; cursor:pointer; }
    .btn:disabled { opacity:.5; cursor:not-allowed; }
    .status-card { background:var(--card); border:1px solid var(--border); border-radius:16px; padding:24px; max-width:540px; margin:32px auto; text-align:center; }
    .score-big { font-size:36px; font-weight:800; color:var(--accent); margin:12px 0; }
    .subj-list { text-align:left; margin-top:16px; border-top:1px solid var(--border); padding-top:12px; font-size:14px; line-height:1.8; }
    .hidden { display:none; }
  </style>
</head>
<body>
  <header>
    <div class="hdr-top">
      <div>
        <div class="title">${safeTitle}</div>
        <div class="sub">${safeDate} • ${safeMode} • Strict 3h Exam Mode (+4 / -1 / 0)</div>
      </div>
      <div class="timer" id="timer">03:00:00</div>
    </div>
    <div class="tabs" id="tabs">
      <button class="tab active" data-filter="all">All (180)</button>
      <button class="tab" data-filter="phy">Physics (1–45)</button>
      <button class="tab" data-filter="chem">Chemistry (46–90)</button>
      <button class="tab" data-filter="bio">Biology (91–180)</button>
      <button class="tab" data-filter="left">Unattempted</button>
    </div>
  </header>

  <main id="main"></main>

  <footer id="footer" class="hidden">
    <div class="ftr-in">
      <div>
        <div id="counts" style="font-size:14px;font-weight:600">Attempted: 0 / 180</div>
        <div id="timeSpentMini" style="font-size:11px;color:#94a3b8">Phy 0m • Chem 0m • Bio 0m</div>
      </div>
      <button class="btn" id="submitBtn">Submit Test</button>
    </div>
  </footer>

  <script>
    const SESSION = ${safeMetaJson};
    const STORAGE_KEY = "neet_omr_" + SESSION.sessionId;
    const START_KEY = "neet_omr_start_" + SESSION.sessionId;
    const TIME_KEY = "neet_omr_time_" + SESSION.sessionId;
    const EXAM_SEC = 180 * 60;

    let answers = {};
    let currentFilter = "all";
    let activeSubjectBucket = "Physics";
    let timeSpent = { Physics: 0, Chemistry: 0, Biology: 0 };
    let isSubmitting = false;

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      if (saved && typeof saved === "object") answers = saved;
      const savedTime = JSON.parse(localStorage.getItem(TIME_KEY) || "{}");
      if (savedTime && typeof savedTime === "object") {
        timeSpent.Physics = Number(savedTime.Physics) || 0;
        timeSpent.Chemistry = Number(savedTime.Chemistry) || 0;
        timeSpent.Biology = Number(savedTime.Biology) || 0;
      }
    } catch {}

    let startedAtMs = Date.now();
    try {
      const rawStart = Number(localStorage.getItem(START_KEY));
      if (rawStart && rawStart > 0 && rawStart <= Date.now()) {
        startedAtMs = rawStart;
      } else {
        localStorage.setItem(START_KEY, String(startedAtMs));
      }
    } catch {}

    function saveDraft() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(answers));
        localStorage.setItem(TIME_KEY, JSON.stringify(timeSpent));
      } catch {}
    }

    function subjectOf(q) {
      if (q <= 45) return "Physics";
      if (q <= 90) return "Chemistry";
      return "Biology";
    }

    function renderSubmittedView(data) {
      document.getElementById("tabs").classList.add("hidden");
      document.getElementById("footer").classList.add("hidden");
      document.getElementById("timer").textContent = "SUBMITTED";
      document.getElementById("timer").className = "timer";
      const main = document.getElementById("main");
      if (data.scoreReport) {
        const r = data.scoreReport;
        const rows = r.subjects.map(s =>
          "<div><strong>" + s.subject + " (" + s.range + "):</strong> " + s.marks + "/" + s.maxMarks + " (✅" + s.correct + " ❌" + s.wrong + " ⚪" + s.unattempted + ")</div>"
        ).join("");
        main.innerHTML =
          '<div class="status-card">' +
          '<h2>✅ Test Completed!</h2>' +
          '<div class="score-big">' + r.totalMarks + ' / ' + r.maxMarks + '</div>' +
          '<p>Correct: ' + r.correct + ' (+' + (r.correct * 4) + ') • Wrong: ' + r.wrong + ' (-' + r.wrong + ') • Left: ' + r.unattempted + '</p>' +
          '<p>Accuracy: <strong>' + r.accuracyPercent + '%</strong></p>' +
          '<div class="subj-list">' + rows + '</div>' +
          '<p style="margin-top:14px;color:#94a3b8;font-size:13px">' + (data.resultSent ? 'Result aapke WhatsApp par bhej diya gaya hai.' : 'Result jald hi WhatsApp par bheja jayega.') + '</p>' +
          '<p style="margin-top:10px"><a href="/neet-stats" style="color:#38bdf8">📊 View Full NEET Progress Dashboard</a></p>' +
          '</div>';
      } else {
        main.innerHTML =
          '<div class="status-card">' +
          '<h2>✅ Test Submitted Successfully!</h2>' +
          '<p style="margin-top:10px;line-height:1.6">Aapka NEET scorecard <strong>30 minute baad</strong> (' + (data.resultDueIst || '') + ' IST par) directly Boss ke <strong>WhatsApp</strong> par show ho jayega.</p>' +
          '<p style="margin-top:12px;color:#94a3b8;font-size:13px">Marking Scheme: +4 Correct | -1 Wrong | 0 Unattempted (Max 720)</p>' +
          '</div>';
      }
    }

    function updateCounts() {
      const attempted = Object.keys(answers).length;
      document.getElementById("counts").textContent = "Attempted: " + attempted + " / 180";
      document.getElementById("timeSpentMini").textContent =
        "Phy " + Math.round(timeSpent.Physics / 60) + "m • Chem " + Math.round(timeSpent.Chemistry / 60) + "m • Bio " + Math.round(timeSpent.Biology / 60) + "m";
    }

    function renderOmr() {
      const main = document.getElementById("main");
      document.getElementById("footer").classList.remove("hidden");
      let html = '<div class="info-bar"><span>Strict 3h Exam Timer active (auto-submits at 00:00:00).</span><span>Tap marked bubble again to clear</span></div><div class="grid">';
      for (let q = 1; q <= 180; q++) {
        if (currentFilter === "phy" && q > 45) continue;
        if (currentFilter === "chem" && (q < 46 || q > 90)) continue;
        if (currentFilter === "bio" && q < 91) continue;
        if (currentFilter === "left" && answers[q]) continue;
        const sel = answers[q] || 0;
        html += '<div class="q-card' + (sel ? ' marked' : '') + '" data-q="' + q + '">' +
          '<div class="q-num">Q' + q + '<span class="q-sub">' + subjectOf(q) + '</span></div>' +
          '<div class="opts">' +
          [1, 2, 3, 4].map(o => '<button type="button" class="opt' + (sel === o ? ' sel' : '') + '" data-q="' + q + '" data-o="' + o + '">' + o + '</button>').join('') +
          '</div></div>';
      }
      html += '</div>';
      main.innerHTML = html;
      updateCounts();
    }

    async function performSubmit(auto) {
      if (isSubmitting || SESSION.status === "submitted") return;
      if (!auto) {
        const attempted = Object.keys(answers).length;
        const unattempted = 180 - attempted;
        if (!confirm("Submit NEET Test?\\nAttempted: " + attempted + "\\nUnattempted: " + unattempted + "\\n\\nSubmit karne ke 30 min baad result WhatsApp par aayega.")) {
          return;
        }
      }
      isSubmitting = true;
      const btn = document.getElementById("submitBtn");
      btn.disabled = true;
      btn.textContent = auto ? "Auto-Submitting..." : "Submitting...";
      try {
        const res = await fetch("/api/neet-test/" + encodeURIComponent(SESSION.sessionId) + "/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers, timeSpentSeconds: timeSpent, autoSubmitted: Boolean(auto) })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          alert(data.error || "Submit failed");
          isSubmitting = false;
          btn.disabled = false;
          btn.textContent = "Submit Test";
          return;
        }
        try {
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem(START_KEY);
          localStorage.removeItem(TIME_KEY);
        } catch {}
        SESSION.status = "submitted";
        SESSION.resultDueAt = data.resultDueAt;
        SESSION.resultDueIst = data.resultDueIst;
        renderSubmittedView(SESSION);
      } catch (err) {
        isSubmitting = false;
        if (!auto) alert("Network error submitting test. Please retry.");
        btn.disabled = false;
        btn.textContent = "Submit Test";
      }
    }

    document.getElementById("main").addEventListener("click", (e) => {
      const btn = e.target.closest(".opt");
      if (!btn) return;
      const q = Number(btn.dataset.q);
      const o = Number(btn.dataset.o);
      activeSubjectBucket = subjectOf(q);
      if (answers[q] === o) delete answers[q];
      else answers[q] = o;
      saveDraft();
      const card = btn.closest(".q-card");
      card.classList.toggle("marked", Boolean(answers[q]));
      card.querySelectorAll(".opt").forEach(b => b.classList.toggle("sel", Number(b.dataset.o) === answers[q]));
      updateCounts();
    });

    document.getElementById("tabs").addEventListener("click", (e) => {
      const tab = e.target.closest(".tab");
      if (!tab) return;
      currentFilter = tab.dataset.filter;
      if (currentFilter === "phy") activeSubjectBucket = "Physics";
      else if (currentFilter === "chem") activeSubjectBucket = "Chemistry";
      else if (currentFilter === "bio") activeSubjectBucket = "Biology";
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tab));
      renderOmr();
    });

    document.getElementById("submitBtn").addEventListener("click", () => performSubmit(false));

    if (SESSION.status === "submitted") {
      renderSubmittedView(SESSION);
    } else {
      renderOmr();
      setInterval(() => {
        if (SESSION.status === "submitted") return;
        const elapsed = Math.floor((Date.now() - startedAtMs) / 1000);
        const remainingSec = Math.max(0, EXAM_SEC - elapsed);
        timeSpent[activeSubjectBucket] = (timeSpent[activeSubjectBucket] || 0) + 1;
        if (elapsed % 10 === 0) saveDraft();
        updateCounts();

        const h = String(Math.floor(remainingSec / 3600)).padStart(2, "0");
        const m = String(Math.floor((remainingSec % 3600) / 60)).padStart(2, "0");
        const s = String(remainingSec % 60).padStart(2, "0");
        const timerEl = document.getElementById("timer");
        timerEl.textContent = h + ":" + m + ":" + s;
        if (remainingSec <= 300) timerEl.className = "timer crit";
        else if (remainingSec <= 900) timerEl.className = "timer warn";
        else timerEl.className = "timer";

        if (remainingSec === 0) {
          performSubmit(true);
        }
      }, 1000);
    }
  </script>
</body>
</html>`;
  }
}

export const neetLiveTestService = new NeetLiveTestService();
