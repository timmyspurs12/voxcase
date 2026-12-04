/**
 * POST /api/cases/:id/status through the real TAC/Fastify server: when the
 * route exists, the order of checks (authentication before any body is read),
 * token separation, every response code, and that no token, caller reference,
 * request body or Call SID reaches a response or a log line.
 *
 * Requests use Fastify's inject() and, where the transport matters (an
 * oversized body), a real TCP connection to the listening port. Cases are
 * created through the repository. No telephone call is involved.
 */
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CASES_API_PATH, STATUS_CHANGE_BODY_LIMIT } from "../src/api/cases.js";
import type { NewConfirmedCase } from "../src/storage/types.js";
import { expectedConfirmedLines } from "../src/storage/validation.js";
import { InMemoryRepository } from "../src/storage/memory.js";
import { PHONE_STATEMENT_VERSION } from "../src/review/transitions.js";
import { newCallSid, startTestApp, type TestApp } from "./helpers.js";

const DASHBOARD = "dashboard-token-for-tests-only-0123456789";
const REVIEW = "case-review-token-for-tests-only-ABCDEFGH";
const DESCRIPTION = "Estimated bill doubled after the meter was replaced";
const CLOCK = new Date("2026-12-03T11:15:00.000Z");

function fixture(callSid: string): NewConfirmedCase {
  const fields: NewConfirmedCase["fields"] = {
    category: { value: "Disputed bill", provenance: "confirmed" },
    state: { value: "Lagos", provenance: "confirmed" },
    area: { value: "Yaba", provenance: "confirmed" },
    discoAsReported: { value: "Eko", provenance: "confirmed" },
    description: { value: DESCRIPTION, provenance: "confirmed" },
  };
  return { callSid, confirmedVersion: 4, confirmedAt: "2026-12-02T09:40:00.000Z", fields, confirmedLines: expectedConfirmedLines(4, fields) };
}

const AWAIT = { expectedRevision: 0, toStatus: "Awaiting", reason: "caller_input_needed" };

function post(t: TestApp, body: unknown, headers: Record<string, string> = {}, url = "/api/cases/VC-3001/status") {
  return t.app.server.fastify.inject({
    method: "POST",
    url,
    headers: { authorization: `Bearer ${REVIEW}`, "content-type": "application/json", ...headers },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function get(t: TestApp, token: string) {
  return t.app.server.fastify.inject({ method: "GET", url: CASES_API_PATH, headers: { authorization: `Bearer ${token}` } });
}

/** A real TCP request. Writes only the first `send` bytes of a body announced as `contentLength`, then waits for the response. */
function rawPost(
  port: number,
  headers: Record<string, string>,
  contentLength: number,
  send: number,
  path = "/api/cases/VC-3001/status",
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "POST", path, headers: { ...headers, "content-length": String(contentLength) } });
    req.on("response", (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => {
        resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
        req.destroy();
      });
    });
    req.on("error", (error: NodeJS.ErrnoException) => {
      // The server may close the socket after answering; a reset after the response is fine.
      if (error.code !== "ECONNRESET" && error.code !== "EPIPE") reject(error);
    });
    req.write(Buffer.alloc(send, 0x7b)); // "{{{{..." never valid JSON
  });
}

/** Required on every dashboard API response: never cached, never sniffed, no CORS. */
function expectSecurityHeaders(headers: Record<string, unknown>, label: string): void {
  expect(headers["cache-control"], label).toBe("no-store");
  expect(headers["x-content-type-options"], label).toBe("nosniff");
  expect(
    Object.keys(headers).filter((name) => name.toLowerCase().startsWith("access-control-")),
    label,
  ).toEqual([]);
  expect(headers["content-type"], label).toMatch(/^application\/json/);
}

let fetchSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
});
afterEach(() => {
  fetchSpy.mockRestore();
});

describe("status change route is absent without CASE_REVIEW_TOKEN", () => {
  let t: TestApp;
  afterEach(async () => t.close());

  it("POST answers 404 with any token, and GET reports not_configured", async () => {
    t = await startTestApp({ dashboardToken: DASHBOARD, reviewToken: null });
    await t.repo.createConfirmedCase(fixture(newCallSid()));
    for (const token of [DASHBOARD, REVIEW]) {
      const response = await post(t, AWAIT, { authorization: `Bearer ${token}` });
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain(DESCRIPTION);
    }
    const listed = await get(t, DASHBOARD);
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({ statementVersion: PHONE_STATEMENT_VERSION, statusChanges: "not_configured", review: { "VC-3001": { revision: 0, reviewedStatementVersion: null } } });
    expect((await t.repo.dashboardSnapshot()).review.get("VC-3001")).toMatchObject({ revision: 0, status: "Active" });
  });

  it("refuses to start with a review token but no dashboard token", async () => {
    await expect(startTestApp({ dashboardToken: null, reviewToken: REVIEW })).rejects.toThrow(/DASHBOARD_TOKEN/);
    t = { close: async () => undefined } as TestApp;
  });
});

describe("status change route with both tokens", () => {
  let t: TestApp;
  /** preParsing calls seen for the status route: proves whether the body reader ran. */
  let parsed: number;

  beforeEach(async () => {
    parsed = 0;
    t = await startTestApp({
      dashboardToken: DASHBOARD,
      reviewToken: REVIEW,
      now: () => CLOCK,
      beforeStart: (app) => {
        app.server.fastify.addHook("preParsing", async (request, _reply, payload) => {
          if (request.url.includes("/status")) parsed += 1;
          return payload;
        });
      },
    });
    await t.repo.createConfirmedCase(fixture(newCallSid()));
  });
  afterEach(async () => t.close());

  it("records an allowed change with the server clock and reports enabled on GET", async () => {
    const response = await post(t, AWAIT);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    expect(Object.keys(response.json())).toEqual(["caseId", "revision", "status", "recordedAt"]);
    expect(response.json()).toEqual({ caseId: "VC-3001", revision: 1, status: "Awaiting", recordedAt: CLOCK.toISOString() });
    expect(parsed).toBe(1); // control: the probe does see parsed requests
    const listed = (await get(t, DASHBOARD)).json();
    expect(listed.statusChanges).toBe("enabled");
    expect(listed.review["VC-3001"]).toEqual({ revision: 1, reviewedStatementVersion: null });
    expect(listed.cases[0].status).toBe("Awaiting");
  });

  it("unauthenticated requests get 401 before the body is read, whatever the body", async () => {
    const bodies: Array<{ payload: string; headers: Record<string, string> }> = [
      { payload: JSON.stringify(AWAIT), headers: {} },
      { payload: "{not json", headers: {} },
      { payload: "x".repeat(STATUS_CHANGE_BODY_LIMIT * 2048), headers: {} },
      { payload: "plain words", headers: { "content-type": "text/plain" } },
      { payload: "a=b", headers: { "content-type": "application/x-www-form-urlencoded" } },
      { payload: JSON.stringify(AWAIT), headers: { "content-type": "" } },
    ];
    const auths: Array<Record<string, string>> = [
      { authorization: "" },
      { authorization: `Bearer ${DASHBOARD}` }, // the read-only token cannot write
      { authorization: `Bearer ${REVIEW}x` },
      { authorization: `Basic ${REVIEW}` },
      { authorization: REVIEW },
      { authorization: `Bearer  ${REVIEW}` },
    ];
    for (const auth of auths) {
      for (const body of bodies) {
        const response = await post(t, body.payload, { ...body.headers, ...auth });
        expect(response.statusCode, `${auth.authorization?.slice(0, 7)} / ${body.payload.slice(0, 10)}`).toBe(401);
        expect(response.headers["www-authenticate"]).toBe('Bearer realm="voxcase-case-review"');
        expect(response.json()).toEqual({ error: "Unauthorized" });
      }
    }
    expect(parsed).toBe(0);
    expect((await t.repo.dashboardSnapshot()).review.get("VC-3001")).toMatchObject({ revision: 0 });
  });

  it("over real TCP, an unauthenticated 2 MB body is refused with 401 and an authenticated one with 413", async () => {
    const twoMb = 2 * 1024 * 1024;
    const unauth = await rawPost(t.port, { authorization: `Bearer ${DASHBOARD}`, "content-type": "application/json" }, twoMb, 64 * 1024);
    expect(unauth.status).toBe(401);
    expect(JSON.parse(unauth.body)).toEqual({ error: "Unauthorized" });
    expect(parsed).toBe(0);
    const auth = await rawPost(t.port, { authorization: `Bearer ${REVIEW}`, "content-type": "application/json" }, twoMb, 64 * 1024);
    expect(auth.status).toBe(413);
    expect(auth.body).not.toContain("{{{{");
  });

  it("a query string is refused with 400 before authentication, and tokens are not read from it", async () => {
    for (const url of ["/api/cases/VC-3001/status?token=" + REVIEW, "/api/cases/VC-3001/status?a"]) {
      const response = await post(t, AWAIT, {}, url);
      expect(response.statusCode).toBe(400);
      expect(response.body).not.toContain(REVIEW);
      const unauth = await post(t, AWAIT, { authorization: "" }, url);
      expect(unauth.statusCode).toBe(400);
    }
    // inject() drops a bare "?", so that case goes over a real connection.
    const bare = await rawPost(t.port, { authorization: `Bearer ${REVIEW}`, "content-type": "application/json" }, 2, 2, "/api/cases/VC-3001/status?");
    expect(bare.status).toBe(400);
    expect(parsed).toBe(0);
    expect(t.logs.text()).not.toContain(REVIEW);
    expect((await t.repo.dashboardSnapshot()).review.get("VC-3001")).toMatchObject({ revision: 0 });
  });

  it("authenticated: non-JSON 415 (unparsed), then 413, malformed JSON 400, wrong shape 400, all generic", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/json; charset=latin1", "application/jsonx"]) {
      const response = await post(t, JSON.stringify(AWAIT), { "content-type": type });
      expect(response.statusCode, type).toBe(415);
      expect(response.json()).toEqual({ error: "Unsupported media type" });
    }
    expect(parsed).toBe(0);

    const big = await post(t, JSON.stringify({ ...AWAIT, pad: "x".repeat(STATUS_CHANGE_BODY_LIMIT) }));
    expect(big.statusCode).toBe(413);

    for (const payload of ["{not json", '{"expectedRevision":0,', "", "null"]) {
      const response = await post(t, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.body).not.toContain("not json");
      expect(response.body).not.toMatch(/Unexpected|position|SyntaxError|token/i);
    }
    for (const body of [{ ...AWAIT, note: "free text" }, { ...AWAIT, expectedRevision: "0" }, [], { ...AWAIT, toStatus: "Closed" }]) {
      const response = await post(t, body);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "Bad request" });
    }
    const charset = await post(t, AWAIT, { "content-type": "application/json; charset=utf-8" });
    expect(charset.statusCode).toBe(200);
  });

  it("maps refusals to their codes: 404, 409 revision_conflict, 422 transition, 409 version, 422 reference", async () => {
    expect((await post(t, AWAIT, {}, "/api/cases/VC-9999/status")).statusCode).toBe(404);
    expect((await post(t, AWAIT, {}, "/api/cases/not-a-case/status")).json()).toEqual({ error: "not_found" });
    const conflict = await post(t, { ...AWAIT, expectedRevision: 3 });
    expect([conflict.statusCode, conflict.json()]).toEqual([409, { error: "revision_conflict" }]);
    const notAllowed = await post(t, { expectedRevision: 0, toStatus: "Documented", reason: "caller_reported_sending", callerReference: "VC-3001" });
    expect([notAllowed.statusCode, notAllowed.json()]).toEqual([422, { error: "transition_not_permitted" }]);
    const version = await post(t, { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: PHONE_STATEMENT_VERSION + 1 });
    expect([version.statusCode, version.json()]).toEqual([409, { error: "statement_version_mismatch" }]);
    expect((await post(t, AWAIT)).statusCode).toBe(200);
    const reference = await post(t, { expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3002" });
    expect([reference.statusCode, reference.json()]).toEqual([422, { error: "caller_reference_mismatch" }]);
    const ok = await post(t, { expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: " vc 3001 " });
    expect(ok.json()).toMatchObject({ revision: 2, status: "Active" });
  });

  it("every response, including parser and body-limit errors from the real error handler, is no-store, nosniff and without CORS", async () => {
    const origin = { origin: "https://elsewhere.example" };
    const marker = "Hx7-header-marker";
    const failuresLogged = () => t.logs.text().split("\n").filter((line) => line.includes('"msg":"Request failed"')).length;
    const cases: Array<{ label: string; status: number; body: unknown; send: () => ReturnType<typeof post> }> = [
      { label: "401 unauthenticated", status: 401, body: { error: "Unauthorized" }, send: () => post(t, AWAIT, { ...origin, authorization: "" }) },
      { label: "401 dashboard token", status: 401, body: { error: "Unauthorized" }, send: () => post(t, `{"${marker}"`, { ...origin, authorization: `Bearer ${DASHBOARD}` }) },
      { label: "415 content type", status: 415, body: { error: "Unsupported media type" }, send: () => post(t, marker, { ...origin, "content-type": "text/plain" }) },
      { label: "400 query string", status: 400, body: { error: "Bad request" }, send: () => post(t, AWAIT, origin, `/api/cases/VC-3001/status?${marker}`) },
      { label: "400 invalid shape", status: 400, body: { error: "Bad request" }, send: () => post(t, { ...AWAIT, note: marker }, origin) },
      { label: "404 unknown case", status: 404, body: { error: "not_found" }, send: () => post(t, AWAIT, origin, "/api/cases/VC-9999/status") },
      { label: "409 revision", status: 409, body: { error: "revision_conflict" }, send: () => post(t, { ...AWAIT, expectedRevision: 7 }, origin) },
      {
        label: "409 version",
        status: 409,
        body: { error: "statement_version_mismatch" },
        send: () => post(t, { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: PHONE_STATEMENT_VERSION + 1 }, origin),
      },
      {
        label: "422 transition",
        status: 422,
        body: { error: "transition_not_permitted" },
        send: () => post(t, { expectedRevision: 0, toStatus: "Documented", reason: "caller_reported_sending", callerReference: "VC-3001" }, origin),
      },
    ];
    for (const c of cases) {
      const response = await c.send();
      expect(response.statusCode, c.label).toBe(c.status);
      expect(response.json(), c.label).toEqual(c.body);
      expectSecurityHeaders(response.headers, c.label);
    }

    // Parser and body-limit errors never reach the route handler: they are
    // answered by the server's error handler (which logs "Request failed").
    const parserErrors: Array<{ label: string; status: number; send: () => ReturnType<typeof post> }> = [
      { label: "413 oversized (inject)", status: 413, send: () => post(t, JSON.stringify({ ...AWAIT, pad: marker.repeat(200) }), origin) },
      { label: "400 malformed JSON", status: 400, send: () => post(t, `{"${marker}":`, origin) },
      { label: "400 empty JSON body", status: 400, send: () => post(t, "", origin) },
    ];
    for (const c of parserErrors) {
      const before = failuresLogged();
      const response = await c.send();
      expect(response.statusCode, c.label).toBe(c.status);
      expect(response.json(), c.label).toEqual({ error: "Bad request" });
      expect(response.body, c.label).not.toMatch(/Unexpected|position|SyntaxError|JSON|FST_|limit|token/i);
      expectSecurityHeaders(response.headers, c.label);
      expect(failuresLogged(), c.label).toBe(before + 1);
    }

    // Over real TCP: 401 and 413 for a 2 MB body announced in Content-Length.
    const twoMb = 2 * 1024 * 1024;
    const unauth = await rawPost(t.port, { ...origin, authorization: `Bearer ${DASHBOARD}`, "content-type": "application/json" }, twoMb, 64 * 1024);
    expect(unauth.status).toBe(401);
    expectSecurityHeaders(unauth.headers, "401 over TCP");
    const tooLarge = await rawPost(t.port, { ...origin, authorization: `Bearer ${REVIEW}`, "content-type": "application/json" }, twoMb, 64 * 1024);
    expect(tooLarge.status).toBe(413);
    expect(JSON.parse(tooLarge.body)).toEqual({ error: "Bad request" });
    expectSecurityHeaders(tooLarge.headers, "413 over TCP");

    // 422 for a caller reference that does not match, after a real change.
    expect((await post(t, AWAIT, origin)).statusCode).toBe(200);
    const reference = await post(t, { expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3002" }, origin);
    expect([reference.statusCode, reference.json()]).toEqual([422, { error: "caller_reference_mismatch" }]);
    expectSecurityHeaders(reference.headers, "422 reference");

    // 500 from an unexpected storage failure.
    vi.spyOn(t.repo, "recordStatusChange").mockRejectedValueOnce(new Error(`boom ${marker}`));
    const failed = await post(t, { expectedRevision: 1, toStatus: "Ready", reason: "returned_for_review" }, origin);
    expect([failed.statusCode, failed.json()]).toEqual([500, { error: "Internal server error" }]);
    expectSecurityHeaders(failed.headers, "500");

    const logs = t.logs.text();
    for (const secret of [REVIEW, DASHBOARD, marker, "VC-3002"]) expect(logs, secret).not.toContain(secret);
  });

  it("GET review metadata: reviewedStatementVersion is non-null if and only if the case is Ready", async () => {
    const steps = [
      { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: PHONE_STATEMENT_VERSION },
      { expectedRevision: 1, toStatus: "Documented", reason: "caller_reported_sending", callerReference: "VC-3001" },
      { expectedRevision: 2, toStatus: "Active", reason: "reopened" },
      { expectedRevision: 3, toStatus: "Awaiting", reason: "caller_input_needed" },
      { expectedRevision: 4, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3001" },
      { expectedRevision: 5, toStatus: "Ready", reason: "draft_reviewed", statementVersion: PHONE_STATEMENT_VERSION },
      { expectedRevision: 6, toStatus: "Awaiting", reason: "caller_input_needed" },
    ];
    const check = async (revision: number) => {
      const listed = (await get(t, DASHBOARD)).json();
      const status = listed.cases[0].status as string;
      const entry = listed.review["VC-3001"];
      expect(entry.revision).toBe(revision);
      expect(entry.reviewedStatementVersion === null, `${status} ${JSON.stringify(entry)}`).toBe(status !== "Ready");
      if (status === "Ready") expect(entry.reviewedStatementVersion).toBe(PHONE_STATEMENT_VERSION);
      return status;
    };
    const seen = [await check(0)];
    for (const [index, step] of steps.entries()) {
      expect((await post(t, step)).statusCode, step.reason).toBe(200);
      seen.push(await check(index + 1));
    }
    expect(seen).toEqual(["Active", "Ready", "Documented", "Active", "Awaiting", "Active", "Ready", "Awaiting"]);
  });

  it("GET refuses the review token: it does not grant read access", async () => {
    const response = await get(t, REVIEW);
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain("VC-3001");
    expect((await get(t, DASHBOARD)).statusCode).toBe(200);
  });

  it("an unexpected storage failure answers a generic 500 and logs no detail", async () => {
    vi.spyOn(t.repo, "recordStatusChange").mockRejectedValueOnce(new Error(`boom ${DESCRIPTION} VC-3001 ${REVIEW}`));
    const response = await post(t, AWAIT);
    expect([response.statusCode, response.json()]).toEqual([500, { error: "Internal server error" }]);
    expect(t.logs.text()).not.toContain("boom");
    expect(t.logs.text()).not.toContain(REVIEW);
  });

  it("never echoes or logs tokens, the typed caller reference, request bodies or Call SIDs", async () => {
    const callSid = newCallSid();
    await t.repo.createConfirmedCase(fixture(callSid)); // VC-3002
    const typedReference = "vc\u2013 3002"; // matches VC-3002 after normalisation
    const marker = "Zq9-body-marker";
    const responses = [
      await post(t, { ...AWAIT, note: marker }, {}, "/api/cases/VC-3002/status"),
      await post(t, `{"${marker}"`, {}, "/api/cases/VC-3002/status"),
      await post(t, AWAIT, { authorization: `Bearer ${DASHBOARD}` }, "/api/cases/VC-3002/status"),
      await post(t, marker, { "content-type": "text/plain" }, "/api/cases/VC-3002/status"),
      await post(t, AWAIT, {}, "/api/cases/VC-3002/status"),
      await post(t, { expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3001" }, {}, "/api/cases/VC-3002/status"),
      await post(t, { expectedRevision: 1, toStatus: "Active", reason: "caller_got_in_touch", callerReference: typedReference }, {}, "/api/cases/VC-3002/status"),
      await post(t, AWAIT, {}, `/api/cases/${callSid}/status`),
      await get(t, DASHBOARD),
    ];
    expect(responses.map((r) => r.statusCode)).toEqual([400, 400, 401, 415, 200, 422, 200, 404, 200]);
    const logs = t.logs.text();
    const everything = logs + responses.map((r) => r.body + JSON.stringify(r.headers)).join("");
    for (const secret of [REVIEW, DASHBOARD, typedReference, marker, callSid, "caller_got_in_touch\",\"callerReference", DESCRIPTION.slice(0, 20)]) {
      expect(logs, secret).not.toContain(secret);
    }
    for (const secret of [REVIEW, DASHBOARD, typedReference, marker, callSid]) expect(everything, secret).not.toContain(secret);
    expect(logs).not.toMatch(/authorization/i);
    expect(logs).toContain('"case_id":"VC-3002"');
    expect(logs).toContain('"case_id":"invalid"'); // the Call SID path is not logged
    expect(logs).toContain('"url":"/api/cases/[redacted]/status"');
    expect(logs).toContain('"url":"/api/cases/VC-3002/status"');
  });
});

describe("a server older than the stored statement version", () => {
  let t: TestApp;
  afterEach(async () => t.close());

  it("GET reports server_outdated and every POST is refused with 409 server_outdated", async () => {
    const repo = new InMemoryRepository();
    await repo.createConfirmedCase(fixture(newCallSid()));
    await repo.createConfirmedCase(fixture(newCallSid()));
    await repo.recordStatusChange({
      caseId: "VC-3001",
      request: { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 2, callerReference: null },
      supportedStatementVersion: 2,
      recordedAt: CLOCK.toISOString(),
    });
    t = await startTestApp({ dashboardToken: DASHBOARD, reviewToken: REVIEW, repo, supportedStatementVersion: 1 });
    const listed = (await get(t, DASHBOARD)).json();
    expect(listed).toMatchObject({ statementVersion: 1, statusChanges: "server_outdated" });
    expect(listed.review["VC-3001"]).toEqual({ revision: 1, reviewedStatementVersion: 2 });
    for (const [url, body] of [
      ["/api/cases/VC-3002/status", AWAIT],
      ["/api/cases/VC-3001/status", { expectedRevision: 1, toStatus: "Documented", reason: "caller_reported_sending", callerReference: "VC-3001" }],
      ["/api/cases/VC-9999/status", AWAIT],
    ] as const) {
      const response = await post(t, body, {}, url);
      expect([response.statusCode, response.json()]).toEqual([409, { error: "server_outdated" }]);
    }
    // Authentication still comes first.
    expect((await post(t, AWAIT, { authorization: `Bearer ${DASHBOARD}` })).statusCode).toBe(401);
  });
});
