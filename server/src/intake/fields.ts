/**
 * The complaint details VoxCase collects on a call, and the rules for what it
 * must never collect.
 *
 * Every value is the caller's own statement. Nothing here is checked against
 * an external source, so nothing collected on a call is ever "verified".
 */

export const FIELD_KEYS = [
  "category",
  "state",
  "area",
  "discoAsReported",
  "description",
  "relevantDates",
  "previousComplaint",
  "evidence",
] as const;

export type FieldKey = (typeof FIELD_KEYS)[number];

/** Fields that must be present before the server will read a summary back. */
export const REQUIRED_FIELDS: readonly FieldKey[] = ["category", "state", "area", "description"];

export const OPTIONAL_FIELDS: readonly FieldKey[] = FIELD_KEYS.filter(
  (key) => !REQUIRED_FIELDS.includes(key),
);

/** Labels used in the spoken readback and in confirmed-fact lines. */
export const FIELD_LABELS: Record<FieldKey, string> = {
  category: "Type of problem",
  state: "State",
  area: "Area",
  discoAsReported: "Distribution company, as you named it",
  description: "What happened",
  relevantDates: "Dates you mentioned",
  previousComplaint: "Previous complaint",
  evidence: "Evidence you mentioned",
};

/** Server-written questions for missing required fields. */
export const FIELD_QUESTIONS: Record<FieldKey, string> = {
  category:
    "What kind of electricity problem are you calling about? For example a disputed bill, metering, disconnection, voltage or poor supply.",
  state: "Which state is the property in?",
  area: "Which area or town is it in?",
  discoAsReported: "Which distribution company supplies the property, if you know?",
  description: "Please briefly describe what happened.",
  relevantDates: "Are there any dates that matter, such as when the problem started?",
  previousComplaint: "Have you complained about this before? If so, when and to whom?",
  evidence: "Do you have any evidence, such as a bill, receipt or photo?",
};

export const MAX_FIELD_LENGTH: Record<FieldKey, number> = {
  category: 80,
  state: 60,
  area: 80,
  discoAsReported: 80,
  description: 800,
  relevantDates: 200,
  previousComplaint: 300,
  evidence: 300,
};

export function isFieldKey(value: unknown): value is FieldKey {
  return typeof value === "string" && (FIELD_KEYS as readonly string[]).includes(value);
}

/**
 * Data VoxCase must never collect: NIN, BVN, bank or card details, PINs and
 * dates of birth. Long digit sequences are refused too, because they are most
 * likely an ID, account, card or phone number.
 */
const SENSITIVE_WORDS =
  /\b(nin|bvn|national identification number|national identity number|bank verification number|account number|bank account|sort code|card number|debit card|credit card|atm card|cvv|cvc|pin|password|date of birth|birth date|birthday|born on)\b/i;
const LONG_DIGITS = /(?:\d[\s-]?){9,}\d/;

export function containsSensitiveData(text: string): boolean {
  return SENSITIVE_WORDS.test(text) || LONG_DIGITS.test(text);
}

/** Normalise a caller-provided value: collapse whitespace and trim trailing punctuation. */
export function normaliseValue(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s.,;:!?]+$/u, "");
}
