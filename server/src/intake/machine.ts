/**
 * Deterministic intake state machine.
 *
 * The server owns every transition. A conversation engine (fake today, an AI
 * model later) only interprets what the caller said into proposed field
 * values; it never moves the call between states and it can never cause a
 * complaint to be saved. Only CONFIRMED moves a call to "Confirmed", and that
 * event is only legal for the exact draft version that was read back.
 *
 *   AwaitingConsent ──yes──▶ Collecting ──complete──▶ Reviewing ──readback──▶ AwaitingConfirmation
 *         │no                  ▲   ▲                    │  ▲                     │ yes (same version)
 *         ▼                    │   └──── correction ────┘  └──── interrupt ──────┤
 *      Declined                └──────────── "no" / correction ─────────────────┘ ▼
 *                                                                              Confirmed
 *   Any non-terminal state: CALL_ENDED ▶ Abandoned, CANCELLED ▶ Declined, FAILED ▶ Failed.
 */
import { applyUpdates, hasAllRequired, markConfirmed, EMPTY_DRAFT, type Draft, type ValidatedUpdate } from "./draft.js";

export const INTAKE_STATES = [
  "AwaitingConsent",
  "Collecting",
  "Reviewing",
  "AwaitingConfirmation",
  "Confirmed",
  "Declined",
  "Abandoned",
  "Failed",
] as const;

export type IntakeState = (typeof INTAKE_STATES)[number];
export type TerminalState = Extract<IntakeState, "Confirmed" | "Declined" | "Abandoned" | "Failed">;

const TERMINAL: ReadonlySet<IntakeState> = new Set<IntakeState>(["Confirmed", "Declined", "Abandoned", "Failed"]);

export function isTerminal(state: IntakeState): state is TerminalState {
  return TERMINAL.has(state);
}

export type FailureReason = "engine_error" | "storage_error";

export interface IntakeSnapshot {
  readonly state: IntakeState;
  readonly draft: Draft;
  /** Version that was read back and is awaiting a yes. Null unless AwaitingConfirmation. */
  readonly readbackVersion: number | null;
  /** Version the caller confirmed. Null unless Confirmed. */
  readonly confirmedVersion: number | null;
  readonly failureReason: FailureReason | null;
}

export type IntakeEvent =
  | { readonly type: "CONSENT_GRANTED" }
  | { readonly type: "CONSENT_DECLINED" }
  | { readonly type: "DETAILS_REPORTED"; readonly updates: readonly ValidatedUpdate[] }
  | { readonly type: "READY_FOR_REVIEW" }
  | { readonly type: "READBACK_DELIVERED"; readonly version: number }
  | { readonly type: "READBACK_INTERRUPTED" }
  | { readonly type: "CHANGE_REQUESTED" }
  | { readonly type: "CONFIRMED"; readonly version: number }
  | { readonly type: "CANCELLED" }
  | { readonly type: "CALL_ENDED" }
  | { readonly type: "FAILED"; readonly reason: FailureReason };

export class IllegalTransitionError extends Error {
  readonly from: IntakeState;
  readonly event: IntakeEvent["type"];
  constructor(from: IntakeState, event: IntakeEvent["type"], detail?: string) {
    super(`Illegal intake transition: ${event} in ${from}${detail ? ` (${detail})` : ""}`);
    this.name = "IllegalTransitionError";
    this.from = from;
    this.event = event;
  }
}

export function initialSnapshot(): IntakeSnapshot {
  return Object.freeze({
    state: "AwaitingConsent",
    draft: EMPTY_DRAFT,
    readbackVersion: null,
    confirmedVersion: null,
    failureReason: null,
  });
}

function next(snapshot: IntakeSnapshot, patch: Partial<IntakeSnapshot>): IntakeSnapshot {
  return Object.freeze({ ...snapshot, ...patch });
}

export function transition(snapshot: IntakeSnapshot, event: IntakeEvent): IntakeSnapshot {
  const { state } = snapshot;

  if (isTerminal(state)) {
    // A terminal call stays terminal. Hanging up afterwards is expected and harmless;
    // a stray interrupt is ignored; anything else is a bug in the caller of this function.
    if (event.type === "CALL_ENDED" || event.type === "READBACK_INTERRUPTED") return snapshot;
    throw new IllegalTransitionError(state, event.type, "call already finished");
  }

  // Events legal in every non-terminal state.
  switch (event.type) {
    case "CALL_ENDED":
      return next(snapshot, { state: "Abandoned", readbackVersion: null });
    case "CANCELLED":
      return next(snapshot, { state: "Declined", readbackVersion: null });
    case "FAILED":
      return next(snapshot, { state: "Failed", readbackVersion: null, failureReason: event.reason });
    default:
      break;
  }

  switch (state) {
    case "AwaitingConsent":
      if (event.type === "CONSENT_GRANTED") return next(snapshot, { state: "Collecting" });
      if (event.type === "CONSENT_DECLINED") return next(snapshot, { state: "Declined" });
      break;

    case "Collecting":
      if (event.type === "DETAILS_REPORTED") {
        return next(snapshot, { draft: applyUpdates(snapshot.draft, event.updates) });
      }
      if (event.type === "READY_FOR_REVIEW") {
        if (!hasAllRequired(snapshot.draft)) {
          throw new IllegalTransitionError(state, event.type, "required details missing");
        }
        return next(snapshot, { state: "Reviewing" });
      }
      if (event.type === "READBACK_INTERRUPTED") return snapshot;
      break;

    case "Reviewing":
      if (event.type === "READBACK_DELIVERED") {
        if (event.version !== snapshot.draft.version) {
          throw new IllegalTransitionError(state, event.type, "readback is not for the current version");
        }
        return next(snapshot, { state: "AwaitingConfirmation", readbackVersion: event.version });
      }
      if (event.type === "DETAILS_REPORTED") {
        return next(snapshot, { state: "Collecting", draft: applyUpdates(snapshot.draft, event.updates) });
      }
      if (event.type === "CHANGE_REQUESTED") return next(snapshot, { state: "Collecting" });
      if (event.type === "READBACK_INTERRUPTED") return snapshot;
      break;

    case "AwaitingConfirmation":
      if (event.type === "CONFIRMED") {
        if (snapshot.readbackVersion === null || event.version !== snapshot.readbackVersion) {
          throw new IllegalTransitionError(state, event.type, "confirmation is not for the version read back");
        }
        if (event.version !== snapshot.draft.version) {
          throw new IllegalTransitionError(state, event.type, "confirmation is for an outdated version");
        }
        return next(snapshot, {
          state: "Confirmed",
          draft: markConfirmed(snapshot.draft),
          confirmedVersion: event.version,
          readbackVersion: null,
        });
      }
      if (event.type === "READBACK_INTERRUPTED") {
        // The caller may not have heard the whole summary, so a "yes" must not count.
        return next(snapshot, { state: "Reviewing", readbackVersion: null });
      }
      if (event.type === "CHANGE_REQUESTED") {
        return next(snapshot, { state: "Collecting", readbackVersion: null });
      }
      if (event.type === "DETAILS_REPORTED") {
        return next(snapshot, {
          state: "Collecting",
          readbackVersion: null,
          draft: applyUpdates(snapshot.draft, event.updates),
        });
      }
      break;

    default:
      break;
  }

  throw new IllegalTransitionError(state, event.type);
}
