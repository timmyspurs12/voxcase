import { Link } from "react-router-dom";
import type { ActivityEntry, TimelineEvent } from "../../types/case";
import { formatRelativeDateTime } from "../../utils/format";
import { toTimelineItem, type TimelineItemData } from "../../selectors/timeline";
import { ProvenanceTag } from "../data-display/ProvenanceTag";

export interface TimelineItem extends Omit<TimelineItemData, "note"> {
  /** Detail line; may contain links (activity feed). */
  meta?: React.ReactNode;
}

/** The one timeline renderer. Every timeline in the app goes through it. */
export function Timeline({ items, label }: { items: TimelineItem[]; label: string }) {
  return (
    <ol className="timeline" aria-label={label}>
      {items.map((item) => (
        <li key={item.key}>
          <i className={`tl-dot tl-${item.marker ?? "default"}`} aria-hidden="true" />
          <div className="tl-body">
            <div className="tl-head">
              {item.when ? <span className="tl-when">{item.when}</span> : null}
              <b className="tl-title">{item.title}</b>
            </div>
            {item.provenance || item.meta ? (
              <div className="tl-meta">
                {item.provenance ? <ProvenanceTag provenance={item.provenance} /> : null}
                {item.meta ? <span>{item.meta}</span> : null}
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function CaseTimeline({ events }: { events: TimelineEvent[] }) {
  const items: TimelineItem[] = events.map((e, i) => {
    const { note, ...rest } = toTimelineItem(e, i);
    return { ...rest, meta: note };
  });
  return <Timeline label="Case chronology" items={items} />;
}

/**
 * Activity feed / case history. `showCase` links each entry to its case.
 * `clock` gives the reference time for relative labels ("Today"); it defaults
 * to the demo clock, and phone intake entries are given the real clock.
 */
export function ActivityTimeline({
  items,
  showCase = true,
  clock,
}: {
  items: ActivityEntry[];
  showCase?: boolean;
  clock?: (entry: ActivityEntry) => Date;
}) {
  return (
    <Timeline
      label={showCase ? "Recent activity" : "Case history"}
      items={items.map((a, i) => ({
        key: `${a.caseId}-${a.at}-${i}`,
        title: a.title,
        marker: a.flagged ? "flag" : "default",
        meta: (
          <>
            {showCase ? (
              <>
                <Link to={`/cases/${a.caseId}`} className="mono">
                  {a.caseId}
                </Link>
                {" · "}
              </>
            ) : null}
            <time dateTime={a.at}>{formatRelativeDateTime(a.at, clock?.(a))}</time>
          </>
        ),
      }))}
    />
  );
}
