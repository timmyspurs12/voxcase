/**
 * IntakeController tests with simulated speech input (plain strings standing in
 * for ConversationRelay transcripts), the FakeConversationEngine and in-memory
 * storage. No network, no SDK, no telephone.
 */
import { describe, expect, it } from "vitest";
import { IntakeController, MESSAGES } from "../src/intake/controller.js";
import { FakeConversationEngine } from "../src/engine/fake.js";
import { InMemoryRepository } from "../src/storage/memory.js";
import { createAppLogger } from "../src/logger.js";
import { READBACK_QUESTION } from "../src/intake/readback.js";
import type { ConversationEngine } from "../src/engine/types.js";
import { createLogCapture, DETAILS } from "./helpers.js";

function setup(engine: ConversationEngine = new FakeConversationEngine(), engineTimeoutMs?: number) {
  const repo = new InMemoryRepository();
  const logs = createLogCapture();
  const controller = new IntakeController({
    engine,
    cases: repo,
    outcomes: repo,
    logger: createAppLogger({ level: "trace", destination: logs }),
    now: () => new Date("2026-12-02T09:30:00Z"),
    ...(engineTimeoutMs !== undefined ? { engineTimeoutMs } : {}),
  });
  return { controller, repo, engine, logs };
}

async function say(controller: IntakeController, callSid: string, ...utterances: string[]) {
  let last;
  for (const utterance of utterances) last = await controller.handleUtterance(callSid, utterance);
  if (!last) throw new Error("no utterances");
  return last;
}

/** Drive a call to the point where the readback has been delivered. */
async function toReadback(controller: IntakeController, callSid: string) {
  return say(controller, callSid, "yes", DETAILS.first, DETAILS.description, DETAILS.finished);
}

describe("consent", () => {
  it("granted: moves to Collecting and asks the first question", async () => {
    const { controller } = setup();
    const r = await say(controller, "CA1", "Yes, I agree.");
    expect(r.state).toBe("Collecting");
    expect(r.reply).toContain("What kind of electricity problem");
    expect(r.endCall).toBe(false);
  });

  it("declined: ends the call, records Declined and creates no case", async () => {
    const { controller, repo } = setup();
    const r = await say(controller, "CA2", "No.");
    expect(r.state).toBe("Declined");
    expect(r.endCall).toBe(true);
    expect(r.reply).toBe(MESSAGES.consentDeclined);
    expect(await repo.listCases()).toEqual([]);
    expect((await repo.getOutcome("CA2"))?.outcome).toBe("Declined");
  });

  it("anything other than a clear yes or no repeats the consent question and collects nothing", async () => {
    const { controller, engine } = setup();
    const r = await say(controller, "CA3", DETAILS.first);
    expect(r.state).toBe("AwaitingConsent");
    expect(r.reply).toBe(MESSAGES.consentQuestion);
    expect((engine as FakeConversationEngine).calls).toBe(0);
    expect(controller.getSnapshot("CA3")?.draft.version).toBe(0);
  });
});

describe("collecting details", () => {
  it("records reported details and asks for the next missing required field", async () => {
    const { controller } = setup();
    const r = await say(controller, "CA10", "yes", DETAILS.first);
    expect(r.state).toBe("Collecting");
    expect(r.reply).toContain("describe what happened");
    const draft = controller.getSnapshot("CA10")?.draft;
    expect(draft?.version).toBe(1);
    expect(draft?.fields.area).toMatchObject({ value: "Lekki", provenance: "reported" });
  });

  it("offers optional details once required ones are present, then reads back when the caller is finished", async () => {
    const { controller } = setup();
    const r1 = await say(controller, "CA11", "yes", DETAILS.first, DETAILS.description);
    expect(r1.state).toBe("Collecting");
    expect(r1.reply).toBe(MESSAGES.anythingElse);
    const r2 = await say(controller, "CA11", "disco: Eko Electricity; evidence: I have the November bill");
    expect(r2.reply).toBe(MESSAGES.anythingElse);
    const r3 = await say(controller, "CA11", DETAILS.finished);
    expect(r3.state).toBe("AwaitingConfirmation");
    expect(r3.reply).toContain("Distribution company, as you named it: Eko Electricity");
    expect(r3.reply).toContain("Evidence you mentioned: I have the November bill");
  });

  it("asks for missing required details if the caller says they are finished too early", async () => {
    const { controller } = setup();
    const r = await say(controller, "CA12", "yes", "category: Metering; that's all");
    expect(r.state).toBe("Collecting");
    expect(r.reply).toContain(MESSAGES.stillNeed);
    expect(r.reply).toContain("Which state");
  });
});

describe("readback and confirmation", () => {
  it("the server writes the readback from the structured draft", async () => {
    const { controller } = setup();
    const r = await toReadback(controller, "CA20");
    expect(r.state).toBe("AwaitingConfirmation");
    expect(r.reply).toBe(
      "Here is the complaint summary I have prepared from what you told me. Type of problem: Disputed bill. State: Lagos. Area: Lekki. " +
        `What happened: my November bill is twice the usual amount. ${READBACK_QUESTION}`,
    );
    expect(controller.getSnapshot("CA20")?.readbackVersion).toBe(2);
  });

  it("nothing is saved before an explicit confirmation", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA21");
    expect(await repo.listCases()).toEqual([]);
    // Ambiguous answers do not count as a yes.
    for (const answer of ["yes but the date is wrong", "maybe", "okay", "I think so"]) {
      await controller.handleUtterance("CA21", answer);
      expect(await repo.listCases()).toEqual([]);
    }
  });

  it("a yes saves exactly one confirmed case and ends the call", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA22");
    const r = await say(controller, "CA22", "Yes, that's correct.");
    expect(r.state).toBe("Confirmed");
    expect(r.endCall).toBe(true);
    expect(r.caseId).toBe("VC-3001");
    expect(r.reply).toContain("reference V C 3 0 0 1");
    expect(r.reply).toContain("does not submit");
    const stored = await repo.getCaseByCallSid("CA22");
    expect(stored).toMatchObject({ id: "VC-3001", confirmedVersion: 2, verifiedFacts: [] });
    expect(stored?.fields.category).toEqual({ value: "Disputed bill", provenance: "confirmed" });
    expect(stored?.confirmedLines).toEqual([
      "Type of problem: Disputed bill",
      "State: Lagos",
      "Area: Lekki",
      "What happened: my November bill is twice the usual amount",
    ]);
    expect(await repo.getOutcome("CA22")).toMatchObject({ outcome: "Confirmed", caseId: "VC-3001", draftVersion: 2 });
  });

  it("a repeated confirmation does not create a duplicate case", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA23");
    await say(controller, "CA23", "yes");
    const again = await say(controller, "CA23", "yes");
    const third = await say(controller, "CA23", "yes, I confirm");
    expect(again.reply).toContain("already saved with reference V C 3 0 0 1");
    expect(third.caseId).toBe("VC-3001");
    expect(await repo.listCases()).toHaveLength(1);
  });

  it("a correction bumps the version, invalidates the readback and reads the corrected summary", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA24");
    const before = controller.getSnapshot("CA24");
    expect(before?.readbackVersion).toBe(2);

    const r = await say(controller, "CA24", "no, area: Ikeja");
    expect(r.state).toBe("AwaitingConfirmation");
    expect(r.reply).toContain(MESSAGES.updated);
    expect(r.reply).toContain("Area: Ikeja");
    expect(r.reply).not.toContain("Lekki");
    const after = controller.getSnapshot("CA24");
    expect(after?.draft.version).toBe(3);
    expect(after?.readbackVersion).toBe(3);
    expect(await repo.listCases()).toEqual([]);

    await say(controller, "CA24", "yes");
    const stored = await repo.getCaseByCallSid("CA24");
    expect(stored?.confirmedVersion).toBe(3);
    expect(stored?.fields.area?.value).toBe("Ikeja");
  });

  it("a plain no asks what to change and invalidates the readback", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA25");
    const r = await say(controller, "CA25", "No.");
    expect(r.state).toBe("Collecting");
    expect(r.reply).toBe(MESSAGES.whatToChange);
    expect(controller.getSnapshot("CA25")?.readbackVersion).toBeNull();
    // A yes now is not a confirmation of anything: no readback is pending.
    const yes = await say(controller, "CA25", "yes");
    expect(yes.state).not.toBe("Confirmed");
    expect(await repo.listCases()).toEqual([]);
  });

  it("an interrupted readback must be heard again before a yes counts", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA26");
    await controller.handleInterrupt("CA26");
    expect(controller.getSnapshot("CA26")?.state).toBe("Reviewing");
    const r = await say(controller, "CA26", "yes");
    expect(r.state).toBe("AwaitingConfirmation");
    expect(r.reply).toContain(MESSAGES.hearAgain);
    expect(await repo.listCases()).toEqual([]);
    const saved = await say(controller, "CA26", "yes");
    expect(saved.state).toBe("Confirmed");
    expect(await repo.listCases()).toHaveLength(1);
  });

  it("the caller can cancel at review: Declined, nothing saved", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA27");
    const r = await say(controller, "CA27", "Please cancel, do not save it.");
    expect(r.state).toBe("Declined");
    expect(r.endCall).toBe(true);
    expect(await repo.listCases()).toEqual([]);
  });
});

describe("abandoned, out of scope, sensitive data and failures", () => {
  it("an abandoned call creates no case and records Abandoned with where it stopped", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA30");
    await controller.handleCallEnded("CA30");
    expect(await repo.listCases()).toEqual([]);
    expect(await repo.getOutcome("CA30")).toMatchObject({ outcome: "Abandoned", lastActiveState: "AwaitingConfirmation" });
    expect(controller.getSnapshot("CA30")).toBeUndefined();
  });

  it("hanging up after confirmation keeps the Confirmed outcome", async () => {
    const { controller, repo } = setup();
    await toReadback(controller, "CA31");
    await say(controller, "CA31", "yes");
    await controller.handleCallEnded("CA31");
    expect((await repo.getOutcome("CA31"))?.outcome).toBe("Confirmed");
    expect(await repo.listCases()).toHaveLength(1);
  });

  it("out-of-scope requests are redirected without changing the draft", async () => {
    const { controller } = setup();
    await say(controller, "CA32", "yes", DETAILS.first);
    const r = await say(controller, "CA32", "Can you tell me the football score?");
    expect(r.state).toBe("Collecting");
    expect(r.reply).toContain(MESSAGES.outOfScope);
    expect(r.reply).toContain("describe what happened");
    expect(controller.getSnapshot("CA32")?.draft.version).toBe(1);
  });

  it("sensitive data is refused before it reaches the engine and is never stored", async () => {
    const engine = new FakeConversationEngine();
    const { controller, repo } = setup(engine);
    await say(controller, "CA33", "yes");
    const callsBefore = engine.calls;
    for (const utterance of [
      "my NIN is 12345678901",
      "description: my BVN is 22233344455",
      "my card number is 4111 1111 1111 1111",
      "my date of birth is 1 May 1990",
    ]) {
      const r = await say(controller, "CA33", utterance);
      expect(r.reply).toContain(MESSAGES.sensitive);
    }
    expect(engine.calls).toBe(callsBefore);
    expect(controller.getSnapshot("CA33")?.draft.version).toBe(0);
    expect(await repo.listCases()).toEqual([]);
  });

  it("sensitive values proposed by an engine are dropped by server validation", async () => {
    const leaky: ConversationEngine = {
      name: "leaky",
      interpret: async () => ({
        kind: "details",
        callerFinished: false,
        updates: [
          { field: "category", value: "Metering" },
          { field: "description", value: "account number 0123456789" },
          { field: "nin", value: "anything" },
        ],
      }),
    };
    const { controller } = setup(leaky);
    const r = await say(controller, "CA34", "yes", "some speech");
    expect(r.reply).toContain(MESSAGES.sensitive);
    const fields = controller.getSnapshot("CA34")?.draft.fields;
    expect(fields?.category?.value).toBe("Metering");
    expect(fields?.description).toBeUndefined();
    expect(Object.keys(fields ?? {})).toEqual(["category"]);
  });

  it("a failing AI adapter fails the call safely: no case, Failed outcome, apology", async () => {
    const engine = new FakeConversationEngine();
    const { controller, repo } = setup(engine);
    await say(controller, "CA35", "yes", DETAILS.first);
    engine.failNext();
    const r = await say(controller, "CA35", DETAILS.description);
    expect(r.state).toBe("Failed");
    expect(r.endCall).toBe(true);
    expect(r.reply).toBe(MESSAGES.failed);
    expect(await repo.listCases()).toEqual([]);
    expect(await repo.getOutcome("CA35")).toMatchObject({ outcome: "Failed", failureReason: "engine_error" });
    const after = await say(controller, "CA35", "yes");
    expect(after.reply).toBe(MESSAGES.ended);
    expect(await repo.listCases()).toEqual([]);
  });

  it("a hung AI adapter times out and fails safely", async () => {
    const engine = new FakeConversationEngine({ hangNext: 1 });
    const { controller, repo } = setup(engine, 50);
    const r = await say(controller, "CA36", "yes", DETAILS.first);
    expect(r.state).toBe("Failed");
    expect(await repo.listCases()).toEqual([]);
  });

  it("an engine returning garbage is treated as unclear, not trusted", async () => {
    const weird: ConversationEngine = { name: "weird", interpret: async () => ({ kind: "save_case_now", ok: true }) };
    const { controller, repo } = setup(weird);
    const r = await say(controller, "CA37", "yes", "anything");
    expect(r.state).toBe("Collecting");
    expect(r.reply).toContain(MESSAGES.unclear);
    expect(await repo.listCases()).toEqual([]);
  });

  it("a storage failure at confirmation fails safely without claiming the case was saved", async () => {
    const { controller, repo } = setup();
    repo.createConfirmedCase = async () => {
      throw new Error("disk full");
    };
    await toReadback(controller, "CA38");
    const r = await say(controller, "CA38", "yes");
    expect(r.state).toBe("Failed");
    expect(r.reply).toBe(MESSAGES.failed);
    expect(r.caseId).toBeNull();
    expect((await repo.getOutcome("CA38"))?.failureReason).toBe("storage_error");
  });
});
