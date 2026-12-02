import { useState } from "react";
import { PageHeader } from "../../components/layout/PageHeader";
import { WarningState } from "../../components/feedback/ErrorState";
import { ConfirmationDialog } from "../../components/feedback/ConfirmationDialog";
import { RegulatorySummary } from "../../components/data-display/RegulatorySummary";
import { SourceReferenceCard } from "../../components/data-display/SourceReferenceCard";
import { REGULATORY_RECORDS, SOURCE_REFERENCES, type SourceReference } from "../../data/regulatory";
import { summariseRegulatory, toneFor } from "../../selectors/regulatory";

export function RegulatoryPage() {
  const summary = summariseRegulatory(REGULATORY_RECORDS);
  const [source, setSource] = useState<SourceReference | null>(null);

  return (
    <>
      <PageHeader
        title="Regulatory intelligence"
        subtitle="Where each complaint route comes from and how fresh it is. Every count is derived from the records below."
        breadcrumb={[{ label: "Regulatory intelligence" }]}
      />
      <WarningState>
        All records are demonstration entries. None has been verified against an official source, and every
        unverified record is labelled unverified.
      </WarningState>

      <section className="rule-section" aria-labelledby="reg-summary-heading">
        <h2 id="reg-summary-heading" className="section-title">
          {summary.total} records by confidence
        </h2>
        <RegulatorySummary summary={summary} />
      </section>

      <section className="rule-section" aria-labelledby="reg-records-heading">
        <h2 id="reg-records-heading" className="section-title">
          Records
        </h2>
        <div className="data-table-wrap">
          <table className="data-table">
            <caption className="sr">Regulatory records</caption>
            <thead>
              <tr>
                <th scope="col">State</th>
                <th scope="col">Authority</th>
                <th scope="col">Transition</th>
                <th scope="col">Source</th>
                <th scope="col">Last checked</th>
                <th scope="col">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {REGULATORY_RECORDS.map((r) => (
                <tr key={r.state}>
                  <th scope="row">{r.state}</th>
                  <td data-label="Authority">{r.authority}</td>
                  <td data-label="Transition">{r.transition}</td>
                  <td data-label="Source">{r.source}</td>
                  <td data-label="Last checked">{r.lastChecked}</td>
                  <td data-label="Confidence">
                    <span className={`badge badge-${toneFor(r.confidence)}`}>{r.confidence}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rule-section" aria-labelledby="sources-heading">
        <h2 id="sources-heading" className="section-title">
          Source references
        </h2>
        <div className="source-list">
          {SOURCE_REFERENCES.map((s) => (
            <SourceReferenceCard key={s.title} source={s} onSelect={setSource} />
          ))}
        </div>
      </section>

      <ConfirmationDialog
        open={source !== null}
        title={source?.title ?? ""}
        body={
          <>
            {source?.detail} <b>Verification:</b> {source?.verification}
          </>
        }
        confirmLabel="Close"
        cancelLabel="Close"
        onConfirm={() => setSource(null)}
        onCancel={() => setSource(null)}
      />
    </>
  );
}
