/**
 * Phone case review: the transition rules, reference matching and body
 * validation (pure), and both repositories (in-memory and SQLite) through the
 * same contract: every allowed and disallowed transition, the order of
 * checks, revision conflicts, the statement-version freeze, rollback, and
 * that a caller reference is never stored.
 */
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryRepository } from "../src/storage/memory.js";
import type { CaseRepository, CaseReviewRepository } from "../src/storage/types.js";
import {
  callerReferenceMatches,
  normaliseCaseReference,
  parseStatusChangeBody,
  PHONE_STATEMENT_VERSION,
  PHONE_STATUSES,
  REASON_EXTRA_FIELD,
  REASONS,
  TRANSITIONS,
  type PhoneStatus,
  type Reason,
  type StatusChangeRequest,
} from "../src/review/transitions.js";
import { toPhoneCaseProjection } from "../src/intake/caseRecord.js";
import { openTempStore, removeTempDirs, sid, validCase, ALL_FIELDS } from "./sqliteHelpers.js";

afterEach(() => removeTempDirs());

const AT = "2026-12-03T10:00:00.000Z";

describe("transition rules", () => {
  it("are exactly the seven approved changes, with reopened only from Documented", () => {
    expect(TRANSITIONS.map((t) => `${t.from}>${t.to}:${t.reason}`)).toEqual([
      "Active>Ready:draft_reviewed",
      "Active>Awaiting:caller_input_needed",
      "Ready>Awaiting:caller_input_needed",
      "Awaiting>Active:caller_got_in_touch",
      "Ready>Active:returned_for_review",
      "Ready>Documented:caller_reported_sending",
      "Documented>Active:reopened",
    ]);
    expect(REASONS).not.toContain("caller_did_not_send");
    expect(REASON_EXTRA_FIELD).toEqual({
      draft_reviewed: "statementVersion",
      caller_input_needed: null,
      caller_got_in_touch: "callerReference",
      returned_for_review: null,
      caller_reported_sending: "callerReference",
      reopened: null,
    });
  });
});

describe("caller reference normalisation", () => {
  it("accepts the case reference however it is spaced, dashed or cased", () => {
    for (const typed of ["VC-3001", "vc-3001", " VC 3001 ", "vc3001", "VC\u20133001", "VC\u20143001", "VC\u22123001", "VC\u20103001", "V C - 3 0 0 1", "\tVC-3001\n"]) {
      expect(callerReferenceMatches(typed, "VC-3001"), JSON.stringify(typed)).toBe(true);
    }
    expect(normaliseCaseReference(" vc\u2013 3001 ")).toBe("VC3001");
  });

  it("refuses anything else, with no numeric conversion", () => {
    for (const typed of ["3001", "VC-3002", "VC-30010", "VC-03001", "VC-300", "", "   ", "-", "VC_3001", "VC.3001", "VC-3001x", "VC-３００１"]) {
      expect(callerReferenceMatches(typed, "VC-3001"), JSON.stringify(typed)).toBe(false);
    }
  });
});

describe("request body validation", () => {
  const ok = { expectedRevision: 0, toStatus: "Awaiting", reason: "caller_input_needed" };
  it("accepts each reason with exactly its own extra field", () => {
    expect(parseStatusChangeBody(ok)).toEqual({ ...ok, statementVersion: null, callerReference: null });
    expect(parseStatusChangeBody({ expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 1 })).toMatchObject({ statementVersion: 1 });
    expect(parseStatusChangeBody({ expectedRevision: 2, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "VC-3001" })).toMatchObject({
      callerReference: "VC-3001",
    });
    expect(parseStatusChangeBody({ expectedRevision: 2, toStatus: "Documented", reason: "caller_reported_sending", callerReference: "x".repeat(32) })).not.toBeNull();
  });

  it("refuses unknown keys, wrong types, missing or forbidden extra fields", () => {
    const bad: unknown[] = [
      null,
      [],
      "text",
      {},
      { ...ok, note: "free text" },
      { ...ok, callerReferenceMatched: true },
      { ...ok, expectedRevision: -1 },
      { ...ok, expectedRevision: 1.5 },
      { ...ok, expectedRevision: "0" },
      { ...ok, toStatus: "Closed" },
      { ...ok, reason: "caller_did_not_send" },
      { ...ok, statementVersion: 1 },
      { ...ok, callerReference: "VC-3001" },
      { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed" },
      { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 0 },
      { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: "1" },
      { expectedRevision: 0, toStatus: "Ready", reason: "draft_reviewed", statementVersion: 1, callerReference: "VC-3001" },
      { expectedRevision: 0, toStatus: "Active", reason: "caller_got_in_touch" },
      { expectedRevision: 0, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "" },
      { expectedRevision: 0, toStatus: "Active", reason: "caller_got_in_touch", callerReference: "x".repeat(33) },
      { expectedRevision: 0, toStatus: "Active", reason: "caller_got_in_touch", callerReference: 3001 },
      { expectedRevision: 0, toStatus: "Documented", reason: "caller_reported_sending" },
      { expectedRevision: 0, toStatus: "Active", reason: "reopened", callerReference: "VC-3001" },
    ];
    for (const body of bad) expect(parseStatusChangeBody(body), JSON.stringify(body)).toBeNull();
  });
});

type Repo = CaseRepository & CaseReviewRepository;

const EXTRA: Record<Reason, Partial<StatusChangeRequest>> = {
  draft_reviewed: { statementVersion: PHONE_STATEMENT_VERSION },
  caller_input_needed: {},
  caller_got_in_touch: { callerReference: "VC-3001" },
  returned_for_review: {},
  caller_reported_sending: { callerReference: "VC-3001" },
  reopened: {},
};

function request(expectedRevision: number, toStatus: PhoneStatus, reason: Reason, extra: Partial<StatusChangeRequest> = EXTRA[reason]): StatusChangeRequest {
  return { expectedRevision, toStatus, reason, statementVersion: null, callerReference: null, ...extra };
}

/** Path from Active to each status, as (to, reason) steps. */
const PATH_TO: Record<PhoneStatus, Array<[PhoneStatus, Reason]>> = {
  Active: [],
  Awaiting: [["Awaiting", "caller_input_needed"]],
  Ready: [["Ready", "draft_reviewed"]],
  Documented: [
    ["Ready", "draft_reviewed"],
    ["Documented", "caller_reported_sending"],
  ],
};

function runReviewContract(name: string, open: () => Promise<{ repo: Repo; close: () => void; fileBytes?: () => Buffer }>) {
  describe(`${name}: status changes`, () => {
    let repo: Repo;
    let close: () => void;
    let fileBytes: (() => Buffer) | undefined;

    async function change(caseId: string, req: StatusChangeRequest, supported = PHONE_STATEMENT_VERSION) {
      return repo.recordStatusChange({ caseId, request: req, supportedStatementVersion: supported, recordedAt: AT });
    }

    async function freshCase(): Promise<string> {
      return (await repo.createConfirmedCase(validCase(sid(), ALL_FIELDS))).case.id;
    }

    async function moveTo(caseId: string, status: PhoneStatus): Promise<number> {
      let revision = 0;
      for (const [to, reason] of PATH_TO[status]) {
        const extra = reason === "caller_reported_sending" ? { callerReference: caseId } : EXTRA[reason];
        const result = await change(caseId, request(revision, to, reason, extra));
        expect(result.ok).toBe(true);
        revision += 1;
      }
      return revision;
    }

    async function state(caseId: string) {
      return (await repo.dashboardSnapshot()).review.get(caseId);
    }

    afterEach(() => close());

    async function setup() {
      ({ repo, close, fileBytes } = await open());
    }

    it("every one of the seven transitions is accepted from its own status, recording revision, status and timestamp", async () => {
      await setup();
      for (const rule of TRANSITIONS) {
        const id = await freshCase();
        const revision = await moveTo(id, rule.from);
        const extra = REASON_EXTRA_FIELD[rule.reason] === "callerReference" ? { callerReference: id } : EXTRA[rule.reason];
        const result = await change(id, request(revision, rule.to, rule.reason, extra));
        expect(result, `${rule.from}>${rule.to}`).toEqual({ ok: true, caseId: id, revision: revision + 1, status: rule.to, recordedAt: AT });
        const s = await state(id);
        expect(s).toMatchObject({ revision: revision + 1, status: rule.to, reviewedStatementVersion: rule.to === "Ready" ? PHONE_STATEMENT_VERSION : null });
      }
    });

    it("every other (from, to, reason) combination is refused as transition_not_permitted and writes nothing", async () => {
      await setup();
      let refused = 0;
      for (const from of PHONE_STATUSES) {
        const id = await freshCase();
        const revision = await moveTo(id, from);
        for (const to of PHONE_STATUSES) {
          for (const reason of REASONS) {
            if (TRANSITIONS.some((t) => t.from === from && t.to === to && t.reason === reason)) continue;
            const extra = REASON_EXTRA_FIELD[reason] === "callerReference" ? { callerReference: id } : EXTRA[reason];
            expect(await change(id, request(revision, to, reason, extra)), `${from}>${to}:${reason}`).toEqual({ ok: false, error: "transition_not_permitted" });
            refused += 1;
          }
        }
        expect(await state(id)).toMatchObject({ revision, status: from });
      }
      expect(refused).toBe(4 * 4 * 6 - 7);
    });

    it("refuses a stale or future expected revision with revision_conflict and writes nothing", async () => {
      await setup();
      const id = await freshCase();
      await moveTo(id, "Awaiting");
      expect(await change(id, request(0, "Active", "caller_got_in_touch", { callerReference: id }))).toEqual({ ok: false, error: "revision_conflict" });
      expect(await change(id, request(2, "Active", "caller_got_in_touch", { callerReference: id }))).toEqual({ ok: false, error: "revision_conflict" });
      expect(await state(id)).toMatchObject({ revision: 1, status: "Awaiting" });
    });

    it("refuses an unknown or malformed case reference with not_found", async () => {
      await setup();
      await freshCase();
      for (const caseId of ["VC-9999", "vc-3001", "3001", "VC-3001 ", ""]) {
        expect(await change(caseId, request(0, "Awaiting", "caller_input_needed")), caseId).toEqual({ ok: false, error: "not_found" });
      }
    });

    it("draft_reviewed must carry exactly the supported statement version", async () => {
      await setup();
      const id = await freshCase();
      for (const v of [PHONE_STATEMENT_VERSION + 1, PHONE_STATEMENT_VERSION + 5]) {
        expect(await change(id, request(0, "Ready", "draft_reviewed", { statementVersion: v }))).toEqual({ ok: false, error: "statement_version_mismatch" });
      }
      // A server supporting version 3 refuses a review against version 2.
      expect(await change(id, request(0, "Ready", "draft_reviewed", { statementVersion: 2 }), 3)).toEqual({ ok: false, error: "statement_version_mismatch" });
      expect(await state(id)).toMatchObject({ revision: 0, status: "Active" });
    });

    it("caller_got_in_touch and caller_reported_sending need a reference matching this case; a mismatch writes nothing", async () => {
      await setup();
      const a = await freshCase();
      const b = await freshCase();
      await moveTo(a, "Awaiting");
      await moveTo(b, "Ready");
      for (const wrong of ["3001", b, "VC-30010", "VC 3"]) {
        expect(await change(a, request(1, "Active", "caller_got_in_touch", { callerReference: wrong }))).toEqual({ ok: false, error: "caller_reference_mismatch" });
        expect(await change(b, request(1, "Documented", "caller_reported_sending", { callerReference: wrong === b ? a : wrong }))).toEqual({
          ok: false,
          error: "caller_reference_mismatch",
        });
      }
      expect(await state(a)).toMatchObject({ revision: 1, status: "Awaiting" });
      expect(await state(b)).toMatchObject({ revision: 1, status: "Ready" });
      expect(await change(a, request(1, "Active", "caller_got_in_touch", { callerReference: ` ${a.toLowerCase().replace("-", "\u2013")} ` }))).toMatchObject({ ok: true });
      expect(await change(b, request(1, "Documented", "caller_reported_sending", { callerReference: b.replace("-", " ") }))).toMatchObject({ ok: true });
    });

    it("checks in order: server_outdated, not_found, revision_conflict, transition_not_permitted, then the reason's field", async () => {
      await setup();
      const id = await freshCase();
      // revision before transition; transition before version and reference
      expect(await change(id, request(5, "Documented", "caller_reported_sending", { callerReference: "nope" }))).toEqual({ ok: false, error: "revision_conflict" });
      expect(await change(id, request(0, "Documented", "caller_reported_sending", { callerReference: "nope" }))).toEqual({
        ok: false,
        error: "transition_not_permitted",
      });
      expect(await change(id, request(0, "Awaiting", "draft_reviewed", { statementVersion: 99 }))).toEqual({ ok: false, error: "transition_not_permitted" });
      // not_found before revision
      expect(await change("VC-9999", request(5, "Documented", "caller_reported_sending", { callerReference: "nope" }))).toEqual({ ok: false, error: "not_found" });
      // server_outdated before everything: record a version 2 review, then act as a version-1 server.
      await change(id, request(0, "Ready", "draft_reviewed", { statementVersion: 2 }), 2);
      expect(await change("VC-9999", request(5, "Documented", "caller_reported_sending", { callerReference: "nope" }), 1)).toEqual({
        ok: false,
        error: "server_outdated",
      });
    });

    it("a server older than the stored statement version freezes every write and never downgrades a review", async () => {
      await setup();
      const a = await freshCase();
      const b = await freshCase();
      await change(a, request(0, "Ready", "draft_reviewed", { statementVersion: 2 }), 2);
      const before = await repo.dashboardSnapshot();
      expect(before.maxStatementVersion).toBe(2);
      // Version-1 server: every change refused, including a valid one and Ready -> Documented.
      expect(await change(b, request(0, "Awaiting", "caller_input_needed"), 1)).toEqual({ ok: false, error: "server_outdated" });
      expect(await change(b, request(0, "Ready", "draft_reviewed", { statementVersion: 1 }), 1)).toEqual({ ok: false, error: "server_outdated" });
      expect(await change(a, request(1, "Documented", "caller_reported_sending", { callerReference: a }), 1)).toEqual({ ok: false, error: "server_outdated" });
      expect(await change(a, request(1, "Ready", "draft_reviewed", { statementVersion: 1 }), 1)).toEqual({ ok: false, error: "server_outdated" });
      // Reads still work and nothing changed.
      expect(await repo.dashboardSnapshot()).toEqual(before);
      // A compatible (version 2) server can write again.
      expect(await change(b, request(0, "Awaiting", "caller_input_needed"), 2)).toMatchObject({ ok: true });
    });

    it("Ready -> Documented is allowed for an outdated review when the server is not frozen, and the history names the earlier version", async () => {
      await setup();
      const id = await freshCase();
      await change(id, request(0, "Ready", "draft_reviewed", { statementVersion: 1 }), 1);
      // The server now supports version 2: the review is outdated (1 < 2) but the server is not frozen.
      const result = await change(id, request(1, "Documented", "caller_reported_sending", { callerReference: id }), 2);
      expect(result).toMatchObject({ ok: true, status: "Documented", revision: 2 });
      const snapshot = await repo.dashboardSnapshot();
      const stored = snapshot.cases.find((c) => c.id === id);
      const projection = toPhoneCaseProjection(stored!, snapshot.review.get(id));
      expect(projection.activity.map((a) => a.title)).toEqual([
        "Phone intake confirmed by caller",
        "Draft statement reviewed (statement version 1)",
        "Caller reports sending the draft (reviewed against statement version 1)",
      ]);
      expect(projection.status).toBe("Documented");
      expect(projection.updated).toBe("2026-12-03");
      // Never verified facts, received evidence or a determined route.
      expect(projection.verifiedFacts).toEqual([]);
      expect(projection.evidence.every((e) => e.status === "missing")).toBe(true);
      expect(projection.regulatoryRoute).toBe("Not yet determined.");
      expect(projection.jurisdiction).toBe("Not yet determined");
    });

    it("reopened returns a Documented case to officer review only", async () => {
      await setup();
      const id = await freshCase();
      const revision = await moveTo(id, "Documented");
      expect(await change(id, request(revision, "Active", "reopened"))).toMatchObject({ ok: true, status: "Active" });
      expect(await change(id, request(revision + 1, "Active", "reopened"))).toEqual({ ok: false, error: "transition_not_permitted" });
    });

    it("rejects input outside the contract before deciding anything", async () => {
      await setup();
      const id = await freshCase();
      const bad = [
        { caseId: id, request: request(0, "Awaiting", "caller_input_needed"), supportedStatementVersion: 1, recordedAt: "yesterday" },
        { caseId: id, request: request(0, "Awaiting", "caller_input_needed"), supportedStatementVersion: 0, recordedAt: AT },
        { caseId: id, request: { ...request(0, "Awaiting", "caller_input_needed"), statementVersion: 1 }, supportedStatementVersion: 1, recordedAt: AT },
        { caseId: id, request: { ...request(0, "Awaiting", "caller_input_needed"), toStatus: "Closed" }, supportedStatementVersion: 1, recordedAt: AT },
      ];
      for (const input of bad) await expect(repo.recordStatusChange(input as never)).rejects.toThrow();
      expect(await state(id)).toMatchObject({ revision: 0 });
    });

    it("never stores the caller reference that was typed", async () => {
      await setup();
      const id = await freshCase();
      await moveTo(id, "Awaiting");
      const typed = `zz ${id.toLowerCase().replace("-", "\u2013")} zz`.replace(/zz/g, "");
      expect(await change(id, request(1, "Active", "caller_got_in_touch", { callerReference: typed }))).toMatchObject({ ok: true });
      const snapshot = JSON.stringify([...(await repo.dashboardSnapshot()).review]);
      expect(snapshot).not.toContain(typed.trim());
      if (fileBytes) expect(fileBytes().includes(Buffer.from(typed.trim()))).toBe(false);
    });
  });
}

runReviewContract("InMemoryRepository", async () => {
  const repo = new InMemoryRepository();
  return { repo, close: () => undefined };
});

runReviewContract("SqliteRepository", async () => {
  const store = await openTempStore();
  const files = () => [store.location.databasePath, `${store.location.databasePath}-wal`].filter((f) => fs.existsSync(f));
  return {
    repo: store.repository,
    close: () => store.connection.close(),
    fileBytes: () => Buffer.concat(files().map((f) => fs.readFileSync(f))),
  };
});

describe("SqliteRepository transactions", () => {
  it("a failure inside the write transaction rolls back completely; the event sequence then continues without a gap", async () => {
    const store = await openTempStore();
    await store.repository.createConfirmedCase(validCase(sid()));
    const req = request(0, "Awaiting", "caller_input_needed");
    // A temporary trigger (this connection only; the stored schema is unchanged) makes the insert fail.
    store.connection.exec("CREATE TEMP TRIGGER fail_once BEFORE INSERT ON main.case_events BEGIN SELECT RAISE(ABORT, 'injected'); END;");
    await expect(store.repository.recordStatusChange({ caseId: "VC-3001", request: req, supportedStatementVersion: 1, recordedAt: AT })).rejects.toThrow(/injected/);
    expect(store.connection.isTransaction).toBe(false);
    expect(Object.values(store.connection.prepare("SELECT count(*) FROM case_events").get() ?? {})[0]).toBe(0);
    store.connection.exec("DROP TRIGGER temp.fail_once");
    expect(await store.repository.recordStatusChange({ caseId: "VC-3001", request: req, supportedStatementVersion: 1, recordedAt: AT })).toMatchObject({
      ok: true,
      revision: 1,
    });
    expect(store.connection.prepare("SELECT event_id, revision FROM case_events").all()).toEqual([{ event_id: 1, revision: 1 }]);
    store.connection.close();
  });

  it("event_id is assigned by the database across cases, restarts included", async () => {
    const store = await openTempStore();
    await store.repository.createConfirmedCase(validCase(sid()));
    await store.repository.createConfirmedCase(validCase(sid()));
    await store.repository.recordStatusChange({ caseId: "VC-3002", request: request(0, "Awaiting", "caller_input_needed"), supportedStatementVersion: 1, recordedAt: AT });
    await store.repository.recordStatusChange({ caseId: "VC-3001", request: request(0, "Awaiting", "caller_input_needed"), supportedStatementVersion: 1, recordedAt: AT });
    store.connection.close();
    const reopened = await openTempStore(store.location);
    await reopened.repository.recordStatusChange({
      caseId: "VC-3002",
      request: request(1, "Active", "caller_got_in_touch", { callerReference: "VC-3002" }),
      supportedStatementVersion: 1,
      recordedAt: AT,
    });
    expect(reopened.connection.prepare("SELECT event_id, case_number, revision FROM case_events ORDER BY event_id").all()).toEqual([
      { event_id: 1, case_number: 3002, revision: 1 },
      { event_id: 2, case_number: 3001, revision: 1 },
      { event_id: 3, case_number: 3002, revision: 2 },
    ]);
    reopened.connection.close();
  });
});
