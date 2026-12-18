import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { brtDateFromUtc, classifyEventDates, type BusinessDayMap } from "@workspace/calc";
import { truncateAll, seedCalendar } from "./helpers";
import { loadCalendarMap } from "../services/calendar";

describe("01 — Calendar & BRT cutoff", () => {
  beforeAll(async () => {
    await truncateAll();
    await seedCalendar("2024-12-25", "2025-01-10");
  });

  beforeEach(() => {});

  it("brtDateFromUtc classifies last ms of BRT day to that day, first ms of next BRT day to the next", () => {
    // 2025-01-02 23:59:59.999 BRT = 2025-01-03 02:59:59.999 UTC
    const lastMsBrt = "2025-01-03T02:59:59.999Z";
    expect(brtDateFromUtc(lastMsBrt)).toBe("2025-01-02");

    // First ms of 2025-01-03 BRT = 2025-01-03 03:00:00.000 UTC
    const firstMsNext = "2025-01-03T03:00:00.000Z";
    expect(brtDateFromUtc(firstMsNext)).toBe("2025-01-03");
  });

  it("investment cotizes D+1 (next business day after request) — NEVER same day", async () => {
    const calendar: BusinessDayMap = await loadCalendarMap();
    // Friday 2025-01-03 23:59:59.999 BRT = 2025-01-04T02:59:59.999Z
    const lastFri = classifyEventDates("investment", "2025-01-04T02:59:59.999Z", calendar);
    expect(lastFri.requestBusinessDate).toBe("2025-01-03"); // Friday
    expect(lastFri.cotizationBusinessDate).toBe("2025-01-06"); // Monday (skip weekend)
    expect(lastFri.paymentBusinessDate).toBe("2025-01-07"); // Tuesday
  });

  it("redemption cotizes D+1 and pays D+2 (business-day arithmetic)", async () => {
    const calendar: BusinessDayMap = await loadCalendarMap();
    const dates = classifyEventDates("redemption", "2025-01-02T15:00:00Z", calendar); // Thu 12:00 BRT
    expect(dates.requestBusinessDate).toBe("2025-01-02"); // Thursday
    expect(dates.cotizationBusinessDate).toBe("2025-01-03"); // Friday
    expect(dates.paymentBusinessDate).toBe("2025-01-06"); // Monday (skip weekend)
  });

  // D solicitação === raw BRT calendar date of receipt. It is NEVER rolled
  // forward to a business day. D cotização is always the next business day
  // strictly after D solicitação.
  it("Saturday request keeps Saturday as D solicitação, cotizes on Monday", async () => {
    const calendar: BusinessDayMap = await loadCalendarMap();
    // 2025-01-04 is a Saturday. First ms of Sat BRT = 2025-01-04T03:00:00.000Z.
    const sat = classifyEventDates("investment", "2025-01-04T03:00:00.000Z", calendar);
    expect(sat.requestBusinessDate).toBe("2025-01-04"); // Saturday (not a business day)
    expect(sat.cotizationBusinessDate).toBe("2025-01-06"); // Monday
    expect(sat.paymentBusinessDate).toBe("2025-01-07"); // Tuesday
  });

  it("Sunday request keeps Sunday as D solicitação, cotizes on Monday", async () => {
    const calendar: BusinessDayMap = await loadCalendarMap();
    // 2025-01-05 Sunday 12:00 BRT = 2025-01-05T15:00:00Z
    const sun = classifyEventDates("redemption", "2025-01-05T15:00:00Z", calendar);
    expect(sun.requestBusinessDate).toBe("2025-01-05"); // Sunday
    expect(sun.cotizationBusinessDate).toBe("2025-01-06"); // Monday
    expect(sun.paymentBusinessDate).toBe("2025-01-07"); // Tuesday
  });

  it("Friday request keeps Friday as D solicitação, cotizes on Monday", async () => {
    const calendar: BusinessDayMap = await loadCalendarMap();
    // 2025-01-03 Friday 12:00 BRT = 2025-01-03T15:00:00Z
    const fri = classifyEventDates("investment", "2025-01-03T15:00:00Z", calendar);
    expect(fri.requestBusinessDate).toBe("2025-01-03"); // Friday
    expect(fri.cotizationBusinessDate).toBe("2025-01-06"); // Monday (skip weekend)
    expect(fri.paymentBusinessDate).toBe("2025-01-07"); // Tuesday
  });

  it("Holiday request keeps the holiday date as D solicitação, cotizes on next business day", async () => {
    // Mark 2025-01-07 (Tue) as a holiday to simulate a non-business
    // weekday. Recompute the calendar map after seeding the override.
    await seedCalendar("2024-12-25", "2025-01-10", { holidays: ["2025-01-07"] });
    const calendar: BusinessDayMap = await loadCalendarMap();
    // 2025-01-07 Tue 12:00 BRT = 2025-01-07T15:00:00Z (holiday)
    const hol = classifyEventDates("investment", "2025-01-07T15:00:00Z", calendar);
    expect(hol.requestBusinessDate).toBe("2025-01-07"); // Holiday (not a business day)
    expect(hol.cotizationBusinessDate).toBe("2025-01-08"); // Wednesday
    expect(hol.paymentBusinessDate).toBe("2025-01-09"); // Thursday
  });
});
