import type { SourceReference } from "../../data/regulatory";

export function SourceReferenceCard({
  source,
  onSelect,
}: {
  source: SourceReference;
  onSelect: (source: SourceReference) => void;
}) {
  return (
    <button type="button" className="source-ref" onClick={() => onSelect(source)}>
      <span className="source-ref-title">{source.title}</span>
      <span className="badge badge-unverified">{source.verification}</span>
    </button>
  );
}
