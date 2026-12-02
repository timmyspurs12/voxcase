import { describe, expect, it } from "vitest";
import { REGULATORY_RECORDS } from "../data/regulatory";
import { CASES } from "../data/cases";
import { summariseRegulatory, REGULATORY_CATEGORIES } from "./regulatory";
import { toTimelineItem } from "./timeline";
import { evidenceCounts, sortEvidence } from "./evidence";
import { selectRecentActivity } from "./activity";

describe("regulatory summary", () => {
  it("keeps the four categories separate: 0 verified, 3 pending, 1 outdated, 3 unverified", () => {
    const s = summariseRegulatory(REGULATORY_RECORDS);
    expect(s).toEqual({ Verified: 0, "Pending review": 3, Outdated: 1, Unverified: 3, total: 7 });
  });

  it("is derived from the records, not hardcoded", () => {
    const s = summariseRegulatory([
      { ...REGULATORY_RECORDS[0], confidence: "Verified" },
      { ...REGULATORY_RECORDS[1], confidence: "Unverified" },
    ]);
    expect(s.Verified).toBe(1);
    expect(s.Unverified).toBe(1);
    expect(s["Pending review"]).toBe(0);
    expect(s.total).toBe(2);
  });

  it("category counts always add up to the total", () => {
    const s = summariseRegulatory(REGULATORY_RECORDS);
    expect(REGULATORY_CATEGORIES.reduce((n, c) => n + s[c.key], 0)).toBe(s.total);
  });
});

describe("timeline normalisation", () => {
  it("drops a note that repeats the provenance label", () => {
    const item = toTimelineItem({ date: "2026-11-01", title: "Bill received", note: "Reported, not checked", provenance: "reported" }, 0);
    expect(item.note).toBeUndefined();
    expect(item.provenance).toBe("reported");
  });

  it("keeps a meaningful note and labels unknown dates", () => {
    const item = toTimelineItem({ date: null, title: "First complaint", note: "Customer unsure", provenance: "unknown" }, 1);
    expect(item.note).toBe("Customer unsure");
    expect(item.when).toBe("Date not yet known");
  });
});

describe("evidence", () => {
  it("counts by status and sorts outstanding first", () => {
    const items = CASES[0].evidence;
    const counts = evidenceCounts(items);
    expect(counts.received + counts.requested + counts.missing).toBe(items.length);
    const order = sortEvidence(items).map((i) => i.status);
    const rank = { missing: 0, requested: 1, received: 2 } as const;
    expect(order.map((s) => rank[s])).toEqual([...order.map((s) => rank[s])].sort());
  });
});

describe("recent activity", () => {
  it("is newest first across cases and respects the limit", () => {
    const list = selectRecentActivity(CASES, 5);
    expect(list).toHaveLength(5);
    const times = list.map((a) => new Date(a.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(list[0].caseId).toBe("VC-2046");
  });
});
