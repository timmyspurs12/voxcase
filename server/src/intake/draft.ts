/**
 * The structured complaint draft built during a call.
 *
 * Values start as "reported" (the caller said it). They become "confirmed"
 * only when the caller explicitly confirms a readback of the exact version
 * they were read. There is no "verified" provenance here: nothing on a call is
 * independently checked.
 *
 * Drafts are immutable. Every change that alters a value produces a new draft
 * with `version + 1`, so a confirmation given for an earlier version can never
 * be applied to a later one.
 */
import type { Provenance } from "../../../src/types/case.js";
import { FIELD_KEYS, REQUIRED_FIELDS, type FieldKey } from "./fields.js";

export type DraftProvenance = Extract<Provenance, "reported" | "confirmed">;

export interface DraftField {
  readonly value: string;
  readonly provenance: DraftProvenance;
  /** Draft version in which this value was last changed. */
  readonly changedInVersion: number;
}

export interface Draft {
  readonly version: number;
  readonly fields: Readonly<Partial<Record<FieldKey, DraftField>>>;
}

/** A field update that has already passed server validation. */
export interface ValidatedUpdate {
  readonly field: FieldKey;
  readonly value: string;
}

export const EMPTY_DRAFT: Draft = Object.freeze({ version: 0, fields: Object.freeze({}) });

/**
 * Apply validated updates. Returns the same draft object when nothing changed,
 * otherwise a new draft whose version is one higher. Any change resets every
 * field to "reported": a confirmation never survives an edit.
 */
export function applyUpdates(draft: Draft, updates: readonly ValidatedUpdate[]): Draft {
  const changes = updates.filter((update) => draft.fields[update.field]?.value !== update.value);
  if (changes.length === 0) return draft;

  const version = draft.version + 1;
  const fields: Partial<Record<FieldKey, DraftField>> = {};
  for (const key of FIELD_KEYS) {
    const existing = draft.fields[key];
    if (existing) fields[key] = { ...existing, provenance: "reported" };
  }
  for (const change of changes) {
    fields[change.field] = { value: change.value, provenance: "reported", changedInVersion: version };
  }
  return Object.freeze({ version, fields: Object.freeze(fields) });
}

/** Mark every value as confirmed. Only the state machine calls this, on CONFIRMED. */
export function markConfirmed(draft: Draft): Draft {
  const fields: Partial<Record<FieldKey, DraftField>> = {};
  for (const key of FIELD_KEYS) {
    const existing = draft.fields[key];
    if (existing) fields[key] = { ...existing, provenance: "confirmed" };
  }
  return Object.freeze({ version: draft.version, fields: Object.freeze(fields) });
}

export function missingRequired(draft: Draft): FieldKey[] {
  return REQUIRED_FIELDS.filter((key) => !draft.fields[key]);
}

export function hasAllRequired(draft: Draft): boolean {
  return missingRequired(draft).length === 0;
}
