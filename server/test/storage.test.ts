import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "../src/storage/memory.js";
import type { CallOutcome, NewConfirmedCase } from "../src/storage/types.js";

const input = (callSid: string): NewConfirmedCase => ({
  callSid,
  confirmedVersion: 2,
  confirmedAt: "2026-12-02T09:30:00.000Z",
  fields: { category: { value: "Metering", provenance: "confirmed" } },
  confirmedLines: ["Type of problem: Metering"],
});

const outcome = (callSid: string, kind: CallOutcome["outcome"]): CallOutcome => ({
  callSid,
  outcome: kind,
  lastActiveState: "Collecting",
  draftVersion: 1,
  caseId: null,
  failureReason: null,
  endedAt: "2026-12-02T09:31:00.000Z",
});

describe("InMemoryRepository", () => {
  it("creates and reads confirmed cases with sequential references and no verified facts", async () => {
    const repo = new InMemoryRepository();
    const a = await repo.createConfirmedCase(input("CA1"));
    const b = await repo.createConfirmedCase(input("CA2"));
    expect([a.case.id, b.case.id]).toEqual(["VC-3001", "VC-3002"]);
    expect(a.created).toBe(true);
    expect(a.case.verifiedFacts).toEqual([]);
    expect(await repo.getCase("VC-3001")).toEqual(a.case);
    expect(await repo.getCaseByCallSid("CA2")).toEqual(b.case);
    expect(await repo.getCase("VC-9999")).toBeUndefined();
    expect(await repo.listCases()).toHaveLength(2);
  });

  it("never creates two cases for one call, even for concurrent requests", async () => {
    const repo = new InMemoryRepository();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => repo.createConfirmedCase(input("CA1"))));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.case.id))).toEqual(new Set(["VC-3001"]));
    expect(await repo.listCases()).toHaveLength(1);
  });

  it("refuses to store details that are not confirmed", async () => {
    const repo = new InMemoryRepository();
    const unconfirmed = {
      ...input("CA1"),
      fields: { category: { value: "Metering", provenance: "reported" } },
    } as unknown as NewConfirmedCase;
    await expect(repo.createConfirmedCase(unconfirmed)).rejects.toThrow(/Only confirmed/);
    expect(await repo.listCases()).toEqual([]);
  });

  it("returns copies, so callers cannot mutate stored records", async () => {
    const repo = new InMemoryRepository();
    const { case: created } = await repo.createConfirmedCase(input("CA1"));
    (created.confirmedLines as string[]).push("tampered");
    expect((await repo.getCase(created.id))?.confirmedLines).toEqual(["Type of problem: Metering"]);
  });

  it("records call outcomes; the first terminal outcome wins", async () => {
    const repo = new InMemoryRepository();
    expect((await repo.recordOutcome(outcome("CA1", "Declined"))).created).toBe(true);
    const second = await repo.recordOutcome(outcome("CA1", "Abandoned"));
    expect(second.created).toBe(false);
    expect(second.outcome.outcome).toBe("Declined");
    expect((await repo.getOutcome("CA1"))?.outcome).toBe("Declined");
    expect(await repo.getOutcome("CA-missing")).toBeUndefined();
  });
});
