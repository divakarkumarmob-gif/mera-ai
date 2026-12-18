import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { publicAppUtilitiesService } from "../src/services/publicAppUtilitiesService";
import { publicAppNewsService } from "../src/services/publicAppNewsService";
import { intentClassifierService, IntentContext } from "../src/services/intentClassifierService";

const FUEL_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"पेट्रोल price in Araria | Public App"}</script>
</head><body>
<div>Today's price ₹ 115.07 per litre Daily Change 0.00% Weekly Change 0.00% Today's fuel price insight Araria में आज पेट्रोल की कीमत ₹ 115.07 प्रति लीटर है।</div>
</body></html>`;

const GOLD_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"Gold Updates in Araria | 18 December 2026","description":"Gold updates for Araria, Bihar."}</script>
</head><body>
<div>1,25,990 ₹/10gm आज Araria में 24 कैरेट सोने का भाव</div>
</body></html>`;

const RASHIFAL_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"मेष राशिफल आज | Public App","description":"आज का दिन मेष राशि वालों के लिए अच्छा रहेगा।"}</script>
</head><body>
<div>मेष राशि भाग्यशाली अंक: 15 भाग्यशाली रंग: सफ़ेद</div>
</body></html>`;

const PANCHANG_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"पटना, बिहार — दैनिक पंचांग"}</script>
</head><body>
<div>24, मार्गशीर्ष शुक्ल पक्ष, नवमी 2083 सिद्धार्थी, विक्रम सम्वत दिसम्बर 18</div>
</body></html>`;

const ELEC_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"Power Cut in Chittoor Today"}</script>
</head><body>
<div>No electricity outage updates available for your district today.</div>
</body></html>`;

const SCHEMES_HTML = `
<html><head>
<script type="application/ld+json">{"@type":"WebPage","name":"National Government Schemes | Public App"}</script>
</head><body>
<div>Department of Industries 52 schemes Labour & Employment Department 36 schemes</div>
</body></html>`;

describe("PublicAppUtilitiesService & Friday Tool Wiring", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    publicAppUtilitiesService.resetCacheForTests();
    publicAppNewsService.resetCacheForTests();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/fuel/sitemap.xml")) {
        return new Response(
          `<urlset><url><loc>https://public.app/fuel/petrol_prices/bihar/araria</loc></url></urlset>`,
          { status: 200 }
        );
      }
      if (url.includes("/gold-silver-prices/sitemap.xml")) {
        return new Response(
          `<urlset><url><loc>https://public.app/gold-silver-prices/gold-price/bihar/araria/2026-12-18</loc></url></urlset>`,
          { status: 200 }
        );
      }
      if (url.includes("/panchang/sitemap.xml")) {
        return new Response(
          `<urlset><url><loc>https://public.app/panchang/bihar/araria</loc></url></urlset>`,
          { status: 200 }
        );
      }
      if (url.includes("/electricity-updates/sitemap.xml")) {
        return new Response(
          `<urlset><url><loc>https://public.app/electricity-updates/andhra-pradesh/chittoor/2026-12-18</loc></url></urlset>`,
          { status: 200 }
        );
      }
      if (url.includes("/government-schemes/sitemap.xml")) {
        return new Response(
          `<urlset><url><loc>https://public.app/government-schemes/central</loc></url></urlset>`,
          { status: 200 }
        );
      }
      if (url.includes("/fuel/petrol_prices/")) return new Response(FUEL_HTML, { status: 200 });
      if (url.includes("/gold-silver-prices/")) return new Response(GOLD_HTML, { status: 200 });
      if (url.includes("/rashifal/")) return new Response(RASHIFAL_HTML, { status: 200 });
      if (url.includes("/panchang/")) return new Response(PANCHANG_HTML, { status: 200 });
      if (url.includes("/electricity-updates/")) return new Response(ELEC_HTML, { status: 200 });
      if (url.includes("/government-schemes/")) return new Response(SCHEMES_HTML, { status: 200 });
      return new Response("", { status: 404 });
    }) as any;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("extracts district fuel rate with Source: Public App stamp and uses saved default location when omitted", async () => {
    await publicAppNewsService.setDefaultLocations(["Araria"], "test");
    const res = await publicAppUtilitiesService.queryUtility("fuel", undefined, "petrol");
    expect(res.success).toBe(true);
    expect(res.location).toBe("Araria");
    expect(res.data.price).toBe("₹115.07 / litre");
    expect(res.sourceStamp).toBe("Public App");
    expect(res.message).toContain("Source: Public App");
  });

  it("extracts district gold rate with unit and Source stamp", async () => {
    const res = await publicAppUtilitiesService.queryUtility("gold_silver", "Araria", "gold");
    expect(res.success).toBe(true);
    expect(res.data.price).toBe("₹1,25,990 / 10gm");
    expect(res.message).toContain("Source: Public App");
  });

  it("maps Hindi zodiac name mesh to aries and parses Rashifal", async () => {
    const res = await publicAppUtilitiesService.queryUtility("rashifal", "mesh");
    expect(res.success).toBe(true);
    expect(res.url).toBe("https://public.app/rashifal/aries");
    expect(res.data.luckyNumber).toBe("15");
    expect(res.data.luckyColor).toBe("सफ़ेद");
    expect(res.message).toContain("Source: Public App");
  });

  it("parses Panchang, Electricity Updates, and Govt Schemes cleanly", async () => {
    const panchang = await publicAppUtilitiesService.queryUtility("panchang", "Araria");
    expect(panchang.success).toBe(true);
    expect(panchang.data.summary).toContain("विक्रम सम्वत");

    const elec = await publicAppUtilitiesService.queryUtility("electricity", "Chittoor");
    expect(elec.success).toBe(true);
    expect(elec.data.hasOutage).toBe(false);

    const schemes = await publicAppUtilitiesService.queryUtility("schemes", "central");
    expect(schemes.success).toBe(true);
    expect(schemes.data.departments[0]).toContain("52 schemes");
  });

  it("classifies offline WhatsApp utility phrases via intentClassifierService", async () => {
    const ctx: IntentContext = {
      platform: "whatsapp",
      isGroup: false,
      isOwner: true,
      senderName: "DK",
      senderPhone: "919315570187",
      timeOfDay: "09:00 AM",
      userTimezone: "Asia/Kolkata",
    };

    const r1 = await intentClassifierService.classifyIntent("Patna petrol price kya hai", ctx);
    expect(r1.action).toBe("get_public_app_utility");
    expect(r1.parameters.utilityType).toBe("fuel");

    const r2 = await intentClassifierService.classifyIntent("mesh rashifal batao", ctx);
    expect(r2.action).toBe("get_public_app_utility");
    expect(r2.parameters.utilityType).toBe("rashifal");

    const r3 = await intentClassifierService.classifyIntent("aaj ka panchang batao", ctx);
    expect(r3.action).toBe("get_public_app_utility");
    expect(r3.parameters.utilityType).toBe("panchang");
  });
});
