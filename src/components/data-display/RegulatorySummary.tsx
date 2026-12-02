import { REGULATORY_CATEGORIES, type RegulatorySummary as Summary } from "../../selectors/regulatory";

/**
 * Four separate rows (Verified / Pending review / Outdated / Unverified) and a
 * proportional bar, both derived from the same summary. Used on Overview and
 * on the Regulatory page.
 */
export function RegulatorySummary({ summary }: { summary: Summary }) {
  const description = REGULATORY_CATEGORIES.map((c) => `${summary[c.key]} ${c.label.toLowerCase()}`).join(", ");
  return (
    <div className="reg-summary">
      <div className="reg-bar" role="img" aria-label={`${summary.total} records: ${description}`}>
        {REGULATORY_CATEGORIES.filter((c) => summary[c.key] > 0).map((c) => (
          <i key={c.key} className={`seg-${c.tone}`} style={{ flex: summary[c.key] }} />
        ))}
      </div>
      <dl className="reg-counts">
        {REGULATORY_CATEGORIES.map((c) => (
          <div key={c.key} data-testid={`reg-count-${c.tone}`}>
            <dt>
              <i className={`status-dot ${c.tone}`} aria-hidden="true" /> {c.label}
            </dt>
            <dd>{summary[c.key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
