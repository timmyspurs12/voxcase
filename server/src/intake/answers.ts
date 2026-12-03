/**
 * Deterministic yes / no / cancel detection for consent and confirmation.
 *
 * These decisions are made by the server, never by the conversation engine.
 * Only a whole-utterance, unambiguous answer counts: "no, the area is Ikeja"
 * is a correction, not a "no", and "yes but the date is wrong" is not a yes.
 */
export type Answer = "yes" | "no" | "cancel" | "other";

const YES = new Set([
  "yes",
  "yes please",
  "yes it is",
  "yes it is correct",
  "yes that is correct",
  "yes thats correct",
  "yes correct",
  "yeah",
  "yep",
  "correct",
  "that is correct",
  "thats correct",
  "it is correct",
  "thats right",
  "that is right",
  "i agree",
  "i consent",
  "yes i agree",
  "yes i consent",
  "go ahead",
  "yes go ahead",
  "confirm",
  "i confirm",
  "yes i confirm",
]);

const NO = new Set([
  "no",
  "nope",
  "no thanks",
  "no thank you",
  "not correct",
  "thats not correct",
  "that is not correct",
  "thats wrong",
  "that is wrong",
  "incorrect",
  "i do not agree",
  "i dont agree",
  "i do not consent",
  "i dont consent",
]);

const CANCEL = /\b(cancel|do not save|dont save|stop the call|forget it|end the call)\b/;

export function normaliseAnswer(utterance: string): string {
  return utterance
    .toLowerCase()
    .replace(/[\u2019']/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyAnswer(utterance: string): Answer {
  const text = normaliseAnswer(utterance);
  if (text === "") return "other";
  if (CANCEL.test(text)) return "cancel";
  if (YES.has(text)) return "yes";
  if (NO.has(text)) return "no";
  return "other";
}
