import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/buttons/Button";
import { ErrorState, WarningState } from "../../components/feedback/ErrorState";
import { customerLabel, isPhoneCase, ORIGIN_LABELS } from "../../selectors/origin";
import { useCases } from "../../store/CaseStore";
import { useToast } from "../../hooks/useToast";
import { downloadText } from "../../utils/format";
import { buildPhoneStatement, phoneStatementToText } from "./phoneStatement";
import { PhoneStatementDocument } from "./PhoneStatementDocument";
import { PHONE_STATEMENT_VERSION } from "./phoneStatementVersion";
import { readyReviewState, statusChangeBlocker, type PhoneReviewContext } from "../../selectors/phoneStatus";
import type { CaseRecord } from "../../types/case";

/**
 * What the review records say about the draft on screen. The statement shown
 * is always built by this dashboard (statement version F); it is never a copy
 * of what was reviewed or of anything the caller sent.
 */
function phoneStatementReviewNote(caseRecord: CaseRecord, ctx: PhoneReviewContext): string {
  const F = PHONE_STATEMENT_VERSION;
  const S = ctx.statementVersion;
  const reviewed = ctx.review[caseRecord.id]?.reviewedStatementVersion ?? null;
  switch (caseRecord.status) {
    case "Active":
      return `Not yet reviewed by a case officer. This is statement version ${F}.`;
    case "Awaiting":
      return `Waiting for the caller. Any earlier review is in the case history; the draft must be reviewed again before it is ready for the caller. This is statement version ${F}.`;
    case "Documented":
      return `The caller reports sending a draft themselves; VoxCase did not send it. The case history records which statement version was reviewed. What is shown here is statement version ${F}, built now, and may differ from what the caller sent.`;
    case "Ready":
      switch (readyReviewState(ctx, caseRecord.id)) {
        case "current":
          return `Reviewed by a case officer against statement version ${reviewed}, the version shown here. The caller decides whether to send it.`;
        case "outdated":
          return `Re-review needed: the draft was reviewed against statement version ${reviewed}, but the statement shown here is version ${F} (the server uses version ${S}). Do not rely on the earlier review for this text.`;
        case "unconfirmed":
          return `Review version unconfirmed: the draft was reviewed against statement version ${reviewed ?? "unknown"}, and this page shows version ${F}. ${statusChangeBlocker(ctx) ?? ""}`.trim();
      }
  }
}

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
  const { cases, getCase, phoneReview } = useCases();
  const { show } = useToast();
  const [searchParams] = useSearchParams();
  const paramCase = searchParams.get("case");
  const [selectedId, setSelectedId] = useState<string>(paramCase ?? "VC-2041");

  // Demonstration cases get the demonstration letter. Phone intake cases get
  // a draft complaint statement built only from what the caller confirmed:
  // no regulator, recipient or jurisdiction is named (see phoneStatement.ts).
  const selected = getCase(selectedId);
  const phoneCase = selected !== undefined && isPhoneCase(selected) ? selected : undefined;
  const caseRecord = phoneCase ? undefined : selected;
  const statement = useMemo(() => (phoneCase ? buildPhoneStatement(phoneCase) : undefined), [phoneCase]);
  const readyCases = useMemo(() => cases.filter((c) => c.status === "Ready" || c.status === "Documented"), [cases]);

  function download() {
    if (phoneCase && statement) {
      downloadText(`voxcase-${phoneCase.id}-complaint-statement-draft.txt`, phoneStatementToText(statement));
      show(`Downloaded draft statement for ${phoneCase.id}`);
      return;
    }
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
        title={phoneCase ? "Complaint statement" : "Complaint letter"}
        subtitle={
          phoneCase
            ? `Draft for ${phoneCase.id} · ${ORIGIN_LABELS.phone} · Not submitted`
            : caseRecord
              ? `Draft for ${caseRecord.id}`
              : "Select a case"
        }
        breadcrumb={
          phoneCase
            ? [
                { label: "Cases", to: "/cases" },
                { label: phoneCase.id, to: `/cases/${phoneCase.id}`, mono: true },
                { label: "Statement" },
              ]
            : caseRecord
              ? [
                  { label: "Cases", to: "/cases" },
                  { label: caseRecord.id, to: `/cases/${caseRecord.id}`, mono: true },
                  { label: "Letter" },
                ]
              : [{ label: "Documents" }]
        }
        actions={
          caseRecord || phoneCase ? (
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
          {cases.map((c) => (
            <option key={c.id} value={c.id}>
              {isPhoneCase(c) ? `${c.id} — ${c.category} (${ORIGIN_LABELS.phone.toLowerCase()})` : `${c.id} — ${c.category} (${c.jurisdiction})`}
            </option>
          ))}
        </select>
        {readyCases.length > 0 ? (
          <span className="muted small">
            {readyCases.length} case{readyCases.length === 1 ? "" : "s"} ready or documented.
          </span>
        ) : null}
      </div>

      {statement && phoneCase ? (
        <>
          <div className="noprint">
            <WarningState>{phoneStatementReviewNote(phoneCase, phoneReview)}</WarningState>
          </div>
          <PhoneStatementDocument statement={statement} />
        </>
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
