import { describe, expect, it } from "vitest";
import { addDays, dayBounds, isIsoDay, localDate, localTime } from "@/lib/appointments";

describe("appointment time helpers", () => {
  it("bounds a local day in a UTC+2 zone (Kigali)", () => {
    const { from, to } = dayBounds("2026-12-08", "Africa/Kigali");
    expect(from.toISOString()).toBe("2026-12-07T22:00:00.000Z");
    expect(to.toISOString()).toBe("2026-12-08T22:00:00.000Z");
  });

  it("bounds a local day across a daylight-saving change", () => {
    // Europe/London moves from UTC+1 to UTC+0 on 2026-10-25: a 25-hour day.
    const { from, to } = dayBounds("2026-10-25", "Europe/London");
    expect(from.toISOString()).toBe("2026-10-24T23:00:00.000Z");
    expect(to.toISOString()).toBe("2026-10-26T00:00:00.000Z");
  });

  it("reads the local date and time of an instant", () => {
    const late = new Date("2026-12-07T23:30:00Z");
    expect(localDate("Africa/Kigali", late)).toBe("2026-12-08");
    expect(localTime("Africa/Kigali", late)).toBe("01:30");
    expect(localDate("UTC", late)).toBe("2026-12-07");
  });

  it("shifts days and validates day strings", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(isIsoDay("2026-12-08")).toBe(true);
    expect(isIsoDay("2026-13-45")).toBe(false);
    expect(isIsoDay("08/12/2026")).toBe(false);
    expect(isIsoDay(undefined)).toBe(false);
  });
});
