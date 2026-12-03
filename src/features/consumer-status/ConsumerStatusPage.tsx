import { Link, useSearchParams } from "react-router-dom";
import { useCases } from "../../store/CaseStore";
import { ErrorState, WarningState } from "../../components/feedback/ErrorState";
import { isPhoneCase } from "../../selectors/origin";
import { PageHeader } from "../../components/layout/PageHeader";
import { selectConsumerStatus } from "../../selectors/consumerStatus";

export function ConsumerStatusPage() {
  const { getCase } = useCases();
  const [searchParams] = useSearchParams();
  const caseId = searchParams.get("case") ?? "VC-2041";
  const caseRecord = getCase(caseId);

  if (!caseRecord) {
    return (
      <>
        <PageHeader title="Consumer view" breadcrumb={[{ label: "Consumer view" }]} />
        <ErrorState title={`No case has the reference ${caseId}.`}>
          <Link to="/cases">Return to the case list</Link>
        </ErrorState>
      </>
    );
  }

  if (isPhoneCase(caseRecord)) {
    return (
      <>
        <PageHeader title="Consumer view" breadcrumb={[{ label: "Consumer view" }]} />
        <WarningState>
          The consumer view is not available for phone intake cases yet. Case{" "}
          <Link to={`/cases/${caseRecord.id}`} className="mono">
            {caseRecord.id}
          </Link>{" "}
          is read-only and nothing in it has been independently verified.
        </WarningState>
      </>
    );
  }

  const status = selectConsumerStatus(caseRecord);
  const list = (items: string[]) => (
    <ul className="plain-list">
      {items.map((label) => (
        <li key={label}>{label}</li>
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader
        title="Consumer view"
        subtitle={
          <>
            A preview of the plain-language page the customer sees for case{" "}
            <span className="mono">{caseRecord.id}</span>.
          </>
        }
        breadcrumb={[{ label: "Consumer view" }]}
      />
      <div className="status-page" data-testid="consumer-status">
        <h2 className="status-page-title">{status.title}</h2>
        <p>
          Case <span className="mono">{caseRecord.id}</span>
        </p>
        <ol className="steps" aria-label="Progress">
          {status.steps.map((step) => (
            <li key={step.label} className={step.done ? "on" : ""}>
              {step.label}
              <span className="sr">{step.done ? " (done)" : " (not yet)"}</span>
            </li>
          ))}
        </ol>
        <div className="status-page-body">
          <h3>What you told us</h3>
          <p>{caseRecord.reportedSummary}</p>
          <h3>What we have asked you for</h3>
          {status.askedFor.length > 0 ? list(status.askedFor) : <p>Nothing at the moment.</p>}
          {status.mayAskFor.length > 0 && caseRecord.status !== "Documented" ? (
            <>
              <h3>We may also ask you for</h3>
              {list(status.mayAskFor)}
            </>
          ) : null}
          {status.received.length > 0 ? (
            <>
              <h3>What we have</h3>
              {list(status.received)}
            </>
          ) : null}
          <h3>Your next step</h3>
          <p data-testid="consumer-next-step">
            <b>{status.nextSteps.join(" ")}</b>
          </p>
        </div>
        <p>
          Questions? Call the number you used before. <small>(Demonstration page.)</small>
        </p>
      </div>
    </>
  );
}
