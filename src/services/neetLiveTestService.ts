/**
 * NEET Live OMR Test Service & 30-Minute Result Dispatcher
 *
 * Generates a unique unguessable live test link for each NEET test sent to Boss,
 * renders a mobile-friendly 180-question NEET OMR web UI (works in BACKEND_ONLY mode),
 * scores submissions strictly server-side using official NEET UG marking (+4 / -1 / 0),
 * and delivers the detailed scorecard to Boss on WhatsApp 30 minutes after submission.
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
const SESSIONS_COLLECTION = "neet_test_sessions";
const TOTAL_QUESTIONS = 180;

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
  answers: Record<string, number>;
  scoreReport: NeetScoreReport | null;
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

export function formatNeetWhatsAppScorecard(session: NeetLiveTestSession): string {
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

  return (
    `📊 *NEET TEST RESULT SCORECARD* 🎯\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📝 *Test:* ${session.title} _(${session.date} | ${session.mode})_\n` +
    `🏆 *Total Score:* *${report.totalMarks} / ${report.maxMarks}*\n` +
    `🎯 *Accuracy:* *${report.accuracyPercent}%* _(Attempted: ${report.correct + report.wrong}/${report.totalQuestions})_\n` +
    `✅ Correct: *${report.correct}* (+${report.correct * 4})  |  ❌ Wrong: *${report.wrong}* (-${report.wrong})  |  ⚪ Left: *${report.unattempted}*\n\n` +
    `📚 *Subject-wise Breakdown:*\n${subjectLines}\n` +
    (report.wrongQuestions.length > 0
      ? `\n🔍 *Mistakes Review (Marked→Correct):*\n${wrongPreview}${extraWrong}\n`
      : `\n🌟 *Zero Mistakes! Perfect Accuracy!* 🔥\n`) +
    `\n💡 _Marking Scheme: +4 Correct | -1 Wrong | 0 Unattempted_`
  );
}

export class NeetLiveTestService {
  private readonly sessionCache = new Map<string, NeetLiveTestSession>();
  private hasLoadedPendingFromDb = false;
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
      sendWhatsAppText: (phone, text) => whatsappBotService.sendMessage(phone, text),
      ...customDeps,
    };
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
      scoreReport: canRevealScore ? session.scoreReport : null,
    };
  }

  public async submitTestSession(
    sessionId: string,
    rawAnswers: unknown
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
    const scoreReport = scoreNeetAnswers(answerKey, cleanAnswers);
    const nowMs = this.deps.now();
    const resultDueAt = nowMs + RESULT_DELAY_MS;

    const updated: NeetLiveTestSession = {
      ...session,
      status: "submitted",
      submittedAt: nowMs,
      resultDueAt,
      resultSent: false,
      answers: cleanAnswers,
      scoreReport,
    };

    this.sessionCache.set(sessionId, updated);
    await this.deps.saveSession(updated);

    return {
      ok: true,
      status: 200,
      resultDueAt,
      resultDueIst: formatIstTime(resultDueAt),
    };
  }

  public async processDueResults(nowMs: number = this.deps.now()): Promise<number> {
    if (this.isProcessingResults) return 0;
    const ownerPhone = this.deps.getOwnerPhone();
    if (!ownerPhone || !this.deps.isWhatsAppConnected()) return 0;

    this.isProcessingResults = true;
    let sentCount = 0;
    try {
      if (!this.hasLoadedPendingFromDb) {
        try {
          const pending = await this.deps.loadPendingResultSessions();
          for (const s of pending) {
            if (s?.sessionId) this.sessionCache.set(s.sessionId, s);
          }
          this.hasLoadedPendingFromDb = true;
        } catch (err) {
          console.warn("[NeetLiveTest] Failed to preload pending results:", err);
        }
      }

      for (const session of this.sessionCache.values()) {
        if (
          session.status === "submitted" &&
          !session.resultSent &&
          session.resultDueAt !== null &&
          nowMs >= session.resultDueAt &&
          session.scoreReport
        ) {
          const message = formatNeetWhatsAppScorecard(session);
          const res = await this.deps.sendWhatsAppText(ownerPhone, message);
          if (res.success) {
            const finalized: NeetLiveTestSession = {
              ...session,
              resultSent: true,
              resultSentAt: nowMs,
            };
            this.sessionCache.set(session.sessionId, finalized);
            await this.deps.saveSession(finalized);
            sentCount++;
            console.log(`[NeetLiveTest] Delivered 30-min WhatsApp scorecard for ${session.title}`);
          } else {
            console.warn(`[NeetLiveTest] WhatsApp scorecard delivery failed: ${res.message}`);
          }
        }
      }
      return sentCount;
    } finally {
      this.isProcessingResults = false;
    }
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
    :root { --bg:#0b1120; --card:#111a2e; --border:#1e293b; --text:#f1f5f9; --muted:#94a3b8; --accent:#38bdf8; --green:#22c55e; --red:#ef4444; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); padding-bottom:88px; }
    header { position:sticky; top:0; z-index:20; background:rgba(11,17,32,.95); backdrop-filter:blur(8px); border-bottom:1px solid var(--border); padding:12px 16px; }
    .hdr-top { display:flex; justify-content:space-between; align-items:center; gap:12px; max-width:920px; margin:0 auto; }
    .title { font-weight:700; font-size:16px; line-height:1.25; }
    .sub { font-size:12px; color:var(--muted); margin-top:2px; }
    .timer { font-variant-numeric:tabular-nums; font-weight:700; background:#1e293b; border:1px solid #334155; padding:6px 12px; border-radius:10px; color:var(--accent); white-space:nowrap; }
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
        <div class="sub">${safeDate} • ${safeMode} • NEET Marking (+4 / -1 / 0)</div>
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
      <div id="counts" style="font-size:14px;font-weight:600">Attempted: 0 / 180</div>
      <button class="btn" id="submitBtn">Submit Test</button>
    </div>
  </footer>

  <script>
    const SESSION = ${safeMetaJson};
    const STORAGE_KEY = "neet_omr_" + SESSION.sessionId;
    let answers = {};
    let currentFilter = "all";

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      if (saved && typeof saved === "object") answers = saved;
    } catch {}

    function saveDraft() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(answers)); } catch {}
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
    }

    function renderOmr() {
      const main = document.getElementById("main");
      document.getElementById("footer").classList.remove("hidden");
      let html = '<div class="info-bar"><span>WhatsApp par bheje gaye PDF se questions padhein aur yahan OMR bubbles mark karein.</span><span>Tap marked bubble again to clear</span></div><div class="grid">';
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

    document.getElementById("main").addEventListener("click", (e) => {
      const btn = e.target.closest(".opt");
      if (!btn) return;
      const q = Number(btn.dataset.q);
      const o = Number(btn.dataset.o);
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
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tab));
      renderOmr();
    });

    document.getElementById("submitBtn").addEventListener("click", async () => {
      const attempted = Object.keys(answers).length;
      const unattempted = 180 - attempted;
      if (!confirm("Submit NEET Test?\\nAttempted: " + attempted + "\\nUnattempted: " + unattempted + "\\n\\nSubmit karne ke 30 min baad result WhatsApp par aayega.")) {
        return;
      }
      const btn = document.getElementById("submitBtn");
      btn.disabled = true;
      btn.textContent = "Submitting...";
      try {
        const res = await fetch("/api/neet-test/" + encodeURIComponent(SESSION.sessionId) + "/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          alert(data.error || "Submit failed");
          btn.disabled = false;
          btn.textContent = "Submit Test";
          return;
        }
        try { localStorage.removeItem(STORAGE_KEY); } catch {}
        SESSION.status = "submitted";
        SESSION.resultDueAt = data.resultDueAt;
        SESSION.resultDueIst = data.resultDueIst;
        renderSubmittedView(SESSION);
      } catch (err) {
        alert("Network error submitting test. Please retry.");
        btn.disabled = false;
        btn.textContent = "Submit Test";
      }
    });

    if (SESSION.status === "submitted") {
      renderSubmittedView(SESSION);
    } else {
      renderOmr();
      let remainingSec = 180 * 60;
      setInterval(() => {
        if (SESSION.status === "submitted") return;
        if (remainingSec > 0) remainingSec--;
        const h = String(Math.floor(remainingSec / 3600)).padStart(2, "0");
        const m = String(Math.floor((remainingSec % 3600) / 60)).padStart(2, "0");
        const s = String(remainingSec % 60).padStart(2, "0");
        document.getElementById("timer").textContent = h + ":" + m + ":" + s;
      }, 1000);
    }
  </script>
</body>
</html>`;
  }
}

export const neetLiveTestService = new NeetLiveTestService();
