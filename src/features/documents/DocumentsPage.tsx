import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/buttons/Button";
import { ErrorState, WarningState } from "../../components/feedback/ErrorState";
import { customerLabel, isPhoneCase } from "../../selectors/origin";
import { useCases } from "../../store/CaseStore";
import { useToast } from "../../hooks/useToast";
import { downloadText } from "../../utils/format";

function buildLetter(caseId: string, category: string, jurisdiction: string, customerInitials: string, location: string): string {
  return [
    "VoxCase — Demonstration complaint letter",
    `Case ${caseId}`,
    "",
    "Prepared by VoxCase. Not submitted.",
    "VoxCase does not file complaints. The customer sends this letter.",
    "",
    `To: [Regulator, demonstration placeholder — ${jurisdiction}]`,
    "",
    `Subject: Unresolved complaint about ${category.toLowerCase()}`,
    "",
    `I am writing about my electricity complaint (${category}) in ${location}, ${jurisdiction}.`,
    "I complained to my distribution company and have not had a reply.",
    "",
    "Attached evidence: see case record for the current checklist.",
    "To add: outstanding evidence items listed in the case record.",
    "",
    "I ask you to review this complaint.",
    "",
    "[Customer name and meter number added privately by the customer]",
    "",
    `— Prepared for ${customerInitials}, case ${caseId}. Demonstration document.`,
  ].join("\n");
}

export function DocumentsPage() {
  const { cases, getCase } = useCases();
  const { show } = useToast();
  const [searchParams] = useSearchParams();
  const paramCase = searchParams.get("case");
  const [selectedId, setSelectedId] = useState<string>(paramCase ?? "VC-2041");

  // Letters are demonstration documents and are not offered for phone intake
  // cases: their regulator has not been determined and they are read-only.
  const selected = getCase(selectedId);
  const phoneSelected = selected !== undefined && isPhoneCase(selected);
  const caseRecord = phoneSelected ? undefined : selected;
  const letterCases = useMemo(() => cases.filter((c) => !isPhoneCase(c)), [cases]);
  const readyCases = useMemo(
    () => letterCases.filter((c) => c.status === "Ready" || c.status === "Documented"),
    [letterCases],
  );

  function download() {
    if (!caseRecord) return;
    const text = buildLetter(
      caseRecord.id,
      caseRecord.category,
      caseRecord.jurisdiction,
      customerLabel(caseRecord),
      caseRecord.location,
    );
    downloadText(`voxcase-${caseRecord.id}-complaint-letter.txt`, text);
    show(`Downloaded letter for ${caseRecord.id}`);
  }

  return (
    <>
      <PageHeader
        title="Complaint letter"
        subtitle={caseRecord ? `Draft for ${caseRecord.id}` : phoneSelected ? `Not available for ${selectedId}` : "Select a case"}
        breadcrumb={
          caseRecord
            ? [
                { label: "Cases", to: "/cases" },
                { label: caseRecord.id, to: `/cases/${caseRecord.id}`, mono: true },
                { label: "Letter" },
              ]
            : [{ label: "Documents" }]
        }
        actions={
          caseRecord ? (
            <span className="noprint page-actions">
              <Button variant="alt" onClick={download}>
                Download
              </Button>
              <Button onClick={() => window.print()}>Print</Button>
            </span>
          ) : undefined
        }
      />

      <div className="filter-row doc-picker noprint">
        <label htmlFor="doc-case">Case</label>
        <select
          id="doc-case"
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          aria-label="Select case for document"
        >
          {phoneSelected ? (
            <option value={selectedId} disabled>
              {selectedId} — phone intake (letters not available)
            </option>
          ) : null}
          {letterCases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.id} — {c.category} ({c.jurisdiction})
            </option>
          ))}
        </select>
        {readyCases.length > 0 ? (
          <span className="muted small">
            {readyCases.length} case{readyCases.length === 1 ? "" : "s"} ready or documented.
          </span>
        ) : null}
      </div>

      {phoneSelected ? (
        <WarningState>
          Complaint letters are not available for phone intake cases yet. No regulator has been determined for{" "}
          <Link to={`/cases/${selectedId}`} className="mono">
            {selectedId}
          </Link>
          , and phone intake cases are read-only. Choose a demonstration case from the list above.
        </WarningState>
      ) : !caseRecord ? (
        <ErrorState title="This case could not be found.">Choose another case from the list above.</ErrorState>
      ) : (
        <article className="document" aria-label={`Complaint letter for ${caseRecord.id}`}>
          <div className="doc-banner">
            <b>Prepared by VoxCase. Not submitted.</b> VoxCase does not file complaints. The customer sends this
            letter.
          </div>
          <p className="mono">
            Case {caseRecord.id} · Demonstration letter
          </p>
          <p>To: [Regulator, demonstration placeholder — {caseRecord.jurisdiction}]</p>
          <p>
            <b>Subject: Unresolved complaint about {caseRecord.category.toLowerCase()}</b>
          </p>
          <p>{caseRecord.reportedSummary}</p>
          <p>
            <b>Attached evidence</b>:{" "}
            {caseRecord.evidence
              .filter((e) => e.status === "received")
              .map((e) => e.label)
              .join(", ") || "none yet"}
            . <b>To add</b>:{" "}
            {caseRecord.evidence
              .filter((e) => e.status !== "received")
              .map((e) => e.label)
              .join(", ") || "nothing outstanding"}
            .
          </p>
          <p>I ask you to review this complaint.</p>
          <p>[Customer name and meter number added privately by the customer]</p>
        </article>
      )}
    </>
  );
}
