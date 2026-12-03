/**
 * Provider-independent conversation engine.
 *
 * An engine turns one caller utterance into a proposed interpretation. It is
 * advisory only: the server validates every proposed value, decides every
 * state transition, writes the readback, and alone decides when a complaint is
 * saved. Engines are never asked to interpret consent or confirmation.
 *
 * The output is typed as `unknown` at the boundary and validated by the server
 * (see intake/interpretation.ts), because a future AI adapter's output is
 * untrusted.
 */
import type { FieldKey } from "../intake/fields.js";
import type { Draft } from "../intake/draft.js";

export interface ProposedUpdate {
  field: FieldKey;
  value: string;
}

export type EngineInterpretation =
  /** The caller gave complaint details. `callerFinished` means they said they have nothing to add. */
  | { kind: "details"; updates: ProposedUpdate[]; callerFinished: boolean }
  /** The caller asked about something VoxCase does not handle. */
  | { kind: "out_of_scope" }
  /** The engine could not interpret the utterance. */
  | { kind: "unclear" };

export interface EngineTurnInput {
  /** Collecting, Reviewing or AwaitingConfirmation (corrections). */
  readonly state: "Collecting" | "Reviewing" | "AwaitingConfirmation";
  readonly utterance: string;
  readonly draft: Draft;
  readonly missingRequired: readonly FieldKey[];
  readonly signal: AbortSignal;
}

export interface ConversationEngine {
  readonly name: string;
  /** May reject; the server treats a rejection or timeout as an engine failure. */
  interpret(input: EngineTurnInput): Promise<unknown>;
}
