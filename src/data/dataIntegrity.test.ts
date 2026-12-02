import { describe, expect, it } from "vitest";
import { CASES } from "./cases";
import { DEMO_NOW, DEMO_TODAY } from "./demoClock";
import { REGULATORY_RECORDS } from "./regulatory";
import { PROVENANCE_LABELS } from "../types/case";
import { calendarDate, formatRelativeDateTime } from "../utils/format";

const lagosDay = (iso: string) => calendarDate(new Date(iso));

describe("demo data integrity against the fixed clock", () => {
  it("DEMO_TODAY is the Lagos calendar date of DEMO_NOW", () => {
    expect(calendarDate(DEMO_NOW)).toBe(DEMO_TODAY);
  });

  it("no case, event or activity is dated after DEMO_NOW", () => {
    for (const c of CASES) {
      expect(c.created <= DEMO_TODAY, `${c.id} created`).toBe(true);
      expect(c.updated <= DEMO_TODAY, `${c.id} updated`).toBe(true);
      expect(c.created <= c.updated, `${c.id} created before updated`).toBe(true);
      for (const e of c.timeline) {
        if (e.date) expect(e.date <= DEMO_TODAY, `${c.id} timeline ${e.title}`).toBe(true);
      }
      for (const a of c.activity) {
        expect(new Date(a.at).getTime() <= DEMO_NOW.getTime(), `${c.id} activity ${a.title}`).toBe(true);
        expect(a.caseId).toBe(c.id);
      }
    }
  });

  it("each case's `updated` equals its latest activity date (Lagos time)", () => {
    for (const c of CASES) {
      const latest = c.activity.map((a) => a.at).sort().at(-1)!;
      expect(c.updated, c.id).toBe(lagosDay(latest));
    }
  });

  it("no timeline note repeats its provenance label", () => {
    for (const c of CASES) {
      for (const e of c.timeline) {
        if (!e.note) continue;
        expect(e.note.trim().toLowerCase(), `${c.id}: ${e.title}`).not.toBe(PROVENANCE_LABELS[e.provenance].toLowerCase());
      }
    }
  });

  it('only activity on 2026-12-02 is labelled "Today"', () => {
    let todayCount = 0;
    for (const c of CASES) {
      for (const a of c.activity) {
        const label = formatRelativeDateTime(a.at);
        const isDemoDay = lagosDay(a.at) === DEMO_TODAY;
        expect(label.startsWith("Today"), `${a.caseId} ${a.at} → ${label}`).toBe(isDemoDay);
        if (isDemoDay) todayCount += 1;
      }
    }
    expect(todayCount).toBe(3);
  });

  it("regulatory records never claim a check date in the future", () => {
    for (const r of REGULATORY_RECORDS) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(r.lastChecked)) expect(r.lastChecked <= DEMO_TODAY).toBe(true);
    }
  });
});
