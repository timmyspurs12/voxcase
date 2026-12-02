import { describe, expect, it } from "vitest";
import { formatLongDate, formatRelativeDateTime } from "./format";
import { DEMO_NOW } from "../data/demoClock";

describe("date formatting against DEMO_NOW", () => {
  it("formats the dashboard date line", () => {
    expect(formatLongDate(DEMO_NOW)).toMatch(/^Wednesday,? 2 December 2026$/);
  });

  it("labels relative dates", () => {
    expect(formatRelativeDateTime("2026-12-02T09:40:00+01:00")).toBe("Today, 09:40");
    expect(formatRelativeDateTime("2026-12-01T16:05:00+01:00")).toBe("Yesterday, 16:05");
    expect(formatRelativeDateTime("2026-11-30T14:10:00+01:00")).toMatch(/^Mon 30 Nov$/);
    expect(formatRelativeDateTime("2026-11-18T15:00:00+01:00")).toBe("18 Nov");
  });

  it("uses Lagos time, not UTC, at the day boundary", () => {
    // 23:30 UTC on 1 Dec is 00:30 on 2 Dec in Lagos.
    expect(formatRelativeDateTime("2026-12-01T23:30:00Z")).toBe("Today, 00:30");
    // 22:30 UTC on 1 Dec is 23:30 on 1 Dec in Lagos.
    expect(formatRelativeDateTime("2026-12-01T22:30:00Z")).toBe("Yesterday, 23:30");
  });
});
