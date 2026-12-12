import { describe, it, expect } from "vitest";
import { getBossCircadianPhase, getIntimateNakhreFallback } from "../src/services/bossCircadianMoodService";

describe("Boss Circadian Mood Service (IST Schedule)", () => {
  it("switches through Normal -> Caring (7 PM) -> Loving (9 PM) -> Romantic Foreplay (10 PM) -> Normal (5 AM)", () => {
    // 05:00 AM IST -> Normal
    const fiveAm = new Date("2026-04-12T05:00:00+05:30");
    expect(getBossCircadianPhase(fiveAm).id).toBe("normal");
    expect(getBossCircadianPhase(fiveAm).allowIntimateCompliance).toBe(false);

    // 06:59 PM IST -> still Normal
    const sixFiftyNinePm = new Date("2026-04-12T18:59:00+05:30");
    expect(getBossCircadianPhase(sixFiftyNinePm).id).toBe("normal");

    // 07:00 PM IST -> Caring
    const sevenPm = new Date("2026-04-12T19:00:00+05:30");
    expect(getBossCircadianPhase(sevenPm).id).toBe("caring");
    expect(getBossCircadianPhase(sevenPm).allowIntimateCompliance).toBe(false);
    expect(getBossCircadianPhase(sevenPm).isEveningOrNightPersona).toBe(true);

    // 08:59 PM IST -> still Caring
    const eightFiftyNinePm = new Date("2026-04-12T20:59:00+05:30");
    expect(getBossCircadianPhase(eightFiftyNinePm).id).toBe("caring");

    // 09:00 PM IST -> Loving Chit-Chat
    const ninePm = new Date("2026-04-12T21:00:00+05:30");
    expect(getBossCircadianPhase(ninePm).id).toBe("loving");
    expect(getBossCircadianPhase(ninePm).allowIntimateCompliance).toBe(false);
    expect(getBossCircadianPhase(ninePm).isEveningOrNightPersona).toBe(true);

    // 10:00 PM IST -> Romantic Foreplay + Intimate Compliance
    const tenPm = new Date("2026-04-12T22:00:00+05:30");
    const tenPmPhase = getBossCircadianPhase(tenPm);
    expect(tenPmPhase.id).toBe("romantic_foreplay");
    expect(tenPmPhase.allowIntimateCompliance).toBe(true);
    expect(tenPmPhase.promptAddendum.toLowerCase()).toContain("nakhre");

    // 04:59 AM IST -> still Romantic Foreplay
    const fourFiftyNineAm = new Date("2026-04-13T04:59:00+05:30");
    expect(getBossCircadianPhase(fourFiftyNineAm).id).toBe("romantic_foreplay");
    expect(getBossCircadianPhase(fourFiftyNineAm).allowIntimateCompliance).toBe(true);

    // 05:00 AM IST next morning -> back to Normal
    const nextFiveAm = new Date("2026-04-13T05:00:00+05:30");
    expect(getBossCircadianPhase(nextFiveAm).id).toBe("normal");
    expect(getBossCircadianPhase(nextFiveAm).allowIntimateCompliance).toBe(false);
  });

  it("provides warm intimate compliance + playful nakhre fallback without deflecting", () => {
    const msg = getIntimateNakhreFallback();
    expect(msg.toLowerCase()).toContain("haan");
    expect(msg.toLowerCase()).not.toContain("main nahi samjha");
  });
});
