import { describe, expect, it } from "vitest";
import {
  initialSnapshot,
  transition,
  IllegalTransitionError,
  INTAKE_STATES,
  isTerminal,
  type IntakeSnapshot,
  type IntakeEvent,
} from "../src/intake/machine.js";
import { applyUpdates, EMPTY_DRAFT } from "../src/intake/draft.js";

const REQUIRED = [
  { field: "category", value: "Disputed bill" },
  { field: "state", value: "Lagos" },
  { field: "area", value: "Lekki" },
  { field: "description", value: "Bill doubled" },
] as const;

function run(events: IntakeEvent[], from: IntakeSnapshot = initialSnapshot()): IntakeSnapshot {
  return events.reduce(transition, from);
}

function awaitingConfirmation(): IntakeSnapshot {
  const collecting = run([{ type: "CONSENT_GRANTED" }, { type: "DETAILS_REPORTED", updates: [...REQUIRED] }]);
  return run([{ type: "READY_FOR_REVIEW" }, { type: "READBACK_DELIVERED", version: collecting.draft.version }], collecting);
}

describe("intake state machine", () => {
  it("defines exactly the eight required states", () => {
    expect(INTAKE_STATES).toEqual([
      "AwaitingConsent",
      "Collecting",
      "Reviewing",
      "AwaitingConfirmation",
      "Confirmed",
      "Declined",
      "Abandoned",
      "Failed",
    ]);
  });

  it("starts awaiting consent with an empty draft", () => {
    const s = initialSnapshot();
    expect(s.state).toBe("AwaitingConsent");
    expect(s.draft.version).toBe(0);
    expect(s.readbackVersion).toBeNull();
    expect(s.confirmedVersion).toBeNull();
  });

  it("moves to Collecting on consent and Declined on refusal", () => {
    expect(transition(initialSnapshot(), { type: "CONSENT_GRANTED" }).state).toBe("Collecting");
    expect(transition(initialSnapshot(), { type: "CONSENT_DECLINED" }).state).toBe("Declined");
  });

  it("refuses to collect details before consent", () => {
    expect(() => transition(initialSnapshot(), { type: "DETAILS_REPORTED", updates: [...REQUIRED] })).toThrow(
      IllegalTransitionError,
    );
  });

  it("keeps caller statements as reported and bumps the version on every change", () => {
    const s = run([{ type: "CONSENT_GRANTED" }, { type: "DETAILS_REPORTED", updates: [REQUIRED[0]] }]);
    expect(s.draft.version).toBe(1);
    expect(s.draft.fields.category).toEqual({ value: "Disputed bill", provenance: "reported", changedInVersion: 1 });
    const same = transition(s, { type: "DETAILS_REPORTED", updates: [REQUIRED[0]] });
    expect(same.draft.version).toBe(1); // identical value: no new version
    const changed = transition(s, { type: "DETAILS_REPORTED", updates: [{ field: "category", value: "Metering" }] });
    expect(changed.draft.version).toBe(2);
  });

  it("does not allow review until all required details are present", () => {
    const s = run([{ type: "CONSENT_GRANTED" }, { type: "DETAILS_REPORTED", updates: [REQUIRED[0]] }]);
    expect(() => transition(s, { type: "READY_FOR_REVIEW" })).toThrow(/required details missing/);
  });

  it("only accepts a readback for the current version", () => {
    const collecting = run([{ type: "CONSENT_GRANTED" }, { type: "DETAILS_REPORTED", updates: [...REQUIRED] }]);
    const reviewing = transition(collecting, { type: "READY_FOR_REVIEW" });
    expect(() => transition(reviewing, { type: "READBACK_DELIVERED", version: 0 })).toThrow(IllegalTransitionError);
    const awaiting = transition(reviewing, { type: "READBACK_DELIVERED", version: collecting.draft.version });
    expect(awaiting.state).toBe("AwaitingConfirmation");
    expect(awaiting.readbackVersion).toBe(collecting.draft.version);
  });

  it("confirms only the exact version read back, and marks values confirmed", () => {
    const awaiting = awaitingConfirmation();
    expect(() => transition(awaiting, { type: "CONFIRMED", version: awaiting.draft.version - 1 })).toThrow(
      /not for the version read back/,
    );
    const confirmed = transition(awaiting, { type: "CONFIRMED", version: awaiting.draft.version });
    expect(confirmed.state).toBe("Confirmed");
    expect(confirmed.confirmedVersion).toBe(awaiting.draft.version);
    for (const field of Object.values(confirmed.draft.fields)) expect(field?.provenance).toBe("confirmed");
  });

  it("a correction invalidates the readback, so the earlier confirmation can no longer be applied", () => {
    const awaiting = awaitingConfirmation();
    const oldVersion = awaiting.draft.version;
    const corrected = transition(awaiting, {
      type: "DETAILS_REPORTED",
      updates: [{ field: "area", value: "Ikeja" }],
    });
    expect(corrected.state).toBe("Collecting");
    expect(corrected.readbackVersion).toBeNull();
    expect(corrected.draft.version).toBe(oldVersion + 1);
    expect(() => transition(corrected, { type: "CONFIRMED", version: oldVersion })).toThrow(IllegalTransitionError);

    // Even if a stale readback version were somehow still attached, the draft version check rejects it.
    const forged: IntakeSnapshot = { ...corrected, state: "AwaitingConfirmation", readbackVersion: oldVersion };
    expect(() => transition(forged, { type: "CONFIRMED", version: oldVersion })).toThrow(/outdated version/);
  });

  it("an interrupted readback returns to Reviewing and a yes is no longer valid", () => {
    const awaiting = awaitingConfirmation();
    const interrupted = transition(awaiting, { type: "READBACK_INTERRUPTED" });
    expect(interrupted.state).toBe("Reviewing");
    expect(interrupted.readbackVersion).toBeNull();
    expect(() => transition(interrupted, { type: "CONFIRMED", version: awaiting.draft.version })).toThrow(
      IllegalTransitionError,
    );
  });

  it("CALL_ENDED abandons, CANCELLED declines and FAILED fails from every non-terminal state", () => {
    const nonTerminal: IntakeSnapshot[] = [
      initialSnapshot(),
      run([{ type: "CONSENT_GRANTED" }]),
      transition(run([{ type: "CONSENT_GRANTED" }, { type: "DETAILS_REPORTED", updates: [...REQUIRED] }]), {
        type: "READY_FOR_REVIEW",
      }),
      awaitingConfirmation(),
    ];
    for (const s of nonTerminal) {
      expect(transition(s, { type: "CALL_ENDED" }).state).toBe("Abandoned");
      expect(transition(s, { type: "CANCELLED" }).state).toBe("Declined");
      const failed = transition(s, { type: "FAILED", reason: "engine_error" });
      expect(failed.state).toBe("Failed");
      expect(failed.failureReason).toBe("engine_error");
    }
  });

  it("terminal states are final", () => {
    const awaiting = awaitingConfirmation();
    const terminals = [
      transition(awaiting, { type: "CONFIRMED", version: awaiting.draft.version }),
      transition(initialSnapshot(), { type: "CONSENT_DECLINED" }),
      transition(awaiting, { type: "CALL_ENDED" }),
      transition(awaiting, { type: "FAILED", reason: "storage_error" }),
    ];
    for (const s of terminals) {
      expect(isTerminal(s.state)).toBe(true);
      expect(transition(s, { type: "CALL_ENDED" })).toBe(s);
      expect(() => transition(s, { type: "CONFIRMED", version: s.draft.version })).toThrow(/already finished/);
      expect(() => transition(s, { type: "DETAILS_REPORTED", updates: [...REQUIRED] })).toThrow(IllegalTransitionError);
    }
  });

  it("any edit resets confirmed values to reported", () => {
    const confirmedDraft = { ...EMPTY_DRAFT, version: 1, fields: { area: { value: "Lekki", provenance: "confirmed" as const, changedInVersion: 1 } } };
    const edited = applyUpdates(confirmedDraft, [{ field: "state", value: "Lagos" }]);
    expect(edited.fields.area?.provenance).toBe("reported");
  });
});
