import { PROVENANCE_LABELS, type Provenance, type TimelineEvent } from "../types/case";
import { formatDateShort } from "../utils/format";

export type TimelineMarker = "default" | "flag" | Provenance;

/** Normalised item rendered by the single Timeline implementation. */
export interface TimelineItemData {
  key: string;
  title: string;
  /** Date or time label shown before the title. */
  when?: string;
  /** Free-text detail. Never repeats the provenance label. */
  note?: string;
  marker?: TimelineMarker;
  /** Rendered once, as a provenance tag. */
  provenance?: Provenance;
}

/**
 * Convert a case chronology event. The provenance label is rendered once, as
 * a tag; a note that merely repeats the label is dropped.
 */
export function toTimelineItem(event: TimelineEvent, index: number): TimelineItemData {
  const label = PROVENANCE_LABELS[event.provenance];
  const note = event.note && event.note.trim().toLowerCase() !== label.toLowerCase() ? event.note : undefined;
  return {
    key: `${event.date ?? "unknown"}-${index}`,
    title: event.title,
    when: event.date === null ? "Date not yet known" : (event.dateLabel ?? formatDateShort(event.date)),
    marker: event.provenance,
    provenance: event.provenance,
    note,
  };
}
