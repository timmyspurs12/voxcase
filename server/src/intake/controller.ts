/**
 * IntakeController: runs one intake per call.
 *
 * Responsibilities kept on the server side:
 *  - consent and confirmation are classified deterministically (answers.ts),
 *    never by the conversation engine;
 *  - every engine result is validated before it can touch the draft;
 *  - every state change goes through the pure state machine (machine.ts);
 *  - the readback is written from the structured draft (readback.ts);
 *  - a case is created only after an explicit yes to the latest readback, at
 *    most once per call, and never for declined, abandoned or failed calls.
 *
 * Nothing here stores or logs what the caller said. Only validated field
 * values enter the draft, and logs carry states, versions and identifiers.
 */
import type { Logger } from "../logger.js";
import type { ConversationEngine } from "../engine/types.js";
import type { CallOutcomeRepository, CaseRepository, ConfirmedField } from "../storage/types.js";
import { classifyAnswer } from "./answers.js";
import { hasAllRequired, missingRequired, type Draft } from "./draft.js";
import { containsSensitiveData, FIELD_KEYS, FIELD_QUESTIONS, type FieldKey } from "./fields.js";
import { validateInterpretation } from "./interpretation.js";
import {
  initialSnapshot,
  isTerminal,
  transition,
  IllegalTransitionError,
  type FailureReason,
  type IntakeEvent,
  type IntakeSnapshot,
  type IntakeState,
} from "./machine.js";
import { buildReadback } from "./readback.js";

/**
 * Spoken by Twilio as the ConversationRelay welcome greeting, before the caller's first turn.
 *
 * Wording constraints:
 *  - VoxCase does not audio-record the call (the TwiML contains no recording verbs).
 *  - Twilio does convert the caller's speech to text during the call; the greeting says
 *    so and makes no claim about what Twilio keeps.
 *  - Text is only passed to the conversation engine (an AI service once a real adapter
 *    replaces the M0 fake) after consent: the consent answer itself is classified by the
 *    server and never sent to the engine.
 *  - Consent is requested before any complaint details are collected.
 */
export const WELCOME_GREETING =
  "Hello, you have reached VoxCase, an automated assistant that helps customers prepare electricity complaints. " +
  "VoxCase does not make an audio recording of this call. " +
  "During the call, Twilio, our telephone provider, converts your speech to text. " +
  "If you agree to continue, that text will be processed by an AI service to help prepare your complaint. " +
  "VoxCase does not submit complaints to your distribution company or to the regulator. " +
  "Please do not share your NIN, BVN, bank or card details, or your date of birth. " +
  "Do you agree to continue? Please say yes or no.";

export const MESSAGES = {
  consentQuestion: "Do you agree to continue? Please say yes or no.",
  consentDeclined: "Understood. No complaint case will be created. Goodbye.",
  consentGranted: "Thank you.",
  notHeard: "Sorry, I did not catch that.",
  unclear: "Sorry, I did not understand that.",
  sensitive:
    "That information will not be included in your complaint. Please do not share your NIN, BVN, bank or card details, or your date of birth.",
  outOfScope: "I can only help with electricity supply and billing complaints.",
  anythingElse:
    "Thank you. Is there anything else to add, such as the distribution company, dates, a previous complaint or evidence? Say that's all when you have finished.",
  stillNeed: "Before we finish, I still need a few details.",
  updated: "Thank you, I have updated that.",
  hearAgain: "Before I save anything, here is the full summary again.",
  whatToChange: "What would you like to change?",
  confirmOrChange: "To save your complaint, please say yes. Or tell me what to change.",
  cancelled: "Okay. I have not saved anything. Goodbye.",
  failed:
    "Sorry, there is a technical problem and I cannot continue. Your complaint has not been saved. Please call again later. Goodbye.",
  ended: "This call has finished and nothing more will be recorded. Goodbye.",
} as const;

export function spokenReference(caseId: string): string {
  const [prefix = "", digits = ""] = caseId.split("-");
  return `${prefix.split("").join(" ")} ${digits.split("").join(" ")}`.trim();
}

export function savedMessage(caseId: string): string {
  return (
    `Thank you. Your complaint has been saved with reference ${spokenReference(caseId)}. ` +
    "VoxCase prepares complaints but does not submit them to your distribution company or to the regulator. " +
    "You can end the call now. Goodbye."
  );
}

export function alreadySavedMessage(caseId: string): string {
  return `Your complaint is already saved with reference ${spokenReference(caseId)}. You can end the call now. Goodbye.`;
}

export interface TurnResult {
  /** Text to speak. Empty when nothing should be said (for example after an interruption). */
  readonly reply: string;
  /** True when the call should be ended after the reply is spoken. */
  readonly endCall: boolean;
  readonly state: IntakeState;
  readonly caseId: string | null;
}

interface CallSession {
  readonly callSid: string;
  snapshot: IntakeSnapshot;
  /** Last non-terminal state, recorded with the outcome (e.g. where an abandoned call stopped). */
  lastActiveState: IntakeState;
  caseId: string | null;
  queue: Promise<unknown>;
}

export interface IntakeControllerDeps {
  engine: ConversationEngine;
  cases: CaseRepository;
  outcomes: CallOutcomeRepository;
  logger: Logger;
  now?: () => Date;
  /** Maximum time to wait for the conversation engine per turn. Default 8000 ms. */
  engineTimeoutMs?: number;
}

export class IntakeController {
  private readonly sessions = new Map<string, CallSession>();
  private readonly engine: ConversationEngine;
  private readonly cases: CaseRepository;
  private readonly outcomes: CallOutcomeRepository;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly engineTimeoutMs: number;

  constructor(deps: IntakeControllerDeps) {
    this.engine = deps.engine;
    this.cases = deps.cases;
    this.outcomes = deps.outcomes;
    this.logger = deps.logger.child({ component: "intake" });
    this.now = deps.now ?? (() => new Date());
    this.engineTimeoutMs = deps.engineTimeoutMs ?? 8000;
  }

  /** Current snapshot for a live call, or undefined once the call has ended. */
  getSnapshot(callSid: string): IntakeSnapshot | undefined {
    return this.sessions.get(callSid)?.snapshot;
  }

  activeCallCount(): number {
    return this.sessions.size;
  }

  handleUtterance(callSid: string, utterance: string, signal?: AbortSignal): Promise<TurnResult> {
    return this.serialise(callSid, (session) => this.turn(session, utterance, signal));
  }

  /** The caller spoke over the assistant. If that was the readback, a later yes must not count. */
  handleInterrupt(callSid: string): Promise<void> {
    if (!this.sessions.has(callSid)) return Promise.resolve();
    return this.serialise(callSid, async (session) => {
      if (session.snapshot.state === "AwaitingConfirmation") {
        this.apply(session, { type: "READBACK_INTERRUPTED" });
      }
    });
  }

  /** The call or WebSocket ended. Unfinished intakes become Abandoned and create no case. */
  async handleCallEnded(callSid: string): Promise<void> {
    await this.serialise(callSid, async (session) => {
      if (!isTerminal(session.snapshot.state)) {
        this.apply(session, { type: "CALL_ENDED" });
        await this.recordOutcome(session);
      }
    });
    this.sessions.delete(callSid);
  }

  // ---------------------------------------------------------------------------

  private session(callSid: string): CallSession {
    let session = this.sessions.get(callSid);
    if (!session) {
      const snapshot = initialSnapshot();
      session = { callSid, snapshot, lastActiveState: snapshot.state, caseId: null, queue: Promise.resolve() };
      this.sessions.set(callSid, session);
    }
    return session;
  }

  /** Run work for one call strictly in order, so turns and call-end never interleave. */
  private serialise<T>(callSid: string, work: (session: CallSession) => Promise<T>): Promise<T> {
    const session = this.session(callSid);
    const run = session.queue.then(() => work(session));
    session.queue = run.catch(() => undefined);
    return run;
  }

  private apply(session: CallSession, event: IntakeEvent): IntakeSnapshot {
    const before = session.snapshot;
    session.snapshot = transition(before, event);
    if (!isTerminal(session.snapshot.state)) session.lastActiveState = session.snapshot.state;
    if (session.snapshot !== before) {
      this.logger.debug(
        {
          call_sid: session.callSid,
          event: event.type,
          from_state: before.state,
          to_state: session.snapshot.state,
          draft_version: session.snapshot.draft.version,
        },
        "Intake transition",
      );
    }
    return session.snapshot;
  }

  private result(session: CallSession, reply: string, endCall = false): TurnResult {
    return { reply, endCall, state: session.snapshot.state, caseId: session.caseId };
  }

  private async turn(session: CallSession, utterance: string, signal?: AbortSignal): Promise<TurnResult> {
    const { state } = session.snapshot;
    if (isTerminal(state)) return this.terminalReply(session);

    const text = utterance.trim();
    if (text === "") return this.result(session, `${MESSAGES.notHeard} ${this.promptFor(session.snapshot)}`);

    // Sensitive data is refused before anything else and never reaches the engine.
    if (containsSensitiveData(text)) {
      return this.result(session, `${MESSAGES.sensitive} ${this.promptFor(session.snapshot)}`);
    }

    const answer = classifyAnswer(text);

    switch (state) {
      case "AwaitingConsent":
        if (answer === "yes") {
          this.apply(session, { type: "CONSENT_GRANTED" });
          return this.result(session, `${MESSAGES.consentGranted} ${FIELD_QUESTIONS.category}`);
        }
        if (answer === "no" || answer === "cancel") {
          this.apply(session, { type: "CONSENT_DECLINED" });
          await this.recordOutcome(session);
          return this.result(session, MESSAGES.consentDeclined, true);
        }
        return this.result(session, MESSAGES.consentQuestion);

      case "Collecting":
        if (answer === "cancel") return this.cancel(session);
        return this.interpret(session, text, signal);

      case "Reviewing":
        if (answer === "cancel") return this.cancel(session);
        if (answer === "yes") return this.deliverReadback(session, MESSAGES.hearAgain);
        if (answer === "no") {
          this.apply(session, { type: "CHANGE_REQUESTED" });
          return this.result(session, MESSAGES.whatToChange);
        }
        return this.interpret(session, text, signal);

      case "AwaitingConfirmation":
        if (answer === "yes") return this.confirm(session);
        if (answer === "cancel") return this.cancel(session);
        if (answer === "no") {
          this.apply(session, { type: "CHANGE_REQUESTED" });
          return this.result(session, MESSAGES.whatToChange);
        }
        return this.interpret(session, text, signal);
    }
  }

  private async interpret(session: CallSession, text: string, signal?: AbortSignal): Promise<TurnResult> {
    const before = session.snapshot;
    const engineState = before.state as "Collecting" | "Reviewing" | "AwaitingConfirmation";

    let raw: unknown;
    try {
      raw = await this.callEngine(engineState, text, before.draft, signal);
    } catch (error) {
      if (signal?.aborted) {
        // The caller interrupted; the SDK has cancelled this turn. Say nothing, change nothing.
        return this.result(session, "");
      }
      return this.fail(session, "engine_error", error);
    }

    const interpretation = validateInterpretation(raw);
    if (interpretation.kind === "out_of_scope") {
      return this.result(session, `${MESSAGES.outOfScope} ${this.promptFor(session.snapshot)}`);
    }
    if (interpretation.kind === "unclear") {
      return this.result(session, `${MESSAGES.unclear} ${this.promptFor(session.snapshot)}`);
    }

    const prefix: string[] = [];
    if (interpretation.refusedSensitive) prefix.push(MESSAGES.sensitive);

    if (interpretation.updates.length > 0) {
      this.apply(session, { type: "DETAILS_REPORTED", updates: interpretation.updates });
    }
    const after = session.snapshot;
    const changed = after.draft.version !== before.draft.version;
    const wasInReview = before.state === "Reviewing" || before.state === "AwaitingConfirmation";

    if (after.state === "Collecting") {
      const ready = hasAllRequired(after.draft) && (interpretation.callerFinished || wasInReview);
      if (ready) {
        this.apply(session, { type: "READY_FOR_REVIEW" });
        if (wasInReview && changed) prefix.push(MESSAGES.updated);
        return this.deliverReadback(session, prefix.join(" "));
      }
      const missing = missingRequired(after.draft);
      if (missing.length > 0) {
        if (interpretation.callerFinished) prefix.push(MESSAGES.stillNeed);
        else if (changed) prefix.push(MESSAGES.consentGranted);
        prefix.push(FIELD_QUESTIONS[missing[0] as FieldKey]);
        return this.result(session, prefix.join(" "));
      }
      prefix.push(MESSAGES.anythingElse);
      return this.result(session, prefix.join(" "));
    }

    if (after.state === "Reviewing") return this.deliverReadback(session, prefix.join(" "));

    // Still awaiting confirmation: nothing was changed.
    prefix.push(MESSAGES.confirmOrChange);
    return this.result(session, prefix.join(" "));
  }

  private deliverReadback(session: CallSession, prefix: string): TurnResult {
    const readback = buildReadback(session.snapshot.draft);
    this.apply(session, { type: "READBACK_DELIVERED", version: readback.version });
    return this.result(session, prefix ? `${prefix} ${readback.text}` : readback.text);
  }

  private async confirm(session: CallSession): Promise<TurnResult> {
    const current = session.snapshot;
    let confirmed: IntakeSnapshot;
    try {
      confirmed = transition(current, { type: "CONFIRMED", version: current.readbackVersion ?? -1 });
    } catch (error) {
      if (error instanceof IllegalTransitionError) {
        this.logger.warn({ call_sid: session.callSid, draft_version: current.draft.version }, "Confirmation rejected");
        this.apply(session, { type: "READBACK_INTERRUPTED" });
        return this.deliverReadback(session, MESSAGES.hearAgain);
      }
      throw error;
    }

    const confirmedVersion = confirmed.confirmedVersion as number;
    const readback = buildReadback(confirmed.draft);
    try {
      const { case: stored, created } = await this.cases.createConfirmedCase({
        callSid: session.callSid,
        confirmedVersion,
        confirmedAt: this.now().toISOString(),
        fields: confirmedFields(confirmed.draft),
        confirmedLines: readback.lines,
      });
      session.lastActiveState = current.state;
      session.snapshot = confirmed;
      session.caseId = stored.id;
      this.logger.info(
        { call_sid: session.callSid, case_id: stored.id, confirmed_version: confirmedVersion, created },
        "Confirmed case stored",
      );
      await this.recordOutcome(session);
      return this.result(session, created ? savedMessage(stored.id) : alreadySavedMessage(stored.id), true);
    } catch (error) {
      return this.fail(session, "storage_error", error);
    }
  }

  private async cancel(session: CallSession): Promise<TurnResult> {
    this.apply(session, { type: "CANCELLED" });
    await this.recordOutcome(session);
    return this.result(session, MESSAGES.cancelled, true);
  }

  private async fail(session: CallSession, reason: FailureReason, error: unknown): Promise<TurnResult> {
    this.logger.error({ err: error, call_sid: session.callSid, reason }, "Intake failed");
    if (!isTerminal(session.snapshot.state)) this.apply(session, { type: "FAILED", reason });
    await this.recordOutcome(session);
    return this.result(session, MESSAGES.failed, true);
  }

  private terminalReply(session: CallSession): TurnResult {
    if (session.snapshot.state === "Confirmed" && session.caseId) {
      return this.result(session, alreadySavedMessage(session.caseId), true);
    }
    return this.result(session, MESSAGES.ended, true);
  }

  private promptFor(snapshot: IntakeSnapshot): string {
    switch (snapshot.state) {
      case "AwaitingConsent":
        return MESSAGES.consentQuestion;
      case "Collecting": {
        const missing = missingRequired(snapshot.draft);
        return missing.length > 0 ? FIELD_QUESTIONS[missing[0] as FieldKey] : MESSAGES.anythingElse;
      }
      default:
        return MESSAGES.confirmOrChange;
    }
  }

  private async callEngine(
    state: "Collecting" | "Reviewing" | "AwaitingConfirmation",
    utterance: string,
    draft: Draft,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const controller = new AbortController();
    const abortFromCaller = (): void => controller.abort();
    signal?.addEventListener("abort", abortFromCaller, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(() => controller.abort(), this.engineTimeoutMs);
    try {
      const aborted = new Promise<never>((_resolve, reject) => {
        const rejectNow = (): void => reject(new Error("Conversation engine timed out or was cancelled"));
        if (controller.signal.aborted) rejectNow();
        else controller.signal.addEventListener("abort", rejectNow, { once: true });
      });
      return await Promise.race([
        this.engine.interpret({
          state,
          utterance,
          draft,
          missingRequired: missingRequired(draft),
          signal: controller.signal,
        }),
        aborted,
      ]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortFromCaller);
    }
  }

  private async recordOutcome(session: CallSession): Promise<void> {
    const { snapshot } = session;
    if (!isTerminal(snapshot.state)) return;
    try {
      await this.outcomes.recordOutcome({
        callSid: session.callSid,
        outcome: snapshot.state,
        lastActiveState: session.lastActiveState,
        draftVersion: snapshot.draft.version,
        caseId: session.caseId,
        failureReason: snapshot.failureReason,
        endedAt: this.now().toISOString(),
      });
    } catch (error) {
      this.logger.error({ err: error, call_sid: session.callSid }, "Could not record call outcome");
    }
  }
}

function confirmedFields(draft: Draft): Partial<Record<FieldKey, ConfirmedField>> {
  const fields: Partial<Record<FieldKey, ConfirmedField>> = {};
  for (const key of FIELD_KEYS) {
    const field = draft.fields[key];
    if (!field) continue;
    if (field.provenance !== "confirmed") throw new Error("Draft is not confirmed.");
    fields[key] = { value: field.value, provenance: "confirmed" };
  }
  return fields;
}
