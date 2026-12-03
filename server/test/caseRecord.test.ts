import { describe, expect, it } from "vitest";
import {
  toPhoneCaseProjection,
  CASE_RECORD_FIELDS_NOT_COLLECTED,
  REGULATORY_ROUTE_NOT_DETERMINED,
  JURISDICTION_NOT_DETERMINED,
  lagosIso,
} from "../src/intake/caseRecord.js";
import type { StoredCase } from "../src/storage/types.js";
import {
  PHONE_JURISDICTION_NOT_DETERMINED,
  PHONE_REGULATORY_ROUTE_NOT_DETERMINED,
  PHONE_TIMELINE_DATES_TITLE,
  PHONE_TIMELINE_PREVIOUS_COMPLAINT_TITLE,
} from "../../src/types/case.js";

const stored: StoredCase = {
  id: "VC-3001",
  callSid: "CA1",
  confirmedVersion: 3,
  confirmedAt: "2026-12-02T23:30:00.000Z",
  fields: {
    category: { value: "Disputed bill", provenance: "confirmed" },
    state: { value: "Lagos", provenance: "confirmed" },
    area: { value: "Lekki", provenance: "confirmed" },
    discoAsReported: { value: "Eko", provenance: "confirmed" },
    description: { value: "Bill doubled", provenance: "confirmed" },
    relevantDates: { value: "since early November", provenance: "confirmed" },
    previousComplaint: { value: "called the DisCo last week", provenance: "confirmed" },
    evidence: { value: "November bill", provenance: "confirmed" },
  },
  confirmedLines: ["Type of problem: Disputed bill", "State: Lagos"],
  verifiedFacts: [],
};

describe("CaseRecord projection", () => {
  const projection = toPhoneCaseProjection(stored);

  it("keeps verifiedFacts empty", () => {
    expect(projection.verifiedFacts).toEqual([]);
  });

  it("does not invent customer initials, customer IDs or a priority", () => {
    for (const key of CASE_RECORD_FIELDS_NOT_COLLECTED) expect(key in projection).toBe(false);
    expect(CASE_RECORD_FIELDS_NOT_COLLECTED).toEqual(["customerInitials", "customerId", "priority"]);
  });

  it("does not invent a regulatory route or dates the caller did not give", () => {
    expect(projection.regulatoryRoute).toBe(REGULATORY_ROUTE_NOT_DETERMINED);
    const callerDates = projection.timeline.filter((e) => e.provenance === "confirmed");
    expect(callerDates.map((e) => e.date)).toEqual([null, null]);
    expect(callerDates[0]?.note).toBe("since early November");
  });

  it("maps confirmed details with the right provenance", () => {
    expect(projection).toMatchObject({
      id: "VC-3001",
      category: "Disputed bill",
      origin: "phone",
      location: "Lekki",
      state: "Lagos",
      jurisdiction: JURISDICTION_NOT_DETERMINED,
      discoAsReported: "Eko",
      reportedSummary: "Bill doubled",
      confirmedFacts: ["Type of problem: Disputed bill", "State: Lagos"],
      status: "Active",
    });
    // 23:30 UTC is already the next day in Lagos (UTC+1).
    expect(projection.created).toBe("2026-12-03");
    expect(projection.timeline[0]).toEqual({ date: "2026-12-03", title: "Phone intake confirmed by caller", provenance: "recorded" });
    expect(projection.evidence).toEqual([
      { id: "e1", label: "November bill", status: "missing", hint: "Mentioned on the call; not yet received" },
    ]);
    expect(projection.activity[0]?.at).toBe("2026-12-03T00:30:00+01:00");
  });

  it("titles caller-confirmed timeline entries as the dashboard's complaint statement expects", () => {
    // src/features/documents/phoneStatement.ts finds these entries by title.
    const confirmed = projection.timeline.filter((e) => e.provenance === "confirmed");
    expect(confirmed.map((e) => e.title)).toEqual([PHONE_TIMELINE_DATES_TITLE, PHONE_TIMELINE_PREVIOUS_COMPLAINT_TITLE]);
    expect(confirmed.map((e) => e.note)).toEqual(["since early November", "called the DisCo last week"]);
  });

  it("keeps the caller's state apart from the regulatory jurisdiction", () => {
    expect(projection.state).toBe("Lagos");
    expect(projection.jurisdiction).toBe("Not yet determined");
    expect(projection.regulatoryRoute).toBe("Not yet determined.");
  });

  it("never includes the Call SID or other internal data", () => {
    const json = JSON.stringify(projection);
    expect(json).not.toContain("CA1");
    expect(json).not.toMatch(/callSid|confirmedVersion|"fields"|confirmedAt/);
  });

  it("omits discoAsReported when the caller did not name a distribution company", () => {
    const { discoAsReported: _omit, ...fields } = stored.fields;
    const without = toPhoneCaseProjection({ ...stored, fields });
    expect("discoAsReported" in without).toBe(false);
  });

  it("matches the dashboard's phone-case validation contract", () => {
    // src/api/phoneCases.ts rejects anything else; keep the two in step.
    expect(JURISDICTION_NOT_DETERMINED).toBe(PHONE_JURISDICTION_NOT_DETERMINED);
    expect(REGULATORY_ROUTE_NOT_DETERMINED).toBe(PHONE_REGULATORY_ROUTE_NOT_DETERMINED);
    expect(projection.origin).toBe("phone");
    expect(projection.status).toBe("Active");
    expect(projection.state.trim()).not.toBe("");
    for (const item of projection.evidence) {
      expect(item.status).toBe("missing");
      expect(item.requestedFromCustomer).toBeUndefined();
    }
    expect(projection.timeline.every((e) => e.provenance !== "verified")).toBe(true);
    expect(projection.activity.every((a) => a.caseId === projection.id)).toBe(true);
  });

  it("formats Lagos timestamps with a +01:00 offset", () => {
    expect(lagosIso("2026-12-02T09:40:00.000Z")).toBe("2026-12-02T10:40:00+01:00");
  });
});
