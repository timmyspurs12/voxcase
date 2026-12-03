/**
 * The storage contract every repository must meet. storage.test.ts runs it
 * against InMemoryRepository and SqliteRepository, so both behave the same.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CallOutcome, CallOutcomeRepository, CaseRepository, NewConfirmedCase } from "../src/storage/types.js";
import { MAX_FIELD_LENGTH, FIELD_KEYS } from "../src/intake/fields.js";
import { StorageValidationError, expectedConfirmedLines } from "../src/storage/validation.js";
import { ALL_FIELDS, REQUIRED_ONLY, outcomeFor, sid, validCase } from "./sqliteHelpers.js";

export type Repository = CaseRepository & CallOutcomeRepository;

export interface ContractHarness {
  readonly repo: Repository;
  close(): Promise<void> | void;
}

function withField(base: NewConfirmedCase["fields"], key: string, field: unknown): NewConfirmedCase["fields"] {
  return { ...base, [key]: field } as NewConfirmedCase["fields"];
}

/** A case built from arbitrary (possibly invalid) parts; readback lines follow the fields when possible. */
function caseWith(overrides: Record<string, unknown>): NewConfirmedCase {
  return { ...validCase(sid()), ...overrides } as unknown as NewConfirmedCase;
}

export function runRepositoryContract(name: string, create: () => Promise<ContractHarness> | ContractHarness): void {
  describe(`${name}: storage contract`, () => {
    let h: ContractHarness;
    let repo: Repository;
    beforeEach(async () => {
      h = await create();
      repo = h.repo;
    });
    afterEach(async () => {
      await h.close();
    });

    it("numbers cases VC-3001, VC-3002, ... and reads them by reference and Call SID", async () => {
      const [s1, s2] = [sid(), sid()];
      const a = await repo.createConfirmedCase(validCase(s1));
      const b = await repo.createConfirmedCase(validCase(s2, ALL_FIELDS));
      expect([a.case.id, b.case.id]).toEqual(["VC-3001", "VC-3002"]);
      expect([a.created, b.created]).toEqual([true, true]);
      expect(a.case.verifiedFacts).toEqual([]);
      expect(await repo.getCase("VC-3001")).toEqual(a.case);
      expect(await repo.getCaseByCallSid(s2)).toEqual(b.case);
      expect((await repo.listCases()).map((c) => c.id)).toEqual(["VC-3001", "VC-3002"]);
    });

    it("returns nothing for unknown or malformed references and Call SIDs", async () => {
      await repo.createConfirmedCase(validCase(sid()));
      for (const id of ["VC-9999", "VC-3001 ", "vc-3001", "3001", "VC-03001", "", "VC-3001; DROP TABLE cases"]) {
        expect(await repo.getCase(id), id).toBeUndefined();
      }
      expect(await repo.listCases()).toHaveLength(1);
      expect(await repo.getCaseByCallSid("CA-missing")).toBeUndefined();
      expect(await repo.getCaseByCallSid("")).toBeUndefined();
      expect(await repo.getOutcome("CA-missing")).toBeUndefined();
    });

    it("stores and returns every field exactly, including optional fields and non-ASCII text", async () => {
      const input = validCase(sid(), ALL_FIELDS, 7);
      const { case: stored } = await repo.createConfirmedCase(input);
      const expected = {
        id: "VC-3001",
        callSid: input.callSid,
        confirmedVersion: 7,
        confirmedAt: input.confirmedAt,
        fields: ALL_FIELDS,
        confirmedLines: input.confirmedLines,
        verifiedFacts: [],
      };
      expect(stored).toEqual(expected);
      expect(await repo.getCase("VC-3001")).toEqual(expected);
      expect(await repo.getCaseByCallSid(input.callSid)).toEqual(expected);
      expect(await repo.listCases()).toEqual([expected]);
      const onlyRequired = await repo.createConfirmedCase(validCase(sid(), REQUIRED_ONLY));
      expect(Object.keys(onlyRequired.case.fields)).toEqual(["category", "state", "area", "description"]);
    });

    it("never creates two cases for one call, even for concurrent requests", async () => {
      const callSid = sid();
      const results = await Promise.all([1, 2, 3, 4, 5].map(() => repo.createConfirmedCase(validCase(callSid))));
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.case.id))).toEqual(new Set(["VC-3001"]));
      expect(await repo.listCases()).toHaveLength(1);
    });

    it("a duplicate returns the existing case before validating the new input, and uses no case number", async () => {
      const callSid = sid();
      const first = await repo.createConfirmedCase(validCase(callSid));
      const invalidRetry = { ...validCase(callSid), fields: { category: { value: "x", provenance: "reported" } } };
      const again = await repo.createConfirmedCase(invalidRetry as unknown as NewConfirmedCase);
      expect(again).toEqual({ case: first.case, created: false });
      const next = await repo.createConfirmedCase(validCase(sid()));
      expect(next.case.id).toBe("VC-3002");
    });

    it("refuses details that are not confirmed", async () => {
      for (const provenance of ["reported", "verified", undefined, "Confirmed"]) {
        const fields = withField(REQUIRED_ONLY, "category", { value: "No supply", provenance });
        await expect(repo.createConfirmedCase(caseWith({ fields }))).rejects.toThrow(/Only confirmed/);
      }
      expect(await repo.listCases()).toEqual([]);
    });

    it("refuses incomplete, unknown, malformed, sensitive and oversized input, without using a case number", async () => {
      const lines = (fields: NewConfirmedCase["fields"]): readonly string[] => expectedConfirmedLines(3, fields);
      const missingArea = { category: REQUIRED_ONLY.category, state: REQUIRED_ONLY.state, description: REQUIRED_ONLY.description };
      const bad: Array<[string, unknown]> = [
        ["not an object", null],
        ["an array", [validCase(sid())]],
        ["missing required field", caseWith({ fields: missingArea, confirmedLines: lines(missingArea) })],
        ["no fields", caseWith({ fields: {}, confirmedLines: [] })],
        ["unknown field", caseWith({ fields: withField(REQUIRED_ONLY, "phoneNumber", { value: "x", provenance: "confirmed" }) })],
        ["unknown top-level property", { ...validCase(sid()), transcript: "hello" }],
        ["missing property", (({ confirmedAt: _drop, ...rest }) => rest)(validCase(sid()))],
        ["extra property on a field", caseWith({ fields: withField(REQUIRED_ONLY, "area", { value: "Abeokuta", provenance: "confirmed", audio: "x" }) })],
        ["non-string value", caseWith({ fields: withField(REQUIRED_ONLY, "area", { value: 42, provenance: "confirmed" }) })],
        ["blank value", caseWith({ fields: withField(REQUIRED_ONLY, "area", { value: "   ", provenance: "confirmed" }) })],
        ["NIN", caseWith({ fields: withField(REQUIRED_ONLY, "description", { value: "my NIN is on the bill", provenance: "confirmed" }) })],
        ["long digits", caseWith({ fields: withField(REQUIRED_ONLY, "description", { value: "call 08031234567", provenance: "confirmed" }) })],
        ["bank details", caseWith({ fields: withField(REQUIRED_ONLY, "description", { value: "my bank account", provenance: "confirmed" }) })],
        ["empty Call SID", caseWith({ callSid: "" })],
        ["Call SID with spaces", caseWith({ callSid: "CA 1" })],
        ["overlong Call SID", caseWith({ callSid: `CA${"0".repeat(63)}` })],
        ["numeric Call SID", caseWith({ callSid: 12345 })],
        ["version 0", caseWith({ confirmedVersion: 0 })],
        ["fractional version", caseWith({ confirmedVersion: 1.5 })],
        ["string version", caseWith({ confirmedVersion: "3" })],
        ["non-canonical time", caseWith({ confirmedAt: "2026-12-02T09:30:00Z" })],
        ["offset time", caseWith({ confirmedAt: "2026-12-02T10:30:00.000+01:00" })],
        ["impossible date", caseWith({ confirmedAt: "2026-02-30T09:30:00.000Z" })],
        ["lines not an array", caseWith({ confirmedLines: "Type of problem: No supply" })],
        ["lines with a number", caseWith({ confirmedLines: [1, 2, 3, 4] })],
        ["an extra line", caseWith({ confirmedLines: [...lines(REQUIRED_ONLY), "Note: caller sounded upset"] })],
        ["a changed line", caseWith({ confirmedLines: lines(REQUIRED_ONLY).map((l, i) => (i === 0 ? `${l}!` : l)) })],
        ["lines out of order", caseWith({ confirmedLines: [...lines(REQUIRED_ONLY)].reverse() })],
      ];
      for (const key of FIELD_KEYS) {
        const fields = withField(REQUIRED_ONLY, key, { value: "a".repeat(MAX_FIELD_LENGTH[key] + 1), provenance: "confirmed" });
        bad.push([`oversized ${key}`, caseWith({ fields, confirmedLines: lines(fields) })]);
      }
      for (const [label, input] of bad) {
        await expect(repo.createConfirmedCase(input as NewConfirmedCase), label).rejects.toBeInstanceOf(StorageValidationError);
      }
      expect(await repo.listCases()).toEqual([]);
      // Every field at its maximum length is accepted, and no number was used by the rejections.
      const maxFields = Object.fromEntries(
        FIELD_KEYS.map((key) => [key, { value: "a".repeat(MAX_FIELD_LENGTH[key]), provenance: "confirmed" }]),
      ) as NewConfirmedCase["fields"];
      const ok = await repo.createConfirmedCase(validCase(sid(), maxFields));
      expect(ok.case.id).toBe("VC-3001");
    });

    it("validation errors never contain the rejected value", async () => {
      const secret = "my NIN is SECRETVALUE";
      const fields = withField(REQUIRED_ONLY, "description", { value: secret, provenance: "confirmed" });
      const error = await repo.createConfirmedCase(caseWith({ fields })).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StorageValidationError);
      expect(String((error as Error).message)).not.toContain("SECRETVALUE");
    });

    it("returns copies, so callers cannot change stored records", async () => {
      const { case: created } = await repo.createConfirmedCase(validCase(sid(), ALL_FIELDS));
      const original = structuredClone(created);
      (created.confirmedLines as string[]).push("tampered");
      (created.fields as Record<string, unknown>).category = { value: "tampered", provenance: "confirmed" };
      expect(await repo.getCase(created.id)).toEqual(original);
      const [listed] = await repo.listCases();
      if (!listed) throw new Error("expected a listed case");
      (listed.confirmedLines as string[]).length = 0;
      expect(await repo.getCase(created.id)).toEqual(original);
      const template = validCase(sid());
      const input = { ...template, confirmedLines: [...template.confirmedLines] };
      const { case: second } = await repo.createConfirmedCase(input);
      (input.confirmedLines as string[]).push("changed after the call");
      expect((await repo.getCase(second.id))?.confirmedLines).toEqual(expectedConfirmedLines(3, REQUIRED_ONLY));

      await repo.recordOutcome(outcomeFor("CA-copy"));
      const outcome = (await repo.getOutcome("CA-copy")) as CallOutcome & { outcome: string };
      outcome.outcome = "Failed";
      expect((await repo.getOutcome("CA-copy"))?.outcome).toBe("Declined");
    });

    it("records call outcomes; the first terminal outcome wins", async () => {
      const callSid = sid();
      const first = await repo.recordOutcome(outcomeFor(callSid));
      expect(first).toEqual({ outcome: outcomeFor(callSid), created: true });
      const second = await repo.recordOutcome(outcomeFor(callSid, { outcome: "Abandoned", lastActiveState: "Collecting" }));
      expect(second).toEqual({ outcome: outcomeFor(callSid), created: false });
      // Even an invalid later outcome returns the first one (idempotency before validation).
      const invalid = await repo.recordOutcome({ ...outcomeFor(callSid), outcome: "Nonsense" } as unknown as CallOutcome);
      expect(invalid.created).toBe(false);
      expect(await repo.getOutcome(callSid)).toEqual(outcomeFor(callSid));
    });

    it("a Confirmed outcome must refer to the case created for the same call", async () => {
      const [mine, other] = [sid(), sid()];
      const { case: myCase } = await repo.createConfirmedCase(validCase(mine));
      const { case: otherCase } = await repo.createConfirmedCase(validCase(other));
      const confirmed = (callSid: string, caseId: string): CallOutcome =>
        outcomeFor(callSid, { outcome: "Confirmed", lastActiveState: "AwaitingConfirmation", draftVersion: 3, caseId });

      await expect(repo.recordOutcome(confirmed(mine, otherCase.id))).rejects.toBeInstanceOf(StorageValidationError);
      await expect(repo.recordOutcome(confirmed(mine, "VC-9999"))).rejects.toBeInstanceOf(StorageValidationError);
      await expect(repo.recordOutcome(confirmed(sid(), myCase.id))).rejects.toBeInstanceOf(StorageValidationError);
      expect(await repo.getOutcome(mine)).toBeUndefined();

      expect((await repo.recordOutcome(confirmed(mine, myCase.id))).created).toBe(true);
      expect(await repo.getOutcome(mine)).toEqual(confirmed(mine, myCase.id));
    });

    it("refuses invalid outcomes", async () => {
      const bad: Array<[string, unknown]> = [
        ["not an object", null],
        ["unknown outcome", { ...outcomeFor(sid()), outcome: "Saved" }],
        ["active state as outcome", { ...outcomeFor(sid()), outcome: "Collecting" }],
        ["terminal last active state", { ...outcomeFor(sid()), lastActiveState: "Declined" }],
        ["unknown last active state", { ...outcomeFor(sid()), lastActiveState: "Ringing" }],
        ["negative draft version", { ...outcomeFor(sid()), draftVersion: -1 }],
        ["fractional draft version", { ...outcomeFor(sid()), draftVersion: 0.5 }],
        ["bad end time", { ...outcomeFor(sid()), endedAt: "yesterday" }],
        ["case on a Declined call", { ...outcomeFor(sid()), caseId: "VC-3001" }],
        ["Confirmed without a case", { ...outcomeFor(sid()), outcome: "Confirmed" }],
        ["malformed case reference", { ...outcomeFor(sid()), outcome: "Confirmed", caseId: "3001" }],
        ["Failed without a reason", { ...outcomeFor(sid()), outcome: "Failed" }],
        ["reason on a Declined call", { ...outcomeFor(sid()), failureReason: "engine_error" }],
        ["unknown reason", { ...outcomeFor(sid()), outcome: "Failed", failureReason: "power_cut" }],
        ["unknown property", { ...outcomeFor(sid()), transcript: "hello" }],
        ["missing property", (({ endedAt: _drop, ...rest }) => rest)(outcomeFor(sid()))],
        ["empty Call SID", { ...outcomeFor(sid()), callSid: "" }],
      ];
      for (const [label, input] of bad) {
        await expect(repo.recordOutcome(input as CallOutcome), label).rejects.toBeInstanceOf(StorageValidationError);
      }
      for (const reason of ["engine_error", "storage_error"] as const) {
        const ok = outcomeFor(sid(), { outcome: "Failed", failureReason: reason, lastActiveState: "Collecting", draftVersion: 2 });
        expect((await repo.recordOutcome(ok)).created).toBe(true);
      }
      const abandoned = outcomeFor(sid(), { outcome: "Abandoned", lastActiveState: "Reviewing", draftVersion: 4 });
      expect(await repo.recordOutcome(abandoned)).toEqual({ outcome: abandoned, created: true });
    });
  });
}
