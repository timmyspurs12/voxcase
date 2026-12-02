import type { CaseRecord } from "../types/case";

export interface ConsumerStep {
  label: string;
  done: boolean;
}

/** Plain-language status shown to the customer on the Consumer view. */
export interface ConsumerStatus {
  title: string;
  steps: ConsumerStep[];
  /** Items VoxCase has asked the customer for and is still waiting on. */
  askedFor: string[];
  /** Items that may be needed but have not been requested yet. */
  mayAskFor: string[];
  /** Items already in the case file. */
  received: string[];
  /** Ordered next-step sentences. Never repeats a sentence. */
  nextSteps: string[];
}

/**
 * Derive the customer-facing message from the case status and evidence.
 *
 * - Requested evidence is something the customer has been asked for.
 * - Missing evidence has not been requested, so the customer is told we
 *   "may ask" for it, never that they must send it.
 * - Documented cases reflect what the customer confirmed (they sent the
 *   letter); nothing implies VoxCase submitted it or the regulator replied.
 */
export function selectConsumerStatus(c: CaseRecord): ConsumerStatus {
  const askedFor = c.evidence.filter((e) => e.status === "requested").map((e) => e.label);
  const mayAskFor = c.evidence.filter((e) => e.status === "missing").map((e) => e.label);
  const received = c.evidence.filter((e) => e.status === "received").map((e) => e.label);
  const evidenceComplete = askedFor.length === 0 && mayAskFor.length === 0;
  const documented = c.status === "Documented";

  const steps: ConsumerStep[] = [
    { label: "Told us", done: true },
    { label: "We wrote it down", done: true },
    { label: "Your documents", done: evidenceComplete },
    { label: "Letter checked", done: documented },
    { label: "You send it", done: documented },
  ];

  let title: string;
  const nextSteps: string[] = [];
  const sendAsked =
    askedFor.length === 1 ? "Please send us the item we asked for." : "Please send us the items we asked for.";

  switch (c.status) {
    case "Documented":
      title = "You have sent your complaint letter";
      nextSteps.push(
        "You told us you sent the letter yourself, so our part is finished.",
        "Keep your copy of the letter and any reply you receive.",
      );
      break;
    case "Ready":
      title = "Your letter is being checked";
      if (askedFor.length > 0) nextSteps.push(sendAsked);
      nextSteps.push(
        "A case officer is checking your letter.",
        "When it is ready, we will give it to you. You send it yourself.",
      );
      break;
    case "Awaiting":
    case "Active":
    default:
      title = askedFor.length > 0 ? "We are waiting for something from you" : "We are preparing your complaint";
      if (askedFor.length > 0) nextSteps.push(sendAsked);
      if (mayAskFor.length > 0) nextSteps.push("We may contact you about other documents.");
      nextSteps.push("When we have what we need, we will prepare your letter. You send it yourself.");
      break;
  }

  return { title, steps, askedFor, mayAskFor, received, nextSteps };
}
