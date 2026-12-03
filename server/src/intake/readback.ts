/**
 * The server, not the AI, writes the readback. It is built only from the
 * structured draft, so the caller confirms exactly what will be stored.
 */
import { FIELD_KEYS, FIELD_LABELS } from "./fields.js";
import type { Draft } from "./draft.js";

export interface Readback {
  /** Draft version this readback describes. A yes only counts for this version. */
  readonly version: number;
  /** One line per recorded field, e.g. "State: Lagos". Stored as confirmed facts after a yes. */
  readonly lines: readonly string[];
  /** Spoken text. Plain words only: no markup, so it is safe for text-to-speech. */
  readonly text: string;
}

export const READBACK_QUESTION =
  "If everything is correct, please say yes to save it. If anything is wrong, tell me what to change.";

export function buildReadback(draft: Draft): Readback {
  const lines: string[] = [];
  for (const key of FIELD_KEYS) {
    const field = draft.fields[key];
    if (field) lines.push(`${FIELD_LABELS[key]}: ${field.value}`);
  }
  const text = `Here is the complaint summary I have prepared from what you told me. ${lines.join(". ")}. ${READBACK_QUESTION}`;
  return Object.freeze({ version: draft.version, lines: Object.freeze(lines), text });
}
