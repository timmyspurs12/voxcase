import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/layout/PageHeader";
import { ButtonLink } from "../../components/buttons/Button";
import { MetricDisplay } from "../../components/data-display/MetricDisplay";
import { CaseTable } from "../../components/data-display/CaseTable";
import { CaseStatusBadge } from "../../components/data-display/CaseStatusBadge";
import { useStatusLabel } from "../../hooks/useStatusLabel";
import { PriorityIndicator } from "../../components/data-display/PriorityIndicator";
import { ActivityTimeline } from "../../components/timeline/Timeline";
import { RegulatorySummary } from "../../components/data-display/RegulatorySummary";
import { EmptyState } from "../../components/feedback/EmptyState";
import { LoadingState } from "../../components/feedback/LoadingState";
import { CaseDataNote, PhoneIntakeStatus } from "../../components/feedback/PhoneIntakeStatus";
import { useCases } from "../../store/CaseStore";
import { REGULATORY_RECORDS } from "../../data/regulatory";
import { DEMO_NOW } from "../../data/demoClock";
import { summariseRegulatory } from "../../selectors/regulatory";
import { selectRecentActivity } from "../../selectors/activity";
import { caseTotalLabel, customerLabel, isPhoneCase, ORIGIN_LABELS, originCounts, placeLabel } from "../../selectors/origin";
import { formatDateShort, formatLongDate } from "../../utils/format";

type QueueFilter = "All" | "Urgent" | "Waiting";

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2 className="section-title">{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Ledger() {
  const { counts, openCount, cases } = useCases();
  const phoneReady = cases.filter((c) => c.status === "Ready" && isPhoneCase(c)).length;
  const phoneDocumented = cases.filter((c) => c.status === "Documented" && isPhoneCase(c)).length;
  const { Active: a, Awaiting: w, Ready: r, Documented: d } = counts;
  const pct = (v: number) => (openCount > 0 ? `${Math.round((v / openCount) * 100)}% of open cases` : "—");

  return (
    <section className="ledger" aria-label="Case pipeline">
      <div
        className="ledger-bar"
        role="img"
        aria-label={`${a} in progress, ${w} awaiting information, ${r} ready for review`}
      >
        <i className="seg-active" style={{ flex: Math.max(a, 0.001) }} />
        <i className="seg-awaiting" style={{ flex: Math.max(w, 0.001) }} />
        <i className="seg-ready" style={{ flex: Math.max(r, 0.001) }} />
      </div>
      <div className="ledger-grid">
        <MetricDisplay value={openCount} label="Open cases" hint="Documented cases are counted separately" />
        <MetricDisplay value={a} label="In progress" hint={pct(a)} dotClass="active" />
        <MetricDisplay value={w} label="Awaiting information" hint={pct(w)} dotClass="awaiting" />
        <MetricDisplay
          value={r}
          label="Ready for review"
          hint={phoneReady > 0 ? `${pct(r)}; includes ${phoneReady} phone intake draft${phoneReady === 1 ? "" : "s"} with the caller` : pct(r)}
          dotClass="ready"
        />
        <MetricDisplay
          value={d}
          label="Documented"
          hint={
            phoneDocumented > 0
              ? `Includes ${phoneDocumented} phone intake case${phoneDocumented === 1 ? "" : "s"} the caller reports sending`
              : "Closed, last 30 days"
          }
          dotClass="documented"
        />
      </div>
    </section>
  );
}

function AttentionQueue() {
  const { attentionCases } = useCases();
  const statusLabel = useStatusLabel();
  const [filter, setFilter] = useState<QueueFilter>("All");

  const filtered = useMemo(
    () =>
      attentionCases.filter(
        (c) =>
          filter === "All" ||
          (filter === "Urgent" && c.priority === "High") ||
          (filter === "Waiting" && c.status === "Awaiting"),
      ),
    [attentionCases, filter],
  );

  return (
    <Section
      title="Needs attention"
      subtitle="Waiting on a customer or on your review"
      action={
        <div className="segmented" role="group" aria-label="Filter queue">
          {(["All", "Urgent", "Waiting"] as QueueFilter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f}
            </button>
          ))}
        </div>
      }
    >
      {filtered.length > 0 ? (
        filtered.map((c) => (
          <Link
            key={c.id}
            to={`/cases/${c.id}`}
            className={`queue-row ${c.priority === "High" ? "urgent" : ""}`}
          >
            <span>
              <PriorityIndicator priority={c.priority} />
            </span>
            <span>
              <b>{c.category}</b> <span className="mono nowrap">{c.id}</span>
              <small>
                {isPhoneCase(c)
                  ? `${ORIGIN_LABELS.phone} · ${placeLabel(c)}`
                  : `${c.jurisdiction} · ${customerLabel(c)} · ${c.location}`}
              </small>
            </span>
            <span className="queue-action">{c.nextAction}</span>
            <span className="queue-status">
              <CaseStatusBadge status={c.status} label={statusLabel(c)} />
              <small>Updated {formatDateShort(c.updated)}</small>
            </span>
          </Link>
        ))
      ) : (
        <EmptyState title="Nothing here" message="No cases match this filter." />
      )}
    </Section>
  );
}

function RegulatoryPanel() {
  const summary = summariseRegulatory(REGULATORY_RECORDS);

  return (
    <section className="reg-panel" aria-labelledby="reg-panel-heading">
      <h2 id="reg-panel-heading" className="section-title">
        Regulatory data
      </h2>
      <p className="reg-panel-total">{summary.total} demonstration records</p>
      <RegulatorySummary summary={summary} />
      <p>Every entry is demonstration data. Nothing has been checked against an official source yet.</p>
      <Link to="/regulatory" className="text-link">
        Review sources
      </Link>
    </section>
  );
}

function RecentCases() {
  const { cases } = useCases();
  const [jurisdiction, setJurisdiction] = useState("All jurisdictions");
  const jurisdictions = useMemo(
    () => ["All jurisdictions", ...new Set(cases.map((c) => c.jurisdiction))],
    [cases],
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const filtered = useMemo(
    () => cases.filter((c) => jurisdiction === "All jurisdictions" || c.jurisdiction === jurisdiction).slice(0, 6),
    [cases, jurisdiction],
  );

  return (
    <Section
      title="Recent cases"
      subtitle={`${filtered.length} of ${caseTotalLabel(cases)}`}
      action={
        <div className="menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="btn alt sm"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {jurisdiction}
          </button>
          <div className="menu" role="menu" hidden={!menuOpen}>
            {jurisdictions.map((j) => (
              <button
                key={j}
                type="button"
                role="menuitem"
                onClick={() => {
                  setJurisdiction(j);
                  setMenuOpen(false);
                }}
              >
                {j}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="table-panel">
      <CaseTable
        cases={filtered}
        caption="Recent cases"
        emptyTitle="No cases in this jurisdiction"
        emptyMessage="Choose another jurisdiction."
      />
      </div>
    </Section>
  );
}

export function OverviewPage() {
  const { attentionCases, cases, clockFor } = useCases();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = window.setTimeout(() => setLoading(false), 600);
    return () => window.clearTimeout(t);
  }, []);

  const waiting = attentionCases.filter((c) => c.status === "Awaiting").length;
  // A Ready phone case is a reviewed draft with the caller, not a letter awaiting review.
  const ready = attentionCases.filter((c) => c.status === "Ready" && !isPhoneCase(c)).length;
  const phoneDrafts = attentionCases.filter((c) => c.status === "Ready" && isPhoneCase(c)).length;
  // Counted from the same queue as the headline, so the subtitle adds up to it.
  const phoneReviewNeeded = attentionCases.filter((c) => c.status === "Active" && isPhoneCase(c)).length;
  const today = formatLongDate(DEMO_NOW);
  const activity = useMemo(() => selectRecentActivity(cases, 6), [cases]);
  const phoneCount = originCounts(cases).phone;

  const actions = (
    <>
      <ButtonLink to="/voice" icon="mic">
        Start voice intake
      </ButtonLink>
      <ButtonLink to="/cases" variant="alt">
        Review queue
      </ButtonLink>
    </>
  );

  if (loading) {
    return (
      <>
        <PageHeader
          title="Checking the caseload…"
          subtitle="One moment."
          eyebrow={`${today} · Lagos desk`}
          actions={actions}
          size="hero"
        />
        <LoadingState />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`${attentionCases.length} cases need a person today.`}
        subtitle={`${waiting} are waiting on customers and ${ready} have letters ready for your review.${
          phoneDrafts > 0 ? ` ${phoneDrafts} reviewed phone intake draft${phoneDrafts === 1 ? " is" : "s are"} with the caller to decide whether to send.` : ""
        }${
          phoneReviewNeeded > 0 ? ` ${phoneReviewNeeded} phone intake case${phoneReviewNeeded === 1 ? " needs" : "s need"} officer review.` : ""
        } Regulatory data is still demonstration only.`}
        eyebrow={`${today} · Lagos desk`}
        actions={actions}
        size="hero"
      />
      <CaseDataNote phoneCount={phoneCount} />
      <PhoneIntakeStatus phoneCount={phoneCount} />
      <Ledger />
      <div className="split">
        <AttentionQueue />
        <div className="split-side">
          <RegulatoryPanel />
          <Section title="Activity" subtitle="Latest changes across cases">
            <ActivityTimeline items={activity} clock={(entry) => clockFor(entry.caseId)} />
          </Section>
        </div>
      </div>
      <RecentCases />
    </>
  );
}
