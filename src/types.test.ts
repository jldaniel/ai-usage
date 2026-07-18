import { describe, expect, test } from "bun:test";
import { buildWindows } from "./report";
import { compareDays, isValidDay, localDay, parseDay, shiftDay } from "./types";

describe("calendar dates", () => {
  test("parses canonical dates with UTC calendar fields", () => {
    const parsed = parseDay("2024-02-29");

    expect(parsed).not.toBeNull();
    expect(parsed?.getUTCFullYear()).toBe(2024);
    expect(parsed?.getUTCMonth()).toBe(1);
    expect(parsed?.getUTCDate()).toBe(29);
    expect(parsed?.getUTCHours()).toBe(0);
  });

  test("validates real dates in canonical form", () => {
    expect(isValidDay("2024-02-29")).toBe(true);
    expect(isValidDay("2026-02-29")).toBe(false);
    expect(isValidDay("2026-13-01")).toBe(false);
    expect(isValidDay("2026-04-31")).toBe(false);
    expect(isValidDay("2026-7-18")).toBe(false);
    expect(isValidDay("2026-07-18T00:00:00Z")).toBe(false);
  });

  test("shifts across month, year, leap-day, and daylight-saving boundaries", () => {
    expect(shiftDay("2026-07-01", -1)).toBe("2026-06-30");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftDay("2024-02-29", 1)).toBe("2024-03-01");
    expect(shiftDay("2026-03-08", -1)).toBe("2026-03-07");
    expect(shiftDay("2026-11-01", 1)).toBe("2026-11-02");
  });

  test("requires a valid date and a whole-day shift", () => {
    expect(() => shiftDay("2026-02-29", 1)).toThrow(RangeError);
    expect(() => shiftDay("2026-07-18", 0.5)).toThrow(RangeError);
  });

  test("compares canonical dates", () => {
    expect(compareDays("2024-02-29", "2024-03-01")).toBe(-1);
    expect(compareDays("2026-07-18", "2026-07-18")).toBe(0);
    expect(compareDays("2027-01-01", "2026-12-31")).toBe(1);
  });
});

describe("localDay", () => {
  test("converts an instant to the local calendar day", () => {
    const localNoon = new Date(2026, 0, 15, 12).toISOString();
    expect(localDay(localNoon)).toBe("2026-01-15");
  });

  test("rejects invalid timestamps", () => {
    expect(localDay("not-a-timestamp")).toBeNull();
  });
});

describe("report windows", () => {
  test("builds inclusive windows from calendar dates", () => {
    expect(buildWindows("2026-07-18", "2025-12-31")).toEqual([
      { name: "Today", since: "2026-07-18", until: "2026-07-18" },
      { name: "Last 7 days", since: "2026-07-12", until: "2026-07-18" },
      { name: "Month to date", since: "2026-07-01", until: "2026-07-18" },
      { name: "All time", since: "2025-12-31", until: "2026-07-18" },
    ]);
  });
});
