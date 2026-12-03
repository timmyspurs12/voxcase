/**
 * Server-side validation of whatever a conversation engine returns.
 * Unknown shapes become "unclear"; unknown fields are dropped; values are
 * normalised, length-limited and refused if they contain sensitive data.
 */
import { containsSensitiveData, isFieldKey, MAX_FIELD_LENGTH, normaliseValue } from "./fields.js";
import type { ValidatedUpdate } from "./draft.js";

export type ValidatedInterpretation =
  | { kind: "details"; updates: ValidatedUpdate[]; callerFinished: boolean; refusedSensitive: boolean }
  | { kind: "out_of_scope" }
  | { kind: "unclear" };

const UNCLEAR: ValidatedInterpretation = { kind: "unclear" };

export function validateInterpretation(raw: unknown): ValidatedInterpretation {
  if (raw === null || typeof raw !== "object") return UNCLEAR;
  const kind = (raw as { kind?: unknown }).kind;
  if (kind === "out_of_scope") return { kind: "out_of_scope" };
  if (kind !== "details") return UNCLEAR;

  const rawUpdates = (raw as { updates?: unknown }).updates;
  const callerFinished = (raw as { callerFinished?: unknown }).callerFinished === true;
  const updates: ValidatedUpdate[] = [];
  let refusedSensitive = false;

  if (Array.isArray(rawUpdates)) {
    for (const item of rawUpdates.slice(0, 20)) {
      if (item === null || typeof item !== "object") continue;
      const field = (item as { field?: unknown }).field;
      const value = (item as { value?: unknown }).value;
      if (!isFieldKey(field) || typeof value !== "string") continue;
      const normalised = normaliseValue(value);
      if (normalised === "") continue;
      if (containsSensitiveData(normalised)) {
        refusedSensitive = true;
        continue;
      }
      updates.push({ field, value: normalised.slice(0, MAX_FIELD_LENGTH[field]) });
    }
  }

  // Last value wins when the same field appears twice in one turn.
  const deduped = new Map(updates.map((update) => [update.field, update]));
  return { kind: "details", updates: [...deduped.values()], callerFinished, refusedSensitive };
}
