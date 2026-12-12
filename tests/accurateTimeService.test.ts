import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { accurateTimeService, isValidIanaTimeZone } from "../src/services/accurateTimeService";

describe("accurateTimeService", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    accurateTimeService.stopAutoSync();
    accurateTimeService.resetForTest();
  });

  afterEach(() => {
    accurateTimeService.stopAutoSync();
    accurateTimeService.resetForTest();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("compensates for a drifted/wrong local system clock using internet UTC time", async () => {
    // Simulate a wrong local PC clock (Dec 12, 2026) while true internet UTC is Apr 12, 2026 14:00:00 GMT (19:30 IST, Sunday)
    const wrongSystemNow = Date.parse("2026-12-12T13:50:00Z");
    vi.spyOn(Date, "now").mockReturnValue(wrongSystemNow);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.com")) {
        return new Response(null, {
          status: 200,
          headers: { date: "Sun, 12 Apr 2026 14:00:00 GMT" },
        });
      }
      throw new Error("Simulated timeout");
    }) as any;

    const info = await accurateTimeService.getAccurateDateTime();
    expect(info.success).toBe(true);
    expect(info.timeSource).toBe("internet_synced");
    expect(info.isoDate).toBe("2026-04-12");
    expect(info.dayOfWeek).toBe("Sunday");
    expect(info.year).toBe(2026);
    expect(info.timezone).toContain("Asia/Kolkata");
    expect(info.currentTime.toLowerCase()).toMatch(/^07:30:/);
    expect(info.message).toContain("Sunday");
    expect(info.message).toContain("2026");
  });

  it("falls back safely to system_clock when all internet sources fail", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Network offline");
    }) as any;

    const info = await accurateTimeService.getAccurateDateTime();
    expect(info.success).toBe(true);
    expect(info.timeSource).toBe("system_clock");
    expect(info.timezone).toContain("Asia/Kolkata");
    expect(info.isoDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("resolves city aliases, IANA timezones, and geocoded cities", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.com")) {
        return new Response(null, {
          status: 200,
          headers: { date: "Sun, 12 Apr 2026 14:00:00 GMT" },
        });
      }
      if (url.includes("geocoding-api.open-meteo.com")) {
        return new Response(
          JSON.stringify({
            results: [{ name: "Cairo", country: "Egypt", timezone: "Africa/Cairo" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error("Not used");
    }) as any;

    const tokyo = await accurateTimeService.getAccurateDateTime("Tokyo");
    expect(tokyo.timezone).toBe("Asia/Tokyo");
    expect(tokyo.isoDate).toBe("2026-04-12");

    const paris = await accurateTimeService.getAccurateDateTime("Europe/Paris");
    expect(paris.timezone).toBe("Europe/Paris");

    const cairo = await accurateTimeService.getAccurateDateTime("Cairo");
    expect(cairo.timezone).toBe("Africa/Cairo");
    expect(cairo.resolvedPlace).toBe("Cairo, Egypt");
  });

  it("extracts year, isoDate, and dayOfWeek in target timezone across year boundary", () => {
    // 2026-12-31 20:00 UTC is already 2027-01-01 01:30 AM IST (Friday)
    const utcDate = new Date("2026-12-31T20:00:00Z");
    const istInfo = accurateTimeService.formatDateTime(utcDate, "Asia/Kolkata");
    expect(istInfo.isoDate).toBe("2027-01-01");
    expect(istInfo.year).toBe(2027);
    expect(istInfo.dayOfWeek).toBe("Friday");

    const utcInfo = accurateTimeService.formatDateTime(utcDate, "UTC");
    expect(utcInfo.isoDate).toBe("2026-12-31");
    expect(utcInfo.year).toBe(2026);
    expect(utcInfo.dayOfWeek).toBe("Thursday");
  });

  it("validates IANA timezones safely", () => {
    expect(isValidIanaTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimeZone("America/New_York")).toBe(true);
    expect(isValidIanaTimeZone("Invalid/FakeZone")).toBe(false);
    expect(isValidIanaTimeZone("")).toBe(false);
  });
});
