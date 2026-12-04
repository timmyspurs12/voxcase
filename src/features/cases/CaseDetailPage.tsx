import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button, ButtonLink } from "../../components/buttons/Button";
import { CaseStatusBadge } from "../../components/data-display/CaseStatusBadge";
import { useStatusLabel } from "../../hooks/useStatusLabel";
import { EvidenceChecklist } from "../../components/data-display/EvidenceChecklist";
import { evidenceCounts } from "../../selectors/evidence";
import { SourceReferenceCard } from "../../components/data-display/SourceReferenceCard";
import { ProvenanceTag } from "../../components/data-display/ProvenanceTag";
import { ActivityTimeline, CaseTimeline } from "../../components/timeline/Timeline";
import { ConfirmationDialog } from "../../components/feedback/ConfirmationDialog";
import { ErrorState, WarningState } from "../../components/feedback/ErrorState";
import { SavedNotReloadedNotice } from "../../components/feedback/PhoneIntakeStatus";
import { LoadingState } from "../../components/feedback/LoadingState";
import { useCases } from "../../store/CaseStore";
import { useToast } from "../../hooks/useToast";
import { REGULATORY_RECORDS, SOURCE_REFERENCES, type SourceReference } from "../../data/regulatory";
import { findRegulatoryRecord, toneFor } from "../../selectors/regulatory";
import { selectCaseHistory } from "../../selectors/activity";
import { formatDate } from "../../utils/format";
import {
  customerLabel,
  isPhoneCase,
  NOT_COLLECTED,
  ORIGIN_LABELS,
  PHONE_CASE_LIMITS_NOTE,
  PHONE_ERROR_TITLES,
  placeLabel,
  PRIORITY_NOT_SET,
} from "../../selectors/origin";
import { CaseSection, CaseSubsection } from "./CaseSection";
import { PhoneStatusPanel } from "./PhoneStatusPanel";

export function CaseDetailPage() {
  const { id = "" } = useParams();
  const { getCase, updateStatus, updateEvidence, phone, clockFor } = useCases();
  const { show } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [source, setSource] = useState<SourceReference | null>(null);
  const statusLabel = useStatusLabel();

  const caseRecord = getCase(id);

  if (!caseRecord) {
    // The server saved a change to this case but the reload failed: the case
    // is not shown, but it is not "not found" and the change did not fail.
    if (phone.savedNotReloaded?.caseId === id) {
      return (
        <>
          <PageHeader
            title="Case not shown"
            subtitle={
              phone.savedNotReloaded.reload === "pending"
                ? `Loading the latest state of ${id} from the VoxCase server.`
                : `The latest state of ${id} could not be loaded from the VoxCase server.`
            }
            breadcrumb={[{ label: "Cases", to: "/cases" }, { label: id, mono: true }]}
          />
          <SavedNotReloadedNotice />
          {phone.status === "loading" ? <LoadingState rows={2} /> : null}
          {phone.status === "error" && phone.error ? <ErrorState title={PHONE_ERROR_TITLES[phone.error]}>Phone intake cases are not loaded.</ErrorState> : null}
        </>
      );
    }
    if (phone.status === "loading") {
      return (
        <>
          <PageHeader
            title="Loading case…"
            subtitle="Checking phone intake cases on the VoxCase server."
            breadcrumb={[{ label: "Cases", to: "/cases" }, { label: id, mono: true }]}
          />
          <LoadingState rows={2} />
        </>
      );
    }
    return (
      <>
        <PageHeader
          title="Case not found"
          subtitle={`No case has the reference ${id}.`}
          breadcrumb={[{ label: "Cases", to: "/cases" }, { label: id, mono: true }]}
        />
        <ErrorState title="Check the reference and try again.">
          {phone.status === "error" && phone.error ? (
            <>
              Phone intake cases are not loaded: {PHONE_ERROR_TITLES[phone.error].toLowerCase()}{" "}
            </>
          ) : !phone.connected ? (
            <>
              Phone intake cases appear only after you <Link to="/settings">connect to the VoxCase server</Link>.{" "}
            </>
          ) : null}
          <Link to="/cases">Return to the case list</Link>
        </ErrorState>
        {/* A change saved for another case is still unresolved: say so, with a way to reload. */}
        <SavedNotReloadedNotice />
      </>
    );
  }

  const phoneCase = isPhoneCase(caseRecord);

  const ev = evidenceCounts(caseRecord.evidence);
  const outstanding = ev.missing + ev.requested;
  const unknowns = caseRecord.timeline.filter((e) => e.provenance === "unknown");
  const canMarkReady = !phoneCase && caseRecord.status !== "Ready" && caseRecord.status !== "Documented";
  // Phone cases never get a demonstration regulatory record: their regulator
  // has not been determined, and the caller's state is not a jurisdiction.
  const regRecord = phoneCase ? undefined : findRegulatoryRecord(REGULATORY_RECORDS, caseRecord.jurisdiction);

  function confirmReady() {
    if (phoneCase) return;
    updateStatus(id, "Ready");
    setConfirmOpen(false);
    show(`${id} marked ready for review`);
  }

  return (
    <>
      <PageHeader
        title={caseRecord.category}
        titleAside={<CaseStatusBadge status={caseRecord.status} label={statusLabel(caseRecord)} />}
        subtitle={
          <>
            {phoneCase ? `${ORIGIN_LABELS.phone} · ` : null}
            <span className="mono">{caseRecord.id}</span> · {placeLabel(caseRecord)} · Opened {formatDate(caseRecord.created)}
          </>
        }
        breadcrumb={[{ label: "Cases", to: "/cases" }, { label: caseRecord.id, mono: true }]}
        actions={
          phoneCase ? (
            <>
              <ButtonLink to={`/documents?case=${caseRecord.id}`} variant="alt">
                Prepare complaint statement
              </ButtonLink>
            </>
          ) : (
            <>
              <ButtonLink to={`/documents?case=${caseRecord.id}`} variant="alt">
                Preview letter
              </ButtonLink>
              {canMarkReady ? <Button onClick={() => setConfirmOpen(true)}>Mark ready for review</Button> : null}
            </>
          )
        }
      />
      {phoneCase ? (
        <>
          <WarningState>
            <span id="phone-case-limits">{PHONE_CASE_LIMITS_NOTE}</span> The regulatory route has not been determined,
            so the complaint statement is a draft with no recipient: it uses only what the caller confirmed, is not
            submitted and must be reviewed by the customer.
          </WarningState>
          {/* Keyed by case: moving to another case (including Back/Forward under an
              open dialog) starts a fresh panel, so a dialog chosen for one case can
              never confirm a change on another. */}
          <PhoneStatusPanel key={caseRecord.id} caseRecord={caseRecord} />
        </>
      ) : null}

      <div className="case-sections">
        {/* 01 — Case overview and complaint summary */}
        <CaseSection number={1} id="overview" title="Case overview" description="Who, where and what the customer told us.">
          <dl className="meta-grid">
            <div>
              <dt>Customer</dt>
              <dd>
                {customerLabel(caseRecord)}
                {caseRecord.customerId ? (
                  <>
                    {" "}
                    <span className="mono muted">{caseRecord.customerId}</span>
                  </>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>{placeLabel(caseRecord)}</dd>
            </div>
            {phoneCase ? (
              <>
                <div>
                  <dt>State</dt>
                  <dd>
                    {caseRecord.state ?? NOT_COLLECTED} <ProvenanceTag provenance="confirmed" />
                  </dd>
                </div>
                <div>
                  <dt>Regulatory jurisdiction</dt>
                  <dd>{caseRecord.jurisdiction}</dd>
                </div>
                <div>
                  <dt>Distribution company, as named by the caller</dt>
                  <dd>
                    {caseRecord.discoAsReported ? (
                      <>
                        {caseRecord.discoAsReported} <ProvenanceTag provenance="confirmed" />
                      </>
                    ) : (
                      "Not given"
                    )}
                  </dd>
                </div>
              </>
            ) : null}
            <div>
              <dt>Priority</dt>
              <dd>{caseRecord.priority ?? PRIORITY_NOT_SET}</dd>
            </div>
            <div>
              <dt>Last updated</dt>
              <dd>{formatDate(caseRecord.updated)}</dd>
            </div>
            <div className="meta-wide">
              <dt>Next action</dt>
              <dd>{caseRecord.nextAction}</dd>
            </div>
          </dl>
          <figure className="reported-account">
            <figcaption>
              <span>Customer-reported account</span>
              <ProvenanceTag provenance="reported" />
            </figcaption>
            <blockquote>{caseRecord.reportedSummary}</blockquote>
            <p className="muted">A summary of the caller&apos;s own words. Nothing in it has been independently checked.</p>
          </figure>
        </CaseSection>

        {/* 02 — Chronology and confirmed facts */}
        <CaseSection
          number={2}
          id="chronology"
          title="Timeline and facts"
          description="What happened, and how sure we are of each point."
        >
          <CaseTimeline events={caseRecord.timeline} />
          <div className="fact-columns">
            <CaseSubsection title="Confirmed by the customer" aside={<ProvenanceTag provenance="confirmed" label="Confirmed" />}>
              {caseRecord.confirmedFacts.length > 0 ? (
                <ul className="fact-list">
                  {caseRecord.confirmedFacts.map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">The customer has not confirmed any facts yet.</p>
              )}
            </CaseSubsection>
            <CaseSubsection
              title="Independently verified"
              aside={<ProvenanceTag provenance="verified" label={`${caseRecord.verifiedFacts.length} verified`} />}
            >
              {caseRecord.verifiedFacts.length > 0 ? (
                <ul className="fact-list">
                  {caseRecord.verifiedFacts.map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
              ) : (
                <p className="not-verified">
                  <b>Nothing in this case has been independently verified.</b> Everything here comes from what the
                  customer reported or confirmed. Do not treat it as established fact.
                </p>
              )}
            </CaseSubsection>
          </div>
        </CaseSection>

        {/* 03 — Evidence and outstanding information */}
        <CaseSection
          number={3}
          id="evidence"
          title="Evidence"
          description="What is in the file, what we have asked for, and what is still missing."
        >
          <p className="evidence-summary" aria-live="polite">
            <span>
              <b>{ev.received}</b> received
            </span>
            <span className="evidence-summary-requested">
              <b>{ev.requested}</b> requested
            </span>
            <span className="evidence-summary-missing">
              <b>{ev.missing}</b> missing
            </span>
          </p>
          {phoneCase ? (
            <EvidenceChecklist items={caseRecord.evidence} readOnly />
          ) : (
            <EvidenceChecklist
              items={caseRecord.evidence}
              onChange={(evidenceId, received) => {
                updateEvidence(caseRecord.id, evidenceId, received);
                show(received ? "Evidence marked received" : "Evidence marked not received");
              }}
            />
          )}
          {phoneCase && caseRecord.evidence.length === 0 ? (
            <p className="muted">The caller did not mention any evidence.</p>
          ) : null}
          {unknowns.length > 0 ? (
            <CaseSubsection title="Still not known">
              <ul className="fact-list">
                {unknowns.map((u) => (
                  <li key={u.title}>
                    {u.title}
                    {u.note ? <small>{u.note}</small> : null}
                  </li>
                ))}
              </ul>
            </CaseSubsection>
          ) : null}
        </CaseSection>

        {/* 04 — Regulatory intelligence and sources */}
        <CaseSection
          number={4}
          id="regulatory"
          title="Regulatory route"
          description="Where this complaint would go, and how reliable that information is."
        >
          <div className="route-row">
            <p className="route-text">{caseRecord.regulatoryRoute}</p>
            {regRecord ? (
              <span className={`badge badge-${toneFor(regRecord.confidence)}`}>{regRecord.confidence}</span>
            ) : phoneCase ? (
              <span className="badge badge-unverified">Not determined</span>
            ) : (
              <span className="badge badge-unverified">No record</span>
            )}
          </div>
          <p className="muted">
            {regRecord
              ? `${regRecord.state}: ${regRecord.authority}, ${regRecord.transition.toLowerCase()}. Last checked: ${regRecord.lastChecked}.`
              : phoneCase
                ? "No regulator has been identified for this phone intake case. The state the caller gave is not used to look up a regulatory record."
                : `The demonstration data has no regulatory record for ${caseRecord.jurisdiction}.`}{" "}
            <Link to="/regulatory" className="text-link">
              All regulatory records
            </Link>
          </p>
          <CaseSubsection title="Source references">
            {phoneCase ? (
              // The demonstration source references are not sources for this case.
              <p className="muted">
                No case-specific regulatory sources have been identified for this phone intake case yet.
              </p>
            ) : (
              <div className="source-list">
                {SOURCE_REFERENCES.map((s) => (
                  <SourceReferenceCard key={s.title} source={s} onSelect={setSource} />
                ))}
              </div>
            )}
          </CaseSubsection>
        </CaseSection>

        {/* 05 — Recommended actions and history */}
        <CaseSection
          number={5}
          id="actions"
          title="Next steps and history"
          description={
            outstanding > 0
              ? `${outstanding} evidence item${outstanding === 1 ? " is" : "s are"} still outstanding.`
              : "All evidence has been received."
          }
        >
          <CaseSubsection title="Recommended actions">
            <ol className="action-list">
              {caseRecord.recommendedActions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
          </CaseSubsection>
          <CaseSubsection title="Case history">
            <ActivityTimeline
              items={selectCaseHistory(caseRecord)}
              showCase={false}
              clock={(entry) => clockFor(entry.caseId)}
            />
          </CaseSubsection>
        </CaseSection>
      </div>

      <ConfirmationDialog
        open={confirmOpen}
        title="Mark ready for review?"
        body={
          outstanding > 0
            ? `The case moves to the review queue. ${outstanding} evidence item${outstanding === 1 ? " is" : "s are"} still outstanding.`
            : "The case moves to the review queue. All evidence has been received."
        }
        confirmLabel="Mark ready"
        onConfirm={confirmReady}
        onCancel={() => setConfirmOpen(false)}
      />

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
