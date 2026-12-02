import { PROVENANCE_LABELS, type Provenance } from "../../types/case";

/**
 * The one visual label for where information came from. Used by timelines,
 * fact lists and voice intake so the vocabulary is identical everywhere.
 */
export function ProvenanceTag({ provenance, label }: { provenance: Provenance; label?: string }) {
  return <span className={`tag tag-${provenance}`}>{label ?? PROVENANCE_LABELS[provenance]}</span>;
}
