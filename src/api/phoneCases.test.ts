import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPhoneCases, parsePhoneCase, parsePhoneCasesResponse, PHONE_CASES_PATH } from "./phoneCases";
import { jsonResponse, mockFetch, phoneCaseJson, TEST_TOKEN } from "../test/phoneCaseFixtures";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parsePhoneCase", () => {
  it("accepts a well-formed phone case and keeps only phone intake fields", () => {
    const parsed = parsePhoneCase(
      phoneCaseJson({ callSid: "CA0123", confirmedVersion: 3, customerInitials: "A.B.", customerId: "C-1", priority: "High" }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({ id: "VC-3001", origin: "phone", state: "Lagos", discoAsReported: "Eko", verifiedFacts: [] });
    const json = JSON.stringify(parsed);
    expect(json).not.toMatch(/callSid|CA0123|confirmedVersion/);
    expect(parsed).not.toHaveProperty("customerInitials");
    expect(parsed).not.toHaveProperty("customerId");
    expect(parsed).not.toHaveProperty("priority");
  });

  it("a correctly projected phone case passes with its values intact", () => {
    const parsed = parsePhoneCase(phoneCaseJson());
    expect(parsed).toEqual({
      id: "VC-3001",
      origin: "phone",
      category: "Disputed bill",
      location: "Lekki",
      state: "Lagos",
      jurisdiction: "Not yet determined",
      discoAsReported: "Eko",
      status: "Active",
      created: "2026-12-05",
      updated: "2026-12-05",
      nextAction: "Review phone intake",
      reportedSummary: "My November bill is twice the usual amount",
      confirmedFacts: ["Type of problem: Disputed bill", "State: Lagos", "Area: Lekki"],
      verifiedFacts: [],
      timeline: [{ date: "2026-12-05", title: "Phone intake confirmed by caller", provenance: "recorded" }],
      evidence: [{ id: "e1", label: "November bill", status: "missing", hint: "Mentioned on the call; not yet received" }],
      recommendedActions: [
        "Review the confirmed phone intake.",
        "Determine the regulatory route before preparing any submission.",
      ],
      regulatoryRoute: "Not yet determined.",
      activity: [{ title: "Phone intake confirmed by caller", caseId: "VC-3001", at: "2026-12-05T10:40:00+01:00" }],
    });
    // Optional parts of a projection may be absent.
    expect(parsePhoneCase(phoneCaseJson({ discoAsReported: undefined, evidence: [] }))).not.toBeNull();
  });

  it("requires a non-empty state", () => {
    for (const state of [undefined, "", "   ", null, 7]) {
      expect(parsePhoneCase(phoneCaseJson({ state })), String(state)).toBeNull();
    }
  });

  it("rejects any jurisdiction other than \"Not yet determined\", including the state supplied as jurisdiction", () => {
    for (const jurisdiction of ["Lagos", "Lagos State", "Federal", "", "Not yet determined.", "not yet determined", undefined]) {
      expect(parsePhoneCase(phoneCaseJson({ jurisdiction })), String(jurisdiction)).toBeNull();
    }
  });

  it("rejects a purported regulatory route", () => {
    for (const regulatoryRoute of [
      "Lagos State Electricity Regulatory Commission",
      "NERC Forum Office, Lagos",
      "Not yet determined",
      "",
      undefined,
    ]) {
      expect(parsePhoneCase(phoneCaseJson({ regulatoryRoute })), String(regulatoryRoute)).toBeNull();
    }
  });

  it("accepts the four case statuses and nothing else", () => {
    for (const status of ["Active", "Awaiting", "Ready", "Documented"]) {
      expect(parsePhoneCase(phoneCaseJson({ status }))?.status, status).toBe(status);
    }
    for (const status of ["Closed", "active", "", null, 1]) {
      expect(parsePhoneCase(phoneCaseJson({ status })), String(status)).toBeNull();
    }
  });

  it("accepts only evidence the caller mentioned (missing), never received or requested", () => {
    const item = { id: "e1", label: "November bill" };
    expect(parsePhoneCase(phoneCaseJson({ evidence: [{ ...item, status: "received" }] }))).toBeNull();
    expect(parsePhoneCase(phoneCaseJson({ evidence: [{ ...item, status: "requested" }] }))).toBeNull();
    expect(parsePhoneCase(phoneCaseJson({ evidence: [{ ...item, status: "missing", requestedFromCustomer: true }] }))).toBeNull();
    expect(
      parsePhoneCase(phoneCaseJson({ evidence: [{ ...item, status: "missing" }, { id: "e2", label: "Receipt", status: "received" }] })),
    ).toBeNull();
    expect(parsePhoneCase(phoneCaseJson({ evidence: [{ ...item, status: "missing" }] }))?.evidence).toEqual([
      { ...item, status: "missing" },
    ]);
  });

  it("requires origin to be exactly \"phone\"", () => {
    for (const origin of [undefined, "demo", "Phone", "", null]) {
      expect(parsePhoneCase(phoneCaseJson({ origin })), String(origin)).toBeNull();
    }
  });

  it("requires verifiedFacts to be present and empty", () => {
    expect(parsePhoneCase(phoneCaseJson({ verifiedFacts: ["Meter checked"] }))).toBeNull();
    expect(parsePhoneCase(phoneCaseJson({ verifiedFacts: undefined }))).toBeNull();
    expect(parsePhoneCase(phoneCaseJson({ verifiedFacts: "none" }))).toBeNull();
  });

  it("rejects a timeline entry claiming independent verification", () => {
    expect(
      parsePhoneCase(phoneCaseJson({ timeline: [{ date: null, title: "Meter tested", provenance: "verified" }] })),
    ).toBeNull();
  });

  it.each([
    ["a non-object", "VC-3001"],
    ["a bad reference", phoneCaseJson({ id: "3001" })],
    ["a reference with markup", phoneCaseJson({ id: "VC-3001<b>" })],
    ["a missing category", phoneCaseJson({ category: undefined })],
    ["an empty summary", phoneCaseJson({ reportedSummary: "  " })],
    ["an unknown status", phoneCaseJson({ status: "Closed" })],
    ["a malformed created date", phoneCaseJson({ created: "5 Dec 2026" })],
    ["a non-string state", phoneCaseJson({ state: 7 })],
    ["confirmed facts that are not strings", phoneCaseJson({ confirmedFacts: [1, 2] })],
    ["a timeline that is not a list", phoneCaseJson({ timeline: {} })],
    ["an evidence item with an unknown status", phoneCaseJson({ evidence: [{ id: "e1", label: "Bill", status: "lost" }] })],
    ["activity for another case", phoneCaseJson({ activity: [{ title: "x", caseId: "VC-2041", at: "2026-12-05T10:40:00+01:00" }] })],
    ["activity with an invalid timestamp", phoneCaseJson({ activity: [{ title: "x", caseId: "VC-3001", at: "yesterday" }] })],
  ])("rejects %s", (_label, value) => {
    expect(parsePhoneCase(value)).toBeNull();
  });
});

describe("parsePhoneCasesResponse", () => {
  it("rejects a body without a cases list", () => {
    expect(parsePhoneCasesResponse(null)).toBeNull();
    expect(parsePhoneCasesResponse([])).toBeNull();
    expect(parsePhoneCasesResponse({ cases: "x" })).toBeNull();
  });

  it("keeps valid records and counts the rejected ones", () => {
    const parsed = parsePhoneCasesResponse({
      cases: [phoneCaseJson(), phoneCaseJson({ id: "VC-3002", origin: "demo" }), { id: "VC-3003" }],
    });
    expect(parsed?.cases.map((c) => c.id)).toEqual(["VC-3001"]);
    expect(parsed?.rejected).toBe(2);
  });
});

describe("fetchPhoneCases", () => {
  it("calls the relative API path with the token only in the Authorization header", async () => {
    const spy = mockFetch(async () => jsonResponse({ cases: [phoneCaseJson()] }));
    const result = await fetchPhoneCases(TEST_TOKEN);
    expect(result).toMatchObject({ ok: true, rejected: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe(PHONE_CASES_PATH);
    expect(String(url)).not.toContain(TEST_TOKEN);
    expect(String(url)).not.toMatch(/^https?:|localhost|127\.0\.0\.1/);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TEST_TOKEN}`);
    expect(init).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store", redirect: "error" });
  });

  it.each([
    [401, "unauthorized"],
    [403, "unauthorized"],
    [404, "unavailable"],
    [500, "unavailable"],
    [502, "unavailable"],
  ])("maps HTTP %i to %s", async (status, error) => {
    mockFetch(async () => jsonResponse({ error: "x" }, status));
    expect(await fetchPhoneCases(TEST_TOKEN)).toEqual({ ok: false, error });
  });

  it("treats an HTML page (no API behind a static host) as unavailable", async () => {
    mockFetch(async () => new Response("<!doctype html><html></html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await fetchPhoneCases(TEST_TOKEN)).toEqual({ ok: false, error: "unavailable" });
  });

  it("reports unparseable JSON and a wrong body shape as malformed", async () => {
    mockFetch(async () => new Response("{not json", { status: 200, headers: { "content-type": "application/json" } }));
    expect(await fetchPhoneCases(TEST_TOKEN)).toEqual({ ok: false, error: "malformed" });
    mockFetch(async () => jsonResponse([phoneCaseJson()]));
    expect(await fetchPhoneCases(TEST_TOKEN)).toEqual({ ok: false, error: "malformed" });
  });

  it("reports a network failure", async () => {
    mockFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await fetchPhoneCases(TEST_TOKEN)).toEqual({ ok: false, error: "network" });
  });
});

describe("review metadata", () => {
  const meta = (review: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    review,
    statementVersion: 1,
    statusChanges: "enabled",
    ...extra,
  });

  it("reads review positions, the server's statement version and availability, kept beside the cases", () => {
    const parsed = parsePhoneCasesResponse({
      cases: [phoneCaseJson(), phoneCaseJson({ id: "VC-3002", status: "Ready" })],
      ...meta({ "VC-3001": { revision: 0, reviewedStatementVersion: null }, "VC-3002": { revision: 1, reviewedStatementVersion: 1 } }),
    });
    expect(parsed).toEqual({
      cases: [expect.objectContaining({ id: "VC-3001", status: "Active" }), expect.objectContaining({ id: "VC-3002", status: "Ready" })],
      rejected: 0,
      review: { "VC-3001": { revision: 0, reviewedStatementVersion: null }, "VC-3002": { revision: 1, reviewedStatementVersion: 1 } },
      statementVersion: 1,
      statusChanges: "enabled",
    });
    // Nothing from the metadata is put on the CaseRecord.
    for (const c of parsed!.cases) {
      expect(Object.keys(c)).not.toContain("revision");
      expect(Object.keys(c)).not.toContain("reviewedStatementVersion");
    }
  });

  it("treats an older server ({ cases } only) as unsupported and shows only Active cases", () => {
    expect(parsePhoneCasesResponse({ cases: [phoneCaseJson(), phoneCaseJson({ id: "VC-3002", status: "Ready" })] })).toEqual({
      cases: [expect.objectContaining({ id: "VC-3001" })],
      rejected: 1,
      review: {},
      statementVersion: null,
      statusChanges: "unsupported",
    });
  });

  it("refuses incomplete or invalid metadata as a whole", () => {
    const cases = [phoneCaseJson()];
    const ok = { "VC-3001": { revision: 0, reviewedStatementVersion: null } };
    for (const body of [
      { cases, review: ok },
      { cases, ...meta(ok, { statementVersion: 0 }) },
      { cases, ...meta(ok, { statementVersion: "1" }) },
      { cases, ...meta(ok, { statusChanges: "on" }) },
      { cases, ...meta(ok, { statusChanges: undefined }) },
      { cases, ...meta(ok, { review: [] }) },
    ]) {
      expect(parsePhoneCasesResponse(body), JSON.stringify(body)).toBeNull();
    }
  });

  it("drops a case whose review entry is missing, malformed or inconsistent with its status", () => {
    const run = (status: string, entry: unknown) =>
      parsePhoneCasesResponse({ cases: [phoneCaseJson({ status })], ...meta(entry === undefined ? {} : { "VC-3001": entry }) });
    for (const [status, entry] of [
      ["Active", undefined],
      ["Active", { revision: -1, reviewedStatementVersion: null }],
      ["Active", { revision: 1.5, reviewedStatementVersion: null }],
      ["Active", { revision: 0, reviewedStatementVersion: 0 }],
      ["Ready", { revision: 1, reviewedStatementVersion: null }],
      ["Awaiting", { revision: 0, reviewedStatementVersion: null }],
      ["Documented", { revision: 0, reviewedStatementVersion: null }],
    ] as const) {
      expect(run(status, entry), `${status} ${JSON.stringify(entry)}`).toMatchObject({ cases: [], rejected: 1 });
    }
    expect(run("Awaiting", { revision: 1, reviewedStatementVersion: null })).toMatchObject({ rejected: 0 });
    // An inherited property is not a review entry.
    expect(parsePhoneCasesResponse({ cases: [phoneCaseJson({ id: "VC-3001" })], ...meta(Object.create({ "VC-3001": { revision: 0, reviewedStatementVersion: null } })) })).toMatchObject({ rejected: 1 });
  });

  it("enforces the exact review contract: reviewedStatementVersion is non-null if and only if the case is Ready", () => {
    const run = (status: string, entry: unknown) =>
      parsePhoneCasesResponse({ cases: [phoneCaseJson({ status })], ...meta({ "VC-3001": entry }) });
    // Valid combinations: shown, with the entry kept exactly.
    for (const [status, entry] of [
      ["Ready", { revision: 1, reviewedStatementVersion: 1 }],
      ["Ready", { revision: 4, reviewedStatementVersion: 2 }],
      ["Active", { revision: 0, reviewedStatementVersion: null }],
      ["Active", { revision: 2, reviewedStatementVersion: null }],
      ["Awaiting", { revision: 1, reviewedStatementVersion: null }],
      ["Documented", { revision: 2, reviewedStatementVersion: null }],
    ] as const) {
      expect(run(status, entry), `${status} ${JSON.stringify(entry)}`).toMatchObject({
        cases: [expect.objectContaining({ id: "VC-3001", status })],
        rejected: 0,
        review: { "VC-3001": entry },
      });
    }
    // Invalid combinations: not shown, counted as rejected, and no review entry kept.
    for (const [status, entry] of [
      ["Ready", { revision: 1, reviewedStatementVersion: null }],
      ["Active", { revision: 2, reviewedStatementVersion: 1 }],
      ["Active", { revision: 0, reviewedStatementVersion: 1 }],
      ["Awaiting", { revision: 1, reviewedStatementVersion: 1 }],
      ["Documented", { revision: 2, reviewedStatementVersion: 1 }],
      // The existing revision and value checks still apply.
      ["Ready", { revision: 0, reviewedStatementVersion: 1 }],
      ["Ready", { revision: 1, reviewedStatementVersion: 0 }],
      ["Ready", { revision: 1, reviewedStatementVersion: 1.5 }],
      ["Ready", { revision: 1, reviewedStatementVersion: "1" }],
      ["Ready", { revision: 1 }],
      ["Documented", { revision: 0, reviewedStatementVersion: null }],
    ] as const) {
      expect(run(status, entry), `${status} ${JSON.stringify(entry)}`).toEqual({
        cases: [],
        rejected: 1,
        review: {},
        statementVersion: 1,
        statusChanges: "enabled",
      });
    }
    // One broken entry does not hide a valid case beside it.
    const mixed = parsePhoneCasesResponse({
      cases: [phoneCaseJson({ id: "VC-3001", status: "Awaiting" }), phoneCaseJson({ id: "VC-3002", status: "Ready" })],
      ...meta({ "VC-3001": { revision: 1, reviewedStatementVersion: 1 }, "VC-3002": { revision: 1, reviewedStatementVersion: 1 } }),
    });
    expect(mixed).toMatchObject({ cases: [expect.objectContaining({ id: "VC-3002" })], rejected: 1, review: { "VC-3002": { revision: 1, reviewedStatementVersion: 1 } } });
    expect(Object.keys(mixed!.review)).toEqual(["VC-3002"]);
  });

  it("a phone case in any status still never carries verified facts, received evidence or a route", () => {
    for (const status of ["Active", "Awaiting", "Ready", "Documented"]) {
      expect(parsePhoneCase(phoneCaseJson({ status, verifiedFacts: ["Meter read"] })), status).toBeNull();
      expect(parsePhoneCase(phoneCaseJson({ status, evidence: [{ id: "e", label: "Bill", status: "received" }] })), status).toBeNull();
      expect(parsePhoneCase(phoneCaseJson({ status, regulatoryRoute: "NERC Forum" })), status).toBeNull();
      expect(parsePhoneCase(phoneCaseJson({ status, jurisdiction: "Lagos" })), status).toBeNull();
    }
  });
});
