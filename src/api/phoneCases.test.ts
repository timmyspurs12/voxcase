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
