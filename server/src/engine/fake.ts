/**
 * FakeConversationEngine: a deterministic, offline stand-in for an AI model.
 *
 * It makes no network calls and understands only a fixed test phrasing:
 *   "category: Disputed bill; state: Lagos; area: Lekki"
 *   "description is my bill doubled"
 *   "that's all"
 * It exists so the server's intake rules can be tested and exercised end to
 * end without any paid or live AI service. It is not speech understanding.
 */
import type { FieldKey } from "../intake/fields.js";
import type { ConversationEngine, EngineInterpretation, EngineTurnInput, ProposedUpdate } from "./types.js";

const ALIASES: Record<string, FieldKey> = {
  category: "category",
  "type of problem": "category",
  problem: "category",
  state: "state",
  area: "area",
  town: "area",
  disco: "discoAsReported",
  "distribution company": "discoAsReported",
  description: "description",
  "what happened": "description",
  dates: "relevantDates",
  date: "relevantDates",
  "relevant dates": "relevantDates",
  "previous complaint": "previousComplaint",
  evidence: "evidence",
};

const FINISHED = /\b(that'?s all|that is all|nothing else|i'?m done|i am done|finished|no more)\b/i;
const OUT_OF_SCOPE = /\b(weather|football|match|joke|recipe|loan|airtime|data bundle|lottery|bet|betting)\b/i;
/** "<key>: <value>" or "<key> is <value>", optionally after a lead-in such as "no, ". */
const SEGMENT = /([a-z][a-z ]*?)\s*(?::|\bis\b|\bwas\b)\s*(.+?)\s*$/i;

export interface FakeEngineOptions {
  /** Reject the next N calls with an error (to simulate an AI outage). */
  failNext?: number;
  /** Never resolve the next N calls (to simulate a hung AI request). */
  hangNext?: number;
}

export class FakeConversationEngine implements ConversationEngine {
  readonly name = "fake";
  /** Number of interpret() calls, so tests can assert when the engine was not consulted. */
  calls = 0;
  private failRemaining: number;
  private hangRemaining: number;

  constructor(options: FakeEngineOptions = {}) {
    this.failRemaining = options.failNext ?? 0;
    this.hangRemaining = options.hangNext ?? 0;
  }

  failNext(count = 1): void {
    this.failRemaining += count;
  }

  hangNext(count = 1): void {
    this.hangRemaining += count;
  }

  async interpret(input: EngineTurnInput): Promise<unknown> {
    this.calls += 1;
    if (this.failRemaining > 0) {
      this.failRemaining -= 1;
      throw new Error("FakeConversationEngine: simulated adapter failure");
    }
    if (this.hangRemaining > 0) {
      this.hangRemaining -= 1;
      return new Promise<never>((_resolve, reject) => {
        input.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }
    return FakeConversationEngine.parse(input.utterance);
  }

  static parse(utterance: string): EngineInterpretation {
    const updates: ProposedUpdate[] = [];
    for (const segment of utterance.split(";")) {
      const match = SEGMENT.exec(segment);
      if (!match) continue;
      const key = ALIASES[(match[1] ?? "").trim().toLowerCase()];
      const value = (match[2] ?? "").trim();
      if (key && value) updates.push({ field: key, value });
    }
    const callerFinished = FINISHED.test(utterance);
    if (updates.length > 0 || callerFinished) return { kind: "details", updates, callerFinished };
    if (OUT_OF_SCOPE.test(utterance)) return { kind: "out_of_scope" };
    return { kind: "unclear" };
  }
}
