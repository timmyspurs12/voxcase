/**
 * GET /api/cases: the read-only dashboard API.
 *
 * Requests use Fastify's inject() against the started server. Cases are created
 * either through the repository (test fixtures) or through a LOCAL SIMULATION
 * of ConversationRelay. None of this is a real Twilio telephone call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CASES_API_PATH, isAuthorised } from "../src/api/cases.js";
import { JURISDICTION_NOT_DETERMINED, REGULATORY_ROUTE_NOT_DETERMINED } from "../src/intake/caseRecord.js";
import type { NewConfirmedCase, StoredCase } from "../src/storage/types.js";
import { expectedConfirmedLines } from "../src/storage/validation.js";
import {
  DETAILS,
  eventually,
  newCallSid,
  postTwilioForm,
  incomingCallParams,
  SimulatedRelay,
  startTestApp,
  type TestApp,
} from "./helpers.js";
import { createHash } from "node:crypto";

const TOKEN = "dashboard-token-for-tests-only-0123456789";
const DESCRIPTION = "My November bill is twice the usual amount";

function fixture(callSid: string): NewConfirmedCase {
  const fields: NewConfirmedCase["fields"] = {
    category: { value: "Disputed bill", provenance: "confirmed" },
    state: { value: "Lagos", provenance: "confirmed" },
    area: { value: "Lekki", provenance: "confirmed" },
    discoAsReported: { value: "Eko", provenance: "confirmed" },
    description: { value: DESCRIPTION, provenance: "confirmed" },
  };
  // The readback lines the caller would have heard for exactly these fields.
  return { callSid, confirmedVersion: 4, confirmedAt: "2026-12-02T09:40:00.000Z", fields, confirmedLines: expectedConfirmedLines(4, fields) };
}

async function get(t: TestApp, url: string, headers: Record<string, string> = {}) {
  const response = await t.app.server.fastify.inject({ method: "GET", url, headers });
  return response;
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
});
afterEach(() => {
  fetchSpy.mockRestore();
});

describe("dashboard API is not registered without a dashboard token", () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startTestApp({ dashboardToken: null });
  });
  afterEach(async () => {
    await t.close();
  });

  it("GET /api/cases returns 404 and no case data, even with a Bearer header", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    for (const headers of [{}, { authorization: `Bearer ${TOKEN}` }] as Array<Record<string, string>>) {
      const response = await get(t, CASES_API_PATH, headers);
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain("VC-3001");
      expect(response.body).not.toContain(DESCRIPTION);
    }
  });
});

describe("dashboard API with a configured token", () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startTestApp({ dashboardToken: TOKEN });
  });
  afterEach(async () => {
    await t.close();
  });

  const rejected = (body: string) => {
    expect(JSON.parse(body)).toEqual({ error: "Unauthorized" });
    expect(body).not.toContain(DESCRIPTION);
    expect(body).not.toContain(TOKEN);
  };

  it("missing Authorization header: 401 with a generic body", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    const response = await get(t, CASES_API_PATH);
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe('Bearer realm="voxcase-dashboard"');
    expect(response.headers["cache-control"]).toBe("no-store");
    rejected(response.body);
  });

  it("wrong token, wrong scheme, prefixes and extensions of the token: 401", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    const wrong = [
      `Bearer ${TOKEN.slice(0, -1)}x`,
      `Bearer ${TOKEN.slice(0, -1)}`,
      `Bearer ${TOKEN}x`,
      `Bearer  ${TOKEN}`,
      `Bearer ${TOKEN} extra`,
      `Basic ${TOKEN}`,
      `Token ${TOKEN}`,
      TOKEN,
      "Bearer",
      "Bearer ",
      "",
    ];
    for (const authorization of wrong) {
      const response = await get(t, CASES_API_PATH, { authorization });
      expect(response.statusCode, authorization).toBe(401);
      rejected(response.body);
    }
  });

  it("never accepts the token from a URL: any query string is rejected before authentication", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    for (const url of [`${CASES_API_PATH}?token=${TOKEN}`, `${CASES_API_PATH}?access_token=${TOKEN}`, `${CASES_API_PATH}?x=1`]) {
      for (const headers of [{}, { authorization: `Bearer ${TOKEN}` }] as Array<Record<string, string>>) {
        const response = await get(t, url, headers);
        expect(response.statusCode, url).toBe(400);
        expect(response.body).toBe(JSON.stringify({ error: "Bad request" }));
      }
    }
  });

  it("valid token: 200 with safe CaseRecord projections only", async () => {
    const callSid = newCallSid();
    await t.repo.createConfirmedCase(fixture(callSid));
    const response = await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();

    const body = JSON.parse(response.body) as { cases: Array<Record<string, unknown>> };
    expect(Object.keys(body)).toEqual(["cases", "review", "statementVersion", "statusChanges"]);
    // Without CASE_REVIEW_TOKEN, status changes are not available; review metadata is still reported.
    expect(body).toMatchObject({ review: { "VC-3001": { revision: 0, reviewedStatementVersion: null } }, statementVersion: 1, statusChanges: "not_configured" });
    expect(body.cases).toHaveLength(1);
    const c = body.cases[0] ?? {};
    expect(Object.keys(c).sort()).toEqual(
      [
        "activity",
        "category",
        "confirmedFacts",
        "created",
        "discoAsReported",
        "evidence",
        "id",
        "jurisdiction",
        "location",
        "nextAction",
        "origin",
        "recommendedActions",
        "regulatoryRoute",
        "reportedSummary",
        "state",
        "status",
        "timeline",
        "updated",
        "verifiedFacts",
      ].sort(),
    );
    expect(c).toMatchObject({
      id: "VC-3001",
      origin: "phone",
      state: "Lagos",
      jurisdiction: JURISDICTION_NOT_DETERMINED,
      regulatoryRoute: REGULATORY_ROUTE_NOT_DETERMINED,
      discoAsReported: "Eko",
      verifiedFacts: [],
    });
    // Nothing internal leaves the server.
    expect(response.body).not.toContain(callSid);
    expect(response.body).not.toMatch(/callSid|confirmedVersion|"fields"|outcome|failureReason|provenance":"verified"/);
  });

  it("returns an empty list when no case exists", async () => {
    const response = await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ cases: [], review: {}, statementVersion: 1, statusChanges: "not_configured" });
  });

  it("the Bearer scheme is case-insensitive", async () => {
    const response = await get(t, CASES_API_PATH, { authorization: `bearer ${TOKEN}` });
    expect(response.statusCode).toBe(200);
  });

  it("offers no write endpoints", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const response = await t.app.server.fastify.inject({
        method,
        url: CASES_API_PATH,
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        payload: JSON.stringify({ status: "Ready" }),
      });
      expect(response.statusCode, method).toBe(404);
    }
    expect(await t.repo.listCases()).toEqual([]);
  });

  it("a stored case missing a required detail is left out, and only its reference is logged", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    // Both repositories now refuse to store an incomplete case, so a record
    // like this can only come from outside the storage contract (for example
    // a hand-edited database). The API must still leave it out safely.
    const incomplete: StoredCase = {
      id: "VC-3002",
      callSid: newCallSid(),
      confirmedVersion: 2,
      confirmedAt: "2026-12-02T09:41:00.000Z",
      fields: { category: { value: "Metering", provenance: "confirmed" } },
      confirmedLines: ["Type of problem: Metering"],
      verifiedFacts: [],
    };
    const listCases = t.repo.listCases.bind(t.repo);
    t.repo.listCases = async () => [...(await listCases()), incomplete];
    const response = await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { cases: Array<{ id: string }> };
    expect(body.cases.map((c) => c.id)).toEqual(["VC-3001"]);
    expect(t.logs.text()).toContain("VC-3002");
    expect(t.logs.text()).not.toContain("Metering");
  });

  it("lists newest references first", async () => {
    for (let i = 0; i < 3; i += 1) await t.repo.createConfirmedCase(fixture(newCallSid()));
    const response = await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });
    const body = JSON.parse(response.body) as { cases: Array<{ id: string }> };
    expect(body.cases.map((c) => c.id)).toEqual(["VC-3003", "VC-3002", "VC-3001"]);
  });

  it("logs never contain the token, the Authorization header or case content", async () => {
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    await get(t, CASES_API_PATH);
    await get(t, CASES_API_PATH, { authorization: `Bearer wrong-${TOKEN}` });
    await get(t, `${CASES_API_PATH}?token=${TOKEN}`);
    await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });
    const logs = t.logs.text();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toContain(TOKEN);
    expect(logs).not.toContain(DESCRIPTION);
    expect(logs).not.toContain("Lekki");
    expect(logs).not.toMatch(/Bearer/i);
  });

  it("Twilio routes still require a valid signature when the API is enabled", async () => {
    const callSid = newCallSid();
    const unsigned = await postTwilioForm(t.app, "/twiml", incomingCallParams(callSid), null);
    expect(unsigned.statusCode).toBe(403);
    // The dashboard token is not a Twilio credential.
    const withToken = await t.app.server.fastify.inject({
      method: "POST",
      url: "/twiml",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(incomingCallParams(callSid)).toString(),
    });
    expect(withToken.statusCode).toBe(403);
  });

  it("end to end: a case confirmed on a simulated call (not a phone call) is listed without its Call SID", async () => {
    const relay = new SimulatedRelay(t.port);
    await relay.connect();
    const callSid = newCallSid();
    relay.setup(callSid);
    await relay.prompt("Yes");
    await relay.prompt(DETAILS.first);
    await relay.prompt(DETAILS.description);
    await relay.prompt(DETAILS.finished);
    expect(await relay.prompt("yes")).toContain("V C 3 0 0 1");
    relay.close();
    await eventually(async () => (await t.repo.getOutcome(callSid))?.outcome === "Confirmed");

    const response = await get(t, CASES_API_PATH, { authorization: `Bearer ${TOKEN}` });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { cases: Array<Record<string, unknown>> };
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]).toMatchObject({
      id: "VC-3001",
      origin: "phone",
      category: "Disputed bill",
      state: "Lagos",
      location: "Lekki",
      jurisdiction: JURISDICTION_NOT_DETERMINED,
      verifiedFacts: [],
    });
    expect(response.body).not.toContain(callSid);
  });
});

describe("isAuthorised", () => {
  const expected = createHash("sha256").update(TOKEN).digest();
  it("accepts only the exact Bearer token", () => {
    expect(isAuthorised(`Bearer ${TOKEN}`, expected)).toBe(true);
    expect(isAuthorised(`Bearer ${TOKEN.toUpperCase()}`, expected)).toBe(false);
    expect(isAuthorised(undefined, expected)).toBe(false);
    expect(isAuthorised(["Bearer", TOKEN], expected)).toBe(false);
    expect(isAuthorised("Bearer ", expected)).toBe(false);
  });
});
