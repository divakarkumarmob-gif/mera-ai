import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { neetNtaSyncService } from "../src/services/neetNtaSyncService";
import * as crossChannel from "../src/services/crossChannelNotifyService";
import { intentClassifierService, IntentContext } from "../src/services/intentClassifierService";

const SAMPLE_NEET_HTML = `
<html><body>
<div class="news-ticker-horizontal">
  <ul class="slides">
    <li><a href="https://neet.nta.nic.in/score-card-for-neet-ug-2026/">Score Card for NEET (UG) &#8211; 2026</a></li>
  </ul>
</div>
<div class="vc_tta-panel vc_active" id="1648449005032-46466f25-2ebe">
  <div class="gen-list">
    <ul>
      <li><a href="https://cdnbbsr.s3waas.gov.in/s37bc1ec1d9c3426357e69acd5bf320061/uploads/2026/07/20260720623209264.pdf">Claims regarding OMR answer sheets of NEET (UG) 2026</a></li>
      <li><a href="http://evil.example.com/phishing.pdf">Unsafe Non-HTTPS Link Should Be Ignored</a></li>
    </ul>
  </div>
</div>
<div class="vc_tta-panel" id="1648449005033-c29ea888-b26c">
  <ul>
    <li><a href="https://neet.nta.nic.in/final-answer-keys/">Final Answer Keys Update</a></li>
  </ul>
</div>
<div class="gen-list">
  <h2>Candidate Activity</h2>
  <ul>
    <li><a href="https://examinationservices.nic.in/ResultoService26/Ntnt/Login">Download NEET (UG) 2026 Score Card</a></li>
  </ul>
</div>
</body></html>
`;

const SAMPLE_NEET_HTML_WITH_NEW_NOTICE = SAMPLE_NEET_HTML.replace(
  "</ul>\n  </div>",
  `<li><a href="https://cdnbbsr.s3waas.gov.in/s37bc1ec1d9c3426357e69acd5bf320061/uploads/2026/12/20261219999999999.pdf">NEET (UG) 2027 Application Form Schedule Released</a></li>\n    </ul>\n  </div>`
);

describe("NeetNtaSyncService — Official NTA NEET Live Sync", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    neetNtaSyncService.resetForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("parses Latest News, Public Notices, News & Events, and Candidate Activity while filtering unsafe URLs", () => {
    const items = neetNtaSyncService.parseHomepageHtml(SAMPLE_NEET_HTML);
    expect(items).toHaveLength(4);
    expect(items.some((i) => i.section === "latest_news" && i.title.includes("– 2026"))).toBe(true);

    const pdfNotice = items.find((i) => i.section === "public_notice");
    expect(pdfNotice?.isPdf).toBe(true);
    expect(pdfNotice?.publishedHint).toBe("2026-07-20");
    expect(pdfNotice?.sourceStamp).toBe("neet.nta.nic.in (NTA Official)");

    expect(items.some((i) => i.section === "news_events")).toBe(true);
    expect(items.some((i) => i.section === "candidate_activity")).toBe(true);
    expect(items.some((i) => i.url.includes("evil.example.com"))).toBe(false);
  });

  it("seeds baseline once, stays silent when unchanged, and pushes only brand-new updates to WA & TG", async () => {
    let htmlToReturn = SAMPLE_NEET_HTML;
    globalThis.fetch = vi.fn(async () => new Response(htmlToReturn, { status: 200 })) as any;

    const notifySpy = vi.spyOn(crossChannel, "notifyBossOnWhatsAppAndTelegram").mockResolvedValue({
      whatsapp: { sent: true, detail: "mock_wa" },
      telegram: { sent: true, detail: "mock_tg" },
    });

    // 1. Baseline seed
    const r1 = await neetNtaSyncService.checkAndNotifyNewUpdates({ forceRefresh: true });
    expect(r1.success).toBe(true);
    expect(r1.isBaselineSeed).toBe(true);
    expect(r1.notified).toBe(true);
    expect(notifySpy).toHaveBeenCalledTimes(1);

    // 2. Unchanged page -> no duplicate notification
    const r2 = await neetNtaSyncService.checkAndNotifyNewUpdates({ forceRefresh: true });
    expect(r2.success).toBe(true);
    expect(r2.newItems).toHaveLength(0);
    expect(r2.notified).toBe(false);
    expect(notifySpy).toHaveBeenCalledTimes(1);

    // 3. New notice published -> notifies strictly the new notice on WA & TG
    htmlToReturn = SAMPLE_NEET_HTML_WITH_NEW_NOTICE;
    const r3 = await neetNtaSyncService.checkAndNotifyNewUpdates({ forceRefresh: true });
    expect(r3.success).toBe(true);
    expect(r3.newItems).toHaveLength(1);
    expect(r3.newItems[0].title).toContain("NEET (UG) 2027 Application Form");
    expect(r3.notified).toBe(true);
    expect(notifySpy).toHaveBeenCalledTimes(2);
    expect(notifySpy.mock.calls[1][0]).toContain("NEET (UG) 2027 Application Form");
    expect(notifySpy.mock.calls[1][0]).toContain("neet.nta.nic.in (NTA Official)");
    expect(notifySpy.mock.calls[1][0]).toContain("IMPORTANT CANDIDATE & REGISTRATION LINKS");
    expect(notifySpy.mock.calls[1][0]).toContain("https://examinationservices.nic.in/ResultoService26/Ntnt/Login");
  });

  it("routes WhatsApp/chat NEET update & sync commands via intentClassifierService", async () => {
    const ctx: IntentContext = {
      platform: "whatsapp",
      isGroup: false,
      isOwner: true,
      senderName: "DK",
      senderPhone: "919315570187",
      timeOfDay: "11:30 AM",
      userTimezone: "Asia/Kolkata",
    };

    const r1 = await intentClassifierService.classifyIntent("nta neet ka naya notice batao", ctx);
    expect(r1.action).toBe("get_neet_nta_updates");
    expect(r1.parameters.action).toBe("latest");

    const r2 = await intentClassifierService.classifyIntent("neet.nta.nic.in sync karo", ctx);
    expect(r2.action).toBe("get_neet_nta_updates");
    expect(r2.parameters.action).toBe("sync_now");
  });
});
